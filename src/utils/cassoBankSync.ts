import type {
  ClientPaymentStageKey,
  ExpenseCategory,
  Project,
} from '../types/nikkoh';
import { calculateClientPaymentSchedule, getClientPaymentStageLabel } from './clientPayments';
import { computeKt02RowMetrics } from './kt02';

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

export type BankMatchKind =
  | 'CLIENT_IN'
  | 'DNTT_OUT'
  | 'KT02_OUT'
  | 'CREATE_EXPENSE'
  | 'ALREADY_RECORDED'
  | 'UNMATCHED';

export interface BankTransactionMatch {
  kind: BankMatchKind;
  projectId?: string;
  projectCode?: string;
  projectName?: string;
  stage?: ClientPaymentStageKey;
  paymentRequestId?: string;
  kt02EntryId?: string;
  expenseCategory?: ExpenseCategory;
  label: string;
  reason: string;
}

const APPLIED_STORAGE_KEY = 'nikkoh_bank_tx_applied_v1';
const INBOX_STORAGE_KEY = 'nikkoh_bank_tx_inbox_v1';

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

export function normalizeCassoPayload(body: unknown, source: BankTxSource = 'CASSO'): BankStatementTransaction[] {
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

function headerKey(value: unknown): string {
  return stripDiacritics(asString(value)).replace(/[^a-z0-9]+/g, ' ').trim();
}

function findHeaderRow(rows: unknown[][]): { index: number; headers: string[] } | null {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const headers = (rows[i] || []).map(headerKey);
    const joined = headers.join(' | ');
    const hasDate = headers.some((h) => /ngay|date|transaction/.test(h));
    const hasMoney = headers.some((h) =>
      /so tien|amount|ghi no|ghi co|debit|credit|phat sinh/.test(h)
    );
    if (hasDate && hasMoney) return { index: i, headers };
    if (/ngay giao dich/.test(joined) && /so tien|ghi no|ghi co/.test(joined)) {
      return { index: i, headers };
    }
  }
  return null;
}

function colIndex(headers: string[], patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((p) => p.test(h)));
}

export function parseStatementRows(rows: unknown[][]): BankStatementTransaction[] {
  const header = findHeaderRow(rows);
  if (!header) return [];

  const dateCol = colIndex(header.headers, [/ngay/, /date/, /transaction/]);
  const descCol = colIndex(header.headers, [/noi dung/, /dien giai/, /mo ta/, /description/, /remark/]);
  const refCol = colIndex(header.headers, [/tham chieu/, /so ct/, /so giao dich/, /reference/, /ft/, /tid/]);
  const debitCol = colIndex(header.headers, [/ghi no/, /debit/, /tien ra/, /phat sinh no/]);
  const creditCol = colIndex(header.headers, [/ghi co/, /credit/, /tien vao/, /phat sinh co/]);
  const amountCol = colIndex(header.headers, [/^so tien$/, /amount/, /so tien gd/]);
  const nameCol = colIndex(header.headers, [/doi ung/, /nguoi/, /ten tk/, /counter/, /beneficiary/]);
  const accountCol = colIndex(header.headers, [/so tk/, /account/, /tai khoan doi/]);
  const balanceCol = colIndex(header.headers, [/so du/, /balance/]);

  const out: BankStatementTransaction[] = [];
  const seen = new Set<string>();

  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const date = parseBankDate(dateCol >= 0 ? row[dateCol] : '');
    if (!date) continue;

    const debit = debitCol >= 0 ? Math.abs(asNumber(row[debitCol])) : 0;
    const credit = creditCol >= 0 ? Math.abs(asNumber(row[creditCol])) : 0;
    const signed = amountCol >= 0 ? asNumber(row[amountCol]) : 0;

    let direction: BankTxDirection = 'IN';
    let amount = 0;
    if (debit > 0 && credit <= 0) {
      direction = 'OUT';
      amount = Math.round(debit);
    } else if (credit > 0 && debit <= 0) {
      direction = 'IN';
      amount = Math.round(credit);
    } else if (signed) {
      direction = signed < 0 ? 'OUT' : 'IN';
      amount = Math.abs(Math.round(signed));
    }
    if (amount <= 0) continue;

    const description = descCol >= 0 ? asString(row[descCol]) : '';
    const reference =
      (refCol >= 0 ? asString(row[refCol]) : '') ||
      `${date}-${amount}-${direction}-${i}`;
    const tx: BankStatementTransaction = {
      id: buildTxId(reference, date, amount, direction),
      reference: normalizeBankReference(reference) || reference,
      date,
      amount,
      direction,
      description,
      counterpartyName: nameCol >= 0 ? asString(row[nameCol]) : '',
      counterpartyAccount: accountCol >= 0 ? asString(row[accountCol]) : '',
      bankName: 'Techcombank',
      accountNumber: '',
      balance: balanceCol >= 0 ? asNumber(row[balanceCol]) || undefined : undefined,
      source: 'STATEMENT',
    };
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    out.push(tx);
  }

  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function amountClose(a: number, b: number): boolean {
  const left = Math.abs(Math.round(a));
  const right = Math.abs(Math.round(b));
  if (left <= 0 || right <= 0) return false;
  if (left === right) return true;
  const delta = Math.abs(left - right);
  return delta <= 1000 || delta / right <= 0.015;
}

function haystackOf(tx: BankStatementTransaction): string {
  return stripDiacritics(
    `${tx.description} ${tx.counterpartyName} ${tx.counterpartyAccount} ${tx.reference}`
  );
}

function findProjectByText(tx: BankStatementTransaction, projects: Project[]): Project | undefined {
  const hay = haystackOf(tx);
  const byCode = projects.find((p) => {
    const code = stripDiacritics(p.code || '').replace(/\s+/g, '');
    return code.length >= 3 && hay.replace(/\s+/g, '').includes(code);
  });
  if (byCode) return byCode;
  return projects.find((p) => {
    const client = stripDiacritics(p.client || '');
    return client.length >= 6 && hay.includes(client);
  });
}

function collectKnownReferences(projects: Project[]): Set<string> {
  const refs = new Set<string>();
  const add = (value?: string) => {
    const n = normalizeBankReference(value);
    if (n) refs.add(n);
    const matches = String(value || '').match(/\b(?:FT|LD)[A-Z0-9]{6,}\b/gi) ?? [];
    for (const m of matches) refs.add(normalizeBankReference(m));
  };

  for (const proj of projects) {
    const tracking = proj.clientPaymentTracking?.stages;
    if (tracking) {
      add(tracking.ADVANCE_1?.voucherNumber);
      add(tracking.PAYMENT_2?.voucherNumber);
      add(tracking.SETTLEMENT?.voucherNumber);
    }
    for (const exp of proj.expenses ?? []) {
      if (exp.recordState === 'DELETED') continue;
      add(exp.companyPrepaidVoucher);
      add(exp.note);
      add(exp.description);
    }
    for (const pr of proj.paymentRequests ?? []) {
      add(pr.voucherNumber);
      add(pr.note);
    }
    for (const po of proj.purchaseOrders ?? []) {
      for (const inst of po.installments ?? []) add(inst.voucherNumber);
    }
    for (const kt of proj.kt02Entries ?? []) {
      add(kt.note);
      for (const inst of kt.installments ?? []) add(inst.note);
    }
  }

  for (const applied of loadAppliedBankTxIds()) {
    const ref = applied.split('|')[0];
    if (ref) refs.add(normalizeBankReference(ref));
  }
  return refs;
}

export function matchBankTransaction(
  tx: BankStatementTransaction,
  projects: Project[]
): BankTransactionMatch {
  const known = collectKnownReferences(projects);
  if (tx.reference && known.has(normalizeBankReference(tx.reference))) {
    return {
      kind: 'ALREADY_RECORDED',
      label: 'Đã ghi sổ',
      reason: `Mã ${tx.reference} đã có trên chứng từ hoặc đã xác nhận trước đó.`,
    };
  }

  const hinted = findProjectByText(tx, projects);

  if (tx.direction === 'IN') {
    const candidates = hinted ? [hinted] : projects;
    let best:
      | {
          project: Project;
          stage: ClientPaymentStageKey;
          expected: number;
        }
      | undefined;

    for (const project of candidates) {
      const schedule = calculateClientPaymentSchedule(project, tx.date);
      for (const row of schedule.stages) {
        if (row.received || row.isNotApplicable) continue;
        if (!amountClose(tx.amount, row.expectedAmount) && !amountClose(tx.amount, row.expectedAmount * 1.08)) {
          continue;
        }
        if (!best || Math.abs(tx.amount - row.expectedAmount) < Math.abs(tx.amount - best.expected)) {
          best = { project, stage: row.stage, expected: row.expectedAmount };
        }
      }
    }

    if (best) {
      return {
        kind: 'CLIENT_IN',
        projectId: best.project.id,
        projectCode: best.project.code,
        projectName: best.project.name,
        stage: best.stage,
        label: `${best.project.code} · ${getClientPaymentStageLabel(best.stage)}`,
        reason: `Khớp tiền chủ đầu tư khoảng ${best.expected.toLocaleString('vi-VN')} đ.`,
      };
    }

    if (hinted) {
      const schedule = calculateClientPaymentSchedule(hinted, tx.date);
      const open = schedule.stages.find((s) => !s.received && !s.isNotApplicable);
      return {
        kind: 'CLIENT_IN',
        projectId: hinted.id,
        projectCode: hinted.code,
        projectName: hinted.name,
        stage: open?.stage,
        label: `${hinted.code} · tiền vào`,
        reason: 'Nội dung chuyển khoản có mã hoặc tên chủ đầu tư. Chọn đúng đợt trước khi ghi.',
      };
    }

    return {
      kind: 'UNMATCHED',
      label: 'Tiền vào chưa khớp',
      reason: 'Chưa thấy mã dự án hoặc số tiền đợt thu. Chọn dự án và đợt rồi xác nhận.',
    };
  }

  const outProjects = hinted ? [hinted, ...projects.filter((p) => p.id !== hinted.id)] : projects;

  for (const project of outProjects) {
    for (const pr of project.paymentRequests ?? []) {
      if (pr.status !== 'APPROVED_WAITING_PAYMENT') continue;
      const due = Math.round(pr.actualPaymentAmount || pr.requestedAmount || 0);
      const partner = stripDiacritics(pr.partnerName || '');
      const nameHit = partner.length >= 4 && haystackOf(tx).includes(partner);
      if (!amountClose(tx.amount, due) && !(nameHit && amountClose(tx.amount, due))) continue;
      if (!amountClose(tx.amount, due) && !nameHit) continue;
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      return {
        kind: 'DNTT_OUT',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        paymentRequestId: pr.id,
        label: `${project.code} · ĐNTT ${pr.requestNumber}`,
        reason: `Khớp phiếu chờ chi ${pr.partnerName} ${due.toLocaleString('vi-VN')} đ.`,
      };
    }
  }

  for (const project of outProjects) {
    for (const entry of project.kt02Entries ?? []) {
      if (entry.recordState === 'DELETED') continue;
      const metrics = computeKt02RowMetrics(entry);
      const remaining = Math.max(
        0,
        Math.round(metrics.remainingPayableNow || metrics.remainingTotal || 0)
      );
      if (remaining <= 0) continue;
      const vendor = stripDiacritics(entry.vendorName || '');
      const nameHit = vendor.length >= 4 && haystackOf(tx).includes(vendor);
      if (!amountClose(tx.amount, remaining) && !nameHit) continue;
      if (!amountClose(tx.amount, remaining) && remaining > 0 && tx.amount > remaining * 1.05) continue;
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      return {
        kind: 'KT02_OUT',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        kt02EntryId: entry.id,
        label: `${project.code} · KT-02 ${entry.vendorName}`,
        reason: `Khớp khoản còn phải trả ${remaining.toLocaleString('vi-VN')} đ.`,
      };
    }
  }

  const feeText = haystackOf(tx);
  const isFee = /phi chuyen|phi sms|phi quan ly tk|lai vay|phi ngan hang/.test(feeText);
  if (hinted) {
    return {
      kind: 'CREATE_EXPENSE',
      projectId: hinted.id,
      projectCode: hinted.code,
      projectName: hinted.name,
      expenseCategory: isFee ? 'Chi phí quản lý' : 'Chi phí khác',
      label: `${hinted.code} · ghi chi phí`,
      reason: isFee
        ? 'Phí ngân hàng. Xác nhận để ghi vào chi phí dự án.'
        : 'Tiền ra chưa khớp ĐNTT/KT-02. Xác nhận để ghi chi phí mới.',
    };
  }

  return {
    kind: 'UNMATCHED',
    label: 'Tiền ra chưa khớp',
    reason: 'Chọn dự án rồi ghi chi phí, hoặc bỏ qua nếu không thuộc công trình.',
  };
}

export function loadAppliedBankTxIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(APPLIED_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function markBankTxApplied(txId: string): void {
  if (typeof window === 'undefined') return;
  const next = Array.from(new Set([...loadAppliedBankTxIds(), txId]));
  window.localStorage.setItem(APPLIED_STORAGE_KEY, JSON.stringify(next));
}

export function loadBankTxInbox(): BankStatementTransaction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(INBOX_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as BankStatementTransaction[]) : [];
  } catch {
    return [];
  }
}

export function saveBankTxInbox(items: BankStatementTransaction[]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(INBOX_STORAGE_KEY, JSON.stringify(items.slice(0, 400)));
}

export function mergeBankTransactions(
  current: BankStatementTransaction[],
  incoming: BankStatementTransaction[]
): BankStatementTransaction[] {
  const map = new Map<string, BankStatementTransaction>();
  for (const tx of [...incoming, ...current]) {
    if (!map.has(tx.id)) map.set(tx.id, tx);
  }
  return Array.from(map.values()).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
