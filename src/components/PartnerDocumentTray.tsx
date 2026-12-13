import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderOpen,
  Phone,
  Plus,
  Receipt,
  ShieldCheck,
  User,
} from 'lucide-react';
import type {
  PaymentRequest,
  Project,
  PurchaseOrder,
} from '../types/nikkoh';
import {
  computePoFinancials,
  getEffectiveContractReviewStatus,
} from '../utils/purchaseOrders';
import {
  getMissingInfoLabel,
  getPoMissingFields,
  getPoSupplementNote,
  getPoSupplementRequestedBy,
  groupPartnerPosAndDocs,
  isPoNeedsSupplement,
  MissingInfoFieldKey,
  resolveThreeStepProgress,
  ThreeStepState,
} from '../utils/poProposalWorkflow';

const fmtVnd = (n: number) =>
  `${new Intl.NumberFormat('vi-VN').format(Math.round(n || 0))} ₫`;

function stepChipCls(state: ThreeStepState): string {
  switch (state) {
    case 'done':
      return 'border-emerald-300 bg-emerald-50 text-emerald-800 font-bold';
    case 'active':
      return 'border-amber-300 bg-amber-50 text-amber-900 font-bold';
    case 'warning':
      return 'border-rose-300 bg-rose-50 text-rose-800 font-bold';
    case 'na':
      return 'border-slate-200 bg-slate-100 text-slate-400 line-through';
    default:
      return 'border-slate-200 bg-white text-slate-500';
  }
}

function statusTextCls(
  tone: 'emerald' | 'amber' | 'rose' | 'sky' | 'slate'
): string {
  switch (tone) {
    case 'emerald':
      return 'text-emerald-700';
    case 'amber':
      return 'text-amber-700';
    case 'rose':
      return 'text-rose-700 font-semibold';
    case 'sky':
      return 'text-sky-700';
    default:
      return 'text-slate-500';
  }
}

export function formatStampDateVN(rawDate?: string | null): string | null {
  if (!rawDate) return null;
  const trimmed = String(rawDate).trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export interface PaymentStatusStampProps {
  mode: 'PAID_FULL' | 'PARTIAL';
  paidDate?: string | null;
  paidCount?: number;
  totalCount?: number;
  customLabel?: string;
  testId?: string;
}

export const PaymentStatusStamp: React.FC<PaymentStatusStampProps> = ({
  mode,
  paidDate,
  paidCount,
  totalCount,
  customLabel,
  testId,
}) => {
  const formattedDate = formatStampDateVN(paidDate);

  if (mode === 'PAID_FULL') {
    return (
      <div className="inline-flex flex-col items-start gap-0.5 pt-0.5">
        <span
          data-testid={testId}
          className="inline-block border-2 border-red-600 text-red-600 font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-sm -rotate-2 bg-red-50/60 text-[10px] leading-tight select-none shadow-2xs"
        >
          {customLabel || 'ĐÃ THANH TOÁN'}
        </span>
        {formattedDate && (
          <span className="text-[10px] font-mono-tabular font-medium text-red-700/80 pl-0.5">
            Ngày chi: {formattedDate}
          </span>
        )}
      </div>
    );
  }

  const partialLabel =
    customLabel ||
    (paidCount && paidCount > 1 && totalCount && totalCount > paidCount
      ? `ĐÃ TT ${paidCount}/${totalCount} ĐỢT`
      : 'ĐÃ TẠM ỨNG / ĐÃ TT ĐỢT 1');

  return (
    <div className="inline-flex flex-col items-start gap-0.5 pt-0.5">
      <span
        data-testid={testId}
        className="inline-block border-2 border-amber-600 text-amber-700 font-bold uppercase tracking-wider px-2 py-0.5 rounded-sm -rotate-1 bg-amber-50/70 text-[10px] leading-tight select-none"
      >
        {partialLabel}
      </span>
      {formattedDate && (
        <span className="text-[10px] font-mono-tabular font-medium text-amber-800/80 pl-0.5">
          Ngày chi: {formattedDate}
        </span>
      )}
    </div>
  );
};

interface ThreeStepPoProgressProps {
  po: PurchaseOrder | null | undefined;
  paymentRequests: PaymentRequest[];
  overrideStatusText?: string;
  forceFullPaid?: boolean;
  forcePartialPaid?: boolean;
  fallbackPaidDate?: string | null;
  stampTestId?: string;
}

export const ThreeStepPoProgress: React.FC<ThreeStepPoProgressProps> = ({
  po,
  paymentRequests,
  overrideStatusText,
  forceFullPaid,
  forcePartialPaid,
  fallbackPaidDate,
  stampTestId,
}) => {
  const prog = useMemo(
    () => resolveThreeStepProgress(po, paymentRequests),
    [po, paymentRequests]
  );

  const paymentStamp = useMemo(() => {
    const poReqs = po ? paymentRequests.filter((r) => r.poId === po.id) : [];
    const paidDntts = poReqs.filter((r) => r.status === 'PAID');
    const paidInstallments = (po?.installments ?? []).filter((i) => i.isPaid);
    const totalInstallments = po?.installments?.length ?? 0;

    const allInstallmentsPaid =
      totalInstallments > 0 && paidInstallments.length === totalInstallments;
    const isPaidFromAdvanceDone = Boolean(
      po?.isPaidFromAdvance && po?.status === 'COMPLETED'
    );
    const isOverrideFullPaid =
      Boolean(forceFullPaid) ||
      overrideStatusText === 'Đã thanh toán 100%' ||
      prog.statusText === 'Đã thanh toán hoàn tất';

    const latestPaidDate =
      [...paidDntts]
        .reverse()
        .map((r) => r.paidDate || r.paidAt)
        .find(Boolean) ||
      [...paidInstallments]
        .reverse()
        .map((i) => i.paidDate)
        .find(Boolean) ||
      fallbackPaidDate ||
      (isPaidFromAdvanceDone ? po?.completedAt || po?.poDate : undefined);

    if (allInstallmentsPaid || isPaidFromAdvanceDone || isOverrideFullPaid) {
      return {
        mode: 'PAID_FULL' as const,
        paidDate: latestPaidDate,
        paidCount: Math.max(paidInstallments.length, paidDntts.length),
        totalCount: totalInstallments,
      };
    }

    const paidCount = Math.max(paidInstallments.length, paidDntts.length);
    if (paidCount > 0 || forcePartialPaid) {
      return {
        mode: 'PARTIAL' as const,
        paidDate: latestPaidDate,
        paidCount: paidCount || 1,
        totalCount: totalInstallments,
      };
    }

    return null;
  }, [
    po,
    paymentRequests,
    forceFullPaid,
    forcePartialPaid,
    fallbackPaidDate,
    overrideStatusText,
    prog.statusText,
  ]);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <span className={`inline-flex items-center rounded border px-1.5 py-0.5 ${stepChipCls(prog.poState)}`}>
          {prog.poState === 'done' ? '✓ ' : prog.poState === 'warning' ? '! ' : ''}
          PO
        </span>
        <ArrowRight className="h-3 w-3 text-slate-300 shrink-0" />
        <span className={`inline-flex items-center rounded border px-1.5 py-0.5 ${stepChipCls(prog.contractState)}`}>
          {prog.contractState === 'done'
            ? '✓ '
            : prog.contractState === 'warning'
            ? '! '
            : ''}
          {prog.contractLabel}
        </span>
        <ArrowRight className="h-3 w-3 text-slate-300 shrink-0" />
        <span className={`inline-flex items-center rounded border px-1.5 py-0.5 ${stepChipCls(prog.dnttState)}`}>
          {prog.dnttState === 'done'
            ? '✓ '
            : prog.dnttState === 'warning'
            ? '! '
            : ''}
          ĐNTT
        </span>
      </div>
      {paymentStamp ? (
        <PaymentStatusStamp
          mode={paymentStamp.mode}
          paidDate={paymentStamp.paidDate}
          paidCount={paymentStamp.paidCount}
          totalCount={paymentStamp.totalCount}
          testId={stampTestId}
        />
      ) : (
        <div className={`text-[11px] leading-snug ${statusTextCls(prog.statusTone)}`}>
          {overrideStatusText || prog.statusText}
        </div>
      )}
    </div>
  );
};

interface PartnerDocumentTrayProps {
  project: Project;
  primaryPo?: PurchaseOrder | null;
  linkedContractorId?: string | null;
  partnerName?: string;
  contactPerson?: string;
  contactPhone?: string;
  contractTotalOverride?: number;
  paidTotalOverride?: number;
  warrantyRetentionOverride?: number;
  canManagePo?: boolean;
  canRequestMissingInfo?: boolean;
  canSupplementMissingInfo?: boolean;
  onOpenWorkspace?: (
    po: PurchaseOrder,
    tab: 'PO' | 'CONTRACT' | 'DNTT',
    installmentId?: string
  ) => void;
  onCreateAddendumPo?: (basePo: PurchaseOrder) => void;
  onCreateContractAddendum?: (basePo: PurchaseOrder) => void;
  onCreateNewDntt?: (basePo: PurchaseOrder) => void;
  onRequestMissingInfo?: (po: PurchaseOrder) => void;
  onOpenSupplementModal?: (po: PurchaseOrder) => void;
  extraActions?: React.ReactNode;
}

export const PartnerDocumentTray: React.FC<PartnerDocumentTrayProps> = ({
  project,
  primaryPo,
  linkedContractorId,
  partnerName,
  contactPerson,
  contactPhone,
  contractTotalOverride,
  paidTotalOverride,
  warrantyRetentionOverride,
  canManagePo = false,
  canRequestMissingInfo = false,
  canSupplementMissingInfo = false,
  onOpenWorkspace,
  onCreateAddendumPo,
  onCreateContractAddendum,
  onCreateNewDntt,
  onRequestMissingInfo,
  onOpenSupplementModal,
  extraActions,
}) => {
  const grouped = useMemo(
    () =>
      groupPartnerPosAndDocs(project, {
        primaryPoId: primaryPo?.id ?? null,
        linkedContractorId: linkedContractorId ?? primaryPo?.linkedContractorId ?? null,
        partnerName: partnerName ?? primaryPo?.partnerName ?? null,
      }),
    [project, primaryPo, linkedContractorId, partnerName]
  );

  const mainPo = primaryPo ?? grouped.pos[0] ?? null;
  const mainFin = mainPo ? computePoFinancials(mainPo) : null;
  const isLabor = mainPo?.partnerType === 'LABOR';

  const totalValue =
    contractTotalOverride !== undefined
      ? contractTotalOverride
      : grouped.pos.reduce((s, p) => s + computePoFinancials(p).totalAmount, 0);

  const paidValue =
    paidTotalOverride !== undefined
      ? paidTotalOverride
      : grouped.pos.reduce(
          (s, p) =>
            s +
            (p.installments ?? [])
              .filter((i) => i.isPaid)
              .reduce((is, i) => is + (i.amount || 0), 0),
          0
        );

  const remainingValue = Math.max(0, totalValue - paidValue);

  const warrantyRetention =
    warrantyRetentionOverride !== undefined
      ? warrantyRetentionOverride
      : mainPo && mainPo.warrantyMode === 'RETENTION'
      ? Math.round((totalValue * (mainPo.warrantyRetentionPercent || 5)) / 100)
      : 0;

  const displayContact = contactPerson || mainPo?.partnerAttention || mainPo?.partnerRepName || '—';
  const displayPhone = contactPhone || mainPo?.partnerMobile || '—';

  const needsSupplement = isPoNeedsSupplement(mainPo);
  const missingFields = getPoMissingFields(mainPo);
  const supplementNote = getPoSupplementNote(mainPo);
  const supplementRequestedBy = getPoSupplementRequestedBy(mainPo);

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/90 p-3 sm:p-4">
      {/* Missing-Info Alert Banner */}
      {needsSupplement && mainPo && (
        <div className="flex flex-col gap-2 rounded-xl border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-xs text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 text-orange-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-bold">
                ⚠️ Purchasing yêu cầu bổ sung ({missingFields.length} mục) — {supplementRequestedBy}:
              </div>
              <div className="mt-0.5 text-rose-800">
                {missingFields
                  .map((k) => getMissingInfoLabel(k as MissingInfoFieldKey))
                  .join(' · ')}
              </div>
              {supplementNote && (
                <div className="mt-0.5 italic text-rose-700">“{supplementNote}”</div>
              )}
            </div>
          </div>
          {canSupplementMissingInfo && onOpenSupplementModal && (
            <button
              type="button"
              onClick={() => onOpenSupplementModal(mainPo)}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-rose-700"
            >
              Bổ sung thông tin ngay
            </button>
          )}
        </div>
      )}

      {/* Summary Strip */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
          {isLabor && mainPo ? (
            (() => {
              const grossVal = mainPo.laborTotalGross ?? mainFin?.totalAmount ?? totalValue;
              const isExempt =
                grossVal < 5_000_000 ||
                (typeof mainPo.laborTncnTax === 'number' && mainPo.laborTncnTax === 0);
              const netVal =
                mainPo.laborTotalNet ??
                (isExempt ? grossVal : Math.round(grossVal * 0.9));
              const taxVal =
                mainPo.laborTncnTax ?? (isExempt ? 0 : Math.max(0, grossVal - netVal));
              return (
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-500">
                    {isExempt
                      ? 'Nhân công (Miễn TNCN < 5 triệu — 0%)'
                      : 'Nhân công (Net / Thuế TNCN 10% / Gross)'}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold text-slate-900">
                    <span className="whitespace-nowrap">
                      Net:{' '}
                      <strong className="text-slate-900">{fmtVnd(netVal)}</strong>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="whitespace-nowrap">
                      TNCN:{' '}
                      <strong className="text-amber-700">{fmtVnd(taxVal)}</strong>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="whitespace-nowrap">
                      Gross:{' '}
                      <strong className="text-emerald-700">{fmtVnd(grossVal)}</strong>
                    </span>
                  </div>
                </div>
              );
            })()
          ) : (
            <div>
              <div className="text-[11px] text-slate-500">Tổng giá trị PO / HĐ</div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-slate-900">
                {fmtVnd(totalValue)}
              </div>
            </div>
          )}

          <div>
            <div className="text-[11px] text-slate-500">Đã chi / Còn lại</div>
            <div className="mt-0.5 whitespace-nowrap font-bold">
              <span className="text-emerald-700">{fmtVnd(paidValue)}</span>
              <span className="mx-1 text-slate-300">/</span>
              <span className="text-slate-800">{fmtVnd(remainingValue)}</span>
            </div>
          </div>

          <div className="flex flex-col justify-center gap-0.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 min-w-0">
              <User className="h-3 w-3 text-slate-400 shrink-0" />
              <span className="truncate font-medium">{displayContact}</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 min-w-0">
              <Phone className="h-3 w-3 text-slate-400 shrink-0" />
              <span className="truncate">{displayPhone}</span>
            </div>
          </div>

          {warrantyRetention > 0 && !isLabor && (
            <div>
              <div className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <ShieldCheck className="h-3 w-3 text-sky-600" />
                Giữ lại BH ({mainPo?.warrantyRetentionPercent || 5}%)
              </div>
              <div className="mt-0.5 whitespace-nowrap font-semibold text-sky-800">
                {fmtVnd(warrantyRetention)}
              </div>
            </div>
          )}
        </div>

        {/* Role Actions */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          {mainPo && onOpenWorkspace && (
            <button
              type="button"
              onClick={() => onOpenWorkspace(mainPo, 'PO')}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800"
            >
              <FolderOpen className="h-3.5 w-3.5 text-amber-300" />
              Mở Hồ sơ 3-trong-1
            </button>
          )}

          {mainPo &&
            canRequestMissingInfo &&
            mainPo.status === 'DRAFT' &&
            onRequestMissingInfo && (
              <button
                type="button"
                onClick={() => onRequestMissingInfo(mainPo)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Yêu cầu bổ sung TT
              </button>
            )}

          {mainPo &&
            needsSupplement &&
            canSupplementMissingInfo &&
            onOpenSupplementModal && (
              <button
                type="button"
                onClick={() => onOpenSupplementModal(mainPo)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-amber-600"
              >
                Bổ sung thông tin ngay
              </button>
            )}

          {extraActions}
        </div>
      </div>

      {/* 3 Horizontal Colored Document Columns */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Column 1: Yellow — PO */}
        <div className="flex flex-col rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-amber-200/80 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
              <FileText className="h-4 w-4 text-amber-600" />
              PO (Đơn đặt hàng)
            </div>
            <span className="rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
              {grouped.pos.length}
            </span>
          </div>

          <div className="flex-1 space-y-2">
            {grouped.pos.length === 0 ? (
              <div className="rounded-lg border border-dashed border-amber-300 bg-white/60 p-3 text-center text-[11px] text-amber-800">
                Chưa có Đơn đặt hàng (PO) liên kết
              </div>
            ) : (
              grouped.pos.map((po) => {
                const fin = computePoFinancials(po);
                const quoteUrl = po.quotationFileUrl || po.refAttachmentUrl;
                const quoteName = po.quotationFileName || po.refAttachmentName;
                return (
                  <div
                    key={po.id}
                    className="rounded-lg border border-amber-200 bg-white p-2.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-900">
                          {po.poNumber}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {po.isAddendum ? 'PO phát sinh' : 'PO gốc'} ·{' '}
                          {po.status === 'COMPLETED' ? 'Đã hoàn tất' : 'Bản nháp'}
                        </div>
                      </div>
                      <span className="shrink-0 font-bold text-amber-900">
                        {fmtVnd(fin.totalAmount)}
                      </span>
                    </div>
                    {quoteUrl && (
                      <a
                        href={quoteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1.5 inline-flex max-w-full items-center gap-1 truncate text-[11px] text-sky-700 hover:underline"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          Báo giá: {quoteName || 'Xem file đính kèm'}
                        </span>
                      </a>
                    )}
                    {onOpenWorkspace && (
                      <div className="mt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenWorkspace(po, 'PO')}
                          className="w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                        >
                          Xem / Sửa / PDF
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {canManagePo && mainPo && onCreateAddendumPo && (
            <button
              type="button"
              onClick={() => onCreateAddendumPo(mainPo)}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-amber-400 bg-white/80 px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
            >
              <Plus className="h-3.5 w-3.5" /> Thêm PO phát sinh
            </button>
          )}
        </div>

        {/* Column 2: Blue — Contract & Addenda */}
        <div className="flex flex-col rounded-xl border border-sky-200 bg-sky-50/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-sky-200/80 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-sky-950">
              <FileCheck2 className="h-4 w-4 text-sky-600" />
              Hợp đồng &amp; Phụ lục
            </div>
            <span className="rounded bg-sky-200/70 px-1.5 py-0.5 text-[10px] font-bold text-sky-900">
              {grouped.contracts.length}
            </span>
          </div>

          <div className="flex-1 space-y-2">
            {grouped.contracts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-sky-300 bg-white/60 p-3 text-center text-[11px] text-sky-800">
                {mainPo && mainPo.partnerType !== 'LABOR'
                  ? 'Không bắt buộc lập HĐTC (<= 5.000.000 ₫)'
                  : 'Chưa có Hợp đồng liên kết'}
              </div>
            ) : (
              grouped.contracts.map((po) => {
                const fin = computePoFinancials(po);
                const rev = getEffectiveContractReviewStatus(po);
                const typeLabel =
                  po.partnerType === 'LABOR'
                    ? 'HĐGKTG (11 trang)'
                    : po.isAddendum
                    ? 'Phụ lục HĐ'
                    : 'HĐTC';
                const statusLabel =
                  rev === 'APPROVED_FOR_PRINT'
                    ? 'Đã duyệt in'
                    : rev === 'RETURNED_TO_PURCHASING'
                    ? 'KT trả lại'
                    : po.contractStatus === 'COMPLETED' || rev === 'PENDING_ACCOUNTANT'
                    ? 'Đã gửi KT'
                    : 'Bản nháp';
                return (
                  <div
                    key={po.id}
                    className="rounded-lg border border-sky-200 bg-white p-2.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-900">
                          {po.contractNumber || po.poNumber}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {typeLabel} · {statusLabel}
                        </div>
                      </div>
                      <span className="shrink-0 font-bold text-sky-900">
                        {fmtVnd(fin.totalAmount)}
                      </span>
                    </div>
                    {onOpenWorkspace && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => onOpenWorkspace(po, 'CONTRACT')}
                          className="w-full rounded-md border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-bold text-sky-900 hover:bg-sky-100"
                        >
                          Xem / PDF sạch
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {canManagePo && mainPo && onCreateContractAddendum && (
            <button
              type="button"
              onClick={() => onCreateContractAddendum(mainPo)}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-sky-400 bg-white/80 px-2.5 py-1.5 text-[11px] font-bold text-sky-900 hover:bg-sky-100"
            >
              <Plus className="h-3.5 w-3.5" /> Lập Phụ lục Hợp đồng
            </button>
          )}
        </div>

        {/* Column 3: Orange — ĐNTT */}
        <div className="flex flex-col rounded-xl border border-orange-200 bg-orange-50/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-orange-200/80 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-orange-950">
              <Receipt className="h-4 w-4 text-orange-600" />
              ĐNTT (Đề nghị thanh toán)
            </div>
            <span className="rounded bg-orange-200/70 px-1.5 py-0.5 text-[10px] font-bold text-orange-900">
              {grouped.paymentRequests.length}
            </span>
          </div>

          <div className="flex-1 space-y-2">
            {grouped.paymentRequests.length === 0 ? (
              <div className="rounded-lg border border-dashed border-orange-300 bg-white/60 p-3 text-center text-[11px] text-orange-800">
                {mainPo?.isPaidFromAdvance
                  ? 'Đã chi từ tạm ứng công trường'
                  : 'Chưa có phiếu ĐNTT nào'}
              </div>
            ) : (
              grouped.paymentRequests.map((req) => {
                const targetPo =
                  grouped.pos.find((p) => p.id === req.poId) ?? mainPo;
                const isPaid = req.status === 'PAID';
                const isApprovedWaitingPay =
                  req.status === 'APPROVED_WAITING_PAYMENT' ||
                  Boolean(req.directorApproval && !isPaid);
                const isDone = req.status === 'COMPLETED' || isApprovedWaitingPay;
                return (
                  <div
                    key={req.id}
                    className="rounded-lg border border-orange-200 bg-white p-2.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-900">
                          {req.requestNumber || req.installmentLabel}
                        </div>
                        <div className="text-[11px]">
                          <span
                            className={
                              isPaid
                                ? 'font-semibold text-emerald-700'
                                : isDone
                                ? 'font-semibold text-sky-700'
                                : 'text-amber-700'
                            }
                          >
                            {isPaid
                              ? '✓ Đã chi tiền'
                              : isApprovedWaitingPay
                              ? 'APPROVED · Chờ KT chi'
                              : isDone
                              ? 'Chờ Giám đốc duyệt'
                              : 'Bản nháp'}
                          </span>
                        </div>
                      </div>
                      <span className="shrink-0 font-bold text-orange-900">
                        {fmtVnd(req.actualPaymentAmount || req.requestedAmount)}
                      </span>
                    </div>
                    {targetPo && onOpenWorkspace && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWorkspace(targetPo, 'DNTT', req.installmentId)
                          }
                          className="w-full rounded-md border border-orange-300 bg-orange-50 px-2 py-1 text-[11px] font-bold text-orange-900 hover:bg-orange-100"
                        >
                          Xem / PDF
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {mainPo && !mainPo.isPaidFromAdvance && onCreateNewDntt && (
            <button
              type="button"
              onClick={() => onCreateNewDntt(mainPo)}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-orange-400 bg-white/80 px-2.5 py-1.5 text-[11px] font-bold text-orange-900 hover:bg-orange-100"
            >
              <Plus className="h-3.5 w-3.5" /> Lập ĐNTT đợt mới
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
