import {
  ClientPaymentTerms,
  ClientSettlementAddendum,
  ClientSettlementDeduction,
  ExpenseItem,
  Kt02Entry,
  Project,
  ProjectRevenueBonusConfig,
  RevenueBonusBasis,
} from '../types/nikkoh';
import {
  computeKt02ProjectTotals,
  computeKt02RowMetrics,
  getActiveDeduplicatedKt02Entries,
  Kt02ProjectSummary,
  resolveLinkedPoForKt02Entry,
  syncContractorsToKt02Entries,
} from './kt02';
import {
  computeAdvanceReconciliation,
  hasSiteAdvancePaymentText,
  isConstructionAdvanceExpense,
  isConstructionAdvanceKt02Entry,
  syncConstructionAdvancesToSiteAdvances,
} from './siteSupervisorWorkflow';

// ============================================================================
// CORE FINANCIAL PRIMITIVES (ZERO CIRCULAR IMPORTS)
// ============================================================================

export const DEFAULT_CLIENT_VAT_RATE_PERCENT = 8;
export const DEFAULT_CORPORATE_TAX_RATE_PERCENT = 17;

export type CostAccountingBucket =
  | 'DIRECT_CONSTRUCTION'
  | 'FINANCIAL'
  | 'MANAGEMENT_AND_SALES';

export function getProjectClientVatRatePercent(
  project?: Pick<Project, 'clientVatRatePercent' | 'clientPaymentTerms'> | null
): number {
  const raw = project?.clientVatRatePercent ?? project?.clientPaymentTerms?.clientVatRatePercent;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(Math.min(50, Math.max(0, raw)) * 10) / 10;
  }
  return DEFAULT_CLIENT_VAT_RATE_PERCENT;
}

export function getProjectCorporateTaxRatePercent(
  project?: Pick<Project, 'corporateTaxRate'> | null
): number {
  const raw = project?.corporateTaxRate;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(Math.min(100, Math.max(0, raw)) * 100) / 100;
  }
  return DEFAULT_CORPORATE_TAX_RATE_PERCENT;
}

/**
 * Loại bỏ thuế VAT đầu vào khỏi tổng chi phí Gross khi khoản chi có hóa đơn VAT (>0%).
 * - Nếu không có VAT (vatPercent <= 0, vd: Tổ thợ chịu TNCN 10%, chi phí ngoài không HĐ, phí xử lý HĐ, lãi vay, bảo hiểm...):
 *   giữ nguyên 100% giá trị thực chi (bao gồm thuế TNCN 10%).
 * - Nếu có VAT (8% hoặc 10%): quy đổi chính xác về giá trị trước VAT (vẫn giữ nguyên TNCN nếu có).
 */
export function stripInputVatFromGross(
  grossAmount: number,
  vatPercent = 0,
  tncnPercent = 0
): { netAmount: number; inputVatAmount: number } {
  const safeGross = Math.max(0, Math.round(Number(grossAmount) || 0));
  const safeVat = Number.isFinite(vatPercent) ? Math.max(0, vatPercent) : 0;
  const safeTncn = Number.isFinite(tncnPercent) ? Math.max(0, tncnPercent) : 0;
  if (safeGross <= 0 || safeVat <= 0) {
    return { netAmount: safeGross, inputVatAmount: 0 };
  }
  const factor = (1 + safeTncn / 100) / (1 + safeVat / 100 + safeTncn / 100);
  const netAmount = Math.max(0, Math.round(safeGross * factor));
  const inputVatAmount = Math.max(0, safeGross - netAmount);
  return { netAmount, inputVatAmount };
}

/**
 * Phân loại khoản chi vào đúng 1 trong 3 nhóm kế toán chuẩn:
 * 1. DIRECT_CONSTRUCTION: Giá vốn thi công trực tiếp (Thầu phụ, Tổ thợ/Nhân công, Vật tư, Tạm ứng công trường)
 * 2. FINANCIAL: Chi phí tài chính (Lãi vay, Phí ngân hàng, Phí bảo lãnh, Chuyển khoản)
 * 3. MANAGEMENT_AND_SALES: Chi phí quản lý & bán hàng phân bổ (Quản lý, Tòa nhà, Bảo hiểm, Ngoại giao, Phí xử lý HĐ, Thuế TNCN bổ sung)
 */
export function classifyCostAccountingBucket(
  category?: string,
  text?: string,
  sourceGroup: 1 | 2 | 3 | 4 = 3
): CostAccountingBucket {
  const normCat = normalizeVnText(category);
  const normText = normalizeVnText(`${category || ''} ${text || ''}`);

  if (
    normText.includes('lai vay') ||
    normText.includes('lai suat') ||
    normText.includes('phi ngan hang') ||
    normText.includes('chi phi tai chinh') ||
    normText.includes('phi bao lanh') ||
    normText.includes('phi chuyen khoan') ||
    normText.includes('phi chuyen tien')
  ) {
    return 'FINANCIAL';
  }

  if (sourceGroup === 4) {
    return 'MANAGEMENT_AND_SALES';
  }

  if (sourceGroup === 1) {
    if (normCat.includes('chi phi khac')) {
      if (
        normText.includes('quan ly') ||
        normText.includes('ngoai giao') ||
        normText.includes('ban hang') ||
        normText.includes('bao hiem') ||
        normText.includes('le phi') ||
        normText.includes('toa nha') ||
        normText.includes('xu ly hoa don')
      ) {
        return 'MANAGEMENT_AND_SALES';
      }
    }
    return 'DIRECT_CONSTRUCTION';
  }

  if (sourceGroup === 2) {
    if (
      normText.includes('quan ly') ||
      normText.includes('ngoai giao') ||
      normText.includes('tiep khach') ||
      normText.includes('ban hang')
    ) {
      return 'MANAGEMENT_AND_SALES';
    }
    return 'DIRECT_CONSTRUCTION';
  }

  // sourceGroup === 3 (Internal non-PO expenses)
  if (
    normCat.includes('thau phu') ||
    normCat.includes('vat tu') ||
    normCat.includes('nhan cong') ||
    normCat.includes('to tho')
  ) {
    return 'DIRECT_CONSTRUCTION';
  }

  return 'MANAGEMENT_AND_SALES';
}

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
    .map((item, idx) => {
      const rawAmount = Number.isFinite(Number(item.amount)) ? Math.round(Number(item.amount)) : 0;
      const adjustmentType: 'INCREASE' | 'DECREASE' =
        item.adjustmentType === 'DECREASE' || rawAmount < 0 ? 'DECREASE' : 'INCREASE';
      const amount =
        rawAmount === 0
          ? 0
          : adjustmentType === 'DECREASE'
            ? -Math.abs(rawAmount)
            : Math.abs(rawAmount);
      return {
        id: item.id?.trim() || `csa-${idx + 1}`,
        addendumNumber: (item.addendumNumber ?? '').trim(),
        description: item.description?.trim() || undefined,
        adjustmentType,
        amount,
        note: item.note?.trim() || undefined,
        date: item.date?.trim() || undefined,
        legacyDeductionId: item.legacyDeductionId?.trim() || undefined,
        createdById: item.createdById || undefined,
        createdByName: item.createdByName || undefined,
        createdAt: item.createdAt || undefined,
      };
    })
    .filter(
      (item) =>
        item.addendumNumber.length > 0 ||
        (item.description && item.description.length > 0) ||
        item.amount !== 0
    );
}

/**
 * Ánh xạ tự động toàn bộ khoản Khấu trừ / Bù trừ cũ (`settlementDeductions`) sang danh sách
 * Phụ lục Hợp đồng giảm trừ (số âm) để không mất số liệu của các dự án cũ (VD: Dream Games)
 * và tuyệt đối không cộng/trừ đúp.
 */
export function getUnifiedSettlementAddenda(
  termsAddenda?: ClientSettlementAddendum[] | null,
  legacyDeductions?: ClientSettlementDeduction[] | null
): ClientSettlementAddendum[] {
  const cleanAddenda = sanitizeSettlementAddenda(termsAddenda);
  const existingLegacyIds = new Set(
    cleanAddenda.map((a) => a.legacyDeductionId).filter((id): id is string => Boolean(id))
  );

  const mappedLegacy: ClientSettlementAddendum[] = [];
  if (Array.isArray(legacyDeductions)) {
    for (let idx = 0; idx < legacyDeductions.length; idx++) {
      const d = legacyDeductions[idx];
      const title = (d?.title ?? '').trim();
      const amountAbs = Number.isFinite(Number(d?.amount))
        ? Math.max(0, Math.round(Number(d?.amount)))
        : 0;
      if (!title || amountAbs <= 0) continue;
      const legacyId = d.id?.trim() || `csd-${idx + 1}`;
      if (existingLegacyIds.has(legacyId)) continue;
      mappedLegacy.push({
        id: `legacy-ded-${legacyId}`,
        addendumNumber: 'Bù trừ / Giảm trừ',
        description: title,
        adjustmentType: 'DECREASE',
        amount: -amountAbs,
        note: d.note?.trim() || undefined,
        date: d.date?.trim() || undefined,
        legacyDeductionId: legacyId,
        createdById: d.createdById,
        createdByName: d.createdByName,
        createdAt: d.createdAt,
      });
    }
  }

  return [...cleanAddenda, ...mappedLegacy];
}

export interface ClientSettlementBreakdown {
  /** (1) Giá trị Hợp đồng gốc đã ký (Chưa VAT + contractVariations nếu có) */
  originalContractValue: number;
  /** (2) Giá trị Nghiệm thu thực tế theo khối lượng HĐ gốc (VNĐ) */
  actualOriginalContractValue: number;
  /** Chênh lệch Tăng/Giảm (2) - (1) */
  originalContractVariance: number;
  /** (3) Các Phụ lục Hợp đồng phát sinh tăng (+) / giảm (-) (đã gồm bù trừ cũ ánh xạ tự động) */
  settlementAddenda: ClientSettlementAddendum[];
  /** Tổng giá trị các Phụ lục Hợp đồng (3) */
  totalAddendaAmount: number;
  /** Giảm giá / Chiết khấu quyết toán (VNĐ, số dương >= 0) */
  discountAmount: number;
  /** True nếu Kế toán gõ tay chốt cứng Tổng Giá trị Quyết toán cuối cùng */
  manualSettlementOverride: boolean;
  /** (4) Tổng Giá trị Quyết toán CĐT cuối cùng = (2) + (3) - Giảm giá (hoặc số chốt tay của Kế toán) */
  finalSettlementValue: number;
  /** Tổng chênh lệch (4) - (1) */
  totalVariance: number;
  /** True nếu có điều chỉnh nghiệm thu (2) khác (1), có Phụ lục (3), có Giảm giá, hoặc chốt tay Quyết toán */
  hasSettlementAdjustment: boolean;
}

export function computeClientSettlementBreakdown(
  originalContractValueRaw: number,
  terms?: Pick<
    ClientPaymentTerms,
    | 'actualOriginalContractValue'
    | 'settlementAddenda'
    | 'settlementDiscountAmount'
    | 'manualSettlementOverride'
    | 'actualSettlementValue'
  > | null,
  legacyDeductions?: ClientSettlementDeduction[] | null
): ClientSettlementBreakdown {
  const originalContractValue = Math.max(0, Math.round(Number(originalContractValueRaw) || 0));
  const settlementAddenda = getUnifiedSettlementAddenda(terms?.settlementAddenda, legacyDeductions);
  const totalAddendaAmount = settlementAddenda.reduce(
    (sum, item) => sum + Math.round(item.amount || 0),
    0
  );
  const discountAmount = Math.max(
    0,
    Math.round(Number(terms?.settlementDiscountAmount) || 0)
  );

  let actualOriginalContractValue = originalContractValue;
  if (
    typeof terms?.actualOriginalContractValue === 'number' &&
    Number.isFinite(terms.actualOriginalContractValue) &&
    terms.actualOriginalContractValue >= 0
  ) {
    actualOriginalContractValue = Math.round(terms.actualOriginalContractValue);
  } else if (
    !terms?.manualSettlementOverride &&
    sanitizeSettlementAddenda(terms?.settlementAddenda).length === 0 &&
    discountAmount === 0 &&
    typeof terms?.actualSettlementValue === 'number' &&
    Number.isFinite(terms.actualSettlementValue) &&
    terms.actualSettlementValue > 0
  ) {
    // Tương thích ngược với dữ liệu đã lưu chỉ có actualSettlementValue
    actualOriginalContractValue = Math.round(terms.actualSettlementValue);
  }

  const computedFormulaFinal = Math.max(
    0,
    actualOriginalContractValue + totalAddendaAmount - discountAmount
  );
  const manualSettlementOverride = Boolean(
    terms?.manualSettlementOverride &&
      typeof terms?.actualSettlementValue === 'number' &&
      Number.isFinite(terms.actualSettlementValue) &&
      terms.actualSettlementValue >= 0
  );
  const finalSettlementValue = manualSettlementOverride
    ? Math.max(0, Math.round(terms!.actualSettlementValue!))
    : computedFormulaFinal;

  const originalContractVariance = actualOriginalContractValue - originalContractValue;
  const totalVariance = finalSettlementValue - originalContractValue;
  const hasSettlementAdjustment =
    actualOriginalContractValue !== originalContractValue ||
    settlementAddenda.length > 0 ||
    discountAmount > 0 ||
    manualSettlementOverride;

  return {
    originalContractValue,
    actualOriginalContractValue,
    originalContractVariance,
    settlementAddenda,
    totalAddendaAmount,
    discountAmount,
    manualSettlementOverride,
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
  return computeClientSettlementBreakdown(
    original,
    project.clientPaymentTerms,
    project.clientPaymentTracking?.settlementDeductions
  ).finalSettlementValue;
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
 * Nhận diện khoản chi lẻ ghi nhận thanh toán bằng nguồn "Tạm ứng công trường"
 * để không cộng đúp vào Thực chi chung của dự án (vì đã tính ở khoản tạm ứng công trường gốc).
 */
export function isExpensePaidFromSiteAdvance(
  expense: Pick<ExpenseItem, 'description' | 'note' | 'category'> & {
    isPaidFromAdvance?: boolean;
    paymentSource?: string;
    linkedAdvanceId?: string;
  }
): boolean {
  if (expense.isPaidFromAdvance || expense.linkedAdvanceId) {
    return true;
  }
  if (String(expense.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE') {
    return true;
  }
  const combined = `${expense.paymentSource || ''} ${expense.description || ''} ${
    expense.note || ''
  } ${expense.category || ''}`;
  if (hasSiteAdvancePaymentText(combined)) {
    return true;
  }
  const norm = normalizeVnText(combined);
  return (
    norm.includes('chi tu nguon tam ung cong truong') ||
    norm.includes('chi tu tam ung cong truong') ||
    norm.includes('nguon tam ung cong truong') ||
    norm.includes('tu nguon tam ung')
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

export interface ProjectCostBreakdownItem {
  id: string;
  bucket: CostAccountingBucket;
  sourceBadge: string;
  title: string;
  subtitle?: string;
  grossAmount: number;
  vatDeducted: number;
  netAmount: number;
  taxNote?: string;
}

export interface ProjectFinancialsSummary {
  /** Tổng Giá trị Quyết toán CĐT cuối cùng (hoặc Giá trị HĐ CĐT + Phát sinh CĐT) */
  effectiveContractValue: number;
  /** Tổng dự toán chi phí ban đầu của dự án */
  initialBudget: number;
  /** True nếu dự án đã hoàn thành / bàn giao / chốt quyết toán */
  isCompleted: boolean;
  /** True nếu vẫn còn công nợ PO / HĐ / Tổ thợ chưa thanh toán hết */
  hasPendingPoPayables: boolean;
  /** True nếu vẫn còn Tạm ứng công trường đã xuất quỹ nhưng chưa hoàn ứng tất toán */
  hasOpenSiteAdvances: boolean;
  /** True CHỈ khi KHÔNG còn công nợ PO chưa trả VÀ KHÔNG còn tạm ứng công trường chưa hoàn ứng */
  isProfitFinalized: boolean;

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

  // --- Lợi nhuận ròng chuẩn kế toán (Loại trừ VAT đầu ra/đầu vào & Sau thuế TNDN) ---
  /** Thuế suất VAT đầu ra của HĐ CĐT (%, mặc định 8%) */
  clientVatRatePercent: number;
  /** Doanh thu thuần chưa VAT đầu ra = giá trị HĐ / Quyết toán CĐT đã lưu (số này vốn đã trước VAT) */
  netRevenue: number;
  /** Thuế VAT đầu ra = Math.round(netRevenue * clientVatRatePercent / 100) */
  outputVatAmount: number;

  /** (1) Giá vốn thi công trực tiếp (Chưa VAT đầu vào) */
  netDirectConstructionCost: number;
  /** (2) Chi phí tài chính — Lãi vay / Phí ngân hàng (Chưa VAT đầu vào) */
  netFinancialCost: number;
  /** (3) Chi phí quản lý & bán hàng phân bổ (Chưa VAT đầu vào) */
  netManagementAndSalesCost: number;
  /** Tổng Thực chi thuần (Chưa VAT đầu vào) */
  netActualSpent: number;
  /** Tổng Dự chi còn phải trả thuần (Chưa VAT đầu vào) */
  netProjectedPayable: number;
  /** Tổng Cam Kết Chi thuần (Chưa VAT đầu vào) */
  netCommittedSpend: number;
  /** Tổng chi phí thuần áp dụng tính Lợi nhuận (luôn bằng netCommittedSpend — không bỏ sót công nợ PO chưa trả) */
  netEffectiveTotalCost: number;
  /** Tổng thuế VAT đầu vào được khấu trừ (đã loại trừ khỏi chi phí tính lợi nhuận) */
  inputVatDeducted: number;
  /** Bảng kê chi tiết từng khoản chi thực tế/cam kết tạo nên 3 nhóm chi phí thuần (khớp 100% từng đồng) */
  costBreakdownItems: ProjectCostBreakdownItem[];

  /** Lợi nhuận gộp = Doanh thu thuần - Giá vốn thi công trực tiếp (Chưa VAT) */
  grossProfit: number;
  /** Lợi nhuận trước thưởng team = Doanh thu thuần - chi phí dự án chưa gồm thưởng */
  profitBeforeBonus: number;
  /** Quỹ thưởng team trước phạt, tính trên lợi nhuận trước thưởng */
  teamBonusPoolAmount: number;
  teamBonusSchedulePenalty: number;
  teamBonusBudgetPenalty: number;
  teamBonusSettlementPenalty: number;
  /** Tổng phạt trừ vào quỹ thưởng */
  teamBonusPenaltyAmount: number;
  /** Chi phí thưởng team được trừ trước TNDN = quỹ thưởng - phạt */
  teamBonusCost: number;
  /** Lợi nhuận thuần trước thuế (EBT) = lợi nhuận trước thưởng - chi phí thưởng team */
  profitBeforeTax: number;
  /** Tỷ lệ Thuế TNDN áp dụng (%, mặc định 17%) */
  corporateTaxRate: number;
  /** Thuế TNDN tạm tính = EBT > 0 ? Math.round(EBT * corporateTaxRate / 100) : 0 */
  corporateTaxAmount: number;
  /** Lợi nhuận Ròng Sau Thuế = EBT - Thuế TNDN tạm tính (có dấu, âm nếu dự án lỗ) */
  netProfitAfterTax: number;

  /** Tổng chi phí Gross áp dụng (dòng tiền bao gồm VAT — luôn bằng totalCommittedSpend) */
  effectiveTotalCost: number;
  /** Lợi nhuận ròng sau thuế có dấu (= netProfitAfterTax) */
  rawNetProfit: number;
  /** Lợi nhuận ròng sau thuế không âm (= Math.max(0, netProfitAfterTax)) */
  netProfit: number;
  /** Tỷ suất lợi nhuận ròng sau thuế (%) = netProfitAfterTax / netRevenue * 100 */
  netProfitMargin: number;
}

const SYSTEM_SYNC_ACTOR = {
  id: 'system',
  name: 'Hệ thống',
  role: 'SUPER_ADMIN' as const,
};

/**
 * HÀM TÍNH TÀI CHÍNH DÙNG CHUNG DUY NHẤT (Single Source of Truth) cho toàn bộ Nikkoh ERP:
 * - Tab Chi phí & Công nợ (`ProjectExpensesTab.tsx`)
 * - Tab Tổng quan (`ProjectDetailWorkspace.tsx`)
 * - Quỹ thưởng & Bảng Quyết Toán Chi Thưởng (`BonusFundsView.tsx`, `BonusSettlementPayoutCard.tsx`, `ProjectHandoverTab.tsx`)
 * - Tổng quan điều hành (`OverviewDashboard.tsx`, `kpi.ts`)
 *
 * Công thức Lợi nhuận Ròng chuẩn kế toán (Doanh thu trước VAT, thưởng team là chi phí, sau Thuế TNDN):
 * 1. Doanh thu thuần (Chưa VAT) = effectiveContractValue — giá trị HĐ / Quyết toán CĐT đã lưu là số trước VAT
 * 2. Chi phí thuần (Chưa VAT đầu vào) tách 3 nhóm: Giá vốn thi công trực tiếp, Chi phí tài chính, Chi phí quản lý & bán hàng
 * 3. Lợi nhuận trước thưởng = Doanh thu thuần - chi phí dự án chưa gồm thưởng
 * 4. Quỹ thưởng team tính trên lợi nhuận trước thưởng; chi phí thưởng = quỹ thưởng - phạt
 * 5. Lợi nhuận thuần trước thuế (EBT) = Lợi nhuận trước thưởng - chi phí thưởng team
 * 6. Thuế TNDN tạm tính = EBT > 0 ? Math.round(EBT * corporateTaxRate / 100) : 0 (mặc định 17%)
 * 7. Lợi nhuận Ròng Sau Thuế = EBT - Thuế TNDN tạm tính
 * TNCN của từng người được khấu trừ khi chi thưởng, không thay cho TNDN.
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

  const clientVatRatePercent = getProjectClientVatRatePercent(project);
  const corporateTaxRate = getProjectCorporateTaxRatePercent(project);

  // Giá trị HĐ / Quyết toán CĐT đã lưu là doanh thu trước VAT. Không chia lại cho (1 + VAT).
  const netRevenue = effectiveContractValue;
  const outputVatAmount =
    clientVatRatePercent > 0
      ? Math.max(0, Math.round(netRevenue * (clientVatRatePercent / 100)))
      : 0;

  // --------------------------------------------------------------------------
  // BƯỚC 1: Đồng bộ toàn bộ Tạm ứng công trường (Nhóm 2) & lập danh sách loại trừ chống cộng đúp
  // --------------------------------------------------------------------------
  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const advanceLinkedExpenseIds = new Set<string>();
  const advanceKt02Ids = new Set<string>();

  let group2SiteAdvancesOpenPaid = 0;
  let group2SiteAdvancesSettledPaid = 0;
  const costBreakdownItems: ProjectCostBreakdownItem[] = [];

  for (const adv of allAdvances) {
    if (adv.linkedExpenseId) advanceLinkedExpenseIds.add(adv.linkedExpenseId);
    if (adv.sourceExpenseId) advanceLinkedExpenseIds.add(adv.sourceExpenseId);
    advanceLinkedExpenseIds.add(`exp-adv-${adv.id}`);

    if (adv.status === 'REJECTED_BY_PM') {
      continue;
    }

    if (adv.sourceKt02EntryId) {
      advanceKt02Ids.add(adv.sourceKt02EntryId);
    }

    let advAmount = 0;
    let advStatusLabel = '';
    if (adv.status === 'DISBURSED_OPEN' || adv.status === 'SETTLEMENT_SUBMITTED') {
      const disbursed = Math.max(0, Math.round(Number(adv.disbursedAmount) || 0));
      if (adv.status === 'SETTLEMENT_SUBMITTED' && adv.reconciliationAction === 'OVERAGE_PM_APPROVED') {
        const recon = computeAdvanceReconciliation(adv, project);
        advAmount = Math.max(disbursed, Math.round(recon.totalActualSpent));
      } else {
        advAmount = disbursed;
      }
      group2SiteAdvancesOpenPaid += advAmount;
      advStatusLabel =
        adv.status === 'SETTLEMENT_SUBMITTED'
          ? 'Đang chờ duyệt hoàn ứng'
          : 'Đang tạm ứng (chưa hoàn ứng)';
    } else if (adv.status === 'SETTLED') {
      const recon = computeAdvanceReconciliation(adv, project);
      advAmount = Math.max(0, Math.round(recon.totalActualSpent));
      group2SiteAdvancesSettledPaid += advAmount;
      advStatusLabel = 'Đã hoàn ứng tất toán';
    }

    if (advAmount > 0) {
      costBreakdownItems.push({
        id: `adv-${adv.id}`,
        bucket: 'DIRECT_CONSTRUCTION',
        sourceBadge: adv.code || 'Tạm ứng CT',
        title: (adv.description || adv.note || '').trim() || 'Tạm ứng chi công trường',
        subtitle: `${adv.createdByName ? `Người đề nghị: ${adv.createdByName} · ` : ''}${advStatusLabel}`,
        grossAmount: advAmount,
        vatDeducted: 0,
        netAmount: advAmount,
        taxNote: 'Không khấu trừ VAT',
      });
    }
  }

  // --------------------------------------------------------------------------
  // BƯỚC 2: Nhóm 1 — PO / Hợp đồng / Tổ thợ (bảng KT-02 hợp lệ, đã chống trùng & bỏ tạm ứng công trường)
  //         Đồng thời tính giá trị thuần chưa VAT đầu vào & phân bổ vào 3 nhóm kế toán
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

  const nonAdvanceKt02Entries = rawKt02Entries.filter(
    (entry) => !advanceKt02Ids.has(entry.id) && !isConstructionAdvanceKt02Entry(entry)
  );
  const activeKt02Entries = getActiveDeduplicatedKt02Entries(nonAdvanceKt02Entries, project);
  const kt02Totals = computeKt02ProjectTotals(nonAdvanceKt02Entries, project);

  const group1PoCommitted = Math.max(0, Math.round(kt02Totals.totalEffectiveBaseline));
  const group1PoActualPaid = Math.max(0, Math.round(kt02Totals.totalPaid));
  const group1PoProjectedPayable = Math.max(0, group1PoCommitted - group1PoActualPaid);
  const group1WarrantyRetention = Math.max(0, Math.round(kt02Totals.totalWarrantyRetention));

  let netDirectConstructionCost = 0;
  let netFinancialCost = 0;
  let netManagementAndSalesCost = 0;
  let netActualSpent = 0;
  let netCommittedSpend = 0;
  let inputVatDeducted = 0;

  const addToBucket = (bucket: CostAccountingBucket, amount: number) => {
    if (amount <= 0) return;
    if (bucket === 'FINANCIAL') {
      netFinancialCost += amount;
    } else if (bucket === 'MANAGEMENT_AND_SALES') {
      netManagementAndSalesCost += amount;
    } else {
      netDirectConstructionCost += amount;
    }
  };

  // Tạm ứng công trường (Nhóm 2a): không hóa đơn VAT tách riêng -> tính 100% vào Giá vốn thi công trực tiếp
  const group2SiteAdvancesPaid = group2SiteAdvancesOpenPaid + group2SiteAdvancesSettledPaid;
  netActualSpent += group2SiteAdvancesPaid;
  netCommittedSpend += group2SiteAdvancesPaid;
  addToBucket('DIRECT_CONSTRUCTION', group2SiteAdvancesPaid);

  const vndNumFmt = new Intl.NumberFormat('vi-VN');

  // Duyệt từng dòng KT-02 hợp lệ để loại trừ VAT đầu vào chính xác theo thuế suất của dòng/PO
  // LUÔN dùng `committedStripped` (Thực chi + Công nợ PO còn phải trả), tuyệt đối không bỏ sót công nợ chưa thanh toán ngay cả khi dự án COMPLETED.
  for (const entry of activeKt02Entries) {
    const linkedPo = resolveLinkedPoForKt02Entry(entry, project);
    const metrics = computeKt02RowMetrics(entry, linkedPo);
    const vatPct = Math.max(0, Number(entry.vatPercent) || Number(linkedPo?.vatPercent) || 0);
    const tncnPct = Math.max(0, Number(entry.tncnPercent) || 0);

    const paidStripped = stripInputVatFromGross(metrics.paidTotal, vatPct, tncnPct);
    const committedStripped = stripInputVatFromGross(metrics.effectiveBaseline, vatPct, tncnPct);

    netActualSpent += paidStripped.netAmount;
    netCommittedSpend += committedStripped.netAmount;
    inputVatDeducted += committedStripped.inputVatAmount;

    const bucket = classifyCostAccountingBucket(
      entry.category,
      `${entry.vendorName || ''} ${entry.workScope || ''} ${entry.note || ''}`,
      1
    );
    addToBucket(bucket, committedStripped.netAmount);

    const committedGross = Math.max(0, Math.round(metrics.effectiveBaseline));
    if (committedStripped.netAmount > 0 || committedGross > 0) {
      const poBadge = linkedPo?.poNumber
        ? `${linkedPo.poNumber}${linkedPo.revision > 0 ? `-R${linkedPo.revision}` : ''}`
        : 'KT-02';
      const remainingPo = Math.max(0, committedGross - Math.round(metrics.paidTotal));
      const scopeText = (entry.workScope || linkedPo?.workScope || '').trim() || 'Gói PO / KT-02';
      costBreakdownItems.push({
        id: `kt02-${entry.id}`,
        bucket,
        sourceBadge: poBadge,
        title: entry.vendorName || linkedPo?.partnerName || 'Nhà cung cấp / Thầu phụ',
        subtitle:
          remainingPo > 0
            ? `${scopeText} · Còn phải trả: ${vndNumFmt.format(remainingPo)} đ`
            : `${scopeText} · Đã thanh toán đủ`,
        grossAmount: committedGross,
        vatDeducted: committedStripped.inputVatAmount,
        netAmount: committedStripped.netAmount,
        taxNote:
          tncnPct > 0
            ? `TNCN ${tncnPct}% (Không khấu trừ VAT)`
            : vatPct > 0
            ? `VAT ${vatPct}%`
            : 'Không VAT',
      });
    }
  }

  // --------------------------------------------------------------------------
  // BƯỚC 3: Phân loại sạch `project.expenses` đã duyệt vào đúng 1 trong 3 nhóm dòng tiền
  //         và bóc tách VAT đầu vào + phân loại vào 3 nhóm kế toán
  // --------------------------------------------------------------------------
  let group2OutOfPocketPaid = 0;
  let group3InternalExpensesPaid = 0;
  let group4TaxAndInvoiceFeesPaid = 0;

  for (const exp of project.expenses ?? []) {
    if (!isExpenseApproved(exp)) continue;
    const wf = String(exp.workflowStatus ?? '').trim().toUpperCase();
    if (wf === 'CANCELLED' || wf === 'REJECTED') continue;
    if (advanceLinkedExpenseIds.has(exp.id)) continue;
    if (isConstructionAdvanceExpense(exp)) continue;
    if (isExpensePaidFromSiteAdvance(exp)) continue;

    const amountAfterTax = Math.max(0, Math.round(calculateExpenseAfterTax(exp)));
    if (amountAfterTax <= 0) continue;

    const vatPct = Math.max(0, Number(exp.vatPercent) || 0);
    const tncnPct = Math.max(0, Number(exp.tncnPercent) || 0);
    const stripped = stripInputVatFromGross(amountAfterTax, vatPct, tncnPct);

    netActualSpent += stripped.netAmount;
    netCommittedSpend += stripped.netAmount;
    inputVatDeducted += stripped.inputVatAmount;

    let sourceGroup: 2 | 3 | 4 = 3;
    if (isTaxOrInvoiceFeeExpense(exp)) {
      group4TaxAndInvoiceFeesPaid += amountAfterTax;
      sourceGroup = 4;
    } else if (isOutOfPocketOrLegacySettledAdvanceExpense(exp)) {
      group2OutOfPocketPaid += amountAfterTax;
      sourceGroup = 2;
    } else {
      group3InternalExpensesPaid += amountAfterTax;
      sourceGroup = 3;
    }

    const bucket = classifyCostAccountingBucket(
      exp.category,
      `${exp.description || ''} ${exp.note || ''}`,
      sourceGroup
    );
    addToBucket(bucket, stripped.netAmount);

    if (stripped.netAmount > 0) {
      costBreakdownItems.push({
        id: `exp-${exp.id}`,
        bucket,
        sourceBadge:
          sourceGroup === 4
            ? 'Thuế & Phí HĐ'
            : sourceGroup === 2
            ? 'Hoàn ứng'
            : 'Chi phí ngoài',
        title: (exp.description || exp.note || '').trim() || 'Khoản chi dự án',
        subtitle: String(exp.category || 'Chi phí phát sinh / nội bộ'),
        grossAmount: amountAfterTax,
        vatDeducted: stripped.inputVatAmount,
        netAmount: stripped.netAmount,
        taxNote:
          tncnPct > 0
            ? `TNCN ${tncnPct}%`
            : vatPct > 0
            ? `VAT ${vatPct}%`
            : 'Không VAT',
      });
    }
  }

  // --------------------------------------------------------------------------
  // BƯỚC 4: Tổng hợp 4 nhóm dòng tiền & Chiết tính Lợi nhuận Ròng Sau Thuế chuẩn kế toán
  // --------------------------------------------------------------------------
  const group2TotalPaid = group2SiteAdvancesPaid + group2OutOfPocketPaid;
  const nonPoActualPaid =
    group2TotalPaid + group3InternalExpensesPaid + group4TaxAndInvoiceFeesPaid;
  const validOtherExpensesActualPaid =
    group2OutOfPocketPaid + group3InternalExpensesPaid + group4TaxAndInvoiceFeesPaid;

  const totalActualSpent = group1PoActualPaid + nonPoActualPaid;
  // Tổng Cam Kết Chi Dự Án = Tổng giá trị cam kết của toàn bộ các khoản chi hợp lệ (PO/KT-02 + Tạm ứng/Ngoài PO + Nội bộ + Thuế/Phí, đã chống cộng đúp)
  const totalCommittedSpend = Math.max(group1PoCommitted + nonPoActualPaid, totalActualSpent);
  // Công thức đối trừ tổng thể bắt buộc: Dự chi = Math.max(0, Tổng Cam Kết Chi Dự Án - Thực chi)
  // Đảm bảo tuyệt đối Thực chi + Dự chi === Tổng Cam Kết Chi Dự Án, không bao giờ cộng thừa
  const totalProjectedPayable = Math.max(0, totalCommittedSpend - totalActualSpent);
  // LUÔN hạch toán trên Tổng Cam Kết Chi (không bỏ sót công nợ PO chưa trả ngay cả khi dự án COMPLETED)
  const effectiveTotalCost = totalCommittedSpend;

  const netProjectedPayable = Math.max(0, netCommittedSpend - netActualSpent);
  const netEffectiveTotalCost =
    netDirectConstructionCost + netFinancialCost + netManagementAndSalesCost;

  // Trạng thái Lợi nhuận: Tạm tính (còn công nợ PO hoặc còn tạm ứng công trường chưa hoàn ứng) vs Thực tế (cả 2 = 0)
  const hasPendingPoPayables = group1PoProjectedPayable > 0;
  const hasOpenSiteAdvances = group2SiteAdvancesOpenPaid > 0;
  const isProfitFinalized = !hasPendingPoPayables && !hasOpenSiteAdvances;

  // 1. Lợi nhuận gộp = Doanh thu thuần (Chưa VAT) - Giá vốn thi công trực tiếp (Chưa VAT)
  const grossProfit = netRevenue - netDirectConstructionCost;
  // 2. Lợi nhuận trước thưởng = Lợi nhuận gộp - Chi phí tài chính - Chi phí quản lý & bán hàng
  const profitBeforeBonus = grossProfit - netFinancialCost - netManagementAndSalesCost;
  const bonusAccrual = computeTeamBonusAccrual(project, {
    netRevenue,
    profitBeforeBonus,
    effectiveContractValue,
    initialBudget,
    actualCost: totalActualSpent,
    isCompleted,
  });
  // 3. Thưởng team là chi phí dự án, trừ trước khi tính TNDN
  const profitBeforeTax = profitBeforeBonus - bonusAccrual.teamBonusCost;
  // 4. Thuế TNDN tạm tính = EBT > 0 ? Math.round(EBT * corporateTaxRate / 100) : 0
  const corporateTaxAmount =
    profitBeforeTax > 0 ? Math.round(profitBeforeTax * (corporateTaxRate / 100)) : 0;
  // 5. Lợi nhuận Ròng Sau Thuế (Net Profit) = EBT - Thuế TNDN tạm tính
  const netProfitAfterTax = profitBeforeTax - corporateTaxAmount;

  const rawNetProfit = netProfitAfterTax;
  const netProfit = Math.max(0, netProfitAfterTax);
  const netProfitMargin =
    netRevenue > 0 ? Math.round((netProfitAfterTax / netRevenue) * 1000) / 10 : 0;

  return {
    effectiveContractValue,
    initialBudget,
    isCompleted,
    hasPendingPoPayables,
    hasOpenSiteAdvances,
    isProfitFinalized,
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
    clientVatRatePercent,
    netRevenue,
    outputVatAmount,
    netDirectConstructionCost,
    netFinancialCost,
    netManagementAndSalesCost,
    netActualSpent,
    netProjectedPayable,
    netCommittedSpend,
    netEffectiveTotalCost,
    inputVatDeducted,
    costBreakdownItems,
    grossProfit,
    profitBeforeBonus,
    teamBonusPoolAmount: bonusAccrual.teamBonusPoolAmount,
    teamBonusSchedulePenalty: bonusAccrual.teamBonusSchedulePenalty,
    teamBonusBudgetPenalty: bonusAccrual.teamBonusBudgetPenalty,
    teamBonusSettlementPenalty: bonusAccrual.teamBonusSettlementPenalty,
    teamBonusPenaltyAmount: bonusAccrual.teamBonusPenaltyAmount,
    teamBonusCost: bonusAccrual.teamBonusCost,
    profitBeforeTax,
    corporateTaxRate,
    corporateTaxAmount,
    netProfitAfterTax,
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
 *   + Căn cứ PRE_VAT: Doanh thu Quyết toán / Hợp đồng CĐT đã lưu (số này vốn đã trước VAT).
 *   + Căn cứ POST_VAT (mặc định): Doanh thu sau VAT = Math.round(effectiveContractValue * (1 + vatRatePercent / 100)).
 *   + Tổng Quỹ Thưởng Team = Math.round(revenueBaseAmount * (percent / 100)).
 */
export function computeRevenueBonusPool(
  project: Pick<
    Project,
    'revenueBonusConfig' | 'contractValue' | 'contractVariations' | 'clientPaymentTerms' | 'clientVatRatePercent'
  >,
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
      : getProjectClientVatRatePercent(project);
  const percent =
    typeof cfg?.percent === 'number' && Number.isFinite(cfg.percent) && cfg.percent >= 0
      ? Math.min(100, Math.round(cfg.percent * 100) / 100)
      : 0;

  const revenueBaseAmount =
    basis === 'PRE_VAT' || vatRatePercent <= 0
      ? effectiveContractValue
      : Math.round(effectiveContractValue * (1 + vatRatePercent / 100));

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

export const DEFAULT_PROFIT_THRESHOLD_PERCENT = 25;

export function getProjectProfitThresholdPercent(
  project: Pick<Project, 'profitThresholdPercent'>
): number {
  const raw = project.profitThresholdPercent;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.min(100, Math.round(raw * 100) / 100);
  }
  return DEFAULT_PROFIT_THRESHOLD_PERCENT;
}

export function getProjectExcessTeamSharePercent(
  project: Pick<Project, 'excessProfitTeamSharePercent'>
): number {
  const raw = project.excessProfitTeamSharePercent;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.min(100, Math.round(raw * 100) / 100);
  }
  return 0;
}

export interface ProfitBasedBonusPoolResult {
  profitThresholdPercent: number;
  thresholdProfitAmount: number;
  isExceedingThreshold: boolean;
  excessProfitAmount: number;
  excessProfitPercent: number;
  excessTeamSharePercent: number;
  excessCompanySharePercent: number;
  baseTeamBonusPool: number;
  excessTeamBonusPool: number;
  companyExcessShare: number;
  bonusPoolAmount: number;
}

function addDaysToIsoDate(dateStr: string, days: number): string {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function diffIsoDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00`).getTime();
  const b = new Date(`${dateB}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / (1000 * 3600 * 24));
}

export interface TeamBonusAccrualResult {
  teamBonusPoolAmount: number;
  teamBonusSchedulePenalty: number;
  teamBonusBudgetPenalty: number;
  teamBonusSettlementPenalty: number;
  teamBonusPenaltyAmount: number;
  teamBonusCost: number;
}

/**
 * Quỹ thưởng team tính trên lợi nhuận trước thưởng.
 * Chi phí thưởng trừ trước TNDN = quỹ thưởng sau khi trừ phạt.
 */
export function computeTeamBonusAccrual(
  project: Project,
  input: {
    netRevenue: number;
    profitBeforeBonus: number;
    effectiveContractValue: number;
    initialBudget: number;
    actualCost: number;
    isCompleted: boolean;
  }
): TeamBonusAccrualResult {
  const revenueBonus = computeRevenueBonusPool(project, input.effectiveContractValue);
  const profitPool = computeProfitBasedBonusPool(
    project,
    input.netRevenue,
    input.profitBeforeBonus
  );
  const teamBonusPoolAmount = revenueBonus.enabled
    ? revenueBonus.bonusPoolAmount
    : profitPool.bonusPoolAmount;

  const taskEnds = (project.scheduleTasks ?? [])
    .map((task) => task.actualEnd || task.plannedEnd)
    .filter(Boolean)
    .sort();
  const maxTaskEnd = taskEnds.length > 0 ? taskEnds[taskEnds.length - 1] : '';
  const currentExpectedEndDate =
    project.completedDate ||
    project.expectedCompletionDate ||
    (maxTaskEnd && maxTaskEnd > project.endDate ? maxTaskEnd : project.endDate);

  const scheduleDelayDays =
    currentExpectedEndDate && project.endDate
      ? Math.max(0, diffIsoDays(currentExpectedEndDate, project.endDate))
      : 0;
  const autoSchedulePenalty =
    scheduleDelayDays > 0
      ? Math.round(scheduleDelayDays * 0.001 * input.effectiveContractValue)
      : 0;
  const overBudgetAmount = Math.max(0, input.actualCost - input.initialBudget);
  const autoBudgetPenalty = Math.round(overBudgetAmount);

  const settlementDueDays = project.settlementDueDays ?? 30;
  const settlementBaseDate =
    project.completedDate || currentExpectedEndDate || project.endDate;
  const settlementDueDate = addDaysToIsoDate(settlementBaseDate, settlementDueDays);
  const todayStr = new Date().toISOString().slice(0, 10);
  const settlementRefDate =
    project.settlementCompletedDate || (input.isCompleted ? todayStr : '');
  const settlementDelayDays =
    settlementRefDate && settlementDueDate
      ? Math.max(0, diffIsoDays(settlementRefDate, settlementDueDate))
      : 0;
  const settlementDelayMonths =
    settlementDelayDays > 0 ? Math.round((settlementDelayDays / 30) * 100) / 100 : 0;
  const autoSettlementPenalty =
    settlementDelayMonths > 0
      ? Math.round(settlementDelayMonths * 0.01 * Math.max(0, input.profitBeforeBonus))
      : 0;
  const autoTotalPenalty = autoSchedulePenalty + autoBudgetPenalty + autoSettlementPenalty;

  const overrideValue = project.penaltyAdjustment?.approvedAmount;
  const isPenaltyOverridden =
    typeof overrideValue === 'number' && Number.isFinite(overrideValue);
  const effectiveTotalPenalty = isPenaltyOverridden
    ? Math.max(0, Math.round(overrideValue))
    : revenueBonus.enabled
      ? 0
      : autoTotalPenalty;

  let teamBonusSchedulePenalty =
    revenueBonus.enabled && !isPenaltyOverridden ? 0 : autoSchedulePenalty;
  let teamBonusBudgetPenalty =
    revenueBonus.enabled && !isPenaltyOverridden ? 0 : autoBudgetPenalty;
  let teamBonusSettlementPenalty =
    revenueBonus.enabled && !isPenaltyOverridden ? 0 : autoSettlementPenalty;

  if (isPenaltyOverridden) {
    if (effectiveTotalPenalty === 0) {
      teamBonusSchedulePenalty = 0;
      teamBonusBudgetPenalty = 0;
      teamBonusSettlementPenalty = 0;
    } else if (autoTotalPenalty === 0) {
      teamBonusSchedulePenalty = effectiveTotalPenalty;
      teamBonusBudgetPenalty = 0;
      teamBonusSettlementPenalty = 0;
    } else {
      const ratio = effectiveTotalPenalty / autoTotalPenalty;
      teamBonusSchedulePenalty = Math.min(
        effectiveTotalPenalty,
        Math.round(autoSchedulePenalty * ratio)
      );
      teamBonusBudgetPenalty = Math.min(
        effectiveTotalPenalty - teamBonusSchedulePenalty,
        Math.round(autoBudgetPenalty * ratio)
      );
      teamBonusSettlementPenalty = Math.max(
        0,
        effectiveTotalPenalty - teamBonusSchedulePenalty - teamBonusBudgetPenalty
      );
    }
  }

  const teamBonusPenaltyAmount = Math.min(
    teamBonusPoolAmount,
    Math.max(0, teamBonusSchedulePenalty + teamBonusBudgetPenalty + teamBonusSettlementPenalty)
  );
  const teamBonusCost = Math.max(0, teamBonusPoolAmount - teamBonusPenaltyAmount);

  return {
    teamBonusPoolAmount,
    teamBonusSchedulePenalty,
    teamBonusBudgetPenalty,
    teamBonusSettlementPenalty,
    teamBonusPenaltyAmount,
    teamBonusCost,
  };
}

/**
 * Tính Quỹ thưởng Team theo cấu hình động của Giám đốc (SUPER_ADMIN):
 * - Căn cứ là lợi nhuận trước thưởng, chưa trừ TNDN.
 * - Ngưỡng tỷ suất mục tiêu (%): mặc định 25% (có thể điều chỉnh).
 * - Khi lợi nhuận trước thưởng > ngưỡng mục tiêu: phần vượt ngưỡng chia theo tỷ lệ Team % / Công ty do Giám đốc đặt.
 */
export function computeProfitBasedBonusPool(
  project: Pick<
    Project,
    'bonusPoolRate' | 'profitThresholdPercent' | 'excessProfitTeamSharePercent'
  >,
  revenueBase: number,
  rawNetProfit: number
): ProfitBasedBonusPoolResult {
  const safeRevenue = Math.max(0, Math.round(Number(revenueBase) || 0));
  const profitThresholdPercent = getProjectProfitThresholdPercent(project);
  const excessTeamSharePercent = getProjectExcessTeamSharePercent(project);
  const excessCompanySharePercent = Math.round((100 - excessTeamSharePercent) * 100) / 100;
  const thresholdProfitAmount = Math.round(safeRevenue * (profitThresholdPercent / 100));
  const netProfit = Math.max(0, rawNetProfit);
  const isExceedingThreshold = safeRevenue > 0 && rawNetProfit > thresholdProfitAmount;
  const excessProfitAmount = isExceedingThreshold
    ? Math.max(0, netProfit - thresholdProfitAmount)
    : 0;
  const excessProfitPercent =
    safeRevenue > 0 && isExceedingThreshold
      ? Math.round((excessProfitAmount / safeRevenue) * 1000) / 10
      : 0;

  if (rawNetProfit <= 0) {
    return {
      profitThresholdPercent,
      thresholdProfitAmount,
      isExceedingThreshold: false,
      excessProfitAmount: 0,
      excessProfitPercent: 0,
      excessTeamSharePercent,
      excessCompanySharePercent,
      baseTeamBonusPool: 0,
      excessTeamBonusPool: 0,
      companyExcessShare: 0,
      bonusPoolAmount: 0,
    };
  }

  const bonusPoolRate = Math.max(0, Number(project.bonusPoolRate) || 0);
  const baseProfitForPool = isExceedingThreshold
    ? Math.max(0, thresholdProfitAmount)
    : netProfit;
  const baseTeamBonusPool = Math.round(baseProfitForPool * (bonusPoolRate / 100));
  const excessTeamBonusPool = isExceedingThreshold
    ? Math.round(excessProfitAmount * (excessTeamSharePercent / 100))
    : 0;
  const companyExcessShare = isExceedingThreshold
    ? Math.max(0, excessProfitAmount - excessTeamBonusPool)
    : 0;
  const bonusPoolAmount = Math.max(0, baseTeamBonusPool + excessTeamBonusPool);

  return {
    profitThresholdPercent,
    thresholdProfitAmount,
    isExceedingThreshold,
    excessProfitAmount,
    excessProfitPercent,
    excessTeamSharePercent,
    excessCompanySharePercent,
    baseTeamBonusPool,
    excessTeamBonusPool,
    companyExcessShare,
    bonusPoolAmount,
  };
}

