import {
  AppNotification,
  ExpenseItem,
  Kt02Category,
  Kt02Entry,
  Kt02Installment,
  PoPaymentInstallment,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import {
  insertThongBaoDirect,
  updateDuAnDirect,
  upsertChiPhiExpenseDirect,
} from '../../services/nikkohStore';
import { computeKt02RowMetrics } from '../../utils/kt02';
import { uploadFileToNikkohStorage, type StorageFolder } from '../../services/storageService';
import {
  normalizeReferenceCode,
  stripVietnameseDiacritics,
  type ParsedBankReceipt,
  type ReceiptCategory,
} from './receiptOcrParser';

export type ReconcileActionMode =
  | 'SKIP'
  | 'LINK_EXISTING_KT02'
  | 'LINK_EXISTING_EXPENSE'
  | 'CREATE_NEW_KT02'
  | 'CREATE_NEW_EXPENSE';

export type MissingDocType = 'PO' | 'HĐ' | 'HĐTC' | 'ĐNTT';

export interface BankReceiptLedgerRecord {
  referenceCode: string;
  projectId: string;
  projectCode: string;
  transactionDate: string;
  amount: number;
  recipientName: string;
  recipientAccount: string;
  bankName: string;
  description: string;
  receiptCategory: ReceiptCategory;
  receiptUrl: string;
  receiptFileName: string;
  targetKind: 'KT02' | 'EXPENSE' | 'PO';
  targetId: string;
  missingDocs: MissingDocType[];
  confirmedByName: string;
  confirmedAt: string;
}

export interface ReconciledReceiptRow {
  receipt: ParsedBankReceipt;
  file: File;
  selected: boolean;
  /** Tầng 1: Trùng mã FT / LD trên toàn hệ thống */
  isDuplicateReference: boolean;
  duplicateLocationLabel?: string;
  /** Cảnh báo nội dung CK nhắc tới dự án khác */
  wrongProjectWarning?: string;
  /** Thông tin dòng khớp gợi ý */
  matchedPo?: PurchaseOrder;
  matchedKt02?: Kt02Entry;
  matchedKt02Index?: number;
  matchedExpense?: ExpenseItem;
  matchReasonText?: string;
  reconcileAction: ReconcileActionMode;
  targetKt02Id?: string;
  targetExpenseId?: string;
  targetPoId?: string;
  /** Ghi đè theo biên lai ngân hàng nếu số cũ khác số biên lai */
  oldAmount?: number;
  amountOverrideText?: string;
  /** Cảnh báo thiếu chứng từ PO / HĐTC / ĐNTT */
  missingDocs: MissingDocType[];
}

/**
 * Chuẩn hóa mạnh tên Nhà thầu / NCC tiếng Việt để khớp chính xác giữa biên lai ngân hàng
 * (không dấu, viết tắt HN / HCM / CTY / CP / TNHH / TM / XD) và dòng KT-02 / PO có dấu đầy đủ.
 */
export function normalizeVendorNameForMatch(raw: string): string {
  return stripVietnameseDiacritics(raw)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\btp\s*hcm\b|\btphcm\b/g, 'ho chi minh')
    .replace(/\bhcm\b/g, 'ho chi minh')
    .replace(/\bhn\b/g, 'ha noi')
    .replace(/\bcty\b/g, 'cong ty')
    .replace(/\btnhh\b/g, 'trach nhiem huu han')
    .replace(/\bcp\b/g, 'co phan')
    .replace(/\bmtv\b/g, 'mot thanh vien')
    .replace(/\btm\b/g, 'thuong mai')
    .replace(/\bxd\b/g, 'xay dung')
    .replace(/\bdv\b/g, 'dich vu')
    .replace(/\bsx\b/g, 'san xuat')
    .replace(/\bdt\b/g, 'dau tu')
    .replace(/\bkt\b/g, 'ky thuat')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanVendorTokens(raw: string): string {
  return normalizeVendorNameForMatch(raw)
    .replace(
      /\b(cong ty|trach nhiem huu han|co phan|mot thanh vien|thuong mai|dich vu|xay dung|san xuat|dau tu|ky thuat|ong|ba|anh|chi|mr|mrs|ms)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function vendorSimilarity(a: string, b: string): number {
  const fullA = normalizeVendorNameForMatch(a);
  const fullB = normalizeVendorNameForMatch(b);
  if (!fullA || !fullB) return 0;
  if (fullA === fullB) return 1;

  const na = cleanVendorTokens(a);
  const nb = cleanVendorTokens(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.94;

  const tokA = new Set(na.split(' ').filter((w) => w.length >= 2));
  const tokB = new Set(nb.split(' ').filter((w) => w.length >= 2));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let hits = 0;
  for (const w of tokA) {
    if (tokB.has(w)) hits++;
  }
  const unionSize = Math.max(tokA.size, tokB.size);
  const minSize = Math.min(tokA.size, tokB.size);
  const strictRatio = hits / unionSize;
  const subsetRatio = minSize >= 3 ? hits / minSize : 0;
  return Math.max(strictRatio, subsetRatio * 0.9);
}

function getKt02ContractTotal(entry: Kt02Entry, linkedPo?: PurchaseOrder | null): number {
  const metrics = computeKt02RowMetrics(entry, linkedPo);
  return Math.max(0, Math.round(metrics.effectiveBaseline || metrics.contractValueAfterTax));
}

function getKt02PaidTotal(entry: Kt02Entry): number {
  const metrics = computeKt02RowMetrics(entry);
  return Math.max(0, Math.round(metrics.paidTotal));
}

function getExpenseTotalAmount(exp: ExpenseItem): number {
  const base = Number(exp.preTaxAmount) || 0;
  const vat = Number(exp.vatPercent) || 0;
  const tncn = Number(exp.tncnPercent) || 0;
  return Math.max(0, Math.round(base * (1 + vat / 100 - tncn / 100)));
}

export function getBankReceiptLedgerKey(projectId: string): string {
  return `nikkoh_bank_receipt_ledger_${projectId}`;
}

export async function fetchAllSystemBankReceiptRefs(
  allProjects: Project[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  // 1. Scan in-memory allProjects (kt02 notes, expense notes, paymentRequest vouchers, localStorage)
  for (const proj of allProjects) {
    const label = `[${proj.code}] ${proj.name}`;
    for (const kt of proj.kt02Entries ?? []) {
      if (kt.recordState === 'DELETED') continue;
      for (const inst of kt.installments ?? []) {
        const text = `${inst.note || ''} ${inst.label || ''}`;
        const matches = text.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
        for (const m of matches) map.set(normalizeReferenceCode(m), label);
      }
      const ktNoteMatches = `${kt.note || ''}`.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of ktNoteMatches) map.set(normalizeReferenceCode(m), label);
    }
    for (const exp of proj.expenses ?? []) {
      if (exp.recordState === 'DELETED') continue;
      const expText = `${exp.companyPrepaidVoucher || ''} ${exp.note || ''} ${exp.description || ''}`;
      const matches = expText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) map.set(normalizeReferenceCode(m), label);
    }
    for (const pr of proj.paymentRequests ?? []) {
      const prText = `${pr.voucherNumber || ''} ${pr.note || ''}`;
      const matches = prText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) map.set(normalizeReferenceCode(m), label);
    }
    try {
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getBankReceiptLedgerKey(proj.id));
        if (raw) {
          const list = JSON.parse(raw) as BankReceiptLedgerRecord[];
          for (const rec of list) {
            if (rec.referenceCode) {
              map.set(normalizeReferenceCode(rec.referenceCode), `[${rec.projectCode || proj.code}] ${proj.name}`);
            }
          }
        }
      }
    } catch {
      // ignore local storage issues
    }
  }

  // 2. Scan remote Supabase du_an.sample_header._bankReceiptRefs across ALL projects
  if (isSupabaseConfigured && supabase) {
    try {
      const { data } = await supabase.from('du_an').select('id, code, name, sample_header');
      if (Array.isArray(data)) {
        for (const row of data as Array<{
          id: string;
          code?: string;
          name?: string;
          sample_header?: Record<string, unknown> | null;
        }>) {
          const refs = row.sample_header?._bankReceiptRefs;
          if (Array.isArray(refs)) {
            const label = `[${row.code || row.id}] ${row.name || ''}`.trim();
            for (const item of refs as BankReceiptLedgerRecord[]) {
              if (item?.referenceCode) {
                map.set(normalizeReferenceCode(item.referenceCode), label);
              }
            }
          }
        }
      }
    } catch {
      // fallback to local scan
    }
  }

  return map;
}

export function detectMissingDocsForPayment(
  project: Project,
  po?: PurchaseOrder,
  receiptCategory?: ReceiptCategory
): MissingDocType[] {
  if (receiptCategory === 'INTERNAL_CASH_WITHDRAWAL' || receiptCategory === 'BANK_LOAN_INTEREST') {
    return [];
  }
  if (!po) {
    return ['PO', 'HĐTC', 'ĐNTT'];
  }
  const missing: MissingDocType[] = [];
  const hasCompletedContract =
    Boolean(po.skipContract) ||
    po.contractStatus === 'COMPLETED';
  if (!hasCompletedContract) {
    missing.push(po.partnerType === 'LABOR' ? 'HĐ' : 'HĐTC');
  }

  const hasDntt = (project.paymentRequests ?? []).some(
    (pr) => pr.poId === po.id && pr.status !== 'DRAFT'
  );
  if (!hasDntt) missing.push('ĐNTT');
  return missing;
}

export function formatMissingDocsBadge(missingDocs: MissingDocType[]): string {
  if (missingDocs.length === 0) return '';
  return `⚠️ Đã chi — Chờ hoàn tất ${missingDocs.join(' / ')}`;
}

function detectWrongProjectWarning(
  receipt: ParsedBankReceipt,
  currentProject: Project,
  allProjects: Project[]
): string | undefined {
  const descNorm = stripVietnameseDiacritics(`${receipt.description} ${receipt.recipientName}`);
  if (!descNorm) return undefined;

  const curCode = stripVietnameseDiacritics(currentProject.code || '');
  const curName = stripVietnameseDiacritics(currentProject.name || '');
  const mentionsCurrent =
    (curCode.length >= 3 && descNorm.includes(curCode)) ||
    (curName.length >= 5 && descNorm.includes(curName));
  if (mentionsCurrent) return undefined;

  for (const other of allProjects) {
    if (other.id === currentProject.id) continue;
    const oCode = stripVietnameseDiacritics(other.code || '');
    const oName = stripVietnameseDiacritics(other.name || '');
    const matchedCode = oCode.length >= 4 && descNorm.includes(oCode);
    const matchedName =
      oName.length >= 6 &&
      oName
        .split(' ')
        .filter((w) => w.length >= 4)
        .filter((w) => descNorm.includes(w)).length >= 2;
    if (matchedCode || matchedName) {
      return `⚠️ Nội dung CK nhắc tới dự án khác ([${other.code}] ${other.name}) — Vui lòng kiểm tra kỹ trước khi xác nhận`;
    }
  }
  return undefined;
}

export function reconcileReceiptsAgainstProject(params: {
  receipts: Array<{ receipt: ParsedBankReceipt; file: File }>;
  project: Project;
  allProjects: Project[];
  systemRefs: Map<string, string>;
}): ReconciledReceiptRow[] {
  const { receipts, project, allProjects, systemRefs } = params;
  const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
  const activeKt02 = (project.kt02Entries ?? []).filter(
    (k) => k.recordState !== 'DELETED' && k.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );

  return receipts.map(({ receipt, file }) => {
    const refNorm = normalizeReferenceCode(receipt.referenceCode);
    const duplicateLoc = refNorm ? systemRefs.get(refNorm) : undefined;
    const isDuplicateReference = Boolean(duplicateLoc);
    const wrongProjectWarning = detectWrongProjectWarning(receipt, project, allProjects);

    // Match PO by PO number / contract number inside description, or normalized vendor name / exact amount
    const descUpper = (receipt.description || '').toUpperCase();
    const descNorm = stripVietnameseDiacritics(receipt.description || '');
    const getPoTotal = (po: PurchaseOrder) => {
      if (po.finalSettlementAmount && po.finalSettlementAmount > 0) {
        return Math.round(po.finalSettlementAmount);
      }
      const base = Number(po.preTaxAmount) || 0;
      const vat = Number(po.vatPercent) || 0;
      return Math.max(0, Math.round(base * (1 + vat / 100)));
    };

    const poByCode = activePos.find((po) => {
      const poNo = (po.poNumber || '').trim().toUpperCase();
      const cNo = (po.contractNumber || '').trim().toUpperCase();
      if (poNo.length >= 4 && descUpper.includes(poNo)) return true;
      if (cNo.length >= 4 && descUpper.includes(cNo)) return true;
      return false;
    });

    let matchedPo: PurchaseOrder | undefined = poByCode;
    if (!matchedPo) {
      let bestPoScore = 0;
      for (const po of activePos) {
        const sim = Math.max(
          vendorSimilarity(receipt.recipientName, po.partnerName),
          vendorSimilarity(receipt.description, po.partnerName) * 0.85
        );
        const poTotal = getPoTotal(po);
        const exactAmt = receipt.amountDigits > 0 && poTotal > 0 && poTotal === receipt.amountDigits;
        const score = sim + (exactAmt ? 0.35 : 0);
        if ((sim >= 0.65 || (exactAmt && sim >= 0.3)) && score > bestPoScore) {
          bestPoScore = score;
          matchedPo = po;
        }
      }
    }

    // Match KT-02 row with highest priority: PO link -> PO/Contract number -> normalized vendor + exact amount
    let matchedKt02: Kt02Entry | undefined;
    let matchedKt02Index = -1;
    let matchReasonText: string | undefined;

    if (matchedPo) {
      const idx = activeKt02.findIndex((k) => k.purchaseOrderId === matchedPo!.id);
      if (idx >= 0) {
        matchedKt02 = activeKt02[idx];
        matchedKt02Index = idx + 1;
        matchReasonText = poByCode
          ? `Khớp mã PO/HĐ ${matchedPo.poNumber || matchedPo.contractNumber}`
          : `Khớp tên NCC chuẩn hóa & PO ${matchedPo.poNumber}`;
      }
    }

    if (!matchedKt02) {
      let bestKtScore = 0;
      for (let idx = 0; idx < activeKt02.length; idx++) {
        const k = activeKt02[idx];
        const linkedPo = k.purchaseOrderId
          ? activePos.find((p) => p.id === k.purchaseOrderId)
          : undefined;
        const poNo = (k.poNumberDisplay || linkedPo?.poNumber || '').trim().toUpperCase();
        const cNo = (linkedPo?.contractNumber || '').trim().toUpperCase();
        const matchedCode =
          (poNo.length >= 4 && descUpper.includes(poNo)) ||
          (cNo.length >= 4 && descUpper.includes(cNo));
        const sim = Math.max(
          vendorSimilarity(receipt.recipientName, k.vendorName),
          vendorSimilarity(receipt.description, k.vendorName) * 0.85,
          k.workScope ? vendorSimilarity(descNorm, k.workScope) * 0.75 : 0
        );
        const contractTotal = getKt02ContractTotal(k, linkedPo);
        const exactAmt =
          receipt.amountDigits > 0 && contractTotal > 0 && contractTotal === receipt.amountDigits;
        const score = (matchedCode ? 2 : 0) + sim + (exactAmt ? 0.4 : 0);

        if ((matchedCode || sim >= 0.65 || (exactAmt && sim >= 0.25)) && score > bestKtScore) {
          bestKtScore = score;
          matchedKt02 = k;
          matchedKt02Index = idx + 1;
          matchedPo = linkedPo ?? matchedPo;
          matchReasonText = matchedCode
            ? `Khớp số PO/HĐ trong diễn giải`
            : sim >= 0.9 && exactAmt
            ? `Khớp 100% tên NCC & số tiền HĐ`
            : sim >= 0.65
            ? `Khớp tên NCC chuẩn hóa (${Math.round(sim * 100)}%)`
            : `Khớp số tiền HĐ & tên gần đúng`;
        }
      }
    }

    // Fallback: nếu chỉ có DUY NHẤT 1 dòng KT-02 trùng đúng từng đồng với số tiền trên biên lai
    if (!matchedKt02 && receipt.amountDigits > 0 && receipt.receiptCategory === 'PROJECT_PAYMENT') {
      const exactMatches = activeKt02
        .map((k, idx) => ({ k, idx }))
        .filter(({ k }) => {
          const lp = k.purchaseOrderId
            ? activePos.find((p) => p.id === k.purchaseOrderId)
            : undefined;
          const total = getKt02ContractTotal(k, lp);
          return total > 0 && total === receipt.amountDigits;
        });
      if (exactMatches.length === 1) {
        const only = exactMatches[0];
        matchedKt02 = only.k;
        matchedKt02Index = only.idx + 1;
        matchedPo = only.k.purchaseOrderId
          ? activePos.find((p) => p.id === only.k.purchaseOrderId)
          : matchedPo;
        matchReasonText = `Khớp duy nhất số tiền HĐ (${receipt.amountDigits.toLocaleString('vi-VN')} đ)`;
      }
    }

    // Match Expense row (fallback only when NO KT-02/PO matches)
    const matchedExpense = activeExpenses.find((e) => {
      const sim = vendorSimilarity(
        receipt.recipientName,
        `${e.recipientName || ''} ${e.description || ''}`
      );
      if (sim >= 0.75) return true;
      const amt = getExpenseTotalAmount(e);
      return sim >= 0.45 && amt > 0 && amt === receipt.amountDigits;
    });

    // Determine default reconcile action (always prioritize KT-02 / PO to avoid pushing into Chi phí ngoài!)
    let reconcileAction: ReconcileActionMode = 'CREATE_NEW_EXPENSE';
    let oldAmount: number | undefined;
    let amountOverrideText: string | undefined;

    if (isDuplicateReference) {
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'INTERNAL_CASH_WITHDRAWAL') {
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'BANK_LOAN_INTEREST') {
      reconcileAction = 'CREATE_NEW_EXPENSE';
    } else if (matchedKt02) {
      reconcileAction = 'LINK_EXISTING_KT02';
      const contractTotal = getKt02ContractTotal(matchedKt02, matchedPo);
      const paidSoFar = getKt02PaidTotal(matchedKt02);
      oldAmount = paidSoFar > 0 ? paidSoFar : contractTotal;
      if (receipt.amountDigits > 0 && contractTotal > 0) {
        const nextPaid = paidSoFar + receipt.amountDigits;
        const nextRem = Math.max(0, contractTotal - nextPaid);
        if (paidSoFar === 0 && nextRem === 0) {
          amountOverrideText = `✅ Khớp 100% — Sau xác nhận: ${nextPaid.toLocaleString('vi-VN')} đ / ${contractTotal.toLocaleString('vi-VN')} đ · Còn lại: 0 đ`;
        } else if (nextPaid > contractTotal) {
          amountOverrideText = `⚠️ Vượt tổng HĐ: Đã chi ${paidSoFar.toLocaleString('vi-VN')} đ + Biên lai ${receipt.amountDigits.toLocaleString('vi-VN')} đ > ${contractTotal.toLocaleString('vi-VN')} đ`;
        } else {
          amountOverrideText = `⚡ Cập nhật thanh toán KT-02: ${paidSoFar.toLocaleString('vi-VN')} đ → ${nextPaid.toLocaleString('vi-VN')} đ · Còn lại: ${nextRem.toLocaleString('vi-VN')} đ`;
        }
      }
    } else if (matchedPo) {
      reconcileAction = 'CREATE_NEW_KT02';
    } else if (matchedExpense) {
      reconcileAction = 'LINK_EXISTING_EXPENSE';
      oldAmount = getExpenseTotalAmount(matchedExpense);
      if (oldAmount > 0 && receipt.amountDigits > 0 && oldAmount !== receipt.amountDigits) {
        amountOverrideText = `⚡ Cập nhật theo biên lai NH: ${oldAmount.toLocaleString('vi-VN')} đ → ${receipt.amountDigits.toLocaleString('vi-VN')} đ`;
      }
    } else {
      reconcileAction = 'CREATE_NEW_EXPENSE';
    }

    const effectivePo =
      matchedKt02?.purchaseOrderId
        ? activePos.find((p) => p.id === matchedKt02!.purchaseOrderId) ?? matchedPo
        : matchedPo;

    const missingDocs = detectMissingDocsForPayment(
      project,
      effectivePo,
      receipt.receiptCategory
    );

    const selected =
      !isDuplicateReference &&
      receipt.receiptCategory !== 'INTERNAL_CASH_WITHDRAWAL' &&
      reconcileAction !== 'SKIP';

    return {
      receipt,
      file,
      selected,
      isDuplicateReference,
      duplicateLocationLabel: duplicateLoc,
      wrongProjectWarning,
      matchedPo: effectivePo,
      matchedKt02,
      matchedKt02Index: matchedKt02Index > 0 ? matchedKt02Index : undefined,
      matchedExpense,
      matchReasonText,
      reconcileAction,
      targetKt02Id: matchedKt02?.id,
      targetExpenseId: matchedExpense?.id,
      targetPoId: effectivePo?.id,
      oldAmount,
      amountOverrideText,
      missingDocs,
    };
  });
}

export async function loadProjectBankReceiptLedger(
  projectId: string
): Promise<BankReceiptLedgerRecord[]> {
  let localList: BankReceiptLedgerRecord[] = [];
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(getBankReceiptLedgerKey(projectId));
      if (raw) localList = JSON.parse(raw) as BankReceiptLedgerRecord[];
    }
  } catch {
    localList = [];
  }
  if (!isSupabaseConfigured || !supabase || !projectId) {
    return localList;
  }
  try {
    const { data, error } = await supabase
      .from('du_an')
      .select('sample_header')
      .eq('id', projectId)
      .maybeSingle();
    if (!error && data) {
      const remote = (data as { sample_header?: Record<string, unknown> | null }).sample_header
        ?._bankReceiptRefs;
      if (Array.isArray(remote)) {
        const list = remote as BankReceiptLedgerRecord[];
        try {
          window.localStorage.setItem(getBankReceiptLedgerKey(projectId), JSON.stringify(list));
        } catch {
          // ignore quota warning
        }
        return list;
      }
    }
  } catch {
    // fallback to local
  }
  return localList;
}

export async function persistConfirmedBankReceipts(params: {
  rows: ReconciledReceiptRow[];
  project: Project;
  currentUser: UserAccount;
  onAddExpense?: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: {
      id?: string;
      category: Kt02Category;
      vendorName: string;
      workScope: string;
      preTaxAmount: number;
      vatPercent: number;
      tncnPercent: number;
      variationAmount: number;
      hasWarrantyRetention: boolean;
      warrantyPercent: number;
      note?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}): Promise<{
  ok: boolean;
  appliedCount: number;
  missingDocsAlertCount: number;
  error?: string;
}> {
  const { rows, project, currentUser, onAddExpense, onKt02AddInstallment, onKt02AccountantUpsert } =
    params;
  const toProcess = rows.filter(
    (r) => r.selected && !r.isDuplicateReference && r.reconcileAction !== 'SKIP' && r.receipt.amountDigits > 0
  );
  if (toProcess.length === 0) {
    return { ok: false, appliedCount: 0, missingDocsAlertCount: 0, error: 'Chưa chọn biên lai hợp lệ nào để cập nhật.' };
  }

  const existingLedger = await loadProjectBankReceiptLedger(project.id);
  const newRecords: BankReceiptLedgerRecord[] = [];
  let appliedCount = 0;
  let missingDocsAlertCount = 0;

  for (const row of toProcess) {
    const r = row.receipt;
    const uploadRes = await uploadFileToNikkohStorage(
      row.file,
      'payment-receipts' as StorageFolder,
      project.id
    );
    const receiptUrl = uploadRes.ok && uploadRes.publicUrl ? uploadRes.publicUrl : '';
    const refTag = r.referenceCode ? `[Mã NH: ${r.referenceCode}]` : '';
    const missingBadgeText = formatMissingDocsBadge(row.missingDocs);

    let targetKind: 'KT02' | 'EXPENSE' | 'PO' = 'EXPENSE';
    let targetId = '';

    if (row.reconcileAction === 'LINK_EXISTING_KT02' && row.targetKt02Id) {
      targetKind = 'KT02';
      targetId = row.targetKt02Id;
      const targetKt = (project.kt02Entries ?? []).find((k) => k.id === row.targetKt02Id);
      const refNorm = normalizeReferenceCode(r.referenceCode);
      const paymentNoteParts = [
        refTag,
        r.description,
        receiptUrl ? `Biên lai NH: ${receiptUrl}` : '',
        missingBadgeText,
      ].filter(Boolean);
      const paymentNote = paymentNoteParts.join(' · ');

      // 1) Ghi nhận trực tiếp khoản thanh toán vào kt02Entry.installments (KHÔNG ghi đè VAT/giá trị HĐ gốc!)
      const alreadyInKt02 = Boolean(
        refNorm &&
          (targetKt?.installments ?? []).some(
            (inst) =>
              normalizeReferenceCode(inst.label || '').includes(refNorm) ||
              normalizeReferenceCode(inst.note || '').includes(refNorm)
          )
      );

      let kt02UpdatedViaCallback = false;
      if (!alreadyInKt02 && onKt02AddInstallment) {
        const res = await onKt02AddInstallment(project.id, row.targetKt02Id, {
          label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
          amount: r.amountDigits,
          date: r.transactionDate,
          note: paymentNote,
        });
        kt02UpdatedViaCallback = !res || res.ok !== false;
      }

      // 2) Đồng bộ trạng thái đã thanh toán trực tiếp vào purchaseOrder.installments
      const linkedPoId = targetKt?.purchaseOrderId || row.targetPoId;
      if (linkedPoId && isSupabaseConfigured && supabase) {
        try {
          const { data: freshRow } = await supabase
            .from('du_an')
            .select('sample_header')
            .eq('id', project.id)
            .maybeSingle();
          const freshHeader =
            freshRow &&
            typeof (freshRow as { sample_header?: unknown }).sample_header === 'object' &&
            (freshRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
              ? { ...(freshRow as { sample_header: Record<string, unknown> }).sample_header }
              : {};

          const currentPos = Array.isArray(freshHeader._purchaseOrders)
            ? (freshHeader._purchaseOrders as PurchaseOrder[])
            : (project.purchaseOrders ?? []);

          const nextPos = currentPos.map((po) => {
            if (po.id !== linkedPoId) return po;
            const existingInsts = po.installments ?? [];
            const alreadyInPo = Boolean(
              refNorm &&
                existingInsts.some(
                  (inst) =>
                    inst.isPaid &&
                    inst.voucherNumber &&
                    normalizeReferenceCode(inst.voucherNumber) === refNorm
                )
            );
            if (alreadyInPo) return po;

            // Tìm đợt chưa chi khớp số tiền hoặc đợt duy nhất chưa chi để đánh dấu isPaid = true
            let matchedIdx = existingInsts.findIndex(
              (inst) => !inst.isPaid && Math.abs((Number(inst.amount) || 0) - r.amountDigits) <= 1
            );
            if (matchedIdx < 0) {
              const unpaidIndices = existingInsts
                .map((inst, idx) => (!inst.isPaid ? idx : -1))
                .filter((idx) => idx >= 0);
              if (unpaidIndices.length === 1) {
                matchedIdx = unpaidIndices[0];
              }
            }

            let nextInsts: PoPaymentInstallment[];
            if (matchedIdx >= 0) {
              nextInsts = existingInsts.map((inst, idx) =>
                idx === matchedIdx
                  ? {
                      ...inst,
                      isPaid: true,
                      paidDate: r.transactionDate,
                      voucherNumber: r.referenceCode || inst.voucherNumber,
                      paidByName: currentUser.name,
                    }
                  : inst
              );
            } else {
              const baseAmt = Number(po.preTaxAmount) || 0;
              const poTotal =
                po.finalSettlementAmount && po.finalSettlementAmount > 0
                  ? Math.round(po.finalSettlementAmount)
                  : Math.max(0, Math.round(baseAmt * (1 + (Number(po.vatPercent) || 0) / 100)));
              nextInsts = [
                ...existingInsts,
                {
                  id: `po-inst-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
                  percent:
                    poTotal > 0 ? Math.min(100, Math.round((r.amountDigits / poTotal) * 100)) : 0,
                  amount: r.amountDigits,
                  dueCondition: 'Biên lai chuyển khoản ngân hàng',
                  isPaid: true,
                  paidDate: r.transactionDate,
                  voucherNumber: r.referenceCode || undefined,
                  paidByName: currentUser.name,
                },
              ];
            }
            return { ...po, installments: nextInsts };
          });

          // Fallback an toàn nếu callback KT-02 chưa ghi được -> tự ghi thêm installment vào _kt02Entries
          let nextKt02Header = freshHeader._kt02Entries;
          if (!alreadyInKt02 && !kt02UpdatedViaCallback) {
            const currentKtList = Array.isArray(freshHeader._kt02Entries)
              ? (freshHeader._kt02Entries as Kt02Entry[])
              : (project.kt02Entries ?? []);
            const nowIso = new Date().toISOString();
            const newInst: Kt02Installment = {
              id: `kt02-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
              amount: r.amountDigits,
              date: r.transactionDate,
              note: paymentNote,
              approved: true,
              approvedBy: currentUser.name,
              approvedAt: nowIso,
            };
            nextKt02Header = currentKtList.map((entry) =>
              entry.id === row.targetKt02Id
                ? {
                    ...entry,
                    installments: [...(entry.installments ?? []), newInst],
                    note: missingBadgeText
                      ? `${entry.note || ''} ${missingBadgeText}`.trim()
                      : entry.note,
                    updatedAt: nowIso,
                  }
                : entry
            );
          }

          await supabase
            .from('du_an')
            .update({
              sample_header: {
                ...freshHeader,
                _purchaseOrders: nextPos,
                ...(nextKt02Header ? { _kt02Entries: nextKt02Header } : {}),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', project.id);
        } catch {
          void updateDuAnDirect;
        }
      }
    } else if (row.reconcileAction === 'LINK_EXISTING_EXPENSE' && row.targetExpenseId) {
      targetKind = 'EXPENSE';
      targetId = row.targetExpenseId;
      const existingExp = (project.expenses ?? []).find((e) => e.id === row.targetExpenseId);
      if (existingExp) {
        const updatedExp: ExpenseItem = {
          ...existingExp,
          preTaxAmount: r.amountDigits,
          vatPercent: 0,
          tncnPercent: 0,
          date: r.transactionDate || existingExp.date,
          companyPrepaidVoucher: r.referenceCode || existingExp.companyPrepaidVoucher,
          note: `${existingExp.note || ''} ${refTag} ${missingBadgeText}`.trim(),
          approvalStatus: 'Đã duyệt',
          uncAttachments: receiptUrl
            ? [
                ...(existingExp.uncAttachments ?? []),
                {
                  id: `br-unc-${Date.now()}`,
                  name: uploadRes.fileName || row.file.name,
                  url: receiptUrl,
                  uploadedAt: new Date().toISOString(),
                  uploadedByName: currentUser.name,
                },
              ]
            : existingExp.uncAttachments,
        };
        await upsertChiPhiExpenseDirect(project.id, updatedExp);
      }
    } else if (row.reconcileAction === 'CREATE_NEW_KT02' && onKt02AccountantUpsert) {
      targetKind = 'KT02';
      targetId = row.targetPoId || `kt02-br-${Date.now()}`;
      await onKt02AccountantUpsert(project.id, {
        category: 'Nhà thầu phụ',
        vendorName: r.recipientName || 'Chưa rõ NCC',
        workScope: r.description || `Thanh toán theo biên lai ${r.referenceCode}`,
        preTaxAmount: r.amountDigits,
        vatPercent: 0,
        tncnPercent: 0,
        variationAmount: 0,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        note: `${refTag} ${missingBadgeText} | Ngân hàng: ${r.bankName}`.trim(),
      });
    } else {
      // CREATE_NEW_EXPENSE (bao gồm Chi phí tài chính — Lãi vay)
      const isLoan = r.receiptCategory === 'BANK_LOAN_INTEREST';
      const newExp: ExpenseItem = {
        id: `exp-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: isLoan ? 'Chi phí quản lý' : 'Chi phí khác',
        description: isLoan
          ? `[Chi phí tài chính — Lãi vay] ${r.description || r.referenceCode}`
          : `[Biên lai NH] ${r.recipientName || 'Thanh toán'} — ${r.description || r.referenceCode}`,
        preTaxAmount: r.amountDigits,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: currentUser.name,
        enteredById: currentUser.id,
        enteredByRole: currentUser.role,
        attachmentName: uploadRes.fileName || row.file.name,
        attachmentUrl: receiptUrl || undefined,
        date: r.transactionDate,
        companyPrepaidVoucher: r.referenceCode || undefined,
        recipientName: r.recipientName || undefined,
        bankAccountNumber: r.recipientAccount || undefined,
        bankName: r.bankName || undefined,
        note: `${refTag} ${missingBadgeText}`.trim(),
        isNoPersonalTransfer: true,
        uncAttachments: receiptUrl
          ? [
              {
                id: `br-unc-${Date.now()}`,
                name: uploadRes.fileName || row.file.name,
                url: receiptUrl,
                uploadedAt: new Date().toISOString(),
                uploadedByName: currentUser.name,
              },
            ]
          : undefined,
      };
      targetKind = 'EXPENSE';
      targetId = newExp.id;
      if (onAddExpense) {
        await onAddExpense(project.id, newExp);
      } else {
        await upsertChiPhiExpenseDirect(project.id, newExp);
      }
    }

    const ledgerRec: BankReceiptLedgerRecord = {
      referenceCode: normalizeReferenceCode(r.referenceCode || `NO-REF-${Date.now()}`),
      projectId: project.id,
      projectCode: project.code,
      transactionDate: r.transactionDate,
      amount: r.amountDigits,
      recipientName: r.recipientName,
      recipientAccount: r.recipientAccount,
      bankName: r.bankName,
      description: r.description,
      receiptCategory: r.receiptCategory,
      receiptUrl,
      receiptFileName: uploadRes.fileName || row.file.name,
      targetKind,
      targetId,
      missingDocs: row.missingDocs,
      confirmedByName: currentUser.name,
      confirmedAt: new Date().toISOString(),
    };
    newRecords.push(ledgerRec);
    appliedCount += 1;

    // 3. Push notification to PURCHASING & ACCOUNTANT when PO / HĐTC / ĐNTT is missing
    if (row.missingDocs.length > 0) {
      missingDocsAlertCount += 1;
      const notif: AppNotification = {
        id: `n-bank-missing-${project.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: `${formatMissingDocsBadge(row.missingDocs)} (${project.code})`,
        message: `Đã đối soát biên lai ${r.referenceCode || ''} (${r.amountDigits.toLocaleString('vi-VN')} đ) trả cho "${r.recipientName || 'Chưa rõ NCC'}". Đề nghị Purchasing & Kế toán bổ sung ${row.missingDocs.join(' / ')} hoặc tải bản scan chứng từ gốc.`,
        type: 'warning',
        targetRoles: ['PURCHASING', 'ACCOUNTANT'],
        projectId: project.id,
        targetTab: 'purchaseOrders',
        createdAt: new Date().toISOString(),
        read: false,
      };
      await insertThongBaoDirect(notif);
    }
  }

  // Persist ledger to localStorage & du_an.sample_header._bankReceiptRefs
  const mergedLedger = [...existingLedger, ...newRecords];
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(getBankReceiptLedgerKey(project.id), JSON.stringify(mergedLedger));
    }
  } catch {
    // non-fatal
  }
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: currentRow } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      const existingHeader =
        currentRow &&
        typeof (currentRow as { sample_header?: unknown }).sample_header === 'object' &&
        (currentRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(currentRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};
      await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...existingHeader,
            _bankReceiptRefs: mergedLedger,
          },
        })
        .eq('id', project.id);
    } catch {
      void updateDuAnDirect;
    }
  }

  return { ok: true, appliedCount, missingDocsAlertCount };
}
