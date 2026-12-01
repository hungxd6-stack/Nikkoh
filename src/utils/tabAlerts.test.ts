import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AcceptanceRecord,
  AppNotification,
  Project,
  UserAccount,
} from '../types/nikkoh';
import {
  evaluateExpensesTabAlerts,
  evaluateHandoverTabAlerts,
  evaluateMaterialsTabAlerts,
  evaluateOverviewTabAlerts,
  evaluateScheduleTabAlerts,
  filterNotificationsForUser,
  getUnclaimedQuestSlotSummary,
  isNotificationForUser,
  resolveNotificationRecipientEmails,
} from './tabAlerts';

const mockUsers: UserAccount[] = [
  {
    id: 'u-sa',
    name: 'Nguyễn Tổng GĐ',
    email: 'Admin@Nikkoh.vn',
    passwordHash: 'hash',
    phone: '0901000001',
    role: 'SUPER_ADMIN',
    position: 'Giám đốc Công ty',
    specialty: 'Điều hành',
    salary: 60_000_000,
    personalTaxRate: 10,
    status: 'ACTIVE',
    createdBy: 'system',
    createdAt: '2026-01-01',
    onTimeRate: 98,
    qaScore: 98,
    completedCount: 12,
  },
  {
    id: 'u-pm-1',
    name: 'Trần PM 1',
    email: 'pm1@nikkoh.vn',
    passwordHash: 'hash',
    phone: '0901000002',
    role: 'PM',
    position: 'Quản lý dự án',
    specialty: 'Nội thất',
    salary: 28_000_000,
    personalTaxRate: 10,
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    onTimeRate: 92,
    qaScore: 90,
    completedCount: 5,
  },
  {
    id: 'u-pm-2',
    name: 'Lê PM 2',
    email: 'pm2@nikkoh.vn',
    passwordHash: 'hash',
    phone: '0901000003',
    role: 'PM',
    position: 'Quản lý dự án',
    specialty: 'MEP',
    salary: 26_000_000,
    personalTaxRate: 10,
    status: 'ARCHIVED',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    onTimeRate: 80,
    qaScore: 82,
    completedCount: 3,
  },
  {
    id: 'u-kt',
    name: 'Phạm Kế toán',
    email: 'kt@nikkoh.vn',
    passwordHash: 'hash',
    phone: '0901000004',
    role: 'ACCOUNTANT',
    position: 'Kế toán trưởng',
    specialty: 'Tài chính',
    salary: 25_000_000,
    personalTaxRate: 10,
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    onTimeRate: 96,
    qaScore: 95,
    completedCount: 8,
  },
];

const baseProject: Project = {
  id: 'p-tab-test',
  code: 'NK-TAB-01',
  name: 'Văn phòng Nikkoh Test',
  client: 'Công ty ABC',
  location: 'Quận 1, TP.HCM',
  startDate: '2026-10-01',
  endDate: '2026-12-30',
  contractValue: 2_000_000_000,
  estimatedSubcontractorCost: 800_000_000,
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
  directorId: 'u-gd',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-pm-1'],
  leadPmId: 'u-pm-1',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'SMP-01',
    revision: 'Rev.01',
    issueDate: '2026-10-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'PM',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
};

test('evaluateOverviewTabAlerts flags >24h unclaimed quest slots, contractors awaiting Accountant, and ignores within-24h slots', () => {
  const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
  const proj: Project = {
    ...baseProject,
    stage: 'OPEN_QUEST_BOARD',
    questSlots: [
      {
        role: 'PM',
        requiredCount: 1,
        invitedUserIds: ['u-pm-1'],
        claimedUserIds: [],
        openedAt: '2026-11-28T10:00:00.000Z', // > 24h
      },
      {
        role: 'QS',
        requiredCount: 1,
        invitedUserIds: ['u-qs-1'],
        claimedUserIds: [],
        openedAt: '2026-11-30T06:00:00.000Z', // 6h < 24h
      },
    ],
    contractors: [
      {
        id: 'ctr-1',
        name: 'Thầu MEP Phương Nam',
        trade: 'Hệ thống điện lạnh',
        quotedAmount: 250_000_000,
        note: 'Chờ lập HĐ',
        status: 'Đã chuyển Kế toán',
      },
      {
        id: 'ctr-2',
        name: 'Thầu Sơn Việt',
        trade: 'Sơn bả',
        quotedAmount: 80_000_000,
        note: 'Dự kiến',
        status: 'Dự kiến',
      },
    ],
  };

  const alerts = evaluateOverviewTabAlerts(proj, nowMs, '2026-11-30');
  assert.equal(alerts.overdueQuestSlots.length, 1);
  assert.equal(alerts.overdueQuestSlots[0].role, 'PM');
  assert.equal(alerts.overdueQuestSlots[0].missingCount, 1);
  assert.deepEqual(alerts.overdueQuestSlots[0].unclaimedUserIds, ['u-pm-1']);
  assert.equal(alerts.contractorsAwaitingAccountant.length, 1);
  assert.equal(alerts.contractorsAwaitingAccountant[0].id, 'ctr-1');
  assert.equal(alerts.hasAnyAlert, true);

  const slotSummary = getUnclaimedQuestSlotSummary(proj.questSlots[0], nowMs);
  assert.equal(slotSummary.isExpired24h, true);
  assert.equal(slotSummary.missingCount, 1);
});

test('evaluateExpensesTabAlerts detects pending expenses, 67% milestone, and >=100% total budget fallback target', () => {
  const proj: Project = {
    ...baseProject,
    contractValue: 1_000_000_000,
    expectedProfitMargin: 20, // PROFIT_TARGET expected cost budget = 800,000,000
    budgetMode: 'PROFIT_TARGET',
    expenses: [
      {
        id: 'exp-big',
        category: 'Thầu phụ thi công',
        description: 'Thanh toán giai đoạn 1',
        preTaxAmount: 600_000_000,
        vatPercent: 10, // 660M (< estimatedSubcontractorCost 800M, so no single category triggers individually)
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'hd.pdf',
        date: '2026-11-10',
        approvalStatus: 'Đã duyệt',
      },
      {
        id: 'exp-mid',
        category: 'Vật tư hoàn thiện',
        description: 'Gỗ An Cường',
        preTaxAmount: 200_000_000, // + 200M = 860M > 800M (>100% total budget!)
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Mua hàng',
        enteredByRole: 'PURCHASING',
        attachmentName: 'po.pdf',
        date: '2026-11-12',
        approvalStatus: 'Đã duyệt',
      },
      {
        id: 'exp-pending',
        category: 'Chi phí quản lý',
        description: 'Chi phí đi lại công trường',
        preTaxAmount: 15_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'PM',
        enteredByRole: 'PM',
        attachmentName: 'bill.pdf',
        date: '2026-11-15',
        approvalStatus: 'Chờ duyệt',
      },
    ],
  };

  const alerts = evaluateExpensesTabAlerts(proj);
  assert.equal(alerts.budgetAlerts.shouldTriggerAdvanceRequest, true);
  assert.equal(alerts.budgetAlerts.isOverTotalBudget, true);
  assert.equal(alerts.pendingExpenses.length, 1);
  assert.equal(alerts.firstPendingExpenseId, 'exp-pending');
  assert.equal(alerts.firstOverBudgetExpenseId, 'exp-big');
  assert.equal(alerts.hasAnyAlert, true);
});

test('evaluateMaterialsTabAlerts identifies late/at-risk materials and sorts danger samples ahead of warnings', () => {
  const proj: Project = {
    ...baseProject,
    materials: [
      {
        id: 'mat-ok',
        category: 'Thiết bị/Phụ kiện',
        code: 'TB-01',
        colorCode: 'WHT',
        nameAndSpec: 'Đèn LED âm trần Philips',
        manufacturerAndDrawingCode: 'Philips / EL-01',
        areaAndLocation: 'Trần tầng 1',
        drawingRefAndNotes: 'Theo bản vẽ',
        productionDays: 5,
        orderDate: '2026-11-01',
        requiredOnSiteDate: '2026-12-10',
        status: 'Đang vận chuyển',
      },
      {
        id: 'mat-late',
        category: 'Gạch – Đá',
        code: 'DA-01',
        colorCode: 'MRB-01',
        nameAndSpec: 'Đá Marble trắng ốp sảnh',
        manufacturerAndDrawingCode: 'Vicostone / ID-04',
        areaAndLocation: 'Sảnh lễ tân',
        drawingRefAndNotes: 'Cần gấp',
        productionDays: 10, // order 2026-11-25 + 10 = 2026-12-05 > required 2026-12-03
        orderDate: '2026-11-25',
        requiredOnSiteDate: '2026-12-03',
        status: 'Đang sản xuất',
      },
    ],
    samples: [
      {
        id: 'smp-warn',
        sampleCode: 'SMP-02',
        revision: 'R01',
        materialAndSpec: 'Đá Marble trắng 20mm',
        locationAndDrawingRef: 'Sảnh / ID-04',
        submittedDate: '',
        responseDueDate: '2026-12-03', // 3 days left from 2026-11-30 -> warning
        status: 'Chưa trình',
        clientFeedback: '',
        approverName: '',
        approvedDate: '',
      },
      {
        id: 'smp-danger',
        sampleCode: 'SMP-01',
        revision: 'R01',
        materialAndSpec: 'Gỗ Veneer Óc chó 18mm',
        locationAndDrawingRef: 'Phòng họp / ID-02',
        submittedDate: '',
        responseDueDate: '2026-11-28', // overdue vs 2026-11-30 -> danger
        status: 'Chưa trình',
        clientFeedback: '',
        approverName: '',
        approvedDate: '',
      },
    ],
  };

  const alerts = evaluateMaterialsTabAlerts(proj, '2026-11-30');
  assert.equal(alerts.lateMaterials.length, 1);
  assert.equal(alerts.lateMaterials[0].material.id, 'mat-late');
  assert.equal(alerts.alertSamples.length, 2);
  assert.equal(alerts.alertSamples[0].sample.id, 'smp-danger');
  assert.equal(alerts.alertSamples[0].evaluation.alertLevel, 'danger');
  assert.equal(alerts.alertSamples[1].sample.id, 'smp-warn');
  assert.equal(alerts.alertSamples[1].evaluation.alertLevel, 'warning');
  assert.equal(alerts.hasAnyAlert, true);
});

test('evaluateScheduleTabAlerts returns delayed tasks sorted by worst lagPercent first', () => {
  const proj: Project = {
    ...baseProject,
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Phá dỡ',
        assigneeRole: 'SITE_SUPERVISOR',
        plannedStart: '2026-10-01',
        plannedEnd: '2026-10-10',
        plannedProgress: 100,
        actualProgress: 100,
      },
      {
        id: 't2',
        wbs: '1.2',
        name: 'Thi công MEP',
        assigneeRole: 'PM',
        plannedStart: '2026-10-11',
        plannedEnd: '2026-10-25',
        plannedProgress: 80,
        actualProgress: 65, // lag 15
      },
      {
        id: 't3',
        wbs: '1.3',
        name: 'Lắp đặt đồ gỗ',
        assigneeRole: 'PM',
        plannedStart: '2026-10-26',
        plannedEnd: '2026-11-15',
        plannedProgress: 70,
        actualProgress: 40, // lag 30
      },
    ],
  };

  const alerts = evaluateScheduleTabAlerts(proj);
  assert.equal(alerts.hasAnyAlert, true);
  assert.equal(alerts.delayedTasks.length, 2);
  assert.equal(alerts.delayedTasks[0].task.id, 't3');
  assert.equal(alerts.delayedTasks[0].lagPercent, 30);
  assert.equal(alerts.delayedTasks[1].task.id, 't2');
  assert.equal(alerts.delayedTasks[1].lagPercent, 15);
});

test('evaluateHandoverTabAlerts detects repair acceptance records and approaching vs overdue settlement deadline', () => {
  const completedProj: Project = {
    ...baseProject,
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-11-01', // +30 days = 2026-12-01
    settlementDueDays: 30,
  };
  const records: AcceptanceRecord[] = [
    {
      id: 'nt-1',
      projectId: completedProj.id,
      type: 'NGHIEM_THU_HANG_MUC',
      title: 'Nghiệm thu trần thạch cao',
      category: 'Trần vách',
      status: 'Yêu cầu sửa chữa',
      checklist: [{ id: 'c1', label: 'Độ phẳng trần', passed: false }],
      photoUrls: [],
      createdById: 'u-pm-1',
      createdByName: 'Trần PM 1',
      date: '2026-11-25',
      note: 'Cần bả lại mối nối',
      fixDeadline: '2026-11-29',
    },
    {
      id: 'nt-2',
      projectId: completedProj.id,
      type: 'NGHIEM_THU_HANG_MUC',
      title: 'Nghiệm thu sàn',
      category: 'Hoàn thiện',
      status: 'Đạt',
      checklist: [{ id: 'c2', label: 'Độ phẳng sàn', passed: true }],
      photoUrls: [],
      createdById: 'u-pm-1',
      createdByName: 'Trần PM 1',
      date: '2026-11-26',
      note: '',
    },
  ];

  // 2026-11-28 -> 3 days before 2026-12-01 -> warning
  const approaching = evaluateHandoverTabAlerts(completedProj, records, mockUsers, '2026-11-28');
  assert.equal(approaching.fixRequiredRecords.length, 1);
  assert.equal(approaching.fixRequiredRecords[0].id, 'nt-1');
  assert.equal(approaching.settlementAlert?.level, 'warning');
  assert.equal(approaching.settlementAlert?.daysRemaining, 3);

  // 2026-12-05 -> 4 days overdue -> danger
  const overdue = evaluateHandoverTabAlerts(completedProj, records, mockUsers, '2026-12-05');
  assert.equal(overdue.settlementAlert?.level, 'danger');
  assert.equal(overdue.settlementAlert?.delayDays, 4);

  // Already settled -> null settlementAlert
  const settledProj: Project = {
    ...completedProj,
    settlementCompletedDate: '2026-11-29',
  };
  const settled = evaluateHandoverTabAlerts(settledProj, records, mockUsers, '2026-12-05');
  assert.equal(settled.settlementAlert, null);
  assert.equal(settled.hasAnyAlert, true); // still has fixRequiredRecords
});

test('notification recipient & email resolution prioritizes targetUserIds and excludes archived users', () => {
  const roleBased: AppNotification = {
    id: 'n-role',
    title: 'Giao việc PM',
    message: 'Test',
    type: 'info',
    targetRoles: ['PM', 'SUPER_ADMIN'],
    createdAt: '2026-11-30T10:00:00.000Z',
    read: false,
  };
  assert.deepEqual(resolveNotificationRecipientEmails(roleBased, mockUsers), [
    'admin@nikkoh.vn',
    'pm1@nikkoh.vn',
  ]);

  const userSpecific: AppNotification = {
    id: 'n-user',
    title: 'Thông báo riêng Kế toán',
    message: 'Test',
    type: 'info',
    targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT'],
    targetUserIds: ['u-kt'],
    createdAt: '2026-11-30T10:00:00.000Z',
    read: false,
  };
  assert.deepEqual(resolveNotificationRecipientEmails(userSpecific, mockUsers), ['kt@nikkoh.vn']);
  assert.equal(isNotificationForUser(userSpecific, mockUsers[0]), false);
  assert.equal(isNotificationForUser(userSpecific, mockUsers[3]), true);

  const ktList = filterNotificationsForUser([roleBased, userSpecific], mockUsers[3]);
  assert.deepEqual(
    ktList.map((n) => n.id),
    ['n-user']
  );
});
