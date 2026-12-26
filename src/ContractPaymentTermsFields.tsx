import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ClientPaymentStageKey,
  ClientPaymentTerms,
  ClientSettlementAddendum,
  ClientSettlementDeduction,
  WarrantyGuaranteeMode,
} from '../types/nikkoh';
import { computeClientSettlementBreakdown } from '../utils/calculations';
import {
  ResolvedPaymentStageDate,
  roundPaymentPercent,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { addMonthsToDateStr } from '../utils/warranty';
import { formatVND } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';

interface ContractPaymentTermsFieldsProps {
  idPrefix: string;
  /** (1) Giá trị Hợp đồng gốc đã ký (Đã gồm VAT) — căn cứ duy nhất tính Tạm ứng lần 1 & Thanh toán lần 2 */
  contractValue: number;
  terms: ClientPaymentTerms;
  warrantyDurationMonths: number;
  warrantyRetentionPercent: number;
  referenceHandoverDate?: string;
  /** Hiển thị Bảng Đối chiếu Giá trị Quyết toán CĐT cuối cùng (4 thành phần) */
  showSettlementReconciliation?: boolean;
  /** Chỉ Kế toán (ACCOUNTANT) / Giám đốc (SUPER_ADMIN) được chỉnh sửa Giá trị Quyết toán & Phát sinh */
  canEditSettlement?: boolean;
  /** Danh sách các khoản khấu trừ / bù trừ hợp đồng khi quyết toán */
  settlementDeductions?: ClientSettlementDeduction[];
  onChangeSettlementDeductions?: (next: ClientSettlementDeduction[]) => void;
  /** Số tiền thực nhận của các đợt trước (Tạm ứng 1 + TT 2 nếu đã thu) để hiển thị chính xác đợt Quyết toán */
  priorCollectedStages?: {
    advance1Received: boolean;
    advance1Actual: number;
    payment2Received: boolean;
    payment2Actual: number;
  };
  /** Mốc ngày dự kiến đã phân giải tự động theo 3 tầng ưu tiên (HĐ -> Tiến độ/70% PO/Hoàn thành+15 -> Nhập tay) */
  resolvedExpectedDates?: Record<ClientPaymentStageKey, ResolvedPaymentStageDate>;
  onChangeTerms: (next: ClientPaymentTerms) => void;
  onChangeWarrantyDurationMonths: (months: number) => void;
  onChangeWarrantyRetentionPercent: (percent: number) => void;
}

function formatSignedVndInput(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const sign = value > 0 ? '+' : '-';
  const abs = Math.round(Math.abs(value));
  return `${sign}${new Intl.NumberFormat('vi-VN').format(abs)}`;
}

function parseSignedVndInput(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '+') return 0;
  const isNegative = trimmed.startsWith('-');
  const digitsOnly = trimmed.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -parsed : parsed;
}

export const ContractPaymentTermsFields: React.FC<ContractPaymentTermsFieldsProps> = ({
  idPrefix,
  contractValue,
  terms,
  warrantyDurationMonths,
  warrantyRetentionPercent,
  referenceHandoverDate,
  showSettlementReconciliation = false,
  canEditSettlement = true,
  settlementDeductions = [],
  onChangeSettlementDeductions,
  resolvedExpectedDates,
  onChangeTerms,
  onChangeWarrantyDurationMonths,
  onChangeWarrantyRetentionPercent,
}) => {
  const getStageSourceBadgeClass = (source?: ResolvedPaymentStageDate['source']): string => {
    if (source === 'CONTRACT_DATE' || source === 'CONTRACT_OFFSET') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    }
    if (source === 'MANUAL') {
      return 'bg-slate-100 text-slate-600 border-slate-200';
    }
    return 'bg-sky-50 text-sky-700 border-sky-200';
  };

  const handleStageExpectedDateChange = (
    stage: ClientPaymentStageKey,
    fieldKey: 'expectedAdvance1Date' | 'expectedPayment2Date' | 'expectedSettlementDate',
    rawValue: string
  ) => {
    const trimmed = rawValue.trim();
    const nextOverrides = { ...(terms.manualExpectedDateOverrides ?? {}) };
    if (trimmed) {
      nextOverrides[stage] = true;
    } else {
      delete nextOverrides[stage];
    }
    onChangeTerms({
      ...terms,
      [fieldKey]: trimmed || undefined,
      manualExpectedDateOverrides:
        Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
    });
  };

  const handleResetStageDateToAuto = (
    stage: ClientPaymentStageKey,
    fieldKey: 'expectedAdvance1Date' | 'expectedPayment2Date' | 'expectedSettlementDate'
  ) => {
    const nextOverrides = { ...(terms.manualExpectedDateOverrides ?? {}) };
    delete nextOverrides[stage];
    onChangeTerms({
      ...terms,
      [fieldKey]: undefined,
      manualExpectedDateOverrides:
        Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
    });
  };

  const renderExpectedDateMeta = (
    stage: ClientPaymentStageKey,
    fieldKey: 'expectedAdvance1Date' | 'expectedPayment2Date' | 'expectedSettlementDate',
    explicitDate?: string
  ) => {
    const resolved = resolvedExpectedDates?.[stage];
    const isManual =
      Boolean(terms.manualExpectedDateOverrides?.[stage] && explicitDate) ||
      Boolean(explicitDate && resolved?.source === 'MANUAL');
    const displayValue = isManual
      ? explicitDate ?? ''
      : resolved?.date ?? explicitDate ?? '';
    return { resolved, isManual, displayValue, fieldKey };
  };

  const adv1DateMeta = renderExpectedDateMeta(
    'ADVANCE_1',
    'expectedAdvance1Date',
    terms.expectedAdvance1Date
  );
  const pay2DateMeta = renderExpectedDateMeta(
    'PAYMENT_2',
    'expectedPayment2Date',
    terms.expectedPayment2Date
  );
  const settleDateMeta = renderExpectedDateMeta(
    'SETTLEMENT',
    'expectedSettlementDate',
    terms.expectedSettlementDate
  );

  const originalContractValue = Math.max(0, Math.round(Number(contractValue) || 0));
  const breakdown = computeClientSettlementBreakdown(originalContractValue, terms);
  const effectiveContractValue = breakdown.finalSettlementValue;
  const rawAddendaList: ClientSettlementAddendum[] = terms.settlementAddenda ?? [];

  // Draft text map for signed addendum amount inputs (supports typing "-" or "+" smoothly)
  const [addendumAmountDrafts, setAddendumAmountDrafts] = useState<Record<string, string>>({});
  const [showDeductionsBox, setShowDeductionsBox] = useState<boolean>(
    () => settlementDeductions.length > 0
  );

  useEffect(() => {
    if (settlementDeductions.length > 0) {
      setShowDeductionsBox(true);
    }
  }, [settlementDeductions.length]);

  const totalDeductions = settlementDeductions.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.amount || 0)),
    0
  );

  const validation = validateClientPaymentTerms(terms, warrantyRetentionPercent);
  const isBankGuarantee = terms.warrantyMode === 'BANK_GUARANTEE';

  // Tạm ứng lần 1 & Thanh toán lần 2 BẮT BUỘC nhân % theo (1) Giá trị Hợp đồng gốc đã ký
  const advance1Amount = Math.round(
    (originalContractValue * Math.max(0, validation.advance1Percent)) / 100
  );
  const payment2Amount = Math.round(
    (originalContractValue * Math.max(0, validation.payment2Percent)) / 100
  );
  const warrantyRetentionAmount = isBankGuarantee
    ? 0
    : Math.round((effectiveContractValue * validation.warrantyRetentionAppliedPercent) / 100);

  // Thanh toán Quyết toán (Dự kiến) = (4) Tổng Quyết toán cuối cùng - Dự kiến Lần 1 - Dự kiến Lần 2 - Giữ lại Bảo hành - Tổng Khấu trừ/Bù trừ
  // Tuyệt đối không lấy cột Thực nhận làm giảm trừ làm lệch Giá trị dự kiến.
  const settlementAmount = Math.max(
    0,
    effectiveContractValue -
      advance1Amount -
      payment2Amount -
      warrantyRetentionAmount -
      totalDeductions
  );

  const emitSettlementUpdate = (
    nextActualOriginal: number | undefined,
    nextAddenda: ClientSettlementAddendum[],
    nextDiscount: number = breakdown.discountAmount,
    manualGrandTotal?: { enabled: boolean; value?: number }
  ) => {
    const cleanDiscount = Math.max(0, Math.round(Number(nextDiscount) || 0));
    const useManualOverride =
      manualGrandTotal !== undefined
        ? manualGrandTotal.enabled
        : Boolean(terms.manualSettlementOverride);
    const manualVal =
      manualGrandTotal !== undefined
        ? manualGrandTotal.value
        : terms.actualSettlementValue;

    const nextBreakdown = computeClientSettlementBreakdown(originalContractValue, {
      actualOriginalContractValue: nextActualOriginal,
      settlementAddenda: nextAddenda,
      settlementDiscountAmount: cleanDiscount > 0 ? cleanDiscount : undefined,
      manualSettlementOverride: useManualOverride || undefined,
      actualSettlementValue: useManualOverride ? manualVal : undefined,
    });
    onChangeTerms({
      ...terms,
      actualOriginalContractValue: nextActualOriginal,
      settlementAddenda: nextAddenda,
      settlementDiscountAmount: cleanDiscount > 0 ? cleanDiscount : undefined,
      manualSettlementOverride: useManualOverride || undefined,
      actualSettlementValue:
        useManualOverride || nextBreakdown.hasSettlementAdjustment
          ? nextBreakdown.finalSettlementValue
          : undefined,
    });
  };

  const handleActualOriginalChange = (val: number) => {
    if (!canEditSettlement) return;
    const cleaned = Math.max(0, Math.round(Number(val) || 0));
    const nextActualOriginal =
      cleaned === originalContractValue &&
      rawAddendaList.length === 0 &&
      breakdown.discountAmount === 0 &&
      !terms.manualSettlementOverride
        ? undefined
        : cleaned;
    emitSettlementUpdate(nextActualOriginal, rawAddendaList, breakdown.discountAmount, {
      enabled: false,
    });
  };

  const handleDiscountChange = (val: number) => {
    if (!canEditSettlement) return;
    const cleaned = Math.max(0, Math.round(Number(val) || 0));
    emitSettlementUpdate(terms.actualOriginalContractValue, rawAddendaList, cleaned, {
      enabled: false,
    });
  };

  const handleManualFinalSettlementChange = (val: number) => {
    if (!canEditSettlement) return;
    const cleaned = Math.max(0, Math.round(Number(val) || 0));
    emitSettlementUpdate(terms.actualOriginalContractValue, rawAddendaList, breakdown.discountAmount, {
      enabled: true,
      value: cleaned,
    });
  };

  const handleClearManualFinalOverride = () => {
    if (!canEditSettlement) return;
    emitSettlementUpdate(terms.actualOriginalContractValue, rawAddendaList, breakdown.discountAmount, {
      enabled: false,
    });
  };

  const handleAddAddendumRow = () => {
    if (!canEditSettlement) return;
    const newRow: ClientSettlementAddendum = {
      id: `csa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      addendumNumber: '',
      amount: 0,
    };
    const nextAddenda = [...rawAddendaList, newRow];
    emitSettlementUpdate(terms.actualOriginalContractValue, nextAddenda, breakdown.discountAmount, {
      enabled: false,
    });
  };

  const handleUpdateAddendumRow = (
    id: string,
    patch: Partial<ClientSettlementAddendum>
  ) => {
    if (!canEditSettlement) return;
    const nextAddenda = rawAddendaList.map((row) =>
      row.id === id ? { ...row, ...patch } : row
    );
    emitSettlementUpdate(terms.actualOriginalContractValue, nextAddenda, breakdown.discountAmount, {
      enabled: false,
    });
  };

  const handleRemoveAddendumRow = (id: string) => {
    if (!canEditSettlement) return;
    setAddendumAmountDrafts((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    const nextAddenda = rawAddendaList.filter((row) => row.id !== id);
    const nextActualOriginal =
      nextAddenda.length === 0 &&
      terms.actualOriginalContractValue === originalContractValue &&
      breakdown.discountAmount === 0
        ? undefined
        : terms.actualOriginalContractValue;
    emitSettlementUpdate(nextActualOriginal, nextAddenda, breakdown.discountAmount, {
      enabled: false,
    });
  };

  const handleResetSettlement = () => {
    if (!canEditSettlement) return;
    setAddendumAmountDrafts({});
    onChangeTerms({
      ...terms,
      actualOriginalContractValue: undefined,
      settlementAddenda: [],
      settlementDiscountAmount: undefined,
      manualSettlementOverride: undefined,
      actualSettlementValue: undefined,
      settlementAddendumNumber: undefined,
    });
  };

  const handleModeChange = (mode: WarrantyGuaranteeMode) => {
    if (mode === 'BANK_GUARANTEE') {
      const start = terms.warrantyGuaranteeStartDate || referenceHandoverDate || '';
      const end =
        terms.warrantyGuaranteeEndDate ||
        (start && warrantyDurationMonths > 0
          ? addMonthsToDateStr(start, warrantyDurationMonths)
          : '');
      onChangeTerms({
        ...terms,
        warrantyMode: 'BANK_GUARANTEE',
        warrantyGuaranteeStartDate: start || undefined,
        warrantyGuaranteeEndDate: end || undefined,
      });
    } else {
      onChangeTerms({
        ...terms,
        warrantyMode: 'CASH_RETENTION',
      });
    }
  };

  const handleAutoCalcGuaranteeDates = () => {
    const start =
      terms.warrantyGuaranteeStartDate ||
      referenceHandoverDate ||
      new Date().toISOString().slice(0, 10);
    const months = Math.max(1, Math.round(warrantyDurationMonths || 12));
    const end = addMonthsToDateStr(start, months);
    onChangeTerms({
      ...terms,
      warrantyMode: 'BANK_GUARANTEE',
      warrantyGuaranteeStartDate: start,
      warrantyGuaranteeEndDate: end,
    });
  };

  const handleAddDeductionRow = () => {
    if (!onChangeSettlementDeductions) return;
    setShowDeductionsBox(true);
    onChangeSettlementDeductions([
      ...settlementDeductions,
      {
        id: `csd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: '',
        amount: 0,
      },
    ]);
  };

  const handleUpdateDeductionRow = (
    id: string,
    patch: Partial<ClientSettlementDeduction>
  ) => {
    if (!onChangeSettlementDeductions) return;
    onChangeSettlementDeductions(
      settlementDeductions.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveDeductionRow = (id: string) => {
    if (!onChangeSettlementDeductions) return;
    const next = settlementDeductions.filter((item) => item.id !== id);
    onChangeSettlementDeductions(next);
    if (next.length === 0) {
      setShowDeductionsBox(false);
    }
  };

  return (
    <div
      data-testid={`${idPrefix}-payment-terms-section`}
      className="rounded-xl border border-slate-200 bg-slate-50/75 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Điều khoản Tạm ứng, Thanh toán Hợp đồng &amp; Bảo hành
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Lần 1 &amp; Lần 2 tính theo (1) Giá trị HĐ gốc · Thanh toán Quyết toán tự động tính phần còn lại thực tế từ (4) Tổng Giá trị Quyết toán CĐT
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Thuế suất VAT Hợp đồng CĐT (8% mặc định / 10%) */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
            <span className="text-[11px] font-semibold text-slate-600">VAT HĐ CĐT:</span>
            {[8, 10].map((rate) => {
              const currentVat = terms.clientVatRatePercent ?? 8;
              const active = currentVat === rate;
              return (
                <button
                  key={rate}
                  type="button"
                  data-testid={`${idPrefix}-client-vat-${rate}`}
                  onClick={() =>
                    onChangeTerms({
                      ...terms,
                      clientVatRatePercent: rate,
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {rate}%
                </button>
              );
            })}
          </div>

          <div
            data-testid={`${idPrefix}-payment-terms-validation`}
            className={`inline-flex items-center gap-1.5 text-xs font-semibold font-mono-tabular px-2.5 py-1 rounded-lg border ${
              validation.isValid
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {validation.isValid ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            )}
            <span>
              Tổng tỷ lệ: {validation.totalPercent}%
              {validation.isValid
                ? ' (Hợp lệ)'
                : validation.settlementPercent < 0 || validation.totalPercent > 100
                ? ' (Vượt 100%)'
                : validation.totalPercent !== 100
                ? ' (Chưa đủ 100%)'
                : ' (Kiểm tra ngày bảo lãnh)'}
            </span>
          </div>
        </div>
      </div>

      {/* Bảng Đối chiếu Giá trị Quyết toán CĐT Cuối Cùng (4 Thành Phần — Đã gồm VAT) */}
      {showSettlementReconciliation && (
        <div
          data-testid={`${idPrefix}-settlement-reconciliation-card`}
          className="rounded-xl border border-indigo-200/80 bg-white p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-indigo-700 shrink-0" />
              <p className="text-xs font-bold text-slate-900">
                Bảng Đối chiếu Giá trị Quyết toán CĐT cuối cùng (Đã gồm VAT)
              </p>
            </div>
            {!canEditSettlement ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold">
                <Lock className="w-3 h-3" />
                <span>Chỉ Kế toán / Giám đốc được nhập Quyết toán &amp; Phát sinh</span>
              </span>
            ) : (
              (breakdown.hasSettlementAdjustment ||
                rawAddendaList.length > 0 ||
                breakdown.discountAmount > 0 ||
                breakdown.manualSettlementOverride) && (
                <button
                  type="button"
                  onClick={handleResetSettlement}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Đặt lại theo HĐ gốc</span>
                </button>
              )
            )}
          </div>

          {/* Row A: (1) HĐ gốc | (2) Nghiệm thu HĐ gốc | Giảm giá | (4) Tổng Quyết toán cuối cùng */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* (1) Giá trị Hợp đồng gốc đã ký */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 flex flex-col justify-between">
              <div>
                <span className="text-[11px] font-bold text-slate-700">
                  (1) HĐ gốc đã ký
                </span>
                <p
                  data-testid={`${idPrefix}-original-contract-value`}
                  className="text-base font-extrabold font-mono-tabular text-slate-900 mt-1"
                >
                  {formatVND(originalContractValue)}
                </p>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Căn cứ tính Tạm ứng 1 &amp; TT 2
              </p>
            </div>

            {/* (2) Giá trị Nghiệm thu thực tế theo khối lượng HĐ gốc */}
            <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col justify-between">
              <div>
                <label
                  htmlFor={`${idPrefix}-actual-original-contract-value`}
                  className="block text-[11px] font-bold text-slate-800 mb-1"
                >
                  (2) Nghiệm thu HĐ gốc (VNĐ)
                </label>
                {canEditSettlement ? (
                  <CurrencyInput
                    id={`${idPrefix}-actual-original-contract-value`}
                    data-testid={`${idPrefix}-actual-original-contract-value`}
                    value={breakdown.actualOriginalContractValue}
                    onChangeValue={handleActualOriginalChange}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                ) : (
                  <p className="text-sm font-extrabold font-mono-tabular text-slate-900 mt-1">
                    {formatVND(breakdown.actualOriginalContractValue)}
                  </p>
                )}
              </div>
              <p
                data-testid={`${idPrefix}-original-variance`}
                className="text-[11px] font-mono-tabular mt-1.5"
              >
                {breakdown.originalContractVariance > 0 ? (
                  <span className="text-emerald-700 font-semibold">
                    +{formatVND(breakdown.originalContractVariance)} vs HĐ gốc
                  </span>
                ) : breakdown.originalContractVariance < 0 ? (
                  <span className="text-rose-700 font-semibold">
                    -{formatVND(Math.abs(breakdown.originalContractVariance))} vs HĐ gốc
                  </span>
                ) : (
                  <span className="text-slate-500">Bằng HĐ gốc</span>
                )}
              </p>
            </div>

            {/* Giảm giá / Chiết khấu quyết toán */}
            <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col justify-between">
              <div>
                <label
                  htmlFor={`${idPrefix}-settlement-discount-amount`}
                  className="block text-[11px] font-bold text-slate-800 mb-1"
                >
                  Giảm giá / Chiết khấu QT (VNĐ)
                </label>
                {canEditSettlement ? (
                  <CurrencyInput
                    id={`${idPrefix}-settlement-discount-amount`}
                    data-testid={`${idPrefix}-settlement-discount-amount`}
                    value={breakdown.discountAmount}
                    onChangeValue={handleDiscountChange}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-bold text-rose-700 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                ) : (
                  <p className="text-sm font-extrabold font-mono-tabular text-rose-700 mt-1">
                    {breakdown.discountAmount > 0 ? `-${formatVND(breakdown.discountAmount)}` : '0 ₫'}
                  </p>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Trừ vào tổng quyết toán (Discount)
              </p>
            </div>

            {/* (4) Tổng Giá trị Quyết toán CĐT cuối cùng (Cho phép nhập tay trực tiếp) */}
            <div className="rounded-lg border border-indigo-300 bg-indigo-50/55 p-3 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor={`${idPrefix}-actual-settlement-value-input`}
                    className="text-[11px] font-bold text-indigo-950"
                  >
                    (4) Tổng Quyết toán cuối cùng
                  </label>
                  {canEditSettlement && breakdown.manualSettlementOverride && (
                    <button
                      type="button"
                      onClick={handleClearManualFinalOverride}
                      className="text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                      title="Tính lại tự động theo công thức (2) + (3) - Giảm giá"
                    >
                      Tự tính
                    </button>
                  )}
                </div>
                {canEditSettlement ? (
                  <CurrencyInput
                    id={`${idPrefix}-actual-settlement-value-input`}
                    data-testid={`${idPrefix}-actual-settlement-value`}
                    value={effectiveContractValue}
                    onChangeValue={handleManualFinalSettlementChange}
                    className="w-full px-2.5 py-1.5 text-sm border border-indigo-300 bg-white rounded-lg font-mono-tabular font-extrabold text-indigo-950 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                ) : (
                  <p
                    data-testid={`${idPrefix}-actual-settlement-value`}
                    className="text-base font-extrabold font-mono-tabular text-indigo-950 mt-1"
                  >
                    {formatVND(effectiveContractValue)}
                  </p>
                )}
              </div>
              <div className="text-[11px] font-mono-tabular text-indigo-900/90 mt-1.5 space-y-0.5">
                {breakdown.manualSettlementOverride ? (
                  <p className="text-indigo-700 font-semibold">Đã nhập tay chốt trực tiếp</p>
                ) : (
                  <p>
                    = (2) {breakdown.totalAddendaAmount >= 0 ? '+' : '−'} PS
                    {breakdown.discountAmount > 0 ? ' − GG' : ''}
                  </p>
                )}
                {breakdown.totalVariance !== 0 && (
                  <p
                    className={
                      breakdown.totalVariance > 0
                        ? 'text-emerald-700 font-semibold'
                        : 'text-rose-700 font-semibold'
                    }
                  >
                    {breakdown.totalVariance > 0 ? '+' : '-'}
                    {formatVND(Math.abs(breakdown.totalVariance))} vs HĐ gốc
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Row B: (3) Các khoản phát sinh / Phụ lục Hợp đồng (+ Thêm) */}
          <div
            data-testid={`${idPrefix}-addenda-section`}
            className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">
                (3) Các khoản phát sinh / Phụ lục HĐ tăng &amp; giảm (VNĐ)
              </p>
              <div className="flex items-center gap-2">
                {breakdown.settlementAddenda.length > 0 && (
                  <span
                    data-testid={`${idPrefix}-addenda-total`}
                    className={`text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-lg border ${
                      breakdown.totalAddendaAmount > 0
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : breakdown.totalAddendaAmount < 0
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    Tổng phát sinh: {breakdown.totalAddendaAmount > 0 ? '+' : ''}
                    {formatVND(breakdown.totalAddendaAmount)}
                  </span>
                )}
                {canEditSettlement && (
                  <button
                    type="button"
                    data-testid={`${idPrefix}-add-addendum-btn`}
                    onClick={handleAddAddendumRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-800 text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm khoản phát sinh</span>
                  </button>
                )}
              </div>
            </div>

            {rawAddendaList.length > 0 && (
              <div className="space-y-2">
                {rawAddendaList.map((row, idx) => {
                  const rawDraft =
                    row.id in addendumAmountDrafts
                      ? addendumAmountDrafts[row.id]
                      : formatSignedVndInput(row.amount);
                  return (
                    <div
                      key={row.id}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2"
                    >
                      <div className="sm:col-span-7">
                        <input
                          type="text"
                          disabled={!canEditSettlement}
                          data-testid={`${idPrefix}-addendum-number-${idx}`}
                          value={row.description ? `${row.addendumNumber ? `${row.addendumNumber} — ` : ''}${row.description}` : row.addendumNumber}
                          onChange={(e) =>
                            handleUpdateAddendumRow(row.id, {
                              addendumNumber: e.target.value,
                              description: undefined,
                            })
                          }
                          placeholder="VD: Phát sinh đèn bảng hiệu / Phụ lục 01"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={!canEditSettlement}
                          data-testid={`${idPrefix}-addendum-amount-${idx}`}
                          value={rawDraft}
                          onFocus={() =>
                            setAddendumAmountDrafts((prev) => ({
                              ...prev,
                              [row.id]: formatSignedVndInput(row.amount),
                            }))
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setAddendumAmountDrafts((prev) => ({ ...prev, [row.id]: val }));
                            const trimmed = val.trim();
                            if (trimmed === '' || trimmed === '-' || trimmed === '+') return;
                            const parsed = parseSignedVndInput(trimmed);
                            handleUpdateAddendumRow(row.id, {
                              amount: parsed,
                              adjustmentType: parsed < 0 ? 'DECREASE' : 'INCREASE',
                            });
                          }}
                          onBlur={(e) => {
                            const parsed = parseSignedVndInput(e.target.value);
                            handleUpdateAddendumRow(row.id, {
                              amount: parsed,
                              adjustmentType: parsed < 0 ? 'DECREASE' : 'INCREASE',
                            });
                            setAddendumAmountDrafts((prev) => {
                              const copy = { ...prev };
                              delete copy[row.id];
                              return copy;
                            });
                          }}
                          placeholder="Giá trị +/- VNĐ"
                          className={`w-full px-2.5 py-1.5 text-xs border rounded-lg font-mono-tabular font-bold focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:bg-slate-50 ${
                            row.amount > 0
                              ? 'border-emerald-300 text-emerald-700 bg-emerald-50/40'
                              : row.amount < 0
                              ? 'border-rose-300 text-rose-700 bg-rose-50/40'
                              : 'border-slate-300 text-slate-800 bg-white'
                          }`}
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        {canEditSettlement && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAddendumRow(row.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Xóa khoản phát sinh"
                            aria-label="Xóa khoản phát sinh"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chỉ hiển thị phần Khấu trừ / Bù trừ cũ nếu dự án chưa ánh xạ sang Phụ lục HĐ */}
          {onChangeSettlementDeductions && settlementDeductions.length > 0 && showDeductionsBox && (
            <div className="pt-2 border-t border-slate-200/80 space-y-2.5">
              <div
                data-testid={`${idPrefix}-deductions-editor`}
                className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2.5"
              >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        Khoản khấu trừ / bù trừ hợp đồng khi quyết toán
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Tự động trừ thẳng vào đợt <strong>Thanh toán Quyết toán</strong> với CĐT (VD: HĐ thu mua thanh lý máy điều hòa &amp; FCU, bù trừ vật tư...).
                      </p>
                    </div>
                    {totalDeductions > 0 && (
                      <span className="text-xs font-mono-tabular font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                        Tổng khấu trừ: -{formatVND(totalDeductions)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2">
                    {settlementDeductions.map((row, idx) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2"
                      >
                        <div className="sm:col-span-7">
                          <input
                            type="text"
                            data-testid={`${idPrefix}-deduction-title-${idx}`}
                            value={row.title}
                            onChange={(e) =>
                              handleUpdateDeductionRow(row.id, { title: e.target.value })
                            }
                            placeholder="VD: HĐ thu mua thanh lý máy điều hòa & FCU số 02/2026"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <CurrencyInput
                            data-testid={`${idPrefix}-deduction-amount-${idx}`}
                            value={row.amount}
                            onChangeValue={(v) =>
                              handleUpdateDeductionRow(row.id, { amount: v })
                            }
                            placeholder="Số tiền khấu trừ (VNĐ)"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono-tabular font-bold text-rose-700 focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveDeductionRow(row.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Xóa khoản khấu trừ"
                            aria-label="Xóa khoản khấu trừ"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddDeductionRow}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm dòng khấu trừ khác</span>
                  </button>
                </div>
            </div>
          )}
        </div>
      )}

      {/* Row 1: 3 payment stage inputs / preview + expected payment dates */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div>
            <label
              htmlFor={`${idPrefix}-advance1-pct`}
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Tạm ứng lần 1 (% HĐ gốc)
            </label>
            <input
              id={`${idPrefix}-advance1-pct`}
              type="number"
              min={0}
              max={100}
              step={0.1}
              value={terms.advance1Percent}
              onChange={(e) =>
                onChangeTerms({
                  ...terms,
                  advance1Percent: roundPaymentPercent(Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <p
              data-testid={`${idPrefix}-advance1-amount`}
              className="text-[11px] font-mono-tabular text-slate-600 mt-1"
            >
              Dự kiến nhận: <strong className="text-slate-900">{formatVND(advance1Amount)}</strong>
            </p>
          </div>
          <div className="pt-1.5 border-t border-slate-100 space-y-1">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <label
                htmlFor={`${idPrefix}-advance1-expected-date`}
                className="text-[11px] font-semibold text-slate-600"
              >
                Ngày dự kiến Lần 1
              </label>
              <div className="flex items-center gap-1">
                {adv1DateMeta.resolved?.date && (
                  <span
                    title={adv1DateMeta.resolved.detailHint}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${getStageSourceBadgeClass(
                      adv1DateMeta.resolved.source
                    )}`}
                  >
                    {adv1DateMeta.resolved.sourceLabel}
                  </span>
                )}
                {adv1DateMeta.isManual && (
                  <button
                    type="button"
                    onClick={() =>
                      handleResetStageDateToAuto('ADVANCE_1', 'expectedAdvance1Date')
                    }
                    title="Khôi phục ngày tính tự động theo HĐ / Tiến độ"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[10px] font-semibold text-sky-700 cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Tự động</span>
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-advance1-expected-date`}
              data-testid={`${idPrefix}-advance1-expected-date`}
              type="date"
              value={adv1DateMeta.displayValue}
              onChange={(e) =>
                handleStageExpectedDateChange(
                  'ADVANCE_1',
                  'expectedAdvance1Date',
                  e.target.value
                )
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {adv1DateMeta.resolved?.detailHint && (
              <p className="text-[10px] text-slate-500 leading-tight truncate" title={adv1DateMeta.resolved.detailHint}>
                {adv1DateMeta.resolved.detailHint}
              </p>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div>
            <label
              htmlFor={`${idPrefix}-payment2-pct`}
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Thanh toán lần 2 (% HĐ gốc)
            </label>
            <input
              id={`${idPrefix}-payment2-pct`}
              type="number"
              min={0}
              max={100}
              step={0.1}
              value={terms.payment2Percent}
              onChange={(e) =>
                onChangeTerms({
                  ...terms,
                  payment2Percent: roundPaymentPercent(Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <p
              data-testid={`${idPrefix}-payment2-amount`}
              className="text-[11px] font-mono-tabular text-slate-600 mt-1"
            >
              Dự kiến nhận: <strong className="text-slate-900">{formatVND(payment2Amount)}</strong>
            </p>
          </div>
          <div className="pt-1.5 border-t border-slate-100 space-y-1">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <label
                htmlFor={`${idPrefix}-payment2-expected-date`}
                className="text-[11px] font-semibold text-slate-600"
              >
                Ngày dự kiến Lần 2
              </label>
              <div className="flex items-center gap-1">
                {pay2DateMeta.resolved?.date && (
                  <span
                    title={pay2DateMeta.resolved.detailHint}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${getStageSourceBadgeClass(
                      pay2DateMeta.resolved.source
                    )}`}
                  >
                    {pay2DateMeta.resolved.sourceLabel}
                  </span>
                )}
                {pay2DateMeta.isManual && (
                  <button
                    type="button"
                    onClick={() =>
                      handleResetStageDateToAuto('PAYMENT_2', 'expectedPayment2Date')
                    }
                    title="Khôi phục ngày tính tự động theo HĐ / 70% PO / Tiến độ"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[10px] font-semibold text-sky-700 cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Tự động</span>
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-payment2-expected-date`}
              data-testid={`${idPrefix}-payment2-expected-date`}
              type="date"
              value={pay2DateMeta.displayValue}
              onChange={(e) =>
                handleStageExpectedDateChange(
                  'PAYMENT_2',
                  'expectedPayment2Date',
                  e.target.value
                )
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {pay2DateMeta.resolved?.detailHint && (
              <p className="text-[10px] text-slate-500 leading-tight truncate" title={pay2DateMeta.resolved.detailHint}>
                {pay2DateMeta.resolved.detailHint}
              </p>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-indigo-200 bg-white p-3 flex flex-col justify-between space-y-2">
          <div>
            <span className="text-[11px] font-semibold text-slate-700">
              Thanh toán Quyết toán (Phần còn lại thực tế)
            </span>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span
                data-testid={`${idPrefix}-settlement-pct`}
                className={`text-sm font-bold font-mono-tabular ${
                  validation.settlementPercent < 0 ? 'text-rose-700' : 'text-slate-600'
                }`}
              >
                {validation.settlementPercent}%
              </span>
              <span
                data-testid={`${idPrefix}-settlement-amount`}
                className="text-sm font-extrabold font-mono-tabular text-indigo-950 whitespace-nowrap"
              >
                {formatVND(Math.max(0, settlementAmount))}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1 leading-snug">
              = (4) Quyết toán cuối − Lần 1 − Lần 2
              {warrantyRetentionAmount > 0 ? ' − Giữ BH' : ''}
              {totalDeductions > 0 ? ` − Khấu trừ (${formatVND(totalDeductions)})` : ''}
            </p>
          </div>
          <div className="pt-1.5 border-t border-slate-100 space-y-1">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <label
                htmlFor={`${idPrefix}-settlement-expected-date`}
                className="text-[11px] font-semibold text-slate-600"
              >
                Ngày dự kiến Quyết toán
              </label>
              <div className="flex items-center gap-1">
                {settleDateMeta.resolved?.date && (
                  <span
                    title={settleDateMeta.resolved.detailHint}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${getStageSourceBadgeClass(
                      settleDateMeta.resolved.source
                    )}`}
                  >
                    {settleDateMeta.resolved.sourceLabel}
                  </span>
                )}
                {settleDateMeta.isManual && (
                  <button
                    type="button"
                    onClick={() =>
                      handleResetStageDateToAuto('SETTLEMENT', 'expectedSettlementDate')
                    }
                    title="Khôi phục ngày tính tự động (Bàn giao / Hoàn thành + 15 ngày)"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[10px] font-semibold text-sky-700 cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Tự động</span>
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-settlement-expected-date`}
              data-testid={`${idPrefix}-settlement-expected-date`}
              type="date"
              value={settleDateMeta.displayValue}
              onChange={(e) =>
                handleStageExpectedDateChange(
                  'SETTLEMENT',
                  'expectedSettlementDate',
                  e.target.value
                )
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {settleDateMeta.resolved?.detailHint && (
              <p className="text-[10px] text-slate-500 leading-tight truncate" title={settleDateMeta.resolved.detailHint}>
                {settleDateMeta.resolved.detailHint}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Warranty Method Choice (Phương án A vs Phương án B) */}
      <div className="space-y-2.5 pt-2 border-t border-slate-200">
        <p className="text-xs font-semibold text-slate-700">
          Hình thức Bảo hành cuối kỳ (Chọn 1 trong 2 phương án)
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            data-testid={`${idPrefix}-mode-cash-retention`}
            onClick={() => handleModeChange('CASH_RETENTION')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              !isBankGuarantee
                ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                : 'border-slate-200 bg-white/70 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  !isBankGuarantee ? 'text-slate-900' : 'text-slate-400'
                }`}
              />
              <span className="text-xs font-bold text-slate-900">
                Phương án A — Giữ lại tiền bảo hành
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Chủ đầu tư giữ lại {warrantyRetentionPercent}% giá trị quyết toán đến hết thời hạn bảo hành mới giải ngân thu hồi.
            </p>
          </button>

          <button
            type="button"
            data-testid={`${idPrefix}-mode-bank-guarantee`}
            onClick={() => handleModeChange('BANK_GUARANTEE')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              isBankGuarantee
                ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                : 'border-slate-200 bg-white/70 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <Building2
                className={`w-4 h-4 shrink-0 ${
                  isBankGuarantee ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
              <span className="text-xs font-bold text-slate-900">
                Phương án B — Có Bảo lãnh bảo hành (Qua ngân hàng)
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Gộp toàn bộ {warrantyRetentionPercent}% bảo hành vào Thanh toán Quyết toán (không giữ lại tiền mặt). Hệ thống theo dõi hạn chứng thư bảo lãnh.
            </p>
          </button>
        </div>
      </div>

      {/* Row 3: Warranty Duration + Retention % OR Bank Guarantee Validity Dates */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div>
          <label
            htmlFor={`${idPrefix}-warranty-months`}
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            Thời hạn bảo hành (tháng)
          </label>
          <input
            id={`${idPrefix}-warranty-months`}
            type="number"
            min={0}
            max={120}
            step={1}
            value={warrantyDurationMonths}
            onChange={(e) =>
              onChangeWarrantyDurationMonths(Math.max(0, Math.round(Number(e.target.value) || 0)))
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Mặc định 12 tháng (VD: 6, 12, 24 tháng)
          </p>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-warranty-percent`}
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            {isBankGuarantee
              ? 'Tỷ lệ Bảo lãnh bảo hành (%)'
              : 'Tỷ lệ giữ lại bảo hành (%)'}
          </label>
          <input
            id={`${idPrefix}-warranty-percent`}
            type="number"
            min={0}
            max={50}
            step={0.1}
            value={warrantyRetentionPercent}
            onChange={(e) =>
              onChangeWarrantyRetentionPercent(
                Math.round(Math.min(50, Math.max(0, Number(e.target.value) || 0)) * 10) / 10
              )
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            {isBankGuarantee
              ? `Giá trị chứng thư bảo lãnh ngân hàng (${formatVND(Math.round((effectiveContractValue * warrantyRetentionPercent) / 100))})`
              : 'Mặc định 5% giá trị quyết toán (nhập thập phân 0.1%)'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col justify-center">
          <span className="text-[11px] font-medium text-slate-500">
            {isBankGuarantee
              ? 'Giá trị giữ lại bằng tiền mặt'
              : 'Giá trị giữ lại Bảo hành (VNĐ)'}
          </span>
          <span
            data-testid={`${idPrefix}-warranty-fund-preview`}
            className="text-base font-extrabold font-mono-tabular text-slate-900 mt-0.5"
          >
            {formatVND(warrantyRetentionAmount)}
          </span>
          <span className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
            {isBankGuarantee
              ? `Đã gộp ${warrantyRetentionPercent}% vào Quyết toán`
              : `= ${warrantyRetentionPercent}% × ${formatVND(effectiveContractValue)}`}
          </span>
        </div>
      </div>

      {/* Bank Guarantee Validity Period (Only when Option B is active) */}
      {isBankGuarantee && (
        <div
          data-testid={`${idPrefix}-bank-guarantee-dates`}
          className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
              <Calendar className="w-3.5 h-3.5 text-amber-700" />
              <span>Thời hạn hiệu lực Chứng thư Bảo lãnh bảo hành (Ngân hàng)</span>
            </div>
            <button
              type="button"
              onClick={handleAutoCalcGuaranteeDates}
              className="text-[11px] font-semibold text-amber-900 underline hover:text-slate-900 cursor-pointer"
            >
              Tự tính theo ngày bàn giao + {warrantyDurationMonths || 12} tháng
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`${idPrefix}-guarantee-start`}
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Ngày bắt đầu bảo lãnh bảo hành
              </label>
              <input
                id={`${idPrefix}-guarantee-start`}
                type="date"
                value={terms.warrantyGuaranteeStartDate ?? ''}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  const nextEnd =
                    !terms.warrantyGuaranteeEndDate && nextStart && warrantyDurationMonths > 0
                      ? addMonthsToDateStr(nextStart, warrantyDurationMonths)
                      : terms.warrantyGuaranteeEndDate;
                  onChangeTerms({
                    ...terms,
                    warrantyGuaranteeStartDate: nextStart || undefined,
                    warrantyGuaranteeEndDate: nextEnd || undefined,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-guarantee-end`}
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Ngày kết thúc bảo lãnh bảo hành
              </label>
              <input
                id={`${idPrefix}-guarantee-end`}
                type="date"
                value={terms.warrantyGuaranteeEndDate ?? ''}
                onChange={(e) =>
                  onChangeTerms({
                    ...terms,
                    warrantyGuaranteeEndDate: e.target.value || undefined,
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 bg-white rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <p className="text-[11px] text-amber-900/90">
            Hệ thống sẽ tự động cảnh báo cho Kế toán và Giám đốc khi chứng thư bảo lãnh sắp đến hạn (15 ngày) hoặc hết hạn để giải tỏa với ngân hàng.
          </p>
        </div>
      )}

      {!validation.isValid && validation.error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 font-medium flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{validation.error}</span>
        </div>
      )}
    </div>
  );
};
