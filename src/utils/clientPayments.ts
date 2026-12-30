import {
  ClientPaymentRevocationLog,
  ClientPaymentStageKey,
  ClientPaymentStageRecord,
  ClientPaymentTerms,
  ClientPaymentTracking,
  ClientSettlementAddendum,
  ClientSettlementDeduction,
  ContractPaymentScheduleDates,
  ContractPaymentStageRule,
  PaymentDateSource,
  Project,
  UserAccount,
  WarrantyGuaranteeMode,
} from '../types/nikkoh';
import {
  calculateExpenseAfterTax,
  computeClientSettlementBreakdown,
  getOriginalContractValue,
  isExpenseApproved,
  sanitizeSettlementAddenda,
} from './calculations';
import { computeKt02ProjectTotals } from './kt02';
import {
  addMonthsToDateStr,
  evaluateProjectWarranty,
  normalizeWarrantyDurationMonths,
  normalizeWarrantyRetentionPercent,
} from './warranty';

export const DEFAULT_ADVANCE_1_PERCENT = 30;
export const DEFAULT_PAYMENT_2_PERCENT = 40;
export const GUARANTEE_EXPIRY_WARNING_DAYS = 15;

export function roundPaymentPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function clampPercent(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return roundPaymentPercent(Math.min(max, Math.max(min, value)));
}

function parseIsoDateUtc(dateStr?: string): number | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isFinite(ms) ? ms : null;
}

function diffDaysUtc(fromDateStr: string, toDateStr: string): number | null {
  const fromMs = parseIsoDateUtc(fromDateStr);
  const toMs = parseIsoDateUtc(toDateStr);
  if (fromMs === null || toMs === null) return null;
  return Math.round((toMs - fromMs) / (1000 * 60 * 60 * 24));
}

export function addDaysToIsoDate(dateStr: string | undefined, days: number): string | undefined {
  const ms = parseIsoDateUtc(dateStr);
  if (ms === null || !Number.isFinite(days)) return undefined;
  const next = new Date(ms + Math.round(days) * 24 * 60 * 60 * 1000);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, '0');
  const d = String(next.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatIsoDateVn(dateStr?: string): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return dateStr;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function getClientPaymentStageLabel(stage: ClientPaymentStageKey): string {
  switch (stage) {
    case 'ADVANCE_1':
      return 'Tạm ứng lần 1';
    case 'PAYMENT_2':
      return 'Thanh toán lần 2';
    case 'SETTLEMENT':
      return 'Thanh toán Quyết toán';
  }
}

export function createEmptyClientPaymentTracking(): ClientPaymentTracking {
  return {
    stages: {
      ADVANCE_1: { stage: 'ADVANCE_1', received: false, actualAmount: 0 },
      PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
      SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
    },
    revocationHistory: [],
  };
}

export function sanitizeSettlementDeductions(
  items?: ClientSettlementDeduction[] | null
): ClientSettlementDeduction[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return items
    .map((item, idx) => ({
      id: item.id?.trim() || `csd-${idx + 1}`,
      title: (item.title ?? '').trim(),
      amount: Number.isFinite(Number(item.amount)) ? Math.max(0, Math.round(Number(item.amount))) : 0,
      date: item.date?.trim() || undefined,
      note: item.note?.trim() || undefined,
      createdById: item.createdById || undefined,
      createdByName: item.createdByName || undefined,
      createdAt: item.createdAt || undefined,
    }))
    .filter((item) => item.title.length > 0 && item.amount > 0);
}

export function normalizeClientPaymentTerms(
  project?: Pick<Project, 'clientPaymentTerms' | 'warrantyRetentionPercent' | 'clientVatRatePercent'> | null
): ClientPaymentTerms {
  const raw = project?.clientPaymentTerms;
  const warrantyMode: WarrantyGuaranteeMode =
    raw?.warrantyMode === 'BANK_GUARANTEE' ? 'BANK_GUARANTEE' : 'CASH_RETENTION';
  const advance1Percent =
    typeof raw?.advance1Percent === 'number' && Number.isFinite(raw.advance1Percent)
      ? clampPercent(raw.advance1Percent)
      : DEFAULT_ADVANCE_1_PERCENT;
  const payment2Percent =
    typeof raw?.payment2Percent === 'number' && Number.isFinite(raw.payment2Percent)
      ? clampPercent(raw.payment2Percent)
      : DEFAULT_PAYMENT_2_PERCENT;
  const actualOriginalContractValue =
    typeof raw?.actualOriginalContractValue === 'number' &&
    Number.isFinite(raw.actualOriginalContractValue) &&
    raw.actualOriginalContractValue >= 0
      ? Math.round(raw.actualOriginalContractValue)
      : undefined;
  const settlementAddenda = sanitizeSettlementAddenda(raw?.settlementAddenda);
  const settlementDiscountAmount =
    typeof raw?.settlementDiscountAmount === 'number' &&
    Number.isFinite(raw.settlementDiscountAmount) &&
    raw.settlementDiscountAmount > 0
      ? Math.round(raw.settlementDiscountAmount)
      : undefined;
  const manualSettlementOverride = raw?.manualSettlementOverride ? true : undefined;
  const actualSettlementValue =
    typeof raw?.actualSettlementValue === 'number' &&
    Number.isFinite(raw.actualSettlementValue) &&
    raw.actualSettlementValue >= 0 &&
    (raw.actualSettlementValue > 0 || manualSettlementOverride)
      ? Math.round(raw.actualSettlementValue)
      : undefined;
  const rawClientVat = raw?.clientVatRatePercent ?? project?.clientVatRatePercent;
  const clientVatRatePercent =
    typeof rawClientVat === 'number' && Number.isFinite(rawClientVat) && rawClientVat >= 0
      ? Math.round(Math.min(50, rawClientVat) * 10) / 10
      : undefined;

  const sanitizeContractRule = (
    rule?: ContractPaymentStageRule
  ): ContractPaymentStageRule | undefined => {
    if (!rule) return undefined;
    const fixedDate = rule.fixedDate?.trim() || undefined;
    const offsetDays =
      typeof rule.offsetDays === 'number' &&
      Number.isFinite(rule.offsetDays) &&
      rule.offsetDays >= 0 &&
      rule.offsetDays <= 365
        ? Math.round(rule.offsetDays)
        : undefined;
    const conditionNote = rule.conditionNote?.trim() || undefined;
    if (!fixedDate && offsetDays === undefined && !conditionNote) return undefined;
    return { fixedDate, offsetDays, conditionNote };
  };

  const rawRules = raw?.contractPaymentScheduleDates;
  const cleanedRules: ContractPaymentScheduleDates | undefined = rawRules
    ? (() => {
        const advance1 = sanitizeContractRule(rawRules.advance1);
        const payment2 = sanitizeContractRule(rawRules.payment2);
        const settlement = sanitizeContractRule(rawRules.settlement);
        if (!advance1 && !payment2 && !settlement) return undefined;
        return { advance1, payment2, settlement };
      })()
    : undefined;

  const rawManualDates = raw?.manualExpectedDateOverrides;
  const manualExpectedDateOverrides =
    rawManualDates &&
    (rawManualDates.ADVANCE_1 || rawManualDates.PAYMENT_2 || rawManualDates.SETTLEMENT)
      ? {
          ...(rawManualDates.ADVANCE_1 ? { ADVANCE_1: true } : {}),
          ...(rawManualDates.PAYMENT_2 ? { PAYMENT_2: true } : {}),
          ...(rawManualDates.SETTLEMENT ? { SETTLEMENT: true } : {}),
        }
      : undefined;

  return {
    advance1Percent,
    payment2Percent,
    warrantyMode,
    warrantyGuaranteeStartDate: raw?.warrantyGuaranteeStartDate?.trim() || undefined,
    warrantyGuaranteeEndDate: raw?.warrantyGuaranteeEndDate?.trim() || undefined,
    expectedAdvance1Date: raw?.expectedAdvance1Date?.trim() || undefined,
    expectedPayment2Date: raw?.expectedPayment2Date?.trim() || undefined,
    expectedSettlementDate: raw?.expectedSettlementDate?.trim() || undefined,
    contractPaymentScheduleDates: cleanedRules,
    manualExpectedDateOverrides,
    actualOriginalContractValue,
    settlementAddenda: settlementAddenda.length > 0 ? settlementAddenda : undefined,
    settlementDiscountAmount,
    manualSettlementOverride,
    actualSettlementValue,
    settlementAddendumNumber: raw?.settlementAddendumNumber?.trim() || undefined,
    clientVatRatePercent,
  };
}

export function normalizeClientPaymentTracking(
  project?: Pick<Project, 'clientPaymentTracking'> | null
): ClientPaymentTracking {
  const empty = createEmptyClientPaymentTracking();
  const raw = project?.clientPaymentTracking;
  if (!raw) return empty;

  const normalizeStage = (key: ClientPaymentStageKey): ClientPaymentStageRecord => {
    const s = raw.stages?.[key];
    if (!s) return empty.stages[key];
    return {
      stage: key,
      received: Boolean(s.received),
      actualAmount: Number.isFinite(Number(s.actualAmount))
        ? Math.max(0, Math.round(Number(s.actualAmount)))
        : 0,
      receivedDate: s.receivedDate || undefined,
      voucherNumber: s.voucherNumber || undefined,
      confirmedById: s.confirmedById || undefined,
      confirmedByName: s.confirmedByName || undefined,
      confirmedAt: s.confirmedAt || undefined,
    };
  };

  return {
    stages: {
      ADVANCE_1: normalizeStage('ADVANCE_1'),
      PAYMENT_2: normalizeStage('PAYMENT_2'),
      SETTLEMENT: normalizeStage('SETTLEMENT'),
    },
    revocationHistory: Array.isArray(raw.revocationHistory) ? raw.revocationHistory : [],
    settlementDeductions: sanitizeSettlementDeductions(raw.settlementDeductions),
    warrantyGuaranteePreExpiryAlertSentAt:
      raw.warrantyGuaranteePreExpiryAlertSentAt || undefined,
    warrantyGuaranteeExpiryAlertSentAt: raw.warrantyGuaranteeExpiryAlertSentAt || undefined,
    settlementReminderSentAt: raw.settlementReminderSentAt || undefined,
  };
}

export interface PaymentTermsValidationResult {
  advance1Percent: number;
  payment2Percent: number;
  settlementPercent: number;
  warrantyRetentionAppliedPercent: number;
  mergedWarrantyPercent: number;
  totalPercent: number;
  isValid: boolean;
  error?: string;
}

export function validateClientPaymentTerms(
  terms: ClientPaymentTerms,
  warrantyRetentionPercentRaw: number
): PaymentTermsValidationResult {
  const advance1Percent = roundPaymentPercent(terms.advance1Percent);
  const payment2Percent = roundPaymentPercent(terms.payment2Percent);
  const warrantyRetentionPercent = normalizeWarrantyRetentionPercent(warrantyRetentionPercentRaw);
  const isBankGuarantee = terms.warrantyMode === 'BANK_GUARANTEE';

  const warrantyRetentionAppliedPercent = isBankGuarantee ? 0 : warrantyRetentionPercent;
  const mergedWarrantyPercent = isBankGuarantee ? warrantyRetentionPercent : 0;

  const rawSettlement = roundPaymentPercent(
    100 - advance1Percent - payment2Percent - warrantyRetentionAppliedPercent
  );
  const totalPercent = roundPaymentPercent(
    advance1Percent + payment2Percent + rawSettlement + warrantyRetentionAppliedPercent
  );

  if (advance1Percent < 0 || payment2Percent < 0) {
    return {
      advance1Percent,
      payment2Percent,
      settlementPercent: rawSettlement,
      warrantyRetentionAppliedPercent,
      mergedWarrantyPercent,
      totalPercent,
      isValid: false,
      error: 'Tỷ lệ thanh toán các đợt không được nhỏ hơn 0%.',
    };
  }

  if (rawSettlement < 0) {
    const excess = roundPaymentPercent(Math.abs(rawSettlement));
    return {
      advance1Percent,
      payment2Percent,
      settlementPercent: rawSettlement,
      warrantyRetentionAppliedPercent,
      mergedWarrantyPercent,
      totalPercent: roundPaymentPercent(
        advance1Percent + payment2Percent + warrantyRetentionAppliedPercent
      ),
      isValid: false,
      error: isBankGuarantee
        ? `Tổng Tạm ứng lần 1 (${advance1Percent}%) + Thanh toán lần 2 (${payment2Percent}%) đang vượt quá 100% là ${excess}%.`
        : `Tổng Tạm ứng lần 1 (${advance1Percent}%) + Thanh toán lần 2 (${payment2Percent}%) + Giữ lại bảo hành (${warrantyRetentionAppliedPercent}%) đang vượt quá 100% là ${excess}%.`,
    };
  }

  if (isBankGuarantee && terms.warrantyGuaranteeStartDate && terms.warrantyGuaranteeEndDate) {
    const days = diffDaysUtc(terms.warrantyGuaranteeStartDate, terms.warrantyGuaranteeEndDate);
    if (days !== null && days < 0) {
      return {
        advance1Percent,
        payment2Percent,
        settlementPercent: rawSettlement,
        warrantyRetentionAppliedPercent,
        mergedWarrantyPercent,
        totalPercent,
        isValid: false,
        error: 'Ngày kết thúc bảo lãnh bảo hành không được nhỏ hơn ngày bắt đầu.',
      };
    }
  }

  return {
    advance1Percent,
    payment2Percent,
    settlementPercent: rawSettlement,
    warrantyRetentionAppliedPercent,
    mergedWarrantyPercent,
    totalPercent,
    isValid: totalPercent === 100,
    error: totalPercent === 100 ? undefined : `Tổng tỷ lệ thanh toán phải bằng 100% (hiện tại ${totalPercent}%).`,
  };
}

export type BankGuaranteeStatus =
  | 'NOT_APPLICABLE'
  | 'NOT_SET'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED';

export interface ResolvedPaymentStageDate {
  date?: string;
  source: PaymentDateSource;
  sourceLabel: string;
  isAutoCalculated: boolean;
  detailHint?: string;
}

export interface ClientPaymentStageScheduleRow {
  stage: ClientPaymentStageKey;
  label: string;
  percent: number;
  expectedAmount: number;
  expectedDate?: string;
  expectedDateSource?: PaymentDateSource;
  expectedDateSourceLabel?: string;
  isExpectedDateAuto?: boolean;
  expectedDateHint?: string;
  received: boolean;
  actualAmount: number;
  receivedPreVatAmount?: number;
  receivedVatAmount?: number;
  receivedGrossAmount?: number;
  receiptIncludesVat?: boolean;
  receivedDate?: string;
  voucherNumber?: string;
  confirmedByName?: string;
  confirmedAt?: string;
  note?: string;
  isNotApplicable?: boolean;
}

export interface ClientReceiptSplit {
  preVat: number;
  vat: number;
  gross: number;
  includesVat: boolean;
}

/** Tách UNC CĐT: nếu số thực nhận khớp dự kiến × (1+VAT) thì coi là đã gồm VAT. */
export function splitClientReceiptAmount(
  actualAmount: number,
  expectedPreVat: number,
  vatRatePercent: number
): ClientReceiptSplit {
  const actual = Math.max(0, Math.round(Number(actualAmount) || 0));
  const expected = Math.max(0, Math.round(Number(expectedPreVat) || 0));
  const rate = Math.max(0, Number(vatRatePercent) || 0) / 100;
  const tolerance = Math.max(1000, Math.round(Math.max(expected, actual) * 0.01));
  const expectedGross = rate > 0 ? Math.round(expected * (1 + rate)) : expected;

  if (
    rate > 0 &&
    expected > 0 &&
    Math.abs(actual - expectedGross) <= tolerance &&
    Math.abs(actual - expected) > tolerance
  ) {
    return {
      preVat: expected,
      vat: Math.max(0, actual - expected),
      gross: actual,
      includesVat: true,
    };
  }

  const vat = rate > 0 ? Math.round(actual * rate) : 0;
  return {
    preVat: actual,
    vat,
    gross: actual,
    includesVat: false,
  };
}

/**
 * Bộ máy tính 3 mốc ngày dự kiến thanh toán CĐT theo thứ tự ưu tiên thông minh:
 * - Thủ công (nếu Kế toán/Giám đốc chủ động sửa tay trong Modal Điều chỉnh Điều khoản)
 * - Ưu tiên 1: Theo điều khoản Hợp đồng do AI trích xuất (fixedDate hoặc offsetDays cộng mốc sự kiện)
 * - Ưu tiên 2: Tự động nội suy theo Tiến độ sơ bộ, mốc đạt >= 70% PO/Tiến độ, và Bàn giao/Hoàn thành + 15 ngày
 */
export function resolveClientPaymentExpectedDates(
  project: Project,
  todayStr: string = new Date().toISOString().slice(0, 10)
): Record<ClientPaymentStageKey, ResolvedPaymentStageDate> {
  const terms = normalizeClientPaymentTerms(project);
  const rules = terms.contractPaymentScheduleDates;
  const manualFlags = terms.manualExpectedDateOverrides;
  const prelim = project.preliminarySchedule;
  const signedDate = project.contractManagement?.signedDate?.trim().slice(0, 10) || undefined;

  // --- Tính các mốc neo Tiến độ & Khối lượng thực tế ---
  const tasks = project.scheduleTasks ?? [];
  const taskStarts = tasks
    .map((t) => (t.plannedStart || '').trim().slice(0, 10))
    .filter((d) => parseIsoDateUtc(d) !== null)
    .sort();
  const taskEnds = tasks
    .map((t) => (t.plannedEnd || '').trim().slice(0, 10))
    .filter((d) => parseIsoDateUtc(d) !== null)
    .sort();

  const constructionStart =
    (prelim?.constructionStart || '').trim().slice(0, 10) ||
    (project.startDate || '').trim().slice(0, 10) ||
    taskStarts[0] ||
    undefined;
  const constructionEnd =
    (prelim?.constructionEnd || '').trim().slice(0, 10) ||
    (project.endDate || '').trim().slice(0, 10) ||
    taskEnds[taskEnds.length - 1] ||
    undefined;
  const prepContractEnd =
    (prelim?.prepContractEnd || '').trim().slice(0, 10) || undefined;

  // Tiến độ thi công trung bình thực tế
  const avgProgress =
    project.handoverAccepted || project.stage === 'COMPLETED'
      ? 100
      : tasks.length > 0
      ? Math.round(
          tasks.reduce(
            (sum, t) => sum + Math.min(100, Math.max(0, Number(t.actualProgress) || 0)),
            0
          ) / tasks.length
        )
      : 0;

  // --- Mốc 70% PO + Phát sinh / Dự toán ---
  const contractorBudgetTotal = (project.contractors ?? []).reduce(
    (sum, c) => sum + Math.max(0, Number(c.quotedAmount) || 0),
    0
  );
  const directEstimatedTotal =
    Math.max(0, Number(project.estimatedMaterialCost) || 0) +
    Math.max(0, Number(project.managementCost) || 0) +
    Math.max(0, Number(project.diplomaticCost) || 0);
  const originalContractVal = getOriginalContractValue(project);
  const budgetDenominator =
    contractorBudgetTotal > 0
      ? contractorBudgetTotal
      : directEstimatedTotal > 0
      ? directEstimatedTotal
      : originalContractVal;

  const positiveAddendaTotal = (terms.settlementAddenda ?? []).reduce(
    (sum, a) => sum + (a.amount > 0 ? a.amount : 0),
    0
  );
  const legacyVariationsTotal = (project.contractVariations ?? []).reduce(
    (sum, v) => sum + (v.amount > 0 ? v.amount : 0),
    0
  );
  const variationsTotal = Math.max(positiveAddendaTotal, legacyVariationsTotal);

  const activePos = (project.purchaseOrders ?? [])
    .filter((po) => po.status !== 'CANCELLED')
    .map((po) => {
      const value =
        typeof po.finalSettlementAmount === 'number' && po.finalSettlementAmount > 0
          ? po.finalSettlementAmount
          : Math.round((Number(po.preTaxAmount) || 0) * (1 + (Number(po.vatPercent) || 0) / 100));
      const dateStr =
        (po.poDate || '').trim().slice(0, 10) ||
        (po.startDate || '').trim().slice(0, 10) ||
        (po.completedAt || '').trim().slice(0, 10) ||
        todayStr;
      return { value: Math.max(0, value), dateStr };
    })
    .filter((item) => item.value > 0 && parseIsoDateUtc(item.dateStr) !== null)
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr));

  let po70Date: string | undefined;
  let po70RatioPct = 0;
  if (budgetDenominator > 0 && activePos.length > 0) {
    let cumulative = variationsTotal;
    for (const po of activePos) {
      cumulative += po.value;
      const ratio = cumulative / budgetDenominator;
      if (ratio >= 0.7) {
        po70Date = po.dateStr;
        po70RatioPct = Math.round(ratio * 100);
        break;
      }
    }
  }

  let progress70Date: string | undefined;
  if (!po70Date && avgProgress >= 70) {
    const latestCompletedEnd = tasks
      .filter((t) => Number(t.actualProgress || 0) >= 70)
      .map((t) => (t.plannedEnd || '').trim().slice(0, 10))
      .filter((d) => parseIsoDateUtc(d) !== null)
      .sort()
      .pop();
    progress70Date =
      (project.payment70Workflow?.accountantConfirmedAt || '').trim().slice(0, 10) ||
      latestCompletedEnd ||
      todayStr;
  }

  let interpolated70Date: string | undefined;
  if (constructionStart && constructionEnd) {
    const spanDays = diffDaysUtc(constructionStart, constructionEnd);
    if (spanDays !== null && spanDays >= 0) {
      interpolated70Date = addDaysToIsoDate(constructionStart, Math.round(spanDays * 0.7));
    }
  }

  // --- ĐỢT 1 (TẠM ỨNG LẦN 1) ---
  const resolveStage1 = (): ResolvedPaymentStageDate => {
    const manualDate = terms.expectedAdvance1Date?.trim().slice(0, 10) || undefined;
    if (manualFlags?.ADVANCE_1 && manualDate) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    const r1 = rules?.advance1;
    if (r1?.fixedDate && parseIsoDateUtc(r1.fixedDate) !== null) {
      return {
        date: r1.fixedDate,
        source: 'CONTRACT_DATE',
        sourceLabel: 'Theo điều khoản HĐ',
        isAutoCalculated: false,
        detailHint: r1.conditionNote,
      };
    }
    if (r1?.offsetDays !== undefined) {
      const anchor1 = signedDate || prepContractEnd || constructionStart;
      const computed = addDaysToIsoDate(anchor1, r1.offsetDays);
      if (computed) {
        return {
          date: computed,
          source: 'CONTRACT_OFFSET',
          sourceLabel: 'Theo điều khoản HĐ',
          isAutoCalculated: true,
          detailHint: r1.conditionNote || `+${r1.offsetDays} ngày theo HĐ`,
        };
      }
    }
    // Tương thích dữ liệu cũ đã có ngày lưu tay trong Supabase
    if (manualDate && !rules?.advance1) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    const auto1 = prepContractEnd || constructionStart || signedDate;
    return {
      date: auto1,
      source: 'AUTO_SCHEDULE',
      sourceLabel: 'Tự động theo tiến độ',
      isAutoCalculated: true,
      detailHint: prepContractEnd
        ? 'Theo hạn ký xong HĐ trên Tiến độ sơ bộ'
        : 'Theo ngày bắt đầu thi công',
    };
  };

  // --- ĐỢT 2 (THANH TOÁN LẦN 2 — MỐC 70%) ---
  const resolveStage2 = (): ResolvedPaymentStageDate => {
    const manualDate = terms.expectedPayment2Date?.trim().slice(0, 10) || undefined;
    if (manualFlags?.PAYMENT_2 && manualDate) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    const r2 = rules?.payment2;
    if (r2?.fixedDate && parseIsoDateUtc(r2.fixedDate) !== null) {
      return {
        date: r2.fixedDate,
        source: 'CONTRACT_DATE',
        sourceLabel: 'Theo điều khoản HĐ',
        isAutoCalculated: false,
        detailHint: r2.conditionNote,
      };
    }
    const anchor70 = po70Date || progress70Date || interpolated70Date;
    if (r2?.offsetDays !== undefined && anchor70) {
      const computed = addDaysToIsoDate(anchor70, r2.offsetDays);
      if (computed) {
        return {
          date: computed,
          source: 'CONTRACT_OFFSET',
          sourceLabel: 'Theo điều khoản HĐ',
          isAutoCalculated: true,
          detailHint: r2.conditionNote || `+${r2.offsetDays} ngày sau mốc 70%`,
        };
      }
    }
    if (manualDate && !rules?.payment2) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    if (po70Date) {
      return {
        date: po70Date,
        source: 'AUTO_PO_70',
        sourceLabel: 'Tự động theo 70% PO',
        isAutoCalculated: true,
        detailHint: `Tổng PO + Phát sinh đạt ${po70RatioPct}% dự toán`,
      };
    }
    if (progress70Date) {
      return {
        date: progress70Date,
        source: 'AUTO_PROGRESS_70',
        sourceLabel: 'Tự động theo 70% tiến độ',
        isAutoCalculated: true,
        detailHint: `Tiến độ thi công thực tế đạt ${avgProgress}%`,
      };
    }
    return {
      date: interpolated70Date,
      source: 'AUTO_SCHEDULE',
      sourceLabel: 'Tự động theo tiến độ (70%)',
      isAutoCalculated: true,
      detailHint: 'Nội suy mốc 70% thời gian thi công',
    };
  };

  // --- ĐỢT 3 (THANH TOÁN QUYẾT TOÁN) ---
  const resolveStage3 = (): ResolvedPaymentStageDate => {
    const manualDate = terms.expectedSettlementDate?.trim().slice(0, 10) || undefined;
    if (manualFlags?.SETTLEMENT && manualDate) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    const r3 = rules?.settlement;
    if (r3?.fixedDate && parseIsoDateUtc(r3.fixedDate) !== null) {
      return {
        date: r3.fixedDate,
        source: 'CONTRACT_DATE',
        sourceLabel: 'Theo điều khoản HĐ',
        isAutoCalculated: false,
        detailHint: r3.conditionNote,
      };
    }
    const completedIso = (project.completedDate || '').trim().slice(0, 10) || undefined;
    const isCompletedConfirmed = Boolean(
      completedIso && parseIsoDateUtc(completedIso) !== null
    );
    const settlementAnchor = isCompletedConfirmed ? completedIso : constructionEnd;

    if (r3?.offsetDays !== undefined && settlementAnchor) {
      const computed = addDaysToIsoDate(settlementAnchor, r3.offsetDays);
      if (computed) {
        return {
          date: computed,
          source: 'CONTRACT_OFFSET',
          sourceLabel: 'Theo điều khoản HĐ',
          isAutoCalculated: true,
          detailHint:
            r3.conditionNote ||
            `${isCompletedConfirmed ? 'Hoàn thành thực tế' : 'Bàn giao dự kiến'} + ${r3.offsetDays} ngày`,
        };
      }
    }
    // Nếu PM đã chốt hoàn thành 100% (có completedDate), tự động cập nhật thành completedDate + 15 ngày (trừ khi đã nhập tay)
    if (isCompletedConfirmed && completedIso) {
      const completedPlus15 = addDaysToIsoDate(completedIso, 15);
      return {
        date: completedPlus15,
        source: 'AUTO_COMPLETION_15',
        sourceLabel: 'Tự động (Hoàn thành + 15 ngày)',
        isAutoCalculated: true,
        detailHint: `Ngày PM chốt hoàn thành (${formatIsoDateVn(completedIso)}) + 15 ngày`,
      };
    }
    if (manualDate && !rules?.settlement) {
      return {
        date: manualDate,
        source: 'MANUAL',
        sourceLabel: 'Nhập tay',
        isAutoCalculated: false,
      };
    }
    const plannedPlus15 = addDaysToIsoDate(constructionEnd, 15);
    return {
      date: plannedPlus15,
      source: 'AUTO_COMPLETION_15',
      sourceLabel: 'Tự động (Bàn giao + 15 ngày)',
      isAutoCalculated: true,
      detailHint: constructionEnd
        ? `Ngày kết thúc thi công (${formatIsoDateVn(constructionEnd)}) + 15 ngày`
        : undefined,
    };
  };

  return {
    ADVANCE_1: resolveStage1(),
    PAYMENT_2: resolveStage2(),
    SETTLEMENT: resolveStage3(),
  };
}

export interface ClientPaymentScheduleSummary {
  /** (1) Giá trị Hợp đồng gốc đã ký (Chưa VAT) — căn cứ duy nhất tính Tạm ứng lần 1 & Thanh toán lần 2 */
  originalContractValue: number;
  /** (2) Giá trị Nghiệm thu thực tế theo khối lượng HĐ gốc (VNĐ) */
  actualOriginalContractValue: number;
  /** Chênh lệch Tăng/Giảm nghiệm thu HĐ gốc: (2) - (1) */
  originalContractVariance: number;
  /** (3) Danh sách các Phụ lục Hợp đồng phát sinh tăng (+) / giảm (-) */
  settlementAddenda: ClientSettlementAddendum[];
  /** Tổng giá trị các Phụ lục Hợp đồng (3) */
  totalAddendaAmount: number;
  /** Giảm giá / Chiết khấu quyết toán (VNĐ, số dương >= 0) */
  discountAmount: number;
  /** True nếu Kế toán nhập tay trực tiếp Tổng Quyết toán cuối cùng */
  manualSettlementOverride: boolean;
  /** (4) Tổng Giá trị Quyết toán CĐT cuối cùng = (2) + (3) - Giảm giá (hoặc số chốt tay của Kế toán) */
  effectiveContractValue: number;
  /** True khi có điều chỉnh Nghiệm thu HĐ gốc khác (1), có Phụ lục phát sinh (3), có Giảm giá, hoặc chốt tay */
  hasActualSettlementOverride: boolean;
  /** Tổng chênh lệch Tăng (+) / Giảm (-) giữa (4) Quyết toán CĐT cuối cùng và (1) HĐ gốc */
  settlementVariance: number;
  /** Số Phụ lục Hợp đồng CĐT (trường tương thích ngược) */
  settlementAddendumNumber?: string;
  /** Danh sách khoản khấu trừ / bù trừ hợp đồng khi quyết toán */
  settlementDeductions: ClientSettlementDeduction[];
  /** Tổng tiền khấu trừ / bù trừ hợp đồng */
  totalSettlementDeductions: number;
  terms: ClientPaymentTerms;
  validation: PaymentTermsValidationResult;
  warrantyDurationMonths: number;
  warrantyRetentionPercent: number;
  isBankGuarantee: boolean;
  stages: ClientPaymentStageScheduleRow[];
  clientVatRatePercent: number;
  totalReceivedGrossFromClient: number;
  warrantyRow: {
    percent: number;
    expectedRetentionAmount: number;
    expectedRecoveryDate?: string;
    recovered: boolean;
    recoveredAmount: number;
    recoveredDate?: string;
    confirmedByName?: string;
    guaranteeStartDate?: string;
    guaranteeEndDate?: string;
    guaranteeDaysRemaining: number | null;
    guaranteeStatus: BankGuaranteeStatus;
    shouldShowGuaranteeExpiryAlert: boolean;
    shouldDispatchGuaranteeExpiryNotification: boolean;
    guaranteeAlertMessage: string;
  };
  totalReceivedFromClient: number;
  totalRemainingFromClient: number;
  actualCashOutflow: number;
  netCashflowGap: number;
  revocationHistory: ClientPaymentRevocationLog[];
}

export function calculateClientPaymentSchedule(
  project: Project,
  todayStr: string = new Date().toISOString().slice(0, 10)
): ClientPaymentScheduleSummary {
  const terms = normalizeClientPaymentTerms(project);
  const tracking = normalizeClientPaymentTracking(project);
  // Hợp nhất tự động mọi khoản Khấu trừ / Bù trừ cũ vào danh sách Phụ lục Hợp đồng giảm trừ (không mất dữ liệu, không trừ đúp)
  const breakdown = computeClientSettlementBreakdown(
    getOriginalContractValue(project),
    terms,
    tracking.settlementDeductions
  );

  const originalContractValue = breakdown.originalContractValue;
  const actualOriginalContractValue = breakdown.actualOriginalContractValue;
  const originalContractVariance = breakdown.originalContractVariance;
  const settlementAddenda = breakdown.settlementAddenda;
  const totalAddendaAmount = breakdown.totalAddendaAmount;
  const discountAmount = breakdown.discountAmount;
  const manualSettlementOverride = breakdown.manualSettlementOverride;
  const effectiveContractValue = breakdown.finalSettlementValue;
  const hasActualSettlementOverride = breakdown.hasSettlementAdjustment;
  const settlementVariance = breakdown.totalVariance;

  // Các khoản bù trừ cũ đã được ánh xạ vào `settlementAddenda` và phản ánh trực tiếp vào `effectiveContractValue`,
  // nên đặt `totalSettlementDeductions = 0` để tránh trừ đúp ở Thanh toán Quyết toán, Công nợ còn lại và Biểu đồ thực thu.
  const settlementDeductions: ClientSettlementDeduction[] = [];
  const totalSettlementDeductions = 0;

  const warrantyDurationMonths = normalizeWarrantyDurationMonths(project.warrantyDurationMonths);
  const warrantyRetentionPercent = normalizeWarrantyRetentionPercent(project.warrantyRetentionPercent);
  const validation = validateClientPaymentTerms(terms, warrantyRetentionPercent);
  const isBankGuarantee = terms.warrantyMode === 'BANK_GUARANTEE';

  const s1 = tracking.stages.ADVANCE_1;
  const s2 = tracking.stages.PAYMENT_2;
  const s3 = tracking.stages.SETTLEMENT;

  // Tạm ứng lần 1 & Thanh toán lần 2 BẮT BUỘC nhân % theo (1) Giá trị Hợp đồng gốc đã ký
  const advance1Expected = Math.round(
    (originalContractValue * Math.max(0, validation.advance1Percent)) / 100
  );
  const payment2Expected = Math.round(
    (originalContractValue * Math.max(0, validation.payment2Percent)) / 100
  );
  const warrantyRetentionExpected = isBankGuarantee
    ? 0
    : Math.round((effectiveContractValue * validation.warrantyRetentionAppliedPercent) / 100);

  // Thanh toán Quyết toán (Dự kiến) = (4) Tổng Giá trị HĐ hiệu lực (đã gồm Phụ lục Tăng/Giảm) - Tạm ứng lần 1 - Thanh toán lần 2 - Giữ lại Bảo hành
  const settlementExpected = Math.max(
    0,
    effectiveContractValue -
      advance1Expected -
      payment2Expected -
      warrantyRetentionExpected
  );

  const settlementNotes: string[] = [];
  if (isBankGuarantee && validation.mergedWarrantyPercent > 0) {
    settlementNotes.push(`Đã gộp ${validation.mergedWarrantyPercent}% Bảo lãnh bảo hành`);
  }
  if (settlementAddenda.length > 0 && totalAddendaAmount !== 0) {
    const sign = totalAddendaAmount > 0 ? '+' : '-';
    settlementNotes.push(
      `Đã tính ${settlementAddenda.length} Phụ lục HĐ (${sign}${new Intl.NumberFormat('vi-VN').format(Math.abs(totalAddendaAmount))} đ)`
    );
  }

  const resolvedDates = resolveClientPaymentExpectedDates(project, todayStr);

  const isAdv1NotApplicable = validation.advance1Percent <= 0 && !s1.received;
  const isPay2NotApplicable = validation.payment2Percent <= 0 && !s2.received;

  const clientVatRatePercent =
    terms.clientVatRatePercent ?? project.clientVatRatePercent ?? 8;
  const split1 = splitClientReceiptAmount(
    s1.received ? s1.actualAmount : 0,
    advance1Expected,
    clientVatRatePercent
  );
  const split2 = splitClientReceiptAmount(
    s2.received ? s2.actualAmount : 0,
    payment2Expected,
    clientVatRatePercent
  );
  const split3 = splitClientReceiptAmount(
    s3.received ? s3.actualAmount : 0,
    settlementExpected,
    clientVatRatePercent
  );

  const stages: ClientPaymentStageScheduleRow[] = [
    {
      stage: 'ADVANCE_1',
      label: getClientPaymentStageLabel('ADVANCE_1'),
      percent: validation.advance1Percent,
      expectedAmount: advance1Expected,
      expectedDate: isAdv1NotApplicable ? undefined : resolvedDates.ADVANCE_1.date,
      expectedDateSource: isAdv1NotApplicable ? undefined : resolvedDates.ADVANCE_1.source,
      expectedDateSourceLabel: isAdv1NotApplicable
        ? undefined
        : resolvedDates.ADVANCE_1.sourceLabel,
      isExpectedDateAuto: isAdv1NotApplicable
        ? false
        : resolvedDates.ADVANCE_1.isAutoCalculated,
      expectedDateHint: isAdv1NotApplicable ? undefined : resolvedDates.ADVANCE_1.detailHint,
      received: s1.received,
      actualAmount: s1.received ? s1.actualAmount : 0,
      receivedPreVatAmount: s1.received ? split1.preVat : 0,
      receivedVatAmount: s1.received ? split1.vat : 0,
      receivedGrossAmount: s1.received ? split1.gross : 0,
      receiptIncludesVat: s1.received ? split1.includesVat : false,
      receivedDate: s1.receivedDate,
      voucherNumber: s1.voucherNumber,
      confirmedByName: s1.confirmedByName,
      confirmedAt: s1.confirmedAt,
      isNotApplicable: isAdv1NotApplicable,
    },
    {
      stage: 'PAYMENT_2',
      label: getClientPaymentStageLabel('PAYMENT_2'),
      percent: validation.payment2Percent,
      expectedAmount: payment2Expected,
      expectedDate: isPay2NotApplicable ? undefined : resolvedDates.PAYMENT_2.date,
      expectedDateSource: isPay2NotApplicable ? undefined : resolvedDates.PAYMENT_2.source,
      expectedDateSourceLabel: isPay2NotApplicable
        ? undefined
        : resolvedDates.PAYMENT_2.sourceLabel,
      isExpectedDateAuto: isPay2NotApplicable
        ? false
        : resolvedDates.PAYMENT_2.isAutoCalculated,
      expectedDateHint: isPay2NotApplicable ? undefined : resolvedDates.PAYMENT_2.detailHint,
      received: s2.received,
      actualAmount: s2.received ? s2.actualAmount : 0,
      receivedPreVatAmount: s2.received ? split2.preVat : 0,
      receivedVatAmount: s2.received ? split2.vat : 0,
      receivedGrossAmount: s2.received ? split2.gross : 0,
      receiptIncludesVat: s2.received ? split2.includesVat : false,
      receivedDate: s2.receivedDate,
      voucherNumber: s2.voucherNumber,
      confirmedByName: s2.confirmedByName,
      confirmedAt: s2.confirmedAt,
      isNotApplicable: isPay2NotApplicable,
    },
    {
      stage: 'SETTLEMENT',
      label: getClientPaymentStageLabel('SETTLEMENT'),
      percent: Math.max(0, validation.settlementPercent),
      expectedAmount: settlementExpected,
      expectedDate: resolvedDates.SETTLEMENT.date,
      expectedDateSource: resolvedDates.SETTLEMENT.source,
      expectedDateSourceLabel: resolvedDates.SETTLEMENT.sourceLabel,
      isExpectedDateAuto: resolvedDates.SETTLEMENT.isAutoCalculated,
      expectedDateHint: resolvedDates.SETTLEMENT.detailHint,
      received: s3.received,
      actualAmount: s3.received ? s3.actualAmount : 0,
      receivedPreVatAmount: s3.received ? split3.preVat : 0,
      receivedVatAmount: s3.received ? split3.vat : 0,
      receivedGrossAmount: s3.received ? split3.gross : 0,
      receiptIncludesVat: s3.received ? split3.includesVat : false,
      receivedDate: s3.receivedDate,
      voucherNumber: s3.voucherNumber,
      confirmedByName: s3.confirmedByName,
      confirmedAt: s3.confirmedAt,
      note: settlementNotes.length > 0 ? settlementNotes.join(' · ') : undefined,
    },
  ];

  // Warranty row (Row 4)
  const warrantyEval = evaluateProjectWarranty(project, todayStr);
  const recovered = !isBankGuarantee && Boolean(project.warrantyRecovery?.recovered);
  const recoveredAmount = recovered
    ? Math.max(
        0,
        Math.round(project.warrantyRecovery?.recoveredAmount ?? warrantyRetentionExpected)
      )
    : 0;

  let guaranteeStartDate: string | undefined = terms.warrantyGuaranteeStartDate;
  let guaranteeEndDate: string | undefined = terms.warrantyGuaranteeEndDate;

  if (isBankGuarantee) {
    if (!guaranteeStartDate) {
      guaranteeStartDate = project.completedDate || project.endDate || undefined;
    }
    if (!guaranteeEndDate && guaranteeStartDate && warrantyDurationMonths > 0) {
      guaranteeEndDate = addMonthsToDateStr(guaranteeStartDate, warrantyDurationMonths) || undefined;
    }
  }

  let guaranteeDaysRemaining: number | null = null;
  let guaranteeStatus: BankGuaranteeStatus = 'NOT_APPLICABLE';
  let guaranteeAlertMessage = '';

  if (isBankGuarantee) {
    if (!guaranteeEndDate) {
      guaranteeStatus = 'NOT_SET';
    } else {
      guaranteeDaysRemaining = diffDaysUtc(todayStr, guaranteeEndDate);
      if (guaranteeDaysRemaining === null) {
        guaranteeStatus = 'NOT_SET';
      } else if (guaranteeDaysRemaining <= 0) {
        guaranteeStatus = 'EXPIRED';
        guaranteeAlertMessage = `Dự án ${project.name} đã hết thời hạn Bảo lãnh bảo hành (Ngày ${formatIsoDateVn(
          guaranteeEndDate
        )}). Đề nghị Kế toán và Giám đốc thực hiện thủ tục giải tỏa chứng thư bảo lãnh với ngân hàng.`;
      } else if (guaranteeDaysRemaining <= GUARANTEE_EXPIRY_WARNING_DAYS) {
        guaranteeStatus = 'EXPIRING_SOON';
        guaranteeAlertMessage = `Dự án ${project.name} sắp hết thời hạn Bảo lãnh bảo hành (còn ${guaranteeDaysRemaining} ngày — đến ngày ${formatIsoDateVn(
          guaranteeEndDate
        )}). Đề nghị Kế toán và Giám đốc chuẩn bị thủ tục giải tỏa chứng thư bảo lãnh với ngân hàng.`;
      } else {
        guaranteeStatus = 'ACTIVE';
      }
    }
  }

  const shouldShowGuaranteeExpiryAlert =
    isBankGuarantee && (guaranteeStatus === 'EXPIRING_SOON' || guaranteeStatus === 'EXPIRED');
  const shouldDispatchGuaranteeExpiryNotification =
    isBankGuarantee &&
    ((guaranteeStatus === 'EXPIRED' && !tracking.warrantyGuaranteeExpiryAlertSentAt) ||
      (guaranteeStatus === 'EXPIRING_SOON' &&
        !tracking.warrantyGuaranteePreExpiryAlertSentAt &&
        !tracking.warrantyGuaranteeExpiryAlertSentAt));

  // Cashflow reconciliation totals (khấu trừ/bù trừ cũ đã hợp nhất vào effectiveContractValue qua Phụ lục giảm trừ)
  const receivedFromStages = stages.reduce(
    (sum, row) => sum + (row.received ? row.receivedPreVatAmount ?? row.actualAmount : 0),
    0
  );
  const totalReceivedGrossFromClient = stages.reduce(
    (sum, row) => sum + (row.received ? row.receivedGrossAmount ?? row.actualAmount : 0),
    0
  ) + recoveredAmount;
  const totalReceivedFromClient = receivedFromStages + recoveredAmount;
  const totalRemainingFromClient = Math.max(
    0,
    effectiveContractValue - totalReceivedFromClient
  );

  const legacyApprovedPaid = (project.expenses ?? [])
    .filter(isExpenseApproved)
    .reduce((sum, e) => sum + calculateExpenseAfterTax(e), 0);
  const kt02Paid = computeKt02ProjectTotals(project.kt02Entries ?? [], project).totalPaid;
  const actualCashOutflow = Math.round(legacyApprovedPaid + kt02Paid);
  const netCashflowGap = totalReceivedFromClient - actualCashOutflow;

  return {
    originalContractValue,
    actualOriginalContractValue,
    originalContractVariance,
    settlementAddenda,
    totalAddendaAmount,
    discountAmount,
    manualSettlementOverride,
    effectiveContractValue,
    hasActualSettlementOverride,
    settlementVariance,
    settlementAddendumNumber: terms.settlementAddendumNumber,
    settlementDeductions,
    totalSettlementDeductions,
    terms,
    validation,
    warrantyDurationMonths,
    warrantyRetentionPercent,
    isBankGuarantee,
    stages,
    clientVatRatePercent,
    totalReceivedGrossFromClient,
    warrantyRow: {
      percent: isBankGuarantee ? 0 : validation.warrantyRetentionAppliedPercent,
      expectedRetentionAmount: warrantyRetentionExpected,
      expectedRecoveryDate: warrantyEval.endDate || undefined,
      recovered,
      recoveredAmount,
      recoveredDate: project.warrantyRecovery?.recoveredDate,
      confirmedByName: project.warrantyRecovery?.confirmedByName,
      guaranteeStartDate,
      guaranteeEndDate,
      guaranteeDaysRemaining,
      guaranteeStatus,
      shouldShowGuaranteeExpiryAlert,
      shouldDispatchGuaranteeExpiryNotification,
      guaranteeAlertMessage,
    },
    totalReceivedFromClient,
    totalRemainingFromClient,
    actualCashOutflow,
    netCashflowGap,
    revocationHistory: tracking.revocationHistory,
  };
}

// ============================================================
// PERMISSIONS & HANDOVER REMINDER
// ============================================================

export function canConfirmClientPayment(user: Pick<UserAccount, 'role'>): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

export function canRevokeClientPayment(user: Pick<UserAccount, 'role'>): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

/**
 * Tự động khóa chỉnh sửa Phụ lục & Quyết toán khi dự án đã tất toán quyết toán với Chủ đầu tư
 * (Đợt Thanh toán Quyết toán đã nhận tiền HOẶC dự án đã Hoàn thành & có ngày hoàn tất quyết toán).
 * Lưu ý: Giám đốc (SUPER_ADMIN) LUÔN giữ quyền mở khóa / điều chỉnh ngoại lệ.
 */
export function isClientSettlementLocked(
  project: Pick<Project, 'stage' | 'settlementCompletedDate' | 'clientPaymentTracking'>
): boolean {
  if (project.clientPaymentTracking?.stages?.SETTLEMENT?.received) {
    return true;
  }
  if (
    project.stage === 'COMPLETED' &&
    Boolean(project.settlementCompletedDate && project.settlementCompletedDate.trim())
  ) {
    return true;
  }
  return false;
}

/**
 * Quyền Thêm / Sửa / Xóa Phụ lục Hợp đồng & Cập nhật Giá trị Quyết toán CĐT:
 * - Mở cho: Kế toán (ACCOUNTANT), Quản lý dự án (PM), Giám đốc dự án (PROJECT_DIRECTOR), Giám đốc (SUPER_ADMIN) và người tạo dự án.
 * - Tự động khóa khi dự án đã tất toán quyết toán CĐT, riêng Giám đốc (SUPER_ADMIN) luôn có quyền ghi đè.
 */
export function canEditClientPaymentTerms(
  user: Pick<UserAccount, 'id' | 'role'>,
  project: Pick<
    Project,
    'createdById' | 'directorId' | 'leadPmId' | 'stage' | 'settlementCompletedDate' | 'clientPaymentTracking'
  >
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (isClientSettlementLocked(project)) return false;
  if (
    user.role === 'ACCOUNTANT' ||
    user.role === 'PROJECT_DIRECTOR' ||
    user.role === 'PM'
  ) {
    return true;
  }
  if (project.createdById === user.id || project.leadPmId === user.id) return true;
  return false;
}

export function canEditClientSettlementValues(
  user: Pick<UserAccount, 'id' | 'role'>,
  project: Pick<Project, 'stage' | 'settlementCompletedDate' | 'clientPaymentTracking'>
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (isClientSettlementLocked(project)) return false;
  return user.role === 'ACCOUNTANT';
}

export const canEditClientSettlementAndAddenda = canEditClientSettlementValues;

export interface ClientSettlementHandoverReminder {
  progressPercent: number;
  isHandoverComplete: boolean;
  isSettlementReceived: boolean;
  shouldShowReminder: boolean;
  shouldDispatchNotification: boolean;
  message: string;
}

/**
 * Tự động nhắc nhở Kế toán & PM khi dự án đạt 100% bàn giao / nghiệm thu
 * nhưng đợt Thanh toán Quyết toán với Chủ đầu tư vẫn ở trạng thái Chưa nhận.
 */
export function evaluateClientSettlementHandoverReminder(
  project: Pick<
    Project,
    'name' | 'code' | 'stage' | 'handoverAccepted' | 'scheduleTasks' | 'clientPaymentTracking'
  >
): ClientSettlementHandoverReminder {
  const tracking = normalizeClientPaymentTracking(project);
  const isSettlementReceived = Boolean(tracking.stages.SETTLEMENT?.received);

  let progressPercent = 0;
  if (project.handoverAccepted || project.stage === 'COMPLETED') {
    progressPercent = 100;
  } else if (Array.isArray(project.scheduleTasks) && project.scheduleTasks.length > 0) {
    const sum = project.scheduleTasks.reduce(
      (acc, t) => acc + Math.min(100, Math.max(0, Number(t.actualProgress) || 0)),
      0
    );
    progressPercent = Math.round(sum / project.scheduleTasks.length);
  }

  const isHandoverComplete = progressPercent >= 100;
  const shouldShowReminder = isHandoverComplete && !isSettlementReceived;
  const shouldDispatchNotification =
    shouldShowReminder && !tracking.settlementReminderSentAt;

  const message = shouldShowReminder
    ? `Dự án ${project.name} (${project.code}) đã đạt 100% bàn giao / nghiệm thu nhưng đợt Thanh toán Quyết toán CĐT vẫn Chưa nhận. Đề nghị Kế toán và PM rà soát Phụ lục Hợp đồng, chốt Giá trị Quyết toán và đôn đốc Chủ đầu tư thanh toán.`
    : '';

  return {
    progressPercent,
    isHandoverComplete,
    isSettlementReceived,
    shouldShowReminder,
    shouldDispatchNotification,
    message,
  };
}

// ============================================================
// PURE STATE MUTATIONS
// ============================================================

export interface UpdateClientPaymentTermsPayload {
  terms: ClientPaymentTerms;
  warrantyDurationMonths?: number;
  warrantyRetentionPercent?: number;
  settlementDeductions?: ClientSettlementDeduction[];
}

export function applyUpdateClientPaymentTerms(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'role'>,
  payload: UpdateClientPaymentTermsPayload
): { ok: true; project: Project } | { ok: false; error: string } {
  if (!canEditClientPaymentTerms(actor, project)) {
    return {
      ok: false,
      error: isClientSettlementLocked(project)
        ? 'Dự án đã tất toán quyết toán với Chủ đầu tư nên hệ thống tự động khóa chỉnh sửa Phụ lục & Quyết toán (chỉ Giám đốc mới có quyền điều chỉnh ngoại lệ).'
        : 'Bạn không có quyền điều chỉnh điều khoản thanh toán & Phụ lục hợp đồng của dự án này.',
    };
  }

  const nextRetention =
    typeof payload.warrantyRetentionPercent === 'number' &&
    Number.isFinite(payload.warrantyRetentionPercent)
      ? normalizeWarrantyRetentionPercent(payload.warrantyRetentionPercent)
      : normalizeWarrantyRetentionPercent(project.warrantyRetentionPercent);

  const nextDuration =
    typeof payload.warrantyDurationMonths === 'number' &&
    Number.isFinite(payload.warrantyDurationMonths)
      ? normalizeWarrantyDurationMonths(payload.warrantyDurationMonths)
      : normalizeWarrantyDurationMonths(project.warrantyDurationMonths);

  const existingTerms = normalizeClientPaymentTerms(project);
  const canEditSettlement = canEditClientSettlementValues(actor, project);

  const rawActualOriginal = canEditSettlement
    ? payload.terms.actualOriginalContractValue
    : existingTerms.actualOriginalContractValue;
  const cleanedActualOriginal =
    typeof rawActualOriginal === 'number' &&
    Number.isFinite(rawActualOriginal) &&
    rawActualOriginal >= 0
      ? Math.round(rawActualOriginal)
      : undefined;

  const existingTracking = normalizeClientPaymentTracking(project);
  const callerPassedAddenda = canEditSettlement && payload.terms.settlementAddenda !== undefined;
  const callerPassedLegacyDeductions =
    canEditSettlement && payload.settlementDeductions !== undefined;

  const cleanedAddenda = canEditSettlement
    ? sanitizeSettlementAddenda(payload.terms.settlementAddenda)
    : sanitizeSettlementAddenda(existingTerms.settlementAddenda);
  const nextDeductions = callerPassedLegacyDeductions
    ? sanitizeSettlementDeductions(payload.settlementDeductions)
    : callerPassedAddenda
      ? []
      : existingTracking.settlementDeductions ?? [];

  const rawDiscount = canEditSettlement
    ? payload.terms.settlementDiscountAmount
    : existingTerms.settlementDiscountAmount;
  const cleanedDiscount =
    typeof rawDiscount === 'number' && Number.isFinite(rawDiscount) && rawDiscount > 0
      ? Math.round(rawDiscount)
      : undefined;

  const rawManualOverride = canEditSettlement
    ? Boolean(payload.terms.manualSettlementOverride)
    : Boolean(existingTerms.manualSettlementOverride);
  const rawActualSettlement = canEditSettlement
    ? payload.terms.actualSettlementValue
    : existingTerms.actualSettlementValue;

  const originalContractVal = getOriginalContractValue(project);
  const computedBreakdown = computeClientSettlementBreakdown(
    originalContractVal,
    {
      actualOriginalContractValue: cleanedActualOriginal,
      settlementAddenda: cleanedAddenda,
      settlementDiscountAmount: cleanedDiscount,
      manualSettlementOverride: rawManualOverride,
      actualSettlementValue: rawActualSettlement,
    },
    nextDeductions
  );
  const persistedActualOriginal =
    cleanedActualOriginal !== undefined
      ? cleanedActualOriginal
      : computedBreakdown.actualOriginalContractValue !== originalContractVal
        ? computedBreakdown.actualOriginalContractValue
        : undefined;
  const unifiedAddenda = computedBreakdown.settlementAddenda;
  const cleanedActualSettlement = computedBreakdown.hasSettlementAdjustment
    ? computedBreakdown.finalSettlementValue
    : undefined;

  const rawVat = payload.terms.clientVatRatePercent;
  const cleanedClientVatRate =
    typeof rawVat === 'number' && Number.isFinite(rawVat) && rawVat >= 0
      ? Math.round(Math.min(50, rawVat) * 10) / 10
      : project.clientPaymentTerms?.clientVatRatePercent ?? project.clientVatRatePercent;

  const cleanedTerms: ClientPaymentTerms = {
    advance1Percent: clampPercent(payload.terms.advance1Percent),
    payment2Percent: clampPercent(payload.terms.payment2Percent),
    warrantyMode:
      payload.terms.warrantyMode === 'BANK_GUARANTEE' ? 'BANK_GUARANTEE' : 'CASH_RETENTION',
    warrantyGuaranteeStartDate:
      payload.terms.warrantyMode === 'BANK_GUARANTEE'
        ? payload.terms.warrantyGuaranteeStartDate?.trim() || undefined
        : undefined,
    warrantyGuaranteeEndDate:
      payload.terms.warrantyMode === 'BANK_GUARANTEE'
        ? payload.terms.warrantyGuaranteeEndDate?.trim() || undefined
        : undefined,
    expectedAdvance1Date: payload.terms.expectedAdvance1Date?.trim() || undefined,
    expectedPayment2Date: payload.terms.expectedPayment2Date?.trim() || undefined,
    expectedSettlementDate: payload.terms.expectedSettlementDate?.trim() || undefined,
    contractPaymentScheduleDates:
      payload.terms.contractPaymentScheduleDates !== undefined
        ? payload.terms.contractPaymentScheduleDates
        : existingTerms.contractPaymentScheduleDates,
    manualExpectedDateOverrides:
      payload.terms.manualExpectedDateOverrides !== undefined
        ? payload.terms.manualExpectedDateOverrides
        : existingTerms.manualExpectedDateOverrides,
    actualOriginalContractValue: persistedActualOriginal,
    settlementAddenda: unifiedAddenda.length > 0 ? unifiedAddenda : undefined,
    settlementDiscountAmount: cleanedDiscount,
    manualSettlementOverride: computedBreakdown.manualSettlementOverride ? true : undefined,
    actualSettlementValue: cleanedActualSettlement,
    settlementAddendumNumber: canEditSettlement
      ? payload.terms.settlementAddendumNumber?.trim() || undefined
      : existingTerms.settlementAddendumNumber,
    clientVatRatePercent: cleanedClientVatRate,
  };

  const validation = validateClientPaymentTerms(cleanedTerms, nextRetention);
  if (!validation.isValid) {
    return { ok: false, error: validation.error || 'Tỷ lệ thanh toán hợp đồng không hợp lệ.' };
  }

  const guaranteeDateChanged =
    project.clientPaymentTerms?.warrantyMode !== cleanedTerms.warrantyMode ||
    project.clientPaymentTerms?.warrantyGuaranteeEndDate !== cleanedTerms.warrantyGuaranteeEndDate;

  const updatedTracking: ClientPaymentTracking = {
    ...existingTracking,
    // Toàn bộ khấu trừ / bù trừ cũ đã được ánh xạ an toàn thành Phụ lục giảm trừ âm trong settlementAddenda
    settlementDeductions: [],
    warrantyGuaranteePreExpiryAlertSentAt: guaranteeDateChanged
      ? undefined
      : existingTracking.warrantyGuaranteePreExpiryAlertSentAt,
    warrantyGuaranteeExpiryAlertSentAt: guaranteeDateChanged
      ? undefined
      : existingTracking.warrantyGuaranteeExpiryAlertSentAt,
  };

  return {
    ok: true,
    project: {
      ...project,
      warrantyDurationMonths: nextDuration,
      warrantyRetentionPercent: nextRetention,
      clientVatRatePercent: cleanedClientVatRate ?? project.clientVatRatePercent,
      clientPaymentTerms: cleanedTerms,
      clientPaymentTracking: updatedTracking,
    },
  };
}

export interface ConfirmClientPaymentStagePayload {
  stage: ClientPaymentStageKey;
  actualAmount: number;
  receivedDate: string;
  voucherNumber?: string;
}

export function applyConfirmClientPaymentStage(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: ConfirmClientPaymentStagePayload,
  nowIso: string = new Date().toISOString()
): { ok: true; project: Project } | { ok: false; error: string } {
  if (!canConfirmClientPayment(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền xác nhận tiền về từ Chủ đầu tư.',
    };
  }

  const amount = Math.round(Number(payload.actualAmount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Số tiền thực nhận phải lớn hơn 0 VNĐ.' };
  }

  const receivedDate = payload.receivedDate?.trim().slice(0, 10) || '';
  if (parseIsoDateUtc(receivedDate) === null) {
    return { ok: false, error: 'Vui lòng chọn ngày tiền về tài khoản hợp lệ.' };
  }

  const tracking = normalizeClientPaymentTracking(project);
  const updatedStage: ClientPaymentStageRecord = {
    stage: payload.stage,
    received: true,
    actualAmount: amount,
    receivedDate,
    voucherNumber: payload.voucherNumber?.trim() || undefined,
    confirmedById: actor.id,
    confirmedByName: actor.name,
    confirmedAt: nowIso,
  };

  return {
    ok: true,
    project: {
      ...project,
      clientPaymentTracking: {
        ...tracking,
        stages: {
          ...tracking.stages,
          [payload.stage]: updatedStage,
        },
      },
    },
  };
}

export interface RevokeClientPaymentStagePayload {
  stage: ClientPaymentStageKey;
  reason: string;
}

export function applyRevokeClientPaymentStage(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: RevokeClientPaymentStagePayload,
  nowIso: string = new Date().toISOString()
): { ok: true; project: Project; log: ClientPaymentRevocationLog } | { ok: false; error: string } {
  if (!canRevokeClientPayment(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền thu hồi xác nhận thanh toán CĐT.',
    };
  }

  const reason = payload.reason?.trim() || '';
  if (!reason) {
    return { ok: false, error: 'Vui lòng nhập lý do thu hồi xác nhận thanh toán.' };
  }

  const tracking = normalizeClientPaymentTracking(project);
  const currentStage = tracking.stages[payload.stage];
  if (!currentStage || !currentStage.received) {
    return { ok: false, error: 'Đợt thanh toán này chưa được xác nhận nên không thể thu hồi.' };
  }

  const log: ClientPaymentRevocationLog = {
    id: `cpr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    stage: payload.stage,
    stageLabel: getClientPaymentStageLabel(payload.stage),
    previousAmount: currentStage.actualAmount,
    previousReceivedDate: currentStage.receivedDate,
    previousVoucherNumber: currentStage.voucherNumber,
    reason,
    revokedById: actor.id,
    revokedByName: actor.name,
    revokedByRole: actor.role,
    revokedAt: nowIso,
  };

  const resetStage: ClientPaymentStageRecord = {
    stage: payload.stage,
    received: false,
    actualAmount: 0,
  };

  return {
    ok: true,
    log,
    project: {
      ...project,
      clientPaymentTracking: {
        ...tracking,
        stages: {
          ...tracking.stages,
          [payload.stage]: resetStage,
        },
        revocationHistory: [log, ...tracking.revocationHistory],
      },
    },
  };
}

// ============================================================
// CLIENT OWNER SINGLE HORIZONTAL DYNAMIC PAYMENT TIMELINE BAR
// ============================================================

export type ClientPaymentTimelineSegmentKey = ClientPaymentStageKey | 'WARRANTY';
export type ClientPaymentTimelineSegmentStatus = 'PAID' | 'UPCOMING' | 'OVERDUE';

export interface ClientPaymentTimelineSegment {
  key: ClientPaymentTimelineSegmentKey;
  label: string;
  shortLabel: string;
  percent: number;
  expectedAmount: number;
  expectedDate?: string;
  received: boolean;
  actualAmount: number;
  receivedDate?: string;
  status: ClientPaymentTimelineSegmentStatus;
  daysOverdue: number;
  /** Hex color at current severity (#10B981 paid, #E2E8F0 upcoming, progressive green->yellow->orange->#EF4444 overdue) */
  colorHex: string;
  /** CSS background (solid hex for paid/upcoming, progressive linear-gradient for overdue milestones) */
  fillBackground: string;
  statusLabel: string;
  overdueLabel?: string;
  isNotApplicable?: boolean;
}

export interface ClientPaymentTimelineBarEvaluation {
  effectiveContractValue: number;
  totalReceivedFromClient: number;
  totalRemainingFromClient: number;
  isBankGuarantee: boolean;
  warrantyRetentionPercent: number;
  hasAnyOverdue: boolean;
  maxDaysOverdue: number;
  segments: ClientPaymentTimelineSegment[];
}

function interpolateRgbHex(from: [number, number, number], to: [number, number, number], t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(from[0] + (to[0] - from[0]) * clamped);
  const g = Math.round(from[1] + (to[1] - from[1]) * clamped);
  const b = Math.round(from[2] + (to[2] - from[2]) * clamped);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

export function computeOverdueProgressionStyle(daysOverdue: number): {
  colorHex: string;
  fillBackground: string;
} {
  const safeDays = Math.max(0, Math.round(daysOverdue));
  const GREEN: [number, number, number] = [16, 185, 129]; // #10B981
  const YELLOW: [number, number, number] = [234, 179, 8]; // #EAB308
  const ORANGE: [number, number, number] = [249, 115, 22]; // #F97316
  const RED: [number, number, number] = [239, 68, 68]; // #EF4444

  if (safeDays === 0) {
    const c = interpolateRgbHex(GREEN, YELLOW, 0.5);
    return {
      colorHex: c,
      fillBackground: `linear-gradient(90deg, #10B981 0%, ${c} 100%)`,
    };
  }
  if (safeDays <= 7) {
    const t = safeDays / 7;
    const endHex = interpolateRgbHex(GREEN, YELLOW, 0.45 + 0.55 * t);
    return {
      colorHex: endHex,
      fillBackground: `linear-gradient(90deg, #10B981 0%, ${endHex} 100%)`,
    };
  }
  if (safeDays <= 18) {
    const t = (safeDays - 7) / 11;
    const endHex = interpolateRgbHex(YELLOW, ORANGE, t);
    return {
      colorHex: endHex,
      fillBackground: `linear-gradient(90deg, #10B981 0%, #EAB308 45%, ${endHex} 100%)`,
    };
  }
  const t = Math.min(1, (safeDays - 18) / 12);
  const endHex = interpolateRgbHex(ORANGE, RED, t);
  return {
    colorHex: endHex,
    fillBackground: `linear-gradient(90deg, #10B981 0%, #EAB308 28%, #F97316 62%, ${endHex} 100%)`,
  };
}

export function evaluateClientPaymentTimelineBar(
  project: Project,
  todayStr: string = new Date().toISOString().slice(0, 10)
): ClientPaymentTimelineBarEvaluation {
  const schedule = calculateClientPaymentSchedule(project, todayStr);

  const buildSegment = (params: {
    key: ClientPaymentTimelineSegmentKey;
    label: string;
    shortLabel: string;
    percent: number;
    expectedAmount: number;
    expectedDate?: string;
    received: boolean;
    actualAmount: number;
    receivedDate?: string;
  }): ClientPaymentTimelineSegment => {
    if (params.percent <= 0 && !params.received) {
      return {
        ...params,
        expectedDate: undefined,
        status: 'UPCOMING',
        daysOverdue: 0,
        colorHex: '#E2E8F0',
        fillBackground: '#E2E8F0',
        statusLabel: 'N/A',
        isNotApplicable: true,
      };
    }

    if (params.received) {
      return {
        ...params,
        status: 'PAID',
        daysOverdue: 0,
        colorHex: '#10B981',
        fillBackground: '#10B981',
        statusLabel: 'Đã thanh toán',
      };
    }

    const diff = params.expectedDate ? diffDaysUtc(params.expectedDate, todayStr) : null;
    if (diff !== null && diff >= 0) {
      const style = computeOverdueProgressionStyle(diff);
      return {
        ...params,
        status: 'OVERDUE',
        daysOverdue: diff,
        colorHex: style.colorHex,
        fillBackground: style.fillBackground,
        statusLabel: diff === 0 ? 'Đến hạn hôm nay' : `Trễ ${diff} ngày`,
        overdueLabel:
          diff === 0
            ? 'Đến hạn thanh toán hôm nay'
            : `Trễ ${diff} ngày so với lịch dự kiến`,
      };
    }

    return {
      ...params,
      status: 'UPCOMING',
      daysOverdue: 0,
      colorHex: '#E2E8F0',
      fillBackground: '#E2E8F0',
      statusLabel: params.expectedDate ? 'Chưa tới hạn' : 'Chưa đặt lịch dự kiến',
    };
  };

  const stageShortLabels: Record<ClientPaymentStageKey, string> = {
    ADVANCE_1: 'Tạm ứng lần 1',
    PAYMENT_2: 'Thanh toán lần 2',
    SETTLEMENT: 'Quyết toán',
  };

  const segments: ClientPaymentTimelineSegment[] = schedule.stages.map((row) =>
    buildSegment({
      key: row.stage,
      label: row.label,
      shortLabel: stageShortLabels[row.stage],
      percent: row.percent,
      expectedAmount: row.expectedAmount,
      expectedDate: row.expectedDate,
      received: row.received,
      actualAmount: row.actualAmount,
      receivedDate: row.receivedDate,
    })
  );

  if (!schedule.isBankGuarantee && schedule.warrantyRow.percent > 0) {
    segments.push(
      buildSegment({
        key: 'WARRANTY',
        label: `Bảo hành (${schedule.warrantyRow.percent}%)`,
        shortLabel: 'Bảo hành',
        percent: schedule.warrantyRow.percent,
        expectedAmount: schedule.warrantyRow.expectedRetentionAmount,
        expectedDate: schedule.warrantyRow.expectedRecoveryDate,
        received: schedule.warrantyRow.recovered,
        actualAmount: schedule.warrantyRow.recoveredAmount,
        receivedDate: schedule.warrantyRow.recoveredDate,
      })
    );
  }

  const overdueSegments = segments.filter((s) => s.status === 'OVERDUE');
  const maxDaysOverdue = overdueSegments.reduce(
    (max, s) => Math.max(max, s.daysOverdue),
    0
  );

  return {
    effectiveContractValue: schedule.effectiveContractValue,
    totalReceivedFromClient: schedule.totalReceivedFromClient,
    totalRemainingFromClient: schedule.totalRemainingFromClient,
    isBankGuarantee: schedule.isBankGuarantee,
    warrantyRetentionPercent: schedule.warrantyRetentionPercent,
    hasAnyOverdue: overdueSegments.length > 0,
    maxDaysOverdue,
    segments,
  };
}

