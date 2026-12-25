import type { SmartAiProgress } from '../../utils/aiDocumentParser';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';

const TESSERACT_CDN_URL =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const PDFJS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER_CDN_URL =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';
const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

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
let cachedGroqModelId: string | null = null;
let cachedGroqModelFetchedAt = 0;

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

interface DeterministicReceiptFields {
  bankName: string;
  referenceCode: string;
  transactionDate: string;
  amountDigits: number;
  amountInWords: string;
  recipientName: string;
  recipientAccount: string;
  description: string;
  receiptCategory: ReceiptCategory;
  categoryLabel: string;
}

const NON_CHAT_MODEL_RE =
  /whisper|tts|guard|embed|rerank|playai|orpheus|moderation|safeguard|distil-whisper/i;

const DESCRIPTION_STOP_LABEL_RE =
  /^(?:trang\s*thai|status|phi\s*(?:giao\s*dich|chuyen|ck)?|so\s*tham\s*chieu|ma\s*giao\s*dich|so\s*but\s*toan|reference|trans(?:action)?\s*id|so\s*tien\s*bang\s*chu|bang\s*chu|chu\s*ky|luu\s*y|ghi\s*chu\s*he\s*thong|ngay\s*(?:lap|in|hach\s*toan)|kenh\s*giao\s*dich|tai\s*khoan\s*nguon|tu\s*tai\s*khoan|don\s*vi\s*chuyen)/i;

const KNOWN_VN_BANKS_RE =
  /\b(Techcombank|Vietcombank|VCB|TCB|BIDV|VietinBank|CTG|MB\s*Bank|MBBank|ACB|TPBank|VPBank|Agribank|Sacombank|HDBank|SHB|OCB|VIB|MSB|SeABank|Eximbank|LPBank|ABBank|Nam\s*A\s*Bank|Bac\s*A\s*Bank|PVcomBank|NCB|SCB)\b/i;

function cleanCapturedLine(value: string): string {
  return (value || '')
    .replace(/^[\s:：\-–—|•]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAmountFromRawText(rawText: string): number {
  // Ưu tiên 1: "VND 18,661,709" / "- VND 18,661,709" / "VNĐ 18.661.709"
  const prefixMatch = rawText.match(
    /[-–—]?\s*(?:VND|VNĐ)\s*[:.]?\s*([0-9][0-9.,\s]{2,20})/i
  );
  if (prefixMatch?.[1]) {
    const candidate = parseVndDigits(prefixMatch[1].trim().split(/\s+/)[0]);
    if (candidate > 0) return candidate;
  }

  // Ưu tiên 2: "18.661.709 VND" / "18,661,709 VNĐ" / "18.661.709 đ"
  const suffixMatch = rawText.match(
    /[-–—]?\s*([0-9]{1,3}(?:[.,][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]{5,15})\s*(?:VND|VNĐ|đ|₫)\b/i
  );
  if (suffixMatch?.[1]) {
    const candidate = parseVndDigits(suffixMatch[1]);
    if (candidate > 0) return candidate;
  }

  // Ưu tiên 3: Sau nhãn "Số tiền" / "Amount" có dấu phẩy hoặc chấm hàng nghìn
  const lines = rawText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const norm = stripVietnameseDiacritics(lines[i]);
    if (/(so tien|amount|tong tien|gia tri gd)/.test(norm) && !/bang chu/.test(norm)) {
      const windowText = `${lines[i]} ${lines[i + 1] || ''}`;
      const numMatch = windowText.match(/([0-9]{1,3}(?:[.,][0-9]{3})+(?:[.,][0-9]{1,2})?)/);
      if (numMatch?.[1]) {
        const candidate = parseVndDigits(numMatch[1]);
        if (candidate > 0) return candidate;
      }
    }
  }
  return 0;
}

function extractReferenceCodeFromRawText(rawText: string): string {
  // Hỗ trợ cả lỗi OCR nhầm chữ O -> số 0 trong mã FT / LD
  const ftMatch = rawText.match(/\b(FT[0-9O]{6,22})\b/i);
  if (ftMatch?.[1]) return normalizeReferenceCode(ftMatch[1]);

  const ldMatch = rawText.match(/\b(LD[0-9O]{6,20}(?:[\\/][A-Z0-9]{1,8})?)\b/i);
  if (ldMatch?.[1]) return normalizeReferenceCode(ldMatch[1]);

  const lines = rawText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const norm = stripVietnameseDiacritics(lines[i]);
    if (/(so tham chieu|ma giao dich|so but toan|reference|trans(?:action)?\s*id)/.test(norm)) {
      const candidateText = lines[i].includes(':')
        ? lines[i].split(':').slice(1).join(':')
        : lines[i + 1] || '';
      const token = cleanCapturedLine(candidateText).split(/\s+/)[0] || '';
      if (token.length >= 6 && /^[A-Z0-9\\/\\-]+$/i.test(token)) {
        return normalizeReferenceCode(token);
      }
    }
  }
  return '';
}

function parseValidDateCandidate(text: string): string | null {
  const dmy = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})\b/);
  if (dmy) {
    const dd = Number(dmy[1]);
    const mm = Number(dmy[2]);
    const yyyy = dmy[3];
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  const iso = text.match(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/);
  if (iso) {
    const yyyy = iso[1];
    const mm = Number(iso[2]);
    const dd = Number(iso[3]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  return null;
}

function extractTransactionDateFromRawText(rawText: string): string {
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const norm = stripVietnameseDiacritics(line);
    if (/(ngay giao dich|ngay chuyen|ngay thuc hien|ngay lap|thoi gian|date|value date)/.test(norm)) {
      const parsed = parseValidDateCandidate(line);
      if (parsed) return parsed;
    }
  }
  return parseValidDateCandidate(rawText) || new Date().toISOString().slice(0, 10);
}

function extractValueAfterLabels(lines: string[], labelPatterns: RegExp[]): string {
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;
    const normLine = stripVietnameseDiacritics(rawLine);
    for (const pat of labelPatterns) {
      const m = normLine.match(pat);
      if (!m) continue;
      // Thử tách phần sau dấu ':' hoặc sau nhãn trên cùng dòng gốc
      const colonIdx = rawLine.indexOf(':');
      if (colonIdx >= 0) {
        const afterColon = cleanCapturedLine(rawLine.slice(colonIdx + 1));
        if (afterColon && afterColon.length >= 2) return afterColon;
      }
      const matchEnd = (m.index ?? 0) + m[0].length;
      if (matchEnd < rawLine.length) {
        const sameLineRest = cleanCapturedLine(rawLine.slice(matchEnd));
        if (sameLineRest && sameLineRest.length >= 2 && !/^so\s*tien/i.test(stripVietnameseDiacritics(sameLineRest))) {
          return sameLineRest;
        }
      }
      // Nếu nhãn đứng riêng 1 dòng -> lấy dòng không rỗng kế tiếp
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
        const nextVal = cleanCapturedLine(lines[j]);
        if (nextVal && nextVal.length >= 2) return nextVal;
      }
    }
  }
  return '';
}

function extractDescriptionFromRawText(lines: string[]): string {
  const startLabelRe =
    /(?:noi dung dien giai|noi dung chuyen tien|noi dung giao dich|noi dung ck|noi dung|dien giai|remarks?|description|payment details)/;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;
    const normLine = stripVietnameseDiacritics(rawLine);
    const m = normLine.match(startLabelRe);
    if (!m) continue;

    const parts: string[] = [];
    const colonIdx = rawLine.indexOf(':');
    if (colonIdx >= 0) {
      const after = cleanCapturedLine(rawLine.slice(colonIdx + 1));
      if (after) parts.push(after);
    } else {
      const afterIdx = (m.index ?? 0) + m[0].length;
      const sameRest = cleanCapturedLine(rawLine.slice(afterIdx));
      if (sameRest) parts.push(sameRest);
    }

    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      const nextRaw = lines[j].trim();
      if (!nextRaw) break;
      const nextNorm = stripVietnameseDiacritics(nextRaw);
      if (DESCRIPTION_STOP_LABEL_RE.test(nextNorm)) break;
      parts.push(cleanCapturedLine(nextRaw));
    }

    const joined = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (joined) return joined;
  }
  return '';
}

/**
 * Bộ bóc tách biên lai ngân hàng chạy trực tiếp trên trình duyệt (Deterministic Parser).
 * Luôn hoạt động 100% dù không có API key hay Groq bận/lỗi mạng.
 */
export function parseReceiptFromRawText(rawText: string): DeterministicReceiptFields {
  const safeText = (rawText || '').trim();
  const lines = safeText.split(/\r?\n/);

  const amountDigits = extractAmountFromRawText(safeText);
  const referenceCode = extractReferenceCodeFromRawText(safeText);
  const transactionDate = extractTransactionDateFromRawText(safeText);

  const recipientName = extractValueAfterLabels(lines, [
    /^don vi thu huong\b/,
    /^nguoi thu huong\b/,
    /^ten nguoi (?:thu )?huong\b/,
    /^ten tai khoan (?:nhan|thu huong)\b/,
    /^tai khoan dich\b/,
    /^ben nhan\b/,
    /^beneficiary(?:\s+name)?\b/,
    /^den(?:\s*[:：]|$|\s+)/,
  ]);

  const rawBank = extractValueAfterLabels(lines, [
    /^ngan hang thu huong\b/,
    /^ngan hang nhan\b/,
    /^ngan hang huong\b/,
    /^tai ngan hang\b/,
    /^(?:at\s+)?bank(?:\s+name)?\b/,
  ]);
  const bankMatch = rawBank || safeText.match(KNOWN_VN_BANKS_RE)?.[1] || '';

  const rawAccount = extractValueAfterLabels(lines, [
    /^so tai khoan (?:nhan|thu huong|dich)\b/,
    /^stk (?:nhan|thu huong)\b/,
    /^tai khoan (?:nhan|thu huong)\b/,
    /^so tai khoan\b/,
    /^account\s*(?:no|number)\b/,
  ]);
  const accountDigitsMatch = rawAccount.replace(/\s+/g, '').match(/\d{6,20}/);
  const recipientAccount = accountDigitsMatch?.[0] || '';

  const amountInWords = extractValueAfterLabels(lines, [
    /^so tien bang chu\b/,
    /^bang chu\b/,
    /^amount in words\b/,
  ]);

  const description = extractDescriptionFromRawText(lines);
  const classified = classifyBankReceipt({ referenceCode, description, recipientName });

  return {
    bankName: cleanCapturedLine(bankMatch),
    referenceCode,
    transactionDate,
    amountDigits,
    amountInWords,
    recipientName,
    recipientAccount,
    description,
    receiptCategory: classified.category,
    categoryLabel: classified.label,
  };
}

const GROQ_POLISH_PROMPT = `Bạn là trợ lý kế toán trưởng xây dựng Nikkoh Việt Nam.
Dưới đây là rawText OCR từ biên lai chuyển khoản ngân hàng Việt Nam VÀ kết quả bóc tách sơ bộ.
Hãy làm sạch chính tả, sửa ký tự nhiễu OCR và trả về DUY NHẤT 1 đối tượng JSON hợp lệ:
{
  "referenceCode": "Mã FT... hoặc LD... (sửa chữ O nhầm thành 0 trong phần số FT)",
  "transactionDate": "YYYY-MM-DD",
  "amount": 0,
  "amountInWords": "Số tiền bằng chữ nếu có, không có để chuỗi rỗng",
  "recipientName": "Tên đơn vị / cá nhân nhận tiền sạch đẹp",
  "recipientBank": "Tên ngân hàng nhận",
  "recipientAccount": "Số tài khoản nhận",
  "description": "Toàn bộ nội dung diễn giải chuyển khoản",
  "receiptCategory": "INTERNAL_CASH_WITHDRAWAL | BANK_LOAN_INTEREST | PROJECT_PAYMENT"
}
Quy tắc:
- amount là SỐ NGUYÊN DƯƠNG VNĐ (bỏ "-", "VND", dấu phẩy/chấm hàng nghìn).
- Không bịa số tiền nếu không có trong rawText.`;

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
  return {};
}

/**
 * Tự động gọi GET /openai/v1/models để tìm id model chat đang active trên tài khoản Groq.
 * Không viết cứng tên model (tránh hoàn toàn lỗi HTTP 404 model does not exist).
 */
async function discoverActiveGroqChatModel(apiKey: string): Promise<string | null> {
  if (
    cachedGroqModelId &&
    Date.now() - cachedGroqModelFetchedAt < GROQ_MODEL_CACHE_TTL_MS
  ) {
    return cachedGroqModelId;
  }
  try {
    const res = await fetch(GROQ_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const list = (json?.data ?? []).filter(
      (m) =>
        typeof m?.id === 'string' &&
        m.id.trim().length > 0 &&
        m.active !== false &&
        !NON_CHAT_MODEL_RE.test(m.id)
    );
    if (list.length === 0) return null;

    const preferred =
      list.find((m) => m.id === 'llama-3.1-8b-instant') ||
      list.find((m) => /llama-3\.1|llama3|llama/i.test(m.id || '')) ||
      list.find((m) => /mixtral|qwen|gemma/i.test(m.id || '')) ||
      list[0];

    cachedGroqModelId = preferred?.id?.trim() || null;
    cachedGroqModelFetchedAt = Date.now();
    return cachedGroqModelId;
  } catch {
    return null;
  }
}

/**
 * Bước 3 (không bắt buộc — không bao giờ ném lỗi đỏ chặn người dùng):
 * Dùng Groq để làm sạch chính tả tên/diễn giải nếu lấy được model khả dụng.
 */
async function tryPolishWithGroq(params: {
  apiKey: string;
  rawText: string;
  fileName: string;
  baseline: DeterministicReceiptFields;
}): Promise<Record<string, unknown> | null> {
  const modelId = await discoverActiveGroqChatModel(params.apiKey);
  if (!modelId) return null;

  try {
    const res = await fetch(GROQ_CHAT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0,
        max_tokens: 900,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Bạn là trợ lý kế toán xây dựng Nikkoh Việt Nam. Luôn trả về DUY NHẤT 1 đối tượng JSON hợp lệ.',
          },
          {
            role: 'user',
            content: `${GROQ_POLISH_PROMPT}\n\nTệp: ${params.fileName}\n\nBóc tách sơ bộ:\n${JSON.stringify(
              {
                referenceCode: params.baseline.referenceCode,
                transactionDate: params.baseline.transactionDate,
                amount: params.baseline.amountDigits,
                recipientName: params.baseline.recipientName,
                recipientBank: params.baseline.bankName,
                recipientAccount: params.baseline.recipientAccount,
                description: params.baseline.description,
              }
            )}\n\n=== RAW TEXT OCR ===\n${params.rawText.slice(0, 12_000)}`,
          },
        ],
      }),
    });

    if (!res.ok) {
      if (res.status === 404) {
        cachedGroqModelId = null;
        cachedGroqModelFetchedAt = 0;
      }
      return null;
    }

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = body?.choices?.[0]?.message?.content;
    if (!content || !content.trim()) return null;
    const parsed = parseJsonObjectFromContent(content);
    return Object.keys(parsed).length > 0 ? parsed : null;
  } catch {
    return null;
  }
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

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  return runSequentiallyWithGap(async () => {
    try {
      // BƯỚC 1: Đọc chữ bằng Tesseract.js (vie+eng) hoặc PDF.js (tự OCR nếu PDF scan)
      const rawText = isPdf
        ? await extractTextFromPdfFile(file, onProgress)
        : await extractTextFromImageFile(file, onProgress);

      if (!rawText || rawText.replace(/\s+/g, '').length < MIN_OCR_TEXT_LENGTH) {
        return buildErrorReceipt({
          localId,
          fileName: file.name,
          previewUrl,
          errorMessage:
            'OCR trình duyệt không đọc được đủ nội dung chữ từ biên lai — vui lòng chụp ảnh rõ nét hơn hoặc nhập tay.',
        });
      }

      // BƯỚC 2: Bộ bóc tách trực tiếp trên trình duyệt (luôn chạy thành công 100%, không cần API)
      onProgress?.({
        stage: 'analyzing',
        percent: 78,
        message: `Đang bóc tách trực tiếp biên lai ${file.name}...`,
      });
      const baseline = parseReceiptFromRawText(rawText);

      // BƯỚC 3: Chỉ nhờ Groq làm mượt tên/diễn giải nếu lấy được model khả dụng (lỗi sẽ giữ nguyên Bước 2)
      const apiKey = getGroqApiKey();
      let polished: Record<string, unknown> | null = null;
      if (apiKey) {
        onProgress?.({
          stage: 'analyzing',
          percent: 88,
          message: 'Đang kiểm tra model Groq khả dụng để làm sạch chính tả (tùy chọn)...',
        });
        polished = await tryPolishWithGroq({
          apiKey,
          rawText,
          fileName: file.name,
          baseline,
        });
      }

      const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      const referenceCode = normalizeReferenceCode(
        str(polished?.referenceCode) || baseline.referenceCode
      );
      const transactionDate = normalizeDateIso(
        str(polished?.transactionDate) || baseline.transactionDate
      );
      const polishedAmount = polished
        ? parseVndDigits(polished.amount ?? polished.amountDigits)
        : 0;
      const amountDigits = polishedAmount > 0 ? polishedAmount : baseline.amountDigits;
      const amountInWords = str(polished?.amountInWords) || baseline.amountInWords;
      const recipientName = str(polished?.recipientName) || baseline.recipientName;
      const recipientBank =
        str(polished?.recipientBank) || str(polished?.bankName) || baseline.bankName;
      const recipientAccount = (
        str(polished?.recipientAccount) || baseline.recipientAccount
      ).replace(/\s+/g, '');
      const description = str(polished?.description) || baseline.description;

      const verification = verifyAmountMatchesWords(amountDigits, amountInWords);
      const resolvedCategory = resolveReceiptCategory(
        str(polished?.receiptCategory),
        referenceCode,
        description,
        recipientName
      );

      onProgress?.({
        stage: 'done',
        percent: 100,
        message: polished
          ? `Đã đọc & làm mượt biên lai ${referenceCode || file.name}.`
          : `Đã bóc tách trực tiếp biên lai ${referenceCode || file.name}.`,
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
