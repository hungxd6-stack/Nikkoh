import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Eye,
  FileSpreadsheet,
  FileText,
  Highlighter,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiTrainingAggregatedSourceData,
  AiTrainingDocument,
  AiTrainingHighlightBrushCategory,
  AiTrainingHighlightSpan,
  AiTrainingLanguage,
} from '../../types/nikkoh';
import {
  AI_TRAINING_BRUSH_META,
  mapColorToBrushCategory,
} from '../../services/aiTrainingStore';
import { cleanVietnameseDiacritics } from '../../utils/vietnameseNfc';

interface AiTrainingDocViewerProps {
  doc: AiTrainingDocument | null;
  activeBrush: AiTrainingHighlightBrushCategory | null;
  onChangeBrush: (brush: AiTrainingHighlightBrushCategory | null) => void;
  onAddHighlight: (payload: {
    text: string;
    contextExcerpt: string;
    brushCategory: AiTrainingHighlightBrushCategory;
    fieldKey: string;
    fieldLabel: string;
  }) => void;
  onUpdateHighlight: (
    highlightId: string,
    patch: Partial<AiTrainingHighlightSpan>
  ) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onChangeLanguage: (lang: AiTrainingLanguage) => void;
  onRescanDoc?: () => void;
  rescanning?: boolean;
  aggregatedData?: AiTrainingAggregatedSourceData;
}

const BRUSH_PRESET_FIELDS: Record<
  AiTrainingHighlightBrushCategory,
  Array<{ key: string; label: string }>
> = {
  CLIENT_PENDING: [
    { key: 'contractNumber', label: 'Số Hợp đồng (Chờ CĐT)' },
    { key: 'signedDate', label: 'Ngày ký Hợp đồng (Chờ CĐT)' },
    { key: 'signatoryName', label: 'Người đại diện ký phía CĐT' },
    { key: 'signatoryTitle', label: 'Chức vụ người ký' },
    { key: 'clientPendingCustom', label: 'Thông tin khác chờ CĐT chốt' },
  ],
  SOURCE_AUTO_FILL: [
    { key: 'clientName', label: 'Tên Chủ đầu tư / Tổng thầu' },
    { key: 'clientTaxCode', label: 'Mã số thuế CĐT' },
    { key: 'clientAddress', label: 'Địa chỉ CĐT' },
    { key: 'clientBankAccount', label: 'Số tài khoản CĐT' },
    { key: 'clientBankName', label: 'Tên Ngân hàng CĐT' },
    { key: 'projectName', label: 'Tên dự án / Công trình' },
    { key: 'contractValue', label: 'Giá trị Hợp đồng (từ BOQ)' },
    { key: 'contractValueWords', label: 'Giá trị Hợp đồng bằng chữ' },
    { key: 'vatPercent', label: 'Thuế suất VAT (%)' },
    { key: 'advanceAmount', label: 'Số tiền Đợt 1 (Tạm ứng)' },
    { key: 'stage2Amount', label: 'Số tiền Đợt 2 (Giai đoạn)' },
    { key: 'settlementValue', label: 'Giá trị Quyết toán' },
    { key: 'variationAmount', label: 'Giá trị Phát sinh' },
    { key: 'constructionStartDate', label: 'Ngày bắt đầu thi công' },
    { key: 'constructionEndDate', label: 'Ngày hoàn thành / Bàn giao' },
  ],
  APPENDIX_INSERT: [
    { key: 'appendixBoqTable', label: 'Vị trí chèn Phụ lục Báo giá (BOQ)' },
    { key: 'appendixScheduleTable', label: 'Vị trí chèn Phụ lục Tiến độ' },
    { key: 'appendixVariationAddendum', label: 'Vị trí chèn Phụ lục Phát sinh' },
    { key: 'appendixCustom', label: 'Vị trí chèn Phụ lục khác' },
  ],
};

const BRUSH_STYLE: Record<
  AiTrainingHighlightBrushCategory,
  {
    buttonIdle: string;
    buttonActive: string;
    markClass: string;
    tagClass: string;
    dotClass: string;
  }
> = {
  CLIENT_PENDING: {
    buttonIdle: 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50',
    buttonActive:
      'border-emerald-600 bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-200',
    markClass:
      'bg-emerald-100/95 text-emerald-950 border-b-2 border-emerald-500 rounded-xs px-1 py-0.5 cursor-pointer hover:bg-emerald-200/90 transition-colors',
    tagClass: 'text-emerald-800 bg-emerald-200/70',
    dotClass: 'bg-emerald-500',
  },
  SOURCE_AUTO_FILL: {
    buttonIdle: 'border-amber-200 bg-white text-amber-900 hover:bg-amber-50',
    buttonActive:
      'border-amber-500 bg-amber-500 text-white shadow-sm ring-2 ring-amber-200',
    markClass:
      'bg-amber-100/95 text-amber-950 border-b-2 border-amber-500 rounded-xs px-1 py-0.5 cursor-pointer hover:bg-amber-200/90 transition-colors',
    tagClass: 'text-amber-900 bg-amber-200/80',
    dotClass: 'bg-amber-500',
  },
  APPENDIX_INSERT: {
    buttonIdle: 'border-violet-200 bg-white text-violet-900 hover:bg-violet-50',
    buttonActive:
      'border-violet-600 bg-violet-600 text-white shadow-sm ring-2 ring-violet-200',
    markClass:
      'bg-violet-100/95 text-violet-950 border-b-2 border-violet-500 rounded-xs px-1 py-0.5 cursor-pointer hover:bg-violet-200/90 transition-colors',
    tagClass: 'text-violet-900 bg-violet-200/80',
    dotClass: 'bg-violet-600',
  },
};

const ROLE_LABELS: Record<string, string> = {
  CONTRACT_DRAFT: 'Hợp đồng mẫu',
  SIGNED_REFERENCE: 'HĐ đã ký đối chiếu',
  SOURCE_BOQ: 'Hồ sơ nguồn · Báo giá (BOQ)',
  SOURCE_SCHEDULE: 'Hồ sơ nguồn · Bảng Tiến độ',
  SOURCE_SETTLEMENT: 'Hồ sơ nguồn · Bảng Quyết toán',
  STAGE_FORM: 'Biểu mẫu Đợt thanh toán',
  ADDENDUM: 'Phụ lục Hợp đồng',
};

const LANG_LABEL: Record<AiTrainingLanguage, string> = {
  VN: 'VN',
  EN: 'EN',
  BILINGUAL: 'VN+EN',
};

function inferDefaultFieldForSelection(
  selectedText: string,
  brush: AiTrainingHighlightBrushCategory
): { fieldKey: string; fieldLabel: string } {
  const low = selectedText.toLowerCase();
  if (brush === 'APPENDIX_INSERT') {
    if (/tiến\s*độ|schedule/i.test(low)) {
      return { fieldKey: 'appendixScheduleTable', fieldLabel: 'Vị trí chèn Phụ lục Tiến độ' };
    }
    if (/phát\s*sinh|quyết\s*toán|variation/i.test(low)) {
      return {
        fieldKey: 'appendixVariationAddendum',
        fieldLabel: 'Vị trí chèn Phụ lục Phát sinh',
      };
    }
    return { fieldKey: 'appendixBoqTable', fieldLabel: 'Vị trí chèn Phụ lục Báo giá (BOQ)' };
  }
  if (brush === 'CLIENT_PENDING') {
    if (/ngày|tháng|năm|date/i.test(low)) {
      return { fieldKey: 'signedDate', fieldLabel: 'Ngày ký Hợp đồng (Chờ CĐT)' };
    }
    if (/ông|bà|đại diện|giám đốc|ký/i.test(low)) {
      return { fieldKey: 'signatoryName', fieldLabel: 'Người đại diện ký phía CĐT' };
    }
    if (/số|hđ|contract/i.test(low)) {
      return { fieldKey: 'contractNumber', fieldLabel: 'Số Hợp đồng (Chờ CĐT)' };
    }
    return { fieldKey: 'clientPendingCustom', fieldLabel: 'Thông tin chờ CĐT quyết định' };
  }
  if (/mst|mã\s*số\s*thuế|tax/i.test(low)) {
    return { fieldKey: 'clientTaxCode', fieldLabel: 'Mã số thuế CĐT' };
  }
  if (/tài\s*khoản|stk|bank/i.test(low)) {
    return { fieldKey: 'clientBankAccount', fieldLabel: 'Số tài khoản CĐT' };
  }
  if (/tạm\s*ứng|đợt\s*1/i.test(low)) {
    return { fieldKey: 'advanceAmount', fieldLabel: 'Số tiền Đợt 1 (Tạm ứng)' };
  }
  if (/quyết\s*toán/i.test(low)) {
    return { fieldKey: 'settlementValue', fieldLabel: 'Giá trị Quyết toán' };
  }
  if (/bằng\s*chữ|words/i.test(low)) {
    return { fieldKey: 'contractValueWords', fieldLabel: 'Giá trị Hợp đồng bằng chữ' };
  }
  if (/\d{1,3}(?:[.,]\d{3}){2,}|vnđ|đồng/i.test(low)) {
    return { fieldKey: 'contractValue', fieldLabel: 'Giá trị Hợp đồng (từ BOQ)' };
  }
  return { fieldKey: 'projectName', fieldLabel: 'Dữ liệu tự điền từ hồ sơ nguồn' };
}

type ParsedBlock =
  | { type: 'table'; rows: string[][] }
  | { type: 'paragraph'; text: string };

function parseTextIntoBlocks(rawText: string): ParsedBlock[] {
  const clean = cleanVietnameseDiacritics(rawText || '');
  const lines = clean.split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  let tableBuffer: string[][] = [];

  const flushTable = () => {
    if (tableBuffer.length > 0) {
      blocks.push({ type: 'table', rows: tableBuffer });
      tableBuffer = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushTable();
      continue;
    }
    const pipeCount = (trimmed.match(/\|/g) || []).length;
    // Bỏ qua dòng gạch ngang markdown dạng |---|---|
    if (pipeCount >= 1 && /^[\s|:-]+$/.test(trimmed)) {
      continue;
    }
    if (pipeCount >= 1) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      tableBuffer.push(cells);
    } else {
      flushTable();
      blocks.push({ type: 'paragraph', text: line });
    }
  }
  flushTable();
  return blocks;
}

export const AiTrainingDocViewer: React.FC<AiTrainingDocViewerProps> = ({
  doc,
  activeBrush,
  onChangeBrush,
  onAddHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
  onChangeLanguage,
  onRescanDoc,
  rescanning,
}) => {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'TEMPLATE' | 'PREFILLED'>('TEMPLATE');
  const [pendingSelection, setPendingSelection] = useState<{
    text: string;
    contextExcerpt: string;
    brushCategory: AiTrainingHighlightBrushCategory;
    fieldKey: string;
    fieldLabel: string;
  } | null>(null);
  const [editingHighlightId, setEditingHighlightId] = useState<string | null>(null);

  const highlights = doc?.detectedHighlights ?? [];
  const editingHighlight = useMemo(
    () => highlights.find((h) => h.id === editingHighlightId) ?? null,
    [highlights, editingHighlightId]
  );

  const hasPreFilled = Boolean(doc?.preFilledText && doc.autoFillPreview && doc.autoFillPreview.length > 0);
  const showingPreFilled = hasPreFilled && viewMode === 'PREFILLED';
  const displayText = showingPreFilled ? doc?.preFilledText || '' : doc?.extractedText || '';

  const blocks = useMemo(() => parseTextIntoBlocks(displayText), [displayText]);

  const highlightCounts = useMemo(() => {
    const counts: Record<AiTrainingHighlightBrushCategory, number> = {
      CLIENT_PENDING: 0,
      SOURCE_AUTO_FILL: 0,
      APPENDIX_INSERT: 0,
    };
    for (const h of highlights) {
      counts[mapColorToBrushCategory(h)] += 1;
    }
    return counts;
  }, [highlights]);

  const sortedHighlightsForMatch = useMemo(() => {
    return [...highlights]
      .filter((h) => h.text && h.text.trim().length >= 2)
      .sort((a, b) => b.text.length - a.text.length);
  }, [highlights]);

  const handleMouseUpOnCanvas = () => {
    if (!doc || !activeBrush || showingPreFilled) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const selectedText = cleanVietnameseDiacritics(sel.toString()).trim();
    if (selectedText.length < 2 || selectedText.length > 260) return;

    const container = canvasRef.current;
    if (!container || !sel.anchorNode || !container.contains(sel.anchorNode)) return;

    const anchorText = sel.anchorNode.textContent || '';
    const idx = anchorText.indexOf(selectedText);
    const contextExcerpt =
      idx >= 0
        ? anchorText.slice(Math.max(0, idx - 45), Math.min(anchorText.length, idx + selectedText.length + 45)).trim()
        : anchorText.slice(0, 120).trim();

    const inferred = inferDefaultFieldForSelection(selectedText, activeBrush);
    setPendingSelection({
      text: selectedText,
      contextExcerpt,
      brushCategory: activeBrush,
      fieldKey: inferred.fieldKey || 'customField',
      fieldLabel: inferred.fieldLabel || 'Trường đánh dấu',
    });
    setEditingHighlightId(null);
  };

  const renderHighlightedSegment = (segmentText: string): React.ReactNode => {
    if (!segmentText) return null;

    if (showingPreFilled && doc?.autoFillPreview?.length) {
      // Đánh dấu nổi bật các giá trị vừa tự điền ở chế độ Xem trước đã tự điền
      const filledMatches = [...doc.autoFillPreview]
        .filter((p) => p.newText && p.newText.length >= 2)
        .sort((a, b) => b.newText.length - a.newText.length);
      type Range = { start: number; end: number; label: string };
      const ranges: Range[] = [];
      for (const m of filledMatches) {
        let pos = segmentText.indexOf(m.newText);
        while (pos !== -1) {
          const overlaps = ranges.some((r) => pos < r.end && pos + m.newText.length > r.start);
          if (!overlaps) {
            ranges.push({ start: pos, end: pos + m.newText.length, label: m.label });
          }
          pos = segmentText.indexOf(m.newText, pos + m.newText.length);
        }
      }
      if (ranges.length === 0) return segmentText;
      ranges.sort((a, b) => a.start - b.start);
      const out: React.ReactNode[] = [];
      let cursor = 0;
      ranges.forEach((r, idx) => {
        if (r.start > cursor) out.push(segmentText.slice(cursor, r.start));
        out.push(
          <mark
            key={`pf-${idx}-${r.start}`}
            title={`Đã tự điền: ${r.label}`}
            className="bg-sky-100 text-sky-950 border-b-2 border-sky-500 rounded-xs px-1 py-0.5 font-medium"
          >
            {segmentText.slice(r.start, r.end)}
          </mark>
        );
        cursor = r.end;
      });
      if (cursor < segmentText.length) out.push(segmentText.slice(cursor));
      return out;
    }

    if (sortedHighlightsForMatch.length === 0) return segmentText;

    type MatchRange = {
      start: number;
      end: number;
      span: AiTrainingHighlightSpan;
      cat: AiTrainingHighlightBrushCategory;
    };
    const ranges: MatchRange[] = [];

    for (const hl of sortedHighlightsForMatch) {
      const needle = hl.text.trim();
      let pos = segmentText.indexOf(needle);
      while (pos !== -1) {
        const overlaps = ranges.some((r) => pos < r.end && pos + needle.length > r.start);
        if (!overlaps) {
          ranges.push({
            start: pos,
            end: pos + needle.length,
            span: hl,
            cat: mapColorToBrushCategory(hl),
          });
        }
        pos = segmentText.indexOf(needle, pos + needle.length);
      }
    }

    if (ranges.length === 0) return segmentText;
    ranges.sort((a, b) => a.start - b.start);

    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    ranges.forEach((r, idx) => {
      if (r.start > cursor) {
        nodes.push(segmentText.slice(cursor, r.start));
      }
      const st = BRUSH_STYLE[r.cat];
      nodes.push(
        <mark
          key={`${r.span.id}-${idx}`}
          onClick={(e) => {
            e.stopPropagation();
            setEditingHighlightId(r.span.id);
            setPendingSelection(null);
          }}
          title={`${AI_TRAINING_BRUSH_META[r.cat].shortLabel} · ${r.span.fieldLabel || r.span.text}`}
          className={st.markClass}
        >
          {segmentText.slice(r.start, r.end)}
          {r.span.fieldLabel && (
            <span
              className={`ml-1 inline-block text-[10px] font-semibold px-1 py-0 rounded select-none align-baseline ${st.tagClass}`}
            >
              {r.span.fieldLabel}
            </span>
          )}
        </mark>
      );
      cursor = r.end;
    });
    if (cursor < segmentText.length) {
      nodes.push(segmentText.slice(cursor));
    }
    return nodes;
  };

  if (!doc) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl min-h-[580px] flex flex-col items-center justify-center p-10 text-center">
        <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 mb-4">
          <FileText className="w-6 h-6" />
        </div>
        <h3 className="text-base font-semibold text-slate-900 mb-1.5">
          Trình Xem Biểu Mẫu & Đánh Dấu 3 Màu
        </h3>
        <p className="text-sm text-slate-500 max-w-md leading-relaxed">
          Tải lên <span className="font-medium text-slate-700">Hợp đồng mẫu</span>,{' '}
          <span className="font-medium text-slate-700">Hồ sơ nguồn</span> hoặc chọn bất kỳ biểu mẫu
          nào ở cột bên trái để hiển thị toàn văn bản, bảng biểu và bôi màu quy tắc trực tiếp tại đây.
        </p>
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-xl w-full text-left text-xs">
          {(
            ['CLIENT_PENDING', 'SOURCE_AUTO_FILL', 'APPENDIX_INSERT'] as AiTrainingHighlightBrushCategory[]
          ).map((cat) => (
            <div key={cat} className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800 mb-1">
                <span className={`w-2.5 h-2.5 rounded-full ${BRUSH_STYLE[cat].dotClass}`} />
                <span>{AI_TRAINING_BRUSH_META[cat].shortLabel}</span>
              </div>
              <p className="text-slate-500 leading-snug">{AI_TRAINING_BRUSH_META[cat].description}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const nextLanguageCycle: Record<AiTrainingLanguage, AiTrainingLanguage> = {
    VN: 'EN',
    EN: 'BILINGUAL',
    BILINGUAL: 'VN',
  };
  const currentLang: AiTrainingLanguage = doc.language || 'VN';

  return (
    <div className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
      {/* Document Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
            {doc.fileFormat === 'xlsx' ? (
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            ) : (
              <FileText className="w-4 h-4 text-slate-700" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 truncate">{doc.fileName}</h3>
              {doc.parseStatus === 'PARSING' && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-500 truncate">
              {ROLE_LABELS[doc.docRole || ''] || 'Tài liệu mẫu'}
              {doc.requiredDocTitle ? ` · ${doc.requiredDocTitle}` : ''}
              {doc.contractOwnerType
                ? ` · ${doc.contractOwnerType === 'CLIENT' ? 'Mẫu Chủ đầu tư' : 'Mẫu Nikkoh'}`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasPreFilled && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('TEMPLATE')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  !showingPreFilled
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Mẫu & Highlight
              </button>
              <button
                type="button"
                onClick={() => setViewMode('PREFILLED')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors inline-flex items-center gap-1 ${
                  showingPreFilled
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="w-3 h-3" />
                Đã tự điền ({doc.autoFillPreview?.length})
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onChangeLanguage(nextLanguageCycle[currentLang])}
            title="Nhấn để chuyển ngôn ngữ tài liệu (VN / EN / Song ngữ)"
            className="px-2.5 py-1 text-xs font-semibold rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
          >
            {LANG_LABEL[currentLang]}
          </button>

          {onRescanDoc && (
            <button
              type="button"
              disabled={rescanning}
              onClick={onRescanDoc}
              title="Quét lại tài liệu bằng AI"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {rescanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Quét lại
            </button>
          )}
        </div>
      </div>

      {/* 3-Color Highlight Brush Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-slate-500 mr-1 inline-flex items-center gap-1">
            <Highlighter className="w-3.5 h-3.5" />
            Bút Highlight:
          </span>
          {(
            ['CLIENT_PENDING', 'SOURCE_AUTO_FILL', 'APPENDIX_INSERT'] as AiTrainingHighlightBrushCategory[]
          ).map((cat) => {
            const isActive = activeBrush === cat;
            const st = BRUSH_STYLE[cat];
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  onChangeBrush(isActive ? null : cat);
                  setPendingSelection(null);
                  if (showingPreFilled) setViewMode('TEMPLATE');
                }}
                title={AI_TRAINING_BRUSH_META[cat].description}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-all ${
                  isActive ? st.buttonActive : st.buttonIdle
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${isActive ? 'bg-white' : st.dotClass}`}
                />
                <span>{AI_TRAINING_BRUSH_META[cat].shortLabel}</span>
                <span className="tabular-nums opacity-75">({highlightCounts[cat]})</span>
              </button>
            );
          })}
          {activeBrush && (
            <button
              type="button"
              onClick={() => {
                onChangeBrush(null);
                setPendingSelection(null);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-slate-800"
            >
              <Eraser className="w-3.5 h-3.5" />
              Tắt bút
            </button>
          )}
        </div>

        <span className="text-[11px] text-slate-500">
          {activeBrush
            ? 'Bôi đen trực tiếp chữ hoặc ô bảng bên dưới để đánh dấu'
            : 'Chọn 1 màu bút để bôi đen thêm quy tắc, hoặc nhấn vào vùng đã tô màu để sửa'}
        </span>
      </div>

      {/* Pending Selection Confirmation Strip */}
      {pendingSelection && (
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-800">Gắn nhãn vùng vừa chọn:</span>
          <code className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-900 max-w-[240px] truncate">
            {pendingSelection.text}
          </code>
          <select
            value={pendingSelection.fieldKey}
            onChange={(e) => {
              const chosenKey = e.target.value;
              const opt = BRUSH_PRESET_FIELDS[pendingSelection.brushCategory].find(
                (o) => o.key === chosenKey
              );
              setPendingSelection((prev) =>
                prev
                  ? {
                      ...prev,
                      fieldKey: chosenKey,
                      fieldLabel: opt ? opt.label : prev.fieldLabel,
                    }
                  : null
              );
            }}
            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-800"
          >
            {BRUSH_PRESET_FIELDS[pendingSelection.brushCategory].map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={pendingSelection.fieldLabel}
            onChange={(e) =>
              setPendingSelection((prev) =>
                prev ? { ...prev, fieldLabel: e.target.value } : null
              )
            }
            placeholder="Tên nhãn hiển thị..."
            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-800 min-w-[160px]"
          />
          <button
            type="button"
            onClick={() => {
              onAddHighlight(pendingSelection);
              setPendingSelection(null);
              window.getSelection()?.removeAllRanges();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-medium hover:bg-slate-800"
          >
            <Check className="w-3.5 h-3.5" />
            Gắn Highlight
          </button>
          <button
            type="button"
            onClick={() => setPendingSelection(null)}
            className="p-1 text-slate-500 hover:text-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Existing Highlight Inline Inspector */}
      {editingHighlight && (
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-800">Đang chọn vùng:</span>
          <code className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-900 max-w-[200px] truncate">
            {editingHighlight.text}
          </code>
          <div className="inline-flex items-center gap-1">
            {(
              ['CLIENT_PENDING', 'SOURCE_AUTO_FILL', 'APPENDIX_INSERT'] as AiTrainingHighlightBrushCategory[]
            ).map((cat) => {
              const currentCat = mapColorToBrushCategory(editingHighlight);
              const active = currentCat === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() =>
                    onUpdateHighlight(editingHighlight.id, {
                      brushCategory: cat,
                      color:
                        cat === 'CLIENT_PENDING'
                          ? 'green'
                          : cat === 'APPENDIX_INSERT'
                          ? 'purple'
                          : 'yellow',
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                    active ? BRUSH_STYLE[cat].buttonActive : BRUSH_STYLE[cat].buttonIdle
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      active ? 'bg-white' : BRUSH_STYLE[cat].dotClass
                    }`}
                  />
                  {cat === 'CLIENT_PENDING'
                    ? 'Xanh lá'
                    : cat === 'SOURCE_AUTO_FILL'
                    ? 'Vàng'
                    : 'Tím'}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={editingHighlight.fieldLabel || ''}
            onChange={(e) =>
              onUpdateHighlight(editingHighlight.id, { fieldLabel: e.target.value })
            }
            placeholder="Nhãn trường..."
            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-800 min-w-[150px]"
          />
          <button
            type="button"
            onClick={() => {
              onDeleteHighlight(editingHighlight.id);
              setEditingHighlightId(null);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Gỡ
          </button>
          <button
            type="button"
            onClick={() => setEditingHighlightId(null)}
            className="p-1 text-slate-500 hover:text-slate-800 ml-auto"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* AI Summary / Pre-fill Strip */}
      {(doc.aiSummary || (showingPreFilled && doc.autoFillPreview?.length)) && (
        <div className="px-4 py-2 border-b border-slate-200 bg-slate-50/50 text-xs text-slate-700 flex items-start gap-2">
          <Sparkles className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            {showingPreFilled ? (
              <span>
                Đang hiển thị bản đã tự động điền{' '}
                <strong className="font-semibold text-sky-800">
                  {doc.autoFillPreview?.length} vị trí
                </strong>{' '}
                từ Hợp đồng, Báo giá BOQ, Quyết toán & Thông tin đối tác.
              </span>
            ) : (
              <span>{doc.aiSummary}</span>
            )}
          </div>
        </div>
      )}

      {/* Document Viewport Canvas */}
      <div
        ref={canvasRef}
        onMouseUp={handleMouseUpOnCanvas}
        className={`flex-1 min-h-[500px] max-h-[68vh] overflow-y-auto px-6 py-5 bg-white text-slate-800 ${
          activeBrush && !showingPreFilled ? 'cursor-text selection:bg-slate-200' : ''
        }`}
      >
        {doc.parseError && !displayText.trim() ? (
          <div className="border border-rose-200 bg-rose-50 rounded-lg p-4 text-sm text-rose-800">
            {doc.parseError}
          </div>
        ) : !displayText.trim() ? (
          <div className="text-sm text-slate-400 italic py-12 text-center">
            {doc.parseStatus === 'PARSING'
              ? 'Đang giải mã văn bản và bảng biểu...'
              : 'Chưa có nội dung văn bản trích xuất cho tệp này.'}
          </div>
        ) : (
          <div className="space-y-3 text-[14.5px] leading-7">
            {blocks.map((block, bIdx) => {
              if (block.type === 'table') {
                return (
                  <div
                    key={`tbl-${bIdx}`}
                    className="overflow-x-auto border border-slate-200 rounded-lg my-3"
                  >
                    <table className="w-full text-xs text-left border-collapse">
                      <tbody>
                        {block.rows.map((row, rIdx) => (
                          <tr
                            key={`r-${rIdx}`}
                            className={
                              rIdx === 0
                                ? 'bg-slate-100/90 font-semibold text-slate-900 border-b border-slate-200'
                                : 'border-b border-slate-100 last:border-b-0 hover:bg-slate-50/70'
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={`c-${cIdx}`}
                                className="px-2.5 py-2 border-r border-slate-200 last:border-r-0 align-top whitespace-pre-wrap"
                              >
                                {renderHighlightedSegment(cell)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }

              const isHeading =
                block.text.trim().length <= 100 &&
                (/^ĐIỀU\s+\d+/i.test(block.text.trim()) ||
                  /^ARTICLE\s+\d+/i.test(block.text.trim()) ||
                  /^PHỤ\s*LỤC/i.test(block.text.trim()) ||
                  block.text.trim() === block.text.trim().toUpperCase());

              return (
                <p
                  key={`p-${bIdx}`}
                  className={
                    isHeading
                      ? 'font-semibold text-slate-950 pt-1.5 whitespace-pre-wrap'
                      : 'text-slate-800 whitespace-pre-wrap'
                  }
                >
                  {renderHighlightedSegment(block.text)}
                </p>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Highlight Legend Strip */}
      <div className="px-4 py-2 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Chờ CĐT: <strong className="tabular-nums text-slate-900">{highlightCounts.CLIENT_PENDING}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            Từ nguồn: <strong className="tabular-nums text-slate-900">{highlightCounts.SOURCE_AUTO_FILL}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-violet-600" />
            Chèn Phụ lục: <strong className="tabular-nums text-slate-900">{highlightCounts.APPENDIX_INSERT}</strong>
          </span>
        </div>
        <span className="text-[11px] text-slate-500">
          Tổng {highlights.length} vùng đánh dấu trên tệp này
        </span>
      </div>
    </div>
  );
};
