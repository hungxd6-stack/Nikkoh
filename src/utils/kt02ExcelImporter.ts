import * as XLSX from 'xlsx';
import type {
  ClientPaymentTracking,
  DirectoryPartner,
  Kt02Category,
  Kt02Entry,
  Kt02Installment,
  PoPartnerType,
  PoPaymentInstallment,
  Project,
  PurchaseOrder,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import {
  needsFormalContract,
  suggestContractNumber,
  suggestPartnerCode,
  suggestPoNumber,
} from './purchaseOrders';
import {
  createEmptyClientPaymentTracking,
  normalizeClientPaymentTracking,
} from './clientPayments';
import { syncPartnerFromPurchaseOrder } from './partnerDirectory';

// ============================================================================
// DATE GATE HELPER: Chỉ mở Import Excel KT-02 khi endDate < ngày hiện tại
// ============================================================================

export function getLocalTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Chuẩn hóa chuỗi ngày (YYYY-MM-DD hoặc DD/MM/YYYY hoặc ISO timestamp) về YYYY-MM-DD.
 */
function normalizeDateToIso(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const vnMatch = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (vnMatch) {
    const [, d, m, y] = vnMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  return null;
}

/**
 * Trả về `true` CHỈ KHI ngày kết thúc dự án (`endDate`) nhỏ hơn hẳn ngày hiện tại (`todayIso`).
 * Nếu `endDate >= todayIso` hoặc thiếu/không hợp lệ -> trả về `false`.
 */
export function isProjectPastEndDate(
  endDate?: string | null,
  todayIso?: string
): boolean {
  const endNorm = normalizeDateToIso(endDate);
  if (!endNorm) return false;
  const todayNorm = normalizeDateToIso(todayIso) ?? getLocalTodayIso();
  return endNorm < todayNorm;
}

// ============================================================================
// PARSER TYPES
// ============================================================================

export type Kt02ImportClassification =
  | 'SUBCONTRACTOR'
  | 'SUPPLIER'
  | 'LABOR'
  | 'SITE_ADVANCE'
  | 'OTHER';

export type Kt02ImportPaymentStatus = 'PAID_100' | 'PARTIAL_PAID' | 'UNPAID';

export interface Kt02ImportedRowItem {
  id: string;
  stt: string;
  vendorName: string;
  workScope: string;
  classification: Kt02ImportClassification;
  paymentStatus: Kt02ImportPaymentStatus;
  /** Tổng giá trị hợp đồng / quyết toán từ file (với LABOR là giá trị GROSS) */
  contractTotal: number;
  /** Giá trị phát sinh (nếu cột riêng có số) */
  variationAmount: number;
  /** Số tiền đã thanh toán SAU KHI hiệu chỉnh lỗi nhập liệu (nếu có) */
  paidAmount: number;
  /** Số tiền gốc ở cột Đã thanh toán trong Excel (để đối chiếu nếu có cảnh báo) */
  rawPaidAmount: number;
  /** Số tiền còn lại phải thanh toán / hoàn ứng */
  remainingAmount: number;
  /** Ghi chú gốc đọc từ file Excel */
  rawNote: string;
  /** Thuế VAT (0, 8, 10) cho công ty / nhà thầu */
  vatPercent: number;
  /** Đánh dấu giá trị trong file đã bao gồm VAT hay chưa */
  includesVat: boolean;
  /** Với Tổ thợ (LABOR) TNCN 10%: Gross = contractTotal, Net = 90%, TNCN = 10% */
  isTncn10: boolean;
  laborNetAmount: number;
  laborTncnTax: number;
  /** Với Tạm ứng công trường (SITE_ADVANCE) */
  advanceDisbursed: number;
  advanceSettled: number;
  advanceRemaining: number;
  /** Cảnh báo phát hiện ô Ghi chú ghi "CHƯA TT" nhưng cột Đã thanh toán có số > 0 */
  hasPaidMismatchWarning: boolean;
  warningMessage?: string;
  /** Số dòng gốc trong Excel (1-indexed) để người dùng đối chiếu */
  sourceRowNumbers: number[];
  /** Có chọn để nạp vào dự án không */
  selected: boolean;
}

export interface Kt02ClientContractSummary {
  contractValue: number;
  paidAmount: number;
  remainingAmount: number;
  rawLabel: string;
  found: boolean;
}

export interface Kt02ExcelParseResult {
  fileName: string;
  sheetName: string;
  detectedProjectName: string;
  clientContract: Kt02ClientContractSummary;
  items: Kt02ImportedRowItem[];
  warnings: string[];
  totalRowsScanned: number;
}

export interface Kt02ImportApplyOptions {
  applyClientContract: boolean;
  importDate?: string;
}

export interface Kt02ImportApplyResult {
  updatedProject: Project;
  summary: {
    totalSelected: number;
    paidCount: number;
    pendingPoCount: number;
    siteAdvanceCount: number;
    createdPoIds: string[];
    createdKt02Ids: string[];
    createdAdvanceIds: string[];
    removedOldKt02Count: number;
    removedOldPoCount: number;
    removedOldAdvanceCount: number;
    clientContractUpdated: boolean;
    totalImportedContractValue: number;
    totalImportedPaid: number;
    totalImportedRemaining: number;
    syncedPartnerNames: string[];
  };
}

// ============================================================================
// STRING & NUMBER NORMALIZATION HELPERS
// ============================================================================

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normText(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normUpperAscii(input: unknown): string {
  return stripDiacritics(normText(input)).toUpperCase();
}

/**
 * Chuyển đổi an toàn giá trị ô Excel thành số tiền VND (số nguyên >= 0).
 * Hỗ trợ cả number trực tiếp, chuỗi có dấu phẩy/chấm ngăn hàng nghìn ("120,000,000" / "120.000.000"),
 * chuỗi có đơn vị "đ" / "VND", dấu ngoặc âm "(5,000,000)".
 */
export function parseExcelCurrency(cell: unknown): number {
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? Math.round(Math.abs(cell)) : 0;
  }
  const raw = normText(cell);
  if (!raw || raw === '-' || raw === '—' || raw === '–') return 0;

  // Bỏ đơn vị tiền tệ và khoảng trắng
  let cleaned = raw
    .replace(/vn[dđ]/gi, '')
    .replace(/[đ₫]/gi, '')
    .replace(/\s+/g, '');

  // Nếu có chữ cái khác (vd: "Bao gồm VAT", "Chưa TT") -> không phải số tiền
  if (/[a-zA-Z]/.test(cleaned)) return 0;

  // Bỏ ngoặc âm kế toán
  cleaned = cleaned.replace(/[()]/g, '');

  // Trường hợp có cả dấu chấm và dấu phẩy
  if (cleaned.includes('.') && cleaned.includes(',')) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastDot > lastComma) {
      // 1,234,567.89 -> bỏ phẩy
      cleaned = cleaned.replace(/,/g, '');
    } else {
      // 1.234.567,89 -> bỏ chấm, đổi phẩy sang chấm
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    }
  } else if (cleaned.includes(',')) {
    // Kiểm tra xem dấu phẩy có phải phân tách hàng nghìn không (vd: 12,000,000 hoặc 500,000)
    const parts = cleaned.split(',');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  } else if (cleaned.includes('.')) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(Math.abs(parsed));
}

function isPureNumericLike(val: unknown): boolean {
  if (typeof val === 'number') return Number.isFinite(val);
  const s = normText(val);
  if (!s) return false;
  return /^[-+(]?[\d.,\s]+[)]?$/.test(s);
}

/**
 * Nhận diện dòng chỉ số cột kiểu "-1", "-2", "-3", "(1)", "(2)", "1", "2", "3" trải dài nhiều cột.
 */
function isColumnIndexNumberingRow(row: unknown[]): boolean {
  const nonEmpty = row.map(normText).filter(Boolean);
  if (nonEmpty.length < 3) return false;
  let indexTokenCount = 0;
  for (const token of nonEmpty) {
    if (
      /^[-(]?\s*\d{1,2}\s*[)]?$/.test(token) ||
      /^\(\d+\)\s*=\s*\(\d+\)\s*[-+]\s*\(\d+\)$/.test(token)
    ) {
      indexTokenCount += 1;
    }
  }
  return indexTokenCount >= Math.ceil(nonEmpty.length * 0.65);
}

function isTotalOrSummaryRow(row: unknown[]): boolean {
  const joined = row.map(normUpperAscii).join(' ');
  if (
    /\bHOP DONG CHU DAU TU\b/.test(joined) ||
    /\bCHU DAU TU THANH TOAN\b/.test(joined) ||
    /\bHD CHU DAU TU\b/.test(joined)
  ) {
    return false; // Được xử lý riêng ở phần Hợp đồng CĐT
  }
  return (
    /\bTONG CONG\b/.test(joined) ||
    /\bTONG CHI PHI\b/.test(joined) ||
    /\bTONG HOP\b/.test(joined) ||
    /\bTONG GIA TRI\b/.test(joined) ||
    /\bCONG TONG\b/.test(joined) ||
    /\bGRAND TOTAL\b/.test(joined) ||
    /\bTOTAL\b/.test(joined) ||
    /\bNGUOI LAP\b/.test(joined) ||
    /\bKE TOAN TRUONG\b/.test(joined) ||
    /\bGIAM DOC\b/.test(joined) ||
    /\bCHU KY\b/.test(joined) ||
    /\bNGAY\s+\d+\s+THANG\b/.test(joined)
  );
}

function isClientContractRow(row: unknown[]): boolean {
  const joined = row.map(normUpperAscii).join(' ');
  return (
    joined.includes('HOP DONG CHU DAU TU') ||
    joined.includes('CHU DAU TU THANH TOAN') ||
    joined.includes('HD CHU DAU TU') ||
    joined.includes('GIA TRI HD CDT') ||
    joined.includes('GIA TRI HOP DONG CDT') ||
    (joined.includes('CHU DAU TU') && joined.includes('THANH TOAN'))
  );
}

function isSectionHeadingRow(row: unknown[], sttText: string, vendorText: string): boolean {
  const upperVendor = normUpperAscii(vendorText);
  // Các dòng tiêu đề mục lớn kiểu "I. NHÀ THẦU PHỤ", "II. TỔ THỢ", "A. CHI PHÍ VẬT TƯ"
  if (/^[IVX]+\.?$/.test(sttText.toUpperCase()) || /^[A-D]\.$/.test(sttText.toUpperCase())) {
    const nums = row.map(parseExcelCurrency).filter((n) => n >= 10000);
    if (nums.length === 0) return true;
  }
  if (
    !sttText &&
    upperVendor &&
    (/^(I|II|III|IV|V)\.\s/.test(upperVendor) ||
      /^(A|B|C|D)\.\s/.test(upperVendor))
  ) {
    const nums = row.map(parseExcelCurrency).filter((n) => n >= 10000);
    if (nums.length === 0) return true;
  }
  return false;
}

// ============================================================================
// HEADER & COLUMN DETECTION
// ============================================================================

interface DetectedColumns {
  headerRowIndex: number;
  dataStartRowIndex: number;
  sttCol: number;
  nameCol: number;
  nameColStart: number;
  nameColEnd: number;
  scopeCol: number; // -1 nếu gộp chung cột với nameCol (kiểu 2 dòng / 1 nhà thầu)
  contractCol: number;
  variationCol: number;
  settlementCol: number;
  paidCols: number[];
  remainingCol: number;
  noteCols: number[];
  vatCol: number;
}

function isSummaryPaidHeader(h: string): boolean {
  if (!h) return false;
  const isInstallment =
    h.includes('TAM UNG') ||
    /\bLAN\s*\d/.test(h) ||
    /\bDOT\s*\d/.test(h) ||
    h.includes('THANH TOAN DOT') ||
    h.includes('THANH TOAN LAN') ||
    h.includes('UNG LAN') ||
    h.includes('UNG DOT');
  if (isInstallment) return false;
  return (
    h.includes('DA THANH TOAN') ||
    h.includes('TONG DA TT') ||
    h === 'DA TT' ||
    h.includes('DA CHI') ||
    h.includes('TONG THANH TOAN')
  );
}

function isInstallmentPaidHeader(h: string): boolean {
  if (!h) return false;
  return (
    h.includes('TAM UNG') ||
    h.includes('THANH TOAN DOT') ||
    h.includes('THANH TOAN LAN') ||
    /\bDOT\s*\d/.test(h) ||
    /\bLAN\s*\d/.test(h)
  );
}

function detectKt02Columns(rows: unknown[][]): DetectedColumns {
  let bestHeaderRow = -1;
  let bestScore = -1;

  const scanLimit = Math.min(rows.length, 25);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] ?? [];
    let score = 0;
    for (let c = 0; c < row.length; c++) {
      const txt = normUpperAscii(row[c]);
      if (!txt) continue;
      if (txt === 'STT' || txt === 'TT' || txt === 'NO' || txt === 'NO.') score += 3;
      if (
        txt.includes('NHA THAU') ||
        txt.includes('HANG MUC') ||
        txt.includes('DOI TAC') ||
        txt.includes('NOI DUNG') ||
        txt.includes('TEN ') ||
        txt.includes('KHOAN CHI')
      ) {
        score += 3;
      }
      if (
        txt.includes('GIA TRI THEO HD') ||
        txt.includes('GIA TRI HD') ||
        txt.includes('GIA TRI HOP DONG') ||
        txt.includes('HD / BG / PO') ||
        txt.includes('HD/BG/PO') ||
        txt.includes('BG / PO') ||
        txt.includes('BG/PO') ||
        txt.includes('HOP DONG') ||
        txt.includes('THANH TIEN') ||
        txt.includes('QUYET TOAN')
      ) {
        score += 3;
      }
      if (txt.includes('DA THANH TOAN') || txt.includes('DA TT') || txt.includes('THANH TOAN')) {
        score += 2;
      }
      if (txt.includes('CON LAI') || txt.includes('PHAI TRA')) score += 2;
      if (txt.includes('GHI CHU') || txt.includes('TINH TRANG') || txt.includes('TRANG THAI')) {
        score += 2;
      }
    }
    if (score > bestScore && score >= 5) {
      bestScore = score;
      bestHeaderRow = r;
    }
  }

  // Nếu không tìm thấy header chuẩn, dùng layout mặc định của Form KT-02 Nikkoh
  if (bestHeaderRow < 0) {
    return {
      headerRowIndex: 0,
      dataStartRowIndex: 1,
      sttCol: 0,
      nameCol: 1,
      nameColStart: 1,
      nameColEnd: 1,
      scopeCol: -1,
      contractCol: 2,
      variationCol: -1,
      settlementCol: -1,
      paidCols: [3],
      remainingCol: 4,
      noteCols: [5],
      vatCol: -1,
    };
  }

  // Gộp text của dòng header chính và tối đa 2 dòng sub-header ngay bên dưới (trừ dòng số -1, -2 hoặc dòng dữ liệu đã có số tiền/STT)
  const mainRow = rows[bestHeaderRow] ?? [];
  const subHeaderRows: unknown[][] = [];
  for (let offset = 1; offset <= 2; offset++) {
    const candidate = rows[bestHeaderRow + offset];
    if (!candidate || candidate.length === 0) break;
    if (isColumnIndexNumberingRow(candidate)) break;
    const hasMonetary = candidate.some((cell) => parseExcelCurrency(cell) >= 1000);
    const hasNumericStt = /^\d{1,3}\.?$/.test(normText(candidate[0]));
    if (hasMonetary || hasNumericStt) break;
    const looksLikeSub = candidate.some((cell) => {
      const t = normUpperAscii(cell);
      return (
        t.includes('DOT ') ||
        t.includes('LAN ') ||
        t.includes('TAM UNG') ||
        t.includes('TRUOC THUE') ||
        t.includes('SAU THUE') ||
        t.includes('VAT') ||
        t.includes('CONG VIEC') ||
        t.includes('NHA THAU') ||
        t.includes('DA TT') ||
        t.includes('DA THANH TOAN') ||
        t.includes('QUYET TOAN') ||
        t.includes('TONG') ||
        t.includes('NGAY') ||
        t.includes('SO TIEN')
      );
    });
    if (!looksLikeSub) break;
    subHeaderRows.push(candidate);
  }

  const maxCols = Math.max(
    mainRow.length,
    ...subHeaderRows.map((r) => r.length)
  );
  const ownHeaders: string[] = [];
  const colHeaders: string[] = [];
  let lastTopHeader = '';
  for (let c = 0; c < maxCols; c++) {
    const top = normUpperAscii(mainRow[c]);
    if (top) lastTopHeader = top;
    const subs = subHeaderRows.map((sr) => normUpperAscii(sr[c])).filter(Boolean);
    const subJoined = subs.join(' ').trim();
    const own = [top, subJoined].filter(Boolean).join(' ').trim();
    ownHeaders.push(own);
    if (top && subJoined) {
      colHeaders.push(`${top} ${subJoined}`);
    } else if (subJoined && !top) {
      colHeaders.push(`${lastTopHeader} ${subJoined}`.trim());
    } else {
      colHeaders.push(top);
    }
  }

  let sttCol = -1;
  let nameCol = -1;
  let scopeCol = -1;
  let contractCol = -1;
  let variationCol = -1;
  let settlementCol = -1;
  const summaryPaidCols: number[] = [];
  const installmentPaidCols: number[] = [];
  let remainingCol = -1;
  const noteCols: number[] = [];
  let vatCol = -1;

  for (let c = 0; c < colHeaders.length; c++) {
    const own = ownHeaders[c];
    const h = colHeaders[c];
    if (!h && !own) continue;

    if (sttCol < 0 && (own === 'STT' || own === 'TT' || own === 'NO' || own === 'NO.')) {
      sttCol = c;
      continue;
    }

    if (
      nameCol < 0 &&
      (own.includes('NHA THAU') ||
        own.includes('DOI TAC') ||
        own.includes('DON VI') ||
        own.includes('HANG MUC') ||
        own.includes('NOI DUNG') ||
        own.includes('KHOAN CHI'))
    ) {
      nameCol = c;
      continue;
    }

    if (
      nameCol >= 0 &&
      scopeCol < 0 &&
      c !== nameCol &&
      !own.includes('GIA TRI') &&
      (own.includes('NOI DUNG') ||
        own.includes('HANG MUC') ||
        own.includes('CONG VIEC') ||
        own.includes('MO TA') ||
        own.includes('DIEN GIAI'))
    ) {
      scopeCol = c;
      continue;
    }

    if (
      vatCol < 0 &&
      (own === 'VAT' || own.includes('THUE VAT') || own.includes('THUE SUAT'))
    ) {
      vatCol = c;
      continue;
    }

    if (variationCol < 0 && (own.includes('PHAT SINH') || own.includes('BO SUNG'))) {
      variationCol = c;
      continue;
    }

    // Ưu tiên nhận diện cột GIÁ TRỊ THEO HĐ / BG / PO (Cột I) trước cột Quyết toán
    if (
      contractCol < 0 &&
      (own.includes('GIA TRI THEO HD') ||
        own.includes('GIA TRI HD') ||
        own.includes('GIA TRI HOP DONG') ||
        own.includes('HD / BG / PO') ||
        own.includes('HD/BG/PO') ||
        own.includes('BG / PO') ||
        own.includes('BG/PO') ||
        own.includes('GIA TRI PO') ||
        own.includes('HOP DONG') ||
        own.includes('THANH TIEN') ||
        own.includes('TONG TIEN'))
    ) {
      contractCol = c;
      continue;
    }

    if (
      settlementCol < 0 &&
      (own.includes('QUYET TOAN') ||
        own.includes('GIA TRI QT') ||
        own.includes('DA HOAN UNG') ||
        own.includes('SAU PHAT SINH'))
    ) {
      settlementCol = c;
      continue;
    }

    // Tách bạch hoàn toàn Cột Tổng ĐÃ THANH TOÁN (Cột U) với các cột Tạm ứng Lần 1 (Cột J) / Đợt 1..N
    if (isSummaryPaidHeader(own)) {
      summaryPaidCols.push(c);
      continue;
    }

    if (isInstallmentPaidHeader(own) || isInstallmentPaidHeader(h)) {
      installmentPaidCols.push(c);
      continue;
    }

    if (
      remainingCol < 0 &&
      (own.includes('CON LAI') ||
        own.includes('PHAI TRA') ||
        own.includes('CON NO') ||
        own.includes('DU NO') ||
        own.includes('CHUA THANH TOAN'))
    ) {
      remainingCol = c;
      continue;
    }

    if (
      own.includes('GHI CHU') ||
      own.includes('TINH TRANG') ||
      own.includes('TRANG THAI') ||
      own.includes('NOTE')
    ) {
      noteCols.push(c);
      continue;
    }
  }

  // Fallback hợp lý nếu một vài cột bị thiếu tiêu đề rõ ràng
  if (sttCol < 0) sttCol = 0;
  if (nameCol < 0) nameCol = maxCols >= 15 ? 2 : sttCol + 1;
  if (contractCol < 0) {
    if (maxCols >= 15) {
      contractCol = 8; // Cột I mặc định theo Form KT-02 Nikkoh
    } else if (settlementCol >= 0) {
      contractCol = settlementCol;
    } else {
      contractCol = (scopeCol >= 0 ? scopeCol : nameCol) + 1;
    }
  }

  // QUY TẮC CHỐNG NHÂN ĐÔI ĐÃ THANH TOÁN:
  // Nếu có cột Tổng "ĐÃ THANH TOÁN" (vd: Cột U), CHỈ đọc duy nhất 1 cột đó — TUYỆT ĐỐI không cộng dồn Cột J (Tạm ứng Lần 1)
  let paidCols: number[] = [];
  if (summaryPaidCols.length > 0) {
    const beforeRemaining =
      remainingCol >= 0
        ? summaryPaidCols.filter((c) => c < remainingCol)
        : summaryPaidCols;
    const chosenSummaryCol =
      beforeRemaining.length > 0
        ? beforeRemaining[beforeRemaining.length - 1]
        : summaryPaidCols[summaryPaidCols.length - 1];
    paidCols = [chosenSummaryCol];
  } else if (installmentPaidCols.length > 0) {
    paidCols = installmentPaidCols;
  } else {
    const candidate = (settlementCol >= 0 ? settlementCol : contractCol) + 1;
    paidCols = [candidate];
  }

  if (remainingCol < 0) {
    remainingCol = Math.max(...paidCols) + 1;
  }
  if (noteCols.length === 0) {
    noteCols.push(remainingCol + 1);
  }

  // Xác định vùng cột tên Nhà thầu / Hạng mục (C..H trong Form KT-02 rộng, hoặc đúng cột nameCol trong bảng gọn)
  let nameColStart = nameCol;
  let nameColEnd = nameCol;
  if (contractCol >= 4 && scopeCol < 0) {
    nameColStart = Math.min(nameCol, 2); // Bắt đầu từ Cột C (index 2) hoặc nameCol nếu nhỏ hơn
    if (nameColStart <= sttCol) nameColStart = sttCol + 1;
    nameColEnd = Math.max(nameColStart, contractCol - 1); // Kéo hết tới Cột H (contractCol - 1)
  } else if (scopeCol >= 0) {
    nameColStart = nameCol;
    nameColEnd = Math.max(nameCol, scopeCol - 1);
  }

  let dataStartRowIndex = bestHeaderRow + 1 + subHeaderRows.length;
  // Bỏ qua các dòng trống và dòng đánh số cột (-1, -2, -3...) ngay sau tiêu đề
  while (
    dataStartRowIndex < rows.length &&
    (rows[dataStartRowIndex].every((c) => !normText(c)) ||
      isColumnIndexNumberingRow(rows[dataStartRowIndex]))
  ) {
    dataStartRowIndex += 1;
  }

  return {
    headerRowIndex: bestHeaderRow,
    dataStartRowIndex,
    sttCol,
    nameCol,
    nameColStart,
    nameColEnd,
    scopeCol,
    contractCol,
    variationCol,
    settlementCol,
    paidCols,
    remainingCol,
    noteCols,
    vatCol,
  };
}

// ============================================================================
// SMART CLASSIFICATION, VAT / TNCN 10%, AND STATUS DETECTION
// ============================================================================

function detectVatInfo(combinedUpper: string, vatCellText: string): {
  includesVat: boolean;
  vatPercent: number;
} {
  const vatUpper = normUpperAscii(vatCellText);
  const all = `${combinedUpper} ${vatUpper}`;

  if (
    all.includes('KHONG BAO GOM VAT') ||
    all.includes('CHUA BAO GOM VAT') ||
    all.includes('KHONG VAT') ||
    all.includes('NO VAT') ||
    all.includes('VAT 0%') ||
    all.includes('0% VAT') ||
    all.includes('CHUA VAT')
  ) {
    return { includesVat: false, vatPercent: 0 };
  }

  const pctMatch = all.match(/VAT\s*[:=]?\s*(\d{1,2})\s*%/) || all.match(/(\d{1,2})\s*%\s*VAT/);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (pct === 0) return { includesVat: false, vatPercent: 0 };
    if (pct > 0 && pct <= 20) return { includesVat: true, vatPercent: pct };
  }

  if (
    all.includes('BAO GOM VAT') ||
    all.includes('DA BAO GOM VAT') ||
    all.includes('CO VAT') ||
    all.includes('GOM VAT') ||
    all.includes('XUAT HOA DON') ||
    all.includes('HOA DON VAT')
  ) {
    // Mặc định VAT 8% theo chính sách thuế hiện hành tại VN cho xây dựng/nội thất
    return { includesVat: true, vatPercent: 8 };
  }

  return { includesVat: false, vatPercent: 0 };
}

function classifyKt02Item(
  vendorName: string,
  workScope: string,
  rawNote: string
): {
  classification: Kt02ImportClassification;
  isTncn10: boolean;
} {
  const combined = normUpperAscii(`${vendorName} ${workScope} ${rawNote}`);
  const noteUpper = normUpperAscii(rawNote);
  const vendorUpper = normUpperAscii(vendorName);

  // 1. Tạm ứng cá nhân / Công trường chưa hoàn ứng
  const isSiteAdvance =
    combined.includes('CHUA HOAN UNG') ||
    combined.includes('HOAN UNG') ||
    combined.includes('TAM UNG CONG TRUONG') ||
    combined.includes('TAM UNG CA NHAN') ||
    combined.includes('TAM UNG THI CONG') ||
    (vendorUpper.includes('TAM UNG') && !vendorUpper.includes('CTY') && !vendorUpper.includes('CONG TY')) ||
    (noteUpper.includes('TAM UNG') &&
      !noteUpper.includes('TAM UNG LAN 1') &&
      !noteUpper.includes('TAM UNG DOT 1') &&
      !noteUpper.includes('TAM UNG HD') &&
      !noteUpper.includes('TAM UNG HOP DONG'));

  if (isSiteAdvance) {
    return { classification: 'SITE_ADVANCE', isTncn10: false };
  }

  // 2. Tổ thợ - Nhân công (có TNCN 10% hoặc từ khóa tổ thợ/nhân công)
  const isTncn10 =
    combined.includes('TNCN 10%') ||
    combined.includes('10% TNCN') ||
    combined.includes('THUE TNCN') ||
    combined.includes('TNCN') ||
    combined.includes('KHAU TRU 10%');

  const isLaborKeyword =
    combined.includes('TO THO') ||
    combined.includes('NHAN CONG') ||
    combined.includes('DOI THO') ||
    combined.includes('THO XAY') ||
    combined.includes('THO SON') ||
    combined.includes('THO MOC') ||
    combined.includes('THO DIEN') ||
    combined.includes('THO NUOC') ||
    combined.includes('THO THACH CAO') ||
    combined.includes('THO HAN') ||
    combined.includes('THO CO KHI') ||
    combined.includes('THO LAP DAT');

  const looksLikeCompany =
    vendorUpper.includes('CONG TY') ||
    vendorUpper.includes('CTY') ||
    vendorUpper.includes('TNHH') ||
    vendorUpper.includes('CO PHAN') ||
    vendorUpper.includes('JSC') ||
    vendorUpper.includes('LTD');

  if (isTncn10 || (isLaborKeyword && !looksLikeCompany)) {
    return { classification: 'LABOR', isTncn10: true };
  }

  // 3. Nhà cung cấp Vật tư / Thiết bị
  const isSupplier =
    combined.includes('VAT TU') ||
    combined.includes('THIET BI') ||
    combined.includes('CUNG CAP') ||
    combined.includes('MUA ') ||
    combined.includes('GACH ') ||
    combined.includes('SON ') ||
    combined.includes('DEN ') ||
    combined.includes('GO ') ||
    combined.includes('KHOA ') ||
    combined.includes('PHU KIEN') ||
    combined.includes('VAN CHUYEN');

  if (isSupplier && !combined.includes('THI CONG')) {
    return { classification: 'SUPPLIER', isTncn10: false };
  }

  // 4. Chi phí khác (hồ sơ OHS, bảo vệ, phí tòa nhà, lãi vay, bảo hiểm công trình, điện nước...)
  const isOther =
    combined.includes('PHI BQL') ||
    combined.includes('BAN QUAN LY') ||
    combined.includes('CHI PHI KHAC') ||
    combined.includes('DIEN NUOC') ||
    combined.includes('VE SINH') ||
    combined.includes('GUI XE') ||
    combined.includes('TIEN PHEP') ||
    combined.includes('BOI THUONG') ||
    combined.includes('HO SO OHS') ||
    /\bOHS\b/.test(combined) ||
    combined.includes('DOI BAO VE') ||
    combined.includes('BAO VE') ||
    combined.includes('CHI PHI THI CONG TOA NHA') ||
    combined.includes('CHI PHI TOA NHA') ||
    combined.includes('CHI PHI LAI VAY') ||
    combined.includes('LAI VAY') ||
    combined.includes('KHOAN VAY') ||
    combined.includes('BAO HIEM') ||
    /\bBH\s*CT\b/.test(combined);

  if (isOther && !looksLikeCompany) {
    return { classification: 'OTHER', isTncn10: false };
  }

  // 5. Mặc định: Nhà thầu phụ
  return { classification: 'SUBCONTRACTOR', isTncn10: false };
}

function detectPaymentStatusAndCorrect(params: {
  contractTotal: number;
  rawPaidAmount: number;
  rawRemainingAmount: number;
  rawNote: string;
  vendorName: string;
}): {
  paymentStatus: Kt02ImportPaymentStatus;
  paidAmount: number;
  remainingAmount: number;
  hasPaidMismatchWarning: boolean;
  warningMessage?: string;
} {
  const { contractTotal, rawPaidAmount, rawRemainingAmount, rawNote, vendorName } = params;
  const noteUpper = normUpperAscii(rawNote);

  const explicitlyUnpaid =
    /\bCHUA\s*TT\b/.test(noteUpper) ||
    /\bCHUA\s*THANH\s*TOAN\b/.test(noteUpper) ||
    /\bCHUA\s*CHI\b/.test(noteUpper);

  const explicitlyPartial =
    /\bDA\s*TT\s*(LAN|DOT)\s*1\b/.test(noteUpper) ||
    /\bTT\s*(LAN|DOT)\s*1\b/.test(noteUpper) ||
    /\bTHANH\s*TOAN\s*(LAN|DOT)\s*1\b/.test(noteUpper) ||
    /\bTAM\s*UNG\s*(LAN|DOT)\s*1\b/.test(noteUpper) ||
    /\bDA\s*UNG\s*(LAN|DOT)\s*1\b/.test(noteUpper) ||
    /\bCON\s*NO\b/.test(noteUpper) ||
    /\bCHUA\s*TT\s*HET\b/.test(noteUpper) ||
    /\bCON\s*LAI\b/.test(noteUpper);

  const explicitlyPaidFull =
    !explicitlyUnpaid &&
    !explicitlyPartial &&
    (/\bDA\s*TT\b/.test(noteUpper) ||
      /\bDA\s*THANH\s*TOAN\b/.test(noteUpper) ||
      /\bDA\s*QUYET\s*TOAN\b/.test(noteUpper) ||
      /\bHOAN\s*THANH\s*TT\b/.test(noteUpper) ||
      /\bDA\s*CHI\s*DU\b/.test(noteUpper) ||
      noteUpper.includes('100%'));

  // Cảnh báo & tự hiệu chỉnh: Ghi chú ghi "CHƯA TT" nhưng cột Đã thanh toán lại có số > 0
  if (explicitlyUnpaid && rawPaidAmount > 0) {
    return {
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      remainingAmount: contractTotal > 0 ? contractTotal : rawRemainingAmount || rawPaidAmount,
      hasPaidMismatchWarning: true,
      warningMessage: `Phát hiện lệch số liệu tại "${vendorName}": Ghi chú ghi "CHƯA TT" nhưng cột Đã thanh toán có ${rawPaidAmount.toLocaleString('vi-VN')} đ. Hệ thống đã tự động điều chỉnh về Đã TT = 0 đ để đưa sang tạo PO/HĐ/ĐNTT.`,
    };
  }

  if (explicitlyUnpaid) {
    return {
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      remainingAmount: contractTotal > 0 ? contractTotal : rawRemainingAmount,
      hasPaidMismatchWarning: false,
    };
  }

  if (explicitlyPartial) {
    const paid = Math.min(rawPaidAmount, contractTotal > 0 ? contractTotal : rawPaidAmount);
    const rem = Math.max(
      0,
      contractTotal > 0 ? contractTotal - paid : rawRemainingAmount
    );
    return {
      paymentStatus: paid > 0 ? 'PARTIAL_PAID' : 'UNPAID',
      paidAmount: paid,
      remainingAmount: rem,
      hasPaidMismatchWarning: false,
    };
  }

  if (explicitlyPaidFull) {
    const effectiveTotal = contractTotal > 0 ? contractTotal : rawPaidAmount;
    return {
      paymentStatus: 'PAID_100',
      paidAmount: effectiveTotal,
      remainingAmount: 0,
      hasPaidMismatchWarning: false,
    };
  }

  // Không có nhãn chữ rõ ràng -> suy luận theo số học
  if (contractTotal > 0 && rawPaidAmount >= contractTotal) {
    return {
      paymentStatus: 'PAID_100',
      paidAmount: contractTotal,
      remainingAmount: 0,
      hasPaidMismatchWarning: false,
    };
  }

  if (rawPaidAmount > 0 && contractTotal > 0 && rawPaidAmount < contractTotal) {
    return {
      paymentStatus: 'PARTIAL_PAID',
      paidAmount: rawPaidAmount,
      remainingAmount: Math.max(0, contractTotal - rawPaidAmount),
      hasPaidMismatchWarning: false,
    };
  }

  if (rawPaidAmount === 0 && rawRemainingAmount === 0 && contractTotal > 0) {
    return {
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      remainingAmount: contractTotal,
      hasPaidMismatchWarning: false,
    };
  }

  return {
    paymentStatus: 'UNPAID',
    paidAmount: 0,
    remainingAmount: contractTotal > 0 ? contractTotal : rawRemainingAmount,
    hasPaidMismatchWarning: false,
  };
}

// ============================================================================
// CORE MATRIX & WORKBOOK PARSER (SHEETJS)
// ============================================================================

function extractProjectNameFromTopRows(rows: unknown[][], limitRow: number): string {
  const maxRow = Math.min(rows.length, Math.max(limitRow, 8));
  for (let r = 0; r < maxRow; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const txt = normText(row[c]);
      if (!txt) continue;
      const upper = normUpperAscii(txt);

      const labeled = txt.match(/(?:DỰ ÁN|DU AN|CÔNG TRÌNH|CONG TRINH)\s*[:：-]\s*(.+)/i);
      if (labeled && labeled[1]?.trim()) {
        return labeled[1].trim();
      }
      if (
        (upper === 'DU AN' || upper === 'DU AN:' || upper === 'CONG TRINH' || upper === 'CONG TRINH:') &&
        normText(row[c + 1])
      ) {
        return normText(row[c + 1]);
      }
    }
  }
  return '';
}

function extractClientContractFromRow(
  row: unknown[],
  cols: DetectedColumns
): Kt02ClientContractSummary {
  const rawLabel = row
    .map(normText)
    .filter((t) => t && !isPureNumericLike(t))
    .join(' — ');

  let contractValue = parseExcelCurrency(row[cols.contractCol]);
  if (contractValue === 0 && cols.settlementCol >= 0) {
    contractValue = parseExcelCurrency(row[cols.settlementCol]);
  }
  let paidAmount = cols.paidCols.reduce(
    (sum, colIdx) => sum + parseExcelCurrency(row[colIdx]),
    0
  );
  let remainingAmount = parseExcelCurrency(row[cols.remainingCol]);

  // Nếu cấu trúc dòng CĐT nằm lệch cột so với bảng nhà thầu -> trích các số tiền >= 100.000 theo thứ tự trái sang phải
  if (contractValue === 0 && paidAmount === 0) {
    const monetaryValues = row
      .map(parseExcelCurrency)
      .filter((v) => v >= 100000);
    if (monetaryValues.length >= 1) {
      contractValue = monetaryValues[0];
    }
    if (monetaryValues.length >= 2) {
      paidAmount = monetaryValues[1];
    }
    if (monetaryValues.length >= 3) {
      remainingAmount = monetaryValues[2];
    }
  }

  if (contractValue > 0 && remainingAmount === 0 && paidAmount <= contractValue) {
    remainingAmount = Math.max(0, contractValue - paidAmount);
  }

  return {
    contractValue,
    paidAmount,
    remainingAmount,
    rawLabel: rawLabel || 'Hợp đồng Chủ đầu tư thanh toán',
    found: contractValue > 0 || paidAmount > 0,
  };
}

function extractMergedSpanText(
  row: unknown[],
  startCol: number,
  endCol: number
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const safeEnd = Math.min(endCol, row.length - 1);
  for (let c = Math.max(0, startCol); c <= safeEnd; c++) {
    const txt = normText(row[c]);
    if (!txt || isPureNumericLike(txt)) continue;
    const key = normUpperAscii(txt);
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(txt);
  }
  return parts.join(' ').trim();
}

function extractRowNotesFromRight(row: unknown[], cols: DetectedColumns): string[] {
  const startCol =
    cols.noteCols.length > 0
      ? Math.min(...cols.noteCols)
      : Math.max(cols.remainingCol + 1, cols.contractCol + 1);
  const parts: string[] = [];
  const seen = new Set<string>();
  for (let c = Math.max(0, startCol); c < row.length; c++) {
    const txt = normText(row[c]);
    if (!txt || isPureNumericLike(txt)) continue;
    const key = normUpperAscii(txt);
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(txt);
  }
  return parts;
}

function parseSettledAmountFromAdvanceNote(note: string): number {
  const normalized = stripDiacritics(note);
  const match = normalized.match(
    /(?:quyet\s*toan|qt|da\s*chi|bill|chung\s*tu)\s*[:=-]?\s*([\d.,]+)\s*(tr|trieu|k|nghin|d|vnd)?/i
  );
  if (!match) return 0;
  const rawNum = parseExcelCurrency(match[1]);
  if (rawNum <= 0) return 0;
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'tr' || unit === 'trieu') return rawNum * 1_000_000;
  if (unit === 'k' || unit === 'nghin') return rawNum * 1_000;
  return rawNum;
}

/**
 * Hàm phân tích mảng 2 chiều (sheet rows) theo chuẩn Form KT-02 Nikkoh.
 * Tách riêng để unit test dễ dàng không phụ thuộc DOM/FileReader.
 */
export function parseKt02SheetRows(
  rows: unknown[][],
  fileName = 'Form_KT02.xlsx',
  sheetName = 'KT-02'
): Kt02ExcelParseResult {
  const cols = detectKt02Columns(rows);
  const detectedProjectName = extractProjectNameFromTopRows(rows, cols.headerRowIndex);
  const warnings: string[] = [];

  let clientContract: Kt02ClientContractSummary = {
    contractValue: 0,
    paidAmount: 0,
    remainingAmount: 0,
    rawLabel: '',
    found: false,
  };

  interface RawPendingBlock {
    stt: string;
    vendorName: string;
    workScopeParts: string[];
    contractAmount: number;
    variationAmount: number;
    settlementAmount: number;
    rawPaidAmount: number;
    rawRemainingAmount: number;
    noteParts: string[];
    vatCellText: string;
    sourceRowNumbers: number[];
    subRowsMerged: number;
  }

  const blocks: RawPendingBlock[] = [];
  let currentBlock: RawPendingBlock | null = null;
  let reachedTotalRow = false;

  const flushCurrent = () => {
    if (!currentBlock) return;
    const hasName = Boolean(currentBlock.vendorName.trim());
    const hasMoney =
      currentBlock.contractAmount > 0 ||
      currentBlock.settlementAmount > 0 ||
      currentBlock.rawPaidAmount > 0 ||
      currentBlock.rawRemainingAmount > 0;
    if (hasName && hasMoney) {
      blocks.push(currentBlock);
    }
    currentBlock = null;
  };

  for (let r = cols.dataStartRowIndex; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const nonEmptyCells = row.map(normText).filter(Boolean);
    if (nonEmptyCells.length === 0) continue;

    if (isColumnIndexNumberingRow(row)) continue;

    // 1. Dòng Hợp đồng Chủ đầu tư thanh toán ở cuối bảng (luôn đọc kể cả sau TỔNG CỘNG)
    if (isClientContractRow(row)) {
      flushCurrent();
      const parsedClient = extractClientContractFromRow(row, cols);
      if (parsedClient.found) {
        clientContract = parsedClient;
      }
      continue;
    }

    // 2. Dòng Tổng cộng / Ký duyệt -> kết thúc phần danh sách nhà thầu
    if (isTotalOrSummaryRow(row)) {
      flushCurrent();
      reachedTotalRow = true;
      continue;
    }

    if (reachedTotalRow) continue;

    const sttText = normText(row[cols.sttCol]);
    // Gom toàn bộ chữ từ vùng cột gộp C..H (nameColStart..nameColEnd)
    const nameText = extractMergedSpanText(row, cols.nameColStart, cols.nameColEnd);
    const scopeText = cols.scopeCol >= 0 ? normText(row[cols.scopeCol]) : '';

    if (isSectionHeadingRow(row, sttText, nameText)) {
      flushCurrent();
      continue;
    }

    const rowContract = parseExcelCurrency(row[cols.contractCol]);
    const rowVariation =
      cols.variationCol >= 0 ? parseExcelCurrency(row[cols.variationCol]) : 0;
    const rowSettlement =
      cols.settlementCol >= 0 ? parseExcelCurrency(row[cols.settlementCol]) : 0;
    const rowPaid = cols.paidCols.reduce(
      (sum, idx) => sum + parseExcelCurrency(row[idx]),
      0
    );
    const rowRemaining = parseExcelCurrency(row[cols.remainingCol]);
    const rowNotes = extractRowNotesFromRight(row, cols);
    const rowVatText = cols.vatCol >= 0 ? normText(row[cols.vatCol]) : '';

    const hasNumericStt = /^\d{1,3}\.?$/.test(sttText);

    // QUY TẮC 1: Hàng có tiền > 0 tại cột GIÁ TRỊ THEO HĐ / BG / PO (Cột I) LUÔN là 1 khoản mục chính mới
    // (KHÔNG bắt buộc phải có số STT ở Cột A, xử lý chuẩn dòng thiếu STT như NGUYỄN THỊ HOÀ)
    if (rowContract > 0) {
      flushCurrent();
      const effectiveVendor =
        nameText || scopeText || `Khoản chi dòng ${r + 1}`;
      currentBlock = {
        stt: sttText || String(blocks.length + 1),
        vendorName: effectiveVendor,
        workScopeParts: scopeText && scopeText !== effectiveVendor ? [scopeText] : [],
        contractAmount: rowContract,
        variationAmount: rowVariation,
        settlementAmount: rowSettlement,
        rawPaidAmount: rowPaid,
        rawRemainingAmount: rowRemaining,
        noteParts: [...rowNotes],
        vatCellText: rowVatText,
        sourceRowNumbers: [r + 1],
        subRowsMerged: 0,
      };
      continue;
    }

    // QUY TẮC 2: 1–2 hàng trống tiền tại Cột I ngay bên dưới hàng chính -> gộp chữ ở C..H làm Hạng mục thi công / Nội dung công việc
    const hasSubRowText = Boolean(nameText || scopeText || rowNotes.length > 0);
    if (
      currentBlock &&
      !hasNumericStt &&
      currentBlock.subRowsMerged < 2 &&
      hasSubRowText
    ) {
      if (nameText) currentBlock.workScopeParts.push(nameText);
      if (scopeText) currentBlock.workScopeParts.push(scopeText);
      if (rowVariation > 0 && currentBlock.variationAmount === 0) {
        currentBlock.variationAmount = rowVariation;
      }
      if (rowSettlement > 0 && currentBlock.settlementAmount === 0) {
        currentBlock.settlementAmount = rowSettlement;
      }
      if (rowPaid > 0 && currentBlock.rawPaidAmount === 0) {
        currentBlock.rawPaidAmount = rowPaid;
      }
      if (rowRemaining > 0 && currentBlock.rawRemainingAmount === 0) {
        currentBlock.rawRemainingAmount = rowRemaining;
      }
      if (rowNotes.length > 0) {
        for (const n of rowNotes) {
          if (!currentBlock.noteParts.includes(n)) {
            currentBlock.noteParts.push(n);
          }
        }
      }
      if (rowVatText && !currentBlock.vatCellText) {
        currentBlock.vatCellText = rowVatText;
      }
      currentBlock.sourceRowNumbers.push(r + 1);
      currentBlock.subRowsMerged += 1;
      continue;
    }

    // Fallback: Dòng có STT số & tiền ở cột khác (khi Cột I bỏ trống nhưng có giá trị quyết toán/đã chi)
    const rowHasOtherMoney = rowSettlement > 0 || rowPaid > 0 || rowRemaining > 0;
    if (hasNumericStt && (nameText || scopeText) && rowHasOtherMoney) {
      flushCurrent();
      currentBlock = {
        stt: sttText,
        vendorName: nameText || scopeText,
        workScopeParts: scopeText && scopeText !== nameText ? [scopeText] : [],
        contractAmount: rowSettlement > 0 ? rowSettlement : Math.max(rowPaid, rowRemaining),
        variationAmount: rowVariation,
        settlementAmount: rowSettlement,
        rawPaidAmount: rowPaid,
        rawRemainingAmount: rowRemaining,
        noteParts: [...rowNotes],
        vatCellText: rowVatText,
        sourceRowNumbers: [r + 1],
        subRowsMerged: 0,
      };
    }
  }

  flushCurrent();

  // Chuyển từng block thành Kt02ImportedRowItem với phân loại & tự tính thuế thông minh
  const items: Kt02ImportedRowItem[] = blocks.map((b, idx) => {
    const vendorName = b.vendorName.trim();
    const workScope =
      b.workScopeParts.join(' · ').trim() ||
      `Hạng mục thi công / cung cấp — ${vendorName}`;
    const rawNote = b.noteParts.join(' | ').trim();

    // Đọc đúng 1 lần duy nhất giá trị Hợp đồng / PO từ Cột I (không cộng đúp)
    const baseTotal =
      b.contractAmount > 0
        ? b.contractAmount
        : b.settlementAmount > 0
        ? b.settlementAmount
        : Math.max(b.rawPaidAmount + b.rawRemainingAmount, b.rawPaidAmount, b.rawRemainingAmount);

    const { classification, isTncn10 } = classifyKt02Item(vendorName, workScope, rawNote);
    const combinedUpper = normUpperAscii(`${vendorName} ${workScope} ${rawNote}`);
    const vatInfo =
      classification === 'LABOR' || classification === 'SITE_ADVANCE'
        ? { includesVat: false, vatPercent: 0 }
        : detectVatInfo(combinedUpper, b.vatCellText);

    // Xử lý riêng cho Tổ thợ (TNCN 10%): Gross = baseTotal, Net = 90%, TNCN = 10%
    // Ví dụ: NGUYỄN THỊ HOÀ Gross = 5.333.333 -> Net = 4.800.000, TNCN 10% = 533.333
    const laborNetAmount =
      classification === 'LABOR' && isTncn10 ? Math.round(baseTotal * 0.9) : 0;
    const laborTncnTax =
      classification === 'LABOR' && isTncn10 ? Math.max(0, baseTotal - laborNetAmount) : 0;

    // Xử lý riêng cho Tạm ứng công trường chưa hoàn ứng (vd: PHẠM VĂN MINH ứng 10.000.000, quyết toán 500.000, chưa hoàn 9.500.000)
    if (classification === 'SITE_ADVANCE') {
      const advanceDisbursed =
        b.contractAmount > 0 ? b.contractAmount : b.rawPaidAmount > 0 ? b.rawPaidAmount : baseTotal;
      let advanceSettled = 0;
      if (b.settlementAmount > 0 && b.settlementAmount <= advanceDisbursed) {
        advanceSettled = b.settlementAmount;
      } else if (b.rawRemainingAmount > 0 && b.rawRemainingAmount < advanceDisbursed) {
        advanceSettled = advanceDisbursed - b.rawRemainingAmount;
      } else if (b.rawPaidAmount > 0 && b.rawPaidAmount < advanceDisbursed) {
        advanceSettled = b.rawPaidAmount;
      } else {
        const noteSettled = parseSettledAmountFromAdvanceNote(rawNote);
        if (noteSettled > 0 && noteSettled <= advanceDisbursed) {
          advanceSettled = noteSettled;
        }
      }
      const advanceRemaining = Math.max(0, advanceDisbursed - advanceSettled);

      return {
        id: `kt02-imp-${idx + 1}-${Date.now()}`,
        stt: b.stt,
        vendorName,
        workScope,
        classification: 'SITE_ADVANCE',
        paymentStatus: advanceRemaining > 0 ? 'PARTIAL_PAID' : 'PAID_100',
        contractTotal: advanceDisbursed,
        variationAmount: 0,
        paidAmount: advanceDisbursed,
        rawPaidAmount: b.rawPaidAmount,
        remainingAmount: advanceRemaining,
        rawNote,
        vatPercent: 0,
        includesVat: false,
        isTncn10: false,
        laborNetAmount: 0,
        laborTncnTax: 0,
        advanceDisbursed,
        advanceSettled,
        advanceRemaining,
        hasPaidMismatchWarning: false,
        sourceRowNumbers: b.sourceRowNumbers,
        selected: true,
      };
    }

    const paymentCheck = detectPaymentStatusAndCorrect({
      contractTotal: baseTotal,
      rawPaidAmount: b.rawPaidAmount,
      rawRemainingAmount: b.rawRemainingAmount,
      rawNote,
      vendorName,
    });

    if (paymentCheck.hasPaidMismatchWarning && paymentCheck.warningMessage) {
      warnings.push(paymentCheck.warningMessage);
    }

    return {
      id: `kt02-imp-${idx + 1}-${Date.now()}`,
      stt: b.stt,
      vendorName,
      workScope,
      classification,
      paymentStatus: paymentCheck.paymentStatus,
      contractTotal: baseTotal,
      variationAmount: b.variationAmount,
      paidAmount: paymentCheck.paidAmount,
      rawPaidAmount: b.rawPaidAmount,
      remainingAmount: paymentCheck.remainingAmount,
      rawNote,
      vatPercent: vatInfo.vatPercent,
      includesVat: vatInfo.includesVat,
      isTncn10,
      laborNetAmount,
      laborTncnTax,
      advanceDisbursed: 0,
      advanceSettled: 0,
      advanceRemaining: 0,
      hasPaidMismatchWarning: paymentCheck.hasPaidMismatchWarning,
      warningMessage: paymentCheck.warningMessage,
      sourceRowNumbers: b.sourceRowNumbers,
      selected: true,
    };
  });

  if (items.length === 0) {
    warnings.push(
      'Không tìm thấy dòng dữ liệu nhà thầu/chi phí hợp lệ trong file Excel. Vui lòng kiểm tra đúng mẫu Form KT-02.'
    );
  }

  return {
    fileName,
    sheetName,
    detectedProjectName,
    clientContract,
    items,
    warnings,
    totalRowsScanned: rows.length,
  };
}

/**
 * Đọc file Excel (.xls / .xlsx) từ ArrayBuffer hoặc Uint8Array bằng SheetJS.
 */
export function parseKt02ExcelWorkbook(
  data: ArrayBuffer | Uint8Array,
  fileName = 'Form_KT02.xlsx'
): Kt02ExcelParseResult {
  const wb = XLSX.read(data, { type: 'array' });
  const sheetNames = wb.SheetNames ?? [];
  if (sheetNames.length === 0) {
    return {
      fileName,
      sheetName: '',
      detectedProjectName: '',
      clientContract: {
        contractValue: 0,
        paidAmount: 0,
        remainingAmount: 0,
        rawLabel: '',
        found: false,
      },
      items: [],
      warnings: ['File Excel không có trang tính (sheet) nào.'],
      totalRowsScanned: 0,
    };
  }

  // Ưu tiên sheet có tên chứa KT-02 / KT02 / CONG NO / THANH TOAN
  const preferredSheetName =
    sheetNames.find((name) => {
      const u = normUpperAscii(name);
      return (
        u.includes('KT-02') ||
        u.includes('KT02') ||
        u.includes('CONG NO') ||
        u.includes('THANH TOAN')
      );
    }) ?? sheetNames[0];

  const ws = wb.Sheets[preferredSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: '',
  });

  return parseKt02SheetRows(rows, fileName, preferredSheetName);
}

// ============================================================================
// AUTO-ROUTING ENGINE: NẠP DỮ LIỆU VÀO DỰ ÁN & DANH BẠ ĐỐI TÁC
// ============================================================================

function mapClassificationToKt02Category(c: Kt02ImportClassification): Kt02Category {
  if (c === 'LABOR') return 'Tổ thợ - Nhân công';
  if (c === 'SUPPLIER') return 'Vật tư - Thiết bị đặt mua';
  if (c === 'OTHER') return 'Chi phí khác';
  return 'Nhà thầu phụ';
}

function mapClassificationToPoPartnerType(c: Kt02ImportClassification): PoPartnerType {
  if (c === 'LABOR') return 'LABOR';
  if (c === 'SUPPLIER') return 'SUPPLIER';
  return 'SUBCONTRACTOR';
}

function computePreTaxFromTotal(total: number, vatPercent: number, includesVat: boolean): number {
  const safeTotal = Math.max(0, Math.round(total));
  if (!includesVat || vatPercent <= 0) return safeTotal;
  return Math.round(safeTotal / (1 + vatPercent / 100));
}

function buildUpdatedClientPaymentTracking(
  existing: ClientPaymentTracking | undefined,
  clientContract: Kt02ClientContractSummary,
  importDate: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  nowIso: string
): ClientPaymentTracking {
  const base = existing
    ? normalizeClientPaymentTracking({ clientPaymentTracking: existing })
    : createEmptyClientPaymentTracking();

  const totalContract = Math.max(0, Math.round(clientContract.contractValue));
  const totalPaid = Math.max(0, Math.round(clientContract.paidAmount));

  if (totalContract <= 0 || totalPaid <= 0) {
    return base;
  }

  return {
    ...base,
    stages: {
      ...base.stages,
      ADVANCE_1: {
        stage: 'ADVANCE_1',
        received: true,
        actualAmount: totalPaid,
        receivedDate: importDate,
        voucherNumber: 'Import Form KT-02',
        confirmedById: actor.id,
        confirmedByName: actor.name,
        confirmedAt: nowIso,
      },
      PAYMENT_2: {
        ...base.stages.PAYMENT_2,
        stage: 'PAYMENT_2',
        received: false,
        actualAmount: 0,
      },
      SETTLEMENT: {
        ...base.stages.SETTLEMENT,
        stage: 'SETTLEMENT',
        received: false,
        actualAmount: 0,
      },
    },
  };
}

function isKt02EntryFromPreviousImport(entry: Kt02Entry): boolean {
  const note = entry.note || '';
  return (
    entry.id.startsWith('kt02-imp-') ||
    entry.purchaseOrderId?.startsWith('po-kt02-imp-') === true ||
    note.includes('Import KT-02') ||
    note.includes('Import Form KT-02') ||
    note.includes('Import Excel KT-02')
  );
}

function isPurchaseOrderFromPreviousImport(po: PurchaseOrder): boolean {
  const ref = po.refText || '';
  const terms = po.termsNote || '';
  return (
    po.id.startsWith('po-kt02-imp-') ||
    po.linkedKt02EntryId?.startsWith('kt02-imp-') === true ||
    ref.includes('Import Form KT-02') ||
    ref.includes('Import KT-02') ||
    terms.includes('Import Excel KT-02')
  );
}

function isSiteAdvanceFromPreviousImport(adv: SiteAdvanceRequest): boolean {
  const desc = adv.description || '';
  const note = adv.note || '';
  return (
    adv.id.startsWith('sa-kt02-') ||
    desc.startsWith('[Import KT-02]') ||
    note.includes('Ghi chú KT-02:')
  );
}

/**
 * Dọn sạch toàn bộ bản ghi được sinh ra từ các lần Import KT-02 trước đó trên cùng dự án
 * trước khi nạp danh sách mới (chống trùng lặp 100%, giữ nguyên toàn bộ bản ghi nhập tay).
 */
export function stripPreviousKt02ImportedRecords(project: Project): {
  kt02Entries: Kt02Entry[];
  purchaseOrders: PurchaseOrder[];
  siteAdvances: SiteAdvanceRequest[];
  paymentRequests: Project['paymentRequests'];
  removedOldKt02Count: number;
  removedOldPoCount: number;
  removedOldAdvanceCount: number;
} {
  const existingKt02 = project.kt02Entries ?? [];
  const existingPos = project.purchaseOrders ?? [];
  const existingAdvances = project.siteAdvances ?? [];
  const existingPaymentReqs = project.paymentRequests ?? [];

  const removedPoIds = new Set<string>();
  const keptPos = existingPos.filter((po) => {
    if (isPurchaseOrderFromPreviousImport(po)) {
      removedPoIds.add(po.id);
      return false;
    }
    return true;
  });

  const keptKt02 = existingKt02.filter((e) => !isKt02EntryFromPreviousImport(e));
  const keptAdvances = existingAdvances.filter(
    (a) => !isSiteAdvanceFromPreviousImport(a)
  );
  // Chỉ dọn các ĐNTT nháp gắn vào PO import cũ vừa bị xóa (tuyệt đối không xóa ĐNTT đã chi tiền)
  const keptPaymentReqs = existingPaymentReqs.filter(
    (req) => !(req.status === 'DRAFT' && removedPoIds.has(req.poId))
  );

  return {
    kt02Entries: keptKt02,
    purchaseOrders: keptPos,
    siteAdvances: keptAdvances,
    paymentRequests: keptPaymentReqs,
    removedOldKt02Count: existingKt02.length - keptKt02.length,
    removedOldPoCount: existingPos.length - keptPos.length,
    removedOldAdvanceCount: existingAdvances.length - keptAdvances.length,
  };
}

/**
 * Tự động phân luồng dữ liệu đã duyệt từ Preview Modal vào đối tượng `Project`:
 * 0. Tự động dọn bản ghi cũ sinh ra từ các lần Import KT-02 trước đó (chống trùng lặp 100%, bảo toàn dữ liệu nhập tay).
 * 1. ĐÃ TT 100% -> `project.kt02Entries` (đã quyết toán, đóng dấu ĐÃ THANH TOÁN, KHÔNG tạo PO dư thừa).
 * 2. CHƯA TT / ĐÃ TT LẦN 1 -> `project.kt02Entries` + tự tạo `PurchaseOrder` ở trạng thái `DRAFT` trên Tab Đặt hàng (PO) (kèm liên kết 2 chiều).
 * 3. Tạm ứng công trường -> `project.siteAdvances` (`DISBURSED_OPEN`).
 * 4. Hợp đồng Chủ đầu tư -> cập nhật `project.contractValue` & `project.clientPaymentTracking` (nếu người dùng bật tùy chọn).
 */
export function applyKt02ExcelImportToProject(
  project: Project,
  parseResult: Kt02ExcelParseResult,
  items: Kt02ImportedRowItem[],
  options: Kt02ImportApplyOptions,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  nowIso: string = new Date().toISOString()
): Kt02ImportApplyResult {
  const importDate = options.importDate || getLocalTodayIso(new Date(nowIso));
  const selectedItems = items.filter((it) => it.selected && it.contractTotal > 0);

  // Tự động dọn sạch các bản ghi Import KT-02 cũ trước khi ghi danh sách chuẩn mới nhất
  const cleaned = stripPreviousKt02ImportedRecords(project);
  const nextKt02Entries: Kt02Entry[] = [...cleaned.kt02Entries];
  const nextPurchaseOrders: PurchaseOrder[] = [...cleaned.purchaseOrders];
  const nextSiteAdvances: SiteAdvanceRequest[] = [...cleaned.siteAdvances];
  const nextPaymentRequests = cleaned.paymentRequests;

  let paidCount = 0;
  let pendingPoCount = 0;
  let siteAdvanceCount = 0;
  const createdPoIds: string[] = [];
  const createdKt02Ids: string[] = [];
  const createdAdvanceIds: string[] = [];
  const syncedPartnerNames: string[] = [];
  let totalImportedContractValue = 0;
  let totalImportedPaid = 0;
  let totalImportedRemaining = 0;

  selectedItems.forEach((item, index) => {
    const suffix = `${Date.now()}-${index + 1}`;

    // =========================================================================
    // LUỒNG 3: TẠM ỨNG CÔNG TRƯỜNG CHƯA HOÀN ỨNG -> Sổ Tạm ứng & Hoàn ứng
    // =========================================================================
    if (item.classification === 'SITE_ADVANCE') {
      const advId = `sa-kt02-${suffix}`;
      const advSeq = nextSiteAdvances.length + 1;
      const advCode = `TU-${project.code}-${String(advSeq).padStart(2, '0')}`;
      const disbursed = Math.max(0, Math.round(item.advanceDisbursed || item.contractTotal));
      const settled = Math.max(0, Math.round(item.advanceSettled || 0));
      const remaining = Math.max(0, disbursed - settled);

      const newAdvance: SiteAdvanceRequest = {
        id: advId,
        code: advCode,
        projectId: project.id,
        description: `[Import KT-02] ${item.vendorName} — ${item.workScope}`,
        requestedAmount: disbursed,
        neededDate: importDate,
        note: [
          item.rawNote ? `Ghi chú KT-02: ${item.rawNote}` : '',
          `Đã ứng: ${disbursed.toLocaleString('vi-VN')} đ`,
          settled > 0 ? `Quyết toán thực tế: ${settled.toLocaleString('vi-VN')} đ` : '',
          `Còn treo chưa hoàn ứng: ${remaining.toLocaleString('vi-VN')} đ`,
        ]
          .filter(Boolean)
          .join(' · '),
        status: remaining > 0 ? 'DISBURSED_OPEN' : 'SETTLED',
        createdById: actor.id,
        createdByName: actor.name,
        createdByRole: actor.role,
        createdAt: nowIso,
        updatedAt: nowIso,
        pmReviewedById: actor.id,
        pmReviewedByName: actor.name,
        pmReviewedAt: nowIso,
        disbursedAmount: disbursed,
        disbursedDate: importDate,
        disbursedById: actor.id,
        disbursedByName: actor.name,
        disbursedAt: nowIso,
        manualSpentAmount: settled > 0 ? settled : undefined,
        holderName: item.vendorName,
      };

      nextSiteAdvances.push(newAdvance);
      createdAdvanceIds.push(advId);
      siteAdvanceCount += 1;
      totalImportedContractValue += disbursed;
      totalImportedPaid += disbursed;
      totalImportedRemaining += remaining;
      return;
    }

    // Lưu tên đối tác để đồng bộ vào Danh bạ Nhà thầu & Nhân công
    if (item.vendorName) {
      syncedPartnerNames.push(item.vendorName);
    }

    const category = mapClassificationToKt02Category(item.classification);
    const totalAmount = Math.max(0, Math.round(item.contractTotal));
    const isLabor = item.classification === 'LABOR';
    const vatPct = isLabor ? 0 : item.includesVat ? item.vatPercent : 0;
    const preTaxAmount = isLabor
      ? totalAmount
      : computePreTaxFromTotal(totalAmount, vatPct, item.includesVat);

    const laborNet = isLabor && item.isTncn10
      ? Math.round(totalAmount * 0.9)
      : item.laborNetAmount;
    const laborTax = isLabor && item.isTncn10
      ? Math.max(0, totalAmount - laborNet)
      : item.laborTncnTax;

    const taxSummaryNote = isLabor && item.isTncn10
      ? `Tổ thợ TNCN 10%: Net ${laborNet.toLocaleString('vi-VN')} đ + TNCN ${laborTax.toLocaleString('vi-VN')} đ = Gross ${totalAmount.toLocaleString('vi-VN')} đ`
      : item.includesVat && vatPct > 0
      ? `Bao gồm VAT ${vatPct}%`
      : 'Không bao gồm VAT';

    // =========================================================================
    // LUỒNG 1: ĐÃ THANH TOÁN 100% -> Lưu KT-02 (ĐÃ THANH TOÁN), KHÔNG tạo PO
    // =========================================================================
    if (item.paymentStatus === 'PAID_100') {
      const kt02Id = `kt02-imp-paid-${suffix}`;
      const paidInst: Kt02Installment = {
        id: `kt02-inst-imp-${suffix}`,
        label: 'Đã thanh toán 100% (Import Form KT-02)',
        amount: totalAmount,
        date: importDate,
        note: item.rawNote || 'ĐÃ THANH TOÁN — Nhập từ Form KT-02 Excel',
        approved: true,
        approvedBy: actor.name,
        approvedAt: nowIso,
      };

      const entry: Kt02Entry = {
        id: kt02Id,
        category,
        vendorName: item.vendorName,
        workScope: item.workScope,
        preTaxAmount,
        vatPercent: vatPct,
        tncnPercent: 0, // Với Tổ thợ, Gross đã nằm ở preTaxAmount để tránh nhân đôi 1.1x trong computeKt02RowMetrics
        variationAmount: 0,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [paidInst],
        isSettled: true,
        settledAmount: totalAmount,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        status: 'Đã quyết toán',
        note: [
          '[ĐÃ THANH TOÁN · Import KT-02]',
          taxSummaryNote,
          item.rawNote ? `Ghi chú gốc: ${item.rawNote}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        hasEditWarning: false,
        editHistory: [],
        createdById: actor.id,
        createdByName: actor.name,
        createdByRole: actor.role,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      nextKt02Entries.push(entry);
      createdKt02Ids.push(kt02Id);
      paidCount += 1;
      totalImportedContractValue += totalAmount;
      totalImportedPaid += totalAmount;
      return;
    }

    // =========================================================================
    // LUỒNG 2: CHƯA TT / ĐÃ TT LẦN 1 -> Lưu KT-02 + Tự động tạo PO (DRAFT)
    // =========================================================================
    const kt02Id = `kt02-imp-due-${suffix}`;
    const poId = `po-kt02-imp-${suffix}`;
    const partnerType = mapClassificationToPoPartnerType(item.classification);
    const partnerCode = suggestPartnerCode(item.vendorName, partnerType);
    const poNumber = suggestPoNumber(
      importDate,
      project.code,
      partnerCode,
      nextPurchaseOrders
    );
    const contractNumber = suggestContractNumber(
      importDate,
      partnerType,
      partnerCode,
      nextPurchaseOrders.length + 1
    );
    const needsContract = needsFormalContract(totalAmount, partnerType);

    const paidAmt = Math.min(
      Math.max(0, Math.round(item.paidAmount)),
      totalAmount
    );
    const remainingAmt = Math.max(0, totalAmount - paidAmt);

    const poInstallments: PoPaymentInstallment[] = [];
    const kt02Installments: Kt02Installment[] = [];

    if (paidAmt > 0 && remainingAmt > 0) {
      const paidPct = Math.round((paidAmt / totalAmount) * 1000) / 10;
      const remPct = Math.max(0, Math.round((100 - paidPct) * 10) / 10);
      const inst1Id = `po-inst-imp1-${suffix}`;
      poInstallments.push({
        id: inst1Id,
        label: 'Đợt 1 (Đã thanh toán theo KT-02)',
        percent: paidPct,
        amount: paidAmt,
        dueCondition: 'Đã thanh toán Lần 1 (Import từ Excel KT-02)',
        isPaid: true,
        paidDate: importDate,
        paidByName: actor.name,
        voucherNumber: 'Import KT-02',
      });
      poInstallments.push({
        id: `po-inst-imp2-${suffix}`,
        label: 'Đợt 2 (Còn lại cần lập ĐNTT)',
        percent: remPct,
        amount: remainingAmt,
        dueCondition: 'Thanh toán phần công nợ còn lại sau khi hoàn thiện PO / Hợp đồng / ĐNTT',
        isPaid: false,
      });

      kt02Installments.push({
        id: `kt02-po-${inst1Id}`,
        label: `Đợt 1 (Đã TT theo KT-02 · ${poNumber})`,
        amount: paidAmt,
        date: importDate,
        note: item.rawNote || 'Đã thanh toán Lần 1 (Import KT-02)',
        approved: true,
        approvedBy: actor.name,
        approvedAt: nowIso,
      });
    } else {
      poInstallments.push({
        id: `po-inst-imp1-${suffix}`,
        label: 'Đợt 1 (Thanh toán công nợ theo KT-02)',
        percent: 100,
        amount: totalAmount,
        dueCondition: 'Thanh toán toàn bộ công nợ sau khi hoàn thiện PO / Hợp đồng / ĐNTT',
        isPaid: false,
      });
    }

    const newPo: PurchaseOrder = {
      id: poId,
      poNumber,
      revision: 0,
      poDate: importDate,
      partnerType,
      partnerCode,
      partnerName: item.vendorName,
      partnerAttention: '',
      partnerAddress: '',
      partnerEmail: '',
      partnerMobile: '',
      partnerTaxCode: '',
      refText: `Import Form KT-02 (${parseResult.fileName})`,
      workScope: item.workScope,
      preTaxAmount,
      vatPercent: vatPct,
      contractNumber,
      installments: poInstallments,
      bankAccountNumber: '',
      bankAccountHolder: '',
      bankName: '',
      startDate: project.startDate || importDate,
      endDate: project.endDate || importDate,
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      termsNote: [
        '[Import Excel KT-02 — Cần lập PO / HĐ / ĐNTT]',
        taxSummaryNote,
        item.hasPaidMismatchWarning
          ? '⚠️ Đã hiệu chỉnh từ lỗi cột Đã TT vì ghi chú ghi CHƯA TT.'
          : '',
        item.rawNote ? `Ghi chú gốc KT-02: ${item.rawNote}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      status: 'DRAFT',
      postCompletionEditedFields: [],
      contractStatus: needsContract ? 'DRAFT' : 'COMPLETED',
      contractPostCompletionEditedFields: [],
      contractReviewStatus: needsContract ? 'DRAFT' : 'APPROVED_FOR_PRINT',
      editHistory: [],
      proposalOrigin: 'DRAFT_FROM_PROPOSAL',
      linkedKt02EntryId: kt02Id,
      laborTotalNet: isLabor && item.isTncn10 ? laborNet : undefined,
      laborTncnTax: isLabor && item.isTncn10 ? laborTax : undefined,
      laborTotalGross: isLabor && item.isTncn10 ? totalAmount : undefined,
      createdById: actor.id,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const newKt02: Kt02Entry = {
      id: kt02Id,
      category,
      vendorName: item.vendorName,
      workScope: item.workScope,
      preTaxAmount,
      vatPercent: vatPct,
      tncnPercent: 0,
      variationAmount: 0,
      hasAdvance: false,
      advancePercent: 0,
      requestedAdvanceAmount: 0,
      installments: kt02Installments,
      isSettled: false,
      settledAmount: 0,
      hasWarrantyRetention: false,
      warrantyPercent: 0,
      status:
        paidAmt > 0
          ? 'Đã duyệt chi'
          : 'Chờ Purchasing lập PO & HĐ',
      purchaseOrderId: poId,
      poNumberDisplay: poNumber,
      note: [
        `[Import KT-02 · Đã tạo ${poNumber}]`,
        taxSummaryNote,
        paidAmt > 0
          ? `Đã TT Lần 1: ${paidAmt.toLocaleString('vi-VN')} đ · Còn nợ: ${remainingAmt.toLocaleString('vi-VN')} đ`
          : `Chưa TT · Công nợ: ${remainingAmt.toLocaleString('vi-VN')} đ`,
        item.rawNote ? `Ghi chú gốc: ${item.rawNote}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      hasEditWarning: false,
      editHistory: [],
      createdById: actor.id,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    nextPurchaseOrders.push(newPo);
    nextKt02Entries.push(newKt02);
    createdPoIds.push(poId);
    createdKt02Ids.push(kt02Id);
    pendingPoCount += 1;
    totalImportedContractValue += totalAmount;
    totalImportedPaid += paidAmt;
    totalImportedRemaining += remainingAmt;
  });

  // Cập nhật Giá trị HĐ CĐT & Đợt thu CĐT nếu người dùng chọn
  let nextContractValue = project.contractValue;
  let nextClientPaymentTracking = project.clientPaymentTracking;
  let clientContractUpdated = false;

  if (
    options.applyClientContract &&
    parseResult.clientContract.found &&
    parseResult.clientContract.contractValue > 0
  ) {
    nextContractValue = Math.round(parseResult.clientContract.contractValue);
    nextClientPaymentTracking = buildUpdatedClientPaymentTracking(
      project.clientPaymentTracking,
      parseResult.clientContract,
      importDate,
      actor,
      nowIso
    );
    clientContractUpdated = true;
  }

  const updatedProject: Project = {
    ...project,
    contractValue: nextContractValue,
    clientPaymentTracking: nextClientPaymentTracking,
    kt02Entries: nextKt02Entries,
    purchaseOrders: nextPurchaseOrders,
    siteAdvances: nextSiteAdvances,
    ...(project.paymentRequests ? { paymentRequests: nextPaymentRequests } : {}),
  };

  return {
    updatedProject,
    summary: {
      totalSelected: selectedItems.length,
      paidCount,
      pendingPoCount,
      siteAdvanceCount,
      createdPoIds,
      createdKt02Ids,
      createdAdvanceIds,
      removedOldKt02Count: cleaned.removedOldKt02Count,
      removedOldPoCount: cleaned.removedOldPoCount,
      removedOldAdvanceCount: cleaned.removedOldAdvanceCount,
      clientContractUpdated,
      totalImportedContractValue,
      totalImportedPaid,
      totalImportedRemaining,
      syncedPartnerNames: Array.from(new Set(syncedPartnerNames)),
    },
  };
}

/**
 * Đồng bộ toàn bộ nhà thầu / tổ thợ được Import từ Form KT-02 vào Danh bạ Nhà thầu & Nhân công (`partnerDirectory`).
 */
export function syncImportedKt02PartnersToDirectory(
  directory: DirectoryPartner[],
  items: Kt02ImportedRowItem[],
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  projectCode: string,
  nowIso: string = new Date().toISOString()
): DirectoryPartner[] {
  let next = [...directory];
  const selected = items.filter(
    (it) => it.selected && it.classification !== 'SITE_ADVANCE' && it.vendorName.trim()
  );

  for (const item of selected) {
    const partnerType = mapClassificationToPoPartnerType(item.classification);
    const partnerCode = suggestPartnerCode(item.vendorName, partnerType);
    next = syncPartnerFromPurchaseOrder(
      next,
      actor,
      {
        partnerType,
        partnerCode,
        partnerName: item.vendorName.trim(),
        workScope: item.workScope,
        partnerAttention: '',
        partnerAddress: '',
        partnerEmail: '',
        partnerMobile: '',
        partnerTaxCode: '',
        bankAccountNumber: '',
        bankAccountHolder: '',
        bankName: '',
      },
      projectCode,
      nowIso
    );
  }

  return next;
}
