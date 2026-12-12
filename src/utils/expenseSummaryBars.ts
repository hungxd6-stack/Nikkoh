import { ExpenseItem, Kt02Entry, Project } from '../types/nikkoh';
import { calculateExpenseAfterTax, isExpenseApproved } from './calculations';
import { ClientPaymentScheduleSummary } from './clientPayments';
import {
  computeKt02ProjectTotals,
  getActiveDeduplicatedKt02Entries,
  Kt02ProjectSummary,
} from './kt02';
import {
  getOpenAdvanceExpenseIds,
  syncConstructionAdvancesToSiteAdvances,
} from './siteSupervisorWorkflow';

export interface RevenueBarSegment {
  key: 'ADVANCE_1' | 'PAYMENT_2' | 'FINAL';
  label: string;
  amount: number;
  rawPercent: number;
  widthPercent: number;
}

export interface ClientRevenueBarModel {
  totalContractValue: number;
  totalReceived: number;
  filledWidthPercent: number;
  remainingPercent: number;
  segments: RevenueBarSegment[];
}

export type BudgetLabelLayoutMode =
  | 'EMPTY'
  | 'SEPARATE'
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
}

export function formatBarVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} đ`;
}

function normalizeVn(input: string | undefined): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Nhận diện khoản chi lẻ ghi nhận "Chi từ nguồn tạm ứng công trường"
 * để không cộng đúp vào Thực chi (vì đã tính ở khoản tạm ứng gốc).
 */
export function isExpensePaidFromSiteAdvance(
  expense: Pick<ExpenseItem, 'description' | 'note' | 'category'> & {
    isPaidFromAdvance?: boolean;
    linkedAdvanceId?: string;
  }
): boolean {
  if (expense.isPaidFromAdvance || expense.linkedAdvanceId) {
    return true;
  }
  const combined = normalizeVn(
    `${expense.description || ''} ${expense.note || ''} ${expense.category || ''}`
  );
  return (
    combined.includes('chi tu nguon tam ung cong truong') ||
    combined.includes('chi tu tam ung cong truong') ||
    combined.includes('nguon tam ung cong truong') ||
    combined.includes('tu nguon tam ung')
  );
}

/**
 * Nguồn dữ liệu tài chính duy nhất (Single Source of Truth) cho cả:
 * - Thanh biểu đồ `DỰ TOÁN CHI` ở đầu Tab Chi phí & Công nợ
 * - Thanh `TỔNG CỘNG KT-02` ở đáy bảng KT-02
 *
 * Quy tắc tính chuẩn xác từ các dòng hợp lệ đang hiển thị trên bảng KT-02:
 * 1. Loại bỏ toàn bộ dòng CANCELLED / Đã hủy bỏ / DELETED / TRANSFERRED_OUT và dòng chi từ nguồn tạm ứng công trường.
 * 2. Tổng Cam Kết Chi (HĐ / Quyết toán) = Tổng cột [Giá trị HĐ / Quyết toán] của các dòng KT-02 hợp lệ.
 * 3. Thực chi (Đã thanh toán thực tế) = Tổng cột [Đã thanh toán] của chính các dòng KT-02 hợp lệ đó (không cộng đúp project.expenses).
 * 4. Dự chi (Công nợ còn phải trả) = Math.max(0, Tổng Cam Kết Chi - Thực chi) -> luôn đảm bảo Thực chi + Dự chi === 100% Tổng Cam Kết Chi.
 */
export function computeVerifiedProjectSpendSummary(
  kt02Entries: Kt02Entry[],
  project: Project
): VerifiedProjectSpendSummary {
  const activeKt02 = getActiveDeduplicatedKt02Entries(kt02Entries, project);
  const kt02Totals = computeKt02ProjectTotals(kt02Entries, project);

  const activeKt02IdSet = new Set(activeKt02.map((e) => e.id));
  const openAdvanceExpenseIds = getOpenAdvanceExpenseIds(project);
  const advances = syncConstructionAdvancesToSiteAdvances(project);

  // Chỉ dùng riêng cho mục phụ "Chi phí nội bộ (Không qua PO) & Hoàn ứng ngoài PO" bên dưới, KHÔNG cộng vào thanh DỰ TOÁN CHI
  const advanceExpenseIdsDuplicatedInKt02 = new Set<string>();
  for (const adv of advances) {
    if (adv.sourceKt02EntryId && activeKt02IdSet.has(adv.sourceKt02EntryId)) {
      if (adv.linkedExpenseId) advanceExpenseIdsDuplicatedInKt02.add(adv.linkedExpenseId);
      if (adv.sourceExpenseId) advanceExpenseIdsDuplicatedInKt02.add(adv.sourceExpenseId);
    }
  }

  const validOtherExpensesActualPaid = (project.expenses ?? [])
    .filter((exp) => {
      if (!isExpenseApproved(exp)) return false;
      const wf = String(exp.workflowStatus ?? '').trim().toUpperCase();
      if (wf === 'CANCELLED' || wf === 'REJECTED') return false;
      if (openAdvanceExpenseIds.has(exp.id)) return false;
      if (advanceExpenseIdsDuplicatedInKt02.has(exp.id)) return false;
      if (isExpensePaidFromSiteAdvance(exp)) return false;
      return true;
    })
    .reduce((sum, exp) => sum + calculateExpenseAfterTax(exp), 0);

  const kt02ActiveBaselineTotal = Math.max(0, Math.round(kt02Totals.totalEffectiveBaseline));
  const actualSpent = Math.max(0, Math.round(kt02Totals.totalPaid));
  const projectedPayable = Math.max(0, kt02ActiveBaselineTotal - actualSpent);
  const totalCommittedSpend = actualSpent + projectedPayable;

  return {
    actualSpent,
    projectedPayable,
    totalCommittedSpend,
    kt02Paid: actualSpent,
    kt02Remaining: projectedPayable,
    kt02ActiveBaselineTotal,
    validOtherExpensesActualPaid: Math.max(0, Math.round(validOtherExpensesActualPaid)),
    activeKt02Count: activeKt02.length,
    kt02Totals,
  };
}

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

  if (rawSegments.length === 0) {
    return {
      totalContractValue,
      totalReceived: 0,
      filledWidthPercent: 0,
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
  }));

  const filledWidthPercent = Math.min(
    100,
    Math.max(
      0,
      segments.reduce((sum, seg) => sum + seg.widthPercent, 0)
    )
  );

  return {
    totalContractValue,
    totalReceived,
    filledWidthPercent,
    remainingPercent: Math.max(0, 100 - filledWidthPercent),
    segments,
  };
}

export function computeBudgetUsageBarModel(params: {
  totalBudget: number;
  actualSpent: number;
  projectedPayable: number;
}): BudgetUsageBarModel {
  const totalBudget = Math.max(0, Math.round(params.totalBudget || 0));
  const actualSpent = Math.max(0, Math.round(params.actualSpent || 0));
  const projectedPayable = Math.max(0, Math.round(params.projectedPayable || 0));
  const totalCommittedSpend = actualSpent + projectedPayable;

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
    // Hiển thị tách trực tiếp trong từng vùng màu nếu cả 2 vùng đều đủ rộng (>= 28%);
    // nếu một vùng quá hẹp thì trải gọn 2 nhãn tách biệt trên lớp overlay toàn thanh để không cắt chữ
    labelLayoutMode =
      actualWidthPercent >= 28 && projectedWidthPercent >= 28
        ? 'SEPARATE'
        : 'COMBINED_OVERLAY';
  } else {
    // Chỉ có Thực chi hoặc chỉ có Dự chi
    const singleWidth = hasActual ? actualWidthPercent : projectedWidthPercent;
    labelLayoutMode = singleWidth >= 28 ? 'SEPARATE' : 'OUTSIDE_RIGHT';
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
