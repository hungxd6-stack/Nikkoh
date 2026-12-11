import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyChiPhiRealtimeDelta,
  buildExpenseSyncNotification,
  ChiPhiRecordRow,
  getExpenseNotificationRecipients,
} from './expenseSync';
import { calculateBonusDistribution, evaluateBudgetAlerts } from './calculations';
import { Project, UserAccount } from '../types/nikkoh';

const mkUser = (id: string, name: string, role: UserAccount['role']): UserAccount => ({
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
  completedCount: 3,
  specialty: 'Thi công',
});

const users: UserAccount[] = [
  mkUser('u-sa', 'Nguyễn Duy Hưng', 'SUPER_ADMIN'),
  mkUser('u-gd1', 'Trần Minh Khôi', 'PROJECT_DIRECTOR'),
  mkUser('u-gd2', 'Phạm Quốc Bảo', 'PROJECT_DIRECTOR'),
  mkUser('u-pm1', 'Lê Hoàng Nam', 'PM'),
  mkUser('u-pm2', 'Vũ Đức Thịnh', 'PM'),
  mkUser('u-acc1', 'Nguyễn Thu Hà', 'ACCOUNTANT'),
  mkUser('u-gs1', 'Đặng Tuấn Kiệt', 'SITE_SUPERVISOR'),
];

const baseProject: Project = {
  id: 'p-sync-1',
  code: 'NK-2026-888',
  name: 'Văn phòng Nikkoh Tower',
  client: 'Tập đoàn Nikkoh',
  location: 'Hà Nội',
  startDate: '2026-10-01',
  endDate: '2026-12-30',
  contractValue: 2_000_000_000,
  estimatedSubcontractorCost: 600_000_000,
  suppliers: ['An Cường'],
  estimatedMaterialCost: 400_000_000,
  managementCost: 100_000_000,
  diplomaticCost: 50_000_000,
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
  teamMemberIds: ['u-pm1', 'u-gs1'],
  leadPmId: 'u-pm1',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'D1',
    revision: 'Rev.01',
    issueDate: '2026-10-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'Hưng',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
};

test('applyChiPhiRealtimeDelta handles INSERT (idempotent), UPDATE, DELETE and triggers instant budget/bonus recalculation', () => {
  const newExpenseRow: ChiPhiRecordRow = {
    id: 'exp-rt-1',
    du_an_id: 'p-sync-1',
    loai_ban_ghi: 'CHI_PHI',
    hang_muc: 'Thầu phụ thi công',
    dien_giai: 'Thanh toán đợt 1 vách kính',
    so_tien_truoc_thue: 800_000_000,
    thue_vat: 10,
    thue_tncn: 0,
    trang_thai_duyet: 'Đã duyệt',
    nguoi_nhap: 'Lê Hoàng Nam',
    vai_tro_nguoi_nhap: 'PM',
    chung_tu_ten: 'HD_01.pdf',
    chung_tu_url: null,
    ngay_chi: '2026-11-20',
    la_phat_sinh: false,
    ghi_chu: '',
  };

  // INSERT
  const inserted = applyChiPhiRealtimeDelta([baseProject], 'INSERT', newExpenseRow, null);
  assert.equal(inserted.wasInserted, true);
  assert.equal(inserted.projects[0].expenses.length, 1);
  assert.equal(inserted.projects[0].expenses[0].preTaxAmount, 800_000_000);

  // Idempotent duplicate INSERT guard
  const duplicateInsert = applyChiPhiRealtimeDelta(inserted.projects, 'INSERT', newExpenseRow, null);
  assert.equal(duplicateInsert.wasInserted, false);
  assert.equal(duplicateInsert.projects[0].expenses.length, 1);

  // Instant recalculation: 800M + 10% VAT = 880M out of 1.15B budget -> 76.5% (>= 67% advance warning)
  const alerts1 = evaluateBudgetAlerts(inserted.projects[0]);
  assert.equal(alerts1.actualTotal, 880_000_000);
  assert.equal(alerts1.shouldTriggerAdvanceRequest, true);
  assert.equal(alerts1.overBudgetCategories.includes('Thầu phụ thi công'), true);

  // UPDATE tax & amount -> recalculates bonus cashflow immediately
  const updatedRow: ChiPhiRecordRow = {
    ...newExpenseRow,
    so_tien_truoc_thue: 1_100_000_000,
    thue_vat: 10,
  };
  const updated = applyChiPhiRealtimeDelta(inserted.projects, 'UPDATE', updatedRow, null);
  const alerts2 = evaluateBudgetAlerts(updated.projects[0]);
  assert.equal(alerts2.actualTotal, 1_210_000_000);
  assert.equal(alerts2.isOverTotalBudget, true);

  const bonus = calculateBonusDistribution(updated.projects[0], users);
  assert.equal(bonus.actualCost, 1_210_000_000);
  assert.equal(bonus.overBudgetAmount, 60_000_000);

  // DELETE
  const deleted = applyChiPhiRealtimeDelta(updated.projects, 'DELETE', null, {
    id: 'exp-rt-1',
    du_an_id: 'p-sync-1',
  });
  assert.equal(deleted.projects[0].expenses.length, 0);
});

test('buildExpenseSyncNotification formats exact Vietnamese message and scopes recipients to Super Admin, Accountant, assigned GĐDA, and project PM', () => {
  const recipients = getExpenseNotificationRecipients(baseProject, users);
  assert.equal(recipients.targetUserIds.includes('u-sa'), true);
  assert.equal(recipients.targetUserIds.includes('u-gd1'), true);
  assert.equal(recipients.targetUserIds.includes('u-pm1'), true);
  assert.equal(recipients.targetUserIds.includes('u-acc1'), true); // fallback company accountant
  assert.equal(recipients.targetUserIds.includes('u-gd2'), false); // unrelated GĐDA excluded
  assert.equal(recipients.targetUserIds.includes('u-pm2'), false); // unrelated PM excluded

  const notif = buildExpenseSyncNotification(
    baseProject,
    {
      id: 'exp-n-1',
      category: 'Vật tư hoàn thiện',
      description: 'Mua gỗ An Cường',
      preTaxAmount: 100_000_000,
      vatPercent: 8,
      tncnPercent: 0,
      approvalStatus: 'Chờ duyệt',
      enteredBy: 'Đặng Tuấn Kiệt',
      enteredByRole: 'SITE_SUPERVISOR',
      attachmentName: 'phieu.pdf',
      date: '2026-11-30',
    },
    users
  );

  assert.equal(
    notif.message,
    'Đặng Tuấn Kiệt vừa cập nhật khoản chi phí Vật tư hoàn thiện (108.000.000 ₫) tại dự án Văn phòng Nikkoh Tower'
  );
  assert.equal(notif.projectId, 'p-sync-1');
  assert.equal(notif.read, false);
});
