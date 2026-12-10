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
  /** 5 đợt thực chi: [Lần 1, Lần 2, Lần 3, Lần 4, Lần 5] */
  installments: [number, number, number, number, number];
  paidTotal: number;
  remainingWithWarranty: number;
  settlementValue: number;
  remainingAfterWarranty: number;
  warrantyAmount: number;
  note: string;
}

export interface Kt02ExportClientRow {
  label: string;
  contractValue: number;
  installments: [number, number, number, number, number];
  paidTotal: number;
  remainingWithWarranty: number;
  settlementValue: number;
  remainingAfterWarranty: number;
  warrantyAmount: number;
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

const TOTAL_COLUMNS = 24; // A..X

function roundVnd(val: number | undefined | null): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val));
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
  const cleaned = amounts.map((a) => roundVnd(a)).filter((a) => a > 0);
  const slots: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (let i = 0; i < cleaned.length; i++) {
    if (i < 5) {
      slots[i] = cleaned[i];
    } else {
      // Nếu có hơn 5 đợt thanh toán, gộp phần còn lại vào Lần 5 để tổng 5 cột luôn khớp tuyệt đối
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
    .map((pr) => roundVnd(pr.actualPaymentAmount || pr.requestedAmount))
    .filter((amt) => amt > 0);
  const dnttSum = dnttAmounts.reduce((s, v) => s + v, 0);

  const entryInstallmentsSorted = [...(entry.installments ?? [])].sort((a, b) =>
    (a.date || '').localeCompare(b.date || '')
  );
  const entryAmounts = entryInstallmentsSorted
    .map((inst) => roundVnd(inst.amount))
    .filter((amt) => amt > 0);
  const entrySum = entryAmounts.reduce((s, v) => s + v, 0);

  // Ưu tiên lịch sử phiếu ĐNTT đã thanh toán; fallback sang installments trực tiếp nếu dự án nhập tay KT-02
  const chosenAmounts =
    dnttAmounts.length > 0 && dnttSum >= entrySum ? dnttAmounts : entryAmounts;

  const packed = packInstallmentsToFiveSlots(chosenAmounts);
  return { slots: packed.slots, paidCount: packed.nonZeroCount };
}

function buildKt02AutoNote(
  entry: Kt02Entry,
  paidTotal: number,
  paidCount: number,
  baseline: number,
  remainingAfterWarranty: number
): string {
  let statusPrefix = 'CHƯA TT';
  if ((baseline > 0 && paidTotal >= baseline) || (entry.isSettled && remainingAfterWarranty === 0 && paidTotal > 0)) {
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

  const baseNote = `${statusPrefix} - ${taxSuffix}`;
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
  const disbursed = roundVnd(rec.disbursedAmount);
  const requested = roundVnd(adv.requestedAmount);
  const contractValue = disbursed > 0 ? disbursed : requested;
  const slots: [number, number, number, number, number] = [disbursed, 0, 0, 0, 0];
  const settlementValue = adv.status === 'SETTLED' ? roundVnd(rec.totalActualSpent) : 0;
  const baseline = settlementValue > 0 ? settlementValue : contractValue;
  const remaining = Math.max(0, baseline - disbursed);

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
    remainingWithWarranty: remaining,
    settlementValue,
    remainingAfterWarranty: remaining,
    warrantyAmount: 0,
    note,
  };
}

function buildOtherExpenseLineItem(exp: ExpenseItem): Kt02ExportLineItem {
  const gross = roundVnd(calculateExpenseAfterTax(exp));
  const isPaid =
    isExpenseApproved(exp) ||
    exp.workflowStatus === 'COMPLETED' ||
    Boolean(exp.companyPrepaidDate);
  const paid = isPaid ? gross : 0;
  const remaining = Math.max(0, gross - paid);

  const taxLabel =
    (exp.tncnPercent ?? 0) > 0
      ? `BAO GỒM THUẾ TNCN ${exp.tncnPercent}%`
      : (exp.vatPercent ?? 0) > 0
      ? 'BAO GỒM VAT'
      : 'CHI PHÍ NỘI BỘ';
  const note = `${isPaid ? 'ĐÃ TT' : 'CHƯA TT'} - ${taxLabel}`;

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
    settlementValue: 0,
    remainingAfterWarranty: remaining,
    warrantyAmount: 0,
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

  // 1. Nhà thầu phụ, Tổ thợ, Vật tư, Khoản chi KT-02 (bỏ qua dòng đã xóa/điều chuyển lưu vết)
  for (const entry of syncedEntries) {
    if (!isKt02EntryActive(entry)) continue;

    const m = computeKt02RowMetrics(entry);
    const { slots, paidCount } = extractKt02PaidInstallments(entry, project);
    const paidTotal = slots[0] + slots[1] + slots[2] + slots[3] + slots[4];
    const contractValue = roundVnd(m.contractValueAfterTax);
    const settlementValue =
      entry.isSettled && entry.settledAmount > 0 ? roundVnd(entry.settledAmount) : 0;
    const baseline = settlementValue > 0 ? settlementValue : contractValue;
    const warrantyAmount = roundVnd(m.warrantyRetentionAmount);
    const remainingWithWarranty = Math.max(0, baseline - paidTotal);
    const remainingAfterWarranty = Math.max(0, remainingWithWarranty - warrantyAmount);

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
      remainingAfterWarranty,
      warrantyAmount,
      note: buildKt02AutoNote(
        entry,
        paidTotal,
        paidCount,
        baseline,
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

  const p1 = stage1?.received ? roundVnd(stage1.actualAmount) : 0;
  const p2 = stage2?.received ? roundVnd(stage2.actualAmount) : 0;
  const p3 = stage3?.received ? roundVnd(stage3.actualAmount) : 0;
  const p4 = schedule.warrantyRow?.recovered
    ? roundVnd(schedule.warrantyRow.recoveredAmount)
    : 0;
  const p5 = 0;

  const installments: [number, number, number, number, number] = [p1, p2, p3, p4, p5];
  const paidTotal = p1 + p2 + p3 + p4 + p5;
  const contractValue = roundVnd(schedule.originalContractValue);
  const settlementValue = roundVnd(schedule.effectiveContractValue);
  const baseline = settlementValue > 0 ? settlementValue : contractValue;

  const warrantyAmount =
    schedule.isBankGuarantee || schedule.warrantyRow?.recovered
      ? 0
      : roundVnd(schedule.warrantyRow?.expectedRetentionAmount);

  const remainingWithWarranty = Math.max(0, baseline - paidTotal);
  const remainingAfterWarranty = Math.max(0, remainingWithWarranty - warrantyAmount);

  const receivedStageCount = [p1, p2, p3, p4].filter((v) => v > 0).length;
  let note = 'CHƯA TT - BAO GỒM VAT';
  if (baseline > 0 && remainingWithWarranty <= 0) {
    note = 'ĐÃ TT - BAO GỒM VAT';
  } else if (paidTotal > 0) {
    note =
      remainingAfterWarranty <= 0 && warrantyAmount > 0
        ? 'ĐÃ TT (CÒN GIỮ BẢO HÀNH) - BAO GỒM VAT'
        : `ĐÃ TT LẦN ${receivedStageCount} - BAO GỒM VAT`;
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
    remainingAfterWarranty,
    warrantyAmount,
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
  style: CellStyle
): void {
  for (let r = startR; r <= endR; r++) {
    for (let c = startC; c <= endC; c++) {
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
  const base: XLSX.CellObject & { s: CellStyle } = {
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
    base.f = formula;
  }
  return base;
}

function makePercentCell(
  ratio: number,
  style: CellStyle,
  formula?: string
): XLSX.CellObject & { s: CellStyle } {
  const safeRatio = Number.isFinite(ratio) ? Math.max(0, ratio) : 0;
  const base: XLSX.CellObject & { s: CellStyle } = {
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
    base.f = formula;
  }
  return base;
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
  setCell(ws, 0, 0, {
    t: 's',
    v: 'NIKKOH CONSTRUCTION AND TRADING JSC',
    s: {
      font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '0F172A' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 19 } });
  setCell(ws, 0, 20, {
    t: 's',
    v: 'MST: 0107745076',
    s: {
      font: { name: 'Arial', sz: 9, italic: true, color: { rgb: '475569' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 0, c: 20 }, e: { r: 0, c: 23 } });
  rowHeights[0] = { hpt: 22 };

  setCell(ws, 1, 0, {
    t: 's',
    v: `CÔNG NỢ CÁC NHÀ THẦU - DỰ ÁN ${(project.name || '').toUpperCase()}`,
    s: {
      font: { name: 'Arial', sz: 13, bold: true, color: { rgb: '0F172A' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 19 } });

  setCell(ws, 1, 20, {
    t: 's',
    v: 'FORM KT - 02',
    s: {
      font: { name: 'Arial', sz: 12, bold: true, color: { rgb: 'B91C1C' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 1, c: 20 }, e: { r: 1, c: 23 } });
  rowHeights[1] = { hpt: 26 };

  setCell(ws, 2, 0, {
    t: 's',
    v: '* Các giá trị trong bảng đã bao gồm thuế VAT',
    s: {
      font: { name: 'Arial', sz: 10, italic: true, color: { rgb: '334155' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 2, c: 0 }, e: { r: 2, c: 19 } });

  setCell(ws, 2, 20, {
    t: 's',
    v: `Mã dự án: ${project.code || ''}`,
    s: {
      font: { name: 'Arial', sz: 9, italic: true, color: { rgb: '475569' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    },
  });
  merges.push({ s: { r: 2, c: 20 }, e: { r: 2, c: 23 } });
  rowHeights[2] = { hpt: 20 };

  // ============================================================================
  // ROWS 4–5: HEADER CHUẨN CÁC CỘT (24 CỘT A..X)
  // ============================================================================
  const headerStyle: CellStyle = {
    font: { name: 'Arial', sz: 9, bold: true, color: { rgb: '0F172A' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: HEADER_GRID_BORDER,
  };

  const subHeaderStyle: CellStyle = {
    font: { name: 'Arial', sz: 8.5, bold: true, color: { rgb: '334155' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: HEADER_GRID_BORDER,
  };

  // Pre-fill borders/fills for entire header rectangle (rows 3..4, cols 0..23)
  styleRange(ws, 3, 0, 3, TOTAL_COLUMNS - 1, headerStyle);
  styleRange(ws, 4, 0, 4, TOTAL_COLUMNS - 1, subHeaderStyle);

  // Single/vertical-merged headers (Row 4..5)
  const verticalHeaders: Array<{ cStart: number; cEnd: number; label: string }> = [
    { cStart: 0, cEnd: 0, label: 'SỐ TT' },
    { cStart: 1, cEnd: 3, label: 'NHÀ THẦU / Nội dung công việc' },
    { cStart: 4, cEnd: 4, label: 'GIÁ TRỊ THEO HĐ / BG / PO' },
    { cStart: 19, cEnd: 19, label: 'GIÁ TRỊ QUYẾT TOÁN' },
    { cStart: 22, cEnd: 22, label: 'GIÁ TRỊ BẢO HÀNH 5%' },
    { cStart: 23, cEnd: 23, label: 'GHI CHÚ' },
  ];

  for (const h of verticalHeaders) {
    setCell(ws, 3, h.cStart, { t: 's', v: h.label, s: headerStyle });
    merges.push({ s: { r: 3, c: h.cStart }, e: { r: 4, c: h.cEnd } });
    styleRange(ws, 3, h.cStart, 4, h.cEnd, headerStyle);
  }

  // Paired Amount + % headers (Row 4 group title, Row 5 subheaders)
  const pairedHeaders: Array<{ cAmt: number; label: string }> = [
    { cAmt: 5, label: 'TẠM ỨNG (LẦN 1)' },
    { cAmt: 7, label: 'THANH TOÁN (LẦN 2)' },
    { cAmt: 9, label: 'THANH TOÁN (LẦN 3)' },
    { cAmt: 11, label: 'THANH TOÁN (LẦN 4)' },
    { cAmt: 13, label: 'THANH TOÁN (LẦN 5)' },
    { cAmt: 15, label: 'ĐÃ THANH TOÁN' },
    { cAmt: 17, label: 'GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành)' },
    { cAmt: 20, label: 'GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành)' },
  ];

  for (const p of pairedHeaders) {
    setCell(ws, 3, p.cAmt, { t: 's', v: p.label, s: headerStyle });
    merges.push({ s: { r: 3, c: p.cAmt }, e: { r: 3, c: p.cAmt + 1 } });
    setCell(ws, 4, p.cAmt, { t: 's', v: 'Số tiền (VNĐ)', s: subHeaderStyle });
    setCell(ws, 4, p.cAmt + 1, { t: 's', v: '%', s: subHeaderStyle });
  }

  rowHeights[3] = { hpt: 32 };
  rowHeights[4] = { hpt: 20 };

  // ============================================================================
  // DATA ROWS (2 DÒNG / NHÀ THẦU: DÒNG TRÊN TÊN IN ĐẬM, DÒNG DƯỚI NỘI DUNG NGHIÊNG)
  // ============================================================================
  const firstDataRow = 6; // Excel 1-indexed row 6 (0-indexed row 5)
  let currentR = 5; // 0-indexed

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

  const noteCellStyle: CellStyle = {
    font: { name: 'Arial', sz: 9, color: { rgb: '1E293B' } },
    border: THIN_GRID_BORDER,
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
  };

  const pairedAmtCols: Array<{ colIdx: number; colLetter: string }> = [
    { colIdx: 5, colLetter: 'F' },
    { colIdx: 7, colLetter: 'H' },
    { colIdx: 9, colLetter: 'J' },
    { colIdx: 11, colLetter: 'L' },
    { colIdx: 13, colLetter: 'N' },
  ];

  items.forEach((item, idx) => {
    const rTop = currentR;
    const rSub = currentR + 1;
    const excelRow = rTop + 1; // 1-indexed Excel row number
    const rowFill = idx % 2 === 1 ? { patternType: 'solid' as const, fgColor: { rgb: 'F8FAFC' } } : undefined;
    const cellStyleWithFill: CellStyle = rowFill ? { ...dataCellBase, fill: rowFill } : dataCellBase;

    const baseline = item.settlementValue > 0 ? item.settlementValue : item.contractValue;
    const baselineFormula = `IF(T${excelRow}>0,T${excelRow},E${excelRow})`;

    // Pre-apply border & optional zebra fill across all cells in the 2-row block
    styleRange(ws, rTop, 0, rSub, TOTAL_COLUMNS - 1, cellStyleWithFill);

    // Col A: SỐ TT (merged vertically across 2 rows)
    setCell(ws, rTop, 0, {
      t: 'n',
      v: idx + 1,
      s: rowFill ? { ...sttStyle, fill: rowFill } : sttStyle,
    });
    merges.push({ s: { r: rTop, c: 0 }, e: { r: rSub, c: 0 } });

    // Col B:D Top row: Tên Nhà thầu / Cá nhân / Khoản chi (IN ĐẬM)
    setCell(ws, rTop, 1, {
      t: 's',
      v: item.vendorName,
      s: rowFill ? { ...vendorTitleStyle, fill: rowFill } : vendorTitleStyle,
    });
    merges.push({ s: { r: rTop, c: 1 }, e: { r: rTop, c: 3 } });
    styleRange(
      ws,
      rTop,
      1,
      rTop,
      3,
      rowFill ? { ...vendorTitleStyle, fill: rowFill } : vendorTitleStyle
    );

    // Col B:D Bottom row: Nội dung công việc / Hạng mục thi công (CHỮ NGHIÊNG)
    setCell(ws, rSub, 1, {
      t: 's',
      v: item.workScope,
      s: rowFill ? { ...workScopeStyle, fill: rowFill } : workScopeStyle,
    });
    merges.push({ s: { r: rSub, c: 1 }, e: { r: rSub, c: 3 } });
    styleRange(
      ws,
      rSub,
      1,
      rSub,
      3,
      rowFill ? { ...workScopeStyle, fill: rowFill } : workScopeStyle
    );

    // Col E: GIÁ TRỊ THEO HĐ / BG / PO
    setCell(ws, rTop, 4, makeMoneyCell(item.contractValue, cellStyleWithFill));
    merges.push({ s: { r: rTop, c: 4 }, e: { r: rSub, c: 4 } });

    // Cols F..O: Tạm ứng Lần 1 .. Thanh toán Lần 5 + %
    pairedAmtCols.forEach(({ colIdx, colLetter }, slotIdx) => {
      const amt = item.installments[slotIdx];
      const ratio = baseline > 0 ? amt / baseline : 0;
      setCell(ws, rTop, colIdx, makeMoneyCell(amt, cellStyleWithFill));
      setCell(
        ws,
        rTop,
        colIdx + 1,
        makePercentCell(
          ratio,
          cellStyleWithFill,
          `IF(${baselineFormula}>0,${colLetter}${excelRow}/${baselineFormula},0)`
        )
      );
      merges.push({ s: { r: rTop, c: colIdx }, e: { r: rSub, c: colIdx } });
      merges.push({ s: { r: rTop, c: colIdx + 1 }, e: { r: rSub, c: colIdx + 1 } });
    });

    // Col P & Q: ĐÃ THANH TOÁN + %
    const paidFormula = `F${excelRow}+H${excelRow}+J${excelRow}+L${excelRow}+N${excelRow}`;
    setCell(
      ws,
      rTop,
      15,
      makeMoneyCell(
        item.paidTotal,
        {
          ...cellStyleWithFill,
          font: { name: 'Arial', sz: 9.5, bold: true, color: { rgb: '065F46' } },
        },
        paidFormula
      )
    );
    setCell(
      ws,
      rTop,
      16,
      makePercentCell(
        baseline > 0 ? item.paidTotal / baseline : 0,
        cellStyleWithFill,
        `IF(${baselineFormula}>0,P${excelRow}/${baselineFormula},0)`
      )
    );
    merges.push({ s: { r: rTop, c: 15 }, e: { r: rSub, c: 15 } });
    merges.push({ s: { r: rTop, c: 16 }, e: { r: rSub, c: 16 } });

    // Col R & S: GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành) + %
    const remWithWarFormula = `MAX(0,${baselineFormula}-P${excelRow})`;
    setCell(
      ws,
      rTop,
      17,
      makeMoneyCell(item.remainingWithWarranty, cellStyleWithFill, remWithWarFormula)
    );
    setCell(
      ws,
      rTop,
      18,
      makePercentCell(
        baseline > 0 ? item.remainingWithWarranty / baseline : 0,
        cellStyleWithFill,
        `IF(${baselineFormula}>0,R${excelRow}/${baselineFormula},0)`
      )
    );
    merges.push({ s: { r: rTop, c: 17 }, e: { r: rSub, c: 17 } });
    merges.push({ s: { r: rTop, c: 18 }, e: { r: rSub, c: 18 } });

    // Col T: GIÁ TRỊ QUYẾT TOÁN
    setCell(ws, rTop, 19, makeMoneyCell(item.settlementValue, cellStyleWithFill));
    merges.push({ s: { r: rTop, c: 19 }, e: { r: rSub, c: 19 } });

    // Col U & V: GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành) + %
    const remAfterWarFormula = `MAX(0,R${excelRow}-W${excelRow})`;
    setCell(
      ws,
      rTop,
      20,
      makeMoneyCell(
        item.remainingAfterWarranty,
        {
          ...cellStyleWithFill,
          font: { name: 'Arial', sz: 9.5, bold: true, color: { rgb: '991B1B' } },
        },
        remAfterWarFormula
      )
    );
    setCell(
      ws,
      rTop,
      21,
      makePercentCell(
        baseline > 0 ? item.remainingAfterWarranty / baseline : 0,
        cellStyleWithFill,
        `IF(${baselineFormula}>0,U${excelRow}/${baselineFormula},0)`
      )
    );
    merges.push({ s: { r: rTop, c: 20 }, e: { r: rSub, c: 20 } });
    merges.push({ s: { r: rTop, c: 21 }, e: { r: rSub, c: 21 } });

    // Col W: GIÁ TRỊ BẢO HÀNH 5%
    setCell(ws, rTop, 22, makeMoneyCell(item.warrantyAmount, cellStyleWithFill));
    merges.push({ s: { r: rTop, c: 22 }, e: { r: rSub, c: 22 } });

    // Col X: GHI CHÚ
    setCell(ws, rTop, 23, {
      t: 's',
      v: item.note,
      s: rowFill ? { ...noteCellStyle, fill: rowFill } : noteCellStyle,
    });
    merges.push({ s: { r: rTop, c: 23 }, e: { r: rSub, c: 23 } });

    rowHeights[rTop] = { hpt: 21 };
    rowHeights[rSub] = { hpt: 19 };

    // Accumulate exact numeric totals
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
  // DÒNG TỔNG KẾT 1: TỔNG CỘNG / TOTAL (DÙNG CÔNG THỨC EXCEL SUM)
  // ============================================================================
  const totalR = currentR;
  const totalRowNumber = totalR + 1; // 1-indexed

  const totalStyle: CellStyle = {
    font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '0F172A' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'DBEAFE' } },
    border: TOTAL_GRID_BORDER,
    alignment: { vertical: 'center' },
  };

  styleRange(ws, totalR, 0, totalR, TOTAL_COLUMNS - 1, totalStyle);
  setCell(ws, totalR, 0, {
    t: 's',
    v: 'TỔNG CỘNG / TOTAL',
    s: {
      ...totalStyle,
      alignment: { horizontal: 'center', vertical: 'center' },
    },
  });
  merges.push({ s: { r: totalR, c: 0 }, e: { r: totalR, c: 3 } });

  const sumFormula = (colLetter: string): string | undefined =>
    items.length > 0 ? `SUM(${colLetter}${firstDataRow}:${colLetter}${lastDataRow})` : undefined;

  const totalBaseline =
    totals.settlementValue > 0 ? totals.settlementValue : totals.contractValue;
  const totalRatioDenom = `E${totalRowNumber}`;

  setCell(ws, totalR, 4, makeMoneyCell(totals.contractValue, totalStyle, sumFormula('E')));

  pairedAmtCols.forEach(({ colIdx, colLetter }, slotIdx) => {
    const val = totals.installments[slotIdx];
    const ratio = totals.contractValue > 0 ? val / totals.contractValue : 0;
    setCell(ws, totalR, colIdx, makeMoneyCell(val, totalStyle, sumFormula(colLetter)));
    setCell(
      ws,
      totalR,
      colIdx + 1,
      makePercentCell(
        ratio,
        totalStyle,
        `IF(${totalRatioDenom}>0,${colLetter}${totalRowNumber}/${totalRatioDenom},0)`
      )
    );
  });

  setCell(ws, totalR, 15, makeMoneyCell(totals.paidTotal, totalStyle, sumFormula('P')));
  setCell(
    ws,
    totalR,
    16,
    makePercentCell(
      totalBaseline > 0 ? totals.paidTotal / totalBaseline : 0,
      totalStyle,
      `IF(${totalRatioDenom}>0,P${totalRowNumber}/${totalRatioDenom},0)`
    )
  );

  setCell(
    ws,
    totalR,
    17,
    makeMoneyCell(totals.remainingWithWarranty, totalStyle, sumFormula('R'))
  );
  setCell(
    ws,
    totalR,
    18,
    makePercentCell(
      totalBaseline > 0 ? totals.remainingWithWarranty / totalBaseline : 0,
      totalStyle,
      `IF(${totalRatioDenom}>0,R${totalRowNumber}/${totalRatioDenom},0)`
    )
  );

  setCell(ws, totalR, 19, makeMoneyCell(totals.settlementValue, totalStyle, sumFormula('T')));

  setCell(
    ws,
    totalR,
    20,
    makeMoneyCell(totals.remainingAfterWarranty, totalStyle, sumFormula('U'))
  );
  setCell(
    ws,
    totalR,
    21,
    makePercentCell(
      totalBaseline > 0 ? totals.remainingAfterWarranty / totalBaseline : 0,
      totalStyle,
      `IF(${totalRatioDenom}>0,U${totalRowNumber}/${totalRatioDenom},0)`
    )
  );

  setCell(ws, totalR, 22, makeMoneyCell(totals.warrantyAmount, totalStyle, sumFormula('W')));

  setCell(ws, totalR, 23, {
    t: 's',
    v: `${items.length} hạng mục`,
    s: {
      ...totalStyle,
      alignment: { horizontal: 'center', vertical: 'center' },
    },
  });
  rowHeights[totalR] = { hpt: 26 };

  // ============================================================================
  // DÒNG TỔNG KẾT 2: HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN
  // ============================================================================
  const clientR = totalR + 1;
  const clientRowNumber = clientR + 1; // 1-indexed

  const clientStyle: CellStyle = {
    font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '78350F' } },
    fill: { patternType: 'solid', fgColor: { rgb: 'FEF3C7' } },
    border: TOTAL_GRID_BORDER,
    alignment: { vertical: 'center' },
  };

  styleRange(ws, clientR, 0, clientR, TOTAL_COLUMNS - 1, clientStyle);
  setCell(ws, clientR, 0, {
    t: 's',
    v: clientRow.label,
    s: {
      ...clientStyle,
      alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    },
  });
  merges.push({ s: { r: clientR, c: 0 }, e: { r: clientR, c: 3 } });

  const clientBaseline =
    clientRow.settlementValue > 0 ? clientRow.settlementValue : clientRow.contractValue;
  const clientBaselineFormula = `IF(T${clientRowNumber}>0,T${clientRowNumber},E${clientRowNumber})`;

  setCell(ws, clientR, 4, makeMoneyCell(clientRow.contractValue, clientStyle));

  pairedAmtCols.forEach(({ colIdx, colLetter }, slotIdx) => {
    const val = clientRow.installments[slotIdx];
    const ratio = clientBaseline > 0 ? val / clientBaseline : 0;
    setCell(ws, clientR, colIdx, makeMoneyCell(val, clientStyle));
    setCell(
      ws,
      clientR,
      colIdx + 1,
      makePercentCell(
        ratio,
        clientStyle,
        `IF(${clientBaselineFormula}>0,${colLetter}${clientRowNumber}/${clientBaselineFormula},0)`
      )
    );
  });

  setCell(
    ws,
    clientR,
    15,
    makeMoneyCell(
      clientRow.paidTotal,
      clientStyle,
      `F${clientRowNumber}+H${clientRowNumber}+J${clientRowNumber}+L${clientRowNumber}+N${clientRowNumber}`
    )
  );
  setCell(
    ws,
    clientR,
    16,
    makePercentCell(
      clientBaseline > 0 ? clientRow.paidTotal / clientBaseline : 0,
      clientStyle,
      `IF(${clientBaselineFormula}>0,P${clientRowNumber}/${clientBaselineFormula},0)`
    )
  );

  setCell(
    ws,
    clientR,
    17,
    makeMoneyCell(
      clientRow.remainingWithWarranty,
      clientStyle,
      `MAX(0,${clientBaselineFormula}-P${clientRowNumber})`
    )
  );
  setCell(
    ws,
    clientR,
    18,
    makePercentCell(
      clientBaseline > 0 ? clientRow.remainingWithWarranty / clientBaseline : 0,
      clientStyle,
      `IF(${clientBaselineFormula}>0,R${clientRowNumber}/${clientBaselineFormula},0)`
    )
  );

  setCell(ws, clientR, 19, makeMoneyCell(clientRow.settlementValue, clientStyle));

  setCell(
    ws,
    clientR,
    20,
    makeMoneyCell(
      clientRow.remainingAfterWarranty,
      clientStyle,
      `MAX(0,R${clientRowNumber}-W${clientRowNumber})`
    )
  );
  setCell(
    ws,
    clientR,
    21,
    makePercentCell(
      clientBaseline > 0 ? clientRow.remainingAfterWarranty / clientBaseline : 0,
      clientStyle,
      `IF(${clientBaselineFormula}>0,U${clientRowNumber}/${clientBaselineFormula},0)`
    )
  );

  setCell(ws, clientR, 22, makeMoneyCell(clientRow.warrantyAmount, clientStyle));

  setCell(ws, clientR, 23, {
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
    { wch: 7 },  // A: SỐ TT
    { wch: 16 }, // B: NHÀ THẦU (col 1/3)
    { wch: 16 }, // C: NHÀ THẦU (col 2/3)
    { wch: 16 }, // D: NHÀ THẦU (col 3/3) -> tổng ~48 ký tự
    { wch: 18 }, // E: GIÁ TRỊ THEO HĐ / BG / PO
    { wch: 16 }, // F: TẠM ỨNG (LẦN 1)
    { wch: 8 },  // G: %
    { wch: 16 }, // H: THANH TOÁN (LẦN 2)
    { wch: 8 },  // I: %
    { wch: 16 }, // J: THANH TOÁN (LẦN 3)
    { wch: 8 },  // K: %
    { wch: 16 }, // L: THANH TOÁN (LẦN 4)
    { wch: 8 },  // M: %
    { wch: 16 }, // N: THANH TOÁN (LẦN 5)
    { wch: 8 },  // O: %
    { wch: 18 }, // P: ĐÃ THANH TOÁN
    { wch: 8 },  // Q: %
    { wch: 18 }, // R: GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành)
    { wch: 8 },  // S: %
    { wch: 18 }, // T: GIÁ TRỊ QUYẾT TOÁN
    { wch: 18 }, // U: GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành)
    { wch: 8 },  // V: %
    { wch: 16 }, // W: GIÁ TRỊ BẢO HÀNH 5%
    { wch: 30 }, // X: GHI CHÚ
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
    clientRowNumber,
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
