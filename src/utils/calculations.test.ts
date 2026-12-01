import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAccountantConfirmContractorContract,
  applyAccountantConfirmPayment70,
  applyClaimQuestSlotUser,
  applyDirectAssignQuestUser,
  applyDirectPenaltyAdjustment,
  applyDirectorClosePayment70,
  applyGanttDragDelta,
  applyProjectInfoBudgetUpdate,
  applyProposePenaltyAdjustment,
  applyReviewPenaltyProposal,
  applySendContractorsToAccountant,
  applyUpdateProjectContractors,
  areAllQuestSlotsFilled,
  buildContractorAccountantNotification,
  buildQuestInvitationNotifications,
  calculateBonusDistribution,
  calculateExpectedCostBudget,
  calculateExpenseAfterTax,
  calculateTotalContractorQuotes,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateSampleAlert,
  getGanttTimelineDates,
  getInitialBudgetTotal,
  getPersonalBonusForUser,
  getTaskDurationDays,
  isAutoSmallProject,
  isExpenseApproved,
  shouldAutoShowBonusPopup,
} from './calculations';
import { parseCsvSchedule, parseMsProjectXml } from './scheduleParser';
import { MaterialItem, Project, SampleItem, UserAccount } from '../types/nikkoh';

const baseProject: Project = {
  id: 'p-test',
  code: 'NK-TEST',
  name: 'Showroom Nikkoh Test',
  client: 'Tập đoàn Test',
  location: 'TP.HCM',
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
  teamMemberIds: ['u-pm', 'u-gs'],
  leadPmId: 'u-pm',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'TEST-SMP-001',
    revision: 'Rev.01',
    issueDate: '2026-11-01',
    designer: 'Nikkoh Design',
    drawingBasis: 'ID-01',
    contactPerson: 'Nguyễn Văn A',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
};

test('isAutoSmallProject detects contracts strictly below 1 billion VND', () => {
  assert.equal(isAutoSmallProject(950_000_000), true);
  assert.equal(isAutoSmallProject(1_000_000_000), false);
  assert.equal(isAutoSmallProject(1_500_000_000), false);
});

test('calculateExpenseAfterTax computes VAT and TNCN accurately', () => {
  const total = calculateExpenseAfterTax({
    preTaxAmount: 100_000_000,
    vatPercent: 8,
    tncnPercent: 2,
  });
  assert.equal(total, 110_000_000);
});

test('evaluateBudgetAlerts triggers 67% advance warning and over-budget category detection', () => {
  // Initial budget = 800 + 400 + 100 + 50 = 1,350,000,000
  const proj: Project = {
    ...baseProject,
    expenses: [
      {
        id: 'e1',
        category: 'Thầu phụ thi công',
        description: 'Gói trần vách',
        preTaxAmount: 850_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        enteredBy: 'GĐDA',
        enteredByRole: 'PROJECT_DIRECTOR',
        attachmentName: 'hd1.pdf',
        date: '2026-11-10',
      },
    ],
  };
  const alerts = evaluateBudgetAlerts(proj);
  // 850M * 1.08 = 918M -> 918 / 1350 = 68%
  assert.equal(alerts.shouldTriggerAdvanceRequest, true);
  assert.equal(alerts.isOverTotalBudget, false);
  assert.deepEqual(alerts.overBudgetCategories, ['Thầu phụ thi công']);
});

test('evaluateMaterialTiming flags late and <= 3 days buffer deliveries', () => {
  const matLate: MaterialItem = {
    id: 'm1',
    category: 'Gỗ – Laminate – Melamine – Chỉ nẹp',
    code: 'LM-01',
    colorCode: 'LK-402',
    nameAndSpec: 'Laminate óc chó',
    manufacturerAndDrawingCode: 'An Cường',
    areaAndLocation: 'Quầy lễ tân',
    drawingRefAndNotes: 'ID-04',
    productionDays: 14,
    orderDate: '2026-11-10',
    requiredOnSiteDate: '2026-11-26', // arrives Nov 24 -> 2 days buffer <= 3
    status: 'Đang sản xuất',
  };
  const res = evaluateMaterialTiming(matLate);
  assert.equal(res.isLateOrAtRisk, true);
  assert.equal(res.bufferDays, 2);

  const matArrived: MaterialItem = { ...matLate, status: 'Đã tới công trường' };
  assert.equal(evaluateMaterialTiming(matArrived).isLateOrAtRisk, false);
});

test('evaluateSampleAlert flags overdue and near-deadline unsubmitted samples', () => {
  const overdueSample: SampleItem = {
    id: 's1',
    sampleCode: 'PT-01',
    revision: 'Rev.01',
    materialAndSpec: 'Sơn mờ Dulux',
    locationAndDrawingRef: 'Sảnh chính',
    submittedDate: '2026-11-10',
    responseDueDate: '2026-11-20',
    status: 'Đã trình - Chờ duyệt',
    clientFeedback: '',
    approverName: '',
    approvedDate: '',
  };
  assert.equal(evaluateSampleAlert(overdueSample, '2026-11-25').alertLevel, 'danger');

  const unsubmittedSoon: SampleItem = {
    ...overdueSample,
    submittedDate: '',
    responseDueDate: '2026-11-28',
    status: 'Chưa trình',
  };
  assert.equal(evaluateSampleAlert(unsubmittedSoon, '2026-11-25').alertLevel, 'warning');
});

test('calculateBonusDistribution switches between Standard (with GĐDA 35%) and Direct PM (40%) with >25% excess profit and penalties', () => {
  const users: UserAccount[] = [
    {
      id: 'u-gd',
      name: 'Trần Minh Khôi',
      email: 'khoi@nikkoh.vn',
      passwordHash: 'nk1$test$test',
      role: 'PROJECT_DIRECTOR',
      status: 'ACTIVE',
      createdBy: 'u-sa',
      createdAt: '2026-01-01',
      phone: '0901',
      salary: 45_000_000,
      onTimeRate: 95,
      qaScore: 94,
      completedCount: 8,
      specialty: 'Nội thất văn phòng',
      personalTaxRate: 10,
    },
    {
      id: 'u-pm',
      name: 'Lê Hoàng Nam',
      email: 'nam@nikkoh.vn',
      passwordHash: 'nk1$test$test',
      role: 'PM',
      status: 'ACTIVE',
      createdBy: 'u-gd',
      createdAt: '2026-01-02',
      phone: '0902',
      salary: 28_000_000,
      onTimeRate: 92,
      qaScore: 91,
      completedCount: 6,
      specialty: 'Fit-out',
      personalTaxRate: 10,
    },
    {
      id: 'u-gs',
      name: 'Đặng Tuấn Kiệt',
      email: 'kiet@nikkoh.vn',
      passwordHash: 'nk1$test$test',
      role: 'SITE_SUPERVISOR',
      status: 'ACTIVE',
      createdBy: 'u-gd',
      createdAt: '2026-01-03',
      phone: '0903',
      salary: 18_000_000,
      onTimeRate: 90,
      qaScore: 90,
      completedCount: 4,
      specialty: 'Hoàn thiện',
      personalTaxRate: 10,
    },
  ];

  // Contract 2B, Initial Budget = 1.35B -> Projected Net Profit = 650M (32.5% > 25% standard 500M)
  // Base pool = 500M * 12% = 60M; Excess profit = 150M -> 30% to team = 45M; Total pool = 105M
  const stdBonus = calculateBonusDistribution(baseProject, users);
  assert.equal(stdBonus.rows[0].sharePercentOfPool, 35);
  assert.equal(stdBonus.isExceedingStandard, true);
  assert.equal(stdBonus.baseTeamBonusPool, 60_000_000);
  assert.equal(stdBonus.excessTeamBonusPool, 45_000_000);
  assert.equal(stdBonus.bonusPoolAmount, 105_000_000);

  const gdPersonal = getPersonalBonusForUser(stdBonus, baseProject, users[0]);
  // 35% of 60M = 21M base; 35% of 45M = 15.75M excess; total = 36.75M; 10% TNCN = 3.675M -> 33.075M
  assert.equal(gdPersonal.baseBonus, 21_000_000);
  assert.equal(gdPersonal.excessBonus, 15_750_000);
  assert.equal(gdPersonal.netBonus, 33_075_000);

  // Direct PM mode + 5 days late + 20M over-budget + 15 days (0.5 month) late settlement
  const directPenalizedProj: Project = {
    ...baseProject,
    isDirectPM: true,
    directorId: null,
    stage: 'COMPLETED',
    handoverAccepted: true,
    endDate: '2026-12-20',
    completedDate: '2026-12-25', // 5 days late -> 5 * 0.001 * 2B = 10,000,000 penalty (PM 60% = 6M, GS 40% = 4M)
    settlementDueDays: 30, // due 2027-01-24
    settlementCompletedDate: '2027-02-08', // 15 days late = 0.5 month -> 0.5 * 0.01 * netProfit
    expenses: [
      {
        id: 'e-over',
        category: 'Thầu phụ thi công',
        description: 'Chi phí quyết toán vượt dự toán 20M',
        preTaxAmount: 1_370_000_000, // initial budget is 1,350,000,000 -> over by 20,000,000 (PM bears 100%)
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'PM',
        enteredByRole: 'PM',
        attachmentName: 'qt.pdf',
        date: '2026-12-25',
      },
    ],
  };

  const directBonus = calculateBonusDistribution(directPenalizedProj, users);
  assert.equal(directBonus.rows[0].sharePercentOfPool, 40);
  assert.equal(directBonus.scheduleDelayDays, 5);
  assert.equal(directBonus.totalSchedulePenalty, 10_000_000);
  assert.equal(directBonus.totalBudgetPenalty, 20_000_000);
  assert.equal(directBonus.settlementDelayMonths, 0.5);

  const pmPersonal = getPersonalBonusForUser(directBonus, directPenalizedProj, users[1]);
  assert.equal(pmPersonal.schedulePenalty, 6_000_000);
  assert.equal(pmPersonal.budgetPenalty, 20_000_000);
  assert.equal(shouldAutoShowBonusPopup(directPenalizedProj, users[1]), true);
});

test('scheduleParser parses CSV and MS Project XML into tasks', () => {
  const csv = `WBS,Tên công việc,Bắt đầu,Kết thúc,Kế hoạch,Thực tế,Phụ trách
1.1,Phá dỡ mặt bằng,2026-11-01,2026-11-05,100,100,Giám sát
1.2,Thi công vách thạch cao,2026-11-06,2026-11-15,80,60,Giám sát`;
  const csvTasks = parseCsvSchedule(csv);
  assert.equal(csvTasks.length, 2);
  assert.equal(csvTasks[1].actualProgress, 60);

  const xml = `<Project><Tasks>
    <Task><Summary>1</Summary><Name>Root</Name></Task>
    <Task><WBS>2.1</WBS><Name>Lắp đặt tủ gỗ</Name><Start>2026-11-10T08:00:00</Start><Finish>2026-11-20T17:00:00</Finish><PercentComplete>50</PercentComplete><PlannedPercent>75</PlannedPercent></Task>
  </Tasks></Project>`;
  const xmlTasks = parseMsProjectXml(xml);
  assert.equal(xmlTasks.length, 1);
  assert.equal(xmlTasks[0].name, 'Lắp đặt tủ gỗ');
  assert.equal(xmlTasks[0].actualProgress, 50);
});

test('applyGanttDragDelta moves and resizes task dates with 1-day minimum clamping', () => {
  const moved = applyGanttDragDelta('2026-11-10', '2026-11-14', 'move', 3);
  assert.equal(moved.plannedStart, '2026-11-13');
  assert.equal(moved.plannedEnd, '2026-11-17');
  assert.equal(getTaskDurationDays(moved.plannedStart, moved.plannedEnd), 5);

  const shrunkStart = applyGanttDragDelta('2026-11-10', '2026-11-14', 'resize-start', 10);
  assert.equal(shrunkStart.plannedStart, '2026-11-14');
  assert.equal(shrunkStart.plannedEnd, '2026-11-14');

  const shrunkEnd = applyGanttDragDelta('2026-11-10', '2026-11-14', 'resize-end', -10);
  assert.equal(shrunkEnd.plannedStart, '2026-11-10');
  assert.equal(shrunkEnd.plannedEnd, '2026-11-10');

  const timeline = getGanttTimelineDates(
    [{
      id: 't',
      wbs: '1',
      name: 'Test',
      plannedStart: '2026-11-10',
      plannedEnd: '2026-11-12',
      plannedProgress: 50,
      actualProgress: 50,
      assigneeRole: 'PM',
    }],
    '2026-11-01',
    '2026-11-30'
  );
  assert.equal(timeline.timelineStart, '2026-11-08');
  assert.equal(timeline.dates.length, 8);
});

test('isExpenseApproved excludes pending and rejected expenses from budget alerts and bonus cashflow', () => {
  assert.equal(isExpenseApproved({ approvalStatus: undefined }), true);
  assert.equal(isExpenseApproved({ approvalStatus: 'Đã duyệt' }), true);
  assert.equal(isExpenseApproved({ approvalStatus: 'Chờ duyệt' }), false);
  assert.equal(isExpenseApproved({ approvalStatus: 'Từ chối' }), false);

  const projWithPending: Project = {
    ...baseProject,
    expenses: [
      {
        id: 'e-pending',
        category: 'Thầu phụ thi công',
        description: 'Đề xuất chi phí chờ duyệt',
        preTaxAmount: 1_500_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Chờ duyệt',
        enteredBy: 'Giám sát',
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: 'dexuat.pdf',
        date: '2026-11-15',
      },
      {
        id: 'e-rejected',
        category: 'Vật tư hoàn thiện',
        description: 'Khoản chi bị từ chối',
        preTaxAmount: 500_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Từ chối',
        enteredBy: 'Giám sát',
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: 'tuchoi.pdf',
        date: '2026-11-16',
      },
    ],
  };

  const alertsPending = evaluateBudgetAlerts(projWithPending);
  assert.equal(alertsPending.actualTotal, 0);
  assert.equal(alertsPending.isOverTotalBudget, false);

  const projApproved: Project = {
    ...projWithPending,
    expenses: [
      { ...projWithPending.expenses[0], approvalStatus: 'Đã duyệt' },
      projWithPending.expenses[1],
    ],
  };
  const alertsApproved = evaluateBudgetAlerts(projApproved);
  assert.equal(alertsApproved.actualTotal, 1_500_000_000);
  assert.equal(alertsApproved.isOverTotalBudget, true);
});

test('applyProjectInfoBudgetUpdate preserves exact 1-VND precision and recalculates initial budget, alerts, and bonus pool', () => {
  const projWithExpense: Project = {
    ...baseProject,
    expenses: [
      {
        id: 'e-1',
        category: 'Thầu phụ thi công',
        description: 'Thanh toán đợt 1',
        preTaxAmount: 900_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'PM',
        enteredByRole: 'PM',
        attachmentName: 'hd.pdf',
        date: '2026-11-10',
      },
    ],
  };

  const updated = applyProjectInfoBudgetUpdate(projWithExpense, {
    name: 'Showroom Nikkoh Revised',
    client: 'Tập đoàn Mới',
    location: 'Hà Nội',
    startDate: '2026-10-05',
    endDate: '2027-01-10',
    contractValue: 1_234_567_891,
    estimatedSubcontractorCost: 456_789_012,
    estimatedMaterialCost: 234_567_890,
    managementCost: 123_456_789,
    diplomaticCost: 12_345_678,
    expectedProfitMargin: 28.5,
    bonusPoolRate: 15,
    suppliers: ['Gỗ An Cường', 'Dulux'],
  });

  assert.equal(updated.name, 'Showroom Nikkoh Revised');
  assert.equal(updated.contractValue, 1_234_567_891);
  assert.equal(updated.estimatedSubcontractorCost, 456_789_012);
  assert.equal(updated.estimatedMaterialCost, 234_567_890);
  assert.equal(updated.managementCost, 123_456_789);
  assert.equal(updated.diplomaticCost, 12_345_678);
  assert.equal(updated.isAutoSmallProject, false);
  assert.equal(updated.bonusPoolRate, 15);
  assert.deepEqual(updated.suppliers, ['Gỗ An Cường', 'Dulux']);

  const expectedInitialBudget = 456_789_012 + 234_567_890 + 123_456_789 + 12_345_678;
  assert.equal(getInitialBudgetTotal(updated), expectedInitialBudget);

  // Actual cost is 900,000,000 > expectedInitialBudget (827,159,369) -> triggers over-budget alert automatically
  const alerts = evaluateBudgetAlerts(updated);
  assert.equal(alerts.initialBudget, expectedInitialBudget);
  assert.equal(alerts.isOverTotalBudget, true);
  assert.equal(alerts.overBudgetCategories.includes('Thầu phụ thi công'), true);

  // Bonus cashflow automatically recalculates from updated contractValue, initialBudget, and bonusPoolRate
  const bonus = calculateBonusDistribution(updated, []);
  assert.equal(bonus.effectiveContractValue, 1_234_567_891);
  assert.equal(bonus.initialBudget, expectedInitialBudget);
  assert.equal(bonus.bonusPoolRate, 15);
  assert.equal(bonus.netProfit, 1_234_567_891 - 900_000_000);
});

test('Penalty adjustment workflow: Super Admin direct adjust (including 0 VND waiver) and GĐDA proposal approve/reject', () => {
  const superAdmin: UserAccount = {
    id: 'u-sa',
    name: 'Nguyễn Duy Hưng',
    email: 'admin@nikkoh.vn',
    passwordHash: 'nk1$a$b',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    createdBy: 'SYSTEM',
    createdAt: '2026-01-01',
    phone: '0900',
    salary: 0,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: 'Điều hành',
  };
  const gdda: UserAccount = {
    ...superAdmin,
    id: 'u-gd',
    name: 'Trần Minh Khôi',
    email: 'khoi@nikkoh.vn',
    role: 'PROJECT_DIRECTOR',
    personalTaxRate: 10,
  };
  const pm: UserAccount = {
    ...superAdmin,
    id: 'u-pm',
    name: 'Lê Hoàng Nam',
    email: 'nam@nikkoh.vn',
    role: 'PM',
    personalTaxRate: 10,
  };

  // Delayed project by 10 days -> auto schedule penalty = 10 * 0.001 * 2B = 20,000,000
  const delayedProj: Project = {
    ...baseProject,
    stage: 'COMPLETED',
    handoverAccepted: true,
    endDate: '2026-12-20',
    completedDate: '2026-12-30',
    settlementCompletedDate: '2027-01-05',
  };
  const users = [superAdmin, gdda, pm];
  const initialSummary = calculateBonusDistribution(delayedProj, users);
  assert.equal(initialSummary.autoTotalPenalty, 20_000_000);
  assert.equal(initialSummary.effectiveTotalPenalty, 20_000_000);

  // PM cannot directly adjust or propose
  assert.equal(
    applyDirectPenaltyAdjustment(delayedProj, pm, users, 0, 'Tự sửa').ok,
    false
  );
  assert.equal(
    applyProposePenaltyAdjustment(delayedProj, pm, users, 0, 'Đề xuất').ok,
    false
  );

  // GĐDA proposes 5,123,456 VND (1-VND precision) due to client delay
  const propRes = applyProposePenaltyAdjustment(
    delayedProj,
    gdda,
    users,
    5_123_456,
    'Chủ đầu tư bàn giao mặt bằng muộn 7 ngày'
  );
  assert.equal(propRes.ok, true);
  assert.equal(propRes.project!.penaltyAdjustment?.pendingProposal?.status, 'PENDING');
  // Before Super Admin approves, effective penalty stays at auto 20,000,000
  assert.equal(
    calculateBonusDistribution(propRes.project!, users).effectiveTotalPenalty,
    20_000_000
  );

  // Super Admin rejects -> keeps initial auto penalty 20,000,000
  const rejRes = applyReviewPenaltyProposal(propRes.project!, superAdmin, users, 'REJECTED', 'Không đủ chứng từ');
  assert.equal(rejRes.ok, true);
  assert.equal(rejRes.project!.penaltyAdjustment?.pendingProposal?.status, 'REJECTED');
  assert.equal(
    calculateBonusDistribution(rejRes.project!, users).effectiveTotalPenalty,
    20_000_000
  );

  // GĐDA proposes again -> Super Admin approves -> bonus pool recalculates immediately
  const prop2 = applyProposePenaltyAdjustment(
    rejRes.project!,
    gdda,
    users,
    4_000_001,
    'Đã bổ sung biên bản xác nhận CĐT'
  );
  const appRes = applyReviewPenaltyProposal(prop2.project!, superAdmin, users, 'APPROVED');
  assert.equal(appRes.ok, true);
  const approvedSummary = calculateBonusDistribution(appRes.project!, users);
  assert.equal(approvedSummary.isPenaltyOverridden, true);
  assert.equal(approvedSummary.effectiveTotalPenalty, 4_000_001);

  // Before waiver: 35% of 510M = 178.5M; GĐDA bears 50% of 20M penalty = 10M -> preTax = 168.5M -> net (90%) = 151,650,000
  const initialGdRow = initialSummary.rows.find((r) => r.roleId === 'PROJECT_DIRECTOR')!;
  assert.equal(initialGdRow.netBonus, 151_650_000);

  // Super Admin directly waives penalty to 0 VND
  const waiveRes = applyDirectPenaltyAdjustment(
    appRes.project!,
    superAdmin,
    users,
    0,
    'Miễn giảm toàn bộ phạt tiến độ'
  );
  assert.equal(waiveRes.ok, true);
  const waivedSummary = calculateBonusDistribution(waiveRes.project!, users);
  assert.equal(waivedSummary.effectiveTotalPenalty, 0);
  const gdRow = waivedSummary.rows.find((r) => r.roleId === 'PROJECT_DIRECTOR')!;
  assert.equal(gdRow.schedulePenalty, 0);
  // After waiver: 178.5M * 0.9 = 160,650,000
  assert.equal(gdRow.netBonus, 160_650_000);
});

test('70% Payment Milestone workflow: triggers at >=70% schedule/contract/budget, Accountant confirms Step 1, Super Admin closes Step 2', () => {
  const accountant: UserAccount = {
    id: 'u-kt',
    name: 'Lê Thị Kế Toán',
    email: 'ketoan@nikkoh.vn',
    passwordHash: 'nk1$a$b',
    role: 'ACCOUNTANT',
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    phone: '0904',
    salary: 20_000_000,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: 'Kế toán',
  };
  const superAdmin: UserAccount = {
    ...accountant,
    id: 'u-sa',
    name: 'Nguyễn Duy Hưng',
    email: 'admin@nikkoh.vn',
    role: 'SUPER_ADMIN',
  };

  // Project with schedule tasks averaging 75% actual progress -> triggers 70% payment alert
  const projAt75: Project = {
    ...baseProject,
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Thi công nội thất',
        plannedStart: '2026-10-05',
        plannedEnd: '2026-11-20',
        plannedProgress: 80,
        actualProgress: 75,
        assigneeRole: 'PM',
      },
    ],
  };

  const evalOpen = evaluatePayment70Milestone(projAt75, '2026-10-15');
  assert.equal(evalOpen.isMilestoneReached, true);
  assert.equal(evalOpen.isUrgentOpen, true);
  assert.equal(evalOpen.status, 'ALERT_OPEN');
  assert.equal(evalOpen.payment70ValueVnd, 1_400_000_000);

  // Super Admin cannot skip Step 1 before Accountant confirms
  assert.equal(
    applyDirectorClosePayment70(projAt75, superAdmin).ok,
    false
  );
  // Non-accountant cannot perform Step 1
  assert.equal(
    applyAccountantConfirmPayment70(projAt75, superAdmin).ok,
    false
  );

  // Step 1: Accountant confirms completion of 70% dossier
  const step1 = applyAccountantConfirmPayment70(
    projAt75,
    accountant,
    'Đã xuất hóa đơn & gửi hồ sơ TT70 ngày 30/11',
    '2026-11-30T10:00:00.000Z'
  );
  assert.equal(step1.ok, true);
  assert.equal(step1.project!.payment70Workflow?.status, 'ACCOUNTANT_CONFIRMED');
  assert.equal(evaluatePayment70Milestone(step1.project!, '2026-10-15').isUrgentOpen, true);

  // Non-Super Admin cannot close alert
  assert.equal(
    applyDirectorClosePayment70(step1.project!, accountant).ok,
    false
  );

  // Step 2: Super Admin closes the alert -> disappears from urgent list
  const step2 = applyDirectorClosePayment70(
    step1.project!,
    superAdmin,
    'Đã duyệt chuyển CĐT',
    '2026-11-30T11:00:00.000Z'
  );
  assert.equal(step2.ok, true);
  assert.equal(step2.project!.payment70Workflow?.status, 'CLOSED');
  const evalClosed = evaluatePayment70Milestone(step2.project!, '2026-10-15');
  assert.equal(evalClosed.isMilestoneReached, true);
  assert.equal(evalClosed.isUrgentOpen, false);
});

test('PROFIT_TARGET budget calculation & contractor quotes integration', () => {
  assert.equal(calculateExpectedCostBudget(2_000_000_000, 25), 1_500_000_000);
  assert.equal(calculateTotalContractorQuotes([]), 0);
  assert.equal(
    calculateTotalContractorQuotes([
      { id: 'c1', name: 'Thầu A', trade: 'M&E', quotedAmount: 350_000_000, note: '', status: 'Dự kiến' },
      { id: 'c2', name: 'Thầu B', trade: 'Mộc', quotedAmount: 450_000_000, note: '', status: 'Dự kiến' },
    ]),
    800_000_000
  );

  const profitTargetProj: Project = {
    ...baseProject,
    budgetMode: 'PROFIT_TARGET',
    contractValue: 2_000_000_000,
    expectedProfitMargin: 25,
    estimatedSubcontractorCost: 800_000_000,
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expenses: [
      {
        id: 'e-pt1',
        category: 'Thầu phụ thi công',
        description: 'Đợt 1',
        preTaxAmount: 1_050_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'GĐDA',
        enteredByRole: 'PROJECT_DIRECTOR',
        attachmentName: 'hd.pdf',
        date: '2026-11-20',
      },
    ],
  };

  assert.equal(getInitialBudgetTotal(profitTargetProj), 1_500_000_000);
  const alerts = evaluateBudgetAlerts(profitTargetProj);
  assert.equal(alerts.initialBudget, 1_500_000_000);
  assert.equal(alerts.utilizationPercent, 70);
  assert.equal(alerts.shouldTriggerAdvanceRequest, true);
  assert.equal(alerts.isOverTotalBudget, false);
});

test('Contractor handover workflow: Creator/GĐDA updates & sends to Accountant, Accountant confirms', () => {
  const gdda: UserAccount = {
    id: 'u-gd',
    name: 'Trần Minh Khôi',
    email: 'khoi@nikkoh.vn',
    passwordHash: 'nk1$a$b',
    role: 'PROJECT_DIRECTOR',
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    phone: '0901',
    salary: 40_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 5,
    specialty: 'Nội thất',
  };
  const accountant: UserAccount = { ...gdda, id: 'u-kt', name: 'Kế toán A', role: 'ACCOUNTANT' };
  const pm: UserAccount = { ...gdda, id: 'u-pm', name: 'PM A', role: 'PM' };

  const contractors = [
    {
      id: 'ct-1',
      name: 'Công ty M&E Sao Việt',
      trade: 'Hệ thống MEP',
      quotedAmount: 320_000_000,
      note: 'Tạm ứng 30%',
      status: 'Dự kiến' as const,
    },
  ];

  // PM cannot edit contractor list
  assert.equal(applyUpdateProjectContractors(baseProject, pm, contractors).ok, false);

  const upd = applyUpdateProjectContractors(baseProject, gdda, contractors);
  assert.equal(upd.ok, true);
  assert.equal(upd.project!.estimatedSubcontractorCost, 320_000_000);

  const sent = applySendContractorsToAccountant(upd.project!, gdda, undefined, '2026-11-30T10:00:00Z');
  assert.equal(sent.ok, true);
  assert.equal(sent.project!.contractors![0].status, 'Đã chuyển Kế toán');
  assert.equal(sent.sentContractors!.length, 1);

  const notif = buildContractorAccountantNotification(sent.project!, gdda, sent.sentContractors!);
  assert.deepEqual(notif.targetRoles, ['ACCOUNTANT']);
  assert.equal(notif.message.includes('Công ty M&E Sao Việt'), true);

  // Non-accountant cannot confirm contract prepared
  assert.equal(applyAccountantConfirmContractorContract(sent.project!, gdda, 'ct-1').ok, false);

  const confirmed = applyAccountantConfirmContractorContract(sent.project!, accountant, 'ct-1');
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.project!.contractors![0].status, 'Đã lập HĐ & Tạm ứng');
});

test('24h Quest Board: multi-user claiming, 24h direct assignment lock/unlock for GĐDA & PM, and notifications', () => {
  const gdda: UserAccount = {
    id: 'u-gd',
    name: 'GĐDA Khôi',
    email: 'khoi@nikkoh.vn',
    passwordHash: 'nk1$a$b',
    role: 'PROJECT_DIRECTOR',
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    phone: '0901',
    salary: 40_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 5,
    specialty: 'Fit-out',
  };
  const pm1: UserAccount = { ...gdda, id: 'u-pm1', name: 'PM 1', role: 'PM' };
  const pm2: UserAccount = { ...gdda, id: 'u-pm2', name: 'PM 2', role: 'PM' };
  const gs1: UserAccount = { ...gdda, id: 'u-gs1', name: 'GS 1', role: 'SITE_SUPERVISOR' };
  const gs2: UserAccount = { ...gdda, id: 'u-gs2', name: 'GS 2', role: 'SITE_SUPERVISOR' };

  const openedAt = '2026-11-29T10:00:00.000Z';
  const before24hMs = new Date('2026-11-30T09:00:00.000Z').getTime(); // 23h elapsed
  const after24hMs = new Date('2026-11-30T11:00:00.000Z').getTime();  // 25h elapsed

  const questProj: Project = {
    ...baseProject,
    stage: 'OPEN_QUEST_BOARD',
    directorId: 'u-gd',
    leadPmId: null,
    teamMemberIds: [],
    questSlots: [
      {
        role: 'PM',
        requiredCount: 2,
        invitedUserIds: ['u-pm1', 'u-pm2'],
        claimedUserIds: [],
        openedAt,
      },
      {
        role: 'SITE_SUPERVISOR',
        requiredCount: 1,
        invitedUserIds: ['u-gs1'],
        claimedUserIds: [],
        openedAt,
      },
    ],
  };

  const notifs = buildQuestInvitationNotifications(questProj);
  assert.equal(notifs.length, 2);
  assert.deepEqual(notifs[1].targetUserIds, ['u-pm1', 'u-pm2', 'u-gs1']);

  // PM1 claims PM slot
  const c1 = applyClaimQuestSlotUser(questProj, pm1, 'PM');
  assert.equal(c1.ok, true);
  assert.equal(c1.project!.leadPmId, 'u-pm1');
  assert.equal(areAllQuestSlotsFilled(c1.project!), false);

  // Before 24h: GĐDA and PM1 CANNOT directly assign GS1
  assert.equal(
    applyDirectAssignQuestUser(c1.project!, gdda, 'SITE_SUPERVISOR', 'u-gs1', before24hMs).ok,
    false
  );
  assert.equal(
    applyDirectAssignQuestUser(c1.project!, pm1, 'SITE_SUPERVISOR', 'u-gs1', before24hMs).ok,
    false
  );

  // After 24h: GĐDA and PM1 CAN directly assign unconfirmed/replacement staff
  const directByPm = applyDirectAssignQuestUser(
    c1.project!,
    pm1,
    'SITE_SUPERVISOR',
    'u-gs2',
    after24hMs
  );
  assert.equal(directByPm.ok, true);
  assert.equal(directByPm.project!.teamMemberIds.includes('u-gs2'), true);

  const directByGdda = applyDirectAssignQuestUser(
    directByPm.project!,
    gdda,
    'PM',
    'u-pm2',
    after24hMs
  );
  assert.equal(directByGdda.ok, true);
  assert.equal(areAllQuestSlotsFilled(directByGdda.project!), true);
  assert.equal(gs1.id, 'u-gs1');
});



