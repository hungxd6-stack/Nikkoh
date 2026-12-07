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
  sttCol: number;
  nameCol: number;
  scopeCol: number;
  colContractVal: number;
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
    return {
      headerRowIndex: 0,
      dataStartRowIndex: 1,
      sttCol: 0,
      nameCol: isWide ? 2 : 1,
      scopeCol: -1,
      colContractVal: isWide ? 8 : 2,
      colPaidVal: isWide ? 20 : 3,
      colSettlementVal: isWide ? 25 : -1,
      colRemainingVal: isWide ? 21 : 4,
      colNote: isWide ? 31 : 5,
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

  const isWideNikkohSheet = maxCols >= 15;
  if (sttCol < 0) sttCol = 0;
  if (nameCol < 0) nameCol = isWideNikkohSheet ? 2 : 1;
  if (colContractVal < 0) {
    colContractVal = isWideNikkohSheet ? 8 : (scopeCol >= 0 ? scopeCol : nameCol) + 1;
  }
  if (colPaidVal < 0) {
    colPaidVal = isWideNikkohSheet && maxCols > 20 ? 20 : colContractVal + 1;
  }
  if (colSettlementVal < 0 && isWideNikkohSheet && maxCols > 25 && 25 !== colPaidVal && 25 !== colNote) {
    colSettlementVal = 25;
  }
  if (colRemainingVal < 0) {
    colRemainingVal = colPaidVal + 1 < maxCols ? colPaidVal + 1 : -1;
  }
  if (colNote < 0) {
    colNote = isWideNikkohSheet && maxCols > 31 ? 31 : Math.max(colRemainingVal, colPaidVal) + 1;
  }

  // Điểm bắt đầu đọc dữ liệu: ngay sau hàng tiêu đề & dòng đánh số cột (-1, -2, -3...)
  let dataStartRowIndex = headerBandIndices[headerBandIndices.length - 1] + 1;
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
    sttCol,
    nameCol,
    scopeCol,
    colContractVal,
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
 * Lấy tên Nhà thầu / Khoản chi trên hàng dữ liệu:
 * - Form KT-02 chuẩn (Cột I >= 4): ưu tiên đọc String(row[2] || row[3] || row[1] || '').trim(),
 *   sau đó quét dự phòng các ô chữ còn lại trong vùng C..H trước cột giá trị.
 * - Bảng rút gọn (Cột giá trị < 4): đọc đúng cột tên (nameCol / index 1).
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
 * Lấy Nội dung công việc ở hàng kế tiếp (rows[i + 1]) từ cột C hoặc D (hoặc cột tên trong bảng rút gọn).
 */
function extractSubWorkScopeCell(row: unknown[], cols: Kt02DetectedColumns): string {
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
 * Đọc toàn bộ ghi chú từ cột GHI CHÚ (colNote, vd: Cột AF = 31) tới hết hàng (AF..AH).
 */
function extractNoteTexts(row: unknown[], cols: Kt02DetectedColumns): string[] {
  const startCol = Math.max(0, cols.colNote);
  const parts: string[] = [];
  const seen = new Set<string>();
  for (let c = startCol; c < row.length; c++) {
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
  const rawNum = parseMoney(match[1]);
  if (rawNum <= 0) return 0;
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'tr' || unit === 'trieu') return rawNum * 1_000_000;
  if (unit === 'k' || unit === 'nghin') return rawNum * 1_000;
  return rawNum;
}

/**
 * Hàm phân tích mảng 2 chiều (sheet rows) theo chuẩn Form KT-02 Nikkoh:
 * - Định vị chính xác colContractVal (Cột I), colPaidVal (Cột U), colSettlementVal (Cột Z), colNote (Cột AF)
 * - Duyệt từng hàng độc lập từ sau dòng (-1, -2, -3...) cho tới trước "TỔNG CỘNG" / "TOTAL"
 * - Chỉ nhận diện khoản mục khi rawName.length >= 3 VÀ contractAmount > 0
 * - Chỉ nhìn duy nhất 1 hàng kế tiếp rows[i + 1] (nếu không có tiền) để lấy Nội dung công việc, tuyệt đối không gộp sang i + 2
 * - Khởi tạo đối tượng độc lập hoàn toàn cho từng dòng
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

  for (let i = cols.dataStartRowIndex; i < rows.length; i++) {
    const row = rows[i] ?? [];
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
    // (chỉ quét riêng các dòng phía dưới để tìm Hợp đồng Chủ đầu tư thanh toán nếu có)
    if (isTotalOrSummaryRow(row, cols.colContractVal)) {
      for (let j = i + 1; j < rows.length; j++) {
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

    // 3. Lấy tên khoản mục & Giá trị theo HĐ/BG/PO của riêng hàng i
    const rawName = extractPrimaryNameCell(row, cols);
    const contractAmount = parseMoney(row[cols.colContractVal]);

    // Điều kiện nhận diện khoản mục hợp lệ: tên >= 3 ký tự VÀ giá trị tiền > 0
    if (rawName.length < 3 || contractAmount <= 0) {
      continue;
    }

    const sttText = normText(row[cols.sttCol]);
    let rawPaidAmount = parseMoney(row[cols.colPaidVal]);
    let rawSettlementAmount =
      cols.colSettlementVal >= 0 ? parseMoney(row[cols.colSettlementVal]) : 0;
    let rawRemainingAmount =
      cols.colRemainingVal >= 0 ? parseMoney(row[cols.colRemainingVal]) : 0;
    const noteParts = extractNoteTexts(row, cols);
    let vatCellText = cols.colVat >= 0 ? normText(row[cols.colVat]) : '';
    let workScope = cols.scopeCol >= 0 ? normText(row[cols.scopeCol]) : '';
    const sourceRowNumbers: number[] = [i + 1];

    // 4. Chỉ kiểm tra DUY NHẤT 1 hàng kế tiếp rows[i + 1] để lấy Nội dung công việc
    // Nếu rows[i + 1] có tiền tại colContractVal === 0 VÀ có chữ tại cột C/D -> gán làm workScope rồi nhảy qua i + 1 (không bao giờ gộp sang i + 2)
    const nextRow = rows[i + 1];
    if (
      nextRow &&
      !isClientContractRow(nextRow) &&
      !isTotalOrSummaryRow(nextRow, cols.colContractVal) &&
      !isColumnIndexNumberingRow(nextRow) &&
      parseMoney(nextRow[cols.colContractVal]) === 0
    ) {
      const nextStt = normText(nextRow[cols.sttCol]);
      const nextHasNumericStt = /^\d{1,3}\.?$/.test(nextStt);
      const subText = extractSubWorkScopeCell(nextRow, cols);
      if (!nextHasNumericStt && subText) {
        workScope = workScope ? `${workScope} · ${subText}` : subText;
        const subNotes = extractNoteTexts(nextRow, cols);
        for (const n of subNotes) {
          if (!noteParts.includes(n)) noteParts.push(n);
        }
        if (rawSettlementAmount === 0 && cols.colSettlementVal >= 0) {
          rawSettlementAmount = parseMoney(nextRow[cols.colSettlementVal]);
        }
        if (rawPaidAmount === 0) {
          rawPaidAmount = parseMoney(nextRow[cols.colPaidVal]);
        }
        if (rawRemainingAmount === 0 && cols.colRemainingVal >= 0) {
          rawRemainingAmount = parseMoney(nextRow[cols.colRemainingVal]);
        }
        if (!vatCellText && cols.colVat >= 0) {
          vatCellText = normText(nextRow[cols.colVat]);
        }
        sourceRowNumbers.push(i + 2);
        i += 1; // Nhảy qua đúng 1 hàng phụ rows[i + 1]
      }
    }

    // 5. Khởi tạo đối tượng mới hoàn toàn độc lập cho từng khoản mục
    const vendorName = rawName;
    const resolvedWorkScope =
      workScope.trim() || `Hạng mục thi công / chi phí — ${vendorName}`;
    const rawNote = noteParts.join(' | ').trim();
    const itemIndex = items.length + 1;
    const itemStt = sttText || String(itemIndex);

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

    // Xử lý riêng cho Tạm ứng công trường chưa hoàn ứng (vd: PHẠM VĂN MINH ứng 10.000.000, Col Z quyết toán 500.000 -> còn treo 9.500.000)
    if (classification === 'SITE_ADVANCE') {
      const advanceDisbursed = contractAmount;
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
        id: `kt02-imp-${itemIndex}-${batchTs}`,
        stt: itemStt,
        vendorName,
        workScope: resolvedWorkScope,
        classification: 'SITE_ADVANCE',
        paymentStatus: advanceRemaining > 0 ? 'PARTIAL_PAID' : 'PAID_100',
        contractTotal: advanceDisbursed,
        variationAmount: 0,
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

    // Xử lý thuế TNCN 10% cho Tổ thợ - Nhân công (vd: NGUYỄN THỊ HOÀ 5.333.333 -> Net 4.800.000 + TNCN 533.333)
    const laborNetAmount =
      classification === 'LABOR' && isTncn10
        ? Math.round(contractAmount * 0.9)
        : 0;
    const laborTncnTax =
      classification === 'LABOR' && isTncn10
        ? Math.max(0, contractAmount - laborNetAmount)
        : 0;

    const paymentCheck = detectPaymentStatusAndCorrect({
      contractTotal: contractAmount,
      rawPaidAmount,
      rawRemainingAmount,
      rawNote,
      vendorName,
    });

    if (paymentCheck.hasPaidMismatchWarning && paymentCheck.warningMessage) {
      warnings.push(paymentCheck.warningMessage);
    }

    const item: Kt02ImportedRowItem = {
      id: `kt02-imp-${itemIndex}-${batchTs}`,
      stt: itemStt,
      vendorName,
      workScope: resolvedWorkScope,
      classification,
      paymentStatus: paymentCheck.paymentStatus,
      contractTotal: contractAmount,
      variationAmount: 0,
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

/**
 * Hàm chuẩn đọc file Excel Form KT-02 (.xls / .xlsx) từ ArrayBuffer / Uint8Array
 * sử dụng SheetJS `XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' })`.
 */
export function parseKt02ExcelFile(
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

  const sheet = wb.Sheets[preferredSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });

  return parseKt02SheetRows(rows, fileName, preferredSheetName);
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
