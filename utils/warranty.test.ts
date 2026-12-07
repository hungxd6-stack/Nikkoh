import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  addMonthsToDateStr,
  applyCompleteWarrantyIncident,
  applyConfirmWarrantyRecovery,
  applyCreateWarrantyIncident,
  applyToggleAllowPmManageWarranty,
  calculateWarrantyRetentionAmount,
  canCompleteWarrantyIncident,
  canConfirmWarrantyRecovery,
  canDelegateWarrantyToPm,
  canManageProjectWarranty,
  evaluateProjectWarranty,
} from './warranty';
import { getTotalExpensesAfterTax } from './calculations';
import { canViewProject } from './permissions';

function makeUser(overrides: Partial<UserAccount>): UserAccount {
  return {
    id: 'u-1',
    name: 'Test User',
    email: 'test@nikkoh.vn',
    phone: '0900000001',
    passwordHash: 'hash',
    isFirstLogin: false,
    role: 'PM',
    status: 'ACTIVE',
    salary: 20_000_000,
    personalTaxRate: 10,
    specialty: '',
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 1,
    createdBy: 'u-admin',
    createdAt: '2026-01-01',
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-war-1',
    code: 'NK-2026-999',
    name: 'Nội thất Văn phòng Horizon',
    client: 'Horizon Corp',
    location: 'TP.HCM',
    startDate: '2026-01-01',
    endDate: '2026-03-01',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 900_000_000,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    warrantyDurationMonths: 12,
    warrantyRetentionPercent: 5,
    allowPmManageWarranty: false,
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-gdda',
    createdByRole: 'PROJECT_DIRECTOR',
    stage: 'IN_EXECUTION',
    directorId: 'u-gdda',
    rejectedDirectorIds: [],
    teamMemberIds: ['u-gdda', 'u-pm', 'u-sup', 'u-acc'],
    leadPmId: 'u-pm',
    questSlots: [],
    expenses: [],
    kt02Entries: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'DOC-1',
      revision: 'Rev.01',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'TKCS',
      contactPerson: 'Admin',
    },
    samples: [],
    scheduleTasks: [],
    warrantyIncidents: [],
    handoverAccepted: false,
    ...overrides,
  };
}

describe('Warranty dates & retention calculation', () => {
  it('adds months with proper month-end clamping including leap years', () => {
    assert.equal(addMonthsToDateStr('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonthsToDateStr('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonthsToDateStr('2026-03-15', 12), '2027-03-15');
    assert.equal(addMonthsToDateStr('2026-06-30', 6), '2026-12-30');
  });

  it('computes retention fund accurately including decimal percentages', () => {
    assert.equal(calculateWarrantyRetentionAmount(2_000_000_000, 5), 100_000_000);
    assert.equal(calculateWarrantyRetentionAmount(1_500_000_000, 7.5), 112_500_000);
    assert.equal(calculateWarrantyRetentionAmount(1_000_000_000, undefined), 50_000_000);
  });
});

describe('Warranty lifecycle & 15-day pre-expiry alert', () => {
  it('stays NOT_STARTED prior to handover acceptance', () => {
    const proj = makeProject({ handoverAccepted: false, completedDate: undefined });
    const evalRes = evaluateProjectWarranty(proj, '2026-06-01');
    assert.equal(evalRes.isActivated, false);
    assert.equal(evalRes.status, 'NOT_STARTED');
    assert.equal(evalRes.retentionAmount, 100_000_000);
    assert.equal(evalRes.shouldShowExpiryAlert, false);
  });

  it('activates on handover, counts down, and triggers 15-day alert with exact wording', () => {
    const proj = makeProject({
      handoverAccepted: true,
      stage: 'COMPLETED',
      completedDate: '2025-05-10',
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
    });

    // > 15 days left -> ACTIVE
    const activeEval = evaluateProjectWarranty(proj, '2026-04-01');
    assert.equal(activeEval.startDate, '2025-05-10');
    assert.equal(activeEval.endDate, '2026-05-10');
    assert.equal(activeEval.status, 'ACTIVE');
    assert.equal(activeEval.daysRemaining, 39);
    assert.equal(activeEval.shouldShowExpiryAlert, false);

    // 10 days left -> EXPIRING_SOON + triggers auto alert once
    const soonEval = evaluateProjectWarranty(proj, '2026-04-30');
    assert.equal(soonEval.status, 'EXPIRING_SOON');
    assert.equal(soonEval.daysRemaining, 10);
    assert.equal(soonEval.shouldShowExpiryAlert, true);
    assert.equal(soonEval.shouldDispatchAutoExpiryNotification, true);
    assert.ok(soonEval.expiryAlertMessage.includes('Nội thất Văn phòng Horizon'));
    assert.ok(soonEval.expiryAlertMessage.includes('còn 10 ngày nữa kết thúc thời hạn bảo hành'));
    assert.ok(soonEval.expiryAlertMessage.includes('10/05/2026'));

    // Once auto alert timestamp recorded -> banner remains visible, auto-notification will NOT double fire
    const alertedProj = { ...proj, warrantyExpiryAlertSentAt: '2026-04-30T08:00:00.000Z' };
    const afterSentEval = evaluateProjectWarranty(alertedProj, '2026-05-02');
    assert.equal(afterSentEval.shouldShowExpiryAlert, true);
    assert.equal(afterSentEval.shouldDispatchAutoExpiryNotification, false);

    // Past end date -> EXPIRED, still alerts Accountant until recovered
    const expiredEval = evaluateProjectWarranty(alertedProj, '2026-05-15');
    assert.equal(expiredEval.status, 'EXPIRED');
    assert.equal(expiredEval.daysRemaining, -5);
    assert.equal(expiredEval.shouldShowExpiryAlert, true);
  });

  it('zeroes cash retention and suppresses cash recovery alert when Bank Guarantee mode is active', () => {
    const bgProj = makeProject({
      handoverAccepted: true,
      stage: 'COMPLETED',
      completedDate: '2025-05-10',
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
        warrantyGuaranteeStartDate: '2025-05-10',
        warrantyGuaranteeEndDate: '2026-05-10',
      },
    });
    const bgEval = evaluateProjectWarranty(bgProj, '2026-05-15');
    assert.equal(bgEval.isBankGuarantee, true);
    assert.equal(bgEval.retentionPercent, 0);
    assert.equal(bgEval.retentionAmount, 0);
    assert.equal(bgEval.netRecoverableAmount, 0);
    assert.equal(bgEval.shouldShowExpiryAlert, false);
    assert.equal(bgEval.shouldDispatchAutoExpiryNotification, false);
  });
});

describe('Warranty permissions & PM delegation toggle', () => {
  const superAdmin = makeUser({ id: 'u-admin', role: 'SUPER_ADMIN', name: 'Giám đốc' });
  const gdda = makeUser({ id: 'u-gdda', role: 'PROJECT_DIRECTOR', name: 'GĐDA Minh' });
  const leadPm = makeUser({ id: 'u-pm', role: 'PM', name: 'PM Hùng' });
  const otherPm = makeUser({ id: 'u-pm-2', role: 'PM', name: 'PM Khác' });
  const supervisor = makeUser({ id: 'u-sup', role: 'SITE_SUPERVISOR', name: 'GS Tuấn' });
  const accountant = makeUser({ id: 'u-acc', role: 'ACCOUNTANT', name: 'KT Lan' });

  it('blocks Lead PM by default, enables after delegation, and blocks again after revoke', () => {
    const baseProj = makeProject({ allowPmManageWarranty: false });

    assert.equal(canDelegateWarrantyToPm(superAdmin, baseProj), true);
    assert.equal(canDelegateWarrantyToPm(gdda, baseProj), true);
    assert.equal(canDelegateWarrantyToPm(leadPm, baseProj), false);

    assert.equal(canManageProjectWarranty(superAdmin, baseProj), true);
    assert.equal(canManageProjectWarranty(gdda, baseProj), true);
    assert.equal(canManageProjectWarranty(leadPm, baseProj), false);
    assert.equal(canManageProjectWarranty(supervisor, baseProj), false);

    // Grant to PM
    const granted = applyToggleAllowPmManageWarranty(baseProj, gdda, true);
    assert.equal(granted.ok, true);
    assert.equal(granted.project?.allowPmManageWarranty, true);
    assert.equal(canManageProjectWarranty(leadPm, granted.project!), true);
    assert.equal(canManageProjectWarranty(otherPm, granted.project!), false);

    // Revoke from PM
    const revoked = applyToggleAllowPmManageWarranty(granted.project!, superAdmin, false);
    assert.equal(revoked.ok, true);
    assert.equal(canManageProjectWarranty(leadPm, revoked.project!), false);
    assert.equal(canConfirmWarrantyRecovery(accountant), true);
    assert.equal(canConfirmWarrantyRecovery(leadPm), false);
  });
});

describe('2-Step warranty incident workflow, photo enforcement, KT-02 sync & Accountant recovery', () => {
  const gdda = makeUser({ id: 'u-gdda', role: 'PROJECT_DIRECTOR', name: 'GĐDA Minh' });
  const leadPm = makeUser({ id: 'u-pm', role: 'PM', name: 'PM Hùng' });
  const supervisor = makeUser({ id: 'u-sup', role: 'SITE_SUPERVISOR', name: 'GS Tuấn' });
  const otherSup = makeUser({ id: 'u-sup-2', role: 'SITE_SUPERVISOR', name: 'GS Khác' });
  const accountant = makeUser({ id: 'u-acc', role: 'ACCOUNTANT', name: 'KT Lan' });

  it('creates ticket, requires completion photo, deducts repair cost & syncs KT-02, then Accountant closes recovery', () => {
    const proj = makeProject({
      handoverAccepted: true,
      stage: 'COMPLETED',
      completedDate: '2025-05-10',
      allowPmManageWarranty: true,
    });

    // Step 1: Delegated PM creates ticket assigned to supervisor
    const created = applyCreateWarrantyIncident(
      proj,
      leadPm,
      {
        title: 'Thấm trần thạch cao phòng họp VIP',
        description: 'Xuất hiện vết ố nước gần họng gió điều hòa.',
        severity: 'Nghiêm trọng',
        startDate: '2026-04-26',
        committedEndDate: '2026-04-29',
        assignedSupervisorId: supervisor.id,
        assignedSupervisorName: supervisor.name,
        photoUrls: ['https://storage.example/nikkoh_files/warranty/defect-1.jpg'],
      },
      '2026-04-26T09:00:00.000Z'
    );
    assert.equal(created.ok, true);
    assert.ok(created.incident);
    const incId = created.incident!.id;

    // Only assigned supervisor can complete
    assert.equal(canCompleteWarrantyIncident(supervisor, created.project!, created.incident!), true);
    assert.equal(canCompleteWarrantyIncident(otherSup, created.project!, created.incident!), false);
    assert.equal(canCompleteWarrantyIncident(leadPm, created.project!, created.incident!), false);

    // Step 2a: Missing completion photo MUST fail
    const failNoPhoto = applyCompleteWarrantyIncident(created.project!, supervisor, incId, {
      completionPhotoUrls: [],
      repairCost: 12_500_000,
      completionNote: 'Đã xử lý chống thấm & sơn bả lại.',
    });
    assert.equal(failNoPhoto.ok, false);
    assert.ok(failNoPhoto.error?.includes('ảnh báo cáo kết quả'));

    // Step 2b: Valid completion with photo + repairCost
    const completed = applyCompleteWarrantyIncident(
      created.project!,
      supervisor,
      incId,
      {
        completionPhotoUrls: ['https://storage.example/nikkoh_files/warranty/fixed-1.jpg'],
        repairCost: 12_500_000,
        completionNote: 'Thay ống ngưng, xử lý chống thấm và sơn bả trần.',
        completedDate: '2026-04-28',
      },
      '2026-04-28T16:00:00.000Z'
    );
    assert.equal(completed.ok, true);
    assert.equal(completed.incident?.status, 'Đã hoàn thành');
    assert.equal(completed.incident?.repairCost, 12_500_000);

    // Verify KT-02 sync & total project expenses updated
    const syncedEntries = completed.project!.kt02Entries ?? [];
    assert.equal(syncedEntries.length, 1);
    assert.equal(syncedEntries[0].warrantyIncidentId, incId);
    assert.equal(syncedEntries[0].preTaxAmount, 12_500_000);
    assert.equal(getTotalExpensesAfterTax(completed.project!), 12_500_000);

    // Verify warranty KPIs: 100M retention - 12.5M repair = 87.5M net recoverable
    const evalBeforeRecovery = evaluateProjectWarranty(completed.project!, '2026-05-01');
    assert.equal(evalBeforeRecovery.totalRepairCost, 12_500_000);
    assert.equal(evalBeforeRecovery.netRecoverableAmount, 87_500_000);
    assert.equal(evalBeforeRecovery.openIncidentsCount, 0);
    assert.equal(evalBeforeRecovery.completedIncidentsCount, 1);
    assert.equal(evalBeforeRecovery.shouldShowExpiryAlert, true);

    // Non-accountant cannot close recovery
    const forbiddenClose = applyConfirmWarrantyRecovery(completed.project!, gdda, {
      recoveredDate: '2026-05-11',
      recoveredAmount: 87_500_000,
    });
    assert.equal(forbiddenClose.ok, false);

    // Accountant confirms recovery -> closes alert & updates status
    const closed = applyConfirmWarrantyRecovery(
      completed.project!,
      accountant,
      {
        recoveredDate: '2026-05-11',
        recoveredAmount: 87_500_000,
        note: 'Chủ đầu tư đã chuyển khoản tiền bảo hành đợt cuối.',
      },
      '2026-05-11T10:30:00.000Z'
    );
    assert.equal(closed.ok, true);
    const evalAfterRecovery = evaluateProjectWarranty(closed.project!, '2026-05-12');
    assert.equal(evalAfterRecovery.status, 'RECOVERED');
    assert.equal(evalAfterRecovery.statusLabel, 'Đã thu hồi tiền bảo hành');
    assert.equal(evalAfterRecovery.shouldShowExpiryAlert, false);
    assert.equal(evalAfterRecovery.recovery?.recoveredAmount, 87_500_000);
  });

  it('allows an external SITE_SUPERVISOR assigned to a warranty incident to view the project', () => {
    const admin = makeUser({ id: 'u-admin', role: 'SUPER_ADMIN', name: 'Giám đốc' });
    const externalSup = makeUser({
      id: 'u-ext-sup',
      role: 'SITE_SUPERVISOR',
      name: 'GS Hỗ Trợ Bảo Hành',
    });
    const project = makeProject({
      stage: 'COMPLETED',
      handoverAccepted: true,
      completedDate: '2026-01-10',
      teamMemberIds: ['u-gdda'],
    });

    assert.equal(canViewProject(project, externalSup), false);

    const created = applyCreateWarrantyIncident(project, admin, {
      title: 'Cửa kính cường lực bị xệ bản lề',
      description: 'Cân chỉnh bản lề sàn cửa chính',
      severity: 'Nhẹ',
      startDate: '2026-06-01',
      committedEndDate: '2026-06-03',
      assignedSupervisorId: externalSup.id,
      assignedSupervisorName: externalSup.name,
      photoUrls: [],
    });
    assert.equal(created.ok, true);
    assert.equal(canViewProject(created.project!, externalSup), true);
  });
});
