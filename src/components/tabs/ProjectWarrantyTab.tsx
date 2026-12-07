import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  Plus,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  Project,
  UserAccount,
  WarrantyIncident,
} from '../../types/nikkoh';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { evaluateWarrantyTabAlerts } from '../../utils/projectAlerts';
import {
  calculateClientPaymentSchedule,
  formatIsoDateVn,
} from '../../utils/clientPayments';
import {
  CompleteWarrantyIncidentPayload,
  ConfirmWarrantyRecoveryPayload,
  CreateWarrantyIncidentPayload,
  canCompleteWarrantyIncident,
  canDelegateWarrantyToPm,
  canManageProjectWarranty,
  evaluateProjectWarranty,
  isWarrantyIncidentCompleted,
} from '../../utils/warranty';
import { isExternalPartner } from '../../utils/permissions';
import { WarrantyExpiryAlertBanner } from '../WarrantyExpiryAlertBanner';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';

interface ProjectWarrantyTabProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  onToggleAllowPmWarranty?: (projectId: string, allow: boolean) => void;
  onCreateWarrantyIncident: (
    projectId: string,
    payload: CreateWarrantyIncidentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onCompleteWarrantyIncident: (
    projectId: string,
    incidentId: string,
    payload: CompleteWarrantyIncidentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateHandoverDate?: (projectId: string, handoverDate: string) => void;
  onClientConfirmWarrantyIncident?: (
    projectId: string,
    incidentId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  deepLinkIncidentId?: string | null;
  deepLinkNonce?: number;
  onConsumeDeepLink?: () => void;
}

export const ProjectWarrantyTab: React.FC<ProjectWarrantyTabProps> = ({
  project,
  currentUser,
  users,
  onToggleAllowPmWarranty,
  onCreateWarrantyIncident,
  onCompleteWarrantyIncident,
  onConfirmWarrantyRecovery,
  onUpdateHandoverDate,
  onClientConfirmWarrantyIncident,
  deepLinkIncidentId,
  deepLinkNonce,
  onConsumeDeepLink,
}) => {
  const evaluation = useMemo(() => evaluateProjectWarranty(project), [project]);
  const cpSchedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';
  const isPartner = isExternalPartner(currentUser);
  const canClientSubmitWarranty =
    isPartner &&
    (currentUser.role === 'CLIENT_OWNER' || currentUser.role === 'CLIENT_CONSULTANT') &&
    currentUser.partnerAccessStage !== 'LOCKED_SETTLED';
  const tabAlerts = useMemo(
    () => evaluateWarrantyTabAlerts(project, undefined, currentUser),
    [project, currentUser]
  );

  const canDelegate = !isPartner && canDelegateWarrantyToPm(currentUser, project);
  const canCreate = !isPartner && canManageProjectWarranty(currentUser, project);
  const canAdjustHandoverDate =
    !isPartner &&
    evaluation.isActivated &&
    Boolean(onUpdateHandoverDate) &&
    (currentUser.role === 'SUPER_ADMIN' ||
      (currentUser.role === 'PROJECT_DIRECTOR' && project.directorId === currentUser.id));

  const supervisors = useMemo(() => {
    const safeTeam = project.teamMemberIds ?? [];
    const active = (users ?? []).filter(
      (u) => u.status === 'ACTIVE' && u.role === 'SITE_SUPERVISOR'
    );
    const inTeam = active.filter((u) => safeTeam.includes(u.id));
    const others = active.filter((u) => !safeTeam.includes(u.id));
    return [...inTeam, ...others];
  }, [users, project.teamMemberIds]);

  const leadPmUser = (users ?? []).find((u) => u.id === project.leadPmId);
  const todayStr = new Date().toISOString().slice(0, 10);

  // Filter state
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'OPEN' | 'COMPLETED'>('ALL');

  // Step 1: Create ticket form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<WarrantyIncident['severity']>('Trung bình');
  const [startDate, setStartDate] = useState(todayStr);
  const [committedEndDate, setCommittedEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [assignedSupervisorId, setAssignedSupervisorId] = useState<string>(
    supervisors[0]?.id ?? ''
  );
  const [defectPhotos, setDefectPhotos] = useState<string[]>([]);
  const [uploadingDefect, setUploadingDefect] = useState(false);
  const [createError, setCreateError] = useState('');

  // Step 2: Supervisor completion form state (keyed by active incidentId)
  const [completingIncidentId, setCompletingIncidentId] = useState<string | null>(null);
  const [completionPhotos, setCompletionPhotos] = useState<string[]>([]);
  const [uploadingCompletion, setUploadingCompletion] = useState(false);
  const [repairCostInput, setRepairCostInput] = useState<string>('0');
  const [completionNote, setCompletionNote] = useState('');
  const [completeError, setCompleteError] = useState('');
  const [completeSubmitting, setCompleteSubmitting] = useState(false);

  // Handover date inline edit state
  const [editingHandoverDate, setEditingHandoverDate] = useState(false);
  const [handoverDateDraft, setHandoverDateDraft] = useState(
    project.completedDate || todayStr
  );

  const incidents = project.warrantyIncidents ?? [];
  const [detailIncidentId, setDetailIncidentId] = useState<string | null>(null);
  const detailIncident = useMemo(
    () => (detailIncidentId ? incidents.find((w) => w.id === detailIncidentId) ?? null : null),
    [detailIncidentId, incidents]
  );

  const lastDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkIncidentId || !deepLinkNonce) return;
    if (lastDeepLinkNonceRef.current === deepLinkNonce) return;
    lastDeepLinkNonceRef.current = deepLinkNonce;
    setFilterStatus('ALL');
    const matched = incidents.find((w) => w.id === deepLinkIncidentId);
    if (matched) {
      setDetailIncidentId(matched.id);
      scrollToAndHighlightDomId(`warranty-incident-${matched.id}`);
    }
    onConsumeDeepLink?.();
  }, [deepLinkIncidentId, deepLinkNonce, incidents, onConsumeDeepLink]);

  const filteredIncidents = useMemo(() => {
    if (filterStatus === 'OPEN') {
      return incidents.filter((inc) => !isWarrantyIncidentCompleted(inc));
    }
    if (filterStatus === 'COMPLETED') {
      return incidents.filter(isWarrantyIncidentCompleted);
    }
    return incidents;
  }, [incidents, filterStatus]);

  const handleDefectPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setCreateError('');
    setUploadingDefect(true);
    try {
      for (const file of files) {
        const res = await uploadFileToNikkohStorage(file, 'warranty', project.id);
        if (res.ok && res.publicUrl) {
          setDefectPhotos((prev) => [...prev, res.publicUrl!]);
        } else {
          setCreateError(res.error || 'Không thể tải ảnh hiện trạng lỗi.');
        }
      }
    } finally {
      setUploadingDefect(false);
      e.target.value = '';
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    const fallbackSup = supervisors[0] ?? leadPmUser ?? users.find((u) => u.role === 'SUPER_ADMIN');
    const supId = isPartner ? fallbackSup?.id || '' : assignedSupervisorId || supervisors[0]?.id || '';
    const supUser =
      supervisors.find((u) => u.id === supId) ??
      users.find((u) => u.id === supId) ??
      fallbackSup;
    if (!title.trim()) {
      setCreateError('Vui lòng nhập Tiêu đề / Hạng mục cần bảo hành.');
      return;
    }
    if (!isPartner && (!supId || !supUser)) {
      setCreateError('Vui lòng chọn Giám sát công trình thực hiện bảo hành.');
      return;
    }
    if (!isPartner && startDate && committedEndDate && committedEndDate < startDate) {
      setCreateError('Thời gian cam kết kết thúc phải sau hoặc bằng Thời gian bắt đầu xử lý.');
      return;
    }

    const res = await onCreateWarrantyIncident(project.id, {
      title: title.trim(),
      description: description.trim(),
      severity,
      startDate: isPartner ? todayStr : startDate,
      committedEndDate: isPartner ? committedEndDate : committedEndDate,
      assignedSupervisorId: supUser?.id ?? '',
      assignedSupervisorName: supUser?.name ?? 'Đội bảo hành Nikkoh',
      photoUrls: defectPhotos,
    });
    if (res && res.ok === false) {
      setCreateError(res.error || 'Không thể tạo phiếu bảo hành.');
      return;
    }

    setTitle('');
    setDescription('');
    setSeverity('Trung bình');
    setDefectPhotos([]);
    setShowCreateForm(false);
  };

  const openCompletionForm = (inc: WarrantyIncident) => {
    setCompletingIncidentId(inc.id);
    setCompletionPhotos(inc.completionPhotoUrls ?? []);
    setRepairCostInput(String(inc.repairCost ?? 0));
    setCompletionNote(inc.completionNote ?? '');
    setCompleteError('');
  };

  const handleCompletionPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setCompleteError('');
    setUploadingCompletion(true);
    try {
      for (const file of files) {
        const res = await uploadFileToNikkohStorage(file, 'warranty', project.id);
        if (res.ok && res.publicUrl) {
          setCompletionPhotos((prev) => [...prev, res.publicUrl!]);
        } else {
          setCompleteError(res.error || 'Không thể tải ảnh kết quả bảo hành.');
        }
      }
    } finally {
      setUploadingCompletion(false);
      e.target.value = '';
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent, incidentId: string) => {
    e.preventDefault();
    setCompleteError('');
    if (completionPhotos.length === 0) {
      setCompleteError(
        'Bắt buộc tải lên ít nhất 1 ảnh báo cáo kết quả sau khi sửa chữa trước khi xác nhận hoàn thành.'
      );
      return;
    }
    const parsedCost = Math.round(Number(repairCostInput));
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setCompleteError('Chi phí phát sinh bảo hành phải >= 0 VNĐ.');
      return;
    }

    setCompleteSubmitting(true);
    try {
      const res = await onCompleteWarrantyIncident(project.id, incidentId, {
        completionPhotoUrls: completionPhotos,
        repairCost: parsedCost,
        completionNote: completionNote.trim(),
      });
      if (res && res.ok === false) {
        setCompleteError(res.error || 'Không thể hoàn tất phiếu bảo hành.');
        return;
      }
      setCompletingIncidentId(null);
      setCompletionPhotos([]);
      setRepairCostInput('0');
      setCompletionNote('');
    } finally {
      setCompleteSubmitting(false);
    }
  };

  const statusTone =
    evaluation.status === 'RECOVERED'
      ? 'text-emerald-700'
      : evaluation.status === 'EXPIRING_SOON' || evaluation.status === 'EXPIRED'
      ? 'text-rose-700'
      : evaluation.status === 'ACTIVE'
      ? 'text-blue-700'
      : 'text-slate-500';

  return (
    <div className="space-y-5">

      {/* Bank Guarantee Expiry Alert inside Warranty Tab (Nội bộ) */}
      {!isSupervisor &&
        !isPartner &&
        cpSchedule.isBankGuarantee &&
        cpSchedule.warrantyRow.shouldShowGuaranteeExpiryAlert && (
          <div
            id="alert-target-warranty-guarantee"
            className={`rounded-xl border p-4 flex flex-wrap items-start justify-between gap-3 text-xs ${
              cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED'
                ? 'border-rose-300 bg-rose-50 text-rose-950'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED'
                    ? 'text-rose-600'
                    : 'text-amber-600'
                }`}
              />
              <div>
                <p className="font-bold text-sm">
                  {cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED'
                    ? 'Đã hết thời hạn Bảo lãnh bảo hành — Cần giải tỏa chứng thư ngân hàng'
                    : 'Sắp hết thời hạn Bảo lãnh bảo hành (≤ 15 ngày)'}
                </p>
                <p className="mt-0.5 leading-relaxed">{cpSchedule.warrantyRow.guaranteeAlertMessage}</p>
              </div>
            </div>
          </div>
        )}

      {/* Urgent 15-Day Expiry Banner & Accountant Recovery Closure (Nội bộ) */}
      {!isSupervisor && !isPartner && (
        <WarrantyExpiryAlertBanner
          project={project}
          currentUser={currentUser}
          domId="alert-target-warranty-recovery"
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
        />
      )}

      {/* Recovered Confirmation Banner (Nội bộ) */}
      {!isSupervisor && !isPartner && evaluation.recovered && evaluation.recovery && (
        <div
          data-testid="warranty-recovered-card"
          className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-emerald-900 text-sm">
                Đã nghiệm thu hết hạn &amp; Thu hồi tiền bảo hành thành công
              </p>
              <p className="text-emerald-800 mt-0.5">
                Ngày thu:{' '}
                <strong className="font-mono-tabular">
                  {evaluation.recovery.recoveredDate
                    ? formatDateVN(evaluation.recovery.recoveredDate)
                    : '—'}
                </strong>{' '}
                · Số tiền thực thu:{' '}
                <strong className="font-mono-tabular">
                  {formatVND(evaluation.recovery.recoveredAmount ?? 0)}
                </strong>{' '}
                · Kế toán xác nhận:{' '}
                <strong>{evaluation.recovery.confirmedByName || 'Kế toán'}</strong>
              </p>
              {evaluation.recovery.note && (
                <p className="text-emerald-700 mt-0.5">
                  Ghi chú: {evaluation.recovery.note}
                </p>
              )}
            </div>
          </div>
          <span className="font-semibold text-emerald-800">
            Trạng thái: Đã thu hồi tiền bảo hành
          </span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isSupervisor || isPartner ? 'xl:grid-cols-2' : 'xl:grid-cols-4'
        } gap-4`}
      >
        {/* Card 1: Thời hạn bảo hành */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium">Thời hạn bảo hành ({evaluation.durationMonths} tháng)</span>
            <CalendarClock className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className={`text-sm font-bold ${statusTone}`} data-testid="warranty-kpi-status">
            {evaluation.statusLabel}
          </p>
          {evaluation.isActivated ? (
            <div className="text-xs text-slate-600 space-y-1">
              <p className="font-mono-tabular">
                {evaluation.startDate ? formatDateVN(evaluation.startDate) : '—'} →{' '}
                <strong>{evaluation.endDate ? formatDateVN(evaluation.endDate) : '—'}</strong>
              </p>
              {!evaluation.recovered && evaluation.daysRemaining !== null && (
                <p
                  className={`font-mono-tabular font-semibold ${
                    evaluation.daysRemaining <= 15 ? 'text-rose-700' : 'text-slate-700'
                  }`}
                >
                  {evaluation.daysRemaining < 0
                    ? `Đã hết hạn ${Math.abs(evaluation.daysRemaining)} ngày`
                    : `Còn lại ${evaluation.daysRemaining} ngày`}
                </p>
              )}
              {canAdjustHandoverDate && (
                <div className="pt-1">
                  {!editingHandoverDate ? (
                    <button
                      type="button"
                      data-testid="edit-handover-date-btn"
                      onClick={() => {
                        setHandoverDateDraft(project.completedDate || todayStr);
                        setEditingHandoverDate(true);
                      }}
                      className="text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer"
                    >
                      Điều chỉnh ngày nghiệm thu bàn giao
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 mt-1">
                      <input
                        type="date"
                        aria-label="Ngày nghiệm thu bàn giao"
                        data-testid="handover-date-input"
                        value={handoverDateDraft}
                        onChange={(e) => setHandoverDateDraft(e.target.value)}
                        className="px-2 py-1 text-[11px] border border-slate-300 rounded font-mono-tabular"
                      />
                      <button
                        type="button"
                        data-testid="save-handover-date-btn"
                        onClick={() => {
                          if (handoverDateDraft) {
                            onUpdateHandoverDate?.(project.id, handoverDateDraft);
                          }
                          setEditingHandoverDate(false);
                        }}
                        className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Lưu
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingHandoverDate(false)}
                        className="px-2 py-1 rounded border border-slate-300 text-[11px] text-slate-600 cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Tự động kích hoạt khi hoàn tất Nghiệm thu bàn giao dự án.
            </p>
          )}
        </div>

        {!isSupervisor && !isPartner && (
          <>
            {/* Card 2: Giá trị tiền bảo hành hợp đồng */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-medium">
                  {evaluation.isBankGuarantee
                    ? 'Bảo lãnh bảo hành ngân hàng'
                    : 'Giá trị tiền bảo hành hợp đồng'}
                </span>
                <Wallet className="w-4 h-4 text-amber-600 shrink-0" />
              </div>
              <p
                className="text-xl font-bold text-slate-900 font-mono-tabular"
                data-testid="warranty-kpi-retention"
              >
                {formatVND(evaluation.retentionAmount)}
              </p>
              <p className="text-xs text-slate-500 font-mono-tabular">
                {evaluation.isBankGuarantee ? (
                  <>
                    Không giữ tiền mặt · Chứng thư {cpSchedule.warrantyRetentionPercent}% (
                    {cpSchedule.warrantyRow.guaranteeStartDate
                      ? `${formatIsoDateVn(cpSchedule.warrantyRow.guaranteeStartDate)} → ${formatIsoDateVn(
                          cpSchedule.warrantyRow.guaranteeEndDate
                        )}`
                      : 'Chưa đặt ngày'}
                    )
                  </>
                ) : (
                  <>
                    Tỷ lệ giữ lại: <strong className="text-slate-700">{evaluation.retentionPercent}%</strong> × HĐ{' '}
                    {formatVND(evaluation.effectiveContractValue)}
                  </>
                )}
              </p>
            </div>

            {/* Card 3: Chi phí sửa chữa phát sinh & Thực thu còn lại */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-medium">
                  {evaluation.isBankGuarantee
                    ? 'Chi phí sửa chữa bảo hành'
                    : 'Chi phí sửa chữa & Thực thu còn lại'}
                </span>
                <Wrench className="w-4 h-4 text-rose-600 shrink-0" />
              </div>
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-slate-500">Chi phí sửa chữa BH:</span>
                  <span
                    className="font-mono-tabular font-bold text-rose-700"
                    data-testid="warranty-kpi-repair-cost"
                  >
                    {formatVND(evaluation.totalRepairCost)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-100">
                  <span className="text-xs font-medium text-slate-700">
                    {evaluation.isBankGuarantee ? 'Hình thức thu hồi:' : 'Thực thu còn lại:'}
                  </span>
                  <span
                    className="text-base font-bold font-mono-tabular text-emerald-700"
                    data-testid="warranty-kpi-net-recoverable"
                  >
                    {evaluation.isBankGuarantee
                      ? 'Đã gộp Quyết toán'
                      : formatVND(evaluation.netRecoverableAmount)}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Card 4: Số sự cố bảo hành */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium">Số sự cố bảo hành</span>
            <ClipboardCheck className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p
            className="text-xl font-bold text-slate-900 font-mono-tabular"
            data-testid="warranty-kpi-incidents"
          >
            {evaluation.totalIncidentsCount} phiếu
          </p>
          <div className="flex items-center gap-3 text-xs font-mono-tabular">
            <span className="text-amber-700 font-semibold">
              Đang xử lý: {evaluation.openIncidentsCount}
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-emerald-700 font-semibold">
              Đã hoàn thành: {evaluation.completedIncidentsCount}
            </span>
          </div>
        </div>
      </div>

      {/* Main Warranty Management Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isPartner
                ? 'Theo dõi & Yêu cầu Bảo hành Công trình'
                : 'Quản lý Phiếu Bảo hành & Phân công Giám sát hiện trường'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isPartner
                ? 'Gửi yêu cầu xử lý sự cố bảo hành kèm ảnh hiện trạng, theo dõi ảnh sửa chữa và xác nhận hoàn thành trực tiếp cùng Nikkoh.'
                : 'Quy trình 2 bước: Lập phiếu kèm ảnh hiện trạng lỗi & giao Giám sát → Giám sát xử lý, tải ảnh nghiệm thu & cập nhật chi phí sửa chữa (tự động đồng bộ KT-02).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* PM Delegation Control for Creator / Super Admin / GĐDA */}
            {canDelegate && onToggleAllowPmWarranty && (
              project.allowPmManageWarranty ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs">
                  <span
                    className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 whitespace-nowrap"
                    data-testid="pm-warranty-delegated-status"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>
                      Đã giao quyền cho PM{leadPmUser ? ` (${leadPmUser.name})` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="revoke-pm-warranty-btn"
                    onClick={() => onToggleAllowPmWarranty(project.id, false)}
                    className="px-2 py-0.5 rounded border border-emerald-300 bg-white hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-emerald-900 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Thu hồi quyền
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="delegate-pm-warranty-btn"
                  onClick={() => onToggleAllowPmWarranty(project.id, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                  <span>Giao quyền quản lý bảo hành cho PM</span>
                </button>
              )
            )}

            {/* Create Warranty Ticket Button */}
            {(canCreate || canClientSubmitWarranty) && (
              <button
                type="button"
                data-testid="create-warranty-btn"
                onClick={() => {
                  setCreateError('');
                  if (!assignedSupervisorId && supervisors[0]) {
                    setAssignedSupervisorId(supervisors[0].id);
                  }
                  setShowCreateForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showCreateForm ? (
                  <>
                    <X className="w-3.5 h-3.5" />
                    <span>Đóng form</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isPartner ? 'Gửi yêu cầu bảo hành' : 'Tạo phiếu bảo hành'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Role Notice for Lead PM when NOT delegated yet */}
        {currentUser.role === 'PM' &&
          project.leadPmId === currentUser.id &&
          !project.allowPmManageWarranty && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Bạn đang ở chế độ xem. Giám đốc hoặc GĐDA cần bật nút{' '}
                <strong>“Giao quyền quản lý bảo hành cho PM”</strong> để mở quyền tạo phiếu và phân công Giám sát.
              </span>
            </div>
          )}

        {/* STEP 1: CREATE WARRANTY TICKET FORM */}
        {(canCreate || canClientSubmitWarranty) && showCreateForm && (
          <form
            onSubmit={handleCreateSubmit}
            data-testid="warranty-create-form"
            className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <h4 className="text-sm font-bold text-slate-900">
                Bước 1: Tạo Phiếu Bảo hành &amp; Phân công Giám sát công trình
              </h4>
              <span className="text-[11px] text-slate-500">
                Tự động bắn thông báo cho Giám sát ngay khi lưu
              </span>
            </div>

            {createError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="wt-title" className="block font-semibold text-slate-700 mb-1">
                  Tiêu đề / Hạng mục cần bảo hành *
                </label>
                <input
                  id="wt-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Thấm nước trần thạch cao khu vực phòng họp tầng 3"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-900"
                />
              </div>

              <div>
                <label htmlFor="wt-severity" className="block font-semibold text-slate-700 mb-1">
                  Mức độ nghiêm trọng
                </label>
                <select
                  id="wt-severity"
                  value={severity}
                  onChange={(e) =>
                    setSeverity(e.target.value as WarrantyIncident['severity'])
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-900"
                >
                  <option value="Nhẹ">Nhẹ</option>
                  <option value="Trung bình">Trung bình</option>
                  <option value="Nghiêm trọng">Nghiêm trọng</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="wt-desc" className="block font-semibold text-slate-700 mb-1">
                Mô tả lỗi chi tiết &amp; Yêu cầu kỹ thuật
              </label>
              <textarea
                id="wt-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ghi rõ vị trí, hiện tượng lỗi, phản ánh từ Chủ đầu tư..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-900"
              />
            </div>

            {!isPartner && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="wt-start" className="block font-semibold text-slate-700 mb-1">
                    Thời gian bắt đầu xử lý *
                  </label>
                  <input
                    id="wt-start"
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>

                <div>
                  <label htmlFor="wt-end" className="block font-semibold text-slate-700 mb-1">
                    Thời gian cam kết kết thúc *
                  </label>
                  <input
                    id="wt-end"
                    type="date"
                    required
                    value={committedEndDate}
                    onChange={(e) => setCommittedEndDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>

                <div>
                  <label htmlFor="wt-supervisor" className="block font-semibold text-slate-700 mb-1">
                    Giám sát công trình thực hiện *
                  </label>
                  <select
                    id="wt-supervisor"
                    required
                    value={assignedSupervisorId}
                    onChange={(e) => setAssignedSupervisorId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-900"
                  >
                    <option value="">-- Chọn Giám sát công trình --</option>
                    {supervisors.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.name}
                        {project.teamMemberIds.includes(sup.id) ? ' (Trong đội dự án)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Defect Photo Upload */}
            <div className="space-y-2">
              <span className="block font-semibold text-slate-700">
                Ảnh hiện trạng lỗi (lưu trữ trên{' '}
                <span className="font-mono-tabular">nikkoh_files</span>)
              </span>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    {uploadingDefect ? 'Đang tải ảnh...' : 'Tải lên ảnh hiện trạng lỗi'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    data-testid="warranty-defect-photo-input"
                    disabled={uploadingDefect}
                    onChange={handleDefectPhotoUpload}
                    className="hidden"
                  />
                </label>

                {defectPhotos.map((url, idx) => (
                  <div
                    key={url + idx}
                    className="relative w-14 h-14 rounded-lg border border-slate-200 overflow-hidden bg-white"
                  >
                    <img
                      src={url}
                      alt={`Ảnh hiện trạng lỗi #${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      aria-label="Xóa ảnh hiện trạng"
                      onClick={() =>
                        setDefectPhotos((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute top-0.5 right-0.5 bg-slate-900/75 text-white rounded p-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={uploadingDefect}
                data-testid="submit-warranty-ticket-btn"
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                Tạo phiếu &amp; Gửi thông báo Giám sát
              </button>
            </div>
          </form>
        )}

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            {[
              { id: 'ALL', label: `Tất cả (${incidents.length})` },
              { id: 'OPEN', label: `Đang xử lý (${evaluation.openIncidentsCount})` },
              { id: 'COMPLETED', label: `Đã hoàn thành (${evaluation.completedIncidentsCount})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilterStatus(item.id as 'ALL' | 'OPEN' | 'COMPLETED')}
                className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap cursor-pointer ${
                  filterStatus === item.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {!isPartner && (
            <span className="text-xs text-slate-500">
              Mọi chi phí phát sinh sửa chữa bảo hành được tự động trừ vào số tiền bảo hành thực thu &amp; đồng bộ KT-02
            </span>
          )}
        </div>

        {/* Incidents List */}
        <div id="warranty-incidents-list" className="space-y-3">
          {filteredIncidents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center text-xs text-slate-500">
              Chưa có phiếu bảo hành nào trong mục này.
            </div>
          ) : (
            filteredIncidents.map((inc) => {
              const completed = isWarrantyIncidentCompleted(inc);
              const canComplete = canCompleteWarrantyIncident(currentUser, project, inc);
              const isCompletingThis = completingIncidentId === inc.id;

              const severityColor =
                inc.severity === 'Nghiêm trọng'
                  ? 'text-rose-700 bg-rose-50 border-rose-200'
                  : inc.severity === 'Trung bình'
                  ? 'text-amber-800 bg-amber-50 border-amber-200'
                  : 'text-slate-700 bg-slate-100 border-slate-200';

              return (
                <div
                  key={inc.id}
                  id={`warranty-incident-${inc.id}`}
                  data-testid={`warranty-incident-card-${inc.id}`}
                  className={`rounded-xl border p-4 sm:p-5 space-y-3.5 text-xs ${
                    completed
                      ? 'border-emerald-200 bg-emerald-50/25'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${severityColor}`}
                        >
                          {inc.severity}
                        </span>
                        <span
                          data-testid={`warranty-incident-status-${inc.id}`}
                          className={`inline-flex items-center gap-1 font-bold text-xs ${
                            completed ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {completed ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5" />
                          )}
                          <span>{completed ? 'Đã hoàn thành' : 'Đang xử lý'}</span>
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500">
                          Lập phiếu: <strong>{inc.reportedByName}</strong> ({formatDateVN(inc.reportedAt)})
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-slate-900">
                        {inc.title}
                      </h4>

                      {inc.description && (
                        <p className="text-slate-600 leading-relaxed">{inc.description}</p>
                      )}
                    </div>

                    {canComplete && !isPartner && !isCompletingThis && (
                      <button
                        type="button"
                        data-testid={`open-complete-warranty-btn-${inc.id}`}
                        onClick={() => openCompletionForm(inc)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Báo cáo hoàn thành bảo hành</span>
                      </button>
                    )}

                    {completed &&
                      currentUser.role === 'CLIENT_OWNER' &&
                      !inc.clientConfirmedAt &&
                      onClientConfirmWarrantyIncident && (
                        <button
                          type="button"
                          data-testid={`client-confirm-warranty-btn-${inc.id}`}
                          onClick={() => void onClientConfirmWarrantyIncident(project.id, inc.id)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Xác nhận đã hoàn thành bảo hành</span>
                        </button>
                      )}
                  </div>

                  {inc.clientConfirmedAt && (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-100/80 border border-emerald-200 text-emerald-900 font-semibold text-[11px]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        Chủ đầu tư đã xác nhận hoàn thành bảo hành ({inc.clientConfirmedByName || 'Chủ đầu tư'} · {formatDateVN(inc.clientConfirmedAt.slice(0, 10))})
                      </span>
                    </div>
                  )}

                  {/* Metadata Grid */}
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 ${
                      isPartner ? 'lg:grid-cols-3' : 'lg:grid-cols-4'
                    } gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3`}
                  >
                    <div>
                      <span className="text-[11px] text-slate-500 block">
                        Giám sát công trình phụ trách
                      </span>
                      <span className="font-semibold text-slate-900">
                        {inc.assignedSupervisorName || 'Đội bảo hành Nikkoh'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">
                        Thời gian xử lý cam kết
                      </span>
                      <span className="font-mono-tabular font-semibold text-slate-800">
                        {inc.startDate ? formatDateVN(inc.startDate) : formatDateVN(inc.reportedAt)} →{' '}
                        {inc.committedEndDate ? formatDateVN(inc.committedEndDate) : '—'}
                      </span>
                    </div>
                    {!isPartner && (
                      <div>
                        <span className="text-[11px] text-slate-500 block">
                          Chi phí phát sinh bảo hành
                        </span>
                        <span
                          className={`font-mono-tabular font-bold ${
                            (inc.repairCost ?? 0) > 0 ? 'text-rose-700' : 'text-slate-700'
                          }`}
                        >
                          {formatVND(inc.repairCost ?? 0)}
                        </span>
                      </div>
                    )}
                    <div>
                      <span className="text-[11px] text-slate-500 block">
                        Ngày hoàn thành thực tế
                      </span>
                      <span className="font-mono-tabular font-semibold text-emerald-700">
                        {inc.resolvedAt
                          ? `${formatDateVN(inc.resolvedAt)}${inc.completedByName ? ` · ${inc.completedByName}` : ''}`
                          : 'Chưa hoàn thành'}
                      </span>
                    </div>
                  </div>

                  {/* Before & After Photos */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
                        Ảnh hiện trạng lỗi ({inc.photoUrls.length})
                      </p>
                      {inc.photoUrls.length === 0 ? (
                        <p className="text-[11px] text-slate-400">Không đính kèm ảnh.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {inc.photoUrls.map((url, idx) => (
                            <a
                              key={url + idx}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="w-16 h-16 rounded-lg border border-slate-200 overflow-hidden block hover:opacity-90 bg-white"
                            >
                              <img
                                src={url}
                                alt={`Hiện trạng lỗi ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    {completed && (
                      <div>
                        <p className="text-[11px] font-semibold text-emerald-800 mb-1.5">
                          Ảnh báo cáo kết quả sau sửa chữa ({(inc.completionPhotoUrls ?? []).length})
                        </p>
                        {(inc.completionPhotoUrls ?? []).length === 0 ? (
                          <p className="text-[11px] text-slate-400">Chưa có ảnh kết quả.</p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {(inc.completionPhotoUrls ?? []).map((url, idx) => (
                              <a
                                key={url + idx}
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="w-16 h-16 rounded-lg border border-emerald-200 overflow-hidden block hover:opacity-90 bg-white"
                              >
                                <img
                                  src={url}
                                  alt={`Kết quả bảo hành ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                              </a>
                            ))}
                          </div>
                        )}
                        {inc.completionNote && (
                          <p className="text-slate-700 mt-2">
                            <strong>Ghi chú vật tư / nhân công xử lý:</strong>{' '}
                            {inc.completionNote}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* STEP 2: SUPERVISOR COMPLETION FORM */}
                  {canComplete && isCompletingThis && (
                    <form
                      onSubmit={(e) => handleCompleteSubmit(e, inc.id)}
                      data-testid={`warranty-complete-form-${inc.id}`}
                      className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-4 space-y-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-emerald-200 pb-2">
                        <h5 className="font-bold text-emerald-950 text-xs sm:text-sm">
                          Bước 2: Giám sát Báo cáo Hoàn thành Bảo hành
                        </h5>
                        <button
                          type="button"
                          onClick={() => setCompletingIncidentId(null)}
                          className="text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
                        >
                          Đóng
                        </button>
                      </div>

                      {completeError && (
                        <div
                          data-testid="warranty-complete-error"
                          className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{completeError}</span>
                        </div>
                      )}

                      {/* Mandatory Post-Repair Result Photos */}
                      <div className="space-y-1.5">
                        <span className="block font-semibold text-slate-800">
                          Ảnh báo cáo kết quả sau khi sửa chữa * (Bắt buộc)
                        </span>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-400 bg-white hover:bg-emerald-50 font-semibold text-emerald-800 cursor-pointer">
                            <Camera className="w-3.5 h-3.5" />
                            <span>
                              {uploadingCompletion
                                ? 'Đang tải ảnh...'
                                : 'Tải ảnh kết quả sửa chữa'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              data-testid="warranty-completion-photo-input"
                              disabled={uploadingCompletion}
                              onChange={handleCompletionPhotoUpload}
                              className="hidden"
                            />
                          </label>
                          {completionPhotos.map((url, idx) => (
                            <div
                              key={url + idx}
                              className="relative w-14 h-14 rounded-lg border border-emerald-300 overflow-hidden bg-white"
                            >
                              <img
                                src={url}
                                alt={`Kết quả ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                              <button
                                type="button"
                                aria-label="Xóa ảnh kết quả"
                                onClick={() =>
                                  setCompletionPhotos((prev) =>
                                    prev.filter((_, i) => i !== idx)
                                  )
                                }
                                className="absolute top-0.5 right-0.5 bg-slate-900/75 text-white rounded p-0.5 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`wc-cost-${inc.id}`}
                            className="block font-semibold text-slate-800 mb-1"
                          >
                            Chi phí phát sinh bảo hành (VNĐ, nhập 0 nếu không phát sinh)
                          </label>
                          <input
                            id={`wc-cost-${inc.id}`}
                            type="number"
                            min={0}
                            step={1}
                            value={repairCostInput}
                            onChange={(e) => setRepairCostInput(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-semibold"
                          />
                          <p className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                            {formatVND(Math.max(0, Math.round(Number(repairCostInput) || 0)))} · Tự động đồng bộ vào Bảng chi phí KT-02
                          </p>
                        </div>

                        <div>
                          <label
                            htmlFor={`wc-note-${inc.id}`}
                            className="block font-semibold text-slate-800 mb-1"
                          >
                            Ghi chú vật tư / nhân công xử lý
                          </label>
                          <input
                            id={`wc-note-${inc.id}`}
                            type="text"
                            value={completionNote}
                            onChange={(e) => setCompletionNote(e.target.value)}
                            placeholder="VD: Thay vật tư chống thấm + 2 công thợ sơn bả"
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setCompletingIncidentId(null)}
                          className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={completeSubmitting || uploadingCompletion}
                          data-testid={`confirm-complete-warranty-btn-${inc.id}`}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {completeSubmitting ? 'Đang lưu...' : 'Xác nhận hoàn thành'}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Warranty Incident Detail Modal (triggered by Notification Bell deep-link) */}
      {detailIncident && (() => {
        const completed = isWarrantyIncidentCompleted(detailIncident);
        const canComplete = canCompleteWarrantyIncident(currentUser, project, detailIncident);
        const severityColor =
          detailIncident.severity === 'Nghiêm trọng'
            ? 'text-rose-700 bg-rose-50 border-rose-200'
            : detailIncident.severity === 'Trung bình'
            ? 'text-amber-800 bg-amber-50 border-amber-200'
            : 'text-slate-700 bg-slate-100 border-slate-200';
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3 overflow-y-auto">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Chi tiết phiếu bảo hành ${detailIncident.title}`}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden"
            >
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <h4 className="text-sm font-bold truncate">
                    Phiếu Bảo hành — {detailIncident.title}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailIncidentId(null)}
                  className="text-slate-300 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs max-h-[78vh] overflow-y-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 rounded border font-semibold ${severityColor}`}>
                    {detailIncident.severity}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-bold ${
                      completed ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {completed ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5" />
                    )}
                    <span>{completed ? 'Đã hoàn thành' : 'Đang xử lý'}</span>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600">
                    Lập phiếu: <strong>{detailIncident.reportedByName}</strong> (
                    {formatDateVN(detailIncident.reportedAt)})
                  </span>
                </div>

                {detailIncident.description && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="font-bold text-slate-800 mb-1">Mô tả sự cố</p>
                    <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {detailIncident.description}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Giám sát phụ trách</span>
                    <span className="font-semibold text-slate-900">
                      {detailIncident.assignedSupervisorName || 'Đội bảo hành Nikkoh'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Thời gian cam kết</span>
                    <span className="font-mono-tabular font-semibold text-slate-800">
                      {detailIncident.startDate
                        ? formatDateVN(detailIncident.startDate)
                        : formatDateVN(detailIncident.reportedAt)}{' '}
                      →{' '}
                      {detailIncident.committedEndDate
                        ? formatDateVN(detailIncident.committedEndDate)
                        : '—'}
                    </span>
                  </div>
                  {!isPartner && (
                    <div>
                      <span className="text-[11px] text-slate-500 block">
                        Chi phí sửa chữa bảo hành
                      </span>
                      <span className="font-mono-tabular font-bold text-rose-700">
                        {formatVND(detailIncident.repairCost ?? 0)}
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-[11px] text-slate-500 block">Hoàn thành thực tế</span>
                    <span className="font-mono-tabular font-semibold text-emerald-700">
                      {detailIncident.resolvedAt
                        ? formatDateVN(detailIncident.resolvedAt)
                        : 'Chưa hoàn thành'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="font-semibold text-slate-700 mb-1.5">
                      Ảnh hiện trạng lỗi ({detailIncident.photoUrls.length})
                    </p>
                    {detailIncident.photoUrls.length === 0 ? (
                      <p className="text-slate-400">Không đính kèm ảnh.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {detailIncident.photoUrls.map((url, idx) => (
                          <a
                            key={url + idx}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="w-20 h-20 rounded-lg border border-slate-200 overflow-hidden block"
                          >
                            <img
                              src={url}
                              alt={`Hiện trạng lỗi ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-emerald-800 mb-1.5">
                      Ảnh sau sửa chữa ({(detailIncident.completionPhotoUrls ?? []).length})
                    </p>
                    {(detailIncident.completionPhotoUrls ?? []).length === 0 ? (
                      <p className="text-slate-400">Chưa có ảnh kết quả.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {(detailIncident.completionPhotoUrls ?? []).map((url, idx) => (
                          <a
                            key={url + idx}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="w-20 h-20 rounded-lg border border-emerald-200 overflow-hidden block"
                          >
                            <img
                              src={url}
                              alt={`Kết quả bảo hành ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {detailIncident.completionNote && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                    <strong>Ghi chú xử lý:</strong> {detailIncident.completionNote}
                  </div>
                )}
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDetailIncidentId(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Đóng
                </button>
                {canComplete && !isPartner && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailIncident;
                      setDetailIncidentId(null);
                      openCompletionForm(target);
                      scrollToAndHighlightDomId(`warranty-incident-${target.id}`);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Báo cáo hoàn thành bảo hành</span>
                  </button>
                )}
                {completed &&
                  currentUser.role === 'CLIENT_OWNER' &&
                  !detailIncident.clientConfirmedAt &&
                  onClientConfirmWarrantyIncident && (
                    <button
                      type="button"
                      onClick={() => {
                        void onClientConfirmWarrantyIncident(project.id, detailIncident.id);
                        setDetailIncidentId(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Xác nhận đã hoàn thành bảo hành</span>
                    </button>
                  )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
