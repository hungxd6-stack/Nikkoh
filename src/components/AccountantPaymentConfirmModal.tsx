import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ShieldAlert, X } from 'lucide-react';
import { formatVND } from '../utils/formatters';
import { formatStampDateVN } from '../utils/contractTrackChanges';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';

export interface AccountantPaymentConfirmInfo {
  partnerName: string;
  poNumber: string;
  dnttNumber?: string;
  installmentLabel: string;
  amount: number;
  bankAccountNumber?: string;
  bankName?: string;
  beneficiaryName?: string;
  initialPaidDate: string;
  initialVoucherNumber?: string;
  /** Cho phép chỉnh sửa ngày chuyển tiền & số UNC ngay trong popup nếu gọi từ dòng PO */
  allowEditDateAndVoucher?: boolean;
  /** Thông báo bổ sung (ví dụ: chi một phần tách phần còn lại) */
  extraNotice?: string;
}

interface AccountantPaymentConfirmModalProps {
  isOpen: boolean;
  info: AccountantPaymentConfirmInfo | null;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (result: { paidDate: string; voucherNumber: string }) => Promise<void> | void;
}

/**
 * Popup cảnh báo xác nhận chống bấm nhầm dành riêng cho Kế toán (ACCOUNTANT / Ban GĐ)
 * trước khi ghi nhận chi tiền và đóng dấu đỏ "ĐÃ THANH TOÁN" lên PO & Phiếu ĐNTT.
 */
export const AccountantPaymentConfirmModal: React.FC<
  AccountantPaymentConfirmModalProps
> = ({ isOpen, info, busy = false, error = null, onCancel, onConfirm }) => {
  const [paidDate, setPaidDate] = useState(
    info?.initialPaidDate || new Date().toISOString().slice(0, 10)
  );
  const [voucherNumber, setVoucherNumber] = useState(info?.initialVoucherNumber || '');

  useEffect(() => {
    if (!isOpen || !info) return;
    setPaidDate(info.initialPaidDate || new Date().toISOString().slice(0, 10));
    setVoucherNumber(info.initialVoucherNumber || '');
  }, [isOpen, info]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, busy, onCancel]);

  if (!isOpen || !info) return null;

  const amountWords = numberToVietnameseWords(Math.round(info.amount || 0));

  const modal = (
    <div
      data-testid="accountant-payment-confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Xác nhận chi tiền và đóng dấu thanh toán"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className="no-print fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 p-3 sm:p-4 backdrop-blur-[2px]"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border-2 border-red-300 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Prominent Red/Orange Warning Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-red-700 via-red-600 to-orange-600 px-4 py-3.5 text-white sm:px-5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15">
              <AlertTriangle className="h-5 w-5 text-amber-200" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold uppercase tracking-wide leading-snug">
                ⚠️ XÁC NHẬN CHI TIỀN &amp; ĐÓNG DẤU THANH TOÁN
              </h2>
              <p className="mt-0.5 text-[11px] text-red-100">
                Kiểm tra đối chiếu thông tin chuyển khoản trước khi xác nhận
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Đóng cảnh báo"
            className="shrink-0 rounded-lg bg-white/15 p-1.5 text-white hover:bg-white/25 disabled:opacity-50 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 p-4 text-xs sm:p-5">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 font-semibold text-rose-800">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Amount highlight box */}
          <div className="rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-center">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-red-700">
              Số tiền chi thực tế ({info.installmentLabel})
            </div>
            <div className="mt-1 font-mono-tabular text-2xl font-extrabold text-red-700">
              {formatVND(info.amount)}
            </div>
            <div className="mt-0.5 text-[11px] italic text-slate-700">
              Bằng chữ: {amountWords}.
            </div>
          </div>

          {/* Verification Detail Grid */}
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60">
            <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
              <span className="col-span-5 text-slate-500">Nhà thầu / Tổ thợ:</span>
              <span className="col-span-7 font-bold text-slate-900 text-right">
                {info.partnerName || '—'}
              </span>
            </div>
            <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
              <span className="col-span-5 text-slate-500">Mã PO / Số ĐNTT:</span>
              <span className="col-span-7 font-mono-tabular font-semibold text-slate-800 text-right break-all">
                {info.poNumber}
                {info.dnttNumber ? ` · ${info.dnttNumber}` : ''}
              </span>
            </div>
            <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
              <span className="col-span-5 text-slate-500">Đợt thanh toán:</span>
              <span className="col-span-7 font-bold text-slate-900 text-right">
                {info.installmentLabel}
              </span>
            </div>
            <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
              <span className="col-span-5 text-slate-500">Tài khoản thụ hưởng:</span>
              <span className="col-span-7 text-right">
                <span className="block font-mono-tabular font-bold text-slate-900">
                  {info.bankAccountNumber || 'Chưa cập nhật STK'}
                </span>
                <span className="block text-[11px] text-slate-600">
                  {info.bankName || 'Chưa ghi ngân hàng'}
                  {info.beneficiaryName ? ` · ${info.beneficiaryName}` : ''}
                </span>
              </span>
            </div>

            {info.allowEditDateAndVoucher ? (
              <div className="grid grid-cols-1 gap-2.5 px-3.5 py-2.5 sm:grid-cols-2 bg-white rounded-b-xl">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Ngày chuyển tiền *
                  </label>
                  <input
                    type="date"
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Số chứng từ / UNC
                  </label>
                  <input
                    type="text"
                    value={voucherNumber}
                    onChange={(e) => setVoucherNumber(e.target.value)}
                    placeholder="VD: UNC-2026-001"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900"
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
                  <span className="col-span-5 text-slate-500">Ngày chuyển tiền:</span>
                  <span className="col-span-7 font-mono-tabular font-semibold text-slate-900 text-right">
                    {formatStampDateVN(paidDate) || '—'}
                  </span>
                </div>
                <div className="grid grid-cols-12 gap-2 px-3.5 py-2">
                  <span className="col-span-5 text-slate-500">Số chứng từ / UNC:</span>
                  <span className="col-span-7 font-mono-tabular font-semibold text-slate-900 text-right">
                    {voucherNumber.trim() || '(Chưa nhập)'}
                  </span>
                </div>
              </>
            )}
          </div>

          {info.extraNotice && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950">
              {info.extraNotice}
            </div>
          )}

          {/* Mandatory Anti-Misclick Warning Copy */}
          <div className="flex items-start gap-2 rounded-xl border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-orange-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
            <p>
              <strong>Lưu ý:</strong> Sau khi xác nhận, hệ thống sẽ tự động đóng dấu{' '}
              <span className="font-bold text-red-700">ĐÃ THANH TOÁN</span> lên chứng từ{' '}
              <strong>PO</strong> và <strong>Phiếu ĐNTT</strong> của đợt này. Vui lòng
              kiểm tra kỹ số tiền và tài khoản trước khi xác nhận.
            </p>
          </div>
        </div>

        {/* Footer 2 Buttons */}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-5">
          <button
            type="button"
            disabled={busy}
            data-testid="accountant-confirm-cancel-btn"
            onClick={onCancel}
            className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            Hủy bỏ (Kiểm tra lại)
          </button>
          <button
            type="button"
            disabled={busy || !paidDate}
            data-testid="accountant-confirm-submit-btn"
            onClick={() =>
              void onConfirm({ paidDate, voucherNumber: voucherNumber.trim() })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 cursor-pointer"
          >
            <Check className="h-4 w-4" />
            <span>{busy ? 'Đang đóng dấu...' : 'Xác nhận Đã Thanh Toán'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
};
