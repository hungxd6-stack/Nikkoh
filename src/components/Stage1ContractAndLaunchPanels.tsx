import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookTemplate,
  Calendar,
  CheckCircle2,
  FileCheck2,
  FileSearch,
  FileUp,
  Loader2,
  Plus,
  Rocket,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  PreliminaryScheduleData,
  Project,
  ProjectContractManagement,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
  UserAccount,
} from '../types/nikkoh';
import {
  canEditPreliminarySchedule,
  canIssueLaunchOrder,
  canViewContractAndPaymentWarnings,
  computeStage1ContractGradient,
  extractTemplatePlaceholders,
  getEffectiveContractManagement,
  isLaunchOrderActive,
  renderTemplateWithProjectData,
  SUPPORTED_TEMPLATE_PLACEHOLDERS,
} from '../utils/contractWorkflow';
import {
  auditContractDraftWithAi,
  extractPreliminaryScheduleWithAi,
  extractSignedContractTermsWithAi,
  extractTemplateTextFromFile,
} from '../services/contractAiService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../utils/clientPayments';
import { formatDateVN, formatVND } from '../utils/formatters';

interface Stage1ScheduleProps {
  project: Project;
  currentUser: UserAccount;
  onSavePreliminarySchedule?: (
    projectId: string,
    schedule: PreliminaryScheduleData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onIssueLaunchOrder?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const Stage1PreliminaryScheduleAndLaunchPanel: React.FC<Stage1ScheduleProps> = ({
  project,
  currentUser,
  onSavePreliminarySchedule,
  onIssueLaunchOrder,
}) => {
  const canEdit = canEditPreliminarySchedule(currentUser);
  const canLaunch = canIssueLaunchOrder(currentUser);

  const initial = project.preliminarySchedule ?? {};
  const [draft, setDraft] = useState<PreliminaryScheduleData>({
    prepContractStart: initial.prepContractStart ?? project.startDate ?? '',
    prepContractEnd: initial.prepContractEnd ?? project.initiationData?.clientContract?.expectedSignDate ?? '',
    shopDrawingStart: initial.shopDrawingStart ?? '',
    shopDrawingEnd: initial.shopDrawingEnd ?? '',
    registrationStart: initial.registrationStart ?? '',
    registrationEnd: initial.registrationEnd ?? '',
    constructionStart: initial.constructionStart ?? project.startDate ?? '',
    constructionEnd: initial.constructionEnd ?? project.endDate ?? '',
    sourceFileUrl: initial.sourceFileUrl,
    sourceFileName: initial.sourceFileName,
    milestones: initial.milestones ?? [],
  });

  const [launchNote, setLaunchNote] = useState('');
  const [busyAi, setBusyAi] = useState(false);
  const [busySave, setBusySave] = useState(false);
  const [busyLaunch, setBusyLaunch] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const launchActive = isLaunchOrderActive(project.launchOrder);

  const handleUploadScheduleFile = async (file?: File | null) => {
    if (!file) return;
    setBusyAi(true);
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'preliminary-schedules', project.id);
      if (!up.ok || !up.publicUrl) {
        setFeedback({ type: 'err', text: up.error || 'Không thể tải file Tiến độ sơ bộ.' });
        return;
      }
      const aiRes = await extractPreliminaryScheduleWithAi(file);
      if (!aiRes.ok || !aiRes.data) {
        setDraft((prev) => ({
          ...prev,
          sourceFileUrl: up.publicUrl!,
          sourceFileName: up.fileName || file.name,
        }));
        setFeedback({
          type: 'err',
          text:
            aiRes.error ||
            'Đã lưu file Tiến độ sơ bộ nhưng AI chưa đọc được ngày tự động — vui lòng nhập tay bên dưới.',
        });
        return;
      }
      const ext = aiRes.data;
      const merged: PreliminaryScheduleData = {
        prepContractStart: ext.prepContractStart || draft.prepContractStart,
        prepContractEnd: ext.prepContractEnd || draft.prepContractEnd,
        shopDrawingStart: ext.shopDrawingStart || draft.shopDrawingStart,
        shopDrawingEnd: ext.shopDrawingEnd || draft.shopDrawingEnd,
        registrationStart: ext.registrationStart || draft.registrationStart,
        registrationEnd: ext.registrationEnd || draft.registrationEnd,
        constructionStart: ext.constructionStart || draft.constructionStart,
        constructionEnd: ext.constructionEnd || draft.constructionEnd,
        sourceFileUrl: up.publicUrl,
        sourceFileName: up.fileName || file.name,
        milestones: ext.milestones ?? draft.milestones ?? [],
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      setDraft(merged);
      if (onSavePreliminarySchedule) {
        await onSavePreliminarySchedule(project.id, merged);
      }
      setFeedback({
        type: 'ok',
        text: `AI đã đọc file "${file.name}" và cập nhật tự động các mốc Tiến độ sơ bộ lên hệ thống cảnh báo.`,
      });
    } finally {
      setBusyAi(false);
    }
  };

  const handleSaveManual = async () => {
    if (!onSavePreliminarySchedule) return;
    setBusySave(true);
    try {
      const res = await onSavePreliminarySchedule(project.id, {
        ...draft,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu Tiến độ sơ bộ.' });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Đã lưu Tiến độ sơ bộ & đồng bộ sang hệ thống cảnh báo tiến trình Hợp đồng / Quyết toán.',
        });
      }
    } finally {
      setBusySave(false);
    }
  };

  const handleTriggerLaunchOrder = async () => {
    if (!onIssueLaunchOrder) return;
    setBusyLaunch(true);
    try {
      const res = await onIssueLaunchOrder(project.id, launchNote);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể ban hành Lệnh Khởi Công.' });
      } else {
        setLaunchNote('');
        setFeedback({
          type: 'ok',
          text: '🚀 Đã ban hành Lệnh Khởi Công 12h! PM & đội dự án đã được mở khóa triển khai thi công, lập PR/PO và trình mẫu ngay lập tức.',
        });
      }
    } finally {
      setBusyLaunch(false);
    }
  };

  return (
    <div className="space-y-4">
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

      {/* Khối 1: Lệnh Khởi Công 12h (CHỈ GIÁM ĐỐC) */}
      <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50/70 to-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Rocket className="w-5 h-5 text-orange-600" />
              <h4 className="text-sm font-extrabold text-slate-900">
                Lệnh Khởi Công — Đồng ý thực hiện dự án (Ghim thông báo 12 giờ)
              </h4>
            </div>
            <p className="text-xs text-slate-700 max-w-2xl">
              Khi Giám đốc bấm <strong>🚀 Đồng ý thực hiện dự án</strong>, hệ thống lập tức mở khóa cho PM &amp; nhân sự triển khai công trình, lập PR/PO, trình duyệt vật tư mà không cần chờ xong Hợp đồng / Tạm ứng đợt 1 (cảnh báo hoàn thiện Hợp đồng vẫn chạy song song), đồng thời ghim Banner đếm ngược <strong>12 giờ</strong> tới toàn bộ nhân sự liên quan.
            </p>
          </div>
          {launchActive && project.launchOrder && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-extrabold">
              <CheckCircle2 className="w-4 h-4" />
              Đang có hiệu lực (Giám đốc {project.launchOrder.issuedByName})
            </span>
          )}
        </div>

        {canLaunch ? (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <input
              type="text"
              value={launchNote}
              onChange={(e) => setLaunchNote(e.target.value)}
              placeholder="Ghi chú chỉ đạo khởi công của Giám đốc (không bắt buộc)..."
              className="flex-1 min-w-[240px] px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
            />
            <button
              type="button"
              disabled={busyLaunch}
              data-testid="director-issue-launch-order-btn"
              onClick={() => void handleTriggerLaunchOrder()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-orange-600 to-rose-600 hover:from-orange-700 hover:to-rose-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-md cursor-pointer shrink-0"
            >
              <Rocket className="w-4 h-4" />
              {busyLaunch
                ? 'Đang phát lệnh...'
                : launchActive
                ? '🚀 Phát lại Lệnh Khởi Công (12h)'
                : '🚀 Đồng ý thực hiện dự án'}
            </button>
          </div>
        ) : (
          <div className="text-[11px] font-semibold text-amber-900 bg-white/70 border border-amber-200 rounded-lg px-3 py-1.5 inline-block">
            Nút phát Lệnh Khởi Công chỉ hiển thị cho tài khoản Giám đốc (SUPER_ADMIN).
          </div>
        )}
      </div>

      {/* Khối 2: Tiến độ sơ bộ (Tải Excel/PDF/Ảnh -> AI bóc tách HOẶC nhập tay) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-indigo-600" />
              Tiến độ sơ bộ (GĐ Chuẩn bị &amp; GĐ Thi công)
            </h4>
            <p className="text-xs text-slate-500">
              Giám đốc / GĐDA tải file Excel, PDF, Ảnh chụp tiến độ để AI tự đọc các mốc ngày hoặc nhập tay trực tiếp.
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer">
                {busyAi ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    AI đang trích xuất...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Tải file Tiến độ &amp; AI đọc mốc
                  </>
                )}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf,image/*"
                  disabled={busyAi}
                  onChange={(e) => void handleUploadScheduleFile(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                disabled={busySave}
                onClick={() => void handleSaveManual()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {busySave ? 'Đang lưu...' : 'Lưu Tiến độ sơ bộ'}
              </button>
            </div>
          )}
        </div>

        {draft.sourceFileUrl && (
          <div className="text-xs text-indigo-700 font-semibold flex items-center gap-1.5">
            <FileUp className="w-3.5 h-3.5" />
            File Tiến độ sơ bộ đã tải:{' '}
            <a href={draft.sourceFileUrl} target="_blank" rel="noreferrer" className="underline">
              {draft.sourceFileName || 'Xem tệp'}
            </a>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Thời gian chuẩn bị */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="font-extrabold text-slate-800 uppercase tracking-wide text-[11px]">
              1. Thời gian chuẩn bị (Hợp đồng · Shop-drawing · ĐK Thi công)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Hợp đồng — Bắt đầu
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.prepContractStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, prepContractStart: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Hợp đồng — Hạn ký xong
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.prepContractEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, prepContractEnd: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Shop-drawing — Bắt đầu
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.shopDrawingStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, shopDrawingStart: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Shop-drawing — Hạn duyệt
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.shopDrawingEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, shopDrawingEnd: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  ĐK Thi công BQL — Bắt đầu
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.registrationStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, registrationStart: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  ĐK Thi công BQL — Hoàn tất
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.registrationEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, registrationEnd: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Thời gian thi công */}
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
            <div className="font-extrabold text-indigo-900 uppercase tracking-wide text-[11px]">
              2. Thời gian thi công chính thức (Start → End)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ngày bắt đầu thi công
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.constructionStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, constructionStart: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular font-bold disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ngày kết thúc thi công
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.constructionEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, constructionEnd: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular font-bold disabled:bg-slate-100"
                />
              </div>
            </div>
            <div className="rounded-lg bg-white border border-indigo-100 p-2.5 text-[11px] text-slate-600">
              Mốc <strong>Ngày kết thúc thi công</strong> sẽ tự động làm căn cứ kích hoạt <strong>Thanh cảnh báo Quyết toán (Xanh → Đỏ)</strong> bắt đầu từ trước 5 ngày kết thúc thi công trong Giai đoạn 3.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface Stage1ContractAiProps {
  project: Project;
  currentUser: UserAccount;
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const Stage1ContractAiAndTemplatesPanel: React.FC<Stage1ContractAiProps> = ({
  project,
  currentUser,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
}) => {
  // CHỈ 4 vai trò (Giám đốc, Kế toán, GĐDA, PM) được thấy thanh cảnh báo HĐ, AI Rà soát HĐ & Kho Form Mẫu
  if (!canViewContractAndPaymentWarnings(currentUser)) {
    return null;
  }

  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const todayStr = new Date().toISOString().slice(0, 10);
  const contractGradient = useMemo(
    () => computeStage1ContractGradient(project, todayStr),
    [project, todayStr]
  );

  const [draftPasteText, setDraftPasteText] = useState('');
  const [busyAudit, setBusyAudit] = useState(false);
  const [busyCompleteSign, setBusyCompleteSign] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Kho Form Mẫu state
  const [showNewTpl, setShowNewTpl] = useState(false);
  const [tplOwner, setTplOwner] = useState<'CLIENT' | 'NIKKOH'>('CLIENT');
  const [tplPhase, setTplPhase] = useState<'STAGE_2' | 'STAGE_3' | 'BOTH'>('BOTH');
  const [tplTitle, setTplTitle] = useState('');
  const [tplContent, setTplContent] = useState('');
  const [tplFileName, setTplFileName] = useState('');
  const [tplFileUrl, setTplFileUrl] = useState('');

  const handleAuditDraftFile = async (file?: File | null) => {
    if (!file) return;
    setBusyAudit(true);
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'contract-drafts', project.id);
      const aiRes = await auditContractDraftWithAi({
        file,
        fileUrl: up.ok ? up.publicUrl : undefined,
      });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({ type: 'err', text: aiRes.error || 'AI không thể rà soát dự thảo Hợp đồng.' });
        return;
      }
      await onSaveContractManagement(project.id, {
        ...cm,
        draftAuditReport: aiRes.data,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
      setFeedback({
        type: 'ok',
        text: `🤖 AI đã hoàn tất rà soát "${file.name}" theo 4 nhóm lỗi (Chính tả · Format · Không khớp · Điều khoản bất lợi).`,
      });
    } finally {
      setBusyAudit(false);
    }
  };

  const handleAuditPastedText = async () => {
    if (!draftPasteText.trim()) return;
    setBusyAudit(true);
    setFeedback(null);
    try {
      const aiRes = await auditContractDraftWithAi({ draftText: draftPasteText });
      if (!aiRes.ok || !aiRes.data) {
        setFeedback({ type: 'err', text: aiRes.error || 'AI không thể rà soát nội dung.' });
        return;
      }
      await onSaveContractManagement(project.id, {
        ...cm,
        draftAuditReport: aiRes.data,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
      setFeedback({
        type: 'ok',
        text: '🤖 AI đã hoàn tất rà soát dự thảo Hợp đồng theo 4 nhóm lỗi.',
      });
    } finally {
      setBusyAudit(false);
    }
  };

  const handleCompleteSignedContract = async (file?: File | null) => {
    if (!file) return;
    setBusyCompleteSign(true);
    setFeedback(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'signed-contracts', project.id);
      if (!up.ok || !up.publicUrl) {
        setFeedback({ type: 'err', text: up.error || 'Không thể tải bản Hợp đồng đã ký.' });
        return;
      }

      const aiRes = await extractSignedContractTermsWithAi(file);
      const ext = aiRes.ok ? aiRes.data : undefined;

      // Đồng bộ điều khoản thanh toán trích xuất sang clientPaymentTerms
      if (ext && onUpdateClientPaymentTerms) {
        const baseTerms = normalizeClientPaymentTerms(project);
        const nextTerms: ClientPaymentTerms = {
          ...baseTerms,
          advance1Percent: ext.advance1Percent ?? baseTerms.advance1Percent,
          payment2Percent: ext.payment2Percent ?? baseTerms.payment2Percent,
          expectedAdvance1Date: ext.expectedAdvance1Date || baseTerms.expectedAdvance1Date,
          expectedPayment2Date: ext.expectedPayment2Date || baseTerms.expectedPayment2Date,
          expectedSettlementDate: ext.expectedSettlementDate || baseTerms.expectedSettlementDate,
          clientVatRatePercent: ext.vatPercent ?? baseTerms.clientVatRatePercent,
        };
        await onUpdateClientPaymentTerms(project.id, { terms: nextTerms });
      }

      // Tạo danh sách biểu mẫu yêu cầu GĐ 2 & GĐ 3 từ điều khoản Hợp đồng
      const schedule = calculateClientPaymentSchedule(project);
      const adv1 = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
      const pay2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');
      const sett = schedule.stages.find((s) => s.stage === 'SETTLEMENT');
      const nowIso = new Date().toISOString();

      let nextStageForms: ProjectPaymentStageForm[] = cm.stageForms;
      if (ext && (ext.requiredStage2Forms.length > 0 || ext.requiredStage3Forms.length > 0)) {
        const tpl2 = cm.templates.find((t) => t.phase === 'STAGE_2') ?? cm.templates[0];
        const tpl3 = cm.templates.find((t) => t.phase === 'STAGE_3') ?? cm.templates[0];

        const generated2: ProjectPaymentStageForm[] = ext.requiredStage2Forms.map((item, idx) => {
          const isAdv = item.stageKey === 'ADVANCE_1';
          const pct = isAdv ? ext.advance1Percent ?? adv1?.percent ?? 30 : ext.payment2Percent ?? pay2?.percent ?? 40;
          const amt = isAdv ? adv1?.expectedAmount ?? 0 : pay2?.expectedAmount ?? 0;
          const stageLabel = isAdv ? `Đợt 1 — Tạm ứng (${pct}%)` : `Đợt 2 — Thanh toán tiến độ (${pct}%)`;
          return {
            id: `form-ai-s2-${Date.now()}-${idx}`,
            phase: 'STAGE_2',
            stageKey: isAdv ? 'ADVANCE_1' : 'PAYMENT_2',
            stageLabel,
            templateId: tpl2?.id,
            title: item.title,
            content: renderTemplateWithProjectData(tpl2?.content || '', project, {
              stageLabel,
              percent: pct,
              amount: amt,
            }),
            amount: amt,
            percent: pct,
            checked: false,
            expectedDate: isAdv ? ext.expectedAdvance1Date || adv1?.expectedDate : ext.expectedPayment2Date || pay2?.expectedDate,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          };
        });

        const generated3: ProjectPaymentStageForm[] = ext.requiredStage3Forms.map((item, idx) => {
          const pct = ext.settlementPercent ?? sett?.percent ?? 25;
          const amt = sett?.expectedAmount ?? 0;
          const stageLabel = `Đợt 3 — Quyết toán (${pct}%)`;
          return {
            id: `form-ai-s3-${Date.now()}-${idx}`,
            phase: 'STAGE_3',
            stageKey: 'SETTLEMENT',
            stageLabel,
            templateId: tpl3?.id,
            title: item.title,
            content: renderTemplateWithProjectData(tpl3?.content || '', project, {
              stageLabel,
              percent: pct,
              amount: amt,
            }),
            amount: amt,
            percent: pct,
            checked: false,
            expectedDate: ext.expectedSettlementDate || sett?.expectedDate,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          };
        });

        if (generated2.length > 0 || generated3.length > 0) {
          nextStageForms = [
            ...(generated2.length > 0 ? generated2 : cm.stageForms.filter((f) => f.phase === 'STAGE_2')),
            ...(generated3.length > 0 ? generated3 : cm.stageForms.filter((f) => f.phase === 'STAGE_3')),
          ];
        }
      }

      const nextCm: ProjectContractManagement = {
        ...cm,
        status: 'SIGNED',
        contractNumber: ext?.contractNumber || cm.contractNumber,
        signedDate: ext?.signedDate || todayStr,
        signedFileUrl: up.publicUrl,
        signedFileName: up.fileName || file.name,
        clientTaxCode: ext?.clientTaxCode || cm.clientTaxCode,
        clientAddress: ext?.clientAddress || cm.clientAddress,
        clientRepresentative: ext?.clientRepresentative || cm.clientRepresentative,
        clientBankAccount: ext?.clientBankAccount || cm.clientBankAccount,
        clientBankName: ext?.clientBankName || cm.clientBankName,
        extractedPaymentSummary: ext?.summary || cm.extractedPaymentSummary,
        stageForms: nextStageForms,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };
      await onSaveContractManagement(project.id, nextCm);
      setFeedback({
        type: 'ok',
        text: `✓ Đã xác nhận Hoàn thành ký Hợp đồng (${file.name})! AI đã trích xuất điều khoản thanh toán & tự động tạo Checklist biểu mẫu cho Giai đoạn 2 và 3.`,
      });
    } finally {
      setBusyCompleteSign(false);
    }
  };

  const handleUploadTemplateFile = async (file?: File | null) => {
    if (!file) return;
    const up = await uploadFileToNikkohStorage(file, 'contract-templates', project.id);
    const extractedText = await extractTemplateTextFromFile(file);
    setTplFileName(up.ok ? up.fileName || file.name : file.name);
    if (up.ok && up.publicUrl) setTplFileUrl(up.publicUrl);
    if (!tplTitle.trim()) {
      setTplTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    setTplContent(extractedText);
  };

  const handleSaveNewTemplate = async () => {
    if (!tplTitle.trim() || !tplContent.trim()) return;
    const newTpl: ProjectDocumentTemplate = {
      id: `tpl-${Date.now()}`,
      owner: tplOwner,
      phase: tplPhase,
      title: tplTitle.trim(),
      fileName: tplFileName || undefined,
      fileUrl: tplFileUrl || undefined,
      content: tplContent,
      placeholders: extractTemplatePlaceholders(tplContent),
      uploadedByName: currentUser.name,
      uploadedAt: new Date().toISOString(),
    };
    await onSaveContractManagement(project.id, {
      ...cm,
      templates: [newTpl, ...cm.templates],
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    });
    setShowNewTpl(false);
    setTplTitle('');
    setTplContent('');
    setTplFileName('');
    setTplFileUrl('');
    setFeedback({
      type: 'ok',
      text: `Đã lưu biểu mẫu "${newTpl.title}" vào Kho Form Mẫu (sử dụng xuyên suốt GĐ 2 & 3).`,
    });
  };

  const report = cm.draftAuditReport;

  return (
    <div className="space-y-4">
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

      {/* 1. Thanh Tiến trình Hoàn thiện Hợp đồng chuyển màu Gradient (Xanh -> Đỏ) & Nút Hoàn thành ký HĐ */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold text-slate-900">
                {contractGradient.label}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${contractGradient.badgeClass}`}
              >
                {contractGradient.subLabel}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              Hiển thị riêng cho Giám đốc · Kế toán · GĐDA · PM · Tải bản Hợp đồng đã ký để AI tự trích xuất điều khoản thanh toán
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer shrink-0">
            {busyCompleteSign ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                AI đang đọc điều khoản HĐ...
              </>
            ) : (
              <>
                <FileCheck2 className="w-4 h-4" />
                ✓ Hoàn thành ký Hợp đồng (Tải bản ký &amp; AI đọc)
              </>
            )}
            <input
              type="file"
              accept=".pdf,.docx,image/*"
              disabled={busyCompleteSign}
              onChange={(e) => void handleCompleteSignedContract(e.target.files?.[0])}
              className="hidden"
            />
          </label>
        </div>

        <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${Math.max(10, contractGradient.percent)}%`,
              background: contractGradient.cssGradient,
            }}
          />
        </div>

        {cm.signedFileUrl && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Bản Hợp đồng đã ký:</strong>{' '}
              <a
                href={cm.signedFileUrl}
                target="_blank"
                rel="noreferrer"
                className="underline font-bold text-emerald-800"
              >
                {cm.signedFileName || 'Xem Hợp đồng'}
              </a>
              {cm.contractNumber && ` · Số HĐ: ${cm.contractNumber}`}
              {cm.extractedPaymentSummary && (
                <span className="block text-[11px] text-emerald-800 mt-0.5">
                  AI trích xuất: {cm.extractedPaymentSummary}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 2. AI Rà soát Hợp đồng (4 nhóm lỗi: Chính tả · Format · Thông tin không khớp · Điều khoản bất lợi) */}
      <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <FileSearch className="w-4 h-4 text-indigo-600" />
              🤖 AI Rà soát Dự thảo Hợp đồng (Bảo vệ quyền lợi Nikkoh)
            </h4>
            <p className="text-xs text-slate-500">
              Quét file Word (.docx), PDF, Ảnh hoặc văn bản dự thảo để báo 4 nhóm: <strong>Chính tả</strong>, <strong>Format/Đánh số</strong>, <strong>Thông tin không khớp</strong>, và <strong>⚠️ Điều khoản bất lợi cho Nikkoh</strong>.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm cursor-pointer shrink-0">
            {busyAudit ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                AI đang quét dự thảo...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                🤖 AI Rà soát file Hợp đồng (Word/PDF/Ảnh)
              </>
            )}
            <input
              type="file"
              accept=".docx,.pdf,.txt,image/*"
              disabled={busyAudit}
              onChange={(e) => void handleAuditDraftFile(e.target.files?.[0])}
              className="hidden"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <textarea
            rows={2}
            value={draftPasteText}
            onChange={(e) => setDraftPasteText(e.target.value)}
            placeholder="Hoặc dán nhanh đoạn điều khoản dự thảo Hợp đồng vào đây để AI rà soát ngay..."
            className="flex-1 min-w-[260px] px-3 py-2 rounded-xl border border-slate-300 bg-slate-50/50 text-xs"
          />
          <button
            type="button"
            disabled={busyAudit || !draftPasteText.trim()}
            onClick={() => void handleAuditPastedText()}
            className="px-3.5 py-2 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-900 text-xs font-bold cursor-pointer"
          >
            Quét văn bản dán
          </button>
        </div>

        {report && (
          <div className="space-y-3 pt-1">
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Kết quả quét ({report.fileName}):</strong> {report.summary}
              </div>
              <span className="text-[10px] text-slate-500">
                Quét lúc: {formatDateVN(report.scannedAt)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {[
                {
                  key: 'spelling',
                  title: '1. Lỗi Chính tả & Từ ngữ',
                  items: report.spellingErrors,
                  borderCls: 'border-sky-200 bg-sky-50/40',
                  headCls: 'text-sky-900',
                },
                {
                  key: 'format',
                  title: '2. Lỗi Format & Đánh số điều khoản',
                  items: report.formatErrors,
                  borderCls: 'border-violet-200 bg-violet-50/40',
                  headCls: 'text-violet-900',
                },
                {
                  key: 'mismatch',
                  title: '3. Thông tin không khớp nhau (Số vs Chữ, %, STK/MST)',
                  items: report.mismatchErrors,
                  borderCls: 'border-amber-200 bg-amber-50/50',
                  headCls: 'text-amber-950',
                },
                {
                  key: 'unfavorable',
                  title: '4. ⚠️ Điều khoản BẤT LỢI cho Nikkoh',
                  items: report.unfavorableClauses,
                  borderCls: 'border-rose-300 bg-rose-50/60',
                  headCls: 'text-rose-900',
                },
              ].map((grp) => (
                <div
                  key={grp.key}
                  className={`rounded-xl border p-3 space-y-2 ${grp.borderCls}`}
                >
                  <div className={`font-extrabold flex items-center justify-between ${grp.headCls}`}>
                    <span>{grp.title}</span>
                    <span className="px-2 py-0.5 rounded-full bg-white/80 text-[10px] font-extrabold">
                      {grp.items.length} mục
                    </span>
                  </div>
                  {grp.items.length === 0 ? (
                    <div className="text-[11px] text-emerald-700 font-semibold">
                      ✓ Không phát hiện vấn đề ở nhóm này
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {grp.items.map((it, i) => (
                        <li
                          key={it.id ?? i}
                          className="rounded-lg bg-white/90 border border-slate-200/80 p-2 text-[11px] space-y-0.5"
                        >
                          <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                            <span>{it.location}</span>
                            {it.riskLevel && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${
                                  it.riskLevel === 'HIGH'
                                    ? 'bg-rose-600 text-white'
                                    : it.riskLevel === 'MEDIUM'
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-slate-200 text-slate-700'
                                }`}
                              >
                                RỦI RO {it.riskLevel}
                              </span>
                            )}
                          </div>
                          {it.excerpt && <div className="text-slate-700">{it.excerpt}</div>}
                          {it.suggestion && (
                            <div className="text-indigo-700 font-semibold">
                              → Đề xuất sửa: {it.suggestion}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Kho Form Mẫu (Templates) tái sử dụng xuyên suốt GĐ 2 & 3 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <BookTemplate className="w-4 h-4 text-emerald-600" />
              Kho Form Mẫu (Templates CĐT &amp; Nikkoh — Hỗ trợ biến động)
            </h4>
            <p className="text-xs text-slate-500">
              Tải mẫu của CĐT hoặc Nikkoh lên 1 lần để tự động điền thông tin xuyên suốt GĐ 2 (Thanh toán đợt) &amp; GĐ 3 (Quyết toán).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewTpl((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {showNewTpl ? 'Đóng biểu mẫu mới' : '+ Tải / Tạo Form Mẫu'}
          </button>
        </div>

        {showNewTpl && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <div className="md:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Tên Form Mẫu</label>
                <input
                  type="text"
                  value={tplTitle}
                  onChange={(e) => setTplTitle(e.target.value)}
                  placeholder="VD: Đề nghị thanh toán theo mẫu Chủ đầu tư..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Nguồn mẫu</label>
                <select
                  value={tplOwner}
                  onChange={(e) => setTplOwner(e.target.value as 'CLIENT' | 'NIKKOH')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="CLIENT">Biểu mẫu Chủ đầu tư</option>
                  <option value="NIKKOH">Biểu mẫu chuẩn Nikkoh</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Áp dụng cho</label>
                <select
                  value={tplPhase}
                  onChange={(e) =>
                    setTplPhase(e.target.value as 'STAGE_2' | 'STAGE_3' | 'BOTH')
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="BOTH">Cả GĐ 2 &amp; GĐ 3</option>
                  <option value="STAGE_2">GĐ 2 — Thanh toán đợt</option>
                  <option value="STAGE_3">GĐ 3 — Quyết toán</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-bold text-slate-600 mr-1">Chèn biến động:</span>
                {SUPPORTED_TEMPLATE_PLACEHOLDERS.slice(0, 10).map((ph) => (
                  <button
                    key={ph}
                    type="button"
                    onClick={() => setTplContent((c) => `${c}${c ? ' ' : ''}${ph}`)}
                    className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 hover:bg-indigo-100 text-[10px] font-mono text-indigo-800 cursor-pointer"
                  >
                    {ph}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[11px] font-bold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Tải file Word (.docx / .txt)
                <input
                  type="file"
                  accept=".docx,.txt,.md,.xlsx,.xls"
                  onChange={(e) => void handleUploadTemplateFile(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
            </div>

            <textarea
              rows={6}
              value={tplContent}
              onChange={(e) => setTplContent(e.target.value)}
              placeholder="Nội dung biểu mẫu với các biến {{Ten_CDT}}, {{So_HD}}, {{Gia_Tri_Dot}}, {{Bang_Chu}}..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewTpl(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!tplTitle.trim() || !tplContent.trim()}
                onClick={() => void handleSaveNewTemplate()}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                Lưu vào Kho Form Mẫu
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          {cm.templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 flex items-start justify-between gap-2"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                      tpl.owner === 'CLIENT'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-indigo-100 text-indigo-800'
                    }`}
                  >
                    {tpl.owner === 'CLIENT' ? 'Mẫu CĐT' : 'Mẫu Nikkoh'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                    {tpl.phase === 'BOTH'
                      ? 'GĐ 2 & 3'
                      : tpl.phase === 'STAGE_2'
                      ? 'GĐ 2'
                      : 'GĐ 3'}
                  </span>
                  <span className="font-bold text-slate-900 truncate">{tpl.title}</span>
                </div>
                <div className="text-[11px] text-slate-500 line-clamp-2 font-mono">
                  {tpl.content}
                </div>
                <div className="text-[10px] text-slate-500">
                  Biến tự động: {tpl.placeholders.length} · Người tải: {tpl.uploadedByName}
                </div>
              </div>
              {!tpl.id.startsWith('tpl-nikkoh-') && (
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveContractManagement(project.id, {
                      ...cm,
                      templates: cm.templates.filter((t) => t.id !== tpl.id),
                    });
                  }}
                  className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                  title="Xóa mẫu"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
