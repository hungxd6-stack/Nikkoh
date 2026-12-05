import {
  countExtractedCccdFields,
  ExtractedCccdData,
  sanitizeExtractedCccdData,
} from '../utils/cccdOcr';

export interface CccdOcrResult {
  ok: boolean;
  data?: ExtractedCccdData;
  filledCount?: number;
  extractedCount?: number;
  error?: string;
}

interface InlineImagePayload {
  mimeType: string;
  data: string;
}

function blobToBase64Payload(blob: Blob): Promise<InlineImagePayload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const data = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      const mimeType =
        blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
      resolve({ mimeType, data });
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu hình ảnh.'));
    reader.readAsDataURL(blob);
  });
}

async function resolveImageSourceToPayload(
  source?: File | string | null
): Promise<InlineImagePayload | null> {
  if (!source) return null;
  if (source instanceof File) {
    return blobToBase64Payload(source);
  }
  const url = source.trim();
  if (!url) return null;

  // Already data URI
  const dataMatch = url.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (dataMatch) {
    return { mimeType: dataMatch[1], data: dataMatch[2] };
  }

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    return blobToBase64Payload(blob);
  } catch {
    return null;
  }
}

/**
 * Gửi ảnh CCCD mặt trước & mặt sau sang endpoint backend `/api/extract-cccd` (Gemini Vision `gemini-2.5-flash`).
 */
export async function extractCccdFromImages(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<CccdOcrResult> {
  try {
    const [frontImage, backImage] = await Promise.all([
      resolveImageSourceToPayload(params.frontFile || params.frontUrl),
      resolveImageSourceToPayload(params.backFile || params.backUrl),
    ]);

    if (!frontImage && !backImage) {
      return {
        ok: false,
        error:
          'Không thể đọc tệp ảnh CCCD. Vui lòng tải lại ảnh CCCD mặt trước hoặc mặt sau.',
      };
    }

    const response = await fetch('/api/extract-cccd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        frontImage: frontImage ?? undefined,
        backImage: backImage ?? undefined,
      }),
    });

    const json = (await response.json().catch(() => null)) as {
      ok?: boolean;
      data?: Partial<Record<keyof ExtractedCccdData, unknown>>;
      error?: string;
    } | null;

    if (!response.ok || !json?.ok || !json.data) {
      return {
        ok: false,
        error:
          json?.error ||
          'Không thể nhận diện thông tin từ ảnh CCCD. Vui lòng nhập tay hoặc tải ảnh rõ nét hơn.',
      };
    }

    const sanitized = sanitizeExtractedCccdData(json.data);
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
