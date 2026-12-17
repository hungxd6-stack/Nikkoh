import {
  InlineHighlightKind,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
} from '../types/nikkoh';
import { normalizeForIssueMatch, normalizeVietnameseNFC } from './vietnameseNfc';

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
    const excerpt = normalizeVietnameseNFC(raw.excerpt || raw.originalSnippet || '').trim();
    const location = normalizeVietnameseNFC(raw.location || 'Nội dung').trim();
    const suggestion = normalizeVietnameseNFC(raw.suggestion || '').trim();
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
      originalSnippet: normalizeVietnameseNFC(raw.originalSnippet || excerpt).trim(),
      exactErrorPhrase: raw.exactErrorPhrase ? normalizeVietnameseNFC(raw.exactErrorPhrase).trim() : undefined,
      suggestedReplacement: raw.suggestedReplacement ? normalizeVietnameseNFC(raw.suggestedReplacement).trim() : undefined,
      suggestion,
      status: raw.status ?? (inferredKind === 'auto_filled' ? 'fixed' : 'pending'),
      fixedValue: raw.fixedValue ? normalizeVietnameseNFC(raw.fixedValue) : raw.fixedValue,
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
 * Tìm vị trí chuỗi bỏ qua khác biệt NFC/NFD, dấu tách rời, hoa/thường và khoảng trắng thừa (\s+),
 * sau đó ánh xạ ngược chính xác về chỉ số [start, end) gốc trên `haystack`.
 */
export function findFlexibleSnippetRange(
  haystack: string,
  needle: string,
  isOverlapping?: (start: number, end: number) => boolean
): { start: number; end: number } | null {
  const clean = normalizeVietnameseNFC(needle || '').trim();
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

  // 2. Khớp không phân biệt hoa/thường trực tiếp (khi cùng độ dài mã)
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = clean.toLowerCase();
  if (lowerHaystack.length === haystack.length) {
    pos = 0;
    while (pos <= lowerHaystack.length) {
      const idx = lowerHaystack.indexOf(lowerNeedle, pos);
      if (idx === -1) break;
      const end = idx + lowerNeedle.length;
      if (!isOverlapping || !isOverlapping(idx, end)) return { start: idx, end };
      pos = idx + 1;
    }
  }

  // 3. Khớp linh hoạt chuẩn hóa NFC + gom khoảng trắng thừa / tab / xuống dòng
  // Gom từng cụm ký tự cơ sở + dấu kết hợp (\u0300-\u036f hoặc dấu tách rời) để map chính xác về index gốc
  const normChars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < haystack.length; ) {
    const ch = haystack[i];
    if (/[\s\u00a0]/.test(ch)) {
      if (!prevWasSpace && normChars.length > 0) {
        normChars.push(' ');
        origStarts.push(i);
        origEnds.push(i + 1);
        prevWasSpace = true;
      }
      i++;
      continue;
    }

    const clusterStart = i;
    i++;
    // Gộp dấu kết hợp Unicode NFD đi ngay sau ký tự gốc
    while (i < haystack.length && /[\u0300-\u036f]/.test(haystack[i])) {
      i++;
    }
    // Gộp dấu tách rời dạng ` hoặc ´ ngay sau nguyên âm tiếng Việt (vd: đô`ng)
    if (
      i < haystack.length &&
      (haystack[i] === '`' || haystack[i] === '´' || haystack[i] === '˜') &&
      /[aăâeêioôơuưyAĂÂEÊIOÔƠUƯY]/.test(haystack[clusterStart])
    ) {
      i++;
    }

    const clusterNorm = normalizeVietnameseNFC(haystack.slice(clusterStart, i)).toLowerCase();
    for (let k = 0; k < clusterNorm.length; k++) {
      normChars.push(clusterNorm[k]);
      origStarts.push(clusterStart);
      origEnds.push(i);
    }
    prevWasSpace = false;
  }

  const normHaystack = normChars.join('');
  const normNeedle = normalizeForIssueMatch(clean);
  if (!normNeedle || normNeedle.length < 2) return null;

  pos = 0;
  while (pos <= normHaystack.length) {
    const idx = normHaystack.indexOf(normNeedle, pos);
    if (idx === -1) break;
    const startOrig = origStarts[idx];
    const lastNormIdx = idx + normNeedle.length - 1;
    const endOrig = origEnds[lastNormIdx] ?? startOrig + 1;
    if (!isOverlapping || !isOverlapping(startOrig, endOrig)) {
      return { start: startOrig, end: endOrig };
    }
    pos = idx + 1;
  }

  return null;
}

const STOP_KEYWORDS = new Set([
  'của', 'và', 'hoặc', 'theo', 'trong', 'cho', 'với', 'các', 'một', 'này', 'được', 'không', 'có',
  'là', 'tại', 'về', 'đến', 'từ', 'khi', 'sau', 'trước', 'bên', 'bằng', 'như', 'trên', 'dưới',
  'hợp đồng', 'điều khoản', 'nội dung', 'thông tin', 'cần rà soát', 'sai lệch', 'thiếu thông tin',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'shall', 'contract', 'agreement',
]);

/**
 * Trích xuất các từ khóa đặc trưng theo thứ tự ưu tiên từ cao xuống thấp để luôn tìm đúng vị trí lỗi:
 * 1. Cụm song ngữ/số ngày trong ngoặc (vd: `03 (five) working days`)
 * 2. Chuỗi trong ngoặc kép / nháy đơn (vd: `"35.974.800"`)
 * 3. Con số tiền / mã số thuế / ngày tháng / tỷ lệ % đặc trưng (vd: `35.974.800`, `10%`, `28/02/2026`)
 * 4. Số Điều / Khoản / Mục / Phụ lục (vd: `Điều 3.3`, `Article 4.2`)
 * 5. Cụm 4 / 3 / 2 từ liên tiếp đặc trưng cắt từ `exactErrorPhrase` / `excerpt` / `originalSnippet`.
 */
export function extractDistinctiveIssueKeywords(issue: StageFormCheckIssue): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string | null) => {
    const clean = normalizeVietnameseNFC(raw || '')
      .replace(/^["'“”‘’«»`]+|["'“”‘’«»`]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean.length < 3) return;
    const key = clean.toLowerCase();
    if (STOP_KEYWORDS.has(key) || seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const primaryPool = [
    issue.exactErrorPhrase,
    issue.excerpt,
    issue.originalSnippet,
  ]
    .filter(Boolean)
    .map((s) => normalizeVietnameseNFC(s!));

  const secondaryPool = [issue.location, issue.suggestion]
    .filter(Boolean)
    .map((s) => normalizeVietnameseNFC(s!));

  // 1. Cụm số + chữ trong ngoặc (vd: `03 (five) working days`, `05 (ba) ngày làm việc`)
  for (const src of [...primaryPool, ...secondaryPool]) {
    const bilingualMatches = src.match(
      /\b\d{1,4}\s*\([^()\n]{2,28}\)(?:\s+[a-zA-ZÀ-ỹ]{2,18}){0,3}/g
    );
    bilingualMatches?.forEach((m) => push(m));
  }

  // 2. Cụm số tiền / MST / tỷ lệ / ngày tháng đặc trưng (vd: 35.974.800, 1,250,000, 28/02/2026, 0312345678)
  for (const src of [...primaryPool, ...secondaryPool]) {
    const numMatches = src.match(
      /\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?(?:\s*(?:VND|VNĐ|USD|đ|%))?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{8,14}\b|\b\d+(?:[.,]\d+)?\s*%/gi
    );
    numMatches?.forEach((m) => push(m));
  }

  // 3. Cụm trong dấu ngoặc kép / nháy từ snippet hoặc suggestion
  for (const src of [...primaryPool, ...secondaryPool]) {
    const quotedRe = /["“«]([^"”»\n]{3,80})["”»]/g;
    let m: RegExpExecArray | null;
    while ((m = quotedRe.exec(src)) !== null) {
      push(m[1]);
    }
  }

  // 4. Trích cụm 4 -> 3 -> 2 từ đặc trưng từ chính excerpt / originalSnippet (bỏ dấu câu rìa)
  for (const src of primaryPool) {
    const cleaned = src.replace(/[|•▪]+/g, ' ').replace(/\s+/g, ' ').trim();
    const words = cleaned.split(' ').filter((w) => w.length >= 1);
    for (const win of [5, 4, 3, 2]) {
      if (words.length < win) continue;
      for (let i = 0; i <= words.length - win; i++) {
        const chunk = words.slice(i, i + win).join(' ').replace(/^[,.;:()\-–—]+|[,.;:()\-–—]+$/g, '').trim();
        if (chunk.length >= 6 && !STOP_KEYWORDS.has(chunk.toLowerCase())) {
          push(chunk);
        }
        if (out.length >= 18) break;
      }
      if (out.length >= 18) break;
    }
  }

  // 5. Số Điều / Khoản / Mục / Article / Phụ lục (dùng để định vị đúng mục nếu câu văn thay đổi nhiều)
  for (const src of [...primaryPool, ...secondaryPool]) {
    const clauseMatches = src.match(
      /\b(?:Điều|Khoản|Mục|Phụ lục|Chương|Article|Clause|Section|Appendix)\s+[0-9IVX]+(?:\.[0-9]+)*/gi
    );
    clauseMatches?.forEach((m) => push(m));
  }

  return out;
}

/**
 * Tìm chỉ số dòng khớp tốt nhất trong danh sách các dòng văn bản cho một thẻ lỗi cụ thể,
 * kết hợp khớp trực tiếp (Tier 1), từ khóa đặc trưng (Tier 2) và ngữ cảnh tiêu đề Điều/Khoản gần nhất.
 */
export function findBestIssueLineIndex(
  lines: string[],
  issue: StageFormCheckIssue
): { lineIdx: number; matchedPhrase?: string; tier: 1 | 2 | 3 | 0 } {
  if (!lines.length) return { lineIdx: -1, tier: 0 };

  const locationNorm = normalizeForIssueMatch(issue.location);
  const clauseMatch = locationNorm.match(
    /\b(?:điều|khoản|mục|phụ lục|article|clause|section)\s+([0-9ivx]+(?:\.[0-9]+)*)/i
  );
  const targetClause = clauseMatch ? clauseMatch[0] : '';

  // Xác định dòng tiêu đề chứa Điều/Khoản (nếu có) để ưu tiên các kết quả nằm trong đúng Điều đó
  let clauseStartLine = -1;
  if (targetClause) {
    clauseStartLine = lines.findIndex((ln) => {
      const lnNorm = normalizeForIssueMatch(ln);
      return lnNorm.includes(targetClause);
    });
  }

  const tier1Candidates: string[] = [];
  if ((issue.status === 'fixed' || issue.kind === 'auto_filled') && issue.fixedValue) {
    tier1Candidates.push(issue.fixedValue);
  }
  if (issue.exactErrorPhrase) tier1Candidates.push(issue.exactErrorPhrase);
  if (issue.excerpt) tier1Candidates.push(issue.excerpt);
  if (issue.originalSnippet && issue.originalSnippet !== issue.excerpt) {
    tier1Candidates.push(issue.originalSnippet);
  }

  // Tier 1: Khớp chính xác/linh hoạt trên từng dòng
  for (const cand of tier1Candidates) {
    const matchedLines: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (findFlexibleSnippetRange(lines[i], cand)) {
        matchedLines.push(i);
      }
    }
    if (matchedLines.length > 0) {
      // Nếu có nhiều dòng khớp, ưu tiên dòng nằm gần (và sau) tiêu đề Điều/Khoản nhất
      if (clauseStartLine >= 0 && matchedLines.length > 1) {
        const inClause = matchedLines.find((idx) => idx >= clauseStartLine);
        if (inClause !== undefined) {
          return { lineIdx: inClause, matchedPhrase: cand, tier: 1 };
        }
      }
      return { lineIdx: matchedLines[0], matchedPhrase: cand, tier: 1 };
    }
  }

  // Tier 1b: Khớp trải dài 2 dòng liền kề (trường hợp snippet bị xuống dòng)
  for (const cand of tier1Candidates) {
    for (let i = 0; i < lines.length - 1; i++) {
      const joinedTwo = `${lines[i]} ${lines[i + 1]}`;
      if (findFlexibleSnippetRange(joinedTwo, cand)) {
        return { lineIdx: i, matchedPhrase: cand, tier: 1 };
      }
    }
  }

  // Tier 2: Khớp theo từ khóa đặc trưng (số tiền, số ngày song ngữ, chuỗi trong ngoặc, cụm từ đặc trưng)
  const keywords = extractDistinctiveIssueKeywords(issue);
  let bestIdx = -1;
  let bestScore = 0;
  let bestPhrase: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || !ln.trim()) continue;
    let score = 0;
    let topPhrase: string | undefined;

    for (let kIdx = 0; kIdx < keywords.length; kIdx++) {
      const kw = keywords[kIdx];
      if (findFlexibleSnippetRange(ln, kw)) {
        // Từ khóa xuất hiện sớm hơn (số tiền, song ngữ, cụm dài) được điểm cao hơn
        const weight =
          /\d{1,3}[.,]\d{3}/.test(kw) || /\d+\s*\([^)]+\)/.test(kw)
            ? 30
            : Math.max(4, 20 - kIdx);
        score += weight + Math.min(kw.length, 24) * 0.25;
        if (!topPhrase) topPhrase = kw;
      }
    }

    if (score > 0 && clauseStartLine >= 0) {
      const dist = i - clauseStartLine;
      if (dist >= 0 && dist <= 35) score += 12;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
      bestPhrase = topPhrase;
    }
  }

  if (bestIdx >= 0) {
    return { lineIdx: bestIdx, matchedPhrase: bestPhrase, tier: 2 };
  }

  // Tier 3: Fallback về đúng dòng tiêu đề Điều/Khoản được nêu trong `location`
  if (clauseStartLine >= 0) {
    return { lineIdx: clauseStartLine, matchedPhrase: targetClause, tier: 3 };
  }

  return { lineIdx: -1, tier: 0 };
}

/**
 * Tìm vị trí chuỗi tương ứng với từng highlight trong toàn văn biểu mẫu
 * để tô sáng trực tiếp tại chỗ (inline). Hỗ trợ chuẩn hóa NFC & khớp từ khóa đặc trưng.
 */
export function segmentDocumentWithHighlights(
  content: string,
  issues: StageFormCheckIssue[],
  options?: { allowKeywordFallback?: boolean }
): {
  segments: DocumentHighlightSegment[];
  unmatchedIssues: StageFormCheckIssue[];
} {
  if (!content) {
    return { segments: [], unmatchedIssues: issues };
  }

  const allowKeywordFallback = options?.allowKeywordFallback ?? true;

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

    if (!found && allowKeywordFallback) {
      const keywords = extractDistinctiveIssueKeywords(issue);
      for (const kw of keywords) {
        if (kw.length < 4) continue;
        found = findFlexibleSnippetRange(content, kw, overlapsExisting);
        if (found) break;
      }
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


