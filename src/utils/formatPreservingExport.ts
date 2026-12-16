import * as XLSX from 'xlsx';
import {
  DocumentTextReplacement,
  DocumentTrackChangeEntry,
  OfficeTemplateFormat,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
} from '../types/nikkoh';

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Giới hạn dung lượng tối đa để nhúng thẳng Base64 vào state/Supabase (~1.5MB); file lớn hơn sẽ giữ trong cache bộ nhớ phiên + lấy lại từ Storage URL */
export const MAX_INLINE_BASE64_BYTES = 1_500_000;

const sessionOriginalBufferCache = new Map<string, ArrayBuffer>();

export function detectOfficeFormat(
  fileName?: string,
  mimeType?: string
): OfficeTemplateFormat | null {
  const lowerName = (fileName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  if (
    lowerName.endsWith('.docx') ||
    lowerMime.includes('wordprocessingml.document')
  ) {
    return 'docx';
  }
  if (
    lowerName.endsWith('.xlsx') ||
    lowerMime.includes('spreadsheetml.sheet')
  ) {
    return 'xlsx';
  }
  return null;
}

export function cacheOriginalFileBuffer(key: string, buffer: ArrayBuffer): void {
  if (!key || !buffer || buffer.byteLength === 0) return;
  sessionOriginalBufferCache.set(key, buffer.slice(0));
}

export function getCachedOriginalFileBuffer(key?: string): ArrayBuffer | null {
  if (!key) return null;
  const cached = sessionOriginalBufferCache.get(key);
  return cached ? cached.slice(0) : null;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = (base64 || '').replace(/^data:[^;]+;base64,/i, '').trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Truy xuất ArrayBuffer nhị phân gốc của tệp .docx / .xlsx theo thứ tự ưu tiên:
 * 1. Cache RAM trong phiên làm việc (tức thời, hỗ trợ cả file dung lượng lớn)
 * 2. Base64 nhúng trên form hoặc trên mẫu đã lưu của CĐT
 * 3. Tải lại trực tiếp từ Supabase Storage URL gốc (`sourceFileUrl` / `template.fileUrl`)
 */
export async function resolveOriginalOfficeBuffer(params: {
  form: Pick<
    ProjectPaymentStageForm,
    'id' | 'templateId' | 'originalFileBase64' | 'sourceFileUrl'
  >;
  template?: Pick<ProjectDocumentTemplate, 'id' | 'originalFileBase64' | 'fileUrl'> | null;
}): Promise<ArrayBuffer | null> {
  const { form, template } = params;

  const fromFormCache = getCachedOriginalFileBuffer(form.id);
  if (fromFormCache) return fromFormCache;

  if (form.templateId) {
    const fromTplCache = getCachedOriginalFileBuffer(form.templateId);
    if (fromTplCache) return fromTplCache;
  }

  if (template?.id) {
    const fromDirectTplCache = getCachedOriginalFileBuffer(template.id);
    if (fromDirectTplCache) return fromDirectTplCache;
  }

  if (form.originalFileBase64) {
    try {
      return base64ToArrayBuffer(form.originalFileBase64);
    } catch {
      // Fallback sang nguồn tiếp theo
    }
  }

  if (template?.originalFileBase64) {
    try {
      return base64ToArrayBuffer(template.originalFileBase64);
    } catch {
      // Fallback sang URL
    }
  }

  const candidateUrls = [form.sourceFileUrl, template?.fileUrl].filter(
    (u): u is string => Boolean(u && /^https?:\/\//i.test(u))
  );
  for (const url of candidateUrls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) {
          cacheOriginalFileBuffer(form.id, buf);
          return buf;
        }
      }
    } catch {
      // Tiếp tục thử URL tiếp theo nếu có
    }
  }

  return null;
}

// ============================================================================
// 0. ZERO-DEPENDENCY PURE TYPESCRIPT ZIP ENGINE (WEB COMPRESSION STREAMS API)
//    Không phụ thuộc jszip hay bất kỳ thư viện npm ZIP bên ngoài nào.
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflateRawStream(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Môi trường hiện tại không hỗ trợ Web DecompressionStream.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function deflateRawStream(raw: Uint8Array): Promise<{
  data: Uint8Array;
  method: number;
}> {
  if (typeof CompressionStream === 'undefined') {
    // Fallback Store (method 0) hợp lệ 100% theo chuẩn ZIP/OOXML
    return { data: raw, method: 0 };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    void writer.write(copy).then(() => writer.close());
    const buf = await new Response(cs.readable).arrayBuffer();
    return { data: new Uint8Array(buf), method: 8 };
  } catch {
    return { data: raw, method: 0 };
  }
}

interface PureZipEntry {
  name: string;
  nameBytes: Uint8Array;
  flags: number;
  compressionMethod: number;
  modTime: number;
  modDate: number;
  crc32: number;
  compressedData: Uint8Array;
  uncompressedSize: number;
  externalAttrs: number;
  isDir: boolean;
}

function readPureZipEntries(arrayBuffer: ArrayBuffer): PureZipEntry[] {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Tìm End of Central Directory (signature 0x06054b50)
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Không tìm thấy cấu trúc ZIP/OOXML hợp lệ trong tệp gốc.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  const entries: PureZipEntry[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const modTime = view.getUint16(cursor + 12, true);
    const modDate = view.getUint16(cursor + 14, true);
    const crc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.slice(cursor + 46, cursor + 46 + nameLen);
    const name = decoder.decode(nameBytes);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
    const compressedData = bytes.slice(dataStart, dataEnd);

    entries.push({
      name,
      nameBytes,
      // Xóa cờ bit 3 (data descriptor) vì khi đóng gói lại ta ghi trực tiếp CRC & size vào local header
      flags: flags & ~0x0008,
      compressionMethod,
      modTime,
      modDate,
      crc32,
      compressedData,
      uncompressedSize,
      externalAttrs,
      isDir: name.endsWith('/'),
    });
  }

  return entries;
}

async function readZipEntryAsUtf8(entry: PureZipEntry): Promise<string> {
  const decoder = new TextDecoder('utf-8');
  if (entry.compressionMethod === 0) {
    return decoder.decode(entry.compressedData);
  }
  if (entry.compressionMethod === 8) {
    const raw = await inflateRawStream(entry.compressedData);
    return decoder.decode(raw);
  }
  throw new Error(`Phương thức nén ZIP không hỗ trợ (${entry.compressionMethod}) cho ${entry.name}`);
}

async function updateZipEntryWithUtf8(entry: PureZipEntry, newContent: string): Promise<void> {
  const encoder = new TextEncoder();
  const rawBytes = encoder.encode(newContent);
  const crc32 = computeCrc32(rawBytes);
  const compressed = await deflateRawStream(rawBytes);
  entry.compressionMethod = compressed.method;
  entry.compressedData = compressed.data;
  entry.uncompressedSize = rawBytes.byteLength;
  entry.crc32 = crc32;
  entry.flags = (entry.flags & ~0x0008) | 0x0800;
}

function buildPureZipArchive(entries: PureZipEntry[]): Uint8Array {
  let localTotalSize = 0;
  let centralDirSize = 0;

  for (const e of entries) {
    localTotalSize += 30 + e.nameBytes.length + e.compressedData.length;
    centralDirSize += 46 + e.nameBytes.length;
  }

  const totalSize = localTotalSize + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const localOffsets: number[] = [];

  let offset = 0;
  for (const e of entries) {
    localOffsets.push(offset);
    // Local file header (30 bytes + name + compressed data)
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true); // version needed to extract (2.0)
    view.setUint16(offset + 6, e.flags, true);
    view.setUint16(offset + 8, e.compressionMethod, true);
    view.setUint16(offset + 10, e.modTime, true);
    view.setUint16(offset + 12, e.modDate, true);
    view.setUint32(offset + 14, e.crc32 >>> 0, true);
    view.setUint32(offset + 18, e.compressedData.length >>> 0, true);
    view.setUint32(offset + 22, e.uncompressedSize >>> 0, true);
    view.setUint16(offset + 26, e.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // extra field length
    out.set(e.nameBytes, offset + 30);
    offset += 30 + e.nameBytes.length;
    out.set(e.compressedData, offset);
    offset += e.compressedData.length;
  }

  const centralDirStart = offset;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true); // version made by
    view.setUint16(offset + 6, 20, true); // version needed
    view.setUint16(offset + 8, e.flags, true);
    view.setUint16(offset + 10, e.compressionMethod, true);
    view.setUint16(offset + 12, e.modTime, true);
    view.setUint16(offset + 14, e.modDate, true);
    view.setUint32(offset + 16, e.crc32 >>> 0, true);
    view.setUint32(offset + 20, e.compressedData.length >>> 0, true);
    view.setUint32(offset + 24, e.uncompressedSize >>> 0, true);
    view.setUint16(offset + 28, e.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // extra len
    view.setUint16(offset + 32, 0, true); // comment len
    view.setUint16(offset + 34, 0, true); // disk number
    view.setUint16(offset + 36, 0, true); // internal attrs
    view.setUint32(offset + 38, e.externalAttrs >>> 0, true);
    view.setUint32(offset + 42, localOffsets[i] >>> 0, true);
    out.set(e.nameBytes, offset + 46);
    offset += 46 + e.nameBytes.length;
  }

  // End of Central Directory (22 bytes)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, entries.length, true);
  view.setUint16(offset + 10, entries.length, true);
  view.setUint32(offset + 12, centralDirSize >>> 0, true);
  view.setUint32(offset + 16, centralDirStart >>> 0, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

// ============================================================================
// 1. IN-PLACE DOCX XML REPLACEMENT (GIỮ NGUYÊN 100% LOGO, BẢNG BIỂU, FONT, LỀ)
// ============================================================================

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function encodeXmlText(input: string): string {
  return (input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface TextNodeToken {
  fullStart: number;
  fullEnd: number;
  openTag: string;
  text: string;
}

const GENERIC_UNSAFE_REPLACE_RE =
  /^(đại\s*diện|bên\s*a|bên\s*b|chức\s*vụ|giám\s*đốc|họ\s*(?:và\s*)?tên|tên\s*công\s*ty|địa\s*chỉ|điện\s*thoại|mã\s*số\s*thuế|mst|số\s*tài\s*khoản|stk|ngân\s*hàng|ngày\s*ký|cộng\s*hòa|độc\s*lập|hợp\s*đồng|điều\s*\d+|khoản\s*\d+|stt|ghi\s*chú|đơn\s*vị|số\s*lượng|đơn\s*giá|thành\s*tiền|tổng\s*cộng|vat)$/i;

function isSafeWordBoundaryMatch(text: string, startIdx: number, len: number): boolean {
  const before = startIdx > 0 ? text[startIdx - 1] : '';
  const after = startIdx + len < text.length ? text[startIdx + len] : '';
  const isWordChar = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);
  const firstChar = text[startIdx] || '';
  const lastChar = text[startIdx + len - 1] || '';
  if (isWordChar(firstChar) && before && isWordChar(before)) return false;
  if (isWordChar(lastChar) && after && isWordChar(after)) return false;
  return true;
}

function isReplacementSafeForXml(oldText: string): boolean {
  const clean = (oldText || '').trim();
  if (clean.length < 3) return false;
  if (GENERIC_UNSAFE_REPLACE_RE.test(clean)) return false;
  return true;
}

/**
 * Gộp liền các thẻ `<w:r>` chỉ chứa văn bản thuần có cùng `<w:rPr>` nằm kề nhau trong `<w:p>`
 * để tránh tuyệt đối lỗi tách dấu tiếng Việt (`Cầ u Gỗ`) trong XML Word khi xuất file.
 */
function coalesceAdjacentWordTextRuns(paragraphXml: string): string {
  const simpleRunRe =
    /<w:r(?:\s+[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)?\s*<w:t\b[^>]*>([\s\S]*?)<\/w:t>\s*<\/w:r>/g;
  // Chỉ gộp khi 2 run kề nhau không có phần tử đặc biệt xen giữa
  let prev = paragraphXml;
  let guard = 0;
  while (guard < 12) {
    guard++;
    const next = prev.replace(
      /(<w:r(?:\s+[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)?\s*<w:t\b[^>]*>([\s\S]*?)<\/w:t>\s*<\/w:r>)(\s*<w:r(?:\s+[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)?\s*<w:t\b[^>]*>([\s\S]*?)<\/w:t>\s*<\/w:r>)/g,
      (
        full,
        _r1: string,
        rpr1: string | undefined,
        t1: string,
        _r2: string,
        rpr2: string | undefined,
        t2: string
      ) => {
        const normRpr1 = (rpr1 || '').replace(/\s+/g, ' ').trim();
        const normRpr2 = (rpr2 || '').replace(/\s+/g, ' ').trim();
        if (normRpr1 !== normRpr2) return full;
        const decoded = `${decodeXmlEntities(t1)}${decodeXmlEntities(t2)}`;
        const needsSpace =
          decoded.length > 0 && (/^\s|\s$/.test(decoded) || decoded.includes('  '));
        const tTag = needsSpace ? '<w:t xml:space="preserve">' : '<w:t>';
        return `<w:r>${rpr1 || ''}${tTag}${encodeXmlText(decoded)}</w:t></w:r>`;
      }
    );
    if (next === prev) break;
    prev = next;
  }
  void simpleRunRe;
  return prev;
}

/**
 * Thay thế chuỗi theo ngữ cảnh đầy đủ trong từng đoạn `<w:p>` của WordprocessingML.
 * Giữ nguyên 100% `<w:pPr>`, `<w:rPr>`, `<w:tbl>`, `<w:drawing>`, font, cỡ chữ, màu sắc, căn lề.
 */
function replaceInWordParagraphXml(
  paragraphXml: string,
  replacements: DocumentTextReplacement[]
): string {
  const tokenRe = /(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g;
  const tokens: TextNodeToken[] = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(paragraphXml)) !== null) {
    tokens.push({
      fullStart: match.index,
      fullEnd: match.index + match[0].length,
      openTag: match[1],
      text: decodeXmlEntities(match[2]),
    });
  }

  if (tokens.length === 0) return paragraphXml;

  let changed = false;

  for (const rep of replacements) {
    const oldText = (rep.oldText || '').trim();
    const newText = rep.newText ?? '';
    if (!oldText || oldText === newText || !isReplacementSafeForXml(oldText)) continue;

    let safety = 0;
    let searchFrom = 0;
    while (safety < 40) {
      safety += 1;
      const joined = tokens.map((t) => t.text).join('');
      if (searchFrom >= joined.length) break;

      let matchStart = joined.indexOf(oldText, searchFrom);
      while (matchStart !== -1 && oldText.length < 8 && !isSafeWordBoundaryMatch(joined, matchStart, oldText.length)) {
        matchStart = joined.indexOf(oldText, matchStart + 1);
      }

      if (matchStart === -1 && oldText.length >= 10) {
        const lowerJoined = joined.toLowerCase();
        const lowerOld = oldText.toLowerCase();
        matchStart = lowerJoined.indexOf(lowerOld, searchFrom);
        while (
          matchStart !== -1 &&
          oldText.length < 14 &&
          !isSafeWordBoundaryMatch(joined, matchStart, oldText.length)
        ) {
          matchStart = lowerJoined.indexOf(lowerOld, matchStart + 1);
        }
      }
      if (matchStart === -1) break;

      const matchLen = oldText.length;
      const matchEnd = matchStart + matchLen;
      let charCursor = 0;
      let startTokenIdx = -1;
      let startOffsetInToken = 0;
      let endTokenIdx = -1;
      let endOffsetInToken = 0;

      for (let i = 0; i < tokens.length; i++) {
        const len = tokens[i].text.length;
        const tokenEnd = charCursor + len;
        if (startTokenIdx === -1 && matchStart < tokenEnd) {
          startTokenIdx = i;
          startOffsetInToken = matchStart - charCursor;
        }
        if (startTokenIdx !== -1 && matchEnd <= tokenEnd) {
          endTokenIdx = i;
          endOffsetInToken = matchEnd - charCursor;
          break;
        }
        charCursor = tokenEnd;
      }

      if (startTokenIdx === -1 || endTokenIdx === -1) break;

      const prefix = tokens[startTokenIdx].text.slice(0, startOffsetInToken);
      const suffix = tokens[endTokenIdx].text.slice(endOffsetInToken);

      if (startTokenIdx === endTokenIdx) {
        tokens[startTokenIdx].text = prefix + newText + suffix;
      } else {
        tokens[startTokenIdx].text = prefix + newText;
        for (let k = startTokenIdx + 1; k < endTokenIdx; k++) {
          tokens[k].text = '';
        }
        tokens[endTokenIdx].text = suffix;
      }

      changed = true;
      searchFrom = matchStart + Math.max(1, newText.length);
    }
  }

  if (!changed) return paragraphXml;

  let out = '';
  let lastIndex = 0;
  for (const tok of tokens) {
    out += paragraphXml.slice(lastIndex, tok.fullStart);
    let openTag = tok.openTag;
    const needsPreserveSpace =
      tok.text.length > 0 && (/^\s|\s$/.test(tok.text) || tok.text.includes('  '));
    if (needsPreserveSpace && !/xml:space\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<w:t\b/, '<w:t xml:space="preserve"');
    }
    out += `${openTag}${encodeXmlText(tok.text)}</w:t>`;
    lastIndex = tok.fullEnd;
  }
  out += paragraphXml.slice(lastIndex);
  return coalesceAdjacentWordTextRuns(out);
}

function applyReplacementsToWordXml(
  xml: string,
  replacements: DocumentTextReplacement[]
): string {
  if (!xml || replacements.length === 0) return xml;
  return xml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (paraXml) =>
    replaceInWordParagraphXml(paraXml, replacements)
  );
}

/**
 * Ghi đè trực tiếp các cặp chuỗi `(oldText -> newText)` ĐÃ ĐƯỢC KẾ TOÁN XÁC NHẬN vào bên trong
 * `word/document.xml`, `word/header*.xml`, `word/footer*.xml` của tệp `.docx` gốc.
 * Nếu Kế toán không sửa đổi gì (danh sách chỉnh sửa rỗng), trả về NGUYÊN BẢN NHỊ PHÂN GỐC 100% từng byte!
 */
export async function applyReplacementsToDocxBuffer(
  originalBuffer: ArrayBuffer,
  replacements: DocumentTextReplacement[]
): Promise<Uint8Array> {
  const confirmedOnly = replacements.filter((r) => r.source !== 'ai');
  const cleanReplacements = normalizeReplacementList(confirmedOnly);
  if (cleanReplacements.length === 0) {
    return new Uint8Array(originalBuffer);
  }

  const entries = readPureZipEntries(originalBuffer);
  for (const entry of entries) {
    if (entry.isDir) continue;
    const isTargetXml =
      entry.name === 'word/document.xml' ||
      /^word\/header\d*\.xml$/i.test(entry.name) ||
      /^word\/footer\d*\.xml$/i.test(entry.name) ||
      entry.name === 'word/footnotes.xml' ||
      entry.name === 'word/endnotes.xml';
    if (!isTargetXml) continue;

    const xml = await readZipEntryAsUtf8(entry);
    const updatedXml = applyReplacementsToWordXml(xml, cleanReplacements);
    if (updatedXml !== xml) {
      await updateZipEntryWithUtf8(entry, updatedXml);
    }
  }

  return buildPureZipArchive(entries);
}

// ============================================================================
// 2. IN-PLACE XLSX WORKBOOK REPLACEMENT (PURE ZIP OOXML + SHEETJS FALLBACK)
// ============================================================================

function parsePureNumericReplacement(text: string): number | null {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;
  if (!/^-?\d{1,3}([.,]\d{3})+$/.test(trimmed) && !/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const normalized = /^-?\d{1,3}(\.\d{3})+$/.test(trimmed)
    ? trimmed.replace(/\./g, '')
    : /^-?\d{1,3}(,\d{3})+$/.test(trimmed)
    ? trimmed.replace(/,/g, '')
    : trimmed;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function replaceInSpreadsheetTextBlockXml(
  blockXml: string,
  replacements: DocumentTextReplacement[]
): string {
  const tokenRe = /(<t\b[^>]*>)([\s\S]*?)(<\/t>)/g;
  const tokens: TextNodeToken[] = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(blockXml)) !== null) {
    tokens.push({
      fullStart: match.index,
      fullEnd: match.index + match[0].length,
      openTag: match[1],
      text: decodeXmlEntities(match[2]),
    });
  }
  if (tokens.length === 0) return blockXml;

  let changed = false;
  for (const rep of replacements) {
    const oldText = (rep.oldText || '').trim();
    const newText = rep.newText ?? '';
    if (!oldText || oldText === newText) continue;

    let safety = 0;
    while (safety < 40) {
      safety += 1;
      const joined = tokens.map((t) => t.text).join('');
      let matchStart = joined.indexOf(oldText);
      const matchLen = oldText.length;

      if (matchStart === -1) {
        matchStart = joined.toLowerCase().indexOf(oldText.toLowerCase());
      }
      if (matchStart === -1) break;

      const matchEnd = matchStart + matchLen;
      let charCursor = 0;
      let startTokenIdx = -1;
      let startOffset = 0;
      let endTokenIdx = -1;
      let endOffset = 0;

      for (let i = 0; i < tokens.length; i++) {
        const len = tokens[i].text.length;
        const tokenEnd = charCursor + len;
        if (startTokenIdx === -1 && matchStart < tokenEnd) {
          startTokenIdx = i;
          startOffset = matchStart - charCursor;
        }
        if (startTokenIdx !== -1 && matchEnd <= tokenEnd) {
          endTokenIdx = i;
          endOffset = matchEnd - charCursor;
          break;
        }
        charCursor = tokenEnd;
      }

      if (startTokenIdx === -1 || endTokenIdx === -1) break;

      const prefix = tokens[startTokenIdx].text.slice(0, startOffset);
      const suffix = tokens[endTokenIdx].text.slice(endOffset);
      if (startTokenIdx === endTokenIdx) {
        tokens[startTokenIdx].text = prefix + newText + suffix;
      } else {
        tokens[startTokenIdx].text = prefix + newText;
        for (let k = startTokenIdx + 1; k < endTokenIdx; k++) {
          tokens[k].text = '';
        }
        tokens[endTokenIdx].text = suffix;
      }

      changed = true;
      if (newText.toLowerCase().includes(oldText.toLowerCase())) break;
    }
  }

  if (!changed) return blockXml;

  let out = '';
  let lastIndex = 0;
  for (const tok of tokens) {
    out += blockXml.slice(lastIndex, tok.fullStart);
    let openTag = tok.openTag;
    const needsPreserveSpace =
      tok.text.length > 0 && (/^\s|\s$/.test(tok.text) || tok.text.includes('  '));
    if (needsPreserveSpace && !/xml:space\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<t\b/, '<t xml:space="preserve"');
    }
    out += `${openTag}${encodeXmlText(tok.text)}</t>`;
    lastIndex = tok.fullEnd;
  }
  out += blockXml.slice(lastIndex);
  return out;
}

function replaceCellsInWorksheetXml(
  sheetXml: string,
  replacements: DocumentTextReplacement[]
): string {
  let nextXml = sheetXml.replace(/<is\b[^>]*>[\s\S]*?<\/is>/g, (isBlock) =>
    replaceInSpreadsheetTextBlockXml(isBlock, replacements)
  );

  nextXml = nextXml.replace(/<c\b([^>]*)>([\s\S]*?)<\/c>/g, (fullCell, attrs: string, inner: string) => {
    if (/<f\b/i.test(inner) || /\bt=["']s["']/i.test(attrs)) {
      return fullCell;
    }
    const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
    if (!vMatch) return fullCell;

    // 1. Ô chuỗi trực tiếp kiểu t="str"
    if (/\bt=["']str["']/i.test(attrs)) {
      let decoded = decodeXmlEntities(vMatch[1]);
      let modified = false;
      for (const rep of replacements) {
        const oldText = rep.oldText.trim();
        const newText = rep.newText ?? '';
        if (!oldText || oldText === newText) continue;
        if (decoded.includes(oldText)) {
          decoded = decoded.split(oldText).join(newText);
          modified = true;
        } else {
          const idx = decoded.toLowerCase().indexOf(oldText.toLowerCase());
          if (idx !== -1) {
            decoded = decoded.slice(0, idx) + newText + decoded.slice(idx + oldText.length);
            modified = true;
          }
        }
      }
      if (!modified) return fullCell;
      const updatedInner = inner.replace(/<v>[\s\S]*?<\/v>/, `<v>${encodeXmlText(decoded)}</v>`);
      return `<c${attrs}>${updatedInner}</c>`;
    }

    // 2. Ô số thuần
    const rawVal = vMatch[1].trim();
    const numericVal = Number(rawVal);
    if (!Number.isFinite(numericVal)) return fullCell;

    for (const rep of replacements) {
      const oldTrim = rep.oldText.trim();
      const oldAsNum = parsePureNumericReplacement(oldTrim);
      const isMatch = oldTrim === rawVal || (oldAsNum !== null && oldAsNum === numericVal);
      if (!isMatch) continue;

      const newAsNum = parsePureNumericReplacement(rep.newText);
      if (newAsNum !== null) {
        const updatedInner = inner.replace(/<v>[\s\S]*?<\/v>/, `<v>${newAsNum}</v>`);
        return `<c${attrs}>${updatedInner}</c>`;
      }
      const cleanAttrs = attrs.replace(/\s+\bt=["'][^"']*["']/i, '');
      return `<c${cleanAttrs} t="inlineStr"><is><t xml:space="preserve">${encodeXmlText(
        rep.newText
      )}</t></is></c>`;
    }

    return fullCell;
  });

  return nextXml;
}

function applyReplacementsToXlsxFallbackViaSheetJs(
  originalBuffer: ArrayBuffer,
  cleanReplacements: DocumentTextReplacement[]
): Uint8Array {
  const workbook = XLSX.read(originalBuffer, {
    type: 'array',
    cellStyles: true,
    cellFormula: true,
    cellDates: true,
    cellNF: true,
  });

  if (cleanReplacements.length > 0) {
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;

      for (const cellAddress of Object.keys(sheet)) {
        if (cellAddress.startsWith('!')) continue;
        const cell = sheet[cellAddress] as XLSX.CellObject | undefined;
        if (!cell || cell.f) continue;

        if (cell.t === 's' && typeof cell.v === 'string') {
          let nextVal = cell.v;
          let modified = false;
          for (const rep of cleanReplacements) {
            if (!rep.oldText || rep.oldText === rep.newText) continue;
            if (nextVal.includes(rep.oldText)) {
              nextVal = nextVal.split(rep.oldText).join(rep.newText);
              modified = true;
            } else {
              const idx = nextVal.toLowerCase().indexOf(rep.oldText.toLowerCase());
              if (idx !== -1) {
                nextVal =
                  nextVal.slice(0, idx) + rep.newText + nextVal.slice(idx + rep.oldText.length);
                modified = true;
              }
            }
          }
          if (modified) {
            cell.v = nextVal;
            delete cell.w;
            delete cell.r;
            delete cell.h;
          }
        } else if (cell.t === 'n' && typeof cell.v === 'number') {
          const rawStr = String(cell.v);
          const formattedStr = typeof cell.w === 'string' ? cell.w.trim() : '';
          for (const rep of cleanReplacements) {
            const oldTrim = rep.oldText.trim();
            const oldAsNum = parsePureNumericReplacement(oldTrim);
            if (
              oldTrim === rawStr ||
              (formattedStr && oldTrim === formattedStr) ||
              (oldAsNum !== null && oldAsNum === cell.v)
            ) {
              const maybeNum = parsePureNumericReplacement(rep.newText);
              if (maybeNum !== null) {
                cell.v = maybeNum;
                delete cell.w;
              } else {
                cell.t = 's';
                cell.v = rep.newText;
                delete cell.w;
              }
            }
          }
        }
      }
    }
  }

  const outArray = XLSX.write(workbook, {
    bookType: 'xlsx',
    type: 'array',
    cellStyles: true,
  }) as ArrayBuffer | Uint8Array;

  return outArray instanceof Uint8Array ? outArray : new Uint8Array(outArray);
}

/**
 * Ghi đè trực tiếp vào lõi XML của tệp `.xlsx` gốc bằng Pure TypeScript ZIP Engine
 * để bảo toàn 100% logo, màu nền, viền bảng, font chữ, độ rộng cột, merge cell và công thức Excel;
 * tự động fallback sang thư viện `xlsx` nếu tệp đầu vào không chuẩn ZIP OOXML.
 */
export async function applyReplacementsToXlsxBuffer(
  originalBuffer: ArrayBuffer,
  replacements: DocumentTextReplacement[]
): Promise<Uint8Array> {
  const confirmedOnly = replacements.filter((r) => r.source !== 'ai');
  const cleanReplacements = normalizeReplacementList(confirmedOnly);
  if (cleanReplacements.length === 0) {
    return new Uint8Array(originalBuffer);
  }
  try {
    const entries = readPureZipEntries(originalBuffer);
    for (const entry of entries) {
      if (entry.isDir) continue;
      if (entry.name === 'xl/sharedStrings.xml') {
        const ssXml = await readZipEntryAsUtf8(entry);
        const updatedSsXml = ssXml.replace(/<si\b[^>]*>[\s\S]*?<\/si>/g, (siBlock) =>
          replaceInSpreadsheetTextBlockXml(siBlock, cleanReplacements)
        );
        if (updatedSsXml !== ssXml) {
          await updateZipEntryWithUtf8(entry, updatedSsXml);
        }
      } else if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name)) {
        const sheetXml = await readZipEntryAsUtf8(entry);
        const updatedSheetXml = replaceCellsInWorksheetXml(sheetXml, cleanReplacements);
        if (updatedSheetXml !== sheetXml) {
          await updateZipEntryWithUtf8(entry, updatedSheetXml);
        }
      }
    }
    return buildPureZipArchive(entries);
  } catch {
    return applyReplacementsToXlsxFallbackViaSheetJs(originalBuffer, cleanReplacements);
  }
}

// ============================================================================
// 3. TỔNG HỢP CẶP THAY THẾ & XUẤT FILE CHUẨN TẢI VỀ MÁY
// ============================================================================

export function normalizeReplacementList(
  list: DocumentTextReplacement[]
): DocumentTextReplacement[] {
  const out: DocumentTextReplacement[] = [];
  for (const item of list) {
    const oldText = (item.oldText || '').trim();
    const newText = (item.newText ?? '').trim();
    if (!oldText || oldText === newText || !isReplacementSafeForXml(oldText)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.oldText === oldText && prev.newText === newText) continue;
    out.push({ oldText, newText, source: item.source });
  }
  return out;
}

export function collectAllFormReplacements(
  form: Pick<ProjectPaymentStageForm, 'textReplacements' | 'inlineIssues'> & {
    baselineContent?: string;
    content?: string;
  }
): DocumentTextReplacement[] {
  // CHỈ giữ lại các chỉnh sửa ĐÃ ĐƯỢC KẾ TOÁN XÁC NHẬN (source !== 'ai'); bỏ qua hoàn toàn gợi ý chưa duyệt hoặc mục "Giữ nguyên (Hợp lệ)"
  const combined: DocumentTextReplacement[] = (form.textReplacements ?? []).filter(
    (r) => r.source !== 'ai' && isReplacementSafeForXml(r.oldText)
  );
  const existingKeys = new Set(
    combined.map((r) => `${r.oldText.trim()}::${r.newText.trim()}`)
  );

  const pushUnique = (oldText: string, newText: string, source: 'ai' | 'user') => {
    const o = oldText.trim();
    const n = newText.trim();
    if (!o || !n || o === n || !isReplacementSafeForXml(o)) return;
    const key = `${o}::${n}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      combined.push({ oldText: o, newText: n, source });
    }
  };

  for (const issue of form.inlineIssues ?? []) {
    if (issue.status !== 'fixed') continue;
    const oldEx = (issue.excerpt || '').trim();
    const newEx = (issue.fixedValue || '').trim();
    if (!oldEx || !newEx || oldEx === newEx) continue;
    // Nếu đã có cặp ngữ cảnh đầy đủ trong textReplacements bao hàm chỉnh sửa này thì ưu tiên cặp ngữ cảnh đầy đủ
    const alreadyCoveredByContext = combined.some(
      (c) => c.oldText.length > oldEx.length && c.oldText.includes(oldEx) && c.newText.includes(newEx)
    );
    if (!alreadyCoveredByContext) {
      pushUnique(oldEx, newEx, 'user');
    }
  }

  if (form.baselineContent && form.content && form.baselineContent !== form.content) {
    const inferredUser = inferReplacementsFromTextDiff(
      form.baselineContent,
      form.content,
      'user'
    );
    for (const rep of inferredUser) {
      pushUnique(rep.oldText, rep.newText, 'user');
    }
  }

  return normalizeReplacementList(combined);
}

/**
 * Suy luận danh sách thay thế chuỗi theo NGỮ CẢNH ĐẦY ĐỦ (dòng "Nhãn: Giá trị", ô bảng "|", và từng dòng chỉnh sửa tự do)
 * để giữ nguyên 100% định dạng file Word (.docx) và Excel (.xlsx) gốc khi xuất bản chuẩn.
 */
export function inferReplacementsFromTextDiff(
  originalText: string,
  filledText: string,
  source: 'ai' | 'user' = 'user'
): DocumentTextReplacement[] {
  if (!originalText.trim() || !filledText.trim()) return [];
  if (originalText === filledText) return [];
  const origLines = originalText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const fillLines = filledText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const pairs: DocumentTextReplacement[] = [];
  const seen = new Set<string>();

  const pushPair = (oldText: string, newText: string) => {
    const o = oldText.trim();
    const n = newText.trim();
    if (!o || !n || o === n || !isReplacementSafeForXml(o)) return;
    const k = `${o}::${n}`;
    if (seen.has(k)) return;
    seen.add(k);
    pairs.push({ oldText: o, newText: n, source });
  };

  // 1. Khớp theo dòng "Nhãn: Giá trị" -> ưu tiên cả cụm ngữ cảnh "Nhãn: Giá trị" nếu giá trị ngắn/dễ trùng
  for (const orig of origLines) {
    const colonIdx = orig.indexOf(':');
    if (colonIdx > 1 && colonIdx < 60 && !orig.includes('|')) {
      const prefix = orig.slice(0, colonIdx + 1);
      const oldTail = orig.slice(colonIdx + 1).trim();
      if (!oldTail) continue;
      const matchedLine = fillLines.find(
        (fl) => fl.startsWith(prefix) && fl !== orig
      );
      if (matchedLine) {
        const newTail = matchedLine.slice(colonIdx + 1).trim();
        if (newTail && newTail !== oldTail) {
          if (
            oldTail.length < 14 ||
            /^[._…\-\s\d]+$/.test(oldTail) ||
            GENERIC_UNSAFE_REPLACE_RE.test(oldTail)
          ) {
            pushPair(orig, matchedLine);
          } else {
            pushPair(oldTail, newTail);
          }
        }
      }
    }
  }

  // 2. Căn chỉnh LCS theo dòng để bắt cả chỉnh sửa ô bảng ("|") và đoạn văn/điều khoản tự do
  const m = origLines.length;
  const n = fillLines.length;
  if (m > 0 && n > 0 && m * n <= 120_000) {
    const stride = n + 1;
    const dp = new Uint16Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (origLines[i] === fillLines[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + j + 1] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + j + 1];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (origLines[i] === fillLines[j]) {
        i++;
        j++;
        continue;
      }
      const delBlock: string[] = [];
      const addBlock: string[] = [];
      while (i < m && j < n && origLines[i] !== fillLines[j]) {
        if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
          delBlock.push(origLines[i++]);
        } else {
          addBlock.push(fillLines[j++]);
        }
      }
      if (i === m) {
        while (j < n && origLines[m - 1] !== fillLines[j]) addBlock.push(fillLines[j++]);
      } else if (j === n) {
        while (i < m && origLines[i] !== fillLines[n - 1]) delBlock.push(origLines[i++]);
      }

      const pairLen = Math.min(delBlock.length, addBlock.length);
      for (let k = 0; k < pairLen; k++) {
        const oldLine = delBlock[k];
        const newLine = addBlock[k];
        if (!oldLine || !newLine || oldLine === newLine) continue;

        if (oldLine.includes('|') && newLine.includes('|')) {
          const oldCells = oldLine.split('|').map((c) => c.trim());
          const newCells = newLine.split('|').map((c) => c.trim());
          const cellCount = Math.min(oldCells.length, newCells.length);
          for (let cIdx = 0; cIdx < cellCount; cIdx++) {
            const oc = oldCells[cIdx];
            const nc = newCells[cIdx];
            if (oc && nc && oc !== nc && oc.length >= 3 && !GENERIC_UNSAFE_REPLACE_RE.test(oc)) {
              pushPair(oc, nc);
            }
          }
        } else {
          pushPair(oldLine, newLine);
        }
      }
    }
  }

  return pairs;
}

function detectLineLocationLabel(lines: string[], lineIndex: number): string {
  for (let idx = lineIndex; idx >= 0; idx--) {
    const ln = (lines[idx] || '').trim();
    if (!ln) continue;
    if (/^(Điều\s+\d+|ĐIỀU\s+\d+|CHƯƠNG\s+[IVX0-9]+|MỤC\s+\d+|[IVX]+\.\s+)/i.test(ln)) {
      return ln.slice(0, 72);
    }
  }
  const current = (lines[lineIndex] || '').trim();
  if (current.includes('|')) {
    return `Bảng biểu (dòng ${lineIndex + 1})`;
  }
  if (lineIndex <= 5) return `Tiêu đề / Phần mở đầu (dòng ${lineIndex + 1})`;
  return `Dòng ${lineIndex + 1}`;
}

/**
 * Tạo danh sách lịch sử Track-Changes có cấu trúc (Vị trí sửa · Nội dung cũ → Nội dung mới · Người sửa · Thời gian sửa)
 * bằng cách đối chiếu giữa bản trước và bản sau khi lưu.
 */
export function extractTrackChangeAuditEntries(params: {
  baselineText: string;
  currentText: string;
  actorId?: string;
  actorName: string;
  editedAt?: string;
}): DocumentTrackChangeEntry[] {
  const prevLines = (params.baselineText || '').replace(/\r\n/g, '\n').split('\n');
  const nextLines = (params.currentText || '').replace(/\r\n/g, '\n').split('\n');
  if (prevLines.join('\n') === nextLines.join('\n')) return [];

  const editedAt = params.editedAt || new Date().toISOString();
  const entries: DocumentTrackChangeEntry[] = [];
  const m = prevLines.length;
  const n = nextLines.length;

  if (m * n <= 160_000) {
    const stride = n + 1;
    const dp = new Uint16Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (prevLines[i].trim() === nextLines[j].trim()) {
          dp[i * stride + j] = dp[(i + 1) * stride + j + 1] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + j + 1];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    let seq = 0;
    while (i < m && j < n) {
      if (prevLines[i].trim() === nextLines[j].trim()) {
        i++;
        j++;
        continue;
      }
      const startLine = j;
      const delLines: string[] = [];
      const addLines: string[] = [];
      while (i < m && j < n && prevLines[i].trim() !== nextLines[j].trim()) {
        if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
          if (prevLines[i].trim()) delLines.push(prevLines[i].trim());
          i++;
        } else {
          if (nextLines[j].trim()) addLines.push(nextLines[j].trim());
          j++;
        }
      }
      if (delLines.length > 0 || addLines.length > 0) {
        const pairCount = Math.max(delLines.length, addLines.length);
        if (pairCount <= 4) {
          for (let k = 0; k < pairCount; k++) {
            const oldT = delLines[k] || '(Thêm mới)';
            const newT = addLines[k] || '(Đã xóa)';
            if (oldT === newT) continue;
            entries.push({
              id: `tc-${Date.now()}-${seq++}`,
              location: detectLineLocationLabel(nextLines, Math.min(startLine + k, nextLines.length - 1)),
              oldText: oldT.slice(0, 260),
              newText: newT.slice(0, 260),
              actorId: params.actorId,
              actorName: params.actorName,
              editedAt,
            });
          }
        } else {
          entries.push({
            id: `tc-${Date.now()}-${seq++}`,
            location: detectLineLocationLabel(nextLines, Math.min(startLine, nextLines.length - 1)),
            oldText: (delLines.join(' | ') || '(Thêm mới)').slice(0, 280),
            newText: (addLines.join(' | ') || '(Đã xóa)').slice(0, 280),
            actorId: params.actorId,
            actorName: params.actorName,
            editedAt,
          });
        }
      }
    }

    const tailDel: string[] = [];
    while (i < m) {
      if (prevLines[i].trim()) tailDel.push(prevLines[i].trim());
      i++;
    }
    const tailAdd: string[] = [];
    const tailStart = j;
    while (j < n) {
      if (nextLines[j].trim()) tailAdd.push(nextLines[j].trim());
      j++;
    }
    if (tailDel.length > 0 || tailAdd.length > 0) {
      entries.push({
        id: `tc-${Date.now()}-${seq++}`,
        location: detectLineLocationLabel(nextLines, Math.min(tailStart, nextLines.length - 1)),
        oldText: (tailDel.join(' | ') || '(Thêm mới)').slice(0, 280),
        newText: (tailAdd.join(' | ') || '(Đã xóa)').slice(0, 280),
        actorId: params.actorId,
        actorName: params.actorName,
        editedAt,
      });
    }
  } else {
    entries.push({
      id: `tc-${Date.now()}-0`,
      location: 'Toàn văn bản',
      oldText: params.baselineText.slice(0, 200),
      newText: params.currentText.slice(0, 200),
      actorId: params.actorId,
      actorName: params.actorName,
      editedAt,
    });
  }

  return entries.slice(0, 60);
}

/** Chuyển văn bản Unicode tiếng Việt sang chuỗi RTF chuẩn (mở trực tiếp bằng Word / LibreOffice / Google Docs) */
export function encodeRtfUnicodeText(input: string): string {
  const normalized = (input || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code === 0x0a) {
      out += '\\par\n';
    } else if (code === 0x09) {
      out += '\\tab ';
    } else if (code === 0x5c || code === 0x7b || code === 0x7d) {
      out += `\\${normalized[i]}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += normalized[i];
    } else {
      const signed = code > 32767 ? code - 65536 : code;
      out += `\\u${signed}?`;
    }
  }
  return out;
}

/** Xuất tệp Word chuẩn định dạng Rich Text Format (.rtf) hỗ trợ 100% tiếng Việt Unicode */
export function downloadRealRtfDocumentFile(params: {
  title: string;
  content: string;
  projectCode?: string;
}): void {
  if (typeof document === 'undefined') return;
  const rtfBody = encodeRtfUnicodeText(params.content);
  const rtf = `{\\rtf1\\ansi\\ansicpg1258\\deff0\\uc1{\\fonttbl{\\f0\\froman\\fcharset163 Times New Roman;}}\\paperw11906\\paperh16838\\margl1134\\margr1134\\margt1134\\margb1134\\f0\\fs26\\sl300\\slmult1 ${rtfBody}}`;
  const blob = new Blob([rtf], { type: 'application/rtf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeBase = (params.title || 'Bieu_Mau').replace(/[\\/:*?"<>|]+/g, '_');
  a.href = url;
  a.download = `Ban_Chuan_${params.projectCode ? `${params.projectCode}_` : ''}${safeBase}.rtf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1800);
}

/** Xuất văn bản sạch sang tệp Word (.rtf) hoặc tải trực tiếp tệp gốc .docx/.xlsx đã ghi đè in-place */
export function downloadWordRtfFallbackFile(params: {
  title: string;
  content: string;
  projectCode?: string;
}): void {
  downloadRealRtfDocumentFile(params);
}

/** Xuất bảng biểu / văn bản sạch sang Excel (.xlsx) chuẩn khi tệp nguồn không phải .xlsx */
export function exportCleanSpreadsheetFile(params: {
  title: string;
  content: string;
  projectCode?: string;
}): { ok: boolean; fileName: string } {
  const lines = (params.content || '').replace(/\r\n/g, '\n').split('\n');
  const rows: Array<Array<string | number>> = [
    [`BẢN CHUẨN: ${params.title}`],
    [],
  ];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      rows.push([]);
      continue;
    }
    if (trimmed.includes('|')) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:\s]+$/.test(c))) continue;
      rows.push(cells);
    } else {
      rows.push([trimmed]);
    }
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const colWidths: Array<{ wch: number }> = [];
  for (const row of rows) {
    row.forEach((val, cIdx) => {
      const len = Math.min(60, Math.max(12, String(val ?? '').length + 4));
      if (!colWidths[cIdx] || colWidths[cIdx].wch < len) {
        colWidths[cIdx] = { wch: len };
      }
    });
  }
  ws['!cols'] = colWidths;
  XLSX.utils.book_append_sheet(wb, ws, 'BanChuan');

  const safeBase = (params.title || 'Bieu_Mau').replace(/[\\/:*?"<>|]+/g, '_');
  const downloadName = `Ban_Chuan_${params.projectCode ? `${params.projectCode}_` : ''}${safeBase}.xlsx`;

  if (typeof document !== 'undefined') {
    const outArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array;
    const u8 = outArray instanceof Uint8Array ? outArray : new Uint8Array(outArray);
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    const blob = new Blob([copy.buffer], { type: XLSX_MIME });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1800);
  }

  return { ok: true, fileName: downloadName };
}

export async function exportFormatPreservingOfficeFile(params: {
  form: Pick<
    ProjectPaymentStageForm,
    | 'id'
    | 'title'
    | 'templateId'
    | 'sourceFileName'
    | 'sourceFileUrl'
    | 'originalFileBase64'
    | 'originalFileMimeType'
    | 'originalFileFormat'
    | 'textReplacements'
    | 'inlineIssues'
  > & {
    baselineContent?: string;
    content?: string;
  };
  template?: Pick<
    ProjectDocumentTemplate,
    'id' | 'fileName' | 'fileUrl' | 'originalFileBase64' | 'originalFileMimeType' | 'originalFileFormat'
  > | null;
  projectCode?: string;
}): Promise<{ ok: boolean; fileName?: string; format?: OfficeTemplateFormat; error?: string }> {
  const { form, template, projectCode } = params;
  const format =
    form.originalFileFormat ||
    template?.originalFileFormat ||
    detectOfficeFormat(form.sourceFileName || template?.fileName, form.originalFileMimeType);

  if (!format) {
    return {
      ok: false,
      error:
        'Biểu mẫu này chưa gắn tệp gốc định dạng Word (.docx) hoặc Excel (.xlsx). Vui lòng tải lên file .docx hoặc .xlsx để xuất giữ nguyên định dạng.',
    };
  }

  const originalBuffer = await resolveOriginalOfficeBuffer({ form, template });
  if (!originalBuffer) {
    return {
      ok: false,
      error:
        'Không tìm thấy tệp nhị phân gốc của biểu mẫu này. Vui lòng tải lại file .docx / .xlsx gốc một lần để lưu giữ bản nhị phân.',
    };
  }

  const replacements = collectAllFormReplacements(form);

  let outBytes: Uint8Array;
  let mimeType: string;
  if (format === 'docx') {
    outBytes = await applyReplacementsToDocxBuffer(originalBuffer, replacements);
    mimeType = DOCX_MIME;
  } else {
    outBytes = await applyReplacementsToXlsxBuffer(originalBuffer, replacements);
    mimeType = XLSX_MIME;
  }

  const rawBaseName = (form.sourceFileName || template?.fileName || form.title || 'Bieu_Mau')
    .replace(/\.(docx|xlsx)$/i, '')
    .trim();
  const safeBase = rawBaseName.replace(/[\\/:*?"<>|]+/g, '_');
  const prefix = projectCode ? `${projectCode}_` : '';
  const downloadName = `Ban_Chuan_${prefix}${safeBase}.${format}`;

  if (typeof document !== 'undefined') {
    const arrayCopy = new Uint8Array(outBytes.byteLength);
    arrayCopy.set(outBytes);
    const blob = new Blob([arrayCopy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1800);
  }

  return { ok: true, fileName: downloadName, format };
}

