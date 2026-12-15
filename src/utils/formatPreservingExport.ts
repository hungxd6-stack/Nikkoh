import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  DocumentTextReplacement,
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
  form: ProjectPaymentStageForm;
  template?: ProjectDocumentTemplate | null;
}): Promise<ArrayBuffer | null> {
  const { form, template } = params;

  const fromFormCache = getCachedOriginalFileBuffer(form.id);
  if (fromFormCache) return fromFormCache;

  if (form.templateId) {
    const fromTplCache = getCachedOriginalFileBuffer(form.templateId);
    if (fromTplCache) return fromTplCache;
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

/**
 * Thay thế chuỗi thông minh trong từng đoạn `<w:p>` của WordprocessingML.
 * Xử lý được cả trường hợp Word tự chia nhỏ một cụm chữ thành nhiều thẻ `<w:r><w:t>` rời nhau
 * trong khi giữ nguyên 100% `<w:pPr>`, `<w:rPr>`, `<w:tbl>`, `<w:drawing>`, font, cỡ chữ, màu sắc, căn lề.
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
    if (!oldText || oldText === newText) continue;

    // Lặp lại trong đoạn để thay thế tất cả lần xuất hiện của oldText (nếu có nhiều hơn 1)
    let safety = 0;
    while (safety < 40) {
      safety += 1;
      const joined = tokens.map((t) => t.text).join('');
      let matchStart = joined.indexOf(oldText);
      let matchLen = oldText.length;

      if (matchStart === -1) {
        const lowerJoined = joined.toLowerCase();
        const lowerOld = oldText.toLowerCase();
        matchStart = lowerJoined.indexOf(lowerOld);
      }

      if (matchStart === -1) break;

      const matchEnd = matchStart + matchLen;

      // Xác định vùng ảnh hưởng trên danh sách token <w:t>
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
        // Giữ định dạng của run đầu tiên (startTokenIdx), dọn sạch phần khớp ở các run nối tiếp
        tokens[startTokenIdx].text = prefix + newText;
        for (let k = startTokenIdx + 1; k < endTokenIdx; k++) {
          tokens[k].text = '';
        }
        tokens[endTokenIdx].text = suffix;
      }

      changed = true;
      // Tránh vòng lặp vô hạn nếu newText chứa lại oldText
      if (newText.toLowerCase().includes(oldText.toLowerCase())) {
        break;
      }
    }
  }

  if (!changed) return paragraphXml;

  // Ghép lại đúng các đoạn <w:t> đã cập nhật, giữ nguyên 100% mọi thẻ XML xung quanh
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
  return out;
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
 * Ghi đè trực tiếp các cặp chuỗi `(oldText -> newText)` vào bên trong `word/document.xml`,
 * `word/header*.xml`, `word/footer*.xml` của tệp `.docx` gốc bằng JSZip.
 * Bảo toàn 100% hình ảnh/logo (`word/media/*`), bảng biểu, font chữ, kiểu đánh số và căn lề gốc.
 */
export async function applyReplacementsToDocxBuffer(
  originalBuffer: ArrayBuffer,
  replacements: DocumentTextReplacement[]
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(originalBuffer);
  const cleanReplacements = normalizeReplacementList(replacements);

  if (cleanReplacements.length > 0) {
    const targetNames = Object.keys(zip.files).filter(
      (name) =>
        !zip.files[name].dir &&
        (name === 'word/document.xml' ||
          /^word\/header\d*\.xml$/i.test(name) ||
          /^word\/footer\d*\.xml$/i.test(name) ||
          name === 'word/footnotes.xml' ||
          name === 'word/endnotes.xml')
    );

    for (const partName of targetNames) {
      const fileEntry = zip.file(partName);
      if (!fileEntry) continue;
      const xml = await fileEntry.async('string');
      const updatedXml = applyReplacementsToWordXml(xml, cleanReplacements);
      if (updatedXml !== xml) {
        zip.file(partName, updatedXml);
      }
    }
  }

  return await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

// ============================================================================
// 2. IN-PLACE XLSX WORKBOOK REPLACEMENT (GIỮ NGUYÊN SHEET, CÔNG THỨC, FORMAT)
// ============================================================================

function parsePureNumericReplacement(text: string): number | null {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;
  // Chấp nhận số thuần hoặc số có dấu chấm/phẩy phân tách hàng nghìn (VD: "500.000.000")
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

/**
 * Thay thế chuỗi trong 1 phần tử `<si>` (sharedStrings) hoặc `<is>` (inlineStr) của Excel XML,
 * hỗ trợ cả chuỗi đơn `<t>` và chuỗi rich-text nhiều thẻ `<r><t>` mà giữ nguyên 100% `<rPr>`.
 */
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

function replaceNumericCellsInWorksheetXml(
  sheetXml: string,
  replacements: DocumentTextReplacement[]
): string {
  // Cập nhật các ô inlineStr (<is>...</is>) và các ô số thuần không chứa công thức (<f>)
  let nextXml = sheetXml.replace(/<is\b[^>]*>[\s\S]*?<\/is>/g, (isBlock) =>
    replaceInSpreadsheetTextBlockXml(isBlock, replacements)
  );

  nextXml = nextXml.replace(/<c\b([^>]*)>([\s\S]*?)<\/c>/g, (fullCell, attrs: string, inner: string) => {
    // Tuyệt đối không đụng vào ô có công thức (<f>) hoặc ô kiểu sharedString (t="s" đã xử lý ở sharedStrings.xml)
    if (/<f\b/i.test(inner) || /\bt=["']s["']/i.test(attrs)) {
      return fullCell;
    }
    const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
    if (!vMatch) return fullCell;

    // 1. Ô chuỗi trực tiếp kiểu t="str" (Google Sheets / LibreOffice / SheetJS)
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
      // Nếu giá trị mới là chữ, chuyển sang inlineStr mà giữ nguyên thuộc tính style s="..."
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
 * Ghi đè trực tiếp vào lõi XML của tệp `.xlsx` gốc (xl/sharedStrings.xml & xl/worksheets/sheet*.xml)
 * để bảo toàn 100% logo, màu nền, viền bảng, font chữ, độ rộng cột, merge cell và công thức Excel;
 * tự động fallback sang thư viện `xlsx` nếu tệp đầu vào không chuẩn ZIP OOXML.
 */
export async function applyReplacementsToXlsxBuffer(
  originalBuffer: ArrayBuffer,
  replacements: DocumentTextReplacement[]
): Promise<Uint8Array> {
  const cleanReplacements = normalizeReplacementList(replacements);
  try {
    const zip = await JSZip.loadAsync(originalBuffer);
    if (cleanReplacements.length > 0) {
      const sharedStringsEntry = zip.file('xl/sharedStrings.xml');
      if (sharedStringsEntry) {
        const ssXml = await sharedStringsEntry.async('string');
        const updatedSsXml = ssXml.replace(/<si\b[^>]*>[\s\S]*?<\/si>/g, (siBlock) =>
          replaceInSpreadsheetTextBlockXml(siBlock, cleanReplacements)
        );
        if (updatedSsXml !== ssXml) {
          zip.file('xl/sharedStrings.xml', updatedSsXml);
        }
      }

      const sheetPaths = Object.keys(zip.files).filter(
        (name) => !zip.files[name].dir && /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)
      );
      for (const sheetPath of sheetPaths) {
        const sheetEntry = zip.file(sheetPath);
        if (!sheetEntry) continue;
        const sheetXml = await sheetEntry.async('string');
        const updatedSheetXml = replaceNumericCellsInWorksheetXml(sheetXml, cleanReplacements);
        if (updatedSheetXml !== sheetXml) {
          zip.file(sheetPath, updatedSheetXml);
        }
      }
    }

    return await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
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
    if (!oldText || oldText === newText) continue;
    // Bỏ qua nếu trùng y hệt cặp liền kề
    const prev = out[out.length - 1];
    if (prev && prev.oldText === oldText && prev.newText === newText) continue;
    out.push({ oldText, newText, source: item.source });
  }
  return out;
}

/**
 * Tổng hợp đầy đủ mọi cặp thay thế `(giá trị cũ -> giá trị mới)` theo đúng trình tự:
 * 1. Các cặp AI tự điền & Kế toán đã sửa lưu trong `form.textReplacements`
 * 2. Bổ sung thêm các mục `fixed` trong `form.inlineIssues` nếu chưa có trong danh sách
 */
export function collectAllFormReplacements(
  form: ProjectPaymentStageForm
): DocumentTextReplacement[] {
  const combined: DocumentTextReplacement[] = [...(form.textReplacements ?? [])];
  const existingKeys = new Set(
    combined.map((r) => `${r.oldText.trim()}::${r.newText.trim()}`)
  );

  for (const issue of form.inlineIssues ?? []) {
    if (issue.status !== 'fixed') continue;
    const oldText = (issue.excerpt || '').trim();
    const newText = (issue.fixedValue || '').trim();
    if (!oldText || !newText || oldText === newText) continue;
    const key = `${oldText}::${newText}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      combined.push({ oldText, newText, source: 'user' });
    }
  }

  return normalizeReplacementList(combined);
}

/**
 * Suy luận thêm các cặp `(oldText -> newText)` bằng cách so sánh từng dòng giữa
 * văn bản gốc của file mẫu và văn bản đã điền (dự phòng khi AI trả thiếu mảng replacements).
 */
export function inferReplacementsFromTextDiff(
  originalText: string,
  filledText: string
): DocumentTextReplacement[] {
  if (!originalText.trim() || !filledText.trim()) return [];
  const origLines = originalText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const fillLines = filledText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pairs: DocumentTextReplacement[] = [];
  const seen = new Set<string>();

  const pushPair = (oldText: string, newText: string) => {
    const o = oldText.trim();
    const n = newText.trim();
    if (!o || !n || o === n || o.length < 2) return;
    const k = `${o}::${n}`;
    if (seen.has(k)) return;
    seen.add(k);
    pairs.push({ oldText: o, newText: n, source: 'ai' });
  };

  for (const orig of origLines) {
    const colonIdx = orig.indexOf(':');
    if (colonIdx > 1 && colonIdx < 60) {
      const prefix = orig.slice(0, colonIdx + 1);
      const oldTail = orig.slice(colonIdx + 1).trim();
      if (!oldTail) continue;
      const matchedLine = fillLines.find(
        (fl) => fl.startsWith(prefix) && fl !== orig
      );
      if (matchedLine) {
        const newTail = matchedLine.slice(colonIdx + 1).trim();
        if (newTail && newTail !== oldTail) {
          // Nếu phần đuôi gốc là dấu chấm/gạch chân ngắn (VD "......"), thay cả dòng "Nhãn: ......" để tránh thay nhầm chỗ khác
          if (/^[._…\-\s]+$/.test(oldTail)) {
            pushPair(orig, matchedLine);
          } else {
            pushPair(oldTail, newTail);
          }
        }
      }
    }
  }

  return pairs;
}

export async function exportFormatPreservingOfficeFile(params: {
  form: ProjectPaymentStageForm;
  template?: ProjectDocumentTemplate | null;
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
