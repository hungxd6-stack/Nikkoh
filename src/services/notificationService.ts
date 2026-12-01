import { AppNotification, UserAccount } from '../types/nikkoh';
import { insertThongBaoDirect } from './nikkohStore';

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

export function resolveNotificationRecipientEmails(
  notif: Pick<AppNotification, 'targetRoles' | 'targetUserIds'>,
  allUsers: UserAccount[]
): string[] {
  const activeUsers = allUsers.filter((u) => u.status === 'ACTIVE');
  const matched = activeUsers.filter((u) => isNotificationTargetedToUser(notif, u));
  const emails = matched
    .map((u) => u.email?.trim().toLowerCase())
    .filter((e): e is string => Boolean(e && e.includes('@')));
  return Array.from(new Set(emails));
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
    const sysNotif = new Notification(`Nikkoh ERP · ${notif.title}`, {
      body: notif.message,
      tag: notif.id,
      silent: false,
    });
    sysNotif.onclick = () => {
      window.focus();
      sysNotif.close();
    };
    playNotificationChime();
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
  const enriched: AppNotification = {
    ...notif,
    pushedToDevice,
    emailStatus: emailResult.status,
    emailRecipients: emailResult.recipients,
  };

  await insertThongBaoDirect(enriched);
  return enriched;
}
