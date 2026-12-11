import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBudgetUsageBarModel,
  computeClientRevenueBarModel,
  formatBarVnd,
} from './expenseSummaryBars';

test('formatBarVnd formats Vietnamese currency cleanly with đ suffix', () => {
  assert.equal(formatBarVnd(357470000), '357.470.000 đ');
  assert.equal(formatBarVnd(0), '0 đ');
});

test('Client revenue bar splits 3-stage contract into orange, amber, and lime segments', () => {
  const model = computeClientRevenueBarModel({
    effectiveContractValue: 1_000_000_000,
    stages: [
      {
        stage: 'ADVANCE_1',
        label: 'Tạm ứng lần 1',
        percent: 30,
        expectedAmount: 300_000_000,
        received: true,
        actualAmount: 300_000_000,
      },
      {
        stage: 'PAYMENT_2',
        label: 'Thanh toán lần 2',
        percent: 40,
        expectedAmount: 400_000_000,
        received: true,
        actualAmount: 400_000_000,
      },
      {
        stage: 'SETTLEMENT',
        label: 'Thanh toán Quyết toán',
        percent: 30,
        expectedAmount: 300_000_000,
        received: false,
        actualAmount: 0,
      },
    ],
    warrantyRow: {
      percent: 0,
      expectedRetentionAmount: 0,
      recovered: false,
      recoveredAmount: 0,
      guaranteeDaysRemaining: null,
      guaranteeStatus: 'NOT_APPLICABLE',
      shouldShowGuaranteeExpiryAlert: false,
      shouldDispatchGuaranteeExpiryNotification: false,
      guaranteeAlertMessage: '',
    },
  });

  assert.equal(model.segments.length, 2);
  assert.equal(model.segments[0].tone, 'ORANGE');
  assert.equal(model.segments[0].widthPercent, 30);
  assert.equal(model.segments[1].tone, 'AMBER');
  assert.equal(model.segments[1].widthPercent, 40);
  assert.equal(model.remainingPercent, 30);
});

test('Client revenue bar renders 2-stage contract final payment in lime green', () => {
  const model = computeClientRevenueBarModel({
    effectiveContractValue: 500_000_000,
    stages: [
      {
        stage: 'ADVANCE_1',
        label: 'Tạm ứng lần 1',
        percent: 30,
        expectedAmount: 150_000_000,
        received: true,
        actualAmount: 150_000_000,
      },
      {
        stage: 'PAYMENT_2',
        label: 'Thanh toán lần 2',
        percent: 70,
        expectedAmount: 350_000_000,
        received: true,
        actualAmount: 350_000_000,
      },
      {
        stage: 'SETTLEMENT',
        label: 'Thanh toán Quyết toán',
        percent: 0,
        expectedAmount: 0,
        received: false,
        actualAmount: 0,
      },
    ],
    warrantyRow: {
      percent: 0,
      expectedRetentionAmount: 0,
      recovered: false,
      recoveredAmount: 0,
      guaranteeDaysRemaining: null,
      guaranteeStatus: 'NOT_APPLICABLE',
      shouldShowGuaranteeExpiryAlert: false,
      shouldDispatchGuaranteeExpiryNotification: false,
      guaranteeAlertMessage: '',
    },
  });

  assert.equal(model.segments.length, 2);
  assert.equal(model.segments[0].tone, 'ORANGE');
  assert.equal(model.segments[1].tone, 'LIME');
  assert.equal(model.segments[1].widthPercent, 70);
  assert.equal(model.remainingPercent, 0);
});

test('Budget usage bar applies exact color thresholds: <75% lime, 75-95% amber, 95-100% orange, >100% red', () => {
  const safe = computeBudgetUsageBarModel({
    totalBudget: 100_000_000,
    totalActualPaid: 40_000_000,
    totalPayableDebt: 34_000_000,
  });
  assert.equal(safe.tone, 'SAFE');
  assert.equal(safe.fillWidthPercent, 74);
  assert.equal(safe.isOverBudget, false);
  assert.match(safe.barClassName, /bg-lime-500/);

  const warning = computeBudgetUsageBarModel({
    totalBudget: 100_000_000,
    totalActualPaid: 50_000_000,
    totalPayableDebt: 25_000_000,
  });
  assert.equal(warning.tone, 'WARNING');
  assert.equal(warning.fillWidthPercent, 75);
  assert.match(warning.barClassName, /bg-amber-400/);

  const critical = computeBudgetUsageBarModel({
    totalBudget: 100_000_000,
    totalActualPaid: 60_000_000,
    totalPayableDebt: 36_000_000,
  });
  assert.equal(critical.tone, 'CRITICAL');
  assert.equal(critical.fillWidthPercent, 96);
  assert.match(critical.barClassName, /bg-orange-500/);

  const over = computeBudgetUsageBarModel({
    totalBudget: 268_102_500,
    totalActualPaid: 200_000_000,
    totalPayableDebt: 95_000_000,
  });
  assert.equal(over.tone, 'OVER_BUDGET');
  assert.equal(over.isOverBudget, true);
  assert.equal(over.fillWidthPercent, 100);
  assert.equal(over.overBudgetAmount, 26_897_500);
  assert.match(over.barClassName, /bg-red-600/);
  assert.match(over.displayText, /Vượt 26\.897\.500 đ/);
});
