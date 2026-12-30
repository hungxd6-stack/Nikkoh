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
