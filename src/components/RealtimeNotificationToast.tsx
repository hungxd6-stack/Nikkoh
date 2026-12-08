import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react';
import { AppNotification } from '../types/nikkoh';

interface RealtimeNotificationToastProps {
  notification: AppNotification | null;
  onDismiss: () => void;
  onOpen: (notif: AppNotification) => void;
  durationMs?: number;
}

export const RealtimeNotificationToast: React.FC<RealtimeNotificationToastProps> = ({
  notification,
  onDismiss,
  onOpen,
  durationMs = 8000,
}) => {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!notification || paused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [notification, paused, durationMs, onDismiss]);

  if (!notification) return null;

  const accentClasses =
    notification.type === 'danger'
      ? 'border-red-300 bg-red-50/95 text-red-950'
      : notification.type === 'warning'
      ? 'border-amber-300 bg-amber-50/95 text-amber-950'
      : notification.type === 'success'
      ? 'border-emerald-300 bg-emerald-50/95 text-emerald-950'
      : 'border-slate-300 bg-white/95 text-slate-900';

  const Icon =
    notification.type === 'danger'
      ? AlertTriangle
      : notification.type === 'warning'
      ? BellRing
      : notification.type === 'success'
      ? CheckCircle2
      : Info;

  const iconColor =
    notification.type === 'danger'
      ? 'text-red-600'
      : notification.type === 'warning'
      ? 'text-amber-600'
      : notification.type === 'success'
      ? 'text-emerald-600'
      : 'text-slate-700';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="realtime-notification-toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="no-print fixed top-3 left-1/2 -translate-x-1/2 z-[60] w-[calc(100vw-1.25rem)] max-w-lg transition-all duration-300"
    >
      <div
        className={`rounded-xl border shadow-2xl backdrop-blur-sm overflow-hidden flex items-stretch ${accentClasses}`}
      >
        <button
          type="button"
          onClick={() => onOpen(notification)}
          className="flex-1 min-w-0 text-left px-3.5 py-3 flex items-start gap-3 hover:opacity-90 cursor-pointer"
        >
          <span className="mt-0.5 shrink-0">
            <Icon className={`w-5 h-5 ${iconColor}`} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-70">
                Thông báo mới
              </span>
              {notification.projectId && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold underline opacity-80">
                  Mở ngay
                  <ArrowUpRight className="w-3 h-3" />
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm font-bold leading-snug line-clamp-1 mt-0.5">
              {notification.title}
            </p>
            <p className="text-xs opacity-85 leading-snug line-clamp-2 mt-0.5">
              {notification.message}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Đóng thông báo nổi"
          data-testid="dismiss-realtime-toast-btn"
          className="px-3 flex items-center justify-center border-l border-black/10 opacity-65 hover:opacity-100 hover:bg-black/5 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
