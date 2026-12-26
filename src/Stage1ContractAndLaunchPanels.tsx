import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSearch,
  FileUp,
  Loader2,
  Lock,
  Pencil,
  Printer,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  ContractPrepStepState,
  PreliminaryScheduleData,
  Project,
  ProjectContractManagement,
  ProjectPaymentStageForm,
  UserAccount,
} from '../types/nikkoh';
import {
  canEditPreliminarySchedule,
  canIssueLaunchOrder,
  canViewContractAndPaymentWarnings,
  computeStage1ContractGradient,
  downloadQaErrorReportFile,
  exportStandardDocumentToPdfPrint,
  getEffectiveContractManagement,
  isLaunchOrderActive,
  upsertPartnerProfileFromContractExtraction,
} from '../utils/contractWorkflow';
import {
  auditContractDraftWithAi,
  extractPreliminaryScheduleWithAi,
  extractSignedContractTermsWithAi,
} from '../services/contractAiService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../utils/clientPayments';
import { formatDateVN, formatVND } from '../utils/formatters';

interface Stage1ScheduleProps {
  project: Project;
  currentUser: UserAccount;
  onSavePreliminarySchedule?: (
    projectId: string,
    schedule: PreliminaryScheduleData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onIssueLaunchOrder?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

type PrepCardKey = 'contract' | 'shopDrawing' | 'registration';
type PrepCompletedMap = Partial<Record<PrepCardKey, boolean>>;
type PreliminaryScheduleWithPrepFlags = PreliminaryScheduleData & {
  prepCompleted?: PrepCompletedMap;
};

export const Stage1PreliminaryScheduleAndLaunchPanel: React.FC<Stage1ScheduleProps> = ({
  project,
  currentUser,
  onSavePreliminarySchedule,
  onIssueLaunchOrder,
}) => {
  const canEdit = canEditPreliminarySchedule(currentUser);
  const canLaunch = canIssueLaunchOrder(currentUser);
  const canQuickCompletePrep =
    canEdit ||
    (['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PROJECT_MANAGER'] as readonly string[]).includes(
      currentUser.role
    );
  const isProjectFinished =
    project.stage === 'COMPLETED' ||
    Boolean(project.completedDate) ||
    Boolean(project.handoverAccepted) ||
    Boolean(project.settlementCompletedDate);

  const initial = (project.preliminarySchedule ?? {}) as PreliminaryScheduleWithPrepFlags;
  const [draft, setDraft] = useState<PreliminaryScheduleData>({
    prepContractStart: initial.prepContractStart ?? project.startDate ?? '',
    prepContractEnd: initial.prepContractEnd ?? project.initiationData?.clientContract?.expectedSignDate ?? '',
    shopDrawingStart: initial.shopDrawingStart ?? '',
    shopDrawingEnd: initial.shopDrawingEnd ?? '',
    registrationStart: initial.registrationStart ?? '',
    registrationEnd: initial.registrationEnd ?? '',
    constructionStart: initial.constructionStart ?? project.startDate ?? '',
    constructionEnd: initial.constructionEnd ?? project.endDate ?? '',
    sourceFileUrl: initial.sourceFileUrl,
    sourceFileName: initial.sourceFileName,
    milestones: initial.milestones ?? [],
  });
  const [prepCompleted, setPrepCompleted] = useState<PrepCompletedMap>(
    () => initial.prepCompleted ?? {}
  );

  const [launchNote, setLaunchNote] = useState('');
  const [busyAi, setBusyAi] = useState(false);
  const [scheduleAiProgressText, setScheduleAiProgressText] = useState('');
  const [busySave, setBusySave] = useState(false);
  const [busyQuickKey, setBusyQuickKey] = useState<PrepCardKey | null>(null);
  const [busyLaunch, setBusyLaunch] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [editingPrepCardKey, setEditingPrepCardKey] = useState<string | null>(null);
  const [activeTooltipCardKey, setActiveTooltipCardKey] = useState<string | null>(null);

  useEffect(() => {
    const nextInit = (project.preliminarySchedule ?? {}) as PreliminaryScheduleWithPrepFlags;
    setDraft({
      prepContractStart: nextInit.prepContractStart ?? project.startDate ?? '',
      prepContractEnd:
        nextInit.prepContractEnd ?? project.initiationData?.clientContract?.expectedSignDate ?? '',
      shopDrawingStart: nextInit.shopDrawingStart ?? '',
      shopDrawingEnd: nextInit.shopDrawingEnd ?? '',
      registrationStart: nextInit.registrationStart ?? '',
      registrationEnd: nextInit.registrationEnd ?? '',
      constructionStart: nextInit.constructionStart ?? project.startDate ?? '',
      constructionEnd: nextInit.constructionEnd ?? project.endDate ?? '',
      sourceFileUrl: nextInit.sourceFileUrl,
      sourceFileName: nextInit.sourceFileName,
      milestones: nextInit.milestones ?? [],
    });
    setPrepCompleted(nextInit.prepCompleted ?? {});
  }, [project.id, project.preliminarySchedule]);

  const launchActive = isLaunchOrderActive(project.launchOrder);

  const formatDateDdMmYyyy = (iso?: string): string => {
    if (!iso) return '--/--/----';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
    if (!m) return iso;
    return `${m[3]}/${m[2]}/${m[1]}`;
  };

  const evaluatePrepTimelineCard = (
    startIso?: string,
    endIso?: string,
    isCompleted?: boolean
  ) => {
    const now = new Date();
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const parseUtc = (v?: string) => {
      if (!v) return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
      if (!m) return null;
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    };
    const startMs = parseUtc(startIso);
    const endMs = parseUtc(endIso);
    const msPerDay = 1000 * 60 * 60 * 24;

    if (isCompleted) {
      return {
        isOverdue: false,
        overdueDays: 0,
        daysLeft: 0,
        fillPct: 100,
        overflowPct: 0,
        tooltipText: '✓ Đã hoàn thành',
        statusTone: 'done' as const,
      };
    }

    if (endMs === null) {
      return {
        isOverdue: false,
        overdueDays: 0,
        daysLeft: null as number | null,
        fillPct: 18,
        overflowPct: 0,
        tooltipText: 'Chưa thiết lập mốc hạn',
        statusTone: 'neutral' as const,
      };
    }

    const daysDiff = Math.round((endMs - todayUtc) / msPerDay);
    if (daysDiff < 0) {
      const overdueDays = Math.abs(daysDiff);
      // Track is 0..80% (scheduled span), 80..100% is overdue visual overflow zone
      const overflowPct = Math.min(20, Math.max(6, Math.round(overdueDays * 2.5)));
      return {
        isOverdue: true,
        overdueDays,
        daysLeft: daysDiff,
        fillPct: 80,
        overflowPct,
        tooltipText: `⚠️ Trễ hạn ${overdueDays} ngày`,
        statusTone: 'overdue' as const,
      };
    }

    let elapsedRatio = 0.35;
    if (startMs !== null && endMs > startMs) {
      elapsedRatio = Math.max(0.08, Math.min(0.96, (todayUtc - startMs) / (endMs - startMs)));
    } else if (daysDiff <= 3) {
      elapsedRatio = 0.88;
    } else if (daysDiff <= 7) {
      elapsedRatio = 0.68;
    }

    return {
      isOverdue: false,
      overdueDays: 0,
      daysLeft: daysDiff,
      fillPct: Math.round(elapsedRatio * 100),
      overflowPct: 0,
      tooltipText: daysDiff === 0 ? 'Đến hạn hôm nay' : `Còn ${daysDiff} ngày`,
      statusTone: daysDiff <= 3 ? ('warning' as const) : ('active' as const),
    };
  };

  const handleUploadScheduleFile = async (file?: File | null) => {
    if (!file) return;
    setBusyAi(true);
    setScheduleAiProgressText('Đang tải file tiến độ lên hệ thống...');
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'preliminary-schedules', project.id);
      if (!up.ok || !up.publicUrl) {
        setFeedback({ type: 'err', text: up.error || 'Không thể tải file Tiến độ sơ bộ.' });
        return;
      }
      const aiRes = await extractPreliminaryScheduleWithAi(file, (p) =>
        setScheduleAiProgressText(p.message)
      );
      if (!aiRes.ok || !aiRes.data) {
        setDraft((prev) => ({
          ...prev,
          sourceFileUrl: up.publicUrl!,
          sourceFileName: up.fileName || file.name,
        }));
        setFeedback({
          type: 'err',
          text:
            aiRes.error ||
            'Đã lưu file Tiến độ sơ bộ nhưng AI chưa đọc được ngày tự động — vui lòng nhập tay bên dưới.',
        });
        return;
      }
      const ext = aiRes.data;
      const merged: PreliminaryScheduleWithPrepFlags = {
        prepContractStart: ext.prepContractStart || draft.prepContractStart,
        prepContractEnd: ext.prepContractEnd || draft.prepContractEnd,
        shopDrawingStart: ext.shopDrawingStart || draft.shopDrawingStart,
        shopDrawingEnd: ext.shopDrawingEnd || draft.shopDrawingEnd,
        registrationStart: ext.registrationStart || draft.registrationStart,
        registrationEnd: ext.registrationEnd || draft.registrationEnd,
        constructionStart: ext.constructionStart || draft.constructionStart,
        constructionEnd: ext.constructionEnd || draft.constructionEnd,
        sourceFileUrl: up.publicUrl,
        sourceFileName: up.fileName || file.name,
        milestones: ext.milestones ?? draft.milestones ?? [],
        prepCompleted,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      setDraft(merged);
      if (onSavePreliminarySchedule) {
        await onSavePreliminarySchedule(project.id, merged as PreliminaryScheduleData);
      }
      setFeedback({
        type: 'ok',
        text: `AI đã đọc file "${file.name}" và cập nhật tự động các mốc Tiến độ sơ bộ lên hệ thống cảnh báo.`,
      });
    } finally {
      setBusyAi(false);
      setScheduleAiProgressText('');
    }
  };

  const handleSaveManual = async () => {
    if (!onSavePreliminarySchedule) return;
    setBusySave(true);
    try {
      const payload: PreliminaryScheduleWithPrepFlags = {
        ...draft,
        prepCompleted,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      const res = await onSavePreliminarySchedule(
        project.id,
        payload as PreliminaryScheduleData
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu Tiến độ sơ bộ.' });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Đã lưu Tiến độ sơ bộ & đồng bộ sang hệ thống cảnh báo tiến trình Hợp đồng / Quyết toán.',
        });
      }
    } finally {
      setBusySave(false);
    }
  };

  const handleToggleQuickPrepComplete = async (
    key: PrepCardKey,
    title: string,
    currentlyManualDone: boolean
  ) => {
    const nextDone = !currentlyManualDone;
    const prevFlags = prepCompleted;
    const nextFlags: PrepCompletedMap = {
      ...prepCompleted,
      [key]: nextDone,
    };
    setPrepCompleted(nextFlags);
    if (nextDone && editingPrepCardKey === key) {
      setEditingPrepCardKey(null);
    }
    if (!onSavePreliminarySchedule) {
      setFeedback({
        type: 'ok',
        text: nextDone
          ? `✓ Đã đánh dấu hoàn thành "${title}".`
          : `Đã bỏ đánh dấu hoàn thành "${title}".`,
      });
      return;
    }
    setBusyQuickKey(key);
    try {
      const payload: PreliminaryScheduleWithPrepFlags = {
        ...draft,
        prepCompleted: nextFlags,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      const res = await onSavePreliminarySchedule(
        project.id,
        payload as PreliminaryScheduleData
      );
      if (!res.ok) {
        setPrepCompleted(prevFlags);
        setFeedback({
          type: 'err',
          text: res.error || `Không thể cập nhật trạng thái hoàn thành cho "${title}".`,
        });
      } else {
        setFeedback({
          type: 'ok',
          text: nextDone
            ? `✓ Đã đánh dấu hoàn thành "${title}" và đồng bộ lên hệ thống.`
            : `Đã mở lại theo dõi tiến độ cho "${title}".`,
        });
      }
    } finally {
      setBusyQuickKey(null);
    }
  };

  const handleTriggerLaunchOrder = async () => {
    if (!onIssueLaunchOrder) return;
    setBusyLaunch(true);
    try {
      const res = await onIssueLaunchOrder(project.id, launchNote);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể ban hành Lệnh Khởi Công.' });
      } else {
        setLaunchNote('');
        setFeedback({
          type: 'ok',
          text: '🚀 Đã ban hành Lệnh Khởi Công 12h! PM & đội dự án đã được mở khóa triển khai thi công, lập PR/PO và trình mẫu ngay lập tức.',
        });
      }
    } finally {
      setBusyLaunch(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Khối 1: Lệnh Khởi Công 12h — CHỈ hiển thị cho Giám đốc trên dự án mới khởi tạo, chưa có lệnh khởi công, chưa thi công/chưa hoàn thành */}
      {(() => {
        const isCompletedOrSettled =
          project.stage === 'COMPLETED' ||
          Boolean(project.completedDate) ||
          Boolean(project.settlementCompletedDate) ||
          Boolean(project.handoverAccepted) ||
          Boolean(project.bonusSettlement);
        const hasExistingExecutionData =
          Boolean(project.launchOrder?.issuedAt) ||
          (project.purchaseOrders?.length ?? 0) > 0 ||
          (project.dailyReports?.length ?? 0) > 0 ||
          (project.expenses?.length ?? 0) > 0 ||
          (project.scheduleTasks ?? []).some((t) => (Number(t.actualProgress) || 0) > 0);
        const shouldShowLaunchOrderCard =
          currentUser.role === 'SUPER_ADMIN' &&
          canLaunch &&
          !isCompletedOrSettled &&
          !hasExistingExecutionData;

        if (!shouldShowLaunchOrderCard) return null;

        return (
          <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50/70 to-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Rocket className="w-5 h-5 text-orange-600" />
                  <h4 className="text-sm font-extrabold text-slate-900">
                    Lệnh Khởi Công — Đồng ý thực hiện dự án (Ghim thông báo 12 giờ)
                  </h4>
                </div>
                <p className="text-xs text-slate-700 max-w-2xl">
                  Khi Giám đốc bấm <strong>🚀 Đồng ý thực hiện dự án</strong>, hệ thống lập tức mở khóa cho PM &amp; nhân sự triển khai công trình, lập PR/PO, trình duyệt vật tư mà không cần chờ xong Hợp đồng / Tạm ứng đợt 1 (cảnh báo hoàn thiện Hợp đồng vẫn chạy song song), đồng thời ghim Banner đếm ngược <strong>12 giờ</strong> tới toàn bộ nhân sự liên quan.
                </p>
              </div>
              {launchActive && project.launchOrder && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-extrabold">
                  <CheckCircle2 className="w-4 h-4" />
                  Đang có hiệu lực (Giám đốc {project.launchOrder.issuedByName})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <input
                type="text"
                value={launchNote}
                onChange={(e) => setLaunchNote(e.target.value)}
                placeholder="Ghi chú chỉ đạo khởi công của Giám đốc (không bắt buộc)..."
                className="flex-1 min-w-[240px] px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
              />
              <button
                type="button"
                disabled={busyLaunch}
                data-testid="director-issue-launch-order-btn"
                onClick={() => void handleTriggerLaunchOrder()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-orange-600 to-rose-600 hover:from-orange-700 hover:to-rose-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-md cursor-pointer shrink-0"
              >
                <Rocket className="w-4 h-4" />
                {busyLaunch ? 'Đang phát lệnh...' : '🚀 Đồng ý thực hiện dự án'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Khối 2: Tiến độ sơ bộ (Tải Excel/PDF/Ảnh -> AI bóc tách HOẶC nhập tay) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-indigo-600" />
              Tiến độ sơ bộ (GĐ Chuẩn bị &amp; GĐ Thi công)
            </h4>
            <p className="text-xs text-slate-500">
              Giám đốc / GĐDA tải file Excel, PDF, Ảnh chụp tiến độ để AI tự đọc các mốc ngày hoặc nhập tay trực tiếp.
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer">
                {busyAi ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {scheduleAiProgressText || 'AI đang trích xuất...'}
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Tải file Tiến độ &amp; AI đọc mốc
                  </>
                )}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,image/*"
                  disabled={busyAi}
                  onChange={(e) => void handleUploadScheduleFile(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                disabled={busySave}
                onClick={() => void handleSaveManual()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {busySave ? 'Đang lưu...' : 'Lưu Tiến độ sơ bộ'}
              </button>
            </div>
          )}
        </div>

        {draft.sourceFileUrl && (
          <div className="text-xs text-indigo-700 font-semibold flex items-center gap-1.5">
            <FileUp className="w-3.5 h-3.5" />
            File Tiến độ sơ bộ đã tải:{' '}
            <a href={draft.sourceFileUrl} target="_blank" rel="noreferrer" className="underline">
              {draft.sourceFileName || 'Xem tệp'}
            </a>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Thời gian chuẩn bị — 3 Thẻ dải màu Gradient 3 tầng trực quan */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="font-extrabold text-slate-800 uppercase tracking-wide text-[11px]">
              1. Thời gian chuẩn bị
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    key: 'contract' as const,
                    title: 'Hợp đồng',
                    startKey: 'prepContractStart' as const,
                    endKey: 'prepContractEnd' as const,
                    autoCompleted:
                      isProjectFinished ||
                      Boolean(project.contractManagement?.signedFileUrl) ||
                      project.contractManagement?.status === 'SIGNED' ||
                      Boolean(project.initiationData?.clientContract?.signedDate),
                    completed:
                      isProjectFinished ||
                      Boolean(prepCompleted.contract) ||
                      Boolean(project.contractManagement?.signedFileUrl) ||
                      project.contractManagement?.status === 'SIGNED' ||
                      Boolean(project.initiationData?.clientContract?.signedDate),
                  },
                  {
                    key: 'shopDrawing' as const,
                    title: 'Bản vẽ',
                    startKey: 'shopDrawingStart' as const,
                    endKey: 'shopDrawingEnd' as const,
                    autoCompleted:
                      isProjectFinished ||
                      project.initiationData?.buildingPermit?.permitStatus === 'APPROVED',
                    completed:
                      isProjectFinished ||
                      Boolean(prepCompleted.shopDrawing) ||
                      project.initiationData?.buildingPermit?.permitStatus === 'APPROVED',
                  },
                  {
                    key: 'registration' as const,
                    title: 'Đăng ký thi công',
                    startKey: 'registrationStart' as const,
                    endKey: 'registrationEnd' as const,
                    autoCompleted:
                      isProjectFinished ||
                      project.initiationData?.buildingPermit?.registrationStatus === 'APPROVED' ||
                      project.initiationData?.buildingPermit?.permitStatus === 'APPROVED',
                    completed:
                      isProjectFinished ||
                      Boolean(prepCompleted.registration) ||
                      project.initiationData?.buildingPermit?.registrationStatus === 'APPROVED' ||
                      project.initiationData?.buildingPermit?.permitStatus === 'APPROVED',
                  },
                ] as const
              ).map((item) => {
                const startVal = draft[item.startKey] ?? '';
                const endVal = draft[item.endKey] ?? '';
                const metrics = evaluatePrepTimelineCard(startVal, endVal, item.completed);
                const isEditingCard = editingPrepCardKey === item.key;
                const isTooltipPinned = activeTooltipCardKey === item.key;
                const isManuallyMarkedDone = Boolean(prepCompleted[item.key]);

                return (
                  <div
                    key={item.key}
                    data-testid={`prep-gradient-card-${item.key}`}
                    onClick={() =>
                      setActiveTooltipCardKey((prev) => (prev === item.key ? null : item.key))
                    }
                    className={`group relative rounded-xl border bg-white p-3 shadow-xs transition-all cursor-pointer ${
                      metrics.isOverdue
                        ? 'border-rose-300 ring-1 ring-rose-200/70'
                        : metrics.statusTone === 'done'
                        ? 'border-emerald-200'
                        : 'border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    {/* TẦNG 1 (TRÊN): Tên hạng mục + Badge trạng thái + Nút ✓ Xong & Nút sửa ngày */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900">
                        {item.title}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold whitespace-nowrap ${
                            metrics.isOverdue
                              ? 'bg-rose-100 text-rose-700 border border-rose-200'
                              : metrics.statusTone === 'done'
                              ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                              : metrics.statusTone === 'warning'
                              ? 'bg-amber-100 text-amber-800 border border-amber-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {metrics.tooltipText}
                        </span>
                        {canQuickCompletePrep && !item.autoCompleted && (
                          <button
                            type="button"
                            disabled={busyQuickKey === item.key}
                            data-testid={`prep-quick-complete-btn-${item.key}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleQuickPrepComplete(
                                item.key,
                                item.title,
                                isManuallyMarkedDone
                              );
                            }}
                            title={
                              isManuallyMarkedDone
                                ? `Bỏ đánh dấu hoàn thành ${item.title}`
                                : `Tick hoàn thành ngay ${item.title}`
                            }
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg border text-[10px] font-extrabold cursor-pointer transition-colors disabled:opacity-50 ${
                              isManuallyMarkedDone
                                ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-600 hover:text-white hover:border-emerald-600'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            <span>Xong</span>
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingPrepCardKey((prev) =>
                                prev === item.key ? null : item.key
                              );
                            }}
                            title={`Sửa ngày ${item.title}`}
                            className={`p-1 rounded-lg border text-slate-500 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 cursor-pointer transition-colors ${
                              isEditingCard
                                ? 'bg-blue-50 border-blue-300 text-blue-700'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* TẦNG 2 (GIỮA): Thanh màu Gradient mịn (Xanh -> Vàng -> Đỏ) + Tràn đỏ khi trễ hạn */}
                    <div className="relative mt-2.5 mb-2">
                      {/* Hover (PC) & Tap (Mobile/Tablet) Tooltip */}
                      <div
                        className={`pointer-events-none absolute -top-8 right-0 z-20 px-2.5 py-1 rounded-lg text-[11px] font-extrabold shadow-lg whitespace-nowrap transition-opacity duration-150 ${
                          metrics.isOverdue
                            ? 'bg-rose-700 text-white'
                            : 'bg-slate-900 text-white'
                        } ${
                          isTooltipPinned
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {metrics.tooltipText}
                      </div>

                      <div className="relative h-3 w-full rounded-full bg-slate-100 border border-slate-200/80 overflow-hidden flex items-center">
                        {metrics.statusTone === 'done' ? (
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: '100%',
                              background: 'linear-gradient(90deg, #10b981 0%, #34d399 100%)',
                            }}
                          />
                        ) : metrics.isOverdue ? (
                          <>
                            {/* Scheduled span filled to 80% marker */}
                            <div
                              className="h-full transition-all duration-500"
                              style={{
                                width: `${metrics.fillPct}%`,
                                background:
                                  'linear-gradient(90deg, #10b981 0%, #eab308 55%, #ef4444 100%)',
                              }}
                            />
                            {/* Overdue visual overflow past end-date marker */}
                            <div
                              className="h-full rounded-r-full bg-gradient-to-r from-rose-600 to-red-700 shadow-[inset_0_0_6px_rgba(255,255,255,0.45)] transition-all duration-500"
                              style={{ width: `${metrics.overflowPct}%` }}
                            />
                            {/* Vertical End-Date Marker Line at 80% */}
                            <span
                              aria-hidden="true"
                              title={`Mốc hạn: ${formatDateDdMmYyyy(endVal)}`}
                              className="absolute top-0 bottom-0 left-[80%] w-[2px] bg-slate-900/85 z-10"
                            />
                          </>
                        ) : (
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${metrics.fillPct}%`,
                              background:
                                'linear-gradient(90deg, #10b981 0%, #eab308 62%, #ef4444 100%)',
                            }}
                          />
                        )}
                      </div>
                    </div>

                    {/* TẦNG 3 (DƯỚI): Ngày bắt đầu (Trái) & Ngày kết thúc (Phải) định dạng dd/mm/yyyy */}
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                      <span className="font-bold text-slate-600">
                        {formatDateDdMmYyyy(startVal)}
                      </span>
                      <span
                        className={`font-extrabold ${
                          metrics.isOverdue ? 'text-rose-700' : 'text-slate-800'
                        }`}
                      >
                        {formatDateDdMmYyyy(endVal)}
                      </span>
                    </div>

                    {/* Inline Date Inputs (Revealed cleanly only when editing) */}
                    {canEdit && isEditingCard && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2.5 pt-2.5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2"
                      >
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-1">
                            Ngày bắt đầu
                          </label>
                          <input
                            type="date"
                            value={startVal}
                            onChange={(e) =>
                              setDraft({ ...draft, [item.startKey]: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-1">
                            Ngày kết thúc
                          </label>
                          <input
                            type="date"
                            value={endVal}
                            onChange={(e) =>
                              setDraft({ ...draft, [item.endKey]: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Thời gian thi công */}
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
            <div className="font-extrabold text-indigo-900 uppercase tracking-wide text-[11px]">
              2. Thời gian thi công chính thức (Start → End)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ngày bắt đầu thi công
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.constructionStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, constructionStart: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular font-bold disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ngày kết thúc thi công
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.constructionEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, constructionEnd: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular font-bold disabled:bg-slate-100"
                />
              </div>
            </div>
            <div className="rounded-lg bg-white border border-indigo-100 p-2.5 text-[11px] text-slate-600">
              Mốc <strong>Ngày kết thúc thi công</strong> sẽ tự động làm căn cứ kích hoạt <strong>Thanh cảnh báo Quyết toán (Xanh → Đỏ)</strong> bắt đầu từ trước 5 ngày kết thúc thi công trong Giai đoạn 3.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface Stage1ContractAiProps {
  project: Project;
  currentUser: UserAccount;
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const Stage1ContractAiAndTemplatesPanel: React.FC<Stage1ContractAiProps> = ({
  project,
  currentUser,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
}) => {
  // CHỈ 4 vai trò (Giám đốc, Kế toán, GĐDA, PM) được thấy thanh cảnh báo HĐ & quy trình Hợp đồng CĐT
  if (!canViewContractAndPaymentWarnings(currentUser)) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
        Thông tin chuẩn bị Hợp đồng Chủ đầu tư &amp; điều khoản thanh toán chỉ hiển thị cho Ban Giám đốc, Kế toán, GĐDA và PM phụ trách.
      </div>
    );
  }

  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const prepSteps: ContractPrepStepState = cm.prepSteps ?? {
    negotiated: false,
    drafted: false,
    draftPreparedBy: 'NIKKOH',
    submittedForSign: false,
    signed: cm.status === 'SIGNED',
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const contractGradient = useMemo(
    () => computeStage1ContractGradient(project, todayStr),
    [project, todayStr]
  );

  const [contractNumberInput, setContractNumberInput] = useState(cm.contractNumber ?? '');
  const [targetSignDateInput, setTargetSignDateInput] = useState(cm.targetSignDate ?? '');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [draftPasteText, setDraftPasteText] = useState('');
  const [busyAudit, setBusyAudit] = useState(false);
  const [auditProgressText, setAuditProgressText] = useState('');
  const [busyCompleteSign, setBusyCompleteSign] = useState(false);
  const [signedProgressText, setSignedProgressText] = useState('');
  const [busyMeta, setBusyMeta] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setContractNumberInput(cm.contractNumber ?? '');
    setTargetSignDateInput(cm.targetSignDate ?? '');
  }, [project.id, cm.contractNumber, cm.targetSignDate]);

  const persistCm = async (
    patch: Partial<ProjectContractManagement>,
    okMsg?: string
  ) => {
    const res = await onSaveContractManagement(project.id, {
      ...cm,
      ...patch,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu tiến độ Hợp đồng.' });
    } else if (okMsg) {
      setFeedback({ type: 'ok', text: okMsg });
    }
    return res;
  };

  const handleSaveContractMeta = async () => {
    setBusyMeta(true);
    try {
      await persistCm(
        {
          contractNumber: contractNumberInput.trim() || cm.contractNumber,
          targetSignDate: targetSignDateInput || undefined,
        },
        'Đã lưu Số Hợp đồng & Ngày dự kiến ký (cập nhật thanh cảnh báo).'
      );
    } finally {
      setBusyMeta(false);
    }
  };

  const handleTogglePrepStep = async (
    step: 'negotiated' | 'drafted' | 'submittedForSign' | 'signed'
  ) => {
    const nowIso = new Date().toISOString();
    const nextSteps: ContractPrepStepState = { ...prepSteps };

    if (step === 'negotiated') {
      const nextVal = !prepSteps.negotiated;
      nextSteps.negotiated = nextVal;
      nextSteps.negotiatedAt = nextVal ? nowIso : undefined;
      if (!nextVal) {
        nextSteps.drafted = false;
        nextSteps.submittedForSign = false;
        nextSteps.signed = false;
      }
    } else if (step === 'drafted') {
      if (!prepSteps.negotiated) return;
      const nextVal = !prepSteps.drafted;
      nextSteps.drafted = nextVal;
      nextSteps.draftedAt = nextVal ? nowIso : undefined;
      if (!nextVal) {
        nextSteps.submittedForSign = false;
        nextSteps.signed = false;
      }
    } else if (step === 'submittedForSign') {
      if (!prepSteps.drafted) return;
      const nextVal = !prepSteps.submittedForSign;
      nextSteps.submittedForSign = nextVal;
      nextSteps.submittedForSignAt = nextVal ? nowIso : undefined;
      if (!nextVal) {
        nextSteps.signed = false;
      }
    } else if (step === 'signed') {
      if (!prepSteps.submittedForSign) return;
      const nextVal = !prepSteps.signed;
      nextSteps.signed = nextVal;
      nextSteps.signedAt = nextVal ? nowIso : undefined;
    }

    await persistCm({
      prepSteps: nextSteps,
      status: nextSteps.signed ? 'SIGNED' : 'DRAFTING',
      signedDate: nextSteps.signed ? cm.signedDate || todayStr : cm.signedDate,
    });
  };

  const handleSelectDraftOwner = async (owner: 'NIKKOH' | 'CLIENT') => {
    await persistCm({
      prepSteps: {
        ...prepSteps,
        draftPreparedBy: owner,
      },
    });
  };

  const handleAuditDraftFile = async (file?: File | null) => {
    if (!file) return;
    setBusyAudit(true);
    setAuditProgressText('Đang tải dự thảo lên hệ thống...');
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'contract-drafts', project.id);
      const aiRes = await auditContractDraftWithAi({
        file,
        fileUrl: up.ok ? up.publicUrl : undefined,
        onProgress: (p) => setAuditProgressText(p.message),
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({ type: 'err', text: aiRes.error || 'AI không thể rà soát dự thảo Hợp đồng.' });
        return;
      }
      const errCount =
        aiRes.data.totalErrors ??
        aiRes.data.spellingErrors.length +
          aiRes.data.formatErrors.length +
          aiRes.data.mismatchErrors.length +
          aiRes.data.unfavorableClauses.length;
      await persistCm({
        draftAuditReport: aiRes.data,
        prepSteps: {
          ...prepSteps,
          negotiated: true,
          negotiatedAt: prepSteps.negotiatedAt || new Date().toISOString(),
        },
      });
      setFeedback({
        type: errCount === 0 ? 'ok' : 'err',
        text:
          errCount === 0
            ? `✅ File "${file.name}" đạt chuẩn 100% (0 lỗi)! Đã mở khóa Lưu bản chuẩn & Xuất PDF.`
            : `⚠️ Phát hiện ${errCount} lỗi trong "${file.name}". Vui lòng xuất file báo lỗi, sửa trên file gốc rồi upload lại để AI kiểm tra.`,
      });
    } finally {
      setBusyAudit(false);
      setAuditProgressText('');
    }
  };

  const handleAuditPastedText = async () => {
    if (!draftPasteText.trim()) return;
    setBusyAudit(true);
    setFeedback(null);
    try {
      const aiRes = await auditContractDraftWithAi({ draftText: draftPasteText });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({ type: 'err', text: aiRes.error || 'AI không thể rà soát nội dung.' });
        return;
      }
      const errCount = aiRes.data.totalErrors ?? 0;
      await persistCm({
        draftAuditReport: aiRes.data,
      });
      setFeedback({
        type: errCount === 0 ? 'ok' : 'err',
        text:
          errCount === 0
            ? '✅ Nội dung dự thảo đạt chuẩn 100% (0 lỗi)!'
            : `⚠️ Phát hiện ${errCount} lỗi cần hiệu chỉnh trên dự thảo Hợp đồng.`,
      });
    } finally {
      setBusyAudit(false);
    }
  };

  const handleSaveStandardDraft = async () => {
    const report = cm.draftAuditReport;
    if (!report) return;
    const totalErrors =
      report.totalErrors ??
      report.spellingErrors.length +
        report.formatErrors.length +
        report.mismatchErrors.length +
        report.unfavorableClauses.length;
    if (totalErrors > 0) return;

    const nowIso = new Date().toISOString();
    await persistCm(
      {
        draftAuditReport: {
          ...report,
          standardSavedAt: nowIso,
          standardSavedByName: currentUser.name,
        },
        prepSteps: {
          ...prepSteps,
          negotiated: true,
          drafted: true,
          draftedAt: nowIso,
        },
      },
      '✅ Đã lưu Bản Chuẩn Dự thảo Hợp đồng (0 lỗi) và hoàn tất Bước 2 — Mở khóa Bước 3 (Trình ký & Phê duyệt).'
    );
  };

  const handleExportStandardDraftPdf = () => {
    const report = cm.draftAuditReport;
    if (!report) return;
    const totalErrors =
      report.totalErrors ??
      report.spellingErrors.length +
        report.formatErrors.length +
        report.mismatchErrors.length +
        report.unfavorableClauses.length;
    if (totalErrors > 0) return;

    const printableBody =
      report.draftTextPreview?.trim() ||
      `DỰ THẢO HỢP ĐỒNG ĐÃ KIỂM ĐỊNH 0 LỖI\nTên tệp: ${report.fileName}\nSố Hợp đồng: ${
        cm.contractNumber || project.code
      }\nChủ đầu tư: ${project.client}\nGiá trị Hợp đồng: ${formatVND(
        project.contractValue
      )}\n\nTóm tắt kiểm định AI:\n${report.summary}${
        report.fileUrl ? `\n\nLiên kết file gốc lưu trữ: ${report.fileUrl}` : ''
      }`;

    exportStandardDocumentToPdfPrint({
      title: `Hợp đồng chuẩn — ${project.code}`,
      subtitle: report.fileName,
      content: printableBody,
      project,
      verifiedAt: report.standardSavedAt || report.scannedAt,
    });
  };

  const handleExportDraftErrorReport = () => {
    const report = cm.draftAuditReport;
    if (!report) return;
    downloadQaErrorReportFile({
      title: 'Rà soát Dự thảo Hợp đồng CĐT',
      fileName: report.fileName,
      projectCode: project.code,
      projectName: project.name,
      clientName: project.client,
      scannedAt: report.scannedAt,
      summary: report.summary,
      groups: [
        { label: '1. Lỗi Chính tả & Từ ngữ', items: report.spellingErrors },
        { label: '2. Lỗi Format & Đánh số điều khoản', items: report.formatErrors },
        {
          label: '3. Thông tin không khớp nhau (Số vs Chữ, %, STK/MST)',
          items: report.mismatchErrors,
        },
        {
          label: '4. ⚠️ Điều khoản BẤT LỢI cho Nikkoh',
          items: report.unfavorableClauses,
        },
      ],
    });
  };

  const handleCompleteSignedContract = async (file?: File | null) => {
    if (!file) return;
    setBusyCompleteSign(true);
    setSignedProgressText('Đang tải hợp đồng đã ký lên hệ thống...');
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'signed-contracts', project.id);
      if (!up.ok || !up.publicUrl) {
        setFeedback({ type: 'err', text: up.error || 'Không thể tải bản Hợp đồng đã ký.' });
        return;
      }

      const aiRes = await extractSignedContractTermsWithAi(file, project, (p) =>
        setSignedProgressText(p.message)
      );
      const ext = aiRes.ok ? aiRes.data : undefined;

      if (ext) {
        upsertPartnerProfileFromContractExtraction({
          fallbackPartnerName: project.client,
          partnerName: ext.clientName,
          partnerType: ext.partnerType,
          partnerLegal: {
            companyName: ext.clientName || project.client,
            companyNameEn: ext.clientNameEn,
            taxCode: ext.clientTaxCode,
            address: ext.clientAddress,
            addressEn: ext.clientAddressEn,
            representative: ext.clientRepresentative,
            title: ext.clientRepTitle,
            titleEn: ext.clientRepTitleEn,
            bankAccount: ext.clientBankAccount,
            bankName: ext.clientBankName,
            phone: ext.clientPhone,
            email: ext.clientEmail,
          },
          nikkohLegal: ext.nikkohLegal,
          signatories: ext.signatories,
          actorName: currentUser.name,
        });
      }

      // Đồng bộ điều khoản thanh toán trích xuất sang clientPaymentTerms
      let nextTermsForSchedule: ClientPaymentTerms | undefined;
      if (ext && onUpdateClientPaymentTerms) {
        const baseTerms = normalizeClientPaymentTerms(project);
        const isSettle100 = ext.paymentScenario === 'SETTLEMENT_100_ONLY';
        const nextTerms: ClientPaymentTerms = {
          ...baseTerms,
          advance1Percent: isSettle100 ? 0 : (ext.advance1Percent ?? baseTerms.advance1Percent),
          payment2Percent: isSettle100 ? 0 : (ext.payment2Percent ?? baseTerms.payment2Percent),
          expectedAdvance1Date: isSettle100
            ? undefined
            : ext.expectedAdvance1Date || baseTerms.expectedAdvance1Date,
          expectedPayment2Date: isSettle100
            ? undefined
            : ext.expectedPayment2Date || baseTerms.expectedPayment2Date,
          expectedSettlementDate: ext.expectedSettlementDate || baseTerms.expectedSettlementDate,
          clientVatRatePercent: ext.vatPercent ?? baseTerms.clientVatRatePercent,
        };
        nextTermsForSchedule = nextTerms;
        await onUpdateClientPaymentTerms(project.id, { terms: nextTerms });
      }

      const projForSchedule: Project = nextTermsForSchedule
        ? { ...project, clientPaymentTerms: nextTermsForSchedule }
        : project;
      const schedule = calculateClientPaymentSchedule(projForSchedule);
      const adv1 = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
      const pay2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');
      const sett = schedule.stages.find((s) => s.stage === 'SETTLEMENT');
      const nowIso = new Date().toISOString();

      // LOGIC 3 KỊCH BẢN THÔNG MINH (KHÔNG tự đề xuất biểu mẫu cứng của Nikkoh):
      let nextStageForms: ProjectPaymentStageForm[] = cm.stageForms;
      if (ext) {
        if (ext.paymentScenario === 'SETTLEMENT_100_ONLY') {
          // Kịch bản 1: Thanh toán 100% sau hoàn thành -> GĐ 2 rỗng 0 dòng; GĐ 3 chỉ tạo đúng tên hồ sơ nếu HĐ ghi rõ
          const generated3: ProjectPaymentStageForm[] = ext.requiredStage3Forms.map((item, idx) => {
            const pct = ext.settlementPercent ?? sett?.percent ?? 100;
            const amt = sett?.expectedAmount ?? project.contractValue;
            return {
              id: `form-ai-s3-${Date.now()}-${idx}`,
              phase: 'STAGE_3',
              stageKey: 'SETTLEMENT',
              stageLabel: `Quyết toán (${pct}%)`,
              title: item.title,
              content: '',
              amount: amt,
              percent: pct,
              checked: false,
              expectedDate: ext.expectedSettlementDate || sett?.expectedDate,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            };
          });
          nextStageForms = generated3;
        } else if (ext.paymentScenario === 'EXPLICIT_DOCS') {
          // Kịch bản 2: HĐ ghi rõ tên các giấy tờ -> Chỉ liệt kê ĐÚNG tên các giấy tờ đó thành Checklist trống chờ Kế toán tải form mẫu CĐT
          const generated2: ProjectPaymentStageForm[] = ext.requiredStage2Forms.map((item, idx) => {
            const isAdv = item.stageKey === 'ADVANCE_1';
            const pct = isAdv
              ? ext.advance1Percent ?? adv1?.percent ?? 0
              : ext.payment2Percent ?? pay2?.percent ?? 0;
            const amt = isAdv ? adv1?.expectedAmount ?? 0 : pay2?.expectedAmount ?? 0;
            const stageLabel = isAdv
              ? `Đợt 1 — Tạm ứng (${pct}%)`
              : `Đợt 2 — Thanh toán tiến độ (${pct}%)`;
            return {
              id: `form-ai-s2-${Date.now()}-${idx}`,
              phase: 'STAGE_2',
              stageKey: isAdv ? 'ADVANCE_1' : 'PAYMENT_2',
              stageLabel,
              title: item.title,
              content: '',
              amount: amt,
              percent: pct,
              checked: false,
              expectedDate: isAdv
                ? ext.expectedAdvance1Date || adv1?.expectedDate
                : ext.expectedPayment2Date || pay2?.expectedDate,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            };
          });

          const generated3: ProjectPaymentStageForm[] = ext.requiredStage3Forms.map((item, idx) => {
            const pct = ext.settlementPercent ?? sett?.percent ?? 0;
            const amt = sett?.expectedAmount ?? 0;
            return {
              id: `form-ai-s3-${Date.now()}-${idx}`,
              phase: 'STAGE_3',
              stageKey: 'SETTLEMENT',
              stageLabel: `Đợt 3 — Quyết toán (${pct}%)`,
              title: item.title,
              content: '',
              amount: amt,
              percent: pct,
              checked: false,
              expectedDate: ext.expectedSettlementDate || sett?.expectedDate,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            };
          });

          nextStageForms = [...generated2, ...generated3];
        } else {
          // Kịch bản 3: HĐ có đợt thanh toán nhưng không liệt kê tên giấy tờ -> giữ khung trống để Kế toán tự [+ Thêm đầu mục giấy tờ]
          nextStageForms = [];
        }
      }

      const nextCm: ProjectContractManagement = {
        ...cm,
        status: 'SIGNED',
        contractNumber: ext?.contractNumber || contractNumberInput.trim() || cm.contractNumber,
        signedDate: ext?.signedDate || todayStr,
        targetSignDate: targetSignDateInput || cm.targetSignDate,
        signedFileUrl: up.publicUrl,
        signedFileName: up.fileName || file.name,
        clientTaxCode: ext?.clientTaxCode || cm.clientTaxCode,
        clientAddress: ext?.clientAddress || cm.clientAddress,
        clientRepresentative: ext?.clientRepresentative || cm.clientRepresentative,
        clientBankAccount: ext?.clientBankAccount || cm.clientBankAccount,
        clientBankName: ext?.clientBankName || cm.clientBankName,
        extractedPaymentSummary: ext?.summary || cm.extractedPaymentSummary,
        paymentScenario: ext?.paymentScenario ?? cm.paymentScenario,
        prepSteps: {
          ...prepSteps,
          negotiated: true,
          negotiatedAt: prepSteps.negotiatedAt || nowIso,
          drafted: true,
          draftedAt: prepSteps.draftedAt || nowIso,
          submittedForSign: true,
          submittedForSignAt: prepSteps.submittedForSignAt || nowIso,
          signed: true,
          signedAt: nowIso,
        },
        stageForms: nextStageForms,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };
      await onSaveContractManagement(project.id, nextCm);

      const scenarioMsg =
        ext?.paymentScenario === 'SETTLEMENT_100_ONLY'
          ? 'Hợp đồng thanh toán 100% Quyết toán — Giai đoạn 2 không tạo dòng tạm ứng, toàn bộ hồ sơ chuyển sang Giai đoạn 3.'
          : ext?.paymentScenario === 'EXPLICIT_DOCS'
          ? `AI đã trích xuất đúng ${nextStageForms.length} đầu mục giấy tờ ghi trong Hợp đồng vào Checklist GĐ 2 & 3 (chờ Kế toán tải Form mẫu CĐT lên).`
          : 'Hợp đồng không ghi rõ tên giấy tờ cụ thể — Đã giữ khung đợt sạch sẽ tại GĐ 2 & 3 để Kế toán chủ động [+ Thêm đầu mục giấy tờ].';

      setFeedback({
        type: 'ok',
        text: `✓ Đã lưu Hợp đồng đã ký "${file.name}" & tự động tick hoàn tất 4 bước! ${scenarioMsg}`,
      });
    } finally {
      setBusyCompleteSign(false);
    }
  };

  const report = cm.draftAuditReport;
  const reportTotalErrors = report
    ? report.totalErrors ??
      report.spellingErrors.length +
        report.formatErrors.length +
        report.mismatchErrors.length +
        report.unfavorableClauses.length
    : null;
  const isDraftQaPassed = report !== undefined && reportTotalErrors === 0;
  const completedStepsCount = [
    prepSteps.negotiated,
    prepSteps.drafted,
    prepSteps.submittedForSign,
    prepSteps.signed,
  ].filter(Boolean).length;

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KHỐI 1: TIẾN ĐỘ CHUẨN BỊ HỢP ĐỒNG (THANH GRADIENT + 4 BƯỚC TUẦN TỰ TICK MỞ KHÓA + QA KHÉP KÍN) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                1. Tiến độ Chuẩn bị Hợp đồng
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${contractGradient.badgeClass}`}
              >
                {contractGradient.label}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-extrabold font-mono-tabular">
                {completedStepsCount}/4 bước
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {project.client} · Giá trị HĐ:{' '}
              <strong className="font-mono-tabular text-slate-800">
                {formatVND(project.contractValue)}
              </strong>{' '}
              · {contractGradient.subLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2 text-xs">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                Số Hợp đồng
              </label>
              <input
                type="text"
                value={contractNumberInput}
                onChange={(e) => setContractNumberInput(e.target.value)}
                placeholder={`HĐTC-${project.code}`}
                className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-semibold text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                Ngày dự kiến ký
              </label>
              <input
                type="date"
                value={targetSignDateInput}
                onChange={(e) => setTargetSignDateInput(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular text-xs"
              />
            </div>
            <button
              type="button"
              disabled={busyMeta}
              onClick={() => void handleSaveContractMeta()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {busyMeta ? 'Lưu...' : 'Lưu'}
            </button>
          </div>
        </div>

        {/* Thanh tiến độ chuyển màu Gradient rực rỡ (Xanh -> Vàng -> Đỏ) */}
        <div className="space-y-1">
          <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/90 shadow-inner">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.max(12, contractGradient.percent)}%`,
                background: contractGradient.cssGradient,
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500">
            <span>Khởi tạo dự án ({formatDateVN(project.startDate)})</span>
            <span>Mục tiêu ký: {formatDateVN(cm.targetSignDate || project.startDate)}</span>
          </div>
        </div>

        {/* 4 bước tuần tự với nút Tick (✓) mở khóa bước tiếp theo */}
        <div className="space-y-2.5 pt-1">
          {/* Bước 1: Đàm phán điều khoản */}
          <div
            className={`rounded-xl border p-3.5 transition-all ${
              prepSteps.negotiated
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                    prepSteps.negotiated
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {prepSteps.negotiated ? <Check className="w-3.5 h-3.5" /> : '1'}
                </span>
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900">
                    Bước 1: Đàm phán điều khoản
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Thống nhất phạm vi công việc, đơn giá, tiến độ và điều khoản thanh toán với CĐT.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleTogglePrepStep('negotiated')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${
                  prepSteps.negotiated
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-white border border-slate-300 hover:border-emerald-500 text-slate-800'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                {prepSteps.negotiated ? 'Đã hoàn thành ✓' : 'Tick hoàn thành'}
              </button>
            </div>
          </div>

          {/* Bước 2: Soạn thảo Hợp đồng (Mở khóa sau Bước 1) */}
          <div
            className={`rounded-xl border p-3.5 transition-all space-y-3 ${
              !prepSteps.negotiated
                ? 'border-slate-200 bg-slate-50/60 opacity-65'
                : prepSteps.drafted
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-indigo-300 bg-indigo-50/25'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                    prepSteps.drafted
                      ? 'bg-emerald-600 text-white'
                      : prepSteps.negotiated
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {prepSteps.drafted ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : !prepSteps.negotiated ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    '2'
                  )}
                </span>
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900">
                    Bước 2: Soạn thảo Hợp đồng &amp; AI Rà soát 4 nhóm lỗi
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Chọn bên soạn thảo (Nikkoh / CĐT) và tải bản dự thảo để AI kiểm tra khép kín tới khi đạt 0 lỗi.
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={!prepSteps.negotiated}
                onClick={() => void handleTogglePrepStep('drafted')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                  !prepSteps.negotiated
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : prepSteps.drafted
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-white border border-slate-300 hover:border-emerald-500 text-slate-800 cursor-pointer'
                }`}
              >
                {!prepSteps.negotiated ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Chờ Bước 1
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {prepSteps.drafted ? 'Đã hoàn thành ✓' : 'Tick hoàn thành'}
                  </>
                )}
              </button>
            </div>

            {prepSteps.negotiated && (
              <div className="pl-0 sm:pl-8 space-y-3">
                {/* Chọn bên chuẩn bị + Upload dự thảo */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600">Bên soạn thảo:</span>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => void handleSelectDraftOwner('NIKKOH')}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                          (prepSteps.draftPreparedBy ?? 'NIKKOH') === 'NIKKOH'
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Nikkoh chuẩn bị
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSelectDraftOwner('CLIENT')}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                          prepSteps.draftPreparedBy === 'CLIENT'
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        CĐT chuẩn bị
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer">
                      {busyAudit ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          {auditProgressText || 'AI đang rà soát...'}
                        </>
                      ) : (
                        <>
                          <FileSearch className="w-3.5 h-3.5" />
                          Tải bản dự thảo (Word/PDF/Ảnh) — AI rà soát
                        </>
                      )}
                      <input
                        type="file"
                        accept=".docx,.doc,.rtf,.pdf,.txt,image/*"
                        disabled={busyAudit}
                        onChange={(e) => {
                          void handleAuditDraftFile(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPasteBox((v) => !v)}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                    >
                      {showPasteBox ? 'Ẩn dán văn bản' : 'Dán điều khoản'}
                    </button>
                  </div>
                </div>

                {showPasteBox && (
                  <div className="flex flex-wrap items-end gap-2 bg-white rounded-xl border border-slate-200 p-3">
                    <textarea
                      rows={3}
                      value={draftPasteText}
                      onChange={(e) => setDraftPasteText(e.target.value)}
                      placeholder="Dán đoạn điều khoản dự thảo Hợp đồng cần AI rà soát..."
                      className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 bg-slate-50/40 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyAudit || !draftPasteText.trim()}
                      onClick={() => void handleAuditPastedText()}
                      className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      Quét văn bản
                    </button>
                  </div>
                )}

                {/* Vòng lặp Kiểm tra Lỗi Khép Kín & Khóa Xuất PDF cho Dự thảo HĐ */}
                {report && (
                  <div
                    className={`rounded-xl border-2 p-4 space-y-3 ${
                      isDraftQaPassed
                        ? 'border-emerald-300 bg-emerald-50/60'
                        : 'border-rose-300 bg-rose-50/50'
                    }`}
                  >
                    {/* Thanh trạng thái Đạt chuẩn 0 lỗi vs Cảnh báo Đỏ khóa xuất PDF */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {isDraftQaPassed ? (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow-xs">
                          <ShieldCheck className="w-4 h-4" />
                          ✅ FILE ĐẠT CHUẨN 100% (0 LỖI)
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-extrabold shadow-xs">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          ⚠️ Còn {reportTotalErrors} lỗi cần sửa — Vui lòng sửa trên file gốc và upload lại để kiểm tra
                        </div>
                      )}
                      <span className="text-[11px] font-semibold text-slate-600">
                        Tệp: <strong>{report.fileName}</strong> · Quét lúc{' '}
                        {formatDateVN(report.scannedAt)}
                      </span>
                    </div>

                    <p className="text-xs text-slate-700 bg-white/80 rounded-lg border border-slate-200/80 px-3 py-2">
                      <strong>Tóm tắt AI:</strong> {report.summary}
                    </p>

                    {/* Danh sách lỗi gọn gàng (chỉ hiển thị khi còn lỗi > 0) */}
                    {!isDraftQaPassed && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                        {[
                          {
                            key: 'spelling',
                            title: '1. Chính tả & Từ ngữ',
                            items: report.spellingErrors,
                            cls: 'border-sky-200 bg-white',
                            headCls: 'text-sky-900',
                          },
                          {
                            key: 'format',
                            title: '2. Format & Đánh số điều khoản',
                            items: report.formatErrors,
                            cls: 'border-violet-200 bg-white',
                            headCls: 'text-violet-900',
                          },
                          {
                            key: 'mismatch',
                            title: '3. Thông tin không khớp nhau',
                            items: report.mismatchErrors,
                            cls: 'border-amber-200 bg-white',
                            headCls: 'text-amber-950',
                          },
                          {
                            key: 'unfavorable',
                            title: '4. ⚠️ Điều khoản BẤT LỢI cho Nikkoh',
                            items: report.unfavorableClauses,
                            cls: 'border-rose-300 bg-white',
                            headCls: 'text-rose-900',
                          },
                        ]
                          .filter((g) => g.items.length > 0)
                          .map((grp) => (
                            <div
                              key={grp.key}
                              className={`rounded-xl border p-3 space-y-2 ${grp.cls}`}
                            >
                              <div
                                className={`font-extrabold flex items-center justify-between ${grp.headCls}`}
                              >
                                <span>{grp.title}</span>
                                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-extrabold">
                                  {grp.items.length} lỗi
                                </span>
                              </div>
                              <ul className="space-y-1.5">
                                {grp.items.map((it, idx) => (
                                  <li
                                    key={it.id ?? idx}
                                    className="rounded-lg bg-slate-50 border border-slate-200/80 p-2 text-[11px] space-y-0.5"
                                  >
                                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                                      <span>{it.location}</span>
                                      {it.riskLevel && (
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${
                                            it.riskLevel === 'HIGH'
                                              ? 'bg-rose-600 text-white'
                                              : it.riskLevel === 'MEDIUM'
                                              ? 'bg-amber-500 text-white'
                                              : 'bg-slate-200 text-slate-700'
                                          }`}
                                        >
                                          RỦI RO {it.riskLevel}
                                        </span>
                                      )}
                                    </div>
                                    {it.excerpt && (
                                      <div className="text-rose-800">Sai/Bất lợi: {it.excerpt}</div>
                                    )}
                                    {it.suggestion && (
                                      <div className="text-indigo-700 font-semibold">
                                        → Sửa chuẩn: {it.suggestion}
                                      </div>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                      </div>
                    )}

                    {/* Thanh nút hành động khép kín: Xuất file lỗi · Upload lại · Lưu bản chuẩn · Xuất PDF */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                      <div className="flex flex-wrap items-center gap-2">
                        {!isDraftQaPassed && (
                          <button
                            type="button"
                            onClick={handleExportDraftErrorReport}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-extrabold cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            📄 Xuất File Kiểm Tra Lỗi
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer">
                          {busyAudit ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              AI đang kiểm tra lại...
                            </>
                          ) : (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              🔄 Upload lại file đã sửa để AI kiểm tra lại
                            </>
                          )}
                          <input
                            type="file"
                            accept=".docx,.pdf,.txt,image/*"
                            disabled={busyAudit}
                            onChange={(e) => {
                              void handleAuditDraftFile(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!isDraftQaPassed}
                          onClick={() => void handleSaveStandardDraft()}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all ${
                            isDraftQaPassed
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer'
                              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {isDraftQaPassed ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {report.standardSavedAt ? '✓ Đã lưu bản chuẩn' : '✓ Lưu bản chuẩn'}
                            </>
                          ) : (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              ✓ Lưu bản chuẩn
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={!isDraftQaPassed}
                          onClick={handleExportStandardDraftPdf}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all ${
                            isDraftQaPassed
                              ? 'bg-slate-900 hover:bg-slate-800 text-white shadow-xs cursor-pointer'
                              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {isDraftQaPassed ? (
                            <>
                              <Printer className="w-3.5 h-3.5" />
                              🖨️ Xuất PDF (Bản chuẩn để in)
                            </>
                          ) : (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              🖨️ Xuất PDF (In ấn)
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bước 3: Trình ký & Phê duyệt (Mở khóa sau Bước 2) */}
          <div
            className={`rounded-xl border p-3.5 transition-all ${
              !prepSteps.drafted
                ? 'border-slate-200 bg-slate-50/60 opacity-65'
                : prepSteps.submittedForSign
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-blue-300 bg-blue-50/30'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                    prepSteps.submittedForSign
                      ? 'bg-emerald-600 text-white'
                      : prepSteps.drafted
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {prepSteps.submittedForSign ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : !prepSteps.drafted ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    '3'
                  )}
                </span>
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900">
                    Bước 3: Trình ký &amp; Phê duyệt
                  </div>
                  <div className="text-[11px] text-slate-500">
                    In bản chuẩn đã kiểm 0 lỗi trình Ban Giám đốc Nikkoh và đại diện Chủ đầu tư ký đóng dấu.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={!prepSteps.drafted}
                onClick={() => void handleTogglePrepStep('submittedForSign')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                  !prepSteps.drafted
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : prepSteps.submittedForSign
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-white border border-slate-300 hover:border-emerald-500 text-slate-800 cursor-pointer'
                }`}
              >
                {!prepSteps.drafted ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Chờ Bước 2
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {prepSteps.submittedForSign ? 'Đã trình ký ✓' : 'Tick hoàn thành'}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Bước 4: Đã ký chính thức (Mở khóa sau Bước 3 hoặc tự động tick khi upload bản ký ở Khối 2) */}
          <div
            className={`rounded-xl border p-3.5 transition-all ${
              !prepSteps.submittedForSign
                ? 'border-slate-200 bg-slate-50/60 opacity-65'
                : prepSteps.signed
                ? 'border-emerald-400 bg-emerald-50/60'
                : 'border-amber-300 bg-amber-50/30'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                    prepSteps.signed
                      ? 'bg-emerald-600 text-white'
                      : prepSteps.submittedForSign
                      ? 'bg-amber-500 text-white'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {prepSteps.signed ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : !prepSteps.submittedForSign ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    '4'
                  )}
                </span>
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900">
                    Bước 4: Đã ký chính thức
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Tải bản Hợp đồng đã ký đóng dấu ở Khối 2 bên dưới để tự động chốt hoàn tất bước này &amp; trích xuất hồ sơ thanh toán.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={!prepSteps.submittedForSign}
                onClick={() => void handleTogglePrepStep('signed')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                  !prepSteps.submittedForSign
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : prepSteps.signed
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-white border border-slate-300 hover:border-emerald-500 text-slate-800 cursor-pointer'
                }`}
              >
                {!prepSteps.submittedForSign ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Chờ Bước 3
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {prepSteps.signed ? 'Đã ký chính thức ✓' : 'Tick hoàn thành'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* KHỐI 2: UPLOAD HỢP ĐỒNG ĐÃ KÝ & AI TRÍCH XUẤT HỒ SƠ (3 KỊCH BẢN THÔNG MINH) */}
      <div className="rounded-2xl border-2 border-emerald-200 bg-gradient-to-br from-emerald-50/50 via-white to-teal-50/30 p-5 shadow-sm space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-emerald-600" />
              2. Upload Hợp đồng đã ký &amp; AI Trích xuất Hồ sơ Thanh Quyết Toán
            </h3>
            <p className="text-xs text-slate-600">
              Tải bản Hợp đồng đã ký đóng dấu (PDF/Word/Ảnh). AI sẽ tự nhận diện điều khoản thanh toán theo <strong>3 kịch bản thực tế</strong> (<em>Thanh toán 100% Quyết toán</em> · <em>Ghi rõ tên hồ sơ từng đợt</em> · <em>Chia đợt không ghi tên giấy tờ</em>) — tuyệt đối không tự chèn biểu mẫu cứng.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer shrink-0">
            {busyCompleteSign ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {signedProgressText || 'AI đang đọc & phân tích điều khoản...'}
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                {cm.signedFileUrl
                  ? 'Tải lại Hợp đồng đã ký & AI đọc lại'
                  : 'Upload Hợp đồng đã ký & AI trích xuất'}
              </>
            )}
            <input
              type="file"
              accept=".pdf,.docx,.doc,.rtf,image/*"
              disabled={busyCompleteSign}
              onChange={(e) => {
                void handleCompleteSignedContract(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>

        {cm.signedFileUrl ? (
          <div className="rounded-xl bg-white border border-emerald-200 p-3.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Đã ký chính thức
                </span>
                <a
                  href={cm.signedFileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-indigo-700 hover:underline"
                >
                  {cm.signedFileName || 'Xem bản Hợp đồng đã ký'}
                </a>
                {cm.contractNumber && (
                  <span className="font-mono-tabular text-slate-600">
                    · Số HĐ: <strong>{cm.contractNumber}</strong>
                  </span>
                )}
                {cm.signedDate && (
                  <span className="font-mono-tabular text-slate-600">
                    · Ngày ký: <strong>{formatDateVN(cm.signedDate)}</strong>
                  </span>
                )}
              </div>

              {cm.paymentScenario && (
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-extrabold">
                  {cm.paymentScenario === 'SETTLEMENT_100_ONLY'
                    ? 'Kịch bản 1: Thanh toán 100% Quyết toán (GĐ 3)'
                    : cm.paymentScenario === 'EXPLICIT_DOCS'
                    ? 'Kịch bản 2: Đã trích xuất danh mục hồ sơ cụ thể'
                    : 'Kịch bản 3: Khung đợt sạch — Kế toán tự thêm đầu mục'}
                </span>
              )}
            </div>

            {cm.extractedPaymentSummary && (
              <div className="text-slate-700 bg-emerald-50/50 border border-emerald-100 rounded-lg px-3 py-2">
                <strong className="text-emerald-900">AI tóm tắt điều khoản thanh toán:</strong>{' '}
                {cm.extractedPaymentSummary}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-emerald-300 bg-white/70 px-4 py-3 text-xs text-slate-500">
            Chưa tải bản Hợp đồng đã ký đóng dấu. Sau khi ký xong, tải file tại đây để tự động khóa tiến độ Hợp đồng (Xanh 100%) và kích hoạt Checklist hồ sơ thanh toán chính xác cho Giai đoạn 2 &amp; 3.
          </div>
        )}
      </div>
    </div>
  );
};
