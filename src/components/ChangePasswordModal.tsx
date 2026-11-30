import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { UserAccount } from '../types/nikkoh';
import { NikkohLogo } from './NikkohLogo';

interface ChangePasswordModalProps {
  user: UserAccount;
  mode: 'first-login' | 'voluntary';
  onSubmitChange: (
    currentPassword: string | null,
    newPassword: string
  ) => { ok: boolean; error?: string };
  onClose?: () => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  user,
  mode,
  onSubmitChange,
  onClose,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const isFirstLogin = mode === 'first-login';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (newPassword !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp với mật khẩu mới.');
      return;
    }

    const res = onSubmitChange(isFirstLogin ? null : currentPassword, newPassword);
    if (!res.ok) {
      setError(res.error ?? 'Không thể cập nhật mật khẩu. Vui lòng thử lại.');
      return;
    }

    if (!isFirstLogin) {
      setSuccessMsg('Đã cập nhật mật khẩu mới thành công.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        onClose?.();
      }, 900);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-password-title"
        className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl"
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-600/20 border border-amber-500/40 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h3 id="change-password-title" className="text-sm font-bold text-white truncate">
                {isFirstLogin
                  ? 'Thiết lập mật khẩu mới (Bắt buộc lần đầu)'
                  : 'Đổi mật khẩu tài khoản'}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {user.name} · {user.email}
              </p>
            </div>
          </div>

          {!isFirstLogin && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng hộp thoại đổi mật khẩu"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          {isFirstLogin && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
              <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">Bảo mật tài khoản kích hoạt lần đầu</p>
                <p className="leading-relaxed">
                  Tài khoản của bạn đang sử dụng mật khẩu khởi tạo/cấp lại. Vui lòng đổi sang mật khẩu cá nhân mới (tối thiểu 6 ký tự, gồm chữ và số) trước khi vào làm việc.
                </p>
              </div>
            </div>
          )}

          {!isFirstLogin && (
            <div>
              <label
                htmlFor="cp-current"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Mật khẩu hiện tại *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="cp-current"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Nhập mật khẩu hiện tại"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="cp-new" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Mật khẩu mới * (Ít nhất 6 ký tự, gồm chữ &amp; số)
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="cp-new"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nhập mật khẩu mới"
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="cp-confirm"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Xác nhận mật khẩu mới *
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="cp-confirm"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu mới"
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <NikkohLogo variant="dark" size="xs" layout="inline" />

            <div className="flex items-center gap-2 ml-auto">
              {!isFirstLogin && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
              )}
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                {isFirstLogin ? 'Lưu mật khẩu & Vào hệ thống' : 'Cập nhật mật khẩu'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
