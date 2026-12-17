/**
 * Chuẩn hóa tiếng Việt liền dấu Unicode NFC (chống tách dấu khi đọc DOCX/RTF/PDF),
 * giải mã Windows-1258 cho RTF tiếng Việt, chuẩn hóa chuỗi đối chiếu lỗi,
 * và tự động nén nhẹ mật độ trang in A4 để tránh rớt 1–8 dòng / khối chữ ký sang trang trắng cuối.
 */

const CP1258_MAP: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8b: '‹',
  0x8c: 'Œ',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9b: '›',
  0x9c: 'œ',
  0x9f: 'Ÿ',
  0xa0: ' ',
  0xc3: 'Ă',
  0xe3: 'ă',
  0xd0: 'Đ',
  0xf0: 'đ',
  0xd5: 'Ơ',
  0xf5: 'ơ',
  0xdd: 'Ư',
  0xfd: 'ư',
  0xfe: '₫',
  // Vietnamese combining diacritics in Windows-1258
  0xcc: '\u0300', // grave (huyền)
  0xec: '\u0301', // acute (sắc)
  0xd2: '\u0309', // hook above (hỏi)
  0xde: '\u0303', // tilde (ngã)
  0xf2: '\u0323', // dot below (nặng)
};

const CP1252_EXTRA_MAP: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
  0xa0: ' ',
};

export function decodeWindows1258Byte(byte: number): string {
  if (byte in CP1258_MAP) return CP1258_MAP[byte];
  return String.fromCharCode(byte);
}

export function decodeRtfHexByte(byte: number, isWindows1258: boolean): string {
  if (isWindows1258) return decodeWindows1258Byte(byte);
  if (byte in CP1252_EXTRA_MAP) return CP1252_EXTRA_MAP[byte];
  return String.fromCharCode(byte);
}

const ENGLISH_CONTRACTION_STEMS = new Set([
  'i', 'you', 'we', 'they', 'he', 'she', 'it', 'that', 'there', 'here', 'what', 'who', 'let',
  'don', 'doesn', 'didn', 'can', 'won', 'isn', 'aren', 'wasn', 'weren',
  'hasn', 'haven', 'hadn', 'wouldn', 'couldn', 'shouldn', 'mustn', 'mightn', 'needn', 'shan',
]);

const DOMAIN_OR_FILE_EXTS = new Set([
  'com', 'vn', 'net', 'org', 'io', 'gov', 'edu', 'info', 'biz', 'co', 'uk', 'jp', 'kr', 'cn',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf', 'txt', 'csv', 'xml', 'json',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'zip', 'rar', 'html', 'htm', 'js', 'ts', 'css',
]);

/**
 * Làm sạch 100% dấu thanh tiếng Việt bị tách rời do trích xuất Word/RTF/PDF/Mac NFD:
 * - Chạy `.normalize('NFC')`
 * - Xóa khoảng trắng / ký tự zero-width xen giữa nguyên âm tiếng Việt và dấu tổ hợp Unicode
 *   (`\u0300`, `\u0301`, `\u0303`, `\u0309`, `\u0323`, `\u0302`, `\u0306`, `\u031B`)
 * - Gộp các dấu thanh rời dạng ký tự (`` ` ``, `'`, `~`, `?`, `.`, `ˋ`, `ˊ`, `´`, `˜`, `‘`, `’`)
 *   về dấu tổ hợp chuẩn (vd: `đô\`ng` -> `đồng`, `bă\`ng` -> `bằng`, `tiê\`n` -> `tiền`, `hơ.p` -> `hợp`)
 * - Chạy lại `.normalize('NFC')` để mọi chữ tiếng Việt liền dấu 100% như Word gốc.
 */
export function cleanVietnameseDiacritics(input: string | null | undefined): string {
  if (!input) return '';

  // 1. Chuẩn hóa NFC bước đầu để gộp toàn bộ tổ hợp NFD chuẩn (vd: o + \u0300 -> ò)
  let text = String(input).normalize('NFC');

  // 2. Xóa khoảng trắng / zero-width xen giữa nguyên âm gốc và dấu mũ/trăng/móc tổ hợp (\u0302, \u0306, \u031B)
  text = text.replace(
    /([aAeEoOuU])[\u200B\uFEFF\u00A0 ]+([\u0302\u0306\u031B])/g,
    '$1$2'
  );
  text = text.normalize('NFC');

  // 3. Xóa khoảng trắng / zero-width xen giữa nguyên âm tiếng Việt và 5 dấu thanh tổ hợp Unicode (\u0300, \u0301, \u0303, \u0309, \u0323)
  text = text.replace(
    /([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]+([\u0300\u0301\u0303\u0309\u0323])/g,
    '$1$2'
  );

  // 4. Gộp dấu huyền rời (` hoặc ˋ hoặc ‘ sau nguyên âm có mũ/móc), kể cả khi có khoảng trắng thừa chen giữa
  // (vd: đô`ng -> đồng, bă`ng -> bằng, HỢP ĐÔ`NG -> HỢP ĐỒNG, THÂ`U -> THẦU, tiê `n -> tiền)
  text = text.replace(/([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[`\u02CB]/g, '$1\u0300');
  text = text.replace(
    /([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]+[`\u02CB](?=[a-zA-ZđĐàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ])/g,
    '$1\u0300'
  );
  text = text.replace(/([ăâêôơưĂÂÊÔƠƯ])[\u200B\uFEFF\u00A0 ]*[`\u02CB\u2018]/g, '$1\u0300');

  // 5. Gộp dấu sắc rời (´ hoặc ˊ) sau nguyên âm tiếng Việt (kể cả có khoảng trắng thừa)
  text = text.replace(/([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]*[´\u02CA]/g, '$1\u0301');

  // 6. Gộp dấu ngã rời (~ hoặc ˜) sau nguyên âm tiếng Việt (vd: a~ -> ã, hô~ -> hỗ, bă ~ng -> bẵng)
  text = text.replace(/([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[~˜]/g, '$1\u0303');
  text = text.replace(
    /([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]+[~˜](?=[a-zA-ZđĐàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ])/g,
    '$1\u0303'
  );

  // 7. Gộp dấu sắc rời dạng (' hoặc ’) sau nguyên âm có mũ/móc (ă, â, ê, ô, ơ, ư — tiếng Anh không bao giờ dùng)
  text = text.replace(/([ăâêôơưĂÂÊÔƠƯ])[\u200B\uFEFF\u00A0 ]*['’]/g, '$1\u0301');

  // 8. Gộp dấu sắc rời dạng (' hoặc ’) sau nguyên âm thường khi nằm rõ ràng trong âm tiết tiếng Việt
  // (vd: ke'm, tha'ng, phe'p, xe't, ba 'n) — bảo vệ tuyệt đối các dạng viết tắt tiếng Anh (don't, it's, I'm, company's...)
  text = text.replace(
    /([a-zA-ZđĐàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]*)([aeiouyAEIOUY])[\u200B\uFEFF\u00A0 ]*['’]([a-zA-Z]{1,2})(?![a-zA-Z])/g,
    (full, prefix: string, vowel: string, suffix: string) => {
      const stemLower = `${prefix}${vowel}`.toLowerCase();
      const suffixLower = suffix.toLowerCase();
      if (ENGLISH_CONTRACTION_STEMS.has(stemLower)) return full;
      if (suffixLower === 's' || suffixLower === 'd' || suffixLower === 're' || suffixLower === 've' || suffixLower === 'll') {
        return full;
      }
      if (suffixLower === 'm' && (stemLower === 'i' || !prefix)) return full;
      if (/^(ng|nh|ch|m|n|p|t|c|i|u|o|y)$/.test(suffixLower)) {
        return `${prefix}${vowel}\u0301${suffix}`;
      }
      return full;
    }
  );

  // 9. Gộp dấu hỏi rời (?) khi đứng NGAY GIỮA âm tiết tiếng Việt (vd: u?a -> ủa, ô?ng -> ổng, bă ?ng -> bằng/bẳng)
  // Tuyệt đối không đụng vào dấu chấm hỏi cuối câu!
  text = text.replace(
    /([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]*\?(?=[a-zA-ZàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ])/g,
    '$1\u0309'
  );

  // 10. Gộp dấu nặng rời (.) khi đứng NGAY GIỮA âm tiết tiếng Việt (vd: hơ.p -> hợp, đô.ng -> động, bă.ng -> bặng)
  // Tuyệt đối không đụng vào số thập phân, Điều 3.3, tên miền (.com, .vn), đuôi file (.pdf, .docx) hay dấu chấm hết câu!
  text = text.replace(
    /([a-zA-ZđĐ]*)([ăâêôơưĂÂÊÔƠƯ])[\u200B\uFEFF\u00A0 ]*\.([a-zA-Z]{1,3})(?![a-zA-Z0-9.])/g,
    (full, prefix: string, vowel: string, suffix: string) => {
      if (DOMAIN_OR_FILE_EXTS.has(suffix.toLowerCase())) return full;
      if (/^(ng|nh|ch|m|n|p|t|c|i|u|o|y)$/i.test(suffix)) {
        return `${prefix}${vowel}\u0323${suffix}`;
      }
      return full;
    }
  );
  text = text.replace(
    /([b-df-hj-np-tv-zB-DF-HJ-NP-TV-ZđĐ]{1,3})([aeiouyAEIOUY])[\u200B\uFEFF\u00A0 ]*\.(ng|nh|ch|[mnptc])(?![a-zA-Z0-9.])/g,
    (full, onset: string, vowel: string, coda: string) => {
      if (DOMAIN_OR_FILE_EXTS.has(coda.toLowerCase())) return full;
      return `${onset}${vowel}\u0323${coda}`;
    }
  );

  // 11. Xóa lại lần cuối trường hợp dấu tổ hợp còn sót khoảng trắng rồi chuẩn hóa NFC liền dấu 100%
  text = text.replace(
    /([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])[\u200B\uFEFF\u00A0 ]+([\u0300\u0301\u0303\u0309\u0323])/g,
    '$1$2'
  );

  return text.normalize('NFC');
}

/**
 * Chuẩn hóa chuỗi tiếng Việt về dạng dựng sẵn liền dấu (Unicode NFC).
 * Ủy quyền trực tiếp sang `cleanVietnameseDiacritics`.
 */
export function normalizeVietnameseNFC(input: string | null | undefined): string {
  return cleanVietnameseDiacritics(input);
}

const XML_GARBAGE_DETECT_RE =
  /(?:xmlns:[a-z0-9_-]+=|mc:Ignorable=|\bw:(?:body|document|sectPr|bookmarkEnd|bookmarkStart|pPr|rPr|tblPr|trPr|tcPr|fldChar|proofErr|pgSz|pgMar|cols|docGrid)\b|<\?xml\b|<\/?w:[a-zA-Z0-9]+)/i;

const XML_GARBAGE_LINE_RE =
  /^(?:<\?xml\b|xmlns:[a-z0-9_-]+=|mc:Ignorable=|<\/?w:[a-zA-Z0-9]+|w:(?:body|document|sectPr|bookmarkEnd|bookmarkStart|pPr|rPr|tblPr|trPr|tcPr|fldChar|proofErr|pgSz|pgMar|cols|docGrid)\b|http:\/\/schemas\.(?:openxmlformats|microsoft)\.org\/)/i;

/**
 * Kiểm tra xem văn bản đã lưu cũ trong state/Supabase có bị dính mã rác XML Word
 * (`xmlns:cx1=`, `xmlns:w=`, `w:body>`, `w:bookmarkEnd...`) hay không.
 */
export function hasXmlGarbage(input: string | null | undefined): boolean {
  if (!input) return false;
  return XML_GARBAGE_DETECT_RE.test(input);
}

/**
 * Lọc sạch triệt để mọi dòng/chuỗi rác XML Word (`xmlns:...`, `w:body>`, `w:bookmarkEnd w:id="0"/>`,
 * `http://schemas.openxmlformats.org/...`) nếu dữ liệu cũ từng lưu trong Supabase bị nhiễm rác XML,
 * đồng thời chuẩn hóa tiếng Việt liền dấu Unicode NFC.
 */
export function stripXmlGarbageFromText(input: string | null | undefined): string {
  if (!input) return '';
  let text = String(input);

  if (XML_GARBAGE_DETECT_RE.test(text)) {
    // 1. Xóa các thẻ XML đầy đủ hoặc bị cắt đầu/đuôi (<w:...>, </w:...>, <?xml ...?>)
    text = text
      .replace(/<\?xml[\s\S]*?\?>/gi, '')
      .replace(/<\/?[a-z0-9_-]+:[a-zA-Z0-9_-]+(?:\s[^>\n]*)?\/?>/g, '')
      // Xóa chuỗi rác bắt đầu bằng w:document / w:body> / w:bookmarkEnd .../> bị cắt mất dấu '<'
      .replace(/\bw:(?:document|body|sectPr|bookmarkEnd|bookmarkStart|pPr|rPr|tblPr|trPr|tcPr|fldChar|proofErr|pgSz|pgMar|cols|docGrid)\b[^>\n]*\/?>/gi, '')
      // Xóa các cặp thuộc tính namespace xmlns:xxx="..." và mc:Ignorable="..."
      .replace(/\b(?:xmlns(?::[a-z0-9_-]+)?|mc:Ignorable|w:[a-zA-Z0-9_-]+)="[^"\n]*"/gi, '')
      .replace(/\b(?:xmlns(?::[a-z0-9_-]+)?|mc:Ignorable|w:[a-zA-Z0-9_-]+)='[^'\n]*'/gi, '');

    // 2. Loại bỏ các dòng chỉ còn lại mảnh rác XML / schema URI / dấu ngoặc nhọn đơn lẻ
    const cleanLines = text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim();
        if (!trimmed) return true;
        if (XML_GARBAGE_LINE_RE.test(trimmed)) return false;
        if (/^[/>"'\s]+$/.test(trimmed)) return false;
        if (/^schemas\.(?:openxmlformats|microsoft)\.org/i.test(trimmed)) return false;
        return true;
      });

    text = cleanLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  return normalizeVietnameseNFC(text);
}

/**
 * Chuẩn hóa đồng bộ chuỗi trước khi đối chiếu khớp lỗi giữa cột trái & cột phải:
 * NFC liền dấu + chữ thường + gom khoảng trắng thừa.
 */
export function normalizeForIssueMatch(input: string | null | undefined): string {
  return normalizeVietnameseNFC(input)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\r\n\t\u00a0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tự động đo chiều cao nội dung vùng in A4 trước khi gọi `window.print()`.
 * Nếu nội dung bị tràn nhẹ sang trang cuối (~1 đến 8 dòng hoặc chỉ rớt khối chữ ký sang trang trống mới),
 * tự động kích hoạt class `nikkoh-print-compact` (co nhẹ lề/line-height/padding bảng) để gom trọn gọn gàng,
 * sau khi hộp thoại in đóng sẽ hoàn trả nguyên trạng.
 */
export function prepareAutoCompactPrint(sheetEl?: HTMLElement | null): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  // A4 usable print height at 96dpi (~297mm = 1122.5px minus ~24mm margins = ~1032px)
  const A4_USABLE_PAGE_PX = 1032;
  const MIN_OVERFLOW_PX = 10;
  const MAX_COMPACTABLE_OVERFLOW_PX = 240; // ~8 lines or an orphaned signature block

  let applied = false;
  const target = sheetEl || (document.querySelector('.po-print-sheet, .dntt-print-sheet, .nikkoh-print-sheet') as HTMLElement | null);

  if (target) {
    const height = target.scrollHeight || target.getBoundingClientRect().height;
    if (height > A4_USABLE_PAGE_PX) {
      const overflow = height % A4_USABLE_PAGE_PX;
      if (overflow >= MIN_OVERFLOW_PX && overflow <= MAX_COMPACTABLE_OVERFLOW_PX) {
        target.classList.add('nikkoh-print-compact');
        document.documentElement.classList.add('nikkoh-print-compact-active');
        applied = true;
      }
    }
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (applied) {
      target?.classList.remove('nikkoh-print-compact');
      document.documentElement.classList.remove('nikkoh-print-compact-active');
    }
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup, { once: true });
  return cleanup;
}
