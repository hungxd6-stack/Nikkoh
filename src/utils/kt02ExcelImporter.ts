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
  suggestPoBankCode,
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
  /** Giá trị Quyết toán cuối cùng (nếu cột Giá trị quyết toán trong file Excel có nhập > 0) */
  finalSettlementAmount?: number;
  /** Giá trị phát sinh (nếu cột riêng có số) */
  variationAmount: number;
  /** Giá trị Tạm ứng Lần 1 đọc tham chiếu từ Cột J (row[9]) — không cộng đúp vào Đã TT */
  advance1Amount?: number;
  /** Số tiền đã thanh toán SAU KHI hiệu chỉnh lỗi nhập liệu (nếu có) */
  paidAmount: number;
  /** Số tiền gốc ở cột Đã thanh toán (Cột U - row[20]) trong Excel (để đối chiếu nếu có cảnh báo) */
  rawPaidAmount: number;
  /** Số tiền còn lại phải thanh toán / hoàn ứng */
  remainingAmount: number;
  /** Ghi chú gốc đọc từ file Excel (Cột AE/AF - row[30]/row[29]/row[31]) */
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
 * Chuẩn hóa số tiền VND từ ô Excel (number hoặc chuỗi có dấu phẩy/chấm/khoảng trắng).
 * - Nếu là number: trả về Math.round(Math.abs(val)).
 * - Nếu là chuỗi: hỗ trợ số nguyên phân tách hàng nghìn ("8,800,000" / "8.800.000" / "20 055 600")
 *   lẫn số thập phân 1-2 chữ số cuối ("1,234,567.89"), trả về 0 nếu không phải số.
 */
export function parseMoney(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.round(Math.abs(val)) : 0;
  }
  if (val === null || val === undefined) return 0;
  const raw = normText(val);
  if (!raw || raw === '-' || raw === '—' || raw === '–') return 0;

  // Bỏ đơn vị tiền tệ và dấu ngoặc âm kế toán
  const cleanUnit = raw
    .replace(/vn[dđ]/gi, '')
    .replace(/[đ₫()]/gi, '')
    .trim();

  // Nếu còn chứa chữ cái (vd: "CHƯA TT", "Bao gồm VAT") -> không phải số tiền
  if (/[a-zA-Z]/.test(cleanUnit)) return 0;

  // Hỗ trợ chuỗi có phần thập phân 1-2 chữ số (vd: "1,234,567.89" hoặc "1.234.567,89")
  const compact = cleanUnit.replace(/\s+/g, '');
  if (/^-?\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(compact)) {
    const parsed = Number(compact.replace(/,/g, ''));
    return Number.isFinite(parsed) ? Math.round(Math.abs(parsed)) : 0;
  }
  if (/^-?\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(compact)) {
    const parsed = Number(compact.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? Math.round(Math.abs(parsed)) : 0;
  }

  // Chuẩn chung theo Form KT-02: xóa toàn bộ dấu phẩy, dấu chấm, khoảng trắng rồi chuyển sang Number
  const digitsOnly = cleanUnit.replace(/[,.\s]/g, '');
  if (!digitsOnly || !/^-?\d+$/.test(digitsOnly)) return 0;
  const parsed = Number(digitsOnly);
  return Number.isFinite(parsed) ? Math.round(Math.abs(parsed)) : 0;
}

/** Alias giữ tương thích ngược với các module/test cũ */
export const parseExcelCurrency = parseMoney;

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

/**
 * Nhận diện hàng dừng "TỔNG CỘNG" / "TOTAL" (không bao giờ kích hoạt nhầm trên dòng CĐT hay ghi chú "Giám đốc").
 */
function isTotalOrSummaryRow(row: unknown[], maxScanCol?: number): boolean {
  if (isClientContractRow(row)) return false;
  const limit =
    typeof maxScanCol === 'number' && maxScanCol > 0
      ? Math.min(row.length, maxScanCol + 1)
      : row.length;
  const joined = row
    .slice(0, limit)
    .map(normUpperAscii)
    .join(' ');
  return (
    /\bTONG CONG\b/.test(joined) ||
    /\bTONG CHI PHI\b/.test(joined) ||
    /\bTONG HOP\b/.test(joined) ||
    /\bTONG GIA TRI\b/.test(joined) ||
    /\bCONG TONG\b/.test(joined) ||
    /\bGRAND TOTAL\b/.test(joined) ||
    /\bTOTAL\b/.test(joined)
  );
}

// ============================================================================
// HEADER & COLUMN COORDINATE DETECTION
// ============================================================================

export interface Kt02DetectedColumns {
  headerRowIndex: number;
  dataStartRowIndex: number;
  isWideNikkohSheet: boolean;
  sttCol: number;
  nameCol: number;
  scopeCol: number;
  colContractVal: number;
  colAdvance1: number;
  colPaidVal: number;
  colSettlementVal: number;
  colRemainingVal: number;
  colNote: number;
  colVat: number;
}

function isSummaryPaidCellHeader(h: string): boolean {
  if (!h) return false;
  if (
    h.includes('TAM UNG') ||
    /\bLAN\s*\d/.test(h) ||
    /\bDOT\s*\d/.test(h) ||
    h.includes('THANH TOAN DOT') ||
    h.includes('THANH TOAN LAN') ||
    h.includes('UNG LAN') ||
    h.includes('UNG DOT') ||
    h.includes('CHUA THANH TOAN') ||
    h.includes('QUYET TOAN')
  ) {
    return false;
  }
  return (
    h.includes('DA THANH TOAN') ||
    h.includes('TONG DA TT') ||
    h === 'DA TT' ||
    h.includes('TONG THANH TOAN')
  );
}

/**
 * Tự động định vị chính xác tọa độ các cột trọng yếu từ dòng tiêu đề bảng Form KT-02:
 * - Tìm hàng tiêu đề chứa "NHÀ THẦU" và "GIÁ TRỊ"
 * - colContractVal: "GIÁ TRỊ THEO HĐ" (mặc định index 8 / Cột I)
 * - colPaidVal: "ĐÃ THANH TOÁN" (mặc định index 20 / Cột U)
 * - colSettlementVal: "GIÁ TRỊ QUYẾT TOÁN" (mặc định index 25 / Cột Z)
 * - colNote: "GHI CHÚ" (mặc định index 31 / Cột AF)
 */
export function locateKt02Columns(rows: unknown[][]): Kt02DetectedColumns {
  const scanLimit = Math.min(rows.length, 30);
  let headerRowIndex = -1;

  // Ưu tiên 1: Tìm đúng hàng tiêu đề chứa đồng thời "NHÀ THẦU" và "GIÁ TRỊ"
  for (let r = 0; r < scanLimit; r++) {
    const joined = (rows[r] ?? []).map(normUpperAscii).join(' ');
    if (joined.includes('NHA THAU') && joined.includes('GIA TRI')) {
      headerRowIndex = r;
      break;
    }
  }

  // Ưu tiên 2 (Fallback cho file rút gọn): Hàng chứa ("NHÀ THẦU" / "HẠNG MỤC" / "ĐỐI TÁC") và ("GIÁ TRỊ" / "ĐÃ THANH TOÁN")
  if (headerRowIndex < 0) {
    for (let r = 0; r < scanLimit; r++) {
      const joined = (rows[r] ?? []).map(normUpperAscii).join(' ');
      const hasNameHdr =
        joined.includes('NHA THAU') ||
        joined.includes('HANG MUC') ||
        joined.includes('DOI TAC') ||
        joined.includes('KHOAN CHI');
      const hasValHdr =
        joined.includes('GIA TRI') ||
        joined.includes('DA THANH TOAN') ||
        joined.includes('THANH TIEN');
      if (hasNameHdr && hasValHdr) {
        headerRowIndex = r;
        break;
      }
    }
  }

  if (headerRowIndex < 0) {
    const maxColsGuess = rows.reduce((m, r) => Math.max(m, (r ?? []).length), 0);
    const isWide = maxColsGuess >= 15;
    let fallbackStart = 1;
    for (let r = 0; r < Math.min(rows.length, 20); r++) {
      if (isColumnIndexNumberingRow(rows[r] ?? [])) {
        fallbackStart = r + 1;
        break;
      }
    }
    return {
      headerRowIndex: 0,
      dataStartRowIndex: fallbackStart,
      isWideNikkohSheet: isWide,
      sttCol: 0,
      nameCol: isWide ? 2 : 1,
      scopeCol: -1,
      colContractVal: isWide ? 8 : 2,
      colAdvance1: isWide ? 9 : -1,
      colPaidVal: isWide ? 20 : 3,
      colSettlementVal: isWide ? 25 : -1,
      colRemainingVal: isWide ? 21 : 4,
      colNote: isWide ? 30 : 5,
      colVat: -1,
    };
  }

  // Gom dải hàng tiêu đề (hàng chính + tối đa 2 hàng sub-header ngay dưới chưa có số tiền/STT và không phải dòng -1, -2)
  const headerBandIndices: number[] = [headerRowIndex];
  for (let offset = 1; offset <= 2; offset++) {
    const idx = headerRowIndex + offset;
    const candidate = rows[idx];
    if (!candidate || candidate.length === 0) break;
    if (isColumnIndexNumberingRow(candidate)) break;
    const hasMoney = candidate.some((cell) => parseMoney(cell) >= 1000);
    const hasNumericStt = /^\d{1,3}\.?$/.test(normText(candidate[0]));
    if (hasMoney || hasNumericStt) break;
    const joinedSub = candidate.map(normUpperAscii).join(' ');
    const looksLikeHeaderSub =
      joinedSub.includes('LAN ') ||
      joinedSub.includes('DOT ') ||
      joinedSub.includes('TAM UNG') ||
      joinedSub.includes('DA TT') ||
      joinedSub.includes('DA THANH TOAN') ||
      joinedSub.includes('QUYET TOAN') ||
      joinedSub.includes('CON LAI') ||
      joinedSub.includes('GHI CHU') ||
      joinedSub.includes('SO TIEN') ||
      joinedSub.includes('NGAY') ||
      joinedSub.includes('VAT') ||
      joinedSub.includes('TONG');
    if (!looksLikeHeaderSub) break;
    headerBandIndices.push(idx);
  }

  // Kiểm tra thêm 1 hàng phía trên nếu tiêu đề gộp 2 tầng có chữ cột (vd: GHI CHÚ / GIÁ TRỊ QUYẾT TOÁN nằm trên 1 dòng)
  const scanRowIndices = [...headerBandIndices];
  if (headerRowIndex > 0) {
    const above = rows[headerRowIndex - 1] ?? [];
    const aboveJoined = above.map(normUpperAscii).join(' ');
    const isTitleRow =
      aboveJoined.includes('FORM KT') ||
      aboveJoined.includes('DU AN') ||
      aboveJoined.includes('CONG TRINH');
    if (
      !isTitleRow &&
      (aboveJoined.includes('GIA TRI') ||
        aboveJoined.includes('QUYET TOAN') ||
        aboveJoined.includes('DA THANH TOAN') ||
        aboveJoined.includes('GHI CHU'))
    ) {
      scanRowIndices.unshift(headerRowIndex - 1);
    }
  }

  const maxCols = Math.max(
    ...scanRowIndices.map((idx) => (rows[idx] ?? []).length),
    0
  );

  // Ghép text riêng từng cột c (KHÔNG lan sang cột bên cạnh)
  const colText: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const parts = scanRowIndices
      .map((idx) => normUpperAscii((rows[idx] ?? [])[c]))
      .filter(Boolean);
    colText.push(parts.join(' ').trim());
  }

  let sttCol = -1;
  let nameCol = -1;
  let scopeCol = -1;
  let colContractVal = -1;
  let colPaidVal = -1;
  let colSettlementVal = -1;
  let colRemainingVal = -1;
  let colNote = -1;
  let colVat = -1;

  // Vòng 1: Khớp chính xác các cột trọng yếu
  for (let c = 0; c < maxCols; c++) {
    const h = colText[c];
    if (!h) continue;

    if (sttCol < 0 && (h === 'STT' || h === 'TT' || h === 'NO' || h === 'NO.')) {
      sttCol = c;
      continue;
    }

    if (
      nameCol < 0 &&
      (h.includes('NHA THAU') ||
        h.includes('DOI TAC') ||
        h.includes('DON VI') ||
        h.includes('HANG MUC') ||
        h.includes('KHOAN CHI'))
    ) {
      nameCol = c;
      continue;
    }

    // 1. Cột GIÁ TRỊ THEO HĐ / BG / PO (ưu tiên tuyệt đối, không bao giờ dính "SỐ HỢP ĐỒNG" hay "QUYẾT TOÁN")
    if (
      colContractVal < 0 &&
      !h.includes('QUYET TOAN') &&
      (h.includes('GIA TRI THEO HD') ||
        h.includes('GIA TRI HD') ||
        h.includes('GIA TRI HOP DONG') ||
        h.includes('HD / BG / PO') ||
        h.includes('HD/BG/PO') ||
        h.includes('BG / PO') ||
        h.includes('BG/PO') ||
        h.includes('GIA TRI PO'))
    ) {
      colContractVal = c;
      continue;
    }

    // 2. Cột GIÁ TRỊ QUYẾT TOÁN (Cột Z = index 25)
    if (
      colSettlementVal < 0 &&
      (h.includes('GIA TRI QUYET TOAN') ||
        h.includes('GIA TRI QT') ||
        h.includes('QUYET TOAN'))
    ) {
      colSettlementVal = c;
      continue;
    }

    // 3. Cột tổng ĐÃ THANH TOÁN (Cột U = index 20, tuyệt đối loại trừ Tạm ứng Lần 1 / Đợt 1..N)
    if (colPaidVal < 0 && isSummaryPaidCellHeader(h)) {
      colPaidVal = c;
      continue;
    }

    // 4. Cột CÒN LẠI
    if (
      colRemainingVal < 0 &&
      (h.includes('CON LAI') ||
        h.includes('PHAI TRA') ||
        h.includes('CON NO') ||
        h.includes('DU NO') ||
        h.includes('CHUA THANH TOAN'))
    ) {
      colRemainingVal = c;
      continue;
    }

    // 5. Cột GHI CHÚ (Cột AF = index 31 — ưu tiên đúng chữ GHI CHÚ / NOTE, tránh nhóm cột TÌNH TRẠNG THANH TOÁN)
    if (colNote < 0 && (h.includes('GHI CHU') || h === 'NOTE' || h.includes('NOTES'))) {
      colNote = c;
      continue;
    }

    // 6. Cột VAT riêng (nếu có)
    if (colVat < 0 && (h === 'VAT' || h.includes('THUE VAT') || h.includes('THUE SUAT'))) {
      colVat = c;
      continue;
    }
  }

  // Vòng 2: Fallback an toàn cho bảng rút gọn hoặc cột tiêu đề phụ
  for (let c = 0; c < maxCols; c++) {
    const h = colText[c];
    if (!h) continue;
    if (
      colContractVal < 0 &&
      !h.includes('QUYET TOAN') &&
      !h.includes('DA THANH TOAN') &&
      !h.includes('CON LAI') &&
      !h.includes('PHAT SINH') &&
      (h.includes('GIA TRI') || h.includes('THANH TIEN') || h.includes('TONG TIEN'))
    ) {
      colContractVal = c;
    }
    if (
      nameCol >= 0 &&
      scopeCol < 0 &&
      c !== nameCol &&
      c !== colContractVal &&
      !h.includes('GIA TRI') &&
      (h.includes('NOI DUNG') || h.includes('CONG VIEC') || h.includes('DIEN GIAI'))
    ) {
      scopeCol = c;
    }
    if (
      colNote < 0 &&
      c > Math.max(colPaidVal, colRemainingVal, colContractVal) &&
      (h.includes('TINH TRANG') || h.includes('TRANG THAI'))
    ) {
      colNote = c;
    }
  }

  const maxSheetCols = rows.reduce((m, r) => Math.max(m, (r ?? []).length), maxCols);
  const isWideNikkohSheet = maxSheetCols >= 15;
  if (sttCol < 0) sttCol = 0;
  if (nameCol < 0) nameCol = isWideNikkohSheet ? 2 : 1;
  if (colContractVal < 0) {
    colContractVal = isWideNikkohSheet ? 8 : (scopeCol >= 0 ? scopeCol : nameCol) + 1;
  }
  const colAdvance1 = isWideNikkohSheet && maxSheetCols > 9 ? 9 : -1;
  if (colPaidVal < 0) {
    colPaidVal = isWideNikkohSheet && maxSheetCols > 20 ? 20 : colContractVal + 1;
  }
  if (
    colSettlementVal < 0 &&
    isWideNikkohSheet &&
    maxSheetCols > 25 &&
    25 !== colPaidVal &&
    25 !== colNote
  ) {
    colSettlementVal = 25;
  }
  if (colRemainingVal < 0) {
    colRemainingVal = colPaidVal + 1 < maxSheetCols ? colPaidVal + 1 : -1;
  }
  if (colNote < 0) {
    colNote =
      isWideNikkohSheet && maxSheetCols > 29
        ? 30
        : Math.max(colRemainingVal, colPaidVal) + 1;
  }

  // Điểm bắt đầu đọc dữ liệu: tìm dòng đánh số cột (-1, -2, -3...) trong 6 dòng sau header nếu có, rồi bắt đầu ngay sau nó
  let dataStartRowIndex = headerBandIndices[headerBandIndices.length - 1] + 1;
  for (let r = headerRowIndex + 1; r < Math.min(rows.length, headerRowIndex + 7); r++) {
    if (isColumnIndexNumberingRow(rows[r] ?? [])) {
      dataStartRowIndex = r + 1;
      break;
    }
  }
  while (
    dataStartRowIndex < rows.length &&
    ((rows[dataStartRowIndex] ?? []).every((cell) => !normText(cell)) ||
      isColumnIndexNumberingRow(rows[dataStartRowIndex] ?? []))
  ) {
    dataStartRowIndex += 1;
  }

  return {
    headerRowIndex,
    dataStartRowIndex,
    isWideNikkohSheet,
    sttCol,
    nameCol,
    scopeCol,
    colContractVal,
    colAdvance1,
    colPaidVal,
    colSettlementVal,
    colRemainingVal,
    colNote,
    colVat,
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
  cols: Kt02DetectedColumns
): Kt02ClientContractSummary {
  const rawLabel = row
    .map(normText)
    .filter((t) => t && !isPureNumericLike(t))
    .join(' — ');

  let contractValue = parseMoney(row[cols.colContractVal]);
  if (contractValue === 0 && cols.colSettlementVal >= 0) {
    contractValue = parseMoney(row[cols.colSettlementVal]);
  }
  let paidAmount = parseMoney(row[cols.colPaidVal]);
  let remainingAmount =
    cols.colRemainingVal >= 0 ? parseMoney(row[cols.colRemainingVal]) : 0;

  // Nếu cấu trúc dòng CĐT nằm lệch cột so với bảng nhà thầu -> trích các số tiền >= 100.000 theo thứ tự trái sang phải
  if (contractValue === 0 && paidAmount === 0) {
    const monetaryValues = row.map(parseMoney).filter((v) => v >= 100000);
    if (monetaryValues.length >= 1) contractValue = monetaryValues[0];
    if (monetaryValues.length >= 2) paidAmount = monetaryValues[1];
    if (monetaryValues.length >= 3) remainingAmount = monetaryValues[2];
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

/**
 * Lấy tên Nhà thầu / Khoản chi trên hàng chính r:
 * - Form KT-02 Nikkoh chuẩn (isWideNikkohSheet / Cột I = row[8]): ưu tiên Cột C (`row[2]`),
 *   dự phòng Cột D (`row[3]`) / Cột B (`row[1]`) / các cột chữ trước Cột I.
 * - Bảng rút gọn (Cột giá trị < 4): đọc đúng cột tên (`nameCol` / `row[1]`).
 */
function extractPrimaryNameCell(row: unknown[], cols: Kt02DetectedColumns): string {
  const pickIfText = (idx: number): string => {
    if (idx < 0 || idx >= cols.colContractVal || idx >= row.length) return '';
    const txt = normText(row[idx]);
    if (!txt || isPureNumericLike(txt)) return '';
    return txt;
  };

  if (cols.colContractVal >= 4) {
    const direct = pickIfText(2) || pickIfText(3) || pickIfText(1);
    if (direct) return direct;
    for (let c = 4; c < cols.colContractVal; c++) {
      const fallback = pickIfText(c);
      if (fallback) return fallback;
    }
    return '';
  }

  return pickIfText(cols.nameCol) || pickIfText(1);
}

/**
 * Lấy Nội dung công việc trên hàng phụ (`rows[r + 1]` hoặc `rows[r + 2]`):
 * - Form KT-02 Nikkoh chuẩn: ưu tiên Cột D (`subRow[3]`), dự phòng Cột C (`subRow[2]`) / Cột B (`subRow[1]`) / các cột chữ trước Cột I.
 * - Bảng rút gọn: đọc đúng cột tên (`nameCol` / `subRow[1]`).
 */
function extractSubWorkContentCell(row: unknown[], cols: Kt02DetectedColumns): string {
  const pickIfText = (idx: number): string => {
    if (idx < 0 || idx >= cols.colContractVal || idx >= row.length) return '';
    const txt = normText(row[idx]);
    if (!txt || isPureNumericLike(txt)) return '';
    return txt;
  };

  if (cols.colContractVal >= 4) {
    const direct = pickIfText(3) || pickIfText(2) || pickIfText(1);
    if (direct) return direct;
    for (let c = 4; c < cols.colContractVal; c++) {
      const fallback = pickIfText(c);
      if (fallback) return fallback;
    }
    return '';
  }

  return pickIfText(cols.nameCol) || pickIfText(1);
}

/**
 * Đọc toàn bộ ghi chú của hàng r:
 * - Form KT-02 Nikkoh rộng: kiểm tra ưu tiên Cột AE (`row[30]`), Cột AD (`row[29]`), Cột AF (`row[31]`)
 *   và toàn bộ các ô ghi chú còn lại từ `min(29, colNote)` tới cuối hàng (AE..AH), bỏ qua ô số thuần túy.
 * - Bảng rút gọn: đọc từ `colNote` tới cuối hàng.
 */
function extractNoteTexts(row: unknown[], cols: Kt02DetectedColumns): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();

  const pushIfNoteText = (idx: number) => {
    if (idx < 0 || idx >= row.length) return;
    const txt = normText(row[idx]);
    if (!txt || isPureNumericLike(txt)) return;
    const key = normUpperAscii(txt);
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(txt);
  };

  if (cols.isWideNikkohSheet) {
    // Ưu tiên chính xác thứ tự AE (30) -> AD (29) -> AF (31) như cấu trúc file KT-02 Nikkoh thực tế
    pushIfNoteText(30);
    pushIfNoteText(29);
    pushIfNoteText(31);
    const tailStart = Math.max(0, Math.min(cols.colNote, 29));
    for (let c = tailStart; c < row.length; c++) {
      pushIfNoteText(c);
    }
    return parts;
  }

  for (let c = Math.max(0, cols.colNote); c < row.length; c++) {
    pushIfNoteText(c);
  }
  return parts;
}

function parseSettledAmountFromAdvanceNote(note: string): number {
  const normalized = stripDiacritics(note);
  const match = normalized.match(
    /(?:quyet\s*toan|qt|da\s*chi|bill|chung\s*tu)\s*[:=-]?\s*([\d.,]+)\s*(tr|trieu|k|nghin|d|vnd)?/i
  );
  if (!match) return 0;
  const rawNum = parseMoney(match[1]);
  if (rawNum <= 0) return 0;
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'tr' || unit === 'trieu') return rawNum * 1_000_000;
  if (unit === 'k' || unit === 'nghin') return rawNum * 1_000;
  return rawNum;
}

/**
 * Hàm phân tích mảng 2 chiều (sheet rows) theo đúng cấu trúc thực tế Form KT-02 Nikkoh:
 * - Hàng chính r: Cột C (`row[2]`) là tên (>= 2 ký tự) VÀ Cột I (`row[8]`) > 0
 * - Nội dung công việc: kiểm tra `rows[r + 1][3]` và `rows[r + 2][3]` (Cột D, không có tiền ở Cột I; dừng ngay nếu gặp hàng mới có tiền ở Cột I)
 * - Đọc chính xác: contractValue = row[8], advance1 = row[9], paidValue = row[20], settlementValue = row[25], note = row[30]/row[29]/row[31]
 * - Dòng cuối bảng "HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN": đọc row[8] (Giá trị HĐ CĐT) và row[20] (CĐT đã thanh toán)
 */
export function parseKt02SheetRows(
  rows: unknown[][],
  fileName = 'Form_KT02.xlsx',
  sheetName = 'KT-02'
): Kt02ExcelParseResult {
  const cols = locateKt02Columns(rows);
  const detectedProjectName = extractProjectNameFromTopRows(rows, cols.headerRowIndex);
  const warnings: string[] = [];

  let clientContract: Kt02ClientContractSummary = {
    contractValue: 0,
    paidAmount: 0,
    remainingAmount: 0,
    rawLabel: '',
    found: false,
  };

  const items: Kt02ImportedRowItem[] = [];
  const batchTs = Date.now();

  for (let r = cols.dataStartRowIndex; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (row.every((cell) => !normText(cell))) continue;
    if (isColumnIndexNumberingRow(row)) continue;

    // 1. Dòng Hợp đồng Chủ đầu tư thanh toán
    if (isClientContractRow(row)) {
      const parsedClient = extractClientContractFromRow(row, cols);
      if (parsedClient.found) {
        clientContract = parsedClient;
      }
      continue;
    }

    // 2. Gặp "TỔNG CỘNG" / "TOTAL" -> dừng đọc danh sách nhà thầu ngay lập tức
    // (quét nốt các dòng phía dưới CHỈ để lấy dòng HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN)
    if (isTotalOrSummaryRow(row, cols.colContractVal)) {
      for (let j = r + 1; j < rows.length; j++) {
        const tailRow = rows[j] ?? [];
        if (isClientContractRow(tailRow)) {
          const parsedClient = extractClientContractFromRow(tailRow, cols);
          if (parsedClient.found) {
            clientContract = parsedClient;
          }
          break;
        }
      }
      break;
    }

    // 3. Kiểm tra hàng chính: Tên ở Cột C (row[2], >= 2 ký tự) VÀ Giá trị HĐ/BG/PO ở Cột I (row[8]) > 0
    const rawName = extractPrimaryNameCell(row, cols);
    const contractVal = parseMoney(row[cols.colContractVal]);

    if (rawName.length < 2 || contractVal <= 0) {
      continue;
    }

    const sttText = normText(row[cols.sttCol]);
    const advance1Amount =
      cols.colAdvance1 >= 0 ? parseMoney(row[cols.colAdvance1]) : 0;
    let rawPaidAmount = parseMoney(row[cols.colPaidVal]);
    let rawSettlementAmount =
      cols.colSettlementVal >= 0 ? parseMoney(row[cols.colSettlementVal]) : 0;
    let rawRemainingAmount =
      cols.colRemainingVal >= 0 ? parseMoney(row[cols.colRemainingVal]) : 0;
    const noteParts = extractNoteTexts(row, cols);
    let vatCellText = cols.colVat >= 0 ? normText(row[cols.colVat]) : '';
    let workContent = cols.scopeCol >= 0 ? normText(row[cols.scopeCol]) : '';
    const sourceRowNumbers: number[] = [r + 1];

    // 4. Tìm Nội dung công việc ở hàng phụ cách 1 hoặc 2 hàng bên dưới (`rows[r + 1][3]` / `rows[r + 2][3]`)
    // Dừng ngay lập tức nếu gặp hàng kế tiếp đã có tiền ở Cột I hoặc dòng TỔNG CỘNG
    for (const offset of [1, 2]) {
      const subRow = rows[r + offset];
      if (!subRow) break;
      if (
        isClientContractRow(subRow) ||
        isTotalOrSummaryRow(subRow, cols.colContractVal)
      ) {
        break;
      }
      if (isColumnIndexNumberingRow(subRow)) continue;
      // Nếu hàng này có tiền tại Cột I -> đây là khoản mục chính tiếp theo, dừng lookahead ngay!
      if (parseMoney(subRow[cols.colContractVal]) > 0) {
        break;
      }
      const subStt = normText(subRow[cols.sttCol]);
      const subHasNumericStt = /^\d{1,3}\.?$/.test(subStt);
      if (subHasNumericStt) break;

      const subText = extractSubWorkContentCell(subRow, cols);
      const subNotes = extractNoteTexts(subRow, cols);
      if (subNotes.length > 0) {
        for (const n of subNotes) {
          if (!noteParts.includes(n)) noteParts.push(n);
        }
      }
      if (rawSettlementAmount === 0 && cols.colSettlementVal >= 0) {
        rawSettlementAmount = parseMoney(subRow[cols.colSettlementVal]);
      }
      if (rawPaidAmount === 0) {
        rawPaidAmount = parseMoney(subRow[cols.colPaidVal]);
      }
      if (rawRemainingAmount === 0 && cols.colRemainingVal >= 0) {
        rawRemainingAmount = parseMoney(subRow[cols.colRemainingVal]);
      }
      if (!vatCellText && cols.colVat >= 0) {
        vatCellText = normText(subRow[cols.colVat]);
      }
      if (subText) {
        workContent = workContent ? `${workContent} · ${subText}` : subText;
        sourceRowNumbers.push(r + offset + 1);
        break; // Lấy đúng 1 dòng nội dung công việc đầu tiên tìm được trong r+1..r+2
      }
    }

    // 5. Khởi tạo object độc lập hoàn toàn với ID duy nhất cho từng dòng
    const vendorName = rawName;
    const resolvedWorkScope =
      workContent.trim() || `Hạng mục thi công / chi phí — ${vendorName}`;
    const rawNote = noteParts.join(' | ').trim();
    const itemIndex = items.length;
    const itemStt = sttText || String(itemIndex + 1);

    const { classification, isTncn10 } = classifyKt02Item(
      vendorName,
      resolvedWorkScope,
      rawNote
    );
    const combinedUpper = normUpperAscii(
      `${vendorName} ${resolvedWorkScope} ${rawNote}`
    );
    const vatInfo =
      classification === 'LABOR' || classification === 'SITE_ADVANCE'
        ? { includesVat: false, vatPercent: 0 }
        : detectVatInfo(combinedUpper, vatCellText);

    // Xử lý Tạm ứng cá nhân chưa hoàn ứng (PHẠM VĂN MINH: đã ứng = row[8], quyết toán = row[25], chưa hoàn = row[8] - row[25])
    if (classification === 'SITE_ADVANCE') {
      const advanceDisbursed = contractVal;
      let advanceSettled = 0;
      if (rawSettlementAmount > 0 && rawSettlementAmount <= advanceDisbursed) {
        advanceSettled = rawSettlementAmount;
      } else if (rawRemainingAmount > 0 && rawRemainingAmount < advanceDisbursed) {
        advanceSettled = advanceDisbursed - rawRemainingAmount;
      } else if (rawPaidAmount > 0 && rawPaidAmount < advanceDisbursed) {
        advanceSettled = rawPaidAmount;
      } else {
        const noteSettled = parseSettledAmountFromAdvanceNote(rawNote);
        if (noteSettled > 0 && noteSettled <= advanceDisbursed) {
          advanceSettled = noteSettled;
        }
      }
      const advanceRemaining = Math.max(0, advanceDisbursed - advanceSettled);

      const advanceItem: Kt02ImportedRowItem = {
        id: `kt02-row-${itemIndex}-${batchTs}`,
        stt: itemStt,
        vendorName,
        workScope: resolvedWorkScope,
        classification: 'SITE_ADVANCE',
        paymentStatus: advanceRemaining > 0 ? 'PARTIAL_PAID' : 'PAID_100',
        contractTotal: advanceDisbursed,
        variationAmount: 0,
        advance1Amount,
        paidAmount: advanceDisbursed,
        rawPaidAmount,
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
        sourceRowNumbers,
        selected: true,
      };
      items.push(advanceItem);
      continue;
    }

    // Xử lý Tổ thợ - Nhân công (TNCN 10%): gross = contractVal, net = Math.round(gross * 0.9), taxTncn = gross - net
    const laborNetAmount =
      classification === 'LABOR' && isTncn10
        ? Math.round(contractVal * 0.9)
        : 0;
    const laborTncnTax =
      classification === 'LABOR' && isTncn10
        ? Math.max(0, contractVal - laborNetAmount)
        : 0;

    // Xử lý trạng thái thanh toán & tự sửa lỗi CHƯA TT có số gõ nhầm ở Cột U
    const paymentCheck = detectPaymentStatusAndCorrect({
      contractTotal: contractVal,
      rawPaidAmount,
      rawRemainingAmount,
      rawNote,
      vendorName,
    });

    if (paymentCheck.hasPaidMismatchWarning && paymentCheck.warningMessage) {
      warnings.push(paymentCheck.warningMessage);
    }

    const item: Kt02ImportedRowItem = {
      id: `kt02-row-${itemIndex}-${batchTs}`,
      stt: itemStt,
      vendorName,
      workScope: resolvedWorkScope,
      classification,
      paymentStatus: paymentCheck.paymentStatus,
      contractTotal: contractVal,
      variationAmount: 0,
      advance1Amount,
      paidAmount: paymentCheck.paidAmount,
      rawPaidAmount,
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
      sourceRowNumbers,
      selected: true,
    };
    items.push(item);
  }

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

export interface Kt02RawWorkbookItem {
  id: string;
  name: string;
  workContent: string;
  category: 'ADVANCE' | 'LABOR' | 'SUBCONTRACTOR';
  contractValue: number;
  paidValue: number;
  settlementValue: number;
  remainingValue: number;
  note: string;
  hasVat: boolean;
  netValue: number;
  taxTncn: number;
}

export interface Kt02RawWorkbookResult {
  items: Kt02RawWorkbookItem[];
  clientContractTotal: number;
  clientPaidTotal: number;
}

export function parseKt02Workbook(arrayBuffer: ArrayBuffer) {
  const workbook = XLSX.read(arrayBuffer, { type: 'array', cellFormula: false });
  const items: any[] = [];
  let clientContractTotal = 0;
  let clientPaidTotal = 0;

  const toNum = (v: any): number => {
    if (typeof v === 'number' && !isNaN(v)) return Math.round(v);
    if (!v) return 0;
    const cleaned = String(v).replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    return isNaN(n) ? 0 : Math.round(n);
  };

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rows || rows.length < 5) continue;

    let headerRowIdx = -1;
    let colContract = 8;
    let colPaid = 20;
    let colSettlement = 25;
    let colNote = 30;

    for (let r = 0; r < rows.length; r++) {
      const rowStr = rows[r].map((c) => String(c || '').toUpperCase()).join('|');
      if (rowStr.includes('NHÀ THẦU') || rowStr.includes('GIÁ TRỊ')) {
        headerRowIdx = r;
        rows[r].forEach((cell, idx) => {
          const t = String(cell || '').toUpperCase().replace(/\s+/g, ' ').trim();
          if (t.includes('GIÁ TRỊ THEO HĐ') || t.includes('/BG/PO')) colContract = idx;
          else if (t === 'ĐÃ THANH TOÁN' || t.includes('ĐÃ THANH TOÁN')) colPaid = idx;
          else if (t.includes('GIÁ TRỊ QUYẾT TOÁN')) colSettlement = idx;
          else if (t.includes('GHI CHÚ')) colNote = idx;
        });
        break;
      }
    }

    const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      const fullText = row.map((c) => String(c || '').toUpperCase()).join(' ');

      if (fullText.includes('HỢP ĐỒNG CHỦ ĐẦU TƯ')) {
        clientContractTotal = toNum(row[colContract]);
        clientPaidTotal = toNum(row[colPaid]);
        continue;
      }

      if (fullText.includes('TỔNG CỘNG') || fullText.includes('TOTAL')) {
        continue;
      }

      // Bỏ qua dòng đánh số cột (-1, -2, -3...)
      if (String(row[0] || '').trim() === '-1' || String(row[colContract] || '').trim() === '-3') {
        continue;
      }

      // Tìm tên nhà thầu/khoản chi ở cột C..G (index 2..6)
      let name = '';
      for (let c = 2; c <= 6; c++) {
        const val = String(row[c] || '').replace(/\s+/g, ' ').trim();
        if (val && val.length >= 2 && isNaN(Number(val))) {
          name = val;
          break;
        }
      }

      const contractValue = toNum(row[colContract]);
      if (!name || contractValue <= 0) continue;

      // Tìm nội dung công việc ở 1-2 dòng bên dưới (không có tiền ở colContract)
      let workContent = '';
      for (let offset = 1; offset <= 2; offset++) {
        if (r + offset < rows.length) {
          const nextRow = rows[r + offset];
          if (toNum(nextRow[colContract]) === 0) {
            for (let c = 2; c <= 6; c++) {
              const sub = String(nextRow[c] || '').replace(/\s+/g, ' ').trim();
              if (sub && sub.length >= 2 && !sub.toUpperCase().includes('TỔNG CỘNG') && !sub.toUpperCase().includes('HỢP ĐỒNG CHỦ ĐẦU TƯ')) {
                workContent = sub;
                break;
              }
            }
          }
          if (workContent) break;
        }
      }

      // Gom ghi chú từ colNote - 2 đến hết hàng
      const noteParts: string[] = [];
      for (let c = Math.max(colSettlement + 1, colNote - 2); c < row.length; c++) {
        const nVal = String(row[c] || '').replace(/\s+/g, ' ').trim();
        if (nVal && isNaN(Number(nVal.replace(/[%.,-]/g, '')))) {
          noteParts.push(nVal);
        }
      }
      const note = noteParts.join(' · ');
      const upperNote = note.toUpperCase();

      let paidValue = toNum(row[colPaid]);
      if (upperNote.includes('CHƯA TT')) {
        paidValue = 0; // Sửa lỗi Excel gõ nhầm cột đã thanh toán khi ghi chú là CHƯA TT
      }
      const rawColSettlement = toNum(row[colSettlement]);
      const settlementValue = rawColSettlement || contractValue;

      const isLabor = upperNote.includes('TNCN 10%') || name.toUpperCase().includes('NHÂN CÔNG');
      const isAdvance = upperNote.includes('CHƯA HOÀN ỨNG') || upperNote.includes('TẠM ỨNG');

      items.push({
        id: `kt02-row-${items.length + 1}-${Date.now()}`,
        name,
        workContent: workContent || name,
        category: isAdvance ? 'ADVANCE' : isLabor ? 'LABOR' : 'SUBCONTRACTOR',
        contractValue,
        paidValue,
        settlementValue,
        explicitSettlementValue: rawColSettlement > 0 ? rawColSettlement : undefined,
        remainingValue: Math.max(0, settlementValue - paidValue),
        note,
        hasVat: !upperNote.includes('KHÔNG BAO GỒM VAT') && !isLabor && !isAdvance,
        netValue: isLabor ? Math.round(contractValue * 0.9) : contractValue,
        taxTncn: isLabor ? contractValue - Math.round(contractValue * 0.9) : 0,
      });
    }
  }

  return { items, clientContractTotal, clientPaidTotal };
}

function classifyMappedKt02Item(rawItem: Kt02RawWorkbookItem): Kt02ImportClassification {
  if (rawItem.category === 'ADVANCE') return 'SITE_ADVANCE';
  if (rawItem.category === 'LABOR') return 'LABOR';

  const nameAscii = normUpperAscii(rawItem.name);
  const scopeAscii = normUpperAscii(rawItem.workContent);
  const combined = `${nameAscii} ${scopeAscii}`;

  const isCompany =
    /\b(CONG TY|CTY|CT\s+TNHH|TNHH|CO PHAN|CP\b|VIET NAM|CORP|LTD|JSC)\b/.test(nameAscii);

  if (
    !isCompany &&
    /(HO SO OHS|\bOHS\b|DOI BAO VE|BAO VE|TOA NHA|LAI VAY|KHOAN VAY|BAO HIEM|\bBH\s*CT\b|CHI PHI\s+(THI CONG\s+)?TOA NHA|CHI PHI\s+LAI\s+VAY)/.test(
      combined
    )
  ) {
    return 'OTHER';
  }

  return 'SUBCONTRACTOR';
}

/**
 * Ánh xạ 1-đối-1 toàn bộ kết quả của `parseKt02Workbook` sang cấu trúc hiển thị
 * cho Modal Đối soát & Nạp tự động (tuyệt đối KHÔNG lọc bỏ bất kỳ dòng nào).
 */
export function buildKt02ParseResultFromWorkbook(
  raw: Kt02RawWorkbookResult,
  fileName = 'Form_KT02.xlsx'
): Kt02ExcelParseResult {
  const warnings: string[] = [];

  const mappedItems: Kt02ImportedRowItem[] = raw.items.map((rawItem, idx) => {
    const classification = classifyMappedKt02Item(rawItem);
    const upperNote = String(rawItem.note || '').toUpperCase();
    const asciiNote = normUpperAscii(rawItem.note || '');
    const contractTotal = Math.max(0, Math.round(rawItem.contractValue || 0));

    if (classification === 'SITE_ADVANCE') {
      const advanceDisbursed = contractTotal;
      let advanceSettled = 0;
      if (rawItem.settlementValue > 0 && rawItem.settlementValue < advanceDisbursed) {
        advanceSettled = Math.round(rawItem.settlementValue);
      } else if (rawItem.paidValue > 0 && rawItem.paidValue < advanceDisbursed) {
        advanceSettled = Math.round(rawItem.paidValue);
      } else {
        const noteSettled = parseSettledAmountFromAdvanceNote(rawItem.note || '');
        if (noteSettled > 0 && noteSettled <= advanceDisbursed) {
          advanceSettled = noteSettled;
        }
      }
      const advanceRemaining = Math.max(0, advanceDisbursed - advanceSettled);

      return {
        id: rawItem.id || `kt02-row-${idx + 1}-${Date.now()}`,
        stt: String(idx + 1),
        vendorName: rawItem.name,
        workScope: rawItem.workContent || rawItem.name,
        classification: 'SITE_ADVANCE',
        paymentStatus: advanceRemaining > 0 ? 'PARTIAL_PAID' : 'PAID_100',
        contractTotal: advanceDisbursed,
        variationAmount: 0,
        paidAmount: advanceDisbursed,
        rawPaidAmount: rawItem.paidValue,
        remainingAmount: advanceRemaining,
        rawNote: rawItem.note || '',
        vatPercent: 0,
        includesVat: false,
        isTncn10: false,
        laborNetAmount: 0,
        laborTncnTax: 0,
        advanceDisbursed,
        advanceSettled,
        advanceRemaining,
        hasPaidMismatchWarning: false,
        sourceRowNumbers: [idx + 1],
        selected: true,
      };
    }

    const paidAmount = Math.max(0, Math.round(rawItem.paidValue || 0));
    const rawExplicitSettlement =
      typeof (rawItem as Kt02RawWorkbookItem & { explicitSettlementValue?: number })
        .explicitSettlementValue === 'number'
        ? Math.max(
            0,
            Math.round(
              (rawItem as Kt02RawWorkbookItem & { explicitSettlementValue?: number })
                .explicitSettlementValue!
            )
          )
        : rawItem.settlementValue > 0 && rawItem.settlementValue !== contractTotal
        ? Math.round(rawItem.settlementValue)
        : 0;
    const effectiveTotal = rawExplicitSettlement > 0 ? rawExplicitSettlement : contractTotal;
    const isMarkedUnpaid =
      upperNote.includes('CHƯA TT') || asciiNote.includes('CHUA TT');

    let paymentStatus: Kt02ImportPaymentStatus;
    if (isMarkedUnpaid || paidAmount <= 0) {
      paymentStatus = 'UNPAID';
    } else if (paidAmount >= effectiveTotal) {
      paymentStatus = 'PAID_100';
    } else {
      paymentStatus = 'PARTIAL_PAID';
    }

    const remainingAmount =
      paymentStatus === 'PAID_100' ? 0 : Math.max(0, effectiveTotal - paidAmount);

    const isLabor = classification === 'LABOR';
    const explicitVatMatch = asciiNote.match(/VAT\s*(\d{1,2})\s*%/);
    const explicitlyNoVat =
      !rawItem.hasVat || /KHONG\s+(BAO\s+GOM\s+)?VAT/.test(asciiNote);

    let includesVat = false;
    let vatPercent = 0;
    if (!isLabor && !explicitlyNoVat) {
      if (explicitVatMatch) {
        vatPercent = Number(explicitVatMatch[1]) || 8;
        includesVat = vatPercent > 0;
      } else if (classification !== 'OTHER') {
        includesVat = true;
        vatPercent = 8;
      }
    }

    return {
      id: rawItem.id || `kt02-row-${idx + 1}-${Date.now()}`,
      stt: String(idx + 1),
      vendorName: rawItem.name,
      workScope: rawItem.workContent || rawItem.name,
      classification,
      paymentStatus,
      contractTotal,
      finalSettlementAmount: rawExplicitSettlement > 0 ? rawExplicitSettlement : undefined,
      variationAmount: 0,
      paidAmount,
      rawPaidAmount: paidAmount,
      remainingAmount,
      rawNote: rawItem.note || '',
      vatPercent,
      includesVat,
      isTncn10: isLabor,
      laborNetAmount: isLabor ? rawItem.netValue : 0,
      laborTncnTax: isLabor ? rawItem.taxTncn : 0,
      advanceDisbursed: 0,
      advanceSettled: 0,
      advanceRemaining: 0,
      hasPaidMismatchWarning: false,
      sourceRowNumbers: [idx + 1],
      selected: true,
    };
  });

  if (mappedItems.length === 0) {
    warnings.push(
      'Không tìm thấy dòng dữ liệu nhà thầu/chi phí hợp lệ trong file Excel. Vui lòng kiểm tra đúng mẫu Form KT-02.'
    );
  }

  const clientContractValue = Math.max(0, Math.round(raw.clientContractTotal || 0));
  const clientPaidAmount = Math.max(0, Math.round(raw.clientPaidTotal || 0));

  return {
    fileName,
    sheetName: 'KT-02',
    detectedProjectName: '',
    clientContract: {
      contractValue: clientContractValue,
      paidAmount: clientPaidAmount,
      remainingAmount: Math.max(0, clientContractValue - clientPaidAmount),
      rawLabel: 'Hợp đồng Chủ đầu tư thanh toán',
      found: clientContractValue > 0 || clientPaidAmount > 0,
    },
    items: mappedItems,
    warnings,
    totalRowsScanned: mappedItems.length,
  };
}

function toArrayBuffer(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

/**
 * Hàm chuẩn đọc file Excel Form KT-02 (.xls / .xlsx) gọi trực tiếp `parseKt02Workbook`.
 */
export function parseKt02ExcelFile(
  data: ArrayBuffer | Uint8Array,
  fileName = 'Form_KT02.xlsx'
): Kt02ExcelParseResult {
  const raw = parseKt02Workbook(toArrayBuffer(data));
  return buildKt02ParseResultFromWorkbook(raw, fileName);
}

/** Alias giữ tương thích ngược cho các component/test đang import parseKt02ExcelWorkbook */
export const parseKt02ExcelWorkbook = parseKt02ExcelFile;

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

  // Bảo vệ tuyệt đối các đợt thanh toán CĐT đã được xác nhận trước đó:
  // Import Excel KT-02 không bao giờ được ghi đè, xóa hoặc cộng dồn lên đợt đã nhận tiền.
  const hasAnyConfirmedStage =
    base.stages.ADVANCE_1.received ||
    base.stages.PAYMENT_2.received ||
    base.stages.SETTLEMENT.received;

  if (hasAnyConfirmedStage) {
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

function isKt02EntryFromPreviousImport(entry: Kt02Entry, projectId?: string): boolean {
  const note = entry.note || '';
  return (
    entry.id.startsWith('kt02-imp-') ||
    entry.id.startsWith('kt02-row-') ||
    (Boolean(projectId) && entry.id.startsWith(`kt02-${projectId}-`)) ||
    entry.purchaseOrderId?.startsWith('po-kt02-') === true ||
    note.includes('Import KT-02') ||
    note.includes('Import Form KT-02') ||
    note.includes('Import Excel KT-02')
  );
}

function isPurchaseOrderFromPreviousImport(po: PurchaseOrder, projectId?: string): boolean {
  const ref = po.refText || '';
  const terms = po.termsNote || '';
  return (
    po.id.startsWith('po-kt02-') ||
    po.linkedKt02EntryId?.startsWith('kt02-imp-') === true ||
    po.linkedKt02EntryId?.startsWith('kt02-row-') === true ||
    (Boolean(projectId) && po.linkedKt02EntryId?.startsWith(`kt02-${projectId}-`) === true) ||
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
    if (isPurchaseOrderFromPreviousImport(po, project.id)) {
      removedPoIds.add(po.id);
      return false;
    }
    return true;
  });

  const keptKt02 = existingKt02.filter(
    (e) => !isKt02EntryFromPreviousImport(e, project.id)
  );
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

  const batchTs = Date.now();
  const usedPoNumbers = new Set(nextPurchaseOrders.map((p) => p.poNumber));
  let poSeqCounter = nextPurchaseOrders.length + 1;

  selectedItems.forEach((item, index) => {
    const itemIdToken = (item.id || `row-${index + 1}-${batchTs}`).replace(/^kt02-/, '');
    const uniqueKey = `${project.id}-${index}-${itemIdToken}`;

    // =========================================================================
    // LUỒNG 3: TẠM ỨNG CÔNG TRƯỜNG CHƯA HOÀN ỨNG -> Sổ Tạm ứng & Hoàn ứng
    // =========================================================================
    if (item.classification === 'SITE_ADVANCE') {
      const advId = `sa-kt02-${uniqueKey}`;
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
    if (item.vendorName && item.classification !== 'OTHER') {
      syncedPartnerNames.push(item.vendorName);
    }

    const category = mapClassificationToKt02Category(item.classification);
    const totalAmount = Math.max(0, Math.round(item.contractTotal));
    const explicitSettlement =
      typeof item.finalSettlementAmount === 'number' && item.finalSettlementAmount > 0
        ? Math.round(item.finalSettlementAmount)
        : 0;
    const effectiveFinalTotal = explicitSettlement > 0 ? explicitSettlement : totalAmount;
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
      const kt02Id = `kt02-${uniqueKey}`;
      const paidInst: Kt02Installment = {
        id: `kt02-inst-${uniqueKey}`,
        label: 'Đã thanh toán 100% (Import Form KT-02)',
        amount: effectiveFinalTotal,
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
        settledAmount: effectiveFinalTotal,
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
      totalImportedContractValue += effectiveFinalTotal;
      totalImportedPaid += effectiveFinalTotal;
      return;
    }

    // =========================================================================
    // LUỒNG 2: CHƯA TT / ĐÃ TT LẦN 1 -> Lưu KT-02 + Tự động tạo PO (DRAFT)
    // (Không tự động gộp đè khi trùng tên nhà thầu — gắn cảnh báo trực quan & luồng kiểm tra Purchasing)
    // =========================================================================
    const kt02Id = `kt02-${uniqueKey}`;
    const poId = `po-kt02-${uniqueKey}`;
    const partnerType = mapClassificationToPoPartnerType(item.classification);
    const partnerCode = suggestPartnerCode(item.vendorName, partnerType);

    // Sinh mã PO tuần tự duy nhất (...-01, ...-02, ..., ...-11), tuyệt đối không trùng mã
    let poNumber = suggestPoNumber(
      importDate,
      project.code,
      partnerCode,
      nextPurchaseOrders,
      String(poSeqCounter).padStart(2, '0')
    );
    while (usedPoNumbers.has(poNumber)) {
      poSeqCounter += 1;
      poNumber = suggestPoNumber(
        importDate,
        project.code,
        partnerCode,
        nextPurchaseOrders,
        String(poSeqCounter).padStart(2, '0')
      );
    }
    usedPoNumbers.add(poNumber);
    const assignedSeq = poSeqCounter;
    poSeqCounter += 1;

    const contractNumber = suggestContractNumber(
      importDate,
      partnerType,
      partnerCode,
      assignedSeq
    );
    const needsContract = needsFormalContract(effectiveFinalTotal, partnerType);

    const paidAmt = Math.min(
      Math.max(0, Math.round(item.paidAmount)),
      effectiveFinalTotal
    );
    const remainingAmt = Math.max(0, effectiveFinalTotal - paidAmt);

    const poInstallments: PoPaymentInstallment[] = [];
    const kt02Installments: Kt02Installment[] = [];

    if (paidAmt > 0 && remainingAmt > 0) {
      const paidPct = Math.round((paidAmt / effectiveFinalTotal) * 1000) / 10;
      const remPct = Math.max(0, Math.round((100 - paidPct) * 10) / 10);
      const inst1Id = `po-inst-1-${uniqueKey}`;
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
        id: `po-inst-2-${uniqueKey}`,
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
        id: `po-inst-1-${uniqueKey}`,
        label: 'Đợt 1 (Thanh toán công nợ theo KT-02)',
        percent: 100,
        amount: effectiveFinalTotal,
        dueCondition: 'Thanh toán toàn bộ công nợ sau khi hoàn thiện PO / Hợp đồng / ĐNTT',
        isPaid: false,
      });
    }

    const newPo: PurchaseOrder = {
      id: poId,
      poNumber,
      bankPaymentCode: suggestPoBankCode(project.code, partnerCode, poNumber),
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
      finalSettlementAmount: explicitSettlement > 0 ? explicitSettlement : undefined,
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
      isSettled: explicitSettlement > 0,
      settledAmount: explicitSettlement > 0 ? explicitSettlement : 0,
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
    totalImportedContractValue += effectiveFinalTotal;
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
    (it) =>
      it.selected &&
      it.classification !== 'SITE_ADVANCE' &&
      it.classification !== 'OTHER' &&
      it.vendorName.trim()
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
