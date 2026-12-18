import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AiTrainingDocument,
  AiTrainingFieldRule,
  AiTrainingHighlightSpan,
  AiTrainingLanguage,
  AiTrainingProfile,
  AiTrainingSlotKey,
  AiTrainingSpecialSheetSubType,
  AiTrainingTestDataset,
  DirectoryPartner,
  Project,
  UserAccount,
} from '../../types/nikkoh';
import {
  AI_TRAINING_UPDATED_EVENT,
  buildDatasetFromProject,
  deleteAiTrainingProfile,
  detectDocumentLanguage,
  fetchAiTrainingProfilesFromSupabase,
  loadAiTrainingProfiles,
  persistOriginalTrainingFile,
  stripVietnameseDiacritics,
  upsertAiTrainingProfile,
} from '../../services/aiTrainingStore';
import {
  AiTestFillResult,
  exportAiTrainingTestOutput,
  extractTrainingDocumentWithHighlights,
  rescanTrainingDocumentFromStored,
  runAiTrainingFormTest,
  trainAiPartnerPackWithAi,
} from '../../services/contractAiService';
import { loadPartnerKnowledgeBase } from '../../utils/contractWorkflow';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { SmartAiProgress } from '../../utils/aiDocumentParser';

/**
 * Custom IT Circuit-Brain SVG Icon (sắc nét cho thanh HUD PC & đầu trang AI Training)
 */
export const CircuitBrainIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {/* Central neural bus */}
    <path d="M12 4.5v15" />
    {/* Left hemisphere circuit outline */}
    <path d="M12 5.5C10.8 4 8.2 4 7.2 5.6c-1.7.3-2.9 1.8-2.7 3.6-1 .8-1.4 2.2-.9 3.5.4 1.1 1.4 1.9 2.5 2.1.2 1.8 1.7 3.2 3.6 3.2.9 0 1.7-.3 2.3-.9" />
    {/* Right hemisphere circuit outline */}
    <path d="M12 5.5C13.2 4 15.8 4 16.8 5.6c1.7.3 2.9 1.8 2.7 3.6 1 .8 1.4 2.2.9 3.5-.4 1.1-1.4 1.9-2.5 2.1-.2 1.8-1.7 3.2-3.6 3.2-.9 0-1.7-.3-2.3-.9" />
    {/* Printed circuit traces & nodes */}
    <path d="M9.5 8.5H7.2" />
    <path d="M14.5 8.5h2.3" />
    <path d="M12 12H8.5l-1.3 1.3" />
    <path d="M12 12h3.5l1.3 1.3" />
    <path d="M12 15.5h-2.5" />
    <path d="M12 15.5h2.5" />
    <circle cx="7" cy="8.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="17" cy="8.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="6.8" cy="13.7" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="17.2" cy="13.7" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="9.2" cy="15.5" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="14.8" cy="15.5" r="0.85" fill="currentColor" stroke="none" />
  </svg>
);

const PACKAGE_TYPE_QUICK_TAGS = [
  'Fit-out',
  'Cải tạo (Renovation)',
  'Phá dỡ (Demolition)',
  'Cung cấp hàng hóa',
  'Gói thầu cải tạo nhỏ',
  'Thi công M&E / Cơ điện',
];

const UPLOAD_SLOTS: Array<{
  key: AiTrainingSlotKey;
  indexLabel: string;
  title: string;
  hint: string;
  accept: string;
}> = [
  {
    key: 'CONTRACT',
    indexLabel: '01',
    title: 'Hợp đồng Mẫu Hoàn Thiện',
    hint: 'Word (.docx, .rtf), PDF văn bản/scan dấu đỏ — hỗ trợ nạp đồng thời bản Tiếng Việt + Tiếng Anh hoặc 1 file Song ngữ',
    accept: '.docx,.doc,.rtf,.pdf,.png,.jpg,.jpeg',
  },
  {
    key: 'STAGE_1_ADVANCE',
    indexLabel: '02',
    title: 'Giai đoạn 1 — Tạm ứng',
    hint: 'ĐNTT Tạm ứng, Bảo lãnh tạm ứng, Công văn đề nghị (VN / EN / Song ngữ)...',
    accept: '.docx,.doc,.rtf,.xlsx,.xls,.pdf,.png,.jpg,.jpeg',
  },
  {
    key: 'STAGE_2_INTERIM',
    indexLabel: '03',
    title: 'Giai đoạn 2 — Thanh toán theo giai đoạn',
    hint: 'Nghiệm thu khối lượng, Nghiệm thu đợt 70%, ĐNTT Đợt 2 (VN / EN / Song ngữ)...',
    accept: '.docx,.doc,.rtf,.xlsx,.xls,.pdf,.png,.jpg,.jpeg',
  },
  {
    key: 'STAGE_3_SETTLEMENT',
    indexLabel: '04',
    title: 'Giai đoạn 3 — Quyết toán',
    hint: 'Biên bản bàn giao, ĐNTT Quyết toán, Thanh lý Hợp đồng (VN / EN / Song ngữ)...',
    accept: '.docx,.doc,.rtf,.xlsx,.xls,.pdf,.png,.jpg,.jpeg',
  },
  {
    key: 'ADDENDUM',
    indexLabel: '05',
    title: 'Phụ lục Hợp đồng',
    hint: 'Phụ lục phát sinh tăng/giảm, gia hạn tiến độ, điều chỉnh giá...',
    accept: '.docx,.doc,.rtf,.xlsx,.xls,.pdf,.png,.jpg,.jpeg',
  },
  {
    key: 'SPECIAL_SHEETS',
    indexLabel: '06',
    title: 'Biểu mẫu Bảng tính Đặc thù',
    hint: 'Excel (.xlsx, .xls, .csv) — Form BOQ, Form Quyết toán, Form Nghiệm thu giai đoạn',
    accept: '.xlsx,.xls,.csv,.docx,.pdf',
  },
];

const SPECIAL_SHEET_SUBTYPES: Array<{ value: AiTrainingSpecialSheetSubType; label: string }> = [
  { value: 'BOQ', label: 'Form BOQ' },
  { value: 'SETTLEMENT', label: 'Form Quyết toán' },
  { value: 'STAGE_ACCEPTANCE', label: 'Form Nghiệm thu giai đoạn' },
  { value: 'OTHER', label: 'Bảng tính khác' },
];

const LANGUAGE_BADGES: Record<
  AiTrainingLanguage,
  { short: string; label: string; badgeClass: string }
> = {
  VN: {
    short: 'VN',
    label: 'Tiếng Việt (bấm để đổi ngôn ngữ)',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  EN: {
    short: 'EN',
    label: 'Tiếng Anh (bấm để đổi ngôn ngữ)',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-700',
  },
  BILINGUAL: {
    short: 'VN+EN',
    label: 'Song ngữ Việt - Anh (bấm để đổi ngôn ngữ)',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-700',
  },
};

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function inferFileFormatFromName(fileName: string): AiTrainingDocument['fileFormat'] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.rtf')) return 'rtf';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) return 'xlsx';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'other';
}

const STANDARD_FIELD_OPTIONS: Array<{ key: string; label: string; defaultLang?: AiTrainingLanguage }> = [
  { key: 'contractNumber', label: 'Số Hợp đồng', defaultLang: 'BILINGUAL' },
  { key: 'signedDate', label: 'Ngày ký Hợp đồng', defaultLang: 'VN' },
  { key: 'projectName', label: 'Tên dự án / Công trình (VN)', defaultLang: 'VN' },
  { key: 'projectNameEn', label: 'Tên dự án / Công trình (EN)', defaultLang: 'EN' },
  { key: 'projectCode', label: 'Mã dự án', defaultLang: 'BILINGUAL' },
  { key: 'clientName', label: 'Tên CĐT / Tổng thầu (VN)', defaultLang: 'VN' },
  { key: 'clientNameEn', label: 'Tên CĐT / Tổng thầu (EN)', defaultLang: 'EN' },
  { key: 'clientTaxCode', label: 'Mã số thuế', defaultLang: 'BILINGUAL' },
  { key: 'clientAddress', label: 'Địa chỉ đối tác (VN)', defaultLang: 'VN' },
  { key: 'clientAddressEn', label: 'Địa chỉ đối tác (EN)', defaultLang: 'EN' },
  { key: 'clientRepresentative', label: 'Người đại diện ký (VN)', defaultLang: 'VN' },
  { key: 'clientRepresentativeEn', label: 'Người đại diện ký (EN)', defaultLang: 'EN' },
  { key: 'signatoryTitle', label: 'Chức vụ người ký (VN)', defaultLang: 'VN' },
  { key: 'signatoryTitleEn', label: 'Chức vụ người ký (EN)', defaultLang: 'EN' },
  { key: 'clientBankAccount', label: 'Số tài khoản ngân hàng', defaultLang: 'BILINGUAL' },
  { key: 'clientBankName', label: 'Tên Ngân hàng', defaultLang: 'VN' },
  { key: 'contractValue', label: 'Tổng giá trị Hợp đồng', defaultLang: 'BILINGUAL' },
  { key: 'contractValueWords', label: 'Số tiền bằng chữ (VN)', defaultLang: 'VN' },
  { key: 'contractValueWordsEn', label: 'Số tiền bằng chữ (EN)', defaultLang: 'EN' },
  { key: 'vatPercent', label: 'Thuế suất VAT (%)', defaultLang: 'BILINGUAL' },
  { key: 'advanceAmount', label: 'Giá trị Đợt 1 (Tạm ứng)', defaultLang: 'BILINGUAL' },
  { key: 'stage2Amount', label: 'Giá trị Đợt 2 (Theo tiến độ)', defaultLang: 'BILINGUAL' },
  { key: 'settlementValue', label: 'Tổng giá trị Quyết toán', defaultLang: 'BILINGUAL' },
  { key: 'variationAmount', label: 'Giá trị Phát sinh', defaultLang: 'BILINGUAL' },
  { key: 'warrantyRetentionAmount', label: 'Tiền giữ lại bảo hành', defaultLang: 'BILINGUAL' },
  { key: 'constructionStartDate', label: 'Ngày bắt đầu thi công', defaultLang: 'VN' },
  { key: 'constructionEndDate', label: 'Ngày hoàn thành / Bàn giao', defaultLang: 'VN' },
];

const SLOT_SHORT_LABELS: Record<AiTrainingSlotKey, string> = {
  CONTRACT: 'HĐ',
  STAGE_1_ADVANCE: 'GĐ1',
  STAGE_2_INTERIM: 'GĐ2',
  STAGE_3_SETTLEMENT: 'GĐ3',
  ADDENDUM: 'PL',
  SPECIAL_SHEETS: 'BOQ/QT',
};

function createEmptyProfile(actorName: string): AiTrainingProfile {
  const now = new Date().toISOString();
  return {
    id: `ait-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    partnerName: '',
    partnerType: 'CLIENT',
    packageType: 'Fit-out',
    status: 'DRAFT',
    documents: [],
    fieldRules: [],
    missingHighlightAlerts: [],
    boqColumnSchema: [],
    createdAt: now,
    updatedAt: now,
    updatedByName: actorName,
  };
}

function buildSimulatedTestDataset(profile: AiTrainingProfile): AiTrainingTestDataset {
  const partnerLabel = profile.partnerName.trim() || 'Công ty TNHH Đối Tác Mẫu Việt Nam';
  const partnerLabelEn =
    profile.partnerLegal?.companyNameEn ||
    stripVietnameseDiacritics(profile.partnerLegal?.companyName || partnerLabel);
  const pkgLabel = profile.packageType.trim() || 'Fit-out';
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const endObj = new Date(today.getTime() + 45 * 24 * 60 * 60 * 1000);
  const endIso = endObj.toISOString().slice(0, 10);
  const contractVal = 1_650_000_000;
  const variationVal = 145_000_000;
  const settlementVal = contractVal + variationVal;
  const repVn = profile.partnerLegal?.representative || 'Ông Nguyễn Minh Quân';
  const repEn = `Mr. ${stripVietnameseDiacritics(repVn.replace(/^(Ông|Bà)\s+/i, ''))}`;

  return {
    projectName: `Dự án ${pkgLabel} — ${partnerLabel} (Chi nhánh Q.1)`,
    projectNameEn: `${stripVietnameseDiacritics(pkgLabel)} Project — ${partnerLabelEn} (District 1 Branch)`,
    projectCode: `NK-${yyyy}-${mm}08`,
    contractNumber: `08/${yyyy}/HĐTC-NIKKOH`,
    signedDate: `${yyyy}-${mm}-${dd}`,
    clientName: profile.partnerLegal?.companyName || partnerLabel,
    clientNameEn: partnerLabelEn,
    clientTaxCode: profile.partnerLegal?.taxCode || '0316889922',
    clientAddress:
      profile.partnerLegal?.address || 'Tầng 12, Tòa nhà Saigon Centre, 65 Lê Lợi, Quận 1, TP.HCM',
    clientAddressEn:
      profile.partnerLegal?.addressEn ||
      '12th Floor, Saigon Centre Tower, 65 Le Loi Street, District 1, Ho Chi Minh City, Vietnam',
    clientRepresentative: repVn,
    clientRepresentativeEn: repEn,
    clientBankAccount: profile.partnerLegal?.bankAccount || '19036888999018',
    clientBankName: profile.partnerLegal?.bankName || 'Ngân hàng TMCP Kỹ Thương Việt Nam (Techcombank)',
    clientBankNameEn: 'Vietnam Technological and Commercial Joint Stock Bank (Techcombank)',
    contractValue: contractVal,
    vatPercent: 8,
    advanceAmount: Math.round(contractVal * 0.3),
    stage2Amount: Math.round(contractVal * 0.4),
    settlementValue: settlementVal,
    variationAmount: variationVal,
    warrantyRetentionAmount: Math.round(settlementVal * 0.05),
    signatoryName: repVn,
    signatoryNameEn: repEn,
    signatoryTitle: profile.partnerLegal?.title || 'Giám đốc Dự án',
    signatoryTitleEn: profile.partnerLegal?.titleEn || 'Project Director',
    constructionStartDate: `${yyyy}-${mm}-${dd}`,
    constructionEndDate: endIso,
  };
}

interface AiTrainingTabProps {
  currentUser: UserAccount;
  projects: Project[];
  partnerDirectory?: DirectoryPartner[];
  onClose?: () => void;
}

export const AiTrainingTab: React.FC<AiTrainingTabProps> = ({
  currentUser,
  projects,
  partnerDirectory = [],
  onClose,
}) => {
  const isAuthorized =
    currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT';

  const [profiles, setProfiles] = useState<AiTrainingProfile[]>(() => loadAiTrainingProfiles());
  const [activeProfile, setActiveProfile] = useState<AiTrainingProfile>(() => {
    const existing = loadAiTrainingProfiles();
    return existing[0] ?? createEmptyProfile(currentUser.name);
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [showPartnerSuggestions, setShowPartnerSuggestions] = useState(false);
  const [specialSheetSubType, setSpecialSheetSubType] =
    useState<AiTrainingSpecialSheetSubType>('BOQ');

  // Upload & AI progress states
  const [uploadingSlot, setUploadingSlot] = useState<AiTrainingSlotKey | null>(null);
  const [uploadProgress, setUploadProgress] = useState<SmartAiProgress | null>(null);
  const [rescanningDocId, setRescanningDocId] = useState<string | null>(null);
  const [trainingBusy, setTrainingBusy] = useState(false);
  const [trainingProgress, setTrainingProgress] = useState<SmartAiProgress | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Confirm delete inline state
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // Quick preview of a Col 2 document
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  // Add manual rule inline state + language filter
  const [showAddRuleRow, setShowAddRuleRow] = useState(false);
  const [newRuleKey, setNewRuleKey] = useState('contractNumber');
  const [newRuleLabel, setNewRuleLabel] = useState('Số Hợp đồng');
  const [newRuleSample, setNewRuleSample] = useState('');
  const [newRuleLanguage, setNewRuleLanguage] = useState<AiTrainingLanguage>('BILINGUAL');
  const [ruleLangFilter, setRuleLangFilter] = useState<'ALL' | AiTrainingLanguage>('ALL');

  // Keep a ref synced with activeProfile to avoid stale closures during multi-file async uploads
  const activeProfileRef = useRef<AiTrainingProfile>(activeProfile);
  useEffect(() => {
    activeProfileRef.current = activeProfile;
  }, [activeProfile]);

  // Column 3: Live Testing states
  const [testMode, setTestMode] = useState<'FROM_SAMPLE' | 'UPLOADED_BLANK'>('FROM_SAMPLE');
  const [selectedSampleDocId, setSelectedSampleDocId] = useState<string>('');
  const [uploadedBlankFile, setUploadedBlankFile] = useState<{
    fileName: string;
    extractedText: string;
    rawBuffer: ArrayBuffer;
  } | null>(null);
  const [uploadingBlankFile, setUploadingBlankFile] = useState(false);
  const [testDataset, setTestDataset] = useState<AiTrainingTestDataset>(() =>
    buildSimulatedTestDataset(activeProfile)
  );
  const [showDatasetEditor, setShowDatasetEditor] = useState(false);
  const [testingBusy, setTestingBusy] = useState(false);
  const [testProgress, setTestProgress] = useState<SmartAiProgress | null>(null);
  const [testResult, setTestResult] = useState<AiTestFillResult | null>(null);
  const [testPreviewTab, setTestPreviewTab] = useState<'FILLED' | 'BLANK'>('FILLED');
  const [exportingType, setExportingType] = useState<'ORIGINAL' | 'PDF' | null>(null);

  const blankFileInputRef = useRef<HTMLInputElement>(null);

  // Sync from Supabase on mount
  useEffect(() => {
    if (!isAuthorized) return;
    let cancelled = false;
    setSyncingCloud(true);
    fetchAiTrainingProfilesFromSupabase()
      .then((list) => {
        if (cancelled) return;
        setProfiles(list);
        if (list.length > 0) {
          setActiveProfile((prev) => {
            const updatedSame = list.find((p) => p.id === prev.id);
            if (updatedSame) return updatedSame;
            if (!prev.partnerName && prev.documents.length === 0) return list[0];
            return prev;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setSyncingCloud(false);
      });

    const handleExternalUpdate = () => {
      setProfiles(loadAiTrainingProfiles());
    };
    window.addEventListener(AI_TRAINING_UPDATED_EVENT, handleExternalUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(AI_TRAINING_UPDATED_EVENT, handleExternalUpdate);
    };
  }, [isAuthorized]);

  // Keep selected sample doc aligned with activeProfile documents
  useEffect(() => {
    const docs = activeProfile.documents ?? [];
    if (docs.length === 0) {
      setSelectedSampleDocId('');
      return;
    }
    if (!docs.some((d) => d.id === selectedSampleDocId)) {
      const preferred =
        docs.find((d) => d.slot !== 'CONTRACT') || docs[0];
      setSelectedSampleDocId(preferred.id);
    }
  }, [activeProfile.documents, selectedSampleDocId]);

  // Autocomplete suggestions for Partner Name from existing projects, partner directory & KB
  const partnerSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      if (p.client && p.client.trim()) set.add(p.client.trim());
    }
    for (const d of partnerDirectory) {
      if (d.name && d.name.trim()) set.add(d.name.trim());
    }
    for (const kb of loadPartnerKnowledgeBase()) {
      if (kb.partnerName && kb.partnerName.trim()) set.add(kb.partnerName.trim());
    }
    for (const tp of profiles) {
      if (tp.partnerName && tp.partnerName.trim()) set.add(tp.partnerName.trim());
    }
    const q = activeProfile.partnerName.trim().toLowerCase();
    return Array.from(set)
      .filter((name) => !q || name.toLowerCase().includes(q))
      .sort((a, b) => a.localeCompare(b, 'vi'))
      .slice(0, 12);
  }, [projects, partnerDirectory, profiles, activeProfile.partnerName]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        p.partnerName.toLowerCase().includes(q) ||
        p.packageType.toLowerCase().includes(q)
    );
  }, [profiles, searchQuery]);

  const pendingMissingAlerts = useMemo(
    () => (activeProfile.missingHighlightAlerts ?? []).filter((a) => !a.confirmed),
    [activeProfile.missingHighlightAlerts]
  );

  const totalHighlightCount = useMemo(
    () =>
      (activeProfile.documents ?? []).reduce(
        (sum, d) => sum + (d.detectedHighlights?.length ?? 0),
        0
      ),
    [activeProfile.documents]
  );

  const persistProfile = async (
    next: AiTrainingProfile,
    successText?: string
  ): Promise<void> => {
    setSavingProfile(true);
    activeProfileRef.current = next;
    setActiveProfile(next);
    try {
      const res = await upsertAiTrainingProfile({
        ...next,
        updatedByName: currentUser.name,
      });
      setProfiles(loadAiTrainingProfiles());
      if (successText) {
        setStatusNotice({
          type: 'success',
          text: res.syncedToCloud
            ? `${successText} (đã đồng bộ Supabase).`
            : `${successText} (đã lưu cục bộ).`,
        });
      }
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi khi lưu bộ mẫu AI Training.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSelectProfile = (p: AiTrainingProfile) => {
    activeProfileRef.current = p;
    setActiveProfile(p);
    setTestResult(null);
    setPreviewDocId(null);
    setPendingDeleteId(null);
    setTestDataset(buildSimulatedTestDataset(p));
    setStatusNotice(null);
  };

  const handleCreateNewProfile = () => {
    const fresh = createEmptyProfile(currentUser.name);
    activeProfileRef.current = fresh;
    setActiveProfile(fresh);
    setTestResult(null);
    setPreviewDocId(null);
    setPendingDeleteId(null);
    setTestDataset(buildSimulatedTestDataset(fresh));
    setStatusNotice({
      type: 'info',
      text: 'Đã khởi tạo bộ mẫu mới — nhập tên Đối tác & Thể loại gói thầu để bắt đầu.',
    });
  };

  const handleDeleteProfile = async (profileId: string) => {
    await deleteAiTrainingProfile(profileId);
    const remaining = loadAiTrainingProfiles();
    setProfiles(remaining);
    setPendingDeleteId(null);
    if (activeProfile.id === profileId) {
      const fallback = remaining[0] ?? createEmptyProfile(currentUser.name);
      activeProfileRef.current = fallback;
      setActiveProfile(fallback);
      setTestResult(null);
    }
    setStatusNotice({ type: 'info', text: 'Đã xóa bộ mẫu khỏi thư viện AI Training.' });
  };

  const handleManualSync = async () => {
    setSyncingCloud(true);
    try {
      const list = await fetchAiTrainingProfilesFromSupabase();
      setProfiles(list);
      setStatusNotice({
        type: 'success',
        text: `Đã đồng bộ ${list.length} bộ mẫu từ Supabase.`,
      });
    } finally {
      setSyncingCloud(false);
    }
  };

  // Upload files into any of the 6 structured zones in Column 2
  // CRITICAL: Immediately add & display every selected file in the list FIRST;
  // NEVER drop a file if downstream AI scanning fails.
  const handleUploadFilesToSlot = async (
    slot: AiTrainingSlotKey,
    fileList: FileList | null
  ) => {
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const nowIso = new Date().toISOString();
    const baseProfile = activeProfileRef.current;

    // Step 1: Create & immediately mount all selected files in the UI + header counter
    const stagedPairs: Array<{ file: File; stub: AiTrainingDocument }> = files.map((file, i) => {
      const docId = `doc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      const stub: AiTrainingDocument = {
        id: docId,
        slot,
        subType: slot === 'SPECIAL_SHEETS' ? specialSheetSubType : undefined,
        fileName: file.name,
        fileFormat: inferFileFormatFromName(file.name),
        mimeType: file.type || undefined,
        fileSize: file.size,
        language: detectDocumentLanguage(file.name, ''),
        parseStatus: 'PARSING',
        extractedText: '',
        detectedHighlights: [],
        uploadedAt: nowIso,
        uploadedByName: currentUser.name,
      };
      return { file, stub };
    });

    const immediateProfile: AiTrainingProfile = {
      ...baseProfile,
      documents: [...(baseProfile.documents ?? []), ...stagedPairs.map((p) => p.stub)],
    };
    activeProfileRef.current = immediateProfile;
    setActiveProfile(immediateProfile);
    // Persist immediately so header count & file list are safely stored even before AI finishes
    void upsertAiTrainingProfile({
      ...immediateProfile,
      updatedByName: currentUser.name,
    }).then(() => setProfiles(loadAiTrainingProfiles()));

    setUploadingSlot(slot);
    setStatusNotice(
      !baseProfile.partnerName.trim()
        ? {
            type: 'info',
            text: `Đã thêm ngay ${files.length} tệp vào danh sách (đang quét AI...). Nhớ điền tên Đối tác ở Cột 1 trước khi chốt bộ mẫu.`,
          }
        : null
    );

    let readyCount = 0;
    let totalHlFound = 0;
    const scanErrors: string[] = [];

    // Step 2: Persist raw binary buffer first, then run AI extraction per file.
    // On AI failure, KEEP the file in the list with parseStatus = 'NEEDS_RESCAN'.
    for (let i = 0; i < stagedPairs.length; i++) {
      const { file, stub } = stagedPairs[i];
      setUploadProgress({
        stage: 'extracting',
        message: `(${i + 1}/${stagedPairs.length}) Đang lưu gốc & quét AI: ${file.name}...`,
        percent: Math.round(((i + 0.25) / stagedPairs.length) * 100),
      });

      const storedMeta = await persistOriginalTrainingFile(
        stub.id,
        file,
        activeProfileRef.current.id
      );

      // Attach persisted binary metadata immediately so rescan works even if extraction fails
      const withStoredProfile: AiTrainingProfile = {
        ...activeProfileRef.current,
        documents: (activeProfileRef.current.documents ?? []).map((d) =>
          d.id === stub.id
            ? {
                ...d,
                fileUrl: storedMeta.fileUrl,
                originalFileBase64: storedMeta.originalFileBase64,
              }
            : d
        ),
      };
      activeProfileRef.current = withStoredProfile;
      setActiveProfile(withStoredProfile);

      const extractRes = await extractTrainingDocumentWithHighlights({
        file,
        slot,
        docId: stub.id,
        subType: stub.subType,
        onProgress: (p) => setUploadProgress(p),
      });

      if (extractRes.ok) {
        readyCount += 1;
        totalHlFound += extractRes.detectedHighlights.length;
        const current = activeProfileRef.current;
        const nextCols = [
          ...(current.boqColumnSchema ?? []),
          ...(extractRes.columnRules ?? []),
        ];
        const updatedProfile: AiTrainingProfile = {
          ...current,
          documents: (current.documents ?? []).map((d) =>
            d.id === stub.id
              ? {
                  ...d,
                  fileFormat: extractRes.fileFormat,
                  fileUrl: storedMeta.fileUrl,
                  originalFileBase64: storedMeta.originalFileBase64,
                  extractedText: extractRes.extractedText,
                  detectedHighlights: extractRes.detectedHighlights,
                  columnRules: extractRes.columnRules,
                  language: extractRes.language,
                  parseStatus: 'READY',
                  parseError: undefined,
                }
              : d
          ),
          boqColumnSchema: nextCols,
        };
        activeProfileRef.current = updatedProfile;
        setActiveProfile(updatedProfile);
      } else {
        const errMsg =
          extractRes.error || `AI tạm bận khi đọc "${file.name}" — tệp vẫn được giữ an toàn.`;
        scanErrors.push(`${file.name}: ${errMsg}`);
        const current = activeProfileRef.current;
        const keptWithRetryProfile: AiTrainingProfile = {
          ...current,
          documents: (current.documents ?? []).map((d) =>
            d.id === stub.id
              ? {
                  ...d,
                  fileUrl: storedMeta.fileUrl,
                  originalFileBase64: storedMeta.originalFileBase64,
                  parseStatus: 'NEEDS_RESCAN',
                  parseError: errMsg,
                }
              : d
          ),
        };
        activeProfileRef.current = keptWithRetryProfile;
        setActiveProfile(keptWithRetryProfile);
      }

      // Nếu tệp vừa gọi AI (PDF/Ảnh) và vẫn còn tệp kế tiếp -> nghỉ 1.5s để không dồn request gây 429
      const isBinaryAiFile =
        extractRes.fileFormat === 'pdf' ||
        /\.(pdf|png|jpe?g|webp|gif|heic|heif)$/i.test(file.name);
      if (isBinaryAiFile && i < stagedPairs.length - 1) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    setUploadingSlot(null);
    setUploadProgress(null);

    await persistProfile(activeProfileRef.current);

    if (scanErrors.length === 0) {
      setStatusNotice({
        type: 'success',
        text: `Đã nạp & quét xong ${readyCount} tệp (nhận diện ${totalHlFound} vùng Highlight).`,
      });
    } else if (readyCount > 0) {
      setStatusNotice({
        type: 'info',
        text: `Đã lưu an toàn cả ${stagedPairs.length} tệp (${readyCount} tệp quét xong, ${scanErrors.length} tệp chờ quét lại — bấm "Quét lại" hoặc "Quét & Huấn luyện AI" mà không cần tải lại file).`,
      });
    } else {
      setStatusNotice({
        type: 'error',
        text: `Đã lưu an toàn ${stagedPairs.length} tệp vào danh sách (chưa quét AI được do máy chủ bận). Bấm "Quét lại" trên tệp hoặc "Quét & Huấn luyện AI" bất cứ lúc nào — ${scanErrors[0]}`,
      });
    }
  };

  // Rescan a single already-uploaded file directly from stored buffer/URL (no re-upload needed)
  const handleRescanSingleDoc = async (doc: AiTrainingDocument) => {
    setRescanningDocId(doc.id);
    setStatusNotice(null);
    const markingProfile: AiTrainingProfile = {
      ...activeProfileRef.current,
      documents: (activeProfileRef.current.documents ?? []).map((d) =>
        d.id === doc.id ? { ...d, parseStatus: 'PARSING', parseError: undefined } : d
      ),
    };
    activeProfileRef.current = markingProfile;
    setActiveProfile(markingProfile);

    try {
      const res = await rescanTrainingDocumentFromStored(doc, (p) => setUploadProgress(p));
      if (res.ok) {
        const current = activeProfileRef.current;
        const nextCols = [
          ...(current.boqColumnSchema ?? []),
          ...(res.columnRules ?? []),
        ];
        const nextProfile: AiTrainingProfile = {
          ...current,
          documents: (current.documents ?? []).map((d) =>
            d.id === doc.id
              ? {
                  ...d,
                  fileFormat: res.fileFormat,
                  extractedText: res.extractedText,
                  detectedHighlights: res.detectedHighlights,
                  columnRules: res.columnRules,
                  language: res.language,
                  parseStatus: 'READY',
                  parseError: undefined,
                }
              : d
          ),
          boqColumnSchema: nextCols,
        };
        await persistProfile(
          nextProfile,
          `Đã quét lại thành công "${doc.fileName}" (${res.detectedHighlights.length} vùng Highlight)`
        );
      } else {
        const errMsg = res.error || 'Chưa quét được tệp — vui lòng thử lại sau vài giây.';
        const keptProfile: AiTrainingProfile = {
          ...activeProfileRef.current,
          documents: (activeProfileRef.current.documents ?? []).map((d) =>
            d.id === doc.id
              ? { ...d, parseStatus: 'NEEDS_RESCAN', parseError: errMsg }
              : d
          ),
        };
        await persistProfile(keptProfile);
        setStatusNotice({
          type: 'error',
          text: `Tệp "${doc.fileName}" vẫn được giữ an toàn trong danh sách: ${errMsg}`,
        });
      }
    } finally {
      setRescanningDocId(null);
      setUploadProgress(null);
    }
  };

  // Quick 1-click language cycle (VN -> EN -> VN+EN) per uploaded file
  const handleCycleDocLanguage = async (docId: string) => {
    const order: AiTrainingLanguage[] = ['VN', 'EN', 'BILINGUAL'];
    const current = activeProfileRef.current;
    const nextProfile: AiTrainingProfile = {
      ...current,
      documents: (current.documents ?? []).map((d) => {
        if (d.id !== docId) return d;
        const currLang: AiTrainingLanguage = d.language || 'VN';
        const nextLang = order[(order.indexOf(currLang) + 1) % order.length];
        return { ...d, language: nextLang };
      }),
    };
    await persistProfile(nextProfile);
  };

  const handleRemoveDoc = async (docId: string) => {
    const current = activeProfileRef.current;
    const nextDocs = (current.documents ?? []).filter((d) => d.id !== docId);
    const nextAlerts = (current.missingHighlightAlerts ?? []).filter(
      (a) => a.sourceDocId !== docId
    );
    if (previewDocId === docId) setPreviewDocId(null);
    await persistProfile(
      {
        ...current,
        documents: nextDocs,
        missingHighlightAlerts: nextAlerts,
      },
      'Đã gỡ tệp mẫu'
    );
  };

  // Run full-pack AI training + auto-rescan any pending/failed docs + bilingual cross-check
  const handleRunFullAiTraining = async () => {
    const base = activeProfileRef.current;
    if (!base.partnerName.trim()) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng nhập tên Chủ đầu tư / Tổng thầu ở Cột 1.',
      });
      return;
    }
    if ((base.documents ?? []).length === 0) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng tải ít nhất 1 tệp (Hợp đồng hoặc Form biểu) trước khi chạy AI học.',
      });
      return;
    }

    setTrainingBusy(true);
    setStatusNotice(null);

    try {
      let workingProfile = activeProfileRef.current;

      // Step 1: Automatically re-scan any docs still marked NEEDS_RESCAN or lacking extractedText
      const docsNeedingScan = (workingProfile.documents ?? []).filter(
        (d) => d.parseStatus === 'NEEDS_RESCAN' || !d.extractedText.trim()
      );
      if (docsNeedingScan.length > 0) {
        for (let i = 0; i < docsNeedingScan.length; i++) {
          const target = docsNeedingScan[i];
          setTrainingProgress({
            stage: 'extracting',
            message: `Đang tự động quét lại tệp (${i + 1}/${docsNeedingScan.length}): ${target.fileName}...`,
            percent: Math.round(((i + 0.5) / (docsNeedingScan.length + 1)) * 40),
          });
          const rescan = await rescanTrainingDocumentFromStored(target, (p) =>
            setTrainingProgress({
              ...p,
              percent: Math.min(42, Math.round((p.percent ?? 20) * 0.4)),
            })
          );
          if (rescan.ok) {
            workingProfile = {
              ...workingProfile,
              documents: workingProfile.documents.map((d) =>
                d.id === target.id
                  ? {
                      ...d,
                      fileFormat: rescan.fileFormat,
                      extractedText: rescan.extractedText,
                      detectedHighlights: rescan.detectedHighlights,
                      columnRules: rescan.columnRules,
                      language: rescan.language,
                      parseStatus: 'READY',
                      parseError: undefined,
                    }
                  : d
              ),
              boqColumnSchema: [
                ...(workingProfile.boqColumnSchema ?? []),
                ...(rescan.columnRules ?? []),
              ],
            };
          } else {
            workingProfile = {
              ...workingProfile,
              documents: workingProfile.documents.map((d) =>
                d.id === target.id
                  ? {
                      ...d,
                      parseStatus: 'NEEDS_RESCAN',
                      parseError: rescan.error || 'Chưa quét được văn bản.',
                    }
                  : d
              ),
            };
          }
          activeProfileRef.current = workingProfile;
          setActiveProfile(workingProfile);

          const isBinaryAiTarget =
            rescan.fileFormat === 'pdf' ||
            /\.(pdf|png|jpe?g|webp|gif|heic|heif)$/i.test(target.fileName);
          if (isBinaryAiTarget) {
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
      }

      const readyDocs = (workingProfile.documents ?? []).filter(
        (d) => d.extractedText.trim().length > 0
      );
      if (readyDocs.length === 0) {
        await persistProfile(workingProfile);
        setStatusNotice({
          type: 'error',
          text: 'Các tệp vẫn được giữ an toàn trong danh sách nhưng máy chủ AI đang quá tải nên chưa đọc được nội dung. Vui lòng bấm "Quét & Huấn luyện AI" lại sau vài giây.',
        });
        return;
      }

      setTrainingProgress({
        stage: 'analyzing',
        message: 'AI đang đọc toàn bộ 100% văn bản (VN & EN), đối chiếu chéo & soi highlight bị thiếu...',
        percent: 50,
      });

      const res = await trainAiPartnerPackWithAi(workingProfile, (p) =>
        setTrainingProgress({
          ...p,
          percent: Math.max(50, p.percent ?? 50),
        })
      );
      if (!res.ok || !res.data) {
        await persistProfile(workingProfile);
        setStatusNotice({
          type: 'error',
          text: res.error || 'Quá trình huấn luyện AI thất bại (các tệp mẫu vẫn được giữ an toàn).',
        });
        return;
      }

      const nextProfile: AiTrainingProfile = {
        ...workingProfile,
        fieldRules: res.data.fieldRules,
        missingHighlightAlerts: res.data.missingHighlightAlerts,
        boqColumnSchema: res.data.boqColumnSchema,
        partnerLegal: res.data.partnerLegal ?? workingProfile.partnerLegal,
        learnedSummary: res.data.learnedSummary,
        lastScannedAt: new Date().toISOString(),
      };
      setTestDataset(buildSimulatedTestDataset(nextProfile));
      await persistProfile(
        nextProfile,
        `AI đã học ${res.data.fieldRules.length} quy tắc & phát hiện ${res.data.missingHighlightAlerts.length} vị trí highlight thiếu`
      );
    } finally {
      setTrainingBusy(false);
      setTrainingProgress(null);
    }
  };

  // Confirm one missing-highlight alert -> promote to fieldRules & document highlights
  const handleConfirmMissingAlert = async (alert: AiTrainingHighlightSpan) => {
    const nextAlerts = (activeProfile.missingHighlightAlerts ?? []).map((a) =>
      a.id === alert.id ? { ...a, confirmed: true } : a
    );
    const alreadyExists = (activeProfile.fieldRules ?? []).some(
      (r) =>
        r.sampleValue.trim().toLowerCase() === alert.text.trim().toLowerCase() &&
        (r.language || 'VN') === (alert.language || 'VN')
    );
    const nextRules: AiTrainingFieldRule[] = alreadyExists
      ? activeProfile.fieldRules
      : [
          {
            id: `rule-miss-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            fieldKey: alert.fieldKey || 'customField',
            fieldLabel: alert.fieldLabel || 'Thông tin động bổ sung',
            sampleValue: alert.text.trim(),
            mappedAcrossSlots: [alert.slot],
            language: alert.language || 'VN',
            sourceType: 'AI_DETECTED_MISSING',
            confirmed: true,
            note: alert.reason || `Bổ sung từ cảnh báo highlight thiếu trên ${alert.sourceDocName}`,
          },
          ...(activeProfile.fieldRules ?? []),
        ];

    const nextDocs = (activeProfile.documents ?? []).map((d) =>
      d.id === alert.sourceDocId
        ? {
            ...d,
            detectedHighlights: [
              ...(d.detectedHighlights ?? []),
              { ...alert, confirmed: true },
            ],
          }
        : d
    );

    await persistProfile(
      {
        ...activeProfile,
        documents: nextDocs,
        fieldRules: nextRules,
        missingHighlightAlerts: nextAlerts,
      },
      `Đã bổ sung "${alert.fieldLabel || alert.text}" vào bộ quy tắc AI`
    );
  };

  const handleConfirmAllMissingAlerts = async () => {
    if (pendingMissingAlerts.length === 0) return;
    const existingSamples = new Set(
      (activeProfile.fieldRules ?? []).map(
        (r) => `${r.language || 'VN'}::${r.sampleValue.trim().toLowerCase()}`
      )
    );
    const addedRules: AiTrainingFieldRule[] = [];
    for (const alert of pendingMissingAlerts) {
      const sample = alert.text.trim();
      const lang = alert.language || 'VN';
      const dedupKey = `${lang}::${sample.toLowerCase()}`;
      if (!sample || existingSamples.has(dedupKey)) continue;
      existingSamples.add(dedupKey);
      addedRules.push({
        id: `rule-miss-${Date.now()}-${addedRules.length}`,
        fieldKey: alert.fieldKey || 'customField',
        fieldLabel: alert.fieldLabel || 'Thông tin động bổ sung',
        sampleValue: sample,
        mappedAcrossSlots: [alert.slot],
        language: lang,
        sourceType: 'AI_DETECTED_MISSING',
        confirmed: true,
        note: alert.reason,
      });
    }

    const nextAlerts = (activeProfile.missingHighlightAlerts ?? []).map((a) => ({
      ...a,
      confirmed: true,
    }));

    const alertsByDoc = new Map<string, AiTrainingHighlightSpan[]>();
    for (const a of pendingMissingAlerts) {
      const arr = alertsByDoc.get(a.sourceDocId) ?? [];
      arr.push({ ...a, confirmed: true });
      alertsByDoc.set(a.sourceDocId, arr);
    }

    const nextDocs = (activeProfile.documents ?? []).map((d) => {
      const extras = alertsByDoc.get(d.id);
      if (!extras) return d;
      return {
        ...d,
        detectedHighlights: [...(d.detectedHighlights ?? []), ...extras],
      };
    });

    await persistProfile(
      {
        ...activeProfile,
        documents: nextDocs,
        fieldRules: [...addedRules, ...(activeProfile.fieldRules ?? [])],
        missingHighlightAlerts: nextAlerts,
      },
      `Đã xác nhận bổ sung toàn bộ ${addedRules.length} vùng highlight thiếu`
    );
  };

  const handleDismissMissingAlert = async (alertId: string) => {
    const nextAlerts = (activeProfile.missingHighlightAlerts ?? []).filter(
      (a) => a.id !== alertId
    );
    await persistProfile({
      ...activeProfile,
      missingHighlightAlerts: nextAlerts,
    });
  };

  const handleToggleRuleConfirmed = async (ruleId: string) => {
    const nextRules = (activeProfile.fieldRules ?? []).map((r) =>
      r.id === ruleId ? { ...r, confirmed: !r.confirmed } : r
    );
    await persistProfile({ ...activeProfile, fieldRules: nextRules });
  };

  const handleDeleteRule = async (ruleId: string) => {
    const nextRules = (activeProfile.fieldRules ?? []).filter((r) => r.id !== ruleId);
    await persistProfile({ ...activeProfile, fieldRules: nextRules });
  };

  const handleAddManualRule = async () => {
    if (!newRuleSample.trim()) return;
    const rule: AiTrainingFieldRule = {
      id: `rule-man-${Date.now()}`,
      fieldKey: newRuleKey,
      fieldLabel: newRuleLabel.trim() || newRuleKey,
      sampleValue: newRuleSample.trim(),
      mappedAcrossSlots: ['CONTRACT', 'STAGE_1_ADVANCE', 'STAGE_2_INTERIM', 'STAGE_3_SETTLEMENT'],
      language: newRuleLanguage,
      sourceType: 'MANUAL',
      confirmed: true,
      note: `Thêm thủ công bởi ${currentUser.name}`,
    };
    setNewRuleSample('');
    setShowAddRuleRow(false);
    await persistProfile(
      {
        ...activeProfile,
        fieldRules: [rule, ...(activeProfile.fieldRules ?? [])],
      },
      'Đã thêm quy tắc ánh xạ thủ công'
    );
  };

  // Column 3: Upload a fresh blank partner form for Mode 2 testing
  const handleUploadBlankTestForm = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setUploadingBlankFile(true);
    setStatusNotice(null);
    try {
      const rawBuffer = await file.arrayBuffer();
      const res = await extractTrainingDocumentWithHighlights({
        file,
        slot: 'STAGE_1_ADVANCE',
        docId: `test-blank-${Date.now()}`,
      });
      if (!res.ok) {
        setStatusNotice({
          type: 'error',
          text: res.error || `Không thể đọc form trống "${file.name}".`,
        });
        return;
      }
      setUploadedBlankFile({
        fileName: file.name,
        extractedText: res.extractedText,
        rawBuffer,
      });
      setTestResult(null);
      setStatusNotice({
        type: 'info',
        text: `Đã nạp form trống "${file.name}" — bấm "Chạy AI Điền Thử" để kiểm thử.`,
      });
    } finally {
      setUploadingBlankFile(false);
    }
  };

  // Column 3: Run Live AI Test Fill
  const handleRunLiveTest = async () => {
    const sampleDoc = (activeProfile.documents ?? []).find(
      (d) => d.id === selectedSampleDocId
    );
    if (testMode === 'FROM_SAMPLE' && !sampleDoc) {
      setStatusNotice({
        type: 'error',
        text: 'Chưa có tệp mẫu nào ở Cột 2 để tạo form trống kiểm thử.',
      });
      return;
    }
    if (testMode === 'UPLOADED_BLANK' && !uploadedBlankFile) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng tải lên 1 tệp form trống của đối tác ở Chế độ 2.',
      });
      return;
    }

    setTestingBusy(true);
    setStatusNotice(null);
    setTestProgress({
      stage: 'analyzing',
      message: 'AI đang đối chiếu bộ quy tắc và điền thử dữ liệu dự án mới...',
      percent: 35,
    });

    try {
      const res = await runAiTrainingFormTest({
        profile: activeProfile,
        mode: testMode,
        sampleDoc,
        uploadedBlankText: uploadedBlankFile?.extractedText,
        uploadedBlankFileName: uploadedBlankFile?.fileName,
        dataset: testDataset,
        onProgress: (p) => setTestProgress(p),
      });
      if (!res.ok || !res.data) {
        setStatusNotice({
          type: 'error',
          text: res.error || 'Chưa thể hoàn tất điền thử form.',
        });
        return;
      }
      setTestResult(res.data);
      setTestPreviewTab('FILLED');
      setStatusNotice({
        type: 'success',
        text: res.data.summary,
      });
    } finally {
      setTestingBusy(false);
      setTestProgress(null);
    }
  };

  // Column 3: Export format-preserving .docx/.xlsx or .pdf
  const handleExportTestFile = async (exportType: 'ORIGINAL' | 'PDF') => {
    if (!testResult) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng bấm "Chạy AI Điền Thử" trước khi xuất file chuẩn.',
      });
      return;
    }

    const sampleDoc =
      testMode === 'FROM_SAMPLE'
        ? (activeProfile.documents ?? []).find((d) => d.id === selectedSampleDocId)
        : undefined;

    const targetFileName =
      testMode === 'UPLOADED_BLANK'
        ? uploadedBlankFile?.fileName || 'Form_Trong.docx'
        : sampleDoc?.fileName || 'Form_Mau.docx';

    setExportingType(exportType);
    try {
      const res = await exportAiTrainingTestOutput({
        exportType,
        fileName: targetFileName,
        docId: sampleDoc?.id,
        fileUrl: sampleDoc?.fileUrl,
        originalFileBase64: sampleDoc?.originalFileBase64,
        rawBuffer: testMode === 'UPLOADED_BLANK' ? uploadedBlankFile?.rawBuffer : null,
        replacements: testResult.replacements,
        filledText: testResult.filledText,
        projectCode: testDataset.projectCode,
      });
      if (res.ok) {
        setStatusNotice({
          type: 'success',
          text: `Đã xuất tệp chuẩn "${res.downloadedFileName}" (giữ nguyên định dạng gốc).`,
        });
      } else {
        setStatusNotice({
          type: 'error',
          text: res.error || 'Lỗi xuất tệp.',
        });
      }
    } finally {
      setExportingType(null);
    }
  };

  // Column 3: Finalize standard partner template pack
  const handleFinalizeProfile = async () => {
    if (!activeProfile.partnerName.trim()) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng nhập tên Chủ đầu tư / Tổng thầu trước khi Chốt Bộ Mẫu Chuẩn.',
      });
      return;
    }
    if ((activeProfile.documents ?? []).length === 0) {
      setStatusNotice({
        type: 'error',
        text: 'Cần có ít nhất 1 tài liệu mẫu trong bộ hồ sơ để Chốt Bộ Mẫu Chuẩn.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const finalized: AiTrainingProfile = {
      ...activeProfile,
      status: 'FINALIZED',
      finalizedAt: nowIso,
      finalizedByName: currentUser.name,
    };
    await persistProfile(
      finalized,
      `Đã CHỐT BỘ MẪU CHUẨN cho "${finalized.partnerName}" (${finalized.packageType}) — Hệ thống sẽ tự áp dụng cho mọi dự án cùng đối tác`
    );
  };

  if (!isAuthorized) {
    return (
      <div className="max-w-lg mx-auto my-12 rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="text-base font-bold text-slate-900">Không có quyền truy cập AI Training</h2>
        <p className="mt-1.5 text-sm text-slate-600">
          Phân hệ huấn luyện bộ hồ sơ mẫu AI Training chỉ dành cho Giám đốc và Kế toán.
        </p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại
          </button>
        )}
      </div>
    );
  }

  const previewDoc = previewDocId
    ? (activeProfile.documents ?? []).find((d) => d.id === previewDocId)
    : null;

  return (
    <div className="w-full" data-testid="ai-training-workbench">
      {/* Notice on Mobile/Tablet (< 1024px) */}
      <div className="lg:hidden mx-auto max-w-md my-8 rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
          <CircuitBrainIcon className="h-6 w-6" />
        </div>
        <h2 className="text-base font-bold text-slate-900">AI Training chỉ hỗ trợ trên Máy tính (PC)</h2>
        <p className="mt-1.5 text-sm text-slate-600">
          Vui lòng mở Nikkoh ERP trên màn hình máy tính (từ 1024px trở lên) để thao tác nạp hồ sơ, đối chiếu highlight và kiểm thử xuất biểu mẫu chuẩn.
        </p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại Dự án
          </button>
        )}
      </div>

      {/* PC 3-Column Workstation (>= 1024px) */}
      <div className="hidden lg:flex flex-col gap-3.5">
        {/* Top Command Strip */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Dự án
              </button>
            )}
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <CircuitBrainIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-base font-bold tracking-tight text-slate-900 truncate">
                  AI Training — Huấn luyện Bộ Hồ Sơ Mẫu Đối Tác
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    activeProfile.status === 'FINALIZED'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}
                >
                  {activeProfile.status === 'FINALIZED' ? 'Đã chốt chuẩn' : 'Đang huấn luyện'}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                {activeProfile.partnerName
                  ? `${activeProfile.partnerName} · ${activeProfile.packageType || 'Chưa gắn gói thầu'}`
                  : 'Chọn hoặc tạo mới bộ hồ sơ đối tác để nạp mẫu Word / Excel / PDF & kiểm thử điền tự động'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-4 text-xs text-slate-600 border-r border-slate-200 pr-4 font-mono tabular-nums">
              <div>
                <span className="text-slate-400 mr-1">Tệp mẫu:</span>
                <strong className="text-slate-900">{activeProfile.documents.length}</strong>
              </div>
              <div>
                <span className="text-slate-400 mr-1">Highlight:</span>
                <strong className="text-slate-900">{totalHighlightCount}</strong>
              </div>
              <div>
                <span className="text-slate-400 mr-1">Quy tắc:</span>
                <strong className="text-slate-900">{activeProfile.fieldRules.length}</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncingCloud}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              {syncingCloud ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Cloud className="h-3.5 w-3.5 text-indigo-600" />
              )}
              Đồng bộ Supabase
            </button>
          </div>
        </div>

        {/* Global Status Notice */}
        {statusNotice && (
          <div
            className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium ${
              statusNotice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : statusNotice.type === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-indigo-200 bg-indigo-50 text-indigo-800'
            }`}
          >
            <span>{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="p-0.5 hover:opacity-70 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 3-Column Workbench */}
        <div className="grid grid-cols-12 gap-3.5 items-start">
          {/* ================================================================= */}
          {/* CỘT 1 (TRÁI): ĐỐI TÁC, THỂ LOẠI GÓI THẦU & THƯ VIỆN BỘ MẪU       */}
          {/* ================================================================= */}
          <section className="col-span-3 flex flex-col gap-3">
            {/* Active Partner & Package Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  1. Khai báo Đối tác & Gói thầu
                </h2>
                <button
                  type="button"
                  onClick={handleCreateNewProfile}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Tạo mới
                </button>
              </div>

              <div className="mt-3 space-y-3">
                {/* Partner Type Toggle */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Vai trò Đối tác
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['CLIENT', 'GENERAL_CONTRACTOR'] as const).map((type) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() =>
                          setActiveProfile((prev) => ({ ...prev, partnerType: type }))
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                          activeProfile.partnerType === type
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {type === 'CLIENT' ? 'Chủ đầu tư' : 'Tổng thầu'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Partner Name Free-text + Autocomplete */}
                <div className="relative">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tên Chủ đầu tư / Tổng thầu
                  </label>
                  <input
                    type="text"
                    value={activeProfile.partnerName}
                    onFocus={() => setShowPartnerSuggestions(true)}
                    onBlur={() => window.setTimeout(() => setShowPartnerSuggestions(false), 180)}
                    onChange={(e) =>
                      setActiveProfile((prev) => ({ ...prev, partnerName: e.target.value }))
                    }
                    placeholder="Nhập tên tự do hoặc chọn gợi ý..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />
                  {showPartnerSuggestions && partnerSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Gợi ý từ Dự án & Danh bạ hiện có
                      </div>
                      {partnerSuggestions.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setActiveProfile((prev) => ({ ...prev, partnerName: name }));
                            setShowPartnerSuggestions(false);
                          }}
                          className="block w-full px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer truncate"
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Package Type Free-text + Quick Tags */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Thể loại / Tên gói thầu
                  </label>
                  <input
                    type="text"
                    value={activeProfile.packageType}
                    onChange={(e) =>
                      setActiveProfile((prev) => ({ ...prev, packageType: e.target.value }))
                    }
                    placeholder="VD: Fit-out, Cải tạo, Phá dỡ..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {PACKAGE_TYPE_QUICK_TAGS.map((tag) => {
                      const active =
                        activeProfile.packageType.trim().toLowerCase() === tag.toLowerCase();
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setActiveProfile((prev) => ({ ...prev, packageType: tag }))
                          }
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingProfile || !activeProfile.partnerName.trim()}
                  onClick={() =>
                    persistProfile(activeProfile, 'Đã lưu thông tin bộ mẫu đối tác')
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingProfile ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Lưu bộ mẫu
                </button>
              </div>
            </div>

            {/* Saved Profiles Library */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Bộ mẫu đã lưu ({profiles.length})
                </h3>
              </div>

              <div className="relative mt-2.5">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm theo đối tác hoặc gói thầu..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="mt-2.5 max-h-[420px] space-y-1.5 overflow-y-auto pr-0.5">
                {filteredProfiles.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    Chưa có bộ mẫu nào được lưu.
                  </div>
                ) : (
                  filteredProfiles.map((p) => {
                    const isSelected = p.id === activeProfile.id;
                    const isConfirmingDel = pendingDeleteId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`rounded-lg border p-2.5 transition-colors ${
                          isSelected
                            ? 'border-indigo-500 bg-indigo-50/60'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectProfile(p)}
                            className="flex-1 text-left min-w-0 cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-900 truncate">
                                {p.partnerName || '(Chưa đặt tên đối tác)'}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600 truncate">
                              {p.packageType || 'Gói thầu chung'} ·{' '}
                              {p.partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'CĐT'}
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                              <span>
                                {p.documents.length} tệp · {p.fieldRules.length} quy tắc
                              </span>
                              <span
                                className={
                                  p.status === 'FINALIZED'
                                    ? 'font-sans font-semibold text-emerald-700'
                                    : 'font-sans font-medium text-amber-700'
                                }
                              >
                                {p.status === 'FINALIZED' ? 'Chốt chuẩn' : 'Bản nháp'}
                              </span>
                            </div>
                          </button>

                          {isConfirmingDel ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleDeleteProfile(p.id)}
                                className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(null)}
                                className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(p.id)}
                              title="Xóa bộ mẫu"
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* ================================================================= */}
          {/* CỘT 2 (GIỮA): 6 KHU VỰC NẠP HỒ SƠ MẪU + QUÉT AI + HIGHLIGHT THIẾU */}
          {/* ================================================================= */}
          <section className="col-span-5 flex flex-col gap-3">
            {/* 6 Structured Upload Zones */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    2. Nạp Bộ Hồ Sơ Mẫu (6 khu vực chuẩn)
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Hỗ trợ Word (.docx/.rtf), Excel (.xlsx/.xls/.csv), PDF văn bản & PDF scan dấu đỏ
                  </p>
                </div>
                <button
                  type="button"
                  disabled={trainingBusy || activeProfile.documents.length === 0}
                  onClick={handleRunFullAiTraining}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {trainingBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Quét & Huấn luyện AI
                </button>
              </div>

              {(uploadProgress || trainingProgress) && (
                <div className="mt-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-indigo-800">
                    <span className="flex items-center gap-1.5 truncate">
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      {(trainingProgress || uploadProgress)?.message}
                    </span>
                    <span className="font-mono tabular-nums ml-2">
                      {(trainingProgress || uploadProgress)?.percent ?? 30}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(8, (trainingProgress || uploadProgress)?.percent ?? 30)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="mt-3 space-y-2.5">
                {UPLOAD_SLOTS.map((slot) => {
                  const slotDocs = (activeProfile.documents ?? []).filter(
                    (d) => d.slot === slot.key
                  );
                  const isSlotBusy = uploadingSlot === slot.key;

                  return (
                    <div
                      key={slot.key}
                      className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-bold text-indigo-600">
                              {slot.indexLabel}
                            </span>
                            <h3 className="text-xs font-bold text-slate-900 truncate">
                              {slot.title}
                            </h3>
                            <span className="font-mono text-[11px] text-slate-400">
                              ({slotDocs.length})
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">{slot.hint}</p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {slot.key === 'SPECIAL_SHEETS' && (
                            <select
                              value={specialSheetSubType}
                              onChange={(e) =>
                                setSpecialSheetSubType(
                                  e.target.value as AiTrainingSpecialSheetSubType
                                )
                              }
                              aria-label="Phân loại bảng tính đặc thù"
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                            >
                              {SPECIAL_SHEET_SUBTYPES.map((st) => (
                                <option key={st.value} value={st.value}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          )}
                          <label
                            className={`inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-indigo-400 hover:text-indigo-700 cursor-pointer ${
                              isSlotBusy ? 'opacity-60 pointer-events-none' : ''
                            }`}
                          >
                            {isSlotBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Upload className="h-3 w-3" />
                            )}
                            Tải tệp
                            <input
                              type="file"
                              multiple
                              accept={slot.accept}
                              className="hidden"
                              onChange={(e) => {
                                void handleUploadFilesToSlot(slot.key, e.target.files);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      {slotDocs.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {slotDocs.map((doc) => {
                            const isPreview = previewDocId === doc.id;
                            const isExcel = doc.fileFormat === 'xlsx';
                            const lang: AiTrainingLanguage = doc.language || 'VN';
                            const langInfo = LANGUAGE_BADGES[lang];
                            const isParsing =
                              doc.parseStatus === 'PARSING' || rescanningDocId === doc.id;
                            const needsRescan =
                              !isParsing &&
                              (doc.parseStatus === 'NEEDS_RESCAN' || !doc.extractedText.trim());
                            const sizeLabel = formatFileSize(doc.fileSize);

                            return (
                              <div
                                key={doc.id}
                                className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                                  needsRescan
                                    ? 'border-amber-300 bg-amber-50/60'
                                    : 'border-slate-200 bg-white'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                  {isExcel ? (
                                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                  ) : (
                                    <FileText className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewDocId(isPreview ? null : doc.id)
                                    }
                                    className="min-w-0 flex-1 text-left cursor-pointer"
                                    title={doc.fileName}
                                  >
                                    <span className="font-medium text-slate-800 truncate block">
                                      {doc.fileName}
                                    </span>
                                  </button>
                                  {sizeLabel && (
                                    <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                                      {sizeLabel}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleCycleDocLanguage(doc.id)}
                                    title={langInfo.label}
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-bold shrink-0 cursor-pointer hover:opacity-80 ${langInfo.badgeClass}`}
                                  >
                                    {langInfo.short}
                                  </button>
                                  {doc.subType && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 shrink-0">
                                      {SPECIAL_SHEET_SUBTYPES.find((s) => s.value === doc.subType)
                                        ?.label || doc.subType}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                                  {isParsing ? (
                                    <span className="inline-flex items-center gap-1 text-indigo-600 font-medium">
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                      Đang quét
                                    </span>
                                  ) : needsRescan ? (
                                    <button
                                      type="button"
                                      onClick={() => handleRescanSingleDoc(doc)}
                                      title={doc.parseError || 'AI tạm bận — bấm để quét lại tệp này'}
                                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                                    >
                                      <RefreshCw className="h-2.5 w-2.5" />
                                      Quét lại
                                    </button>
                                  ) : (
                                    <>
                                      <span
                                        className={`font-mono tabular-nums ${
                                          doc.detectedHighlights.length > 0
                                            ? 'text-amber-700 font-semibold'
                                            : 'text-slate-400'
                                        }`}
                                        title="Số vùng Highlight nhận diện tự động"
                                      >
                                        {doc.detectedHighlights.length} HL
                                      </span>
                                      {doc.columnRules && doc.columnRules.length > 0 && (
                                        <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                                          {doc.columnRules.length} cột
                                        </span>
                                      )}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewDocId(isPreview ? null : doc.id)
                                    }
                                    className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                                      isPreview
                                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                    }`}
                                    title="Xem nội dung trích xuất"
                                  >
                                    <Eye className="h-3 w-3" />
                                    Xem
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveDoc(doc.id)}
                                    className="text-slate-400 hover:text-rose-600 cursor-pointer p-0.5"
                                    title="Xóa tệp khỏi bộ mẫu"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Quick Preview Drawer for Selected Document */}
              {previewDoc && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-slate-800 truncate">
                        Xem trích xuất: {previewDoc.fileName}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                          LANGUAGE_BADGES[previewDoc.language || 'VN'].badgeClass
                        }`}
                      >
                        {LANGUAGE_BADGES[previewDoc.language || 'VN'].short}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewDocId(null)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {(previewDoc.parseStatus === 'NEEDS_RESCAN' || !previewDoc.extractedText.trim()) && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900">
                      <span className="truncate">
                        {previewDoc.parseError || 'Tệp chưa được AI trích xuất văn bản — tệp gốc vẫn lưu an toàn.'}
                      </span>
                      <button
                        type="button"
                        disabled={rescanningDocId === previewDoc.id}
                        onClick={() => handleRescanSingleDoc(previewDoc)}
                        className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {rescanningDocId === previewDoc.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        Quét lại ngay
                      </button>
                    </div>
                  )}
                  {previewDoc.detectedHighlights.length > 0 && (
                    <div className="mt-2">
                      <div className="text-[11px] font-semibold text-amber-800 mb-1">
                        Vùng tô màu Highlight đã đọc ({previewDoc.detectedHighlights.length}):
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {previewDoc.detectedHighlights.map((h) => (
                          <span
                            key={h.id}
                            className="inline-block rounded border border-amber-300 bg-amber-100/90 px-2 py-0.5 text-[11px] text-slate-900"
                          >
                            <strong className="text-amber-900">{h.fieldLabel}:</strong> {h.text}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-white p-2 text-[11px] text-slate-700 font-sans">
                    {previewDoc.extractedText.slice(0, 3000) || '(Chưa có văn bản trích xuất — bấm "Quét lại ngay" để AI đọc tệp gốc)'}
                  </pre>
                </div>
              )}
            </div>

            {/* Learned Summary + Partner Legal Snapshot */}
            {activeProfile.learnedSummary && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-indigo-900">
                    Tổng hợp trí thức AI đã học
                  </h3>
                  {activeProfile.lastScannedAt && (
                    <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Quét lúc {formatDateVN(activeProfile.lastScannedAt)}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  {activeProfile.learnedSummary}
                </p>
                {activeProfile.partnerLegal && (
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-indigo-100 pt-2 text-[11px] text-slate-600">
                    {activeProfile.partnerLegal.companyNameEn && (
                      <div className="col-span-2 truncate">
                        Tên EN: <strong className="text-slate-800">{activeProfile.partnerLegal.companyNameEn}</strong>
                      </div>
                    )}
                    {activeProfile.partnerLegal.taxCode && (
                      <div>
                        MST: <strong className="font-mono text-slate-800">{activeProfile.partnerLegal.taxCode}</strong>
                      </div>
                    )}
                    {activeProfile.partnerLegal.representative && (
                      <div>
                        Đại diện: <strong className="text-slate-800">{activeProfile.partnerLegal.representative}</strong>
                      </div>
                    )}
                    {activeProfile.partnerLegal.bankAccount && (
                      <div className="col-span-2 truncate">
                        TKNH: <strong className="font-mono text-slate-800">{activeProfile.partnerLegal.bankAccount}</strong>{' '}
                        {activeProfile.partnerLegal.bankName ? `— ${activeProfile.partnerLegal.bankName}` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Missing Highlight Alerts Panel (AI Cross-Check) */}
            {pendingMissingAlerts.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-200">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <h3 className="text-xs font-bold text-amber-950">
                      Cảnh báo Highlight bị thiếu ({pendingMissingAlerts.length} vị trí)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmAllMissingAlerts}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    <Check className="h-3 w-3" />
                    Xác nhận tất cả
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-amber-900">
                  AI soi toàn văn bộ hồ sơ (cả bản Tiếng Việt & Tiếng Anh) và phát hiện các thông tin động quan trọng chưa được tô màu highlight. Bấm <strong>Xác nhận bổ sung</strong> để đưa vào bộ quy tắc tự điền:
                </p>

                <div className="mt-2.5 max-h-64 space-y-2 overflow-y-auto pr-0.5">
                  {pendingMissingAlerts.map((alert) => {
                    const alertLang = LANGUAGE_BADGES[alert.language || 'VN'];
                    return (
                      <div
                        key={alert.id}
                        className="rounded-lg border border-amber-200 bg-white p-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`rounded border px-1 py-0.5 text-[10px] font-bold ${alertLang.badgeClass}`}
                              >
                                {alertLang.short}
                              </span>
                              <span className="font-semibold text-slate-900">
                                {alert.fieldLabel || 'Thông tin động'}
                              </span>
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                                {alert.text}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              Tệp: {alert.sourceDocName} ({SLOT_SHORT_LABELS[alert.slot]})
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleConfirmMissingAlert(alert)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              Xác nhận bổ sung
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDismissMissingAlert(alert.id)}
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 cursor-pointer"
                            >
                              Bỏ qua
                            </button>
                          </div>
                        </div>
                        {alert.contextExcerpt && (
                          <div className="mt-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-700 border border-slate-100">
                            “{alert.contextExcerpt}”
                          </div>
                        )}
                        {alert.reason && (
                          <div className="mt-1 text-[11px] text-amber-800">{alert.reason}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Learned Field Rules Table */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    Quy tắc ánh xạ trường dữ liệu ({activeProfile.fieldRules.length})
                  </h3>
                  {activeProfile.fieldRules.length > 0 && (
                    <div className="inline-flex rounded-md border border-slate-200 overflow-hidden text-[10px]">
                      {(['ALL', 'VN', 'EN', 'BILINGUAL'] as const).map((langKey) => (
                        <button
                          key={langKey}
                          type="button"
                          onClick={() => setRuleLangFilter(langKey)}
                          className={`px-1.5 py-0.5 font-semibold cursor-pointer ${
                            ruleLangFilter === langKey
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {langKey === 'ALL'
                            ? 'Tất cả'
                            : langKey === 'BILINGUAL'
                            ? 'VN+EN'
                            : langKey}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddRuleRow((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <Plus className="h-3 w-3" />
                  Thêm quy tắc
                </button>
              </div>

              {showAddRuleRow && (
                <div className="mt-2.5 grid grid-cols-12 gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2">
                  <select
                    value={newRuleKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewRuleKey(val);
                      const found = STANDARD_FIELD_OPTIONS.find((f) => f.key === val);
                      if (found) {
                        setNewRuleLabel(found.label);
                        if (found.defaultLang) setNewRuleLanguage(found.defaultLang);
                      }
                    }}
                    className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800"
                  >
                    {STANDARD_FIELD_OPTIONS.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newRuleLanguage}
                    onChange={(e) => setNewRuleLanguage(e.target.value as AiTrainingLanguage)}
                    aria-label="Ngôn ngữ quy tắc"
                    className="col-span-2 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-semibold text-slate-700"
                  >
                    <option value="VN">VN</option>
                    <option value="EN">EN</option>
                    <option value="BILINGUAL">VN+EN</option>
                  </select>
                  <input
                    type="text"
                    value={newRuleSample}
                    onChange={(e) => setNewRuleSample(e.target.value)}
                    placeholder="Giá trị mẫu gốc trong tài liệu..."
                    className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleAddManualRule}
                    className="col-span-2 rounded bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    Lưu
                  </button>
                </div>
              )}

              {activeProfile.fieldRules.length === 0 ? (
                <div className="mt-2.5 rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  Bấm <strong>Quét & Huấn luyện AI</strong> sau khi tải bộ hồ sơ để AI tự tổng hợp quy tắc ánh xạ (tách riêng Tiếng Việt & Tiếng Anh).
                </div>
              ) : (
                <div className="mt-2.5 max-h-60 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                        <th className="py-1.5 pr-2 font-semibold">Bật</th>
                        <th className="py-1.5 pr-2 font-semibold">Ngôn ngữ</th>
                        <th className="py-1.5 pr-2 font-semibold">Trường dữ liệu</th>
                        <th className="py-1.5 pr-2 font-semibold">Giá trị mẫu gốc</th>
                        <th className="py-1.5 pr-1 font-semibold">Phạm vi</th>
                        <th className="py-1.5 w-6" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeProfile.fieldRules
                        .filter((r) =>
                          ruleLangFilter === 'ALL'
                            ? true
                            : (r.language || 'VN') === ruleLangFilter
                        )
                        .map((rule) => {
                          const ruleLang = LANGUAGE_BADGES[rule.language || 'VN'];
                          return (
                            <tr key={rule.id} className="align-top hover:bg-slate-50/70">
                              <td className="py-1.5 pr-2">
                                <input
                                  type="checkbox"
                                  checked={rule.confirmed}
                                  onChange={() => handleToggleRuleConfirmed(rule.id)}
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 cursor-pointer"
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <span
                                  className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${ruleLang.badgeClass}`}
                                >
                                  {ruleLang.short}
                                </span>
                              </td>
                              <td className="py-1.5 pr-2">
                                <div className="font-semibold text-slate-800">{rule.fieldLabel}</div>
                                <div className="text-[10px] font-mono text-slate-400">
                                  {rule.fieldKey}
                                </div>
                              </td>
                              <td className="py-1.5 pr-2 max-w-[150px] break-words text-slate-700">
                                {rule.sampleValue}
                              </td>
                              <td className="py-1.5 pr-1 text-[10px] font-mono text-slate-500">
                                {rule.mappedAcrossSlots.map((s) => SLOT_SHORT_LABELS[s]).join(', ')}
                              </td>
                              <td className="py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRule(rule.id)}
                                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="Xóa quy tắc"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Learned BOQ / Settlement Spreadsheet Column Schema */}
            {(activeProfile.boqColumnSchema ?? []).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                  <Layers className="h-3.5 w-3.5 text-emerald-600" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    Cấu trúc cột BOQ / Quyết toán đã học ({activeProfile.boqColumnSchema.length})
                  </h3>
                </div>
                <div className="mt-2 max-h-44 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1 pr-2 font-semibold">Cột</th>
                        <th className="py-1 pr-2 font-semibold">Tiêu đề gốc</th>
                        <th className="py-1 pr-2 font-semibold">Ánh xạ chuẩn</th>
                        <th className="py-1 font-semibold">Công thức</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeProfile.boqColumnSchema.map((col) => (
                        <tr key={col.id}>
                          <td className="py-1 pr-2 font-mono font-bold text-slate-700">
                            {col.columnKey}
                          </td>
                          <td className="py-1 pr-2 text-slate-800">{col.headerText}</td>
                          <td className="py-1 pr-2 font-mono text-emerald-700 font-semibold">
                            {col.mappedField}
                          </td>
                          <td className="py-1 font-mono text-slate-500">
                            {col.formulaHint || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* ================================================================= */}
          {/* CỘT 3 (PHẢI): PHÒNG TEST THỰC CHIẾN, XUẤT FILE & CHỐT BỘ MẪU     */}
          {/* ================================================================= */}
          <section className="col-span-4 flex flex-col gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <FlaskConical className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    3. Phòng Test Thực Chiến & Xuất Mẫu
                  </h2>
                </div>
              </div>

              {/* 2 Test Modes Switcher */}
              <div className="mt-3 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setTestMode('FROM_SAMPLE');
                    setTestResult(null);
                  }}
                  className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                    testMode === 'FROM_SAMPLE'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div>Chế độ 1: Form từ bộ mẫu</div>
                  <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                    Tự tách trống vùng highlight ở Cột 2
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTestMode('UPLOADED_BLANK');
                    setTestResult(null);
                  }}
                  className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                    testMode === 'UPLOADED_BLANK'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div>Chế độ 2: Upload Form trống</div>
                  <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                    Nạp biểu mẫu mới để AI tự điền
                  </div>
                </button>
              </div>

              {/* Mode 1: Pick Doc from Column 2 */}
              {testMode === 'FROM_SAMPLE' ? (
                <div className="mt-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Chọn biểu mẫu ở Cột 2 để tạo Form trống & test điền (VN / EN / Song ngữ)
                  </label>
                  <select
                    value={selectedSampleDocId}
                    onChange={(e) => {
                      setSelectedSampleDocId(e.target.value);
                      setTestResult(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {activeProfile.documents.length === 0 ? (
                      <option value="">(Chưa có tài liệu nào ở Cột 2)</option>
                    ) : (
                      activeProfile.documents.map((d) => (
                        <option key={d.id} value={d.id}>
                          [{SLOT_SHORT_LABELS[d.slot]}][{LANGUAGE_BADGES[d.language || 'VN'].short}] {d.fileName}
                        </option>
                      ))
                    )}
                  </select>
                  {activeProfile.documents.some(
                    (d) => d.language === 'EN' || d.language === 'BILINGUAL'
                  ) && (
                    <p className="mt-1 text-[10px] text-indigo-700">
                      Hỗ trợ song ngữ: chọn lần lượt bản [VN], [EN] hoặc [VN+EN] để AI điền đúng ngôn ngữ & xuất file giữ nguyên 100% định dạng gốc.
                    </p>
                  )}
                </div>
              ) : (
                <div className="mt-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Upload Form trống mới của đối tác (.docx, .xlsx, .pdf)
                  </label>
                  <input
                    ref={blankFileInputRef}
                    type="file"
                    accept=".docx,.doc,.rtf,.xlsx,.xls,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadBlankTestForm(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingBlankFile}
                    onClick={() => blankFileInputRef.current?.click()}
                    className="w-full flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:border-indigo-400 hover:bg-indigo-50/40 cursor-pointer"
                  >
                    {uploadingBlankFile ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-indigo-600" />
                    )}
                    {uploadedBlankFile
                      ? `Đã nạp: ${uploadedBlankFile.fileName}`
                      : 'Chọn tệp Form trống mới...'}
                  </button>
                </div>
              )}

              {/* Test Dataset Controls */}
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700">
                    Dữ liệu dự án điền thử
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setTestDataset(buildSimulatedTestDataset(activeProfile));
                        setTestResult(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Nạp dữ liệu dự án giả định
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDatasetEditor((v) => !v)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      {showDatasetEditor ? 'Thu gọn' : 'Sửa số liệu'}
                    </button>
                  </div>
                </div>

                {/* Optional quick load from real ERP project */}
                {projects.length > 0 && (
                  <div className="mt-2">
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const chosen = projects.find((p) => p.id === e.target.value);
                        if (chosen) {
                          setTestDataset(buildDatasetFromProject(chosen));
                          setTestResult(null);
                        }
                      }}
                      aria-label="Hoặc nạp dữ liệu từ dự án thật"
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600"
                    >
                      <option value="">Hoặc lấy nhanh dữ liệu từ 1 dự án thật trong ERP...</option>
                      {projects.slice(0, 30).map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.code}] {p.name} — {p.client}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-slate-600">
                  <div className="truncate">
                    Số HĐ: <strong className="font-mono text-slate-900">{testDataset.contractNumber}</strong>
                  </div>
                  <div className="truncate">
                    Ngày ký: <strong className="font-mono text-slate-900">{formatDateVN(testDataset.signedDate)}</strong>
                  </div>
                  <div className="truncate">
                    Giá trị HĐ: <strong className="font-mono tabular-nums text-slate-900">{formatVND(testDataset.contractValue)}</strong>
                  </div>
                  <div className="truncate">
                    Quyết toán: <strong className="font-mono tabular-nums text-slate-900">{formatVND(testDataset.settlementValue)}</strong>
                  </div>
                </div>

                {showDatasetEditor && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-slate-200 pt-2.5 text-[11px]">
                    <div className="col-span-2">
                      <label className="text-slate-500">Tên dự án test (VN)</label>
                      <input
                        type="text"
                        value={testDataset.projectName}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, projectName: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-sky-700 font-medium">Project Name (EN)</label>
                      <input
                        type="text"
                        value={testDataset.projectNameEn || ''}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, projectNameEn: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-sky-200 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Tên CĐT / Đối tác (VN)</label>
                      <input
                        type="text"
                        value={testDataset.clientName}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, clientName: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-sky-700 font-medium">Client Name (EN)</label>
                      <input
                        type="text"
                        value={testDataset.clientNameEn || ''}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, clientNameEn: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-sky-200 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-sky-700 font-medium">Client Address (EN)</label>
                      <input
                        type="text"
                        value={testDataset.clientAddressEn || ''}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, clientAddressEn: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-sky-200 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Số Hợp đồng</label>
                      <input
                        type="text"
                        value={testDataset.contractNumber}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, contractNumber: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Ngày ký (YYYY-MM-DD)</label>
                      <input
                        type="date"
                        value={testDataset.signedDate}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, signedDate: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Giá trị HĐ (VNĐ)</label>
                      <input
                        type="number"
                        value={testDataset.contractValue}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            contractValue: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Tạm ứng Đợt 1 (VNĐ)</label>
                      <input
                        type="number"
                        value={testDataset.advanceAmount}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            advanceAmount: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Thanh toán Đợt 2 (VNĐ)</label>
                      <input
                        type="number"
                        value={testDataset.stage2Amount}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            stage2Amount: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Tổng Quyết toán (VNĐ)</label>
                      <input
                        type="number"
                        value={testDataset.settlementValue}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            settlementValue: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Mã số thuế</label>
                      <input
                        type="text"
                        value={testDataset.clientTaxCode}
                        onChange={(e) =>
                          setTestDataset((prev) => ({ ...prev, clientTaxCode: e.target.value }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-slate-500">Người đại diện ký (VN)</label>
                      <input
                        type="text"
                        value={testDataset.signatoryName}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            signatoryName: e.target.value,
                            clientRepresentative: e.target.value,
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-sky-700 font-medium">Representative (EN)</label>
                      <input
                        type="text"
                        value={testDataset.signatoryNameEn || ''}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            signatoryNameEn: e.target.value,
                            clientRepresentativeEn: e.target.value,
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-sky-200 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-sky-700 font-medium">Title (EN)</label>
                      <input
                        type="text"
                        value={testDataset.signatoryTitleEn || ''}
                        onChange={(e) =>
                          setTestDataset((prev) => ({
                            ...prev,
                            signatoryTitleEn: e.target.value,
                          }))
                        }
                        className="mt-0.5 w-full rounded border border-sky-200 bg-white px-2 py-1 text-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Run Live Test Action */}
              <button
                type="button"
                disabled={testingBusy}
                onClick={handleRunLiveTest}
                className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {testingBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="h-3.5 w-3.5" />
                )}
                Chạy AI Điền Thử
              </button>

              {testProgress && (
                <div className="mt-2 text-[11px] font-medium text-indigo-700 flex items-center gap-1.5">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {testProgress.message}
                </div>
              )}

              {/* Live Test Result Preview & Export */}
              {testResult && (
                <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-emerald-700">
                      Đã điền {testResult.filledFields.length} trường
                    </span>
                    <div className="inline-flex rounded-md border border-slate-200 overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setTestPreviewTab('FILLED')}
                        className={`px-2 py-0.5 font-semibold cursor-pointer ${
                          testPreviewTab === 'FILLED'
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Bản đã điền
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestPreviewTab('BLANK')}
                        className={`px-2 py-0.5 font-semibold cursor-pointer ${
                          testPreviewTab === 'BLANK'
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Form trống
                      </button>
                    </div>
                  </div>

                  {/* Mapped fields list */}
                  {testResult.filledFields.length > 0 && (
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200/70 text-[11px]">
                      {testResult.filledFields.map((f, idx) => (
                        <div key={idx} className="px-2.5 py-1.5 flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-700 shrink-0">
                            {f.fieldLabel}
                          </span>
                          <span className="text-right text-emerald-800 font-medium break-words">
                            {f.newValue}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Text preview */}
                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] leading-relaxed text-slate-700 font-sans">
                    {(testPreviewTab === 'FILLED'
                      ? testResult.filledText
                      : testResult.blankedText
                    ).slice(0, 4500)}
                  </pre>

                  {/* Format-Preserving Export Buttons */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={() => handleExportTestFile('ORIGINAL')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      {exportingType === 'ORIGINAL' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Xuất Word / Excel chuẩn
                    </button>
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={() => handleExportTestFile('PDF')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {exportingType === 'PDF' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Xuất PDF (.pdf)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Finalize Standard Template Pack Card */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-xs">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-xs font-bold text-emerald-950">
                    Chốt Bộ Mẫu Chuẩn cho Đối Tác
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-emerald-900/90">
                    Sau khi kiểm thử xuất file đạt chuẩn, bấm chốt để lưu vĩnh viễn lên Supabase. Mọi dự án mới hoặc hiện hữu của <strong>{activeProfile.partnerName || 'đối tác này'}</strong> sẽ tự động nhận diện bộ mẫu và tự điền dữ liệu từ Hợp đồng, BOQ & Quyết toán.
                  </p>

                  {activeProfile.status === 'FINALIZED' && activeProfile.finalizedAt && (
                    <div className="mt-2 text-[11px] font-medium text-emerald-800">
                      Đã chốt chuẩn ngày {formatDateVN(activeProfile.finalizedAt)} bởi{' '}
                      <strong>{activeProfile.finalizedByName || currentUser.name}</strong>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={savingProfile || activeProfile.documents.length === 0 || !activeProfile.partnerName.trim()}
                    onClick={handleFinalizeProfile}
                    className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {savingProfile ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {activeProfile.status === 'FINALIZED'
                      ? 'Cập nhật lại Bộ Mẫu Chuẩn'
                      : 'Chốt Bộ Mẫu Chuẩn'}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
