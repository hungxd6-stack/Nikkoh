import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Ban,
  CheckCircle2,
  Pencil,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Project, PurchaseOrder, UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  buildBankTransferMemo,
  computePoFinancials,
  formatPoDisplayNumber,
  resolvePoBankCode,
  getWarrantyModeLabel,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
} from '../utils/purchaseOrders';
import {
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoSubmittedForApproval,
  resolvePoFooterSignatures,
} from '../utils/documentApprovals';
import { isPoSettledOrCancelled, resolvePoDisbursementLabel } from '../utils/poAddendumWorkflow';
import { prepareAutoCompactPrint } from '../utils/vietnameseNfc';
import { ApprovedRedStamp } from './ApprovedRedStamp';
import { AuditLogEntry, FieldAuditTriangleBadge } from './FieldAuditTriangleBadge';
import { NikkohLogo } from './NikkohLogo';
import { COMPANY_LEGAL_NAME } from '../utils/companyInfo';
import { PaidRedStamp } from './PaidRedStamp';

interface PurchaseOrderPdfModalProps {
  project: Project;
  po: PurchaseOrder;
  currentUser?: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
  canManage: boolean;
  onClose: () => void;
  onEdit?: () => void;
  onCompletePo?: () =>
    | Promise<void | { ok: boolean; error?: string }>
    | { ok: boolean; error?: string }
    | void;
  onApprovePoTier?: (
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenContract?: () => void;
  onOpenDntt?: () => void;
  onOpenAdjustPo?: () => void;
  canAdjustPo?: boolean;
  embedded?: boolean;
  isUnsavedDraft?: boolean;
  isPrStage?: boolean;
  submitBlockedReason?: string | null;
  onSaveSheet?: (
    patch: Partial<PurchaseOrder>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

function splitIsoDate(iso: string): { dd: string; mm: string; yyyy: string } {
  const clean = (iso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  return { dd, mm, yyyy };
}

export const PurchaseOrderPdfModal: React.FC<PurchaseOrderPdfModalProps> = ({
  project,
  po,
  currentUser,
  users = [],
  companyLogoUrl,
  canManage,
  onClose,
  onEdit,
  onCompletePo,
  onApprovePoTier,
  onOpenContract,
  onOpenDntt,
  onOpenAdjustPo,
  canAdjustPo = false,
  embedded = false,
  isUnsavedDraft = false,
  isPrStage = false,
  submitBlockedReason = null,
  onSaveSheet,
}) => {
  const [sheetEditActive, setSheetEditActive] = useState(false);
  const [sheetDraft, setSheetDraft] = useState<Partial<PurchaseOrder>>({});
  const [sheetSaving, setSheetSaving] = useState(false);
  const livePo = sheetEditActive ? ({ ...po, ...sheetDraft } as PurchaseOrder) : po;
  const fin = useMemo(() => computePoFinancials(livePo), [livePo]);
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const bankPaymentCode = resolvePoBankCode(livePo, project.code);
  const bankTransferMemo = buildBankTransferMemo({
    poBankCode: bankPaymentCode,
    installmentOrder: 1,
    partnerName: livePo.partnerName,
  });
  const dateParts = splitIsoDate(po.poDate);
  const [approvingTier, setApprovingTier] = useState<'SUBMIT' | 'PM' | 'DIRECTOR' | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  useEffect(() => {
    setApprovalFeedback(null);
  }, [po.id]);

  const isPoSettled = isPoSettledOrCancelled(po, project.paymentRequests ?? []);
  const isPoFullyPaid = isPoSettled && po.status !== 'CANCELLED';
  const disbursementLabel = resolvePoDisbursementLabel(po, project.paymentRequests ?? []);
  const isDirectorApproved = Boolean(po.directorApproval) || isPoFullyPaid;
  const isPurchasingSubmitted = isPoSubmittedForApproval(po);
  const canDirectorApproveNow = Boolean(
    !isPoSettled && onApprovePoTier && canDirectorApprovePoNow(po, currentUser, isUnsavedDraft)
  );
  const isDirectorWaitingDraftSubmit = Boolean(
    !isUnsavedDraft &&
      !isPoSettled &&
      po.status === 'DRAFT' &&
      currentUser?.role === 'SUPER_ADMIN' &&
      !isDirectorApproved &&
      !canDirectorApproveNow
  );
  const canRequesterSubmit = Boolean(
    !isUnsavedDraft &&
      !isPoSettled &&
      !isPrStage &&
      canSubmitDocumentForApproval(currentUser, project, users) &&
      onCompletePo &&
      !isPurchasingSubmitted &&
      !isDirectorApproved
  );

  const {
    requesterSigUrl,
    requesterName,
    pmStamp: effectivePmStamp,
    pmSigUrl,
    pmName,
    dirSigUrl: directorSigUrl,
    dirName: directorName,
    showDirectorApprovedStamp,
    directorApprovedDate,
  } = useMemo(
    () => resolvePoFooterSignatures(project, po, users),
    [project, po, users]
  );

  const handleRunApprove = async (tier: 'PM' | 'DIRECTOR') => {
    if (!onApprovePoTier) return;
    setApprovingTier(tier);
    setApprovalFeedback(null);
    const res = await onApprovePoTier(tier);
    setApprovingTier(null);
    if (!res.ok) {
      setApprovalFeedback({ type: 'err', text: res.error || 'Không thể phê duyệt PO.' });
      return;
    }
    setApprovalFeedback({
      type: 'ok',
      text: 'Giám đốc đã phê duyệt & đóng con dấu đỏ APPROVED lên Đơn đặt hàng (PO).',
    });
  };

  useEffect(() => {
    if (embedded) return;
    document.body.classList.add('nikkoh-print-modal-open');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, embedded]);

  const handleExportPdf = () => {
    const prevTitle = document.title;
    const cleanDate = `${dateParts.yyyy}.${dateParts.mm}.${dateParts.dd}`;
    const safePartner = (po.partnerName || 'DoiTac')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, 60);
    document.title = `${cleanDate}.PO.NK-${safePartner}`;
    const sheetEl = document.querySelector('[data-testid="po-pdf-print-modal"] .print-only-sheet') as HTMLElement | null;
    const cleanupCompact = prepareAutoCompactPrint(sheetEl);
    const restore = () => {
      document.title = prevTitle;
      cleanupCompact();
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  };

  const poRevisions = po.poRevisions ?? [];
  const isCancelledPo = po.status === 'CANCELLED';

  const getFieldAuditLogs = useCallback(
    (fieldKeyOrKeys: string | string[], fallbackLabel?: string): AuditLogEntry[] => {
      const keys = Array.isArray(fieldKeyOrKeys) ? fieldKeyOrKeys : [fieldKeyOrKeys];
      const keySet = new Set(keys);
      const fromHistory: AuditLogEntry[] = (po.editHistory ?? [])
        .filter((l) => l.target === 'PO' && keySet.has(l.fieldKey))
        .map((l) => ({
          id: l.id,
          fieldKey: l.fieldKey,
          fieldLabel: l.fieldLabel,
          oldValue: l.oldValue,
          newValue: l.newValue,
          editedBy: l.editedBy,
          editedByRole: l.editedByRole,
          editedById: l.editedById,
          editedAt: l.editedAt,
          revisionNo: l.revisionNo,
        }));

      // Tương thích ngược với các bản ghi Supabase cũ chỉ lưu ở `poRevisions`
      const coveredRevs = new Set(
        fromHistory
          .map((l) => l.revisionNo)
          .filter((n): n is number => typeof n === 'number' && n > 0)
      );
      for (const rev of poRevisions) {
        if (coveredRevs.has(rev.revisionNumber)) continue;
        const matched = (rev.changedFields ?? []).some((f) => keySet.has(f));
        if (!matched) continue;
        fromHistory.push({
          id: `${rev.id}-${keys[0]}`,
          fieldKey: keys[0],
          fieldLabel: fallbackLabel || rev.reason || `Rev.${String(rev.revisionNumber).padStart(2, '0')}`,
          oldValue: formatVND(rev.oldTotalAmount),
          newValue: formatVND(rev.newTotalAmount),
          editedBy: rev.editedByName,
          editedByRole: rev.editedByRole,
          editedById: rev.editedById,
          editedAt: rev.editedAt,
          revisionNo: rev.revisionNumber,
        });
      }

      return fromHistory;
    },
    [po.editHistory, poRevisions]
  );

  const highlightClass = (_fieldKey: string, _extraDraftKeys = false): string => '';

  const renderFieldPin = (
    fieldKeyOrKeys: string | string[],
    titleHint?: string,
    testId?: string
  ) => {
    const logs = getFieldAuditLogs(fieldKeyOrKeys, titleHint);
    if (logs.length === 0) return null;
    return (
      <FieldAuditTriangleBadge
        logs={logs}
        users={users}
        titleHint={titleHint}
        testId={testId}
        className="ml-1 -mt-0.5"
      />
    );
  };

  const modalContent = (
    <div
      data-testid="po-pdf-print-modal"
      role={embedded ? undefined : 'dialog'}
      aria-modal={embedded ? undefined : true}
      aria-label={embedded ? undefined : `Bản in Đơn đặt hàng ${poDisplay}`}
      onMouseDown={
        embedded
          ? undefined
          : (e) => {
              if (e.target === e.currentTarget) onClose();
            }
      }
      className={
        embedded
          ? 'w-full print:static print:p-0 print:bg-white print:block print:overflow-visible'
          : 'fixed inset-0 z-[85] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible'
      }
    >
      <style media="print">{`@page { size: A4 portrait; margin: 10mm 12mm; }`}</style>

      <div
        onMouseDown={embedded ? undefined : (e) => e.stopPropagation()}
        className={
          embedded
            ? 'bg-white w-full flex flex-col print:block'
            : 'bg-white rounded-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet'
        }
      >
        {/* 2-Tier Responsive Header — Pinned Top-Right Đóng (X) */}
        {!embedded && (
        <div className="no-print bg-slate-900 text-white shrink-0 border-b border-slate-800">
          {/* Tier 1: Title + Pinned Close (X) */}
          <div className="px-3 sm:px-5 pt-3 pb-2 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-xs sm:text-sm font-bold truncate">
                  Đơn đặt hàng (PO) — {poDisplay}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-semibold shrink-0 ${
                    po.postCompletionEditedFields.length > 0
                      ? 'bg-amber-500 text-slate-950'
                      : po.status === 'COMPLETED'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-700 text-amber-200'
                  }`}
                >
                  {po.postCompletionEditedFields.length > 0
                    ? `Đã sửa (${po.postCompletionEditedFields.length})`
                    : po.status === 'COMPLETED'
                    ? 'Đã hoàn tất'
                    : 'Nháp'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                {po.partnerName} · Khổ A4 Đứng · Vùng tô vàng tự động xóa khi in PDF
              </p>
            </div>
            <button
              type="button"
              data-testid="po-pdf-close-btn"
              onClick={onClose}
              aria-label="Đóng hộp thoại xem trước PO"
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-slate-800 border border-slate-700 text-slate-100 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Đóng</span>
            </button>
          </div>

          {/* Tier 2: 3-in-1 Document Switcher + Action Buttons */}
          <div className="px-3 sm:px-5 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Chuyển đổi bộ chứng từ 3 trong 1">
              <button
                type="button"
                role="tab"
                aria-selected="true"
                className="px-2 sm:px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-bold"
              >
                ① Đơn đặt hàng (PO)
              </button>
              {fin.needsContract && onOpenContract && (
                <button
                  type="button"
                  role="tab"
                  aria-selected="false"
                  onClick={onOpenContract}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  ② {po.partnerType === 'LABOR' ? 'HĐGKTG' : 'HĐTC'}
                </button>
              )}
              {!po.isPaidFromAdvance && onOpenDntt && (
                <button
                  type="button"
                  role="tab"
                  aria-selected="false"
                  onClick={onOpenDntt}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  ③ Phiếu ĐNTT
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {canManage && onEdit && !isDirectorApproved && !isPoFullyPaid && (
                <button
                  type="button"
                  onClick={onEdit}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-700 text-slate-100 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa</span>
                </button>
              )}
              {canRequesterSubmit && (
                <button
                  type="button"
                  disabled={Boolean(submitBlockedReason)}
                  title={submitBlockedReason || undefined}
                  onClick={() => {
                    if (submitBlockedReason) return;
                    void onCompletePo?.();
                  }}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>✓ Chốt &amp; Gửi duyệt</span>
                </button>
              )}
              <button
                type="button"
                data-testid="po-pdf-print-btn"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Xuất PDF</span>
              </button>
            </div>
          </div>
        </div>
        )}

        {embedded && canManage && onSaveSheet && !isDirectorApproved && !isPoFullyPaid && (
          <div className="no-print px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-end gap-2">
            {!sheetEditActive ? (
              <button
                type="button"
                data-testid="po-sheet-edit-btn"
                onClick={() => {
                  setSheetDraft({
                    partnerName: po.partnerName,
                    partnerAddress: po.partnerAddress,
                    partnerAttention: po.partnerAttention,
                    partnerEmail: po.partnerEmail,
                    partnerMobile: po.partnerMobile,
                    partnerTaxCode: po.partnerTaxCode,
                    workScope: po.workScope,
                    preTaxAmount: po.preTaxAmount,
                    vatPercent: po.vatPercent,
                    laborTotalNet: po.laborTotalNet,
                    contractNumber: po.contractNumber,
                    bankAccountNumber: po.bankAccountNumber,
                    bankName: po.bankName,
                    bankAccountHolder: po.bankAccountHolder,
                    startDate: po.startDate,
                    endDate: po.endDate,
                  });
                  setSheetEditActive(true);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
              >
                Sửa
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={sheetSaving}
                  onClick={async () => {
                    setSheetSaving(true);
                    const res = await onSaveSheet(sheetDraft);
                    setSheetSaving(false);
                    if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                      setApprovalFeedback({ type: 'err', text: res.error || 'Không lưu được PO.' });
                      return;
                    }
                    setSheetEditActive(false);
                    setApprovalFeedback({ type: 'ok', text: 'Đã lưu PO trên tờ.' });
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {sheetSaving ? 'Đang lưu...' : 'Lưu'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSheetEditActive(false);
                    setSheetDraft({});
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
                >
                  Hủy
                </button>
              </>
            )}
          </div>
        )}

        {/* Printable A4 Portrait PO Sheet (Responsive horizontal scroll on mobile) */}
        <div className="flex-1 overflow-y-auto overflow-x-auto bg-slate-100/70 p-2 sm:p-5 print:p-0 print:bg-white print:overflow-visible">
          {/* 3-Step Base Request PO Approval Strip (1-Touch Director / Project Director Approval) */}
          {(currentUser || po.requesterSignature || po.directorApproval) && (
            <div
              data-testid="po-approval-strip"
              className="no-print max-w-[900px] mx-auto mb-3 bg-white border border-slate-200 rounded-xl p-3 shadow-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-bold text-slate-800 inline-flex items-center gap-1 mr-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                    Tình trạng hồ sơ:
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      isPurchasingSubmitted
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : isPrStage
                        ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {!isPurchasingSubmitted && !po.directorApproval
                      ? 'Đang lập PO'
                      : 'Đang lập PO ✓'}
                  </span>
                  <span className="text-slate-400">→</span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold ${
                      po.directorApproval
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : isPurchasingSubmitted
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-slate-100 text-slate-500 border border-slate-200'
                    }`}
                  >
                    {po.directorApproval ? 'Chờ duyệt ✓' : 'Chờ duyệt'}
                  </span>
                  <span className="text-slate-400">→</span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      disbursementLabel === 'Đã tất toán'
                        ? 'bg-emerald-600 text-white'
                        : !po.directorApproval
                        ? 'bg-slate-100 text-slate-500 border border-slate-200'
                        : disbursementLabel === 'Đã tạm ứng' || disbursementLabel === 'Đã thanh toán'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : disbursementLabel === 'Chờ quyết toán' || disbursementLabel === 'Chờ duyệt'
                        ? 'bg-amber-50 text-amber-900 border border-amber-200'
                        : 'bg-blue-50 text-blue-800 border border-blue-200'
                    }`}
                  >
                    {disbursementLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canAdjustPo && onOpenAdjustPo && !isCancelledPo && !isUnsavedDraft && (
                    <button
                      type="button"
                      data-testid="po-open-adjust-btn"
                      onClick={onOpenAdjustPo}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-bold cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Điều chỉnh</span>
                    </button>
                  )}

                  {canRequesterSubmit && !isCancelledPo && (
                    <button
                      type="button"
                      data-testid="po-submit-approval-btn"
                      disabled={approvingTier !== null || Boolean(submitBlockedReason)}
                      title={submitBlockedReason || undefined}
                      onClick={async () => {
                        if (!onCompletePo || submitBlockedReason) return;
                        setApprovingTier('SUBMIT');
                        setApprovalFeedback(null);
                        const res = await onCompletePo();
                        setApprovingTier(null);
                        if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                          setApprovalFeedback({
                            type: 'err',
                            text: res.error || 'Không thể gửi duyệt PO.',
                          });
                        } else {
                          setApprovalFeedback({
                            type: 'ok',
                            text: 'Đã gửi duyệt PO — tự động chèn chữ ký Purchasing và chuyển thẳng Giám đốc / GĐDA phê duyệt 1 chạm.',
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>🚀 Gửi duyệt PO</span>
                    </button>
                  )}

                  {canDirectorApproveNow && !isCancelledPo && (
                    <button
                      type="button"
                      data-testid="po-approve-director-btn"
                      disabled={approvingTier !== null}
                      onClick={() => void handleRunApprove('DIRECTOR')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {approvingTier === 'DIRECTOR'
                          ? 'Đang đóng dấu...'
                          : '✅ Chấp thuận PO'}
                      </span>
                    </button>
                  )}

                  {isDirectorWaitingDraftSubmit && !isCancelledPo && (
                    <span
                      data-testid="po-director-waiting-draft-badge"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-[11px] font-bold"
                    >
                      ⏳ PO đang là Bản nháp — Chờ Purchasing hoàn thiện và bấm Gửi duyệt PO
                    </span>
                  )}
                </div>
              </div>

              {approvalFeedback && (
                <div
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                    approvalFeedback.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {approvalFeedback.text}
                </div>
              )}

            </div>
          )}

          {/* Banner ĐÃ HỦY BỎ */}
          {isCancelledPo && (
            <div
              data-testid="po-cancelled-banner"
              className="no-print max-w-[900px] mx-auto mb-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-950 flex items-start gap-2.5"
            >
              <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-extrabold uppercase text-rose-800">
                  Hồ sơ PO này đã bị hủy bỏ
                </div>
                <div>
                  Người hủy: <strong>{po.cancelledByName || 'Quản lý'}</strong>
                  {po.cancelledAt ? ` · Ngày hủy: ${formatDateVN(po.cancelledAt.slice(0, 10))}` : ''}
                  {po.cancelReason ? ` · Lý do: "${po.cancelReason}"` : ''}
                </div>
              </div>
            </div>
          )}

          {/* Minimalist audit trail: per-field yellow triangle (⚠️) badges are pinned directly onto edited cells below */}

          <div
            data-testid="po-pdf-sheet"
            className="min-w-[660px] print:min-w-0 mx-auto p-5 sm:p-8 bg-white text-slate-950 text-[12px] leading-relaxed shadow-sm border border-slate-200 print:shadow-none print:border-0 print:p-0"
          >
          {/* Header Row */}
          <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-3">
            <div className="flex items-start gap-3">
              <NikkohLogo variant="dark" size="sm" customLogoUrl={companyLogoUrl} />
              <div className="text-[10.5px] leading-snug">
                <p className="font-extrabold text-slate-900 uppercase">
                  {COMPANY_LEGAL_NAME}
                </p>
                <p className="text-slate-700">
                  Tầng 1, Tòa nhà Newtech, Số 125 Hoàng Văn Thái, Phường Phương Liệt, Hà Nội
                </p>
                <p className="text-slate-700">
                  MST: <span className="font-mono-tabular">0107745076</span> · ĐT:{' '}
                  <span className="font-mono-tabular">0936056339</span> · Email: nikkohvn@gmail.com
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                ĐƠN ĐẶT HÀNG/ PURCHASE ORDER
              </h1>
            </div>
          </div>

          {/* Project Line */}
          <div className="py-2 text-[11.5px] border-b border-slate-300">
            <span className="font-bold uppercase">PROJECT:</span>{' '}
            <span className="font-bold text-slate-900">
              {project.code} - {project.name} - {project.location}
            </span>
          </div>

          {/* Vendor + Metadata Table */}
          <div className="grid grid-cols-12 gap-3 py-3">
            <div className="col-span-7 border border-slate-400">
              <div className="bg-slate-100 border-b border-slate-400 px-2.5 py-1 font-bold text-[11px]">
                Vendor name and Address
              </div>
              <div className="p-2.5 space-y-1 text-[11.5px]">
                <p className={`font-extrabold uppercase inline-flex items-start ${highlightClass('partnerName')}`}>
                  {sheetEditActive ? (
                    <input
                      value={String(sheetDraft.partnerName ?? livePo.partnerName ?? '')}
                      onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerName: e.target.value }))}
                      className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                    />
                  ) : (
                    <span>{livePo.partnerName}</span>
                  )}
                  {renderFieldPin('partnerName', 'Tên đối tác', 'po-audit-pin-partnerName')}
                </p>
                {(livePo.partnerAddress || sheetEditActive) && (
                  <p className={`text-slate-800 flex items-start ${highlightClass('partnerAddress')}`}>
                    {sheetEditActive ? (
                      <input
                        value={String(sheetDraft.partnerAddress ?? livePo.partnerAddress ?? '')}
                        onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerAddress: e.target.value }))}
                        className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                      />
                    ) : (
                      <span>{livePo.partnerAddress}</span>
                    )}
                    {renderFieldPin('partnerAddress', 'Địa chỉ đối tác', 'po-audit-pin-partnerAddress')}
                  </p>
                )}
                <div className="pt-1 space-y-0.5 text-[11px]">
                  <p>
                    <span className="font-semibold">Attention:</span>{' '}
                    <span className={`inline-flex items-start ${highlightClass('partnerAttention')}`}>
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.partnerAttention ?? livePo.partnerAttention ?? '')}
                          onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerAttention: e.target.value }))}
                          className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                        />
                      ) : (
                        <span>{livePo.partnerAttention || '—'}</span>
                      )}
                      {renderFieldPin('partnerAttention', 'Người liên hệ')}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold">Email:</span>{' '}
                    <span className={`inline-flex items-start ${highlightClass('partnerEmail')}`}>
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.partnerEmail ?? livePo.partnerEmail ?? '')}
                          onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerEmail: e.target.value }))}
                          className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                        />
                      ) : (
                        <span>{livePo.partnerEmail || '—'}</span>
                      )}
                      {renderFieldPin('partnerEmail', 'Email')}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold">Mobile:</span>{' '}
                    <span className={`font-mono-tabular inline-flex items-start ${highlightClass('partnerMobile')}`}>
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.partnerMobile ?? livePo.partnerMobile ?? '')}
                          onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerMobile: e.target.value }))}
                          className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                        />
                      ) : (
                        <span>{livePo.partnerMobile || '—'}</span>
                      )}
                      {renderFieldPin('partnerMobile', 'Số điện thoại')}
                    </span>
                  </p>
                  {po.partnerType === 'LABOR' ? (
                    <>
                      {po.partnerDob && (
                        <p>
                          <span className="font-semibold">Ngày sinh:</span>{' '}
                          <span className={`font-mono-tabular inline-flex items-start ${highlightClass('partnerDob')}`}>
                            <span>{po.partnerDob}</span>
                            {renderFieldPin('partnerDob', 'Ngày sinh')}
                          </span>
                        </p>
                      )}
                      <p>
                        <span className="font-semibold">CCCD / MST cá nhân:</span>{' '}
                        <span className={`font-mono-tabular inline-flex items-start ${highlightClass('partnerIdCard')}`}>
                          <span>
                            {po.partnerIdCard || '—'}
                            {po.partnerIdCardDate ? ` (Cấp ${po.partnerIdCardDate}` : ''}
                            {po.partnerIdCardPlace ? ` tại ${po.partnerIdCardPlace})` : po.partnerIdCardDate ? ')' : ''}
                          </span>
                          {renderFieldPin('partnerIdCard', 'CCCD / MST cá nhân')}
                        </span>
                      </p>
                    </>
                  ) : (
                    po.partnerTaxCode && (
                      <p>
                        <span className="font-semibold">MST / ĐKDN:</span>{' '}
                        <span className={`font-mono-tabular inline-flex items-start ${highlightClass('partnerTaxCode')}`}>
                          {sheetEditActive ? (
                            <input
                              value={String(sheetDraft.partnerTaxCode ?? livePo.partnerTaxCode ?? '')}
                              onChange={(e) => setSheetDraft((prev) => ({ ...prev, partnerTaxCode: e.target.value }))}
                              className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                            />
                          ) : (
                            <span>{livePo.partnerTaxCode}</span>
                          )}
                          {renderFieldPin('partnerTaxCode', 'Mã số thuế')}
                        </span>
                      </p>
                    )
                  )}
                </div>
              </div>
            </div>

            <div className="col-span-5">
              <table className="w-full border-collapse border border-slate-400 text-[11px]">
                <tbody>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold w-[38%]">
                      DATE/ NGÀY:
                    </td>
                    <td
                      className={`border border-slate-400 px-2 py-1.5 font-mono-tabular font-semibold relative ${highlightClass('poDate')}`}
                    >
                      <span className="inline-flex items-start">
                        <span>{formatDateVN(po.poDate)}</span>
                        {renderFieldPin('poDate', 'Ngày lập PO', 'po-audit-pin-poDate')}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold">
                      PO NO.:
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-mono-tabular font-bold">
                      {poDisplay}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold">
                      MÃ CK:
                    </td>
                    <td
                      data-testid="po-pdf-bank-payment-code"
                      className="border border-slate-400 px-2 py-1.5 font-mono-tabular font-bold"
                    >
                      {bankPaymentCode}
                      <div className="font-normal text-[10px] text-slate-600 mt-0.5 break-words">
                        Nội dung CK đợt 1: {bankTransferMemo}
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold">
                      Ref:
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5">
                      <span>{po.refText || '—'}</span>
                      {po.refAttachmentUrl && (
                        <a
                          href={po.refAttachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="no-print block text-[10px] text-sky-700 hover:underline mt-0.5"
                        >
                          ({po.refAttachmentName || 'Báo giá đính kèm'})
                        </a>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* DESCRIPTION / MÔ TẢ */}
          <div className="border border-slate-400 mt-1">
            <div className="bg-[#D9E1F2] border-b border-slate-400 py-1.5 text-center font-extrabold uppercase tracking-wide text-[11.5px]">
              DESCRIPTION/ MÔ TẢ
            </div>
            <div className="p-3 space-y-1.5 text-[11.5px]">
              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">PHẠM VI CÔNG VIỆC:</span>
                <span
                  className={`col-span-7 font-extrabold uppercase inline-flex items-start ${highlightClass('workScope')}`}
                >
                  {sheetEditActive ? (
                    <textarea
                      value={String(sheetDraft.workScope ?? livePo.workScope ?? '')}
                      onChange={(e) => setSheetDraft((prev) => ({ ...prev, workScope: e.target.value }))}
                      rows={2}
                      className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                    />
                  ) : (
                    <span>{livePo.workScope}</span>
                  )}
                  {renderFieldPin('workScope', 'Phạm vi công việc', 'po-audit-pin-workScope')}
                </span>
              </div>

              {po.partnerType === 'LABOR' && po.laborWorkItems && po.laborWorkItems.length > 0 && (
                <div className="my-2">
                  <table className="w-full border-collapse border border-slate-400 text-[10.5px]">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-slate-400 px-1.5 py-1 text-center w-8">STT</th>
                        <th className="border border-slate-400 px-2 py-1 text-left">Hạng mục công việc</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-center w-12">KL</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-center w-12">ĐVT</th>
                        <th className="border border-slate-400 px-2 py-1 text-right w-24">Đơn giá Net</th>
                        <th className="border border-slate-400 px-2 py-1 text-right w-24">Thực trả (Net)</th>
                        <th className="border border-slate-400 px-2 py-1 text-right w-24">Giá trị Gross</th>
                      </tr>
                    </thead>
                    <tbody>
                      {po.laborWorkItems.map((item, idx) => (
                        <tr key={item.id}>
                          <td className="border border-slate-400 px-1.5 py-1 text-center">{idx + 1}</td>
                          <td className="border border-slate-400 px-2 py-1 font-medium">{item.name}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-center font-mono-tabular">{item.quantity}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-center">{item.unit}</td>
                          <td className="border border-slate-400 px-2 py-1 text-right font-mono-tabular">
                            {(item.unitPriceNet || (item.quantity > 0 ? Math.round(item.netAmount / item.quantity) : 0)).toLocaleString('en-US')}
                          </td>
                          <td className="border border-slate-400 px-2 py-1 text-right font-mono-tabular relative">
                            <span>{item.netAmount.toLocaleString('en-US')}</span>
                            {idx === 0 &&
                              renderFieldPin(
                                ['laborWorkItems', 'laborTotalNet'],
                                'Hạng mục nhân công (Net)'
                              )}
                          </td>
                          <td className="border border-slate-400 px-2 py-1 text-right font-mono-tabular font-semibold relative">
                            <span>{item.grossAmount.toLocaleString('en-US')}</span>
                            {idx === 0 &&
                              renderFieldPin(
                                ['laborWorkItems', 'totalAmount'],
                                'Hạng mục nhân công (Gross)'
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {po.partnerType === 'LABOR' && po.laborTotalNet ? (
                <>
                  <div className="grid grid-cols-12 gap-2 items-baseline">
                    <span className="col-span-5 font-bold uppercase">
                      TỔNG TIỀN THỰC TRẢ CHO THỢ (NET):
                    </span>
                    <span className="col-span-2 text-slate-600">VND</span>
                    <span
                      className={`col-span-5 text-right font-mono-tabular font-bold inline-flex items-start justify-end ${highlightClass('laborTotalNet')}`}
                    >
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.laborTotalNet ?? livePo.laborTotalNet ?? 0)}
                          onChange={(e) =>
                            setSheetDraft((prev) => ({
                              ...prev,
                              laborTotalNet: Number(e.target.value.replace(/[^\d]/g, '')) || 0,
                            }))
                          }
                          className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-right"
                        />
                      ) : (
                        <span>{(livePo.laborTotalNet || 0).toLocaleString('en-US')}</span>
                      )}
                      {renderFieldPin('laborTotalNet', 'Tổng tiền thực trả (Net)', 'po-audit-pin-laborTotalNet')}
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-baseline">
                    <span className="col-span-5 font-bold uppercase">
                      {(po.laborTncnTax ?? fin.totalAmount - po.laborTotalNet) === 0 &&
                      po.laborTotalNet < LABOR_TNCN_EXEMPT_THRESHOLD_VND
                        ? 'THUẾ TNCN (MIỄN < 5 TRIỆU — 0%):'
                        : 'THUẾ TNCN 10% KHẤU TRỪ TẠI NGUỒN:'}
                    </span>
                    <span className="col-span-2 text-slate-600">VND</span>
                    <span
                      data-testid="po-pdf-labor-tncn"
                      className={`col-span-5 text-right font-mono-tabular font-bold inline-flex items-start justify-end ${highlightClass('laborTncnTax')}`}
                    >
                      <span>{(po.laborTncnTax ?? fin.totalAmount - po.laborTotalNet).toLocaleString('en-US')}</span>
                      {renderFieldPin('laborTncnTax', 'Thuế TNCN', 'po-audit-pin-laborTncnTax')}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-12 gap-2 items-baseline">
                    <span className="col-span-5 font-bold uppercase">
                      GIÁ TRỊ HỢP ĐỒNG (TRƯỚC THUẾ):
                    </span>
                    <span className="col-span-2 text-slate-600">VND</span>
                    <span
                      className={`col-span-5 text-right font-mono-tabular font-bold inline-flex items-start justify-end ${highlightClass('preTaxAmount')}`}
                    >
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.preTaxAmount ?? livePo.preTaxAmount ?? 0)}
                          onChange={(e) =>
                            setSheetDraft((prev) => ({
                              ...prev,
                              preTaxAmount: Number(e.target.value.replace(/[^\d]/g, '')) || 0,
                            }))
                          }
                          className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-right"
                        />
                      ) : (
                        <span>{fin.preTaxAmount.toLocaleString('en-US')}</span>
                      )}
                      {renderFieldPin('preTaxAmount', 'Giá trị trước thuế', 'po-audit-pin-preTaxAmount')}
                    </span>
                  </div>

                  <div className="grid grid-cols-12 gap-2 items-baseline">
                    <span className="col-span-5 font-bold uppercase">
                      VAT (
                      {sheetEditActive ? (
                        <input
                          value={String(sheetDraft.vatPercent ?? livePo.vatPercent ?? 0)}
                          onChange={(e) =>
                            setSheetDraft((prev) => ({
                              ...prev,
                              vatPercent: Number(e.target.value.replace(/[^\d.]/g, '')) || 0,
                            }))
                          }
                          className="w-12 bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-right"
                        />
                      ) : (
                        fin.vatPercent
                      )}
                      %):
                    </span>
                    <span className="col-span-2 text-slate-600">VND</span>
                    <span
                      className={`col-span-5 text-right font-mono-tabular font-bold inline-flex items-start justify-end ${highlightClass('vatPercent')}`}
                    >
                      <span>{fin.vatAmount.toLocaleString('en-US')}</span>
                      {renderFieldPin('vatPercent', 'Thuế suất VAT', 'po-audit-pin-vatPercent')}
                    </span>
                  </div>
                </>
              )}

              <div className="grid grid-cols-12 gap-2 items-baseline border-t border-slate-200 pt-1">
                <span className="col-span-5 font-extrabold uppercase">
                  {po.partnerType === 'LABOR'
                    ? 'TỔNG GIÁ TRỊ HỢP ĐỒNG GIAO KHOÁN (GROSS):'
                    : 'TỔNG GIÁ TRỊ HỢP ĐỒNG:'}
                </span>
                <span className="col-span-2 font-bold">VND</span>
                <span
                  data-testid="po-pdf-total-amount"
                  className="col-span-5 text-right font-mono-tabular font-extrabold text-[13px] inline-flex items-start justify-end"
                >
                  <span>{fin.totalAmount.toLocaleString('en-US')}</span>
                  {renderFieldPin(
                    ['totalAmount', 'preTaxAmount', 'vatPercent', 'laborTncnTax'],
                    'Tổng giá trị PO',
                    'po-audit-pin-totalAmount'
                  )}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5" />
                <span className="col-span-7 italic text-slate-800">{fin.totalInWords}</span>
              </div>

              <div className="grid grid-cols-12 gap-2 pt-1.5">
                <span className="col-span-5 font-bold uppercase">SỐ HỢP ĐỒNG:</span>
                <span
                  className={`col-span-7 font-bold font-mono-tabular inline-flex items-start ${highlightClass('contractNumber')}`}
                >
                  <span>
                    {sheetEditActive ? (
                      <input
                        value={String(sheetDraft.contractNumber ?? livePo.contractNumber ?? '')}
                        onChange={(e) => setSheetDraft((prev) => ({ ...prev, contractNumber: e.target.value }))}
                        className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                      />
                    ) : fin.needsContract ? (
                      livePo.contractNumber || 'Chờ cấp số hợp đồng'
                    ) : (
                      'Không áp dụng (Giá trị ≤ 5.000.000 VNĐ)'
                    )}
                  </span>
                  {renderFieldPin('contractNumber', 'Số Hợp đồng', 'po-audit-pin-contractNumber')}
                </span>
              </div>

              {po.isPaidFromAdvance && (
                <div className="grid grid-cols-12 gap-2 pt-1">
                  <span className="col-span-5 font-bold uppercase text-blue-900">
                    NGUỒN THANH TOÁN:
                  </span>
                  <span className="col-span-7 font-bold text-blue-900">
                    Đã thanh toán bằng Tạm ứng công trường — KHÔNG lập ĐNTT
                  </span>
                </div>
              )}

              {fin.installments.map((inst, instIdx) => (
                <div key={inst.id} className="grid grid-cols-12 gap-2">
                  <span className="col-span-5 font-bold uppercase">
                    GIÁ TRỊ THANH TOÁN {inst.label.toUpperCase()}:
                  </span>
                  <span
                    className={`col-span-7 inline-flex flex-wrap items-start ${highlightClass('installments')}`}
                  >
                    <span>
                      <strong className="font-mono-tabular">
                        {inst.computedAmount.toLocaleString('vi-VN')} VNĐ
                      </strong>{' '}
                      <span className="italic">
                        ( Bằng chữ: {inst.amountInWords} )
                      </span>
                    </span>
                    {instIdx === 0 &&
                      renderFieldPin('installments', 'Các đợt thanh toán', 'po-audit-pin-installments')}
                    {inst.isPaid && (
                      <PaidRedStamp
                        paidDate={inst.paidDate}
                        voucherNumber={inst.voucherNumber}
                        size="sm"
                        className="ml-2 align-middle"
                      />
                    )}
                  </span>
                </div>
              ))}

              {fin.hasFinalSettlement && (
                <>
                  <div className="grid grid-cols-12 gap-2 border-t border-slate-200 pt-1">
                    <span className="col-span-5 font-bold uppercase">
                      GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG:
                    </span>
                    <span
                      className={`col-span-7 font-mono-tabular font-bold inline-flex items-start ${highlightClass('finalSettlementAmount')}`}
                    >
                      <span>{fin.finalSettlementAmount!.toLocaleString('vi-VN')} VNĐ</span>
                      {renderFieldPin('finalSettlementAmount', 'Giá trị quyết toán cuối cùng')}
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-2">
                    <span className="col-span-5 font-bold uppercase">
                      CÒN LẠI PHẢI THANH TOÁN:
                    </span>
                    <span className="col-span-7">
                      <strong className="font-mono-tabular">
                        {fin.finalSettlementRemainingPayable.toLocaleString('vi-VN')} VNĐ
                      </strong>{' '}
                      <span className="italic">
                        (Bằng chữ: {fin.finalSettlementRemainingInWords})
                      </span>
                    </span>
                  </div>
                </>
              )}

              <div className="grid grid-cols-12 gap-2 pt-1">
                <span className="col-span-5 font-bold uppercase">SỐ TK:</span>
                <span className="col-span-7 font-bold inline-flex items-start">
                  <span>
                    {sheetEditActive ? (
                      <span className="flex flex-wrap gap-1 w-full">
                        <input
                          value={String(sheetDraft.bankAccountNumber ?? livePo.bankAccountNumber ?? '')}
                          onChange={(e) => setSheetDraft((prev) => ({ ...prev, bankAccountNumber: e.target.value }))}
                          className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                        />
                        <input
                          value={String(sheetDraft.bankName ?? livePo.bankName ?? '')}
                          onChange={(e) => setSheetDraft((prev) => ({ ...prev, bankName: e.target.value }))}
                          className="bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                        />
                      </span>
                    ) : (
                      <>
                        {livePo.bankAccountNumber || '—'}{' '}
                        {livePo.bankName ? `TẠI NH ${livePo.bankName}` : ''}
                      </>
                    )}
                  </span>
                  {renderFieldPin(['bankAccountNumber', 'bankName'], 'Tài khoản / Ngân hàng')}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">TÊN TK:</span>
                <span
                  className={`col-span-7 font-bold uppercase inline-flex items-start ${highlightClass('bankAccountHolder')}`}
                >
                  {sheetEditActive ? (
                    <input
                      value={String(sheetDraft.bankAccountHolder ?? livePo.bankAccountHolder ?? '')}
                      onChange={(e) => setSheetDraft((prev) => ({ ...prev, bankAccountHolder: e.target.value }))}
                      className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5"
                    />
                  ) : (
                    <span>{livePo.bankAccountHolder || '—'}</span>
                  )}
                  {renderFieldPin('bankAccountHolder', 'Tên tài khoản')}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">NGÀY BẮT ĐẦU:</span>
                <span
                  className={`col-span-7 font-mono-tabular font-semibold inline-flex items-start ${highlightClass('startDate')}`}
                >
                  <span>{formatDateVN(po.startDate)}</span>
                  {renderFieldPin('startDate', 'Ngày bắt đầu')}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">NGÀY KẾT THÚC:</span>
                <span
                  className={`col-span-7 font-mono-tabular font-semibold inline-flex items-start ${highlightClass('endDate')}`}
                >
                  <span>{formatDateVN(po.endDate)}</span>
                  {renderFieldPin('endDate', 'Ngày kết thúc')}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">GIỮ LẠI BẢO HÀNH:</span>
                <span
                  className={`col-span-7 font-semibold inline-flex items-start ${highlightClass('warrantyMode')}`}
                >
                  <span>{getWarrantyModeLabel(po.warrantyMode, po.warrantyRetentionPercent)}</span>
                  {renderFieldPin('warrantyMode', 'Chế độ giữ lại bảo hành')}
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <span className="col-span-5 font-bold uppercase">BẢO HÀNH:</span>
                <span
                  className={`col-span-7 font-semibold inline-flex items-start ${highlightClass('warrantyMonths')}`}
                >
                  <span>{po.warrantyMonths} tháng kể từ ngày nghiệm thu bàn giao</span>
                  {renderFieldPin('warrantyMonths', 'Thời hạn bảo hành')}
                </span>
              </div>
            </div>
          </div>

          {/* TERMS OF PAYMENT / ĐIỀU KIỆN THANH TOÁN */}
          <div className="border border-slate-400 mt-3">
            <div className="bg-[#D9E1F2] border-b border-slate-400 py-1.5 text-center font-extrabold uppercase tracking-wide text-[11.5px]">
              TERMS OF PAYMENT/ ĐIỀU KIỆN THANH TOÁN
            </div>
            <div className="p-3 space-y-2 text-[11.5px]">
              {fin.installments.map((inst, instIdx) => (
                <div
                  key={inst.id}
                  data-testid={`po-term-installment-${inst.id}`}
                  className={`flex items-center justify-between gap-3 ${highlightClass('installments')}`}
                >
                  <p className="flex-1 min-w-0 inline-flex flex-wrap items-start">
                    <span>
                      - <strong>{inst.label}</strong> ({inst.percent}% —{' '}
                      <span className="font-mono-tabular font-semibold">
                        {inst.computedAmount.toLocaleString('vi-VN')} VNĐ
                      </span>
                      ): {inst.dueCondition || 'Thanh toán theo tiến độ và hồ sơ hợp lệ.'}
                    </span>
                    {instIdx === 0 &&
                      renderFieldPin('installments', 'Điều kiện thanh toán các đợt')}
                  </p>
                  {inst.isPaid && (
                    <PaidRedStamp
                      paidDate={inst.paidDate}
                      voucherNumber={inst.voucherNumber}
                      size="sm"
                      className="shrink-0"
                    />
                  )}
                </div>
              ))}
              {po.termsNote && <p>- Ghi chú thêm: {po.termsNote}</p>}
            </div>
          </div>

          {/* Blue Note */}
          <div className="mt-2.5 text-[10.5px] italic text-sky-700 font-semibold leading-snug nikkoh-keep-with-next">
            <p>
              ****Chú ý: Vui lòng gửi kèm báo giá có xác nhận của Giám đốc hoặc trưởng bộ phận
            </p>
            <p>
              ****Note: Kindly attached quotation with Director or Manager Section&apos;s approval
            </p>
          </div>

          {/* Date & Signatures */}
          <div className="nikkoh-signature-keep print-avoid-break mt-4">
            <div className="text-right pr-6 text-[11.5px]">
              <p className="font-semibold">
                Ngày <span className="px-2">{dateParts.dd}</span> tháng{' '}
                <span className="px-2">{dateParts.mm}</span> năm{' '}
                <span className="px-2">{dateParts.yyyy}</span>
              </p>
              <p className="text-[9.5px] italic text-slate-500">
                Date &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; month &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; year
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 mt-3 text-center text-[11.5px]">
              <div>
                <p className="font-bold uppercase">NGƯỜI LẬP / PURCHASING</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký, họ tên / Sign, full name)
                </p>
                <div className="h-[76px] flex items-center justify-center relative my-1">
                  {requesterSigUrl && (
                    <img
                      src={requesterSigUrl}
                      alt={`Chữ ký ${requesterName || po.createdByName}`}
                      data-testid="po-sig-img-requester"
                      className="max-h-[68px] max-w-[165px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold">
                  {requesterName || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ Purchasing lập PO
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="font-bold uppercase">KIỂM TRA / KẾ TOÁN</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký, kiểm tra hồ sơ)
                </p>
                <div className="h-[76px] flex items-center justify-center relative my-1">
                  {pmSigUrl && (
                    <img
                      src={pmSigUrl}
                      alt={`Chữ ký ${pmName || 'Kế toán'}`}
                      data-testid="po-sig-img-pm"
                      className="max-h-[68px] max-w-[165px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold">
                  {pmName || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Phòng Kế toán
                    </span>
                  )}
                </p>
              </div>
              <div className="relative">
                <p className="font-bold uppercase">BAN GIÁM ĐỐC / APPROVED BY</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký duyệt / Approved)
                </p>
                <div className="h-[76px] flex items-center justify-center relative my-1">
                  {directorSigUrl && (
                    <img
                      src={directorSigUrl}
                      alt={`Chữ ký ${directorName}`}
                      data-testid="po-sig-img-director"
                      className="max-h-[68px] max-w-[165px] object-contain select-none relative z-10"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                  {showDirectorApprovedStamp && (
                    <div className="absolute -top-2 -right-2 sm:right-0 z-20 pointer-events-none">
                      <ApprovedRedStamp
                        approvedDate={directorApprovedDate}
                        size="md"
                      />
                    </div>
                  )}
                </div>
                <p className="font-bold">
                  {directorName || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ Giám đốc duyệt
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return modalContent;
  return createPortal(modalContent, document.body);
};
