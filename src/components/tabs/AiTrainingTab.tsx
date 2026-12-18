import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AiTrainingDocument,
  AiTrainingDocumentRole,
  AiTrainingFieldRule,
  AiTrainingHighlightBrushCategory,
  AiTrainingHighlightSpan,
  AiTrainingLanguage,
  AiTrainingProfile,
  DirectoryPartner,
  PartnerKnowledgeProfile,
  Project,
  UserAccount,
} from '../../types/nikkoh';
import {
  AI_TRAINING_UPDATED_EVENT,
  computeStageAmountsFromProfile,
  deleteAiTrainingProfile,
  detectDocumentLanguage,
  fetchAiTrainingProfilesFromSupabase,
  loadAiTrainingProfiles,
  mapBrushCategoryToColor,
  mapColorToBrushCategory,
  mapStageKeyToSlot,
  normalizePartnerMatchKey,
  persistOriginalTrainingFile,
  upsertAiTrainingProfile,
} from '../../services/aiTrainingStore';
import {
  analyzeContractTemplateForTrainingWithAi,
  analyzeSignedReferenceForTrainingWithAi,
  analyzeSourceBoqForTrainingWithAi,
  analyzeSourceScheduleForTrainingWithAi,
  analyzeSourceSettlementForTrainingWithAi,
  extractAndPreFillStageFormForTrainingWithAi,
  rescanTrainingDocumentFromStored,
} from '../../services/contractAiService';
import {
  findPartnerKnowledgeProfileByName,
  loadPartnerKnowledgeBase,
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import { fetchPartnerKnowledgeProfilesFromSupabase } from '../../services/partnerKnowledgeStore';
import { SmartAiProgress } from '../../utils/aiDocumentParser';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { PartnerProfileModal } from '../contracts/PartnerProfileModal';
import { AiTrainingDocViewer } from './AiTrainingDocViewer';

/**
 * Custom IT Circuit-Brain SVG Icon (sắc nét cho thanh HUD PC & đầu trang AI Training)
 */
export const CircuitBrainIcon: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4',
}) => (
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
    <path d="M12 4.5v15" />
    <path d="M12 5.5C10.8 4 8.2 4 7.2 5.6c-1.7.3-2.9 1.8-2.7 3.6-1 .8-1.4 2.2-.9 3.5.4 1.1 1.4 1.9 2.5 2.1.2 1.8 1.7 3.2 3.6 3.2.9 0 1.7-.3 2.3-.9" />
    <path d="M12 5.5C13.2 4 15.8 4 16.8 5.6c1.7.3 2.9 1.8 2.7 3.6 1 .8 1.4 2.2.9 3.5-.4 1.1-1.4 1.9-2.5 2.1-.2 1.8-1.7 3.2-3.6 3.2-.9 0-1.7-.3-2.3-.9" />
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

const PROJECT_TYPE_PRESETS = [
  'Fit-out',
  'Cải tạo',
  'Phá dỡ',
  'Cung cấp hàng hóa',
  'Thi công M&E',
];

type SourceDocUploadType = 'BOQ' | 'SCHEDULE' | 'SETTLEMENT' | 'SIGNED_REFERENCE';

const SOURCE_DOC_TYPES: Array<{
  type: SourceDocUploadType;
  role: AiTrainingDocumentRole;
  label: string;
  hint: string;
  accept: string;
}> = [
  {
    type: 'BOQ',
    role: 'SOURCE_BOQ',
    label: 'Báo giá (BOQ)',
    hint: 'Trích xuất Giá tổng, Breakdown đầu việc, Số & Ngày báo giá',
    accept: '.xlsx,.xls,.csv,.docx,.pdf',
  },
  {
    type: 'SCHEDULE',
    role: 'SOURCE_SCHEDULE',
    label: 'Bảng Tiến độ',
    hint: 'Bóc tách các mốc tiến độ đưa vào Điều khoản / Phụ lục Tiến độ',
    accept: '.xlsx,.xls,.csv,.docx,.pdf,.png,.jpg,.jpeg',
  },
  {
    type: 'SETTLEMENT',
    role: 'SOURCE_SETTLEMENT',
    label: 'Bảng Quyết toán',
    hint: 'Trích xuất Giá trị quyết toán & Phát sinh (tự đề xuất Phụ lục phát sinh)',
    accept: '.xlsx,.xls,.csv,.docx,.pdf',
  },
  {
    type: 'SIGNED_REFERENCE',
    role: 'SIGNED_REFERENCE',
    label: 'Ảnh / PDF HĐ đã ký hoàn thiện',
    hint: 'Đối chiếu bố cục, chữ ký & con dấu hoàn chỉnh của tình huống này',
    accept: '.pdf,.png,.jpg,.jpeg,.webp',
  },
];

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
    trainingAggregatedData: {
      contractOwnerType: 'CLIENT',
    },
    createdAt: now,
    updatedAt: now,
    updatedByName: actorName,
  };
}

function inferFileFormatFromName(fileName: string): AiTrainingDocument['fileFormat'] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.rtf')) return 'rtf';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) return 'xlsx';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'other';
}

function mergeHighlightRulesIntoProfile(
  profile: AiTrainingProfile,
  docs: AiTrainingDocument[]
): AiTrainingFieldRule[] {
  const existingRules = [...(profile.fieldRules ?? [])];
  const byKeyLang = new Map<string, AiTrainingFieldRule>();

  for (const r of existingRules) {
    byKeyLang.set(`${r.fieldKey}::${r.language || 'VN'}`, r);
  }

  for (const doc of docs) {
    for (const h of doc.detectedHighlights ?? []) {
      const fKey = (h.fieldKey || '').trim();
      const sample = (h.text || '').trim();
      if (!fKey || fKey === 'customField' || sample.length < 2) continue;
      const lang: AiTrainingLanguage = h.language || doc.language || 'VN';
      const mapKey = `${fKey}::${lang}`;
      const existing = byKeyLang.get(mapKey);
      if (existing) {
        if (!existing.mappedAcrossSlots.includes(doc.slot)) {
          existing.mappedAcrossSlots = [...existing.mappedAcrossSlots, doc.slot];
        }
      } else {
        byKeyLang.set(mapKey, {
          id: `rule-${fKey}-${lang}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          fieldKey: fKey,
          fieldLabel: h.fieldLabel || fKey,
          language: lang,
          sampleValue: sample,
          mappedAcrossSlots: [doc.slot],
          sourceType: 'HIGHLIGHT',
          confirmed: true,
        });
      }
    }
  }

  return Array.from(byKeyLang.values());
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

  // Partner KB sync (exact Contract-tab directory)
  const [kbProfiles, setKbProfiles] = useState<PartnerKnowledgeProfile[]>(() =>
    loadPartnerKnowledgeBase()
  );
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [partnerModalInitial, setPartnerModalInitial] =
    useState<PartnerKnowledgeProfile | null>(null);

  // Saved templates drawer
  const [showSavedList, setShowSavedList] = useState(false);
  const [savedSearch, setSavedSearch] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // Upload & AI progress
  const [contractOwnerType, setContractOwnerType] = useState<'CLIENT' | 'NIKKOH'>(
    activeProfile.trainingAggregatedData?.contractOwnerType || 'CLIENT'
  );
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [activeSourceUploadType, setActiveSourceUploadType] =
    useState<SourceDocUploadType>('BOQ');
  const [busyMessage, setBusyMessage] = useState<SmartAiProgress | null>(null);
  const [rescanningDocId, setRescanningDocId] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Right Column Viewer & 3-Color Highlight Brush
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [activeBrush, setActiveBrush] =
    useState<AiTrainingHighlightBrushCategory | null>(null);

  // Stage quick-add doc inputs
  const [newStageDocInputs, setNewStageDocInputs] = useState<Record<string, string>>({});
  const [pendingStageTarget, setPendingStageTarget] = useState<{
    stageKey: string;
    requiredDocTitle: string;
  } | null>(null);

  const contractInputRef = useRef<HTMLInputElement>(null);
  const sourceDocInputRef = useRef<HTMLInputElement>(null);
  const stageFormInputRef = useRef<HTMLInputElement>(null);

  const activeProfileRef = useRef<AiTrainingProfile>(activeProfile);
  useEffect(() => {
    activeProfileRef.current = activeProfile;
  }, [activeProfile]);

  useEffect(() => {
    setContractOwnerType(
      activeProfile.trainingAggregatedData?.contractOwnerType || 'CLIENT'
    );
  }, [activeProfile.id, activeProfile.trainingAggregatedData?.contractOwnerType]);

  // Sync Supabase AI Training Profiles + Partner Knowledge Base on mount
  useEffect(() => {
    if (!isAuthorized) return;
    let cancelled = false;
    setSyncingCloud(true);

    Promise.all([
      fetchAiTrainingProfilesFromSupabase(),
      fetchPartnerKnowledgeProfilesFromSupabase(),
    ])
      .then(([trainingList, kbList]) => {
        if (cancelled) return;
        setProfiles(trainingList);
        if (Array.isArray(kbList)) setKbProfiles(kbList);
        if (trainingList.length > 0) {
          setActiveProfile((prev) => {
            const match = trainingList.find((p) => p.id === prev.id);
            if (match) return match;
            if (!prev.partnerName && (prev.documents ?? []).length === 0) {
              return trainingList[0];
            }
            return prev;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setSyncingCloud(false);
      });

    const onAiUpdated = () => setProfiles(loadAiTrainingProfiles());
    const onKbUpdated = () => setKbProfiles(loadPartnerKnowledgeBase());
    window.addEventListener(AI_TRAINING_UPDATED_EVENT, onAiUpdated);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(AI_TRAINING_UPDATED_EVENT, onAiUpdated);
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    };
  }, [isAuthorized]);

  // Keep selectedDocId synced with activeProfile documents
  useEffect(() => {
    const docs = activeProfile.documents ?? [];
    if (docs.length === 0) {
      setSelectedDocId('');
      return;
    }
    if (!docs.some((d) => d.id === selectedDocId)) {
      const preferred =
        docs.find((d) => d.docRole === 'CONTRACT_DRAFT' || d.slot === 'CONTRACT') || docs[0];
      setSelectedDocId(preferred.id);
    }
  }, [activeProfile.documents, selectedDocId]);

  const selectedDoc = useMemo(
    () => (activeProfile.documents ?? []).find((d) => d.id === selectedDocId) ?? null,
    [activeProfile.documents, selectedDocId]
  );

  // Unified partner list from KB + Directory + Projects + existing Training profiles
  const partnerOptions = useMemo(() => {
    const map = new Map<
      string,
      { name: string; partnerType: 'CLIENT' | 'GENERAL_CONTRACTOR'; kbProfile?: PartnerKnowledgeProfile }
    >();

    for (const kb of kbProfiles) {
      const name = (kb.partnerName || '').trim();
      if (!name) continue;
      map.set(normalizePartnerMatchKey(name) || name.toLowerCase(), {
        name,
        partnerType: kb.partnerType || 'CLIENT',
        kbProfile: kb,
      });
    }
    for (const dir of partnerDirectory) {
      const name = (dir.name || '').trim();
      if (!name) continue;
      const key = normalizePartnerMatchKey(name) || name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, partnerType: 'CLIENT' });
      }
    }
    for (const proj of projects) {
      const name = (proj.client || '').trim();
      if (!name) continue;
      const key = normalizePartnerMatchKey(name) || name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, partnerType: 'CLIENT' });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [kbProfiles, partnerDirectory, projects]);

  const computedStages = useMemo(
    () => computeStageAmountsFromProfile(activeProfile),
    [activeProfile]
  );

  const filteredSavedProfiles = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        p.partnerName.toLowerCase().includes(q) ||
        p.packageType.toLowerCase().includes(q)
    );
  }, [profiles, savedSearch]);

  const contractDraftDoc = useMemo(
    () =>
      (activeProfile.documents ?? []).find(
        (d) => d.docRole === 'CONTRACT_DRAFT' || (d.slot === 'CONTRACT' && d.docRole !== 'SIGNED_REFERENCE')
      ) ?? null,
    [activeProfile.documents]
  );

  const sourceDocs = useMemo(
    () =>
      (activeProfile.documents ?? []).filter((d) =>
        d.docRole === 'SOURCE_BOQ' ||
        d.docRole === 'SOURCE_SCHEDULE' ||
        d.docRole === 'SOURCE_SETTLEMENT' ||
        d.docRole === 'SIGNED_REFERENCE'
      ),
    [activeProfile.documents]
  );

  const persistProfile = async (
    next: AiTrainingProfile,
    successText?: string
  ): Promise<void> => {
    setSavingProfile(true);
    const enrichedRules = mergeHighlightRulesIntoProfile(next, next.documents ?? []);
    const readyToPersist: AiTrainingProfile = {
      ...next,
      fieldRules: enrichedRules,
      updatedByName: currentUser.name,
    };
    activeProfileRef.current = readyToPersist;
    setActiveProfile(readyToPersist);
    try {
      const res = await upsertAiTrainingProfile(readyToPersist);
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
        text: err instanceof Error ? err.message : 'Không thể lưu bộ mẫu AI Training.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSelectPartnerName = (name: string) => {
    const clean = name.trim();
    const matchedKb = clean ? findPartnerKnowledgeProfileByName(clean) : undefined;
    const next: AiTrainingProfile = {
      ...activeProfileRef.current,
      partnerName: clean,
      partnerType: matchedKb?.partnerType || activeProfileRef.current.partnerType,
      partnerLegal: matchedKb?.partnerLegal
        ? { ...(activeProfileRef.current.partnerLegal ?? {}), ...matchedKb.partnerLegal }
        : activeProfileRef.current.partnerLegal,
    };
    activeProfileRef.current = next;
    setActiveProfile(next);
  };

  const handleOpenPartnerModal = (editCurrent: boolean) => {
    if (editCurrent && activeProfile.partnerName.trim()) {
      const existing = findPartnerKnowledgeProfileByName(activeProfile.partnerName);
      setPartnerModalInitial(existing ?? null);
    } else {
      setPartnerModalInitial(null);
    }
    setPartnerModalOpen(true);
  };

  const handleSaveBundle = async () => {
    const current = activeProfileRef.current;
    if (!current.partnerName.trim()) {
      setStatusNotice({
        type: 'error',
        text: 'Vui lòng chọn hoặc khai báo Đối tác trước khi lưu bộ mẫu.',
      });
      return;
    }
    const nowIso = new Date().toISOString();
    const finalized: AiTrainingProfile = {
      ...current,
      status: 'FINALIZED',
      finalizedAt: nowIso,
      finalizedByName: currentUser.name,
      lastScannedAt: nowIso,
    };
    await persistProfile(
      finalized,
      `Đã lưu bộ mẫu "${finalized.partnerName} — ${finalized.packageType}"`
    );
  };

  // UPLOAD 1: Hợp đồng mẫu (Mẫu CĐT / Mẫu Nikkoh) -> 1 Single-Pass call tự bóc đợt TT + Highlight 3 màu
  const handleUploadContractTemplate = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;

    const docId = `doc-contract-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const base = activeProfileRef.current;

    const stub: AiTrainingDocument = {
      id: docId,
      slot: 'CONTRACT',
      docRole: 'CONTRACT_DRAFT',
      contractOwnerType,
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

    const nextWithStub: AiTrainingProfile = {
      ...base,
      documents: [
        ...(base.documents ?? []).filter((d) => d.docRole !== 'CONTRACT_DRAFT'),
        stub,
      ],
      trainingAggregatedData: {
        ...(base.trainingAggregatedData ?? {}),
        contractOwnerType,
      },
    };
    activeProfileRef.current = nextWithStub;
    setActiveProfile(nextWithStub);
    setSelectedDocId(docId);
    setStatusNotice(null);

    try {
      setBusyMessage({
        stage: 'extracting',
        message: `Đang đọc Hợp đồng mẫu & tự tách các đợt thanh toán (${file.name})...`,
        percent: 20,
      });

      const storedMeta = await persistOriginalTrainingFile(
        docId,
        file,
        activeProfileRef.current.id
      );

      const res = await analyzeContractTemplateForTrainingWithAi({
        file,
        docId,
        contractOwnerType,
        partnerName: activeProfileRef.current.partnerName,
        onProgress: setBusyMessage,
      });

      const latest = activeProfileRef.current;
      const updatedDocs = (latest.documents ?? []).map((d) =>
        d.id === docId
          ? {
              ...d,
              fileUrl: storedMeta.fileUrl,
              originalFileBase64: storedMeta.originalFileBase64,
              fileFormat: res.fileFormat,
              language: res.language,
              parseStatus: (res.ok ? 'READY' : 'NEEDS_RESCAN') as AiTrainingDocument['parseStatus'],
              parseError: res.error,
              extractedText: res.extractedText,
              detectedHighlights: res.detectedHighlights,
              aiSummary: res.summary,
            }
          : d
      );

      const mergedPartnerLegal =
        res.partnerLegal && Object.values(res.partnerLegal).some(Boolean)
          ? {
              ...(latest.partnerLegal ?? {}),
              ...Object.fromEntries(
                Object.entries(res.partnerLegal).filter(([, v]) => Boolean(v))
              ),
            }
          : latest.partnerLegal;

      const updatedProfile: AiTrainingProfile = {
        ...latest,
        partnerName:
          latest.partnerName || res.partnerLegal?.companyName || latest.partnerName,
        partnerLegal: mergedPartnerLegal,
        documents: updatedDocs,
        learnedSummary: res.summary || latest.learnedSummary,
        trainingAggregatedData: {
          ...(latest.trainingAggregatedData ?? {}),
          contractOwnerType,
          paymentStages: res.paymentStages,
          contractSummary: res.summary,
        },
      };

      await persistProfile(
        updatedProfile,
        res.ok
          ? `AI đã đọc Hợp đồng & tạo ${res.paymentStages.length} đợt thanh toán`
          : undefined
      );
      if (!res.ok) {
        setStatusNotice({
          type: 'error',
          text: res.error || `Lỗi khi quét Hợp đồng "${file.name}".`,
        });
      }
    } finally {
      setBusyMessage(null);
      if (contractInputRef.current) contractInputRef.current.value = '';
    }
  };

  // UPLOAD 2: + Thêm hồ sơ nguồn (Báo giá BOQ / Tiến độ / Quyết toán / HĐ đã ký đối chiếu)
  const handleUploadSourceDocument = async (
    sourceType: SourceDocUploadType,
    fileList: FileList | null
  ) => {
    const file = fileList?.[0];
    if (!file) return;

    const metaDef = SOURCE_DOC_TYPES.find((s) => s.type === sourceType)!;
    const docId = `doc-src-${sourceType.toLowerCase()}-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const base = activeProfileRef.current;

    const slot =
      sourceType === 'BOQ' || sourceType === 'SETTLEMENT'
        ? 'SPECIAL_SHEETS'
        : sourceType === 'SIGNED_REFERENCE'
        ? 'CONTRACT'
        : 'ADDENDUM';

    const stub: AiTrainingDocument = {
      id: docId,
      slot,
      subType:
        sourceType === 'BOQ'
          ? 'BOQ'
          : sourceType === 'SETTLEMENT'
          ? 'SETTLEMENT'
          : undefined,
      docRole: metaDef.role,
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

    const nextWithStub: AiTrainingProfile = {
      ...base,
      documents: [
        ...(base.documents ?? []).filter((d) => d.docRole !== metaDef.role),
        stub,
      ],
    };
    activeProfileRef.current = nextWithStub;
    setActiveProfile(nextWithStub);
    setSelectedDocId(docId);
    setStatusNotice(null);

    try {
      setBusyMessage({
        stage: 'extracting',
        message: `Đang phân tích ${metaDef.label}: ${file.name}...`,
        percent: 25,
      });

      const storedMeta = await persistOriginalTrainingFile(
        docId,
        file,
        activeProfileRef.current.id
      );

      let extractedText = '';
      let fileFormat: AiTrainingDocument['fileFormat'] = stub.fileFormat;
      let detectedHighlights: AiTrainingHighlightSpan[] = [];
      let aiSummary = '';
      let ok = false;
      let errorMsg: string | undefined;

      const latestAgg = { ...(activeProfileRef.current.trainingAggregatedData ?? {}) };

      if (sourceType === 'BOQ') {
        const res = await analyzeSourceBoqForTrainingWithAi(file, setBusyMessage);
        ok = res.ok;
        errorMsg = res.error;
        fileFormat = res.fileFormat;
        extractedText = res.extractedText;
        if (res.ok && res.boq) {
          latestAgg.boq = res.boq;
          aiSummary = res.boq.summary || '';
        }
      } else if (sourceType === 'SCHEDULE') {
        const res = await analyzeSourceScheduleForTrainingWithAi(file, setBusyMessage);
        ok = res.ok;
        errorMsg = res.error;
        fileFormat = res.fileFormat;
        extractedText = res.extractedText;
        if (res.ok && res.schedule) {
          latestAgg.schedule = res.schedule;
          aiSummary = res.schedule.summaryText || '';
        }
      } else if (sourceType === 'SETTLEMENT') {
        const baseVal = latestAgg.boq?.totalAfterVat || undefined;
        const res = await analyzeSourceSettlementForTrainingWithAi(
          file,
          baseVal,
          setBusyMessage
        );
        ok = res.ok;
        errorMsg = res.error;
        fileFormat = res.fileFormat;
        extractedText = res.extractedText;
        if (res.ok && res.settlement) {
          latestAgg.settlement = res.settlement;
          aiSummary = res.settlement.summary || '';
        }
      } else if (sourceType === 'SIGNED_REFERENCE') {
        const draftText = contractDraftDoc?.extractedText;
        const res = await analyzeSignedReferenceForTrainingWithAi(
          file,
          docId,
          draftText,
          setBusyMessage
        );
        ok = res.ok;
        errorMsg = res.error;
        fileFormat = res.fileFormat;
        extractedText = res.extractedText;
        detectedHighlights = res.detectedHighlights;
        if (res.ok && res.signedReference) {
          latestAgg.signedReference = res.signedReference;
          aiSummary = res.signedReference.summary || '';
        }
      }

      const latest = activeProfileRef.current;
      const updatedDocs = (latest.documents ?? []).map((d) =>
        d.id === docId
          ? {
              ...d,
              fileUrl: storedMeta.fileUrl,
              originalFileBase64: storedMeta.originalFileBase64,
              fileFormat,
              language: detectDocumentLanguage(file.name, extractedText),
              parseStatus: (ok ? 'READY' : 'NEEDS_RESCAN') as AiTrainingDocument['parseStatus'],
              parseError: errorMsg,
              extractedText,
              detectedHighlights,
              aiSummary,
            }
          : d
      );

      const nextProfile: AiTrainingProfile = {
        ...latest,
        documents: updatedDocs,
        trainingAggregatedData: latestAgg,
      };

      const extraNote =
        sourceType === 'SETTLEMENT' && latestAgg.settlement?.variationAmount
          ? ' — Phát hiện Phát sinh, đã tự động đề xuất Phụ lục phát sinh ở Đợt 3'
          : '';

      await persistProfile(
        nextProfile,
        ok ? `Đã đọc xong ${metaDef.label}${extraNote}` : undefined
      );
      if (!ok) {
        setStatusNotice({
          type: 'error',
          text: errorMsg || `Không thể bóc tách ${metaDef.label}.`,
        });
      }
    } finally {
      setBusyMessage(null);
      if (sourceDocInputRef.current) sourceDocInputRef.current.value = '';
    }
  };

  // UPLOAD 3: Upload biểu mẫu cho từng đầu mục trong Đợt 1 / Đợt 2 / Đợt 3 -> Tự điền sẵn & hiện cột Phải
  const handleUploadStageForm = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    const target = pendingStageTarget;
    if (!file || !target) return;

    const slot = mapStageKeyToSlot(target.stageKey);
    const docId = `doc-stage-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const base = activeProfileRef.current;

    const stub: AiTrainingDocument = {
      id: docId,
      slot,
      docRole: 'STAGE_FORM',
      stageKey: target.stageKey,
      requiredDocTitle: target.requiredDocTitle,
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

    const nextWithStub: AiTrainingProfile = {
      ...base,
      documents: [
        ...(base.documents ?? []).filter(
          (d) =>
            !(
              d.docRole === 'STAGE_FORM' &&
              d.stageKey === target.stageKey &&
              d.requiredDocTitle === target.requiredDocTitle
            )
        ),
        stub,
      ],
    };
    activeProfileRef.current = nextWithStub;
    setActiveProfile(nextWithStub);
    setSelectedDocId(docId);
    setStatusNotice(null);

    try {
      setBusyMessage({
        stage: 'extracting',
        message: `Đang đọc & tự điền dữ liệu vào "${target.requiredDocTitle}"...`,
        percent: 30,
      });

      const storedMeta = await persistOriginalTrainingFile(
        docId,
        file,
        activeProfileRef.current.id
      );

      const res = await extractAndPreFillStageFormForTrainingWithAi({
        file,
        slot,
        docId,
        stageKey: target.stageKey,
        requiredDocTitle: target.requiredDocTitle,
        profile: activeProfileRef.current,
        onProgress: setBusyMessage,
      });

      const latest = activeProfileRef.current;
      const updatedDocs = (latest.documents ?? []).map((d) =>
        d.id === docId
          ? {
              ...d,
              fileUrl: storedMeta.fileUrl,
              originalFileBase64: storedMeta.originalFileBase64,
              fileFormat: res.fileFormat,
              language: res.language,
              parseStatus: (res.ok ? 'READY' : 'NEEDS_RESCAN') as AiTrainingDocument['parseStatus'],
              parseError: res.error,
              extractedText: res.extractedText,
              preFilledText: res.preFilledText,
              autoFillPreview: res.autoFillPreview,
              detectedHighlights: res.detectedHighlights,
              columnRules: res.columnRules,
              aiSummary:
                res.autoFillPreview.length > 0
                  ? `Đã tự động điền ${res.autoFillPreview.length} trường từ dữ liệu Hợp đồng, BOQ & Quyết toán.`
                  : 'Đã nạp biểu mẫu chuẩn — dùng Bút 3 màu bên trên để bôi đen các vị trí cần điền.',
            }
          : d
      );

      await persistProfile(
        { ...latest, documents: updatedDocs },
        res.ok
          ? `Đã nạp "${target.requiredDocTitle}" (tự điền ${res.autoFillPreview.length} trường)`
          : undefined
      );
      if (!res.ok) {
        setStatusNotice({
          type: 'error',
          text: res.error || `Không thể đọc "${file.name}".`,
        });
      }
    } finally {
      setBusyMessage(null);
      setPendingStageTarget(null);
      if (stageFormInputRef.current) stageFormInputRef.current.value = '';
    }
  };

  // Viewer Highlight Handlers (3-color brush)
  const handleAddHighlightToSelectedDoc = async (payload: {
    text: string;
    contextExcerpt: string;
    brushCategory: AiTrainingHighlightBrushCategory;
    fieldKey: string;
    fieldLabel: string;
  }) => {
    if (!selectedDoc) return;
    const newSpan: AiTrainingHighlightSpan = {
      id: `hl-manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      text: payload.text,
      color: mapBrushCategoryToColor(payload.brushCategory),
      brushCategory: payload.brushCategory,
      fieldKey: payload.fieldKey,
      fieldLabel: payload.fieldLabel,
      language: selectedDoc.language || 'VN',
      sourceDocId: selectedDoc.id,
      sourceDocName: selectedDoc.fileName,
      slot: selectedDoc.slot,
      contextExcerpt: payload.contextExcerpt,
      confirmed: true,
    };
    const nextDocs = (activeProfileRef.current.documents ?? []).map((d) =>
      d.id === selectedDoc.id
        ? { ...d, detectedHighlights: [...(d.detectedHighlights ?? []), newSpan] }
        : d
    );
    await persistProfile({ ...activeProfileRef.current, documents: nextDocs });
  };

  const handleUpdateHighlightOnSelectedDoc = async (
    highlightId: string,
    patch: Partial<AiTrainingHighlightSpan>
  ) => {
    if (!selectedDoc) return;
    const nextDocs = (activeProfileRef.current.documents ?? []).map((d) =>
      d.id === selectedDoc.id
        ? {
            ...d,
            detectedHighlights: (d.detectedHighlights ?? []).map((h) =>
              h.id === highlightId ? { ...h, ...patch } : h
            ),
          }
        : d
    );
    await persistProfile({ ...activeProfileRef.current, documents: nextDocs });
  };

  const handleDeleteHighlightOnSelectedDoc = async (highlightId: string) => {
    if (!selectedDoc) return;
    const nextDocs = (activeProfileRef.current.documents ?? []).map((d) =>
      d.id === selectedDoc.id
        ? {
            ...d,
            detectedHighlights: (d.detectedHighlights ?? []).filter(
              (h) => h.id !== highlightId
            ),
          }
        : d
    );
    await persistProfile({ ...activeProfileRef.current, documents: nextDocs });
  };

  const handleChangeSelectedDocLanguage = async (lang: AiTrainingLanguage) => {
    if (!selectedDoc) return;
    const nextDocs = (activeProfileRef.current.documents ?? []).map((d) =>
      d.id === selectedDoc.id ? { ...d, language: lang } : d
    );
    await persistProfile({ ...activeProfileRef.current, documents: nextDocs });
  };

  const handleRescanSelectedDoc = async () => {
    if (!selectedDoc) return;
    setRescanningDocId(selectedDoc.id);
    try {
      const res = await rescanTrainingDocumentFromStored(selectedDoc, setBusyMessage);
      if (!res.ok) {
        setStatusNotice({ type: 'error', text: res.error || 'Quét lại thất bại.' });
        return;
      }
      const nextDocs = (activeProfileRef.current.documents ?? []).map((d) =>
        d.id === selectedDoc.id
          ? {
              ...d,
              parseStatus: 'READY' as const,
              parseError: undefined,
              extractedText: res.extractedText || d.extractedText,
              detectedHighlights:
                res.detectedHighlights.length > 0
                  ? res.detectedHighlights.map((h) => ({
                      ...h,
                      brushCategory: mapColorToBrushCategory(h),
                    }))
                  : d.detectedHighlights,
              columnRules: res.columnRules,
            }
          : d
      );
      await persistProfile(
        { ...activeProfileRef.current, documents: nextDocs },
        `Đã quét lại thành công "${selectedDoc.fileName}"`
      );
    } finally {
      setRescanningDocId(null);
      setBusyMessage(null);
    }
  };

  const handleRemoveDocument = async (docId: string) => {
    const target = (activeProfileRef.current.documents ?? []).find((d) => d.id === docId);
    const nextDocs = (activeProfileRef.current.documents ?? []).filter((d) => d.id !== docId);
    const nextAgg = { ...(activeProfileRef.current.trainingAggregatedData ?? {}) };
    if (target?.docRole === 'SOURCE_BOQ') delete nextAgg.boq;
    if (target?.docRole === 'SOURCE_SCHEDULE') delete nextAgg.schedule;
    if (target?.docRole === 'SOURCE_SETTLEMENT') delete nextAgg.settlement;
    if (target?.docRole === 'SIGNED_REFERENCE') delete nextAgg.signedReference;
    if (target?.docRole === 'CONTRACT_DRAFT') delete nextAgg.paymentStages;

    await persistProfile(
      { ...activeProfileRef.current, documents: nextDocs, trainingAggregatedData: nextAgg },
      'Đã gỡ tài liệu khỏi bộ mẫu'
    );
  };

  const handleUpdateStagePercent = (stageId: string, pct: number) => {
    const currentStages = computedStages.map((s) =>
      s.id === stageId ? { ...s, percent: Math.max(0, Math.min(100, pct)) } : s
    );
    const next: AiTrainingProfile = {
      ...activeProfileRef.current,
      trainingAggregatedData: {
        ...(activeProfileRef.current.trainingAggregatedData ?? {}),
        contractOwnerType,
        paymentStages: currentStages,
      },
    };
    activeProfileRef.current = next;
    setActiveProfile(next);
  };

  const handleAddStageDocTitle = (stageId: string) => {
    const title = (newStageDocInputs[stageId] || '').trim();
    if (!title) return;
    const currentStages = computedStages.map((s) =>
      s.id === stageId && !s.requiredDocuments.includes(title)
        ? { ...s, requiredDocuments: [...s.requiredDocuments, title] }
        : s
    );
    const next: AiTrainingProfile = {
      ...activeProfileRef.current,
      trainingAggregatedData: {
        ...(activeProfileRef.current.trainingAggregatedData ?? {}),
        contractOwnerType,
        paymentStages: currentStages,
      },
    };
    activeProfileRef.current = next;
    setActiveProfile(next);
    setNewStageDocInputs((prev) => ({ ...prev, [stageId]: '' }));
  };

  const handleDeleteProfile = async (id: string) => {
    await deleteAiTrainingProfile(id);
    const remaining = loadAiTrainingProfiles();
    setProfiles(remaining);
    setPendingDeleteId(null);
    if (activeProfile.id === id) {
      const fallback = remaining[0] ?? createEmptyProfile(currentUser.name);
      activeProfileRef.current = fallback;
      setActiveProfile(fallback);
    }
    setStatusNotice({ type: 'info', text: 'Đã xóa bộ mẫu khỏi thư viện AI Training.' });
  };

  if (!isAuthorized) {
    return (
      <div className="max-w-3xl mx-auto my-12 bg-white border border-slate-200 rounded-xl p-8 text-center">
        <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900 mb-1">
          Phân hệ giới hạn quyền truy cập
        </h2>
        <p className="text-sm text-slate-500">
          Chức năng AI Training chỉ dành cho Giám đốc (Super Admin) và Kế toán trưởng.
        </p>
      </div>
    );
  }

  const agg = activeProfile.trainingAggregatedData;
  const matchedKbProfile = activeProfile.partnerName.trim()
    ? findPartnerKnowledgeProfileByName(activeProfile.partnerName)
    : undefined;

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900">
      {/* Hidden File Inputs */}
      <input
        ref={contractInputRef}
        type="file"
        accept=".docx,.doc,.rtf,.pdf,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => handleUploadContractTemplate(e.target.files)}
      />
      <input
        ref={sourceDocInputRef}
        type="file"
        accept={
          SOURCE_DOC_TYPES.find((s) => s.type === activeSourceUploadType)?.accept ||
          '.xlsx,.xls,.csv,.docx,.pdf,.png,.jpg,.jpeg'
        }
        className="hidden"
        onChange={(e) => handleUploadSourceDocument(activeSourceUploadType, e.target.files)}
      />
      <input
        ref={stageFormInputRef}
        type="file"
        accept=".docx,.doc,.rtf,.xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => handleUploadStageForm(e.target.files)}
      />

      {/* Top Workspace Bar */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3">
        <div className="max-w-[1680px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Quay lại
              </button>
            )}
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <CircuitBrainIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 truncate">
                AI Training — Huấn luyện Bộ Mẫu Hợp đồng & Thanh Quyết toán
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {activeProfile.partnerName
                  ? `${activeProfile.partnerName} · ${activeProfile.packageType || 'Fit-out'}`
                  : 'Chọn hoặc khai báo đối tác để bắt đầu'}
                {' · '}
                <span className="tabular-nums">
                  {(activeProfile.documents ?? []).length} tài liệu
                </span>
                {' · '}
                {activeProfile.status === 'FINALIZED' ? 'Đã chốt chuẩn' : 'Bản nháp'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSavedList((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                showSavedList
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Bộ mẫu đã lưu (<span className="tabular-nums">{profiles.length}</span>)
              {showSavedList ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                const fresh = createEmptyProfile(currentUser.name);
                activeProfileRef.current = fresh;
                setActiveProfile(fresh);
                setSelectedDocId('');
                setStatusNotice({
                  type: 'info',
                  text: 'Đã tạo bộ mẫu mới — chọn hoặc khai báo đối tác ở cột trái.',
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Bộ mẫu mới
            </button>

            <button
              type="button"
              disabled={syncingCloud}
              onClick={async () => {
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
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {syncingCloud ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Cloud className="w-3.5 h-3.5" />
              )}
              Đồng bộ
            </button>

            <button
              type="button"
              disabled={savingProfile}
              onClick={handleSaveBundle}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {savingProfile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              Lưu bộ mẫu
            </button>
          </div>
        </div>
      </div>

      {/* Saved Templates Collapsible Bar */}
      {showSavedList && (
        <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3">
          <div className="max-w-[1680px] mx-auto space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative w-full sm:w-80">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={savedSearch}
                  onChange={(e) => setSavedSearch(e.target.value)}
                  placeholder="Tìm theo tên đối tác hoặc loại hình dự án..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowSavedList(false)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Thu gọn
              </button>
            </div>

            {filteredSavedProfiles.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Chưa có bộ mẫu nào khớp từ khóa tìm kiếm.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {filteredSavedProfiles.map((p) => {
                  const isCurrent = p.id === activeProfile.id;
                  return (
                    <div
                      key={p.id}
                      className={`border rounded-lg p-2.5 text-xs flex items-start justify-between gap-2 transition-colors ${
                        isCurrent
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          activeProfileRef.current = p;
                          setActiveProfile(p);
                          setSelectedDocId('');
                          setShowSavedList(false);
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="font-semibold text-slate-900 truncate">
                          {p.partnerName || '(Chưa đặt tên đối tác)'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {p.packageType || 'Fit-out'} ·{' '}
                          <span className="tabular-nums">{(p.documents ?? []).length}</span> tệp ·{' '}
                          {p.status === 'FINALIZED' ? 'Đã chốt' : 'Nháp'}
                        </div>
                      </button>

                      {pendingDeleteId === p.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(p.id)}
                            className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold"
                          >
                            Xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="px-1.5 py-0.5 rounded border border-slate-200 text-[10px]"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(p.id)}
                          title="Xóa bộ mẫu"
                          className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Progress & Notice Banners */}
      <div className="max-w-[1680px] mx-auto px-4 lg:px-6 pt-3 space-y-2">
        {busyMessage && (
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-800 font-medium">
              <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" />
              <span>{busyMessage.message}</span>
            </div>
            {typeof busyMessage.percent === 'number' && (
              <span className="tabular-nums font-semibold text-slate-600">
                {busyMessage.percent}%
              </span>
            )}
          </div>
        )}

        {statusNotice && (
          <div
            className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
              statusNotice.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : statusNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : statusNotice.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <Sparkles className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <span>{statusNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="p-0.5 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* MAIN 2-COLUMN WORKSPACE (~38% Left / ~62% Right) */}
      <div className="max-w-[1680px] mx-auto px-4 lg:px-6 py-4 grid grid-cols-1 lg:grid-cols-[38%_1fr] gap-5 items-start">
        {/* ==================== CỘT TRÁI (~38%) ==================== */}
        <div className="space-y-4 min-w-0">
          {/* KHU VỰC 1: CHỌN / KHAI BÁO ĐỐI TÁC & LOẠI HÌNH DỰ ÁN */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-500" />
                1. Đối tác & Loại hình dự án
              </h2>
              <button
                type="button"
                onClick={() => handleOpenPartnerModal(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                + Khai báo đối tác
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <select
                  value={activeProfile.partnerName}
                  onChange={(e) => handleSelectPartnerName(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-slate-400"
                >
                  <option value="">-- Chọn đối tác từ Danh bạ hệ thống --</option>
                  {activeProfile.partnerName &&
                    !partnerOptions.some(
                      (o) =>
                        o.name.toLowerCase() === activeProfile.partnerName.trim().toLowerCase()
                    ) && (
                      <option value={activeProfile.partnerName}>
                        {activeProfile.partnerName}
                      </option>
                    )}
                  {partnerOptions.map((opt) => (
                    <option key={opt.name} value={opt.name}>
                      {opt.name}
                      {opt.partnerType === 'GENERAL_CONTRACTOR' ? ' (Tổng thầu)' : ' (CĐT)'}
                    </option>
                  ))}
                </select>
                {matchedKbProfile && (
                  <button
                    type="button"
                    onClick={() => handleOpenPartnerModal(true)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    Sửa hồ sơ
                  </button>
                )}
              </div>

              {(activeProfile.partnerLegal?.taxCode ||
                activeProfile.partnerLegal?.representative ||
                activeProfile.partnerLegal?.address) && (
                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                  {activeProfile.partnerLegal?.taxCode && (
                    <>
                      MST:{' '}
                      <span className="font-mono font-medium text-slate-800">
                        {activeProfile.partnerLegal.taxCode}
                      </span>
                    </>
                  )}
                  {activeProfile.partnerLegal?.representative && (
                    <>
                      {activeProfile.partnerLegal?.taxCode ? ' · ' : ''}
                      Đại diện: <span className="font-medium">{activeProfile.partnerLegal.representative}</span>
                    </>
                  )}
                  {activeProfile.partnerLegal?.address && (
                    <>
                      {(activeProfile.partnerLegal?.taxCode ||
                        activeProfile.partnerLegal?.representative)
                        ? ' · '
                        : ''}
                      {activeProfile.partnerLegal.address}
                    </>
                  )}
                </p>
              )}
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="block text-xs font-medium text-slate-700">
                Loại hình dự án
              </label>
              <input
                type="text"
                value={activeProfile.packageType}
                onChange={(e) => {
                  const next = { ...activeProfileRef.current, packageType: e.target.value };
                  activeProfileRef.current = next;
                  setActiveProfile(next);
                }}
                placeholder="VD: Fit-out, Cải tạo, Phá dỡ..."
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-slate-400"
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {PROJECT_TYPE_PRESETS.map((preset) => {
                  const active =
                    activeProfile.packageType.trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        const next = { ...activeProfileRef.current, packageType: preset };
                        activeProfileRef.current = next;
                        setActiveProfile(next);
                      }}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* KHU VỰC 2: NẠP HỢP ĐỒNG MẪU & + THÊM HỒ SƠ NGUỒN */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-slate-500" />
                2. Hợp đồng mẫu & Hồ sơ nguồn
              </h2>
            </div>

            {/* 2A: Hợp đồng mẫu (Mẫu CĐT / Mẫu Nikkoh) + Upload */}
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setContractOwnerType('CLIENT')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      contractOwnerType === 'CLIENT'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mẫu Chủ đầu tư
                  </button>
                  <button
                    type="button"
                    onClick={() => setContractOwnerType('NIKKOH')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      contractOwnerType === 'NIKKOH'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mẫu Nikkoh
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => contractInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload HĐ
                </button>
              </div>

              {contractDraftDoc ? (
                <div
                  onClick={() => setSelectedDocId(contractDraftDoc.id)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                    selectedDocId === contractDraftDoc.id
                      ? 'border-slate-900 bg-white'
                      : 'border-slate-200 bg-white/80 hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {contractDraftDoc.fileName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {contractDraftDoc.contractOwnerType === 'NIKKOH'
                        ? 'Mẫu Nikkoh'
                        : 'Mẫu Chủ đầu tư'}
                      {' · '}
                      <span className="tabular-nums">
                        {(contractDraftDoc.detectedHighlights ?? []).length}
                      </span>{' '}
                      vùng đánh dấu
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveDocument(contractDraftDoc.id);
                    }}
                    className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Tải lên Hợp đồng (.docx, .pdf, ảnh) — AI đọc ngay 1 lần để tách % từng đợt & danh sách hồ sơ yêu cầu.
                </p>
              )}
            </div>

            {/* 2B: + Thêm hồ sơ nguồn */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Hồ sơ nguồn đi kèm (tự tổng hợp vào Hợp đồng)
                </span>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowSourceMenu((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    + Thêm hồ sơ
                  </button>
                  {showSourceMenu && (
                    <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg z-20 p-1.5 space-y-1">
                      {SOURCE_DOC_TYPES.map((st) => (
                        <button
                          key={st.type}
                          type="button"
                          onClick={() => {
                            setActiveSourceUploadType(st.type);
                            setShowSourceMenu(false);
                            window.setTimeout(() => sourceDocInputRef.current?.click(), 0);
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 transition-colors"
                        >
                          <div className="text-xs font-semibold text-slate-900">{st.label}</div>
                          <div className="text-[11px] text-slate-500 leading-snug">{st.hint}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Aggregated quick facts from BOQ / Schedule / Settlement */}
              {(agg?.boq || agg?.schedule || agg?.settlement || agg?.signedReference) && (
                <div className="space-y-1.5">
                  {agg?.boq && (
                    <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50/60 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                          Báo giá (BOQ)
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900">
                          {formatVND(agg.boq.totalAfterVat)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {agg.boq.quoteNumber ? `Số ${agg.boq.quoteNumber} · ` : ''}
                        {agg.boq.quoteDate ? `${formatDateVN(agg.boq.quoteDate)} · ` : ''}
                        <span className="tabular-nums">{agg.boq.boqItems?.length || 0}</span> đầu việc
                      </p>
                    </div>
                  )}

                  {agg?.schedule && (
                    <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50/60 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-sky-700" />
                          Bảng Tiến độ
                        </span>
                        <span className="tabular-nums text-slate-700">
                          {agg.schedule.durationDays ? `${agg.schedule.durationDays} ngày` : 'Đã đọc'}
                        </span>
                      </div>
                      {(agg.schedule.startDate || agg.schedule.endDate) && (
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {agg.schedule.startDate ? formatDateVN(agg.schedule.startDate) : '...'} →{' '}
                          {agg.schedule.endDate ? formatDateVN(agg.schedule.endDate) : '...'}
                        </p>
                      )}
                    </div>
                  )}

                  {agg?.settlement && (
                    <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50/60 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">Bảng Quyết toán</span>
                        <span className="font-semibold tabular-nums text-slate-900">
                          {formatVND(agg.settlement.settlementValue)}
                        </span>
                      </div>
                      {agg.settlement.variationAmount !== 0 && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 font-medium">
                          Phát sinh:{' '}
                          <span className="tabular-nums font-semibold">
                            {formatVND(agg.settlement.variationAmount)}
                          </span>{' '}
                          → AI đã tự động đề xuất Phụ lục Hợp đồng phát sinh ở Đợt 3.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Clickable list of uploaded source files */}
              {sourceDocs.length > 0 && (
                <div className="space-y-1.5">
                  {sourceDocs.map((doc) => {
                    const roleInfo = SOURCE_DOC_TYPES.find((s) => s.role === doc.docRole);
                    return (
                      <div
                        key={doc.id}
                        onClick={() => setSelectedDocId(doc.id)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer text-xs transition-colors ${
                          selectedDocId === doc.id
                            ? 'border-slate-900 bg-slate-50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {doc.fileName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {roleInfo?.label || 'Hồ sơ nguồn'}
                            {doc.parseStatus === 'PARSING' && ' · Đang đọc...'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveDocument(doc.id);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* KHU VỰC 3: CÁC ĐỢT THANH TOÁN TỰ SINH TỪ HỢP ĐỒNG */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-slate-500" />
                3. Các đợt thanh toán (từ Hợp đồng)
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {computedStages.length} đợt
              </span>
            </div>

            <div className="space-y-3">
              {computedStages.map((stage) => {
                const stageDocs = (activeProfile.documents ?? []).filter(
                  (d) => d.docRole === 'STAGE_FORM' && d.stageKey === stage.stageKey
                );

                return (
                  <div
                    key={stage.id}
                    className="border border-slate-200 rounded-lg p-3 space-y-2.5 bg-slate-50/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {stage.stageName}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                          <span>Tỷ lệ:</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={stage.percent}
                            onChange={(e) =>
                              handleUpdateStagePercent(stage.id, Number(e.target.value) || 0)
                            }
                            className="w-12 px-1 py-0.5 text-center border border-slate-200 rounded bg-white text-slate-900 font-semibold tabular-nums text-[11px]"
                          />
                          <span>%</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold tabular-nums text-slate-900">
                          {stage.amount && stage.amount > 0
                            ? formatVND(stage.amount)
                            : 'Chờ BOQ / Quyết toán'}
                        </div>
                      </div>
                    </div>

                    {/* Danh sách đầu mục hồ sơ đề xuất + nút Upload từng đầu mục */}
                    <div className="space-y-1.5">
                      {stage.requiredDocuments.map((docTitle) => {
                        const uploadedDoc = stageDocs.find(
                          (d) => d.requiredDocTitle === docTitle
                        );
                        const isSelected = uploadedDoc && selectedDocId === uploadedDoc.id;

                        return (
                          <div
                            key={docTitle}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                              isSelected
                                ? 'border-slate-900 bg-white'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (uploadedDoc) setSelectedDocId(uploadedDoc.id);
                              }}
                              className={`text-left min-w-0 flex-1 ${
                                uploadedDoc ? 'cursor-pointer' : 'cursor-default'
                              }`}
                            >
                              <div className="font-medium text-slate-800 truncate">{docTitle}</div>
                              {uploadedDoc ? (
                                <div className="text-[11px] text-emerald-700 truncate">
                                  {uploadedDoc.fileName}
                                  {uploadedDoc.autoFillPreview &&
                                  uploadedDoc.autoFillPreview.length > 0
                                    ? ` · Tự điền ${uploadedDoc.autoFillPreview.length} trường`
                                    : ''}
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-400">
                                  Chưa nạp biểu mẫu
                                </div>
                              )}
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingStageTarget({
                                    stageKey: stage.stageKey,
                                    requiredDocTitle: docTitle,
                                  });
                                  window.setTimeout(() => stageFormInputRef.current?.click(), 0);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Upload className="w-3 h-3" />
                                {uploadedDoc ? 'Đổi file' : 'Upload'}
                              </button>
                              {uploadedDoc && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDocument(uploadedDoc.id)}
                                  title="Gỡ file"
                                  className="p-1 text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Thêm đầu mục hồ sơ nhanh */}
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <input
                        type="text"
                        value={newStageDocInputs[stage.id] || ''}
                        onChange={(e) =>
                          setNewStageDocInputs((prev) => ({
                            ...prev,
                            [stage.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddStageDocTitle(stage.id);
                          }
                        }}
                        placeholder="+ Thêm đầu mục hồ sơ..."
                        className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddStageDocTitle(stage.id)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Thêm
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* ==================== CỘT PHẢI (~62%) — TRÌNH XEM FORM & HIGHLIGHT 3 MÀU ==================== */}
        <div className="min-w-0 lg:sticky lg:top-4 space-y-3">
          <AiTrainingDocViewer
            doc={selectedDoc}
            activeBrush={activeBrush}
            onChangeBrush={setActiveBrush}
            onAddHighlight={handleAddHighlightToSelectedDoc}
            onUpdateHighlight={handleUpdateHighlightOnSelectedDoc}
            onDeleteHighlight={handleDeleteHighlightOnSelectedDoc}
            onChangeLanguage={handleChangeSelectedDocLanguage}
            onRescanDoc={selectedDoc ? handleRescanSelectedDoc : undefined}
            rescanning={Boolean(selectedDoc && rescanningDocId === selectedDoc.id)}
            aggregatedData={agg}
          />

          {/* Compact Learned Rules Summary */}
          {(activeProfile.fieldRules ?? []).length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  Quy tắc trường đã ghi nhớ cho bộ mẫu ({activeProfile.fieldRules.length})
                </span>
                <span className="text-slate-500">
                  Tự động đồng bộ khi bấm &ldquo;Lưu bộ mẫu&rdquo;
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {activeProfile.fieldRules.slice(0, 9).map((rule) => (
                  <div
                    key={rule.id}
                    className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50/70 min-w-0"
                  >
                    <div className="font-medium text-slate-800 truncate">{rule.fieldLabel}</div>
                    <div className="text-[11px] text-slate-500 truncate">{rule.sampleValue}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Exact Contract-Tab Partner Declaration Modal */}
      <PartnerProfileModal
        isOpen={partnerModalOpen}
        initialProfile={partnerModalInitial}
        defaultPartnerName={activeProfile.partnerName}
        currentUser={currentUser}
        onClose={() => setPartnerModalOpen(false)}
        onSaved={(savedProfile) => {
          setKbProfiles(loadPartnerKnowledgeBase());
          const next: AiTrainingProfile = {
            ...activeProfileRef.current,
            partnerName: savedProfile.partnerName,
            partnerType: savedProfile.partnerType,
            partnerLegal: savedProfile.partnerLegal,
          };
          activeProfileRef.current = next;
          setActiveProfile(next);
          setStatusNotice({
            type: 'success',
            text: `Đã lưu & đồng bộ thông tin đối tác "${savedProfile.partnerName}" với Danh bạ hệ thống.`,
          });
        }}
        onDeleted={() => {
          setKbProfiles(loadPartnerKnowledgeBase());
        }}
      />
    </div>
  );
};
