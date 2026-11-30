import * as XLSX from 'xlsx';
import { ScheduleTask } from '../types/nikkoh';

function normalizeDate(val: unknown, fallback: string): string {
  if (!val) return fallback;
  if (typeof val === 'number') {
    // Excel serial date
    const utcDays = Math.floor(val - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // dd/mm/yyyy
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return fallback;
}

function clampProgress(val: unknown): number {
  const n = Number(String(val ?? 0).replace('%', '').trim());
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function parseMsProjectXml(xmlText: string): ScheduleTask[] {
  const taskMatches = Array.from(xmlText.matchAll(/<Task>([\s\S]*?)<\/Task>/gi));
  const tasks: ScheduleTask[] = [];

  const extractTag = (block: string, tag: string): string => {
    const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    return m ? m[1].trim() : '';
  };

  taskMatches.forEach((match, idx) => {
    const block = match[1];
    const name = extractTag(block, 'Name');
    if (!name || extractTag(block, 'Summary') === '1') return;
    const wbs = extractTag(block, 'WBS') || String(tasks.length + 1);
    const startRaw = extractTag(block, 'Start') || '2026-11-01';
    const finishRaw = extractTag(block, 'Finish') || '2026-11-15';
    const pctComplete = clampProgress(extractTag(block, 'PercentComplete') || '0');
    const plannedPct = clampProgress(extractTag(block, 'PlannedPercent') || String(Math.min(100, pctComplete + 10)));

    tasks.push({
      id: `xml-task-${idx + 1}-${Date.now()}`,
      wbs,
      name,
      plannedStart: normalizeDate(startRaw, '2026-11-01'),
      plannedEnd: normalizeDate(finishRaw, '2026-11-15'),
      plannedProgress: plannedPct,
      actualProgress: pctComplete,
      assigneeRole: extractTag(block, 'Notes') || 'Giám sát công trình',
    });
  });

  return tasks;
}

export function parseCsvSchedule(csvText: string): ScheduleTask[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string) => {
    // Handle comma or semicolon separated CSV
    const sep = line.includes(';') && !line.includes(',') ? ';' : ',';
    return line.split(sep).map((cell) => cell.replace(/^"|"$/g, '').trim());
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const tasks: ScheduleTask[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    if (cols.length < 2) continue;

    const getByHints = (hints: string[], defaultIdx: number) => {
      const idx = headers.findIndex((h) => hints.some((hint) => h.includes(hint)));
      return idx >= 0 ? cols[idx] : cols[defaultIdx];
    };

    const name = getByHints(['tên', 'công việc', 'hạng mục', 'task', 'name'], 1);
    if (!name) continue;

    tasks.push({
      id: `csv-task-${i}-${Date.now()}`,
      wbs: getByHints(['wbs', 'mã', 'stt'], 0) || String(i),
      name,
      plannedStart: normalizeDate(getByHints(['bắt đầu', 'start'], 2), '2026-11-01'),
      plannedEnd: normalizeDate(getByHints(['kết thúc', 'finish', 'end'], 3), '2026-11-15'),
      plannedProgress: clampProgress(getByHints(['kế hoạch', 'planned'], 4)),
      actualProgress: clampProgress(getByHints(['thực tế', 'actual', 'hoàn thành'], 5)),
      assigneeRole: getByHints(['phụ trách', 'role', 'assignee'], 6) || 'Giám sát công trình',
    });
  }

  return tasks;
}

export async function parseScheduleFile(file: File): Promise<ScheduleTask[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xml')) {
    const text = await file.text();
    return parseMsProjectXml(text);
  }
  if (lower.endsWith('.csv')) {
    const text = await file.text();
    return parseCsvSchedule(text);
  }
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
    defval: '',
  });
  return rows
    .map((row, idx): ScheduleTask | null => {
      const keys = Object.keys(row);
      const findVal = (hints: string[], fallbackIdx: number) => {
        const key = keys.find((k) => hints.some((h) => k.toLowerCase().includes(h)));
        return key ? row[key] : row[keys[fallbackIdx]];
      };
      const name = String(findVal(['tên', 'công việc', 'hạng mục', 'task', 'name'], 1) ?? '').trim();
      if (!name) return null;
      return {
        id: `xlsx-task-${idx + 1}-${Date.now()}`,
        wbs: String(findVal(['wbs', 'mã', 'stt'], 0) ?? idx + 1),
        name,
        plannedStart: normalizeDate(findVal(['bắt đầu', 'start'], 2), '2026-11-01'),
        plannedEnd: normalizeDate(findVal(['kết thúc', 'finish', 'end'], 3), '2026-11-15'),
        plannedProgress: clampProgress(findVal(['kế hoạch', 'planned'], 4)),
        actualProgress: clampProgress(findVal(['thực tế', 'actual', 'hoàn thành'], 5)),
        assigneeRole: String(findVal(['phụ trách', 'role'], 6) ?? 'Giám sát công trình'),
      };
    })
    .filter((t): t is ScheduleTask => t !== null);
}
