import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FilePlus2,
  FileText,
  FlaskConical,
  Layers,
  Loader2,
  MapPin,
  Plus,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDateVN } from '../../utils/formatters';
import { renderOverlayDiffCanvas, uploadDrawingAsset } from './drawingMediaUtils';
import {
  canUserPinFieldSketch,
  clearLocalDemoState,
  createDemoSeedSheets,
  formatNextRevLabel,
  getLatestRevisionPair,
  isRevisionUnacknowledgedByUser,
  notifyDrawingChangeToTeam,
  promoteDrawingFeatureToProduction,
  saveLocalDemoState,
  saveProjectDrawingsToSupabase,
} from './drawingSandboxState';
import { FieldSketchPinOverlay } from './FieldSketchPinOverlay';
import type {
  DrawingActor,
  DrawingRevision,
  DrawingSheet,
  DrawingsCompareMode,
  FieldSketchPin,
  ProjectDrawingsState,
} from './types';

interface DrawingRevisionComparePanelProps {
  projectId: string;
  projectCode: string;
  projectName: string;
  currentUser: DrawingActor;
  state: ProjectDrawingsState;
  onStateChange: (next: ProjectDrawingsState) => void;
  onClose: () => void;
}

function formatDateTimeLabel(iso: string): string {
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

export const DrawingRevisionComparePanel: React.FC<DrawingRevisionComparePanelProps> = ({
  projectId,
  projectCode,
  projectName,
  currentUser,
  state,
  onStateChange,
  onClose,
}) => {
  const isDemoMode = !state.isPromotedToProduction;
  const canCreatePin = canUserPinFieldSketch(currentUser.role);

  const [selectedSheetId, setSelectedSheetId] = useState<string>(
    () => state.sheets[0]?.id ?? ''
  );
  const [compareMode, setCompareMode] = useState<DrawingsCompareMode>('overlay');
  const [sliderPercent, setSliderPercent] = useState<number>(50);
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [isPinMode, setIsPinMode] = useState(false);
  const [selectedPinFromList, setSelectedPinFromList] = useState<string | null>(null);

  const [oldRevId, setOldRevId] = useState<string>('');
  const [newRevId, setNewRevId] = useState<string>('');

  const [showAddSheetModal, setShowAddSheetModal] = useState(false);
  const [newSheetCode, setNewSheetCode] = useState('');
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [newSheetDiscipline, setNewSheetDiscipline] = useState('Kiến trúc');
  const [newRevNote, setNewRevNote] = useState('');

  const [confirmPromote, setConfirmPromote] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [overlayDiffState, setOverlayDiffState] = useState<{
    status: 'idle' | 'rendering' | 'pixel' | 'css_fallback';
    diffRatio: number;
  }>({ status: 'idle', diffRatio: 0 });

  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sliderBoxRef = useRef<HTMLDivElement | null>(null);
  const revUploadInputRef = useRef<HTMLInputElement | null>(null);

  const activeSheet: DrawingSheet | null = useMemo(() => {
    if (state.sheets.length === 0) return null;
    return state.sheets.find((s) => s.id === selectedSheetId) ?? state.sheets[0] ?? null;
  }, [state.sheets, selectedSheetId]);

  // Keep selectedSheetId valid when sheets change
  useEffect(() => {
    if (activeSheet && activeSheet.id !== selectedSheetId) {
      setSelectedSheetId(activeSheet.id);
    }
  }, [activeSheet, selectedSheetId]);

  // Sync revision pair defaults whenever active sheet changes
  useEffect(() => {
    const pair = getLatestRevisionPair(activeSheet);
    setOldRevId(pair.prev?.id ?? '');
    setNewRevId(pair.latest?.id ?? '');
    setIsPinMode(false);
  }, [activeSheet?.id, activeSheet?.revisions.length]);

  const oldRevision: DrawingRevision | null = useMemo(() => {
    if (!activeSheet) return null;
    return (
      activeSheet.revisions.find((r) => r.id === oldRevId) ??
      (activeSheet.revisions.length >= 2
        ? activeSheet.revisions[activeSheet.revisions.length - 2]
        : null)
    );
  }, [activeSheet, oldRevId]);

  const newRevision: DrawingRevision | null = useMemo(() => {
    if (!activeSheet) return null;
    return (
      activeSheet.revisions.find((r) => r.id === newRevId) ??
      activeSheet.revisions[activeSheet.revisions.length - 1] ??
      null
    );
  }, [activeSheet, newRevId]);

  const canCompareImages = Boolean(
    oldRevision &&
      newRevision &&
      oldRevision.id !== newRevision.id &&
      oldRevision.fileKind === 'image' &&
      newRevision.fileKind === 'image'
  );

  // Render pixel-level Red/Blue Overlay Diff whenever active pair changes in overlay mode
  useEffect(() => {
    if (compareMode !== 'overlay' || !canCompareImages || !oldRevision || !newRevision) {
      setOverlayDiffState({ status: 'idle', diffRatio: 0 });
      return;
    }

    let cancelled = false;
    setOverlayDiffState({ status: 'rendering', diffRatio: 0 });

    const run = async () => {
      const canvas = diffCanvasRef.current;
      if (!canvas) {
        if (!cancelled) setOverlayDiffState({ status: 'css_fallback', diffRatio: 0 });
        return;
      }
      const res = await renderOverlayDiffCanvas(oldRevision.fileUrl, newRevision.fileUrl, canvas);
      if (cancelled) return;
      if (res.ok) {
        setOverlayDiffState({ status: 'pixel', diffRatio: res.diffRatio });
      } else {
        setOverlayDiffState({ status: 'css_fallback', diffRatio: 0 });
      }
    };

    const rafId = requestAnimationFrame(() => {
      void run();
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [compareMode, canCompareImages, oldRevision?.fileUrl, newRevision?.fileUrl]);

  const showToast = (kind: 'success' | 'error' | 'info', text: string) => {
    setToastMsg({ kind, text });
    window.setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const persistState = async (
    nextState: ProjectDrawingsState
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isDemoMode) {
      const res = saveLocalDemoState(projectId, nextState);
      if (res.ok) onStateChange(nextState);
      return res;
    }
    const res = await saveProjectDrawingsToSupabase(projectId, nextState);
    if (res.ok) onStateChange(nextState);
    return res;
  };

  const handleLoadDemoSeed = async () => {
    setIsBusy(true);
    const seedSheets = createDemoSeedSheets({
      id: currentUser.id,
      name: currentUser.name,
    });
    const nextState: ProjectDrawingsState = {
      ...state,
      sheets: [...seedSheets, ...state.sheets.filter((s) => !s.id.startsWith('demo-sheet-'))],
      updatedAt: new Date().toISOString(),
    };
    const res = await persistState(nextState);
    setIsBusy(false);
    if (res.ok) {
      setSelectedSheetId(seedSheets[0].id);
      setCompareMode('overlay');
      showToast('success', 'Đã nạp bộ bản vẽ Demo mẫu KT-01 (Rev.00 vs Rev.01).');
    } else {
      showToast('error', res.error || 'Không nạp được dữ liệu Demo.');
    }
  };

  const handleCreateSheet = async () => {
    const code = newSheetCode.trim().toUpperCase();
    const title = newSheetTitle.trim();
    if (!code || !title) {
      showToast('error', 'Vui lòng nhập đầy đủ Mã bản vẽ và Tên tờ bản vẽ.');
      return;
    }
    const newSheet: DrawingSheet = {
      id: `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      code,
      title,
      discipline: newSheetDiscipline.trim() || 'Kiến trúc',
      revisions: [],
      acknowledgements: [],
      pins: [],
      updatedAt: new Date().toISOString(),
    };
    const nextState: ProjectDrawingsState = {
      ...state,
      sheets: [newSheet, ...state.sheets],
      updatedAt: new Date().toISOString(),
    };
    const res = await persistState(nextState);
    if (res.ok) {
      setSelectedSheetId(newSheet.id);
      setNewSheetCode('');
      setNewSheetTitle('');
      setShowAddSheetModal(false);
      showToast('success', `Đã tạo tờ bản vẽ ${code}. Bấm "Tải Rev mới" để tải tệp.`);
    } else {
      showToast('error', res.error || 'Không tạo được tờ bản vẽ.');
    }
  };

  const handleUploadRevision = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeSheet) return;
    e.target.value = '';

    setIsBusy(true);
    const uploadRes = await uploadDrawingAsset(file, projectId, isDemoMode, {
      maxWidth: isDemoMode ? 1400 : 2200,
      quality: isDemoMode ? 0.72 : 0.82,
    });

    if (!uploadRes.ok || !uploadRes.url) {
      setIsBusy(false);
      showToast('error', uploadRes.error || 'Không thể tải tệp bản vẽ lên.');
      return;
    }

    const revLabel = formatNextRevLabel(activeSheet.revisions.length);
    const revision: DrawingRevision = {
      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      revLabel,
      fileName: uploadRes.fileName || file.name,
      fileUrl: uploadRes.url,
      mimeType: uploadRes.mimeType,
      fileKind: uploadRes.fileKind,
      width: uploadRes.width,
      height: uploadRes.height,
      note: newRevNote.trim() || undefined,
      uploadedByUserId: currentUser.id,
      uploadedByName: currentUser.name,
      uploadedAt: new Date().toISOString(),
    };

    const updatedSheets = state.sheets.map((s) =>
      s.id === activeSheet.id
        ? { ...s, revisions: [...s.revisions, revision], updatedAt: revision.uploadedAt }
        : s
    );

    const saveRes = await persistState({
      ...state,
      sheets: updatedSheets,
      updatedAt: revision.uploadedAt,
    });
    setIsBusy(false);

    if (!saveRes.ok) {
      showToast('error', saveRes.error || 'Lỗi lưu phiên bản bản vẽ.');
      return;
    }

    setNewRevNote('');
    if (activeSheet.revisions.length >= 1 && revision.fileKind === 'image') {
      setCompareMode('overlay');
    }

    if (!isDemoMode && activeSheet.revisions.length >= 1) {
      void notifyDrawingChangeToTeam({
        projectId,
        title: `Cập nhật bản vẽ ${activeSheet.code} (${revLabel})`,
        message: `[${projectCode}] ${currentUser.name} đã tải ${revLabel} cho tờ ${activeSheet.code} - ${activeSheet.title}. Vui lòng mở so sánh thay đổi và xác nhận đã nắm.`,
        type: 'danger',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR', 'QS'],
        entityId: revision.id,
      });
    }

    showToast(
      'success',
      `Đã tải ${revLabel} cho ${activeSheet.code}${
        isDemoMode ? ' (lưu nháp Demo)' : ' (đã nén & đồng bộ)'
      }.`
    );
  };

  const handleAcknowledgeChange = async () => {
    if (!activeSheet) return;
    const latest = activeSheet.revisions[activeSheet.revisions.length - 1];
    if (!latest) return;

    const alreadyAcked = activeSheet.acknowledgements.some(
      (a) => a.userId === currentUser.id && a.revisionId === latest.id
    );
    if (alreadyAcked) return;

    const now = new Date().toISOString();
    const updatedSheets = state.sheets.map((s) =>
      s.id === activeSheet.id
        ? {
            ...s,
            acknowledgements: [
              ...s.acknowledgements,
              {
                userId: currentUser.id,
                userName: currentUser.name,
                role: currentUser.role,
                revisionId: latest.id,
                acknowledgedAt: now,
              },
            ],
            updatedAt: now,
          }
        : s
    );

    const res = await persistState({
      ...state,
      sheets: updatedSheets,
      updatedAt: now,
    });
    if (res.ok) {
      showToast('success', `Đã xác nhận nắm thay đổi ${activeSheet.code} (${latest.revLabel}).`);
    } else {
      showToast('error', res.error || 'Không lưu được xác nhận.');
    }
  };

  const handleAddPin = async (pin: FieldSketchPin) => {
    if (!activeSheet) return { ok: false, error: 'Chưa chọn tờ bản vẽ.' };

    const updatedSheets = state.sheets.map((s) =>
      s.id === activeSheet.id
        ? { ...s, pins: [...s.pins, pin], updatedAt: pin.createdAt }
        : s
    );

    const res = await persistState({
      ...state,
      sheets: updatedSheets,
      updatedAt: pin.createdAt,
    });

    if (!res.ok) return res;

    if (!isDemoMode) {
      void notifyDrawingChangeToTeam({
        projectId,
        title: `Ghim bản vẽ tay #${pin.pinNumber} tại ${activeSheet.code}`,
        message: `[${projectCode}] ${currentUser.name} đã ghim bản vẽ tay có chữ ký tươi của ${pin.signerName} trên tờ ${activeSheet.code}.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'PM', 'SITE_SUPERVISOR', 'QS'],
        entityId: pin.id,
      });
    }

    showToast('success', `Đã ghim bản vẽ tay #${pin.pinNumber} có chữ ký tươi.`);
    return { ok: true };
  };

  const handleDeletePin = async (pinId: string) => {
    if (!activeSheet) return;
    const now = new Date().toISOString();
    const updatedSheets = state.sheets.map((s) =>
      s.id === activeSheet.id
        ? { ...s, pins: s.pins.filter((p) => p.id !== pinId), updatedAt: now }
        : s
    );
    const res = await persistState({
      ...state,
      sheets: updatedSheets,
      updatedAt: now,
    });
    if (res.ok) {
      showToast('info', 'Đã xóa ghim bản vẽ tay.');
    }
  };

  const handlePromoteToProduction = async () => {
    setIsBusy(true);
    const res = await promoteDrawingFeatureToProduction(
      projectId,
      { id: currentUser.id, name: currentUser.name },
      state.sheets
    );
    setIsBusy(false);
    setConfirmPromote(false);

    if (!res.ok) {
      showToast('error', res.error || 'Không thể áp dụng chính thức lên Supabase.');
      return;
    }

    onStateChange(res.state);
    setSelectedSheetId(res.state.sheets[0]?.id ?? '');
    showToast(
      'success',
      res.syncedToSupabase
        ? 'Đã Áp dụng & Merge chính thức! Tính năng đã mở cho Giám đốc, PM, Giám sát và QS.'
        : 'Đã kích hoạt chính thức (bộ nhớ cục bộ — chưa kết nối Supabase).'
    );
  };

  const handleClearDemoAndClose = () => {
    const empty = clearLocalDemoState(projectId);
    onStateChange(empty);
    setConfirmClearDemo(false);
    onClose();
  };

  const updateSliderFromClientX = (clientX: number) => {
    const rect = sliderBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSliderPercent(Math.max(0, Math.min(100, pct)));
  };

  const unackedLatest = activeSheet
    ? isRevisionUnacknowledgedByUser(activeSheet, currentUser.id)
    : false;
  const activeLatestRev = activeSheet?.revisions[activeSheet.revisions.length - 1] ?? null;
  const latestAcks = activeSheet && activeLatestRev
    ? activeSheet.acknowledgements.filter((a) => a.revisionId === activeLatestRev.id)
    : [];

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex flex-col"
      role="dialog"
      aria-label="Quản lý thay đổi bản vẽ & Ghim bản vẽ tay hiện trường"
    >
      {/* DEMO SANDBOX CONTROL BAR (Only visible before promoting to production) */}
      {isDemoMode && (
        <div className="bg-amber-400 text-slate-950 px-3 sm:px-5 py-2 border-b border-amber-500/70 shrink-0">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FlaskConical className="w-4 h-4 shrink-0 text-slate-900" />
              <p className="text-xs sm:text-[13px] font-extrabold leading-tight">
                CHẾ ĐỘ DEMO THỬ NGHIỆM
                <span className="hidden md:inline font-semibold text-slate-800">
                  {' '}
                  — Chỉ Giám đốc nhìn thấy. Dữ liệu lưu nháp riêng, không ghi đè dự án thật.
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setConfirmClearDemo(false);
                  setConfirmPromote(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer shadow-xs transition-colors"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>Áp dụng & Merge vào App chính thức</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setConfirmPromote(false);
                  setConfirmClearDemo(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900/10 hover:bg-rose-600 hover:text-white text-slate-950 text-xs font-bold cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Xóa dữ liệu Demo / Đóng</span>
                <span className="sm:hidden">Xóa Demo</span>
              </button>
            </div>
          </div>

          {confirmPromote && (
            <div className="max-w-[1440px] mx-auto mt-2 rounded-xl bg-white border border-emerald-300 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 shadow-sm">
              <p className="font-semibold">
                Xác nhận bật chính thức nút <strong className="text-slate-950">📐 Bản vẽ & Xử lý HT</strong> cho toàn bộ{' '}
                <strong>Giám đốc, PM, Giám sát và QS</strong>? (Dữ liệu Demo nháp sẽ tự dọn sạch để dự án thật gọn gàng.)
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmPromote(false)}
                  className="px-3 py-1 rounded-lg border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handlePromoteToProduction}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer"
                >
                  {isBusy ? 'Đang áp dụng...' : 'Xác nhận Merge chính thức'}
                </button>
              </div>
            </div>
          )}

          {confirmClearDemo && (
            <div className="max-w-[1440px] mx-auto mt-2 rounded-xl bg-white border border-rose-300 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 shadow-sm">
              <p className="font-semibold">
                Xóa toàn bộ dữ liệu thử nghiệm nháp của dự án <strong>{projectCode}</strong> và đóng cửa sổ Demo?
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmClearDemo(false)}
                  className="px-3 py-1 rounded-lg border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleClearDemoAndClose}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer"
                >
                  Xóa sạch & Đóng
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MAIN HEADER */}
      <header className="bg-slate-900 text-white px-3 sm:px-5 py-2.5 border-b border-slate-700 shrink-0">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-extrabold truncate">
                {isDemoMode ? 'Demo So sánh Bản vẽ & Xử lý Hiện trường' : 'Bản vẽ & Xử lý Hiện trường'}
              </h2>
            </div>
            <p className="text-[11px] text-slate-300 truncate font-mono-tabular">
              {projectCode} · {projectName}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isDemoMode && (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleLoadDemoSeed}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] sm:text-xs font-bold cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Nạp bản vẽ Demo mẫu</span>
                <span className="sm:hidden">Mẫu Demo</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* BODY */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row bg-slate-100 overflow-hidden">
        {/* LEFT SIDEBAR: Drawing Sheets */}
        <aside className="w-full lg:w-72 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0 max-h-44 lg:max-h-none">
          <div className="px-3 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Danh mục bản vẽ ({state.sheets.length})
            </span>
            <button
              type="button"
              onClick={() => setShowAddSheetModal(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm tờ
            </button>
          </div>

          <div className="flex-1 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto p-2 flex lg:flex-col gap-1.5">
            {state.sheets.length === 0 ? (
              <div className="p-3 text-center text-xs text-slate-500 w-full">
                Chưa có tờ bản vẽ nào.
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAddSheetModal(true)}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold cursor-pointer"
                  >
                    + Tạo tờ đầu tiên
                  </button>
                  {isDemoMode && (
                    <button
                      type="button"
                      onClick={handleLoadDemoSeed}
                      className="px-2.5 py-1 rounded-lg bg-cyan-50 text-cyan-800 border border-cyan-200 text-[11px] font-bold cursor-pointer"
                    >
                      Nạp mẫu KT-01
                    </button>
                  )}
                </div>
              </div>
            ) : (
              state.sheets.map((sheet) => {
                const isSelected = activeSheet?.id === sheet.id;
                const needsAck = isRevisionUnacknowledgedByUser(sheet, currentUser.id);
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => setSelectedSheetId(sheet.id)}
                    className={`relative shrink-0 w-52 lg:w-full text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-extrabold text-slate-900 font-mono-tabular truncate">
                        {sheet.code}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {needsAck && (
                          <span
                            className="w-2 h-2 rounded-full bg-rose-600 ring-2 ring-rose-100"
                            title="Có thay đổi mới chưa xác nhận"
                          />
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold tabular-nums">
                          {sheet.revisions.length} Rev
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] font-semibold text-slate-600 truncate mt-0.5">
                      {sheet.title}
                    </p>
                    {sheet.pins.length > 0 && (
                      <p className="text-[10px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3" />
                        {sheet.pins.length} ghim bản vẽ tay
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT MAIN VIEWPORT */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {!activeSheet ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
              <div className="w-14 h-14 rounded-2xl bg-slate-200/80 flex items-center justify-center text-slate-500">
                <Layers className="w-7 h-7" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-base font-extrabold text-slate-900">
                  Sẵn sàng quản lý thay đổi bản vẽ & ghim bản vẽ tay
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Tải ít nhất 2 phiên bản (`Rev.00`, `Rev.01`) để bật so sánh chồng màu Đỏ/Xanh,
                  thanh kéo trượt Before/After và ghim ảnh bản vẽ tay có chữ ký tươi.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {isDemoMode && (
                  <button
                    type="button"
                    onClick={handleLoadDemoSeed}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                  >
                    <Sparkles className="w-4 h-4" />
                    Nạp bộ bản vẽ Demo mẫu (KT-01)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAddSheetModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                >
                  <FilePlus2 className="w-4 h-4" />
                  Tạo tờ bản vẽ mới
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* TOOLBAR */}
              <div className="bg-white border-b border-slate-200 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div className="min-w-0 mr-1">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                      {activeSheet.code} · {activeSheet.title}
                    </p>
                  </div>

                  {/* Compare Mode Switcher */}
                  {canCompareImages && (
                    <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setCompareMode('overlay')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                          compareMode === 'overlay'
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Chồng màu Đỏ/Xanh
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompareMode('slider')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                          compareMode === 'slider'
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Thanh kéo trượt
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompareMode('latest')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                          compareMode === 'latest'
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Bản mới
                      </button>
                    </div>
                  )}

                  {/* Rev selectors when >= 2 revs */}
                  {activeSheet.revisions.length >= 2 && (
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                      <select
                        value={oldRevision?.id ?? ''}
                        onChange={(e) => setOldRevId(e.target.value)}
                        className="rounded-lg border border-rose-300 bg-rose-50 text-rose-800 px-2 py-1 font-bold outline-none"
                      >
                        {activeSheet.revisions.map((r) => (
                          <option key={r.id} value={r.id}>
                            Cũ: {r.revLabel}
                          </option>
                        ))}
                      </select>
                      <span>→</span>
                      <select
                        value={newRevision?.id ?? ''}
                        onChange={(e) => setNewRevId(e.target.value)}
                        className="rounded-lg border border-sky-300 bg-sky-50 text-sky-800 px-2 py-1 font-bold outline-none"
                      >
                        {activeSheet.revisions.map((r) => (
                          <option key={r.id} value={r.id}>
                            Mới: {r.revLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Right Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    ref={revUploadInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                    onChange={handleUploadRevision}
                    className="hidden"
                  />
                  <input
                    type="text"
                    value={newRevNote}
                    onChange={(e) => setNewRevNote(e.target.value)}
                    placeholder="Ghi chú thay đổi Rev mới..."
                    className="hidden xl:block w-44 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => revUploadInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer shadow-xs"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>Tải {formatNextRevLabel(activeSheet.revisions.length)}</span>
                  </button>

                  {canCreatePin && newRevision?.fileKind === 'image' && (
                    <button
                      type="button"
                      onClick={() => setIsPinMode((p) => !p)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                        isPinMode
                          ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-600'
                          : 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>
                        {isPinMode ? 'Đang chọn tọa độ...' : 'Ghim bản vẽ tay hiện trường'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* RED ALERT STRIP FOR UNACKNOWLEDGED CHANGE */}
              {unackedLatest && activeLatestRev && (
                <div className="bg-rose-50 border-b border-rose-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-start gap-2 text-xs text-rose-950">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-extrabold">
                        Cảnh báo thay đổi thiết kế: {activeLatestRev.revLabel}
                        {overlayDiffState.status === 'pixel' && overlayDiffState.diffRatio > 0
                          ? ` · Khác biệt ~${overlayDiffState.diffRatio}% diện tích`
                          : ''}
                      </p>
                      <p className="text-[11px] text-rose-800">
                        {activeLatestRev.note || 'Đã có phiên bản bản vẽ mới cập nhật.'} · Người tải:{' '}
                        <strong>{activeLatestRev.uploadedByName}</strong> ({formatDateTimeLabel(activeLatestRev.uploadedAt)})
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleAcknowledgeChange}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer shrink-0 shadow-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Xác nhận đã nắm thay đổi
                  </button>
                </div>
              )}

              {/* VIEWPORT CANVAS */}
              <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-4 bg-slate-200/70 flex flex-col items-center">
                {!newRevision ? (
                  <div className="m-auto rounded-2xl border-2 border-dashed border-slate-400 bg-white/80 p-8 text-center max-w-md space-y-3">
                    <Upload className="w-8 h-8 text-blue-600 mx-auto" />
                    <p className="text-sm font-extrabold text-slate-900">
                      Tờ {activeSheet.code} chưa có tệp bản vẽ
                    </p>
                    <p className="text-xs text-slate-600">
                      Hỗ trợ ảnh (`.jpg`, `.png`, `.webp` — tự động nén max 2200px) hoặc `.pdf`.
                    </p>
                    <button
                      type="button"
                      onClick={() => revUploadInputRef.current?.click()}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
                    >
                      Tải Rev.00 ngay
                    </button>
                  </div>
                ) : newRevision.fileKind === 'pdf' ? (
                  <div className="w-full max-w-5xl flex-1 min-h-[420px] bg-white rounded-xl border border-slate-300 shadow-sm overflow-hidden flex flex-col">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 truncate">
                        <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                        {newRevision.revLabel} · {newRevision.fileName}
                      </span>
                      <a
                        href={newRevision.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold shrink-0"
                      >
                        Mở PDF toàn màn hình
                      </a>
                    </div>
                    <iframe
                      src={newRevision.fileUrl}
                      title={newRevision.fileName}
                      className="w-full flex-1 min-h-[420px]"
                    />
                    <p className="px-3 py-1.5 bg-amber-50 border-t border-amber-200 text-[11px] text-amber-900 font-semibold">
                      Lưu ý: So sánh chồng màu Đỏ/Xanh, thanh kéo trượt và ghim tọa độ hoạt động trực tiếp trên ảnh bản vẽ (`.jpg`, `.png`, `.webp`).
                    </p>
                  </div>
                ) : (
                  <div className="w-full max-w-5xl space-y-2">
                    {/* Legend when in overlay mode */}
                    {canCompareImages && compareMode === 'overlay' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-xs bg-red-600 inline-block" />
                            Nét cũ / Bỏ ({oldRevision?.revLabel})
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-xs bg-sky-500 inline-block" />
                            Nét mới / Đổi ({newRevision?.revLabel})
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-slate-300">
                            <span className="w-3 h-3 rounded-xs bg-slate-400 inline-block" />
                            Không đổi
                          </span>
                        </div>
                        {overlayDiffState.status === 'rendering' && (
                          <span className="inline-flex items-center gap-1 text-cyan-300">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Đang chồng nét...
                          </span>
                        )}
                        {overlayDiffState.status === 'pixel' && (
                          <span className="text-amber-300 font-mono-tabular">
                            Biến động: {overlayDiffState.diffRatio}%
                          </span>
                        )}
                      </div>
                    )}

                    {/* Drawing Image Frame + Pin Overlay */}
                    <div
                      ref={sliderBoxRef}
                      onPointerMove={(e) => {
                        if (isDraggingSlider && compareMode === 'slider') {
                          updateSliderFromClientX(e.clientX);
                        }
                      }}
                      onPointerUp={() => setIsDraggingSlider(false)}
                      onPointerLeave={() => setIsDraggingSlider(false)}
                      className="relative w-full rounded-xl overflow-hidden bg-white shadow-lg border border-slate-300 select-none touch-none"
                    >
                      {canCompareImages && compareMode === 'overlay' && oldRevision ? (
                        <>
                          <canvas
                            ref={diffCanvasRef}
                            className={`w-full h-auto block bg-white ${
                              overlayDiffState.status === 'css_fallback' ? 'hidden' : ''
                            }`}
                          />
                          {overlayDiffState.status === 'css_fallback' && (
                            <div className="relative w-full bg-white">
                              <img
                                src={oldRevision.fileUrl}
                                alt={oldRevision.revLabel}
                                className="w-full h-auto block opacity-75"
                                style={{ filter: 'sepia(1) hue-rotate(-50deg) saturate(5)' }}
                              />
                              <img
                                src={newRevision.fileUrl}
                                alt={newRevision.revLabel}
                                className="absolute inset-0 w-full h-full object-contain mix-blend-multiply opacity-85"
                                style={{ filter: 'sepia(1) hue-rotate(165deg) saturate(5)' }}
                              />
                            </div>
                          )}
                        </>
                      ) : canCompareImages && compareMode === 'slider' && oldRevision ? (
                        <div className="relative w-full bg-white">
                          <img
                            src={newRevision.fileUrl}
                            alt={newRevision.revLabel}
                            draggable={false}
                            className="w-full h-auto block"
                          />
                          <div
                            className="absolute inset-0 overflow-hidden"
                            style={{ clipPath: `inset(0 ${100 - sliderPercent}% 0 0)` }}
                          >
                            <img
                              src={oldRevision.fileUrl}
                              alt={oldRevision.revLabel}
                              draggable={false}
                              className="w-full h-full object-contain bg-white"
                            />
                          </div>
                          {/* Labels */}
                          <span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-rose-600/90 text-white text-[11px] font-extrabold shadow">
                            Cũ: {oldRevision.revLabel}
                          </span>
                          <span className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded bg-sky-600/90 text-white text-[11px] font-extrabold shadow">
                            Mới: {newRevision.revLabel}
                          </span>
                          {/* Draggable vertical handle */}
                          {!isPinMode && (
                            <div
                              style={{ left: `${sliderPercent}%` }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                                setIsDraggingSlider(true);
                                updateSliderFromClientX(e.clientX);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className="absolute inset-y-0 w-1 -translate-x-1/2 bg-slate-900 shadow-[0_0_0_2px_rgba(255,255,255,0.85)] cursor-ew-resize z-30 flex items-center justify-center"
                            >
                              <div className="w-9 h-9 rounded-full bg-slate-900 border-2 border-white shadow-lg text-white flex items-center justify-center text-xs font-extrabold">
                                ⇄
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <img
                          src={newRevision.fileUrl}
                          alt={newRevision.revLabel}
                          draggable={false}
                          className="w-full h-auto block"
                        />
                      )}

                      {/* Field Sketch Pin Overlay */}
                      <FieldSketchPinOverlay
                        projectId={projectId}
                        sheetId={activeSheet.id}
                        revisionId={newRevision.id}
                        pins={activeSheet.pins}
                        isPinMode={isPinMode}
                        isDemoMode={isDemoMode}
                        currentUser={currentUser}
                        canCreatePin={canCreatePin}
                        onExitPinMode={() => setIsPinMode(false)}
                        onAddPin={handleAddPin}
                        onDeletePin={handleDeletePin}
                        externalSelectedPinId={selectedPinFromList}
                        onExternalSelectedPinClear={() => setSelectedPinFromList(null)}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* COMPACT BOTTOM STRIP: Pins quick-jump & Acknowledgements */}
              <div className="bg-white border-t border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-bold text-slate-600">Ghim hiện trường:</span>
                  {activeSheet.pins.length === 0 ? (
                    <span className="text-slate-400">Chưa có ghim nào</span>
                  ) : (
                    activeSheet.pins.map((pin) => (
                      <button
                        key={pin.id}
                        type="button"
                        onClick={() => setSelectedPinFromList(pin.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold cursor-pointer"
                      >
                        <MapPin className="w-3 h-3" />
                        #{pin.pinNumber} · {pin.signerName}
                      </button>
                    ))
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  {latestAcks.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Đã nắm: {latestAcks.map((a) => a.userName).join(', ')}
                    </span>
                  )}
                  <span className="text-slate-400 hidden sm:inline">
                    Thông báo: Giám đốc, PM, Giám sát, QS
                  </span>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Add Sheet Modal */}
      {showAddSheetModal && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setShowAddSheetModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-extrabold">Tạo tờ bản vẽ mới</h3>
              <button
                type="button"
                onClick={() => setShowAddSheetModal(false)}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs sm:text-sm">
              <label className="block">
                <span className="text-xs font-bold text-slate-700">
                  Mã tờ bản vẽ <span className="text-rose-600">*</span>
                </span>
                <input
                  type="text"
                  value={newSheetCode}
                  onChange={(e) => setNewSheetCode(e.target.value)}
                  placeholder="VD: KT-02, KC-05, MEP-01"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-slate-700">
                  Tên hạng mục / tờ bản vẽ <span className="text-rose-600">*</span>
                </span>
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  placeholder="VD: Mặt bằng bố trí trần tầng 3"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-slate-700">Bộ môn</span>
                <select
                  value={newSheetDiscipline}
                  onChange={(e) => setNewSheetDiscipline(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500 bg-white"
                >
                  <option value="Kiến trúc">Kiến trúc</option>
                  <option value="Kết cấu">Kết cấu</option>
                  <option value="MEP / Cơ điện">MEP / Cơ điện</option>
                  <option value="Nội thất">Nội thất</option>
                  <option value="PCCC">PCCC</option>
                  <option value="Hạ tầng">Hạ tầng</option>
                </select>
              </label>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddSheetModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleCreateSheet}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
              >
                Tạo tờ bản vẽ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] px-4 py-2.5 rounded-xl shadow-xl border text-xs font-bold max-w-[92vw] text-center ${
            toastMsg.kind === 'success'
              ? 'bg-emerald-700 text-white border-emerald-500'
              : toastMsg.kind === 'error'
              ? 'bg-rose-700 text-white border-rose-500'
              : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {toastMsg.text}
        </div>
      )}
    </div>
  );
};
