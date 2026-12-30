import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  FileDiff,
  FileText,
  History,
  Lock,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  Send,
  X,
} from 'lucide-react';
import { computeWordDiff } from '../utils/contractTrackChanges';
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
import { prepareAutoCompactPrint } from '../utils/vietnameseNfc';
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
    contractCustomText?: string;
    contractBaselineText?: string;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteContract: () =>
    | Promise<{ ok: boolean; error?: string }>
    | { ok: boolean; error?: string };
  onSkipContract?: () =>
    | Promise<{ ok: boolean; error?: string }>
    | { ok: boolean; error?: string };
  onAdvanceToDntt?: () => void;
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
  defaultEditMode?: boolean;
  overrideTemplateType?: 'HDTC' | 'HDGKTG';
}

export const LinkedContractModal: React.FC<LinkedContractModalProps> = ({
  project,
  po,
  currentUser,
  canManage,
  onClose,
  onSaveContract,
  onCompleteContract,
  onSkipContract,
  onAdvanceToDntt,
  onAccountantApprovePrint,
  onAccountantReturn,
  onOpenPo,
  onOpenDntt,
  embedded = false,
  isUnsavedDraft = false,
  defaultEditMode = false,
  overrideTemplateType,
}) => {
  const templateType = overrideTemplateType ?? getContractTemplateType(po.partnerType);
  const reviewStatus = getEffectiveContractReviewStatus(po);
  const isApprovedForPrint = Boolean(po.contractApprovedForPrint);
  const canExportPdf =
    embedded ||
    isApprovedForPrint ||
    po.contractStatus === 'COMPLETED' ||
    reviewStatus === 'PENDING_ACCOUNTANT' ||
    reviewStatus === 'APPROVED_FOR_PRINT' ||
    Boolean(defaultEditMode);
  const canAccountantApprove = Boolean(
    currentUser && canAccountantApproveContractPrint(currentUser, project)
  );

  const [editMode, setEditMode] = useState<boolean>(Boolean(defaultEditMode && canManage));
  useEffect(() => {
    if (defaultEditMode && canManage) {
      setEditMode(true);
    }
  }, [defaultEditMode, canManage, po.id, overrideTemplateType]);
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
  // Full-text editor & Track Changes (word-level green underline / red strikethrough)
  const templateContainerRef = useRef<HTMLDivElement | null>(null);
  const [fullTextMode, setFullTextMode] = useState<'TEMPLATE' | 'EDIT' | 'DIFF'>(() =>
    po.contractCustomText ? 'TEMPLATE' : 'TEMPLATE'
  );
  const [customText, setCustomText] = useState<string>(po.contractCustomText ?? '');
  const [baselineText, setBaselineText] = useState<string>(po.contractBaselineText ?? '');

  useEffect(() => {
    setContractNumber(po.contractNumber);
    setHdtcData(createDefaultHdtcData(po));
    setHdgktgData(createDefaultHdgktgData(po, project.location));
    setCustomText(po.contractCustomText ?? '');
    setBaselineText(po.contractBaselineText ?? '');
  }, [po, project.location]);

  const trackChanges = useMemo(
    () => computeWordDiff(baselineText, customText),
    [baselineText, customText]
  );

  const handleEnterFullTextEdit = () => {
    if (!customText && templateContainerRef.current) {
      const captured = templateContainerRef.current.innerText
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      setBaselineText(captured);
      setCustomText(captured);
    } else if (!baselineText && customText) {
      setBaselineText(customText);
    }
    setFullTextMode('EDIT');
  };

  const handleSaveFullText = async () => {
    setSaving(true);
    setStatusMessage(null);
    const res = await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
      contractCustomText: customText,
      contractBaselineText: baselineText || customText,
    });
    setSaving(false);
    if (!res || res.ok !== false) {
      setFullTextMode(trackChanges.hasChanges ? 'DIFF' : 'TEMPLATE');
      setStatusMessage({
        type: 'ok',
        text: 'Đã lưu toàn văn Hợp đồng & ghi nhận Track Changes. Khi xuất PDF sẽ tự động in bản sạch không highlight.',
      });
    } else {
      setStatusMessage({ type: 'err', text: res.error || 'Không thể lưu toàn văn hợp đồng.' });
    }
  };

  const handleResetToTemplate = async () => {
    setSaving(true);
    setStatusMessage(null);
    const res = await onSaveContract({
      contractCustomText: '',
      contractBaselineText: '',
    });
    setSaving(false);
    if (!res || res.ok !== false) {
      setCustomText('');
      setBaselineText('');
      setFullTextMode('TEMPLATE');
      setStatusMessage({ type: 'ok', text: 'Đã khôi phục về mẫu Hợp đồng chuẩn Nikkoh.' });
    }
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

  const contractLogs = (po.editHistory ?? []).filter(
    (log) => log.target === 'CONTRACT'
  );

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    const hasCustomDoc = fullTextMode === 'EDIT' || Boolean(customText);
    const res = await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
      ...(hasCustomDoc
        ? {
            contractCustomText: customText,
            contractBaselineText: baselineText || customText,
          }
        : {}),
    });
    setSaving(false);
    if (!res || res.ok !== false) {
      setEditMode(false);
      if (fullTextMode === 'EDIT') {
        setFullTextMode('TEMPLATE');
      }
      setStatusMessage({ type: 'ok', text: 'Đã lưu toàn bộ thay đổi hợp đồng.' });
    } else {
      setStatusMessage({ type: 'err', text: res.error || 'Không thể lưu hợp đồng.' });
    }
  };

  const handleSubmitToAccountant = async () => {
    setSaving(true);
    setStatusMessage(null);
    const hasCustomDoc = fullTextMode === 'EDIT' || Boolean(customText);
    await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
      ...(hasCustomDoc
        ? {
            contractCustomText: customText,
            contractBaselineText: baselineText || customText,
          }
        : {}),
    });
    const res = await onCompleteContract();
    setSaving(false);
    setEditMode(false);
    if (fullTextMode === 'EDIT') {
      setFullTextMode('TEMPLATE');
    }
    if (res && res.ok === false) {
      setStatusMessage({
        type: 'err',
        text: res.error || 'Không thể gửi hợp đồng sang Kế toán.',
      });
    } else {
      setStatusMessage({
        type: 'ok',
        text: 'Đã hoàn tất & gửi Hợp đồng sang Kế toán — Tự động chuyển sang Thẻ ③ Phiếu ĐNTT.',
      });
      if (onAdvanceToDntt) {
        window.setTimeout(() => onAdvanceToDntt(), 250);
      }
    }
  };

  const handleSkipContract = async () => {
    if (!onSkipContract) return;
    setSaving(true);
    setStatusMessage(null);
    const res = await onSkipContract();
    setSaving(false);
    if (res && res.ok === false) {
      setStatusMessage({
        type: 'err',
        text: res.error || 'Không thể bỏ qua Hợp đồng.',
      });
    } else {
      setStatusMessage({
        type: 'ok',
        text: 'Đã xác nhận bỏ qua Hợp đồng — Đang chuyển thẳng sang Thẻ ③ Phiếu ĐNTT.',
      });
      if (onAdvanceToDntt) {
        window.setTimeout(() => onAdvanceToDntt(), 180);
      }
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

  const handleExportWordDoc = () => {
    const sheetEl = document.querySelector(
      '[data-testid="linked-contract-modal"] .print-only-sheet'
    ) as HTMLElement | null;
    const filenameBase = buildContractPdfFilename({
      ...po,
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : po.hdtcData,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : po.hdgktgData,
    });
    const clone = sheetEl ? (sheetEl.cloneNode(true) as HTMLElement) : null;
    if (clone) {
      clone.querySelectorAll('.no-print').forEach((el) => el.remove());
      clone.querySelectorAll('input, textarea, select').forEach((el) => {
        const span = document.createElement('span');
        if (el instanceof HTMLSelectElement) {
          span.textContent = el.options[el.selectedIndex]?.text || el.value;
        } else {
          span.textContent = (el as HTMLInputElement | HTMLTextAreaElement).value;
        }
        el.parentNode?.replaceChild(span, el);
      });
    }
    const bodyHtml = clone
      ? clone.innerHTML
      : `<pre style="font-family:'Times New Roman',serif;white-space:pre-wrap;font-size:12pt;">${
          customText || ''
        }</pre>`;
    const docHtml = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${filenameBase}</title><style>@page{size:A4;margin:18mm 18mm 18mm 22mm;}body{font-family:'Times New Roman',Times,serif;font-size:12pt;line-height:1.45;color:#0f172a;}table{width:100%;border-collapse:collapse;}td,th{border:1px solid #334155;padding:4px 6px;}</style></head><body>${bodyHtml}</body></html>`;
    const blob = new Blob(['\ufeff', docHtml], {
      type: 'application/msword;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenameBase}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    const sheetEl = document.querySelector('[data-testid="linked-contract-modal"] .print-only-sheet') as HTMLElement | null;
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
          : 'fixed inset-0 z-[88] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible'
      }
    >
      <style media="print">{`@page { size: A4 portrait; margin: 14mm 15mm; }`}</style>

      <div
        onMouseDown={embedded ? undefined : (e) => e.stopPropagation()}
        className={
          embedded
            ? 'bg-white w-full flex flex-col print:block'
            : 'bg-white rounded-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet'
        }
      >
        {/* Embedded Streamlined 5-Button Action Toolbar */}
        {embedded && (
          <div
            data-testid="contract-embedded-5btn-toolbar"
            className="no-print px-3 sm:px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 nikkoh-phone-hide-po-edit"
          >
            <span className="text-xs font-extrabold text-slate-800">
              {templateType === 'HDGKTG'
                ? 'Hợp đồng Giao khoán (HĐGKTG)'
                : 'Hợp đồng Thầu phụ (HĐTC)'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="contract-complete-and-send-btn"
                disabled={saving || isUnsavedDraft || !canManage}
                onClick={() => {
                  if (
                    !po.skipContract &&
                    (reviewStatus === 'DRAFT' || reviewStatus === 'RETURNED_TO_PURCHASING')
                  ) {
                    void handleSubmitToAccountant();
                  } else {
                    void handleSave();
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <span>📝 Lập Hợp đồng</span>
              </button>

              <button
                type="button"
                data-testid="contract-edit-toggle-btn"
                disabled={!canManage}
                onClick={() => {
                  if (fullTextMode === 'EDIT') {
                    setFullTextMode('TEMPLATE');
                    setEditMode(false);
                  } else {
                    handleEnterFullTextEdit();
                    setEditMode(true);
                  }
                }}
                className={`inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap ${
                  fullTextMode === 'EDIT' || editMode
                    ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-xs'
                    : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                }`}
              >
                <span>{fullTextMode === 'EDIT' ? '✅ Xong sửa chữ' : '✏️ Chỉnh sửa'}</span>
              </button>

              <button
                type="button"
                data-testid="contract-save-btn"
                disabled={saving || isUnsavedDraft || !canManage}
                onClick={() => void handleSave()}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <span>{saving ? '⏳ Đang lưu...' : '💾 Lưu'}</span>
              </button>

              <button
                type="button"
                data-testid="contract-print-pdf-btn"
                onClick={handleExportCleanPdf}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-xs cursor-pointer transition-colors whitespace-nowrap"
              >
                <span>🖨️ In PDF</span>
              </button>

              <button
                type="button"
                data-testid="contract-skip-to-dntt-btn"
                disabled={saving}
                onClick={() => {
                  if (onSkipContract && !po.skipContract) {
                    void handleSkipContract();
                  } else if (onAdvanceToDntt) {
                    onAdvanceToDntt();
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <span>⏭️ Bỏ qua</span>
              </button>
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
                data-testid="linked-contract-export-word-btn"
                onClick={handleExportWordDoc}
                title="Xuất file Word (.doc) chuẩn khổ A4 để chỉnh sửa hoặc in ấn"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Xuất Word</span>
              </button>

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

        {/* Full-Text & Track Changes Bar (.no-print — ẩn khi embedded để giữ thanh công cụ 5 nút gọn gàng) */}
        {!embedded && (
        <div className="no-print px-4 sm:px-5 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {canManage && (
              <button
                type="button"
                data-testid="contract-fulltext-edit-btn"
                onClick={() => {
                  if (fullTextMode === 'EDIT') {
                    setFullTextMode('TEMPLATE');
                  } else {
                    handleEnterFullTextEdit();
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                  fullTextMode === 'EDIT'
                    ? 'border-amber-600 bg-amber-500 text-slate-950'
                    : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                {fullTextMode === 'EDIT' ? 'Đóng trình sửa' : 'Sửa toàn văn HĐ'}
              </button>
            )}
            {(customText || po.contractCustomText) && (
              <button
                type="button"
                data-testid="contract-track-changes-btn"
                onClick={() => setFullTextMode(fullTextMode === 'DIFF' ? 'TEMPLATE' : 'DIFF')}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                  fullTextMode === 'DIFF'
                    ? 'border-indigo-700 bg-indigo-600 text-white'
                    : 'border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100'
                }`}
              >
                <FileDiff className="w-3.5 h-3.5" />
                Track Changes
                {trackChanges.hasChanges && (
                  <span className="ml-0.5 rounded bg-white/90 px-1 text-[10px] font-mono-tabular text-slate-900">
                    +{trackChanges.insertCount} / -{trackChanges.deleteCount}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {fullTextMode === 'EDIT' && canManage && (
              <button
                type="button"
                data-testid="contract-fulltext-save-btn"
                disabled={saving}
                onClick={() => void handleSaveFullText()}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Đang lưu...' : 'Lưu toàn văn'}
              </button>
            )}
            {(customText || po.contractCustomText) && canManage && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleResetToTemplate()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Khôi phục mẫu chuẩn
              </button>
            )}
          </div>
        </div>
        )}

        {/* Printable Document Area (Times New Roman 12pt / line-height 1.45, clean white on print) */}
        <div className="flex-1 overflow-y-auto overflow-x-auto bg-slate-100/70 p-2 sm:p-5 print:p-0 print:bg-white print:overflow-visible">
          {fullTextMode === 'EDIT' ? (
            <div className="no-print min-w-[660px] mx-auto bg-white shadow-sm border-2 border-amber-400 rounded-lg p-4 sm:p-8 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200 text-xs">
                <span className="font-bold text-amber-900">
                  ✏️ Đang chỉnh sửa tự do toàn bộ nội dung Hợp đồng (giống Word) — bấm 💾 Lưu để lưu thay đổi
                </span>
                <div className="flex items-center gap-2">
                  {trackChanges.hasChanges && (
                    <span className="text-[11px] text-slate-600 font-mono-tabular font-semibold">
                      +{trackChanges.insertCount} thêm · -{trackChanges.deleteCount} xóa
                    </span>
                  )}
                  {(customText || po.contractCustomText) && canManage && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleResetToTemplate()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Mẫu chuẩn
                    </button>
                  )}
                </div>
              </div>
              <textarea
                data-testid="contract-fulltext-textarea"
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                rows={32}
                className="w-full min-h-[740px] rounded border border-slate-200 p-4 text-[13.5px] leading-[1.65] text-slate-950 focus:border-amber-500 focus:bg-amber-50/15 focus:outline-none resize-y"
                style={{ fontFamily: '"Times New Roman", Times, serif' }}
              />
            </div>
          ) : fullTextMode === 'DIFF' ? (
            <div
              data-testid="contract-track-changes-view"
              className="no-print min-w-[660px] mx-auto p-5 sm:p-9 bg-white shadow-sm border border-indigo-200 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-[11px] text-indigo-950">
                <span className="font-bold">
                  Chế độ đối chiếu Track Changes (Cấp quản lý / Kế toán)
                  {po.contractCustomUpdatedBy ? ` · Sửa bởi ${po.contractCustomUpdatedBy}` : ''}
                </span>
                <div className="flex items-center gap-3 font-semibold">
                  <span className="text-emerald-700 underline decoration-2">
                    + Thêm mới ({trackChanges.insertCount})
                  </span>
                  <span className="text-rose-700 line-through decoration-2">
                    - Đã xóa ({trackChanges.deleteCount})
                  </span>
                </div>
              </div>
              <div
                className="whitespace-pre-wrap text-[13px] leading-[1.65] text-slate-950"
                style={{ fontFamily: '"Times New Roman", Times, serif' }}
              >
                {trackChanges.segments.map((seg, idx) =>
                  seg.type === 'insert' ? (
                    <ins
                      key={idx}
                      className="bg-emerald-100 text-emerald-900 underline decoration-emerald-600 decoration-2 px-0.5 rounded-xs"
                    >
                      {seg.text}
                    </ins>
                  ) : seg.type === 'delete' ? (
                    <del
                      key={idx}
                      className="bg-rose-100 text-rose-700 line-through decoration-rose-600 decoration-2 px-0.5 rounded-xs"
                    >
                      {seg.text}
                    </del>
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  )
                )}
              </div>
            </div>
          ) : null}

          {/* Clean Printable Sheet: uses customText if saved, otherwise structured template */}
          {customText && fullTextMode === 'TEMPLATE' ? (
            <div
              data-testid="contract-clean-custom-sheet"
              onDoubleClick={() => {
                if (canManage) {
                  handleEnterFullTextEdit();
                  setEditMode(true);
                }
              }}
              title={canManage ? 'Nhấp đúp hoặc bấm ✏️ Chỉnh sửa để sửa toàn văn hợp đồng' : undefined}
              className="min-w-[660px] print:min-w-0 mx-auto p-5 sm:p-9 bg-white shadow-sm border border-slate-200 print:shadow-none print:border-0 print:p-0 whitespace-pre-wrap text-[13px] leading-[1.6] text-slate-950"
              style={{ fontFamily: '"Times New Roman", Times, serif' }}
            >
              {customText}
            </div>
          ) : customText && fullTextMode !== 'TEMPLATE' ? (
            <div
              className="hidden print:block mx-auto bg-white whitespace-pre-wrap text-[13px] leading-[1.6] text-slate-950"
              style={{ fontFamily: '"Times New Roman", Times, serif' }}
            >
              {customText}
            </div>
          ) : (
            <div
              ref={templateContainerRef}
              className={
                fullTextMode === 'TEMPLATE'
                  ? 'min-w-[660px] print:min-w-0 mx-auto p-5 sm:p-9 bg-white shadow-sm border border-slate-200 print:shadow-none print:border-0 print:p-0'
                  : 'hidden print:block mx-auto bg-white'
              }
            >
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
          )}
        </div>
      </div>
    </div>
  );

  if (embedded) return modalContent;
  return createPortal(modalContent, document.body);
};
