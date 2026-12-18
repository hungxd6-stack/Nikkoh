import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileCheck2,
  FileSignature,
  FolderOpen,
  Loader2,
  Lock,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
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
  buildClientReferenceKnowledge,
  canAccessClientContractHub,
  ClientHistoricalFormSample,
  computeContractStageOverviewMetrics,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import {
  autoFillAndCheckClientFormWithAi,
  exportFormatPreservingOfficeFile,
  ingestHistoricalClientReferenceDocsWithAi,
} from '../../services/contractAiService';
import {
  detectOfficeFormat,
  downloadWordRtfFallbackFile,
} from '../../utils/formatPreservingExport';
import { buildInlineHighlightIssues } from '../../utils/inlineFormHighlights';
import { stripXmlGarbageFromText } from '../../utils/vietnameseNfc';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { DocumentReviewEditorModal } from '../contracts/DocumentReviewEditorModal';
import { PartnerProfileModal } from '../contracts/PartnerProfileModal';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3';

interface ClientContractHubTabProps {
  project: Project;
  allProjects?: Project[];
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
  allProjects = [],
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
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [showPriorSamples, setShowPriorSamples] = useState(false);
  const [ingestingRefDocs, setIngestingRefDocs] = useState(false);
  const [refProgressMsg, setRefProgressMsg] = useState('');
  const [refNotice, setRefNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [openingSampleId, setOpeningSampleId] = useState<string | null>(null);
  const [exportingSampleId, setExportingSampleId] = useState<string | null>(null);
  const [quickReviewSample, setQuickReviewSample] = useState<{
    sample: ClientHistoricalFormSample;
    filledText: string;
    baselineText: string;
    replacements: DocumentTextReplacement[];
    issues: StageFormCheckIssue[];
    summary?: string;
  } | null>(null);

  useEffect(() => {
    const onKbUpdated = () => setKbRefreshTick((v) => v + 1);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => {
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    };
  }, []);

  const matchedPartner = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.client, cm.clientTaxCode]
  );

  const clientRefKnowledge = useMemo(
    () =>
      buildClientReferenceKnowledge({
        clientName: project.client,
        currentProjectId: project.id,
        taxCode: cm.clientTaxCode,
        allProjects,
        partnerProfile: matchedPartner,
      }),
    [project.client, project.id, cm.clientTaxCode, allProjects, matchedPartner]
  );

  // Mặc định mở đúng Ô giai đoạn hiện tại khi chuyển dự án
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

  /** Nạp thêm hồ sơ cũ của CĐT làm chuẩn đối chiếu (đa tệp, lưu gọn nhẹ lên Supabase) */
  const handleUploadHistoricalReferenceFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setIngestingRefDocs(true);
    setRefNotice(null);
    setRefProgressMsg(`Đang nạp ${files.length} hồ sơ cũ của ${project.client}...`);
    try {
      const res = await ingestHistoricalClientReferenceDocsWithAi({
        clientName: matchedPartner?.partnerName || project.client,
        taxCode: cm.clientTaxCode,
        partnerType: matchedPartner?.partnerType ?? 'CLIENT',
        files,
        actorName: currentUser.name,
        onProgress: (p) => setRefProgressMsg(p.message),
      });
      if (!res.ok) {
        setRefNotice({
          type: 'err',
          text: res.error || 'Không thể nạp hồ sơ cũ của Chủ đầu tư.',
        });
        return;
      }
      setKbRefreshTick((v) => v + 1);
      setShowPriorSamples(true);
      const stdNote =
        res.extractedStandards.length > 0
          ? ` · Đã rút trích ${res.extractedStandards.length} quy chuẩn đối chiếu`
          : '';
      setRefNotice({
        type: 'ok',
        text: `Đã nạp ${res.addedCount} hồ sơ cũ vào kho chuẩn đối chiếu của ${project.client}${stdNote}. Mọi biểu mẫu upload mới sẽ tự động đối chiếu chéo với kho này!`,
      });
    } finally {
      setIngestingRefDocs(false);
      setRefProgressMsg('');
    }
  };

  /** Mở xem & đối chiếu trực tiếp 1 mẫu đã duyệt từ dự án trước của CĐT */
  const handleInspectPriorSample = async (sample: ClientHistoricalFormSample) => {
    const cleanText = stripXmlGarbageFromText(sample.content || '');
    if (!cleanText.trim()) {
      setRefNotice({
        type: 'err',
        text: `Biểu mẫu "${sample.fileName}" chưa có văn bản xem trước — bạn có thể bấm tải file gốc bên cạnh.`,
      });
      return;
    }
    setOpeningSampleId(sample.id);
    try {
      const aiRes = await autoFillAndCheckClientFormWithAi(project, {
        templateText: cleanText,
        title: sample.title,
        stageLabel: sample.stageLabel || '02. Thanh toán đợt',
        amount: project.contractValue,
        allProjects,
      });
      if (aiRes.ok && aiRes.data) {
        const rep = aiRes.data;
        const filled = rep.filledContent || cleanText;
        const issues = [
          ...buildInlineHighlightIssues(
            filled,
            rep.spellingErrors,
            rep.formatErrors,
            rep.mismatchErrors
          ),
          ...(rep.autoFilledIssues ?? []),
        ];
        setQuickReviewSample({
          sample,
          filledText: filled,
          baselineText: cleanText,
          replacements: rep.replacements ?? [],
          issues,
          summary: rep.summary,
        });
      } else {
        setQuickReviewSample({
          sample,
          filledText: cleanText,
          baselineText: cleanText,
          replacements: [],
          issues: [],
          summary: `Bản mẫu từ ${sample.sourceLabel}. Bạn có thể kiểm tra và tải xuống theo định dạng gốc.`,
        });
      }
    } finally {
      setOpeningSampleId(null);
    }
  };

  const handleDownloadPriorSample = async (sample: ClientHistoricalFormSample) => {
    setExportingSampleId(sample.id);
    try {
      const fmt =
        sample.originalFileFormat ||
        detectOfficeFormat(sample.fileName, sample.originalFileMimeType);
      if (fmt && (sample.originalFileBase64 || sample.fileUrl)) {
        const res = await exportFormatPreservingOfficeFile({
          form: {
            id: sample.id,
            title: sample.title,
            sourceFileName: sample.fileName,
            sourceFileUrl: sample.fileUrl,
            originalFileBase64: sample.originalFileBase64,
            originalFileMimeType: sample.originalFileMimeType,
            originalFileFormat: fmt,
            content: sample.content || '',
          },
          projectCode: project.code,
        });
        if (res.ok) return;
      }
      if (sample.fileUrl && typeof window !== 'undefined') {
        const a = document.createElement('a');
        a.href = sample.fileUrl;
        a.download = sample.fileName;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      downloadWordRtfFallbackFile({
        title: sample.title,
        content: sample.content || sample.title,
        projectCode: project.code,
      });
    } finally {
      setExportingSampleId(null);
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
      subtitle: cm.settlementSheetSummary
        ? cm.settlementSheetSummary
        : 'Quyết toán, Nghiệm thu & Thanh lý',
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

      {/* KHO HỒ SƠ ĐỐI CHIẾU THEO CHỦ ĐẦU TƯ — TỰ ĐỘNG GOM TỪ DỰ ÁN TRƯỚC & NẠP HỒ SƠ CŨ */}
      <div
        className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs space-y-2.5"
        data-testid="client-reference-knowledge-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-indigo-300">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  Kho hồ sơ đối chiếu CĐT: {clientRefKnowledge.clientName}
                </span>
                <span className="text-[11px] font-semibold text-slate-600">
                  · {clientRefKnowledge.samples.length} biểu mẫu từ{' '}
                  <strong className="font-mono">{clientRefKnowledge.priorProjectsCount}</strong> dự án trước
                </span>
                {clientRefKnowledge.referenceStandards.length > 0 && (
                  <span className="text-[11px] font-bold text-indigo-700">
                    · {clientRefKnowledge.referenceStandards.length} quy chuẩn đối chiếu
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Khi Kế toán upload file mới ở dưới, AI tự đối chiếu chéo đồng thời với{' '}
                <strong className="text-slate-700">Hợp đồng/BOQ/Quyết toán dự án này</strong> &amp;{' '}
                <strong className="text-slate-700">lịch sử biểu mẫu chuẩn của CĐT</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {clientRefKnowledge.samples.length > 0 && (
              <button
                type="button"
                onClick={() => setShowPriorSamples((v) => !v)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {showPriorSamples
                  ? 'Thu gọn mẫu dự án trước'
                  : `Lấy mẫu dự án trước (${clientRefKnowledge.samples.length})`}
              </button>
            )}

            <label
              data-testid="upload-historical-client-docs-btn"
              className={`inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer ${
                ingestingRefDocs ? 'opacity-60 pointer-events-none' : ''
              }`}
              title="Tải nhiều hồ sơ cũ (Word/Excel/PDF) của cùng Chủ đầu tư để làm chuẩn đối chiếu quy tắc đánh số, người ký & bảng biểu"
            >
              {ingestingRefDocs ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>
                {ingestingRefDocs
                  ? refProgressMsg || 'Đang nạp hồ sơ chuẩn...'
                  : '📂 Nạp thêm hồ sơ cũ của CĐT làm chuẩn đối chiếu'}
              </span>
              <input
                type="file"
                multiple
                accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                disabled={ingestingRefDocs}
                onChange={(e) => {
                  void handleUploadHistoricalReferenceFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {refNotice && (
          <div
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold ${
              refNotice.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {refNotice.text}
          </div>
        )}

        {showPriorSamples && (
          <div className="space-y-2 pt-2 border-t border-slate-200">
            {clientRefKnowledge.referenceStandards.length > 0 && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 space-y-1">
                <div className="font-bold text-slate-900">
                  Quy chuẩn đối chiếu tự động cho {clientRefKnowledge.clientName}:
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {clientRefKnowledge.referenceStandards.slice(0, 6).map((rule, idx) => (
                    <li key={idx}>{rule}</li>
                  ))}
                </ul>
              </div>
            )}

            {clientRefKnowledge.samples.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {clientRefKnowledge.samples.map((sample) => (
                  <div
                    key={sample.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs hover:border-indigo-300"
                  >
                    <button
                      type="button"
                      disabled={openingSampleId === sample.id}
                      onClick={() => void handleInspectPriorSample(sample)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                      title="Mở xem, kiểm tra đối chiếu sang dự án mới & chỉnh sửa trước khi tải xuống"
                    >
                      <div className="font-bold text-slate-800 hover:text-indigo-700 truncate">
                        {openingSampleId === sample.id ? '⏳ ' : '📄 '}
                        {sample.title}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {sample.sourceLabel} · {sample.fileName}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={exportingSampleId === sample.id}
                      onClick={() => void handleDownloadPriorSample(sample)}
                      className="p-1.5 rounded hover:bg-indigo-100 text-indigo-600 shrink-0 cursor-pointer"
                      title="Tải xuống bản gốc từ dự án trước"
                    >
                      {exportingSampleId === sample.id ? (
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
      </div>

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
            allProjects={allProjects}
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
            allProjects={allProjects}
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
            allProjects={allProjects}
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

      {/* Modal Rà soát & Sửa trực tiếp mẫu lấy từ dự án trước của CĐT */}
      {quickReviewSample && (
        <DocumentReviewEditorModal
          isOpen={Boolean(quickReviewSample)}
          onClose={() => setQuickReviewSample(null)}
          documentId={quickReviewSample.sample.id}
          documentTitle={quickReviewSample.sample.title}
          documentSubtitle={`📄 Mẫu từ ${quickReviewSample.sample.sourceLabel} · Bấm lỗi bên phải để tự cuộn & sửa trực tiếp`}
          project={project}
          currentUser={currentUser}
          initialContent={quickReviewSample.filledText}
          baselineContent={quickReviewSample.baselineText}
          initialIssues={quickReviewSample.issues}
          initialTextReplacements={quickReviewSample.replacements}
          sourceFileName={quickReviewSample.sample.fileName}
          sourceFileUrl={quickReviewSample.sample.fileUrl}
          originalFileBase64={quickReviewSample.sample.originalFileBase64}
          originalFileMimeType={quickReviewSample.sample.originalFileMimeType}
          originalFileFormat={
            quickReviewSample.sample.originalFileFormat ??
            detectOfficeFormat(
              quickReviewSample.sample.fileName,
              quickReviewSample.sample.originalFileMimeType
            ) ??
            undefined
          }
          aiSummary={quickReviewSample.summary}
          onSaveRevision={async (payload) => {
            setQuickReviewSample((prev) =>
              prev
                ? {
                    ...prev,
                    filledText: payload.content,
                    replacements: payload.textReplacements,
                    issues: payload.inlineIssues,
                  }
                : null
            );
            setRefNotice({
              type: 'ok',
              text: `Đã lưu chỉnh sửa cho biểu mẫu "${quickReviewSample.sample.fileName}" — sẵn sàng tải xuống (.docx / .xlsx / PDF).`,
            });
          }}
        />
      )}
    </div>
  );
};
