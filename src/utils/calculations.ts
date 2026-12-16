import {
  ClientPaymentTerms,
  ClientSettlementAddendum,
  ContractorEditLog,
  DepartedBonusDecision,
  ExpenseCategory,
  ExpenseItem,
  MaterialItem,
  Payment70Status,
  PenaltyAdjustmentHistoryItem,
  PenaltyAdjustmentState,
  Project,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  RoleId,
  SampleItem,
  ScheduleTask,
  UserAccount,
} from '../types/nikkoh';
import {
  canDelegateSubcontractorsToPm,
  canDirectAssignQuestAfter24h,
  canManageProjectContractors,
} from './permissions';
import {
  calculateExpectedCostBudget,
  calculateExpenseAfterTax,
  calculateProjectFinancials,
  classifyCostAccountingBucket,
  ClientSettlementBreakdown,
  computeClientSettlementBreakdown,
  computeProfitBasedBonusPool,
  computeRevenueBonusPool,
  CostAccountingBucket,
  DEFAULT_CLIENT_VAT_RATE_PERCENT,
  DEFAULT_CORPORATE_TAX_RATE_PERCENT,
  getEffectiveContractValue,
  getInitialBudgetTotal,
  getOriginalContractValue,
  getProjectClientVatRatePercent,
  getProjectCorporateTaxRatePercent,
  getUnifiedSettlementAddenda,
  isExpenseActiveRecord,
  isExpenseApproved,
  isExpensePaidFromSiteAdvance,
  isOutOfPocketOrLegacySettledAdvanceExpense,
  isTaxOrInvoiceFeeExpense,
  ProjectFinancialsSummary,
  RevenueBonusPoolResult,
  sanitizeSettlementAddenda,
  stripInputVatFromGross,
} from './projectFinancials';
import {
  diffContractorEdits,
  validateContractorForHandover,
} from './subcontractors';
import {
  getOpenAdvanceExpenseIds,
} from './siteSupervisorWorkflow';
import {
  getActiveUserMap,
  getEligibleBonusMemberIds,
  getVerifiedProjectMemberIds,
  sanitizeBonusShareItems,
} from './projectTeamSanitizer';

export {
  calculateExpectedCostBudget,
  calculateExpenseAfterTax,
  calculateProjectFinancials,
  classifyCostAccountingBucket,
  computeClientSettlementBreakdown,
  computeRevenueBonusPool,
  DEFAULT_CLIENT_VAT_RATE_PERCENT,
  DEFAULT_CORPORATE_TAX_RATE_PERCENT,
  getEffectiveContractValue,
  getInitialBudgetTotal,
  getOriginalContractValue,
  getProjectClientVatRatePercent,
  getProjectCorporateTaxRatePercent,
  getUnifiedSettlementAddenda,
  isExpenseActiveRecord,
  isExpenseApproved,
  isExpensePaidFromSiteAdvance,
  isOutOfPocketOrLegacySettledAdvanceExpense,
  isTaxOrInvoiceFeeExpense,
  sanitizeSettlementAddenda,
  stripInputVatFromGross,
};
export type {
  ClientSettlementBreakdown,
  CostAccountingBucket,
  ProjectFinancialsSummary,
  RevenueBonusPoolResult,
};

export const SMALL_PROJECT_THRESHOLD_VND = 1_000_000_000;

export function isAutoSmallProject(contractValue: number): boolean {
  return contractValue > 0 && contractValue < SMALL_PROJECT_THRESHOLD_VND;
}

export function calculateTotalContractorQuotes(
  contractors?: ProjectContractor[]
): number {
  if (!contractors || contractors.length === 0) return 0;
  return contractors.reduce(
    (sum, c) => sum + normalizeNonNegativeVnd(c.quotedAmount),
    0
  );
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

export function sanitizeProjectContractor(c: ProjectContractor): ProjectContractor {
  const initialQuoted =
    typeof c.initialQuotedAmount === 'number' && Number.isFinite(c.initialQuotedAmount)
      ? normalizeNonNegativeVnd(c.initialQuotedAmount)
      : undefined;
  const advPct =
    c.paymentMethod === 'INSTALLMENT_ADVANCE' &&
    typeof c.advancePercent === 'number' &&
    Number.isFinite(c.advancePercent)
      ? Math.round(Math.min(100, Math.max(0, c.advancePercent)) * 10) / 10
      : undefined;

  return {
    ...c,
    name: c.name.trim(),
    trade: c.trade.trim(),
    contactPerson: c.contactPerson?.trim() || undefined,
    contactPhone: c.contactPhone?.trim() || undefined,
    initialQuotedAmount: initialQuoted && initialQuoted > 0 ? initialQuoted : undefined,
    quotedAmount: normalizeNonNegativeVnd(c.quotedAmount),
    paymentMethod: c.paymentMethod,
    advancePercent: advPct,
    note: c.note.trim(),
  };
}

export function applyProjectInfoBudgetUpdate(
  project: Project,
  updates: ProjectInfoBudgetUpdate
): Project {
  const contractValue = normalizeNonNegativeVnd(updates.contractValue);
  const contractors = updates.contractors
    ? updates.contractors.map(sanitizeProjectContractor)
    : project.contractors;

  const estimatedSubcontractorCost = updates.contractors
    ? calculateTotalContractorQuotes(contractors)
    : normalizeNonNegativeVnd(updates.estimatedSubcontractorCost);

  const estimatedMaterialCost = normalizeNonNegativeVnd(updates.estimatedMaterialCost);
  const managementCost = normalizeNonNegativeVnd(updates.managementCost);
  const diplomaticCost = normalizeNonNegativeVnd(updates.diplomaticCost);
  const expectedProfitMargin = normalizePercentage(updates.expectedProfitMargin, 0, 100);
  const bonusPoolRate = normalizePercentage(updates.bonusPoolRate, 0, 100);
  const profitThresholdPercent =
    typeof updates.profitThresholdPercent === 'number' && Number.isFinite(updates.profitThresholdPercent)
      ? normalizePercentage(updates.profitThresholdPercent, 0, 100)
      : project.profitThresholdPercent;
  const excessProfitTeamSharePercent =
    typeof updates.excessProfitTeamSharePercent === 'number' &&
    Number.isFinite(updates.excessProfitTeamSharePercent)
      ? normalizePercentage(updates.excessProfitTeamSharePercent, 0, 100)
      : project.excessProfitTeamSharePercent;
  const suppliers =
    updates.suppliers.length > 0
      ? updates.suppliers.map((s) => s.trim()).filter(Boolean)
      : (contractors ?? []).map((c) => c.name).filter(Boolean);

  const warrantyDurationMonths =
    typeof updates.warrantyDurationMonths === 'number' && Number.isFinite(updates.warrantyDurationMonths)
      ? Math.max(0, Math.min(120, Math.round(updates.warrantyDurationMonths)))
      : project.warrantyDurationMonths ?? 12;
  const warrantyRetentionPercent =
    typeof updates.warrantyRetentionPercent === 'number' && Number.isFinite(updates.warrantyRetentionPercent)
      ? Math.round(Math.min(50, Math.max(0, updates.warrantyRetentionPercent)) * 10) / 10
      : project.warrantyRetentionPercent ?? 5;

  const updatedOriginalContract =
    contractValue + (project.contractVariations ?? []).reduce((sum, v) => sum + v.amount, 0);
  const rawActualOriginal = updates.clientPaymentTerms?.actualOriginalContractValue;
  const cleanedActualOriginal =
    typeof rawActualOriginal === 'number' &&
    Number.isFinite(rawActualOriginal) &&
    rawActualOriginal >= 0
      ? Math.round(rawActualOriginal)
      : undefined;
  const cleanedAddenda =
    updates.clientPaymentTerms?.settlementAddenda !== undefined
      ? sanitizeSettlementAddenda(updates.clientPaymentTerms.settlementAddenda)
      : undefined;

  const sanitizedDeductions = Array.isArray(updates.settlementDeductions)
    ? updates.settlementDeductions
        .map((d) => ({
          ...d,
          id: d.id?.trim() || `csd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: (d.title ?? '').trim(),
          amount: Number.isFinite(Number(d.amount)) ? Math.max(0, Math.round(Number(d.amount))) : 0,
          date: d.date?.trim() || undefined,
          note: d.note?.trim() || undefined,
        }))
        .filter((d) => d.title.length > 0 && d.amount > 0)
    : undefined;

  const legacyDeductionsForBreakdown =
    sanitizedDeductions !== undefined
      ? sanitizedDeductions
      : cleanedAddenda !== undefined
        ? []
        : project.clientPaymentTracking?.settlementDeductions;

  const rawDiscount =
    updates.clientPaymentTerms?.settlementDiscountAmount ??
    project.clientPaymentTerms?.settlementDiscountAmount;
  const cleanedDiscount =
    typeof rawDiscount === 'number' && Number.isFinite(rawDiscount) && rawDiscount > 0
      ? Math.round(rawDiscount)
      : undefined;
  const rawManualOverride =
    updates.clientPaymentTerms?.manualSettlementOverride ??
    project.clientPaymentTerms?.manualSettlementOverride;
  const rawActualSettlement =
    updates.clientPaymentTerms?.actualSettlementValue ?? updates.actualSettlementValue;
  const fallbackBreakdown = computeClientSettlementBreakdown(
    updatedOriginalContract,
    {
      actualOriginalContractValue: cleanedActualOriginal,
      settlementAddenda: cleanedAddenda,
      settlementDiscountAmount: cleanedDiscount,
      manualSettlementOverride: Boolean(rawManualOverride),
      actualSettlementValue: rawActualSettlement,
    },
    legacyDeductionsForBreakdown
  );
  const persistedActualOriginal =
    cleanedActualOriginal !== undefined
      ? cleanedActualOriginal
      : fallbackBreakdown.actualOriginalContractValue !== updatedOriginalContract
        ? fallbackBreakdown.actualOriginalContractValue
        : undefined;
  const unifiedAddenda = fallbackBreakdown.settlementAddenda;
  const cleanedActualSettlement = fallbackBreakdown.hasSettlementAdjustment
    ? fallbackBreakdown.finalSettlementValue
    : undefined;
  const cleanedAddendumNumber =
    (updates.clientPaymentTerms?.settlementAddendumNumber ?? updates.settlementAddendumNumber)
      ?.trim() || undefined;

  const cleanedClientVatRate =
    typeof updates.clientPaymentTerms?.clientVatRatePercent === 'number' &&
    Number.isFinite(updates.clientPaymentTerms.clientVatRatePercent) &&
    updates.clientPaymentTerms.clientVatRatePercent >= 0
      ? Math.round(Math.min(50, updates.clientPaymentTerms.clientVatRatePercent) * 10) / 10
      : project.clientPaymentTerms?.clientVatRatePercent ?? project.clientVatRatePercent;

  const nextClientPaymentTerms = updates.clientPaymentTerms
    ? {
        advance1Percent: Math.round(Math.min(100, Math.max(0, updates.clientPaymentTerms.advance1Percent)) * 10) / 10,
        payment2Percent: Math.round(Math.min(100, Math.max(0, updates.clientPaymentTerms.payment2Percent)) * 10) / 10,
        warrantyMode: updates.clientPaymentTerms.warrantyMode,
        warrantyGuaranteeStartDate:
          updates.clientPaymentTerms.warrantyMode === 'BANK_GUARANTEE'
            ? updates.clientPaymentTerms.warrantyGuaranteeStartDate?.trim() || undefined
            : undefined,
        warrantyGuaranteeEndDate:
          updates.clientPaymentTerms.warrantyMode === 'BANK_GUARANTEE'
            ? updates.clientPaymentTerms.warrantyGuaranteeEndDate?.trim() || undefined
            : undefined,
        expectedAdvance1Date:
          updates.clientPaymentTerms.expectedAdvance1Date?.trim() || undefined,
        expectedPayment2Date:
          updates.clientPaymentTerms.expectedPayment2Date?.trim() || undefined,
        expectedSettlementDate:
          updates.clientPaymentTerms.expectedSettlementDate?.trim() || undefined,
        actualOriginalContractValue: persistedActualOriginal,
        settlementAddenda: unifiedAddenda.length > 0 ? unifiedAddenda : undefined,
        settlementDiscountAmount: cleanedDiscount,
        manualSettlementOverride: fallbackBreakdown.manualSettlementOverride ? true : undefined,
        actualSettlementValue: cleanedActualSettlement,
        settlementAddendumNumber: cleanedAddendumNumber,
        clientVatRatePercent: cleanedClientVatRate,
      }
    : cleanedActualSettlement !== undefined || cleanedAddendumNumber !== undefined
      ? {
          advance1Percent: project.clientPaymentTerms?.advance1Percent ?? 30,
          payment2Percent: project.clientPaymentTerms?.payment2Percent ?? 40,
          warrantyMode: project.clientPaymentTerms?.warrantyMode ?? 'CASH_RETENTION',
          warrantyGuaranteeStartDate: project.clientPaymentTerms?.warrantyGuaranteeStartDate,
          warrantyGuaranteeEndDate: project.clientPaymentTerms?.warrantyGuaranteeEndDate,
          expectedAdvance1Date: project.clientPaymentTerms?.expectedAdvance1Date,
          expectedPayment2Date: project.clientPaymentTerms?.expectedPayment2Date,
          expectedSettlementDate: project.clientPaymentTerms?.expectedSettlementDate,
          actualOriginalContractValue: persistedActualOriginal,
          settlementAddenda: unifiedAddenda.length > 0 ? unifiedAddenda : undefined,
          settlementDiscountAmount: cleanedDiscount,
          manualSettlementOverride: fallbackBreakdown.manualSettlementOverride ? true : undefined,
          actualSettlementValue: cleanedActualSettlement,
          settlementAddendumNumber: cleanedAddendumNumber,
          clientVatRatePercent: cleanedClientVatRate,
        }
      : project.clientPaymentTerms;

  const guaranteeDateChanged =
    Boolean(updates.clientPaymentTerms) &&
    (project.clientPaymentTerms?.warrantyMode !== nextClientPaymentTerms?.warrantyMode ||
      project.clientPaymentTerms?.warrantyGuaranteeEndDate !==
        nextClientPaymentTerms?.warrantyGuaranteeEndDate);

  let nextClientPaymentTracking = project.clientPaymentTracking;
  if (guaranteeDateChanged && nextClientPaymentTracking) {
    nextClientPaymentTracking = {
      ...nextClientPaymentTracking,
      warrantyGuaranteePreExpiryAlertSentAt: undefined,
      warrantyGuaranteeExpiryAlertSentAt: undefined,
    };
  }
  if (
    nextClientPaymentTracking &&
    (sanitizedDeductions !== undefined || cleanedAddenda !== undefined)
  ) {
    nextClientPaymentTracking = {
      ...nextClientPaymentTracking,
      settlementDeductions: [],
    };
  }

  const nextContractManagement = updates.winningQuotation
    ? {
        ...(project.contractManagement ?? {
          status: 'DRAFTING' as const,
          templates: [],
          stageForms: [],
        }),
        winningQuotation: updates.winningQuotation,
        winningBidValue:
          updates.winningQuotation.winningBidValue ||
          updates.winningQuotation.totalAfterVat ||
          contractValue,
      }
    : project.contractManagement;

  return {
    ...project,
    name: updates.name.trim(),
    client: updates.client.trim(),
    location: updates.location.trim(),
    startDate: updates.startDate,
    endDate: updates.endDate,
    contractValue,
    estimatedSubcontractorCost,
    estimatedMaterialCost,
    managementCost,
    diplomaticCost,
    expectedProfitMargin,
    bonusPoolRate,
    profitThresholdPercent,
    excessProfitTeamSharePercent,
    suppliers,
    budgetMode: updates.budgetMode ?? project.budgetMode,
    contractors,
    warrantyDurationMonths,
    warrantyRetentionPercent,
    clientPaymentTerms: nextClientPaymentTerms,
    clientPaymentTracking: nextClientPaymentTracking,
    clientVatRatePercent: cleanedClientVatRate ?? project.clientVatRatePercent,
    contractManagement: nextContractManagement,
    isAutoSmallProject: isAutoSmallProject(contractValue),
  };
}

export function getTotalExpensesAfterTax(project: Project): number {
  return calculateProjectFinancials(project).totalActualSpent;
}

export function getTotalExpensesPreTax(project: Project): number {
  const openAdvanceExpenseIds = getOpenAdvanceExpenseIds(project);
  return project.expenses
    .filter((e) => isExpenseApproved(e) && !openAdvanceExpenseIds.has(e.id))
    .reduce((sum, e) => sum + e.preTaxAmount, 0);
}

export interface BudgetAlertState {
  initialBudget: number;
  actualTotal: number;
  utilizationPercent: number;
  shouldTriggerAdvanceRequest: boolean; // >= 67%
  isOverTotalBudget: boolean;          // > 100%
  overBudgetCategories: ExpenseCategory[];
}

export function evaluateBudgetAlerts(project: Project): BudgetAlertState {
  const initialBudget = getInitialBudgetTotal(project);
  const actualTotal = getTotalExpensesAfterTax(project);
  const utilizationPercent = initialBudget > 0 ? Math.round((actualTotal / initialBudget) * 1000) / 10 : 0;

  const categoryBudgets: Partial<Record<ExpenseCategory, number>> = {
    'Thầu phụ thi công': project.estimatedSubcontractorCost,
    'Vật tư hoàn thiện': project.estimatedMaterialCost,
    'Chi phí quản lý': project.managementCost,
    'Chi phí ngoại giao': project.diplomaticCost,
  };

  const categoryTotals: Partial<Record<ExpenseCategory, number>> = {};
  for (const exp of project.expenses.filter(isExpenseApproved)) {
    categoryTotals[exp.category] = (categoryTotals[exp.category] ?? 0) + calculateExpenseAfterTax(exp);
  }

  const overBudgetCategories: ExpenseCategory[] = [];
  for (const [cat, limit] of Object.entries(categoryBudgets) as [ExpenseCategory, number][]) {
    if (limit > 0 && (categoryTotals[cat] ?? 0) > limit) {
      overBudgetCategories.push(cat);
    }
  }

  return {
    initialBudget,
    actualTotal,
    utilizationPercent,
    shouldTriggerAdvanceRequest: utilizationPercent >= 67,
    isOverTotalBudget: initialBudget > 0 && actualTotal > initialBudget,
    overBudgetCategories,
  };
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00`).getTime();
  const b = new Date(`${dateB}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / (1000 * 3600 * 24));
}

export interface MaterialDelayEvaluation {
  estimatedArrivalDate: string;
  bufferDays: number; // positive means arrives early, negative means late
  isLateOrAtRisk: boolean; // true if bufferDays <= 3 and not yet on site
  statusLabel: 'Đúng hạn' | 'Cảnh báo cận hạn (<= 3 ngày)' | 'Trễ tiến độ';
}

/**
 * Tự động tính Ngày đặt hàng + Thời gian SX.
 * Nếu trễ hoặc sát Ngày cần có mặt tại công trường trong vòng 3 ngày -> cảnh báo đỏ.
 */
export function evaluateMaterialTiming(item: MaterialItem): MaterialDelayEvaluation {
  if (item.status === 'Đã tới công trường') {
    const est = item.orderDate ? addDaysToDateStr(item.orderDate, item.productionDays) : item.requiredOnSiteDate;
    return {
      estimatedArrivalDate: est,
      bufferDays: 99,
      isLateOrAtRisk: false,
      statusLabel: 'Đúng hạn',
    };
  }
  if (!item.orderDate || !item.requiredOnSiteDate) {
    return {
      estimatedArrivalDate: '',
      bufferDays: 0,
      isLateOrAtRisk: false,
      statusLabel: 'Đúng hạn',
    };
  }
  const estimatedArrivalDate = addDaysToDateStr(item.orderDate, item.productionDays);
  const bufferDays = diffDays(item.requiredOnSiteDate, estimatedArrivalDate);
  if (bufferDays < 0) {
    return {
      estimatedArrivalDate,
      bufferDays,
      isLateOrAtRisk: true,
      statusLabel: 'Trễ tiến độ',
    };
  }
  if (bufferDays <= 3) {
    return {
      estimatedArrivalDate,
      bufferDays,
      isLateOrAtRisk: true,
      statusLabel: 'Cảnh báo cận hạn (<= 3 ngày)',
    };
  }
  return {
    estimatedArrivalDate,
    bufferDays,
    isLateOrAtRisk: false,
    statusLabel: 'Đúng hạn',
  };
}

export interface SampleAlertEvaluation {
  alertLevel: 'none' | 'warning' | 'danger';
  reason: string;
}

/**
 * Cảnh báo mẫu:
 * - Tô Vàng/Cam mẫu "Chưa trình" khi sát hạn phản hồi / đặt hàng SX (<= 5 ngày).
 * - Tô Đỏ nếu quá Hạn phản hồi mà Chủ đầu tư chưa duyệt.
 */
export function evaluateSampleAlert(sample: SampleItem, referenceDate: string): SampleAlertEvaluation {
  if (sample.status === 'Đã duyệt - Approved') {
    return { alertLevel: 'none', reason: '' };
  }
  if (sample.responseDueDate) {
    const daysLeft = diffDays(sample.responseDueDate, referenceDate);
    if (daysLeft < 0) {
      return {
        alertLevel: 'danger',
        reason: `Quá hạn phản hồi ${Math.abs(daysLeft)} ngày`,
      };
    }
    if (sample.status === 'Chưa trình' && daysLeft <= 5) {
      return {
        alertLevel: 'warning',
        reason: `Chưa trình · còn ${daysLeft} ngày tới hạn`,
      };
    }
  }
  if (sample.status === 'Yêu cầu trình lại - Revise & Resubmit') {
    return {
      alertLevel: 'warning',
      reason: 'Cần trình lại mẫu theo góp ý CĐT',
    };
  }
  return { alertLevel: 'none', reason: '' };
}

export interface BonusDistributionRow {
  slotKey: string;
  roleId?: UserAccount['role'] | 'RESERVE';
  roleLabel: string;
  userId?: string | null;
  userName: string;
  sharePercentOfPool: number;
  baseBonus: number;
  excessBonus: number;
  grossBonus: number;
  schedulePenalty: number;
  budgetPenalty: number;
  settlementPenalty: number;
  preTaxBonus: number;
  tncnRate: number;
  tncnAmount: number;
  netBonus: number;
  /** @deprecated Alias of preTaxBonus or netBonus for backward table summary */
  amount: number;
  /** Nhân sự đã rời dự án / bàn giao */
  isDeparted?: boolean;
  handoverRecordId?: string;
  departedProgressPercent?: number;
  departedDecision?: DepartedBonusDecision;
  departedReason?: string;
  departedReplacementName?: string;
  departedOriginalSharePercent?: number;
  departedLockedAmount?: number;
}

export interface ProjectBonusSummary {
  effectiveContractValue: number;
  initialBudget: number;
  actualCost: number;
  projectedTotalCost: number;
  /** Thuế suất VAT đầu ra HĐ CĐT (%) */
  clientVatRatePercent: number;
  /** Doanh thu thuần chưa VAT đầu ra */
  netRevenue: number;
  /** VAT đầu ra đã loại trừ */
  outputVatAmount: number;
  /** (1) Giá vốn thi công trực tiếp (Chưa VAT đầu vào) */
  netDirectConstructionCost: number;
  /** (2) Chi phí tài chính — Lãi vay / Phí NH (Chưa VAT đầu vào) */
  netFinancialCost: number;
  /** (3) Chi phí quản lý & bán hàng phân bổ (Chưa VAT đầu vào) */
  netManagementAndSalesCost: number;
  /** Tổng Chi phí thuần áp dụng tính Lợi nhuận (Chưa VAT đầu vào) */
  netEffectiveTotalCost: number;
  /** Tổng VAT đầu vào đã loại trừ */
  inputVatDeducted: number;
  /** Lợi nhuận gộp = Doanh thu thuần - Giá vốn thi công trực tiếp */
  grossProfit: number;
  /** Lợi nhuận thuần trước thuế (EBT) */
  profitBeforeTax: number;
  /** Thuế suất TNDN (%, mặc định 17%) */
  corporateTaxRate: number;
  /** Thuế TNDN tạm tính */
  corporateTaxAmount: number;
  /** Lợi nhuận ròng sau thuế có dấu (âm nếu dự án lỗ) */
  rawNetProfit: number;
  /** Lợi nhuận ròng sau thuế không âm (floor 0) */
  netProfit: number;
  netProfitMargin: number;
  profitThresholdPercent: number;
  thresholdProfitAmount: number;
  /** Alias giữ tương thích cho thresholdProfitAmount */
  standardProfit25: number;
  isExceedingStandard: boolean;
  excessProfitAmount: number;
  excessProfitPercent: number;
  excessTeamSharePercent: number;
  excessCompanySharePercent: number;
  bonusPoolRate: number;
  baseTeamBonusPool: number;
  excessTeamBonusPool: number;
  companyExcessShare: number;
  bonusPoolAmount: number;
  /** True khi Giám đốc (SUPER_ADMIN) bật cơ chế thưởng khuyến khích theo % Doanh thu */
  isRevenueBonusOverride: boolean;
  revenueBonusPercent: number;
  revenueBonusBasis: 'POST_VAT' | 'PRE_VAT';
  revenueBonusVatRate: number;
  revenueBonusBaseAmount: number;
  /** Tổng phần thưởng chốt cố định cho nhân sự đã rời dự án (Phương án A) */
  totalDepartedFixedBonus: number;
  /** Quỹ thưởng còn lại chia cho đội ngũ đang tham gia theo tỷ lệ % */
  activeDistributablePool: number;
  isDirectPMMode: boolean;
  modeLabel: string;

  // Step 2: Real-time tracking indicators & penalties
  currentExpectedEndDate: string;
  scheduleDelayDays: number;
  autoSchedulePenalty: number;
  totalSchedulePenalty: number;
  overBudgetAmount: number;
  autoBudgetPenalty: number;
  totalBudgetPenalty: number;
  settlementDueDate: string;
  settlementRefDate: string;
  settlementDelayDays: number;
  settlementDelayMonths: number;
  autoSettlementPenalty: number;
  totalSettlementPenalty: number;
  autoTotalPenalty: number;
  effectiveTotalPenalty: number;
  isPenaltyOverridden: boolean;

  rows: BonusDistributionRow[];
}

export interface PersonalBonusCashflow {
  roleLabel: string;
  userName: string;
  sharePercentOfPool: number;
  baseBonus: number;
  excessBonus: number;
  schedulePenalty: number;
  budgetPenalty: number;
  settlementPenalty: number;
  preTaxBonus: number;
  tncnRate: number;
  tncnAmount: number;
  netBonus: number;
}

/**
 * Logic tính Thưởng dự kiến & Khấu trừ Real-time (3 Bước):
 * - Bước 1: Quỹ thưởng cơ bản trên lợi nhuận trong ngưỡng mục tiêu (mặc định 25%, Giám đốc điều chỉnh được)
 *   + Vượt ngưỡng: chia theo tỷ lệ Team % / Công ty % do Giám đốc (SUPER_ADMIN) cấu hình (hoặc thưởng theo % Doanh thu).
 *   - Trường hợp 1 (Có GĐDA): GĐDA 35%, PM 25%, Giám sát 15%, QS 10%, Kế toán-Admin 10%, Dự phòng 5%.
 *   - Trường hợp 2 (Không có GĐDA - Giao thẳng PM): PM 40%, QS 25%, Giám sát 25%, Kế toán 10%.
 * - Bước 2: Khấu trừ chậm tiến độ (0.1%/ngày * HĐ), vượt dự toán (100% phần vượt), chậm quyết toán (1%/tháng * Lợi nhuận).
 * - Bước 3: Thuế TNCN tạm tính (mặc định 10% hoặc cấu hình account) & Thực nhận Net.
 */
export function calculateBonusDistribution(
  project: Project,
  users: UserAccount[],
  referenceDate?: string
): ProjectBonusSummary {
  const financials = calculateProjectFinancials(project);
  const effectiveContractValue = financials.effectiveContractValue;
  const initialBudget = financials.initialBudget;
  const actualCost = financials.totalActualSpent;
  const isCompleted = financials.isCompleted;
  const projectedTotalCost = financials.effectiveTotalCost;
  const rawNetProfit = financials.rawNetProfit;
  const netProfit = financials.netProfit;
  const netProfitMargin = financials.netProfitMargin;

  const revenueBonus = computeRevenueBonusPool(project, effectiveContractValue);
  const isRevenueBonusOverride = revenueBonus.enabled;

  const dynamicProfitPool = computeProfitBasedBonusPool(
    project,
    financials.netRevenue,
    rawNetProfit
  );

  const profitThresholdPercent = dynamicProfitPool.profitThresholdPercent;
  const thresholdProfitAmount = dynamicProfitPool.thresholdProfitAmount;
  const standardProfit25 = thresholdProfitAmount;
  const excessTeamSharePercent = dynamicProfitPool.excessTeamSharePercent;
  const excessCompanySharePercent = dynamicProfitPool.excessCompanySharePercent;

  const isExceedingStandard = !isRevenueBonusOverride && dynamicProfitPool.isExceedingThreshold;
  const excessProfitAmount = isExceedingStandard ? dynamicProfitPool.excessProfitAmount : 0;
  const excessProfitPercent = isExceedingStandard ? dynamicProfitPool.excessProfitPercent : 0;

  let baseTeamBonusPool = 0;
  let excessTeamBonusPool = 0;
  let companyExcessShare = 0;
  let bonusPoolAmount = 0;

  if (isRevenueBonusOverride) {
    // Cơ chế thưởng khuyến khích theo % Doanh thu do Giám đốc (SUPER_ADMIN) phê duyệt
    baseTeamBonusPool = revenueBonus.bonusPoolAmount;
    excessTeamBonusPool = 0;
    companyExcessShare = 0;
    bonusPoolAmount = revenueBonus.bonusPoolAmount;
  } else {
    baseTeamBonusPool = dynamicProfitPool.baseTeamBonusPool;
    excessTeamBonusPool = dynamicProfitPool.excessTeamBonusPool;
    companyExcessShare = dynamicProfitPool.companyExcessShare;
    bonusPoolAmount = dynamicProfitPool.bonusPoolAmount;
  }

  // Step 2 metrics
  const taskEnds = project.scheduleTasks
    .map((t) => t.actualEnd || t.plannedEnd)
    .filter(Boolean)
    .sort();
  const maxTaskEnd = taskEnds.length > 0 ? taskEnds[taskEnds.length - 1] : '';
  const currentExpectedEndDate =
    project.completedDate ||
    project.expectedCompletionDate ||
    (maxTaskEnd && maxTaskEnd > project.endDate ? maxTaskEnd : project.endDate);

  const scheduleDelayDays =
    currentExpectedEndDate && project.endDate
      ? Math.max(0, diffDays(currentExpectedEndDate, project.endDate))
      : 0;
  const autoSchedulePenalty =
    scheduleDelayDays > 0 ? Math.round(scheduleDelayDays * 0.001 * effectiveContractValue) : 0;

  const overBudgetAmount = Math.max(0, actualCost - initialBudget);
  const autoBudgetPenalty = Math.round(overBudgetAmount);

  const settlementDueDays = project.settlementDueDays ?? 30;
  const settlementBaseDate = project.completedDate || currentExpectedEndDate || project.endDate;
  const settlementDueDate = addDaysToDateStr(settlementBaseDate, settlementDueDays);
  const todayStr = referenceDate ?? new Date().toISOString().slice(0, 10);
  const settlementRefDate =
    project.settlementCompletedDate || (isCompleted ? todayStr : '');
  const settlementDelayDays =
    settlementRefDate && settlementDueDate
      ? Math.max(0, diffDays(settlementRefDate, settlementDueDate))
      : 0;
  const settlementDelayMonths =
    settlementDelayDays > 0 ? Math.round((settlementDelayDays / 30) * 100) / 100 : 0;
  const autoSettlementPenalty =
    settlementDelayMonths > 0 ? Math.round(settlementDelayMonths * 0.01 * netProfit) : 0;

  const autoTotalPenalty =
    autoSchedulePenalty + autoBudgetPenalty + autoSettlementPenalty;

  const overrideValue = project.penaltyAdjustment?.approvedAmount;
  const isPenaltyOverridden =
    typeof overrideValue === 'number' && Number.isFinite(overrideValue);
  // Khi Giám đốc bật cơ chế thưởng khuyến khích theo % Doanh thu (dành cho dự án LN <= 0 / vượt dự toán),
  // mặc định không áp dụng phạt vượt dự toán tự động để tránh trừ về 0 đ (trừ khi Giám đốc chủ động chốt phạt tay).
  const effectiveTotalPenalty = isPenaltyOverridden
    ? normalizeNonNegativeVnd(overrideValue)
    : isRevenueBonusOverride
    ? 0
    : autoTotalPenalty;

  let totalSchedulePenalty = isRevenueBonusOverride && !isPenaltyOverridden ? 0 : autoSchedulePenalty;
  let totalBudgetPenalty = isRevenueBonusOverride && !isPenaltyOverridden ? 0 : autoBudgetPenalty;
  let totalSettlementPenalty = isRevenueBonusOverride && !isPenaltyOverridden ? 0 : autoSettlementPenalty;

  if (isPenaltyOverridden) {
    if (effectiveTotalPenalty === 0) {
      totalSchedulePenalty = 0;
      totalBudgetPenalty = 0;
      totalSettlementPenalty = 0;
    } else if (autoTotalPenalty === 0) {
      totalSchedulePenalty = effectiveTotalPenalty;
      totalBudgetPenalty = 0;
      totalSettlementPenalty = 0;
    } else {
      const ratio = effectiveTotalPenalty / autoTotalPenalty;
      totalSchedulePenalty = Math.min(
        effectiveTotalPenalty,
        Math.round(autoSchedulePenalty * ratio)
      );
      totalBudgetPenalty = Math.min(
        effectiveTotalPenalty - totalSchedulePenalty,
        Math.round(autoBudgetPenalty * ratio)
      );
      totalSettlementPenalty = Math.max(
        0,
        effectiveTotalPenalty - totalSchedulePenalty - totalBudgetPenalty
      );
    }
  }

  const activeUserMap = getActiveUserMap(users);
  const verifiedTeamIds = getVerifiedProjectMemberIds(project, users);
  const eligibleBonusIds = getEligibleBonusMemberIds(project, users);

  const findUserByRole = (
    role: UserAccount['role'],
    preferredId?: string | null
  ): UserAccount | undefined => {
    if (preferredId) {
      const u = activeUserMap.get(preferredId);
      if (u) return u;
    }
    for (const memberId of verifiedTeamIds) {
      const u = activeUserMap.get(memberId);
      if (u && u.role === role) return u;
    }
    return undefined;
  };

  const isDirectPMMode = project.isDirectPM || !project.directorId;

  interface RoleSplitDef {
    slotKey: string;
    roleId: UserAccount['role'] | 'RESERVE';
    roleLabel: string;
    user?: UserAccount;
    userNameOverride?: string;
    pct: number;
    schedPenPct: number;
    budgetPenPct: number;
    settlePenPct: number;
  }

  const ROLE_BONUS_LABEL: Record<RoleId, string> = {
    SUPER_ADMIN: 'Giám đốc công ty',
    PROJECT_DIRECTOR: 'Giám đốc dự án (GĐDA)',
    PM: isDirectPMMode ? 'PM phụ trách chính (Không GĐDA)' : 'Quản lý dự án (PM)',
    SITE_SUPERVISOR: 'Giám sát công trình',
    QS: 'QS (Khối lượng & Quyết toán)',
    PURCHASING: 'Thu mua (Purchasing)',
    ACCOUNTANT: 'Kế toán dự án',
    ADMIN: 'Admin dự án',
    DESIGN_MARKETING: 'Thiết kế / Marketing',
    CLIENT_OWNER: 'Chủ đầu tư',
    CLIENT_DESIGNER: 'Đơn vị Thiết kế',
    CLIENT_CONSULTANT: 'Tư vấn Giám sát',
  };

  let defs: RoleSplitDef[];
  const sanitizedCustom =
    project.customBonusShares && project.customBonusShares.length > 0
      ? sanitizeBonusShareItems(
          project.customBonusShares,
          project.customBonusReservePercent,
          users,
          eligibleBonusIds.size > 0 ? eligibleBonusIds : undefined
        )
      : null;
  const hasCustomBonusShares = Boolean(sanitizedCustom && sanitizedCustom.shares.length > 0);

  if (hasCustomBonusShares && sanitizedCustom) {
    const customShares = sanitizedCustom.shares;
    // Compute raw penalty weights per member role and normalize active responsible roles to 100%
    const roleCounts = new Map<RoleId, number>();
    customShares.forEach((s) => {
      roleCounts.set(s.role, (roleCounts.get(s.role) ?? 0) + 1);
    });

    const getRawRolePenalty = (role: RoleId) => {
      if (isDirectPMMode) {
        if (role === 'PM') return { sched: 60, budget: 100, settle: 70 };
        if (role === 'SITE_SUPERVISOR') return { sched: 40, budget: 0, settle: 30 };
        return { sched: 0, budget: 0, settle: 0 };
      }
      if (role === 'PROJECT_DIRECTOR') return { sched: 50, budget: 70, settle: 60 };
      if (role === 'PM') return { sched: 30, budget: 30, settle: 25 };
      if (role === 'SITE_SUPERVISOR') return { sched: 20, budget: 0, settle: 15 };
      return { sched: 0, budget: 0, settle: 0 };
    };

    const rawEntries = customShares
      .map((item) => {
        const u = activeUserMap.get(item.userId);
        if (!u) return null;
        const count = roleCounts.get(item.role) ?? 1;
        const basePen = getRawRolePenalty(item.role);
        return {
          item,
          user: u,
          rawSched: basePen.sched / count,
          rawBudget: basePen.budget / count,
          rawSettle: basePen.settle / count,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const sumSched = rawEntries.reduce((s, e) => s + e.rawSched, 0);
    const sumBudget = rawEntries.reduce((s, e) => s + e.rawBudget, 0);
    const sumSettle = rawEntries.reduce((s, e) => s + e.rawSettle, 0);

    defs = rawEntries.map((entry) => ({
      slotKey: `USER_${entry.item.userId}`,
      roleId: entry.item.role,
      roleLabel: entry.item.note
        ? `${ROLE_BONUS_LABEL[entry.item.role] ?? entry.item.role} · ${entry.item.note}`
        : ROLE_BONUS_LABEL[entry.item.role] ?? entry.item.role,
      user: entry.user,
      userNameOverride: entry.user.name,
      pct: entry.item.sharePercent,
      schedPenPct: sumSched > 0 ? (entry.rawSched / sumSched) * 100 : 0,
      budgetPenPct: sumBudget > 0 ? (entry.rawBudget / sumBudget) * 100 : 0,
      settlePenPct: sumSettle > 0 ? (entry.rawSettle / sumSettle) * 100 : 0,
    }));

    const customReserve = Number(sanitizedCustom.reservePercent ?? 0);
    if (customReserve > 0) {
      defs.push({
        slotKey: 'RESERVE',
        roleId: 'RESERVE',
        roleLabel: 'Quỹ dự phòng team',
        userNameOverride: 'Quỹ dự phòng (Điều phối)',
        pct: customReserve,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      });
    }
  } else if (isDirectPMMode) {
    const pmUser = findUserByRole('PM', project.leadPmId);
    const qsUser = findUserByRole('QS');
    const gsUser = findUserByRole('SITE_SUPERVISOR');
    const ktUser = findUserByRole('ACCOUNTANT');

    defs = [
      {
        slotKey: 'PM',
        roleId: 'PM',
        roleLabel: 'PM phụ trách chính (Không GĐDA)',
        user: pmUser,
        pct: 40,
        schedPenPct: 60,
        budgetPenPct: 100,
        settlePenPct: 70,
      },
      {
        slotKey: 'QS',
        roleId: 'QS',
        roleLabel: 'QS (Khối lượng & Quyết toán)',
        user: qsUser,
        pct: 25,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
      {
        slotKey: 'SITE_SUPERVISOR',
        roleId: 'SITE_SUPERVISOR',
        roleLabel: 'Giám sát công trình',
        user: gsUser,
        pct: 25,
        schedPenPct: 40,
        budgetPenPct: 0,
        settlePenPct: 30,
      },
      {
        slotKey: 'ACCOUNTANT',
        roleId: 'ACCOUNTANT',
        roleLabel: 'Kế toán dự án',
        user: ktUser,
        pct: 10,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
    ];
  } else {
    const gdUser = findUserByRole('PROJECT_DIRECTOR', project.directorId);
    const pmUser = findUserByRole('PM', project.leadPmId);
    const gsUser = findUserByRole('SITE_SUPERVISOR');
    const qsUser = findUserByRole('QS');
    const ktUser = findUserByRole('ACCOUNTANT');
    const adUser = findUserByRole('ADMIN');
    const hasBothKtAndAdmin = Boolean(ktUser && adUser);

    defs = [
      {
        slotKey: 'PROJECT_DIRECTOR',
        roleId: 'PROJECT_DIRECTOR',
        roleLabel: 'Giám đốc dự án (GĐDA)',
        user: gdUser,
        pct: 35,
        schedPenPct: 50,
        budgetPenPct: 70,
        settlePenPct: 60,
      },
      {
        slotKey: 'PM',
        roleId: 'PM',
        roleLabel: 'Quản lý dự án (PM)',
        user: pmUser,
        pct: 25,
        schedPenPct: 30,
        budgetPenPct: 30,
        settlePenPct: 25,
      },
      {
        slotKey: 'SITE_SUPERVISOR',
        roleId: 'SITE_SUPERVISOR',
        roleLabel: 'Giám sát công trình',
        user: gsUser,
        pct: 15,
        schedPenPct: 20,
        budgetPenPct: 0,
        settlePenPct: 15,
      },
      {
        slotKey: 'QS',
        roleId: 'QS',
        roleLabel: 'QS (Khối lượng & Quyết toán)',
        user: qsUser,
        pct: 10,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
      ...(hasBothKtAndAdmin
        ? [
            {
              slotKey: 'ACCOUNTANT',
              roleId: 'ACCOUNTANT' as const,
              roleLabel: 'Kế toán (Nhóm Kế toán - Admin 10%)',
              user: ktUser,
              pct: 5,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
            {
              slotKey: 'ADMIN',
              roleId: 'ADMIN' as const,
              roleLabel: 'Admin (Nhóm Kế toán - Admin 10%)',
              user: adUser,
              pct: 5,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
          ]
        : [
            {
              slotKey: 'ACCOUNTANT_ADMIN',
              roleId: (ktUser ? 'ACCOUNTANT' : 'ADMIN') as UserAccount['role'],
              roleLabel: 'Kế toán - Admin dự án',
              user: ktUser ?? adUser,
              pct: 10,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
          ]),
      {
        slotKey: 'RESERVE',
        roleId: 'RESERVE',
        roleLabel: 'Quỹ dự phòng team',
        userNameOverride: 'Quỹ dự phòng (Điều phối)',
        pct: 5,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
    ];
  }

  const handovers = project.memberHandovers ?? [];
  const rawDepartedFixed = handovers.reduce(
    (sum, h) =>
      sum +
      (h.decision === 'KEEP_BY_PROGRESS'
        ? Math.max(0, Math.round(Number(h.lockedBonusAmount) || 0))
        : 0),
    0
  );
  const totalDepartedFixedBonus = Math.min(bonusPoolAmount, rawDepartedFixed);
  const activeDistributablePool = Math.max(0, bonusPoolAmount - totalDepartedFixedBonus);

  const activeBasePool =
    totalDepartedFixedBonus === 0
      ? baseTeamBonusPool
      : bonusPoolAmount > 0
        ? Math.round((baseTeamBonusPool * activeDistributablePool) / bonusPoolAmount)
        : 0;
  const activeExcessPool =
    totalDepartedFixedBonus === 0
      ? excessTeamBonusPool
      : Math.max(0, activeDistributablePool - activeBasePool);

  const activeRows: BonusDistributionRow[] = defs.map((def) => {
    const baseBonus = Math.round((activeBasePool * def.pct) / 100);
    const excessBonus = Math.round((activeExcessPool * def.pct) / 100);
    const grossBonus = baseBonus + excessBonus;

    const schedulePenalty = Math.round((totalSchedulePenalty * def.schedPenPct) / 100);
    const budgetPenalty = Math.round((totalBudgetPenalty * def.budgetPenPct) / 100);
    const settlementPenalty = Math.round((totalSettlementPenalty * def.settlePenPct) / 100);

    const totalPenalty = schedulePenalty + budgetPenalty + settlementPenalty;
    const preTaxBonus = Math.max(0, grossBonus - totalPenalty);
    const tncnRate = def.roleId === 'RESERVE' ? 0 : def.user?.personalTaxRate ?? 10;
    const tncnAmount = Math.round((preTaxBonus * tncnRate) / 100);
    const netBonus = Math.max(0, preTaxBonus - tncnAmount);

    return {
      slotKey: def.slotKey,
      roleId: def.roleId,
      roleLabel: def.roleLabel,
      userId: def.user?.id ?? null,
      userName: def.userNameOverride ?? def.user?.name ?? 'Chưa phân công',
      sharePercentOfPool: def.pct,
      baseBonus,
      excessBonus,
      grossBonus,
      schedulePenalty,
      budgetPenalty,
      settlementPenalty,
      preTaxBonus,
      tncnRate,
      tncnAmount,
      netBonus,
      amount: netBonus,
      isDeparted: false,
    };
  });

  const departedRows: BonusDistributionRow[] = handovers.map((h) => {
    const rawLocked =
      h.decision === 'KEEP_BY_PROGRESS'
        ? Math.max(0, Math.round(Number(h.lockedBonusAmount) || 0))
        : 0;
    const effectiveLocked =
      rawLocked > 0 && rawDepartedFixed > bonusPoolAmount && rawDepartedFixed > 0
        ? Math.round((rawLocked / rawDepartedFixed) * totalDepartedFixedBonus)
        : rawLocked;
    const outgoingUser = users.find((u) => u.id === h.outgoingUserId);
    const tncnRate = outgoingUser?.personalTaxRate ?? 10;
    const tncnAmount = Math.round((effectiveLocked * tncnRate) / 100);
    const netBonus = Math.max(0, effectiveLocked - tncnAmount);
    const effectiveSharePct =
      bonusPoolAmount > 0 && effectiveLocked > 0
        ? Math.round((effectiveLocked / bonusPoolAmount) * 1000) / 10
        : 0;

    return {
      slotKey: `DEPARTED_${h.id}`,
      roleId: h.outgoingUserRole,
      roleLabel:
        h.decision === 'KEEP_BY_PROGRESS'
          ? `Đã rời dự án (Chốt tại ${h.projectProgressAtRemoval}% tiến độ)`
          : 'Đã rời dự án (Chuyển thưởng về 0 ₫)',
      userId: h.outgoingUserId,
      userName: h.outgoingUserName,
      sharePercentOfPool: effectiveSharePct,
      baseBonus: effectiveLocked,
      excessBonus: 0,
      grossBonus: effectiveLocked,
      schedulePenalty: 0,
      budgetPenalty: 0,
      settlementPenalty: 0,
      preTaxBonus: effectiveLocked,
      tncnRate,
      tncnAmount,
      netBonus,
      amount: netBonus,
      isDeparted: true,
      handoverRecordId: h.id,
      departedProgressPercent: h.projectProgressAtRemoval,
      departedDecision: h.decision,
      departedReason: h.reasonDetail || h.reasonCategory,
      departedReplacementName: h.replacementUserName,
      departedOriginalSharePercent: h.outgoingSharePercent,
      departedLockedAmount: effectiveLocked,
    };
  });

  const rows: BonusDistributionRow[] = [...activeRows, ...departedRows];

  return {
    effectiveContractValue,
    initialBudget,
    actualCost,
    projectedTotalCost,
    clientVatRatePercent: financials.clientVatRatePercent,
    netRevenue: financials.netRevenue,
    outputVatAmount: financials.outputVatAmount,
    netDirectConstructionCost: financials.netDirectConstructionCost,
    netFinancialCost: financials.netFinancialCost,
    netManagementAndSalesCost: financials.netManagementAndSalesCost,
    netEffectiveTotalCost: financials.netEffectiveTotalCost,
    inputVatDeducted: financials.inputVatDeducted,
    grossProfit: financials.grossProfit,
    profitBeforeTax: financials.profitBeforeTax,
    corporateTaxRate: financials.corporateTaxRate,
    corporateTaxAmount: financials.corporateTaxAmount,
    rawNetProfit,
    netProfit,
    netProfitMargin,
    profitThresholdPercent,
    thresholdProfitAmount,
    standardProfit25,
    isExceedingStandard,
    excessProfitAmount,
    excessProfitPercent,
    excessTeamSharePercent,
    excessCompanySharePercent,
    bonusPoolRate: project.bonusPoolRate,
    baseTeamBonusPool,
    excessTeamBonusPool,
    companyExcessShare,
    bonusPoolAmount,
    isRevenueBonusOverride,
    revenueBonusPercent: revenueBonus.percent,
    revenueBonusBasis: revenueBonus.basis,
    revenueBonusVatRate: revenueBonus.vatRatePercent,
    revenueBonusBaseAmount: revenueBonus.revenueBaseAmount,
    totalDepartedFixedBonus,
    activeDistributablePool,
    isDirectPMMode,
    modeLabel: hasCustomBonusShares
      ? `${
          isDirectPMMode
            ? 'Trường hợp 2: Dự án giao thẳng PM (Không có GĐDA)'
            : 'Trường hợp 1: Dự án tiêu chuẩn (Có GĐDA điều phối)'
        } · Tỷ lệ tùy chỉnh theo nhân sự thực tế`
      : isDirectPMMode
        ? 'Trường hợp 2: Dự án giao thẳng PM (Không có GĐDA)'
        : 'Trường hợp 1: Dự án tiêu chuẩn (Có GĐDA điều phối)',
    currentExpectedEndDate,
    scheduleDelayDays,
    autoSchedulePenalty,
    totalSchedulePenalty,
    overBudgetAmount,
    autoBudgetPenalty,
    totalBudgetPenalty,
    settlementDueDate,
    settlementRefDate,
    settlementDelayDays,
    settlementDelayMonths,
    autoSettlementPenalty,
    totalSettlementPenalty,
    autoTotalPenalty,
    effectiveTotalPenalty,
    isPenaltyOverridden,
    rows,
  };
}

export function getPersonalBonusForUser(
  summary: ProjectBonusSummary,
  project: Project,
  user: UserAccount
): PersonalBonusCashflow {
  // Chỉ đối chiếu chính xác theo user.id — tuyệt đối không rơi về cùng vai trò (tránh chia thưởng cho nhân sự ngoài dự án)
  const matched =
    summary.rows.find((r) => !r.isDeparted && r.userId === user.id) ??
    summary.rows.find((r) => r.userId === user.id);

  if (matched) {
    return {
      roleLabel: matched.roleLabel,
      userName: user.name,
      sharePercentOfPool: matched.sharePercentOfPool,
      baseBonus: matched.baseBonus,
      excessBonus: matched.excessBonus,
      schedulePenalty: matched.schedulePenalty,
      budgetPenalty: matched.budgetPenalty,
      settlementPenalty: matched.settlementPenalty,
      preTaxBonus: matched.preTaxBonus,
      tncnRate: user.personalTaxRate ?? matched.tncnRate ?? 10,
      tncnAmount: matched.tncnAmount,
      netBonus: matched.netBonus,
    };
  }

  const isInTeam =
    project.directorId === user.id ||
    project.leadPmId === user.id ||
    project.teamMemberIds.includes(user.id);

  return {
    roleLabel: isInTeam ? 'Thành viên hỗ trợ (Quỹ dự phòng / Chưa có tỷ lệ cứng)' : 'Không thuộc quỹ thưởng trực tiếp',
    userName: user.name,
    sharePercentOfPool: 0,
    baseBonus: 0,
    excessBonus: 0,
    schedulePenalty: 0,
    budgetPenalty: 0,
    settlementPenalty: 0,
    preTaxBonus: 0,
    tncnRate: user.personalTaxRate ?? 10,
    tncnAmount: 0,
    netBonus: 0,
  };
}

export const BONUS_POPUP_ELIGIBLE_ROLES: UserAccount['role'][] = [
  'PROJECT_DIRECTOR',
  'PM',
  'QS',
  'ACCOUNTANT',
];

export function shouldAutoShowBonusPopup(project: Project, user: UserAccount): boolean {
  if (user.role === 'SITE_SUPERVISOR') return false;
  if (!BONUS_POPUP_ELIGIBLE_ROLES.includes(user.role)) return false;
  if (project.stage !== 'COMPLETED') return false;
  return (
    project.directorId === user.id ||
    project.leadPmId === user.id ||
    project.teamMemberIds.includes(user.id)
  );
}

export function getLocalDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export type ScheduleTaskReconciliationStatus =
  | 'NOT_STARTED'
  | 'COMPLETED'
  | 'ON_TRACK'
  | 'DELAYED'
  | 'OVERDUE';

export interface ScheduleTaskEvaluation {
  plannedProgressToday: number;
  actualProgress: number;
  delayPercent: number;
  variancePercent: number;
  isNotStarted: boolean;
  isInProgress: boolean;
  isPastDue: boolean;
  isDelayed: boolean;
  status: ScheduleTaskReconciliationStatus;
  statusLabel: string;
}

/**
 * Tính % Kế hoạch động và Đối soát Chậm tiến độ của một đầu việc theo Ngày hiện tại (today):
 * - Case 1 (plannedStart > today, bên phải vạch vàng):
 *     plannedProgressToday = 0%, trạng thái = "Chưa tới hạn thực hiện" (xám/trung tính, KHÔNG tô đỏ, KHÔNG tính chậm).
 * - Case 2 (plannedStart <= today <= plannedEnd, cắt ngang vạch vàng):
 *     expectedProgressToday = clamp(0..100, round(((today - plannedStart + 1) / totalDurationDays) * 100)).
 *     actual < expectedProgressToday -> "Chậm X%" (đỏ);
 *     actual >= expectedProgressToday -> "Đạt tiến độ" (xanh dương/xanh lá) hoặc "Hoàn thành" nếu 100%.
 * - Case 3 (plannedEnd < today, bên trái vạch vàng):
 *     plannedProgressToday = 100%.
 *     actual < 100% -> "Trễ hạn hoàn thành (-X%)" (đỏ); actual === 100% -> "Hoàn thành" (xanh lá đậm).
 */
export function evaluateScheduleTaskProgress(
  task: Pick<ScheduleTask, 'plannedStart' | 'plannedEnd' | 'actualProgress'>,
  referenceDate = getLocalDateStr()
): ScheduleTaskEvaluation {
  const actualProgress = Math.max(
    0,
    Math.min(100, Math.round(Number(task.actualProgress) || 0))
  );
  const start = task.plannedStart;
  const end = task.plannedEnd >= task.plannedStart ? task.plannedEnd : task.plannedStart;
  const today = referenceDate || getLocalDateStr();

  // Case 1: Công việc chưa tới ngày thực hiện (plannedStart > today, nằm bên phải vạch vàng)
  if (!start || diffDays(start, today) > 0) {
    if (actualProgress >= 100) {
      return {
        plannedProgressToday: 0,
        actualProgress,
        delayPercent: 0,
        variancePercent: actualProgress,
        isNotStarted: true,
        isInProgress: false,
        isPastDue: false,
        isDelayed: false,
        status: 'COMPLETED',
        statusLabel: 'Hoàn thành',
      };
    }
    return {
      plannedProgressToday: 0,
      actualProgress,
      delayPercent: 0,
      variancePercent: actualProgress,
      isNotStarted: true,
      isInProgress: false,
      isPastDue: false,
      isDelayed: false,
      status: 'NOT_STARTED',
      statusLabel: 'Chưa tới hạn thực hiện',
    };
  }

  // Case 3: Công việc đã quá ngày kết thúc (plannedEnd < today, nằm hoàn toàn bên trái vạch vàng)
  if (end && diffDays(today, end) > 0) {
    const plannedProgressToday = 100;
    if (actualProgress >= 100) {
      return {
        plannedProgressToday,
        actualProgress,
        delayPercent: 0,
        variancePercent: 0,
        isNotStarted: false,
        isInProgress: false,
        isPastDue: true,
        isDelayed: false,
        status: 'COMPLETED',
        statusLabel: 'Hoàn thành',
      };
    }
    const delayPercent = 100 - actualProgress;
    return {
      plannedProgressToday,
      actualProgress,
      delayPercent,
      variancePercent: actualProgress - 100,
      isNotStarted: false,
      isInProgress: false,
      isPastDue: true,
      isDelayed: true,
      status: 'OVERDUE',
      statusLabel: `Trễ hạn hoàn thành (-${delayPercent}%)`,
    };
  }

  // Case 2: Công việc đang trong giai đoạn thực hiện (plannedStart <= today <= plannedEnd)
  const totalDurationDays = getTaskDurationDays(start, end);
  const elapsedDays = diffDays(today, start) + 1;
  const expectedProgressToday = Math.min(
    100,
    Math.max(0, Math.round((elapsedDays / totalDurationDays) * 100))
  );

  if (actualProgress >= 100) {
    return {
      plannedProgressToday: expectedProgressToday,
      actualProgress,
      delayPercent: 0,
      variancePercent: actualProgress - expectedProgressToday,
      isNotStarted: false,
      isInProgress: true,
      isPastDue: false,
      isDelayed: false,
      status: 'COMPLETED',
      statusLabel: 'Hoàn thành',
    };
  }

  if (actualProgress < expectedProgressToday) {
    const delayPercent = expectedProgressToday - actualProgress;
    return {
      plannedProgressToday: expectedProgressToday,
      actualProgress,
      delayPercent,
      variancePercent: actualProgress - expectedProgressToday,
      isNotStarted: false,
      isInProgress: true,
      isPastDue: false,
      isDelayed: true,
      status: 'DELAYED',
      statusLabel: `Chậm ${delayPercent}%`,
    };
  }

  return {
    plannedProgressToday: expectedProgressToday,
    actualProgress,
    delayPercent: 0,
    variancePercent: actualProgress - expectedProgressToday,
    isNotStarted: false,
    isInProgress: true,
    isPastDue: false,
    isDelayed: false,
    status: 'ON_TRACK',
    statusLabel: 'Đạt tiến độ',
  };
}

export interface ScheduleVarianceSummary {
  totalTasks: number;
  avgPlannedProgress: number;
  avgActualProgress: number;
  variancePercent: number;
  delayedTasksCount: number;
  completedTasksCount: number;
}

export function evaluateScheduleVariance(
  tasks: ScheduleTask[],
  referenceDate = getLocalDateStr()
): ScheduleVarianceSummary {
  if (tasks.length === 0) {
    return {
      totalTasks: 0,
      avgPlannedProgress: 0,
      avgActualProgress: 0,
      variancePercent: 0,
      delayedTasksCount: 0,
      completedTasksCount: 0,
    };
  }
  const evaluations = tasks.map((t) => evaluateScheduleTaskProgress(t, referenceDate));
  const avgPlanned = Math.round(
    evaluations.reduce((s, e) => s + e.plannedProgressToday, 0) / evaluations.length
  );
  const avgActual = Math.round(
    evaluations.reduce((s, e) => s + e.actualProgress, 0) / evaluations.length
  );
  const delayedTasksCount = evaluations.filter((e) => e.isDelayed).length;
  const completedTasksCount = evaluations.filter((e) => e.actualProgress >= 100).length;
  return {
    totalTasks: tasks.length,
    avgPlannedProgress: avgPlanned,
    avgActualProgress: avgActual,
    variancePercent: avgActual - avgPlanned,
    delayedTasksCount,
    completedTasksCount,
  };
}

export type GanttDragMode = 'move' | 'resize-start' | 'resize-end';

export function getTaskDurationDays(startDate: string, endDate: string): number {
  return Math.max(1, diffDays(endDate, startDate) + 1);
}

export function applyGanttDragDelta(
  startDate: string,
  endDate: string,
  mode: GanttDragMode,
  deltaDays: number
): { plannedStart: string; plannedEnd: string } {
  if (!startDate || !endDate || deltaDays === 0) {
    return { plannedStart: startDate, plannedEnd: endDate };
  }

  if (mode === 'move') {
    return {
      plannedStart: addDaysToDateStr(startDate, deltaDays),
      plannedEnd: addDaysToDateStr(endDate, deltaDays),
    };
  }

  if (mode === 'resize-start') {
    const candidateStart = addDaysToDateStr(startDate, deltaDays);
    if (diffDays(endDate, candidateStart) < 0) {
      return { plannedStart: endDate, plannedEnd: endDate };
    }
    return { plannedStart: candidateStart, plannedEnd: endDate };
  }

  // resize-end
  const candidateEnd = addDaysToDateStr(endDate, deltaDays);
  if (diffDays(candidateEnd, startDate) < 0) {
    return { plannedStart: startDate, plannedEnd: startDate };
  }
  return { plannedStart: startDate, plannedEnd: candidateEnd };
}

export function getGanttTimelineDates(
  tasks: ScheduleTask[],
  fallbackStart: string,
  fallbackEnd: string
): { timelineStart: string; timelineEnd: string; dates: string[] } {
  const starts = tasks.map((t) => t.plannedStart).filter(Boolean).sort();
  const ends = tasks.map((t) => t.plannedEnd).filter(Boolean).sort();
  const rawStart = starts[0] || fallbackStart;
  const rawEnd = ends[ends.length - 1] || fallbackEnd;

  const timelineStart = addDaysToDateStr(rawStart, -2);
  const timelineEnd = addDaysToDateStr(rawEnd, 3);
  const totalDays = Math.max(7, Math.min(240, diffDays(timelineEnd, timelineStart) + 1));

  const dates: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    dates.push(addDaysToDateStr(timelineStart, i));
  }
  return {
    timelineStart,
    timelineEnd: dates[dates.length - 1] || timelineEnd,
    dates,
  };
}

export type GanttProgressVertexKind = 'behind' | 'ahead' | 'on_track';

export interface GanttProgressLineSegment {
  taskId: string;
  wbs: string;
  taskName: string;
  actualProgress: number;
  xStart: number;
  xEnd: number;
  xActual: number;
  xToday: number;
  xPoint: number;
  yTop: number;
  yMid: number;
  yBottom: number;
  kind: GanttProgressVertexKind;
  deltaDays: number;
  tooltipText: string;
}

/**
 * Tính tọa độ Đường Tiến độ Răng cưa Thông minh (Dynamic Jagged Progress Line) trên biểu đồ Gantt:
 * - X_today = tọa độ pixel tại tâm cột ngày hiện tại.
 * - X_actual = X_start + (X_end - X_start) * (actualProgress / 100).
 * - Chậm tiến độ (quá hạn < 100% hoặc đang thi công có X_actual < X_today): gấp sang trái tới X_actual (đỏ).
 * - Vượt tiến độ (tương lai đã làm > 0% hoặc đang thi công có X_actual > X_today): gấp sang phải tới X_actual (xanh lá).
 * - Đúng tiến độ / Quá khứ đã xong 100% / Tương lai chưa làm 0%: chạy thẳng đứng tại X_today (vàng/cam).
 */
export function computeGanttProgressLinePoints(
  tasks: Array<Pick<ScheduleTask, 'id' | 'wbs' | 'name' | 'plannedStart' | 'plannedEnd' | 'actualProgress'>>,
  timelineStart: string,
  todayStr: string,
  dayWidthPx: number,
  rowHeightPx: number
): GanttProgressLineSegment[] {
  const todayOffsetDays = diffDays(todayStr, timelineStart);
  const xToday = todayOffsetDays * dayWidthPx + dayWidthPx / 2;
  const epsilonPx = Math.max(2, dayWidthPx * 0.12);

  return tasks.map((task, idx) => {
    const startOffsetDays = diffDays(task.plannedStart, timelineStart);
    const durationDays = getTaskDurationDays(task.plannedStart, task.plannedEnd);
    const xStart = startOffsetDays * dayWidthPx;
    const xEnd = xStart + durationDays * dayWidthPx;
    const actualProgress = Math.max(
      0,
      Math.min(100, Math.round(Number(task.actualProgress) || 0))
    );
    const xActual = xStart + (xEnd - xStart) * (actualProgress / 100);

    const yTop = idx * rowHeightPx;
    const yMid = yTop + rowHeightPx / 2;
    const yBottom = yTop + rowHeightPx;

    const isFuture = diffDays(task.plannedStart, todayStr) > 0;
    const isPast = diffDays(todayStr, task.plannedEnd) > 0;

    let kind: GanttProgressVertexKind = 'on_track';
    let xPoint = xToday;
    let deltaDays = 0;
    let tooltipText = `Đúng tiến độ (Đạt ${actualProgress}%)`;

    if (isPast && actualProgress >= 100) {
      // Past task 100% completed -> straight vertical at X_today
      kind = 'on_track';
      xPoint = xToday;
      tooltipText = 'Hoàn thành 100%';
    } else if (isFuture && actualProgress <= 0) {
      // Future task not yet started -> straight vertical at X_today
      kind = 'on_track';
      xPoint = xToday;
      tooltipText = 'Chưa tới hạn (0%)';
    } else if (
      (isPast && actualProgress < 100) ||
      (!isFuture && !isPast && xActual < xToday - epsilonPx)
    ) {
      // Behind schedule -> jag LEFT to X_actual
      kind = 'behind';
      xPoint = xActual;
      deltaDays = Math.max(1, Math.round((xToday - xActual) / dayWidthPx));
      tooltipText = `Chậm ${deltaDays} ngày (Đạt ${actualProgress}%)`;
    } else if (
      (isFuture && actualProgress > 0) ||
      (!isFuture && !isPast && xActual > xToday + epsilonPx)
    ) {
      // Ahead of schedule -> jag RIGHT to X_actual
      kind = 'ahead';
      xPoint = xActual;
      deltaDays = Math.max(1, Math.round((xActual - xToday) / dayWidthPx));
      tooltipText = `Vượt tiến độ +${deltaDays} ngày (Đạt ${actualProgress}%)`;
    }

    return {
      taskId: task.id,
      wbs: task.wbs,
      taskName: task.name,
      actualProgress,
      xStart,
      xEnd,
      xActual,
      xToday,
      xPoint,
      yTop,
      yMid,
      yBottom,
      kind,
      deltaDays,
      tooltipText,
    };
  });
}

// ============================================================================
// PENALTY ADJUSTMENT & APPROVAL WORKFLOW (SUPER_ADMIN & PROJECT_DIRECTOR)
// ============================================================================

export function canDirectAdjustPenalty(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN';
}

export function canProposePenaltyAdjustment(user: UserAccount, project: Project): boolean {
  if (user.role !== 'PROJECT_DIRECTOR') return false;
  return project.directorId === user.id || project.createdById === user.id;
}

export interface ProjectWorkflowUpdateResult {
  ok: boolean;
  project?: Project;
  error?: string;
}

export function applyDirectPenaltyAdjustment(
  project: Project,
  actor: UserAccount,
  users: UserAccount[],
  newAmount: number,
  reason: string,
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (!canDirectAdjustPenalty(actor)) {
    return { ok: false, error: 'Chỉ Giám đốc công ty (Super Admin) mới được điều chỉnh trực tiếp khấu trừ phạt.' };
  }
  if (!Number.isFinite(newAmount) || newAmount < 0) {
    return { ok: false, error: 'Giá trị khấu trừ phạt phải là số nguyên không âm (>= 0).' };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập lý do điều chỉnh khấu trừ phạt.' };
  }

  const normalizedAmount = normalizeNonNegativeVnd(newAmount);
  const currentSummary = calculateBonusDistribution(project, users);
  const previousAmount = currentSummary.effectiveTotalPenalty;
  const prevState: PenaltyAdjustmentState = project.penaltyAdjustment ?? { history: [] };

  const historyItem: PenaltyAdjustmentHistoryItem = {
    id: `pen-hist-${Date.now()}`,
    action: 'DIRECT_ADJUST',
    amount: normalizedAmount,
    previousAmount,
    reason: cleanReason,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    timestamp: nowIso,
  };

  return {
    ok: true,
    project: {
      ...project,
      penaltyAdjustment: {
        ...prevState,
        approvedAmount: normalizedAmount,
        lastUpdatedBy: actor.name,
        lastUpdatedAt: nowIso,
        lastReason: cleanReason,
        pendingProposal:
          prevState.pendingProposal?.status === 'PENDING'
            ? {
                ...prevState.pendingProposal,
                status: 'APPROVED',
                reviewedByName: actor.name,
                reviewedAt: nowIso,
                reviewNote: `Giám đốc điều chỉnh trực tiếp (${cleanReason})`,
              }
            : prevState.pendingProposal ?? null,
        history: [historyItem, ...(prevState.history ?? [])],
      },
    },
  };
}

export function applyProposePenaltyAdjustment(
  project: Project,
  actor: UserAccount,
  users: UserAccount[],
  proposedAmount: number,
  reason: string,
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (!canProposePenaltyAdjustment(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc dự án (GĐDA) phụ trách dự án này mới được gửi đề xuất điều chỉnh mức phạt.',
    };
  }
  if (!Number.isFinite(proposedAmount) || proposedAmount < 0) {
    return { ok: false, error: 'Mức phạt đề xuất phải lớn hơn hoặc bằng 0 VNĐ.' };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập lý do giải trình gửi Giám đốc công ty.' };
  }

  const normalizedAmount = normalizeNonNegativeVnd(proposedAmount);
  const currentSummary = calculateBonusDistribution(project, users);
  const previousAmount = currentSummary.effectiveTotalPenalty;
  const prevState: PenaltyAdjustmentState = project.penaltyAdjustment ?? { history: [] };
  const proposalId = `pen-prop-${Date.now()}`;

  const historyItem: PenaltyAdjustmentHistoryItem = {
    id: `pen-hist-${Date.now()}`,
    action: 'PROPOSED',
    amount: normalizedAmount,
    previousAmount,
    reason: cleanReason,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    timestamp: nowIso,
  };

  return {
    ok: true,
    project: {
      ...project,
      penaltyAdjustment: {
        ...prevState,
        pendingProposal: {
          id: proposalId,
          proposedAmount: normalizedAmount,
          reason: cleanReason,
          proposedById: actor.id,
          proposedByName: actor.name,
          proposedAt: nowIso,
          status: 'PENDING',
        },
        history: [historyItem, ...(prevState.history ?? [])],
      },
    },
  };
}

export function applyReviewPenaltyProposal(
  project: Project,
  reviewer: UserAccount,
  users: UserAccount[],
  decision: 'APPROVED' | 'REJECTED',
  reviewNote = '',
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (!canDirectAdjustPenalty(reviewer)) {
    return { ok: false, error: 'Chỉ Giám đốc công ty (Super Admin) mới có quyền phê duyệt hoặc từ chối đề xuất.' };
  }
  const prevState = project.penaltyAdjustment;
  const pending = prevState?.pendingProposal;
  if (!pending || pending.status !== 'PENDING') {
    return { ok: false, error: 'Hiện không có đề xuất điều chỉnh mức phạt nào đang chờ phê duyệt.' };
  }

  const currentSummary = calculateBonusDistribution(project, users);
  const previousAmount = currentSummary.effectiveTotalPenalty;
  const cleanReviewNote = reviewNote.trim();

  if (decision === 'APPROVED') {
    const approvedVal = normalizeNonNegativeVnd(pending.proposedAmount);
    const historyItem: PenaltyAdjustmentHistoryItem = {
      id: `pen-hist-${Date.now()}`,
      action: 'APPROVED',
      amount: approvedVal,
      previousAmount,
      reason: cleanReviewNote || pending.reason,
      actorId: reviewer.id,
      actorName: reviewer.name,
      actorRole: reviewer.role,
      timestamp: nowIso,
    };

    return {
      ok: true,
      project: {
        ...project,
        penaltyAdjustment: {
          ...prevState,
          approvedAmount: approvedVal,
          lastUpdatedBy: reviewer.name,
          lastUpdatedAt: nowIso,
          lastReason: cleanReviewNote || pending.reason,
          pendingProposal: {
            ...pending,
            status: 'APPROVED',
            reviewedByName: reviewer.name,
            reviewedAt: nowIso,
            reviewNote: cleanReviewNote || undefined,
          },
          history: [historyItem, ...(prevState?.history ?? [])],
        },
      },
    };
  }

  // REJECTED -> keep auto-calculated initial penalty
  const historyItem: PenaltyAdjustmentHistoryItem = {
    id: `pen-hist-${Date.now()}`,
    action: 'REJECTED',
    amount: currentSummary.autoTotalPenalty,
    previousAmount,
    reason: cleanReviewNote || `Từ chối đề xuất (${pending.reason}), giữ nguyên mức phạt tự động`,
    actorId: reviewer.id,
    actorName: reviewer.name,
    actorRole: reviewer.role,
    timestamp: nowIso,
  };

  return {
    ok: true,
    project: {
      ...project,
      penaltyAdjustment: {
        ...prevState,
        approvedAmount: null,
        lastUpdatedBy: reviewer.name,
        lastUpdatedAt: nowIso,
        lastReason: cleanReviewNote || 'Giữ nguyên mức phạt tính tự động ban đầu',
        pendingProposal: {
          ...pending,
          status: 'REJECTED',
          reviewedByName: reviewer.name,
          reviewedAt: nowIso,
          reviewNote: cleanReviewNote || undefined,
        },
        history: [historyItem, ...(prevState?.history ?? [])],
      },
    },
  };
}

// ============================================================================
// 70% PAYMENT MILESTONE ALERT & TWO-STEP CLOSURE WORKFLOW
// ============================================================================

export interface Payment70MilestoneEvaluation {
  isMilestoneReached: boolean;
  isUrgentOpen: boolean;
  status: Payment70Status;
  triggerReasons: string[];
  scheduleProgressPercent: number;
  contractTimeProgressPercent: number;
  budgetUtilizationPercent: number;
  payment70ValueVnd: number;
  hasIntermediatePayment2: boolean;
  stage2Percent: number;
  cumulativeStage2TargetVnd: number;
  totalReceivedFromClient: number;
  totalRemainingFromClient: number;
}

export interface TwoStageSettlementReminder {
  shouldRemind: boolean;
  isTwoStageContract: boolean;
  scheduleProgressPercent: number;
  remainingAmount: number;
  reason: string;
}

function computeClientPaymentSnapshotForAlert(project: Project) {
  const rawTerms = project.clientPaymentTerms;
  const advance1Percent =
    typeof rawTerms?.advance1Percent === 'number' && Number.isFinite(rawTerms.advance1Percent)
      ? Math.round(Math.min(100, Math.max(0, rawTerms.advance1Percent)) * 10) / 10
      : 30;
  const payment2Percent =
    typeof rawTerms?.payment2Percent === 'number' && Number.isFinite(rawTerms.payment2Percent)
      ? Math.round(Math.min(100, Math.max(0, rawTerms.payment2Percent)) * 10) / 10
      : 40;
  const isBankGuarantee = rawTerms?.warrantyMode === 'BANK_GUARANTEE';

  const breakdown = computeClientSettlementBreakdown(
    getOriginalContractValue(project),
    rawTerms,
    project.clientPaymentTracking?.settlementDeductions
  );
  const originalContractValue = breakdown.originalContractValue;
  const effectiveContractValue = breakdown.finalSettlementValue;

  const warrantyRetentionPercent =
    typeof project.warrantyRetentionPercent === 'number' &&
    Number.isFinite(project.warrantyRetentionPercent)
      ? Math.round(Math.min(50, Math.max(0, project.warrantyRetentionPercent)) * 10) / 10
      : 5;
  const warrantyRetentionExpected = isBankGuarantee
    ? 0
    : Math.round((effectiveContractValue * warrantyRetentionPercent) / 100);

  const stages = project.clientPaymentTracking?.stages;
  const s1 = stages?.ADVANCE_1;
  const s2 = stages?.PAYMENT_2;
  const s3 = stages?.SETTLEMENT;

  const isPayment2Received = Boolean(s2?.received);
  const isSettlementReceived = Boolean(s3?.received);

  const receivedFromStages =
    (s1?.received ? Math.max(0, Math.round(Number(s1.actualAmount) || 0)) : 0) +
    (s2?.received ? Math.max(0, Math.round(Number(s2.actualAmount) || 0)) : 0) +
    (s3?.received ? Math.max(0, Math.round(Number(s3.actualAmount) || 0)) : 0);

  const recovered = !isBankGuarantee && Boolean(project.warrantyRecovery?.recovered);
  const recoveredAmount = recovered
    ? Math.max(
        0,
        Math.round(project.warrantyRecovery?.recoveredAmount ?? warrantyRetentionExpected)
      )
    : 0;

  const totalReceivedFromClient = receivedFromStages + recoveredAmount;
  // Lưu ý: Các khoản bù trừ cũ (`settlementDeductions`) đã được hợp nhất thành Phụ lục giảm trừ vào `effectiveContractValue`,
  // do đó tuyệt đối không trừ lặp lại một lần nữa.
  const totalRemainingFromClient = Math.max(
    0,
    effectiveContractValue - totalReceivedFromClient
  );

  const advance1Expected = Math.round((originalContractValue * Math.max(0, advance1Percent)) / 100);
  const payment2Expected = Math.round((originalContractValue * Math.max(0, payment2Percent)) / 100);
  const cumulativeStage2TargetVnd = advance1Expected + payment2Expected;

  return {
    advance1Percent,
    payment2Percent,
    hasIntermediatePayment2: payment2Percent > 0,
    originalContractValue,
    effectiveContractValue,
    isPayment2Received,
    isSettlementReceived,
    totalReceivedFromClient,
    totalRemainingFromClient,
    cumulativeStage2TargetVnd,
  };
}

export function evaluatePayment70Milestone(
  project: Project,
  referenceDate = new Date().toISOString().slice(0, 10)
): Payment70MilestoneEvaluation {
  const effectiveContract = getEffectiveContractValue(project);
  const payment70ValueVnd = Math.round(effectiveContract * 0.7);
  const sched = evaluateScheduleVariance(project.scheduleTasks, referenceDate);
  const budget = evaluateBudgetAlerts(project);
  const clientSnap = computeClientPaymentSnapshotForAlert(project);

  let contractTimeProgressPercent = 0;
  if (project.startDate && project.endDate) {
    const totalSpan = diffDays(project.endDate, project.startDate);
    if (totalSpan > 0) {
      const elapsed = diffDays(referenceDate, project.startDate);
      contractTimeProgressPercent = Math.max(
        0,
        Math.min(100, Math.round((elapsed / totalSpan) * 1000) / 10)
      );
    }
  }

  const workflow = project.payment70Workflow;
  const status: Payment70Status = workflow?.status ?? 'ALERT_OPEN';

  // Rule 1 & Rule 2 suppression gates (loại bỏ hoàn toàn cảnh báo ảo):
  // - Dự án đã hoàn thành (COMPLETED / đã nghiệm thu bàn giao) hoặc chưa vào thi công
  // - Số tiền CĐT còn lại phải thanh toán <= 0 (đã thu đủ 100% giá trị HĐ / quyết toán)
  // - Đợt Thanh toán lần 2 hoặc Thanh toán Quyết toán đã được đánh dấu Đã nhận tiền
  // - Dự án chỉ có 2 đợt (payment2Percent <= 0, không có đợt thanh toán trung gian lần 2)
  // - Tổng tiền đã thu từ CĐT đã đạt hoặc vượt mốc lũy kế đợt 2
  const isCompletedProject = project.stage === 'COMPLETED' || Boolean(project.handoverAccepted);
  const isFullyPaidByClient =
    clientSnap.effectiveContractValue <= 0 || clientSnap.totalRemainingFromClient <= 0;
  const hasCollectedCumulativeStage2 =
    clientSnap.cumulativeStage2TargetVnd > 0 &&
    clientSnap.totalReceivedFromClient >= clientSnap.cumulativeStage2TargetVnd;

  const isSuppressed =
    project.stage !== 'IN_EXECUTION' ||
    isCompletedProject ||
    isFullyPaidByClient ||
    clientSnap.isPayment2Received ||
    clientSnap.isSettlementReceived ||
    !clientSnap.hasIntermediatePayment2 ||
    hasCollectedCumulativeStage2;

  if (isSuppressed) {
    return {
      isMilestoneReached: false,
      isUrgentOpen: false,
      status: status === 'CLOSED' ? 'CLOSED' : 'ALERT_OPEN',
      triggerReasons: [],
      scheduleProgressPercent: sched.avgActualProgress,
      contractTimeProgressPercent,
      budgetUtilizationPercent: budget.utilizationPercent,
      payment70ValueVnd,
      hasIntermediatePayment2: clientSnap.hasIntermediatePayment2,
      stage2Percent: clientSnap.payment2Percent,
      cumulativeStage2TargetVnd: clientSnap.cumulativeStage2TargetVnd,
      totalReceivedFromClient: clientSnap.totalReceivedFromClient,
      totalRemainingFromClient: clientSnap.totalRemainingFromClient,
    };
  }

  const triggerReasons: string[] = [];
  if (sched.totalTasks > 0 && sched.avgActualProgress >= 70) {
    triggerReasons.push(`Tiến độ thi công đạt ${sched.avgActualProgress}% (≥ 70%)`);
  }
  if (contractTimeProgressPercent >= 70) {
    triggerReasons.push(`Mốc thời gian hợp đồng đạt ${contractTimeProgressPercent}% (≥ 70%)`);
  }
  if (budget.utilizationPercent >= 70) {
    triggerReasons.push(`Chi phí giải ngân đạt ${budget.utilizationPercent}% dự toán (≥ 70%)`);
  }

  const isMilestoneReached = triggerReasons.length > 0 || Boolean(workflow);
  const isUrgentOpen = isMilestoneReached && status !== 'CLOSED';

  return {
    isMilestoneReached,
    isUrgentOpen,
    status,
    triggerReasons,
    scheduleProgressPercent: sched.avgActualProgress,
    contractTimeProgressPercent,
    budgetUtilizationPercent: budget.utilizationPercent,
    payment70ValueVnd,
    hasIntermediatePayment2: clientSnap.hasIntermediatePayment2,
    stage2Percent: clientSnap.payment2Percent,
    cumulativeStage2TargetVnd: clientSnap.cumulativeStage2TargetVnd,
    totalReceivedFromClient: clientSnap.totalReceivedFromClient,
    totalRemainingFromClient: clientSnap.totalRemainingFromClient,
  };
}

/**
 * Dành cho dự án hợp đồng 2 đợt (không có Thanh toán lần 2 trung gian, tức payment2Percent === 0):
 * Tuyệt đối không cảnh báo thanh toán 70% khi đang thi công; chỉ nhắc lập hồ sơ Quyết toán
 * khi tiến độ thi công đạt 100% hoặc đã nghiệm thu bàn giao (và CĐT chưa thanh toán quyết toán).
 */
export function evaluateTwoStageSettlementReminder(
  project: Project,
  referenceDate = new Date().toISOString().slice(0, 10)
): TwoStageSettlementReminder {
  const clientSnap = computeClientPaymentSnapshotForAlert(project);
  const sched = evaluateScheduleVariance(project.scheduleTasks, referenceDate);
  const isTwoStageContract = !clientSnap.hasIntermediatePayment2;

  if (
    !isTwoStageContract ||
    (project.stage !== 'IN_EXECUTION' &&
      project.stage !== 'COMPLETED' &&
      !project.handoverAccepted) ||
    clientSnap.isSettlementReceived ||
    clientSnap.totalRemainingFromClient <= 0 ||
    Boolean(project.settlementCompletedDate)
  ) {
    return {
      shouldRemind: false,
      isTwoStageContract,
      scheduleProgressPercent: sched.avgActualProgress,
      remainingAmount: clientSnap.totalRemainingFromClient,
      reason: '',
    };
  }

  const reachedFullProgress = sched.totalTasks > 0 && sched.avgActualProgress >= 100;
  const isHandedOver = Boolean(project.handoverAccepted) || project.stage === 'COMPLETED';
  const shouldRemind = reachedFullProgress || isHandedOver;

  const reason = isHandedOver
    ? 'Dự án đã nghiệm thu bàn giao — Cần lập hồ sơ Quyết toán với Chủ đầu tư.'
    : reachedFullProgress
    ? 'Tiến độ thi công đã đạt 100% — Cần lập hồ sơ Quyết toán với Chủ đầu tư.'
    : '';

  return {
    shouldRemind,
    isTwoStageContract,
    scheduleProgressPercent: sched.avgActualProgress,
    remainingAmount: clientSnap.totalRemainingFromClient,
    reason,
  };
}

export function applyAccountantConfirmPayment70(
  project: Project,
  actor: UserAccount,
  note = '',
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (actor.role !== 'ACCOUNTANT') {
    return {
      ok: false,
      error: 'Chỉ Kế toán (Accountant) mới được xác nhận đã hoàn thành hồ sơ thanh toán 70%.',
    };
  }
  const evalState = evaluatePayment70Milestone(project, nowIso.slice(0, 10));
  if (!evalState.isMilestoneReached) {
    return {
      ok: false,
      error: 'Dự án chưa đạt mốc kích hoạt hồ sơ thanh toán 70%.',
    };
  }
  if (project.payment70Workflow?.status === 'CLOSED') {
    return {
      ok: false,
      error: 'Cảnh báo hồ sơ thanh toán 70% của dự án này đã được Giám đốc đóng hoàn tất.',
    };
  }

  return {
    ok: true,
    project: {
      ...project,
      payment70Workflow: {
        ...(project.payment70Workflow ?? {}),
        status: 'ACCOUNTANT_CONFIRMED',
        accountantConfirmedById: actor.id,
        accountantConfirmedByName: actor.name,
        accountantConfirmedAt: nowIso,
        accountantNote: note.trim() || undefined,
      },
    },
  };
}

export function applyDirectorClosePayment70(
  project: Project,
  actor: UserAccount,
  note = '',
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty (Super Admin) mới được xác nhận và đóng cảnh báo hồ sơ 70%.',
    };
  }
  if (project.payment70Workflow?.status !== 'ACCOUNTANT_CONFIRMED') {
    return {
      ok: false,
      error: 'Cần Kế toán xác nhận đã hoàn thành hồ sơ 70% trước khi Giám đốc đóng cảnh báo.',
    };
  }

  return {
    ok: true,
    project: {
      ...project,
      payment70Workflow: {
        ...project.payment70Workflow,
        status: 'CLOSED',
        directorClosedById: actor.id,
        directorClosedByName: actor.name,
        directorClosedAt: nowIso,
        directorCloseNote: note.trim() || 'Đã hoàn tất hồ sơ thanh toán 70%',
      },
    },
  };
}

// ============================================================================
// CONTRACTOR HANDOVER & 24H QUEST DIRECT ASSIGNMENT HELPERS
// ============================================================================

export function applyToggleAllowPmManageSubcontractors(
  project: Project,
  actor: UserAccount,
  allow: boolean
): ProjectWorkflowUpdateResult {
  if (!canDelegateSubcontractorsToPm(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty hoặc GĐDA phụ trách dự án mới được giao hoặc thu hồi quyền cập nhật nhà thầu cho PM.',
    };
  }
  return {
    ok: true,
    project: {
      ...project,
      allowPmManageSubcontractors: Boolean(allow),
      pmSubcontractorAccessLocked: !allow,
    },
  };
}

export interface UpdateContractorsResult extends ProjectWorkflowUpdateResult {
  newAuditLogs?: ContractorEditLog[];
  deletedArchiveLogs?: ContractorEditLog[];
}

export function applyUpdateProjectContractors(
  project: Project,
  actor: UserAccount,
  contractors: ProjectContractor[],
  nowIso = new Date().toISOString()
): UpdateContractorsResult {
  if (!canManageProjectContractors(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, GĐDA phụ trách, Kế toán hoặc PM phụ trách chính được phép chỉnh sửa bảng nhà thầu dự kiến.',
    };
  }
  const normalized = contractors.map(sanitizeProjectContractor);
  const diffRes = diffContractorEdits(
    project.contractors ?? [],
    normalized,
    actor,
    nowIso
  );

  return {
    ok: true,
    newAuditLogs: diffRes.newAuditLogs,
    deletedArchiveLogs: diffRes.deletedArchiveLogs,
    project: {
      ...project,
      contractors: diffRes.contractors,
      contractorArchiveHistory:
        diffRes.deletedArchiveLogs.length > 0
          ? [
              ...diffRes.deletedArchiveLogs,
              ...(project.contractorArchiveHistory ?? []),
            ]
          : project.contractorArchiveHistory,
      estimatedSubcontractorCost: calculateTotalContractorQuotes(diffRes.contractors),
      suppliers: diffRes.contractors.map((c) => c.name).filter(Boolean),
    },
  };
}

export interface SendContractorsResult extends ProjectWorkflowUpdateResult {
  sentContractors?: ProjectContractor[];
}

export function applySendContractorsToAccountant(
  project: Project,
  actor: UserAccount,
  contractorIds?: string[],
  nowIso = new Date().toISOString()
): SendContractorsResult {
  if (!canManageProjectContractors(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, GĐDA phụ trách, Kế toán hoặc PM phụ trách chính được phép gửi nhà thầu sang Kế toán.',
    };
  }
  const current = project.contractors ?? [];
  if (current.length === 0) {
    return { ok: false, error: 'Chưa có nhà thầu nào trong bảng để gửi Kế toán.' };
  }

  const targetSet = contractorIds ? new Set(contractorIds) : null;
  const sentContractors: ProjectContractor[] = [];

  const updated = current.map((c) => {
    const matchesTarget = targetSet ? targetSet.has(c.id) : c.status === 'Dự kiến';
    if (!matchesTarget) return c;
    if (!c.name.trim()) return c;
    const nextContractor: ProjectContractor = {
      ...c,
      status: 'Đã chuyển Kế toán',
      sentToAccountantAt: nowIso,
      sentToAccountantBy: actor.name,
    };
    sentContractors.push(nextContractor);
    return nextContractor;
  });

  if (sentContractors.length === 0) {
    return {
      ok: false,
      error: 'Không có dòng nhà thầu hợp lệ ở trạng thái cần chuyển Kế toán.',
    };
  }

  return {
    ok: true,
    sentContractors,
    project: {
      ...project,
      contractors: updated,
      estimatedSubcontractorCost: calculateTotalContractorQuotes(updated),
      suppliers: updated.map((c) => c.name).filter(Boolean),
    },
  };
}

export function applySendContractorsToPurchasing(
  project: Project,
  actor: UserAccount,
  contractorIds?: string[],
  nowIso = new Date().toISOString()
): SendContractorsResult {
  if (!canManageProjectContractors(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, GĐDA phụ trách, Kế toán hoặc PM phụ trách chính mới được gửi nhà thầu cho Purchasing.',
    };
  }
  const current = project.contractors ?? [];
  if (current.length === 0) {
    return { ok: false, error: 'Chưa có nhà thầu nào trong bảng để gửi Purchasing.' };
  }

  const targetSet = contractorIds ? new Set(contractorIds) : null;
  const candidates = current.filter((c) =>
    targetSet ? targetSet.has(c.id) : c.status === 'Dự kiến' && Boolean(c.name.trim())
  );

  if (candidates.length === 0) {
    return {
      ok: false,
      error: 'Không có nhà thầu mới ở trạng thái Dự kiến để gửi Purchasing.',
    };
  }

  for (const cand of candidates) {
    const check = validateContractorForHandover(cand);
    if (!check.valid) {
      return {
        ok: false,
        error: `Nhà thầu "${cand.name || 'chưa đặt tên'}": ${check.errors.join(', ')}.`,
      };
    }
  }

  const candidateIds = new Set(candidates.map((c) => c.id));
  const sentContractors: ProjectContractor[] = [];

  const updated = current.map((c) => {
    if (!candidateIds.has(c.id)) return c;
    const nextContractor: ProjectContractor = {
      ...c,
      status: 'Chờ Purchasing xử lý',
      sentToPurchasingAt: nowIso,
      sentToPurchasingBy: actor.name,
      sentToAccountantAt: c.sentToAccountantAt ?? nowIso,
      sentToAccountantBy: c.sentToAccountantBy ?? actor.name,
    };
    sentContractors.push(nextContractor);
    return nextContractor;
  });

  return {
    ok: true,
    sentContractors,
    project: {
      ...project,
      contractors: updated,
      estimatedSubcontractorCost: calculateTotalContractorQuotes(updated),
      suppliers: updated.map((c) => c.name).filter(Boolean),
    },
  };
}

export function applyApproveSingleContractorToPurchasing(
  project: Project,
  actor: UserAccount,
  contractorId: string,
  patch?: Partial<ProjectContractor>,
  nowIso = new Date().toISOString()
): SendContractorsResult {
  const canApprove =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    actor.role === 'PM';
  if (!canApprove) {
    return {
      ok: false,
      error:
        'Chỉ PM phụ trách, Giám đốc dự án hoặc Giám đốc mới được duyệt & chuyển nhà thầu sang Purchasing.',
    };
  }

  const current = project.contractors ?? [];
  const target = current.find((c) => c.id === contractorId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy nhà thầu dự kiến cần duyệt.' };
  }

  const merged: ProjectContractor = sanitizeProjectContractor({
    ...target,
    ...(patch ?? {}),
    id: target.id,
    paymentMethod: patch?.paymentMethod ?? target.paymentMethod ?? 'FULL_100',
  });

  if (!merged.name.trim()) {
    return { ok: false, error: 'Vui lòng nhập Tên nhà thầu trước khi chuyển Purchasing.' };
  }
  if (merged.quotedAmount <= 0) {
    return {
      ok: false,
      error: `Nhà thầu "${merged.name}": Giá chốt giao thầu phải lớn hơn 0 VNĐ.`,
    };
  }
  if (merged.paymentMethod === 'INSTALLMENT_ADVANCE') {
    const pct = Number(merged.advancePercent);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return {
        ok: false,
        error: `Nhà thầu "${merged.name}": Tỷ lệ % tạm ứng phải nằm trong khoảng 1% - 100%.`,
      };
    }
  }

  const approvedRow: ProjectContractor = {
    ...merged,
    initialQuotedAmount:
      merged.initialQuotedAmount && merged.initialQuotedAmount > 0
        ? merged.initialQuotedAmount
        : target.quotedAmount > 0
        ? target.quotedAmount
        : undefined,
    status: 'Chờ Purchasing xử lý',
    sentToPurchasingAt: nowIso,
    sentToPurchasingBy: actor.name,
    sentToAccountantAt: merged.sentToAccountantAt ?? nowIso,
    sentToAccountantBy: merged.sentToAccountantBy ?? actor.name,
  };

  const updated = current.map((c) => (c.id === contractorId ? approvedRow : c));

  return {
    ok: true,
    sentContractors: [approvedRow],
    project: {
      ...project,
      contractors: updated,
      estimatedSubcontractorCost: calculateTotalContractorQuotes(updated),
      suppliers: updated.map((c) => c.name).filter(Boolean),
    },
  };
}

export function applyAccountantConfirmContractorContract(
  project: Project,
  actor: UserAccount,
  contractorId: string,
  nowIso = new Date().toISOString()
): ProjectWorkflowUpdateResult {
  if (actor.role !== 'ACCOUNTANT') {
    return {
      ok: false,
      error: 'Chỉ Kế toán dự án (Accountant) mới được xác nhận Đã lập HĐ & Tạm ứng.',
    };
  }
  const current = project.contractors ?? [];
  const found = current.find((c) => c.id === contractorId);
  if (!found) {
    return { ok: false, error: 'Không tìm thấy nhà thầu cần xác nhận.' };
  }
  if (found.status !== 'Đã chuyển Kế toán') {
    return { ok: false, error: 'Nhà thầu chưa ở trạng thái Đã chuyển Kế toán.' };
  }

  const updated = current.map((c) =>
    c.id === contractorId
      ? {
          ...c,
          status: 'Đã lập HĐ & Tạm ứng' as const,
          contractPreparedAt: nowIso,
          contractPreparedBy: actor.name,
        }
      : c
  );

  return {
    ok: true,
    project: {
      ...project,
      contractors: updated,
    },
  };
}

export function applyDirectAssignQuestUser(
  project: Project,
  actor: UserAccount,
  role: RoleId,
  targetUserId: string,
  nowMs = Date.now()
): ProjectWorkflowUpdateResult {
  if (!targetUserId) {
    return { ok: false, error: 'Vui lòng chọn nhân sự để chỉ định.' };
  }
  const slot = project.questSlots.find((s) => s.role === role);
  if (!slot) {
    return { ok: false, error: 'Không tìm thấy vị trí chuyên môn trên Bảng nhận nhiệm vụ.' };
  }
  if (!canDirectAssignQuestAfter24h(actor, project, slot, nowMs)) {
    return {
      ok: false,
      error:
        'PM chỉ được gán chỉ định trực tiếp sau 24 giờ kể từ khi phát thông báo nhiệm vụ (hoặc liên hệ Giám đốc để gán ngay bỏ qua 24h).',
    };
  }

  const updatedSlots = project.questSlots.map((s) => {
    if (s.role !== role) return s;
    if (s.claimedUserIds.includes(targetUserId)) return s;
    return {
      ...s,
      requiredCount: Math.max(s.requiredCount, s.claimedUserIds.length + 1),
      claimedUserIds: [...s.claimedUserIds, targetUserId],
    };
  });

  const nextTeam = Array.from(new Set([...project.teamMemberIds, targetUserId]));
  const nextLeadPm = role === 'PM' && !project.leadPmId ? targetUserId : project.leadPmId;

  return {
    ok: true,
    project: {
      ...project,
      questSlots: updatedSlots,
      teamMemberIds: nextTeam,
      leadPmId: nextLeadPm,
    },
  };
}
