import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Info,
  KeyRound,
  LogOut,
  Users,
} from 'lucide-react';
import { AppNotification, UserAccount } from '../types/nikkoh';
import { getRoleLabel, getRoleShortLabel } from '../utils/formatters';
import { NikkohLogo } from './NikkohLogo';

interface HeaderRoleSwitcherProps {
  currentUser: UserAccount;
  users: UserAccount[];
  breadcrumb: string;
  notifications: AppNotification[];
  companyLogoUrl?: string;
  onSelectUserId: (userId: string) => void;
  onMarkNotificationRead: (id: string) => void;
  onSelectProjectFromNotification: (projectId: string) => void;
  onOpenChangePassword: () => void;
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
  onSelectProjectFromNotification,
  onOpenChangePassword,
  onLogout,
}) => {
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const activeUsers = users.filter((u) => u.status === 'ACTIVE');

  const visibleNotifs = notifications.filter((n) => {
    if (n.targetUserIds && n.targetUserIds.length > 0) {
      return n.targetUserIds.includes(currentUser.id);
    }
    return n.targetRoles.includes(currentUser.role);
  });
  const unreadCount = visibleNotifs.filter((n) => !n.read).length;

  return (
    <header className="no-print h-16 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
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

      {/* Zone 2 & 3: Active Staff Switcher (only Super Admin when real staff exist) + Notifs + Change Password + Logout */}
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
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowNotifMenu((prev) => !prev)}
            aria-label="Thông báo hệ thống"
            className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular">
                {unreadCount}
              </span>
            )}
          </button>

          {showNotifMenu && (
            <div className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  Thông báo ({visibleNotifs.length})
                </span>
                <span className="text-xs text-slate-500">{getRoleLabel(currentUser.role)}</span>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {visibleNotifs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Chưa có thông báo mới cho vai trò này.
                  </div>
                ) : (
                  visibleNotifs.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        onMarkNotificationRead(n.id);
                        if (n.projectId) {
                          onSelectProjectFromNotification(n.projectId);
                        }
                        setShowNotifMenu(false);
                      }}
                      className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors flex items-start gap-3 cursor-pointer ${
                        n.read ? 'opacity-70' : 'bg-amber-50/30'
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
                        <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{n.message}</p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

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
  );
};
