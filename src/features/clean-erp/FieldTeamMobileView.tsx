import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FilePlus2,
  Hammer,
  Loader2,
  Plus,
  Receipt,
  RotateCcw,
  Send,
  ShieldAlert,
  Upload,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  AcceptanceRecord,
  DailyProgressReport,
  ExpenseCategory,
  ExpenseItem,
  OtherExpenseAttachment,
  OtherExpenseFlowType,
  Project,
  ProjectContractor,
  ScheduleTask,
  SiteAdvanceAttachment,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateExpenseAfterTax,
  evaluateScheduleVariance,
  getLocalDateStr,
  isExpenseActiveRecord,
} from '../../utils/calculations';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  CreateFieldPoProposalPayload,
  CreateSiteAdvancePayload,
  PmFieldProposalReviewDecision,
  SubmitSiteAdvanceSettlementPayload,
} from '../../utils/siteSupervisorWorkflow';
import { CreateThreeFlowExpensePayload } from '../../utils/otherExpenses';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { updateDuAnDirect } from '../../services/nikkohStore';
import { ProjectScheduleTab } from '../../components/tabs/ProjectScheduleTab';
import type { SiteIssueCardShared } from './ExecutiveRadarHeader';

type SiteIssueCategoryKey =
  | 'CHO_CDT'
  | 'THIEU_NHAN_CONG'
  | 'CHAM_VAT_TU'
  | 'SAI_KHAC_BAN_VE';

const SITE_ISSUE_CATEGORIES: Array<{ key: SiteIssueCategoryKey; label: string }> = [
  { key: 'CHO_CDT', label: 'Chờ CĐT' },
  { key: 'THIEU_NHAN_CONG', label: 'Thiếu nhân công' },
  { key: 'CHAM_VAT_TU', label: 'Chậm vật tư' },
  { key: 'SAI_KHAC_BAN_VE', label: 'Sai khác bản vẽ' },
];

const PM_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Chi phí ngoại giao',
  'Chi phí quản lý',
  'Chi phí khác',
  'Phát sinh thầu phụ',
  'Chi phí quản lý / Chi phí ngoài không hóa đơn',
];

const MAX_COMPRESSED_PHOTO_BYTES = 480 * 1024; // < 500 KB / ảnh

async function compressPhotoUnder500Kb(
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

  let scale = Math.min(1, 1440 / Math.max(img.width || 1, img.height || 1));
  let quality = 0.8;
  let blob: Blob | null = null;

  for (let attempt = 0; attempt < 7; attempt++) {
    const w = Math.max(320, Math.round((img.width || 800) * scale));
    const h = Math.max(240, Math.round((img.height || 600) * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (blob && blob.size <= MAX_COMPRESSED_PHOTO_BYTES) {
      break;
    }
    quality = Math.max(0.45, quality - 0.1);
    scale *= 0.84;
  }

  if (!blob) {
    return {
      file,
      dataUrl: originalDataUrl,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
    };
  }

  const cleanName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  const compressedFile = new File([blob], cleanName, { type: 'image/jpeg' });
  const compressedUrl = await readAsDataUrl(compressedFile);
  return {
    file: compressedFile,
    dataUrl: compressedUrl,
    sizeKb: Math.max(1, Math.round(compressedFile.size / 1024)),
  };
}

function getSiteIssuesStorageKey(projectId: string): string {
  return `nikkoh_site_issues_${projectId}`;
}

function loadSiteIssues(project: Project): SiteIssueCardShared[] {
  const rawHeader = project.sampleHeader as unknown as Record<string, unknown> | undefined;
  const fromHeader = Array.isArray(rawHeader?._siteIssueCards)
    ? ((rawHeader._siteIssueCards as SiteIssueCardShared[]) ?? [])
    : [];
  try {
    const raw = window.localStorage.getItem(getSiteIssuesStorageKey(project.id));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const merged = new Map<string, SiteIssueCardShared>();
        for (const item of [...fromHeader, ...parsed]) {
          if (item && typeof item === 'object' && typeof item.id === 'string') {
            merged.set(item.id, item as SiteIssueCardShared);
          }
        }
        return Array.from(merged.values()).sort((a, b) =>
          String(b.reportedAt || '').localeCompare(String(a.reportedAt || ''))
        );
      }
    }
  } catch {
    // ignore storage parse error
  }
  return [...fromHeader].sort((a, b) =>
    String(b.reportedAt || '').localeCompare(String(a.reportedAt || ''))
  );
}

async function persistSiteIssues(project: Project, nextList: SiteIssueCardShared[]): Promise<void> {
  try {
    window.localStorage.setItem(getSiteIssuesStorageKey(project.id), JSON.stringify(nextList));
  } catch {
    // ignore quota error
  }
  try {
    window.dispatchEvent(
      new CustomEvent('nikkoh:site-issues-updated', {
        detail: { projectId: project.id, issues: nextList },
      })
    );
  } catch {
    // ignore
  }
  try {
    const nextSampleHeader = {
      ...(project.sampleHeader ?? {}),
      _siteIssueCards: nextList,
    } as unknown as Project['sampleHeader'];
    await updateDuAnDirect({ ...project, sampleHeader: nextSampleHeader });
  } catch {
    // fallback already saved in localStorage
  }
}

function calcDaysSince(dateStr?: string): number {
  if (!dateStr) return 0;
  const iso = dateStr.slice(0, 10);
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 0;
  const today = new Date(`${getLocalDateStr()}T00:00:00`);
  return Math.max(0, Math.floor((today.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)));
}

export interface FieldTeamMobileViewProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  companyLogoUrl?: string;
  acceptanceRecords: AcceptanceRecord[];
  onAddDailyReport: (
    projectId: string,
    report: DailyProgressReport
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onReplaceScheduleTasks: (projectId: string, tasks: ScheduleTask[]) => void;
  onUpdateTaskActualProgress: (projectId: string, taskId: string, actualProgress: number) => void;
  onUpdateTaskDates: (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => void;
  onCreateFieldPoProposal?: (
    projectId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalByPm?: (
    projectId: string,
    proposalId: string,
    decision: PmFieldProposalReviewDecision,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveSingleContractorToPurchasing?: (
    projectId: string,
    contractorId: string,
    patch?: Partial<ProjectContractor>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateSiteAdvance?: (
    projectId: string,
    payload: CreateSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitSiteAdvanceSettlement?: (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAddAcceptanceRecord: (record: AcceptanceRecord) => void;
  onUpdateAcceptanceRecord: (recordId: string, updates: Partial<AcceptanceRecord>) => void;
  onCreateThreeFlowExpense?: (
    projectId: string,
    payload: CreateThreeFlowExpensePayload
  ) =>
    | Promise<{ ok: boolean; error?: string; expense?: ExpenseItem }>
    | { ok: boolean; error?: string; expense?: ExpenseItem };
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const FieldTeamMobileView: React.FC<FieldTeamMobileViewProps> = ({
  project,
  currentUser,
  users,
  companyLogoUrl,
  acceptanceRecords,
  onAddDailyReport,
  onReplaceScheduleTasks,
  onUpdateTaskActualProgress,
  onUpdateTaskDates,
  onCreateFieldPoProposal,
  onReviewFieldPoProposalByPm,
  onApproveSingleContractorToPurchasing,
  onCreateSiteAdvance,
  onSubmitSiteAdvanceSettlement,
  onAddAcceptanceRecord,
  onUpdateAcceptanceRecord,
  onCreateThreeFlowExpense,
  onAddExpense,
}) => {
  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';
  const todayStr = getLocalDateStr();

  // Shared site issues state (live synced with ExecutiveRadarHeader & ProjectScheduleTab)
  const [siteIssues, setSiteIssues] = useState<SiteIssueCardShared[]>(() => loadSiteIssues(project));

  useEffect(() => {
    setSiteIssues(loadSiteIssues(project));
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (!detail || detail.projectId === project.id) {
        setSiteIssues(loadSiteIssues(project));
      }
    };
    window.addEventListener('nikkoh:site-issues-updated', handler);
    return () => window.removeEventListener('nikkoh:site-issues-updated', handler);
  }, [project]);

  // Schedule variance for progress indicator (zero financial info)
  const scheduleSummary = useMemo(() => {
    const variance = evaluateScheduleVariance(project.scheduleTasks ?? [], todayStr);
    const reports = [...(project.dailyReports ?? [])].sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || ''))
    );
    const latestReport = reports[0];
    // Fallback planned % from contract start/end if no schedule tasks yet
    let plannedPct = variance.avgPlannedProgress;
    if ((project.scheduleTasks ?? []).length === 0 && project.startDate && project.endDate) {
      const s = new Date(`${project.startDate.slice(0, 10)}T00:00:00`).getTime();
      const e = new Date(`${project.endDate.slice(0, 10)}T00:00:00`).getTime();
      const n = new Date(`${todayStr}T00:00:00`).getTime();
      if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
        plannedPct = Math.max(0, Math.min(100, Math.round(((n - s) / (e - s)) * 100)));
      }
    }
    const defaultActual =
      variance.avgActualProgress > 0
        ? variance.avgActualProgress
        : Math.max(0, Math.min(100, plannedPct));
    return {
      plannedPct: Math.round(plannedPct),
      actualPct: Math.round(defaultActual),
      latestReport,
      recentReports: reports.slice(0, 4),
    };
  }, [project.scheduleTasks, project.dailyReports, project.startDate, project.endDate, todayStr]);

  // ============================================================================
  // SUPERVISOR STATE (3 VERTICAL TOUCH CARDS — ZERO FINANCIAL FIGURES)
  // ============================================================================
  const [supProgressPct, setSupProgressPct] = useState<number>(scheduleSummary.actualPct);
  const [supTodayWork, setSupTodayWork] = useState<string>(
    () => (scheduleSummary.latestReport?.tomorrowWorkContent ?? []).join('\n').trim()
  );
  const [supTomorrowWork, setSupTomorrowWork] = useState<string>('');
  const [supTomorrowManpower, setSupTomorrowManpower] = useState<string>('6');
  const [supPhotos, setSupPhotos] = useState<Array<{ url: string; name: string; sizeKb: number }>>([]);
  const [supPhotoUploading, setSupPhotoUploading] = useState(false);
  const [supReportBusy, setSupReportBusy] = useState(false);
  const [supReportMsg, setSupReportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const supPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Quick Site Issue Reporter inside Card 1
  const [selectedIssueCat, setSelectedIssueCat] = useState<SiteIssueCategoryKey | null>(null);
  const [issueNote, setIssueNote] = useState('');
  const [issueBusy, setIssueBusy] = useState(false);

  // Card 2: Material / Labor Request Form
  const [reqTargetType, setReqTargetType] = useState<'SUPPLIER' | 'LABOR'>('SUPPLIER');
  const [reqPartnerName, setReqPartnerName] = useState('');
  const [reqWorkScope, setReqWorkScope] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqNote, setReqNote] = useState('');
  const [reqBusy, setReqBusy] = useState(false);
  const [reqMsg, setReqMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Card 3: Site Advance Request & Settlement
  const [advDesc, setAdvDesc] = useState('');
  const [advAmount, setAdvAmount] = useState('');
  const [advDate, setAdvDate] = useState(todayStr);
  const [advNote, setAdvNote] = useState('');
  const [advBusy, setAdvBusy] = useState(false);
  const [advMsg, setAdvMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [settlingAdvanceId, setSettlingAdvanceId] = useState<string | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleNote, setSettleNote] = useState('');
  const [settlePhotos, setSettlePhotos] = useState<SiteAdvanceAttachment[]>([]);
  const [settleUploading, setSettleUploading] = useState(false);
  const [settleBusy, setSettleBusy] = useState(false);

  // Sync default prefill when project switches
  useEffect(() => {
    setSupProgressPct(scheduleSummary.actualPct);
    setSupTodayWork((scheduleSummary.latestReport?.tomorrowWorkContent ?? []).join('\n').trim());
  }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSupervisorUploadSitePhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSupPhotoUploading(true);
    setSupReportMsg(null);
    try {
      const added: Array<{ url: string; name: string; sizeKb: number }> = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const compressed = await compressPhotoUnder500Kb(file);
        const uploaded = await uploadFileToNikkohStorage(compressed.file, 'progress', project.id);
        added.push({
          url: uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : compressed.dataUrl,
          name: compressed.file.name,
          sizeKb: compressed.sizeKb,
        });
      }
      setSupPhotos((prev) => [...prev, ...added]);
    } catch {
      setSupReportMsg({ type: 'err', text: 'Không thể nén hoặc tải ảnh hiện trường. Vui lòng thử lại.' });
    } finally {
      setSupPhotoUploading(false);
      if (supPhotoInputRef.current) supPhotoInputRef.current.value = '';
    }
  };

  const handleSubmitSupervisorReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supTodayWork.trim()) {
      setSupReportMsg({ type: 'err', text: 'Vui lòng nhập nội dung công việc hôm nay đã làm.' });
      return;
    }
    setSupReportBusy(true);
    setSupReportMsg(null);
    try {
      const plannedCount = Math.max(0, Number(supTomorrowManpower) || 0);
      const todayLines = supTodayWork
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const tomorrowLines = supTomorrowWork
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const issueLabel = selectedIssueCat
        ? `[${SITE_ISSUE_CATEGORIES.find((c) => c.key === selectedIssueCat)?.label ?? 'Vướng mắc'}] ${issueNote.trim()}`
        : '';

      const report: DailyProgressReport = {
        id: `dr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: todayStr,
        reporterId: currentUser.id,
        reporterName: currentUser.name,
        reporterRole: currentUser.role,
        actualProgressPercent: supProgressPct,
        summary: `[Tiến độ thực tế: ${supProgressPct}% / Kế hoạch ${scheduleSummary.plannedPct}%] ${todayLines[0] || ''}`,
        manpowerRows: [
          {
            id: `mp-${Date.now()}`,
            role: 'Nhân công công trường',
            todayCount: plannedCount,
            tomorrowCount: plannedCount,
          },
        ],
        todayWorkContent: todayLines,
        tomorrowWorkContent:
          tomorrowLines.length > 0
            ? tomorrowLines
            : ['Tiếp tục triển khai theo tiến độ hiện trường'],
        issues: issueLabel ? [issueLabel] : [],
        photoUrls: supPhotos.map((p) => p.url),
      };

      const res = await onAddDailyReport(project.id, report);
      if (res && !res.ok) {
        setSupReportMsg({ type: 'err', text: res.error || 'Chưa lưu được báo cáo công trường.' });
      } else {
        setSupReportMsg({ type: 'ok', text: 'Đã gửi Báo cáo Công trường hôm nay thành công.' });
        setSupPhotos([]);
        setSupTomorrowWork('');
      }
    } finally {
      setSupReportBusy(false);
    }
  };

  const handleSubmitQuickIssue = async () => {
    if (!selectedIssueCat) return;
    const catObj = SITE_ISSUE_CATEGORIES.find((c) => c.key === selectedIssueCat);
    if (!catObj) return;
    const text = issueNote.trim() || `Cần hỗ trợ xử lý: ${catObj.label}`;
    setIssueBusy(true);
    try {
      const newCard: SiteIssueCardShared = {
        id: `issue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: catObj.key,
        categoryLabel: catObj.label,
        note: text,
        reportedById: currentUser.id,
        reportedByName: currentUser.name,
        reportedAt: new Date().toISOString(),
        status: 'OPEN',
      };
      const nextList = [newCard, ...siteIssues];
      setSiteIssues(nextList);
      await persistSiteIssues(project, nextList);
      setSelectedIssueCat(null);
      setIssueNote('');
      setSupReportMsg({ type: 'ok', text: `Đã báo vướng mắc "${catObj.label}" lên PM và Giám đốc.` });
    } finally {
      setIssueBusy(false);
    }
  };

  const handleSubmitFieldRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqPartnerName.trim() || !reqWorkScope.trim()) {
      setReqMsg({ type: 'err', text: 'Vui lòng nhập Tên vật tư/Tổ thợ và Hạng mục khối lượng.' });
      return;
    }
    if (!onCreateFieldPoProposal) {
      setReqMsg({ type: 'err', text: 'Chức năng gửi yêu cầu vật tư/nhân công chưa được kết nối.' });
      return;
    }
    setReqBusy(true);
    setReqMsg(null);
    try {
      const combinedScope = reqNote.trim()
        ? `${reqWorkScope.trim()} (Ghi chú: ${reqNote.trim()})`
        : reqWorkScope.trim();
      const payload: CreateFieldPoProposalPayload = {
        targetType: reqTargetType,
        partnerName: reqPartnerName.trim(),
        workScope: combinedScope,
        amount: 0,
        phone: reqPhone.trim(),
        idCardNumber: '',
        idCardFrontUrl: '',
        idCardBackUrl: '',
        hasInvoice: false,
        isPaidFromAdvance: false,
      };
      const res = await onCreateFieldPoProposal(project.id, payload);
      if (res && !res.ok) {
        setReqMsg({ type: 'err', text: res.error || 'Không gửi được yêu cầu.' });
      } else {
        setReqMsg({ type: 'ok', text: 'Đã gửi yêu cầu lên PM duyệt. Khi PM duyệt sẽ tự chuyển sang Purchasing.' });
        setReqPartnerName('');
        setReqWorkScope('');
        setReqPhone('');
        setReqNote('');
      }
    } finally {
      setReqBusy(false);
    }
  };

  const handleCreateAdvanceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(advAmount.replace(/[^\d]/g, '')) || 0;
    if (!advDesc.trim() || amountNum <= 0) {
      setAdvMsg({ type: 'err', text: 'Vui lòng nhập nội dung chi và số tiền tạm ứng hợp lệ.' });
      return;
    }
    if (!onCreateSiteAdvance) {
      setAdvMsg({ type: 'err', text: 'Chức năng đề nghị tạm ứng chưa được kết nối.' });
      return;
    }
    setAdvBusy(true);
    setAdvMsg(null);
    try {
      const res = await onCreateSiteAdvance(project.id, {
        description: advDesc.trim(),
        requestedAmount: amountNum,
        neededDate: advDate || todayStr,
        note: advNote.trim() || undefined,
      });
      if (res && !res.ok) {
        setAdvMsg({ type: 'err', text: res.error || 'Không gửi được đề nghị tạm ứng.' });
      } else {
        setAdvMsg({ type: 'ok', text: 'Đã gửi đề nghị tạm ứng công trường.' });
        setAdvDesc('');
        setAdvAmount('');
        setAdvNote('');
      }
    } finally {
      setAdvBusy(false);
    }
  };

  const handleUploadAdvanceReceipt = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSettleUploading(true);
    try {
      const next: SiteAdvanceAttachment[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const compressed = await compressPhotoUnder500Kb(file);
        const uploaded = await uploadFileToNikkohStorage(compressed.file, 'site-advances', project.id);
        next.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: compressed.file.name,
          url: uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : compressed.dataUrl,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
        });
      }
      setSettlePhotos((prev) => [...prev, ...next]);
    } finally {
      setSettleUploading(false);
    }
  };

  const handleSubmitAdvanceSettlement = async (advanceId: string) => {
    const spentNum = Number(settleAmount.replace(/[^\d]/g, '')) || 0;
    if (spentNum <= 0) {
      setAdvMsg({ type: 'err', text: 'Vui lòng nhập tổng số tiền đã chi thực tế.' });
      return;
    }
    if (settlePhotos.length === 0) {
      setAdvMsg({ type: 'err', text: 'Vui lòng chụp tối thiểu 1 ảnh hóa đơn / chứng từ hoàn ứng.' });
      return;
    }
    if (!onSubmitSiteAdvanceSettlement) {
      setAdvMsg({ type: 'err', text: 'Chức năng gửi hoàn ứng chưa được kết nối.' });
      return;
    }
    setSettleBusy(true);
    setAdvMsg(null);
    try {
      const res = await onSubmitSiteAdvanceSettlement(project.id, advanceId, {
        manualSpentAmount: spentNum,
        attachments: settlePhotos,
        note: settleNote.trim() || undefined,
      });
      if (res && !res.ok) {
        setAdvMsg({ type: 'err', text: res.error || 'Chưa gửi được chứng từ hoàn ứng.' });
      } else {
        setAdvMsg({ type: 'ok', text: 'Đã gửi hóa đơn hoàn ứng sang Kế toán đối chiếu.' });
        setSettlingAdvanceId(null);
        setSettleAmount('');
        setSettleNote('');
        setSettlePhotos([]);
      }
    } finally {
      setSettleBusy(false);
    }
  };

  // ============================================================================
  // PM STATE (3 CLEAN OPERATIONAL AREAS — STRICTLY NO PROFIT / BONUS / CASHFLOW)
  // ============================================================================
  const [pmArea, setPmArea] = useState<'actions' | 'schedule' | 'outsideExpenses'>('actions');
  const [pmBusyKey, setPmBusyKey] = useState<string | null>(null);
  const [pmFeedback, setPmFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pmRevisingProposalId, setPmRevisingProposalId] = useState<string | null>(null);
  const [pmRevisionNote, setPmRevisionNote] = useState('');

  // PM Outside Expense Form State
  const [pmExpCat, setPmExpCat] = useState<ExpenseCategory>('Chi phí ngoại giao');
  const [pmExpDesc, setPmExpDesc] = useState('');
  const [pmExpAmount, setPmExpAmount] = useState('');
  const [pmExpDate, setPmExpDate] = useState(todayStr);
  const [pmExpFlow, setPmExpFlow] = useState<OtherExpenseFlowType>('PERSONAL_REIMBURSEMENT');
  const [pmExpRecipient, setPmExpRecipient] = useState(currentUser.name);
  const [pmExpNote, setPmExpNote] = useState('');
  const [pmExpAttachments, setPmExpAttachments] = useState<OtherExpenseAttachment[]>([]);
  const [pmExpUploading, setPmExpUploading] = useState(false);
  const [pmExpBusy, setPmExpBusy] = useState(false);

  const openSiteIssues = useMemo(
    () => siteIssues.filter((i) => i.status === 'OPEN'),
    [siteIssues]
  );

  const pmPendingFieldProposals = useMemo(
    () =>
      (project.fieldPoProposals ?? []).filter(
        (p) => p.status === 'PENDING_PM_APPROVAL'
      ),
    [project.fieldPoProposals]
  );

  const pmPendingDraftContractors = useMemo(
    () =>
      (project.contractors ?? []).filter(
        (c) => c.status === 'Dự kiến'
      ),
    [project.contractors]
  );

  const pmPendingAcceptanceItems = useMemo(() => {
    const pendingRecords = acceptanceRecords.filter(
      (r) => r.projectId === project.id && r.status !== 'Đạt'
    );
    const passedTitles = new Set(
      acceptanceRecords
        .filter((r) => r.projectId === project.id && r.status === 'Đạt')
        .map((r) => r.title.toLowerCase())
    );
    const activePosNeedingAcceptance = (project.purchaseOrders ?? []).filter((po) => {
      if (po.status === 'CANCELLED' || po.status === 'DRAFT' || po.poStage === 'PR') {
        return false;
      }
      const keyTitle = `nghiệm thu khối lượng ${po.poNumber}`.toLowerCase();
      return !passedTitles.has(keyTitle);
    });
    return { pendingRecords, activePosNeedingAcceptance };
  }, [acceptanceRecords, project.id, project.purchaseOrders]);

  const pmTotalActionCount =
    pmPendingFieldProposals.length +
    pmPendingDraftContractors.length +
    openSiteIssues.length +
    pmPendingAcceptanceItems.pendingRecords.length +
    pmPendingAcceptanceItems.activePosNeedingAcceptance.length;

  const pmSubmittedOutsideExpenses = useMemo(
    () =>
      (project.expenses ?? [])
        .filter(
          (e) =>
            isExpenseActiveRecord(e) &&
            (e.enteredById === currentUser.id || e.enteredByRole === 'PM')
        )
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    [project.expenses, currentUser.id]
  );

  const handlePmApproveFieldProposal = async (proposalId: string) => {
    if (!onReviewFieldPoProposalByPm) return;
    setPmBusyKey(`prop-${proposalId}`);
    setPmFeedback(null);
    try {
      const res = await onReviewFieldPoProposalByPm(project.id, proposalId, 'APPROVE');
      if (res && !res.ok) {
        setPmFeedback({ type: 'err', text: res.error || 'Chưa duyệt được yêu cầu.' });
      } else {
        setPmFeedback({ type: 'ok', text: 'Đã duyệt và chuyển thẳng yêu cầu sang Purchasing.' });
      }
    } finally {
      setPmBusyKey(null);
    }
  };

  const handlePmRequestRevisionProposal = async (proposalId: string) => {
    if (!onReviewFieldPoProposalByPm) return;
    if (!pmRevisionNote.trim()) {
      setPmFeedback({ type: 'err', text: 'Vui lòng nhập nội dung cần Giám sát bổ sung.' });
      return;
    }
    setPmBusyKey(`prop-rev-${proposalId}`);
    setPmFeedback(null);
    try {
      const res = await onReviewFieldPoProposalByPm(
        project.id,
        proposalId,
        'REQUEST_REVISION',
        pmRevisionNote.trim()
      );
      if (res && !res.ok) {
        setPmFeedback({ type: 'err', text: res.error || 'Không gửi được yêu cầu bổ sung.' });
      } else {
        setPmFeedback({ type: 'ok', text: 'Đã gửi yêu cầu bổ sung lại cho Giám sát.' });
        setPmRevisingProposalId(null);
        setPmRevisionNote('');
      }
    } finally {
      setPmBusyKey(null);
    }
  };

  const handlePmApproveDraftContractor = async (contractorId: string) => {
    if (!onApproveSingleContractorToPurchasing) return;
    setPmBusyKey(`ctr-${contractorId}`);
    setPmFeedback(null);
    try {
      const res = await onApproveSingleContractorToPurchasing(project.id, contractorId);
      if (res && !res.ok) {
        setPmFeedback({ type: 'err', text: res.error || 'Không duyệt được nhà thầu.' });
      } else {
        setPmFeedback({ type: 'ok', text: 'Đã chuyển nhà thầu sang bộ phận Purchasing lập PO.' });
      }
    } finally {
      setPmBusyKey(null);
    }
  };

  const handlePmResolveSiteIssue = async (issueId: string) => {
    setPmBusyKey(`issue-${issueId}`);
    setPmFeedback(null);
    try {
      const nextList = siteIssues.map((item) =>
        item.id === issueId
          ? {
              ...item,
              status: 'RESOLVED' as const,
              resolvedByName: currentUser.name,
              resolvedAt: new Date().toISOString(),
            }
          : item
      );
      setSiteIssues(nextList);
      await persistSiteIssues(project, nextList);
      setPmFeedback({ type: 'ok', text: 'Đã đánh dấu xử lý xong vướng mắc hiện trường.' });
    } finally {
      setPmBusyKey(null);
    }
  };

  const handlePmConfirmPoAcceptance = (poNumber: string, partnerName: string, scope: string) => {
    const newRec: AcceptanceRecord = {
      id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: project.id,
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Lắp đặt Đồ gỗ Nội thất & Phụ kiện',
      title: `Nghiệm thu khối lượng ${poNumber}`,
      status: 'Đạt',
      checklist: [
        {
          id: `chk-${Date.now()}-1`,
          label: `Đúng chủng loại & khối lượng theo ${poNumber} (${partnerName})`,
          passed: true,
        },
        {
          id: `chk-${Date.now()}-2`,
          label: 'Chất lượng lắp đặt & hoàn thiện đạt yêu cầu bản vẽ',
          passed: true,
        },
      ],
      photoUrls: [],
      createdById: currentUser.id,
      createdByName: currentUser.name,
      approvedByName: currentUser.name,
      date: todayStr,
      note: `PM xác nhận nghiệm thu khối lượng hạng mục: ${scope || partnerName}`,
    };
    onAddAcceptanceRecord(newRec);
    setPmFeedback({
      type: 'ok',
      text: `Đã xác nhận nghiệm thu khối lượng cho ${poNumber} (${partnerName}).`,
    });
  };

  const handlePmUploadExpenseReceipt = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPmExpUploading(true);
    try {
      const uploadedList: OtherExpenseAttachment[] = [];
      for (const file of Array.from(files).slice(0, 4)) {
        const compressed = await compressPhotoUnder500Kb(file);
        const res = await uploadFileToNikkohStorage(compressed.file, 'expenses', project.id);
        uploadedList.push({
          id: `exp-att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: compressed.file.name,
          url: res.ok && res.publicUrl ? res.publicUrl : compressed.dataUrl,
          fileType: compressed.file.type,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
          kind: 'RECEIPT',
        });
      }
      setPmExpAttachments((prev) => [...prev, ...uploadedList]);
    } finally {
      setPmExpUploading(false);
    }
  };

  const handlePmSubmitOutsideExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(pmExpAmount.replace(/[^\d]/g, '')) || 0;
    if (!pmExpDesc.trim() || amountNum <= 0) {
      setPmFeedback({ type: 'err', text: 'Vui lòng nhập nội dung và số tiền khoản chi ngoài.' });
      return;
    }
    setPmExpBusy(true);
    setPmFeedback(null);
    try {
      let res: { ok: boolean; error?: string } | void;
      if (onCreateThreeFlowExpense) {
        res = await onCreateThreeFlowExpense(project.id, {
          category: pmExpCat,
          description: pmExpDesc.trim(),
          date: pmExpDate || todayStr,
          preTaxAmount: amountNum,
          vatPercent: 0,
          tncnPercent: 0,
          flowType: pmExpFlow,
          recipientName: pmExpRecipient.trim() || currentUser.name,
          note: pmExpNote.trim() || undefined,
          receiptAttachments: pmExpAttachments,
        });
      } else {
        const fallbackItem: ExpenseItem = {
          id: `exp-${Date.now()}`,
          category: pmExpCat,
          description: pmExpDesc.trim(),
          preTaxAmount: amountNum,
          vatPercent: 0,
          tncnPercent: 0,
          approvalStatus: 'Chờ duyệt',
          enteredBy: currentUser.name,
          enteredById: currentUser.id,
          enteredByRole: currentUser.role,
          attachmentName: pmExpAttachments[0]?.name || '',
          attachmentUrl: pmExpAttachments[0]?.url,
          date: pmExpDate || todayStr,
          note: pmExpNote.trim() || undefined,
          flowType: pmExpFlow,
          workflowStatus: 'PENDING_LEADER_APPROVAL',
          recipientName: pmExpRecipient.trim() || currentUser.name,
        };
        res = await onAddExpense(project.id, fallbackItem);
      }

      if (res && !res.ok) {
        setPmFeedback({ type: 'err', text: res.error || 'Chưa gửi được đề xuất chi ngoài.' });
      } else {
        setPmFeedback({
          type: 'ok',
          text: 'Đã gửi Đề xuất Khoản chi ngoài dự án lên Giám đốc / GĐDA duyệt.',
        });
        setPmExpDesc('');
        setPmExpAmount('');
        setPmExpNote('');
        setPmExpAttachments([]);
      }
    } finally {
      setPmExpBusy(false);
    }
  };

  // ============================================================================
  // RENDER 1: SITE_SUPERVISOR — MOBILE-FIRST 3 LARGE VERTICAL TOUCH CARDS
  // (ZERO PROJECT MONEY / PO / CONTRACT / PROFIT / BONUS)
  // ============================================================================
  if (isSupervisor) {
    const progressLag = Math.max(0, scheduleSummary.plannedPct - supProgressPct);
    const isBehindSchedule = progressLag > 10;

    const myFieldRequests = (project.fieldPoProposals ?? []).filter(
      (p) => p.createdById === currentUser.id || !p.createdById
    );
    const mySiteAdvances = (project.siteAdvances ?? []).filter(
      (a) => a.createdById === currentUser.id
    );

    return (
      <div
        data-testid="clean-supervisor-mobile-view"
        className="max-w-2xl mx-auto space-y-4 pb-8"
      >
        {/* KHỐI 1: BÁO CÁO CÔNG TRƯỜNG CUỐI NGÀY (30 GIÂY) */}
        <section
          data-testid="supervisor-card-daily-report"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="w-5 h-5 text-blue-700 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900">
                  1. Báo cáo Công trường Cuối ngày (30 giây)
                </h2>
                <p className="text-xs text-slate-500">
                  Hôm nay {formatDateVN(todayStr)} · Kế hoạch {scheduleSummary.plannedPct}%
                </p>
              </div>
            </div>
            <span
              className={`text-sm font-extrabold tabular-nums shrink-0 ${
                isBehindSchedule ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {supProgressPct}%
            </span>
          </div>

          <form onSubmit={handleSubmitSupervisorReport} className="p-4 space-y-4">
            {/* Thanh kéo % tiến độ thực tế */}
            <div
              className={`rounded-lg border p-3.5 space-y-2 ${
                isBehindSchedule
                  ? 'border-rose-300 bg-rose-50/70'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                <span className="text-slate-800">Tiến độ thực tế hiện trường</span>
                <span
                  className={`tabular-nums ${
                    isBehindSchedule ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  Thực tế {supProgressPct}% · Kế hoạch {scheduleSummary.plannedPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={supProgressPct}
                onChange={(e) => setSupProgressPct(Number(e.target.value))}
                aria-label="Kéo phần trăm tiến độ thực tế"
                className="w-full h-3 accent-blue-700 cursor-pointer"
              />
              {isBehindSchedule && (
                <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Cảnh báo đỏ: Đang chậm {progressLag}% so với kế hoạch ({scheduleSummary.plannedPct}%).
                    Hãy bấm &ldquo;Báo vướng mắc&rdquo; bên dưới để PM xử lý ngay.
                  </span>
                </div>
              )}
            </div>

            {/* Hôm nay đã làm gì */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Hôm nay đã làm được gì?
              </label>
              <textarea
                rows={3}
                value={supTodayWork}
                onChange={(e) => setSupTodayWork(e.target.value)}
                placeholder="Ghi ngắn gọn hạng mục đã thi công xong hôm nay..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Dự kiến ngày mai + số quân */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Dự kiến ngày mai làm gì?
                </label>
                <input
                  type="text"
                  value={supTomorrowWork}
                  onChange={(e) => setSupTomorrowWork(e.target.value)}
                  placeholder="VD: Lắp tủ bếp tầng 2, sơn lót phòng khách..."
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Số quân ngày mai
                </label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={supTomorrowManpower}
                  onChange={(e) => setSupTomorrowManpower(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Chụp ảnh hiện trường (tự nén < 500KB) */}
            <div className="space-y-2">
              <input
                ref={supPhotoInputRef}
                type="file"
                accept="image/*"
                multiple
                capture="environment"
                className="hidden"
                onChange={(e) => void handleSupervisorUploadSitePhotos(e.target.files)}
              />
              <button
                type="button"
                disabled={supPhotoUploading}
                onClick={() => supPhotoInputRef.current?.click()}
                className="w-full min-h-[48px] rounded-lg border border-dashed border-blue-400 bg-blue-50/60 hover:bg-blue-50 px-4 py-2.5 flex items-center justify-center gap-2 text-sm font-bold text-blue-800 cursor-pointer transition-colors disabled:opacity-60"
              >
                {supPhotoUploading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Camera className="w-5 h-5" />
                )}
                <span>
                  {supPhotoUploading
                    ? 'Đang nén ảnh < 500 KB & tải lên...'
                    : `Chụp ảnh hiện trường (Tự nén < 500 KB)${supPhotos.length > 0 ? ` · ${supPhotos.length} ảnh` : ''}`}
                </span>
              </button>

              {supPhotos.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {supPhotos.map((ph, idx) => (
                    <div
                      key={`${ph.name}-${idx}`}
                      className="relative rounded-lg border border-slate-200 overflow-hidden bg-slate-100 aspect-square"
                    >
                      <img
                        src={ph.url}
                        alt={ph.name}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-1 left-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {ph.sizeKb} KB
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSupPhotos((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Xóa ảnh"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Báo vướng mắc nhanh (4 nút chạm) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Báo vướng mắc ngay lên PM & Giám đốc (chạm 1 nút):</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {SITE_ISSUE_CATEGORIES.map((cat) => {
                  const active = selectedIssueCat === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() =>
                        setSelectedIssueCat(active ? null : cat.key)
                      }
                      className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-bold text-center cursor-pointer transition-colors ${
                        active
                          ? 'border-rose-600 bg-rose-600 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-rose-50 hover:border-rose-300'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
              {selectedIssueCat && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={issueNote}
                    onChange={(e) => setIssueNote(e.target.value)}
                    placeholder="Ghi ngắn gọn vị trí / nguyên nhân vướng mắc..."
                    className="w-full min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                  />
                  <button
                    type="button"
                    disabled={issueBusy}
                    onClick={() => void handleSubmitQuickIssue()}
                    className="w-full min-h-[44px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {issueBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <AlertTriangle className="w-4 h-4" />}
                    <span>Gửi cảnh báo vướng mắc ngay</span>
                  </button>
                </div>
              )}
            </div>

            {supReportMsg && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                  supReportMsg.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {supReportMsg.text}
              </div>
            )}

            <button
              type="submit"
              disabled={supReportBusy}
              className="w-full min-h-[48px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {supReportBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>Gửi Báo cáo Công trường</span>
            </button>
          </form>

          {openSiteIssues.length > 0 && (
            <div className="px-4 py-3 border-t border-slate-200 bg-rose-50/40 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                Vướng mắc đang chờ PM xử lý ({openSiteIssues.length})
              </p>
              {openSiteIssues.slice(0, 3).map((iss) => (
                <div
                  key={iss.id}
                  className="text-xs text-slate-800 flex items-center justify-between gap-2 bg-white border border-rose-200 rounded-lg px-2.5 py-2"
                >
                  <span className="truncate">
                    <strong className="text-rose-700">{iss.categoryLabel}:</strong> {iss.note}
                  </span>
                  <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                    {calcDaysSince(iss.reportedAt)} ngày
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* KHỐI 2: YÊU CẦU VẬT TƯ / NHÂN CÔNG (KHÔNG HIỂN THỊ TIỀN) */}
        <section
          data-testid="supervisor-card-field-request"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
            <Hammer className="w-5 h-5 text-slate-800 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                2. Yêu cầu Vật tư / Nhân công
              </h2>
              <p className="text-xs text-slate-500">
                Gửi thẳng vào hàng chờ duyệt của PM (PM duyệt sẽ tự chuyển Purchasing đặt hàng)
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitFieldRequest} className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setReqTargetType('SUPPLIER')}
                className={`min-h-[44px] rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                  reqTargetType === 'SUPPLIER'
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                Đề xuất Vật tư
              </button>
              <button
                type="button"
                onClick={() => setReqTargetType('LABOR')}
                className={`min-h-[44px] rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                  reqTargetType === 'LABOR'
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                Đề xuất Tổ thợ / Nhân công
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                {reqTargetType === 'SUPPLIER' ? 'Tên vật tư / Nhà cung cấp đề xuất' : 'Tên tổ thợ / Đội thi công'}
              </label>
              <input
                type="text"
                value={reqPartnerName}
                onChange={(e) => setReqPartnerName(e.target.value)}
                placeholder={
                  reqTargetType === 'SUPPLIER'
                    ? 'VD: Gạch ốp lát 60x60 / Keo dán gạch Weber'
                    : 'VD: Tổ thợ điện nước anh Hùng'
                }
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Hạng mục & Khối lượng cần đặt
              </label>
              <textarea
                rows={2}
                value={reqWorkScope}
                onChange={(e) => setReqWorkScope(e.target.value)}
                placeholder="VD: 45 m2 gạch + 15 bao keo dán, cần giao trước thứ 5..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="tel"
                value={reqPhone}
                onChange={(e) => setReqPhone(e.target.value)}
                placeholder="SĐT liên hệ (nếu có)"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                placeholder="Ghi chú ngày cần tại công trường"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            {reqMsg && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                  reqMsg.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {reqMsg.text}
              </div>
            )}

            <button
              type="submit"
              disabled={reqBusy}
              className="w-full min-h-[48px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {reqBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>Gửi yêu cầu lên PM duyệt</span>
            </button>
          </form>

          {myFieldRequests.length > 0 && (
            <div className="border-t border-slate-200 divide-y divide-slate-200">
              {myFieldRequests.slice(0, 5).map((req) => (
                <div key={req.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">{req.partnerName}</p>
                    <p className="text-slate-600 truncate">{req.workScope}</p>
                  </div>
                  <span
                    className={`shrink-0 font-bold ${
                      req.status === 'PENDING_PM_APPROVAL'
                        ? 'text-amber-700'
                        : req.status === 'PENDING_PURCHASING' || req.status === 'PO_CREATED'
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {req.status === 'PENDING_PM_APPROVAL'
                      ? 'Chờ PM duyệt'
                      : req.status === 'PENDING_PURCHASING'
                      ? 'Đã chuyển Purchasing'
                      : req.status === 'PO_CREATED'
                      ? 'Đã lập PO'
                      : req.status === 'NEEDS_SUPPLEMENT'
                      ? 'PM yêu cầu bổ sung'
                      : 'Đã xử lý'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* KHỐI 3: TẠM ỨNG & HOÀN ỨNG CÔNG TRƯỜNG */}
        <section
          data-testid="supervisor-card-site-advance"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                3. Tạm ứng & Hoàn ứng Công trường
              </h2>
              <p className="text-xs text-slate-500">
                Xin tạm ứng chi phí nhỏ công trường và chụp ảnh hóa đơn hoàn ứng gửi Kế toán
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateAdvanceRequest} className="p-4 space-y-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Nội dung cần tạm ứng công trường
              </label>
              <input
                type="text"
                value={advDesc}
                onChange={(e) => setAdvDesc(e.target.value)}
                placeholder="VD: Mua vật tư phụ, vận chuyển xà bần, nước uống tổ thợ..."
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Số tiền đề nghị (VNĐ)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={advAmount}
                  onChange={(e) => setAdvAmount(e.target.value)}
                  placeholder="VD: 2000000"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 tabular-nums focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Ngày cần chi
                </label>
                <input
                  type="date"
                  value={advDate}
                  onChange={(e) => setAdvDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            {advMsg && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                  advMsg.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {advMsg.text}
              </div>
            )}

            <button
              type="submit"
              disabled={advBusy}
              className="w-full min-h-[48px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {advBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
              <span>Gửi đề nghị tạm ứng</span>
            </button>
          </form>

          {/* Danh sách tạm ứng của Giám sát + nút chụp ảnh hóa đơn hoàn ứng */}
          {mySiteAdvances.length > 0 && (
            <div className="border-t border-slate-200 divide-y divide-slate-200">
              {mySiteAdvances.map((adv) => {
                const canSettle = adv.status === 'DISBURSED_OPEN';
                const isOpenSettle = settlingAdvanceId === adv.id;
                return (
                  <div key={adv.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">{adv.description}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          Đề nghị: <strong className="text-slate-800">{formatVND(adv.requestedAmount)}</strong> · Ngày cần {formatDateVN(adv.neededDate)}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-bold shrink-0 ${
                          adv.status === 'SETTLED'
                            ? 'text-emerald-700'
                            : canSettle
                            ? 'text-blue-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {adv.status === 'PENDING_PM_APPROVAL'
                          ? 'Chờ duyệt'
                          : adv.status === 'APPROVED_WAITING_ACCOUNTANT'
                          ? 'Chờ Kế toán chi'
                          : adv.status === 'DISBURSED_OPEN'
                          ? 'Đã nhận tiền · Chờ hoàn ứng'
                          : adv.status === 'SETTLEMENT_SUBMITTED'
                          ? 'Đã gửi hóa đơn hoàn ứng'
                          : adv.status === 'SETTLED'
                          ? 'Đã quyết toán xong'
                          : 'Đã từ chối'}
                      </span>
                    </div>

                    {canSettle && !isOpenSettle && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettlingAdvanceId(adv.id);
                          setSettleAmount(String(adv.disbursedAmount || adv.requestedAmount));
                          setSettlePhotos([]);
                          setSettleNote('');
                        }}
                        className="w-full min-h-[44px] rounded-lg border border-blue-600 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Chụp ảnh hóa đơn hoàn ứng gửi Kế toán</span>
                      </button>
                    )}

                    {canSettle && isOpenSettle && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2.5">
                        <div className="space-y-1">
                          <label className="block text-xs font-bold text-slate-800">
                            Tổng tiền đã chi theo hóa đơn (VNĐ)
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={settleAmount}
                            onChange={(e) => setSettleAmount(e.target.value)}
                            className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 tabular-nums"
                          />
                        </div>

                        <label className="w-full min-h-[44px] rounded-lg border border-dashed border-blue-400 bg-white hover:bg-blue-50 px-3 py-2 flex items-center justify-center gap-2 text-xs font-bold text-blue-800 cursor-pointer">
                          {settleUploading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Upload className="w-4 h-4" />
                          )}
                          <span>
                            {settleUploading
                              ? 'Đang nén & tải hóa đơn...'
                              : `Chụp / chọn ảnh hóa đơn (${settlePhotos.length} ảnh)`}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            capture="environment"
                            className="hidden"
                            onChange={(e) => void handleUploadAdvanceReceipt(e.target.files)}
                          />
                        </label>

                        <input
                          type="text"
                          value={settleNote}
                          onChange={(e) => setSettleNote(e.target.value)}
                          placeholder="Ghi chú hoàn ứng (nếu có)"
                          className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setSettlingAdvanceId(null)}
                            className="min-h-[44px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
                          >
                            Đóng
                          </button>
                          <button
                            type="button"
                            disabled={settleBusy}
                            onClick={() => void handleSubmitAdvanceSettlement(adv.id)}
                            className="min-h-[44px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                          >
                            {settleBusy ? 'Đang gửi...' : 'Gửi Kế toán'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ============================================================================
  // RENDER 2: PM — 3 CLEAN OPERATIONAL AREAS
  // (STRICTLY HIDES PROFIT, BONUS, CLIENT CASHFLOW, ACCOUNTING LEDGER, PURCHASING DOC ALERTS)
  // ============================================================================
  return (
    <div data-testid="clean-pm-workspace" className="space-y-4">
      {/* 3-Area Flat Navigation Bar */}
      <div className="bg-white rounded-xl border border-slate-200 px-3 py-2 flex items-center gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => setPmArea('actions')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
            pmArea === 'actions'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          1. Việc cần PM xử lý ngay ({pmTotalActionCount})
        </button>
        <button
          type="button"
          onClick={() => setPmArea('schedule')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
            pmArea === 'schedule'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          2. Tiến độ & Nhật ký công trường
        </button>
        <button
          type="button"
          onClick={() => setPmArea('outsideExpenses')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
            pmArea === 'outsideExpenses'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          3. Đề xuất Khoản chi ngoài dự án ({pmSubmittedOutsideExpenses.length})
        </button>
      </div>

      {pmFeedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            pmFeedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{pmFeedback.text}</span>
          <button
            type="button"
            onClick={() => setPmFeedback(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KHU VỰC 1: VIỆC CẦN PM XỬ LÝ NGAY */}
      {pmArea === 'actions' && (
        <div className="space-y-4">
          {/* 1A. Yêu cầu Vật tư / Nhân công từ Giám sát & Thầu phụ dự kiến */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Yêu cầu Vật tư / Nhân công chờ PM duyệt ({pmPendingFieldProposals.length + pmPendingDraftContractors.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Duyệt 1 chạm → chuyển thẳng Purchasing lập PO
              </span>
            </div>

            {pmPendingFieldProposals.length === 0 && pmPendingDraftContractors.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Không có yêu cầu vật tư / nhân công nào đang chờ PM duyệt.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {pmPendingFieldProposals.map((prop) => {
                  const isBusy = pmBusyKey === `prop-${prop.id}` || pmBusyKey === `prop-rev-${prop.id}`;
                  const isRevising = pmRevisingProposalId === prop.id;
                  return (
                    <div key={prop.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-bold text-blue-700">
                              {prop.targetType === 'LABOR' ? 'Tổ thợ / Nhân công' : 'Vật tư'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              Giám sát {prop.createdByName || 'hiện trường'} gửi{' '}
                              {prop.createdAt ? formatDateVN(prop.createdAt.slice(0, 10)) : ''}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-slate-900 mt-0.5">{prop.partnerName}</p>
                          <p className="text-xs text-slate-600 mt-0.5">{prop.workScope}</p>
                          {prop.pmReviewNote && (
                            <p className="text-xs text-slate-500 mt-0.5">Ghi chú: {prop.pmReviewNote}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePmApproveFieldProposal(prop.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                          >
                            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            <span>Duyệt chuyển Purchasing</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setPmRevisingProposalId(isRevising ? null : prop.id);
                              setPmRevisionNote('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Bổ sung</span>
                          </button>
                        </div>
                      </div>

                      {isRevising && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={pmRevisionNote}
                            onChange={(e) => setPmRevisionNote(e.target.value)}
                            placeholder="Nhập yêu cầu cần Giám sát bổ sung khối lượng / thông tin..."
                            className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePmRequestRevisionProposal(prop.id)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                          >
                            Gửi trả lại
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {pmPendingDraftContractors.map((ctr) => (
                  <div key={ctr.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-500">Thầu phụ / NCC dự kiến</p>
                      <p className="text-sm font-bold text-slate-900">{ctr.name}</p>
                      <p className="text-xs text-slate-600">{ctr.trade || ctr.note || 'Chưa ghi phạm vi'}</p>
                    </div>
                    <button
                      type="button"
                      disabled={pmBusyKey === `ctr-${ctr.id}`}
                      onClick={() => void handlePmApproveDraftContractor(ctr.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Duyệt chuyển Purchasing</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 1B. Vướng mắc hiện trường đang treo */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Vướng mắc hiện trường đang mở ({openSiteIssues.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Xử lý xong sẽ tự xóa cảnh báo trên Ra-đa Giám đốc
              </span>
            </div>

            {openSiteIssues.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Hiện trường không có vướng mắc nào đang treo.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {openSiteIssues.map((iss) => (
                  <div key={iss.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-rose-700">{iss.categoryLabel}</span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500">
                          {iss.reportedByName} báo · mở {calcDaysSince(iss.reportedAt)} ngày
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 mt-0.5">{iss.note}</p>
                    </div>
                    <button
                      type="button"
                      disabled={pmBusyKey === `issue-${iss.id}`}
                      onClick={() => void handlePmResolveSiteIssue(iss.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Đánh dấu đã xử lý xong</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 1C. Xác nhận Nghiệm thu Khối lượng */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-emerald-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Xác nhận Nghiệm thu Khối lượng (
                  {pmPendingAcceptanceItems.pendingRecords.length +
                    pmPendingAcceptanceItems.activePosNeedingAcceptance.length}
                  )
                </h3>
              </div>
            </div>

            {pmPendingAcceptanceItems.pendingRecords.length === 0 &&
            pmPendingAcceptanceItems.activePosNeedingAcceptance.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Tất cả các hạng mục & đơn hàng đang thi công đã được xác nhận nghiệm thu.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {pmPendingAcceptanceItems.pendingRecords.map((rec) => (
                  <div key={rec.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-slate-500">{rec.category}</p>
                      <p className="text-sm font-bold text-slate-900">{rec.title}</p>
                      <p className="text-xs text-slate-600">{rec.note || 'Đang chờ PM xác nhận Đạt'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateAcceptanceRecord(rec.id, {
                          status: 'Đạt',
                          approvedByName: currentUser.name,
                        });
                        setPmFeedback({ type: 'ok', text: `Đã xác nhận Đạt nghiệm thu: ${rec.title}` });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Xác nhận Đạt</span>
                    </button>
                  </div>
                ))}

                {pmPendingAcceptanceItems.activePosNeedingAcceptance.map((po) => (
                  <div key={po.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-500">{po.poNumber}</p>
                      <p className="text-sm font-bold text-slate-900">{po.partnerName}</p>
                      <p className="text-xs text-slate-600 truncate">
                        {po.workScope || 'Hạng mục thi công / vật tư theo đơn đặt hàng'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handlePmConfirmPoAcceptance(po.poNumber, po.partnerName, po.workScope || '')
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold whitespace-nowrap cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>Xác nhận nghiệm thu khối lượng</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* KHU VỰC 2: TIẾN ĐỘ & BIỂU ĐỒ GANTT / NHẬT KÝ GIÁM SÁT */}
      {pmArea === 'schedule' && (
        <ProjectScheduleTab
          project={project}
          currentUser={currentUser}
          users={users}
          companyLogoUrl={companyLogoUrl}
          onReplaceScheduleTasks={onReplaceScheduleTasks}
          onUpdateTaskActualProgress={onUpdateTaskActualProgress}
          onUpdateTaskDates={onUpdateTaskDates}
          onAddDailyReport={onAddDailyReport}
        />
      )}

      {/* KHU VỰC 3: ĐỀ XUẤT KHOẢN CHI NGOÀI DỰ ÁN */}
      {pmArea === 'outsideExpenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Form đề xuất mới */}
          <form
            onSubmit={handlePmSubmitOutsideExpense}
            className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Lập Đề xuất Khoản chi ngoài dự án
              </h3>
            </div>
            <div className="p-4 space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800">Nhóm chi phí</label>
                <select
                  value={pmExpCat}
                  onChange={(e) => setPmExpCat(e.target.value as ExpenseCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  {PM_EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800">Nội dung khoản chi</label>
                <textarea
                  rows={2}
                  value={pmExpDesc}
                  onChange={(e) => setPmExpDesc(e.target.value)}
                  placeholder="VD: Phí gửi xe / thang hàng BQL tòa nhà, tiếp khách BQL..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Số tiền (VNĐ)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={pmExpAmount}
                    onChange={(e) => setPmExpAmount(e.target.value)}
                    placeholder="VD: 1500000"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Ngày chi / Đề xuất</label>
                  <input
                    type="date"
                    value={pmExpDate}
                    onChange={(e) => setPmExpDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Hình thức</label>
                  <select
                    value={pmExpFlow}
                    onChange={(e) => setPmExpFlow(e.target.value as OtherExpenseFlowType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                  >
                    <option value="PERSONAL_REIMBURSEMENT">Cá nhân đã ứng · Hoàn lại</option>
                    <option value="NEW_ADVANCE">Xin tạm ứng mới</option>
                    <option value="COMPANY_PREPAID">Công ty đã thanh toán</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Người thụ hưởng</label>
                  <input
                    type="text"
                    value={pmExpRecipient}
                    onChange={(e) => setPmExpRecipient(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800">
                  Ảnh hóa đơn / Chứng từ đính kèm ({pmExpAttachments.length})
                </label>
                <label className="w-full rounded-lg border border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 px-3 py-2.5 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  {pmExpUploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>{pmExpUploading ? 'Đang tải chứng từ...' : 'Tải ảnh hóa đơn / biên lai'}</span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => void handlePmUploadExpenseReceipt(e.target.files)}
                  />
                </label>
              </div>

              <input
                type="text"
                value={pmExpNote}
                onChange={(e) => setPmExpNote(e.target.value)}
                placeholder="Ghi chú gửi Giám đốc / GĐDA..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />

              <button
                type="submit"
                disabled={pmExpBusy}
                className="w-full py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {pmExpBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Gửi đề xuất chi ngoài lên Giám đốc / GĐDA</span>
              </button>
            </div>
          </form>

          {/* Danh sách đề xuất chi ngoài của PM */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-slate-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Các đề xuất chi ngoài của PM ({pmSubmittedOutsideExpenses.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">Chỉ hiển thị đề xuất của bạn</span>
            </div>

            {pmSubmittedOutsideExpenses.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Bạn chưa gửi đề xuất khoản chi ngoài nào cho dự án này.
              </div>
            ) : (
              <table className="w-full table-fixed border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                    <th className="w-[16%] px-3 py-2.5 font-bold">Ngày</th>
                    <th className="w-[44%] px-3 py-2.5 font-bold">Hạng mục & Nội dung</th>
                    <th className="w-[20%] px-3 py-2.5 font-bold text-right">Số tiền</th>
                    <th className="w-[20%] px-3 py-2.5 font-bold text-right">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pmSubmittedOutsideExpenses.map((exp) => {
                    const total = calculateExpenseAfterTax(exp);
                    const isRejected =
                      exp.workflowStatus === 'REJECTED' || exp.approvalStatus === 'Từ chối';
                    const isApproved =
                      exp.workflowStatus === 'COMPLETED' || exp.approvalStatus === 'Đã duyệt';
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-slate-600 tabular-nums">
                          {formatDateVN(exp.date)}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-bold text-slate-900 truncate">{exp.category}</p>
                          <p className="text-slate-600 truncate">{exp.description}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                          {formatVND(total)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">
                          <span
                            className={
                              isRejected
                                ? 'text-rose-700'
                                : isApproved
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }
                          >
                            {isRejected
                              ? 'Từ chối'
                              : isApproved
                              ? 'Đã duyệt'
                              : 'Chờ duyệt'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
