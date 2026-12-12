import { Kt02Entry, Project } from '../types/nikkoh';
import { ClientPaymentScheduleSummary } from './clientPayments';
import { Kt02ProjectSummary } from './kt02';
import {
  calculateProjectFinancials,
  isExpensePaidFromSiteAdvance,
  ProjectFinancialsSummary,
} from './projectFinancials';

export { isExpensePaidFromSiteAdvance };

export interface RevenueBarSegment {
  key: 'ADVANCE_1' | 'PAYMENT_2' | 'FINAL' | 'DEDUCTION';
  label: string;
  amount: number;
  rawPercent: number;
  widthPercent: number;
  isDeduction?: boolean;
  displayText?: string;
}

export interface ClientRevenueBarModel {
  totalContractValue: number;
  totalReceived: number;
  totalDeductions: number;
  totalSettledWithClient: number;
  filledWidthPercent: number;
  remainingPercent: number;
  segments: RevenueBarSegment[];
}

export type BudgetLabelLayoutMode =
  | 'EMPTY'
  | 'SEPARATE'
  | 'BELOW_BAR'
  | 'COMBINED_OVERLAY'
  | 'OUTSIDE_RIGHT';

export interface BudgetUsageBarModel {
  totalBudget: number;
  actualSpent: number;
  projectedPayable: number;
  totalCommittedSpend: number;
  actualRawPercent: number;
  projectedRawPercent: number;
  totalUtilizationPercent: number;
  actualWidthPercent: number;
  projectedWidthPercent: number;
  totalFillPercent: number;
  remainingBudgetPercent: number;
  isOverBudget: boolean;
  overBudgetAmount: number;
  actualLabelText: string;
  projectedLabelText: string;
  labelLayoutMode: BudgetLabelLayoutMode;
}

export interface VerifiedProjectSpendSummary {
  actualSpent: number;
  projectedPayable: number;
  totalCommittedSpend: number;
  kt02Paid: number;
  kt02Remaining: number;
  kt02ActiveBaselineTotal: number;
  validOtherExpensesActualPaid: number;
  activeKt02Count: number;
  kt02Totals: Kt02ProjectSummary;
  financials: ProjectFinancialsSummary;
}

export function formatBarVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} đ`;
}

/**
 * Nguồn dữ liệu tài chính duy nhất (Single Source of Truth) cho cả:
 * - Thanh biểu đồ `DỰ TOÁN CHI` ở đầu Tab Chi phí & Công nợ
 * - Thanh `TỔNG CỘNG KT-02` ở đáy bảng KT-02
 * - Khớp 100% từng đồng với `calculateProjectFinancials(project)` trên Tab Tổng quan, Quỹ thưởng & Dashboard.
 */
export function computeVerifiedProjectSpendSummary(
  kt02Entries: Kt02Entry[],
  project: Project
): VerifiedProjectSpendSummary {
  const financials = calculateProjectFinancials(project, {
    kt02EntriesOverride: kt02Entries,
  });

  return {
    actualSpent: financials.totalActualSpent,
    projectedPayable: financials.totalProjectedPayable,
    totalCommittedSpend: financials.totalCommittedSpend,
    kt02Paid: financials.group1PoActualPaid,
    kt02Remaining: financials.group1PoProjectedPayable,
    kt02ActiveBaselineTotal: financials.group1PoCommitted,
    validOtherExpensesActualPaid: financials.validOtherExpensesActualPaid,
    activeKt02Count: financials.activeKt02Count,
    kt02Totals: financials.kt02Totals,
    financials,
  };
}

export function computeClientRevenueBarModel(
  summary: Pick<ClientPaymentScheduleSummary, 'effectiveContractValue' | 'stages' | 'warrantyRow'> &
    Partial<Pick<ClientPaymentScheduleSummary, 'totalSettlementDeductions'>>
): ClientRevenueBarModel {
  const totalContractValue = Math.max(0, Math.round(summary.effectiveContractValue || 0));

  const stage1 = summary.stages.find((s) => s.stage === 'ADVANCE_1');
  const stage2 = summary.stages.find((s) => s.stage === 'PAYMENT_2');
  const stage3 = summary.stages.find((s) => s.stage === 'SETTLEMENT');
  const warrantyRecoveredAmount = summary.warrantyRow.recovered
    ? Math.max(0, Math.round(summary.warrantyRow.recoveredAmount || 0))
    : 0;
  const totalDeductions = Math.max(0, Math.round(summary.totalSettlementDeductions || 0));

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
    isDeduction?: boolean;
    displayText?: string;
  }> = [];

  if (stage1?.received && stage1.actualAmount > 0) {
    rawSegments.push({
      key: 'ADVANCE_1',
      label: 'Đợt 1 (Tạm ứng)',
      amount: Math.round(stage1.actualAmount),
    });
  }

  if (stage2?.received && stage2.actualAmount > 0) {
    rawSegments.push({
      key: 'PAYMENT_2',
      label: hasStage3 ? 'Đợt 2 (Thanh toán lần 2)' : 'Đợt 2 (Đợt cuối)',
      amount: Math.round(stage2.actualAmount),
    });
  }

  const stage3Amount = stage3?.received ? Math.max(0, Math.round(stage3.actualAmount || 0)) : 0;
  const finalAmount = stage3Amount + warrantyRecoveredAmount;
  if (finalAmount > 0) {
    rawSegments.push({
      key: 'FINAL',
      label: stage3Amount > 0 ? 'Đợt cuối (Quyết toán)' : 'Thu hồi bảo hành',
      amount: finalAmount,
    });
  }

  const totalReceived = rawSegments.reduce((sum, item) => sum + item.amount, 0);

  // Cộng thêm khoản Khấu trừ / Bù trừ CĐT vào tổng đã tất toán với Chủ đầu tư
  if (totalDeductions > 0) {
    rawSegments.push({
      key: 'DEDUCTION',
      label: 'Khấu trừ / Bù trừ CĐT',
      amount: totalDeductions,
      isDeduction: true,
      displayText: `Bù trừ: -${formatBarVnd(totalDeductions)}`,
    });
  }

  const totalSettledWithClient = totalReceived + totalDeductions;

  if (rawSegments.length === 0) {
    return {
      totalContractValue,
      totalReceived: 0,
      totalDeductions: 0,
      totalSettledWithClient: 0,
      filledWidthPercent: 0,
      remainingPercent: 100,
      segments: [],
    };
  }

  const isFullySettled =
    totalContractValue > 0 && totalSettledWithClient >= totalContractValue;

  const withRawPct = rawSegments.map((seg) => ({
    ...seg,
    rawPercent:
      totalContractValue > 0
        ? (seg.amount / totalContractValue) * 100
        : totalSettledWithClient > 0
        ? (seg.amount / totalSettledWithClient) * 100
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
    isDeduction: seg.isDeduction,
    displayText: seg.displayText,
  }));

  const computedFill = Math.min(
    100,
    Math.max(
      0,
      segments.reduce((sum, seg) => sum + seg.widthPercent, 0)
    )
  );
  const filledWidthPercent = isFullySettled ? 100 : computedFill;

  return {
    totalContractValue,
    totalReceived,
    totalDeductions,
    totalSettledWithClient,
    filledWidthPercent,
    remainingPercent: Math.max(0, 100 - filledWidthPercent),
    segments,
  };
}

export function computeBudgetUsageBarModel(params: {
  totalBudget: number;
  actualSpent: number;
  projectedPayable?: number;
  totalCommittedSpend?: number;
}): BudgetUsageBarModel {
  const totalBudget = Math.max(0, Math.round(params.totalBudget || 0));
  const actualSpent = Math.max(0, Math.round(params.actualSpent || 0));
  const hasExplicitCommitted =
    typeof params.totalCommittedSpend === 'number' &&
    Number.isFinite(params.totalCommittedSpend);
  const totalCommittedSpend = hasExplicitCommitted
    ? Math.max(actualSpent, Math.round(params.totalCommittedSpend!))
    : actualSpent + Math.max(0, Math.round(params.projectedPayable || 0));
  // Luôn áp dụng công thức đối trừ tổng thể: Dự chi = Math.max(0, Tổng Cam Kết Chi - Thực chi)
  const projectedPayable = Math.max(0, totalCommittedSpend - actualSpent);

  let actualRawPercent = 0;
  let projectedRawPercent = 0;
  let totalUtilizationPercent = 0;
  let isOverBudget = false;

  if (totalBudget > 0) {
    actualRawPercent = (actualSpent / totalBudget) * 100;
    projectedRawPercent = (projectedPayable / totalBudget) * 100;
    totalUtilizationPercent = (totalCommittedSpend / totalBudget) * 100;
    isOverBudget = totalCommittedSpend > totalBudget;
  } else if (totalCommittedSpend > 0) {
    actualRawPercent = (actualSpent / totalCommittedSpend) * 100;
    projectedRawPercent = (projectedPayable / totalCommittedSpend) * 100;
    totalUtilizationPercent = 100;
    isOverBudget = true;
  }

  const overBudgetAmount = isOverBudget ? Math.max(0, totalCommittedSpend - totalBudget) : 0;

  let actualWidthPercent = 0;
  let projectedWidthPercent = 0;
  if (totalCommittedSpend > 0) {
    const rawSum = actualRawPercent + projectedRawPercent;
    const scale = rawSum > 100 ? 100 / rawSum : 1;
    actualWidthPercent = Math.max(0, actualRawPercent * scale);
    projectedWidthPercent = Math.max(0, projectedRawPercent * scale);
  }

  const totalFillPercent = Math.min(100, Math.max(0, actualWidthPercent + projectedWidthPercent));
  const remainingBudgetPercent = Math.max(0, 100 - totalFillPercent);

  const actualLabelText = `Thực chi: ${formatBarVnd(actualSpent)}`;
  const projectedLabelText = `Dự chi: ${formatBarVnd(projectedPayable)}`;

  const hasActual = actualSpent > 0;
  const hasProjected = projectedPayable > 0;
  let labelLayoutMode: BudgetLabelLayoutMode;

  if (!hasActual && !hasProjected) {
    labelLayoutMode = 'EMPTY';
  } else if (hasActual && hasProjected) {
    // Chỉ đặt nhãn trực tiếp bên trong từng dải màu khi CẢ 2 vùng đủ rộng (>= 38%) để hiển thị trọn vẹn không bị cắt dấu `...`;
    // khi bất kỳ vùng nào hẹp (< 38%, bao gồm < 28%), đẩy nhãn đầy đủ xuống dải chú thích sạch ngay dưới thanh bar.
    labelLayoutMode =
      actualWidthPercent >= 38 && projectedWidthPercent >= 38
        ? 'SEPARATE'
        : 'BELOW_BAR';
  } else {
    // Chỉ có Thực chi hoặc chỉ có Dự chi
    const singleWidth = hasActual ? actualWidthPercent : projectedWidthPercent;
    labelLayoutMode = singleWidth >= 38 ? 'SEPARATE' : 'BELOW_BAR';
  }

  return {
    totalBudget,
    actualSpent,
    projectedPayable,
    totalCommittedSpend,
    actualRawPercent: Math.round(actualRawPercent * 10) / 10,
    projectedRawPercent: Math.round(projectedRawPercent * 10) / 10,
    totalUtilizationPercent: Math.round(totalUtilizationPercent * 10) / 10,
    actualWidthPercent,
    projectedWidthPercent,
    totalFillPercent,
    remainingBudgetPercent,
    isOverBudget,
    overBudgetAmount,
    actualLabelText,
    projectedLabelText,
    labelLayoutMode,
  };
}
