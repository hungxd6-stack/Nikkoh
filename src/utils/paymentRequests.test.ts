import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, PurchaseOrder, UserAccount } from '../types/nikkoh';
import { computeKt02RowMetrics } from './kt02';
import { applyDnttTierApproval } from './documentApprovals';
import {
  buildFinalSettlementSaveUpdates,
  completePaymentRequest,
  computeFinalSettlementDnttBreakdown,
  computePoDnttRemainingSummary,
  confirmPaymentRequestPaid,
  collapseSplitDnttForFullBankPayment,
  createAdHocPaymentRequest,
  findSettlementRemainderCoveredByOtherPo,
  shouldCreateSettlementFollowUpInstallment,
  stripPaidSettlementAmountOverrides,
  syncPaymentRequestsWithPurchaseOrders,
  upsertPaymentRequestDetails,
} from './paymentRequests';
import { isPoFullyPaid } from './poAddendumWorkflow';
import { evaluatePurchaseOrdersTabAlerts } from './projectAlerts';
import { computePoFinancials } from './purchaseOrders';
import { normalizeLegacyProject } from './questBoard';

const mkUser = (id: string, role: UserAccount['role'], name = id): UserAccount => ({
  id,
  name,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 20_000_000,
  onTimeRate: 95,
  qaScore: 95,
  completedCount: 2,
  specialty: 'Interior',
});

const mkPo = (overrides: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id: 'po-tav-01',
  poNumber: '2026.06.10 - TAV - NIKKOH - NK-2026-969 - 00',
  revision: 0,
  poDate: '2026-06-10',
  partnerType: 'SUBCONTRACTOR',
  partnerCode: 'TAV',
  partnerName: 'CÔNG TY CP NỘI THẤT TAV',
  partnerAttention: 'Mr Thắng',
  partnerAddress: 'Hà Nội',
  partnerEmail: 'tav@example.vn',
  partnerMobile: '0904000111',
  partnerTaxCode: '0109998888',
  refText: 'BG-05',
  workScope: 'Thi công nội thất tầng 8',
  preTaxAmount: 200_000_000,
  vatPercent: 0,
  contractNumber: '1006/2026/HĐTC/NIKKOH - TAV',
  installments: [
    {
      id: 'inst-1',
      label: 'Đợt 1 - Tạm ứng',
      percent: 50,
      amount: 100_000_000,
      dueCondition: 'Sau khi ký hợp đồng',
      paymentDays: 7,
      isPaid: false,
    },
    {
      id: 'inst-2',
      label: 'Đợt 2',
      percent: 50,
      amount: 100_000_000,
      dueCondition: 'Sau khi hoàn thành lắp đặt',
      paymentDays: 10,
      isPaid: false,
    },
  ],
  bankAccountNumber: '0401000999888',
  bankName: 'VIETCOMBANK - CN THĂNG LONG',
  bankAccountHolder: 'CONG TY CP NOI THAT TAV',
  startDate: '2026-06-15',
  endDate: '2026-07-30',
  warrantyMode: 'RETENTION',
  warrantyRetentionPercent: 5,
  warrantyMonths: 12,
  status: 'COMPLETED',
  postCompletionEditedFields: [],
  contractStatus: 'COMPLETED',
  contractPostCompletionEditedFields: [],
  hdtcData: {
    contractDate: '2026-06-12',
    boqItems: [],
  },
  editHistory: [],
  createdById: 'u-pur',
  createdByName: 'Lê Thu Mua',
  createdByRole: 'PURCHASING',
  createdAt: '2026-06-10T08:00:00.000Z',
  updatedAt: '2026-06-10T08:00:00.000Z',
  ...overrides,
});

const mkProject = (pos: PurchaseOrder[]): Project => ({
  id: 'p-test',
  code: 'NK-2026-969',
  name: 'RMIT Tầng 8',
  client: 'RMIT',
  location: 'Hà Nội',
  startDate: '2026-06-01',
  endDate: '2026-08-30',
  contractValue: 1_500_000_000,
  estimatedSubcontractorCost: 500_000_000,
  suppliers: [],
  estimatedMaterialCost: 200_000_000,
  managementCost: 50_000_000,
  diplomaticCost: 10_000_000,
  expectedProfitMargin: 25,
  bonusPoolRate: 12,
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-sa',
  createdByRole: 'SUPER_ADMIN',
  stage: 'IN_EXECUTION',
  directorId: 'u-gd1',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-gd1', 'u-pm1', 'u-pur', 'u-kt'],
  leadPmId: 'u-pm1',
  questSlots: [],
  expenses: [],
  kt02Entries: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'NK-SMP',
    revision: 'Rev.01',
    issueDate: '2026-06-01',
    designer: 'Nikkoh',
    drawingBasis: 'TK',
    contactPerson: '',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
  purchaseOrders: pos,
});

test('Auto-creates ĐNTT per PO installment and migrates existing running projects cleanly', () => {
  const po = mkPo();
  const rawLegacy = mkProject([po]);
  delete rawLegacy.paymentRequests;

  const migrated = normalizeLegacyProject(rawLegacy);
  assert.equal(migrated.paymentRequests?.length, 2);

  const req1 = migrated.paymentRequests![0];
  assert.equal(req1.projectTitleHeader, 'Thi công nội thất tầng 8 - RMIT Tầng 8');
  assert.equal(req1.basisType, 'CONTRACT');
  assert.equal(req1.contractNumber, '1006/2026/HĐTC/NIKKOH - TAV');
  assert.equal(req1.contractDate, '2026-06-12');
  assert.equal(req1.partnerName, 'CÔNG TY CP NỘI THẤT TAV');
  assert.equal(req1.contractTotalAmount, 200_000_000);
  assert.equal(req1.requestedAmount, 100_000_000);
  assert.equal(req1.actualPaymentAmount, 100_000_000);
  assert.equal(req1.bankAccountNumber, '0401000999888');
  assert.equal(req1.status, 'DRAFT');

  // Idempotent second run produces no duplicates
  const migratedAgain = normalizeLegacyProject(migrated);
  assert.equal(migratedAgain.paymentRequests?.length, 2);

  // Small PO <= 5M falls back to PO basis directly
  const smallPo = mkPo({
    id: 'po-small',
    poNumber: '2026.06.11 - NCC - NIKKOH - NK-2026-969 - 01',
    preTaxAmount: 4_000_000,
    vatPercent: 0,
    contractNumber: '',
    installments: [
      {
        id: 'inst-small-1',
        label: 'Đợt 1 - Thanh toán 100%',
        percent: 100,
        amount: 4_000_000,
        dueCondition: 'Giao hàng',
        isPaid: false,
      },
    ],
  });
  const smallSync = syncPaymentRequestsWithPurchaseOrders(mkProject([smallPo]));
  assert.equal(smallSync.paymentRequests[0].basisType, 'PO');
  assert.equal(smallSync.paymentRequests[0].contractNumber, smallPo.poNumber);
});

test('Completing ĐNTT clears draft state, triggers Accountant alert, and tracks post-completion edits', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Lê Thu Mua');
  const proj = normalizeLegacyProject(mkProject([mkPo()]));
  const reqId = proj.paymentRequests![0].id;

  const doneRes = completePaymentRequest(proj.paymentRequests!, pur, reqId, '2026-06-15T09:00:00.000Z');
  assert.equal(doneRes.ok, true);
  assert.equal(doneRes.paymentRequest!.status, 'COMPLETED');
  assert.equal(doneRes.paymentRequest!.postCompletionEditedFields.length, 0);

  // Alerts should highlight the COMPLETED ĐNTT waiting for Accountant signature
  const alerts = evaluatePurchaseOrdersTabAlerts({
    ...proj,
    paymentRequests: doneRes.paymentRequests,
  });
  assert.ok(alerts.some((a) => a.id === `dntt-pending-acct-sign-${reqId}` && a.severity === 'danger'));

  // Edit after completion -> highlights changed fields & writes editHistory
  const editRes = upsertPaymentRequestDetails(
    doneRes.paymentRequests!,
    pur,
    reqId,
    { note: 'Bổ sung hóa đơn GTGT bản gốc' },
    '2026-06-15T10:00:00.000Z'
  );
  assert.equal(editRes.ok, true);
  assert.ok(editRes.paymentRequest!.postCompletionEditedFields.includes('note'));
  assert.equal(editRes.paymentRequest!.editHistory.length, 1);
  assert.equal(editRes.paymentRequest!.editHistory[0].fieldKey, 'note');
});

test('Accountant partial payment (100M -> 30M) splits 70M remainder row on PO without changing poNumber and syncs KT-02', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Lê Thu Mua');
  const acct = mkUser('u-kt', 'ACCOUNTANT', 'Nguyễn Kế Toán');
  const project = normalizeLegacyProject(mkProject([mkPo()]));
  const req2 = project.paymentRequests![1]; // Đợt 2: 100.000.000 VNĐ

  const dir = mkUser('u-dir', 'SUPER_ADMIN', 'Nguyễn Duy Hưng');
  const done = completePaymentRequest(project.paymentRequests!, pur, req2.id);
  const approvedReqs = done.paymentRequests!.map((r) =>
    r.id === req2.id
      ? applyDnttTierApproval(
          applyDnttTierApproval(r, 'ACCOUNTANT', acct, '2026-06-19T09:00:00.000Z'),
          'DIRECTOR',
          dir,
          '2026-06-19T10:00:00.000Z'
        )
      : r
  );
  const completedProj: Project = { ...project, paymentRequests: approvedReqs };

  // Accountant pays only 30.000.000 VNĐ instead of 100.000.000 VNĐ
  const payRes = confirmPaymentRequestPaid(
    completedProj,
    acct,
    req2.id,
    {
      paidAmount: 30_000_000,
      paidDate: '2026-06-20',
      voucherNumber: 'UNC-2026-088',
      adjustmentNote: 'Chi đợt 1 theo cân đối ngân sách',
    },
    '2026-06-20T14:00:00.000Z'
  );

  assert.equal(payRes.ok, true);
  const updated = payRes.project!;
  const updatedPo = updated.purchaseOrders![0];

  // Original PO number & revision MUST NOT change
  assert.equal(updatedPo.poNumber, '2026.06.10 - TAV - NIKKOH - NK-2026-969 - 00');
  assert.equal(updatedPo.revision, 0);

  // PO now has 3 installments: Đợt 1 (100M unpaid), Đợt 2 (30M paid), Đợt 2 (Bổ sung phần còn lại) (70M unpaid)
  assert.equal(updatedPo.installments.length, 3);
  assert.equal(updatedPo.installments[1].isPaid, true);
  assert.equal(updatedPo.installments[1].amount, 30_000_000);
  assert.equal(updatedPo.installments[2].label, 'Đợt 2 (Bổ sung phần còn lại)');
  assert.equal(updatedPo.installments[2].amount, 70_000_000);
  assert.equal(updatedPo.installments[2].isPaid, false);
  assert.equal(updatedPo.installments[2].isRemainderSplit, true);

  // PO financial summary accurately shows paidTotal = 30M & remaining = 160M (incl retention)
  const fin = computePoFinancials(updatedPo);
  assert.equal(fin.paidTotal, 30_000_000);

  // Remainder ĐNTT is auto-created and ready to open
  assert.ok(payRes.remainderPaymentRequest);
  assert.equal(payRes.remainderPaymentRequest!.requestedAmount, 70_000_000);
  assert.equal(payRes.remainderPaymentRequest!.status, 'DRAFT');

  // KT-02 reflects Paid = 30M and Remaining debt accurately
  const kt02Row = updated.kt02Entries!.find((e) => e.purchaseOrderId === updatedPo.id)!;
  assert.ok(kt02Row);
  const kt02Metrics = computeKt02RowMetrics(kt02Row);
  assert.equal(kt02Metrics.paidTotal, 30_000_000);
  assert.equal(kt02Metrics.remainingTotal, 170_000_000);
  assert.equal(kt02Metrics.remainingPayableNow, 160_000_000); // after 5% retention (10M)

  // Recursive partial split: Purchasing submits the 70M remainder ĐNTT, then Accountant pays 20M -> leaves 50M
  const remReqId = payRes.remainderPaymentRequest!.id;
  const remDone = completePaymentRequest(updated.paymentRequests!, pur, remReqId);
  assert.equal(remDone.ok, true);
  const remApprovedReqs = remDone.paymentRequests!.map((r) =>
    r.id === remReqId
      ? applyDnttTierApproval(
          applyDnttTierApproval(r, 'ACCOUNTANT', acct, '2026-06-24T09:00:00.000Z'),
          'DIRECTOR',
          dir,
          '2026-06-24T10:00:00.000Z'
        )
      : r
  );
  const updatedWithSubmittedRem: Project = {
    ...updated,
    paymentRequests: remApprovedReqs,
  };
  const payRes2 = confirmPaymentRequestPaid(
    updatedWithSubmittedRem,
    acct,
    remReqId,
    {
      paidAmount: 20_000_000,
      paidDate: '2026-06-25',
      voucherNumber: 'UNC-2026-099',
    },
    '2026-06-25T14:00:00.000Z'
  );
  assert.equal(payRes2.ok, true);
  const updatedPo2 = payRes2.project!.purchaseOrders![0];
  assert.equal(updatedPo2.installments.length, 4);
  assert.equal(updatedPo2.installments[2].isPaid, true);
  assert.equal(updatedPo2.installments[2].amount, 20_000_000);
  assert.equal(updatedPo2.installments[3].label, 'Đợt 2 (Bổ sung phần còn lại)');
  assert.equal(updatedPo2.installments[3].amount, 50_000_000);
  assert.equal(computePoFinancials(updatedPo2).paidTotal, 50_000_000);
});

test('Rejects unauthorized adjustment or overpayment above requested installment amount', () => {
  const pm = mkUser('u-pm1', 'PM', 'PM');
  const acct = mkUser('u-kt', 'ACCOUNTANT', 'Kế toán');
  const project = normalizeLegacyProject(mkProject([mkPo()]));
  const reqId = project.paymentRequests![0].id;

  const pmAttempt = confirmPaymentRequestPaid(project, pm, reqId, {
    paidAmount: 50_000_000,
    paidDate: '2026-06-20',
  });
  assert.equal(pmAttempt.ok, false);

  const overPay = confirmPaymentRequestPaid(project, acct, reqId, {
    paidAmount: 150_000_000,
    paidDate: '2026-06-20',
  });
  assert.equal(overPay.ok, false);
});

test('isPoFullyPaid unlocks partially-paid PO (including single paid advance from KT-02) and locks only when remaining <= 0', () => {
  // KT-02 imported PO: contract = 200M (100% gross), only 1 advance installment of 60M recorded as paid
  const partialKt02Po = mkPo({
    preTaxAmount: 200_000_000,
    vatPercent: 0,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    installments: [
      {
        id: 'inst-adv-1',
        label: 'Đợt 1 - Tạm ứng',
        percent: 30,
        amount: 60_000_000,
        dueCondition: 'Đã chi từ KT-02',
        isPaid: true,
        paidDate: '2026-06-10',
      },
    ],
  });
  assert.equal(isPoFullyPaid(partialKt02Po, []), false);

  // Full payment: paidSum === 200M -> locked
  const fullPo = mkPo({
    preTaxAmount: 200_000_000,
    vatPercent: 0,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 30,
        amount: 60_000_000,
        dueCondition: 'Tạm ứng',
        isPaid: true,
      },
      {
        id: 'inst-2',
        label: 'Đợt 2 - Quyết toán',
        percent: 70,
        amount: 140_000_000,
        dueCondition: 'Quyết toán',
        isPaid: true,
      },
    ],
  });
  assert.equal(isPoFullyPaid(fullPo, []), true);

  // If Case A finalSettlementAmount increases to 220M after 200M paid -> unlocked again
  const increasedSettlementPo = { ...fullPo, finalSettlementAmount: 220_000_000 };
  assert.equal(isPoFullyPaid(increasedSettlementPo, []), false);
});

test('computeFinalSettlementDnttBreakdown calculates all 7 reconciliation rows for Case A volume delta + Case B addendum', () => {
  const rootPo = mkPo({
    id: 'po-root',
    preTaxAmount: 100_000_000,
    vatPercent: 0,
    warrantyMode: 'RETENTION',
    warrantyRetentionPercent: 5,
    warrantyMonths: 12,
    finalSettlementAmount: 95_000_000, // Case A: giảm khối lượng -5.000.000 VND
    finalSettlementNote: 'Căn cứ BB nghiệm thu KL số 01/2026',
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 20,
        amount: 20_055_600,
        dueCondition: 'Tạm ứng',
        isPaid: true,
        paidDate: '2026-06-05',
      },
      {
        id: 'inst-2',
        label: 'Đợt 2 - Quyết toán',
        percent: 80,
        amount: 79_944_400,
        dueCondition: 'Quyết toán',
        isPaid: false,
      },
    ],
  });

  const addendumPo = mkPo({
    id: 'po-ps-01',
    poNumber: '2026.06.10 - TAV - NIKKOH - NK-2026-969 - 00-PS01',
    contractNumber: 'PL01/1006/2026/HĐTC/NIKKOH-TAV',
    isAddendum: true,
    parentPoId: 'po-root',
    preTaxAmount: 15_000_000, // Case B: +15.000.000 VND
    vatPercent: 0,
    installments: [],
  });

  const project = mkProject([rootPo, addendumPo]);
  const synced = syncPaymentRequestsWithPurchaseOrders(project);
  const finalReq = synced.paymentRequests.find(
    (r) => r.poId === 'po-root' && r.installmentId === 'inst-2'
  )!;

  const bd = computeFinalSettlementDnttBreakdown(
    { purchaseOrders: synced.purchaseOrders, paymentRequests: synced.paymentRequests },
    rootPo,
    finalReq
  );

  assert.equal(bd.isFinalStage, true);
  assert.equal(bd.baseContractAmount, 100_000_000);
  assert.equal(bd.hasVolumeAdjustment, true);
  assert.equal(bd.volumeAdjustmentDelta, -5_000_000);
  assert.equal(bd.volumeAdjustmentNote, 'Căn cứ BB nghiệm thu KL số 01/2026');
  assert.equal(bd.hasAddendums, true);
  assert.equal(bd.addendumTotal, 15_000_000);
  assert.equal(bd.addendums[0].contractNumber, 'PL01/1006/2026/HĐTC/NIKKOH-TAV');
  // (4) = 100M - 5M + 15M = 110M
  assert.equal(bd.totalFinalSettlement, 110_000_000);
  // (5) = 20.055.600
  assert.equal(bd.priorPaidTotal, 20_055_600);
  assert.ok(bd.priorPaidDetailText.includes('Đợt 1 đã chi 20.055.600 VND'));
  // (6) = 5% of 110M = 5.5M
  assert.equal(bd.warrantyRetentionAmount, 5_500_000);
  // (7) = 110M - 20.055.600 - 5.5M = 84.444.400
  assert.equal(bd.thisTimePayment, 84_444_400);
});

test('createAdHocPaymentRequest splits independent dnttList installments while keeping Đợt 1 PAID & APPROVED immutable', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Lê Thu Mua');
  const acct = mkUser('u-acct', 'ACCOUNTANT', 'Nguyễn Kế Toán');
  const dir = mkUser('u-dir', 'SUPER_ADMIN', 'Nguyễn Duy Hưng');
  dir.signatureUrl = 'https://example.com/sig-dir.png';
  acct.signatureUrl = 'https://example.com/sig-acct.png';
  pur.signatureUrl = 'https://example.com/sig-pur.png';

  const approvedPo = mkPo({
    preTaxAmount: 200_000_000,
    vatPercent: 0,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    directorApproval: {
      userId: dir.id,
      userName: dir.name,
      roleLabel: 'Giám đốc',
      signatureUrl: dir.signatureUrl,
      signedAt: '2026-06-11T09:00:00.000Z',
    },
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 - Tạm ứng',
        percent: 25,
        amount: 50_000_000,
        dueCondition: 'Tạm ứng',
        isPaid: false,
      },
      {
        id: 'inst-2',
        label: 'Đợt Quyết toán',
        percent: 75,
        amount: 150_000_000,
        dueCondition: 'Quyết toán',
        isPaid: false,
      },
    ],
  });

  let project = mkProject([approvedPo]);
  const initialSync = syncPaymentRequestsWithPurchaseOrders(project, pur);
  project = {
    ...project,
    purchaseOrders: initialSync.purchaseOrders,
    paymentRequests: initialSync.paymentRequests,
  };

  // Complete, Director approve & Accountant pay Đợt 1
  const d1 = project.paymentRequests!.find((r) => r.installmentId === 'inst-1')!;
  const d1Completed = completePaymentRequest(
    project.paymentRequests!,
    pur,
    d1.id,
    '2026-06-12T08:00:00.000Z',
    project.purchaseOrders
  );
  assert.equal(d1Completed.ok, true);
  const d1ReqSigned = applyDnttTierApproval(
    d1Completed.paymentRequest!,
    'REQUESTER',
    pur,
    '2026-06-12T08:00:00.000Z'
  );
  const d1AcctSigned = applyDnttTierApproval(
    d1ReqSigned,
    'ACCOUNTANT',
    acct,
    '2026-06-12T09:00:00.000Z'
  );
  const d1DirApproved = applyDnttTierApproval(
    d1AcctSigned,
    'DIRECTOR',
    dir,
    '2026-06-12T10:00:00.000Z'
  );
  project = {
    ...project,
    paymentRequests: project.paymentRequests!.map((r) =>
      r.id === d1.id ? d1DirApproved : r
    ),
  };
  const d1Paid = confirmPaymentRequestPaid(
    project,
    acct,
    d1.id,
    {
      paidAmount: 50_000_000,
      paidDate: '2026-06-15',
      voucherNumber: 'UNC-001',
    },
    '2026-06-15T14:00:00.000Z'
  );
  assert.equal(d1Paid.ok, true);
  project = d1Paid.project!;

  // Check remaining summary before ad-hoc split (available = 150M)
  const poAfterD1 = project.purchaseOrders![0];
  const summaryBefore = computePoDnttRemainingSummary(project, poAfterD1);
  assert.equal(summaryBefore.availableAmount, 150_000_000);

  // Reject invalid amounts
  const invalidZero = createAdHocPaymentRequest(project, pur, poAfterD1.id, {
    label: 'Đợt 2 - Đột xuất',
    amount: 0,
  });
  assert.equal(invalidZero.ok, false);
  const invalidOver = createAdHocPaymentRequest(project, pur, poAfterD1.id, {
    label: 'Đợt 2 - Đột xuất',
    amount: 160_000_000,
  });
  assert.equal(invalidOver.ok, false);

  // Create Đợt 2 - Đột xuất = 60M even though PO already has directorApproval & Đợt 1 is PAID
  const adHocRes = createAdHocPaymentRequest(
    project,
    pur,
    poAfterD1.id,
    {
      label: 'Đợt 2 - Đột xuất',
      amount: 60_000_000,
      reason: 'Chi bổ sung vật tư tiến độ',
      requestDate: '2026-06-20',
    },
    '2026-06-20T09:00:00.000Z'
  );
  assert.equal(adHocRes.ok, true);
  project = adHocRes.project!;
  const poAfterAdHoc = project.purchaseOrders![0];

  // PO now has 3 installments: Đợt 1 (50M PAID), Đợt 2 - Đột xuất (60M DRAFT), Đợt Quyết toán (90M DRAFT)
  assert.equal(poAfterAdHoc.installments.length, 3);
  assert.equal(poAfterAdHoc.installments[0].amount, 50_000_000);
  assert.equal(poAfterAdHoc.installments[0].isPaid, true);
  assert.equal(poAfterAdHoc.installments[1].label, 'Đợt 2 - Đột xuất');
  assert.equal(poAfterAdHoc.installments[1].amount, 60_000_000);
  assert.equal(poAfterAdHoc.installments[2].label, 'Đợt Quyết toán');
  assert.equal(poAfterAdHoc.installments[2].amount, 90_000_000);
  assert.equal(poAfterAdHoc.dnttList?.length, 3);

  // Đợt 1 signatures, stamp, paidDate & amount remain 100% untouched
  const d1Preserved = poAfterAdHoc.dnttList!.find((r) => r.installmentId === 'inst-1')!;
  assert.equal(d1Preserved.status, 'PAID');
  assert.equal(d1Preserved.actualPaymentAmount, 50_000_000);
  assert.equal(d1Preserved.paidDate, '2026-06-15');
  assert.equal(d1Preserved.directorApproval?.signedAt, '2026-06-12T10:00:00.000Z');
  assert.equal(d1Preserved.requesterSignature?.signedAt, '2026-06-12T08:00:00.000Z');
  assert.ok(d1Preserved.accountantApproval?.userId === acct.id);

  // Verify Đợt 2 cumulative breakdown shows Đợt 1 paid with date + remaining 90M
  const d2Pr = adHocRes.paymentRequest!;
  const bd2 = computeFinalSettlementDnttBreakdown(project, poAfterAdHoc, d2Pr);
  assert.equal(bd2.isMultiInstallmentView, true);
  assert.equal(bd2.totalFinalSettlement, 200_000_000);
  assert.equal(bd2.priorPaidTotal, 50_000_000);
  assert.equal(bd2.priorPaidItems.length, 1);
  assert.equal(bd2.priorPaidItems[0].paidDate, '2026-06-15');
  assert.equal(bd2.remainingUnpaidAfterThis, 90_000_000);

  // Verify viewing Đợt 1 does NOT include Đợt 2 in priorPaidItems
  const bd1 = computeFinalSettlementDnttBreakdown(project, poAfterAdHoc, d1Preserved);
  assert.equal(bd1.priorPaidTotal, 0);
  assert.equal(bd1.priorPaidItems.length, 0);

  // Run full 3-step lifecycle on Đợt 2 - Đột xuất
  const d2Submitted = applyDnttTierApproval(
    completePaymentRequest(
      project.paymentRequests!,
      pur,
      d2Pr.id,
      '2026-06-21T08:00:00.000Z',
      project.purchaseOrders
    ).paymentRequest!,
    'REQUESTER',
    pur,
    '2026-06-21T08:00:00.000Z'
  );
  const d2AcctSigned = applyDnttTierApproval(
    d2Submitted,
    'ACCOUNTANT',
    acct,
    '2026-06-21T08:30:00.000Z'
  );
  const d2Approved = applyDnttTierApproval(
    d2AcctSigned,
    'DIRECTOR',
    dir,
    '2026-06-21T09:00:00.000Z'
  );
  project = {
    ...project,
    paymentRequests: project.paymentRequests!.map((r) =>
      r.id === d2Pr.id ? d2Approved : r
    ),
  };
  const d2Paid = confirmPaymentRequestPaid(
    project,
    acct,
    d2Pr.id,
    {
      paidAmount: 60_000_000,
      paidDate: '2026-06-22',
      voucherNumber: 'UNC-002',
    },
    '2026-06-22T10:00:00.000Z'
  );
  assert.equal(d2Paid.ok, true);

  // Verify Đợt 3 cumulative breakdown lists both Đợt 1 & Đợt 2 with dates and remaining = 0
  const projAfterD2 = d2Paid.project!;
  const poFinal = projAfterD2.purchaseOrders![0];
  const d3Pr = poFinal.dnttList!.find((r) => r.installmentId === 'inst-2')!;
  const bd3 = computeFinalSettlementDnttBreakdown(projAfterD2, poFinal, d3Pr);
  assert.equal(bd3.isMultiInstallmentView, true);
  assert.equal(bd3.priorPaidTotal, 110_000_000);
  assert.equal(bd3.priorPaidItems.length, 2);
  assert.equal(bd3.priorPaidItems[0].paidDate, '2026-06-15');
  assert.equal(bd3.priorPaidItems[1].paidDate, '2026-06-22');
  assert.equal(bd3.thisTimePayment, 90_000_000);
  assert.equal(bd3.remainingUnpaidAfterThis, 0);
});

test('createAdHocPaymentRequest handles LABOR Net <-> 10% TNCN <-> Gross split and append when no DRAFT exists', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Lê Thu Mua');
  const laborPo = mkPo({
    id: 'po-labor-split',
    partnerType: 'LABOR',
    preTaxAmount: 100_000_000,
    vatPercent: 0,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    directorApproval: {
      userId: 'u-dir',
      userName: 'Nguyễn Duy Hưng',
      roleLabel: 'Giám đốc',
      signedAt: '2026-06-04T09:00:00.000Z',
    },
    installments: [
      {
        id: 'inst-l1',
        label: 'Đợt 1 - Tạm ứng',
        percent: 50,
        amount: 50_000_000, // Gross 50M -> Net 45M
        dueCondition: 'Tạm ứng',
        isPaid: true,
        paidDate: '2026-06-05',
      },
    ],
  });
  let project = mkProject([laborPo]);
  const synced = syncPaymentRequestsWithPurchaseOrders(project, pur);
  project = {
    ...project,
    purchaseOrders: synced.purchaseOrders,
    paymentRequests: synced.paymentRequests,
  };

  // Remaining available Net = 45M (Gross 50M). Request ad-hoc 18M Net (= 20M Gross, 2M TNCN)
  const summary = computePoDnttRemainingSummary(project, project.purchaseOrders![0]);
  assert.equal(summary.isLabor, true);
  assert.equal(summary.availableAmount, 45_000_000);

  const res = createAdHocPaymentRequest(
    project,
    pur,
    laborPo.id,
    {
      label: 'Đợt 2 - Đột xuất',
      amount: 18_000_000,
      reason: 'Thanh toán công thợ tuần 2',
      requestDate: '2026-06-10',
    },
    '2026-06-10T08:00:00.000Z'
  );
  assert.equal(res.ok, true);
  const created = res.paymentRequest!;
  assert.equal(created.isLaborTncnContract, true);
  assert.equal(created.actualPaymentAmount, 18_000_000);
  assert.equal(created.laborGrossAmount, 20_000_000);
  assert.equal(created.laborTncnTaxAmount, 2_000_000);
  assert.equal(res.purchaseOrder!.installments.length, 2);
  assert.equal(res.purchaseOrder!.dnttList?.length, 2);

  // Remaining after Đợt 2 (Gross 100M - 50M prior - 20M current = 30M Gross)
  const bd = computeFinalSettlementDnttBreakdown(
    res.project!,
    res.purchaseOrder!,
    created
  );
  assert.equal(bd.isMultiInstallmentView, true);
  assert.equal(bd.priorPaidTotal, 50_000_000);
  assert.equal(bd.remainingUnpaidAfterThis, 30_000_000);
});

test('saving a higher final settlement on a PAID dntt keeps the paid amount and leaves the difference unpaid', () => {
  const paidReq = {
    id: 'pr-ph-d1',
    poId: 'po-ph',
    installmentId: 'inst-1',
    installmentOrder: 1,
    installmentLabel: 'Đợt 1 - QUYẾT TOÁN',
    status: 'PAID' as const,
    requestedAmount: 4_813_992,
    actualPaymentAmount: 4_813_992,
    paidDate: '2026-12-07',
    isLaborTncnContract: false,
  };
  const po = mkPo({
    id: 'po-ph',
    preTaxAmount: 4_457_400,
    vatPercent: 8,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    finalSettlementAmount: 19_399_096,
    finalSettlementNote: 'Căn cứ Biên bản nghiệm thu khối lượng thực tế',
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 - QUYẾT TOÁN',
        percent: 100,
        amount: 4_813_992,
        dueCondition: 'Quyết toán',
        isPaid: true,
        paidDate: '2026-12-07',
        linkedPaymentRequestId: 'pr-ph-d1',
      },
    ],
  });
  const project = mkProject([po]);
  project.paymentRequests = [paidReq as any];

  const payload = buildFinalSettlementSaveUpdates({
    paymentRequest: paidReq,
    finalSettlementAmount: 19_399_096,
    finalSettlementNote: 'Căn cứ Biên bản nghiệm thu khối lượng thực tế',
    totalFinalSettlement: 19_399_096,
    thisTimePayment: 19_399_096,
  });
  assert.equal(payload.requestedAmount, undefined);
  assert.equal(payload.actualPaymentAmount, undefined);
  assert.equal(payload.finalSettlementAmount, 19_399_096);

  const stripped = stripPaidSettlementAmountOverrides('PAID', {
    finalSettlementAmount: 19_399_096,
    requestedAmount: 19_399_096,
    actualPaymentAmount: 19_399_096,
  });
  assert.equal(stripped.requestedAmount, undefined);
  assert.equal(stripped.actualPaymentAmount, undefined);

  const bd = computeFinalSettlementDnttBreakdown(project, po, paidReq as any);
  assert.equal(bd.totalFinalSettlement, 19_399_096);
  assert.equal(bd.thisTimePayment, 4_813_992);
  assert.equal(bd.priorPaidTotal, 0);
  assert.equal(bd.remainingUnpaidAfterThis, 14_585_104);
  assert.equal(payload.contractTotalAmount, undefined);

  const remaining = computePoDnttRemainingSummary(project, po);
  assert.equal(remaining.paidGrossTotal, 4_813_992);
  assert.equal(remaining.availableAmount, 14_585_104);
  assert.equal(isPoFullyPaid(po, project.paymentRequests), false);
});

test('full bank payment collapses split draft DNTT into one paid request', () => {
  const acct = mkUser('u-kt', 'ACCOUNTANT', 'Kế toán');
  const project = normalizeLegacyProject(
    mkProject([
      mkPo({
        id: 'po-dien-08',
        poNumber: '2026.12.22. NK - NK-2026-969 - DIEN - 08',
        partnerCode: 'DIEN',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        preTaxAmount: 13_504_726,
        vatPercent: 8,
        installments: [
          {
            id: 'inst-d08-1',
            label: 'Đợt 1 - Tạm ứng',
            percent: 30,
            amount: 4_375_531,
            dueCondition: 'Tạm ứng',
            paymentDays: 7,
            isPaid: false,
          },
          {
            id: 'inst-d08-2',
            label: 'Đợt 2 - Quyết toán',
            percent: 70,
            amount: 10_209_573,
            dueCondition: 'Quyết toán',
            paymentDays: 15,
            isPaid: false,
          },
        ],
      }),
    ])
  );
  const first = project.paymentRequests!.find((req) => req.installmentOrder === 1)!;
  const collapsed = collapseSplitDnttForFullBankPayment(project, 'po-dien-08', acct);
  assert.equal(collapsed.purchaseOrders![0].installments.length, 1);
  assert.equal(collapsed.purchaseOrders![0].installments[0].amount, 14_585_104);
  assert.equal(
    collapsed.paymentRequests!.filter((req) => req.poId === 'po-dien-08').length,
    1
  );

  const paid = confirmPaymentRequestPaid(project, acct, first.id, {
    paidAmount: 14_585_104,
    paidDate: '2026-12-29',
    voucherNumber: 'FT-FULL-1',
    fromBankReceipt: true,
  });
  assert.equal(paid.ok, true);
  const paidPo = paid.project!.purchaseOrders!.find((po) => po.id === 'po-dien-08')!;
  const paidReqs = paid.project!.paymentRequests!.filter((req) => req.poId === 'po-dien-08');
  assert.equal(paidPo.installments.length, 1);
  assert.equal(paidPo.installments[0].isPaid, true);
  assert.equal(paidReqs.length, 1);
  assert.equal(paidReqs[0].status, 'PAID');
  assert.equal(paidReqs[0].actualPaymentAmount, 14_585_104);
});

test('bank receipt can mark a draft DNTT paid even before director approval in the app', () => {
  const acct = mkUser('u-kt', 'ACCOUNTANT', 'Kế toán');
  const project = normalizeLegacyProject(mkProject([mkPo()]));
  const draft = project.paymentRequests![0];
  assert.equal(draft.status, 'DRAFT');

  const blocked = confirmPaymentRequestPaid(project, acct, draft.id, {
    paidAmount: draft.requestedAmount,
    paidDate: '2026-12-07',
  });
  assert.equal(blocked.ok, false);

  const paid = confirmPaymentRequestPaid(project, acct, draft.id, {
    paidAmount: draft.requestedAmount,
    paidDate: '2026-12-07',
    voucherNumber: 'FT-BANK-1',
    fromBankReceipt: true,
  });
  assert.equal(paid.ok, true);
  assert.equal(paid.paidRequest?.status, 'PAID');
  assert.equal(paid.paidRequest?.actualPaymentAmount, draft.requestedAmount);
  assert.equal(paid.paidRequest?.voucherNumber, 'FT-BANK-1');
});

test('saving a different settlement creates a follow-up installment unless another PO already covers the remainder', () => {
  assert.equal(
    shouldCreateSettlementFollowUpInstallment({
      previousSettlementAmount: undefined,
      nextSettlementAmount: 19_399_096,
      contractAmount: 4_813_992,
      remainingUnpaid: 14_585_104,
      hasFollowUpInstallment: false,
    }),
    true
  );
  assert.equal(
    shouldCreateSettlementFollowUpInstallment({
      previousSettlementAmount: 19_399_096,
      nextSettlementAmount: 19_399_096,
      contractAmount: 4_813_992,
      remainingUnpaid: 14_585_104,
      hasFollowUpInstallment: true,
    }),
    false
  );
  assert.equal(
    shouldCreateSettlementFollowUpInstallment({
      previousSettlementAmount: 19_399_096,
      nextSettlementAmount: 19_399_096,
      contractAmount: 4_813_992,
      remainingUnpaid: 14_585_104,
      hasFollowUpInstallment: false,
    }),
    false
  );

  const root = mkPo({ id: 'po-root', partnerName: 'Perfect Home', preTaxAmount: 4_457_400, vatPercent: 8 });
  const other = mkPo({
    id: 'po-follow',
    partnerName: 'Perfect Home',
    preTaxAmount: 13_504_726,
    vatPercent: 8,
    status: 'COMPLETED',
  });
  const covered = findSettlementRemainderCoveredByOtherPo(
    { purchaseOrders: [root, other] },
    root,
    14_585_104
  );
  assert.equal(covered?.id, 'po-follow');
});

test('settlement follow-up DNTT appends installment 2 without absorbing the draft installment 1 amount', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Lê Thu Mua');
  const dir = mkUser('u-dir', 'SUPER_ADMIN', 'Giám đốc');
  const po = mkPo({
    id: 'po-settle-follow',
    preTaxAmount: 100_000_000,
    vatPercent: 0,
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    finalSettlementAmount: 140_000_000,
    directorApproval: {
      userId: dir.id,
      userName: dir.name,
      roleLabel: 'Giám đốc',
      signedAt: '2026-06-11T09:00:00.000Z',
    },
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 100,
        amount: 100_000_000,
        dueCondition: 'Theo HĐ',
        isPaid: false,
      },
    ],
  });
  let project = mkProject([po]);
  const synced = syncPaymentRequestsWithPurchaseOrders(project, pur);
  project = {
    ...project,
    purchaseOrders: synced.purchaseOrders,
    paymentRequests: synced.paymentRequests,
  };

  const created = createAdHocPaymentRequest(project, pur, po.id, {
    label: 'Đợt 2 - Quyết toán',
    amount: 40_000_000,
    reason: 'Thanh toán phần còn lại theo giá trị quyết toán',
    requestDate: '2026-06-20',
    appendWithoutAbsorbingDrafts: true,
  });
  assert.equal(created.ok, true);
  const nextPo = created.project!.purchaseOrders!.find((item) => item.id === po.id)!;
  assert.equal(nextPo.installments.length, 2);
  assert.equal(nextPo.installments[0].amount, 100_000_000);
  assert.equal(nextPo.installments[1].amount, 40_000_000);
  assert.equal(created.paymentRequest?.installmentLabel, 'Đợt 2 - Quyết toán');
  assert.equal(created.paymentRequest?.requestedAmount, 40_000_000);
});

test('confirmPaymentRequestPaid attaches a bank voucher when the DNTT is already paid', () => {
  const pur = mkUser('u-pur', 'PURCHASING', 'Purchasing');
  const acct = mkUser('u-kt', 'ACCOUNTANT', 'Nguyễn Kế Toán');
  const project = normalizeLegacyProject(mkProject([mkPo()]));
  const req = project.paymentRequests![0];
  const paidProject: Project = {
    ...project,
    paymentRequests: (project.paymentRequests ?? []).map((item) =>
      item.id === req.id
        ? { ...item, status: 'PAID', actualPaymentAmount: item.requestedAmount, paidDate: '2026-11-11', voucherNumber: '' }
        : item
    ),
    purchaseOrders: (project.purchaseOrders ?? []).map((po) => ({
      ...po,
      installments: po.installments.map((inst, index) =>
        index === 0 ? { ...inst, isPaid: true, paidDate: '2026-11-11', voucherNumber: '' } : inst
      ),
    })),
  };

  const attached = confirmPaymentRequestPaid(
    paidProject,
    acct,
    req.id,
    {
      paidAmount: req.requestedAmount,
      paidDate: '2026-11-11',
      voucherNumber: 'FTDHA',
      fromBankReceipt: true,
    },
    '2026-11-11T10:00:00.000Z'
  );

  assert.equal(attached.ok, true);
  assert.equal(attached.paidRequest?.voucherNumber, 'FTDHA');
  assert.equal(attached.project?.purchaseOrders?.[0].installments[0].voucherNumber, 'FTDHA');
  assert.equal(attached.project?.paymentRequests?.find((item) => item.id === req.id)?.status, 'PAID');
});


