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
  Mail,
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
      <header className="h-16 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        {/* Zone 1: Official Header Logo (visible on compact/desktop) + Breadcrumb */}
        <div className="min-w-0 flex-1 flex items-center gap-3 text-xs sm:text-sm">
          <div className="hidden md:flex lg:hidden items-center shrink-0">
            <NikkohLogo variant="dark" size="xs" layout="inline" customLogoUrl={companyLogoUrl} />
          </div>
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <NikkohLogo variant="dark" size="xs" layout="inline" customLogoUrl={companyLogoUrl} />
            <span className="text-slate-300">/</span>
          </div>
          <span className="font-semibold text-slate-900 truncate">{breadcrumb}</span>
        </div>

        {/* Zone 2 & 3: Active Staff Switcher + Notifs + Change Password + Logout */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {currentUser.role === 'SUPER_ADMIN' && activeUsers.length > 1 && (
            <div className="hidden xl:flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
              <Users className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <div className="relative">
                <select
                  id="member-switcher-select"
                  aria-label="Chuyển xem góc nhìn nhân sự đang hoạt động"
                  value={currentUser.id}
                  onChange={(e) => onSelectUserId(e.target.value)}
                  className="appearance-none bg-transparent pr-5 pl-0.5 py-0.5 text-xs font-medium text-slate-800 focus:outline-none cursor-pointer max-w-[180px] truncate"
                >
                  {activeUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({getRoleShortLabel(u.role)})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 pointer-events-none absolute right-0 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          )}

          {/* Notifications Popover */}
          <div className="relative" ref={notifContainerRef}>
            <button
              type="button"
              onClick={() => setShowNotifMenu((prev) => !prev)}
              aria-label="Thông báo hệ thống"
              aria-expanded={showNotifMenu}
              aria-haspopup="dialog"
              data-testid="notification-bell-btn"
              className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span
                  data-testid="notification-unread-badge"
                  className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular"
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
                className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900">
                        Thông báo ({visibleNotifs.length})
                      </span>
                      {unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 text-[10px] font-bold font-mono-tabular">
                          {unreadCount} mới
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {getRoleLabel(currentUser.role)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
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
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 cursor-pointer whitespace-nowrap transition-colors"
                        title="Đánh dấu toàn bộ thông báo đang hiển thị là đã đọc"
                      >
                        <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Đánh dấu tất cả đã đọc</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="close-notif-menu-btn"
                      onClick={() => setShowNotifMenu(false)}
                      aria-label="Đóng hộp thoại thông báo"
                      title="Đóng (Esc)"
                      className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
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

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {visibleNotifs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Chưa có thông báo mới cho vai trò này.
                    </div>
                  ) : (
                    visibleNotifs.map((n) => {
                      const recipientCount = n.emailRecipients?.length ?? 0;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setShowNotifMenu(false);
                            if (!n.read) {
                              onMarkNotificationRead(n.id);
                            }
                            if (onSelectNotification) {
                              onSelectNotification(n);
                            } else if (n.projectId) {
                              onSelectProjectFromNotification(n.projectId);
                            }
                          }}
                          className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors flex items-start gap-3 cursor-pointer ${
                            n.read ? 'opacity-70' : 'bg-amber-50/40'
                          }`}
                        >
                          {n.type === 'danger' ? (
                            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          ) : n.type === 'warning' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          ) : n.type === 'success' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <Info className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                              {!n.read && (
                                <span
                                  aria-label="Chưa đọc"
                                  className="w-2 h-2 rounded-full bg-red-500 shrink-0 mt-1"
                                />
                              )}
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                              {n.message}
                            </p>
                            {(n.emailStatus || n.pushedToDevice) && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                                {n.emailStatus === 'SENT' && (
                                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                    <Mail className="w-3 h-3" />
                                    Email đã gửi ({recipientCount} người)
                                  </span>
                                )}
                                {n.emailStatus === 'FALLBACK_LOGGED' && recipientCount > 0 && (
                                  <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                    <Mail className="w-3 h-3 text-amber-600" />
                                    Email ghi nhận ({recipientCount} người)
                                  </span>
                                )}
                                {n.pushedToDevice && (
                                  <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                                    <BellRing className="w-3 h-3" />
                                    Đã đẩy thiết bị
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </button>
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
                  ? 'Xem / cập nhật mẫu chữ ký điện tử cá nhân (PO & ĐNTT)'
                  : 'Tải lên mẫu chữ ký điện tử cá nhân (PO & ĐNTT)'
              }
              className={`inline-flex items-center gap-1.5 min-h-[44px] px-2.5 sm:px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                currentUser.signatureUrl
                  ? 'border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 hover:bg-slate-50 text-slate-700'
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
            title="Đổi mật khẩu cá nhân"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span className="hidden sm:inline">Đổi mật khẩu</span>
          </button>

          {/* Active Account Info & Logout */}
          <div className="flex items-center gap-2 pl-1.5 sm:pl-2.5 border-l border-slate-200">
            <div className="hidden md:block text-right">
              <p className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                {currentUser.name}
              </p>
              <p className="text-[11px] text-slate-500 whitespace-nowrap">
                {currentUser.position || getRoleShortLabel(currentUser.role)}
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Subtle Push Notification Activation Bar (only when permission === 'default') */}
      {pushPermission === 'default' && !pushBannerDismissed && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-950 min-w-0">
            <BellRing className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="truncate sm:whitespace-normal">
              Nhận cảnh báo tức thời khi có nhiệm vụ mới 24h, duyệt chi Form KT-02 hoặc trễ tiến độ vật tư.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={requestingPush}
              onClick={() => void handleEnableDevicePush()}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer min-h-[34px]"
            >
              {requestingPush ? 'Đang kích hoạt...' : 'Bật thông báo đẩy trên thiết bị'}
            </button>
            <button
              type="button"
              onClick={() => setPushBannerDismissed(true)}
              aria-label="Ẩn thanh bật thông báo đẩy"
              className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
