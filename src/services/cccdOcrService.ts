import {
  CccdVisionParseResult,
  parseCccdWithGeminiVision,
} from '../utils/aiDocumentParser';
import {
  cccdReadCount,
  extractCccdFromQrImages,
  mergeCccdReads,
} from '../utils/cccdQr';
import { sanitizeExtractedCccdData } from '../utils/cccdOcr';

export type CccdOcrResult = CccdVisionParseResult;

const QR_READ_FAILED_MESSAGE =
  'Chưa đọc được mã QR trên ảnh CCCD. Hãy chụp rõ mặt có mã QR rồi thử lại, hoặc nhập tay.';

/**
 * Đọc dữ liệu từ ảnh CCCD.
 * Ưu tiên mã QR trên thẻ gắn chip / thẻ Căn cước, rồi mới bổ sung bằng AI nếu máy chủ đọc ảnh sẵn sàng.
 */
export async function extractCccdFromImages(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<CccdOcrResult> {
  const qrData = await extractCccdFromQrImages(params);
  if (qrData && cccdReadCount(qrData) >= 4) {
    return {
      ok: true,
      data: qrData,
      filledCount: cccdReadCount(qrData),
      extractedCount: cccdReadCount(qrData),
    };
  }

  const vision = await parseCccdWithGeminiVision(params);
  const merged = mergeCccdReads(qrData, vision.ok ? vision.data ?? null : null);
  const filledCount = cccdReadCount(merged);

  if (filledCount > 0) {
    return {
      ok: true,
      data: sanitizeExtractedCccdData(merged),
      filledCount,
      extractedCount: filledCount,
    };
  }

  if (qrData) {
    return {
      ok: true,
      data: qrData,
      filledCount: cccdReadCount(qrData),
      extractedCount: cccdReadCount(qrData),
    };
  }

  return {
    ok: false,
    error: vision.error && !/VITE_GEMINI_API_KEY|GEMINI_API_KEY/i.test(vision.error)
      ? vision.error
      : QR_READ_FAILED_MESSAGE,
  };
}
