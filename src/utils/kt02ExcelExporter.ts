import XLSX from 'xlsx-js-style';
import type {
  ExpenseItem,
  Kt02Entry,
  Project,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import {
  computeKt02RowMetrics,
  isKt02EntryActive,
  resolveKt02PipelineState,
  syncContractorsToKt02Entries,
} from './kt02';
import { calculateExpenseAfterTax, isExpenseApproved } from './calculations';
import { calculateClientPaymentSchedule } from './clientPayments';
import {
  computeAdvanceReconciliation,
  isConstructionAdvanceExpense,
} from './siteSupervisorWorkflow';

export interface Kt02ExportLineItem {
  source: 'KT02' | 'SITE_ADVANCE' | 'OTHER_EXPENSE';
  id: string;
  vendorName: string;
  workScope: string;
  contractValue: number;
  /** 5 đợt thực chi: [Lần 1 (J), Lần 2 (L), Lần 3 (N), Lần 4 (P), Lần 5 (R)] */
  installments: [number, number, number, number, number];
  paidTotal: number;
  remainingWithWarranty: number;
  /** Giá trị quyết toán thực tế (mặc định bằng contractValue nếu chưa điều chỉnh quyết toán) */
  settlementValue: number;
  hasWarrantyRetention: boolean;
  warrantyPercent: number;
  warrantyAmount: number;
  remainingAfterWarranty: number;
  note: string;
}

export interface Kt02ExportClientRow {
  label: string;
  contractValue: number;
  installments: [number, number, number, number, number];
  paidTotal: number;
  remainingWithWarranty: number;
  settlementValue: number;
  hasWarrantyRetention: boolean;
  warrantyPercent: number;
  warrantyAmount: number;
  remainingAfterWarranty: number;
  note: string;
}

export interface Kt02ExportTotals {
  contractValue: number;
  installments: [number, number, number, number, number];
  paidTotal: number;
  remainingWithWarranty: number;
  settlementValue: number;
  remainingAfterWarranty: number;
  warrantyAmount: number;
}

export interface Kt02WorkbookBuildResult {
  workbook: XLSX.WorkBook;
  worksheet: XLSX.WorkSheet;
  sheetName: string;
  fileName: string;
  items: Kt02ExportLineItem[];
  totals: Kt02ExportTotals;
  clientRow: Kt02ExportClientRow;
  firstDataRow: number;
  lastDataRow: number;
  totalRowNumber: number;
  clientRowNumber: number;
}

export interface BuildKt02WorkbookOptions {
  kt02Entries?: Kt02Entry[];
  currentUser?: UserAccount;
}

type CellBorderSide = { style: 'thin' | 'medium'; color: { rgb: string } };
type CellStyle = {
  font?: {
    name?: string;
    sz?: number;
    bold?: boolean;
    italic?: boolean;
    color?: { rgb: string };
  };
  fill?: {
    patternType?: 'solid';
    fgColor?: { rgb: string };
  };
  alignment?: {
    horizontal?: 'left' | 'center' | 'right';
    vertical?: 'top' | 'center' | 'bottom';
    wrapText?: boolean;
  };
  border?: {
    top?: CellBorderSide;
    bottom?: CellBorderSide;
    left?: CellBorderSide;
    right?: CellBorderSide;
  };
  numFmt?: string;
};

// ============================================================================
// EXACT COLUMN MAP FOR OFFICIAL NIKKOH FORM KT - 02 (A..AF = 32 COLUMNS)
// ============================================================================
const COL = {
  STT: 0,       // A  (-1)
  SPACER_B: 1,  // B
  NAME_START: 2,// C  (-2 start, C..H merged)
  SCOPE_START: 3,// D (row r+1 work scope starts at D{r+1})
  NAME_END: 7,  // H  (-2 end)
  CONTRACT: 8,  // I  (-3)
  L1_AMT: 9,    // J  (-4)
  L1_PCT: 10,   // K  (-5)
  L2_AMT: 11,   // L  (-6)
  L2_PCT: 12,   // M  (-7)
  L3_AMT: 13,   // N  (-8)
  L3_PCT: 14,   // O  (-9)
  L4_AMT: 15,   // P  (-10)
  L4_PCT: 16,   // Q  (-11)
  L5_AMT: 17,   // R  (-12)
  L5_PCT: 18,   // S  (-13)
  SPACER_T: 19, // T
  PAID_AMT: 20, // U  (-14)
  PAID_PCT: 21, // V  (-15)
  REM_HD_AMT: 22,// W (-16)
  REM_HD_PCT: 23,// X (-17)
  SPACER_Y: 24, // Y
  SETTLE: 25,   // Z  (-18)
  REM_NET_AMT: 26,// AA (-19)
  REM_NET_PCT: 27,// AB (-20)
  SPACER_AC: 28,// AC
  WARRANTY: 29, // AD (-21)
  SPACER_AE: 30,// AE
  NOTE: 31,     // AF (-22)
} as const;

const TOTAL_COLUMNS = 32; // A..AF

const INSTALLMENT_COLS: Array<{ amtIdx: number; pctIdx: number; amtLetter: string }> = [
  { amtIdx: COL.L1_AMT, pctIdx: COL.L1_PCT, amtLetter: 'J' },
  { amtIdx: COL.L2_AMT, pctIdx: COL.L2_PCT, amtLetter: 'L' },
  { amtIdx: COL.L3_AMT, pctIdx: COL.L3_PCT, amtLetter: 'N' },
  { amtIdx: COL.L4_AMT, pctIdx: COL.L4_PCT, amtLetter: 'P' },
  { amtIdx: COL.L5_AMT, pctIdx: COL.L5_PCT, amtLetter: 'R' },
];

const SPACER_COLS = new Set<number>([
  COL.SPACER_B,
  COL.SPACER_T,
  COL.SPACER_Y,
  COL.SPACER_AC,
  COL.SPACER_AE,
]);

const THIN_BORDER_COLOR = '475569';
const HEADER_BORDER_COLOR = '1E293B';

const THIN_GRID_BORDER: CellStyle['border'] = {
  top: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
  bottom: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
  left: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
  right: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
};

const HEADER_GRID_BORDER: CellStyle['border'] = {
  top: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
  bottom: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
  left: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
  right: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
};

const TOTAL_GRID_BORDER: CellStyle['border'] = {
  top: { style: 'medium', color: { rgb: HEADER_BORDER_COLOR } },
  bottom: { style: 'medium', color: { rgb: HEADER_BORDER_COLOR } },
  left: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
  right: { style: 'thin', color: { rgb: HEADER_BORDER_COLOR } },
};

const VND_FMT = '#,##0';
const PCT_FMT = '0.0%';

function roundVnd(val: number | undefined | null): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.round(val);
}

function roundNonNegVnd(val: number | undefined | null): number {
  return Math.max(0, roundVnd(val));
}

function safeFileCode(code?: string): string {
  const cleaned = (code || 'DU_AN')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'DU_AN';
}

export function buildKt02ExportFileName(projectCode?: string): string {
  return `Form_KT-02_CONG_NO_NHA_THAU_${safeFileCode(projectCode)}.xlsx`;
}

function packInstallmentsToFiveSlots(amounts: number[]): {
  slots: [number, number, number, number, number];
  nonZeroCount: number;
} {
  const cleaned = amounts.map((a) => roundNonNegVnd(a)).filter((a) => a > 0);
  const slots: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (let i = 0; i < cleaned.length; i++) {
    if (i < 5) {
      slots[i] = cleaned[i];
    } else {
      // Nếu có hơn 5 đợt thanh toán, gộp phần còn lại vào Lần 5 để SUM(J,L,N,P,R) luôn khớp tổng đã chi
      slots[4] += cleaned[i];
    }
  }
  return { slots, nonZeroCount: cleaned.length };
}

function extractKt02PaidInstallments(
  entry: Kt02Entry,
  project: Project
): {
  slots: [number, number, number, number, number];
  paidCount: number;
} {
  const pipeline = resolveKt02PipelineState(entry, project);
  const paidDnttsSorted = [...pipeline.paidDntts].sort((a, b) =>
    (a.paidDate || a.createdAt || '').localeCompare(b.paidDate || b.createdAt || '')
  );
  const dnttAmounts = paidDnttsSorted
    .map((pr) => roundNonNegVnd(pr.actualPaymentAmount || pr.requestedAmount))
    .filter((amt) => amt > 0);
  const dnttSum = dnttAmounts.reduce((s, v) => s + v, 0);

  const entryInstallmentsSorted = [...(entry.installments ?? [])].sort((a, b) =>
    (a.date || '').localeCompare(b.date || '')
  );
  const entryAmounts = entryInstallmentsSorted
    .map((inst) => roundNonNegVnd(inst.amount))
    .filter((amt) => amt > 0);
  const entrySum = entryAmounts.reduce((s, v) => s + v, 0);

  // Ưu tiên lịch sử các phiếu ĐNTT đã thanh toán; fallback sang installments trực tiếp nếu nhập tay KT-02
  const chosenAmounts =
    dnttAmounts.length > 0 && dnttSum >= entrySum ? dnttAmounts : entryAmounts;

  const packed = packInstallmentsToFiveSlots(chosenAmounts);
  return { slots: packed.slots, paidCount: packed.nonZeroCount };
}

function buildKt02AutoNote(
  entry: Kt02Entry,
  paidTotal: number,
  paidCount: number,
  settlementValue: number,
  remainingAfterWarranty: number
): string {
  let statusPrefix = 'CHƯA TT';
  if (
    (settlementValue > 0 && paidTotal >= settlementValue) ||
    (entry.isSettled && remainingAfterWarranty <= 0 && paidTotal > 0)
  ) {
    statusPrefix = 'ĐÃ TT';
  } else if (paidTotal > 0) {
    statusPrefix = `ĐÃ TT LẦN ${Math.max(1, paidCount)}`;
  }

  let taxSuffix = '';
  if ((entry.tncnPercent ?? 0) > 0) {
    taxSuffix = `BAO GỒM THUẾ TNCN ${entry.tncnPercent}%`;
  } else if ((entry.vatPercent ?? 0) > 0) {
    taxSuffix = 'BAO GỒM VAT';
  } else if (
    entry.category === 'Nhà thầu phụ' ||
    entry.category === 'Vật tư - Thiết bị đặt mua'
  ) {
    taxSuffix = 'BAO GỒM VAT';
  } else {
    taxSuffix = 'KHÔNG VAT';
  }

  const baseNote = `${statusPrefix} · ${taxSuffix}`;
  const customNote = (entry.note ?? '').trim();
  if (!customNote) return baseNote;

  const normalizedCustom = customNote.toUpperCase();
  if (
    normalizedCustom.includes('ĐÃ TT') ||
    normalizedCustom.includes('CHƯA TT') ||
    normalizedCustom.includes('BAO GỒM VAT') ||
    normalizedCustom.includes('TNCN')
  ) {
    return customNote;
  }
  return `${baseNote} (${customNote})`;
}

function buildSiteAdvanceLineItem(
  adv: SiteAdvanceRequest,
  project: Project
): Kt02ExportLineItem {
  const rec = computeAdvanceReconciliation(adv, project);
  const disbursed = roundNonNegVnd(rec.disbursedAmount);
  const requested = roundNonNegVnd(adv.requestedAmount);
  const contractValue = disbursed > 0 ? disbursed : requested;
  const slots: [number, number, number, number, number] = [disbursed, 0, 0, 0, 0];
  const settlementValue =
    adv.status === 'SETTLED' && rec.totalActualSpent > 0
      ? roundNonNegVnd(rec.totalActualSpent)
      : contractValue;
  const remainingWithWarranty = contractValue - disbursed;
  const remainingAfterWarranty = settlementValue - disbursed;

  let note = 'CHƯA HOÀN ỨNG';
  if (adv.status === 'SETTLED') {
    note = 'ĐÃ HOÀN ỨNG';
  } else if (disbursed <= 0) {
    note = 'CHƯA GIẢI NGÂN TẠM ỨNG';
  } else if (adv.status === 'SETTLEMENT_SUBMITTED') {
    note = 'CHỜ DUYỆT HOÀN ỨNG';
  }

  return {
    source: 'SITE_ADVANCE',
    id: adv.id,
    vendorName: `Tạm ứng công trường — ${adv.createdByName || 'Giám sát'} (${adv.code})`,
    workScope: adv.description || adv.note || 'Tạm ứng chi phí thi công công trường',
    contractValue,
    installments: slots,
    paidTotal: disbursed,
    remainingWithWarranty,
    settlementValue,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    warrantyAmount: 0,
    remainingAfterWarranty,
    note,
  };
}

function buildOtherExpenseLineItem(exp: ExpenseItem): Kt02ExportLineItem {
  const gross = roundNonNegVnd(calculateExpenseAfterTax(exp));
  const isPaid =
    isExpenseApproved(exp) ||
    exp.workflowStatus === 'COMPLETED' ||
    Boolean(exp.companyPrepaidDate);
  const paid = isPaid ? gross : 0;
  const remaining = gross - paid;

  const taxLabel =
    (exp.tncnPercent ?? 0) > 0
      ? `BAO GỒM THUẾ TNCN ${exp.tncnPercent}%`
      : (exp.vatPercent ?? 0) > 0
      ? 'BAO GỒM VAT'
      : 'CHI PHÍ NỘI BỘ';
  const note = `${isPaid ? 'ĐÃ TT' : 'CHƯA TT'} · ${taxLabel}`;

  const vendorLabel =
    exp.recipientName?.trim() ||
    `${exp.category}${exp.enteredBy ? ` (${exp.enteredBy})` : ''}`;

  return {
    source: 'OTHER_EXPENSE',
    id: exp.id,
    vendorName: vendorLabel,
    workScope: exp.description || exp.category,
    contractValue: gross,
    installments: [paid, 0, 0, 0, 0],
    paidTotal: paid,
    remainingWithWarranty: remaining,
    settlementValue: gross,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    warrantyAmount: 0,
    remainingAfterWarranty: remaining,
    note,
  };
}

export function collectKt02ExportLineItems(
  project: Project,
  options?: BuildKt02WorkbookOptions
): Kt02ExportLineItem[] {
  const syncedEntries =
    options?.kt02Entries ??
    syncContractorsToKt02Entries(
      project.contractors,
      project.kt02Entries,
      options?.currentUser ?? { id: 'system', name: 'Hệ thống', role: 'ACCOUNTANT' }
    );

  const items: Kt02ExportLineItem[] = [];

  // 1. Nhà thầu phụ, Tổ thợ, Vật tư, Khoản chi KT-02 (bỏ qua dòng đã xóa / đã điều chuyển)
  for (const entry of syncedEntries) {
    if (!isKt02EntryActive(entry)) continue;

    const m = computeKt02RowMetrics(entry);
    const { slots, paidCount } = extractKt02PaidInstallments(entry, project);
    const paidTotal = slots[0] + slots[1] + slots[2] + slots[3] + slots[4];
    const contractValue = roundNonNegVnd(m.contractValueAfterTax);
    // Z{r}: Giá trị quyết toán thực tế (mặc định bằng I{r} nếu chưa điều chỉnh quyết toán)
    const settlementValue =
      entry.isSettled && entry.settledAmount > 0
        ? roundNonNegVnd(entry.settledAmount)
        : contractValue;
    const hasWarrantyRetention = Boolean(entry.hasWarrantyRetention);
    const warrantyPercent = hasWarrantyRetention
      ? Number.isFinite(entry.warrantyPercent) && entry.warrantyPercent > 0
        ? entry.warrantyPercent
        : 5
      : 0;
    const warrantyAmount = hasWarrantyRetention
      ? Math.round(settlementValue * (warrantyPercent / 100))
      : 0;
    const remainingWithWarranty = contractValue - paidTotal;
    const remainingAfterWarranty = settlementValue - paidTotal - warrantyAmount;

    items.push({
      source: 'KT02',
      id: entry.id,
      vendorName: entry.vendorName || 'Nhà thầu / Đối tác',
      workScope: entry.workScope || entry.category || '',
      contractValue,
      installments: slots,
      paidTotal,
      remainingWithWarranty,
      settlementValue,
      hasWarrantyRetention,
      warrantyPercent,
      warrantyAmount,
      remainingAfterWarranty,
      note: buildKt02AutoNote(
        entry,
        paidTotal,
        paidCount,
        settlementValue,
        remainingAfterWarranty
      ),
    });
  }

  // 2. Các khoản tạm ứng công trường đang hoạt động (bỏ qua phiếu bị từ chối)
  const activeAdvances = (project.siteAdvances ?? []).filter(
    (adv) => adv.status !== 'REJECTED_BY_PM'
  );
  for (const adv of activeAdvances) {
    items.push(buildSiteAdvanceLineItem(adv, project));
  }

  // 3. Chi phí nội bộ / chi phí khác (bỏ qua đã xóa/điều chuyển/từ chối và không trùng lặp tạm ứng công trường)
  const activeExpenses = (project.expenses ?? []).filter((exp) => {
    if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') {
      return false;
    }
    if (exp.approvalStatus === 'Từ chối' || exp.workflowStatus === 'REJECTED') {
      return false;
    }
    if (activeAdvances.length > 0 && isConstructionAdvanceExpense(exp)) {
      return false;
    }
    return true;
  });
  for (const exp of activeExpenses) {
    items.push(buildOtherExpenseLineItem(exp));
  }

  return items;
}

export function buildClientPaymentExportRow(project: Project): Kt02ExportClientRow {
  const schedule = calculateClientPaymentSchedule(project);
  const stage1 = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
  const stage2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');
  const stage3 = schedule.stages.find((s) => s.stage === 'SETTLEMENT');

  const p1 = stage1?.received ? roundNonNegVnd(stage1.actualAmount) : 0;
  const p2 = stage2?.received ? roundNonNegVnd(stage2.actualAmount) : 0;
  const p3 = stage3?.received ? roundNonNegVnd(stage3.actualAmount) : 0;
  const p4 = schedule.warrantyRow?.recovered
    ? roundNonNegVnd(schedule.warrantyRow.recoveredAmount)
    : 0;
  const p5 = 0;

  const installments: [number, number, number, number, number] = [p1, p2, p3, p4, p5];
  const paidTotal = p1 + p2 + p3 + p4 + p5;
  const contractValue = roundNonNegVnd(schedule.originalContractValue);
  const settlementValue =
    schedule.effectiveContractValue > 0
      ? roundNonNegVnd(schedule.effectiveContractValue)
      : contractValue;

  const hasWarrantyRetention =
    !schedule.isBankGuarantee &&
    !schedule.warrantyRow?.recovered &&
    (schedule.warrantyRow?.expectedRetentionAmount ?? 0) > 0;
  const warrantyPercent = hasWarrantyRetention
    ? schedule.warrantyRow?.percent || schedule.warrantyRetentionPercent || 5
    : 0;
  const warrantyAmount = hasWarrantyRetention
    ? Math.round(settlementValue * (warrantyPercent / 100))
    : 0;

  const remainingWithWarranty = contractValue - paidTotal;
  const remainingAfterWarranty = settlementValue - paidTotal - warrantyAmount;

  const receivedStageCount = [p1, p2, p3, p4].filter((v) => v > 0).length;
  let note = 'CHƯA TT · BAO GỒM VAT';
  if (settlementValue > 0 && settlementValue - paidTotal <= 0) {
    note = 'ĐÃ TT · BAO GỒM VAT';
  } else if (paidTotal > 0) {
    note =
      remainingAfterWarranty <= 0 && warrantyAmount > 0
        ? 'ĐÃ TT (CÒN GIỮ BẢO HÀNH) · BAO GỒM VAT'
        : `ĐÃ TT LẦN ${receivedStageCount} · BAO GỒM VAT`;
  }

  return {
    label: project.client
      ? `HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN (${project.client})`
      : 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN',
    contractValue,
    installments,
    paidTotal,
    remainingWithWarranty,
    settlementValue,
    hasWarrantyRetention,
    warrantyPercent,
    warrantyAmount,
    remainingAfterWarranty,
    note,
  };
}

function setCell(
  ws: XLSX.WorkSheet,
  r: number,
  c: number,
  cell: XLSX.CellObject & { s?: CellStyle }
): void {
  const addr = XLSX.utils.encode_cell({ r, c });
  ws[addr] = cell;
}

function styleRange(
  ws: XLSX.WorkSheet,
  startR: number,
  startC: number,
  endR: number,
  endC: number,
  style: CellStyle,
  skipSpacers = false
): void {
  for (let r = startR; r <= endR; r++) {
    for (let c = startC; c <= endC; c++) {
      if (skipSpacers && SPACER_COLS.has(c)) continue;
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) {
        ws[addr] = { t: 's', v: '', s: style };
      } else {
        ws[addr] = {
          ...ws[addr],
          s: {
            ...(ws[addr].s as CellStyle | undefined),
            ...style,
          },
        };
      }
    }
  }
}

function makeMoneyCell(
  value: number,
  style: CellStyle,
  formula?: string
): XLSX.CellObject & { s: CellStyle } {
  const cell: XLSX.CellObject & { s: CellStyle } = {
    t: 'n',
    v: roundVnd(value),
    z: VND_FMT,
    s: {
      ...style,
      numFmt: VND_FMT,
      alignment: {
        horizontal: 'right',
        vertical: 'center',
        ...(style.alignment ?? {}),
      },
    },
  };
  if (formula) {
    cell.f = formula;
  }
  return cell;
}

function makePercentCell(
  ratio: number,
  style: CellStyle,
  formula?: string
): XLSX.CellObject & { s: CellStyle } {
  const safeRatio = Number.isFinite(ratio) ? ratio : 0;
  const cell: XLSX.CellObject & { s: CellStyle } = {
    t: 'n',
    v: safeRatio,
    z: PCT_FMT,
    s: {
      ...style,
      numFmt: PCT_FMT,
      alignment: {
        horizontal: 'center',
        vertical: 'center',
        ...(style.alignment ?? {}),
      },
    },
  };
  if (formula) {
    cell.f = formula;
  }
  return cell;
}

function warrantyFormulaForRow(
  excelRow: number,
  hasWarranty: boolean,
  warrantyPercent: number
): string | undefined {
  if (!hasWarranty || warrantyPercent <= 0) return undefined;
  const rate =
    warrantyPercent === 5
      ? '0.05'
      : String(Number((warrantyPercent / 100).toFixed(4)));
  return `ROUND(Z${excelRow}*${rate},0)`;
}

export function buildKt02Workbook(
  project: Project,
  options?: BuildKt02WorkbookOptions
): Kt02WorkbookBuildResult {
  const items = collectKt02ExportLineItems(project, options);
  const clientRow = buildClientPaymentExportRow(project);

  const ws: XLSX.WorkSheet = {};
  const merges: XLSX.Range[] = [];
  const rowHeights: XLSX.RowInfo[] = [];

  // ============================================================================
  // ROWS 1–3: TIÊU ĐỀ ĐẦU BẢNG (CHUẨN MẪU FORM KT - 02 NIKKOH)
  // ============================================================================
  // Row 1: NIKKOH CONSTRUCTION AND TRADING JSC (trái) | FORM KT - 02 (phải)
  setCell(ws, 0, COL.STT, {
    t: 's',
    v: 'NIKKOH CONSTRUCTION AND TRADING JSC',
    s: {
      font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '0F172A' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 0, c: COL.STT }, e: { r: 0, c: COL.SPACER_Y } });

  setCell(ws, 0, COL.SETTLE, {
    t: 's',
    v: 'FORM KT - 02',
    s: {
      font: { name: 'Arial', sz: 12, bold: true, color: { rgb: 'B91C1C' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 0, c: COL.SETTLE }, e: { r: 0, c: COL.NOTE } });
  rowHeights[0] = { hpt: 24 };

  // Row 2: CÔNG NỢ CÁC NHÀ THẦU - DỰ ÁN [TÊN DỰ ÁN IN HOA]
  setCell(ws, 1, COL.STT, {
    t: 's',
    v: `CÔNG NỢ CÁC NHÀ THẦU - DỰ ÁN ${(project.name || '').toUpperCase()}`,
    s: {
      font: { name: 'Arial', sz: 13, bold: true, color: { rgb: '0F172A' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 1, c: COL.STT }, e: { r: 1, c: COL.SPACER_Y } });

  setCell(ws, 1, COL.SETTLE, {
    t: 's',
    v: `Mã dự án: ${project.code || ''}`,
    s: {
      font: { name: 'Arial', sz: 9.5, italic: true, color: { rgb: '475569' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 1, c: COL.SETTLE }, e: { r: 1, c: COL.NOTE } });
  rowHeights[1] = { hpt: 26 };

  // Row 3: * Các giá trị trong bảng đã bao gồm thuế VAT
  setCell(ws, 2, COL.STT, {
    t: 's',
    v: '* Các giá trị trong bảng đã bao gồm thuế VAT',
    s: {
      font: { name: 'Arial', sz: 10, italic: true, color: { rgb: '334155' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 2, c: COL.STT }, e: { r: 2, c: COL.NOTE } });
  rowHeights[2] = { hpt: 20 };

  // ============================================================================
  // ROWS 4 & 5: HEADER CỘT CHUẨN & HÀNG ĐÁNH SỐ (-1, -2, -3 ... -22)
  // ============================================================================
  const headerStyle: CellStyle = {
    font: { name: 'Arial', sz: 9, bold: true, color: { rgb: '0F172A' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: HEADER_GRID_BORDER,
  };

  const numHeaderStyle: CellStyle = {
    font: { name: 'Arial', sz: 8.5, italic: true, bold: true, color: { rgb: '334155' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: HEADER_GRID_BORDER,
  };

  styleRange(ws, 3, 0, 3, TOTAL_COLUMNS - 1, headerStyle, true);
  styleRange(ws, 4, 0, 4, TOTAL_COLUMNS - 1, numHeaderStyle, true);

  const row4Headers: Array<{ c: number; label: string; mergeEndC?: number }> = [
    { c: COL.STT, label: 'SỐ TT' },
    { c: COL.NAME_START, label: 'NHÀ THẦU / Nội dung công việc', mergeEndC: COL.NAME_END },
    { c: COL.CONTRACT, label: 'GIÁ TRỊ THEO HĐ / BG / PO' },
    { c: COL.L1_AMT, label: 'TẠM ỨNG (LẦN 1)' },
    { c: COL.L1_PCT, label: '%' },
    { c: COL.L2_AMT, label: 'THANH TOÁN (LẦN 2)' },
    { c: COL.L2_PCT, label: '%' },
    { c: COL.L3_AMT, label: 'THANH TOÁN (LẦN 3)' },
    { c: COL.L3_PCT, label: '%' },
    { c: COL.L4_AMT, label: 'THANH TOÁN (LẦN 4)' },
    { c: COL.L4_PCT, label: '%' },
    { c: COL.L5_AMT, label: 'THANH TOÁN (LẦN 5)' },
    { c: COL.L5_PCT, label: '%' },
    { c: COL.PAID_AMT, label: 'ĐÃ THANH TOÁN' },
    { c: COL.PAID_PCT, label: '%' },
    { c: COL.REM_HD_AMT, label: 'GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành)' },
    { c: COL.REM_HD_PCT, label: '%' },
    { c: COL.SETTLE, label: 'GIÁ TRỊ QUYẾT TOÁN' },
    { c: COL.REM_NET_AMT, label: 'GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành)' },
    { c: COL.REM_NET_PCT, label: '%' },
    { c: COL.WARRANTY, label: 'GIÁ TRỊ BẢO HÀNH 5%' },
    { c: COL.NOTE, label: 'GHI CHÚ' },
  ];

  for (const h of row4Headers) {
    setCell(ws, 3, h.c, { t: 's', v: h.label, s: headerStyle });
    if (h.mergeEndC !== undefined) {
      merges.push({ s: { r: 3, c: h.c }, e: { r: 3, c: h.mergeEndC } });
      styleRange(ws, 3, h.c, 3, h.mergeEndC, headerStyle);
    }
  }

  const row5Numbers: Array<{ c: number; label: string; mergeEndC?: number }> = [
    { c: COL.STT, label: '-1' },
    { c: COL.NAME_START, label: '-2', mergeEndC: COL.NAME_END },
    { c: COL.CONTRACT, label: '-3' },
    { c: COL.L1_AMT, label: '-4' },
    { c: COL.L1_PCT, label: '-5' },
    { c: COL.L2_AMT, label: '-6' },
    { c: COL.L2_PCT, label: '-7' },
    { c: COL.L3_AMT, label: '-8' },
    { c: COL.L3_PCT, label: '-9' },
    { c: COL.L4_AMT, label: '-10' },
    { c: COL.L4_PCT, label: '-11' },
    { c: COL.L5_AMT, label: '-12' },
    { c: COL.L5_PCT, label: '-13' },
    { c: COL.PAID_AMT, label: '-14' },
    { c: COL.PAID_PCT, label: '-15' },
    { c: COL.REM_HD_AMT, label: '-16' },
    { c: COL.REM_HD_PCT, label: '-17' },
    { c: COL.SETTLE, label: '-18' },
    { c: COL.REM_NET_AMT, label: '-19' },
    { c: COL.REM_NET_PCT, label: '-20' },
    { c: COL.WARRANTY, label: '-21' },
    { c: COL.NOTE, label: '-22' },
  ];

  for (const n of row5Numbers) {
    setCell(ws, 4, n.c, { t: 's', v: n.label, s: numHeaderStyle });
    if (n.mergeEndC !== undefined) {
      merges.push({ s: { r: 4, c: n.c }, e: { r: 4, c: n.mergeEndC } });
      styleRange(ws, 4, n.c, 4, n.mergeEndC, numHeaderStyle);
    }
  }

  rowHeights[3] = { hpt: 36 };
  rowHeights[4] = { hpt: 19 };

  // ============================================================================
  // KHỐI 2 DÒNG CHO TỪNG NHÀ THẦU & CÔNG THỨC EXCEL SỐNG (cell.f)
  // ============================================================================
  const firstDataRow = 6; // 1-indexed Excel row 6 (0-indexed row 5)
  let currentR = 5;

  const totals: Kt02ExportTotals = {
    contractValue: 0,
    installments: [0, 0, 0, 0, 0],
    paidTotal: 0,
    remainingWithWarranty: 0,
    settlementValue: 0,
    remainingAfterWarranty: 0,
    warrantyAmount: 0,
  };

  const dataCellBase: CellStyle = {
    font: { name: 'Arial', sz: 9.5, color: { rgb: '0F172A' } },
    border: THIN_GRID_BORDER,
    alignment: { vertical: 'center' },
  };

  const sttStyle: CellStyle = {
    font: { name: 'Arial', sz: 9.5, bold: true, color: { rgb: '0F172A' } },
    border: THIN_GRID_BORDER,
    alignment: { horizontal: 'center', vertical: 'center' },
  };

  const vendorTitleStyle: CellStyle = {
    font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '0F172A' } },
    border: {
      top: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
      left: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
      right: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
    },
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
  };

  const workScopeStyle: CellStyle = {
    font: { name: 'Arial', sz: 9, italic: true, color: { rgb: '475569' } },
    border: {
      bottom: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
      left: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
      right: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
    },
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
  };

  const scopeIndentStyle: CellStyle = {
    border: {
      bottom: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
      left: { style: 'thin', color: { rgb: THIN_BORDER_COLOR } },
    },
  };

  const noteCellStyle: CellStyle = {
    font: { name: 'Arial', sz: 9, color: { rgb: '1E293B' } },
    border: THIN_GRID_BORDER,
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
  };

  const dataVerticalMergeCols: number[] = [
    COL.STT,
    COL.CONTRACT,
    COL.L1_AMT,
    COL.L1_PCT,
    COL.L2_AMT,
    COL.L2_PCT,
    COL.L3_AMT,
    COL.L3_PCT,
    COL.L4_AMT,
    COL.L4_PCT,
    COL.L5_AMT,
    COL.L5_PCT,
    COL.PAID_AMT,
    COL.PAID_PCT,
    COL.REM_HD_AMT,
    COL.REM_HD_PCT,
    COL.SETTLE,
    COL.REM_NET_AMT,
    COL.REM_NET_PCT,
    COL.WARRANTY,
    COL.NOTE,
  ];

  items.forEach((item, idx) => {
    const rTop = currentR;
    const rSub = currentR + 1;
    const r = rTop + 1; // 1-based Excel row number
    const rowFill =
      idx % 2 === 1
        ? { patternType: 'solid' as const, fgColor: { rgb: 'F8FAFC' } }
        : undefined;
    const cellStyle: CellStyle = rowFill ? { ...dataCellBase, fill: rowFill } : dataCellBase;

    // Apply borders across all non-spacer cells in both rows
    styleRange(ws, rTop, 0, rSub, TOTAL_COLUMNS - 1, cellStyle, true);

    // A{r}: SỐ TT
    setCell(ws, rTop, COL.STT, {
      t: 'n',
      v: idx + 1,
      s: rowFill ? { ...sttStyle, fill: rowFill } : sttStyle,
    });

    // C{r} (merged C{r}:H{r}): Tên Nhà thầu / Cá nhân / Khoản chi (in đậm)
    const vStyle = rowFill ? { ...vendorTitleStyle, fill: rowFill } : vendorTitleStyle;
    setCell(ws, rTop, COL.NAME_START, {
      t: 's',
      v: item.vendorName,
      s: vStyle,
    });
    merges.push({ s: { r: rTop, c: COL.NAME_START }, e: { r: rTop, c: COL.NAME_END } });
    styleRange(ws, rTop, COL.NAME_START, rTop, COL.NAME_END, vStyle);

    // D{r+1} (merged D{r+1}:H{r+1}): Nội dung công việc / Hạng mục thi công (chữ nghiêng)
    setCell(ws, rSub, COL.NAME_START, {
      t: 's',
      v: '',
      s: rowFill ? { ...scopeIndentStyle, fill: rowFill } : scopeIndentStyle,
    });
    const sStyle = rowFill ? { ...workScopeStyle, fill: rowFill } : workScopeStyle;
    setCell(ws, rSub, COL.SCOPE_START, {
      t: 's',
      v: item.workScope,
      s: sStyle,
    });
    merges.push({ s: { r: rSub, c: COL.SCOPE_START }, e: { r: rSub, c: COL.NAME_END } });
    styleRange(ws, rSub, COL.SCOPE_START, rSub, COL.NAME_END, sStyle);

    // I{r}: GIÁ TRỊ THEO HĐ / BG / PO
    setCell(ws, rTop, COL.CONTRACT, makeMoneyCell(item.contractValue, cellStyle));

    // J,K | L,M | N,O | P,Q | R,S: Lần 1..5 + công thức %
    INSTALLMENT_COLS.forEach(({ amtIdx, pctIdx, amtLetter }, slotIdx) => {
      const amt = item.installments[slotIdx];
      const ratio = item.contractValue > 0 ? amt / item.contractValue : 0;
      setCell(ws, rTop, amtIdx, makeMoneyCell(amt, cellStyle));
      setCell(
        ws,
        rTop,
        pctIdx,
        makePercentCell(ratio, cellStyle, `IF(I${r}>0,${amtLetter}${r}/I${r},0)`)
      );
    });

    // U{r}: ĐÃ THANH TOÁN = SUM(J{r},L{r},N{r},P{r},R{r})
    setCell(
      ws,
      rTop,
      COL.PAID_AMT,
      makeMoneyCell(
        item.paidTotal,
        {
          ...cellStyle,
          font: { name: 'Arial', sz: 9.5, bold: true, color: { rgb: '065F46' } },
        },
        `SUM(J${r},L${r},N${r},P${r},R${r})`
      )
    );
    // V{r}: % Đã TT = IF(I{r}>0,U{r}/I{r},0)
    setCell(
      ws,
      rTop,
      COL.PAID_PCT,
      makePercentCell(
        item.contractValue > 0 ? item.paidTotal / item.contractValue : 0,
        cellStyle,
        `IF(I${r}>0,U${r}/I${r},0)`
      )
    );

    // W{r}: GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành) = I{r}-U{r}
    setCell(
      ws,
      rTop,
      COL.REM_HD_AMT,
      makeMoneyCell(item.remainingWithWarranty, cellStyle, `I${r}-U${r}`)
    );
    // X{r}: % HĐ còn lại = IF(I{r}>0,W{r}/I{r},0)
    setCell(
      ws,
      rTop,
      COL.REM_HD_PCT,
      makePercentCell(
        item.contractValue > 0 ? item.remainingWithWarranty / item.contractValue : 0,
        cellStyle,
        `IF(I${r}>0,W${r}/I${r},0)`
      )
    );

    // Z{r}: GIÁ TRỊ QUYẾT TOÁN (giá trị số thực tế, mặc định bằng I{r} nếu chưa điều chỉnh)
    setCell(ws, rTop, COL.SETTLE, makeMoneyCell(item.settlementValue, cellStyle));

    // AD{r}: GIÁ TRỊ BẢO HÀNH 5% = ROUND(Z{r}*0.05,0) hoặc 0
    const warFormula = warrantyFormulaForRow(
      r,
      item.hasWarrantyRetention,
      item.warrantyPercent
    );
    setCell(
      ws,
      rTop,
      COL.WARRANTY,
      makeMoneyCell(item.warrantyAmount, cellStyle, warFormula)
    );

    // AA{r}: GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành) = Z{r}-U{r}-AD{r}
    setCell(
      ws,
      rTop,
      COL.REM_NET_AMT,
      makeMoneyCell(
        item.remainingAfterWarranty,
        {
          ...cellStyle,
          font: { name: 'Arial', sz: 9.5, bold: true, color: { rgb: '991B1B' } },
        },
        `Z${r}-U${r}-AD${r}`
      )
    );
    // AB{r}: % Còn lại trừ BH = IF(Z{r}>0,AA{r}/Z{r},0)
    setCell(
      ws,
      rTop,
      COL.REM_NET_PCT,
      makePercentCell(
        item.settlementValue > 0 ? item.remainingAfterWarranty / item.settlementValue : 0,
        cellStyle,
        `IF(Z${r}>0,AA${r}/Z${r},0)`
      )
    );

    // AF{r}: GHI CHÚ
    setCell(ws, rTop, COL.NOTE, {
      t: 's',
      v: item.note,
      s: rowFill ? { ...noteCellStyle, fill: rowFill } : noteCellStyle,
    });

    // Vertically merge A and I..AF across the 2-row vendor block (values stay strictly in row r)
    for (const cIdx of dataVerticalMergeCols) {
      merges.push({ s: { r: rTop, c: cIdx }, e: { r: rSub, c: cIdx } });
    }

    rowHeights[rTop] = { hpt: 21 };
    rowHeights[rSub] = { hpt: 19 };

    // Accumulate exact cached totals
    totals.contractValue += item.contractValue;
    for (let k = 0; k < 5; k++) {
      totals.installments[k] += item.installments[k];
    }
    totals.paidTotal += item.paidTotal;
    totals.remainingWithWarranty += item.remainingWithWarranty;
    totals.settlementValue += item.settlementValue;
    totals.remainingAfterWarranty += item.remainingAfterWarranty;
    totals.warrantyAmount += item.warrantyAmount;

    currentR += 2;
  });

  const lastDataRow = items.length > 0 ? currentR : firstDataRow - 1;

  // ============================================================================
  // DÒNG TỔNG KẾT 1: TỔNG CỘNG / TOTAL (CÔNG THỨC =SUM(...) THẬT)
  // ============================================================================
  const totalR = currentR;
  const totalRowNumber = totalR + 1;

  const totalStyle: CellStyle = {
    font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '0F172A' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'DBEAFE' } },
    border: TOTAL_GRID_BORDER,
    alignment: { vertical: 'center' },
  };

  styleRange(ws, totalR, 0, totalR, TOTAL_COLUMNS - 1, totalStyle, true);
  setCell(ws, totalR, COL.STT, {
    t: 's',
    v: '',
    s: totalStyle,
  });
  setCell(ws, totalR, COL.NAME_START, {
    t: 's',
    v: 'TỔNG CỘNG / TOTAL',
    s: {
      ...totalStyle,
      alignment: { horizontal: 'center', vertical: 'center' },
    },
  });
  merges.push({ s: { r: totalR, c: COL.NAME_START }, e: { r: totalR, c: COL.NAME_END } });

  const sumFormula = (colLetter: string): string | undefined =>
    items.length > 0 ? `SUM(${colLetter}${firstDataRow}:${colLetter}${lastDataRow})` : undefined;

  setCell(ws, totalR, COL.CONTRACT, makeMoneyCell(totals.contractValue, totalStyle, sumFormula('I')));

  INSTALLMENT_COLS.forEach(({ amtIdx, pctIdx, amtLetter }, slotIdx) => {
    const val = totals.installments[slotIdx];
    const ratio = totals.contractValue > 0 ? val / totals.contractValue : 0;
    setCell(ws, totalR, amtIdx, makeMoneyCell(val, totalStyle, sumFormula(amtLetter)));
    setCell(
      ws,
      totalR,
      pctIdx,
      makePercentCell(
        ratio,
        totalStyle,
        `IF(I${totalRowNumber}>0,${amtLetter}${totalRowNumber}/I${totalRowNumber},0)`
      )
    );
  });

  setCell(ws, totalR, COL.PAID_AMT, makeMoneyCell(totals.paidTotal, totalStyle, sumFormula('U')));
  setCell(
    ws,
    totalR,
    COL.PAID_PCT,
    makePercentCell(
      totals.contractValue > 0 ? totals.paidTotal / totals.contractValue : 0,
      totalStyle,
      `IF(I${totalRowNumber}>0,U${totalRowNumber}/I${totalRowNumber},0)`
    )
  );

  setCell(
    ws,
    totalR,
    COL.REM_HD_AMT,
    makeMoneyCell(totals.remainingWithWarranty, totalStyle, sumFormula('W'))
  );
  setCell(
    ws,
    totalR,
    COL.REM_HD_PCT,
    makePercentCell(
      totals.contractValue > 0 ? totals.remainingWithWarranty / totals.contractValue : 0,
      totalStyle,
      `IF(I${totalRowNumber}>0,W${totalRowNumber}/I${totalRowNumber},0)`
    )
  );

  setCell(ws, totalR, COL.SETTLE, makeMoneyCell(totals.settlementValue, totalStyle, sumFormula('Z')));

  setCell(
    ws,
    totalR,
    COL.REM_NET_AMT,
    makeMoneyCell(totals.remainingAfterWarranty, totalStyle, sumFormula('AA'))
  );
  setCell(
    ws,
    totalR,
    COL.REM_NET_PCT,
    makePercentCell(
      totals.settlementValue > 0 ? totals.remainingAfterWarranty / totals.settlementValue : 0,
      totalStyle,
      `IF(Z${totalRowNumber}>0,AA${totalRowNumber}/Z${totalRowNumber},0)`
    )
  );

  setCell(
    ws,
    totalR,
    COL.WARRANTY,
    makeMoneyCell(totals.warrantyAmount, totalStyle, sumFormula('AD'))
  );

  setCell(ws, totalR, COL.NOTE, {
    t: 's',
    v: `${items.length} hạng mục`,
    s: {
      ...totalStyle,
      alignment: { horizontal: 'center', vertical: 'center' },
    },
  });
  rowHeights[totalR] = { hpt: 26 };

  // ============================================================================
  // DÒNG TỔNG KẾT 2: HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN (CÔNG THỨC SỐNG Y HỆT DÒNG TRÊN)
  // ============================================================================
  const clientR = totalR + 1;
  const cr = clientR + 1; // 1-indexed client row number

  const clientStyle: CellStyle = {
    font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '78350F' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'FEF3C7' } },
    border: TOTAL_GRID_BORDER,
    alignment: { vertical: 'center' },
  };

  styleRange(ws, clientR, 0, clientR, TOTAL_COLUMNS - 1, clientStyle, true);
  setCell(ws, clientR, COL.STT, { t: 's', v: '', s: clientStyle });
  setCell(ws, clientR, COL.NAME_START, {
    t: 's',
    v: clientRow.label,
    s: {
      ...clientStyle,
      alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    },
  });
  merges.push({ s: { r: clientR, c: COL.NAME_START }, e: { r: clientR, c: COL.NAME_END } });

  // I{cr}: Giá trị HĐ gốc CĐT
  setCell(ws, clientR, COL.CONTRACT, makeMoneyCell(clientRow.contractValue, clientStyle));

  // J,K .. R,S: Các đợt CĐT đã thanh toán + công thức %
  INSTALLMENT_COLS.forEach(({ amtIdx, pctIdx, amtLetter }, slotIdx) => {
    const val = clientRow.installments[slotIdx];
    const ratio = clientRow.contractValue > 0 ? val / clientRow.contractValue : 0;
    setCell(ws, clientR, amtIdx, makeMoneyCell(val, clientStyle));
    setCell(
      ws,
      clientR,
      pctIdx,
      makePercentCell(ratio, clientStyle, `IF(I${cr}>0,${amtLetter}${cr}/I${cr},0)`)
    );
  });

  // U{cr}: ĐÃ THANH TOÁN = SUM(J{cr},L{cr},N{cr},P{cr},R{cr})
  setCell(
    ws,
    clientR,
    COL.PAID_AMT,
    makeMoneyCell(clientRow.paidTotal, clientStyle, `SUM(J${cr},L${cr},N${cr},P${cr},R${cr})`)
  );
  setCell(
    ws,
    clientR,
    COL.PAID_PCT,
    makePercentCell(
      clientRow.contractValue > 0 ? clientRow.paidTotal / clientRow.contractValue : 0,
      clientStyle,
      `IF(I${cr}>0,U${cr}/I${cr},0)`
    )
  );

  // W{cr}: GIÁ TRỊ HĐ CÒN LẠI = I{cr}-U{cr}
  setCell(
    ws,
    clientR,
    COL.REM_HD_AMT,
    makeMoneyCell(clientRow.remainingWithWarranty, clientStyle, `I${cr}-U${cr}`)
  );
  setCell(
    ws,
    clientR,
    COL.REM_HD_PCT,
    makePercentCell(
      clientRow.contractValue > 0 ? clientRow.remainingWithWarranty / clientRow.contractValue : 0,
      clientStyle,
      `IF(I${cr}>0,W${cr}/I${cr},0)`
    )
  );

  // Z{cr}: GIÁ TRỊ QUYẾT TOÁN CĐT
  setCell(ws, clientR, COL.SETTLE, makeMoneyCell(clientRow.settlementValue, clientStyle));

  // AD{cr}: GIÁ TRỊ BẢO HÀNH CĐT
  const clientWarFormula = warrantyFormulaForRow(
    cr,
    clientRow.hasWarrantyRetention,
    clientRow.warrantyPercent
  );
  setCell(
    ws,
    clientR,
    COL.WARRANTY,
    makeMoneyCell(clientRow.warrantyAmount, clientStyle, clientWarFormula)
  );

  // AA{cr}: GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành) = Z{cr}-U{cr}-AD{cr}
  setCell(
    ws,
    clientR,
    COL.REM_NET_AMT,
    makeMoneyCell(clientRow.remainingAfterWarranty, clientStyle, `Z${cr}-U${cr}-AD${cr}`)
  );
  setCell(
    ws,
    clientR,
    COL.REM_NET_PCT,
    makePercentCell(
      clientRow.settlementValue > 0
        ? clientRow.remainingAfterWarranty / clientRow.settlementValue
        : 0,
      clientStyle,
      `IF(Z${cr}>0,AA${cr}/Z${cr},0)`
    )
  );

  // AF{cr}: GHI CHÚ TRẠNG THÁI THU TIỀN CĐT
  setCell(ws, clientR, COL.NOTE, {
    t: 's',
    v: clientRow.note,
    s: {
      ...clientStyle,
      alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    },
  });
  rowHeights[clientR] = { hpt: 28 };

  // ============================================================================
  // SHEET METADATA: !ref, !merges, !cols, !rows
  // ============================================================================
  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: clientR, c: TOTAL_COLUMNS - 1 },
  });
  ws['!merges'] = merges;
  ws['!rows'] = rowHeights;
  ws['!cols'] = [
    { wch: 7 },  // A: SỐ TT (-1)
    { wch: 2 },  // B: spacer
    { wch: 4 },  // C: indent start for vendor name (-2)
    { wch: 11 }, // D: work scope start
    { wch: 10 }, // E
    { wch: 10 }, // F
    { wch: 10 }, // G
    { wch: 10 }, // H: C..H total ~55 chars
    { wch: 18 }, // I: GIÁ TRỊ THEO HĐ / BG / PO (-3)
    { wch: 16 }, // J: TẠM ỨNG (LẦN 1) (-4)
    { wch: 8 },  // K: % (-5)
    { wch: 16 }, // L: THANH TOÁN (LẦN 2) (-6)
    { wch: 8 },  // M: % (-7)
    { wch: 16 }, // N: THANH TOÁN (LẦN 3) (-8)
    { wch: 8 },  // O: % (-9)
    { wch: 16 }, // P: THANH TOÁN (LẦN 4) (-10)
    { wch: 8 },  // Q: % (-11)
    { wch: 16 }, // R: THANH TOÁN (LẦN 5) (-12)
    { wch: 8 },  // S: % (-13)
    { wch: 2 },  // T: spacer
    { wch: 18 }, // U: ĐÃ THANH TOÁN (-14)
    { wch: 8 },  // V: % (-15)
    { wch: 18 }, // W: GIÁ TRỊ HĐ CÒN LẠI (-16)
    { wch: 8 },  // X: % (-17)
    { wch: 2 },  // Y: spacer
    { wch: 18 }, // Z: GIÁ TRỊ QUYẾT TOÁN (-18)
    { wch: 18 }, // AA: GIÁ TRỊ CÒN LẠI trừ BH (-19)
    { wch: 8 },  // AB: % (-20)
    { wch: 2 },  // AC: spacer
    { wch: 16 }, // AD: GIÁ TRỊ BẢO HÀNH 5% (-21)
    { wch: 2 },  // AE: spacer
    { wch: 30 }, // AF: GHI CHÚ (-22)
  ];

  const sheetName = 'FORM KT-02';
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, ws, sheetName);

  return {
    workbook,
    worksheet: ws,
    sheetName,
    fileName: buildKt02ExportFileName(project.code),
    items,
    totals,
    clientRow,
    firstDataRow,
    lastDataRow,
    totalRowNumber,
    clientRowNumber: cr,
  };
}

export function exportKt02ExcelFile(
  project: Project,
  options?: BuildKt02WorkbookOptions
): Kt02WorkbookBuildResult {
  const result = buildKt02Workbook(project, options);
  XLSX.writeFile(result.workbook, result.fileName);
  return result;
}
