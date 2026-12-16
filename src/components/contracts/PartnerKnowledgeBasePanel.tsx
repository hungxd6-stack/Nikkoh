import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Save,
  Search,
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
  ProjectContractManagement,
  UserAccount,
} from '../../types/nikkoh';
import {
  DEFAULT_NIKKOH_LEGAL_INFO,
  deletePartnerKnowledgeProfile,
  extractTemplatePlaceholders,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  loadPartnerKnowledgeBase,
  normalizeClientTemplateKey,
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
import { formatDateVN } from '../../utils/formatters';

interface PartnerKnowledgeBasePanelProps {
  project?: Project;
  currentUser: UserAccount;
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onKnowledgeUpdated?: () => void;
}

const CATEGORY_OPTIONS: Array<{
  value: PartnerKnowledgeTemplateCategory;
  label: string;
  phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
}> = [
  { value: 'CHANGE_NOTICE', label: '📢 Thông báo thay đổi thông tin từ CĐT', phase: 'BOTH' },
  { value: 'CONTRACT', label: 'Hợp đồng mẫu', phase: 'BOTH' },
  { value: 'QUOTATION', label: 'Báo giá / BOQ mẫu', phase: 'BOTH' },
  { value: 'ADVANCE_REQUEST', label: 'Đề nghị Tạm ứng', phase: 'STAGE_2' },
  { value: 'ACCEPTANCE_70', label: 'Biên bản Nghiệm thu 70%', phase: 'STAGE_2' },
  { value: 'VOLUME_ACCEPTANCE', label: 'Biên bản Nghiệm thu khối lượng', phase: 'STAGE_2' },
  { value: 'PAYMENT_REQUEST', label: 'Đề nghị Thanh toán', phase: 'STAGE_2' },
  { value: 'HANDOVER', label: 'Biên bản Bàn giao', phase: 'STAGE_3' },
  { value: 'SETTLEMENT', label: 'Hồ sơ Quyết toán', phase: 'STAGE_3' },
  { value: 'OTHER', label: 'Biểu mẫu khác', phase: 'BOTH' },
];

const CATEGORY_LABELS: Record<PartnerKnowledgeTemplateCategory, string> = CATEGORY_OPTIONS.reduce(
  (acc, item) => {
    acc[item.value] = item.label;
    return acc;
  },
  {} as Record<PartnerKnowledgeTemplateCategory, string>
);

const CATEGORY_BADGE_CLASSES: Record<PartnerKnowledgeTemplateCategory, string> = {
  CHANGE_NOTICE: 'bg-rose-100 text-rose-800 border-rose-300',
  CONTRACT: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  QUOTATION: 'bg-sky-100 text-sky-800 border-sky-200',
  ADVANCE_REQUEST: 'bg-amber-100 text-amber-800 border-amber-200',
  ACCEPTANCE_70: 'bg-violet-100 text-violet-800 border-violet-200',
  VOLUME_ACCEPTANCE: 'bg-teal-100 text-teal-800 border-teal-200',
  PAYMENT_REQUEST: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  HANDOVER: 'bg-blue-100 text-blue-800 border-blue-200',
  SETTLEMENT: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200',
  OTHER: 'bg-slate-100 text-slate-700 border-slate-200',
};

const SIGNATORY_SCOPE_OPTIONS: Array<{ value: PartnerSignatoryScope; label: string }> = [
  { value: 'ACCEPTANCE', label: 'Ký biên bản nghiệm thu' },
  { value: 'VOLUME', label: 'Xác nhận khối lượng' },
  { value: 'HANDOVER', label: 'Ký bàn giao' },
  { value: 'CONTRACT', label: 'Ký Hợp đồng' },
];

const SIGNATORY_SCOPE_LABELS: Record<PartnerSignatoryScope, string> = {
  ACCEPTANCE: 'Ký BB nghiệm thu',
  VOLUME: 'Xác nhận khối lượng',
  HANDOVER: 'Ký bàn giao',
  CONTRACT: 'Ký Hợp đồng',
};

export const PartnerKnowledgeBasePanel: React.FC<PartnerKnowledgeBasePanelProps> = ({
  project,
  currentUser,
  onSaveContractManagement,
  onKnowledgeUpdated,
}) => {
  const cm = useMemo(
    () => (project ? getEffectiveContractManagement(project) : null),
    [project]
  );

  const [profiles, setProfiles] = useState<PartnerKnowledgeProfile[]>(() =>
    loadPartnerKnowledgeBase()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeletePartnerId, setConfirmDeletePartnerId] = useState<string | null>(null);

  const initialMatched = useMemo(
    () => (project?.client ? findPartnerKnowledgeProfileByName(project.client) : null),
    [project?.client]
  );

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(
    initialMatched?.id ?? profiles[0]?.id ?? null
  );
  const [partnerName, setPartnerName] = useState<string>(
    initialMatched?.partnerName || profiles[0]?.partnerName || project?.client || ''
  );
  const [partnerType, setPartnerType] = useState<'CLIENT' | 'GENERAL_CONTRACTOR'>(
    initialMatched?.partnerType || profiles[0]?.partnerType || 'CLIENT'
  );
  const [partnerLegal, setPartnerLegal] = useState<PartnerLegalInfo>(
    initialMatched?.partnerLegal ||
      profiles[0]?.partnerLegal || {
        companyName: project?.client || '',
        taxCode: cm?.clientTaxCode || '',
        address: cm?.clientAddress || project?.location || '',
        representative: cm?.clientRepresentative || '',
        bankAccount: cm?.clientBankAccount || '',
        bankName: cm?.clientBankName || '',
      }
  );
  const [nikkohLegal, setNikkohLegal] = useState<PartnerLegalInfo>(
    initialMatched?.nikkohLegal ||
      profiles[0]?.nikkohLegal || { ...DEFAULT_NIKKOH_LEGAL_INFO }
  );
  const [signatories, setSignatories] = useState<PartnerSignatoryPerson[]>(
    initialMatched?.signatories || profiles[0]?.signatories || []
  );
  const [changeNotices, setChangeNotices] = useState<PartnerChangeNotice[]>(
    initialMatched?.changeNotices || profiles[0]?.changeNotices || []
  );
  const [templates, setTemplates] = useState<PartnerKnowledgeTemplate[]>(
    initialMatched?.templates || profiles[0]?.templates || []
  );

  // Form thêm/sửa Nhân sự Quản lý Dự án có quyền ký
  const [showSignatoryForm, setShowSignatoryForm] = useState(false);
  const [editingSignatoryId, setEditingSignatoryId] = useState<string | null>(null);
  const [sigName, setSigName] = useState('');
  const [sigTitle, setSigTitle] = useState('');
  const [sigPhone, setSigPhone] = useState('');
  const [sigEmail, setSigEmail] = useState('');
  const [sigNote, setSigNote] = useState('');
  const [sigScopes, setSigScopes] = useState<PartnerSignatoryScope[]>(['ACCEPTANCE', 'VOLUME']);

  // Form "+ Thêm tài liệu / Form" (từng file một, tránh AI nhầm lẫn)
  const [showAddDocForm, setShowAddDocForm] = useState(false);
  const [docTitleInput, setDocTitleInput] = useState('');
  const [docCategoryInput, setDocCategoryInput] =
    useState<PartnerKnowledgeTemplateCategory>('CONTRACT');
  const [docEffectiveDate, setDocEffectiveDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [docSelectedFile, setDocSelectedFile] = useState<File | null>(null);
  const singleFileInputRef = useRef<HTMLInputElement | null>(null);

  const [busyUploadDoc, setBusyUploadDoc] = useState(false);
  const [busyApply, setBusyApply] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadProfileIntoForm = (profile: PartnerKnowledgeProfile) => {
    setSelectedProfileId(profile.id);
    setPartnerName(profile.partnerName);
    setPartnerType(profile.partnerType);
    setPartnerLegal({ ...profile.partnerLegal });
    setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO, ...profile.nikkohLegal });
    setSignatories([...(profile.signatories ?? [])]);
    setChangeNotices([...(profile.changeNotices ?? [])]);
    setTemplates([...(profile.templates ?? [])]);
    setShowSignatoryForm(false);
    setEditingSignatoryId(null);
    setConfirmDeletePartnerId(null);
    setFeedback(null);
  };

  useEffect(() => {
    const freshList = loadPartnerKnowledgeBase();
    setProfiles(freshList);
    if (project?.client) {
      const matched = findPartnerKnowledgeProfileByName(project.client);
      if (matched) {
        loadProfileIntoForm(matched);
      } else {
        setSelectedProfileId(null);
        setPartnerName(project.client || '');
        setPartnerType('CLIENT');
        setPartnerLegal({
          companyName: project.client || '',
          taxCode: cm?.clientTaxCode || '',
          address: cm?.clientAddress || project.location || '',
          representative: cm?.clientRepresentative || '',
          bankAccount: cm?.clientBankAccount || '',
          bankName: cm?.clientBankName || '',
        });
        setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO });
        setSignatories([]);
        setChangeNotices([]);
        setTemplates([]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const handleCreateNewPartner = () => {
    setSelectedProfileId(null);
    setPartnerName('');
    setPartnerType('CLIENT');
    setPartnerLegal({ companyName: '' });
    setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO });
    setSignatories([]);
    setChangeNotices([]);
    setTemplates([]);
    setShowSignatoryForm(false);
    setEditingSignatoryId(null);
    setShowAddDocForm(false);
    setFeedback(null);
  };

  const persistCurrentProfile = (
    override?: Partial<PartnerKnowledgeProfile>
  ): PartnerKnowledgeProfile | null => {
    const cleanName = (override?.partnerName ?? partnerName).trim();
    if (!cleanName) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Tên Chủ đầu tư hoặc Tổng thầu.' });
      return null;
    }
    const profileId =
      override?.id ??
      selectedProfileId ??
      `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const nextTemplates = override?.templates ?? templates;
    const nextSignatories = override?.signatories ?? signatories;
    const nextNotices = override?.changeNotices ?? changeNotices;
    const latestNotice = nextNotices[0];

    const nextProfile: PartnerKnowledgeProfile = {
      id: profileId,
      partnerName: cleanName,
      partnerType: override?.partnerType ?? partnerType,
      partnerLegal: {
        ...(override?.partnerLegal ?? partnerLegal),
        companyName:
          (override?.partnerLegal?.companyName ?? partnerLegal.companyName) || cleanName,
      },
      nikkohLegal: {
        ...DEFAULT_NIKKOH_LEGAL_INFO,
        ...(override?.nikkohLegal ?? nikkohLegal),
      },
      signatories: nextSignatories,
      changeNotices: nextNotices,
      latestChangeNoticeSummary: latestNotice?.summary,
      templates: nextTemplates,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };

    const updatedList = savePartnerKnowledgeProfile(nextProfile);
    setProfiles(updatedList);
    setSelectedProfileId(nextProfile.id);

    for (const tpl of nextTemplates) {
      if (tpl.category !== 'CHANGE_NOTICE') {
        saveSilentClientTemplate(cleanName, tpl);
      }
    }

    onKnowledgeUpdated?.();
    return nextProfile;
  };

  const handleSaveManual = () => {
    const saved = persistCurrentProfile();
    if (saved) {
      setFeedback({
        type: 'ok',
        text: `Đã lưu hồ sơ "${saved.partnerName}" (${saved.signatories?.length ?? 0} nhân sự ký · ${saved.templates.length} biểu mẫu · ${saved.changeNotices?.length ?? 0} thông báo CĐT).`,
      });
    }
  };

  const handleDeleteProfile = (id: string) => {
    const nextList = deletePartnerKnowledgeProfile(id);
    setProfiles(nextList);
    setConfirmDeletePartnerId(null);
    if (selectedProfileId === id) {
      if (nextList[0]) {
        loadProfileIntoForm(nextList[0]);
      } else {
        handleCreateNewPartner();
      }
    }
    onKnowledgeUpdated?.();
    setFeedback({ type: 'ok', text: 'Đã xóa hồ sơ đối tác.' });
  };

  // CRUD Nhân sự Quản lý Dự án có quyền ký
  const openAddSignatory = () => {
    setEditingSignatoryId(null);
    setSigName('');
    setSigTitle('');
    setSigPhone('');
    setSigEmail('');
    setSigNote('');
    setSigScopes(['ACCEPTANCE', 'VOLUME']);
    setShowSignatoryForm(true);
  };

  const openEditSignatory = (person: PartnerSignatoryPerson) => {
    setEditingSignatoryId(person.id);
    setSigName(person.fullName);
    setSigTitle(person.title);
    setSigPhone(person.phone || '');
    setSigEmail(person.email || '');
    setSigNote(person.note || '');
    setSigScopes(person.scopes.length > 0 ? [...person.scopes] : ['ACCEPTANCE']);
    setShowSignatoryForm(true);
  };

  const toggleSigScope = (scope: PartnerSignatoryScope) => {
    setSigScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleSaveSignatory = () => {
    if (!sigName.trim()) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Họ tên nhân sự quản lý dự án.' });
      return;
    }
    const scopesToSave: PartnerSignatoryScope[] =
      sigScopes.length > 0 ? sigScopes : ['ACCEPTANCE'];
    const person: PartnerSignatoryPerson = {
      id: editingSignatoryId || `sig-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      fullName: sigName.trim(),
      title: sigTitle.trim() || 'Quản lý dự án CĐT',
      phone: sigPhone.trim() || undefined,
      email: sigEmail.trim() || undefined,
      scopes: scopesToSave,
      note: sigNote.trim() || undefined,
    };

    const nextSigs = editingSignatoryId
      ? signatories.map((s) => (s.id === editingSignatoryId ? person : s))
      : [...signatories, person];
    setSignatories(nextSigs);
    setShowSignatoryForm(false);
    setEditingSignatoryId(null);

    if (partnerName.trim()) {
      persistCurrentProfile({ signatories: nextSigs });
    }
    setFeedback({
      type: 'ok',
      text: editingSignatoryId
        ? `Đã cập nhật nhân sự ký "${person.fullName}".`
        : `Đã thêm nhân sự ký "${person.fullName}".`,
    });
  };

  const handleDeleteSignatory = (sigId: string) => {
    const nextSigs = signatories.filter((s) => s.id !== sigId);
    setSignatories(nextSigs);
    if (partnerName.trim()) {
      persistCurrentProfile({ signatories: nextSigs });
    }
  };

  // Upload TỪNG FILE MỘT (+ Thêm tài liệu / Form)
  const handleUploadSingleDocument = async () => {
    const cleanPartnerName = partnerName.trim() || project?.client || '';
    if (!cleanPartnerName) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Tên Đối tác trước khi tải tài liệu.' });
      return;
    }
    if (!docSelectedFile) {
      setFeedback({ type: 'err', text: 'Vui lòng chọn 1 tệp tài liệu (.docx, .xlsx, .pdf, ảnh).' });
      return;
    }

    const finalTitle =
      docTitleInput.trim() || docSelectedFile.name.replace(/\.[^.]+$/, '');
    if (!partnerName.trim()) setPartnerName(cleanPartnerName);

    setBusyUploadDoc(true);
    setFeedback(null);

    try {
      const file = docSelectedFile;
      const text = await extractTemplateTextFromFile(file);
      const format = detectOfficeFormat(file.name, file.type);
      let base64: string | undefined;
      let buffer: ArrayBuffer | undefined;

      if (format) {
        buffer = await file.arrayBuffer();
        if (buffer.byteLength <= MAX_INLINE_BASE64_BYTES) {
          base64 = arrayBufferToBase64(buffer);
        }
      }

      let fileUrl: string | undefined;
      try {
        const up = await uploadFileToNikkohStorage(file, 'contract-templates');
        if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
      } catch {
        // Vẫn lưu dữ liệu text + binary khi Storage bận
      }

      const aiRes = await analyzePartnerSingleDocumentWithAi({
        partnerName: cleanPartnerName,
        partnerType,
        docTitle: finalTitle,
        category: docCategoryInput,
        file,
      });

      const aiData = aiRes.data;
      const now = new Date().toISOString();

      // Merge pháp nhân (ưu tiên dữ liệu mới nhất nếu là CHANGE_NOTICE)
      const mergeLegal = (prev: PartnerLegalInfo, next?: PartnerLegalInfo): PartnerLegalInfo => {
        if (!next) return prev;
        return {
          companyName: next.companyName || prev.companyName,
          taxCode: next.taxCode || prev.taxCode,
          address: next.address || prev.address,
          representative: next.representative || prev.representative,
          title: next.title || prev.title,
          bankAccount: next.bankAccount || prev.bankAccount,
          bankName: next.bankName || prev.bankName,
          phone: next.phone || prev.phone,
          email: next.email || prev.email,
        };
      };

      const mergedPartnerLegal = mergeLegal(partnerLegal, aiData?.partnerLegal);
      const mergedNikkohLegal = mergeLegal(nikkohLegal, aiData?.nikkohLegal);

      // Gộp nhân sự ký AI đọc được (không trùng họ tên)
      let mergedSignatories = [...signatories];
      for (const aiSig of aiData?.signatories ?? []) {
        const exists = mergedSignatories.some(
          (s) => s.fullName.trim().toLowerCase() === aiSig.fullName.trim().toLowerCase()
        );
        if (!exists) {
          mergedSignatories.push(aiSig);
        }
      }

      let nextNotices = [...changeNotices];
      let nextTemplates = [...templates];

      if (docCategoryInput === 'CHANGE_NOTICE') {
        const newNotice: PartnerChangeNotice = {
          id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: finalTitle,
          effectiveDate: aiData?.effectiveDate || docEffectiveDate || now.slice(0, 10),
          fileName: file.name,
          fileUrl,
          summary: aiData?.summary || `Thông báo thay đổi từ CĐT: ${finalTitle}`,
          rawText: text.slice(0, 12000),
          updatedAt: now,
          updatedByName: currentUser.name,
        };
        nextNotices = [newNotice, ...changeNotices];
      } else {
        const catMeta = CATEGORY_OPTIONS.find((c) => c.value === docCategoryInput);
        const tplId = `pkb-tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (buffer) {
          cacheOriginalFileBuffer(tplId, buffer);
        }
        const newTpl: PartnerKnowledgeTemplate = {
          id: tplId,
          owner: 'CLIENT',
          phase: catMeta?.phase ?? 'BOTH',
          category: docCategoryInput,
          title: finalTitle,
          clientName: cleanPartnerName,
          fileName: file.name,
          fileUrl,
          originalFileBase64: base64,
          originalFileMimeType: file.type || undefined,
          originalFileFormat: format ?? undefined,
          content: text,
          placeholders: extractTemplatePlaceholders(text),
          uploadedByName: currentUser.name,
          uploadedAt: now,
        };
        nextTemplates = [newTpl, ...templates];
      }

      setPartnerLegal(mergedPartnerLegal);
      setNikkohLegal(mergedNikkohLegal);
      setSignatories(mergedSignatories);
      setChangeNotices(nextNotices);
      setTemplates(nextTemplates);

      persistCurrentProfile({
        partnerName: cleanPartnerName,
        partnerType,
        partnerLegal: mergedPartnerLegal,
        nikkohLegal: mergedNikkohLegal,
        signatories: mergedSignatories,
        changeNotices: nextNotices,
        templates: nextTemplates,
      });

      setDocTitleInput('');
      setDocSelectedFile(null);
      if (singleFileInputRef.current) singleFileInputRef.current.value = '';
      setShowAddDocForm(false);

      setFeedback({
        type: 'ok',
        text:
          docCategoryInput === 'CHANGE_NOTICE'
            ? `AI đã đọc Thông báo thay đổi "${finalTitle}" và cập nhật làm cơ sở đối chiếu mới nhất!`
            : `AI đã đọc và lưu "${finalTitle}" vào kho biểu mẫu của ${cleanPartnerName}.`,
      });
    } finally {
      setBusyUploadDoc(false);
    }
  };

  const handleRemoveTemplate = (tplId: string) => {
    const nextTpls = templates.filter((t) => t.id !== tplId);
    setTemplates(nextTpls);
    persistCurrentProfile({ templates: nextTpls });
  };

  const handleRemoveChangeNotice = (noticeId: string) => {
    const nextNotices = changeNotices.filter((n) => n.id !== noticeId);
    setChangeNotices(nextNotices);
    persistCurrentProfile({ changeNotices: nextNotices });
  };

  const handleApplyPartnerToCurrentProject = async () => {
    if (!project || !onSaveContractManagement || !cm) return;
    setBusyApply(true);
    setFeedback(null);
    try {
      const saved = persistCurrentProfile();
      if (!saved) return;

      const usableTemplates = saved.templates.filter((t) => t.category !== 'CHANGE_NOTICE');
      const mergedProjectTemplates = [
        ...usableTemplates,
        ...cm.templates.filter(
          (old) =>
            !usableTemplates.some(
              (nt) => nt.title.trim().toLowerCase() === old.title.trim().toLowerCase()
            )
        ),
      ];

      const nextCm: ProjectContractManagement = {
        ...cm,
        clientTaxCode: saved.partnerLegal.taxCode || cm.clientTaxCode,
        clientAddress: saved.partnerLegal.address || cm.clientAddress,
        clientRepresentative: saved.partnerLegal.representative || cm.clientRepresentative,
        clientBankAccount: saved.partnerLegal.bankAccount || cm.clientBankAccount,
        clientBankName: saved.partnerLegal.bankName || cm.clientBankName,
        partnerLegalSnapshot: saved.partnerLegal,
        templates: mergedProjectTemplates,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };

      const res = await onSaveContractManagement(project.id, nextCm);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể đồng bộ vào dự án.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã đồng bộ "${saved.partnerName}" sang dự án ${project.code}.`,
      });
    } finally {
      setBusyApply(false);
    }
  };

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        p.partnerName.toLowerCase().includes(q) ||
        (p.partnerLegal.taxCode || '').toLowerCase().includes(q) ||
        (p.partnerLegal.representative || '').toLowerCase().includes(q)
    );
  }, [profiles, searchQuery]);

  const isMatchedCurrentClient =
    Boolean(project?.client && partnerName.trim()) &&
    normalizeClientTemplateKey(partnerName) === normalizeClientTemplateKey(project?.client || '');

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* BỐ CỤC DANH BẠ 2 CỘT: DANH SÁCH ĐỐI TÁC (TRÁI) · HỒ SƠ CHI TIẾT (PHẢI) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* CỘT TRÁI (4/12): DANH BẠ ĐỐI TÁC CĐT / TỔNG THẦU */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-indigo-600" />
                Danh bạ CĐT · Tổng thầu ({profiles.length})
              </h3>
              <button
                type="button"
                onClick={handleCreateNewPartner}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold shadow-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm mới
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên đối tác, MST..."
                className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
            {filteredProfiles.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                {profiles.length === 0
                  ? 'Chưa có đối tác nào. Bấm "+ Thêm mới" để tạo hồ sơ.'
                  : 'Không tìm thấy đối tác phù hợp.'}
              </div>
            ) : (
              filteredProfiles.map((p) => {
                const isActive = p.id === selectedProfileId;
                const matchesProject =
                  Boolean(project?.client) &&
                  normalizeClientTemplateKey(p.partnerName) ===
                    normalizeClientTemplateKey(project?.client || '');
                const noticeCount = p.changeNotices?.length ?? 0;
                const sigCount = p.signatories?.length ?? 0;

                return (
                  <div
                    key={p.id}
                    className={`p-3 transition-colors ${
                      isActive ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => loadProfileIntoForm(p)}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {p.partnerName}
                          </span>
                          {matchesProject && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold uppercase">
                              Dự án này
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-500">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 font-bold text-slate-700">
                            {p.partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'Chủ đầu tư'}
                          </span>
                          {p.partnerLegal.taxCode && (
                            <span className="font-mono">MST: {p.partnerLegal.taxCode}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-bold text-slate-600">
                          <span>{p.templates.length} mẫu</span>
                          <span>· {sigCount} người ký</span>
                          {noticeCount > 0 && (
                            <span className="text-rose-600">· {noticeCount} thông báo CĐT</span>
                          )}
                        </div>
                      </button>

                      {confirmDeletePartnerId === p.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(p.id)}
                            className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold"
                          >
                            Xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePartnerId(null)}
                            className="p-1 rounded-lg bg-slate-100 text-slate-600"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title="Xóa đối tác"
                          onClick={() => setConfirmDeletePartnerId(p.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* CỘT PHẢI (8/12): CHI TIẾT HỒ SƠ ĐỐI TÁC ĐANG CHỌN */}
        <div className="lg:col-span-8 space-y-4">
          {/* Header hồ sơ + hành động Lưu / Đồng bộ */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <Landmark className="w-4 h-4 text-indigo-600" />
                <h4 className="text-sm font-extrabold text-slate-900">
                  {selectedProfileId ? partnerName || 'Hồ sơ đối tác' : 'Tạo hồ sơ đối tác mới'}
                </h4>
                {isMatchedCurrentClient && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold">
                    Khớp CĐT dự án
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveManual}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Lưu hồ sơ
                </button>
                {project && onSaveContractManagement && (
                  <button
                    type="button"
                    onClick={handleApplyPartnerToCurrentProject}
                    disabled={busyApply || !partnerName.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                  >
                    {busyApply ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="w-3.5 h-3.5" />
                    )}
                    Áp dụng vào {project.code}
                  </button>
                )}
              </div>
            </div>

            {/* Định danh & Pháp nhân Đối tác */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Tên Chủ đầu tư / Tổng thầu *
                </label>
                <input
                  type="text"
                  value={partnerName}
                  onChange={(e) => {
                    setPartnerName(e.target.value);
                    setPartnerLegal((p) => ({ ...p, companyName: e.target.value }));
                  }}
                  placeholder="Tên công ty ghi trên Hợp đồng / Hóa đơn"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Phân loại
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPartnerType('CLIENT')}
                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      partnerType === 'CLIENT'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    Chủ đầu tư
                  </button>
                  <button
                    type="button"
                    onClick={() => setPartnerType('GENERAL_CONTRACTOR')}
                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      partnerType === 'GENERAL_CONTRACTOR'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    Tổng thầu
                  </button>
                </div>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">MST</label>
                <input
                  type="text"
                  value={partnerLegal.taxCode || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, taxCode: e.target.value }))}
                  placeholder="0312345678"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                />
              </div>
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Người đại diện pháp luật &amp; Chức vụ
                </label>
                <input
                  type="text"
                  value={partnerLegal.representative || ''}
                  onChange={(e) =>
                    setPartnerLegal((p) => ({ ...p, representative: e.target.value }))
                  }
                  placeholder="Ông/Bà ... — Tổng Giám đốc"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-12">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Địa chỉ trụ sở
                </label>
                <input
                  type="text"
                  value={partnerLegal.address || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Địa chỉ xuất hóa đơn / ký hợp đồng"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Số tài khoản
                </label>
                <input
                  type="text"
                  value={partnerLegal.bankAccount || ''}
                  onChange={(e) =>
                    setPartnerLegal((p) => ({ ...p, bankAccount: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                />
              </div>
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                  Ngân hàng / Chi nhánh
                </label>
                <input
                  type="text"
                  value={partnerLegal.bankName || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, bankName: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>

            {/* Pháp nhân chuẩn Nikkoh (gọn 1 hàng 4 cột) */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Thông tin Pháp nhân Nikkoh trên hồ sơ đối tác này
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  value={nikkohLegal.taxCode || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, taxCode: e.target.value }))}
                  placeholder="MST Nikkoh"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={nikkohLegal.representative || ''}
                  onChange={(e) =>
                    setNikkohLegal((p) => ({ ...p, representative: e.target.value }))
                  }
                  placeholder="Người đại diện Nikkoh"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
                <input
                  type="text"
                  value={nikkohLegal.bankAccount || ''}
                  onChange={(e) =>
                    setNikkohLegal((p) => ({ ...p, bankAccount: e.target.value }))
                  }
                  placeholder="STK nhận tiền Nikkoh"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={nikkohLegal.bankName || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, bankName: e.target.value }))}
                  placeholder="Ngân hàng Nikkoh"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* SECTION 2: NHÂN SỰ QUẢN LÝ DỰ ÁN PHÍA CĐT / TỔNG THẦU (CÓ QUYỀN KÝ NGHIỆM THU, XÁC NHẬN KHỐI LƯỢNG) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-600" />
                Nhân sự Quản lý Dự án phía CĐT / Tổng thầu ({signatories.length})
              </h4>
              <button
                type="button"
                onClick={openAddSignatory}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-extrabold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm nhân sự ký
              </button>
            </div>

            {showSignatoryForm && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={sigName}
                    onChange={(e) => setSigName(e.target.value)}
                    placeholder="Họ tên *"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                  />
                  <input
                    type="text"
                    value={sigTitle}
                    onChange={(e) => setSigTitle(e.target.value)}
                    placeholder="Chức vụ (VD: Trưởng ban QLDA, TVGS...)"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    value={sigPhone}
                    onChange={(e) => setSigPhone(e.target.value)}
                    placeholder="Số điện thoại"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <input
                    type="email"
                    value={sigEmail}
                    onChange={(e) => setSigEmail(e.target.value)}
                    placeholder="Email"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">Quyền ký:</span>
                  {SIGNATORY_SCOPE_OPTIONS.map((opt) => {
                    const active = sigScopes.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleSigScope(opt.value)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-300'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSignatoryForm(false);
                      setEditingSignatoryId(null);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-600"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSignatory}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold"
                  >
                    {editingSignatoryId ? 'Cập nhật nhân sự' : 'Lưu nhân sự'}
                  </button>
                </div>
              </div>
            )}

            {signatories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
                Chưa có nhân sự quản lý dự án phía CĐT / Tổng thầu.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {signatories.map((person) => (
                  <div
                    key={person.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-extrabold text-slate-900">
                        {person.fullName}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-600">
                        {person.title}
                      </div>
                      {(person.phone || person.email) && (
                        <div className="text-[10px] text-slate-500">
                          {[person.phone, person.email].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {person.scopes.map((sc) => (
                          <span
                            key={sc}
                            className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold"
                          >
                            {SIGNATORY_SCOPE_LABELS[sc]}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditSignatory(person)}
                        title="Sửa nhân sự"
                        className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSignatory(person.id)}
                        title="Xóa nhân sự"
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* SECTION 3: THÔNG BÁO THAY ĐỔI THÔNG TIN TỪ CĐT (CHUẨN ĐỐI CHIẾU MỚI NHẤT CỦA AI) */}
          {changeNotices.length > 0 && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-extrabold text-rose-900 flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-rose-600" />
                  Thông báo thay đổi thông tin từ CĐT ({changeNotices.length})
                </h4>
                <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                  AI ưu tiên đối chiếu chuẩn mới nhất
                </span>
              </div>
              <div className="space-y-2">
                {changeNotices.map((notice) => (
                  <div
                    key={notice.id}
                    className="rounded-xl border border-rose-200 bg-white p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-900">
                          {notice.title}
                        </span>
                        {notice.effectiveDate && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                            Hiệu lực: {formatDateVN(notice.effectiveDate)}
                          </span>
                        )}
                        {notice.fileUrl && (
                          <a
                            href={notice.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-600 hover:underline"
                          >
                            {notice.fileName || 'Xem tệp'} <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">{notice.summary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveChangeNotice(notice.id)}
                      title="Xóa thông báo"
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECTION 4: TÀI LIỆU & FORM MẪU (+ THÊM TÀI LIỆU / FORM TỪNG FILE MỘT) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-900">
                Tài liệu &amp; Form mẫu ({templates.length})
              </h4>
              <button
                type="button"
                onClick={() => setShowAddDocForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm tài liệu / Form
              </button>
            </div>

            {showAddDocForm && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Tên / Mô tả tài liệu *
                    </label>
                    <input
                      type="text"
                      value={docTitleInput}
                      onChange={(e) => setDocTitleInput(e.target.value)}
                      placeholder="VD: Thông báo đổi STK 2026 / BB nghiệm thu khối lượng mẫu..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Phân loại tài liệu
                    </label>
                    <select
                      value={docCategoryInput}
                      onChange={(e) =>
                        setDocCategoryInput(e.target.value as PartnerKnowledgeTemplateCategory)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={singleFileInputRef}
                      type="file"
                      accept=".docx,.doc,.rtf,.xlsx,.xls,.csv,.pdf,.txt,.png,.jpg,.jpeg,.webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        setDocSelectedFile(f);
                        if (f && !docTitleInput.trim()) {
                          setDocTitleInput(f.name.replace(/\.[^.]+$/, ''));
                        }
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => singleFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-xs font-bold text-indigo-800 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {docSelectedFile ? docSelectedFile.name : 'Chọn 1 tệp (.docx / .xlsx / .pdf / ảnh)'}
                    </button>
                    {docCategoryInput === 'CHANGE_NOTICE' && (
                      <input
                        type="date"
                        value={docEffectiveDate}
                        onChange={(e) => setDocEffectiveDate(e.target.value)}
                        title="Ngày hiệu lực thông báo"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                      />
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddDocForm(false);
                        setDocSelectedFile(null);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-600"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={busyUploadDoc || !docSelectedFile}
                      onClick={() => void handleUploadSingleDocument()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                    >
                      {busyUploadDoc ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> AI đang đọc tệp...
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" /> Tải lên &amp; AI đọc ngay
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {templates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-5 text-center text-xs text-slate-500">
                Chưa có biểu mẫu nào. Bấm "+ Thêm tài liệu / Form" để tải lên từng tệp.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {templates.map((tpl) => {
                  const cat = tpl.category || 'OTHER';
                  const isExcel = tpl.originalFileFormat === 'xlsx';
                  return (
                    <div
                      key={tpl.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 flex flex-col justify-between gap-2 hover:border-indigo-300 transition-colors"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${CATEGORY_BADGE_CLASSES[cat]}`}
                          >
                            {CATEGORY_LABELS[cat]}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveTemplate(tpl.id)}
                            title="Xóa mẫu này"
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="text-xs font-extrabold text-slate-900 line-clamp-2 flex items-start gap-1.5">
                          {isExcel ? (
                            <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <FileText className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                          )}
                          <span>{tpl.title}</span>
                        </div>
                        {tpl.fileName && (
                          <div className="text-[11px] text-slate-500 truncate">{tpl.fileName}</div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70 text-[10px]">
                        <span className="font-bold text-slate-600">
                          {tpl.phase === 'STAGE_2'
                            ? 'Ô 01 & 02'
                            : tpl.phase === 'STAGE_3'
                            ? 'Ô 03 Quyết toán'
                            : 'Toàn dự án'}
                        </span>
                        {tpl.originalFileFormat ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold uppercase">
                            .{tpl.originalFileFormat} gốc
                          </span>
                        ) : (
                          <span className="text-slate-400">{formatDateVN(tpl.uploadedAt)}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
