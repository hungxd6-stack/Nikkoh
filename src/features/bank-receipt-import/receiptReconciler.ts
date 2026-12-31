// @LOCKED-RECONCILER-RULES: TUYET DOI KHONG SUA DOI QUY TAC DOC & DOI CHIEU NAY
import {
  AppNotification,
  ExpenseItem,
  Kt02Category,
  Kt02Entry,
  Kt02Installment,
  PoPaymentInstallment,
  Project,
  PurchaseOrder,
  RoleId,
  SiteAdvanceRequest,
  UserAccount,
} from '../../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import { dispatchZaloWorkNotification } from '../../services/notificationService';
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
  | 'CREATE_NEW_EXPENSE'
  | 'CREATE_SITE_ADVANCE'
  | 'CREATE_TVGS_KT02';

export type MissingDocType =
  | 'PO'
  | 'HĐ'
  | 'HĐTC'
  | 'ĐNTT'
  | 'HĐTVGS'
  | 'Thuế TNCN 10%';

export interface StaffMatchCandidate {
  id: string;
  name: string;
  role: RoleId;
}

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
  targetKind: 'KT02' | 'EXPENSE' | 'PO' | 'ADVANCE';
  targetId: string;
  missingDocs: MissingDocType[];
  confirmedByName: string;
  confirmedAt: string;
}

export interface BankReceiptRefInfo {
  locationLabel: string;
  /** Ngày ghi nhận / chuyển khoản (YYYY-MM-DD hoặc ISO) để hiển thị dd/mm/yyyy khi cảnh báo trùng mã FT */
  date?: string;
}

export type ReceiptConfirmationCase =
  | 'NEW_PAYMENT'
  | 'PAID_WITHOUT_RECEIPT'
  | 'PAID_WITH_RECEIPT';

export interface ReconciledReceiptRow {
  receipt: ParsedBankReceipt;
  file: File;
  selected: boolean;
  /** Phân loại 3 trạng thái để điều phối Pop-up xác nhận tuần tự khi bấm Xác nhận */
  confirmationCase: ReceiptConfirmationCase;
  /** Tầng 1: Trùng mã FT / LD trên toàn hệ thống hoặc trong cùng lô kéo thả */
  isDuplicateReference: boolean;
  isBatchDuplicate?: boolean;
  duplicateLocationLabel?: string;
  duplicateDate?: string;
  duplicateMessage?: string;
  /** Thông tin chứng từ / đợt chi cũ nếu có (dùng trong Pop-up Trường hợp 1 & 2) */
  existingReceiptUrl?: string;
  existingReferenceCode?: string;
  existingPaidDate?: string;
  existingPaidAmount?: number;
  existingInstallmentId?: string;
  /** Cảnh báo nội dung CK nhắc tới dự án khác */
  wrongProjectWarning?: string;
  /** Thông tin dòng khớp gợi ý */
  matchedPo?: PurchaseOrder;
  /** Thông tin đợt thanh toán PO khớp theo paymentTerms / installments (Quy tắc 2) */
  matchedPoInstallmentId?: string;
  matchedPoInstallmentLabel?: string;
  matchedPoInstallmentAmount?: number;
  matchedKt02?: Kt02Entry;
  matchedKt02Index?: number;
  matchedExpense?: ExpenseItem;
  matchedStaffId?: string;
  matchedStaffName?: string;
  matchedStaffRole?: RoleId;
  specialCaseLabel?: string;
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

export interface PoPaymentTermCandidate {
  installmentId?: string;
  index: number;
  label: string;
  percent?: number;
  amount: number;
  isPaid: boolean;
  source: 'installments' | 'paymentStages' | 'paymentTerms' | 'termsNote';
}

export interface PoMatchResult {
  po: PurchaseOrder;
  matchedTerm?: PoPaymentTermCandidate;
  matchedByTotal: boolean;
  matchedByCode: boolean;
  matchedByBankAccount: boolean;
  vendorSim: number;
  score: number;
  reasonText: string;
}

export interface MissingDocActionGuidance {
  hasExistingPo: boolean;
  matchedPo?: PurchaseOrder;
  missingDocs: MissingDocType[];
  statusLabel: string;
  /**
   * 'CREATE_DNTT': Đã có PO trong project.purchaseOrders -> CHỈ hiển thị '💰 Lập ĐNTT bổ sung', CẤM hiển thị '+ Tạo PO bổ sung'
   * 'CREATE_PO': Chưa có bất kỳ PO nào của nhà thầu trong dự án -> hiển thị '+ Tạo PO bổ sung'
   * 'NONE': Đủ chứng từ hoặc loại chi không áp dụng PO/ĐNTT
   */
  recommendedAction: 'CREATE_DNTT' | 'CREATE_PO' | 'NONE';
  actionButtonLabel: string;
}

/**
 * QUY TẮC 2 — Chuẩn hóa tên Nhà thầu / NCC tiếng Việt (bỏ dấu, mở rộng viết tắt):
 * VD: `NOI THAT SP` <-> `CONG TY TNHH THUONG MAI VA SAN XUAT NOI THAT SP`,
 *     `HN` <-> `HA NOI`, `CTY` <-> `CONG TY`, `TM` <-> `THUONG MAI`, `SX` <-> `SAN XUAT`.
 */
export function normalizeVendorNameForMatch(raw: string): string {
  return stripVietnameseDiacritics(raw)
    .replace(/&/g, ' va ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bc\s+ty\b/g, 'cong ty')
    .replace(/\bcty\b/g, 'cong ty')
    .replace(/\bct\b/g, 'cong ty')
    .replace(/\btp\s*hcm\b|\btphcm\b/g, 'ho chi minh')
    .replace(/\bhcm\b/g, 'ho chi minh')
    .replace(/\bhn\b/g, 'ha noi')
    .replace(/\bvn\b/g, 'viet nam')
    .replace(/\btnhh\b/g, 'trach nhiem huu han')
    .replace(/\bcp\b/g, 'co phan')
    .replace(/\bmtv\b/g, 'mot thanh vien')
    .replace(/\btm\b|\btmai\b/g, 'thuong mai')
    .replace(/\bxd\b|\bxdung\b/g, 'xay dung')
    .replace(/\bdv\b|\bdvu\b/g, 'dich vu')
    .replace(/\bsx\b|\bsxuat\b/g, 'san xuat')
    .replace(/\bdt\b|\bdtu\b/g, 'dau tu')
    .replace(/\bkt\b|\bkthuat\b/g, 'ky thuat')
    .replace(/\bkd\b/g, 'kinh doanh')
    .replace(/\bxnk\b/g, 'xuat nhap khau')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanVendorTokens(raw: string): string {
  return normalizeVendorNameForMatch(raw)
    .replace(
      /\b(cong ty|trach nhiem huu han|co phan|mot thanh vien|thuong mai|dich vu|xay dung|san xuat|dau tu|ky thuat|kinh doanh|xuat nhap khau|va|and|ong|ba|anh|chi|mr|mrs|ms)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function stripVendorLocationTail(cleaned: string): string {
  return cleaned
    .replace(/\b(ha noi|ho chi minh|viet nam|chi nhanh|van phong|dai dien)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasWholePhraseBoundary(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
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

  const coreA = stripVendorLocationTail(na);
  const coreB = stripVendorLocationTail(nb);
  if (coreA && coreB && coreA.length >= 4 && coreA === coreB) return 0.98;

  if (
    (na.length >= 4 && hasWholePhraseBoundary(nb, na)) ||
    (nb.length >= 4 && hasWholePhraseBoundary(na, nb))
  ) {
    return 0.95;
  }
  if (
    coreA &&
    coreB &&
    ((coreA.length >= 4 && hasWholePhraseBoundary(coreB, coreA)) ||
      (coreB.length >= 4 && hasWholePhraseBoundary(coreA, coreB)))
  ) {
    return 0.93;
  }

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
  const subsetRatio = minSize >= 2 && hits === minSize ? 0.92 : minSize >= 3 ? hits / minSize : 0;
  return Math.max(strictRatio, subsetRatio * 0.92);
}

function normalizeBankAccountDigits(raw?: string): string {
  return (raw || '').replace(/[^\d]/g, '');
}

/**
 * Lấy danh sách các tổng giá trị hợp lệ của một PO (quyết toán, sau VAT, cộng phụ lục duyệt, nhân công).
 */
export function getPoTotalAmountCandidates(po: PurchaseOrder): number[] {
  const candidates: number[] = [];
  const pushVal = (v?: number) => {
    const rounded = Math.round(Number(v) || 0);
    if (rounded > 0 && !candidates.includes(rounded)) {
      candidates.push(rounded);
    }
  };

  const base = Math.max(0, Math.round(Number(po.preTaxAmount) || 0));
  const vat = Math.max(0, Number(po.vatPercent) || 0);
  const gross = Math.round(base * (1 + vat / 100));
  const approvedAddendumsTotal = (po.inlineAddendums ?? [])
    .filter((a) => a.status === 'APPROVED')
    .reduce((sum, a) => sum + Math.round(Number(a.totalAmount) || 0), 0);

  if (po.finalSettlementAmount && po.finalSettlementAmount > 0) {
    pushVal(po.finalSettlementAmount);
  }
  pushVal(gross);
  if (approvedAddendumsTotal > 0) {
    pushVal(gross + approvedAddendumsTotal);
  }
  if (po.partnerType === 'LABOR') {
    pushVal(po.laborTotalNet);
    pushVal(po.laborTotalGross);
  }
  pushVal(base);
  return candidates;
}

export function getPoPrimaryTotal(po: PurchaseOrder): number {
  if (po.finalSettlementAmount && po.finalSettlementAmount > 0) {
    return Math.round(po.finalSettlementAmount);
  }
  const base = Math.max(0, Math.round(Number(po.preTaxAmount) || 0));
  const vat = Math.max(0, Number(po.vatPercent) || 0);
  return Math.max(0, Math.round(base * (1 + vat / 100)));
}

function parsePaymentTermsTextCandidates(
  rawText: string,
  poTotal: number,
  source: 'paymentTerms' | 'termsNote'
): PoPaymentTermCandidate[] {
  const text = (rawText || '').trim();
  if (!text) return [];
  const results: PoPaymentTermCandidate[] = [];
  const clauses = text
    .split(/\r?\n|[;|]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  clauses.forEach((clause, idx) => {
    const label = clause.length > 68 ? `${clause.slice(0, 65)}...` : clause;
    // Bắt số tiền tường minh (VD: "Đợt 1 - Tạm ứng: 37.026.720 đ" hoặc "37,026,720 VND")
    const amtMatches = clause.matchAll(/(\d{1,3}(?:[.,]\d{3})+|\d{6,12})\s*(?:đ|d|vnd|vnđ)?/gi);
    let foundExplicitAmount = false;
    for (const m of amtMatches) {
      const digits = Number(m[1].replace(/[.,]/g, ''));
      if (Number.isFinite(digits) && digits >= 100_000) {
        foundExplicitAmount = true;
        results.push({
          index: idx,
          label,
          amount: Math.round(digits),
          isPaid: false,
          source,
        });
      }
    }
    // Bắt phần trăm đợt thanh toán (VD: "Tạm ứng 30%", "Đợt 2: 50%") -> quy ra tiền theo poTotal
    if (!foundExplicitAmount && poTotal > 0) {
      const pctMatches = clause.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g);
      for (const pm of pctMatches) {
        const pct = Number(pm[1].replace(',', '.'));
        if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
          const amt = Math.round((poTotal * pct) / 100);
          if (amt > 0) {
            results.push({
              index: idx,
              label,
              percent: pct,
              amount: amt,
              isPaid: false,
              source,
            });
          }
        }
      }
    }
  });

  return results;
}

/**
 * QUY TẮC 2 — Trích xuất toàn bộ các đợt thanh toán của PO từ:
 * `po.installments`, `po.paymentStages`, `po.paymentTerms` (array hoặc chuỗi văn bản) và `po.termsNote`.
 */
export function extractPoPaymentTermCandidates(po: PurchaseOrder): PoPaymentTermCandidate[] {
  const poTotal = getPoPrimaryTotal(po);
  const candidates: PoPaymentTermCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushInstList = (
    list: PoPaymentInstallment[] | undefined,
    source: 'installments' | 'paymentStages'
  ) => {
    if (!Array.isArray(list)) return;
    list.forEach((inst, idx) => {
      if (!inst) return;
      const rawAmt = Math.round(Number(inst.amount) || 0);
      const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
      const computedAmt = rawAmt > 0 ? rawAmt : poTotal > 0 && pct > 0 ? Math.round((poTotal * pct) / 100) : 0;
      if (computedAmt <= 0) return;
      const key = `${inst.id || idx}:${computedAmt}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      candidates.push({
        installmentId: inst.id,
        index: idx,
        label: (inst.label || `Đợt ${idx + 1}`).trim(),
        percent: pct > 0 ? pct : undefined,
        amount: computedAmt,
        isPaid: Boolean(inst.isPaid),
        source,
      });
    });
  };

  pushInstList(po.installments, 'installments');
  pushInstList(po.paymentStages, 'paymentStages');

  // Hỗ trợ trường mở rộng `paymentTerms` nếu dữ liệu PO từ Supabase/legacy có lưu
  const rawPaymentTerms = (po as unknown as { paymentTerms?: unknown }).paymentTerms;
  if (Array.isArray(rawPaymentTerms)) {
    rawPaymentTerms.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object') return;
      const item = rawItem as {
        id?: string;
        label?: string;
        name?: string;
        percent?: number;
        amount?: number;
        isPaid?: boolean;
      };
      const rawAmt = Math.round(Number(item.amount) || 0);
      const pct = Math.max(0, Math.min(100, Number(item.percent) || 0));
      const computedAmt = rawAmt > 0 ? rawAmt : poTotal > 0 && pct > 0 ? Math.round((poTotal * pct) / 100) : 0;
      if (computedAmt <= 0) return;
      const key = `pt:${item.id || idx}:${computedAmt}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      candidates.push({
        installmentId: item.id,
        index: idx,
        label: (item.label || item.name || `Đợt ${idx + 1}`).trim(),
        percent: pct > 0 ? pct : undefined,
        amount: computedAmt,
        isPaid: Boolean(item.isPaid),
        source: 'paymentTerms',
      });
    });
  } else if (typeof rawPaymentTerms === 'string' && rawPaymentTerms.trim()) {
    for (const c of parsePaymentTermsTextCandidates(rawPaymentTerms, poTotal, 'paymentTerms')) {
      const key = `ptstr:${c.amount}:${c.label}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidates.push(c);
      }
    }
  }

  if (typeof po.termsNote === 'string' && po.termsNote.trim()) {
    for (const c of parsePaymentTermsTextCandidates(po.termsNote, poTotal, 'termsNote')) {
      const key = `tn:${c.amount}:${c.label}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidates.push(c);
      }
    }
  }

  return candidates;
}

function findMatchingPoPaymentTerm(
  po: PurchaseOrder,
  amountDigits: number
): PoPaymentTermCandidate | undefined {
  if (amountDigits <= 0) return undefined;
  const terms = extractPoPaymentTermCandidates(po);
  if (terms.length === 0) return undefined;

  // Ưu tiên 1: Đợt chưa chi khớp chính xác từng đồng
  const unpaidExact = terms.find((t) => !t.isPaid && t.amount === amountDigits);
  if (unpaidExact) return unpaidExact;

  // Ưu tiên 2: Đợt chưa chi khớp sai số làm tròn <= 10 đ
  const unpaidNear = terms.find((t) => !t.isPaid && Math.abs(t.amount - amountDigits) <= 10);
  if (unpaidNear) return unpaidNear;

  // Ưu tiên 3: Đợt đã chi khớp chính xác từng đồng (để phát hiện trùng / lưu bổ sung chứng từ)
  const paidExact = terms.find((t) => t.isPaid && t.amount === amountDigits);
  if (paidExact) return paidExact;

  // Ưu tiên 4: Đợt đã chi khớp sai số làm tròn <= 10 đ
  return terms.find((t) => t.isPaid && Math.abs(t.amount - amountDigits) <= 10);
}

/**
 * QUY TẮC 2 — Đối chiếu biên lai với danh sách PO hiện có của dự án:
 * Kiểm tra: (1) Mã PO/HĐ trong diễn giải, (2) STK ngân hàng NCC,
 * (3) Tên NCC chuẩn hóa bỏ dấu/viết tắt, (4) Tổng giá trị PO & Số tiền từng đợt trong paymentTerms/installments.
 */
export function findMatchingPoForReceipt(params: {
  recipientName: string;
  description?: string;
  recipientAccount?: string;
  amountDigits?: number;
  activePos: PurchaseOrder[];
}): PoMatchResult | undefined {
  const {
    recipientName,
    description = '',
    recipientAccount = '',
    amountDigits = 0,
    activePos,
  } = params;
  if (activePos.length === 0) return undefined;

  const descUpper = description.toUpperCase();
  const receiptAcct = normalizeBankAccountDigits(recipientAccount);

  let best: PoMatchResult | undefined;
  const amountOnlyCandidates: PoMatchResult[] = [];

  for (const po of activePos) {
    if (po.status === 'CANCELLED') continue;
    const poNo = (po.poNumber || '').trim().toUpperCase();
    const cNo = (po.contractNumber || '').trim().toUpperCase();
    const matchedByCode =
      (poNo.length >= 4 && descUpper.includes(poNo)) ||
      (cNo.length >= 4 && descUpper.includes(cNo));

    const poAcct = normalizeBankAccountDigits(po.bankAccountNumber);
    const matchedByBankAccount =
      receiptAcct.length >= 6 && poAcct.length >= 6 && receiptAcct === poAcct;

    const vendorSim = Math.max(
      vendorSimilarity(recipientName, po.partnerName),
      po.bankAccountHolder ? vendorSimilarity(recipientName, po.bankAccountHolder) * 0.95 : 0,
      vendorSimilarity(description, po.partnerName) * 0.88
    );

    const matchedTerm = findMatchingPoPaymentTerm(po, amountDigits);
    const totalCandidates = getPoTotalAmountCandidates(po);
    const matchedByTotal =
      amountDigits > 0 &&
      totalCandidates.some((tot) => tot > 0 && Math.abs(tot - amountDigits) <= 10);

    const score =
      (matchedByCode ? 3.0 : 0) +
      (matchedByBankAccount ? 1.5 : 0) +
      vendorSim +
      (matchedTerm ? (matchedTerm.isPaid ? 0.5 : 0.7) : 0) +
      (matchedByTotal ? 0.45 : 0);

    const reasonParts: string[] = [];
    if (matchedByCode) {
      reasonParts.push(`Khớp mã PO/HĐ ${po.poNumber || po.contractNumber}`);
    } else if (matchedByBankAccount) {
      reasonParts.push(`Khớp STK & PO ${po.poNumber}`);
    } else if (vendorSim >= 0.65) {
      reasonParts.push(`Khớp NCC "${po.partnerName}" (${po.poNumber})`);
    } else {
      reasonParts.push(`Khớp PO ${po.poNumber}`);
    }
    if (matchedTerm) {
      reasonParts.push(
        `${matchedTerm.label}: ${matchedTerm.amount.toLocaleString('vi-VN')} đ`
      );
    } else if (matchedByTotal) {
      reasonParts.push(`Tổng PO: ${getPoPrimaryTotal(po).toLocaleString('vi-VN')} đ`);
    }

    const result: PoMatchResult = {
      po,
      matchedTerm,
      matchedByTotal,
      matchedByCode,
      matchedByBankAccount,
      vendorSim,
      score,
      reasonText: reasonParts.join(' — '),
    };

    const isStrongMatch =
      matchedByCode ||
      matchedByBankAccount ||
      vendorSim >= 0.65 ||
      ((Boolean(matchedTerm) || matchedByTotal) && vendorSim >= 0.25);

    if (isStrongMatch) {
      if (!best || score > best.score) {
        best = result;
      }
    } else if (amountDigits > 0 && (Boolean(matchedTerm) || matchedByTotal)) {
      amountOnlyCandidates.push(result);
    }
  }

  if (best) return best;

  // Fallback an toàn: nếu tên OCR nhiễu nhưng chỉ có DUY NHẤT 1 PO trùng đúng số tiền đợt thanh toán / tổng PO
  if (amountOnlyCandidates.length === 1) {
    return amountOnlyCandidates[0];
  }
  return undefined;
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

export function formatDuplicateDateVN(rawDate?: string): string {
  if (!rawDate) return '';
  const trimmed = rawDate.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  const dmyMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmyMatch) return `${dmyMatch[1]}/${dmyMatch[2]}/${dmyMatch[3]}`;
  const dt = new Date(trimmed);
  if (!Number.isNaN(dt.getTime())) {
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const yyyy = dt.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return '';
}

export function formatDuplicateReferenceMessage(refCode: string, rawDate?: string): string {
  const code = refCode.trim() || '(không rõ mã)';
  const dateVN = formatDuplicateDateVN(rawDate);
  return dateVN
    ? `🚫 Trùng mã ${code} — File này đã được cập nhật trước đó (ngày ${dateVN})`
    : `🚫 Trùng mã ${code} — File này đã được cập nhật trước đó`;
}

function recordRefIfEmpty(
  map: Map<string, BankReceiptRefInfo>,
  rawRef: string,
  locationLabel: string,
  date?: string
): void {
  const norm = normalizeReferenceCode(rawRef);
  if (!norm) return;
  const existing = map.get(norm);
  if (!existing) {
    map.set(norm, { locationLabel, date: date || undefined });
  } else if (!existing.date && date) {
    map.set(norm, { locationLabel: existing.locationLabel, date });
  }
}

export async function fetchAllSystemBankReceiptRefs(
  allProjects: Project[]
): Promise<Map<string, BankReceiptRefInfo>> {
  const map = new Map<string, BankReceiptRefInfo>();

  // 1. Scan in-memory allProjects (kt02 notes/installments, expense vouchers, PO installments, paymentRequest vouchers, localStorage)
  for (const proj of allProjects) {
    const label = `[${proj.code}] ${proj.name}`;
    for (const kt of proj.kt02Entries ?? []) {
      if (kt.recordState === 'DELETED') continue;
      for (const inst of kt.installments ?? []) {
        const text = `${inst.note || ''} ${inst.label || ''}`;
        const matches = text.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
        const instDate = inst.date || inst.approvedAt || kt.updatedAt;
        for (const m of matches) recordRefIfEmpty(map, m, label, instDate);
      }
      const ktNoteMatches = `${kt.note || ''}`.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of ktNoteMatches) recordRefIfEmpty(map, m, label, kt.updatedAt || kt.createdAt);
    }
    for (const po of proj.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      for (const inst of po.installments ?? []) {
        if (!inst.isPaid || !inst.voucherNumber) continue;
        const matches = inst.voucherNumber.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
        for (const m of matches) recordRefIfEmpty(map, m, label, inst.paidDate);
      }
    }
    for (const exp of proj.expenses ?? []) {
      if (exp.recordState === 'DELETED') continue;
      const expText = `${exp.companyPrepaidVoucher || ''} ${exp.note || ''} ${exp.description || ''}`;
      const matches = expText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) recordRefIfEmpty(map, m, label, exp.date);
    }
    for (const pr of proj.paymentRequests ?? []) {
      const prText = `${pr.voucherNumber || ''} ${pr.note || ''}`;
      const matches = prText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) recordRefIfEmpty(map, m, label, pr.paidDate || pr.updatedAt || pr.createdAt);
    }
    try {
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getBankReceiptLedgerKey(proj.id));
        if (raw) {
          const list = JSON.parse(raw) as BankReceiptLedgerRecord[];
          for (const rec of list) {
            if (rec.referenceCode) {
              recordRefIfEmpty(
                map,
                rec.referenceCode,
                `[${rec.projectCode || proj.code}] ${proj.name}`,
                rec.confirmedAt || rec.transactionDate
              );
            }
          }
        }
      }
    } catch {
      // ignore local storage issues
    }
  }

  // 2. Scan remote Supabase du_an.sample_header across ALL projects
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
          const header = row.sample_header;
          if (!header) continue;
          const label = `[${row.code || row.id}] ${row.name || ''}`.trim();

          const refs = header._bankReceiptRefs;
          if (Array.isArray(refs)) {
            for (const item of refs as BankReceiptLedgerRecord[]) {
              if (item?.referenceCode) {
                recordRefIfEmpty(map, item.referenceCode, label, item.confirmedAt || item.transactionDate);
              }
            }
          }
          const remoteKt02 = header._kt02Entries;
          if (Array.isArray(remoteKt02)) {
            for (const kt of remoteKt02 as Kt02Entry[]) {
              if (!kt || kt.recordState === 'DELETED') continue;
              for (const inst of kt.installments ?? []) {
                const text = `${inst.note || ''} ${inst.label || ''}`;
                const matches = text.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
                for (const m of matches) recordRefIfEmpty(map, m, label, inst.date || inst.approvedAt);
              }
            }
          }
          const remotePos = header._purchaseOrders;
          if (Array.isArray(remotePos)) {
            for (const po of remotePos as PurchaseOrder[]) {
              if (!po || po.status === 'CANCELLED') continue;
              for (const inst of po.installments ?? []) {
                if (!inst.isPaid || !inst.voucherNumber) continue;
                const matches = inst.voucherNumber.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
                for (const m of matches) recordRefIfEmpty(map, m, label, inst.paidDate);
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
  if (!po || po.status === 'CANCELLED') {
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

export function formatMissingDocsBadge(
  missingDocs: MissingDocType[],
  hasExistingPo?: boolean
): string {
  if (missingDocs.length === 0) return '';
  if (missingDocs.includes('HĐTVGS')) {
    return `⚠️ Đã chi — Chờ bổ sung ${missingDocs.join(' / ')}`;
  }
  // QUY TẮC 3: Đã có PO trong dự án -> hiển thị rõ "Đã có PO — Thiếu HĐTC / ĐNTT"
  const poAlreadyExists =
    typeof hasExistingPo === 'boolean' ? hasExistingPo : !missingDocs.includes('PO');
  if (poAlreadyExists) {
    const filtered = missingDocs.filter((d) => d !== 'PO');
    if (filtered.length === 0) return '';
    return 'Đã có PO — Thiếu HĐTC / ĐNTT';
  }
  return `⚠️ Chưa có PO — Thiếu ${missingDocs.join(' / ')}`;
}

/**
 * QUY TẮC 3 — Đánh giá loại chứng từ còn thiếu và nút thao tác được phép hiển thị:
 * - Nếu nhà thầu ĐÃ CÓ PO trong `project.purchaseOrders`: chỉ hiển thị `Đã có PO — Thiếu HĐTC / ĐNTT`
 *   kèm nút `💰 Lập ĐNTT bổ sung`, CẤM hiển thị nút `+ Tạo PO bổ sung`.
 * - Chỉ khi nhà thầu CHƯA CÓ bất kỳ PO nào trong dự án mới cho phép hiển thị nút `+ Tạo PO bổ sung`.
 */
export function evaluateMissingDocGuidance(params: {
  project: Project;
  matchedPo?: PurchaseOrder;
  vendorName?: string;
  description?: string;
  recipientAccount?: string;
  amountDigits?: number;
  receiptCategory?: ReceiptCategory;
  targetKind?: 'KT02' | 'EXPENSE' | 'PO' | 'ADVANCE';
  targetId?: string;
  reconcileAction?: ReconcileActionMode;
  explicitMissingDocs?: MissingDocType[];
}): MissingDocActionGuidance {
  const {
    project,
    matchedPo,
    vendorName = '',
    description = '',
    recipientAccount = '',
    amountDigits = 0,
    receiptCategory,
    targetKind,
    targetId,
    reconcileAction,
    explicitMissingDocs,
  } = params;

  if (
    receiptCategory === 'INTERNAL_CASH_WITHDRAWAL' ||
    receiptCategory === 'BANK_LOAN_INTEREST' ||
    reconcileAction === 'SKIP' ||
    reconcileAction === 'CREATE_SITE_ADVANCE' ||
    reconcileAction === 'CREATE_NEW_EXPENSE' ||
    reconcileAction === 'LINK_EXISTING_EXPENSE' ||
    targetKind === 'ADVANCE' ||
    targetKind === 'EXPENSE'
  ) {
    return {
      hasExistingPo: false,
      missingDocs: [],
      statusLabel: '',
      recommendedAction: 'NONE',
      actionButtonLabel: '',
    };
  }

  if (reconcileAction === 'CREATE_TVGS_KT02' || explicitMissingDocs?.includes('HĐTVGS')) {
    const tvgsDocs: MissingDocType[] =
      explicitMissingDocs && explicitMissingDocs.length > 0
        ? explicitMissingDocs
        : ['HĐTVGS', 'ĐNTT', 'Thuế TNCN 10%'];
    return {
      hasExistingPo: false,
      missingDocs: tvgsDocs,
      statusLabel: formatMissingDocsBadge(tvgsDocs, false),
      recommendedAction: 'NONE',
      actionButtonLabel: '',
    };
  }

  const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');

  // 1) Tìm PO đã tồn tại trong project.purchaseOrders (ưu tiên matchedPo -> targetId -> đối chiếu chuẩn hóa Quy tắc 2)
  let resolvedPo: PurchaseOrder | undefined =
    matchedPo && matchedPo.status !== 'CANCELLED' ? matchedPo : undefined;

  if (!resolvedPo && targetKind === 'PO' && targetId) {
    resolvedPo = activePos.find((p) => p.id === targetId);
  }
  if (!resolvedPo && targetKind === 'KT02' && targetId) {
    const kt = (project.kt02Entries ?? []).find((k) => k.id === targetId);
    if (kt?.purchaseOrderId) {
      resolvedPo = activePos.find((p) => p.id === kt.purchaseOrderId);
    }
    if (!resolvedPo && kt?.vendorName) {
      resolvedPo = findMatchingPoForReceipt({
        recipientName: kt.vendorName,
        description,
        recipientAccount,
        amountDigits,
        activePos,
      })?.po;
    }
  }
  if (!resolvedPo && (vendorName || description || recipientAccount || amountDigits > 0)) {
    resolvedPo = findMatchingPoForReceipt({
      recipientName: vendorName,
      description,
      recipientAccount,
      amountDigits,
      activePos,
    })?.po;
  }

  if (resolvedPo) {
    const missingDocs = detectMissingDocsForPayment(project, resolvedPo, receiptCategory);
    if (missingDocs.length === 0) {
      return {
        hasExistingPo: true,
        matchedPo: resolvedPo,
        missingDocs: [],
        statusLabel: '',
        recommendedAction: 'NONE',
        actionButtonLabel: '',
      };
    }
    return {
      hasExistingPo: true,
      matchedPo: resolvedPo,
      missingDocs,
      statusLabel: formatMissingDocsBadge(missingDocs, true),
      recommendedAction: 'CREATE_DNTT',
      actionButtonLabel: '💰 Lập ĐNTT bổ sung',
    };
  }

  const hasExplicitMissing = Array.isArray(explicitMissingDocs) && explicitMissingDocs.length > 0;
  if (!hasExplicitMissing && reconcileAction !== 'CREATE_NEW_KT02') {
    return {
      hasExistingPo: false,
      missingDocs: [],
      statusLabel: '',
      recommendedAction: 'NONE',
      actionButtonLabel: '',
    };
  }

  const missingDocs: MissingDocType[] = hasExplicitMissing
    ? explicitMissingDocs
    : ['PO', 'HĐTC', 'ĐNTT'];
  return {
    hasExistingPo: false,
    missingDocs,
    statusLabel: formatMissingDocsBadge(missingDocs, false),
    recommendedAction: 'CREATE_PO',
    actionButtonLabel: '+ Tạo PO bổ sung',
  };
}

export function evaluateReconciledRowMissingDocGuidance(
  project: Project,
  row: ReconciledReceiptRow
): MissingDocActionGuidance {
  return evaluateMissingDocGuidance({
    project,
    matchedPo: row.matchedPo,
    vendorName: row.matchedKt02?.vendorName || row.receipt.recipientName,
    description: row.receipt.description,
    recipientAccount: row.receipt.recipientAccount,
    amountDigits: row.receipt.amountDigits,
    receiptCategory: row.receipt.receiptCategory,
    targetKind: row.targetKt02Id ? 'KT02' : row.targetPoId ? 'PO' : undefined,
    targetId: row.targetKt02Id || row.targetPoId,
    reconcileAction: row.reconcileAction,
    explicitMissingDocs: row.missingDocs,
  });
}

export function evaluateBankReceiptLedgerRecordGuidance(
  project: Project,
  rec: BankReceiptLedgerRecord
): MissingDocActionGuidance {
  return evaluateMissingDocGuidance({
    project,
    vendorName: rec.recipientName,
    description: rec.description,
    recipientAccount: rec.recipientAccount,
    amountDigits: rec.amount,
    receiptCategory: rec.receiptCategory,
    targetKind: rec.targetKind,
    targetId: rec.targetId,
    explicitMissingDocs: rec.missingDocs,
  });
}

export async function fetchCompanyStaffDirectory(): Promise<StaffMatchCandidate[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('nhan_su')
      .select('id, ho_ten, vai_tro, trang_thai');
    if (error || !Array.isArray(data)) return [];
    return (
      data as Array<{ id: string; ho_ten?: string; vai_tro?: string; trang_thai?: string }>
    )
      .filter((row) => Boolean(row.id && row.ho_ten))
      .map((row) => ({
        id: row.id,
        name: String(row.ho_ten || '').trim(),
        role: (row.vai_tro || 'SITE_SUPERVISOR') as RoleId,
      }));
  } catch {
    return [];
  }
}

export function detectSpecialReceiptClassification(
  receipt: ParsedBankReceipt,
  staffDirectory: StaffMatchCandidate[] = []
): {
  isSiteAdvance: boolean;
  isTvgs: boolean;
  matchedStaff?: StaffMatchCandidate;
} {
  const descNorm = stripVietnameseDiacritics(receipt.description || '');
  const recipNorm = stripVietnameseDiacritics(receipt.recipientName || '');
  const combined = `${descNorm} ${recipNorm}`;

  const isSiteAdvance = /\b(tam\s*ung|ung\s*tien|tu\s*ct|tu\s*cong\s*truong)\b/i.test(combined);
  const isTvgs = /\b(tu\s*van\s*giam\s*sat|tvgs|hdtvgs|giam\s*sat\s*cong\s*truong)\b/i.test(combined);

  let matchedStaff: StaffMatchCandidate | undefined;
  let bestScore = 0;
  for (const s of staffDirectory) {
    const sim = vendorSimilarity(receipt.recipientName || '', s.name);
    if (sim >= 0.85 && sim > bestScore) {
      bestScore = sim;
      matchedStaff = s;
    }
  }
  return { isSiteAdvance, isTvgs, matchedStaff };
}

const GENERIC_PROJECT_STOPWORDS = new Set([
  'du',
  'an',
  'cong',
  'trinh',
  'tai',
  'cua',
  'hang',
  'nha',
  'may',
  'van',
  'phong',
  'chi',
  'nhanh',
  'thi',
  'san',
  'cho',
  'va',
  'hn',
  'ha',
  'noi',
  'hcm',
  'tp',
  'tphcm',
  'vn',
  'viet',
  'nam',
  'cty',
  'ty',
  'tnhh',
  'cp',
  'co',
  'phan',
  'dh',
  'dai',
  'hoc',
  'khu',
  'cum',
  'so',
  'the',
  'and',
  'of',
  'in',
  'at',
  'dot',
  'hd',
  'po',
  'tt',
  'ck',
  'toan',
  'truoc',
  'sau',
]);

const GENERIC_BRAND_TOKENS = new Set([
  'star',
  'kitchen',
  'vinyl',
  'cafe',
  'coffee',
  'shop',
  'store',
  'bakery',
  'mart',
  'office',
  'villa',
  'house',
  'hotel',
  'spa',
  'salon',
  'clinic',
  'school',
  'center',
  'centre',
  'tower',
  'building',
  'plaza',
  'mall',
  'market',
  'studio',
  'showroom',
  'restaurant',
  'bistro',
  'bar',
  'club',
  'gym',
  'fitness',
  'factory',
  'warehouse',
  'workshop',
  'project',
  'interior',
  'design',
  'decor',
  'build',
  'work',
  'works',
  'group',
  'vietnam',
]);

/**
 * Các từ phổ biến trong tên đường / địa danh tiếng Việt:
 * ĐƯỢC GIỮ trong cụm 2-3 từ (`duong thanh`, `cau go`, `hung yen`, `ly quoc su`),
 * nhưng TUYỆT ĐỐI KHÔNG được phép đứng một mình để khớp dự án.
 */
const NON_UNIQUE_SINGLE_TOKENS = new Set([
  'duong',
  'pho',
  'ngo',
  'ngach',
  'hem',
  'quan',
  'huyen',
  'phuong',
  'tinh',
  'cau',
  'dong',
  'tay',
  'bac',
  'trung',
  'binh',
  'tan',
  'phu',
  'thai',
  'hoa',
  'minh',
  'thanh',
  'hung',
  'long',
  'quoc',
  'nguyen',
  'tran',
  'pham',
  'hoang',
  'phan',
  'dinh',
  'dang',
  'giay',
  'lang',
  'trai',
]);

export interface ProjectReceiptMatch {
  project: Project;
  matchedKeywords: string[];
  score: number;
  position: number;
  matchedClause: string;
}

function normalizeProjectTextForMatch(raw: string): string {
  return stripVietnameseDiacritics(raw || '')
    .toLowerCase()
    .replace(/\bthanh\s+toan\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findWholePhraseIndex(haystack: string, phrase: string): number {
  if (!haystack || !phrase) return -1;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?:$|\\s)`);
  const m = re.exec(haystack);
  if (!m) return -1;
  return m.index + (m[0].startsWith(' ') ? 1 : 0);
}

export function hasExplicitProjectMarker(description: string): boolean {
  const norm = stripVietnameseDiacritics(description || '').toLowerCase();
  return /\b(?:tai\s+du\s+an|du\s+an|cong\s+trinh)\b/.test(norm);
}

/**
 * QUY TẮC 1 — Kiểm tra phần nội dung dự án (sau `TAI DU AN` / `DU AN` / `CONG TRINH`)
 * có nối 2 dự án bởi chữ `VA` / `&` / `;` / `,` hay không (tránh nhầm chữ `VA` trong tên công ty `TM VA SX`).
 */
export function hasSplitProjectConnector(description: string): boolean {
  const raw = stripVietnameseDiacritics(description || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!raw) return false;
  const markerMatch = raw.match(/\b(?:tai\s+du\s+an|du\s+an|cong\s+trinh)\b/i);
  const segment =
    markerMatch && markerMatch.index !== undefined
      ? raw.slice(markerMatch.index + markerMatch[0].length).trim()
      : raw;
  return /\s+va\s+|\s*&\s*|(?<!\d),(?!\d)|\s*;\s*/.test(segment);
}

export function isSplitPaymentDescription(description: string): boolean {
  return hasSplitProjectConnector(description);
}

/**
 * QUY TẮC 1 — Cắt phần nội dung sau `TAI DU AN` / `DU AN` / `CONG TRINH`,
 * chuẩn hóa bỏ dấu Tiếng Việt và tách các vế nếu biên lai nối 2 dự án bởi chữ `VA` / `&` / `;` / `,`.
 */
export function extractProjectPhrasesFromDescription(description: string): string[] {
  const raw = stripVietnameseDiacritics(description || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!raw) return [];

  const markerMatch = raw.match(/\b(?:tai\s+du\s+an|du\s+an|cong\s+trinh)\b/i);
  const targetSegment =
    markerMatch && markerMatch.index !== undefined
      ? raw.slice(markerMatch.index + markerMatch[0].length).replace(/^[\s:.\-–—,]+/, '').trim()
      : raw;

  if (!targetSegment) return [];

  const clauses = targetSegment
    .split(/\s+(?:va|&)\s+(?:(?:tai\s+)?du\s+an|cong\s+trinh)?\s*|\s*&\s*|\s*;\s*|(?<!\d)\s*,\s*(?!\d)/i)
    .map((c) =>
      c
        .replace(/^[\s:.\-–—]+/, '')
        .replace(/^(?:tai\s+du\s+an|du\s+an|cong\s+trinh)\s+/i, '')
        .replace(/\b(?:theo\s+(?:hd|po|hop\s+dong|don\s+hang)|so\s+tien|ngay\s+\d+).*$/i, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean);

  return clauses.length > 0 ? clauses : [targetSegment];
}

function getContentTokens(raw: string): string[] {
  return normalizeProjectTextForMatch(raw)
    .split(' ')
    .filter((w) => w.length >= 2 && !GENERIC_PROJECT_STOPWORDS.has(w));
}

function extractPrimaryLocationStreet(location?: string): string {
  const raw = stripVietnameseDiacritics(location || '').toLowerCase().trim();
  if (!raw) return '';
  const firstSegment = raw.split(/[,;\-–—]/)[0] || '';
  return firstSegment
    .replace(/\b(?:quan|huyen|phuong|xa|tp|thanh\s+pho|tinh)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildProjectNgrams(tokens: string[]): { bigrams: string[]; trigrams: string[] } {
  const bigrams: string[] = [];
  const trigrams: string[] = [];
  for (let i = 0; i <= tokens.length - 2; i++) {
    bigrams.push(`${tokens[i]} ${tokens[i + 1]}`);
  }
  for (let i = 0; i <= tokens.length - 3; i++) {
    trigrams.push(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return { bigrams, trigrams };
}

/**
 * QUY TẮC 1 — Đối chiếu nghiêm ngặt tên dự án từ `description` của biên lai.
 * Cắt phần sau `TAI DU AN` / `DU AN` / `CONG TRINH`, chuẩn hóa bỏ dấu Tiếng Việt và đối chiếu
 * nghiêm ngặt theo từ khóa địa điểm / tên riêng duy nhất (`57 cau go`, `ly quoc su`, `duong thanh`, `rmit`, `acecook`...);
 * tuyệt đối không khớp nhầm bằng các từ chung như `star`, `kitchen`, `cua hang`, `nha may`, `hn`.
 */
export function matchProjectsFromReceipt(
  receipt: ParsedBankReceipt,
  allProjects: Project[]
): ProjectReceiptMatch[] {
  const rawDesc = receipt.description || '';
  if (!rawDesc.trim() || allProjects.length === 0) return [];

  const clauses = extractProjectPhrasesFromDescription(rawDesc);
  const searchNorm = normalizeProjectTextForMatch(clauses.join(' '));
  const fullDescNorm = normalizeProjectTextForMatch(rawDesc);
  if (!searchNorm && !fullDescNorm) return [];

  // Thống kê tần suất xuất hiện của token / bigram / trigram trên toàn bộ danh sách dự án
  const tokenDocFreq = new Map<string, number>();
  const ngramDocFreq = new Map<string, number>();
  const profiles = allProjects.map((project) => {
    const nameTokens = getContentTokens(project.name || '');
    const locStreet = extractPrimaryLocationStreet(project.location);
    const locTokens = getContentTokens(locStreet);
    const nameNgrams = buildProjectNgrams(nameTokens);
    const locNgrams = buildProjectNgrams(locTokens);

    const tokens = Array.from(new Set([...nameTokens, ...locTokens]));
    const bigrams = Array.from(new Set([...nameNgrams.bigrams, ...locNgrams.bigrams]));
    const trigrams = Array.from(new Set([...nameNgrams.trigrams, ...locNgrams.trigrams]));

    const codeRaw = stripVietnameseDiacritics(project.code || '').toLowerCase().trim();
    const codeNorm = normalizeProjectTextForMatch(project.code || '');
    const nameNorm = normalizeProjectTextForMatch(project.name || '');

    for (const t of tokens) {
      tokenDocFreq.set(t, (tokenDocFreq.get(t) ?? 0) + 1);
    }
    for (const g of new Set([...bigrams, ...trigrams])) {
      ngramDocFreq.set(g, (ngramDocFreq.get(g) ?? 0) + 1);
    }

    return { project, nameTokens, tokens, bigrams, trigrams, codeRaw, codeNorm, nameNorm };
  });

  const matches: ProjectReceiptMatch[] = [];

  for (const prof of profiles) {
    const hay = searchNorm || fullDescNorm;
    let bestScore = 0;
    let firstPos = Number.MAX_SAFE_INTEGER;
    const matchedKeywords: string[] = [];
    let matchedClause = '';

    const recordHit = (phrase: string, scoreAdd: number, pos: number) => {
      if (pos < 0) return;
      if (!matchedKeywords.includes(phrase)) matchedKeywords.push(phrase);
      if (pos < firstPos) firstPos = pos;
      bestScore = Math.max(bestScore, scoreAdd);
    };

    // 1. Khớp chính xác mã dự án (code)
    if (prof.codeNorm.length >= 3 && !/^\d{1,3}$/.test(prof.codeNorm)) {
      const pCode = findWholePhraseIndex(fullDescNorm, prof.codeNorm);
      if (pCode >= 0) {
        recordHit(prof.codeRaw || prof.codeNorm, 130, pCode);
      }
    }

    // 2. Khớp nguyên tên dự án (đã bỏ từ dừng cấu trúc)
    const cleanFullName = prof.nameTokens.join(' ');
    if (cleanFullName.length >= 5) {
      const pFull = findWholePhraseIndex(hay, cleanFullName);
      if (pFull >= 0) {
        recordHit(cleanFullName, 120, pFull);
      }
    }
    if (prof.nameNorm.length >= 6) {
      const pRawFull = findWholePhraseIndex(hay, prof.nameNorm);
      if (pRawFull >= 0) {
        recordHit(prof.nameNorm, 120, pRawFull);
      }
    }

    // 3. Khớp trigram phân biệt duy nhất (VD: "57 cau go", "ly quoc su", "45 duong thanh", "acecook hung yen")
    //    Bắt buộc có ít nhất 2 từ không phải thương hiệu chung / không phải số nhà để tránh "kitchen 57 cau" khớp nhầm "57 cau giay"
    for (const tri of prof.trigrams) {
      const triTokens = tri.split(' ');
      const realTokens = triTokens.filter((t) => !GENERIC_BRAND_TOKENS.has(t) && !/^\d+$/.test(t));
      const hasUniqueAnyToken = triTokens.some(
        (t) => !GENERIC_BRAND_TOKENS.has(t) && (tokenDocFreq.get(t) ?? 0) === 1
      );
      if (realTokens.length < 2 || (ngramDocFreq.get(tri) ?? 0) !== 1) continue;
      const p = findWholePhraseIndex(hay, tri);
      if (p >= 0) {
        recordHit(tri, hasUniqueAnyToken ? 115 : 108, p);
      }
    }

    // 4. Khớp bigram địa điểm / tên riêng duy nhất (VD: "cau go", "ly quoc", "quoc su", "duong thanh", "hung yen")
    //    Bắt buộc cả 2 từ đều không phải thương hiệu chung / số nhà và cả cụm duy nhất trên toàn bộ danh sách dự án
    for (const bi of prof.bigrams) {
      const biTokens = bi.split(' ');
      const realTokens = biTokens.filter((t) => !GENERIC_BRAND_TOKENS.has(t) && !/^\d+$/.test(t));
      if (realTokens.length < 2 || (ngramDocFreq.get(bi) ?? 0) !== 1) continue;
      const hasUniqueToken = realTokens.some((t) => (tokenDocFreq.get(t) ?? 0) === 1);
      const p = findWholePhraseIndex(hay, bi);
      if (p >= 0) {
        recordHit(bi, hasUniqueToken ? 102 : 96, p);
      }
    }

    // 5. Khớp đơn từ phân biệt duy nhất độ dài >= 4 (VD: "rmit", "acecook")
    //    Loại trừ từ thương hiệu chung ("star", "kitchen"...), từ địa danh/đường phố đơn lẻ ("duong", "thanh", "cau"...) và năm (2020-2035)
    for (const tok of prof.tokens) {
      if (tok.length < 4) continue;
      if (GENERIC_BRAND_TOKENS.has(tok)) continue;
      if (NON_UNIQUE_SINGLE_TOKENS.has(tok)) continue;
      if (/^20[2-3]\d$/.test(tok)) continue;
      if (/^\d+$/.test(tok)) continue;
      if ((tokenDocFreq.get(tok) ?? 0) !== 1) continue;
      const p = findWholePhraseIndex(hay, tok);
      if (p >= 0) {
        recordHit(tok, 85, p);
      }
    }

    if (bestScore > 0) {
      // Tìm vế clause tương ứng để hiển thị gợi ý dễ hiểu
      for (const cl of clauses) {
        const clNorm = normalizeProjectTextForMatch(cl);
        if (matchedKeywords.some((kw) => findWholePhraseIndex(clNorm, kw) >= 0)) {
          matchedClause = cl;
          break;
        }
      }
      matches.push({
        project: prof.project,
        matchedKeywords,
        score: bestScore,
        position: firstPos === Number.MAX_SAFE_INTEGER ? 0 : firstPos,
        matchedClause: matchedClause || clauses[0] || '',
      });
    }
  }

  // Sắp xếp theo thứ tự xuất hiện trong diễn giải (quan trọng cho biên lai tách 2 dự án)
  return matches.sort((a, b) => a.position - b.position || b.score - a.score);
}

function detectWrongProjectWarning(
  receipt: ParsedBankReceipt,
  currentProject: Project,
  allProjects: Project[]
): string | undefined {
  const matched = matchProjectsFromReceipt(receipt, allProjects);
  if (matched.length === 0) return undefined;
  if (matched.some((m) => m.project.id === currentProject.id)) return undefined;
  const other = matched[0].project;
  return `⚠️ Nội dung CK nhắc tới dự án khác ([${other.code}] ${other.name}) — Vui lòng kiểm tra kỹ trước khi xác nhận`;
}

function extractFirstReceiptRef(text?: string): string | undefined {
  if (!text) return undefined;
  const m = text.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/i);
  return m ? m[0].trim() : undefined;
}

function extractFirstUrl(text?: string): string | undefined {
  if (!text) return undefined;
  const m = text.match(/https?:\/\/[^\s·|)]+/i);
  return m ? m[0].trim() : undefined;
}

export function reconcileReceiptsAgainstProject(params: {
  receipts: Array<{ receipt: ParsedBankReceipt; file: File }>;
  project: Project;
  allProjects: Project[];
  systemRefs: Map<string, BankReceiptRefInfo | string>;
  pendingPreviewRefs?: Set<string>;
  existingLedger?: BankReceiptLedgerRecord[];
  staffDirectory?: StaffMatchCandidate[];
}): ReconciledReceiptRow[] {
  const {
    receipts,
    project,
    allProjects,
    systemRefs,
    pendingPreviewRefs,
    existingLedger = [],
    staffDirectory = [],
  } = params;
  const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
  const activeKt02 = (project.kt02Entries ?? []).filter(
    (k) => k.recordState !== 'DELETED' && k.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  const seenBatchRefs = new Set<string>(pendingPreviewRefs ? Array.from(pendingPreviewRefs) : []);

  return receipts.map(({ receipt, file }) => {
    const refNorm = normalizeReferenceCode(receipt.referenceCode);
    const rawRefEntry = refNorm ? systemRefs.get(refNorm) : undefined;
    const duplicateInfo: BankReceiptRefInfo | undefined =
      typeof rawRefEntry === 'string'
        ? { locationLabel: rawRefEntry }
        : rawRefEntry;
    const isBatchDuplicate = Boolean(refNorm && !duplicateInfo && seenBatchRefs.has(refNorm));
    if (refNorm && !duplicateInfo) {
      seenBatchRefs.add(refNorm);
    }
    const isDuplicateReference = Boolean(duplicateInfo || isBatchDuplicate);
    const duplicateLoc = duplicateInfo?.locationLabel ?? (isBatchDuplicate ? 'Danh sách đang xem trước' : undefined);
    const duplicateDate = duplicateInfo?.date;
    const duplicateMessage = isDuplicateReference
      ? isBatchDuplicate
        ? `🚫 Trùng mã ${receipt.referenceCode || refNorm} — File này đã có trong danh sách xem trước`
        : formatDuplicateReferenceMessage(receipt.referenceCode || refNorm, duplicateDate)
      : undefined;
    const wrongProjectWarning = detectWrongProjectWarning(receipt, project, allProjects);

    // QUY TẮC 2 — Đối chiếu PO hiện có theo Mã PO/HĐ, STK, Tên NCC chuẩn hóa bỏ dấu/viết tắt,
    // Tổng giá trị PO & Số tiền từng đợt trong `paymentTerms` / `installments` (VD: Đợt 1 - Tạm ứng: 37.026.720 đ)
    const descUpper = (receipt.description || '').toUpperCase();
    const descNorm = stripVietnameseDiacritics(receipt.description || '');

    const poMatch = findMatchingPoForReceipt({
      recipientName: receipt.recipientName,
      description: receipt.description,
      recipientAccount: receipt.recipientAccount,
      amountDigits: receipt.amountDigits,
      activePos,
    });

    let matchedPo: PurchaseOrder | undefined = poMatch?.po;
    let matchedPoTerm: PoPaymentTermCandidate | undefined = poMatch?.matchedTerm;

    // Match KT-02 row with highest priority: PO link -> PO number -> PO vendor name -> normalized vendor + exact amount
    let matchedKt02: Kt02Entry | undefined;
    let matchedKt02Index = -1;
    let matchReasonText: string | undefined = poMatch?.reasonText;

    if (matchedPo) {
      let idx = activeKt02.findIndex(
        (k) =>
          k.purchaseOrderId === matchedPo!.id ||
          (matchedPo!.linkedKt02EntryId && k.id === matchedPo!.linkedKt02EntryId)
      );
      if (idx < 0 && matchedPo.poNumber) {
        const targetPoNo = matchedPo.poNumber.trim().toUpperCase();
        idx = activeKt02.findIndex(
          (k) => (k.poNumberDisplay || '').trim().toUpperCase() === targetPoNo
        );
      }
      if (idx < 0) {
        // Khớp dòng KT-02 cùng nhà thầu với PO (nếu dòng KT-02 chưa gắn purchaseOrderId)
        const poTotal = getPoPrimaryTotal(matchedPo);
        let bestKtForPoScore = 0;
        for (let i = 0; i < activeKt02.length; i++) {
          const k = activeKt02[i];
          if (k.purchaseOrderId && k.purchaseOrderId !== matchedPo.id) continue;
          const vSim = vendorSimilarity(k.vendorName, matchedPo.partnerName);
          if (vSim < 0.8) continue;
          const ktTotal = getKt02ContractTotal(k, matchedPo);
          const sameTotal = poTotal > 0 && ktTotal > 0 && Math.abs(ktTotal - poTotal) <= 10;
          const sc = vSim + (sameTotal ? 0.4 : 0);
          if (sc > bestKtForPoScore) {
            bestKtForPoScore = sc;
            idx = i;
          }
        }
      }
      if (idx >= 0) {
        matchedKt02 = activeKt02[idx];
        matchedKt02Index = idx + 1;
        matchReasonText =
          poMatch?.reasonText ||
          `Khớp tên NCC chuẩn hóa & PO ${matchedPo.poNumber}`;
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
        const linkedPoTerm = linkedPo
          ? findMatchingPoPaymentTerm(linkedPo, receipt.amountDigits)
          : undefined;
        const exactAdvance =
          receipt.amountDigits > 0 &&
          (Number(k.requestedAdvanceAmount) || 0) > 0 &&
          Math.abs(Math.round(Number(k.requestedAdvanceAmount)) - receipt.amountDigits) <= 10;
        const exactAmt =
          receipt.amountDigits > 0 &&
          ((contractTotal > 0 && Math.abs(contractTotal - receipt.amountDigits) <= 10) ||
            Boolean(linkedPoTerm) ||
            exactAdvance);
        const score =
          (matchedCode ? 2 : 0) +
          sim +
          (linkedPoTerm ? 0.55 : 0) +
          (exactAmt ? 0.4 : 0);

        if ((matchedCode || sim >= 0.65 || (exactAmt && sim >= 0.25)) && score > bestKtScore) {
          bestKtScore = score;
          matchedKt02 = k;
          matchedKt02Index = idx + 1;
          matchedPo = linkedPo ?? matchedPo;
          matchedPoTerm = linkedPoTerm ?? matchedPoTerm;
          matchReasonText = matchedCode
            ? `Khớp số PO/HĐ trong diễn giải`
            : linkedPoTerm
            ? `Khớp PO ${linkedPo?.poNumber || ''} — ${linkedPoTerm.label} (${linkedPoTerm.amount.toLocaleString('vi-VN')} đ)`
            : sim >= 0.9 && exactAmt
            ? `Khớp 100% tên NCC & số tiền HĐ`
            : sim >= 0.65
            ? `Khớp tên NCC chuẩn hóa (${Math.round(sim * 100)}%)`
            : `Khớp số tiền HĐ & tên gần đúng`;
        }
      }
    }

    // Fallback: nếu chỉ có DUY NHẤT 1 dòng KT-02 trùng đúng từng đồng với số tiền HĐ hoặc đợt thanh toán PO
    if (!matchedKt02 && receipt.amountDigits > 0 && receipt.receiptCategory === 'PROJECT_PAYMENT') {
      const exactMatches = activeKt02
        .map((k, idx) => {
          const lp = k.purchaseOrderId
            ? activePos.find((p) => p.id === k.purchaseOrderId)
            : undefined;
          const total = getKt02ContractTotal(k, lp);
          const term = lp ? findMatchingPoPaymentTerm(lp, receipt.amountDigits) : undefined;
          const adv = Math.round(Number(k.requestedAdvanceAmount) || 0);
          const isMatch =
            (total > 0 && Math.abs(total - receipt.amountDigits) <= 10) ||
            Boolean(term) ||
            (adv > 0 && Math.abs(adv - receipt.amountDigits) <= 10);
          return { k, idx, lp, term, isMatch };
        })
        .filter((x) => x.isMatch);
      if (exactMatches.length === 1) {
        const only = exactMatches[0];
        matchedKt02 = only.k;
        matchedKt02Index = only.idx + 1;
        matchedPo = only.lp ?? matchedPo;
        matchedPoTerm = only.term ?? matchedPoTerm;
        matchReasonText = only.term
          ? `Khớp duy nhất đợt ${only.term.label} (${only.term.amount.toLocaleString('vi-VN')} đ)`
          : `Khớp duy nhất số tiền HĐ (${receipt.amountDigits.toLocaleString('vi-VN')} đ)`;
      }
    }

    // Khôi phục target từ sổ biên lai nếu trùng mã FT đã lưu trong chính dự án này
    const ledgerMatchByRef = refNorm
      ? existingLedger.find((rec) => normalizeReferenceCode(rec.referenceCode) === refNorm)
      : undefined;
    if (!matchedKt02 && ledgerMatchByRef?.targetKind === 'KT02' && ledgerMatchByRef.targetId) {
      const idx = activeKt02.findIndex((k) => k.id === ledgerMatchByRef.targetId);
      if (idx >= 0) {
        matchedKt02 = activeKt02[idx];
        matchedKt02Index = idx + 1;
        matchedPo = matchedKt02.purchaseOrderId
          ? activePos.find((p) => p.id === matchedKt02!.purchaseOrderId) ?? matchedPo
          : matchedPo;
        matchReasonText = matchReasonText || `Khớp chứng từ đã lưu (${ledgerMatchByRef.referenceCode})`;
      }
    }

    // Match Expense row (fallback only when NO KT-02/PO matches)
    const matchedExpense =
      (ledgerMatchByRef?.targetKind === 'EXPENSE' && ledgerMatchByRef.targetId
        ? activeExpenses.find((e) => e.id === ledgerMatchByRef.targetId)
        : undefined) ||
      activeExpenses.find((e) => {
        const sim = vendorSimilarity(
          receipt.recipientName,
          `${e.recipientName || ''} ${e.description || ''}`
        );
        if (sim >= 0.75) return true;
        const amt = getExpenseTotalAmount(e);
        return sim >= 0.45 && amt > 0 && amt === receipt.amountDigits;
      });

    let effectivePo =
      matchedKt02?.purchaseOrderId
        ? activePos.find((p) => p.id === matchedKt02!.purchaseOrderId) ?? matchedPo
        : matchedPo;
    // Quy tắc 2 & 3: Nếu dòng KT-02 chưa gắn purchaseOrderId nhưng nhà thầu đã có PO trong project.purchaseOrders -> tự liên kết PO có sẵn!
    if (!effectivePo && matchedKt02) {
      const poByKtVendor = findMatchingPoForReceipt({
        recipientName: matchedKt02.vendorName,
        description: receipt.description,
        recipientAccount: receipt.recipientAccount,
        amountDigits: receipt.amountDigits,
        activePos,
      });
      if (poByKtVendor) {
        effectivePo = poByKtVendor.po;
        matchedPoTerm = matchedPoTerm ?? poByKtVendor.matchedTerm;
      }
    }
    if (effectivePo && !matchedPoTerm && receipt.amountDigits > 0) {
      matchedPoTerm = findMatchingPoPaymentTerm(effectivePo, receipt.amountDigits);
    }

    // Phân loại 3 trạng thái: NEW_PAYMENT | PAID_WITHOUT_RECEIPT | PAID_WITH_RECEIPT
    let confirmationCase: ReceiptConfirmationCase = 'NEW_PAYMENT';
    let existingReceiptUrl: string | undefined;
    let existingReferenceCode: string | undefined;
    let existingPaidDate: string | undefined;
    let existingPaidAmount: number | undefined;
    let existingInstallmentId: string | undefined;

    const isSystemDuplicate = Boolean(duplicateInfo);

    if (matchedKt02 && receipt.receiptCategory !== 'BANK_LOAN_INTEREST') {
      const paidSoFar = getKt02PaidTotal(matchedKt02);
      const contractTotal = getKt02ContractTotal(matchedKt02, effectivePo);
      const ktInsts = matchedKt02.installments ?? [];
      const poPaidInsts = (effectivePo?.installments ?? []).filter((i) => i.isPaid);
      const ledgerForKt =
        ledgerMatchByRef ||
        existingLedger.find(
          (rec) => rec.targetKind === 'KT02' && rec.targetId === matchedKt02!.id
        );

      const instMatchingRef = refNorm
        ? ktInsts.find(
            (i) =>
              normalizeReferenceCode(i.label || '').includes(refNorm) ||
              normalizeReferenceCode(i.note || '').includes(refNorm)
          )
        : undefined;
      const instMatchingAmt = ktInsts.find(
        (i) => receipt.amountDigits > 0 && Math.abs((Number(i.amount) || 0) - receipt.amountDigits) <= 10
      );
      const matchingInst =
        instMatchingRef ||
        instMatchingAmt ||
        (ktInsts.length > 0 ? ktInsts[ktInsts.length - 1] : undefined);

      // Nếu biên lai khớp CHÍNH XÁC một đợt CHƯA CHI của PO (VD: Đợt 2 chưa chi khi Đợt 1 đã chi)
      // và chưa trùng mã FT hay dòng chi KT-02 -> vẫn là thanh toán đợt mới (NEW_PAYMENT)!
      const isDistinctUnpaidPoInstallment = Boolean(
        matchedPoTerm &&
          !matchedPoTerm.isPaid &&
          !isSystemDuplicate &&
          !instMatchingRef &&
          (contractTotal === 0 || paidSoFar + receipt.amountDigits <= contractTotal + 10)
      );

      const instRef =
        extractFirstReceiptRef(`${matchingInst?.label || ''} ${matchingInst?.note || ''}`) ||
        poPaidInsts.map((i) => extractFirstReceiptRef(i.voucherNumber)).find(Boolean) ||
        ledgerForKt?.referenceCode;
      const instUrl =
        extractFirstUrl(matchingInst?.note) ||
        ledgerForKt?.receiptUrl ||
        undefined;

      const hasPaidBefore = paidSoFar > 0 || poPaidInsts.length > 0;
      const hasReceiptBefore = Boolean(instUrl || instRef || isSystemDuplicate);

      if ((hasPaidBefore && !isDistinctUnpaidPoInstallment) || isSystemDuplicate) {
        existingInstallmentId = matchingInst?.id;
        existingPaidAmount =
          matchingInst?.amount ??
          ledgerForKt?.amount ??
          (paidSoFar > 0 ? paidSoFar : poPaidInsts[0]?.amount);
        existingPaidDate =
          matchingInst?.date ??
          poPaidInsts[0]?.paidDate ??
          ledgerForKt?.transactionDate ??
          duplicateDate;
        existingReferenceCode = instRef ?? (isSystemDuplicate ? receipt.referenceCode : undefined);
        existingReceiptUrl = instUrl;
        confirmationCase = hasReceiptBefore ? 'PAID_WITH_RECEIPT' : 'PAID_WITHOUT_RECEIPT';
      }
    } else if (!effectivePo && matchedExpense && receipt.receiptCategory !== 'BANK_LOAN_INTEREST') {
      const ledgerForExp =
        ledgerMatchByRef ||
        existingLedger.find(
          (rec) => rec.targetKind === 'EXPENSE' && rec.targetId === matchedExpense.id
        );
      const expRef =
        extractFirstReceiptRef(
          `${matchedExpense.companyPrepaidVoucher || ''} ${matchedExpense.note || ''}`
        ) || ledgerForExp?.referenceCode;
      const expUrl =
        matchedExpense.uncAttachments?.[0]?.url ||
        matchedExpense.attachmentUrl ||
        ledgerForExp?.receiptUrl ||
        undefined;
      const alreadyPaidExp =
        matchedExpense.approvalStatus === 'Đã duyệt' || getExpenseTotalAmount(matchedExpense) > 0;

      if (alreadyPaidExp || isSystemDuplicate) {
        existingPaidAmount = getExpenseTotalAmount(matchedExpense) || ledgerForExp?.amount;
        existingPaidDate = matchedExpense.date || ledgerForExp?.transactionDate || duplicateDate;
        existingReferenceCode = expRef ?? (isSystemDuplicate ? receipt.referenceCode : undefined);
        existingReceiptUrl = expUrl;
        confirmationCase =
          expUrl || expRef || isSystemDuplicate ? 'PAID_WITH_RECEIPT' : 'PAID_WITHOUT_RECEIPT';
      }
    } else if (isSystemDuplicate) {
      confirmationCase = 'PAID_WITH_RECEIPT';
      existingReferenceCode = ledgerMatchByRef?.referenceCode ?? receipt.referenceCode;
      existingPaidDate = ledgerMatchByRef?.transactionDate ?? duplicateDate;
      existingPaidAmount = ledgerMatchByRef?.amount ?? receipt.amountDigits;
      existingReceiptUrl = ledgerMatchByRef?.receiptUrl;
    }

    // Nhận diện trường hợp đặc thù: Nhân sự / Tạm ứng công trường / Tư vấn giám sát
    const special = detectSpecialReceiptClassification(receipt, staffDirectory);
    let specialCaseLabel: string | undefined;

    // Determine default reconcile action (KHÔNG chặn trước các đơn PAID_WITH_RECEIPT ở bảng xem trước;
    // chỉ hỏi Pop-up lần lượt khi bấm nút Xác nhận!)
    let reconcileAction: ReconcileActionMode = 'CREATE_NEW_EXPENSE';
    let oldAmount: number | undefined;
    let amountOverrideText: string | undefined;
    let missingDocsOverride: MissingDocType[] | undefined;

    if (isBatchDuplicate) {
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'INTERNAL_CASH_WITHDRAWAL') {
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'BANK_LOAN_INTEREST') {
      reconcileAction = 'CREATE_NEW_EXPENSE';
      missingDocsOverride = [];
    } else if (matchedKt02) {
      reconcileAction = 'LINK_EXISTING_KT02';
      const contractTotal = getKt02ContractTotal(matchedKt02, effectivePo);
      const paidSoFar = getKt02PaidTotal(matchedKt02);
      oldAmount = paidSoFar > 0 ? paidSoFar : contractTotal;
      if (confirmationCase === 'PAID_WITHOUT_RECEIPT') {
        amountOverrideText = `ℹ️ Đã xác nhận chi (${paidSoFar.toLocaleString('vi-VN')} đ) — Bấm Xác nhận để lưu chứng từ`;
      } else if (confirmationCase === 'PAID_WITH_RECEIPT') {
        amountOverrideText = `ℹ️ Đã chi & có chứng từ — Bấm Xác nhận để hỏi ghi đè`;
      } else if (receipt.amountDigits > 0 && contractTotal > 0) {
        const nextPaid = paidSoFar + receipt.amountDigits;
        const nextRem = Math.max(0, contractTotal - nextPaid);
        if (matchedPoTerm && !matchedPoTerm.isPaid) {
          amountOverrideText = `✅ Khớp ${matchedPoTerm.label} (${matchedPoTerm.amount.toLocaleString('vi-VN')} đ) · Sau xác nhận: ${nextPaid.toLocaleString('vi-VN')} đ / ${contractTotal.toLocaleString('vi-VN')} đ · Còn lại: ${nextRem.toLocaleString('vi-VN')} đ`;
        } else if (paidSoFar === 0 && nextRem === 0) {
          amountOverrideText = `✅ Khớp 100% — Sau xác nhận: ${nextPaid.toLocaleString('vi-VN')} đ / ${contractTotal.toLocaleString('vi-VN')} đ · Còn lại: 0 đ`;
        } else if (nextPaid > contractTotal) {
          amountOverrideText = `⚠️ Vượt tổng HĐ: Đã chi ${paidSoFar.toLocaleString('vi-VN')} đ + Biên lai ${receipt.amountDigits.toLocaleString('vi-VN')} đ > ${contractTotal.toLocaleString('vi-VN')} đ`;
        } else {
          amountOverrideText = `⚡ Cập nhật thanh toán KT-02: ${paidSoFar.toLocaleString('vi-VN')} đ → ${nextPaid.toLocaleString('vi-VN')} đ · Còn lại: ${nextRem.toLocaleString('vi-VN')} đ`;
        }
      }
    } else if (effectivePo) {
      // Đã có PO sẵn trong project.purchaseOrders -> tạo dòng KT-02 gắn thẳng vào PO hiện có, tuyệt đối không tạo PO mới
      reconcileAction = 'CREATE_NEW_KT02';
      const poTotal = getPoPrimaryTotal(effectivePo);
      if (matchedPoTerm) {
        amountOverrideText = `✅ Gắn vào PO ${effectivePo.poNumber} (${matchedPoTerm.label}: ${matchedPoTerm.amount.toLocaleString('vi-VN')} đ / Tổng PO: ${poTotal.toLocaleString('vi-VN')} đ)`;
      } else if (poTotal > 0) {
        amountOverrideText = `✅ Gắn vào PO ${effectivePo.poNumber} (Tổng PO: ${poTotal.toLocaleString('vi-VN')} đ)`;
      }
    } else if (matchedExpense) {
      reconcileAction = 'LINK_EXISTING_EXPENSE';
      oldAmount = getExpenseTotalAmount(matchedExpense);
      if (confirmationCase === 'PAID_WITHOUT_RECEIPT') {
        amountOverrideText = `ℹ️ Đã xác nhận chi (${oldAmount.toLocaleString('vi-VN')} đ) — Bấm Xác nhận để lưu chứng từ`;
      } else if (confirmationCase === 'PAID_WITH_RECEIPT') {
        amountOverrideText = `ℹ️ Đã chi & có chứng từ — Bấm Xác nhận để hỏi ghi đè`;
      } else if (oldAmount > 0 && receipt.amountDigits > 0 && oldAmount !== receipt.amountDigits) {
        amountOverrideText = `⚡ Cập nhật theo biên lai NH: ${oldAmount.toLocaleString('vi-VN')} đ → ${receipt.amountDigits.toLocaleString('vi-VN')} đ`;
      }
    } else if (isSystemDuplicate && ledgerMatchByRef) {
      reconcileAction =
        ledgerMatchByRef.targetKind === 'KT02'
          ? 'LINK_EXISTING_KT02'
          : ledgerMatchByRef.targetKind === 'ADVANCE'
          ? 'CREATE_SITE_ADVANCE'
          : 'LINK_EXISTING_EXPENSE';
      amountOverrideText = `ℹ️ Đã cập nhật trước đó — Bấm Xác nhận để hỏi ghi đè`;
    } else if (special.isSiteAdvance) {
      reconcileAction = 'CREATE_SITE_ADVANCE';
      specialCaseLabel = special.matchedStaff
        ? `Tạm ứng công trường — ${special.matchedStaff.name}`
        : 'Tạm ứng công trường (chờ hoàn ứng)';
      missingDocsOverride = [];
    } else if (special.isTvgs) {
      reconcileAction = 'CREATE_TVGS_KT02';
      specialCaseLabel = special.matchedStaff
        ? `Tư vấn giám sát — ${special.matchedStaff.name}`
        : 'Chi phí Tư vấn giám sát / Nhân sự công trường';
      missingDocsOverride = ['HĐTVGS', 'ĐNTT', 'Thuế TNCN 10%'];
    } else if (receipt.receiptCategory === 'PROJECT_PAYMENT') {
      // Dự án chưa có dòng PO / KT-02 khớp -> gợi ý tạo mới dòng Nhà thầu / PO (Thiếu chứng từ)
      reconcileAction = 'CREATE_NEW_KT02';
      specialCaseLabel = 'Dự án chưa có PO khớp — tạo dòng KT-02 thiếu chứng từ';
      missingDocsOverride = ['PO', 'HĐTC', 'ĐNTT'];
    } else {
      reconcileAction = 'CREATE_NEW_EXPENSE';
    }

    const missingDocs =
      missingDocsOverride !== undefined
        ? missingDocsOverride
        : detectMissingDocsForPayment(project, effectivePo, receipt.receiptCategory);

    const selected =
      !isBatchDuplicate &&
      receipt.receiptCategory !== 'INTERNAL_CASH_WITHDRAWAL' &&
      reconcileAction !== 'SKIP';

    return {
      receipt,
      file,
      selected,
      confirmationCase,
      isDuplicateReference,
      isBatchDuplicate,
      duplicateLocationLabel: duplicateLoc,
      duplicateDate,
      duplicateMessage,
      existingReceiptUrl,
      existingReferenceCode,
      existingPaidDate,
      existingPaidAmount,
      existingInstallmentId,
      wrongProjectWarning,
      matchedPo: effectivePo,
      matchedPoInstallmentId: matchedPoTerm?.installmentId,
      matchedPoInstallmentLabel: matchedPoTerm?.label,
      matchedPoInstallmentAmount: matchedPoTerm?.amount,
      matchedKt02,
      matchedKt02Index: matchedKt02Index > 0 ? matchedKt02Index : undefined,
      matchedExpense,
      matchedStaffId: special.matchedStaff?.id,
      matchedStaffName: special.matchedStaff?.name,
      matchedStaffRole: special.matchedStaff?.role,
      specialCaseLabel,
      matchReasonText,
      reconcileAction,
      targetKt02Id: matchedKt02?.id ?? (ledgerMatchByRef?.targetKind === 'KT02' ? ledgerMatchByRef.targetId : undefined),
      targetExpenseId: matchedExpense?.id ?? (ledgerMatchByRef?.targetKind === 'EXPENSE' ? ledgerMatchByRef.targetId : undefined),
      targetPoId: effectivePo?.id,
      oldAmount,
      amountOverrideText,
      missingDocs,
    };
  });
}

/**
 * Helper dùng chung cho GlobalBankReceiptModal & ProjectBankReceiptDropzone:
 * Lấy danh sách lựa chọn KT-02 / Chi phí ngoài còn hoạt động của một dự án.
 */
export function getReconciledTargetOptions(project: Project): {
  activeKt02: Kt02Entry[];
  activeExpenses: ExpenseItem[];
} {
  const activeKt02 = (project.kt02Entries ?? []).filter(
    (k) => k.recordState !== 'DELETED' && k.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  return { activeKt02, activeExpenses };
}

/**
 * Helper dùng chung: tính số tiền HĐ / PO và số tiền còn lại gợi ý cho biên lai tách 2 dự án.
 */
export function getKt02SuggestedAmounts(row?: ReconciledReceiptRow): {
  contractTotal: number;
  remaining: number;
  installmentAmount: number;
} {
  if (!row) return { contractTotal: 0, remaining: 0, installmentAmount: 0 };
  const installmentAmount = Math.max(0, Math.round(row.matchedPoInstallmentAmount || 0));
  if (row.matchedKt02) {
    const m = computeKt02RowMetrics(row.matchedKt02, row.matchedPo);
    const contractTotal = Math.max(0, Math.round(m.effectiveBaseline || m.contractValueAfterTax));
    const paidSoFar = Math.max(0, Math.round(m.paidTotal));
    return {
      contractTotal,
      remaining: Math.max(0, contractTotal - paidSoFar),
      installmentAmount,
    };
  }
  if (row.matchedPo) {
    const contractTotal = getPoPrimaryTotal(row.matchedPo);
    const paidSoFar = (row.matchedPo.installments ?? [])
      .filter((i) => i.isPaid)
      .reduce((s, i) => s + Math.round(Number(i.amount) || 0), 0);
    return {
      contractTotal,
      remaining: Math.max(0, contractTotal - paidSoFar),
      installmentAmount,
    };
  }
  return { contractTotal: 0, remaining: 0, installmentAmount };
}

/**
 * Helper dùng chung khi người dùng đổi đích KT-02 / Chi phí ngoài / Hành động trên UI đối soát.
 */
export function buildUpdatedReconciledTarget(params: {
  proj: Project;
  projLedger: BankReceiptLedgerRecord[];
  currentRow: ReconciledReceiptRow;
  value: string;
}): ReconciledReceiptRow {
  const { proj, projLedger, currentRow, value } = params;
  const r = currentRow.receipt;
  const activePos = (proj.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');

  if (value.startsWith('KT02:')) {
    const nextId = value.slice(5);
    const { activeKt02 } = getReconciledTargetOptions(proj);
    const nextIdx = activeKt02.findIndex((k) => k.id === nextId);
    const nextKt = nextIdx >= 0 ? activeKt02[nextIdx] : undefined;
    let nextPo = nextKt?.purchaseOrderId
      ? activePos.find((p) => p.id === nextKt.purchaseOrderId)
      : undefined;
    if (!nextPo && nextKt?.vendorName) {
      nextPo = findMatchingPoForReceipt({
        recipientName: nextKt.vendorName,
        description: r.description,
        recipientAccount: r.recipientAccount,
        amountDigits: r.amountDigits,
        activePos,
      })?.po;
    }
    const matchedTerm = nextPo ? findMatchingPoPaymentTerm(nextPo, r.amountDigits) : undefined;
    const m = nextKt ? computeKt02RowMetrics(nextKt, nextPo) : null;
    const paidSoFar = m ? Math.max(0, Math.round(m.paidTotal)) : 0;
    const ledgerForKt = projLedger.find(
      (rec) => rec.targetKind === 'KT02' && rec.targetId === nextId
    );
    const hasPaidBefore =
      paidSoFar > 0 || Boolean(nextPo?.installments?.some((i) => i.isPaid));
    const hasReceipt =
      Boolean(ledgerForKt?.receiptUrl || ledgerForKt?.referenceCode) ||
      (nextKt?.installments ?? []).some((i) =>
        /https?:\/\/|\bFT\d{8,}|\bLD\d{6,}/i.test(`${i.label || ''} ${i.note || ''}`)
      ) ||
      Boolean(
        nextPo?.installments?.some(
          (i) => i.isPaid && i.voucherNumber && /\bFT\d{8,}|\bLD\d{6,}/i.test(i.voucherNumber)
        )
      );
    const nextCase: ReceiptConfirmationCase =
      hasPaidBefore || Boolean(currentRow.isDuplicateReference && !currentRow.isBatchDuplicate)
        ? hasReceipt || Boolean(currentRow.isDuplicateReference && !currentRow.isBatchDuplicate)
          ? 'PAID_WITH_RECEIPT'
          : 'PAID_WITHOUT_RECEIPT'
        : 'NEW_PAYMENT';

    return {
      ...currentRow,
      reconcileAction: 'LINK_EXISTING_KT02',
      confirmationCase: nextCase,
      targetKt02Id: nextId,
      targetExpenseId: undefined,
      targetPoId: nextPo?.id,
      matchedKt02: nextKt,
      matchedKt02Index: nextIdx >= 0 ? nextIdx + 1 : undefined,
      matchedPo: nextPo,
      matchedPoInstallmentId: matchedTerm?.installmentId,
      matchedPoInstallmentLabel: matchedTerm?.label,
      matchedPoInstallmentAmount: matchedTerm?.amount,
      existingPaidAmount: paidSoFar > 0 ? paidSoFar : undefined,
      existingReceiptUrl: ledgerForKt?.receiptUrl,
      existingReferenceCode: ledgerForKt?.referenceCode,
      existingPaidDate: ledgerForKt?.transactionDate,
      missingDocs: detectMissingDocsForPayment(proj, nextPo, r.receiptCategory),
    };
  }

  if (value.startsWith('EXP:')) {
    const nextId = value.slice(4);
    const { activeExpenses } = getReconciledTargetOptions(proj);
    const exp = activeExpenses.find((e) => e.id === nextId);
    const ledgerForExp = projLedger.find(
      (rec) => rec.targetKind === 'EXPENSE' && rec.targetId === nextId
    );
    const expUrl = exp?.uncAttachments?.[0]?.url || exp?.attachmentUrl || ledgerForExp?.receiptUrl;
    const hasReceipt =
      Boolean(expUrl || ledgerForExp?.referenceCode) ||
      /\b(?:FT\d{8,}|LD\d{6,})/i.test(`${exp?.companyPrepaidVoucher || ''} ${exp?.note || ''}`);
    const nextCase: ReceiptConfirmationCase = exp
      ? hasReceipt
        ? 'PAID_WITH_RECEIPT'
        : 'PAID_WITHOUT_RECEIPT'
      : 'NEW_PAYMENT';

    return {
      ...currentRow,
      reconcileAction: 'LINK_EXISTING_EXPENSE',
      confirmationCase: nextCase,
      targetExpenseId: nextId,
      targetKt02Id: undefined,
      matchedExpense: exp,
      existingReceiptUrl: expUrl,
      existingReferenceCode: ledgerForExp?.referenceCode || exp?.companyPrepaidVoucher,
      existingPaidDate: exp?.date || ledgerForExp?.transactionDate,
      existingPaidAmount: exp?.preTaxAmount || ledgerForExp?.amount,
    };
  }

  const mode: ReconcileActionMode =
    value === 'CREATE_NEW_KT02'
      ? 'CREATE_NEW_KT02'
      : value === 'CREATE_SITE_ADVANCE'
      ? 'CREATE_SITE_ADVANCE'
      : value === 'CREATE_TVGS_KT02'
      ? 'CREATE_TVGS_KT02'
      : 'CREATE_NEW_EXPENSE';

  const fallbackPo =
    mode === 'CREATE_NEW_KT02'
      ? currentRow.matchedPo ??
        findMatchingPoForReceipt({
          recipientName: r.recipientName,
          description: r.description,
          recipientAccount: r.recipientAccount,
          amountDigits: r.amountDigits,
          activePos,
        })?.po
      : undefined;

  return {
    ...currentRow,
    reconcileAction: mode,
    confirmationCase: 'NEW_PAYMENT',
    targetKt02Id: undefined,
    targetExpenseId: undefined,
    targetPoId: fallbackPo?.id,
    matchedPo: fallbackPo,
    missingDocs:
      mode === 'CREATE_NEW_KT02'
        ? detectMissingDocsForPayment(proj, fallbackPo, r.receiptCategory)
        : mode === 'CREATE_TVGS_KT02'
        ? ['HĐTVGS', 'ĐNTT', 'Thuế TNCN 10%']
        : [],
  };
}

export interface RoutedBankReceiptSplitLeg {
  projectId: string;
  amount: number;
  reconciled: ReconciledReceiptRow;
  matchHint: string;
}

export type RoutedBankReceiptResult =
  | {
      kind: 'SPLIT_2_PROJECTS';
      splitLegs: [RoutedBankReceiptSplitLeg, RoutedBankReceiptSplitLeg];
      matchHint: string;
    }
  | {
      kind: 'SINGLE_PROJECT';
      targetProjectId: string;
      reconciled: ReconciledReceiptRow;
      matchHint: string;
    }
  | {
      kind: 'UNASSIGNED';
      matchHint: string;
    };

/**
 * QUY TẮC 1 & 2 (HÀM ĐÓNG GÓI TRUNG TÂM CHO TRẠM NẠP BIÊN LAI TOÀN CÔNG TY):
 * 1. Cắt cụm dự án sau `TAI DU AN` / `DU AN` / `CONG TRINH`, đối chiếu nghiêm ngặt theo từ khóa địa điểm / tên riêng duy nhất.
 * 2. Nếu nội dung nối 2 dự án bởi chữ `VA` (hoặc `&` / `;` / `,`) và khớp 2 dự án -> kích hoạt chế độ tách chia 2 dự án.
 * 3. Nếu không khớp từ khóa riêng nào (trừ trường hợp khớp mã PO/HĐ hoặc mã FT đã lưu của duy nhất 1 dự án khi không có nhãn dự án khác) -> đẩy xuống nhóm `Chưa xác định dự án`.
 */
export function routeBankReceiptToProjects(params: {
  receipt: ParsedBankReceipt;
  file: File;
  activeProjects: Project[];
  allProjects: Project[];
  systemRefs: Map<string, BankReceiptRefInfo | string>;
  ledgersByProject: Record<string, BankReceiptLedgerRecord[]>;
  staffDirectory?: StaffMatchCandidate[];
}): RoutedBankReceiptResult {
  const {
    receipt,
    file,
    activeProjects,
    allProjects,
    systemRefs,
    ledgersByProject,
    staffDirectory = [],
  } = params;

  const rawDesc = receipt.description || '';
  const strictMatches = matchProjectsFromReceipt(receipt, activeProjects);
  const splitConnectorPresent = hasSplitProjectConnector(rawDesc);

  // Trường hợp A: Nối 2 dự án bởi chữ `VA` (hoặc `&` / `;` / `,`) và khớp >= 2 dự án
  if (strictMatches.length >= 2 && splitConnectorPresent) {
    const m1 = strictMatches[0];
    const m2 = strictMatches[1];
    const rec1 = reconcileReceiptsAgainstProject({
      receipts: [{ receipt, file }],
      project: m1.project,
      allProjects,
      systemRefs,
      existingLedger: ledgersByProject[m1.project.id] ?? [],
      staffDirectory,
    })[0];
    const rec2 = reconcileReceiptsAgainstProject({
      receipts: [{ receipt, file }],
      project: m2.project,
      allProjects,
      systemRefs,
      existingLedger: ledgersByProject[m2.project.id] ?? [],
      staffDirectory,
    })[0];

    const a1 = getKt02SuggestedAmounts(rec1);
    const a2 = getKt02SuggestedAmounts(rec2);
    let sug1 = 0;
    let sug2 = 0;

    if (
      a1.installmentAmount > 0 &&
      a2.installmentAmount > 0 &&
      Math.abs(a1.installmentAmount + a2.installmentAmount - receipt.amountDigits) <= 10
    ) {
      sug1 = a1.installmentAmount;
      sug2 = receipt.amountDigits - sug1;
    } else if (
      a1.remaining > 0 &&
      a2.remaining > 0 &&
      Math.abs(a1.remaining + a2.remaining - receipt.amountDigits) <= 10
    ) {
      sug1 = a1.remaining;
      sug2 = receipt.amountDigits - sug1;
    } else if (
      a1.contractTotal > 0 &&
      a2.contractTotal > 0 &&
      Math.abs(a1.contractTotal + a2.contractTotal - receipt.amountDigits) <= 10
    ) {
      sug1 = a1.contractTotal;
      sug2 = receipt.amountDigits - sug1;
    } else if (a1.remaining > 0 && a1.remaining < receipt.amountDigits && a2.remaining === 0) {
      sug1 = a1.remaining;
      sug2 = receipt.amountDigits - a1.remaining;
    } else if (a2.remaining > 0 && a2.remaining < receipt.amountDigits && a1.remaining === 0) {
      sug2 = a2.remaining;
      sug1 = receipt.amountDigits - a2.remaining;
    }

    return {
      kind: 'SPLIT_2_PROJECTS',
      splitLegs: [
        {
          projectId: m1.project.id,
          amount: sug1,
          reconciled: rec1,
          matchHint: `Khớp: ${m1.matchedKeywords.slice(0, 2).join(', ')}`,
        },
        {
          projectId: m2.project.id,
          amount: sug2,
          reconciled: rec2,
          matchHint: `Khớp: ${m2.matchedKeywords.slice(0, 2).join(', ')}`,
        },
      ],
      matchHint: `Tách 2 dự án: ${m1.project.name} & ${m2.project.name}`,
    };
  }

  // Trường hợp B: Khớp 1 dự án (hoặc khớp nhiều hơn nhưng KHÔNG có chữ VA -> chọn dự án có điểm cao nhất duy nhất)
  if (strictMatches.length >= 1) {
    const sortedByScore = [...strictMatches].sort((a, b) => b.score - a.score);
    const top = sortedByScore[0];
    const runnerUp = sortedByScore[1];
    if (!runnerUp || top.score > runnerUp.score) {
      const reconciled = reconcileReceiptsAgainstProject({
        receipts: [{ receipt, file }],
        project: top.project,
        allProjects,
        systemRefs,
        existingLedger: ledgersByProject[top.project.id] ?? [],
        staffDirectory,
      })[0];
      return {
        kind: 'SINGLE_PROJECT',
        targetProjectId: top.project.id,
        reconciled,
        matchHint: `Khớp từ khóa dự án: ${top.matchedKeywords.slice(0, 2).join(', ')}`,
      };
    }
    return {
      kind: 'UNASSIGNED',
      matchHint: 'Nội dung trùng từ khóa nhiều dự án — vui lòng chọn dự án thủ công',
    };
  }

  // Trường hợp C: Không khớp từ khóa riêng nào của dự án
  // Nếu diễn giải có nhắc rõ TAI DU AN / DU AN / CONG TRINH -> Đẩy ngay xuống nhóm "Chưa xác định dự án"
  const hasMarker = hasExplicitProjectMarker(rawDesc);
  if (hasMarker) {
    const phrases = extractProjectPhrasesFromDescription(rawDesc);
    return {
      kind: 'UNASSIGNED',
      matchHint: phrases[0]
        ? `Không khớp từ khóa dự án cho "${phrases[0]}" — vui lòng chọn thủ công`
        : 'Không khớp dự án trong hệ thống — vui lòng chọn thủ công',
    };
  }

  // Nếu KHÔNG có nhãn dự án: chỉ cho phép khớp tự động khi có mã FT đã lưu hoặc mã PO/HĐ duy nhất ở đúng 1 dự án;
  // tuyệt đối không gán bừa theo tên nhà thầu chung!
  const refNorm = normalizeReferenceCode(receipt.referenceCode);
  const descUpper = rawDesc.toUpperCase();
  const exactCodeOrRefMatches: Array<{ project: Project; reason: string }> = [];

  for (const proj of activeProjects) {
    const projLedger = ledgersByProject[proj.id] ?? [];
    if (refNorm && projLedger.some((rec) => normalizeReferenceCode(rec.referenceCode) === refNorm)) {
      exactCodeOrRefMatches.push({
        project: proj,
        reason: 'Trùng mã FT đã lưu ở dự án này',
      });
      continue;
    }
    const activePos = (proj.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
    const codePo = activePos.find((po) => {
      const poNo = (po.poNumber || '').trim().toUpperCase();
      const cNo = (po.contractNumber || '').trim().toUpperCase();
      return (
        (poNo.length >= 4 && descUpper.includes(poNo)) ||
        (cNo.length >= 4 && descUpper.includes(cNo))
      );
    });
    if (codePo) {
      exactCodeOrRefMatches.push({
        project: proj,
        reason: `Khớp mã PO/HĐ ${codePo.poNumber || codePo.contractNumber}`,
      });
    }
  }

  if (exactCodeOrRefMatches.length === 1) {
    const hit = exactCodeOrRefMatches[0];
    const reconciled = reconcileReceiptsAgainstProject({
      receipts: [{ receipt, file }],
      project: hit.project,
      allProjects,
      systemRefs,
      existingLedger: ledgersByProject[hit.project.id] ?? [],
      staffDirectory,
    })[0];
    return {
      kind: 'SINGLE_PROJECT',
      targetProjectId: hit.project.id,
      reconciled,
      matchHint: hit.reason,
    };
  }

  return {
    kind: 'UNASSIGNED',
    matchHint: 'Không khớp từ khóa địa điểm / tên riêng dự án — vui lòng chọn dự án',
  };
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

export type ReceiptPersistMode = 'NEW' | 'ATTACH_RECEIPT' | 'OVERWRITE';

/**
 * Xử lý lưu 1 biên lai ngân hàng theo 3 chế độ:
 * - NEW: ghi nhận thanh toán mới như bình thường
 * - ATTACH_RECEIPT (Trường hợp 1): CHỈ lưu ảnh biên lai & mã FT vào đúng bút toán đã chi (KHÔNG cộng thêm tiền)
 * - OVERWRITE (Trường hợp 2): ghi đè ảnh biên lai, mã FT, ngày & số tiền mới vào đúng bút toán cũ (KHÔNG tạo dòng mới)
 */
export async function persistSingleBankReceipt(params: {
  row: ReconciledReceiptRow;
  mode: ReceiptPersistMode;
  project: Project;
  currentUser: UserAccount;
  onAddExpense?: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: {
      label?: string;
      amount: number;
      date: string;
      note?: string;
      fromBankReceipt?: boolean;
    }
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
  missingDocsAlert: boolean;
  ledgerRecord?: BankReceiptLedgerRecord;
  error?: string;
}> {
  const { row, mode, project, currentUser, onAddExpense, onKt02AddInstallment, onKt02AccountantUpsert } =
    params;
  const r = row.receipt;
  const uploadRes = await uploadFileToNikkohStorage(
    row.file,
    'payment-receipts' as StorageFolder,
    project.id
  );
  const receiptUrl = uploadRes.ok && uploadRes.publicUrl ? uploadRes.publicUrl : '';
  const refTag = r.referenceCode ? `[Mã NH: ${r.referenceCode}]` : '';
  const refNorm = normalizeReferenceCode(r.referenceCode);
  const oldRefNorm = normalizeReferenceCode(row.existingReferenceCode || '');
  const missingBadgeText = formatMissingDocsBadge(row.missingDocs);

  let targetKind: 'KT02' | 'EXPENSE' | 'PO' = 'EXPENSE';
  let targetId = '';

  const upsertLedgerRecord = async (rec: BankReceiptLedgerRecord) => {
    const existingLedger = await loadProjectBankReceiptLedger(project.id);
    const filtered = existingLedger.filter((item) => {
      const itemRef = normalizeReferenceCode(item.referenceCode);
      const matchNewRef = refNorm && itemRef === refNorm;
      const matchOldRef = oldRefNorm && itemRef === oldRefNorm;
      const matchTarget =
        mode !== 'NEW' && item.targetKind === rec.targetKind && item.targetId === rec.targetId;
      return !matchNewRef && !matchOldRef && !matchTarget;
    });
    const merged = [...filtered, rec];
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(getBankReceiptLedgerKey(project.id), JSON.stringify(merged));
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
              _bankReceiptRefs: merged,
            },
          })
          .eq('id', project.id);
      } catch {
        void updateDuAnDirect;
      }
    }
  };

  if (mode === 'ATTACH_RECEIPT' || mode === 'OVERWRITE') {
    const paymentNoteParts = [
      refTag,
      r.description,
      receiptUrl ? `Biên lai NH: ${receiptUrl}` : row.existingReceiptUrl ? `Biên lai NH: ${row.existingReceiptUrl}` : '',
      missingBadgeText,
    ].filter(Boolean);
    const paymentNote = paymentNoteParts.join(' · ');

    if (row.reconcileAction === 'LINK_EXISTING_KT02' && row.targetKt02Id) {
      targetKind = 'KT02';
      targetId = row.targetKt02Id;
      const targetKt = (project.kt02Entries ?? []).find((k) => k.id === row.targetKt02Id);
      const linkedPoId = targetKt?.purchaseOrderId || row.targetPoId;

      if (!isSupabaseConfigured || !supabase) {
        return { ok: false, missingDocsAlert: false, error: 'Chưa cấu hình kết nối Supabase để cập nhật bút toán.' };
      }

      const { data: freshRow, error: readErr } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      if (readErr) {
        return { ok: false, missingDocsAlert: false, error: readErr.message };
      }
      const freshHeader =
        freshRow &&
        typeof (freshRow as { sample_header?: unknown }).sample_header === 'object' &&
        (freshRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(freshRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};

      const nowIso = new Date().toISOString();
      const currentKtList = Array.isArray(freshHeader._kt02Entries)
        ? (freshHeader._kt02Entries as Kt02Entry[])
        : (project.kt02Entries ?? []);

      const nextKt02Header = currentKtList.map((entry) => {
        if (entry.id !== row.targetKt02Id) return entry;
        const insts = entry.installments ?? [];
        let targetIdx = -1;
        if (row.existingInstallmentId) {
          targetIdx = insts.findIndex((i) => i.id === row.existingInstallmentId);
        }
        if (targetIdx < 0 && oldRefNorm) {
          targetIdx = insts.findIndex(
            (i) =>
              normalizeReferenceCode(i.label || '').includes(oldRefNorm) ||
              normalizeReferenceCode(i.note || '').includes(oldRefNorm)
          );
        }
        if (targetIdx < 0 && refNorm) {
          targetIdx = insts.findIndex(
            (i) =>
              normalizeReferenceCode(i.label || '').includes(refNorm) ||
              normalizeReferenceCode(i.note || '').includes(refNorm)
          );
        }
        if (targetIdx < 0 && insts.length > 0) {
          targetIdx = insts.length - 1;
        }

        const nextInsts =
          targetIdx >= 0
            ? insts.map((inst, idx) => {
                if (idx !== targetIdx) return inst;
                if (mode === 'ATTACH_RECEIPT') {
                  // KHÔNG cộng thêm tiền — chỉ bổ sung ảnh biên lai & mã FT
                  return {
                    ...inst,
                    note: [inst.note || '', refTag, receiptUrl ? `Biên lai NH: ${receiptUrl}` : '']
                      .filter(Boolean)
                      .join(' · '),
                  };
                }
                // OVERWRITE: ghi đè mã FT, ảnh biên lai, ngày & số tiền mới vào đúng đợt đó
                return {
                  ...inst,
                  label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
                  amount: r.amountDigits,
                  date: r.transactionDate || inst.date,
                  note: paymentNote,
                  approved: true,
                  approvedBy: currentUser.name,
                  approvedAt: nowIso,
                };
              })
            : [
                ...insts,
                {
                  id: `kt02-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
                  amount: r.amountDigits,
                  date: r.transactionDate,
                  note: paymentNote,
                  approved: true,
                  approvedBy: currentUser.name,
                  approvedAt: nowIso,
                },
              ];

        return {
          ...entry,
          installments: nextInsts,
          note:
            missingBadgeText && !(entry.note || '').includes(missingBadgeText)
              ? `${entry.note || ''} ${missingBadgeText}`.trim()
              : entry.note,
          updatedAt: nowIso,
        };
      });

      const currentPos = Array.isArray(freshHeader._purchaseOrders)
        ? (freshHeader._purchaseOrders as PurchaseOrder[])
        : (project.purchaseOrders ?? []);
      const nextPos = linkedPoId
        ? currentPos.map((po) => {
            if (po.id !== linkedPoId) return po;
            const pInsts = po.installments ?? [];
            let pIdx = -1;
            if (oldRefNorm) {
              pIdx = pInsts.findIndex(
                (i) => i.voucherNumber && normalizeReferenceCode(i.voucherNumber) === oldRefNorm
              );
            }
            if (pIdx < 0 && refNorm) {
              pIdx = pInsts.findIndex(
                (i) => i.voucherNumber && normalizeReferenceCode(i.voucherNumber) === refNorm
              );
            }
            if (pIdx < 0) {
              pIdx = pInsts.findIndex((i) => i.isPaid);
            }
            if (pIdx < 0) return po;
            return {
              ...po,
              installments: pInsts.map((inst, idx) =>
                idx !== pIdx
                  ? inst
                  : mode === 'ATTACH_RECEIPT'
                  ? {
                      ...inst,
                      voucherNumber: r.referenceCode || inst.voucherNumber,
                      paidDate: inst.paidDate || r.transactionDate,
                    }
                  : {
                      ...inst,
                      isPaid: true,
                      amount: r.amountDigits,
                      paidDate: r.transactionDate || inst.paidDate,
                      voucherNumber: r.referenceCode || inst.voucherNumber,
                      paidByName: currentUser.name,
                    }
              ),
            };
          })
        : currentPos;

      const { error: updErr } = await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...freshHeader,
            _kt02Entries: nextKt02Header,
            ...(linkedPoId ? { _purchaseOrders: nextPos } : {}),
          },
          updated_at: nowIso,
        })
        .eq('id', project.id);
      if (updErr) {
        return { ok: false, missingDocsAlert: false, error: updErr.message };
      }
    } else if (row.targetExpenseId) {
      targetKind = 'EXPENSE';
      targetId = row.targetExpenseId;
      const existingExp = (project.expenses ?? []).find((e) => e.id === row.targetExpenseId);
      if (existingExp) {
        const nextUnc = receiptUrl
          ? [
              ...(mode === 'OVERWRITE'
                ? (existingExp.uncAttachments ?? []).filter(
                    (att) =>
                      !(row.existingReceiptUrl && att.url === row.existingReceiptUrl)
                  )
                : existingExp.uncAttachments ?? []),
              {
                id: `br-unc-${Date.now()}`,
                name: uploadRes.fileName || row.file.name,
                url: receiptUrl,
                uploadedAt: new Date().toISOString(),
                uploadedByName: currentUser.name,
              },
            ]
          : existingExp.uncAttachments;
        const updatedExp: ExpenseItem =
          mode === 'ATTACH_RECEIPT'
            ? {
                ...existingExp,
                companyPrepaidVoucher: r.referenceCode || existingExp.companyPrepaidVoucher,
                attachmentUrl: receiptUrl || existingExp.attachmentUrl,
                attachmentName: uploadRes.fileName || existingExp.attachmentName,
                note: [existingExp.note || '', refTag].filter(Boolean).join(' ').trim(),
                uncAttachments: nextUnc,
              }
            : {
                ...existingExp,
                preTaxAmount: r.amountDigits,
                date: r.transactionDate || existingExp.date,
                companyPrepaidVoucher: r.referenceCode || existingExp.companyPrepaidVoucher,
                attachmentUrl: receiptUrl || existingExp.attachmentUrl,
                attachmentName: uploadRes.fileName || existingExp.attachmentName,
                note: `${refTag} ${r.description || ''} ${missingBadgeText}`.trim(),
                uncAttachments: nextUnc,
              };
        const dbRes = await upsertChiPhiExpenseDirect(project.id, updatedExp);
        if (!dbRes.ok) {
          return { ok: false, missingDocsAlert: false, error: dbRes.error };
        }
      }
    } else {
      return {
        ok: false,
        missingDocsAlert: false,
        error: `Không xác định được bút toán cũ để ${mode === 'ATTACH_RECEIPT' ? 'lưu chứng từ' : 'ghi đè'}.`,
      };
    }

    const ledgerRec: BankReceiptLedgerRecord = {
      referenceCode: normalizeReferenceCode(r.referenceCode || row.existingReferenceCode || `NO-REF-${Date.now()}`),
      projectId: project.id,
      projectCode: project.code,
      transactionDate: r.transactionDate || row.existingPaidDate || new Date().toISOString().slice(0, 10),
      amount: mode === 'ATTACH_RECEIPT' && row.existingPaidAmount ? row.existingPaidAmount : r.amountDigits,
      recipientName: r.recipientName,
      recipientAccount: r.recipientAccount,
      bankName: r.bankName,
      description: r.description,
      receiptCategory: r.receiptCategory,
      receiptUrl: receiptUrl || row.existingReceiptUrl || '',
      receiptFileName: uploadRes.fileName || row.file.name,
      targetKind,
      targetId,
      missingDocs: row.missingDocs,
      confirmedByName: currentUser.name,
      confirmedAt: new Date().toISOString(),
    };
    await upsertLedgerRecord(ledgerRec);
    return { ok: true, missingDocsAlert: row.missingDocs.length > 0, ledgerRecord: ledgerRec };
  }

  // Mode === 'NEW' (thanh toán mới)
  const batchRes = await persistConfirmedBankReceipts({
    rows: [{ ...row, selected: true, isDuplicateReference: false }],
    project,
    currentUser,
    onAddExpense,
    onKt02AddInstallment,
    onKt02AccountantUpsert,
  });
  return {
    ok: batchRes.ok,
    missingDocsAlert: batchRes.missingDocsAlertCount > 0,
    error: batchRes.error,
  };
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
    payload: {
      label?: string;
      amount: number;
      date: string;
      note?: string;
      fromBankReceipt?: boolean;
    }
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
    (r) => r.selected && !r.isBatchDuplicate && r.reconcileAction !== 'SKIP' && r.receipt.amountDigits > 0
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

    let targetKind: 'KT02' | 'EXPENSE' | 'PO' | 'ADVANCE' = 'EXPENSE';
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
          fromBankReceipt: true,
        });
        kt02UpdatedViaCallback = !res || res.ok !== false;
      }

      // 2) Ghi nhận trực tiếp vào _kt02Entries (nếu callback bị chặn bởi ĐNTT gate hoặc lỗi) và đồng bộ purchaseOrder.installments
      const linkedPoId = targetKt?.purchaseOrderId || row.targetPoId;
      const needsKt02Fallback = !alreadyInKt02 && !kt02UpdatedViaCallback;
      let kt02UpdatedViaFallback = false;

      if ((linkedPoId || needsKt02Fallback) && isSupabaseConfigured && supabase) {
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

          const nextPos = linkedPoId
            ? currentPos.map((po) => {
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

                // Ưu tiên đúng đợt thanh toán PO đã khớp theo paymentTerms/installments (Quy tắc 2),
                // kế tiếp tìm đợt chưa chi khớp số tiền (sai số <= 10 đ) hoặc đợt duy nhất chưa chi
                let matchedIdx = row.matchedPoInstallmentId
                  ? existingInsts.findIndex(
                      (inst) => !inst.isPaid && inst.id === row.matchedPoInstallmentId
                    )
                  : -1;
                if (matchedIdx < 0) {
                  const poTotal = getPoPrimaryTotal(po);
                  matchedIdx = existingInsts.findIndex((inst) => {
                    if (inst.isPaid) return false;
                    const rawAmt = Math.round(Number(inst.amount) || 0);
                    const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
                    const amt = rawAmt > 0 ? rawAmt : poTotal > 0 ? Math.round((poTotal * pct) / 100) : 0;
                    return amt > 0 && Math.abs(amt - r.amountDigits) <= 10;
                  });
                }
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
              })
            : currentPos;

          // Fallback an toàn nếu callback KT-02 chưa ghi được (VD: chờ duyệt ĐNTT) -> tự ghi thêm installment đã thanh toán vào _kt02Entries
          let nextKt02Header = freshHeader._kt02Entries;
          if (needsKt02Fallback) {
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
                    note:
                      missingBadgeText && !(entry.note || '').includes(missingBadgeText)
                        ? `${entry.note || ''} ${missingBadgeText}`.trim()
                        : entry.note,
                    updatedAt: nowIso,
                  }
                : entry
            );
          }

          const { error: updErr } = await supabase
            .from('du_an')
            .update({
              sample_header: {
                ...freshHeader,
                ...(linkedPoId ? { _purchaseOrders: nextPos } : {}),
                ...(needsKt02Fallback ? { _kt02Entries: nextKt02Header } : {}),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', project.id);
          if (!updErr && needsKt02Fallback) {
            kt02UpdatedViaFallback = true;
          }
        } catch {
          void updateDuAnDirect;
        }
      }

      if (needsKt02Fallback && !kt02UpdatedViaFallback) {
        return {
          ok: false,
          appliedCount,
          missingDocsAlertCount,
          error: `Không thể ghi nhận thanh toán vào dòng KT-02 cho biên lai ${r.referenceCode || row.file.name}. Vui lòng kiểm tra kết nối Supabase và thử lại.`,
        };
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
    } else if (row.reconcileAction === 'CREATE_SITE_ADVANCE') {
      // Lưu vào Tạm ứng công trường (siteAdvances trong du_an.sample_header._siteAdvances) — KHÔNG tạo chi phí lẻ để tránh cộng đúp
      const advId = `adv-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const refSuffix = r.referenceCode ? r.referenceCode.slice(-6) : String(Date.now()).slice(-6);
      const holderName = row.matchedStaffName || r.recipientName || currentUser.name;
      const newAdvance: SiteAdvanceRequest = {
        id: advId,
        code: `TU-NH-${refSuffix}`,
        projectId: project.id,
        description: r.description || `Tạm ứng công trường — ${holderName}`,
        requestedAmount: r.amountDigits,
        neededDate: r.transactionDate,
        note: [refTag, r.bankName ? `NH: ${r.bankName}` : '', missingBadgeText].filter(Boolean).join(' · '),
        requestAttachments: receiptUrl
          ? [
              {
                id: `adv-att-${Date.now()}`,
                name: uploadRes.fileName || row.file.name,
                url: receiptUrl,
                uploadedAt: nowIso,
                uploadedByName: currentUser.name,
              },
            ]
          : undefined,
        status: 'DISBURSED_OPEN',
        createdById: row.matchedStaffId || currentUser.id,
        createdByName: holderName,
        createdByRole: row.matchedStaffRole || currentUser.role,
        holderName,
        createdAt: nowIso,
        updatedAt: nowIso,
        disbursedAmount: r.amountDigits,
        disbursedDate: r.transactionDate,
        disbursedVoucherNumber: r.referenceCode || undefined,
        disbursedVoucherUrl: receiptUrl || undefined,
        disbursedVoucherName: uploadRes.fileName || row.file.name,
        disbursedById: currentUser.id,
        disbursedByName: currentUser.name,
        disbursedAt: nowIso,
      };
      targetKind = 'ADVANCE';
      targetId = advId;
      if (isSupabaseConfigured && supabase) {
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
          const currentAdvs = Array.isArray(freshHeader._siteAdvances)
            ? (freshHeader._siteAdvances as SiteAdvanceRequest[])
            : (project.siteAdvances ?? []);
          const refNorm = normalizeReferenceCode(r.referenceCode);
          const alreadyExists = Boolean(
            refNorm &&
              currentAdvs.some(
                (a) =>
                  a.disbursedVoucherNumber &&
                  normalizeReferenceCode(a.disbursedVoucherNumber) === refNorm
              )
          );
          if (!alreadyExists) {
            const { error: updErr } = await supabase
              .from('du_an')
              .update({
                sample_header: {
                  ...freshHeader,
                  _siteAdvances: [newAdvance, ...currentAdvs],
                },
                updated_at: nowIso,
              })
              .eq('id', project.id);
            if (updErr) {
              return {
                ok: false,
                appliedCount,
                missingDocsAlertCount,
                error: `Không thể lưu tạm ứng công trường lên Supabase: ${updErr.message}`,
              };
            }
          }
        } catch (err) {
          return {
            ok: false,
            appliedCount,
            missingDocsAlertCount,
            error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase khi lưu tạm ứng.',
          };
        }
      }
    } else if (
      row.reconcileAction === 'CREATE_NEW_KT02' ||
      row.reconcileAction === 'CREATE_TVGS_KT02'
    ) {
      // Tạo mới 1 dòng KT-02 với paidTotal = amount, đính kèm ảnh biên lai + mã FT + cảnh báo thiếu chứng từ
      const isTvgs = row.reconcileAction === 'CREATE_TVGS_KT02';
      const linkedExistingPo =
        !isTvgs && (row.matchedPo || row.targetPoId)
          ? row.matchedPo ??
            (project.purchaseOrders ?? []).find(
              (p) => p.id === row.targetPoId && p.status !== 'CANCELLED'
            )
          : undefined;
      const nowIso = new Date().toISOString();
      const newKtId = `kt02-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const vendorLabel = isTvgs
        ? row.matchedStaffName || r.recipientName || 'Tư vấn giám sát'
        : linkedExistingPo?.partnerName || r.recipientName || 'Chưa rõ NCC';
      const workScopeLabel = isTvgs
        ? `[Tư vấn giám sát] ${r.description || `Thanh toán TVGS ${r.referenceCode}`}`
        : linkedExistingPo?.workScope || r.description || `Thanh toán theo biên lai ${r.referenceCode}`;
      const effectiveMissingDocs =
        row.missingDocs.length > 0
          ? row.missingDocs
          : isTvgs
          ? (['HĐTVGS', 'ĐNTT', 'Thuế TNCN 10%'] as MissingDocType[])
          : detectMissingDocsForPayment(project, linkedExistingPo, r.receiptCategory);
      const effectiveMissingBadge =
        missingBadgeText ||
        formatMissingDocsBadge(effectiveMissingDocs, Boolean(linkedExistingPo));
      const paymentNote = [
        refTag,
        r.description,
        receiptUrl ? `Biên lai NH: ${receiptUrl}` : '',
        effectiveMissingBadge,
      ]
        .filter(Boolean)
        .join(' · ');

      const newKtEntry: Kt02Entry = {
        id: newKtId,
        purchaseOrderId: linkedExistingPo?.id ?? row.targetPoId,
        poNumberDisplay: linkedExistingPo?.poNumber,
        category: isTvgs
          ? 'Tổ thợ - Nhân công'
          : linkedExistingPo?.partnerType === 'LABOR'
          ? 'Tổ thợ - Nhân công'
          : linkedExistingPo?.partnerType === 'SUPPLIER'
          ? 'Vật tư - Thiết bị đặt mua'
          : 'Nhà thầu phụ',
        vendorName: vendorLabel,
        workScope: workScopeLabel,
        preTaxAmount: linkedExistingPo ? Math.round(Number(linkedExistingPo.preTaxAmount) || 0) : r.amountDigits,
        vatPercent: linkedExistingPo ? Number(linkedExistingPo.vatPercent) || 0 : 0,
        tncnPercent: 0,
        variationAmount: 0,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [
          {
            id: `kt02-inst-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: row.matchedPoInstallmentLabel
              ? `${row.matchedPoInstallmentLabel} (${r.referenceCode || r.transactionDate})`
              : `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
            amount: r.amountDigits,
            date: r.transactionDate,
            note: paymentNote,
            approved: true,
            approvedBy: currentUser.name,
            approvedAt: nowIso,
          },
        ],
        isSettled: false,
        settledAmount: 0,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        status: 'Nháp Kế toán',
        hasEditWarning: true,
        editHistory: [],
        note: `${refTag} ${effectiveMissingBadge} | Ngân hàng: ${r.bankName}`.trim(),
        createdById: currentUser.id,
        createdByName: currentUser.name,
        createdByRole: currentUser.role,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      targetKind = 'KT02';
      targetId = newKtId;

      if (isSupabaseConfigured && supabase) {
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
          const currentKt = Array.isArray(freshHeader._kt02Entries)
            ? (freshHeader._kt02Entries as Kt02Entry[])
            : (project.kt02Entries ?? []);

          // Nếu đã có PO hiện hữu, đồng thời đánh dấu đã thanh toán đúng đợt tương ứng trong _purchaseOrders
          let updatedPosForNewKt: PurchaseOrder[] | undefined;
          if (linkedExistingPo) {
            const currentPos = Array.isArray(freshHeader._purchaseOrders)
              ? (freshHeader._purchaseOrders as PurchaseOrder[])
              : (project.purchaseOrders ?? []);
            const refNorm = normalizeReferenceCode(r.referenceCode);
            updatedPosForNewKt = currentPos.map((po) => {
              if (po.id !== linkedExistingPo.id) return po;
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
              let matchedIdx = row.matchedPoInstallmentId
                ? existingInsts.findIndex(
                    (inst) => !inst.isPaid && inst.id === row.matchedPoInstallmentId
                  )
                : -1;
              if (matchedIdx < 0) {
                const poTotal = getPoPrimaryTotal(po);
                matchedIdx = existingInsts.findIndex((inst) => {
                  if (inst.isPaid) return false;
                  const rawAmt = Math.round(Number(inst.amount) || 0);
                  const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
                  const amt = rawAmt > 0 ? rawAmt : poTotal > 0 ? Math.round((poTotal * pct) / 100) : 0;
                  return amt > 0 && Math.abs(amt - r.amountDigits) <= 10;
                });
              }
              if (matchedIdx < 0) return po;
              return {
                ...po,
                installments: existingInsts.map((inst, idx) =>
                  idx === matchedIdx
                    ? {
                        ...inst,
                        isPaid: true,
                        paidDate: r.transactionDate,
                        voucherNumber: r.referenceCode || inst.voucherNumber,
                        paidByName: currentUser.name,
                      }
                    : inst
                ),
              };
            });
          }

          const { error: updErr } = await supabase
            .from('du_an')
            .update({
              sample_header: {
                ...freshHeader,
                _kt02Entries: [...currentKt, newKtEntry],
                ...(updatedPosForNewKt ? { _purchaseOrders: updatedPosForNewKt } : {}),
              },
              updated_at: nowIso,
            })
            .eq('id', project.id);
          if (updErr) {
            return {
              ok: false,
              appliedCount,
              missingDocsAlertCount,
              error: `Không thể tạo dòng KT-02 mới trên Supabase: ${updErr.message}`,
            };
          }
        } catch (err) {
          return {
            ok: false,
            appliedCount,
            missingDocsAlertCount,
            error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase khi tạo dòng KT-02.',
          };
        }
      } else if (onKt02AccountantUpsert) {
        await onKt02AccountantUpsert(project.id, {
          category: newKtEntry.category,
          vendorName: newKtEntry.vendorName,
          workScope: newKtEntry.workScope,
          preTaxAmount: newKtEntry.preTaxAmount,
          vatPercent: 0,
          tncnPercent: 0,
          variationAmount: 0,
          hasWarrantyRetention: false,
          warrantyPercent: 0,
          note: newKtEntry.note,
        });
      }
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
      void dispatchZaloWorkNotification(notif, []);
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

/**
 * Xóa một bản nạp nháp biên lai ngân hàng cũ khỏi project.expenses (`chi_phi`),
 * gỡ đợt chi tương ứng khỏi `_kt02Entries` / `_purchaseOrders`, và giải phóng mã FT/LD
 * khỏi `_bankReceiptRefs` + `localStorage` để người dùng có thể kéo thả nạp lại từ đầu.
 */
export async function deleteBankReceiptLedgerRecord(params: {
  project: Project;
  record: BankReceiptLedgerRecord;
}): Promise<{
  ok: boolean;
  nextLedger: BankReceiptLedgerRecord[];
  error?: string;
}> {
  const { project, record } = params;
  const refNorm = normalizeReferenceCode(record.referenceCode);
  const existingLedger = await loadProjectBankReceiptLedger(project.id);
  const nextLedger = existingLedger.filter((item) => {
    const sameRef = refNorm && normalizeReferenceCode(item.referenceCode) === refNorm;
    const sameRecord =
      item.referenceCode === record.referenceCode && item.confirmedAt === record.confirmedAt;
    return !sameRef && !sameRecord;
  });

  const stripRefText = (raw?: string): string => {
    if (!raw) return '';
    let out = raw;
    if (refNorm) {
      out = out.replace(new RegExp(`\\[Mã NH:\\s*${refNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'gi'), '');
    }
    out = out.replace(/⚠️\s*Đã chi\s*—\s*Chờ hoàn tất\s*[^·|\n]*/gi, '');
    out = out.replace(/·\s*·/g, '·').replace(/\s{2,}/g, ' ').trim();
    return out;
  };

  if (isSupabaseConfigured && supabase) {
    try {
      // 1) Dọn chi_phi: xóa bản ghi exp-br-* do nạp nhầm, hoặc gỡ tag/biên lai nếu gắn vào chi phí có sẵn
      const candidateExpIds = new Set<string>();
      if (record.targetKind === 'EXPENSE' && record.targetId) {
        candidateExpIds.add(record.targetId);
      }
      for (const exp of project.expenses ?? []) {
        const voucherNorm = normalizeReferenceCode(exp.companyPrepaidVoucher || '');
        const noteNorm = normalizeReferenceCode(exp.note || '');
        if (
          (refNorm && voucherNorm === refNorm) ||
          (refNorm && noteNorm.includes(refNorm))
        ) {
          candidateExpIds.add(exp.id);
        }
      }

      for (const expId of candidateExpIds) {
        const matchedExp = (project.expenses ?? []).find((e) => e.id === expId);
        if (expId.startsWith('exp-br-')) {
          const { error: delErr } = await supabase
            .from('chi_phi')
            .delete()
            .eq('id', expId)
            .eq('du_an_id', project.id);
          if (delErr) {
            return {
              ok: false,
              nextLedger: existingLedger,
              error: `Không thể xóa khoản chi phí nháp (${expId}) trên Supabase: ${delErr.message}`,
            };
          }
        } else if (matchedExp) {
          const cleanedExp: ExpenseItem = {
            ...matchedExp,
            companyPrepaidVoucher:
              refNorm && normalizeReferenceCode(matchedExp.companyPrepaidVoucher || '') === refNorm
                ? undefined
                : matchedExp.companyPrepaidVoucher,
            note: stripRefText(matchedExp.note),
            uncAttachments: (matchedExp.uncAttachments ?? []).filter(
              (att) =>
                !(record.receiptUrl && att.url === record.receiptUrl) &&
                !(record.receiptFileName && att.name === record.receiptFileName)
            ),
          };
          await upsertChiPhiExpenseDirect(project.id, cleanedExp);
        }
      }

      // 2) Đọc fresh sample_header từ du_an để gỡ đợt chi khỏi _kt02Entries, _purchaseOrders & giải phóng _bankReceiptRefs
      const { data: freshRow, error: readErr } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      if (readErr) {
        return {
          ok: false,
          nextLedger: existingLedger,
          error: `Không thể đọc dữ liệu dự án từ Supabase: ${readErr.message}`,
        };
      }

      const freshHeader =
        freshRow &&
        typeof (freshRow as { sample_header?: unknown }).sample_header === 'object' &&
        (freshRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(freshRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};

      const matchesReceiptRef = (text?: string): boolean => {
        if (!refNorm || !text) return false;
        return normalizeReferenceCode(text).includes(refNorm);
      };

      let nextKt02Header = freshHeader._kt02Entries;
      if (Array.isArray(freshHeader._kt02Entries)) {
        const currentKt = freshHeader._kt02Entries as Kt02Entry[];
        const nowIso = new Date().toISOString();
        nextKt02Header = currentKt
          .filter((entry) => {
            // Xóa dòng KT-02 mới nếu được sinh riêng từ bản nạp biên lai này (kể cả khi có installment duy nhất khớp FT)
            const insts = entry.installments ?? [];
            const onlyReceiptInsts =
              insts.length === 0 ||
              insts.every((i) => matchesReceiptRef(i.label) || matchesReceiptRef(i.note));
            const createdByThisReceipt =
              record.targetKind === 'KT02' &&
              entry.id.startsWith('kt02-br-') &&
              matchesReceiptRef(entry.note) &&
              onlyReceiptInsts;
            return !createdByThisReceipt;
          })
          .map((entry) => {
            const origInsts = entry.installments ?? [];
            const filteredInsts = origInsts.filter(
              (inst) =>
                !(matchesReceiptRef(inst.label) || matchesReceiptRef(inst.note))
            );
            const noteHasRef = matchesReceiptRef(entry.note);
            if (filteredInsts.length === origInsts.length && !noteHasRef) {
              return entry;
            }
            return {
              ...entry,
              installments: filteredInsts,
              note: noteHasRef ? stripRefText(entry.note) : entry.note,
              updatedAt: nowIso,
            };
          });
      }

      let nextPosHeader = freshHeader._purchaseOrders;
      if (Array.isArray(freshHeader._purchaseOrders)) {
        const currentPos = freshHeader._purchaseOrders as PurchaseOrder[];
        nextPosHeader = currentPos.map((po) => {
          const origInsts = po.installments ?? [];
          let changed = false;
          const nextInsts = origInsts
            .filter((inst) => {
              const isAutoBrInst =
                inst.id.startsWith('po-inst-br-') && matchesReceiptRef(inst.voucherNumber);
              if (isAutoBrInst) changed = true;
              return !isAutoBrInst;
            })
            .map((inst) => {
              if (inst.isPaid && matchesReceiptRef(inst.voucherNumber)) {
                changed = true;
                return {
                  ...inst,
                  isPaid: false,
                  paidDate: undefined,
                  voucherNumber: undefined,
                  paidByName: undefined,
                };
              }
              return inst;
            });
          return changed ? { ...po, installments: nextInsts } : po;
        });
      }

      let nextSiteAdvancesHeader = freshHeader._siteAdvances;
      if (Array.isArray(freshHeader._siteAdvances)) {
        const currentAdvs = freshHeader._siteAdvances as SiteAdvanceRequest[];
        nextSiteAdvancesHeader = currentAdvs.filter((adv) => {
          const isAutoBrAdv =
            adv.id.startsWith('adv-br-') &&
            (adv.id === record.targetId ||
              (adv.disbursedVoucherNumber && matchesReceiptRef(adv.disbursedVoucherNumber)) ||
              matchesReceiptRef(adv.note));
          return !isAutoBrAdv;
        });
      }

      const remoteRefs = Array.isArray(freshHeader._bankReceiptRefs)
        ? (freshHeader._bankReceiptRefs as BankReceiptLedgerRecord[])
        : existingLedger;
      const filteredRemoteRefs = remoteRefs.filter((item) => {
        const sameRef = refNorm && normalizeReferenceCode(item.referenceCode) === refNorm;
        const sameRecord =
          item.referenceCode === record.referenceCode && item.confirmedAt === record.confirmedAt;
        return !sameRef && !sameRecord;
      });

      const { error: updErr } = await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...freshHeader,
            ...(Array.isArray(freshHeader._kt02Entries) ? { _kt02Entries: nextKt02Header } : {}),
            ...(Array.isArray(freshHeader._purchaseOrders) ? { _purchaseOrders: nextPosHeader } : {}),
            ...(Array.isArray(freshHeader._siteAdvances)
              ? { _siteAdvances: nextSiteAdvancesHeader }
              : {}),
            _bankReceiptRefs: filteredRemoteRefs,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', project.id);

      if (updErr) {
        return {
          ok: false,
          nextLedger: existingLedger,
          error: `Không thể giải phóng mã FT trên Supabase: ${updErr.message}`,
        };
      }

      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(
            getBankReceiptLedgerKey(project.id),
            JSON.stringify(filteredRemoteRefs)
          );
        }
      } catch {
        // non-fatal
      }

      return { ok: true, nextLedger: filteredRemoteRefs };
    } catch (err) {
      return {
        ok: false,
        nextLedger: existingLedger,
        error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase khi xóa bản nạp cũ.',
      };
    }
  }

  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(
        getBankReceiptLedgerKey(project.id),
        JSON.stringify(nextLedger)
      );
    }
  } catch {
    // non-fatal
  }
  return { ok: true, nextLedger };
}
