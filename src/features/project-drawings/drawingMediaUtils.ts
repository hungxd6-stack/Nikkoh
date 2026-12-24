import { uploadFileToNikkohStorage, type StorageFolder } from '../../services/storageService';
import type { DrawingFileKind, SignatureCheckResult } from './types';

const DRAWING_STORAGE_FOLDER = 'project-drawings' as StorageFolder;

export function detectDrawingFileKind(file: File): DrawingFileKind {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    return 'pdf';
  }
  return 'image';
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Không đọc được nội dung tệp.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh bản vẽ.'));
    img.src = src;
  });
}

/**
 * Compresses image client-side so width <= 2200px (preserving crisp drawing strokes).
 */
export async function compressDrawingImageToMaxWidth(
  file: File,
  maxWidth = 2200,
  quality = 0.82
): Promise<{ file: File; width: number; height: number; dataUrl: string }> {
  const fallbackDataUrl = await fileToDataUrl(file);
  if (
    !file.type.startsWith('image/') ||
    file.type === 'image/svg+xml' ||
    typeof document === 'undefined'
  ) {
    return { file, width: 0, height: 0, dataUrl: fallbackDataUrl };
  }

  try {
    const img = await loadImageElement(fallbackDataUrl);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      return { file, width: 0, height: 0, dataUrl: fallbackDataUrl };
    }

    const scale = natW > maxWidth ? maxWidth / natW : 1;
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { file, width: natW, height: natH, dataUrl: fallbackDataUrl };
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const targetMime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(targetMime, quality);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), targetMime, quality);
    });

    if (!blob) {
      return { file, width: targetW, height: targetH, dataUrl };
    }

    const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
    const newName = file.name.replace(/\.[^.]+$/, '') + `.${ext}`;
    const compressedFile = new File([blob], newName, {
      type: targetMime,
      lastModified: Date.now(),
    });

    return {
      file: compressedFile.size < file.size || scale < 1 ? compressedFile : file,
      width: targetW,
      height: targetH,
      dataUrl,
    };
  } catch {
    return { file, width: 0, height: 0, dataUrl: fallbackDataUrl };
  }
}

export async function uploadDrawingAsset(
  file: File,
  projectId: string,
  isDemoMode: boolean,
  options?: { maxWidth?: number; quality?: number }
): Promise<{
  ok: boolean;
  url?: string;
  fileName?: string;
  mimeType: string;
  width?: number;
  height?: number;
  fileKind: DrawingFileKind;
  error?: string;
}> {
  const fileKind = detectDrawingFileKind(file);
  const maxWidth = options?.maxWidth ?? (isDemoMode ? 1400 : 2200);
  const quality = options?.quality ?? (isDemoMode ? 0.72 : 0.82);

  if (fileKind === 'pdf') {
    if (isDemoMode) {
      const objectUrl = URL.createObjectURL(file);
      return {
        ok: true,
        url: objectUrl,
        fileName: file.name,
        mimeType: file.type || 'application/pdf',
        fileKind: 'pdf',
      };
    }
    const res = await uploadFileToNikkohStorage(file, DRAWING_STORAGE_FOLDER, projectId);
    return {
      ok: res.ok,
      url: res.publicUrl,
      fileName: res.fileName ?? file.name,
      mimeType: file.type || 'application/pdf',
      fileKind: 'pdf',
      error: res.error,
    };
  }

  const compressed = await compressDrawingImageToMaxWidth(file, maxWidth, quality);

  if (isDemoMode) {
    return {
      ok: true,
      url: compressed.dataUrl,
      fileName: file.name,
      mimeType: compressed.file.type || file.type,
      width: compressed.width,
      height: compressed.height,
      fileKind: 'image',
    };
  }

  // Pass preserveTransparency: true so storageService keeps our 2200px drawing width instead of shrinking to 1400px
  const uploadRes = await uploadFileToNikkohStorage(
    compressed.file,
    DRAWING_STORAGE_FOLDER,
    projectId,
    { preserveTransparency: true }
  );

  return {
    ok: uploadRes.ok,
    url: uploadRes.publicUrl,
    fileName: uploadRes.fileName ?? file.name,
    mimeType: compressed.file.type || file.type,
    width: compressed.width,
    height: compressed.height,
    fileKind: 'image',
    error: uploadRes.error,
  };
}

/**
 * Calls existing `/api/gemini-analyze` endpoint to verify whether a hand-drawn field sketch
 * contains a visible wet-ink/handwritten signature on paper.
 */
export async function verifyWetInkSignatureWithAi(
  file: File
): Promise<SignatureCheckResult> {
  try {
    const compressed = await compressDrawingImageToMaxWidth(file, 1280, 0.78);
    const dataUrl = compressed.dataUrl;
    const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const mimeType = compressed.file.type || file.type || 'image/jpeg';

    const prompt = [
      'Bạn là kỹ sư QA/QS kiểm tra ảnh chụp BẢN VẼ TAY HIỆN TRƯỜNG trên giấy.',
      'Hãy kiểm tra kỹ xem trên tờ giấy bản vẽ tay có CHỮ KÝ TƯƠI (chữ ký viết tay bằng bút mực/bút bi của người ra bản vẽ hoặc chỉ huy trưởng) hay không.',
      'CHỈ trả về duy nhất JSON hợp lệ theo schema sau (không kèm markdown):',
      '{',
      '  "hasWetSignature": boolean,',
      '  "confidence": number (0..100),',
      '  "signerNameGuess": string (nếu đọc được tên dưới chữ ký, không thì ""),',
      '  "reason": string (giải thích ngắn gọn bằng tiếng Việt vị trí/tình trạng chữ ký)',
      '}',
    ].join('\n');

    const response = await fetch('/api/gemini-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        fileName: file.name,
        filePayload: { mimeType, data: base64Data },
      }),
    });

    if (!response.ok) {
      return {
        checked: true,
        status: 'error',
        hasWetSignature: null,
        reason: `Không gọi được dịch vụ kiểm tra AI (HTTP ${response.status}). Vui lòng kiểm tra bằng mắt và tick xác nhận bên dưới.`,
      };
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      offlineFallback?: boolean;
      data?: Record<string, unknown>;
      error?: string;
    };

    if (!payload.ok) {
      return {
        checked: true,
        status: 'error',
        hasWetSignature: null,
        reason: payload.error || 'Dịch vụ AI tạm thời không phản hồi.',
      };
    }

    if (payload.offlineFallback) {
      return {
        checked: true,
        status: 'offline_fallback',
        hasWetSignature: null,
        reason:
          'AI hình ảnh đang ở chế độ ngoại tuyến (chưa cấu hình khóa Gemini). Vui lòng kiểm tra trực tiếp chữ ký tươi trên giấy và tick xác nhận bắt buộc.',
      };
    }

    const data = payload.data ?? {};
    const hasWetSignature =
      typeof data.hasWetSignature === 'boolean' ? data.hasWetSignature : null;
    const confidence =
      typeof data.confidence === 'number' ? Math.round(data.confidence) : undefined;
    const signerNameGuess =
      typeof data.signerNameGuess === 'string' ? data.signerNameGuess.trim() : undefined;
    const reason =
      typeof data.reason === 'string' && data.reason.trim()
        ? data.reason.trim()
        : hasWetSignature
        ? 'Phát hiện nét chữ ký tay trên ảnh bản vẽ hiện trường.'
        : 'Không phát hiện thấy chữ ký tươi rõ ràng trên bản vẽ tay.';

    if (hasWetSignature === true) {
      return {
        checked: true,
        status: 'verified',
        hasWetSignature: true,
        confidence,
        signerNameGuess,
        reason,
      };
    }

    if (hasWetSignature === false) {
      return {
        checked: true,
        status: 'missing',
        hasWetSignature: false,
        confidence,
        signerNameGuess,
        reason,
      };
    }

    return {
      checked: true,
      status: 'offline_fallback',
      hasWetSignature: null,
      reason: 'Không đủ dữ liệu để AI kết luận tự động. Vui lòng tự kiểm tra chữ ký tươi trên ảnh.',
    };
  } catch {
    return {
      checked: true,
      status: 'error',
      hasWetSignature: null,
      reason: 'Mất kết nối khi kiểm tra chữ ký tươi bằng AI. Vui lòng tự đối chiếu và tick xác nhận.',
    };
  }
}

/**
 * Renders a high-clarity Red/Blue Overlay Diff onto `targetCanvas`.
 * - Unchanged lines: muted slate gray (context)
 * - Old / removed strokes: vivid Red (#dc2626)
 * - New / added strokes: vivid Blue/Cyan (#0284c7)
 */
export async function renderOverlayDiffCanvas(
  oldUrl: string,
  newUrl: string,
  targetCanvas: HTMLCanvasElement,
  threshold = 28
): Promise<{ ok: boolean; diffRatio: number; error?: string }> {
  try {
    const [oldImg, newImg] = await Promise.all([
      loadImageElement(oldUrl),
      loadImageElement(newUrl),
    ]);

    const rawW = Math.max(oldImg.naturalWidth || 1200, newImg.naturalWidth || 1200);
    const rawH = Math.max(oldImg.naturalHeight || 760, newImg.naturalHeight || 760);
    const maxRenderW = 1400;
    const scale = rawW > maxRenderW ? maxRenderW / rawW : 1;
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));

    targetCanvas.width = width;
    targetCanvas.height = height;

    const oldCanvas = document.createElement('canvas');
    oldCanvas.width = width;
    oldCanvas.height = height;
    const oldCtx = oldCanvas.getContext('2d', { willReadFrequently: true });

    const newCanvas = document.createElement('canvas');
    newCanvas.width = width;
    newCanvas.height = height;
    const newCtx = newCanvas.getContext('2d', { willReadFrequently: true });

    const outCtx = targetCanvas.getContext('2d');
    if (!oldCtx || !newCtx || !outCtx) {
      return { ok: false, diffRatio: 0, error: 'Canvas context unavailable' };
    }

    oldCtx.fillStyle = '#ffffff';
    oldCtx.fillRect(0, 0, width, height);
    oldCtx.drawImage(oldImg, 0, 0, width, height);

    newCtx.fillStyle = '#ffffff';
    newCtx.fillRect(0, 0, width, height);
    newCtx.drawImage(newImg, 0, 0, width, height);

    const oldData = oldCtx.getImageData(0, 0, width, height).data;
    const newData = newCtx.getImageData(0, 0, width, height).data;
    const outImg = outCtx.createImageData(width, height);
    const out = outImg.data;

    let changedPixels = 0;
    const totalPixels = width * height;

    for (let i = 0; i < oldData.length; i += 4) {
      const oldLum = 0.299 * oldData[i] + 0.587 * oldData[i + 1] + 0.114 * oldData[i + 2];
      const newLum = 0.299 * newData[i] + 0.587 * newData[i + 1] + 0.114 * newData[i + 2];
      const delta = oldLum - newLum;

      if (Math.abs(delta) <= threshold) {
        // Keep unchanged drawing strokes muted so changes pop vividly
        const muted = Math.round(255 - (255 - newLum) * 0.42);
        out[i] = muted;
        out[i + 1] = muted;
        out[i + 2] = muted;
        out[i + 3] = 255;
      } else if (delta > threshold) {
        // Darker in NEW image => added/new stroke => BLUE/CYAN
        out[i] = 2;
        out[i + 1] = 132;
        out[i + 2] = 199;
        out[i + 3] = 255;
        changedPixels += 1;
      } else {
        // Darker in OLD image => removed/old stroke => RED
        out[i] = 220;
        out[i + 1] = 38;
        out[i + 2] = 38;
        out[i + 3] = 255;
        changedPixels += 1;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    const diffRatio = totalPixels > 0 ? Math.round((changedPixels / totalPixels) * 1000) / 10 : 0;
    return { ok: true, diffRatio };
  } catch (err) {
    return {
      ok: false,
      diffRatio: 0,
      error: err instanceof Error ? err.message : 'CORS_OR_DECODE_ERROR',
    };
  }
}
