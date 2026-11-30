import React, { useState } from 'react';
import { AlertCircle, Lock, UserCheck } from 'lucide-react';
import { UserAccount } from '../types/nikkoh';
import { AuthResult } from '../utils/accounts';
import { NikkohLogo } from './NikkohLogo';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../utils/companyInfo';

interface LoginScreenProps {
  companyLogoUrl?: string;
  sessionNotice?: string | null;
  onDismissSessionNotice?: () => void;
  onAuthenticate: (identifier: string, password: string) => Promise<AuthResult>;
  onLoginSuccess: (user: UserAccount) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  companyLogoUrl,
  sessionNotice,
  onDismissSessionNotice,
  onAuthenticate,
  onLoginSuccess,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    onDismissSessionNotice?.();
    setIsSubmitting(true);
    try {
      const result = await onAuthenticate(identifier, password);
      if (!result.ok || !result.user) {
        setError(result.error ?? 'Thông tin đăng nhập không hợp lệ.');
        return;
      }
      onLoginSuccess(result.user);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Architectural Brand Panel (Desktop) */}
      <div className="hidden lg:flex lg:w-[46%] bg-slate-900 text-white p-14 flex-col justify-between">
        <div>
          <NikkohLogo variant="light" size="lg" customLogoUrl={companyLogoUrl} />
          <div className="mt-10 max-w-md">
            <p className="text-xs font-medium tracking-wider text-amber-400 mb-3">
              HỆ THỐNG QUẢN TRỊ THI CÔNG &amp; NỘI THẤT · PRODUCTION
            </p>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight text-white">
              Kiểm soát tiến độ, chi phí và vật tư chuẩn công trình Nikkoh
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              Nền tảng hợp nhất điều hành 9 phòng ban chuyên môn: từ phê duyệt dự án, bảng nhận nhiệm vụ, kiểm soát thuế GTGT/TNCN, kho vật tư KCT đến trình duyệt mẫu và nghiệm thu quyết toán.
            </p>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800 space-y-6">
          <div className="grid grid-cols-3 gap-6">
            <div>
              <p className="text-2xl font-bold font-mono-tabular text-white">9</p>
              <p className="text-xs text-slate-400 mt-1">Vai trò phân quyền chặt</p>
            </div>
            <div>
              <p className="text-2xl font-bold font-mono-tabular text-amber-400">67%</p>
              <p className="text-xs text-slate-400 mt-1">Cảnh báo tạm ứng tự động</p>
            </div>
            <div>
              <p className="text-2xl font-bold font-mono-tabular text-white">KCT</p>
              <p className="text-xs text-slate-400 mt-1">Kho công ty &amp; Xuất vật tư</p>
            </div>
          </div>
          <div className="pt-4 border-t border-slate-800/80 text-xs text-slate-400 space-y-1">
            <p className="font-semibold text-slate-200">{COMPANY_LEGAL_NAME}</p>
            <p>{COMPANY_ADDRESS}</p>
            <p className="font-mono-tabular text-slate-300">MST: {COMPANY_TAX_ID}</p>
          </div>
        </div>
      </div>

      {/* Right Login Form (Responsive Mobile & Desktop) */}
      <div className="flex-1 flex flex-col items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col items-center text-center mb-6 pb-5 border-b border-slate-100">
            <NikkohLogo variant="dark" size="lg" customLogoUrl={companyLogoUrl} />
            <h2 className="text-xl font-bold text-slate-900 mt-4">Đăng nhập Nikkoh ERP</h2>
            <p className="text-xs text-slate-500 mt-1">
              Sử dụng Email công việc hoặc Số điện thoại đã được Ban Giám đốc cấp phát.
            </p>
          </div>

          {sessionNotice && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950"
            >
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span className="leading-relaxed font-medium">{sessionNotice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-identifier"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Email hoặc Số điện thoại đăng nhập
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-identifier"
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="admin@nikkoh.vn hoặc 0903 888 999"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Mật khẩu
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {isSubmitting ? 'Đang xác thực trên bảng nhan_su...' : 'Đăng nhập hệ thống'}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-100 text-[11px] text-slate-500 space-y-1.5">
            <p className="font-semibold text-slate-700">{COMPANY_LEGAL_NAME}</p>
            <p>
              {COMPANY_ADDRESS} · MST:{' '}
              <span className="font-mono-tabular font-semibold text-slate-700">{COMPANY_TAX_ID}</span>
            </p>
            <p className="text-slate-400">
              Nhân sự mới nhận tài khoản hoặc được cấp lại mật khẩu sẽ được yêu cầu đổi mật khẩu ngay lần đăng nhập đầu tiên.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
