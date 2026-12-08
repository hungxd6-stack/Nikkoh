import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  applyDirectAssignQuestUser,
} from './calculations';
import {
  canDirectAssignQuestAfter24h,
  canManagePurchaseOrders,
  canViewProject,
} from './permissions';
import {
  applyBypassGddaToDirectPm,
  getOpenQuestSlotsForUser,
  hasActiveProjectDirector,
  hasProjectExecutionActivity,
  normalizeLegacyProject,
  shouldShowProjectInActiveTab,
  shouldShowProjectInQuestTab,
} from './questBoard';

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

const mkRunningProject = (overrides: Partial<Project> = {}): Project => ({
  id: 'p-969',
  code: 'NK-2026-969',
  name: 'StarKitchen 57 Cầu Gỗ',
  client: 'StarKitchen',
  location: '57 Cầu Gỗ, Hà Nội',
  startDate: '2026-10-01',
  endDate: '2026-12-20',
  contractValue: 1_500_000_000,
  estimatedSubcontractorCost: 600_000_000,
  suppliers: [],
  estimatedMaterialCost: 250_000_000,
  managementCost: 80_000_000,
  diplomaticCost: 20_000_000,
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
  teamMemberIds: ['u-gd1', 'u-pm1'],
  leadPmId: 'u-pm1',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [
    {
      id: 'm1',
      category: 'Gạch – Đá',
      code: 'G-01',
      colorCode: 'W01',
      nameAndSpec: 'Gạch ốp lát 600x600 mờ',
      manufacturerAndDrawingCode: 'Vietceramics / ID-01',
      areaAndLocation: 'Sảnh tầng 1',
      drawingRefAndNotes: '',
      productionDays: 7,
      orderDate: '2026-10-05',
      requiredOnSiteDate: '2026-10-12',
      status: 'Đang sản xuất',
    },
  ],
  sampleHeader: {
    docCode: 'NK-2026-969-SMP-001',
    revision: 'Rev.01',
    issueDate: '2026-10-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'PM 1',
  },
  samples: [],
  scheduleTasks: [
    {
      id: 't1',
      wbs: '1.1',
      name: 'Thi công phần thô',
      plannedStart: '2026-10-01',
      plannedEnd: '2026-10-20',
      plannedProgress: 100,
      actualProgress: 60,
      assigneeRole: 'SITE_SUPERVISOR',
    },
  ],
  handoverAccepted: false,
  ...overrides,
});

test('Running IN_EXECUTION project with open 0/1 slots appears in Tab 1 Quest Board for Purchasing, Site Supervisor, Accountant and moves to Tab 2 on claim', () => {
  const pur1 = mkUser('u-pur1', 'PURCHASING', 'Purchasing 1');
  const pur2 = mkUser('u-pur2', 'PURCHASING', 'Purchasing 2');
  const sup1 = mkUser('u-gs1', 'SITE_SUPERVISOR', 'Giám sát 1');
  const acc1 = mkUser('u-acc1', 'ACCOUNTANT', 'Kế toán 1');
  const qs1 = mkUser('u-qs1', 'QS', 'QS 1');
  const pm1 = mkUser('u-pm1', 'PM', 'PM 1');

  const proj = mkRunningProject({
    questSlots: [
      { role: 'PM', requiredCount: 1, claimedUserIds: ['u-pm1'], openedAt: '2026-11-30T00:00:00Z' },
      { role: 'SITE_SUPERVISOR', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-30T00:00:00Z' },
      { role: 'PURCHASING', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-30T00:00:00Z' },
      { role: 'ACCOUNTANT', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-30T00:00:00Z' },
    ],
  });

  // Purchasing chưa nhận: thấy trong Tab 1 (1), KHÔNG thấy trong Tab 2 (0)
  assert.equal(canViewProject(proj, pur1), true);
  assert.equal(shouldShowProjectInQuestTab(proj, pur1), true);
  assert.equal(shouldShowProjectInActiveTab(proj, pur1), false);
  assert.equal(getOpenQuestSlotsForUser(proj, pur1).length, 1);
  assert.equal(canManagePurchaseOrders(pur1, proj), false);

  // Giám sát & Kế toán chưa nhận cũng thấy trong Tab 1
  assert.equal(shouldShowProjectInQuestTab(proj, sup1), true);
  assert.equal(shouldShowProjectInActiveTab(proj, sup1), false);
  assert.equal(shouldShowProjectInQuestTab(proj, acc1), true);

  // QS không có slot mở -> không thấy
  assert.equal(canViewProject(proj, qs1), false);
  assert.equal(shouldShowProjectInQuestTab(proj, qs1), false);

  // PM đã nhận vị trí PM -> thấy ở Tab 2, không còn ở Tab 1
  assert.equal(shouldShowProjectInQuestTab(proj, pm1), false);
  assert.equal(shouldShowProjectInActiveTab(proj, pm1), true);

  // Sau khi Purchasing 1 bấm "Nhận nhiệm vụ ngay"
  const afterPurClaim: Project = {
    ...proj,
    teamMemberIds: [...proj.teamMemberIds, pur1.id],
    questSlots: proj.questSlots.map((s) =>
      s.role === 'PURCHASING' ? { ...s, claimedUserIds: [pur1.id] } : s
    ),
  };

  assert.equal(shouldShowProjectInQuestTab(afterPurClaim, pur1), false);
  assert.equal(shouldShowProjectInActiveTab(afterPurClaim, pur1), true);
  assert.equal(canManagePurchaseOrders(pur1, afterPurClaim), true);

  // Purchasing 2 không còn thấy dự án trong Tab 1 vì vị trí Purchasing đã đủ 1/1
  assert.equal(shouldShowProjectInQuestTab(afterPurClaim, pur2), false);
  assert.equal(shouldShowProjectInActiveTab(afterPurClaim, pur2), false);

  // Dự án đã hoàn thành không bao giờ hiện ở Tab 1 Quest Board
  const completedProj: Project = {
    ...proj,
    stage: 'COMPLETED',
    handoverAccepted: true,
  };
  assert.equal(shouldShowProjectInQuestTab(completedProj, pur1), false);
  assert.equal(shouldShowProjectInQuestTab(completedProj, sup1), false);
});

test('normalizeLegacyProject safely migrates existing running project (e.g. NK-2026-969) without losing any data and unlocks missing core 0/1 slots', () => {
  const pm1 = mkUser('u-pm1', 'PM', 'PM 1');
  const pur1 = mkUser('u-pur1', 'PURCHASING', 'Purchasing 1');
  const sup1 = mkUser('u-gs1', 'SITE_SUPERVISOR', 'Giám sát 1');
  const acc1 = mkUser('u-acc1', 'ACCOUNTANT', 'Kế toán 1');

  const legacyRaw = mkRunningProject({
    questSlots: [],
    contractors: undefined,
    kt02Entries: undefined,
    purchaseOrders: undefined,
    clientPaymentTerms: undefined,
    clientPaymentTracking: undefined,
  });

  const migrated = normalizeLegacyProject(legacyRaw, [pm1, pur1, sup1, acc1]);

  // Bảo toàn dữ liệu cũ 100%
  assert.equal(migrated.code, 'NK-2026-969');
  assert.equal(migrated.contractValue, 1_500_000_000);
  assert.equal(migrated.leadPmId, 'u-pm1');
  assert.equal(migrated.materials.length, 1);
  assert.equal(migrated.scheduleTasks.length, 1);

  // Khởi tạo an toàn các phân hệ mới
  assert.deepEqual(migrated.purchaseOrders, []);
  assert.deepEqual(migrated.kt02Entries, []);
  assert.deepEqual(migrated.contractors, []);
  assert.equal(migrated.clientPaymentTerms?.advance1Percent, 30);
  assert.equal(migrated.clientPaymentTracking?.stages.ADVANCE_1.received, false);

  // Vị trí PM đã tự động đồng bộ 1/1; các vị trí thiếu (Giám sát, Purchasing, Kế toán) mở 0/1
  const pmSlot = migrated.questSlots.find((s) => s.role === 'PM');
  const purSlot = migrated.questSlots.find((s) => s.role === 'PURCHASING');
  const supSlot = migrated.questSlots.find((s) => s.role === 'SITE_SUPERVISOR');
  const accSlot = migrated.questSlots.find((s) => s.role === 'ACCOUNTANT');

  assert.deepEqual(pmSlot?.claimedUserIds, ['u-pm1']);
  assert.equal(purSlot?.claimedUserIds.length, 0);
  assert.equal(supSlot?.claimedUserIds.length, 0);
  assert.equal(accSlot?.claimedUserIds.length, 0);

  // Purchasing, Giám sát, Kế toán thấy ngay dự án trong Tab 1 Quest Board
  assert.equal(shouldShowProjectInQuestTab(migrated, pur1), true);
  assert.equal(shouldShowProjectInQuestTab(migrated, sup1), true);
  assert.equal(shouldShowProjectInQuestTab(migrated, acc1), true);
  assert.equal(shouldShowProjectInQuestTab(migrated, pm1), false);
});

test('Super Admin and assigned Project Director can assign staff immediately (bypassing 24h) on running or open projects', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN', 'Tổng Giám đốc');
  const gd1 = mkUser('u-gd1', 'PROJECT_DIRECTOR', 'GĐDA 1');
  const gdOther = mkUser('u-gd2', 'PROJECT_DIRECTOR', 'GĐDA 2');
  const pm1 = mkUser('u-pm1', 'PM', 'PM 1');
  const pur1 = mkUser('u-pur1', 'PURCHASING', 'Purchasing 1');

  const nowMs = Date.parse('2026-12-01T10:00:00.000Z');
  const freshSlotOpenedAt = '2026-12-01T09:00:00.000Z'; // chỉ mới mở 1 giờ (< 24h)

  const proj = mkRunningProject({
    directorId: 'u-gd1',
    createdById: 'u-sa',
    questSlots: [
      {
        role: 'PURCHASING',
        requiredCount: 1,
        claimedUserIds: [],
        invitedUserIds: ['u-pur2'],
        openedAt: freshSlotOpenedAt,
      },
    ],
  });

  const purSlot = proj.questSlots[0];
  assert.equal(canDirectAssignQuestAfter24h(sa, proj, purSlot, nowMs), true);
  assert.equal(canDirectAssignQuestAfter24h(gd1, proj, purSlot, nowMs), true);
  assert.equal(canDirectAssignQuestAfter24h(gdOther, proj, purSlot, nowMs), false);
  assert.equal(canDirectAssignQuestAfter24h(pm1, proj, purSlot, nowMs), false);

  const assigned = applyDirectAssignQuestUser(
    proj,
    gd1,
    'PURCHASING',
    pur1.id,
    nowMs
  );
  assert.equal(assigned.ok, true);
  assert.ok(assigned.project?.teamMemberIds.includes(pur1.id));
  assert.equal(shouldShowProjectInActiveTab(assigned.project!, pur1), true);
  assert.equal(shouldShowProjectInQuestTab(assigned.project!, pur1), false);
});

test('isQuestClosed removes project from Tab 1 Quest Board, clears unfilled slots/alerts, and preserves legacy data', () => {
  const pur1 = mkUser('u-pur1', 'PURCHASING', 'Purchasing 1');
  const sup1 = mkUser('u-gs1', 'SITE_SUPERVISOR', 'Giám sát 1');
  const pm1 = mkUser('u-pm1', 'PM', 'PM 1');

  const closedProj = mkRunningProject({
    isQuestClosed: true,
    questClosedAt: '2026-12-06T12:00:00Z',
    questClosedBy: 'Tổng Giám đốc',
    questSlots: [
      { role: 'PM', requiredCount: 1, claimedUserIds: ['u-pm1'], openedAt: '2026-11-30T00:00:00Z' },
      { role: 'PURCHASING', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-30T00:00:00Z' },
      { role: 'SITE_SUPERVISOR', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-30T00:00:00Z' },
    ],
  });

  // Đóng nhận việc -> không còn hiện trên Tab 1 Quest Board & không mở slot trống
  assert.equal(shouldShowProjectInQuestTab(closedProj, pur1), false);
  assert.equal(shouldShowProjectInQuestTab(closedProj, sup1), false);
  assert.equal(getOpenQuestSlotsForUser(closedProj, pur1).length, 0);
  // PM vẫn thấy ở Tab 2 Đang thực hiện
  assert.equal(shouldShowProjectInActiveTab(closedProj, pm1), true);

  // normalizeLegacyProject giữ nguyên cờ isQuestClosed và toàn bộ dữ liệu cũ
  const normalized = normalizeLegacyProject(closedProj, [pm1, pur1, sup1]);
  assert.equal(normalized.isQuestClosed, true);
  assert.equal(normalized.allowAccountantPoDelegation, false);
  assert.equal(normalized.materials.length, 1);
  assert.equal(shouldShowProjectInQuestTab(normalized, pur1), false);
});

test('Auto-bypass 48h GĐDA wait when no ACTIVE PROJECT_DIRECTOR exists', () => {
  const admin = mkUser('u-sa', 'SUPER_ADMIN', 'Giám đốc');
  const pm1 = mkUser('u-pm1', 'PM', 'PM 1');
  const inactiveGdda: UserAccount = {
    ...mkUser('u-gd-off', 'PROJECT_DIRECTOR', 'GĐDA đã khóa'),
    status: 'PENDING_APPROVAL',
  };
  const activeGdda = mkUser('u-gd-on', 'PROJECT_DIRECTOR', 'GĐDA active');

  assert.equal(hasActiveProjectDirector([admin, pm1, inactiveGdda]), false);
  assert.equal(hasActiveProjectDirector([admin, pm1, activeGdda]), true);

  const waitingProj = mkRunningProject({
    id: 'p-777',
    code: 'NK-2026-777',
    name: 'DG - DEMOLISHION BOWLING',
    contractValue: 1_800_000_000,
    stage: 'WAITING_DIRECTOR_CLAIM',
    directorId: null,
    directorClaimDeadline: '2026-12-09T00:00:00.000Z',
    isDirectPM: false,
    isQuestClosed: false,
  });

  // Không có GĐDA ACTIVE -> tự động chuyển Giao thẳng PM & sang Tab 2 Đang thực hiện
  const autoNormalized = normalizeLegacyProject(waitingProj, [admin, pm1, inactiveGdda]);
  assert.equal(autoNormalized.isDirectPM, true);
  assert.equal(autoNormalized.directorId, null);
  assert.equal(autoNormalized.directorClaimDeadline, undefined);
  assert.equal(autoNormalized.stage, 'IN_EXECUTION');
  assert.equal(autoNormalized.isQuestClosed, true);
  assert.equal(shouldShowProjectInQuestTab(autoNormalized, admin), false);
  assert.equal(shouldShowProjectInActiveTab(autoNormalized, admin), true);

  // Có GĐDA ACTIVE & chưa có hoạt động thực tế -> giữ nguyên chờ GĐDA
  const keptWaiting = normalizeLegacyProject(waitingProj, [admin, pm1, activeGdda]);
  assert.equal(keptWaiting.stage, 'WAITING_DIRECTOR_CLAIM');
  assert.equal(keptWaiting.isDirectPM, false);

  // Nút "Giao thẳng PM (Bỏ qua GĐDA)" tắt đếm ngược và chuyển sang Đang thực hiện
  const manuallyBypassed = applyBypassGddaToDirectPm(
    keptWaiting,
    admin.name,
    '2026-12-07T10:00:00.000Z'
  );
  assert.equal(manuallyBypassed.isDirectPM, true);
  assert.equal(manuallyBypassed.directorId, null);
  assert.equal(manuallyBypassed.directorClaimDeadline, undefined);
  assert.equal(manuallyBypassed.stage, 'IN_EXECUTION');
  assert.equal(manuallyBypassed.isQuestClosed, true);
});

test('Auto-closes Quest Board and routes to Tab 2 when project has real execution activity', () => {
  const admin = mkUser('u-sa', 'SUPER_ADMIN', 'Giám đốc');
  const activeGdda = mkUser('u-gd-on', 'PROJECT_DIRECTOR', 'GĐDA active');

  const emptyWaiting = mkRunningProject({
    stage: 'WAITING_DIRECTOR_CLAIM',
    directorId: null,
    isQuestClosed: false,
    expenses: [],
    kt02Entries: [],
    purchaseOrders: [],
    dailyReports: [],
  });
  assert.equal(hasProjectExecutionActivity(emptyWaiting), false);

  // Soft-deleted expense does NOT count as execution activity
  const withDeletedExpense = mkRunningProject({
    ...emptyWaiting,
    expenses: [
      {
        id: 'e-del',
        category: 'Chi phí quản lý',
        description: 'Đã xóa',
        preTaxAmount: 1_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: '',
        date: '2026-12-01',
        deletedAt: '2026-12-02T00:00:00.000Z',
      },
    ],
  });
  assert.equal(hasProjectExecutionActivity(withDeletedExpense), false);

  // Active client payment immediately hides from Tab 1 and shows in Tab 2
  const withClientPayment = mkRunningProject({
    ...emptyWaiting,
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: {
          stage: 'ADVANCE_1',
          received: true,
          actualAmount: 500_000_000,
          receivedDate: '2026-12-05',
        },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
      },
      revocationHistory: [],
    },
  });
  assert.equal(hasProjectExecutionActivity(withClientPayment), true);
  assert.equal(shouldShowProjectInQuestTab(withClientPayment, admin), false);
  assert.equal(shouldShowProjectInActiveTab(withClientPayment, admin), true);

  // normalizeLegacyProject promotes it to IN_EXECUTION + isQuestClosed = true even if active GĐDA exists
  const normalized = normalizeLegacyProject(withClientPayment, [admin, activeGdda]);
  assert.equal(normalized.stage, 'IN_EXECUTION');
  assert.equal(normalized.isQuestClosed, true);
  assert.equal(normalized.isDirectPM, true);
});


