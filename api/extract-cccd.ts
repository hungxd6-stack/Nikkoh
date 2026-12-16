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

interface ImagePayloadInput {
  mimeType: string;
  data: string;
}

const GEMINI_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
] as const;

const MISSING_GEMINI_KEY_MESSAGE =
  'Chưa cấu hình VITE_GEMINI_API_KEY trên Vercel Settings — Vui lòng thêm biến môi trường hoặc nhập tay';

const CCCD_VISION_PROMPT = [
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

function isValidImagePayload(input: unknown): input is ImagePayloadInput {
  if (!input || typeof input !== 'object') return false;
  const obj = input as Record<string, unknown>;
  if (typeof obj.mimeType !== 'string' || typeof obj.data !== 'string') return false;
  if (!/^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i.test(obj.mimeType.trim())) return false;
  const cleanData = obj.data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
  return cleanData.length >= 16 && cleanData.length <= 15 * 1024 * 1024;
}

function normalizeBase64(raw: string): string {
  return raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
}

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

    const { frontImage, backImage } = body;
    const hasFront = isValidImagePayload(frontImage);
    const hasBack = isValidImagePayload(backImage);

    if (!hasFront && !hasBack) {
      res.status(400).json({
        ok: false,
        error: 'Vui lòng tải lên ít nhất 1 ảnh CCCD mặt trước hoặc mặt sau hợp lệ.',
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

    if (hasFront) {
      parts.push({ text: 'Ảnh CCCD / Thẻ Căn cước MẶT TRƯỚC (Front side):' });
      parts.push({
        inlineData: {
          mimeType: frontImage.mimeType.trim(),
          data: normalizeBase64(frontImage.data),
        },
      });
    }

    if (hasBack) {
      parts.push({ text: 'Ảnh CCCD / Thẻ Căn cước MẶT SAU (Back side):' });
      parts.push({
        inlineData: {
          mimeType: backImage.mimeType.trim(),
          data: normalizeBase64(backImage.data),
        },
      });
    }

    parts.push({ text: CCCD_VISION_PROMPT });

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
    let lastErr: unknown;
    for (let i = 0; i < GEMINI_VISION_MODELS.length; i++) {
      const model = GEMINI_VISION_MODELS[i];
      try {
        const config: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              fullName: { type: Type.STRING },
              idNumber: { type: Type.STRING },
              dateOfBirth: { type: Type.STRING },
              permanentAddress: { type: Type.STRING },
              issueDate: { type: Type.STRING },
              issuePlace: { type: Type.STRING },
            },
          },
        };
        if (/^gemini-2\.5-flash/i.test(model)) {
          config.thinkingConfig = { thinkingBudget: 0 };
        }
        response = await ai.models.generateContent({
          model,
          contents: { parts },
          config: config as never,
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
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const cleanIdDigits = str(parsed.idNumber).replace(/\D/g, '');

    res.status(200).json({
      ok: true,
      data: {
        fullName: str(parsed.fullName).toLocaleUpperCase('vi-VN'),
        idNumber: cleanIdDigits.length === 12 ? cleanIdDigits : cleanIdDigits.slice(0, 12),
        dateOfBirth: str(parsed.dateOfBirth),
        permanentAddress: str(parsed.permanentAddress),
        issueDate: str(parsed.issueDate),
        issuePlace: str(parsed.issuePlace),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Lỗi không xác định khi gọi Gemini Vision.';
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
      error: `Không thể đọc ảnh CCCD lúc này: ${message}`,
    });
  }
}
