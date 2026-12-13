import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { formatVND } from '../utils/formatters';

export interface CancelReasonModalTarget {
  kind: 'PO' | 'FIELD_PROPOSAL';
  id: string;
  title: string;
  partnerName: string;
  workScope?: string;
  amount?: number;
}

interface CancelReasonModalProps {
  target: CancelReasonModalTarget;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const CancelReasonModal: React.FC<CancelReasonModalProps> = ({
  target,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await onConfirm(trimmed);
      if (!res.ok) {
        setError(res.error || 'Không thể hủy bỏ hồ sơ này.');
        setSubmitting(false);
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi không xác định khi hủy bỏ.');
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Xác nhận Hủy bỏ Đề xuất / PO"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="rounded-lg bg-rose-100 p-2 text-rose-700 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-rose-950 truncate">
                ✕ Hủy bỏ {target.kind === 'PO' ? 'Đơn đặt hàng / PO' : 'Đề xuất ngoài'}
              </h3>
              <p className="text-[11px] text-rose-700 truncate">
                Lưu vết minh bạch trên hệ thống — không xóa mất dữ liệu đối soát
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-100 hover:text-slate-800 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 truncate">{target.partnerName}</span>
              {typeof target.amount === 'number' && target.amount > 0 && (
                <span className="font-bold text-slate-900 shrink-0">{formatVND(target.amount)}</span>
              )}
            </div>
            <div className="text-[11px] text-slate-600">{target.title}</div>
            {target.workScope && (
              <div className="text-[11px] text-slate-500 line-clamp-2">{target.workScope}</div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="cancel-reason-textarea"
              className="block text-xs font-bold text-slate-800"
            >
              Lý do hủy bỏ <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="cancel-reason-textarea"
              rows={3}
              autoFocus
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ví dụ: Thay đổi nhà cung cấp, hủy hạng mục theo yêu cầu CĐT, nhập nhầm khối lượng..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
            />
            <p className="text-[11px] text-slate-500">
              Bắt buộc nhập ít nhất 3 ký tự. Hệ thống sẽ tắt cảnh báo PO, trừ khỏi tổng dự toán chờ chi và thông báo cho PM, Purchasing & Giám đốc.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              Đóng lại
            </button>
            <button
              type="submit"
              disabled={submitting || reason.trim().length < 3}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>✕</span>
              <span>{submitting ? 'Đang xử lý...' : 'Xác nhận Hủy bỏ'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
