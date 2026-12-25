import {
  parseQuotationWithGeminiVision,
  QuotationVisionParseResult,
  type SmartAiProgress,
} from '../utils/aiDocumentParser';

export type QuotationOcrResult = QuotationVisionParseResult;

/**
 * Đọc báo giá tự động (PDF dung lượng lớn tới 50MB / Ảnh chụp / Excel / Base64 / URL Supabase Storage)
 * qua bộ xử lý trung tâm analyzeAnyDocumentSmart -> /api/gemini-analyze (tự động chọn model sống qua getActiveGeminiModels).
 */
export async function extractQuotationFromFile(
  file: File | string,
  optionalFileName?: string,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<QuotationOcrResult> {
  return parseQuotationWithGeminiVision(file, optionalFileName, onProgress);
}
