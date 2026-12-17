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
  'nhưng', 'nếu', 'cần', 'phải', 'nên', 'vào', 'ra', 'lại', 'hơn', 'rất', 'cũng', 'đã', 'sẽ', 'đang',
  'hợp đồng', 'điều khoản', 'nội dung', 'thông tin', 'cần rà soát', 'sai lệch', 'thiếu thông tin',
  'bổ sung', 'kiểm tra', 'chỉnh sửa', 'xác nhận', 'ghi rõ', 'điền đầy đủ', 'theo quy định',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'shall', 'contract', 'agreement', 'must', 'should',
]);

function isBlankPlaceholderOnly(s: string): boolean {
  return /^[.\s_…\-–—\[\]()/,:;]+$/.test((s || '').trim());
}

function isBareYearOnly(s: string): boolean {
  return /^(?:19|20)\d{2}$/.test((s || '').trim());
}

function stripOuterEllipsis(s: string): string {
  return normalizeVietnameseNFC(s || '')
    .replace(/^(?:\.{2,}|…+)\s*/, '')
    .replace(/\s*(?:\.{2,}|…+)$/, '')
    .trim();
}

function tokenizeMeaningfulWords(input: string): string[] {
  const norm = normalizeForIssueMatch(input);
  if (!norm) return [];
  const rawTokens = norm
    .replace(/[^a-z0-9àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]+/g, ' ')
    .trim()
    .split(/\s+/);
  const out: string[] = [];
  for (const tk of rawTokens) {
    if (!tk || tk.length < 2) continue;
    if (STOP_KEYWORDS.has(tk)) continue;
    if (isBareYearOnly(tk)) continue;
    out.push(tk);
  }
  return out;
}

/**
 * Trích xuất các từ khóa đặc trưng theo thứ tự ưu tiên từ cao xuống thấp để luôn tìm đúng vị trí lỗi:
 * 1. Cụm song ngữ/số ngày trong ngoặc (vd: `03 (five) working days`)
 * 2. Con số tiền / mã số thuế / ngày tháng / tỷ lệ % đặc trưng (vd: `35.974.800`, `10%`, `28/02/2026` — loại bỏ năm đơn lẻ 2026)
 * 3. Chuỗi trong ngoặc kép / nháy đơn
 * 4. Cụm tiêu đề Mục / Điều / chủ đề đặc trưng từ `location` (vd: `Nội dung công việc`, `phạt trễ khai trương`)
 * 5. Cụm 5 / 4 / 3 / 2 từ đặc trưng cắt từ `exactErrorPhrase` / `excerpt` / `originalSnippet` (đã loại dấu chấm `...`)
 * 6. Số Điều / Khoản / Mục / Article / Phụ lục.
 */
export function extractDistinctiveIssueKeywords(issue: StageFormCheckIssue): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const isDateIssue = /(ngày|tháng|năm|date|hiệu lực|ký kết)/i.test(
    `${issue.location || ''} ${issue.excerpt || ''} ${issue.originalSnippet || ''}`
  );

  const push = (raw?: string | null) => {
    const clean = stripOuterEllipsis(raw || '')
      .replace(/^["'“”‘’«»`]+|["'“”‘’«»`]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean.length < 3) return;
    if (isBlankPlaceholderOnly(clean)) return;
    if (isBareYearOnly(clean) && !isDateIssue) return;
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
    .map((s) => stripOuterEllipsis(s!))
    .filter((s) => s && !isBlankPlaceholderOnly(s));

  const locationClean = normalizeVietnameseNFC(issue.location || '').trim();
  const suggestionClean = normalizeVietnameseNFC(issue.suggestion || '').trim();
  const secondaryPool = [locationClean, suggestionClean].filter(Boolean);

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

  // 4. Cụm chủ đề cụ thể ngay trong `location` (vd: "Điều 5 - Phạt trễ khai trương" -> "Phạt trễ khai trương", "Mục Nội dung công việc" -> "Nội dung công việc")
  if (locationClean) {
    const strippedLoc = locationClean
      .replace(/^(?:Mục|Phần|Điều\s+\d+(?:\.\d+)*|Khoản\s+\d+(?:\.\d+)*|Article\s+\d+(?:\.\d+)*)\s*[:.\-–—]?\s*/i, '')
      .trim();
    if (strippedLoc.length >= 4 && !STOP_KEYWORDS.has(strippedLoc.toLowerCase())) {
      push(strippedLoc);
    }
    const locParts = locationClean.split(/[-–—:/|()]/).map((p) => p.trim());
    for (const part of locParts) {
      if (part.length >= 5) push(part);
    }
  }

  // 5. Trích cụm 5 -> 4 -> 3 -> 2 từ đặc trưng từ chính excerpt / originalSnippet (đã bỏ dấu chấm rỗng)
  for (const src of primaryPool) {
    const cleaned = src.replace(/[|•▪]+/g, ' ').replace(/\s+/g, ' ').trim();
    const words = cleaned.split(' ').filter((w) => w.length >= 1 && !isBlankPlaceholderOnly(w));
    for (const win of [5, 4, 3, 2]) {
      if (words.length < win) continue;
      for (let i = 0; i <= words.length - win; i++) {
        const chunk = words
          .slice(i, i + win)
          .join(' ')
          .replace(/^[,.;:()\-–—]+|[,.;:()\-–—]+$/g, '')
          .trim();
        if (chunk.length >= 6 && !isBlankPlaceholderOnly(chunk) && !STOP_KEYWORDS.has(chunk.toLowerCase())) {
          push(chunk);
        }
        if (out.length >= 20) break;
      }
      if (out.length >= 20) break;
    }
  }

  // 6. Số Điều / Khoản / Mục / Article / Phụ lục
  for (const src of [...primaryPool, ...secondaryPool]) {
    const clauseMatches = src.match(
      /\b(?:Điều|Khoản|Mục|Phụ lục|Chương|Article|Clause|Section|Appendix)\s+[0-9IVX]+(?:\.[0-9]+)*/gi
    );
    clauseMatches?.forEach((m) => push(m));
  }

  return out;
}

/**
 * Tính điểm khớp ngữ nghĩa (word + bigram overlap) giữa một thẻ lỗi và một dòng văn bản (có tính cả ngữ cảnh dòng kề trên).
 */
function scoreSemanticLineOverlap(
  lines: string[],
  lineIdx: number,
  issueTokensWeighted: Map<string, number>,
  issueBigrams: Set<string>
): number {
  const lnTokens = tokenizeMeaningfulWords(lines[lineIdx] || '');
  if (lnTokens.length === 0) return 0;

  const lineTokenSet = new Set(lnTokens);
  let score = 0;
  for (const [tk, weight] of issueTokensWeighted.entries()) {
    if (lineTokenSet.has(tk)) {
      score += weight;
    }
  }

  // Thưởng mạnh cho cặp 2 từ liên tiếp (bigram) khớp chính xác (vd: "trễ khai", "khai trương", "nội dung", "công việc")
  for (let i = 0; i < lnTokens.length - 1; i++) {
    const bg = `${lnTokens[i]} ${lnTokens[i + 1]}`;
    if (issueBigrams.has(bg)) {
      score += 14;
    }
  }

  // Kiểm tra dòng ngay phía trên (thường là nhãn mục / tiêu đề điều khoản cho dòng dấu chấm phía dưới)
  if (lineIdx > 0) {
    const prevTokens = new Set(tokenizeMeaningfulWords(lines[lineIdx - 1] || ''));
    for (const [tk, weight] of issueTokensWeighted.entries()) {
      if (prevTokens.has(tk)) {
        score += weight * 0.35;
      }
    }
  }

  return score;
}

/**
 * Tìm chỉ số dòng khớp tốt nhất trong danh sách các dòng văn bản cho một thẻ lỗi cụ thể,
 * kết hợp khớp trực tiếp (Tier 1), từ khóa đặc trưng (Tier 2), ngữ nghĩa từ/cụm từ (Tier 2.5),
 * và chống trùng dồn nhiều thẻ lỗi về cùng một dòng dấu chấm (`.................. 2026`).
 */
export function findBestIssueLineIndex(
  lines: string[],
  issue: StageFormCheckIssue,
  usedLineCounts?: Map<number, number>
): { lineIdx: number; matchedPhrase?: string; tier: 1 | 2 | 3 | 0 } {
  if (!lines.length) return { lineIdx: -1, tier: 0 };

  const locationNorm = normalizeForIssueMatch(issue.location);
  const clauseMatch = locationNorm.match(
    /\b(?:điều|khoản|mục|phụ lục|article|clause|section)\s+([0-9ivx]+(?:\.[0-9]+)*)/i
  );
  const targetClause = clauseMatch ? clauseMatch[0] : '';

  let clauseStartLine = -1;
  if (targetClause) {
    clauseStartLine = lines.findIndex((ln) =>
      normalizeForIssueMatch(ln).includes(targetClause)
    );
  }

  // Chuẩn bị bộ token + bigram ngữ nghĩa từ chính thẻ lỗi (dùng để phân biệt khi có nhiều dòng khớp hoặc khi AI tóm tắt)
  const issueTokensWeighted = new Map<string, number>();
  const issueBigrams = new Set<string>();
  const addTokenSource = (text: string | undefined, weight: number) => {
    if (!text) return;
    const tks = tokenizeMeaningfulWords(text);
    for (let i = 0; i < tks.length; i++) {
      const curr = issueTokensWeighted.get(tks[i]) ?? 0;
      if (weight > curr) issueTokensWeighted.set(tks[i], weight);
      if (i < tks.length - 1) {
        issueBigrams.add(`${tks[i]} ${tks[i + 1]}`);
      }
    }
  };
  addTokenSource(issue.exactErrorPhrase, 9);
  addTokenSource(issue.originalSnippet, 8);
  addTokenSource(issue.excerpt, 8);
  addTokenSource(issue.location, 7);
  addTokenSource(issue.suggestion, 3.5);

  const pickBestAmongCandidates = (matchedLines: number[]): number => {
    if (matchedLines.length === 1) return matchedLines[0];
    let bestLine = matchedLines[0];
    let bestScore = -Infinity;
    for (const idx of matchedLines) {
      let sc = scoreSemanticLineOverlap(lines, idx, issueTokensWeighted, issueBigrams);
      if (clauseStartLine >= 0) {
        const dist = idx - clauseStartLine;
        if (dist >= 0 && dist <= 35) sc += 20;
      }
      const prevClaims = usedLineCounts?.get(idx) ?? 0;
      sc -= prevClaims * 45;
      if (sc > bestScore) {
        bestScore = sc;
        bestLine = idx;
      }
    }
    return bestLine;
  };

  const rawTier1: string[] = [];
  if ((issue.status === 'fixed' || issue.kind === 'auto_filled') && issue.fixedValue) {
    rawTier1.push(issue.fixedValue);
  }
  if (issue.exactErrorPhrase) rawTier1.push(issue.exactErrorPhrase);
  if (issue.excerpt) rawTier1.push(issue.excerpt);
  if (issue.originalSnippet && issue.originalSnippet !== issue.excerpt) {
    rawTier1.push(issue.originalSnippet);
  }

  // Tách ứng viên có nội dung thực (không phải chỉ toàn dấu chấm `........`) ra trước
  const meaningfulTier1: string[] = [];
  const blankOnlyTier1: string[] = [];
  for (const raw of rawTier1) {
    const trimmed = normalizeVietnameseNFC(raw).trim();
    if (!trimmed || trimmed.length < 2) continue;
    if (isBlankPlaceholderOnly(trimmed)) {
      blankOnlyTier1.push(trimmed);
    } else {
      meaningfulTier1.push(trimmed);
      const stripped = stripOuterEllipsis(trimmed);
      if (stripped && stripped !== trimmed && stripped.length >= 4 && !isBlankPlaceholderOnly(stripped)) {
        meaningfulTier1.push(stripped);
      }
    }
  }

  // Tier 1: Khớp chính xác/linh hoạt trên từng dòng cho chuỗi có chữ/số thực
  for (const cand of meaningfulTier1) {
    const matchedLines: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (findFlexibleSnippetRange(lines[i], cand)) {
        matchedLines.push(i);
      }
    }
    if (matchedLines.length > 0) {
      return { lineIdx: pickBestAmongCandidates(matchedLines), matchedPhrase: cand, tier: 1 };
    }
  }

  // Tier 1b: Khớp trải dài 2 dòng liền kề
  for (const cand of meaningfulTier1) {
    const matchedLines: number[] = [];
    for (let i = 0; i < lines.length - 1; i++) {
      const joinedTwo = `${lines[i]} ${lines[i + 1]}`;
      if (findFlexibleSnippetRange(joinedTwo, cand)) {
        matchedLines.push(i);
      }
    }
    if (matchedLines.length > 0) {
      return { lineIdx: pickBestAmongCandidates(matchedLines), matchedPhrase: cand, tier: 1 };
    }
  }

  // Tier 2: Khớp kết hợp từ khóa đặc trưng + ngữ nghĩa (word/bigram overlap) + chống trùng dòng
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
        const weight =
          /\d{1,3}[.,]\d{3}/.test(kw) || /\d+\s*\([^)]+\)/.test(kw)
            ? 32
            : Math.max(6, 22 - kIdx);
        score += weight + Math.min(kw.length, 28) * 0.3;
        if (!topPhrase) topPhrase = kw;
      }
    }

    // Cộng điểm khớp ngữ nghĩa từ & cặp từ (rất hiệu quả cho lỗi kiểu "phạt trễ khai trương", "Mục Nội dung công việc"...)
    const semanticScore = scoreSemanticLineOverlap(lines, i, issueTokensWeighted, issueBigrams);
    score += semanticScore;

    // Nếu là lỗi chỗ trống (blankOnlyTier1), chỉ cộng thêm điểm cho dòng có chứa dấu chấm/ô trống
    if (blankOnlyTier1.length > 0 && /(\.{3,}|_{3,}|\[[^\[\]]{1,30}\])/.test(ln)) {
      score += semanticScore > 0 ? 18 : 2;
      if (!topPhrase) {
        const m = ln.match(/(\.{3,}|_{3,}|\[[^\[\]]{1,30}\])/);
        if (m) topPhrase = m[1];
      }
    }

    if (score > 0 && clauseStartLine >= 0) {
      const dist = i - clauseStartLine;
      if (dist >= 0 && dist <= 35) score += 16;
    }

    // Phạt mạnh nếu dòng này đã bị thẻ lỗi trước đó chiếm chỗ (tránh mọi thẻ lỗi nhảy dồn về cùng 1 dòng `.... 2026`)
    const prevClaims = usedLineCounts?.get(i) ?? 0;
    if (prevClaims > 0 && score > 0) {
      score -= prevClaims * 24;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
      bestPhrase = topPhrase;
    }
  }

  if (bestIdx >= 0 && bestScore >= 7) {
    return { lineIdx: bestIdx, matchedPhrase: bestPhrase, tier: 2 };
  }

  // Tier 3: Fallback về đúng dòng tiêu đề Điều/Khoản được nêu trong `location`
  if (clauseStartLine >= 0) {
    return { lineIdx: clauseStartLine, matchedPhrase: targetClause, tier: 3 };
  }

  // Tier 3b: Nếu là lỗi ô trống không rõ nhãn, chọn dòng dấu chấm CHƯA bị thẻ lỗi trước chiếm
  if (blankOnlyTier1.length > 0) {
    const dottedLines: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (findFlexibleSnippetRange(lines[i], blankOnlyTier1[0])) {
        dottedLines.push(i);
      }
    }
    if (dottedLines.length > 0) {
      return {
        lineIdx: pickBestAmongCandidates(dottedLines),
        matchedPhrase: blankOnlyTier1[0],
        tier: 3,
      };
    }
  }

  // Nếu vẫn tìm được điểm ngữ nghĩa yếu nhất (> 0), trả về đúng dòng đó thay vì bỏ trống
  if (bestIdx >= 0) {
    return { lineIdx: bestIdx, matchedPhrase: bestPhrase, tier: 3 };
  }

  return { lineIdx: -1, tier: 0 };
}

/**
 * Gán đích danh 1 dòng + cụm khớp duy nhất cho từng thẻ lỗi theo đúng thứ tự `issues[0..N-1]`,
 * đảm bảo không bao giờ xảy ra hiện tượng mọi thẻ lỗi cùng nhảy về 1 dòng dấu chấm cố định.
 */
export function assignUniqueIssuesToLines(
  lines: string[],
  issues: StageFormCheckIssue[]
): Array<{ lineIdx: number; matchedPhrase?: string; tier: 1 | 2 | 3 | 0 }> {
  const usedLineCounts = new Map<number, number>();
  return issues.map((iss) => {
    const found = findBestIssueLineIndex(lines, iss, usedLineCounts);
    if (found.lineIdx >= 0) {
      usedLineCounts.set(found.lineIdx, (usedLineCounts.get(found.lineIdx) ?? 0) + 1);
    }
    return found;
  });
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
  assignedLineIdx?: number;
}): {
  content: string;
  issues: StageFormCheckIssue[];
  remainingCount: number;
  allResolved: boolean;
  replacedOldText?: string;
} {
  const { content, issues, issueId, actorName, assignedLineIdx } = params;
  const cleanValue = normalizeVietnameseNFC(params.newValue).trim();
  const target = issues.find((it) => it.id === issueId);
  if (!target || !cleanValue) {
    const remaining = countPendingInlineIssues(issues);
    return { content, issues, remainingCount: remaining, allResolved: remaining === 0 };
  }

  let nextContent = content;
  let replacedOldText = '';

  const exactPhrase = normalizeVietnameseNFC(target.exactErrorPhrase || '').trim();
  const snippetNeedle = normalizeVietnameseNFC(
    target.status === 'fixed' && target.fixedValue
      ? target.fixedValue
      : target.originalSnippet || target.excerpt || ''
  ).trim();

  // Xác định xem `cleanValue` là câu/đoạn hoàn chỉnh thay cho toàn bộ `originalSnippet`
  // hay chỉ là cụm từ ngắn thay cho `exactErrorPhrase` bên trong `originalSnippet`.
  const normExact = normalizeForIssueMatch(exactPhrase);
  const normSnippet = normalizeForIssueMatch(snippetNeedle);
  const isFullClauseReplacement =
    !exactPhrase ||
    !normExact ||
    normExact === normSnippet ||
    (snippetNeedle.length > 0 &&
      cleanValue.length >= Math.max(24, Math.floor(snippetNeedle.length * 0.55)) &&
      exactPhrase.length < Math.floor(snippetNeedle.length * 0.55));

  // Trường hợp 1: Thay toàn bộ câu/đoạn `originalSnippet` (chuẩn cho `suggestedReplacement` là câu hoàn chỉnh)
  if (isFullClauseReplacement && snippetNeedle) {
    const flexRange = findFlexibleSnippetRange(nextContent, snippetNeedle);
    if (flexRange) {
      replacedOldText = nextContent.slice(flexRange.start, flexRange.end);
      nextContent =
        nextContent.slice(0, flexRange.start) + cleanValue + nextContent.slice(flexRange.end);
    }
  }

  // Trường hợp 2: Thay cụm từ ngắn `exactErrorPhrase` trong phạm vi `snippetNeedle` (giữ nguyên câu xung quanh)
  if (!replacedOldText && exactPhrase) {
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

  // Trường hợp 3: Thử lại toàn bộ `snippetNeedle` nếu chưa thay được
  if (!replacedOldText && snippetNeedle) {
    const flexRange = findFlexibleSnippetRange(nextContent, snippetNeedle);
    if (flexRange) {
      replacedOldText = nextContent.slice(flexRange.start, flexRange.end);
      nextContent =
        nextContent.slice(0, flexRange.start) + cleanValue + nextContent.slice(flexRange.end);
    }
  }

  // Trường hợp 4: Nếu vẫn chưa khớp tuyệt đối nhưng đã xác định đúng dòng `assignedLineIdx` trong văn bản -> thay trực tiếp trên dòng đó
  if (!replacedOldText && typeof assignedLineIdx === 'number' && assignedLineIdx >= 0) {
    const lines = nextContent.replace(/\r\n/g, '\n').split('\n');
    const targetLine = lines[assignedLineIdx];
    if (typeof targetLine === 'string') {
      const stripEllipsisSnippet = stripOuterEllipsis(snippetNeedle);
      const inLineRange =
        (stripEllipsisSnippet ? findFlexibleSnippetRange(targetLine, stripEllipsisSnippet) : null) ||
        (exactPhrase ? findFlexibleSnippetRange(targetLine, exactPhrase) : null);
      if (inLineRange) {
        replacedOldText = targetLine.slice(inLineRange.start, inLineRange.end);
        lines[assignedLineIdx] =
          targetLine.slice(0, inLineRange.start) +
          cleanValue +
          targetLine.slice(inLineRange.end);
        nextContent = lines.join('\n');
      } else if (targetLine.trim()) {
        replacedOldText = targetLine;
        lines[assignedLineIdx] = cleanValue;
        nextContent = lines.join('\n');
      }
    }
  }

  if (!replacedOldText) {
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
    replacedOldText: replacedOldText || snippetNeedle || exactPhrase,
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


