import React, { useState } from 'react';
import { AlertTriangle, Search, Send, X } from 'lucide-react';
import { PurchaseOrder } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import { computePoFinancials, formatPoDisplayNumber } from '../utils/purchaseOrders';
import {
  DEFAULT_DUPLICATE_AUDIT_SUGGESTION,
  QUICK_AUDIT_SUGGESTIONS,
} from '../utils/poDuplicateAudit';

interface PoAuditRequestModalProps {
  po: PurchaseOrder;
  siblingPos?: PurchaseOrder[];
  onClose: () => void;
  onSubmit: (
    poId: string,
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const PoAuditRequestModal: React.FC<PoAuditRequestModalProps> = ({
  po,
  siblingPos = [],
  onClose,
  onSubmit,
}) => {
  const [note, setNote] = useState(
    po.auditNote?.trim() ||
      (siblingPos.length > 0 ? DEFAULT_DUPLICATE_AUDIT_SUGGESTION : '')
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fin = computePoFinancials(po);
  const effectiveAmt =
    fin.hasFinalSettlement && (fin.finalSettlementAmount ?? 0) > 0
      ? fin.finalSettlementAmount!
      : fin.totalAmount;
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      setError('Vui lòng nhập nội dung cần Purchasing kiểm tra (tối thiểu 3 ký tự).');
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await onSubmit(po.id, trimmed);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || 'Không thể gửi yêu cầu kiểm tra tới Purchasing.');
      return;
    }
    onClose();
  };

  return (
    <div
      data-testid="po-audit-request-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[1px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-orange-50 border-b border-orange-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
              <Search className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900 truncate">
                Yêu cầu Purchasing kiểm tra bất thường
              </h3>
              <p className="text-[11px] text-orange-900 truncate">
                {poDisplay} · {po.partnerName} ({formatVND(effectiveAmt)})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại kiểm tra PO"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-orange-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          {siblingPos.length > 0 && (
            <div className="rounded-xl border border-orange-300 bg-orange-50/75 p-3 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-orange-950">
                <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <span>
                  Phát hiện {siblingPos.length + 1} PO đang hoạt động cùng nhà thầu này:
                </span>
              </div>
              <ul className="space-y-1 pl-5 list-disc text-[11px] text-orange-900">
                <li className="font-semibold">
                  {poDisplay} — {formatVND(effectiveAmt)} (Đang chọn kiểm tra)
                </li>
                {siblingPos.map((sib) => {
                  const sibFin = computePoFinancials(sib);
                  const sibAmt =
                    sibFin.hasFinalSettlement && (sibFin.finalSettlementAmount ?? 0) > 0
                      ? sibFin.finalSettlementAmount!
                      : sibFin.totalAmount;
                  return (
                    <li key={sib.id}>
                      {formatPoDisplayNumber(sib.poNumber, sib.revision)} —{' '}
                      {formatVND(sibAmt)} · {sib.workScope || 'Không ghi nội dung'}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Gợi ý nhanh
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_AUDIT_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setNote(suggestion);
                    setError(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer text-left ${
                    note.trim() === suggestion
                      ? 'border-orange-500 bg-orange-100 text-orange-950'
                      : 'border-slate-200 bg-slate-50 hover:bg-orange-50 hover:border-orange-300 text-slate-700'
                  }`}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="po-audit-note-textarea"
              className="block text-xs font-bold text-slate-800"
            >
              Nội dung yêu cầu Purchasing kiểm tra <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="po-audit-note-textarea"
              data-testid="po-audit-note-input"
              rows={3}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ví dụ: Kiểm tra nghi ngờ trùng lặp PO cùng nhà thầu..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-200"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              data-testid="po-audit-submit-btn"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Đang gửi...' : 'Gửi Purchasing kiểm tra'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
