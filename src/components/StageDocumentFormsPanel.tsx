import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  FileSpreadsheet,
  FileText,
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
  UserCheck,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  Project,
  ProjectContractManagement,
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
  getEffectiveContractManagement,
  renderTemplateWithProjectData,
} from '../utils/contractWorkflow';
import {
  crossCheckStageFormWithAi,
  extractSettlementSheetWithAi,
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

  const stage2Warnings = useMemo(
    () => (phase === 'STAGE_2' ? computeStage2PaymentWarnings(project, todayStr) : []),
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

  const [selectedFormId, setSelectedFormId] = useState<string | null>(
    () => forms[0]?.id ?? null
  );
  const activeForm = forms.find((f) => f.id === selectedFormId) ?? forms[0] ?? null;

  const [draftTitle, setDraftTitle] = useState<string>(activeForm?.title ?? '');
  const [draftContent, setDraftContent] = useState<string>(activeForm?.content ?? '');
  const [draftAmount, setDraftAmount] = useState<number>(activeForm?.amount ?? 0);
  const [draftPercent, setDraftPercent] = useState<number>(activeForm?.percent ?? 0);
  const [editingFormId, setEditingFormId] = useState<string | null>(activeForm?.id ?? null);

  // Đồng bộ form đang chọn sang editor
  if (activeForm && editingFormId !== activeForm.id) {
    setEditingFormId(activeForm.id);
    setDraftTitle(activeForm.title);
    setDraftContent(activeForm.content);
    setDraftAmount(activeForm.amount ?? 0);
    setDraftPercent(activeForm.percent ?? 0);
  }

  const [busyAudit, setBusyAudit] = useState(false);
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

  const handleAddForm = async () => {
    const schedule = calculateClientPaymentSchedule(project);
    const pay2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');
    const sett = schedule.stages.find((s) => s.stage === 'SETTLEMENT');
    const tpl =
      cm.templates.find((t) => t.phase === phase || t.phase === 'BOTH') ?? cm.templates[0];
    const defaultAmount =
      phase === 'STAGE_3' ? (sett?.expectedAmount ?? 0) : (pay2?.expectedAmount ?? 0);
    const defaultPercent =
      phase === 'STAGE_3'
        ? (sett?.percent ?? schedule.validation.settlementPercent)
        : (pay2?.percent ?? schedule.validation.payment2Percent);
    const stageLabel =
      phase === 'STAGE_3'
        ? `Đợt 3 — Quyết toán (${defaultPercent}%)`
        : `Đợt thanh toán (${defaultPercent}%)`;

    const newForm: ProjectPaymentStageForm = {
      id: `form-${phase.toLowerCase()}-${Date.now()}`,
      phase,
      stageKey: phase === 'STAGE_3' ? 'SETTLEMENT' : 'PAYMENT_2',
      stageLabel,
      templateId: tpl?.id,
      title:
        phase === 'STAGE_3'
          ? 'Biểu mẫu Quyết toán bổ sung'
          : 'Biểu mẫu Đề nghị Thanh toán bổ sung',
      content: renderTemplateWithProjectData(tpl?.content || '', project, {
        stageLabel,
        percent: defaultPercent,
        amount: defaultAmount,
      }),
      amount: defaultAmount,
      percent: defaultPercent,
      checked: false,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };
    const res = await persistForms([...cm.stageForms, newForm]);
    if (res.ok) {
      setSelectedFormId(newForm.id);
      setEditingFormId(newForm.id);
      setDraftTitle(newForm.title);
      setDraftContent(newForm.content);
      setDraftAmount(newForm.amount ?? 0);
      setDraftPercent(newForm.percent ?? 0);
      setFeedback({ type: 'ok', text: 'Đã thêm biểu mẫu mới vào Checklist.' });
    }
  };

  const handleToggleFormChecked = async (form: ProjectPaymentStageForm) => {
    const next = cm.stageForms.map((f) =>
      f.id === form.id ? { ...f, checked: !f.checked, updatedAt: new Date().toISOString() } : f
    );
    await persistForms(next);
  };

  const handleApplyTemplate = (templateId: string) => {
    if (!activeForm) return;
    const tpl = cm.templates.find((t) => t.id === templateId);
    if (!tpl) return;
    const rendered = renderTemplateWithProjectData(tpl.content, project, {
      stageLabel: activeForm.stageLabel,
      percent: draftPercent,
      amount: draftAmount,
    });
    setDraftContent(rendered);
    setFeedback({
      type: 'ok',
      text: `Đã áp dụng mẫu "${tpl.title}" và tự động điền dữ liệu Hợp đồng.`,
    });
  };

  const handleSaveDraftEdits = async (invalidateAudit = true) => {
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
              ...(invalidateAudit
                ? {
                    auditPassed: false,
                    auditErrorCount: undefined,
                  }
                : {}),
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
              ? 'Đã lưu chỉnh sửa & gửi lại cho Kế toán kiểm tra.'
              : 'Đã lưu nội dung biểu mẫu. Hãy chạy [🔍 AI Kiểm tra khớp Hợp đồng] trước khi in ấn.',
        });
      } else {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu biểu mẫu.' });
      }
    } finally {
      setBusySave(false);
    }
  };

  const handleRunAiCrossCheck = async () => {
    if (!activeForm) return;
    setBusyAudit(true);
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
      setBusyAudit(false);
    }
  };

  const handleSaveStandardAndPrint = async () => {
    if (!activeForm) return;
    if (!activeForm.auditPassed || (activeForm.auditErrorCount ?? 1) > 0) {
      setFeedback({
        type: 'err',
        text: 'Nút [Lưu bản chuẩn & In ấn] bị KHÓA cho đến khi AI Kiểm tra đạt 0 lỗi.',
      });
      return;
    }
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
    await persistForms(next);

    // Tạo trang in A4 sạch đẹp qua iframe ẩn (không dùng window.open bị chặn trong iframe)
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      const escapedContent = draftContent
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br/>');
      doc.open();
      doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${draftTitle}</title>
        <style>
          body { font-family: 'Times New Roman', serif; font-size: 13pt; line-height: 1.6; color: #111; padding: 24mm 20mm; }
          .meta { font-size: 10pt; color: #555; border-bottom: 1px solid #ccc; padding-bottom: 8px; margin-bottom: 18px; }
          .content { white-space: normal; }
          .sig { margin-top: 42px; display: flex; justify-content: space-between; font-weight: bold; }
          .sig div { width: 45%; text-align: center; }
        </style></head><body>
        <div class="meta">Dự án: <strong>${project.code} — ${project.name}</strong> · Chủ đầu tư: ${project.client} · Đã kiểm định 0 lỗi lúc ${formatDateVN(nowIso)}</div>
        <div class="content">${escapedContent}</div>
        <div class="sig"><div>ĐẠI DIỆN CHỦ ĐẦU TƯ<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small></div><div>ĐẠI DIỆN CÔNG TY CỔ PHẦN NIKKOH VIỆT NAM<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small></div></div>
      </body></html>`);
      doc.close();
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => document.body.removeChild(iframe), 1500);
    }
    setFeedback({
      type: 'ok',
      text: 'Đã lưu Bản Chuẩn (0 lỗi) và mở hộp thoại In ấn A4.',
    });
  };

  const handleUploadSettlementSheet = async (file?: File | null) => {
    if (!file) return;
    setBusySettlementUpload(true);
    setFeedback(null);
    try {
      const uploadRes = await uploadFileToNikkohStorage(
        file,
        'settlement-sheets',
        project.id
      );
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

      // Đồng bộ 2 chiều ngay sang Hợp đồng CĐT / KT-02 / Quỹ thưởng
      if (onUpdateClientPaymentTerms) {
        await onUpdateClientPaymentTerms(project.id, {
          terms: nextTerms,
        });
      }

      // Tự động điền lại toàn bộ các biểu mẫu Quyết toán GĐ 3 với số liệu mới trích xuất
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
        const tpl = cm.templates.find((t) => t.id === f.templateId);
        const sourceText = tpl?.content || f.content;
        const autoFilled = renderTemplateWithProjectData(sourceText, updatedProjectSnapshot, {
          stageLabel: f.stageLabel,
          percent: f.percent,
          amount: payableForSettlement,
        });
        return {
          ...f,
          amount: payableForSettlement,
          content: autoFilled,
          auditPassed: false,
          auditErrorCount: undefined,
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

      const refreshedActive = updatedForms.find((f) => f.id === activeForm?.id);
      if (refreshedActive) {
        setDraftContent(refreshedActive.content);
        setDraftAmount(refreshedActive.amount ?? payableForSettlement);
      }

      setFeedback({
        type: 'ok',
        text: `AI đã đọc Bảng giá trị Quyết toán (${formatVND(computedFinal)}), tự động điền toàn bộ biểu mẫu GĐ 3 và đồng bộ sang Tab Hợp đồng CĐT & Quỹ thưởng!`,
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
        text: `Đã giao xử lý "${updatedForm.title}" cho ${assignee.name} (${getRoleShortLabel(assignee.role)}) và bắn thông báo tới tài khoản đích danh.`,
      });
    }
  };

  const canEditCurrent = canEditStageForm(currentUser, activeForm);
  const isFormModifiedSinceAudit =
    activeForm &&
    (draftTitle !== activeForm.title ||
      draftContent !== activeForm.content ||
      draftAmount !== (activeForm.amount ?? 0));
  const isPrintUnlocked = Boolean(
    activeForm &&
      activeForm.auditPassed &&
      (activeForm.auditErrorCount ?? 1) === 0 &&
      !isFormModifiedSinceAudit
  );

  return (
    <div className="space-y-4">
      {/* 1. CẢNH BÁO CHUYỂN MÀU GRADIENT (CHỈ HIỂN THỊ CHO GIÁM ĐỐC, KẾ TOÁN, GĐDA, PM) */}
      {canSeeGradientWarnings && phase === 'STAGE_2' && stage2Warnings.length > 0 && (
        <div className="space-y-2.5">
          {stage2Warnings.map((w) => (
            <div
              key={w.stageKey}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="text-xs font-extrabold text-slate-900">{w.warning.label}</span>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${w.warning.badgeClass}`}>
                    Dự kiến: {formatDateVN(w.expectedDate)} · {formatVND(w.amount)}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  Cảnh báo trước 5 ngày (Giám đốc · Kế toán · GĐDA · PM)
                </span>
              </div>
              <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/80">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.max(10, w.warning.percent)}%`,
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
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="text-xs font-extrabold text-slate-900">{stage3Warning.label}</span>
              <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${stage3Warning.badgeClass}`}>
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
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/80">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.max(stage3Warning.active ? 10 : 0, stage3Warning.percent)}%`,
                background: stage3Warning.cssGradient,
              }}
            />
          </div>
          <div className="text-[11px] text-slate-500">
            Thanh cảnh báo tự động chạy từ trước ngày kết thúc thi công ({formatDateVN(project.preliminarySchedule?.constructionEnd || project.endDate)}) 5 ngày liên tục cho tới ngày dự kiến hoàn tất Quyết toán.
          </div>
        </div>
      )}

      {/* 2. GIAI ĐOẠN 3: TẢI BẢNG GIÁ TRỊ QUYẾT TOÁN (EXCEL/PDF) -> AI TỰ ĐIỀN BIỂU MẪU & ĐỒNG BỘ 2 CHIỀU */}
      {phase === 'STAGE_3' && (
        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-extrabold text-indigo-950">
              <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
              <span>Tải Bảng giá trị Quyết toán (Excel / PDF) → AI tự điền &amp; đồng bộ 2 chiều</span>
            </div>
            <p className="text-xs text-slate-600">
              PM / GĐDA tải lên Bảng giá trị Quyết toán đã chốt với CĐT. AI tự bóc tách giá trị quyết toán &amp; phụ lục, điền tự động vào toàn bộ biểu mẫu GĐ 3 và cập nhật thẳng sang <strong>Tab Hợp đồng CĐT · KT-02 · Quỹ thưởng</strong>.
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
                onChange={(e) => void handleUploadSettlementSheet(e.target.files?.[0])}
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

      {/* 3. CHECKLIST (BẢNG TICK) + EDITOR + AI CROSS-CHECK + KHÓA IN ẤN + GIAO VIỆC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Cột trái: Checklist biểu mẫu */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-slate-900">
                {phase === 'STAGE_2'
                  ? 'Checklist Hồ sơ Tạm ứng & Thanh toán (GĐ 2)'
                  : 'Checklist Hồ sơ Quyết toán & Nghiệm thu (GĐ 3)'}
              </h4>
              <p className="text-[11px] text-slate-500">
                Tự lọc theo điều khoản Hợp đồng đã ký · Tick hoàn thành từng mẫu
              </p>
            </div>
            {canEditCurrent && (
              <button
                type="button"
                onClick={() => void handleAddForm()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm mẫu
              </button>
            )}
          </div>

          <div className="space-y-2">
            {forms.map((form) => {
              const isSelected = activeForm?.id === form.id;
              const isAssignedToMe = form.assignedToUserId === currentUser.id;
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
                        title="Đánh dấu hoàn thành"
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
                      {form.auditPassed && (form.auditErrorCount ?? 1) === 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          <ShieldCheck className="w-3 h-3" /> 0 lỗi
                        </span>
                      ) : typeof form.auditErrorCount === 'number' && form.auditErrorCount > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                          {form.auditErrorCount} lỗi
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold">
                          Chưa kiểm AI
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
                        👤 Giao việc xử lý
                      </button>
                      {forms.length > 1 && (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            const next = cm.stageForms.filter((f) => f.id !== form.id);
                            await persistForms(next);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Xóa mẫu"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Cột phải: Soạn thảo biểu mẫu, Kiểm tra AI khớp HĐ & Khóa in ấn */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3.5">
          {!activeForm ? (
            <div className="text-center py-12 text-xs text-slate-500">
              Chọn một biểu mẫu ở cột bên trái để soạn thảo và kiểm tra AI.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="space-y-0.5">
                  <div className="text-sm font-extrabold text-slate-900">
                    Soạn thảo &amp; Đối chiếu Hợp đồng gốc
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {currentUser.role === 'ACCOUNTANT'
                      ? 'Kế toán có toàn quyền Edit trực tiếp mọi số liệu & câu chữ trước khi kiểm tra AI.'
                      : 'Điền dữ liệu từ Kho Form Mẫu → Chạy AI Kiểm tra đạt 0 lỗi để mở khóa In ấn.'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activeForm.templateId ?? ''}
                    disabled={!canEditCurrent}
                    onChange={(e) => handleApplyTemplate(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium max-w-[210px]"
                  >
                    <option value="">Chọn từ Kho Form Mẫu...</option>
                    {cm.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.owner === 'CLIENT' ? 'CĐT' : 'Nikkoh'}] {t.title}
                      </option>
                    ))}
                  </select>
                  {canEditCurrent && (
                    <button
                      type="button"
                      onClick={() => {
                        const tpl = cm.templates.find((t) => t.id === activeForm.templateId);
                        const baseText = tpl?.content || draftContent;
                        setDraftContent(
                          renderTemplateWithProjectData(baseText, project, {
                            stageLabel: activeForm.stageLabel,
                            percent: draftPercent,
                            amount: draftAmount,
                          })
                        );
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Điền tự động
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-6">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Tên biểu mẫu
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

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Nội dung biểu mẫu (Chỉnh sửa trực tiếp — Hỗ trợ biến động &#123;&#123;Ten_CDT&#125;&#125;, &#123;&#123;So_HD&#125;&#125;, &#123;&#123;Gia_Tri_Dot&#125;&#125;, &#123;&#123;Bang_Chu&#125;&#125;)
                </label>
                <textarea
                  rows={11}
                  value={draftContent}
                  disabled={!canEditCurrent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono leading-relaxed disabled:bg-slate-50"
                />
              </div>

              {/* Thanh nút thao tác chính: Lưu nháp / AI Kiểm tra / Lưu bản chuẩn & In ấn (KHÓA tới khi 0 lỗi) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {canEditCurrent && (
                    <button
                      type="button"
                      disabled={busySave}
                      onClick={() => void handleSaveDraftEdits(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {activeForm.assignedToUserId === currentUser.id
                        ? 'Lưu & Nộp lại Kế toán'
                        : 'Lưu chỉnh sửa'}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyAudit}
                    data-testid={`ai-crosscheck-btn-${activeForm.id}`}
                    onClick={() => void handleRunAiCrossCheck()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {busyAudit ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        AI đang đối chiếu Hợp đồng...
                      </>
                    ) : (
                      <>
                        <SearchCheck className="w-4 h-4" />
                        🔍 AI Kiểm tra khớp Hợp đồng
                      </>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!isPrintUnlocked}
                  data-testid={`save-print-btn-${activeForm.id}`}
                  onClick={() => void handleSaveStandardAndPrint()}
                  title={
                    isPrintUnlocked
                      ? 'Biểu mẫu đã đạt 0 lỗi — Bấm để Lưu bản chuẩn & In ấn'
                      : 'Khóa: Phải chạy [AI Kiểm tra khớp Hợp đồng] đạt 0 lỗi (không chỉnh sửa thêm sau khi kiểm) mới được In ấn'
                  }
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                    isPrintUnlocked
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm cursor-pointer'
                      : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  {isPrintUnlocked ? (
                    <>
                      <Printer className="w-4 h-4" />
                      Lưu bản chuẩn &amp; In ấn
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Lưu bản chuẩn &amp; In ấn (Khóa — Cần 0 lỗi AI)
                    </>
                  )}
                </button>
              </div>

              {/* Kết quả báo lỗi AI Kiểm tra khớp Hợp đồng */}
              {activeForm.lastAuditAt && (
                <div
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    isPrintUnlocked
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-rose-200 bg-rose-50/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                    <span className={isPrintUnlocked ? 'text-emerald-900' : 'text-rose-900'}>
                      {isPrintUnlocked ? (
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ĐẠT CHUẨN 0 LỖI — Đã mở khóa Lưu bản chuẩn &amp; In ấn
                        </span>
                      ) : isFormModifiedSinceAudit ? (
                        'Nội dung vừa thay đổi — Vui lòng bấm [🔍 AI Kiểm tra khớp Hợp đồng] lại để mở khóa in ấn'
                      ) : (
                        `PHÁT HIỆN ${activeForm.auditErrorCount ?? 0} LỖI — Đang khóa nút In ấn cho tới khi sửa hết lỗi`
                      )}
                    </span>
                    <span className="text-[10px] font-normal text-slate-500">
                      Kiểm lúc: {formatDateVN(activeForm.lastAuditAt)}
                    </span>
                  </div>

                  {activeForm.auditSummary && (
                    <p className="text-xs text-slate-700">{activeForm.auditSummary}</p>
                  )}

                  {!isPrintUnlocked && !isFormModifiedSinceAudit && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                      {[
                        {
                          label: '1. Lỗi Chính tả / Biến mẫu',
                          items: activeForm.spellingErrors ?? [],
                        },
                        {
                          label: '2. Lỗi Format / Thể thức',
                          items: activeForm.formatErrors ?? [],
                        },
                        {
                          label: '3. Lệch Hợp đồng gốc',
                          items: activeForm.mismatchErrors ?? [],
                        },
                      ].map((group) => (
                        <div
                          key={group.label}
                          className="rounded-lg border border-rose-200/80 bg-white p-2.5 space-y-1.5"
                        >
                          <div className="font-bold text-rose-800">
                            {group.label} ({group.items.length})
                          </div>
                          {group.items.length === 0 ? (
                            <div className="text-emerald-700">✓ Không có lỗi</div>
                          ) : (
                            <ul className="space-y-1.5">
                              {group.items.map((err, idx) => (
                                <li
                                  key={idx}
                                  className="border-t border-slate-100 pt-1 text-slate-700"
                                >
                                  <div className="font-semibold text-slate-900">
                                    {err.location}: {err.excerpt}
                                  </div>
                                  <div className="text-indigo-700">→ Gợi ý: {err.suggestion}</div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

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
