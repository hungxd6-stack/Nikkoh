import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
}

interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  json(payload: unknown): void;
  setHeader(name: string, value: string): void;
  end(): void;
}

interface NhanSuPushRow {
  id: string;
  vai_tro?: string | null;
  trang_thai?: string | null;
  push_subscription?: string | null;
}

function getVapidConfig(): {
  publicKey: string;
  privateKey: string;
  subject: string;
} {
  const publicKey = (
    process.env.VAPID_PUBLIC_KEY ||
    process.env.VITE_VAPID_PUBLIC_KEY ||
    ''
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@nikkoh.vn').trim();
  return { publicKey, privateKey, subject };
}

function getSupabaseServerClient() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function sanitizeSafeRelativeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const clean = raw.trim();
  if (!clean.startsWith('/') || clean.startsWith('//')) return '/';
  return clean.slice(0, 300);
}

function parseSubscription(raw: unknown): webpush.PushSubscription | null {
  if (!raw) return null;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const clean = raw.trim();
    if (!clean) return null;
    try {
      obj = JSON.parse(clean);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const sub = obj as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  if (
    typeof sub.endpoint !== 'string' ||
    !sub.endpoint.startsWith('https://') ||
    typeof sub.keys?.p256dh !== 'string' ||
    typeof sub.keys?.auth !== 'string'
  ) {
    return null;
  }
  return {
    endpoint: sub.endpoint,
    keys: {
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
    },
  };
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const vapid = getVapidConfig();

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      configured: Boolean(vapid.publicKey && vapid.privateKey),
      publicKey: vapid.publicKey || null,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      userIds?: unknown;
      targetRoles?: unknown;
      excludeUserId?: unknown;
      title?: unknown;
      body?: unknown;
      url?: unknown;
      badgeCount?: unknown;
      tag?: unknown;
    };

    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 180)
        : 'Nikkoh ERP · Thông báo mới';
    const messageBody =
      typeof body.body === 'string' && body.body.trim()
        ? body.body.trim().slice(0, 500)
        : '';

    if (!messageBody) {
      return res.status(400).json({
        ok: false,
        error: 'Thiếu nội dung thông báo push (body).',
      });
    }

    if (!vapid.publicKey || !vapid.privateKey) {
      return res.status(200).json({
        ok: true,
        skipped: true,
        sent: 0,
        reason: 'VAPID_NOT_CONFIGURED',
      });
    }

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return res.status(200).json({
        ok: true,
        skipped: true,
        sent: 0,
        reason: 'SUPABASE_NOT_CONFIGURED',
      });
    }

    const userIds = Array.isArray(body.userIds)
      ? body.userIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      : [];
    const targetRoles = Array.isArray(body.targetRoles)
      ? body.targetRoles
          .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          .map((r) => r.trim())
      : [];
    const excludeUserId =
      typeof body.excludeUserId === 'string' ? body.excludeUserId.trim() : '';

    if (userIds.length === 0 && targetRoles.length === 0) {
      return res.status(200).json({ ok: true, sent: 0, skipped: true });
    }

    const { data: rows, error } = await supabase
      .from('nhan_su')
      .select('id, vai_tro, trang_thai, push_subscription')
      .eq('trang_thai', 'ACTIVE');

    if (error) {
      return res.status(200).json({
        ok: false,
        sent: 0,
        error: error.message || 'Không đọc được danh sách thiết bị nhận push.',
      });
    }

    const userIdSet = new Set(userIds);
    const roleSet = new Set(targetRoles);
    const matchedRows = ((rows ?? []) as NhanSuPushRow[]).filter((row) => {
      if (!row.id || (excludeUserId && row.id === excludeUserId)) return false;
      if (!row.push_subscription) return false;
      if (userIdSet.size > 0) {
        return userIdSet.has(row.id);
      }
      return Boolean(row.vai_tro && roleSet.has(row.vai_tro));
    });

    if (matchedRows.length === 0) {
      return res.status(200).json({ ok: true, sent: 0, matchedUsers: 0 });
    }

    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

    const safeUrl = sanitizeSafeRelativeUrl(body.url);
    const safeTag =
      typeof body.tag === 'string' && body.tag.trim()
        ? body.tag.trim().slice(0, 120)
        : `nikkoh-push-${Date.now()}`;
    const safeBadgeCount =
      typeof body.badgeCount === 'number' && Number.isFinite(body.badgeCount)
        ? Math.max(0, Math.round(body.badgeCount))
        : undefined;

    const pushPayload = JSON.stringify({
      title,
      body: messageBody,
      url: safeUrl,
      tag: safeTag,
      ...(safeBadgeCount !== undefined ? { badgeCount: safeBadgeCount } : {}),
    });

    const seenEndpoints = new Set<string>();
    let sent = 0;
    let failed = 0;
    const staleUserIds: string[] = [];

    await Promise.all(
      matchedRows.map(async (row) => {
        const sub = parseSubscription(row.push_subscription);
        if (!sub || seenEndpoints.has(sub.endpoint)) return;
        seenEndpoints.add(sub.endpoint);
        try {
          await webpush.sendNotification(sub, pushPayload, { TTL: 86_400 });
          sent += 1;
        } catch (err) {
          failed += 1;
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleUserIds.push(row.id);
          }
        }
      })
    );

    if (staleUserIds.length > 0) {
      await Promise.all(
        staleUserIds.map((uid) =>
          supabase
            .from('nhan_su')
            .update({ push_subscription: null })
            .eq('id', uid)
        )
      );
    }

    return res.status(200).json({
      ok: true,
      sent,
      failed,
      cleaned: staleUserIds.length,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Lỗi không xác định khi gửi Web Push.';
    return res.status(500).json({ ok: false, error: message });
  }
}
