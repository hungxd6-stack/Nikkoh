import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ImagePayloadInput {
  mimeType: string;
  data: string;
}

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

async function generateWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      if (attempt < maxAttempts && (status === 429 || (status && status >= 500))) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '18mb' }));

  app.post('/api/extract-cccd', async (req, res) => {
    try {
      const { frontImage, backImage } = (req.body ?? {}) as {
        frontImage?: unknown;
        backImage?: unknown;
      };

      const hasFront = isValidImagePayload(frontImage);
      const hasBack = isValidImagePayload(backImage);

      if (!hasFront && !hasBack) {
        return res.status(400).json({
          ok: false,
          error: 'Vui lòng tải lên ít nhất 1 ảnh CCCD mặt trước hoặc mặt sau hợp lệ.',
        });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          ok: false,
          error:
            'Chưa cấu hình khóa Gemini API trên máy chủ (Settings > Secrets). Vui lòng nhập tay thông tin CCCD.',
        });
      }

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (hasFront) {
        parts.push({ text: 'Ảnh CCCD mặt trước (Front of Vietnamese Citizen ID Card):' });
        parts.push({
          inlineData: {
            mimeType: frontImage.mimeType.trim(),
            data: normalizeBase64(frontImage.data),
          },
        });
      }

      if (hasBack) {
        parts.push({ text: 'Ảnh CCCD mặt sau (Back of Vietnamese Citizen ID Card):' });
        parts.push({
          inlineData: {
            mimeType: backImage.mimeType.trim(),
            data: normalizeBase64(backImage.data),
          },
        });
      }

      parts.push({
        text: [
          'Hãy trích xuất chính xác thông tin từ ảnh Căn cước công dân (CCCD) Việt Nam gắn chip hoặc thẻ Căn cước mới.',
          'Trả về JSON đúng schema gồm 6 trường:',
          '1. fullName: Họ và tên IN HOA có dấu chuẩn tiếng Việt (ví dụ: NGUYỄN VĂN NAM).',
          '2. idNumber: Số CCCD / Định danh cá nhân gồm đúng 12 chữ số (chỉ gồm chữ số 0-9, không khoảng trắng).',
          '3. dateOfBirth: Ngày sinh định dạng dd/mm/yyyy (ví dụ: 15/08/1988).',
          '4. permanentAddress: Địa chỉ Nơi thường trú đầy đủ theo mặt trước CCCD (hoặc mặt sau đối với mẫu thẻ Căn cước 2024).',
          '5. issueDate: Ngày cấp CCCD đọc từ mặt sau định dạng dd/mm/yyyy (ví dụ: 12/05/2021).',
          '6. issuePlace: Nơi cấp CCCD đọc từ mặt sau (ví dụ: Cục Cảnh sát quản lý hành chính về trật tự xã hội hoặc Bộ Công an).',
          'QUY TẮC BẮT BUỘC: Nếu ảnh bị mờ, lóa, che khuất hoặc thiếu mặt trước/sau khiến không đọc chắc chắn trường nào thì trả về chuỗi rỗng "" cho trường đó. Tuyệt đối KHÔNG bịa hoặc đoán thông tin.',
        ].join('\n'),
      });

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                fullName: {
                  type: Type.STRING,
                  description: 'Họ và tên in hoa có dấu tiếng Việt, hoặc "" nếu không đọc được.',
                },
                idNumber: {
                  type: Type.STRING,
                  description: 'Số CCCD 12 chữ số, hoặc "" nếu không đọc được.',
                },
                dateOfBirth: {
                  type: Type.STRING,
                  description: 'Ngày sinh định dạng dd/mm/yyyy, hoặc "" nếu không đọc được.',
                },
                permanentAddress: {
                  type: Type.STRING,
                  description: 'Địa chỉ nơi thường trú đầy đủ, hoặc "" nếu không đọc được.',
                },
                issueDate: {
                  type: Type.STRING,
                  description: 'Ngày cấp CCCD định dạng dd/mm/yyyy, hoặc "" nếu không đọc được.',
                },
                issuePlace: {
                  type: Type.STRING,
                  description: 'Nơi cấp CCCD, hoặc "" nếu không đọc được.',
                },
              },
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        const match = rawText.match(/\{[\s\S]*\}/);
        if (match) {
          parsed = JSON.parse(match[0]) as Record<string, unknown>;
        }
      }

      const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      const cleanIdDigits = str(parsed.idNumber).replace(/\D/g, '');

      return res.json({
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
        return res.status(status === 403 ? 403 : 400).json({
          ok: false,
          error:
            'Khóa Gemini API chưa hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra trong mục Settings > Secrets.',
        });
      }
      if (status === 429 || /RESOURCE_EXHAUSTED/i.test(message)) {
        return res.status(429).json({
          ok: false,
          error: 'Hệ thống AI tạm quá tải hạn mức. Vui lòng thử lại sau vài giây hoặc nhập tay.',
        });
      }
      return res.status(500).json({
        ok: false,
        error: `Không thể đọc ảnh CCCD lúc này: ${message}`,
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nikkoh ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
