import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCreateAccountForRole,
  canEditExpenseAmounts,
  canEditProjectInfoAndBudget,
  canEditTaxRates,
  canViewProject,
  canViewSensitiveFinancials,
} from './permissions';
import { Project, UserAccount } from '../types/nikkoh';

const mkUser = (id: string, role: UserAccount['role']): UserAccount => ({
  id,
  name: id,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 20_000_000,
  onTimeRate: 90,
  qaScore: 90,
  completedCount: 3,
  specialty: 'Test',
});

const mkProject = (overrides: Partial<Project>): Project => ({
  id: 'p1',
  code: 'NK-01',
  name: 'Project 1',
  client: 'Client',
  location: 'HCM',
  startDate: '2026-01-01',
  endDate: '2026-03-01',
  contractValue: 2_000_000_000,
  estimatedSubcontractorCost: 800_000_000,
  suppliers: [],
  estimatedMaterialCost: 400_000_000,
  managementCost: 100_000_000,
  diplomaticCost: 50_000_000,
  expectedProfitMargin: 20,
  bonusPoolRate: 12,
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-sa',
  createdByRole: 'SUPER_ADMIN',
  stage: 'IN_EXECUTION',
  directorId: 'u-gd1',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-pm1', 'u-gs1'],
  leadPmId: 'u-pm1',
  questSlots: [{ role: 'QS', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-29T00:00:00Z' }],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'D1',
    revision: 'Rev.01',
    issueDate: '2026-01-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'A',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
  ...overrides,
});

test('Option A RBAC: GĐDA only views assigned active/completed projects and pending claimable projects', () => {
  const gd1 = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const gd2 = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const activeProj = mkProject({ stage: 'IN_EXECUTION', directorId: 'u-gd1' });
  assert.equal(canViewProject(activeProj, gd1), true);
  assert.equal(canViewProject(activeProj, gd2), false);

  const pendingClaim = mkProject({ stage: 'WAITING_DIRECTOR_CLAIM', directorId: null });
  assert.equal(canViewProject(pendingClaim, gd2), true);
});

test('Option A RBAC: Accountant can view Tab 3 Completed projects even if not on team, others cannot', () => {
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const gsOther = mkUser('u-gs2', 'SITE_SUPERVISOR');
  const completedProj = mkProject({ stage: 'COMPLETED', handoverAccepted: true });
  assert.equal(canViewProject(completedProj, acc), true);
  assert.equal(canViewProject(completedProj, gsOther), false);
});

test('Option A RBAC: Quest Board role filtering in Tab 1', () => {
  const qs = mkUser('u-qs', 'QS');
  const pur = mkUser('u-pur', 'PURCHASING');
  const questProj = mkProject({ stage: 'OPEN_QUEST_BOARD' });
  assert.equal(canViewProject(questProj, qs), true);
  assert.equal(canViewProject(questProj, pur), false);
});

test('Account creation 2-layer rules: GĐDA can only create PM and Site Supervisor', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gd = mkUser('u-gd', 'PROJECT_DIRECTOR');
  assert.equal(canCreateAccountForRole(gd, 'PM'), true);
  assert.equal(canCreateAccountForRole(gd, 'SITE_SUPERVISOR'), true);
  assert.equal(canCreateAccountForRole(gd, 'ACCOUNTANT'), false);
  assert.equal(canCreateAccountForRole(sa, 'ACCOUNTANT'), true);
});

test('Sensitive financial lock & Accountant tax-only edit permissions', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const pmDirect = mkUser('u-pm1', 'PM');
  const directProj = mkProject({ isDirectPM: true, directorId: null, leadPmId: 'u-pm1' });

  assert.equal(canViewSensitiveFinancials(sa, directProj), true);
  assert.equal(canViewSensitiveFinancials(acc, directProj), false);
  assert.equal(canEditExpenseAmounts(acc, directProj), false);
  assert.equal(canEditTaxRates(acc), true);
  assert.equal(canEditExpenseAmounts(pmDirect, directProj), true);
});

test('Project info & initial budget editing is restricted to Super Admin and assigned/creator GĐDA', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gdAssigned = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const gdCreator = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const gdOther = mkUser('u-gd3', 'PROJECT_DIRECTOR');
  const pmDirect = mkUser('u-pm1', 'PM');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const qs = mkUser('u-qs', 'QS');

  const proj = mkProject({
    directorId: 'u-gd1',
    createdById: 'u-gd2',
    isDirectPM: true,
    leadPmId: 'u-pm1',
  });

  assert.equal(canEditProjectInfoAndBudget(sa, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdAssigned, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdCreator, proj), true);
  assert.equal(canViewSensitiveFinancials(gdCreator, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdOther, proj), false);
  assert.equal(canEditProjectInfoAndBudget(pmDirect, proj), false);
  assert.equal(canEditProjectInfoAndBudget(acc, proj), false);
  assert.equal(canEditProjectInfoAndBudget(qs, proj), false);
});

test('Explicit PM subcontractor delegation & Accountant full permissions + KT-02 auto-sync', async () => {
  const {
    canDelegateSubcontractorsToPm,
    canManageProjectContractors,
    canManageSubcontractors,
  } = await import('./permissions');
  const {
    applyToggleAllowPmManageSubcontractors,
    applyUpdateProjectContractors,
    applySendContractorsToAccountant,
  } = await import('./calculations');
  const { syncContractorsToKt02Entries } = await import('./kt02');

  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gd1 = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const gdOther = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const pmLead = mkUser('u-pm1', 'PM');
  const pmOther = mkUser('u-pm2', 'PM');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const sup = mkUser('u-gs1', 'SITE_SUPERVISOR');

  // 1) Dự án giao thẳng PM (< 1 tỷ) mặc định allowPmManageSubcontractors = false/undefined
  const directPmProj = mkProject({
    id: 'p-direct',
    contractValue: 750_000_000,
    isDirectPM: true,
    isAutoSmallProject: true,
    directorId: null,
    leadPmId: 'u-pm1',
    teamMemberIds: ['u-pm1', 'u-gs1'],
  });

  // 2) Dự án tiêu chuẩn có GĐDA phụ trách
  const standardProj = mkProject({
    id: 'p-std',
    isDirectPM: false,
    isAutoSmallProject: false,
    directorId: 'u-gd1',
    leadPmId: 'u-pm1',
    teamMemberIds: ['u-pm1', 'u-gs1'],
  });

  // Accountant có thể xem & chỉnh sửa nhà thầu trên TẤT CẢ dự án
  assert.equal(canViewProject(standardProj, acc), true);
  assert.equal(canViewProject(directPmProj, acc), true);
  assert.equal(canManageProjectContractors(acc, standardProj), true);
  assert.equal(canManageProjectContractors(acc, directPmProj), true);

  // Mặc định PM phụ trách chính ĐƯỢC phép quản lý trực tiếp nhà thầu phụ trên dự án đang chạy; PM khác vẫn bị chặn
  assert.equal(canManageProjectContractors(pmLead, directPmProj), true);
  assert.equal(canManageSubcontractors(pmLead, directPmProj), true);
  assert.equal(canManageProjectContractors(pmLead, standardProj), true);
  assert.equal(canManageProjectContractors(pmOther, directPmProj), false);
  assert.equal(canManageProjectContractors(pmOther, standardProj), false);

  // Quyền giao/thu hồi chỉ dành cho SUPER_ADMIN và GĐDA phụ trách/khởi tạo dự án
  assert.equal(canDelegateSubcontractorsToPm(sa, directPmProj), true);
  assert.equal(canDelegateSubcontractorsToPm(sa, standardProj), true);
  assert.equal(canDelegateSubcontractorsToPm(gd1, standardProj), true);
  assert.equal(canDelegateSubcontractorsToPm(gdOther, standardProj), false);
  assert.equal(canDelegateSubcontractorsToPm(pmLead, directPmProj), false);
  assert.equal(canDelegateSubcontractorsToPm(acc, standardProj), false);
  assert.equal(canDelegateSubcontractorsToPm(sup, directPmProj), false);

  // Người không có thẩm quyền không thể bật/tắt giao quyền
  assert.equal(
    applyToggleAllowPmManageSubcontractors(directPmProj, pmLead, true).ok,
    false
  );
  assert.equal(
    applyToggleAllowPmManageSubcontractors(standardProj, acc, true).ok,
    false
  );

  // Super Admin giữ/bật giao quyền cập nhật nhà thầu cho PM ở dự án giao thẳng
  const grantDirect = applyToggleAllowPmManageSubcontractors(directPmProj, sa, true);
  assert.equal(grantDirect.ok, true);
  assert.equal(grantDirect.project?.allowPmManageSubcontractors, true);
  assert.equal(grantDirect.project?.pmSubcontractorAccessLocked, false);

  // PM chính được quyền, PM khác vẫn bị chặn, Super Admin & Kế toán VẪN giữ nguyên toàn quyền
  assert.equal(canManageProjectContractors(pmLead, grantDirect.project!), true);
  assert.equal(canManageProjectContractors(pmOther, grantDirect.project!), false);
  assert.equal(canManageProjectContractors(sa, grantDirect.project!), true);
  assert.equal(canManageProjectContractors(acc, grantDirect.project!), true);
  assert.equal(canManageProjectContractors(sup, grantDirect.project!), false);

  // GĐDA bấm giao quyền cho PM ở dự án tiêu chuẩn: cả GĐDA, Super Admin, Kế toán và PM chính đều có quyền
  const grantStd = applyToggleAllowPmManageSubcontractors(standardProj, gd1, true);
  assert.equal(grantStd.ok, true);
  assert.equal(canManageProjectContractors(pmLead, grantStd.project!), true);
  assert.equal(canManageProjectContractors(gd1, grantStd.project!), true);
  assert.equal(canManageProjectContractors(sa, grantStd.project!), true);
  assert.equal(canManageProjectContractors(acc, grantStd.project!), true);

  // PM thêm nhà thầu & gửi Kế toán + đồng bộ KT-02
  const pmSave = applyUpdateProjectContractors(grantDirect.project!, pmLead, [
    {
      id: 'ctr-pm-1',
      name: 'Công ty Gỗ An Cường',
      trade: 'Nội thất đồ gỗ',
      quotedAmount: 245123456,
      note: 'Tạm ứng 30%',
      status: 'Dự kiến',
    },
  ]);
  assert.equal(pmSave.ok, true);
  assert.ok(pmSave.project);

  const pmSend = applySendContractorsToAccountant(pmSave.project!, pmLead);
  assert.equal(pmSend.ok, true);
  assert.equal(pmSend.sentContractors?.length, 1);
  assert.equal(pmSend.project?.contractors?.[0].status, 'Đã chuyển Kế toán');

  const syncedFromPm = syncContractorsToKt02Entries(
    pmSend.project?.contractors,
    pmSend.project?.kt02Entries,
    pmLead
  );
  assert.equal(syncedFromPm.length, 1);
  assert.equal(syncedFromPm[0].vendorName, 'Công ty Gỗ An Cường');
  assert.equal(syncedFromPm[0].preTaxAmount, 245123456);

  // Super Admin thu hồi quyền của PM -> PM bị chặn ngay lập tức, Super Admin & Kế toán vẫn giữ nguyên quyền
  const revokedDirect = applyToggleAllowPmManageSubcontractors(
    pmSend.project!,
    sa,
    false
  );
  assert.equal(revokedDirect.ok, true);
  assert.equal(revokedDirect.project?.allowPmManageSubcontractors, false);
  assert.equal(revokedDirect.project?.pmSubcontractorAccessLocked, true);
  assert.equal(canManageProjectContractors(pmLead, revokedDirect.project!), false);
  assert.equal(
    applyUpdateProjectContractors(revokedDirect.project!, pmLead, []).ok,
    false
  );
  assert.equal(canManageProjectContractors(sa, revokedDirect.project!), true);
  assert.equal(canManageProjectContractors(acc, revokedDirect.project!), true);

  // Kế toán trực tiếp thêm/cập nhật nhà thầu ở dự án tiêu chuẩn & đồng bộ KT-02
  const accSave = applyUpdateProjectContractors(standardProj, acc, [
    {
      id: 'ctr-acc-1',
      name: 'Công ty Cơ điện M&E Việt',
      trade: 'Điện nhẹ & PCCC',
      quotedAmount: 380000000,
      note: 'HĐ số 18/2026',
      status: 'Dự kiến',
    },
  ]);
  assert.equal(accSave.ok, true);
  const syncedFromAcc = syncContractorsToKt02Entries(
    accSave.project?.contractors,
    accSave.project?.kt02Entries,
    acc
  );
  assert.equal(syncedFromAcc.length, 1);
  assert.equal(syncedFromAcc[0].vendorName, 'Công ty Cơ điện M&E Việt');
  assert.equal(syncedFromAcc[0].preTaxAmount, 380000000);
});

test('Expenses tab 3-group RBAC: internal non-PO expense & Group 3 restricted view for Site Supervisor and Purchasing', async () => {
  const {
    canCreateSiteAdvanceRequest,
    canRecordInternalNonPoExpense,
    isRestrictedExpensesTabViewer,
  } = await import('./permissions');

  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gd = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const pm = mkUser('u-pm1', 'PM');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const sup = mkUser('u-gs1', 'SITE_SUPERVISOR');
  const purTeam = mkUser('u-pur1', 'PURCHASING');
  const purCreator = mkUser('u-pur-creator', 'PURCHASING');

  const proj = mkProject({
    directorId: 'u-gd1',
    leadPmId: 'u-pm1',
    createdById: 'u-pur-creator',
    teamMemberIds: ['u-pm1', 'u-gs1', 'u-pur1'],
  });

  // Only Accountant and Super Admin can record internal non-PO expenses
  assert.equal(canRecordInternalNonPoExpense(sa), true);
  assert.equal(canRecordInternalNonPoExpense(acc), true);
  assert.equal(canRecordInternalNonPoExpense(gd), false);
  assert.equal(canRecordInternalNonPoExpense(pm), false);
  assert.equal(canRecordInternalNonPoExpense(sup), false);
  assert.equal(canRecordInternalNonPoExpense(purTeam), false);

  // Group 3 restricted view: Site Supervisor always, Purchasing unless project creator
  assert.equal(isRestrictedExpensesTabViewer(sup, proj), true);
  assert.equal(isRestrictedExpensesTabViewer(purTeam, proj), true);
  assert.equal(isRestrictedExpensesTabViewer(purCreator, proj), false);
  assert.equal(isRestrictedExpensesTabViewer(sa, proj), false);
  assert.equal(isRestrictedExpensesTabViewer(gd, proj), false);
  assert.equal(isRestrictedExpensesTabViewer(pm, proj), false);
  assert.equal(isRestrictedExpensesTabViewer(acc, proj), false);

  // Both Site Supervisor and Purchasing on project can submit personal site advances
  assert.equal(canCreateSiteAdvanceRequest(sup, proj), true);
  assert.equal(canCreateSiteAdvanceRequest(purTeam, proj), true);
});

