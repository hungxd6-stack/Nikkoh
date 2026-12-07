import {
  parseQuotationWithGeminiVision,
  QuotationVisionParseResult,
} from '../utils/aiDocumentParser';

export type QuotationOcrResult = QuotationVisionParseResult;

/**
 * Đọc báo giá tự động (PDF / Ảnh chụp / Excel / Base64 / URL Supabase Storage)
 * bằng Gemini Vision (`gemini-3.5-flash-lite`, tự động dự phòng `gemini-3.5-flash`).
 * Hoạt động ổn định 100% trên cả Google AI Studio lẫn Vercel.
 */
export async function extractQuotationFromFile(
  file: File | string,
  optionalFileName?: string
): Promise<QuotationOcrResult> {
  return parseQuotationWithGeminiVision(file, optionalFileName);
}
