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
}) => {
  const templateType = getContractTemplateType(po.partnerType);
  const reviewStatus = getEffectiveContractReviewStatus(po);
  const isApprovedForPrint = Boolean(po.contractApprovedForPrint);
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
    document.body.classList.add('nikkoh-print-modal-open');
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
    };
  }, []);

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
        text: 'Đã gửi Hợp đồng sang Kế toán kiểm tra (giữ nguyên vùng tô vàng #FEF08A để đối chiếu).',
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
    if (!isApprovedForPrint) return;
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
          text: `Kế toán đã duyệt in PDF${po.contractApprovedByName ? ` (${po.contractApprovedByName})` : ''}`,
        }
      : reviewStatus === 'PENDING_ACCOUNTANT'
      ? {
          cls: 'bg-sky-600 text-white',
          text: 'Chờ Kế toán kiểm tra & xác nhận in PDF',
        }
      : reviewStatus === 'RETURNED_TO_PURCHASING'
      ? {
          cls: 'bg-rose-600 text-white',
          text: 'Kế toán trả lại chỉnh sửa',
        }
      : {
          cls: 'bg-amber-400 text-slate-950',
          text: 'Đang rà soát (Tô vàng #FEF08A)',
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
      role="dialog"
      aria-modal="true"
      aria-label={`Hợp đồng ${templateType} liên kết PO`}
      className="fixed inset-0 z-[88] bg-slate-900/65 flex items-center justify-center p-3 sm:p-5 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible"
    >
      <style media="print">{`@page { size: A4 portrait; margin: 14mm 15mm; }`}</style>

      <div className="bg-white rounded-xl w-full max-w-[920px] max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet">
        {/* Top Action Bar */}
        <div className="no-print px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">
                {templateType === 'HDGKTG'
                  ? 'HĐ Giao khoán trọn gói (HĐGKTG)'
                  : 'HĐ Thầu phụ / Cung cấp (HĐTC)'}{' '}
                — {contractNumber || po.poNumber}
              </span>
              <span
                data-testid="contract-review-status-badge"
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusBadge.cls}`}
              >
                {statusBadge.text}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5 truncate">
              File PDF chuẩn: <span className="font-mono-tabular text-amber-200">{pdfFilenamePreview}.pdf</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {contractLogs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-semibold cursor-pointer"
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
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-100 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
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
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu thay đổi</span>
              </button>
            )}

            {/* Bước 1 (Purchasing / Quản lý): Gửi Kế toán kiểm tra & xác nhận */}
            {canManage &&
              reviewStatus !== 'PENDING_ACCOUNTANT' &&
              reviewStatus !== 'APPROVED_FOR_PRINT' && (
                <button
                  type="button"
                  data-testid="contract-submit-accountant-btn"
                  disabled={saving}
                  onClick={() => void handleSubmitToAccountant()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Gửi Kế toán kiểm tra &amp; xác nhận</span>
                </button>
              )}

            {/* Bước 2 (Kế toán / Giám đốc): Xác nhận duyệt cho phép in PDF hoặc Trả lại */}
            {canAccountantApprove && !isApprovedForPrint && onAccountantApprovePrint && (
              <>
                <button
                  type="button"
                  data-testid="contract-accountant-approve-print-btn"
                  disabled={saving}
                  onClick={() => void handleAccountantApprove()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Kế toán xác nhận duyệt (Cho phép in PDF)</span>
                </button>
                {onAccountantReturn && (
                  <button
                    type="button"
                    data-testid="contract-accountant-return-toggle-btn"
                    disabled={saving}
                    onClick={() => setShowReturnBox((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Trả lại Purchasing</span>
                  </button>
                )}
              </>
            )}

            {/* Bước 3: Xuất file PDF sạch (chỉ mở khóa sau khi Kế toán xác nhận duyệt) */}
            <button
              type="button"
              data-testid="linked-contract-print-btn"
              disabled={!isApprovedForPrint}
              title={
                isApprovedForPrint
                  ? `Xuất PDF sạch: ${pdfFilenamePreview}.pdf`
                  : 'Cần Kế toán xác nhận duyệt mới được mở khóa Xuất file PDF'
              }
              onClick={handleExportCleanPdf}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                isApprovedForPrint
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer'
                  : 'bg-slate-700 text-slate-300 cursor-not-allowed opacity-80'
              }`}
            >
              {isApprovedForPrint ? (
                <Printer className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span>
                {isApprovedForPrint ? 'Xuất file PDF' : 'Chờ KT duyệt in PDF'}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng</span>
            </button>
          </div>
        </div>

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
        <div className="p-6 sm:p-9 overflow-y-auto bg-white print:p-0 print:overflow-visible">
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
  );

  return createPortal(modalContent, document.body);
};
