import {
  getCassoStatus,
  getRememberedWebhookTransactions,
  pullCassoTransactions,
} from '../lib/cassoClient';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  json(payload: unknown): void;
  setHeader(name: string, value: string): void;
  end(): void;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (req.method === 'GET') {
      res.status(200).json({
        ok: true,
        ...getCassoStatus(),
        webhookTransactions: getRememberedWebhookTransactions(),
      });
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method not allowed' });
      return;
    }

    const body = (req.body ?? {}) as {
      fromDate?: string;
      toDate?: string;
      forceSync?: boolean;
    };
    const result = await pullCassoTransactions({
      fromDate: body.fromDate,
      toDate: body.toDate,
      forceSync: body.forceSync !== false,
    });
    res.status(200).json({
      ok: true,
      ...getCassoStatus(),
      ...result,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Không lấy được sao kê Casso.',
    });
  }
}
