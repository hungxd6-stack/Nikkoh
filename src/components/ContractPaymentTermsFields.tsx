import React from 'react';
import { AlertTriangle, Building2, Calendar, CheckCircle2, ShieldCheck } from 'lucide-react';
import { ClientPaymentTerms, WarrantyGuaranteeMode } from '../types/nikkoh';
import {
  roundPaymentPercent,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { addMonthsToDateStr } from '../utils/warranty';
import { formatVND } from '../utils/formatters';

interface ContractPaymentTermsFieldsProps {
  idPrefix: string;
  contractValue: number;
  terms: ClientPaymentTerms;
  warrantyDurationMonths: number;
  warrantyRetentionPercent: number;
  referenceHandoverDate?: string;
  onChangeTerms: (next: ClientPaymentTerms) => void;
  onChangeWarrantyDurationMonths: (months: number) => void;
  onChangeWarrantyRetentionPercent: (percent: number) => void;
}

export const ContractPaymentTermsFields: React.FC<ContractPaymentTermsFieldsProps> = ({
  idPrefix,
  contractValue,
  terms,
  warrantyDurationMonths,
  warrantyRetentionPercent,
  referenceHandoverDate,
  onChangeTerms,
  onChangeWarrantyDurationMonths,
  onChangeWarrantyRetentionPercent,
}) => {
  const safeContractValue = Math.max(0, Math.round(Number(contractValue) || 0));
  const validation = validateClientPaymentTerms(terms, warrantyRetentionPercent);
  const isBankGuarantee = terms.warrantyMode === 'BANK_GUARANTEE';

  const advance1Amount = Math.round(
    (safeContractValue * Math.max(0, validation.advance1Percent)) / 100
  );
  const payment2Amount = Math.round(
    (safeContractValue * Math.max(0, validation.payment2Percent)) / 100
  );
  const warrantyRetentionAmount = isBankGuarantee
    ? 0
    : Math.round((safeContractValue * validation.warrantyRetentionAppliedPercent) / 100);
  const settlementAmount = validation.isValid
    ? Math.max(
        0,
        safeContractValue - advance1Amount - payment2Amount - warrantyRetentionAmount
      )
    : Math.round((safeContractValue * Math.max(0, validation.settlementPercent)) / 100);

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
    const start = terms.warrantyGuaranteeStartDate || referenceHandoverDate || new Date().toISOString().slice(0, 10);
    const months = Math.max(1, Math.round(warrantyDurationMonths || 12));
    const end = addMonthsToDateStr(start, months);
    onChangeTerms({
      ...terms,
      warrantyMode: 'BANK_GUARANTEE',
      warrantyGuaranteeStartDate: start,
      warrantyGuaranteeEndDate: end,
    });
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
            Tự động quy đổi giá trị VNĐ theo từng đợt thanh toán · Tỷ lệ quyết toán tự động cân bằng đủ 100%
          </p>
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

      {/* Row 1: 3 payment stage inputs / preview + expected payment dates */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div>
            <label
              htmlFor={`${idPrefix}-advance1-pct`}
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Tạm ứng lần 1 (%)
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
          <div className="pt-1.5 border-t border-slate-100">
            <label
              htmlFor={`${idPrefix}-advance1-expected-date`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Ngày dự kiến thanh toán Lần 1
            </label>
            <input
              id={`${idPrefix}-advance1-expected-date`}
              data-testid={`${idPrefix}-advance1-expected-date`}
              type="date"
              value={terms.expectedAdvance1Date ?? ''}
              onChange={(e) =>
                onChangeTerms({
                  ...terms,
                  expectedAdvance1Date: e.target.value || undefined,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div>
            <label
              htmlFor={`${idPrefix}-payment2-pct`}
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Thanh toán lần 2 (%)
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
          <div className="pt-1.5 border-t border-slate-100">
            <label
              htmlFor={`${idPrefix}-payment2-expected-date`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Ngày dự kiến thanh toán Lần 2
            </label>
            <input
              id={`${idPrefix}-payment2-expected-date`}
              data-testid={`${idPrefix}-payment2-expected-date`}
              type="date"
              value={terms.expectedPayment2Date ?? ''}
              onChange={(e) =>
                onChangeTerms({
                  ...terms,
                  expectedPayment2Date: e.target.value || undefined,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col justify-between space-y-2">
          <div>
            <span className="text-[11px] font-semibold text-slate-600">
              Thanh toán Quyết toán (Tự động tính)
            </span>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span
                data-testid={`${idPrefix}-settlement-pct`}
                className={`text-sm font-bold font-mono-tabular ${
                  validation.settlementPercent < 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {validation.settlementPercent}%
              </span>
              <span
                data-testid={`${idPrefix}-settlement-amount`}
                className="text-sm font-bold font-mono-tabular text-slate-900 whitespace-nowrap"
              >
                {formatVND(Math.max(0, settlementAmount))}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isBankGuarantee
                ? `Đã gộp ${validation.mergedWarrantyPercent}% Bảo lãnh bảo hành (thu đủ 100%)`
                : `= 100% − ${validation.advance1Percent}% − ${validation.payment2Percent}% − ${validation.warrantyRetentionAppliedPercent}% BH`}
            </p>
          </div>
          <div className="pt-1.5 border-t border-slate-100">
            <label
              htmlFor={`${idPrefix}-settlement-expected-date`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Ngày dự kiến Quyết toán
            </label>
            <input
              id={`${idPrefix}-settlement-expected-date`}
              data-testid={`${idPrefix}-settlement-expected-date`}
              type="date"
              value={terms.expectedSettlementDate ?? ''}
              onChange={(e) =>
                onChangeTerms({
                  ...terms,
                  expectedSettlementDate: e.target.value || undefined,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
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
              Chủ đầu tư giữ lại {warrantyRetentionPercent}% giá trị hợp đồng đến hết thời hạn bảo hành mới giải ngân thu hồi.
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
              Gộp toàn bộ {warrantyRetentionPercent}% bảo hành vào Thanh toán Quyết toán (thu 100% HĐ). Hệ thống theo dõi hạn chứng thư bảo lãnh.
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
              ? `Giá trị chứng thư bảo lãnh ngân hàng (${formatVND(Math.round((safeContractValue * warrantyRetentionPercent) / 100))})`
              : 'Mặc định 5% giá trị HĐ (nhập thập phân 0.1%)'}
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
              : `= ${warrantyRetentionPercent}% × ${formatVND(safeContractValue)}`}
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
