import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  HardHat,
  Landmark,
  Paperclip,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  InitiationContractStatus,
  InitiationDepositStatus,
  InitiationPermitStatus,
  InitiationSitePrepItem,
  PreliminaryScheduleData,
  Project,
  ProjectContractManagement,
  ProjectInitiationAttachment,
  ProjectInitiationData,
  UserAccount,
} from '../../types/nikkoh';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import {
  calculateClientPaymentSchedule,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { isExternalPartner } from '../../utils/permissions';
import { CurrencyInput } from '../CurrencyInput';
import {
  Stage1ContractAiAndTemplatesPanel,
  Stage1PreliminaryScheduleAndLaunchPanel,
} from '../Stage1ContractAndLaunchPanels';

export type InitiationSubTabId =
  | 'init_schedule'
  | 'init_contract'
  | 'init_permit'
  | 'init_deposit'
  | 'init_siteprep';

export const DEFAULT_SITE_PREP_ITEMS: InitiationSitePrepItem[] = [
  {
    id: 'sp-handover',
    key: 'SITE_HANDOVER',
    title: 'Tiếp nhận & kiểm tra hiện trạng mặt bằng bàn giao',
    status: 'TODO',
  },
  {
    id: 'sp-hoarding',
    key: 'HOARDING',
    title: 'Dựng vách che chắn (Hoarding), biển báo & nội quy an toàn',
    status: 'TODO',
  },
  {
    id: 'sp-measure',
    key: 'SITE_MEASUREMENT',
    title: 'Đo đạc kích thước hiện trạng mặt bằng & cao độ kỹ thuật',
    status: 'TODO',
  },
  {
    id: 'sp-shopdrawing',
    key: 'SHOP_DRAWING',
    title: 'Hoàn thiện & phê duyệt bản vẽ thi công (Shop-drawing)',
    status: 'TODO',
  },
];

export function resolveProjectInitiationData(project: Project): Required<
  Pick<
    ProjectInitiationData,
    'clientContract' | 'buildingPermit' | 'buildingDeposit' | 'sitePrep'
  >
> {
  const raw = project.initiationData;
  return {
    clientContract: {
      status: raw?.clientContract?.status ?? (project.stage === 'IN_EXECUTION' || project.stage === 'COMPLETED' ? 'SIGNED' : 'DRAFTING'),
      contractNumber: raw?.clientContract?.contractNumber ?? `HĐTC-${project.code}`,
      expectedSignDate: raw?.clientContract?.expectedSignDate ?? project.startDate ?? '',
      signedDate: raw?.clientContract?.signedDate ?? '',
      contactPerson: raw?.clientContract?.contactPerson ?? project.client ?? '',
      note: raw?.clientContract?.note ?? '',
      attachments: raw?.clientContract?.attachments ?? [],
    },
    buildingPermit: {
      buildingManagementName: raw?.buildingPermit?.buildingManagementName ?? '',
      buildingContact: raw?.buildingPermit?.buildingContact ?? '',
      registrationStatus: raw?.buildingPermit?.registrationStatus ?? 'NOT_STARTED',
      permitStatus: raw?.buildingPermit?.permitStatus ?? 'NOT_STARTED',
      insuranceStatus: raw?.buildingPermit?.insuranceStatus ?? 'NOT_STARTED',
      expectedPermitDate: raw?.buildingPermit?.expectedPermitDate ?? project.startDate ?? '',
      permitNumber: raw?.buildingPermit?.permitNumber ?? '',
      note: raw?.buildingPermit?.note ?? '',
      attachments: raw?.buildingPermit?.attachments ?? [],
    },
    buildingDeposit: {
      status: raw?.buildingDeposit?.status ?? 'PENDING_PAYMENT',
      amount: Number(raw?.buildingDeposit?.amount) || 0,
      recipientName: raw?.buildingDeposit?.recipientName ?? '',
      paidDate: raw?.buildingDeposit?.paidDate ?? '',
      refundDueDate: raw?.buildingDeposit?.refundDueDate ?? project.endDate ?? '',
      refundedDate: raw?.buildingDeposit?.refundedDate ?? '',
      receiptUrl: raw?.buildingDeposit?.receiptUrl ?? '',
      receiptName: raw?.buildingDeposit?.receiptName ?? '',
      note: raw?.buildingDeposit?.note ?? '',
    },
    sitePrep: {
      items:
        raw?.sitePrep?.items && raw.sitePrep.items.length > 0
          ? raw.sitePrep.items
          : DEFAULT_SITE_PREP_ITEMS.map((item) => ({ ...item })),
      updatedAt: raw?.sitePrep?.updatedAt,
    },
  };
}

export function computeInitiationProgressPercent(project: Project): number {
  const data = resolveProjectInitiationData(project);
  let score = 0;
  // 1. Contract (25%)
  if (data.clientContract.status === 'SIGNED') score += 25;
  else if (data.clientContract.status === 'PENDING_SIGN') score += 18;
  else if (data.clientContract.status === 'DRAFTING') score += 10;
  else score += 4;

  // 2. Building permit (25%)
  const permitMap: Record<InitiationPermitStatus, number> = {
    NOT_STARTED: 0,
    PREPARING: 3,
    SUBMITTED: 6,
    APPROVED: 8.33,
  };
  score +=
    permitMap[data.buildingPermit.registrationStatus] +
    permitMap[data.buildingPermit.permitStatus] +
    permitMap[data.buildingPermit.insuranceStatus];

  // 3. Deposit (25%)
  if (
    data.buildingDeposit.status === 'PAID_HELD' ||
    data.buildingDeposit.status === 'REFUNDED' ||
    data.buildingDeposit.status === 'NOT_REQUIRED'
  ) {
    score += 25;
  }

  // 4. Site prep (25%)
  const items = data.sitePrep.items;
  if (items.length > 0) {
    const done = items.filter((i) => i.status === 'DONE').length;
    const inProg = items.filter((i) => i.status === 'IN_PROGRESS').length;
    score += ((done + inProg * 0.5) / items.length) * 25;
  }

  return Math.min(100, Math.max(0, Math.round(score)));
}

interface ProjectInitiationTabProps {
  project: Project;
  currentUser: UserAccount;
  activeSubTab: InitiationSubTabId;
  onSaveInitiationData?: (
    projectId: string,
    data: ProjectInitiationData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSavePreliminarySchedule?: (
    projectId: string,
    schedule: PreliminaryScheduleData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onIssueLaunchOrder?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onOpenClientCashflowTab?: () => void;
}

const CONTRACT_STATUS_OPTIONS: Array<{
  value: InitiationContractStatus;
  label: string;
  badgeClass: string;
}> = [
  { value: 'NEGOTIATING', label: 'Đang đàm phán', badgeClass: 'bg-slate-100 text-slate-700 border-slate-300' },
  { value: 'DRAFTING', label: 'Đang soạn thảo HĐ', badgeClass: 'bg-amber-100 text-amber-900 border-amber-300' },
  { value: 'PENDING_SIGN', label: 'Chờ ký duyệt CĐT', badgeClass: 'bg-blue-100 text-blue-900 border-blue-300' },
  { value: 'SIGNED', label: 'Đã ký chính thức', badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
];

const PERMIT_STATUS_OPTIONS: Array<{
  value: InitiationPermitStatus;
  label: string;
}> = [
  { value: 'NOT_STARTED', label: 'Chưa triển khai' },
  { value: 'PREPARING', label: 'Đang chuẩn bị hồ sơ' },
  { value: 'SUBMITTED', label: 'Đã nộp BQL / Chờ duyệt' },
  { value: 'APPROVED', label: 'Đã cấp phép / Hoàn tất' },
];

const DEPOSIT_STATUS_OPTIONS: Array<{
  value: InitiationDepositStatus;
  label: string;
}> = [
  { value: 'PENDING_PAYMENT', label: 'Chờ nộp cọc cho BQL' },
  { value: 'PAID_HELD', label: 'Đã nộp cọc · BQL đang giữ' },
  { value: 'REFUNDED', label: 'Đã hoàn cọc sau thi công' },
  { value: 'NOT_REQUIRED', label: 'Không yêu cầu đặt cọc' },
];

export const ProjectInitiationTab: React.FC<ProjectInitiationTabProps> = ({
  project,
  currentUser,
  activeSubTab,
  onSaveInitiationData,
  onSavePreliminarySchedule,
  onIssueLaunchOrder,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onOpenClientCashflowTab,
}) => {
  const canEdit = !isExternalPartner(currentUser);
  const [draft, setDraft] = useState(() => resolveProjectInitiationData(project));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newPrepTitle, setNewPrepTitle] = useState('');

  useEffect(() => {
    setDraft(resolveProjectInitiationData(project));
    setFeedback(null);
  }, [project.id, project.initiationData]);

  const clientSchedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const advance1Row = clientSchedule.stages.find((r) => r.stage === 'ADVANCE_1');

  const persistDraft = async (nextDraft: typeof draft, okMessage = 'Đã lưu thay đổi.') => {
    if (!onSaveInitiationData) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payload: ProjectInitiationData = {
        ...nextDraft,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      const res = await onSaveInitiationData(project.id, payload);
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu dữ liệu Khởi tạo.' });
      } else {
        setFeedback({ type: 'ok', text: okMessage });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAttachment = async (
    file: File,
    target: 'contract' | 'permit' | 'deposit'
  ) => {
    setUploading(true);
    setFeedback(null);
    try {
      const res = await uploadFileToNikkohStorage(file, 'purchase-orders', project.id);
      if (!res.ok || !res.publicUrl) {
        setFeedback({ type: 'err', text: res.error || 'Tải tệp đính kèm thất bại.' });
        return;
      }
      const newAtt: ProjectInitiationAttachment = {
        id: `att-${Date.now()}`,
        name: file.name,
        url: res.publicUrl,
        uploadedAt: new Date().toISOString().slice(0, 10),
        uploadedByName: currentUser.name,
      };
      if (target === 'contract') {
        const next = {
          ...draft,
          clientContract: {
            ...draft.clientContract,
            attachments: [...(draft.clientContract.attachments ?? []), newAtt],
          },
        };
        setDraft(next);
        await persistDraft(next, `Đã đính kèm "${file.name}" vào Hợp đồng CĐT.`);
      } else if (target === 'permit') {
        const next = {
          ...draft,
          buildingPermit: {
            ...draft.buildingPermit,
            attachments: [...(draft.buildingPermit.attachments ?? []), newAtt],
          },
        };
        setDraft(next);
        await persistDraft(next, `Đã đính kèm "${file.name}" vào Hồ sơ ĐK thi công.`);
      } else {
        const next = {
          ...draft,
          buildingDeposit: {
            ...draft.buildingDeposit,
            receiptUrl: res.publicUrl,
            receiptName: file.name,
          },
        };
        setDraft(next);
        await persistDraft(next, `Đã đính kèm chứng từ đặt cọc "${file.name}".`);
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] font-bold opacity-75 hover:opacity-100 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* SUB-TAB 0: TIẾN ĐỘ SƠ BỘ & LỆNH KHỞI CÔNG 12H */}
      {activeSubTab === 'init_schedule' && (
        <Stage1PreliminaryScheduleAndLaunchPanel
          project={project}
          currentUser={currentUser}
          onSavePreliminarySchedule={onSavePreliminarySchedule}
          onIssueLaunchOrder={onIssueLaunchOrder}
        />
      )}

      {/* SUB-TAB 1: HỢP ĐỒNG CĐT (AI RÀ SOÁT 4 NHÓM LỖI + TIẾN TRÌNH GRADIENT + KHO FORM MẪU) */}
      {activeSubTab === 'init_contract' && (
        <div className="space-y-4">
          {onSaveContractManagement && (
            <Stage1ContractAiAndTemplatesPanel
              project={project}
              currentUser={currentUser}
              onSaveContractManagement={onSaveContractManagement}
              onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            />
          )}
          <div className="hud-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Hợp đồng với Chủ đầu tư
                </h3>
                <p className="text-xs text-slate-500">
                  {project.client} · Giá trị HĐ: <strong className="font-mono-tabular text-slate-800">{formatVND(project.contractValue)}</strong>
                </p>
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistDraft(draft, 'Đã lưu tiến độ Hợp đồng CĐT.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Đang lưu...' : 'Lưu thông tin HĐ'}</span>
              </button>
            )}
          </div>

          {/* 4-step Contract Status Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {CONTRACT_STATUS_OPTIONS.map((opt, idx) => {
              const active = draft.clientContract.status === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={!canEdit}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      clientContract: { ...prev.clientContract, status: opt.value },
                    }))
                  }
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'border-blue-500 bg-blue-50/80 ring-2 ring-blue-200 shadow-xs'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <p className="text-[10px] font-mono-tabular font-bold text-slate-400">
                    BƯỚC 0{idx + 1}
                  </p>
                  <p className="text-xs font-extrabold text-slate-900 mt-0.5">{opt.label}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Số Hợp đồng</label>
              <input
                type="text"
                disabled={!canEdit}
                value={draft.clientContract.contractNumber ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    clientContract: { ...prev.clientContract, contractNumber: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Đại diện / Đầu mối CĐT</label>
              <input
                type="text"
                disabled={!canEdit}
                value={draft.clientContract.contactPerson ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    clientContract: { ...prev.clientContract, contactPerson: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ngày dự kiến ký</label>
              <input
                type="date"
                disabled={!canEdit}
                value={draft.clientContract.expectedSignDate ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    clientContract: { ...prev.clientContract, expectedSignDate: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ngày ký chính thức</label>
              <input
                type="date"
                disabled={!canEdit}
                value={draft.clientContract.signedDate ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    clientContract: { ...prev.clientContract, signedDate: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block font-semibold text-slate-700 mb-1">Ghi chú điều khoản / đàm phán</label>
              <textarea
                rows={2}
                disabled={!canEdit}
                value={draft.clientContract.note ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    clientContract: { ...prev.clientContract, note: e.target.value },
                  }))
                }
                placeholder="Ghi nhận các điểm thương thảo, điều khoản phạt/bảo lãnh hoặc phạm vi công việc..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
            </div>
          </div>

          {/* Attachments */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                <span>Tệp Hợp đồng &amp; Phụ lục đính kèm ({draft.clientContract.attachments?.length ?? 0})</span>
              </p>
              {canEdit && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-blue-600" />
                  <span>{uploading ? 'Đang tải...' : 'Đính kèm file HĐ'}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,image/*"
                    disabled={uploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadAttachment(f, 'contract');
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              )}
            </div>
            {(draft.clientContract.attachments ?? []).length === 0 ? (
              <p className="text-xs text-slate-400">Chưa có file Hợp đồng nào được đính kèm.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(draft.clientContract.attachments ?? []).map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                  >
                    <a
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-blue-700 hover:underline truncate"
                    >
                      {att.name}
                    </a>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = {
                            ...draft,
                            clientContract: {
                              ...draft.clientContract,
                              attachments: (draft.clientContract.attachments ?? []).filter(
                                (a) => a.id !== att.id
                              ),
                            },
                          };
                          setDraft(next);
                          void persistDraft(next, 'Đã gỡ tệp đính kèm.');
                        }}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        title="Xóa tệp"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* SUB-TAB 2: HỒ SƠ ĐK THI CÔNG */}
      {activeSubTab === 'init_permit' && (
        <div className="hud-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Hồ sơ Đăng ký Thi công, Giấy phép &amp; Bảo hiểm
                </h3>
                <p className="text-xs text-slate-500">
                  Theo dõi thủ tục Ban Quản Lý tòa nhà, giấy phép thi công và bảo hiểm công trình.
                </p>
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistDraft(draft, 'Đã lưu Hồ sơ ĐK thi công.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Đang lưu...' : 'Lưu hồ sơ'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
              <label className="block font-bold text-slate-800">1. Hồ sơ ĐK thi công BQL</label>
              <select
                disabled={!canEdit}
                value={draft.buildingPermit.registrationStatus}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: {
                      ...prev.buildingPermit,
                      registrationStatus: e.target.value as InitiationPermitStatus,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                {PERMIT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
              <label className="block font-bold text-slate-800">2. Giấy phép thi công (Permit)</label>
              <select
                disabled={!canEdit}
                value={draft.buildingPermit.permitStatus}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: {
                      ...prev.buildingPermit,
                      permitStatus: e.target.value as InitiationPermitStatus,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                {PERMIT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
              <label className="block font-bold text-slate-800">3. Bảo hiểm thi công &amp; Bên thứ 3</label>
              <select
                disabled={!canEdit}
                value={draft.buildingPermit.insuranceStatus}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: {
                      ...prev.buildingPermit,
                      insuranceStatus: e.target.value as InitiationPermitStatus,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                {PERMIT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ban Quản Lý / Tòa nhà</label>
              <input
                type="text"
                disabled={!canEdit}
                value={draft.buildingPermit.buildingManagementName ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: {
                      ...prev.buildingPermit,
                      buildingManagementName: e.target.value,
                    },
                  }))
                }
                placeholder="VD: BQL Vinhomes / Savills..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Liên hệ BQL</label>
              <input
                type="text"
                disabled={!canEdit}
                value={draft.buildingPermit.buildingContact ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: { ...prev.buildingPermit, buildingContact: e.target.value },
                  }))
                }
                placeholder="Tên & SĐT kỹ thuật tòa nhà"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Số Giấy phép / Phiếu nhận</label>
              <input
                type="text"
                disabled={!canEdit}
                value={draft.buildingPermit.permitNumber ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: { ...prev.buildingPermit, permitNumber: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ngày dự kiến / cấp phép</label>
              <input
                type="date"
                disabled={!canEdit}
                value={draft.buildingPermit.expectedPermitDate ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: {
                      ...prev.buildingPermit,
                      expectedPermitDate: e.target.value,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block font-semibold text-slate-700 mb-1">Ghi chú yêu cầu của tòa nhà</label>
              <textarea
                rows={2}
                disabled={!canEdit}
                value={draft.buildingPermit.note ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    buildingPermit: { ...prev.buildingPermit, note: e.target.value },
                  }))
                }
                placeholder="Giờ thi công tiếng ồn, thẻ công nhân, quy định thang hàng..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                <span>Giấy phép, Đơn bảo hiểm &amp; Hồ sơ BQL ({draft.buildingPermit.attachments?.length ?? 0})</span>
              </p>
              {canEdit && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-amber-600" />
                  <span>{uploading ? 'Đang tải...' : 'Tải hồ sơ / Giấy phép'}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,image/*"
                    disabled={uploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadAttachment(f, 'permit');
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              )}
            </div>
            {(draft.buildingPermit.attachments ?? []).length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(draft.buildingPermit.attachments ?? []).map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                  >
                    <a
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-blue-700 hover:underline truncate"
                    >
                      {att.name}
                    </a>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = {
                            ...draft,
                            buildingPermit: {
                              ...draft.buildingPermit,
                              attachments: (draft.buildingPermit.attachments ?? []).filter(
                                (a) => a.id !== att.id
                              ),
                            },
                          };
                          setDraft(next);
                          void persistDraft(next, 'Đã gỡ tệp hồ sơ.');
                        }}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: ĐẶT CỌC & TẠM ỨNG */}
      {activeSubTab === 'init_deposit' && (
        <div className="space-y-4">
          {/* Card A: CĐT đặt cọc / Tạm ứng đợt 1 (live from ClientPaymentTracking) */}
          <div className="hud-card p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                <Landmark className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  CĐT Đặt cọc / Tạm ứng Đợt 1
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="text-base font-extrabold font-mono-tabular text-slate-900">
                    {advance1Row
                      ? formatVND(advance1Row.received ? advance1Row.actualAmount : advance1Row.expectedAmount)
                      : formatVND(0)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      advance1Row?.received
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {advance1Row?.received
                      ? `Đã nhận ngày ${formatDateVN(advance1Row.receivedDate)}`
                      : `Chưa nhận (${clientSchedule.terms.advance1Percent}% HĐ)`}
                  </span>
                </div>
              </div>
            </div>

            {onOpenClientCashflowTab && (
              <button
                type="button"
                onClick={onOpenClientCashflowTab}
                className="px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer whitespace-nowrap"
              >
                Mở Dòng tiền CĐT →
              </button>
            )}
          </div>

          {/* Card B: Đặt cọc thi công cho Tòa nhà / BQL */}
          <div className="hud-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                    Đặt cọc Thi công cho Tòa nhà / Ban Quản Lý
                  </h3>
                  <p className="text-xs text-slate-500">
                    Theo dõi số tiền ký quỹ thi công, ngày nộp và hạn hoàn cọc sau nghiệm thu.
                  </p>
                </div>
              </div>

              {canEdit && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persistDraft(draft, 'Đã lưu thông tin Đặt cọc tòa nhà.')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu...' : 'Lưu thông tin đặt cọc'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Trạng thái ký quỹ</label>
                <select
                  disabled={!canEdit}
                  value={draft.buildingDeposit.status}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: {
                        ...prev.buildingDeposit,
                        status: e.target.value as InitiationDepositStatus,
                      },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  {DEPOSIT_STATUS_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số tiền đặt cọc (VNĐ)</label>
                <CurrencyInput
                  disabled={!canEdit}
                  value={draft.buildingDeposit.amount}
                  onChangeValue={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, amount: val },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Đơn vị giữ cọc (BQL / Tòa nhà)</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={draft.buildingDeposit.recipientName ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, recipientName: e.target.value },
                    }))
                  }
                  placeholder="Tên BQL hoặc Chủ sở hữu tòa nhà"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ngày nộp tiền cọc</label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.buildingDeposit.paidDate ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, paidDate: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Hạn hoàn cọc dự kiến</label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.buildingDeposit.refundDueDate ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, refundDueDate: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ngày đã nhận lại cọc</label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={draft.buildingDeposit.refundedDate ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, refundedDate: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Ghi chú hoàn cọc / Biên lai</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={draft.buildingDeposit.note ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      buildingDeposit: { ...prev.buildingDeposit, note: e.target.value },
                    }))
                  }
                  placeholder="Số UNC nộp cọc, điều kiện hoàn trả sau khi bàn giao mặt bằng..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              {draft.buildingDeposit.receiptUrl ? (
                <a
                  href={draft.buildingDeposit.receiptUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:underline"
                >
                  <FileCheck2 className="w-4 h-4" />
                  <span>{draft.buildingDeposit.receiptName || 'Xem biên lai đặt cọc'}</span>
                </a>
              ) : (
                <span className="text-slate-400">Chưa đính kèm biên lai / UNC nộp cọc.</span>
              )}
              {canEdit && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-sky-600" />
                  <span>{uploading ? 'Đang tải...' : 'Tải biên lai / UNC'}</span>
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    disabled={uploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadAttachment(f, 'deposit');
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: CHUẨN BỊ MẶT BẰNG */}
      {activeSubTab === 'init_siteprep' && (
        <div className="hud-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                <HardHat className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Checklist Chuẩn bị Mặt bằng, Hoarding &amp; Shop-drawing
                </h3>
                <p className="text-xs text-slate-500">
                  Hoàn thành{' '}
                  <strong className="font-mono-tabular text-emerald-700">
                    {draft.sitePrep.items.filter((i) => i.status === 'DONE').length}/{draft.sitePrep.items.length}
                  </strong>{' '}
                  hạng mục trước khi triển khai thi công chính thức.
                </p>
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistDraft(draft, 'Đã lưu Checklist chuẩn bị mặt bằng.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Đang lưu...' : 'Lưu Checklist'}</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {draft.sitePrep.items.map((item) => {
              const isDone = item.status === 'DONE';
              const isInProg = item.status === 'IN_PROGRESS';
              return (
                <div
                  key={item.id}
                  className={`p-3.5 rounded-xl border transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${
                    isDone
                      ? 'border-emerald-200 bg-emerald-50/50'
                      : isInProg
                      ? 'border-blue-200 bg-blue-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        const nextStatus: InitiationSitePrepItem['status'] =
                          item.status === 'DONE' ? 'TODO' : 'DONE';
                        const next = {
                          ...draft,
                          sitePrep: {
                            ...draft.sitePrep,
                            items: draft.sitePrep.items.map((it) =>
                              it.id === item.id
                                ? {
                                    ...it,
                                    status: nextStatus,
                                    completedDate:
                                      nextStatus === 'DONE'
                                        ? new Date().toISOString().slice(0, 10)
                                        : '',
                                  }
                                : it
                            ),
                          },
                        };
                        setDraft(next);
                        void persistDraft(next, 'Đã cập nhật tiến độ mục chuẩn bị mặt bằng.');
                      }}
                      className={`mt-0.5 shrink-0 cursor-pointer ${
                        isDone ? 'text-emerald-600' : 'text-slate-300 hover:text-blue-500'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : (
                        <Clock className="w-5 h-5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p
                        className={`font-bold text-sm ${
                          isDone ? 'text-emerald-900 line-through decoration-emerald-400' : 'text-slate-900'
                        }`}
                      >
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={item.note ?? ''}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              sitePrep: {
                                ...prev.sitePrep,
                                items: prev.sitePrep.items.map((it) =>
                                  it.id === item.id ? { ...it, note: e.target.value } : it
                                ),
                              },
                            }))
                          }
                          placeholder="Ghi chú thực tế / người phụ trách..."
                          className="flex-1 min-w-[200px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      disabled={!canEdit}
                      value={item.status}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          sitePrep: {
                            ...prev.sitePrep,
                            items: prev.sitePrep.items.map((it) =>
                              it.id === item.id
                                ? {
                                    ...it,
                                    status: e.target.value as InitiationSitePrepItem['status'],
                                    completedDate:
                                      e.target.value === 'DONE'
                                        ? it.completedDate || new Date().toISOString().slice(0, 10)
                                        : it.completedDate,
                                  }
                                : it
                            ),
                          },
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                    >
                      <option value="TODO">Chưa thực hiện</option>
                      <option value="IN_PROGRESS">Đang triển khai</option>
                      <option value="DONE">Hoàn thành</option>
                    </select>
                    <input
                      type="date"
                      disabled={!canEdit}
                      value={item.dueDate ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          sitePrep: {
                            ...prev.sitePrep,
                            items: prev.sitePrep.items.map((it) =>
                              it.id === item.id ? { ...it, dueDate: e.target.value } : it
                            ),
                          },
                        }))
                      }
                      title="Hạn hoàn thành"
                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {canEdit && (
            <div className="flex items-center gap-2 pt-2">
              <input
                type="text"
                value={newPrepTitle}
                onChange={(e) => setNewPrepTitle(e.target.value)}
                placeholder="Thêm hạng mục chuẩn bị mặt bằng khác..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const title = newPrepTitle.trim();
                  if (!title) return;
                  const next = {
                    ...draft,
                    sitePrep: {
                      ...draft.sitePrep,
                      items: [
                        ...draft.sitePrep.items,
                        {
                          id: `sp-${Date.now()}`,
                          key: 'CUSTOM' as const,
                          title,
                          status: 'TODO' as const,
                        },
                      ],
                    },
                  };
                  setDraft(next);
                  setNewPrepTitle('');
                  void persistDraft(next, 'Đã thêm đầu mục chuẩn bị mặt bằng.');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-neutral text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm mục</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
