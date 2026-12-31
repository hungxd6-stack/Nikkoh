export type BankTxDirection = 'IN' | 'OUT';
export type BankTxSource = 'CASSO' | 'STATEMENT' | 'WEBHOOK';

export interface BankStatementTransaction {
  id: string;
  reference: string;
  date: string;
  amount: number;
  direction: BankTxDirection;
  description: string;
  counterpartyName: string;
  counterpartyAccount: string;
  bankName: string;
  accountNumber: string;
  balance?: number;
  source: BankTxSource;
}

export function normalizeBankReference(raw: string | undefined | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function stripDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function parseBankDate(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const utc = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    return new Date(utc).toISOString().slice(0, 10);
  }
  const raw = asString(value);
  if (!raw) return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const vn = raw.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (vn) {
    return `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
}

function inferDirection(amount: number, description: string, explicit?: string): BankTxDirection {
  const hint = stripDiacritics(explicit || '');
  if (/(ghi no|debit|out|chi|tien ra)/.test(hint)) return 'OUT';
  if (/(ghi co|credit|in|thu|tien vao)/.test(hint)) return 'IN';
  if (amount < 0) return 'OUT';
  const text = stripDiacritics(description);
  if (/\bct di\b|\bghi no\b|\bchuyen khoan di\b|\bphi chuyen\b/.test(text) && !/\bct den\b/.test(text)) {
    return 'OUT';
  }
  return 'IN';
}

function buildTxId(reference: string, date: string, amount: number, direction: BankTxDirection): string {
  const ref = normalizeBankReference(reference) || 'NOREF';
  return `${ref}|${date}|${Math.abs(Math.round(amount))}|${direction}`;
}

export function normalizeCassoRecord(
  raw: unknown,
  source: BankTxSource = 'CASSO'
): BankStatementTransaction | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const signedAmount = asNumber(
    rec.amount ?? rec.Amount ?? rec.soTien ?? rec['Số tiền']
  );
  if (!signedAmount) return null;

  const description = asString(
    rec.description ?? rec.Description ?? rec.noiDung ?? rec['Nội dung']
  );
  const direction = inferDirection(
    signedAmount,
    description,
    asString(rec.creditDebitIndicator ?? rec.type ?? rec.transferType)
  );
  const date = parseBankDate(
    rec.when ??
      rec.transactionDateTime ??
      rec.transactionDate ??
      rec.bookingDate ??
      rec.date
  );
  if (!date) return null;

  const reference =
    asString(rec.tid ?? rec.reference ?? rec.ref ?? rec.id) ||
    `${date}-${Math.abs(Math.round(signedAmount))}`;
  const amount = Math.abs(Math.round(signedAmount));

  return {
    id: buildTxId(reference, date, amount, direction),
    reference: normalizeBankReference(reference) || reference,
    date,
    amount,
    direction,
    description,
    counterpartyName: asString(
      rec.corresponsiveName ??
        rec.counterAccountName ??
        rec.counterpartyName ??
        rec.recipientName
    ),
    counterpartyAccount: asString(
      rec.corresponsiveAccount ??
        rec.counterAccountNumber ??
        rec.counterpartyAccount ??
        rec.recipientAccount
    ),
    bankName: asString(rec.bankName ?? rec.bankAbbreviation) || 'Techcombank',
    accountNumber: asString(
      rec.bank_sub_acc_id ?? rec.bankSubAccId ?? rec.accountNumber ?? rec.subAccId
    ),
    balance: asNumber(rec.cusum_balance ?? rec.runningBalance ?? rec.balance) || undefined,
    source,
  };
}

export function normalizeCassoPayload(
  body: unknown,
  source: BankTxSource = 'CASSO'
): BankStatementTransaction[] {
  const root = asRecord(body);
  const data = root?.data ?? body;
  const list: unknown[] = [];

  if (Array.isArray(data)) {
    list.push(...data);
  } else {
    const dataObj = asRecord(data);
    if (dataObj) {
      if (Array.isArray(dataObj.records)) list.push(...dataObj.records);
      else if (Array.isArray(dataObj.data)) list.push(...dataObj.data);
      else list.push(dataObj);
    }
  }

  const seen = new Set<string>();
  const out: BankStatementTransaction[] = [];
  for (const item of list) {
    const tx = normalizeCassoRecord(item, source);
    if (!tx || seen.has(tx.id)) continue;
    seen.add(tx.id);
    out.push(tx);
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export { asNumber, asString };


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

function resolveCassoDateRange(opts?: {
  fromDate?: string;
  toDate?: string;
}): { fromDate: string; toDate: string } {
  const today = new Date();
  const fallbackTo = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(opts?.toDate || '') ? String(opts?.toDate) : fallbackTo;
  const shift = (isoDate: string, days: number) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
    if (!match) return isoDate;
    const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    next.setUTCDate(next.getUTCDate() + days);
    return next.toISOString().slice(0, 10);
  };
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(opts?.fromDate || '') ? String(opts?.fromDate) : shift(toDate, -90);
  if (fromDate > toDate) {
    throw new Error('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  }
  const days = Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000);
  if (days > 180) {
    throw new Error('Mỗi lần chỉ lấy được tối đa 180 ngày sao kê.');
  }
  return { fromDate, toDate };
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
