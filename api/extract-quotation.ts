import { GoogleGenAI, Type } from '@google/genai';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
}

interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  json(payload: unknown): void;
  setHeader(name: string, value: string): void;
  end(): void;
}

const GEMINI_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
] as const;

const MISSING_GEMINI_KEY_MESSAGE =
  'Chưa cấu hình VITE_GEMINI_API_KEY trên Vercel Settings — Vui lòng thêm biến môi trường hoặc nhập tay';

const QUOTATION_VISION_PROMPT = [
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

function parseJsonResponse(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      return JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body =
      typeof req.body === 'string'
        ? (JSON.parse(req.body) as Record<string, unknown>)
        : ((req.body ?? {}) as Record<string, unknown>);

    const { filePayload, spreadsheetText, fileName } = body as {
      filePayload?: { mimeType?: string; data?: string };
      spreadsheetText?: string;
      fileName?: string;
    };

    const hasBinaryFile =
      filePayload &&
      typeof filePayload.mimeType === 'string' &&
      typeof filePayload.data === 'string' &&
      /^(image\/(jpeg|jpg|png|webp|gif|heic|heif)|application\/pdf)$/i.test(
        filePayload.mimeType.trim()
      ) &&
      filePayload.data.replace(/^data:[^;]+;base64,/i, '').trim().length >= 16;

    const cleanSheetText =
      typeof spreadsheetText === 'string' ? spreadsheetText.trim().slice(0, 80000) : '';

    if (!hasBinaryFile && cleanSheetText.length < 4) {
      res.status(400).json({
        ok: false,
        error:
          'Vui lòng tải lên tệp báo giá hợp lệ (PDF, Ảnh chụp JPG/PNG/WEBP, hoặc Excel/CSV).',
      });
      return;
    }

    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      ''
    ).trim();

    if (!apiKey) {
      res.status(503).json({
        ok: false,
        code: 'MISSING_API_KEY',
        error: MISSING_GEMINI_KEY_MESSAGE,
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    if (hasBinaryFile && filePayload) {
      parts.push({
        text: `Tệp báo giá đính kèm (${typeof fileName === 'string' ? fileName : 'bao-gia'}):`,
      });
      parts.push({
        inlineData: {
          mimeType: filePayload.mimeType!.trim(),
          data: filePayload.data!.replace(/^data:[^;]+;base64,/i, '').trim(),
        },
      });
    }

    if (cleanSheetText) {
      parts.push({
        text: `Nội dung bảng tính Excel/CSV (${typeof fileName === 'string' ? fileName : 'bao-gia.xlsx'}):\n${cleanSheetText}`,
      });
    }

    parts.push({ text: QUOTATION_VISION_PROMPT });

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
    let lastErr: unknown;
    for (let i = 0; i < GEMINI_VISION_MODELS.length; i++) {
      const model = GEMINI_VISION_MODELS[i];
      try {
        response = await ai.models.generateContent({
          model,
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            ...(/^gemini-2\.5-flash/i.test(model)
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {}),
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                partnerName: { type: Type.STRING },
                contactName: { type: Type.STRING },
                address: { type: Type.STRING },
                taxCodeOrId: { type: Type.STRING },
                phone: { type: Type.STRING },
                email: { type: Type.STRING },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      quantity: { type: Type.NUMBER },
                      unit: { type: Type.STRING },
                      unitPrice: { type: Type.NUMBER },
                      totalAmount: { type: Type.NUMBER },
                    },
                  },
                },
                preTaxAmount: { type: Type.NUMBER },
                vatPercent: { type: Type.NUMBER },
                vatAmount: { type: Type.NUMBER },
                totalAmount: { type: Type.NUMBER },
                bankAccountNumber: { type: Type.STRING },
                bankName: { type: Type.STRING },
                bankAccountHolder: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
            },
          },
        });
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : '';
        const status = (err as { status?: number })?.status;
        if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
          throw err;
        }
        if (i === GEMINI_VISION_MODELS.length - 1) {
          throw lastErr;
        }
      }
    }

    const parsed = parseJsonResponse(response?.text ?? '{}');

    res.status(200).json({
      ok: true,
      data: parsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Lỗi không xác định khi đọc báo giá bằng AI.';
    const status = (err as { status?: number })?.status;
    if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
      res.status(status === 403 ? 403 : 400).json({
        ok: false,
        error:
          'Khóa Gemini API chưa hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại trên Vercel Settings.',
      });
      return;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(message)) {
      res.status(429).json({
        ok: false,
        error: 'Hệ thống AI tạm quá tải hạn mức. Vui lòng thử lại sau vài giây hoặc nhập tay.',
      });
      return;
    }
    res.status(500).json({
      ok: false,
      error: `Không thể đọc file báo giá lúc này: ${message}`,
    });
  }
}
