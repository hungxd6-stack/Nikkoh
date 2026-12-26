import React from 'react';
import { TabAlertItem } from '../utils/projectAlerts';

interface TabAlertBannerProps {
  alerts: TabAlertItem[];
  onJumpToAlert: (alert: TabAlertItem) => void;
}

export function scrollToAndHighlightDomId(
  targetDomId: string,
  fallbackDomId?: string
): void {
  if (typeof document === 'undefined') return;
  let attempts = 0;
  const run = () => {
    let el = document.getElementById(targetDomId);
    if (!el || el.offsetParent === null) {
      const mobileEl =
        document.getElementById(`${targetDomId}-mobile`) ??
        (fallbackDomId ? document.getElementById(fallbackDomId) : null);
      if (mobileEl && mobileEl.offsetParent !== null) {
        el = mobileEl;
      }
    }
    if (!el) {
      if (attempts < 4) {
        attempts += 1;
        window.setTimeout(run, 120);
      }
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('nikkoh-scroll-highlight');
    // Trigger reflow to restart animation reliably
    void el.offsetWidth;
    el.classList.add('nikkoh-scroll-highlight');
    window.setTimeout(() => {
      el?.classList.remove('nikkoh-scroll-highlight');
    }, 3100);
  };
  // Allow tab & sub-tab switches to render before scrolling
  window.setTimeout(run, 100);
}

/**
 * Gỡ bỏ khung cảnh báo đỏ khổ lớn ở đầu các tab;
 * chỉ giữ huy hiệu số hình tròn màu đỏ trên thanh điều hướng tab.
 */
export const TabAlertBanner: React.FC<TabAlertBannerProps> = () => null;
