import * as XLSX from 'xlsx';
import {
  ContractAppendixItem,
  DocumentTextReplacement,
  DocumentTrackChangeEntry,
  OfficeTemplateFormat,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
} from '../types/nikkoh';
import { cleanVietnameseDiacritics, normalizeVietnameseNFC } from './vietnameseNfc';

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

  // Chuẩn hóa NFC nội bộ cho từng token nếu có dấu tách rời / NFD để khớp chuỗi chính xác 100%
  // (không đụng chạm <w:rPr>, font, cỡ chữ hay bảng biểu)
  for (const tok of tokens) {
    if (/[\u0300-\u036f]/.test(tok.text) || /[aăâeêioôơuưyAĂÂEÊIOÔƠUƯY][`´˜]/.test(tok.text)) {
      const nfc = normalizeVietnameseNFC(tok.text);
      if (nfc !== tok.text) {
        tok.text = nfc;
        changed = true;
      }
    }
  }

  for (const rep of replacements) {
    const oldText = normalizeVietnameseNFC(rep.oldText || '').trim();
    const newText = normalizeVietnameseNFC(rep.newText ?? '');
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

const WORD_SIGNATURE_RE =
  /(ĐẠI DIỆN BÊN|ĐẠI DIỆN CHỦ ĐẦU TƯ|ĐẠI DIỆN NHÀ THẦU|BÊN GIAO|BÊN NHẬN|NGƯỜI ĐỀ NGHỊ|NGƯỜI LẬP|PHÒNG KẾ TOÁN|BAN GIÁM ĐỐC|GIÁM ĐỐC DỰ ÁN|TỔNG GIÁM ĐỐC|FOR AND ON BEHALF|REPRESENTATIVE OF|KÝ,\s*GHI RÕ HỌ TÊN|KÝ TÊN,\s*ĐÓNG DẤU|ĐỂ CHỨNG MINH|IN WITNESS WHEREOF)/i;

const WORD_HEADING_RE =
  /^(Điều\s+\d+|ĐIỀU\s+\d+|CHƯƠNG\s+[IVX0-9]+|PHỤ LỤC\s+[A-Z0-9]+|Article\s+\d+|Section\s+\d+|Clause\s+\d+|[IVX]+\.\s+)/i;

function extractPlainTextFromWordXmlFragment(xmlFrag: string): string {
  const plain = xmlFrag
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return normalizeVietnameseNFC(plain);
}

/**
 * Bổ sung thuộc tính chống ngắt trang OOXML (<w:widowControl/>, <w:keepNext/>, <w:keepLines/>)
 * vào đúng <w:pPr> của đoạn văn Word mà KHÔNG làm thay đổi font, cỡ chữ, màu sắc hay khoảng cách gốc.
 */
function injectWordParagraphPrFlags(
  pXml: string,
  flags: { widowControl?: boolean; keepNext?: boolean; keepLines?: boolean }
): string {
  const openMatch = pXml.match(/^<w:p\b[^>]*>/);
  if (!openMatch) return pXml;

  const pPrMatch = pXml.match(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>|<w:pPr\b[^>]*\/>/);
  if (pPrMatch) {
    let pPr = pPrMatch[0];
    if (flags.widowControl) {
      pPr = pPr.replace(/<w:widowControl\b[^>]*w:val="0"[^>]*\/>/g, '');
    }
    const tagsToAdd: string[] = [];
    if (flags.keepNext && !/<w:keepNext\b/.test(pPr)) tagsToAdd.push('<w:keepNext/>');
    if (flags.keepLines && !/<w:keepLines\b/.test(pPr)) tagsToAdd.push('<w:keepLines/>');
    if (flags.widowControl && !/<w:widowControl\b/.test(pPr)) tagsToAdd.push('<w:widowControl/>');
    if (tagsToAdd.length === 0) return pXml;

    const updatedPPr = pPr.endsWith('/>')
      ? `<w:pPr>${tagsToAdd.join('')}</w:pPr>`
      : pPr.replace(/<\/w:pPr>$/, `${tagsToAdd.join('')}</w:pPr>`);
    return pXml.replace(pPrMatch[0], updatedPPr);
  }

  const tagsToAdd: string[] = [];
  if (flags.keepNext) tagsToAdd.push('<w:keepNext/>');
  if (flags.keepLines) tagsToAdd.push('<w:keepLines/>');
  if (flags.widowControl) tagsToAdd.push('<w:widowControl/>');
  if (tagsToAdd.length === 0) return pXml;

  return `${openMatch[0]}<w:pPr>${tagsToAdd.join('')}</w:pPr>${pXml.slice(openMatch[0].length)}`;
}

/**
 * Khóa dòng bảng Word (<w:tr>) bằng <w:cantSplit/> để không bao giờ bị xé đôi sang 2 trang.
 */
function injectWordTableRowCantSplit(trXml: string, keepWithNextRow: boolean): string {
  let out = trXml;
  const trOpen = out.match(/^<w:tr\b[^>]*>/);
  if (trOpen) {
    const trPrMatch = out.match(/<w:trPr\b[^>]*>[\s\S]*?<\/w:trPr>|<w:trPr\b[^>]*\/>/);
    if (trPrMatch) {
      if (!/<w:cantSplit\b/.test(trPrMatch[0])) {
        const nextTrPr = trPrMatch[0].endsWith('/>')
          ? '<w:trPr><w:cantSplit/></w:trPr>'
          : trPrMatch[0].replace(/<\/w:trPr>$/, '<w:cantSplit/></w:trPr>');
        out = out.replace(trPrMatch[0], nextTrPr);
      }
    } else {
      out = `${trOpen[0]}<w:trPr><w:cantSplit/></w:trPr>${out.slice(trOpen[0].length)}`;
    }
  }

  if (keepWithNextRow) {
    out = out.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (pXml) =>
      injectWordParagraphPrFlags(pXml, { keepNext: true, keepLines: true, widowControl: true })
    );
  } else {
    out = out.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (pXml) =>
      injectWordParagraphPrFlags(pXml, { keepLines: true, widowControl: true })
    );
  }
  return out;
}

/**
 * Chống ngắt trang giữa khối Chữ ký & chống trang cuối thừa vài dòng trống trong `word/document.xml`:
 * - Bật <w:widowControl/> cho toàn bộ đoạn văn.
 * - Gắn <w:keepNext/><w:keepLines/> cho tiêu đề Điều/Khoản/Chương.
 * - Khóa toàn bộ bảng chữ ký & các dòng bảng ngắn bằng <w:cantSplit/> + <w:keepNext/>.
 * - Khóa 1–2 đoạn kết ngắn ngay trước khối chữ ký bằng <w:keepNext/> để khối chữ ký KHÔNG BAO GIỜ bị rơi lẻ sang trang trắng cuối.
 * Tuyệt đối giữ nguyên 100% <w:rPr>, font chữ, cỡ chữ, màu sắc, viền & độ rộng cột bảng gốc!
 */
function applyWordPaginationAndSignatureProtection(xml: string): string {
  if (!xml || !xml.includes('<w:body')) return xml;
  const bodyMatch = xml.match(/(<w:body\b[^>]*>)([\s\S]*?)(<\/w:body>)/);
  if (!bodyMatch) return xml;

  const [, bodyOpen, bodyInner, bodyClose] = bodyMatch;

  // Tách các khối cấp 1 trong <w:body> (<w:p>, <w:tbl>, và các phần khác như <w:sectPr>) mà không dùng nested regex lỗi
  const tokens: Array<{ kind: 'p' | 'tbl' | 'other'; raw: string; text: string; isSignature: boolean }> = [];
  let cursor = 0;
  const len = bodyInner.length;

  const findMatchingClose = (tag: 'w:p' | 'w:tbl', startPos: number): number => {
    const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'g');
    const closeTag = `</${tag}>`;
    let depth = 0;
    let pos = startPos;
    while (pos < len) {
      const nextOpen = bodyInner.indexOf(`<${tag}`, pos);
      const nextClose = bodyInner.indexOf(closeTag, pos);
      if (nextClose === -1) return -1;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const afterName = bodyInner[nextOpen + tag.length + 1];
        if (afterName === '>' || afterName === ' ' || afterName === '/' || afterName === '\t' || afterName === '\n') {
          const tagEnd = bodyInner.indexOf('>', nextOpen);
          if (tagEnd === -1) return -1;
          const isSelfClosing = bodyInner[tagEnd - 1] === '/';
          if (!isSelfClosing) depth += 1;
          pos = tagEnd + 1;
          continue;
        }
        pos = nextOpen + tag.length + 1;
        continue;
      }
      depth -= 1;
      pos = nextClose + closeTag.length;
      if (depth <= 0) return pos;
    }
    void openRe;
    return -1;
  };

  while (cursor < len) {
    const nextP = bodyInner.indexOf('<w:p', cursor);
    const nextTbl = bodyInner.indexOf('<w:tbl', cursor);
    const candidates: Array<{ kind: 'p' | 'tbl'; pos: number; tag: 'w:p' | 'w:tbl' }> = [];
    if (nextP !== -1) candidates.push({ kind: 'p', pos: nextP, tag: 'w:p' });
    if (nextTbl !== -1) candidates.push({ kind: 'tbl', pos: nextTbl, tag: 'w:tbl' });

    if (candidates.length === 0) {
      tokens.push({ kind: 'other', raw: bodyInner.slice(cursor), text: '', isSignature: false });
      break;
    }

    candidates.sort((a, b) => a.pos - b.pos);
    const first = candidates[0];

    // Kiểm tra đúng tên thẻ (tránh nhầm <w:pPr>, <w:tblPr>...)
    const charAfter = bodyInner[first.pos + first.tag.length + 1];
    if (charAfter !== '>' && charAfter !== ' ' && charAfter !== '/' && charAfter !== '\t' && charAfter !== '\n') {
      tokens.push({
        kind: 'other',
        raw: bodyInner.slice(cursor, first.pos + first.tag.length + 1),
        text: '',
        isSignature: false,
      });
      cursor = first.pos + first.tag.length + 1;
      continue;
    }

    if (first.pos > cursor) {
      tokens.push({ kind: 'other', raw: bodyInner.slice(cursor, first.pos), text: '', isSignature: false });
    }

    const closeEnd = findMatchingClose(first.tag, first.pos);
    if (closeEnd === -1) {
      tokens.push({ kind: 'other', raw: bodyInner.slice(first.pos), text: '', isSignature: false });
      break;
    }

    const raw = bodyInner.slice(first.pos, closeEnd);
    const text = extractPlainTextFromWordXmlFragment(raw);
    const isSignature = WORD_SIGNATURE_RE.test(text);
    tokens.push({ kind: first.kind, raw, text, isSignature });
    cursor = closeEnd;
  }

  // Tìm vùng chữ ký (từ 30% cuối tài liệu trở đi) để khóa dính cùng 1–2 dòng dẫn ngay phía trên
  const signatureTokenIndices = new Set<number>();
  const anchorPreSigIndices = new Set<number>();
  const lateThreshold = Math.floor(tokens.length * 0.55);

  for (let i = lateThreshold; i < tokens.length; i++) {
    const tk = tokens[i];
    if ((tk.kind === 'tbl' || tk.kind === 'p') && tk.isSignature) {
      signatureTokenIndices.add(i);
      // Nếu là chữ ký dạng đoạn văn (không nằm trong bảng), khóa các đoạn ngắn phía sau thuộc cùng cụm chữ ký
      if (tk.kind === 'p') {
        for (let j = i + 1; j < Math.min(tokens.length, i + 8); j++) {
          if (tokens[j].kind === 'p' && tokens[j].text.length <= 120) {
            signatureTokenIndices.add(j);
          } else if (tokens[j].kind === 'tbl') {
            signatureTokenIndices.add(j);
            break;
          }
        }
      }
      // Neo tối đa 2 đoạn văn ngắn ngay trước khối chữ ký để kéo kèm chữ ký không bị rớt trang lẻ
      let anchored = 0;
      for (let back = i - 1; back >= Math.max(0, i - 4) && anchored < 2; back--) {
        const prev = tokens[back];
        if (prev.kind === 'p') {
          if (prev.text.length === 0) {
            anchorPreSigIndices.add(back);
          } else if (prev.text.length <= 280) {
            anchorPreSigIndices.add(back);
            anchored += 1;
          } else {
            break;
          }
        } else if (prev.kind === 'tbl') {
          break;
        }
      }
    }
  }

  const LIQUIDATION_HEADING_RE =
    /BI[EÊ]N\s+B[AẢ]N\s+THANH\s+L[YÝ]\s+H[OỢ]P\s+[ĐD][OỒ]NG/i;

  const hasMeaningfulFollowingContent = (fromIndex: number): boolean => {
    for (let j = fromIndex + 1; j < tokens.length; j++) {
      const nextTk = tokens[j];
      if (nextTk.kind === 'other') continue;
      if (nextTk.text.trim().length > 0) return true;
    }
    return false;
  };

  const nextTokenAlreadyHasPageBreak = (fromIndex: number): boolean => {
    for (let j = fromIndex + 1; j < tokens.length; j++) {
      const nextTk = tokens[j];
      if (nextTk.kind === 'other') continue;
      if (
        /w:br\b[^>]*w:type="page"/i.test(nextTk.raw) ||
        /w:pageBreakBefore/i.test(nextTk.raw)
      ) {
        return true;
      }
      if (nextTk.text.trim().length > 0) {
        return false;
      }
    }
    return false;
  };

  const rebuilt = tokens.map((tk, idx) => {
    if (tk.kind === 'p') {
      const isLiquidationHeading =
        LIQUIDATION_HEADING_RE.test(tk.text) && tk.text.length <= 120;
      const isHeading = WORD_HEADING_RE.test(tk.text) && tk.text.length <= 160;
      const isAnchored = anchorPreSigIndices.has(idx);
      const isSigPara = signatureTokenIndices.has(idx);
      const nextIsSig = signatureTokenIndices.has(idx + 1);

      const prevRaw = idx > 0 ? tokens[idx - 1].raw : '';
      const alreadyHasBreakBefore =
        /w:br\b[^>]*w:type="page"/i.test(prevRaw) ||
        /w:pageBreakBefore/i.test(tk.raw);
      const pageBreakPrefix =
        isLiquidationHeading && idx > 0 && !alreadyHasBreakBefore
          ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
          : '';

      if (isHeading || isLiquidationHeading || isAnchored || (isSigPara && nextIsSig)) {
        return (
          pageBreakPrefix +
          injectWordParagraphPrFlags(tk.raw, {
            widowControl: true,
            keepNext: true,
            keepLines: true,
          })
        );
      }
      if (isSigPara) {
        const sigPageBreakSuffix =
          !nextIsSig &&
          hasMeaningfulFollowingContent(idx) &&
          !nextTokenAlreadyHasPageBreak(idx)
            ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
            : '';
        return (
          injectWordParagraphPrFlags(tk.raw, {
            widowControl: true,
            keepLines: true,
          }) + sigPageBreakSuffix
        );
      }
      return injectWordParagraphPrFlags(tk.raw, { widowControl: true });
    }

    if (tk.kind === 'tbl') {
      const isSigTbl = signatureTokenIndices.has(idx) || tk.isSignature;
      const rowMatches = tk.raw.match(/<w:tr\b[\s\S]*?<\/w:tr>/g);
      if (!rowMatches || rowMatches.length === 0) return tk.raw;

      let rowIdx = 0;
      const updatedTbl = tk.raw.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (trXml) => {
        const currentRowIdx = rowIdx++;
        const rowTextLen = extractPlainTextFromWordXmlFragment(trXml).length;
        if (isSigTbl) {
          const isNotLastRow = currentRowIdx < rowMatches.length - 1;
          return injectWordTableRowCantSplit(trXml, isNotLastRow);
        }
        // Với bảng dữ liệu thường: chống xé đôi từng dòng ngắn (<= 450 ký tự)
        if (rowTextLen <= 450) {
          return injectWordTableRowCantSplit(trXml, false);
        }
        return trXml;
      });
      if (
        isSigTbl &&
        hasMeaningfulFollowingContent(idx) &&
        !nextTokenAlreadyHasPageBreak(idx)
      ) {
        return `${updatedTbl}<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
      }
      return updatedTbl;
    }

    return tk.raw;
  });

  return xml.replace(bodyMatch[0], `${bodyOpen}${rebuilt.join('')}${bodyClose}`);
}

function extractPreferredWordFontAndSizeXml(docXml: string): {
  rFontsXml: string;
  szXml: string;
} {
  const fontMatch = docXml.match(/<w:rFonts\b[^>]*\/>/);
  const szMatch = docXml.match(/<w:sz\b[^>]*w:val="(\d+)"[^>]*\/>/);
  const szVal = szMatch ? Number(szMatch[1]) : 24;
  const clampedSz = Number.isFinite(szVal) && szVal >= 20 && szVal <= 28 ? szVal : 24;
  return {
    rFontsXml:
      fontMatch?.[0] ||
      '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>',
    szXml: `<w:sz w:val="${clampedSz}"/><w:szCs w:val="${clampedSz}"/>`,
  };
}

function buildAppendixWordParagraph(params: {
  text: string;
  rFontsXml: string;
  szXml: string;
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right' | 'both';
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  spaceBefore?: number;
  spaceAfter?: number;
}): string {
  const pPrParts: string[] = [];
  if (params.pageBreakBefore) pPrParts.push('<w:pageBreakBefore/>');
  if (params.keepNext) pPrParts.push('<w:keepNext/>');
  if (params.keepLines) pPrParts.push('<w:keepLines/>');
  pPrParts.push('<w:widowControl/>');
  pPrParts.push(
    `<w:spacing w:before="${params.spaceBefore ?? 40}" w:after="${params.spaceAfter ?? 60}" w:line="276" w:lineRule="auto"/>`
  );
  if (params.align) pPrParts.push(`<w:jc w:val="${params.align}"/>`);
  const rPrParts = [
    params.rFontsXml,
    params.bold ? '<w:b/><w:bCs/>' : '',
    params.italic ? '<w:i/><w:iCs/>' : '',
    params.szXml,
  ]
    .filter(Boolean)
    .join('');
  const cleanText = cleanVietnameseDiacritics(params.text || '');
  return `<w:p><w:pPr>${pPrParts.join('')}</w:pPr><w:r><w:rPr>${rPrParts}</w:rPr><w:t xml:space="preserve">${encodeXmlText(
    cleanText
  )}</w:t></w:r></w:p>`;
}

function buildAppendixWordDataTable(
  rows: string[][],
  rFontsXml: string,
  szXml: string
): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const totalWidth = 9600;
  const colWidth = Math.floor(totalWidth / colCount);
  const tblGrid = Array.from({ length: colCount })
    .map(() => `<w:gridCol w:w="${colWidth}"/>`)
    .join('');

  const trXml = rows
    .map((cells, rIdx) => {
      const isHeader = rIdx === 0;
      const trPr = `<w:trPr><w:cantSplit/>${isHeader ? '<w:tblHeader/>' : ''}</w:trPr>`;
      const tcXml = Array.from({ length: colCount })
        .map((_, cIdx) => {
          const val = cleanVietnameseDiacritics(cells[cIdx] ?? '');
          const isNumeric = /^[\d.,]+(\s*(VNĐ|VND|%|đ|tháng|ngày))?$/i.test(val.trim());
          const align = isHeader ? 'center' : isNumeric ? 'right' : 'left';
          const shd = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
          const tcPr = `<w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/>${shd}<w:tcMar><w:top w:w="70" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>`;
          const pXml = buildAppendixWordParagraph({
            text: val,
            rFontsXml,
            szXml: '<w:sz w:val="21"/><w:szCs w:val="21"/>',
            bold: isHeader,
            align,
            keepLines: true,
            spaceBefore: 20,
            spaceAfter: 20,
          });
          return `<w:tc>${tcPr}${pXml}</w:tc>`;
        })
        .join('');
      return `<w:tr>${trPr}${tcXml}</w:tr>`;
    })
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="475569"/><w:left w:val="single" w:sz="4" w:space="0" w:color="475569"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="475569"/><w:right w:val="single" w:sz="4" w:space="0" w:color="475569"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/></w:tblBorders></w:tblPr><w:tblGrid>${tblGrid}</w:tblGrid>${trXml}</w:tbl>`;
}

function buildAppendixSignatureBlockXml(rFontsXml: string, szXml: string): string {
  const colW = 4800;
  const makeCell = (sideTitle: string) => {
    const p1 = buildAppendixWordParagraph({
      text: sideTitle,
      rFontsXml,
      szXml,
      bold: true,
      align: 'center',
      keepNext: true,
      keepLines: true,
      spaceBefore: 40,
      spaceAfter: 20,
    });
    const p2 = buildAppendixWordParagraph({
      text: '(Ký, ghi rõ họ tên và đóng dấu)',
      rFontsXml,
      szXml: '<w:sz w:val="20"/><w:szCs w:val="20"/>',
      italic: true,
      align: 'center',
      keepLines: true,
      spaceBefore: 0,
      spaceAfter: 820,
    });
    return `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr>${p1}${p2}</w:tc>`;
  };
  const anchorLine = buildAppendixWordParagraph({
    text: 'Phụ lục này là bộ phận không tách rời của Hợp đồng và có hiệu lực pháp lý như Hợp đồng.',
    rFontsXml,
    szXml,
    italic: true,
    align: 'left',
    keepNext: true,
    keepLines: true,
    spaceBefore: 140,
    spaceAfter: 100,
  });
  const sigTable = `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="${colW}"/><w:gridCol w:w="${colW}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${makeCell(
    'ĐẠI DIỆN BÊN A'
  )}${makeCell('ĐẠI DIỆN BÊN B')}</w:tr></w:tbl>`;
  return `${anchorLine}${sigTable}`;
}

function buildAppendicesWordXml(
  appendices: ContractAppendixItem[],
  docXml: string
): string {
  if (!appendices || appendices.length === 0) return '';
  const sorted = [...appendices].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const { rFontsXml, szXml } = extractPreferredWordFontAndSizeXml(docXml);
  const parts: string[] = [];

  sorted.forEach((app, idx) => {
    const code = `PHỤ LỤC ${String(idx + 1).padStart(2, '0')}`;
    const titleUpper = cleanVietnameseDiacritics(app.title || 'Đính kèm').toUpperCase();
    parts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    parts.push(
      buildAppendixWordParagraph({
        text: `${code}: ${titleUpper}`,
        rFontsXml,
        szXml: '<w:sz w:val="26"/><w:szCs w:val="26"/>',
        bold: true,
        align: 'center',
        keepNext: true,
        keepLines: true,
        spaceBefore: 60,
        spaceAfter: 120,
      })
    );
    if (app.fileName && app.sourceType === 'UPLOADED_FILE') {
      parts.push(
        buildAppendixWordParagraph({
          text: `(Tài liệu đính kèm gốc: ${app.fileName})`,
          rFontsXml,
          szXml: '<w:sz w:val="20"/><w:szCs w:val="20"/>',
          italic: true,
          align: 'center',
          keepNext: true,
          spaceBefore: 0,
          spaceAfter: 100,
        })
      );
    }

    const bodyText = cleanVietnameseDiacritics(app.content || '').replace(/\r\n/g, '\n');
    const lines = bodyText.split('\n');
    let pendingTable: string[][] = [];
    const flushTbl = () => {
      if (pendingTable.length === 0) return;
      const valid = pendingTable.filter((r) => !r.every((c) => /^[-:\s]+$/.test(c)));
      if (valid.length > 0) {
        parts.push(buildAppendixWordDataTable(valid, rFontsXml, szXml));
      }
      pendingTable = [];
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (trimmed.includes('|') && trimmed.split('|').length >= 3) {
        const cells = trimmed
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        pendingTable.push(cells);
        continue;
      }
      flushTbl();
      if (!trimmed) {
        parts.push(
          buildAppendixWordParagraph({
            text: '',
            rFontsXml,
            szXml,
            spaceBefore: 20,
            spaceAfter: 20,
          })
        );
        continue;
      }
      const isHeading =
        /^(PHỤ LỤC|ĐIỀU\s+\d+|Điều\s+\d+|[IVX]+\.\s+|TỔNG\s+CỘNG)/i.test(trimmed);
      parts.push(
        buildAppendixWordParagraph({
          text: trimmed,
          rFontsXml,
          szXml,
          bold: isHeading,
          align: isHeading ? 'left' : 'both',
          keepNext: isHeading && !/^TỔNG\s+CỘNG/i.test(trimmed),
        })
      );
    }
    flushTbl();

    if (app.imageDataUrl && !bodyText.trim()) {
      parts.push(
        buildAppendixWordParagraph({
          text: `[Hình ảnh / bản scan Phụ lục đính kèm: ${app.fileName || app.title} — vui lòng xuất PDF để xem trực tiếp ảnh trong trang này]`,
          rFontsXml,
          szXml,
          italic: true,
          align: 'center',
        })
      );
    }

    const hasOwnSig = /ĐẠI DIỆN BÊN\s*A|ĐẠI DIỆN BÊN\s*B|ĐẠI DIỆN CHỦ ĐẦU TƯ|ĐẠI DIỆN NHÀ THẦU/i.test(
      bodyText
    );
    if (!hasOwnSig) {
      parts.push(buildAppendixSignatureBlockXml(rFontsXml, szXml));
    }
  });

  return parts.join('');
}

function injectAppendicesIntoWordDocumentXml(
  docXml: string,
  appendices?: ContractAppendixItem[]
): string {
  if (!appendices || appendices.length === 0 || !docXml.includes('</w:body>')) {
    return docXml;
  }
  const appendixXml = buildAppendicesWordXml(appendices, docXml);
  if (!appendixXml) return docXml;

  const sectPrIdx = docXml.lastIndexOf('<w:sectPr');
  const bodyEndIdx = docXml.lastIndexOf('</w:body>');
  if (sectPrIdx !== -1 && sectPrIdx < bodyEndIdx) {
    return `${docXml.slice(0, sectPrIdx)}${appendixXml}${docXml.slice(sectPrIdx)}`;
  }
  return `${docXml.slice(0, bodyEndIdx)}${appendixXml}${docXml.slice(bodyEndIdx)}`;
}

/**
 * Ghi đè trực tiếp các cặp chuỗi `(oldText -> newText)` vào bên trong
 * `word/document.xml`, `word/header*.xml`, `word/footer*.xml` của tệp `.docx` gốc,
 * chèn khóa chống ngắt trang khối chữ ký OOXML & tự động nối các Phụ lục đính kèm vào trang riêng phía sau!
 */
export async function applyReplacementsToDocxBuffer(
  originalBuffer: ArrayBuffer,
  replacements: DocumentTextReplacement[],
  appendices?: ContractAppendixItem[]
): Promise<Uint8Array> {
  const cleanReplacements = normalizeReplacementList(replacements);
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
    let updatedXml =
      cleanReplacements.length > 0
        ? applyReplacementsToWordXml(xml, cleanReplacements)
        : xml;
    if (entry.name === 'word/document.xml') {
      updatedXml = injectAppendicesIntoWordDocumentXml(updatedXml, appendices);
      updatedXml = applyWordPaginationAndSignatureProtection(updatedXml);
    }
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
    const newText = cleanVietnameseDiacritics(item.newText ?? '').trim();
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

/** Chuyển văn bản Unicode tiếng Việt (chuẩn NFC liền dấu) sang chuỗi RTF chuẩn (mở trực tiếp bằng Word / LibreOffice / Google Docs) */
export function encodeRtfUnicodeText(input: string): string {
  const normalized = cleanVietnameseDiacritics(input || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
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

/** Xuất tệp Word chuẩn định dạng Rich Text Format (.rtf) chuẩn NFC, có khóa chống xé khối chữ ký, ghép Phụ lục ngắt trang & tự cân trang A4 */
export function downloadRealRtfDocumentFile(params: {
  title: string;
  content: string;
  projectCode?: string;
  appendices?: ContractAppendixItem[];
}): void {
  if (typeof document === 'undefined') return;
  const cleanContent = cleanVietnameseDiacritics(params.content || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const lines = cleanContent.split('\n');
  const hasAppendices = Boolean(params.appendices && params.appendices.length > 0);

  // Ước lượng số dòng hiển thị trên khổ A4 (~42 dòng/trang ở 13pt). Nếu tràn <= 8 dòng sang trang cuối, tự co nhẹ lề & giãn dòng!
  const estimatedVisualLines = lines.reduce(
    (sum, ln) => sum + Math.max(1, Math.ceil(ln.length / 82)),
    0
  );
  const LINES_PER_A4 = 42;
  const overflowLines =
    !hasAppendices && estimatedVisualLines > LINES_PER_A4
      ? estimatedVisualLines % LINES_PER_A4
      : 0;
  const useCompactA4 = overflowLines >= 1 && overflowLines <= 8;

  const POST_SIG_SECTION_RE =
    /^(B[AẢ]NG\s+THAM\s+CHI[EẾ]U|PH[UỤ]\s+L[UỤ]C|BI[EÊ]N\s+B[AẢ]N\s+(NGHI[EỆ]M\s+THU|THANH\s+L[YÝ])|C[OỘ]NG\s+H[OÒ]A\s+X[AÃ]\s+H[OỘ]I)/i;

  // Nhận diện mọi cụm chữ ký trong văn bản để khóa \keepn\keep và ngắt trang cứng (\page) ngay sau mỗi cụm chữ ký nếu phía sau còn nội dung
  const sigLineSet = new Set<number>();
  const sigBlockEndSet = new Set<number>();
  const preSigAnchorSet = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (WORD_SIGNATURE_RE.test(lines[i])) {
      for (let b = Math.max(0, i - 2); b < i; b++) {
        preSigAnchorSet.add(b);
      }
      let endIdx = i;
      for (let k = i; k < Math.min(lines.length, i + 7); k++) {
        const t = lines[k].trim();
        if (k > i && POST_SIG_SECTION_RE.test(t)) break;
        sigLineSet.add(k);
        endIdx = k;
        if (k > i && t.length > 140) break;
      }
      sigBlockEndSet.add(endIdx);
      i = endIdx;
    }
  }

  let justInsertedPageBreak = false;
  const rtfParagraphs = lines.map((ln, idx) => {
    const trimmed = ln.trim();
    const isLiquidationHeading =
      idx > 0 &&
      /BI[EÊ]N\s+B[AẢ]N\s+THANH\s+L[YÝ]\s+H[OỢ]P\s+[ĐD][OỒ]NG/i.test(trimmed) &&
      trimmed.length <= 120;
    const isHeading = WORD_HEADING_RE.test(trimmed) && trimmed.length <= 160;
    const isSigLine = sigLineSet.has(idx);
    const isSigEnd = sigBlockEndSet.has(idx);
    const isPreSigAnchor = preSigAnchorSet.has(idx) && !isSigLine;
    const isLastLine = idx === lines.length - 1;

    const hasContentAfter =
      isSigEnd &&
      lines.slice(idx + 1).some((later) => later.trim().length > 0);

    const pagePrefix =
      isLiquidationHeading && !justInsertedPageBreak ? '\\page' : '';
    const keepCtrl =
      isHeading || isLiquidationHeading || isPreSigAnchor || (isSigLine && !isSigEnd && !isLastLine)
        ? '\\keepn\\keep'
        : isSigLine
        ? '\\keep'
        : '';
    const alignCtrl =
      /^(CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM|Độc lập\s*-\s*Tự do)/i.test(trimmed) ||
      isLiquidationHeading
        ? '\\qc\\b '
        : isHeading
        ? '\\ql\\b '
        : '\\qj ';
    const endBold = /\\b /.test(alignCtrl) ? '\\b0' : '';
    const encoded = encodeRtfUnicodeText(ln);
    const sigPageSuffix = hasContentAfter ? '\\page' : '';
    if (trimmed.length > 0) {
      justInsertedPageBreak = Boolean(sigPageSuffix);
    }
    return `${pagePrefix}\\pard\\widctlpar${keepCtrl}${alignCtrl}${encoded}${endBold}\\par${sigPageSuffix}`;
  });

  if (hasAppendices && params.appendices) {
    const sortedApps = [...params.appendices].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0)
    );
    sortedApps.forEach((app, idx) => {
      const appHeader = `PHỤ LỤC ${String(idx + 1).padStart(2, '0')}: ${cleanVietnameseDiacritics(
        app.title || 'Đính kèm'
      ).toUpperCase()}`;
      rtfParagraphs.push(
        `\\page\\pard\\widctlpar\\keepn\\keep\\qc\\b ${encodeRtfUnicodeText(appHeader)}\\b0\\par`
      );
      if (app.fileName && app.sourceType === 'UPLOADED_FILE') {
        rtfParagraphs.push(
          `\\pard\\widctlpar\\keepn\\qc\\i ${encodeRtfUnicodeText(
            `(Tài liệu đính kèm gốc: ${app.fileName})`
          )}\\i0\\par`
        );
      }
      const appBody = cleanVietnameseDiacritics(app.content || '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
      const appLines = appBody ? appBody.split('\n') : [];
      appLines.forEach((aln) => {
        const t = aln.trim();
        const isHead = /^(PHỤ LỤC|ĐIỀU\s+\d+|Điều\s+\d+|[IVX]+\.\s+|TỔNG\s+CỘNG)/i.test(t);
        const ctrl = isHead ? '\\keepn\\ql\\b ' : '\\qj ';
        const endB = isHead ? '\\b0' : '';
        rtfParagraphs.push(`\\pard\\widctlpar${ctrl}${encodeRtfUnicodeText(aln)}${endB}\\par`);
      });

      if (!/ĐẠI DIỆN BÊN\s*A|ĐẠI DIỆN BÊN\s*B/i.test(appBody)) {
        rtfParagraphs.push(
          `\\pard\\widctlpar\\keepn\\keep\\qj\\i ${encodeRtfUnicodeText(
            'Phụ lục này là bộ phận không tách rời của Hợp đồng và có hiệu lực pháp lý như Hợp đồng.'
          )}\\i0\\par`
        );
        rtfParagraphs.push(
          `\\trowd\\trkeep\\cellx4800\\cellx9600\\pard\\intbl\\keepn\\keep\\qc\\b ${encodeRtfUnicodeText(
            'ĐẠI DIỆN BÊN A'
          )}\\b0\\line\\i ${encodeRtfUnicodeText(
            '(Ký, ghi rõ họ tên và đóng dấu)'
          )}\\i0\\line\\line\\line\\cell\\pard\\intbl\\keepn\\keep\\qc\\b ${encodeRtfUnicodeText(
            'ĐẠI DIỆN BÊN B'
          )}\\b0\\line\\i ${encodeRtfUnicodeText(
            '(Ký, ghi rõ họ tên và đóng dấu)'
          )}\\i0\\line\\line\\line\\cell\\row`
        );
      }
    });
  }

  const margTopBottom = useCompactA4 ? 850 : 1134; // 1.5cm vs 2.0cm
  const lineSpacing = useCompactA4 ? 260 : 300;
  const rtf = `{\\rtf1\\ansi\\ansicpg1258\\deff0\\uc1\\widowctrl{\\fonttbl{\\f0\\froman\\fcharset163 Times New Roman;}}\\paperw11906\\paperh16838\\margl1134\\margr1134\\margt${margTopBottom}\\margb${margTopBottom}\\f0\\fs24\\sl${lineSpacing}\\slmult1\n${rtfParagraphs.join('\n')}\n}`;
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
  appendices?: ContractAppendixItem[];
}): void {
  downloadRealRtfDocumentFile(params);
}

/** Xuất bảng biểu / văn bản sạch sang Excel (.xlsx) chuẩn khi tệp nguồn không phải .xlsx */
export function exportCleanSpreadsheetFile(params: {
  title: string;
  content: string;
  projectCode?: string;
}): { ok: boolean; fileName: string } {
  const lines = cleanVietnameseDiacritics(params.content || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const rows: Array<Array<string | number>> = [
    [`BẢN CHUẨN: ${cleanVietnameseDiacritics(params.title)}`],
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
  appendices?: ContractAppendixItem[];
}): Promise<{ ok: boolean; fileName?: string; format?: OfficeTemplateFormat; error?: string }> {
  const { form, template, projectCode, appendices } = params;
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
    outBytes = await applyReplacementsToDocxBuffer(originalBuffer, replacements, appendices);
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

