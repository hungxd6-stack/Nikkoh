import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Crop,
  Loader2,
  PenTool,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/nikkoh';
import { uploadFileToNikkohStorage } from '../services/storageService';

interface SignatureEditorModalProps {
  targetUser: UserAccount;
  onClose: () => void;
  onSaveSignature: (
    userId: string,
    signatureUrl: string | null
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

interface CropRect {
  /** Normalized 0..1 coordinates relative to processed canvas */
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragMode =
  | null
  | { type: 'move'; startX: number; startY: number; orig: CropRect }
  | { type: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; orig: CropRect };

const MIN_CROP = 0.08;

/**
 * Xử lý tách nền trắng/xám giấy thành trong suốt (alpha = 0) & tăng sắc nét mực xanh/đen.
 * Bảo toàn màu mực tự nhiên (xanh bút bi / đen / xanh đậm).
 */
export function processSignatureCanvas(
  sourceImg: HTMLImageElement,
  rotationDeg: number,
  removeBg: boolean,
  threshold: number,
  enhanceInk: boolean
): HTMLCanvasElement {
  const rawW = sourceImg.naturalWidth || sourceImg.width;
  const rawH = sourceImg.naturalHeight || sourceImg.height;
  const scale = Math.min(1, 1100 / Math.max(rawW, rawH));
  const scaledW = Math.max(1, Math.round(rawW * scale));
  const scaledH = Math.max(1, Math.round(rawH * scale));

  const rot = ((rotationDeg % 360) + 360) % 360;
  const isSwap = rot === 90 || rot === 270;
  const canvas = document.createElement('canvas');
  canvas.width = isSwap ? scaledH : scaledW;
  canvas.height = isSwap ? scaledW : scaledH;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(sourceImg, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
  ctx.restore();

  if (!removeBg && !enhanceInk) return canvas;

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;

  // Estimate bright paper luminance from 85th-percentile sample so unevenly lit phone photos remove cleanly
  let paperLum = 235;
  if (removeBg) {
    const step = Math.max(4, Math.floor((data.length / 4) / 2500)) * 4;
    const lums: number[] = [];
    for (let i = 0; i < data.length; i += step) {
      if (data[i + 3] < 20) continue;
      lums.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
    if (lums.length > 20) {
      lums.sort((a, b) => a - b);
      paperLum = Math.max(150, lums[Math.floor(lums.length * 0.85)]);
    }
  }

  // Soft ramp window to keep anti-aliased pen strokes smooth
  const cutoff = Math.min(paperLum - 8, threshold);
  const softLow = Math.max(30, cutoff - 42);

  for (let i = 0; i < data.length; i += 4) {
    const origA = data[i + 3];
    if (origA === 0) continue;

    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const saturation = maxC - minC; // High for blue/colored pen ink, low for gray paper/pencil lines

    // Blue/colored ink gets a luminance bonus so light blue pen strokes are preserved cleanly
    const isBlueInk = b > r + 14 && b >= g + 4;
    const inkBonus = isBlueInk ? Math.min(55, saturation * 0.95) : saturation > 26 ? 25 : 0;
    const effectiveLum = lum - inkBonus;

    if (removeBg) {
      if (effectiveLum >= cutoff) {
        data[i + 3] = 0;
        continue;
      }
      if (effectiveLum > softLow) {
        const t = (cutoff - effectiveLum) / (cutoff - softLow);
        // Smoothstep-ish curve to suppress faint paper grain while preserving stroke edges
        const alphaFactor = Math.min(1, Math.max(0, t * t * (3 - 2 * t)));
        data[i + 3] = Math.round(origA * alphaFactor);
      }
    }

    if (enhanceInk && data[i + 3] > 20) {
      // Deepen & sharpen pen ink color slightly for crisp PDF output
      if (isBlueInk) {
        r = Math.max(0, Math.round(r * 0.62));
        g = Math.max(0, Math.round(g * 0.72));
        b = Math.min(220, Math.max(95, Math.round(b * 0.98)));
      } else {
        // Darken black/dark-gray ink contrast
        const factor = lum < 120 ? 0.55 : 0.72;
        r = Math.max(0, Math.round(r * factor));
        g = Math.max(0, Math.round(g * factor));
        b = Math.max(0, Math.round(b * factor));
      }
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/** Tự động tìm khung chữ ký gọn nhất dựa trên các điểm ảnh mực (alpha > 40) */
export function computeAutoInkCrop(canvas: HTMLCanvasElement): CropRect {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) {
    return { x: 0.04, y: 0.08, w: 0.92, h: 0.84 };
  }
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      if (a > 65) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        found++;
      }
    }
  }

  if (found < 25 || maxX <= minX || maxY <= minY) {
    return { x: 0.04, y: 0.08, w: 0.92, h: 0.84 };
  }

  const padX = Math.max(8, Math.round((maxX - minX) * 0.06));
  const padY = Math.max(8, Math.round((maxY - minY) * 0.1));
  const cx = Math.max(0, minX - padX) / width;
  const cy = Math.max(0, minY - padY) / height;
  const cw = Math.min(1 - cx, (maxX - minX + padX * 2) / width);
  const ch = Math.min(1 - cy, (maxY - minY + padY * 2) / height);

  return {
    x: cx,
    y: cy,
    w: Math.max(MIN_CROP, cw),
    h: Math.max(MIN_CROP, ch),
  };
}

export const SignatureEditorModal: React.FC<SignatureEditorModalProps> = ({
  targetUser,
  onClose,
  onSaveSignature,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const processedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [sourceFileName, setSourceFileName] = useState<string>('');
  const [rotation, setRotation] = useState<number>(0);
  const [removeBg, setRemoveBg] = useState<boolean>(true);
  const [enhanceInk, setEnhanceInk] = useState<boolean>(true);
  const [threshold, setThreshold] = useState<number>(188);
  const [crop, setCrop] = useState<CropRect>({ x: 0.05, y: 0.1, w: 0.9, h: 0.8 });
  const [stageAspect, setStageAspect] = useState<number>(2.2);
  const [processedDataUrl, setProcessedDataUrl] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dragRef = useRef<DragMode>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  // Re-run Canvas processor whenever image/rotation/settings change
  const rebuildProcessed = useCallback(
    (img: HTMLImageElement, rot: number, rmBg: boolean, thr: number, ink: boolean, autoTrim: boolean) => {
      const processed = processSignatureCanvas(img, rot, rmBg, thr, ink);
      processedCanvasRef.current = processed;
      setStageAspect(processed.width / Math.max(1, processed.height));
      setProcessedDataUrl(processed.toDataURL('image/png'));
      if (autoTrim) {
        setCrop(computeAutoInkCrop(processed));
      }
    },
    []
  );

  useEffect(() => {
    if (!sourceImg) return;
    rebuildProcessed(sourceImg, rotation, removeBg, threshold, enhanceInk, false);
  }, [sourceImg, rotation, removeBg, threshold, enhanceInk, rebuildProcessed]);

  // Draw live cropped preview on paper strip
  useEffect(() => {
    const src = processedCanvasRef.current;
    const dst = previewCanvasRef.current;
    if (!src || !dst || !processedDataUrl) return;
    const sx = Math.round(crop.x * src.width);
    const sy = Math.round(crop.y * src.height);
    const sw = Math.max(1, Math.round(crop.w * src.width));
    const sh = Math.max(1, Math.round(crop.h * src.height));
    dst.width = sw;
    dst.height = sh;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  }, [crop, processedDataUrl]);

  const handleFilePicked = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type) && !/\.(jpg|jpeg|png|webp)$/i.test(file.name)) {
      setErrorMsg('Vui lòng chọn ảnh chữ ký định dạng .jpg, .png hoặc .webp.');
      return;
    }
    setErrorMsg(null);
    setSourceFileName(file.name);
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      setSourceImg(img);
      setRotation(0);
      setRemoveBg(true);
      setEnhanceInk(true);
      setThreshold(188);
      rebuildProcessed(img, 0, true, 188, true, true);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setErrorMsg('Không thể đọc tệp ảnh này. Vui lòng thử ảnh khác.');
    };
    img.src = objectUrl;
  };

  const handleRotate90 = () => {
    if (!sourceImg) return;
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    rebuildProcessed(sourceImg, nextRot, removeBg, threshold, enhanceInk, true);
  };

  const handleAutoTrim = () => {
    if (!processedCanvasRef.current) return;
    setCrop(computeAutoInkCrop(processedCanvasRef.current));
  };

  const startDrag = (
    e: React.PointerEvent,
    type: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      type,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...crop },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const o = drag.orig;

    if (drag.type === 'move') {
      const nx = Math.min(1 - o.w, Math.max(0, o.x + dx));
      const ny = Math.min(1 - o.h, Math.max(0, o.y + dy));
      setCrop({ ...o, x: nx, y: ny });
      return;
    }

    let left = o.x;
    let top = o.y;
    let right = o.x + o.w;
    let bottom = o.y + o.h;

    if (drag.type === 'nw' || drag.type === 'sw') {
      left = Math.min(right - MIN_CROP, Math.max(0, o.x + dx));
    }
    if (drag.type === 'ne' || drag.type === 'se') {
      right = Math.max(left + MIN_CROP, Math.min(1, o.x + o.w + dx));
    }
    if (drag.type === 'nw' || drag.type === 'ne') {
      top = Math.min(bottom - MIN_CROP, Math.max(0, o.y + dy));
    }
    if (drag.type === 'sw' || drag.type === 'se') {
      bottom = Math.max(top + MIN_CROP, Math.min(1, o.y + o.h + dy));
    }

    setCrop({
      x: left,
      y: top,
      w: Math.max(MIN_CROP, right - left),
      h: Math.max(MIN_CROP, bottom - top),
    });
  };

  const stopDrag = () => {
    dragRef.current = null;
  };

  const handleSave = async () => {
    const src = processedCanvasRef.current;
    if (!src) {
      setErrorMsg('Vui lòng tải lên ảnh chữ ký trước khi lưu.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const sx = Math.round(crop.x * src.width);
      const sy = Math.round(crop.y * src.height);
      const sw = Math.max(1, Math.round(crop.w * src.width));
      const sh = Math.max(1, Math.round(crop.h * src.height));

      // Normalize output height so PDF prints crisp without bloated file sizes
      const maxOutW = 640;
      const maxOutH = 280;
      const outScale = Math.min(1, maxOutW / sw, maxOutH / sh);
      const outW = Math.max(1, Math.round(sw * outScale));
      const outH = Math.max(1, Math.round(sh * outScale));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) throw new Error('Không khởi tạo được bộ xử lý ảnh.');
      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, outW, outH);

      const blob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) throw new Error('Không thể xuất ảnh PNG chữ ký.');

      const safeUser = targetUser.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const pngFile = new File([blob], `signature_${safeUser}.png`, {
        type: 'image/png',
        lastModified: Date.now(),
      });

      const uploadRes = await uploadFileToNikkohStorage(pngFile, 'signatures', targetUser.id, {
        preserveTransparency: true,
      });
      if (!uploadRes.ok || !uploadRes.publicUrl) {
        setErrorMsg(uploadRes.error || 'Không thể tải ảnh chữ ký lên Supabase Storage.');
        setSaving(false);
        return;
      }

      const saveRes = await onSaveSignature(targetUser.id, uploadRes.publicUrl);
      if (!saveRes.ok) {
        setErrorMsg(saveRes.error || 'Không thể lưu mẫu chữ ký vào hồ sơ nhân sự.');
        setSaving(false);
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi xử lý ảnh chữ ký.');
      setSaving(false);
    }
  };

  const handleRemoveExisting = async () => {
    setSaving(true);
    setErrorMsg(null);
    const res = await onSaveSignature(targetUser.id, null);
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể xóa mẫu chữ ký.');
      return;
    }
    onClose();
  };

  return createPortal(
    <div
      data-testid="signature-editor-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Mẫu chữ ký điện tử của ${targetUser.name}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-[95] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="bg-white rounded-xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94vh]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
              <PenTool className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">
                Mẫu chữ ký điện tử — {targetUser.name}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                Tự động tách nền trắng thành PNG trong suốt · Chỉ dùng cho PO &amp; Phiếu ĐNTT
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Đóng hộp thoại chữ ký"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
              {errorMsg}
            </div>
          )}

          {/* Current saved signature banner (when no new photo uploaded yet) */}
          {!sourceImg && targetUser.signatureUrl && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex flex-col items-center bg-white border border-slate-200 rounded-lg px-6 py-3 min-w-[200px]">
                <img
                  src={targetUser.signatureUrl}
                  alt={`Chữ ký hiện tại của ${targetUser.name}`}
                  className="h-16 max-w-[200px] object-contain"
                />
                <span className="text-[11px] font-semibold text-slate-800 mt-1 border-t border-slate-200 pt-1 w-full text-center">
                  {targetUser.name}
                </span>
              </div>
              <div className="flex-1 text-xs text-emerald-950 space-y-2 text-center sm:text-left">
                <p className="font-bold">Đã lưu mẫu chữ ký điện tử</p>
                <p className="text-slate-600 text-[11px]">
                  Chữ ký này sẽ tự động chèn vào đúng khung ký tên trên Đơn đặt hàng (PO) và Phiếu ĐNTT khi nhân sự bấm phê duyệt.
                </p>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Thay ảnh chữ ký mới</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleRemoveExisting()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa chữ ký</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => {
              handleFilePicked(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          {/* Upload Dropzone */}
          {!sourceImg && !targetUser.signatureUrl && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-xl border-2 border-dashed border-slate-300 hover:border-amber-500 bg-slate-50 hover:bg-amber-50/40 p-8 text-center transition-colors cursor-pointer"
            >
              <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-800">
                Chọn ảnh chụp chữ ký trên giấy (.jpg, .png, .webp)
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Hỗ trợ xoay nhanh 90°, tự động tách nền trắng thành trong suốt &amp; kéo khung cắt gọn nét mực
              </p>
            </button>
          )}

          {/* Interactive Canvas Processor */}
          {sourceImg && (
            <div className="space-y-3">
              {/* Quick 1-click toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="sig-rotate-btn"
                    onClick={handleRotate90}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                    title="Xoay ảnh chữ ký 90° theo chiều kim đồng hồ"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>↻ Xoay 90° ({rotation}°)</span>
                  </button>
                  <button
                    type="button"
                    data-testid="sig-autotrim-btn"
                    onClick={handleAutoTrim}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer"
                    title="Tự động cắt sát vùng nét chữ ký"
                  >
                    <Crop className="w-3.5 h-3.5" />
                    <span>Tự cắt gọn</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Đổi ảnh</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={removeBg}
                      onChange={(e) => setRemoveBg(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Tách nền trắng</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={enhanceInk}
                      onChange={(e) => setEnhanceInk(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>Đậm nét mực</span>
                  </label>
                </div>
              </div>

              {removeBg && (
                <div className="flex items-center gap-3 px-1 text-[11px] text-slate-600">
                  <span className="font-semibold whitespace-nowrap">Độ lọc nền giấy:</span>
                  <input
                    type="range"
                    min={115}
                    max={240}
                    step={2}
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    className="flex-1 accent-amber-600 cursor-pointer"
                  />
                  <span className="font-mono-tabular font-semibold w-8 text-right">{threshold}</span>
                </div>
              )}

              {/* Crop Stage with checkerboard transparency background */}
              <div className="space-y-1">
                <p className="text-[11px] text-slate-500">
                  Kéo khung xanh dương hoặc 4 góc để cắt bỏ đường kẻ thừa xung quanh ({sourceFileName}):
                </p>
                <div className="w-full flex justify-center bg-slate-100 border border-slate-300 rounded-xl p-3 overflow-hidden">
                  <div
                    ref={stageRef}
                    onPointerMove={handlePointerMove}
                    onPointerUp={stopDrag}
                    onPointerCancel={stopDrag}
                    className="relative w-full max-w-[540px] max-h-[300px] select-none touch-none overflow-hidden rounded border border-slate-300"
                    style={{
                      aspectRatio: String(stageAspect),
                      backgroundImage:
                        'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                      backgroundSize: '16px 16px',
                      backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                      backgroundColor: '#f8fafc',
                    }}
                  >
                    {processedDataUrl && (
                      <img
                        src={processedDataUrl}
                        alt="Ảnh chữ ký đang xử lý"
                        draggable={false}
                        className="w-full h-full object-contain pointer-events-none"
                      />
                    )}
                    {/* Darkened overlay outside crop */}
                    <div
                      className="absolute inset-0 pointer-events-none"
                      style={{
                        background: `linear-gradient(to right, rgba(15,23,42,0.42) ${crop.x * 100}%, transparent ${crop.x * 100}%, transparent ${(crop.x + crop.w) * 100}%, rgba(15,23,42,0.42) ${(crop.x + crop.w) * 100}%)`,
                      }}
                    />
                    {/* Interactive crop rectangle */}
                    <div
                      onPointerDown={(e) => startDrag(e, 'move')}
                      className="absolute border-2 border-sky-600 bg-sky-500/5 cursor-move shadow-[0_0_0_9999px_rgba(15,23,42,0.18)]"
                      style={{
                        left: `${crop.x * 100}%`,
                        top: `${crop.y * 100}%`,
                        width: `${crop.w * 100}%`,
                        height: `${crop.h * 100}%`,
                      }}
                    >
                      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                        <span
                          key={corner}
                          onPointerDown={(e) => startDrag(e, corner)}
                          className={`absolute w-3.5 h-3.5 bg-white border-2 border-sky-600 rounded-xs shadow ${
                            corner === 'nw'
                              ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                              : corner === 'ne'
                              ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                              : corner === 'sw'
                              ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                              : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Live preview on A4 paper signature slot */}
              <div className="rounded-lg border border-slate-200 bg-white p-3 text-center">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                  Xem trước khi đóng lên PO / Phiếu ĐNTT (nền trong suốt)
                </p>
                <div className="inline-flex flex-col items-center px-8 py-2">
                  <div className="h-16 flex items-center justify-center">
                    <canvas
                      ref={previewCanvasRef}
                      className="max-h-16 max-w-[220px] object-contain"
                    />
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-0.5">{targetUser.name}</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            Hủy
          </button>
          {sourceImg && (
            <button
              type="button"
              data-testid="sig-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang lưu chữ ký...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Lưu chữ ký</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
