import * as XLSX from 'xlsx';
import { ScheduleTask } from '../types/nikkoh';

export interface ScheduleParseOptions {
  projectStartDate?: string;
  projectEndDate?: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function resolveProjectYear(options?: ScheduleParseOptions): number {
  const fromStart = options?.projectStartDate?.match(/^(\d{4})-/);
  if (fromStart) return Number(fromStart[1]);
  const fromEnd = options?.projectEndDate?.match(/^(\d{4})-/);
  if (fromEnd) return Number(fromEnd[1]);
  return new Date().getFullYear();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function formatYmd(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseExcelSerialNumber(serial: number): string | null {
  // Reject small numbers (e.g., durations like 5, 10, 30 days or percentages)
  if (!Number.isFinite(serial) || serial < 30000 || serial > 80000) {
    return null;
  }
  // Excel 1900 epoch: 1970-01-01 corresponds to Excel serial 25569 (accounts for Excel's 1900 leap year offset)
  const utcMs = (Math.floor(serial) - 25569) * 86400000;
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return formatYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

interface ParsedDateResult {
  date: string;
  hasExplicitYear: boolean;
}

export function parseStrictScheduleDate(
  val: unknown,
  projectYear: number
): ParsedDateResult | null {
  if (val === null || val === undefined || val === '') return null;

  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const formatted = formatYmd(val.getFullYear(), val.getMonth() + 1, val.getDate());
    return formatted ? { date: formatted, hasExplicitYear: true } : null;
  }

  if (typeof val === 'number') {
    const formatted = parseExcelSerialNumber(val);
    return formatted ? { date: formatted, hasExplicitYear: true } : null;
  }

  const s = String(val).trim();
  if (!s || s === '-' || s === '—' || /^n\/?a$/i.test(s)) return null;

  // Numeric Excel serial passed as string (5 digits)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const formatted = parseExcelSerialNumber(Number(s));
    return formatted ? { date: formatted, hasExplicitYear: true } : null;
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const formatted = formatYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return formatted ? { date: formatted, hasExplicitYear: true } : null;
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or DD/MM/YY
  const dmyMatch = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmyMatch) {
    const rawYear = Number(dmyMatch[3]);
    const year = dmyMatch[3].length === 2 ? (rawYear < 70 ? 2000 + rawYear : 1900 + rawYear) : rawYear;
    const formatted = formatYmd(year, Number(dmyMatch[2]), Number(dmyMatch[1]));
    return formatted ? { date: formatted, hasExplicitYear: true } : null;
  }

  // D-Sep, 3-Sep, 8-Oct, 2-Nov, 03-Sep-2026, 3-Sep-26, 3 Sep
  const dayMonthWordMatch = s.match(/^(\d{1,2})[\s/-]+([a-zA-Z]{3,9})(?:[\s,/-]+(\d{2,4}))?$/);
  if (dayMonthWordMatch) {
    const month = MONTH_MAP[dayMonthWordMatch[2].toLowerCase()];
    if (month) {
      const explicitYearStr = dayMonthWordMatch[3];
      const year = explicitYearStr
        ? explicitYearStr.length === 2
          ? 2000 + Number(explicitYearStr)
          : Number(explicitYearStr)
        : projectYear;
      const formatted = formatYmd(year, month, Number(dayMonthWordMatch[1]));
      return formatted ? { date: formatted, hasExplicitYear: Boolean(explicitYearStr) } : null;
    }
  }

  // Sep-3, Oct 8, Sep 3, 2026
  const monthWordDayMatch = s.match(/^([a-zA-Z]{3,9})[\s/-]+(\d{1,2})(?:[\s,/-]+(\d{2,4}))?$/);
  if (monthWordDayMatch) {
    const month = MONTH_MAP[monthWordDayMatch[1].toLowerCase()];
    if (month) {
      const explicitYearStr = monthWordDayMatch[3];
      const year = explicitYearStr
        ? explicitYearStr.length === 2
          ? 2000 + Number(explicitYearStr)
          : Number(explicitYearStr)
        : projectYear;
      const formatted = formatYmd(year, month, Number(monthWordDayMatch[2]));
      return formatted ? { date: formatted, hasExplicitYear: Boolean(explicitYearStr) } : null;
    }
  }

  // DD/MM or DD-MM without year
  const dmOnlyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})$/);
  if (dmOnlyMatch) {
    const formatted = formatYmd(projectYear, Number(dmOnlyMatch[2]), Number(dmOnlyMatch[1]));
    return formatted ? { date: formatted, hasExplicitYear: false } : null;
  }

  return null;
}

function isBlankDatePlaceholder(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') {
    const s = val.trim();
    return !s || s === '-' || s === '—';
  }
  return false;
}

function resolveStartAndEndDates(
  rawStart: unknown,
  rawEnd: unknown,
  projectYear: number
): { plannedStart: string; plannedEnd: string; hasBoth: boolean } | null {
  const startBlank = isBlankDatePlaceholder(rawStart);
  const endBlank = isBlankDatePlaceholder(rawEnd);

  const parsedStart = parseStrictScheduleDate(rawStart, projectYear);
  const parsedEnd = parseStrictScheduleDate(rawEnd, projectYear);

  // Reject rows where a non-blank date cell contains invalid/unparseable garbage (e.g. "TBD", "#REF!", duration numbers)
  if (!startBlank && !parsedStart) {
    return null;
  }
  if (!endBlank && !parsedEnd) {
    return null;
  }

  // Reject rows that have neither a valid Start nor a valid End date (NEVER assign fallback default dates)
  if (!parsedStart && !parsedEnd) {
    return null;
  }

  let plannedStart = parsedStart ? parsedStart.date : parsedEnd!.date;
  let plannedEnd = parsedEnd ? parsedEnd.date : parsedStart!.date;

  // Handle year rollover (e.g., Start 15-Dec -> End 10-Jan when year was inferred)
  if (
    parsedStart &&
    parsedEnd &&
    !parsedEnd.hasExplicitYear &&
    plannedEnd < plannedStart
  ) {
    const endParts = plannedEnd.split('-').map(Number);
    const rolledEnd = formatYmd(endParts[0] + 1, endParts[1], endParts[2]);
    if (rolledEnd && rolledEnd >= plannedStart) {
      plannedEnd = rolledEnd;
    }
  }

  if (plannedEnd < plannedStart) {
    plannedEnd = plannedStart;
  }

  return {
    plannedStart,
    plannedEnd,
    hasBoth: Boolean(parsedStart && parsedEnd),
  };
}

function clampProgress(val: unknown): number {
  const n = Number(String(val ?? 0).replace('%', '').trim());
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function isRomanNumeralCode(wbs: string): boolean {
  const cleaned = wbs.trim().replace(/[.)]+$/, '').toUpperCase();
  return /^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX)$/.test(
    cleaned
  );
}

function isSingleLetterSectionCode(wbs: string): boolean {
  const cleaned = wbs.trim().replace(/[.)]+$/, '');
  return /^[A-Z]$/i.test(cleaned);
}

function isGroupHeadingCode(wbs: string): boolean {
  return isRomanNumeralCode(wbs) || isSingleLetterSectionCode(wbs);
}

function isMajorSectionHeadingName(nameRaw: string): boolean {
  const name = nameRaw.trim();
  if (!name) return true;
  return (
    /^(PHẦN|PHAN)\s+/i.test(name) ||
    /^TIẾN\s*ĐỘ\s+(TRÌNH\s*MẪU|THI\s*CÔNG|CHUNG|TỔNG\s*THỂ|CUNG\s*ỨNG|MUA\s*SẮM|HOÀN\s*THIỆN)/i.test(
      name
    ) ||
    /^TIEN\s*DO\s+(TRINH\s*MAU|THI\s*CONG|CHUNG|TONG\s*THE)/i.test(name) ||
    /^(CHƯƠNG|CHUONG|MỤC|MUC)\s+/i.test(name) ||
    /^HẠNG\s*MỤC\s+(CHUNG|LỚN|CHÍNH)\b/i.test(name)
  );
}

function isHeaderWbsCell(wbsRaw: string): boolean {
  const upper = wbsRaw.trim().replace(/\s+/g, ' ').toUpperCase();
  return (
    upper === 'STT' ||
    upper === 'NO' ||
    upper === 'NO.' ||
    upper === 'WBS' ||
    upper === 'ITEM' ||
    upper === 'ITEM NO' ||
    upper === 'ITEM NO.' ||
    upper === 'MÃ' ||
    upper === 'MÃ CV' ||
    upper === 'CODE'
  );
}

function isExcludedNonTaskText(nameRaw: string, wbsRaw = ''): boolean {
  const name = nameRaw.trim();
  if (!name) return true;
  // Exclude punctuation/symbol-only cells (e.g. "---", "...", "/")
  if (!/[\p{L}\p{N}]/u.test(name)) return true;
  if (wbsRaw && isHeaderWbsCell(wbsRaw)) return true;

  const upper = name.replace(/\s+/g, ' ').toUpperCase();

  // Repeated column header rows
  const HEADER_EXACT_MATCHES = new Set([
    'STT',
    'NO',
    'NO.',
    'WBS',
    'DESCRIPTION',
    'WORK DESCRIPTION',
    'TASK',
    'TASK NAME',
    'NAME',
    'ITEM',
    'WORK ITEM',
    'HẠNG MỤC',
    'HANG MUC',
    'HẠNG MỤC CÔNG VIỆC',
    'HANG MUC CONG VIEC',
    'TÊN CÔNG VIỆC',
    'TEN CONG VIEC',
    'TÊN HẠNG MỤC',
    'TEN HANG MUC',
    'NỘI DUNG',
    'NOI DUNG',
    'NỘI DUNG CÔNG VIỆC',
    'NOI DUNG CONG VIEC',
    'NỘI DUNG HẠNG MỤC',
    'NOI DUNG HANG MUC',
    'CÔNG VIỆC',
    'CONG VIEC',
    'START',
    'START DATE',
    'END',
    'END DATE',
    'FINISH',
    'FINISH DATE',
    'BẮT ĐẦU',
    'BAT DAU',
    'NGÀY BẮT ĐẦU',
    'NGAY BAT DAU',
    'KẾT THÚC',
    'KET THUC',
    'NGÀY KẾT THÚC',
    'NGAY KET THUC',
    'THỜI GIAN',
    'THỜI GIAN THỰC HIỆN',
    'GHI CHÚ',
    'NOTE',
    'NOTES',
    'REMARK',
    'REMARKS',
  ]);
  if (HEADER_EXACT_MATCHES.has(upper)) {
    return true;
  }

  // General metadata / company / summary / holiday lines
  if (
    /\bNIKKOH\b/i.test(name) ||
    /^PROJECT\s*:/i.test(name) ||
    /^DỰ ÁN\s*:/i.test(name) ||
    /^PERSON\s+IN\s+CHARGE\s*:/i.test(name) ||
    /^NGƯỜI\s+PHỤ\s+TRÁCH\s*:/i.test(name) ||
    /MASTER\s+SCHEDULE/i.test(name) ||
    /^BẢNG\s+TIẾN\s+ĐỘ\b/i.test(name) ||
    /^ID\s*WORKS?\b/i.test(name) ||
    /\bHOLIDAY\b/i.test(name) ||
    /^NGÀY\s+NGHỈ\b/i.test(name) ||
    /^NGHỈ\s+LỄ\b/i.test(name) ||
    /^(TOTAL|SUBTOTAL|TỔNG CỘNG|TỔNG)\b[:\s]?$/i.test(name) ||
    /^(NOTE|GHI CHÚ)\s*:/i.test(name)
  ) {
    return true;
  }

  return false;
}

interface DetectedColumns {
  headerRowIdx: number;
  wbsIdx: number;
  nameIdx: number;
  startIdx: number;
  endIdx: number;
  plannedIdx: number;
  actualIdx: number;
  roleIdx: number;
}

function normalizeHeaderCell(cell: unknown): string {
  return String(cell ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function matchColumnsFromHeaderArray(
  headers: string[],
  headerRowIdx: number
): DetectedColumns | null {
  const findCol = (matcher: (h: string) => boolean): number =>
    headers.findIndex((h) => h.length > 0 && matcher(h));

  const nameIdx = findCol(
    (h) =>
      h.includes('description') ||
      h.includes('hạng mục') ||
      h.includes('hang muc') ||
      h.includes('tên công việc') ||
      h.includes('ten cong viec') ||
      h.includes('công việc') ||
      h.includes('cong viec') ||
      h.includes('nội dung') ||
      h.includes('noi dung') ||
      h === 'task' ||
      h === 'name' ||
      h.includes('task name')
  );

  const startIdx = findCol(
    (h) =>
      h === 'start' ||
      h.includes('start date') ||
      h.includes('bắt đầu') ||
      h.includes('bat dau') ||
      h.includes('từ ngày') ||
      h.includes('begin')
  );

  const endIdx = findCol(
    (h) =>
      h === 'end' ||
      h === 'finish' ||
      h.includes('end date') ||
      h.includes('finish date') ||
      h.includes('kết thúc') ||
      h.includes('ket thuc') ||
      h.includes('đến ngày')
  );

  if (nameIdx >= 0 && (startIdx >= 0 || endIdx >= 0)) {
    const wbsIdx = findCol(
      (h) =>
        h === 'no' ||
        h === 'no.' ||
        h.includes('wbs') ||
        h.includes('stt') ||
        h === 'mã' ||
        h.includes('item no')
    );
    const plannedIdx = findCol(
      (h) => h.includes('kế hoạch') || h.includes('ke hoach') || h.includes('planned')
    );
    const actualIdx = findCol(
      (h) =>
        h.includes('thực tế') ||
        h.includes('thuc te') ||
        h.includes('actual') ||
        h.includes('hoàn thành') ||
        h.includes('hoan thanh') ||
        h === '%'
    );
    const roleIdx = findCol(
      (h) =>
        h.includes('phụ trách') ||
        h.includes('phu trach') ||
        h.includes('assignee') ||
        h === 'pic' ||
        h === 'role'
    );

    return {
      headerRowIdx,
      wbsIdx,
      nameIdx,
      startIdx,
      endIdx,
      plannedIdx,
      actualIdx,
      roleIdx,
    };
  }

  return null;
}

function detectHeaderColumns(rows: unknown[][]): DetectedColumns | null {
  const limit = Math.min(rows.length, 60);

  // Pass 1: single-row header
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const headers = row.map(normalizeHeaderCell);
    const matched = matchColumnsFromHeaderArray(headers, r);
    if (matched) return matched;
  }

  // Pass 2: 2-row merged header (e.g. Row r has "STT | Nội dung công việc", Row r+1 has "Bắt đầu | Kết thúc")
  for (let r = 0; r < limit - 1; r++) {
    const rowA = rows[r];
    const rowB = rows[r + 1];
    if (!Array.isArray(rowA) || !Array.isArray(rowB)) continue;
    const maxLen = Math.max(rowA.length, rowB.length);
    const combined: string[] = [];
    for (let c = 0; c < maxLen; c++) {
      const a = normalizeHeaderCell(rowA[c]);
      const b = normalizeHeaderCell(rowB[c]);
      combined.push([a, b].filter(Boolean).join(' ').trim());
    }
    const matched = matchColumnsFromHeaderArray(combined, r + 1);
    if (matched) return matched;
  }

  return null;
}

export function parseScheduleMatrix(
  rows: unknown[][],
  options?: ScheduleParseOptions,
  idPrefix = 'xlsx-task'
): ScheduleTask[] {
  const cols = detectHeaderColumns(rows);
  if (!cols) return [];

  const projectYear = resolveProjectYear(options);
  const tasks: ScheduleTask[] = [];
  const nowStamp = Date.now();

  for (let i = cols.headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    const rawName = String(row[cols.nameIdx] ?? '').trim();
    const rawWbs = cols.wbsIdx >= 0 ? String(row[cols.wbsIdx] ?? '').trim() : '';

    // Exclude repeated column headers, empty names, holidays, and metadata
    if (isExcludedNonTaskText(rawName, rawWbs)) continue;

    const rawStart = cols.startIdx >= 0 ? row[cols.startIdx] : undefined;
    const rawEnd = cols.endIdx >= 0 ? row[cols.endIdx] : undefined;

    // Strict date parsing: rows with no valid dates are NEVER assigned default dates
    const resolvedDates = resolveStartAndEndDates(rawStart, rawEnd, projectYear);
    if (!resolvedDates) continue;

    // Exclude major group headings (A, B, C, I, II...) that lack both concrete dates or are pure section banners
    if (isGroupHeadingCode(rawWbs)) {
      if (!resolvedDates.hasBoth || isMajorSectionHeadingName(rawName)) {
        continue;
      }
    }

    const plannedProgress =
      cols.plannedIdx >= 0 ? clampProgress(row[cols.plannedIdx]) : 0;
    const actualProgress =
      cols.actualIdx >= 0 ? clampProgress(row[cols.actualIdx]) : 0;
    const assigneeRole =
      cols.roleIdx >= 0
        ? String(row[cols.roleIdx] ?? '').trim() || 'Giám sát công trình'
        : 'Giám sát công trình';

    tasks.push({
      id: `${idPrefix}-${tasks.length + 1}-${nowStamp}`,
      wbs: rawWbs || String(tasks.length + 1),
      name: rawName,
      plannedStart: resolvedDates.plannedStart,
      plannedEnd: resolvedDates.plannedEnd,
      plannedProgress,
      actualProgress,
      assigneeRole,
    });
  }

  return tasks;
}

export function parseMsProjectXml(
  xmlText: string,
  options?: ScheduleParseOptions
): ScheduleTask[] {
  const taskMatches = Array.from(xmlText.matchAll(/<Task>([\s\S]*?)<\/Task>/gi));
  const tasks: ScheduleTask[] = [];
  const projectYear = resolveProjectYear(options);

  const extractTag = (block: string, tag: string): string => {
    const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    return m ? m[1].trim() : '';
  };

  taskMatches.forEach((match, idx) => {
    const block = match[1];
    const name = extractTag(block, 'Name');
    if (extractTag(block, 'Summary') === '1' || isExcludedNonTaskText(name, extractTag(block, 'WBS'))) return;

    const wbs = extractTag(block, 'WBS') || String(tasks.length + 1);
    const startRaw = extractTag(block, 'Start');
    const finishRaw = extractTag(block, 'Finish');
    const resolvedDates = resolveStartAndEndDates(startRaw, finishRaw, projectYear);
    if (!resolvedDates) return;
    if (
      isGroupHeadingCode(wbs) &&
      (!resolvedDates.hasBoth || isMajorSectionHeadingName(name))
    ) {
      return;
    }

    const pctComplete = clampProgress(extractTag(block, 'PercentComplete') || '0');
    const plannedPct = clampProgress(
      extractTag(block, 'PlannedPercent') || String(Math.min(100, pctComplete + 10))
    );

    tasks.push({
      id: `xml-task-${idx + 1}-${Date.now()}`,
      wbs,
      name,
      plannedStart: resolvedDates.plannedStart,
      plannedEnd: resolvedDates.plannedEnd,
      plannedProgress: plannedPct,
      actualProgress: pctComplete,
      assigneeRole: extractTag(block, 'Notes') || 'Giám sát công trình',
    });
  });

  return tasks;
}

export function parseCsvSchedule(
  csvText: string,
  options?: ScheduleParseOptions
): ScheduleTask[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string) => {
    const sep = line.includes(';') && !line.includes(',') ? ';' : ',';
    return line.split(sep).map((cell) => cell.replace(/^"|"$/g, '').trim());
  };

  const matrix = lines.map(splitRow);
  return parseScheduleMatrix(matrix, options, 'csv-task');
}

export async function parseScheduleFile(
  file: File,
  options?: ScheduleParseOptions
): Promise<ScheduleTask[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xml')) {
    const text = await file.text();
    return parseMsProjectXml(text, options);
  }
  if (lower.endsWith('.csv')) {
    const text = await file.text();
    return parseCsvSchedule(text, options);
  }
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  if (workbook.SheetNames.length === 0) return [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });
    const parsed = parseScheduleMatrix(rows, options, 'xlsx-task');
    if (parsed.length > 0) {
      return parsed;
    }
  }

  return [];
}
