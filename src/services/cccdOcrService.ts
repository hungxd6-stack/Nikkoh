import {
  CccdVisionParseResult,
  parseCccdWithGeminiVision,
} from '../utils/aiDocumentParser';
import {
  cccdReadCount,
  extractCccdFromQrImages,
  mergeCccdReads,
} from '../utils/cccdQr';
import { extractCccdFromOcrImages } from '../utils/cccdTextOcr';
import { sanitizeExtractedCccdData } from '../utils/cccdOcr';

export type CccdOcrResult = CccdVisionParseResult;

const READ_FAILED_MESSAGE =
  'Chưa đọc được thông tin từ ảnh CCCD. Hãy chụp gần hơn, rõ mặt trước và mặt sau, rồi thử lại hoặc nhập tay.';

/**
 * Đọc dữ liệu từ ảnh CCCD.
 * Ưu tiên mã QR trên thẻ, nếu không được thì đọc chữ trên mặt trước/mặt sau.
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

  const ocrData = await extractCccdFromOcrImages(params);
  const localMerged = mergeCccdReads(qrData, ocrData);
  if (cccdReadCount(localMerged) >= 2) {
    return {
      ok: true,
      data: localMerged,
      filledCount: cccdReadCount(localMerged),
      extractedCount: cccdReadCount(localMerged),
    };
  }

  const vision = await parseCccdWithGeminiVision(params);
  const merged = mergeCccdReads(localMerged, vision.ok ? vision.data ?? null : null);
  const filledCount = cccdReadCount(merged);

  if (filledCount > 0) {
    return {
      ok: true,
      data: sanitizeExtractedCccdData(merged),
      filledCount,
      extractedCount: filledCount,
    };
  }

  return {
    ok: false,
    error:
      vision.error && !/VITE_GEMINI_API_KEY|GEMINI_API_KEY/i.test(vision.error)
        ? vision.error
        : READ_FAILED_MESSAGE,
  };
}
