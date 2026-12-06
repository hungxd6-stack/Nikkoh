import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  FileText,
  Loader2,
  Receipt,
  Trash2,
  X,
} from 'lucide-react';
import {
  DirectoryPartner,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  PaymentRequest,
  PoPartnerType,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  buildPaymentRequestPdfFilename,
  ConfirmPaymentRequestPaidPayload,
  UpsertPaymentRequestPayload,
} from '../utils/paymentRequests';
import {
  buildContractPdfFilename,
  computePoFinancials,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import {
  buildLivePaymentRequestForPo,
  buildPoPdfFilename,
  resolveUnifiedPoHeader,
  UnifiedPoTabId,
} from '../utils/unifiedPoWorkspace';
import { LinkedContractModal } from './LinkedContractModal';
import { PaymentRequestPdfModal } from './PaymentRequestPdfModal';
import {
  PurchaseOrderFormHandle,
  PurchaseOrderFormModal,
} from './PurchaseOrderFormModal';
import { MissingInfoFieldKey } from '../utils/poProposalWorkflow';
import { PurchaseOrderPdfModal } from './PurchaseOrderPdfModal';

interface UnifiedPoWorkspaceModalProps {
  project: Project;
  currentUser: UserAccount;
  partnerDirectory?: DirectoryPartner[];
  companyLogoUrl?: string;
  /** PO đang mở (null nếu đang lập mới) */
  editingPo: PurchaseOrder | null;
  prefillContractor?: ProjectContractor | null;
  prefillFieldProposal?: FieldPoProposal | null;
  restrictedPartnerTypes?: PoPartnerType[];
  initialTab?: UnifiedPoTabId;
  initialInstallmentId?: string | null;
  canManage: boolean;
  canEditDntt: boolean;
  canConfirmPaid: boolean;
  isAccountant: boolean;
  canDelete?: boolean;
  onClose: () => void;
  onSavePo: (
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePo?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePo?: (poId: string) => Promise<void> | void;
  onMarkInstallmentPaid?: (
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateLinkedContract?: (
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestMissingInfo?: (
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApproveContractPrint?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnContract?: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpsertPaymentRequest?: (
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePaymentRequestPrint?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaymentRequestPaid?: (
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      };
}

export const UnifiedPoWorkspaceModal: React.FC<UnifiedPoWorkspaceModalProps> = ({
  project,
  currentUser,
  partnerDirectory = [],
  companyLogoUrl,
  editingPo,
  prefillContractor,
  prefillFieldProposal,
  restrictedPartnerTypes,
  initialTab = 'PO',
  initialInstallmentId = null,
  canManage,
  canEditDntt,
  canConfirmPaid,
  isAccountant,
  canDelete = false,
  onClose,
  onSavePo,
  onCompletePo,
  onDeletePo,
  onMarkInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onRequestMissingInfo,
}) => {
  const [poSubMode, setPoSubMode] = useState<'FORM' | 'PREVIEW'>('FORM');
  const [activeTab, setActiveTab] = useState<UnifiedPoTabId>(initialTab);
  const [selectedInstallmentId, setSelectedInstallmentId] = useState<string | null>(
    initialInstallmentId
  );
  const [liveDraftPo, setLiveDraftPo] = useState<PurchaseOrder | null>(editingPo);
  const [busyAction, setBusyAction] = useState<'SUBMIT' | 'PRINT' | null>(null);
  const [printTarget, setPrintTarget] = useState<UnifiedPoTabId | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const formActionRef = useRef<PurchaseOrderFormHandle | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Sync editingPo updates from store into liveDraftPo metadata
  useEffect(() => {
    if (editingPo) {
      setLiveDraftPo((prev) => (prev && prev.id === editingPo.id ? { ...prev, ...editingPo } : editingPo));
    }
  }, [editingPo]);

  // Body print class + Escape to close
  useEffect(() => {
    document.body.classList.add('nikkoh-print-modal-open');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const effectivePo = liveDraftPo ?? editingPo;
  const isUnsavedDraft = !editingPo;
  const header = useMemo(() => resolveUnifiedPoHeader(effectivePo), [effectivePo]);
  const paymentRequests = project.paymentRequests ?? [];

  const installments = effectivePo?.installments ?? [];
  const activeInstallmentId = useMemo(() => {
    if (
      selectedInstallmentId &&
      installments.some((i) => i.id === selectedInstallmentId)
    ) {
      return selectedInstallmentId;
    }
    return installments[0]?.id ?? null;
  }, [installments, selectedInstallmentId]);

  const livePaymentRequest = useMemo(() => {
    if (!effectivePo) return null;
    return buildLivePaymentRequestForPo(
      project,
      effectivePo,
      paymentRequests,
      activeInstallmentId,
      currentUser
    );
  }, [project, effectivePo, paymentRequests, activeInstallmentId, currentUser]);

  const fin = useMemo(
    () => (effectivePo ? computePoFinancials(effectivePo) : null),
    [effectivePo]
  );

  // Clean print orchestration: renders ONLY the requested document sheet inside `@media print`
  const triggerIndependentPdfPrint = (target: UnifiedPoTabId) => {
    if (!effectivePo) return;
    if (target === 'CONTRACT' && !header.needsContract) {
      setBanner({
        type: 'err',
        text: 'PO này không yêu cầu lập Hợp đồng (giá trị ≤ 5.000.000 VNĐ và không thuộc nhóm Nhân công).',
      });
      return;
    }
    if (target === 'DNTT' && !livePaymentRequest) {
      setBanner({
        type: 'err',
        text: effectivePo.isPaidFromAdvance
          ? 'PO chi từ quỹ Tạm ứng công trường — không lập Phiếu ĐNTT.'
          : 'Vui lòng thêm ít nhất 1 đợt thanh toán ở Thẻ ① PO để xuất Phiếu ĐNTT.',
      });
      return;
    }

    setBanner(null);
    const prevTitle = document.title;
    if (target === 'PO') {
      document.title = buildPoPdfFilename(effectivePo);
    } else if (target === 'CONTRACT') {
      document.title = buildContractPdfFilename(effectivePo);
    } else if (target === 'DNTT' && livePaymentRequest) {
      document.title = buildPaymentRequestPdfFilename(livePaymentRequest);
    }

    setPrintTarget(target);
    setBusyAction('PRINT');

    const cleanup = () => {
      document.title = prevTitle;
      setPrintTarget(null);
      setBusyAction(null);
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        setTimeout(cleanup, 1200);
      });
    });
  };

  // Primary Footer Action: Management / Purchasing -> Hoàn tất & Gửi Kế toán
  const handleCompleteAndSendToAccountant = async () => {
    setBanner(null);
    setBusyAction('SUBMIT');
    try {
      let savedPo: PurchaseOrder | null = editingPo;
      if (formActionRef.current) {
        savedPo = await formActionRef.current.validateAndSave();
        if (!savedPo) {
          setActiveTab('PO');
          scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          setBanner({
            type: 'err',
            text: 'Vui lòng hoàn thiện đầy đủ thông tin bắt buộc ở Thẻ ① ĐƠN ĐẶT HÀNG (PO) trước khi gửi Kế toán.',
          });
          setBusyAction(null);
          return;
        }
      }
      if (!savedPo) {
        setBanner({
          type: 'err',
          text: 'Chưa có dữ liệu Đơn đặt hàng (PO) để hoàn tất.',
        });
        setBusyAction(null);
        return;
      }

      // 1. Hoàn tất PO
      if (onCompletePo) {
        const poRes = await onCompletePo(savedPo.id);
        if (poRes && poRes.ok === false) {
          setBanner({
            type: 'err',
            text: poRes.error || 'Không thể hoàn tất Đơn đặt hàng (PO).',
          });
          setBusyAction(null);
          return;
        }
      }

      // 2. Hoàn tất & gửi Hợp đồng (nếu bắt buộc)
      const savedFin = computePoFinancials(savedPo);
      if (savedFin.needsContract && onCompleteLinkedContract) {
        await onCompleteLinkedContract(savedPo.id);
      }

      // 3. Hoàn tất & gửi ĐNTT đợt đang chọn (nếu không chi từ tạm ứng)
      if (!savedPo.isPaidFromAdvance && onCompletePaymentRequest) {
        const targetInstId =
          activeInstallmentId || savedPo.installments?.[0]?.id || null;
        if (targetInstId) {
          const matchedReq =
            paymentRequests.find(
              (r) => r.poId === savedPo!.id && r.installmentId === targetInstId
            ) ?? null;
          const reqId = matchedReq?.id || `pr-${savedPo.id}-${targetInstId}`;
          if (!matchedReq || matchedReq.status !== 'PAID') {
            await onCompletePaymentRequest(reqId);
          }
        }
      }

      setBanner({
        type: 'ok',
        text: 'Đã hoàn tất & gửi trọn bộ hồ sơ (PO / Hợp đồng / ĐNTT) sang Kế toán! Bạn có thể tải PDF sạch ngay bằng 3 nút bên dưới.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Primary Footer Action: Accountant -> Xác nhận đã thanh toán
  const handleAccountantPrimaryClick = async () => {
    setBanner(null);
    if (!effectivePo) return;
    if (activeTab !== 'DNTT') {
      setActiveTab('DNTT');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      setBanner({
        type: 'ok',
        text: 'Kiểm tra số tiền thực chi, ngày chi và số UNC bên dưới rồi bấm "Xác nhận đã thanh toán hoàn tất".',
      });
      return;
    }
    const confirmBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="dntt-confirm-paid-btn"]'
    );
    if (confirmBtn && !confirmBtn.disabled) {
      confirmBtn.click();
      return;
    }
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isAllPaid = Boolean(
    livePaymentRequest && livePaymentRequest.status === 'PAID'
  );

  const tabButtonBase =
    'shrink-0 sm:flex-1 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-3 rounded-lg text-[11px] sm:text-[13px] font-bold tracking-tight transition-all cursor-pointer border whitespace-nowrap';

  const modalNode = (
    <div
      data-testid="unified-po-workspace-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ đặt hàng & thanh toán: ${header.partnerTitle}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[85] bg-slate-900/70 backdrop-blur-[1px] flex items-center justify-center p-1.5 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible"
    >
      <div className="bg-white rounded-xl sm:rounded-2xl w-full max-w-5xl h-[95vh] sm:h-[93vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200/80 print:h-auto print:max-w-none print:rounded-none print:border-0 print:shadow-none print:block print-only-sheet">
        {/* ================= TẦNG 1: HEADER CỐ ĐỊNH TRÊN CÙNG ================= */}
        <header className="no-print bg-slate-900 text-white px-3 sm:px-6 py-3 sm:py-3.5 shrink-0 border-b border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  data-testid="unified-po-header-title"
                  className="text-xs sm:text-base font-extrabold tracking-tight text-white leading-snug break-words"
                >
                  HỒ SƠ ĐẶT HÀNG &amp; THANH TOÁN:{' '}
                  <span className="text-amber-300">{header.partnerTitle}</span>{' '}
                  <span className="text-slate-300 font-semibold">
                    ({header.categoryLabel})
                  </span>
                </h2>
                {effectivePo && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-semibold shrink-0 ${
                      isAllPaid
                        ? 'bg-emerald-500 text-white'
                        : effectivePo.status === 'COMPLETED'
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                        : 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                    }`}
                  >
                    {isAllPaid
                      ? 'Đã thanh toán'
                      : effectivePo.status === 'COMPLETED'
                      ? 'Đã gửi Kế toán'
                      : isUnsavedDraft
                      ? 'Đang lập mới'
                      : 'Bản nháp'}
                  </span>
                )}
              </div>
              <p
                data-testid="unified-po-header-subtitle"
                className="text-[11px] sm:text-xs text-slate-300 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono-tabular"
              >
                <span>Mã PO: {header.poCodeDisplay}</span>
                <span className="text-slate-600">·</span>
                <span className="text-emerald-300 font-semibold">
                  {header.amountSummary}
                </span>
              </p>
            </div>

            <button
              type="button"
              data-testid="unified-po-close-btn"
              onClick={onClose}
              aria-label="Đóng cửa sổ hồ sơ 3-trong-1"
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 min-h-[36px] rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-500/80 text-xs font-bold cursor-pointer transition-colors"
            >
              <X className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Đóng</span>
            </button>
          </div>
        </header>

        {/* ================= TẦNG 2: THANH 3 THẺ CHUYỂN ĐỔI TRỰC TIẾP ================= */}
        <div className="no-print bg-slate-100 border-b border-slate-200 px-3 sm:px-6 py-2.5 shrink-0">
          <div
            role="tablist"
            aria-label="Bộ hồ sơ 3-trong-1"
            className="flex items-stretch gap-2 overflow-x-auto pb-0.5 sm:pb-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'PO'}
              data-testid="unified-tab-po"
              onClick={() => {
                setActiveTab('PO');
                scrollContainerRef.current?.scrollTo({ top: 0 });
              }}
              className={`${tabButtonBase} ${
                activeTab === 'PO'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>① ĐƠN ĐẶT HÀNG (PO)</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'CONTRACT'}
              data-testid="unified-tab-contract"
              onClick={() => {
                setActiveTab('CONTRACT');
                scrollContainerRef.current?.scrollTo({ top: 0 });
              }}
              className={`${tabButtonBase} ${
                activeTab === 'CONTRACT'
                  ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50 hover:text-slate-900'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>② HỢP ĐỒNG ({header.contractLabel})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'DNTT'}
              data-testid="unified-tab-dntt"
              onClick={() => {
                setActiveTab('DNTT');
                scrollContainerRef.current?.scrollTo({ top: 0 });
              }}
              className={`${tabButtonBase} ${
                activeTab === 'DNTT'
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>③ PHIẾU ĐNTT</span>
              {installments.length > 1 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular ${
                    activeTab === 'DNTT'
                      ? 'bg-emerald-700 text-emerald-100'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {installments.length} đợt
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {banner && (
          <div
            data-testid="unified-po-feedback-banner"
            className={`no-print px-4 sm:px-6 py-2.5 text-xs font-semibold border-b flex items-center justify-between gap-2 shrink-0 ${
              banner.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Đóng thông báo"
              className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ================= NỘI DUNG CUỘN GIỮA MODAL ================= */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto bg-slate-100/70 print:overflow-visible print:bg-white"
        >
          {/* TAB ①: FORM PO ĐẦY ĐỦ (Luôn mount ẩn để bảo toàn 100% state & live sync sang Tab ② & ③) */}
          <div className={activeTab === 'PO' ? 'block no-print' : 'hidden no-print'}>
            {effectivePo && (
              <div className="px-4 sm:px-5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                  <button
                    type="button"
                    data-testid="unified-po-submode-form"
                    onClick={() => setPoSubMode('FORM')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                      poSubMode === 'FORM'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Nhập liệu &amp; Rà soát (✓ / BỔ SUNG)
                  </button>
                  <button
                    type="button"
                    data-testid="unified-po-submode-preview"
                    onClick={() => setPoSubMode('PREVIEW')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                      poSubMode === 'PREVIEW'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Xem bản in PO (A4 + Dấu ĐÃ THANH TOÁN)
                  </button>
                </div>
                {editingPo && canDelete && onDeletePo && (
                  !confirmDelete ? (
                    <button
                      type="button"
                      data-testid="unified-po-delete-btn"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa PO này</span>
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-2 bg-rose-50 border border-rose-300 px-3 py-1 rounded-lg">
                      <span className="text-rose-900 font-semibold text-[11px]">
                        Xác nhận xóa PO &amp; đồng bộ KT-02?
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        data-testid="unified-po-delete-confirm-btn"
                        onClick={() => void onDeletePo(editingPo.id)}
                        className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Xóa ngay
                      </button>
                    </div>
                  )
                )}
              </div>
            )}
            <div className={poSubMode === 'FORM' ? 'block' : 'hidden'}>
              <PurchaseOrderFormModal
                embedded
                project={project}
                currentUser={currentUser}
                partnerDirectory={partnerDirectory}
                editingPo={editingPo}
                prefillContractor={prefillContractor}
                prefillFieldProposal={prefillFieldProposal}
                restrictedPartnerTypes={restrictedPartnerTypes}
                onClose={onClose}
                onSave={onSavePo}
                onCompletePo={onCompletePo}
                onMarkInstallmentPaid={onMarkInstallmentPaid}
                onRequestMissingInfo={onRequestMissingInfo}
                onOpenPrintPreview={() => triggerIndependentPdfPrint('PO')}
                onOpenLinkedContract={() => setActiveTab('CONTRACT')}
                onOpenPaymentRequest={(_po, instId) => {
                  setSelectedInstallmentId(instId);
                  setActiveTab('DNTT');
                }}
                onLiveDraftChange={setLiveDraftPo}
                formActionRef={formActionRef}
              />
            </div>
            {effectivePo && poSubMode === 'PREVIEW' && (
              <PurchaseOrderPdfModal
                embedded
                project={project}
                po={effectivePo}
                companyLogoUrl={companyLogoUrl}
                canManage={canManage}
                onClose={onClose}
              />
            )}
          </div>

          {/* BẢN IN PO SẠCH (Chỉ hiển thị khi bấm nút "Tải PDF: PO") */}
          {effectivePo && printTarget === 'PO' && (
            <div className="hidden print:block">
              <PurchaseOrderPdfModal
                embedded
                project={project}
                po={effectivePo}
                companyLogoUrl={companyLogoUrl}
                canManage={canManage}
                onClose={onClose}
              />
            </div>
          )}

          {/* TAB ②: XEM TRƯỚC HỢP ĐỒNG (HĐGKTG / HĐTC — Times New Roman + Sửa trực tiếp ô vàng) */}
          {effectivePo && (activeTab === 'CONTRACT' || printTarget === 'CONTRACT') && (
            <div
              className={
                printTarget === 'CONTRACT'
                  ? 'block'
                  : activeTab === 'CONTRACT'
                  ? 'block no-print'
                  : 'hidden'
              }
            >
              {fin?.needsContract ? (
                <LinkedContractModal
                  embedded
                  isUnsavedDraft={isUnsavedDraft}
                  project={project}
                  po={effectivePo}
                  currentUser={currentUser}
                  canManage={canManage}
                  onClose={onClose}
                  onSaveContract={async (updates) => {
                    if (!editingPo || !onUpdateLinkedContract) {
                      return {
                        ok: false,
                        error:
                          'Vui lòng bấm "Hoàn tất & Gửi Kế toán" để lưu PO trước khi lưu chỉnh sửa hợp đồng.',
                      };
                    }
                    return onUpdateLinkedContract(editingPo.id, updates);
                  }}
                  onCompleteContract={async () => {
                    if (!editingPo || !onCompleteLinkedContract) {
                      return {
                        ok: false,
                        error: 'Chưa có PO đã lưu để gửi hợp đồng.',
                      };
                    }
                    return onCompleteLinkedContract(editingPo.id);
                  }}
                  onAccountantApprovePrint={
                    editingPo && onAccountantApproveContractPrint
                      ? () => onAccountantApproveContractPrint(editingPo.id)
                      : undefined
                  }
                  onAccountantReturn={
                    editingPo && onAccountantReturnContract
                      ? (reason) => onAccountantReturnContract(editingPo.id, reason)
                      : undefined
                  }
                />
              ) : (
                <div className="p-8 sm:p-12 text-center bg-white m-4 rounded-xl border border-slate-200 space-y-2">
                  <FileCheck2 className="w-10 h-10 text-slate-400 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Không yêu cầu lập Hợp đồng
                  </h3>
                  <p className="text-xs text-slate-600 max-w-md mx-auto">
                    PO nhóm Nhà thầu phụ / Nhà cung cấp có giá trị từ{' '}
                    <span className="font-semibold">5.000.000 VNĐ</span> trở xuống chỉ
                    cần Đơn đặt hàng (PO) và Phiếu ĐNTT. (Nhóm Nhân công / Tổ thợ luôn
                    bắt buộc lập HĐGKTG ở mọi giá trị).
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB ③: XEM TRƯỚC PHIẾU ĐNTT */}
          {effectivePo && (activeTab === 'DNTT' || printTarget === 'DNTT') && (
            <div
              className={
                printTarget === 'DNTT'
                  ? 'block'
                  : activeTab === 'DNTT'
                  ? 'block no-print'
                  : 'hidden'
              }
            >
              {/* Bộ chọn đợt thanh toán khi PO có nhiều hơn 1 đợt */}
              {!effectivePo.isPaidFromAdvance && installments.length > 1 && (
                <div className="no-print px-4 sm:px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-slate-500 font-semibold mr-1">
                    Chọn đợt thanh toán:
                  </span>
                  {installments.map((inst, idx) => {
                    const active = inst.id === activeInstallmentId;
                    return (
                      <button
                        key={inst.id}
                        type="button"
                        onClick={() => setSelectedInstallmentId(inst.id)}
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {inst.label || `Đợt ${idx + 1}`} ({inst.percent}%)
                        {inst.isPaid ? ' ✓' : ''}
                      </button>
                    );
                  })}
                </div>
              )}

              {livePaymentRequest ? (
                <PaymentRequestPdfModal
                  embedded
                  isUnsavedDraft={isUnsavedDraft}
                  project={project}
                  paymentRequest={livePaymentRequest}
                  currentUser={currentUser}
                  companyLogoUrl={companyLogoUrl}
                  canEdit={canEditDntt}
                  onClose={onClose}
                  onSaveDetails={async (reqId, updates) => {
                    if (!editingPo || !onUpsertPaymentRequest) {
                      return {
                        ok: false,
                        error:
                          'Vui lòng bấm "Hoàn tất & Gửi Kế toán" để lưu PO trước khi sửa ĐNTT.',
                      };
                    }
                    return onUpsertPaymentRequest(reqId, updates);
                  }}
                  onCompleteRequest={async (reqId) => {
                    if (!editingPo || !onCompletePaymentRequest) {
                      return { ok: false, error: 'Chưa có phiếu ĐNTT đã lưu.' };
                    }
                    return onCompletePaymentRequest(reqId);
                  }}
                  onAccountantApprovePrint={
                    editingPo && onAccountantApprovePaymentRequestPrint
                      ? (reqId) => onAccountantApprovePaymentRequestPrint(reqId)
                      : undefined
                  }
                  onAccountantReturn={
                    editingPo && onAccountantReturnPaymentRequest
                      ? (reqId, reason) =>
                          onAccountantReturnPaymentRequest(reqId, reason)
                      : undefined
                  }
                  onConfirmPaid={async (reqId, payload) => {
                    if (!editingPo || !onConfirmPaymentRequestPaid) {
                      return {
                        ok: false,
                        error: 'Chưa kết nối thao tác xác nhận thanh toán ĐNTT.',
                      };
                    }
                    return onConfirmPaymentRequestPaid(reqId, payload);
                  }}
                  onOpenRemainderRequest={(remainderId) => {
                    const rem = paymentRequests.find((r) => r.id === remainderId);
                    if (rem?.installmentId) {
                      setSelectedInstallmentId(rem.installmentId);
                    }
                  }}
                />
              ) : (
                <div className="p-8 sm:p-12 text-center bg-white m-4 rounded-xl border border-slate-200 space-y-2">
                  <Receipt className="w-10 h-10 text-slate-400 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {effectivePo.isPaidFromAdvance
                      ? 'PO chi từ quỹ Tạm ứng công trường'
                      : 'Chưa có đợt thanh toán'}
                  </h3>
                  <p className="text-xs text-slate-600 max-w-md mx-auto">
                    {effectivePo.isPaidFromAdvance
                      ? 'Khoản chi này được đối trừ trực tiếp vào Sổ Tạm ứng & Hoàn ứng công trường nên không lập Phiếu Đề nghị Thanh toán (ĐNTT).'
                      : 'Quay lại Thẻ ① ĐƠN ĐẶT HÀNG (PO) để bổ sung ít nhất 1 đợt thanh toán.'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ================= TẦNG 3: THANH CÔNG CỤ ĐÁY MODAL (FOOTER CỐ ĐỊNH) ================= */}
        <footer className="no-print bg-white border-t border-slate-200 px-3 sm:px-6 py-2.5 sm:py-3 shrink-0 shadow-[0_-4px_12px_rgba(15,23,42,0.04)]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            {/* Bên trái: 3 nút tải PDF độc lập */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                data-testid="unified-pdf-po-btn"
                disabled={!effectivePo || busyAction !== null}
                onClick={() => triggerIndependentPdfPrint('PO')}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] sm:text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>Tải PDF: PO</span>
              </button>

              <button
                type="button"
                data-testid="unified-pdf-contract-btn"
                disabled={!effectivePo || !header.needsContract || busyAction !== null}
                title={
                  header.needsContract
                    ? 'Tải PDF Hợp đồng sạch (tự động bỏ 100% nền highlight vàng #FEF08A)'
                    : 'PO này không yêu cầu lập Hợp đồng'
                }
                onClick={() => triggerIndependentPdfPrint('CONTRACT')}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[38px] rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-[11px] sm:text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Tải PDF: Hợp đồng (Sạch)</span>
              </button>

              <button
                type="button"
                data-testid="unified-pdf-dntt-btn"
                disabled={!livePaymentRequest || busyAction !== null}
                title={
                  livePaymentRequest
                    ? 'Tải PDF Phiếu Đề nghị Thanh toán'
                    : 'Không có Phiếu ĐNTT khả dụng'
                }
                onClick={() => triggerIndependentPdfPrint('DNTT')}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[38px] rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-950 text-[11px] sm:text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span>Tải PDF: ĐNTT</span>
              </button>
            </div>

            {/* Bên phải: 1 nút hành động chính nổi bật */}
            <div className="flex items-center justify-end shrink-0">
              {isAccountant && canConfirmPaid ? (
                <button
                  type="button"
                  data-testid="unified-primary-action-btn"
                  disabled={busyAction !== null || isAllPaid || !livePaymentRequest}
                  onClick={() => void handleAccountantPrimaryClick()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-[13px] font-extrabold tracking-wide shadow-sm cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>
                    {isAllPaid
                      ? 'ĐÃ THANH TOÁN HOÀN TẤT'
                      : 'XÁC NHẬN ĐÃ THANH TOÁN'}
                  </span>
                </button>
              ) : canManage ? (
                <button
                  type="button"
                  data-testid="unified-primary-action-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleCompleteAndSendToAccountant()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-[13px] font-extrabold tracking-wide shadow-sm cursor-pointer disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {busyAction === 'SUBMIT' ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Check className="w-4 h-4 shrink-0" />
                  )}
                  <span>HOÀN TẤT &amp; GỬI KẾ TOÁN</span>
                </button>
              ) : null}
            </div>
          </div>
        </footer>
      </div>
    </div>
  );

  return createPortal(modalNode, document.body);
};
