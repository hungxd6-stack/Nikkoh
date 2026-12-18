import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  Lock,
  Plus,
  Printer,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  ClientSettlementAddendum,
  DocumentTextReplacement,
  Project,
  ProjectContractManagement,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
  UserAccount,
} from '../types/nikkoh';
import { WordA4Sheet } from './contracts/WordA4PageSheet';
import {
  buildDnttReuseReplacementsAndContent,
  canAssignStageFormTask,
  canEditStageForm,
  canUploadSettlementSheet,
  canViewContractAndPaymentWarnings,
  computeFinalSettlementDnttBreakdown,
  computeStage2PaymentWarnings,
  computeStage3SettlementGradient,
  downloadQaErrorReportFile,
  exportStandardDocumentToPdfPrint,
  extractTemplatePlaceholders,
  findProjectDnttTemplateSource,
  getEffectiveContractManagement,
  getSilentClientTemplates,
  isDnttFormTitle,
  propagateProjectDnttTemplate,
  saveSilentClientTemplate,
} from '../utils/contractWorkflow';
import {
  applyInlineIssueFix,
  buildContextualReplacementPair,
  buildInlineHighlightIssues,
  confirmInlineIssueValid,
  countPendingInlineIssues,
  extractQuickSuggestionValue,
  findBestMatchingClientTemplate,
  findStrictMatchingClientTemplate,
  resolveFormInlineIssues,
  segmentDocumentWithHighlights,
} from '../utils/inlineFormHighlights';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  downloadWordRtfFallbackFile,
  exportFormatPreservingOfficeFile,
  MAX_INLINE_BASE64_BYTES,
  normalizeReplacementList,
} from '../utils/formatPreservingExport';
import { syncUploadedDocumentToAiTraining } from '../services/aiTrainingStore';
import {
  autoFillAndCheckClientFormWithAi,
  extractTemplateTextFromFile,
  parseSettlementReport,
  type SettlementSheetExtractResult,
} from '../services/contractAiService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../utils/clientPayments';
import { formatDateVN, formatVND, getRoleShortLabel } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';
import {
  DocumentReviewEditorModal,
  DocumentReviewSavePayload,
} from './contracts/DocumentReviewEditorModal';

interface StageDocumentFormsPanelProps {
  phase: 'STAGE_2' | 'STAGE_3';
  stageKeyFilter?: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT';
  excludeStageKeys?: string[];
  hidePhaseBanner?: boolean;
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
}

export const StageDocumentFormsPanel: React.FC<StageDocumentFormsPanelProps> = ({
  phase,
  stageKeyFilter,
  excludeStageKeys,
  hidePhaseBanner = false,
  project,
  allProjects = [],
  currentUser,
  users,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onNotifyFormAssigned,
}) => {
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const todayStr = new Date().toISOString().slice(0, 10);
  const canSeeGradientWarnings = canViewContractAndPaymentWarnings(currentUser);
  const canAssign = canAssignStageFormTask(currentUser);
  const canUploadSettlement = canUploadSettlementSheet(currentUser);

  const schedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const settlementDnttBreakdown = useMemo(
    () => computeFinalSettlementDnttBreakdown(project),
    [project]
  );
  const isSettlement100Only = cm.paymentScenario === 'SETTLEMENT_100_ONLY';

  const stage2Warnings = useMemo(() => {
    if (phase !== 'STAGE_2') return [];
    const list = computeStage2PaymentWarnings(project, todayStr, true);
    return list.filter(
      (w) =>
        (!stageKeyFilter || w.stageKey === stageKeyFilter) &&
        (!excludeStageKeys || !excludeStageKeys.includes(w.stageKey))
    );
  }, [phase, project, todayStr, stageKeyFilter, excludeStageKeys]);
  const stage3Warning = useMemo(
    () => (phase === 'STAGE_3' ? computeStage3SettlementGradient(project, todayStr) : null),
    [phase, project, todayStr]
  );

  const forms = useMemo(
    () =>
      cm.stageForms.filter(
        (f) =>
          f.phase === phase &&
          (!stageKeyFilter || f.stageKey === stageKeyFilter) &&
          (!excludeStageKeys || !excludeStageKeys.includes(f.stageKey))
      ),
    [cm.stageForms, phase, stageKeyFilter, excludeStageKeys]
  );

  // Mẫu lưu ngầm theo Tên Chủ đầu tư (tự gợi ý khi có sẵn)
  const silentClientTemplates = useMemo(
    () =>
      getSilentClientTemplates(project.client, cm.templates, allProjects, project.id).filter(
        (t) => t.phase === phase || t.phase === 'BOTH'
      ),
    [project.client, project.id, cm.templates, allProjects, phase]
  );

  // Mặc định KHÔNG tự chọn mục nào -> cột phải chỉ mở khi người dùng bấm chọn bên trái
  const [selectedFormId, setSelectedFormId] = useState<string | null>(null);
  const activeForm = useMemo(
    () => (selectedFormId ? forms.find((f) => f.id === selectedFormId) ?? null : null),
    [forms, selectedFormId]
  );

  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftAmount, setDraftAmount] = useState<number>(0);
  const [draftPercent, setDraftPercent] = useState<number>(0);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');

  // Fallback nhập tay trực tiếp Giá trị Quyết toán & Phát sinh (chỉ Kế toán / Giám đốc)
  const [showManualSettlementEditor, setShowManualSettlementEditor] = useState<boolean>(false);
  const [manualBaseSettled, setManualBaseSettled] = useState<number>(0);
  const [manualDiscount, setManualDiscount] = useState<number>(0);
  const [manualGrandTotal, setManualGrandTotal] = useState<number>(0);
  const [manualUseGrandTotalOverride, setManualUseGrandTotalOverride] = useState<boolean>(false);
  const [manualAddendaRows, setManualAddendaRows] = useState<ClientSettlementAddendum[]>([]);
  const [savingManualSettlement, setSavingManualSettlement] = useState<boolean>(false);

  // Inline editing state cho từng vị trí highlight
  const [editingIssueId, setEditingIssueId] = useState<string | null>(null);
  const [editingIssueValue, setEditingIssueValue] = useState<string>('');

  // Kéo thả file vào ô upload
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Thêm đầu mục giấy tờ mới
  const [showAddRowForm, setShowAddRowForm] = useState(false);
  const [newRowTitle, setNewRowTitle] = useState('');
  const defaultRowStageKey: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT' =
    stageKeyFilter ??
    (phase === 'STAGE_3'
      ? 'SETTLEMENT'
      : excludeStageKeys?.includes('ADVANCE_1')
      ? 'PAYMENT_2'
      : 'ADVANCE_1');
  const [newRowStageKey, setNewRowStageKey] = useState<'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT'>(
    defaultRowStageKey
  );

  // Chế độ Kế toán toàn quyền chỉnh sửa tự do toàn văn biểu mẫu
  const [fullTextEditMode, setFullTextEditMode] = useState(false);
  const [fullTextDraft, setFullTextDraft] = useState('');

  const [busyAi, setBusyAi] = useState(false);
  const [busySettlementUpload, setBusySettlementUpload] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Popup Form chuẩn & Track-Changes tự động bật khi AI phát hiện vị trí cần xử lý
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [lastParsedSettlementMeta, setLastParsedSettlementMeta] =
    useState<SettlementSheetExtractResult | null>(null);
  const [settlementReviewData, setSettlementReviewData] = useState<{
    fileName: string;
    fileUrl?: string;
    content: string;
    baselineContent: string;
    issues: StageFormCheckIssue[];
    summary?: string;
  } | null>(null);

  // Modal Giao việc xử lý
  const [assignModalFormId, setAssignModalFormId] = useState<string | null>(null);
  const [assignUserId, setAssignUserId] = useState<string>('');
  const [assignNote, setAssignNote] = useState<string>('');

  // Khi chuyển dự án hoặc chuyển giai đoạn, đưa cột phải về trạng thái chờ gọn nhẹ
  useEffect(() => {
    setSelectedFormId(null);
    setEditingIssueId(null);
    setEditingIssueValue('');
    setFullTextEditMode(false);
    setFullTextDraft('');
    setShowAddRowForm(false);
    setReviewModalOpen(false);
    setSettlementReviewData(null);
    setLastParsedSettlementMeta(null);
    setNewRowStageKey(defaultRowStageKey);
  }, [project.id, phase, stageKeyFilter, defaultRowStageKey]);

  // Đồng bộ form meta & gợi ý mẫu khớp nhất khi chọn đầu mục mới ở cột trái
  useEffect(() => {
    if (!activeForm) {
      setEditingIssueId(null);
      setEditingIssueValue('');
      setFullTextEditMode(false);
      setFullTextDraft('');
      return;
    }
    setDraftTitle(activeForm.title);
    setDraftAmount(activeForm.amount ?? 0);
    setDraftPercent(activeForm.percent ?? 0);
    setEditingIssueId(null);
    setEditingIssueValue('');
    setFullTextEditMode(false);
    setFullTextDraft(activeForm.content || '');

    const bestTpl =
      findStrictMatchingClientTemplate(activeForm.title, silentClientTemplates, phase) ??
      findBestMatchingClientTemplate(activeForm.title, silentClientTemplates);
    setSelectedTemplateId(bestTpl?.id ?? silentClientTemplates[0]?.id ?? '');
  }, [activeForm?.id, silentClientTemplates, phase]);

  const activeInlineIssues = useMemo(
    () => resolveFormInlineIssues(activeForm),
    [activeForm]
  );

  const pendingCount = useMemo(
    () => countPendingInlineIssues(activeInlineIssues),
    [activeInlineIssues]
  );

  const resolvedFixedCount = useMemo(
    () => activeInlineIssues.filter((it) => it.status === 'fixed').length,
    [activeInlineIssues]
  );

  const resolvedConfirmedCount = useMemo(
    () => activeInlineIssues.filter((it) => it.status === 'confirmed_valid').length,
    [activeInlineIssues]
  );

  const { segments, unmatchedIssues } = useMemo(
    () => segmentDocumentWithHighlights(activeForm?.content || '', activeInlineIssues),
    [activeForm?.content, activeInlineIssues]
  );

  const [busyExportOffice, setBusyExportOffice] = useState(false);

  const hasDocumentContent = Boolean(activeForm?.content && activeForm.content.trim().length > 0);
  const canEditCurrent = canEditStageForm(currentUser, activeForm);
  const isPrintUnlocked = Boolean(activeForm && hasDocumentContent && pendingCount === 0);

  const selectedClientTemplate = useMemo(
    () =>
      silentClientTemplates.find((t) => t.id === selectedTemplateId) ??
      silentClientTemplates[0] ??
      null,
    [silentClientTemplates, selectedTemplateId]
  );

  const linkedTemplateForActiveForm = useMemo(() => {
    if (!activeForm?.templateId) return null;
    return (
      cm.templates.find((t) => t.id === activeForm.templateId) ??
      silentClientTemplates.find((t) => t.id === activeForm.templateId) ??
      null
    );
  }, [activeForm?.templateId, cm.templates, silentClientTemplates]);

  const activeOfficeFormat = useMemo(() => {
    if (!activeForm) return null;
    return (
      activeForm.originalFileFormat ||
      linkedTemplateForActiveForm?.originalFileFormat ||
      detectOfficeFormat(
        activeForm.sourceFileName || linkedTemplateForActiveForm?.fileName,
        activeForm.originalFileMimeType || linkedTemplateForActiveForm?.originalFileMimeType
      )
    );
  }, [activeForm, linkedTemplateForActiveForm]);

  const persistForms = async (
    nextStageForms: ProjectPaymentStageForm[],
    extraPatch?: Partial<ProjectContractManagement>
  ) => {
    const nextCm: ProjectContractManagement = {
      ...cm,
      ...extraPatch,
      stageForms: nextStageForms,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };
    return await onSaveContractManagement(project.id, nextCm);
  };

  const handleSaveMetaIfChanged = async () => {
    if (!activeForm || !canEditCurrent) return;
    const cleanTitle = draftTitle.trim() || activeForm.title;
    if (
      cleanTitle === activeForm.title &&
      draftAmount === (activeForm.amount ?? 0) &&
      draftPercent === (activeForm.percent ?? 0)
    ) {
      return;
    }
    const next = cm.stageForms.map((f) =>
      f.id === activeForm.id
        ? {
            ...f,
            title: cleanTitle,
            amount: draftAmount,
            percent: draftPercent,
            updatedAt: new Date().toISOString(),
            updatedByName: currentUser.name,
          }
        : f
    );
    await persistForms(next);
  };

  const handleAddChecklistItem = async () => {
    const trimmed = newRowTitle.trim();
    if (!trimmed) return;
    const stageKey =
      phase === 'STAGE_3'
        ? 'SETTLEMENT'
        : stageKeyFilter ??
          (excludeStageKeys?.includes(newRowStageKey) ? 'PAYMENT_2' : newRowStageKey);
    const stageObj = schedule.stages.find((s) => s.stage === stageKey);
    const pct = stageObj?.percent ?? 0;
    const isFinalSettlementDntt = stageKey === 'SETTLEMENT' && isDnttFormTitle(trimmed);
    const amt = isFinalSettlementDntt
      ? settlementDnttBreakdown.netFinalPayable
      : stageObj?.expectedAmount ?? 0;
    const stageLabel =
      stageKey === 'ADVANCE_1'
        ? `Đợt 1 — Tạm ứng (${pct}%)`
        : stageKey === 'PAYMENT_2'
        ? `Đợt 2 — Thanh toán tiến độ (${pct}%)`
        : `Đợt 3 — Quyết toán (${pct}%)`;

    const newForm: ProjectPaymentStageForm = {
      id: `form-${phase.toLowerCase()}-${Date.now()}`,
      phase,
      stageKey,
      stageLabel,
      title: trimmed,
      content: '',
      amount: amt,
      percent: pct,
      checked: false,
      expectedDate: stageObj?.expectedDate,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };

    let nextAllForms = [...cm.stageForms, newForm];
    let autoAppliedMsg = '';
    if (isDnttFormTitle(trimmed)) {
      const existingDnttSource = findProjectDnttTemplateSource(cm.stageForms);
      if (existingDnttSource) {
        const propagated = propagateProjectDnttTemplate({
          stageForms: nextAllForms,
          sourceForm: existingDnttSource,
          project,
          actorName: currentUser.name,
        });
        nextAllForms = propagated.updatedForms;
        if (propagated.reusedFormIds.includes(newForm.id)) {
          autoAppliedMsg = ' · ⚡ Đã tự động áp dụng mẫu ĐNTT của dự án.';
        }
      }
    }

    const res = await persistForms(nextAllForms);
    if (res.ok) {
      setSelectedFormId(newForm.id);
      setNewRowTitle('');
      setShowAddRowForm(false);
      setFeedback({
        type: 'ok',
        text: `Đã thêm "${trimmed}" vào Checklist${autoAppliedMsg}`,
      });
    }
  };

  const handleDeleteChecklistItem = async (form: ProjectPaymentStageForm) => {
    const next = cm.stageForms.filter((f) => f.id !== form.id);
    const res = await persistForms(next);
    if (res.ok && selectedFormId === form.id) {
      setSelectedFormId(null);
    }
  };

  const handleToggleFormChecked = async (form: ProjectPaymentStageForm) => {
    const next = cm.stageForms.map((f) =>
      f.id === form.id ? { ...f, checked: !f.checked, updatedAt: new Date().toISOString() } : f
    );
    await persistForms(next);
  };

  /** Lựa chọn 1: Dùng mẫu đã lưu ngầm của Chủ đầu tư -> Giữ 100% nguyên văn gốc, AI tự động rà soát & highlight */
  const handleApplySilentClientTemplate = async (
    tpl: ProjectDocumentTemplate,
    targetFormOverride?: ProjectPaymentStageForm
  ) => {
    const targetForm = targetFormOverride ?? activeForm;
    if (!targetForm) return;
    if (targetFormOverride) {
      setSelectedFormId(targetForm.id);
      setDraftTitle(targetForm.title);
      setDraftAmount(targetForm.amount ?? 0);
      setDraftPercent(targetForm.percent ?? 0);
      setSelectedTemplateId(tpl.id);
    }
    const effectiveTitle = targetFormOverride
      ? targetForm.title
      : draftTitle.trim() || targetForm.title;
    const effectiveAmount = targetFormOverride ? targetForm.amount ?? 0 : draftAmount;
    const effectivePercent = targetFormOverride ? targetForm.percent ?? 0 : draftPercent;

    setBusyAi(true);
    setFeedback(null);
    try {
      const aiRes = await autoFillAndCheckClientFormWithAi(project, {
        templateText: tpl.content,
        title: effectiveTitle,
        stageLabel: targetForm.stageLabel,
        amount: effectiveAmount,
        percent: effectivePercent,
        allProjects,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa thể rà soát mẫu đã lưu của Chủ đầu tư.',
        });
        return;
      }

      const report = aiRes.data;
      const baseTemplateContent = tpl.content || report.extractedText || targetForm.content;
      const filledContent = report.filledContent || baseTemplateContent;
      const errorIssues = buildInlineHighlightIssues(
        filledContent,
        report.spellingErrors,
        report.formatErrors,
        report.mismatchErrors
      );
      const nextIssues: StageFormCheckIssue[] = [
        ...errorIssues,
        ...(report.autoFilledIssues ?? []),
      ];
      const nextPending = countPendingInlineIssues(nextIssues);
      const nowIso = new Date().toISOString();
      const tplFormat =
        tpl.originalFileFormat || detectOfficeFormat(tpl.fileName, tpl.originalFileMimeType) || undefined;

      const updatedTargetForm: ProjectPaymentStageForm = {
        ...targetForm,
        title: effectiveTitle,
        templateId: tpl.id,
        sourceFileName: tpl.fileName || tpl.title,
        sourceFileUrl: tpl.fileUrl || targetForm.sourceFileUrl,
        originalFileBase64: tpl.originalFileBase64 ?? targetForm.originalFileBase64,
        originalFileMimeType: tpl.originalFileMimeType ?? targetForm.originalFileMimeType,
        originalFileFormat: tplFormat ?? targetForm.originalFileFormat,
        fromAiTraining: tpl.fromAiTraining ?? targetForm.fromAiTraining,
        aiTrainingProfileId: tpl.aiTrainingProfileId ?? targetForm.aiTrainingProfileId,
        aiTrainingProfileName: tpl.aiTrainingProfileName ?? targetForm.aiTrainingProfileName,
        aiTrainingDocId: tpl.aiTrainingDocId ?? targetForm.aiTrainingDocId,
        autoReusedProjectDnttTemplate: false,
        autoReusedFromStageLabel: undefined,
        textReplacements: report.replacements ?? [],
        content: filledContent,
        baselineContent: baseTemplateContent,
        trackChangesHistory: [],
        amount: effectiveAmount,
        percent: effectivePercent,
        lastAuditAt: nowIso,
        auditPassed: nextPending === 0,
        auditErrorCount: nextPending,
        spellingErrors: report.spellingErrors,
        formatErrors: report.formatErrors,
        mismatchErrors: report.mismatchErrors,
        inlineIssues: nextIssues,
        auditSummary: report.summary,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };

      const baseForms = cm.stageForms.map((f) =>
        f.id === targetForm.id ? updatedTargetForm : f
      );
      const propagated = isDnttFormTitle(effectiveTitle)
        ? propagateProjectDnttTemplate({
            stageForms: baseForms,
            sourceForm: updatedTargetForm,
            project,
            actorName: currentUser.name,
          })
        : { updatedForms: baseForms, reusedFormIds: [] as string[] };

      await persistForms(propagated.updatedForms);
      setEditingIssueId(null);
      setFullTextDraft(filledContent);
      // Luôn mở Popup rà soát & sửa trực tiếp tại chỗ sau khi tự điền để Kế toán kiểm tra mọi vùng màu xanh lam & chỉnh sửa tự do 100%
      setSettlementReviewData(null);
      setReviewModalOpen(true);
      const reuseSuffix =
        propagated.reusedFormIds.length > 0
          ? ` · ⚡ Đã tự động dùng mẫu ĐNTT này cho ${propagated.reusedFormIds.length} đợt thanh toán khác.`
          : '';
      const filledNote =
        (report.replacements?.length ?? 0) > 0
          ? ` (đã tự điền ${report.replacements.length} vị trí)`
          : '';
      setFeedback({
        type: 'ok',
        text:
          nextPending === 0
            ? `Đã nạp mẫu (${tpl.fileName || tpl.title})${filledNote} & đạt chuẩn 100% (0 lỗi)${reuseSuffix}`
            : `AI đã nạp mẫu${filledNote} & phát hiện ${nextPending} vị trí cần kiểm tra${reuseSuffix}`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  /** Lựa chọn 2: Tải Form Mẫu CĐT mới từ máy -> Lưu tệp nhị phân gốc (.docx/.xlsx) + Lưu ngầm theo Tên CĐT + Giữ 100% nguyên văn & AI tự quét */
  const handleUploadClientFormTemplate = async (
    file?: File | null,
    targetFormOverride?: ProjectPaymentStageForm
  ) => {
    const targetForm = targetFormOverride ?? activeForm;
    if (!file || !targetForm) return;
    if (targetFormOverride) {
      setSelectedFormId(targetForm.id);
      setDraftTitle(targetForm.title);
      setDraftAmount(targetForm.amount ?? 0);
      setDraftPercent(targetForm.percent ?? 0);
    }
    const effectiveTitle = targetFormOverride
      ? targetForm.title
      : draftTitle.trim() || targetForm.title;
    const effectiveAmount = targetFormOverride ? targetForm.amount ?? 0 : draftAmount;
    const effectivePercent = targetFormOverride ? targetForm.percent ?? 0 : draftPercent;

    setBusyAi(true);
    setAiProgressText('');
    setFeedback(null);
    try {
      const officeFormat = detectOfficeFormat(file.name, file.type);
      const rawBuffer = officeFormat ? await file.arrayBuffer() : null;
      const originalFileBase64 =
        rawBuffer && rawBuffer.byteLength <= MAX_INLINE_BASE64_BYTES
          ? arrayBufferToBase64(rawBuffer)
          : undefined;

      const uploadRes = await uploadFileToNikkohStorage(file, 'contract-templates', project.id);
      const rawTemplateText = await extractTemplateTextFromFile(file);

      const newTplId = `tpl-client-${Date.now()}`;
      if (rawBuffer) {
        cacheOriginalFileBuffer(targetForm.id, rawBuffer);
        cacheOriginalFileBuffer(newTplId, rawBuffer);
      }

      const silentTpl: ProjectDocumentTemplate = {
        id: newTplId,
        owner: 'CLIENT',
        clientName: project.client,
        phase,
        title: effectiveTitle || file.name.replace(/\.[^.]+$/, ''),
        fileName: uploadRes.ok ? uploadRes.fileName || file.name : file.name,
        fileUrl: uploadRes.ok ? uploadRes.publicUrl : undefined,
        originalFileBase64,
        originalFileMimeType: file.type || undefined,
        originalFileFormat: officeFormat ?? undefined,
        content: rawTemplateText,
        placeholders: extractTemplatePlaceholders(rawTemplateText),
        uploadedByName: currentUser.name,
        uploadedAt: new Date().toISOString(),
      };
      saveSilentClientTemplate(project.client, silentTpl);

      const aiRes = await autoFillAndCheckClientFormWithAi(project, {
        file,
        title: effectiveTitle,
        stageLabel: targetForm.stageLabel,
        amount: effectiveAmount,
        percent: effectivePercent,
        allProjects,
        onProgress: (p) => setAiProgressText(p.message),
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa thể rà soát và đối chiếu Form mẫu của CĐT.',
        });
        return;
      }

      const report = aiRes.data;
      const baseOriginalContent =
        rawTemplateText && !rawTemplateText.startsWith('[Vui lòng')
          ? rawTemplateText
          : report.extractedText || rawTemplateText || targetForm.content;
      const filledContent = report.filledContent || baseOriginalContent;
      const errorIssues = buildInlineHighlightIssues(
        filledContent,
        report.spellingErrors,
        report.formatErrors,
        report.mismatchErrors
      );
      const nextIssues: StageFormCheckIssue[] = [
        ...errorIssues,
        ...(report.autoFilledIssues ?? []),
      ];
      const nextPending = countPendingInlineIssues(nextIssues);
      const nowIso = new Date().toISOString();

      // Tự động liên thông chiều ngược: lưu ngay biểu mẫu vừa tải vào kho AI Training của đúng Chủ đầu tư
      const trainingSlot =
        targetForm.stageKey === 'ADVANCE_1'
          ? 'STAGE_1_ADVANCE'
          : phase === 'STAGE_3' || targetForm.stageKey === 'SETTLEMENT'
          ? 'STAGE_3_SETTLEMENT'
          : 'STAGE_2_INTERIM';
      void syncUploadedDocumentToAiTraining({
        clientName: project.client,
        packageType:
          project.packageType ||
          cm.winningQuotation?.scopeOfWork?.slice(0, 60) ||
          'Fit-out',
        slot: trainingSlot,
        fileName: file.name,
        mimeType: file.type || undefined,
        fileUrl: uploadRes.ok ? uploadRes.publicUrl : undefined,
        originalFileBase64,
        extractedText: baseOriginalContent,
        actorName: currentUser.name,
      });

      const nextTemplates = [
        silentTpl,
        ...cm.templates.filter(
          (t) =>
            !(
              t.owner === 'CLIENT' &&
              t.phase === phase &&
              t.title.trim().toLowerCase() === silentTpl.title.trim().toLowerCase()
            )
        ),
      ];

      const updatedTargetForm: ProjectPaymentStageForm = {
        ...targetForm,
        title: effectiveTitle,
        templateId: silentTpl.id,
        sourceFileName: uploadRes.ok ? uploadRes.fileName || file.name : file.name,
        sourceFileUrl: uploadRes.ok ? uploadRes.publicUrl : targetForm.sourceFileUrl,
        originalFileBase64,
        originalFileMimeType: file.type || undefined,
        originalFileFormat: officeFormat ?? undefined,
        autoReusedProjectDnttTemplate: false,
        autoReusedFromStageLabel: undefined,
        textReplacements: report.replacements ?? [],
        content: filledContent,
        baselineContent: baseOriginalContent,
        trackChangesHistory: [],
        amount: effectiveAmount,
        percent: effectivePercent,
        lastAuditAt: nowIso,
        auditPassed: nextPending === 0,
        auditErrorCount: nextPending,
        spellingErrors: report.spellingErrors,
        formatErrors: report.formatErrors,
        mismatchErrors: report.mismatchErrors,
        inlineIssues: nextIssues,
        auditSummary: report.summary,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };

      const baseForms = cm.stageForms.map((f) =>
        f.id === targetForm.id ? updatedTargetForm : f
      );

      const propagated = isDnttFormTitle(effectiveTitle)
        ? propagateProjectDnttTemplate({
            stageForms: baseForms,
            sourceForm: updatedTargetForm,
            project,
            actorName: currentUser.name,
          })
        : { updatedForms: baseForms, reusedFormIds: [] as string[] };

      if (rawBuffer && propagated.reusedFormIds.length > 0) {
        propagated.reusedFormIds.forEach((reusedId) => {
          cacheOriginalFileBuffer(reusedId, rawBuffer);
        });
      }

      await persistForms(propagated.updatedForms, { templates: nextTemplates });
      setEditingIssueId(null);
      setFullTextDraft(filledContent);
      // Luôn mở Popup Rà soát & Sửa trực tiếp tại chỗ sau khi tự điền
      setSettlementReviewData(null);
      setReviewModalOpen(true);
      const reuseSuffix =
        propagated.reusedFormIds.length > 0
          ? ` · ⚡ Tự động tái sử dụng mẫu ĐNTT cho ${propagated.reusedFormIds.length} đợt thanh toán khác.`
          : '';
      const filledNote =
        (report.replacements?.length ?? 0) > 0
          ? ` · Đã tự điền ${report.replacements.length} vị trí`
          : '';
      setFeedback({
        type: 'ok',
        text:
          nextPending === 0
            ? `Đã kiểm tra sai sót chuyên sâu "${file.name}"${filledNote} — đạt chuẩn 0 lỗi${
                officeFormat ? ` (.${officeFormat})` : ''
              }${reuseSuffix}`
            : `Đã kiểm tra sai sót chuyên sâu "${file.name}"${filledNote} · ${nextPending} vị trí cần rà soát & sửa${reuseSuffix}`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  /** Mở ô sửa inline ngay tại vị trí highlight */
  const handleStartInlineEdit = (issue: StageFormCheckIssue) => {
    if (!canEditCurrent || !issue.id) return;
    const quickSuggestion = extractQuickSuggestionValue(issue.suggestion);
    const initial =
      issue.status === 'fixed' && issue.fixedValue
        ? issue.fixedValue
        : quickSuggestion ?? issue.excerpt ?? '';
    setEditingIssueId(issue.id);
    setEditingIssueValue(initial);
  };

  /** Lưu sửa trực tiếp 1 highlight -> cập nhật thẳng vào nội dung + ghi nhận cặp ngữ cảnh (oldText -> newText) để sửa file gốc an toàn */
  const handleCommitInlineFix = async (issueId: string, overrideValue?: string) => {
    if (!activeForm || !canEditCurrent) return;
    const val = (overrideValue ?? editingIssueValue).trim();
    if (!val) return;

    const targetIssue = activeInlineIssues.find((it) => it.id === issueId);
    const oldTextBeforeEdit = targetIssue
      ? (targetIssue.status === 'fixed' && targetIssue.fixedValue
          ? targetIssue.fixedValue
          : targetIssue.excerpt
        ).trim()
      : '';

    const contextualPair = buildContextualReplacementPair(
      activeForm.content || '',
      oldTextBeforeEdit,
      val
    );

    const applied = applyInlineIssueFix({
      content: activeForm.content || '',
      issues: activeInlineIssues,
      issueId,
      newValue: val,
      actorName: currentUser.name,
    });

    const nextReplacements: DocumentTextReplacement[] = normalizeReplacementList([
      ...(activeForm.textReplacements ?? []).filter((r) => r.source !== 'ai'),
      ...(contextualPair
        ? [{ oldText: contextualPair.oldText, newText: contextualPair.newText, source: 'user' as const }]
        : []),
    ]);

    const nowIso = new Date().toISOString();
    const nextForms = cm.stageForms.map((f) =>
      f.id === activeForm.id
        ? {
            ...f,
            title: draftTitle.trim() || f.title,
            amount: draftAmount,
            percent: draftPercent,
            content: applied.content,
            inlineIssues: applied.issues,
            textReplacements: nextReplacements,
            auditPassed: applied.allResolved,
            auditErrorCount: applied.remainingCount,
            ...(f.assignedToUserId === currentUser.id ? { resubmittedAt: nowIso } : {}),
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          }
        : f
    );

    const res = await persistForms(nextForms);
    if (res.ok) {
      setEditingIssueId(null);
      setEditingIssueValue('');
      if (applied.allResolved) {
        setFeedback({
          type: 'ok',
          text: 'Tất cả vị trí đã được xử lý (0 lỗi · Đủ thông tin). Đã mở khóa tải File chuẩn giữ nguyên Format gốc & Xuất PDF!',
        });
      }
    }
  };

  /** Bấm "✓ Giữ nguyên (Hợp lệ)" -> tắt highlight, gắn nhãn "✓ Đã xác nhận hợp lệ", giảm bộ đếm đi 1 */
  const handleConfirmIssueValid = async (issueId: string) => {
    if (!activeForm || !canEditCurrent) return;
    const confirmed = confirmInlineIssueValid({
      issues: activeInlineIssues,
      issueId,
      actorName: currentUser.name,
    });

    const nowIso = new Date().toISOString();
    const nextForms = cm.stageForms.map((f) =>
      f.id === activeForm.id
        ? {
            ...f,
            title: draftTitle.trim() || f.title,
            amount: draftAmount,
            percent: draftPercent,
            inlineIssues: confirmed.issues,
            auditPassed: confirmed.allResolved,
            auditErrorCount: confirmed.remainingCount,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          }
        : f
    );

    const res = await persistForms(nextForms);
    if (res.ok) {
      if (editingIssueId === issueId) {
        setEditingIssueId(null);
        setEditingIssueValue('');
      }
      if (confirmed.allResolved) {
        setFeedback({
          type: 'ok',
          text: 'Đã xác nhận đủ 100% vị trí hợp lệ (0 lỗi). Nút Lưu bản chuẩn & Xuất PDF đã được mở khóa!',
        });
      }
    }
  };

  const handleSaveStandardOnly = async () => {
    if (!activeForm || !isPrintUnlocked) return;
    const nowIso = new Date().toISOString();
    const next = cm.stageForms.map((f) =>
      f.id === activeForm.id
        ? {
            ...f,
            title: draftTitle.trim() || f.title,
            amount: draftAmount,
            percent: draftPercent,
            checked: true,
            auditPassed: true,
            auditErrorCount: 0,
            savedStandardAt: nowIso,
            savedStandardByName: currentUser.name,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          }
        : f
    );
    const res = await persistForms(next);
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: `Đã lưu Bản Chuẩn (0 lỗi) cho "${draftTitle.trim() || activeForm.title}" & tự động tick hoàn thành Checklist.`,
      });
    }
  };

  const handleExportPdfStandard = () => {
    if (!activeForm || !isPrintUnlocked) return;
    const printableText =
      activeForm.content.trim() ||
      `${activeForm.title}\nĐợt: ${activeForm.stageLabel}\nGiá trị: ${formatVND(draftAmount)}`;
    exportStandardDocumentToPdfPrint({
      title: draftTitle.trim() || activeForm.title,
      subtitle: activeForm.stageLabel,
      content: printableText,
      project,
      verifiedAt: activeForm.savedStandardAt || activeForm.lastAuditAt || new Date().toISOString(),
    });
  };

  /** Xuất trực tiếp file Word (.docx) hoặc Excel (.xlsx) đã ghi đè in-place — giữ nguyên 100% định dạng gốc */
  const handleDownloadPreservedOfficeFile = async () => {
    if (!activeForm || !isPrintUnlocked || !activeOfficeFormat) return;
    setBusyExportOffice(true);
    setFeedback(null);
    try {
      const res = await exportFormatPreservingOfficeFile({
        form: activeForm,
        template: linkedTemplateForActiveForm,
        projectCode: project.code,
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể xuất file giữ nguyên định dạng gốc.',
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã xuất "${res.fileName}" — ghi đè trực tiếp vào file gốc, giữ nguyên 100% logo, bảng biểu, font chữ và căn lề!`,
      });
    } finally {
      setBusyExportOffice(false);
    }
  };

  const handleDownloadFormErrorReport = () => {
    if (!activeForm) return;
    const pendingMissing = activeInlineIssues.filter(
      (i) => (i.status ?? 'pending') === 'pending' && i.kind === 'missing'
    );
    const pendingMismatch = activeInlineIssues.filter(
      (i) => (i.status ?? 'pending') === 'pending' && i.kind !== 'missing'
    );
    downloadQaErrorReportFile({
      title: activeForm.title,
      fileName: activeForm.sourceFileName || `${activeForm.title}.docx`,
      projectCode: project.code,
      projectName: project.name,
      clientName: project.client,
      scannedAt: activeForm.lastAuditAt || new Date().toISOString(),
      summary: activeForm.auditSummary || `Còn ${pendingCount} vị trí chờ xử lý trên biểu mẫu.`,
      groups: [
        {
          label: '1. Vị trí thiếu thông tin / ô trống cần điền',
          items: pendingMissing,
        },
        {
          label: '2. Vị trí sai / lệch so với Hợp đồng gốc hoặc Bảng Quyết toán',
          items: pendingMismatch,
        },
      ],
    });
  };

  const syncStage3DnttAfterSettlementUpdate = async (
    nextTerms: ClientPaymentTerms,
    computedFinal: number,
    cmExtra?: Partial<ProjectContractManagement>
  ): Promise<number> => {
    if (onUpdateClientPaymentTerms) {
      await onUpdateClientPaymentTerms(project.id, { terms: nextTerms });
    }

    const updatedProjectSnapshot: Project = {
      ...project,
      clientPaymentTerms: nextTerms,
    };
    const finalBreakdown = computeFinalSettlementDnttBreakdown(
      updatedProjectSnapshot,
      computedFinal
    );
    const payableForSettlement = finalBreakdown.netFinalPayable;

    const updatedForms = cm.stageForms.map((f) => {
      if (f.phase !== 'STAGE_3') return f;
      const shouldRewriteDntt =
        isDnttFormTitle(f.title) && Boolean(f.content && f.content.trim().length > 0);
      if (shouldRewriteDntt) {
        const rewritten = buildDnttReuseReplacementsAndContent({
          sourceContent: f.content,
          sourceStageKey: f.stageKey,
          sourceAmount: f.amount ?? 0,
          sourcePercent: f.percent,
          targetStageKey: f.stageKey,
          targetStageLabel: f.stageLabel,
          targetAmount: payableForSettlement,
          targetPercent: f.percent,
          existingReplacements: f.textReplacements,
        });
        return {
          ...f,
          amount: payableForSettlement,
          content: rewritten.content,
          baselineContent: rewritten.content,
          textReplacements: rewritten.textReplacements,
          updatedAt: new Date().toISOString(),
          updatedByName: currentUser.name,
        };
      }
      return {
        ...f,
        amount: payableForSettlement,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
    });

    await persistForms(updatedForms, cmExtra);

    if (activeForm && activeForm.phase === 'STAGE_3') {
      setDraftAmount(payableForSettlement);
    }

    return payableForSettlement;
  };

  const openManualSettlementEditor = () => {
    const baseVal = schedule.actualOriginalContractValue;
    const discVal = schedule.discountAmount;
    const addendaCopy = schedule.settlementAddenda.map((a) => ({ ...a }));
    setManualBaseSettled(baseVal);
    setManualDiscount(discVal);
    setManualAddendaRows(addendaCopy);
    setManualGrandTotal(schedule.effectiveContractValue);
    setManualUseGrandTotalOverride(Boolean(schedule.manualSettlementOverride));
    setShowManualSettlementEditor(true);
  };

  const handleSaveManualSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUploadSettlement || savingManualSettlement) return;
    setSavingManualSettlement(true);
    setFeedback(null);
    try {
      const baseTerms = normalizeClientPaymentTerms(project);
      const cleanBase = Math.max(0, Math.round(manualBaseSettled || 0));
      const cleanDiscount = Math.max(0, Math.round(manualDiscount || 0));
      const cleanedAddenda: ClientSettlementAddendum[] = manualAddendaRows
        .filter((row) => Math.round(row.amount || 0) !== 0 || (row.description || row.addendumNumber).trim())
        .map((row, idx): ClientSettlementAddendum => {
          const isDec = row.adjustmentType === 'DECREASE' || row.amount < 0;
          const absVal = Math.abs(Math.round(row.amount || 0));
          return {
            ...row,
            addendumNumber: row.addendumNumber?.trim() || `PS-${String(idx + 1).padStart(2, '0')}`,
            description: row.description?.trim() || undefined,
            adjustmentType: isDec ? 'DECREASE' : 'INCREASE',
            amount: isDec ? -absVal : absVal,
            date: row.date || todayStr,
          };
        })
        .filter((row) => row.amount !== 0);

      const totalVar = cleanedAddenda.reduce((s, a) => s + a.amount, 0);
      const formulaFinal = Math.max(0, cleanBase + totalVar - cleanDiscount);
      const finalVal = manualUseGrandTotalOverride
        ? Math.max(0, Math.round(manualGrandTotal || 0))
        : formulaFinal;

      const nextTerms: ClientPaymentTerms = {
        ...baseTerms,
        actualOriginalContractValue: cleanBase,
        settlementAddenda: cleanedAddenda,
        settlementDiscountAmount: cleanDiscount > 0 ? cleanDiscount : undefined,
        actualSettlementValue: finalVal,
        manualSettlementOverride: manualUseGrandTotalOverride || undefined,
      };

      const payable = await syncStage3DnttAfterSettlementUpdate(nextTerms, finalVal);
      setShowManualSettlementEditor(false);
      setFeedback({
        type: 'ok',
        text: `Đã lưu số liệu Quyết toán (${formatVND(finalVal)}) và đồng bộ Đợt Quyết toán (${formatVND(payable)}).`,
      });
    } finally {
      setSavingManualSettlement(false);
    }
  };

  const handleUploadSettlementSheet = async (file?: File | null) => {
    if (!file || !canUploadSettlement) return;
    setBusySettlementUpload(true);
    setAiProgressText('');
    setFeedback(null);
    try {
      const uploadRes = await uploadFileToNikkohStorage(file, 'settlement-sheets', project.id);
      if (!uploadRes.ok || !uploadRes.publicUrl) {
        setFeedback({
          type: 'err',
          text: uploadRes.error || 'Không thể tải Bảng giá trị quyết toán.',
        });
        return;
      }

      const aiRes = await parseSettlementReport(file, project, (p) =>
        setAiProgressText(p.message)
      );
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text:
            aiRes.error ||
            'AI không thể đọc Bảng giá trị quyết toán. Bạn có thể bấm "Nhập tay" để điền trực tiếp.',
        });
        return;
      }

      const extracted = aiRes.data;
      setLastParsedSettlementMeta(extracted);
      const baseTerms = normalizeClientPaymentTerms(project);
      const nextAddenda: ClientSettlementAddendum[] = extracted.variations.map((v, idx) => ({
        id: `pl-ai-${Date.now()}-${idx}`,
        addendumNumber: v.code || `PS-${String(idx + 1).padStart(2, '0')}`,
        description: v.description,
        adjustmentType: v.adjustmentType,
        amount: v.adjustmentType === 'DECREASE' ? -Math.abs(v.amount) : Math.abs(v.amount),
        date: todayStr,
      }));

      const contractBaseSettled =
        extracted.contractBaseSettled > 0
          ? extracted.contractBaseSettled
          : baseTerms.actualOriginalContractValue ?? project.contractValue;
      const discountAmount = Math.max(0, Math.round(extracted.discountAmount || 0));
      const variationsNet = nextAddenda.reduce((s, a) => s + a.amount, 0);
      const formulaTotal = Math.max(0, contractBaseSettled + variationsNet - discountAmount);
      const computedFinal =
        extracted.grandTotalSettlement > 0 ? extracted.grandTotalSettlement : formulaTotal;
      const needsManualOverride = Math.abs(computedFinal - formulaTotal) > 1;

      const nextTerms: ClientPaymentTerms = {
        ...baseTerms,
        actualOriginalContractValue: contractBaseSettled,
        settlementAddenda: nextAddenda,
        settlementDiscountAmount: discountAmount > 0 ? discountAmount : undefined,
        actualSettlementValue: computedFinal,
        manualSettlementOverride: needsManualOverride || undefined,
      };

      const payableForSettlement = await syncStage3DnttAfterSettlementUpdate(
        nextTerms,
        computedFinal,
        {
          settlementSheetUrl: uploadRes.publicUrl,
          settlementSheetName: uploadRes.fileName || file.name,
          settlementSheetExtractedAt: new Date().toISOString(),
          settlementSheetSummary: extracted.summary,
        }
      );

      const templateTag =
        extracted.detectedTemplate && extracted.detectedTemplate !== 'GENERIC' && extracted.detectedTemplateLabel
          ? `[${extracted.detectedTemplateLabel}] `
          : '';
      const settlementIssues = extracted.discrepancies ?? [];
      if (settlementIssues.length > 0) {
        const textDoc =
          extracted.extractedText ||
          [
            `BẢNG GIÁ TRỊ QUYẾT TOÁN — ${project.name}`,
            `File nguồn: ${uploadRes.fileName || file.name}`,
            extracted.detectedTemplateLabel ? `Mẫu nhận diện: ${extracted.detectedTemplateLabel}` : null,
            extracted.originalContractValue
              ? `(1) Giá trị HĐ gốc đã ký: ${formatVND(extracted.originalContractValue)}`
              : null,
            `(2) Giá trị nghiệm thu HĐ gốc: ${formatVND(contractBaseSettled)}`,
            ...nextAddenda.map(
              (ad) =>
                `${ad.addendumNumber} (${ad.description || 'Phát sinh'}): ${
                  ad.amount < 0 ? '-' : '+'
                }${formatVND(Math.abs(ad.amount))}`
            ),
            discountAmount > 0 ? `Giảm giá / Chiết khấu QT: -${formatVND(discountAmount)}` : null,
            `(4) Tổng Giá trị Quyết toán chốt: ${formatVND(computedFinal)}`,
            extracted.alreadyPaidByClient > 0
              ? `Đã tạm ứng / thanh toán các đợt trước: ${formatVND(extracted.alreadyPaidByClient)}`
              : null,
            extracted.retainedWarrantyAmount > 0
              ? `Giữ lại bảo hành công trình: ${formatVND(extracted.retainedWarrantyAmount)}`
              : null,
            (extracted.penaltyDeductionAmount || extracted.liquidationDeductionAmount)
              ? `Khấu trừ phạt / thanh lý: ${formatVND(
                  Math.max(
                    extracted.penaltyDeductionAmount || 0,
                    extracted.liquidationDeductionAmount || 0
                  )
                )}`
              : null,
            `Còn lại phải thanh toán: ${formatVND(
              extracted.remainingPayable > 0 ? extracted.remainingPayable : payableForSettlement
            )}`,
            '',
            extracted.summary,
          ]
            .filter((line): line is string => line !== null)
            .join('\n');

        setSettlementReviewData({
          fileName: uploadRes.fileName || file.name,
          fileUrl: uploadRes.publicUrl,
          content: textDoc,
          baselineContent: textDoc,
          issues: settlementIssues,
          summary: extracted.summary,
        });
        setReviewModalOpen(true);
      }

      setFeedback({
        type: 'ok',
        text:
          settlementIssues.length > 0
            ? `${templateTag}Đã đọc Bảng Quyết toán (${formatVND(
                computedFinal
              )}) & phát hiện ${settlementIssues.length} điểm lệch cần đối chiếu — đã mở Popup rà soát.`
            : `${templateTag}Đã đọc chính xác 100% Bảng Quyết toán (${formatVND(
                computedFinal
              )}) và đồng bộ sang HĐ & Thu CĐT · Đợt Quyết toán.`,
      });
    } finally {
      setBusySettlementUpload(false);
    }
  };

  const handleConfirmAssignTask = async () => {
    if (!assignModalFormId || !assignUserId) return;
    const assignee = users.find((u) => u.id === assignUserId);
    if (!assignee) return;
    const targetForm = cm.stageForms.find((f) => f.id === assignModalFormId);
    if (!targetForm) return;

    const nowIso = new Date().toISOString();
    const updatedForm: ProjectPaymentStageForm = {
      ...targetForm,
      assignedToUserId: assignee.id,
      assignedToUserName: assignee.name,
      assignedById: currentUser.id,
      assignedByName: currentUser.name,
      assignedAt: nowIso,
      assignmentNote: assignNote.trim() || 'Vui lòng kiểm tra và hoàn thiện biểu mẫu hồ sơ.',
      resubmittedAt: undefined,
      updatedAt: nowIso,
    };
    const next = cm.stageForms.map((f) => (f.id === updatedForm.id ? updatedForm : f));
    const res = await persistForms(next);
    if (res.ok) {
      onNotifyFormAssigned?.(project.id, updatedForm, assignee);
      setAssignModalFormId(null);
      setAssignUserId('');
      setAssignNote('');
      setFeedback({
        type: 'ok',
        text: `Đã giao xử lý "${updatedForm.title}" cho ${assignee.name} (${getRoleShortLabel(
          assignee.role
        )}) và gửi thông báo đích danh.`,
      });
    }
  };

  const completedChecklistCount = forms.filter((f) => f.checked).length;

  return (
    <div className="space-y-4">
      {/* 1. CẢNH BÁO CHUYỂN MÀU GRADIENT (GIÁM ĐỐC, KẾ TOÁN, GĐDA, PM) */}
      {!hidePhaseBanner && canSeeGradientWarnings && phase === 'STAGE_2' && stage2Warnings.length > 0 && (
        <div className="space-y-2.5">
          {stage2Warnings.map((w) => (
            <div
              key={w.stageKey}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="text-xs font-bold text-slate-900">{w.warning.label}</span>
                  <span className="text-xs text-slate-500 font-mono-tabular">
                    {w.expectedDate ? `${formatDateVN(w.expectedDate)} · ` : ''}
                    {formatVND(w.amount)}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-slate-500">
                  Cảnh báo trước 5 ngày (Xanh → Vàng → Đỏ)
                </span>
              </div>
              <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/90">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.max(12, w.warning.percent)}%`,
                    background: w.warning.cssGradient,
                  }}
                />
              </div>
              <div className="text-[11px] text-slate-600">{w.warning.subLabel}</div>
            </div>
          ))}
        </div>
      )}

      {canSeeGradientWarnings && phase === 'STAGE_3' && stage3Warning && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="text-xs font-bold text-slate-900">{stage3Warning.label}</span>
              <span className="text-xs font-medium text-slate-600">· {stage3Warning.subLabel}</span>
            </div>
            {(currentUser.role === 'PM' ||
              currentUser.role === 'PROJECT_DIRECTOR' ||
              currentUser.role === 'SUPER_ADMIN' ||
              currentUser.role === 'ACCOUNTANT') && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <span>Ngày PM dự kiến xong QT:</span>
                <input
                  type="date"
                  value={cm.settlementTargetDate ?? ''}
                  onChange={(e) => {
                    void persistForms(cm.stageForms, {
                      settlementTargetDate: e.target.value,
                    });
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                />
              </label>
            )}
          </div>
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/90">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.max(12, stage3Warning.percent)}%`,
                background: stage3Warning.cssGradient,
              }}
            />
          </div>
        </div>
      )}

      {/* KỊCH BẢN THANH TOÁN 100% QUYẾT TOÁN Ở GĐ 2 */}
      {phase === 'STAGE_2' && isSettlement100Only && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5 flex items-center gap-2.5 text-xs font-bold text-sky-950">
          <Info className="w-4 h-4 text-sky-600 shrink-0" />
          <span>Hợp đồng thanh toán 100% Quyết toán (Hồ sơ tập trung tại Ô 03. Kết thúc)</span>
        </div>
      )}

      {/* GIAI ĐOẠN 3: BẢNG ĐỐI CHIẾU GIÁ TRỊ QUYẾT TOÁN (UPLOAD AI HOẶC NHẬP TAY — CHỈ KẾ TOÁN / GIÁM ĐỐC) */}
      {phase === 'STAGE_3' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <FileSpreadsheet className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Bảng Đối chiếu Giá trị Quyết toán &amp; Phát sinh</span>
              </div>
              {cm.settlementSheetUrl && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <a
                    href={cm.settlementSheetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {cm.settlementSheetName || 'Bảng giá trị Quyết toán đã tải'}
                  </a>
                  {cm.settlementSheetSummary && (
                    <span className="text-slate-500">· {cm.settlementSheetSummary}</span>
                  )}
                </div>
              )}
            </div>
            {canUploadSettlement ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer transition-colors">
                  {busySettlementUpload ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {aiProgressText || 'Đang đọc File Quyết toán BOQ...'}
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      📤 Upload File Quyết toán (AI tự đọc)
                    </>
                  )}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.pdf,image/*"
                    disabled={busySettlementUpload}
                    onChange={(e) => {
                      void handleUploadSettlementSheet(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    showManualSettlementEditor
                      ? setShowManualSettlementEditor(false)
                      : openManualSettlementEditor()
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-900 text-xs font-semibold cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{showManualSettlementEditor ? 'Đóng nhập tay' : 'Nhập tay'}</span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Lock className="w-3.5 h-3.5" />
                <span>Chỉ Kế toán / Giám đốc cập nhật</span>
              </span>
            )}
          </div>

          {/* Tóm tắt 4 chỉ tiêu cốt lõi Quyết toán chuẩn Nikkoh */}
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              schedule.discountAmount > 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
            } gap-2.5 pt-2.5 border-t border-slate-100 text-xs`}
          >
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                (1) Giá trị HĐ gốc
              </div>
              <div className="font-extrabold text-slate-900 font-mono-tabular mt-0.5">
                {formatVND(
                  lastParsedSettlementMeta?.originalContractValue &&
                    lastParsedSettlementMeta.originalContractValue > 0
                    ? lastParsedSettlementMeta.originalContractValue
                    : schedule.originalContractValue
                )}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                (2) Nghiệm thu HĐ gốc
              </div>
              <div className="font-extrabold text-slate-900 font-mono-tabular mt-0.5">
                {formatVND(schedule.actualOriginalContractValue)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                (3) Phát sinh / PLHĐ ({schedule.settlementAddenda.length})
              </div>
              <div
                className={`font-extrabold font-mono-tabular mt-0.5 ${
                  schedule.totalAddendaAmount >= 0 ? 'text-indigo-700' : 'text-rose-700'
                }`}
              >
                {schedule.totalAddendaAmount >= 0 ? '+' : ''}
                {formatVND(schedule.totalAddendaAmount)}
              </div>
            </div>
            {schedule.discountAmount > 0 && (
              <div className="rounded-lg bg-rose-50/70 border border-rose-200 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-rose-700">
                  Giảm giá QT (Discount)
                </div>
                <div className="font-extrabold text-rose-800 font-mono-tabular mt-0.5">
                  -{formatVND(schedule.discountAmount)}
                </div>
              </div>
            )}
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-emerald-700">
                (4) Tổng Quyết toán cuối cùng
              </div>
              <div className="font-extrabold text-emerald-900 font-mono-tabular mt-0.5">
                {formatVND(schedule.effectiveContractValue)}
              </div>
            </div>
          </div>

          {/* Thông tin đối chiếu bổ sung từ File Quyết toán vừa đọc (Mẫu chuẩn, Sheet đã lọc, VAT & Khấu trừ thanh toán) */}
          {lastParsedSettlementMeta && (
            <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 px-3 py-2 text-[11px] text-slate-700 space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {lastParsedSettlementMeta.detectedTemplateLabel && (
                  <span className="font-bold text-indigo-800">
                    {lastParsedSettlementMeta.detectedTemplateLabel}
                  </span>
                )}
                {lastParsedSettlementMeta.selectedSheetNames &&
                  lastParsedSettlementMeta.selectedSheetNames.length > 0 && (
                    <span className="text-slate-600">
                      Sheet đã đọc:{' '}
                      <strong className="text-slate-800">
                        {lastParsedSettlementMeta.selectedSheetNames.join(', ')}
                      </strong>
                    </span>
                  )}
                {lastParsedSettlementMeta.preVatSettlementValue &&
                lastParsedSettlementMeta.vatPercent ? (
                  <span className="text-slate-700 font-mono-tabular">
                    Trước VAT: {formatVND(lastParsedSettlementMeta.preVatSettlementValue)} · VAT{' '}
                    {lastParsedSettlementMeta.vatPercent}%:{' '}
                    {formatVND(lastParsedSettlementMeta.vatAmount || 0)}
                  </span>
                ) : null}
              </div>
              {(lastParsedSettlementMeta.alreadyPaidByClient > 0 ||
                lastParsedSettlementMeta.retainedWarrantyAmount > 0 ||
                (lastParsedSettlementMeta.penaltyDeductionAmount || 0) > 0 ||
                (lastParsedSettlementMeta.liquidationDeductionAmount || 0) > 0 ||
                lastParsedSettlementMeta.remainingPayable > 0) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular pt-0.5 border-t border-indigo-100/80">
                  {lastParsedSettlementMeta.alreadyPaidByClient > 0 && (
                    <span>
                      Đã tạm ứng/TT đợt trước:{' '}
                      <strong className="text-slate-900">
                        {formatVND(lastParsedSettlementMeta.alreadyPaidByClient)}
                      </strong>
                    </span>
                  )}
                  {lastParsedSettlementMeta.retainedWarrantyAmount > 0 && (
                    <span>
                      Giữ lại bảo hành:{' '}
                      <strong className="text-amber-800">
                        {formatVND(lastParsedSettlementMeta.retainedWarrantyAmount)}
                      </strong>
                    </span>
                  )}
                  {Math.max(
                    lastParsedSettlementMeta.penaltyDeductionAmount || 0,
                    lastParsedSettlementMeta.liquidationDeductionAmount || 0
                  ) > 0 && (
                    <span>
                      Khấu trừ phạt/thanh lý:{' '}
                      <strong className="text-rose-700">
                        {formatVND(
                          Math.max(
                            lastParsedSettlementMeta.penaltyDeductionAmount || 0,
                            lastParsedSettlementMeta.liquidationDeductionAmount || 0
                          )
                        )}
                      </strong>
                    </span>
                  )}
                  {lastParsedSettlementMeta.remainingPayable > 0 && (
                    <span>
                      Đề nghị thanh toán kỳ này:{' '}
                      <strong className="text-emerald-800">
                        {formatVND(lastParsedSettlementMeta.remainingPayable)}
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Form Nhập tay trực tiếp (Fallback cho Kế toán / Giám đốc) */}
          {canUploadSettlement && showManualSettlementEditor && (
            <form
              onSubmit={(e) => void handleSaveManualSettlement(e)}
              className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Nghiệm thu HĐ gốc (VNĐ)
                  </label>
                  <CurrencyInput
                    value={manualBaseSettled}
                    onChangeValue={(val) => {
                      setManualBaseSettled(val);
                      setManualUseGrandTotalOverride(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Giảm giá / Chiết khấu QT (VNĐ)
                  </label>
                  <CurrencyInput
                    value={manualDiscount}
                    onChangeValue={(val) => {
                      setManualDiscount(val);
                      setManualUseGrandTotalOverride(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-rose-700"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-indigo-900">
                      Tổng Quyết toán chốt (VNĐ)
                    </label>
                    {manualUseGrandTotalOverride && (
                      <button
                        type="button"
                        onClick={() => setManualUseGrandTotalOverride(false)}
                        className="text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        Tự tính
                      </button>
                    )}
                  </div>
                  <CurrencyInput
                    value={
                      manualUseGrandTotalOverride
                        ? manualGrandTotal
                        : Math.max(
                            0,
                            manualBaseSettled +
                              manualAddendaRows.reduce(
                                (s, r) =>
                                  s +
                                  (r.adjustmentType === 'DECREASE' || r.amount < 0
                                    ? -Math.abs(r.amount || 0)
                                    : Math.abs(r.amount || 0)),
                                0
                              ) -
                              manualDiscount
                          )
                    }
                    onChangeValue={(val) => {
                      setManualGrandTotal(val);
                      setManualUseGrandTotalOverride(true);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono-tabular font-extrabold text-indigo-950"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-800">
                    Các khoản phát sinh / Phụ lục ({manualAddendaRows.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setManualUseGrandTotalOverride(false);
                      setManualAddendaRows((prev) => [
                        ...prev,
                        {
                          id: `pl-man-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                          addendumNumber: `PS-${String(prev.length + 1).padStart(2, '0')}`,
                          description: '',
                          adjustmentType: 'INCREASE',
                          amount: 0,
                        },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-800 text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Thêm phát sinh</span>
                  </button>
                </div>

                {manualAddendaRows.map((row) => {
                  const isDec = row.adjustmentType === 'DECREASE' || row.amount < 0;
                  return (
                    <div
                      key={row.id}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2"
                    >
                      <input
                        type="text"
                        value={row.description ?? row.addendumNumber}
                        onChange={(e) =>
                          setManualAddendaRows((prev) =>
                            prev.map((item) =>
                              item.id === row.id
                                ? { ...item, description: e.target.value }
                                : item
                            )
                          )
                        }
                        placeholder="Tên hạng mục phát sinh (VD: Làm hậu tủ, Đèn bảng hiệu...)"
                        className="sm:col-span-6 px-2.5 py-1.5 rounded border border-slate-300 text-xs"
                      />
                      <select
                        value={isDec ? 'DECREASE' : 'INCREASE'}
                        onChange={(e) => {
                          const nextType = e.target.value === 'DECREASE' ? 'DECREASE' : 'INCREASE';
                          setManualUseGrandTotalOverride(false);
                          setManualAddendaRows((prev) =>
                            prev.map((item) =>
                              item.id === row.id
                                ? {
                                    ...item,
                                    adjustmentType: nextType,
                                    amount:
                                      nextType === 'DECREASE'
                                        ? -Math.abs(item.amount || 0)
                                        : Math.abs(item.amount || 0),
                                  }
                                : item
                            )
                          );
                        }}
                        className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 text-xs font-semibold"
                      >
                        <option value="INCREASE">+ Tăng</option>
                        <option value="DECREASE">- Giảm</option>
                      </select>
                      <div className="sm:col-span-3">
                        <CurrencyInput
                          value={Math.abs(row.amount || 0)}
                          onChangeValue={(val) => {
                            setManualUseGrandTotalOverride(false);
                            setManualAddendaRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? {
                                      ...item,
                                      amount: isDec ? -Math.abs(val) : Math.abs(val),
                                    }
                                  : item
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono-tabular font-bold text-xs"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setManualUseGrandTotalOverride(false);
                            setManualAddendaRows((prev) =>
                              prev.filter((item) => item.id !== row.id)
                            );
                          }}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                          title="Xóa"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-indigo-200/70">
                <button
                  type="button"
                  onClick={() => setShowManualSettlementEditor(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingManualSettlement}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingManualSettlement ? 'Đang lưu...' : 'Lưu Quyết toán & Đồng bộ'}
                </button>
              </div>
            </form>
          )}

          {schedule.settlementAddenda.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {schedule.settlementAddenda.map((ad) => {
                const isDec = ad.adjustmentType === 'DECREASE' || ad.amount < 0;
                return (
                  <span
                    key={ad.id}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                      isDec
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                    }`}
                  >
                    <span>{ad.description || ad.addendumNumber}</span>
                    {ad.description && ad.addendumNumber && (
                      <span className="font-normal opacity-75">({ad.addendumNumber})</span>
                    )}
                    <span className="font-mono-tabular">
                      ({isDec ? '-' : '+'}
                      {formatVND(Math.abs(ad.amount))})
                    </span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. BỐ CỤC 2 CỘT: CHECKLIST TRÁI + KHUNG XỬ LÝ PHẢI (CHỈ MỞ KHI CHỌN ĐẦU MỤC) */}
      {!(phase === 'STAGE_2' && isSettlement100Only && forms.length === 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* CỘT TRÁI: DANH SÁCH ĐẦU MỤC HỒ SƠ */}
          <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900">
                  {phase === 'STAGE_2'
                    ? 'Hồ sơ Thanh toán (GĐ 2)'
                    : 'Hồ sơ Quyết toán (GĐ 3)'}
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {completedChecklistCount}/{forms.length} hoàn thành · Bấm chọn từng giấy tờ
                </p>
              </div>
              {canEditStageForm(currentUser, null) && (
                <button
                  type="button"
                  onClick={() => setShowAddRowForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Thêm
                </button>
              )}
            </div>

            {showAddRowForm && (
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tên giấy tờ theo yêu cầu CĐT
                  </label>
                  <input
                    type="text"
                    value={newRowTitle}
                    onChange={(e) => setNewRowTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newRowTitle.trim()) {
                        void handleAddChecklistItem();
                      }
                    }}
                    placeholder={
                      phase === 'STAGE_3'
                        ? 'VD: Biên bản nghiệm thu bàn giao...'
                        : 'VD: Đề nghị thanh toán Đợt 1...'
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>
                {phase === 'STAGE_2' &&
                  !stageKeyFilter &&
                  !excludeStageKeys?.includes('ADVANCE_1') && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Thuộc đợt thanh toán
                      </label>
                      <select
                        value={newRowStageKey}
                        onChange={(e) =>
                          setNewRowStageKey(e.target.value as 'ADVANCE_1' | 'PAYMENT_2')
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="ADVANCE_1">Đợt 1 — Tạm ứng</option>
                        <option value="PAYMENT_2">Đợt 2 — Thanh toán tiến độ</option>
                      </select>
                    </div>
                  )}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddRowForm(false);
                      setNewRowTitle('');
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!newRowTitle.trim()}
                    onClick={() => void handleAddChecklistItem()}
                    className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                  >
                    Lưu đầu mục
                  </button>
                </div>
              </div>
            )}

            {forms.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">
                  Chưa có đầu mục giấy tờ ở giai đoạn này
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {cm.status === 'SIGNED'
                    ? 'Bấm "+ Thêm" để tạo từng đầu mục giấy tờ theo yêu cầu Chủ đầu tư.'
                    : 'Tải Hợp đồng đã ký tại GĐ 01 hoặc bấm "+ Thêm" để lập danh mục hồ sơ.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {forms.map((form) => {
                  const isSelected = activeForm?.id === form.id;
                  const isAssignedToMe = form.assignedToUserId === currentUser.id;
                  const formIssues = resolveFormInlineIssues(form);
                  const formPending = countPendingInlineIssues(formIssues);
                  const formHasContent = Boolean(form.content && form.content.trim().length > 0);
                  const formReady = formHasContent && formPending === 0;
                  const canEditRow = canEditStageForm(currentUser, form);
                  const matchedWarehouseTpl = form.templateId
                    ? silentClientTemplates.find((t) => t.id === form.templateId) ??
                      cm.templates.find((t) => t.id === form.templateId) ??
                      null
                    : findStrictMatchingClientTemplate(form.title, silentClientTemplates, phase);

                  return (
                    <div
                      key={form.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedFormId(form.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedFormId(form.id);
                        }
                      }}
                      className={`px-3.5 py-3 cursor-pointer transition-colors space-y-1.5 ${
                        isSelected
                          ? 'bg-indigo-50/70'
                          : isAssignedToMe
                          ? 'bg-rose-50/40 hover:bg-rose-50/70'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleFormChecked(form);
                          }}
                          className="mt-0.5 text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
                          title="Tick hoàn thành"
                        >
                          {form.checked ? (
                            <CheckSquare className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`text-xs font-semibold leading-snug ${
                                isSelected
                                  ? 'text-indigo-950'
                                  : form.checked
                                  ? 'text-emerald-900'
                                  : 'text-slate-900'
                              }`}
                            >
                              {form.title}
                            </span>
                            {formReady ? (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 shrink-0">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                0 lỗi
                              </span>
                            ) : formPending > 0 ? (
                              <span className="text-[11px] font-semibold text-rose-700 shrink-0 font-mono-tabular">
                                {formPending} điểm
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400 shrink-0">Chờ mẫu</span>
                            )}
                          </div>

                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span>{form.stageLabel}</span>
                            {typeof form.amount === 'number' && form.amount > 0 && (
                              <span className="font-mono-tabular text-slate-700 font-medium">
                                · {formatVND(form.amount)}
                              </span>
                            )}
                          </div>

                          {/* Trạng thái Kho AI Training / CĐT & Nút tác vụ nhanh trên từng dòng Checklist */}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {form.fromAiTraining || matchedWarehouseTpl?.fromAiTraining ? (
                              <>
                                <span
                                  data-testid={`ai-training-std-badge-${form.id}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 border border-sky-300 text-sky-900 text-[10px] font-bold"
                                  title={
                                    form.aiTrainingProfileName ||
                                    matchedWarehouseTpl?.aiTrainingProfileName ||
                                    'Mẫu chuẩn từ dự án trước của Chủ đầu tư'
                                  }
                                >
                                  ⚡ Mẫu chuẩn từ dự án trước
                                </span>
                                {canEditRow && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedFormId(form.id);
                                      setSettlementReviewData(null);
                                      setReviewModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    <Edit3 className="w-2.5 h-2.5" />
                                    Xem &amp; Sửa trực tiếp
                                  </button>
                                )}
                              </>
                            ) : form.autoReusedProjectDnttTemplate ? (
                              <>
                                <span
                                  data-testid={`dntt-auto-reused-badge-${form.id}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold"
                                  title={
                                    form.autoReusedFromStageLabel
                                      ? `Tái sử dụng mẫu ĐNTT từ ${form.autoReusedFromStageLabel}`
                                      : 'Tự động dùng mẫu ĐNTT của dự án'
                                  }
                                >
                                  ⚡ Tự động dùng mẫu ĐNTT của dự án
                                </span>
                                {canEditRow && (
                                  <label
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-slate-700 text-[10px] font-semibold cursor-pointer"
                                  >
                                    <Upload className="w-2.5 h-2.5" />
                                    Thay mẫu khác
                                    <input
                                      type="file"
                                      accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                                      disabled={busyAi}
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) void handleUploadClientFormTemplate(f, form);
                                        e.target.value = '';
                                      }}
                                      className="hidden"
                                    />
                                  </label>
                                )}
                              </>
                            ) : matchedWarehouseTpl ? (
                              <>
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold"
                                  title={matchedWarehouseTpl.fileName || matchedWarehouseTpl.title}
                                >
                                  ⚡ Có sẵn mẫu trong kho
                                </span>
                                {!formHasContent && canEditRow && (
                                  <button
                                    type="button"
                                    disabled={busyAi}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleApplySilentClientTemplate(matchedWarehouseTpl, form);
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    {busyAi && isSelected ? (
                                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                    ) : (
                                      <Zap className="w-2.5 h-2.5" />
                                    )}
                                    Áp dụng &amp; tự điền
                                  </button>
                                )}
                              </>
                            ) : form.sourceFileName ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium truncate max-w-[190px]">
                                📄 {form.sourceFileName}
                              </span>
                            ) : (
                              <>
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                  Chưa có mẫu dự án trước
                                </span>
                                {canEditRow && (
                                  <label
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-indigo-300 hover:bg-indigo-50 text-indigo-700 text-[10px] font-bold cursor-pointer"
                                  >
                                    <Upload className="w-2.5 h-2.5" />
                                    📤 Tải mẫu mới lên
                                    <input
                                      type="file"
                                      accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                                      disabled={busyAi}
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) void handleUploadClientFormTemplate(f, form);
                                        e.target.value = '';
                                      }}
                                      className="hidden"
                                    />
                                  </label>
                                )}
                              </>
                            )}
                          </div>

                          {form.assignedToUserId && (
                            <div className="mt-1 text-[11px] text-amber-800">
                              Giao cho <strong>{form.assignedToUserName}</strong>
                              {form.resubmittedAt ? ' · Đã nộp lại' : ''}
                            </div>
                          )}

                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            {canAssign ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAssignModalFormId(form.id);
                                  setAssignUserId(form.assignedToUserId || '');
                                  setAssignNote(form.assignmentNote || '');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-indigo-700 cursor-pointer"
                              >
                                <UserCheck className="w-3 h-3" />
                                Giao việc
                              </button>
                            ) : (
                              <span />
                            )}

                            {canEditRow && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteChecklistItem(form);
                                }}
                                className="text-slate-400 hover:text-rose-600 p-0.5 rounded cursor-pointer"
                                title="Xóa đầu mục giấy tờ"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* CỘT PHẢI: CHỈ MỞ KHI ĐÃ CHỌN 1 LOẠI GIẤY TỜ BÊN TRÁI */}
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            {!activeForm ? (
              <div className="min-h-[360px] flex flex-col items-center justify-center p-8 text-center">
                <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 mb-3">
                  <FileText className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-slate-800 max-w-md">
                  Chọn một loại giấy tờ ở danh sách bên trái để áp dụng mẫu kho hoặc tải file mới
                </p>
                <p className="text-xs text-slate-500 mt-1.5 max-w-md">
                  {silentClientTemplates.length > 0
                    ? `Đã có ${silentClientTemplates.length} mẫu lưu sẵn của ${project.client} · Giữ nguyên 100% nội dung gốc & AI tự động rà soát lỗi`
                    : 'Hỗ trợ tải Form mẫu CĐT (Word, Excel, PDF, Ảnh), giữ nguyên 100% nội dung gốc & AI tự động rà soát'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {/* A. HEADER ĐẦU MỤC ĐANG CHỌN */}
                <div className="px-5 py-4 space-y-3 bg-slate-50/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        value={draftTitle}
                        disabled={!canEditCurrent}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onBlur={() => void handleSaveMetaIfChanged()}
                        className="w-full bg-transparent text-base font-bold text-slate-900 focus:bg-white focus:px-2 focus:py-0.5 rounded-lg border border-transparent focus:border-indigo-300 focus:outline-none"
                      />
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>{activeForm.stageLabel}</span>
                        <span>·</span>
                        <span>CĐT: {project.client}</span>
                        {activeForm.sourceFileName && (
                          <>
                            <span>·</span>
                            <span className="text-slate-700 font-medium">
                              Mẫu: {activeForm.sourceFileName}
                            </span>
                          </>
                        )}
                        {activeOfficeFormat && (
                          <>
                            <span>·</span>
                            <span className="text-indigo-700 font-semibold">
                              Giữ nguyên format gốc (.{activeOfficeFormat})
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFormId(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
                      title="Đóng khung xem giấy tờ"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Badge Tự động dùng mẫu ĐNTT + Nút Thay mẫu khác */}
                  {activeForm.autoReusedProjectDnttTemplate && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-xs">
                      <span className="font-bold text-indigo-900">
                        ⚡ Tự động dùng mẫu ĐNTT của dự án
                        {activeForm.autoReusedFromStageLabel
                          ? ` (${activeForm.autoReusedFromStageLabel})`
                          : ''}
                      </span>
                      {canEditCurrent && (
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-indigo-300 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          Thay mẫu khác
                          <input
                            type="file"
                            accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                            disabled={busyAi}
                            onChange={(e) => {
                              void handleUploadClientFormTemplate(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  )}

                  {/* Công thức tính số tiền ĐNTT Đợt cuối (Quyết toán − Đã TT trước − Bảo hành) */}
                  {(activeForm.stageKey === 'SETTLEMENT' || activeForm.phase === 'STAGE_3') &&
                    isDnttFormTitle(activeForm.title) && (
                      <div
                        data-testid="final-settlement-dntt-formula-bar"
                        className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="text-emerald-950 font-mono-tabular flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span>
                            QT <strong>{formatVND(settlementDnttBreakdown.finalSettlementValue)}</strong>
                          </span>
                          <span>−</span>
                          <span>
                            Đã TT trước{' '}
                            <strong>{formatVND(settlementDnttBreakdown.totalPriorPayments)}</strong>
                          </span>
                          {settlementDnttBreakdown.warrantyRetentionPercent > 0 && (
                            <>
                              <span>−</span>
                              <span>
                                Bảo hành ({settlementDnttBreakdown.warrantyRetentionPercent}%){' '}
                                <strong>
                                  {formatVND(settlementDnttBreakdown.warrantyRetentionAmount)}
                                </strong>
                              </span>
                            </>
                          )}
                          <span>=</span>
                          <strong className="text-emerald-800">
                            ĐNTT Đợt cuối: {formatVND(settlementDnttBreakdown.netFinalPayable)}
                          </strong>
                        </div>
                        {canEditCurrent && draftAmount !== settlementDnttBreakdown.netFinalPayable && (
                          <button
                            type="button"
                            onClick={async () => {
                              const nextAmt = settlementDnttBreakdown.netFinalPayable;
                              setDraftAmount(nextAmt);
                              const rewritten = activeForm.content?.trim()
                                ? buildDnttReuseReplacementsAndContent({
                                    sourceContent: activeForm.content,
                                    sourceStageKey: activeForm.stageKey,
                                    sourceAmount: activeForm.amount ?? 0,
                                    sourcePercent: activeForm.percent,
                                    targetStageKey: activeForm.stageKey,
                                    targetStageLabel: activeForm.stageLabel,
                                    targetAmount: nextAmt,
                                    targetPercent: activeForm.percent,
                                    existingReplacements: activeForm.textReplacements,
                                  })
                                : null;
                              const nextForms = cm.stageForms.map((f) =>
                                f.id === activeForm.id
                                  ? {
                                      ...f,
                                      amount: nextAmt,
                                      ...(rewritten
                                        ? {
                                            content: rewritten.content,
                                            baselineContent: rewritten.content,
                                            textReplacements: rewritten.textReplacements,
                                          }
                                        : {}),
                                      updatedAt: new Date().toISOString(),
                                      updatedByName: currentUser.name,
                                    }
                                  : f
                              );
                              await persistForms(nextForms);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                          >
                            Đồng bộ số tiền Đợt cuối
                          </button>
                        )}
                      </div>
                    )}

                  {/* Giá trị & Tỷ lệ đợt thanh toán gọn trong 1 hàng */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                    <div
                      className="sm:col-span-7"
                      onBlur={() => void handleSaveMetaIfChanged()}
                    >
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Giá trị đợt (VNĐ)
                      </label>
                      <CurrencyInput
                        value={draftAmount}
                        disabled={!canEditCurrent}
                        onChangeValue={(val) => setDraftAmount(val)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tỷ lệ đợt (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={draftPercent}
                        disabled={!canEditCurrent}
                        onChange={(e) => setDraftPercent(Number(e.target.value) || 0)}
                        onBlur={() => void handleSaveMetaIfChanged()}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* B. 2 LỰA CHỌN ĐẦU VÀO RÕ RÀNG Ở TRÊN CÙNG */}
                <div className="p-5 space-y-3 bg-white">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Lựa chọn 1: Dùng mẫu đã lưu của CĐT (chỉ nổi bật khi CĐT đã có mẫu lưu ngầm) */}
                    {silentClientTemplates.length > 0 && (
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 flex flex-col justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
                            Mẫu lưu sẵn của CĐT
                          </div>
                          {silentClientTemplates.length > 1 ? (
                            <select
                              value={selectedClientTemplate?.id || ''}
                              onChange={(e) => setSelectedTemplateId(e.target.value)}
                              disabled={busyAi || !canEditCurrent}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white text-xs font-medium text-slate-800"
                            >
                              {silentClientTemplates.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  {tpl.title}
                                  {tpl.fileName ? ` (${tpl.fileName})` : ''}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <p className="text-xs text-slate-700 truncate">
                              {selectedClientTemplate?.fileName || selectedClientTemplate?.title}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busyAi || !canEditCurrent || !selectedClientTemplate}
                          onClick={() =>
                            selectedClientTemplate &&
                            void handleApplySilentClientTemplate(selectedClientTemplate)
                          }
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors"
                        >
                          {busyAi ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Zap className="w-4 h-4" />
                          )}
                          ⚡ Lấy mẫu đã duyệt từ dự án trước của {project.client}
                        </button>
                      </div>
                    )}

                    {/* Lựa chọn 2: Tải Form Mẫu CĐT mới từ máy (Kéo thả / Chọn file) */}
                    <label
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (!busyAi && canEditCurrent) setIsDraggingFile(true);
                      }}
                      onDragLeave={() => setIsDraggingFile(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFile(false);
                        if (busyAi || !canEditCurrent) return;
                        const droppedFile = e.dataTransfer.files?.[0];
                        if (droppedFile) void handleUploadClientFormTemplate(droppedFile);
                      }}
                      className={`${
                        silentClientTemplates.length === 0 ? 'md:col-span-2' : ''
                      } rounded-xl border-2 border-dashed p-3.5 flex flex-col items-center justify-center text-center gap-1.5 transition-colors ${
                        !canEditCurrent || busyAi
                          ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                          : isDraggingFile
                          ? 'border-indigo-500 bg-indigo-50/70 cursor-pointer'
                          : 'border-slate-300 bg-slate-50/50 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer'
                      }`}
                    >
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        {busyAi ? (
                          <Loader2 className="w-4 h-4 text-indigo-600 animate-spin" />
                        ) : (
                          <Upload className="w-4 h-4 text-indigo-600" />
                        )}
                        <span>
                          {busyAi
                            ? aiProgressText || '🤖 AI đang kiểm tra sai sót chuyên sâu với HĐ, BOQ & Hồ sơ cũ CĐT...'
                            : '📤 Upload mẫu Kế toán tự soạn (.docx, .xlsx, .pdf)'}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        Kéo thả hoặc chọn file · AI tự đối chiếu 2 nguồn &amp; mở Popup rà soát sửa trực tiếp
                      </span>
                      <input
                        type="file"
                        accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                        disabled={busyAi || !canEditCurrent}
                        onChange={(e) => {
                          void handleUploadClientFormTemplate(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* C. KHUNG NỘI DUNG BIỂU MẪU VỚI HIGHLIGHT TRỰC TIẾP & SỬA TẠI CHỖ */}
                <div className="p-5 space-y-4 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h5 className="text-sm font-bold text-slate-900">
                          Nội dung biểu mẫu
                        </h5>
                        {hasDocumentContent && pendingCount > 0 && (
                          <span className="text-xs font-bold text-rose-700 font-mono-tabular">
                            · Còn {pendingCount} điểm chờ xử lý
                          </span>
                        )}
                        {hasDocumentContent && pendingCount === 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            0 lỗi · Đủ thông tin
                          </span>
                        )}
                        {activeForm.savedStandardAt && (
                          <span className="text-[11px] text-slate-500">
                            · Đã lưu bản chuẩn
                          </span>
                        )}
                      </div>

                      {hasDocumentContent && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <span className="inline-block w-3 h-2.5 rounded-xs bg-amber-100 border-b-2 border-amber-500" />
                            Thiếu thông tin
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="inline-block w-3 h-2.5 rounded-xs bg-rose-100 border-b-2 border-rose-500" />
                            Sai / Lệch HĐ
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="inline-block w-3 h-2.5 rounded-xs bg-emerald-50 border-b-2 border-emerald-500" />
                            Đã khớp ({resolvedFixedCount}) · Hợp lệ ({resolvedConfirmedCount})
                          </span>
                        </div>
                      )}
                    </div>

                    {hasDocumentContent && (
                      <div className="flex flex-wrap items-center gap-2">
                        {pendingCount > 0 && (
                          <button
                            type="button"
                            onClick={handleDownloadFormErrorReport}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Xuất danh sách lỗi
                          </button>
                        )}
                        {canEditCurrent && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (fullTextEditMode && activeForm) {
                                const updated = cm.stageForms.map((f) =>
                                  f.id === activeForm.id
                                    ? {
                                        ...f,
                                        content: fullTextDraft,
                                        updatedAt: new Date().toISOString(),
                                        updatedByName: currentUser.name,
                                      }
                                    : f
                                );
                                await persistForms(updated);
                                setFullTextEditMode(false);
                                setFeedback({
                                  type: 'ok',
                                  text: 'Đã lưu toàn bộ nội dung chỉnh sửa trực tiếp của biểu mẫu.',
                                });
                              } else {
                                setFullTextDraft(activeForm?.content || '');
                                setFullTextEditMode(true);
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              fullTextEditMode
                                ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            {fullTextEditMode ? 'Lưu nội dung đã sửa' : 'Toàn quyền sửa (Edit)'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSettlementReviewData(null);
                            setReviewModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Mở Form Rà soát &amp; Track-Changes
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Khung tờ giấy biểu mẫu hiển thị trực tiếp */}
                  {!hasDocumentContent ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-6 py-12 text-center space-y-1.5">
                      <p className="text-xs font-semibold text-slate-700">
                        Chưa có nội dung biểu mẫu
                      </p>
                      <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                        {silentClientTemplates.length > 0
                          ? `Bấm "⚡ Dùng mẫu đã lưu của ${project.client}" hoặc tải Form mẫu CĐT mới ở trên — giữ nguyên 100% nội dung gốc và AI tự động rà soát lỗi đối chiếu.`
                          : 'Tải Form mẫu CĐT ở trên — giữ nguyên 100% nội dung gốc và AI tự động rà soát đối chiếu Hợp đồng / Bảng Quyết toán.'}
                      </p>
                    </div>
                  ) : fullTextEditMode ? (
                    <div className="rounded-xl border border-indigo-300 bg-white p-3 space-y-2">
                      <div className="text-[11px] font-semibold text-indigo-700">
                        Chế độ Toàn quyền chỉnh sửa nội dung biểu mẫu (Kế toán / Người được giao việc):
                      </div>
                      <textarea
                        value={fullTextDraft}
                        onChange={(e) => setFullTextDraft(e.target.value)}
                        rows={16}
                        className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-relaxed font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-300 bg-slate-200/80 p-4 sm:p-6 overflow-x-auto">
                      {(() => {
                        type SegItem = (typeof segments)[number];
                        const pages: Array<{
                          pageNumber: number;
                          subtitle?: string;
                          isHardBreak: boolean;
                          items: SegItem[];
                        }> = [];
                        let curItems: SegItem[] = [];
                        let curLines = 0;
                        let curSubtitle: string | undefined;
                        let curHard = false;
                        let afterSignature = false;
                        const MAX_LINES = 38;

                        const pushPage = (nextHard: boolean, nextSub?: string) => {
                          if (curItems.length > 0) {
                            pages.push({
                              pageNumber: pages.length + 1,
                              subtitle: curSubtitle,
                              isHardBreak: curHard,
                              items: curItems,
                            });
                          }
                          curItems = [];
                          curLines = 0;
                          curHard = nextHard;
                          curSubtitle = nextSub;
                        };

                        const detectHeadingSub = (line: string): string | undefined => {
                          const t = line.trim();
                          if (/^BẢNG\s+THAM\s+CHIẾU\b/i.test(t)) return 'Bảng Tham Chiếu';
                          if (/^PHỤ\s+LỤC(\s+HỢP\s+ĐỒNG|\s+SỐ|\s+\d|\s*[:.-]|$)/i.test(t)) {
                            return 'Phụ lục Hợp đồng';
                          }
                          if (/^BIÊN\s+BẢN\s+NGHIỆM\s+THU\b/i.test(t)) return 'Biên bản Nghiệm thu';
                          if (/^BIÊN\s+BẢN\s+THANH\s+LÝ\b/i.test(t)) return 'Biên bản Thanh lý';
                          return undefined;
                        };

                        const isSigLine = (line: string): boolean => {
                          const u = line.toUpperCase();
                          return (
                            (u.includes('ĐẠI DIỆN BÊN A') && u.includes('BÊN B')) ||
                            (u.includes('CHỦ ĐẦU TƯ') && u.includes('NHÀ THẦU')) ||
                            u.includes('TRANG KÝ KẾT')
                          );
                        };

                        segments.forEach((seg) => {
                          if (seg.type !== 'text' || seg.issue) {
                            curItems.push(seg);
                            curLines += Math.max(0.4, Math.ceil((seg.text?.length || 1) / 86) * 0.5);
                            return;
                          }
                          const rawLines = seg.text.split('\n');
                          let buf = '';
                          const flushBuf = () => {
                            if (buf.length > 0) {
                              curItems.push({ type: 'text', text: buf });
                              buf = '';
                            }
                          };

                          rawLines.forEach((line, lIdx) => {
                            const withNl = lIdx < rawLines.length - 1 ? `${line}\n` : line;
                            const trimmed = line.trim();
                            const sub = detectHeadingSub(trimmed);

                            if (afterSignature && trimmed.length > 0) {
                              const looksLikeSigner =
                                trimmed.length <= 75 &&
                                !sub &&
                                (/(\(Ký|đóng dấu|Giám đốc|Họ tên|Ông |Bà )/i.test(trimmed) ||
                                  /^[A-ZÀ-Ỹ\s.]{3,42}$/.test(trimmed));
                              if (!looksLikeSigner) {
                                flushBuf();
                                pushPage(true, sub);
                                afterSignature = false;
                              }
                            }

                            if (sub && curLines >= 5) {
                              flushBuf();
                              pushPage(true, sub);
                            } else if (sub && !curSubtitle && curLines < 5) {
                              curSubtitle = sub;
                            }

                            const lineWeight = trimmed.length === 0 ? 0.65 : Math.max(1, Math.ceil(trimmed.length / 82));
                            if (curLines + lineWeight > MAX_LINES && (curItems.length > 0 || buf.length > 0) && !afterSignature) {
                              flushBuf();
                              pushPage(false, undefined);
                            }

                            buf += withNl;
                            curLines += lineWeight;
                            if (isSigLine(trimmed)) {
                              afterSignature = true;
                            }
                          });
                          flushBuf();
                        });

                        if (curItems.length > 0 || pages.length === 0) {
                          pages.push({
                            pageNumber: pages.length + 1,
                            subtitle: curSubtitle,
                            isHardBreak: curHard,
                            items: curItems,
                          });
                        }

                        return (
                          <div className="min-w-[660px] mx-auto">
                            {pages.map((page) => (
                              <WordA4Sheet
                                key={`stage-page-${page.pageNumber}`}
                                pageNumber={page.pageNumber}
                                subtitle={page.subtitle}
                                hardPageBreakBefore={page.isHardBreak}
                              >
                                <div className="text-[13.5px] leading-8 text-slate-800 whitespace-pre-wrap break-words font-serif">
                                  {page.items.map((seg, idx) => {
                                    if (seg.type === 'text' || !seg.issue) {
                                      return (
                                        <React.Fragment key={`txt-${page.pageNumber}-${idx}`}>
                                          {seg.text}
                                        </React.Fragment>
                                      );
                                    }

                          const issue = seg.issue;
                          const issueId = issue.id || `seg-${idx}`;
                          const status = issue.status ?? 'pending';
                          const isEditing = editingIssueId === issueId;
                          const quickVal = extractQuickSuggestionValue(issue.suggestion);

                          // Đã sửa -> xanh "✓ Đã khớp"
                          if (status === 'fixed' && !isEditing) {
                            return (
                              <span key={issueId} className="inline-flex flex-wrap items-baseline gap-1 mx-0.5">
                                <button
                                  type="button"
                                  disabled={!canEditCurrent}
                                  onClick={() => handleStartInlineEdit(issue)}
                                  title="Bấm để sửa lại nội dung này"
                                  className="bg-emerald-50 border-b-2 border-emerald-500 text-emerald-950 px-1 rounded-t font-medium cursor-pointer hover:bg-emerald-100/80 transition-colors text-left"
                                >
                                  {seg.text}
                                </button>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 select-none">
                                  ✓ Đã khớp
                                </span>
                              </span>
                            );
                          }

                          // Đã xác nhận giữ nguyên hợp lệ -> văn bản sạch + nhãn xanh nhẹ
                          if (status === 'confirmed_valid' && !isEditing) {
                            return (
                              <span key={issueId} className="inline-flex flex-wrap items-baseline gap-1 mx-0.5">
                                <button
                                  type="button"
                                  disabled={!canEditCurrent}
                                  onClick={() => handleStartInlineEdit(issue)}
                                  title="Đã xác nhận hợp lệ · Bấm nếu muốn sửa lại"
                                  className="text-slate-900 hover:underline cursor-pointer text-left"
                                >
                                  {seg.text}
                                </button>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 select-none">
                                  ✓ Đã xác nhận hợp lệ
                                </span>
                              </span>
                            );
                          }

                          // Đang mở ô sửa inline ngay tại vị trí highlight
                          if (isEditing) {
                            return (
                              <span
                                key={issueId}
                                className="inline-block align-middle my-1.5 w-full sm:w-auto sm:min-w-[340px] max-w-full rounded-lg border border-indigo-300 bg-indigo-50/70 p-2.5 text-xs shadow-xs"
                              >
                                <span className="block text-[11px] font-bold text-slate-800 mb-1">
                                  {issue.location}
                                </span>
                                {issue.suggestion && (
                                  <span className="block text-[11px] text-slate-600 mb-2 leading-snug">
                                    Gợi ý AI: <strong className="text-slate-900">{issue.suggestion}</strong>
                                  </span>
                                )}
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingIssueValue}
                                    onChange={(e) => setEditingIssueValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void handleCommitInlineFix(issueId);
                                      } else if (e.key === 'Escape') {
                                        setEditingIssueId(null);
                                      }
                                    }}
                                    placeholder="Nhập nội dung chuẩn..."
                                    className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                                  />
                                  <button
                                    type="button"
                                    disabled={!editingIssueValue.trim()}
                                    onClick={() => void handleCommitInlineFix(issueId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    <Check className="w-3 h-3" />
                                    Lưu
                                  </button>
                                  {quickVal && quickVal !== editingIssueValue.trim() && (
                                    <button
                                      type="button"
                                      onClick={() => void handleCommitInlineFix(issueId, quickVal)}
                                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-semibold cursor-pointer"
                                    >
                                      Dùng gợi ý
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void handleConfirmIssueValid(issueId)}
                                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                                  >
                                    ✓ Giữ nguyên (Hợp lệ)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingIssueId(null)}
                                    className="px-2 py-1.5 rounded-md text-slate-500 hover:text-slate-800 text-[11px] cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </span>
                              </span>
                            );
                          }

                          // Pending highlight (Vàng: Thiếu thông tin · Đỏ: Sai / Lệch HĐ)
                          const highlightClass =
                            issue.kind === 'missing'
                              ? 'bg-amber-100 border-b-2 border-amber-500 text-amber-950 hover:bg-amber-200/80'
                              : 'bg-rose-100 border-b-2 border-rose-500 text-rose-950 hover:bg-rose-200/80';

                          return (
                            <span
                              key={issueId}
                              className="inline-flex flex-wrap items-center gap-1 mx-0.5 align-baseline"
                            >
                              <button
                                type="button"
                                disabled={!canEditCurrent}
                                onClick={() => handleStartInlineEdit(issue)}
                                title={`${issue.location}${
                                  issue.suggestion ? ` — Gợi ý AI: ${issue.suggestion}` : ''
                                }`}
                                className={`${highlightClass} px-1 rounded-t font-medium cursor-pointer transition-colors text-left`}
                              >
                                {seg.text}
                              </button>
                              {canEditCurrent && (
                                <span className="inline-flex items-center gap-1 select-none align-middle">
                                  <button
                                    type="button"
                                    onClick={() => handleStartInlineEdit(issue)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[10px] font-semibold cursor-pointer"
                                    title={issue.suggestion || 'Sửa trực tiếp vị trí này'}
                                  >
                                    <Edit3 className="w-2.5 h-2.5" />
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleConfirmIssueValid(issueId)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10px] font-semibold cursor-pointer"
                                    title="Xác nhận nội dung này đã đúng và bỏ qua cảnh báo AI"
                                  >
                                    ✓ Giữ nguyên (Hợp lệ)
                                  </button>
                                </span>
                              )}
                            </span>
                          );
                                  })}
                                </div>
                              </WordA4Sheet>
                            ))}
                          </div>
                        );
                      })()}

                      {/* Các điểm AI lưu ý bổ sung không khớp nguyên văn chuỗi (neo ngay dưới tờ giấy cuối) */}
                      {unmatchedIssues.length > 0 && (
                        <div className="w-[210mm] max-w-full mx-auto mt-2 rounded-xl border border-slate-300 bg-white p-4 sm:p-5 shadow-xs space-y-2.5">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            Các điểm AI cần kiểm tra / bổ sung thêm ({unmatchedIssues.length})
                          </div>
                          <div className="divide-y divide-slate-100">
                            {unmatchedIssues.map((issue, idx) => {
                              const issueId = issue.id || `unmatched-${idx}`;
                              const status = issue.status ?? 'pending';
                              const isEditing = editingIssueId === issueId;
                              const isMissing = issue.kind === 'missing';

                              return (
                                <div key={issueId} className="py-2.5 first:pt-1 last:pb-0 space-y-2">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {status === 'pending' ? (
                                          <span
                                            className={`px-1.5 py-0.5 rounded-t text-[11px] font-semibold ${
                                              isMissing
                                                ? 'bg-amber-100 border-b-2 border-amber-500 text-amber-950'
                                                : 'bg-rose-100 border-b-2 border-rose-500 text-rose-950'
                                            }`}
                                          >
                                            {issue.location}
                                          </span>
                                        ) : status === 'fixed' ? (
                                          <span className="px-1.5 py-0.5 rounded-t text-[11px] font-semibold bg-emerald-50 border-b-2 border-emerald-500 text-emerald-950">
                                            {issue.location} · ✓ Đã khớp
                                          </span>
                                        ) : (
                                          <span className="text-[11px] font-semibold text-emerald-700">
                                            {issue.location} · ✓ Đã xác nhận hợp lệ
                                          </span>
                                        )}
                                        {issue.excerpt && (
                                          <span className="text-slate-600 font-mono text-[11px]">
                                            {issue.excerpt}
                                          </span>
                                        )}
                                      </div>
                                      {issue.suggestion && status === 'pending' && (
                                        <p className="text-[11px] text-slate-600">
                                          Gợi ý AI: <strong className="text-slate-900">{issue.suggestion}</strong>
                                        </p>
                                      )}
                                      {status === 'fixed' && issue.fixedValue && (
                                        <p className="text-[11px] text-emerald-800">
                                          Đã cập nhật: <strong>{issue.fixedValue}</strong>
                                        </p>
                                      )}
                                    </div>

                                    {canEditCurrent && status === 'pending' && !isEditing && (
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => handleStartInlineEdit(issue)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-semibold cursor-pointer"
                                        >
                                          <Edit3 className="w-3 h-3" />
                                          Sửa / Bổ sung
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleConfirmIssueValid(issueId)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                                        >
                                          ✓ Giữ nguyên (Hợp lệ)
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {isEditing && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                      <input
                                        type="text"
                                        autoFocus
                                        value={editingIssueValue}
                                        onChange={(e) => setEditingIssueValue(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            void handleCommitInlineFix(issueId);
                                          } else if (e.key === 'Escape') {
                                            setEditingIssueId(null);
                                          }
                                        }}
                                        placeholder="Nhập nội dung bổ sung vào biểu mẫu..."
                                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-md border border-indigo-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                      />
                                      <button
                                        type="button"
                                        disabled={!editingIssueValue.trim()}
                                        onClick={() => void handleCommitInlineFix(issueId)}
                                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        <Check className="w-3 h-3" />
                                        Lưu
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleConfirmIssueValid(issueId)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                                      >
                                        ✓ Giữ nguyên (Hợp lệ)
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingIssueId(null)}
                                        className="px-2 py-1.5 rounded-md text-slate-500 hover:text-slate-800 text-[11px] cursor-pointer"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* D. THANH HÀNH ĐỘNG CHỐT: TỰ MỞ KHÓA KHI CÒN 0 ĐIỂM CHỜ XỬ LÝ */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-100">
                    <div className="text-xs text-slate-600">
                      {isPrintUnlocked ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          Biểu mẫu đạt chuẩn 0 lỗi — Sẵn sàng tải bản gốc giữ nguyên định dạng &amp; lưu hồ sơ
                        </span>
                      ) : hasDocumentContent ? (
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <Lock className="w-3.5 h-3.5 text-slate-400" />
                          Xử lý hoặc xác nhận hợp lệ {pendingCount} vị trí highlight để mở khóa tải File chuẩn &amp; Xuất PDF
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          Tải mẫu Word (.docx) / Excel (.xlsx) hoặc chọn mẫu đã lưu ở trên để bắt đầu
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={!isPrintUnlocked || !canEditCurrent}
                        onClick={() => void handleSaveStandardOnly()}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                          isPrintUnlocked && canEditCurrent
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        }`}
                      >
                        {isPrintUnlocked ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                        ✓ Lưu bản chuẩn
                      </button>

                      {/* Nút chính nổi bật: Tải File Chuẩn Đã Sửa (.docx / .xlsx — Giữ nguyên Format gốc) */}
                      <button
                        type="button"
                        disabled={!isPrintUnlocked || !activeOfficeFormat || busyExportOffice}
                        data-testid={`download-office-standard-btn-${activeForm.id}`}
                        onClick={() => void handleDownloadPreservedOfficeFile()}
                        title={
                          activeOfficeFormat
                            ? `Ghi đè trực tiếp các điểm đã sửa vào tệp .${activeOfficeFormat} gốc, giữ nguyên 100% logo, bảng biểu, font chữ và căn lề`
                            : 'Hãy tải lên Form mẫu định dạng Word (.docx) hoặc Excel (.xlsx) để xuất giữ nguyên định dạng gốc'
                        }
                        className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                          isPrintUnlocked && activeOfficeFormat && !busyExportOffice
                            ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        }`}
                      >
                        {busyExportOffice ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isPrintUnlocked && activeOfficeFormat ? (
                          <Download className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                        {busyExportOffice
                          ? 'Đang đóng gói file chuẩn...'
                          : `📥 Tải File Chuẩn Đã Sửa (.${
                              activeOfficeFormat ?? 'docx / .xlsx'
                            } — Giữ nguyên Format gốc)`}
                      </button>

                      {isPrintUnlocked && activeForm && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadWordRtfFallbackFile({
                              title: activeForm.title,
                              content: activeForm.content,
                              projectCode: project.code,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Tải Word (.rtf)
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!isPrintUnlocked}
                        data-testid={`save-print-btn-${activeForm.id}`}
                        onClick={handleExportPdfStandard}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                          isPrintUnlocked
                            ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        }`}
                      >
                        {isPrintUnlocked ? (
                          <Printer className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                        🖨️ Xuất bản chuẩn đi in (PDF)
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Giao việc xử lý (Kế toán & Giám đốc) */}
      {assignModalFormId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Giao việc xử lý biểu mẫu hồ sơ
              </h3>
              <button
                type="button"
                onClick={() => setAssignModalFormId(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Chọn nhân sự phụ trách chỉnh sửa / bổ sung
                </label>
                <select
                  value={assignUserId}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">-- Chọn nhân sự --</option>
                  {users
                    .filter(
                      (u) =>
                        u.status === 'ACTIVE' &&
                        !u.role.startsWith('CLIENT_') &&
                        !u.partnerCompany?.trim()
                    )
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} — {getRoleShortLabel(u.role)}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú yêu cầu chỉnh sửa / hồ sơ cần bổ sung
                </label>
                <textarea
                  rows={3}
                  value={assignNote}
                  onChange={(e) => setAssignNote(e.target.value)}
                  placeholder="VD: Kiểm tra lại số tiền bằng chữ đợt 2 và cập nhật ngày nghiệm thu..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAssignModalFormId(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!assignUserId}
                onClick={() => void handleConfirmAssignTask()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Xác nhận Giao việc
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Cửa sổ Popup Rà soát Văn bản Form chuẩn · Chỉnh sửa toàn văn · Track-Changes */}
      {reviewModalOpen && settlementReviewData ? (
        <DocumentReviewEditorModal
          isOpen={reviewModalOpen}
          onClose={() => {
            setReviewModalOpen(false);
            setSettlementReviewData(null);
          }}
          documentId={`settlement-${project.id}`}
          documentTitle="Bảng giá trị Quyết toán & Phụ lục HĐ"
          documentSubtitle={settlementReviewData.fileName}
          project={project}
          currentUser={currentUser}
          initialContent={settlementReviewData.content}
          baselineContent={settlementReviewData.baselineContent}
          initialIssues={settlementReviewData.issues}
          sourceFileName={settlementReviewData.fileName}
          sourceFileUrl={settlementReviewData.fileUrl}
          aiSummary={settlementReviewData.summary}
          onSaveRevision={async (payload: DocumentReviewSavePayload) => {
            setSettlementReviewData((prev) =>
              prev
                ? {
                    ...prev,
                    content: payload.content,
                    issues: payload.inlineIssues,
                  }
                : null
            );
            const res = await persistForms(cm.stageForms, {
              settlementSheetSummary: payload.allResolved
                ? `${settlementReviewData.summary || 'Đã rà soát đối chiếu'} · Đã kiểm chuẩn 0 lỗi bởi ${currentUser.name}`
                : settlementReviewData.summary,
            });
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: payload.allResolved
                  ? 'Đã lưu bản rà soát Bảng giá trị Quyết toán (0 lỗi) & mở khóa xuất file chuẩn.'
                  : 'Đã lưu bản chỉnh sửa & lịch sử Track-Changes cho Bảng giá trị Quyết toán.',
              });
            }
            return res;
          }}
        />
      ) : reviewModalOpen && activeForm ? (
        <DocumentReviewEditorModal
          isOpen={reviewModalOpen}
          onClose={() => setReviewModalOpen(false)}
          documentId={activeForm.id}
          documentTitle={draftTitle.trim() || activeForm.title}
          documentSubtitle={activeForm.stageLabel}
          project={project}
          currentUser={currentUser}
          initialContent={activeForm.content || ''}
          baselineContent={activeForm.baselineContent || activeForm.content || ''}
          initialIssues={activeInlineIssues}
          initialTrackChangesHistory={activeForm.trackChangesHistory}
          sourceFileName={activeForm.sourceFileName}
          sourceFileUrl={activeForm.sourceFileUrl}
          originalFileBase64={activeForm.originalFileBase64}
          originalFileMimeType={activeForm.originalFileMimeType}
          originalFileFormat={activeOfficeFormat ?? undefined}
          templateId={activeForm.templateId}
          linkedTemplate={linkedTemplateForActiveForm}
          initialTextReplacements={activeForm.textReplacements}
          savedStandardAt={activeForm.savedStandardAt}
          aiSummary={activeForm.auditSummary}
          onSaveRevision={async (payload: DocumentReviewSavePayload) => {
            const nowIso = new Date().toISOString();
            const remaining = countPendingInlineIssues(payload.inlineIssues);
            const nextForms = cm.stageForms.map((f) =>
              f.id === activeForm.id
                ? {
                    ...f,
                    title: draftTitle.trim() || f.title,
                    amount: draftAmount,
                    percent: draftPercent,
                    content: payload.content,
                    baselineContent: f.baselineContent || payload.baselineContent,
                    inlineIssues: payload.inlineIssues,
                    textReplacements: payload.textReplacements,
                    trackChangesHistory: payload.trackChangesHistory,
                    auditPassed: payload.allResolved,
                    auditErrorCount: remaining,
                    savedStandardAt: payload.savedStandardAt || f.savedStandardAt,
                    savedStandardByName: payload.savedStandardAt
                      ? currentUser.name
                      : f.savedStandardByName,
                    checked: payload.allResolved ? true : f.checked,
                    ...(f.assignedToUserId === currentUser.id ? { resubmittedAt: nowIso } : {}),
                    updatedAt: nowIso,
                    updatedByName: currentUser.name,
                  }
                : f
            );
            const res = await persistForms(nextForms);
            if (res.ok) {
              setFullTextDraft(payload.content);
              setFeedback({
                type: 'ok',
                text: payload.allResolved
                  ? `Đã lưu bản chỉnh sửa & xác nhận 0 lỗi cho "${draftTitle.trim() || activeForm.title}". Đã mở khóa tải File chuẩn & Xuất PDF!`
                  : `Đã lưu bản chỉnh sửa & lịch sử Track-Changes (${payload.trackChangesHistory.length} mục). Còn ${remaining} điểm cần xử lý để mở khóa xuất bản chuẩn.`,
              });
            }
            return res;
          }}
        />
      ) : null}
    </div>
  );
};
