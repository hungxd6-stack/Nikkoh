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

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com';
const ACTIVE_MODELS_CACHE_TTL_MS = 30 * 60 * 1000;
const GEMINI_FALLBACK_SEED_MODELS = [
  'gemini-4-carbon',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

let cachedActiveModels: { keyTag: string; models: string[]; fetchedAt: number } | null = null;

function scoreActiveGeminiModel(id: string): number {
  const lower = id.toLowerCase();
  let s = 0;
  if (lower.includes('gemini-4-carbon')) s += 10_000;
  else if (lower.includes('carbon')) s += 9_000;
  const m = lower.match(/^gemini-(\d+)(?:\.(\d+))?/);
  s += m ? Number(m[1]) * 1000 + Number(m[2] || 0) * 100 : 3400;
  if (lower.includes('flash')) s += 400;
  else if (lower.includes('gemini')) s += 200;
  if (lower.includes('latest') || lower.includes('hydrogen')) s += 120;
  if (lower.includes('preview') || lower.includes('exp')) s -= 15;
  return s;
}

function extractSuggestedModelFromError(errorMsg: string, failedModel?: string): string | null {
  if (!errorMsg) return null;
  const failedLower = (failedModel || '').toLowerCase();
  const pref = errorMsg.match(
    /(?:use|try|switch to|migrate to|replace with)\s+models\/([a-zA-Z0-9._-]+)/i
  );
  if (pref?.[1]) {
    const c = pref[1].replace(/[.,;:!?)'"]+$/, '').trim();
    if (c && c.toLowerCase() !== failedLower) return c;
  }
  const all = Array.from(errorMsg.matchAll(/models\/([a-zA-Z0-9._-]+)/gi));
  for (let i = all.length - 1; i >= 0; i--) {
    const c = (all[i][1] || '').replace(/[.,;:!?)'"]+$/, '').trim();
    if (c && /^gemini-/i.test(c) && c.toLowerCase() !== failedLower) return c;
  }
  return null;
}

async function getActiveGeminiModels(apiKey: string): Promise<string[]> {
  const cleanKey = (apiKey || '').trim();
  const keyTag = cleanKey.slice(-8) || 'default';
  const now = Date.now();
  if (
    cachedActiveModels &&
    cachedActiveModels.keyTag === keyTag &&
    now - cachedActiveModels.fetchedAt < ACTIVE_MODELS_CACHE_TTL_MS
  ) {
    return cachedActiveModels.models;
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(
      `${GEMINI_API_BASE_URL}/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`,
      { method: 'GET', signal: controller.signal }
    );
    if (res.ok) {
      const payload = (await res.json().catch(() => null)) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      } | null;
      const excludedRe =
        /embedding|imagen|veo|aqa|tts|transcribe|audio|live|lyria|robotics|computer-use|vision|bison|gecko|learnlm|gemma|nano|deep-research|exp-0/i;
      const valid = (payload?.models ?? [])
        .filter((m) => {
          if (!Array.isArray(m.supportedGenerationMethods) || !m.supportedGenerationMethods.includes('generateContent')) return false;
          const name = (m.name || '').replace(/^models\//i, '').trim();
          return /^gemini/i.test(name) && !excludedRe.test(name);
        })
        .map((m) => (m.name || '').replace(/^models\//i, '').trim());
      const modern = valid.filter((n) => {
        const vm = n.toLowerCase().match(/^gemini-(\d+)/);
        return !vm || Number(vm[1]) >= 3;
      });
      const list = Array.from(
        new Set((modern.length > 0 ? modern : valid).sort((a, b) => scoreActiveGeminiModel(b) - scoreActiveGeminiModel(a)))
      );
      if (list.length > 0) {
        cachedActiveModels = { keyTag, models: list, fetchedAt: now };
        return list;
      }
    }
  } catch {
    // fallback below
  } finally {
    clearTimeout(timerId);
  }
  return [...GEMINI_FALLBACK_SEED_MODELS];
}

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
    const triedModels = new Set<string>();
    const callModel = (model: string) =>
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

    const activeModels = await getActiveGeminiModels(apiKey);
    const queue: string[] = [...activeModels.slice(0, 6)];
    const unavailableModels = new Set<string>();

    while (queue.length > 0) {
      const model = queue.shift()!;
      if (triedModels.has(model) || unavailableModels.has(model)) continue;
      triedModels.add(model);
      try {
        response = await callModel(model);
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : '';
        const status = (err as { status?: number })?.status;
        if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
          throw err;
        }
        if (status === 404 || /NOT_FOUND|no longer available|is not found/i.test(msg)) {
          unavailableModels.add(model);
          const suggested = extractSuggestedModelFromError(msg, model);
          if (suggested && !triedModels.has(suggested) && !unavailableModels.has(suggested)) {
            queue.unshift(suggested);
          }
        }
      }
    }

    if (!response) {
      throw lastErr ?? new Error('Không thể kết nối các model Gemini đang hoạt động.');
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
