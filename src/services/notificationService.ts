import { AppNotification, RoleId, UserAccount } from '../types/nikkoh';
import {
  isSuperAdminEmailAlias,
  SUPER_ADMIN_EMAIL_ALIASES,
} from '../utils/accounts';
import {
  fetchUsersForZaloNotify,
  insertThongBaoDirect,
  saveUserPushSubscriptionDirect,
} from './nikkohStore';
import {
  buildZaloNotifyRequest,
  summarizeZaloResult,
  type ZaloNotifyResult,
} from '../utils/zaloNotify';

export const DEFAULT_NOTIF_DEDUP_WINDOW_MS = 60_000;

export function buildNotificationContentKey(
  notif: Pick<AppNotification, 'title' | 'message' | 'projectId'>
): string {
  const pid = (notif.projectId ?? '').trim().toLowerCase();
  const title = (notif.title ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const message = (notif.message ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${pid}::${title}::${message}`;
}

export function parseNotificationTimestampMs(createdAt?: string): number {
  if (!createdAt) return 0;
  const ms = Date.parse(createdAt);
  return Number.isFinite(ms) ? ms : 0;
}

export function hasMatchingRecentNotification(
  list: AppNotification[],
  candidate: Pick<AppNotification, 'id' | 'title' | 'message' | 'projectId' | 'createdAt'>,
  windowMs: number = DEFAULT_NOTIF_DEDUP_WINDOW_MS
): boolean {
  const candKey = buildNotificationContentKey(candidate);
  const candTs = parseNotificationTimestampMs(candidate.createdAt) || Date.now();
  return list.some((item) => {
    if (item.id === candidate.id) return true;
    if (buildNotificationContentKey(item) !== candKey) return false;
    if (!Number.isFinite(windowMs)) return true;
    const itemTs = parseNotificationTimestampMs(item.createdAt);
    if (itemTs === 0) return true;
    return Math.abs(candTs - itemTs) <= windowMs;
  });
}

export function deduplicateNotificationsList(
  list: AppNotification[],
  windowMs: number = DEFAULT_NOTIF_DEDUP_WINDOW_MS
): { cleaned: AppNotification[]; duplicateIds: string[] } {
  const byId = new Map<string, AppNotification>();
  for (const n of list) {
    if (!n || !n.id) continue;
    const existing = byId.get(n.id);
    if (existing) {
      byId.set(n.id, {
        ...existing,
        ...n,
        targetTab: n.targetTab ?? existing.targetTab,
        targetEntityId: n.targetEntityId ?? existing.targetEntityId,
        targetSubTab: n.targetSubTab ?? existing.targetSubTab,
        read: Boolean(existing.read || n.read),
      });
    } else {
      byId.set(n.id, n);
    }
  }

  const sorted = Array.from(byId.values()).sort((a, b) => {
    const diff =
      parseNotificationTimestampMs(b.createdAt) -
      parseNotificationTimestampMs(a.createdAt);
    if (diff !== 0) return diff;
    return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
  });

  const keptByKey = new Map<string, AppNotification[]>();
  const cleaned: AppNotification[] = [];
  const duplicateIds: string[] = [];

  for (const item of sorted) {
    const key = buildNotificationContentKey(item);
    const ts = parseNotificationTimestampMs(item.createdAt);
    const bucket = keptByKey.get(key) ?? [];

    const match = bucket.find((kept) => {
      if (!Number.isFinite(windowMs)) return true;
      const keptTs = parseNotificationTimestampMs(kept.createdAt);
      if (keptTs === 0 || ts === 0) return true;
      return Math.abs(keptTs - ts) <= windowMs;
    });

    if (match) {
      match.read = Boolean(match.read || item.read);
      if (!match.targetTab && item.targetTab) match.targetTab = item.targetTab;
      if (!match.targetEntityId && item.targetEntityId) {
        match.targetEntityId = item.targetEntityId;
      }
      if (!match.targetSubTab && item.targetSubTab) {
        match.targetSubTab = item.targetSubTab;
      }
      duplicateIds.push(item.id);
      continue;
    }

    const copy: AppNotification = { ...item };
    cleaned.push(copy);
    bucket.push(copy);
    keptByKey.set(key, bucket);
  }

  return { cleaned, duplicateIds };
}

export type BrowserPushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function getBrowserNotificationPermission(): BrowserPushPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserPushPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export function isIosSafariNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  if (!isIos) return false;
  const isStandaloneNav = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone
  );
  const isStandaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return !isStandaloneNav && !isStandaloneMedia;
}

export function triggerDeviceVibration(pattern: number | number[] = [200, 100, 200]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Some browsers restrict vibration without prior user gesture
  }
}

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

/**
 * Tự động làm mới đăng ký Web Push (Auto Re-subscribe) khi người dùng mở lại App trên điện thoại/máy tính
 * và đồng bộ `push_subscription` mới nhất lên bảng `nhan_su` trên Supabase.
 */
export async function syncWebPushSubscription(
  userId: string
): Promise<{ ok: boolean; endpoint?: string }> {
  if (
    !userId ||
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator)
  ) {
    return { ok: false };
  }

  try {
    let registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }
    const readyReg = await navigator.serviceWorker.ready.catch(() => registration);
    const activeReg = readyReg ?? registration;
    if (!activeReg || !('pushManager' in activeReg)) {
      return { ok: false };
    }

    let sub = await activeReg.pushManager.getSubscription();
    const vapidKey = (
      import.meta.env?.VITE_VAPID_PUBLIC_KEY as string | undefined
    )?.trim();

    if (!sub && vapidKey) {
      try {
        sub = await activeReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
      } catch {
        // Browser may reject if VAPID key format is invalid or offline
      }
    }

    if (!sub) {
      return { ok: false };
    }

    const subJson = sub.toJSON();
    await saveUserPushSubscriptionDirect(userId, subJson);
    try {
      localStorage.setItem(
        `nikkoh_push_sub_${userId}`,
        JSON.stringify({ endpoint: sub.endpoint, syncedAt: new Date().toISOString() })
      );
    } catch {
      // Ignore storage quota errors
    }
    return { ok: true, endpoint: sub.endpoint };
  } catch {
    return { ok: false };
  }
}

export function playNotificationChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(988, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Audio playback may be blocked prior to user interaction
  }
}

export function isNotificationTargetedToUser(
  notif: Pick<AppNotification, 'targetRoles' | 'targetUserIds'>,
  user: Pick<UserAccount, 'id' | 'role'> | null
): boolean {
  if (!user) return false;
  if (notif.targetUserIds && notif.targetUserIds.length > 0) {
    return notif.targetUserIds.includes(user.id);
  }
  return notif.targetRoles.includes(user.role);
}

/**
 * Chuẩn hóa & khử trùng tuyệt đối danh sách người nhận (`targetRoles`, `targetUserIds`) theo `user.id` duy nhất
 * trước khi đẩy lên Supabase `thong_bao` / Push / Email.
 */
export function normalizeAndDeduplicateNotificationRecipients(
  notif: AppNotification,
  allUsers: UserAccount[]
): AppNotification {
  const uniqueRoles: RoleId[] = Array.from(
    new Set((notif.targetRoles ?? []).filter((r): r is RoleId => Boolean(r)))
  );

  const rawIds = (notif.targetUserIds ?? []).filter((id): id is string =>
    Boolean(id && id.trim())
  );
  if (rawIds.length === 0) {
    return {
      ...notif,
      targetRoles: uniqueRoles,
      targetUserIds: undefined,
    };
  }

  const usersById = new Map<string, UserAccount>();
  for (const u of allUsers) {
    usersById.set(u.id, u);
  }

  // Deduplicate strictly by unique user.id & collapse any duplicate Director alias profiles
  const seenIds = new Set<string>();
  let includedDirectorAlias = false;
  const dedupedIds: string[] = [];

  for (const id of rawIds) {
    const cleanId = id.trim();
    if (seenIds.has(cleanId)) continue;
    const acc = usersById.get(cleanId);
    if (acc && acc.role === 'SUPER_ADMIN' && isSuperAdminEmailAlias(acc.email || '')) {
      if (includedDirectorAlias) continue;
      includedDirectorAlias = true;
    }
    seenIds.add(cleanId);
    dedupedIds.push(cleanId);
  }

  return {
    ...notif,
    targetRoles: uniqueRoles,
    targetUserIds: dedupedIds.length > 0 ? dedupedIds : undefined,
  };
}

export function resolveUniqueNotificationRecipientUserIds(
  notif: Pick<AppNotification, 'targetRoles' | 'targetUserIds'>,
  allUsers: UserAccount[]
): string[] {
  const activeUsers = allUsers.filter((u) => u.status === 'ACTIVE');
  const matched = activeUsers.filter((u) => isNotificationTargetedToUser(notif, u));

  const seenIds = new Set<string>();
  let includedDirectorAlias = false;
  const uniqueIds: string[] = [];

  for (const u of matched) {
    if (seenIds.has(u.id)) continue;
    if (u.role === 'SUPER_ADMIN' && isSuperAdminEmailAlias(u.email || '')) {
      if (includedDirectorAlias) continue;
      includedDirectorAlias = true;
    }
    seenIds.add(u.id);
    uniqueIds.push(u.id);
  }

  return uniqueIds;
}

export function resolveNotificationRecipientEmails(
  notif: Pick<AppNotification, 'targetRoles' | 'targetUserIds'>,
  allUsers: UserAccount[]
): string[] {
  const uniqueUserIds = new Set(
    resolveUniqueNotificationRecipientUserIds(notif, allUsers)
  );
  const uniqueEmails = new Set<string>();
  let hasDirectorAliasEmail = false;

  for (const u of allUsers) {
    if (!uniqueUserIds.has(u.id)) continue;
    const email = u.email?.trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    if ((SUPER_ADMIN_EMAIL_ALIASES as readonly string[]).includes(email)) {
      if (hasDirectorAliasEmail) continue;
      hasDirectorAliasEmail = true;
    }
    uniqueEmails.add(email);
  }

  return Array.from(uniqueEmails);
}

export function triggerDevicePushNotification(
  notif: AppNotification
): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  try {
    // Trên điện thoại Android/iOS PWA, ưu tiên hiển thị qua ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration('/')
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(`Nikkoh ERP · ${notif.title}`, {
              body: notif.message,
              tag: notif.id,
              icon: '/logo-nikkoh.png',
              badge: '/logo-nikkoh.png',
              data: { url: '/' },
            });
          }
          const sysNotif = new Notification(`Nikkoh ERP · ${notif.title}`, {
            body: notif.message,
            tag: notif.id,
            silent: false,
          });
          sysNotif.onclick = () => {
            window.focus();
            sysNotif.close();
          };
          return undefined;
        })
        .catch(() => {
          try {
            const sysNotif = new Notification(`Nikkoh ERP · ${notif.title}`, {
              body: notif.message,
              tag: notif.id,
              silent: false,
            });
            sysNotif.onclick = () => {
              window.focus();
              sysNotif.close();
            };
          } catch {
            // Mobile browsers block direct Notification constructor without SW
          }
        });
    } else {
      const sysNotif = new Notification(`Nikkoh ERP · ${notif.title}`, {
        body: notif.message,
        tag: notif.id,
        silent: false,
      });
      sysNotif.onclick = () => {
        window.focus();
        sysNotif.close();
      };
    }
    playNotificationChime();
    triggerDeviceVibration();
    return true;
  } catch {
    return false;
  }
}

export interface EmailDispatchResult {
  status: 'SENT' | 'FALLBACK_LOGGED' | 'NOT_CONFIGURED';
  recipients: string[];
}

export async function dispatchEmailNotification(
  notif: AppNotification,
  recipients: string[]
): Promise<EmailDispatchResult> {
  if (recipients.length === 0) {
    return { status: 'NOT_CONFIGURED', recipients: [] };
  }

  const webhookUrl = (
    import.meta.env?.VITE_EMAIL_WEBHOOK_URL as string | undefined
  )?.trim();
  const resendApiKey = (
    import.meta.env?.VITE_RESEND_API_KEY as string | undefined
  )?.trim();

  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipients,
          subject: `[Nikkoh ERP] ${notif.title}`,
          text: notif.message,
          type: notif.type,
          projectId: notif.projectId ?? null,
          createdAt: notif.createdAt,
        }),
      });
      if (res.ok) {
        return { status: 'SENT', recipients };
      }
    } catch {
      // Fall through to fallback log
    }
  } else if (resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: 'Nikkoh ERP <notifications@nikkoh.vn>',
          to: recipients,
          subject: `[Nikkoh ERP] ${notif.title}`,
          text: `${notif.title}\n\n${notif.message}\n\nThời gian: ${notif.createdAt}`,
        }),
      });
      if (res.ok) {
        return { status: 'SENT', recipients };
      }
    } catch {
      // Browser CORS or network fallback
    }
  }

  return { status: 'FALLBACK_LOGGED', recipients };
}

export async function dispatchZaloWorkNotification(
  notif: AppNotification,
  allUsers: UserAccount[]
): Promise<ZaloNotifyResult | null> {
  if (typeof window === 'undefined') return null;
  try {
    const users = allUsers.length > 0 ? allUsers : await fetchUsersForZaloNotify();
    const payload = buildZaloNotifyRequest(notif, users, window.location.origin);
    const res = await fetch('/api/zalo-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => null)) as ZaloNotifyResult | null;
    if (!json || typeof json.status !== 'string') {
      return {
        status: 'FALLBACK_LOGGED',
        personalSent: 0,
        groupSent: 0,
        skipped: payload.recipients.length,
        attempts: [],
        preview: { personal: [], group: '' },
      };
    }
    return json;
  } catch {
    return {
      status: 'FALLBACK_LOGGED',
      personalSent: 0,
      groupSent: 0,
      skipped: 0,
      attempts: [],
      preview: { personal: [], group: '' },
    };
  }
}

export async function emitSystemNotification(
  notif: AppNotification,
  allUsers: UserAccount[],
  currentUser: UserAccount | null
): Promise<AppNotification> {
  const recipients = resolveNotificationRecipientEmails(notif, allUsers);
  let pushedToDevice = false;

  if (currentUser && isNotificationTargetedToUser(notif, currentUser)) {
    pushedToDevice = triggerDevicePushNotification(notif);
  }

  const emailResult = await dispatchEmailNotification(notif, recipients);
  const zaloResult = await dispatchZaloWorkNotification(notif, allUsers);
  const enriched: AppNotification = {
    ...notif,
    pushedToDevice,
    emailStatus: emailResult.status,
    emailRecipients: emailResult.recipients,
    zaloStatus: zaloResult?.status,
    zaloDetail: zaloResult ? summarizeZaloResult(zaloResult) : undefined,
  };

  await insertThongBaoDirect(enriched);
  return enriched;
}
