import type { RoleId } from '../types/nikkoh';
import { saveUserPushSubscriptionDirect } from '../services/nikkohStore';
import {
  type BrowserPushPermission,
  getBrowserNotificationPermission,
  isIosSafariNonStandalone,
  requestBrowserNotificationPermission,
} from '../services/notificationService';

export interface MobilePushSubscribeResult {
  ok: boolean;
  permission: BrowserPushPermission;
  endpoint?: string;
  needsIosHomeScreen?: boolean;
  error?: string;
}

export interface PushAssigneePayload {
  userIds?: string[];
  targetRoles?: RoleId[];
  excludeUserId?: string;
  title: string;
  body: string;
  url?: string;
  badgeCount?: number;
  tag?: string;
}

const recentRemotePushKeys = new Map<string, number>();
let cachedServerVapidPublicKey: string | null | undefined;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function resolvePublicVapidKey(): Promise<string> {
  const envKey = (
    import.meta.env?.VITE_VAPID_PUBLIC_KEY as string | undefined
  )?.trim();
  if (envKey) return envKey;

  if (cachedServerVapidPublicKey !== undefined) {
    return cachedServerVapidPublicKey || '';
  }

  try {
    const res = await fetch('/api/send-push', { method: 'GET' });
    if (res.ok) {
      const json = (await res.json()) as { publicKey?: string | null };
      cachedServerVapidPublicKey =
        typeof json.publicKey === 'string' && json.publicKey.trim()
          ? json.publicKey.trim()
          : null;
      return cachedServerVapidPublicKey || '';
    }
  } catch {
    // Offline or endpoint unavailable
  }
  cachedServerVapidPublicKey = null;
  return '';
}

export function isStandalonePwaInstalled(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const navStandalone = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone
  );
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return navStandalone || mediaStandalone;
}

/**
 * Cập nhật số lượng đầu việc cần làm lên icon ứng dụng trên điện thoại (iOS/Android PWA & Desktop Dock)
 * chuẩn phong cách Zalo (`navigator.setAppBadge` / `navigator.clearAppBadge`).
 */
export function updateAppIconBadge(count: number): void {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    const normalized = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;

    try {
      const nav = navigator as Navigator & {
        setAppBadge?: (contents?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (normalized > 0 && typeof nav.setAppBadge === 'function') {
        void nav.setAppBadge(normalized).catch(() => {});
      } else if (normalized <= 0 && typeof nav.clearAppBadge === 'function') {
        void nav.clearAppBadge().catch(() => {});
      }
    } catch {
      // Ignore unsupported badge API
    }

    if ('serviceWorker' in navigator && navigator.serviceWorker?.controller) {
      try {
        navigator.serviceWorker.controller.postMessage({
          type: 'SET_APP_BADGE',
          count: normalized,
        });
      } catch {
        // Ignore postMessage failure
      }
    }
  } catch (err) {
    console.warn(err);
  }
}

/**
 * Đăng ký Service Worker `/sw.js`, xin quyền Notification, lấy PushSubscription
 * và lưu vào bảng `nhan_su` trên Supabase gắn với `userId` & `role`.
 */
export async function subscribeUserToPush(
  userId: string,
  role?: RoleId
): Promise<MobilePushSubscribeResult> {
  try {
    if (!userId || typeof window === 'undefined' || typeof navigator === 'undefined') {
      return { ok: false, permission: 'unsupported' };
    }

    if (isIosSafariNonStandalone()) {
      return {
        ok: false,
        permission: getBrowserNotificationPermission(),
        needsIosHomeScreen: true,
        error:
          'Trên iPhone/iPad: Bấm Chia sẻ ⬆️ → Thêm vào Màn hình chính để nhận thông báo như Zalo.',
      };
    }

    if (
      typeof Notification === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator)
    ) {
      return {
        ok: false,
        permission: 'unsupported',
        error: 'Trình duyệt hiện tại chưa hỗ trợ Web Push.',
      };
    }

    const permission = await requestBrowserNotificationPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        permission,
        error:
          permission === 'denied'
            ? 'Bạn đã chặn quyền thông báo trên trình duyệt. Vui lòng mở Cài đặt trang web để cấp lại quyền.'
            : 'Bạn chưa cấp quyền hiển thị thông báo.',
      };
    }

  try {
    let registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }
    const activeReg =
      (await navigator.serviceWorker.ready.catch(() => registration)) ?? registration;

    if (!activeReg || !('pushManager' in activeReg)) {
      return {
        ok: true,
        permission: 'granted',
        error: 'Thiết bị chỉ hỗ trợ thông báo cục bộ qua Service Worker.',
      };
    }

    let subscription = await activeReg.pushManager.getSubscription();
    const vapidPublicKey = await resolvePublicVapidKey();

    if (!subscription && vapidPublicKey) {
      try {
        subscription = await activeReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      } catch (err) {
        return {
          ok: false,
          permission: 'granted',
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tạo PushSubscription với VAPID Public Key hiện tại.',
        };
      }
    }

    if (subscription) {
      const subJson = subscription.toJSON();
      await saveUserPushSubscriptionDirect(userId, subJson);
      try {
        localStorage.setItem(
          `nikkoh_push_sub_${userId}`,
          JSON.stringify({
            endpoint: subscription.endpoint,
            role: role || null,
            syncedAt: new Date().toISOString(),
          })
        );
      } catch {
        // Ignore storage errors
      }
      return {
        ok: true,
        permission: 'granted',
        endpoint: subscription.endpoint,
      };
    }

    return {
      ok: true,
      permission: 'granted',
    };
  } catch (err) {
    return {
      ok: false,
      permission: getBrowserNotificationPermission(),
      error:
        err instanceof Error ? err.message : 'Lỗi khi đăng ký dịch vụ thông báo đẩy.',
    };
  }
  } catch (outerErr) {
    console.warn(outerErr);
    return {
      ok: false,
      permission: 'unsupported',
      error:
        outerErr instanceof Error
          ? outerErr.message
          : 'Lỗi khi đăng ký dịch vụ thông báo đẩy.',
    };
  }
}

/**
 * Gửi thông báo Web Push thật về điện thoại của người nhận việc qua `/api/send-push`.
 */
export async function sendPushToAssignee(
  payload: PushAssigneePayload
): Promise<void> {
  try {
    if (typeof window === 'undefined' || !payload) return;
    const userIds = Array.isArray(payload.userIds)
      ? payload.userIds.filter(Boolean)
      : [];
    const targetRoles = Array.isArray(payload.targetRoles)
      ? payload.targetRoles.filter(Boolean)
      : [];
    if (userIds.length === 0 && targetRoles.length === 0) return;

    const dedupKey = `${payload.title}::${payload.body}::${userIds.join(',')}::${targetRoles.join(',')}`;
    const now = Date.now();
    const prevTs = recentRemotePushKeys.get(dedupKey) ?? 0;
    if (now - prevTs < 15_000) return;
    recentRemotePushKeys.set(dedupKey, now);
    if (recentRemotePushKeys.size > 150) {
      for (const [k, ts] of recentRemotePushKeys.entries()) {
        if (now - ts > 60_000) recentRemotePushKeys.delete(k);
      }
    }

    await fetch('/api/send-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        userIds,
        targetRoles,
        excludeUserId: payload.excludeUserId,
        title: payload.title,
        body: payload.body,
        url: payload.url || '/',
        badgeCount: payload.badgeCount,
        tag: payload.tag,
      }),
    });
  } catch {
    // Non-blocking background push dispatch
  }
}
