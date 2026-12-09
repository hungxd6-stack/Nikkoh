import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FieldPoProposal, PaymentRequest, Project, PurchaseOrder, RoleId, UserAccount } from '../types/nikkoh';
import {
  applyDnttTierApproval,
  applyPoTierApproval,
  canApproveAsDirector,
  canApproveDnttAsAccountant,
  canApproveDnttAsTechnical,
  canApprovePoAsPm,
  canEditUserSignature,
  canSubmitDocumentForApproval,
  resolveAutoPmApprovalStamp,
  resolveSignatureImageUrl,
} from './documentApprovals';
import {
  createFieldPoProposal,
  resubmitFieldPoProposal,
  reviewFieldPoProposalByPm,
} from './siteSupervisorWorkflow';

function makeUser(id: string, name: string, role: RoleId, signatureUrl?: string): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    role,
    status: 'ACTIVE',
    signatureUrl,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as UserAccount;
}

const project = {
  id: 'p-1',
  code: 'NK-2026-01',
  directorId: 'u-gdda',
  leadPmId: 'u-pm',
  teamMemberIds: ['u-gdda', 'u-pm', 'u-sup', 'u-pur'],
} as Project;

describe('documentApprovals multi-tier signing (PO & ĐNTT only)', () => {
  const director = makeUser('u-dir', 'Nguyễn Duy Hưng', 'SUPER_ADMIN', 'https://cdn/sig-dir.png');
  const accountant = makeUser('u-acc', 'Kế toán Lan', 'ACCOUNTANT', 'https://cdn/sig-acc.png');
  const pm = makeUser('u-pm', 'PM Minh', 'PM', 'https://cdn/sig-pm.png');
  const otherPm = makeUser('u-pm-2', 'PM Khác', 'PM');
  const gdda = makeUser('u-gdda', 'GĐDA Hùng', 'PROJECT_DIRECTOR', 'https://cdn/sig-gdda.png');
  const purchasing = makeUser('u-pur', 'Purchasing Hoa', 'PURCHASING', 'https://cdn/sig-pur.png');
  const supervisor = makeUser('u-sup', 'Giám sát Tùng', 'SITE_SUPERVISOR');

  it('enforces exact role permissions for each approval tier and signature editing', () => {
    assert.equal(canApprovePoAsPm(pm, project), true);
    assert.equal(canApprovePoAsPm(gdda, project), true);
    assert.equal(canApprovePoAsPm(otherPm, project), false);
    assert.equal(canApprovePoAsPm(accountant, project), false);
    assert.equal(canApprovePoAsPm(purchasing, project), false);

    assert.equal(canApproveDnttAsAccountant(accountant), true);
    assert.equal(canApproveDnttAsAccountant(pm), false);
    assert.equal(canApproveDnttAsAccountant(director), false);

    assert.equal(canApproveDnttAsTechnical(pm, project), true);
    assert.equal(canApproveDnttAsTechnical(gdda, project), true);
    assert.equal(canApproveDnttAsTechnical(accountant, project), false);

    assert.equal(canApproveAsDirector(director), true);
    assert.equal(canApproveAsDirector(accountant), false);
    assert.equal(canApproveAsDirector(gdda), false);

    assert.equal(canEditUserSignature(director, pm.id), true);
    assert.equal(canEditUserSignature(pm, pm.id), true);
    assert.equal(canEditUserSignature(pm, accountant.id), false);
  });

  it('restricts Chốt & Gửi duyệt exclusively to Purchasing or delegated Accountant', () => {
    const activeUsersWithPurchasing = [director, accountant, pm, gdda, purchasing, supervisor];
    const delegatedProject = { ...project, allowAccountantPoDelegation: true } as Project;

    assert.equal(canSubmitDocumentForApproval(purchasing, project, activeUsersWithPurchasing), true);
    assert.equal(canSubmitDocumentForApproval(accountant, project, activeUsersWithPurchasing), false);
    assert.equal(canSubmitDocumentForApproval(accountant, delegatedProject, activeUsersWithPurchasing), true);
    assert.equal(canSubmitDocumentForApproval(director, project, activeUsersWithPurchasing), false);
    assert.equal(canSubmitDocumentForApproval(director, delegatedProject, activeUsersWithPurchasing), false);
    assert.equal(canSubmitDocumentForApproval(pm, project, activeUsersWithPurchasing), false);
    assert.equal(canSubmitDocumentForApproval(gdda, project, activeUsersWithPurchasing), false);
    assert.equal(canSubmitDocumentForApproval(supervisor, project, activeUsersWithPurchasing), false);
  });

  it('applies PO multi-tier approvals (Requester -> PM/GĐDA -> Director) without touching contract fields', () => {
    const basePo = {
      id: 'po-1',
      status: 'DRAFT',
      contractStatus: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
    } as PurchaseOrder;

    const step1 = applyPoTierApproval(basePo, 'REQUESTER', purchasing, '2026-06-01T08:00:00Z');
    assert.equal(step1.requesterSignature?.userId, purchasing.id);
    assert.equal(step1.requesterSignature?.signatureUrl, 'https://cdn/sig-pur.png');
    assert.equal(step1.contractStatus, 'DRAFT');

    const step2 = applyPoTierApproval(step1, 'PM', pm, '2026-06-01T09:00:00Z');
    assert.equal(step2.pmApproval?.userName, 'PM Minh');
    assert.equal(step2.pmApproval?.signatureUrl, 'https://cdn/sig-pm.png');
    assert.equal(step2.status, 'COMPLETED');

    const step3 = applyPoTierApproval(step2, 'DIRECTOR', director, '2026-06-01T10:00:00Z');
    assert.equal(step3.directorApproval?.userName, 'Nguyễn Duy Hưng');
    assert.equal(step3.directorApproval?.signatureUrl, 'https://cdn/sig-dir.png');
    assert.equal(step3.contractStatus, 'DRAFT');
  });

  it('applies ĐNTT 4-tier approvals and unlocks live signature fallback from updated user profile', () => {
    const baseReq = {
      id: 'pr-1',
      status: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
    } as PaymentRequest;

    const r1 = applyDnttTierApproval(baseReq, 'REQUESTER', purchasing, '2026-06-02T08:00:00Z');
    const r2 = applyDnttTierApproval(r1, 'ACCOUNTANT', accountant, '2026-06-02T08:30:00Z');
    const r3 = applyDnttTierApproval(r2, 'TECHNICAL', gdda, '2026-06-02T09:00:00Z');
    const r4 = applyDnttTierApproval(r3, 'DIRECTOR', director, '2026-06-02T10:00:00Z');

    assert.equal(r4.requesterSignature?.userId, purchasing.id);
    assert.equal(r4.accountantApproval?.userId, accountant.id);
    assert.equal(r4.accountantApprovedForPrint, true);
    assert.equal(r4.technicalApproval?.userId, gdda.id);
    assert.equal(r4.directorApproval?.userId, director.id);

    const updatedUsers = [
      { ...director, signatureUrl: 'https://cdn/sig-dir-v2.png' },
    ];
    assert.equal(
      resolveSignatureImageUrl(r4.directorApproval, updatedUsers),
      'https://cdn/sig-dir-v2.png'
    );
    assert.equal(
      resolveSignatureImageUrl(r4.accountantApproval, updatedUsers),
      'https://cdn/sig-acc.png'
    );
  });

  it('auto-resolves PM signature from linked FieldPoProposal, DRAFT_FROM_PROPOSAL, and leadPmId fallback', () => {
    const users = [director, accountant, pm, gdda, purchasing, supervisor];
    const linkedProposal = {
      id: 'fp-1',
      linkedPoId: 'po-linked',
      pmApproved: true,
      pmSignatureUrl: 'https://cdn/sig-pm-captured.png',
      pmReviewedById: otherPm.id,
      pmReviewedByName: otherPm.name,
      pmReviewedAt: '2026-06-03T07:30:00Z',
    } as FieldPoProposal;

    const projWithProp = {
      ...project,
      fieldPoProposals: [linkedProposal],
    } as Project;

    const fromProp = resolveAutoPmApprovalStamp(
      projWithProp,
      { id: 'po-linked', createdById: purchasing.id } as PurchaseOrder,
      users,
      '2026-06-03T08:00:00Z'
    );
    assert.equal(fromProp?.userId, otherPm.id);
    assert.equal(fromProp?.signatureUrl, 'https://cdn/sig-pm-captured.png');
    assert.equal(fromProp?.signedAt, '2026-06-03T07:30:00Z');

    const fromDraft = resolveAutoPmApprovalStamp(
      project,
      {
        id: 'po-draft',
        proposalOrigin: 'DRAFT_FROM_PROPOSAL',
        proposalSubmittedById: gdda.id,
        proposalSubmittedAt: '2026-06-03T08:15:00Z',
        createdById: gdda.id,
        createdByName: gdda.name,
        createdAt: '2026-06-03T08:15:00Z',
      } as PurchaseOrder,
      users
    );
    assert.equal(fromDraft?.userId, gdda.id);
    assert.equal(fromDraft?.signatureUrl, 'https://cdn/sig-gdda.png');
    assert.equal(fromDraft?.signedAt, '2026-06-03T08:15:00Z');

    const fromLeadPm = resolveAutoPmApprovalStamp(
      project,
      { id: 'po-fallback', createdById: purchasing.id } as PurchaseOrder,
      users,
      '2026-06-03T09:00:00Z'
    );
    assert.equal(fromLeadPm?.userId, pm.id);
    assert.equal(fromLeadPm?.signatureUrl, 'https://cdn/sig-pm.png');

    const poSubmitted = applyPoTierApproval(
      { id: 'po-linked', status: 'DRAFT' } as PurchaseOrder,
      'REQUESTER',
      purchasing,
      '2026-06-03T10:00:00Z',
      fromProp
    );
    assert.equal(poSubmitted.requesterSignature?.userId, purchasing.id);
    assert.equal(poSubmitted.pmApproval?.signatureUrl, 'https://cdn/sig-pm-captured.png');

    const dnttSubmitted = applyDnttTierApproval(
      { id: 'pr-linked', status: 'DRAFT' } as PaymentRequest,
      'REQUESTER',
      purchasing,
      '2026-06-03T10:05:00Z',
      fromProp
    );
    assert.equal(dnttSubmitted.requesterSignature?.userId, purchasing.id);
    assert.equal(dnttSubmitted.technicalApproval?.signatureUrl, 'https://cdn/sig-pm-captured.png');
  });

  it('captures pmApproved & pmSignatureUrl on direct PM proposal, PM review, and PM resubmit', () => {
    const basePayload = {
      targetType: 'LABOR' as const,
      partnerName: 'Tổ thợ điện An Phát',
      workScope: 'Thi công kéo dây chiếu sáng',
      amount: 15_000_000,
      phone: '0988123456',
      idCardNumber: '001090012345',
      idCardFrontUrl: 'https://cdn.example.com/front.jpg',
      idCardBackUrl: 'https://cdn.example.com/back.jpg',
      quotationUrl: 'https://cdn.example.com/quote.pdf',
      quotationName: 'bao-gia-dien.pdf',
      hasInvoice: false,
      isPaidFromAdvance: false,
    };

    const pmDirect = createFieldPoProposal(project, pm, basePayload);
    assert.equal(pmDirect.ok, true);
    assert.equal(pmDirect.proposal?.status, 'PENDING_PURCHASING');
    assert.equal(pmDirect.proposal?.pmApproved, true);
    assert.equal(pmDirect.proposal?.pmSignatureUrl, 'https://cdn/sig-pm.png');

    const supSubmit = createFieldPoProposal(project, supervisor, basePayload);
    assert.equal(supSubmit.ok, true);
    assert.equal(supSubmit.proposal?.status, 'PENDING_PM_APPROVAL');
    assert.equal(supSubmit.proposal?.pmApproved, undefined);

    const projAfterSup = {
      ...project,
      fieldPoProposals: supSubmit.proposals,
    } as Project;
    const pmReviewed = reviewFieldPoProposalByPm(
      projAfterSup,
      pm,
      supSubmit.proposal!.id,
      'APPROVE'
    );
    assert.equal(pmReviewed.ok, true);
    assert.equal(pmReviewed.proposal?.status, 'PENDING_PURCHASING');
    assert.equal(pmReviewed.proposal?.pmApproved, true);
    assert.equal(pmReviewed.proposal?.pmSignatureUrl, 'https://cdn/sig-pm.png');

    const projAfterPm = {
      ...project,
      fieldPoProposals: pmDirect.proposals,
    } as Project;
    const pmResubmit = resubmitFieldPoProposal(
      projAfterPm,
      pm,
      pmDirect.proposal!.id,
      { ...basePayload, amount: 18_000_000 }
    );
    assert.equal(pmResubmit.ok, true);
    assert.equal(pmResubmit.proposal?.status, 'PENDING_PURCHASING');
    assert.equal(pmResubmit.proposal?.pmApproved, true);
    assert.equal(pmResubmit.proposal?.pmSignatureUrl, 'https://cdn/sig-pm.png');
  });
});
