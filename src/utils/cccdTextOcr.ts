import {
  countExtractedCccdFields,
  normalizeCccdDateToVN,
  sanitizeExtractedCccdData,
  type ExtractedCccdData,
} from './cccdOcr';
import {
  cropImageData,
  enhanceCanvasForOcr,
  findCccdContentBounds,
  imageDataToCanvas,
  loadCccdImageData,
  scaleImageData,
} from './cccdImage';

const TESSERACT_CDN_URL =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

interface TesseractRecognizeResult {
  data?: { text?: string };
}

interface TesseractGlobal {
  recognize: (
    image: HTMLCanvasElement | File | Blob | string,
    langs?: string
  ) => Promise<TesseractRecognizeResult>;
}

declare global {
  interface Window {
    Tesseract?: TesseractGlobal;
  }
}

let tesseractLoadPromise: Promise<TesseractGlobal> | null = null;

function loadExternalScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Không tải được bộ đọc chữ trên ảnh CCCD.'));
    };
    document.head.appendChild(script);
  });
}

async function ensureTesseractLoaded(): Promise<TesseractGlobal> {
  if (typeof window !== 'undefined' && window.Tesseract) {
    return window.Tesseract;
  }
  if (!tesseractLoadPromise) {
    tesseractLoadPromise = loadExternalScript(TESSERACT_CDN_URL).then(() => {
      if (!window.Tesseract) {
        throw new Error('Đã tải bộ đọc chữ nhưng không khởi tạo được.');
      }
      return window.Tesseract;
    });
  }
  return tesseractLoadPromise;
}

function compactDate(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    return normalizeCccdDateToVN(
      `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
    );
  }
  return normalizeCccdDateToVN(raw);
}

function mrzDateToVn(yymmdd: string): string {
  if (!/^\d{6}$/.test(yymmdd)) return '';
  const yy = Number(yymmdd.slice(0, 2));
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  const currentYy = new Date().getFullYear() % 100;
  const year = yy > currentYy ? 1900 + yy : 2000 + yy;
  return normalizeCccdDateToVN(`${dd}/${mm}/${year}`);
}

function cleanOcrLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

function looksLikeLabel(line: string): boolean {
  return /(họ và tên|full name|ngày sinh|date of birth|giới tính|sex|quốc tịch|nationality|quê quán|place of origin|nơi thường trú|nơi cư trú|place of residence|có giá trị|date of expiry|ngày cấp|date of issue|đặc điểm|personal identification)/i.test(
    line
  );
}

export function parseCccdMrzText(raw: string): Partial<ExtractedCccdData> {
  const lines = raw
    .split(/\n+/)
    .map((line) => line.replace(/[^A-Z0-9<]/gi, '').toUpperCase())
    .filter((line) => line.length >= 25);

  const result: Partial<ExtractedCccdData> = {};
  const joined = lines.join('\n');
  const idMatch = joined.match(/0\d{11}/);
  if (idMatch) result.idNumber = idMatch[0];

  const dobLine = lines.find((line) => /\d{6}\d[MF<]\d{6}/.test(line));
  if (dobLine) {
    const match = dobLine.match(/(\d{6})\d[MF<](\d{6})/);
    if (match) result.dateOfBirth = mrzDateToVn(match[1]);
  }

  const nameLine = [...lines]
    .reverse()
    .find(
      (line) =>
        /[A-Z]{2,}<<[A-Z]/.test(line) ||
        (/<{3,}/.test(line) && /[A-Z]{3,}/.test(line))
    );
  if (nameLine) {
    const name = nameLine
      .replace(/</g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (name.length >= 5) result.fullName = name;
  }

  return result;
}

export function parseCccdOcrText(raw: string): ExtractedCccdData {
  const text = (raw || '').replace(/\r/g, '\n');
  const lines = text.split('\n').map(cleanOcrLine).filter(Boolean);
  const joined = lines.join('\n');
  const mrz = parseCccdMrzText(joined);

  const labeledId =
    joined.match(/(?:Số|So|No\.?|ID)\s*[:./]?\s*(\d{12})/i)?.[1] ||
    joined.match(/\b(0\d{11})\b/)?.[1] ||
    '';

  const nameFromLabel = (() => {
    for (let i = 0; i < lines.length; i += 1) {
      if (!/(họ và tên|full name)/i.test(lines[i])) continue;
      const sameLine = lines[i]
        .replace(/.*(?:họ và tên|full name)\s*[:/]?\s*/i, '')
        .trim();
      if (sameLine && !looksLikeLabel(sameLine) && /[A-Za-zÀ-ỹ]/.test(sameLine)) {
        return sameLine;
      }
      const next = lines[i + 1] || '';
      if (next && !looksLikeLabel(next) && /[A-Za-zÀ-ỹ]/.test(next)) return next;
    }
    return '';
  })();

  const dateNear = (pattern: RegExp): string => {
    for (const line of lines) {
      if (!pattern.test(line)) continue;
      const match = line.match(/(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{8})/);
      if (match) return compactDate(match[1]);
    }
    return '';
  };

  const addressFromLabel = (() => {
    for (let i = 0; i < lines.length; i += 1) {
      if (!/(nơi thường trú|nơi cư trú|place of residence)/i.test(lines[i])) continue;
      const sameLine = lines[i]
        .replace(/.*(?:nơi thường trú|nơi cư trú|place of residence)\s*[:/]?\s*/i, '')
        .trim();
      const parts = [sameLine, lines[i + 1] || '', lines[i + 2] || ''].filter(
        (part) => part && !looksLikeLabel(part)
      );
      if (parts.length > 0) return parts.join(', ');
    }
    return '';
  })();

  const issuePlace =
    lines.find((line) => /cục cảnh sát|bộ công an|qlhc/i.test(line)) || '';

  return sanitizeExtractedCccdData({
    idNumber: labeledId || mrz.idNumber || '',
    fullName: nameFromLabel || mrz.fullName || '',
    dateOfBirth: dateNear(/ngày sinh|date of birth/i) || mrz.dateOfBirth || '',
    permanentAddress: addressFromLabel,
    issueDate: dateNear(/ngày cấp|date of issue|ngày,\s*tháng,\s*năm/i),
    issuePlace,
  });
}

async function ocrCanvas(
  canvas: HTMLCanvasElement,
  langs: string
): Promise<string> {
  const tesseract = await ensureTesseractLoaded();
  const result = await tesseract.recognize(canvas, langs);
  return (result?.data?.text || '').trim();
}

function prepareOcrCanvas(image: ImageData, minSide: number): HTMLCanvasElement {
  const bounds = findCccdContentBounds(image);
  const cropped = cropImageData(image, bounds);
  const scaled = scaleImageData(cropped, minSide);
  return enhanceCanvasForOcr(imageDataToCanvas(scaled));
}

async function ocrCccdSide(
  src: File | Blob | string | null | undefined,
  side: 'front' | 'back'
): Promise<string> {
  const image = await loadCccdImageData(src);
  if (!image) return '';
  const canvas = prepareOcrCanvas(image, 1100);
  const mainText = await ocrCanvas(canvas, 'vie+eng');
  if (side !== 'back') return mainText;

  const mrzTop = Math.round(canvas.height * 0.58);
  const mrzCanvas = document.createElement('canvas');
  mrzCanvas.width = canvas.width;
  mrzCanvas.height = Math.max(1, canvas.height - mrzTop);
  const ctx = mrzCanvas.getContext('2d');
  if (!ctx) return mainText;
  ctx.drawImage(
    canvas,
    0,
    mrzTop,
    canvas.width,
    mrzCanvas.height,
    0,
    0,
    canvas.width,
    mrzCanvas.height
  );
  const mrzText = await ocrCanvas(mrzCanvas, 'eng');
  return `${mainText}\n${mrzText}`.trim();
}

export async function extractCccdFromOcrImages(params: {
  frontFile?: File | null;
  frontUrl?: string | null;
  backFile?: File | null;
  backUrl?: string | null;
}): Promise<ExtractedCccdData | null> {
  if (typeof document === 'undefined') return null;
  try {
    const [frontText, backText] = await Promise.all([
      ocrCccdSide(params.frontFile || params.frontUrl, 'front'),
      ocrCccdSide(params.backFile || params.backUrl, 'back'),
    ]);
    const parsed = parseCccdOcrText(`${frontText}\n${backText}`);
    return countExtractedCccdFields(parsed) > 0 ? parsed : null;
  } catch {
    return null;
  }
}
