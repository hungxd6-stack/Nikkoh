import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  CCCD_VISION_PROMPT,
  GEMINI_VISION_MODELS,
  MISSING_GEMINI_KEY_MESSAGE,
  QUOTATION_VISION_PROMPT,
  parseGeminiJsonText,
} from './src/utils/aiDocumentParser';
import { normalizeCassoPayload } from './lib/cassoNormalize';
import {
  getCassoStatus,
  getRememberedWebhookTransactions,
  pullCassoTransactions,
  rememberWebhookTransactions,
  verifyCassoWebhookToken,
} from './lib/cassoClient';
import zaloNotifyHandler from './api/zalo-notify';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    ''
  ).trim();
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

async function generateWithModelFallback<T>(
  fn: (model: string) => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < GEMINI_VISION_MODELS.length; i++) {
    const model = GEMINI_VISION_MODELS[i];
    const hasFallback = i < GEMINI_VISION_MODELS.length - 1;
    try {
      return await fn(model);
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const message = err instanceof Error ? err.message : '';
      if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
        throw err;
      }
      if (hasFallback) {
        continue;
      }
      if (status === 429 || (status && status >= 500)) {
        await new Promise((r) => setTimeout(r, 600));
        return await fn(model);
      }
      throw err;
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '30mb' }));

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
          code: 'MISSING_API_KEY',
          error: MISSING_GEMINI_KEY_MESSAGE,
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

      parts.push({ text: CCCD_VISION_PROMPT });

      const response = await generateWithModelFallback((model) =>
        ai.models.generateContent({
          model,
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
                  description:
                    'Địa chỉ nơi thường trú / Nơi cư trú đầy đủ (mặt trước với CCCD cũ hoặc mặt sau với thẻ Căn cước mới), hoặc "" nếu không đọc được.',
                },
                issueDate: {
                  type: Type.STRING,
                  description: 'Ngày cấp CCCD định dạng dd/mm/yyyy ở mặt sau, hoặc "" nếu không đọc được.',
                },
                issuePlace: {
                  type: Type.STRING,
                  description:
                    'Nơi cấp ở mặt sau (Cục Cảnh sát quản lý hành chính về trật tự xã hội hoặc BỘ CÔNG AN), hoặc "" nếu không đọc được.',
                },
              },
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = parseGeminiJsonText(rawText);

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

  app.post('/api/extract-quotation', async (req, res) => {
    try {
      const { filePayload, spreadsheetText, fileName } = (req.body ?? {}) as {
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
        return res.status(400).json({
          ok: false,
          error:
            'Vui lòng tải lên tệp báo giá hợp lệ (PDF, Ảnh chụp JPG/PNG/WEBP, hoặc Excel/CSV).',
        });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          ok: false,
          code: 'MISSING_API_KEY',
          error: MISSING_GEMINI_KEY_MESSAGE,
        });
      }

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

      const response = await generateWithModelFallback((model) =>
        ai.models.generateContent({
          model,
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                partnerName: { type: Type.STRING },
                contactName: { type: Type.STRING },
                address: { type: Type.STRING },
                taxCodeOrId: { type: Type.STRING },
                phone: { type: Type.STRING },
                email: { type: Type.STRING },
                refCode: { type: Type.STRING },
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
                paymentTerms: { type: Type.STRING },
                bankAccountNumber: { type: Type.STRING },
                bankName: { type: Type.STRING },
                bankAccountHolder: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = parseGeminiJsonText(rawText);

      return res.json({
        ok: true,
        data: parsed,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi không xác định khi đọc báo giá bằng AI.';
      const status = (err as { status?: number })?.status;
      if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
        return res.status(status === 403 ? 403 : 400).json({
          ok: false,
          error:
            'Khóa Gemini API chưa hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra trong Settings > Secrets.',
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
        error: `Không thể đọc file báo giá lúc này: ${message}`,
      });
    }
  });

  app.get('/api/bank-sync', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ...getCassoStatus(),
      webhookTransactions: getRememberedWebhookTransactions(),
    });
  });

  app.post('/api/bank-sync', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        fromDate?: string;
        toDate?: string;
        forceSync?: boolean;
      };
      const result = await pullCassoTransactions({
        fromDate: body.fromDate,
        toDate: body.toDate,
        forceSync: body.forceSync !== false,
      });
      res.json({
        ok: true,
        ...getCassoStatus(),
        ...result,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không lấy được sao kê Casso.',
      });
    }
  });

  app.all('/api/zalo-notify', (req, res) => {
    void zaloNotifyHandler(req, res);
  });

  app.get('/api/casso-webhook', (_req, res) => {
    res.json({ ok: true, service: 'casso-webhook' });
  });

  app.post('/api/casso-webhook', (req, res) => {
    if (!verifyCassoWebhookToken(req.headers as Record<string, unknown>)) {
      return res.status(401).json({ error: 401, message: 'Invalid secure token' });
    }
    const transactions = normalizeCassoPayload(req.body, 'WEBHOOK');
    rememberWebhookTransactions(transactions);
    return res.json({ error: 0, success: true, received: transactions.length });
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
