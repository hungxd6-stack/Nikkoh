import jsQR from 'jsqr';
import {
  countExtractedCccdFields,
  normalizeCccdDateToVN,
  sanitizeExtractedCccdData,
  type ExtractedCccdData,
} from './cccdOcr';

const EMPTY_CCCD: ExtractedCccdData = {
  fullName: '',
  idNumber: '',
  dateOfBirth: '',
  permanentAddress: '',
  issueDate: '',
  issuePlace: '',
};

function compactCccdDate(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 8) return normalizeCccdDateToVN(raw);
  return normalizeCccdDateToVN(`${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`);
}

/**
 * QR CCCD gắn chip / thẻ Căn cước:
 * Số định danh|CMND cũ|Họ tên|ddMMyyyy|Nam/Nữ|Nơi cư trú hoặc quê quán|Ngày cấp ddMMyyyy
 */
export function parseCccdQrPayload(raw: string | undefined | null): ExtractedCccdData | null {
  const text = (raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!text.includes('|')) return null;
  const parts = text.split('|').map((part) => part.trim());
  if (parts.length < 7) return null;

  const idNumber = parts[0].replace(/\D/g, '');
  if (idNumber.length !== 12) return null;

  const parsed = sanitizeExtractedCccdData({
    idNumber,
    fullName: parts[2],
    dateOfBirth: compactCccdDate(parts[3]),
    permanentAddress: parts[5],
    issueDate: compactCccdDate(parts[6]),
    issuePlace: '',
  });

  if (!parsed.idNumber || !parsed.fullName) return null;
  return parsed;
}

async function sourceToBlob(src?: File | Blob | string | null): Promise<Blob | null> {
  if (!src) return null;
  if (typeof Blob !== 'undefined' && src instanceof Blob) {
    return src.size > 0 ? src : null;
  }
  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  try {
    const res = await fetch(trimmed);
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

async function blobToImageBitmap(blob: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

function drawBitmap(
  bitmap: ImageBitmap,
  scale: number,
  rotationDeg: number
): ImageData | null {
  const swap = rotationDeg === 90 || rotationDeg === 270;
  const width = Math.max(1, Math.round((swap ? bitmap.height : bitmap.width) * scale));
  const height = Math.max(1, Math.round((swap ? bitmap.width : bitmap.height) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(bitmap, (-bitmap.width * scale) / 2, (-bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
  return ctx.getImageData(0, 0, width, height);
}

async function detectWithBarcodeDetector(bitmap: ImageBitmap): Promise<string | null> {
  const Detector = (
    globalThis as typeof globalThis & {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (image: ImageBitmap) => Promise<Array<{ rawValue?: string }>>;
      };
    }
  ).BarcodeDetector;
  if (!Detector) return null;
  try {
    const detector = new Detector({ formats: ['qr_code'] });
    const codes = await detector.detect(bitmap);
    for (const code of codes) {
      if (code.rawValue && parseCccdQrPayload(code.rawValue)) return code.rawValue;
    }
  } catch {
    return null;
  }
  return null;
}

function detectWithJsQr(image: ImageData): string | null {
  const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
  return result?.data ?? null;
}

export async function decodeCccdQrFromImageSource(
  src?: File | Blob | string | null
): Promise<ExtractedCccdData | null> {
  if (typeof document === 'undefined') return null;
  const blob = await sourceToBlob(src);
  if (!blob) return null;
  const bitmap = await blobToImageBitmap(blob);
  if (!bitmap) return null;

  try {
    const native = await detectWithBarcodeDetector(bitmap);
    const nativeParsed = parseCccdQrPayload(native);
    if (nativeParsed) return nativeParsed;

    const scales = [1, 1.6, 0.7];
    const rotations = [0, 90, 270, 180];
    for (const rotation of rotations) {
      for (const scale of scales) {
        const image = drawBitmap(bitmap, scale, rotation);
        if (!image) continue;
        const parsed = parseCccdQrPayload(detectWithJsQr(image));
        if (parsed) return parsed;
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

export async function extractCccdFromQrImages(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<ExtractedCccdData | null> {
  const sources = [
    params.backFile || params.backUrl,
    params.frontFile || params.frontUrl,
  ];
  for (const source of sources) {
    const parsed = await decodeCccdQrFromImageSource(source);
    if (parsed) return parsed;
  }
  return null;
}

export function mergeCccdReads(
  qr: ExtractedCccdData | null,
  vision: ExtractedCccdData | null
): ExtractedCccdData {
  return sanitizeExtractedCccdData({
    fullName: qr?.fullName || vision?.fullName || '',
    idNumber: qr?.idNumber || vision?.idNumber || '',
    dateOfBirth: qr?.dateOfBirth || vision?.dateOfBirth || '',
    permanentAddress: qr?.permanentAddress || vision?.permanentAddress || '',
    issueDate: qr?.issueDate || vision?.issueDate || '',
    issuePlace: vision?.issuePlace || qr?.issuePlace || '',
  });
}

export function emptyCccdData(): ExtractedCccdData {
  return { ...EMPTY_CCCD };
}

export function cccdReadCount(data: ExtractedCccdData): number {
  return countExtractedCccdFields(data);
}
