import type {
  ClientPaymentStageKey,
  ExpenseCategory,
  Project,
} from '../types/nikkoh';
import { calculateClientPaymentSchedule, getClientPaymentStageLabel } from './clientPayments';
import { computeKt02RowMetrics } from './kt02';
import {
  normalizeBankPaymentCode,
  resolvePoBankCode,
  suggestInstallmentBankCode,
} from './purchaseOrders';
import { shouldCollapseSplitDnttForFullBankPayment } from './paymentRequests';
import {
  asNumber,
  asString,
  normalizeBankReference,
  parseBankDate,
  stripDiacritics,
  type BankStatementTransaction,
  type BankTxDirection,
  type BankTxSource,
} from './cassoNormalize';

export type { BankStatementTransaction, BankTxDirection, BankTxSource };
export {
  normalizeBankReference,
  normalizeCassoPayload,
  normalizeCassoRecord,
  parseBankDate,
  stripDiacritics,
} from './cassoNormalize';

export type BankMatchKind =
  | 'CLIENT_IN'
  | 'DNTT_OUT'
  | 'KT02_OUT'
  | 'EXPENSE_ATTACH'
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
  expenseId?: string;
  alreadyPaid?: boolean;
  expenseCategory?: ExpenseCategory;
  label: string;
  reason: string;
}

const APPLIED_STORAGE_KEY = 'nikkoh_bank_tx_applied_v1';
const INBOX_STORAGE_KEY = 'nikkoh_bank_tx_inbox_v1';

function buildTxId(reference: string, date: string, amount: number, direction: BankTxDirection): string {
  const ref = normalizeBankReference(reference) || 'NOREF';
  return `${ref}|${date}|${Math.abs(Math.round(amount))}|${direction}`;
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

const NAME_STOPWORDS = new Set([
  'cong',
  'ty',
  'tnhh',
  'co',
  'phan',
  'dich',
  'vu',
  'thuong',
  'mai',
  'xay',
  'dung',
  'noi',
  'that',
  'va',
  'viet',
  'nam',
  'cty',
  'dv',
  'tm',
  'sx',
  'san',
  'xuat',
]);

function compactName(value: string): string {
  return stripDiacritics(value).replace(/[^a-z0-9]+/g, '');
}

function distinctiveNameTokens(value: string): string[] {
  return stripDiacritics(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !NAME_STOPWORDS.has(token));
}

function nameHitsHaystack(haystack: string, name: string): boolean {
  const compact = compactName(name);
  if (compact.length >= 6 && haystack.replace(/[^a-z0-9]+/g, '').includes(compact)) {
    return true;
  }
  const tokens = distinctiveNameTokens(name);
  if (tokens.length === 0) return false;
  const last = tokens[tokens.length - 1];
  if (!haystack.includes(last)) return false;
  if (tokens.length === 1) return last.length >= 4;
  return tokens.slice(0, -1).some((token) => token.length >= 3 && haystack.includes(token));
}

function requestNameHit(
  tx: BankStatementTransaction,
  project: Project,
  partnerName: string,
  poId?: string
): boolean {
  const hay = haystackOf(tx);
  const po = (project.purchaseOrders ?? []).find((item) => item.id === poId);
  return [partnerName, po?.partnerName, po?.bankAccountHolder]
    .filter((value): value is string => Boolean(value && String(value).trim()))
    .some((value) => nameHitsHaystack(hay, value));
}

function expenseAmount(expense: { preTaxAmount?: number; vatPercent?: number; tncnPercent?: number }): number {
  const preTax = Math.max(0, Math.round(Number(expense.preTaxAmount) || 0));
  const vat = Math.max(0, Number(expense.vatPercent) || 0);
  const tncn = Math.max(0, Number(expense.tncnPercent) || 0);
  return Math.round(preTax * (1 + vat / 100) * (1 - tncn / 100)) || preTax;
}

function findPoByBankPaymentCode(
  tx: BankStatementTransaction,
  projects: Project[]
): { project: Project; poId: string; installmentOrder?: number } | undefined {
  const hay = normalizeBankPaymentCode(`${tx.description} ${tx.reference}`);
  if (hay.length < 6) return undefined;
  const candidates: Array<{
    project: Project;
    poId: string;
    poCode: string;
    installmentOrder?: number;
  }> = [];
  for (const project of projects) {
    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      const poCode = normalizeBankPaymentCode(resolvePoBankCode(po, project.code));
      if (poCode.length < 6 || !hay.includes(poCode)) continue;
      const inst = hay.match(new RegExp(`${poCode}D(\\d{2})`));
      candidates.push({
        project,
        poId: po.id,
        poCode,
        installmentOrder: inst ? Number(inst[1]) : undefined,
      });
    }
  }
  candidates.sort((a, b) => b.poCode.length - a.poCode.length);
  const best = candidates[0];
  return best
    ? { project: best.project, poId: best.poId, installmentOrder: best.installmentOrder }
    : undefined;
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

  const bankCodeHit = tx.direction === 'OUT' ? findPoByBankPaymentCode(tx, projects) : undefined;
  const hinted = bankCodeHit?.project ?? findProjectByText(tx, projects);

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

  if (bankCodeHit) {
    const unpaidForPo = (bankCodeHit.project.paymentRequests ?? []).filter(
      (pr) => pr.status !== 'PAID' && pr.poId === bankCodeHit.poId
    );
    const matchedPo = (bankCodeHit.project.purchaseOrders ?? []).find((po) => po.id === bankCodeHit.poId);
    const fullPoHit =
      matchedPo && shouldCollapseSplitDnttForFullBankPayment(matchedPo, tx.amount)
        ? unpaidForPo[0]
        : undefined;
    const installmentHit = bankCodeHit.installmentOrder
      ? unpaidForPo.find((pr) => pr.installmentOrder === bankCodeHit.installmentOrder)
      : undefined;
    const amountHit = unpaidForPo.find((pr) =>
      amountClose(tx.amount, Math.round(pr.actualPaymentAmount || pr.requestedAmount || 0))
    );
    const chosen = fullPoHit || installmentHit || amountHit || unpaidForPo[0];
    if (chosen) {
      return {
        kind: 'DNTT_OUT',
        projectId: bankCodeHit.project.id,
        projectCode: bankCodeHit.project.code,
        projectName: bankCodeHit.project.name,
        paymentRequestId: chosen.id,
        label: `${bankCodeHit.project.code} · ${suggestInstallmentBankCode(
          resolvePoBankCode(
            (bankCodeHit.project.purchaseOrders ?? []).find((po) => po.id === bankCodeHit.poId)!,
            bankCodeHit.project.code
          ),
          chosen.installmentOrder || 1
        )}`,
        reason: `Khớp mã chuyển khoản trên sao kê với PO ${chosen.poNumberDisplay || bankCodeHit.poId}.`,
      };
    }
  }

  for (const project of outProjects) {
    for (const po of project.purchaseOrders ?? []) {
      if (!shouldCollapseSplitDnttForFullBankPayment(po, tx.amount)) continue;
      const unpaidForPo = (project.paymentRequests ?? []).filter(
        (pr) => pr.poId === po.id && pr.status !== 'PAID'
      );
      const unpaidSum = unpaidForPo.reduce(
        (sum, pr) => sum + Math.round(pr.actualPaymentAmount || pr.requestedAmount || 0),
        0
      );
      if (unpaidForPo.length < 2 || unpaidSum !== Math.round(tx.amount)) continue;
      const partner = stripDiacritics(po.partnerName || '');
      const nameHit = partner.length >= 4 && haystackOf(tx).includes(partner);
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      return {
        kind: 'DNTT_OUT',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        paymentRequestId: unpaidForPo[0].id,
        label: `${project.code} · ${resolvePoBankCode(po, project.code)}`,
        reason: `Biên lai ${Math.round(tx.amount).toLocaleString('vi-VN')} đ bằng tổng PO ${po.poNumber}. App gộp các ĐNTT tách đợt thành một lần thanh toán.`,
      };
    }
  }

  for (const project of outProjects) {
    const cancelledPoIds = new Set(
      (project.purchaseOrders ?? []).filter((po) => po.status === 'CANCELLED').map((po) => po.id)
    );
    const unpaidRequests = (project.paymentRequests ?? []).filter(
      (pr) => pr.status !== 'PAID' && !cancelledPoIds.has(pr.poId)
    );
    const rankedRequests = [
      ...unpaidRequests.filter((pr) => pr.status === 'APPROVED_WAITING_PAYMENT'),
      ...unpaidRequests.filter((pr) => pr.status !== 'APPROVED_WAITING_PAYMENT'),
    ];
    for (const pr of rankedRequests) {
      const due = Math.round(pr.actualPaymentAmount || pr.requestedAmount || 0);
      const partner = stripDiacritics(pr.partnerName || '');
      const nameHit = partner.length >= 4 && haystackOf(tx).includes(partner);
      if (!amountClose(tx.amount, due) && !(nameHit && amountClose(tx.amount, due))) continue;
      if (!amountClose(tx.amount, due) && !nameHit) continue;
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      const waitingApproval = pr.status !== 'APPROVED_WAITING_PAYMENT';
      return {
        kind: 'DNTT_OUT',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        paymentRequestId: pr.id,
        label: `${project.code} · ĐNTT ${pr.requestNumber}`,
        reason: waitingApproval
          ? `Khớp ĐNTT ${pr.partnerName} ${due.toLocaleString('vi-VN')} đ. Biên lai đã chi, ghi sổ dù hồ sơ app chưa duyệt.`
          : `Khớp phiếu chờ chi ${pr.partnerName} ${due.toLocaleString('vi-VN')} đ.`,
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

  for (const project of outProjects) {
    const cancelledPoIds = new Set(
      (project.purchaseOrders ?? []).filter((po) => po.status === 'CANCELLED').map((po) => po.id)
    );
    for (const pr of project.paymentRequests ?? []) {
      if (pr.status !== 'PAID' || cancelledPoIds.has(pr.poId)) continue;
      const due = Math.round(pr.actualPaymentAmount || pr.requestedAmount || 0);
      if (!amountClose(tx.amount, due)) continue;
      const nameHit = requestNameHit(tx, project, pr.partnerName || '', pr.poId);
      if (!nameHit) continue;
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      const existingVoucher = String(pr.voucherNumber || '').trim();
      if (existingVoucher && normalizeBankReference(existingVoucher) !== normalizeBankReference(tx.reference)) {
        return {
          kind: 'ALREADY_RECORDED',
          projectId: project.id,
          projectCode: project.code,
          projectName: project.name,
          paymentRequestId: pr.id,
          label: `${project.code} · ĐNTT ${pr.requestNumber}`,
          reason: `Khoản này đã thanh toán trên ĐNTT ${pr.partnerName} ${due.toLocaleString('vi-VN')} đ.`,
        };
      }
      return {
        kind: 'DNTT_OUT',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        paymentRequestId: pr.id,
        alreadyPaid: true,
        label: `${project.code} · ĐNTT ${pr.requestNumber}`,
        reason: `ĐNTT ${pr.partnerName} ${due.toLocaleString('vi-VN')} đ đã thanh toán. Gắn mã sao kê vào hồ sơ đã có.`,
      };
    }
  }

  for (const project of outProjects) {
    for (const expense of project.expenses ?? []) {
      if (expense.recordState === 'DELETED' || expense.recordState === 'TRANSFERRED_OUT') continue;
      if (expense.approvalStatus && expense.approvalStatus !== 'Đã duyệt') continue;
      const due = expenseAmount(expense);
      if (!amountClose(tx.amount, due) && !amountClose(tx.amount, Math.round(Number(expense.preTaxAmount) || 0))) {
        continue;
      }
      const hay = haystackOf(tx);
      const nameHit = [expense.recipientName, expense.dntt?.recipientName, expense.description]
        .filter((value): value is string => Boolean(value && String(value).trim()))
        .some((value) => nameHitsHaystack(hay, value));
      const managementHit =
        Boolean(hinted && hinted.id === project.id) &&
        expense.category === 'Chi phí quản lý' &&
        (project.expenses ?? []).filter(
          (item) =>
            item.recordState !== 'DELETED' &&
            item.recordState !== 'TRANSFERRED_OUT' &&
            item.category === 'Chi phí quản lý' &&
            amountClose(tx.amount, Math.round(Number(item.preTaxAmount) || 0))
        ).length === 1;
      if (!nameHit && !managementHit) continue;
      if (hinted && hinted.id !== project.id && !nameHit) continue;
      const existingVoucher = String(expense.companyPrepaidVoucher || '').trim();
      if (existingVoucher && normalizeBankReference(existingVoucher) !== normalizeBankReference(tx.reference)) {
        return {
          kind: 'ALREADY_RECORDED',
          projectId: project.id,
          projectCode: project.code,
          projectName: project.name,
          expenseId: expense.id,
          label: `${project.code} · ${expense.category}`,
          reason: `Khoản ${expense.description} ${due.toLocaleString('vi-VN')} đ đã có trên sổ chi phí.`,
        };
      }
      return {
        kind: 'EXPENSE_ATTACH',
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        expenseId: expense.id,
        label: `${project.code} · ${expense.category}`,
        reason: `Khớp khoản đã khai báo ${expense.description} ${due.toLocaleString('vi-VN')} đ. Gắn mã sao kê, không ghi thêm chi phí mới.`,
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

const BANK_INBOX_SAVE_ERROR =
  'Bộ nhớ tạm trên trình duyệt đã đầy nên chưa lưu được sao kê. Danh sách vẫn xem được trong phiên này.';

const REBUILDABLE_CACHE_KEYS = new Set([
  'nikkoh_staff_avatar_cache',
  'nikkoh_staff_signature_cache',
  'nikkoh_staff_bank_cache',
  'nikkoh_partner_knowledge_base_v1',
  'nikkoh_silent_client_templates_v1',
  'nikkoh_silent_client_templates',
  'nikkoh_contract_templates',
]);

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String(err.name) : '';
  const message = 'message' in err ? String(err.message) : '';
  return name === 'QuotaExceededError' || /exceeded the quota/i.test(message);
}

function listLocalStorageKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key) keys.push(key);
  }
  return keys;
}

function freeRebuildableLocalStorage(): void {
  for (const key of listLocalStorageKeys()) {
    if (key === 'nikkoh_auth_session' || key === INBOX_STORAGE_KEY || key === APPLIED_STORAGE_KEY) {
      continue;
    }
    const raw = window.localStorage.getItem(key) || '';
    const rebuildable =
      REBUILDABLE_CACHE_KEYS.has(key) ||
      key.startsWith('nikkoh_draft_') ||
      key.startsWith('nikkoh_dntt_free_edit_') ||
      key.startsWith('nikkoh_po_contract_free_edit_') ||
      key.startsWith('nikkoh_po_custom_labels_') ||
      key.startsWith('nikkoh_dntt_custom_labels_');
    const bulkyVault =
      (key.startsWith('nikkoh_po_doc_vault_') ||
        key.startsWith('nikkoh_contract_doc_vault_') ||
        key.startsWith('nikkoh_bank_receipt_ledger_')) &&
      (raw.length > 40_000 || /data:(image|application)\//.test(raw) || raw.includes('originalFileBase64'));
    if (rebuildable || bulkyVault) window.localStorage.removeItem(key);
  }
}

function slimBankTxInbox(items: BankStatementTransaction[]): BankStatementTransaction[] {
  return items.slice(0, 800).map((tx) => ({
    id: tx.id,
    reference: tx.reference,
    date: tx.date,
    amount: tx.amount,
    direction: tx.direction,
    description: tx.description,
    counterpartyName: tx.counterpartyName,
    counterpartyAccount: tx.counterpartyAccount,
    bankName: tx.bankName,
    accountNumber: tx.accountNumber,
    ...(typeof tx.balance === 'number' ? { balance: tx.balance } : {}),
    source: tx.source,
  }));
}

function writeLocalStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (err) {
    if (!isQuotaExceededError(err)) return false;
  }
  try {
    freeRebuildableLocalStorage();
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function markBankTxApplied(txId: string): void {
  if (typeof window === 'undefined') return;
  const next = Array.from(new Set([...loadAppliedBankTxIds(), txId]));
  writeLocalStorage(APPLIED_STORAGE_KEY, JSON.stringify(next));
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

export function saveBankTxInbox(
  items: BankStatementTransaction[]
): { ok: true } | { ok: false; error: string } {
  if (typeof window === 'undefined') return { ok: true };
  const slim = slimBankTxInbox(items);
  if (writeLocalStorage(INBOX_STORAGE_KEY, JSON.stringify(slim))) return { ok: true };
  if (writeLocalStorage(INBOX_STORAGE_KEY, JSON.stringify(slim.slice(0, 80)))) return { ok: true };
  return { ok: false, error: BANK_INBOX_SAVE_ERROR };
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
