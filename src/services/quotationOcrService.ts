import {
  parseQuotationWithGeminiVision,
  QuotationVisionParseResult,
} from '../utils/aiDocumentParser';

export type QuotationOcrResult = QuotationVisionParseResult;

/**
 * Đọc báo giá tự động (PDF / Ảnh chụp / Excel / Base64 / URL Supabase Storage)
 * bằng Gemini Vision (`gemini-2.5-flash`, tự động dự phòng `gemini-2.5-pro`).
 * Hoạt động ổn định 100% trên cả Google AI Studio lẫn Vercel.
 */
export async function extractQuotationFromFile(
  file: File | string,
  optionalFileName?: string
): Promise<QuotationOcrResult> {
  return parseQuotationWithGeminiVision(file, optionalFileName);
}
