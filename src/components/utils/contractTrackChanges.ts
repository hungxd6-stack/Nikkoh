/**
 * Pure word-level diff utility for Nikkoh ERP Contract Full-Text Track Changes.
 * - Unchanged text: type = 'equal'
 * - Inserted text (green underline): type = 'insert'
 * - Deleted text (red strikethrough): type = 'delete'
 *
 * Uses bounded LCS over tokenized words/whitespace so Vietnamese contracts
 * (including multi-page HĐTC & 11-page HĐGKTG) diff deterministically and fast.
 */

export type DiffTokenType = 'equal' | 'insert' | 'delete';

export interface DiffSegment {
  type: DiffTokenType;
  text: string;
}

export interface TrackChangesSummary {
  segments: DiffSegment[];
  insertCount: number;
  deleteCount: number;
  hasChanges: boolean;
}

/**
 * Splits text into word, newline, punctuation, and whitespace tokens
 * preserving exact formatting for reconstruction.
 */
function tokenize(text: string): string[] {
  if (!text) return [];
  return text.match(/\S+|\n+|[ \t]+/g) ?? [];
}

/**
 * Computes line-scoped word diff first for speed & clean legal-clause readability,
 * collapsing consecutive tokens of the same diff type into single segments.
 */
export function computeWordDiff(
  baselineText: string,
  currentText: string
): TrackChangesSummary {
  const base = (baselineText ?? '').replace(/\r\n/g, '\n');
  const curr = (currentText ?? '').replace(/\r\n/g, '\n');

  if (base === curr) {
    return {
      segments: curr ? [{ type: 'equal', text: curr }] : [],
      insertCount: 0,
      deleteCount: 0,
      hasChanges: false,
    };
  }

  const baseTokens = tokenize(base);
  const currTokens = tokenize(curr);

  // Strip common prefix and suffix to keep DP table tiny on long 11-page contracts
  let prefix = 0;
  while (
    prefix < baseTokens.length &&
    prefix < currTokens.length &&
    baseTokens[prefix] === currTokens[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < baseTokens.length - prefix &&
    suffix < currTokens.length - prefix &&
    baseTokens[baseTokens.length - 1 - suffix] ===
      currTokens[currTokens.length - 1 - suffix]
  ) {
    suffix++;
  }

  const raw: DiffSegment[] = [];
  if (prefix > 0) {
    raw.push({ type: 'equal', text: baseTokens.slice(0, prefix).join('') });
  }

  const a = baseTokens.slice(prefix, baseTokens.length - suffix);
  const b = currTokens.slice(prefix, currTokens.length - suffix);

  // Guard extreme memory usage on massive paste diffs (> 2.5M cells -> fallback block diff)
  if (a.length * b.length > 2_500_000) {
    if (a.length > 0) raw.push({ type: 'delete', text: a.join('') });
    if (b.length > 0) raw.push({ type: 'insert', text: b.join('') });
  } else if (a.length === 0 && b.length > 0) {
    raw.push({ type: 'insert', text: b.join('') });
  } else if (b.length === 0 && a.length > 0) {
    raw.push({ type: 'delete', text: a.join('') });
  } else if (a.length > 0 && b.length > 0) {
    const m = a.length;
    const n = b.length;
    const stride = n + 1;
    const dp = new Uint32Array((m + 1) * stride);

    for (let i = m - 1; i >= 0; i--) {
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        raw.push({ type: 'equal', text: a[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        raw.push({ type: 'delete', text: a[i] });
        i++;
      } else {
        raw.push({ type: 'insert', text: b[j] });
        j++;
      }
    }
    while (i < m) {
      raw.push({ type: 'delete', text: a[i++] });
    }
    while (j < n) {
      raw.push({ type: 'insert', text: b[j++] });
    }
  }

  if (suffix > 0) {
    raw.push({
      type: 'equal',
      text: baseTokens.slice(baseTokens.length - suffix).join(''),
    });
  }

  // Merge adjacent segments of identical type
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  let insertCount = 0;
  let deleteCount = 0;
  for (const seg of merged) {
    if (seg.type === 'insert' && seg.text.trim()) insertCount++;
    if (seg.type === 'delete' && seg.text.trim()) deleteCount++;
  }

  return {
    segments: merged,
    insertCount,
    deleteCount,
    hasChanges: insertCount > 0 || deleteCount > 0,
  };
}

/**
 * Formats an ISO date (YYYY-MM-DD) or Vietnamese date into DD/MM/YYYY for the red stamp.
 */
export function formatStampDateVN(rawDate?: string): string {
  const clean = (rawDate || '').trim();
  if (!clean) return '';
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return clean;
}
