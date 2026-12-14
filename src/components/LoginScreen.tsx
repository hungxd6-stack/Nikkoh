import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  KeyRound,
  Lock,
  Phone,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { AuthResult } from '../utils/accounts';
import { getRoleLabel } from '../utils/formatters';
import { NIKKOH_HOTLINE_DISPLAY } from '../utils/partnerPortal';
import { isExternalPartner } from '../utils/permissions';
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
  portalToken?: string | null;
  users?: UserAccount[];
  projects?: Project[];
  onClearPortalMode?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  companyLogoUrl,
  sessionNotice,
  onDismissSessionNotice,
  onAuthenticate,
  onLoginSuccess,
  portalToken,
  users = [],
  projects = [],
  onClearPortalMode,
}) => {
  const [identifier, setIdentifier] = useState(portalToken ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const portalPartner = useMemo(() => {
    if (!portalToken) return null;
    const norm = portalToken.trim().toLowerCase();
    return (
      users.find(
        (u) =>
          isExternalPartner(u) &&
          (u.email.trim().toLowerCase() === norm || u.id.trim().toLowerCase() === norm)
      ) ?? null
    );
  }, [portalToken, users]);

  const portalProject = useMemo(() => {
    if (!portalPartner) return null;
    const assignedIds = portalPartner.assignedProjectIds ?? [];
    return projects.find((p) => assignedIds.includes(p.id)) ?? null;
  }, [portalPartner, projects]);

  const isPortalMode = Boolean(portalToken && portalToken.trim().length > 0);
  const isPortalLocked = portalPartner?.partnerAccessStage === 'LOCKED_SETTLED';
  const effectiveIdentifier = isPortalMode
    ? portalPartner?.email || portalToken?.trim() || ''
    : identifier;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    onDismissSessionNotice?.();
    setIsSubmitting(true);
    try {
      const result = await onAuthenticate(effectiveIdentifier, password);
      if (!result.ok || !result.user) {
        setError(result.error ?? 'Thông tin đăng nhập không hợp lệ.');
        return;
      }
      onLoginSuccess(result.user);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isPortalMode) {
    return (
      <div
        data-testid="partner-portal-welcome"
        className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
          <div className="bg-[#2C334A] px-6 py-5 text-center text-white">
            <p className="text-[11px] font-semibold tracking-widest uppercase text-amber-300">
              CỔNG THÔNG TIN DỰ ÁN TRỰC TUYẾN
            </p>
            <h1 className="text-base sm:text-lg font-bold mt-1 leading-snug">
              {portalProject ? portalProject.name : 'Hệ thống Theo dõi Dự án Nikkoh'}
            </h1>
            {portalProject && (
              <p className="text-[11px] text-slate-300 font-mono-tabular mt-0.5">
                Mã dự án: {portalProject.code}
                {portalProject.location ? ` · ${portalProject.location}` : ''}
              </p>
            )}
          </div>

          <div className="p-6 sm:p-7 space-y-5">
            <div className="flex flex-col items-center text-center pb-4 border-b border-slate-100">
              <NikkohLogo variant="dark" size="lg" customLogoUrl={companyLogoUrl} />
              {portalPartner ? (
                <div className="mt-4 space-y-1.5">
                  <p className="text-sm font-bold text-slate-900">
                    Kính chào Anh/Chị {portalPartner.name}
                  </p>
                  <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                    <span className="px-2.5 py-0.5 rounded bg-[#8B2626] text-white text-[11px] font-semibold">
                      {getRoleLabel(portalPartner.role)}
                    </span>
                    {portalPartner.partnerAccessStage === 'WARRANTY_ONLY' && (
                      <span className="px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
                        Chế độ Bảo hành
                      </span>
                    )}
                  </div>
                  {(portalPartner.partnerCompany || portalPartner.email) && (
                    <p className="text-xs text-slate-500 flex items-center justify-center gap-1.5 pt-0.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate max-w-[260px]">
                        {portalPartner.partnerCompany || portalPartner.email}
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-1">
                  <p className="text-sm font-bold text-slate-900">
                    Đăng nhập Đối tác &amp; Khách hàng
                  </p>
                  <p className="text-xs text-slate-500 font-mono-tabular">{effectiveIdentifier}</p>
                </div>
              )}
            </div>

            {isPortalLocked ? (
              <div
                data-testid="portal-locked-notice"
                className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3 text-xs text-amber-950"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 leading-relaxed">
                    <p className="font-bold text-sm text-slate-900">
                      Dự án đã hoàn tất quyết toán &amp; tạm đóng cổng thi công
                    </p>
                    <p>
                      Cảm ơn Anh/Chị đã đồng hành cùng Nikkoh. Tài khoản theo dõi giai đoạn thi công đã được tự động khóa bảo mật sau khi hoàn tất quyết toán công trình.
                    </p>
                    <p>
                      Khi cần gửi yêu cầu hoặc theo dõi <strong>Bảo hành công trình</strong>, vui lòng liên hệ trực tiếp Hotline Nikkoh để Giám đốc / GĐDA mở lại chế độ Bảo hành:
                    </p>
                  </div>
                </div>
                <a
                  href="tel:0936056339"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#2C334A] hover:bg-slate-900 text-white font-bold text-sm"
                >
                  <Phone className="w-4 h-4 text-amber-400" />
                  <span>Hotline Nikkoh: {NIKKOH_HOTLINE_DISPLAY}</span>
                </a>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">Tài khoản:</span>
                  <span className="font-mono-tabular font-semibold text-slate-900 truncate">
                    {effectiveIdentifier}
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="portal-pin-input"
                    className="block text-xs font-semibold text-slate-700 mb-1.5 text-center"
                  >
                    Nhập mật khẩu truy cập (6 chữ số từ tin nhắn Zalo)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="portal-pin-input"
                      data-testid="portal-pin-input"
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      autoFocus
                      autoComplete="one-time-code"
                      value={password}
                      onChange={(e) => setPassword(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 text-center text-lg font-mono-tabular font-bold tracking-[0.45em] border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2C334A] focus:border-[#2C334A]"
                    />
                  </div>
                </div>

                {error && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="portal-enter-btn"
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#8B2626] hover:bg-[#741f1f] disabled:bg-slate-400 text-white text-sm font-bold transition-colors cursor-pointer shadow-sm"
                >
                  <span>{isSubmitting ? 'Đang xác thực...' : 'Vào xem dự án ngay'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            <div className="pt-4 border-t border-slate-100 text-center space-y-2 text-[11px] text-slate-500">
              <p className="font-semibold text-slate-700">{COMPANY_LEGAL_NAME}</p>
              <p>
                Hotline hỗ trợ:{' '}
                <strong className="font-mono-tabular text-slate-800">{NIKKOH_HOTLINE_DISPLAY}</strong>
              </p>
              {onClearPortalMode && (
                <button
                  type="button"
                  onClick={onClearPortalMode}
                  className="text-slate-500 hover:text-slate-800 underline font-medium cursor-pointer pt-1"
                >
                  Chuyển sang đăng nhập nhân sự nội bộ Nikkoh
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen hud-shell-bg flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Bright HUD Brand Card */}
        <div className="hidden lg:flex lg:col-span-5 hud-card p-8 flex-col justify-between bg-gradient-to-br from-white via-slate-50/70 to-indigo-50/50">
          <div>
            <NikkohLogo variant="dark" size="md" customLogoUrl={companyLogoUrl} />
            <h1 className="text-2xl font-extrabold leading-tight text-slate-900 mt-8">
              Điều hành thi công &amp; tài chính Nikkoh ERP
            </h1>
            <div className="grid grid-cols-3 gap-2.5 mt-6">
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                <p className="text-lg font-extrabold font-mono-tabular text-indigo-600">9</p>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">Phòng ban</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                <p className="text-lg font-extrabold font-mono-tabular text-amber-600">67%</p>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">Cảnh báo ứng</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                <p className="text-lg font-extrabold font-mono-tabular text-emerald-600">KCT</p>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">Kho vật tư</p>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1">
            <p className="font-bold text-slate-800">{COMPANY_LEGAL_NAME}</p>
            <p>{COMPANY_ADDRESS}</p>
            <p className="font-mono-tabular text-slate-600">MST: {COMPANY_TAX_ID}</p>
          </div>
        </div>

        {/* Right Login Card */}
        <div className="lg:col-span-7 hud-card p-6 sm:p-9 flex flex-col justify-center">
          <div className="flex flex-col items-center text-center mb-6 pb-5 border-b border-slate-100">
            <div className="lg:hidden mb-3">
              <NikkohLogo variant="dark" size="lg" customLogoUrl={companyLogoUrl} />
            </div>
            <h2 className="text-xl font-extrabold text-slate-900">Đăng nhập Nikkoh ERP</h2>
          </div>

          {sessionNotice && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950"
            >
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span className="leading-relaxed font-medium">{sessionNotice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-identifier"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Email hoặc Số điện thoại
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
                  placeholder="Email công việc hoặc SĐT"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-bold text-slate-700 mb-1.5"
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
                  className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-xl hud-btn-primary text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Đang xác thực...' : 'Đăng nhập hệ thống'}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-100 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-700">{COMPANY_LEGAL_NAME}</span>
            <span className="font-mono-tabular font-semibold text-slate-600">
              MST: {COMPANY_TAX_ID}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
