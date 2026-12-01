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
  syncContractorsToKt02Entries,
} from './kt02';
import {
  calculateExpectedCostBudget,
  getInitialBudgetTotal,
  getTotalExpensesAfterTax,
} from './calculations';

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
  assert.equal(synced[0].status, 'Nháp Kế toán');
  assert.equal(synced[1].status, 'Chờ Kế toán xử lý');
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
  assert.equal(gsRes.entry?.status, 'Chờ Kế toán xử lý');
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
  assert.equal(getTotalExpensesAfterTax(projWithKt02), 600_000_000);

  // Accountant delete works, non-accountant blocked
  assert.equal(accountantDeleteKt02Entry(settled.entries!, supervisor, target.id).ok, false);
  const delRes = accountantDeleteKt02Entry(settled.entries!, accountant, target.id);
  assert.equal(delRes.ok, true);
  assert.equal(delRes.entries?.length, 1);
});
