import React from 'react';
import { AlertTriangle, ArrowDownRight, ShieldAlert } from 'lucide-react';
import { TabAlertItem } from '../utils/projectAlerts';

interface TabAlertBannerProps {
  alerts: TabAlertItem[];
  onJumpToAlert: (alert: TabAlertItem) => void;
}

export function scrollToAndHighlightDomId(targetDomId: string): void {
  if (typeof document === 'undefined') return;
  const run = () => {
    let el = document.getElementById(targetDomId);
    if (!el || el.offsetParent === null) {
      const mobileEl = document.getElementById(`${targetDomId}-mobile`);
      if (mobileEl && mobileEl.offsetParent !== null) {
        el = mobileEl;
      }
    }
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('nikkoh-scroll-highlight');
    // Trigger reflow to restart animation reliably
    void el.offsetWidth;
    el.classList.add('nikkoh-scroll-highlight');
    window.setTimeout(() => {
      el?.classList.remove('nikkoh-scroll-highlight');
    }, 2600);
  };
  // Allow sub-tab switches to render before scrolling
  window.setTimeout(run, 80);
}

export const TabAlertBanner: React.FC<TabAlertBannerProps> = ({
  alerts,
  onJumpToAlert,
}) => {
  if (alerts.length === 0) return null;

  const hasDanger = alerts.some((a) => a.severity === 'danger');

  return (
    <div
      className={`rounded-xl border p-3.5 ${
        hasDanger
          ? 'border-rose-200 bg-rose-50/80'
          : 'border-amber-200 bg-amber-50/80'
      }`}
      role="region"
      aria-label="Cảnh báo trực tiếp trong tab"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          {hasDanger ? (
            <ShieldAlert className="h-4 w-4 text-rose-700 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
          )}
          <span
            className={`text-xs font-bold uppercase tracking-wider ${
              hasDanger ? 'text-rose-800' : 'text-amber-900'
            }`}
          >
            Cảnh báo cần xử lý ngay ({alerts.length})
          </span>
        </div>
      </div>

      <div className="space-y-2">
        {alerts.map((alert) => {
          const isDanger = alert.severity === 'danger';
          return (
            <div
              key={alert.id}
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border px-3 py-2 bg-white/95 ${
                isDanger ? 'border-rose-200' : 'border-amber-200'
              }`}
            >
              <div className="min-w-0">
                <div
                  className={`text-xs font-bold ${
                    isDanger ? 'text-rose-800' : 'text-amber-900'
                  }`}
                >
                  {alert.title}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5 truncate sm:whitespace-normal">
                  {alert.detail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onJumpToAlert(alert)}
                className={`inline-flex items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold shrink-0 transition-colors min-h-[36px] ${
                  isDanger
                    ? 'bg-rose-700 text-white hover:bg-rose-800'
                    : 'bg-amber-600 text-white hover:bg-amber-700'
                }`}
              >
                Đi tới xử lý
                <ArrowDownRight className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
