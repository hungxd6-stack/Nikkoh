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
  canCancelProposalOrPo,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canEditUserSignature,
  canOpenOrSubmitDnttForPo,
  canPurchasingSignDnttNow,
  canSubmitDocumentForApproval,
  isDnttSubmittedForApproval,
  isPoSubmittedForApproval,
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

    // 2. Full 3-step ĐNTT pipeline + badge gating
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

    // Step 2A: Purchasing submits ĐNTT (after PO is Director-approved) -> COMPLETED with requesterSignature (waiting for Accountant)
    const approvedPo = { ...poObj, directorApproval: { userId: director.id, userName: director.name, roleLabel: 'Giám đốc', signedAt: '2026-06-05T08:30:00Z' } };
    const completedRes = completePaymentRequest([draftReq], purchasing, 'pr-3step', '2026-06-05T09:00:00Z', [approvedPo]);
    assert.equal(completedRes.ok, true);
    const step1Req = applyDnttTierApproval(completedRes.paymentRequest!, 'REQUESTER', purchasing, '2026-06-05T09:00:00Z');
    const projStep1 = {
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
      purchaseOrders: [approvedPo],
      paymentRequests: [step1Req],
    } as Project;

    // Step 2A: Purchasing signed -> Accountant badge = 1 (Step 2B: sign ĐNTT), Director badge remains 0
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep1, director, [], '2026-06-05', users).purchaseOrders, 0);
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep1, accountant, [], '2026-06-05', users).purchaseOrders, 1);

    // Step 2B: Accountant signs ĐNTT -> Director badge lights up! Accountant payment badge stays 0 until Director APPROVED
    const step1bReq = applyDnttTierApproval(step1Req, 'ACCOUNTANT', accountant, '2026-06-05T09:30:00Z');
    const projStep1b = { ...projStep1, paymentRequests: [step1bReq] } as Project;
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep1b, director, [], '2026-06-05', users).purchaseOrders, 1);
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep1b, accountant, [], '2026-06-05', users).purchaseOrders, 0);

    // Step 2C: Director approves (APPROVED) -> APPROVED_WAITING_PAYMENT, Accountant payment badge lights up!
    const step2Req = applyDnttTierApproval(step1bReq, 'DIRECTOR', director, '2026-06-05T10:00:00Z');
    assert.equal(step2Req.status, 'APPROVED_WAITING_PAYMENT');
    const projStep2 = { ...projStep1b, paymentRequests: [step2Req] } as Project;
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep2, director, [], '2026-06-05', users).purchaseOrders, 0);
    assert.equal(evaluateWorkspaceTabPendingCounts(projStep2, accountant, [], '2026-06-05', users).purchaseOrders, 1);

    // Step 3: Accountant confirms payment -> PAID
    const paidRes = confirmPaymentRequestPaid(
      projStep2,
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

  it('strictly locks Director APPROVED and Accountant Paid buttons while PO or ĐNTT is DRAFT and unlocks step-by-step', () => {
    // 1. PO DRAFT: Director MUST NOT see Approve button (even if stale requesterSignature exists on DRAFT or unsaved draft)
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
    assert.equal(canDirectorApprovePoNow(draftPo, director), false);
    assert.equal(canDirectorApprovePoNow(draftPoWithStaleSig, director), false);
    assert.equal(canDirectorApprovePoNow(draftPo, purchasing), false);

    // 2. PO after Purchasing clicks "✓ Chốt & Gửi duyệt" (COMPLETED + requesterSignature): Director button unlocks
    const submittedPo = applyPoTierApproval(
      { ...draftPo, status: 'COMPLETED' } as PurchaseOrder,
      'REQUESTER',
      purchasing,
      '2026-06-01T09:00:00Z'
    );
    assert.equal(isPoSubmittedForApproval(submittedPo), true);
    assert.equal(canDirectorApprovePoNow(submittedPo, director), true);
    assert.equal(canDirectorApprovePoNow(submittedPo, director, true), false); // unsaved draft still locked
    assert.equal(canDirectorApprovePoNow(submittedPo, accountant), false);

    // 3b. Stage 1 -> Stage 2 lock: ĐNTT locked while PO lacks Director approval, unlocks once PO is APPROVED
    const approvedPo = applyPoTierApproval(
      submittedPo,
      'DIRECTOR',
      director,
      '2026-06-01T10:00:00Z'
    );
    assert.equal(canOpenOrSubmitDnttForPo(submittedPo), false);
    assert.equal(canOpenOrSubmitDnttForPo(approvedPo), true);

    // 4. ĐNTT DRAFT: Purchasing sign allowed only when PO is Director APPROVED; Accountant & Director & Paid locked
    const draftDntt = {
      id: 'pr-draft-lock',
      poId: 'po-draft-lock',
      installmentId: 'i-1',
      status: 'DRAFT',
      requestedAmount: 10_000_000,
      actualPaymentAmount: 10_000_000,
      editHistory: [],
    } as unknown as PaymentRequest;

    assert.equal(canPurchasingSignDnttNow(draftDntt, purchasing, project, submittedPo), false);
    assert.equal(canPurchasingSignDnttNow(draftDntt, purchasing, project, approvedPo), true);
    assert.equal(isDnttSubmittedForApproval(draftDntt), false);
    assert.equal(canAccountantSignDnttNow(draftDntt, accountant), false);
    assert.equal(canDirectorApproveDnttNow(draftDntt, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(draftDntt, accountant, project, false, approvedPo), false);

    // Confirming payment on DRAFT ĐNTT must fail in pure business logic as well
    const draftPayAttempt = confirmPaymentRequestPaid(
      {
        ...project,
        purchaseOrders: [approvedPo],
        paymentRequests: [draftDntt],
      } as Project,
      accountant,
      draftDntt.id,
      { paidAmount: 10_000_000, paidDate: '2026-06-02' }
    );
    assert.equal(draftPayAttempt.ok, false);

    // 5A. ĐNTT Step 2A — Purchasing signs & sends to Accountant:
    //     Accountant sign unlocks; Director & Paid MUST STILL stay locked until Accountant signs!
    const submittedDntt = applyDnttTierApproval(
      { ...draftDntt, status: 'COMPLETED' } as PaymentRequest,
      'REQUESTER',
      purchasing,
      '2026-06-02T08:00:00Z'
    );
    assert.equal(isDnttSubmittedForApproval(submittedDntt), true);
    assert.equal(canAccountantSignDnttNow(submittedDntt, accountant), true);
    assert.equal(canDirectorApproveDnttNow(submittedDntt, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(submittedDntt, accountant, project, false, approvedPo), false);

    // 5B. ĐNTT Step 2B — Accountant signs ĐNTT -> Director APPROVED unlocks; Paid STILL locked!
    const acctSignedDntt = applyDnttTierApproval(
      submittedDntt,
      'ACCOUNTANT',
      accountant,
      '2026-06-02T08:30:00Z'
    );
    assert.equal(canAccountantSignDnttNow(acctSignedDntt, accountant), false);
    assert.equal(canDirectorApproveDnttNow(acctSignedDntt, director), true);
    assert.equal(canDirectorApproveDnttNow(acctSignedDntt, director, true), false);
    assert.equal(canDirectorApproveDnttNow(acctSignedDntt, accountant), false);
    assert.equal(canAccountantConfirmDnttPaidNow(acctSignedDntt, accountant, project, false, approvedPo), false);

    // 6. Returning ĐNTT to DRAFT clears requesterSignature & accountantApproval and re-locks Director & Accountant Paid buttons
    const returnedRes = accountantReturnPaymentRequestToPurchasing(
      [acctSignedDntt],
      accountant,
      acctSignedDntt.id,
      'Bổ sung hóa đơn GTGT',
      '2026-06-02T09:00:00Z'
    );
    assert.equal(returnedRes.ok, true);
    assert.equal(returnedRes.paymentRequest?.status, 'DRAFT');
    assert.equal(returnedRes.paymentRequest?.requesterSignature, undefined);
    assert.equal(isDnttSubmittedForApproval(returnedRes.paymentRequest), false);
    assert.equal(canDirectorApproveDnttNow(returnedRes.paymentRequest, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(returnedRes.paymentRequest, accountant, project, false, approvedPo), false);

    // 7. ĐNTT Step 2C — Director clicks "✓ Giám đốc Duyệt ĐNTT (APPROVED)" (APPROVED_WAITING_PAYMENT):
    //    Director button hides; Accountant Paid button unlocks!
    const approvedDntt = applyDnttTierApproval(
      acctSignedDntt,
      'DIRECTOR',
      director,
      '2026-06-02T10:00:00Z'
    );
    assert.equal(approvedDntt.status, 'APPROVED_WAITING_PAYMENT');
    assert.equal(canDirectorApproveDnttNow(approvedDntt, director), false);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, accountant, project, false, approvedPo), true);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, accountant, project, true, approvedPo), false);
    assert.equal(canAccountantConfirmDnttPaidNow(approvedDntt, purchasing, project, false, approvedPo), false);

    // 8. ĐNTT after PAID: Accountant Paid button hides; if Rev.02 cleared directorApproval, Director re-approval button re-opens!
    const paidDntt = { ...approvedDntt, status: 'PAID' } as PaymentRequest;
    assert.equal(canAccountantConfirmDnttPaidNow(paidDntt, accountant, project, false, approvedPo), false);
    assert.equal(canDirectorApproveDnttNow(paidDntt, director), false);
    const paidRevPendingDirector = { ...paidDntt, directorApproval: undefined } as PaymentRequest;
    assert.equal(canDirectorApproveDnttNow(paidRevPendingDirector, director), true);
  });

  it('allows Director re-approval on PAID Rev.02 PO/ĐNTT, auto-resolves PO signatures from users, and guards cancellation permissions', () => {
    const users = [director, accountant, pm, gdda, purchasing, supervisor];
    const paidRevPo = {
      id: 'po-rev2',
      poNumber: '2026.12.01 - TH - NIKKOH - NK-01 - 00',
      revision: 2,
      poDate: '2026-12-01',
      status: 'COMPLETED',
      createdById: purchasing.id,
      createdByName: purchasing.name,
      installments: [{ id: 'i-1', label: 'Đợt 1', percent: 100, amount: 2_400_000, isPaid: true }],
      poRevisions: [
        {
          id: 'rev-1',
          revisionNo: 2,
          actorId: accountant.id,
          actorName: accountant.name,
          actorRole: 'ACCOUNTANT',
          timestamp: '2026-12-10T08:00:00Z',
          reason: 'Cập nhật miễn thuế TNCN < 5 triệu',
          changes: [],
        },
      ],
    } as unknown as PurchaseOrder;

    // Director can re-approve PAID Rev.02 when directorApproval was reset by revision adjustment
    assert.equal(canDirectorApprovePoNow(paidRevPo, director), true);

    // Footer auto-lookup resolves Purchasing signature from users & hides Director APPROVED stamp until Rev.02 re-approved
    const sigsBeforeReapprove = resolvePoFooterSignatures(paidRevPo, users, project);
    assert.equal(sigsBeforeReapprove.requesterSigUrl, 'https://cdn/sig-pur.png');
    assert.equal(sigsBeforeReapprove.showDirectorApprovedStamp, false);

    const reapprovedPo = applyPoTierApproval(paidRevPo, 'DIRECTOR', director, '2026-12-11T09:00:00Z');
    const sigsAfterReapprove = resolvePoFooterSignatures(reapprovedPo, users, project);
    assert.equal(sigsAfterReapprove.dirSigUrl, 'https://cdn/sig-dir.png');
    assert.equal(sigsAfterReapprove.showDirectorApprovedStamp, true);

    // Cancellation allowed for lead PM, Purchasing, Director on unapproved unpaid PO; blocked for Accountant/Supervisor & approved/paid POs
    const draftPo = {
      id: 'po-draft-cancel',
      status: 'DRAFT',
      installments: [{ id: 'i-1', isPaid: false }],
    } as unknown as PurchaseOrder;
    assert.equal(canCancelProposalOrPo(pm, project, { kind: 'PO', po: draftPo }), true);
    assert.equal(canCancelProposalOrPo(otherPm, project, { kind: 'PO', po: draftPo }), false);
    assert.equal(canCancelProposalOrPo(purchasing, project, { kind: 'PO', po: draftPo }), true);
    assert.equal(canCancelProposalOrPo(director, project, { kind: 'PO', po: draftPo }), true);
    assert.equal(canCancelProposalOrPo(accountant, project, { kind: 'PO', po: draftPo }), false);
    assert.equal(canCancelProposalOrPo(supervisor, project, { kind: 'PO', po: draftPo }), false);
    assert.equal(canCancelProposalOrPo(director, project, { kind: 'PO', po: reapprovedPo }), false);
    assert.equal(canCancelProposalOrPo(director, project, { kind: 'PO', po: paidRevPo }), false);
  });
});


