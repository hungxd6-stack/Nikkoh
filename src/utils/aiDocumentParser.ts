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
import { decodeRtfHexByte, normalizeVietnameseNFC } from './vietnameseNfc.ts';

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com';
const ACTIVE_MODELS_CACHE_TTL_MS = 30 * 60 * 1000; // Cache danh sách model sống trong 30 phút

const DEAD_OR_RETIRED_MODEL_RE =
  /^(?:gemini-1\.5-|gemini-2\.0-|gemini-2\.5-|gemini-3\.5-flash-lite$|gemini-4-argon$|gemini-pro$)/i;

export const GEMINI_FALLBACK_SEED_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
] as const;

export const GEMINI_VISION_MODEL = GEMINI_FALLBACK_SEED_MODELS[0];
export const GEMINI_VISION_MODELS = GEMINI_FALLBACK_SEED_MODELS;

let cachedActiveModels: { keyTag: string; models: string[]; fetchedAt: number } | null = null;

function scoreActiveGeminiModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  let score = 0;

  // Ưu tiên hàng đầu các model dòng flash-lite và flash để tiết kiệm chi phí & tốc độ tối đa
  if (lower.includes('flash-lite')) score += 30_000;
  else if (lower.includes('flash')) score += 20_000;
  else if (lower.includes('hydrogen')) score += 10_000;
  // Chỉ fallback sang gemini-4-carbon hoặc pro khi toàn bộ các model flash không khả dụng
  else if (lower.includes('gemini-4-carbon') || lower.includes('carbon')) score += 200;
  else if (lower.includes('pro')) score += 100;
  else score += 5_000;

  const verMatch = lower.match(/^gemini-(\d+)(?:\.(\d+))?/);
  const major = verMatch ? Number(verMatch[1]) : 0;
  const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;

  score += major > 0 ? major * 100 + minor * 10 : 340;
  if (lower.includes('latest')) score += 25;
  if (lower.includes('preview') || lower.includes('exp')) score -= 15;
  return score;
}

/**
 * Tách lấy tên model Gemini mới được Google gợi ý từ thông báo lỗi HTTP 404
 * (ví dụ: "Please update your code to use models/gemini-4-carbon").
 */
export function extractSuggestedModelFromError(
  errorMsg: string,
  failedModel?: string
): string | null {
  if (!errorMsg) return null;
  const failedLower = (failedModel || '').toLowerCase();

  const preferredMatch = errorMsg.match(
    /(?:use|try|switch to|migrate to|replace with)\s+models\/([a-zA-Z0-9._-]+)/i
  );
  if (preferredMatch?.[1]) {
    const candidate = preferredMatch[1].replace(/[.,;:!?)'"]+$/, '').trim();
    if (candidate && candidate.toLowerCase() !== failedLower) {
      return candidate;
    }
  }

  const allMatches = Array.from(errorMsg.matchAll(/models\/([a-zA-Z0-9._-]+)/gi));
  for (let i = allMatches.length - 1; i >= 0; i--) {
    const candidate = (allMatches[i][1] || '').replace(/[.,;:!?)'"]+$/, '').trim();
    if (
      candidate &&
      /^gemini-/i.test(candidate) &&
      candidate.toLowerCase() !== failedLower
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * Đẩy model flash vừa hoạt động lên đầu cache 30 phút (không đẩy pro/carbon lên trên flash)
 * để các lần gọi kế tiếp chạy ngay lập tức với chi phí tiết kiệm nhất.
 */
export function promoteActiveGeminiModel(modelName: string, apiKey?: string): void {
  const clean = (modelName || '').replace(/^models\//i, '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  const isFlashFamily = lower.includes('flash');
  const keyTag = (apiKey || '').trim().slice(-8) || cachedActiveModels?.keyTag || 'default';
  const existing = cachedActiveModels?.models ?? [...GEMINI_FALLBACK_SEED_MODELS];
  const merged = isFlashFamily
    ? [clean, ...existing.filter((m) => m !== clean)]
    : [...existing.filter((m) => m !== clean), clean].sort(
        (a, b) => scoreActiveGeminiModel(b) - scoreActiveGeminiModel(a)
      );
  cachedActiveModels = {
    keyTag,
    models: merged,
    fetchedAt: Date.now(),
  };
}

/**
 * Hàm tập trung duy nhất lấy danh sách các model Gemini đang hoạt động trực tiếp từ Google API
 * (`GET https://generativelanguage.googleapis.com/v1beta/models?key=...`),
 * lọc `generateContent`, loại bỏ embedding/imagen/veo/aqa, ưu tiên gemini-4-carbon / flash / gemini,
 * và lưu cache trong 30 phút để gọi siêu nhanh.
 */
export async function getActiveGeminiModels(
  apiKey: string,
  options?: { forceRefresh?: boolean; excludeModels?: Set<string> }
): Promise<string[]> {
  const cleanKey = (apiKey || '').trim();
  const keyTag = cleanKey.slice(-8) || 'default';
  const now = Date.now();

  let liveModels: string[] | null =
    !options?.forceRefresh &&
    cachedActiveModels &&
    cachedActiveModels.keyTag === keyTag &&
    now - cachedActiveModels.fetchedAt < ACTIVE_MODELS_CACHE_TTL_MS
      ? cachedActiveModels.models
      : null;

  if (!liveModels && cleanKey) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), 10_000);
    try {
      const url = `${GEMINI_API_BASE_URL}/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`;
      const res = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          models?: Array<{
            name?: string;
            supportedGenerationMethods?: string[];
          }>;
        } | null;

        const excludedKeywordRe =
          /embedding|imagen|veo|aqa|tts|transcribe|audio|live|lyria|robotics|computer-use|vision|bison|gecko|learnlm|gemma|nano|deep-research|exp-0/i;

        const validItems = (payload?.models ?? [])
          .filter((m) => {
            const methods = Array.isArray(m.supportedGenerationMethods)
              ? m.supportedGenerationMethods
              : [];
            if (!methods.includes('generateContent')) return false;
            const rawName = (m.name || '').replace(/^models\//i, '').trim();
            if (!/^gemini/i.test(rawName)) return false;
            if (excludedKeywordRe.test(rawName)) return false;
            if (DEAD_OR_RETIRED_MODEL_RE.test(rawName)) return false;
            return true;
          })
          .map((m) => (m.name || '').replace(/^models\//i, '').trim());

        // Chỉ giữ các model sống thế hệ Gemini 3+ (flash-lite & flash luôn đứng đầu, carbon/pro đứng cuối)
        const modernItems = validItems.filter((name) => {
          const lowerName = name.toLowerCase();
          const vm = lowerName.match(/^gemini-(\d+)/);
          return !vm || Number(vm[1]) >= 3;
        });

        const chosen = (modernItems.length > 0 ? modernItems : validItems).sort(
          (a, b) => scoreActiveGeminiModel(b) - scoreActiveGeminiModel(a)
        );

        const unique = Array.from(new Set(chosen));
        if (unique.length > 0) {
          liveModels = unique;
          cachedActiveModels = { keyTag, models: unique, fetchedAt: now };
        }
      }
    } catch {
      // Nếu mất mạng khi gọi /v1beta/models -> dùng danh sách dự phòng bên dưới
    } finally {
      clearTimeout(timerId);
    }
  }

  const finalList =
    liveModels && liveModels.length > 0 ? liveModels : [...GEMINI_FALLBACK_SEED_MODELS];
  return finalList.filter((m) => !options?.excludeModels?.has(m));
}

export const MAX_AI_DOCUMENT_BYTES = 50 * 1024 * 1024; // Hỗ trợ hồ sơ tới 50MB (~300+ trang PDF)
export const INLINE_DATA_MAX_BYTES = 12 * 1024 * 1024; // File PDF / Ảnh < 12MB gửi thẳng inlineData Base64 (nhanh 4-7s, bỏ File API)
export const GEMINI_PER_ATTEMPT_TIMEOUT_MS = 45_000; // Timeout nhanh 45 giây / lần gọi model
const FILE_ACTIVE_POLL_MAX_WAIT_MS = 15_000; // Giới hạn tối đa 15 giây chờ ACTIVE cho file >= 12MB
const DIRECT_VISION_TIMEOUT_MS = GEMINI_PER_ATTEMPT_TIMEOUT_MS;
export const SCANNED_PDF_TIMEOUT_MS = GEMINI_PER_ATTEMPT_TIMEOUT_MS;

export type SmartAiStage = 'extracting' | 'uploading' | 'analyzing' | 'done';

export interface SmartAiProgress {
  stage: SmartAiStage;
  message: string;
  percent?: number;
}

export const SCAN_HANDWRITING_AND_STAMP_NOTE = [
  'LƯU Ý ĐỌC FILE SCAN / PDF NHIỀU TRANG / ẢNH CHỤP (QUAN TRỌNG):',
  '- Đọc tuần tự 100% toàn bộ các trang từ trang đầu đến trang cuối, không được bỏ sót trang hoặc phụ lục.',
  '- Chú ý nhận diện chính xác con dấu đỏ (xác nhận đã ký đóng dấu hợp lệ), chữ ký nháy ở góc trang, và chữ viết tay sửa đè ngày tháng hoặc số liệu (nếu có).',
].join('\n');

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
    | 'pdf-inline'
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

const MAX_AI_IMAGE_WIDTH_PX = 1200;
const AI_IMAGE_JPEG_QUALITY = 0.8;

/**
 * Tự động nén nhẹ ảnh chụp / ảnh scan về chiều ngang tối đa 1200px (JPEG quality 0.8)
 * để tiết kiệm dung lượng truyền tải & tăng tốc độ đọc AI lên 2–3 giây.
 * Giữ nguyên PDF hoặc ảnh đã nhỏ gọn; an toàn tuyệt đối ngoài môi trường trình duyệt.
 */
async function compressImagePayloadToMaxWidth(
  payload: InlineDocumentPayload,
  maxWidth = MAX_AI_IMAGE_WIDTH_PX,
  quality = AI_IMAGE_JPEG_QUALITY
): Promise<InlineDocumentPayload> {
  if (!payload.mimeType.toLowerCase().startsWith('image/')) {
    return payload;
  }
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof window === 'undefined'
  ) {
    return payload;
  }

  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (!origW || !origH) {
            resolve(payload);
            return;
          }

          const needsResize = origW > maxWidth;
          const isHeavyNonJpeg =
            payload.mimeType.toLowerCase() !== 'image/jpeg' && payload.data.length > 220_000;
          const isHeavyJpeg = payload.data.length > 420_000;

          if (!needsResize && !isHeavyNonJpeg && !isHeavyJpeg) {
            resolve(payload);
            return;
          }

          const targetW = needsResize ? maxWidth : origW;
          const targetH = Math.max(1, Math.round((origH * targetW) / origW));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(payload);
            return;
          }
          // Tô nền trắng cho PNG/WEBP trong suốt trước khi xuất JPEG
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const commaIdx = dataUrl.indexOf(',');
          if (commaIdx <= 0) {
            resolve(payload);
            return;
          }
          const compressedBase64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
          if (compressedBase64.length > 64 && compressedBase64.length < payload.data.length) {
            resolve({ mimeType: 'image/jpeg', data: compressedBase64 });
            return;
          }
          resolve(payload);
        } catch {
          resolve(payload);
        }
      };
      img.onerror = () => resolve(payload);
      img.src = `data:${payload.mimeType};base64,${payload.data}`;
    } catch {
      resolve(payload);
    }
  });
}

/**
 * Chuyển đổi mọi nguồn ảnh/PDF (File mới chọn, Blob, chuỗi Data URL Base64, chuỗi Base64 thuần,
 * hoặc URL Supabase Storage `https://...`) sang `{ mimeType, data }` sạch để gửi cho Gemini Vision (`inlineData`).
 * Tự động nén nhẹ ảnh về tối đa 1200px (JPEG 0.8) để đọc nhanh 2–3 giây.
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
    return compressImagePayloadToMaxWidth({ mimeType, data });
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
    return compressImagePayloadToMaxWidth({ mimeType, data: cleanData });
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
      return compressImagePayloadToMaxWidth({ mimeType, data });
    } catch {
      return null;
    }
  }

  // 3. Chuỗi Base64 thuần (không có prefix data:)
  const rawCandidate = trimmed.replace(/\s+/g, '');
  if (rawCandidate.length >= 32 && /^[A-Za-z0-9+/=]+$/.test(rawCandidate)) {
    return compressImagePayloadToMaxWidth({
      mimeType: detectMimeFromBase64Signature(rawCandidate, fallbackMimeType),
      data: rawCandidate,
    });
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

export interface InlineFileWithLabel extends InlineDocumentPayload {
  label?: string;
}

export interface SmartAnalyzeParams {
  file?: File | Blob;
  fileName?: string;
  documentText?: string;
  filePayload?: InlineDocumentPayload;
  inlineFiles?: InlineFileWithLabel[];
  prompt: string;
  responseSchema?: Record<string, unknown>;
  fastMode?: boolean;
  timeoutMs?: number;
  onProgress?: (progress: SmartAiProgress) => void;
}

export interface SmartAnalyzeResult<T = Record<string, unknown>> {
  ok: boolean;
  data?: T;
  extractedText?: string;
  modelUsed?: string;
  error?: string;
}

async function pollGeminiFileUntilActiveClient(
  fileName: string,
  apiKey: string,
  maxWaitMs = FILE_ACTIVE_POLL_MAX_WAIT_MS
): Promise<{ ok: boolean; state: string; timedOut?: boolean; error?: string }> {
  const cleanName = (fileName || '').trim().replace(/^\/+/, '');
  if (!cleanName || !apiKey) return { ok: true, state: 'ACTIVE' };
  const statusUrl = `https://generativelanguage.googleapis.com/v1beta/${cleanName}?key=${encodeURIComponent(
    apiKey
  )}`;
  const deadline = Date.now() + maxWaitMs;
  let state = 'PROCESSING';

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const pollTimer = setTimeout(() => controller.abort(), Math.min(5000, Math.max(1000, deadline - Date.now())));
    try {
      const checkRes = await fetch(statusUrl, { method: 'GET', signal: controller.signal });
      if (!checkRes.ok) break;
      const checkJson = (await checkRes.json().catch(() => null)) as {
        state?: string;
        file?: { state?: string };
      } | null;
      state = String(checkJson?.file?.state ?? checkJson?.state ?? 'ACTIVE').toUpperCase();
      if (state === 'ACTIVE') return { ok: true, state };
      if (state === 'FAILED') {
        return {
          ok: false,
          state,
          error:
            'Google Gemini File API không thể xử lý tệp PDF này. Vui lòng kiểm tra file không bị hỏng hoặc đặt mật khẩu.',
        };
      }
    } catch {
      if (Date.now() >= deadline) break;
    } finally {
      clearTimeout(pollTimer);
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return {
    ok: false,
    state,
    timedOut: true,
    error: 'Quá 15 giây chờ Google File API chuyển trạng thái ACTIVE cho tệp lớn.',
  };
}

/**
 * Fallback trích xuất văn bản thô cục bộ từ file PDF lớn (>= 12MB) khi Google File API quá 15 giây chờ ACTIVE.
 */
function extractBasicPdfTextFallback(buf: ArrayBuffer): string {
  try {
    const raw = new TextDecoder('latin1').decode(new Uint8Array(buf));
    const matches = raw.match(/\(([^()\\]{4,180})\)/g) ?? [];
    const lines: string[] = [];
    for (const m of matches) {
      const inner = m
        .slice(1, -1)
        .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (inner.length >= 4 && /[A-Za-z0-9]{3,}/.test(inner)) {
        lines.push(inner);
      }
      if (lines.length >= 2500) break;
    }
    return lines.join('\n').trim().slice(0, 120000);
  } catch {
    return '';
  }
}

function sendBinaryWithProgress(
  uploadUrl: string,
  file: Blob,
  timeoutMs: number,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; status: number; text: string }> {
  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', uploadUrl, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('X-Goog-Upload-Offset', '0');
      xhr.setRequestHeader('X-Goog-Upload-Command', 'upload, finalize');

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(96, Math.max(8, Math.round((ev.loaded / ev.total) * 90) + 5));
          onProgress?.({
            stage: 'uploading',
            message: `Đang tải hồ sơ lên AI (1/3 · ${Math.round((ev.loaded / ev.total) * 100)}%)...`,
            percent: pct,
          });
        }
      };

      xhr.onload = () => {
        resolve({
          ok: xhr.status >= 200 && xhr.status < 300,
          status: xhr.status,
          text: xhr.responseText || '',
        });
      };
      xhr.onerror = () => resolve({ ok: false, status: 0, text: 'Lỗi kết nối mạng khi tải tệp.' });
      xhr.ontimeout = () =>
        resolve({ ok: false, status: 408, text: 'Hết thời gian tải tệp lên Google Gemini File API.' });
      xhr.send(file);
    });
  }

  return fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: file,
  })
    .then(async (res) => ({
      ok: res.ok,
      status: res.status,
      text: await res.text().catch(() => ''),
    }))
    .catch((err) => ({
      ok: false,
      status: 0,
      text: err instanceof Error ? err.message : 'Lỗi kết nối mạng.',
    }));
}

/**
 * Tải tệp PDF / ảnh dung lượng lớn (tới 50MB / hàng trăm trang) lên Google Gemini File API
 * bằng Giao thức Resumable Upload 2 bước (ưu tiên khởi tạo phiên qua /api/gemini-analyze để không lộ key).
 */
export async function uploadFileToGeminiResumable(
  file: File | Blob,
  options?: {
    fileName?: string;
    mimeType?: string;
    apiKey?: string;
    timeoutMs?: number;
    onProgress?: (progress: SmartAiProgress) => void;
  }
): Promise<{ ok: boolean; file?: GeminiUploadedFileRef; usedServerSession?: boolean; error?: string }> {
  if (file.size > MAX_AI_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: `Dung lượng tệp (${(file.size / (1024 * 1024)).toFixed(
        1
      )}MB) vượt quá giới hạn tối đa 50MB cho phép.`,
    };
  }

  const inferredName =
    options?.fileName || (typeof File !== 'undefined' && file instanceof File ? file.name : 'document.pdf');
  const mimeType =
    (options?.mimeType || file.type || '').trim() ||
    (inferredName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : inferMimeTypeFromUrlOrName(inferredName, 'application/pdf'));

  options?.onProgress?.({
    stage: 'uploading',
    message: 'Đang tải hồ sơ lên AI (1/3)...',
    percent: 8,
  });

  let uploadUrl = '';
  let usedServerSession = false;

  // Bước 1A: Ưu tiên xin uploadUrl từ server /api/gemini-analyze để bảo mật API Key tuyệt đối
  try {
    const initRes = await fetch('/api/gemini-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'init-upload',
        fileName: inferredName,
        mimeType,
        fileSize: file.size,
      }),
    });
    const ct = (initRes.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const initJson = (await initRes.json().catch(() => null)) as {
        ok?: boolean;
        uploadUrl?: string;
        code?: string;
        error?: string;
      } | null;
      if (initRes.ok && initJson?.ok && initJson.uploadUrl) {
        uploadUrl = initJson.uploadUrl;
        usedServerSession = true;
      } else if (
        initRes.status !== 404 &&
        initRes.status !== 405 &&
        initRes.status !== 503 &&
        initJson?.code !== 'MISSING_API_KEY' &&
        initJson?.error
      ) {
        return { ok: false, error: initJson.error };
      } else if (initRes.status >= 500 && initRes.status !== 503 && !options?.apiKey && !resolveGeminiApiKey()) {
        return {
          ok: false,
          error: `Máy chủ tải tệp AI tạm gặp sự cố (HTTP ${initRes.status}). Vui lòng thử lại sau.`,
        };
      }
    } else if (initRes.status >= 500 && initRes.status !== 503 && !options?.apiKey && !resolveGeminiApiKey()) {
      return {
        ok: false,
        error: `Máy chủ tải tệp AI tạm gặp sự cố (HTTP ${initRes.status}). Vui lòng thử lại sau.`,
      };
    }
  } catch {
    // Fallback sang client resumable nếu không kết nối được serverless route
  }

  const fallbackApiKey = (options?.apiKey || resolveGeminiApiKey()).trim();

  // Bước 1B: Fallback khởi tạo resumable session bằng key cấu hình (nếu bản static không có backend)
  if (!uploadUrl) {
    if (!fallbackApiKey) {
      return { ok: false, error: MISSING_GEMINI_KEY_MESSAGE };
    }
    try {
      const startRes = await fetch(
        `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(
          fallbackApiKey
        )}`,
        {
          method: 'POST',
          headers: {
            'X-Goog-Upload-Protocol': 'resumable',
            'X-Goog-Upload-Command': 'start',
            'X-Goog-Upload-Header-Content-Length': String(file.size),
            'X-Goog-Upload-Header-Content-Type': mimeType,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ file: { display_name: inferredName } }),
        }
      );
      if (!startRes.ok) {
        const errJson = (await startRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        return {
          ok: false,
          error: `Lỗi khởi tạo phiên tải tệp lên Google Gemini (HTTP ${startRes.status}): ${
            errJson?.error?.message || startRes.statusText
          }`,
        };
      }
      uploadUrl = startRes.headers.get('x-goog-upload-url') || '';
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Không thể kết nối Google Gemini File API: ${err.message}`
            : 'Không thể kết nối Google Gemini File API.',
      };
    }
  }

  if (!uploadUrl) {
    // Fallback raw upload nếu trình duyệt không đọc được header x-goog-upload-url qua CORS
    if (fallbackApiKey) {
      return uploadFileToGemini(file, fallbackApiKey, options?.timeoutMs ?? 90000);
    }
    return {
      ok: false,
      error: 'Không nhận được đường dẫn tải lên resumable từ Google Gemini File API.',
    };
  }

  // Bước 2: Đẩy thẳng dữ liệu nhị phân (tới 50MB) lên Google thông qua uploadUrl (bỏ qua giới hạn 4.5MB của Vercel)
  const uploadResult = await sendBinaryWithProgress(
    uploadUrl,
    file,
    options?.timeoutMs ?? 120000,
    options?.onProgress
  );

  if (!uploadResult.ok) {
    if (fallbackApiKey && file.size <= 20 * 1024 * 1024) {
      return uploadFileToGemini(file, fallbackApiKey, options?.timeoutMs ?? 90000);
    }
    return {
      ok: false,
      error: `Không thể tải tệp lên Google Gemini File API (HTTP ${uploadResult.status}): ${uploadResult.text.slice(
        0,
        180
      )}`,
    };
  }

  const parsedJson = parseGeminiJsonText(uploadResult.text) as {
    file?: { name?: string; uri?: string; mimeType?: string; state?: string };
    name?: string;
    uri?: string;
    mimeType?: string;
    state?: string;
  };
  const meta = parsedJson?.file ?? parsedJson;
  const fileUri = typeof meta?.uri === 'string' ? meta.uri.trim() : '';
  const resourceName = typeof meta?.name === 'string' ? meta.name.trim() : '';
  const resolvedMime =
    typeof meta?.mimeType === 'string' && meta.mimeType.trim()
      ? meta.mimeType.trim()
      : mimeType;
  const state = typeof meta?.state === 'string' ? meta.state.trim().toUpperCase() : 'ACTIVE';

  if (!fileUri) {
    return {
      ok: false,
      error: 'Google Gemini File API không trả về fileUri hợp lệ sau khi tải xong.',
    };
  }

  return {
    ok: true,
    usedServerSession,
    file: {
      name: resourceName,
      uri: fileUri,
      mimeType: resolvedMime,
      state,
    },
  };
}

/**
 * Tải trực tiếp file PDF / ảnh / tài liệu nhị phân lên Google Gemini File API
 * (POST https://generativelanguage.googleapis.com/upload/v1beta/files) với giao thức raw.
 */
export async function uploadFileToGemini(
  file: File | Blob,
  apiKey: string,
  timeoutMs = 90000
): Promise<{ ok: boolean; file?: GeminiUploadedFileRef; error?: string }> {
  if (!apiKey.trim()) {
    return { ok: false, error: MISSING_GEMINI_KEY_MESSAGE };
  }
  if (file.size > MAX_AI_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: `Dung lượng tệp (${(file.size / (1024 * 1024)).toFixed(
        1
      )}MB) vượt quá giới hạn tối đa 50MB.`,
    };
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

    if (state === 'PROCESSING' && fileName) {
      const polled = await pollGeminiFileUntilActiveClient(fileName, apiKey, FILE_ACTIVE_POLL_MAX_WAIT_MS);
      if (!polled.ok) {
        return { ok: false, error: polled.error };
      }
      state = polled.state;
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

const RATE_LIMIT_RETRY_DELAYS_MS = [2000, 4000, 6000] as const;

async function callGeminiVisionDirectRest(params: {
  apiKey: string;
  parts: GeminiRestPart[];
  responseSchema?: Record<string, unknown>;
  timeoutMs?: number;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; modelUsed?: string }> {
  let lastError = 'Không thể kết nối Gemini Vision API.';
  // Mỗi lần gọi model giới hạn cứng tối đa 45 giây (45000 ms) — quá 45s lập tức chuyển sang model dự phòng kế tiếp
  const perAttemptTimeoutMs = Math.min(
    Math.max(params.timeoutMs ?? GEMINI_PER_ATTEMPT_TIMEOUT_MS, 15_000),
    GEMINI_PER_ATTEMPT_TIMEOUT_MS
  );
  const perAttemptSec = Math.round(perAttemptTimeoutMs / 1000);

  const activeModels = await getActiveGeminiModels(params.apiKey);
  const triedModels = new Set<string>();
  const unavailableModels = new Set<string>();

  const trySingleModel = async (
    modelName: string,
    hasNextModel: boolean
  ): Promise<
    | { outcome: 'success'; data: Record<string, unknown>; modelUsed: string }
    | { outcome: 'fatal'; error: string }
    | {
        outcome: 'retryable';
        transient: boolean;
        notFound?: boolean;
        suggestedModel?: string | null;
        error: string;
      }
  > => {
    triedModels.add(modelName);
    const endpoint = `${GEMINI_API_BASE_URL}/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      params.apiKey
    )}`;

    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      temperature: 0.1,
    };
    if (params.responseSchema && Object.keys(params.responseSchema).length > 0) {
      generationConfig.responseSchema = params.responseSchema;
    }

    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), perAttemptTimeoutMs);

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
          res.status === 402 ||
          /PAYMENT_REQUIRED|BILLING/i.test(apiMsg)
        ) {
          return {
            outcome: 'fatal',
            error: `Lỗi thanh toán/hạn mức API (HTTP 402 - ${modelName}): ${apiMsg}`,
          };
        }
        if (
          res.status === 403 ||
          /API_KEY_INVALID|PERMISSION_DENIED/i.test(apiMsg)
        ) {
          return {
            outcome: 'fatal',
            error: `Lỗi xác thực API Key (HTTP 403 - ${modelName}): ${apiMsg}`,
          };
        }
        if (
          res.status === 404 ||
          /NOT_FOUND|no longer available|is not found/i.test(apiMsg)
        ) {
          unavailableModels.add(modelName);
          const suggestedModel = extractSuggestedModelFromError(apiMsg, modelName);
          return {
            outcome: 'retryable',
            transient: false,
            notFound: true,
            suggestedModel,
            error: `Model ${modelName} không khả dụng (HTTP 404): ${apiMsg}`,
          };
        }
        if (
          res.status === 503 ||
          res.status === 429 ||
          /503|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(apiMsg)
        ) {
          return {
            outcome: 'retryable',
            transient: true,
            error:
              res.status === 429 || /RESOURCE_EXHAUSTED/i.test(apiMsg)
                ? `Lỗi hạn mức Gemini API (HTTP 429 - ${modelName}): ${apiMsg}`
                : `Model ${modelName} tạm quá tải (HTTP 503): ${apiMsg}`,
          };
        }
        return {
          outcome: 'retryable',
          transient: false,
          error: `Lỗi Gemini Vision (HTTP ${res.status} - ${modelName}): ${apiMsg}`,
        };
      }

      const rawText = (payload?.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim();

      const parsed = parseGeminiJsonText(rawText);
      if (Object.keys(parsed).length === 0 && hasNextModel) {
        return {
          outcome: 'retryable',
          transient: false,
          error: `Model ${modelName} không trả về dữ liệu JSON hợp lệ.`,
        };
      }

      promoteActiveGeminiModel(modelName, params.apiKey);
      return {
        outcome: 'success',
        data: parsed,
        modelUsed: modelName,
      };
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' || /aborted|timeout/i.test(err.message));
      if (isAbort) {
        return {
          outcome: 'retryable',
          transient: true,
          error: `Model ${modelName} quá thời gian chờ (${perAttemptSec} giây) — đã tự chuyển sang model dự phòng.`,
        };
      }
      return {
        outcome: 'retryable',
        transient: true,
        error:
          err instanceof Error
            ? `Lỗi kết nối Gemini Vision (${modelName}): ${err.message}`
            : 'Không thể kết nối Gemini Vision API.',
      };
    } finally {
      clearTimeout(timerId);
    }
  };

  // Thử model flash ưu tiên nhất trước; nếu 404 thì chuyển ngay; nếu 429/503/timeout thì đợi 3s -> 6s -> 9s (tối đa 3 lần)
  const candidatePool: string[] = [...activeModels];
  let candidateIdx = 0;
  let transientRetriesUsed = 0;
  let nonTransientAttempts = 0;

  while (candidatePool.length > 0) {
    const livePool = candidatePool.filter((m) => !unavailableModels.has(m));
    if (livePool.length === 0) break;

    const modelName = livePool[candidateIdx % livePool.length];
    const hasFallback = livePool.length > 1 || transientRetriesUsed < RATE_LIMIT_RETRY_DELAYS_MS.length;
    const attempt = await trySingleModel(modelName, hasFallback);
    if (attempt.outcome === 'success') {
      return { ok: true, data: attempt.data, modelUsed: attempt.modelUsed };
    }
    if (attempt.outcome === 'fatal') {
      return { ok: false, error: attempt.error };
    }
    lastError = attempt.error;

    if (attempt.notFound) {
      unavailableModels.add(modelName);
      if (
        attempt.suggestedModel &&
        !unavailableModels.has(attempt.suggestedModel) &&
        !candidatePool.includes(attempt.suggestedModel)
      ) {
        promoteActiveGeminiModel(attempt.suggestedModel, params.apiKey);
        candidatePool.unshift(attempt.suggestedModel);
        candidateIdx = 0;
      }
      continue;
    }

    if (attempt.transient) {
      if (transientRetriesUsed >= RATE_LIMIT_RETRY_DELAYS_MS.length) {
        break;
      }
      const delayMs = RATE_LIMIT_RETRY_DELAYS_MS[transientRetriesUsed];
      transientRetriesUsed += 1;
      params.onProgress?.({
        stage: 'analyzing',
        message: `Hệ thống AI tạm quá tải (429/503) — tự động đợi ${Math.round(
          delayMs / 1000
        )}s và thử lại (lần ${transientRetriesUsed}/${RATE_LIMIT_RETRY_DELAYS_MS.length})...`,
        percent: 70 + transientRetriesUsed * 6,
      });
      await new Promise((r) => setTimeout(r, delayMs));
      candidateIdx += 1;
      continue;
    }

    if (
      attempt.suggestedModel &&
      !unavailableModels.has(attempt.suggestedModel) &&
      !candidatePool.includes(attempt.suggestedModel)
    ) {
      promoteActiveGeminiModel(attempt.suggestedModel, params.apiKey);
      candidatePool.unshift(attempt.suggestedModel);
      candidateIdx = 0;
      continue;
    }

    nonTransientAttempts += 1;
    if (nonTransientAttempts >= Math.min(3, livePool.length)) {
      break;
    }
    candidateIdx += 1;
  }

  return { ok: false, error: lastError };
}

interface BackendCallOutcome {
  handled: boolean;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  missingKey?: boolean;
  payloadTooLarge?: boolean;
}

async function tryBackendGeminiAnalyze(
  body: Record<string, unknown>,
  timeoutMs = GEMINI_PER_ATTEMPT_TIMEOUT_MS,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<BackendCallOutcome & { modelUsed?: string }> {
  // Server đã tự thực hiện giãn cách 3s -> 6s -> 9s (tổng chờ ~18s + thời gian model), nên cho phép tối đa 75s mỗi request
  const perAttemptMs = Math.max(Math.min(timeoutMs, GEMINI_PER_ATTEMPT_TIMEOUT_MS), 45_000) + 30_000;
  let lastError = 'Không thể xử lý yêu cầu phân tích AI lúc này.';

  for (let retryIdx = 0; retryIdx <= RATE_LIMIT_RETRY_DELAYS_MS.length; retryIdx++) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), perAttemptMs);
    try {
      const res = await fetch('/api/gemini-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(body),
      });

      if (res.status === 413) {
        return {
          handled: false,
          ok: false,
          payloadTooLarge: true,
          error: 'Dung lượng tệp vượt giới hạn request serverless.',
        };
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 404 || res.status === 405 || (res.ok && !contentType.includes('application/json'))) {
        return { handled: false, ok: false };
      }
      if (!contentType.includes('application/json')) {
        if (
          (res.status === 503 || res.status === 504 || res.status === 429) &&
          retryIdx < RATE_LIMIT_RETRY_DELAYS_MS.length
        ) {
          const delayMs = RATE_LIMIT_RETRY_DELAYS_MS[retryIdx];
          onProgress?.({
            stage: 'analyzing',
            message: `Máy chủ AI tạm quá tải (${res.status}) — đợi ${Math.round(
              delayMs / 1000
            )}s thử lại (lần ${retryIdx + 1}/${RATE_LIMIT_RETRY_DELAYS_MS.length})...`,
            percent: 72 + retryIdx * 6,
          });
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        if (res.status !== 503 && resolveGeminiApiKey()) {
          return { handled: false, ok: false };
        }
        return {
          handled: true,
          ok: false,
          error: `Máy chủ phân tích AI trả về lỗi (HTTP ${res.status}). Vui lòng thử lại sau giây lát.`,
        };
      }

      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: Record<string, unknown>;
        modelUsed?: string;
        error?: string;
        code?: string;
      } | null;

      if (!json) {
        if (res.status >= 500 && retryIdx < RATE_LIMIT_RETRY_DELAYS_MS.length) {
          const delayMs = RATE_LIMIT_RETRY_DELAYS_MS[retryIdx];
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        return res.status >= 500 && !resolveGeminiApiKey()
          ? {
              handled: true,
              ok: false,
              error: `Máy chủ phân tích AI trả về phản hồi không hợp lệ (HTTP ${res.status}).`,
            }
          : { handled: false, ok: false };
      }

      if (json.code === 'MISSING_API_KEY') {
        return {
          handled: false,
          ok: false,
          missingKey: true,
          error: json.error,
        };
      }

      // Nếu /api/gemini-analyze đã tự chạy đủ vòng đợi 3s->6s->9s mà vẫn trả JSON AI_RATE_LIMITED / AI_OVERLOADED -> trả thẳng thông báo, KHÔNG bắn lại thêm đợt mới gây 429 kép
      const isStructuredBackendExhausted =
        json.code === 'AI_RATE_LIMITED' ||
        json.code === 'AI_OVERLOADED' ||
        json.code === 'AI_TIMEOUT';

      if (isStructuredBackendExhausted) {
        return {
          handled: true,
          ok: false,
          error:
            json.error ||
            'Hệ thống AI tạm quá tải hạn mức (429/503) sau khi đã tự động đợi và thử lại 3 lần. Vui lòng thử lại sau giây lát.',
        };
      }

      const isTransientStatus =
        res.status === 503 ||
        res.status === 504 ||
        res.status === 429 ||
        /503|504|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|timeout/i.test(json.error || '');

      if (isTransientStatus) {
        lastError =
          json.error || 'Hệ thống AI tạm quá tải hạn mức (429/503). Vui lòng thử lại sau giây lát.';
        if (retryIdx < RATE_LIMIT_RETRY_DELAYS_MS.length) {
          const delayMs = RATE_LIMIT_RETRY_DELAYS_MS[retryIdx];
          onProgress?.({
            stage: 'analyzing',
            message: `Hệ thống AI tạm quá tải (429/503) — đợi ${Math.round(
              delayMs / 1000
            )}s thử lại (lần ${retryIdx + 1}/${RATE_LIMIT_RETRY_DELAYS_MS.length})...`,
            percent: 72 + retryIdx * 6,
          });
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        return {
          handled: true,
          ok: false,
          error: lastError,
        };
      }

      if (!res.ok || !json.ok || !json.data) {
        return {
          handled: true,
          ok: false,
          error: json.error || 'Không thể xử lý yêu cầu phân tích AI lúc này.',
        };
      }

      return {
        handled: true,
        ok: true,
        data: json.data,
        modelUsed: json.modelUsed,
      };
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' || /aborted|timeout/i.test(err.message));
      if (isAbort) {
        lastError = 'Hết thời gian chờ AI phản hồi. Vui lòng thử lại.';
        if (resolveGeminiApiKey()) {
          return { handled: false, ok: false, error: lastError };
        }
        return {
          handled: true,
          ok: false,
          error: lastError,
        };
      }
      lastError = err instanceof Error ? err.message : 'Lỗi kết nối máy chủ AI.';
      if (retryIdx < RATE_LIMIT_RETRY_DELAYS_MS.length) {
        await new Promise((r) => setTimeout(r, RATE_LIMIT_RETRY_DELAYS_MS[retryIdx]));
        continue;
      }
      return { handled: false, ok: false };
    } finally {
      clearTimeout(timerId);
    }
  }

  return { handled: true, ok: false, error: lastError };
}

/**
 * Đọc dữ liệu từ ảnh CCCD 2 mặt (mẫu CCCD gắn chip cũ & Thẻ Căn cước mới) trong DUY NHẤT 1 lần gọi Single-Pass
 * đi qua bộ xử lý trung tâm `analyzeAnyDocumentSmart` (tự động nén ảnh <= 1200px, chọn model Flash sống qua
 * `getActiveGeminiModels`, tự động retry 2s -> 4s -> 6s và hiển thị mã lỗi chi tiết 402/404/429/503 nếu lỗi).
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

    const inlineFiles: InlineFileWithLabel[] = [];
    if (frontImage) {
      inlineFiles.push({
        label: 'Ảnh CCCD / Thẻ Căn cước MẶT TRƯỚC (Front side):',
        mimeType: frontImage.mimeType,
        data: frontImage.data,
      });
    }
    if (backImage) {
      inlineFiles.push({
        label: 'Ảnh CCCD / Thẻ Căn cước MẶT SAU (Back side):',
        mimeType: backImage.mimeType,
        data: backImage.data,
      });
    }

    const analyzeRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
      fileName: 'cccd-2-mat.jpg',
      inlineFiles,
      prompt: CCCD_VISION_PROMPT,
      responseSchema: CCCD_REST_RESPONSE_SCHEMA,
      fastMode: true,
      timeoutMs: DIRECT_VISION_TIMEOUT_MS,
    });

    if (!analyzeRes.ok || !analyzeRes.data) {
      return {
        ok: false,
        error:
          analyzeRes.error ||
          'Không thể nhận diện thông tin từ ảnh CCCD. Vui lòng nhập tay hoặc tải ảnh rõ nét hơn.',
      };
    }

    const rawData = analyzeRes.data;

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
  /basic\s*interior|bi[eêể]n\s*b[aạ]c|wall\s*type|tham\s*kh[aả]o|nh[aá]p|\bdraft\b|backup|\bold\b|copy\s*of|\btemp\b|h[uư][oớ]ng\s*d[aẫ]n|\bsample\b|m[aẫ]u\s*c[uũ]/i;

// Các sheet bóc tách khối lượng kỹ thuật thô (KL-03, Tầng 8, 9, 10..., bản vẽ, bóc tách chi tiết)
const RAW_TECHNICAL_TAKEOFF_SHEET_REGEX =
  /\bkl[\s._-]*0?3\b|\bkl[\s._-]*0?[12]\b|b[oó]c\s*t[aá]ch|take\s*off|kh[oố]i\s*l[uư][oợ]ng\s*chi\s*ti[eế]t|\bt[aầ]ng\s*\d+(?:\s*[,&+\-]\s*\d+)*\b|\bfloor\s*\d+(?:\s*[,&+\-]\s*\d+)*\b|\bl[aầ]u\s*\d+(?:\s*[,&+\-]\s*\d+)*\b|\bt\d+\s*[-,&]\s*t?\d+\b|b[aả]n\s*v[eẽ]|drawing|detail\s*kl|m&e\s*detail/i;

const OFFICIAL_SETTLEMENT_SHEET_REGEX =
  /final\s*settlement|balance\s*sheet|b[aả]ng\s*so\s*s[aá]nh|b[aả]ng\s*gi[aá]\s*tr[iị]\s*quy[eế]t\s*to[aá]n|b[aả]ng\s*t[oổ]ng\s*h[oợ]p\s*gi[aá]\s*tr[iị]\s*quy[eế]t\s*to[aá]n|\bqt[\s._-]*0?2\.1\b|\bqt[\s._-]*0?2\.2\b|\bcv[\s._-]*0?1\b|quy[eế]t\s*to[aá]n|gi[aấ]y\s*[đd][eề]\s*ngh[iị]\s*thanh\s*to[aá]n|nikkoh/i;

const SETTLEMENT_APPENDIX_SHEET_REGEX =
  /\bappendix\b|ph[uụ]\s*l[uụ]c|ph[aá]t\s*sinh|variation|extra\s*work|plhd|plh[đd]/i;

const PRIORITY_EXCEL_SHEET_REGEX =
  /nikkoh|final\s*settlement|balance\s*sheet|b[aả]ng\s*so\s*s[aá]nh|qt[\s._-]*0?2\.[12]|cv[\s._-]*0?1|t[oổ]ng\s*h[oợ]p|summary|b[aá]o\s*gi[aá]|quotation|boq|quy[eế]t\s*to[aá]n|settlement|appendix|ph[uụ]\s*l[uụ]c|ti[eế]n\s*[đd][oộ]|schedule|d[uự]\s*to[aá]n|h[oợ]p\s*[đd][oồ]ng/i;

export interface ExcelSheetClassification {
  name: string;
  idx: number;
  isHidden: boolean;
  isIgnoredRef: boolean;
  isRawTechnical: boolean;
  isOfficialSettlement: boolean;
  isSettlementAppendix: boolean;
  isPriority: boolean;
  hasNikkohBrand: boolean;
  settlementScore: number;
  headerSample: string;
}

function sampleSheetTopHeaderText(sheet: XLSX.WorkSheet | undefined, maxRows = 18): string {
  if (!sheet) return '';
  try {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    const lines: string[] = [];
    for (let r = 0; r < Math.min(rows.length, maxRows); r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      const joined = row
        .map((c) => String(c ?? '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' ');
      if (joined) lines.push(joined);
      if (lines.join(' ').length > 1800) break;
    }
    return lines.join(' \n ').slice(0, 1800);
  } catch {
    return '';
  }
}

function normalizeSheetCheckText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Phân loại thông minh từng sheet Excel để phục vụ đọc Báo giá & Quyết toán chuẩn Nikkoh:
 * - Ưu tiên cao nhất các sheet quyết toán chính thức: FINAL SETTLEMENT, BALANCE SHEET / BẢNG SO SÁNH,
 *   BẢNG GIÁ TRỊ QUYẾT TOÁN, QT-02.1, QT-02.2, CV-01, QUYẾT TOÁN, hoặc chứa tên NIKKOH.
 * - Loại bỏ các sheet ẩn, sheet bóc tách khối lượng kỹ thuật thô (KL-03, Tầng 8, 9, 10...) và sheet nháp/đơn vị khác.
 */
export function classifyExcelSheetForSettlement(
  name: string,
  idx: number,
  sheet: XLSX.WorkSheet | undefined,
  hiddenFlag = 0
): ExcelSheetClassification {
  const isHidden = hiddenFlag === 1 || hiddenFlag === 2;
  const headerSample = sampleSheetTopHeaderText(sheet, 18);
  const normName = normalizeSheetCheckText(name);
  const normHeader = normalizeSheetCheckText(headerSample);
  const combinedNorm = `${normName} ${normHeader}`;

  const hasNikkohBrand = /NIKKOH/.test(combinedNorm);
  const isRawTechnicalByName = RAW_TECHNICAL_TAKEOFF_SHEET_REGEX.test(name);
  const isIgnoredByName = IGNORED_EXCEL_SHEET_REGEX.test(name);

  // Kiểm tra sheet nháp / đơn vị khác (không chứa Nikkoh và không phải biểu mẫu quyết toán chuẩn)
  const isOtherVendorHeader =
    !hasNikkohBrand &&
    /(BASIC INTERIOR|BIEN BAC|SAMPLE TEMPLATE|MAU THAM KHAO)/.test(normHeader);

  let settlementScore = 0;
  if (/\bQT[\s._-]*0?2\.1\b|BANG TONG HOP GIA TRI QUYET TOAN/.test(combinedNorm)) {
    settlementScore += 130;
  }
  if (/\bCV[\s._-]*0?1\b|GIAY DE NGHI THANH TOAN/.test(combinedNorm)) {
    settlementScore += 125;
  }
  if (/FINAL\s*SETTLEMENT/.test(combinedNorm)) {
    settlementScore += 125;
  }
  if (/BALANCE\s*SHEET|BANG\s*SO\s*SANH/.test(combinedNorm)) {
    settlementScore += 120;
  }
  if (/BANG\s*GIA\s*TRI\s*QUYET\s*TOAN|BANG\s*QUYET\s*TOAN/.test(combinedNorm)) {
    settlementScore += 110;
  }
  if (/\bQT[\s._-]*0?2\.2\b/.test(combinedNorm)) {
    settlementScore += 95;
  }
  if (/QUYET\s*TOAN|SETTLEMENT/.test(normName)) {
    settlementScore += 85;
  } else if (/QUYET\s*TOAN|SETTLEMENT/.test(normHeader)) {
    settlementScore += 55;
  }
  if (hasNikkohBrand) {
    settlementScore += 45;
  }
  if (/SLHD|SLTT|GRAND\s*TOTAL|DISCOUNT/.test(normHeader)) {
    settlementScore += 35;
  }
  if (/(CONTRACT|HOP DONG).*(ACTUAL|THUC TE).*(DIFFERENCE|CHENH LECH)/.test(normHeader)) {
    settlementScore += 60;
  }

  const isSettlementAppendix =
    SETTLEMENT_APPENDIX_SHEET_REGEX.test(name) ||
    /PHU\s*LUC\s*HOP\s*DONG|APPENDIX/.test(normHeader);
  if (isSettlementAppendix && !isRawTechnicalByName) {
    settlementScore += 40;
  }

  // Nếu tên sheet rõ ràng là bóc tách kỹ thuật thô (KL-03, Tầng 8, 9, 10...) và KHÔNG phải tiêu đề QT-02.1/CV-01/FINAL SETTLEMENT/BALANCE SHEET
  const hasExplicitOfficialName =
    /\bQT[\s._-]*0?2\.[12]\b|\bCV[\s._-]*0?1\b|FINAL\s*SETTLEMENT|BALANCE\s*SHEET|BANG\s*SO\s*SANH|BANG\s*GIA\s*TRI\s*QUYET\s*TOAN|QUYET\s*TOAN/.test(
      normName
    );
  const isRawTechnical = isRawTechnicalByName && !hasExplicitOfficialName;
  const isIgnoredRef = (isIgnoredByName && !hasExplicitOfficialName) || isOtherVendorHeader;

  const isOfficialSettlement =
    !isHidden &&
    !isIgnoredRef &&
    !isRawTechnical &&
    (OFFICIAL_SETTLEMENT_SHEET_REGEX.test(name) ||
      OFFICIAL_SETTLEMENT_SHEET_REGEX.test(headerSample) ||
      settlementScore >= 55);

  const isPriority =
    !isHidden &&
    !isIgnoredRef &&
    !isRawTechnical &&
    (isOfficialSettlement || PRIORITY_EXCEL_SHEET_REGEX.test(name));

  return {
    name,
    idx,
    isHidden,
    isIgnoredRef,
    isRawTechnical,
    isOfficialSettlement,
    isSettlementAppendix,
    isPriority,
    hasNikkohBrand,
    settlementScore: isRawTechnical || isIgnoredRef || isHidden ? -100 : settlementScore,
    headerSample,
  };
}

/**
 * Chọn danh sách sheet Excel hợp lệ theo thứ tự ưu tiên cao nhất.
 * - Ở chế độ `settlementMode: true`: nếu phát hiện >= 1 sheet quyết toán chính thức
 *   (FINAL SETTLEMENT, BALANCE SHEET / BẢNG SO SÁNH, BẢNG GIÁ TRỊ QUYẾT TOÁN, QT-02.1, QT-02.2, CV-01, QUYẾT TOÁN, NIKKOH)
 *   thì CHỈ giữ các sheet quyết toán chính thức + sheet Phụ lục/Appendix đi kèm, loại bỏ hoàn toàn sheet kỹ thuật thô & sheet nháp.
 */
export function selectRelevantExcelSheets(
  workbook: XLSX.WorkBook,
  options?: { settlementMode?: boolean; maxSheets?: number }
): ExcelSheetClassification[] {
  const sheetMeta = workbook.Workbook?.Sheets ?? [];
  const allCandidates = workbook.SheetNames.map((name, idx) =>
    classifyExcelSheetForSettlement(
      name,
      idx,
      workbook.Sheets[name],
      Number(sheetMeta[idx]?.Hidden ?? 0)
    )
  );

  let validSheets = allCandidates.filter(
    (s) => !s.isHidden && !s.isIgnoredRef && !s.isRawTechnical
  );
  if (validSheets.length === 0) {
    validSheets = allCandidates.filter((s) => !s.isHidden && !s.isIgnoredRef);
  }
  if (validSheets.length === 0) {
    validSheets = allCandidates.filter((s) => !s.isHidden);
  }
  if (validSheets.length === 0) {
    validSheets = allCandidates;
  }

  const officialSettlementSheets = validSheets.filter(
    (s) => s.isOfficialSettlement || s.isSettlementAppendix
  );

  if (options?.settlementMode && officialSettlementSheets.length > 0) {
    validSheets = officialSettlementSheets;
  } else if (validSheets.length > 3) {
    const prioritized = validSheets.filter((s) => s.isPriority);
    const others = validSheets.filter((s) => !s.isPriority);
    validSheets = [...prioritized, ...others];
  }

  validSheets = [...validSheets].sort((a, b) => {
    if (b.settlementScore !== a.settlementScore) return b.settlementScore - a.settlementScore;
    return a.idx - b.idx;
  });

  const maxSheets = options?.maxSheets ?? 8;
  return validSheets.slice(0, maxSheets);
}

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

const WORD_XML_SKIP_ELEMENTS = new Set([
  'del',
  'moveFrom',
  'instrText',
  'pPr',
  'rPr',
  'tblPr',
  'tblGrid',
  'trPr',
  'tcPr',
  'fldChar',
  'bookmarkStart',
  'bookmarkEnd',
  'proofErr',
  'commentRangeStart',
  'commentRangeEnd',
  'commentReference',
  'Fallback',
]);

function getXmlLocalName(node: Node): string {
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  if (el.localName) return el.localName;
  const idx = el.nodeName.indexOf(':');
  return idx >= 0 ? el.nodeName.slice(idx + 1) : el.nodeName;
}

/**
 * Thu thập duy nhất văn bản trong các thẻ <w:t> (kèm <w:tab>, <w:br>, <w:cr>) bên trong một phần tử <w:p>
 * qua DOM XML chuẩn, ghép liền mọi <w:t> trước rồi mới chuẩn hóa NFC để tuyệt đối không tách dấu tiếng Việt.
 */
function extractParagraphTextFromDom(pEl: Element): string {
  const parts: string[] = [];

  const walk = (node: Node) => {
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType !== 1) continue;
      const local = getXmlLocalName(child);
      if (WORD_XML_SKIP_ELEMENTS.has(local)) continue;
      // Không đọc lại bảng/đoạn con nằm trong text box khi đang gom text 1 đoạn chính (tránh trùng hoặc dính chuỗi)
      if (local === 't') {
        parts.push(child.textContent ?? '');
      } else if (local === 'tab') {
        parts.push('\t');
      } else if (local === 'br' || local === 'cr') {
        parts.push('\n');
      } else if (local === 'noBreakHyphen') {
        parts.push('-');
      } else {
        walk(child);
      }
    }
  };

  walk(pEl);
  return normalizeVietnameseNFC(
    parts
      .join('')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .trim()
  );
}

/**
 * Trích xuất các dòng của một bảng <w:tbl> bằng DOM XML (bảo toàn dòng/cột ngăn bởi " | ").
 */
function extractTableLinesFromDom(tblEl: Element): string[] {
  const rowLines: string[] = [];

  const collectRows = (container: Element) => {
    const children = container.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = getXmlLocalName(el);
      if (local === 'tr') {
        const cellTexts: string[] = [];
        const trChildren = el.childNodes;
        for (let c = 0; c < trChildren.length; c++) {
          const tcNode = trChildren[c];
          if (tcNode.nodeType !== 1) continue;
          const tcEl = tcNode as Element;
          if (getXmlLocalName(tcEl) !== 'tc') continue;
          const pTexts: string[] = [];
          const collectCellContent = (cellContainer: Element) => {
            const cNodes = cellContainer.childNodes;
            for (let k = 0; k < cNodes.length; k++) {
              const cn = cNodes[k];
              if (cn.nodeType !== 1) continue;
              const cel = cn as Element;
              const clocal = getXmlLocalName(cel);
              if (clocal === 'p') {
                const t = extractParagraphTextFromDom(cel);
                if (t) pTexts.push(t);
              } else if (clocal === 'tbl') {
                const nested = extractTableLinesFromDom(cel);
                if (nested.length > 0) pTexts.push(nested.join(' ; '));
              } else if (clocal === 'sdt' || clocal === 'sdtContent') {
                collectCellContent(cel);
              }
            }
          };
          collectCellContent(tcEl);
          cellTexts.push(pTexts.join(' ').replace(/\s+/g, ' ').trim());
        }
        while (cellTexts.length > 0 && !cellTexts[cellTexts.length - 1]) {
          cellTexts.pop();
        }
        if (cellTexts.some(Boolean)) {
          rowLines.push(cellTexts.join(' | '));
        }
      } else if (local === 'sdt' || local === 'sdtContent') {
        collectRows(el);
      }
    }
  };

  collectRows(tblEl);
  return rowLines;
}

/**
 * Fallback an toàn (chỉ dùng khi chạy ngoài trình duyệt không có DOMParser):
 * chỉ trích xuất nội dung nằm bên trong <w:t> của từng <w:p> — tuyệt đối không bao giờ lọt chuỗi xmlns:/w:body>.
 */
function extractTextFromWordParagraphXml(pXml: string): string {
  const cleaned = pXml
    .replace(/<w:del\b[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, '');
  const parts: string[] = [];
  const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (m[1] !== undefined) {
      parts.push(decodeXmlEntitiesSimple(m[1]));
    } else if (m[0].startsWith('<w:tab')) {
      parts.push('\t');
    } else {
      parts.push('\n');
    }
  }
  return normalizeVietnameseNFC(
    parts
      .join('')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .trim()
  );
}

/**
 * Chuyển XML trong file .docx (`word/document.xml`, `header*.xml`, `footer*.xml`) sang văn bản sạch
 * bằng `DOMParser().parseFromString(xml, 'text/xml')`:
 * - Duyệt trực tiếp qua từng `<w:p>` và `<w:tbl>`, chỉ lấy văn bản bên trong `<w:t>`.
 * - Ghép liền các `<w:t>` trong cùng đoạn rồi mới chạy `normalizeVietnameseNFC()` (NFC liền dấu 100%).
 * - Tuyệt đối không bao giờ lọt rác XML (`xmlns:...`, `w:body>`, `w:bookmarkEnd...`).
 */
function wordXmlToStructuredText(xml: string): string {
  if (!xml) return '';

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xml, 'text/xml');
      const hasParseError = xmlDoc.getElementsByTagName('parsererror').length > 0;
      if (!hasParseError && xmlDoc.documentElement) {
        const bodyList = xmlDoc.getElementsByTagNameNS('*', 'body');
        const rootContainer: Element =
          (bodyList.length > 0 ? bodyList[0] : xmlDoc.documentElement);

        const outputLines: string[] = [];
        const walkBlockContainer = (container: Element) => {
          const children = container.childNodes;
          for (let i = 0; i < children.length; i++) {
            const child = children[i];
            if (child.nodeType !== 1) continue;
            const el = child as Element;
            const local = getXmlLocalName(el);
            if (WORD_XML_SKIP_ELEMENTS.has(local)) continue;
            if (local === 'p') {
              const pText = extractParagraphTextFromDom(el);
              if (pText) outputLines.push(pText);
            } else if (local === 'tbl') {
              const rows = extractTableLinesFromDom(el);
              if (rows.length > 0) {
                outputLines.push(...rows);
              }
            } else if (
              local === 'sdt' ||
              local === 'sdtContent' ||
              local === 'txbxContent' ||
              local === 'Choice'
            ) {
              walkBlockContainer(el);
            }
          }
        };

        walkBlockContainer(rootContainer);
        return normalizeVietnameseNFC(
          outputLines
            .join('\n')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        );
      }
    } catch {
      // Fall through to strict <w:t>-only parser below
    }
  }

  // Fallback chỉ đọc đúng <w:tbl> và <w:p> -> <w:t> (tuyệt đối không dùng [^\n<]+ bắt rác XML)
  const cleanedXml = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
  const outputLines: string[] = [];
  const blockRe = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  const blocks = cleanedXml.match(blockRe) ?? [];
  for (const block of blocks) {
    if (block.startsWith('<w:tbl')) {
      const rowMatches = block.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? [];
      for (const rowXml of rowMatches) {
        const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) ?? [];
        const cellTexts = cellMatches.map((cellXml) => {
          const pMatches = cellXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
          return pMatches
            .map((p) => extractTextFromWordParagraphXml(p))
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        });
        while (cellTexts.length > 0 && !cellTexts[cellTexts.length - 1]) {
          cellTexts.pop();
        }
        if (cellTexts.some(Boolean)) {
          outputLines.push(cellTexts.join(' | '));
        }
      }
    } else {
      const pText = extractTextFromWordParagraphXml(block);
      if (pText) outputLines.push(pText);
    }
  }

  return normalizeVietnameseNFC(
    outputLines
      .join('\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/**
 * Giải nén .docx bằng JSZip để đọc word/header*.xml, word/document.xml, word/footer*.xml
 * bằng DOMParser giữ nguyên thứ tự đoạn văn & bảng biểu (<w:tbl>) và chuẩn hóa NFC 100%.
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

  // Không cắt bớt nội dung hợp đồng Word để AI đọc trọn vẹn 100% từ tiêu đề tới hết Điều 10 & Khối chữ ký
  return normalizeVietnameseNFC(parts.join('\n\n').trim());
}

export interface RawDetectedHighlight {
  text: string;
  color: string;
  contextExcerpt: string;
  sheetName?: string;
  cellRef?: string;
}

export interface DetectedSpreadsheetColumn {
  columnKey: string;
  headerText: string;
  mappedField:
    | 'STT'
    | 'ITEM_NAME'
    | 'UNIT'
    | 'CONTRACT_QTY'
    | 'ACTUAL_QTY'
    | 'UNIT_PRICE'
    | 'CONTRACT_AMOUNT'
    | 'ACTUAL_AMOUNT'
    | 'VARIATION_AMOUNT'
    | 'VAT'
    | 'ADVANCE_DEDUCTION'
    | 'WARRANTY_RETENTION'
    | 'NET_PAYABLE'
    | 'OTHER';
  sheetName: string;
  formulaHint?: string;
}

function detectWordRunHighlightColor(rPrXml: string): string | null {
  if (!rPrXml) return null;
  const hlMatch = rPrXml.match(/<w:highlight\b[^>]*w:val=["']([^"']+)["']/i);
  if (hlMatch) {
    const val = hlMatch[1].trim().toLowerCase();
    if (val && val !== 'none' && val !== 'white' && val !== 'auto') {
      return val;
    }
  }
  const shdMatch = rPrXml.match(/<w:shd\b[^>]*w:fill=["']([^"']+)["']/i);
  if (shdMatch) {
    const fill = shdMatch[1].trim().toUpperCase();
    if (
      fill &&
      fill !== 'AUTO' &&
      fill !== 'FFFFFF' &&
      fill !== '000000' &&
      fill !== 'NONE' &&
      fill !== 'CLEAR'
    ) {
      return `#${fill}`;
    }
  }
  return null;
}

function detectWordHighlightColorFromPrElement(prEl: Element | null): string | null {
  if (!prEl) return null;
  const children = prEl.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const local = getXmlLocalName(el);
    if (local === 'highlight') {
      const val = (el.getAttribute('w:val') || el.getAttribute('val') || '').trim().toLowerCase();
      if (val && val !== 'none' && val !== 'white' && val !== 'auto') {
        return val;
      }
    } else if (local === 'shd') {
      const fill = (el.getAttribute('w:fill') || el.getAttribute('fill') || '').trim().toUpperCase();
      if (
        fill &&
        fill !== 'AUTO' &&
        fill !== 'FFFFFF' &&
        fill !== '000000' &&
        fill !== 'NONE' &&
        fill !== 'CLEAR'
      ) {
        return `#${fill}`;
      }
    }
  }
  return null;
}

function extractHighlightsFromWordXml(xml: string): RawDetectedHighlight[] {
  if (!xml) return [];

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xml, 'text/xml');
      const hasParseError = xmlDoc.getElementsByTagName('parsererror').length > 0;
      if (!hasParseError && xmlDoc.documentElement) {
        const results: RawDetectedHighlight[] = [];
        const seen = new Set<string>();
        const paragraphs = xmlDoc.getElementsByTagNameNS('*', 'p');

        for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
          const pEl = paragraphs[pIdx];
          const fullParaText = extractParagraphTextFromDom(pEl);
          if (!fullParaText) continue;

          let pPrEl: Element | null = null;
          for (let i = 0; i < pEl.childNodes.length; i++) {
            const cn = pEl.childNodes[i];
            if (cn.nodeType === 1 && getXmlLocalName(cn) === 'pPr') {
              pPrEl = cn as Element;
              break;
            }
          }
          const paraFill = detectWordHighlightColorFromPrElement(pPrEl);

          let activeColor: string | null = null;
          let activeBuffer = '';

          const flush = () => {
            const text = normalizeVietnameseNFC(activeBuffer.replace(/[ \t]+/g, ' ').trim());
            if (text.length >= 2 && activeColor) {
              const key = `${text.toLowerCase()}::${fullParaText.slice(0, 60).toLowerCase()}`;
              if (!seen.has(key)) {
                seen.add(key);
                results.push({
                  text,
                  color: activeColor,
                  contextExcerpt: fullParaText.slice(0, 220),
                });
              }
            }
            activeBuffer = '';
            activeColor = null;
          };

          const walkRuns = (container: Node) => {
            const cNodes = container.childNodes;
            for (let i = 0; i < cNodes.length; i++) {
              const cn = cNodes[i];
              if (cn.nodeType !== 1) continue;
              const el = cn as Element;
              const local = getXmlLocalName(el);
              if (WORD_XML_SKIP_ELEMENTS.has(local)) continue;
              if (local === 'r') {
                let rPrEl: Element | null = null;
                const runTextParts: string[] = [];
                let hasBreakOrTab = false;
                for (let j = 0; j < el.childNodes.length; j++) {
                  const rn = el.childNodes[j];
                  if (rn.nodeType !== 1) continue;
                  const rel = rn as Element;
                  const rlocal = getXmlLocalName(rel);
                  if (rlocal === 'rPr') rPrEl = rel;
                  else if (rlocal === 't') runTextParts.push(rel.textContent ?? '');
                  else if (rlocal === 'tab' || rlocal === 'br' || rlocal === 'cr') hasBreakOrTab = true;
                }
                const runColor = detectWordHighlightColorFromPrElement(rPrEl) || paraFill;
                const runText = runTextParts.join('');
                if (!runText) {
                  if (hasBreakOrTab) flush();
                  continue;
                }
                if (runColor) {
                  if (activeColor === runColor) {
                    activeBuffer += runText;
                  } else {
                    flush();
                    activeColor = runColor;
                    activeBuffer = runText;
                  }
                } else {
                  if (activeColor && /^\s+$/.test(runText)) {
                    activeBuffer += runText;
                  } else {
                    flush();
                  }
                }
              } else if (local === 'ins' || local === 'hyperlink' || local === 'smartTag' || local === 'sdt' || local === 'sdtContent') {
                walkRuns(el);
              }
            }
          };

          walkRuns(pEl);
          flush();
        }

        return results;
      }
    } catch {
      // Fallback below
    }
  }

  const cleanedXml = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
  const results: RawDetectedHighlight[] = [];
  const seen = new Set<string>();
  const paragraphs = cleanedXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];

  for (const pXml of paragraphs) {
    const fullParaText = extractTextFromWordParagraphXml(pXml);
    if (!fullParaText) continue;

    const pPrMatch = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
    const paraFill = pPrMatch ? detectWordRunHighlightColor(pPrMatch[0]) : null;

    const runs = pXml.match(/<w:r\b[\s\S]*?<\/w:r>/g) ?? [];
    let activeColor: string | null = null;
    let activeBuffer = '';

    const flush = () => {
      const text = normalizeVietnameseNFC(activeBuffer.replace(/[ \t]+/g, ' ').trim());
      if (text.length >= 2 && activeColor) {
        const key = `${text.toLowerCase()}::${fullParaText.slice(0, 60).toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            text,
            color: activeColor,
            contextExcerpt: fullParaText.slice(0, 220),
          });
        }
      }
      activeBuffer = '';
      activeColor = null;
    };

    for (const rXml of runs) {
      const rPrMatch = rXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/);
      const runColor = (rPrMatch ? detectWordRunHighlightColor(rPrMatch[0]) : null) || paraFill;
      const tMatches = rXml.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g) ?? [];
      const runText = tMatches
        .map((tTag) => decodeXmlEntitiesSimple(tTag.replace(/^<w:t\b[^>]*>|<\/w:t>$/g, '')))
        .join('');

      if (!runText) {
        if (/<w:tab\b|<w:br\b|<w:cr\b/.test(rXml)) {
          flush();
        }
        continue;
      }

      if (runColor) {
        if (activeColor === runColor) {
          activeBuffer += runText;
        } else {
          flush();
          activeColor = runColor;
          activeBuffer = runText;
        }
      } else {
        if (activeColor && /^\s+$/.test(runText)) {
          activeBuffer += runText;
        } else {
          flush();
        }
      }
    }
    flush();
  }

  return results;
}

/**
 * Đọc .docx bằng JSZip: trích xuất ĐỒNG THỜI toàn bộ văn bản (có cấu trúc bảng biểu)
 * VÀ danh sách chính xác các cụm từ đã tô màu Highlight (<w:highlight> / <w:shd>) không tách dấu tiếng Việt.
 */
export async function extractDocxHighlightsWithJsZip(arrayBuffer: ArrayBuffer): Promise<{
  text: string;
  highlights: RawDetectedHighlight[];
}> {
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

  const textParts: string[] = [];
  const allHighlights: RawDetectedHighlight[] = [];
  const dedup = new Set<string>();

  for (const name of targetNames) {
    const fileEntry = zip.file(name);
    if (!fileEntry) continue;
    const xml = await fileEntry.async('string');
    const txt = wordXmlToStructuredText(xml);
    if (txt) textParts.push(txt);
    for (const hl of extractHighlightsFromWordXml(xml)) {
      const normalizedHl: RawDetectedHighlight = {
        ...hl,
        text: normalizeVietnameseNFC(hl.text),
        contextExcerpt: normalizeVietnameseNFC(hl.contextExcerpt),
      };
      const k = `${normalizedHl.text.toLowerCase()}::${normalizedHl.contextExcerpt.slice(0, 50).toLowerCase()}`;
      if (!dedup.has(k)) {
        dedup.add(k);
        allHighlights.push(normalizedHl);
      }
    }
  }

  return {
    text: normalizeVietnameseNFC(textParts.join('\n\n').trim()).slice(0, 250000),
    highlights: allHighlights,
  };
}

function classifySpreadsheetHeaderField(
  header: string
): DetectedSpreadsheetColumn['mappedField'] {
  const norm = header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
  if (/^(stt|no\.?|tt|item\s*no)/.test(norm)) return 'STT';
  if (/ten\s*hang|noi\s*dung|hang\s*muc|description|item\s*name|dien\s*giai|cong\s*viec/.test(norm)) {
    return 'ITEM_NAME';
  }
  if (/^(dvt|don\s*vi|unit)/.test(norm)) return 'UNIT';
  if (/slhd|klhd|khoi\s*luong\s*(hop\s*dong|hd)|contract\s*qty|so\s*luong\s*hd/.test(norm)) {
    return 'CONTRACT_QTY';
  }
  if (/sltt|kltt|khoi\s*luong\s*(thuc\s*te|nt|nghiem\s*thu|quyet\s*toan)|actual\s*qty|settled\s*qty/.test(norm)) {
    return 'ACTUAL_QTY';
  }
  if (/don\s*gia|unit\s*price|rate/.test(norm)) return 'UNIT_PRICE';
  if (/phat\s*sinh|variation|vo\b|addendum|phu\s*luc/.test(norm)) return 'VARIATION_AMOUNT';
  if (/khau\s*tru\s*tam\s*ung|hoan\s*tam\s*ung|advance\s*deduct/.test(norm)) {
    return 'ADVANCE_DEDUCTION';
  }
  if (/bao\s*hanh|retention|giu\s*lai/.test(norm)) return 'WARRANTY_RETENTION';
  if (/\bvat\b|thue\s*gtgt|tax/.test(norm)) return 'VAT';
  if (/con\s*phai\s*thanh\s*toan|de\s*nghi\s*thanh\s*toan|net\s*payable/.test(norm)) {
    return 'NET_PAYABLE';
  }
  if (/thanh\s*(tien|gia)\s*(hd|hop\s*dong)|contract\s*amount/.test(norm)) {
    return 'CONTRACT_AMOUNT';
  }
  if (/thanh\s*(tien|gia)|amount|total|gia\s*tri\s*quyet\s*toan/.test(norm)) {
    return 'ACTUAL_AMOUNT';
  }
  return 'OTHER';
}

/**
 * Đọc Excel (.xlsx / .xls / .csv) giữ nguyên công thức, cấu trúc cột BOQ/Quyết toán
 * VÀ tự động phát hiện các ô tô màu nền highlight qua xl/styles.xml + xl/worksheets/sheet*.xml.
 */
export async function extractSpreadsheetWithHighlights(
  buf: ArrayBuffer,
  fileName = ''
): Promise<{
  text: string;
  highlights: RawDetectedHighlight[];
  detectedColumns: DetectedSpreadsheetColumn[];
}> {
  const text = arrayBufferToSpreadsheetText(buf);
  const workbook = XLSX.read(buf, {
    type: 'array',
    cellStyles: true,
    cellFormula: true,
    cellNF: true,
  });

  const detectedColumns: DetectedSpreadsheetColumn[] = [];
  const highlights: RawDetectedHighlight[] = [];
  const seenHl = new Set<string>();

  // 1. Học cấu trúc cột & công thức từ các dòng tiêu đề đầu tiên của từng sheet
  for (const sheetName of workbook.SheetNames.slice(0, 6)) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
    });

    // Tìm dòng header bảng BOQ / Quyết toán (dòng có >= 3 cột khớp từ khóa)
    let bestHeaderRowIdx = -1;
    let bestScore = 0;
    for (let r = 0; r < Math.min(25, rows.length); r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      let score = 0;
      for (const cell of row) {
        const mapped = classifySpreadsheetHeaderField(String(cell ?? ''));
        if (mapped !== 'OTHER') score++;
      }
      if (score > bestScore && score >= 2) {
        bestScore = score;
        bestHeaderRowIdx = r;
      }
    }

    if (bestHeaderRowIdx >= 0) {
      const headerRow = rows[bestHeaderRowIdx] ?? [];
      for (let c = 0; c < headerRow.length; c++) {
        const headerText = String(headerRow[c] ?? '').replace(/\s+/g, ' ').trim();
        if (!headerText) continue;
        const mappedField = classifySpreadsheetHeaderField(headerText);
        if (mappedField === 'OTHER') continue;
        const colLetter = XLSX.utils.encode_col(c);
        // Tìm công thức mẫu ở các dòng ngay dưới header
        let formulaHint: string | undefined;
        for (let r = bestHeaderRowIdx + 1; r < Math.min(bestHeaderRowIdx + 8, rows.length); r++) {
          const addr = `${colLetter}${r + 1}`;
          const cellObj = sheet[addr] as XLSX.CellObject | undefined;
          if (cellObj?.f) {
            formulaHint = `=${cellObj.f}`;
            break;
          }
        }
        detectedColumns.push({
          columnKey: colLetter,
          headerText,
          mappedField,
          sheetName,
          formulaHint,
        });
      }
    }
  }

  // 2. Phát hiện các ô tô màu nền highlight trực tiếp từ OOXML (.xlsx) bằng JSZip
  if (fileName.toLowerCase().endsWith('.xlsx') || !fileName) {
    try {
      const zip = await JSZip.loadAsync(buf);
      const stylesEntry = zip.file('xl/styles.xml');
      if (stylesEntry) {
        const stylesXml = await stylesEntry.async('string');
        // Lấy danh sách màu fill (bỏ none/gray125/white/auto)
        const fillsBlock = stylesXml.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/)?.[1] ?? '';
        const fillTags = fillsBlock.match(/<fill\b[\s\S]*?<\/fill>/g) ?? [];
        const fillColors: Array<string | null> = fillTags.map((fXml) => {
          if (/patternType=["'](?:none|gray125)["']/i.test(fXml)) return null;
          const rgbMatch = fXml.match(/<fgColor\b[^>]*rgb=["']([0-9A-Fa-f]{6,8})["']/i);
          if (rgbMatch) {
            const hex = rgbMatch[1].slice(-6).toUpperCase();
            if (hex !== 'FFFFFF' && hex !== '000000') return `#${hex}`;
          }
          const themeMatch = fXml.match(/<fgColor\b[^>]*theme=["'](\d+)["']/i);
          if (themeMatch && themeMatch[1] !== '0' && themeMatch[1] !== '1') {
            return `theme-${themeMatch[1]}`;
          }
          return null;
        });

        const cellXfsBlock = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
        const xfTags = cellXfsBlock.match(/<xf\b[^>]*(?:\/>|>[\s\S]*?<\/xf>)/g) ?? [];
        const highlightedStyleIds = new Map<number, string>();
        xfTags.forEach((xfXml, idx) => {
          const fillIdMatch = xfXml.match(/\bfillId=["'](\d+)["']/);
          if (!fillIdMatch) return;
          const fillIdx = Number(fillIdMatch[1]);
          const color = fillColors[fillIdx];
          if (color) highlightedStyleIds.set(idx, color);
        });

        if (highlightedStyleIds.size > 0) {
          for (let sIdx = 0; sIdx < Math.min(workbook.SheetNames.length, 6); sIdx++) {
            const sheetName = workbook.SheetNames[sIdx];
            const sheet = workbook.Sheets[sheetName];
            const sheetEntry = zip.file(`xl/worksheets/sheet${sIdx + 1}.xml`);
            if (!sheet || !sheetEntry) continue;
            const sheetXml = await sheetEntry.async('string');
            const cellRe = /<c\b([^>]*)>/g;
            let m: RegExpExecArray | null;
            while ((m = cellRe.exec(sheetXml)) !== null) {
              const attrs = m[1];
              const sMatch = attrs.match(/\bs=["'](\d+)["']/);
              const rMatch = attrs.match(/\br=["']([A-Z]+\d+)["']/);
              if (!sMatch || !rMatch) continue;
              const color = highlightedStyleIds.get(Number(sMatch[1]));
              if (!color) continue;
              const cellRef = rMatch[1];
              const cellObj = sheet[cellRef] as XLSX.CellObject | undefined;
              const valStr = String(cellObj?.w ?? cellObj?.v ?? '').trim();
              if (!valStr || valStr.length < 2) continue;
              const key = `${sheetName}::${cellRef}::${valStr.toLowerCase()}`;
              if (seenHl.has(key)) continue;
              seenHl.add(key);
              highlights.push({
                text: valStr,
                color,
                sheetName,
                cellRef,
                contextExcerpt: `${sheetName}!${cellRef}: ${valStr}${
                  cellObj?.f ? ` (Công thức: =${cellObj.f})` : ''
                }`,
              });
              if (highlights.length >= 120) break;
            }
          }
        }
      }
    } catch {
      // Non-OOXML (.xls / .csv) safely skips ZIP style scan
    }
  }

  return {
    text,
    highlights,
    detectedColumns,
  };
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
  const isWindows1258 = /\\ansicpg1258\b|\\fcharset163\b/i.test(rtf.slice(0, 8192));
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
        if (!current().skip) out.push(decodeRtfHexByte(byte, isWindows1258));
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

  return normalizeVietnameseNFC(
    out
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  ).slice(0, 250000);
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
    return normalizeVietnameseNFC(
      decodeXmlEntitiesSimple(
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
    ).slice(0, 140000);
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

  const combined = normalizeVietnameseNFC(
    [utf16Text, asciiRuns.join('\n')]
      .filter(Boolean)
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );

  return combined.slice(0, 250000);
}

function isSpreadsheetFileName(nameOrUrl: string): boolean {
  const clean = (nameOrUrl || '').split('?')[0].split('#')[0].toLowerCase();
  return clean.endsWith('.xlsx') || clean.endsWith('.xls') || clean.endsWith('.csv');
}

/**
 * Đọc Excel (.xlsx, .xls, .csv) thông minh chuẩn Nikkoh:
 * - Tự động lọc bỏ sheet ẩn (Hidden / VeryHidden), sheet kỹ thuật thô (KL-03, Tầng 8, 9, 10...) và sheet nháp/đơn vị khác.
 * - Ưu tiên các sheet quyết toán chính thức (FINAL SETTLEMENT, BALANCE SHEET / BẢNG SO SÁNH, BẢNG GIÁ TRỊ QUYẾT TOÁN,
 *   QT-02.1, QT-02.2, CV-01, QUYẾT TOÁN, NIKKOH) và xóa sạch mọi dòng trống/cột trống thừa.
 */
export function arrayBufferToSpreadsheetText(
  buf: ArrayBuffer,
  options?: { settlementMode?: boolean; maxSheets?: number }
): string {
  const workbook = XLSX.read(buf, { type: 'array' });
  const validSheets = selectRelevantExcelSheets(workbook, {
    settlementMode: options?.settlementMode,
    maxSheets: options?.maxSheets ?? 8,
  });

  const sections: string[] = [];
  for (const candidate of validSheets) {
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

  return sections.join('\n\n').slice(0, 250000);
}

/**
 * Bộ tiền xử lý văn bản đa định dạng siêu tốc ngay trên trình duyệt:
 * - PDF / Ảnh (< 12MB): chuyển thẳng sang Base64 inlineData gửi trực tiếp Gemini (4-7s, KHÔNG dùng upload/v1beta/files).
 * - PDF / Ảnh (>= 12MB): chỉ dùng Google Gemini Resumable File API khi tệp thực sự lớn (>= 12MB, giới hạn 15s chờ ACTIVE).
 * - Excel (.xlsx, .xls, .csv): lọc sheet ẩn, sheet nháp & sheet kỹ thuật thô, ưu tiên sheet Quyết toán chính thức, bỏ dòng trống thừa.
 * - Word (.docx bằng JSZip, .rtf giải mã Unicode tiếng Việt, .doc trích xuất UTF-16LE/Windows-1258).
 */
export async function extractDocumentTextFast(
  file: File,
  options?: { settlementMode?: boolean }
): Promise<FastDocumentExtractResult> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  // 1. Ảnh (.png, .jpg, .jpeg, .webp, ...)
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(lower)
  ) {
    if (file.size >= INLINE_DATA_MAX_BYTES) {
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
      useGeminiFileApi: false,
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
    const text = arrayBufferToSpreadsheetText(buf, {
      settlementMode: options?.settlementMode,
    });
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

  // 6. PDF (.pdf):
  // - Dưới 12 MB: chuyển thẳng sang inlineData Base64 (nhanh 4-7s, bỏ qua Google File API upload + ACTIVE polling)
  // - Từ 12 MB trở lên: mới dùng Resumable File API (giới hạn 15s chờ ACTIVE)
  if (lower.endsWith('.pdf') || mime === 'application/pdf') {
    if (file.size < INLINE_DATA_MAX_BYTES) {
      const buf = await file.arrayBuffer();
      return {
        filePayload: {
          mimeType: 'application/pdf',
          data: arrayBufferToBase64Fast(buf),
        },
        rawFile: file,
        useGeminiFileApi: false,
        isScannedPdf: true,
        extractedBy: 'pdf-inline',
      };
    }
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
    documentText: text.trim().slice(0, 250000),
    extractedBy: 'plain-text',
  };
}

/**
 * Bộ xử lý tài liệu trung tâm cho toàn bộ hệ thống Nikkoh ERP:
 * 1. Word (.docx/.rtf/.doc) & Excel (.xlsx/.xls/.csv): giải mã sạch < 0.5s tại trình duyệt, gửi textContent (2-4s).
 * 2. PDF (scan dấu đỏ / văn bản) & Ảnh dưới 12MB: chuyển trực tiếp sang Base64 inlineData gửi thẳng tới Gemini
 *    (timeout nhanh 45s/lần, tự động lấy danh sách model sống qua getActiveGeminiModels + bắt model mới từ lỗi 404).
 * 3. PDF / Ảnh thực sự nặng >= 12MB: dùng Resumable File API với giới hạn tối đa 15 giây chờ ACTIVE.
 */
export async function analyzeAnyDocumentSmart<T = Record<string, unknown>>(
  params: SmartAnalyzeParams
): Promise<SmartAnalyzeResult<T>> {
  const {
    file,
    fileName: explicitFileName,
    documentText: explicitText,
    filePayload: explicitPayload,
    inlineFiles: explicitInlineFiles,
    prompt,
    responseSchema,
    fastMode,
    timeoutMs,
    onProgress,
  } = params;

  const resolvedName =
    explicitFileName ||
    (typeof File !== 'undefined' && file instanceof File ? file.name : 'document');

  const effectiveAttemptTimeoutMs = Math.min(
    Math.max(timeoutMs ?? GEMINI_PER_ATTEMPT_TIMEOUT_MS, 15_000),
    GEMINI_PER_ATTEMPT_TIMEOUT_MS
  );

  let extractedText = typeof explicitText === 'string' ? explicitText.trim() : '';
  let filePayload: InlineDocumentPayload | undefined = explicitPayload;
  const inlineFiles: InlineFileWithLabel[] = Array.isArray(explicitInlineFiles)
    ? explicitInlineFiles.filter((f) => Boolean(f?.data))
    : [];
  let binaryFileForResumable: File | Blob | undefined;
  let rawFileForOverflowFallback: File | Blob | undefined;
  let isBinaryVisualInput = Boolean(explicitPayload) || inlineFiles.length > 0;

  if (file) {
    if (file.size > MAX_AI_DOCUMENT_BYTES) {
      return {
        ok: false,
        error: `Tệp "${resolvedName}" (${(file.size / (1024 * 1024)).toFixed(
          1
        )}MB) vượt quá giới hạn tối đa 50MB.`,
      };
    }

    if (typeof File !== 'undefined' && file instanceof File) {
      const lower = (file.name || '').toLowerCase();
      const mime = (file.type || '').toLowerCase();
      const isOfficeOrText =
        /\.(docx?|rtf|xlsx?|csv|txt)$/i.test(lower) ||
        mime.includes('word') ||
        mime.includes('rtf') ||
        mime.includes('spreadsheet') ||
        mime.includes('excel') ||
        mime === 'text/csv' ||
        mime.startsWith('text/');

      if (isOfficeOrText) {
        onProgress?.({
          stage: 'extracting',
          message: 'Đang giải mã nhanh tài liệu Office (1/2)...',
          percent: 35,
        });
      } else if (file.size < INLINE_DATA_MAX_BYTES) {
        onProgress?.({
          stage: 'extracting',
          message: `Đang mã hóa trực tiếp tệp ${(file.size / (1024 * 1024)).toFixed(1)}MB gửi AI (không qua File API)...`,
          percent: 28,
        });
      } else {
        onProgress?.({
          stage: 'uploading',
          message: 'Tệp lớn (>= 12MB) — đang tải lên Google File API (1/3)...',
          percent: 8,
        });
      }

      const fast = await extractDocumentTextFast(file);
      if (fast.documentText) {
        extractedText = fast.documentText;
      }
      if (fast.useGeminiFileApi && fast.rawFile && fast.rawFile.size >= INLINE_DATA_MAX_BYTES) {
        binaryFileForResumable = fast.rawFile;
        isBinaryVisualInput = true;
      } else if (fast.filePayload) {
        filePayload = fast.filePayload;
        rawFileForOverflowFallback = fast.rawFile;
        isBinaryVisualInput = true;
      }
    } else if (file.size < INLINE_DATA_MAX_BYTES) {
      // Raw Blob < 12MB -> chuyển thẳng sang inlineData Base64 (bỏ File API)
      const buf = await file.arrayBuffer();
      const inferredMime =
        (file.type || '').trim() ||
        inferMimeTypeFromUrlOrName(resolvedName, 'application/pdf');
      const rawPayload: InlineDocumentPayload = {
        mimeType: inferredMime,
        data: arrayBufferToBase64Fast(buf),
      };
      filePayload = inferredMime.startsWith('image/')
        ? await compressImagePayloadToMaxWidth(rawPayload)
        : rawPayload;
      rawFileForOverflowFallback = file;
      isBinaryVisualInput = true;
    } else {
      binaryFileForResumable = file;
      isBinaryVisualInput = true;
    }
  }

  if (!binaryFileForResumable && !filePayload && inlineFiles.length === 0 && extractedText.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng cung cấp tệp (PDF, Ảnh, Word, Excel) hoặc nội dung văn bản hợp lệ.',
    };
  }

  const finalPrompt = isBinaryVisualInput
    ? `${prompt}\n\n${SCAN_HANDWRITING_AND_STAMP_NOTE}`
    : prompt;

  // Trường hợp A: Chỉ khi PDF/Ảnh thực sự lớn (>= 12MB) mới dùng Resumable File API (giới hạn 15s chờ ACTIVE)
  if (binaryFileForResumable) {
    const uploadRes = await uploadFileToGeminiResumable(binaryFileForResumable, {
      fileName: resolvedName,
      mimeType: binaryFileForResumable.type || inferMimeTypeFromUrlOrName(resolvedName, 'application/pdf'),
      timeoutMs: effectiveAttemptTimeoutMs,
      onProgress,
    });

    if (uploadRes.ok && uploadRes.file) {
      const uploaded = uploadRes.file;
      onProgress?.({
        stage: 'analyzing',
        message: 'AI đang đọc & đối chiếu 100% nội dung (2/3)...',
        percent: 78,
      });

      const backendRes = await tryBackendGeminiAnalyze(
        {
          fileUri: uploaded.uri,
          fileResourceName: uploaded.name,
          mimeType: uploaded.mimeType,
          fileName: resolvedName,
          textContent: extractedText || undefined,
          prompt: finalPrompt,
          responseSchema,
        },
        effectiveAttemptTimeoutMs,
        onProgress
      );

      if (backendRes.handled) {
        if (backendRes.ok && backendRes.data) {
          onProgress?.({
            stage: 'done',
            message: 'AI đã đọc & phân tích hoàn tất 100% tài liệu.',
            percent: 100,
          });
          return {
            ok: true,
            data: backendRes.data as T,
            extractedText: extractedText || undefined,
            modelUsed: backendRes.modelUsed,
          };
        }
        // Nếu quá 15 giây chờ ACTIVE trên tệp lớn -> thử bóc text cục bộ để không treo
        if (/15 giây|ACTIVE/i.test(backendRes.error || '')) {
          const fallbackText = extractBasicPdfTextFallback(
            await binaryFileForResumable.arrayBuffer()
          );
          if (fallbackText.length >= 80) {
            extractedText = fallbackText;
          } else {
            return { ok: false, error: backendRes.error || 'Tệp quá lớn và chờ ACTIVE quá 15 giây.' };
          }
        } else {
          return { ok: false, error: backendRes.error || 'AI không thể phân tích tệp này.' };
        }
      } else {
        // Fallback trực tiếp nếu chạy bản tĩnh không có /api/gemini-analyze
        const apiKey = resolveGeminiApiKey();
        if (!apiKey) {
          return { ok: false, error: MISSING_GEMINI_KEY_MESSAGE };
        }

        try {
          if (uploaded.state === 'PROCESSING' && uploaded.name) {
            const activeCheck = await pollGeminiFileUntilActiveClient(
              uploaded.name,
              apiKey,
              FILE_ACTIVE_POLL_MAX_WAIT_MS
            );
            if (!activeCheck.ok) {
              if (activeCheck.timedOut) {
                const fallbackText = extractBasicPdfTextFallback(
                  await binaryFileForResumable.arrayBuffer()
                );
                if (fallbackText.length >= 80) {
                  extractedText = fallbackText;
                } else {
                  return {
                    ok: false,
                    error:
                      'Tệp >= 12MB chờ xử lý quá 15 giây trên Google File API. Vui lòng tách nhỏ file dưới 12MB để AI đọc tức thì trong 4–7 giây.',
                  };
                }
              } else {
                return { ok: false, error: activeCheck.error };
              }
            }
          }

          if (!extractedText) {
            const parts: GeminiRestPart[] = [
              { text: `Tài liệu đính kèm cần đọc 100% nội dung (${resolvedName}):` },
              { fileData: { mimeType: uploaded.mimeType, fileUri: uploaded.uri } },
              { text: finalPrompt },
            ];

            const direct = await callGeminiVisionDirectRest({
              apiKey,
              parts,
              responseSchema: responseSchema ?? { type: 'OBJECT', properties: {} },
              timeoutMs: effectiveAttemptTimeoutMs,
              onProgress,
            });

            if (!direct.ok || !direct.data) {
              return { ok: false, error: direct.error };
            }
            onProgress?.({
              stage: 'done',
              message: 'AI đã đọc & phân tích hoàn tất 100% tài liệu.',
              percent: 100,
            });
            return {
              ok: true,
              data: direct.data as T,
              extractedText: extractedText || undefined,
              modelUsed: direct.modelUsed,
            };
          }
        } finally {
          if (uploaded.name) {
            void deleteGeminiUploadedFile(uploaded.name, apiKey);
          }
        }
      }
    } else if (!extractedText) {
      return {
        ok: false,
        error:
          uploadRes.error ||
          'Không thể tải hồ sơ dung lượng lớn (>= 12MB) lên Google Gemini File API. Vui lòng thử lại hoặc tách nhỏ tệp dưới 12MB.',
      };
    }
  }

  // Trường hợp B: PDF / Ảnh < 12MB (inlineData Base64 trực tiếp, hoàn tất 2-7s) hoặc Word/Excel textContent (2-4s)
  const hasInlineBinary = Boolean(filePayload) || inlineFiles.length > 0;
  onProgress?.({
    stage: 'analyzing',
    message: hasInlineBinary
      ? 'AI đang đọc trực tiếp inlineData (2–7 giây)...'
      : 'AI đang đọc & đối chiếu 100% nội dung (2/2)...',
    percent: 68,
  });

  // Nếu trình duyệt đã có VITE_GEMINI_API_KEY và tệp là inlineData PDF/Ảnh (< 12MB):
  // Gửi thẳng inlineData tới Gemini REST (bỏ qua giới hạn 4.5MB Vercel Serverless & bỏ qua File API)
  const clientApiKey = resolveGeminiApiKey();
  if (hasInlineBinary && clientApiKey) {
    const directParts: GeminiRestPart[] = [];
    if (inlineFiles.length > 0) {
      for (const item of inlineFiles) {
        if (item.label) directParts.push({ text: item.label });
        directParts.push({ inlineData: { mimeType: item.mimeType, data: item.data } });
      }
    }
    if (filePayload) {
      directParts.push({ text: `Tệp chứng từ đính kèm (${resolvedName}):` });
      directParts.push({ inlineData: filePayload });
    }
    if (extractedText) {
      directParts.push({
        text: `Nội dung văn bản / bảng tính (${resolvedName}):\n${extractedText}`,
      });
    }
    directParts.push({ text: finalPrompt });

    const directInline = await callGeminiVisionDirectRest({
      apiKey: clientApiKey,
      parts: directParts,
      responseSchema: responseSchema ?? { type: 'OBJECT', properties: {} },
      timeoutMs: effectiveAttemptTimeoutMs,
      onProgress,
    });

    if (directInline.ok && directInline.data) {
      onProgress?.({
        stage: 'done',
        message: 'AI đã đọc & phân tích hoàn tất.',
        percent: 100,
      });
      return {
        ok: true,
        data: directInline.data as T,
        extractedText: extractedText || undefined,
        modelUsed: directInline.modelUsed,
      };
    }
    return {
      ok: false,
      error: directInline.error || 'AI không thể phân tích tệp này lúc này.',
    };
  }

  // Gọi server proxy /api/gemini-analyze với inlineData / inlineFiles trực tiếp (không upload File API)
  const backendRes = await tryBackendGeminiAnalyze(
    {
      textContent: extractedText || undefined,
      filePayload: filePayload ?? undefined,
      inlineFiles: inlineFiles.length > 0 ? inlineFiles : undefined,
      fileName: resolvedName,
      prompt: finalPrompt,
      responseSchema,
    },
    fastMode ? Math.min(effectiveAttemptTimeoutMs, 35_000) : effectiveAttemptTimeoutMs,
    onProgress
  );

  if (backendRes.handled) {
    if (!backendRes.ok || !backendRes.data) {
      return { ok: false, error: backendRes.error || 'AI không thể phân tích tài liệu này.' };
    }
    onProgress?.({
      stage: 'done',
      message: 'AI đã đọc & phân tích hoàn tất.',
      percent: 100,
    });
    return {
      ok: true,
      data: backendRes.data as T,
      extractedText: extractedText || undefined,
      modelUsed: backendRes.modelUsed,
    };
  }

  // Fallback cuối nếu Vercel Serverless trả HTTP 413 (tệp 4-12MB khi chỉ có key phía server)
  if (backendRes.payloadTooLarge && rawFileForOverflowFallback && !clientApiKey) {
    const overflowUpload = await uploadFileToGeminiResumable(rawFileForOverflowFallback, {
      fileName: resolvedName,
      mimeType:
        rawFileForOverflowFallback.type ||
        inferMimeTypeFromUrlOrName(resolvedName, 'application/pdf'),
      timeoutMs: effectiveAttemptTimeoutMs,
      onProgress,
    });
    if (overflowUpload.ok && overflowUpload.file) {
      const retryBackend = await tryBackendGeminiAnalyze(
        {
          fileUri: overflowUpload.file.uri,
          fileResourceName: overflowUpload.file.name,
          mimeType: overflowUpload.file.mimeType,
          fileName: resolvedName,
          textContent: extractedText || undefined,
          prompt: finalPrompt,
          responseSchema,
        },
        effectiveAttemptTimeoutMs,
        onProgress
      );
      if (retryBackend.ok && retryBackend.data) {
        onProgress?.({
          stage: 'done',
          message: 'AI đã đọc & phân tích hoàn tất.',
          percent: 100,
        });
        return {
          ok: true,
          data: retryBackend.data as T,
          extractedText: extractedText || undefined,
          modelUsed: retryBackend.modelUsed,
        };
      }
      return { ok: false, error: retryBackend.error || 'AI không thể phân tích tài liệu này.' };
    }
  }

  // Fallback trực tiếp qua REST nếu chạy static preview không có serverless route
  if (!clientApiKey) {
    return { ok: false, error: MISSING_GEMINI_KEY_MESSAGE };
  }

  const parts: GeminiRestPart[] = [];
  if (inlineFiles.length > 0) {
    for (const item of inlineFiles) {
      if (item.label) parts.push({ text: item.label });
      parts.push({ inlineData: { mimeType: item.mimeType, data: item.data } });
    }
  }
  if (filePayload) {
    parts.push({ text: `Tệp chứng từ đính kèm (${resolvedName}):` });
    parts.push({ inlineData: filePayload });
  }
  if (extractedText) {
    parts.push({
      text: `Nội dung văn bản / bảng tính (${resolvedName}):\n${extractedText}`,
    });
  }
  parts.push({ text: finalPrompt });

  const direct = await callGeminiVisionDirectRest({
    apiKey: clientApiKey,
    parts,
    responseSchema: responseSchema ?? { type: 'OBJECT', properties: {} },
    timeoutMs: effectiveAttemptTimeoutMs,
    onProgress,
  });

  if (!direct.ok || !direct.data) {
    return { ok: false, error: direct.error };
  }

  onProgress?.({
    stage: 'done',
    message: 'AI đã đọc & phân tích hoàn tất.',
    percent: 100,
  });
  return {
    ok: true,
    data: direct.data as T,
    extractedText: extractedText || undefined,
    modelUsed: direct.modelUsed,
  };
}

/**
 * Đọc Báo giá tự động (PDF dung lượng lớn qua Resumable Upload / Ảnh chụp / Excel .xls/.xlsx / Word .docx/.rtf/.doc / URL Supabase Storage / Base64)
 * sử dụng bộ xử lý trung tâm analyzeAnyDocumentSmart -> /api/gemini-analyze (tự động chọn model sống qua getActiveGeminiModels).
 */
export async function parseQuotationWithGeminiVision(
  source: File | string,
  optionalFileName?: string,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<QuotationVisionParseResult> {
  try {
    const fileName =
      typeof source === 'string'
        ? optionalFileName || source.split('/').pop()?.split('?')[0] || 'bao-gia'
        : source.name || optionalFileName || 'bao-gia';

    let fileInput: File | Blob | undefined;
    let filePayload: InlineDocumentPayload | undefined;
    let spreadsheetText = '';
    let isPdfInput = false;

    if (typeof File !== 'undefined' && source instanceof File) {
      fileInput = source;
      isPdfInput =
        (source.name || '').toLowerCase().endsWith('.pdf') ||
        (source.type || '').toLowerCase() === 'application/pdf';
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
      fileInput = new Blob([blob], { type: 'application/pdf' });
      isPdfInput = true;
    } else {
      const fallbackMime = fileName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'image/jpeg';
      const payload = await imageSourceToBase64(source, fallbackMime);
      if (!payload) {
        return {
          ok: false,
          error:
            'Không thể đọc tệp báo giá. Vui lòng chọn lại file PDF, ảnh chụp (JPG/PNG/WEBP), Word hoặc Excel/CSV.',
        };
      }
      filePayload = payload;
      isPdfInput = payload.mimeType === 'application/pdf';
    }

    const analyzeRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
      file: fileInput,
      fileName,
      documentText: spreadsheetText || undefined,
      filePayload,
      prompt: QUOTATION_VISION_PROMPT,
      responseSchema: QUOTATION_REST_RESPONSE_SCHEMA,
      fastMode: !isPdfInput,
      timeoutMs: isPdfInput ? SCANNED_PDF_TIMEOUT_MS : DIRECT_VISION_TIMEOUT_MS,
      onProgress,
    });

    if (!analyzeRes.ok || !analyzeRes.data) {
      return {
        ok: false,
        error:
          analyzeRes.error ||
          'AI chưa thể đọc file báo giá này. Bạn vẫn có thể giữ file đính kèm và nhập tay các trường bên dưới.',
      };
    }

    const sanitized = sanitizeExtractedQuotationData(analyzeRes.data);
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
