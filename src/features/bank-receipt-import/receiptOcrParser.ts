import { analyzeAnyDocumentSmart, type SmartAiProgress } from '../../utils/aiDocumentParser';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';

export type ReceiptCategory =
  | 'INTERNAL_CASH_WITHDRAWAL'
  | 'BANK_LOAN_INTEREST'
  | 'PROJECT_PAYMENT';

export interface ParsedBankReceipt {
  localId: string;
  fileName: string;
  previewUrl: string;
  bankName: string;
  referenceCode: string;
  transactionDate: string;
  amountDigits: number;
  amountInWords: string;
  isAmountVerified: boolean;
  amountVerificationNote?: string;
  recipientName: string;
  recipientAccount: string;
  description: string;
  receiptCategory: ReceiptCategory;
  categoryLabel: string;
  ocrError?: string;
}

export function stripVietnameseDiacritics(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseVndDigits(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const str = String(raw ?? '').trim();
  if (!str) return 0;
  // Remove currency tokens, spaces, and decimal .00 / ,00 suffix if trailing
  let cleaned = str.replace(/vnd|vnđ|đ|₫/gi, '').replace(/\s+/g, '');
  if (/^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.test(cleaned)) {
    // Strip trailing cents if clearly 2 decimals after last separator
    cleaned = cleaned.replace(/([.,]\d{1,2})$/, (m, _g, offset) =>
      cleaned.length - offset <= 3 && /[.,]\d{2}$/.test(m) ? '' : m
    );
    cleaned = cleaned.replace(/[.,]/g, '');
  } else {
    cleaned = cleaned.replace(/[^\d]/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function normalizeReferenceCode(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function normalizeDateIso(raw: string): string {
  const s = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function normalizeWordsForCompare(text: string): string {
  return stripVietnameseDiacritics(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(bang chu|so tien bang chu|vnd|dong chan|dong|chan|viet nam dong|vietnam dong)\b/g, ' ')
    .replace(/\blinh\b/g, 'le')
    .replace(/\bngan\b/g, 'nghin')
    .replace(/\btu\b/g, 'bon')
    .replace(/\bmot\b/g, 'mot')
    .replace(/\s+/g, ' ')
    .trim();
}

const VN_WORD_DIGIT: Record<string, number> = {
  khong: 0,
  mot: 1,
  mots: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  lam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
};

const VN_WORD_SCALE: Record<string, number> = {
  ty: 1_000_000_000,
  ti: 1_000_000_000,
  trieu: 1_000_000,
  nghin: 1_000,
  ngan: 1_000,
};

/**
 * Bộ phân tích ngược số tiền bằng chữ tiếng Việt -> số nguyên VNĐ để kiểm tra chéo với amountDigits.
 * Trả về null nếu câu chữ bị mờ/thiếu từ khóa không đủ độ tin cậy để parse số.
 */
export function parseVietnameseWordsToNumber(words: string): number | null {
  const norm = normalizeWordsForCompare(words);
  if (!norm) return null;
  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let lastDigit = 0;
  let seenAnyNumberToken = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'le' || t === 'linh' || t === 'va') {
      continue;
    }
    if (t in VN_WORD_DIGIT) {
      seenAnyNumberToken = true;
      lastDigit = VN_WORD_DIGIT[t];
      current += lastDigit;
      continue;
    }
    if (t === 'muoi') {
      seenAnyNumberToken = true;
      if (lastDigit > 0) {
        current = current - lastDigit + lastDigit * 10;
      } else {
        current += 10;
      }
      lastDigit = 0;
      continue;
    }
    if (t === 'tram') {
      seenAnyNumberToken = true;
      if (lastDigit > 0) {
        current = current - lastDigit + lastDigit * 100;
      } else {
        current += 100;
      }
      lastDigit = 0;
      continue;
    }
    if (t in VN_WORD_SCALE) {
      seenAnyNumberToken = true;
      const scale = VN_WORD_SCALE[t];
      const multiplier = current > 0 ? current : 1;
      total += multiplier * scale;
      current = 0;
      lastDigit = 0;
      continue;
    }
    // Bỏ qua từ nhiễu ngân hàng nếu có, nhưng nếu quá sớm có từ lạ có thể ảnh hưởng độ chính xác
  }

  const finalValue = total + current;
  if (!seenAnyNumberToken || finalValue <= 0) return null;
  return finalValue;
}

export function verifyAmountMatchesWords(
  amountDigits: number,
  amountInWords: string
): { isVerified: boolean; note?: string } {
  if (amountDigits <= 0) {
    return {
      isVerified: false,
      note: 'Không đọc được số tiền bằng số — vui lòng nhập tay.',
    };
  }
  const cleanWords = (amountInWords || '').trim();
  if (!cleanWords) {
    return {
      isVerified: false,
      note: 'Ảnh biên lai không có hoặc không đọc được dòng số tiền bằng chữ — vui lòng kiểm tra lại.',
    };
  }

  const parsedFromWords = parseVietnameseWordsToNumber(cleanWords);
  if (parsedFromWords !== null) {
    if (parsedFromWords === amountDigits) {
      return { isVerified: true };
    }
    return {
      isVerified: false,
      note: `Lệch kiểm tra chéo! Bằng số: ${amountDigits.toLocaleString('vi-VN')} đ ≠ Bằng chữ đọc được: ${parsedFromWords.toLocaleString('vi-VN')} đ`,
    };
  }

  // Fallback: compare normalized generated words with OCR words
  const expectedNorm = normalizeWordsForCompare(numberToVietnameseWords(amountDigits));
  const actualNorm = normalizeWordsForCompare(cleanWords);
  if (expectedNorm && actualNorm && (expectedNorm === actualNorm || actualNorm.includes(expectedNorm))) {
    return { isVerified: true };
  }
  return {
    isVerified: false,
    note: `Chưa khớp chắc chắn giữa số (${amountDigits.toLocaleString('vi-VN')} đ) và chữ "${cleanWords}" — vui lòng đối chiếu lại.`,
  };
}

export function classifyBankReceipt(params: {
  referenceCode: string;
  description: string;
  recipientName?: string;
}): { category: ReceiptCategory; label: string } {
  const ref = normalizeReferenceCode(params.referenceCode);
  const descNorm = stripVietnameseDiacritics(`${params.description || ''} ${params.recipientName || ''}`);

  if (
    descNorm.includes('rut tien mat ve quy') ||
    descNorm.includes('rut tien mat') ||
    descNorm.includes('chuyen quy') ||
    descNorm.includes('nop tien vao quy') ||
    descNorm.includes('tam ung quy tien mat')
  ) {
    return {
      category: 'INTERNAL_CASH_WITHDRAWAL',
      label: 'Rút tiền mặt về quỹ / Chuyển quỹ nội bộ',
    };
  }

  if (
    ref.startsWith('LD') ||
    descNorm.includes('thu no lai') ||
    descNorm.includes('so khe uoc') ||
    descNorm.includes('tra lai vay') ||
    descNorm.includes('lai vay') ||
    descNorm.includes('thu lai tien vay')
  ) {
    return {
      category: 'BANK_LOAN_INTEREST',
      label: 'Chi phí tài chính — Lãi vay ngân hàng',
    };
  }

  return {
    category: 'PROJECT_PAYMENT',
    label: 'Thanh toán dự án / Nhà thầu / NCC',
  };
}

const BANK_RECEIPT_PROMPT = `Bạn là trợ lý kế toán trưởng xây dựng Nikkoh Việt Nam.
Hãy đọc chính xác ảnh/PDF BIÊN LAI CHUYỂN KHOẢN / BÁO NỢ NGÂN HÀNG Việt Nam (Techcombank Business, Vietcombank, MB, BIDV, ACB, TPBank, VPBank, Agribank...).
BẮT BUỘC trả về DUY NHẤT 1 đối tượng JSON với đúng các khóa sau:
{
  "bankName": "Tên ngân hàng phát hành biên lai (VD: Techcombank, Vietcombank, MB...)",
  "referenceCode": "Mã tham chiếu / Số bút toán / Reference No (VD: FT26356308338020 hoặc LD2632442175\\\\BDN)",
  "transactionDate": "Ngày giao dịch định dạng YYYY-MM-DD",
  "amountDigits": 0,
  "amountInWords": "Nguyên văn dòng Số tiền bằng chữ đọc được trên biên lai (không tự bịa từ số)",
  "recipientName": "Tên đơn vị / cá nhân nhận tiền",
  "recipientAccount": "Số tài khoản nhận tiền",
  "description": "Nguyên văn toàn bộ nội dung / diễn giải chuyển khoản"
}
Quy tắc bắt buộc:
- amountDigits là SỐ NGUYÊN VNĐ (ví dụ "VND 30,994,920" -> 30994920, không lấy phần thập phân .00 nếu có).
- amountInWords phải đọc đúng chữ in trên ảnh để hệ thống tự kiểm tra chéo với amountDigits; nếu mờ không thấy thì để "".
- Giữ nguyên chính xác mã tham chiếu FT... / LD... / số khế ước nếu có.`;

const BANK_RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    bankName: { type: 'STRING' },
    referenceCode: { type: 'STRING' },
    transactionDate: { type: 'STRING' },
    amountDigits: { type: 'NUMBER' },
    amountInWords: { type: 'STRING' },
    recipientName: { type: 'STRING' },
    recipientAccount: { type: 'STRING' },
    description: { type: 'STRING' },
  },
  required: [
    'referenceCode',
    'transactionDate',
    'amountDigits',
    'amountInWords',
    'recipientName',
    'description',
  ],
};

export async function parseBankReceiptImage(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<ParsedBankReceipt> {
  const localId = `br-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const previewUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : '';

  const aiRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    file,
    fileName: file.name,
    prompt: BANK_RECEIPT_PROMPT,
    responseSchema: BANK_RECEIPT_SCHEMA,
    fastMode: true,
    onProgress,
  });

  if (!aiRes.ok || !aiRes.data) {
    return {
      localId,
      fileName: file.name,
      previewUrl,
      bankName: '',
      referenceCode: '',
      transactionDate: new Date().toISOString().slice(0, 10),
      amountDigits: 0,
      amountInWords: '',
      isAmountVerified: false,
      amountVerificationNote:
        aiRes.error || 'Không thể đọc ảnh biên lai bằng AI — vui lòng nhập tay thông tin.',
      recipientName: '',
      recipientAccount: '',
      description: '',
      receiptCategory: 'PROJECT_PAYMENT',
      categoryLabel: 'Thanh toán dự án / Nhà thầu / NCC',
      ocrError: aiRes.error || 'Lỗi AI OCR',
    };
  }

  const raw = aiRes.data;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const bankName = str(raw.bankName);
  const referenceCode = normalizeReferenceCode(str(raw.referenceCode));
  const transactionDate = normalizeDateIso(str(raw.transactionDate));
  const amountDigits = parseVndDigits(raw.amountDigits);
  const amountInWords = str(raw.amountInWords);
  const recipientName = str(raw.recipientName);
  const recipientAccount = str(raw.recipientAccount).replace(/\s+/g, '');
  const description = str(raw.description);

  const verification = verifyAmountMatchesWords(amountDigits, amountInWords);
  const classified = classifyBankReceipt({ referenceCode, description, recipientName });

  return {
    localId,
    fileName: file.name,
    previewUrl,
    bankName,
    referenceCode,
    transactionDate,
    amountDigits,
    amountInWords,
    isAmountVerified: verification.isVerified,
    amountVerificationNote: verification.note,
    recipientName,
    recipientAccount,
    description,
    receiptCategory: classified.category,
    categoryLabel: classified.label,
  };
}
