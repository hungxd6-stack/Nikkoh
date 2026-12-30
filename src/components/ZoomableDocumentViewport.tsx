import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';

interface ZoomableDocumentViewportProps {
  children: React.ReactNode;
  baseWidthPx?: number;
  label?: string;
  hideControls?: boolean;
  wheelZoom?: boolean;
}

export const ZoomableDocumentViewport: React.FC<ZoomableDocumentViewportProps> = ({
  children,
  baseWidthPx = 820,
  label,
  hideControls = false,
  wheelZoom = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number>(1);
  const [scale, setScale] = useState<number>(1);
  const [isAutoFit, setIsAutoFit] = useState<boolean>(true);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);
  const maxScaleRef = useRef<number>(1);

  const clampScale = useCallback(
    (value: number) => {
      const maxScale = Math.max(0.32, maxScaleRef.current);
      return Math.max(0.32, Math.min(maxScale, Math.round(value * 100) / 100));
    },
    []
  );

  // Auto-calculate Fit-to-Width scale on mount and viewport resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const recompute = () => {
      const availWidth = Math.max(240, el.clientWidth - 16);
      const frameMax = Math.max(0.32, availWidth / baseWidthPx);
      maxScaleRef.current = frameMax;
      const nextFit = clampScale(Math.min(1, frameMax));
      setFitScale(nextFit);
      setScale((prev) => (isAutoFit ? nextFit : clampScale(prev)));
    };

    recompute();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [baseWidthPx, clampScale, isAutoFit]);

  // Keep layout box height synchronized with scaled A4 height so vertical scrolling stays exact
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const updateH = () => {
      const h = el.scrollHeight || el.offsetHeight;
      if (h > 0) setMeasuredHeight(h);
    };
    updateH();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateH);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);

  const handleZoomOut = () => {
    setIsAutoFit(false);
    setScale((prev) => clampScale(prev - 0.15));
  };

  const handleZoomIn = () => {
    setIsAutoFit(false);
    setScale((prev) => clampScale(prev + 0.15));
  };

  const handleFit = () => {
    setIsAutoFit(true);
    setScale(fitScale);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        dist: Math.hypot(dx, dy) || 1,
        startScale: scale,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (dist > 0) {
        setIsAutoFit(false);
        setScale(clampScale(pinchRef.current.startScale * (dist / pinchRef.current.dist)));
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !wheelZoom) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setIsAutoFit(false);
      setScale((prev) => clampScale(prev + (event.deltaY < 0 ? 0.08 : -0.08)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampScale, wheelZoom]);

  const pct = Math.round(scale * 100);
  const scaledWidth = Math.round(baseWidthPx * scale);
  const scaledHeight = measuredHeight ? Math.ceil(measuredHeight * scale) + 16 : undefined;

  return (
    <div className="flex flex-col w-full print:block">
      {/* Compact Zoom Controls Toolbar */}
      {!hideControls && (
      <div
        data-testid="doc-zoom-toolbar"
        className="no-print sticky top-0 z-20 flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-900/90 backdrop-blur-md text-white border-b border-slate-700/80"
      >
        <span className="text-[11px] font-bold text-slate-200 truncate">
          {label || 'Xem trước bản in A4'}
        </span>
        <div className="inline-flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="doc-zoom-out-btn"
            onClick={handleZoomOut}
            title="Thu nhỏ (-)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-bold text-white cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Zoom -</span>
          </button>
          <button
            type="button"
            data-testid="doc-zoom-fit-btn"
            onClick={handleFit}
            title="Vừa chiều ngang màn hình (Fit)"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-extrabold cursor-pointer ${
              isAutoFit
                ? 'bg-blue-600 border-blue-400 text-white'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
            }`}
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit ({pct}%)</span>
          </button>
          <button
            type="button"
            data-testid="doc-zoom-in-btn"
            onClick={handleZoomIn}
            title="Phóng to (+)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-bold text-white cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Zoom +</span>
          </button>
        </div>
      </div>
      )}

      {/* 4-Way Pannable & Pinch-to-Zoom Document Canvas */}
      <div
        ref={containerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="w-full overflow-auto touch-pan-x touch-pan-y px-2 py-3 sm:p-4 print:overflow-visible print:p-0"
      >
        <div
          className="mx-auto print:w-auto print:h-auto"
          style={{
            width: `${scaledWidth}px`,
            minHeight: scaledHeight ? `${scaledHeight}px` : undefined,
          }}
        >
          <div
            ref={contentRef}
            className="origin-top-left print:transform-none print:w-auto"
            style={{
              width: `${baseWidthPx}px`,
              transform: `scale(${scale})`,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
