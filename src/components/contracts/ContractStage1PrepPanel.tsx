import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSignature,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  ContractAppendixItem,
  ContractDraftWorkspaceData,
  DocumentTextReplacement,
  Project,
  ProjectContractManagement,
  ProjectDocumentTemplate,
  ProjectInfoBudgetUpdate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
  UserAccount,
  WinningBidBoqItem,
  WinningQuotationData,
} from '../../types/nikkoh';
import {
  buildBoqAppendixContent,
  buildProposedStageFormsFromContractTerms,
  buildScheduleAppendixContent,
  computeStage1ContractGradient,
  downloadQaErrorReportFile,
  exportStandardDocumentToPdfPrint,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  PARTNER_KB_UPDATED_EVENT,
  saveSilentClientTemplate,
  extractTemplatePlaceholders,
  upsertPartnerProfileFromContractExtraction,
} from '../../utils/contractWorkflow';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  applyInlineIssueFix,
  buildContextualReplacementPair,
  buildInlineHighlightIssues,
  confirmInlineIssueValid,
  countPendingInlineIssues,
  segmentDocumentWithHighlights,
} from '../../utils/inlineFormHighlights';
import {
  enrichProposedFormsWithAiTraining,
  syncUploadedDocumentToAiTraining,
} from '../../services/aiTrainingStore';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  downloadWordRtfFallbackFile,
  exportFormatPreservingOfficeFile,
  MAX_INLINE_BASE64_BYTES,
  normalizeReplacementList,
} from '../../utils/formatPreservingExport';
import {
  analyzePartnerSingleDocumentWithAi,
  applyAutoFillToContractDraftText,
  auditContractDraftWithAi,
  auditReportToInlineIssues,
  extractTemplateTextFromFile,
  extractWinningQuotationWithAi,
} from '../../services/contractAiService';
import {
  createImmediateSignedContractPatch,
  handleSignedContractUpload,
} from '../../utils/signedContractHandler';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { CurrencyInput } from '../CurrencyInput';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import {
  DocumentReviewEditorModal,
  DocumentReviewSavePayload,
} from './DocumentReviewEditorModal';

interface ContractStage1PrepPanelProps {
  project: Project;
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
  onUpdateProjectInfo?: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
  onJumpToStageTile?: (tile: 'stage2' | 'stage3') => void;
}

export const ContractStage1PrepPanel: React.FC<ContractStage1PrepPanelProps> = ({
  project,
  currentUser,
  users,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onUpdateProjectInfo,
  onNotifyFormAssigned,
  onJumpToStageTile,
}) => {
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const todayStr = new Date().toISOString().slice(0, 10);
  const g1 = useMemo(() => computeStage1ContractGradient(project, todayStr), [project, todayStr]);
  const schedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const [partnerKbTick, setPartnerKbTick] = useState(0);

  useEffect(() => {
    const onKbUpdated = () => setPartnerKbTick((t) => t + 1);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
  }, []);

  const matchedPartnerProfile = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.client, cm.clientTaxCode, partnerKbTick]
  );
  const partnerContractTemplates = useMemo(
    () =>
      (matchedPartnerProfile?.templates ?? []).filter(
        (t) => t.category === 'CONTRACT' || /hợp đồng|hop dong|contract/i.test(t.title)
      ),
    [matchedPartnerProfile]
  );

  // State Thông tin hợp đồng & pháp nhân
  const [targetSignDate, setTargetSignDate] = useState(cm.targetSignDate || '');
  const [contractNumber, setContractNumber] = useState(cm.contractNumber || '');
  const [signedDate, setSignedDate] = useState(cm.signedDate || '');
  const [clientTaxCode, setClientTaxCode] = useState(
    cm.clientTaxCode || matchedPartnerProfile?.partnerLegal?.taxCode || ''
  );
  const [clientAddress, setClientAddress] = useState(
    cm.clientAddress || matchedPartnerProfile?.partnerLegal?.address || project.location || ''
  );
  const [clientRepresentative, setClientRepresentative] = useState(
    cm.clientRepresentative || matchedPartnerProfile?.partnerLegal?.representative || ''
  );
  const [clientBankAccount, setClientBankAccount] = useState(
    cm.clientBankAccount || matchedPartnerProfile?.partnerLegal?.bankAccount || ''
  );
  const [clientBankName, setClientBankName] = useState(
    cm.clientBankName || matchedPartnerProfile?.partnerLegal?.bankName || ''
  );

  // State Báo giá trúng thầu & BOQ (mặc định ẩn gọn bảng chi tiết BOQ)
  const [boqItems, setBoqItems] = useState<WinningBidBoqItem[]>(cm.winningQuotation?.boqItems ?? []);
  const [winningBidValue, setWinningBidValue] = useState<number>(
    cm.winningQuotation?.totalAfterVat ??
      cm.winningQuotation?.winningBidValue ??
      project.contractValue ??
      0
  );
  const [scopeOfWork, setScopeOfWork] = useState<string>(cm.winningQuotation?.scopeOfWork ?? '');
  const [isBoqExpanded, setIsBoqExpanded] = useState<boolean>(false);

  // State Soạn thảo Hợp đồng từ mẫu & highlight inline
  const [draftEditMode, setDraftEditMode] = useState(false);
  const [draftManualText, setDraftManualText] = useState(cm.draftWorkspace?.content || '');
  const [editingDraftIssueId, setEditingDraftIssueId] = useState<string | null>(null);
  const [editingDraftIssueValue, setEditingDraftIssueValue] = useState<string>('');

  // Busy flags & feedback
  const [busyQuotation, setBusyQuotation] = useState(false);
  const [busyDraftTemplate, setBusyDraftTemplate] = useState(false);
  const [busyAppendixUpload, setBusyAppendixUpload] = useState(false);
  const [expandedAppendixId, setExpandedAppendixId] = useState<string | null>(null);
  const [appendixDrafts, setAppendixDrafts] = useState<
    Record<string, { title?: string; content?: string }>
  >({});
  const [busySignedUpload, setBusySignedUpload] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');
  const [signedFileNameLocal, setSignedFileNameLocal] = useState<string>(cm.signedFileName || '');
  const [signedFileUrlLocal, setSignedFileUrlLocal] = useState<string | undefined>(cm.signedFileUrl);
  const [signedUploadedAtLocal, setSignedUploadedAtLocal] = useState<string | undefined>(
    cm.signedUploadedAt
  );
  const [signedUploadError, setSignedUploadError] = useState<string | null>(null);
  const [busySavingMeta, setBusySavingMeta] = useState(false);
  const [isDraggingDraftFile, setIsDraggingDraftFile] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [signedReviewModalData, setSignedReviewModalData] = useState<{
    fileName: string;
    fileUrl?: string;
    originalFileBase64?: string;
    originalFileMimeType?: string;
    originalFileFormat?: 'docx' | 'xlsx';
    content: string;
    issues: StageFormCheckIssue[];
    summary?: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const latestCmRef = useRef<ProjectContractManagement>(cm);
  latestCmRef.current = cm;
  const lastSignedFileRef = useRef<File | null>(null);

  const quotationInputRef = useRef<HTMLInputElement | null>(null);
  const draftTemplateInputRef = useRef<HTMLInputElement | null>(null);
  const appendixFileInputRef = useRef<HTMLInputElement | null>(null);
  const signedContractInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTargetSignDate(cm.targetSignDate || '');
    setContractNumber(cm.contractNumber || '');
    setSignedDate(cm.signedDate || '');
    setClientTaxCode(cm.clientTaxCode || matchedPartnerProfile?.partnerLegal?.taxCode || '');
    setClientAddress(
      cm.clientAddress || matchedPartnerProfile?.partnerLegal?.address || project.location || ''
    );
    setClientRepresentative(
      cm.clientRepresentative || matchedPartnerProfile?.partnerLegal?.representative || ''
    );
    setClientBankAccount(
      cm.clientBankAccount || matchedPartnerProfile?.partnerLegal?.bankAccount || ''
    );
    setClientBankName(cm.clientBankName || matchedPartnerProfile?.partnerLegal?.bankName || '');
    setBoqItems(cm.winningQuotation?.boqItems ?? []);
    setWinningBidValue(
      cm.winningQuotation?.totalAfterVat ??
        cm.winningQuotation?.winningBidValue ??
        project.contractValue ??
        0
    );
    setScopeOfWork(cm.winningQuotation?.scopeOfWork ?? '');
    setIsBoqExpanded(false);
    setDraftManualText(cm.draftWorkspace?.content || '');
    setEditingDraftIssueId(null);
    setDraftEditMode(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, cm.winningQuotation?.uploadedAt, project.contractValue]);

  useEffect(() => {
    lastSignedFileRef.current = null;
    setSignedUploadError(null);
  }, [project.id]);

  useEffect(() => {
    setSignedFileNameLocal(cm.signedFileName || '');
    setSignedFileUrlLocal(cm.signedFileUrl);
    setSignedUploadedAtLocal(cm.signedUploadedAt);
  }, [project.id, cm.signedFileName, cm.signedFileUrl, cm.signedUploadedAt]);

  const persistCm = async (patch: Partial<ProjectContractManagement>, okMsg?: string) => {
    const prevCm = latestCmRef.current;
    const nextCm: ProjectContractManagement = {
      ...prevCm,
      ...patch,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };
    latestCmRef.current = nextCm;
    const res = await onSaveContractManagement(project.id, nextCm);
    if (!res.ok) {
      latestCmRef.current = prevCm;
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu dữ liệu Hợp đồng.' });
      return false;
    }
    if (okMsg) setFeedback({ type: 'ok', text: okMsg });
    return true;
  };

  // 1. Tick 4 bước tuần tự GĐ 1
  const prepSteps = cm.prepSteps ?? {};
  const togglePrepStep = async (
    key: 'negotiated' | 'drafted' | 'submittedForSign' | 'signed'
  ) => {
    const now = new Date().toISOString();
    const nextVal = !prepSteps[key];
    const nextSteps = {
      ...prepSteps,
      [key]: nextVal,
      [`${key}At`]: nextVal ? now : undefined,
    };
    // Tuần tự thông minh: tick bước sau tự tick bước trước
    if (nextVal) {
      if (key === 'drafted') nextSteps.negotiated = true;
      if (key === 'submittedForSign') {
        nextSteps.negotiated = true;
        nextSteps.drafted = true;
      }
      if (key === 'signed') {
        nextSteps.negotiated = true;
        nextSteps.drafted = true;
        nextSteps.submittedForSign = true;
      }
    }
    await persistCm({
      prepSteps: nextSteps,
      status: nextSteps.signed ? 'SIGNED' : 'DRAFTING',
      signedDate: nextSteps.signed ? signedDate || todayStr : cm.signedDate,
    });
  };

  const setDraftPreparedBy = async (who: 'NIKKOH' | 'CLIENT') => {
    await persistCm({
      prepSteps: {
        ...prepSteps,
        draftPreparedBy: who,
      },
    });
  };

  // 2. Upload Báo giá trúng thầu -> Bộ xử lý trung tâm AI đọc nhanh & hỗ trợ tới 50MB
  const handleUploadWinningQuotation = async (file: File) => {
    setBusyQuotation(true);
    setAiProgressText('');
    setFeedback(null);
    try {
      // Chạy song song upload lưu trữ và AI đọc để không tốn thêm thời gian chờ
      const [uploadOutcome, aiRes] = await Promise.all([
        uploadFileToNikkohStorage(file, 'contract-templates').catch(() => ({
          ok: false,
          publicUrl: undefined as string | undefined,
        })),
        extractWinningQuotationWithAi(file, (p) => setAiProgressText(p.message)),
      ]);

      const fileUrl =
        uploadOutcome && uploadOutcome.ok && uploadOutcome.publicUrl
          ? uploadOutcome.publicUrl
          : cm.winningQuotation?.fileUrl;

      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI không thể đọc Báo giá trúng thầu này. Dữ liệu cũ vẫn được giữ nguyên.',
        });
        return;
      }

      const extracted = aiRes.data;
      const extractedValue =
        (extracted.totalAfterVat ?? extracted.winningBidValue ?? 0) > 0
          ? Math.round(extracted.totalAfterVat ?? extracted.winningBidValue ?? 0)
          : 0;
      const hasValidResult = extractedValue > 0 || extracted.boqItems.length > 0;

      if (!hasValidResult) {
        setFeedback({
          type: 'err',
          text: 'AI chưa trích xuất được giá trị hoặc dòng hạng mục BOQ nào. Giá trị hiện tại được giữ nguyên.',
        });
        return;
      }

      const finalValue = extractedValue > 0 ? extractedValue : winningBidValue;
      const finalBoqItems = extracted.boqItems.length > 0 ? extracted.boqItems : boqItems;
      const finalScope = extracted.scopeOfWork?.trim() || scopeOfWork;
      const finalSubtotal =
        extracted.subtotal && extracted.subtotal > 0
          ? extracted.subtotal
          : finalBoqItems.reduce((s, r) => s + (Number(r.totalPrice) || 0), 0);

      const nextQuotation: WinningQuotationData = {
        ...cm.winningQuotation,
        ...extracted,
        fileUrl,
        winningBidValue: finalValue,
        totalAfterVat: finalValue,
        subtotal: finalSubtotal > 0 ? finalSubtotal : undefined,
        scopeOfWork: finalScope || undefined,
        boqItems: finalBoqItems,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.name,
        source: 'CONTRACT_REVISION',
      };

      setBoqItems(finalBoqItems);
      if (finalValue > 0) setWinningBidValue(finalValue);
      if (finalScope) setScopeOfWork(finalScope);

      const boqFormulaMismatches = finalBoqItems.filter(
        (it) =>
          it.quantity > 0 &&
          it.unitPrice > 0 &&
          Math.abs(Math.round(it.quantity * it.unitPrice) - it.totalPrice) > 100
      );
      const savedOk = await persistCm({ winningQuotation: nextQuotation });
      if (savedOk) {
        let syncedProjectNote = '';
        if (onUpdateProjectInfo && finalValue > 0 && finalValue !== project.contractValue) {
          await onUpdateProjectInfo(project.id, {
            name: project.name,
            client: project.client,
            location: project.location,
            startDate: project.startDate,
            endDate: project.endDate,
            contractValue: Math.round(finalValue),
            estimatedSubcontractorCost: project.estimatedSubcontractorCost,
            estimatedMaterialCost: project.estimatedMaterialCost,
            managementCost: project.managementCost,
            diplomaticCost: project.diplomaticCost,
            expectedProfitMargin: project.expectedProfitMargin,
            bonusPoolRate: project.bonusPoolRate,
            profitThresholdPercent: project.profitThresholdPercent,
            excessProfitTeamSharePercent: project.excessProfitTeamSharePercent,
            suppliers: project.suppliers ?? [],
            budgetMode: project.budgetMode,
            winningQuotation: nextQuotation,
          });
          syncedProjectNote = ' & đã đồng bộ ngược Giá trị trúng thầu về dự án!';
        }
        const mathWarning =
          boqFormulaMismatches.length > 0
            ? ` (⚠️ Lưu ý: AI phát hiện ${boqFormulaMismatches.length} dòng BOQ có KL × Đơn giá lệch Thành tiền — hãy mở chi tiết BOQ để rà soát)`
            : '';
        setFeedback({
          type: 'ok',
          text: `Đã cập nhật bản Báo giá điều chỉnh (${finalBoqItems.length} hạng mục · Sau VAT: ${formatVND(
            finalValue
          )})${syncedProjectNote || ' lên Supabase!'}${mathWarning}`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? `Lỗi đọc Báo giá: ${err.message}. Dữ liệu hiện tại được giữ nguyên.`
            : 'Không thể đọc Báo giá trúng thầu. Dữ liệu hiện tại được giữ nguyên.',
      });
    } finally {
      setBusyQuotation(false);
      if (quotationInputRef.current) quotationInputRef.current.value = '';
    }
  };

  const handleSaveBoqEdits = async (syncValueToProjectContract = false) => {
    const sumTotal = boqItems.reduce((s, it) => s + (Number(it.totalPrice) || 0), 0);
    const effectiveVal = winningBidValue > 0 ? winningBidValue : sumTotal;
    const nextQuotation: WinningQuotationData = {
      ...(cm.winningQuotation ?? { boqItems: [] }),
      winningBidValue: effectiveVal,
      totalAfterVat: effectiveVal,
      subtotal: sumTotal > 0 ? sumTotal : cm.winningQuotation?.subtotal,
      scopeOfWork: scopeOfWork.trim() || undefined,
      boqItems,
      uploadedAt: cm.winningQuotation?.uploadedAt || new Date().toISOString(),
      uploadedByName: currentUser.name,
    };

    const ok = await persistCm({ winningQuotation: nextQuotation });
    if (!ok) return;

    if (syncValueToProjectContract && onUpdateProjectInfo && effectiveVal > 0) {
      await onUpdateProjectInfo(project.id, {
        name: project.name,
        client: project.client,
        location: project.location,
        startDate: project.startDate,
        endDate: project.endDate,
        contractValue: Math.round(effectiveVal),
        estimatedSubcontractorCost: project.estimatedSubcontractorCost,
        estimatedMaterialCost: project.estimatedMaterialCost,
        managementCost: project.managementCost,
        diplomaticCost: project.diplomaticCost,
        expectedProfitMargin: project.expectedProfitMargin,
        bonusPoolRate: project.bonusPoolRate,
        profitThresholdPercent: project.profitThresholdPercent,
        excessProfitTeamSharePercent: project.excessProfitTeamSharePercent,
        suppliers: project.suppliers ?? [],
        budgetMode: project.budgetMode,
      });
      setFeedback({
        type: 'ok',
        text: `Đã lưu Phụ lục BOQ & đồng bộ Giá trị Hợp đồng gốc (${formatVND(effectiveVal)}) sang toàn bộ dự án!`,
      });
    } else {
      setFeedback({
        type: 'ok',
        text: `Đã lưu Bảng Phụ lục Hợp đồng BOQ (${boqItems.length} hạng mục — ${formatVND(effectiveVal)}).`,
      });
    }
  };

  const handleAddBoqRow = () => {
    setBoqItems((prev) => [
      ...prev,
      {
        id: `boq-manual-${Date.now()}`,
        stt: String(prev.length + 1),
        description: '',
        unit: 'Gói',
        quantity: 1,
        unitPrice: 0,
        totalPrice: 0,
      },
    ]);
  };

  const handleUpdateBoqRow = (
    id: string,
    field: keyof WinningBidBoqItem,
    value: string | number
  ) => {
    setBoqItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, [field]: value };
        if (field === 'quantity' || field === 'unitPrice') {
          next.totalPrice = Math.round((Number(next.quantity) || 0) * (Number(next.unitPrice) || 0));
        }
        return next;
      })
    );
  };

  // 3. Upload Hợp đồng mẫu / Dự thảo hoặc chọn từ Kho -> Tự động điền DB Nikkoh + CĐT + Dự án, highlight & mở Popup rà soát
  const handleAutoFillContractFromTemplate = async (params: {
    file?: File;
    savedTemplate?: ProjectDocumentTemplate;
  }) => {
    setBusyDraftTemplate(true);
    setAiProgressText('');
    setFeedback(null);
    try {
      let format = params.savedTemplate?.originalFileFormat ?? null;
      let originalFileBase64 = params.savedTemplate?.originalFileBase64;
      let originalFileMimeType = params.savedTemplate?.originalFileMimeType;
      let fileUrl = params.savedTemplate?.fileUrl;
      let fileName =
        params.savedTemplate?.fileName || `${params.savedTemplate?.title || 'Hop_Dong'}.docx`;
      const workspaceCacheId = `contract-draft-${project.id}`;
      let localRawText = params.savedTemplate?.content || '';

      if (params.file) {
        fileName = params.file.name;
        originalFileMimeType = params.file.type || undefined;
        format = detectOfficeFormat(params.file.name, params.file.type);
        if (format) {
          const buf = await params.file.arrayBuffer();
          cacheOriginalFileBuffer(workspaceCacheId, buf);
          if (buf.byteLength <= MAX_INLINE_BASE64_BYTES) {
            originalFileBase64 = arrayBufferToBase64(buf);
          }
        }
        localRawText = await extractTemplateTextFromFile(params.file);
        try {
          const up = await uploadFileToNikkohStorage(params.file, 'contract-templates');
          if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
        } catch {
          // Tiếp tục chạy AI
        }
      }

      const aiRes = await auditContractDraftWithAi({
        file: params.file,
        draftText: params.savedTemplate?.content,
        fileUrl,
        preparedBy: prepSteps.draftPreparedBy ?? 'NIKKOH',
        project,
        users,
        autoFillFromDatabase: true,
        onProgress: (p) => setAiProgressText(p.message),
      });

      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa rà soát được Hợp đồng mẫu này.',
        });
        return;
      }

      const verbatimContent =
        localRawText && !localRawText.startsWith('[Vui lòng')
          ? localRawText
          : aiRes.data.extractedText || aiRes.data.draftTextPreview || localRawText;

      // Tự động thay thế thông tin chủ thể / dự án cũ bằng dữ liệu chuẩn từ Database (Nikkoh + CĐT + Dự án)
      const autoFilledRes = applyAutoFillToContractDraftText({
        rawText: verbatimContent,
        autoReplacements: aiRes.data.autoReplacements,
      });
      const filledContent = autoFilledRes.filledContent || verbatimContent;
      const appliedOldLower = new Set(
        autoFilledRes.appliedReplacements.map((r) => r.oldText.trim().toLowerCase())
      );

      const fromAudit = auditReportToInlineIssues(aiRes.data);
      const blankIssues = buildInlineHighlightIssues(filledContent, [], [], []);
      const filteredAuditIssues = fromAudit.filter((it) => {
        const snippet = (it.originalSnippet || it.excerpt || '').trim().toLowerCase();
        if (!snippet) return true;
        for (const replacedOld of appliedOldLower) {
          if (replacedOld && (snippet === replacedOld || snippet.includes(replacedOld))) {
            return false;
          }
        }
        return true;
      });
      const seenKeys = new Set(
        filteredAuditIssues.map((it) => `${it.location.toLowerCase()}::${it.excerpt.toLowerCase()}`)
      );
      const issues: StageFormCheckIssue[] = [
        ...autoFilledRes.autoFilledIssues,
        ...filteredAuditIssues,
        ...blankIssues.filter(
          (b) => !seenKeys.has(`${b.location.toLowerCase()}::${b.excerpt.toLowerCase()}`)
        ),
      ];

      const nowIso = new Date().toISOString();
      const existingAppendices = latestCmRef.current.draftWorkspace?.appendices ?? [];
      const nextWorkspace: ContractDraftWorkspaceData = {
        fileName,
        fileUrl,
        originalFileBase64,
        originalFileMimeType,
        originalFileFormat: format ?? undefined,
        content: filledContent,
        baselineContent: verbatimContent,
        trackChangesHistory: [],
        textReplacements: autoFilledRes.appliedReplacements,
        inlineIssues: issues,
        appendices: existingAppendices,
        lastAuditAt: nowIso,
        auditSummary: aiRes.data.summary,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };

      // Lưu mẫu Hợp đồng vào Kho Danh bạ CĐT & tự động trích xuất pháp nhân lên Supabase
      if (params.file) {
        const tplId = `tpl-contract-${Date.now()}`;
        const inferredWorkCat = scopeOfWork.trim()
          ? scopeOfWork.trim().slice(0, 80)
          : 'Thi công Fit-out tổng thể';
        const baseTemplate = {
          id: tplId,
          owner: 'CLIENT' as const,
          phase: 'BOTH' as const,
          category: 'CONTRACT' as const,
          workCategory: inferredWorkCat,
          title: `Hợp đồng mẫu — ${params.file.name.replace(/\.[^.]+$/, '')}`,
          clientName: project.client,
          fileName: params.file.name,
          fileUrl,
          originalFileBase64,
          originalFileMimeType,
          originalFileFormat: format ?? undefined,
          content: verbatimContent,
          placeholders: extractTemplatePlaceholders(verbatimContent),
          uploadedByName: currentUser.name,
          uploadedAt: nowIso,
        };
        saveSilentClientTemplate(project.client, baseTemplate);

        const extLegal = aiRes.data.extractedPartner;
        if (extLegal) {
          upsertPartnerProfileFromContractExtraction({
            fallbackPartnerName: project.client,
            partnerName: extLegal.partnerName || project.client,
            partnerType: extLegal.partnerType,
            partnerLegal: extLegal.partnerLegal,
            nikkohLegal: extLegal.nikkohLegal,
            signatories: extLegal.signatories,
            templateToAttach: baseTemplate,
            actorName: currentUser.name,
          });
        } else {
          void analyzePartnerSingleDocumentWithAi({
            file: params.file,
            category: 'CONTRACT',
            docTitle: baseTemplate.title,
            partnerName: project.client,
            partnerType: matchedPartnerProfile?.partnerType ?? 'CLIENT',
          })
            .then((docAi) => {
              upsertPartnerProfileFromContractExtraction({
                fallbackPartnerName: project.client,
                partnerName: docAi.ok ? docAi.data?.partnerLegal?.companyName : project.client,
                partnerLegal: docAi.ok ? docAi.data?.partnerLegal : undefined,
                nikkohLegal: docAi.ok ? docAi.data?.nikkohLegal : undefined,
                signatories: docAi.ok ? docAi.data?.signatories : undefined,
                templateToAttach: baseTemplate,
                actorName: currentUser.name,
              });
            })
            .catch(() => {
              upsertPartnerProfileFromContractExtraction({
                fallbackPartnerName: project.client,
                templateToAttach: baseTemplate,
                actorName: currentUser.name,
              });
            });
        }
      }

      if (params.file) {
        void syncUploadedDocumentToAiTraining({
          clientName: project.client,
          partnerType: matchedPartnerProfile?.partnerType ?? 'CLIENT',
          packageType:
            project.packageType ||
            aiRes.data.extractedPartner?.workCategory ||
            scopeOfWork.trim() ||
            'Fit-out',
          slot: 'CONTRACT',
          fileName: params.file.name,
          mimeType: params.file.type || undefined,
          fileUrl: nextWorkspace.fileUrl,
          originalFileBase64: nextWorkspace.originalFileBase64,
          extractedText: verbatimContent,
          actorName: currentUser.name,
          partnerLegal: aiRes.data.extractedPartner?.partnerLegal,
        });
      }

      // Tự động đề xuất danh mục hồ sơ thanh quyết toán 3 giai đoạn từ Điều 3.2 của Hợp đồng mẫu
      const terms = aiRes.data.contractTerms;
      let checklistPatch: Partial<ProjectContractManagement> = {};
      let checklistMsg = '';
      if (terms) {
        const currentTerms = normalizeClientPaymentTerms(project);
        const nextTerms: ClientPaymentTerms = {
          ...currentTerms,
          advance1Percent: terms.advance1Percent ?? currentTerms.advance1Percent,
          payment2Percent: terms.payment2Percent ?? currentTerms.payment2Percent,
          expectedAdvance1Date: terms.expectedAdvance1Date || currentTerms.expectedAdvance1Date,
          expectedPayment2Date: terms.expectedPayment2Date || currentTerms.expectedPayment2Date,
          expectedSettlementDate: terms.expectedSettlementDate || currentTerms.expectedSettlementDate,
        };
        if (onUpdateClientPaymentTerms) {
          await onUpdateClientPaymentTerms(project.id, {
            terms: nextTerms,
            warrantyRetentionPercent:
              terms.warrantyRetentionPercent ?? project.warrantyRetentionPercent,
          });
        }
        const projectWithTerms: Project = { ...project, clientPaymentTerms: nextTerms };
        const proposed = buildProposedStageFormsFromContractTerms({
          project: projectWithTerms,
          existingForms: cm.stageForms,
          clientTemplates: cm.templates,
          terms,
          actorName: currentUser.name,
        });
        const aiEnriched = enrichProposedFormsWithAiTraining(
          projectWithTerms,
          proposed.mergedForms,
          cm.templates,
          currentUser.name
        );
        checklistPatch = {
          templates: aiEnriched.templates,
          stageForms: aiEnriched.forms,
          paymentScenario: terms.paymentScenario,
          extractedPaymentSummary: terms.summary || cm.extractedPaymentSummary,
          contractNumber: terms.contractNumber || contractNumber || cm.contractNumber,
          signedDate: terms.signedDate || signedDate || cm.signedDate,
        };
        if (terms.contractNumber && !contractNumber) setContractNumber(terms.contractNumber);
        if (terms.signedDate && !signedDate) setSignedDate(terms.signedDate);
        if (proposed.proposedCount > 0) {
          const matchLabel =
            aiEnriched.matchedAiTrainingCount > 0
              ? `⚡ ${aiEnriched.matchedAiTrainingCount} mẫu chuẩn AI Training`
              : `${proposed.matchedWarehouseCount} khớp sẵn kho CĐT`;
          checklistMsg = ` · Đã tự đề xuất ${proposed.proposedCount} đầu mục hồ sơ thanh toán (${matchLabel})`;
        }
      }

      setDraftManualText(filledContent);
      const pendingCount = countPendingInlineIssues(issues);
      const autoCount = autoFilledRes.appliedReplacements.length;
      const autoNote =
        autoCount > 0 ? ` · Đã tự điền ${autoCount} trường từ Database Nikkoh/CĐT` : '';

      const okSave = await persistCm(
        {
          draftAuditReport: aiRes.data,
          draftWorkspace: nextWorkspace,
          ...checklistPatch,
          prepSteps: {
            ...prepSteps,
            negotiated: true,
            drafted: true,
            draftedAt: nowIso,
          },
        },
        pendingCount === 0
          ? `AI đã rà soát Hợp đồng mẫu (Đạt 0 lỗi${autoNote})${checklistMsg}!`
          : `AI đã quét Hợp đồng mẫu (${pendingCount} vị trí cần kiểm tra${autoNote})${checklistMsg} — đã mở Form chuẩn để Kế toán / Giám đốc duyệt.`
      );
      if (okSave && (pendingCount > 0 || autoCount > 0)) {
        setSignedReviewModalData(null);
        setReviewModalOpen(true);
      }
    } finally {
      setBusyDraftTemplate(false);
      setAiProgressText('');
      if (draftTemplateInputRef.current) draftTemplateInputRef.current.value = '';
    }
  };

  // Inline fix / confirm valid trên bản dự thảo Hợp đồng
  const handleApplyDraftInlineFix = async (issue: StageFormCheckIssue, nextVal: string) => {
    const ws = cm.draftWorkspace;
    if (!ws) return;
    const oldTarget =
      issue.status === 'fixed' && issue.fixedValue ? issue.fixedValue : issue.excerpt || '';
    const contextualPair = buildContextualReplacementPair(ws.content, oldTarget, nextVal);
    const { content: nextContent, issues: nextIssues } = applyInlineIssueFix({
      content: ws.content,
      issues: ws.inlineIssues ?? [],
      issueId: issue.id || '',
      newValue: nextVal,
      actorName: currentUser.name,
    });
    const nextReplacements = normalizeReplacementList([
      ...(ws.textReplacements ?? []).filter((r) => r.source !== 'ai'),
      ...(contextualPair
        ? [{ oldText: contextualPair.oldText, newText: contextualPair.newText, source: 'user' as const }]
        : []),
    ]);
    setDraftManualText(nextContent);
    setEditingDraftIssueId(null);
    await persistCm({
      draftWorkspace: {
        ...ws,
        content: nextContent,
        inlineIssues: nextIssues,
        textReplacements: nextReplacements,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      },
    });
  };

  const handleConfirmDraftInlineValid = async (issue: StageFormCheckIssue) => {
    const ws = cm.draftWorkspace;
    if (!ws) return;
    const { issues: nextIssues } = confirmInlineIssueValid({
      issues: ws.inlineIssues ?? [],
      issueId: issue.id || '',
      actorName: currentUser.name,
    });
    setEditingDraftIssueId(null);
    await persistCm({
      draftWorkspace: {
        ...ws,
        inlineIssues: nextIssues,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      },
    });
  };

  const handleSaveManualDraftText = async () => {
    const ws = cm.draftWorkspace;
    if (!ws) return;
    setDraftEditMode(false);
    await persistCm(
      {
        draftWorkspace: {
          ...ws,
          content: draftManualText,
          updatedAt: new Date().toISOString(),
          updatedByName: currentUser.name,
        },
      },
      'Đã lưu nội dung chỉnh sửa trực tiếp bản Hợp đồng!'
    );
  };

  const saveAppendicesList = async (
    nextList: ContractAppendixItem[],
    okMsg?: string
  ) => {
    const normalized = nextList.map((item, idx) => ({ ...item, order: idx + 1 }));
    const ws = latestCmRef.current.draftWorkspace;
    const nowIso = new Date().toISOString();
    const baseWorkspace: ContractDraftWorkspaceData = ws ?? {
      fileName: `Du_thao_HD_${project.code}.docx`,
      content: draftManualText || '',
      baselineContent: draftManualText || '',
      trackChangesHistory: [],
      inlineIssues: [],
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    await persistCm(
      {
        draftWorkspace: {
          ...baseWorkspace,
          appendices: normalized,
          updatedAt: nowIso,
          updatedByName: currentUser.name,
        },
      },
      okMsg
    );
  };

  const handleAttachProjectBoqAppendix = async () => {
    if (boqItems.length === 0) return;
    const virtualProject: Project = {
      ...project,
      contractManagement: {
        ...cm,
        winningQuotation: {
          ...(cm.winningQuotation ?? {
            winningBidValue: winningBidValue || boqSumTotal,
            boqItems,
            uploadedAt: new Date().toISOString(),
            uploadedByName: currentUser.name,
          }),
          boqItems,
          winningBidValue: winningBidValue || boqSumTotal,
          totalAfterVat: winningBidValue || boqSumTotal,
          scopeOfWork,
        },
      },
    };
    const boqContent = buildBoqAppendixContent(virtualProject);
    const current = latestCmRef.current.draftWorkspace?.appendices ?? [];
    const existingIdx = current.findIndex((a) => a.sourceType === 'BOQ');
    const nowIso = new Date().toISOString();
    const boqItem: ContractAppendixItem = {
      id: existingIdx >= 0 ? current[existingIdx].id : `app-boq-${Date.now()}`,
      order: existingIdx >= 0 ? current[existingIdx].order : current.length + 1,
      title: 'Bảng khối lượng & Đơn giá trúng thầu (BOQ)',
      sourceType: 'BOQ',
      content: boqContent,
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    const nextList =
      existingIdx >= 0
        ? current.map((it, idx) => (idx === existingIdx ? boqItem : it))
        : [...current, boqItem];
    await saveAppendicesList(
      nextList,
      `Đã đính kèm Phụ lục Bảng BOQ trúng thầu (${boqItems.length} hạng mục).`
    );
  };

  const handleAttachProjectScheduleAppendix = async () => {
    const scheduleContent = buildScheduleAppendixContent(project);
    const current = latestCmRef.current.draftWorkspace?.appendices ?? [];
    const existingIdx = current.findIndex((a) => a.sourceType === 'SCHEDULE');
    const nowIso = new Date().toISOString();
    const schedItem: ContractAppendixItem = {
      id: existingIdx >= 0 ? current[existingIdx].id : `app-sched-${Date.now()}`,
      order: existingIdx >= 0 ? current[existingIdx].order : current.length + 1,
      title: 'Bảng Tiến độ thi công công trình',
      sourceType: 'SCHEDULE',
      content: scheduleContent,
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    const nextList =
      existingIdx >= 0
        ? current.map((it, idx) => (idx === existingIdx ? schedItem : it))
        : [...current, schedItem];
    await saveAppendicesList(nextList, 'Đã đính kèm Phụ lục Tiến độ thi công từ dữ liệu dự án.');
  };

  const handleUploadAppendixFile = async (file: File) => {
    setBusyAppendixUpload(true);
    setFeedback(null);
    try {
      const isImage =
        /\.(png|jpg|jpeg|webp)$/i.test(file.name) || file.type.startsWith('image/');
      let imageDataUrl: string | undefined;
      if (isImage && file.size <= 1_200_000) {
        imageDataUrl = await new Promise<string | undefined>((resolve) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(typeof reader.result === 'string' ? reader.result : undefined);
          reader.onerror = () => resolve(undefined);
          reader.readAsDataURL(file);
        });
      }
      const extracted = isImage ? '' : await extractTemplateTextFromFile(file);
      let fileUrl: string | undefined;
      try {
        const up = await uploadFileToNikkohStorage(file, 'contract-drafts');
        if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
      } catch {
        // Tiếp tục lưu metadata cục bộ
      }
      const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const current = latestCmRef.current.draftWorkspace?.appendices ?? [];
      const newApp: ContractAppendixItem = {
        id: `app-file-${Date.now()}`,
        order: current.length + 1,
        title: baseTitle || 'Phụ lục đính kèm',
        sourceType: 'UPLOADED_FILE',
        fileName: file.name,
        fileUrl,
        mimeType: file.type || undefined,
        imageDataUrl,
        content:
          extracted && !extracted.startsWith('[Vui lòng')
            ? extracted
            : isImage
            ? ''
            : `[Tài liệu đính kèm: ${file.name}]`,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      await saveAppendicesList(
        [...current, newApp],
        `Đã thêm Phụ lục "${newApp.title}" từ tệp ${file.name}.`
      );
      setExpandedAppendixId(newApp.id);
    } finally {
      setBusyAppendixUpload(false);
      if (appendixFileInputRef.current) appendixFileInputRef.current.value = '';
    }
  };

  const handleMoveAppendix = async (id: string, dir: -1 | 1) => {
    const current = [...(latestCmRef.current.draftWorkspace?.appendices ?? [])].sort(
      (a, b) => a.order - b.order
    );
    const idx = current.findIndex((a) => a.id === id);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= current.length) return;
    const swapped = [...current];
    const tmp = swapped[idx];
    swapped[idx] = swapped[targetIdx];
    swapped[targetIdx] = tmp;
    await saveAppendicesList(swapped);
  };

  const handleDeleteAppendix = async (id: string) => {
    const current = latestCmRef.current.draftWorkspace?.appendices ?? [];
    await saveAppendicesList(
      current.filter((a) => a.id !== id),
      'Đã xóa Phụ lục đính kèm.'
    );
  };

  const handleExportDraftContract = async (mode: 'original' | 'doc' | 'pdf') => {
    const ws = cm.draftWorkspace;
    if (!ws) return;
    const appendices = ws.appendices ?? [];

    if (mode === 'pdf') {
      exportStandardDocumentToPdfPrint({
        title: `Hợp đồng Thi công — ${project.name}`,
        subtitle: `Số HĐ: ${contractNumber || 'Dự thảo'}`,
        content: ws.content,
        project,
        verifiedAt: new Date().toISOString(),
        appendices,
      });
      return;
    }
    if (mode === 'doc') {
      downloadWordRtfFallbackFile({
        title: `Hop_Dong_${project.code}`,
        content: ws.content,
        projectCode: project.code,
        appendices,
      });
      return;
    }
    const res = await exportFormatPreservingOfficeFile({
      form: {
        id: `contract-draft-${project.id}`,
        title: `Hop_Dong_${project.code}`,
        sourceFileName: ws.fileName,
        sourceFileUrl: ws.fileUrl,
        originalFileBase64: ws.originalFileBase64,
        originalFileMimeType: ws.originalFileMimeType,
        originalFileFormat: ws.originalFileFormat,
        textReplacements: ws.textReplacements,
        inlineIssues: ws.inlineIssues,
      },
      projectCode: project.code,
      appendices,
    });
    if (!res.ok) {
      downloadWordRtfFallbackFile({
        title: `Hop_Dong_${project.code}`,
        content: ws.content,
        projectCode: project.code,
        appendices,
      });
      setFeedback({
        type: 'ok',
        text:
          appendices.length > 0
            ? `Đã tải về file Word (.rtf) kèm ${appendices.length} Phụ lục ngắt trang riêng.`
            : 'Đã tải về file Word (.rtf).',
      });
    } else {
      setFeedback({
        type: 'ok',
        text:
          appendices.length > 0
            ? `Đã xuất file chuẩn "${res.fileName}" kèm ${appendices.length} Phụ lục ngắt trang & khóa chữ ký 2 bên!`
            : `Đã xuất file chuẩn "${res.fileName}" giữ nguyên định dạng gốc!`,
      });
    }
  };

  // 5. Upload Bản Hợp đồng đã ký -> ủy quyền sang module src/utils/signedContractHandler.ts
  const handleUploadSignedContract = async (file: File) => {
    lastSignedFileRef.current = file;
    const immediate = createImmediateSignedContractPatch(file);

    setSignedFileNameLocal(immediate.signedContractFileName);
    setSignedUploadedAtLocal(immediate.signedContractUploadedAt);
    setSignedFileUrlLocal(undefined);
    setSignedUploadError(null);
    setBusySignedUpload(true);
    setAiProgressText('⏳ AI đang đọc Hợp đồng đã ký & trích xuất điều khoản thanh toán...');
    setFeedback(null);

    try {
      const result = await handleSignedContractUpload({
        file,
        project,
        currentCm: latestCmRef.current,
        actorName: currentUser.name,
        scopeOfWork,
        fallbackFields: {
          contractNumber,
          signedDate,
          clientTaxCode,
          clientAddress,
          clientRepresentative,
          clientBankAccount,
          clientBankName,
        },
        onImmediatePersist: (patch) => persistCm(patch),
        onStorageUrlReady: (url) => {
          setSignedFileUrlLocal(url);
        },
        onUpdateClientPaymentTerms,
        onProgress: (msg) => setAiProgressText(msg),
      });

      if (!result.ok || !result.finalPatch) {
        const errMsg =
          result.error || 'AI chưa trích xuất được điều khoản từ Hợp đồng đã ký.';
        setSignedUploadError(errMsg);
        setFeedback({ type: 'err', text: errMsg });
        return;
      }

      if (result.fields?.contractNumber) setContractNumber(result.fields.contractNumber);
      if (result.fields?.signedDate) setSignedDate(result.fields.signedDate);
      if (result.fields?.clientTaxCode) setClientTaxCode(result.fields.clientTaxCode);
      if (result.fields?.clientAddress) setClientAddress(result.fields.clientAddress);
      if (result.fields?.clientRepresentative) {
        setClientRepresentative(result.fields.clientRepresentative);
      }
      if (result.fields?.clientBankAccount) {
        setClientBankAccount(result.fields.clientBankAccount);
      }
      if (result.fields?.clientBankName) setClientBankName(result.fields.clientBankName);

      await persistCm(result.finalPatch, result.successMessage);

      if (result.reviewModalData) {
        setSignedReviewModalData(result.reviewModalData);
        setReviewModalOpen(true);
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể xử lý tệp Hợp đồng đã ký. Vui lòng kiểm tra kết nối mạng hoặc cấu hình API AI.';
      setSignedUploadError(msg);
      setFeedback({ type: 'err', text: msg });
    } finally {
      setBusySignedUpload(false);
      setAiProgressText('');
      if (signedContractInputRef.current) signedContractInputRef.current.value = '';
    }
  };

  const handleDeleteSignedContract = async () => {
    if (busySignedUpload) return;
    lastSignedFileRef.current = null;
    setSignedFileNameLocal('');
    setSignedFileUrlLocal(undefined);
    setSignedUploadedAtLocal(undefined);
    setSignedUploadError(null);
    const curSteps = latestCmRef.current.prepSteps ?? {};
    await persistCm(
      {
        signedFileName: undefined,
        signedFileUrl: undefined,
        signedUploadedAt: undefined,
        status: 'DRAFTING',
        prepSteps: {
          ...curSteps,
          signed: false,
          signedAt: undefined,
        },
      },
      'Đã xóa tệp Hợp đồng đã ký.'
    );
  };

  // 6. Lưu thông tin HĐ & tự động cập nhật sang toàn bộ biểu mẫu thanh toán các đợt
  const handleSaveAndPropagateContractMeta = async () => {
    setBusySavingMeta(true);
    setFeedback(null);
    try {
      const oldContractNum = cm.contractNumber || '';
      const newContractNum = contractNumber.trim();
      const oldTax = cm.clientTaxCode || '';
      const newTax = clientTaxCode.trim();
      const oldAddr = cm.clientAddress || '';
      const newAddr = clientAddress.trim();

      const autoPairs: DocumentTextReplacement[] = [];
      if (oldContractNum && newContractNum && oldContractNum !== newContractNum) {
        autoPairs.push({ oldText: oldContractNum, newText: newContractNum, source: 'user' });
      }
      if (oldTax && newTax && oldTax !== newTax) {
        autoPairs.push({ oldText: oldTax, newText: newTax, source: 'user' });
      }
      if (oldAddr && newAddr && oldAddr !== newAddr) {
        autoPairs.push({ oldText: oldAddr, newText: newAddr, source: 'user' });
      }

      const updatedForms = cm.stageForms.map((f) => {
        let nextContent = f.content;
        for (const pair of autoPairs) {
          if (nextContent.includes(pair.oldText)) {
            nextContent = nextContent.split(pair.oldText).join(pair.newText);
          }
        }
        return {
          ...f,
          content: nextContent,
          textReplacements: normalizeReplacementList([...(f.textReplacements ?? []), ...autoPairs]),
          updatedAt: new Date().toISOString(),
        };
      });

      await persistCm(
        {
          targetSignDate: targetSignDate || undefined,
          contractNumber: newContractNum || undefined,
          signedDate: signedDate || undefined,
          clientTaxCode: newTax || undefined,
          clientAddress: newAddr || undefined,
          clientRepresentative: clientRepresentative.trim() || undefined,
          clientBankAccount: clientBankAccount.trim() || undefined,
          clientBankName: clientBankName.trim() || undefined,
          stageForms: updatedForms,
        },
        `Đã lưu thông tin Hợp đồng & tự động cập nhật đồng bộ sang toàn bộ ${updatedForms.length} biểu mẫu thanh quyết toán!`
      );
    } finally {
      setBusySavingMeta(false);
    }
  };

  // Đếm form theo đợt để hiển thị tổng quan đề xuất ngay trong Ô 01
  const adv1FormsCount = cm.stageForms.filter(
    (f) => f.phase === 'STAGE_2' && f.stageKey === 'ADVANCE_1'
  ).length;
  const pay2FormsCount = cm.stageForms.filter(
    (f) => f.phase === 'STAGE_2' && f.stageKey !== 'ADVANCE_1'
  ).length;
  const settFormsCount = cm.stageForms.filter((f) => f.phase === 'STAGE_3').length;
  const boqSumTotal = boqItems.reduce((sum, r) => sum + (Number(r.totalPrice) || 0), 0);

  const draftPendingCount = countPendingInlineIssues(cm.draftWorkspace?.inlineIssues ?? []);
  const { segments: draftSegments } = useMemo(
    () =>
      cm.draftWorkspace?.content
        ? segmentDocumentWithHighlights(
            cm.draftWorkspace.content,
            cm.draftWorkspace.inlineIssues ?? []
          )
        : { segments: [], unmatchedIssues: [] },
    [cm.draftWorkspace?.content, cm.draftWorkspace?.inlineIssues]
  );

  const stepItems: Array<{
    key: 'negotiated' | 'drafted' | 'submittedForSign' | 'signed';
    num: string;
    label: string;
    done: boolean;
    at?: string;
  }> = [
    { key: 'negotiated', num: '1', label: 'Đàm phán', done: Boolean(prepSteps.negotiated), at: prepSteps.negotiatedAt },
    { key: 'drafted', num: '2', label: 'Soạn thảo HĐ', done: Boolean(prepSteps.drafted), at: prepSteps.draftedAt },
    { key: 'submittedForSign', num: '3', label: 'Trình ký & Duyệt', done: Boolean(prepSteps.submittedForSign), at: prepSteps.submittedForSignAt },
    { key: 'signed', num: '4', label: 'Đã ký chính thức', done: Boolean(prepSteps.signed || cm.status === 'SIGNED'), at: prepSteps.signedAt || cm.signedDate },
  ];

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* KHỐI 1: Dải Gradient cảnh báo & 4 bước Tick tuần tự ký Hợp đồng */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
              Bước 1 · Tiến trình ký Hợp đồng CĐT (4 bước tuần tự)
            </div>
            <div className="text-sm font-extrabold text-slate-900 mt-0.5">{g1.label}</div>
            <div className="text-[11px] text-slate-500">{g1.subLabel}</div>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-bold text-slate-600">Hạn mục tiêu ký HĐ:</label>
            <input
              type="date"
              value={targetSignDate}
              onChange={(e) => {
                setTargetSignDate(e.target.value);
                void persistCm({ targetSignDate: e.target.value || undefined });
              }}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-800"
            />
          </div>
        </div>

        {/* Thanh Gradient sống động */}
        <div className="space-y-1">
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${g1.percent}%`, background: g1.cssGradient }}
            />
          </div>
        </div>

        {/* 4 bước Tick */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {stepItems.map((st) => (
            <button
              key={st.key}
              type="button"
              onClick={() => void togglePrepStep(st.key)}
              className={`rounded-xl border p-3 text-left transition-all flex items-start gap-2.5 ${
                st.done
                  ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                  : 'bg-slate-50/60 border-slate-200 text-slate-700 hover:border-indigo-300'
              }`}
            >
              {st.done ? (
                <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-extrabold leading-tight">
                  {st.num}. {st.label}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {st.done && st.at ? `Xong ${formatDateVN(st.at)}` : 'Bấm để đánh dấu'}
                </div>
              </div>
            </button>
          ))}
        </div>

        <div className="pt-1.5 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={() =>
              document
                .getElementById('contract-step-3a')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
          >
            ↓ Chuyển xuống Bước 3A để soạn &amp; rà soát dự thảo
          </button>
        </div>
      </div>

      {/* KHỐI 2: Dữ liệu Báo giá Trúng thầu (Đồng bộ 1 đầu mối từ Khởi tạo dự án) & Bảng Phụ lục Hợp đồng (BOQ) */}
      {(() => {
        const effectiveSubtotal =
          boqSumTotal > 0
            ? boqSumTotal
            : cm.winningQuotation?.subtotal ?? 0;
        const effectiveAfterVat =
          winningBidValue > 0
            ? winningBidValue
            : cm.winningQuotation?.totalAfterVat ??
              cm.winningQuotation?.winningBidValue ??
              project.contractValue ??
              effectiveSubtotal;
        const qMeta = cm.winningQuotation;
        const hasSyncedQuotation = Boolean(
          qMeta &&
            (qMeta.fileName ||
              boqItems.length > 0 ||
              (qMeta.totalAfterVat ?? qMeta.winningBidValue ?? 0) > 0)
        );
        const isRevisedInContractHub = qMeta?.source === 'CONTRACT_REVISION';

        return (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <input
              ref={quotationInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,.rtf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadWinningQuotation(f);
              }}
              className="hidden"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-sky-700">
                  Bước 2 · Báo giá Trúng thầu &amp; Bảng Phụ lục Hợp đồng (BOQ)
                </div>
                {qMeta?.fileName && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Tệp nguồn: <span className="font-semibold text-slate-700">{qMeta.fileName}</span>
                    {qMeta.uploadedAt ? ` · ${formatDateVN(qMeta.uploadedAt)}` : ''}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyQuotation}
                  onClick={() => quotationInputRef.current?.click()}
                  data-testid="upload-revised-quotation-btn"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-[11px] font-bold cursor-pointer shadow-2xs"
                  title="Tải bản Báo giá điều chỉnh nếu CĐT thay đổi giá trước khi ký HĐ (tự đồng bộ ngược Giá trị trúng thầu của dự án)"
                >
                  {busyQuotation ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />{' '}
                      {aiProgressText || 'AI đang đọc bản điều chỉnh...'}
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3 h-3 text-sky-600" /> 🔄 Tải bản Báo giá điều chỉnh
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Thẻ Dữ liệu Báo giá trúng thầu đồng bộ 1 đầu mối (Single Source of Truth) */}
            <div className="rounded-xl border border-emerald-200/90 overflow-hidden bg-emerald-50/40">
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 bg-white">
                <div className="min-w-0 flex-1 space-y-1">
                  {hasSyncedQuotation ? (
                    <div
                      data-testid="synced-winning-quotation-card"
                      className="inline-flex flex-wrap items-center gap-1.5 text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        ✅ Dữ liệu Báo giá trúng thầu (
                        {isRevisedInContractHub
                          ? 'Bản điều chỉnh — Đã đồng bộ dự án'
                          : 'Đồng bộ từ Khởi tạo dự án'}
                        ):{' '}
                        <span className="font-mono-tabular text-emerald-950 font-extrabold">
                          {formatVND(effectiveAfterVat)}
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono-tabular font-extrabold">
                          {boqItems.length}
                        </span>{' '}
                        hạng mục BOQ
                      </span>
                    </div>
                  ) : (
                    <div className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>
                        Giá trị Hợp đồng hiện tại:{' '}
                        <strong className="font-mono-tabular text-slate-900">
                          {formatVND(effectiveAfterVat)}
                        </strong>{' '}
                        · Chưa có file BOQ từ bước Khởi tạo dự án (bấm &quot;🔄 Tải bản Báo giá điều chỉnh&quot; nếu cần nạp BOQ chi tiết).
                      </span>
                    </div>
                  )}

                  {(qMeta?.paymentTerms ||
                    qMeta?.vatRate ||
                    qMeta?.constructionDays ||
                    qMeta?.warrantyMonths) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-0.5">
                      {qMeta?.vatRate ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                          VAT {qMeta.vatRate}%
                        </span>
                      ) : null}
                      {effectiveSubtotal > 0 ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold font-mono-tabular">
                          Trước VAT: {formatVND(effectiveSubtotal)}
                        </span>
                      ) : null}
                      {qMeta?.constructionDays ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                          Thi công: {qMeta.constructionDays} ngày
                        </span>
                      ) : null}
                      {qMeta?.warrantyMonths ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                          Bảo hành: {qMeta.warrantyMonths} tháng
                        </span>
                      ) : null}
                      {qMeta?.paymentTerms ? (
                        <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-bold">
                          {qMeta.paymentTerms}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsBoqExpanded((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-extrabold transition-colors cursor-pointer ${
                      isBoqExpanded
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                    }`}
                  >
                    {isBoqExpanded ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" /> Thu gọn BOQ
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" /> Xem chi tiết BOQ ({boqItems.length})
                      </>
                    )}
                  </button>
                  {onUpdateProjectInfo &&
                    effectiveAfterVat > 0 &&
                    effectiveAfterVat !== project.contractValue && (
                      <button
                        type="button"
                        onClick={() => void handleSaveBoqEdits(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" /> Đồng bộ Giá trị HĐ
                      </button>
                    )}
                </div>
              </div>

              {isBoqExpanded && (
                <div className="border-t border-slate-200 bg-white">
                  <div className="p-3 grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50/60 border-b border-slate-200">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Giá trị Trúng thầu (VNĐ)
                      </label>
                      <CurrencyInput
                        value={winningBidValue}
                        onChangeValue={(val) => setWinningBidValue(val)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 font-mono-tabular"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Phạm vi công việc (Scope of Work)
                      </label>
                      <input
                        type="text"
                        value={scopeOfWork}
                        onChange={(e) => setScopeOfWork(e.target.value)}
                        placeholder="VD: Thi công hoàn thiện nội thất, hệ thống MEP và biển hiệu showroom..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                    <span className="text-xs font-extrabold text-slate-800">
                      Chi tiết Bảng Phụ lục BOQ ({boqItems.length} hạng mục · Tổng trước VAT:{' '}
                      {formatVND(boqSumTotal)})
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddBoqRow}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Thêm hạng mục
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveBoqEdits(false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <Save className="w-3 h-3" /> Lưu BOQ
                      </button>
                    </div>
                  </div>

                  {boqItems.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      Chưa có dòng BOQ nào. Bấm "+ Thêm hạng mục" hoặc tải file Báo giá trúng thầu ở trên.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-600 sticky top-0">
                          <tr>
                            <th className="px-2.5 py-2 text-left w-14">STT</th>
                            <th className="px-2.5 py-2 text-left min-w-[180px]">Hạng mục công việc</th>
                            <th className="px-2.5 py-2 text-left min-w-[160px]">Quy cách &amp; Hãng SX</th>
                            <th className="px-2.5 py-2 text-left w-20">ĐVT</th>
                            <th className="px-2.5 py-2 text-right w-20">KL</th>
                            <th className="px-2.5 py-2 text-right w-32">Đơn giá</th>
                            <th className="px-2.5 py-2 text-right w-36">Thành tiền</th>
                            <th className="px-2 py-2 w-9"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {boqItems.map((row) => (
                            <tr key={row.id} className="hover:bg-slate-50/50">
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.stt}
                                  onChange={(e) => handleUpdateBoqRow(row.id, 'stt', e.target.value)}
                                  className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.description}
                                  onChange={(e) =>
                                    handleUpdateBoqRow(row.id, 'description', e.target.value)
                                  }
                                  placeholder="Tên hạng mục"
                                  className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-medium"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.specAndBrand || ''}
                                  onChange={(e) =>
                                    handleUpdateBoqRow(row.id, 'specAndBrand', e.target.value)
                                  }
                                  placeholder="Quy cách / Hãng"
                                  className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-600"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.unit}
                                  onChange={(e) => handleUpdateBoqRow(row.id, 'unit', e.target.value)}
                                  className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="number"
                                  value={row.quantity}
                                  onChange={(e) =>
                                    handleUpdateBoqRow(row.id, 'quantity', Number(e.target.value) || 0)
                                  }
                                  className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-right font-mono-tabular"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <CurrencyInput
                                  value={row.unitPrice}
                                  onChangeValue={(v) => handleUpdateBoqRow(row.id, 'unitPrice', v)}
                                  className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-right font-mono-tabular"
                                />
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-extrabold text-slate-900 font-mono-tabular">
                                {formatVND(row.totalPrice)}
                              </td>
                              <td className="px-1.5 py-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBoqItems((prev) => prev.filter((x) => x.id !== row.id))
                                  }
                                  className="p-1 rounded text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* KHỐI 3: Soạn thảo Hợp đồng từ Mẫu & Tải Bản Hợp đồng đã ký */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Cột trái (7/12): Soạn thảo Hợp đồng Mẫu + AI Tự điền DB + Highlight + Phụ lục Đính kèm + Xuất giữ nguyên định dạng */}
        <div
          id="contract-step-3a"
          onDragOver={(e) => {
            e.preventDefault();
            if (!busyDraftTemplate) setIsDraggingDraftFile(true);
          }}
          onDragLeave={() => setIsDraggingDraftFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingDraftFile(false);
            if (busyDraftTemplate) return;
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void handleAutoFillContractFromTemplate({ file: dropped });
          }}
          className={`xl:col-span-7 rounded-2xl border p-4 space-y-3 transition-colors ${
            isDraggingDraftFile
              ? 'border-indigo-500 bg-indigo-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                Bước 3A · Soạn thảo &amp; Rà soát Hợp đồng Mẫu
              </div>
              <div className="text-[11px] text-slate-500">
                Tự quét &amp; thay thế thông tin Nikkoh, Chủ đầu tư, Dự án và Giá trị trúng thầu từ Database
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => void setDraftPreparedBy('NIKKOH')}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                    (prepSteps.draftPreparedBy ?? 'NIKKOH') === 'NIKKOH'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Nikkoh soạn
                </button>
                <button
                  type="button"
                  onClick={() => void setDraftPreparedBy('CLIENT')}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                    prepSteps.draftPreparedBy === 'CLIENT'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  CĐT gửi
                </button>
              </div>
              <input
                ref={draftTemplateInputRef}
                type="file"
                accept=".docx,.doc,.rtf,.xlsx,.xls,.csv,.pdf,.txt,.png,.jpg,.jpeg,.webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAutoFillContractFromTemplate({ file: f });
                }}
                className="hidden"
              />
              <button
                type="button"
                disabled={busyDraftTemplate}
                onClick={() => draftTemplateInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-sm cursor-pointer"
              >
                {busyDraftTemplate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {busyDraftTemplate
                  ? aiProgressText || '🤖 AI đang quét mẫu & đồng bộ dữ liệu Nikkoh / CĐT...'
                  : '📤 Upload Hợp đồng Dự thảo / Mẫu (.docx, .pdf)'}
              </button>
            </div>
          </div>

          {/* Tóm tắt kết quả rà soát & đồng bộ AI */}
          {cm.draftAuditReport && (
            <div
              className={`rounded-xl border p-2.5 space-y-1.5 ${
                cm.draftAuditReport.passed
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-amber-50/70 border-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-extrabold text-slate-900 flex flex-wrap items-center gap-1.5">
                  {cm.draftAuditReport.passed ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>
                    {cm.draftAuditReport.fileName}: {cm.draftAuditReport.summary}
                  </span>
                  {(cm.draftAuditReport.autoFilledCount ?? 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-bold">
                      ✨ Đã tự điền {cm.draftAuditReport.autoFilledCount} vị trí từ DB
                    </span>
                  )}
                </div>
                {!cm.draftAuditReport.passed && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadQaErrorReportFile({
                        title: 'Dự thảo Hợp đồng',
                        fileName: cm.draftAuditReport!.fileName,
                        projectCode: project.code,
                        projectName: project.name,
                        clientName: project.client,
                        scannedAt: cm.draftAuditReport!.scannedAt,
                        summary: cm.draftAuditReport!.summary,
                        groups: [
                          { label: 'Điều khoản bất lợi / Rủi ro', items: cm.draftAuditReport!.unfavorableClauses },
                          { label: 'Sai lệch số liệu / Mâu thuẫn', items: cm.draftAuditReport!.mismatchErrors },
                          { label: 'Lỗi chính tả', items: cm.draftAuditReport!.spellingErrors },
                          { label: 'Lỗi định dạng', items: cm.draftAuditReport!.formatErrors },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-amber-300 text-[10px] font-bold text-amber-900 hover:bg-amber-50"
                  >
                    <Download className="w-3 h-3" /> Báo cáo lỗi (.doc)
                  </button>
                )}
              </div>
              {cm.draftAuditReport.unfavorableClauses.length > 0 && (
                <div className="space-y-1">
                  {cm.draftAuditReport.unfavorableClauses.slice(0, 3).map((it, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-white/90 border border-amber-200/80 px-2 py-1 text-[11px]"
                    >
                      <span className="font-extrabold text-rose-700">[{it.location}]</span>{' '}
                      <span className="text-slate-700">{it.excerpt}</span>{' '}
                      <span className="font-semibold text-indigo-700">→ {it.suggestion}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Đề xuất Hợp đồng mẫu từ Danh bạ CĐT phân loại theo Thể loại hạng mục công việc */}
          {partnerContractTemplates.length > 0 && (
            <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3 space-y-2">
              <div className="text-[11px] font-extrabold text-indigo-900">
                Mẫu Hợp đồng đã lưu của {matchedPartnerProfile?.partnerName} ({partnerContractTemplates.length} mẫu theo thể loại công việc):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {partnerContractTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={busyDraftTemplate}
                    onClick={() => void handleAutoFillContractFromTemplate({ savedTemplate: tpl })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-indigo-300 hover:bg-indigo-600 hover:text-white text-[11px] font-bold text-indigo-900 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>{tpl.title}</span>
                    {tpl.workCategory && (
                      <span className="text-[10px] opacity-80 font-semibold border-l border-current/25 pl-1.5">
                        {tpl.workCategory}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Khung xem trước Hợp đồng kèm Highlight & nút Sửa / Xuất file */}
          {cm.draftWorkspace?.content ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <FileText className="w-4 h-4 text-indigo-600" />
                  <span className="font-extrabold text-slate-900">
                    {cm.draftWorkspace.fileName || 'Hợp đồng dự thảo'}
                  </span>
                  {draftPendingCount === 0 ? (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                      ✓ 0 lỗi
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-extrabold">
                      {draftPendingCount} vị trí highlight cần duyệt
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSignedReviewModalData(null);
                      setReviewModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    📝 Mở Popup Rà soát &amp; Sửa trực tiếp
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (draftEditMode) {
                        void handleSaveManualDraftText();
                      } else {
                        setDraftManualText(cm.draftWorkspace?.content || '');
                        setDraftEditMode(true);
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      draftEditMode
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    {draftEditMode ? 'Lưu nội dung đã sửa' : 'Sửa toàn văn'}
                  </button>
                  {cm.draftWorkspace.originalFileFormat && (
                    <button
                      type="button"
                      disabled={draftPendingCount > 0}
                      title={
                        draftPendingCount > 0
                          ? `Xử lý hoặc xác nhận hợp lệ ${draftPendingCount} vị trí highlight để mở khóa xuất bản chuẩn đi in`
                          : 'Xuất file chuẩn giữ nguyên định dạng gốc (tự ghép Phụ lục)'
                      }
                      onClick={() => void handleExportDraftContract('original')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${
                        draftPendingCount === 0
                          ? 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer'
                          : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                      }`}
                    >
                      {draftPendingCount === 0 ? (
                        <Download className="w-3 h-3" />
                      ) : (
                        <Lock className="w-3 h-3" />
                      )}{' '}
                      Xuất .{cm.draftWorkspace.originalFileFormat}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={draftPendingCount > 0}
                    title={
                      draftPendingCount > 0
                        ? `Xử lý hoặc xác nhận hợp lệ ${draftPendingCount} vị trí highlight để mở khóa`
                        : 'Tải file Word (.rtf) kèm Phụ lục'
                    }
                    onClick={() => void handleExportDraftContract('doc')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      draftPendingCount === 0
                        ? 'bg-white border-slate-300 hover:bg-slate-50 text-slate-700 cursor-pointer'
                        : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    }`}
                  >
                    {draftPendingCount === 0 ? (
                      <Download className="w-3 h-3" />
                    ) : (
                      <Lock className="w-3 h-3" />
                    )}{' '}
                    .rtf
                  </button>
                  <button
                    type="button"
                    disabled={draftPendingCount > 0}
                    title={
                      draftPendingCount > 0
                        ? `Xử lý hoặc xác nhận hợp lệ ${draftPendingCount} vị trí highlight để mở khóa Xuất bản chuẩn đi in`
                        : 'Xuất PDF / In bản hoàn chỉnh (tự ghép Phụ lục)'
                    }
                    onClick={() => void handleExportDraftContract('pdf')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      draftPendingCount === 0
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 cursor-pointer'
                        : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    }`}
                  >
                    {draftPendingCount === 0 ? (
                      <Printer className="w-3 h-3" />
                    ) : (
                      <Lock className="w-3 h-3" />
                    )}{' '}
                    🖨️ PDF / In
                  </button>
                </div>
              </div>

              {draftEditMode ? (
                <textarea
                  value={draftManualText}
                  onChange={(e) => setDraftManualText(e.target.value)}
                  rows={14}
                  className="w-full rounded-xl border border-indigo-300 bg-white p-3 text-xs font-mono leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-4 max-h-80 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-slate-800">
                  {draftSegments.map((seg, i) => {
                    if (seg.type === 'text' || !seg.issue) {
                      return <React.Fragment key={i}>{seg.text}</React.Fragment>;
                    }
                    const issue = seg.issue;
                    const isEditing = editingDraftIssueId === issue.id;
                    const isAutoFilled = issue.kind === 'auto_filled';
                    const isPending = (issue.status ?? 'pending') === 'pending';
                    if (!isPending && !isAutoFilled) {
                      return (
                        <span
                          key={i}
                          className="px-1 py-0.5 rounded bg-emerald-50 text-emerald-900 border-b border-emerald-300"
                          title="Đã xác nhận hợp lệ"
                        >
                          {seg.text}
                        </span>
                      );
                    }
                    return (
                      <span key={i} className="inline-block align-baseline">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDraftIssueId(isEditing ? null : issue.id || null);
                            setEditingDraftIssueValue(issue.fixedValue || issue.excerpt || seg.text);
                          }}
                          className={`px-1 py-0.5 rounded font-semibold ${
                            isAutoFilled
                              ? 'bg-sky-100 text-sky-900 border-b border-sky-400'
                              : issue.kind === 'missing'
                              ? 'bg-amber-100 text-amber-950 underline decoration-wavy decoration-amber-500'
                              : 'bg-rose-100 text-rose-950 underline decoration-wavy decoration-rose-500'
                          }`}
                          title={issue.suggestion}
                        >
                          {seg.text}
                        </button>
                        {isEditing && (
                          <span className="inline-flex flex-wrap items-center gap-1.5 ml-1.5 my-1 p-1.5 rounded-lg bg-slate-900 text-white text-[11px] shadow-md">
                            <input
                              type="text"
                              value={editingDraftIssueValue}
                              onChange={(e) => setEditingDraftIssueValue(e.target.value)}
                              className="rounded px-2 py-0.5 text-slate-900 text-[11px] min-w-[160px]"
                            />
                            <button
                              type="button"
                              onClick={() => void handleApplyDraftInlineFix(issue, editingDraftIssueValue)}
                              className="px-2 py-0.5 rounded bg-indigo-500 hover:bg-indigo-600 font-bold"
                            >
                              Lưu sửa
                            </button>
                            {!isAutoFilled && (
                              <button
                                type="button"
                                onClick={() => void handleConfirmDraftInlineValid(issue)}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 font-bold"
                              >
                                <Check className="w-3 h-3" /> Giữ nguyên (Hợp lệ)
                              </button>
                            )}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
              Upload Hợp đồng mẫu (.docx, .pdf) hoặc bấm chọn mẫu đã lưu từ Danh bạ CĐT để AI tự động điền thông tin Nikkoh + CĐT + Dự án, rà soát lỗi &amp; đối chiếu BOQ.
            </div>
          )}

          {/* PHỤ LỤC HỢP ĐỒNG ĐÍNH KÈM — tự động ngắt trang riêng & khóa chữ ký 2 bên cuối mỗi phụ lục khi xuất file */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                <Paperclip className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  📎 Phụ lục Hợp đồng đính kèm ({(cm.draftWorkspace?.appendices ?? []).length})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={boqItems.length === 0}
                  onClick={() => void handleAttachProjectBoqAppendix()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  + Bảng BOQ trúng thầu
                </button>
                <button
                  type="button"
                  onClick={() => void handleAttachProjectScheduleAppendix()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer"
                >
                  <CalendarClock className="w-3 h-3 text-indigo-600" />
                  + Tiến độ thi công
                </button>
                <input
                  ref={appendixFileInputRef}
                  type="file"
                  accept=".docx,.doc,.rtf,.xlsx,.xls,.csv,.pdf,.txt,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadAppendixFile(f);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busyAppendixUpload}
                  onClick={() => appendixFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-bold cursor-pointer"
                >
                  {busyAppendixUpload ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  Tải tệp Phụ lục
                </button>
              </div>
            </div>

            {(cm.draftWorkspace?.appendices ?? []).length === 0 ? (
              <div className="text-[11px] text-slate-500">
                Chọn nhanh <strong>Bảng BOQ</strong> / <strong>Tiến độ</strong> hoặc tải thêm tệp Phụ lục (.docx, .xlsx, .pdf, ảnh). Khi xuất file, từng Phụ lục sẽ tự động sang trang mới với khung ký 2 bên (khóa chống rớt trang).
              </div>
            ) : (
              <div className="space-y-2">
                {[...(cm.draftWorkspace?.appendices ?? [])]
                  .sort((a, b) => a.order - b.order)
                  .map((app, idx, arr) => {
                    const isExpanded = expandedAppendixId === app.id;
                    const sourceBadge =
                      app.sourceType === 'BOQ'
                        ? 'BOQ dự án'
                        : app.sourceType === 'SCHEDULE'
                        ? 'Tiến độ dự án'
                        : app.fileName || 'File tải lên';
                    return (
                      <div
                        key={app.id}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-extrabold shrink-0">
                              Phụ lục {String(idx + 1).padStart(2, '0')}
                            </span>
                            <input
                              type="text"
                              value={appendixDrafts[app.id]?.title ?? app.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAppendixDrafts((prev) => ({
                                  ...prev,
                                  [app.id]: { ...prev[app.id], title: val },
                                }));
                              }}
                              onBlur={() => {
                                const draftTitle = appendixDrafts[app.id]?.title;
                                if (draftTitle !== undefined && draftTitle !== app.title) {
                                  const next = arr.map((it) =>
                                    it.id === app.id
                                      ? { ...it, title: draftTitle.trim() || it.title }
                                      : it
                                  );
                                  void saveAppendicesList(next);
                                }
                              }}
                              aria-label={`Tiêu đề Phụ lục ${idx + 1}`}
                              className="min-w-[160px] flex-1 rounded border border-slate-200 px-2 py-1 text-xs font-bold text-slate-900 focus:border-indigo-400 focus:outline-none"
                            />
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold shrink-0 max-w-[140px] truncate">
                              {sourceBadge}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void handleMoveAppendix(app.id, -1)}
                              title="Chuyển lên trên"
                              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={() => void handleMoveAppendix(app.id, 1)}
                              title="Chuyển xuống dưới"
                              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedAppendixId((prev) =>
                                  prev === app.id ? null : app.id
                                )
                              }
                              className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                            >
                              {isExpanded ? 'Thu gọn' : 'Xem / Sửa'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAppendix(app.id)}
                              title="Xóa phụ lục"
                              className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="space-y-2 pt-1 border-t border-slate-100">
                            {app.imageDataUrl && (
                              <img
                                src={app.imageDataUrl}
                                alt={app.title}
                                className="max-h-48 rounded border border-slate-200 object-contain"
                              />
                            )}
                            <textarea
                              rows={6}
                              value={appendixDrafts[app.id]?.content ?? app.content}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAppendixDrafts((prev) => ({
                                  ...prev,
                                  [app.id]: { ...prev[app.id], content: val },
                                }));
                              }}
                              onBlur={() => {
                                const draftContent = appendixDrafts[app.id]?.content;
                                if (draftContent !== undefined && draftContent !== app.content) {
                                  const next = arr.map((it) =>
                                    it.id === app.id ? { ...it, content: draftContent } : it
                                  );
                                  void saveAppendicesList(next);
                                }
                              }}
                              placeholder="Nội dung / bảng biểu của Phụ lục (dùng dấu | để ngăn cách cột bảng)..."
                              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 p-2 text-[11px] font-mono leading-relaxed text-slate-800 focus:bg-white focus:border-indigo-400 focus:outline-none"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                <div className="text-[10px] text-slate-500 italic">
                  ✓ Xuất file (.docx, .rtf, PDF) sẽ tự động ngắt trang riêng sau Hợp đồng chính và chèn khung ký 2 bên cuối mỗi Phụ lục.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Cột phải (5/12): Upload Bản Hợp đồng đã ký & Thông tin pháp lý đồng bộ sang toàn bộ biểu mẫu */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
              Bước 3B · Hợp đồng Đã Ký &amp; Đồng bộ Biểu mẫu
            </div>
            {cm.status === 'SIGNED' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                <FileCheck2 className="w-3 h-3" /> ĐÃ KÝ
              </span>
            )}
          </div>

          {(() => {
            const displaySignedFileName = signedFileNameLocal || cm.signedFileName;
            const displaySignedFileUrl = signedFileUrlLocal ?? cm.signedFileUrl;
            const displaySignedUploadedAt = signedUploadedAtLocal || cm.signedUploadedAt;

            return (
              <>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {displaySignedFileName ? (
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs text-emerald-950 font-extrabold min-w-0">
                          <span aria-hidden="true">📄</span>
                          {displaySignedFileUrl ? (
                            <a
                              href={displaySignedFileUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="truncate underline decoration-emerald-400 hover:text-emerald-700"
                              title={displaySignedFileName}
                            >
                              {displaySignedFileName}
                            </a>
                          ) : (
                            <span className="truncate" title={displaySignedFileName}>
                              {displaySignedFileName}
                            </span>
                          )}
                        </div>
                        {displaySignedUploadedAt && (
                          <div className="text-[10px] text-emerald-700 font-semibold">
                            Đã tải lên lúc {formatDateVN(displaySignedUploadedAt.slice(0, 10))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-600 font-semibold">
                        Chưa tải bản Hợp đồng đã ký
                      </div>
                    )}
                  </div>

                  <input
                    ref={signedContractInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.rtf,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleUploadSignedContract(f);
                    }}
                    className="hidden"
                  />

                  <div className="flex items-center gap-1.5 shrink-0">
                    {displaySignedFileName ? (
                      <>
                        <button
                          type="button"
                          disabled={busySignedUpload}
                          onClick={() => signedContractInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-sm cursor-pointer"
                        >
                          {busySignedUpload ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          Thay file
                        </button>
                        <button
                          type="button"
                          disabled={busySignedUpload}
                          onClick={() => void handleDeleteSignedContract()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-60 text-rose-700 text-xs font-bold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Xóa
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busySignedUpload}
                        onClick={() => signedContractInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-sm cursor-pointer"
                      >
                        {busySignedUpload ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileSignature className="w-3.5 h-3.5" />
                        )}
                        Upload HĐ đã ký
                      </button>
                    )}
                  </div>
                </div>

                {busySignedUpload && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 flex items-start gap-2 text-xs text-indigo-900">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-0.5 text-indigo-600" />
                    <div className="min-w-0">
                      <div className="font-extrabold">
                        ⏳ AI đang đọc Hợp đồng đã ký &amp; trích xuất điều khoản thanh toán...
                      </div>
                      {aiProgressText &&
                        aiProgressText !==
                          '⏳ AI đang đọc Hợp đồng đã ký & trích xuất điều khoản thanh toán...' && (
                          <div className="text-[11px] text-indigo-700 mt-0.5 break-words">
                            {aiProgressText}
                          </div>
                        )}
                    </div>
                  </div>
                )}

                {!busySignedUpload && signedUploadError && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 flex items-start justify-between gap-2 text-xs text-rose-800">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <div className="min-w-0">
                        <div className="font-extrabold text-rose-900">
                          Không đọc được điều khoản từ Hợp đồng đã ký
                        </div>
                        <div className="text-[11px] text-rose-800 mt-0.5 break-words">
                          {signedUploadError}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {lastSignedFileRef.current && (
                        <button
                          type="button"
                          onClick={() => {
                            if (lastSignedFileRef.current) {
                              void handleUploadSignedContract(lastSignedFileRef.current);
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Thử AI đọc lại
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSignedUploadError(null)}
                        aria-label="Đóng thông báo lỗi"
                        className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {/* Thông tin pháp lý cốt lõi đồng bộ sang toàn bộ biểu mẫu */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Số Hợp đồng</label>
              <input
                type="text"
                value={contractNumber}
                onChange={(e) => setContractNumber(e.target.value)}
                placeholder="VD: 12/2026/HĐTC-NIKKOH"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Ngày ký HĐ</label>
              <input
                type="date"
                value={signedDate}
                onChange={(e) => setSignedDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">MST Chủ đầu tư</label>
              <input
                type="text"
                value={clientTaxCode}
                onChange={(e) => setClientTaxCode(e.target.value)}
                placeholder="Mã số thuế"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Người đại diện CĐT</label>
              <input
                type="text"
                value={clientRepresentative}
                onChange={(e) => setClientRepresentative(e.target.value)}
                placeholder="Đại diện ký"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Địa chỉ CĐT</label>
              <input
                type="text"
                value={clientAddress}
                onChange={(e) => setClientAddress(e.target.value)}
                placeholder="Địa chỉ ghi trên Hợp đồng"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">STK Chủ đầu tư</label>
              <input
                type="text"
                value={clientBankAccount}
                onChange={(e) => setClientBankAccount(e.target.value)}
                placeholder="Số tài khoản"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Ngân hàng CĐT</label>
              <input
                type="text"
                value={clientBankName}
                onChange={(e) => setClientBankName(e.target.value)}
                placeholder="Ngân hàng"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={busySavingMeta}
            onClick={() => void handleSaveAndPropagateContractMeta()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold transition-colors"
          >
            {busySavingMeta ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Lưu &amp; Tự động cập nhật sang toàn bộ biểu mẫu các đợt
          </button>

          {cm.extractedPaymentSummary && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-700">
              <strong className="text-slate-900">Điều khoản AI trích xuất:</strong>{' '}
              {cm.extractedPaymentSummary}
            </div>
          )}
          {(project.clientPaymentTerms?.settlementAddenda ?? []).length > 0 && (
            <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                <span>Phụ lục HĐ (Đồng bộ từ KT-02)</span>
                <span className="font-mono-tabular">
                  QT chốt: {formatVND(schedule.effectiveContractValue)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {(project.clientPaymentTerms?.settlementAddenda ?? []).map((ad) => (
                  <span
                    key={ad.id}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      ad.adjustmentType === 'DECREASE'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-white text-indigo-800 border border-indigo-200'
                    }`}
                  >
                    {ad.addendumNumber} ({ad.adjustmentType === 'DECREASE' ? '-' : '+'}
                    {formatVND(Math.abs(ad.amount))})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* KHỐI 4: Hồ sơ Tạm ứng Đợt 1 & Đề xuất Form cho tất cả các đợt ngay tại Ô 01 */}
      <div className="rounded-2xl border border-indigo-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-700">
            Bước 4 · Hồ sơ Tạm ứng Đợt 1
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 font-bold text-amber-800">
              Đợt 1 Tạm ứng: {adv1FormsCount} mẫu
            </span>
            {onJumpToStageTile && (
              <>
                <button
                  type="button"
                  onClick={() => onJumpToStageTile('stage2')}
                  className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 font-bold text-indigo-800"
                >
                  Ô 02 Thanh toán ({pay2FormsCount} mẫu) →
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToStageTile('stage3')}
                  className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 font-bold text-emerald-800"
                >
                  Ô 03 Quyết toán ({settFormsCount} mẫu) →
                </button>
              </>
            )}
          </div>
        </div>

        {cm.paymentScenario === 'SETTLEMENT_100_ONLY' ? (
          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-sky-950">
              <strong>Hợp đồng thanh toán 100% sau hoàn thành:</strong> Không phát sinh hồ sơ tạm ứng Đợt 1. Toàn bộ hồ sơ được định tuyến thẳng sang <strong>Ô 03. Kết thúc (Quyết toán)</strong>.
            </div>
            {onJumpToStageTile && (
              <button
                type="button"
                onClick={() => onJumpToStageTile('stage3')}
                className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold"
              >
                Mở Ô 03. Kết thúc ngay →
              </button>
            )}
          </div>
        ) : (
          <StageDocumentFormsPanel
            phase="STAGE_2"
            stageKeyFilter="ADVANCE_1"
            hidePhaseBanner
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}
      </div>

      {/* Cửa sổ Popup Rà soát Văn bản Theo Form Chuẩn & Track-Changes */}
      <DocumentReviewEditorModal
        isOpen={reviewModalOpen && Boolean(signedReviewModalData || cm.draftWorkspace?.content)}
        onClose={() => {
          setReviewModalOpen(false);
          setSignedReviewModalData(null);
        }}
        documentId={
          signedReviewModalData
            ? `signed-contract-${project.id}`
            : `contract-draft-${project.id}`
        }
        documentTitle={
          signedReviewModalData
            ? `Rà soát đối chiếu Hợp đồng đã ký — ${project.name}`
            : cm.draftWorkspace?.fileName || `Dự thảo Hợp đồng — ${project.name}`
        }
        documentSubtitle={
          signedReviewModalData
            ? 'Đối chiếu Hợp đồng đã ký với Báo giá BOQ & Pháp nhân Danh bạ CĐT'
            : `Bước 3A · Soạn thảo & Rà soát Hợp đồng (${project.code})`
        }
        project={project}
        currentUser={currentUser}
        initialContent={
          signedReviewModalData
            ? signedReviewModalData.content
            : cm.draftWorkspace?.content || ''
        }
        baselineContent={
          signedReviewModalData
            ? signedReviewModalData.content
            : cm.draftWorkspace?.baselineContent || cm.draftWorkspace?.content || ''
        }
        initialIssues={
          signedReviewModalData
            ? signedReviewModalData.issues
            : cm.draftWorkspace?.inlineIssues ?? []
        }
        initialTrackChangesHistory={
          signedReviewModalData ? [] : cm.draftWorkspace?.trackChangesHistory ?? []
        }
        sourceFileName={
          signedReviewModalData
            ? signedReviewModalData.fileName
            : cm.draftWorkspace?.fileName
        }
        sourceFileUrl={
          signedReviewModalData
            ? signedReviewModalData.fileUrl
            : cm.draftWorkspace?.fileUrl
        }
        originalFileBase64={
          signedReviewModalData
            ? signedReviewModalData.originalFileBase64
            : cm.draftWorkspace?.originalFileBase64
        }
        originalFileMimeType={
          signedReviewModalData
            ? signedReviewModalData.originalFileMimeType
            : cm.draftWorkspace?.originalFileMimeType
        }
        originalFileFormat={
          signedReviewModalData
            ? signedReviewModalData.originalFileFormat
            : cm.draftWorkspace?.originalFileFormat
        }
        initialTextReplacements={
          signedReviewModalData ? [] : cm.draftWorkspace?.textReplacements ?? []
        }
        savedStandardAt={
          signedReviewModalData ? undefined : cm.draftWorkspace?.savedStandardAt
        }
        aiSummary={
          signedReviewModalData
            ? signedReviewModalData.summary
            : cm.draftWorkspace?.auditSummary || cm.draftAuditReport?.summary
        }
        appendices={signedReviewModalData ? undefined : cm.draftWorkspace?.appendices}
        onSyncToAiTraining={
          signedReviewModalData
            ? undefined
            : async (payload) => {
                const ws = cm.draftWorkspace;
                if (!ws) return;
                await syncUploadedDocumentToAiTraining({
                  clientName: project.client,
                  partnerType: matchedPartnerProfile?.partnerType ?? 'CLIENT',
                  packageType:
                    project.packageType ||
                    scopeOfWork.trim() ||
                    'Fit-out',
                  slot: 'CONTRACT',
                  fileName: ws.fileName || `Hop_Dong_${project.code}.docx`,
                  mimeType: ws.originalFileMimeType,
                  fileUrl: ws.fileUrl,
                  originalFileBase64: ws.originalFileBase64,
                  extractedText: payload.content,
                  actorName: currentUser.name,
                  partnerLegal: matchedPartnerProfile?.partnerLegal,
                });
              }
        }
        onSaveRevision={async (payload: DocumentReviewSavePayload) => {
          const nowIso = new Date().toISOString();
          if (signedReviewModalData) {
            setSignedReviewModalData((prev) =>
              prev
                ? { ...prev, content: payload.content, issues: payload.inlineIssues }
                : null
            );
            const ws = cm.draftWorkspace;
            const ok = await persistCm({
              draftWorkspace: {
                ...(ws ?? {}),
                fileName: signedReviewModalData.fileName,
                fileUrl: signedReviewModalData.fileUrl,
                content: payload.content,
                baselineContent: payload.baselineContent,
                inlineIssues: payload.inlineIssues,
                textReplacements: payload.textReplacements,
                trackChangesHistory: payload.trackChangesHistory,
                savedStandardAt: payload.savedStandardAt,
                savedStandardByName: payload.allResolved ? currentUser.name : undefined,
                updatedAt: nowIso,
                updatedByName: currentUser.name,
              },
            });
            return { ok };
          }
          const ws = cm.draftWorkspace;
          if (!ws) return { ok: false, error: 'Không tìm thấy dữ liệu dự thảo Hợp đồng.' };
          setDraftManualText(payload.content);
          const ok = await persistCm({
            draftWorkspace: {
              ...ws,
              content: payload.content,
              baselineContent: payload.baselineContent,
              inlineIssues: payload.inlineIssues,
              textReplacements: payload.textReplacements,
              trackChangesHistory: payload.trackChangesHistory,
              savedStandardAt: payload.savedStandardAt,
              savedStandardByName: payload.allResolved
                ? currentUser.name
                : ws.savedStandardByName,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            },
            draftAuditReport: cm.draftAuditReport
              ? {
                  ...cm.draftAuditReport,
                  passed: payload.allResolved,
                  totalErrors: countPendingInlineIssues(payload.inlineIssues),
                  standardSavedAt: payload.savedStandardAt,
                  standardSavedByName: payload.allResolved ? currentUser.name : undefined,
                }
              : undefined,
          });
          return { ok };
        }}
      />
    </div>
  );
};
