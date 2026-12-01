import { AppNotification, RoleId, UserAccount } from '../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  isNotificationForUser,
  resolveNotificationRecipientEmails,
} from '../utils/tabAlerts';

const THONG_BAO_TABLE = 'thong_bao';

export interface ThongBaoRow {
  id: string;
  tieu_de: string;
  noi_dung: string;
  loai: AppNotification['type'];
  vai_tro_nhan: RoleId[];
  nhan_su_nhan: string[];
  du_an_id: string | null;
  da_doc: boolean;
  trang_thai_email: AppNotification['emailStatus'] | null;
  email_nguoi_nhan: string[];
  thoi_gian_gui_email: string | null;
  ghi_chu_email: string | null;
  ngay_tao: string;
}

function toThongBaoRow(n: AppNotification): ThongBaoRow {
  return {
    id: n.id,
    tieu_de: n.title,
    noi_dung: n.message,
    loai: n.type,
    vai_tro_nhan: n.targetRoles,
    nhan_su_nhan: n.targetUserIds ?? [],
    du_an_id: n.projectId ?? null,
    da_doc: Boolean(n.read),
    trang_thai_email: n.emailStatus ?? null,
    email_nguoi_nhan: n.emailRecipients ?? [],
    thoi_gian_gui_email: n.emailSentAt ?? null,
    ghi_chu_email: n.emailNote ?? null,
    ngay_tao: n.createdAt,
  };
}

export function parseThongBaoRow(r: ThongBaoRow): AppNotification {
  return {
    id: r.id,
    title: r.tieu_de,
    message: r.noi_dung,
    type: r.loai ?? 'info',
    targetRoles: Array.isArray(r.vai_tro_nhan) ? r.vai_tro_nhan : [],
    targetUserIds:
      Array.isArray(r.nhan_su_nhan) && r.nhan_su_nhan.length > 0 ? r.nhan_su_nhan : undefined,
    projectId: r.du_an_id ?? undefined,
    read: Boolean(r.da_doc),
    emailStatus: r.trang_thai_email ?? undefined,
    emailRecipients: Array.isArray(r.email_nguoi_nhan) ? r.email_nguoi_nhan : undefined,
    emailSentAt: r.thoi_gian_gui_email ?? undefined,
    emailNote: r.ghi_chu_email ?? undefined,
    createdAt: r.ngay_tao,
  };
}

export function getWebPushPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestWebPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export function playSubtleNotificationChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration);
    };

    playTone(587.33, 0, 0.14); // D5
    playTone(880, 0.1, 0.22); // A5
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore autoplay restriction or unsupported browser Web Audio errors
  }
}

export function triggerDevicePushNotification(notif: AppNotification): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  playSubtleNotificationChime();

  try {
    const options: NotificationOptions = {
      body: notif.message,
      tag: notif.id,
      silent: false,
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(`Nikkoh ERP · ${notif.title}`, options);
          }
          new Notification(`Nikkoh ERP · ${notif.title}`, options);
          return undefined;
        })
        .catch(() => {
          try {
            new Notification(`Nikkoh ERP · ${notif.title}`, options);
          } catch {
            // Fallback failed safely
          }
        });
      return true;
    }

    new Notification(`Nikkoh ERP · ${notif.title}`, options);
    return true;
  } catch {
    return false;
  }
}

export interface EmailDispatchResult {
  emailStatus: 'SENT' | 'FALLBACK' | 'FAILED';
  emailRecipients: string[];
  emailSentAt: string;
  emailNote: string;
}

export function buildNotificationEmailHtml(notif: AppNotification): string {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; color: #0f172a;">
      <p style="font-size: 12px; color: #b45309; font-weight: bold; margin: 0 0 8px;">NIKKOH ERP · THÔNG BÁO HỆ THỐNG</p>
      <h2 style="font-size: 16px; margin: 0 0 12px;">${notif.title}</h2>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px;">${notif.message}</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 16px 0;" />
      <p style="font-size: 11px; color: #64748b; margin: 0;">Thời gian ghi nhận: ${notif.createdAt}</p>
    </div>
  `.trim();
}

export async function sendNotificationEmails(
  notif: AppNotification,
  users: UserAccount[]
): Promise<EmailDispatchResult> {
  const recipients = resolveNotificationRecipientEmails(notif, users);
  const nowIso = new Date().toISOString();

  if (recipients.length === 0) {
    return {
      emailStatus: 'FALLBACK',
      emailRecipients: [],
      emailSentAt: nowIso,
      emailNote: 'Không có địa chỉ email hợp lệ cho vai trò nhận thông báo',
    };
  }

  const webhookUrl = (import.meta.env.VITE_EMAIL_WEBHOOK_URL as string | undefined)?.trim();
  const resendKey = (import.meta.env.VITE_RESEND_API_KEY as string | undefined)?.trim();
  const subject = `[Nikkoh ERP] ${notif.title}`;
  const html = buildNotificationEmailHtml(notif);

  if (webhookUrl) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipients,
          subject,
          text: notif.message,
          html,
          notificationId: notif.id,
          projectId: notif.projectId ?? null,
        }),
      });
      if (resp.ok) {
        return {
          emailStatus: 'SENT',
          emailRecipients: recipients,
          emailSentAt: nowIso,
          emailNote: `Đã gửi email tự động qua Webhook tới ${recipients.join(', ')}`,
        };
      }
      return {
        emailStatus: 'FAILED',
        emailRecipients: recipients,
        emailSentAt: nowIso,
        emailNote: `Webhook email trả về mã ${resp.status}`,
      };
    } catch {
      return {
        emailStatus: 'FAILED',
        emailRecipients: recipients,
        emailSentAt: nowIso,
        emailNote: 'Lỗi kết nối Email Webhook (kiểm tra CORS / endpoint)',
      };
    }
  }

  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Nikkoh ERP <noreply@nikkoh.vn>',
          to: recipients,
          subject,
          html,
        }),
      });
      if (resp.ok) {
        return {
          emailStatus: 'SENT',
          emailRecipients: recipients,
          emailSentAt: nowIso,
          emailNote: `Đã gửi email qua Resend tới ${recipients.join(', ')}`,
        };
      }
      return {
        emailStatus: 'FAILED',
        emailRecipients: recipients,
        emailSentAt: nowIso,
        emailNote: `Resend API trả về mã ${resp.status}`,
      };
    } catch {
      return {
        emailStatus: 'FAILED',
        emailRecipients: recipients,
        emailSentAt: nowIso,
        emailNote: 'Không thể gửi trực tiếp Resend từ trình duyệt (nên dùng VITE_EMAIL_WEBHOOK_URL)',
      };
    }
  }

  return {
    emailStatus: 'FALLBACK',
    emailRecipients: recipients,
    emailSentAt: nowIso,
    emailNote: `Đã ghi nhận gửi email (Chế độ giả lập — chưa cấu hình SMTP/Webhook) tới ${recipients.join(', ')}`,
  };
}

export async function persistNotificationsToSupabase(
  notifications: AppNotification[]
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || notifications.length === 0) return;
  try {
    const payload = notifications.map((n) => ({
      ...toThongBaoRow(n),
      updated_at: new Date().toISOString(),
    }));
    await supabase.from(THONG_BAO_TABLE).upsert(payload, { onConflict: 'id' });
  } catch {
    // Non-blocking if thong_bao table has not been provisioned yet in Supabase SQL Editor
  }
}

export async function markNotificationReadInSupabase(notificationId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !notificationId) return;
  try {
    await supabase
      .from(THONG_BAO_TABLE)
      .update({ da_doc: true, updated_at: new Date().toISOString() })
      .eq('id', notificationId);
  } catch {
    // Non-blocking fallback
  }
}

export async function fetchNotificationsFromSupabase(): Promise<AppNotification[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from(THONG_BAO_TABLE)
      .select('*')
      .order('ngay_tao', { ascending: false })
      .limit(100);
    if (error || !data) return null;
    return (data as ThongBaoRow[]).map(parseThongBaoRow);
  } catch {
    return null;
  }
}

export async function dispatchNewNotifications(
  newNotifications: AppNotification[],
  users: UserAccount[],
  activeCurrentUser?: UserAccount | null
): Promise<AppNotification[]> {
  if (newNotifications.length === 0) return [];

  const enriched: AppNotification[] = [];
  for (const notif of newNotifications) {
    if (activeCurrentUser && isNotificationForUser(notif, activeCurrentUser)) {
      triggerDevicePushNotification(notif);
    }
    const emailRes = await sendNotificationEmails(notif, users);
    enriched.push({
      ...notif,
      emailStatus: emailRes.emailStatus,
      emailRecipients: emailRes.emailRecipients,
      emailSentAt: emailRes.emailSentAt,
      emailNote: emailRes.emailNote,
    });
  }

  await persistNotificationsToSupabase(enriched);
  return enriched;
}
