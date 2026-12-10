import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  evaluatePayment70Milestone,
  evaluateTwoStageSettlementReminder,
} from './calculations';
import { evaluateOverviewTabAlerts } from './projectAlerts';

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
  salary: 50_000_000,
  onTimeRate: 100,
  qaScore: 100,
  completedCount: 0,
  specialty: 'Giám đốc',
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-test-70',
    code: 'NK-2026-777',
    name: 'Acecook Hưng Yên',
    client: 'Công ty CP Acecook Việt Nam',
    location: 'Hưng Yên',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    settlementDueDays: 30,
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 1_000_000_000,
    suppliers: [],
    estimatedMaterialCost: 400_000_000,
    managementCost: 100_000_000,
    diplomaticCost: 0,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    stage: 'IN_EXECUTION',
    isDirectPM: true,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    directorId: null,
    rejectedDirectorIds: [],
    leadPmId: 'u-pm',
    teamMemberIds: ['u-pm'],
    questSlots: [],
    isQuestClosed: true,
    contractVariations: [],
    expenses: [],
    materials: [],
    sampleHeader: {
      docCode: 'SMP-01',
      revision: 'Rev.01',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'TKCS',
      contactPerson: 'PM',
    },
    samples: [],
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Thi công nội thất',
        plannedStart: '2026-01-01',
        plannedEnd: '2026-06-30',
        plannedProgress: 80,
        actualProgress: 80,
        assigneeRole: 'PM',
      },
    ],
    handoverAccepted: false,
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 40,
      warrantyMode: 'CASH_RETENTION',
    },
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 600_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
      },
      revocationHistory: [],
    },
    ...overrides,
  };
}

test('3-stage active project (payment2Percent=40%, unpaid stage 2, received < cumulative stage 2) DOES trigger 70% alert', () => {
  const proj = makeProject();
  const res = evaluatePayment70Milestone(proj, '2026-05-20');
  assert.equal(res.hasIntermediatePayment2, true);
  assert.equal(res.isMilestoneReached, true);
  assert.equal(res.isUrgentOpen, true);
  assert.equal(res.cumulativeStage2TargetVnd, 1_400_000_000);
  assert.equal(res.totalReceivedFromClient, 600_000_000);
  assert.equal(res.totalRemainingFromClient, 1_400_000_000);

  const overviewAlerts = evaluateOverviewTabAlerts(proj, Date.now(), '2026-05-20', superAdmin);
  assert.ok(overviewAlerts.some((a) => a.id === 'ov-payment-70'));
});

test('Rule 1: suppresses 70% alert when remaining <= 0, PAYMENT_2 received, SETTLEMENT received, or stage === COMPLETED', () => {
  // 1a. Remaining <= 0 (fully paid 100%) even with stale open workflow
  const fullyPaid = makeProject({
    payment70Workflow: { status: 'ALERT_OPEN' },
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 2_000_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
      },
      revocationHistory: [],
    },
  });
  assert.equal(evaluatePayment70Milestone(fullyPaid, '2026-05-20').isUrgentOpen, false);
  assert.equal(evaluatePayment70Milestone(fullyPaid, '2026-05-20').isMilestoneReached, false);

  // 1b. PAYMENT_2 marked received
  const stage2Paid = makeProject({
    payment70Workflow: { status: 'ACCOUNTANT_CONFIRMED' },
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 600_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: true, actualAmount: 800_000_000 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
      },
      revocationHistory: [],
    },
  });
  assert.equal(evaluatePayment70Milestone(stage2Paid, '2026-05-20').isUrgentOpen, false);

  // 1c. SETTLEMENT marked received
  const settlementPaid = makeProject({
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 600_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: true, actualAmount: 1_300_000_000 },
      },
      revocationHistory: [],
    },
  });
  assert.equal(evaluatePayment70Milestone(settlementPaid, '2026-05-20').isUrgentOpen, false);

  // 1d. Project COMPLETED (even with unpaid PAYMENT_2 and stale workflow)
  const completedProj = makeProject({
    stage: 'COMPLETED',
    handoverAccepted: true,
    payment70Workflow: { status: 'ALERT_OPEN' },
  });
  assert.equal(evaluatePayment70Milestone(completedProj, '2026-05-20').isUrgentOpen, false);
  const alertsCompleted = evaluateOverviewTabAlerts(completedProj, Date.now(), '2026-05-20', superAdmin);
  assert.equal(alertsCompleted.some((a) => a.id === 'ov-payment-70'), false);
});

test('Rule 2: 2-stage contract (Acecook Hưng Yên: 30% Advance 1 + 0% Stage 2 + 70% Settlement) NEVER shows 70% alert during construction', () => {
  const acecookRunning = makeProject({
    name: 'Acecook Hưng Yên',
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 0,
      warrantyMode: 'CASH_RETENTION',
    },
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Thi công nhà xưởng',
        plannedStart: '2026-01-01',
        plannedEnd: '2026-06-30',
        plannedProgress: 85,
        actualProgress: 85,
        assigneeRole: 'PM',
      },
    ],
  });

  const eval70 = evaluatePayment70Milestone(acecookRunning, '2026-06-01');
  assert.equal(eval70.hasIntermediatePayment2, false);
  assert.equal(eval70.isMilestoneReached, false);
  assert.equal(eval70.isUrgentOpen, false);

  // Also should NOT trigger settlement reminder while progress < 100% and not handed over
  const settleRemRunning = evaluateTwoStageSettlementReminder(acecookRunning, '2026-06-01');
  assert.equal(settleRemRunning.shouldRemind, false);

  const alertsRunning = evaluateOverviewTabAlerts(acecookRunning, Date.now(), '2026-06-01', superAdmin);
  assert.equal(alertsRunning.some((a) => a.id === 'ov-payment-70'), false);
  assert.equal(alertsRunning.some((a) => a.id === 'ov-settlement-ready'), false);
});

test('Rule 2: 2-stage contract triggers ONLY Settlement reminder at 100% progress or handover, and hides it once SETTLEMENT is received', () => {
  const acecookAt100 = makeProject({
    name: 'Acecook Hưng Yên',
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 0,
      warrantyMode: 'CASH_RETENTION',
    },
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1.1',
        name: 'Thi công nhà xưởng',
        plannedStart: '2026-01-01',
        plannedEnd: '2026-06-30',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'PM',
      },
    ],
  });

  // Still NEVER shows 70% alert
  assert.equal(evaluatePayment70Milestone(acecookAt100, '2026-06-25').isUrgentOpen, false);

  // Shows Settlement reminder
  const rem = evaluateTwoStageSettlementReminder(acecookAt100, '2026-06-25');
  assert.equal(rem.shouldRemind, true);
  assert.equal(rem.remainingAmount, 1_400_000_000);

  const alertsAt100 = evaluateOverviewTabAlerts(acecookAt100, Date.now(), '2026-06-25', superAdmin);
  assert.equal(alertsAt100.some((a) => a.id === 'ov-payment-70'), false);
  assert.equal(alertsAt100.some((a) => a.id === 'ov-settlement-ready'), true);

  // Once SETTLEMENT is received -> settlement reminder also hides
  const acecookSettled = makeProject({
    ...acecookAt100,
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 600_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: true, actualAmount: 1_300_000_000 },
      },
      revocationHistory: [],
    },
  });
  assert.equal(evaluateTwoStageSettlementReminder(acecookSettled, '2026-06-25').shouldRemind, false);
});

test('Rule 2: 3-stage project suppresses 70% alert when totalReceivedFromClient >= cumulative stage 2 target even if PAYMENT_2 checkbox is unticked', () => {
  const paidCumulative = makeProject({
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 40,
      warrantyMode: 'CASH_RETENTION',
    },
    clientPaymentTracking: {
      stages: {
        // CĐT chuyển luôn 1.4 tỷ ở đợt 1 (>= mốc lũy kế đợt 2 là 30%+40% = 1.4 tỷ)
        ADVANCE_1: { stage: 'ADVANCE_1', received: true, actualAmount: 1_400_000_000 },
        PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
        SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
      },
      revocationHistory: [],
    },
  });

  const res = evaluatePayment70Milestone(paidCumulative, '2026-05-20');
  assert.equal(res.isUrgentOpen, false);
  assert.equal(res.isMilestoneReached, false);
});
