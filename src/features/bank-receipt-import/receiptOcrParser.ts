import { analyzeAnyDocumentSmart, type SmartAiProgress } from '../../utils/aiDocumentParser';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';

const MAX_IMAGE_WIDTH_PX = 1400;
const INITIAL_JPEG_QUALITY = 0.85;
const MAX_PAYLOAD_BYTES = 3.8 * 1024 * 1024;
const SEQUENTIAL_GAP_MS = 800;

let lastOcrRequestFinishedAt = 0;
let ocrQueueTail: Promise<void> = Promise.resolve();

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
    return Math.abs(Math.round(raw));
  }
  const str = String(raw ?? '').trim();
  if (!str) return 0;
  // Bỏ dấu trừ/cộng đầu dòng, đơn vị tiền tệ và khoảng trắng (VD: "- VND 18,661,709" -> "18,661,709")
  let cleaned = str
    .replace(/vnd|vnđ|đ|₫/gi, '')
    .replace(/\s+/g, '')
    .replace(/^[-–—+]+/, '');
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
  return Number.isFinite(n) && n > 0 ? Math.abs(Math.round(n)) : 0;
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
Hãy đọc thật chính xác ảnh/PDF BIÊN LAI CHUYỂN KHOẢN / BÁO NỢ NGÂN HÀNG Việt Nam (Techcombank Business, Vietcombank, MB, BIDV, ACB, TPBank, VPBank, Agribank...).
BẮT BUỘC trả về DUY NHẤT 1 đối tượng JSON hợp lệ với đúng các trường sau:
{
  "referenceCode": "Số tham chiếu / Mã giao dịch (VD: FT26356678105683, LD2632442175\\\\BDN)",
  "transactionDate": "Ngày chuyển tiền định dạng YYYY-MM-DD (VD: 22/12/2026 -> 2026-12-22)",
  "amount": 0,
  "amountInWords": "Nguyên văn dòng số tiền bằng chữ trên biên lai nếu có, không có để chuỗi rỗng",
  "recipientName": "Tên đơn vị / cá nhân nhận tiền (VD: CONG TY CO PHAN TAP DOAN KINH VIET LONG HN)",
  "recipientBank": "Tên ngân hàng nhận",
  "recipientAccount": "Số tài khoản nhận",
  "description": "Toàn bộ nội dung diễn giải chuyển khoản",
  "receiptCategory": "INTERNAL_CASH_WITHDRAWAL | BANK_LOAN_INTEREST | PROJECT_PAYMENT"
}
Quy tắc bắt buộc:
- amount là SỐ NGUYÊN DƯƠNG VNĐ (VD: "- VND 18,661,709" -> 18661709; bỏ dấu "-", chữ "VND", dấu phẩy và phần thập phân ".00").
- transactionDate chuẩn YYYY-MM-DD (chuyển đúng ngày/tháng/năm trên ảnh).
- Giữ nguyên chính xác referenceCode (FT... / LD... / số khế ước) nếu có.
- receiptCategory:
  * "INTERNAL_CASH_WITHDRAWAL" nếu nội dung có "RUT TIEN MAT VE QUY" hoặc rút/chuyển quỹ nội bộ.
  * "BANK_LOAN_INTEREST" nếu mã giao dịch bắt đầu bằng "LD" hoặc nội dung có "Thu no lai" / lãi vay.
  * Còn lại là "PROJECT_PAYMENT".
- Không thêm markdown hay giải thích ngoài đối tượng JSON.`;

const BANK_RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    referenceCode: { type: 'STRING' },
    transactionDate: { type: 'STRING' },
    amount: { type: 'NUMBER' },
    amountInWords: { type: 'STRING' },
    recipientName: { type: 'STRING' },
    recipientBank: { type: 'STRING' },
    recipientAccount: { type: 'STRING' },
    description: { type: 'STRING' },
    receiptCategory: { type: 'STRING' },
  },
  required: [
    'referenceCode',
    'transactionDate',
    'amount',
    'recipientName',
    'description',
    'receiptCategory',
  ],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function estimateBase64Bytes(base64: string): number {
  return Math.ceil((base64.length * 3) / 4);
}

function stripDataUrlPrefix(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Không thể giải mã ảnh "${file.name}".`));
    };
    img.src = url;
  });
}

/**
 * Nén nhẹ ảnh biên lai trên canvas xuống chiều ngang tối đa 1400px (JPEG 0.85)
 * và đảm bảo payload base64 luôn dưới 4MB trước khi gửi sang bộ Vision AI chung.
 */
async function compressReceiptImageToBase64(file: File): Promise<string> {
  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;
  if (!srcWidth || !srcHeight) {
    throw new Error(`Ảnh "${file.name}" không hợp lệ (kích thước 0px).`);
  }

  const attempts: Array<{ maxWidth: number; quality: number }> = [
    { maxWidth: MAX_IMAGE_WIDTH_PX, quality: INITIAL_JPEG_QUALITY },
    { maxWidth: MAX_IMAGE_WIDTH_PX, quality: 0.72 },
    { maxWidth: 1100, quality: 0.65 },
    { maxWidth: 960, quality: 0.55 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ canvas để nén ảnh biên lai.');
  }

  let lastBase64 = '';
  for (const cfg of attempts) {
    const scale = srcWidth > cfg.maxWidth ? cfg.maxWidth / srcWidth : 1;
    const targetW = Math.max(1, Math.round(srcWidth * scale));
    const targetH = Math.max(1, Math.round(srcHeight * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    lastBase64 = stripDataUrlPrefix(canvas.toDataURL('image/jpeg', cfg.quality));
    if (estimateBase64Bytes(lastBase64) <= MAX_PAYLOAD_BYTES) {
      return lastBase64;
    }
  }

  if (estimateBase64Bytes(lastBase64) > 4 * 1024 * 1024) {
    throw new Error(`Ảnh "${file.name}" vẫn vượt giới hạn 4MB sau khi nén — vui lòng chụp cắt gọn hơn.`);
  }
  return lastBase64;
}

async function runSequentiallyWithGap<T>(fn: () => Promise<T>): Promise<T> {
  const prev = ocrQueueTail;
  let release!: () => void;
  ocrQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    const elapsed = Date.now() - lastOcrRequestFinishedAt;
    if (lastOcrRequestFinishedAt > 0 && elapsed < SEQUENTIAL_GAP_MS) {
      await sleep(SEQUENTIAL_GAP_MS - elapsed);
    }
    return await fn();
  } finally {
    lastOcrRequestFinishedAt = Date.now();
    release();
  }
}

function buildErrorReceipt(params: {
  localId: string;
  fileName: string;
  previewUrl: string;
  errorMessage: string;
}): ParsedBankReceipt {
  return {
    localId: params.localId,
    fileName: params.fileName,
    previewUrl: params.previewUrl,
    bankName: '',
    referenceCode: '',
    transactionDate: new Date().toISOString().slice(0, 10),
    amountDigits: 0,
    amountInWords: '',
    isAmountVerified: false,
    amountVerificationNote: `Lỗi đọc biên lai: ${params.errorMessage}`,
    recipientName: '',
    recipientAccount: '',
    description: '',
    receiptCategory: 'PROJECT_PAYMENT',
    categoryLabel: 'Thanh toán dự án / Nhà thầu / NCC',
    ocrError: params.errorMessage,
  };
}

function resolveReceiptCategory(
  rawCategory: string,
  referenceCode: string,
  description: string,
  recipientName: string
): { category: ReceiptCategory; label: string } {
  const classified = classifyBankReceipt({ referenceCode, description, recipientName });
  // Ưu tiên quy tắc nhận diện cứng cho Rút tiền mặt về quỹ & Thu nợ lãi / LD...
  if (classified.category !== 'PROJECT_PAYMENT') {
    return classified;
  }
  const upper = rawCategory.trim().toUpperCase();
  if (upper === 'INTERNAL_CASH_WITHDRAWAL') {
    return {
      category: 'INTERNAL_CASH_WITHDRAWAL',
      label: 'Rút tiền mặt về quỹ / Chuyển quỹ nội bộ',
    };
  }
  if (upper === 'BANK_LOAN_INTEREST') {
    return {
      category: 'BANK_LOAN_INTEREST',
      label: 'Chi phí tài chính — Lãi vay ngân hàng',
    };
  }
  return classified;
}

export async function parseBankReceiptImage(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<ParsedBankReceipt> {
  const localId = `br-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const previewUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : '';

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  return runSequentiallyWithGap(async () => {
    try {
      let filePayload: { mimeType: string; data: string } | undefined;
      if (!isPdf) {
        onProgress?.({
          stage: 'extracting',
          percent: 25,
          message: `Đang nén nhẹ ảnh biên lai ${file.name} (<4MB)...`,
        });
        const base64Data = await compressReceiptImageToBase64(file);
        filePayload = { mimeType: 'image/jpeg', data: base64Data };
      }

      // Dùng lại đúng bộ xử lý trung tâm analyzeAnyDocumentSmart -> /api/gemini-analyze
      // đang chạy ổn định cho scan CCCD, Hợp đồng và Báo giá (Groq llama-3.3-70b-versatile chỉ hỗ trợ text).
      const aiRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
        file: isPdf ? file : undefined,
        fileName: file.name,
        filePayload,
        prompt: BANK_RECEIPT_PROMPT,
        responseSchema: BANK_RECEIPT_SCHEMA,
        fastMode: true,
        onProgress,
      });

      if (!aiRes.ok || !aiRes.data) {
        return buildErrorReceipt({
          localId,
          fileName: file.name,
          previewUrl,
          errorMessage:
            aiRes.error || 'Không thể đọc ảnh biên lai qua dịch vụ AI — vui lòng kiểm tra lại cấu hình.',
        });
      }

      const raw = aiRes.data;
      if (raw.offlineFallback === true) {
        return buildErrorReceipt({
          localId,
          fileName: file.name,
          previewUrl,
          errorMessage:
            'Máy chủ chưa có khóa Vision AI (GEMINI_API_KEY) để đọc ảnh/PDF biên lai. Lưu ý: Groq llama-3.3-70b-versatile chỉ hỗ trợ phân tích văn bản.',
        });
      }

      const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      const referenceCode = normalizeReferenceCode(str(raw.referenceCode));
      const transactionDate = normalizeDateIso(str(raw.transactionDate));
      const amountDigits = parseVndDigits(raw.amount ?? raw.amountDigits);
      const amountInWords = str(raw.amountInWords);
      const recipientName = str(raw.recipientName);
      const recipientBank = str(raw.recipientBank) || str(raw.bankName);
      const recipientAccount = str(raw.recipientAccount).replace(/\s+/g, '');
      const description = str(raw.description);

      const verification = verifyAmountMatchesWords(amountDigits, amountInWords);
      const resolvedCategory = resolveReceiptCategory(
        str(raw.receiptCategory),
        referenceCode,
        description,
        recipientName
      );

      onProgress?.({
        stage: 'done',
        percent: 100,
        message: `Đã đọc xong biên lai ${referenceCode || file.name}.`,
      });

      return {
        localId,
        fileName: file.name,
        previewUrl,
        bankName: recipientBank,
        referenceCode,
        transactionDate,
        amountDigits,
        amountInWords,
        isAmountVerified: verification.isVerified,
        amountVerificationNote: verification.note,
        recipientName,
        recipientAccount,
        description,
        receiptCategory: resolvedCategory.category,
        categoryLabel: resolvedCategory.label,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi đọc biên lai.';
      return buildErrorReceipt({
        localId,
        fileName: file.name,
        previewUrl,
        errorMessage: msg,
      });
    }
  });
}

export async function parseBankReceiptImagesSequentially(
  files: File[],
  onProgress?: (fileIndex: number, total: number, progress: SmartAiProgress) => void
): Promise<Array<{ receipt: ParsedBankReceipt; file: File }>> {
  const results: Array<{ receipt: ParsedBankReceipt; file: File }> = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const receipt = await parseBankReceiptImage(file, (prog) => {
      onProgress?.(i, files.length, prog);
    });
    results.push({ receipt, file });
  }
  return results;
}
