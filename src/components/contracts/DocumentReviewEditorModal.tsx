import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  GitCompare,
  History,
  Lock,
  Printer,
  RotateCcw,
  Save,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  ContractAppendixItem,
  DocumentTextReplacement,
  DocumentTrackChangeEntry,
  OfficeTemplateFormat,
  Project,
  ProjectDocumentTemplate,
  StageFormCheckIssue,
  UserAccount,
} from '../../types/nikkoh';
import { extractDocxTextWithJsZip } from '../../utils/aiDocumentParser';
import { computeWordDiff } from '../../utils/contractTrackChanges';
import { exportStandardDocumentToPdfPrint } from '../../utils/contractWorkflow';
import { formatDateVN } from '../../utils/formatters';
import {
  collectAllFormReplacements,
  detectOfficeFormat,
  downloadRealRtfDocumentFile,
  exportCleanSpreadsheetFile,
  exportFormatPreservingOfficeFile,
  extractTrackChangeAuditEntries,
  inferReplacementsFromTextDiff,
  resolveOriginalOfficeBuffer,
} from '../../utils/formatPreservingExport';
import { WordA4Sheet } from './WordA4PageSheet';
import {
  applyInlineIssueFix,
  assignUniqueIssuesToLines,
  buildContextualReplacementPair,
  confirmInlineIssueValid,
  countPendingInlineIssues,
  extractQuickSuggestionValue,
  findFlexibleSnippetRange,
  segmentDocumentWithHighlights,
} from '../../utils/inlineFormHighlights';
import {
  cleanVietnameseDiacritics,
  hasXmlGarbage,
  normalizeVietnameseNFC,
  stripXmlGarbageFromText,
} from '../../utils/vietnameseNfc';

export type ReviewViewMode = 'EDIT' | 'TRACK_CHANGES' | 'CLEAN';

export interface DocumentReviewSavePayload {
  content: string;
  baselineContent: string;
  inlineIssues: StageFormCheckIssue[];
  textReplacements: DocumentTextReplacement[];
  trackChangesHistory: DocumentTrackChangeEntry[];
  allResolved: boolean;
  savedStandardAt?: string;
}

export interface DocumentReviewEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentId: string;
  documentTitle: string;
  documentSubtitle?: string;
  project: Project;
  currentUser: UserAccount;
  initialContent: string;
  baselineContent: string;
  initialIssues: StageFormCheckIssue[];
  initialTrackChangesHistory?: DocumentTrackChangeEntry[];
  sourceFileName?: string;
  sourceFileUrl?: string;
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: OfficeTemplateFormat;
  templateId?: string;
  linkedTemplate?: ProjectDocumentTemplate | null;
  initialTextReplacements?: DocumentTextReplacement[];
  savedStandardAt?: string;
  aiSummary?: string;
  appendices?: ContractAppendixItem[];
  onSyncToAiTraining?: (payload: DocumentReviewSavePayload) => Promise<void> | void;
  onSaveRevision: (
    payload: DocumentReviewSavePayload
  ) => Promise<{ ok: boolean; error?: string } | void>;
}

type DocBlock =
  | {
      kind: 'table';
      startLine: number;
      endLine: number;
      rows: Array<{ lineIdx: number; cells: string[] }>;
    }
  | {
      kind: 'motto' | 'title' | 'section' | 'paragraph' | 'spacer';
      lineIdx: number;
      text: string;
    };

interface PaginatedDocPage {
  pageNumber: number;
  subtitle?: string;
  isHardBreak: boolean;
  blocks: DocBlock[];
}

function getDocBlockPlainText(blk: DocBlock): string {
  if (blk.kind === 'table') {
    return blk.rows.map((r) => r.cells.join(' ')).join(' ');
  }
  return blk.text;
}

function detectStandaloneSectionSubtitle(text: string): string | null {
  const clean = text.trim();
  if (!clean) return null;
  if (/^BẢNG\s+THAM\s+CHIẾU\b/i.test(clean)) return 'Bảng Tham Chiếu';
  if (/^PHỤ\s+LỤC(\s+HỢP\s+ĐỒNG|\s+SỐ|\s+\d|\s*[:.-]|$)/i.test(clean)) {
    return 'Phụ lục Hợp đồng';
  }
  if (/^BIÊN\s+BẢN\s+NGHIỆM\s+THU\b/i.test(clean)) return 'Biên bản Nghiệm thu';
  if (/^BIÊN\s+BẢN\s+THANH\s+LÝ\b/i.test(clean)) return 'Biên bản Thanh lý';
  if (/^BẢN\s+SAO\s+(CCCD|CĂN\s+CƯỚC)/i.test(clean)) return 'Bản sao CCCD';
  return null;
}

function isSignatureBlockText(text: string): boolean {
  const upper = text.toUpperCase();
  const hasPartyA =
    upper.includes('ĐẠI DIỆN BÊN A') || upper.includes('ĐẠI DIỆN CHỦ ĐẦU TƯ');
  const hasPartyB =
    upper.includes('ĐẠI DIỆN BÊN B') ||
    upper.includes('ĐẠI DIỆN NHÀ THẦU') ||
    /\bBÊN B\b/.test(upper);
  const hasSignHint =
    upper.includes('KÝ, GHI RÕ HỌ TÊN') ||
    upper.includes('KÝ TÊN, ĐÓNG DẤU') ||
    upper.includes('TRANG KÝ KẾT');
  return (hasPartyA && hasPartyB) || (hasSignHint && (hasPartyA || hasPartyB));
}

function estimateBlockLineWeight(blk: DocBlock): number {
  if (blk.kind === 'spacer') return 0.6;
  if (blk.kind === 'table') return Math.max(3, blk.rows.length * 1.85 + 1.5);
  if (blk.kind === 'title' || blk.kind === 'motto') return 2.1;
  if (blk.kind === 'section') return 2.2;
  return Math.max(1.2, Math.ceil(blk.text.length / 84) * 1.15);
}

function paginateDocBlocks(blocks: DocBlock[]): PaginatedDocPage[] {
  if (blocks.length === 0) {
    return [{ pageNumber: 1, isHardBreak: false, blocks: [] }];
  }

  const MAX_LINES_PER_A4 = 44;
  const pages: PaginatedDocPage[] = [];
  let currentBlocks: DocBlock[] = [];
  let currentWeight = 0;
  let currentSubtitle: string | undefined;
  let currentIsHardBreak = false;
  let pendingBreakAfterSignature = false;

  const flushPage = (nextIsHardBreak: boolean, nextSubtitle?: string) => {
    if (currentBlocks.length > 0) {
      pages.push({
        pageNumber: pages.length + 1,
        subtitle: currentSubtitle,
        isHardBreak: currentIsHardBreak,
        blocks: currentBlocks,
      });
    }
    currentBlocks = [];
    currentWeight = 0;
    currentIsHardBreak = nextIsHardBreak;
    currentSubtitle = nextSubtitle;
  };

  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    const plain = getDocBlockPlainText(blk);
    const trimmed = plain.trim();
    const standaloneSubtitle =
      blk.kind !== 'table' ? detectStandaloneSectionSubtitle(trimmed) : null;

    if (pendingBreakAfterSignature && blk.kind !== 'spacer') {
      const looksLikeSignerFooter =
        blk.kind !== 'table' &&
        trimmed.length <= 80 &&
        !standaloneSubtitle &&
        !/^(CỘNG HÒA XÃ HỘI|ĐIỀU\s+\d|PHỤ LỤC|BẢNG THAM CHIẾU|BIÊN BẢN)/i.test(
          trimmed
        ) &&
        (/(\(Ký|đóng dấu|Giám đốc|Tổng Giám đốc|Chức vụ|Họ tên|Ông |Bà )/i.test(
          trimmed
        ) ||
          /^[A-ZÀ-Ỹ\s.]{3,42}$/.test(trimmed));
      if (!looksLikeSignerFooter) {
        flushPage(true, standaloneSubtitle || undefined);
        pendingBreakAfterSignature = false;
      }
    }

    if (standaloneSubtitle && currentBlocks.length > 0 && currentWeight >= 5) {
      flushPage(true, standaloneSubtitle);
    } else if (standaloneSubtitle && !currentSubtitle && currentWeight < 5) {
      currentSubtitle = standaloneSubtitle;
    }

    const weight = estimateBlockLineWeight(blk);
    const nextBlk = blocks[i + 1];
    const orphanHeadingPenalty =
      (blk.kind === 'section' || blk.kind === 'title') && nextBlk ? 3.5 : 0;

    if (
      currentBlocks.length > 0 &&
      currentWeight + weight + orphanHeadingPenalty > MAX_LINES_PER_A4 &&
      !pendingBreakAfterSignature
    ) {
      flushPage(false, undefined);
    }

    currentBlocks.push(blk);
    currentWeight += weight;

    if (isSignatureBlockText(plain)) {
      pendingBreakAfterSignature = true;
    }
  }

  if (currentBlocks.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      subtitle: currentSubtitle,
      isHardBreak: currentIsHardBreak,
      blocks: currentBlocks,
    });
  }

  return pages.length > 0
    ? pages
    : [{ pageNumber: 1, isHardBreak: false, blocks: [] }];
}

function parseDocumentBlocks(rawContent: string): DocBlock[] {
  const lines = (rawContent || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: DocBlock[] = [];
  let pendingTable: Array<{ lineIdx: number; cells: string[] }> = [];
  let tableStart = -1;

  const flushTable = (endIdx: number) => {
    if (pendingTable.length === 0) return;
    const rows = pendingTable.filter(
      (r) => !r.cells.every((c) => /^[-:\s]+$/.test(c))
    );
    if (rows.length > 0) {
      blocks.push({
        kind: 'table',
        startLine: tableStart,
        endLine: endIdx,
        rows,
      });
    }
    pendingTable = [];
    tableStart = -1;
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.includes('|') && trimmed.split('|').length >= 3) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (tableStart === -1) tableStart = idx;
      pendingTable.push({ lineIdx: idx, cells });
      return;
    }
    flushTable(idx - 1);

    if (!trimmed) {
      blocks.push({ kind: 'spacer', lineIdx: idx, text: '' });
    } else if (
      /^(CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM|SOCIALIST REPUBLIC OF VIETNAM|Độc lập\s*-\s*Tự do\s*-\s*Hạnh phúc|Independence\s*-\s*Freedom\s*-\s*Happiness)/i.test(
        trimmed
      )
    ) {
      blocks.push({ kind: 'motto', lineIdx: idx, text: line });
    } else if (
      trimmed === trimmed.toUpperCase() &&
      trimmed.length >= 6 &&
      trimmed.length <= 95 &&
      !/^(SỐ|MST|ĐỊA CHỈ|NGÂN HÀNG|ĐƠN VỊ|ĐIỆN THOẠI)/i.test(trimmed)
    ) {
      blocks.push({ kind: 'title', lineIdx: idx, text: line });
    } else if (/^(Điều\s+\d+|ĐIỀU\s+\d+|CHƯƠNG\s+[IVX0-9]+|[IVX]+\.\s+)/i.test(trimmed)) {
      blocks.push({ kind: 'section', lineIdx: idx, text: line });
    } else {
      blocks.push({ kind: 'paragraph', lineIdx: idx, text: line });
    }
  });
  flushTable(lines.length - 1);
  return blocks;
}

export const DocumentReviewEditorModal: React.FC<DocumentReviewEditorModalProps> = ({
  isOpen,
  onClose,
  documentId,
  documentTitle,
  documentSubtitle,
  project,
  currentUser,
  initialContent,
  baselineContent,
  initialIssues,
  initialTrackChangesHistory,
  sourceFileName,
  sourceFileUrl,
  originalFileBase64,
  originalFileMimeType,
  originalFileFormat,
  templateId,
  linkedTemplate,
  initialTextReplacements,
  savedStandardAt,
  aiSummary,
  appendices,
  onSyncToAiTraining,
  onSaveRevision,
}) => {
  const normalizeIssueList = (list: StageFormCheckIssue[]): StageFormCheckIssue[] =>
    (list ?? []).map((iss) => ({
      ...iss,
      location: cleanVietnameseDiacritics(stripXmlGarbageFromText(iss.location)),
      excerpt: cleanVietnameseDiacritics(stripXmlGarbageFromText(iss.excerpt)),
      originalSnippet: iss.originalSnippet
        ? cleanVietnameseDiacritics(stripXmlGarbageFromText(iss.originalSnippet))
        : iss.originalSnippet,
      exactErrorPhrase: iss.exactErrorPhrase
        ? cleanVietnameseDiacritics(stripXmlGarbageFromText(iss.exactErrorPhrase))
        : iss.exactErrorPhrase,
      suggestedReplacement: iss.suggestedReplacement
        ? cleanVietnameseDiacritics(iss.suggestedReplacement)
        : iss.suggestedReplacement,
      suggestion: cleanVietnameseDiacritics(stripXmlGarbageFromText(iss.suggestion)),
      fixedValue: iss.fixedValue ? cleanVietnameseDiacritics(iss.fixedValue) : iss.fixedValue,
    }));

  const normalizedInitialContent = useMemo(
    () => stripXmlGarbageFromText(initialContent),
    [initialContent]
  );
  const normalizedBaselineContent = useMemo(
    () => stripXmlGarbageFromText(baselineContent || initialContent),
    [baselineContent, initialContent]
  );
  const normalizedInitialIssues = useMemo(
    () => normalizeIssueList(initialIssues),
    [initialIssues]
  );

  const [content, setContent] = useState(normalizedInitialContent);
  const [baseline, setBaseline] = useState(normalizedBaselineContent);
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState(normalizedInitialContent);
  const [issues, setIssues] = useState<StageFormCheckIssue[]>(normalizedInitialIssues);
  const [trackHistory, setTrackHistory] = useState<DocumentTrackChangeEntry[]>(
    initialTrackChangesHistory ?? []
  );
  const [textReplacements, setTextReplacements] = useState<DocumentTextReplacement[]>(
    initialTextReplacements ?? []
  );
  const [viewMode, setViewMode] = useState<ReviewViewMode>('EDIT');
  const [rawContinuousEdit, setRawContinuousEdit] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'ISSUES' | 'HISTORY'>('ISSUES');
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [pulsingIssueId, setPulsingIssueId] = useState<string | null>(null);
  const [pulsingIssueIndex, setPulsingIssueIndex] = useState<number | null>(null);
  const [editingInlineIssueKey, setEditingInlineIssueKey] = useState<string | null>(null);
  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null);
  const [editingCell, setEditingCell] = useState<{ lineIdx: number; colIdx: number } | null>(null);
  const [draftEditValue, setDraftEditValue] = useState('');
  const [cardFixInputs, setCardFixInputs] = useState<Record<string, string>>({});
  const [openCardFixId, setOpenCardFixId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [localSavedAt, setLocalSavedAt] = useState<string | undefined>(savedStandardAt);

  const docPaneRef = useRef<HTMLDivElement | null>(null);
  const issueElementRefs = useRef<Record<string, HTMLElement | null>>({});
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setContent(normalizedInitialContent);
    setBaseline(normalizedBaselineContent);
    setLastSavedSnapshot(normalizedInitialContent);
    setIssues(normalizedInitialIssues);
    setTrackHistory(initialTrackChangesHistory ?? []);
    setTextReplacements(initialTextReplacements ?? []);
    setLocalSavedAt(savedStandardAt);
    setViewMode('EDIT');
    setRawContinuousEdit(false);
    setSidebarTab('ISSUES');
    setEditingLineIdx(null);
    setEditingCell(null);
    setEditingInlineIssueKey(null);
    setActiveIssueId(null);
    setPulsingIssueId(null);
    setPulsingIssueIndex(null);
    setOpenCardFixId(null);
    setStatusNotice(null);
  }, [
    isOpen,
    documentId,
    normalizedInitialContent,
    normalizedBaselineContent,
    normalizedInitialIssues,
    initialTrackChangesHistory,
    initialTextReplacements,
    savedStandardAt,
  ]);

  // Tự động phục hồi văn bản sạch bằng DOMParser từ file .docx gốc nếu dữ liệu cũ lưu trong Supabase còn dính rác XML (`xmlns:`, `w:body>`)
  useEffect(() => {
    if (!isOpen) return;
    if (!hasXmlGarbage(initialContent) && !hasXmlGarbage(baselineContent)) return;
    const fmt =
      originalFileFormat ||
      detectOfficeFormat(sourceFileName || linkedTemplate?.fileName, originalFileMimeType);
    if (fmt !== 'docx') return;

    let cancelled = false;
    void (async () => {
      try {
        const buf = await resolveOriginalOfficeBuffer({
          form: {
            id: documentId,
            templateId,
            originalFileBase64,
            sourceFileUrl,
          },
          template: linkedTemplate,
        });
        if (!buf || cancelled) return;
        const cleanBaseline = await extractDocxTextWithJsZip(buf);
        if (!cleanBaseline || cancelled) return;

        let recoveredContent = cleanBaseline;
        for (const rep of initialTextReplacements ?? []) {
          const oldStr = normalizeVietnameseNFC(rep.oldText || '').trim();
          const newStr = normalizeVietnameseNFC(rep.newText ?? '');
          if (oldStr && newStr && oldStr !== newStr && recoveredContent.includes(oldStr)) {
            recoveredContent = recoveredContent.split(oldStr).join(newStr);
          }
        }
        setBaseline(cleanBaseline);
        setContent(recoveredContent);
        setLastSavedSnapshot(recoveredContent);
      } catch {
        // Đã có lớp stripXmlGarbageFromText làm sạch ngay lập tức
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    documentId,
    initialContent,
    baselineContent,
    originalFileFormat,
    sourceFileName,
    originalFileMimeType,
    templateId,
    originalFileBase64,
    sourceFileUrl,
    linkedTemplate,
    initialTextReplacements,
  ]);

  const pendingCount = useMemo(() => countPendingInlineIssues(issues), [issues]);
  const isDirty = useMemo(
    () =>
      content !== lastSavedSnapshot ||
      JSON.stringify(issues) !== JSON.stringify(normalizedInitialIssues),
    [content, lastSavedSnapshot, issues, normalizedInitialIssues]
  );

  const wordDiff = useMemo(() => computeWordDiff(baseline, content), [baseline, content]);

  const livePendingEntries = useMemo(() => {
    if (content === lastSavedSnapshot) return [];
    return extractTrackChangeAuditEntries({
      baselineText: lastSavedSnapshot,
      currentText: content,
      actorId: currentUser.id,
      actorName: `${currentUser.name} (Chưa lưu)`,
    });
  }, [lastSavedSnapshot, content, currentUser.id, currentUser.name]);

  const blocks = useMemo(() => parseDocumentBlocks(content), [content]);

  // Gán đích danh 1 vị trí chính xác, riêng biệt (lineIdx + cụm khớp) cho từng thẻ lỗi theo đúng chỉ số index [0..N-1]
  const issueLineAssignments = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const byIndex = assignUniqueIssuesToLines(lines, issues);
    const byLine = new Map<
      number,
      Array<{ issue: StageFormCheckIssue; issueIdx: number; matchedPhrase?: string }>
    >();
    const byIssueId = new Map<string, number>();
    const matchedIndexSet = new Set<number>();

    issues.forEach((iss, idx) => {
      if (iss.id) byIssueId.set(iss.id, idx);
      const found = byIndex[idx];
      if (found && found.lineIdx >= 0) {
        matchedIndexSet.add(idx);
        const list = byLine.get(found.lineIdx) ?? [];
        list.push({ issue: iss, issueIdx: idx, matchedPhrase: found.matchedPhrase });
        byLine.set(found.lineIdx, list);
      }
    });

    return { byIndex, byLine, byIssueId, matchedIndexSet };
  }, [content, issues]);

  if (!isOpen) return null;

  const commitLineEdit = (lineIdx: number, nextValue: string) => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const prevLine = lines[lineIdx] ?? '';
    if (nextValue !== prevLine) {
      lines[lineIdx] = nextValue;
      const nextContent = lines.join('\n');
      setContent(nextContent);
      // Nếu dòng vừa sửa chứa excerpt của lỗi đang pending và đã bị thay đổi, tự động đánh dấu fixed
      const nowIso = new Date().toISOString();
      setIssues((prev) =>
        prev.map((iss) => {
          if ((iss.status ?? 'pending') !== 'pending') return iss;
          const ex = (iss.excerpt || '').trim();
          if (ex && prevLine.includes(ex) && !nextValue.includes(ex)) {
            return {
              ...iss,
              status: 'fixed' as const,
              fixedValue: nextValue.trim().slice(0, 140),
              resolvedAt: nowIso,
              resolvedByName: currentUser.name,
            };
          }
          return iss;
        })
      );
    }
    setEditingLineIdx(null);
  };

  const commitCellEdit = (lineIdx: number, colIdx: number, nextCellVal: string) => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const rawLine = lines[lineIdx] ?? '';
    const hasLeadingPipe = rawLine.trim().startsWith('|');
    const hasTrailingPipe = rawLine.trim().endsWith('|');
    const cells = rawLine
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    const prevCell = cells[colIdx] ?? '';
    const cleanNext = nextCellVal.replace(/\|/g, '/').trim();
    if (cleanNext !== prevCell) {
      cells[colIdx] = cleanNext;
      lines[lineIdx] = `${hasLeadingPipe ? '| ' : ''}${cells.join(' | ')}${
        hasTrailingPipe ? ' |' : ''
      }`;
      const nextContent = lines.join('\n');
      setContent(nextContent);
      const nowIso = new Date().toISOString();
      setIssues((prev) =>
        prev.map((iss) => {
          if ((iss.status ?? 'pending') !== 'pending') return iss;
          const ex = (iss.excerpt || '').trim();
          if (ex && prevCell.includes(ex) && !cleanNext.includes(ex)) {
            return {
              ...iss,
              status: 'fixed' as const,
              fixedValue: cleanNext,
              resolvedAt: nowIso,
              resolvedByName: currentUser.name,
            };
          }
          return iss;
        })
      );
    }
    setEditingCell(null);
  };

  /** Sửa trực tiếp đúng cụm từ đang highlight (inline contentEditable) mà không phải gõ lại cả câu */
  const commitInlinePhraseEdit = (
    iss: StageFormCheckIssue,
    oldPhraseText: string,
    nextPhraseText: string,
    lineIdx?: number,
    colIdx?: number
  ) => {
    setEditingInlineIssueKey(null);
    const cleanNext = nextPhraseText.replace(/\r?\n/g, ' ').trim();
    if (!cleanNext || cleanNext === oldPhraseText.trim()) return;

    const nowIso = new Date().toISOString();
    let nextContent = content;

    if (typeof lineIdx === 'number') {
      const lines = content.replace(/\r\n/g, '\n').split('\n');
      const rawLine = lines[lineIdx] ?? '';
      if (typeof colIdx === 'number') {
        const hasLeadingPipe = rawLine.trim().startsWith('|');
        const hasTrailingPipe = rawLine.trim().endsWith('|');
        const cells = rawLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        const cellVal = cells[colIdx] ?? '';
        const range = findFlexibleSnippetRange(cellVal, oldPhraseText);
        if (range) {
          cells[colIdx] = (
            cellVal.slice(0, range.start) +
            cleanNext.replace(/\|/g, '/') +
            cellVal.slice(range.end)
          ).trim();
          lines[lineIdx] = `${hasLeadingPipe ? '| ' : ''}${cells.join(' | ')}${
            hasTrailingPipe ? ' |' : ''
          }`;
          nextContent = lines.join('\n');
        }
      } else {
        const range = findFlexibleSnippetRange(rawLine, oldPhraseText);
        if (range) {
          lines[lineIdx] =
            rawLine.slice(0, range.start) + cleanNext + rawLine.slice(range.end);
          nextContent = lines.join('\n');
        }
      }
    } else {
      const range = findFlexibleSnippetRange(content, oldPhraseText);
      if (range) {
        nextContent =
          content.slice(0, range.start) + cleanNext + content.slice(range.end);
      }
    }

    if (nextContent !== content) {
      setContent(nextContent);
      const contextPair = buildContextualReplacementPair(content, oldPhraseText, cleanNext);
      if (contextPair && contextPair.oldText !== contextPair.newText) {
        setTextReplacements((prev) => [
          ...prev,
          { oldText: contextPair.oldText, newText: contextPair.newText, source: 'user' },
        ]);
      }
      if (iss.id) {
        setIssues((prev) =>
          prev.map((it) =>
            it.id === iss.id
              ? {
                  ...it,
                  status: 'fixed' as const,
                  fixedValue: cleanNext,
                  resolvedAt: nowIso,
                  resolvedByName: currentUser.name,
                }
              : it
          )
        );
      }
      setStatusNotice({
        type: 'success',
        message: `✓ Đã sửa trực tiếp tại chỗ: "${oldPhraseText.slice(0, 40)}" → "${cleanNext.slice(0, 40)}" (đã ghi Track-Changes).`,
      });
    }
  };

  const handleScrollToIssue = (
    issueIdOrKey?: string,
    explicitIdx?: number,
    focusLeftEditor = true
  ) => {
    const resolvedIdx =
      typeof explicitIdx === 'number' && explicitIdx >= 0
        ? explicitIdx
        : issueIdOrKey
        ? issues.findIndex((i) => i.id === issueIdOrKey)
        : -1;
    const resolvedId =
      issueIdOrKey || (resolvedIdx >= 0 ? issues[resolvedIdx]?.id : undefined) || (resolvedIdx >= 0 ? String(resolvedIdx) : '');
    if (!resolvedId && resolvedIdx < 0) return;

    setActiveIssueId(resolvedId);
    if (viewMode !== 'EDIT') setViewMode('EDIT');
    if (rawContinuousEdit) setRawContinuousEdit(false);
    setEditingLineIdx(null);
    setEditingCell(null);
    setEditingInlineIssueKey(null);

    if (pulseTimerRef.current) {
      window.clearTimeout(pulseTimerRef.current);
    }
    setPulsingIssueId(resolvedId);
    setPulsingIssueIndex(resolvedIdx >= 0 ? resolvedIdx : null);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsingIssueId((curr) => (curr === resolvedId ? null : curr));
      setPulsingIssueIndex((curr) => (curr === resolvedIdx ? null : curr));
    }, 2400);

    window.setTimeout(() => {
      const container = docPaneRef.current;
      // Gọi chính xác ID riêng biệt `review-card-anchor-${resolvedIdx}` tương ứng đúng thẻ cảnh báo thứ `idx` ở cột bên phải
      const byExactIndexEl =
        resolvedIdx >= 0
          ? ((document.getElementById(`review-card-anchor-${resolvedIdx}`) ||
              document.getElementById(`issue-anchor-${resolvedIdx}`)) as HTMLElement | null)
          : null;
      const refEl = resolvedId ? issueElementRefs.current[resolvedId] : null;
      const byDataIdEl = resolvedId
        ? (container?.querySelector(`[data-issue-id="${CSS.escape(resolvedId)}"]`) as HTMLElement | null)
        : null;

      const targetEl = byExactIndexEl || (refEl instanceof HTMLElement ? refEl : null) || byDataIdEl;
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        const assigned = resolvedIdx >= 0 ? issueLineAssignments.byIndex[resolvedIdx] : undefined;
        if (container && assigned && assigned.lineIdx >= 0) {
          const lineEl = container.querySelector(`[data-line-idx="${assigned.lineIdx}"]`);
          if (lineEl instanceof HTMLElement) {
            lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      }

      // Sau khi cuộn êm tới đúng vị trí, đặt con trỏ sửa trực tiếp ngay tại đoạn văn / cụm từ đó (trừ khi người dùng đang gõ trong ô Đề xuất bên phải)
      if (focusLeftEditor) {
        window.setTimeout(() => {
          const assigned = resolvedIdx >= 0 ? issueLineAssignments.byIndex[resolvedIdx] : undefined;
          if (assigned && assigned.lineIdx >= 0) {
            const lineEl = container?.querySelector(`[data-line-idx="${assigned.lineIdx}"]`) as HTMLElement | null;
            if (lineEl && lineEl.tagName !== 'TR') {
              const lines = content.replace(/\r\n/g, '\n').split('\n');
              setEditingLineIdx(assigned.lineIdx);
              setDraftEditValue(lines[assigned.lineIdx] ?? '');
            }
          }
        }, 280);
      }
    }, 60);
  };

  const advanceToNextPendingIssue = (
    nextIssues: StageFormCheckIssue[],
    currentIdx: number
  ) => {
    if (nextIssues.length === 0) return;
    let nextPendingIdx = -1;
    for (let offset = 1; offset <= nextIssues.length; offset++) {
      const candidateIdx = (Math.max(0, currentIdx) + offset) % nextIssues.length;
      if ((nextIssues[candidateIdx]?.status ?? 'pending') === 'pending') {
        nextPendingIdx = candidateIdx;
        break;
      }
    }
    if (nextPendingIdx >= 0) {
      const nextIss = nextIssues[nextPendingIdx];
      window.setTimeout(() => {
        const cardEl = document.getElementById(`issue-card-${nextPendingIdx}`);
        if (cardEl) {
          cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        handleScrollToIssue(nextIss.id || String(nextPendingIdx), nextPendingIdx);
      }, 120);
    }
  };

  const handleApplySuggestion = (issue: StageFormCheckIssue, explicitIdx?: number) => {
    const issueIdx =
      typeof explicitIdx === 'number' && explicitIdx >= 0
        ? explicitIdx
        : issues.findIndex((i) => (issue.id ? i.id === issue.id : i === issue));
    const issueKey = issue.id || String(issueIdx);
    const quick = cleanVietnameseDiacritics(
      issue.suggestedReplacement?.trim() || extractQuickSuggestionValue(issue.suggestion) || ''
    ).trim();
    const hasDraft = Object.prototype.hasOwnProperty.call(cardFixInputs, issueKey);
    const chosenVal = cleanVietnameseDiacritics(
      hasDraft ? cardFixInputs[issueKey] : quick
    ).trim();

    if (!chosenVal) {
      // Nếu lỗi cũ chưa có sẵn câu đề xuất sửa, cuộn tới đúng vị trí và đặt con trỏ vào ô nhập gợi ý trên thẻ
      handleScrollToIssue(issueKey, issueIdx, false);
      setOpenCardFixId(issueKey);
      const inputEl = document.getElementById(
        `issue-replacement-input-${issueIdx}`
      ) as HTMLTextAreaElement | null;
      if (inputEl) {
        inputEl.focus();
      }
      setStatusNotice({
        type: 'info',
        message: 'Vui lòng nhập hoặc điều chỉnh nội dung sửa trong ô "Đề xuất câu văn sửa chuẩn" rồi bấm [Sửa theo gợi ý].',
      });
      return;
    }

    const assignedLineIdx =
      issueIdx >= 0 ? issueLineAssignments.byIndex[issueIdx]?.lineIdx : undefined;
    const effectiveIssueId = issue.id || issueKey;
    const issuesWithIds = issue.id
      ? issues
      : issues.map((it, i) => (i === issueIdx ? { ...it, id: effectiveIssueId } : it));

    const res = applyInlineIssueFix({
      content,
      issues: issuesWithIds,
      issueId: effectiveIssueId,
      newValue: chosenVal,
      actorName: currentUser.name,
      assignedLineIdx,
    });
    const oldPhraseForContext =
      res.replacedOldText ||
      issue.originalSnippet ||
      issue.excerpt ||
      issue.exactErrorPhrase ||
      '';
    const contextPair = oldPhraseForContext
      ? buildContextualReplacementPair(content, oldPhraseForContext, chosenVal)
      : null;

    setContent(cleanVietnameseDiacritics(res.content));
    setIssues(res.issues);
    if (contextPair && contextPair.oldText !== contextPair.newText) {
      setTextReplacements((prev) => [
        ...prev,
        {
          oldText: contextPair.oldText,
          newText: cleanVietnameseDiacritics(contextPair.newText),
          source: 'user',
        },
      ]);
    }
    setOpenCardFixId(null);
    setStatusNotice({
      type: 'success',
      message: res.allResolved
        ? '✓ Đã thay chuẩn câu văn đề xuất & xử lý xong toàn bộ điểm cảnh báo! Hãy bấm [Lưu bản chỉnh sửa] để xuất file.'
        : `✓ Đã thay chuẩn câu văn đề xuất vào văn bản bên trái. Còn ${res.remainingCount} điểm cần rà soát.`,
    });
    if (!res.allResolved) {
      advanceToNextPendingIssue(res.issues, issueIdx);
    }
  };

  const handleConfirmValid = (issueId?: string, explicitIdx?: number) => {
    const issueIdx =
      typeof explicitIdx === 'number' && explicitIdx >= 0
        ? explicitIdx
        : issueId
        ? issues.findIndex((i) => i.id === issueId)
        : -1;
    const effectiveIssueId = issueId || (issueIdx >= 0 ? issues[issueIdx]?.id || String(issueIdx) : '');
    if (!effectiveIssueId) return;

    const issuesWithIds =
      issueIdx >= 0 && !issues[issueIdx]?.id
        ? issues.map((it, i) => (i === issueIdx ? { ...it, id: effectiveIssueId } : it))
        : issues;

    const res = confirmInlineIssueValid({
      issues: issuesWithIds,
      issueId: effectiveIssueId,
      actorName: currentUser.name,
    });
    setIssues(res.issues);
    setOpenCardFixId(null);
    setStatusNotice({
      type: 'info',
      message: res.allResolved
        ? '✓ Đã xác nhận hợp lệ toàn bộ! Hãy bấm [Lưu bản chỉnh sửa] để mở khóa xuất file.'
        : `✓ Đã giữ nguyên bản gốc (hợp lệ). Còn ${res.remainingCount} điểm cần rà soát.`,
    });
    if (!res.allResolved) {
      advanceToNextPendingIssue(res.issues, issueIdx);
    }
  };

  const buildSavePayload = (): DocumentReviewSavePayload => {
    const cleanCurrentContent = cleanVietnameseDiacritics(content);
    const cleanBaselineContent = cleanVietnameseDiacritics(baseline);
    const newEntries =
      cleanCurrentContent !== lastSavedSnapshot
        ? extractTrackChangeAuditEntries({
            baselineText: lastSavedSnapshot,
            currentText: cleanCurrentContent,
            actorId: currentUser.id,
            actorName: currentUser.name,
          })
        : [];
    const mergedHistory = [...newEntries, ...trackHistory];
    const diffReps =
      cleanBaselineContent && cleanCurrentContent !== cleanBaselineContent
        ? inferReplacementsFromTextDiff(cleanBaselineContent, cleanCurrentContent, 'user')
        : [];
    const mergedReps = collectAllFormReplacements({
      textReplacements: [...textReplacements, ...diffReps],
      inlineIssues: issues,
      baselineContent: cleanBaselineContent,
      content: cleanCurrentContent,
    });
    const allResolved = countPendingInlineIssues(issues) === 0;
    const nextSavedAt = allResolved
      ? localSavedAt || new Date().toISOString()
      : localSavedAt;
    return {
      content: cleanCurrentContent,
      baselineContent: cleanBaselineContent,
      inlineIssues: issues,
      textReplacements: mergedReps,
      trackChangesHistory: mergedHistory,
      allResolved,
      savedStandardAt: nextSavedAt,
    };
  };

  const handleSave = async (): Promise<DocumentReviewSavePayload | null> => {
    setSaving(true);
    setStatusNotice(null);
    try {
      const payload = buildSavePayload();
      const res = await onSaveRevision(payload);
      if (res && !res.ok) {
        setStatusNotice({
          type: 'error',
          message: res.error || 'Không thể lưu bản chỉnh sửa lúc này.',
        });
        return null;
      }
      setLastSavedSnapshot(payload.content);
      setTrackHistory(payload.trackChangesHistory);
      setTextReplacements(payload.textReplacements);
      if (payload.savedStandardAt) setLocalSavedAt(payload.savedStandardAt);
      setStatusNotice({
        type: 'success',
        message: payload.allResolved
          ? payload.textReplacements.length === 0
            ? '💾 Đã lưu bản chuẩn (nguyên bản 100% file gốc) lên Supabase. Đã mở khóa Xuất File Chuẩn Format!'
            : `💾 Đã lưu bản chỉnh sửa (${payload.textReplacements.length} vị trí sửa đã xác nhận) & Lịch sử Track-Changes lên Supabase.`
          : `💾 Đã lưu bản nháp & ${payload.trackChangesHistory.length} mục Track-Changes. Vui lòng xử lý hết ${countPendingInlineIssues(
              payload.inlineIssues
            )} điểm cảnh báo còn lại để mở khóa xuất file.`,
      });
      return payload;
    } finally {
      setSaving(false);
    }
  };

  const ensureSavedBeforeExport = async (): Promise<{
    ready: boolean;
    payload?: DocumentReviewSavePayload;
  }> => {
    if (pendingCount > 0) {
      setStatusNotice({
        type: 'error',
        message: `Còn ${pendingCount} điểm AI cảnh báo chưa xử lý. Vui lòng sửa hoặc bấm "✓ Giữ nguyên (Hợp lệ)" trước khi xuất file.`,
      });
      return { ready: false };
    }
    if (isDirty) {
      const savedPayload = await handleSave();
      return savedPayload ? { ready: true, payload: savedPayload } : { ready: false };
    }
    return { ready: true, payload: buildSavePayload() };
  };

  const effectiveFormat: OfficeTemplateFormat | null =
    originalFileFormat || linkedTemplate?.originalFileFormat || null;

  const handleExportOffice = async (targetFormat: 'docx' | 'xlsx' | 'rtf' | 'pdf') => {
    const check = await ensureSavedBeforeExport();
    if (!check.ready) return;
    const rawPayload = check.payload ?? buildSavePayload();
    const latestPayload: DocumentReviewSavePayload = {
      ...rawPayload,
      content: cleanVietnameseDiacritics(rawPayload.content),
      baselineContent: cleanVietnameseDiacritics(rawPayload.baselineContent),
      textReplacements: rawPayload.textReplacements.map((r) => ({
        ...r,
        newText: cleanVietnameseDiacritics(r.newText),
      })),
    };
    setExportingFormat(targetFormat);
    try {
      if (targetFormat === 'pdf') {
        exportStandardDocumentToPdfPrint({
          title: cleanVietnameseDiacritics(documentTitle),
          subtitle: documentSubtitle ? cleanVietnameseDiacritics(documentSubtitle) : undefined,
          content: latestPayload.content,
          project,
          verifiedAt: new Date().toISOString(),
          appendices,
        });
        setStatusNotice({
          type: 'success',
          message:
            appendices && appendices.length > 0
              ? `Đã mở hộp thoại in / xuất PDF chuẩn A4 (gồm Hợp đồng chính + ${appendices.length} Phụ lục ngắt trang riêng & khóa chữ ký 2 bên).`
              : 'Đã mở hộp thoại in / xuất PDF chuẩn A4 (bản sạch 0 highlight, tiếng Việt liền dấu NFC).',
        });
        return;
      }

      if (targetFormat === 'rtf') {
        downloadRealRtfDocumentFile({
          title: cleanVietnameseDiacritics(documentTitle),
          content: latestPayload.content,
          projectCode: project.code,
          appendices,
        });
        setStatusNotice({
          type: 'success',
          message:
            appendices && appendices.length > 0
              ? `Đã xuất file Word (.rtf) bản chuẩn kèm ${appendices.length} Phụ lục ngắt trang riêng.`
              : 'Đã xuất file Word (.rtf) bản chuẩn thành công (tiếng Việt liền dấu NFC).',
        });
        return;
      }

      if (targetFormat === 'xlsx') {
        if (effectiveFormat === 'xlsx') {
          const res = await exportFormatPreservingOfficeFile({
            form: {
              id: documentId,
              title: documentTitle,
              templateId,
              sourceFileName,
              sourceFileUrl,
              originalFileBase64,
              originalFileMimeType,
              originalFileFormat: effectiveFormat,
              textReplacements: latestPayload.textReplacements,
              inlineIssues: latestPayload.inlineIssues,
              baselineContent: latestPayload.baselineContent,
              content: latestPayload.content,
            },
            template: linkedTemplate,
            projectCode: project.code,
          });
          if (res.ok) {
            setStatusNotice({
              type: 'success',
              message:
                latestPayload.textReplacements.length === 0
                  ? `Đã xuất ${res.fileName} (giữ nguyên 100% bản gốc chưa chỉnh sửa).`
                  : `Đã xuất ${res.fileName} (áp dụng ${latestPayload.textReplacements.length} vị trí đã xác nhận, giữ nguyên 100% format Excel gốc).`,
            });
            return;
          }
        }
        const xlsxFallback = exportCleanSpreadsheetFile({
          title: documentTitle,
          content: latestPayload.content,
          projectCode: project.code,
        });
        setStatusNotice({
          type: 'success',
          message: `Đã xuất bảng tính chuẩn ${xlsxFallback.fileName}.`,
        });
        return;
      }

      // targetFormat === 'docx'
      if (effectiveFormat === 'docx') {
        const res = await exportFormatPreservingOfficeFile({
          form: {
            id: documentId,
            title: documentTitle,
            templateId,
            sourceFileName,
            sourceFileUrl,
            originalFileBase64,
            originalFileMimeType,
            originalFileFormat: effectiveFormat,
            textReplacements: latestPayload.textReplacements,
            inlineIssues: latestPayload.inlineIssues,
            baselineContent: latestPayload.baselineContent,
            content: latestPayload.content,
          },
          template: linkedTemplate,
          projectCode: project.code,
          appendices,
        });
        if (res.ok) {
          setStatusNotice({
            type: 'success',
            message:
              latestPayload.textReplacements.length === 0
                ? `Đã xuất ${res.fileName} — giữ nguyên bản Word gốc${appendices && appendices.length > 0 ? ` + ghép ${appendices.length} Phụ lục ngắt trang riêng` : ''}.`
                : `Đã xuất ${res.fileName} — ghi đè ${latestPayload.textReplacements.length} vị trí đã xác nhận${appendices && appendices.length > 0 ? ` + ghép ${appendices.length} Phụ lục ngắt trang riêng` : ''}, giữ nguyên font chữ & bảng biểu Word gốc.`,
          });
          return;
        }
      }
      // Fallback sang .rtf chuẩn Word khi file gốc là PDF/Ảnh/Text
      downloadRealRtfDocumentFile({
        title: documentTitle,
        content: latestPayload.content,
        projectCode: project.code,
        appendices,
      });
      setStatusNotice({
        type: 'info',
        message:
          'Tệp nguồn không phải .docx nhị phân — hệ thống đã xuất file .rtf tương thích 100% Microsoft Word.',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const renderHighlightedSegments = (
    text: string,
    allowIssueScope = true,
    lineIdx?: number,
    colIdx?: number,
    claimedAnchorIndices?: Set<number>
  ) => {
    if (!allowIssueScope) return <span>{text}</span>;

    // Ưu tiên tuyệt đối các lỗi đã được gán đích danh vào đúng dòng `lineIdx` (được phép dùng keyword fallback),
    // các lỗi ở dòng khác chỉ tô sáng nếu khớp trực tiếp Tier-1 (tránh cướp vị trí hoặc nhảy sai dòng).
    const assignedEntries =
      typeof lineIdx === 'number' ? issueLineAssignments.byLine.get(lineIdx) ?? [] : [];
    const assignedIdSet = new Set(assignedEntries.map((e) => e.issue));
    const orderedIssues =
      assignedEntries.length > 0
        ? [
            ...assignedEntries.map((e) => e.issue),
            ...issues.filter((it) => !assignedIdSet.has(it)),
          ]
        : issues;

    // Bước 1: Thử tô sáng cho nhóm lỗi được gán đúng dòng (cho phép từ khóa đặc trưng)
    const primaryRes =
      assignedEntries.length > 0
        ? segmentDocumentWithHighlights(
            text,
            assignedEntries.map((e) => e.issue),
            { allowKeywordFallback: true }
          )
        : null;

    const hasPrimaryHighlight = Boolean(
      primaryRes?.segments.some((s) => s.type === 'highlight')
    );

    const { segments } = hasPrimaryHighlight
      ? primaryRes!
      : segmentDocumentWithHighlights(text, orderedIssues, {
          allowKeywordFallback: assignedEntries.length > 0,
        });

    if (segments.length === 0) return <span>{text}</span>;

    return segments.map((seg, sIdx) => {
      if (seg.type === 'text' || !seg.issue) {
        return <React.Fragment key={sIdx}>{seg.text}</React.Fragment>;
      }
      const iss = seg.issue;
      const issueIdx =
        (iss.id ? issueLineAssignments.byIssueId.get(iss.id) : undefined) ??
        issues.indexOf(iss);
      const assignedLineForIssue =
        issueIdx >= 0 ? issueLineAssignments.byIndex[issueIdx]?.lineIdx : -1;

      // Chỉ gắn `id="review-card-anchor-${issueIdx}"` ĐÚNG 1 LẦN tại đúng dòng mục tiêu riêng biệt của thẻ cảnh báo đó
      let anchorId: string | undefined;
      if (
        issueIdx >= 0 &&
        claimedAnchorIndices &&
        !claimedAnchorIndices.has(issueIdx) &&
        (assignedLineForIssue === lineIdx || assignedLineForIssue === -1)
      ) {
        claimedAnchorIndices.add(issueIdx);
        anchorId = `review-card-anchor-${issueIdx}`;
      }

      const status = iss.status ?? 'pending';
      const isFocused = activeIssueId === (iss.id || String(issueIdx));
      const isPulsing =
        (issueIdx >= 0 && pulsingIssueIndex === issueIdx) ||
        Boolean(iss.id && pulsingIssueId === iss.id);
      const inlineKey = `${iss.id || issueIdx}-${lineIdx ?? 'x'}-${colIdx ?? 'x'}-${sIdx}`;
      const isEditingThisPhrase = editingInlineIssueKey === inlineKey;

      const pulseCls = isPulsing
        ? 'ring-2 ring-rose-500 bg-rose-100 ring-offset-1 shadow-md animate-pulse'
        : isFocused
        ? 'ring-2 ring-rose-500 bg-rose-100 shadow-xs'
        : '';

      const attachRef = (el: HTMLSpanElement | null) => {
        if (iss.id && el && anchorId) {
          issueElementRefs.current[iss.id] = el;
        }
      };

      if (isEditingThisPhrase) {
        return (
          <span
            key={sIdx}
            id={anchorId}
            data-issue-id={iss.id}
            data-issue-index={issueIdx >= 0 ? issueIdx : undefined}
            ref={(el) => {
              attachRef(el);
              if (el && document.activeElement !== el) {
                el.focus();
                try {
                  const sel = window.getSelection();
                  const range = document.createRange();
                  range.selectNodeContents(el);
                  range.collapse(false);
                  sel?.removeAllRanges();
                  sel?.addRange(range);
                } catch {
                  // ignore selection error
                }
              }
            }}
            contentEditable
            suppressContentEditableWarning
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              const nextVal = e.currentTarget.textContent ?? seg.text;
              commitInlinePhraseEdit(iss, seg.text, nextVal, lineIdx, colIdx);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const nextVal = e.currentTarget.textContent ?? seg.text;
                commitInlinePhraseEdit(iss, seg.text, nextVal, lineIdx, colIdx);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setEditingInlineIssueKey(null);
              }
            }}
            className="inline-block min-w-[2ch] bg-white border-b-2 border-indigo-600 ring-2 ring-indigo-500/70 rounded-xs px-1.5 text-slate-950 font-semibold outline-none cursor-text"
          >
            {seg.text}
          </span>
        );
      }

      if (iss.kind === 'auto_filled') {
        return (
          <span
            key={sIdx}
            id={anchorId}
            data-issue-id={iss.id}
            data-issue-index={issueIdx >= 0 ? issueIdx : undefined}
            ref={attachRef}
            title={`⚡ AI tự động điền (${iss.location}) — Bấm trực tiếp để sửa tại chỗ`}
            onClick={(e) => {
              e.stopPropagation();
              setEditingLineIdx(null);
              setEditingCell(null);
              if (iss.id) setActiveIssueId(iss.id);
              setEditingInlineIssueKey(inlineKey);
            }}
            className={`bg-sky-100/90 border-b-2 border-sky-500 text-sky-950 rounded-xs px-1 font-semibold cursor-text hover:bg-sky-200/80 transition-all scroll-mt-24 ${pulseCls}`}
          >
            {seg.text}
          </span>
        );
      }

      if (status === 'confirmed_valid') {
        return (
          <span
            key={sIdx}
            id={anchorId}
            data-issue-id={iss.id}
            data-issue-index={issueIdx >= 0 ? issueIdx : undefined}
            ref={attachRef}
            title={`✓ Đã xác nhận hợp lệ (${iss.resolvedByName || 'Kế toán'}) — Bấm để sửa trực tiếp`}
            onClick={(e) => {
              e.stopPropagation();
              setEditingLineIdx(null);
              setEditingCell(null);
              if (iss.id) setActiveIssueId(iss.id);
              setEditingInlineIssueKey(inlineKey);
            }}
            className={`cursor-text hover:bg-emerald-50/80 transition-all scroll-mt-24 ${pulseCls}`}
          >
            {seg.text}
          </span>
        );
      }

      if (status === 'fixed') {
        return (
          <span
            key={sIdx}
            id={anchorId}
            data-issue-id={iss.id}
            data-issue-index={issueIdx >= 0 ? issueIdx : undefined}
            ref={attachRef}
            title={`✓ Đã sửa (${iss.suggestion}) — Bấm trực tiếp để chỉnh thêm`}
            onClick={(e) => {
              e.stopPropagation();
              setEditingLineIdx(null);
              setEditingCell(null);
              if (iss.id) setActiveIssueId(iss.id);
              setEditingInlineIssueKey(inlineKey);
            }}
            className={`bg-emerald-50 border-b-2 border-emerald-500 text-emerald-900 rounded-xs px-1 font-medium cursor-text hover:bg-emerald-100 transition-all scroll-mt-24 ${pulseCls}`}
          >
            {seg.text}
          </span>
        );
      }

      const pendingCls =
        iss.kind === 'missing'
          ? 'bg-amber-200/85 border-b-2 border-amber-500 text-slate-900'
          : 'bg-rose-200/85 border-b-2 border-rose-500 text-slate-900';

      return (
        <span
          key={sIdx}
          id={anchorId}
          data-issue-id={iss.id}
          data-issue-index={issueIdx >= 0 ? issueIdx : undefined}
          ref={attachRef}
          title={`[${iss.location}] ${iss.suggestion} — Bấm trực tiếp vào chữ này để đặt con trỏ sửa ngay tại chỗ`}
          onClick={(e) => {
            e.stopPropagation();
            setEditingLineIdx(null);
            setEditingCell(null);
            if (iss.id) {
              setActiveIssueId(iss.id);
              setSidebarTab('ISSUES');
            }
            setEditingInlineIssueKey(inlineKey);
          }}
          className={`${pendingCls} rounded-xs px-1 font-semibold cursor-text hover:brightness-95 transition-all scroll-mt-24 ${pulseCls}`}
        >
          {seg.text}
        </span>
      );
    });
  };

  const renderTrackChangesDoc = () => (
    <WordA4Sheet
      pageNumber={1}
      subtitle="So sánh Track-Changes"
      className="font-serif text-[14px] leading-relaxed text-slate-900"
    >
      <div className="mb-4 pb-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 font-sans">
        <div className="text-xs font-semibold text-slate-700">
          Chế độ <span className="text-indigo-700">Track-Changes</span> — So sánh toàn bộ thay đổi so với bản AI quét ban đầu
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
            Gạch đỏ: Đã xóa ({wordDiff.deleteCount})
          </span>
          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
            Gạch chân xanh: Thêm / Sửa ({wordDiff.insertCount})
          </span>
        </div>
      </div>

      {!wordDiff.hasChanges ? (
        <div className="mb-4 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 font-sans">
          Chưa có chỉnh sửa nào so với bản gốc ban đầu. Hãy chuyển sang <strong>Rà soát & Sửa</strong> và bấm vào bất kỳ đoạn chữ hay ô bảng nào để chỉnh sửa.
        </div>
      ) : null}

      <div className="whitespace-pre-wrap break-words">
        {wordDiff.segments.map((seg, idx) => {
          if (seg.type === 'delete') {
            return (
              <span
                key={idx}
                className="text-rose-600 line-through bg-rose-50 px-0.5 rounded-xs"
              >
                {seg.text}
              </span>
            );
          }
          if (seg.type === 'insert') {
            return (
              <span
                key={idx}
                className="text-emerald-700 underline bg-emerald-50 px-0.5 rounded-xs font-medium"
              >
                {seg.text}
              </span>
            );
          }
          return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
        })}
      </div>
    </WordA4Sheet>
  );

  const renderStandardFormDoc = (withHighlights: boolean) => {
    const claimedAnchorIndices = new Set<number>();
    const paginatedPages = paginateDocBlocks(blocks);
    const renderLineFallbackAnchors = (lineIdx: number) => {
      if (!withHighlights) return null;
      const assigned = issueLineAssignments.byLine.get(lineIdx) ?? [];
      const unclaimed = assigned.filter((a) => !claimedAnchorIndices.has(a.issueIdx));
      if (unclaimed.length === 0) return null;
      return unclaimed.map((a) => {
        claimedAnchorIndices.add(a.issueIdx);
        return (
          <span
            key={`anchor-${a.issueIdx}`}
            id={`review-card-anchor-${a.issueIdx}`}
            data-issue-id={a.issue.id}
            data-issue-index={a.issueIdx}
            className="scroll-mt-24"
          />
        );
      });
    };

    const isLinePulsing = (lineIdx: number) => {
      if (!withHighlights || pulsingIssueIndex === null) return false;
      return issueLineAssignments.byIndex[pulsingIssueIndex]?.lineIdx === lineIdx;
    };

    return (
      <div className="min-w-[660px] mx-auto">
        {paginatedPages.map((page) => (
          <WordA4Sheet
            key={`doc-page-${page.pageNumber}`}
            pageNumber={page.pageNumber}
            subtitle={page.subtitle}
            hardPageBreakBefore={page.isHardBreak}
            className="font-serif text-[14px] leading-relaxed text-slate-900"
          >
            {page.pageNumber === 1 && (
              <div className="no-print mb-5 pb-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 font-sans text-[11px] text-slate-500">
                <div>
                  Dự án: <strong className="text-slate-800">{project.code} — {project.name}</strong> · CĐT:{' '}
                  <strong className="text-slate-800">{project.client}</strong>
                </div>
                <div>
                  {withHighlights
                    ? 'Bấm trực tiếp vào bất kỳ dòng chữ, điều khoản hoặc ô bảng nào để chỉnh sửa tự do'
                    : 'Bản xem trước sạch hoàn chỉnh (không highlight, không gạch xóa)'}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {page.blocks.map((blk, bIdx) => {
                if (blk.kind === 'table') {
                  const headers = blk.rows[0]?.cells ?? [];
                  const dataRows = blk.rows.slice(1);
                  const headerLineIdx = blk.rows[0]?.lineIdx ?? -1;
              return (
                <div key={`tbl-${bIdx}`} className="my-4 overflow-x-auto">
                  <table className="w-full border-collapse border border-slate-400 text-[12.5px]">
                    {headers.length > 0 && (
                      <thead>
                        <tr
                          data-line-idx={headerLineIdx}
                          className={`bg-slate-100 ${
                            isLinePulsing(headerLineIdx)
                              ? 'ring-2 ring-rose-500 bg-rose-100/90 animate-pulse'
                              : ''
                          }`}
                        >
                          {headers.map((cell, cIdx) => {
                            const rowLineIdx = blk.rows[0].lineIdx;
                            const isEditing =
                              withHighlights &&
                              editingCell?.lineIdx === rowLineIdx &&
                              editingCell?.colIdx === cIdx;
                            const cellRendered = renderHighlightedSegments(
                              cell,
                              withHighlights,
                              rowLineIdx,
                              cIdx,
                              claimedAnchorIndices
                            );
                            return (
                              <th
                                key={cIdx}
                                onClick={() => {
                                  if (!withHighlights) return;
                                  setEditingLineIdx(null);
                                  setEditingCell({ lineIdx: rowLineIdx, colIdx: cIdx });
                                  setDraftEditValue(cell);
                                }}
                                className={`border border-slate-400 px-2.5 py-2 text-center font-bold text-slate-900 ${
                                  withHighlights ? 'cursor-text hover:bg-indigo-50/70' : ''
                                }`}
                              >
                                {cIdx === 0 && renderLineFallbackAnchors(rowLineIdx)}
                                {isEditing ? (
                                  <input
                                    autoFocus
                                    value={draftEditValue}
                                    onChange={(e) => setDraftEditValue(e.target.value)}
                                    onBlur={() => commitCellEdit(rowLineIdx, cIdx, draftEditValue)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitCellEdit(rowLineIdx, cIdx, draftEditValue);
                                      } else if (e.key === 'Escape') {
                                        setEditingCell(null);
                                      }
                                    }}
                                    className="w-full px-1.5 py-0.5 text-xs bg-white border border-indigo-400 rounded font-sans font-semibold focus:outline-none"
                                  />
                                ) : (
                                  cellRendered
                                )}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                    )}
                    <tbody>
                      {dataRows.map((row, rIdx) => {
                        const rowPulsing = isLinePulsing(row.lineIdx);
                        const renderedCells = row.cells.map((cell, cIdx) =>
                          renderHighlightedSegments(
                            cell,
                            withHighlights,
                            row.lineIdx,
                            cIdx,
                            claimedAnchorIndices
                          )
                        );
                        const rowFallbackAnchors = renderLineFallbackAnchors(row.lineIdx);
                        return (
                          <tr
                            key={`r-${row.lineIdx}-${rIdx}`}
                            data-line-idx={row.lineIdx}
                            className={`hover:bg-slate-50/60 transition-colors ${
                              rowPulsing ? 'ring-2 ring-rose-500 bg-rose-100/80 animate-pulse' : ''
                            }`}
                          >
                            {row.cells.map((cell, cIdx) => {
                              const isEditing =
                                withHighlights &&
                                editingCell?.lineIdx === row.lineIdx &&
                                editingCell?.colIdx === cIdx;
                              const isNumeric = /^[\d.,\s%₫đ-]+$/.test(cell) && /\d/.test(cell);
                              return (
                                <td
                                  key={cIdx}
                                  onClick={() => {
                                    if (!withHighlights) return;
                                    setEditingInlineIssueKey(null);
                                    setEditingLineIdx(null);
                                    setEditingCell({ lineIdx: row.lineIdx, colIdx: cIdx });
                                    setDraftEditValue(cell);
                                  }}
                                  className={`border border-slate-400 px-2.5 py-1.5 align-top ${
                                    isNumeric ? 'text-right tabular-nums' : 'text-left'
                                  } ${
                                    withHighlights
                                      ? 'cursor-text hover:bg-indigo-50/70 transition-colors'
                                      : ''
                                  }`}
                                >
                                  {cIdx === 0 && rowFallbackAnchors}
                                  {isEditing ? (
                                    <input
                                      autoFocus
                                      value={draftEditValue}
                                      onChange={(e) => setDraftEditValue(e.target.value)}
                                      onBlur={() => commitCellEdit(row.lineIdx, cIdx, draftEditValue)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitCellEdit(row.lineIdx, cIdx, draftEditValue);
                                        } else if (e.key === 'Escape') {
                                          setEditingCell(null);
                                        }
                                      }}
                                      className="w-full px-1.5 py-0.5 text-xs bg-white border border-indigo-400 rounded font-sans focus:outline-none"
                                    />
                                  ) : (
                                    renderedCells[cIdx]
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            }

            if (blk.kind === 'spacer') {
              return <div key={`sp-${blk.lineIdx}`} className="h-2.5" />;
            }

            const lineCls =
              blk.kind === 'motto'
                ? 'text-center font-bold text-slate-900'
                : blk.kind === 'title'
                ? 'text-center font-bold text-[16px] uppercase tracking-wide text-slate-900 pt-2 pb-1'
                : blk.kind === 'section'
                ? 'font-bold text-slate-900 pt-2'
                : 'text-justify text-slate-900';

            const isEditingThisLine = withHighlights && editingLineIdx === blk.lineIdx;
            if (isEditingThisLine) {
              const assignedForEditLine = issueLineAssignments.byLine.get(blk.lineIdx) ?? [];
              const primaryEditAnchorId =
                assignedForEditLine.length > 0 && !claimedAnchorIndices.has(assignedForEditLine[0].issueIdx)
                  ? `review-card-anchor-${assignedForEditLine[0].issueIdx}`
                  : undefined;
              if (primaryEditAnchorId) {
                claimedAnchorIndices.add(assignedForEditLine[0].issueIdx);
              }
              return (
                <div
                  key={`ed-${blk.lineIdx}`}
                  id={primaryEditAnchorId}
                  data-line-idx={blk.lineIdx}
                  contentEditable
                  suppressContentEditableWarning
                  ref={(el) => {
                    if (el && document.activeElement !== el) {
                      try {
                        el.focus({ preventScroll: true });
                      } catch {
                        el.focus();
                      }
                    }
                  }}
                  onBlur={(e) => commitLineEdit(blk.lineIdx, e.currentTarget.textContent ?? blk.text)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingLineIdx(null);
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      commitLineEdit(blk.lineIdx, e.currentTarget.textContent ?? blk.text);
                    }
                  }}
                  className={`${lineCls} rounded px-2 py-0.5 -mx-2 bg-rose-100 ring-2 ring-rose-500 outline-none cursor-text whitespace-pre-wrap scroll-mt-24`}
                >
                  {blk.text}
                </div>
              );
            }

            const renderedLine = renderHighlightedSegments(
              blk.text,
              withHighlights,
              blk.lineIdx,
              undefined,
              claimedAnchorIndices
            );
            const fallbackAnchors = renderLineFallbackAnchors(blk.lineIdx);
            const linePulsing = isLinePulsing(blk.lineIdx);

            return (
              <div
                key={`ln-${blk.lineIdx}`}
                data-line-idx={blk.lineIdx}
                onClick={() => {
                  if (!withHighlights) return;
                  setEditingInlineIssueKey(null);
                  setEditingCell(null);
                  setEditingLineIdx(blk.lineIdx);
                  setDraftEditValue(blk.text);
                }}
                className={`${lineCls} ${
                  withHighlights
                    ? 'cursor-text rounded px-1.5 py-0.5 -mx-1.5 hover:bg-indigo-50/60 transition-colors'
                    : 'py-0.5'
                } ${linePulsing ? 'ring-2 ring-rose-500 bg-rose-100/80 animate-pulse' : ''}`}
              >
                {fallbackAnchors}
                {renderedLine}
              </div>
            );
              })}
            </div>
          </WordA4Sheet>
        ))}
      </div>
    );
  };

  const combinedHistoryCount = livePendingEntries.length + trackHistory.length;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-4">
      <div className="w-full max-w-6xl h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="w-5 h-5 text-amber-300 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold truncate">{documentTitle}</h3>
              {pendingCount > 0 ? (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40">
                  {pendingCount} điểm cần rà soát
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                  ✓ Đã rà soát sạch 0 lỗi
                </span>
              )}
              {localSavedAt && !isDirty && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/20 text-sky-200 border border-sky-400/30">
                  Đã lưu bản chuẩn
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5 truncate">
              {documentSubtitle || `${project.code} — ${project.name}`}
              {sourceFileName ? ` · Tệp gốc: ${sourceFileName}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Mode Switcher */}
            <div className="inline-flex items-center bg-slate-800 p-0.5 rounded-lg border border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('EDIT')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  viewMode === 'EDIT'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                Rà soát & Sửa
              </button>
              <button
                type="button"
                onClick={() => setViewMode('TRACK_CHANGES')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  viewMode === 'TRACK_CHANGES'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <GitCompare className="w-3.5 h-3.5" />
                Xem Track-Changes
                {wordDiff.hasChanges && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-500 text-white text-[10px]">
                    +{wordDiff.insertCount}/-{wordDiff.deleteCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('CLEAN')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  viewMode === 'CLEAN'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Xem Bản Sạch Hoàn Chỉnh
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              title="Đóng cửa sổ"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Status Bar / Sub-Toolbar */}
        {(aiSummary || statusNotice || viewMode === 'EDIT') && (
          <div className="px-4 sm:px-6 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {statusNotice ? (
                <span
                  className={`font-semibold ${
                    statusNotice.type === 'error'
                      ? 'text-rose-700'
                      : statusNotice.type === 'success'
                      ? 'text-emerald-700'
                      : 'text-indigo-700'
                  }`}
                >
                  {statusNotice.message}
                </span>
              ) : aiSummary ? (
                <span className="text-slate-700">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 inline mr-1" />
                  <strong>AI tóm tắt:</strong> {aiSummary}
                </span>
              ) : (
                <span className="text-slate-600">
                  Mẹo: Bấm vào bất kỳ dòng chữ, điều khoản hoặc ô bảng nào để chỉnh sửa trực tiếp toàn văn bản.
                </span>
              )}
            </div>

            {viewMode === 'EDIT' && (
              <div className="flex items-center gap-2">
                {content !== baseline && (
                  <button
                    type="button"
                    onClick={() => {
                      setContent(baseline);
                      setIssues(initialIssues);
                      setStatusNotice({
                        type: 'info',
                        message: 'Đã khôi phục nội dung về bản gốc ngay khi tải lên.',
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-semibold"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Hoàn nguyên bản gốc
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditingLineIdx(null);
                    setEditingCell(null);
                    setRawContinuousEdit((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold transition-colors ${
                    rawContinuousEdit
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <Edit3 className="w-3 h-3" />
                  {rawContinuousEdit ? 'Quay lại Form chuẩn' : 'Soạn thảo toàn văn liên tục'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Main 2-Column Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Document Form View / Track-Changes / Clean View */}
          <div
            ref={docPaneRef}
            className="lg:col-span-8 bg-slate-200/80 overflow-y-auto overflow-x-auto p-4 sm:p-6"
          >
            {viewMode === 'TRACK_CHANGES' ? (
              renderTrackChangesDoc()
            ) : viewMode === 'CLEAN' ? (
              renderStandardFormDoc(false)
            ) : rawContinuousEdit ? (
              <div className="bg-white border border-indigo-300 rounded-lg shadow-sm p-4 h-full flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-indigo-800">
                    Chế độ soạn thảo toàn văn liên tục (giữ dấu "|" nếu sửa hàng trong bảng biểu)
                  </span>
                  <button
                    type="button"
                    onClick={() => setRawContinuousEdit(false)}
                    className="text-xs font-semibold text-indigo-700 hover:underline"
                  >
                    Xem lại theo Form chuẩn
                  </button>
                </div>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="flex-1 min-h-[500px] w-full p-4 rounded-lg border border-slate-200 font-mono text-xs leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            ) : (
              renderStandardFormDoc(true)
            )}
          </div>

          {/* Right: Sidebar (AI Warning Points + Track-Changes History) */}
          <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 bg-white flex flex-col min-h-0">
            <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarTab('ISSUES')}
                className={`px-3 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                  sidebarTab === 'ISSUES'
                    ? 'border-indigo-600 text-indigo-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Điểm AI cảnh báo ({issues.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('HISTORY')}
                className={`px-3 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                  sidebarTab === 'HISTORY'
                    ? 'border-indigo-600 text-indigo-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Lịch sử Track-Changes ({combinedHistoryCount})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
              {sidebarTab === 'ISSUES' ? (
                issues.length === 0 ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      Không phát hiện điểm sai/thiếu nào
                    </div>
                    <p>
                      Kế toán vẫn có thể bấm trực tiếp vào bất kỳ dòng chữ hoặc ô bảng nào bên trái để tinh chỉnh câu chữ trước khi lưu & xuất file.
                    </p>
                  </div>
                ) : (
                  issues.map((iss, idx) => {
                    const status = iss.status ?? 'pending';
                    const isAutoFilled = iss.kind === 'auto_filled';
                    const isMatchedInDoc = issueLineAssignments.matchedIndexSet.has(idx);
                    const issueKey = iss.id || String(idx);
                    const quickVal = cleanVietnameseDiacritics(
                      iss.suggestedReplacement?.trim() ||
                        extractQuickSuggestionValue(iss.suggestion) ||
                        ''
                    ).trim();
                    const draftReplacement = Object.prototype.hasOwnProperty.call(
                      cardFixInputs,
                      issueKey
                    )
                      ? cardFixInputs[issueKey]
                      : quickVal;
                    const isFocused = activeIssueId === issueKey;
                    const rowCount = Math.min(
                      6,
                      Math.max(2, Math.ceil((draftReplacement.length || 60) / 48))
                    );
                    return (
                      <div
                        id={`issue-card-${idx}`}
                        key={issueKey}
                        onClick={() => handleScrollToIssue(issueKey, idx)}
                        className={`rounded-xl border p-3 text-xs space-y-2 transition-all cursor-pointer ${
                          isAutoFilled
                            ? 'border-sky-300 bg-sky-50/70'
                            : status === 'pending'
                            ? iss.kind === 'missing'
                              ? 'border-amber-300 bg-amber-50/70'
                              : 'border-rose-300 bg-rose-50/70'
                            : 'border-emerald-200 bg-emerald-50/50'
                        } ${isFocused ? 'ring-2 ring-indigo-500 shadow-sm' : ''}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                isAutoFilled
                                  ? 'bg-sky-200 text-sky-900'
                                  : status === 'pending'
                                  ? iss.kind === 'missing'
                                    ? 'bg-amber-200 text-amber-900'
                                    : 'bg-rose-200 text-rose-900'
                                  : 'bg-emerald-200 text-emerald-900'
                              }`}
                            >
                              {isAutoFilled
                                ? '⚡ AI tự động điền'
                                : status === 'fixed'
                                ? '✓ Đã sửa'
                                : status === 'confirmed_valid'
                                ? '✓ Hợp lệ'
                                : iss.kind === 'missing'
                                ? 'Thiếu thông tin'
                                : 'Sai lệch / Cần rà soát'}
                            </span>
                            {iss.riskLevel && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                  iss.riskLevel === 'HIGH'
                                    ? 'bg-rose-700 text-white'
                                    : iss.riskLevel === 'MEDIUM'
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-slate-600 text-white'
                                }`}
                              >
                                {iss.riskLevel}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-indigo-700 font-semibold">
                            {isMatchedInDoc ? 'Bấm để cuộn & nháy sáng ↗' : 'Tìm vị trí ↗'}
                          </span>
                        </div>

                        <div className="font-semibold text-slate-900">
                          {iss.categoryLabel ? `${iss.categoryLabel} · ` : ''}
                          {iss.location}
                        </div>

                        {(iss.originalSnippet || iss.excerpt) && (
                          <div className="px-2 py-1.5 rounded bg-white/85 border border-slate-200 text-slate-700 break-words">
                            <span className="text-[10px] font-semibold text-slate-400 mr-1">
                              Hiện tại:
                            </span>
                            <span className="font-mono text-[11px]">
                              {iss.originalSnippet || iss.excerpt}
                            </span>
                          </div>
                        )}

                        {iss.suggestion && (
                          <p className="text-slate-700 leading-relaxed">
                            <strong className="text-slate-900">Lý do:</strong> {iss.suggestion}
                          </p>
                        )}

                        {status === 'fixed' && iss.fixedValue && (
                          <div className="px-2 py-1.5 rounded bg-emerald-100/70 border border-emerald-200 text-[11px] text-emerald-900 font-medium break-words flex items-start justify-between gap-2">
                            <div>
                              <span className="font-bold">→ Đã thay thành:</span> {iss.fixedValue}
                            </div>
                            {isAutoFilled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCardFixInputs((prev) => ({
                                    ...prev,
                                    [issueKey]: iss.fixedValue || '',
                                  }));
                                  setOpenCardFixId((prev) =>
                                    prev === issueKey ? null : issueKey
                                  );
                                }}
                                className="shrink-0 text-[10px] font-bold text-sky-700 hover:underline"
                              >
                                ✏️ Sửa
                              </button>
                            )}
                          </div>
                        )}

                        {(status === 'pending' || (isAutoFilled && openCardFixId === issueKey)) && (
                          <div
                            className="space-y-2 pt-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="rounded-lg border border-indigo-200 bg-white p-2 space-y-1.5 shadow-xs">
                              <label
                                htmlFor={`issue-replacement-input-${idx}`}
                                className="flex items-center justify-between gap-1 text-[11px] font-bold text-indigo-800"
                              >
                                <span className="inline-flex items-center gap-1">
                                  <Sparkles className="w-3 h-3 text-indigo-600" />
                                  Đề xuất câu văn sửa chuẩn:
                                </span>
                                {quickVal && draftReplacement !== quickVal && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCardFixInputs((prev) => ({
                                        ...prev,
                                        [issueKey]: quickVal,
                                      }))
                                    }
                                    className="text-[10px] font-semibold text-slate-500 hover:text-indigo-700 underline"
                                  >
                                    Khôi phục gợi ý AI
                                  </button>
                                )}
                              </label>
                              <textarea
                                id={`issue-replacement-input-${idx}`}
                                rows={rowCount}
                                value={draftReplacement}
                                onFocus={() => {
                                  if (activeIssueId !== issueKey) {
                                    handleScrollToIssue(issueKey, idx, false);
                                  }
                                }}
                                onChange={(e) =>
                                  setCardFixInputs((prev) => ({
                                    ...prev,
                                    [issueKey]: e.target.value,
                                  }))
                                }
                                placeholder="Nhập hoặc chỉnh nhẹ câu văn sửa chuẩn để thay trực tiếp vào văn bản..."
                                className="w-full px-2 py-1.5 rounded-md border border-indigo-200 bg-indigo-50/30 text-[11.5px] leading-relaxed text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleApplySuggestion(iss, idx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[11px] shadow-xs transition-colors"
                              >
                                <Wand2 className="w-3 h-3" />
                                ✅ Sửa theo gợi ý
                              </button>
                              <button
                                type="button"
                                onClick={() => handleConfirmValid(iss.id, idx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 font-semibold text-[11px] transition-colors"
                              >
                                <Check className="w-3 h-3" />
                                ✓ Giữ nguyên (Hợp lệ)
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              ) : combinedHistoryCount === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  Chưa có thay đổi nào được ghi nhận. Mọi chỉnh sửa của Kế toán trên văn bản sẽ được tự động lưu vết Track-Changes (Vị trí sửa · Nội dung cũ → Nội dung mới · Người sửa · Thời gian sửa).
                </div>
              ) : (
                <div className="space-y-2.5">
                  {[...livePendingEntries, ...trackHistory].map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 truncate">
                          {entry.location}
                        </span>
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {formatDateVN(entry.editedAt)} · {entry.editedAt.slice(11, 16)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Người sửa: <strong className="text-slate-800">{entry.actorName}</strong>
                      </div>
                      <div className="space-y-1 text-[11px]">
                        <div className="px-2 py-1 rounded bg-rose-50 border border-rose-200 text-rose-700 line-through break-words">
                          {entry.oldText}
                        </div>
                        <div className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 underline break-words font-medium">
                          {entry.newText}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold shadow-xs transition-colors"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Đang lưu...' : '💾 Lưu bản chỉnh sửa'}
            </button>
            {onSyncToAiTraining && (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const saved = await handleSave();
                  const payload = saved ?? buildSavePayload();
                  await onSyncToAiTraining(payload);
                  setStatusNotice({
                    type: 'success',
                    message:
                      '✓ Đã đồng bộ mẫu Hợp đồng & các hiệu chỉnh mới nhất vào kho AI Training!',
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                🧠 Lưu mẫu vào AI Training
              </button>
            )}
            {isDirty && (
              <span className="text-xs font-semibold text-amber-700">
                Có thay đổi chưa lưu
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingCount > 0 ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-200 text-slate-600 text-xs font-semibold">
                <Lock className="w-3.5 h-3.5" />
                Xử lý hết {pendingCount} điểm cảnh báo & Lưu để mở khóa Xuất File Chuẩn Format
              </div>
            ) : (
              <>
                <span className="text-xs font-bold text-emerald-700 inline-flex items-center gap-1 mr-1">
                  <FileCheck2 className="w-4 h-4" />
                  📥 Xuất File Chuẩn Format:
                </span>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExportOffice('docx')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  .docx
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExportOffice('rtf')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-semibold"
                >
                  .rtf (Word)
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExportOffice('xlsx')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  .xlsx
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExportOffice('pdf')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  PDF
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
