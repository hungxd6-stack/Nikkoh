import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X, Ban } from 'lucide-react';
import { formatVND } from '../utils/formatters';

interface PoCancelModalProps {
  title: string;
  subtitle?: string;
  amount?: number;
  kindLabel: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

const QUICK_CANCEL_REASONS = [
  'Thay đổi nhà cung cấp / tổ thợ khác',
  'Đề xuất trùng lặp — đã lập hồ sơ khác',
  'Hạng mục không còn nhu cầu thi công',
  'Sai thông tin cơ bản — lập lại đề xuất mới',
];

export const PoCancelModal: React.FC<PoCancelModalProps> = ({
  title,
  subtitle,
  amount,
  kindLabel,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await onConfirm(trimmed);
      if (!res.ok) {
        setError(res.error || 'Không thể hủy bỏ hồ sơ này.');
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Hủy bỏ ${kindLabel}`}
      data-testid="po-cancel-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[110] bg-slate-900/65 flex items-center justify-center p-4"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs"
      >
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Ban className="w-4 h-4 text-rose-400 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Xác nhận Hủy bỏ {kindLabel}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại hủy bỏ"
            className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 space-y-1">
            <div className="font-bold text-slate-900 text-sm">{title}</div>
            {subtitle && <div className="text-[11px] text-slate-600">{subtitle}</div>}
            {typeof amount === 'number' && amount > 0 && (
              <div className="text-xs font-mono-tabular font-bold text-rose-800">
                Giá trị dự kiến: {formatVND(amount)}
              </div>
            )}
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p>
              Hồ sơ sẽ chuyển sang trạng thái <strong>ĐÃ HỦY BỎ</strong> (lưu vết minh bạch người hủy, thời gian, lý do), tự động xóa cảnh báo chờ duyệt, trừ khỏi ngân sách dự kiến và gửi thông báo tới PM, Purchasing và Giám đốc.
            </p>
          </div>

          <div className="space-y-2">
            <label className="block font-bold text-slate-800">
              Lý do hủy bỏ <span className="text-rose-600">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CANCEL_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setReason(preset);
                    setError(null);
                  }}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    reason === preset
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              data-testid="po-cancel-reason-input"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Nhập lý do hủy bỏ đề xuất / PO (bắt buộc)..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
            />
          </div>

          {error && (
            <div
              data-testid="po-cancel-error"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
            >
              Quay lại
            </button>
            <button
              type="submit"
              data-testid="po-cancel-confirm-btn"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-55"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{submitting ? 'Đang hủy bỏ...' : 'Xác nhận Hủy bỏ'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
