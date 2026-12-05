import React from 'react';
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

/**
 * Gỡ bỏ khung cảnh báo đỏ khổ lớn ở đầu các tab;
 * chỉ giữ huy hiệu số hình tròn màu đỏ trên thanh điều hướng tab.
 */
export const TabAlertBanner: React.FC<TabAlertBannerProps> = () => null;
