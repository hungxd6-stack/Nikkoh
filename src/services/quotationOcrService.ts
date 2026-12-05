import * as XLSX from 'xlsx';
import {
  countExtractedQuotationFields,
  ExtractedQuotationData,
  sanitizeExtractedQuotationData,
} from '../utils/quotationOcr';

export interface QuotationOcrResult {
  ok: boolean;
  data?: ExtractedQuotationData;
  extractedCount?: number;
  error?: string;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = raw.indexOf(',');
      resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp báo giá.'));
    reader.readAsDataURL(file);
  });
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
    const csv = XLSX.utils.sheet_to_csv(sheet, { FS: '\t', RS: '\n', blankrows: false });
    if (csv.trim()) {
      sections.push(`--- Sheet: ${sheetName} ---\n${csv.trim()}`);
    }
  }
  return sections.join('\n\n').slice(0, 60000);
}

/**
 * Gửi file báo giá (PDF / Ảnh chụp / Excel) lên backend `/api/extract-quotation` (Gemini Vision)
 * để tự động trích xuất thông tin đối tác, bảng hạng mục, VAT và tài khoản ngân hàng.
 */
export async function extractQuotationFromFile(file: File): Promise<QuotationOcrResult> {
  try {
    let body: Record<string, unknown>;
    if (isSpreadsheetFile(file)) {
      const spreadsheetText = await spreadsheetToText(file);
      if (!spreadsheetText.trim()) {
        return {
          ok: false,
          error: 'File Excel/CSV báo giá trống hoặc không đọc được dữ liệu.',
        };
      }
      body = { fileName: file.name, spreadsheetText };
    } else {
      const mimeType =
        file.type && (file.type.startsWith('image/') || file.type === 'application/pdf')
          ? file.type
          : file.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : 'image/jpeg';
      const data = await fileToBase64(file);
      body = {
        fileName: file.name,
        filePayload: { mimeType, data },
      };
    }

    const res = await fetch('/api/extract-quotation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      data?: Record<string, unknown>;
      error?: string;
    } | null;

    if (!res.ok || !json?.ok || !json.data) {
      return {
        ok: false,
        error:
          json?.error ||
          'AI chưa thể đọc file báo giá này. Bạn vẫn có thể giữ file đính kèm và nhập tay các trường bên dưới.',
      };
    }

    const sanitized = sanitizeExtractedQuotationData(json.data);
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
