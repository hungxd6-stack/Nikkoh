import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CalendarRange,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Table2,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { DailyProgressReport, Project, RoleId, ScheduleTask, UserAccount } from '../../types/nikkoh';
import { formatDateVN, getRoleShortLabel } from '../../utils/formatters';
import { isProjectExecutionLocked } from '../../utils/projectProgress';
import {
  addDaysToDateStr,
  evaluateScheduleTaskProgress,
  evaluateScheduleVariance,
  getLocalDateStr,
  getTaskDurationDays,
} from '../../utils/calculations';
import { parseScheduleFile } from '../../utils/scheduleParser';
import { computeManpowerTotals } from '../../utils/dailyReportPdf';
import { isExternalPartner } from '../../utils/permissions';
import { SchedulePdfPrintModal } from '../SchedulePdfPrintModal';
import {
  DailyReportFormModal,
  DailyReportPdfPreviewModal,
} from '../DailyReportFormModal';
import { InteractiveGanttChart } from './InteractiveGanttChart';
import { evaluateRoleScopedTabActionItems } from '../../utils/projectAlerts';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { updateDuAnDirect } from '../../services/nikkohStore';

type SiteIssueCategoryKey =
  | 'CHO_CDT'
  | 'THIEU_NHAN_CONG'
  | 'CHAM_VAT_TU'
  | 'SAI_KHAC_BAN_VE';

interface SiteIssueCardRecord {
  id: string;
  category: SiteIssueCategoryKey;
  categoryLabel: string;
  note: string;
  photoUrls?: string[];
  reportedById: string;
  reportedByName: string;
  reportedAt: string;
  status: 'OPEN' | 'RESOLVED';
  resolvedByName?: string;
  resolvedAt?: string;
}

const SITE_ISSUE_CATEGORIES: Array<{ key: SiteIssueCategoryKey; label: string }> = [
  { key: 'CHO_CDT', label: 'Chờ CĐT' },
  { key: 'THIEU_NHAN_CONG', label: 'Thiếu nhân công' },
  { key: 'CHAM_VAT_TU', label: 'Chậm vật tư' },
  { key: 'SAI_KHAC_BAN_VE', label: 'Sai khác bản vẽ' },
];

const MAX_COMPRESSED_PHOTO_BYTES = 480 * 1024; // Đảm bảo < 500 KB / ảnh

async function compressSitePhotoUnder500Kb(
  file: File
): Promise<{ file: File; dataUrl: string; sizeKb: number }> {
  const readAsDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không đọc được ảnh'));
      reader.readAsDataURL(blob);
    });

  if (!file.type.startsWith('image/')) {
    const dataUrl = await readAsDataUrl(file);
    return { file, dataUrl, sizeKb: Math.max(1, Math.round(file.size / 1024)) };
  }

  const originalDataUrl = await readAsDataUrl(file);
  if (file.size <= MAX_COMPRESSED_PHOTO_BYTES) {
    return {
      file,
      dataUrl: originalDataUrl,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
    };
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Không tải được ảnh để nén'));
    el.src = originalDataUrl;
  });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      file,
      dataUrl: originalDataUrl,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
    };
  }

  let maxDim = 1440;
  let quality = 0.82;
  let bestBlob: Blob | null = null;

  for (let attempt = 0; attempt < 7; attempt++) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round((img.width || 1) * scale));
    const targetH = Math.max(1, Math.round((img.height || 1) * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (blob) {
      bestBlob = blob;
      if (blob.size <= MAX_COMPRESSED_PHOTO_BYTES) {
        break;
      }
    }
    if (quality > 0.52) {
      quality = Math.max(0.45, quality - 0.12);
    } else {
      maxDim = Math.max(720, Math.round(maxDim * 0.78));
    }
  }

  if (!bestBlob) {
    return {
      file,
      dataUrl: originalDataUrl,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
    };
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'site_photo';
  const compressedFile = new File([bestBlob], `${baseName}.jpg`, {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
  const compressedUrl = await readAsDataUrl(bestBlob);
  return {
    file: compressedFile,
    dataUrl: compressedUrl,
    sizeKb: Math.max(1, Math.round(bestBlob.size / 1024)),
  };
}

interface ProjectScheduleTabProps {
  project: Project;
  currentUser: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
  onReplaceScheduleTasks: (projectId: string, tasks: ScheduleTask[]) => void;
  onUpdateTaskActualProgress: (projectId: string, taskId: string, actualProgress: number) => void;
  onUpdateTaskDates: (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => void;
  deepLinkDailyReportId?: string | null;
  deepLinkTaskId?: string | null;
  deepLinkNonce?: number;
  quickCreateDailyReportNonce?: number;
  onConsumeDeepLink?: () => void;
  onAddDailyReport: (
    projectId: string,
    report: DailyProgressReport
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

interface ScheduleTabChangeAckEntry {
  userId: string;
  userName: string;
  role: RoleId;
  acknowledgedAt: string;
}

interface ScheduleTabChangeAlert {
  id: string;
  oldStartDate: string;
  newStartDate: string;
  oldEndDate: string;
  newEndDate: string;
  deltaDays: number;
  shiftedTasksCount: number;
  updatedBy: string;
  updatedById?: string;
  updatedAt: string;
  acknowledgedBy: ScheduleTabChangeAckEntry[];
}

function parseIsoDayUtcLocal(iso?: string): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function formatUtcDayIsoLocal(day: number): string {
  const dt = new Date(day * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function alignTasksIntoProjectWindow(
  tasks: ScheduleTask[],
  projectStart: string,
  projectEnd: string
): ScheduleTask[] {
  const newStartDay = parseIsoDayUtcLocal(projectStart);
  const newEndDay = parseIsoDayUtcLocal(projectEnd);
  if (newStartDay === null || newEndDay === null || tasks.length === 0) return tasks;
  const safeNewEnd = Math.max(newStartDay, newEndDay);
  const taskDays = tasks
    .flatMap((t) => [parseIsoDayUtcLocal(t.plannedStart), parseIsoDayUtcLocal(t.plannedEnd)])
    .filter((d): d is number => d !== null);
  const oldStartDay = taskDays.length > 0 ? Math.min(...taskDays) : newStartDay;
  const oldEndDay = Math.max(oldStartDay, taskDays.length > 0 ? Math.max(...taskDays) : safeNewEnd);
  const oldSpan = Math.max(0, oldEndDay - oldStartDay);
  const newSpan = Math.max(0, safeNewEnd - newStartDay);
  const deltaDays = newStartDay - oldStartDay;

  return tasks.map((task) => {
    const sDay = parseIsoDayUtcLocal(task.plannedStart);
    const eDay = parseIsoDayUtcLocal(task.plannedEnd);
    if (sDay === null || eDay === null) {
      return {
        ...task,
        plannedStart: formatUtcDayIsoLocal(newStartDay),
        plannedEnd: formatUtcDayIsoLocal(safeNewEnd),
      };
    }
    const normEnd = Math.max(sDay, eDay);
    let nextStart: number;
    let nextEnd: number;
    if (oldSpan > 0 && newSpan < oldSpan) {
      const relStart = Math.max(0, Math.min(1, (sDay - oldStartDay) / oldSpan));
      const relEnd = Math.max(relStart, Math.min(1, (normEnd - oldStartDay) / oldSpan));
      nextStart = newStartDay + Math.round(relStart * newSpan);
      nextEnd = newStartDay + Math.round(relEnd * newSpan);
    } else {
      const dur = normEnd - sDay;
      nextStart = sDay + deltaDays;
      nextEnd = normEnd + deltaDays;
      if (nextStart < newStartDay) {
        nextStart = newStartDay;
        nextEnd = Math.min(safeNewEnd, nextStart + dur);
      }
      if (nextEnd > safeNewEnd) {
        nextEnd = safeNewEnd;
        nextStart = Math.max(newStartDay, nextEnd - dur);
      }
    }
    nextStart = Math.max(newStartDay, Math.min(safeNewEnd, nextStart));
    nextEnd = Math.max(nextStart, Math.min(safeNewEnd, nextEnd));
    return {
      ...task,
      plannedStart: formatUtcDayIsoLocal(nextStart),
      plannedEnd: formatUtcDayIsoLocal(nextEnd),
    };
  });
}

export const ProjectScheduleTab: React.FC<ProjectScheduleTabProps> = ({
  project,
  currentUser,
  users = [],
  companyLogoUrl,
  deepLinkDailyReportId,
  deepLinkTaskId,
  deepLinkNonce,
  quickCreateDailyReportNonce,
  onConsumeDeepLink,
  onReplaceScheduleTasks,
  onUpdateTaskActualProgress,
  onUpdateTaskDates,
  onAddDailyReport,
}) => {
  const [viewMode, setViewMode] = useState<'gantt' | 'table'>('gantt');
  const [uploadStatus, setUploadStatus] = useState<string>('');
  const [uploadError, setUploadError] = useState<string>('');
  const [confirmClearSchedule, setConfirmClearSchedule] = useState(false);
  const [showPdfReport, setShowPdfReport] = useState(false);

  // Daily progress report (Nikkoh PDF form + full persisted history + date filter)
  const [showDailyReportForm, setShowDailyReportForm] = useState(false);
  const [previewDailyReport, setPreviewDailyReport] = useState<DailyProgressReport | null>(null);
  const [dailyDateFilter, setDailyDateFilter] = useState<string>('');
  const lastQuickDailyNonceRef = useRef<number>(quickCreateDailyReportNonce ?? 0);

  useEffect(() => {
    if (
      !quickCreateDailyReportNonce ||
      quickCreateDailyReportNonce === lastQuickDailyNonceRef.current
    ) {
      return;
    }
    lastQuickDailyNonceRef.current = quickCreateDailyReportNonce;
    setShowDailyReportForm(true);
  }, [quickCreateDailyReportNonce]);

  const todayStr = getLocalDateStr();
  const summary = evaluateScheduleVariance(project.scheduleTasks, todayStr);

  const myScheduleActionItems = useMemo(
    () =>
      evaluateRoleScopedTabActionItems(project, currentUser, [], todayStr)
        .schedule,
    [project, currentUser, todayStr]
  );
  const [onlyMyActions, setOnlyMyActions] = useState(false);

  useEffect(() => {
    setOnlyMyActions(false);
  }, [project.id, currentUser.id]);

  useEffect(() => {
    if (onlyMyActions && myScheduleActionItems.length === 0) {
      setOnlyMyActions(false);
    }
  }, [onlyMyActions, myScheduleActionItems.length]);

  const scheduleActionReasonByTaskId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of myScheduleActionItems) {
      if (item.entityId && !map[item.entityId]) {
        map[item.entityId] = item.reason;
      }
    }
    return map;
  }, [myScheduleActionItems]);

  const displayedTasks = useMemo(
    () =>
      onlyMyActions
        ? project.scheduleTasks.filter((t) =>
            Boolean(scheduleActionReasonByTaskId[t.id])
          )
        : project.scheduleTasks,
    [project.scheduleTasks, onlyMyActions, scheduleActionReasonByTaskId]
  );

  const sortedDailyReports = [...(project.dailyReports ?? [])].sort((a, b) => {
    const dateCmp = String(b.date ?? '').localeCompare(String(a.date ?? ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.createdAt ?? b.id ?? '').localeCompare(String(a.createdAt ?? a.id ?? ''));
  });

  // =========================================================================
  // BÁO CÁO CUỐI NGÀY 30 GIÂY & VƯỚNG MẮC HIỆN TRƯỜNG (MOBILE-FIRST)
  // =========================================================================
  const plannedProgressForQuickReport = useMemo(() => {
    if ((project.scheduleTasks ?? []).length > 0 && summary.avgPlannedProgress > 0) {
      return Math.min(100, Math.max(0, Math.round(summary.avgPlannedProgress)));
    }
    const startDay = parseIsoDayUtcLocal(project.startDate);
    const endDay = parseIsoDayUtcLocal(project.endDate);
    const todayDay = parseIsoDayUtcLocal(todayStr);
    if (startDay !== null && endDay !== null && todayDay !== null && endDay > startDay) {
      if (todayDay <= startDay) return 0;
      if (todayDay >= endDay) return 100;
      return Math.round(((todayDay - startDay) / (endDay - startDay)) * 100);
    }
    return 0;
  }, [project.scheduleTasks, summary.avgPlannedProgress, project.startDate, project.endDate, todayStr]);

  const latestReportTomorrowLines = useMemo(() => {
    const latest = sortedDailyReports[0];
    if (!latest) return '';
    const lines = (latest.tomorrowWorkContent ?? [])
      .map((l) => String(l || '').trim())
      .filter(Boolean);
    return lines.join('\n');
  }, [sortedDailyReports]);

  const defaultActualProgressForQuick = useMemo(() => {
    if (sortedDailyReports[0] && typeof sortedDailyReports[0].actualProgressPercent === 'number') {
      return Math.min(100, Math.max(0, Math.round(sortedDailyReports[0].actualProgressPercent)));
    }
    return Math.min(100, Math.max(0, Math.round(summary.avgActualProgress || 0)));
  }, [sortedDailyReports, summary.avgActualProgress]);

  const isFieldReporterRole =
    currentUser.role === 'SITE_SUPERVISOR' || currentUser.role === 'PM';
  const [quickReportOpen, setQuickReportOpen] = useState<boolean>(
    currentUser.role === 'SITE_SUPERVISOR' || currentUser.role === 'PM'
  );
  const [quickActualPct, setQuickActualPct] = useState<number>(defaultActualProgressForQuick);
  const [quickTodayDone, setQuickTodayDone] = useState<string>(latestReportTomorrowLines);
  const [quickTomorrowPlan, setQuickTomorrowPlan] = useState<string>('');
  const [quickTomorrowWorkers, setQuickTomorrowWorkers] = useState<number>(8);
  const [quickPhotos, setQuickPhotos] = useState<
    Array<{ id: string; url: string; sizeKb: number; name: string }>
  >([]);
  const [quickPhotoCompressing, setQuickPhotoCompressing] = useState<boolean>(false);
  const [quickIssueEnabled, setQuickIssueEnabled] = useState<boolean>(false);
  const [quickIssueCategory, setQuickIssueCategory] =
    useState<SiteIssueCategoryKey>('CHO_CDT');
  const [quickIssueNote, setQuickIssueNote] = useState<string>('');
  const [quickSubmitting, setQuickSubmitting] = useState<boolean>(false);
  const [quickFeedback, setQuickFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Sync defaults when switching project
  useEffect(() => {
    setQuickActualPct(defaultActualProgressForQuick);
    setQuickTodayDone(latestReportTomorrowLines);
  }, [project.id, defaultActualProgressForQuick, latestReportTomorrowLines]);

  // Site Issue Cards (persisted in localStorage + project.sampleHeader._siteIssueCards)
  const loadMergedSiteIssues = (): SiteIssueCardRecord[] => {
    const map = new Map<string, SiteIssueCardRecord>();
    const fromHeader = (
      project.sampleHeader as { _siteIssueCards?: SiteIssueCardRecord[] } | undefined
    )?._siteIssueCards;
    if (Array.isArray(fromHeader)) {
      for (const item of fromHeader) {
        if (item?.id) map.set(item.id, item);
      }
    }
    try {
      const raw = window.localStorage.getItem(`nikkoh_site_issues_${project.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SiteIssueCardRecord[];
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) map.set(item.id, item);
          }
        }
      }
    } catch {
      // ignore storage read error
    }
    return Array.from(map.values()).sort((a, b) =>
      String(b.reportedAt || '').localeCompare(String(a.reportedAt || ''))
    );
  };

  const [siteIssues, setSiteIssues] = useState<SiteIssueCardRecord[]>(loadMergedSiteIssues);
  useEffect(() => {
    setSiteIssues(loadMergedSiteIssues());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, project.sampleHeader]);

  const persistSiteIssues = async (nextIssues: SiteIssueCardRecord[]) => {
    setSiteIssues(nextIssues);
    try {
      window.localStorage.setItem(
        `nikkoh_site_issues_${project.id}`,
        JSON.stringify(nextIssues)
      );
      window.dispatchEvent(
        new CustomEvent('nikkoh:site-issues-updated', {
          detail: { projectId: project.id },
        })
      );
    } catch {
      // ignore storage write error
    }
    try {
      const mergedSampleHeader = {
        ...(project.sampleHeader ?? {}),
        _siteIssueCards: nextIssues,
      };
      await updateDuAnDirect({
        ...project,
        sampleHeader: mergedSampleHeader as Project['sampleHeader'],
      });
    } catch {
      // ignore offline supabase write error
    }
  };

  const openSiteIssuesList = useMemo(
    () => siteIssues.filter((i) => i.status === 'OPEN'),
    [siteIssues]
  );
  const resolvedSiteIssuesList = useMemo(
    () => siteIssues.filter((i) => i.status === 'RESOLVED'),
    [siteIssues]
  );

  const quickDelayGapPct = Math.max(0, plannedProgressForQuickReport - quickActualPct);
  const isQuickDelayedOver10 = quickDelayGapPct > 10;

  const handleQuickPhotoFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setQuickPhotoCompressing(true);
    setQuickFeedback(null);
    try {
      const nextItems: Array<{ id: string; url: string; sizeKb: number; name: string }> = [];
      for (const file of Array.from(files)) {
        const compressed = await compressSitePhotoUnder500Kb(file);
        const uploaded = await uploadFileToNikkohStorage(
          compressed.file,
          'progress',
          project.id
        );
        nextItems.push({
          id: `qp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : compressed.dataUrl,
          sizeKb: compressed.sizeKb,
          name: compressed.file.name,
        });
      }
      setQuickPhotos((prev) => [...prev, ...nextItems]);
    } catch {
      setQuickFeedback({
        type: 'err',
        text: 'Không thể nén/tải ảnh hiện trường. Vui lòng thử lại.',
      });
    } finally {
      setQuickPhotoCompressing(false);
    }
  };

  const handleSubmitQuickDailyReport = async () => {
    const todayLines = quickTodayDone
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const tomorrowLines = quickTomorrowPlan
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (todayLines.length === 0 && tomorrowLines.length === 0 && !quickIssueNote.trim()) {
      setQuickFeedback({
        type: 'err',
        text: 'Vui lòng nhập ít nhất công việc hôm nay hoặc kế hoạch ngày mai.',
      });
      return;
    }

    setQuickSubmitting(true);
    setQuickFeedback(null);
    try {
      const categoryObj =
        SITE_ISSUE_CATEGORIES.find((c) => c.key === quickIssueCategory) ??
        SITE_ISSUE_CATEGORIES[0];
      const issueLines: string[] = [];
      if (quickIssueEnabled && quickIssueNote.trim()) {
        issueLines.push(`[${categoryObj.label}] ${quickIssueNote.trim()}`);
        const newIssue: SiteIssueCardRecord = {
          id: `iss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          category: categoryObj.key,
          categoryLabel: categoryObj.label,
          note: quickIssueNote.trim(),
          photoUrls: quickPhotos.map((p) => p.url),
          reportedById: currentUser.id,
          reportedByName: currentUser.name,
          reportedAt: new Date().toISOString(),
          status: 'OPEN',
        };
        await persistSiteIssues([newIssue, ...siteIssues]);
      }

      const tomorrowDate = addDaysToDateStr(todayStr, 1);
      const workerCount = Math.max(0, Math.round(Number(quickTomorrowWorkers) || 0));
      const reportSummaryText =
        todayLines.join(' · ') ||
        (issueLines.length > 0 ? issueLines.join(' · ') : 'Cập nhật báo cáo cuối ngày');

      const newReport: DailyProgressReport = {
        id: `dr-quick-${Date.now()}`,
        date: todayStr,
        tomorrowDate,
        reporterName: currentUser.name,
        reporterId: currentUser.id,
        reporterRole: currentUser.role,
        summary: reportSummaryText,
        actualProgressPercent: quickActualPct,
        todayWorkContent: todayLines,
        tomorrowWorkContent:
          tomorrowLines.length > 0
            ? tomorrowLines
            : [`Dự kiến ngày mai (${workerCount} nhân công)`],
        manpowerRows:
          workerCount > 0
            ? [
                {
                  id: `mp-${Date.now()}`,
                  role: 'Nhân công dự kiến ngày mai',
                  todayCount: workerCount,
                  tomorrowCount: workerCount,
                },
              ]
            : [],
        issues: issueLines,
        photoUrls: quickPhotos.map((p) => p.url),
        createdAt: new Date().toISOString(),
      };

      const res = await handleSaveStructuredDailyReport(project.id, newReport);
      if (res.ok) {
        setQuickFeedback({
          type: 'ok',
          text:
            quickIssueEnabled && quickIssueNote.trim()
              ? `Đã gửi Báo cáo cuối ngày (${quickActualPct}%) & bật đèn đỏ vướng mắc [${categoryObj.label}] trên Ra-đa Giám đốc.`
              : `Đã gửi Báo cáo cuối ngày (${quickActualPct}%) thành công.`,
        });
        setQuickPhotos([]);
        setQuickTomorrowPlan('');
        setQuickIssueNote('');
        setQuickIssueEnabled(false);
      } else {
        setQuickFeedback({
          type: 'err',
          text: res.error || 'Không thể lưu báo cáo. Vui lòng thử lại.',
        });
      }
    } finally {
      setQuickSubmitting(false);
    }
  };

  const canResolveSiteIssues =
    !isExternalPartner(currentUser) &&
    (currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR' ||
      currentUser.role === 'PM' ||
      currentUser.role === 'SITE_SUPERVISOR');

  const handleResolveSiteIssue = async (issueId: string) => {
    const next = siteIssues.map((iss) =>
      iss.id === issueId
        ? {
            ...iss,
            status: 'RESOLVED' as const,
            resolvedByName: currentUser.name,
            resolvedAt: new Date().toISOString(),
          }
        : iss
    );
    await persistSiteIssues(next);
  };

  const filteredDailyReports = dailyDateFilter
    ? sortedDailyReports.filter((r) => r.date === dailyDateFilter)
    : sortedDailyReports;

  const lastDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkNonce) return;
    if (!deepLinkDailyReportId && !deepLinkTaskId) return;
    if (lastDeepLinkNonceRef.current === deepLinkNonce) return;
    lastDeepLinkNonceRef.current = deepLinkNonce;

    if (deepLinkDailyReportId) {
      setDailyDateFilter('');
      const matched =
        (project.dailyReports ?? []).find((r) => r.id === deepLinkDailyReportId) ??
        sortedDailyReports[0] ??
        null;
      if (matched) {
        setPreviewDailyReport(matched);
        scrollToAndHighlightDomId(`alert-target-daily-report-${matched.id}`);
      }
    } else if (deepLinkTaskId) {
      setOnlyMyActions(false);
      setViewMode('table');
      window.setTimeout(() => {
        scrollToAndHighlightDomId(`alert-target-gantt-${deepLinkTaskId}`);
      }, 120);
    }
    onConsumeDeepLink?.();
  }, [
    deepLinkDailyReportId,
    deepLinkTaskId,
    deepLinkNonce,
    project.dailyReports,
    sortedDailyReports,
    onConsumeDeepLink,
  ]);

  const handleSaveStructuredDailyReport = async (
    projectId: string,
    report: DailyProgressReport
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await onAddDailyReport(projectId, report);
    if (res && !res.ok) {
      setUploadError(res.error ?? 'Không thể lưu Báo cáo ngày lên Supabase.');
      return res;
    }
    setUploadError('');
    setUploadStatus(
      `Đã lưu Báo cáo ngày ${formatDateVN(report.date)} lên Supabase và gửi thông báo tới PM, GĐDA và Giám đốc.`
    );
    return { ok: true };
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadStatus('');
    setConfirmClearSchedule(false);
    try {
      const parsed = await parseScheduleFile(file, {
        projectStartDate: project.startDate,
        projectEndDate: project.endDate,
      });
      if (parsed.length === 0) {
        setUploadError(
          'Không tìm thấy dòng đầu việc hợp lệ nào (phải có cột Description/Hạng mục và ngày Start/End hợp lệ trong file). Các dòng thông tin chung/tiêu đề không có ngày đã bị lọc bỏ.'
        );
        return;
      }
      onReplaceScheduleTasks(project.id, parsed);
      setUploadStatus(`Đã nhập thành công ${parsed.length} đầu việc hợp lệ từ tệp "${file.name}".`);
      setViewMode('gantt');
    } catch {
      setUploadError('Lỗi đọc tệp tiến độ. Hỗ trợ định dạng .xlsx, .csv hoặc .xml (MS Project).');
    }
    e.target.value = '';
  };

  const handleConfirmClearSchedule = () => {
    onReplaceScheduleTasks(project.id, []);
    setConfirmClearSchedule(false);
    setUploadError('');
    setUploadStatus('Đã xóa toàn bộ danh sách tiến độ hiện tại. Bạn có thể tải lên tệp Excel mới.');
  };

  const handleDownloadSampleCsv = () => {
    const csvContent = [
      'WBS,Tên công việc,Bắt đầu,Kết thúc,Kế hoạch,Thực tế,Phụ trách',
      `1.1,Phá dỡ & Che chắn mặt bằng,${addDaysToDateStr(todayStr, -12)},${addDaysToDateStr(todayStr, -5)},100,100,Giám sát công trình`,
      `1.2,Thi công MEP âm trần & PCCC,${addDaysToDateStr(todayStr, -9)},${addDaysToDateStr(todayStr, -2)},100,75,PM / Nhà thầu MEP`,
      `2.1,Đóng vách thạch cao & Bả matit,${addDaysToDateStr(todayStr, -4)},${addDaysToDateStr(todayStr, 4)},55,70,Giám sát công trình`,
      `2.2,Lắp đặt đồ gỗ nội thất & Đá,${addDaysToDateStr(todayStr, 3)},${addDaysToDateStr(todayStr, 12)},0,0,Purchasing / Giám sát`,
    ].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.code}_Mau_Tien_Do.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportUpdatedScheduleExcel = () => {
    const rows = project.scheduleTasks.map((t) => {
      const evaluation = evaluateScheduleTaskProgress(t, todayStr);
      return {
        WBS: t.wbs,
        'Tên công việc': t.name,
        'Bắt đầu': formatDateVN(t.plannedStart),
        'Kết thúc': formatDateVN(t.plannedEnd),
        'Thời lượng (ngày)': getTaskDurationDays(t.plannedStart, t.plannedEnd),
        '% Kế hoạch': evaluation.plannedProgressToday,
        '% Thực tế': evaluation.actualProgress,
        'Đối soát tự động': evaluation.statusLabel,
        'Phụ trách': t.assigneeRole,
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TienDo_Gantt');
    XLSX.writeFile(wb, `${project.code}_TienDo_CapNhat.xlsx`);
  };

  const chartData = project.scheduleTasks.map((t) => {
    const evaluation = evaluateScheduleTaskProgress(t, todayStr);
    return {
      wbs: t.wbs,
      name: t.name.length > 22 ? `${t.name.slice(0, 22)}...` : t.name,
      planned: evaluation.plannedProgressToday,
      actual: evaluation.actualProgress,
    };
  });

  const isPartner = isExternalPartner(currentUser);
  const isProjectClosed = isProjectExecutionLocked(project);
  const canUpdateProgress =
    !isPartner &&
    !isProjectClosed &&
    (currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR' ||
      currentUser.role === 'PM' ||
      currentUser.role === 'SITE_SUPERVISOR');

  const scheduleChangeAlert = useMemo<ScheduleTabChangeAlert | null>(() => {
    const raw = (
      project.sampleHeader as { scheduleChangeAlert?: ScheduleTabChangeAlert } | undefined
    )?.scheduleChangeAlert;
    if (!raw || typeof raw !== 'object' || !raw.newStartDate || !raw.newEndDate) return null;
    return {
      ...raw,
      acknowledgedBy: Array.isArray(raw.acknowledgedBy) ? raw.acknowledgedBy : [],
    };
  }, [project.sampleHeader]);

  const needsMyScheduleChangeAck = Boolean(
    scheduleChangeAlert &&
      (currentUser.role === 'PM' || currentUser.role === 'SITE_SUPERVISOR') &&
      scheduleChangeAlert.updatedById !== currentUser.id &&
      !scheduleChangeAlert.acknowledgedBy.some((a) => a.userId === currentUser.id)
  );

  const outOfRangeTasksCount = useMemo(() => {
    if (!project.startDate || !project.endDate) return 0;
    return project.scheduleTasks.filter(
      (t) =>
        (t.plannedStart && t.plannedStart < project.startDate) ||
        (t.plannedEnd && t.plannedEnd > project.endDate)
    ).length;
  }, [project.scheduleTasks, project.startDate, project.endDate]);

  const handleAlignTasksToProjectDates = () => {
    if (!project.startDate || !project.endDate || project.scheduleTasks.length === 0) return;
    const aligned = alignTasksIntoProjectWindow(
      project.scheduleTasks,
      project.startDate,
      project.endDate
    );
    onReplaceScheduleTasks(project.id, aligned);
    setUploadError('');
    setUploadStatus(
      `Đã tịnh tiến toàn bộ ${aligned.length} hạng mục vào đúng khung thời gian ${formatDateVN(project.startDate)} → ${formatDateVN(project.endDate)}.`
    );
  };

  return (
    <div className="space-y-6">
      {/* Cảnh báo khẩn cấp cho PM / Giám sát hoặc thông tin tự động tịnh tiến khi đổi Ngày khởi công */}
      {scheduleChangeAlert && needsMyScheduleChangeAck && (
        <div
          data-testid="schedule-tab-urgent-change-alert"
          className="rounded-2xl border-2 border-rose-500 bg-gradient-to-r from-rose-600 via-red-600 to-orange-600 text-white shadow-lg shadow-rose-500/30 p-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/40 flex items-center justify-center shrink-0 animate-pulse">
                <AlertTriangle className="w-5 h-5 text-yellow-200" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-black">
                  🚨 THÔNG BÁO THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ
                </div>
                <p className="text-xs font-bold text-rose-50">
                  Ngày cũ:{' '}
                  <span className="line-through opacity-85 font-mono-tabular">
                    {formatDateVN(scheduleChangeAlert.oldStartDate)} –{' '}
                    {formatDateVN(scheduleChangeAlert.oldEndDate)}
                  </span>{' '}
                  → Ngày mới:{' '}
                  <span className="px-1.5 py-0.5 rounded bg-white text-rose-700 font-black font-mono-tabular">
                    {formatDateVN(scheduleChangeAlert.newStartDate)} –{' '}
                    {formatDateVN(scheduleChangeAlert.newEndDate)}
                  </span>{' '}
                  · Bởi {scheduleChangeAlert.updatedBy}. Toàn bộ các hạng mục tiến độ đã tự động cập nhật theo mốc mới.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('nikkoh:ack-schedule-change-alert', {
                    detail: { projectId: project.id },
                  })
                )
              }
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-black shadow-md border border-white/30 cursor-pointer whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>✅ Xác nhận đã nắm thông tin</span>
            </button>
          </div>
        </div>
      )}

      {scheduleChangeAlert && !needsMyScheduleChangeAck && !isPartner && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarRange className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              Lịch trình đã tự động tịnh tiến theo mốc mới{' '}
              <strong className="font-mono-tabular">
                {formatDateVN(scheduleChangeAlert.newStartDate)} –{' '}
                {formatDateVN(scheduleChangeAlert.newEndDate)}
              </strong>{' '}
              (điều chỉnh bởi <strong>{scheduleChangeAlert.updatedBy}</strong>).
            </span>
          </div>
          <div className="text-[11px] font-bold">
            {scheduleChangeAlert.acknowledgedBy.length > 0 ? (
              <span className="text-emerald-700">
                ✓ Đã xác nhận:{' '}
                {scheduleChangeAlert.acknowledgedBy.map((a) => a.userName).join(', ')}
              </span>
            ) : (
              <span className="text-rose-700 animate-pulse">
                ⏳ Đang chờ PM / Giám sát xác nhận
              </span>
            )}
          </div>
        </div>
      )}

      {/* BÁO CÁO CUỐI NGÀY 30 GIÂY & VƯỚNG MẮC HIỆN TRƯỜNG (BASE.VN MOBILE-FIRST) */}
      {!isPartner && canUpdateProgress && (
        <section
          data-testid="quick-daily-report-30s-card"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900">
                Báo cáo Cuối ngày (30 giây) — {formatDateVN(todayStr)}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Tự điền sẵn kế hoạch từ hôm qua · Tự nén ảnh &lt; 500 KB · Đồng bộ Ra-đa Giám đốc
              </p>
            </div>
            <div className="flex items-center gap-2">
              {openSiteIssuesList.length > 0 && (
                <span className="px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-bold tabular-nums">
                  {openSiteIssuesList.length} vướng mắc mở
                </span>
              )}
              <button
                type="button"
                onClick={() => setQuickReportOpen((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
              >
                {quickReportOpen ? 'Thu gọn' : isFieldReporterRole ? 'Mở form 30s' : 'Gửi báo cáo nhanh'}
              </button>
            </div>
          </div>

          {quickReportOpen && (
            <div className="p-4 space-y-4">
              {quickFeedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold ${
                    quickFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {quickFeedback.text}
                </div>
              )}

              {/* 1. THANH KÉO % TIẾN ĐỘ THỰC TẾ SO VỚI KẾ HOẠCH */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={`quick-actual-pct-${project.id}`}
                    className="text-xs font-extrabold text-slate-900"
                  >
                    1. Tiến độ thực tế hiện trường (%)
                  </label>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span className="text-slate-500">
                      Kế hoạch HĐ: <strong className="text-slate-800">{plannedProgressForQuickReport}%</strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-extrabold border ${
                        isQuickDelayedOver10
                          ? 'bg-rose-50 border-rose-300 text-rose-700'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      }`}
                    >
                      Thực tế: {quickActualPct}%
                    </span>
                  </div>
                </div>
                <input
                  id={`quick-actual-pct-${project.id}`}
                  data-testid="quick-report-progress-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={quickActualPct}
                  onChange={(e) => setQuickActualPct(Number(e.target.value))}
                  className="w-full h-2.5 rounded-lg accent-slate-900 cursor-pointer"
                />
                {isQuickDelayedOver10 && (
                  <div
                    data-testid="quick-report-delay-warning"
                    className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 flex items-center gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="tabular-nums">
                      Cảnh báo đỏ: Đang chậm {quickDelayGapPct}% (&gt; 10%) so với kế hoạch hợp đồng ({plannedProgressForQuickReport}%).
                    </span>
                  </div>
                )}
              </div>

              {/* 2. HÔM NAY ĐÃ LÀM ĐƯỢC GÌ (AUTO-PREFILL TỪ HÔM QUA) & 3. DỰ KIẾN NGÀY MAI */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`quick-today-done-${project.id}`}
                      className="text-xs font-extrabold text-slate-900"
                    >
                      2. ✅ Hôm nay đã làm được gì
                    </label>
                    {latestReportTomorrowLines && (
                      <button
                        type="button"
                        onClick={() => setQuickTodayDone(latestReportTomorrowLines)}
                        className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                      >
                        Nạp dự kiến hôm qua
                      </button>
                    )}
                  </div>
                  <textarea
                    id={`quick-today-done-${project.id}`}
                    data-testid="quick-report-today-input"
                    rows={3}
                    value={quickTodayDone}
                    onChange={(e) => setQuickTodayDone(e.target.value)}
                    placeholder="Tự điền sẵn từ kế hoạch ngày hôm qua — chỉ cần sửa/xác nhận..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`quick-tomorrow-plan-${project.id}`}
                      className="text-xs font-extrabold text-slate-900"
                    >
                      3. 📅 Dự kiến ngày mai làm gì
                    </label>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="font-semibold text-slate-600">Nhân công:</span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        data-testid="quick-report-workers-input"
                        value={quickTomorrowWorkers}
                        onChange={(e) => setQuickTomorrowWorkers(Math.max(0, Number(e.target.value)))}
                        className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-900 tabular-nums text-center"
                      />
                    </div>
                  </div>
                  <textarea
                    id={`quick-tomorrow-plan-${project.id}`}
                    data-testid="quick-report-tomorrow-input"
                    rows={3}
                    value={quickTomorrowPlan}
                    onChange={(e) => setQuickTomorrowPlan(e.target.value)}
                    placeholder="VD: Đóng vách thạch cao khu B, lắp đèn âm trần hành lang..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              {/* 4. CHỤP ẢNH HIỆN TRƯỜNG (TỰ NÉN < 500 KB) & 5. BÁO VƯỚNG MẮC */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* 4. Ảnh hiện trường */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      4. 📸 Ảnh hiện trường (&lt; 500 KB/ảnh)
                    </span>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
                      <Camera className="w-3.5 h-3.5" />
                      <span>{quickPhotoCompressing ? 'Đang nén ảnh...' : 'Chụp / Chọn ảnh'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        capture="environment"
                        disabled={quickPhotoCompressing}
                        onChange={(e) => {
                          void handleQuickPhotoFiles(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {quickPhotos.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {quickPhotos.map((p) => (
                        <div
                          key={p.id}
                          className="relative w-16 h-16 rounded-lg border border-slate-200 overflow-hidden bg-slate-100"
                        >
                          <img src={p.url} alt={p.name} className="w-full h-full object-cover" />
                          <span className="absolute bottom-0 inset-x-0 bg-slate-950/75 text-white text-[9px] font-bold text-center tabular-nums">
                            {p.sizeKb} KB
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setQuickPhotos((prev) => prev.filter((item) => item.id !== p.id))
                            }
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center cursor-pointer"
                            aria-label="Xóa ảnh"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Hỗ trợ chụp trực tiếp bằng camera điện thoại, hệ thống tự nén nhẹ dưới 500 KB.
                    </p>
                  )}
                </div>

                {/* 5. Báo vướng mắc phát sinh */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      5. 🚨 Báo vướng mắc phát sinh
                    </span>
                    <button
                      type="button"
                      data-testid="quick-report-toggle-issue-btn"
                      onClick={() => setQuickIssueEnabled((v) => !v)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                        quickIssueEnabled
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {quickIssueEnabled ? 'Đang bật báo vướng mắc' : '+ Có vướng mắc'}
                    </button>
                  </div>

                  {quickIssueEnabled ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {SITE_ISSUE_CATEGORIES.map((cat) => (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => setQuickIssueCategory(cat.key)}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-bold cursor-pointer ${
                              quickIssueCategory === cat.key
                                ? 'bg-rose-50 border-rose-400 text-rose-800'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        data-testid="quick-report-issue-note-input"
                        value={quickIssueNote}
                        onChange={(e) => setQuickIssueNote(e.target.value)}
                        placeholder="Mô tả vướng mắc để bật đèn đỏ Ra-đa Giám đốc & PM..."
                        className="w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-rose-500"
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Chọn nhóm lỗi (Chờ CĐT / Thiếu nhân công / Chậm vật tư / Sai khác bản vẽ) khi cần hỗ trợ gấp.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-testid="quick-report-submit-btn"
                  disabled={quickSubmitting || quickPhotoCompressing}
                  onClick={() => void handleSubmitQuickDailyReport()}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  {quickSubmitting ? 'Đang gửi báo cáo...' : 'Gửi Báo cáo cuối ngày (30s)'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* THẺ VƯỚNG MẮC HIỆN TRƯỜNG (GIỮ ĐÈN ĐỎ TRÊN RA-ĐA CHO ĐẾN KHI BẤM ĐÃ XỬ LÝ XONG) */}
      {!isPartner && (openSiteIssuesList.length > 0 || resolvedSiteIssuesList.length > 0) && (
        <section
          data-testid="site-issues-tracker-panel"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold text-slate-900">
              Vướng mắc Hiện trường đang theo dõi
            </h3>
            <span className="text-[11px] font-bold text-slate-600 tabular-nums">
              Đang mở: <strong className="text-rose-700">{openSiteIssuesList.length}</strong> · Đã xử lý:{' '}
              <strong className="text-emerald-700">{resolvedSiteIssuesList.length}</strong>
            </span>
          </div>
          <div className="divide-y divide-slate-200">
            {openSiteIssuesList.map((iss) => (
              <div
                key={iss.id}
                data-testid={`site-issue-open-${iss.id}`}
                className="px-4 py-3 bg-rose-50/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded border border-rose-300 bg-rose-100 text-rose-800 text-[11px] font-extrabold">
                      {iss.categoryLabel}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Báo bởi <strong>{iss.reportedByName}</strong> · {formatDateVN(iss.reportedAt.slice(0, 10))}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900">{iss.note}</p>
                </div>
                {canResolveSiteIssues && (
                  <button
                    type="button"
                    data-testid={`resolve-site-issue-btn-${iss.id}`}
                    onClick={() => void handleResolveSiteIssue(iss.id)}
                    className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Đã xử lý xong</span>
                  </button>
                )}
              </div>
            ))}

            {resolvedSiteIssuesList.slice(0, 3).map((iss) => (
              <div
                key={iss.id}
                className="px-4 py-2.5 bg-white flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-slate-700 truncate">
                    [{iss.categoryLabel}] {iss.note}
                  </span>
                </div>
                <span className="text-[11px] text-emerald-700 font-semibold shrink-0">
                  Đã xử lý bởi {iss.resolvedByName || 'Quản lý'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Upload Bar & View Mode Switcher */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-bold text-slate-900">
              Tiến độ &amp; Biểu đồ Gantt
            </h3>
            {project.startDate && project.endDate && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 font-mono-tabular">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {formatDateVN(project.startDate)} → {formatDateVN(project.endDate)}
                </span>
              </span>
            )}
            {canUpdateProgress && outOfRangeTasksCount > 0 && (
              <button
                type="button"
                onClick={handleAlignTasksToProjectDates}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tịnh tiến {outOfRangeTasksCount} mục vào khung dự án</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isPartner && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadSampleCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>File mẫu</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportUpdatedScheduleExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Xuất Excel</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Nhập tiến độ</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.xml"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </>
            )}

            <button
              type="button"
              data-testid="export-schedule-pdf-btn"
              disabled={project.scheduleTasks.length === 0}
              onClick={() => setShowPdfReport(true)}
              title="Xuất Báo cáo Tiến độ Thi công (PDF)"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-amber-600" />
              <span>Xuất PDF</span>
            </button>

            {canUpdateProgress && (
              <button
                type="button"
                disabled={project.scheduleTasks.length === 0}
                onClick={() => setConfirmClearSchedule(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed text-rose-700 text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa tiến độ</span>
              </button>
            )}
          </div>
        </div>

        {confirmClearSchedule && (
          <div
            role="alertdialog"
            aria-label="Xác nhận xóa toàn bộ tiến độ"
            className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="text-red-900">
              <p className="font-bold">
                Xác nhận xóa toàn bộ {project.scheduleTasks.length} đầu việc tiến độ hiện tại?
              </p>
              <p className="text-red-700 mt-0.5">
                Thao tác này sẽ làm trống bảng tiến độ để bạn nhập lại tệp Excel mới sạch sẽ.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearSchedule(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmClearSchedule}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                Xác nhận xóa toàn bộ
              </button>
            </div>
          </div>
        )}

        {/* View Switcher */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('gantt')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'gantt'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5 text-amber-600" />
                <span>Chế độ Biểu đồ Gantt (Kéo thả)</span>
              </button>

              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5 text-slate-600" />
                <span>Bảng đầu việc &amp; Đối soát (%)</span>
              </button>
            </div>

            {myScheduleActionItems.length > 0 && (
              <button
                type="button"
                data-testid="schedule-filter-my-actions"
                onClick={() => {
                  setOnlyMyActions((prev) => {
                    const next = !prev;
                    if (next) setViewMode('table');
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer border ${
                  onlyMyActions
                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-current" />
                <span>Cần xử lý ({myScheduleActionItems.length})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {uploadStatus && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800 font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{uploadStatus}</span>
        </div>
      )}

      {uploadError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-700 font-semibold">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Variance KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tổng số đầu việc</p>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1">
            {summary.totalTasks} hạng mục
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tiến độ Kế hoạch trung bình</p>
          <p className="text-xl font-bold text-slate-700 font-mono-tabular mt-1">
            {summary.avgPlannedProgress}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tiến độ Thực tế đạt được</p>
          <p
            className={`text-xl font-bold font-mono-tabular mt-1 ${
              summary.variancePercent < 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {summary.avgActualProgress}% ({summary.variancePercent >= 0 ? `+${summary.variancePercent}%` : `${summary.variancePercent}%`})
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Đầu việc đang chậm tiến độ</p>
          <p className={`text-xl font-bold font-mono-tabular mt-1 ${summary.delayedTasksCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
            {summary.delayedTasksCount} đầu việc
          </p>
        </div>
      </div>

      {/* VIEW MODE 1: INTERACTIVE GANTT CHART */}
      {viewMode === 'gantt' && (
        <InteractiveGanttChart
          tasks={displayedTasks}
          projectStart={project.startDate}
          projectEnd={project.endDate}
          todayStr={todayStr}
          canEditDates={canUpdateProgress}
          canEditProgress={canUpdateProgress}
          onUpdateTaskDates={(taskId, newStart, newEnd) =>
            onUpdateTaskDates(project.id, taskId, newStart, newEnd)
          }
          onUpdateTaskProgress={(taskId, actualProgress) =>
            onUpdateTaskActualProgress(project.id, taskId, actualProgress)
          }
        />
      )}

      {/* VIEW MODE 2: TASK TABLE & PROGRESS BAR CHART */}
      {viewMode === 'table' && (
        <>
          {chartData.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h4 className="text-sm font-bold text-slate-900 mb-4">
                Biểu đồ đối soát % Kế hoạch vs % Thực tế theo từng đầu việc
              </h4>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="wbs" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      formatter={(val: unknown) => `${val}%`}
                      contentStyle={{ fontSize: 12, borderRadius: 8 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="planned" name="% Kế hoạch" fill="#64748B" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="actual" name="% Thực tế" fill="#D97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Danh sách đầu việc &amp; Điều chỉnh ngày thực hiện
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  % Kế hoạch &amp; Đối soát tự động tính theo ngày hiện tại: {formatDateVN(todayStr)}
                </p>
              </div>
              <span className="text-xs text-slate-500">
                {canUpdateProgress ? 'Có thể chỉnh trực tiếp ngày BĐ/KT và % Thực tế' : 'Chế độ chỉ xem'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 w-16">WBS</th>
                    <th className="py-3 px-3">Tên công việc / Hạng mục</th>
                    <th className="py-3 px-3">Ngày bắt đầu</th>
                    <th className="py-3 px-3">Ngày kết thúc</th>
                    <th className="py-3 px-3 text-right">% Kế hoạch</th>
                    <th className="py-3 px-3 text-right">% Thực tế</th>
                    <th className="py-3 px-3">Đối soát tự động</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {displayedTasks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        {onlyMyActions
                          ? 'Không có đầu việc chậm tiến độ nào cần bạn xử lý.'
                          : 'Chưa có tệp tiến độ. Hãy tải lên tệp .xlsx, .csv hoặc .xml (MS Project) ở nút phía trên.'}
                      </td>
                    </tr>
                  ) : (
                    displayedTasks.map((task) => {
                      const evaluation = evaluateScheduleTaskProgress(task, todayStr);
                      const myTaskReason = scheduleActionReasonByTaskId[task.id];

                      return (
                        <tr
                          key={task.id}
                          id={`alert-target-gantt-${task.id}`}
                          className={
                            myTaskReason
                              ? 'bg-rose-50/40'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-3 font-mono-tabular font-semibold text-slate-700">
                            {task.wbs}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-semibold text-slate-900">{task.name}</p>
                              {myTaskReason && (
                                <span
                                  data-testid={`schedule-my-action-badge-${task.id}`}
                                  className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                                >
                                  🔴 Việc của bạn: {myTaskReason}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500">{task.assigneeRole}</p>
                          </td>
                          <td className="py-3 px-3">
                            {canUpdateProgress ? (
                              <input
                                type="date"
                                aria-label={`Ngày bắt đầu ${task.name}`}
                                value={task.plannedStart}
                                onChange={(e) => {
                                  const nextStart = e.target.value;
                                  if (nextStart && nextStart <= task.plannedEnd) {
                                    onUpdateTaskDates(project.id, task.id, nextStart, task.plannedEnd);
                                  }
                                }}
                                className="px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular">{formatDateVN(task.plannedStart)}</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            {canUpdateProgress ? (
                              <input
                                type="date"
                                aria-label={`Ngày kết thúc ${task.name}`}
                                value={task.plannedEnd}
                                onChange={(e) => {
                                  const nextEnd = e.target.value;
                                  if (nextEnd && nextEnd >= task.plannedStart) {
                                    onUpdateTaskDates(project.id, task.id, task.plannedStart, nextEnd);
                                  }
                                }}
                                className="px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular">{formatDateVN(task.plannedEnd)}</span>
                            )}
                          </td>
                          <td
                            className={`py-3 px-3 text-right font-mono-tabular font-semibold ${
                              evaluation.isNotStarted ? 'text-slate-400' : 'text-slate-700'
                            }`}
                          >
                            {evaluation.plannedProgressToday}%
                          </td>
                          <td className="py-3 px-3 text-right">
                            {canUpdateProgress ? (
                              <input
                                type="number"
                                aria-label={`Tiến độ thực tế ${task.name}`}
                                min={0}
                                max={100}
                                value={task.actualProgress}
                                onChange={(e) =>
                                  onUpdateTaskActualProgress(
                                    project.id,
                                    task.id,
                                    Math.max(0, Math.min(100, Number(e.target.value)))
                                  )
                                }
                                className="w-16 px-2 py-1 text-right border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular font-bold">{task.actualProgress}%</span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {evaluation.status === 'NOT_STARTED' ? (
                              <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                                <span>Chưa tới hạn thực hiện</span>
                              </span>
                            ) : evaluation.status === 'COMPLETED' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Hoàn thành</span>
                              </span>
                            ) : evaluation.status === 'OVERDUE' ? (
                              <span className="inline-flex items-center gap-1 text-red-700 font-bold font-mono-tabular">
                                <AlertCircle className="w-3.5 h-3.5" />
                                <span>Trễ hạn hoàn thành (-{evaluation.delayPercent}%)</span>
                              </span>
                            ) : evaluation.status === 'DELAYED' ? (
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold font-mono-tabular">
                                <Clock className="w-3.5 h-3.5" />
                                <span>Chậm {evaluation.delayPercent}%</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đạt tiến độ</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Daily Progress Report (Nikkoh DAILY REPORT PDF + Full Persisted History) */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Camera className="w-4 h-4 text-amber-600" />
            <span>
              Báo cáo Tiến độ Ngày ({sortedDailyReports.length})
            </span>
          </h4>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="date"
                value={dailyDateFilter}
                onChange={(e) => setDailyDateFilter(e.target.value)}
                aria-label="Lọc báo cáo theo ngày"
                className="bg-transparent text-xs font-mono-tabular text-slate-700 outline-none"
              />
              {dailyDateFilter && (
                <button
                  type="button"
                  onClick={() => setDailyDateFilter('')}
                  className="text-[11px] font-semibold text-red-600 hover:underline ml-1 cursor-pointer"
                >
                  Tất cả
                </button>
              )}
            </div>
          </div>
        </div>

        {filteredDailyReports.length === 0 ? (
          <div className="text-center py-8 bg-slate-50 rounded-xl border border-dashed border-slate-200 space-y-2">
            <p className="text-xs text-slate-500">
              {dailyDateFilter
                ? `Không có Báo cáo tiến độ ngày ${formatDateVN(dailyDateFilter)}.`
                : 'Chưa có nhật ký báo cáo tiến độ ngày cho công trình này.'}
            </p>
            {dailyDateFilter && (
              <button
                type="button"
                onClick={() => setDailyDateFilter('')}
                className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Hiển thị tất cả {sortedDailyReports.length} báo cáo đã lưu
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredDailyReports.map((dr) => {
              const totals = computeManpowerTotals(dr.manpowerRows);
              const totalPhotoCount =
                dr.photoGroups && dr.photoGroups.length > 0
                  ? dr.photoGroups.reduce((s, g) => s + (g.photoUrls?.length ?? 0), 0)
                  : dr.photoUrls.length;
              const previewThumbs =
                dr.photoGroups && dr.photoGroups.length > 0
                  ? dr.photoGroups.flatMap((g) => g.photoUrls).slice(0, 6)
                  : dr.photoUrls.slice(0, 6);

              return (
                <div
                  key={dr.id}
                  id={`alert-target-daily-report-${dr.id}`}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-white transition-colors p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-slate-900 text-white font-mono-tabular font-bold text-[11px]">
                          {formatDateVN(dr.date)}
                        </span>
                        <span className="font-bold text-slate-900">
                          {dr.siteEngineerName || dr.reporterName} (
                          {getRoleShortLabel(dr.reporterRole)})
                        </span>
                        {typeof dr.actualProgressPercent === 'number' && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-semibold font-mono-tabular text-[11px]">
                            Tiến độ: {dr.actualProgressPercent}%
                          </span>
                        )}
                        {totals.todayTotal > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold text-[11px]">
                            <Users className="w-3 h-3" />
                            <span>
                              Nhân lực: {totals.todayTotal} (Mai: {totals.tomorrowTotal})
                            </span>
                          </span>
                        )}
                        {totalPhotoCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-semibold text-[11px]">
                            {totalPhotoCount} ảnh hiện trường
                          </span>
                        )}
                      </div>
                      {dr.workingHours && (
                        <div className="text-[11px] text-slate-500">
                          Giờ làm việc: {dr.workingHours}
                          {dr.pmName ? ` · PM: ${dr.pmName}` : ''}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewDailyReport(dr)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Xuất PDF</span>
                      </button>
                      {dr.pdfUrl && (
                        <a
                          href={dr.pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-slate-500 text-slate-700 text-[11px] font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF gốc</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Structured or Legacy summary */}
                  {dr.todayWorkContent && dr.todayWorkContent.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      <div className="bg-white rounded-lg border border-slate-200 p-2.5 space-y-1">
                        <div className="font-bold text-slate-700 text-[11px] uppercase">
                          Công việc TODAY ({formatDateVN(dr.date)})
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                          {dr.todayWorkContent.slice(0, 4).map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                          {dr.todayWorkContent.length > 4 && (
                            <li className="text-slate-400 italic">
                              ...và {dr.todayWorkContent.length - 4} đầu việc khác (xem chi tiết trong PDF)
                            </li>
                          )}
                        </ul>
                      </div>
                      <div className="bg-white rounded-lg border border-slate-200 p-2.5 space-y-1">
                        <div className="font-bold text-slate-700 text-[11px] uppercase">
                          Kế hoạch TOMORROW ({dr.tomorrowDate ? formatDateVN(dr.tomorrowDate) : 'Ngày mai'})
                        </div>
                        {dr.tomorrowWorkContent && dr.tomorrowWorkContent.length > 0 ? (
                          <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                            {dr.tomorrowWorkContent.slice(0, 4).map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-slate-400 italic">Chưa ghi nhận kế hoạch ngày mai</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-700 leading-relaxed">{dr.summary}</p>
                  )}

                  {dr.issues && dr.issues.length > 0 && (
                    <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                      <span className="font-bold">Vướng mắc (Issue): </span>
                      <span>{dr.issues.join(' · ')}</span>
                    </div>
                  )}

                  {previewThumbs.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {previewThumbs.map((url, idx) => (
                        <a key={idx} href={url} target="_blank" rel="noreferrer">
                          <img
                            src={url}
                            alt={`Báo cáo ngày ${dr.date} #${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-16 h-16 object-cover rounded-lg border border-slate-200 hover:opacity-90"
                          />
                        </a>
                      ))}
                      {totalPhotoCount > previewThumbs.length && (
                        <button
                          type="button"
                          onClick={() => setPreviewDailyReport(dr)}
                          className="w-16 h-16 rounded-lg border border-dashed border-slate-300 bg-slate-100 text-slate-600 font-bold text-[11px] flex items-center justify-center cursor-pointer hover:bg-slate-200"
                        >
                          +{totalPhotoCount - previewThumbs.length} ảnh
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showDailyReportForm && (
        <DailyReportFormModal
          project={project}
          currentUser={currentUser}
          users={users}
          defaultActualProgress={summary.avgActualProgress}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setShowDailyReportForm(false)}
          onSubmitReport={handleSaveStructuredDailyReport}
        />
      )}

      {previewDailyReport && (
        <DailyReportPdfPreviewModal
          project={project}
          report={previewDailyReport}
          users={users}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setPreviewDailyReport(null)}
        />
      )}

      {showPdfReport && (
        <SchedulePdfPrintModal
          project={project}
          users={users}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setShowPdfReport(false)}
        />
      )}
    </div>
  );
};
