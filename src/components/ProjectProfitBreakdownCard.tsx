import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  ListFilter,
  Pencil,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { canEditClientPaymentTerms } from '../utils/clientPayments';
import { formatVND } from '../utils/formatters';
import {
  ProjectCostBreakdownItem,
  ProjectFinancialsSummary,
} from '../utils/projectFinancials';

type CostDrilldownBucket = 'DIRECT' | 'FINANCIAL' | 'MGMT';

interface CostDrilldownLineItem {
  id: string;
  bucket: CostDrilldownBucket;
  sourceBadge: string;
  title: string;
  subtitle?: string;
  grossAmount: number;
  vatDeducted: number;
  netAmount: number;
  taxNote?: string;
}

function mapAccountingBucketToDrilldown(
  bucket: ProjectCostBreakdownItem['bucket']
): CostDrilldownBucket {
  if (bucket === 'FINANCIAL') return 'FINANCIAL';
  if (bucket === 'MANAGEMENT_AND_SALES') return 'MGMT';
  return 'DIRECT';
}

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
    (currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'ACCOUNTANT' ||
      canEditClientPaymentTerms(currentUser, project));

  const [editingCit, setEditingCit] = useState(false);
  const [citDraft, setCitDraft] = useState(String(financials.corporateTaxRate));
  const [savingKey, setSavingKey] = useState<'VAT' | 'CIT' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [expandedBucket, setExpandedBucket] = useState<CostDrilldownBucket | null>(null);

  useEffect(() => {
    setCitDraft(String(financials.corporateTaxRate));
  }, [financials.corporateTaxRate, project.id]);

  // Lấy trực tiếp bảng kê chi tiết chuẩn từ calculateProjectFinancials (Single Source of Truth — khớp 100% từng đồng, không có dòng Đối khớp KT giả)
  const drilldownByBucket = useMemo<Record<CostDrilldownBucket, CostDrilldownLineItem[]>>(() => {
    const grouped: Record<CostDrilldownBucket, CostDrilldownLineItem[]> = {
      DIRECT: [],
      FINANCIAL: [],
      MGMT: [],
    };
    for (const item of financials.costBreakdownItems ?? []) {
      const targetBucket = mapAccountingBucketToDrilldown(item.bucket);
      grouped[targetBucket].push({
        id: item.id,
        bucket: targetBucket,
        sourceBadge: item.sourceBadge,
        title: item.title,
        subtitle: item.subtitle,
        grossAmount: item.grossAmount,
        vatDeducted: item.vatDeducted,
        netAmount: item.netAmount,
        taxNote: item.taxNote,
      });
    }
    return grouped;
  }, [financials.costBreakdownItems]);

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
      text: `Đã cập nhật VAT đầu ra HĐ CĐT sang ${rate}%. Doanh thu thuần giữ nguyên vì giá trị HĐ / Quyết toán đã là số trước VAT.`,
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

  const bucketConfigs: Array<{
    key: CostDrilldownBucket;
    title: string;
    testId: string;
    officialNetTotal: number;
    extraLine?: React.ReactNode;
  }> = [
    {
      key: 'DIRECT',
      title: '(1) Giá vốn thi công trực tiếp',
      testId: `${testIdPrefix}-bucket-direct`,
      officialNetTotal: financials.netDirectConstructionCost,
      extraLine: (
        <p className="text-[10px] text-slate-500 font-mono-tabular mt-0.5">
          LN gộp:{' '}
          <strong
            className={
              financials.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }
          >
            {formatVND(financials.grossProfit)}
          </strong>
        </p>
      ),
    },
    {
      key: 'FINANCIAL',
      title: '(2) Chi phí tài chính (Lãi vay / NH)',
      testId: `${testIdPrefix}-bucket-financial`,
      officialNetTotal: financials.netFinancialCost,
    },
    {
      key: 'MGMT',
      title: '(3) Chi phí quản lý & bán hàng',
      testId: `${testIdPrefix}-bucket-mgmt`,
      officialNetTotal: financials.netManagementAndSalesCost,
    },
  ];

  const activeBucketConfig = expandedBucket
    ? bucketConfigs.find((b) => b.key === expandedBucket) ?? null
    : null;
  const activeBucketItems = expandedBucket ? drilldownByBucket[expandedBucket] : [];
  const activeBucketSumGross = activeBucketItems.reduce((s, i) => s + i.grossAmount, 0);
  const activeBucketSumVat = activeBucketItems.reduce((s, i) => s + i.vatDeducted, 0);
  const activeBucketSumNet = activeBucketItems.reduce((s, i) => s + i.netAmount, 0);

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
            <div className="flex flex-wrap items-center gap-2">
              <h5 className="text-sm font-bold text-white leading-snug">
                Chiết tính Lợi nhuận Ròng (Chưa VAT &amp; Sau Thuế TNDN)
              </h5>
              {financials.isProfitFinalized ? (
                <span
                  data-testid={`${testIdPrefix}-status-finalized`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 text-[10px] font-extrabold uppercase tracking-wide"
                >
                  ✅ LỢI NHUẬN THỰC TẾ
                </span>
              ) : (
                <span
                  data-testid={`${testIdPrefix}-status-provisional`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400/70 text-amber-200 text-[10px] font-extrabold uppercase tracking-wide"
                >
                  ⚠️ LỢI NHUẬN TẠM TÍNH
                </span>
              )}
            </div>
            {!compact && (
              <p className="text-[11px] text-slate-300 mt-0.5">
                {financials.isProfitFinalized
                  ? 'Đã tất toán 100% công nợ PO & hoàn ứng công trường · Doanh thu trước VAT · Thưởng team trừ trước TNDN'
                  : [
                      'Đang tính đủ 100% chi phí cam kết (Thực chi + Công nợ PO + Tạm ứng CT) · Thưởng team trừ trước TNDN',
                      financials.hasPendingPoPayables
                        ? `Còn công nợ PO: ${formatVND(financials.group1PoProjectedPayable)}`
                        : null,
                      financials.hasOpenSiteAdvances
                        ? `Còn tạm ứng CT chưa hoàn ứng: ${formatVND(financials.group2SiteAdvancesOpenPaid)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-300 font-mono-tabular">
            HĐ / QT CĐT (chưa VAT):{' '}
            <strong className="text-white">{formatVND(financials.effectiveContractValue)}</strong>
          </span>
        </div>
      </div>

      {/* Transparent accounting breakdown: revenue, cost, bonus, EBT, TNDN, net profit */}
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
              = Giá trị HĐ / Quyết toán CĐT đã lưu, trước VAT · VAT đầu ra {financials.clientVatRatePercent}%:{' '}
              <span className="text-slate-700 font-semibold">
                {formatVND(financials.outputVatAmount)}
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

        {/* ROW 2: Tổng chi phí thuần (Chưa VAT đầu vào) + 3 nhóm kế toán có Drill-down */}
        <div
          data-testid={`${testIdPrefix}-row-net-cost`}
          className={`space-y-2.5 ${compact ? 'px-4 py-2.5' : 'px-4 py-3'}`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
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
                Chi phí có HĐ VAT đã loại thuế đầu vào; Tổ thợ (TNCN 10%), chi phí không HĐ, lãi vay, bảo hiểm giữ 100% thực chi. Bấm vào từng nhóm bên dưới để xem bảng kê từng khoản.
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

          {/* 3 accounting buckets — Interactive Drill-down Triggers */}
          <div className="pl-7 grid grid-cols-1 sm:grid-cols-3 gap-2">
            {bucketConfigs.map((bucket) => {
              const isSelected = expandedBucket === bucket.key;
              const itemCount = drilldownByBucket[bucket.key].length;
              return (
                <button
                  key={bucket.key}
                  type="button"
                  data-testid={`${testIdPrefix}-drilldown-btn-${bucket.key.toLowerCase()}`}
                  onClick={() =>
                    setExpandedBucket((prev) => (prev === bucket.key ? null : bucket.key))
                  }
                  className={`text-left px-2.5 py-2 rounded-lg border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50/90 border-blue-400 ring-1 ring-blue-300 shadow-xs'
                      : 'bg-slate-50 hover:bg-slate-100/90 border-slate-200/90 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <p className="text-[10px] text-slate-600 font-semibold leading-snug">
                      {bucket.title}
                    </p>
                    <span
                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold shrink-0 ${
                        isSelected ? 'text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      <span>{itemCount} khoản</span>
                      {isSelected ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </span>
                  </div>
                  <p
                    data-testid={bucket.testId}
                    className="text-xs font-extrabold text-slate-900 font-mono-tabular mt-1"
                  >
                    {formatVND(bucket.officialNetTotal)}
                  </p>
                  {bucket.extraLine}
                  <p className="text-[10px] text-blue-700 font-semibold mt-1 inline-flex items-center gap-1">
                    <ListFilter className="w-2.5 h-2.5" />
                    <span>{isSelected ? 'Ẩn bảng kê chi tiết' : 'Xem chi tiết từng khoản'}</span>
                  </p>
                </button>
              );
            })}
          </div>

          {/* Expanded Drill-down Table */}
          {activeBucketConfig && (
            <div
              data-testid={`${testIdPrefix}-drilldown-panel-${activeBucketConfig.key.toLowerCase()}`}
              className="ml-7 rounded-xl border border-blue-200 bg-white overflow-hidden shadow-xs"
            >
              <div className="px-3 py-2 bg-blue-50/80 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold text-blue-950">
                    Bảng kê chi tiết: {activeBucketConfig.title} ({activeBucketItems.length} khoản)
                  </p>
                  <p className="text-[10px] text-blue-800/80">
                    Đang đối chiếu chính xác 100% từng khoản chi hợp lệ (Thực chi + Công nợ PO còn phải trả + Tạm ứng công trường).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedBucket(null)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-blue-300 bg-white hover:bg-blue-100 text-blue-900 text-[10px] font-bold cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Đóng</span>
                </button>
              </div>

              {activeBucketItems.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                  Chưa có gói PO hoặc dòng chi phí KT-02 nào phát sinh trong nhóm này.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                      <tr>
                        <th className="py-1.5 px-2.5 w-24">Nguồn</th>
                        <th className="py-1.5 px-2.5">Nhà cung cấp / Nội dung chi</th>
                        <th className="py-1.5 px-2.5 text-right whitespace-nowrap">Số tiền Gross</th>
                        <th className="py-1.5 px-2.5 text-right whitespace-nowrap">VAT loại trừ</th>
                        <th className="py-1.5 px-2.5 text-right whitespace-nowrap">Số tiền thuần</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeBucketItems.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/80">
                          <td className="py-1.5 px-2.5 align-top">
                            <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold font-mono-tabular whitespace-nowrap">
                              {row.sourceBadge}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 align-top">
                            <p className="font-semibold text-slate-900 leading-snug">{row.title}</p>
                            {row.subtitle && (
                              <p className="text-[10px] text-slate-500 leading-snug mt-0.5">
                                {row.subtitle}
                                {row.taxNote ? ` · ${row.taxNote}` : ''}
                              </p>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono-tabular text-slate-700 whitespace-nowrap align-top">
                            {formatVND(row.grossAmount)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono-tabular text-emerald-700 whitespace-nowrap align-top">
                            {row.vatDeducted > 0 ? `-${formatVND(row.vatDeducted)}` : '0 ₫'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap align-top">
                            {formatVND(row.netAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50/90 border-t-2 border-slate-200 font-bold text-[11px]">
                      <tr>
                        <td colSpan={2} className="py-2 px-2.5 text-slate-800">
                          Tổng cộng bảng kê ({activeBucketItems.length} khoản)
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono-tabular text-slate-800 whitespace-nowrap">
                          {formatVND(activeBucketSumGross)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono-tabular text-emerald-800 whitespace-nowrap">
                          {activeBucketSumVat > 0 ? `-${formatVND(activeBucketSumVat)}` : '0 ₫'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono-tabular text-blue-900 whitespace-nowrap">
                          {formatVND(activeBucketSumNet)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ROW 3: Lợi nhuận trước thưởng team */}
        <div
          data-testid={`${testIdPrefix}-row-profit-before-bonus`}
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
                Lợi nhuận trước thưởng team
              </p>
              <p className="text-[11px] text-slate-500">
                = Doanh thu thuần − Chi phí dự án chưa gồm thưởng. Căn cứ tính quỹ thưởng.
              </p>
            </div>
          </div>
          <p
            data-testid={`${testIdPrefix}-profit-before-bonus`}
            className={`text-sm font-extrabold font-mono-tabular shrink-0 whitespace-nowrap text-right ${
              financials.profitBeforeBonus >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {formatVND(financials.profitBeforeBonus)}
          </p>
        </div>

        {/* ROW 4: Chi phí thưởng team */}
        <div
          data-testid={`${testIdPrefix}-row-team-bonus-cost`}
          className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-900 font-bold text-[10px] shrink-0 mt-0.5">
              4
            </span>
            <div className="min-w-0">
              <p className="font-bold text-slate-900">
                Chi phí thưởng team
              </p>
              <p className="text-[11px] text-slate-500">
                = Quỹ thưởng {formatVND(financials.teamBonusPoolAmount)}
                {financials.teamBonusPenaltyAmount > 0
                  ? ` − phạt ${formatVND(financials.teamBonusPenaltyAmount)}`
                  : ''}
                . TNCN khấu trừ khi chi, không thay thuế TNDN.
              </p>
            </div>
          </div>
          <p
            data-testid={`${testIdPrefix}-team-bonus-cost`}
            className="text-sm font-extrabold font-mono-tabular shrink-0 whitespace-nowrap text-right text-amber-800"
          >
            {financials.teamBonusCost > 0
              ? `-${formatVND(financials.teamBonusCost)}`
              : '0 ₫'}
          </p>
        </div>

        {/* ROW 5: Lợi nhuận thuần trước thuế (EBT) */}
        <div
          data-testid={`${testIdPrefix}-row-ebt`}
          className={`flex items-start justify-between gap-3 bg-slate-50/70 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-200 text-slate-800 font-bold text-[10px] shrink-0 mt-0.5">
              5
            </span>
            <div className="min-w-0">
              <p className="font-bold text-slate-900">
                Lợi nhuận thuần trước thuế (EBT)
              </p>
              <p className="text-[11px] text-slate-500">
                = Lợi nhuận trước thưởng − Chi phí thưởng team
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
                6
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
                      <span>Sửa thuế TNDN ({financials.corporateTaxRate}%) / VAT</span>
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
              7
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p
                  className={`text-xs font-extrabold uppercase tracking-wide ${
                    isPositiveNet ? 'text-emerald-950' : 'text-rose-950'
                  }`}
                >
                  Lợi nhuận Ròng Sau Thuế (Net Profit)
                </p>
                {financials.isProfitFinalized ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-extrabold uppercase">
                    ✅ LỢI NHUẬN THỰC TẾ
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-extrabold uppercase">
                    ⚠️ LỢI NHUẬN TẠM TÍNH
                  </span>
                )}
              </div>
              <p
                className={`text-[11px] mt-0.5 ${
                  isPositiveNet ? 'text-emerald-800' : 'text-rose-800'
                }`}
              >
                {financials.isProfitFinalized
                  ? '= EBT − Thuế TNDN · Đã tất toán 100% công nợ PO & hoàn ứng công trường'
                  : `= EBT − Thuế TNDN · Tạm tính do ${
                      financials.hasPendingPoPayables && financials.hasOpenSiteAdvances
                        ? `còn công nợ PO (${formatVND(financials.group1PoProjectedPayable)}) & tạm ứng CT chưa hoàn ứng (${formatVND(financials.group2SiteAdvancesOpenPaid)})`
                        : financials.hasPendingPoPayables
                        ? `còn công nợ PO chưa thanh toán (${formatVND(financials.group1PoProjectedPayable)})`
                        : `còn tạm ứng công trường chưa hoàn ứng (${formatVND(financials.group2SiteAdvancesOpenPaid)})`
                    }`}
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
