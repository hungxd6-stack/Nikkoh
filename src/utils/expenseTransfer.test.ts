import assert from 'node:assert/strict';
import test from 'node:test';
import { ExpenseItem, Kt02Entry, Project, UserAccount } from '../types/nikkoh';
import {
  calculateBonusDistribution,
  evaluateBudgetAlerts,
  getTotalExpensesAfterTax,
} from './calculations';
import {
  getExpenseAuditStakeholderRecipients,
  getTransferStakeholderRecipients,
  softDeleteKt02Entry,
  softDeleteOtherExpense,
  transferKt02EntryToProject,
  transferOtherExpenseToProject,
} from './expenseTransfer';
import { computeKt02ProjectTotals } from './kt02';
import {
  deserializeExpenseMetaFromGhiChu,
  getOtherExpenseStatusBadge,
  serializeExpenseMetaToGhiChu,
} from './otherExpenses';
import { canManageOrTransferExpense } from './permissions';
import { evaluateExpensesTabAlerts } from './projectAlerts';

const makeUser = (
  id: string,
  role: UserAccount['role'],
  name: string
): UserAccount => ({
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
const directorA = makeUser('u-gdda-a', 'PROJECT_DIRECTOR', 'GĐDA Minh');
const directorB = makeUser('u-gdda-b', 'PROJECT_DIRECTOR', 'GĐDA Khải');
const pmA = makeUser('u-pm-a', 'PM', 'PM Tuấn');
const pmB = makeUser('u-pm-b', 'PM', 'PM Nam');
const creatorUser = makeUser('u-creator', 'ADMIN', 'Admin Khởi Tạo');
const accountant = makeUser('u-kt', 'ACCOUNTANT', 'Kế toán Lan');
const supervisor = makeUser('u-gs', 'SITE_SUPERVISOR', 'Giám sát Hùng');
const allUsers: UserAccount[] = [
  superAdmin,
  directorA,
  directorB,
  pmA,
  pmB,
  creatorUser,
  accountant,
  supervisor,
];

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-a',
    code: 'NK-2026-A',
    name: 'Showroom Alpha',
    client: 'Khách hàng A',
    location: 'Quận 1, TP.HCM',
    startDate: '2026-03-01',
    endDate: '2026-06-01',
    contractValue: 1_000_000_000,
    budgetMode: 'PROFIT_TARGET',
    expectedProfitMargin: 25, // Initial budget = 750,000,000
    bonusPoolRate: 12,
    estimatedMaterialCost: 0,
    estimatedSubcontractorCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    contractors: [],
    suppliers: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: creatorUser.id,
    createdByRole: creatorUser.role,
    directorId: directorA.id,
    leadPmId: pmA.id,
    teamMemberIds: [directorA.id, pmA.id, accountant.id, supervisor.id],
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
      designer: 'Nikkoh',
      drawingBasis: 'BVTC',
      contactPerson: 'PM Tuấn',
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    handoverAccepted: false,
    ...overrides,
  };
}

function makeKt02Entry(overrides: Partial<Kt02Entry> = {}): Kt02Entry {
  return {
    id: 'kt02-1',
    category: 'Nhà thầu phụ',
    vendorName: 'Thầu MEP Hoàng Gia',
    workScope: 'Thi công hệ thống MEP',
    preTaxAmount: 300_000_000,
    vatPercent: 10,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    installments: [
      {
        id: 'inst-1',
        label: 'Lần 1',
        amount: 330_000_000,
        date: '2026-04-01',
        note: 'UNC-01',
        approved: true,
        approvedBy: 'Giám đốc Nikkoh',
        approvedAt: '2026-04-01T10:00:00.000Z',
      },
    ],
    isSettled: false,
    settledAmount: 0,
    hasWarrantyRetention: true,
    warrantyPercent: 5,
    status: 'Đã duyệt chi',
    hasEditWarning: false,
    editHistory: [],
    note: 'HĐ số 01/MEP',
    createdById: accountant.id,
    createdByName: accountant.name,
    createdByRole: accountant.role,
    createdAt: '2026-03-10T08:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeOtherExpense(overrides: Partial<ExpenseItem> = {}): ExpenseItem {
  return {
    id: 'exp-1',
    category: 'Vật tư hoàn thiện',
    description: 'Mua sơn Dulux chống thấm bổ sung',
    preTaxAmount: 200_000_000,
    vatPercent: 10,
    tncnPercent: 0,
    approvalStatus: 'Đã duyệt',
    workflowStatus: 'COMPLETED',
    flowType: 'NEW_ADVANCE',
    enteredBy: pmA.name,
    enteredById: pmA.id,
    enteredByRole: pmA.role,
    attachmentName: 'hd-son.pdf',
    attachmentUrl: 'https://example.com/hd-son.pdf',
    receiptAttachments: [
      {
        id: 'att-1',
        name: 'hd-son.pdf',
        url: 'https://example.com/hd-son.pdf',
        uploadedAt: '2026-04-05T08:00:00.000Z',
        uploadedByName: pmA.name,
      },
    ],
    date: '2026-04-05',
    ...overrides,
  };
}

test('canManageOrTransferExpense allows SUPER_ADMIN, ACCOUNTANT, leadPmId, or createdById', () => {
  const project = makeProject();

  assert.equal(canManageOrTransferExpense(superAdmin, project), true);
  assert.equal(canManageOrTransferExpense(accountant, project), true);
  assert.equal(canManageOrTransferExpense(pmA, project), true);
  assert.equal(canManageOrTransferExpense(creatorUser, project), true);

  assert.equal(canManageOrTransferExpense(directorA, project), false);
  assert.equal(canManageOrTransferExpense(pmB, project), false);
  assert.equal(canManageOrTransferExpense(supervisor, project), false);
});

test('softDeleteKt02Entry keeps visual audit row, excludes from actual cost & bonus pool, and alerts stakeholders', () => {
  const entry = makeKt02Entry();
  const project = makeProject({
    kt02Entries: [entry],
    stage: 'COMPLETED',
    handoverAccepted: true,
  });

  const beforeCost = getTotalExpensesAfterTax(project);
  assert.equal(beforeCost, 330_000_000);
  const beforeBonus = calculateBonusDistribution(project, allUsers, '2026-05-01');

  // Unauthorized user cannot delete
  const denied = softDeleteKt02Entry(
    project,
    entry.id,
    'Nhập trùng',
    supervisor,
    allUsers
  );
  assert.equal(denied.ok, false);

  // Empty reason rejected
  const emptyReason = softDeleteKt02Entry(project, entry.id, '   ', pmA, allUsers);
  assert.equal(emptyReason.ok, false);

  // Lead PM soft-deletes with reason
  const res = softDeleteKt02Entry(
    project,
    entry.id,
    'Nhập trùng chứng từ PO-01',
    pmA,
    allUsers,
    '2026-04-10T09:30:00.000Z'
  );
  assert.equal(res.ok, true);
  assert.ok(res.updatedProject);
  assert.ok(res.deletedEntry);
  assert.ok(res.notification);

  // Row is retained in kt02Entries with DELETED audit metadata
  assert.equal(res.updatedProject.kt02Entries?.length, 1);
  assert.equal(res.deletedEntry.recordState, 'DELETED');
  assert.equal(res.deletedEntry.deletedByName, pmA.name);
  assert.equal(res.deletedEntry.deleteReason, 'Nhập trùng chứng từ PO-01');

  // Excluded from all financial calculations & bonus pool
  const afterCost = getTotalExpensesAfterTax(res.updatedProject);
  assert.equal(afterCost, 0);
  const totals = computeKt02ProjectTotals(
    res.updatedProject.kt02Entries ?? [],
    res.updatedProject
  );
  assert.equal(totals.rowCount, 0);
  assert.equal(totals.deletedCount, 1);
  assert.equal(totals.totalContractValue, 0);
  assert.equal(totals.totalPaid, 0);

  const afterBonus = calculateBonusDistribution(
    res.updatedProject,
    allUsers,
    '2026-05-01'
  );
  assert.ok(afterBonus.bonusPoolAmount > beforeBonus.bonusPoolAmount);

  // Notification text & stakeholder targeting
  assert.match(res.notification.message, /PM Tuấn đã XÓA khoản chi/);
  assert.match(res.notification.message, /Nhập trùng chứng từ PO-01/);
  const recipients = getExpenseAuditStakeholderRecipients(res.updatedProject, allUsers);
  for (const uid of [superAdmin.id, accountant.id, directorA.id, pmA.id, creatorUser.id]) {
    assert.ok(recipients.targetUserIds.includes(uid));
    assert.ok(res.notification.targetUserIds?.includes(uid));
  }

  // Tab alerts surface audit trail banner warning
  const alerts = evaluateExpensesTabAlerts(res.updatedProject, superAdmin);
  assert.ok(alerts.some((a) => a.targetDomId === 'alert-target-expense-audit-banner'));
});

test('transferKt02EntryToProject moves value from A to B, keeps audit row on A, and triggers 67%/100% alert on B', () => {
  const entryA = makeKt02Entry({
    id: 'kt02-tr-src',
    preTaxAmount: 500_000_000,
    vatPercent: 10,
    installments: [
      {
        id: 'i-1',
        label: 'Lần 1',
        amount: 550_000_000,
        date: '2026-04-02',
        note: 'UNC',
        approved: true,
      },
    ],
  });
  const projectA = makeProject({
    id: 'p-a',
    code: 'NK-2026-A',
    name: 'Dự án A',
    kt02Entries: [entryA],
  });
  const projectB = makeProject({
    id: 'p-b',
    code: 'NK-2026-B',
    name: 'Dự án B',
    contractValue: 1_000_000_000,
    expectedProfitMargin: 25, // Initial budget = 750,000,000 (67% = 502.5M)
    directorId: directorB.id,
    leadPmId: pmB.id,
    createdById: superAdmin.id,
    teamMemberIds: [directorB.id, pmB.id, accountant.id],
    kt02Entries: [],
  });

  const res = transferKt02EntryToProject(
    projectA,
    projectB,
    entryA.id,
    'Thi công thực tế thuộc công trình B',
    superAdmin,
    allUsers,
    '2026-04-12T14:15:00.000Z'
  );
  assert.equal(res.ok, true);
  assert.ok(res.updatedSourceProject);
  assert.ok(res.updatedTargetProject);
  assert.ok(res.sourceEntry);
  assert.ok(res.targetEntry);
  assert.ok(res.notification);

  // Source Project (A): retained as TRANSFERRED_OUT, excluded from totals
  assert.equal(res.updatedSourceProject.kt02Entries?.length, 1);
  assert.equal(res.sourceEntry.recordState, 'TRANSFERRED_OUT');
  assert.equal(res.sourceEntry.transferredToProjectCode, 'NK-2026-B');
  assert.equal(res.sourceEntry.transferredToProjectName, 'Dự án B');
  assert.equal(getTotalExpensesAfterTax(res.updatedSourceProject), 0);

  // Target Project (B): receives cloned record with transfer-in badge & recalculates budget
  assert.equal(res.updatedTargetProject.kt02Entries?.length, 1);
  assert.equal(res.targetEntry.recordState, 'ACTIVE');
  assert.equal(res.targetEntry.transferredFromProjectId, 'p-a');
  assert.equal(res.targetEntry.transferredFromProjectCode, 'NK-2026-A');
  assert.equal(res.targetEntry.transferredFromByName, superAdmin.name);
  assert.equal(getTotalExpensesAfterTax(res.updatedTargetProject), 550_000_000);

  // Budget alert triggered at >= 67% on Project B (550M / 750M = 73.3%)
  const budgetB = evaluateBudgetAlerts(res.updatedTargetProject);
  assert.equal(budgetB.shouldTriggerAdvanceRequest, true);
  assert.ok(res.targetBudgetAlertNotification);
  assert.equal(res.targetBudgetAlertNotification.projectId, 'p-b');

  // Transfer notification covers stakeholders of BOTH A and B
  const bothRecipients = getTransferStakeholderRecipients(
    res.updatedSourceProject,
    res.updatedTargetProject,
    allUsers
  );
  for (const uid of [
    superAdmin.id,
    accountant.id,
    directorA.id,
    pmA.id,
    creatorUser.id,
    directorB.id,
    pmB.id,
  ]) {
    assert.ok(bothRecipients.targetUserIds.includes(uid));
    assert.ok(res.notification.targetUserIds?.includes(uid));
  }
  assert.match(res.notification.message, /đã DI CHUYỂN khoản chi/);
  assert.match(res.notification.message, /Dự án A/);
  assert.match(res.notification.message, /Dự án B/);
});

test('softDeleteOtherExpense, transferOtherExpenseToProject, and Supabase ghi_chu metadata round-trip', () => {
  const exp = makeOtherExpense({ preTaxAmount: 400_000_000, vatPercent: 10 }); // 440M
  const projectA = makeProject({ expenses: [exp] });
  const projectB = makeProject({
    id: 'p-b',
    code: 'NK-2026-B',
    name: 'Dự án B',
    contractValue: 500_000_000,
    expectedProfitMargin: 20, // Budget = 400M -> receiving 440M exceeds 100%!
    directorId: directorB.id,
    leadPmId: pmB.id,
    expenses: [],
  });

  // Test soft delete by project creator
  const delRes = softDeleteOtherExpense(
    projectA,
    exp.id,
    'Hủy đơn hàng sơn',
    creatorUser,
    allUsers,
    '2026-04-15T10:00:00.000Z'
  );
  assert.equal(delRes.ok, true);
  assert.equal(getTotalExpensesAfterTax(delRes.updatedProject!), 0);
  assert.equal(getOtherExpenseStatusBadge(delRes.deletedExpense!).label, 'Đã xóa (Lưu vết)');

  // Verify Supabase ghi_chu serialization round-trip preserves DELETED metadata
  const serializedDel = serializeExpenseMetaToGhiChu(delRes.deletedExpense!);
  const parsedDel = deserializeExpenseMetaFromGhiChu(serializedDel, exp);
  assert.equal(parsedDel.recordState, 'DELETED');
  assert.equal(parsedDel.deletedByName, creatorUser.name);
  assert.equal(parsedDel.deleteReason, 'Hủy đơn hàng sơn');

  // Test cross-project transfer triggering > 100% budget alert on B
  const trRes = transferOtherExpenseToProject(
    projectA,
    projectB,
    exp.id,
    'Vật tư điều chuyển sang dự án B',
    pmA,
    allUsers,
    '2026-04-16T11:20:00.000Z'
  );
  assert.equal(trRes.ok, true);
  assert.equal(getTotalExpensesAfterTax(trRes.updatedSourceProject!), 0);
  assert.equal(getTotalExpensesAfterTax(trRes.updatedTargetProject!), 440_000_000);
  assert.equal(
    getOtherExpenseStatusBadge(trRes.sourceExpense!).label,
    'Đã điều chuyển đi'
  );
  assert.equal(trRes.targetExpense?.receiptAttachments?.length, 1);
  assert.equal(trRes.targetExpense?.transferredFromProjectCode, 'NK-2026-A');
  assert.ok(trRes.targetBudgetAlertNotification);
  assert.equal(trRes.targetBudgetAlertNotification.type, 'danger');

  // Verify Supabase ghi_chu serialization round-trip for both TRANSFERRED_OUT and TRANSFERRED_IN
  const parsedSrc = deserializeExpenseMetaFromGhiChu(
    serializeExpenseMetaToGhiChu(trRes.sourceExpense!),
    exp
  );
  assert.equal(parsedSrc.recordState, 'TRANSFERRED_OUT');
  assert.equal(parsedSrc.transferredToProjectCode, 'NK-2026-B');
  assert.equal(parsedSrc.transferReason, 'Vật tư điều chuyển sang dự án B');

  const parsedDst = deserializeExpenseMetaFromGhiChu(
    serializeExpenseMetaToGhiChu(trRes.targetExpense!),
    exp
  );
  assert.equal(parsedDst.recordState, 'ACTIVE');
  assert.equal(parsedDst.transferredFromProjectCode, 'NK-2026-A');
  assert.equal(parsedDst.transferredFromByName, pmA.name);
});
