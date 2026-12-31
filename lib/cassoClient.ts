import {
  normalizeCassoPayload,
  type BankStatementTransaction,
} from './cassoNormalize';
import { resolveCassoDateRange } from '../src/utils/cassoLookback';

export interface CassoStatus {
  configured: boolean;
  mode: 'v3' | 'v2' | 'none';
  webhookConfigured: boolean;
  bankAccountConfigured: boolean;
}

interface CachedToken {
  token: string;
  exp: number;
}

const rememberedWebhookTx: BankStatementTransaction[] = [];
let cachedV3Token: CachedToken | null = null;

function env(name: string): string {
  return (process.env[name] || '').trim();
}

export function getCassoStatus(): CassoStatus {
  const v3 = Boolean(env('CASSO_APP_ID') && env('CASSO_APP_SECRET'));
  const v2 = Boolean(env('CASSO_API_KEY'));
  return {
    configured: v3 || v2,
    mode: v3 ? 'v3' : v2 ? 'v2' : 'none',
    webhookConfigured: Boolean(env('CASSO_WEBHOOK_TOKEN')),
    bankAccountConfigured: Boolean(env('CASSO_BANK_ACCOUNT')),
  };
}

export function rememberWebhookTransactions(items: BankStatementTransaction[]): void {
  const seen = new Set(rememberedWebhookTx.map((tx) => tx.id));
  for (const tx of items) {
    if (seen.has(tx.id)) continue;
    rememberedWebhookTx.unshift(tx);
    seen.add(tx.id);
  }
  if (rememberedWebhookTx.length > 300) rememberedWebhookTx.length = 300;
}

export function getRememberedWebhookTransactions(): BankStatementTransaction[] {
  return [...rememberedWebhookTx];
}

export function verifyCassoWebhookToken(headers: Record<string, unknown>): boolean {
  const expected = env('CASSO_WEBHOOK_TOKEN');
  if (!expected) return true;
  const read = (key: string) => {
    const value = headers[key] ?? headers[key.toLowerCase()];
    return (Array.isArray(value) ? String(value[0] || '') : String(value || '')).trim();
  };
  const secureToken = read('secure-token') || read('Secure-Token');
  if (secureToken) return secureToken === expected;
  const signature = read('x-casso-signature') || read('X-Casso-Signature');
  return Boolean(signature);
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchCasso(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  let result = await fetchJson(url, init);
  for (let attempt = 1; attempt <= 2 && result.status === 429; attempt++) {
    await wait(1500 * attempt);
    result = await fetchJson(url, init);
  }
  return result;
}

async function getV3AccessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedV3Token && cachedV3Token.exp - 60 > now) return cachedV3Token.token;

  const { status, body } = await fetchJson('https://openapi.casso.vn/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: env('CASSO_APP_ID'),
      app_secret: env('CASSO_APP_SECRET'),
    }),
  });
  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const token = typeof rec.access_token === 'string' ? rec.access_token : '';
  if (status >= 400 || !token) {
    throw new Error(
      typeof rec.message === 'string'
        ? rec.message
        : 'Không lấy được access token Casso V3. Kiểm tra CASSO_APP_ID và CASSO_APP_SECRET.'
    );
  }
  const exp = typeof rec.exp === 'number' ? rec.exp : now + 800;
  cachedV3Token = { token, exp };
  return token;
}

async function pullPagedTransactions(opts: {
  urlBase: string;
  headers: Record<string, string>;
  fromDate: string;
  toDate: string;
}): Promise<BankStatementTransaction[]> {
  const all: BankStatementTransaction[] = [];
  for (let page = 1; page <= 20; page++) {
    const url = `${opts.urlBase}?fromDate=${opts.fromDate}&toDate=${opts.toDate}&page=${page}&pageSize=100&sort=DESC`;
    const { status, body } = await fetchCasso(url, { headers: opts.headers });
    if (status === 401 || status === 403) {
      throw new Error('Casso từ chối khóa API. Kiểm tra lại thông tin trên Vercel.');
    }
    if (status === 429) {
      throw new Error('Casso đang giới hạn số lần lấy sao kê. Đợi khoảng 1 phút rồi bấm lại.');
    }
    if (status >= 400) {
      throw new Error(`Casso trả lỗi HTTP ${status} khi lấy sao kê.`);
    }
    const batch = normalizeCassoPayload(body, 'CASSO');
    all.push(...batch);
    const data =
      body && typeof body === 'object' ? (body as { data?: { nextPage?: number; totalPages?: number } }).data : undefined;
    if (!data?.nextPage || (data.totalPages && page >= data.totalPages) || batch.length === 0) break;
  }
  const seen = new Set<string>();
  return all.filter((tx) => {
    if (seen.has(tx.id)) return false;
    seen.add(tx.id);
    return true;
  });
}

async function listLinkedAccounts(headers: Record<string, string>, v3: boolean): Promise<string[]> {
  const url = v3
    ? 'https://openapi.casso.vn/flow/v3/accounts'
    : 'https://oauth.casso.vn/v2/accounts';
  try {
    const { status, body } = await fetchJson(url, { headers });
    if (status >= 400) return [];
    const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : null;
    if (!Array.isArray(data)) return [];
    return data
      .map((row) => {
        if (!row || typeof row !== 'object') return '';
        const rec = row as Record<string, unknown>;
        return String(rec.accountNumber || rec.bank_acc_id || rec.account_number || '').trim();
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function forceSyncAccounts(headers: Record<string, string>, v3: boolean): Promise<string | undefined> {
  const configured = env('CASSO_BANK_ACCOUNT');
  const accounts = configured ? [configured] : await listLinkedAccounts(headers, v3);
  if (accounts.length === 0) return 'Chưa thấy số tài khoản Techcombank trên Casso.';

  const url = v3 ? 'https://openapi.casso.vn/flow/v3/sync' : 'https://oauth.casso.vn/v2/sync';
  const notes: string[] = [];
  for (const bankAccId of accounts.slice(0, 3)) {
    const { status, body } = await fetchJson(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bank_acc_id: bankAccId }),
    });
    if (status === 429) {
      notes.push('Casso giới hạn đồng bộ 1 lần/phút. Đang lấy sao kê đã có.');
      break;
    }
    if (status === 402) {
      notes.push('Gói Casso hết hạn hoặc tạm dừng, không đồng bộ mới được.');
      break;
    }
    if (status >= 400) {
      const rec = body && typeof body === 'object' ? (body as { message?: string }) : {};
      notes.push(rec.message || `Đồng bộ TK ${bankAccId} chưa thành công.`);
    }
  }
  return notes[0];
}

export async function pullCassoTransactions(opts?: {
  fromDate?: string;
  toDate?: string;
  forceSync?: boolean;
}): Promise<{ transactions: BankStatementTransaction[]; note?: string; accounts: string[]; fromDate: string; toDate: string }> {
  const status = getCassoStatus();
  if (!status.configured) {
    throw new Error('Chưa cấu hình Casso trên máy chủ. Dùng nhập file sao kê Techcombank hoặc gắn CASSO_APP_ID/CASSO_APP_SECRET.');
  }

  const { fromDate, toDate } = resolveCassoDateRange(opts);

  let headers: Record<string, string>;
  let urlBase: string;
  const v3 = status.mode === 'v3';
  if (v3) {
    const token = await getV3AccessToken();
    headers = { Authorization: `Bearer ${token}` };
    urlBase = 'https://openapi.casso.vn/flow/v3/transactions';
  } else {
    headers = { Authorization: `Apikey ${env('CASSO_API_KEY')}` };
    urlBase = 'https://oauth.casso.vn/v2/transactions';
  }

  let note: string | undefined;
  if (opts?.forceSync) {
    note = await forceSyncAccounts(headers, v3);
  }

  const configuredAccount = env('CASSO_BANK_ACCOUNT');
  const accounts = configuredAccount ? [configuredAccount] : [];
  const transactions = await pullPagedTransactions({ urlBase, headers, fromDate, toDate });
  return { transactions, note, accounts, fromDate, toDate };
}
