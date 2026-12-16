import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  countExtractedCccdFields,
  type ExtractedCccdData,
  sanitizeExtractedCccdData,
} from './cccdOcr.ts';
import {
  countExtractedQuotationFields,
  type ExtractedQuotationData,
  sanitizeExtractedQuotationData,
} from './quotationOcr.ts';

export const GEMINI_VISION_MODEL = 'gemini-2.5-flash-lite';
export const GEMINI_VISION_FALLBACK_MODEL = 'gemini-2.5-flash';
export const GEMINI_VISION_TERTIARY_MODEL = 'gemini-2.5-pro';
export const GEMINI_VISION_MODELS = [
  GEMINI_VISION_MODEL,
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_TERTIARY_MODEL,
  'gemini-3-flash-preview',
] as const;

const DIRECT_VISION_TIMEOUT_MS = 120000;
export const SCANNED_PDF_TIMEOUT_MS = 120000;

export const MISSING_GEMINI_KEY_MESSAGE =
  'Chưa cấu hình VITE_GEMINI_API_KEY trên Vercel Settings — Vui lòng thêm biến môi trường hoặc nhập tay';

export interface InlineDocumentPayload {
  mimeType: string;
  data: string;
}

export interface GeminiUploadedFileRef {
  name: string;
  uri: string;
  mimeType: string;
  state?: string;
}

export interface FastDocumentExtractResult {
  documentText?: string;
  filePayload?: InlineDocumentPayload;
  rawFile?: File;
  useGeminiFileApi?: boolean;
  isScannedPdf?: boolean;
  extractedBy:
    | 'pdf-file-api'
    | 'excel'
    | 'docx'
    | 'rtf'
    | 'doc'
    | 'image'
    | 'plain-text';
}

export interface CccdVisionParseResult {
  ok: boolean;
  data?: ExtractedCccdData;
  filledCount?: number;
  extractedCount?: number;
  error?: string;
}

export interface QuotationVisionParseResult {
  ok: boolean;
  data?: ExtractedQuotationData;
  extractedCount?: number;
  error?: string;
}

/**
 * Prompt chuẩn hỗ trợ cả 2 mẫu thẻ Việt Nam:
 * - Thẻ CCCD gắn chip cũ ("CĂN CƯỚC CÔNG DÂN")
 * - Thẻ Căn cước mới 2024 (tiêu đề "CĂN CƯỚC" màu đỏ)
 */
export const CCCD_VISION_PROMPT = [
  'Hãy trích xuất chính xác thông tin từ ảnh thẻ Căn cước công dân (CCCD) gắn chip cũ hoặc Thẻ Căn cước mới của Việt Nam.',
  'Nhận diện đúng mẫu thẻ và đọc chính xác theo quy tắc sau:',
  '• MẪU 1 — THẺ CCCD GẮN CHIP CŨ (tiêu đề "CĂN CƯỚC CÔNG DÂN"):',
  '  - Mặt trước: đọc fullName (Họ và tên IN HOA có dấu tiếng Việt), idNumber (đúng 12 chữ số), dateOfBirth (dd/mm/yyyy), permanentAddress (Nơi thường trú đầy đủ).',
  '  - Mặt sau: đọc issueDate (Ngày, tháng, năm cấp định dạng dd/mm/yyyy) và issuePlace (ví dụ: Cục Cảnh sát quản lý hành chính về trật tự xã hội).',
  '• MẪU 2 — THẺ CĂN CƯỚC MỚI (tiêu đề "CĂN CƯỚC" màu đỏ):',
  '  - Mặt trước: đọc fullName (Họ và tên IN HOA có dấu tiếng Việt), idNumber (Số định danh cá nhân gồm đúng 12 chữ số), dateOfBirth (dd/mm/yyyy).',
  '  - Mặt sau: đọc permanentAddress (mục "Nơi cư trú" ở mặt sau), issueDate (mục "Ngày, tháng, năm cấp" định dạng dd/mm/yyyy) và issuePlace (mục "Nơi cấp": BỘ CÔNG AN).',
  'Trả về DUY NHẤT JSON thuần đúng 6 khóa: fullName, idNumber, dateOfBirth, permanentAddress, issueDate, issuePlace.',
  'QUY TẮC BẮT BUỘC:',
  '- fullName: IN HOA có dấu chuẩn tiếng Việt (ví dụ: NGUYỄN VĂN NAM).',
  '- idNumber: đúng 12 chữ số 0-9, không khoảng trắng, không ký tự lạ.',
  '- dateOfBirth và issueDate: bắt buộc định dạng dd/mm/yyyy (ví dụ: 15/08/1988).',
  '- Nếu ảnh bị mờ, lóa, che khuất hoặc thiếu mặt trước/sau khiến không đọc chắc chắn trường nào thì trả về chuỗi rỗng "" cho trường đó. Tuyệt đối KHÔNG đoán hoặc bịa thông tin.',
].join('\n');

export const QUOTATION_VISION_PROMPT = [
  'Bạn là chuyên viên Purchasing xây dựng & nội thất của công ty Nikkoh.',
  'Hãy đọc kỹ tệp báo giá (kể cả file PDF scan từ máy in, ảnh chụp có đóng dấu mộc đỏ/chữ ký tay, hoặc bảng Excel) và trích xuất CHÍNH XÁC toàn bộ thông tin sang JSON thuần đúng schema:',
  '- partnerName: Tên công ty / đơn vị / nhà thầu / nhà cung cấp hoặc họ tên cá nhân/tổ thợ gửi báo giá (đọc ở tiêu đề đầu trang hoặc dấu mộc đỏ).',
  '- contactName: Tên người liên hệ / người báo giá / đại diện ký tên.',
  '- address: Địa chỉ công ty / đơn vị / địa chỉ thường trú.',
  '- taxCodeOrId: Mã số thuế (MST) hoặc Số CCCD 12 số (nếu là cá nhân/tổ thợ).',
  '- phone: Số điện thoại / Hotline liên hệ.',
  '- email: Địa chỉ email (nếu có).',
  '- refCode: Số báo giá và/hoặc ngày báo giá (ví dụ: "BG-05/2026 ngày 10/06/2026").',
  '- items: Danh sách ĐẦY ĐỦ các hạng mục công việc / vật tư trong bảng báo giá gồm: name (tên hạng mục + quy cách ngắn), quantity (số lượng/khối lượng dạng số), unit (đơn vị tính: m2, md, cái, bộ, gói, tấm, cây...), unitPrice (đơn giá VNĐ dạng số nguyên), totalAmount (thành tiền VNĐ dạng số nguyên).',
  '- preTaxAmount: Tổng giá trị trước thuế (VNĐ, số nguyên).',
  '- vatPercent: Thuế suất VAT (%) dạng số (0, 5, 8, hoặc 10). Nếu báo giá ghi "chưa bao gồm VAT" hoặc không có VAT thì để 0.',
  '- vatAmount: Tiền thuế VAT (VNĐ, số nguyên).',
  '- totalAmount: Tổng cộng giá trị thanh toán sau thuế (VNĐ, số nguyên).',
  '- paymentTerms: Hình thức & điều kiện thanh toán ghi trên báo giá (ví dụ: "Tạm ứng 50% khi đặt hàng, thanh toán 50% còn lại sau khi giao hàng/nghiệm thu").',
  '- bankAccountNumber: Số tài khoản ngân hàng thụ hưởng (chỉ gồm số).',
  '- bankName: Tên ngân hàng & chi nhánh.',
  '- bankAccountHolder: Tên chủ tài khoản thụ hưởng (thường là tên công ty hoặc cá nhân gửi báo giá).',
  '- notes: Ghi chú ngắn về thời gian giao hàng / tiến độ / bảo hành / hiệu lực báo giá (nếu có).',
  'QUY TẮC: Trả về JSON thuần, không bọc markdown. Đọc kỹ các chữ số VNĐ dấu chấm/phẩy (ví dụ 12.500.000 -> 12500000). Không bịa thông tin. Trường nào không có trong báo giá thì trả về "" (chuỗi rỗng) hoặc 0 (số).',
].join('\n');

const CCCD_REST_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    fullName: { type: 'STRING' },
    idNumber: { type: 'STRING' },
    dateOfBirth: { type: 'STRING' },
    permanentAddress: { type: 'STRING' },
    issueDate: { type: 'STRING' },
    issuePlace: { type: 'STRING' },
  },
};

const QUOTATION_REST_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    partnerName: { type: 'STRING' },
    contactName: { type: 'STRING' },
    address: { type: 'STRING' },
    taxCodeOrId: { type: 'STRING' },
    phone: { type: 'STRING' },
    email: { type: 'STRING' },
    refCode: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          quantity: { type: 'NUMBER' },
          unit: { type: 'STRING' },
          unitPrice: { type: 'NUMBER' },
          totalAmount: { type: 'NUMBER' },
        },
      },
    },
    preTaxAmount: { type: 'NUMBER' },
    vatPercent: { type: 'NUMBER' },
    vatAmount: { type: 'NUMBER' },
    totalAmount: { type: 'NUMBER' },
    paymentTerms: { type: 'STRING' },
    bankAccountNumber: { type: 'STRING' },
    bankName: { type: 'STRING' },
    bankAccountHolder: { type: 'STRING' },
    notes: { type: 'STRING' },
  },
};

/**
 * Lấy Gemini API Key an toàn trên mọi môi trường (Vite / Vercel / AI Studio / Node):
 * Ưu tiên lần lượt: VITE_GEMINI_API_KEY -> GEMINI_API_KEY -> process.env.GEMINI_API_KEY.
 */
export function resolveGeminiApiKey(): string {
  const fromVite =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GEMINI_API_KEY as string | undefined) ||
        ((import.meta.env as Record<string, string | undefined>).GEMINI_API_KEY as
          | string
          | undefined) ||
        ''
      : '';
  if (typeof fromVite === 'string' && fromVite.trim()) {
    return fromVite.trim();
  }

  if (typeof process !== 'undefined' && process.env) {
    const fromProcess = (
      process.env.GEMINI_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      ''
    ).trim();
    if (fromProcess) return fromProcess;
  }

  return '';
}

function inferMimeTypeFromUrlOrName(
  urlOrName: string,
  fallback = 'image/jpeg'
): string {
  const clean = urlOrName.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.heic')) return 'image/heic';
  if (clean.endsWith('.heif')) return 'image/heif';
  if (clean.endsWith('.pdf')) return 'application/pdf';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return fallback;
}

function normalizeMimeType(
  rawType: string | undefined | null,
  urlOrName = '',
  fallback = 'image/jpeg'
): string {
  const cleaned = (rawType || '').split(';')[0].trim().toLowerCase();
  if (
    cleaned &&
    cleaned !== 'application/octet-stream' &&
    (cleaned.startsWith('image/') || cleaned === 'application/pdf')
  ) {
    return cleaned === 'image/jpg' ? 'image/jpeg' : cleaned;
  }
  return inferMimeTypeFromUrlOrName(urlOrName, fallback);
}

function blobToBase64Data(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        const clean = (commaIdx >= 0 ? result.slice(commaIdx + 1) : result).trim();
        resolve(clean);
      };
      reader.onerror = () => reject(new Error('Không thể đọc dữ liệu tệp hình ảnh.'));
      reader.readAsDataURL(blob);
    });
  }
  // Node.js fallback (ví dụ khi chạy unit tests)
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  });
}

function detectMimeFromBase64Signature(
  base64Data: string,
  currentMime: string
): string {
  // %PDF magic bytes in base64 always start with "JVBERi"
  if (base64Data.startsWith('JVBERi')) {
    return 'application/pdf';
  }
  return currentMime;
}

/**
 * Chuyển đổi mọi nguồn ảnh/PDF (File mới chọn, Blob, chuỗi Data URL Base64, chuỗi Base64 thuần,
 * hoặc URL Supabase Storage `https://...`) sang `{ mimeType, data }` sạch để gửi cho Gemini Vision (`inlineData`).
 */
export async function imageSourceToBase64(
  src?: File | Blob | string | null,
  fallbackMimeType = 'image/jpeg'
): Promise<InlineDocumentPayload | null> {
  if (!src) return null;

  if (typeof Blob !== 'undefined' && src instanceof Blob) {
    if (!src.size) return null;
    const fileName = 'name' in src && typeof src.name === 'string' ? src.name : '';
    const data = await blobToBase64Data(src);
    if (!data) return null;
    const mimeType = detectMimeFromBase64Signature(
      data,
      normalizeMimeType(src.type, fileName, fallbackMimeType)
    );
    return { mimeType, data };
  }

  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  // 1. Data URL Base64: data:image/jpeg;base64,... hoặc data:application/pdf;base64,...
  const dataUrlMatch = trimmed.match(
    /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/i
  );
  if (dataUrlMatch) {
    const cleanData = dataUrlMatch[2].replace(/\s+/g, '');
    if (cleanData.length < 16) return null;
    const mimeType = detectMimeFromBase64Signature(
      cleanData,
      normalizeMimeType(dataUrlMatch[1], '', fallbackMimeType)
    );
    return { mimeType, data: cleanData };
  }

  // 2. URL từ Supabase Storage / HTTP(S) / blob: / đường dẫn tương đối
  if (/^(https?:\/\/|blob:|\/)/i.test(trimmed)) {
    try {
      let res: Response;
      try {
        res = await fetch(trimmed, { mode: 'cors' });
      } catch {
        res = await fetch(trimmed);
      }
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob.size) return null;
      const headerType = res.headers?.get?.('content-type') || blob.type;
      const data = await blobToBase64Data(blob);
      if (!data) return null;
      const mimeType = detectMimeFromBase64Signature(
        data,
        normalizeMimeType(headerType, trimmed, fallbackMimeType)
      );
      return { mimeType, data };
    } catch {
      return null;
    }
  }

  // 3. Chuỗi Base64 thuần (không có prefix data:)
  const rawCandidate = trimmed.replace(/\s+/g, '');
  if (rawCandidate.length >= 32 && /^[A-Za-z0-9+/=]+$/.test(rawCandidate)) {
    return {
      mimeType: detectMimeFromBase64Signature(rawCandidate, fallbackMimeType),
      data: rawCandidate,
    };
  }

  return null;
}

/**
 * Bóc tách JSON thuần từ phản hồi văn bản của Gemini (kể cả khi bị bọc ```json ... ```).
 */
export function parseGeminiJsonText(rawText: string): Record<string, unknown> {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      const parsed = JSON.parse(match[0]) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
}

export type GeminiRestPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType: string; fileUri: string } };

/**
 * Tải trực tiếp file PDF / ảnh / tài liệu nhị phân lên Google Gemini File API
 * (POST https://generativelanguage.googleapis.com/upload/v1beta/files) với giao thức raw (< 1 giây).
 * Hoạt động 100% ổn định trên Vercel và trình duyệt — không phụ thuộc pdfjs-dist Worker.
 */
export async function uploadFileToGemini(
  file: File | Blob,
  apiKey: string,
  timeoutMs = 60000
): Promise<{ ok: boolean; file?: GeminiUploadedFileRef; error?: string }> {
  if (!apiKey.trim()) {
    return { ok: false, error: MISSING_GEMINI_KEY_MESSAGE };
  }

  const inferredName = typeof File !== 'undefined' && file instanceof File ? file.name : '';
  const mimeType =
    (file.type || '').trim() ||
    (inferredName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/pdf');

  const uploadUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(
    apiKey
  )}`;

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'raw',
        'Content-Type': mimeType,
      },
      body: file,
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => null)) as {
      file?: { name?: string; uri?: string; mimeType?: string; state?: string };
      name?: string;
      uri?: string;
      mimeType?: string;
      state?: string;
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      const apiMsg = json?.error?.message || `HTTP ${res.status}`;
      if (res.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(apiMsg)) {
        return {
          ok: false,
          error:
            'Khóa VITE_GEMINI_API_KEY không hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại trên Vercel Settings.',
        };
      }
      return {
        ok: false,
        error: `Lỗi tải file lên Google Gemini File API (HTTP ${res.status}): ${apiMsg}`,
      };
    }

    const meta = json?.file ?? json;
    const fileUri = typeof meta?.uri === 'string' ? meta.uri.trim() : '';
    const fileName = typeof meta?.name === 'string' ? meta.name.trim() : '';
    const resolvedMime =
      typeof meta?.mimeType === 'string' && meta.mimeType.trim()
        ? meta.mimeType.trim()
        : mimeType;
    let state = typeof meta?.state === 'string' ? meta.state.trim().toUpperCase() : 'ACTIVE';

    if (!fileUri) {
      return {
        ok: false,
        error: 'Google Gemini File API không trả về fileUri hợp lệ.',
      };
    }

    // Nếu Google đang xử lý file PDF lớn (state === PROCESSING), chờ ngắn cho đến khi ACTIVE
    if (state === 'PROCESSING' && fileName) {
      const statusUrl = `https://generativelanguage.googleapis.com/v1beta/${fileName.replace(
        /^\/+/,
        ''
      )}?key=${encodeURIComponent(apiKey)}`;
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const checkRes = await fetch(statusUrl, { method: 'GET' });
          if (!checkRes.ok) break;
          const checkJson = (await checkRes.json().catch(() => null)) as {
            state?: string;
            file?: { state?: string };
          } | null;
          state = String(checkJson?.file?.state ?? checkJson?.state ?? 'ACTIVE').toUpperCase();
          if (state === 'ACTIVE' || state === 'FAILED') break;
        } catch {
          break;
        }
      }
      if (state === 'FAILED') {
        return {
          ok: false,
          error: 'Google Gemini File API không thể xử lý tệp PDF này. Vui lòng kiểm tra file không bị hỏng hoặc đặt mật khẩu.',
        };
      }
    }

    return {
      ok: true,
      file: {
        name: fileName,
        uri: fileUri,
        mimeType: resolvedMime,
        state,
      },
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || /aborted|timeout/i.test(err.message));
    return {
      ok: false,
      error: isAbort
        ? 'Hết thời gian tải file lên Google Gemini File API. Vui lòng kiểm tra kết nối mạng và thử lại.'
        : err instanceof Error
        ? `Không thể tải file lên Google Gemini File API: ${err.message}`
        : 'Không thể tải file lên Google Gemini File API.',
    };
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Xóa file tạm vừa tải lên Google Gemini File API ngay sau khi trích xuất xong để dọn bộ nhớ đám mây.
 */
export async function deleteGeminiUploadedFile(
  fileName: string,
  apiKey: string
): Promise<void> {
  const cleanName = (fileName || '').trim().replace(/^\/+/, '');
  if (!cleanName || !apiKey.trim()) return;
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${cleanName}?key=${encodeURIComponent(
        apiKey
      )}`,
      { method: 'DELETE' }
    );
  } catch {
    // Best-effort cleanup: không làm gián đoạn luồng chính
  }
}

async function callGeminiVisionDirectRest(params: {
  apiKey: string;
  parts: GeminiRestPart[];
  responseSchema: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; modelUsed?: string }> {
  let lastError = 'Không thể kết nối Gemini Vision API.';
  const totalBudgetMs = params.timeoutMs ?? DIRECT_VISION_TIMEOUT_MS;
  const totalBudgetSec = Math.round(totalBudgetMs / 1000);
  const startedAtMs = Date.now();

  for (let modelIdx = 0; modelIdx < GEMINI_VISION_MODELS.length; modelIdx++) {
    const remainingMs = totalBudgetMs - (Date.now() - startedAtMs);
    if (remainingMs <= 1500) {
      return {
        ok: false,
        error: `Hết thời gian chờ AI phản hồi (tối đa ${totalBudgetSec} giây). Vui lòng thử lại.`,
      };
    }

    const modelName = GEMINI_VISION_MODELS[modelIdx];
    const hasNextModel = modelIdx < GEMINI_VISION_MODELS.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      params.apiKey
    )}`;

    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      responseSchema: params.responseSchema,
      temperature: 0.1,
    };
    if (/^gemini-2\.5-flash/i.test(modelName)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
      const attemptRemainingMs = totalBudgetMs - (Date.now() - startedAtMs);
      if (attemptRemainingMs <= 1000) {
        return {
          ok: false,
          error: `Hết thời gian chờ AI phản hồi (tối đa ${totalBudgetSec} giây). Vui lòng thử lại.`,
        };
      }

      const controller = new AbortController();
      const timerId = setTimeout(() => controller.abort(), attemptRemainingMs);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ role: 'user', parts: params.parts }],
            generationConfig,
          }),
        });

        const payload = (await res.json().catch(() => null)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
          error?: { code?: number; message?: string; status?: string };
        } | null;

        if (!res.ok) {
          const apiMsg = payload?.error?.message || `HTTP ${res.status}`;
          if (
            res.status === 403 ||
            /API_KEY_INVALID|PERMISSION_DENIED/i.test(apiMsg)
          ) {
            return {
              ok: false,
              error:
                'Khóa VITE_GEMINI_API_KEY không hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại trên Vercel Settings / Settings > Secrets.',
            };
          }
          if (
            res.status === 404 ||
            /NOT_FOUND|no longer available|is not found/i.test(apiMsg)
          ) {
            lastError = `Model ${modelName} không khả dụng (HTTP 404): ${apiMsg}`;
            if (hasNextModel) {
              break; // Tự động chuyển sang model dự phòng tiếp theo
            }
            return { ok: false, error: lastError };
          }
          if (res.status === 429 || /RESOURCE_EXHAUSTED/i.test(apiMsg)) {
            lastError =
              'Hệ thống AI tạm quá tải hạn mức. Vui lòng thử lại sau vài giây hoặc nhập tay.';
            if (hasNextModel) {
              break; // Chuyển sang model dự phòng tiếp theo
            }
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            return { ok: false, error: lastError };
          }
          lastError = `Lỗi Gemini Vision (${modelName} - ${res.status}): ${apiMsg}`;
          if (hasNextModel) {
            break; // Thử ngay model dự phòng tiếp theo
          }
          if (res.status >= 500 && attempt < 2) {
            await new Promise((r) => setTimeout(r, 700 * attempt));
            continue;
          }
          return { ok: false, error: lastError };
        }

        const rawText = (payload?.candidates?.[0]?.content?.parts ?? [])
          .map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('')
          .trim();

        const parsed = parseGeminiJsonText(rawText);
        if (Object.keys(parsed).length === 0 && hasNextModel) {
          lastError = `Model ${modelName} không trả về dữ liệu JSON hợp lệ.`;
          break;
        }

        return {
          ok: true,
          data: parsed,
          modelUsed: modelName,
        };
      } catch (err) {
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' || /aborted|timeout/i.test(err.message));
        if (isAbort) {
          return {
            ok: false,
            error: `Hết thời gian chờ AI phản hồi (tối đa ${totalBudgetSec} giây). Vui lòng thử lại.`,
          };
        }
        lastError =
          err instanceof Error
            ? `Lỗi kết nối Gemini Vision (${modelName}): ${err.message}`
            : 'Không thể kết nối Gemini Vision API.';
        if (hasNextModel) {
          break; // Chuyển sang model dự phòng tiếp theo
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
      } finally {
        clearTimeout(timerId);
      }
    }
  }

  return { ok: false, error: lastError };
}

interface BackendCallOutcome {
  handled: boolean;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  missingKey?: boolean;
}

async function tryBackendExtractEndpoint(
  path: '/api/extract-cccd' | '/api/extract-quotation',
  body: Record<string, unknown>
): Promise<BackendCallOutcome> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Khi deploy tĩnh trên Vercel không có server.ts hoặc route trả HTML SPA fallback -> fallback sang Gemini Vision trực tiếp
    if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
      return { handled: false, ok: false };
    }

    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      data?: Record<string, unknown>;
      error?: string;
      code?: string;
    } | null;

    if (!json) {
      return { handled: false, ok: false };
    }

    if (res.status === 503 || json.code === 'MISSING_API_KEY') {
      return {
        handled: false,
        ok: false,
        missingKey: true,
        error: json.error,
      };
    }

    if (!res.ok || !json.ok || !json.data) {
      return {
        handled: true,
        ok: false,
        error: json.error || 'Không thể xử lý yêu cầu AI lúc này.',
      };
    }

    return {
      handled: true,
      ok: true,
      data: json.data,
    };
  } catch {
    return { handled: false, ok: false };
  }
}

/**
 * Đọc dữ liệu từ ảnh CCCD (cả mẫu CCCD gắn chip cũ & Thẻ Căn cước mới) bằng Gemini Vision (`gemini-2.5-flash-lite`, dự phòng `gemini-2.5-flash`).
 * Tự động chuyển File mới chọn, chuỗi Base64 và URL Supabase Storage sang `inlineData`.
 * Hoạt động ổn định 100% trên cả Google AI Studio (backend proxy) lẫn Vercel (serverless hoặc VITE_GEMINI_API_KEY).
 */
export async function parseCccdWithGeminiVision(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<CccdVisionParseResult> {
  try {
    const [frontImage, backImage] = await Promise.all([
      imageSourceToBase64(params.frontFile || params.frontUrl, 'image/jpeg'),
      imageSourceToBase64(params.backFile || params.backUrl, 'image/jpeg'),
    ]);

    if (!frontImage && !backImage) {
      return {
        ok: false,
        error:
          'Không thể đọc tệp ảnh CCCD (vui lòng tải lại ảnh mặt trước hoặc mặt sau, định dạng JPG/PNG/WEBP).',
      };
    }

    // Bước 1: Ưu tiên gọi backend API (/api/extract-cccd trên AI Studio hoặc Vercel Serverless)
    const backend = await tryBackendExtractEndpoint('/api/extract-cccd', {
      frontImage: frontImage ?? undefined,
      backImage: backImage ?? undefined,
    });

    let rawData: Record<string, unknown> | undefined;

    if (backend.handled) {
      if (!backend.ok || !backend.data) {
        return {
          ok: false,
          error:
            backend.error ||
            'Không thể nhận diện thông tin từ ảnh CCCD. Vui lòng nhập tay hoặc tải ảnh rõ nét hơn.',
        };
      }
      rawData = backend.data;
    } else {
      // Bước 2: Fallback trực tiếp sang Gemini Vision với VITE_GEMINI_API_KEY (khi chạy static Vercel)
      const apiKey = resolveGeminiApiKey();
      if (!apiKey) {
        return {
          ok: false,
          error: MISSING_GEMINI_KEY_MESSAGE,
        };
      }

      const parts: GeminiRestPart[] = [];
      if (frontImage) {
        parts.push({
          text: 'Ảnh CCCD / Thẻ Căn cước MẶT TRƯỚC (Front side):',
        });
        parts.push({ inlineData: frontImage });
      }
      if (backImage) {
        parts.push({
          text: 'Ảnh CCCD / Thẻ Căn cước MẶT SAU (Back side):',
        });
        parts.push({ inlineData: backImage });
      }
      parts.push({ text: CCCD_VISION_PROMPT });

      const direct = await callGeminiVisionDirectRest({
        apiKey,
        parts,
        responseSchema: CCCD_REST_RESPONSE_SCHEMA,
      });

      if (!direct.ok || !direct.data) {
        return {
          ok: false,
          error:
            direct.error ||
            'Không thể nhận diện thông tin từ ảnh CCCD. Vui lòng nhập tay hoặc tải ảnh rõ nét hơn.',
        };
      }
      rawData = direct.data;
    }

    const sanitized = sanitizeExtractedCccdData(
      rawData as Partial<Record<keyof ExtractedCccdData, unknown>>
    );
    const filledCount = countExtractedCccdFields(sanitized);

    if (filledCount === 0) {
      return {
        ok: false,
        error:
          'Ảnh CCCD quá mờ hoặc bị lóa nên chưa đọc được thông tin nào. Vui lòng chụp lại rõ nét hơn hoặc nhập tay.',
      };
    }

    return {
      ok: true,
      data: sanitized,
      filledCount,
      extractedCount: filledCount,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi kết nối khi đọc ảnh CCCD: ${err.message}`
          : 'Không thể kết nối dịch vụ đọc ảnh CCCD.',
    };
  }
}

const IGNORED_EXCEL_SHEET_REGEX =
  /basic\s*interior|bi[eêể]n\s*b[aạ]c|wall\s*type|tham\s*kh[aả]o|nh[aá]p|\bdraft\b|backup|\bold\b|copy\s*of|\btemp\b|h[uư][oớ]ng\s*d[aẫ]n/i;

const PRIORITY_EXCEL_SHEET_REGEX =
  /nikkoh|t[oổ]ng\s*h[oợ]p|summary|b[aá]o\s*gi[aá]|quotation|boq|quy[eế]t\s*to[aá]n|settlement|ti[eế]n\s*[đd][oộ]|schedule|kh[oố]i\s*l[uư][oợ]ng|d[uự]\s*to[aá]n|h[oợ]p\s*[đd][oồ]ng/i;

export function arrayBufferToBase64Fast(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeXmlEntitiesSimple(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTextFromWordParagraphXml(pXml: string): string {
  const prepared = pXml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<w:cr\b[^>]*\/>/g, '\n');
  const stripped = prepared.replace(/<[^>]+>/g, '');
  return decodeXmlEntitiesSimple(stripped)
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Chuyển XML trong file .docx (word/document.xml, header, footer) sang văn bản sạch
 * bảo toàn cấu trúc bảng biểu (<w:tbl> -> dòng/cột ngăn bởi " | ") và đoạn văn (<w:p>).
 */
function wordXmlToStructuredText(xml: string): string {
  const cleanedXml = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
  const withTablesReplaced = cleanedXml.replace(
    /<w:tbl\b[\s\S]*?<\/w:tbl>/g,
    (tableXml) => {
      const rowMatches = tableXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? [];
      const rowLines: string[] = [];
      for (const rowXml of rowMatches) {
        const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) ?? [];
        const cellTexts = cellMatches.map((cellXml) => {
          const pMatches = cellXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
          const joined = pMatches
            .map((p) => extractTextFromWordParagraphXml(p))
            .filter(Boolean)
            .join(' ');
          return joined.replace(/\s+/g, ' ').trim();
        });
        while (cellTexts.length > 0 && !cellTexts[cellTexts.length - 1]) {
          cellTexts.pop();
        }
        if (cellTexts.some(Boolean)) {
          rowLines.push(cellTexts.join(' | '));
        }
      }
      return rowLines.length > 0 ? `\n${rowLines.join('\n')}\n` : '\n';
    }
  );

  const outputLines: string[] = [];
  const tokenRegex = /<w:p\b[\s\S]*?<\/w:p>|[^\n<]+/g;
  const tokens = withTablesReplaced.match(tokenRegex) ?? [];
  for (const token of tokens) {
    if (token.startsWith('<w:p')) {
      const pText = extractTextFromWordParagraphXml(token);
      if (pText) outputLines.push(pText);
    } else {
      const plain = decodeXmlEntitiesSimple(token).trim();
      if (plain) outputLines.push(plain);
    }
  }

  return outputLines
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Giải nén .docx bằng JSZip để đọc word/header*.xml, word/document.xml, word/footer*.xml
 * giữ nguyên thứ tự đoạn văn & bảng biểu (<w:tbl>).
 */
export async function extractDocxTextWithJsZip(arrayBuffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const targetNames: string[] = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    if (
      relativePath === 'word/document.xml' ||
      /^word\/header\d*\.xml$/i.test(relativePath) ||
      /^word\/footer\d*\.xml$/i.test(relativePath)
    ) {
      targetNames.push(relativePath);
    }
  });

  if (targetNames.length === 0) {
    throw new Error('Không tìm thấy word/document.xml trong tệp .docx.');
  }

  targetNames.sort((a, b) => {
    const rank = (n: string) =>
      n.includes('header') ? 0 : n === 'word/document.xml' ? 1 : 2;
    return rank(a) - rank(b) || a.localeCompare(b);
  });

  const parts: string[] = [];
  for (const name of targetNames) {
    const fileEntry = zip.file(name);
    if (!fileEntry) continue;
    const xml = await fileEntry.async('string');
    const text = wordXmlToStructuredText(xml);
    if (text) parts.push(text);
  }

  return parts.join('\n\n').trim().slice(0, 140000);
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'mmathPr',
  'pgdsctbl',
  'fldinst',
  'generator',
  'xmlnstbl',
]);

/**
 * Giải mã tệp .rtf (bao gồm ký tự tiếng Việt Unicode \uXXXX? và mã hex \'xx)
 * loại bỏ hoàn toàn thẻ điều khiển RTF để lấy văn bản sạch.
 */
export function extractRtfRawText(rtf: string): string {
  const len = rtf.length;
  const out: string[] = [];
  const stack: Array<{ uc: number; skip: boolean }> = [{ uc: 1, skip: false }];
  let i = 0;

  const current = () => stack[stack.length - 1];

  while (i < len) {
    const ch = rtf[i];

    if (ch === '{') {
      const cur = current();
      stack.push({ uc: cur.uc, skip: cur.skip });
      i++;
      continue;
    }

    if (ch === '}') {
      if (stack.length > 1) stack.pop();
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (ch !== '\\') {
      if (!current().skip) out.push(ch);
      i++;
      continue;
    }

    // Backslash escape / control word
    i++;
    if (i >= len) break;
    const next = rtf[i];

    if (next === '*' && stack.length > 1) {
      current().skip = true;
      i++;
      continue;
    }

    if (next === '\\' || next === '{' || next === '}') {
      if (!current().skip) out.push(next);
      i++;
      continue;
    }

    if (next === '~') {
      if (!current().skip) out.push(' ');
      i++;
      continue;
    }

    if (next === '-' || next === '_') {
      if (!current().skip) out.push(next === '_' ? '-' : '');
      i++;
      continue;
    }

    if (next === "'") {
      const hex = rtf.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        const byte = parseInt(hex, 16);
        if (!current().skip) out.push(String.fromCharCode(byte));
        i += 3;
        continue;
      }
      i++;
      continue;
    }

    if (next === '\r' || next === '\n') {
      if (!current().skip) out.push('\n');
      i++;
      continue;
    }

    // Control word: letters + optional signed integer
    const wordStart = i;
    while (i < len && /[a-zA-Z]/.test(rtf[i])) i++;
    const word = rtf.slice(wordStart, i);

    let paramStr = '';
    if (i < len && (rtf[i] === '-' || /\d/.test(rtf[i]))) {
      const pStart = i;
      if (rtf[i] === '-') i++;
      while (i < len && /\d/.test(rtf[i])) i++;
      paramStr = rtf.slice(pStart, i);
    }

    // Trailing space delimiter after control word is consumed
    if (i < len && rtf[i] === ' ') i++;

    if (!word) continue;

    if (RTF_SKIP_DESTINATIONS.has(word)) {
      current().skip = true;
      continue;
    }

    if (word === 'uc' && paramStr) {
      const n = parseInt(paramStr, 10);
      if (Number.isFinite(n) && n >= 0) current().uc = n;
      continue;
    }

    if (word === 'u' && paramStr) {
      let code = parseInt(paramStr, 10);
      if (Number.isFinite(code)) {
        if (code < 0) code += 65536;
        if (!current().skip) out.push(String.fromCharCode(code));
      }
      // Bỏ qua `uc` ký tự thay thế (thường là '?' hoặc \'xx) ngay sau \uN
      let toSkip = current().uc;
      while (toSkip > 0 && i < len) {
        if (rtf[i] === '\\' && rtf[i + 1] === "'" && /^[0-9a-fA-F]{2}$/.test(rtf.slice(i + 2, i + 4))) {
          i += 4;
        } else if (rtf[i] === '{' || rtf[i] === '}') {
          break;
        } else {
          i++;
        }
        toSkip--;
      }
      continue;
    }

    if (!current().skip) {
      if (word === 'par' || word === 'line' || word === 'row') {
        out.push('\n');
      } else if (word === 'tab' || word === 'cell') {
        out.push(' | ');
      } else if (word === 'endash') {
        out.push('–');
      } else if (word === 'emdash') {
        out.push('—');
      } else if (word === 'bullet') {
        out.push('• ');
      }
    }
  }

  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 140000);
}

const OLE_NOISE_REGEX =
  /^(Root Entry|WordDocument|1Table|0Table|Data|CompObj|SummaryInformation|DocumentSummaryInformation|MsoDataStore|ObjectPool|Microsoft Office Word|MSWordDoc|Word\.Document\.\d+|Normal\.dotm?|Times New Roman|Calibri|Cambria|Arial|Tahoma|Verdana|Symbol|Wingdings|HYPERLINK|PAGEREF|TOC|MERGEFORMAT|bjbj)$/i;

function isReadableDocUnicodeChar(code: number): boolean {
  return (
    code === 9 ||
    code === 10 ||
    code === 13 ||
    (code >= 0x0020 && code <= 0x007e) ||
    (code >= 0x00a0 && code <= 0x024f) ||
    (code >= 0x1e00 && code <= 0x1eff) ||
    code === 0x2013 ||
    code === 0x2014 ||
    code === 0x2018 ||
    code === 0x2019 ||
    code === 0x201c ||
    code === 0x201d ||
    code === 0x2022 ||
    code === 0x20ab
  );
}

/**
 * Trích xuất văn bản sạch (UTF-16LE tiếng Việt + fallback Windows-1258/ASCII)
 * từ tệp Word 97–2003 (.doc) nhị phân ngay trên trình duyệt.
 */
export function extractLegacyDocRawText(arrayBuffer: ArrayBuffer): string {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Kiểm tra nhanh nếu thực tế là file RTF hoặc HTML lưu đuôi .doc
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, Math.min(256, bytes.length))
  );
  if (headText.trimStart().startsWith('{\\rtf')) {
    return extractRtfRawText(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
  }
  if (/^\s*<(?:!doctype|html|xml|\?xml)/i.test(headText)) {
    const htmlStr = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return decodeXmlEntitiesSimple(
      htmlStr
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<\/(?:p|div|tr|li|h[1-6]|br)>/gi, '\n')
        .replace(/<\/t[dh]>/gi, ' | ')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 140000);
  }

  // Quét chuỗi UTF-16LE (chứa toàn bộ tiếng Việt có dấu của Word 97-2003)
  const utf16Runs: string[] = [];
  let bufChars: string[] = [];
  const flushUtf16 = () => {
    if (bufChars.length >= 6) {
      const s = bufChars
        .join('')
        .replace(/\r/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .trim();
      if (s.length >= 4 && !OLE_NOISE_REGEX.test(s) && /[a-zA-ZÀ-ỹ0-9]{2,}/.test(s)) {
        utf16Runs.push(s);
      }
    }
    bufChars = [];
  };

  for (let offset = 0; offset + 1 < bytes.length; offset += 2) {
    const code = view.getUint16(offset, true);
    if (isReadableDocUnicodeChar(code)) {
      bufChars.push(code === 13 ? '\n' : code === 9 ? ' | ' : String.fromCharCode(code));
    } else if (code === 7) {
      // Cell/row marker trong Word .doc binary
      bufChars.push(' | ');
    } else {
      flushUtf16();
    }
  }
  flushUtf16();

  const utf16Text = utf16Runs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (utf16Text.length >= 120) {
    return utf16Text.slice(0, 140000);
  }

  // Fallback quét chuỗi 1-byte Windows-1258 / ASCII
  const asciiRuns: string[] = [];
  let run: number[] = [];
  const decoder1258 = (() => {
    try {
      return new TextDecoder('windows-1258');
    } catch {
      return new TextDecoder('utf-8', { fatal: false });
    }
  })();

  const flushAscii = () => {
    if (run.length >= 8) {
      const s = decoder1258
        .decode(new Uint8Array(run))
        .replace(/\r/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .trim();
      if (s.length >= 5 && !OLE_NOISE_REGEX.test(s) && /[a-zA-Z0-9]{3,}/.test(s)) {
        asciiRuns.push(s);
      }
    }
    run = [];
  };

  for (let idx = 0; idx < bytes.length; idx++) {
    const b = bytes[idx];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126) || b >= 160) {
      run.push(b);
    } else {
      flushAscii();
    }
  }
  flushAscii();

  const combined = [utf16Text, asciiRuns.join('\n')]
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return combined.slice(0, 140000);
}

function isSpreadsheetFileName(nameOrUrl: string): boolean {
  const clean = (nameOrUrl || '').split('?')[0].split('#')[0].toLowerCase();
  return clean.endsWith('.xlsx') || clean.endsWith('.xls') || clean.endsWith('.csv');
}

/**
 * Đọc Excel (.xlsx, .xls, .csv) siêu gọn:
 * - Tự động lọc bỏ sheet ẩn (Hidden / VeryHidden).
 * - Lọc bỏ các sheet nháp/tham khảo của đơn vị khác (Basic Interior, Biển Bạc, Wall type...).
 * - Ưu tiên tối đa 3 sheet hợp lệ đầu tiên và xóa sạch mọi dòng trống/cột trống thừa (,,,).
 */
export function arrayBufferToSpreadsheetText(buf: ArrayBuffer): string {
  const workbook = XLSX.read(buf, { type: 'array' });
  const sheetMeta = workbook.Workbook?.Sheets ?? [];

  const allCandidates = workbook.SheetNames.map((name, idx) => {
    const hiddenFlag = Number(sheetMeta[idx]?.Hidden ?? 0);
    return {
      name,
      idx,
      isHidden: hiddenFlag === 1 || hiddenFlag === 2,
      isIgnoredRef: IGNORED_EXCEL_SHEET_REGEX.test(name),
      isPriority: PRIORITY_EXCEL_SHEET_REGEX.test(name),
    };
  });

  // Lọc bỏ sheet ẩn & sheet tham khảo/nháp; fallback an toàn nếu tất cả đều bị lọc
  let validSheets = allCandidates.filter((s) => !s.isHidden && !s.isIgnoredRef);
  if (validSheets.length === 0) {
    validSheets = allCandidates.filter((s) => !s.isHidden);
  }
  if (validSheets.length === 0) {
    validSheets = allCandidates;
  }

  // Nếu có > 3 sheet hợp lệ, ưu tiên các sheet chứa dữ liệu Nikkoh / Báo giá / Quyết toán / BOQ / Tiến độ
  if (validSheets.length > 3) {
    const prioritized = validSheets.filter((s) => s.isPriority);
    const others = validSheets.filter((s) => !s.isPriority);
    validSheets = [...prioritized, ...others];
  }

  const sections: string[] = [];
  for (const candidate of validSheets) {
    if (sections.length >= 3) break;
    const sheet = workbook.Sheets[candidate.name];
    if (!sheet) continue;

    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });

    const cleanedLines: string[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const cells = row.map((cell) =>
        String(cell ?? '')
          .replace(/[\r\n]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      );
      while (cells.length > 0 && !cells[cells.length - 1]) {
        cells.pop();
      }
      if (cells.length === 0 || !cells.some((c) => c.length > 0)) continue;
      const line = cells.join(' | ').replace(/^(?:\s*\|\s*)+/, '').trim();
      if (!line || /^[,;\-|\s]+$/.test(line)) continue;
      cleanedLines.push(line);
    }

    if (cleanedLines.length > 0) {
      sections.push(`--- Sheet: ${candidate.name} ---\n${cleanedLines.join('\n')}`);
    }
  }

  return sections.join('\n\n').slice(0, 120000);
}

/**
 * Bộ tiền xử lý văn bản đa định dạng siêu tốc ngay trên trình duyệt:
 * - PDF (.pdf): gửi thẳng file nhị phân qua Google Gemini File API (upload/v1beta/files -> fileData) — 0 lỗi Worker trên Vercel.
 * - Excel (.xlsx, .xls, .csv): lọc sheet ẩn & sheet tham khảo, lấy tối đa 3 sheet hợp lệ, bỏ dòng trống thừa.
 * - Word (.docx bằng JSZip, .rtf giải mã Unicode tiếng Việt, .doc trích xuất UTF-16LE/Windows-1258).
 * - Ảnh (.png, .jpg, .jpeg, .webp): gửi trực tiếp Gemini Vision (Base64 hoặc File API nếu ảnh lớn > 4MB).
 */
export async function extractDocumentTextFast(file: File): Promise<FastDocumentExtractResult> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  // 1. Ảnh (.png, .jpg, .jpeg, .webp, ...)
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(lower)
  ) {
    if (file.size > 4 * 1024 * 1024) {
      return {
        rawFile: file,
        useGeminiFileApi: true,
        extractedBy: 'image',
      };
    }
    const payload = await imageSourceToBase64(file);
    return {
      filePayload: payload ?? undefined,
      rawFile: file,
      extractedBy: 'image',
    };
  }

  // 2. Excel (.xlsx, .xls, .csv)
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    const buf = await file.arrayBuffer();
    const text = arrayBufferToSpreadsheetText(buf);
    return {
      documentText: text,
      extractedBy: 'excel',
    };
  }

  // 3. Word .docx (dùng JSZip đọc word/document.xml + header/footer + bảng biểu <w:tbl>)
  if (
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const buf = await file.arrayBuffer();
    try {
      const text = await extractDocxTextWithJsZip(buf);
      if (text.trim().length > 0) {
        return { documentText: text, extractedBy: 'docx' };
      }
    } catch {
      // Fallback sang đọc văn bản thuần nếu file không đúng chuẩn ZIP DOCX
    }
    const fallback = (await file.text()).trim();
    return { documentText: fallback, extractedBy: 'docx' };
  }

  // 4. Word .rtf (giải mã Unicode tiếng Việt \uXXXX?)
  if (lower.endsWith('.rtf') || mime === 'application/rtf' || mime === 'text/rtf') {
    const raw = await file.text();
    const clean = extractRtfRawText(raw);
    return {
      documentText: clean || raw.trim(),
      extractedBy: 'rtf',
    };
  }

  // 5. Word 97-2003 cũ (.doc)
  if (lower.endsWith('.doc') || mime === 'application/msword') {
    const buf = await file.arrayBuffer();
    const extracted = extractLegacyDocRawText(buf);
    if (extracted.trim().length > 80) {
      return {
        documentText: extracted,
        extractedBy: 'doc',
      };
    }
    // Fallback nếu file .doc không bóc được đủ chữ
    return {
      documentText: extracted || (await file.text()).replace(/[^\x20-\x7E\u00A0-\u1EFF\n\r\t]/g, ' ').trim(),
      extractedBy: 'doc',
    };
  }

  // 6. PDF (.pdf): gửi trực tiếp file nhị phân qua Google Gemini File API (upload/v1beta/files)
  if (lower.endsWith('.pdf') || mime === 'application/pdf') {
    return {
      rawFile: file,
      useGeminiFileApi: true,
      isScannedPdf: true,
      extractedBy: 'pdf-file-api',
    };
  }

  // 7. Plain text / fallback
  const text = await file.text();
  return {
    documentText: text.trim().slice(0, 140000),
    extractedBy: 'plain-text',
  };
}

/**
 * Đọc Báo giá tự động (PDF qua Google Gemini File API / Ảnh chụp / Excel .xls/.xlsx / Word .docx/.rtf/.doc / URL Supabase Storage / Base64)
 * bằng Gemini (`gemini-2.5-flash-lite`, dự phòng `gemini-2.5-flash`).
 * Hoạt động ổn định 100% trên cả Google AI Studio lẫn Vercel — không phụ thuộc pdfjs-dist.
 */
export async function parseQuotationWithGeminiVision(
  source: File | string,
  optionalFileName?: string
): Promise<QuotationVisionParseResult> {
  try {
    const fileName =
      typeof source === 'string'
        ? optionalFileName || source.split('/').pop()?.split('?')[0] || 'bao-gia'
        : source.name || optionalFileName || 'bao-gia';

    let filePayload: InlineDocumentPayload | null = null;
    let rawFileForGemini: File | Blob | null = null;
    let spreadsheetText = '';
    let isPdfInput = false;

    if (typeof File !== 'undefined' && source instanceof File) {
      const fast = await extractDocumentTextFast(source);
      spreadsheetText = fast.documentText || '';
      filePayload = fast.filePayload ?? null;
      if (fast.useGeminiFileApi && fast.rawFile) {
        rawFileForGemini = fast.rawFile;
      }
      isPdfInput = Boolean(fast.isScannedPdf || fast.extractedBy === 'pdf-file-api');
      if (!spreadsheetText.trim() && !filePayload && !rawFileForGemini) {
        return {
          ok: false,
          error: 'Tệp báo giá trống hoặc không đọc được dữ liệu. Vui lòng kiểm tra lại tệp.',
        };
      }
    } else if (
      typeof source === 'string' &&
      /^(https?:\/\/|blob:|\/)/i.test(source.trim()) &&
      (isSpreadsheetFileName(source) || isSpreadsheetFileName(fileName))
    ) {
      const res = await fetch(source.trim());
      if (!res.ok) {
        return {
          ok: false,
          error: 'Không thể tải tệp Excel báo giá từ kho lưu trữ để đọc AI.',
        };
      }
      const buf = await res.arrayBuffer();
      spreadsheetText = arrayBufferToSpreadsheetText(buf);
      if (!spreadsheetText.trim()) {
        return {
          ok: false,
          error: 'File Excel/CSV báo giá trống hoặc không đọc được dữ liệu.',
        };
      }
    } else if (
      typeof source === 'string' &&
      /^(https?:\/\/|blob:|\/)/i.test(source.trim()) &&
      (fileName.toLowerCase().endsWith('.pdf') || source.toLowerCase().split('?')[0].endsWith('.pdf'))
    ) {
      const res = await fetch(source.trim());
      if (!res.ok) {
        return {
          ok: false,
          error: 'Không thể tải tệp PDF báo giá từ kho lưu trữ để đọc AI.',
        };
      }
      const blob = await res.blob();
      rawFileForGemini = new Blob([blob], { type: 'application/pdf' });
      isPdfInput = true;
    } else {
      const fallbackMime = fileName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'image/jpeg';
      filePayload = await imageSourceToBase64(source, fallbackMime);
      isPdfInput = fallbackMime === 'application/pdf';
      if (!filePayload) {
        return {
          ok: false,
          error:
            'Không thể đọc tệp báo giá. Vui lòng chọn lại file PDF, ảnh chụp (JPG/PNG/WEBP), Word hoặc Excel/CSV.',
        };
      }
    }

    let rawData: Record<string, unknown> | undefined;

    // Với PDF / file lớn dùng trực tiếp Google Gemini File API (upload/v1beta/files -> fileData -> DELETE)
    if (rawFileForGemini) {
      const apiKey = resolveGeminiApiKey();
      if (!apiKey) {
        return {
          ok: false,
          error: MISSING_GEMINI_KEY_MESSAGE,
        };
      }

      let uploadedFileName = '';
      try {
        const uploaded = await uploadFileToGemini(rawFileForGemini, apiKey);
        const parts: GeminiRestPart[] = [];

        if (uploaded.ok && uploaded.file) {
          uploadedFileName = uploaded.file.name;
          parts.push({ text: `Tệp báo giá đính kèm (${fileName}):` });
          parts.push({
            fileData: {
              mimeType: uploaded.file.mimeType,
              fileUri: uploaded.file.uri,
            },
          });
        } else {
          // Fallback inlineData nếu File API gặp lỗi mạng tạm thời và file <= 12MB
          if (rawFileForGemini.size <= 12 * 1024 * 1024) {
            const buf = await rawFileForGemini.arrayBuffer();
            parts.push({ text: `Tệp báo giá đính kèm (${fileName}):` });
            parts.push({
              inlineData: {
                mimeType: rawFileForGemini.type || 'application/pdf',
                data: arrayBufferToBase64Fast(buf),
              },
            });
          } else {
            return {
              ok: false,
              error: uploaded.error || 'Không thể tải tệp PDF lên Google Gemini File API.',
            };
          }
        }

        parts.push({ text: QUOTATION_VISION_PROMPT });

        const direct = await callGeminiVisionDirectRest({
          apiKey,
          parts,
          responseSchema: QUOTATION_REST_RESPONSE_SCHEMA,
          timeoutMs: isPdfInput ? SCANNED_PDF_TIMEOUT_MS : DIRECT_VISION_TIMEOUT_MS,
        });

        if (!direct.ok || !direct.data) {
          return {
            ok: false,
            error:
              direct.error ||
              'AI chưa thể đọc file báo giá này. Bạn vẫn có thể giữ file đính kèm và nhập tay các trường bên dưới.',
          };
        }
        rawData = direct.data;
      } finally {
        if (uploadedFileName) {
          void deleteGeminiUploadedFile(uploadedFileName, apiKey);
        }
      }
    } else {
      const requestBody: Record<string, unknown> = spreadsheetText
        ? { fileName, spreadsheetText }
        : { fileName, filePayload };

      // Bước 1: Ưu tiên gọi backend API (/api/extract-quotation trên AI Studio hoặc Vercel Serverless)
      const backend = await tryBackendExtractEndpoint(
        '/api/extract-quotation',
        requestBody
      );

      if (backend.handled) {
        if (!backend.ok || !backend.data) {
          return {
            ok: false,
            error:
              backend.error ||
              'AI chưa thể đọc file báo giá này. Bạn vẫn có thể giữ file đính kèm và nhập tay các trường bên dưới.',
          };
        }
        rawData = backend.data;
      } else {
        // Bước 2: Fallback trực tiếp sang Gemini Vision với VITE_GEMINI_API_KEY
        const apiKey = resolveGeminiApiKey();
        if (!apiKey) {
          return {
            ok: false,
            error: MISSING_GEMINI_KEY_MESSAGE,
          };
        }

        const parts: GeminiRestPart[] = [];
        if (filePayload) {
          parts.push({ text: `Tệp báo giá đính kèm (${fileName}):` });
          parts.push({ inlineData: filePayload });
        }
        if (spreadsheetText) {
          parts.push({
            text: `Nội dung tài liệu báo giá (${fileName}):\n${spreadsheetText}`,
          });
        }
        parts.push({ text: QUOTATION_VISION_PROMPT });

        const direct = await callGeminiVisionDirectRest({
          apiKey,
          parts,
          responseSchema: QUOTATION_REST_RESPONSE_SCHEMA,
          timeoutMs: isPdfInput ? SCANNED_PDF_TIMEOUT_MS : DIRECT_VISION_TIMEOUT_MS,
        });

        if (!direct.ok || !direct.data) {
          return {
            ok: false,
            error:
              direct.error ||
              'AI chưa thể đọc file báo giá này. Bạn vẫn có thể giữ file đính kèm và nhập tay các trường bên dưới.',
          };
        }
        rawData = direct.data;
      }
    }

    const sanitized = sanitizeExtractedQuotationData(rawData);
    const extractedCount = countExtractedQuotationFields(sanitized);

    if (extractedCount === 0) {
      return {
        ok: false,
        error:
          'File báo giá quá mờ hoặc không nhận diện được trường nào. Vui lòng nhập bổ sung bên dưới.',
      };
    }

    return {
      ok: true,
      data: sanitized,
      extractedCount,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi kết nối AI đọc báo giá: ${err.message}`
          : 'Không thể kết nối dịch vụ AI đọc báo giá.',
    };
  }
}
