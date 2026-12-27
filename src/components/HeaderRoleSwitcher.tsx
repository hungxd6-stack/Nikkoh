import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Info,
  KeyRound,
  LogOut,
  PenTool,
  Users,
  X,
} from 'lucide-react';
import { AppNotification, UserAccount } from '../types/nikkoh';
import { getRoleLabel, getRoleShortLabel } from '../utils/formatters';
import {
  BrowserPushPermission,
  deduplicateNotificationsList,
  DEFAULT_NOTIF_DEDUP_WINDOW_MS,
  getBrowserNotificationPermission,
  isIosSafariNonStandalone,
  requestBrowserNotificationPermission,
  syncWebPushSubscription,
} from '../services/notificationService';
import { NikkohLogo } from './NikkohLogo';

interface HeaderRoleSwitcherProps {
  currentUser: UserAccount;
  users: UserAccount[];
  breadcrumb: string;
  notifications: AppNotification[];
  companyLogoUrl?: string;
  onSelectUserId: (userId: string) => void;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead?: (ids: string[]) => void;
  onCleanDuplicateNotifications?: () => Promise<number> | number | void;
  onSelectProjectFromNotification: (projectId: string) => void;
  onSelectNotification?: (notif: AppNotification) => void;
  onOpenChangePassword: () => void;
  onOpenMySignature?: () => void;
  onLogout: () => void;
}

export const HeaderRoleSwitcher: React.FC<HeaderRoleSwitcherProps> = ({
  currentUser,
  users,
  breadcrumb,
  notifications,
  companyLogoUrl,
  onSelectUserId,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onCleanDuplicateNotifications,
  onSelectProjectFromNotification,
  onSelectNotification,
  onOpenChangePassword,
  onOpenMySignature,
  onLogout,
}) => {
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const [cleaningDuplicates, setCleaningDuplicates] = useState(false);
  const [cleanFeedback, setCleanFeedback] = useState<string | null>(null);
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const [pushPermission, setPushPermission] = useState<BrowserPushPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);
  const [iosHintDismissed, setIosHintDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('nikkoh_ios_a2hs_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [showIosHint] = useState(() => isIosSafariNonStandalone());
  const [requestingPush, setRequestingPush] = useState(false);

  useEffect(() => {
    if (!showNotifMenu) return;

    const handlePointerOutside = (event: MouseEvent | TouchEvent) => {
      const container = notifContainerRef.current;
      if (!container) return;
      const target = event.target as Node | null;
      if (target && !container.contains(target)) {
        setShowNotifMenu(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowNotifMenu(false);
      }
    };

    document.addEventListener('mousedown', handlePointerOutside);
    document.addEventListener('touchstart', handlePointerOutside, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerOutside);
      document.removeEventListener('touchstart', handlePointerOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNotifMenu]);

  const activeUsers = users.filter((u) => u.status === 'ACTIVE');

  const rawVisibleNotifs = notifications.filter((n) => {
    if (currentUser.role === 'SITE_SUPERVISOR') {
      if (n.targetUserIds && n.targetUserIds.length > 0) {
        return n.targetUserIds.includes(currentUser.id);
      }
      if (!n.targetRoles.includes('SITE_SUPERVISOR')) return false;
      const text = `${n.title} ${n.message}`.toLowerCase();
      if (
        text.includes('70%') ||
        text.includes('kt-02') ||
        text.includes('đntt') ||
        text.includes('thu hồi tiền bảo hành') ||
        text.includes('bảo lãnh bảo hành') ||
        text.includes('quỹ thưởng')
      ) {
        return false;
      }
      return true;
    }
    if (n.targetUserIds && n.targetUserIds.length > 0) {
      return n.targetUserIds.includes(currentUser.id);
    }
    return n.targetRoles.includes(currentUser.role);
  });
  const { cleaned: visibleNotifs } = deduplicateNotificationsList(
    rawVisibleNotifs,
    DEFAULT_NOTIF_DEDUP_WINDOW_MS
  );
  const unreadCount = visibleNotifs.filter((n) => !n.read).length;

  const handleCleanDuplicatesClick = async () => {
    if (cleaningDuplicates || !onCleanDuplicateNotifications) return;
    setCleaningDuplicates(true);
    setCleanFeedback(null);
    try {
      const removed = await onCleanDuplicateNotifications();
      const count = typeof removed === 'number' ? removed : 0;
      setCleanFeedback(
        count > 0 ? `Đã dọn ${count} thông báo trùng` : 'Danh sách đã sạch'
      );
      setTimeout(() => {
        setCleanFeedback(null);
      }, 3000);
    } finally {
      setCleaningDuplicates(false);
    }
  };

  const handleEnableDevicePush = async () => {
    setRequestingPush(true);
    try {
      const next = await requestBrowserNotificationPermission();
      setPushPermission(next);
      if (next === 'granted') {
        void syncWebPushSubscription(currentUser.id);
      }
    } finally {
      setRequestingPush(false);
    }
  };

  return (
    <div className="no-print shrink-0">
      {showIosHint && !iosHintDismissed && (
        <div
          data-testid="ios-a2hs-hint-bar"
          className="bg-sky-50 border-b border-sky-200 px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2 text-[11px] sm:text-xs text-sky-950"
        >
          <span className="leading-snug">
            📱 Trên iPhone: Bấm nút <strong>Chia sẻ (□↑)</strong> →{' '}
            <strong>Thêm vào Màn hình chính</strong> để nhận thông báo đẩy 24/7.
          </span>
          <button
            type="button"
            onClick={() => {
              setIosHintDismissed(true);
              try {
                sessionStorage.setItem('nikkoh_ios_a2hs_dismissed', '1');
              } catch {
                // ignore
              }
            }}
            aria-label="Ẩn gợi ý cài đặt trên iPhone"
            className="p-1 rounded text-sky-700 hover:bg-sky-100 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <header className="h-16 hud-header-bar px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        {/* Zone 1: Official Header Logo (visible on compact/desktop) + Breadcrumb */}
        <div className="min-w-0 flex-1 flex items-center gap-3 text-xs sm:text-sm">
          <div className="hidden md:flex lg:hidden items-center shrink-0">
            <NikkohLogo variant="light" size="xs" layout="inline" customLogoUrl={companyLogoUrl} />
          </div>
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <NikkohLogo variant="light" size="xs" layout="inline" customLogoUrl={companyLogoUrl} />
            <span className="text-slate-300/60">/</span>
          </div>
          <span className="font-extrabold text-white truncate">{breadcrumb}</span>
        </div>

        {/* Zone 2 & 3: Active Staff Switcher + Notifs + Change Password + Logout */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {currentUser.role === 'SUPER_ADMIN' && activeUsers.length > 1 && (() => {
            const roleOrder = [
              'SUPER_ADMIN',
              'PROJECT_DIRECTOR',
              'PM',
              'SITE_SUPERVISOR',
              'PURCHASING',
              'ACCOUNTANT',
            ] as const;
            const roleTitleMap: Record<string, string> = {
              SUPER_ADMIN: 'Giám đốc',
              PROJECT_DIRECTOR: 'Giám đốc Dự án',
              PM: 'PM',
              SITE_SUPERVISOR: 'Giám sát',
              PURCHASING: 'Purchasing',
              ACCOUNTANT: 'Kế toán',
            };
            const roleOptions = roleOrder
              .map((r) => {
                const match =
                  currentUser.role === r
                    ? currentUser
                    : activeUsers.find((u) => u.role === r);
                return match ? { user: match, label: roleTitleMap[r] } : null;
              })
              .filter((x): x is { user: typeof currentUser; label: string } => Boolean(x));
            return (
              <div className="hidden xl:flex items-center gap-1.5 bg-white/15 border border-white/25 rounded-xl px-2.5 py-1.5">
                <Users className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <div className="relative">
                  <select
                    id="member-switcher-select"
                    aria-label="Chuyển đổi góc nhìn chức danh"
                    value={currentUser.id}
                    onChange={(e) => onSelectUserId(e.target.value)}
                    className="appearance-none bg-transparent pr-5 pl-0.5 py-0.5 text-xs font-bold text-white focus:outline-none cursor-pointer max-w-[160px] truncate [&>option]:text-slate-900"
                  >
                    {roleOptions.map(({ user, label }) => (
                      <option key={user.id} value={user.id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-200 pointer-events-none absolute right-0 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            );
          })()}

          {/* Notifications Popover */}
          <div className="relative" ref={notifContainerRef}>
            <button
              type="button"
              onClick={() => setShowNotifMenu((prev) => !prev)}
              aria-label="Thông báo hệ thống"
              aria-expanded={showNotifMenu}
              aria-haspopup="dialog"
              data-testid="notification-bell-btn"
              className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hud-btn-blue3d cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span
                  data-testid="notification-unread-badge"
                  className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 border border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm"
                >
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifMenu && (
              <div
                role="dialog"
                aria-label="Hộp thoại thông báo hệ thống"
                data-testid="notification-popover"
                className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-[420px] bg-[#f1f5f9] border-2 border-[#cbd5e1] rounded-2xl shadow-2xl z-50 overflow-hidden"
              >
                <div className="px-4 py-3 hud-header-bar flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-extrabold text-white">
                        Thông báo ({visibleNotifs.length})
                      </span>
                      {unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold font-mono-tabular">
                          {unreadCount}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-200 truncate">
                      {getRoleLabel(currentUser.role)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        data-testid="mark-all-notifs-read-btn"
                        onClick={() => {
                          const unreadIds = visibleNotifs
                            .filter((n) => !n.read)
                            .map((n) => n.id);
                          if (unreadIds.length === 0) return;
                          if (onMarkAllNotificationsRead) {
                            onMarkAllNotificationsRead(unreadIds);
                          } else {
                            unreadIds.forEach((id) => onMarkNotificationRead(id));
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-[11px] font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
                        title="Đánh dấu toàn bộ thông báo đang hiển thị là đã đọc"
                      >
                        <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Đã đọc hết</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="close-notif-menu-btn"
                      onClick={() => setShowNotifMenu(false)}
                      aria-label="Đóng hộp thoại thông báo"
                      title="Đóng (Esc)"
                      className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 cursor-pointer transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Push status + Clean duplicate notifications bar */}
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-slate-600 min-w-0">
                    <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="truncate">
                      {pushPermission === 'granted'
                        ? 'Thông báo đẩy: Đã bật'
                        : pushPermission === 'denied'
                        ? 'Trình duyệt đang chặn Push'
                        : pushPermission === 'unsupported'
                        ? 'Không hỗ trợ Web Push'
                        : 'Chưa bật thông báo đẩy'}
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onCleanDuplicateNotifications && (
                      <button
                        type="button"
                        data-testid="clean-duplicate-notifs-btn"
                        disabled={cleaningDuplicates}
                        onClick={() => void handleCleanDuplicatesClick()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
                        title="Gộp và xóa các thông báo bị trùng lặp"
                      >
                        <span>
                          {cleaningDuplicates
                            ? 'Đang dọn...'
                            : cleanFeedback ?? '🧹 Dọn thông báo trùng'}
                        </span>
                      </button>
                    )}
                    {pushPermission === 'default' && (
                      <button
                        type="button"
                        disabled={requestingPush}
                        onClick={() => void handleEnableDevicePush()}
                        className="px-2 py-1 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer shrink-0"
                      >
                        Bật ngay
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto p-2.5 space-y-2">
                  {visibleNotifs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Chưa có thông báo mới.
                    </div>
                  ) : (
                    visibleNotifs.map((n) => {
                      const handleOpenNotif = () => {
                        setShowNotifMenu(false);
                        if (!n.read) {
                          onMarkNotificationRead(n.id);
                        }
                        if (onSelectNotification) {
                          onSelectNotification(n);
                        } else if (n.projectId) {
                          onSelectProjectFromNotification(n.projectId);
                        }
                      };
                      return (
                        <div
                          key={n.id}
                          onClick={handleOpenNotif}
                          className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                            n.read
                              ? 'bg-white/80 border-[#cbd5e1] opacity-75 hover:bg-white'
                              : 'bg-white border-blue-300 shadow-xs hover:border-blue-400'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <span className="w-8 h-8 rounded-lg bg-[#f1f5f9] border border-[#cbd5e1] flex items-center justify-center shrink-0">
                              {n.type === 'danger' ? (
                                <AlertTriangle className="w-4 h-4 text-rose-600" />
                              ) : n.type === 'warning' ? (
                                <AlertTriangle className="w-4 h-4 text-amber-600" />
                              ) : n.type === 'success' ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Info className="w-4 h-4 text-[#3b4b72]" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-extrabold text-slate-900 truncate">
                                {n.title}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                {n.message}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenNotif();
                            }}
                            className="relative shrink-0 px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                          >
                            Mở
                            {!n.read && (
                              <span
                                aria-label="Chưa đọc"
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-600 border border-white"
                              />
                            )}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Self-service Electronic Signature button */}
          {onOpenMySignature && (
            <button
              type="button"
              data-testid="header-my-signature-btn"
              onClick={onOpenMySignature}
              aria-label="Mẫu chữ ký điện tử"
              title={
                currentUser.signatureUrl
                  ? 'Xem / cập nhật chữ ký điện tử'
                  : 'Tải lên chữ ký điện tử'
              }
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-2.5 sm:px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                currentUser.signatureUrl
                  ? 'border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 shadow-[0_2px_0_#a7f3d0]'
                  : 'hud-btn-neutral'
              }`}
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Chữ ký</span>
            </button>
          )}

          {/* Self-service Change Password button */}
          <button
            type="button"
            onClick={onOpenChangePassword}
            aria-label="Đổi mật khẩu"
            title="Đổi mật khẩu"
            className="inline-flex items-center gap-1.5 min-h-[42px] px-2.5 sm:px-3 py-2 rounded-xl hud-btn-neutral text-xs font-bold cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="hidden sm:inline">Đổi mật khẩu</span>
          </button>

          {/* Active Account Info & Logout */}
          <div className="flex items-center gap-2 pl-1.5 sm:pl-2.5 border-l border-white/20">
            <div className="hidden md:block text-right">
              <p className="text-xs font-extrabold text-white whitespace-nowrap">
                {currentUser.role === 'SUPER_ADMIN'
                  ? 'Giám đốc'
                  : currentUser.role === 'PROJECT_DIRECTOR'
                  ? 'Giám đốc Dự án'
                  : currentUser.role === 'PM'
                  ? 'PM'
                  : currentUser.role === 'SITE_SUPERVISOR'
                  ? 'Giám sát'
                  : currentUser.role === 'PURCHASING'
                  ? 'Purchasing'
                  : currentUser.role === 'ACCOUNTANT'
                  ? 'Kế toán'
                  : getRoleShortLabel(currentUser.role)}
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hud-btn-neutral cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Subtle Push Notification Activation Bar (only when permission === 'default') */}
      {pushPermission === 'default' && !pushBannerDismissed && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-950 min-w-0 font-semibold">
            <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">Bật thông báo đẩy nhận cảnh báo tức thời</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={requestingPush}
              onClick={() => void handleEnableDevicePush()}
              className="px-3 py-1 rounded-lg hud-btn-slate text-[11px] font-bold cursor-pointer"
            >
              {requestingPush ? 'Đang bật...' : 'Bật thông báo'}
            </button>
            <button
              type="button"
              onClick={() => setPushBannerDismissed(true)}
              aria-label="Ẩn thanh bật thông báo đẩy"
              className="p-1 rounded-lg text-amber-800 hover:bg-amber-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
