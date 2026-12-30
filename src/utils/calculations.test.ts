import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAccountantConfirmPayment70,
  applyDirectPenaltyAdjustment,
  applyDirectorClosePayment70,
  applyGanttDragDelta,
  applyProjectInfoBudgetUpdate,
  applyProposePenaltyAdjustment,
  applyReviewPenaltyProposal,
  calculateBonusDistribution,
  calculateExpenseAfterTax,
  computeGanttProgressLinePoints,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateSampleAlert,
  evaluateScheduleTaskProgress,
  evaluateScheduleVariance,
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

  // Contract 2B (Ex-VAT 8% -> netRevenue = 1,851,851,852), Net Cost = 1.2B -> EBT = 651,851,852
  // CIT (17%) = 110,814,815 -> Net Profit After Tax = 541,037,037 (> 25% of netRevenue = 462,962,963)
  const stdProject: Project = {
    ...baseProject,
    expenses: [
      {
        id: 'e-std-budget',
        category: 'Thầu phụ thi công',
        description: 'Chi phí thi công thực tế dự án',
        preTaxAmount: 1_200_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'cp.pdf',
        date: '2026-11-15',
      },
    ],
  };
  const stdNetRev = Math.round(2_000_000_000 / 1.08);
  const stdEbt = stdNetRev - 1_200_000_000;
  const stdCit = Math.round(stdEbt * 0.17);
  const stdNetProfit = stdEbt - stdCit;
  const std25 = Math.round(stdNetRev * 0.25);
  const stdBasePool = Math.round(std25 * 0.12);
  const stdExcessPool = Math.round((stdNetProfit - std25) * 0.3);

  const stdBonus = calculateBonusDistribution(stdProject, users);
  assert.equal(stdBonus.rows[0].sharePercentOfPool, 35);
  assert.equal(stdBonus.isExceedingStandard, true);
  assert.equal(stdBonus.baseTeamBonusPool, stdBasePool);
  assert.equal(stdBonus.excessTeamBonusPool, stdExcessPool);
  assert.equal(stdBonus.bonusPoolAmount, stdBasePool + stdExcessPool);

  const gdPersonal = getPersonalBonusForUser(stdBonus, stdProject, users[0]);
  const expectedGdBase = Math.round(stdBasePool * 0.35);
  const expectedGdExcess = Math.round(stdExcessPool * 0.35);
  const expectedGdPreTax = expectedGdBase + expectedGdExcess;
  assert.equal(gdPersonal.baseBonus, expectedGdBase);
  assert.equal(gdPersonal.excessBonus, expectedGdExcess);
  assert.equal(gdPersonal.netBonus, expectedGdPreTax - Math.round(expectedGdPreTax * 0.1));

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

  // Bonus cashflow automatically recalculates from updated contractValue (Ex-VAT 8% + CIT 17%), initialBudget, and bonusPoolRate
  const bonus = calculateBonusDistribution(updated, []);
  const expectedNetRevUpdated = Math.round(1_234_567_891 / 1.08);
  const expectedEbtUpdated = expectedNetRevUpdated - 900_000_000;
  const expectedCitUpdated = Math.round(expectedEbtUpdated * 0.17);
  assert.equal(bonus.effectiveContractValue, 1_234_567_891);
  assert.equal(bonus.initialBudget, expectedInitialBudget);
  assert.equal(bonus.bonusPoolRate, 15);
  assert.equal(bonus.netProfit, expectedEbtUpdated - expectedCitUpdated);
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

  // Before waiver: GĐDA bears 50% of 20M penalty = 10M
  const initialGdRow = initialSummary.rows.find((r) => r.roleId === 'PROJECT_DIRECTOR')!;
  const expectedGdGrossBefore = initialGdRow.baseBonus + initialGdRow.excessBonus;
  const expectedGdPreTaxBefore = Math.max(0, expectedGdGrossBefore - 10_000_000);
  assert.equal(
    initialGdRow.netBonus,
    expectedGdPreTaxBefore - Math.round(expectedGdPreTaxBefore * 0.1)
  );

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
  assert.equal(
    gdRow.netBonus,
    expectedGdGrossBefore - Math.round(expectedGdGrossBefore * 0.1)
  );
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

test('evaluateScheduleTaskProgress implements exact 3 cases based on today (Chưa tới hạn, Đang thi công, Quá hạn)', () => {
  const today = '2026-12-05';

  // Case 1: Future task (plannedStart > today) -> 0%, Chưa tới hạn thực hiện, NEVER delayed
  const futureEval = evaluateScheduleTaskProgress(
    { plannedStart: '2026-12-10', plannedEnd: '2026-12-20', actualProgress: 0 },
    today
  );
  assert.equal(futureEval.plannedProgressToday, 0);
  assert.equal(futureEval.status, 'NOT_STARTED');
  assert.equal(futureEval.statusLabel, 'Chưa tới hạn thực hiện');
  assert.equal(futureEval.isDelayed, false);
  assert.equal(futureEval.delayPercent, 0);

  // Case 2: In-progress (plannedStart <= today <= plannedEnd)
  // 2026-12-01..2026-12-10 = 10 days; on 2026-12-05 -> elapsed = 5 -> plannedProgressToday = 50%
  const inProgDelayed = evaluateScheduleTaskProgress(
    { plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualProgress: 30 },
    today
  );
  assert.equal(inProgDelayed.plannedProgressToday, 50);
  assert.equal(inProgDelayed.status, 'DELAYED');
  assert.equal(inProgDelayed.statusLabel, 'Chậm 20%');
  assert.equal(inProgDelayed.isDelayed, true);
  assert.equal(inProgDelayed.delayPercent, 20);

  const inProgOnTrack = evaluateScheduleTaskProgress(
    { plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualProgress: 55 },
    today
  );
  assert.equal(inProgOnTrack.plannedProgressToday, 50);
  assert.equal(inProgOnTrack.status, 'ON_TRACK');
  assert.equal(inProgOnTrack.statusLabel, 'Đạt tiến độ');
  assert.equal(inProgOnTrack.isDelayed, false);

  const inProgDone = evaluateScheduleTaskProgress(
    { plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualProgress: 100 },
    today
  );
  assert.equal(inProgDone.plannedProgressToday, 50);
  assert.equal(inProgDone.status, 'COMPLETED');
  assert.equal(inProgDone.statusLabel, 'Hoàn thành');

  // Case 3: Past due (plannedEnd < today) -> 100%
  const pastDelayed = evaluateScheduleTaskProgress(
    { plannedStart: '2026-11-10', plannedEnd: '2026-11-25', actualProgress: 65 },
    today
  );
  assert.equal(pastDelayed.plannedProgressToday, 100);
  assert.equal(pastDelayed.status, 'OVERDUE');
  assert.equal(pastDelayed.statusLabel, 'Trễ hạn hoàn thành (-35%)');
  assert.equal(pastDelayed.isDelayed, true);
  assert.equal(pastDelayed.delayPercent, 35);

  const pastDone = evaluateScheduleTaskProgress(
    { plannedStart: '2026-11-10', plannedEnd: '2026-11-25', actualProgress: 100 },
    today
  );
  assert.equal(pastDone.plannedProgressToday, 100);
  assert.equal(pastDone.status, 'COMPLETED');
  assert.equal(pastDone.statusLabel, 'Hoàn thành');
  assert.equal(pastDone.isDelayed, false);

  // Aggregate variance excludes future Chưa tới hạn tasks from delayedTasksCount
  const summary = evaluateScheduleVariance(
    [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Chưa tới hạn',
        plannedStart: '2026-12-10',
        plannedEnd: '2026-12-20',
        plannedProgress: 4, // stale Excel value must be ignored
        actualProgress: 0,
        assigneeRole: 'GS',
      },
      {
        id: 't2',
        wbs: '1.2',
        name: 'Đang làm chậm',
        plannedStart: '2026-12-01',
        plannedEnd: '2026-12-10',
        plannedProgress: 10,
        actualProgress: 30,
        assigneeRole: 'GS',
      },
      {
        id: 't3',
        wbs: '1.3',
        name: 'Đã xong',
        plannedStart: '2026-11-01',
        plannedEnd: '2026-11-15',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'GS',
      },
    ],
    today
  );
  assert.equal(summary.delayedTasksCount, 1);
  assert.equal(summary.avgPlannedProgress, 50); // (0 + 50 + 100) / 3 = 50
  assert.equal(summary.avgActualProgress, 43); // Math.round((0 + 30 + 100) / 3) = 43
});

test('computeGanttProgressLinePoints computes left-jag (behind), right-jag (ahead), and straight vertical (on_track) coordinates', () => {
  const timelineStart = '2026-12-01';
  const today = '2026-12-10'; // offset = 9 -> xToday = 9 * 28 + 14 = 266
  const dayW = 28;
  const rowH = 56;

  const segments = computeGanttProgressLinePoints(
    [
      {
        id: 'past-done',
        wbs: '1.1',
        name: 'Quá khứ đã xong 100%',
        plannedStart: '2026-12-01',
        plannedEnd: '2026-12-05',
        actualProgress: 100,
      },
      {
        id: 'past-delayed',
        wbs: '1.2',
        name: 'Quá hạn chưa xong',
        plannedStart: '2026-12-01',
        plannedEnd: '2026-12-06', // 6 days -> xEnd = 168; 50% -> xActual = 84
        actualProgress: 50,
      },
      {
        id: 'inprog-behind',
        wbs: '2.1',
        name: 'Đang thi công bị chậm',
        plannedStart: '2026-12-06', // offset 5 -> xStart = 140
        plannedEnd: '2026-12-15',   // 10 days -> xEnd = 420; 20% -> xActual = 196 < 266
        actualProgress: 20,
      },
      {
        id: 'inprog-ahead',
        wbs: '2.2',
        name: 'Đang thi công vượt tiến độ',
        plannedStart: '2026-12-06', // xStart = 140
        plannedEnd: '2026-12-15',   // xEnd = 420; 80% -> xActual = 364 > 266
        actualProgress: 80,
      },
      {
        id: 'future-untouched',
        wbs: '3.1',
        name: 'Tương lai chưa làm',
        plannedStart: '2026-12-12',
        plannedEnd: '2026-12-18',
        actualProgress: 0,
      },
      {
        id: 'future-early',
        wbs: '3.2',
        name: 'Tương lai làm trước 30%',
        plannedStart: '2026-12-12', // offset 11 -> xStart = 308 > 266
        plannedEnd: '2026-12-21',   // 10 days -> xEnd = 588; 30% -> xActual = 392 > 266
        actualProgress: 30,
      },
    ],
    timelineStart,
    today,
    dayW,
    rowH
  );

  assert.equal(segments.length, 6);
  const expectedXToday = 9 * dayW + dayW / 2; // 266

  // Row 0: past completed -> straight vertical at xToday
  assert.equal(segments[0].kind, 'on_track');
  assert.equal(segments[0].xPoint, expectedXToday);
  assert.equal(segments[0].yTop, 0);
  assert.equal(segments[0].yMid, 28);
  assert.equal(segments[0].yBottom, 56);

  // Row 1: past delayed -> jags LEFT to xActual (84)
  assert.equal(segments[1].kind, 'behind');
  assert.equal(segments[1].xPoint, 84);
  assert.ok(segments[1].xPoint < expectedXToday);
  assert.match(segments[1].tooltipText, /Chậm \d+ ngày \(Đạt 50%\)/);

  // Row 2: in-progress behind -> jags LEFT to xActual (196)
  assert.equal(segments[2].kind, 'behind');
  assert.equal(segments[2].xPoint, 196);
  assert.ok(segments[2].xPoint < expectedXToday);
  assert.match(segments[2].tooltipText, /Chậm \d+ ngày \(Đạt 20%\)/);

  // Row 3: in-progress ahead -> jags RIGHT to xActual (364)
  assert.equal(segments[3].kind, 'ahead');
  assert.equal(segments[3].xPoint, 364);
  assert.ok(segments[3].xPoint > expectedXToday);
  assert.match(segments[3].tooltipText, /Vượt tiến độ \+\d+ ngày \(Đạt 80%\)/);

  // Row 4: future untouched -> straight vertical at xToday
  assert.equal(segments[4].kind, 'on_track');
  assert.equal(segments[4].xPoint, expectedXToday);

  // Row 5: future started early -> jags RIGHT to xActual (392)
  assert.equal(segments[5].kind, 'ahead');
  assert.equal(segments[5].xPoint, 392);
  assert.ok(segments[5].xPoint > expectedXToday);
  assert.match(segments[5].tooltipText, /Vượt tiến độ \+\d+ ngày \(Đạt 30%\)/);
});

test('schedule penalty uses actual completion date, not forecast or planned task end', () => {
  const plannedLate: Project = {
    ...baseProject,
    stage: 'COMPLETED',
    handoverAccepted: true,
    endDate: '2026-12-27',
    completedDate: undefined,
    expectedCompletionDate: '2026-12-30',
    scheduleTasks: [
      {
        id: 't-plan',
        wbs: '1',
        name: 'Lắp sàn',
        plannedStart: '2026-12-24',
        plannedEnd: '2026-12-30',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'PM',
      },
    ],
  };
  const forecastOnly = calculateBonusDistribution(plannedLate, []);
  assert.equal(forecastOnly.scheduleDelayDays, 0);
  assert.equal(forecastOnly.totalSchedulePenalty, 0);

  const actualLate = calculateBonusDistribution(
    {
      ...plannedLate,
      scheduleTasks: [
        {
          ...plannedLate.scheduleTasks[0],
          actualEnd: '2026-12-30',
        },
      ],
    },
    []
  );
  assert.equal(actualLate.currentExpectedEndDate, '2026-12-30');
  assert.equal(actualLate.scheduleDelayDays, 3);

  const recordedFinish = calculateBonusDistribution(
    { ...plannedLate, completedDate: '2026-12-27' },
    []
  );
  assert.equal(recordedFinish.scheduleDelayDays, 0);
  assert.equal(recordedFinish.totalSchedulePenalty, 0);
});

