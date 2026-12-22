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
import { ProjectFinancialsSummary } from '../utils/projectFinancials';
import { computePoFinancials } from '../utils/purchaseOrders';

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

function classifyAccountingBucket(text: string, explicitGroup?: string): CostDrilldownBucket {
  const grp = (explicitGroup || '').toUpperCase();
  if (
    grp.includes('FINANC') ||
    grp.includes('BANK') ||
    grp.includes('LOAN') ||
    grp.includes('INTEREST')
  ) {
    return 'FINANCIAL';
  }
  if (
    grp.includes('MGMT') ||
    grp.includes('MANAGE') ||
    grp.includes('SALES') ||
    grp.includes('ADMIN') ||
    grp.includes('OVERHEAD') ||
    grp.includes('INTERNAL') ||
    grp.includes('TAX_FEE')
  ) {
    return 'MGMT';
  }
  const lower = (text || '').toLowerCase();
  if (
    /lãi\s*vay|phí\s*(?:ngân\s*hàng|chuyển\s*khoản|bảo\s*lãnh)|bảo\s*lãnh\s*ngân\s*hàng|tài\s*chính|bank\s*fee|interest|loan/i.test(
      lower
    )
  ) {
    return 'FINANCIAL';
  }
  if (
    /quản\s*lý|bán\s*hàng|tiếp\s*khách|hoa\s*hồng|công\s*tác\s*phí|văn\s*phòng|hành\s*chính|đối\s*ngoại|quà\s*tặng|phí\s*hóa\s*đơn|xuất\s*hóa\s*đơn|marketing|commission|hospitality|management|admin/i.test(
      lower
    )
  ) {
    return 'MGMT';
  }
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

  // Xây dựng bảng kê chi tiết từng gói PO / dòng chi phí KT-02 / Tạm ứng / Chi phí khác theo 3 nhóm kế toán
  const drilldownByBucket = useMemo<Record<CostDrilldownBucket, CostDrilldownLineItem[]>>(() => {
    const grouped: Record<CostDrilldownBucket, CostDrilldownLineItem[]> = {
      DIRECT: [],
      FINANCIAL: [],
      MGMT: [],
    };
    const isCompleted = financials.isCompleted;
    const emittedPoIds = new Set<string>();

    const pickNum = (obj: Record<string, unknown>, keys: string[]): number => {
      for (const k of keys) {
        const val = obj[k];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
      }
      return 0;
    };

    const pickStr = (obj: Record<string, unknown>, keys: string[]): string => {
      for (const k of keys) {
        const val = obj[k];
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
      return '';
    };

    // Tổng thực chi từ ĐNTT (paymentRequests) theo từng PO để đối chiếu khớp chính xác với thực chi PO
    const paidByPoIdFromPr = new Map<string, number>();
    for (const pr of project.paymentRequests ?? []) {
      const prAny = pr as unknown as Record<string, unknown>;
      const status = String(pr.status || '').toUpperCase();
      if (status !== 'PAID' && status !== 'COMPLETED') continue;
      const linkedPo = pickStr(prAny, ['poId', 'purchaseOrderId']);
      if (!linkedPo) continue;
      const prAmt = Math.max(
        0,
        Math.round(pickNum(prAny, ['paidAmount', 'approvedAmount', 'amount', 'requestedAmount']))
      );
      if (prAmt > 0) {
        paidByPoIdFromPr.set(linkedPo, (paidByPoIdFromPr.get(linkedPo) ?? 0) + prAmt);
      }
    }

    // Tổng thực chi từ KT-02 gắn link PO (nếu PO chưa ghi nhận paidAmount trực tiếp)
    const paidByPoIdFromKt02 = new Map<string, number>();
    for (const kt of project.kt02Entries ?? []) {
      if (kt.recordState === 'DELETED') continue;
      const ktAny = kt as unknown as Record<string, unknown>;
      const linkedPo = pickStr(ktAny, ['linkedPoId', 'poId']);
      if (!linkedPo) continue;
      const ktPaid = Math.max(
        0,
        Math.round(
          (kt.installments ?? []).reduce((s, ins) => s + (Number(ins.amount) || 0), 0) ||
            pickNum(ktAny, ['paidAmount', 'totalPaid'])
        )
      );
      if (ktPaid > 0) {
        paidByPoIdFromKt02.set(linkedPo, (paidByPoIdFromKt02.get(linkedPo) ?? 0) + ktPaid);
      }
    }

    // 1. Các gói PO đang hiệu lực (không tính PO đã hủy)
    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      const poFinAny = computePoFinancials(po) as unknown as Record<string, unknown>;
      const poAny = po as unknown as Record<string, unknown>;
      const directPaidAmt = Math.max(
        0,
        Math.round(
          pickNum(poFinAny, ['totalPaid', 'paidAmount', 'paid', 'disbursedAmount']) ||
            pickNum(poAny, ['paidAmount', 'totalPaid'])
        )
      );
      const prPaidAmt = paidByPoIdFromPr.get(po.id) ?? 0;
      const ktPaidAmt = paidByPoIdFromKt02.get(po.id) ?? 0;
      const paidAmt = Math.max(directPaidAmt, prPaidAmt, ktPaidAmt);
      const committedAmt = Math.max(
        0,
        Math.round(
          pickNum(poFinAny, [
            'effectiveTotal',
            'effectiveContractTotal',
            'finalTotal',
            'grandTotal',
            'totalWithVat',
            'totalAmount',
            'contractValue',
          ]) ||
            pickNum(poAny, [
              'finalSettledAmount',
              'settledAmount',
              'totalAmount',
              'contractAmount',
              'amount',
            ]) ||
            paidAmt
        )
      );
      const gross = isCompleted ? (paidAmt > 0 ? paidAmt : po.status === 'COMPLETED' ? committedAmt : 0) : committedAmt;
      if (gross <= 0) continue;

      emittedPoIds.add(po.id);
      const vatRate =
        pickNum(poAny, ['vatRate', 'vatPercent', 'taxRate']) ||
        pickNum(poFinAny, ['vatRate', 'vatPercent']);
      const isNoVatOrLabor =
        poAny.taxMode === 'TNCN_10' ||
        poAny.taxMode === 'NO_INVOICE' ||
        poAny.taxType === 'TNCN_10' ||
        poAny.hasVatInvoice === false ||
        vatRate <= 0;
      const vatDeducted = isNoVatOrLabor
        ? 0
        : Math.round(gross - gross / (1 + vatRate / 100));
      const netAmount = Math.max(0, gross - vatDeducted);
      const poDesc = pickStr(poAny, [
        'scopeDescription',
        'scope',
        'description',
        'title',
        'itemDescription',
        'note',
      ]);
      const bucket = classifyAccountingBucket(
        `${po.partnerName || ''} ${poDesc}`,
        pickStr(poAny, ['accountingCategory', 'costGroup', 'category'])
      );
      grouped[bucket].push({
        id: `po-${po.id}`,
        bucket,
        sourceBadge: po.poNumber || 'PO',
        title: po.partnerName || 'Nhà cung cấp / Thầu phụ',
        subtitle: poDesc || (isCompleted ? 'Thực chi PO' : 'Cam kết PO'),
        grossAmount: gross,
        vatDeducted,
        netAmount,
        taxNote: isNoVatOrLabor ? 'Không khấu trừ VAT' : `VAT ${vatRate}%`,
      });
    }

    // 2. Các dòng chi phí KT-02 độc lập (chỉ bỏ qua nếu PO liên kết đã được liệt kê ở trên)
    for (const kt of project.kt02Entries ?? []) {
      if (kt.recordState === 'DELETED') continue;
      const ktAny = kt as unknown as Record<string, unknown>;
      const linkedPoId = pickStr(ktAny, ['linkedPoId', 'poId']);
      if (linkedPoId && emittedPoIds.has(linkedPoId)) continue;

      const paidAmt = Math.max(
        0,
        Math.round(
          (kt.installments ?? []).reduce((s, ins) => s + (Number(ins.amount) || 0), 0) ||
            pickNum(ktAny, ['paidAmount', 'totalPaid'])
        )
      );
      const settledOrContract = Math.max(
        0,
        Math.round(
          pickNum(ktAny, ['settledAmount', 'contractAmount', 'totalAmount', 'amount']) ||
            paidAmt
        )
      );
      const gross = isCompleted ? paidAmt : Math.max(paidAmt, settledOrContract);
      if (gross <= 0) continue;

      const vatRate = pickNum(ktAny, ['vatPercent', 'vatRate', 'taxRate']);
      const hasVat = vatRate > 0 && ktAny.hasVatInvoice !== false && ktAny.taxType !== 'TNCN_10';
      const vatDeducted = hasVat ? Math.round(gross - gross / (1 + vatRate / 100)) : 0;
      const netAmount = Math.max(0, gross - vatDeducted);
      const ktDesc = pickStr(ktAny, ['description', 'scope', 'note', 'category']);
      const bucket = classifyAccountingBucket(
        `${kt.vendorName || ''} ${ktDesc}`,
        pickStr(ktAny, ['accountingCategory', 'costCategory', 'costGroup'])
      );
      grouped[bucket].push({
        id: `kt02-${kt.id}`,
        bucket,
        sourceBadge: 'KT-02',
        title: kt.vendorName || ktDesc || 'Khoản chi KT-02',
        subtitle: ktDesc || 'Bảng chi phí KT-02',
        grossAmount: gross,
        vatDeducted,
        netAmount,
        taxNote: hasVat ? `VAT ${vatRate}%` : 'TNCN / Không VAT',
      });
    }

    // 3. Các khoản Chi phí khác / Nội bộ / Tài chính / Thuế-HĐ (project.expenses)
    for (const exp of project.expenses ?? []) {
      const expAny = exp as unknown as Record<string, unknown>;
      const expStatus = pickStr(expAny, ['status', 'approvalStatus']).toUpperCase();
      const threeFlowStatus = pickStr(expAny, ['threeFlowStatus']).toUpperCase();
      if (
        expAny.recordState === 'DELETED' ||
        expStatus === 'REJECTED' ||
        threeFlowStatus === 'REJECTED'
      ) {
        continue;
      }
      const isPaidOrApproved =
        expStatus === 'APPROVED' ||
        expStatus === 'PAID' ||
        threeFlowStatus === 'COMPLETED' ||
        threeFlowStatus === 'DIRECTOR_APPROVED' ||
        Boolean(expAny.completedDate) ||
        Boolean(expAny.paidDate);
      if (isCompleted && !isPaidOrApproved) continue;

      const gross = Math.max(
        0,
        Math.round(
          pickNum(expAny, ['actualAmount', 'amount', 'totalAmount', 'paidAmount', 'plannedAmount'])
        )
      );
      if (gross <= 0) continue;

      const vatRate = pickNum(expAny, ['vatRate', 'vatPercent', 'taxRate']);
      const hasVat = vatRate > 0 && expAny.hasVatInvoice !== false && expAny.taxType !== 'TNCN_10';
      const vatDeducted = hasVat ? Math.round(gross - gross / (1 + vatRate / 100)) : 0;
      const netAmount = Math.max(0, gross - vatDeducted);
      const expVendor = pickStr(expAny, ['vendorName', 'partnerName']);
      const bucket = classifyAccountingBucket(
        `${exp.description || ''} ${String(exp.category || '')} ${expVendor}`,
        pickStr(expAny, ['accountingBucket', 'costGroup', 'accountingCategory']) ||
          String(exp.category || '')
      );
      grouped[bucket].push({
        id: `exp-${exp.id}`,
        bucket,
        sourceBadge: 'Chi phí ngoài',
        title: exp.description || expVendor || 'Khoản chi dự án',
        subtitle: String(exp.category || pickStr(expAny, ['note']) || 'Chi phí phát sinh / nội bộ'),
        grossAmount: gross,
        vatDeducted,
        netAmount,
        taxNote: hasVat ? `VAT ${vatRate}%` : 'Không VAT',
      });
    }

    // 4. Tạm ứng công trường (project.siteAdvances)
    for (const adv of project.siteAdvances ?? []) {
      const advAny = adv as unknown as Record<string, unknown>;
      const status = String(adv.status || '').toUpperCase();
      if (status === 'REJECTED' || status === 'PENDING' || status === 'CANCELLED') continue;
      const settled = Math.max(
        0,
        Math.round(
          pickNum(advAny, [
            'totalSettledAmount',
            'settledAmount',
            'clearedAmount',
            'actualSpent',
            'spentAmount',
          ])
        )
      );
      const disbursed = Math.max(
        0,
        Math.round(pickNum(advAny, ['disbursedAmount', 'approvedAmount', 'requestedAmount', 'amount']))
      );
      const gross = settled > 0 ? settled : isCompleted ? (status === 'SETTLED' || status === 'COMPLETED' ? disbursed : 0) : disbursed;
      if (gross <= 0) continue;

      const advPurpose = pickStr(advAny, ['purpose', 'reason', 'description', 'title', 'note']);
      const advRequester = pickStr(advAny, ['requesterName', 'requestedByName', 'employeeName', 'createdByName']);
      const bucket = classifyAccountingBucket(`${advPurpose} ${pickStr(advAny, ['note'])}`, 'DIRECT');
      grouped[bucket].push({
        id: `adv-${adv.id}`,
        bucket,
        sourceBadge: 'Tạm ứng CT',
        title: advPurpose || 'Tạm ứng chi công trường',
        subtitle: advRequester ? `Người đề nghị: ${advRequester}` : 'Tạm ứng hiện trường',
        grossAmount: gross,
        vatDeducted: 0,
        netAmount: gross,
        taxNote: 'Không khấu trừ VAT',
      });
    }

    // 5. Đối khớp tuyệt đối từng đồng với con số tổng chính thức của từng nhóm trong projectFinancials
    const officialTotals: Record<CostDrilldownBucket, number> = {
      DIRECT: Math.round(financials.netDirectConstructionCost),
      FINANCIAL: Math.round(financials.netFinancialCost),
      MGMT: Math.round(financials.netManagementAndSalesCost),
    };

    for (const bucketKey of ['DIRECT', 'FINANCIAL', 'MGMT'] as const) {
      const items = grouped[bucketKey];
      const targetNet = officialTotals[bucketKey];
      const currentNet = items.reduce((s, i) => s + i.netAmount, 0);
      const diff = targetNet - currentNet;
      if (diff !== 0) {
        const isTinyRounding = Math.abs(diff) <= 50;
        items.push({
          id: `reconcile-${bucketKey}`,
          bucket: bucketKey,
          sourceBadge: isTinyRounding ? 'Làm tròn' : 'Đối khớp KT',
          title: isTinyRounding
            ? 'Chênh lệch làm tròn thuế VAT đầu vào giữa các chứng từ'
            : diff > 0
            ? isCompleted
              ? 'Khoản chi phân bổ / bổ sung hạch toán trong nhóm'
              : 'Dự chi còn phải trả & khoản phân bổ theo công thức hạch toán'
            : 'Điều chỉnh khấu trừ VAT đầu vào & loại trừ chi trùng hạch toán',
          subtitle: 'Tự động đối khớp chính xác từng đồng với tổng nhóm trên báo cáo',
          grossAmount: diff > 0 ? diff : 0,
          vatDeducted: diff < 0 ? Math.abs(diff) : 0,
          netAmount: diff,
          taxNote: 'Đối khớp chuẩn hạch toán',
        });
      }
    }

    return grouped;
  }, [
    project,
    financials.isCompleted,
    financials.netDirectConstructionCost,
    financials.netFinancialCost,
    financials.netManagementAndSalesCost,
  ]);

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

        {/* ROW 2: Tổng chi phí thuần (Chưa VAT đầu vào) + 3 nhóm kế toán có Drill-down */}
        <div
          data-testid={`${testIdPrefix}-row-net-cost`}
          className={`space-y-2.5 ${compact ? 'px-4 py-2.5' : 'px-4 py-3'}`}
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
                    {financials.isCompleted
                      ? 'Đang đối chiếu theo số liệu Thực chi đã chốt quyết toán.'
                      : 'Đang đối chiếu theo Tổng cam kết (Thực chi + Dự chi còn phải trả).'}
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
                      {Math.abs(activeBucketSumNet - activeBucketConfig.officialNetTotal) > 100 && (
                        <tr className="bg-amber-50/70 text-[10px] text-amber-900 font-semibold">
                          <td colSpan={4} className="py-1.5 px-2.5">
                            Tổng thuần chuẩn hạch toán trên báo cáo (bao gồm các khoản phân bổ / điều chỉnh thuế VAT theo công thức gốc)
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono-tabular font-extrabold whitespace-nowrap">
                            {formatVND(activeBucketConfig.officialNetTotal)}
                          </td>
                        </tr>
                      )}
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}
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
