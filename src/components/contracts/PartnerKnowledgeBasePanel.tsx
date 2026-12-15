import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerKnowledgeTemplateCategory,
  PartnerLegalInfo,
  Project,
  ProjectContractManagement,
  UserAccount,
} from '../../types/nikkoh';
import {
  DEFAULT_NIKKOH_LEGAL_INFO,
  deletePartnerKnowledgeProfile,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  loadPartnerKnowledgeBase,
  normalizeClientTemplateKey,
  savePartnerKnowledgeProfile,
  saveSilentClientTemplate,
  extractTemplatePlaceholders,
} from '../../utils/contractWorkflow';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  MAX_INLINE_BASE64_BYTES,
} from '../../utils/formatPreservingExport';
import {
  extractTemplateTextFromFile,
  learnPartnerKnowledgePackWithAi,
} from '../../services/contractAiService';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { formatDateVN } from '../../utils/formatters';

interface PartnerKnowledgeBasePanelProps {
  project: Project;
  currentUser: UserAccount;
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onKnowledgeUpdated?: () => void;
}

const CATEGORY_LABELS: Record<PartnerKnowledgeTemplateCategory, string> = {
  CONTRACT: 'Hợp đồng mẫu',
  QUOTATION: 'Báo giá / BOQ',
  ADVANCE_REQUEST: 'Đề nghị Tạm ứng',
  ACCEPTANCE_70: 'Nghiệm thu 70%',
  VOLUME_ACCEPTANCE: 'Nghiệm thu khối lượng',
  PAYMENT_REQUEST: 'Đề nghị Thanh toán',
  HANDOVER: 'Biên bản Bàn giao',
  SETTLEMENT: 'Hồ sơ Quyết toán',
  OTHER: 'Biểu mẫu khác',
};

const CATEGORY_BADGE_CLASSES: Record<PartnerKnowledgeTemplateCategory, string> = {
  CONTRACT: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  QUOTATION: 'bg-sky-100 text-sky-800 border-sky-200',
  ADVANCE_REQUEST: 'bg-amber-100 text-amber-800 border-amber-200',
  ACCEPTANCE_70: 'bg-violet-100 text-violet-800 border-violet-200',
  VOLUME_ACCEPTANCE: 'bg-teal-100 text-teal-800 border-teal-200',
  PAYMENT_REQUEST: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  HANDOVER: 'bg-blue-100 text-blue-800 border-blue-200',
  SETTLEMENT: 'bg-rose-100 text-rose-800 border-rose-200',
  OTHER: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const PartnerKnowledgeBasePanel: React.FC<PartnerKnowledgeBasePanelProps> = ({
  project,
  currentUser,
  onSaveContractManagement,
  onKnowledgeUpdated,
}) => {
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const [profiles, setProfiles] = useState<PartnerKnowledgeProfile[]>(() =>
    loadPartnerKnowledgeBase()
  );

  const initialMatched = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client),
    [project.client]
  );

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(
    initialMatched?.id ?? null
  );
  const [partnerName, setPartnerName] = useState<string>(
    initialMatched?.partnerName || project.client || ''
  );
  const [partnerType, setPartnerType] = useState<'CLIENT' | 'GENERAL_CONTRACTOR'>(
    initialMatched?.partnerType || 'CLIENT'
  );
  const [partnerLegal, setPartnerLegal] = useState<PartnerLegalInfo>(
    initialMatched?.partnerLegal || {
      companyName: project.client || '',
      taxCode: cm.clientTaxCode || '',
      address: cm.clientAddress || project.location || '',
      representative: cm.clientRepresentative || '',
      bankAccount: cm.clientBankAccount || '',
      bankName: cm.clientBankName || '',
    }
  );
  const [nikkohLegal, setNikkohLegal] = useState<PartnerLegalInfo>(
    initialMatched?.nikkohLegal || { ...DEFAULT_NIKKOH_LEGAL_INFO }
  );
  const [templates, setTemplates] = useState<PartnerKnowledgeTemplate[]>(
    initialMatched?.templates || []
  );
  const [learnedSummary, setLearnedSummary] = useState<string>(
    initialMatched?.learnedSummary || ''
  );

  const [busyBatch, setBusyBatch] = useState(false);
  const [busyApply, setBusyApply] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const matched = findPartnerKnowledgeProfileByName(project.client);
    setProfiles(loadPartnerKnowledgeBase());
    if (matched) {
      loadProfileIntoForm(matched);
    } else {
      setSelectedProfileId(null);
      setPartnerName(project.client || '');
      setPartnerType('CLIENT');
      setPartnerLegal({
        companyName: project.client || '',
        taxCode: cm.clientTaxCode || '',
        address: cm.clientAddress || project.location || '',
        representative: cm.clientRepresentative || '',
        bankAccount: cm.clientBankAccount || '',
        bankName: cm.clientBankName || '',
      });
      setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO });
      setTemplates([]);
      setLearnedSummary('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const loadProfileIntoForm = (profile: PartnerKnowledgeProfile) => {
    setSelectedProfileId(profile.id);
    setPartnerName(profile.partnerName);
    setPartnerType(profile.partnerType);
    setPartnerLegal({ ...profile.partnerLegal });
    setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO, ...profile.nikkohLegal });
    setTemplates([...profile.templates]);
    setLearnedSummary(profile.learnedSummary || '');
    setFeedback(null);
  };

  const handleCreateNewPartner = () => {
    setSelectedProfileId(null);
    setPartnerName('');
    setPartnerType('CLIENT');
    setPartnerLegal({ companyName: '' });
    setNikkohLegal({ ...DEFAULT_NIKKOH_LEGAL_INFO });
    setTemplates([]);
    setLearnedSummary('');
    setFeedback(null);
  };

  const persistCurrentProfile = (
    override?: Partial<PartnerKnowledgeProfile>
  ): PartnerKnowledgeProfile | null => {
    const cleanName = (override?.partnerName ?? partnerName).trim();
    if (!cleanName) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập Tên Chủ đầu tư hoặc Tổng thầu trước khi lưu.' });
      return null;
    }
    const profileId =
      override?.id ??
      selectedProfileId ??
      `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const nextTemplates = override?.templates ?? templates;
    const nextProfile: PartnerKnowledgeProfile = {
      id: profileId,
      partnerName: cleanName,
      partnerType: override?.partnerType ?? partnerType,
      partnerLegal: {
        ...(override?.partnerLegal ?? partnerLegal),
        companyName: (override?.partnerLegal?.companyName ?? partnerLegal.companyName) || cleanName,
      },
      nikkohLegal: {
        ...DEFAULT_NIKKOH_LEGAL_INFO,
        ...(override?.nikkohLegal ?? nikkohLegal),
      },
      templates: nextTemplates,
      learnedSummary: override?.learnedSummary ?? learnedSummary,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };

    const updatedList = savePartnerKnowledgeProfile(nextProfile);
    setProfiles(updatedList);
    setSelectedProfileId(nextProfile.id);

    // Đồng bộ ngầm từng mẫu để Ô 01, 02, 03 tự nhận diện ngay lập tức
    for (const tpl of nextTemplates) {
      saveSilentClientTemplate(cleanName, tpl);
    }

    onKnowledgeUpdated?.();
    return nextProfile;
  };

  const handleSaveManual = () => {
    const saved = persistCurrentProfile();
    if (saved) {
      setFeedback({
        type: 'ok',
        text: `Đã lưu Kho dữ liệu pháp nhân & ${saved.templates.length} biểu mẫu gốc cho "${saved.partnerName}". Mọi dự án hiện tại và tương lai sẽ tự động tái sử dụng!`,
      });
    }
  };

  const handleDeleteProfile = (id: string) => {
    const nextList = deletePartnerKnowledgeProfile(id);
    setProfiles(nextList);
    if (selectedProfileId === id) {
      if (nextList[0]) {
        loadProfileIntoForm(nextList[0]);
      } else {
        handleCreateNewPartner();
      }
    }
    onKnowledgeUpdated?.();
    setFeedback({ type: 'ok', text: 'Đã xóa hồ sơ đối tác khỏi kho dữ liệu.' });
  };

  const handleBatchUploadPack = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const targetPartnerName = partnerName.trim() || project.client || 'Đối tác CĐT mới';
    if (!partnerName.trim()) {
      setPartnerName(targetPartnerName);
    }

    setBusyBatch(true);
    setFeedback(null);

    try {
      const preparedFiles: Array<{
        file: File;
        text: string;
        fileUrl?: string;
        format: 'docx' | 'xlsx' | null;
        base64?: string;
        buffer?: ArrayBuffer;
      }> = [];

      for (const file of files) {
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
          const uploadRes = await uploadFileToNikkohStorage(file, 'contract-templates');
          if (uploadRes.ok && uploadRes.publicUrl) {
            fileUrl = uploadRes.publicUrl;
          }
        } catch {
          // Vẫn giữ được dữ liệu nhị phân + text kể cả khi Storage tạm bận
        }

        preparedFiles.push({ file, text, fileUrl, format, base64, buffer });
      }

      const aiRes = await learnPartnerKnowledgePackWithAi({
        partnerName: targetPartnerName,
        partnerType,
        fileTexts: preparedFiles.map((f) => ({ fileName: f.file.name, text: f.text })),
      });

      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa phân tích được trọn bộ hồ sơ dự án cũ.',
        });
        return;
      }

      const now = new Date().toISOString();
      const newTemplates: PartnerKnowledgeTemplate[] = preparedFiles.map((pf, idx) => {
        const cls = aiRes.data!.fileClassifications[idx];
        const tplId = `pkb-tpl-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        if (pf.buffer) {
          cacheOriginalFileBuffer(tplId, pf.buffer);
        }
        return {
          id: tplId,
          owner: 'CLIENT',
          phase: cls?.phase ?? 'BOTH',
          category: cls?.category ?? 'OTHER',
          title: cls?.title || pf.file.name.replace(/\.[^.]+$/, ''),
          clientName: targetPartnerName,
          fileName: pf.file.name,
          fileUrl: pf.fileUrl,
          originalFileBase64: pf.base64,
          originalFileMimeType: pf.file.type || undefined,
          originalFileFormat: pf.format ?? undefined,
          content: pf.text,
          placeholders: extractTemplatePlaceholders(pf.text),
          uploadedByName: currentUser.name,
          uploadedAt: now,
        };
      });

      // Merge pháp nhân (giữ thông tin đã có nếu AI để trống, ưu tiên dữ liệu AI mới đọc được)
      const mergeLegal = (prev: PartnerLegalInfo, next: PartnerLegalInfo): PartnerLegalInfo => ({
        companyName: next.companyName || prev.companyName,
        taxCode: next.taxCode || prev.taxCode,
        address: next.address || prev.address,
        representative: next.representative || prev.representative,
        title: next.title || prev.title,
        bankAccount: next.bankAccount || prev.bankAccount,
        bankName: next.bankName || prev.bankName,
        phone: next.phone || prev.phone,
        email: next.email || prev.email,
      });

      const mergedPartnerLegal = mergeLegal(partnerLegal, aiRes.data.partnerLegal);
      const mergedNikkohLegal = mergeLegal(nikkohLegal, aiRes.data.nikkohLegal);

      // Gộp kho template (thay thế file trùng tên, giữ các file trước đó)
      const dedupedTemplates: PartnerKnowledgeTemplate[] = [
        ...newTemplates,
        ...templates.filter(
          (old) =>
            !newTemplates.some(
              (nt) =>
                (nt.fileName && old.fileName && nt.fileName.toLowerCase() === old.fileName.toLowerCase()) ||
                nt.title.trim().toLowerCase() === old.title.trim().toLowerCase()
            )
        ),
      ];

      setPartnerLegal(mergedPartnerLegal);
      setNikkohLegal(mergedNikkohLegal);
      setTemplates(dedupedTemplates);
      setLearnedSummary(aiRes.data.learnedSummary);

      persistCurrentProfile({
        partnerName: targetPartnerName,
        partnerType,
        partnerLegal: mergedPartnerLegal,
        nikkohLegal: mergedNikkohLegal,
        templates: dedupedTemplates,
        learnedSummary: aiRes.data.learnedSummary,
      });

      setFeedback({
        type: 'ok',
        text: `AI đã đọc xong ${files.length} tệp hồ sơ cũ của "${targetPartnerName}", lưu pháp nhân & phân loại ${newTemplates.length} Form mẫu gốc sẵn sàng tự động áp dụng cho Ô 01, 02, 03!`,
      });
    } finally {
      setBusyBatch(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveTemplate = (tplId: string) => {
    const nextTpls = templates.filter((t) => t.id !== tplId);
    setTemplates(nextTpls);
    persistCurrentProfile({ templates: nextTpls });
  };

  const handleApplyPartnerToCurrentProject = async () => {
    setBusyApply(true);
    setFeedback(null);
    try {
      const saved = persistCurrentProfile();
      if (!saved) return;

      // Đồng bộ thông tin pháp nhân & mẫu đối tác vào contractManagement của dự án hiện tại
      const mergedProjectTemplates = [
        ...saved.templates,
        ...cm.templates.filter(
          (old) =>
            !saved.templates.some(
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
        setFeedback({ type: 'err', text: res.error || 'Không thể áp dụng thông tin đối tác vào dự án.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã đồng bộ Pháp nhân & ${saved.templates.length} Form mẫu gốc của "${saved.partnerName}" sang dự án ${project.code}!`,
      });
    } finally {
      setBusyApply(false);
    }
  };

  const isMatchedCurrentClient =
    Boolean(partnerName.trim()) &&
    normalizeClientTemplateKey(partnerName) === normalizeClientTemplateKey(project.client);

  return (
    <div className="space-y-4">
      {/* Banner tiêu đề Ô 04 */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/90 via-white to-sky-50/80 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
              <Database className="w-3.5 h-3.5" />
              04. Kho Dữ Liệu Pháp Nhân &amp; Form Mẫu Theo CĐT / Tổng Thầu
            </div>
            <h3 className="text-base font-extrabold text-slate-900">
              Lưu trọn bộ hồ sơ dự án cũ — AI tự học &amp; tái sử dụng cho mọi dự án mới
            </h3>
            <p className="text-xs text-slate-600 max-w-3xl">
              Upload trọn bộ hồ sơ hoàn chỉnh (Hợp đồng, Báo giá, Tạm ứng, Nghiệm thu 70%, Nghiệm thu khối lượng, ĐNTT, Bàn giao, Quyết toán) của từng Chủ đầu tư hoặc Tổng thầu. Hệ thống lưu nguyên bản định dạng gốc (.docx/.xlsx) để Ô 01, 02, 03 tự động áp dụng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateNewPartner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Thêm Đối tác mới
            </button>
            <button
              type="button"
              onClick={handleApplyPartnerToCurrentProject}
              disabled={busyApply || !partnerName.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm transition-colors"
            >
              {busyApply ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
              Áp dụng vào dự án {project.code}
            </button>
          </div>
        </div>

        {/* Thanh chọn nhanh đối tác đã lưu */}
        <div className="mt-3 pt-3 border-t border-indigo-100/80 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-slate-500">Đối tác đã lưu ({profiles.length}):</span>
          {profiles.length === 0 ? (
            <span className="text-xs text-slate-500 italic">
              Chưa có hồ sơ đối tác nào — Hãy nhập tên đối tác và tải bộ hồ sơ mẫu bên dưới.
            </span>
          ) : (
            profiles.map((p) => {
              const active = p.id === selectedProfileId;
              const matchesProject =
                normalizeClientTemplateKey(p.partnerName) === normalizeClientTemplateKey(project.client);
              return (
                <div
                  key={p.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-bold transition-all ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => loadProfileIntoForm(p)}
                    className="inline-flex items-center gap-1.5"
                  >
                    <Building2 className="w-3 h-3" />
                    <span>{p.partnerName}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {p.templates.length} mẫu
                    </span>
                    {matchesProject && (
                      <span
                        className={`text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded-md ${
                          active ? 'bg-emerald-400/25 text-emerald-100' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        Dự án này
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    title="Xóa hồ sơ đối tác"
                    onClick={() => handleDeleteProfile(p.id)}
                    className={`p-0.5 rounded hover:bg-rose-500/20 ${
                      active ? 'text-indigo-200 hover:text-white' : 'text-slate-400 hover:text-rose-600'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Khu vực Chọn Tên đối tác + Upload trọn bộ hồ sơ dự án cũ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-slate-900">1. Định danh CĐT / Tổng thầu</h4>
            {isMatchedCurrentClient && (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                Khớp CĐT dự án hiện tại
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Tên Chủ đầu tư / Tổng thầu *
              </label>
              <input
                type="text"
                value={partnerName}
                onChange={(e) => {
                  setPartnerName(e.target.value);
                  setPartnerLegal((prev) => ({ ...prev, companyName: e.target.value }));
                }}
                placeholder="VD: Công ty TNHH Aeon Mall Việt Nam / Tổng thầu Coteccons..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Phân loại đối tác
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPartnerType('CLIENT')}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    partnerType === 'CLIENT'
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-800 shadow-sm'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Chủ đầu tư (CĐT)
                </button>
                <button
                  type="button"
                  onClick={() => setPartnerType('GENERAL_CONTRACTOR')}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    partnerType === 'GENERAL_CONTRACTOR'
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-800 shadow-sm'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Tổng thầu
                </button>
              </div>
            </div>
          </div>

          {/* Khu vực Drag & Drop Upload trọn bộ hồ sơ cũ */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleBatchUploadPack(e.dataTransfer.files);
              }
            }}
            className={`mt-2 rounded-xl border-2 border-dashed p-4 text-center transition-all ${
              isDragging
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-indigo-200 bg-indigo-50/30 hover:border-indigo-400'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".docx,.xlsx,.xls,.pdf,.txt,.png,.jpg,.jpeg"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleBatchUploadPack(e.target.files);
                }
              }}
              className="hidden"
            />
            <Sparkles className="w-6 h-6 text-indigo-600 mx-auto mb-1.5" />
            <div className="text-xs font-extrabold text-slate-900">
              Upload trọn bộ hồ sơ hoàn chỉnh dự án cũ
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Chọn cùng lúc nhiều file (.docx, .xlsx, .pdf) gồm Hợp đồng, Báo giá, Tạm ứng, NT 70%, NT khối lượng, ĐNTT, Bàn giao, Quyết toán.
            </p>
            <button
              type="button"
              disabled={busyBatch}
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-sm"
            >
              {busyBatch ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  AI đang đọc &amp; phân loại trọn bộ hồ sơ...
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  Chọn nhiều file hồ sơ để AI học ngay
                </>
              )}
            </button>
          </div>

          {learnedSummary && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-700">
              <div className="font-extrabold text-indigo-700 mb-0.5 flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Ghi chú AI đã học từ bộ hồ sơ:
              </div>
              {learnedSummary}
            </div>
          )}
        </div>

        {/* Cột phải: Thông tin pháp nhân Đối tác & Pháp nhân chuẩn Nikkoh */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-indigo-600" />
                2. Thông tin Pháp nhân Đối tác ({partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'Chủ đầu tư'})
              </h4>
              <button
                type="button"
                onClick={handleSaveManual}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm"
              >
                <Save className="w-3.5 h-3.5" /> Lưu hồ sơ đối tác
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Tên pháp nhân đầy đủ</label>
                <input
                  type="text"
                  value={partnerLegal.companyName || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, companyName: e.target.value }))}
                  placeholder="Tên công ty ghi trên Hợp đồng / Hóa đơn"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Mã số thuế (MST)</label>
                <input
                  type="text"
                  value={partnerLegal.taxCode || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, taxCode: e.target.value }))}
                  placeholder="VD: 0312345678"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Người đại diện &amp; Chức vụ</label>
                <input
                  type="text"
                  value={partnerLegal.representative || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, representative: e.target.value }))}
                  placeholder="VD: Ông Nguyễn Văn A — Tổng Giám đốc"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Địa chỉ trụ sở</label>
                <input
                  type="text"
                  value={partnerLegal.address || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Địa chỉ xuất hóa đơn / ký hợp đồng"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Số tài khoản ngân hàng</label>
                <input
                  type="text"
                  value={partnerLegal.bankAccount || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, bankAccount: e.target.value }))}
                  placeholder="Số tài khoản"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Ngân hàng / Chi nhánh</label>
                <input
                  type="text"
                  value={partnerLegal.bankName || ''}
                  onChange={(e) => setPartnerLegal((p) => ({ ...p, bankName: e.target.value }))}
                  placeholder="VD: Vietcombank — CN TP.HCM"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h4 className="text-sm font-extrabold text-slate-900">
              3. Thông tin Pháp nhân chuẩn Công ty Nikkoh (Tự điền vào biểu mẫu)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Tên công ty Nikkoh</label>
                <input
                  type="text"
                  value={nikkohLegal.companyName || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, companyName: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">MST Nikkoh</label>
                <input
                  type="text"
                  value={nikkohLegal.taxCode || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, taxCode: e.target.value }))}
                  placeholder="MST Nikkoh"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Người đại diện Nikkoh</label>
                <input
                  type="text"
                  value={nikkohLegal.representative || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, representative: e.target.value }))}
                  placeholder="Giám đốc đại diện ký"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">STK nhận tiền Nikkoh</label>
                <input
                  type="text"
                  value={nikkohLegal.bankAccount || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, bankAccount: e.target.value }))}
                  placeholder="Số tài khoản Nikkoh"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Ngân hàng Nikkoh</label>
                <input
                  type="text"
                  value={nikkohLegal.bankName || ''}
                  onChange={(e) => setNikkohLegal((p) => ({ ...p, bankName: e.target.value }))}
                  placeholder="Ngân hàng & chi nhánh"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Kho Form mẫu gốc đặc thù của đối tác */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-extrabold text-slate-900">
              4. Kho Form Mẫu Gốc Đặc Thù Của "{partnerName || 'Đối tác'}" ({templates.length} mẫu)
            </h4>
            <p className="text-[11px] text-slate-500">
              Tự động xuất hiện trong phần gợi ý dùng mẫu gốc tại Ô 01 (Hợp đồng &amp; Tạm ứng), Ô 02 (Thanh toán giữa kỳ) và Ô 03 (Quyết toán).
            </p>
          </div>
        </div>

        {templates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
            Chưa có biểu mẫu gốc nào cho đối tác này. Hãy kéo thả hoặc bấm nút chọn nhiều file hồ sơ cũ ở khung bên trên để AI tự phân loại.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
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
                        ? 'Áp dụng: Ô 01 & 02'
                        : tpl.phase === 'STAGE_3'
                        ? 'Áp dụng: Ô 03 Quyết toán'
                        : 'Áp dụng: Toàn dự án'}
                    </span>
                    {tpl.originalFileFormat ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold uppercase">
                        .{tpl.originalFileFormat} gốc 100%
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
  );
};
