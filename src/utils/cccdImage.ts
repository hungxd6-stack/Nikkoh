export interface CccdRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function sourceToCccdBlob(
  src?: File | Blob | string | null
): Promise<Blob | null> {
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

export async function blobToCccdBitmap(blob: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    try {
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  }
}

export function drawBitmapToImageData(
  bitmap: ImageBitmap,
  maxSide = 1800
): ImageData | null {
  const longest = Math.max(bitmap.width, bitmap.height, 1);
  const scale = longest > maxSide ? maxSide / longest : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

function pixelLuma(data: Uint8ClampedArray, index: number): number {
  return data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
}

export function findCccdContentBounds(image: ImageData): CccdRect {
  const { width, height, data } = image;
  const sample = (x: number, y: number) => pixelLuma(data, (y * width + x) * 4);
  const corners = [
    sample(2, 2),
    sample(width - 3, 2),
    sample(2, height - 3),
    sample(width - 3, height - 3),
  ];
  const background = corners.reduce((sum, value) => sum + value, 0) / corners.length;

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  const step = Math.max(1, Math.round(Math.min(width, height) / 240));

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const luma = pixelLuma(data, idx);
      const chroma =
        Math.abs(data[idx] - data[idx + 1]) +
        Math.abs(data[idx + 1] - data[idx + 2]);
      if (Math.abs(luma - background) > 18 || chroma > 28) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { x: 0, y: 0, width, height };
  }

  const padX = Math.round((maxX - minX) * 0.06);
  const padY = Math.round((maxY - minY) * 0.06);
  const x = Math.max(0, minX - padX);
  const y = Math.max(0, minY - padY);
  const right = Math.min(width, maxX + padX);
  const bottom = Math.min(height, maxY + padY);
  const cropWidth = Math.max(1, right - x);
  const cropHeight = Math.max(1, bottom - y);

  if (cropWidth * cropHeight > width * height * 0.92) {
    return { x: 0, y: 0, width, height };
  }
  return { x, y, width: cropWidth, height: cropHeight };
}

export function cropImageData(image: ImageData, rect: CccdRect): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, rect.width);
  canvas.height = Math.max(1, rect.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return image;
  const source = document.createElement('canvas');
  source.width = image.width;
  source.height = image.height;
  const sourceCtx = source.getContext('2d');
  if (!sourceCtx) return image;
  sourceCtx.putImageData(image, 0, 0);
  ctx.drawImage(
    source,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    rect.width,
    rect.height
  );
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function scaleImageData(image: ImageData, targetMinSide: number): ImageData {
  const minSide = Math.min(image.width, image.height);
  if (minSide <= 0 || minSide >= targetMinSide) return image;
  const scale = Math.min(3.2, targetMinSide / minSide);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const source = document.createElement('canvas');
  source.width = image.width;
  source.height = image.height;
  const sourceCtx = source.getContext('2d');
  if (!sourceCtx) return image;
  sourceCtx.putImageData(image, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return image;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export function imageDataToCanvas(image: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.putImageData(image, 0, 0);
  return canvas;
}

export function enhanceCanvasForOcr(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    const luma = pixelLuma(data, i);
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  const range = Math.max(1, max - min);
  for (let i = 0; i < data.length; i += 4) {
    const luma = pixelLuma(data, i);
    const stretched = Math.max(0, Math.min(255, ((luma - min) / range) * 255));
    const contrasted = stretched < 140 ? stretched * 0.82 : Math.min(255, stretched * 1.08);
    data[i] = contrasted;
    data[i + 1] = contrasted;
    data[i + 2] = contrasted;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export async function loadCccdImageData(
  src?: File | Blob | string | null
): Promise<ImageData | null> {
  if (typeof document === 'undefined') return null;
  const blob = await sourceToCccdBlob(src);
  if (!blob) return null;
  const bitmap = await blobToCccdBitmap(blob);
  if (!bitmap) return null;
  try {
    return drawBitmapToImageData(bitmap);
  } finally {
    bitmap.close();
  }
}
