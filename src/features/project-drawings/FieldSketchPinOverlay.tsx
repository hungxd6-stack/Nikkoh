import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  Clock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatDateVN } from '../../utils/formatters';
import { uploadDrawingAsset, verifyWetInkSignatureWithAi } from './drawingMediaUtils';
import type { DrawingActor, FieldSketchPin, SignatureCheckResult } from './types';

interface FieldSketchPinOverlayProps {
  projectId: string;
  sheetId: string;
  revisionId: string;
  pins: FieldSketchPin[];
  isPinMode: boolean;
  isDemoMode: boolean;
  currentUser: DrawingActor;
  canCreatePin: boolean;
  onExitPinMode: () => void;
  onAddPin: (pin: FieldSketchPin) => Promise<{ ok: boolean; error?: string }>;
  onDeletePin?: (pinId: string) => Promise<void>;
  externalSelectedPinId?: string | null;
  onExternalSelectedPinClear?: () => void;
}

function formatDateTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm} · ${formatDateVN(iso)}`;
  } catch {
    return iso;
  }
}

export const FieldSketchPinOverlay: React.FC<FieldSketchPinOverlayProps> = ({
  projectId,
  sheetId,
  revisionId,
  pins,
  isPinMode,
  isDemoMode,
  currentUser,
  canCreatePin,
  onExitPinMode,
  onAddPin,
  onDeletePin,
  externalSelectedPinId,
  onExternalSelectedPinClear,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingCoords, setPendingCoords] = useState<{ x: number; y: number } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [signerName, setSignerName] = useState('');
  const [fieldNote, setFieldNote] = useState('');
  const [wetConfirmed, setWetConfirmed] = useState(false);
  const [aiCheck, setAiCheck] = useState<SignatureCheckResult | null>(null);
  const [isCheckingAi, setIsCheckingAi] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [confirmDeletePinId, setConfirmDeletePinId] = useState<string | null>(null);

  const resolvedActivePinId = externalSelectedPinId ?? activePinId;
  const activePin = pins.find((p) => p.id === resolvedActivePinId) ?? null;

  const resetForm = () => {
    if (previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl);
    }
    setPendingCoords(null);
    setSelectedFile(null);
    setPreviewUrl('');
    setSignerName('');
    setFieldNote('');
    setWetConfirmed(false);
    setAiCheck(null);
    setIsCheckingAi(false);
    setIsSaving(false);
    setFormError('');
  };

  const handleLayerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPinMode || !canCreatePin) return;
    const rect = layerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;

    const x = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));

    resetForm();
    setPendingCoords({
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (!file.type.startsWith('image/')) {
      setFormError('Vui lòng chọn hoặc chụp ảnh bản vẽ tay (.jpg, .png, .webp).');
      return;
    }

    setFormError('');
    setSelectedFile(file);
    setWetConfirmed(false);
    setAiCheck(null);

    if (previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(URL.createObjectURL(file));

    setIsCheckingAi(true);
    const result = await verifyWetInkSignatureWithAi(file);
    setAiCheck(result);
    if (result.signerNameGuess && !signerName.trim()) {
      setSignerName(result.signerNameGuess);
    }
    setIsCheckingAi(false);
  };

  const aiBlockedSave = aiCheck?.status === 'missing' && aiCheck.hasWetSignature === false;
  const canSubmitPin =
    Boolean(pendingCoords) &&
    Boolean(selectedFile) &&
    signerName.trim().length >= 2 &&
    wetConfirmed &&
    !isCheckingAi &&
    !isSaving &&
    !aiBlockedSave;

  const handleSavePin = async () => {
    if (!pendingCoords || !selectedFile || !canSubmitPin) return;
    setIsSaving(true);
    setFormError('');

    const uploadRes = await uploadDrawingAsset(selectedFile, projectId, isDemoMode, {
      maxWidth: isDemoMode ? 1200 : 2000,
      quality: isDemoMode ? 0.72 : 0.82,
    });

    if (!uploadRes.ok || !uploadRes.url) {
      setIsSaving(false);
      setFormError(uploadRes.error || 'Không thể tải ảnh bản vẽ tay lên hệ thống.');
      return;
    }

    const nextPinNumber =
      pins.length > 0 ? Math.max(...pins.map((p) => p.pinNumber || 0)) + 1 : 1;

    const newPin: FieldSketchPin = {
      id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      pinNumber: nextPinNumber,
      sheetId,
      revisionId,
      xPercent: pendingCoords.x,
      yPercent: pendingCoords.y,
      sketchImageUrl: uploadRes.url,
      sketchFileName: uploadRes.fileName || selectedFile.name,
      signerName: signerName.trim(),
      fieldNote: fieldNote.trim(),
      createdByUserId: currentUser.id,
      createdByName: currentUser.name,
      createdByRole: currentUser.role,
      createdAt: new Date().toISOString(),
      wetSignatureConfirmed: true,
      aiSignatureCheck: aiCheck ?? undefined,
    };

    const saveRes = await onAddPin(newPin);
    setIsSaving(false);

    if (!saveRes.ok) {
      setFormError(saveRes.error || 'Không thể lưu ghim bản vẽ tay.');
      return;
    }

    resetForm();
    onExitPinMode();
  };

  const closeViewer = () => {
    setActivePinId(null);
    setIsZoomed(false);
    setConfirmDeletePinId(null);
    onExternalSelectedPinClear?.();
  };

  const canDeleteActivePin =
    Boolean(activePin) &&
    Boolean(onDeletePin) &&
    (currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR' ||
      activePin?.createdByUserId === currentUser.id);

  return (
    <>
      {/* Overlay layer matching exact drawing frame */}
      <div
        ref={layerRef}
        onClick={handleLayerClick}
        className={`absolute inset-0 z-20 ${
          isPinMode ? 'cursor-crosshair bg-amber-400/5 ring-2 ring-inset ring-amber-400' : 'pointer-events-none'
        }`}
      >
        {isPinMode && (
          <div className="pointer-events-none sticky top-2 mx-auto w-fit px-3 py-1 rounded-full bg-amber-500 text-slate-950 text-[11px] font-extrabold shadow-md flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />
            <span>Chạm trực tiếp vào vị trí trên bản vẽ để ghim bản vẽ tay</span>
          </div>
        )}

        {pins.map((pin) => (
          <button
            key={pin.id}
            type="button"
            title={`#${pin.pinNumber} · ${pin.signerName}`}
            onClick={(e) => {
              e.stopPropagation();
              setActivePinId(pin.id);
              setIsZoomed(false);
              setConfirmDeletePinId(null);
            }}
            style={{ left: `${pin.xPercent}%`, top: `${pin.yPercent}%` }}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-full group flex flex-col items-center cursor-pointer focus:outline-none z-30"
          >
            <span className="px-2 py-0.5 rounded-full bg-rose-600 group-hover:bg-rose-500 text-white text-[11px] font-extrabold shadow-[0_3px_10px_rgba(225,29,72,0.5)] ring-2 ring-white flex items-center gap-1 whitespace-nowrap transition-transform group-hover:scale-110">
              <MapPin className="w-3 h-3 fill-white/30" />
              <span>#{pin.pinNumber}</span>
            </span>
            <span className="w-2 h-2 rotate-45 -mt-1 bg-rose-600 border-r border-b border-white" />
          </button>
        ))}
      </div>

      {/* Add Field Sketch Pin Modal */}
      {pendingCoords && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={resetForm}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Ghim bản vẽ tay hiện trường</span>
                </h3>
                <p className="text-[11px] text-slate-300 font-mono-tabular mt-0.5">
                  Tọa độ ghim: X {pendingCoords.x}% · Y {pendingCoords.y}%
                  {isDemoMode ? ' · Lưu nháp Demo' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={resetForm}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3.5 text-xs sm:text-sm">
              {/* Photo capture/upload */}
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  className="hidden"
                />
                {!previewUrl ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full h-36 rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50 hover:bg-blue-50/40 flex flex-col items-center justify-center gap-2 text-slate-600 cursor-pointer transition-colors"
                  >
                    <Camera className="w-7 h-7 text-blue-600" />
                    <span className="font-bold text-slate-800">
                      Chụp ảnh / Tải ảnh bản vẽ tay có chữ ký tươi
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Tự động nén nhẹ & kiểm tra chữ ký viết tay bằng AI
                    </span>
                  </button>
                ) : (
                  <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
                    <img
                      src={previewUrl}
                      alt="Bản vẽ tay hiện trường"
                      className="w-full max-h-56 object-contain bg-slate-900/5"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Đổi ảnh
                    </button>
                  </div>
                )}
              </div>

              {/* AI Wet-Ink Signature Status */}
              {isCheckingAi && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 flex items-center gap-2.5 text-blue-900 text-xs font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-600" />
                  <span>Đang kiểm tra chữ ký tươi trên bản vẽ tay bằng AI...</span>
                </div>
              )}

              {aiCheck && !isCheckingAi && (
                <div
                  className={`rounded-xl border px-3 py-2.5 flex items-start gap-2.5 text-xs ${
                    aiCheck.status === 'verified'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                      : aiCheck.status === 'missing'
                      ? 'border-rose-300 bg-rose-50 text-rose-950'
                      : 'border-amber-300 bg-amber-50 text-amber-950'
                  }`}
                >
                  {aiCheck.status === 'verified' ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : aiCheck.status === 'missing' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <p className="font-extrabold">
                      {aiCheck.status === 'verified'
                        ? `AI đã phát hiện chữ ký tươi${
                            aiCheck.confidence ? ` (${aiCheck.confidence}%)` : ''
                          }`
                        : aiCheck.status === 'missing'
                        ? 'Cảnh báo: Chưa phát hiện chữ ký tươi — Đã khóa nút Lưu!'
                        : 'Không kiểm tra được AI tự động — Cần xác nhận thủ công'}
                    </p>
                    <p className="text-[11px] leading-snug opacity-90">{aiCheck.reason}</p>
                    {aiCheck.status === 'missing' && (
                      <p className="text-[11px] font-bold text-rose-800 pt-0.5">
                        Vui lòng chụp rõ vùng có chữ ký viết tay của người ra bản vẽ trước khi ghim.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Signer name & note */}
              <div className="space-y-2.5">
                <label className="block">
                  <span className="text-xs font-bold text-slate-700">
                    Người ra bản vẽ / Người ký <span className="text-rose-600">*</span>
                  </span>
                  <input
                    type="text"
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    placeholder="VD: KS. Nguyễn Văn A - TVTK / Chỉ huy trưởng"
                    className="mt-1 w-full rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 px-3 py-2 text-xs sm:text-sm outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-bold text-slate-700">
                    Ghi chú xử lý hiện trường
                  </span>
                  <textarea
                    rows={2}
                    value={fieldNote}
                    onChange={(e) => setFieldNote(e.target.value)}
                    placeholder="Mô tả nhanh lý do điều chỉnh, kích thước xử lý, ảnh hưởng thi công..."
                    className="mt-1 w-full rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 px-3 py-2 text-xs sm:text-sm outline-none resize-none"
                  />
                </label>
              </div>

              {/* Mandatory confirmation checkbox */}
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={wetConfirmed}
                  onChange={(e) => setWetConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-600 shrink-0"
                />
                <span className="text-xs font-bold text-slate-800 leading-snug">
                  Tôi xác nhận bản vẽ tay này đã có chữ ký tươi của người ra bản vẽ
                </span>
              </label>

              {formError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold px-3 py-2">
                  {formError}
                </div>
              )}
            </div>

            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!canSubmitPin}
                onClick={handleSavePin}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold transition-colors ${
                  canSubmitPin
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-sm'
                    : 'bg-slate-300 text-slate-500 cursor-not-allowed'
                }`}
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? 'Đang lưu...' : 'Lưu ghim bản vẽ tay'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zoomed Pin Viewer Modal */}
      {activePin && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={closeViewer}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-xs font-extrabold shrink-0">
                  #{activePin.pinNumber}
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold truncate">
                    Bản vẽ tay hiện trường — {activePin.signerName}
                  </h3>
                  <p className="text-[11px] text-slate-300 font-mono-tabular truncate">
                    Vị trí X {activePin.xPercent}% · Y {activePin.yPercent}% · {activePin.sketchFileName}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsZoomed((z) => !z)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer"
                >
                  {isZoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{isZoomed ? 'Thu nhỏ' : 'Phóng to'}</span>
                </button>
                <button
                  type="button"
                  onClick={closeViewer}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-900 p-2 sm:p-4 flex items-center justify-center min-h-[260px]">
              <img
                src={activePin.sketchImageUrl}
                alt={`Bản vẽ tay #${activePin.pinNumber}`}
                onClick={() => setIsZoomed((z) => !z)}
                className={`rounded-lg bg-white shadow-lg transition-transform duration-200 cursor-zoom-in ${
                  isZoomed ? 'scale-150 origin-center cursor-zoom-out' : 'max-h-[55vh] w-auto object-contain'
                }`}
              />
            </div>

            <div className="p-4 bg-white border-t border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  Người ra bản vẽ: {activePin.signerName}
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  {formatDateTimeShort(activePin.createdAt)}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  <ShieldCheck className="w-3 h-3" />
                  Đã xác nhận chữ ký tươi
                </span>
              </div>

              {activePin.fieldNote && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-800 leading-relaxed">
                  <span className="font-bold text-slate-600">Ghi chú xử lý hiện trường: </span>
                  {activePin.fieldNote}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  Người ghim: <strong className="text-slate-700">{activePin.createdByName}</strong>
                </span>
                {canDeleteActivePin && (
                  confirmDeletePinId === activePin.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePinId(null)}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-700 cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!onDeletePin) return;
                          await onDeletePin(activePin.id);
                          closeViewer();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Xác nhận xóa ghim
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePinId(activePin.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 text-[11px] font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa ghim
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
