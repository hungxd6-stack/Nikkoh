import * as XLSX from 'xlsx';
import {
  countExtractedCccdFields,
  ExtractedCccdData,
  sanitizeExtractedCccdData,
} from './cccdOcr';
import {
  countExtractedQuotationFields,
  ExtractedQuotationData,
  sanitizeExtractedQuotationData,
} from './quotationOcr';

export const GEMINI_VISION_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_VISION_FALLBACK_MODEL = 'gemini-3.5-flash';
export const GEMINI_VISION_MODELS = [
  GEMINI_VISION_MODEL,
  GEMINI_VISION_FALLBACK_MODEL,
] as const;

export const MISSING_GEMINI_KEY_MESSAGE =
  'Chưa cấu hình VITE_GEMINI_API_KEY trên Vercel Settings — Vui lòng thêm biến môi trường hoặc nhập tay';

export interface InlineDocumentPayload {
  mimeType: string;
  data: string;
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
  'Hãy đọc kỹ file báo giá và trích xuất chính xác toàn bộ thông tin sang JSON thuần đúng schema:',
  '- partnerName: Tên đơn vị / nhà thầu / nhà cung cấp hoặc họ tên cá nhân/tổ thợ gửi báo giá.',
  '- contactName: Tên người liên hệ / người báo giá / đại diện.',
  '- address: Địa chỉ đơn vị / địa chỉ thường trú.',
  '- taxCodeOrId: Mã số thuế (MST) hoặc Số CCCD 12 số (nếu là cá nhân/tổ thợ).',
  '- phone: Số điện thoại liên hệ.',
  '- email: Địa chỉ email.',
  '- items: Danh sách các hạng mục công việc / vật tư gồm: name (tên hạng mục), quantity (số lượng/khối lượng dạng số), unit (đơn vị tính: m2, md, cái, bộ, gói...), unitPrice (đơn giá VNĐ dạng số nguyên), totalAmount (thành tiền VNĐ dạng số nguyên).',
  '- preTaxAmount: Tổng giá trị trước thuế (VNĐ, số nguyên).',
  '- vatPercent: Thuế suất VAT (%) dạng số (0, 5, 8, hoặc 10). Nếu báo giá không ghi VAT hoặc ghi chưa gồm VAT thì để 0.',
  '- vatAmount: Tiền thuế VAT (VNĐ, số nguyên).',
  '- totalAmount: Tổng giá trị thanh toán sau thuế (VNĐ, số nguyên).',
  '- bankAccountNumber: Số tài khoản ngân hàng (chỉ gồm số).',
  '- bankName: Tên ngân hàng & chi nhánh.',
  '- bankAccountHolder: Tên chủ tài khoản thụ hưởng.',
  '- notes: Ghi chú ngắn về điều kiện thanh toán / tiến độ / bảo hành (nếu có).',
  'QUY TẮC: Trả về JSON thuần, không bọc markdown. Không bịa thông tin. Trường nào không có trong báo giá thì trả về "" (chuỗi rỗng) hoặc 0 (số).',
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
    const mimeType = normalizeMimeType(src.type, fileName, fallbackMimeType);
    const data = await blobToBase64Data(src);
    return data ? { mimeType, data } : null;
  }

  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  // 1. Data URL Base64: data:image/jpeg;base64,... hoặc data:application/pdf;base64,...
  const dataUrlMatch = trimmed.match(
    /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/i
  );
  if (dataUrlMatch) {
    const mimeType = normalizeMimeType(dataUrlMatch[1], '', fallbackMimeType);
    const cleanData = dataUrlMatch[2].replace(/\s+/g, '');
    return cleanData.length >= 16 ? { mimeType, data: cleanData } : null;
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
      const mimeType = normalizeMimeType(headerType, trimmed, fallbackMimeType);
      const data = await blobToBase64Data(blob);
      return data ? { mimeType, data } : null;
    } catch {
      return null;
    }
  }

  // 3. Chuỗi Base64 thuần (không có prefix data:)
  const rawCandidate = trimmed.replace(/\s+/g, '');
  if (rawCandidate.length >= 32 && /^[A-Za-z0-9+/=]+$/.test(rawCandidate)) {
    return { mimeType: fallbackMimeType, data: rawCandidate };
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

type GeminiRestPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

async function callGeminiVisionDirectRest(params: {
  apiKey: string;
  parts: GeminiRestPart[];
  responseSchema: Record<string, unknown>;
}): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; modelUsed?: string }> {
  let lastError = 'Không thể kết nối Gemini Vision API.';

  for (let modelIdx = 0; modelIdx < GEMINI_VISION_MODELS.length; modelIdx++) {
    const modelName = GEMINI_VISION_MODELS[modelIdx];
    const hasNextModel = modelIdx < GEMINI_VISION_MODELS.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      params.apiKey
    )}`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: params.parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: params.responseSchema,
              temperature: 0.1,
            },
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
          if (res.status === 429 || /RESOURCE_EXHAUSTED/i.test(apiMsg)) {
            lastError =
              'Hệ thống AI tạm quá tải hạn mức. Vui lòng thử lại sau vài giây hoặc nhập tay.';
            if (hasNextModel) {
              break; // Chuyển sang model dự phòng (gemini-3.5-flash)
            }
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            return { ok: false, error: lastError };
          }
          lastError = `Lỗi Gemini Vision (${modelName} - ${res.status}): ${apiMsg}`;
          if (hasNextModel) {
            break; // Thử ngay model dự phòng gemini-3.5-flash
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
        lastError =
          err instanceof Error
            ? `Lỗi kết nối Gemini Vision (${modelName}): ${err.message}`
            : 'Không thể kết nối Gemini Vision API.';
        if (hasNextModel) {
          break; // Chuyển sang model dự phòng gemini-3.5-flash
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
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
 * Đọc dữ liệu từ ảnh CCCD (cả mẫu CCCD gắn chip cũ & Thẻ Căn cước mới) bằng Gemini Vision (`gemini-3.5-flash-lite`, dự phòng `gemini-3.5-flash`).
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

function isSpreadsheetFile(file: File): boolean {
  const lower = (file.name || '').toLowerCase();
  return (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    file.type.includes('spreadsheet') ||
    file.type.includes('excel') ||
    file.type === 'text/csv'
  );
}

async function spreadsheetToText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });
  const sections: string[] = [];
  for (const sheetName of workbook.SheetNames.slice(0, 4)) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, {
      FS: '\t',
      RS: '\n',
      blankrows: false,
    });
    if (csv.trim()) {
      sections.push(`--- Sheet: ${sheetName} ---\n${csv.trim()}`);
    }
  }
  return sections.join('\n\n').slice(0, 60000);
}

/**
 * Đọc Báo giá tự động (PDF / Ảnh chụp / Excel / URL Supabase Storage / Base64) bằng Gemini Vision (`gemini-3.5-flash-lite`, dự phòng `gemini-3.5-flash`).
 * Hoạt động ổn định 100% trên cả Google AI Studio lẫn Vercel.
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
    let spreadsheetText = '';

    if (typeof File !== 'undefined' && source instanceof File && isSpreadsheetFile(source)) {
      spreadsheetText = await spreadsheetToText(source);
      if (!spreadsheetText.trim()) {
        return {
          ok: false,
          error: 'File Excel/CSV báo giá trống hoặc không đọc được dữ liệu.',
        };
      }
    } else {
      const fallbackMime = fileName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'image/jpeg';
      filePayload = await imageSourceToBase64(source, fallbackMime);
      if (!filePayload) {
        return {
          ok: false,
          error:
            'Không thể đọc tệp báo giá. Vui lòng chọn lại file PDF, ảnh chụp (JPG/PNG/WEBP) hoặc Excel/CSV.',
        };
      }
    }

    const requestBody: Record<string, unknown> = spreadsheetText
      ? { fileName, spreadsheetText }
      : { fileName, filePayload };

    // Bước 1: Ưu tiên gọi backend API (/api/extract-quotation trên AI Studio hoặc Vercel Serverless)
    const backend = await tryBackendExtractEndpoint(
      '/api/extract-quotation',
      requestBody
    );

    let rawData: Record<string, unknown> | undefined;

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
          text: `Nội dung bảng tính Excel/CSV (${fileName}):\n${spreadsheetText}`,
        });
      }
      parts.push({ text: QUOTATION_VISION_PROMPT });

      const direct = await callGeminiVisionDirectRest({
        apiKey,
        parts,
        responseSchema: QUOTATION_REST_RESPONSE_SCHEMA,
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
