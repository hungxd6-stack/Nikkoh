import type { SmartAiProgress } from '../../utils/aiDocumentParser';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';

const TESSERACT_CDN_URL =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const PDFJS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER_CDN_URL =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_TEXT_MODEL = 'llama-3.3-70b-versatile';

const MAX_OCR_WIDTH_PX = 1400;
const PDF_TEXT_MAX_PAGES = 5;
const PDF_OCR_MAX_PAGES = 3;
const PDF_MIN_TEXT_LENGTH = 30;
const MIN_OCR_TEXT_LENGTH = 10;
const SEQUENTIAL_GAP_MS = 800;

let lastOcrRequestFinishedAt = 0;
let ocrQueueTail: Promise<void> = Promise.resolve();
let tesseractLoadPromise: Promise<TesseractGlobal> | null = null;
let pdfjsLoadPromise: Promise<PdfjsGlobal> | null = null;

interface TesseractRecognizeResult {
  data?: {
    text?: string;
  };
}

interface TesseractLoggerMessage {
  status?: string;
  progress?: number;
}

interface TesseractGlobal {
  recognize: (
    image: HTMLCanvasElement | File | Blob | string,
    langs?: string,
    options?: {
      logger?: (msg: TesseractLoggerMessage) => void;
    }
  ) => Promise<TesseractRecognizeResult>;
}

interface PdfTextItem {
  str?: string;
}

interface PdfPageViewport {
  width: number;
  height: number;
}

interface PdfPageProxy {
  getTextContent: () => Promise<{ items?: PdfTextItem[] }>;
  getViewport: (params: { scale: number }) => PdfPageViewport;
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfPageViewport;
  }) => { promise: Promise<void> };
}

interface PdfDocumentProxy {
  numPages: number;
  getPage: (pageNum: number) => Promise<PdfPageProxy>;
}

interface PdfjsGlobal {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (params: { data: ArrayBuffer | Uint8Array }) => {
    promise: Promise<PdfDocumentProxy>;
  };
}

declare global {
  interface Window {
    Tesseract?: TesseractGlobal;
    pdfjsLib?: PdfjsGlobal;
  }
}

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

/**
 * Chuẩn hóa mã tham chiếu ngân hàng:
 * - Viết hoa, bỏ khoảng trắng thừa.
 * - Tự sửa lỗi OCR hay nhầm chữ 'O' thành số '0' trong phần mã số của mã 'FT...' (VD: FT263566781O5683 -> FT26356678105683).
 */
export function normalizeReferenceCode(raw: string): string {
  const cleaned = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('FT')) {
    const rest = cleaned.slice(2).replace(/O/g, '0');
    return `FT${rest}`;
  }
  // Giữ nguyên phần hậu tố chữ như "\BDN" trong mã "LD2632442175\BDN"
  const ldMatch = cleaned.match(/^(LD)([0-9O]+)([\\/].*)?$/);
  if (ldMatch) {
    return `${ldMatch[1]}${ldMatch[2].replace(/O/g, '0')}${ldMatch[3] || ''}`;
  }
  return cleaned;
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
    if (t === 'le' || t === 'linh' || t === 'va') continue;
    if (t in VN_WORD_DIGIT) {
      seenAnyNumberToken = true;
      lastDigit = VN_WORD_DIGIT[t];
      current += lastDigit;
      continue;
    }
    if (t === 'muoi') {
      seenAnyNumberToken = true;
      current = lastDigit > 0 ? current - lastDigit + lastDigit * 10 : current + 10;
      lastDigit = 0;
      continue;
    }
    if (t === 'tram') {
      seenAnyNumberToken = true;
      current = lastDigit > 0 ? current - lastDigit + lastDigit * 100 : current + 100;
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
    }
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
      note: 'Biên lai không có dòng số tiền bằng chữ — vui lòng kiểm tra lại số tiền.',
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

function getGroqApiKey(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const val = (env?.VITE_GROQ_API_KEY || env?.GROQ_API_KEY || '').trim();
    if (val) return val;
  } catch {
    // ignore non-vite runtime
  }
  try {
    if (typeof process !== 'undefined' && process.env) {
      const val = (process.env.VITE_GROQ_API_KEY || process.env.GROQ_API_KEY || '').trim();
      if (val) return val;
    }
  } catch {
    // ignore runtime without process
  }
  return '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function loadExternalScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Không có DOM để tải thư viện OCR trên trình duyệt.'));
      return;
    }
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error(`Không thể tải script từ CDN: ${src}`)),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Không thể tải script từ CDN: ${src}`));
    };
    document.head.appendChild(script);
  });
}

async function ensureTesseractLoaded(): Promise<TesseractGlobal> {
  if (typeof window !== 'undefined' && window.Tesseract) {
    return window.Tesseract;
  }
  if (!tesseractLoadPromise) {
    tesseractLoadPromise = loadExternalScript(TESSERACT_CDN_URL)
      .then(() => {
        if (!window.Tesseract) {
          throw new Error('Đã tải Tesseract từ CDN nhưng không tìm thấy window.Tesseract.');
        }
        return window.Tesseract;
      })
      .catch((err) => {
        tesseractLoadPromise = null;
        throw err;
      });
  }
  return tesseractLoadPromise;
}

async function ensurePdfjsLoaded(): Promise<PdfjsGlobal> {
  if (typeof window !== 'undefined' && window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN_URL;
    return window.pdfjsLib;
  }
  if (!pdfjsLoadPromise) {
    pdfjsLoadPromise = loadExternalScript(PDFJS_CDN_URL)
      .then(() => {
        if (!window.pdfjsLib) {
          throw new Error('Đã tải PDF.js từ CDN nhưng không tìm thấy window.pdfjsLib.');
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN_URL;
        return window.pdfjsLib;
      })
      .catch((err) => {
        pdfjsLoadPromise = null;
        throw err;
      });
  }
  return pdfjsLoadPromise;
}

/**
 * Chuyển canvas sang ảnh thang xám (grayscale) và tăng độ tương phản nhẹ
 * để Tesseract 'vie+eng' đọc sắc nét hơn các biên lai Techcombank, VCB, MB, BIDV, ACB.
 */
function applyGrayscaleAndContrast(canvas: HTMLCanvasElement, contrastFactor = 1.38): HTMLCanvasElement {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const { width, height } = canvas;
  if (width <= 0 || height <= 0) return canvas;
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const contrasted = Math.max(0, Math.min(255, (gray - 128) * contrastFactor + 128));
      d[i] = contrasted;
      d[i + 1] = contrasted;
      d[i + 2] = contrasted;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Non-fatal fallback: keep original resized canvas
  }
  return canvas;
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

async function preprocessImageForOcr(file: File): Promise<HTMLCanvasElement> {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error(`Ảnh "${file.name}" không hợp lệ (kích thước 0px).`);
  }
  const scale = srcW > MAX_OCR_WIDTH_PX ? MAX_OCR_WIDTH_PX / srcW : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ canvas để tiền xử lý ảnh.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  return applyGrayscaleAndContrast(canvas);
}

async function extractTextFromImageFile(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<string> {
  onProgress?.({
    stage: 'extracting',
    percent: 18,
    message: `Đang chuyển xám & tăng tương phản ảnh ${file.name}...`,
  });
  const canvas = await preprocessImageForOcr(file);

  onProgress?.({
    stage: 'extracting',
    percent: 30,
    message: 'Đang tải bộ nhận diện chữ Tesseract (vie+eng)...',
  });
  const tesseract = await ensureTesseractLoaded();

  const result = await tesseract.recognize(canvas, 'vie+eng', {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        const pct = Math.min(72, Math.round(35 + m.progress * 37));
        onProgress?.({
          stage: 'extracting',
          percent: pct,
          message: `Đang đọc chữ trên biên lai (${Math.round(m.progress * 100)}%)...`,
        });
      }
    },
  });
  return (result?.data?.text || '').trim();
}

async function extractTextFromPdfFile(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<string> {
  onProgress?.({
    stage: 'extracting',
    percent: 15,
    message: 'Đang tải PDF.js từ CDN để đọc tệp PDF...',
  });
  const pdfjs = await ensurePdfjsLoaded();
  const buffer = await file.arrayBuffer();
  const pdfDoc = await pdfjs.getDocument({ data: buffer }).promise;

  const textPages = Math.min(pdfDoc.numPages, PDF_TEXT_MAX_PAGES);
  const textChunks: string[] = [];
  for (let p = 1; p <= textPages; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const pageText = (content.items || [])
      .map((item) => (item?.str || '').trim())
      .filter(Boolean)
      .join(' ');
    if (pageText) textChunks.push(pageText);
  }
  const combinedText = textChunks.join('\n').trim();
  if (combinedText.length >= PDF_MIN_TEXT_LENGTH) {
    return combinedText;
  }

  // Fallback PDF scan: render các trang đầu ra canvas -> xám/tăng tương phản -> Tesseract OCR
  onProgress?.({
    stage: 'extracting',
    percent: 32,
    message: `PDF là bản scan — đang OCR tối đa ${Math.min(pdfDoc.numPages, PDF_OCR_MAX_PAGES)} trang đầu...`,
  });
  const tesseract = await ensureTesseractLoaded();
  const ocrPages = Math.min(pdfDoc.numPages, PDF_OCR_MAX_PAGES);
  const ocrChunks: string[] = [];

  for (let p = 1; p <= ocrPages; p++) {
    const page = await pdfDoc.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = baseViewport.width > 0 ? Math.min(2.2, MAX_OCR_WIDTH_PX / baseViewport.width) : 1.8;
    const viewport = page.getViewport({ scale: Math.max(1.2, targetScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    applyGrayscaleAndContrast(canvas);
    onProgress?.({
      stage: 'extracting',
      percent: Math.min(72, Math.round(35 + (p / ocrPages) * 35)),
      message: `Đang OCR trang ${p}/${ocrPages} của PDF scan...`,
    });
    const res = await tesseract.recognize(canvas, 'vie+eng');
    const txt = (res?.data?.text || '').trim();
    if (txt) ocrChunks.push(txt);
  }

  return ocrChunks.join('\n').trim();
}

const BANK_RECEIPT_TEXT_PROMPT = `Bạn là trợ lý kế toán trưởng xây dựng Nikkoh Việt Nam.
Dưới đây là toàn bộ nội dung chữ (rawText) trích xuất bằng OCR từ BIÊN LAI CHUYỂN KHOẢN / BÁO NỢ NGÂN HÀNG Việt Nam (Techcombank Business, Vietcombank, MB, BIDV, ACB, TPBank, VPBank, Agribank...).
Hãy bóc tách chính xác và trả về DUY NHẤT 1 đối tượng JSON hợp lệ với đúng các khóa sau:
{
  "referenceCode": "Mã tham chiếu / Số bút toán (VD: FT26356678105683, LD2632442175\\\\BDN). Nếu OCR nhầm chữ O thành số 0 trong phần số của mã FT thì tự sửa lại thành 0.",
  "transactionDate": "Ngày giao dịch chuẩn YYYY-MM-DD (VD: 22/12/2026 -> 2026-12-22)",
  "amount": 0,
  "amountInWords": "Nguyên văn dòng số tiền bằng chữ nếu có trong rawText, không có thì để chuỗi rỗng",
  "recipientName": "Tên đơn vị / cá nhân nhận tiền (VD: CONG TY CO PHAN TAP DOAN KINH VIET LONG HN)",
  "recipientBank": "Tên ngân hàng nhận",
  "recipientAccount": "Số tài khoản nhận",
  "description": "Nội dung diễn giải chuyển khoản",
  "receiptCategory": "INTERNAL_CASH_WITHDRAWAL | BANK_LOAN_INTEREST | PROJECT_PAYMENT"
}
Quy tắc bắt buộc:
- amount là SỐ NGUYÊN DƯƠNG VNĐ (VD: "- VND 18,661,709" -> 18661709; bỏ dấu "-", bỏ chữ "VND" và dấu phẩy/chấm phân cách hàng nghìn).
- transactionDate chuẩn YYYY-MM-DD.
- receiptCategory:
  * "INTERNAL_CASH_WITHDRAWAL" nếu có "RUT TIEN MAT VE QUY" hoặc rút/chuyển quỹ nội bộ.
  * "BANK_LOAN_INTEREST" nếu mã giao dịch bắt đầu bằng "LD" hoặc nội dung có "Thu no lai" / lãi vay.
  * Còn lại là "PROJECT_PAYMENT".
- Không bịa số tiền nếu không thấy trong rawText (để 0).
- Chỉ trả về JSON, không kèm markdown hay giải thích.`;

function parseJsonObjectFromContent(content: string): Record<string, unknown> {
  const trimmed = content.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(withoutFence) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = withoutFence.indexOf('{');
    const end = withoutFence.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(withoutFence.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    }
  }
  throw new Error('Groq llama-3.3-70b-versatile không trả về JSON hợp lệ.');
}

async function callGroqTextExtractor(params: {
  apiKey: string;
  rawText: string;
  fileName: string;
}): Promise<Record<string, unknown>> {
  const clippedText = params.rawText.slice(0, 18_000);
  const res = await fetch(GROQ_CHAT_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: GROQ_TEXT_MODEL,
      temperature: 0,
      max_tokens: 1024,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'Bạn là chuyên gia kế toán xây dựng Nikkoh Việt Nam. Luôn trả về DUY NHẤT 1 đối tượng JSON hợp lệ khớp đúng schema được yêu cầu.',
        },
        {
          role: 'user',
          content: `${BANK_RECEIPT_TEXT_PROMPT}\n\nTên tệp: ${params.fileName}\n\n=== RAW TEXT OCR ===\n${clippedText}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    let detail = '';
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      detail = errJson?.error?.message || '';
    } catch {
      try {
        detail = (await res.text()).slice(0, 220);
      } catch {
        detail = '';
      }
    }
    throw new Error(`Groq HTTP ${res.status} (${GROQ_TEXT_MODEL})${detail ? `: ${detail}` : ''}`);
  }

  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = body?.choices?.[0]?.message?.content;
  if (!content || !content.trim()) {
    throw new Error(`Groq (${GROQ_TEXT_MODEL}) trả về nội dung rỗng.`);
  }
  return parseJsonObjectFromContent(content);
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

  const apiKey = getGroqApiKey();
  if (!apiKey) {
    return buildErrorReceipt({
      localId,
      fileName: file.name,
      previewUrl,
      errorMessage:
        'Chưa cấu hình VITE_GROQ_API_KEY trên môi trường. Vui lòng thêm biến môi trường VITE_GROQ_API_KEY để phân tích biên lai bằng Groq llama-3.3-70b-versatile.',
    });
  }

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  return runSequentiallyWithGap(async () => {
    try {
      const rawText = isPdf
        ? await extractTextFromPdfFile(file, onProgress)
        : await extractTextFromImageFile(file, onProgress);

      if (!rawText || rawText.replace(/\s+/g, '').length < MIN_OCR_TEXT_LENGTH) {
        return buildErrorReceipt({
          localId,
          fileName: file.name,
          previewUrl,
          errorMessage:
            'OCR trình duyệt không đọc được đủ nội dung chữ từ biên lai — vui lòng chụp ảnh rõ nét hơn hoặc kiểm tra lại tệp.',
        });
      }

      onProgress?.({
        stage: 'analyzing',
        percent: 80,
        message: `Groq (${GROQ_TEXT_MODEL}) đang bóc tách JSON từ ${file.name}...`,
      });

      const raw = await callGroqTextExtractor({
        apiKey,
        rawText,
        fileName: file.name,
      });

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
