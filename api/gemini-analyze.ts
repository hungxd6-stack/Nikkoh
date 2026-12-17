import { GoogleGenAI } from '@google/genai';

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

const GEMINI_ANALYZE_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
] as const;

const ALLOWED_BINARY_MIME_RE =
  /^(application\/pdf|image\/(jpeg|jpg|png|webp|gif|heic|heif))$/i;
const SAFE_FILE_URI_RE =
  /^https:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?\/files\/[a-zA-Z0-9._-]+$/i;
const SAFE_RESOURCE_NAME_RE = /^files\/[a-zA-Z0-9._-]+$/;
const MAX_UPLOAD_BYTES = 55 * 1024 * 1024; // Cho phép tới 50MB (+ đệm an toàn)
const MAX_TEXT_CHARS = 300_000;
const FILE_ACTIVE_POLL_INTERVAL_MS = 800;
const FILE_ACTIVE_POLL_TIMEOUT_MS = 40_000;

const MISSING_KEY_MSG =
  'Chưa cấu hình GEMINI_API_KEY hoặc VITE_GEMINI_API_KEY trên máy chủ Vercel Settings.';

function resolveServerGeminiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    ''
  ).trim();
}

function parseJsonResponse(rawText: string): Record<string, unknown> {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      const parsed = JSON.parse(match[0]) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
}

function extractResourceName(
  explicitName?: string,
  fileUri?: string
): string {
  const rawName = (explicitName || '').trim().replace(/^\/+/, '');
  if (SAFE_RESOURCE_NAME_RE.test(rawName)) return rawName;
  if (fileUri && SAFE_FILE_URI_RE.test(fileUri.trim())) {
    const idx = fileUri.toLowerCase().lastIndexOf('/files/');
    if (idx >= 0) {
      const candidate = fileUri.slice(idx + 1).trim();
      if (SAFE_RESOURCE_NAME_RE.test(candidate)) return candidate;
    }
  }
  return '';
}

async function waitForGeminiFileActive(
  resourceName: string,
  apiKey: string
): Promise<{ ok: boolean; error?: string }> {
  if (!resourceName || !SAFE_RESOURCE_NAME_RE.test(resourceName)) {
    return { ok: true };
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/${resourceName}`;
  const deadline = Date.now() + FILE_ACTIVE_POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      });
      if (!res.ok) {
        if (res.status === 404) {
          return {
            ok: false,
            error: 'Tệp tạm trên Google Gemini không tồn tại hoặc đã hết hạn.',
          };
        }
        return { ok: true };
      }
      const json = (await res.json().catch(() => null)) as {
        state?: string;
        file?: { state?: string };
      } | null;
      const state = String(
        json?.file?.state ?? json?.state ?? 'ACTIVE'
      ).toUpperCase();
      if (state === 'ACTIVE') return { ok: true };
      if (state === 'FAILED') {
        return {
          ok: false,
          error:
            'Google Gemini không thể đọc tệp PDF/Ảnh này (có thể tệp bị hỏng hoặc đặt mật khẩu bảo vệ).',
        };
      }
    } catch {
      return { ok: true };
    }
    await new Promise((r) => setTimeout(r, FILE_ACTIVE_POLL_INTERVAL_MS));
  }

  return {
    ok: false,
    error:
      'Tệp PDF dung lượng lớn đang mất nhiều thời gian xử lý trên Google AI. Vui lòng thử lại sau giây lát.',
  };
}

async function deleteGeminiFileBestEffort(
  resourceName: string,
  apiKey: string
): Promise<void> {
  if (!resourceName || !SAFE_RESOURCE_NAME_RE.test(resourceName) || !apiKey) {
    return;
  }
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${resourceName}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': apiKey },
    });
  } catch {
    // Best-effort cleanup
  }
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  const apiKey = resolveServerGeminiKey();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      code: 'MISSING_API_KEY',
      error: MISSING_KEY_MSG,
    });
    return;
  }

  let cleanupResourceName = '';

  try {
    const body =
      typeof req.body === 'string'
        ? (JSON.parse(req.body) as Record<string, unknown>)
        : ((req.body ?? {}) as Record<string, unknown>);

    const action = typeof body.action === 'string' ? body.action.trim() : 'analyze';

    // Bước 1 của Giao thức Resumable Upload: Khởi tạo phiên upload trên server để KHÔNG lộ API key ra trình duyệt
    if (action === 'init-upload') {
      const fileName =
        typeof body.fileName === 'string' && body.fileName.trim()
          ? body.fileName.trim().slice(0, 200)
          : 'document.pdf';
      const mimeType =
        typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const fileSize = Number(body.fileSize) || 0;

      if (!ALLOWED_BINARY_MIME_RE.test(mimeType)) {
        res.status(400).json({
          ok: false,
          error: 'Định dạng tệp tải lên AI không hợp lệ (chỉ hỗ trợ PDF và Ảnh).',
        });
        return;
      }
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_UPLOAD_BYTES) {
        res.status(400).json({
          ok: false,
          error: 'Dung lượng tệp vượt quá giới hạn cho phép (tối đa 50MB).',
        });
        return;
      }

      const startRes = await fetch(
        'https://generativelanguage.googleapis.com/upload/v1beta/files',
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': apiKey,
            'X-Goog-Upload-Protocol': 'resumable',
            'X-Goog-Upload-Command': 'start',
            'X-Goog-Upload-Header-Content-Length': String(Math.round(fileSize)),
            'X-Goog-Upload-Header-Content-Type': mimeType,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            file: { display_name: fileName },
          }),
        }
      );

      if (!startRes.ok) {
        const errText = await startRes.text().catch(() => '');
        res.status(startRes.status >= 400 ? startRes.status : 500).json({
          ok: false,
          error: `Không thể khởi tạo phiên tải tệp lên Google AI (HTTP ${startRes.status}): ${errText.slice(0, 180)}`,
        });
        return;
      }

      const uploadUrl = startRes.headers.get('x-goog-upload-url') || '';
      if (!uploadUrl) {
        res.status(502).json({
          ok: false,
          error: 'Google Gemini File API không trả về đường dẫn upload resumable.',
        });
        return;
      }

      res.status(200).json({
        ok: true,
        uploadUrl,
      });
      return;
    }

    // Bước 2: Phân tích nội dung tài liệu (textContent từ Word/Excel, fileUri từ Gemini File API, hoặc filePayload inline)
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const textContent =
      typeof body.textContent === 'string'
        ? body.textContent.trim().slice(0, MAX_TEXT_CHARS)
        : '';
    const fileUri = typeof body.fileUri === 'string' ? body.fileUri.trim() : '';
    const mimeType =
      typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 200)
        : 'document';
    const fileResourceNameInput =
      typeof body.fileResourceName === 'string' ? body.fileResourceName.trim() : '';
    const responseSchema =
      body.responseSchema &&
      typeof body.responseSchema === 'object' &&
      !Array.isArray(body.responseSchema)
        ? (body.responseSchema as Record<string, unknown>)
        : undefined;
    const filePayload = body.filePayload as
      | { mimeType?: string; data?: string }
      | undefined;

    if (!prompt || prompt.length < 3) {
      res.status(400).json({
        ok: false,
        error: 'Thiếu yêu cầu phân tích (prompt) hợp lệ.',
      });
      return;
    }

    const hasFileUri = Boolean(fileUri);
    if (hasFileUri) {
      if (!SAFE_FILE_URI_RE.test(fileUri)) {
        res.status(400).json({
          ok: false,
          error: 'Đường dẫn fileUri không hợp lệ.',
        });
        return;
      }
      if (!ALLOWED_BINARY_MIME_RE.test(mimeType)) {
        res.status(400).json({
          ok: false,
          error: 'Loại tệp mimeType không được hỗ trợ.',
        });
        return;
      }
      cleanupResourceName = extractResourceName(fileResourceNameInput, fileUri);
    }

    const cleanInlineData =
      filePayload && typeof filePayload.data === 'string'
        ? filePayload.data.replace(/^data:[^;]+;base64,/i, '').trim()
        : '';
    const inlineMime =
      filePayload && typeof filePayload.mimeType === 'string'
        ? filePayload.mimeType.trim().toLowerCase()
        : '';
    const hasInlineFile =
      !hasFileUri &&
      Boolean(inlineMime) &&
      ALLOWED_BINARY_MIME_RE.test(inlineMime) &&
      cleanInlineData.length >= 16 &&
      cleanInlineData.length <= 20 * 1024 * 1024;

    if (!hasFileUri && !hasInlineFile && textContent.length < 3) {
      res.status(400).json({
        ok: false,
        error: 'Vui lòng cung cấp textContent, fileUri hoặc filePayload hợp lệ.',
      });
      return;
    }

    // Chờ file trên Google File API chuyển sang trạng thái ACTIVE
    if (hasFileUri && cleanupResourceName) {
      const ready = await waitForGeminiFileActive(cleanupResourceName, apiKey);
      if (!ready.ok) {
        res.status(422).json({
          ok: false,
          error: ready.error || 'Tệp chưa sẵn sàng trên Google AI.',
        });
        return;
      }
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
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { mimeType: string; fileUri: string } }
    > = [];

    if (hasFileUri) {
      parts.push({ text: `Tài liệu đính kèm cần đọc 100% nội dung (${fileName}):` });
      parts.push({
        fileData: {
          mimeType,
          fileUri,
        },
      });
    } else if (hasInlineFile) {
      parts.push({ text: `Tệp chứng từ đính kèm (${fileName}):` });
      parts.push({
        inlineData: {
          mimeType: inlineMime,
          data: cleanInlineData,
        },
      });
    }

    if (textContent) {
      parts.push({
        text: `Nội dung văn bản / bảng tính (${fileName}):\n${textContent}`,
      });
    }

    parts.push({ text: prompt });

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
    let modelUsed = GEMINI_ANALYZE_MODELS[0] as string;
    let lastErr: unknown;

    // Ưu tiên chuẩn: gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-3.8-flash
    // Khi gặp 503 (UNAVAILABLE / high demand) hoặc 429: lập tức chuyển sang chuỗi dự phòng
    // gemini-2.5-flash-lite -> gemini-2.5-flash -> gemini-3.8-flash và tự động thử lại tối đa 3 vòng.
    const isTransientOverload = (status?: number, msg = ''): boolean =>
      status === 503 ||
      status === 429 ||
      /503|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|temporarily unavailable/i.test(
        msg
      );

    const MAX_RETRY_ROUNDS = 3;
    let modelOrder: string[] = [...GEMINI_ANALYZE_MODELS];

    outerLoop: for (let round = 1; round <= MAX_RETRY_ROUNDS; round++) {
      let sawTransientOverload = false;

      for (let i = 0; i < modelOrder.length; i++) {
        const model = modelOrder[i];
        modelUsed = model;
        try {
          const config: Record<string, unknown> = {
            responseMimeType: 'application/json',
            temperature: 0.1,
          };
          if (/^gemini-2\.5-flash/i.test(model)) {
            config.thinkingConfig = { thinkingBudget: 0 };
          }
          if (responseSchema) {
            config.responseSchema = responseSchema;
          }
          response = await ai.models.generateContent({
            model,
            contents: { parts },
            config: config as never,
          });
          break outerLoop;
        } catch (err) {
          lastErr = err;
          const status = (err as { status?: number })?.status;
          const msg = err instanceof Error ? err.message : '';
          if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
            throw err;
          }
          if (isTransientOverload(status, msg)) {
            sawTransientOverload = true;
            // Chuyển ngay sang model dự phòng tiếp theo không chờ đợi
            continue;
          }
          // Lỗi 404 model không khả dụng hoặc lỗi khác -> thử model kế tiếp
          continue;
        }
      }

      if (!sawTransientOverload || round >= MAX_RETRY_ROUNDS) {
        throw lastErr;
      }

      // Vòng retry sau khi gặp 503/429: ưu tiên nhảy ngay vào gemini-2.5-flash-lite -> gemini-2.5-flash -> gemini-3.8-flash
      modelOrder = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash'];
      await new Promise((r) => setTimeout(r, 650 * round));
    }

    const parsed = parseJsonResponse(response?.text ?? '{}');
    if (Object.keys(parsed).length === 0) {
      res.status(422).json({
        ok: false,
        error:
          'AI chưa trích xuất được dữ liệu JSON hợp lệ từ tệp này. Vui lòng thử lại hoặc kiểm tra độ rõ nét của file.',
      });
      return;
    }

    res.status(200).json({
      ok: true,
      data: parsed,
      modelUsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Lỗi không xác định khi phân tích tài liệu bằng AI.';
    const status = (err as { status?: number })?.status;
    if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
      res.status(status === 403 ? 403 : 400).json({
        ok: false,
        error:
          'Khóa Gemini API chưa hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại trong Vercel Settings.',
      });
      return;
    }
    if (
      status === 503 ||
      /503|UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(message)
    ) {
      res.status(503).json({
        ok: false,
        code: 'AI_OVERLOADED',
        error:
          'Máy chủ Gemini đang tạm quá tải (503 UNAVAILABLE) sau 3 lần tự động thử lại các model dự phòng. Tệp đã được lưu giữ — vui lòng bấm "Quét & Huấn luyện AI" sau ít giây.',
      });
      return;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(message)) {
      res.status(429).json({
        ok: false,
        code: 'AI_RATE_LIMITED',
        error: 'Hệ thống AI tạm quá tải hạn mức (429). Vui lòng thử lại sau vài giây.',
      });
      return;
    }
    res.status(500).json({
      ok: false,
      error: `Không thể phân tích tài liệu lúc này: ${message}`,
    });
  } finally {
    if (cleanupResourceName) {
      void deleteGeminiFileBestEffort(cleanupResourceName, apiKey);
    }
  }
}
