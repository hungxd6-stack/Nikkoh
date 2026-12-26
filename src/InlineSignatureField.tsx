import React, { useRef, useState } from 'react';
import {
  Crop,
  Loader2,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { computeAutoInkCrop, processSignatureCanvas } from './SignatureEditorModal';

interface InlineSignatureFieldProps {
  /** Staff user id or temporary prefix used for naming the uploaded PNG file */
  fileKey: string;
  /** Staff display name for alt text */
  staffName: string;
  /** Current saved/draft signature URL (PNG or data URL) */
  value?: string;
  /** Called whenever a signature is uploaded, rotated, background-removed, or deleted */
  onChange: (nextUrl: string | null) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  /** Optional callback to open the full drag-to-crop SignatureEditorModal */
  onOpenAdvancedCrop?: () => void;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh chữ ký.'));
    img.src = src;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh đã chọn.'));
    reader.readAsDataURL(file);
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Không thể xuất ảnh PNG trong suốt.'));
      },
      'image/png'
    );
  });
}

function cropCanvasToInk(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const rect = computeAutoInkCrop(canvas);
  const sx = Math.max(0, Math.round(rect.x * canvas.width));
  const sy = Math.max(0, Math.round(rect.y * canvas.height));
  const sw = Math.max(1, Math.min(canvas.width - sx, Math.round(rect.w * canvas.width)));
  const sh = Math.max(1, Math.min(canvas.height - sy, Math.round(rect.h * canvas.height)));
  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  }
  return out;
}

export const InlineSignatureField: React.FC<InlineSignatureFieldProps> = ({
  fileKey,
  staffName,
  value,
  onChange,
  onOpenAdvancedCrop,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Keep original data URL in memory when freshly uploaded so repeated 90° rotations stay crisp
  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);
  const [rotation, setRotation] = useState<number>(0);
  const [bgRemoved, setBgRemoved] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const exportAndPersist = async (
    canvas: HTMLCanvasElement,
    successText: string
  ) => {
    const safeKey = (fileKey || 'staff').replace(/[^a-zA-Z0-9_-]/g, '_');
    const blob = await canvasToPngBlob(canvas);
    const pngFile = new File([blob], `signature-${safeKey}-${Date.now()}.png`, {
      type: 'image/png',
    });

    const uploaded = await uploadFileToNikkohStorage(pngFile, 'signatures', safeKey, {
      preserveTransparency: true,
    });
    const finalUrl =
      uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : canvas.toDataURL('image/png');

    const saveRes = await onChange(finalUrl);
    if (saveRes && saveRes.ok === false) {
      throw new Error(saveRes.error || 'Không thể lưu mẫu chữ ký.');
    }
    setStatusMsg({ type: 'ok', text: successText });
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
      setStatusMsg({ type: 'err', text: 'Vui lòng chọn ảnh định dạng .jpg, .png hoặc .webp.' });
      return;
    }
    setBusyAction('upload');
    setStatusMsg(null);
    try {
      const dataUrl = await fileToDataUrl(file);
      const img = await loadImageElement(dataUrl);
      // Automatically rotate/keep orientation & remove white paper background to crisp transparent PNG on upload
      const processed = processSignatureCanvas(img, 0, true, 212, true);
      const trimmed = cropCanvasToInk(processed);
      setSourceDataUrl(dataUrl);
      setRotation(0);
      setBgRemoved(true);
      await exportAndPersist(
        trimmed,
        'Đã tải lên & tự động tách nền trắng thành PNG trong suốt.'
      );
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi khi tải ảnh chữ ký.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRotate90 = async () => {
    if (!value && !sourceDataUrl) return;
    setBusyAction('rotate');
    setStatusMsg(null);
    try {
      if (sourceDataUrl) {
        const nextRot = (rotation + 90) % 360;
        const img = await loadImageElement(sourceDataUrl);
        const processed = processSignatureCanvas(img, nextRot, bgRemoved, 212, bgRemoved);
        const finalCanvas = bgRemoved ? cropCanvasToInk(processed) : processed;
        setRotation(nextRot);
        await exportAndPersist(finalCanvas, `Đã xoay chữ ký 90° (${nextRot}°).`);
      } else if (value) {
        const img = await loadImageElement(value);
        const rotated = processSignatureCanvas(img, 90, false, 212, false);
        await exportAndPersist(rotated, 'Đã xoay chữ ký 90°.');
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể xoay ảnh từ máy chủ. Hãy tải lại ảnh chữ ký từ máy.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveWhiteBg = async () => {
    if (!value && !sourceDataUrl) return;
    setBusyAction('removebg');
    setStatusMsg(null);
    try {
      const src = sourceDataUrl || value!;
      const img = await loadImageElement(src);
      const useRot = sourceDataUrl ? rotation : 0;
      const processed = processSignatureCanvas(img, useRot, true, 212, true);
      const trimmed = cropCanvasToInk(processed);
      setBgRemoved(true);
      await exportAndPersist(
        trimmed,
        'Đã tách sạch nền trắng/xám thành PNG trong suốt & làm sắc nét mực.'
      );
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể xử lý ảnh từ máy chủ. Hãy tải lại ảnh chữ ký từ máy.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    setBusyAction('delete');
    setStatusMsg(null);
    try {
      const saveRes = await onChange(null);
      if (saveRes && saveRes.ok === false) {
        throw new Error(saveRes.error || 'Không thể xóa chữ ký.');
      }
      setSourceDataUrl(null);
      setRotation(0);
      setBgRemoved(false);
      setStatusMsg({ type: 'ok', text: 'Đã xóa mẫu chữ ký.' });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi khi xóa chữ ký.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const isBusy = busyAction !== null;

  return (
    <div
      data-testid="inline-signature-field"
      className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-slate-900">
            ✍️ Mẫu chữ ký điện tử (Dùng tự động chèn vào PO &amp; ĐNTT)
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Chụp chữ ký trên giấy trắng (.jpg, .png) — hệ thống hỗ trợ xoay ngang &amp; tách nền trong suốt PNG (không chèn vào Hợp đồng).
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
        >
          {busyAction === 'upload' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Upload className="w-3.5 h-3.5" />
          )}
          <span>Tải ảnh chữ ký lên (.jpg, .png)</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          onChange={handleFileSelect}
          className="hidden"
        />
      </div>

      {/* Preview box with checkered transparency grid */}
      <div className="rounded-lg border border-dashed border-slate-300 overflow-hidden bg-[conic-gradient(#e2e8f0_90deg,#ffffff_90deg_180deg,#e2e8f0_180deg_270deg,#ffffff_270deg)] bg-[length:14px_14px] min-h-[104px] flex items-center justify-center p-3 relative">
        {value ? (
          <img
            src={value}
            alt={`Mẫu chữ ký ${staffName || 'nhân sự'}`}
            data-testid="inline-signature-preview"
            className="max-h-[84px] max-w-full object-contain select-none"
          />
        ) : (
          <div className="text-center bg-white/85 px-3 py-1.5 rounded-md border border-slate-200/80">
            <p className="text-xs font-medium text-slate-500">
              Chưa có mẫu chữ ký (nền kẻ caro hiển thị vùng trong suốt PNG)
            </p>
          </div>
        )}
        {isBusy && (
          <div className="absolute inset-0 bg-white/70 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700">
            <Loader2 className="w-4 h-4 animate-spin text-slate-900" />
            <span>Đang xử lý ảnh chữ ký...</span>
          </div>
        )}
      </div>

      {/* 1-click quick tools */}
      {value && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRotate90}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11.5px] font-semibold text-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5 text-slate-700" />
            <span>↻ Xoay 90°</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRemoveWhiteBg}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-[11.5px] font-semibold text-sky-900 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-700" />
            <span>✨ Tự động tách nền trắng (Trong suốt PNG)</span>
          </button>
          {onOpenAdvancedCrop && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onOpenAdvancedCrop}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11.5px] font-semibold text-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>Cắt khung</span>
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={handleDelete}
            className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-[11.5px] font-semibold text-red-700 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>🗑️ Xóa chữ ký</span>
          </button>
        </div>
      )}

      {statusMsg && (
        <p
          className={`text-[11px] font-medium ${
            statusMsg.type === 'ok' ? 'text-emerald-700' : 'text-red-600'
          }`}
        >
          {statusMsg.text}
        </p>
      )}
    </div>
  );
};
