import React, { useEffect, useState } from 'react';
import { Calculator, Check, Pencil, ShieldCheck, X } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { canEditClientPaymentTerms } from '../utils/clientPayments';
import { formatVND } from '../utils/formatters';
import { ProjectFinancialsSummary } from '../utils/projectFinancials';

export interface ProjectProfitBreakdownCardProps {
  project: Project;
  financials: ProjectFinancialsSummary;
  currentUser: UserAccount;
  /** True when embedded inside BonusFundsView / BonusSettlementPayoutCard */
  compact?: boolean;
  /** Lock VAT/CIT edits when bonus settlement is already PAID */
  readOnly?: boolean;
  /** Optional custom testId prefix */
  testIdPrefix?: string;
  onUpdateProjectTaxConfig?: (
    projectId: string,
    patch: { clientVatRatePercent?: number; corporateTaxRate?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const ProjectProfitBreakdownCard: React.FC<ProjectProfitBreakdownCardProps> = ({
  project,
  financials,
  currentUser,
  compact = false,
  readOnly = false,
  testIdPrefix = 'profit-breakdown',
  onUpdateProjectTaxConfig,
}) => {
  const canEditCit =
    !readOnly &&
    Boolean(onUpdateProjectTaxConfig) &&
    (currentUser.role === 'ACCOUNTANT' || currentUser.role === 'SUPER_ADMIN');
  const canEditVat =
    !readOnly &&
    Boolean(onUpdateProjectTaxConfig) &&
    canEditClientPaymentTerms(currentUser, project);

  const [editingCit, setEditingCit] = useState(false);
  const [citDraft, setCitDraft] = useState(String(financials.corporateTaxRate));
  const [savingKey, setSavingKey] = useState<'VAT' | 'CIT' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setCitDraft(String(financials.corporateTaxRate));
  }, [financials.corporateTaxRate, project.id]);

  const handleSelectVat = async (rate: number) => {
    if (!canEditVat || !onUpdateProjectTaxConfig || rate === financials.clientVatRatePercent) {
      return;
    }
    setSavingKey('VAT');
    setFeedback(null);
    const res = await onUpdateProjectTaxConfig(project.id, { clientVatRatePercent: rate });
    setSavingKey(null);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể cập nhật thuế suất VAT.' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã cập nhật VAT đầu ra HĐ CĐT sang ${rate}% và tính lại Doanh thu thuần & Lợi nhuận Ròng.`,
    });
  };

  const handleSaveCit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canEditCit || !onUpdateProjectTaxConfig) return;
    const parsed = Number(citDraft.replace(',', '.').trim());
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setFeedback({ type: 'err', text: 'Tỷ lệ Thuế TNDN phải nằm trong khoảng 0% – 100%.' });
      return;
    }
    const normalized = Math.round(parsed * 100) / 100;
    setSavingKey('CIT');
    setFeedback(null);
    const res = await onUpdateProjectTaxConfig(project.id, { corporateTaxRate: normalized });
    setSavingKey(null);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể cập nhật tỷ lệ Thuế TNDN.' });
      return;
    }
    setEditingCit(false);
    setFeedback({
      type: 'ok',
      text: `Đã lưu tỷ lệ Thuế TNDN ${normalized}% và đồng bộ Lợi nhuận Ròng & Quỹ thưởng.`,
    });
  };

  const isPositiveNet = financials.netProfitAfterTax >= 0;

  return (
    <div
      data-testid={`${testIdPrefix}-card`}
      className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs"
    >
      {/* Header bar */}
      <div
        className={`bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 ${
          compact ? 'px-4 py-2.5' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Calculator className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h5 className="text-xs font-bold uppercase tracking-wider text-white">
              Chiết tính Lợi nhuận Ròng (Chưa VAT &amp; Sau Thuế TNDN)
            </h5>
            {!compact && (
              <p className="text-[11px] text-slate-300 mt-0.5">
                {financials.isCompleted
                  ? 'Đã hoàn thành / chốt quyết toán · Loại trừ toàn bộ VAT đầu ra/đầu vào & tính trên Thực chi 4 nhóm'
                  : 'Đang thi công · Loại trừ toàn bộ VAT đầu ra/đầu vào & tính trên Thực chi 4 nhóm + Dự chi còn phải trả'}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-300 font-mono-tabular">
            HĐ / QT CĐT (gồm VAT):{' '}
            <strong className="text-white">{formatVND(financials.effectiveContractValue)}</strong>
          </span>
        </div>
      </div>

      {/* 5-row transparent accounting breakdown */}
      <div className="divide-y divide-slate-100 text-xs">
        {/* ROW 1: Doanh thu thuần (Chưa VAT đầu ra) */}
        <div
          data-testid={`${testIdPrefix}-row-net-revenue`}
          className={`flex flex-wrap items-start justify-between gap-3 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3'
          }`}
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px] shrink-0">
                1
              </span>
              <span className="font-bold text-slate-900">
                Doanh thu thuần (Chưa VAT đầu ra)
              </span>
              {canEditVat ? (
                <div
                  className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5"
                  role="group"
                  aria-label="Chọn thuế suất VAT đầu ra hợp đồng CĐT"
                >
                  {[8, 10].map((rate) => {
                    const active = financials.clientVatRatePercent === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        disabled={savingKey === 'VAT'}
                        data-testid={`${testIdPrefix}-vat-btn-${rate}`}
                        onClick={() => void handleSelectVat(rate)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-200/70'
                        }`}
                      >
                        VAT {rate}%
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                  VAT {financials.clientVatRatePercent}%
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 pl-7 font-mono-tabular">
              = {formatVND(financials.effectiveContractValue)} ÷ (1 + {financials.clientVatRatePercent}%) · Loại trừ VAT đầu ra:{' '}
              <span className="text-slate-700 font-semibold">
                -{formatVND(financials.outputVatAmount)}
              </span>
            </p>
          </div>
          <div className="text-right font-mono-tabular shrink-0">
            <p
              data-testid={`${testIdPrefix}-net-revenue`}
              className="text-sm font-extrabold text-slate-900"
            >
              {formatVND(financials.netRevenue)}
            </p>
          </div>
        </div>

        {/* ROW 2: Tổng chi phí thuần (Chưa VAT đầu vào) + 3 nhóm kế toán */}
        <div
          data-testid={`${testIdPrefix}-row-net-cost`}
          className={`space-y-2 ${compact ? 'px-4 py-2.5' : 'px-4 py-3'}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px] shrink-0">
                  2
                </span>
                <span className="font-bold text-slate-900">
                  Tổng Chi phí thuần (Chưa VAT đầu vào)
                </span>
                {financials.inputVatDeducted > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold font-mono-tabular">
                    Đã khấu trừ VAT đầu vào: -{formatVND(financials.inputVatDeducted)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 pl-7">
                Chi phí có HĐ VAT đã loại thuế đầu vào; Tổ thợ (TNCN 10%), chi phí không HĐ, lãi vay, bảo hiểm giữ 100% thực chi.
              </p>
            </div>
            <div className="text-right font-mono-tabular shrink-0 whitespace-nowrap">
              <p
                data-testid={`${testIdPrefix}-net-cost`}
                className="text-sm font-extrabold text-rose-700"
              >
                {financials.netEffectiveTotalCost > 0
                  ? `-${formatVND(financials.netEffectiveTotalCost)}`
                  : formatVND(0)}
              </p>
              <p className="text-[10px] text-slate-500">
                Gross gồm VAT: {formatVND(financials.effectiveTotalCost)}
              </p>
            </div>
          </div>

          {/* 3 accounting buckets */}
          <div className="pl-7 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[10px] text-slate-500 font-medium">
                (1) Giá vốn thi công trực tiếp
              </p>
              <p
                data-testid={`${testIdPrefix}-bucket-direct`}
                className="text-xs font-bold text-slate-800 font-mono-tabular mt-0.5"
              >
                {formatVND(financials.netDirectConstructionCost)}
              </p>
              <p className="text-[10px] text-slate-500 font-mono-tabular">
                LN gộp:{' '}
                <strong
                  className={
                    financials.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }
                >
                  {formatVND(financials.grossProfit)}
                </strong>
              </p>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[10px] text-slate-500 font-medium">
                (2) Chi phí tài chính (Lãi vay / NH)
              </p>
              <p
                data-testid={`${testIdPrefix}-bucket-financial`}
                className="text-xs font-bold text-slate-800 font-mono-tabular mt-0.5"
              >
                {formatVND(financials.netFinancialCost)}
              </p>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[10px] text-slate-500 font-medium">
                (3) Chi phí quản lý &amp; bán hàng
              </p>
              <p
                data-testid={`${testIdPrefix}-bucket-mgmt`}
                className="text-xs font-bold text-slate-800 font-mono-tabular mt-0.5"
              >
                {formatVND(financials.netManagementAndSalesCost)}
              </p>
            </div>
          </div>
        </div>

        {/* ROW 3: Lợi nhuận thuần trước thuế (EBT) */}
        <div
          data-testid={`${testIdPrefix}-row-ebt`}
          className={`flex items-start justify-between gap-3 bg-slate-50/70 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-200 text-slate-800 font-bold text-[10px] shrink-0 mt-0.5">
              3
            </span>
            <div className="min-w-0">
              <p className="font-bold text-slate-900">
                Lợi nhuận thuần trước thuế (EBT)
              </p>
              <p className="text-[11px] text-slate-500">
                = Lợi nhuận gộp − Chi phí tài chính − Chi phí quản lý &amp; bán hàng
              </p>
            </div>
          </div>
          <p
            data-testid={`${testIdPrefix}-ebt`}
            className={`text-sm font-extrabold font-mono-tabular shrink-0 whitespace-nowrap text-right ${
              financials.profitBeforeTax >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {formatVND(financials.profitBeforeTax)}
          </p>
        </div>

        {/* ROW 4: Thuế TNDN tạm tính (17% — Kế toán & Giám đốc chỉnh sửa trực tiếp) */}
        <div
          data-testid={`${testIdPrefix}-row-cit`}
          className={`flex flex-wrap items-center justify-between gap-3 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3'
          }`}
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-900 font-bold text-[10px] shrink-0">
                4
              </span>
              <span className="font-bold text-slate-900">
                Thuế TNDN tạm tính
              </span>

              {editingCit && canEditCit ? (
                <form
                  onSubmit={(e) => void handleSaveCit(e)}
                  className="inline-flex items-center gap-1.5"
                >
                  <label className="sr-only" htmlFor={`cit-rate-${project.id}-${testIdPrefix}`}>
                    Tỷ lệ Thuế TNDN (%)
                  </label>
                  <input
                    id={`cit-rate-${project.id}-${testIdPrefix}`}
                    data-testid={`${testIdPrefix}-cit-input`}
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={citDraft}
                    onChange={(e) => setCitDraft(e.target.value)}
                    className="w-20 px-2 py-0.5 rounded border border-amber-400 bg-white text-xs font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-300"
                    autoFocus
                  />
                  <span className="text-xs font-bold text-slate-600">%</span>
                  <button
                    type="submit"
                    disabled={savingKey === 'CIT'}
                    data-testid={`${testIdPrefix}-cit-save-btn`}
                    aria-label="Lưu tỷ lệ Thuế TNDN"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    <span>Lưu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCit(false);
                      setCitDraft(String(financials.corporateTaxRate));
                    }}
                    aria-label="Hủy sửa tỷ lệ Thuế TNDN"
                    className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </form>
              ) : (
                <div className="inline-flex items-center gap-1.5">
                  <span
                    data-testid={`${testIdPrefix}-cit-rate`}
                    className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold font-mono-tabular"
                  >
                    {financials.corporateTaxRate}%
                  </span>
                  {canEditCit && (
                    <button
                      type="button"
                      data-testid={`${testIdPrefix}-cit-edit-btn`}
                      onClick={() => {
                        setCitDraft(String(financials.corporateTaxRate));
                        setEditingCit(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-[10px] font-semibold cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Điều chỉnh %</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500 pl-7">
              {financials.profitBeforeTax > 0
                ? `= EBT × ${financials.corporateTaxRate}%`
                : 'Không phát sinh Thuế TNDN khi Lợi nhuận trước thuế ≤ 0 đ'}
              {project.corporateTaxUpdatedByName
                ? ` · Cập nhật bởi: ${project.corporateTaxUpdatedByName}`
                : ' · Mặc định 17% (Kế toán & Giám đốc có thể điều chỉnh)'}
            </p>
          </div>
          <p
            data-testid={`${testIdPrefix}-cit-amount`}
            className="text-sm font-bold font-mono-tabular text-amber-800 shrink-0"
          >
            {financials.corporateTaxAmount > 0
              ? `-${formatVND(financials.corporateTaxAmount)}`
              : '0 ₫'}
          </p>
        </div>

        {/* ROW 5: Lợi nhuận Ròng Sau Thuế (Net Profit) */}
        <div
          data-testid={`${testIdPrefix}-row-net-profit`}
          className={`flex flex-wrap items-center justify-between gap-3 ${
            isPositiveNet
              ? 'bg-emerald-50/90 border-t-2 border-emerald-200'
              : 'bg-rose-50/90 border-t-2 border-rose-200'
          } ${compact ? 'px-4 py-3' : 'px-4 py-3.5'}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center justify-center w-5 h-5 rounded-full font-bold text-[10px] shrink-0 ${
                isPositiveNet
                  ? 'bg-emerald-600 text-white'
                  : 'bg-rose-600 text-white'
              }`}
            >
              5
            </span>
            <div>
              <p
                className={`text-xs font-extrabold uppercase tracking-wide ${
                  isPositiveNet ? 'text-emerald-950' : 'text-rose-950'
                }`}
              >
                Lợi nhuận Ròng Sau Thuế (Net Profit)
              </p>
              <p
                className={`text-[11px] ${
                  isPositiveNet ? 'text-emerald-800' : 'text-rose-800'
                }`}
              >
                = EBT − Thuế TNDN · Cơ sở duy nhất tính Quỹ thưởng dự án (Đồng bộ 4 màn hình)
              </p>
            </div>
          </div>
          <div className="text-right font-mono-tabular shrink-0">
            <p
              data-testid={`${testIdPrefix}-net-profit`}
              className={`text-base font-black ${
                isPositiveNet ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.netProfitAfterTax)}
            </p>
            <p
              data-testid={`${testIdPrefix}-net-margin`}
              className={`text-[11px] font-bold ${
                isPositiveNet ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              Tỷ suất LN Ròng / DT thuần: {financials.netProfitMargin}%
            </p>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2 text-[11px] font-medium border-t flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Đóng thông báo"
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
