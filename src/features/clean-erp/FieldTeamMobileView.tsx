import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FilePlus2,
  FileText,
  Hammer,
  Loader2,
  Lock,
  Plus,
  Receipt,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  Wallet,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  AcceptanceRecord,
  DailyProgressReport,
  ExpenseCategory,
  ExpenseItem,
  FieldPoProposal,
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
import {
  isProjectExecutionLocked,
  resolveProjectProgressPercent,
} from '../../utils/projectProgress';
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

// ============================================================================
// SHARED ACCEPTANCE DOCUMENT VAULT (ĐỒNG BỘ TRỰC TIẾP SANG PURCHASING & KẾ TOÁN)
// ============================================================================
interface FieldVaultDocItem {
  id: string;
  category: 'SIGNED_CONTRACT' | 'PAYMENT_REQUEST' | 'ACCEPTANCE' | 'LIQUIDATION_OTHER';
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size?: number;
  uploadedAt: string;
  uploadedByName: string;
}

interface FieldVaultEntry {
  files: FieldVaultDocItem[];
  [key: string]: unknown;
}

type FieldVaultMap = Record<string, FieldVaultEntry>;

function getContractDocVaultStorageKey(projectId: string): string {
  return `nikkoh_contract_doc_vault_v1_${projectId}`;
}

function loadContractDocVaultForField(project: Project): FieldVaultMap {
  const rawHeader = project.sampleHeader as unknown as Record<string, unknown> | undefined;
  const fromHeader =
    rawHeader?._contractDocVault && typeof rawHeader._contractDocVault === 'object'
      ? (rawHeader._contractDocVault as FieldVaultMap)
      : {};
  let fromLocal: FieldVaultMap = {};
  try {
    const raw = window.localStorage.getItem(getContractDocVaultStorageKey(project.id));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        fromLocal = parsed as FieldVaultMap;
      }
    }
  } catch {
    // ignore storage error
  }
  const merged: FieldVaultMap = { ...fromHeader };
  for (const [key, entry] of Object.entries(fromLocal)) {
    if (!merged[key]) {
      merged[key] = entry;
    } else {
      const existingFiles = Array.isArray(merged[key].files) ? merged[key].files : [];
      const localFiles = Array.isArray(entry?.files) ? entry.files : [];
      const byUrl = new Map<string, FieldVaultDocItem>();
      for (const f of [...existingFiles, ...localFiles]) {
        if (f && f.fileUrl) byUrl.set(f.fileUrl, f);
      }
      merged[key] = { ...merged[key], ...entry, files: Array.from(byUrl.values()) };
    }
  }
  return merged;
}

async function persistContractDocVaultForField(
  project: Project,
  nextVault: FieldVaultMap
): Promise<void> {
  try {
    window.localStorage.setItem(
      getContractDocVaultStorageKey(project.id),
      JSON.stringify(nextVault)
    );
  } catch {
    // ignore quota error
  }
  try {
    window.dispatchEvent(
      new CustomEvent('nikkoh:contract-doc-vault-updated', {
        detail: { projectId: project.id, vault: nextVault },
      })
    );
  } catch {
    // ignore
  }
  try {
    const nextSampleHeader = {
      ...(project.sampleHeader ?? {}),
      _contractDocVault: nextVault,
    } as unknown as Project['sampleHeader'];
    await updateDuAnDirect({ ...project, sampleHeader: nextSampleHeader });
  } catch {
    // localStorage cache already saved
  }
}

function isPdfUrlOrName(url: string, name?: string, mimeType?: string): boolean {
  const hay = `${url || ''} ${name || ''} ${mimeType || ''}`.toLowerCase();
  return hay.includes('.pdf') || hay.includes('application/pdf');
}

// ============================================================================
// STRUCTURED MATERIAL / LABOR REQUEST DETAILS (ĐỒNG BỘ SUPERVISOR -> PM)
// ============================================================================
interface FieldRequestLineItem {
  id: string;
  name: string;
  spec: string;
  quantity: string;
  unit: string;
  note: string;
}

interface FieldRequestPhotoItem {
  url: string;
  name: string;
}

interface FieldRequestDetailMeta {
  proposalId?: string;
  matchKey: string;
  partnerName: string;
  neededDate?: string;
  senderName?: string;
  createdAt?: string;
  items: FieldRequestLineItem[];
  photos: FieldRequestPhotoItem[];
}

function getFieldRequestDetailsStorageKey(projectId: string): string {
  return `nikkoh_field_request_details_v1_${projectId}`;
}

function loadFieldRequestDetails(project: Project): FieldRequestDetailMeta[] {
  const rawHeader = project.sampleHeader as unknown as Record<string, unknown> | undefined;
  const fromHeader = Array.isArray(rawHeader?._fieldProposalDetails)
    ? ((rawHeader._fieldProposalDetails as FieldRequestDetailMeta[]) ?? [])
    : [];
  let fromLocal: FieldRequestDetailMeta[] = [];
  try {
    const raw = window.localStorage.getItem(getFieldRequestDetailsStorageKey(project.id));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) fromLocal = parsed as FieldRequestDetailMeta[];
    }
  } catch {
    // ignore
  }
  const map = new Map<string, FieldRequestDetailMeta>();
  for (const item of [...fromHeader, ...fromLocal]) {
    if (item && typeof item.matchKey === 'string') {
      map.set(item.matchKey, item);
    }
  }
  return Array.from(map.values());
}

async function persistFieldRequestDetails(
  project: Project,
  nextList: FieldRequestDetailMeta[]
): Promise<void> {
  try {
    window.localStorage.setItem(
      getFieldRequestDetailsStorageKey(project.id),
      JSON.stringify(nextList)
    );
  } catch {
    // ignore
  }
  try {
    const nextSampleHeader = {
      ...(project.sampleHeader ?? {}),
      _fieldProposalDetails: nextList,
    } as unknown as Project['sampleHeader'];
    await updateDuAnDirect({ ...project, sampleHeader: nextSampleHeader });
  } catch {
    // fallback already in localStorage
  }
}

function parseFallbackLineItemsFromScope(workScope: string): FieldRequestLineItem[] {
  const clean = (workScope || '').trim();
  if (!clean) return [];
  const rawLines = clean
    .split(/\n|;/)
    .map((s) => s.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter(Boolean);
  return rawLines.map((line, idx) => {
    const pipeParts = line.split('|').map((p) => p.trim());
    if (pipeParts.length >= 3) {
      return {
        id: `parsed-${idx}`,
        name: pipeParts[0] || line,
        spec: pipeParts[1] || '—',
        quantity: pipeParts[2] || '1',
        unit: pipeParts[3] || 'Gói',
        note: pipeParts[4] || '',
      };
    }
    const qtyMatch = /(\d+(?:[.,]\d+)?)\s*(m2|m3|m|md|cái|bộ|tấm|bao|thùng|kg|lít|cây|cuộn|viên|công|ngày|gói|hộp|lon|kg)\b/i.exec(
      line
    );
    return {
      id: `parsed-${idx}`,
      name: line,
      spec: 'Theo yêu cầu hiện trường',
      quantity: qtyMatch ? qtyMatch[1] : '1',
      unit: qtyMatch ? qtyMatch[2] : 'Gói',
      note: '',
    };
  });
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
  const isProjectClosed = isProjectExecutionLocked(project);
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
    const defaultActual = resolveProjectProgressPercent(project);
    return {
      plannedPct: Math.round(plannedPct),
      actualPct: Math.round(defaultActual),
      latestReport,
      recentReports: reports.slice(0, 4),
    };
  }, [project, todayStr]);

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

  // Shared acceptance document vault & structured field request metadata
  const [acceptanceVault, setAcceptanceVault] = useState<FieldVaultMap>(() =>
    loadContractDocVaultForField(project)
  );
  const [acceptanceUploadingKey, setAcceptanceUploadingKey] = useState<string | null>(null);
  const [pmAcceptanceNotes, setPmAcceptanceNotes] = useState<Record<string, string>>({});
  const [previewDoc, setPreviewDoc] = useState<{
    url: string;
    name: string;
    isPdf: boolean;
  } | null>(null);
  const [supAccMsg, setSupAccMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [requestDetailsList, setRequestDetailsList] = useState<FieldRequestDetailMeta[]>(() =>
    loadFieldRequestDetails(project)
  );

  useEffect(() => {
    setAcceptanceVault(loadContractDocVaultForField(project));
    setRequestDetailsList(loadFieldRequestDetails(project));
    const onVaultUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (!detail || detail.projectId === project.id) {
        setAcceptanceVault(loadContractDocVaultForField(project));
      }
    };
    window.addEventListener('nikkoh:contract-doc-vault-updated', onVaultUpdated);
    return () => window.removeEventListener('nikkoh:contract-doc-vault-updated', onVaultUpdated);
  }, [project]);

  const getAcceptanceDocsForTarget = (
    targetKey: string,
    extraUrls?: string[]
  ): FieldVaultDocItem[] => {
    const entryFiles = (acceptanceVault[targetKey]?.files ?? []).filter(
      (f) => f.category === 'ACCEPTANCE' && Boolean(f.fileUrl)
    );
    const seen = new Set(entryFiles.map((f) => f.fileUrl));
    const merged: FieldVaultDocItem[] = [...entryFiles];
    (extraUrls ?? []).forEach((url, idx) => {
      if (!url || !url.trim() || seen.has(url.trim())) return;
      seen.add(url.trim());
      merged.push({
        id: `rec-photo-${targetKey}-${idx}`,
        category: 'ACCEPTANCE',
        fileName: `Biên bản nghiệm thu #${idx + 1}`,
        fileUrl: url.trim(),
        mimeType: isPdfUrlOrName(url) ? 'application/pdf' : 'image/jpeg',
        uploadedAt: new Date().toISOString(),
        uploadedByName: 'Công trường',
      });
    });
    return merged;
  };

  const handleUploadSignedAcceptanceFiles = async (
    targetKey: string,
    files: FileList | null,
    existingRecord?: AcceptanceRecord
  ) => {
    if (!files || files.length === 0) return;
    setAcceptanceUploadingKey(targetKey);
    setSupAccMsg(null);
    setPmFeedback(null);
    try {
      const uploadedItems: FieldVaultDocItem[] = [];
      for (const file of Array.from(files).slice(0, 10)) {
        const isPdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        let fileToUpload = file;
        let fallbackUrl = '';
        if (!isPdf && file.type.startsWith('image/')) {
          const compressed = await compressPhotoUnder500Kb(file);
          fileToUpload = compressed.file;
          fallbackUrl = compressed.dataUrl;
        } else {
          fallbackUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => resolve('');
            reader.readAsDataURL(file);
          });
        }
        const uploaded = await uploadFileToNikkohStorage(fileToUpload, 'acceptance', project.id);
        const finalUrl = uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : fallbackUrl;
        if (!finalUrl) continue;
        uploadedItems.push({
          id: `acc-doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          category: 'ACCEPTANCE',
          fileName: fileToUpload.name,
          fileUrl: finalUrl,
          mimeType: isPdf ? 'application/pdf' : fileToUpload.type || 'image/jpeg',
          size: fileToUpload.size,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
        });
      }

      if (uploadedItems.length === 0) {
        const errMsg = { type: 'err' as const, text: 'Không tải được tệp Biên bản nghiệm thu. Vui lòng thử lại.' };
        if (isSupervisor) setSupAccMsg(errMsg);
        else setPmFeedback(errMsg);
        return;
      }

      const prevEntry = acceptanceVault[targetKey] ?? { files: [] };
      const nextVault: FieldVaultMap = {
        ...acceptanceVault,
        [targetKey]: {
          ...prevEntry,
          files: [...(prevEntry.files ?? []), ...uploadedItems],
        },
      };
      setAcceptanceVault(nextVault);
      await persistContractDocVaultForField(project, nextVault);

      if (existingRecord) {
        const mergedUrls = Array.from(
          new Set([
            ...(existingRecord.photoUrls ?? []),
            ...uploadedItems.map((i) => i.fileUrl),
          ])
        );
        onUpdateAcceptanceRecord(existingRecord.id, { photoUrls: mergedUrls });
      }

      const okMsg = {
        type: 'ok' as const,
        text: `Đã tải lên ${uploadedItems.length} trang Biên bản nghiệm thu ký ngoài và tự động đính kèm vào hồ sơ chứng từ cho Purchasing & Kế toán.`,
      };
      if (isSupervisor) setSupAccMsg(okMsg);
      else setPmFeedback(okMsg);
    } finally {
      setAcceptanceUploadingKey(null);
    }
  };

  const handleRemoveSignedAcceptanceFile = async (
    targetKey: string,
    fileUrl: string,
    existingRecord?: AcceptanceRecord
  ) => {
    const prevEntry = acceptanceVault[targetKey];
    if (prevEntry) {
      const nextVault: FieldVaultMap = {
        ...acceptanceVault,
        [targetKey]: {
          ...prevEntry,
          files: (prevEntry.files ?? []).filter((f) => f.fileUrl !== fileUrl),
        },
      };
      setAcceptanceVault(nextVault);
      await persistContractDocVaultForField(project, nextVault);
    }
    if (existingRecord) {
      onUpdateAcceptanceRecord(existingRecord.id, {
        photoUrls: (existingRecord.photoUrls ?? []).filter((u) => u !== fileUrl),
      });
    }
  };

  // Card 2: Material / Labor Request Form (Structured Items + Needed Date + Photos)
  const [reqTargetType, setReqTargetType] = useState<'SUPPLIER' | 'LABOR'>('SUPPLIER');
  const [reqPartnerName, setReqPartnerName] = useState('');
  const [reqNeededDate, setReqNeededDate] = useState(todayStr);
  const [reqLineItems, setReqLineItems] = useState<FieldRequestLineItem[]>([
    { id: 'item-1', name: '', spec: '', quantity: '', unit: 'm2', note: '' },
  ]);
  const [reqPhotos, setReqPhotos] = useState<FieldRequestPhotoItem[]>([]);
  const [reqPhotoUploading, setReqPhotoUploading] = useState(false);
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
    if (isProjectClosed) {
      setSupReportMsg({ type: 'err', text: 'Dự án đã hoàn thành nên không gửi thêm báo cáo ngày.' });
      return;
    }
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
    if (isProjectClosed) {
      setSupReportMsg({ type: 'err', text: 'Dự án đã hoàn thành nên không báo thêm vướng mắc thi công.' });
      return;
    }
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

  const handleUploadFieldRequestPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setReqPhotoUploading(true);
    try {
      const added: FieldRequestPhotoItem[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const compressed = await compressPhotoUnder500Kb(file);
        const uploaded = await uploadFileToNikkohStorage(compressed.file, 'field-proposals', project.id);
        added.push({
          url: uploaded.ok && uploaded.publicUrl ? uploaded.publicUrl : compressed.dataUrl,
          name: compressed.file.name,
        });
      }
      setReqPhotos((prev) => [...prev, ...added]);
    } finally {
      setReqPhotoUploading(false);
    }
  };

  const handleSubmitFieldRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProjectClosed) {
      setReqMsg({ type: 'err', text: 'Dự án đã hoàn thành nên không gửi thêm yêu cầu vật tư / tổ thợ.' });
      return;
    }
    const validItems = reqLineItems.filter((it) => it.name.trim());
    if (!reqPartnerName.trim() || validItems.length === 0) {
      setReqMsg({
        type: 'err',
        text: 'Vui lòng nhập Tên nhà cung cấp / tổ thợ và tối thiểu 1 dòng vật tư/hạng mục chi tiết.',
      });
      return;
    }
    if (!onCreateFieldPoProposal) {
      setReqMsg({ type: 'err', text: 'Chức năng gửi yêu cầu vật tư/nhân công chưa được kết nối.' });
      return;
    }
    setReqBusy(true);
    setReqMsg(null);
    try {
      const formattedLines = validItems.map(
        (it) =>
          `${it.name.trim()} | ${it.spec.trim() || 'Chuẩn'} | ${it.quantity.trim() || '1'} | ${
            it.unit.trim() || 'Gói'
          }${it.note.trim() ? ` | ${it.note.trim()}` : ''}`
      );
      const neededTag = reqNeededDate ? `[Ngày cần hàng: ${formatDateVN(reqNeededDate)}]` : '';
      const combinedScope = [
        neededTag,
        formattedLines.join('\n'),
        reqNote.trim() ? `Ghi chú chung: ${reqNote.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const payload: CreateFieldPoProposalPayload = {
        targetType: reqTargetType,
        partnerName: reqPartnerName.trim(),
        workScope: combinedScope,
        amount: 0,
        phone: reqPhone.trim(),
        idCardNumber: '',
        idCardFrontUrl: '',
        idCardBackUrl: '',
        quotationUrl: reqPhotos[0]?.url || '',
        quotationName: reqPhotos[0]?.name || '',
        hasInvoice: false,
        isPaidFromAdvance: false,
      };
      const res = await onCreateFieldPoProposal(project.id, payload);
      if (res && !res.ok) {
        setReqMsg({ type: 'err', text: res.error || 'Không gửi được yêu cầu.' });
      } else {
        const metaEntry: FieldRequestDetailMeta = {
          matchKey: `${reqPartnerName.trim().toLowerCase()}::${combinedScope.slice(0, 60)}`,
          partnerName: reqPartnerName.trim(),
          neededDate: reqNeededDate || todayStr,
          senderName: currentUser.name,
          createdAt: new Date().toISOString(),
          items: validItems,
          photos: reqPhotos,
        };
        const nextDetails = [metaEntry, ...requestDetailsList];
        setRequestDetailsList(nextDetails);
        await persistFieldRequestDetails(project, nextDetails);

        setReqMsg({
          type: 'ok',
          text: 'Đã gửi đầy đủ chi tiết yêu cầu lên PM duyệt. Khi PM duyệt sẽ tự chuyển sang Purchasing.',
        });
        setReqPartnerName('');
        setReqLineItems([{ id: `item-${Date.now()}`, name: '', spec: '', quantity: '', unit: 'm2', note: '' }]);
        setReqPhotos([]);
        setReqPhone('');
        setReqNote('');
      }
    } finally {
      setReqBusy(false);
    }
  };

  const handleCreateAdvanceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProjectClosed) {
      setAdvMsg({ type: 'err', text: 'Dự án đã hoàn thành nên không xin thêm tạm ứng công trường.' });
      return;
    }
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
      (project.fieldPoProposals ?? []).filter((p) => {
        if (p.status !== 'PENDING_PM_APPROVAL') return false;
        const scopeStr = String(p.workScope || '');
        const cleanedScope = scopeStr
          .replace(/\[Ngày cần hàng:\s*[^\]]+\]/gi, '')
          .replace(/Ghi chú chung:\s*.+$/gim, '')
          .trim();
        const hasDetailedMetaItems = requestDetailsList.some(
          (m) =>
            (m.proposalId && m.proposalId === p.id && m.items.length > 0) ||
            (m.partnerName.trim().toLowerCase() === (p.partnerName || '').trim().toLowerCase() &&
              m.items.length > 0 &&
              Boolean(
                m.matchKey ===
                  `${(p.partnerName || '').trim().toLowerCase()}::${scopeStr.slice(0, 60)}` ||
                  (m.createdAt &&
                    p.createdAt &&
                    Math.abs(new Date(m.createdAt).getTime() - new Date(p.createdAt).getTime()) <
                      5 * 60 * 1000)
              ))
        );
        const hasLaborItems = Array.isArray(p.laborWorkItems) && p.laborWorkItems.length > 0;
        const hasMeaningfulScope =
          cleanedScope.length > 0 &&
          cleanedScope.toLowerCase() !== 'chưa ghi phạm vi' &&
          cleanedScope !== '—';
        return hasDetailedMetaItems || hasLaborItems || hasMeaningfulScope;
      }),
    [project.fieldPoProposals, requestDetailsList]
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

  const resolveAcceptanceVaultKeyForRecord = (rec: AcceptanceRecord): string => {
    const titleLower = (rec.title || '').toLowerCase();
    const matchedPo = (project.purchaseOrders ?? []).find(
      (po) => po.poNumber && titleLower.includes(po.poNumber.toLowerCase())
    );
    return matchedPo ? matchedPo.id : `acc-rec-${rec.id}`;
  };

  const pmTotalActionCount =
    pmPendingFieldProposals.length +
    openSiteIssues.length +
    pmPendingAcceptanceItems.pendingRecords.length +
    pmPendingAcceptanceItems.activePosNeedingAcceptance.length;

  const classifyOutsideExpenseStatus = (
    exp: ExpenseItem
  ): 'PAID' | 'APPROVED' | 'REJECTED' | 'PENDING' => {
    if (exp.workflowStatus === 'COMPLETED') return 'PAID';
    if (
      exp.workflowStatus === 'REJECTED' ||
      exp.workflowStatus === 'NEED_MORE_DOCS' ||
      exp.approvalStatus === 'Từ chối'
    ) {
      return 'REJECTED';
    }
    if (
      exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
      exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
      exp.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
      (!exp.workflowStatus && exp.approvalStatus === 'Đã duyệt')
    ) {
      return 'APPROVED';
    }
    return 'PENDING';
  };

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

  const pmPendingOrRejectedOutsideExpenseCount = useMemo(
    () =>
      pmSubmittedOutsideExpenses.filter((exp) => {
        const st = classifyOutsideExpenseStatus(exp);
        return st === 'PENDING' || st === 'REJECTED';
      }).length,
    [pmSubmittedOutsideExpenses]
  );

  const handlePmApproveFieldProposal = async (proposalId: string) => {
    if (isProjectClosed) {
      setPmFeedback({ type: 'err', text: 'Dự án đã hoàn thành nên không duyệt thêm đề xuất hiện trường.' });
      return;
    }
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

  const handlePmConfirmPoAcceptance = async (
    poId: string,
    poNumber: string,
    partnerName: string,
    scope: string
  ) => {
    const attachedDocs = getAcceptanceDocsForTarget(poId);
    if (attachedDocs.length === 0) {
      setPmFeedback({
        type: 'err',
        text: `⚠️ Chưa tải ảnh/scan Biên bản nghiệm thu ký ngoài cho ${poNumber}. Vui lòng tải lên trước khi xác nhận.`,
      });
      return;
    }
    const pmNote = (pmAcceptanceNotes[poId] || '').trim();
    const newRec: AcceptanceRecord = {
      id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: project.id,
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Nghiệm thu khối lượng theo Biên bản ký ngoài',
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
          label: `Đã đối chiếu ${attachedDocs.length} trang Biên bản nghiệm thu ký ngoài công trường`,
          passed: true,
        },
      ],
      photoUrls: attachedDocs.map((d) => d.fileUrl),
      createdById: currentUser.id,
      createdByName: currentUser.name,
      approvedByName: currentUser.name,
      date: todayStr,
      note: pmNote
        ? `PM xác nhận nghiệm thu theo biên bản (${attachedDocs.length} tệp) — Ghi chú thực tế: ${pmNote}`
        : `PM xác nhận đã nghiệm thu theo biên bản ký ngoài (${attachedDocs.length} tệp) cho: ${scope || partnerName}`,
    };
    onAddAcceptanceRecord(newRec);
    setPmAcceptanceNotes((prev) => {
      const next = { ...prev };
      delete next[poId];
      return next;
    });
    setPmFeedback({
      type: 'ok',
      text: `Đã xác nhận nghiệm thu theo biên bản ký ngoài cho ${poNumber} (${partnerName}). File biên bản đã gắn sẵn vào chứng từ cho Purchasing & Kế toán.`,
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
    if (isProjectClosed) {
      setPmFeedback({ type: 'err', text: 'Dự án đã hoàn thành nên không gửi thêm đề xuất chi ngoài.' });
      return;
    }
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
  // SHARED RENDER HELPERS (PROPOSAL DETAILS, SIGNED ACCEPTANCE UPLOAD & LIGHTBOX)
  // ============================================================================
  const resolveProposalFullDetails = (prop: FieldPoProposal) => {
    const scopeStr = String(prop.workScope || '');
    const neededMatch = scopeStr.match(/\[Ngày cần hàng:\s*([^\]]+)\]/i);
    const generalNoteMatch = scopeStr.match(/Ghi chú chung:\s*(.+)$/im);
    const cleanedScope = scopeStr
      .replace(/\[Ngày cần hàng:\s*[^\]]+\]/gi, '')
      .replace(/Ghi chú chung:\s*.+$/gim, '')
      .trim();

    const matchedMeta = requestDetailsList.find((m) => {
      if (m.proposalId && m.proposalId === prop.id) return true;
      const samePartner =
        m.partnerName.trim().toLowerCase() === (prop.partnerName || '').trim().toLowerCase();
      if (!samePartner) return false;
      const keyPrefix = `${(prop.partnerName || '').trim().toLowerCase()}::${scopeStr.slice(0, 60)}`;
      if (m.matchKey === keyPrefix) return true;
      if (m.createdAt && prop.createdAt) {
        const diff = Math.abs(
          new Date(m.createdAt).getTime() - new Date(prop.createdAt).getTime()
        );
        return diff < 5 * 60 * 1000;
      }
      return false;
    });

    const neededDateLabel = matchedMeta?.neededDate
      ? formatDateVN(matchedMeta.neededDate)
      : neededMatch?.[1]?.trim() || 'Chưa ghi rõ';

    let items: FieldRequestLineItem[] = [];
    if (matchedMeta && matchedMeta.items.length > 0) {
      items = matchedMeta.items;
    } else if (prop.laborWorkItems && prop.laborWorkItems.length > 0) {
      items = prop.laborWorkItems.map((lw) => ({
        id: lw.id,
        name: lw.name,
        spec: lw.acceptanceCriteria || 'Theo yêu cầu kỹ thuật',
        quantity: String(lw.quantity || 1),
        unit: lw.unit || 'Gói',
        note: lw.deadline ? `Hạn: ${formatDateVN(lw.deadline)}` : '',
      }));
    } else {
      items = parseFallbackLineItemsFromScope(cleanedScope || prop.partnerName);
    }

    const photos: FieldRequestPhotoItem[] = [];
    const seenUrl = new Set<string>();
    const pushPhoto = (url?: string, name?: string) => {
      const clean = (url || '').trim();
      if (!clean || seenUrl.has(clean)) return;
      seenUrl.add(clean);
      photos.push({ url: clean, name: name || 'Ảnh đính kèm' });
    };
    (matchedMeta?.photos ?? []).forEach((ph) => pushPhoto(ph.url, ph.name));
    pushPhoto(prop.quotationUrl, prop.quotationName || 'Ảnh / Báo giá đính kèm');
    pushPhoto(prop.idCardFrontUrl, prop.idCardFrontName || 'CCCD mặt trước');
    pushPhoto(prop.idCardBackUrl, prop.idCardBackName || 'CCCD mặt sau');

    return {
      senderName: prop.createdByName || matchedMeta?.senderName || 'Giám sát hiện trường',
      sentDateLabel: prop.createdAt ? formatDateVN(prop.createdAt.slice(0, 10)) : 'Hôm nay',
      neededDateLabel,
      items,
      photos,
      generalNote: generalNoteMatch?.[1]?.trim() || prop.pmReviewNote || '',
    };
  };

  const renderAcceptanceAttachmentsBlock = (
    targetKey: string,
    extraUrls?: string[],
    existingRecord?: AcceptanceRecord
  ) => {
    const docs = getAcceptanceDocsForTarget(targetKey, extraUrls);
    const isUploading = acceptanceUploadingKey === targetKey;

    return (
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-dashed border-blue-500 bg-blue-50/70 hover:bg-blue-100 text-blue-800 text-sm font-bold cursor-pointer transition-colors text-center">
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Camera className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isUploading
                ? 'Đang nén & tải Biên bản nghiệm thu...'
                : '📸 Chụp ảnh / Tải scan Biên bản nghiệm thu đã ký'}
            </span>
            <input
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              className="hidden"
              disabled={isUploading}
              onChange={(e) => {
                void handleUploadSignedAcceptanceFiles(targetKey, e.target.files, existingRecord);
                e.target.value = '';
              }}
            />
          </label>

          {docs.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                Đã đính kèm {docs.length} tệp Biên bản ký ngoài · Tự đồng bộ sang Purchasing &amp; Kế toán
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-2 py-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>⚠️ Chưa tải ảnh/scan Biên bản nghiệm thu ký ngoài</span>
            </span>
          )}
        </div>

        {docs.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {docs.map((doc) => {
              const docIsPdf = isPdfUrlOrName(doc.fileUrl, doc.fileName, doc.mimeType);
              return (
                <div
                  key={doc.id}
                  className="group relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewDoc({
                        url: doc.fileUrl,
                        name: doc.fileName,
                        isPdf: docIsPdf,
                      })
                    }
                    className="w-full h-24 flex flex-col items-center justify-center relative cursor-pointer overflow-hidden"
                    title="Bấm để xem phóng to Biên bản nghiệm thu"
                  >
                    {docIsPdf ? (
                      <div className="flex flex-col items-center justify-center px-2 text-center gap-1">
                        <FileText className="w-7 h-7 text-rose-600" />
                        <span className="text-[10px] font-bold text-slate-700 line-clamp-2 break-all">
                          {doc.fileName}
                        </span>
                      </div>
                    ) : (
                      <img
                        src={doc.fileUrl}
                        alt={doc.fileName}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span className="absolute inset-x-0 bottom-0 bg-slate-900/75 text-white text-[10px] font-semibold px-1.5 py-0.5 flex items-center justify-center gap-1">
                      <ZoomIn className="w-3 h-3 shrink-0" />
                      <span className="truncate">{docIsPdf ? 'Xem PDF' : 'Phóng to'}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleRemoveSignedAcceptanceFile(targetKey, doc.fileUrl, existingRecord)
                    }
                    className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/80 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition-colors"
                    title="Xóa tệp biên bản này"
                    aria-label="Xóa tệp biên bản"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderPreviewLightbox = () => {
    if (!previewDoc) return null;
    return (
      <div
        className="fixed inset-0 z-[120] bg-slate-950/80 flex items-center justify-center p-4"
        onClick={() => setPreviewDoc(null)}
      >
        <div
          className="w-full max-w-4xl max-h-[90vh] rounded-xl bg-white border border-slate-200 overflow-hidden flex flex-col shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {previewDoc.isPdf ? (
                <FileText className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <ZoomIn className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <span className="text-xs sm:text-sm font-bold truncate">{previewDoc.name}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={previewDoc.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở tệp gốc</span>
              </a>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                aria-label="Đóng xem phóng to"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-3">
            {previewDoc.isPdf ? (
              <iframe
                src={previewDoc.url}
                title={previewDoc.name}
                className="w-full h-[75vh] rounded-lg border border-slate-300 bg-white"
              />
            ) : (
              <img
                src={previewDoc.url}
                alt={previewDoc.name}
                className="max-w-full max-h-[75vh] object-contain rounded-lg shadow"
              />
            )}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER 1: SITE_SUPERVISOR — MOBILE-FIRST 4 LARGE VERTICAL TOUCH CARDS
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
        className="w-full max-w-2xl mx-auto space-y-4 pb-28 md:pb-8"
      >
        {isProjectClosed && (
          <div className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            Dự án đã hoàn thành / bàn giao. Báo cáo ngày, đề xuất vật tư và tạm ứng đã khóa.
            Chỉ còn tải biên bản nghiệm thu nếu hồ sơ còn thiếu.
          </div>
        )}
        {/* KHỐI 1: BÁO CÁO CÔNG TRƯỜNG CUỐI NGÀY (30 GIÂY) */}
        <section
          data-testid="supervisor-card-daily-report"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="w-5 h-5 text-blue-700 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 leading-snug">
                  1. Báo cáo Công trường Cuối ngày (30 giây)
                </h2>
                <p className="text-sm text-slate-500">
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

          <form
            onSubmit={(e) => {
              if (isProjectClosed) {
                e.preventDefault();
                return;
              }
              void handleSubmitSupervisorReport(e);
            }}
            className="p-4 space-y-4"
          >
            <fieldset disabled={isProjectClosed} className="space-y-4 disabled:opacity-70">
            {/* Thanh kéo % tiến độ thực tế */}
            <div
              className={`rounded-lg border p-3.5 space-y-2 ${
                isBehindSchedule
                  ? 'border-rose-300 bg-rose-50/70'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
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
              <label className="block text-sm font-bold text-slate-800">
                Hôm nay đã làm được gì?
              </label>
              <textarea
                rows={3}
                value={supTodayWork}
                onChange={(e) => setSupTodayWork(e.target.value)}
                placeholder="Ghi ngắn gọn hạng mục đã thi công xong hôm nay..."
                className="w-full min-h-[96px] rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                    disabled={issueBusy || isProjectClosed}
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
              disabled={supReportBusy || isProjectClosed}
              className="w-full min-h-[48px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {supReportBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>Gửi Báo cáo Công trường</span>
            </button>
            </fieldset>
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
            <fieldset disabled={isProjectClosed} className="space-y-3 disabled:opacity-70">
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  {reqTargetType === 'SUPPLIER' ? 'Tên Nhà cung cấp / Nhóm vật tư' : 'Tên tổ thợ / Đội thi công'}
                </label>
                <input
                  type="text"
                  value={reqPartnerName}
                  onChange={(e) => setReqPartnerName(e.target.value)}
                  placeholder={
                    reqTargetType === 'SUPPLIER'
                      ? 'VD: Gạch ốp lát / Vật tư điện nước'
                      : 'VD: Tổ thợ điện nước anh Hùng'
                  }
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Ngày cần hàng / cần tổ thợ tại công trường
                </label>
                <input
                  type="date"
                  value={reqNeededDate}
                  onChange={(e) => setReqNeededDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Danh sách chi tiết từng vật tư / hạng mục */}
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="block text-sm font-bold text-slate-800">
                  Danh sách chi tiết vật tư / hạng mục ({reqLineItems.length})
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setReqLineItems((prev) => [
                      ...prev,
                      {
                        id: `item-${Date.now()}-${prev.length + 1}`,
                        name: '',
                        spec: '',
                        quantity: '',
                        unit: reqTargetType === 'LABOR' ? 'Công' : 'm2',
                        note: '',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-md border border-blue-600 bg-blue-50 hover:bg-blue-100 text-blue-800 text-sm font-bold cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm dòng vật tư</span>
                </button>
              </div>

              <div className="space-y-2">
                {reqLineItems.map((row, idx) => (
                  <div
                    key={row.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-500">
                        Dòng #{idx + 1}
                      </span>
                      {reqLineItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setReqLineItems((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          className="text-[11px] font-bold text-rose-600 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Xóa</span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) =>
                          setReqLineItems((prev) =>
                            prev.map((it) =>
                              it.id === row.id ? { ...it, name: e.target.value } : it
                            )
                          )
                        }
                        placeholder="Tên vật tư / Hạng mục (VD: Gạch ốp lát)"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={row.spec}
                        onChange={(e) =>
                          setReqLineItems((prev) =>
                            prev.map((it) =>
                              it.id === row.id ? { ...it, spec: e.target.value } : it
                            )
                          )
                        }
                        placeholder="Quy cách / Chủng loại (VD: 60x60 men mờ)"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={row.quantity}
                        onChange={(e) =>
                          setReqLineItems((prev) =>
                            prev.map((it) =>
                              it.id === row.id ? { ...it, quantity: e.target.value } : it
                            )
                          )
                        }
                        placeholder="Số lượng (VD: 45)"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums focus:outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={row.unit}
                        onChange={(e) =>
                          setReqLineItems((prev) =>
                            prev.map((it) =>
                              it.id === row.id ? { ...it, unit: e.target.value } : it
                            )
                          )
                        }
                        placeholder="ĐVT (m2, bao, bộ)"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={row.note}
                        onChange={(e) =>
                          setReqLineItems((prev) =>
                            prev.map((it) =>
                              it.id === row.id ? { ...it, note: e.target.value } : it
                            )
                          )
                        }
                        placeholder="Ghi chú vị trí..."
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Ảnh đính kèm hiện trường / bản vẽ / mẫu vật tư */}
            <div className="space-y-2">
              <label className="w-full min-h-[44px] rounded-lg border border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 px-3 py-2 flex items-center justify-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                {reqPhotoUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4 text-blue-700" />
                )}
                <span>
                  {reqPhotoUploading
                    ? 'Đang nén & tải ảnh đính kèm...'
                    : `📸 Đính kèm ảnh hiện trường / mẫu vật tư / bản vẽ (${reqPhotos.length})`}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadFieldRequestPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>

              {reqPhotos.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {reqPhotos.map((ph, idx) => (
                    <div
                      key={`${ph.url}-${idx}`}
                      className="relative rounded-lg border border-slate-200 overflow-hidden bg-slate-100 h-20"
                    >
                      <img
                        src={ph.url}
                        alt={ph.name}
                        className="w-full h-full object-cover cursor-pointer"
                        onClick={() =>
                          setPreviewDoc({ url: ph.url, name: ph.name, isPdf: false })
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setReqPhotos((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Xóa ảnh đính kèm"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="tel"
                value={reqPhone}
                onChange={(e) => setReqPhone(e.target.value)}
                placeholder="SĐT liên hệ tổ thợ / NCC (nếu có)"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                placeholder="Ghi chú chung gửi PM (nếu có)"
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
              disabled={reqBusy || isProjectClosed}
              className="w-full min-h-[48px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {reqBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>Gửi yêu cầu lên PM duyệt</span>
            </button>
            </fieldset>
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
            <fieldset disabled={isProjectClosed} className="space-y-3 disabled:opacity-70">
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
              disabled={advBusy || isProjectClosed}
              className="w-full min-h-[48px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              {advBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
              <span>Gửi đề nghị tạm ứng</span>
            </button>
            </fieldset>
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

        {/* KHỐI 4: CHỤP ẢNH / TẢI SCAN BIÊN BẢN NGHIỆM THU ĐÃ KÝ NGOÀI CÔNG TRƯỜNG (KHÔNG HIỂN THỊ TIỀN) */}
        <section
          data-testid="supervisor-card-acceptance-upload"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <ClipboardCheck className="w-5 h-5 text-emerald-700 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900">
                  4. Tải Biên bản Nghiệm thu đã ký ngoài công trường
                </h2>
                <p className="text-xs text-slate-500">
                  Chụp ảnh hoặc tải file PDF biên bản ký giấy giữa nhà thầu &amp; công trường để PM đối chiếu xác nhận
                </p>
              </div>
            </div>
            <span className="text-xs font-extrabold text-slate-700 tabular-nums shrink-0">
              {pmPendingAcceptanceItems.pendingRecords.length +
                pmPendingAcceptanceItems.activePosNeedingAcceptance.length}{' '}
              gói
            </span>
          </div>

          {supAccMsg && (
            <div
              className={`mx-4 mt-3 rounded-lg border px-3 py-2 text-xs font-semibold ${
                supAccMsg.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {supAccMsg.text}
            </div>
          )}

          {pmPendingAcceptanceItems.pendingRecords.length === 0 &&
          pmPendingAcceptanceItems.activePosNeedingAcceptance.length === 0 ? (
            <div className="p-5 text-center text-xs text-slate-500">
              Hiện chưa có gói thầu / hạng mục nào cần tải Biên bản nghiệm thu.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {pmPendingAcceptanceItems.pendingRecords.map((rec) => {
                const targetKey = resolveAcceptanceVaultKeyForRecord(rec);
                return (
                  <div key={rec.id} className="p-4 space-y-2">
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">{rec.category}</p>
                      <p className="text-sm font-bold text-slate-900">{rec.title}</p>
                      {rec.note && <p className="text-xs text-slate-600 mt-0.5">{rec.note}</p>}
                    </div>
                    {renderAcceptanceAttachmentsBlock(targetKey, rec.photoUrls, rec)}
                  </div>
                );
              })}

              {pmPendingAcceptanceItems.activePosNeedingAcceptance.map((po) => (
                <div key={po.id} className="p-4 space-y-2">
                  <div>
                    <p className="text-[11px] font-bold text-blue-700">{po.poNumber}</p>
                    <p className="text-sm font-bold text-slate-900">{po.partnerName}</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {po.workScope || 'Hạng mục thi công / vật tư theo đơn đặt hàng'}
                    </p>
                  </div>
                  {renderAcceptanceAttachmentsBlock(po.id)}
                </div>
              ))}
            </div>
          )}
        </section>

        {renderPreviewLightbox()}
      </div>
    );
  }

  // ============================================================================
  // RENDER 2: PM — 3 CLEAN OPERATIONAL AREAS
  // (STRICTLY HIDES PROFIT, BONUS, CLIENT CASHFLOW, ACCOUNTING LEDGER, PURCHASING DOC ALERTS)
  // ============================================================================
  return (
    <div data-testid="clean-pm-workspace" className="space-y-4 pb-28 md:pb-4">
      {isProjectClosed && (
        <div className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          Dự án đã hoàn thành / bàn giao. PM chỉ còn xác nhận biên bản nghiệm thu còn thiếu và theo dõi hồ sơ đóng gói.
        </div>
      )}
      {/* 3-Area Flat Navigation Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => setPmArea('actions')}
          className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold text-left cursor-pointer transition-colors ${
            pmArea === 'actions'
              ? pmTotalActionCount > 0
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-900 text-white'
              : pmTotalActionCount > 0
              ? 'bg-amber-100 text-amber-950 border border-amber-400 hover:bg-amber-200'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          1. Việc cần PM xử lý ngay ({pmTotalActionCount})
        </button>
        <button
          type="button"
          onClick={() => setPmArea('schedule')}
          className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold text-left cursor-pointer transition-colors ${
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
          className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold text-left cursor-pointer transition-colors ${
            pmArea === 'outsideExpenses'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          3. Đề xuất Khoản chi ngoài dự án
          {pmPendingOrRejectedOutsideExpenseCount > 0
            ? ` (${pmPendingOrRejectedOutsideExpenseCount})`
            : ''}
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
          {/* 1A. Yêu cầu Vật tư / Nhân công thực tế từ Giám sát công trường */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className={`px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 ${
              pmPendingFieldProposals.length > 0
                ? 'bg-amber-50 border-amber-300'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center gap-2">
                <Wrench className={`w-4 h-4 ${pmPendingFieldProposals.length > 0 ? 'text-amber-700' : 'text-blue-700'}`} />
                <h3 className={`text-sm font-bold ${pmPendingFieldProposals.length > 0 ? 'text-amber-950' : 'text-slate-900'}`}>
                  Yêu cầu Vật tư / Nhân công chờ PM duyệt ({pmPendingFieldProposals.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Duyệt 1 chạm → chuyển thẳng Purchasing lập PO
              </span>
            </div>

            {pmPendingFieldProposals.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Chưa có yêu cầu vật tư/nhân công nào từ công trường.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {pmPendingFieldProposals.map((prop) => {
                  const isBusy = pmBusyKey === `prop-${prop.id}` || pmBusyKey === `prop-rev-${prop.id}`;
                  const isRevising = pmRevisingProposalId === prop.id;
                  const details = resolveProposalFullDetails(prop);
                  return (
                    <div key={prop.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          {/* Metadata header strip */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span className="font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
                              {prop.targetType === 'LABOR' ? 'Tổ thợ / Nhân công' : 'Vật tư'}
                            </span>
                            <span className="text-slate-700">
                              Giám sát gửi: <strong className="text-slate-900">{details.senderName}</strong>
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600 tabular-nums">
                              Ngày gửi: <strong className="text-slate-800">{details.sentDateLabel}</strong>
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 font-bold tabular-nums">
                              Ngày cần hàng: {details.neededDateLabel}
                            </span>
                            {prop.phone && (
                              <span className="text-slate-600 tabular-nums">
                                SĐT: <strong className="text-slate-800">{prop.phone}</strong>
                              </span>
                            )}
                          </div>

                          <p className="text-sm font-extrabold text-slate-900">{prop.partnerName}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy || isProjectClosed}
                            onClick={() => void handlePmApproveFieldProposal(prop.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                          >
                            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            <span>✅ Duyệt chuyển Purchasing</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setPmRevisingProposalId(isRevising ? null : prop.id);
                              setPmRevisionNote('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-slate-700 text-xs font-bold whitespace-nowrap cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>↩️ Trả lại</span>
                          </button>
                        </div>
                      </div>

                      <div className="md:hidden rounded-lg border border-slate-200 divide-y divide-slate-200">
                        {details.items.map((item) => (
                          <div key={`m-${item.id}`} className="p-3 space-y-1">
                            <p className="text-sm font-bold text-slate-900 break-words">{item.name}</p>
                            <p className="text-sm text-slate-700 break-words">
                              {item.quantity || '—'} {item.unit || ''}
                              {item.spec ? ` · ${item.spec}` : ''}
                            </p>
                            {item.note ? (
                              <p className="text-sm text-slate-600 break-words">{item.note}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                      <div className="hidden md:block rounded-lg border border-slate-200 overflow-x-auto">
                        <table className="w-full min-w-[560px] border-collapse text-sm">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                              <th className="w-[30%] px-3 py-2 font-bold">Tên vật tư / Hạng mục</th>
                              <th className="w-[24%] px-3 py-2 font-bold">Quy cách</th>
                              <th className="w-[12%] px-3 py-2 font-bold text-right">Số lượng</th>
                              <th className="w-[12%] px-3 py-2 font-bold">Đơn vị</th>
                              <th className="w-[22%] px-3 py-2 font-bold">Ghi chú</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {details.items.map((item) => (
                              <tr key={item.id}>
                                <td className="px-3 py-2 font-semibold text-slate-900">{item.name}</td>
                                <td className="px-3 py-2 text-slate-700">{item.spec || '—'}</td>
                                <td className="px-3 py-2 text-right font-bold text-slate-900 tabular-nums">
                                  {item.quantity || '—'}
                                </td>
                                <td className="px-3 py-2 text-slate-700">{item.unit || '—'}</td>
                                <td className="px-3 py-2 text-slate-600">{item.note || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {details.generalNote && (
                        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                          <strong className="text-slate-800">Ghi chú chung:</strong> {details.generalNote}
                        </p>
                      )}

                      {/* Ảnh đính kèm hiện trường / bản vẽ / mẫu vật tư */}
                      {details.photos.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-bold text-slate-600">
                            Ảnh đính kèm ({details.photos.length}) — bấm để phóng to:
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {details.photos.map((ph, idx) => {
                              const phIsPdf = isPdfUrlOrName(ph.url, ph.name);
                              return (
                                <button
                                  key={`${ph.url}-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    setPreviewDoc({
                                      url: ph.url,
                                      name: ph.name,
                                      isPdf: phIsPdf,
                                    })
                                  }
                                  className="relative w-20 h-20 rounded-lg border border-slate-200 bg-slate-100 overflow-hidden cursor-pointer hover:ring-2 hover:ring-blue-500 transition-all"
                                  title={ph.name}
                                >
                                  {phIsPdf ? (
                                    <div className="w-full h-full flex flex-col items-center justify-center p-1 text-center">
                                      <FileText className="w-6 h-6 text-rose-600" />
                                      <span className="text-[9px] font-bold text-slate-700 truncate w-full">
                                        PDF
                                      </span>
                                    </div>
                                  ) : (
                                    <img
                                      src={ph.url}
                                      alt={ph.name}
                                      className="w-full h-full object-cover"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {isRevising && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={pmRevisionNote}
                            onChange={(e) => setPmRevisionNote(e.target.value)}
                            placeholder="Nhập lý do trả lại / nội dung cần Giám sát chỉnh sửa bổ sung..."
                            className="flex-1 min-w-[240px] rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePmRequestRevisionProposal(prop.id)}
                            className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                          >
                            Xác nhận trả lại
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 1B. Vướng mắc hiện trường đang treo */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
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
            <div className={`px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 ${
              pmPendingAcceptanceItems.pendingRecords.length +
                pmPendingAcceptanceItems.activePosNeedingAcceptance.length >
              0
                ? 'bg-amber-50 border-amber-300'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center gap-2">
                <ClipboardCheck className={`w-4 h-4 ${
                  pmPendingAcceptanceItems.pendingRecords.length +
                    pmPendingAcceptanceItems.activePosNeedingAcceptance.length >
                  0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`} />
                <h3 className={`text-sm font-bold ${
                  pmPendingAcceptanceItems.pendingRecords.length +
                    pmPendingAcceptanceItems.activePosNeedingAcceptance.length >
                  0
                    ? 'text-amber-950'
                    : 'text-slate-900'
                }`}>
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
                Tất cả các hạng mục &amp; đơn hàng đang thi công đã được xác nhận nghiệm thu.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {pmPendingAcceptanceItems.pendingRecords.map((rec) => {
                  const targetKey = resolveAcceptanceVaultKeyForRecord(rec);
                  const attachedDocs = getAcceptanceDocsForTarget(targetKey, rec.photoUrls);
                  const hasSignedDoc = attachedDocs.length > 0;
                  const variationNote = pmAcceptanceNotes[targetKey] || '';
                  return (
                    <div key={rec.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-500">{rec.category}</p>
                          <p className="text-sm font-bold text-slate-900">{rec.title}</p>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {rec.note || 'Chờ tải ảnh/scan Biên bản nghiệm thu ký ngoài để PM đối chiếu xác nhận'}
                          </p>
                        </div>
                      </div>

                      {renderAcceptanceAttachmentsBlock(targetKey, rec.photoUrls, rec)}

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <input
                          type="text"
                          value={variationNote}
                          onChange={(e) =>
                            setPmAcceptanceNotes((prev) => ({
                              ...prev,
                              [targetKey]: e.target.value,
                            }))
                          }
                          placeholder="Ghi chú thực tế (nếu phát sinh tăng/giảm khối lượng theo biên bản)..."
                          className="flex-1 min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                        />
                        <button
                          type="button"
                          disabled={!hasSignedDoc}
                          onClick={() => {
                            if (!hasSignedDoc) return;
                            const cleanNote = variationNote.trim();
                            onUpdateAcceptanceRecord(rec.id, {
                              status: 'Đạt',
                              approvedByName: currentUser.name,
                              photoUrls: attachedDocs.map((d) => d.fileUrl),
                              note: cleanNote
                                ? `${rec.note ? `${rec.note} · ` : ''}PM xác nhận theo biên bản (${attachedDocs.length} tệp) — Ghi chú thực tế: ${cleanNote}`
                                : `${rec.note ? `${rec.note} · ` : ''}PM xác nhận đã nghiệm thu theo biên bản ký ngoài (${attachedDocs.length} tệp)`,
                            });
                            setPmAcceptanceNotes((prev) => {
                              const next = { ...prev };
                              delete next[targetKey];
                              return next;
                            });
                            setPmFeedback({
                              type: 'ok',
                              text: `Đã xác nhận nghiệm thu theo biên bản ký ngoài: ${rec.title}`,
                            });
                          }}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                            hasSignedDoc
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          }`}
                          title={
                            hasSignedDoc
                              ? 'Xác nhận đã nghiệm thu theo biên bản ký ngoài'
                              : 'Bắt buộc tải tối thiểu 1 ảnh/scan Biên bản nghiệm thu đã ký mới được xác nhận'
                          }
                        >
                          {hasSignedDoc ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>✅ Xác nhận đã nghiệm thu theo biên bản</span>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {pmPendingAcceptanceItems.activePosNeedingAcceptance.map((po) => {
                  const attachedDocs = getAcceptanceDocsForTarget(po.id);
                  const hasSignedDoc = attachedDocs.length > 0;
                  const variationNote = pmAcceptanceNotes[po.id] || '';
                  return (
                    <div key={po.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-blue-700">{po.poNumber}</p>
                          <p className="text-sm font-bold text-slate-900">{po.partnerName}</p>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {po.workScope || 'Hạng mục thi công / vật tư theo đơn đặt hàng'}
                          </p>
                        </div>
                      </div>

                      {renderAcceptanceAttachmentsBlock(po.id)}

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <input
                          type="text"
                          value={variationNote}
                          onChange={(e) =>
                            setPmAcceptanceNotes((prev) => ({
                              ...prev,
                              [po.id]: e.target.value,
                            }))
                          }
                          placeholder="Ghi chú thực tế (nếu phát sinh tăng/giảm khối lượng so với PO)..."
                          className="flex-1 min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                        />
                        <button
                          type="button"
                          disabled={!hasSignedDoc}
                          onClick={() =>
                            void handlePmConfirmPoAcceptance(
                              po.id,
                              po.poNumber,
                              po.partnerName,
                              po.workScope || ''
                            )
                          }
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                            hasSignedDoc
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          }`}
                          title={
                            hasSignedDoc
                              ? 'Xác nhận đã nghiệm thu theo biên bản ký ngoài'
                              : 'Bắt buộc tải tối thiểu 1 ảnh/scan Biên bản nghiệm thu đã ký mới được xác nhận'
                          }
                        >
                          {hasSignedDoc ? (
                            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>✅ Xác nhận đã nghiệm thu theo biên bản</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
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
              {isProjectClosed && (
                <p className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  Dự án đã hoàn thành / bàn giao. Không lập thêm đề xuất chi ngoài.
                </p>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800">Nhóm chi phí</label>
                <select
                  value={pmExpCat}
                  disabled={isProjectClosed}
                  onChange={(e) => setPmExpCat(e.target.value as ExpenseCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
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
                  disabled={isProjectClosed}
                  onChange={(e) => setPmExpDesc(e.target.value)}
                  placeholder="VD: Phí gửi xe / thang hàng BQL tòa nhà, tiếp khách BQL..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Số tiền (VNĐ)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={pmExpAmount}
                    disabled={isProjectClosed}
                    onChange={(e) => setPmExpAmount(e.target.value)}
                    placeholder="VD: 1500000"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 tabular-nums disabled:bg-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Ngày chi / Đề xuất</label>
                  <input
                    type="date"
                    value={pmExpDate}
                    disabled={isProjectClosed}
                    onChange={(e) => setPmExpDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-800">Hình thức</label>
                  <select
                    value={pmExpFlow}
                    disabled={isProjectClosed}
                    onChange={(e) => setPmExpFlow(e.target.value as OtherExpenseFlowType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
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
                    disabled={isProjectClosed}
                    onChange={(e) => setPmExpRecipient(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800">
                  Ảnh hóa đơn / Chứng từ đính kèm ({pmExpAttachments.length})
                </label>
                <label className={`w-full rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 ${isProjectClosed ? 'opacity-60 cursor-not-allowed' : 'hover:border-blue-400 cursor-pointer'}`}>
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
                    disabled={isProjectClosed}
                    className="hidden"
                    onChange={(e) => void handlePmUploadExpenseReceipt(e.target.files)}
                  />
                </label>
              </div>

              <input
                type="text"
                value={pmExpNote}
                disabled={isProjectClosed}
                onChange={(e) => setPmExpNote(e.target.value)}
                placeholder="Ghi chú gửi Giám đốc / GĐDA..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
              />

              <button
                type="submit"
                disabled={pmExpBusy || isProjectClosed}
                className="w-full py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {pmExpBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Gửi đề xuất chi ngoài lên Giám đốc / GĐDA</span>
              </button>
            </div>
          </form>

          {/* Danh sách đề xuất chi ngoài của PM */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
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
              <>
              <div className="md:hidden divide-y divide-slate-200">
                {pmSubmittedOutsideExpenses.map((exp) => {
                  const total = calculateExpenseAfterTax(exp);
                  const statusKind = classifyOutsideExpenseStatus(exp);
                  const statusLabel =
                    statusKind === 'REJECTED'
                      ? exp.workflowStatus === 'NEED_MORE_DOCS'
                        ? 'Cần bổ sung'
                        : 'Bị trả lại'
                      : statusKind === 'PAID'
                      ? 'Đã chi'
                      : statusKind === 'APPROVED'
                      ? 'Đã duyệt'
                      : 'Chờ duyệt';
                  return (
                    <div key={`m-${exp.id}`} className="p-3 space-y-1">
                      <p className="text-sm text-slate-500 tabular-nums">{formatDateVN(exp.date)}</p>
                      <p className="text-sm font-bold text-slate-900 break-words">{exp.category}</p>
                      <p className="text-sm text-slate-600 break-words">{exp.description}</p>
                      <p className="text-sm font-bold text-slate-900 tabular-nums">{formatVND(total)}</p>
                      <p className="text-sm font-bold text-slate-700">{statusLabel}</p>
                    </div>
                  );
                })}
              </div>
              <table className="hidden md:table w-full table-fixed border-collapse text-sm">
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
                    const statusKind = classifyOutsideExpenseStatus(exp);
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-slate-600 tabular-nums">
                          {formatDateVN(exp.date)}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-bold text-slate-900 break-words">{exp.category}</p>
                          <p className="text-slate-600 break-words">{exp.description}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                          {formatVND(total)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">
                          <span
                            className={
                              statusKind === 'REJECTED'
                                ? 'text-rose-700'
                                : statusKind === 'PAID' || statusKind === 'APPROVED'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }
                          >
                            {statusKind === 'REJECTED'
                              ? exp.workflowStatus === 'NEED_MORE_DOCS'
                                ? 'Cần bổ sung'
                                : 'Bị trả lại'
                              : statusKind === 'PAID'
                              ? 'Đã chi'
                              : statusKind === 'APPROVED'
                              ? 'Đã duyệt'
                              : 'Chờ duyệt'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </>
            )}
          </div>
        </div>
      )}
      {renderPreviewLightbox()}
    </div>
  );
};
