import assert from 'node:assert/strict';
import test from 'node:test';
import { Project, ProjectContractor, UserAccount } from '../types/nikkoh';
import {
  accountantAddKt02Installment,
  accountantDeleteKt02Entry,
  accountantSettleKt02Entry,
  accountantSubmitKt02ForApproval,
  accountantUpsertKt02Entry,
  computeKt02ProjectTotals,
  computeKt02RowMetrics,
  createFieldKt02Request,
  leaderApproveKt02Entry,
  resolveKt02PipelineState,
  syncContractorsToKt02Entries,
} from './kt02';
import {
  calculateExpectedCostBudget,
  getInitialBudgetTotal,
  getTotalExpensesAfterTax,
} from './calculations';
import { upsertPurchaseOrder, syncPurchaseOrderToKt02 } from './purchaseOrders';
import {
  syncPaymentRequestsWithPurchaseOrders,
  completePaymentRequest,
  confirmPaymentRequestPaid,
} from './paymentRequests';
import { evaluateExpensesTabAlerts } from './projectAlerts';

const makeUser = (id: string, role: UserAccount['role'], name: string): UserAccount => ({
  id,
  name,
  email: `${id}@nikkoh.vn`,
  phone: '0900000000',
  role,
  position: role,
  specialty: role,
  salary: 20_000_000,
  personalTaxRate: 10,
  status: 'ACTIVE',
  onTimeRate: 95,
  qaScore: 94,
  completedCount: 4,
  passwordHash: 'hash',
  createdBy: 'u-admin',
  createdAt: '2026-01-01',
});

const superAdmin = makeUser('u-admin', 'SUPER_ADMIN', 'Giám đốc Nikkoh');
const director = makeUser('u-gdda', 'PROJECT_DIRECTOR', 'GĐDA Minh');
const accountant = makeUser('u-kt', 'ACCOUNTANT', 'Kế toán Lan');
const supervisor = makeUser('u-gs', 'SITE_SUPERVISOR', 'Giám sát Hùng');
const purchasing = makeUser('u-mh', 'PURCHASING', 'Mua hàng Trang');

const baseProject: Project = {
  id: 'p-1',
  code: 'NK-2026-01',
  name: 'Showroom Nikkoh Q1',
  client: 'Công ty ABC',
  location: 'Quận 1, TP.HCM',
  startDate: '2026-03-01',
  endDate: '2026-06-01',
  contractValue: 2_000_000_000,
  budgetMode: 'PROFIT_TARGET',
  expectedProfitMargin: 25,
  bonusPoolRate: 12,
  estimatedMaterialCost: 0,
  estimatedSubcontractorCost: 850_000_000,
  managementCost: 0,
  diplomaticCost: 0,
  contractors: [
    {
      id: 'c-1',
      name: 'Thầu MEP Hoàng Gia',
      trade: 'Hệ thống MEP & PCCC',
      quotedAmount: 550_123_456,
      note: 'Tạm ứng 30% sau ký HĐ',
      status: 'Dự kiến',
    },
    {
      id: 'c-2',
      name: 'Xưởng Gỗ An Phát',
      trade: 'Nội thất gỗ Laminate',
      quotedAmount: 300_000_000,
      note: '',
      status: 'Đã chuyển Kế toán',
    },
  ],
  suppliers: ['Thầu MEP Hoàng Gia', 'Xưởng Gỗ An Phát'],
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: superAdmin.id,
  createdByRole: 'SUPER_ADMIN',
  directorId: director.id,
  leadPmId: null,
  teamMemberIds: [accountant.id, supervisor.id, purchasing.id],
  stage: 'IN_EXECUTION',
  rejectedDirectorIds: [],
  questSlots: [],
  expenses: [],
  kt02Entries: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'SM-01',
    revision: '01',
    issueDate: '2026-03-01',
    designer: '',
    drawingBasis: '',
    contactPerson: '',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
  settlementDueDays: 30,
};

test('PROFIT_TARGET budget formula computes exact projected cost baseline', () => {
  const expectedCost = calculateExpectedCostBudget(2_000_000_000, 25);
  assert.equal(expectedCost, 1_500_000_000);
  assert.equal(getInitialBudgetTotal(baseProject), 1_500_000_000);
});

test('syncContractorsToKt02Entries syncs expected contractors into Form KT-02 with 1-VND precision', () => {
  const synced = syncContractorsToKt02Entries(
    baseProject.contractors as ProjectContractor[],
    [],
    superAdmin
  );
  assert.equal(synced.length, 2);
  assert.equal(synced[0].vendorName, 'Thầu MEP Hoàng Gia');
  assert.equal(synced[0].preTaxAmount, 550_123_456);
  assert.equal(synced[0].status, 'Chờ Purchasing lập PO & HĐ');
  assert.equal(synced[1].status, 'Chờ Purchasing lập PO & HĐ');
  assert.equal(synced[0].hasWarrantyRetention, true);
  assert.equal(synced[0].warrantyPercent, 5);
});

test('Field request RBAC allows Site Supervisor & Purchasing, blocks Accountant', () => {
  const gsRes = createFieldKt02Request([], supervisor, {
    category: 'Tổ thợ - Nhân công',
    vendorName: 'Tổ thợ nề Anh Tám',
    workScope: 'Xây trát tường tầng 2',
    preTaxAmount: 45_555_123,
    hasAdvance: true,
    advancePercent: 30,
    note: 'Ứng đợt 1 mua vật tư phụ',
  });
  assert.equal(gsRes.ok, true);
  assert.equal(gsRes.entry?.status, 'Chờ Purchasing lập PO & HĐ');
  assert.equal(gsRes.entry?.requestedAdvanceAmount, Math.round(45_555_123 * 0.3));

  const mhRes = createFieldKt02Request(gsRes.entries!, purchasing, {
    category: 'Vật tư - Thiết bị đặt mua',
    vendorName: 'NCC Đèn Philips',
    workScope: 'Đèn rọi ray 12W',
    preTaxAmount: 82_000_000,
    hasAdvance: false,
    advancePercent: 0,
  });
  assert.equal(mhRes.ok, true);
  assert.equal(mhRes.entries?.length, 2);

  const blocked = createFieldKt02Request(mhRes.entries!, accountant, {
    category: 'Chi phí khác',
    vendorName: 'Test',
    workScope: 'Test',
    preTaxAmount: 1_000_000,
    hasAdvance: false,
    advancePercent: 0,
  });
  assert.equal(blocked.ok, false);
});

test('Accountant edit triggers Yellow Warning Triangle + edit history log, Leader approval clears warning', () => {
  const initial = syncContractorsToKt02Entries(baseProject.contractors, [], superAdmin);
  const target = initial[0];

  // Non-accountant cannot edit
  const blocked = accountantUpsertKt02Entry(initial, director, {
    id: target.id,
    category: target.category,
    vendorName: target.vendorName,
    workScope: target.workScope,
    preTaxAmount: 600_000_000,
    vatPercent: 8,
    tncnPercent: 0,
    variationAmount: 0,
    hasWarrantyRetention: true,
    warrantyPercent: 5,
  });
  assert.equal(blocked.ok, false);

  // Accountant edits price & VAT -> auto sets hasEditWarning & diff log
  const edited = accountantUpsertKt02Entry(initial, accountant, {
    id: target.id,
    category: target.category,
    vendorName: target.vendorName,
    workScope: target.workScope,
    preTaxAmount: 560_000_000,
    vatPercent: 8,
    tncnPercent: 0,
    variationAmount: 10_000_000,
    hasWarrantyRetention: true,
    warrantyPercent: 5,
    note: 'Cập nhật VAT 8% và phát sinh ống gió',
  });
  assert.equal(edited.ok, true);
  assert.equal(edited.entry?.hasEditWarning, true);
  assert.ok((edited.entry?.editHistory.length ?? 0) >= 3);

  // Add 2 installments (Lần 1, Lần 2)
  const inst1 = accountantAddKt02Installment(edited.entries!, accountant, target.id, {
    label: 'Lần 1 (Tạm ứng)',
    amount: 200_000_000,
    date: '2026-03-10',
  });
  assert.equal(inst1.ok, true);
  const inst2 = accountantAddKt02Installment(inst1.entries!, accountant, target.id, {
    label: 'Lần 2',
    amount: 150_000_000,
    date: '2026-04-05',
  });
  assert.equal(inst2.ok, true);

  // Submit for approval -> Chờ duyệt chi
  const submitted = accountantSubmitKt02ForApproval(inst2.entries!, accountant, target.id);
  assert.equal(submitted.ok, true);
  assert.equal(submitted.entry?.status, 'Chờ duyệt chi');

  // Leader (Project Director) approves -> clears hasEditWarning & marks installments approved
  const approved = leaderApproveKt02Entry(
    submitted.entries!,
    director,
    baseProject,
    target.id
  );
  assert.equal(approved.ok, true);
  assert.equal(approved.entry?.status, 'Đã duyệt chi');
  assert.equal(approved.entry?.hasEditWarning, false);
  assert.equal(approved.entry?.installments.every((i) => i.approved), true);

  // Settle entry -> locks Giá trị Quyết toán & separates 5% warranty retention
  const settled = accountantSettleKt02Entry(
    approved.entries!,
    accountant,
    target.id,
    600_000_000
  );
  assert.equal(settled.ok, true);
  assert.equal(settled.entry?.isSettled, true);
  const metrics = computeKt02RowMetrics(settled.entry!);
  assert.equal(metrics.paidTotal, 350_000_000);
  assert.equal(metrics.remainingTotal, 250_000_000);
  assert.equal(metrics.warrantyRetentionAmount, 30_000_000); // 5% of 600M
  assert.equal(metrics.remainingPayableNow, 220_000_000);

  // Totals & integration with getTotalExpensesAfterTax
  const projWithKt02: Project = { ...baseProject, kt02Entries: settled.entries! };
  const totals = computeKt02ProjectTotals(settled.entries!, projWithKt02);
  assert.equal(totals.totalSettled, 600_000_000);
  assert.equal(totals.totalPaid, 350_000_000);
  assert.equal(getTotalExpensesAfterTax(projWithKt02), 350_000_000);

  // Accountant delete works, non-accountant blocked
  assert.equal(accountantDeleteKt02Entry(settled.entries!, supervisor, target.id).ok, false);
  const delRes = accountantDeleteKt02Entry(settled.entries!, accountant, target.id);
  assert.equal(delRes.ok, true);
  assert.equal(delRes.entries?.length, 1);
});

test('KT-02 4-stage sequential pipeline: Stage 1 (Purchasing PO) -> Stage 2 (PO/HĐ waiting ĐNTT) -> Stage 3 (Accountant unlocked) -> Stage 4 (Advance % / Paid) + legacy auto-sync', () => {
  // 1. Stage 1 default on PM/Supervisor creation & legacy auto-sync without PO/ĐNTT
  const reqRes = createFieldKt02Request([], supervisor, {
    category: 'Nhà thầu phụ',
    vendorName: 'Nhà thầu Điện Nước Thành Đạt',
    workScope: 'Thi công MEP tầng 1',
    preTaxAmount: 100_000_000,
    hasAdvance: true,
    advancePercent: 30,
  });
  assert.equal(reqRes.ok, true);
  const entry = reqRes.entry!;
  assert.equal(entry.status, 'Chờ Purchasing lập PO & HĐ');

  // Legacy entry stuck at old 'Chờ Kế toán xử lý' with no PO/ĐNTT auto-normalizes to Stage 1
  const legacyEntry = { ...entry, status: 'Chờ Kế toán xử lý' as const };
  const legacyProject: Project = { ...baseProject, kt02Entries: [legacyEntry] };
  const legacyState = resolveKt02PipelineState(legacyEntry, legacyProject);
  assert.equal(legacyState.stage, 'WAITING_PURCHASING_PO');
  assert.equal(legacyState.label, 'Chờ Purchasing lập PO & HĐ');
  assert.equal(legacyState.canAccountantDisburse, false);

  // Accountant disbursement is blocked at Stage 1
  const blockedStage1 = accountantAddKt02Installment(
    [legacyEntry],
    accountant,
    legacyEntry.id,
    { amount: 30_000_000, date: '2026-04-01' },
    undefined,
    legacyProject
  );
  assert.equal(blockedStage1.ok, false);

  // Stage 1 does NOT alert Accountant, does NOT leak KT-02 alerts to Group 3 Purchasing on Expenses tab, and surfaces on Group 1 management view
  const stage1AccAlerts = evaluateExpensesTabAlerts(legacyProject, accountant);
  const stage1PurAlerts = evaluateExpensesTabAlerts(legacyProject, purchasing);
  const stage1AdminAlerts = evaluateExpensesTabAlerts(legacyProject, superAdmin);
  assert.equal(stage1AccAlerts.some((a) => a.id.includes('exp-kt02-acct-')), false);
  assert.equal(stage1PurAlerts.some((a) => a.id.includes('exp-kt02-pur-po-')), false);
  assert.equal(stage1AdminAlerts.some((a) => a.id.includes('exp-kt02-pur-po-')), true);

  // 2. Stage 2: Purchasing saves PO (no ĐNTT sent yet)
  const poRes = upsertPurchaseOrder([], purchasing, {
    poNumber: '2026.04.01. NK - Q1 - TD - 00',
    poDate: '2026-04-01',
    partnerType: 'SUBCONTRACTOR',
    partnerCode: 'TD',
    partnerName: 'Nhà thầu Điện Nước Thành Đạt',
    partnerAttention: 'Mr. Đạt',
    partnerAddress: 'Q1, TP.HCM',
    partnerEmail: 'td@example.com',
    partnerMobile: '0909000111',
    partnerTaxCode: '0311223344',
    partnerRepName: 'Nguyễn Thành Đạt',
    partnerRepTitle: 'Giám đốc',
    refText: 'Báo giá MEP tầng 1',
    workScope: 'Thi công MEP tầng 1',
    preTaxAmount: 100_000_000,
    vatPercent: 8,
    contractNumber: '0104/2026/HĐTC/NIKKOH - TD',
    bankAccountNumber: '1900888999',
    bankName: 'Techcombank',
    bankAccountHolder: 'Nhà thầu Điện Nước Thành Đạt',
    startDate: '2026-04-02',
    endDate: '2026-05-01',
    warrantyMode: 'RETENTION',
    warrantyRetentionPercent: 5,
    warrantyMonths: 12,
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 (Tạm ứng 30%)',
        percent: 30,
        amount: 32_400_000,
        dueCondition: 'Ngay sau khi ký hợp đồng',
        paymentDays: 7,
        isPaid: false,
      },
      {
        id: 'inst-2',
        label: 'Đợt 2 (Quyết toán 70%)',
        percent: 70,
        amount: 75_600_000,
        dueCondition: 'Sau nghiệm thu hoàn thành',
        paymentDays: 14,
        isPaid: false,
      },
    ],
  });
  assert.equal(poRes.ok, true);
  const linkedPoObj = {
    ...poRes.purchaseOrder!,
    linkedKt02EntryId: entry.id,
    directorApproval: {
      userId: superAdmin.id,
      userName: superAdmin.name,
      roleLabel: 'Giám đốc',
      signedAt: '2026-04-02T08:00:00.000Z',
    },
  };
  const linkedPos = [linkedPoObj];
  const syncedKt02Stage2 = syncPurchaseOrderToKt02(
    linkedPoObj,
    [entry],
    purchasing,
    undefined,
    []
  );
  const syncedDnttDraft = syncPaymentRequestsWithPurchaseOrders(
    {
      ...baseProject,
      purchaseOrders: linkedPos,
      kt02Entries: syncedKt02Stage2.entries,
    },
    purchasing
  );
  const projectStage2: Project = {
    ...baseProject,
    purchaseOrders: syncedDnttDraft.purchaseOrders,
    paymentRequests: syncedDnttDraft.paymentRequests,
    kt02Entries: syncedKt02Stage2.entries,
  };
  const stage2Entry = projectStage2.kt02Entries![0];
  assert.equal(stage2Entry.status, 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT');
  const stage2State = resolveKt02PipelineState(stage2Entry, projectStage2);
  assert.equal(stage2State.stage, 'PO_READY_WAITING_DNTT');
  assert.equal(stage2State.label, 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT');
  assert.equal(stage2State.canAccountantDisburse, false);

  // Accountant is still blocked at Stage 2 (ĐNTT still DRAFT)
  const blockedStage2 = accountantAddKt02Installment(
    projectStage2.kt02Entries!,
    accountant,
    stage2Entry.id,
    { amount: 32_400_000, date: '2026-04-02' },
    undefined,
    projectStage2
  );
  assert.equal(blockedStage2.ok, false);
  const stage2AccAlerts = evaluateExpensesTabAlerts(projectStage2, accountant);
  assert.equal(stage2AccAlerts.some((a) => a.id.includes('exp-kt02-acct-')), false);

  // 3. Stage 3: Purchasing sends ĐNTT #1 -> Locked until Accountant signs & Director APPROVED
  const dntt1 = projectStage2.paymentRequests![0];
  const compDntt = completePaymentRequest(
    projectStage2.paymentRequests!,
    purchasing,
    dntt1.id,
    undefined,
    projectStage2.purchaseOrders
  );
  assert.equal(compDntt.ok, true);
  // Before Accountant & Director approval, KT-02 MUST stay locked!
  const lockedBeforeDir = resolveKt02PipelineState(stage2Entry, {
    ...projectStage2,
    paymentRequests: compDntt.paymentRequests!,
  });
  assert.equal(lockedBeforeDir.canAccountantDisburse, false);

  // Accountant signs + Director approves ĐNTT #1 -> unlocks Stage 3!
  const approvedDntt1Reqs = compDntt.paymentRequests!.map((r) =>
    r.id === dntt1.id
      ? {
          ...r,
          status: 'APPROVED_WAITING_PAYMENT' as const,
          accountantApproval: {
            userId: accountant.id,
            userName: accountant.name,
            roleLabel: 'Kế toán',
            signedAt: '2026-04-03T09:00:00.000Z',
          },
          directorApproval: {
            userId: superAdmin.id,
            userName: superAdmin.name,
            roleLabel: 'Giám đốc',
            signedAt: '2026-04-03T10:00:00.000Z',
          },
        }
      : r
  );
  const syncedKt02Stage3 = syncPurchaseOrderToKt02(
    projectStage2.purchaseOrders![0],
    projectStage2.kt02Entries!,
    purchasing,
    undefined,
    approvedDntt1Reqs
  );
  const projectStage3: Project = {
    ...projectStage2,
    paymentRequests: approvedDntt1Reqs,
    kt02Entries: syncedKt02Stage3.entries,
  };
  const stage3Entry = projectStage3.kt02Entries![0];
  assert.equal(stage3Entry.status, 'Chờ Kế toán xử lý (Đã đủ PO & ĐNTT)');
  const stage3State = resolveKt02PipelineState(stage3Entry, projectStage3);
  assert.equal(stage3State.stage, 'READY_FOR_ACCOUNTANT');
  assert.equal(stage3State.canAccountantDisburse, true);
  assert.equal(stage3State.pendingAccountantDntts.length, 1);

  // Stage 3 triggers urgent danger alert for Accountant
  const stage3AccAlerts = evaluateExpensesTabAlerts(projectStage3, accountant);
  const urgentAlert = stage3AccAlerts.find((a) => a.id.includes('exp-kt02-acct-'));
  assert.ok(urgentAlert);
  assert.equal(urgentAlert!.severity, 'danger');

  // 4. Stage 4a: Accountant pays ĐNTT #1 (30%) -> Đã tạm ứng 30%
  const paid1 = confirmPaymentRequestPaid(projectStage3, accountant, dntt1.id, {
    paidAmount: 32_400_000,
    paidDate: '2026-04-05',
    voucherNumber: 'UNC-001',
  });
  assert.equal(paid1.ok, true);
  const projectStage4a = paid1.project!;
  const stage4aState = resolveKt02PipelineState(
    projectStage4a.kt02Entries![0],
    projectStage4a
  );
  assert.equal(stage4aState.stage, 'PAID_OR_ADVANCE');
  assert.equal(stage4aState.label, 'Đã tạm ứng 30%');
  assert.equal(stage4aState.paidPercent, 30);

  // 4b: Purchasing sends ĐNTT #2 (70%) + Accountant signs + Director APPROVED -> Accountant pays -> Đã thanh toán
  const dntt2 = projectStage4a.paymentRequests!.find((r) => r.installmentId === 'inst-2')!;
  const compDntt2 = completePaymentRequest(
    projectStage4a.paymentRequests!,
    purchasing,
    dntt2.id,
    undefined,
    projectStage4a.purchaseOrders
  );
  assert.equal(compDntt2.ok, true);
  const approvedDntt2Reqs = compDntt2.paymentRequests!.map((r) =>
    r.id === dntt2.id
      ? {
          ...r,
          status: 'APPROVED_WAITING_PAYMENT' as const,
          accountantApproval: {
            userId: accountant.id,
            userName: accountant.name,
            roleLabel: 'Kế toán',
            signedAt: '2026-04-28T09:00:00.000Z',
          },
          directorApproval: {
            userId: superAdmin.id,
            userName: superAdmin.name,
            roleLabel: 'Giám đốc',
            signedAt: '2026-04-28T10:00:00.000Z',
          },
        }
      : r
  );
  const projectStage3Again: Project = {
    ...projectStage4a,
    paymentRequests: approvedDntt2Reqs,
  };
  assert.equal(
    resolveKt02PipelineState(projectStage3Again.kt02Entries![0], projectStage3Again).stage,
    'READY_FOR_ACCOUNTANT'
  );

  const paid2 = confirmPaymentRequestPaid(projectStage3Again, accountant, dntt2.id, {
    paidAmount: 75_600_000,
    paidDate: '2026-05-01',
    voucherNumber: 'UNC-002',
  });
  assert.equal(paid2.ok, true);
  const stage4bState = resolveKt02PipelineState(
    paid2.project!.kt02Entries![0],
    paid2.project!
  );
  assert.equal(stage4bState.stage, 'PAID_OR_ADVANCE');
  assert.equal(stage4bState.label, 'Đã thanh toán');

  // 5. Non-PO 'Chi phí khác' approved by Director unlocks Stage 3 for Accountant
  const otherReq = createFieldKt02Request([], supervisor, {
    category: 'Chi phí khác',
    vendorName: 'BQL Tòa nhà Saigon Centre',
    workScope: 'Phí thang máy vận chuyển ngoài giờ',
    preTaxAmount: 3_000_000,
    hasAdvance: false,
    advancePercent: 0,
  });
  const otherEntry = {
    ...otherReq.entry!,
    status: 'Đã duyệt chi' as const,
    approvedByName: superAdmin.name,
  };
  const otherProj: Project = { ...baseProject, kt02Entries: [otherEntry] };
  const otherState = resolveKt02PipelineState(otherEntry, otherProj);
  assert.equal(otherState.stage, 'READY_FOR_ACCOUNTANT');
  assert.equal(otherState.canAccountantDisburse, true);
  const paidOther = accountantAddKt02Installment(
    [otherEntry],
    accountant,
    otherEntry.id,
    { amount: 3_000_000, date: '2026-04-10' },
    undefined,
    otherProj
  );
  assert.equal(paidOther.ok, true);
});

test('bank receipt can record a KT-02 installment before DNTT is approved in the app', () => {
  const entry = {
    id: 'kt-bank-1',
    category: 'Vật tư - Thiết bị đặt mua' as const,
    vendorName: 'NCC Bank',
    workScope: 'Vat tu',
    preTaxAmount: 10_000_000,
    vatPercent: 8,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    installments: [],
    isSettled: false,
    settledAmount: 0,
    status: 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT' as const,
    hasEditWarning: false,
    editHistory: [],
    note: '',
    createdById: accountant.id,
    createdByName: accountant.name,
    createdByRole: accountant.role,
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
    purchaseOrderId: 'po-bank-1',
  };
  const project: Project = {
    ...baseProject,
    purchaseOrders: [
      {
        id: 'po-bank-1',
        poNumber: 'PO-BANK-1',
        revision: 0,
        poDate: '2026-12-01',
        partnerType: 'SUPPLIER',
        partnerCode: 'NCC',
        partnerName: 'NCC Bank',
        partnerAttention: '',
        partnerAddress: '',
        partnerEmail: '',
        partnerMobile: '',
        partnerTaxCode: '',
        workScope: 'Vat tu',
        preTaxAmount: 10_000_000,
        vatPercent: 8,
        status: 'COMPLETED',
        installments: [],
        directorApproval: {
          userId: 'u-admin',
          userName: 'Giám đốc',
          roleLabel: 'Giám đốc',
          signedAt: '2026-12-01',
        },
        linkedKt02EntryId: 'kt-bank-1',
      } as any,
    ],
    paymentRequests: [
      {
        id: 'pr-bank-1',
        poId: 'po-bank-1',
        status: 'DRAFT',
        requestedAmount: 10_800_000,
      } as any,
    ],
    kt02Entries: [entry],
  };

  const blocked = accountantAddKt02Installment(
    [entry],
    accountant,
    entry.id,
    { amount: 10_800_000, date: '2026-12-22' },
    undefined,
    project
  );
  assert.equal(blocked.ok, false);

  const posted = accountantAddKt02Installment(
    [entry],
    accountant,
    entry.id,
    { amount: 10_800_000, date: '2026-12-22', fromBankReceipt: true },
    undefined,
    project
  );
  assert.equal(posted.ok, true);
  assert.equal(posted.entry?.installments[0]?.amount, 10_800_000);
});

