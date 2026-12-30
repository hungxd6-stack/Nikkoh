import jsQR from 'jsqr';
import {
  countExtractedCccdFields,
  normalizeCccdDateToVN,
  sanitizeExtractedCccdData,
  type ExtractedCccdData,
} from './cccdOcr';
import {
  blobToCccdBitmap,
  cropImageData,
  drawBitmapToImageData,
  findCccdContentBounds,
  imageDataToCanvas,
  scaleImageData,
  sourceToCccdBlob,
  type CccdRect,
} from './cccdImage';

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

async function detectWithBarcodeDetector(
  source: ImageBitmap | HTMLCanvasElement
): Promise<string | null> {
  const Detector = (
    globalThis as typeof globalThis & {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (
          image: ImageBitmap | HTMLCanvasElement
        ) => Promise<Array<{ rawValue?: string }>>;
      };
    }
  ).BarcodeDetector;
  if (!Detector) return null;
  try {
    const detector = new Detector({ formats: ['qr_code'] });
    const codes = await detector.detect(source);
    for (const code of codes) {
      if (code.rawValue && parseCccdQrPayload(code.rawValue)) return code.rawValue;
    }
  } catch {
    return null;
  }
  return null;
}

function detectWithJsQr(image: ImageData): string | null {
  const result = jsQR(image.data, image.width, image.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data ?? null;
}

function rotateImageData(image: ImageData, rotationDeg: number): ImageData {
  if (rotationDeg === 0) return image;
  const swap = rotationDeg === 90 || rotationDeg === 270;
  const width = swap ? image.height : image.width;
  const height = swap ? image.width : image.height;
  const source = imageDataToCanvas(image);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return image;
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(source, -image.width / 2, -image.height / 2);
  return ctx.getImageData(0, 0, width, height);
}

function cornerRects(bounds: CccdRect): CccdRect[] {
  const w = Math.max(24, Math.round(bounds.width * 0.48));
  const h = Math.max(24, Math.round(bounds.height * 0.48));
  return [
    { x: bounds.x, y: bounds.y, width: w, height: h },
    { x: bounds.x + bounds.width - w, y: bounds.y, width: w, height: h },
    { x: bounds.x, y: bounds.y + bounds.height - h, width: w, height: h },
    {
      x: bounds.x + bounds.width - w,
      y: bounds.y + bounds.height - h,
      width: w,
      height: h,
    },
  ];
}

async function decodeQrFromImageData(image: ImageData): Promise<ExtractedCccdData | null> {
  const parsedNative = parseCccdQrPayload(
    await detectWithBarcodeDetector(imageDataToCanvas(image))
  );
  if (parsedNative) return parsedNative;
  return parseCccdQrPayload(detectWithJsQr(image));
}

export async function decodeCccdQrFromImageSource(
  src?: File | Blob | string | null
): Promise<ExtractedCccdData | null> {
  if (typeof document === 'undefined') return null;
  const blob = await sourceToCccdBlob(src);
  if (!blob) return null;
  const bitmap = await blobToCccdBitmap(blob);
  if (!bitmap) return null;

  try {
    const native = await detectWithBarcodeDetector(bitmap);
    const nativeParsed = parseCccdQrPayload(native);
    if (nativeParsed) return nativeParsed;

    const working = drawBitmapToImageData(bitmap, 2000);
    if (!working) return null;
    const bounds = findCccdContentBounds(working);
    const candidates: ImageData[] = [
      working,
      scaleImageData(cropImageData(working, bounds), 980),
      ...cornerRects(bounds).map((rect) =>
        scaleImageData(cropImageData(working, rect), 720)
      ),
    ];

    for (const candidate of candidates) {
      const parsed = await decodeQrFromImageData(candidate);
      if (parsed) return parsed;
    }

    for (const rotation of [90, 270, 180]) {
      const rotated = rotateImageData(working, rotation);
      const rotatedBounds = findCccdContentBounds(rotated);
      const parsed = await decodeQrFromImageData(
        scaleImageData(cropImageData(rotated, rotatedBounds), 980)
      );
      if (parsed) return parsed;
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
  primary: ExtractedCccdData | null,
  secondary: ExtractedCccdData | null
): ExtractedCccdData {
  return sanitizeExtractedCccdData({
    fullName: primary?.fullName || secondary?.fullName || '',
    idNumber: primary?.idNumber || secondary?.idNumber || '',
    dateOfBirth: primary?.dateOfBirth || secondary?.dateOfBirth || '',
    permanentAddress: primary?.permanentAddress || secondary?.permanentAddress || '',
    issueDate: primary?.issueDate || secondary?.issueDate || '',
    issuePlace: secondary?.issuePlace || primary?.issuePlace || '',
  });
}

export function emptyCccdData(): ExtractedCccdData {
  return { ...EMPTY_CCCD };
}

export function cccdReadCount(data: ExtractedCccdData): number {
  return countExtractedCccdFields(data);
}
