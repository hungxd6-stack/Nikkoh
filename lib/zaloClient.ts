import fs from 'node:fs';
import path from 'node:path';
import {
  buildGroupZaloText,
  buildPersonalZaloText,
  buildZaloWorkLink,
  normalizeZaloPhone,
  type ZaloDeliveryAttempt,
  type ZaloNotifyRequest,
  type ZaloNotifyResult,
  type ZaloRecipientPayload,
} from '../src/utils/zaloNotify';

export interface ZaloRuntimeConfig {
  accessToken: string;
  refreshToken: string;
  appId: string;
  appSecret: string;
  groupId: string;
  templateId: string;
  notifyPersonal: boolean;
  notifyGroup: boolean;
  appOrigin: string;
}

export interface ZaloPublicStatus {
  configured: boolean;
  tokenConfigured: boolean;
  groupConfigured: boolean;
  templateConfigured: boolean;
  notifyPersonal: boolean;
  notifyGroup: boolean;
  groupId: string;
  templateId: string;
  appOrigin: string;
  source: 'env' | 'runtime' | 'none';
}

const RUNTIME_FILE = path.resolve(process.cwd(), '.zalo-runtime.json');
const sentNotificationIds = new Map<string, number>();

function env(name: string): string {
  return (process.env[name] || '').trim();
}

function readRuntimeFile(): Partial<ZaloRuntimeConfig> {
  try {
    if (!fs.existsSync(RUNTIME_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8')) as Partial<ZaloRuntimeConfig>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function asBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(clean)) return true;
    if (['0', 'false', 'no', 'off'].includes(clean)) return false;
  }
  return fallback;
}

export function loadZaloConfig(): ZaloRuntimeConfig {
  const runtime = readRuntimeFile();
  return {
    accessToken: env('ZALO_OA_ACCESS_TOKEN') || String(runtime.accessToken || '').trim(),
    refreshToken: env('ZALO_OA_REFRESH_TOKEN') || String(runtime.refreshToken || '').trim(),
    appId: env('ZALO_APP_ID') || String(runtime.appId || '').trim(),
    appSecret: env('ZALO_APP_SECRET') || String(runtime.appSecret || '').trim(),
    groupId: env('ZALO_GROUP_ID') || String(runtime.groupId || '').trim(),
    templateId: env('ZALO_TEMPLATE_ID') || String(runtime.templateId || '').trim(),
    notifyPersonal: asBool(env('ZALO_NOTIFY_PERSONAL') || runtime.notifyPersonal, true),
    notifyGroup: asBool(env('ZALO_NOTIFY_GROUP') || runtime.notifyGroup, true),
    appOrigin: env('ZALO_APP_ORIGIN') || String(runtime.appOrigin || '').trim(),
  };
}

export function getZaloPublicStatus(): ZaloPublicStatus {
  const config = loadZaloConfig();
  const runtime = readRuntimeFile();
  const source: ZaloPublicStatus['source'] = env('ZALO_OA_ACCESS_TOKEN')
    ? 'env'
    : runtime.accessToken
      ? 'runtime'
      : 'none';
  return {
    configured: Boolean(config.accessToken),
    tokenConfigured: Boolean(config.accessToken),
    groupConfigured: Boolean(config.groupId),
    templateConfigured: Boolean(config.templateId),
    notifyPersonal: config.notifyPersonal,
    notifyGroup: config.notifyGroup,
    groupId: config.groupId,
    templateId: config.templateId,
    appOrigin: config.appOrigin,
    source,
  };
}

export function saveZaloRuntimeConfig(patch: Partial<ZaloRuntimeConfig>): ZaloPublicStatus {
  const current = readRuntimeFile();
  const next: Partial<ZaloRuntimeConfig> = { ...current };
  const assign = (key: keyof ZaloRuntimeConfig, value: unknown) => {
    if (value === undefined) return;
    if (typeof value === 'boolean') {
      (next as Record<string, unknown>)[key] = value;
      return;
    }
    if (typeof value === 'string') {
      const clean = value.trim();
      if (!clean && (key === 'accessToken' || key === 'refreshToken' || key === 'appSecret')) {
        return;
      }
      (next as Record<string, unknown>)[key] = clean;
    }
  };
  assign('accessToken', patch.accessToken);
  assign('refreshToken', patch.refreshToken);
  assign('appId', patch.appId);
  assign('appSecret', patch.appSecret);
  assign('groupId', patch.groupId);
  assign('templateId', patch.templateId);
  assign('appOrigin', patch.appOrigin);
  if (typeof patch.notifyPersonal === 'boolean') next.notifyPersonal = patch.notifyPersonal;
  if (typeof patch.notifyGroup === 'boolean') next.notifyGroup = patch.notifyGroup;
  fs.writeFileSync(RUNTIME_FILE, JSON.stringify(next, null, 2));
  return getZaloPublicStatus();
}

function rememberSend(notificationId: string): boolean {
  const now = Date.now();
  const previous = sentNotificationIds.get(notificationId) ?? 0;
  if (previous && now - previous < 60_000) return false;
  sentNotificationIds.set(notificationId, now);
  if (sentNotificationIds.size > 300) {
    for (const [id, ts] of sentNotificationIds) {
      if (now - ts > 10 * 60_000) sentNotificationIds.delete(id);
    }
  }
  return true;
}

function safeOrigin(raw: string, fallback: string): string {
  const candidate = (raw || fallback || '').trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fallback;
    return url.origin;
  } catch {
    return fallback;
  }
}

async function refreshAccessToken(config: ZaloRuntimeConfig): Promise<string | null> {
  if (!config.refreshToken || !config.appId || !config.appSecret) return null;
  const body = new URLSearchParams({
    refresh_token: config.refreshToken,
    app_id: config.appId,
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      secret_key: config.appSecret,
    },
    body,
  });
  const json = (await res.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string }
    | null;
  const nextToken = json?.access_token?.trim() || '';
  if (!nextToken) return null;
  try {
    saveZaloRuntimeConfig({
      accessToken: nextToken,
      refreshToken: json?.refresh_token?.trim() || config.refreshToken,
    });
  } catch {
    // Serverless filesystems may be read-only; the refreshed token still works for this request.
  }
  config.accessToken = nextToken;
  if (json?.refresh_token) config.refreshToken = json.refresh_token.trim();
  return nextToken;
}

async function zaloPost(
  url: string,
  token: string,
  payload: unknown
): Promise<{ ok: boolean; error: number; message: string }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      access_token: token,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => null)) as
    | { error?: number; message?: string }
    | null;
  const error = typeof json?.error === 'number' ? json.error : res.ok ? 0 : -1;
  return {
    ok: error === 0,
    error,
    message: json?.message || (res.ok ? 'Success' : `HTTP ${res.status}`),
  };
}

function tokenExpired(error: number, message: string): boolean {
  return error === -216 || error === -124 || /access token/i.test(message);
}

async function sendWithRefresh(
  config: ZaloRuntimeConfig,
  url: string,
  payload: unknown
): Promise<{ ok: boolean; message: string }> {
  let result = await zaloPost(url, config.accessToken, payload);
  if (!result.ok && tokenExpired(result.error, result.message)) {
    const refreshed = await refreshAccessToken(config);
    if (refreshed) result = await zaloPost(url, refreshed, payload);
  }
  return { ok: result.ok, message: result.message };
}

function templateData(recipient: ZaloRecipientPayload, title: string, message: string, link: string) {
  const titleKey = env('ZALO_TEMPLATE_TITLE_KEY') || 'title';
  const bodyKey = env('ZALO_TEMPLATE_BODY_KEY') || 'noi_dung';
  const linkKey = env('ZALO_TEMPLATE_LINK_KEY') || 'link';
  const nameKey = env('ZALO_TEMPLATE_NAME_KEY') || 'ten';
  return {
    [nameKey]: recipient.name.slice(0, 100),
    [titleKey]: title.slice(0, 200),
    [bodyKey]: message.slice(0, 400),
    [linkKey]: link.slice(0, 300),
  };
}

export async function dispatchZaloNotification(
  request: ZaloNotifyRequest
): Promise<ZaloNotifyResult> {
  const config = loadZaloConfig();
  const origin = safeOrigin(config.appOrigin || request.origin, request.origin);
  const workLink = buildZaloWorkLink(origin, {
    id: request.notificationId,
    projectId: request.projectId,
    targetTab: request.targetTab as never,
    targetEntityId: request.targetEntityId,
    targetSubTab: request.targetSubTab as never,
  });

  const recipients = (request.recipients ?? [])
    .filter((item) => item && item.zaloNotifyEnabled !== false)
    .slice(0, 30)
    .map((item) => ({
      ...item,
      phone: normalizeZaloPhone(item.phone),
      zaloUserId: String(item.zaloUserId || '').trim(),
      name: String(item.name || '').trim() || 'Nhân sự',
      roleLabel: String(item.roleLabel || '').trim(),
    }));

  const personalTexts = recipients.map((recipient) =>
    buildPersonalZaloText({
      recipientName: recipient.name,
      title: request.title,
      message: request.message,
      workLink,
    })
  );
  const groupText = buildGroupZaloText({
    title: request.title,
    message: request.message,
    workLink,
    recipients,
  });

  const preview = { personal: personalTexts, group: groupText };
  const attempts: ZaloDeliveryAttempt[] = [];

  if (!request.test && request.notificationId && !rememberSend(request.notificationId)) {
    return {
      status: 'SKIPPED',
      personalSent: 0,
      groupSent: 0,
      skipped: recipients.length,
      attempts: [
        {
          channel: 'GROUP',
          target: request.notificationId,
          ok: true,
          detail: 'Thông báo này vừa được gửi Zalo, bỏ qua lần gửi trùng.',
        },
      ],
      preview,
    };
  }

  if (!config.accessToken) {
    return {
      status: 'NOT_CONFIGURED',
      personalSent: 0,
      groupSent: 0,
      skipped: recipients.length,
      attempts: [],
      preview,
    };
  }

  let personalSent = 0;
  let skipped = 0;

  if (config.notifyPersonal) {
    for (let index = 0; index < recipients.length; index += 1) {
      const recipient = recipients[index];
      const text = personalTexts[index];
      let sent = false;

      if (config.templateId && recipient.phone) {
        const result = await sendWithRefresh(config, 'https://business.openapi.zalo.me/message/template', {
          phone: recipient.phone,
          template_id: config.templateId,
          template_data: templateData(recipient, request.title, request.message, workLink),
          tracking_id: `${request.notificationId}${recipient.id}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48),
        });
        attempts.push({
          channel: 'PERSONAL',
          target: recipient.phone,
          ok: result.ok,
          detail: result.ok ? `Đã gửi mẫu Zalo tới ${recipient.name}` : result.message,
        });
        sent = result.ok;
      }

      if (!sent && recipient.zaloUserId) {
        const result = await sendWithRefresh(config, 'https://openapi.zalo.me/v3.0/oa/message/cs', {
          recipient: { user_id: recipient.zaloUserId },
          message: { text },
        });
        attempts.push({
          channel: 'PERSONAL',
          target: recipient.zaloUserId,
          ok: result.ok,
          detail: result.ok ? `Đã gửi Zalo cá nhân tới ${recipient.name}` : result.message,
        });
        sent = result.ok;
      }

      if (sent) personalSent += 1;
      else {
        skipped += 1;
        if (!recipient.phone && !recipient.zaloUserId) {
          attempts.push({
            channel: 'PERSONAL',
            target: recipient.id,
            ok: false,
            detail: `${recipient.name} chưa có SĐT Zalo hoặc Zalo user id.`,
          });
        } else if (!config.templateId && !recipient.zaloUserId) {
          attempts.push({
            channel: 'PERSONAL',
            target: recipient.phone,
            ok: false,
            detail: `${recipient.name} có SĐT nhưng chưa gắn mẫu tin ZBS và chưa có Zalo user id.`,
          });
        }
      }
    }
  }

  let groupSent = 0;
  if (config.notifyGroup && config.groupId) {
    const result = await sendWithRefresh(config, 'https://openapi.zalo.me/v3.0/oa/group/message', {
      recipient: { group_id: config.groupId },
      message: { text: groupText },
    });
    attempts.push({
      channel: 'GROUP',
      target: config.groupId,
      ok: result.ok,
      detail: result.ok ? 'Đã gửi vào nhóm Zalo' : result.message,
    });
    if (result.ok) groupSent = 1;
  } else if (config.notifyGroup && !config.groupId) {
    attempts.push({
      channel: 'GROUP',
      target: '',
      ok: false,
      detail: 'Chưa gắn group id của nhóm Zalo do OA quản lý.',
    });
  }

  const wantedPersonal = config.notifyPersonal && recipients.length > 0;
  const wantedGroup = config.notifyGroup && Boolean(config.groupId);
  const personalComplete = !wantedPersonal || personalSent === recipients.length;
  const groupComplete = !wantedGroup || groupSent === 1;
  let status: ZaloNotifyResult['status'] = 'FALLBACK_LOGGED';
  if (personalSent > 0 || groupSent > 0) {
    status = personalComplete && groupComplete ? 'SENT' : 'PARTIAL';
  } else if (recipients.length === 0 && !wantedGroup) {
    status = 'SKIPPED';
  }

  return {
    status,
    personalSent,
    groupSent,
    skipped,
    attempts,
    preview,
  };
}

export function isCrossSiteWrite(headers: Record<string, unknown> | undefined): boolean {
  const raw = headers?.['sec-fetch-site'] ?? headers?.['Sec-Fetch-Site'];
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const value = raw.trim().toLowerCase();
  return value !== 'same-origin' && value !== 'none';
}
