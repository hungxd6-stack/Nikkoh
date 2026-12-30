import { normalizeCassoPayload } from '../lib/cassoNormalize';
import {
  rememberWebhookTransactions,
  verifyCassoWebhookToken,
} from '../lib/cassoClient';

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

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  try {
    if (req.method === 'GET') {
      res.status(200).json({ ok: true, service: 'casso-webhook' });
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method not allowed' });
      return;
    }

    if (!verifyCassoWebhookToken(req.headers || {})) {
      res.status(401).json({ error: 401, message: 'Invalid secure token' });
      return;
    }

    const transactions = normalizeCassoPayload(req.body, 'WEBHOOK');
    rememberWebhookTransactions(transactions);
    res.status(200).json({ error: 0, success: true, received: transactions.length });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Webhook Casso lỗi.',
    });
  }
}
