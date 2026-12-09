import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  appendCameraViewCone,
  CAMERA_CONE_APEX_DOT_RADIUS,
  CameraViewCone,
  canvasPointToNormalizedImagePoint,
  computeCameraViewConeGeometry,
  computeContainedImageRect,
  DEFAULT_CAMERA_CONE_FOV_DEG,
  drawCameraViewCone,
  ImageDrawRect,
  isValidConeDrag,
  NormalizedPoint,
  normalizedImagePointToCanvasPoint,
  removeLastCameraViewCone,
  renderAnnotatedFloorplanDataUrl,
} from '../utils/cameraViewCone';

interface LocationViewConeCanvasProps {
  groupId: string;
  groupIndex: number;
  /** Ảnh mặt bằng gốc để vẽ đè nón hướng nhìn lên */
  baseImageUrl?: string;
  /** Danh sách nón hướng nhìn đã chốt trên cụm ảnh này */
  cones: CameraViewCone[];
  /** Có đánh dấu hoặc ảnh vị trí tùy chỉnh nào đang tồn tại không (dùng bật/tắt nút Xóa hết đánh dấu) */
  hasCustomLocationOverride?: boolean;
  /** Khi chốt nón mới hoặc bấm Vẽ lại hướng nhìn */
  onChangeCones: (nextCones: CameraViewCone[], bakedDataUrl: string | null) => void;
  /** Khi bấm Xóa hết đánh dấu -> khôi phục về ảnh mặt bằng gốc ban đầu */
  onClearAllMarkings: () => void;
  disabled?: boolean;
}

interface ActiveDragState {
  origin: NormalizedPoint;
  current: NormalizedPoint;
}

export const LocationViewConeCanvas: React.FC<LocationViewConeCanvasProps> = ({
  groupId,
  groupIndex,
  baseImageUrl,
  cones,
  hasCustomLocationOverride = false,
  onChangeCones,
  onClearAllMarkings,
  disabled = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const imageRectRef = useRef<ImageDrawRect>({
    offsetX: 0,
    offsetY: 0,
    drawWidth: 0,
    drawHeight: 0,
  });
  const activeDragRef = useRef<ActiveDragState | null>(null);
  const conesRef = useRef<CameraViewCone[]>(cones);
  conesRef.current = cones;

  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: 224,
  });
  const [imageVersion, setImageVersion] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  // Tải ảnh mặt bằng gốc với crossOrigin="anonymous" (fallback không CORS nếu nguồn ảnh ngoài chặn CORS)
  useEffect(() => {
    if (!baseImageUrl) {
      loadedImageRef.current = null;
      setImageVersion((v) => v + 1);
      return;
    }

    let cancelled = false;

    const loadImg = (withCors: boolean) => {
      const img = new Image();
      if (withCors && !baseImageUrl.startsWith('data:') && !baseImageUrl.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        if (cancelled) return;
        loadedImageRef.current = img;
        setImageVersion((v) => v + 1);
      };
      img.onerror = () => {
        if (cancelled) return;
        if (withCors && !baseImageUrl.startsWith('data:') && !baseImageUrl.startsWith('blob:')) {
          loadImg(false);
          return;
        }
        loadedImageRef.current = null;
        setImageVersion((v) => v + 1);
      };
      img.src = baseImageUrl;
    };

    loadImg(true);

    return () => {
      cancelled = true;
    };
  }, [baseImageUrl]);

  // Theo dõi kích thước khung chứa để Canvas luôn sắc nét đúng tỉ lệ trên PC, Tablet & Mobile
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };

    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => updateSize());
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [baseImageUrl]);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const targetPixelW = Math.round(canvasSize.width * dpr);
    const targetPixelH = Math.round(canvasSize.height * dpr);
    if (canvas.width !== targetPixelW || canvas.height !== targetPixelH) {
      canvas.width = targetPixelW;
      canvas.height = targetPixelH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, canvasSize.width, canvasSize.height);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvasSize.width, canvasSize.height);

    const img = loadedImageRef.current;
    if (img && (img.naturalWidth || img.width) > 0) {
      const rect = computeContainedImageRect(
        canvasSize.width,
        canvasSize.height,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height
      );
      imageRectRef.current = rect;
      ctx.drawImage(img, rect.offsetX, rect.offsetY, rect.drawWidth, rect.drawHeight);

      // 1. Vẽ toàn bộ nón hướng nhìn đã chốt
      for (const cone of conesRef.current) {
        const p1 = normalizedImagePointToCanvasPoint(cone.origin, rect);
        const p2 = normalizedImagePointToCanvasPoint(cone.target, rect);
        const geom = computeCameraViewConeGeometry(
          p1.x,
          p1.y,
          p2.x,
          p2.y,
          cone.fovDegrees ?? DEFAULT_CAMERA_CONE_FOV_DEG
        );
        drawCameraViewCone(ctx, geom, CAMERA_CONE_APEX_DOT_RADIUS);
      }

      // 2. Vẽ live nón hướng nhìn đang vuốt
      const drag = activeDragRef.current;
      if (drag) {
        const p1 = normalizedImagePointToCanvasPoint(drag.origin, rect);
        const p2 = normalizedImagePointToCanvasPoint(drag.current, rect);
        const geom = computeCameraViewConeGeometry(
          p1.x,
          p1.y,
          p2.x,
          p2.y,
          DEFAULT_CAMERA_CONE_FOV_DEG
        );
        drawCameraViewCone(ctx, geom, CAMERA_CONE_APEX_DOT_RADIUS);
      }
    } else {
      imageRectRef.current = {
        offsetX: 0,
        offsetY: 0,
        drawWidth: canvasSize.width,
        drawHeight: canvasSize.height,
      };
    }

    ctx.restore();
  }, [canvasSize.height, canvasSize.width]);

  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas, cones, imageVersion]);

  const getLocalCanvasCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const startDragAt = (clientX: number, clientY: number) => {
    if (disabled || !baseImageUrl || !loadedImageRef.current) return;
    const pt = getLocalCanvasCoords(clientX, clientY);
    if (!pt) return;
    const normalized = canvasPointToNormalizedImagePoint(pt.x, pt.y, imageRectRef.current);
    activeDragRef.current = {
      origin: normalized,
      current: normalized,
    };
    setIsDragging(true);
    redrawCanvas();
  };

  const moveDragTo = (clientX: number, clientY: number) => {
    if (!activeDragRef.current) return;
    const pt = getLocalCanvasCoords(clientX, clientY);
    if (!pt) return;
    activeDragRef.current = {
      ...activeDragRef.current,
      current: canvasPointToNormalizedImagePoint(pt.x, pt.y, imageRectRef.current),
    };
    redrawCanvas();
  };

  const finishDrag = (fallbackClientX?: number, fallbackClientY?: number) => {
    const drag = activeDragRef.current;
    if (!drag) return;

    let finalTarget = drag.current;
    if (typeof fallbackClientX === 'number' && typeof fallbackClientY === 'number') {
      const pt = getLocalCanvasCoords(fallbackClientX, fallbackClientY);
      if (pt) {
        finalTarget = canvasPointToNormalizedImagePoint(pt.x, pt.y, imageRectRef.current);
      }
    }

    activeDragRef.current = null;
    setIsDragging(false);

    const rect = imageRectRef.current;
    const p1 = normalizedImagePointToCanvasPoint(drag.origin, rect);
    const p2 = normalizedImagePointToCanvasPoint(finalTarget, rect);

    if (!isValidConeDrag(p1.x, p1.y, p2.x, p2.y)) {
      redrawCanvas();
      return;
    }

    const newCone: CameraViewCone = {
      id: `cone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      origin: drag.origin,
      target: finalTarget,
      fovDegrees: DEFAULT_CAMERA_CONE_FOV_DEG,
    };
    const nextCones = appendCameraViewCone(conesRef.current, newCone);
    conesRef.current = nextCones;
    redrawCanvas();

    const img = loadedImageRef.current;
    const baked = img ? renderAnnotatedFloorplanDataUrl(img, nextCones) : null;
    onChangeCones(nextCones, baked);
  };

  // Non-passive touchmove listener để ngăn trình duyệt iOS/Android cuộn màn hình khi đang vuốt vẽ nón
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleNativeTouchMove = (e: TouchEvent) => {
      if (activeDragRef.current) {
        e.preventDefault();
      }
    };
    canvas.addEventListener('touchmove', handleNativeTouchMove, { passive: false });
    return () => {
      canvas.removeEventListener('touchmove', handleNativeTouchMove);
    };
  }, [baseImageUrl]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startDragAt(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeDragRef.current) return;
    e.preventDefault();
    moveDragTo(e.clientX, e.clientY);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeDragRef.current) return;
    e.preventDefault();
    finishDrag(e.clientX, e.clientY);
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeDragRef.current) return;
    finishDrag(e.clientX, e.clientY);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    startDragAt(touch.clientX, touch.clientY);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const touch = e.touches[0];
    if (!touch || !activeDragRef.current) return;
    moveDragTo(touch.clientX, touch.clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (!activeDragRef.current) return;
    const touch = e.changedTouches[0];
    if (touch) {
      finishDrag(touch.clientX, touch.clientY);
    } else {
      finishDrag();
    }
  };

  const handleRedrawLastCone = () => {
    if (cones.length === 0) return;
    const nextCones = removeLastCameraViewCone(cones);
    conesRef.current = nextCones;
    redrawCanvas();
    const img = loadedImageRef.current;
    const baked =
      nextCones.length > 0 && img ? renderAnnotatedFloorplanDataUrl(img, nextCones) : null;
    onChangeCones(nextCones, baked);
  };

  const handleClearAll = () => {
    activeDragRef.current = null;
    setIsDragging(false);
    conesRef.current = [];
    redrawCanvas();
    onClearAllMarkings();
  };

  if (!baseImageUrl) {
    return (
      <div className="h-52 sm:h-56 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center gap-1 px-3 text-center">
        <span className="text-[11px] font-medium text-slate-500">
          Chưa chọn sơ đồ vị trí
        </span>
        <span className="text-[10px] text-slate-400">
          Tải sơ đồ mặt bằng chung ở trên hoặc tải ảnh riêng cho cụm #{groupIndex} để vuốt vẽ nón hướng nhìn camera
        </span>
      </div>
    );
  }

  const canClearAll = cones.length > 0 || hasCustomLocationOverride;

  return (
    <div className="space-y-1.5">
      <div
        ref={containerRef}
        data-testid={`location-cone-stage-${groupId}`}
        className={`relative h-52 sm:h-60 rounded-lg border bg-slate-50 overflow-hidden select-none touch-none ${
          isDragging
            ? 'border-red-500 ring-2 ring-red-200'
            : 'border-slate-200 hover:border-slate-400'
        }`}
      >
        <canvas
          ref={canvasRef}
          data-testid={`location-cone-canvas-${groupId}`}
          aria-label={`Vẽ hướng nhìn camera trên mặt bằng vị trí #${groupIndex}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          className="block w-full h-full cursor-crosshair touch-none select-none"
        />

        {/* 2 nút điều chỉnh nhanh ngay góc trên phải ảnh mặt bằng */}
        <div className="absolute top-1.5 right-1.5 left-1.5 z-10 flex flex-wrap items-center justify-end gap-1 pointer-events-none">
          <button
            type="button"
            data-testid={`location-redraw-cone-btn-${groupId}`}
            disabled={disabled || cones.length === 0}
            onClick={(e) => {
              e.stopPropagation();
              handleRedrawLastCone();
            }}
            title="Xóa hình tam giác vừa vẽ để vuốt lại từ đầu"
            className="pointer-events-auto inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/95 hover:bg-amber-50 border border-slate-300 shadow-xs text-[10.5px] font-semibold text-slate-800 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span>↺ Vẽ lại hướng nhìn</span>
          </button>

          <button
            type="button"
            data-testid={`location-clear-all-btn-${groupId}`}
            disabled={disabled || !canClearAll}
            onClick={(e) => {
              e.stopPropagation();
              handleClearAll();
            }}
            title="Xóa hết đánh dấu và khôi phục ảnh mặt bằng gốc ban đầu"
            className="pointer-events-auto inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/95 hover:bg-red-50 border border-slate-300 shadow-xs text-[10.5px] font-semibold text-red-700 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3 h-3 shrink-0" />
            <span>Xóa hết đánh dấu</span>
          </button>
        </div>

        {/* Nhãn nhỏ góc dưới trái hiển thị số hướng nhìn đã chốt */}
        {cones.length > 0 && (
          <div
            data-testid={`location-cone-count-${groupId}`}
            className="pointer-events-none absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-semibold"
          >
            Đã gắn {cones.length} hướng nhìn camera
          </div>
        )}
      </div>

      <p className="text-[10.5px] text-slate-500 leading-snug">
        {cones.length > 0
          ? 'Vuốt thêm để bổ sung góc chụp, hoặc bấm "↺ Vẽ lại hướng nhìn" / "Xóa hết đánh dấu".'
          : 'Nhấn giữ & vuốt từ điểm đứng chụp về hướng ống kính để vẽ hình tam giác nón đỏ trên mặt bằng.'}
      </p>
    </div>
  );
};
