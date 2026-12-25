import type { DailyReportCameraCone } from '../types/nikkoh';

export type CameraViewCone = DailyReportCameraCone;

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface ImageDrawRect {
  offsetX: number;
  offsetY: number;
  drawWidth: number;
  drawHeight: number;
}

export interface ConeTriangleGeometry {
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  length: number;
  angleRad: number;
  fovDegrees: number;
}

export const DEFAULT_CAMERA_CONE_FOV_DEG = 45;
export const MIN_CONE_DRAG_DISTANCE_PX = 8;
export const CAMERA_CONE_APEX_DOT_RADIUS = 4;

export const CAMERA_CONE_GRADIENT_STOPS = [
  { offset: 0, color: 'rgba(220, 38, 38, 0.92)' },
  { offset: 0.5, color: 'rgba(220, 38, 38, 0.35)' },
  { offset: 1, color: 'rgba(191, 219, 254, 0.05)' },
] as const;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Tính khung hình ảnh fit `object-contain` bên trong vùng Canvas để tọa độ vuốt khớp tuyệt đối 1:1 với mặt bằng.
 */
export function computeContainedImageRect(
  containerWidth: number,
  containerHeight: number,
  imageWidth: number,
  imageHeight: number
): ImageDrawRect {
  if (
    containerWidth <= 0 ||
    containerHeight <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return {
      offsetX: 0,
      offsetY: 0,
      drawWidth: Math.max(0, containerWidth),
      drawHeight: Math.max(0, containerHeight),
    };
  }

  const containerRatio = containerWidth / containerHeight;
  const imageRatio = imageWidth / imageHeight;

  if (imageRatio > containerRatio) {
    const drawWidth = containerWidth;
    const drawHeight = containerWidth / imageRatio;
    return {
      offsetX: 0,
      offsetY: (containerHeight - drawHeight) / 2,
      drawWidth,
      drawHeight,
    };
  }

  const drawHeight = containerHeight;
  const drawWidth = containerHeight * imageRatio;
  return {
    offsetX: (containerWidth - drawWidth) / 2,
    offsetY: 0,
    drawWidth,
    drawHeight,
  };
}

/**
 * Chuyển đổi tọa độ pixel trên Canvas sang tọa độ chuẩn hóa (0..1) bên trong vùng ảnh mặt bằng.
 */
export function canvasPointToNormalizedImagePoint(
  canvasX: number,
  canvasY: number,
  rect: ImageDrawRect
): NormalizedPoint {
  if (rect.drawWidth <= 0 || rect.drawHeight <= 0) {
    return { x: 0.5, y: 0.5 };
  }
  return {
    x: clamp01((canvasX - rect.offsetX) / rect.drawWidth),
    y: clamp01((canvasY - rect.offsetY) / rect.drawHeight),
  };
}

/**
 * Chuyển ngược tọa độ chuẩn hóa (0..1) về tọa độ pixel trên Canvas hoặc ảnh xuất PDF.
 */
export function normalizedImagePointToCanvasPoint(
  pt: NormalizedPoint,
  rect: ImageDrawRect
): { x: number; y: number } {
  return {
    x: rect.offsetX + clamp01(pt.x) * rect.drawWidth,
    y: rect.offsetY + clamp01(pt.y) * rect.drawHeight,
  };
}

/**
 * Kiểm tra khoảng cách kéo chuột / vuốt ngón tay có đủ dài để tạo nón hướng nhìn hay không.
 */
export function isValidConeDrag(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minDistancePx = MIN_CONE_DRAG_DISTANCE_PX
): boolean {
  return Math.hypot(x2 - x1, y2 - y1) >= minDistancePx;
}

/**
 * Tính tọa độ 3 đỉnh của tam giác cân hướng nhìn camera (đỉnh nhọn tại (x1, y1),
 * chiều cao L theo hướng θ = atan2(y2 - y1, x2 - x1), góc mở ở đỉnh `fovDegrees` ≈ 45°).
 */
export function computeCameraViewConeGeometry(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  fovDegrees = DEFAULT_CAMERA_CONE_FOV_DEG
): ConeTriangleGeometry {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  const angleRad = Math.atan2(dy, dx);
  const clampedFov = Math.max(10, Math.min(120, Number(fovDegrees) || DEFAULT_CAMERA_CONE_FOV_DEG));
  const halfAngleRad = ((clampedFov / 2) * Math.PI) / 180;
  const halfBase = length * Math.tan(halfAngleRad);

  const perpX = -Math.sin(angleRad);
  const perpY = Math.cos(angleRad);

  return {
    originX: x1,
    originY: y1,
    targetX: x2,
    targetY: y2,
    leftX: x2 + perpX * halfBase,
    leftY: y2 + perpY * halfBase,
    rightX: x2 - perpX * halfBase,
    rightY: y2 - perpY * halfBase,
    length,
    angleRad,
    fovDegrees: clampedFov,
  };
}

/**
 * Vẽ trực tiếp hình tam giác nón hướng nhìn camera (CanvasLinearGradient + chấm tròn đỏ 4px tại đỉnh) lên HTML5 Canvas.
 */
export function drawCameraViewCone(
  ctx: CanvasRenderingContext2D,
  geom: ConeTriangleGeometry,
  dotRadiusPx = CAMERA_CONE_APEX_DOT_RADIUS
): void {
  if (geom.length > 0.5) {
    const gradient = ctx.createLinearGradient(
      geom.originX,
      geom.originY,
      geom.targetX,
      geom.targetY
    );
    for (const stop of CAMERA_CONE_GRADIENT_STOPS) {
      gradient.addColorStop(stop.offset, stop.color);
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(geom.originX, geom.originY);
    ctx.lineTo(geom.leftX, geom.leftY);
    ctx.lineTo(geom.rightX, geom.rightY);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.restore();
  }

  // Chấm tròn đỏ định vị chính xác điểm đứng chụp ngay tại đỉnh nhọn (x1, y1)
  ctx.save();
  ctx.beginPath();
  ctx.arc(geom.originX, geom.originY, Math.max(2, dotRadiusPx), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(220, 38, 38, 0.96)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, dotRadiusPx * 0.3);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.stroke();
  ctx.restore();
}

export function appendCameraViewCone(
  cones: CameraViewCone[],
  newCone: CameraViewCone
): CameraViewCone[] {
  return [...(Array.isArray(cones) ? cones : []), newCone];
}

export function removeLastCameraViewCone(cones: CameraViewCone[]): CameraViewCone[] {
  if (!Array.isArray(cones) || cones.length === 0) return [];
  return cones.slice(0, -1);
}

export function clearAllCameraViewCones(): CameraViewCone[] {
  return [];
}

/**
 * Xuất ảnh mặt bằng đã gắn toàn bộ nón hướng nhìn camera dưới dạng Data URL (JPEG)
 * để hiển thị ngay trong Xem trước PDF và đóng gói vào file PDF Daily Report.
 */
export function renderAnnotatedFloorplanDataUrl(
  image: HTMLImageElement,
  cones: CameraViewCone[],
  maxWidth = 960,
  quality = 0.86
): string | null {
  if (typeof document === 'undefined') return null;
  const naturalW = image.naturalWidth || image.width;
  const naturalH = image.naturalHeight || image.height;
  if (!naturalW || !naturalH) return null;

  const scale = naturalW > maxWidth ? maxWidth / naturalW : 1;
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(image, 0, 0, targetW, targetH);

  const imageRect: ImageDrawRect = {
    offsetX: 0,
    offsetY: 0,
    drawWidth: targetW,
    drawHeight: targetH,
  };
  // Tỉ lệ kích thước chấm tròn đỏ (4px tương ứng khung hiển thị ~320px) để lên PDF sắc nét, đồng nhất
  const dotRadius = Math.max(
    CAMERA_CONE_APEX_DOT_RADIUS,
    Math.round((CAMERA_CONE_APEX_DOT_RADIUS * Math.min(targetW, targetH)) / 240)
  );

  for (const cone of cones) {
    const p1 = normalizedImagePointToCanvasPoint(cone.origin, imageRect);
    const p2 = normalizedImagePointToCanvasPoint(cone.target, imageRect);
    const geom = computeCameraViewConeGeometry(
      p1.x,
      p1.y,
      p2.x,
      p2.y,
      cone.fovDegrees ?? DEFAULT_CAMERA_CONE_FOV_DEG
    );
    drawCameraViewCone(ctx, geom, dotRadius);
  }

  try {
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}

/**
 * Chuyển ảnh Data URL (đã gắn nón hướng nhìn) thành đối tượng File để tải lên Supabase Storage khi lưu báo cáo.
 */
export function dataUrlToImageFile(dataUrl: string, fileName: string): File | null {
  if (!dataUrl.startsWith('data:image/')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64$/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName, {
      type: mimeType,
      lastModified: Date.now(),
    });
  } catch {
    return null;
  }
}
