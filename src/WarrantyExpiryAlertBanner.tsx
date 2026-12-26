import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  ConfirmWarrantyRecoveryPayload,
  canConfirmWarrantyRecovery,
  evaluateProjectWarranty,
} from '../utils/warranty';

interface WarrantyExpiryAlertBannerProps {
  project: Project;
  currentUser: UserAccount;
  domId?: string;
  compactProjectHeader?: boolean;
  onOpenWarrantyTab?: (projectId: string) => void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const WarrantyExpiryAlertBanner: React.FC<WarrantyExpiryAlertBannerProps> = ({
  project,
  currentUser,
  domId,
  compactProjectHeader = false,
  onOpenWarrantyTab,
  onConfirmWarrantyRecovery,
}) => {
  const evaluation = evaluateProjectWarranty(project);
  const canConfirm = canConfirmWarrantyRecovery(currentUser) && Boolean(onConfirmWarrantyRecovery);

  const [showConfirmForm, setShowConfirmForm] = useState(false);
  const [recoveredDate, setRecoveredDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [recoveredAmount, setRecoveredAmount] = useState<string>(
    String(evaluation.netRecoverableAmount)
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!evaluation.shouldShowExpiryAlert) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsedAmount = Math.round(Number(recoveredAmount));
    if (!recoveredDate) {
      setError('Vui lòng chọn ngày thu hồi tiền bảo hành.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setError('Số tiền thực thu phải là số hợp lệ (>= 0 VNĐ).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await onConfirmWarrantyRecovery?.(project.id, {
        recoveredDate,
        recoveredAmount: parsedAmount,
        note: note.trim() || undefined,
      });
      if (res && res.ok === false) {
        setError(res.error || 'Không thể xác nhận thu hồi tiền bảo hành.');
      } else {
        setShowConfirmForm(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id={domId}
      data-testid={`warranty-expiry-banner-${project.id}`}
      className="rounded-xl border border-rose-300 bg-rose-50/90 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="rounded-lg bg-rose-100 p-2 text-rose-700 shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold uppercase tracking-wide text-rose-800">
                Cảnh báo Hết hạn Bảo hành &amp; Thu hồi Tiền Bảo hành
              </span>
              {compactProjectHeader && (
                <>
                  <span className="text-rose-300">·</span>
                  <span className="font-mono-tabular font-bold text-slate-900">
                    {project.code}
                  </span>
                </>
              )}
              <span className="text-rose-300">·</span>
              <span className="font-mono-tabular font-semibold text-rose-700">
                {evaluation.daysRemaining !== null && evaluation.daysRemaining < 0
                  ? `Quá hạn ${Math.abs(evaluation.daysRemaining)} ngày`
                  : `Còn ${Math.max(0, evaluation.daysRemaining ?? 0)} ngày`}
              </span>
            </div>

            <p className="text-xs sm:text-sm font-medium text-rose-950 leading-relaxed">
              {evaluation.expiryAlertMessage}
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-rose-900/90 font-mono-tabular">
              <span>
                Hết hạn BH: <strong>{evaluation.endDate ? formatDateVN(evaluation.endDate) : '—'}</strong>
              </span>
              <span>
                Quỹ BH hợp đồng ({evaluation.retentionPercent}%):{' '}
                <strong>{formatVND(evaluation.retentionAmount)}</strong>
              </span>
              {evaluation.totalRepairCost > 0 && (
                <span>
                  Đã trừ chi phí sửa chữa:{' '}
                  <strong>{formatVND(evaluation.totalRepairCost)}</strong>
                </span>
              )}
              <span>
                Thực thu dự kiến:{' '}
                <strong className="text-rose-800">
                  {formatVND(evaluation.netRecoverableAmount)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenWarrantyTab && (
            <button
              type="button"
              onClick={() => onOpenWarrantyTab(project.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Mở Tab Bảo hành</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}

          {canConfirm && !showConfirmForm && (
            <button
              type="button"
              data-testid={`open-warranty-recovery-btn-${project.id}`}
              onClick={() => {
                setRecoveredAmount(String(evaluation.netRecoverableAmount));
                setShowConfirmForm(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Xác nhận đã nghiệm thu &amp; Thu hồi tiền bảo hành</span>
            </button>
          )}
        </div>
      </div>

      {canConfirm && showConfirmForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <p className="font-bold text-slate-900">
              Xác nhận Nghiệm thu Hết hạn Bảo hành &amp; Đã thu hồi tiền từ Chủ đầu tư
            </p>
            <button
              type="button"
              onClick={() => setShowConfirmForm(false)}
              className="text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
            >
              Đóng
            </button>
          </div>

          {error && (
            <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor={`war-rec-date-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Ngày thu tiền bảo hành *
              </label>
              <input
                id={`war-rec-date-${project.id}`}
                type="date"
                required
                value={recoveredDate}
                onChange={(e) => setRecoveredDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
              />
            </div>

            <div>
              <label
                htmlFor={`war-rec-amount-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Số tiền thực thu (VNĐ) *
              </label>
              <input
                id={`war-rec-amount-${project.id}`}
                type="number"
                min={0}
                step={1}
                required
                value={recoveredAmount}
                onChange={(e) => setRecoveredAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-semibold"
              />
              <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                {formatVND(Math.max(0, Math.round(Number(recoveredAmount) || 0)))}
              </p>
            </div>

            <div>
              <label
                htmlFor={`war-rec-note-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Ghi chú chứng từ / Biên bản nghiệm thu
              </label>
              <input
                id={`war-rec-note-${project.id}`}
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: UNC ngân hàng & BB nghiệm thu hết hạn BH"
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowConfirmForm(false)}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              data-testid={`confirm-warranty-recovery-submit-${project.id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{submitting ? 'Đang lưu...' : 'Xác nhận hoàn tất thu hồi'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
