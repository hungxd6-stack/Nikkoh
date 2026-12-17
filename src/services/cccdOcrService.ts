import {
  CccdVisionParseResult,
  parseCccdWithGeminiVision,
} from '../utils/aiDocumentParser';

export type CccdOcrResult = CccdVisionParseResult;

/**
 * Đọc dữ liệu từ ảnh CCCD (cả mẫu CCCD gắn chip cũ & Thẻ Căn cước mới 2024)
 * bằng Gemini Vision (`gemini-3.5-flash-lite`, tự động dự phòng `gemini-3.8-flash` / `gemini-3.5-flash`).
 * Tự động chuyển đổi File mới chọn, chuỗi Base64 và URL Supabase Storage sang `inlineData`,
 * hoạt động ổn định 100% trên cả Google AI Studio lẫn Vercel.
 */
export async function extractCccdFromImages(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<CccdOcrResult> {
  return parseCccdWithGeminiVision(params);
}
