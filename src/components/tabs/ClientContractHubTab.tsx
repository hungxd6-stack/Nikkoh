import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileCheck2,
  FileSignature,
  Loader2,
  Lock,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  AiTrainingDocument,
  DocumentTextReplacement,
  PartnerKnowledgeProfile,
  Project,
  ProjectContractManagement,
  ProjectInfoBudgetUpdate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
  UserAccount,
} from '../../types/nikkoh';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  canAccessClientContractHub,
  computeContractStageOverviewMetrics,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import {
  AI_TRAINING_UPDATED_EVENT,
  buildAutoFilledInlineIssues,
  buildDatasetFromProject,
  buildDeterministicReplacementsForDocument,
  buildProjectContractArtifactsFromAiTraining,
  fetchAiTrainingProfilesFromSupabase,
  findMatchingFinalizedAiTrainingProfiles,
  syncProjectBundleToAiTraining,
} from '../../services/aiTrainingStore';
import { exportAiTrainingTestOutput } from '../../services/contractAiService';
import { extractDocxTextWithJsZip } from '../../utils/aiDocumentParser';
import {
  detectOfficeFormat,
  resolveOriginalOfficeBuffer,
} from '../../utils/formatPreservingExport';
import {
  hasXmlGarbage,
  normalizeVietnameseNFC,
  stripXmlGarbageFromText,
} from '../../utils/vietnameseNfc';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { DocumentReviewEditorModal } from '../contracts/DocumentReviewEditorModal';
import { PartnerProfileModal } from '../contracts/PartnerProfileModal';
import { CircuitBrainIcon } from './AiTrainingTab';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3';

interface ClientContractHubTabProps {
  project: Project;
  currentUser: UserAccount;
  users?: UserAccount[];
  onUpdateProjectInfo?: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateProjectTaxConfig?: (
    projectId: string,
    payload: { corporateTaxRate?: number; clientVatRatePercent?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmClientPaymentStage?: (
    projectId: string,
    payload: ConfirmClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRevokeClientPaymentStage?: (
    projectId: string,
    payload: RevokeClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
}

export const ClientContractHubTab: React.FC<ClientContractHubTabProps> = ({
  project,
  currentUser,
  users = [],
  onUpdateProjectInfo,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onNotifyFormAssigned,
}) => {
  // BẢO MẬT TUYỆT ĐỐI: CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) được mở Bảng Quản lý Hợp đồng
  if (!canAccessClientContractHub(currentUser)) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-rose-950">
          Khu vực bảo mật — Chỉ dành cho Giám đốc và Kế toán
        </h3>
        <p className="text-xs text-rose-800 max-w-md mx-auto">
          Bảng Quản lý Hợp đồng &amp; Hồ sơ Thanh Quyết Toán CĐT chỉ phân quyền cho Giám đốc và Kế toán. PM / GĐDA vui lòng theo dõi tiến độ 3 giai đoạn ở thẻ tổng quan dự án.
        </p>
      </div>
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const metrics = useMemo(
    () => computeContractStageOverviewMetrics(project, todayStr),
    [project, todayStr]
  );

  const [kbRefreshTick, setKbRefreshTick] = useState(0);
  const [aiTrainingTick, setAiTrainingTick] = useState(0);
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [selectedAiProfileId, setSelectedAiProfileId] = useState<string>('');
  const [applyingAiProfile, setApplyingAiProfile] = useState(false);
  const [exportingAiDocId, setExportingAiDocId] = useState<string | null>(null);
  const [showAiDocExports, setShowAiDocExports] = useState(false);
  const [aiApplyNotice, setAiApplyNotice] = useState<string | null>(null);
  const [syncingBundleToAi, setSyncingBundleToAi] = useState(false);
  const [quickReviewDoc, setQuickReviewDoc] = useState<{
    doc: AiTrainingDocument;
    filledText: string;
    baselineText: string;
    replacements: DocumentTextReplacement[];
    issues: StageFormCheckIssue[];
  } | null>(null);

  useEffect(() => {
    const onKbUpdated = () => setKbRefreshTick((v) => v + 1);
    const onAiTrainingUpdated = () => setAiTrainingTick((v) => v + 1);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    window.addEventListener(AI_TRAINING_UPDATED_EVENT, onAiTrainingUpdated);
    void fetchAiTrainingProfilesFromSupabase().then(() => setAiTrainingTick((v) => v + 1));
    return () => {
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
      window.removeEventListener(AI_TRAINING_UPDATED_EVENT, onAiTrainingUpdated);
    };
  }, []);

  const matchedPartner = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.client, cm.clientTaxCode]
  );

  const matchedAiProfiles = useMemo(
    () =>
      findMatchingFinalizedAiTrainingProfiles(
        project.client,
        project.packageType || project.name
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aiTrainingTick, project.client, project.packageType, project.name]
  );

  const hasUploadedContractOrForms = useMemo(
    () =>
      Boolean(
        cm.signedFileName ||
          cm.signedFileUrl ||
          cm.draftWorkspace?.fileName ||
          (cm.draftWorkspace?.content && cm.draftWorkspace.content.trim().length > 20) ||
          (cm.templates && cm.templates.length > 0) ||
          (cm.stageForms && cm.stageForms.length > 0) ||
          cm.appliedAiTrainingProfileId
      ),
    [cm]
  );

  const activeAiProfile = useMemo(() => {
    if (matchedAiProfiles.length === 0) return null;
    if (selectedAiProfileId) {
      const picked = matchedAiProfiles.find((p) => p.id === selectedAiProfileId);
      if (picked) return picked;
    }
    if (cm.appliedAiTrainingProfileId) {
      const applied = matchedAiProfiles.find((p) => p.id === cm.appliedAiTrainingProfileId);
      if (applied) return applied;
    }
    return matchedAiProfiles[0];
  }, [matchedAiProfiles, selectedAiProfileId, cm.appliedAiTrainingProfileId]);

  const handleApplyAiTrainingProfile = async () => {
    if (!activeAiProfile) return;
    setApplyingAiProfile(true);
    setAiApplyNotice(null);
    try {
      const artifacts = buildProjectContractArtifactsFromAiTraining(
        activeAiProfile,
        project,
        currentUser.name
      );
      const mergedTemplates = [
        ...artifacts.templates,
        ...(cm.templates ?? []).filter(
          (e) => !artifacts.templates.some((t) => t.id === e.id || t.fileName === e.fileName)
        ),
      ];
      const mergedForms = [
        ...artifacts.stageForms,
        ...(cm.stageForms ?? []).filter(
          (e) => !artifacts.stageForms.some((f) => f.id === e.id || f.title === e.title)
        ),
      ];
      const legal = activeAiProfile.partnerLegal;
      await onSaveContractManagement(project.id, {
        ...cm,
        clientTaxCode: cm.clientTaxCode || legal?.taxCode,
        clientAddress: cm.clientAddress || legal?.address,
        clientRepresentative: cm.clientRepresentative || legal?.representative,
        clientBankAccount: cm.clientBankAccount || legal?.bankAccount,
        clientBankName: cm.clientBankName || legal?.bankName,
        partnerLegalSnapshot: cm.partnerLegalSnapshot ?? legal,
        templates: mergedTemplates,
        stageForms: mergedForms,
        appliedAiTrainingProfileId: activeAiProfile.id,
        appliedAiTrainingProfileName: `${activeAiProfile.partnerName} — ${activeAiProfile.packageType}`,
        appliedAiTrainingAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
      setAiApplyNotice(
        `Đã áp dụng Bộ mẫu chuẩn "${activeAiProfile.partnerName} (${activeAiProfile.packageType})" và tự điền dữ liệu Hợp đồng / BOQ / Quyết toán cho ${artifacts.stageForms.length} biểu mẫu giai đoạn.`
      );
    } finally {
      setApplyingAiProfile(false);
    }
  };

  const handleOpenProjectDocForReviewFromAiProfile = (doc: AiTrainingDocument) => {
    if (!activeAiProfile) return;
    const cleanedDoc: AiTrainingDocument = {
      ...doc,
      extractedText: stripXmlGarbageFromText(doc.extractedText || ''),
    };
    const dataset = buildDatasetFromProject(project);
    const { replacements, filledText } = buildDeterministicReplacementsForDocument(
      cleanedDoc,
      activeAiProfile.fieldRules,
      dataset
    );
    const autoFilledIssues = buildAutoFilledInlineIssues(
      replacements,
      `⚡ Mẫu chuẩn AI Training (${activeAiProfile.packageType || 'Fit-out'})`
    );
    setQuickReviewDoc({
      doc: cleanedDoc,
      filledText: stripXmlGarbageFromText(filledText || cleanedDoc.extractedText || ''),
      baselineText: cleanedDoc.extractedText || '',
      replacements,
      issues: autoFilledIssues,
    });

    // Nếu bản lưu cũ trong Supabase từng bị dính rác XML, tự động đọc lại trực tiếp từ file .docx gốc bằng DOMParser
    if (
      hasXmlGarbage(doc.extractedText) &&
      detectOfficeFormat(doc.fileName, doc.mimeType) === 'docx'
    ) {
      void (async () => {
        try {
          const buf = await resolveOriginalOfficeBuffer({
            form: {
              id: doc.id,
              originalFileBase64: doc.originalFileBase64,
              sourceFileUrl: doc.fileUrl,
            },
          });
          if (!buf) return;
          const freshBaseline = await extractDocxTextWithJsZip(buf);
          if (!freshBaseline) return;
          const freshDoc: AiTrainingDocument = { ...doc, extractedText: freshBaseline };
          const freshRes = buildDeterministicReplacementsForDocument(
            freshDoc,
            activeAiProfile.fieldRules,
            dataset
          );
          const freshIssues = buildAutoFilledInlineIssues(
            freshRes.replacements,
            `⚡ Mẫu chuẩn AI Training (${activeAiProfile.packageType || 'Fit-out'})`
          );
          setQuickReviewDoc((curr) =>
            curr && curr.doc.id === doc.id
              ? {
                  doc: freshDoc,
                  filledText: normalizeVietnameseNFC(freshRes.filledText || freshBaseline),
                  baselineText: freshBaseline,
                  replacements: freshRes.replacements,
                  issues: freshIssues,
                }
              : curr
          );
        } catch {
          // Đã có bản đã lọc sạch XML hiển thị ngay lập tức
        }
      })();
    }
  };

  const handleExportProjectDocFromAiProfile = async (doc: AiTrainingDocument) => {
    if (!activeAiProfile) return;
    setExportingAiDocId(doc.id);
    try {
      const dataset = buildDatasetFromProject(project);
      const { replacements, filledText } = buildDeterministicReplacementsForDocument(
        doc,
        activeAiProfile.fieldRules,
        dataset
      );
      const res = await exportAiTrainingTestOutput({
        exportType: 'ORIGINAL',
        fileName: doc.fileName,
        docId: doc.id,
        fileUrl: doc.fileUrl,
        originalFileBase64: doc.originalFileBase64,
        replacements,
        filledText,
        projectCode: project.code,
      });
      if (res.ok) {
        setAiApplyNotice(
          `Đã xuất "${res.downloadedFileName}" tự điền ${replacements.length} trường từ dự án ${project.code} (giữ nguyên 100% format gốc).`
        );
      }
    } finally {
      setExportingAiDocId(null);
    }
  };

  const handleSyncProjectBundleToAiTraining = async () => {
    setSyncingBundleToAi(true);
    setAiApplyNotice(null);
    try {
      const res = await syncProjectBundleToAiTraining(project, currentUser.name);
      if (res.ok) {
        setAiTrainingTick((v) => v + 1);
        setAiApplyNotice(
          `📤 Đã lưu ${res.addedDocsCount} tệp hồ sơ vào AI Training (${res.profileName})${
            res.syncedToCloud ? ' & đồng bộ Supabase thành công!' : '.'
          }`
        );
      } else {
        setAiApplyNotice(res.error || 'Chưa có tệp hợp đồng/biểu mẫu để lưu vào AI Training.');
      }
    } finally {
      setSyncingBundleToAi(false);
    }
  };

  // Mặc định mở đúng Ô giai đoạn hiện tại khi chuyển dự án (không tự nhảy tab khi user đang thao tác ở Ô 01)
  const [selectedTile, setSelectedTile] = useState<ContractHubTileId>(metrics.activeStageId);
  const lastProjectIdRef = React.useRef<string>(project.id);

  useEffect(() => {
    if (lastProjectIdRef.current !== project.id) {
      lastProjectIdRef.current = project.id;
      setSelectedTile(metrics.activeStageId);
    }
  }, [project.id, metrics.activeStageId]);

  const handlePartnerModalSaved = async (savedProfile: PartnerKnowledgeProfile) => {
    setKbRefreshTick((v) => v + 1);
    // Tự động đồng bộ pháp nhân CĐT vừa cập nhật vào dự án hiện tại
    const legal = savedProfile.partnerLegal;
    if (legal) {
      await onSaveContractManagement(project.id, {
        ...cm,
        clientTaxCode: legal.taxCode || cm.clientTaxCode,
        clientAddress: legal.address || cm.clientAddress,
        clientRepresentative: legal.representative || cm.clientRepresentative,
        clientBankAccount: legal.bankAccount || cm.clientBankAccount,
        clientBankName: legal.bankName || cm.clientBankName,
        partnerLegalSnapshot: legal,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
    }
  };

  const tileConfigs: Array<{
    id: ContractHubTileId;
    code: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    isCurrentProjectStage: boolean;
    workPercent: number;
    workDetail: string;
    gradient: {
      percent: number;
      cssGradient: string;
      label: string;
    };
  }> = [
    {
      id: 'stage1',
      code: '01',
      title: 'Chuẩn bị',
      subtitle: 'Ký HĐ · Báo giá BOQ · Tạm ứng Đợt 1',
      icon: <FileSignature className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage1',
      workPercent: metrics.stage1.workPercent,
      workDetail: `${metrics.stage1.completedSteps}/${metrics.stage1.totalSteps} bước ký HĐ`,
      gradient: {
        percent: metrics.stage1.gradient.percent,
        cssGradient: metrics.stage1.gradient.cssGradient,
        label: metrics.stage1.gradient.label,
      },
    },
    {
      id: 'stage2',
      code: '02',
      title: 'Thực hiện',
      subtitle: 'Thanh toán đợt giữa kỳ (Đợt 2+)',
      icon: <ClipboardCheck className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage2',
      workPercent: metrics.stage2.workPercent,
      workDetail: metrics.stage2.isSettlement100Only
        ? '100% Quyết toán (Chuyển Ô 03)'
        : `${metrics.stage2.completedForms}/${metrics.stage2.totalForms} biểu mẫu đạt chuẩn`,
      gradient: {
        percent: metrics.stage2.gradient.percent,
        cssGradient: metrics.stage2.gradient.cssGradient,
        label: metrics.stage2.gradient.label,
      },
    },
    {
      id: 'stage3',
      code: '03',
      title: 'Kết thúc',
      subtitle: 'Quyết toán, Nghiệm thu & Thanh lý',
      icon: <FileCheck2 className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage3',
      workPercent: metrics.stage3.workPercent,
      workDetail: `${metrics.stage3.completedForms}/${metrics.stage3.totalForms} biểu mẫu QT đạt chuẩn`,
      gradient: {
        percent: metrics.stage3.gradient.percent,
        cssGradient: metrics.stage3.gradient.cssGradient,
        label: metrics.stage3.gradient.label,
      },
    },
  ];

  return (
    <div className="space-y-4" data-testid="client-contract-hub-tab">
      {/* Header nổi bật Tên Dự Án, Nút Hồ sơ CĐT mở nhanh Modal & Trạng thái Hợp đồng */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-tabular font-extrabold text-indigo-200">
                {project.code}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-300 font-semibold truncate">
                {project.client}
              </span>
              <span className="text-slate-500">·</span>
              <span className="inline-flex items-center gap-1 text-amber-300 text-[11px] font-bold">
                <ShieldAlert className="w-3.5 h-3.5" /> Giám đốc &amp; Kế toán
              </span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white leading-tight">
              {project.name}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setPartnerModalOpen(true)}
              data-testid="quick-open-partner-profile-btn"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-extrabold transition-colors cursor-pointer max-w-[260px]"
              title="Mở hồ sơ pháp nhân, người ký và mẫu Hợp đồng của CĐT này"
            >
              <Building2 className="w-4 h-4 text-indigo-300 shrink-0" />
              <span className="truncate">
                🏢 Hồ sơ CĐT: {matchedPartner?.partnerName || project.client}
              </span>
            </button>

            {hasUploadedContractOrForms && (
              <button
                type="button"
                disabled={syncingBundleToAi}
                onClick={() => void handleSyncProjectBundleToAiTraining()}
                data-testid="save-bundle-to-ai-training-btn"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-60 px-3 py-2 text-xs font-bold text-emerald-100 transition-colors cursor-pointer"
                title="Lưu trọn bộ Hợp đồng & Biểu mẫu của dự án này vào kho AI Training của Chủ đầu tư"
              >
                {syncingBundleToAi ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Upload className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                )}
                <span>Lưu bộ hồ sơ này vào AI Training</span>
              </button>
            )}

            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                Trạng thái Hợp đồng
              </div>
              <div
                className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-extrabold ${
                  cm.status === 'SIGNED'
                    ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                    : 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {cm.status === 'SIGNED'
                  ? `Đã ký ${cm.contractNumber ? `(${cm.contractNumber})` : formatDateVN(cm.signedDate)}`
                  : 'Đang chuẩn bị / Soạn thảo'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {aiApplyNotice && (!activeAiProfile || !hasUploadedContractOrForms) && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800">
          {aiApplyNotice}
        </div>
      )}

      {/* CHỈ hiển thị thanh liên thông Bộ Mẫu Chuẩn AI Training sau khi đã tải Hợp đồng / có đầu mục hồ sơ thực tế của dự án (tránh đoán mò gây nhiễu) */}
      {activeAiProfile && hasUploadedContractOrForms && (
        <div
          className="rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 shadow-xs space-y-2.5"
          data-testid="ai-training-matched-banner"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                <CircuitBrainIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold text-indigo-950">
                    AI Training đã nhận diện Bộ Mẫu Chuẩn: {activeAiProfile.partnerName}
                  </span>
                  <span className="rounded bg-white px-2 py-0.5 text-[11px] font-bold text-indigo-700 border border-indigo-200">
                    {activeAiProfile.packageType}
                  </span>
                  {cm.appliedAiTrainingProfileId === activeAiProfile.id && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Đã áp dụng
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Gồm <strong className="font-mono">{activeAiProfile.documents.length}</strong> tệp mẫu gốc (Word/Excel/PDF) &amp;{' '}
                  <strong className="font-mono">{activeAiProfile.fieldRules.length}</strong> quy tắc ánh xạ — Tự điền dữ liệu từ Hợp đồng, BOQ &amp; Quyết toán, giữ nguyên 100% định dạng gốc.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {matchedAiProfiles.length > 1 && (
                <select
                  value={activeAiProfile.id}
                  onChange={(e) => setSelectedAiProfileId(e.target.value)}
                  aria-label="Chọn gói thầu AI Training"
                  className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
                >
                  {matchedAiProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      Gói thầu: {p.packageType} ({p.documents.length} mẫu)
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setShowAiDocExports((v) => !v)}
                className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
              >
                {showAiDocExports ? 'Ẩn tải nhanh mẫu' : `Tải nhanh Form (${activeAiProfile.documents.length})`}
              </button>

              <button
                type="button"
                disabled={applyingAiProfile}
                onClick={handleApplyAiTrainingProfile}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                {applyingAiProfile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {cm.appliedAiTrainingProfileId === activeAiProfile.id
                  ? 'Đồng bộ lại dữ liệu vào Form'
                  : 'Áp dụng Bộ Mẫu & Tự điền'}
              </button>
            </div>
          </div>

          {aiApplyNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800">
              {aiApplyNotice}
            </div>
          )}

          {showAiDocExports && activeAiProfile.documents.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 border-t border-indigo-200/70">
              {activeAiProfile.documents.map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-1.5 rounded-lg border border-indigo-200/80 bg-white px-2.5 py-2 text-xs hover:border-indigo-400 hover:bg-indigo-50/40"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenProjectDocForReviewFromAiProfile(doc)}
                    className="flex-1 min-w-0 text-left font-semibold text-slate-800 hover:text-indigo-700 truncate cursor-pointer"
                    title="Mở xem & chỉnh sửa trực tiếp toàn văn trước khi xuất bản gốc"
                  >
                    ⚡ {doc.fileName}
                  </button>
                  <button
                    type="button"
                    disabled={exportingAiDocId === doc.id}
                    onClick={() => void handleExportProjectDocFromAiProfile(doc)}
                    className="p-1 rounded hover:bg-indigo-100 text-indigo-600 shrink-0 cursor-pointer"
                    title="Tải xuống nhanh giữ nguyên 100% định dạng gốc"
                  >
                    {exportingAiDocId === doc.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3 Ô QUẢN LÝ CHÍNH CÂN ĐỐI: 01. Chuẩn bị | 02. Thực hiện | 03. Kết thúc */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {tileConfigs.map((tile) => {
          const isSelected = selectedTile === tile.id;
          const isGlowing = tile.isCurrentProjectStage;

          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => setSelectedTile(tile.id)}
              data-testid={`contract-hub-tile-${tile.id}`}
              className={`text-left rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 cursor-pointer ${
                isSelected
                  ? 'ring-2 ring-indigo-600 border-indigo-400 bg-indigo-50/90 shadow-lg'
                  : isGlowing
                  ? 'ring-2 ring-indigo-400/80 border-indigo-300 bg-indigo-50/50 shadow-md hover:shadow-lg'
                  : 'border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${
                      isSelected || isGlowing
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tile.icon}
                    <span>{tile.code}</span>
                  </span>
                  {isGlowing && (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                      <span className="w-2 h-2 rounded-full bg-indigo-600 animate-pulse" />
                      Đang triển khai
                    </span>
                  )}
                </div>

                <div className="text-sm font-extrabold text-slate-900 leading-snug">
                  {tile.code}. {tile.title}
                </div>
                <div className="text-[11px] text-slate-500 leading-snug">{tile.subtitle}</div>
              </div>

              {/* Thanh 1 (Tiến độ % công việc) + Thanh 2 (Dải màu Gradient cảnh báo sống động) */}
              <div className="space-y-2 pt-2 border-t border-slate-200/70">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-bold text-slate-600 truncate pr-2">
                      {tile.workDetail}
                    </span>
                    <span className="font-extrabold text-indigo-700 font-mono-tabular shrink-0">
                      {tile.workPercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/90 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                      style={{ width: `${Math.max(4, tile.workPercent)}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold text-slate-600 truncate">
                    {tile.gradient.label}
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/90 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(12, tile.gradient.percent)}%`,
                        background: tile.gradient.cssGradient,
                      }}
                    />
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* KHÔNG GIAN LÀM VIỆC CỦA Ô ĐANG CHỌN */}
      <div className="pt-1">
        {selectedTile === 'stage1' && (
          <ContractStage1PrepPanel
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onUpdateProjectInfo={onUpdateProjectInfo}
            onNotifyFormAssigned={onNotifyFormAssigned}
            onJumpToStageTile={(nextTile) => setSelectedTile(nextTile)}
          />
        )}

        {selectedTile === 'stage2' && (
          <StageDocumentFormsPanel
            phase="STAGE_2"
            excludeStageKeys={['ADVANCE_1']}
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}

        {selectedTile === 'stage3' && (
          <StageDocumentFormsPanel
            phase="STAGE_3"
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}
      </div>

      {/* Modal Hồ sơ CĐT mở ngay tại chỗ không cần rời khỏi dự án */}
      <PartnerProfileModal
        isOpen={partnerModalOpen}
        initialProfile={matchedPartner}
        defaultPartnerName={project.client}
        currentUser={currentUser}
        onClose={() => setPartnerModalOpen(false)}
        onSaved={(saved) => void handlePartnerModalSaved(saved)}
        onDeleted={() => setKbRefreshTick((v) => v + 1)}
      />

      {/* Modal Xem & Chỉnh sửa trực tiếp biểu mẫu AI Training trước khi xuất (bảo toàn 100% định dạng gốc) */}
      {quickReviewDoc && (
        <DocumentReviewEditorModal
          isOpen={Boolean(quickReviewDoc)}
          onClose={() => setQuickReviewDoc(null)}
          documentId={quickReviewDoc.doc.id}
          documentTitle={quickReviewDoc.doc.fileName.replace(/\.[^.]+$/, '')}
          documentSubtitle={`⚡ Mẫu chuẩn AI Training · Đã tự điền ${quickReviewDoc.replacements.length} trường (Bấm bất kỳ dòng nào để sửa trực tiếp)`}
          project={project}
          currentUser={currentUser}
          initialContent={quickReviewDoc.filledText}
          baselineContent={quickReviewDoc.baselineText}
          initialIssues={quickReviewDoc.issues}
          initialTextReplacements={quickReviewDoc.replacements}
          sourceFileName={quickReviewDoc.doc.fileName}
          sourceFileUrl={quickReviewDoc.doc.fileUrl}
          originalFileBase64={quickReviewDoc.doc.originalFileBase64}
          originalFileMimeType={quickReviewDoc.doc.mimeType}
          originalFileFormat={
            detectOfficeFormat(quickReviewDoc.doc.fileName, quickReviewDoc.doc.mimeType) ??
            undefined
          }
          aiSummary={`Đã tự động điền ${quickReviewDoc.replacements.length} trường từ dữ liệu thực tế dự án ${project.code}. Các vị trí màu xanh lam là dữ liệu AI tự điền — bấm trực tiếp vào bất kỳ dòng nào để chỉnh sửa trước khi tải xuống.`}
          appendices={
            quickReviewDoc.doc.slot === 'CONTRACT' ? cm.draftWorkspace?.appendices : undefined
          }
          onSaveRevision={async (payload) => {
            setQuickReviewDoc((prev) =>
              prev
                ? {
                    ...prev,
                    filledText: payload.content,
                    replacements: payload.textReplacements,
                    issues: payload.inlineIssues,
                  }
                : null
            );
            setAiApplyNotice(
              `Đã lưu chỉnh sửa cho biểu mẫu "${quickReviewDoc.doc.fileName}" — sẵn sàng tải xuống bản gốc (.docx/.xlsx/PDF).`
            );
          }}
        />
      )}
    </div>
  );
};
