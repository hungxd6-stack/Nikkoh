import {
  ClientPaymentTerms,
  ClientSettlementAddendum,
  ExpenseItem,
  Kt02Entry,
  Project,
  ProjectRevenueBonusConfig,
  RevenueBonusBasis,
} from '../types/nikkoh';
import {
  computeKt02ProjectTotals,
  getActiveDeduplicatedKt02Entries,
  Kt02ProjectSummary,
  syncContractorsToKt02Entries,
} from './kt02';
import {
  computeAdvanceReconciliation,
  syncConstructionAdvancesToSiteAdvances,
} from './siteSupervisorWorkflow';

// ============================================================================
// CORE FINANCIAL PRIMITIVES (ZERO CIRCULAR IMPORTS)
// ============================================================================

function normalizeNonNegativeVnd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function normalizePercentage(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * 100) / 100;
}

function normalizeVnText(input: string | undefined): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function calculateExpenseAfterTax(
  item: Pick<ExpenseItem, 'preTaxAmount' | 'vatPercent' | 'tncnPercent'>
): number {
  const vatAmount = item.preTaxAmount * (item.vatPercent / 100);
  const tncnAmount = item.preTaxAmount * (item.tncnPercent / 100);
  return Math.round(item.preTaxAmount + vatAmount + tncnAmount);
}

export function sanitizeSettlementAddenda(
  items?: ClientSettlementAddendum[] | null
): ClientSettlementAddendum[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return items
    .map((item, idx) => ({
      id: item.id?.trim() || `csa-${idx + 1}`,
      addendumNumber: (item.addendumNumber ?? '').trim(),
      amount: Number.isFinite(Number(item.amount)) ? Math.round(Number(item.amount)) : 0,
      note: item.note?.trim() || undefined,
    }))
    .filter((item) => item.addendumNumber.length > 0 || item.amount !== 0);
}

export interface ClientSettlementBreakdown {
  /** (1) Giá trị Hợp đồng gốc đã ký (Đã gồm VAT + contractVariations nếu có) */
  originalContractValue: number;
  /** (2) Giá trị Nghiệm thu thực tế theo khối lượng HĐ gốc (VNĐ) */
  actualOriginalContractValue: number;
  /** Chênh lệch Tăng/Giảm (2) - (1) */
  originalContractVariance: number;
  /** (3) Các Phụ lục Hợp đồng phát sinh tăng (+) / giảm (-) */
  settlementAddenda: ClientSettlementAddendum[];
  /** Tổng giá trị các Phụ lục Hợp đồng (3) */
  totalAddendaAmount: number;
  /** (4) Tổng Giá trị Quyết toán CĐT cuối cùng = (2) + (3) */
  finalSettlementValue: number;
  /** Tổng chênh lệch (4) - (1) */
  totalVariance: number;
  /** True nếu có điều chỉnh nghiệm thu (2) khác (1) hoặc có Phụ lục (3) */
  hasSettlementAdjustment: boolean;
}

export function computeClientSettlementBreakdown(
  originalContractValueRaw: number,
  terms?: Pick<
    ClientPaymentTerms,
    'actualOriginalContractValue' | 'settlementAddenda' | 'actualSettlementValue'
  > | null
): ClientSettlementBreakdown {
  const originalContractValue = Math.max(0, Math.round(Number(originalContractValueRaw) || 0));
  const settlementAddenda = sanitizeSettlementAddenda(terms?.settlementAddenda);
  const totalAddendaAmount = settlementAddenda.reduce(
    (sum, item) => sum + Math.round(item.amount || 0),
    0
  );

  let actualOriginalContractValue = originalContractValue;
  if (
    typeof terms?.actualOriginalContractValue === 'number' &&
    Number.isFinite(terms.actualOriginalContractValue) &&
    terms.actualOriginalContractValue >= 0
  ) {
    actualOriginalContractValue = Math.round(terms.actualOriginalContractValue);
  } else if (
    settlementAddenda.length === 0 &&
    typeof terms?.actualSettlementValue === 'number' &&
    Number.isFinite(terms.actualSettlementValue) &&
    terms.actualSettlementValue > 0
  ) {
    // Tương thích ngược với dữ liệu đã lưu chỉ có actualSettlementValue
    actualOriginalContractValue = Math.round(terms.actualSettlementValue);
  }

  const finalSettlementValue = Math.max(0, actualOriginalContractValue + totalAddendaAmount);
  const originalContractVariance = actualOriginalContractValue - originalContractValue;
  const totalVariance = finalSettlementValue - originalContractValue;
  const hasSettlementAdjustment =
    actualOriginalContractValue !== originalContractValue || settlementAddenda.length > 0;

  return {
    originalContractValue,
    actualOriginalContractValue,
    originalContractVariance,
    settlementAddenda,
    totalAddendaAmount,
    finalSettlementValue,
    totalVariance,
    hasSettlementAdjustment,
  };
}

export function getOriginalContractValue(
  project: Pick<Project, 'contractValue' | 'contractVariations'>
): number {
  const variationsTotal = (project.contractVariations ?? []).reduce((sum, v) => sum + v.amount, 0);
  return project.contractValue + variationsTotal;
}

export function getEffectiveContractValue(project: Project): number {
  const original = getOriginalContractValue(project);
  return computeClientSettlementBreakdown(original, project.clientPaymentTerms).finalSettlementValue;
}

export function calculateExpectedCostBudget(
  contractValue: number,
  expectedProfitMargin: number
): number {
  const safeContract = normalizeNonNegativeVnd(contractValue);
  const safeMargin = normalizePercentage(expectedProfitMargin, 0, 100);
  return Math.round(safeContract * (1 - safeMargin / 100));
}

export function getInitialBudgetTotal(project: Project): number {
  if (project.budgetMode === 'PROFIT_TARGET') {
    return calculateExpectedCostBudget(project.contractValue, project.expectedProfitMargin);
  }
  return (
    project.estimatedSubcontractorCost +
    project.estimatedMaterialCost +
    project.managementCost +
    project.diplomaticCost
  );
}

export function isExpenseActiveRecord(item: Pick<ExpenseItem, 'recordState'>): boolean {
  return item.recordState !== 'DELETED' && item.recordState !== 'TRANSFERRED_OUT';
}

export function isExpenseApproved(
  item: Pick<ExpenseItem, 'approvalStatus' | 'workflowStatus' | 'recordState'>
): boolean {
  if (!isExpenseActiveRecord(item)) {
    return false;
  }
  if (item.workflowStatus && item.workflowStatus !== 'COMPLETED') {
    return false;
  }
  return item.approvalStatus !== 'Chờ duyệt' && item.approvalStatus !== 'Từ chối';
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
  const combined = normalizeVnText(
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
 * Nhận diện khoản thuộc Nhóm 4: Thuế TNCN & Phí hóa đơn bổ sung trên từng khoản chi ngoài.
 */
export function isTaxOrInvoiceFeeExpense(
  expense: Pick<ExpenseItem, 'category' | 'isNoPersonalTransfer' | 'linkedExpenseId'>
): boolean {
  if (
    expense.category === 'Nộp Thuế TNCN' ||
    expense.category === 'Phí xử lý hóa đơn' ||
    Boolean(expense.linkedExpenseId)
  ) {
    return true;
  }
  if (expense.category === 'Chi phí quản lý / Chi phí ngoài không hóa đơn') {
    return false;
  }
  return expense.isNoPersonalTransfer === true;
}

/**
 * Nhận diện khoản chi thuộc Nhóm 2 từ `project.expenses`:
 * - Hoàn ứng cá nhân chi trước (TH3: PERSONAL_PREPAID_REIMBURSEMENT)
 * - Khoản `[Tạm ứng đã hoàn ứng]` cũ chưa có bản ghi liên kết trong `siteAdvances`
 */
export function isOutOfPocketOrLegacySettledAdvanceExpense(
  expense: Pick<ExpenseItem, 'flowType' | 'description'>
): boolean {
  if (expense.flowType === 'PERSONAL_REIMBURSEMENT') {
    return true;
  }
  const norm = normalizeVnText(expense.description);
  return norm.startsWith('[tam ung da hoan ung]');
}

// ============================================================================
// SINGLE SOURCE OF TRUTH: calculateProjectFinancials(project)
// ============================================================================

export interface CalculateProjectFinancialsOptions {
  /** Truyền danh sách KT-02 đã sync sẵn (ví dụ trong ProjectExpensesTab) để tránh tính lặp */
  kt02EntriesOverride?: Kt02Entry[];
}

export interface ProjectFinancialsSummary {
  /** Tổng Giá trị Quyết toán CĐT cuối cùng (hoặc Giá trị HĐ CĐT + Phát sinh CĐT) */
  effectiveContractValue: number;
  /** Tổng dự toán chi phí ban đầu của dự án */
  initialBudget: number;
  /** True nếu dự án đã hoàn thành / bàn giao / chốt quyết toán */
  isCompleted: boolean;

  // --- Nhóm 1: PO / Hợp đồng / Tổ thợ (từ purchaseOrders & bảng KT-02 hợp lệ) ---
  group1PoActualPaid: number;
  group1PoCommitted: number;
  group1PoProjectedPayable: number;
  group1WarrantyRetention: number;
  activeKt02Count: number;
  kt02Totals: Kt02ProjectSummary;

  // --- Nhóm 2: Tạm ứng & Chi phí ngoài công trường (siteAdvances & hoàn ứng ngoài PO) ---
  /** Tạm ứng công trường ĐÃ xuất quỹ nhưng CHƯA hoàn ứng (tính theo disbursedAmount) */
  group2SiteAdvancesOpenPaid: number;
  /** Tạm ứng công trường ĐÃ hoàn ứng tất toán (tính theo totalActualSpent sau đối trừ) */
  group2SiteAdvancesSettledPaid: number;
  /** Tổng nhóm tạm ứng công trường = open + settled */
  group2SiteAdvancesPaid: number;
  /** Các khoản hoàn ứng cá nhân chi trước (TH3) ngoài PO */
  group2OutOfPocketPaid: number;
  /** Tổng Nhóm 2 = group2SiteAdvancesPaid + group2OutOfPocketPaid */
  group2TotalPaid: number;

  // --- Nhóm 3: Chi phí nội bộ không qua PO (Quản lý, Tòa nhà, Bảo hiểm, Lãi vay, Ngoại giao, Khác...) ---
  group3InternalExpensesPaid: number;

  // --- Nhóm 4: Thuế TNCN & Phí xử lý hóa đơn bổ sung trên từng khoản chi ngoài ---
  group4TaxAndInvoiceFeesPaid: number;

  // --- Tổng hợp toàn dự án (Khớp 100% từng đồng giữa 4 màn hình) ---
  /** Tổng chi thực tế ngoài PO = Nhóm 2 + Nhóm 3 + Nhóm 4 */
  nonPoActualPaid: number;
  /** Tổng chi phí nội bộ & thuế/phí trong bảng Chi phí ngoài PO (Nhóm 2 hoàn ứng TH3 + Nhóm 3 + Nhóm 4) */
  validOtherExpensesActualPaid: number;
  /** Tổng Thực Chi Dự Án = Nhóm 1 + Nhóm 2 + Nhóm 3 + Nhóm 4 */
  totalActualSpent: number;
  /** Dự chi còn phải trả (Công nợ PO/HĐ còn lại) */
  totalProjectedPayable: number;
  /** Tổng Cam Kết Chi = Tổng Thực Chi + Dự chi còn phải trả */
  totalCommittedSpend: number;

  // --- Lợi nhuận ròng thực tế ---
  /** Tổng chi phí áp dụng tính Lợi nhuận = Thực chi (nếu đã kết thúc) hoặc Tổng Cam Kết Chi (nếu đang chạy) */
  effectiveTotalCost: number;
  /** Lợi nhuận ròng có dấu = Giá trị HĐ/QT CĐT - effectiveTotalCost (có thể âm nếu dự án lỗ) */
  rawNetProfit: number;
  /** Lợi nhuận ròng không âm dùng để tính Quỹ thưởng (= Math.max(0, rawNetProfit)) */
  netProfit: number;
  /** Tỷ suất lợi nhuận ròng (%) = rawNetProfit / effectiveContractValue * 100 */
  netProfitMargin: number;
}

const SYSTEM_SYNC_ACTOR = {
  id: 'system',
  name: 'Hệ thống',
  role: 'SUPER_ADMIN' as const,
};

/**
 * HÀM TÍNH TÀI CHÍNH DÙNG CHUNG DUY NHẤT (Single Source of Truth) cho toàn bộ Nikkoh ERP:
 * - Tab Chi phí & Công nợ (`ProjectExpensesTab.tsx` — thanh biểu đồ DỰ TOÁN CHI + thanh đen TỔNG CỘNG KT-02)
 * - Tab Tổng quan (`ProjectDetailWorkspace.tsx` — thẻ Lợi nhuận & Tài chính)
 * - Quỹ thưởng & Bảng Quyết Toán Chi Thưởng (`BonusFundsView.tsx`, `BonusSettlementPayoutCard.tsx`, `ProjectHandoverTab.tsx`)
 * - Tổng quan điều hành (`OverviewDashboard.tsx`, `kpi.ts`)
 *
 * Tổng hợp đầy đủ 4 nhóm chi phí (tuyệt đối không bỏ sót & không cộng đúp):
 * 1. Nhóm 1 — PO / Hợp đồng / Tổ thợ (ưu tiên `finalSettlementAmount > 0`, bỏ CANCELLED & đề xuất trùng PO).
 * 2. Nhóm 2 — Tạm ứng công trường (`DISBURSED_OPEN`/`SETTLEMENT_SUBMITTED` tính theo `disbursedAmount`;
 *             `SETTLED` tính theo `totalActualSpent`; không cộng đúp khoản chi lẻ trừ vào tạm ứng) & Hoàn ứng ngoài PO.
 * 3. Nhóm 3 — Chi phí nội bộ không qua PO (`project.expenses` đã duyệt: quản lý, tòa nhà, bảo hiểm, lãi vay, ngoại giao...).
 * 4. Nhóm 4 — Thuế TNCN & Phí xử lý hóa đơn bổ sung trên từng khoản chi ngoài.
 *
 * Công thức Lợi nhuận ròng thực tế:
 * `rawNetProfit = effectiveContractValue - totalActualSpent - (isCompleted ? 0 : totalProjectedPayable)`
 */
export function calculateProjectFinancials(
  project: Project,
  options?: CalculateProjectFinancialsOptions
): ProjectFinancialsSummary {
  const effectiveContractValue = Math.max(0, Math.round(getEffectiveContractValue(project)));
  const initialBudget = Math.max(0, Math.round(getInitialBudgetTotal(project)));
  const isCompleted =
    project.stage === 'COMPLETED' ||
    Boolean(project.handoverAccepted) ||
    Boolean(project.settlementCompletedDate && project.settlementCompletedDate.trim());

  // --------------------------------------------------------------------------
  // BƯỚC 1: Đồng bộ toàn bộ Tạm ứng công trường (Nhóm 2) & lập danh sách loại trừ chống cộng đúp
  // --------------------------------------------------------------------------
  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const advanceLinkedExpenseIds = new Set<string>();
  const advanceKt02Ids = new Set<string>();

  let group2SiteAdvancesOpenPaid = 0;
  let group2SiteAdvancesSettledPaid = 0;

  for (const adv of allAdvances) {
    // Mọi bản ghi tạm ứng (trừ bị từ chối chưa giải ngân) đều có bản ghi expense/kt02 gốc được quản lý ở Nhóm 2
    if (adv.linkedExpenseId) advanceLinkedExpenseIds.add(adv.linkedExpenseId);
    if (adv.sourceExpenseId) advanceLinkedExpenseIds.add(adv.sourceExpenseId);
    advanceLinkedExpenseIds.add(`exp-adv-${adv.id}`);

    if (adv.status === 'REJECTED_BY_PM') {
      continue;
    }

    if (adv.sourceKt02EntryId) {
      advanceKt02Ids.add(adv.sourceKt02EntryId);
    }

    if (adv.status === 'DISBURSED_OPEN' || adv.status === 'SETTLEMENT_SUBMITTED') {
      group2SiteAdvancesOpenPaid += Math.max(0, Math.round(Number(adv.disbursedAmount) || 0));
    } else if (adv.status === 'SETTLED') {
      const recon = computeAdvanceReconciliation(adv, project);
      group2SiteAdvancesSettledPaid += Math.max(0, Math.round(recon.totalActualSpent));
    }
    // PENDING_PM_APPROVAL / APPROVED_WAITING_ACCOUNTANT: chưa giải ngân -> 0 đ
  }

  // --------------------------------------------------------------------------
  // BƯỚC 2: Nhóm 1 — PO / Hợp đồng / Tổ thợ (bảng KT-02 hợp lệ, đã chống trùng & bỏ tạm ứng công trường)
  // --------------------------------------------------------------------------
  const rawKt02Entries: Kt02Entry[] = options?.kt02EntriesOverride
    ? options.kt02EntriesOverride
    : (project.contractors ?? []).length > 0
      ? syncContractorsToKt02Entries(
          project.contractors,
          project.kt02Entries,
          SYSTEM_SYNC_ACTOR,
          '1970-01-01T00:00:00.000Z',
          project.purchaseOrders
        )
      : project.kt02Entries ?? [];

  const nonAdvanceKt02Entries = rawKt02Entries.filter((entry) => !advanceKt02Ids.has(entry.id));
  const activeKt02Entries = getActiveDeduplicatedKt02Entries(nonAdvanceKt02Entries, project);
  const kt02Totals = computeKt02ProjectTotals(nonAdvanceKt02Entries, project);

  const group1PoCommitted = Math.max(0, Math.round(kt02Totals.totalEffectiveBaseline));
  const group1PoActualPaid = Math.max(0, Math.round(kt02Totals.totalPaid));
  const group1PoProjectedPayable = Math.max(0, group1PoCommitted - group1PoActualPaid);
  const group1WarrantyRetention = Math.max(0, Math.round(kt02Totals.totalWarrantyRetention));

  // --------------------------------------------------------------------------
  // BƯỚC 3: Phân loại sạch `project.expenses` đã duyệt vào đúng 1 trong 3 nhóm:
  //   - Nhóm 4: Thuế TNCN & Phí xử lý hóa đơn bổ sung
  //   - Nhóm 2 (phần Hoàn ứng TH3 / legacy settled advance không liên kết siteAdvances)
  //   - Nhóm 3: Chi phí nội bộ không qua PO
  // --------------------------------------------------------------------------
  let group2OutOfPocketPaid = 0;
  let group3InternalExpensesPaid = 0;
  let group4TaxAndInvoiceFeesPaid = 0;

  for (const exp of project.expenses ?? []) {
    if (!isExpenseApproved(exp)) continue;
    const wf = String(exp.workflowStatus ?? '').trim().toUpperCase();
    if (wf === 'CANCELLED' || wf === 'REJECTED') continue;
    // Đã được hạch toán tại siteAdvances ở Bước 1 -> tuyệt đối không cộng đúp
    if (advanceLinkedExpenseIds.has(exp.id)) continue;
    // Khoản chi lẻ đánh dấu "Chi từ nguồn tạm ứng công trường" -> đã tính trong tạm ứng gốc
    if (isExpensePaidFromSiteAdvance(exp)) continue;

    const amountAfterTax = Math.max(0, Math.round(calculateExpenseAfterTax(exp)));
    if (amountAfterTax <= 0) continue;

    if (isTaxOrInvoiceFeeExpense(exp)) {
      group4TaxAndInvoiceFeesPaid += amountAfterTax;
    } else if (isOutOfPocketOrLegacySettledAdvanceExpense(exp)) {
      group2OutOfPocketPaid += amountAfterTax;
    } else {
      group3InternalExpensesPaid += amountAfterTax;
    }
  }

  // --------------------------------------------------------------------------
  // BƯỚC 4: Tổng hợp 4 nhóm chi phí & Lợi nhuận ròng thực tế
  // --------------------------------------------------------------------------
  const group2SiteAdvancesPaid = group2SiteAdvancesOpenPaid + group2SiteAdvancesSettledPaid;
  const group2TotalPaid = group2SiteAdvancesPaid + group2OutOfPocketPaid;
  const nonPoActualPaid =
    group2TotalPaid + group3InternalExpensesPaid + group4TaxAndInvoiceFeesPaid;
  const validOtherExpensesActualPaid =
    group2OutOfPocketPaid + group3InternalExpensesPaid + group4TaxAndInvoiceFeesPaid;

  const totalActualSpent = group1PoActualPaid + nonPoActualPaid;
  const totalProjectedPayable = group1PoProjectedPayable;
  const totalCommittedSpend = totalActualSpent + totalProjectedPayable;

  const effectiveTotalCost = isCompleted ? totalActualSpent : totalCommittedSpend;
  const rawNetProfit = effectiveContractValue - effectiveTotalCost;
  const netProfit = Math.max(0, rawNetProfit);
  const netProfitMargin =
    effectiveContractValue > 0
      ? Math.round((rawNetProfit / effectiveContractValue) * 1000) / 10
      : 0;

  return {
    effectiveContractValue,
    initialBudget,
    isCompleted,
    group1PoActualPaid,
    group1PoCommitted,
    group1PoProjectedPayable,
    group1WarrantyRetention,
    activeKt02Count: activeKt02Entries.length,
    kt02Totals,
    group2SiteAdvancesOpenPaid,
    group2SiteAdvancesSettledPaid,
    group2SiteAdvancesPaid,
    group2OutOfPocketPaid,
    group2TotalPaid,
    group3InternalExpensesPaid,
    group4TaxAndInvoiceFeesPaid,
    nonPoActualPaid,
    validOtherExpensesActualPaid,
    totalActualSpent,
    totalProjectedPayable,
    totalCommittedSpend,
    effectiveTotalCost,
    rawNetProfit,
    netProfit,
    netProfitMargin,
  };
}

export interface RevenueBonusPoolResult {
  enabled: boolean;
  percent: number;
  basis: RevenueBonusBasis;
  vatRatePercent: number;
  revenueBaseAmount: number;
  bonusPoolAmount: number;
}

/**
 * Tính Quỹ thưởng khuyến khích theo % Doanh thu (quyền riêng của Giám đốc SUPER_ADMIN).
 * - Mặc định (enabled = false): bonusPoolAmount = 0 (không ghi đè cơ chế thưởng theo lợi nhuận).
 * - Khi enabled = true:
 *   + Căn cứ POST_VAT (mặc định): Doanh thu Quyết toán / Hợp đồng CĐT (Đã gồm VAT).
 *   + Căn cứ PRE_VAT: Quy đổi ngược Doanh thu trước VAT = Math.round(effectiveContractValue / (1 + vatRatePercent / 100)).
 *   + Tổng Quỹ Thưởng Team = Math.round(revenueBaseAmount * (percent / 100)).
 */
export function computeRevenueBonusPool(
  project: Pick<Project, 'revenueBonusConfig' | 'contractValue' | 'contractVariations' | 'clientPaymentTerms'>,
  effectiveContractValueOverride?: number
): RevenueBonusPoolResult {
  const effectiveContractValue =
    typeof effectiveContractValueOverride === 'number' && Number.isFinite(effectiveContractValueOverride)
      ? Math.max(0, Math.round(effectiveContractValueOverride))
      : getEffectiveContractValue(project as Project);

  const cfg: ProjectRevenueBonusConfig | undefined = project.revenueBonusConfig;
  const basis: RevenueBonusBasis = cfg?.basis === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT';
  const vatRatePercent =
    typeof cfg?.vatRatePercent === 'number' && Number.isFinite(cfg.vatRatePercent) && cfg.vatRatePercent >= 0
      ? Math.min(100, Math.round(cfg.vatRatePercent * 10) / 10)
      : 10;
  const percent =
    typeof cfg?.percent === 'number' && Number.isFinite(cfg.percent) && cfg.percent >= 0
      ? Math.min(100, Math.round(cfg.percent * 100) / 100)
      : 0;

  const revenueBaseAmount =
    basis === 'PRE_VAT'
      ? Math.round(effectiveContractValue / (1 + vatRatePercent / 100))
      : effectiveContractValue;

  if (!cfg?.enabled) {
    return {
      enabled: false,
      percent,
      basis,
      vatRatePercent,
      revenueBaseAmount,
      bonusPoolAmount: 0,
    };
  }

  const bonusPoolAmount = Math.max(0, Math.round(revenueBaseAmount * (percent / 100)));

  return {
    enabled: true,
    percent,
    basis,
    vatRatePercent,
    revenueBaseAmount,
    bonusPoolAmount,
  };
}
