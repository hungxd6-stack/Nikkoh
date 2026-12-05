import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Lock,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  Send,
  X,
} from 'lucide-react';
import {
  HdgktgContractData,
  HdtcContractData,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  buildContractPdfFilename,
  createDefaultHdgktgData,
  createDefaultHdtcData,
  getContractTemplateType,
  getEffectiveContractReviewStatus,
} from '../utils/purchaseOrders';
import { canAccountantApproveContractPrint } from '../utils/permissions';
import { HdtcContractTemplate } from './contracts/HdtcContractTemplate';
import { HdgktgContractTemplate } from './contracts/HdgktgContractTemplate';

interface LinkedContractModalProps {
  project: Project;
  po: PurchaseOrder;
  currentUser?: UserAccount;
  canManage: boolean;
  onClose: () => void;
  onSaveContract: (updates: {
    contractNumber?: string;
    hdtcData?: HdtcContractData;
    hdgktgData?: HdgktgContractData;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteContract: () =>
    | Promise<{ ok: boolean; error?: string }>
    | { ok: boolean; error?: string };
  onAccountantApprovePrint?: () =>
    | Promise<{ ok: boolean; error?: string }>
    | { ok: boolean; error?: string };
  onAccountantReturn?: (
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenPo?: () => void;
  onOpenDntt?: () => void;
  embedded?: boolean;
  isUnsavedDraft?: boolean;
}

export const LinkedContractModal: React.FC<LinkedContractModalProps> = ({
  project,
  po,
  currentUser,
  canManage,
  onClose,
  onSaveContract,
  onCompleteContract,
  onAccountantApprovePrint,
  onAccountantReturn,
  onOpenPo,
  onOpenDntt,
  embedded = false,
  isUnsavedDraft = false,
}) => {
  const templateType = getContractTemplateType(po.partnerType);
  const reviewStatus = getEffectiveContractReviewStatus(po);
  const isApprovedForPrint = Boolean(po.contractApprovedForPrint);
  const canExportPdf =
    isApprovedForPrint ||
    po.contractStatus === 'COMPLETED' ||
    reviewStatus === 'PENDING_ACCOUNTANT' ||
    reviewStatus === 'APPROVED_FOR_PRINT';
  const canAccountantApprove = Boolean(
    currentUser && canAccountantApproveContractPrint(currentUser, project)
  );

  const [editMode, setEditMode] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [showReturnBox, setShowReturnBox] = useState<boolean>(false);
  const [returnReason, setReturnReason] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [contractNumber, setContractNumber] = useState<string>(po.contractNumber);
  const [hdtcData, setHdtcData] = useState<HdtcContractData>(() =>
    createDefaultHdtcData(po)
  );
  const [hdgktgData, setHdgktgData] = useState<HdgktgContractData>(() =>
    createDefaultHdgktgData(po, project.location)
  );

  useEffect(() => {
    setContractNumber(po.contractNumber);
    setHdtcData(createDefaultHdtcData(po));
    setHdgktgData(createDefaultHdgktgData(po, project.location));
  }, [po, project.location]);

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

  const contractLogs = (po.editHistory ?? []).filter(
    (log) => log.target === 'CONTRACT'
  );

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    const res = await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
    });
    setSaving(false);
    if (!res || res.ok !== false) {
      setEditMode(false);
      setStatusMessage({ type: 'ok', text: 'Đã lưu thay đổi hợp đồng.' });
    } else {
      setStatusMessage({ type: 'err', text: res.error || 'Không thể lưu hợp đồng.' });
    }
  };

  const handleSubmitToAccountant = async () => {
    setSaving(true);
    setStatusMessage(null);
    await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
    });
    const res = await onCompleteContract();
    setSaving(false);
    setEditMode(false);
    if (res && res.ok === false) {
      setStatusMessage({
        type: 'err',
        text: res.error || 'Không thể gửi hợp đồng sang Kế toán.',
      });
    } else {
      setStatusMessage({
        type: 'ok',
        text: 'Đã hoàn tất & gửi Hợp đồng sang Kế toán — Bạn có thể Xuất PDF sạch ngay (tự động xóa nền vàng #FEF08A).',
      });
    }
  };

  const handleAccountantApprove = async () => {
    if (!onAccountantApprovePrint) return;
    setSaving(true);
    setStatusMessage(null);
    const res = await onAccountantApprovePrint();
    setSaving(false);
    if (res && res.ok === false) {
      setStatusMessage({
        type: 'err',
        text: res.error || 'Không thể xác nhận duyệt in PDF.',
      });
    } else {
      setShowReturnBox(false);
      setStatusMessage({
        type: 'ok',
        text: 'Kế toán đã xác nhận duyệt — nút Xuất file PDF sạch đã được mở khóa.',
      });
    }
  };

  const handleAccountantReturn = async () => {
    if (!onAccountantReturn) return;
    if (!returnReason.trim()) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng nhập lý do trả lại để Purchasing chỉnh sửa.',
      });
      return;
    }
    setSaving(true);
    setStatusMessage(null);
    const res = await onAccountantReturn(returnReason.trim());
    setSaving(false);
    if (res && res.ok === false) {
      setStatusMessage({
        type: 'err',
        text: res.error || 'Không thể trả lại hợp đồng.',
      });
    } else {
      setShowReturnBox(false);
      setReturnReason('');
      setStatusMessage({
        type: 'ok',
        text: 'Đã trả lại Hợp đồng cho Purchasing chỉnh sửa.',
      });
    }
  };

  const handleExportCleanPdf = () => {
    if (!canExportPdf) return;
    const prevTitle = document.title;
    const pdfFilename = buildContractPdfFilename({
      ...po,
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : po.hdtcData,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : po.hdgktgData,
    });
    document.title = pdfFilename;
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  };

  const statusBadge =
    reviewStatus === 'APPROVED_FOR_PRINT'
      ? {
          cls: 'bg-emerald-700 text-white',
          text: `Đã hoàn tất & duyệt in PDF${po.contractApprovedByName ? ` (${po.contractApprovedByName})` : ''}`,
        }
      : reviewStatus === 'PENDING_ACCOUNTANT'
      ? {
          cls: 'bg-emerald-700 text-white',
          text: 'Đã hoàn tất · Đã gửi Kế toán',
        }
      : reviewStatus === 'RETURNED_TO_PURCHASING'
      ? {
          cls: 'bg-rose-600 text-white',
          text: 'Kế toán trả lại chỉnh sửa',
        }
      : {
          cls: 'bg-amber-400 text-slate-950',
          text: 'Bản nháp (Tô vàng #FEF08A)',
        };

  const pdfFilenamePreview = buildContractPdfFilename({
    ...po,
    contractNumber,
    hdtcData: templateType === 'HDTC' ? hdtcData : po.hdtcData,
    hdgktgData: templateType === 'HDGKTG' ? hdgktgData : po.hdgktgData,
  });

  const modalContent = (
    <div
      data-testid="linked-contract-modal"
      role={embedded ? undefined : 'dialog'}
      aria-modal={embedded ? undefined : true}
      aria-label={embedded ? undefined : `Hợp đồng ${templateType} liên kết PO`}
      onClick={
        embedded
          ? undefined
          : (e) => {
              if (e.target === e.currentTarget) onClose();
            }
      }
      className={
        embedded
          ? 'w-full print:static print:p-0 print:bg-white print:block print:overflow-visible'
          : 'fixed inset-0 z-[88] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible'
      }
    >
      <style media="print">{`@page { size: A4 portrait; margin: 14mm 15mm; }`}</style>

      <div
        className={
          embedded
            ? 'bg-white w-full flex flex-col print:block'
            : 'bg-white rounded-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet'
        }
      >
        {/* Embedded compact light sub-toolbar (bật/tắt sửa trực tiếp ô highlight vàng) */}
        {embedded && (
          <div className="no-print px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-bold text-slate-900">
                {templateType === 'HDGKTG'
                  ? 'HĐ Giao khoán trọn gói (HĐGKTG — Times New Roman)'
                  : 'HĐ Thầu phụ / Cung cấp (HĐTC — Times New Roman)'}
              </span>
              <span
                data-testid="contract-review-status-badge"
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusBadge.cls}`}
              >
                {statusBadge.text}
              </span>
              {isUnsavedDraft && (
                <span className="text-[11px] text-amber-700 font-medium">
                  · Xem trước trực tiếp từ Tab ① PO (chưa lưu)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {contractLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Lịch sử ({contractLogs.length})</span>
                </button>
              )}
              {canManage && !editMode && (
                <button
                  type="button"
                  data-testid="contract-edit-btn"
                  onClick={() => setEditMode(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-100 hover:bg-amber-200 text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Bật sửa trực tiếp ô vàng</span>
                </button>
              )}
              {canManage && editMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setEditMode(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Tắt sửa
                  </button>
                  <button
                    type="button"
                    data-testid="contract-save-btn"
                    disabled={saving || isUnsavedDraft}
                    title={
                      isUnsavedDraft
                        ? 'Bấm "Hoàn tất & Gửi Kế toán" hoặc lưu PO trước để lưu nội dung hợp đồng'
                        : 'Lưu chỉnh sửa hợp đồng'
                    }
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Lưu sửa HĐ</span>
                  </button>
                </>
              )}
              {canAccountantApprove && !isApprovedForPrint && onAccountantReturn && !isUnsavedDraft && (
                <button
                  type="button"
                  data-testid="contract-accountant-return-toggle-btn"
                  disabled={saving}
                  onClick={() => setShowReturnBox((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Trả lại</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2-Tier Responsive Header — Pinned Top-Right Đóng (X) */}
        {!embedded && (
        <div className="no-print bg-slate-900 text-white shrink-0 border-b border-slate-800">
          {/* Tier 1: Title + Status Badge + Pinned Close (X) */}
          <div className="px-3 sm:px-5 pt-3 pb-2 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-xs sm:text-sm font-bold truncate">
                  {templateType === 'HDGKTG'
                    ? 'HĐ Giao khoán trọn gói (HĐGKTG)'
                    : 'HĐ Thầu phụ / Cung cấp (HĐTC)'}{' '}
                  — {contractNumber || po.poNumber}
                </span>
                <span
                  data-testid="contract-review-status-badge"
                  className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-semibold shrink-0 ${statusBadge.cls}`}
                >
                  {statusBadge.text}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                PDF chuẩn:{' '}
                <span className="font-mono-tabular text-amber-200">
                  {pdfFilenamePreview}.pdf
                </span>
              </p>
            </div>
            <button
              type="button"
              data-testid="linked-contract-close-btn"
              onClick={onClose}
              aria-label="Đóng hộp thoại xem trước Hợp đồng"
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-slate-800 border border-slate-700 text-slate-100 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Đóng</span>
            </button>
          </div>

          {/* Tier 2: 3-in-1 Document Switcher + Action Buttons */}
          <div className="px-3 sm:px-5 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Chuyển đổi bộ chứng từ 3 trong 1">
              {onOpenPo && (
                <button
                  type="button"
                  role="tab"
                  aria-selected="false"
                  onClick={onOpenPo}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  ① Đơn đặt hàng (PO)
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected="true"
                className="px-2 sm:px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-bold"
              >
                ② {templateType === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC'}
              </button>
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
              {contractLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-semibold cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Lịch sử ({contractLogs.length})</span>
                </button>
              )}

              {canManage && !editMode && (
                <button
                  type="button"
                  data-testid="contract-edit-btn"
                  onClick={() => setEditMode(true)}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-700 text-slate-100 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa</span>
                </button>
              )}

              {canManage && editMode && (
                <button
                  type="button"
                  data-testid="contract-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Lưu thay đổi</span>
                </button>
              )}

              {/* Luồng 1 nút: Hoàn tất & Gửi Kế toán -> mở khóa Xuất PDF sạch ngay lập tức */}
              {canManage &&
                reviewStatus !== 'PENDING_ACCOUNTANT' &&
                reviewStatus !== 'APPROVED_FOR_PRINT' && (
                  <button
                    type="button"
                    data-testid="contract-submit-accountant-btn"
                    disabled={saving}
                    onClick={() => void handleSubmitToAccountant()}
                    className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Hoàn tất &amp; Gửi Kế toán</span>
                  </button>
                )}

              {canAccountantApprove && !isApprovedForPrint && onAccountantReturn && (
                <button
                  type="button"
                  data-testid="contract-accountant-return-toggle-btn"
                  disabled={saving}
                  onClick={() => setShowReturnBox((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Trả lại</span>
                </button>
              )}

              <button
                type="button"
                data-testid="linked-contract-print-btn"
                disabled={!canExportPdf}
                title={
                  canExportPdf
                    ? `Xuất PDF sạch: ${pdfFilenamePreview}.pdf`
                    : 'Bấm "Hoàn tất & Gửi Kế toán" để mở khóa Xuất PDF sạch'
                }
                onClick={handleExportCleanPdf}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                  canExportPdf
                    ? 'bg-sky-600 hover:bg-sky-700 text-white cursor-pointer'
                    : 'bg-slate-700 text-slate-300 cursor-not-allowed opacity-80'
                }`}
              >
                {canExportPdf ? (
                  <Printer className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span>{canExportPdf ? 'Xuất PDF' : 'Hoàn tất để in'}</span>
              </button>
            </div>
          </div>
        </div>
        )}

        {/* Status / Return Reason Banners */}
        {statusMessage && (
          <div
            className={`no-print px-5 py-2.5 text-xs font-semibold border-b ${
              statusMessage.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {reviewStatus === 'RETURNED_TO_PURCHASING' && po.contractReturnedReason && (
          <div className="no-print px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">
                Kế toán ({po.contractReturnedByName || 'Kế toán'}) yêu cầu chỉnh sửa:
              </span>{' '}
              {po.contractReturnedReason}
            </div>
          </div>
        )}

        {showReturnBox && canAccountantApprove && onAccountantReturn && (
          <div className="no-print px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              data-testid="contract-return-reason-input"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Nhập nội dung cần Purchasing chỉnh sửa lại..."
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-slate-900"
            />
            <button
              type="button"
              data-testid="contract-return-confirm-btn"
              disabled={saving}
              onClick={() => void handleAccountantReturn()}
              className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
            >
              Xác nhận trả lại
            </button>
            <button
              type="button"
              onClick={() => setShowReturnBox(false)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
            >
              Hủy
            </button>
          </div>
        )}

        {/* Optional Audit History Drawer */}
        {showHistory && contractLogs.length > 0 && (
          <div className="no-print px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs space-y-1.5 max-h-40 overflow-y-auto shrink-0">
            <p className="font-bold text-amber-950">Nhật ký chỉnh sửa &amp; kiểm duyệt Hợp đồng</p>
            {contractLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded px-2.5 py-1"
              >
                <span>
                  <strong>{log.fieldLabel}:</strong>{' '}
                  <span className="line-through text-rose-600">{log.oldValue}</span> →{' '}
                  <span className="font-bold text-emerald-700">{log.newValue}</span>
                </span>
                <span className="text-[11px] text-slate-500 font-mono-tabular">
                  {log.editedBy} · {new Date(log.editedAt).toLocaleString('vi-VN')}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Printable Document Area (Times New Roman 12pt / line-height 1.45, clean white on print) */}
        <div className="flex-1 overflow-y-auto overflow-x-auto bg-slate-100/70 p-2 sm:p-5 print:p-0 print:bg-white print:overflow-visible">
          <div className="min-w-[660px] print:min-w-0 mx-auto p-5 sm:p-9 bg-white shadow-sm border border-slate-200 print:shadow-none print:border-0 print:p-0">
            {templateType === 'HDTC' ? (
              <HdtcContractTemplate
                project={project}
                po={po}
                contractNumber={contractNumber}
                data={hdtcData}
                editMode={editMode}
                onChangeContractNumber={setContractNumber}
                onChangeData={setHdtcData}
              />
            ) : (
              <HdgktgContractTemplate
                project={project}
                po={po}
                contractNumber={contractNumber}
                data={hdgktgData}
                editMode={editMode}
                onChangeContractNumber={setContractNumber}
                onChangeData={setHdgktgData}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return modalContent;
  return createPortal(modalContent, document.body);
};
