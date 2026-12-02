import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  History,
  Pencil,
  Printer,
  Save,
  X,
} from 'lucide-react';
import {
  HdgktgContractData,
  HdtcContractData,
  Project,
  PurchaseOrder,
} from '../types/nikkoh';
import {
  createDefaultHdgktgData,
  createDefaultHdtcData,
  getContractTemplateType,
} from '../utils/purchaseOrders';
import { HdtcContractTemplate } from './contracts/HdtcContractTemplate';
import { HdgktgContractTemplate } from './contracts/HdgktgContractTemplate';

interface LinkedContractModalProps {
  project: Project;
  po: PurchaseOrder;
  canManage: boolean;
  onClose: () => void;
  onSaveContract: (updates: {
    contractNumber?: string;
    hdtcData?: HdtcContractData;
    hdgktgData?: HdgktgContractData;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteContract: () => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const LinkedContractModal: React.FC<LinkedContractModalProps> = ({
  project,
  po,
  canManage,
  onClose,
  onSaveContract,
  onCompleteContract,
}) => {
  const templateType = getContractTemplateType(po.partnerType);

  const [editMode, setEditMode] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);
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
    const res = await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
    });
    setSaving(false);
    if (!res || res.ok !== false) {
      setEditMode(false);
    }
  };

  const handleComplete = async () => {
    setSaving(true);
    await onSaveContract({
      contractNumber,
      hdtcData: templateType === 'HDTC' ? hdtcData : undefined,
      hdgktgData: templateType === 'HDGKTG' ? hdgktgData : undefined,
    });
    await onCompleteContract();
    setSaving(false);
    setEditMode(false);
  };

  const modalContent = (
    <div
      data-testid="linked-contract-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Hợp đồng ${templateType} liên kết PO`}
      className="fixed inset-0 z-[88] bg-slate-900/65 flex items-center justify-center p-3 sm:p-5 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible"
    >
      <style media="print">{`@page { size: A4 portrait; margin: 14mm 15mm; }`}</style>

      <div className="bg-white rounded-xl w-full max-w-[880px] max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet">
        {/* Top Action Bar */}
        <div className="no-print px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold">
                {templateType === 'HDGKTG'
                  ? 'Hợp đồng Giao khoán trọn gói (HĐGKTG)'
                  : 'Hợp đồng Thầu phụ / Cung cấp (HĐTC)'}{' '}
                — {contractNumber || po.poNumber}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  po.contractPostCompletionEditedFields.length > 0
                    ? 'bg-amber-500 text-slate-950'
                    : po.contractStatus === 'COMPLETED'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-700 text-amber-200'
                }`}
              >
                {po.contractPostCompletionEditedFields.length > 0
                  ? `Có sửa sau Hoàn thành (${po.contractPostCompletionEditedFields.length})`
                  : po.contractStatus === 'COMPLETED'
                  ? 'Đã hoàn thành'
                  : 'Bản nháp (Tô vàng trường tự điền)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Khổ A4 Đứng (Portrait) · Đối tác: {po.partnerName} · Bấm Hoàn thành để khóa bản chính thức &amp; tắt tô vàng nháp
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
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu thay đổi</span>
              </button>
            )}

            {canManage &&
              (po.contractStatus === 'DRAFT' ||
                po.contractPostCompletionEditedFields.length > 0 ||
                editMode) && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleComplete()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Hoàn thành</span>
                </button>
              )}

            <button
              type="button"
              data-testid="linked-contract-print-btn"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Xuất sang file PDF</span>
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

        {/* Optional Audit History Drawer */}
        {showHistory && contractLogs.length > 0 && (
          <div className="no-print px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs space-y-1.5 max-h-40 overflow-y-auto shrink-0">
            <p className="font-bold text-amber-950">
              Nhật ký chỉnh sửa Hợp đồng sau Hoàn thành
            </p>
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

        {/* Printable Document Area */}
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
