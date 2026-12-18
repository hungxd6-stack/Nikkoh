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
  calculateLaborNetToGross,
  computePoFinancials,
  computePoLivePaymentProgress,
  formatPoDisplayNumber,
  getWarrantyModeLabel,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  LaborWorkItemInput,
  recalculateFinalInstallmentForSettlement,
  resolveLaborTncnRateForPo,
} from '../utils/purchaseOrders';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import {
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoSubmittedForApproval,
  resolvePoFooterSignatures,
} from '../utils/documentApprovals';
import { isPoSettledOrCancelled } from '../utils/poAddendumWorkflow';
import type { PoAdjustmentPayload } from '../utils/poCancellationAndAdjustment';
import { prepareAutoCompactPrint } from '../utils/vietnameseNfc';
import { ApprovedRedStamp } from './ApprovedRedStamp';
import { NikkohLogo } from './NikkohLogo';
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
  onSaveInlineAdjustment?: (
    payload: PoAdjustmentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  externalInlineEditTrigger?: number;
  canAdjustPo?: boolean;
  embedded?: boolean;
  isUnsavedDraft?: boolean;
  isPrStage?: boolean;
  submitBlockedReason?: string | null;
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
  onSaveInlineAdjustment,
  externalInlineEditTrigger = 0,
  canAdjustPo = false,
  embedded = false,
  isUnsavedDraft = false,
  isPrStage = false,
  submitBlockedReason = null,
}) => {
  const fin = useMemo(() => computePoFinancials(po), [po]);
  const liveProgress = useMemo(
    () =>
      computePoLivePaymentProgress(
        po,
        project.paymentRequests,
        project.purchaseOrders
      ),
    [po, project.paymentRequests, project.purchaseOrders]
  );
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const dateParts = splitIsoDate(po.poDate);
  const [approvingTier, setApprovingTier] = useState<'SUBMIT' | 'PM' | 'DIRECTOR' | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Chỉ Kế toán (ACCOUNTANT) và Giám đốc (SUPER_ADMIN) mới có quyền xác nhận/bỏ đánh dấu Đã thanh toán từng đợt
  const canConfirmInstallmentPayment =
    currentUser?.role === 'ACCOUNTANT' || currentUser?.role === 'SUPER_ADMIN';

  // Inline PO Sheet Editing state (replaces separate adjustment popup)
  const [isEditingInline, setIsEditingInline] = useState(false);
  const [inlineSaving, setInlineSaving] = useState(false);
  const [inlineReason, setInlineReason] = useState('');
  const [pendingPaymentConfirm, setPendingPaymentConfirm] = useState<{
    mode: 'QUICK' | 'INLINE_DRAFT';
    instId: string;
    instIndex?: number;
    instLabel: string;
    amount: number;
    netAmount?: number;
    nextIsPaid: boolean;
  } | null>(null);
  const [inlineDraft, setInlineDraft] = useState<{
    poDate: string;
    poNumber: string;
    refText: string;
    partnerName: string;
    partnerAddress: string;
    partnerAttention: string;
    partnerEmail: string;
    partnerMobile: string;
    partnerDob: string;
    partnerIdCard: string;
    partnerTaxCode: string;
    workScope: string;
    laborWorkItems: LaborWorkItemInput[];
    laborNetAmount: number;
    preTaxAmount: number;
    vatPercent: number;
    contractNumber: string;
    installments: Array<{
      id: string;
      label: string;
      percent: number;
      amount: number;
      dueCondition: string;
      isPaid?: boolean;
      paidDate?: string;
      voucherNumber?: string;
    }>;
    bankAccountNumber: string;
    bankName: string;
    bankAccountHolder: string;
    startDate: string;
    endDate: string;
    warrantyMode: PurchaseOrder['warrantyMode'];
    warrantyRetentionPercent: number;
    warrantyMonths: number;
    termsNote: string;
    finalSettlementAmount: number | '';
  } | null>(null);

  const buildInitialInlineDraft = useCallback(() => {
    const f = computePoFinancials(po);
    const lp = computePoLivePaymentProgress(
      po,
      project.paymentRequests,
      project.purchaseOrders
    );
    const laborItems: LaborWorkItemInput[] = (po.laborWorkItems ?? []).map((it) => ({
      id: it.id,
      name: it.name,
      quantity: it.quantity,
      unit: it.unit,
      acceptanceCriteria: it.acceptanceCriteria,
      netAmount: it.netAmount,
      deadline: it.deadline,
    }));
    const inferredLaborNet =
      typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
        ? po.laborTotalNet
        : laborItems.length > 0
        ? laborItems.reduce((s, it) => s + (Number(it.netAmount) || 0), 0)
        : Math.round(f.totalAmount * 0.9);
    return {
      poDate: (po.poDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
      poNumber: po.poNumber || '',
      refText: po.refText || '',
      partnerName: po.partnerName || '',
      partnerAddress: po.partnerAddress || '',
      partnerAttention: po.partnerAttention || '',
      partnerEmail: po.partnerEmail || '',
      partnerMobile: po.partnerMobile || '',
      partnerDob: po.partnerDob || '',
      partnerIdCard: po.partnerIdCard || '',
      partnerTaxCode: po.partnerTaxCode || '',
      workScope: po.workScope || '',
      laborWorkItems: laborItems,
      laborNetAmount: inferredLaborNet,
      preTaxAmount: Math.round(po.preTaxAmount || 0),
      vatPercent: Number(po.vatPercent ?? 0),
      contractNumber: po.contractNumber || '',
      installments: lp.installments.map((inst) => ({
        id: inst.id,
        label: inst.label,
        percent: inst.percent,
        amount: inst.displayAmount,
        dueCondition: inst.dueCondition || '',
        isPaid: inst.isPaid,
        paidDate: inst.paidDate,
        voucherNumber: inst.voucherNumber,
      })),
      bankAccountNumber: po.bankAccountNumber || '',
      bankName: po.bankName || '',
      bankAccountHolder: po.bankAccountHolder || '',
      startDate: (po.startDate || '').slice(0, 10),
      endDate: (po.endDate || '').slice(0, 10),
      warrantyMode: po.warrantyMode || 'NONE',
      warrantyRetentionPercent: Number(po.warrantyRetentionPercent ?? 5),
      warrantyMonths: Number(po.warrantyMonths ?? 12),
      termsNote: po.termsNote || '',
      finalSettlementAmount: (f.hasFinalSettlement &&
      typeof f.finalSettlementAmount === 'number'
        ? f.finalSettlementAmount
        : '') as number | '',
    };
  }, [po, project.paymentRequests, project.purchaseOrders]);

  const startInlineEdit = useCallback(() => {
    setInlineDraft(buildInitialInlineDraft());
    setInlineReason('');
    setApprovalFeedback(null);
    setIsEditingInline(true);
  }, [buildInitialInlineDraft]);

  const cancelInlineEdit = useCallback(() => {
    setIsEditingInline(false);
    setInlineDraft(null);
    setInlineReason('');
  }, []);

  useEffect(() => {
    if (externalInlineEditTrigger > 0 && canAdjustPo && !isUnsavedDraft && po.status !== 'CANCELLED') {
      startInlineEdit();
    }
  }, [externalInlineEditTrigger, canAdjustPo, isUnsavedDraft, po.status, startInlineEdit]);

  // Live financial preview when editing inline
  const inlineComputed = useMemo(() => {
    if (!isEditingInline || !inlineDraft) return null;
    if (po.partnerType === 'LABOR') {
      const itemsToCalc: LaborWorkItemInput[] =
        inlineDraft.laborWorkItems.length > 0
          ? inlineDraft.laborWorkItems
          : [
              {
                id: 'labor-item-1',
                name: inlineDraft.workScope || 'Nhân công thi công',
                quantity: 1,
                unit: 'Gói',
                netAmount: Math.max(0, Math.round(inlineDraft.laborNetAmount || 0)),
              },
            ];
      const calc = calculateLaborNetToGross(itemsToCalc);
      return {
        isLabor: true,
        laborItems: calc.items,
        totalNet: calc.totalNet,
        tncnTax: calc.tncnTax,
        preTaxAmount: calc.totalGross,
        vatPercent: 0,
        vatAmount: 0,
        totalAmount: calc.totalGross,
        installmentBase: calc.totalGross,
        totalInWords: numberToVietnameseWords(calc.totalGross),
      };
    }
    const preTax = Math.max(0, Math.round(inlineDraft.preTaxAmount || 0));
    const vatPct = Math.max(0, Math.min(30, Number(inlineDraft.vatPercent) || 0));
    const vatAmt = Math.round((preTax * vatPct) / 100);
    const totalAmt = preTax + vatAmt;
    return {
      isLabor: false,
      laborItems: [],
      totalNet: totalAmt,
      tncnTax: 0,
      preTaxAmount: preTax,
      vatPercent: vatPct,
      vatAmount: vatAmt,
      totalAmount: totalAmt,
      installmentBase: totalAmt,
      totalInWords: numberToVietnameseWords(totalAmt),
    };
  }, [isEditingInline, inlineDraft, po.partnerType]);

  const rescaleInlineInstallments = (
    installments: NonNullable<typeof inlineDraft>['installments'],
    nextBase: number,
    settlementOverride?: number | ''
  ) => {
    const rescaled = installments.map((inst, idx) => {
      if (inst.isPaid) return inst;
      if (idx < installments.length - 1) {
        return {
          ...inst,
          amount: Math.max(0, Math.round((nextBase * (Number(inst.percent) || 0)) / 100)),
        };
      }
      return inst;
    });
    const effSettlement =
      settlementOverride !== undefined && settlementOverride !== ''
        ? Math.max(0, Math.round(Number(settlementOverride) || 0))
        : null;
    return recalculateFinalInstallmentForSettlement(rescaled, effSettlement, nextBase);
  };

  const handleQuickToggleInstallmentPaid = async (
    targetInstId: string,
    nextIsPaid: boolean
  ) => {
    if (
      !canConfirmInstallmentPayment ||
      !onSaveInlineAdjustment ||
      inlineSaving ||
      isUnsavedDraft
    ) {
      return;
    }
    const targetInst = liveProgress.installments.find((i) => i.id === targetInstId);
    if (!targetInst) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const updatedInsts = liveProgress.installments.map((inst) => ({
      id: inst.id,
      label: inst.label,
      percent: inst.percent,
      amount: inst.displayAmount,
      dueCondition: inst.dueCondition || '',
      isPaid: inst.id === targetInstId ? nextIsPaid : inst.isPaid,
      paidDate:
        inst.id === targetInstId
          ? nextIsPaid
            ? inst.paidDate || todayStr
            : undefined
          : inst.paidDate,
      voucherNumber: inst.voucherNumber,
    }));

    setInlineSaving(true);
    setApprovalFeedback(null);
    try {
      const res = await onSaveInlineAdjustment({
        reason: nextIsPaid
          ? `Đánh dấu đã thanh toán ${targetInst.label} trên PO`
          : `Bỏ đánh dấu đã thanh toán ${targetInst.label} trên PO`,
        installments: updatedInsts,
      });
      if (!res.ok) {
        setApprovalFeedback({
          type: 'err',
          text: res.error || 'Không thể cập nhật trạng thái thanh toán đợt này.',
        });
        return;
      }
      setApprovalFeedback({
        type: 'ok',
        text: nextIsPaid
          ? `Đã đánh dấu "${targetInst.label}" Đã thanh toán và đồng bộ sang ĐNTT, Hợp đồng & KT-02.`
          : `Đã bỏ đánh dấu thanh toán "${targetInst.label}" và cập nhật lại ĐNTT & KT-02.`,
      });
    } finally {
      setInlineSaving(false);
    }
  };

  const handleSaveInlineEdit = async () => {
    if (!inlineDraft || !inlineComputed) return;
    if (!onSaveInlineAdjustment) {
      if (onOpenAdjustPo) onOpenAdjustPo();
      return;
    }
    const cleanReason =
      inlineReason.trim().length >= 3
        ? inlineReason.trim()
        : 'Điều chỉnh trực tiếp trên phiếu PO';
    setInlineSaving(true);
    setApprovalFeedback(null);
    const payload: PoAdjustmentPayload = {
      reason: cleanReason,
      poDate: inlineDraft.poDate,
      poNumber: inlineDraft.poNumber,
      refText: inlineDraft.refText,
      partnerName: inlineDraft.partnerName,
      partnerAddress: inlineDraft.partnerAddress,
      partnerAttention: inlineDraft.partnerAttention,
      partnerEmail: inlineDraft.partnerEmail,
      partnerMobile: inlineDraft.partnerMobile,
      partnerDob: inlineDraft.partnerDob,
      partnerIdCard: inlineDraft.partnerIdCard,
      partnerTaxCode: inlineDraft.partnerTaxCode,
      workScope: inlineDraft.workScope,
      contractNumber: inlineDraft.contractNumber,
      installments: inlineDraft.installments.map((inst) => {
        const origInst = liveProgress.installments.find((li) => li.id === inst.id);
        const safeIsPaid = canConfirmInstallmentPayment
          ? Boolean(inst.isPaid)
          : Boolean(origInst?.isPaid);
        return {
          id: inst.id,
          label: inst.label,
          percent: inst.percent,
          amount: Math.max(0, Math.round(Number(inst.amount) || 0)),
          dueCondition: inst.dueCondition,
          isPaid: safeIsPaid,
          paidDate: safeIsPaid
            ? (canConfirmInstallmentPayment ? inst.paidDate : origInst?.paidDate) ||
              new Date().toISOString().slice(0, 10)
            : undefined,
          voucherNumber: canConfirmInstallmentPayment
            ? inst.voucherNumber
            : origInst?.voucherNumber,
        };
      }),
      bankAccountNumber: inlineDraft.bankAccountNumber,
      bankName: inlineDraft.bankName,
      bankAccountHolder: inlineDraft.bankAccountHolder,
      startDate: inlineDraft.startDate,
      endDate: inlineDraft.endDate,
      warrantyMode: inlineDraft.warrantyMode,
      warrantyRetentionPercent: inlineDraft.warrantyRetentionPercent,
      warrantyMonths: inlineDraft.warrantyMonths,
      termsNote: inlineDraft.termsNote,
      finalSettlementAmount:
        inlineDraft.finalSettlementAmount === ''
          ? null
          : Math.max(0, Math.round(Number(inlineDraft.finalSettlementAmount) || 0)),
      ...(po.partnerType === 'LABOR'
        ? inlineDraft.laborWorkItems.length > 0
          ? { laborWorkItems: inlineDraft.laborWorkItems }
          : { laborNetAmount: inlineDraft.laborNetAmount }
        : {
            preTaxAmount: inlineDraft.preTaxAmount,
            vatPercent: inlineDraft.vatPercent,
          }),
    };
    try {
      const res = await onSaveInlineAdjustment(payload);
      if (!res.ok) {
        setApprovalFeedback({
          type: 'err',
          text: res.error || 'Không thể lưu điều chỉnh PO.',
        });
        return;
      }
      setIsEditingInline(false);
      setInlineDraft(null);
      setInlineReason('');
      setApprovalFeedback({
        type: 'ok',
        text: `Đã lưu điều chỉnh trực tiếp (Rev.${String((po.revision || 0) + 1).padStart(
          2,
          '0'
        )}) và đồng bộ Hợp đồng / ĐNTT / KT-02.`,
      });
    } finally {
      setInlineSaving(false);
    }
  };

  const isPoSettled = isPoSettledOrCancelled(po, project.paymentRequests ?? []);
  const isPoFullyPaid = isPoSettled && po.status !== 'CANCELLED';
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

  const adjustedFieldSet = useMemo(
    () => new Set([...(po.lastAdjustedFields ?? []), ...(po.postCompletionEditedFields ?? [])]),
    [po.lastAdjustedFields, po.postCompletionEditedFields]
  );

  const highlightClass = (fieldKey: string, _extraDraftKeys = false): string =>
    adjustedFieldSet.has(fieldKey)
      ? 'bg-amber-100/80 px-1 rounded print:bg-transparent print:px-0'
      : '';

  const inlineInputCls =
    'border border-dashed border-blue-400 bg-blue-50/40 rounded px-1.5 py-0.5 text-slate-950 focus:outline-none focus:border-blue-600 focus:bg-white transition-colors';

  // Đã bỏ hoàn toàn icon tam giác cảnh báo vàng (⚠️) trên mặt phiếu PO để bản in luôn sạch sẽ, chuyên nghiệp
  const renderFieldPin = (
    _fieldKeyOrKeys: string | string[],
    _titleHint?: string,
    _testId?: string
  ) => null;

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

        {/* Printable A4 Portrait PO Sheet (Responsive horizontal scroll on mobile) */}
        <div className="flex-1 overflow-y-auto overflow-x-auto bg-slate-100/70 p-2 sm:p-5 print:p-0 print:bg-white print:overflow-visible">
          {/* Compact 1-Line 3-Step PO Progress Bar & Inline Edit Toolbar */}
          {(currentUser || po.requesterSignature || effectivePmStamp || po.directorApproval) && (
            <div
              data-testid="po-approval-strip"
              className="no-print max-w-[900px] mx-auto mb-3 bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs space-y-2"
            >
              {isEditingInline && inlineDraft ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50/70 border border-dashed border-blue-400 rounded-lg px-2.5 py-2">
                  <div className="flex-1 min-w-[220px] flex items-center gap-2">
                    <span className="text-[11px] font-bold text-blue-900 whitespace-nowrap">
                      ✏️ Đang sửa trực tiếp PO:
                    </span>
                    <input
                      type="text"
                      data-testid="po-inline-reason-input"
                      value={inlineReason}
                      onChange={(e) => setInlineReason(e.target.value)}
                      placeholder="Lý do điều chỉnh (VD: Cập nhật đơn giá, tài khoản, điều kiện thanh toán...)"
                      className="flex-1 min-w-[160px] px-2.5 py-1 rounded-md border border-blue-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid="po-inline-save-btn"
                      disabled={inlineSaving}
                      onClick={() => void handleSaveInlineEdit()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                    >
                      <span>
                        {inlineSaving
                          ? 'Đang lưu...'
                          : `💾 Lưu điều chỉnh (Rev.${String((po.revision || 0) + 1).padStart(2, '0')})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="po-inline-cancel-btn"
                      disabled={inlineSaving}
                      onClick={cancelInlineEdit}
                      className="inline-flex items-center px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        effectivePmStamp
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      PM đã duyệt {effectivePmStamp ? '✓' : ''}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        isPurchasingSubmitted
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : isPrStage
                          ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      PO {isPurchasingSubmitted ? '✓' : ''}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        po.directorApproval
                          ? 'bg-red-50 text-red-700 border border-red-300'
                          : isPurchasingSubmitted
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      Duyệt {po.directorApproval ? '✓' : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canAdjustPo && (onSaveInlineAdjustment || onOpenAdjustPo) && !isCancelledPo && !isUnsavedDraft && (
                      <button
                        type="button"
                        data-testid="po-open-adjust-btn"
                        onClick={() => {
                          if (onSaveInlineAdjustment) {
                            startInlineEdit();
                          } else if (onOpenAdjustPo) {
                            onOpenAdjustPo();
                          }
                        }}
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
                              text: 'Đã gửi duyệt PO lên Giám đốc.',
                            });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Gửi duyệt</span>
                      </button>
                    )}

                    {canDirectorApproveNow && !isCancelledPo && (
                      <button
                        type="button"
                        data-testid="po-approve-director-btn"
                        disabled={approvingTier !== null}
                        onClick={() => void handleRunApprove('DIRECTOR')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          {approvingTier === 'DIRECTOR' ? 'Đang duyệt...' : 'Duyệt'}
                        </span>
                      </button>
                    )}

                    {isDirectorWaitingDraftSubmit && !isCancelledPo && (
                      <span
                        data-testid="po-director-waiting-draft-badge"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-[11px] font-bold"
                      >
                        Chờ Purchasing gửi duyệt
                      </span>
                    )}
                  </div>
                </div>
              )}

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
            className={`min-w-[660px] print:min-w-0 mx-auto p-5 sm:p-8 bg-white text-slate-950 text-[12px] leading-relaxed shadow-sm print:shadow-none print:border-0 print:p-0 ${
              isEditingInline
                ? 'border-2 border-dashed border-blue-500 ring-4 ring-blue-100/60'
                : 'border border-slate-200'
            }`}
          >
          {/* Header Row */}
          <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-3">
            <div className="flex items-start gap-3">
              <NikkohLogo variant="dark" size="sm" customLogoUrl={companyLogoUrl} />
              <div className="text-[10.5px] leading-snug">
                <p className="font-extrabold text-slate-900 uppercase">
                  NIKKOH CONSTRUCTION AND TRADING SC
                </p>
                <p className="text-slate-700">
                  1st Floor, 125 Hoang Van Thai Street, Phuong Liet Ward, Ha noi
                </p>
                <p className="text-slate-700">
                  Mobile: <span className="font-mono-tabular">0936 056 339</span>{' '}
                  &nbsp;&nbsp; Email: nikkohvn@gmail.com / bod@nikkoh.vn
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
                {isEditingInline && inlineDraft ? (
                  <div className="space-y-1.5 text-[11px]">
                    <input
                      type="text"
                      value={inlineDraft.partnerName}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, partnerName: e.target.value })
                      }
                      placeholder="Tên đối tác / Nhà cung cấp"
                      className={`w-full font-extrabold uppercase ${inlineInputCls}`}
                    />
                    <input
                      type="text"
                      value={inlineDraft.partnerAddress}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, partnerAddress: e.target.value })
                      }
                      placeholder="Địa chỉ đối tác"
                      className={`w-full ${inlineInputCls}`}
                    />
                    <div className="grid grid-cols-12 gap-1 items-center">
                      <span className="col-span-3 font-semibold">Attention:</span>
                      <input
                        type="text"
                        value={inlineDraft.partnerAttention}
                        onChange={(e) =>
                          setInlineDraft({ ...inlineDraft, partnerAttention: e.target.value })
                        }
                        className={`col-span-9 ${inlineInputCls}`}
                      />
                    </div>
                    <div className="grid grid-cols-12 gap-1 items-center">
                      <span className="col-span-3 font-semibold">Email:</span>
                      <input
                        type="text"
                        value={inlineDraft.partnerEmail}
                        onChange={(e) =>
                          setInlineDraft({ ...inlineDraft, partnerEmail: e.target.value })
                        }
                        className={`col-span-9 ${inlineInputCls}`}
                      />
                    </div>
                    <div className="grid grid-cols-12 gap-1 items-center">
                      <span className="col-span-3 font-semibold">Mobile:</span>
                      <input
                        type="text"
                        value={inlineDraft.partnerMobile}
                        onChange={(e) =>
                          setInlineDraft({ ...inlineDraft, partnerMobile: e.target.value })
                        }
                        className={`col-span-9 font-mono-tabular ${inlineInputCls}`}
                      />
                    </div>
                    {po.partnerType === 'LABOR' ? (
                      <>
                        <div className="grid grid-cols-12 gap-1 items-center">
                          <span className="col-span-3 font-semibold">Ngày sinh:</span>
                          <input
                            type="text"
                            value={inlineDraft.partnerDob}
                            onChange={(e) =>
                              setInlineDraft({ ...inlineDraft, partnerDob: e.target.value })
                            }
                            placeholder="DD/MM/YYYY"
                            className={`col-span-9 font-mono-tabular ${inlineInputCls}`}
                          />
                        </div>
                        <div className="grid grid-cols-12 gap-1 items-center">
                          <span className="col-span-3 font-semibold">CCCD/MST:</span>
                          <input
                            type="text"
                            value={inlineDraft.partnerIdCard}
                            onChange={(e) =>
                              setInlineDraft({ ...inlineDraft, partnerIdCard: e.target.value })
                            }
                            className={`col-span-9 font-mono-tabular ${inlineInputCls}`}
                          />
                        </div>
                      </>
                    ) : (
                      <div className="grid grid-cols-12 gap-1 items-center">
                        <span className="col-span-3 font-semibold">MST/ĐKDN:</span>
                        <input
                          type="text"
                          value={inlineDraft.partnerTaxCode}
                          onChange={(e) =>
                            setInlineDraft({ ...inlineDraft, partnerTaxCode: e.target.value })
                          }
                          className={`col-span-9 font-mono-tabular ${inlineInputCls}`}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <p className={`font-extrabold uppercase inline-flex items-start ${highlightClass('partnerName')}`}>
                      <span>{po.partnerName}</span>
                      {renderFieldPin('partnerName', 'Tên đối tác', 'po-audit-pin-partnerName')}
                    </p>
                    {po.partnerAddress && (
                      <p className={`text-slate-800 flex items-start ${highlightClass('partnerAddress')}`}>
                        <span>{po.partnerAddress}</span>
                        {renderFieldPin('partnerAddress', 'Địa chỉ đối tác', 'po-audit-pin-partnerAddress')}
                      </p>
                    )}
                    <div className="pt-1 space-y-0.5 text-[11px]">
                      <p>
                        <span className="font-semibold">Attention:</span>{' '}
                        <span className={`inline-flex items-start ${highlightClass('partnerAttention')}`}>
                          <span>{po.partnerAttention || '—'}</span>
                          {renderFieldPin('partnerAttention', 'Người liên hệ')}
                        </span>
                      </p>
                      <p>
                        <span className="font-semibold">Email:</span>{' '}
                        <span className={`inline-flex items-start ${highlightClass('partnerEmail')}`}>
                          <span>{po.partnerEmail || '—'}</span>
                          {renderFieldPin('partnerEmail', 'Email')}
                        </span>
                      </p>
                      <p>
                        <span className="font-semibold">Mobile:</span>{' '}
                        <span className={`font-mono-tabular inline-flex items-start ${highlightClass('partnerMobile')}`}>
                          <span>{po.partnerMobile || '—'}</span>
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
                              <span>{po.partnerTaxCode}</span>
                              {renderFieldPin('partnerTaxCode', 'Mã số thuế')}
                            </span>
                          </p>
                        )
                      )}
                    </div>
                  </>
                )}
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
                      {isEditingInline && inlineDraft ? (
                        <input
                          type="date"
                          value={inlineDraft.poDate}
                          onChange={(e) =>
                            setInlineDraft({ ...inlineDraft, poDate: e.target.value })
                          }
                          className={`w-full font-mono-tabular ${inlineInputCls}`}
                        />
                      ) : (
                        <span className="inline-flex items-start">
                          <span>{formatDateVN(po.poDate)}</span>
                          {renderFieldPin('poDate', 'Ngày lập PO', 'po-audit-pin-poDate')}
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold">
                      PO NO.:
                    </td>
                    <td className={`border border-slate-400 px-2 py-1.5 font-mono-tabular font-bold ${highlightClass('poNumber')}`}>
                      {isEditingInline && inlineDraft ? (
                        <input
                          type="text"
                          value={inlineDraft.poNumber}
                          onChange={(e) =>
                            setInlineDraft({ ...inlineDraft, poNumber: e.target.value })
                          }
                          className={`w-full font-mono-tabular font-bold ${inlineInputCls}`}
                        />
                      ) : (
                        poDisplay
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 bg-slate-50 px-2 py-1.5 font-semibold">
                      Ref:
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5">
                      {isEditingInline && inlineDraft ? (
                        <input
                          type="text"
                          value={inlineDraft.refText}
                          onChange={(e) =>
                            setInlineDraft({ ...inlineDraft, refText: e.target.value })
                          }
                          placeholder="Báo giá / Tham chiếu"
                          className={`w-full ${inlineInputCls}`}
                        />
                      ) : (
                        <>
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
                        </>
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
              <div className="grid grid-cols-12 gap-2 items-center">
                <span className="col-span-5 font-bold uppercase">PHẠM VI CÔNG VIỆC:</span>
                {isEditingInline && inlineDraft ? (
                  <input
                    type="text"
                    value={inlineDraft.workScope}
                    onChange={(e) =>
                      setInlineDraft({ ...inlineDraft, workScope: e.target.value })
                    }
                    className={`col-span-7 font-extrabold uppercase ${inlineInputCls}`}
                  />
                ) : (
                  <span
                    className={`col-span-7 font-extrabold uppercase inline-flex items-start ${highlightClass('workScope')}`}
                  >
                    <span>{po.workScope}</span>
                    {renderFieldPin('workScope', 'Phạm vi công việc', 'po-audit-pin-workScope')}
                  </span>
                )}
              </div>

              {isEditingInline && inlineDraft && inlineComputed ? (
                <>
                  {po.partnerType === 'LABOR' && inlineDraft.laborWorkItems.length > 0 && (
                    <div className="my-2">
                      <table className="w-full border-collapse border border-slate-400 text-[10.5px]">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-8">STT</th>
                            <th className="border border-slate-400 px-2 py-1 text-left">Hạng mục công việc</th>
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-14">KL</th>
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-16">ĐVT</th>
                            <th className="border border-slate-400 px-2 py-1 text-right w-28">Thực trả (Net)</th>
                            <th className="border border-slate-400 px-2 py-1 text-right w-24">Giá trị Gross</th>
                          </tr>
                        </thead>
                        <tbody>
                          {inlineDraft.laborWorkItems.map((item, idx) => {
                            const computedItem = inlineComputed.laborItems[idx];
                            return (
                              <tr key={item.id}>
                                <td className="border border-slate-400 px-1.5 py-1 text-center">{idx + 1}</td>
                                <td className="border border-slate-400 px-1 py-0.5">
                                  <input
                                    type="text"
                                    value={item.name}
                                    onChange={(e) => {
                                      const nextItems = inlineDraft.laborWorkItems.map((it, i) =>
                                        i === idx ? { ...it, name: e.target.value } : it
                                      );
                                      setInlineDraft({ ...inlineDraft, laborWorkItems: nextItems });
                                    }}
                                    className={`w-full ${inlineInputCls}`}
                                  />
                                </td>
                                <td className="border border-slate-400 px-1 py-0.5">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={item.quantity}
                                    onChange={(e) => {
                                      const nextItems = inlineDraft.laborWorkItems.map((it, i) =>
                                        i === idx ? { ...it, quantity: Number(e.target.value) || 0 } : it
                                      );
                                      setInlineDraft({ ...inlineDraft, laborWorkItems: nextItems });
                                    }}
                                    className={`w-full text-center font-mono-tabular ${inlineInputCls}`}
                                  />
                                </td>
                                <td className="border border-slate-400 px-1 py-0.5">
                                  <input
                                    type="text"
                                    value={item.unit}
                                    onChange={(e) => {
                                      const nextItems = inlineDraft.laborWorkItems.map((it, i) =>
                                        i === idx ? { ...it, unit: e.target.value } : it
                                      );
                                      setInlineDraft({ ...inlineDraft, laborWorkItems: nextItems });
                                    }}
                                    className={`w-full text-center ${inlineInputCls}`}
                                  />
                                </td>
                                <td className="border border-slate-400 px-1 py-0.5">
                                  <input
                                    type="number"
                                    min={0}
                                    value={item.netAmount}
                                    onChange={(e) => {
                                      const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                                      const nextItems = inlineDraft.laborWorkItems.map((it, i) =>
                                        i === idx ? { ...it, netAmount: val } : it
                                      );
                                      const nextCalc = calculateLaborNetToGross(nextItems);
                                      setInlineDraft({
                                        ...inlineDraft,
                                        laborWorkItems: nextItems,
                                        laborNetAmount: nextCalc.totalNet,
                                        installments: rescaleInlineInstallments(
                                          inlineDraft.installments,
                                          nextCalc.totalGross,
                                          inlineDraft.finalSettlementAmount
                                        ),
                                      });
                                    }}
                                    className={`w-full text-right font-mono-tabular ${inlineInputCls}`}
                                  />
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-right font-mono-tabular font-semibold bg-slate-50">
                                  {(computedItem?.grossAmount ?? 0).toLocaleString('en-US')}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {po.partnerType === 'LABOR' ? (
                    <>
                      <div className="grid grid-cols-12 gap-2 items-center">
                        <span className="col-span-5 font-bold uppercase">
                          TỔNG TIỀN THỰC TRẢ CHO THỢ (NET):
                        </span>
                        <span className="col-span-2 text-slate-600">VND</span>
                        <div className="col-span-5 text-right">
                          {inlineDraft.laborWorkItems.length === 0 ? (
                            <input
                              type="number"
                              min={0}
                              value={inlineDraft.laborNetAmount}
                              onChange={(e) => {
                                const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                                const calc = calculateLaborNetToGross([
                                  { id: 'labor-item-1', name: inlineDraft.workScope, quantity: 1, unit: 'Gói', netAmount: val },
                                ]);
                                setInlineDraft({
                                  ...inlineDraft,
                                  laborNetAmount: val,
                                  installments: rescaleInlineInstallments(
                                    inlineDraft.installments,
                                    calc.totalGross,
                                    inlineDraft.finalSettlementAmount
                                  ),
                                });
                              }}
                              className={`w-full text-right font-mono-tabular font-bold ${inlineInputCls}`}
                            />
                          ) : (
                            <span className="font-mono-tabular font-bold">
                              {inlineComputed.totalNet.toLocaleString('en-US')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-12 gap-2 items-baseline">
                        <span className="col-span-5 font-bold uppercase">
                          {inlineComputed.tncnTax === 0 &&
                          inlineComputed.totalNet < LABOR_TNCN_EXEMPT_THRESHOLD_VND
                            ? 'THUẾ TNCN (MIỄN < 5 TRIỆU — 0%):'
                            : 'THUẾ TNCN 10% KHẤU TRỪ TẠI NGUỒN:'}
                        </span>
                        <span className="col-span-2 text-slate-600">VND</span>
                        <span className="col-span-5 text-right font-mono-tabular font-bold">
                          {inlineComputed.tncnTax.toLocaleString('en-US')}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-12 gap-2 items-center">
                        <span className="col-span-5 font-bold uppercase">
                          GIÁ TRỊ HỢP ĐỒNG (TRƯỚC THUẾ):
                        </span>
                        <span className="col-span-2 text-slate-600">VND</span>
                        <div className="col-span-5">
                          <input
                            type="number"
                            min={0}
                            value={inlineDraft.preTaxAmount}
                            onChange={(e) => {
                              const nextPre = Math.max(0, Math.round(Number(e.target.value) || 0));
                              const nextTotal = Math.round(nextPre * (1 + (inlineDraft.vatPercent || 0) / 100));
                              setInlineDraft({
                                ...inlineDraft,
                                preTaxAmount: nextPre,
                                installments: rescaleInlineInstallments(
                                  inlineDraft.installments,
                                  nextTotal,
                                  inlineDraft.finalSettlementAmount
                                ),
                              });
                            }}
                            className={`w-full text-right font-mono-tabular font-bold ${inlineInputCls}`}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-12 gap-2 items-center">
                        <span className="col-span-5 font-bold uppercase inline-flex items-center gap-1.5">
                          <span>VAT (%):</span>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            step="any"
                            value={inlineDraft.vatPercent}
                            onChange={(e) => {
                              const nextVat = Math.max(0, Math.min(30, Number(e.target.value) || 0));
                              const nextTotal = Math.round((inlineDraft.preTaxAmount || 0) * (1 + nextVat / 100));
                              setInlineDraft({
                                ...inlineDraft,
                                vatPercent: nextVat,
                                installments: rescaleInlineInstallments(
                                  inlineDraft.installments,
                                  nextTotal,
                                  inlineDraft.finalSettlementAmount
                                ),
                              });
                            }}
                            className={`w-16 text-center font-mono-tabular font-bold ${inlineInputCls}`}
                          />
                        </span>
                        <span className="col-span-2 text-slate-600">VND</span>
                        <span className="col-span-5 text-right font-mono-tabular font-bold">
                          {inlineComputed.vatAmount.toLocaleString('en-US')}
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
                    <span className="col-span-5 text-right font-mono-tabular font-extrabold text-[13px]">
                      {inlineComputed.totalAmount.toLocaleString('en-US')}
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-2">
                    <span className="col-span-5" />
                    <span className="col-span-7 italic text-slate-800">{inlineComputed.totalInWords}</span>
                  </div>
                  <div className="grid grid-cols-12 gap-2 pt-1.5 items-center">
                    <span className="col-span-5 font-bold uppercase">SỐ HỢP ĐỒNG:</span>
                    <input
                      type="text"
                      value={inlineDraft.contractNumber}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, contractNumber: e.target.value })
                      }
                      placeholder="Số Hợp đồng"
                      className={`col-span-7 font-bold font-mono-tabular ${inlineInputCls}`}
                    />
                  </div>

                  {inlineDraft.installments.map((inst, idx) => {
                    const isLastRow = idx === inlineDraft.installments.length - 1;
                    const hasDraftSettlement = inlineDraft.finalSettlementAmount !== '';
                    const effectiveDraftSettlementVal = hasDraftSettlement
                      ? Math.max(0, Math.round(Number(inlineDraft.finalSettlementAmount) || 0))
                      : inlineComputed.installmentBase;
                    const isFinalSettlementRow = isLastRow && hasDraftSettlement;
                    const finalPctOfSettlement =
                      effectiveDraftSettlementVal > 0
                        ? Math.min(
                            100,
                            Math.round((inst.amount / effectiveDraftSettlementVal) * 1000) / 10
                          )
                        : 0;
                    return (
                      <div key={inst.id} className="grid grid-cols-12 gap-2 items-center">
                        <span className="col-span-5 font-bold uppercase">
                          GIÁ TRỊ THANH TOÁN {inst.label.toUpperCase()}:
                        </span>
                        <div className="col-span-7 flex flex-wrap items-center gap-1.5">
                          {isFinalSettlementRow ? (
                            <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10.5px] font-bold text-blue-800 whitespace-nowrap">
                              Phần còn lại ({finalPctOfSettlement}%) =
                            </span>
                          ) : (
                            <>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="any"
                                value={inst.percent}
                                onChange={(e) => {
                                  const nextPct = Math.max(
                                    0,
                                    Math.min(100, Number(e.target.value) || 0)
                                  );
                                  const nextAmt = Math.round(
                                    (inlineComputed.installmentBase * nextPct) / 100
                                  );
                                  const rawNext = inlineDraft.installments.map((it, i) =>
                                    i === idx ? { ...it, percent: nextPct, amount: nextAmt } : it
                                  );
                                  const balanced =
                                    idx < inlineDraft.installments.length - 1
                                      ? recalculateFinalInstallmentForSettlement(
                                          rawNext,
                                          hasDraftSettlement ? effectiveDraftSettlementVal : null,
                                          inlineComputed.installmentBase
                                        )
                                      : rawNext;
                                  setInlineDraft({ ...inlineDraft, installments: balanced });
                                }}
                                className={`w-14 text-center font-mono-tabular font-bold ${inlineInputCls}`}
                              />
                              <span className="font-semibold text-slate-600">% =</span>
                            </>
                          )}
                          <input
                            type="number"
                            min={0}
                            value={inst.amount}
                            onChange={(e) => {
                              const nextAmt = Math.max(0, Math.round(Number(e.target.value) || 0));
                              const denom = isFinalSettlementRow
                                ? effectiveDraftSettlementVal
                                : inlineComputed.installmentBase;
                              const nextPct =
                                denom > 0
                                  ? Math.min(100, Math.round((nextAmt / denom) * 1000) / 10)
                                  : inst.percent;
                              const rawNext = inlineDraft.installments.map((it, i) =>
                                i === idx ? { ...it, amount: nextAmt, percent: nextPct } : it
                              );
                              const balanced =
                                idx < inlineDraft.installments.length - 1
                                  ? recalculateFinalInstallmentForSettlement(
                                      rawNext,
                                      hasDraftSettlement ? effectiveDraftSettlementVal : null,
                                      inlineComputed.installmentBase
                                    )
                                  : rawNext;
                              setInlineDraft({ ...inlineDraft, installments: balanced });
                            }}
                            className={`w-36 text-right font-mono-tabular font-bold ${inlineInputCls}`}
                          />
                          {canConfirmInstallmentPayment ? (
                            <label className="no-print inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50/80 hover:bg-emerald-100 text-[10.5px] font-bold text-emerald-800 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(inst.isPaid)}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setPendingPaymentConfirm({
                                    mode: 'INLINE_DRAFT',
                                    instId: inst.id,
                                    instIndex: idx,
                                    instLabel: inst.label,
                                    amount: Math.max(0, Math.round(Number(inst.amount) || 0)),
                                    nextIsPaid: checked,
                                  });
                                }}
                                className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                              />
                              <span>Đã thanh toán</span>
                            </label>
                          ) : (
                            <span
                              data-testid={`po-inline-paid-readonly-${inst.id}`}
                              title="Chỉ Kế toán và Giám đốc mới được xác nhận trạng thái thanh toán"
                              className={`no-print inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px] font-bold select-none ${
                                inst.isPaid
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              {inst.isPaid ? '✓ Đã thanh toán' : 'Chưa thanh toán'}
                            </span>
                          )}
                          <span className="text-[10.5px] italic text-slate-700">
                            VNĐ ({numberToVietnameseWords(inst.amount)})
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  <div className="grid grid-cols-12 gap-2 border-t border-slate-200 pt-1.5 items-center">
                    <span className="col-span-5 font-bold uppercase">
                      {po.partnerType === 'LABOR'
                        ? 'GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG (GROSS):'
                        : 'GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG:'}
                    </span>
                    <div className="col-span-7 flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={inlineDraft.finalSettlementAmount}
                        placeholder="Để trống nếu chưa quyết toán"
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          if (raw === '') {
                            const resetInsts = recalculateFinalInstallmentForSettlement(
                              inlineDraft.installments,
                              null,
                              inlineComputed.installmentBase
                            );
                            setInlineDraft({
                              ...inlineDraft,
                              finalSettlementAmount: '',
                              installments: resetInsts,
                            });
                            return;
                          }
                          const nextVal = Math.max(0, Math.round(Number(raw) || 0));
                          // Đợt cuối = Giá trị quyết toán cuối cùng - Tổng tất cả các đợt trước đó
                          const nextInsts = recalculateFinalInstallmentForSettlement(
                            inlineDraft.installments,
                            nextVal,
                            inlineComputed.installmentBase
                          );
                          setInlineDraft({
                            ...inlineDraft,
                            finalSettlementAmount: nextVal,
                            installments: nextInsts,
                          });
                        }}
                        className={`w-44 text-right font-mono-tabular font-bold ${inlineInputCls}`}
                      />
                      <span className="text-[10.5px] text-slate-600">
                        VND (Tự trừ các đợt trước vào Đợt cuối &amp; đồng bộ ĐNTT/HĐ/KT-02)
                      </span>
                    </div>
                  </div>
                  {(() => {
                    const effectiveDraftSettlement =
                      inlineDraft.finalSettlementAmount !== ''
                        ? Math.max(0, Math.round(Number(inlineDraft.finalSettlementAmount) || 0))
                        : inlineComputed.totalAmount;
                    const draftTncnRate =
                      po.partnerType === 'LABOR' && inlineComputed.tncnTax > 0
                        ? liveProgress.tncnRate || 10
                        : 0;
                    const draftPaidGrossTotal = inlineDraft.installments
                      .filter((i) => i.isPaid)
                      .reduce((s, i) => s + Math.max(0, Math.round(Number(i.amount) || 0)), 0);
                    const draftRemaining =
                      draftTncnRate > 0
                        ? Math.max(
                            0,
                            effectiveDraftSettlement -
                              Math.round((effectiveDraftSettlement * draftTncnRate) / 100) -
                              Math.max(
                                0,
                                draftPaidGrossTotal -
                                  Math.round((draftPaidGrossTotal * draftTncnRate) / 100)
                              )
                          )
                        : Math.max(0, effectiveDraftSettlement - draftPaidGrossTotal);
                    return (
                      <div className="grid grid-cols-12 gap-2 items-center">
                        <span className="col-span-5 font-bold uppercase">
                          CÒN LẠI PHẢI THANH TOÁN:
                        </span>
                        <span className="col-span-7">
                          <strong className="font-mono-tabular">
                            {draftRemaining.toLocaleString('vi-VN')} VNĐ
                          </strong>{' '}
                          <span className="italic text-slate-700">
                            {draftRemaining === 0
                              ? '(Đã thanh toán đủ 100%)'
                              : `(Bằng chữ: ${numberToVietnameseWords(draftRemaining)})`}
                          </span>
                        </span>
                      </div>
                    );
                  })()}
                </>
              ) : (
                <>
                  {po.partnerType === 'LABOR' && po.laborWorkItems && po.laborWorkItems.length > 0 && (
                    <div className="my-2">
                      <table className="w-full border-collapse border border-slate-400 text-[10.5px]">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-8">STT</th>
                            <th className="border border-slate-400 px-2 py-1 text-left">Hạng mục công việc</th>
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-12">KL</th>
                            <th className="border border-slate-400 px-1.5 py-1 text-center w-12">ĐVT</th>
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
                          <span>{po.laborTotalNet.toLocaleString('en-US')}</span>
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
                          <span>{fin.preTaxAmount.toLocaleString('en-US')}</span>
                          {renderFieldPin('preTaxAmount', 'Giá trị trước thuế', 'po-audit-pin-preTaxAmount')}
                        </span>
                      </div>

                      <div className="grid grid-cols-12 gap-2 items-baseline">
                        <span className="col-span-5 font-bold uppercase">
                          VAT ({fin.vatPercent}%):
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
                      className={`col-span-5 text-right font-mono-tabular font-extrabold text-[13px] inline-flex items-start justify-end ${highlightClass('totalAmount')}`}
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
                        {fin.needsContract
                          ? po.contractNumber || 'Chờ cấp số hợp đồng'
                          : 'Không áp dụng (Giá trị ≤ 5.000.000 VNĐ)'}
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

                  {liveProgress.installments.map((inst) => (
                    <div key={inst.id} className="grid grid-cols-12 gap-2 items-center">
                      <span className="col-span-5 font-bold uppercase">
                        GIÁ TRỊ THANH TOÁN {inst.label.toUpperCase()}:
                      </span>
                      <span
                        className={`col-span-7 inline-flex flex-wrap items-center gap-1.5 ${highlightClass('installments')}`}
                      >
                        <span>
                          <strong className="font-mono-tabular">
                            {inst.displayAmount.toLocaleString('vi-VN')} VNĐ
                          </strong>{' '}
                          {liveProgress.isLabor && liveProgress.tncnRate > 0 ? (
                            <span>
                              (Gross — Thực chi Net:{' '}
                              <strong className="font-mono-tabular">
                                {inst.displayNetAmount.toLocaleString('vi-VN')} VNĐ
                              </strong>{' '}
                              <span className="italic">
                                · Bằng chữ: {inst.displayNetAmountInWords}
                              </span>
                              )
                            </span>
                          ) : (
                            <span className="italic">
                              ( Bằng chữ: {inst.displayAmountInWords} )
                            </span>
                          )}
                        </span>
                        {inst.isPaid && (
                          <PaidRedStamp
                            paidDate={inst.paidDate}
                            voucherNumber={inst.voucherNumber}
                            size="sm"
                            className="ml-1 align-middle"
                          />
                        )}
                        {!isUnsavedDraft && po.status !== 'CANCELLED' && (
                          canConfirmInstallmentPayment && onSaveInlineAdjustment ? (
                            <label className="no-print inline-flex items-center gap-1 ml-1 px-1.5 py-0.5 rounded border border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100 text-[10px] font-bold text-emerald-800 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(inst.isPaid)}
                                disabled={inlineSaving}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setPendingPaymentConfirm({
                                    mode: 'QUICK',
                                    instId: inst.id,
                                    instLabel: inst.label,
                                    amount: inst.displayAmount,
                                    netAmount:
                                      liveProgress.isLabor && liveProgress.tncnRate > 0
                                        ? inst.displayNetAmount
                                        : undefined,
                                    nextIsPaid: checked,
                                  });
                                }}
                                className="w-3 h-3 accent-emerald-600 cursor-pointer"
                              />
                              <span>Đã thanh toán</span>
                            </label>
                          ) : (
                            <span
                              data-testid={`po-paid-status-readonly-${inst.id}`}
                              title="Chỉ Kế toán và Giám đốc mới được xác nhận thanh toán"
                              className={`no-print inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded border text-[10px] font-bold select-none ${
                                inst.isPaid
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              {inst.isPaid ? '✓ Đã thanh toán' : 'Chưa thanh toán'}
                            </span>
                          )
                        )}
                      </span>
                    </div>
                  ))}
                </>
              )}

              {!isEditingInline && (liveProgress.hasSettlementOrVariation || liveProgress.actualPaidTotal > 0) && (() => {
                const isLaborPo = liveProgress.isLabor;
                const laborTncnRate = liveProgress.tncnRate;
                const settlementGross = liveProgress.finalSettlementGross;
                const settlementTncn = liveProgress.settlementTncn;
                const settlementNet = liveProgress.settlementNet;
                const remainingPayableDisplay = liveProgress.remainingPayable;
                const remainingWordsDisplay = liveProgress.remainingPayableInWords;

                return (
                  <>
                    {liveProgress.hasSettlementOrVariation && (
                      <div className="grid grid-cols-12 gap-2 border-t border-slate-200 pt-1">
                        <span className="col-span-5 font-bold uppercase">
                          {isLaborPo
                            ? 'GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG (GROSS):'
                            : 'GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG:'}
                        </span>
                        <span
                          className={`col-span-7 font-mono-tabular font-bold inline-flex items-start ${highlightClass('finalSettlementAmount')}`}
                        >
                          <span>{settlementGross.toLocaleString('vi-VN')} VNĐ</span>
                        </span>
                      </div>
                    )}
                    {liveProgress.hasSettlementOrVariation && isLaborPo && laborTncnRate > 0 && (
                      <>
                        <div className="grid grid-cols-12 gap-2">
                          <span className="col-span-5 font-bold uppercase text-slate-700">
                            THUẾ TNCN {laborTncnRate}% KHẤU TRỪ NỘP THAY:
                          </span>
                          <span className="col-span-7 font-mono-tabular font-semibold text-slate-800">
                            {settlementTncn.toLocaleString('vi-VN')} VNĐ
                          </span>
                        </div>
                        <div className="grid grid-cols-12 gap-2">
                          <span className="col-span-5 font-bold uppercase text-slate-900">
                            SỐ TIỀN THỰC CHI TRẢ CHO THỢ (NET):
                          </span>
                          <span className="col-span-7">
                            <strong className="font-mono-tabular">
                              {settlementNet.toLocaleString('vi-VN')} VNĐ
                            </strong>{' '}
                            <span className="italic">
                              (Bằng chữ: {numberToVietnameseWords(settlementNet)})
                            </span>
                          </span>
                        </div>
                      </>
                    )}
                    <div className="grid grid-cols-12 gap-2">
                      <span className="col-span-5 font-bold uppercase">
                        CÒN LẠI PHẢI THANH TOÁN:
                      </span>
                      <span className="col-span-7">
                        <strong className="font-mono-tabular">
                          {remainingPayableDisplay.toLocaleString('vi-VN')} VNĐ
                        </strong>{' '}
                        <span className="italic">
                          {remainingPayableDisplay === 0
                            ? '(Đã thanh toán đủ 100%)'
                            : `(Bằng chữ: ${remainingWordsDisplay})`}
                        </span>
                      </span>
                    </div>
                  </>
                );
              })()}

              {!fin.hasFinalSettlement && po.partnerType === 'LABOR' && (() => {
                const laborTncnRate = resolveLaborTncnRateForPo(po);
                if (laborTncnRate <= 0) return null;
                const tncnWithheld = Math.round((fin.totalAmount * laborTncnRate) / 100);
                const netPayable = Math.max(0, fin.totalAmount - tncnWithheld);
                return (
                  <div className="border-t border-slate-200 pt-1 space-y-1">
                    <div className="grid grid-cols-12 gap-2">
                      <span className="col-span-5 font-bold uppercase text-slate-700">
                        THUẾ TNCN {laborTncnRate}% KHẤU TRỪ NỘP THAY:
                      </span>
                      <span className="col-span-7 font-mono-tabular font-semibold text-slate-800">
                        {tncnWithheld.toLocaleString('vi-VN')} VNĐ
                      </span>
                    </div>
                    <div className="grid grid-cols-12 gap-2">
                      <span className="col-span-5 font-bold uppercase text-slate-900">
                        SỐ TIỀN THỰC CHI TRẢ CHO THỢ (NET):
                      </span>
                      <span className="col-span-7">
                        <strong className="font-mono-tabular">
                          {netPayable.toLocaleString('vi-VN')} VNĐ
                        </strong>{' '}
                        <span className="italic">
                          (Bằng chữ: {numberToVietnameseWords(netPayable)})
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })()}

              {isEditingInline && inlineDraft ? (
                <>
                  <div className="grid grid-cols-12 gap-2 pt-1 items-center">
                    <span className="col-span-5 font-bold uppercase">SỐ TK / NGÂN HÀNG:</span>
                    <div className="col-span-7 flex flex-wrap gap-1.5">
                      <input
                        type="text"
                        value={inlineDraft.bankAccountNumber}
                        onChange={(e) =>
                          setInlineDraft({ ...inlineDraft, bankAccountNumber: e.target.value })
                        }
                        placeholder="Số tài khoản"
                        className={`flex-1 min-w-[130px] font-mono-tabular font-bold ${inlineInputCls}`}
                      />
                      <input
                        type="text"
                        value={inlineDraft.bankName}
                        onChange={(e) =>
                          setInlineDraft({ ...inlineDraft, bankName: e.target.value })
                        }
                        placeholder="Tên ngân hàng"
                        className={`flex-1 min-w-[130px] font-bold ${inlineInputCls}`}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-5 font-bold uppercase">TÊN TK:</span>
                    <input
                      type="text"
                      value={inlineDraft.bankAccountHolder}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, bankAccountHolder: e.target.value })
                      }
                      placeholder="Chủ tài khoản"
                      className={`col-span-7 font-bold uppercase ${inlineInputCls}`}
                    />
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-5 font-bold uppercase">NGÀY BẮT ĐẦU:</span>
                    <input
                      type="date"
                      value={inlineDraft.startDate}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, startDate: e.target.value })
                      }
                      className={`col-span-7 font-mono-tabular font-semibold ${inlineInputCls}`}
                    />
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-5 font-bold uppercase">NGÀY KẾT THÚC:</span>
                    <input
                      type="date"
                      value={inlineDraft.endDate}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, endDate: e.target.value })
                      }
                      className={`col-span-7 font-mono-tabular font-semibold ${inlineInputCls}`}
                    />
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-5 font-bold uppercase">GIỮ LẠI BẢO HÀNH:</span>
                    <div className="col-span-7 flex items-center gap-2">
                      <select
                        value={inlineDraft.warrantyMode}
                        onChange={(e) =>
                          setInlineDraft({
                            ...inlineDraft,
                            warrantyMode: e.target.value as PurchaseOrder['warrantyMode'],
                          })
                        }
                        className={`flex-1 font-semibold ${inlineInputCls}`}
                      >
                        <option value="NONE">Không giữ lại bảo hành</option>
                        <option value="RETENTION">Giữ lại % bảo hành</option>
                        <option value="BANK_GUARANTEE">Bảo lãnh ngân hàng</option>
                      </select>
                      {inlineDraft.warrantyMode === 'RETENTION' && (
                        <input
                          type="number"
                          min={0}
                          max={30}
                          step="any"
                          value={inlineDraft.warrantyRetentionPercent}
                          onChange={(e) =>
                            setInlineDraft({
                              ...inlineDraft,
                              warrantyRetentionPercent: Number(e.target.value) || 0,
                            })
                          }
                          className={`w-16 text-center font-mono-tabular font-bold ${inlineInputCls}`}
                        />
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-5 font-bold uppercase">BẢO HÀNH (THÁNG):</span>
                    <div className="col-span-7 flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={inlineDraft.warrantyMonths}
                        onChange={(e) =>
                          setInlineDraft({
                            ...inlineDraft,
                            warrantyMonths: Math.max(0, Math.round(Number(e.target.value) || 0)),
                          })
                        }
                        className={`w-20 text-center font-mono-tabular font-semibold ${inlineInputCls}`}
                      />
                      <span className="text-slate-700">tháng kể từ ngày nghiệm thu bàn giao</span>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-12 gap-2 pt-1">
                    <span className="col-span-5 font-bold uppercase">SỐ TK:</span>
                    <span className={`col-span-7 font-bold inline-flex items-start ${highlightClass('bankAccountNumber') || highlightClass('bankName')}`}>
                      <span>
                        {po.bankAccountNumber || '—'}{' '}
                        {po.bankName ? `TẠI NH ${po.bankName}` : ''}
                      </span>
                      {renderFieldPin(['bankAccountNumber', 'bankName'], 'Tài khoản / Ngân hàng')}
                    </span>
                  </div>

                  <div className="grid grid-cols-12 gap-2">
                    <span className="col-span-5 font-bold uppercase">TÊN TK:</span>
                    <span
                      className={`col-span-7 font-bold uppercase inline-flex items-start ${highlightClass('bankAccountHolder')}`}
                    >
                      <span>{po.bankAccountHolder || '—'}</span>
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
                </>
              )}
            </div>
          </div>

          {/* TERMS OF PAYMENT / ĐIỀU KIỆN THANH TOÁN */}
          <div className="border border-slate-400 mt-3">
            <div className="bg-[#D9E1F2] border-b border-slate-400 py-1.5 text-center font-extrabold uppercase tracking-wide text-[11.5px]">
              TERMS OF PAYMENT/ ĐIỀU KIỆN THANH TOÁN
            </div>
            <div className="p-3 space-y-2 text-[11.5px]">
              {isEditingInline && inlineDraft ? (
                <>
                  {inlineDraft.installments.map((inst, idx) => {
                    const draftPctSum = inlineDraft.installments.reduce(
                      (s, x) => s + (Number(x.percent) || 0),
                      0
                    );
                    const isLastSettlementTerm =
                      idx === inlineDraft.installments.length - 1 &&
                      (inlineDraft.finalSettlementAmount !== '' ||
                        Math.abs(draftPctSum - 100) > 0.5 ||
                        inst.percent > 100);
                    const termTag = isLastSettlementTerm
                      ? `(Phần còn lại theo quyết toán — ${inst.amount.toLocaleString('vi-VN')} VND)`
                      : inst.percent > 100 || inst.percent <= 0
                      ? `(${inst.amount.toLocaleString('vi-VN')} VND)`
                      : `(${inst.percent}% — ${inst.amount.toLocaleString('vi-VN')} VND)`;
                    return (
                      <div key={inst.id} className="flex flex-wrap items-center gap-2">
                        <span className="font-bold whitespace-nowrap">
                          - {inst.label} {termTag}:
                        </span>
                        <input
                          type="text"
                          value={inst.dueCondition}
                          onChange={(e) => {
                            const nextInsts = inlineDraft.installments.map((it, i) =>
                              i === idx ? { ...it, dueCondition: e.target.value } : it
                            );
                            setInlineDraft({ ...inlineDraft, installments: nextInsts });
                          }}
                          placeholder="Điều kiện thanh toán..."
                          className={`flex-1 min-w-[220px] ${inlineInputCls}`}
                        />
                      </div>
                    );
                  })}
                  <div className="flex items-center gap-2 pt-1">
                    <span className="font-semibold whitespace-nowrap">- Ghi chú thêm:</span>
                    <input
                      type="text"
                      value={inlineDraft.termsNote}
                      onChange={(e) =>
                        setInlineDraft({ ...inlineDraft, termsNote: e.target.value })
                      }
                      placeholder="Ghi chú điều kiện thanh toán (nếu có)..."
                      className={`flex-1 ${inlineInputCls}`}
                    />
                  </div>
                </>
              ) : (
                <>
                  {liveProgress.installments.map((inst) => (
                    <div
                      key={inst.id}
                      data-testid={`po-term-installment-${inst.id}`}
                      className={`flex items-center justify-between gap-3 ${highlightClass('installments')}`}
                    >
                      <p className="flex-1 min-w-0 inline-flex flex-wrap items-start">
                        <span>
                          - <strong>{inst.label}</strong>{' '}
                          <span className="font-mono-tabular font-semibold">
                            {inst.termBracketText}
                          </span>
                          : {inst.dueCondition || 'Thanh toán theo tiến độ và hồ sơ hợp lệ.'}
                        </span>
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
                </>
              )}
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
                <p className="font-bold">Người đề nghị/ Requester</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký, họ tên/ Sign, full name)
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
                <p className="font-bold">Giám đốc dự án/ Project manager</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký, họ tên/ Sign, full name)
                </p>
                <div className="h-[76px] flex items-center justify-center relative my-1">
                  {pmSigUrl && (
                    <img
                      src={pmSigUrl}
                      alt={`Chữ ký ${pmName || 'PM / GĐDA'}`}
                      data-testid="po-sig-img-pm"
                      className="max-h-[68px] max-w-[165px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold">
                  {pmName || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ PM xác nhận
                    </span>
                  )}
                </p>
              </div>
              <div className="relative">
                <p className="font-bold">Giám đốc/ Director</p>
                <p className="text-[10px] italic text-slate-600">
                  (Ký, họ tên, đóng dấu / Sign, full name, seal)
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

  const confirmDialog =
    pendingPaymentConfirm && canConfirmInstallmentPayment
      ? createPortal(
          <div
            className="no-print fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận trạng thái thanh toán đợt PO"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !inlineSaving) {
                setPendingPaymentConfirm(null);
              }
            }}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div
                className={`px-5 py-3.5 border-b flex items-center justify-between ${
                  pendingPaymentConfirm.nextIsPaid
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-sm">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {pendingPaymentConfirm.nextIsPaid
                      ? 'Xác nhận Đã thanh toán'
                      : 'Xác nhận Bỏ đánh dấu thanh toán'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={inlineSaving}
                  onClick={() => setPendingPaymentConfirm(null)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-slate-700">
                <p className="leading-relaxed">
                  {pendingPaymentConfirm.nextIsPaid ? (
                    <>
                      Bạn có chắc chắn muốn xác nhận{' '}
                      <strong className="text-emerald-800">Đã thanh toán</strong> cho{' '}
                      <strong>{pendingPaymentConfirm.instLabel}</strong> thuộc phiếu{' '}
                      <strong className="font-mono-tabular">{poDisplay}</strong>?
                    </>
                  ) : (
                    <>
                      Bạn có chắc chắn muốn{' '}
                      <strong className="text-amber-800">bỏ đánh dấu đã thanh toán</strong> cho{' '}
                      <strong>{pendingPaymentConfirm.instLabel}</strong> thuộc phiếu{' '}
                      <strong className="font-mono-tabular">{poDisplay}</strong>?
                    </>
                  )}
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Đối tác:</span>
                    <strong className="text-slate-900">{po.partnerName}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">
                      {typeof pendingPaymentConfirm.netAmount === 'number'
                        ? 'Giá trị Gross:'
                        : 'Số tiền đợt:'}
                    </span>
                    <strong className="font-mono-tabular text-slate-900">
                      {formatVND(pendingPaymentConfirm.amount)}
                    </strong>
                  </div>
                  {typeof pendingPaymentConfirm.netAmount === 'number' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Thực chi cho thợ (Net):</span>
                      <strong className="font-mono-tabular text-emerald-700">
                        {formatVND(pendingPaymentConfirm.netAmount)}
                      </strong>
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Thay đổi này sẽ đồng bộ trực tiếp sang ĐNTT, Hợp đồng và bảng chi phí KT-02.
                </p>
              </div>
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={inlineSaving}
                  onClick={() => setPendingPaymentConfirm(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="po-confirm-payment-toggle-btn"
                  disabled={inlineSaving}
                  onClick={async () => {
                    const target = pendingPaymentConfirm;
                    setPendingPaymentConfirm(null);
                    if (target.mode === 'QUICK') {
                      await handleQuickToggleInstallmentPaid(target.instId, target.nextIsPaid);
                    } else if (inlineDraft && typeof target.instIndex === 'number') {
                      const todayStr = new Date().toISOString().slice(0, 10);
                      const nextInsts = inlineDraft.installments.map((it, i) =>
                        i === target.instIndex
                          ? {
                              ...it,
                              isPaid: target.nextIsPaid,
                              paidDate: target.nextIsPaid
                                ? it.paidDate || todayStr
                                : undefined,
                            }
                          : it
                      );
                      setInlineDraft({ ...inlineDraft, installments: nextInsts });
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white font-bold cursor-pointer disabled:opacity-60 ${
                    pendingPaymentConfirm.nextIsPaid
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {pendingPaymentConfirm.nextIsPaid
                      ? 'Xác nhận đã thanh toán'
                      : 'Xác nhận bỏ đánh dấu'}
                  </span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  if (embedded) {
    return (
      <>
        {modalContent}
        {confirmDialog}
      </>
    );
  }
  return (
    <>
      {createPortal(modalContent, document.body)}
      {confirmDialog}
    </>
  );
};
