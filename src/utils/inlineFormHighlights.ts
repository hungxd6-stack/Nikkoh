import {
  InlineHighlightKind,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
} from '../types/nikkoh';

const MISSING_HINT_RE =
  /(thiếu|trống|chưa điền|chưa có|bỏ trống|biến mẫu|placeholder|\{\{|\.\.\.|___|\[.+\])/i;

const BLANK_TOKEN_RE = /(\{\{[A-Za-z0-9_]+\}\}|\[[^\[\]\n]{2,45}\]|\.{4,}|_{4,})/g;

function inferIssueKind(
  group: 'spelling' | 'format' | 'mismatch',
  issue: StageFormCheckIssue
): InlineHighlightKind {
  if (
    issue.kind === 'missing' ||
    issue.kind === 'mismatch' ||
    issue.kind === 'auto_filled'
  ) {
    return issue.kind;
  }
  if (group === 'mismatch') return 'mismatch';
  const combined = `${issue.location} ${issue.excerpt} ${issue.suggestion}`;
  if (MISSING_HINT_RE.test(combined)) return 'missing';
  return 'mismatch';
}

/**
 * Gộp các nhóm lỗi AI và phát hiện thêm các ô trống còn sót ({{...}}, [...], ...., ____)
 * thành danh sách thống nhất để tô sáng trực tiếp trên bản xem trước biểu mẫu.
 */
export function buildInlineHighlightIssues(
  content: string,
  spellingErrors: StageFormCheckIssue[] = [],
  formatErrors: StageFormCheckIssue[] = [],
  mismatchErrors: StageFormCheckIssue[] = []
): StageFormCheckIssue[] {
  const result: StageFormCheckIssue[] = [];
  const seenSignatures = new Set<string>();

  const pushIssue = (group: 'spelling' | 'format' | 'mismatch', raw: StageFormCheckIssue, idx: number) => {
    const excerpt = (raw.excerpt || raw.originalSnippet || '').trim();
    const location = (raw.location || 'Nội dung').trim();
    const suggestion = (raw.suggestion || '').trim();
    if (!excerpt && !suggestion) return;
    const sig = `${location.toLowerCase()}::${excerpt.toLowerCase()}`;
    if (seenSignatures.has(sig)) return;
    seenSignatures.add(sig);

    const inferredKind = inferIssueKind(group, raw);
    result.push({
      id: raw.id || `hl-${group}-${idx}-${Date.now()}`,
      kind: inferredKind,
      location,
      excerpt,
      originalSnippet: raw.originalSnippet || excerpt,
      exactErrorPhrase: raw.exactErrorPhrase?.trim() || undefined,
      suggestedReplacement: raw.suggestedReplacement?.trim() || undefined,
      suggestion,
      status: raw.status ?? (inferredKind === 'auto_filled' ? 'fixed' : 'pending'),
      fixedValue: raw.fixedValue,
      resolvedAt: raw.resolvedAt,
      resolvedByName: raw.resolvedByName,
    });
  };

  mismatchErrors.forEach((it, idx) => pushIssue('mismatch', it, idx));
  spellingErrors.forEach((it, idx) => pushIssue('spelling', it, idx));
  formatErrors.forEach((it, idx) => pushIssue('format', it, idx));

  // Tự động quét thêm các ký hiệu chỗ trống rõ ràng trong nội dung nếu AI chưa liệt kê
  if (content) {
    let match: RegExpExecArray | null;
    let blankIdx = 0;
    const re = new RegExp(BLANK_TOKEN_RE.source, 'g');
    while ((match = re.exec(content)) !== null) {
      const token = match[0];
      const alreadyCovered = result.some(
        (item) =>
          item.excerpt &&
          (item.excerpt.includes(token) || token.includes(item.excerpt))
      );
      if (!alreadyCovered) {
        result.push({
          id: `hl-blank-${blankIdx++}-${match.index}`,
          kind: 'missing',
          location: 'Ô thông tin còn trống',
          excerpt: token,
          suggestion: 'Điền thông tin thực tế tương ứng vào vị trí này',
          status: 'pending',
        });
      }
      if (blankIdx >= 25) break;
    }
  }

  return result;
}

/**
 * Lấy danh sách highlight hiện hành của 1 biểu mẫu (tương thích ngược với dữ liệu cũ đã lưu trên Supabase).
 */
export function resolveFormInlineIssues(form: ProjectPaymentStageForm | null | undefined): StageFormCheckIssue[] {
  if (!form) return [];
  if (Array.isArray(form.inlineIssues)) {
    return form.inlineIssues;
  }
  const hasLegacyErrors =
    (form.spellingErrors?.length ?? 0) > 0 ||
    (form.formatErrors?.length ?? 0) > 0 ||
    (form.mismatchErrors?.length ?? 0) > 0;
  if (!hasLegacyErrors) return [];
  return buildInlineHighlightIssues(
    form.content || '',
    form.spellingErrors,
    form.formatErrors,
    form.mismatchErrors
  );
}

export function countPendingInlineIssues(issues: StageFormCheckIssue[]): number {
  return issues.filter(
    (it) => it.kind !== 'auto_filled' && (it.status ?? 'pending') === 'pending'
  ).length;
}

export interface DocumentHighlightSegment {
  type: 'text' | 'highlight';
  text: string;
  issue?: StageFormCheckIssue;
}

/**
 * Tìm vị trí chuỗi bỏ qua khoảng trắng thừa, tab, xuống dòng (\s+) và ánh xạ ngược về chỉ số gốc trên `haystack`.
 */
export function findFlexibleSnippetRange(
  haystack: string,
  needle: string,
  isOverlapping?: (start: number, end: number) => boolean
): { start: number; end: number } | null {
  const clean = (needle || '').trim();
  if (!haystack || !clean || clean.length < 2) return null;

  // 1. Khớp chính xác nguyên văn
  let pos = 0;
  while (pos <= haystack.length) {
    const idx = haystack.indexOf(clean, pos);
    if (idx === -1) break;
    const end = idx + clean.length;
    if (!isOverlapping || !isOverlapping(idx, end)) return { start: idx, end };
    pos = idx + 1;
  }

  // 2. Khớp không phân biệt hoa/thường
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = clean.toLowerCase();
  pos = 0;
  while (pos <= lowerHaystack.length) {
    const idx = lowerHaystack.indexOf(lowerNeedle, pos);
    if (idx === -1) break;
    const end = idx + lowerNeedle.length;
    if (!isOverlapping || !isOverlapping(idx, end)) return { start: idx, end };
    pos = idx + 1;
  }

  // 3. Khớp linh hoạt bỏ qua khoảng trắng thừa / xuống dòng / tab
  const normChars: string[] = [];
  const origIndices: number[] = [];
  let prevWasSpace = false;
  for (let i = 0; i < haystack.length; i++) {
    const ch = haystack[i];
    if (/\s/.test(ch)) {
      if (!prevWasSpace && normChars.length > 0) {
        normChars.push(' ');
        origIndices.push(i);
        prevWasSpace = true;
      }
    } else {
      normChars.push(ch.toLowerCase());
      origIndices.push(i);
      prevWasSpace = false;
    }
  }
  const normHaystack = normChars.join('');
  const normNeedle = clean.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!normNeedle || normNeedle.length < 2) return null;

  pos = 0;
  while (pos <= normHaystack.length) {
    const idx = normHaystack.indexOf(normNeedle, pos);
    if (idx === -1) break;
    const startOrig = origIndices[idx];
    const lastNormIdx = idx + normNeedle.length - 1;
    const endOrig = (origIndices[lastNormIdx] ?? startOrig) + 1;
    if (!isOverlapping || !isOverlapping(startOrig, endOrig)) {
      return { start: startOrig, end: endOrig };
    }
    pos = idx + 1;
  }

  return null;
}

/**
 * Tìm vị trí chuỗi tương ứng với từng highlight trong toàn văn biểu mẫu
 * để tô sáng trực tiếp tại chỗ (inline). Hỗ trợ khớp linh hoạt bỏ qua khoảng trắng thừa / xuống dòng.
 */
export function segmentDocumentWithHighlights(
  content: string,
  issues: StageFormCheckIssue[]
): {
  segments: DocumentHighlightSegment[];
  unmatchedIssues: StageFormCheckIssue[];
} {
  if (!content) {
    return { segments: [], unmatchedIssues: issues };
  }

  interface MatchSpan {
    start: number;
    end: number;
    issue: StageFormCheckIssue;
  }

  const spans: MatchSpan[] = [];
  const unmatchedIssues: StageFormCheckIssue[] = [];

  const overlapsExisting = (start: number, end: number) =>
    spans.some((s) => start < s.end && end > s.start);

  for (const issue of issues) {
    // Ưu tiên tìm theo: fixedValue (nếu đã sửa/auto_filled) -> exactErrorPhrase -> excerpt -> originalSnippet
    const candidates: string[] = [];
    if ((issue.status === 'fixed' || issue.kind === 'auto_filled') && issue.fixedValue) {
      candidates.push(issue.fixedValue);
    }
    if (issue.exactErrorPhrase) candidates.push(issue.exactErrorPhrase);
    if (issue.excerpt) candidates.push(issue.excerpt);
    if (issue.originalSnippet && issue.originalSnippet !== issue.excerpt) {
      candidates.push(issue.originalSnippet);
    }

    let found: { start: number; end: number } | null = null;
    for (const target of candidates) {
      found = findFlexibleSnippetRange(content, target, overlapsExisting);
      if (found) break;
    }

    if (found) {
      spans.push({ start: found.start, end: found.end, issue });
    } else {
      unmatchedIssues.push(issue);
    }
  }

  spans.sort((a, b) => a.start - b.start);

  const segments: DocumentHighlightSegment[] = [];
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start > cursor) {
      segments.push({ type: 'text', text: content.slice(cursor, sp.start) });
    }
    segments.push({
      type: 'highlight',
      text: content.slice(sp.start, sp.end),
      issue: sp.issue,
    });
    cursor = sp.end;
  }
  if (cursor < content.length) {
    segments.push({ type: 'text', text: content.slice(cursor) });
  }

  return { segments, unmatchedIssues };
}

/**
 * Thay thế trực tiếp ĐÚNG cụm từ bị lỗi (`exactErrorPhrase` hoặc `excerpt`) tại vị trí highlight,
 * giữ nguyên 100% câu chữ xung quanh và đánh dấu "✓ Đã khớp".
 */
export function applyInlineIssueFix(params: {
  content: string;
  issues: StageFormCheckIssue[];
  issueId: string;
  newValue: string;
  actorName: string;
}): {
  content: string;
  issues: StageFormCheckIssue[];
  remainingCount: number;
  allResolved: boolean;
  replacedOldText?: string;
} {
  const { content, issues, issueId, actorName } = params;
  const cleanValue = params.newValue.trim();
  const target = issues.find((it) => it.id === issueId);
  if (!target || !cleanValue) {
    const remaining = countPendingInlineIssues(issues);
    return { content, issues, remainingCount: remaining, allResolved: remaining === 0 };
  }

  let nextContent = content;
  let replacedOldText = '';

  // Ưu tiên thay đúng cụm từ bị lỗi (exactErrorPhrase) bên trong phạm vi đoạn excerpt để giữ nguyên câu chữ xung quanh
  const exactPhrase = (target.exactErrorPhrase || '').trim();
  const snippetNeedle = (
    target.status === 'fixed' && target.fixedValue
      ? target.fixedValue
      : target.excerpt || target.originalSnippet || ''
  ).trim();

  if (exactPhrase) {
    // Nếu có snippet bao quanh, ưu tiên tìm đúng exactPhrase trong phạm vi snippet đó trước
    const snippetRange = snippetNeedle
      ? findFlexibleSnippetRange(nextContent, snippetNeedle)
      : null;
    if (snippetRange) {
      const snippetSlice = nextContent.slice(snippetRange.start, snippetRange.end);
      const innerRange = findFlexibleSnippetRange(snippetSlice, exactPhrase);
      if (innerRange) {
        const absStart = snippetRange.start + innerRange.start;
        const absEnd = snippetRange.start + innerRange.end;
        replacedOldText = nextContent.slice(absStart, absEnd);
        nextContent =
          nextContent.slice(0, absStart) + cleanValue + nextContent.slice(absEnd);
      }
    }
    if (!replacedOldText) {
      const directExactRange = findFlexibleSnippetRange(nextContent, exactPhrase);
      if (directExactRange) {
        replacedOldText = nextContent.slice(directExactRange.start, directExactRange.end);
        nextContent =
          nextContent.slice(0, directExactRange.start) +
          cleanValue +
          nextContent.slice(directExactRange.end);
      }
    }
  }

  if (!replacedOldText && snippetNeedle) {
    const flexRange = findFlexibleSnippetRange(nextContent, snippetNeedle);
    if (flexRange) {
      replacedOldText = nextContent.slice(flexRange.start, flexRange.end);
      nextContent =
        nextContent.slice(0, flexRange.start) + cleanValue + nextContent.slice(flexRange.end);
    } else if (nextContent.trim()) {
      nextContent = `${nextContent.trimEnd()}\n${target.location}: ${cleanValue}`;
    } else {
      nextContent = cleanValue;
    }
  } else if (!replacedOldText) {
    if (nextContent.trim()) {
      nextContent = `${nextContent.trimEnd()}\n${target.location}: ${cleanValue}`;
    } else {
      nextContent = cleanValue;
    }
  }

  const nowIso = new Date().toISOString();
  const nextIssues = issues.map((it) =>
    it.id === issueId
      ? {
          ...it,
          status: 'fixed' as const,
          fixedValue: cleanValue,
          resolvedAt: nowIso,
          resolvedByName: actorName,
        }
      : it
  );
  const remainingCount = countPendingInlineIssues(nextIssues);
  return {
    content: nextContent,
    issues: nextIssues,
    remainingCount,
    allResolved: remainingCount === 0,
    replacedOldText: replacedOldText || exactPhrase || snippetNeedle,
  };
}

/**
 * Đánh dấu 1 vị trí highlight là "✓ Giữ nguyên (Hợp lệ)" để tắt tô sáng và giảm bộ đếm chờ xử lý đi 1.
 */
export function confirmInlineIssueValid(params: {
  issues: StageFormCheckIssue[];
  issueId: string;
  actorName: string;
}): {
  issues: StageFormCheckIssue[];
  remainingCount: number;
  allResolved: boolean;
} {
  const nowIso = new Date().toISOString();
  const nextIssues = params.issues.map((it) =>
    it.id === params.issueId
      ? {
          ...it,
          status: 'confirmed_valid' as const,
          resolvedAt: nowIso,
          resolvedByName: params.actorName,
        }
      : it
  );
  const remainingCount = countPendingInlineIssues(nextIssues);
  return {
    issues: nextIssues,
    remainingCount,
    allResolved: remainingCount === 0,
  };
}

/**
 * Chọn mẫu lưu ngầm khớp nhất của Chủ đầu tư theo tên đầu mục giấy tờ hiện tại.
 */
export function findBestMatchingClientTemplate(
  formTitle: string,
  templates: ProjectDocumentTemplate[]
): ProjectDocumentTemplate | null {
  if (templates.length === 0) return null;
  const norm = (s: string) =>
    (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const targetWords = new Set(norm(formTitle).split(' ').filter((w) => w.length > 1));
  let best: ProjectDocumentTemplate = templates[0];
  let bestScore = -1;

  for (const tpl of templates) {
    const words = norm(tpl.title).split(' ').filter((w) => w.length > 1);
    let score = 0;
    for (const w of words) {
      if (targetWords.has(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }
  return best;
}

const TEMPLATE_STOP_WORDS = new Set([
  'mau',
  'bieu',
  'giay',
  'ban',
  'ho',
  'so',
  'dot',
  'hop',
  'dong',
  'gia',
  'tri',
  'tong',
  'cong',
  'trinh',
  'cua',
  'theo',
  'cho',
  'cac',
  'voi',
  'and',
  'for',
  'the',
]);

function normalizeDocTypeSlug(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

function inferDocIntentBucket(normText: string): string {
  if (/hoa\s*don|gtgt|vat|invoice/.test(normText)) return 'INVOICE';
  if (/thanh\s*ly|liquidation/.test(normText)) return 'LIQUIDATION';
  if (/quyet\s*toan|settlement/.test(normText)) return 'SETTLEMENT';
  if (/phu\s*luc|addendum|phat\s*sinh/.test(normText)) return 'ADDENDUM';
  if (/ban\s*giao|handover/.test(normText)) return 'HANDOVER';
  if (/nghiem\s*thu|acceptance|khoi\s*luong/.test(normText)) return 'ACCEPTANCE';
  if (/tam\s*ung|advance/.test(normText)) return 'ADVANCE';
  if (/cong\s*van|de\s*nghi\s*thanh\s*toan|dntt|payment\s*request/.test(normText)) {
    return 'PAYMENT_REQ';
  }
  if (/bao\s*lanh|guarantee/.test(normText)) return 'GUARANTEE';
  return 'OTHER';
}

/**
 * Khớp CHẶT mẫu trong Kho CĐT cho từng đầu mục giấy tờ: chỉ trả về mẫu khi thực sự trùng loại giấy tờ
 * (không bao giờ gán nhầm Hợp đồng mẫu sang Đề nghị thanh toán hay Hóa đơn).
 */
export function findStrictMatchingClientTemplate(
  formTitle: string,
  templates: ProjectDocumentTemplate[],
  phase?: 'STAGE_2' | 'STAGE_3'
): ProjectDocumentTemplate | null {
  if (!formTitle || templates.length === 0) return null;
  const targetNorm = normalizeDocTypeSlug(formTitle);
  const targetBucket = inferDocIntentBucket(targetNorm);
  const targetTokens = new Set(
    targetNorm
      .split(' ')
      .filter((w) => w.length > 1 && !TEMPLATE_STOP_WORDS.has(w))
  );

  let best: ProjectDocumentTemplate | null = null;
  let bestScore = 0;

  for (const tpl of templates) {
    if (phase && tpl.phase !== phase && tpl.phase !== 'BOTH') continue;
    // Bỏ qua file Hợp đồng chính khi đang tìm mẫu giấy tờ thanh quyết toán (trừ phụ lục)
    const tplNorm = normalizeDocTypeSlug(`${tpl.title} ${tpl.fileName || ''}`);
    if (
      targetBucket !== 'ADDENDUM' &&
      (/^(hop dong|contract)\b/.test(tplNorm) || /\bhop dong mau\b/.test(tplNorm)) &&
      !/phu luc|de nghi|nghiem thu|quyet toan|thanh ly/.test(tplNorm)
    ) {
      continue;
    }

    const tplBucket = inferDocIntentBucket(tplNorm);
    if (targetBucket !== 'OTHER' && tplBucket !== 'OTHER' && targetBucket !== tplBucket) {
      continue;
    }

    const tplTokens = tplNorm
      .split(' ')
      .filter((w) => w.length > 1 && !TEMPLATE_STOP_WORDS.has(w));
    let overlap = 0;
    for (const w of tplTokens) {
      if (targetTokens.has(w)) overlap += 1;
    }
    const bucketBonus = targetBucket !== 'OTHER' && targetBucket === tplBucket ? 2 : 0;
    const score = overlap + bucketBonus;
    if (score >= 2 && score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  return best;
}

/**
 * Xây dựng cặp thay thế có ĐẦY ĐỦ NGỮ CẢNH (ví dụ "Công ty TNHH SJC Việt Nam" -> "Công ty TNHH SCJ Việt Nam")
 * để tuyệt đối không thay nhầm từ ngắn hoặc cụm chung chung (như "Đại diện", "SJC") sang khung chữ ký Bên B.
 */
export function buildContextualReplacementPair(
  documentText: string,
  oldExcerpt: string,
  newValue: string
): { oldText: string; newText: string } | null {
  const oldTrim = (oldExcerpt || '').trim();
  const newTrim = (newValue || '').trim();
  if (!oldTrim || !newTrim || oldTrim === newTrim) return null;

  // Nếu bản thân cụm excerpt đã đủ dài và giàu ngữ cảnh (>= 18 ký tự và có >= 3 từ) -> dùng trực tiếp
  const wordCount = oldTrim.split(/\s+/).filter(Boolean).length;
  if (oldTrim.length >= 18 && wordCount >= 3) {
    return { oldText: oldTrim, newText: newTrim };
  }

  const normalizedDoc = (documentText || '').replace(/\r\n/g, '\n');
  if (!normalizedDoc) {
    return oldTrim.length >= 6 ? { oldText: oldTrim, newText: newTrim } : null;
  }

  // Tìm dòng hoặc ô bảng chứa excerpt để mở rộng ngữ cảnh xung quanh
  const lines = normalizedDoc.split('\n');
  for (const rawLine of lines) {
    const segments = rawLine.includes('|') ? rawLine.split('|') : [rawLine];
    for (const seg of segments) {
      const idx = seg.indexOf(oldTrim);
      const effectiveIdx =
        idx !== -1 ? idx : seg.toLowerCase().indexOf(oldTrim.toLowerCase());
      if (effectiveIdx === -1) continue;

      const actualOldSlice = seg.slice(effectiveIdx, effectiveIdx + oldTrim.length);
      // Mở rộng tối đa ~32 ký tự trái & ~32 ký tự phải theo ranh giới từ
      let left = Math.max(0, effectiveIdx - 32);
      while (left > 0 && !/\s/.test(seg[left - 1])) left--;
      let right = Math.min(seg.length, effectiveIdx + oldTrim.length + 32);
      while (right < seg.length && !/\s/.test(seg[right])) right++;

      const contextOld = seg.slice(left, right).trim();
      const relStart = contextOld.indexOf(actualOldSlice);
      if (relStart !== -1) {
        const contextNew =
          contextOld.slice(0, relStart) +
          newTrim +
          contextOld.slice(relStart + actualOldSlice.length);
        if (contextOld !== contextNew && contextOld.length >= oldTrim.length) {
          return { oldText: contextOld, newText: contextNew };
        }
      }
    }
  }

  return oldTrim.length >= 6 ? { oldText: oldTrim, newText: newTrim } : null;
}

/**
 * Trích xuất nhanh giá trị gợi ý sửa hợp lệ (nếu AI trả về dạng "Sửa thành: ...", "Điền: ...", hoặc nằm trong dấu ngoặc kép).
 */
export function extractQuickSuggestionValue(suggestion: string): string | null {
  const s = (suggestion || '').trim();
  if (!s) return null;
  const quoted = s.match(/["“]([^"”]{2,140})["”]/);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const colonMatch = s.match(/(?:sửa thành|điền|thay bằng|đổi thành|nên là|chính xác là)\s*:\s*(.+)$/i);
  if (colonMatch?.[1]?.trim()) return colonMatch[1].trim().replace(/[.]+$/, '').trim();
  return null;
}


