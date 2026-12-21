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

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com';
const ACTIVE_MODELS_CACHE_TTL_MS = 30 * 60 * 1000; // Cache 30 phút

const GEMINI_FALLBACK_SEED_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-4-carbon',
] as const;

let cachedActiveModels: { keyTag: string; models: string[]; fetchedAt: number } | null = null;

function scoreActiveGeminiModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  let score = 0;

  // Ưu tiên hàng đầu các model dòng flash-lite và flash để tiết kiệm chi phí & tốc độ tối đa
  if (lower.includes('flash-lite')) score += 30_000;
  else if (lower.includes('flash')) score += 20_000;
  else if (lower.includes('hydrogen')) score += 10_000;
  // Xếp gemini-4-carbon và pro xuống cuối cùng (chỉ dùng fallback khi toàn bộ model flash không khả dụng)
  else if (lower.includes('gemini-4-carbon') || lower.includes('carbon')) score += 200;
  else if (lower.includes('pro')) score += 100;
  else score += 5_000;

  const verMatch = lower.match(/^gemini-(\d+)(?:\.(\d+))?/);
  const major = verMatch ? Number(verMatch[1]) : 0;
  const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;

  score += major > 0 ? major * 100 + minor * 10 : 340;
  if (lower.includes('latest')) score += 25;
  if (lower.includes('preview') || lower.includes('exp')) score -= 15;
  return score;
}

function extractSuggestedModelFromError(
  errorMsg: string,
  failedModel?: string
): string | null {
  if (!errorMsg) return null;
  const failedLower = (failedModel || '').toLowerCase();

  const preferredMatch = errorMsg.match(
    /(?:use|try|switch to|migrate to|replace with)\s+models\/([a-zA-Z0-9._-]+)/i
  );
  if (preferredMatch?.[1]) {
    const candidate = preferredMatch[1].replace(/[.,;:!?)'"]+$/, '').trim();
    if (candidate && candidate.toLowerCase() !== failedLower) {
      return candidate;
    }
  }

  const allMatches = Array.from(errorMsg.matchAll(/models\/([a-zA-Z0-9._-]+)/gi));
  for (let i = allMatches.length - 1; i >= 0; i--) {
    const candidate = (allMatches[i][1] || '').replace(/[.,;:!?)'"]+$/, '').trim();
    if (
      candidate &&
      /^gemini-/i.test(candidate) &&
      candidate.toLowerCase() !== failedLower
    ) {
      return candidate;
    }
  }
  return null;
}

function promoteActiveGeminiModel(modelName: string, apiKey: string): void {
  const clean = (modelName || '').replace(/^models\//i, '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  // Không đẩy dòng carbon/pro lên trên flash trong cache 30 phút để tránh đội chi phí các lần gọi sau
  const isFlashFamily = lower.includes('flash');
  const keyTag = (apiKey || '').trim().slice(-8) || 'default';
  const existing = cachedActiveModels?.models ?? [...GEMINI_FALLBACK_SEED_MODELS];
  const merged = isFlashFamily
    ? [clean, ...existing.filter((m) => m !== clean)]
    : [...existing.filter((m) => m !== clean), clean].sort(
        (a, b) => scoreActiveGeminiModel(b) - scoreActiveGeminiModel(a)
      );
  cachedActiveModels = {
    keyTag,
    models: merged,
    fetchedAt: Date.now(),
  };
}

export async function getActiveGeminiModels(
  apiKey: string,
  options?: { forceRefresh?: boolean; excludeModels?: Set<string> }
): Promise<string[]> {
  const cleanKey = (apiKey || '').trim();
  const keyTag = cleanKey.slice(-8) || 'default';
  const now = Date.now();

  let liveModels: string[] | null =
    !options?.forceRefresh &&
    cachedActiveModels &&
    cachedActiveModels.keyTag === keyTag &&
    now - cachedActiveModels.fetchedAt < ACTIVE_MODELS_CACHE_TTL_MS
      ? cachedActiveModels.models
      : null;

  if (!liveModels && cleanKey) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), 10_000);
    try {
      const url = `${GEMINI_API_BASE_URL}/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`;
      const res = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          models?: Array<{
            name?: string;
            supportedGenerationMethods?: string[];
          }>;
        } | null;

        const excludedKeywordRe =
          /embedding|imagen|veo|aqa|tts|transcribe|audio|live|lyria|robotics|computer-use|vision|bison|gecko|learnlm|gemma|nano|deep-research|exp-0/i;

        const validItems = (payload?.models ?? [])
          .filter((m) => {
            const methods = Array.isArray(m.supportedGenerationMethods)
              ? m.supportedGenerationMethods
              : [];
            if (!methods.includes('generateContent')) return false;
            const rawName = (m.name || '').replace(/^models\//i, '').trim();
            if (!/^gemini/i.test(rawName)) return false;
            if (excludedKeywordRe.test(rawName)) return false;
            return true;
          })
          .map((m) => (m.name || '').replace(/^models\//i, '').trim());

        const modernItems = validItems.filter((name) => {
          const lowerName = name.toLowerCase();
          const vm = lowerName.match(/^gemini-(\d+)/);
          return !vm || Number(vm[1]) >= 3 || (Number(vm[1]) >= 2 && lowerName.includes('flash'));
        });

        const chosen = (modernItems.length > 0 ? modernItems : validItems).sort(
          (a, b) => scoreActiveGeminiModel(b) - scoreActiveGeminiModel(a)
        );

        const unique = Array.from(new Set(chosen));
        if (unique.length > 0) {
          liveModels = unique;
          cachedActiveModels = { keyTag, models: unique, fetchedAt: now };
        }
      }
    } catch {
      // Dùng danh sách dự phòng khi gọi /v1beta/models gặp lỗi mạng
    } finally {
      clearTimeout(timerId);
    }
  }

  const finalList =
    liveModels && liveModels.length > 0 ? liveModels : [...GEMINI_FALLBACK_SEED_MODELS];
  return finalList.filter((m) => !options?.excludeModels?.has(m));
}

const ALLOWED_BINARY_MIME_RE =
  /^(application\/pdf|image\/(jpeg|jpg|png|webp|gif|heic|heif))$/i;
const SAFE_FILE_URI_RE =
  /^https:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?\/files\/[a-zA-Z0-9._-]+$/i;
const SAFE_RESOURCE_NAME_RE = /^files\/[a-zA-Z0-9._-]+$/;
const MAX_UPLOAD_BYTES = 55 * 1024 * 1024; // Cho phép tới 50MB (+ đệm an toàn)
const MAX_INLINE_BASE64_CHARS = 22 * 1024 * 1024; // Đủ chứa mọi tệp PDF/Ảnh < 12MB (~16MB base64)
const MAX_TEXT_CHARS = 300_000;
const FILE_ACTIVE_POLL_INTERVAL_MS = 700;
const FILE_ACTIVE_POLL_TIMEOUT_MS = 15_000; // Tối đa 15 giây chờ ACTIVE cho tệp >= 12MB
const PER_ATTEMPT_TIMEOUT_MS = 45_000; // Timeout nhanh 45 giây / lần gọi model

const GROQ_API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'llama-3.3-70b-versatile';
const GROQ_MAX_TEXT_CHARS = 95_000;

const MISSING_KEY_MSG =
  'Đang chuyển sang Bộ kiểm tra quy tắc tự động offline (0 đồng) do chưa cấu hình khóa AI miễn phí (gsk_...).';

function resolveServerGroqKey(): string {
  const candidates = [
    process.env.VITE_GROQ_API_KEY,
    process.env.GROQ_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.VITE_GEMINI_API_KEY,
  ];
  for (const raw of candidates) {
    const clean = (raw || '').trim();
    if (clean.startsWith('gsk_')) return clean;
  }
  return '';
}

function resolveServerGeminiKey(): string {
  const key = (
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    ''
  ).trim();
  // Tránh gửi khóa Groq (gsk_...) sang máy chủ Google Gemini
  if (key.startsWith('gsk_')) return '';
  return key;
}

function sliceTextForGroq(rawText: string): string {
  const clean = (rawText || '').trim();
  if (clean.length <= GROQ_MAX_TEXT_CHARS) return clean;
  const head = clean.slice(0, 75_000);
  const tail = clean.slice(-20_000);
  return `${head}\n\n[... ĐÃ RÚT GỌN PHẦN GIỮA ĐỂ ĐẢM BẢO NGƯỠNG TOKEN ...]\n\n${tail}`;
}

async function callServerGroqJson(params: {
  prompt: string;
  textContent: string;
  fileName: string;
  groqKey: string;
}): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; status?: number }> {
  const userContent = params.textContent
    ? `Nội dung văn bản / bảng biểu (${params.fileName}):\n${sliceTextForGroq(params.textContent)}\n\n${params.prompt}`
    : `Tên tệp: ${params.fileName}\n\n${params.prompt}`;

  const bodyJson = JSON.stringify({
    model: GROQ_MODEL,
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Bạn là chuyên gia pháp lý & kế toán xây dựng Nikkoh Việt Nam. Luôn trả về DUY NHẤT 1 đối tượng JSON hợp lệ khớp đúng yêu cầu trong prompt, không kèm giải thích ngoài JSON.',
      },
      {
        role: 'user',
        content: userContent,
      },
    ],
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PER_ATTEMPT_TIMEOUT_MS);
    try {
      const res = await fetch(GROQ_API_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.groqKey}`,
          'Content-Type': 'application/json',
        },
        body: bodyJson,
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (attempt === 0 && (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504)) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        return {
          ok: false,
          status: res.status,
          error: `Groq HTTP ${res.status}: ${errText.slice(0, 200)}`,
        };
      }

      const payload = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const rawContent = payload?.choices?.[0]?.message?.content ?? '';
      const parsed = parseJsonResponse(rawContent);
      if (Object.keys(parsed).length === 0) {
        return { ok: false, status: 422, error: 'Groq chưa trả về JSON hợp lệ.' };
      }
      return { ok: true, data: parsed };
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      return {
        ok: false,
        status: 500,
        error: err instanceof Error ? err.message : 'Lỗi kết nối Groq API.',
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: 500, error: 'Không thể kết nối Groq API.' };
}

function buildServerOfflineRuleFallback(
  textContent: string,
  fileName: string
): Record<string, unknown> {
  const spellingErrors: Array<Record<string, string>> = [];
  const formatErrors: Array<Record<string, string>> = [];
  const mismatchErrors: Array<Record<string, string>> = [];
  const unfavorableClauses: Array<Record<string, string>> = [];

  const lines = (textContent || '').split(/\r?\n/);
  let currentSection = 'Nội dung tài liệu';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] || '';
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const secMatch = trimmed.match(/^(?:ĐIỀU|Điều|ARTICLE|Article|BÊN|Bên)\s+[\dIVXA-B]+[:.\s–-]?.{0,50}/);
    if (secMatch) currentSection = secMatch[0].trim();

    if (/\.{3,}|_{3,}|\{\{[^}]+\}\}/.test(trimmed) && spellingErrors.length < 30) {
      spellingErrors.push({
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 220),
        exactErrorPhrase: (trimmed.match(/\.{3,}|_{3,}|\{\{[^}]+\}\}/) || ['...'])[0],
        suggestedReplacement: 'Điền đầy đủ thông tin thật vào chỗ trống trước khi phát hành / ký kết.',
        suggestion: 'Phát hiện chỗ trống / dấu chấm chưa được điền hoàn chỉnh (Kiểm tra quy tắc offline).',
        riskLevel: 'MEDIUM',
      });
    }

    if (/[\u0300-\u036f]/.test(raw) && spellingErrors.length < 40) {
      spellingErrors.push({
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 200),
        exactErrorPhrase: trimmed.slice(0, 80),
        suggestedReplacement: trimmed.normalize('NFC'),
        suggestion: 'Phát hiện ký tự tiếng Việt tách dấu (Unicode NFD) — nên chuẩn hóa về NFC.',
        riskLevel: 'LOW',
      });
    }
  }

  return {
    spellingErrors,
    formatErrors,
    mismatchErrors,
    unfavorableClauses,
    offlineFallback: true,
    summary: `Đã chạy Bộ kiểm tra quy tắc tự động offline (0 đồng) cho "${fileName}" — phát hiện ${
      spellingErrors.length + formatErrors.length + mismatchErrors.length + unfavorableClauses.length
    } cảnh báo cơ bản. Gắn khóa Groq miễn phí (gsk_...) để AI phân tích chuyên sâu 4 lớp.`,
  };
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
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(5000, Math.max(1000, deadline - Date.now()))
    );
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        signal: controller.signal,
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
      if (Date.now() >= deadline) break;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, FILE_ACTIVE_POLL_INTERVAL_MS));
  }

  return {
    ok: false,
    error:
      'Quá 15 giây chờ trạng thái ACTIVE trên Google File API cho tệp dung lượng lớn (>= 12MB). Vui lòng tách nhỏ tệp dưới 12MB để xử lý trong 4–7 giây.',
  };
}

async function withPerAttemptTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  modelName: string
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(
        `Model ${modelName} hết thời gian chờ phản hồi (${Math.round(timeoutMs / 1000)} giây).`
      ) as Error & { code?: string; status?: number };
      err.code = 'AI_TIMEOUT';
      err.status = 504;
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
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

  const groqKey = resolveServerGroqKey();
  const apiKey = resolveServerGeminiKey();
  if (!groqKey && !apiKey) {
    const rawBody =
      typeof req.body === 'string'
        ? (() => {
            try {
              return JSON.parse(req.body) as Record<string, unknown>;
            } catch {
              return {};
            }
          })()
        : ((req.body ?? {}) as Record<string, unknown>);
    const action = typeof rawBody.action === 'string' ? rawBody.action.trim() : 'analyze';
    if (action === 'init-upload') {
      res.status(200).json({
        ok: false,
        code: 'MISSING_API_KEY',
        offlineFallback: true,
        error: MISSING_KEY_MSG,
      });
      return;
    }
    const textContent =
      typeof rawBody.textContent === 'string' ? rawBody.textContent.trim().slice(0, MAX_TEXT_CHARS) : '';
    const fileName =
      typeof rawBody.fileName === 'string' && rawBody.fileName.trim()
        ? rawBody.fileName.trim().slice(0, 200)
        : 'document';
    res.status(200).json({
      ok: true,
      data: buildServerOfflineRuleFallback(textContent, fileName),
      modelUsed: 'offline-rule-engine',
      offlineFallback: true,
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
      cleanInlineData.length <= MAX_INLINE_BASE64_CHARS;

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

    // LỚP 1 (ƯU TIÊN 0 ĐỒNG): Nếu có khóa Groq miễn phí (gsk_...) và có textContent -> Gọi Groq Llama-3.3-70B ngay
    if (groqKey && textContent.length >= 3) {
      const groqRes = await callServerGroqJson({
        prompt,
        textContent,
        fileName,
        groqKey,
      });
      if (groqRes.ok && groqRes.data) {
        res.status(200).json({
          ok: true,
          data: groqRes.data,
          modelUsed: GROQ_MODEL,
          provider: 'groq-free',
        });
        return;
      }
      // Nếu không có Gemini key dự phòng -> trả về Lớp 2 offline rule engine (HTTP 200, không báo lỗi 402)
      if (!apiKey) {
        res.status(200).json({
          ok: true,
          data: buildServerOfflineRuleFallback(textContent, fileName),
          modelUsed: 'offline-rule-engine',
          offlineFallback: true,
        });
        return;
      }
    }

    // Nếu không có Gemini key (chỉ có Groq key nhưng đầu vào là ảnh/PDF scan không text) -> fallback offline nhẹ nhàng
    if (!apiKey) {
      res.status(200).json({
        ok: true,
        data: buildServerOfflineRuleFallback(textContent, fileName),
        modelUsed: 'offline-rule-engine',
        offlineFallback: true,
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
    const activeModels = await getActiveGeminiModels(apiKey);
    let modelUsed = activeModels[0] ?? GEMINI_FALLBACK_SEED_MODELS[0];
    let lastErr: unknown;

    // Tự động lấy danh sách model sống qua getActiveGeminiModels(apiKey) (cache 30 phút).
    // Timeout mỗi lần gọi model: 45 giây.
    // - Lỗi 404 có gợi ý `models/<tên_mới>`: tách lấy tên model mới và gọi lại ngay lập tức!
    // - Lỗi 503/429/timeout: lập tức chuyển sang model kế tiếp trong danh sách sống.
    const isTransientFailure = (status?: number, code?: string, msg = ''): boolean =>
      status === 503 ||
      status === 504 ||
      status === 429 ||
      code === 'AI_TIMEOUT' ||
      /503|504|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|temporarily unavailable|hết thời gian chờ|timeout/i.test(
        msg
      );

    const isNotFoundFailure = (status?: number, msg = ''): boolean =>
      status === 404 || /NOT_FOUND|no longer available|is not found/i.test(msg);

    const invokeModel = async (model: string) => {
      const config: Record<string, unknown> = {
        responseMimeType: 'application/json',
        temperature: 0.1,
      };
      if (responseSchema) {
        config.responseSchema = responseSchema;
      }
      return withPerAttemptTimeout(
        ai.models.generateContent({
          model,
          contents: { parts },
          config: config as never,
        }),
        PER_ATTEMPT_TIMEOUT_MS,
        model
      );
    };

    const RATE_LIMIT_RETRY_DELAYS_MS = [3000, 6000, 9000] as const;
    const unavailableModels = new Set<string>();
    const candidatePool: string[] = [...activeModels];
    let candidateIdx = 0;
    let transientRetriesUsed = 0;
    let nonTransientAttempts = 0;

    while (candidatePool.length > 0) {
      // Lọc bỏ các model đã xác nhận 404 NOT_FOUND
      const livePool = candidatePool.filter((m) => !unavailableModels.has(m));
      if (livePool.length === 0) break;

      const model = livePool[candidateIdx % livePool.length];
      modelUsed = model;

      try {
        response = await invokeModel(model);
        promoteActiveGeminiModel(model, apiKey);
        break;
      } catch (err) {
        lastErr = err;
        const status = (err as { status?: number })?.status;
        const code = (err as { code?: string })?.code;
        const msg = err instanceof Error ? err.message : '';
        if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
          throw err;
        }
        if (isNotFoundFailure(status, msg)) {
          unavailableModels.add(model);
          const suggested = extractSuggestedModelFromError(msg, model);
          if (suggested && !unavailableModels.has(suggested) && !candidatePool.includes(suggested)) {
            promoteActiveGeminiModel(suggested, apiKey);
            candidatePool.unshift(suggested);
            candidateIdx = 0;
          }
          continue;
        }
        if (isTransientFailure(status, code, msg)) {
          if (transientRetriesUsed >= RATE_LIMIT_RETRY_DELAYS_MS.length) {
            break;
          }
          const delayMs = RATE_LIMIT_RETRY_DELAYS_MS[transientRetriesUsed];
          transientRetriesUsed += 1;
          await new Promise((r) => setTimeout(r, delayMs));
          candidateIdx += 1;
          continue;
        }
        nonTransientAttempts += 1;
        if (nonTransientAttempts >= Math.min(3, livePool.length)) {
          break;
        }
        candidateIdx += 1;
      }
    }

    if (!response) {
      throw lastErr ?? new Error('Không nhận được phản hồi từ các model Gemini đang hoạt động.');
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
    const code = (err as { code?: string })?.code;
    if (
      status === 402 ||
      status === 400 ||
      status === 403 ||
      /402|billing|payment|API_KEY_INVALID|PERMISSION_DENIED/i.test(message)
    ) {
      const rawBody =
        typeof req.body === 'string'
          ? (() => {
              try {
                return JSON.parse(req.body) as Record<string, unknown>;
              } catch {
                return {};
              }
            })()
          : ((req.body ?? {}) as Record<string, unknown>);
      const textContent =
        typeof rawBody.textContent === 'string'
          ? rawBody.textContent.trim().slice(0, MAX_TEXT_CHARS)
          : '';
      const fileName =
        typeof rawBody.fileName === 'string' && rawBody.fileName.trim()
          ? rawBody.fileName.trim().slice(0, 200)
          : 'document';
      // KHÔNG bao giờ trả lỗi đỏ 402 / đòi nạp tiền — chuyển thẳng sang Lớp 2 offline 0 đồng
      res.status(200).json({
        ok: true,
        data: buildServerOfflineRuleFallback(textContent, fileName),
        modelUsed: 'offline-rule-engine',
        offlineFallback: true,
      });
      return;
    }
    if (status === 504 || code === 'AI_TIMEOUT' || /hết thời gian chờ|timeout/i.test(message)) {
      res.status(504).json({
        ok: false,
        code: 'AI_TIMEOUT',
        error:
          'Hết thời gian chờ AI phản hồi (45 giây/model) sau khi đã tự động thử qua các model dự phòng. Tệp vẫn được lưu giữ — vui lòng bấm "Quét lại" hoặc "Quét & Huấn luyện AI".',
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
          'Máy chủ Gemini đang tạm quá tải (503 UNAVAILABLE) sau khi tự động thử lại các model dự phòng. Tệp đã được lưu giữ — vui lòng bấm "Quét & Huấn luyện AI" sau ít giây.',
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
