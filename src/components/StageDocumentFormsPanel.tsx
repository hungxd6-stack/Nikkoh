import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  SearchCheck,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  Project,
  ProjectContractManagement,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
  UserAccount,
} from '../types/nikkoh';
import {
  canAssignStageFormTask,
  canEditStageForm,
  canUploadSettlementSheet,
  canViewContractAndPaymentWarnings,
  computeStage2PaymentWarnings,
  computeStage3SettlementGradient,
  downloadQaErrorReportFile,
  exportStandardDocumentToPdfPrint,
  extractTemplatePlaceholders,
  getEffectiveContractManagement,
  getSilentClientTemplates,
  saveSilentClientTemplate,
} from '../utils/contractWorkflow';
import {
  autoFillAndCheckClientFormWithAi,
  crossCheckStageFormWithAi,
  extractSettlementSheetWithAi,
  extractTemplateTextFromFile,
} from '../services/contractAiService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../utils/clientPayments';
import { formatDateVN, formatVND, getRoleShortLabel } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';

interface StageDocumentFormsPanelProps {
  phase: 'STAGE_2' | 'STAGE_3';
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
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
}

export const StageDocumentFormsPanel: React.FC<StageDocumentFormsPanelProps> = ({
  phase,
  project,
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
  const isSettlement100Only = cm.paymentScenario === 'SETTLEMENT_100_ONLY';

  const stage2Warnings = useMemo(
    () => (phase === 'STAGE_2' ? computeStage2PaymentWarnings(project, todayStr, true) : []),
    [phase, project, todayStr]
  );
  const stage3Warning = useMemo(
    () => (phase === 'STAGE_3' ? computeStage3SettlementGradient(project, todayStr) : null),
    [phase, project, todayStr]
  );

  const forms = useMemo(
    () => cm.stageForms.filter((f) => f.phase === phase),
    [cm.stageForms, phase]
  );

  // Gợi ý ngầm các form mẫu CĐT đã tải lên trước đó cho cùng Chủ đầu tư (không hiển thị khối Kho Form Mẫu lộ thiên)
  const silentClientTemplates = useMemo(
    () =>
      getSilentClientTemplates(project.client, cm.templates).filter(
        (t) => t.phase === phase || t.phase === 'BOTH'
      ),
    [project.client, cm.templates, phase]
  );

  const [selectedFormId, setSelectedFormId] = useState<string | null>(
    () => forms[0]?.id ?? null
  );
  const activeForm = forms.find((f) => f.id === selectedFormId) ?? forms[0] ?? null;

  const [draftTitle, setDraftTitle] = useState<string>(activeForm?.title ?? '');
  const [draftContent, setDraftContent] = useState<string>(activeForm?.content ?? '');
  const [draftAmount, setDraftAmount] = useState<number>(activeForm?.amount ?? 0);
  const [draftPercent, setDraftPercent] = useState<number>(activeForm?.percent ?? 0);
  const [editingFormId, setEditingFormId] = useState<string | null>(activeForm?.id ?? null);
  const [showDirectEditor, setShowDirectEditor] = useState(false);

  // Thêm đầu mục giấy tờ mới
  const [showAddRowForm, setShowAddRowForm] = useState(false);
  const [newRowTitle, setNewRowTitle] = useState('');
  const [newRowStageKey, setNewRowStageKey] = useState<'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT'>(
    phase === 'STAGE_3' ? 'SETTLEMENT' : 'ADVANCE_1'
  );

  if (activeForm && editingFormId !== activeForm.id) {
    setEditingFormId(activeForm.id);
    setDraftTitle(activeForm.title);
    setDraftContent(activeForm.content);
    setDraftAmount(activeForm.amount ?? 0);
    setDraftPercent(activeForm.percent ?? 0);
    setShowDirectEditor(false);
  }

  const [busyAi, setBusyAi] = useState(false);
  const [busySave, setBusySave] = useState(false);
  const [busySettlementUpload, setBusySettlementUpload] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal Giao việc xử lý
  const [assignModalFormId, setAssignModalFormId] = useState<string | null>(null);
  const [assignUserId, setAssignUserId] = useState<string>('');
  const [assignNote, setAssignNote] = useState<string>('');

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

  const handleAddChecklistItem = async () => {
    const trimmed = newRowTitle.trim();
    if (!trimmed) return;
    const stageKey = phase === 'STAGE_3' ? 'SETTLEMENT' : newRowStageKey;
    const stageObj = schedule.stages.find((s) => s.stage === stageKey);
    const pct = stageObj?.percent ?? 0;
    const amt = stageObj?.expectedAmount ?? 0;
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
    const res = await persistForms([...cm.stageForms, newForm]);
    if (res.ok) {
      setSelectedFormId(newForm.id);
      setEditingFormId(newForm.id);
      setDraftTitle(newForm.title);
      setDraftContent('');
      setDraftAmount(amt);
      setDraftPercent(pct);
      setNewRowTitle('');
      setShowAddRowForm(false);
      setFeedback({
        type: 'ok',
        text: `Đã thêm đầu mục "${trimmed}" vào Checklist. Bấm [Tải form mẫu của CĐT lên] để AI tự điền dữ liệu & kiểm tra lỗi.`,
      });
    }
  };

  const handleToggleFormChecked = async (form: ProjectPaymentStageForm) => {
    const next = cm.stageForms.map((f) =>
      f.id === form.id ? { ...f, checked: !f.checked, updatedAt: new Date().toISOString() } : f
    );
    await persistForms(next);
  };

  /** Kế toán tải Form mẫu của CĐT lên -> Lưu ngầm theo Tên CĐT + AI tự điền dữ liệu HĐ/Quyết toán + kiểm tra lỗi */
  const handleUploadClientFormTemplate = async (file?: File | null) => {
    if (!file || !activeForm) return;
    setBusyAi(true);
    setFeedback(null);
    try {
      const uploadRes = await uploadFileToNikkohStorage(file, 'contract-templates', project.id);
      const rawTemplateText = await extractTemplateTextFromFile(file);

      // Lưu ngầm form mẫu theo Tên Chủ đầu tư để tự động gợi ý tái sử dụng cho dự án sau
      const silentTpl: ProjectDocumentTemplate = {
        id: `tpl-client-${Date.now()}`,
        owner: 'CLIENT',
        clientName: project.client,
        phase,
        title: activeForm.title || file.name.replace(/\.[^.]+$/, ''),
        fileName: uploadRes.ok ? uploadRes.fileName || file.name : file.name,
        fileUrl: uploadRes.ok ? uploadRes.publicUrl : undefined,
        content: rawTemplateText,
        placeholders: extractTemplatePlaceholders(rawTemplateText),
        uploadedByName: currentUser.name,
        uploadedAt: new Date().toISOString(),
      };
      saveSilentClientTemplate(project.client, silentTpl);

      const aiRes = await autoFillAndCheckClientFormWithAi(project, {
        file,
        title: draftTitle.trim() || activeForm.title,
        stageLabel: activeForm.stageLabel,
        amount: draftAmount,
        percent: draftPercent,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa thể tự điền và kiểm tra Form mẫu của CĐT.',
        });
        return;
      }

      const report = aiRes.data;
      const nowIso = new Date().toISOString();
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

      const nextForms = cm.stageForms.map((f) =>
        f.id === activeForm.id
          ? {
              ...f,
              title: draftTitle.trim() || f.title,
              templateId: silentTpl.id,
              sourceFileName: uploadRes.ok ? uploadRes.fileName || file.name : file.name,
              sourceFileUrl: uploadRes.ok ? uploadRes.publicUrl : f.sourceFileUrl,
              content: report.filledContent || f.content,
              amount: draftAmount,
              percent: draftPercent,
              lastAuditAt: nowIso,
              auditPassed: report.passed,
              auditErrorCount: report.totalErrors,
              spellingErrors: report.spellingErrors,
              formatErrors: report.formatErrors,
              mismatchErrors: report.mismatchErrors,
              auditSummary: report.summary,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            }
          : f
      );

      await persistForms(nextForms, { templates: nextTemplates });
      setDraftContent(report.filledContent || '');
      setFeedback({
        type: report.passed ? 'ok' : 'err',
        text: report.passed
          ? `✅ AI đã tự điền dữ liệu từ Hợp đồng vào Form mẫu "${file.name}" — ĐẠT CHUẨN 100% (0 lỗi)! Đã mở khóa Lưu bản chuẩn & Xuất PDF.`
          : `⚠️ AI đã tự điền Form mẫu "${file.name}" và phát hiện ${report.totalErrors} lỗi cần hiệu chỉnh. Vui lòng xuất file kiểm tra lỗi, sửa trên file gốc và upload lại.`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  /** Dùng lại 1-click form mẫu CĐT đã lưu ngầm từ lần trước / dự án trước cùng CĐT */
  const handleApplySilentClientTemplate = async (tpl: ProjectDocumentTemplate) => {
    if (!activeForm) return;
    setBusyAi(true);
    setFeedback(null);
    try {
      const aiRes = await autoFillAndCheckClientFormWithAi(project, {
        templateText: tpl.content,
        title: draftTitle.trim() || activeForm.title,
        stageLabel: activeForm.stageLabel,
        amount: draftAmount,
        percent: draftPercent,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI chưa thể tự điền mẫu đã lưu của Chủ đầu tư.',
        });
        return;
      }
      const report = aiRes.data;
      const nowIso = new Date().toISOString();
      const nextForms = cm.stageForms.map((f) =>
        f.id === activeForm.id
          ? {
              ...f,
              title: draftTitle.trim() || f.title,
              templateId: tpl.id,
              sourceFileName: tpl.fileName || tpl.title,
              sourceFileUrl: tpl.fileUrl || f.sourceFileUrl,
              content: report.filledContent || f.content,
              amount: draftAmount,
              percent: draftPercent,
              lastAuditAt: nowIso,
              auditPassed: report.passed,
              auditErrorCount: report.totalErrors,
              spellingErrors: report.spellingErrors,
              formatErrors: report.formatErrors,
              mismatchErrors: report.mismatchErrors,
              auditSummary: report.summary,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            }
          : f
      );
      await persistForms(nextForms);
      setDraftContent(report.filledContent || '');
      setFeedback({
        type: report.passed ? 'ok' : 'err',
        text: report.passed
          ? `✅ Đã áp dụng mẫu CĐT "${tpl.title}" & AI tự điền đạt 0 lỗi!`
          : `⚠️ Đã áp dụng mẫu CĐT "${tpl.title}" — còn ${report.totalErrors} lỗi cần sửa.`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  /** Upload lại file đã sửa (Word/Excel/PDF/Ảnh) để AI kiểm tra lại khép kín */
  const handleReuploadCorrectedFile = async (file?: File | null) => {
    if (!file || !activeForm) return;
    setBusyAi(true);
    setFeedback(null);
    try {
      const uploadRes = await uploadFileToNikkohStorage(file, 'contract-templates', project.id);
      const aiRes = await crossCheckStageFormWithAi(project, {
        title: draftTitle.trim() || activeForm.title,
        stageLabel: activeForm.stageLabel,
        content: draftContent,
        amount: draftAmount,
        percent: draftPercent,
        file,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI không thể kiểm tra lại file đã sửa.',
        });
        return;
      }
      const report = aiRes.data;
      const nowIso = new Date().toISOString();
      const nextContent = report.extractedText?.trim() || draftContent;
      const nextForms = cm.stageForms.map((f) =>
        f.id === activeForm.id
          ? {
              ...f,
              title: draftTitle.trim() || f.title,
              sourceFileName: uploadRes.ok ? uploadRes.fileName || file.name : file.name,
              sourceFileUrl: uploadRes.ok ? uploadRes.publicUrl : f.sourceFileUrl,
              content: nextContent,
              amount: draftAmount,
              percent: draftPercent,
              lastAuditAt: nowIso,
              auditPassed: report.passed,
              auditErrorCount: report.totalErrors,
              spellingErrors: report.spellingErrors,
              formatErrors: report.formatErrors,
              mismatchErrors: report.mismatchErrors,
              auditSummary: report.summary,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            }
          : f
      );
      await persistForms(nextForms);
      setDraftContent(nextContent);
      setFeedback({
        type: report.passed ? 'ok' : 'err',
        text: report.passed
          ? `✅ File đã sửa "${file.name}" ĐẠT CHUẨN 100% (0 lỗi)! Đã mở khóa Lưu bản chuẩn & Xuất PDF.`
          : `⚠️ Vẫn còn ${report.totalErrors} lỗi trong "${file.name}" — vui lòng tiếp tục hiệu chỉnh và upload lại.`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  /** Chạy AI kiểm tra lại nội dung sau khi Kế toán chỉnh sửa trực tiếp */
  const handleRunAiCrossCheckText = async () => {
    if (!activeForm) return;
    setBusyAi(true);
    setFeedback(null);
    try {
      const aiRes = await crossCheckStageFormWithAi(project, {
        title: draftTitle.trim() || activeForm.title,
        stageLabel: activeForm.stageLabel,
        content: draftContent,
        amount: draftAmount,
        percent: draftPercent,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'Không thể chạy AI Kiểm tra khớp Hợp đồng.',
        });
        return;
      }
      const report = aiRes.data;
      const nowIso = new Date().toISOString();
      const next = cm.stageForms.map((f) =>
        f.id === activeForm.id
          ? {
              ...f,
              title: draftTitle.trim() || f.title,
              content: draftContent,
              amount: draftAmount,
              percent: draftPercent,
              lastAuditAt: nowIso,
              auditPassed: report.passed,
              auditErrorCount: report.totalErrors,
              spellingErrors: report.spellingErrors,
              formatErrors: report.formatErrors,
              mismatchErrors: report.mismatchErrors,
              auditSummary: report.summary,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            }
          : f
      );
      await persistForms(next);
      setFeedback({
        type: report.passed ? 'ok' : 'err',
        text: report.summary,
      });
    } finally {
      setBusyAi(false);
    }
  };

  const handleSaveDirectEdits = async () => {
    if (!activeForm) return;
    setBusySave(true);
    try {
      const next = cm.stageForms.map((f) =>
        f.id === activeForm.id
          ? {
              ...f,
              title: draftTitle.trim() || f.title,
              content: draftContent,
              amount: draftAmount,
              percent: draftPercent,
              auditPassed: false,
              auditErrorCount: undefined,
              ...(f.assignedToUserId === currentUser.id
                ? { resubmittedAt: new Date().toISOString() }
                : {}),
              updatedAt: new Date().toISOString(),
              updatedByName: currentUser.name,
            }
          : f
      );
      const res = await persistForms(next);
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text:
            activeForm.assignedToUserId === currentUser.id
              ? 'Đã lưu chỉnh sửa & nộp lại cho Kế toán kiểm tra.'
              : 'Đã lưu chỉnh sửa trực tiếp. Hãy bấm [AI kiểm tra lại] để đạt 0 lỗi và mở khóa Lưu bản chuẩn & Xuất PDF.',
        });
      } else {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu biểu mẫu.' });
      }
    } finally {
      setBusySave(false);
    }
  };

  const handleSaveStandardOnly = async () => {
    if (!activeForm || !isPrintUnlocked) return;
    const nowIso = new Date().toISOString();
    const next = cm.stageForms.map((f) =>
      f.id === activeForm.id
        ? {
            ...f,
            checked: true,
            savedStandardAt: nowIso,
            savedStandardByName: currentUser.name,
            updatedAt: nowIso,
          }
        : f
    );
    const res = await persistForms(next);
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: `✅ Đã lưu Bản Chuẩn (0 lỗi) cho "${activeForm.title}" lên dự án & tự động tick hoàn thành Checklist!`,
      });
    }
  };

  const handleExportPdfStandard = () => {
    if (!activeForm || !isPrintUnlocked) return;
    const printableText =
      draftContent.trim() ||
      `${activeForm.title}\nĐợt: ${activeForm.stageLabel}\nGiá trị: ${formatVND(
        draftAmount
      )}\nFile gốc đã kiểm định 0 lỗi: ${activeForm.sourceFileName || ''}`;
    exportStandardDocumentToPdfPrint({
      title: draftTitle || activeForm.title,
      subtitle: activeForm.stageLabel,
      content: printableText,
      project,
      verifiedAt: activeForm.savedStandardAt || activeForm.lastAuditAt || new Date().toISOString(),
    });
  };

  const handleDownloadFormErrorReport = () => {
    if (!activeForm) return;
    downloadQaErrorReportFile({
      title: activeForm.title,
      fileName: activeForm.sourceFileName || `${activeForm.title}.docx`,
      projectCode: project.code,
      projectName: project.name,
      clientName: project.client,
      scannedAt: activeForm.lastAuditAt || new Date().toISOString(),
      summary: activeForm.auditSummary || 'Danh sách lỗi AI phát hiện cần chỉnh sửa trên file gốc.',
      groups: [
        {
          label: '1. Lỗi Chính tả & Chỗ trống chưa điền',
          items: activeForm.spellingErrors ?? [],
        },
        {
          label: '2. Lỗi Format & Thể thức chứng từ',
          items: activeForm.formatErrors ?? [],
        },
        {
          label: '3. Sai lệch so với Hợp đồng gốc / Bảng Quyết toán',
          items: activeForm.mismatchErrors ?? [],
        },
      ],
    });
  };

  const handleUploadSettlementSheet = async (file?: File | null) => {
    if (!file) return;
    setBusySettlementUpload(true);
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

      const aiRes = await extractSettlementSheetWithAi(file);
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({
          type: 'err',
          text: aiRes.error || 'AI không thể đọc Bảng giá trị quyết toán.',
        });
        return;
      }

      const extracted = aiRes.data;
      const baseTerms = normalizeClientPaymentTerms(project);
      const nextAddenda =
        extracted.addenda.length > 0
          ? extracted.addenda.map((a, idx) => ({
              id: `pl-ai-${Date.now()}-${idx}`,
              addendumNumber: a.addendumNumber,
              description: a.description,
              adjustmentType: a.adjustmentType,
              amount: a.amount,
              signedDate: todayStr,
            }))
          : baseTerms.settlementAddenda ?? [];

      const computedFinal =
        extracted.finalSettlementValue > 0
          ? extracted.finalSettlementValue
          : (extracted.actualOriginalContractValue || project.contractValue) +
            nextAddenda.reduce(
              (s, a) => s + (a.adjustmentType === 'DECREASE' ? -a.amount : a.amount),
              0
            );

      const nextTerms: ClientPaymentTerms = {
        ...baseTerms,
        actualOriginalContractValue:
          extracted.actualOriginalContractValue > 0
            ? extracted.actualOriginalContractValue
            : baseTerms.actualOriginalContractValue ?? project.contractValue,
        settlementAddenda: nextAddenda,
        actualSettlementValue: computedFinal,
      };

      if (onUpdateClientPaymentTerms) {
        await onUpdateClientPaymentTerms(project.id, { terms: nextTerms });
      }

      const updatedProjectSnapshot: Project = {
        ...project,
        clientPaymentTerms: nextTerms,
      };
      const updatedSchedule = calculateClientPaymentSchedule(updatedProjectSnapshot);
      const settStage = updatedSchedule.stages.find((s) => s.stage === 'SETTLEMENT');
      const payableForSettlement =
        extracted.remainingPayable > 0
          ? extracted.remainingPayable
          : (settStage?.expectedAmount ?? 0);

      const updatedForms = cm.stageForms.map((f) => {
        if (f.phase !== 'STAGE_3') return f;
        return {
          ...f,
          amount: payableForSettlement,
          updatedAt: new Date().toISOString(),
          updatedByName: currentUser.name,
        };
      });

      await persistForms(updatedForms, {
        settlementSheetUrl: uploadRes.publicUrl,
        settlementSheetName: uploadRes.fileName || file.name,
        settlementSheetExtractedAt: new Date().toISOString(),
        settlementSheetSummary: extracted.summary,
      });

      if (activeForm && activeForm.phase === 'STAGE_3') {
        setDraftAmount(payableForSettlement);
      }

      setFeedback({
        type: 'ok',
        text: `✅ AI đã đọc Bảng giá trị Quyết toán (${formatVND(
          computedFinal
        )}) và đồng bộ 2 chiều sang HĐ & Thu CĐT · KT-02 · Quỹ thưởng! Khi Kế toán tải Form mẫu CĐT lên, AI sẽ tự điền đúng số liệu Quyết toán mới này.`,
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
        )}) và bắn thông báo tới tài khoản đích danh.`,
      });
    }
  };

  const canEditCurrent = canEditStageForm(currentUser, activeForm);
  const isFormModifiedSinceAudit = Boolean(
    activeForm &&
      (draftTitle !== activeForm.title ||
        draftContent !== activeForm.content ||
        draftAmount !== (activeForm.amount ?? 0))
  );
  const activeErrorCount = activeForm
    ? activeForm.auditErrorCount ??
      (activeForm.spellingErrors?.length ?? 0) +
        (activeForm.formatErrors?.length ?? 0) +
        (activeForm.mismatchErrors?.length ?? 0)
    : 0;
  const isPrintUnlocked = Boolean(
    activeForm &&
      activeForm.auditPassed &&
      activeErrorCount === 0 &&
      !isFormModifiedSinceAudit
  );

  return (
    <div className="space-y-4">
      {/* 1. CẢNH BÁO CHUYỂN MÀU GRADIENT RỰC RỠ (CHỈ HIỂN THỊ CHO GIÁM ĐỐC, KẾ TOÁN, GĐDA, PM) */}
      {canSeeGradientWarnings && phase === 'STAGE_2' && stage2Warnings.length > 0 && (
        <div className="space-y-2.5">
          {stage2Warnings.map((w) => (
            <div
              key={w.stageKey}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="text-xs font-extrabold text-slate-900">{w.warning.label}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${w.warning.badgeClass}`}
                  >
                    {w.expectedDate ? `Dự kiến: ${formatDateVN(w.expectedDate)} · ` : ''}
                    {formatVND(w.amount)}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  Cảnh báo trước 5 ngày (Xanh → Vàng → Đỏ)
                </span>
              </div>
              <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/90 shadow-inner">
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
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="text-xs font-extrabold text-slate-900">{stage3Warning.label}</span>
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${stage3Warning.badgeClass}`}
              >
                {stage3Warning.subLabel}
              </span>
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
          <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/90 shadow-inner">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.max(12, stage3Warning.percent)}%`,
                background: stage3Warning.cssGradient,
              }}
            />
          </div>
          <div className="text-[11px] text-slate-500">
            Thanh cảnh báo chạy liên tục (Xanh → Vàng → Đỏ) từ trước ngày kết thúc thi công (
            {formatDateVN(project.preliminarySchedule?.constructionEnd || project.endDate)}) 5 ngày cho tới ngày dự kiến xong Quyết toán.
          </div>
        </div>
      )}

      {/* KỊCH BẢN 1 (STAGE_2): Hợp đồng thanh toán 100% Quyết toán -> không tạo dòng tạm ứng ở GĐ 2 */}
      {phase === 'STAGE_2' && isSettlement100Only && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 flex items-start gap-3 text-xs text-sky-950">
          <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-extrabold">
              Hợp đồng thanh toán 100% sau khi hoàn thành (Không có đợt tạm ứng / thanh toán giữa kỳ)
            </div>
            <p className="text-sky-900/90">
              AI đã phân tích Hợp đồng đã ký và xác định dự án không có đợt thanh toán trong Giai đoạn 02. Toàn bộ hồ sơ Quyết toán được tập trung quản lý tại <strong>Giai đoạn 03. Kết thúc · Quyết toán HĐ</strong>.
            </p>
          </div>
        </div>
      )}

      {/* 2. GIAI ĐOẠN 3: TẢI BẢNG GIÁ TRỊ QUYẾT TOÁN (EXCEL/PDF) -> ĐỒNG BỘ 2 CHIỀU */}
      {phase === 'STAGE_3' && (
        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-extrabold text-indigo-950">
              <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
              <span>Tải Bảng giá trị Quyết toán (Excel / PDF) → AI tự đồng bộ số liệu 2 chiều</span>
            </div>
            <p className="text-xs text-slate-600">
              PM / GĐDA / Kế toán tải Bảng giá trị Quyết toán đã chốt với CĐT. AI bóc tách giá trị quyết toán &amp; phụ lục, cập nhật thẳng sang <strong>HĐ &amp; Thu CĐT · KT-02 · Quỹ thưởng</strong> và làm dữ liệu gốc để tự điền vào Form mẫu của CĐT.
            </p>
            {cm.settlementSheetUrl && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                <a
                  href={cm.settlementSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-indigo-700 hover:underline inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {cm.settlementSheetName || 'Bảng giá trị Quyết toán đã tải'}
                </a>
                {cm.settlementSheetSummary && (
                  <span className="text-slate-600">— {cm.settlementSheetSummary}</span>
                )}
              </div>
            )}
          </div>
          {canUploadSettlement && (
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm cursor-pointer shrink-0">
              {busySettlementUpload ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  AI đang đọc &amp; đồng bộ...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Tải Bảng Quyết Toán (Excel/PDF)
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
          )}
        </div>
      )}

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

      {/* 3. CHECKLIST (BẢNG TICK) + VÒNG LẶP UPLOAD FORM MẪU CĐT -> AI ĐIỀN & KIỂM TRA LỖI KHÉP KÍN */}
      {!(phase === 'STAGE_2' && isSettlement100Only && forms.length === 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Cột trái: Checklist đầu mục hồ sơ */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  {phase === 'STAGE_2'
                    ? 'Checklist Hồ sơ Tạm ứng & Thanh toán (GĐ 2)'
                    : 'Checklist Hồ sơ Quyết toán & Nghiệm thu (GĐ 3)'}
                </h4>
                <p className="text-[11px] text-slate-500">
                  Chỉ liệt kê đúng tên giấy tờ theo Hợp đồng đã ký — không chèn mẫu mặc định.
                </p>
              </div>
              {canEditStageForm(currentUser, null) && (
                <button
                  type="button"
                  onClick={() => setShowAddRowForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Thêm đầu mục giấy tờ
                </button>
              )}
            </div>

            {showAddRowForm && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tên giấy tờ / Hồ sơ theo yêu cầu CĐT
                  </label>
                  <input
                    type="text"
                    value={newRowTitle}
                    onChange={(e) => setNewRowTitle(e.target.value)}
                    placeholder={
                      phase === 'STAGE_3'
                        ? 'VD: Biên bản nghiệm thu bàn giao đưa vào sử dụng...'
                        : 'VD: Đề nghị tạm ứng Đợt 1 theo mẫu CĐT...'
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
                {phase === 'STAGE_2' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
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
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!newRowTitle.trim()}
                    onClick={() => void handleAddChecklistItem()}
                    className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                  >
                    Lưu đầu mục
                  </button>
                </div>
              </div>
            )}

            {forms.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center space-y-2.5">
                <p className="text-xs font-bold text-slate-700">
                  Chưa có đầu mục giấy tờ nào ở giai đoạn này
                </p>
                <p className="text-[11px] text-slate-500">
                  {cm.status === 'SIGNED'
                    ? 'Hợp đồng không ghi rõ tên giấy tờ cụ thể — Kế toán chủ động bấm nút bên dưới để thêm từng đầu mục và tải Form mẫu của CĐT lên.'
                    : 'Hãy tải bản Hợp đồng đã ký tại GĐ 01 (AI sẽ tự bóc tách danh mục hồ sơ nếu có) hoặc bấm thêm đầu mục giấy tờ thủ công.'}
                </p>
                {canEditStageForm(currentUser, null) && (
                  <button
                    type="button"
                    onClick={() => setShowAddRowForm(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />+ Thêm đầu mục giấy tờ
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {forms.map((form) => {
                  const isSelected = activeForm?.id === form.id;
                  const isAssignedToMe = form.assignedToUserId === currentUser.id;
                  const errCnt = form.auditErrorCount ?? 0;
                  return (
                    <div
                      key={form.id}
                      onClick={() => setSelectedFormId(form.id)}
                      className={`rounded-xl border p-3 cursor-pointer transition-all space-y-1.5 ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/15'
                          : isAssignedToMe
                          ? 'border-rose-300 bg-rose-50/40 hover:border-rose-400'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleFormChecked(form);
                            }}
                            className="mt-0.5 text-indigo-600 hover:text-indigo-800 cursor-pointer shrink-0"
                            title="Tick hoàn thành"
                          >
                            {form.checked ? (
                              <CheckSquare className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-bold leading-snug ${
                                form.checked ? 'text-emerald-900' : 'text-slate-900'
                              }`}
                            >
                              {form.title}
                            </div>
                            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span>{form.stageLabel}</span>
                              {typeof form.amount === 'number' && form.amount > 0 && (
                                <span className="font-mono-tabular font-bold text-slate-700">
                                  · {formatVND(form.amount)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {form.auditPassed && errCnt === 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                              <ShieldCheck className="w-3 h-3" /> 0 lỗi
                            </span>
                          ) : typeof form.auditErrorCount === 'number' && errCnt > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-extrabold">
                              ⚠️ {errCnt} lỗi
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                              Chờ form CĐT
                            </span>
                          )}
                        </div>
                      </div>

                      {form.assignedToUserId && (
                        <div className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[10px] text-amber-900 flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold">
                            👤 Giao cho: <strong>{form.assignedToUserName}</strong>
                            {form.assignmentNote ? ` — "${form.assignmentNote}"` : ''}
                          </span>
                          {form.resubmittedAt && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                              Đã nộp lại
                            </span>
                          )}
                        </div>
                      )}

                      {canAssign && (
                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssignModalFormId(form.id);
                              setAssignUserId(form.assignedToUserId ?? '');
                              setAssignNote(form.assignmentNote ?? '');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[10px] font-bold cursor-pointer"
                          >
                            <UserCheck className="w-3 h-3" />
                            Giao việc xử lý
                          </button>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              const next = cm.stageForms.filter((f) => f.id !== form.id);
                              await persistForms(next);
                            }}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Xóa đầu mục"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Cột phải: Tải Form mẫu CĐT -> AI tự điền & Vòng lặp Kiểm tra Lỗi Khép Kín + Khóa Xuất PDF */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
            {!activeForm ? (
              <div className="text-center py-12 text-xs text-slate-500">
                Chọn hoặc thêm một đầu mục hồ sơ bên trái để tải Form mẫu của Chủ đầu tư và chạy kiểm định AI.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900">{activeForm.title}</h4>
                    <p className="text-[11px] text-slate-500">
                      {activeForm.stageLabel} · Tải form mẫu của CĐT lên để AI tự điền số liệu từ Hợp đồng
                      {phase === 'STAGE_3' ? ' & Bảng Quyết toán' : ''} và rà soát 0 lỗi.
                    </p>
                  </div>
                  {activeForm.sourceFileName && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
                      Tệp gần nhất: <strong>{activeForm.sourceFileName}</strong>
                    </span>
                  )}
                </div>

                {/* Thông tin định danh & Giá trị đợt (Kế toán chỉnh sửa trực tiếp) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Tên đầu mục hồ sơ
                    </label>
                    <input
                      type="text"
                      value={draftTitle}
                      disabled={!canEditCurrent}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold disabled:bg-slate-50"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Giá trị đợt (VNĐ)
                    </label>
                    <CurrencyInput
                      value={draftAmount}
                      onChangeValue={setDraftAmount}
                      disabled={!canEditCurrent}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-bold disabled:bg-slate-50"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Tỷ lệ (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={draftPercent}
                      disabled={!canEditCurrent}
                      onChange={(e) => setDraftPercent(Number(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-bold disabled:bg-slate-50"
                    />
                  </div>
                </div>

                {/* Khối Tải Form mẫu của CĐT lên + Gợi ý ngầm theo Tên CĐT */}
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-indigo-950">
                      <div className="font-extrabold">
                        1. Tải Form mẫu của Chủ đầu tư (Word / Excel / PDF / Ảnh)
                      </div>
                      <div className="text-[11px] text-slate-600">
                        AI tự động điền toàn bộ dữ liệu khớp Hợp đồng{phase === 'STAGE_3' ? ' & Quyết toán' : ''}, lưu ngầm theo tên CĐT <strong>{project.client}</strong> để tái sử dụng cho các dự án sau.
                      </div>
                    </div>

                    {canEditCurrent && (
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer shrink-0">
                        {busyAi ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            AI đang điền &amp; kiểm tra...
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4" />
                            Tải form mẫu của CĐT lên
                          </>
                        )}
                        <input
                          type="file"
                          accept=".docx,.xlsx,.xls,.pdf,.txt,image/*"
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

                  {silentClientTemplates.length > 0 && canEditCurrent && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-indigo-200/70">
                      <span className="text-[10px] font-extrabold text-indigo-800">
                        ✨ Gợi ý mẫu CĐT "{project.client}" đã lưu:
                      </span>
                      {silentClientTemplates.slice(0, 4).map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          disabled={busyAi}
                          onClick={() => void handleApplySilentClientTemplate(tpl)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-900 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          Dùng lại: {tpl.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Vòng lặp Kiểm tra Lỗi Khép Kín & Khóa Xuất PDF */}
                <div
                  className={`rounded-xl border-2 p-4 space-y-3 ${
                    !activeForm.lastAuditAt
                      ? 'border-slate-200 bg-slate-50/50'
                      : isPrintUnlocked
                      ? 'border-emerald-300 bg-emerald-50/60'
                      : 'border-rose-300 bg-rose-50/50'
                  }`}
                >
                  {/* Trạng thái kiểm định */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {!activeForm.lastAuditAt ? (
                      <span className="text-xs font-extrabold text-slate-700">
                        2. Vòng lặp kiểm tra lỗi AI &amp; Khóa xuất PDF
                      </span>
                    ) : isPrintUnlocked ? (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow-xs">
                        <ShieldCheck className="w-4 h-4" />
                        ✅ FILE ĐẠT CHUẨN 100% (0 LỖI)
                      </div>
                    ) : isFormModifiedSinceAudit ? (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-extrabold shadow-xs">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        Nội dung vừa chỉnh sửa — Hãy chạy AI kiểm tra lại đạt 0 lỗi để mở khóa Xuất PDF
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-extrabold shadow-xs">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        ⚠️ Còn {activeErrorCount} lỗi cần sửa — Vui lòng sửa trên file gốc và upload lại để kiểm tra
                      </div>
                    )}

                    {activeForm.lastAuditAt && (
                      <span className="text-[10px] font-semibold text-slate-500">
                        Kiểm lúc: {formatDateVN(activeForm.lastAuditAt)}
                      </span>
                    )}
                  </div>

                  {activeForm.auditSummary && (
                    <p className="text-xs text-slate-700 bg-white/85 rounded-lg border border-slate-200/80 px-3 py-2">
                      <strong>Tóm tắt AI:</strong> {activeForm.auditSummary}
                    </p>
                  )}

                  {/* Danh sách lỗi gọn gàng (chỉ khi có lỗi > 0) */}
                  {activeForm.lastAuditAt && !isPrintUnlocked && !isFormModifiedSinceAudit && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                      {[
                        {
                          label: '1. Chính tả / Chỗ trống',
                          items: activeForm.spellingErrors ?? [],
                        },
                        {
                          label: '2. Format / Thể thức',
                          items: activeForm.formatErrors ?? [],
                        },
                        {
                          label: '3. Sai lệch Hợp đồng',
                          items: activeForm.mismatchErrors ?? [],
                        },
                      ].map((group) => (
                        <div
                          key={group.label}
                          className="rounded-lg border border-rose-200/80 bg-white p-2.5 space-y-1.5"
                        >
                          <div className="font-extrabold text-rose-800 flex items-center justify-between">
                            <span>{group.label}</span>
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-100 text-[10px]">
                              {group.items.length}
                            </span>
                          </div>
                          {group.items.length === 0 ? (
                            <div className="text-emerald-700 font-semibold">✓ Sạch lỗi</div>
                          ) : (
                            <ul className="space-y-1.5">
                              {group.items.map((err, idx) => (
                                <li
                                  key={idx}
                                  className="border-t border-slate-100 pt-1 text-slate-700 space-y-0.5"
                                >
                                  <div className="font-bold text-slate-900">{err.location}</div>
                                  {err.excerpt && (
                                    <div className="text-rose-800">{err.excerpt}</div>
                                  )}
                                  {err.suggestion && (
                                    <div className="text-indigo-700 font-semibold">
                                      → Sửa chuẩn: {err.suggestion}
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Hàng nút thao tác khép kín */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeForm.lastAuditAt && !isPrintUnlocked && activeErrorCount > 0 && (
                        <button
                          type="button"
                          onClick={handleDownloadFormErrorReport}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-extrabold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          📄 Xuất File Kiểm Tra Lỗi
                        </button>
                      )}

                      {canEditCurrent && (
                        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer">
                          {busyAi ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              AI đang kiểm tra lại...
                            </>
                          ) : (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              🔄 Upload lại file đã sửa để AI kiểm tra lại
                            </>
                          )}
                          <input
                            type="file"
                            accept=".docx,.xlsx,.xls,.pdf,.txt,image/*"
                            disabled={busyAi}
                            onChange={(e) => {
                              void handleReuploadCorrectedFile(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!isPrintUnlocked}
                        data-testid={`save-standard-btn-${activeForm.id}`}
                        onClick={() => void handleSaveStandardOnly()}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all ${
                          isPrintUnlocked
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer'
                            : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {isPrintUnlocked ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {activeForm.savedStandardAt ? '✓ Đã lưu bản chuẩn' : '✓ Lưu bản chuẩn'}
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            ✓ Lưu bản chuẩn
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={!isPrintUnlocked}
                        data-testid={`save-print-btn-${activeForm.id}`}
                        onClick={handleExportPdfStandard}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all ${
                          isPrintUnlocked
                            ? 'bg-slate-900 hover:bg-slate-800 text-white shadow-xs cursor-pointer'
                            : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {isPrintUnlocked ? (
                          <>
                            <Printer className="w-3.5 h-3.5" />
                            🖨️ Xuất PDF (Bản chuẩn để in)
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            🖨️ Xuất PDF (In ấn)
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Mục mở rộng gọn gàng cho Kế toán xem & Edit trực tiếp toàn văn */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/40 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowDirectEditor((v) => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-slate-700 hover:bg-slate-100/70 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
                      Xem / Chỉnh sửa trực tiếp nội dung (Toàn quyền Edit cho Kế toán)
                    </span>
                    {showDirectEditor ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </button>

                  {showDirectEditor && (
                    <div className="p-3.5 pt-1 space-y-2.5 border-t border-slate-200 bg-white">
                      <textarea
                        rows={10}
                        value={draftContent}
                        disabled={!canEditCurrent}
                        onChange={(e) => setDraftContent(e.target.value)}
                        placeholder="Nội dung đã được AI tự điền từ Form mẫu của CĐT sẽ hiển thị tại đây. Kế toán có toàn quyền chỉnh sửa trực tiếp..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono leading-relaxed disabled:bg-slate-50"
                      />
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {canEditCurrent && (
                          <button
                            type="button"
                            disabled={busySave}
                            onClick={() => void handleSaveDirectEdits()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {activeForm.assignedToUserId === currentUser.id
                              ? 'Lưu & Nộp lại Kế toán'
                              : 'Lưu chỉnh sửa'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyAi || !draftContent.trim()}
                          data-testid={`ai-crosscheck-btn-${activeForm.id}`}
                          onClick={() => void handleRunAiCrossCheckText()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                        >
                          <SearchCheck className="w-3.5 h-3.5" />
                          🔍 AI Kiểm tra lại nội dung đã sửa
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal Giao việc xử lý (Kế toán & Giám đốc) */}
      {assignModalFormId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">
                👤 Giao việc xử lý biểu mẫu hồ sơ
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
                <label className="block font-bold text-slate-700 mb-1">
                  Chọn nhân sự phụ trách chỉnh sửa / bổ sung
                </label>
                <select
                  value={assignUserId}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">-- Chọn nhân sự --</option>
                  {users
                    .filter((u) => u.status === 'ACTIVE' && !u.role.startsWith('CLIENT_'))
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} — {getRoleShortLabel(u.role)}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Ghi chú yêu cầu chỉnh sửa / hồ sơ cần bổ sung
                </label>
                <textarea
                  rows={3}
                  value={assignNote}
                  onChange={(e) => setAssignNote(e.target.value)}
                  placeholder="VD: Kiểm tra lại số tiền bằng chữ đợt 2 và cập nhật ngày nghiệm thu..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAssignModalFormId(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!assignUserId}
                onClick={() => void handleConfirmAssignTask()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Xác nhận Giao việc &amp; Bắn thông báo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
