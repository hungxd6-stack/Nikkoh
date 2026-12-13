import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FieldPoProposal, PaymentRequest, Project, PurchaseOrder, RoleId, UserAccount } from '../types/nikkoh';
import {
  applyDnttTierApproval,
  applyPoTierApproval,
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canApproveAsDirector,
  canApproveDnttAsAccountant,
  canApproveDnttAsTechnical,
  canApprovePoAsPm,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canEditUserSignature,
  canSubmitDocumentForApproval,
  isDnttAccountantSigned,
  isDnttDirectorApproved,
  isDnttPurchasingSigned,
  isDnttSubmittedForApproval,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
  resolveAutoPmApprovalStamp,
  resolveDnttFooterSignatures,
  resolvePoFooterSignatures,
  resolveSignatureImageUrl,
} from './documentApprovals';
import {
  accountantReturnPaymentRequestToPurchasing,
  completePaymentRequest,
  confirmPaymentRequestPaid,
} from './paymentRequests';
import { applyPoAdjustmentWithRevision } from './poCancellationAndAdjustment';
import { evaluateWorkspaceTabPendingCounts } from './projectAlerts';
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

  it('applies streamlined 3-step ĐNTT approvals and unlocks live signature fallback from updated user profile', () => {
    const baseReq = {
      id: 'pr-1',
      status: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
    } as PaymentRequest;

    const r1 = applyDnttTierApproval(baseReq, 'REQUESTER', purchasing, '2026-06-02T08:00:00Z');
    const r2 = applyDnttTierApproval(r1, 'DIRECTOR', director, '2026-06-02T10:00:00Z');
    const r3 = applyDnttTierApproval(r2, 'ACCOUNTANT', accountant, '2026-06-02T11:00:00Z');

    assert.equal(r1.requesterSignature?.userId, purchasing.id);
    assert.equal(r2.status, 'APPROVED_WAITING_PAYMENT');
    assert.equal(r2.directorApproval?.userId, director.id);
    assert.equal(r3.accountantApproval?.userId, accountant.id);
    assert.equal(r3.accountantApprovedForPrint, true);
    const r4 = r3;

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
    assert.equal(dnttSubmitted.technicalApproval, undefined);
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

  it('auto-syncs 3-column signatures & APPROVED stamp for legacy PAID ĐNTTs and gates Accountant badge behind Director APPROVED', () => {
    const users = [director, accountant, pm, gdda, purchasing, supervisor];

    // 1. Legacy PAID ĐNTT without saved directorApproval / accountantApproval snapshots
    const legacyPaid = {
      id: 'pr-legacy-paid',
      poId: 'po-legacy',
      installmentId: 'inst-1',
      requestNumber: 'DNTT-001',
      status: 'PAID',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      paidById: accountant.id,
      paidByName: accountant.name,
      paidDate: '2026-05-20',
      requestedAmount: 10_000_000,
      actualPaymentAmount: 10_000_000,
    } as PaymentRequest;

    const resolvedLegacy = resolveDnttFooterSignatures(legacyPaid, users);
    assert.equal(resolvedLegacy.requesterSigUrl, 'https://cdn/sig-pur.png');
    assert.equal(resolvedLegacy.acctSigUrl, 'https://cdn/sig-acc.png');
    assert.equal(resolvedLegacy.dirSigUrl, 'https://cdn/sig-dir.png');
    assert.equal(resolvedLegacy.showDirectorApprovedStamp, true);

    // 2. Full 2-stage sequential PO -> ĐNTT pipeline + badge gating
    const poObj = {
      id: 'po-3step',
      poNumber: 'PO-009',
      partnerName: 'NCC Thép Hòa Phát',
      partnerType: 'SUPPLIER',
      category: 'MATERIAL',
      scopeSummary: 'Thép xây dựng',
      totalAmount: 50_000_000,
      status: 'COMPLETED',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      createdAt: '2026-06-05T08:00:00Z',
      updatedAt: '2026-06-05T08:00:00Z',
      directorApproval: {
        userId: director.id,
        userName: director.name,
        roleLabel: 'Giám đốc',
        signatureUrl: director.signatureUrl,
        signedAt: '2026-06-05T08:30:00Z',
      },
      installments: [
        {
          id: 'inst-1',
          label: 'Đợt 1',
          amount: 50_000_000,
          dueDate: '2026-06-15',
          isPaid: false,
        },
      ],
      items: [],
      editHistory: [],
    } as unknown as PurchaseOrder;

    const draftReq = {
      id: 'pr-3step',
      poId: 'po-3step',
      installmentId: 'inst-1',
      installmentLabel: 'Đợt 1',
      requestNumber: 'DNTT-009',
      requestDate: '2026-06-05',
      partnerName: 'NCC Thép Hòa Phát',
      requestedAmount: 50_000_000,
      actualPaymentAmount: 50_000_000,
      status: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      editHistory: [],
    } as unknown as PaymentRequest;

    // Step 2A: Purchasing signs ĐNTT -> sent to Accountant (Director badge stays 0 until Accountant signs!)
    const completedRes = completePaymentRequest([draftReq], purchasing, 'pr-3step', '2026-06-05T09:00:00Z', [poObj]);
    assert.equal(completedRes.ok, true);
    const step2aReq = applyDnttTierApproval(completedRes.paymentRequest!, 'REQUESTER', purchasing, '2026-06-05T09:00:00Z', undefined, users);
    const projStep2a = {
      ...project,
      questSlots: [],
      contractors: [],
      suppliers: [],
      expenses: [],
      kt02Entries: [],
      contractVariations: [],
      materials: [],
      samples: [],
      scheduleTasks: [],
      documents: [],
      tasks: [],
      milestones: [],
      purchaseOrders: [poObj],
      paymentRequests: [step2aReq],
    } as Project;

    const dirCountsStep2a = evaluateWorkspaceTabPendingCounts(projStep2a, director, [], '2026-06-05', users);
    const acctCountsStep2a = evaluateWorkspaceTabPendingCounts(projStep2a, accountant, [], '2026-06-05', users);
    assert.equal(dirCountsStep2a.purchaseOrders, 0); // Waiting for Accountant sign first
    assert.equal(acctCountsStep2a.purchaseOrders, 1); // Accountant must sign ĐNTT

    // Step 2B: Accountant signs ĐNTT -> Director badge lights up!
    const step2bReq = applyDnttTierApproval(step2aReq, 'ACCOUNTANT', accountant, '2026-06-05T09:30:00Z', undefined, users);
    const projStep2b = { ...projStep2a, paymentRequests: [step2bReq] } as Project;
    const dirCountsStep2b = evaluateWorkspaceTabPendingCounts(projStep2b, director, [], '2026-06-05', users);
    const acctCountsStep2b = evaluateWorkspaceTabPendingCounts(projStep2b, accountant, [], '2026-06-05', users);
    assert.equal(dirCountsStep2b.purchaseOrders, 1);
    assert.equal(acctCountsStep2b.purchaseOrders, 0);

    // Step 2C: Director approves (APPROVED) -> APPROVED_WAITING_PAYMENT, Accountant payout badge lights up!
    const step2cReq = applyDnttTierApproval(step2bReq, 'DIRECTOR', director, '2026-06-05T10:00:00Z', undefined, users);
    assert.equal(step2cReq.status, 'APPROVED_WAITING_PAYMENT');
    const projStep2c = { ...projStep2b, paymentRequests: [step2cReq] } as Project;
    const dirCountsStep2c = evaluateWorkspaceTabPendingCounts(projStep2c, director, [], '2026-06-05', users);
    const acctCountsStep2c = evaluateWorkspaceTabPendingCounts(projStep2c, accountant, [], '2026-06-05', users);
    assert.equal(dirCountsStep2c.purchaseOrders, 0);
    assert.equal(acctCountsStep2c.purchaseOrders, 1);

    // Step 2D: Accountant confirms payment -> PAID + preserves accountantApproval
    const paidRes = confirmPaymentRequestPaid(
      projStep2c,
      accountant,
      'pr-3step',
      { paidAmount: 50_000_000, paidDate: '2026-06-06', voucherNumber: 'UNC-999' },
      '2026-06-06T11:00:00Z'
    );
    assert.equal(paidRes.ok, true);
    assert.equal(paidRes.paidRequest?.status, 'PAID');
    assert.equal(paidRes.paidRequest?.accountantApproval?.userId, accountant.id);
    assert.equal(paidRes.paidRequest?.accountantApproval?.signatureUrl, 'https://cdn/sig-acc.png');
  });

  it('strictly enforces 2-stage PO -> ĐNTT sequential locks (Purchasing -> Accountant -> Director APPROVED -> Paid)', () => {
    const users = [director, accountant, pm, gdda, purchasing, supervisor];

    // 1. PO DRAFT: Director MUST NOT see Approve button, and ĐNTT MUST be locked
    const draftPo = {
      id: 'po-draft-lock',
      status: 'DRAFT',
      installments: [{ id: 'i-1', label: 'Đợt 1', amount: 10_000_000, isPaid: false }],
    } as unknown as PurchaseOrder;
    const draftPoWithStaleSig = {
      ...draftPo,
      requesterSignature: {
        userId: purchasing.id,
        userName: purchasing.name,
        roleLabel: 'Purchasing',
        signedAt: '2026-06-01T08:00:00Z',
      },
    } as PurchaseOrder;

    assert.equal(isPoSubmittedForApproval(draftPo), false);
    assert.equal(isPoSubmittedForApproval(draftPoWithStaleSig), false);
    assert.equal(isPoUnlockedForDntt(draftPo), false);
    assert.equal(canDirectorApprovePoNow(draftPo, director), false);
    assert.equal(canDirectorApprovePoNow(draftPoWithStaleSig, director), false);
    assert.equal(canDirectorApprovePoNow(draftPo, purchasing), false);

    // 2. PO after Purchasing clicks "✓ Chốt & Gửi duyệt PO": Director button unlocks, ĐNTT STILL locked until PO APPROVED
    const submittedPo = applyPoTierApproval(
      { ...draftPo, status: 'COMPLETED' } as PurchaseOrder,
      'REQUESTER',
      purchasing,
      '2026-06-01T09:00:00Z',
      undefined,
      users
    );
    assert.equal(isPoSubmittedForApproval(submittedPo), true);
    assert.equal(isPoUnlockedForDntt(submittedPo), false);
    assert.equal(canDirectorApprovePoNow(submittedPo, director), true);
    assert.equal(canDirectorApprovePoNow(submittedPo, director, true), false);
    assert.equal(canDirectorApprovePoNow(submittedPo, accountant), false);

    // Attempting to submit ĐNTT before PO APPROVED MUST FAIL
    const draftDntt = {
      id: 'pr-draft-lock',
      poId: 'po-draft-lock',
      installmentId: 'i-1',
      status: 'DRAFT',
      requestedAmount: 10_000_000,
      actualPaymentAmount: 10_000_000,
      editHistory: [],
    } as unknown as PaymentRequest;

    const blockedDnttBeforePoApprove = completePaymentRequest(
      [draftDntt],
      purchasing,
      draftDntt.id,
      '2026-06-01T09:30:00Z',
      [submittedPo]
    );
    assert.equal(blockedDnttBeforePoApprove.ok, false);
    assert.match(blockedDnttBeforePoApprove.error || '', /phê duyệt PO/i);

    // 3. PO after Director APPROVED: ĐNTT unlocks!
    const approvedPo = applyPoTierApproval(submittedPo, 'DIRECTOR', director, '2026-06-01T10:00:00Z', undefined, users);
    assert.equal(isPoUnlockedForDntt(approvedPo), true);
    assert.equal(canDirectorApprovePoNow(approvedPo, director), false);

    // 4. ĐNTT DRAFT: Accountant Sign, Director Approve AND Accountant Paid MUST ALL be locked
    assert.equal(isDnttPurchasingSigned(draftDntt), false);
    assert.equal(isDnttSubmittedForApproval(draftDntt), false);
    assert.equal(canAccountantSignDnttNow(draftDntt, accountant), false);
    assert.equal(canDirectorApproveDnttNow(draftDntt, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(draftDntt, accountant, project), false);

    // Confirming payment on DRAFT ĐNTT must fail in pure business logic
    const draftPayAttempt = confirmPaymentRequestPaid(
      { ...project, purchaseOrders: [approvedPo], paymentRequests: [draftDntt] } as Project,
      accountant,
      draftDntt.id,
      { paidAmount: 10_000_000, paidDate: '2026-06-02' }
    );
    assert.equal(draftPayAttempt.ok, false);

    // 5. Step 2A: Purchasing signs ĐNTT -> Accountant Sign unlocks; Director Approve & Paid STILL LOCKED!
    const submittedDntt = applyDnttTierApproval(
      { ...draftDntt, status: 'COMPLETED' } as PaymentRequest,
      'REQUESTER',
      purchasing,
      '2026-06-02T08:00:00Z',
      undefined,
      users
    );
    assert.equal(isDnttPurchasingSigned(submittedDntt), true);
    assert.equal(isDnttAccountantSigned(submittedDntt), false);
    assert.equal(canAccountantSignDnttNow(submittedDntt, accountant), true);
    assert.equal(canAccountantSignDnttNow(submittedDntt, director), false);
    assert.equal(canDirectorApproveDnttNow(submittedDntt, director), false); // LOCKED until Accountant signs!
    assert.equal(canAccountantConfirmDnttPaidNow(submittedDntt, accountant, project), false);

    // 6. Returning ĐNTT to DRAFT clears requesterSignature & accountantApproval and re-locks everything
    const returnedRes = accountantReturnPaymentRequestToPurchasing(
      [submittedDntt],
      accountant,
      submittedDntt.id,
      'Bổ sung hóa đơn GTGT',
      '2026-06-02T09:00:00Z'
    );
    assert.equal(returnedRes.ok, true);
    assert.equal(returnedRes.paymentRequest?.status, 'DRAFT');
    assert.equal(returnedRes.paymentRequest?.requesterSignature, undefined);
    assert.equal(returnedRes.paymentRequest?.accountantApproval, undefined);
    assert.equal(canAccountantSignDnttNow(returnedRes.paymentRequest, accountant), false);
    assert.equal(canDirectorApproveDnttNow(returnedRes.paymentRequest, director), false);

    // 7. Step 2B: Accountant signs ĐNTT -> Director Approve unlocks; Accountant Paid STILL LOCKED!
    const acctSignedDntt = applyDnttTierApproval(
      submittedDntt,
      'ACCOUNTANT',
      accountant,
      '2026-06-02T09:30:00Z',
      undefined,
      users
    );
    assert.equal(isDnttAccountantSigned(acctSignedDntt), true);
    assert.equal(isDnttDirectorApproved(acctSignedDntt), false);
    assert.equal(canAccountantSignDnttNow(acctSignedDntt, accountant), false);
    assert.equal(canDirectorApproveDnttNow(acctSignedDntt, director), true);
    assert.equal(canDirectorApproveDnttNow(acctSignedDntt, director, true), false);
    assert.equal(canAccountantConfirmDnttPaidNow(acctSignedDntt, accountant, project), false);

    // Confirming payment before Director APPROVED MUST FAIL
    const unapprovedPayAttempt = confirmPaymentRequestPaid(
      { ...project, purchaseOrders: [approvedPo], paymentRequests: [acctSignedDntt] } as Project,
      accountant,
      acctSignedDntt.id,
      { paidAmount: 10_000_000, paidDate: '2026-06-02' }
    );
    assert.equal(unapprovedPayAttempt.ok, false);

    // 8. Step 2C: Director clicks APPROVED -> Accountant Paid button UNLOCKS!
    const approvedDntt = applyDnttTierApproval(
      acctSignedDntt,
      'DIRECTOR',
      director,
      '2026-06-02T10:00:00Z',
      undefined,
      users
    );
    assert.equal(approvedDntt.status, 'APPROVED_WAITING_PAYMENT');
    assert.equal(isDnttDirectorApproved(approvedDntt), true);
    assert.equal(canDirectorApproveDnttNow(approvedDntt, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, accountant, project), true);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, accountant, project, true), false);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, purchasing, project), false);

    // 9. Step 2D: ĐNTT after PAID -> Accountant Paid button hides again
    const paidDntt = { ...approvedDntt, status: 'PAID' } as PaymentRequest;
    assert.equal(canAccountantConfirmDnttPaidNow(paidDntt, accountant, project), false);
  });

  it('re-opens Director APPROVED on paid/revised (Rev.02) PO & PAID ĐNTT while preserving signatures and PAID status', () => {
    const users = [director, accountant, pm, gdda, purchasing, supervisor];

    // Paid PO adjusted to Rev.02 (like Perfecthome): keeps requesterSignature & pmApproval, clears directorApproval
    const paidPoRev01 = {
      id: 'po-perfecthome',
      poNumber: '2026.05.01 - PFH - NIKKOH - NK-2026-01 - 01',
      revision: 1,
      poDate: '2026-05-01',
      partnerType: 'SUBCONTRACTOR',
      partnerName: 'Perfecthome',
      partnerCode: 'PFH',
      category: 'Nhà thầu phụ',
      workScope: 'Thi công nội thất',
      preTaxAmount: 100_000_000,
      vatPercent: 8,
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      status: 'COMPLETED',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      requesterSignature: {
        userId: purchasing.id,
        userName: purchasing.name,
        roleLabel: 'Purchasing',
        signatureUrl: purchasing.signatureUrl,
        signedAt: '2026-05-01T08:00:00Z',
      },
      pmApproval: {
        userId: pm.id,
        userName: pm.name,
        roleLabel: 'PM',
        signatureUrl: pm.signatureUrl,
        signedAt: '2026-05-01T07:00:00Z',
      },
      directorApproval: {
        userId: director.id,
        userName: director.name,
        roleLabel: 'Giám đốc',
        signatureUrl: director.signatureUrl,
        signedAt: '2026-05-01T09:00:00Z',
      },
      installments: [
        { id: 'i-1', label: 'Đợt 1', percent: 100, amount: 108_000_000, isPaid: true, paidDate: '2026-05-05' },
      ],
      items: [{ id: 'it-1', name: 'Nội thất', unit: 'Gói', quantity: 1, unitPrice: 100_000_000, total: 100_000_000 }],
      editHistory: [],
    } as unknown as PurchaseOrder;

    const projRev = {
      ...project,
      purchaseOrders: [paidPoRev01],
      paymentRequests: [],
      kt02Entries: [],
    } as Project;

    const adjRes = applyPoAdjustmentWithRevision(
      projRev,
      paidPoRev01.id,
      purchasing,
      { preTaxAmount: 110_000_000, vatPercent: 8, reason: 'Điều chỉnh khối lượng phát sinh' },
      '2026-05-10T10:00:00Z'
    );
    assert.equal(adjRes.ok, true);
    const poRev02 = adjRes.updatedPo!;
    assert.equal(poRev02.revision, 2);
    assert.equal(poRev02.requesterSignature?.signatureUrl, 'https://cdn/sig-pur.png');
    assert.equal(poRev02.pmApproval?.signatureUrl, 'https://cdn/sig-pm.png');
    assert.equal(poRev02.directorApproval, undefined);

    // Director MUST see Approve button on paid Rev.02 PO!
    assert.equal(canDirectorApprovePoNow(poRev02, director), true);

    // Auto-resolve PO 3-column signatures
    const poSigsBefore = resolvePoFooterSignatures(projRev, poRev02, users);
    assert.equal(poSigsBefore.requesterSigUrl, 'https://cdn/sig-pur.png');
    assert.equal(poSigsBefore.pmSigUrl, 'https://cdn/sig-pm.png');
    assert.equal(poSigsBefore.showDirectorApprovedStamp, false);

    // Director approves Rev.02 PO -> stamps APPROVED & Director signature
    const poRev02Approved = applyPoTierApproval(poRev02, 'DIRECTOR', director, '2026-05-10T11:00:00Z', undefined, users);
    assert.equal(poRev02Approved.directorApproval?.signatureUrl, 'https://cdn/sig-dir.png');
    assert.equal(canDirectorApprovePoNow(poRev02Approved, director), false);
    const poSigsAfter = resolvePoFooterSignatures(projRev, poRev02Approved, users);
    assert.equal(poSigsAfter.dirSigUrl, 'https://cdn/sig-dir.png');
    assert.equal(poSigsAfter.showDirectorApprovedStamp, true);

    // Retroactive Director approval on already-PAID ĐNTT lacking directorApproval preserves PAID status
    const paidDnttNoDir = {
      id: 'pr-paid-nodir',
      poId: poRev02.id,
      status: 'PAID',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      paidById: accountant.id,
      paidByName: accountant.name,
    } as PaymentRequest;
    assert.equal(canDirectorApproveDnttNow(paidDnttNoDir, director), true);
    const paidDnttApproved = applyDnttTierApproval(paidDnttNoDir, 'DIRECTOR', director, '2026-05-10T12:00:00Z', undefined, users);
    assert.equal(paidDnttApproved.status, 'PAID');
    assert.equal(paidDnttApproved.directorApproval?.signatureUrl, 'https://cdn/sig-dir.png');
    assert.equal(canDirectorApproveDnttNow(paidDnttApproved, director), false);
  });
});


