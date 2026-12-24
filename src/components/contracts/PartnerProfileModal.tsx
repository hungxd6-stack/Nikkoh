import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  PartnerChangeNotice,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerKnowledgeTemplateCategory,
  PartnerLegalInfo,
  PartnerSignatoryPerson,
  PartnerSignatoryScope,
  Project,
  UserAccount,
} from '../../types/nikkoh';
import {
  buildClientReferenceKnowledge,
  ClientHistoricalFormSample,
  DEFAULT_NIKKOH_LEGAL_INFO,
  deletePartnerKnowledgeProfile,
  extractTemplatePlaceholders,
  loadPartnerKnowledgeBase,
  savePartnerKnowledgeProfile,
  saveSilentClientTemplate,
} from '../../utils/contractWorkflow';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  MAX_INLINE_BASE64_BYTES,
} from '../../utils/formatPreservingExport';
import {
  analyzePartnerSingleDocumentWithAi,
  extractTemplateTextFromFile,
} from '../../services/contractAiService';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import {
  CHU_DAU_TU_TABLE,
  deleteChuDauTuByIds,
  profileToChuDauTuRow,
  upsertChuDauTu,
} from '../../services/supabaseService';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import { formatDateVN } from '../../utils/formatters';

type PartnerProfileWithMeta = PartnerKnowledgeProfile & {
  legalBranches?: unknown[];
  hiddenTemplateKeys?: string[];
};

function normalizeHiddenTemplateKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const norm = item.trim().toLowerCase();
      if (norm) out.add(norm);
    }
  }
  return Array.from(out);
}

async function fetchExistingChuDauTuMeta(id: string): Promise<{
  legalBranches: unknown[];
  hiddenTemplateKeys: string[];
}> {
  if (!isSupabaseConfigured || !supabase || !id) {
    return { legalBranches: [], hiddenTemplateKeys: [] };
  }
  try {
    const { data, error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .select('du_lieu_chi_tiet')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return { legalBranches: [], hiddenTemplateKeys: [] };
    let detail: Record<string, unknown> = {};
    const rawDetail = (data as { du_lieu_chi_tiet?: unknown }).du_lieu_chi_tiet;
    if (rawDetail && typeof rawDetail === 'object') {
      detail = rawDetail as Record<string, unknown>;
    } else if (typeof rawDetail === 'string') {
      try {
        const parsed = JSON.parse(rawDetail) as unknown;
        if (parsed && typeof parsed === 'object') {
          detail = parsed as Record<string, unknown>;
        }
      } catch {
        detail = {};
      }
    }
    const legalBranches = Array.isArray(detail.legalBranches) ? detail.legalBranches : [];
    const hiddenTemplateKeys = normalizeHiddenTemplateKeys(
      detail.hiddenTemplateKeys ?? detail.hidden_template_keys
    );
    return { legalBranches, hiddenTemplateKeys };
  } catch {
    return { legalBranches: [], hiddenTemplateKeys: [] };
  }
}

async function persistChuDauTuPreservingMeta(
  profile: PartnerProfileWithMeta
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  const normalizedHidden = normalizeHiddenTemplateKeys(profile.hiddenTemplateKeys);
  const preservedBranches = Array.isArray(profile.legalBranches) ? profile.legalBranches : [];
  const res = await upsertChuDauTu(profile as Parameters<typeof upsertChuDauTu>[0]);
  if (!res.ok) return res;
  try {
    const row = profileToChuDauTuRow(profile as Parameters<typeof profileToChuDauTuRow>[0]);
    const normalizedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
      profile.partnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT';
    const nextDetail: Record<string, unknown> = {
      ...(row.du_lieu_chi_tiet ?? {}),
      partnerType: normalizedPartnerType,
      legalBranches: preservedBranches,
      hiddenTemplateKeys: normalizedHidden,
    };
    const { error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .update({ du_lieu_chi_tiet: nextDetail })
      .eq('id', profile.id);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể đồng bộ dữ liệu chi tiết lên Supabase.',
    };
  }
}

async function fetchProjectContractSummariesForModal(): Promise<Project[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const res = await supabase
      .from('du_an')
      .select(
        'id, ma_du_an, ten_du_an, chu_dau_tu, contract_management:sample_header->_contractManagement'
      );
    let rows: Array<Record<string, unknown>> = [];
    if (!res.error && Array.isArray(res.data)) {
      rows = res.data as Array<Record<string, unknown>>;
    } else {
      const fallback = await supabase
        .from('du_an')
        .select('id, ma_du_an, ten_du_an, chu_dau_tu, sample_header');
      if (fallback.error || !Array.isArray(fallback.data)) return [];
      rows = (fallback.data as Array<Record<string, unknown>>).map((r) => {
        const header = r.sample_header as Record<string, unknown> | null | undefined;
        return {
          ...r,
          contract_management: header?._contractManagement ?? null,
        };
      });
    }
    return rows.map(
      (r) =>
        ({
          id: String(r.id || ''),
          code: String(r.ma_du_an || ''),
          name: String(r.ten_du_an || ''),
          client: String(r.chu_dau_tu || ''),
          contractManagement:
            r.contract_management && typeof r.contract_management === 'object'
              ? r.contract_management
              : undefined,
        }) as unknown as Project
    );
  } catch {
    return [];
  }
}

interface PartnerProfileModalProps {
  isOpen: boolean;
  initialProfile: PartnerKnowledgeProfile | null;
  extraDeleteIds?: string[];
  allProjects?: Project[];
  defaultPartnerName?: string;
  currentUser: UserAccount;
  onClose: () => void;
  onSaved?: (savedProfile: PartnerKnowledgeProfile) => void;
  onDeleted?: (deletedId: string) => void;
}

const WORK_CATEGORY_PRESETS = [
  'Thi công Fit-out tổng thể',
  'Cải tạo / Thay sàn',
  'Thi công M&E',
  'Cung cấp nội thất rời',
  'Biển hiệu & Ngoại thất',
];

const CATEGORY_OPTIONS: Array<{
  value: PartnerKnowledgeTemplateCategory;
  label: string;
  phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
}> = [
  { value: 'CONTRACT', label: 'Hợp đồng mẫu', phase: 'BOTH' },
  { value: 'CHANGE_NOTICE', label: '📢 Thông báo thay đổi thông tin từ CĐT', phase: 'BOTH' },
  { value: 'QUOTATION', label: 'Báo giá / BOQ mẫu', phase: 'BOTH' },
  { value: 'ADVANCE_REQUEST', label: 'Đề nghị Tạm ứng', phase: 'STAGE_2' },
  { value: 'ACCEPTANCE_70', label: 'Biên bản Nghiệm thu 70%', phase: 'STAGE_2' },
  { value: 'VOLUME_ACCEPTANCE', label: 'Biên bản Nghiệm thu khối lượng', phase: 'STAGE_2' },
  { value: 'PAYMENT_REQUEST', label: 'Đề nghị Thanh toán', phase: 'STAGE_2' },
  { value: 'HANDOVER', label: 'Biên bản Bàn giao', phase: 'STAGE_3' },
  { value: 'SETTLEMENT', label: 'Hồ sơ Quyết toán', phase: 'STAGE_3' },
  { value: 'OTHER', label: 'Biểu mẫu khác', phase: 'BOTH' },
];

const CATEGORY_LABEL_MAP: Record<PartnerKnowledgeTemplateCategory, string> =
  CATEGORY_OPTIONS.reduce(
    (acc, item) => {
      acc[item.value] = item.label;
      return acc;
    },
    {} as Record<PartnerKnowledgeTemplateCategory, string>
  );

const SIGNATORY_SCOPE_OPTIONS: Array<{ value: PartnerSignatoryScope; label: string }> = [
  { value: 'ACCEPTANCE', label: 'Ký BB nghiệm thu' },
  { value: 'VOLUME', label: 'Xác nhận khối lượng' },
  { value: 'HANDOVER', label: 'Ký bàn giao' },
  { value: 'CONTRACT', label: 'Ký Hợp đồng' },
];

const SIGNATORY_SCOPE_LABEL_MAP: Record<PartnerSignatoryScope, string> = {
  ACCEPTANCE: 'Ký BB nghiệm thu',
  VOLUME: 'Xác nhận khối lượng',
  HANDOVER: 'Ký bàn giao',
  CONTRACT: 'Ký Hợp đồng',
};

export const PartnerProfileModal: React.FC<PartnerProfileModalProps> = ({
  isOpen,
  initialProfile,
  extraDeleteIds,
  allProjects: allProjectsProp,
  defaultPartnerName = '',
  currentUser,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const isEditingExisting = Boolean(initialProfile?.id);
  const [profileId, setProfileId] = useState<string>(
    initialProfile?.id || `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const [partnerName, setPartnerName] = useState<string>(
    initialProfile?.partnerName || defaultPartnerName
  );
  const [partnerType, setPartnerType] = useState<'CLIENT' | 'GENERAL_CONTRACTOR'>(
    initialProfile?.partnerType || 'CLIENT'
  );
  const [partnerLegal, setPartnerLegal] = useState<PartnerLegalInfo>(
    initialProfile?.partnerLegal || { companyName: defaultPartnerName }
  );
  const buildInitialNikkohLegal = (src?: PartnerLegalInfo): PartnerLegalInfo => ({
    ...DEFAULT_NIKKOH_LEGAL_INFO,
    ...(src ?? {}),
    companyName: src?.companyName || DEFAULT_NIKKOH_LEGAL_INFO.companyName,
    companyNameEn: src?.companyNameEn || DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn,
    title: src?.title || DEFAULT_NIKKOH_LEGAL_INFO.title,
    titleEn: src?.titleEn || DEFAULT_NIKKOH_LEGAL_INFO.titleEn,
  });

  const [nikkohLegal, setNikkohLegal] = useState<PartnerLegalInfo>(() =>
    buildInitialNikkohLegal(initialProfile?.nikkohLegal)
  );
  const [showNikkohLegal, setShowNikkohLegal] = useState(false);

  const [signatories, setSignatories] = useState<PartnerSignatoryPerson[]>(
    initialProfile?.signatories ?? []
  );
  const [changeNotices, setChangeNotices] = useState<PartnerChangeNotice[]>(
    initialProfile?.changeNotices ?? []
  );
  const [templates, setTemplates] = useState<PartnerKnowledgeTemplate[]>(
    initialProfile?.templates ?? []
  );

  // Add / edit signatory inline state
  const [showSignatoryForm, setShowSignatoryForm] = useState(false);
  const [editingSigId, setEditingSigId] = useState<string | null>(null);
  const [sigName, setSigName] = useState('');
  const [sigTitle, setSigTitle] = useState('');
  const [sigTitleEn, setSigTitleEn] = useState('');
  const [sigPhone, setSigPhone] = useState('');
  const [sigEmail, setSigEmail] = useState('');
  const [sigScopes, setSigScopes] = useState<PartnerSignatoryScope[]>([
    'ACCEPTANCE',
    'VOLUME',
    'HANDOVER',
  ]);
  const [sigNote, setSigNote] = useState('');

  // Add individual template / document form state
  const [showAddDocForm, setShowAddDocForm] = useState(false);
  const [docCategory, setDocCategory] = useState<PartnerKnowledgeTemplateCategory>('CONTRACT');
  const [docWorkCategory, setDocWorkCategory] = useState('Thi công Fit-out tổng thể');
  const [docTitle, setDocTitle] = useState('');
  const [busyUploadingDoc, setBusyUploadingDoc] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');
  const [isDraggingDoc, setIsDraggingDoc] = useState(false);
  const docFileInputRef = useRef<HTMLInputElement | null>(null);

  // Delete partner confirmation & feedback
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [deletingPartner, setDeletingPartner] = useState(false);
  const [hiddenTemplateKeys, setHiddenTemplateKeys] = useState<string[]>(() =>
    normalizeHiddenTemplateKeys((initialProfile as PartnerProfileWithMeta | null)?.hiddenTemplateKeys)
  );
  const [preservedBranches, setPreservedBranches] = useState<unknown[]>(() =>
    Array.isArray((initialProfile as PartnerProfileWithMeta | null)?.legalBranches)
      ? ((initialProfile as PartnerProfileWithMeta).legalBranches ?? [])
      : []
  );
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const initMeta = initialProfile as PartnerProfileWithMeta | null;
    setProfileId(
      initialProfile?.id || `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    );
    setPartnerName(initialProfile?.partnerName || defaultPartnerName);
    setPartnerType(initialProfile?.partnerType || 'CLIENT');
    setPartnerLegal(initialProfile?.partnerLegal || { companyName: defaultPartnerName });
    setNikkohLegal(buildInitialNikkohLegal(initialProfile?.nikkohLegal));
    setSignatories(initialProfile?.signatories ?? []);
    setChangeNotices(initialProfile?.changeNotices ?? []);
    setTemplates(initialProfile?.templates ?? []);
    setHiddenTemplateKeys(normalizeHiddenTemplateKeys(initMeta?.hiddenTemplateKeys));
    setPreservedBranches(Array.isArray(initMeta?.legalBranches) ? initMeta.legalBranches : []);
    setShowSignatoryForm(false);
    setEditingSigId(null);
    setShowAddDocForm(false);
    setConfirmDeleteOpen(false);
    setSavingProfile(false);
    setDeletingPartner(false);
    setFeedback(null);
  }, [isOpen, initialProfile, defaultPartnerName]);

  const [fetchedProjects, setFetchedProjects] = useState<Project[]>([]);
  useEffect(() => {
    if (!isOpen) return;
    if (allProjectsProp && allProjectsProp.length > 0) return;
    let cancelled = false;
    void fetchProjectContractSummariesForModal().then((list) => {
      if (!cancelled && list.length > 0) setFetchedProjects(list);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, allProjectsProp]);

  const effectiveProjects = useMemo(
    () => (allProjectsProp && allProjectsProp.length > 0 ? allProjectsProp : fetchedProjects),
    [allProjectsProp, fetchedProjects]
  );

  const hiddenKeySet = useMemo(
    () => new Set(normalizeHiddenTemplateKeys(hiddenTemplateKeys)),
    [hiddenTemplateKeys]
  );

  const visibleDirectTemplates = useMemo(() => {
    if (hiddenKeySet.size === 0) return templates;
    return templates.filter((tpl) => {
      const idKey = (tpl.id || '').trim().toLowerCase();
      const kbIdKey = idKey ? `ref-kb-${idKey}` : '';
      const titleKey = (tpl.title || '').trim().toLowerCase();
      const fileKey = (tpl.fileName || '').trim().toLowerCase();
      if (idKey && hiddenKeySet.has(idKey)) return false;
      if (kbIdKey && hiddenKeySet.has(kbIdKey)) return false;
      if (titleKey && hiddenKeySet.has(titleKey)) return false;
      if (fileKey && hiddenKeySet.has(fileKey)) return false;
      return true;
    });
  }, [templates, hiddenKeySet]);

  const historicalProjectSamples = useMemo<ClientHistoricalFormSample[]>(() => {
    const effectiveName = (
      partnerName ||
      partnerLegal.companyName ||
      defaultPartnerName ||
      ''
    ).trim();
    if (!effectiveName || effectiveProjects.length === 0) return [];
    const snapshotProfile: PartnerKnowledgeProfile = {
      id: profileId,
      partnerName: effectiveName,
      partnerType,
      partnerLegal: { ...partnerLegal, companyName: partnerLegal.companyName || effectiveName },
      nikkohLegal,
      signatories,
      changeNotices,
      templates: visibleDirectTemplates,
      updatedAt: initialProfile?.updatedAt || new Date().toISOString(),
    };
    const ref = buildClientReferenceKnowledge({
      clientName: effectiveName,
      taxCode: partnerLegal.taxCode,
      allProjects: effectiveProjects,
      partnerProfile: snapshotProfile,
    });
    const directSignatures = new Set(
      visibleDirectTemplates.map(
        (t) => `${(t.title || '').trim().toLowerCase()}::${(t.fileName || '').trim().toLowerCase()}`
      )
    );
    return ref.samples.filter((doc) => {
      if (doc.id.startsWith('ref-kb-')) return false;
      const sig = `${(doc.title || '').trim().toLowerCase()}::${(doc.fileName || '').trim().toLowerCase()}`;
      if (directSignatures.has(sig)) return false;
      const idKey = (doc.id || '').trim().toLowerCase();
      const titleKey = (doc.title || '').trim().toLowerCase();
      const fileKey = (doc.fileName || '').trim().toLowerCase();
      if (idKey && hiddenKeySet.has(idKey)) return false;
      if (titleKey && hiddenKeySet.has(titleKey)) return false;
      if (fileKey && hiddenKeySet.has(fileKey)) return false;
      return true;
    });
  }, [
    partnerName,
    partnerLegal,
    defaultPartnerName,
    effectiveProjects,
    profileId,
    partnerType,
    nikkohLegal,
    signatories,
    changeNotices,
    visibleDirectTemplates,
    initialProfile?.updatedAt,
    hiddenKeySet,
  ]);

  const historicalSamplesGroupedByProject = useMemo(() => {
    const groups = new Map<string, ClientHistoricalFormSample[]>();
    for (const s of historicalProjectSamples) {
      const key = (s.sourceLabel || s.sourceProjectCode || 'Dự án cũ').trim();
      const arr = groups.get(key) ?? [];
      arr.push(s);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [historicalProjectSamples]);

  const totalVisibleDocsCount =
    visibleDirectTemplates.length + historicalProjectSamples.length;

  const templatesGroupedByWorkCategory = useMemo(() => {
    const groups = new Map<string, PartnerKnowledgeTemplate[]>();
    for (const tpl of visibleDirectTemplates) {
      const key = (tpl.workCategory || '').trim() || 'Hồ sơ & Biểu mẫu chung';
      const arr = groups.get(key) ?? [];
      arr.push(tpl);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [visibleDirectTemplates]);

  if (!isOpen) return null;

  const resetSignatoryForm = () => {
    setEditingSigId(null);
    setSigName('');
    setSigTitle('');
    setSigTitleEn('');
    setSigPhone('');
    setSigEmail('');
    setSigScopes(['ACCEPTANCE', 'VOLUME', 'HANDOVER']);
    setSigNote('');
    setShowSignatoryForm(false);
  };

  const handleEditSignatory = (sig: PartnerSignatoryPerson) => {
    setEditingSigId(sig.id);
    setSigName(sig.fullName);
    setSigTitle(sig.title);
    setSigTitleEn(sig.titleEn || '');
    setSigPhone(sig.phone || '');
    setSigEmail(sig.email || '');
    setSigScopes(sig.scopes.length > 0 ? sig.scopes : ['ACCEPTANCE']);
    setSigNote(sig.note || '');
    setShowSignatoryForm(true);
  };

  const handleSaveSignatory = () => {
    if (!sigName.trim()) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Họ tên nhân sự quản lý / người ký.' });
      return;
    }
    const nextItem: PartnerSignatoryPerson = {
      id: editingSigId || `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fullName: sigName.trim(),
      title: sigTitle.trim() || 'Quản lý dự án CĐT',
      titleEn: sigTitleEn.trim() || undefined,
      phone: sigPhone.trim() || undefined,
      email: sigEmail.trim() || undefined,
      scopes: sigScopes.length > 0 ? sigScopes : ['ACCEPTANCE'],
      note: sigNote.trim() || undefined,
    };
    setSignatories((prev) =>
      editingSigId
        ? prev.map((s) => (s.id === editingSigId ? nextItem : s))
        : [...prev, nextItem]
    );
    resetSignatoryForm();
    setFeedback(null);
  };

  const toggleSigScope = (scope: PartnerSignatoryScope) => {
    setSigScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleUploadSingleDoc = async (file?: File | null) => {
    if (!file) return;
    const effectiveName = partnerName.trim() || partnerLegal.companyName?.trim() || defaultPartnerName;
    if (!effectiveName) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng nhập Tên Chủ đầu tư / Tổng thầu ở Mục 1 trước khi tải lên tài liệu.',
      });
      return;
    }

    setBusyUploadingDoc(true);
    setAiProgressText('');
    setFeedback(null);
    try {
      const catMeta =
        CATEGORY_OPTIONS.find((c) => c.value === docCategory) ?? CATEGORY_OPTIONS[0];
      const finalTitle =
        docTitle.trim() ||
        `${catMeta.label.replace(/^📢\s*/, '')} — ${file.name.replace(/\.[^.]+$/, '')}`;
      const finalWorkCategory = docWorkCategory.trim() || 'Hồ sơ & Biểu mẫu chung';

      let fileUrl: string | undefined;
      let originalFileBase64: string | undefined;
      const format = detectOfficeFormat(file.name, file.type);
      const tplId = `partner-tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      if (format) {
        const buf = await file.arrayBuffer();
        cacheOriginalFileBuffer(tplId, buf);
        if (buf.byteLength <= MAX_INLINE_BASE64_BYTES) {
          originalFileBase64 = arrayBufferToBase64(buf);
        }
      }
      try {
        const up = await uploadFileToNikkohStorage(file, 'contract-templates');
        if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
      } catch {
        // Tiếp tục chạy AI
      }

      const rawText = await extractTemplateTextFromFile(file);
      const aiRes = await analyzePartnerSingleDocumentWithAi({
        file,
        category: docCategory,
        docTitle: finalTitle,
        partnerName: effectiveName,
        partnerType,
        onProgress: (p) => setAiProgressText(p.message),
      });

      const now = new Date().toISOString();
      let nextLegal = { ...partnerLegal };
      let nextNikkoh = { ...nikkohLegal };
      let nextSignatories = [...signatories];
      let nextNotices = [...changeNotices];

      if (aiRes.ok && aiRes.data) {
        const extL = aiRes.data.partnerLegal;
        if (extL) {
          const preferNew = docCategory === 'CHANGE_NOTICE';
          const mergeField = (incoming?: string, existing?: string) => {
            const inc = (incoming || '').trim();
            const cur = (existing || '').trim();
            return preferNew ? inc || cur : cur || inc;
          };
          nextLegal = {
            companyName: mergeField(extL.companyName, nextLegal.companyName),
            companyNameEn: mergeField(extL.companyNameEn, nextLegal.companyNameEn),
            taxCode: mergeField(extL.taxCode, nextLegal.taxCode),
            address: mergeField(extL.address, nextLegal.address),
            addressEn: mergeField(extL.addressEn, nextLegal.addressEn),
            representative: mergeField(extL.representative, nextLegal.representative),
            title: mergeField(extL.title, nextLegal.title),
            titleEn: mergeField(extL.titleEn, nextLegal.titleEn),
            bankAccount: mergeField(extL.bankAccount, nextLegal.bankAccount),
            bankName: mergeField(extL.bankName, nextLegal.bankName),
            phone: mergeField(extL.phone, nextLegal.phone),
            email: mergeField(extL.email, nextLegal.email),
          };
        }

        const extN = aiRes.data.nikkohLegal;
        if (extN) {
          nextNikkoh = {
            companyName: nextNikkoh.companyName || extN.companyName || DEFAULT_NIKKOH_LEGAL_INFO.companyName,
            companyNameEn:
              nextNikkoh.companyNameEn || extN.companyNameEn || DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn,
            taxCode: nextNikkoh.taxCode || extN.taxCode,
            address: nextNikkoh.address || extN.address,
            addressEn: nextNikkoh.addressEn || extN.addressEn,
            representative: nextNikkoh.representative || extN.representative,
            title: nextNikkoh.title || extN.title || DEFAULT_NIKKOH_LEGAL_INFO.title,
            titleEn: nextNikkoh.titleEn || extN.titleEn || DEFAULT_NIKKOH_LEGAL_INFO.titleEn,
            bankAccount: nextNikkoh.bankAccount || extN.bankAccount,
            bankName: nextNikkoh.bankName || extN.bankName,
          };
        }

        if (aiRes.data.signatories && aiRes.data.signatories.length > 0) {
          for (const inc of aiRes.data.signatories) {
            if (!inc.fullName?.trim()) continue;
            const exists = nextSignatories.some(
              (s) => s.fullName.trim().toLowerCase() === inc.fullName.trim().toLowerCase()
            );
            if (!exists) {
              nextSignatories.push({
                ...inc,
                id: inc.id || `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              });
            }
          }
        }

        if (docCategory === 'CHANGE_NOTICE') {
          nextNotices = [
            {
              id: `notice-${Date.now()}`,
              title: finalTitle,
              effectiveDate: aiRes.data.effectiveDate || now.slice(0, 10),
              fileName: file.name,
              fileUrl,
              summary: aiRes.data.summary || `Thông báo thay đổi từ ${effectiveName}`,
              rawText: rawText.slice(0, 12000),
              updatedAt: now,
              updatedByName: currentUser.name,
            },
            ...nextNotices,
          ];
        }
      }

      const newTpl: PartnerKnowledgeTemplate = {
        id: tplId,
        owner: 'CLIENT',
        phase: catMeta.phase,
        category: docCategory,
        workCategory: finalWorkCategory,
        title: finalTitle,
        clientName: effectiveName,
        fileName: file.name,
        fileUrl,
        originalFileBase64,
        originalFileMimeType: file.type || undefined,
        originalFileFormat: format ?? undefined,
        content: rawText,
        placeholders: extractTemplatePlaceholders(rawText),
        uploadedByName: currentUser.name,
        uploadedAt: now,
      };

      saveSilentClientTemplate(effectiveName, newTpl);

      const nextTemplates = [newTpl, ...templates];
      setPartnerLegal(nextLegal);
      setNikkohLegal(nextNikkoh);
      setSignatories(nextSignatories);
      setChangeNotices(nextNotices);
      setTemplates(nextTemplates);
      setDocTitle('');
      setShowAddDocForm(false);

      // Nếu nạp lại file trùng tên/id với mẫu đã từng ẩn thì bỏ ẩn mẫu đó
      const newlyUploadedKeys = new Set(
        [newTpl.id, newTpl.title, newTpl.fileName]
          .map((k) => (k || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const localExisting = loadPartnerKnowledgeBase().find((p) => p.id === profileId) as
        | PartnerProfileWithMeta
        | undefined;
      const remoteMeta = isEditingExisting
        ? await fetchExistingChuDauTuMeta(profileId)
        : { legalBranches: [], hiddenTemplateKeys: [] };
      const mergedBranches =
        preservedBranches.length > 0
          ? preservedBranches
          : Array.isArray(localExisting?.legalBranches) && localExisting.legalBranches.length > 0
          ? localExisting.legalBranches
          : remoteMeta.legalBranches;
      const mergedHiddenKeys = normalizeHiddenTemplateKeys([
        ...hiddenTemplateKeys,
        ...(localExisting?.hiddenTemplateKeys ?? []),
        ...remoteMeta.hiddenTemplateKeys,
      ]).filter((k) => !newlyUploadedKeys.has(k));

      setHiddenTemplateKeys(mergedHiddenKeys);
      setPreservedBranches(mergedBranches);

      // Lưu ngay để không bị mất file vừa tải lên và bảo toàn legalBranches + hiddenTemplateKeys
      const savedProfile: PartnerProfileWithMeta = {
        id: profileId,
        partnerName: effectiveName,
        partnerType,
        partnerLegal: { ...nextLegal, companyName: nextLegal.companyName || effectiveName },
        nikkohLegal: nextNikkoh,
        signatories: nextSignatories,
        changeNotices: nextNotices,
        latestChangeNoticeSummary: nextNotices[0]?.summary,
        templates: nextTemplates,
        learnedSummary: initialProfile?.learnedSummary,
        referenceStandards: initialProfile?.referenceStandards ?? localExisting?.referenceStandards,
        legalBranches: mergedBranches,
        hiddenTemplateKeys: mergedHiddenKeys,
        updatedAt: now,
        updatedByName: currentUser.name,
      };
      savePartnerKnowledgeProfile(savedProfile, { syncRemote: false });
      const syncRes = await persistChuDauTuPreservingMeta(savedProfile);
      onSaved?.(savedProfile);

      setFeedback({
        type: syncRes.ok ? 'ok' : 'err',
        text: syncRes.ok
          ? docCategory === 'CHANGE_NOTICE'
            ? `AI đã đọc Thông báo thay đổi "${file.name}", tự động cập nhật pháp nhân & đồng bộ lên Supabase.`
            : `Đã tải lên "${finalTitle}" (${finalWorkCategory}), AI đọc xong & đồng bộ lên Supabase.`
          : `Đã tải lên "${finalTitle}" nhưng lỗi đồng bộ bảng chu_dau_tu: ${syncRes.error || 'Lỗi kết nối'}.`,
      });
    } finally {
      setBusyUploadingDoc(false);
      if (docFileInputRef.current) docFileInputRef.current.value = '';
    }
  };

  const handleSaveProfile = async () => {
    const cleanName = partnerName.trim() || partnerLegal.companyName?.trim() || '';
    if (!cleanName) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Tên Chủ đầu tư / Tổng thầu.' });
      return;
    }
    setSavingProfile(true);
    setFeedback(null);
    try {
      const localExisting = loadPartnerKnowledgeBase().find((p) => p.id === profileId) as
        | PartnerProfileWithMeta
        | undefined;
      const remoteMeta = isEditingExisting
        ? await fetchExistingChuDauTuMeta(profileId)
        : { legalBranches: [], hiddenTemplateKeys: [] };
      const mergedBranches =
        preservedBranches.length > 0
          ? preservedBranches
          : Array.isArray(localExisting?.legalBranches) && localExisting.legalBranches.length > 0
          ? localExisting.legalBranches
          : remoteMeta.legalBranches;
      const mergedHiddenKeys = normalizeHiddenTemplateKeys([
        ...hiddenTemplateKeys,
        ...(localExisting?.hiddenTemplateKeys ?? []),
        ...remoteMeta.hiddenTemplateKeys,
      ]);

      const now = new Date().toISOString();
      const savedProfile: PartnerProfileWithMeta = {
        id: profileId,
        partnerName: cleanName,
        partnerType,
        partnerLegal: {
          ...partnerLegal,
          companyName: partnerLegal.companyName?.trim() || cleanName,
        },
        nikkohLegal,
        signatories,
        changeNotices,
        latestChangeNoticeSummary: changeNotices[0]?.summary,
        templates,
        learnedSummary: initialProfile?.learnedSummary,
        referenceStandards:
          initialProfile?.referenceStandards ?? localExisting?.referenceStandards,
        legalBranches: mergedBranches,
        hiddenTemplateKeys: mergedHiddenKeys,
        updatedAt: now,
        updatedByName: currentUser.name,
      };
      const syncRes = await persistChuDauTuPreservingMeta(savedProfile);
      if (!syncRes.ok) {
        setFeedback({
          type: 'err',
          text: `Không thể lưu lên bảng chu_dau_tu trên Supabase: ${syncRes.error || 'Lỗi kết nối'}.`,
        });
        return;
      }
      savePartnerKnowledgeProfile(savedProfile, { syncRemote: false });
      onSaved?.(savedProfile);
      onClose();
    } finally {
      setSavingProfile(false);
    }
  };

  const handleConfirmDeletePartner = async () => {
    setDeletingPartner(true);
    setFeedback(null);
    try {
      const idsToDelete = Array.from(
        new Set([profileId, ...(extraDeleteIds ?? [])].map((id) => (id || '').trim()).filter(Boolean))
      );
      const delRes = await deleteChuDauTuByIds(idsToDelete);
      if (!delRes.ok) {
        setFeedback({
          type: 'err',
          text: `Không thể xóa đối tác trên bảng chu_dau_tu (Supabase): ${delRes.error || 'Lỗi kết nối'}.`,
        });
        return;
      }
      for (const id of idsToDelete) {
        deletePartnerKnowledgeProfile(id, { syncRemote: false });
      }
      onDeleted?.(profileId);
      onClose();
    } finally {
      setDeletingPartner(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-5"
      onClick={onClose}
      data-testid="partner-profile-modal-backdrop"
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        data-testid="partner-profile-modal"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold text-slate-900 truncate">
                {isEditingExisting
                  ? partnerName || 'Hồ sơ Chủ đầu tư / Tổng thầu'
                  : 'Thêm Chủ đầu tư / Tổng thầu mới'}
              </h2>
              <p className="text-xs text-slate-500">
                Đồng bộ tự động lên Supabase · AI dùng làm chuẩn điền Hợp đồng &amp; Hồ sơ Thanh quyết toán
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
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

          {/* MỤC 1: THÔNG TIN PHÁP NHÂN CHỦ ĐẦU TƯ / TỔNG THẦU */}
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-indigo-600" />
                1. Thông tin Pháp nhân Đối tác
              </h3>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setPartnerType('CLIENT')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    partnerType === 'CLIENT'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Chủ đầu tư
                </button>
                <button
                  type="button"
                  onClick={() => setPartnerType('GENERAL_CONTRACTOR')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    partnerType === 'GENERAL_CONTRACTOR'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tổng thầu
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Cặp Tên Công ty Song Ngữ Việt - Anh */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Tên Tiếng Việt *
                </label>
                <input
                  type="text"
                  value={partnerName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPartnerName(val);
                    setPartnerLegal((prev) => ({ ...prev, companyName: val }));
                  }}
                  placeholder="VD: Đại học RMIT Việt Nam"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-indigo-700 mb-1">
                  Tên Tiếng Anh (English Name)
                </label>
                <input
                  type="text"
                  value={partnerLegal.companyNameEn || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, companyNameEn: e.target.value }))
                  }
                  placeholder="VD: RMIT University Vietnam"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Cặp Địa chỉ Trụ sở Song Ngữ Việt - Anh */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Địa chỉ Tiếng Việt
                </label>
                <input
                  type="text"
                  value={partnerLegal.address || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, address: e.target.value }))
                  }
                  placeholder="Địa chỉ xuất hóa đơn / ghi trên Hợp đồng"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-indigo-700 mb-1">
                  Địa chỉ Tiếng Anh (English Address)
                </label>
                <input
                  type="text"
                  value={partnerLegal.addressEn || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, addressEn: e.target.value }))
                  }
                  placeholder="VD: 702 Nguyen Van Linh, District 7, HCMC, Vietnam"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Mã số thuế (MST)
                </label>
                <input
                  type="text"
                  value={partnerLegal.taxCode || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, taxCode: e.target.value }))
                  }
                  placeholder="VD: 0312345678"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Người đại diện pháp luật (Họ tên)
                </label>
                <input
                  type="text"
                  value={partnerLegal.representative || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, representative: e.target.value }))
                  }
                  placeholder="VD: Ông Nguyễn Văn A"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Cặp Chức vụ Người đại diện Song Ngữ Việt - Anh */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Chức vụ Tiếng Việt
                </label>
                <input
                  type="text"
                  value={partnerLegal.title || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="VD: Tổng Giám đốc / Giám đốc cơ sở"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-indigo-700 mb-1">
                  Chức vụ Tiếng Anh (English Title)
                </label>
                <input
                  type="text"
                  value={partnerLegal.titleEn || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, titleEn: e.target.value }))
                  }
                  placeholder="VD: General Director / Campus Director"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Số tài khoản ngân hàng
                </label>
                <input
                  type="text"
                  value={partnerLegal.bankAccount || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, bankAccount: e.target.value }))
                  }
                  placeholder="Số tài khoản doanh nghiệp"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Tên Ngân hàng &amp; Chi nhánh
                </label>
                <input
                  type="text"
                  value={partnerLegal.bankName || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, bankName: e.target.value }))
                  }
                  placeholder="VD: Vietcombank — CN TP.HCM"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Số điện thoại
                </label>
                <input
                  type="text"
                  value={partnerLegal.phone || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  placeholder="Số điện thoại công ty / liên hệ"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Email liên hệ / nhận hóa đơn
                </label>
                <input
                  type="email"
                  value={partnerLegal.email || ''}
                  onChange={(e) =>
                    setPartnerLegal((prev) => ({ ...prev, email: e.target.value }))
                  }
                  placeholder="VD: accounting@company.vn"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            {/* Pháp nhân Nikkoh chuẩn áp dụng với đối tác này (Song ngữ Việt - Anh) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowNikkohLegal((v) => !v)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-slate-700 hover:bg-slate-100/70 transition-colors cursor-pointer"
              >
                <span>Thông tin pháp nhân Nikkoh chuẩn áp dụng với đối tác này (Việt / Anh)</span>
                {showNikkohLegal ? (
                  <ChevronUp className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                )}
              </button>
              {showNikkohLegal && (
                <div className="px-3.5 pb-3.5 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-200/70">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Tên Tiếng Việt (Nikkoh)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.companyName || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, companyName: e.target.value }))
                      }
                      placeholder="Công ty Cổ phần Xây dựng và Thương mại Nikkoh"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-700 mb-0.5">
                      Tên Tiếng Anh (English Name)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.companyNameEn || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, companyNameEn: e.target.value }))
                      }
                      placeholder="NIKKOH CONSTRUCTION AND TRADING JSC"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Địa chỉ Tiếng Việt (Nikkoh)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.address || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, address: e.target.value }))
                      }
                      placeholder="Địa chỉ trụ sở Nikkoh (Tiếng Việt)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-700 mb-0.5">
                      Địa chỉ Tiếng Anh (English Address)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.addressEn || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, addressEn: e.target.value }))
                      }
                      placeholder="Nikkoh office address in English"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      MST Nikkoh
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.taxCode || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, taxCode: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Người đại diện Nikkoh (Họ tên)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.representative || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, representative: e.target.value }))
                      }
                      placeholder="Họ tên Giám đốc"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Chức vụ Tiếng Việt
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.title || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder="Giám đốc"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-700 mb-0.5">
                      Chức vụ Tiếng Anh (English Title)
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.titleEn || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, titleEn: e.target.value }))
                      }
                      placeholder="Director"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Số tài khoản Nikkoh
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.bankAccount || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, bankAccount: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Ngân hàng Nikkoh
                    </label>
                    <input
                      type="text"
                      value={nikkohLegal.bankName || ''}
                      onChange={(e) =>
                        setNikkohLegal((prev) => ({ ...prev, bankName: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* MỤC 2: NHÂN SỰ QUẢN LÝ / NGƯỜI KÝ PHÍA ĐỐI TÁC */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-indigo-600" />
                2. Nhân sự Quản lý / Người có thẩm quyền ký ({signatories.length})
              </h3>
              <button
                type="button"
                onClick={() => {
                  resetSignatoryForm();
                  setShowSignatoryForm(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm người ký
              </button>
            </div>

            {showSignatoryForm && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Họ và tên *
                    </label>
                    <input
                      type="text"
                      value={sigName}
                      onChange={(e) => setSigName(e.target.value)}
                      placeholder="VD: Trần Minh Quân"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Chức vụ Tiếng Việt
                    </label>
                    <input
                      type="text"
                      value={sigTitle}
                      onChange={(e) => setSigTitle(e.target.value)}
                      placeholder="VD: Quản lý dự án / Giám sát CĐT"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-indigo-700 mb-1">
                      Chức vụ Tiếng Anh (English Position)
                    </label>
                    <input
                      type="text"
                      value={sigTitleEn}
                      onChange={(e) => setSigTitleEn(e.target.value)}
                      placeholder="VD: Project Manager / Site Supervisor"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Số điện thoại
                    </label>
                    <input
                      type="text"
                      value={sigPhone}
                      onChange={(e) => setSigPhone(e.target.value)}
                      placeholder="SĐT liên hệ"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Email
                    </label>
                    <input
                      type="email"
                      value={sigEmail}
                      onChange={(e) => setSigEmail(e.target.value)}
                      placeholder="Email công việc"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600">
                    Phạm vi được quyền ký (AI tự động điền vào Biên bản):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {SIGNATORY_SCOPE_OPTIONS.map((opt) => {
                      const active = sigScopes.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => toggleSigScope(opt.value)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={resetSignatoryForm}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSignatory}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {editingSigId ? 'Cập nhật nhân sự' : 'Lưu nhân sự'}
                  </button>
                </div>
              </div>
            )}

            {signatories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
                Chưa có nhân sự ký phía đối tác. Nhấn <strong>+ Thêm người ký</strong> để AI tự động điền đúng tên &amp; chức vụ (Việt / Anh) trên Biên bản nghiệm thu, Khối lượng và Bàn giao.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
                {signatories.map((sig) => (
                  <div
                    key={sig.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/70"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="font-extrabold text-slate-900">{sig.fullName}</span>
                        <span className="text-slate-500">
                          · {sig.title}
                          {sig.titleEn ? ` / ${sig.titleEn}` : ''}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-5">
                        {sig.phone && <span>SĐT: {sig.phone}</span>}
                        {sig.email && <span>{sig.email}</span>}
                        <span className="text-indigo-700 font-semibold">
                          {sig.scopes.map((sc) => SIGNATORY_SCOPE_LABEL_MAP[sc]).join(' · ')}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditSignatory(sig)}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSignatories((prev) => prev.filter((s) => s.id !== sig.id))
                        }
                        title="Xóa nhân sự"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* MỤC 3: HỢP ĐỒNG MẪU & FORM TÀI LIỆU THEO THỂ LOẠI HẠNG MỤC CÔNG VIỆC */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" />
                3. Hợp đồng mẫu &amp; Form tài liệu theo Thể loại công việc ({totalVisibleDocsCount})
              </h3>
              <button
                type="button"
                onClick={() => setShowAddDocForm((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm tài liệu / Form mẫu
              </button>
            </div>

            {showAddDocForm && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Phân loại tài liệu
                    </label>
                    <select
                      value={docCategory}
                      onChange={(e) =>
                        setDocCategory(e.target.value as PartnerKnowledgeTemplateCategory)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Thể loại hạng mục công việc
                    </label>
                    <input
                      type="text"
                      value={docWorkCategory}
                      onChange={(e) => setDocWorkCategory(e.target.value)}
                      placeholder="VD: Thi công Fit-out tổng thể, Cải tạo / Thay sàn..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-slate-500 mr-1">Gợi ý nhanh:</span>
                    {WORK_CATEGORY_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDocWorkCategory(preset)}
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                          docWorkCategory === preset
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Tên giấy tờ / Mẫu tài liệu (để trống sẽ tự lấy theo tên file)
                    </label>
                    <input
                      type="text"
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                      placeholder="VD: Hợp đồng Fit-out cửa hàng chuẩn 2026 / Form ĐNTT Đợt 2..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!busyUploadingDoc) setIsDraggingDoc(true);
                  }}
                  onDragLeave={() => setIsDraggingDoc(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingDoc(false);
                    if (busyUploadingDoc) return;
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) void handleUploadSingleDoc(dropped);
                  }}
                  className={`rounded-xl border-2 border-dashed p-3 flex flex-wrap items-center justify-between gap-2 transition-colors ${
                    isDraggingDoc
                      ? 'border-indigo-500 bg-indigo-50'
                      : 'border-indigo-200 bg-white/80'
                  }`}
                >
                  <input
                    ref={docFileInputRef}
                    type="file"
                    accept=".docx,.doc,.rtf,.xlsx,.xls,.csv,.pdf,.txt,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => void handleUploadSingleDoc(e.target.files?.[0])}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAddDocForm(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                  >
                    Đóng biểu mẫu
                  </button>
                  <button
                    type="button"
                    disabled={busyUploadingDoc}
                    onClick={() => docFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer"
                  >
                    {busyUploadingDoc ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {aiProgressText || '🤖 AI đang tự động rà soát & đối chiếu với Hợp đồng chính và Báo giá...'}
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        Kéo thả hoặc chọn tệp tải lên (Tự động AI quét)
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Thông báo thay đổi thông tin từ CĐT */}
            {changeNotices.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-2">
                <div className="text-[11px] font-extrabold text-rose-900 flex items-center gap-1.5">
                  <BellRing className="w-3.5 h-3.5 text-rose-600" />
                  Thông báo thay đổi thông tin từ CĐT ({changeNotices.length})
                </div>
                <div className="space-y-1.5">
                  {changeNotices.map((notice) => (
                    <div
                      key={notice.id}
                      className="rounded-lg bg-white border border-rose-200/80 px-3 py-2 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-slate-900">
                          {notice.title}{' '}
                          {notice.effectiveDate && (
                            <span className="text-[11px] font-normal text-slate-500">
                              · Hiệu lực {formatDateVN(notice.effectiveDate)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-700 leading-relaxed">
                          {notice.summary}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setChangeNotices((prev) => prev.filter((n) => n.id !== notice.id))
                        }
                        title="Xóa thông báo"
                        className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Danh sách tài liệu phân nhóm theo Thể loại hạng mục công việc & Hồ sơ dự án cũ */}
            {totalVisibleDocsCount === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-xs text-slate-500">
                Chưa có Hợp đồng mẫu hoặc Form thanh quyết toán nào cho đối tác này. Bạn có thể bấm <strong>+ Thêm tài liệu / Form mẫu</strong> ở trên hoặc hệ thống sẽ tự động lưu khi bạn tải Hợp đồng ở dự án.
              </div>
            ) : (
              <div className="space-y-3">
                {templatesGroupedByWorkCategory.map(([workCat, groupItems]) => (
                  <div
                    key={workCat}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between text-[11px] font-extrabold text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        Thể loại: {workCat}
                      </span>
                      <span className="text-slate-500 font-semibold">{groupItems.length} tệp</span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {groupItems.map((tpl) => {
                        const catLabel =
                          CATEGORY_LABEL_MAP[tpl.category || 'OTHER'] || 'Biểu mẫu';
                        return (
                          <div
                            key={tpl.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {tpl.title}
                              </div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                <span className="font-semibold text-indigo-700">{catLabel}</span>
                                {tpl.fileName && <span className="truncate">{tpl.fileName}</span>}
                                {tpl.uploadedAt && (
                                  <span>· {formatDateVN(tpl.uploadedAt.slice(0, 10))}</span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {tpl.fileUrl && (
                                <a
                                  href={tpl.fileUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-blue-700"
                                >
                                  <ExternalLink className="w-3 h-3" /> Mở tệp
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const nextHidden = normalizeHiddenTemplateKeys([
                                    ...hiddenTemplateKeys,
                                    tpl.id,
                                    tpl.title,
                                    tpl.fileName || '',
                                  ]);
                                  setHiddenTemplateKeys(nextHidden);
                                  setTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
                                }}
                                title="Xóa tài liệu này"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {historicalSamplesGroupedByProject.map(([sourceLabel, groupSamples]) => (
                  <div
                    key={sourceLabel}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-indigo-50/60 border-b border-indigo-100 flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                      <span className="inline-flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-indigo-600" />
                        Hồ sơ từ dự án cũ · {sourceLabel}
                      </span>
                      <span className="text-indigo-700 font-semibold">{groupSamples.length} tệp</span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {groupSamples.map((doc) => (
                        <div
                          key={doc.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {doc.title}
                            </div>
                            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                              <span className="font-semibold text-indigo-700">
                                {doc.stageLabel}
                              </span>
                              {doc.fileName && <span className="truncate">{doc.fileName}</span>}
                              {doc.uploadedAt && (
                                <span>· {formatDateVN(doc.uploadedAt.slice(0, 10))}</span>
                              )}
                              {doc.auditPassed && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                                  <CheckCircle2 className="w-3 h-3" /> Đã duyệt
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {doc.fileUrl && (
                              <a
                                href={doc.fileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-blue-700"
                              >
                                <ExternalLink className="w-3 h-3" /> Mở tệp
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const nextHidden = normalizeHiddenTemplateKeys([
                                  ...hiddenTemplateKeys,
                                  doc.id,
                                  doc.title,
                                  doc.fileName || '',
                                ]);
                                setHiddenTemplateKeys(nextHidden);
                              }}
                              title="Ẩn / xóa tài liệu này khỏi hồ sơ đối tác"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            {isEditingExisting && (
              confirmDeleteOpen ? (
                <div className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5">
                  <span className="text-xs font-bold text-rose-900">
                    Xác nhận xóa đối tác này?
                  </span>
                  <button
                    type="button"
                    disabled={deletingPartner}
                    onClick={() => void handleConfirmDeletePartner()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                  >
                    {deletingPartner && <Loader2 className="w-3 h-3 animate-spin" />}
                    Xóa hẳn
                  </button>
                  <button
                    type="button"
                    disabled={deletingPartner}
                    onClick={() => setConfirmDeleteOpen(false)}
                    className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingProfile || deletingPartner}
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-60 text-rose-700 text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 🗑️ Xóa đối tác
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingProfile || deletingPartner}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={savingProfile || deletingPartner}
              onClick={() => void handleSaveProfile()}
              data-testid="save-partner-profile-modal-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-extrabold shadow-xs cursor-pointer"
            >
              {savingProfile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}{' '}
              💾 Lưu thông tin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
