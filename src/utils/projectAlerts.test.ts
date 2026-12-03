import assert from 'node:assert/strict';
import test from 'node:test';
import { AcceptanceRecord, Project } from '../types/nikkoh';
import {
  evaluateExpensesTabAlerts,
  evaluateHandoverTabAlerts,
  evaluateMaterialsTabAlerts,
  evaluateOverviewTabAlerts,
  evaluateScheduleTabAlerts,
} from './projectAlerts';

const nowMs = new Date('2026-05-15T12:00:00Z').getTime();
const overdueOpenedAt = new Date(nowMs - 26 * 3600 * 1000).toISOString();

const alertProject: Project = {
  id: 'p-alert',
  code: 'NK-ALERT',
  name: 'Dự án Cảnh báo',
  client: 'Khách hàng Test',
  location: 'HCM',
  startDate: '2026-04-01',
  endDate: '2026-05-01',
  completedDate: '2026-05-01',
  contractValue: 1_000_000_000,
  budgetMode: 'PROFIT_TARGET',
  expectedProfitMargin: 20, // projected cost = 800M
  bonusPoolRate: 12,
  estimatedMaterialCost: 0,
  estimatedSubcontractorCost: 0,
  managementCost: 0,
  diplomaticCost: 0,
  contractors: [
    {
      id: 'c-acct',
      name: 'Thầu Thạch Cao X',
      trade: 'Trần vách',
      quotedAmount: 100_000_000,
      note: '',
      status: 'Đã chuyển Kế toán',
    },
  ],
  suppliers: [],
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-admin',
  createdByRole: 'SUPER_ADMIN',
  directorId: 'u-gdda',
  leadPmId: null,
  teamMemberIds: [],
  stage: 'IN_EXECUTION',
  rejectedDirectorIds: [],
  questSlots: [
    {
      role: 'QS',
      requiredCount: 1,
      claimedUserIds: [],
      openedAt: overdueOpenedAt,
    },
  ],
  expenses: [],
  kt02Entries: [
    {
      id: 'kt-1',
      category: 'Nhà thầu phụ',
      vendorName: 'Thầu Thạch Cao X',
      workScope: 'Trần vách',
      preTaxAmount: 600_000_000, // 75% of 800M -> triggers >= 67% warning
      vatPercent: 0,
      tncnPercent: 0,
      variationAmount: 0,
      hasAdvance: false,
      advancePercent: 0,
      requestedAdvanceAmount: 0,
      installments: [
        {
          id: 'inst-1',
          label: 'Lần 1',
          amount: 600_000_000,
          date: '2026-05-05',
          note: 'Đã duyệt chi đợt 1',
          approved: true,
        },
      ],
      isSettled: false,
      settledAmount: 0,
      hasWarrantyRetention: true,
      warrantyPercent: 5,
      status: 'Chờ duyệt chi',
      hasEditWarning: true,
      editHistory: [],
      note: '',
      createdById: 'u-kt',
      createdByName: 'KT',
      createdByRole: 'ACCOUNTANT',
      createdAt: '2026-05-01T00:00:00Z',
      updatedAt: '2026-05-01T00:00:00Z',
    },
  ],
  contractVariations: [],
  materials: [
    {
      id: 'm-late',
      code: 'VL-01',
      category: 'Sơn',
      nameAndSpec: 'Sơn Jotun',
      colorCode: 'J-01',
      manufacturerAndDrawingCode: 'Jotun / J-01',
      areaAndLocation: 'Phòng khách',
      drawingRefAndNotes: 'A-01',
      orderDate: '2026-05-10',
      productionDays: 10,
      requiredOnSiteDate: '2026-05-18',
      status: 'Đang sản xuất',
    },
  ],
  sampleHeader: {
    docCode: 'SM-01',
    revision: '01',
    issueDate: '2026-04-01',
    designer: '',
    drawingBasis: '',
    contactPerson: '',
  },
  samples: [
    {
      id: 's-late',
      sampleCode: 'SM-01',
      revision: '01',
      materialAndSpec: 'Đá Marble',
      locationAndDrawingRef: 'Sảnh',
      submittedDate: '2026-05-01',
      responseDueDate: '2026-05-10',
      status: 'Đã trình - Chờ duyệt',
      clientFeedback: '',
      approverName: '',
      approvedDate: '',
    },
  ],
  scheduleTasks: [
    {
      id: 't-delay',
      wbs: '1.1',
      name: 'Thi công MEP',
      plannedStart: '2026-04-05',
      plannedEnd: '2026-04-20',
      plannedProgress: 100,
      actualProgress: 60,
      assigneeRole: 'SITE_SUPERVISOR',
    },
    {
      id: 't-future',
      wbs: '1.2',
      name: 'Lắp đặt nội thất (Chưa tới hạn)',
      plannedStart: '2026-06-01',
      plannedEnd: '2026-06-15',
      plannedProgress: 10, // stale value must NOT cause false delay alert
      actualProgress: 0,
      assigneeRole: 'SITE_SUPERVISOR',
    },
  ],
  handoverAccepted: true,
  settlementDueDays: 30,
};

test('Per-tab alert evaluators generate targeted alerts with exact DOM IDs across all 5 tabs', () => {
  const ovAlerts = evaluateOverviewTabAlerts(alertProject, nowMs, '2026-05-15');
  assert.ok(ovAlerts.some((a) => a.targetDomId === 'alert-target-quest-QS'));
  assert.ok(ovAlerts.some((a) => a.targetDomId === 'alert-target-payment70'));
  assert.ok(ovAlerts.some((a) => a.targetDomId === 'alert-target-contractor-c-acct'));

  const expAlerts = evaluateExpensesTabAlerts(alertProject);
  assert.ok(expAlerts.some((a) => a.id === 'exp-warn-67'));
  assert.ok(expAlerts.some((a) => a.targetDomId === 'alert-target-kt02-kt-1'));

  const matAlerts = evaluateMaterialsTabAlerts(alertProject, '2026-05-15');
  assert.ok(
    matAlerts.some(
      (a) => a.targetDomId === 'alert-target-material-m-late' && a.subTab === 'materials'
    )
  );
  assert.ok(
    matAlerts.some(
      (a) => a.targetDomId === 'alert-target-sample-s-late' && a.subTab === 'samples'
    )
  );

  const schAlerts = evaluateScheduleTabAlerts(alertProject, '2026-05-15');
  assert.ok(schAlerts.some((a) => a.targetDomId === 'alert-target-gantt-t-delay'));
  assert.equal(
    schAlerts.some((a) => a.targetDomId === 'alert-target-gantt-t-future'),
    false
  );

  const accRecords: AcceptanceRecord[] = [
    {
      id: 'acc-fix',
      projectId: 'p-alert',
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Hệ thống MEP & PCCC',
      title: 'Nghiệm thu ống đồng',
      date: '2026-05-10',
      status: 'Yêu cầu sửa chữa',
      fixDeadline: '2026-05-12',
      checklist: [],
      photoUrls: [],
      note: 'Hở bảo ôn',
      createdById: 'u-pm',
      createdByName: 'PM',
    },
  ];
  const hoAlerts = evaluateHandoverTabAlerts(alertProject, accRecords, '2026-06-05');
  assert.ok(hoAlerts.some((a) => a.targetDomId === 'alert-target-acceptance-acc-fix'));
  assert.ok(hoAlerts.some((a) => a.targetDomId === 'alert-target-settlement'));
});

test('Group 3 viewers (Site Supervisor & non-creator Purchasing) only see own advance alerts on Expenses tab', async () => {
  const { evaluateWorkspaceTabPendingCounts } = await import('./projectAlerts');
  const purUser = {
    id: 'u-pur',
    name: 'Purchasing A',
    email: 'pur@nikkoh.vn',
    passwordHash: 'x',
    role: 'PURCHASING' as const,
    status: 'ACTIVE' as const,
    createdBy: 'u-admin',
    createdAt: '2026-01-01',
    phone: '0900',
    salary: 15_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 1,
    specialty: 'Purchasing',
  };
  const supUser = { ...purUser, id: 'u-gs', name: 'GS A', role: 'SITE_SUPERVISOR' as const };

  const projectWithAdvances: Project = {
    ...alertProject,
    siteAdvances: [
      {
        id: 'adv-pur-1',
        code: 'TU-01',
        projectId: alertProject.id,
        description: 'Tạm ứng mua vật tư phụ',
        requestedAmount: 5_000_000,
        neededDate: '2026-05-12',
        status: 'DISBURSED_OPEN',
        disbursedAmount: 5_000_000,
        createdById: 'u-pur',
        createdByName: 'Purchasing A',
        createdByRole: 'PURCHASING',
        createdAt: '2026-05-10T00:00:00Z',
        updatedAt: '2026-05-10T00:00:00Z',
      },
      {
        id: 'adv-other-1',
        code: 'TU-02',
        projectId: alertProject.id,
        description: 'Tạm ứng của GS khác',
        requestedAmount: 8_000_000,
        neededDate: '2026-05-12',
        status: 'REJECTED_BY_PM',
        createdById: 'u-gs',
        createdByName: 'GS A',
        createdByRole: 'SITE_SUPERVISOR',
        createdAt: '2026-05-10T00:00:00Z',
        updatedAt: '2026-05-10T00:00:00Z',
      },
    ],
  };

  // Purchasing must NOT see budget/KT-02 alerts (exp-warn-67, kt-1), ONLY their own advance alert
  const purAlerts = evaluateExpensesTabAlerts(projectWithAdvances, purUser);
  assert.equal(purAlerts.some((a) => a.id === 'exp-warn-67'), false);
  assert.equal(purAlerts.some((a) => a.targetDomId === 'alert-target-kt02-kt-1'), false);
  assert.equal(purAlerts.some((a) => a.targetDomId === 'alert-target-adv-adv-pur-1'), true);
  assert.equal(purAlerts.some((a) => a.targetDomId === 'alert-target-adv-adv-other-1'), false);

  // Site Supervisor only sees their own rejected advance alert
  const supAlerts = evaluateExpensesTabAlerts(projectWithAdvances, supUser);
  assert.equal(supAlerts.some((a) => a.id === 'exp-warn-67'), false);
  assert.equal(supAlerts.some((a) => a.targetDomId === 'alert-target-adv-adv-other-1'), true);
  assert.equal(supAlerts.some((a) => a.targetDomId === 'alert-target-adv-adv-pur-1'), false);

  // Tab badge counts isolate Purchasing and Site Supervisor to their own advances on expenses tab
  const purCounts = evaluateWorkspaceTabPendingCounts(projectWithAdvances, purUser);
  assert.equal(purCounts.expenses, 1);
  const supCounts = evaluateWorkspaceTabPendingCounts(projectWithAdvances, supUser);
  assert.equal(supCounts.expenses, 1);
});

