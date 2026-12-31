import {
  dispatchZaloNotification,
  getZaloPublicStatus,
  isCrossSiteWrite,
  saveZaloRuntimeConfig,
} from '../lib/zaloClient';
import type { ZaloNotifyRequest } from '../src/utils/zaloNotify';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, unknown>;
}

interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  json(payload: unknown): void;
  setHeader(name: string, value: string): void;
  end(): void;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, ...getZaloPublicStatus() });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (isCrossSiteWrite(req.headers)) {
    return res.status(403).json({ ok: false, error: 'Yêu cầu không hợp lệ.' });
  }

  const body = asRecord(req.body);
  if (body.action === 'save-config') {
    try {
      const status = saveZaloRuntimeConfig({
        accessToken: typeof body.accessToken === 'string' ? body.accessToken : undefined,
        refreshToken: typeof body.refreshToken === 'string' ? body.refreshToken : undefined,
        appId: typeof body.appId === 'string' ? body.appId : undefined,
        appSecret: typeof body.appSecret === 'string' ? body.appSecret : undefined,
        groupId: typeof body.groupId === 'string' ? body.groupId : undefined,
        templateId: typeof body.templateId === 'string' ? body.templateId : undefined,
        appOrigin: typeof body.appOrigin === 'string' ? body.appOrigin : undefined,
        notifyPersonal: typeof body.notifyPersonal === 'boolean' ? body.notifyPersonal : undefined,
        notifyGroup: typeof body.notifyGroup === 'boolean' ? body.notifyGroup : undefined,
      });
      return res.status(200).json({ ok: true, ...status });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? `Không lưu được cấu hình Zalo trên máy chủ: ${err.message}`
            : 'Không lưu được cấu hình Zalo trên máy chủ.',
      });
    }
  }

  const request: ZaloNotifyRequest = {
    notificationId: typeof body.notificationId === 'string' ? body.notificationId.slice(0, 120) : `zalo-${Date.now()}`,
    title: typeof body.title === 'string' ? body.title.slice(0, 200) : 'Việc cần xử lý',
    message: typeof body.message === 'string' ? body.message.slice(0, 800) : '',
    projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
    targetTab: typeof body.targetTab === 'string' ? body.targetTab : undefined,
    targetEntityId: typeof body.targetEntityId === 'string' ? body.targetEntityId : undefined,
    targetSubTab: typeof body.targetSubTab === 'string' ? body.targetSubTab : undefined,
    origin: typeof body.origin === 'string' ? body.origin : '',
    recipients: Array.isArray(body.recipients) ? (body.recipients as ZaloNotifyRequest['recipients']) : [],
    test: body.test === true,
  };

  try {
    const result = await dispatchZaloNotification(request);
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      status: 'FALLBACK_LOGGED',
      error: err instanceof Error ? err.message : 'Không gửi được thông báo Zalo.',
    });
  }
}
