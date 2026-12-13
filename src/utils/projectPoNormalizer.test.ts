import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProjectPOAndContracts } from './projectPoNormalizer';
import {
  accountantApproveContractForPrint,
  accountantReturnContractToPurchasing,
  buildContractPdfFilename,
  completePurchaseOrder,
  getEffectiveContractReviewStatus,
  submitLinkedContractToAccountant,
  updateLinkedContract,
  upsertPurchaseOrder,
  UpsertPurchaseOrderPayload,
} from './purchaseOrders';
import {
  accountantApprovePaymentRequestForPrint,
  accountantReturnPaymentRequestToPurchasing,
  buildPaymentRequestPdfFilename,
  completePaymentRequest,
  syncPaymentRequestsWithPurchaseOrders,
} from './paymentRequests';
import { evaluateWorkspaceTabPendingCounts } from './projectAlerts';
import {
  canAccountantApproveContractPrint,
  canCreateSupervisorLimitedPo,
  canManagePurchaseOrders,
} from './permissions';
import { PaymentRequest, Project, PurchaseOrder, UserAccount } from '../types/nikkoh';

const makeUser = (
  id: string,
  name: string,
  role: UserAccount['role']
): UserAccount => ({
  id,
  name,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'system',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 25_000_000,
  onTimeRate: 98,
  qaScore: 95,
  completedCount: 5,
  specialty: role,
});

const uAdmin = makeUser('u-sa', 'Nguyễn Duy Hưng', 'SUPER_ADMIN');
const uPur = makeUser('u-pur', 'Ngô Thanh Huyền', 'PURCHASING');
const uAcc = makeUser('u-acc', 'Lê Thị Kế Toán', 'ACCOUNTANT');
const uSup = makeUser('u-sup', 'Trần Văn Giám Sát', 'SITE_SUPERVISOR');
const uPm = makeUser('u-pm', 'Phạm PM', 'PM');

const makeBaseProject = (overrides?: Partial<Project>): Project => ({
  id: 'prj-legacy-1',
  code: 'NK-2026-01',
  name: 'Cải tạo văn phòng Quận 1',
  client: 'Công ty ABC',
  location: '123 Lê Lợi, Q1, TP.HCM',
  startDate: '2026-01-15',
  endDate: '2026-06-30',
  contractValue: 2_500_000_000,
  estimatedSubcontractorCost: 1_200_000_000,
  estimatedMaterialCost: 400_000_000,
  managementCost: 120_000_000,
  diplomaticCost: 50_000_000,
  expectedProfitMargin: 25,
  bonusPoolRate: 12,
  suppliers: [],
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: uPm.id,
  createdByRole: 'PM',
  stage: 'IN_EXECUTION',
  directorId: 'u-dir',
  rejectedDirectorIds: [],
  leadPmId: uPm.id,
  teamMemberIds: [uPm.id, uSup.id, uPur.id, uAcc.id],
  questSlots: [],
  materials: [],
  sampleHeader: {
    docCode: 'DOC-01',
    revision: '0',
    issueDate: '2026-01-10',
    designer: 'Nikkoh',
    drawingBasis: 'Bản vẽ thi công',
    contactPerson: uPm.name,
  },
  samples: [],
  scheduleTasks: [],
  dailyReports: [],
  expenses: [],
  contractVariations: [],
  warrantyIncidents: [],
  handoverAccepted: false,
  contractors: [],
  ...overrides,
});

const basePoPayload = (
  overrides: Partial<UpsertPurchaseOrderPayload> = {}
): UpsertPurchaseOrderPayload => ({
  poNumber: '2026.03.01. NK - ABC - AP - 00',
  poDate: '2026-03-01',
  partnerType: 'SUBCONTRACTOR',
  partnerCode: 'AP',
  partnerName: 'Công ty TNHH An Phát',
  partnerAttention: 'Mr. Phát',
  partnerAddress: 'Q1, TP.HCM',
  partnerEmail: 'anphat@example.com',
  partnerMobile: '0909123456',
  partnerTaxCode: '0312345678',
  partnerRepName: 'Nguyễn Văn Phát',
  partnerRepTitle: 'Giám đốc',
  refText: 'Báo giá ngày 28/02/2026',
  workScope: 'Thi công hệ thống MEP',
  preTaxAmount: 200_000_000,
  vatPercent: 8,
  contractNumber: '0103/2026/HĐTC/NIKKOH - AP',
  installments: [
    {
      id: 'inst-1',
      label: 'Đợt 1 (Tạm ứng 30%)',
      percent: 30,
      amount: 64_800_000,
      dueCondition: 'Sau khi ký hợp đồng',
      paymentDays: 7,
      isPaid: false,
    },
    {
      id: 'inst-2',
      label: 'Đợt 2 (Nghiệm thu 70%)',
      percent: 70,
      amount: 151_200_000,
      dueCondition: 'Sau khi nghiệm thu bàn giao',
      paymentDays: 14,
      isPaid: false,
    },
  ],
  bankAccountNumber: '0123456789',
  bankName: 'Vietcombank',
  bankAccountHolder: 'CONG TY TNHH AN PHAT',
  startDate: '2026-03-05',
  endDate: '2026-04-05',
  warrantyMode: 'RETENTION',
  warrantyRetentionPercent: 5,
  warrantyMonths: 12,
  ...overrides,
});

test('normalizeProjectPOAndContracts safely backfills legacy project POs, contracts, and payment requests', () => {
  const legacyPo: PurchaseOrder = {
    id: 'po-old-1',
    poNumber: 'PO-2025-099',
    revision: 0,
    poDate: '2025-11-15',
    status: 'COMPLETED',
    partnerType: 'SUBCONTRACTOR',
    partnerCode: 'CDX',
    partnerName: 'Nhà thầu Cơ Điện X',
    partnerAttention: 'Mr. X',
    partnerAddress: 'Q7, TP.HCM',
    partnerEmail: 'cdx@example.com',
    partnerMobile: '0909000111',
    partnerTaxCode: '0311112222',
    refText: 'BG-01',
    workScope: 'Hạng mục M&E',
    preTaxAmount: 150_000_000,
    vatPercent: 8,
    contractNumber: '1511/2025/HĐTC/NIKKOH - CDX',
    installments: [
      {
        id: 'i1',
        label: 'Đợt 1',
        percent: 50,
        amount: 81_000_000,
        dueCondition: 'Ký HĐ',
        isPaid: false,
      },
      {
        id: 'i2',
        label: 'Đợt 2',
        percent: 50,
        amount: 81_000_000,
        dueCondition: 'Nghiệm thu',
        isPaid: false,
      },
    ],
    bankAccountNumber: '11223344',
    bankName: 'ACB',
    bankAccountHolder: 'NHA THAU CO DIEN X',
    startDate: '2025-11-20',
    endDate: '2025-12-20',
    warrantyMode: 'RETENTION',
    warrantyRetentionPercent: 5,
    warrantyMonths: 12,
    postCompletionEditedFields: [],
    contractStatus: 'COMPLETED',
    contractCompletedAt: '2025-11-18T10:00:00.000Z',
    contractPostCompletionEditedFields: [],
    editHistory: [],
    createdById: uPur.id,
    createdByName: uPur.name,
    createdByRole: 'PURCHASING',
    createdAt: '2025-11-15T09:00:00.000Z',
    updatedAt: '2025-11-15T09:00:00.000Z',
  };

  const legacyProject = makeBaseProject({
    purchaseOrders: [legacyPo],
    paymentRequests: undefined,
    contractors: undefined,
  });

  const normalized = normalizeProjectPOAndContracts(legacyProject);

  assert.ok(Array.isArray(normalized.contractors));
  assert.ok(Array.isArray(normalized.purchaseOrders));
  assert.ok(Array.isArray(normalized.paymentRequests));
  assert.equal(normalized.purchaseOrders!.length, 1);

  const po = normalized.purchaseOrders![0];
  assert.equal(po.poCategory, 'Nhà thầu phụ');
  assert.equal(po.purchasingSentAt, '2025-11-15T09:00:00.000Z');
  assert.equal(po.contractReviewStatus, 'APPROVED_FOR_PRINT');
  assert.equal(po.contractApprovedForPrint, true);
  assert.equal(po.paymentStages?.length, 2);

  // Synced ĐNTT stubs should be auto-generated from the 2 PO installments
  assert.equal(normalized.paymentRequests!.length, 2);
  assert.equal(normalized.paymentRequests![0].purchasingSentAt, '2025-11-15T09:00:00.000Z');
});

test('upsertPurchaseOrder Rev bump preserves custom contract edits and resets print approval', () => {
  const created = upsertPurchaseOrder([], uPur, basePoPayload());
  assert.equal(created.ok, true);
  const completed = completePurchaseOrder(created.purchaseOrders!, uPur, created.purchaseOrder!.id);
  assert.equal(completed.ok, true);

  // Customize contract clause and BOQ item
  const editedCtr = updateLinkedContract(completed.purchaseOrders!, uPur, created.purchaseOrder!.id, {
    hdtcData: {
      warrantyGuaranteeNote: '24 tháng kể từ ngày bàn giao đặc biệt',
      boqItems: [
        {
          id: 'boq-custom-1',
          name: 'Hạng mục tùy chỉnh A',
          unit: 'Hệ',
          quantity: 2,
          unitPrice: 100_000_000,
          amount: 200_000_000,
        },
      ],
    },
  });
  assert.equal(editedCtr.ok, true);

  // Submit to Accountant and approve for print
  const submitted = submitLinkedContractToAccountant(
    editedCtr.purchaseOrders!,
    uPur,
    created.purchaseOrder!.id
  );
  assert.equal(submitted.ok, true);
  assert.equal(getEffectiveContractReviewStatus(submitted.purchaseOrder!), 'PENDING_ACCOUNTANT');
  assert.equal(submitted.purchaseOrder!.contractApprovedForPrint, false);

  const approved = accountantApproveContractForPrint(
    submitted.purchaseOrders!,
    uAcc,
    created.purchaseOrder!.id
  );
  assert.equal(approved.ok, true);
  assert.equal(approved.purchaseOrder!.contractApprovedForPrint, true);
  assert.equal(getEffectiveContractReviewStatus(approved.purchaseOrder!), 'APPROVED_FOR_PRINT');

  // Now bump PO Rev with partner & financial change
  const updated = upsertPurchaseOrder(
    approved.purchaseOrders!,
    uPur,
    basePoPayload({
      id: created.purchaseOrder!.id,
      partnerName: 'Công ty TNHH An Phát (Mới)',
      preTaxAmount: 240_000_000,
      installments: [
        {
          id: 'inst-1',
          label: 'Đợt 1 (Tạm ứng 30%)',
          percent: 30,
          amount: 77_760_000,
          dueCondition: 'Sau khi ký hợp đồng',
          paymentDays: 7,
          isPaid: false,
        },
        {
          id: 'inst-2',
          label: 'Đợt 2 (Nghiệm thu 70%)',
          percent: 70,
          amount: 181_440_000,
          dueCondition: 'Sau khi nghiệm thu bàn giao',
          paymentDays: 14,
          isPaid: false,
        },
      ],
    })
  );
  assert.equal(updated.ok, true);
  assert.equal(updated.bumpedRevision, true);
  assert.equal(updated.purchaseOrder!.revision, 1);

  // Custom contract text & custom BOQ must be preserved
  assert.equal(
    updated.purchaseOrder!.hdtcData?.warrantyGuaranteeNote,
    '24 tháng kể từ ngày bàn giao đặc biệt'
  );
  assert.equal(updated.purchaseOrder!.hdtcData?.boqItems?.[0]?.name, 'Hạng mục tùy chỉnh A');
  // Print approval must reset so Purchasing reviews highlighted changes & resubmits to Accountant
  assert.equal(updated.purchaseOrder!.contractApprovedForPrint, false);
  assert.equal(
    getEffectiveContractReviewStatus(updated.purchaseOrder!),
    'DRAFT'
  );
  assert.ok((updated.purchaseOrder!.contractPostCompletionEditedFields?.length ?? 0) > 0);
});

test('Contract & ĐNTT Accountant return-to-purchasing and print-approval lifecycle', () => {
  const created = upsertPurchaseOrder([], uPur, basePoPayload());
  assert.equal(created.ok, true);
  const completedPo = completePurchaseOrder(
    created.purchaseOrders!,
    uPur,
    created.purchaseOrder!.id
  );
  assert.equal(completedPo.ok, true);

  // Contract return flow
  const subCtr = submitLinkedContractToAccountant(
    completedPo.purchaseOrders!,
    uPur,
    completedPo.purchaseOrder!.id
  );
  const retCtr = accountantReturnContractToPurchasing(
    subCtr.purchaseOrders!,
    uAcc,
    completedPo.purchaseOrder!.id,
    'Sai số tài khoản ngân hàng Bên B'
  );
  assert.equal(retCtr.ok, true);
  assert.equal(retCtr.purchaseOrder!.contractReviewStatus, 'RETURNED_TO_PURCHASING');
  assert.equal(retCtr.purchaseOrder!.contractApprovedForPrint, false);
  assert.equal(retCtr.purchaseOrder!.contractReturnedReason, 'Sai số tài khoản ngân hàng Bên B');

  // Director approves PO (Stage 1 -> Stage 2 unlock) before ĐNTT submission
  const approvedPos = (retCtr.purchaseOrders ?? []).map((p) =>
    p.id === completedPo.purchaseOrder!.id
      ? {
          ...p,
          directorApproval: {
            userId: uAdmin.id,
            userName: uAdmin.name,
            roleLabel: 'Giám đốc',
            signedAt: '2026-03-04T12:00:00.000Z',
          },
        }
      : p
  );

  // ĐNTT sync, submit, PO change resync, return & approve
  const project = makeBaseProject({ purchaseOrders: approvedPos });
  const synced1 = syncPaymentRequestsWithPurchaseOrders(project, uPur);
  const firstPr = synced1.paymentRequests[0];
  assert.ok(firstPr);

  const compPr = completePaymentRequest(
    synced1.paymentRequests,
    uPur,
    firstPr.id,
    '2026-03-05T09:00:00.000Z',
    synced1.purchaseOrders
  );
  assert.equal(compPr.ok, true);
  assert.equal(compPr.paymentRequest!.accountantSentAt, '2026-03-05T09:00:00.000Z');
  assert.equal(compPr.paymentRequest!.accountantApprovedForPrint, false);

  // Accountant approves print
  const apprPr = accountantApprovePaymentRequestForPrint(
    compPr.paymentRequests!,
    uAcc,
    firstPr.id
  );
  assert.equal(apprPr.ok, true);
  assert.equal(apprPr.paymentRequest!.accountantApprovedForPrint, true);

  // Now PO amount & bank account change -> syncPaymentRequestsWithPurchaseOrders updates unpaid ĐNTT & resets print approval
  const poChanged = upsertPurchaseOrder(
    synced1.purchaseOrders,
    uPur,
    basePoPayload({
      id: completedPo.purchaseOrder!.id,
      bankAccountNumber: '999988887777',
      preTaxAmount: 250_000_000,
      installments: [
        {
          id: 'inst-1',
          label: 'Đợt 1 (Tạm ứng 30%)',
          percent: 30,
          amount: 81_000_000,
          dueCondition: 'Sau khi ký hợp đồng',
          paymentDays: 7,
          isPaid: false,
        },
        {
          id: 'inst-2',
          label: 'Đợt 2 (Nghiệm thu 70%)',
          percent: 70,
          amount: 189_000_000,
          dueCondition: 'Sau khi nghiệm thu bàn giao',
          paymentDays: 14,
          isPaid: false,
        },
      ],
    })
  );
  assert.equal(poChanged.ok, true);

  const synced2 = syncPaymentRequestsWithPurchaseOrders(
    {
      ...project,
      purchaseOrders: poChanged.purchaseOrders!,
      paymentRequests: apprPr.paymentRequests!,
    },
    uPur
  );
  const updatedFirstPr = synced2.paymentRequests.find((r) => r.id === firstPr.id)!;
  assert.equal(updatedFirstPr.requestedAmount, 81_000_000);
  assert.equal(updatedFirstPr.bankAccountNumber, '999988887777');
  assert.equal(updatedFirstPr.accountantApprovedForPrint, false);
  assert.ok((updatedFirstPr.poSyncedFields?.length ?? 0) > 0);

  // Accountant returns ĐNTT to Purchasing
  const retPr = accountantReturnPaymentRequestToPurchasing(
    synced2.paymentRequests,
    uAcc,
    firstPr.id,
    'Thiếu biên bản nghiệm thu đính kèm'
  );
  assert.equal(retPr.ok, true);
  assert.equal(retPr.paymentRequest!.status, 'DRAFT');
  assert.equal(retPr.paymentRequest!.returnedReason, 'Thiếu biên bản nghiệm thu đính kèm');
});

test('PDF export filenames follow exact yyyy.mm.dd.[Type].NK-[Partner] specification', () => {
  const poSub = upsertPurchaseOrder([], uPur, basePoPayload({ poDate: '2026-04-09' }))
    .purchaseOrder!;
  const poLab = upsertPurchaseOrder(
    [],
    uPur,
    basePoPayload({
      partnerType: 'LABOR',
      partnerName: 'Tổ thợ Trần Minh',
      partnerIdCard: '079091000123',
      poDate: '2026-04-09',
    })
  ).purchaseOrder!;
  const poSup = upsertPurchaseOrder(
    [],
    uPur,
    basePoPayload({
      partnerType: 'SUPPLIER',
      partnerName: 'Vật tư Gỗ An Cường',
      poDate: '2026-04-09',
    })
  ).purchaseOrder!;

  assert.equal(buildContractPdfFilename(poSub), '2026.04.09.Thầu phụ.NK-Công ty TNHH An Phát');
  assert.equal(buildContractPdfFilename(poLab), '2026.04.09.Nhân công.NK-Tổ thợ Trần Minh');
  assert.equal(buildContractPdfFilename(poSup), '2026.04.09.Vật tư.NK-Vật tư Gỗ An Cường');

  const syncedForName = syncPaymentRequestsWithPurchaseOrders(
    makeBaseProject({ purchaseOrders: [poSub] }),
    uPur
  );
  const prSample: PaymentRequest = {
    ...syncedForName.paymentRequests[0],
    requestDate: '2026-04-12',
  };
  assert.equal(buildPaymentRequestPdfFilename(prSample), '2026.04.12.DNTT.NK-Công ty TNHH An Phát');
});

test('Role permissions & workspace tab pending badge counts are accurately role-scoped', () => {
  const poDraft = upsertPurchaseOrder([], uPur, basePoPayload()).purchaseOrder!;
  const poForAcc = submitLinkedContractToAccountant(
    completePurchaseOrder([poDraft], uPur, poDraft.id).purchaseOrders!,
    uPur,
    poDraft.id
  ).purchaseOrder!;

  const supPo = upsertPurchaseOrder(
    [],
    uSup,
    basePoPayload({
      poNumber: '2026.03.02. NK - ABC - SON - 00',
      partnerType: 'LABOR',
      partnerCode: 'SON',
      partnerName: 'Tổ thợ Sơn',
      partnerIdCard: '079092000456',
    })
  ).purchaseOrder!;

  const project = normalizeProjectPOAndContracts(
    makeBaseProject({
      purchaseOrders: [poForAcc, supPo],
    })
  );

  // Permissions check
  assert.equal(canCreateSupervisorLimitedPo(uSup, project), true);
  assert.equal(canManagePurchaseOrders(uSup, project), false);
  assert.equal(canManagePurchaseOrders(uPm, project), true);
  assert.equal(canAccountantApproveContractPrint(uAcc, project), true);
  assert.equal(canAccountantApproveContractPrint(uAdmin, project), true);
  assert.equal(canAccountantApproveContractPrint(uPur, project), false);

  // Badge counts check
  const purCounts = evaluateWorkspaceTabPendingCounts(project, uPur, [], '2026-03-10');
  const accCounts = evaluateWorkspaceTabPendingCounts(project, uAcc, [], '2026-03-10');
  const supCounts = evaluateWorkspaceTabPendingCounts(project, uSup, [], '2026-03-10');

  // Purchasing has draft PO + draft ĐNTTs pending
  assert.ok(purCounts.purchaseOrders > 0);
  // Accountant has 1 contract pending print review
  assert.ok(accCounts.purchaseOrders >= 1);
  // Supervisor sees 0 pending on subcontractor contract review
  assert.equal(supCounts.purchaseOrders, 0);
});
