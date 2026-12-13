import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  GitMerge,
  Layers,
  Loader2,
  Wrench,
  X,
} from 'lucide-react';
import { PaymentRequest, Project, PurchaseOrder } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import {
  computePoFinancials,
  formatPoDisplayNumber,
} from '../utils/purchaseOrders';
import { DEFAULT_DIRECT_CANCEL_DUPLICATE_REASON } from '../utils/poDuplicateAudit';

interface PoDuplicateResolveModalProps {
  project: Project;
  targetPo: PurchaseOrder;
  siblingPos: PurchaseOrder[];
  paymentRequests: PaymentRequest[];
  onClose: () => void;
  onCancelDuplicate: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMergeAsAddendum: (
    duplicatePoId: string,
    targetRootPoId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkIndependent: (
    poId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

function getPoStatusBadge(po: PurchaseOrder, paymentRequests: PaymentRequest[]): string {
  const fin = computePoFinancials(po);
  const isPaidAll =
    (fin.installments.length > 0 && fin.installments.every((i) => i.isPaid)) ||
    (fin.combinedTotalAmount > 0 && fin.paidTotal >= fin.combinedTotalAmount);
  if (isPaidAll) return 'Đã thanh toán 100%';
  if (fin.paidTotal > 0) return 'Đã thanh toán một phần';
  if (po.directorApproval) return 'Giám đốc APPROVED';
  if (paymentRequests.some((r) => r.poId === po.id && r.status === 'PAID')) {
    return 'Đã chi ĐNTT';
  }
  return po.status === 'COMPLETED' ? 'Đã gửi duyệt' : 'Bản nháp';
}

export const PoDuplicateResolveModal: React.FC<PoDuplicateResolveModalProps> = ({
  project,
  targetPo,
  siblingPos,
  paymentRequests,
  onClose,
  onCancelDuplicate,
  onMergeAsAddendum,
  onMarkIndependent,
}) => {
  const [selectedAction, setSelectedAction] = useState<
    'CANCEL' | 'MERGE' | 'INDEPENDENT'
  >('CANCEL');
  const [cancelReason, setCancelReason] = useState(
    DEFAULT_DIRECT_CANCEL_DUPLICATE_REASON
  );
  const [targetRootPoId, setTargetRootPoId] = useState<string>(
    siblingPos[0]?.id ?? ''
  );
  const [independentNote, setIndependentNote] = useState(
    'Xác nhận 2 PO độc lập / phát sinh hợp lệ (không trùng lặp)'
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetFin = useMemo(() => computePoFinancials(targetPo), [targetPo]);
  const targetDisplay = formatPoDisplayNumber(targetPo.poNumber, targetPo.revision);

  const hasExactAmountMatch = useMemo(
    () =>
      siblingPos.some(
        (sib) =>
          Math.abs(computePoFinancials(sib).totalAmount - targetFin.totalAmount) <= 1000
      ),
    [siblingPos, targetFin.totalAmount]
  );

  const handleConfirm = async () => {
    setError(null);
    setBusy(true);
    try {
      if (selectedAction === 'CANCEL') {
        const res = await onCancelDuplicate(targetPo.id, cancelReason.trim());
        if (!res.ok) {
          setError(res.error || 'Không thể hủy & gỡ bỏ PO trùng lặp.');
          return;
        }
        onClose();
        return;
      }
      if (selectedAction === 'MERGE') {
        if (!targetRootPoId) {
          setError('Vui lòng chọn PO gốc để gộp Phụ lục phát sinh vào.');
          return;
        }
        const res = await onMergeAsAddendum(targetPo.id, targetRootPoId);
        if (!res.ok) {
          setError(res.error || 'Không thể chuyển PO thành Phụ lục phát sinh.');
          return;
        }
        onClose();
        return;
      }
      const res = await onMarkIndependent(targetPo.id, independentNote.trim());
      if (!res.ok) {
        setError(res.error || 'Không thể xác nhận 2 PO độc lập.');
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const modal = (
    <div
      data-testid="po-duplicate-resolve-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Xử lý PO trùng lặp cùng nhà thầu"
      className="fixed inset-0 z-[100] bg-slate-900/65 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="bg-white w-full max-w-3xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-3.5 bg-orange-50 border-b border-orange-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
              <Wrench className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900 truncate">
                🛠️ Xử lý trùng PO — {targetPo.partnerName}
              </h3>
              <p className="text-[11px] text-orange-900 truncate">
                Dự án {project.code} · Phát hiện {siblingPos.length + 1} PO đang hoạt động cùng nhà thầu
                {hasExactAmountMatch ? ' (⚠️ Trùng khớp số tiền!)' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-orange-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Side-by-side comparison */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* PO đang chọn xử lý */}
            <div className="rounded-xl border-2 border-rose-300 bg-rose-50/40 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold uppercase">
                  PO đang chọn xử lý
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                  {getPoStatusBadge(targetPo, paymentRequests)}
                </span>
              </div>
              <div className="font-mono-tabular font-extrabold text-sm text-slate-900">
                {targetDisplay}
              </div>
              <div className="text-xs text-slate-700 line-clamp-2">
                {targetPo.workScope || '—'}
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-rose-200/70 text-xs">
                <span className="text-slate-500">Giá trị PO:</span>
                <span className="font-mono-tabular font-black text-rose-700">
                  {formatVND(targetFin.totalAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Ngày lập: {targetPo.poDate || '—'}</span>
                <span>Đã chi: {formatVND(targetFin.paidTotal)}</span>
              </div>
            </div>

            {/* Các PO cùng nhà thầu khác */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase text-slate-700">
                  PO cùng nhà thầu hiện có ({siblingPos.length})
                </span>
                {hasExactAmountMatch && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-extrabold">
                    <AlertTriangle className="w-3 h-3" />
                    Trùng số tiền
                  </span>
                )}
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {siblingPos.map((sib) => {
                  const sibFin = computePoFinancials(sib);
                  const sibDisplay = formatPoDisplayNumber(sib.poNumber, sib.revision);
                  const amountMatches =
                    Math.abs(sibFin.totalAmount - targetFin.totalAmount) <= 1000;
                  return (
                    <div
                      key={sib.id}
                      className={`rounded-lg border p-2.5 text-xs ${
                        amountMatches
                          ? 'border-rose-300 bg-rose-50/60'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {sibDisplay}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-600">
                          {getPoStatusBadge(sib, paymentRequests)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate mt-0.5">
                        {sib.workScope || '—'}
                      </div>
                      <div className="flex items-center justify-between mt-1 text-[11px]">
                        <span className="text-slate-500">{sib.poDate || '—'}</span>
                        <span
                          className={`font-mono-tabular font-bold ${
                            amountMatches ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {formatVND(sibFin.totalAmount)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 3 Decisive Resolution Choices */}
          <div className="space-y-2.5">
            <div className="text-xs font-extrabold text-slate-800">
              Chọn 1 trong 3 hướng xử lý dứt điểm:
            </div>

            {/* Option 1: Cancel & remove duplicate */}
            <label
              className={`block rounded-xl border p-3.5 cursor-pointer transition-colors ${
                selectedAction === 'CANCEL'
                  ? 'border-rose-500 bg-rose-50/50 ring-1 ring-rose-300'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="dup-action"
                  checked={selectedAction === 'CANCEL'}
                  onChange={() => setSelectedAction('CANCEL')}
                  className="mt-1 accent-rose-600"
                />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-rose-900">
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span>✕ Hủy &amp; Gỡ bỏ PO bị nhập trùng này</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Chuyển PO <strong>{targetDisplay}</strong> sang <strong>ĐÃ HỦY BỎ</strong>,
                    tự động trừ ngay khoản chi bị đếm trùng khỏi Bảng chi phí KT-02, lưu vết lịch sử và gửi thông báo cho Giám đốc &amp; Kế toán.
                  </p>
                  {selectedAction === 'CANCEL' && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCancelReason(DEFAULT_DIRECT_CANCEL_DUPLICATE_REASON)
                          }
                          className="px-2 py-0.5 rounded bg-white border border-rose-200 text-[10px] font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                        >
                          {DEFAULT_DIRECT_CANCEL_DUPLICATE_REASON}
                        </button>
                      </div>
                      <input
                        type="text"
                        data-testid="dup-resolve-cancel-reason"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Nhập lý do hủy PO trùng..."
                        className="w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                    </div>
                  )}
                </div>
              </div>
            </label>

            {/* Option 2: Merge into root PO Tab 4 addendum */}
            <label
              className={`block rounded-xl border p-3.5 cursor-pointer transition-colors ${
                selectedAction === 'MERGE'
                  ? 'border-sky-500 bg-sky-50/50 ring-1 ring-sky-300'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="dup-action"
                  checked={selectedAction === 'MERGE'}
                  onChange={() => setSelectedAction('MERGE')}
                  className="mt-1 accent-sky-600"
                />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-sky-900">
                    <GitMerge className="w-3.5 h-3.5 shrink-0" />
                    <span>🔗 Chuyển PO này thành Phụ lục Phát sinh gộp vào PO gốc</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Gộp nội dung &amp; giá trị <strong>{formatVND(targetFin.totalAmount)}</strong> vào thẻ{' '}
                    <strong>④ Phát sinh &amp; Phụ lục</strong> của PO gốc; tự động hủy dòng PO rời bên ngoài và gộp gọn trên 1 dòng KT-02 duy nhất (gắn nhãn <strong>+1 Phụ lục / PS</strong>).
                  </p>
                  {selectedAction === 'MERGE' && (
                    <div className="pt-1">
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Chọn PO gốc nhận Phụ lục:
                      </label>
                      <select
                        data-testid="dup-resolve-target-root-select"
                        value={targetRootPoId}
                        onChange={(e) => setTargetRootPoId(e.target.value)}
                        className="w-full rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900"
                      >
                        {siblingPos.map((sib) => (
                          <option key={sib.id} value={sib.id}>
                            {formatPoDisplayNumber(sib.poNumber, sib.revision)} —{' '}
                            {formatVND(computePoFinancials(sib).totalAmount)} —{' '}
                            {(sib.workScope || 'Không có mô tả').slice(0, 50)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>
            </label>

            {/* Option 3: Confirm 2 independent POs */}
            <label
              className={`block rounded-xl border p-3.5 cursor-pointer transition-colors ${
                selectedAction === 'INDEPENDENT'
                  ? 'border-emerald-500 bg-emerald-50/50 ring-1 ring-emerald-300'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="dup-action"
                  checked={selectedAction === 'INDEPENDENT'}
                  onChange={() => setSelectedAction('INDEPENDENT')}
                  className="mt-1 accent-emerald-600"
                />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>➕ Xác nhận 2 PO độc lập (Phát sinh / Gói riêng)</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Giữ nguyên cả {siblingPos.length + 1} PO là các hạng mục độc lập hợp lệ và tắt ngay nhãn cảnh báo{' '}
                    <strong>⚠️ Có {siblingPos.length + 1} PO cùng nhà thầu</strong>.
                  </p>
                  {selectedAction === 'INDEPENDENT' && (
                    <input
                      type="text"
                      value={independentNote}
                      onChange={(e) => setIndependentNote(e.target.value)}
                      placeholder="Ghi chú xác nhận..."
                      className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  )}
                </div>
              </div>
            </label>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Đóng
          </button>
          <button
            type="button"
            data-testid="dup-resolve-confirm-btn"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
              selectedAction === 'CANCEL'
                ? 'bg-rose-600 hover:bg-rose-700'
                : selectedAction === 'MERGE'
                ? 'bg-sky-600 hover:bg-sky-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>
              {selectedAction === 'CANCEL'
                ? 'Xác nhận Hủy & Gỡ bỏ PO trùng'
                : selectedAction === 'MERGE'
                ? 'Xác nhận Gộp thành Phụ lục'
                : 'Xác nhận 2 PO độc lập'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
};
