import { ClientPaymentScheduleSummary } from './clientPayments';

export type RevenueBarSegmentTone = 'ORANGE' | 'AMBER' | 'LIME';

export interface RevenueBarSegment {
  key: 'ADVANCE_1' | 'PAYMENT_2' | 'FINAL';
  label: string;
  amount: number;
  rawPercent: number;
  widthPercent: number;
  tone: RevenueBarSegmentTone;
  className: string;
}

export interface ClientRevenueBarModel {
  totalContractValue: number;
  totalReceived: number;
  remainingPercent: number;
  segments: RevenueBarSegment[];
}

export type BudgetBarTone = 'SAFE' | 'WARNING' | 'CRITICAL' | 'OVER_BUDGET';

export interface BudgetUsageBarModel {
  totalBudget: number;
  totalActualPaid: number;
  totalPayableDebt: number;
  totalCommittedSpend: number;
  utilizationPercent: number;
  fillWidthPercent: number;
  isOverBudget: boolean;
  overBudgetAmount: number;
  tone: BudgetBarTone;
  barClassName: string;
  displayText: string;
  placeLabelOutsideBar: boolean;
}

export function formatBarVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} đ`;
}

const REVENUE_TONE_CLASSES: Record<RevenueBarSegmentTone, string> = {
  ORANGE: 'bg-orange-500 text-white font-bold',
  AMBER: 'bg-amber-400 text-slate-900 font-bold',
  LIME: 'bg-lime-500 text-slate-950 font-bold',
};

export function computeClientRevenueBarModel(
  summary: Pick<ClientPaymentScheduleSummary, 'effectiveContractValue' | 'stages' | 'warrantyRow'>
): ClientRevenueBarModel {
  const totalContractValue = Math.max(0, Math.round(summary.effectiveContractValue || 0));

  const stage1 = summary.stages.find((s) => s.stage === 'ADVANCE_1');
  const stage2 = summary.stages.find((s) => s.stage === 'PAYMENT_2');
  const stage3 = summary.stages.find((s) => s.stage === 'SETTLEMENT');
  const warrantyRecoveredAmount = summary.warrantyRow.recovered
    ? Math.max(0, Math.round(summary.warrantyRow.recoveredAmount || 0))
    : 0;

  // Determine whether the contract has a 3rd/final stage distinct from PAYMENT_2
  const hasStage3 = Boolean(
    (stage3 &&
      (stage3.percent > 0 ||
        stage3.expectedAmount > 0 ||
        (stage3.received && stage3.actualAmount > 0))) ||
      warrantyRecoveredAmount > 0
  );

  const rawSegments: Array<{
    key: RevenueBarSegment['key'];
    label: string;
    amount: number;
    tone: RevenueBarSegmentTone;
  }> = [];

  if (stage1?.received && stage1.actualAmount > 0) {
    rawSegments.push({
      key: 'ADVANCE_1',
      label: 'Đợt 1 (Tạm ứng)',
      amount: Math.round(stage1.actualAmount),
      tone: 'ORANGE',
    });
  }

  if (stage2?.received && stage2.actualAmount > 0) {
    const isFinalTwoStage = !hasStage3;
    rawSegments.push({
      key: 'PAYMENT_2',
      label: isFinalTwoStage ? 'Đợt 2 (Đợt cuối)' : 'Đợt 2 (Thanh toán lần 2)',
      amount: Math.round(stage2.actualAmount),
      tone: isFinalTwoStage ? 'LIME' : 'AMBER',
    });
  }

  const stage3Amount = stage3?.received ? Math.max(0, Math.round(stage3.actualAmount || 0)) : 0;
  const finalAmount = stage3Amount + warrantyRecoveredAmount;
  if (finalAmount > 0) {
    rawSegments.push({
      key: 'FINAL',
      label: stage3Amount > 0 ? 'Đợt cuối (Quyết toán)' : 'Thu hồi bảo hành',
      amount: finalAmount,
      tone: 'LIME',
    });
  }

  const totalReceived = rawSegments.reduce((sum, item) => sum + item.amount, 0);

  if (rawSegments.length === 0) {
    return {
      totalContractValue,
      totalReceived: 0,
      remainingPercent: 100,
      segments: [],
    };
  }

  const withRawPct = rawSegments.map((seg) => ({
    ...seg,
    rawPercent:
      totalContractValue > 0
        ? (seg.amount / totalContractValue) * 100
        : totalReceived > 0
        ? (seg.amount / totalReceived) * 100
        : 0,
  }));

  const rawTotalPercent = withRawPct.reduce((sum, seg) => sum + seg.rawPercent, 0);
  const scale = rawTotalPercent > 100 ? 100 / rawTotalPercent : 1;

  const segments: RevenueBarSegment[] = withRawPct.map((seg) => ({
    key: seg.key,
    label: seg.label,
    amount: seg.amount,
    rawPercent: Math.round(seg.rawPercent * 10) / 10,
    widthPercent: Math.max(0, seg.rawPercent * scale),
    tone: seg.tone,
    className: REVENUE_TONE_CLASSES[seg.tone],
  }));

  const totalWidth = segments.reduce((sum, seg) => sum + seg.widthPercent, 0);

  return {
    totalContractValue,
    totalReceived,
    remainingPercent: Math.max(0, 100 - totalWidth),
    segments,
  };
}

export function computeBudgetUsageBarModel(params: {
  totalBudget: number;
  totalActualPaid: number;
  totalPayableDebt: number;
}): BudgetUsageBarModel {
  const totalBudget = Math.max(0, Math.round(params.totalBudget || 0));
  const totalActualPaid = Math.max(0, Math.round(params.totalActualPaid || 0));
  const totalPayableDebt = Math.max(0, Math.round(params.totalPayableDebt || 0));
  const totalCommittedSpend = totalActualPaid + totalPayableDebt;

  let utilizationPercent = 0;
  let isOverBudget = false;
  if (totalBudget > 0) {
    utilizationPercent = (totalCommittedSpend / totalBudget) * 100;
    isOverBudget = totalCommittedSpend > totalBudget;
  } else if (totalCommittedSpend > 0) {
    utilizationPercent = 100;
    isOverBudget = true;
  }

  const overBudgetAmount = isOverBudget ? Math.max(0, totalCommittedSpend - totalBudget) : 0;
  const fillWidthPercent = isOverBudget
    ? 100
    : Math.min(100, Math.max(0, utilizationPercent));

  let tone: BudgetBarTone;
  let barClassName: string;
  if (isOverBudget) {
    tone = 'OVER_BUDGET';
    barClassName = 'bg-red-600 text-white font-bold';
  } else if (utilizationPercent >= 95) {
    tone = 'CRITICAL';
    barClassName = 'bg-orange-500 text-white font-bold';
  } else if (utilizationPercent >= 75) {
    tone = 'WARNING';
    barClassName = 'bg-amber-400 text-slate-900 font-bold';
  } else {
    tone = 'SAFE';
    barClassName = 'bg-lime-500 text-slate-950 font-bold';
  }

  const displayText = isOverBudget
    ? `${formatBarVnd(totalCommittedSpend)} (Vượt ${formatBarVnd(overBudgetAmount)})`
    : formatBarVnd(totalCommittedSpend);

  return {
    totalBudget,
    totalActualPaid,
    totalPayableDebt,
    totalCommittedSpend,
    utilizationPercent: Math.round(utilizationPercent * 10) / 10,
    fillWidthPercent,
    isOverBudget,
    overBudgetAmount,
    tone,
    barClassName,
    displayText,
    placeLabelOutsideBar: totalCommittedSpend > 0 && !isOverBudget && fillWidthPercent < 24,
  };
}
