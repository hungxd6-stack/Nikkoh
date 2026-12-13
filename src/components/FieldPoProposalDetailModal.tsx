import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Banknote,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  ExternalLink,
  FileText,
  History,
  IdCard,
  Image as ImageIcon,
  Phone,
  RotateCcw,
  Send,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  FieldPoProposal,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import {
  canApproveSiteAdvance,
  canEditOrDeletePoContract,
  canManagePurchaseOrders,
  getAccountantPoDelegationInfo,
} from '../utils/permissions';
import {
  isFieldProposalReturnedToSupervisor,
  isFieldProposalWaitingPmApproval,
  type PmFieldProposalReviewDecision,
  syncConstructionAdvancesToSiteAdvances,
} from '../utils/siteSupervisorWorkflow';
import {
  canCancelProposalOrPo,
  canHardDeleteUnlinkedOrProposedItem,
} from '../utils/poCancellationAndAdjustment';

const PROPOSAL_SUPPLEMENT_FIELD_OPTIONS = [
  'Ảnh CCCD 2 mặt rõ nét',
  'Số CCCD / Ngày cấp / Nơi cấp',
  'Địa chỉ thường trú đối tác',
  'Số điện thoại liên hệ',
  'Thông tin tài khoản ngân hàng',
  'File báo giá / Bảng khối lượng',
  'Hạng mục công việc / Đơn giá',
];

interface FieldPoProposalDetailModalProps {
  project: Project;
  proposal: FieldPoProposal;
  currentUser: UserAccount;
  users?: UserAccount[];
  linkedPo?: PurchaseOrder | null;
  onClose: () => void;
  onPmReview?: (
    proposalId: string,
    decision: PmFieldProposalReviewDecision,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestSupplement?: (
    proposalId: string,
    missingFields: string[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreatePoFromProposal?: (proposal: FieldPoProposal) => void;
  onEditAndResubmit?: (proposal: FieldPoProposal) => void;
  onOpenLinkedPo?: (po: PurchaseOrder) => void;
  onCancelProposal?: (proposal: FieldPoProposal) => void;
  onHardDeleteProposal?: (
    proposal: FieldPoProposal
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

function formatDateTimeVn(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getProposalStatusMeta(proposal: FieldPoProposal, isAcctDelegated: boolean) {
  switch (proposal.status) {
    case 'PENDING_PM_APPROVAL':
    case 'PENDING_PM_ADVANCE_APPROVAL':
      return {
        label: proposal.isPaidFromAdvance
          ? 'Chờ PM phê duyệt (Chi từ tạm ứng)'
          : 'Chờ PM phê duyệt',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
      };
    case 'PM_REVISION_REQUESTED':
      return {
        label: 'PM yêu cầu sửa lại',
        badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
      };
    case 'NEEDS_SUPPLEMENT':
      return {
        label: isAcctDelegated
          ? 'Kế toán (Kiêm PO) yêu cầu bổ sung'
          : 'Purchasing yêu cầu bổ sung',
        badgeClass: 'bg-orange-100 text-orange-900 border-orange-300',
      };
    case 'PENDING_PURCHASING':
      return {
        label: isAcctDelegated
          ? 'PM đã duyệt — Chờ Kế toán (Kiêm PO) lập PO'
          : 'PM đã duyệt — Chờ Purchasing lập PO',
        badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
      };
    case 'PO_CREATED':
      return {
        label: proposal.linkedPoNumberDisplay
          ? `Đã lập PO ${proposal.linkedPoNumberDisplay}`
          : 'Đã lập PO',
        badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      };
    case 'REJECTED':
      return {
        label: 'Bị từ chối',
        badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
      };
    case 'CANCELLED':
      return {
        label: 'ĐÃ HỦY BỎ',
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-300',
      };
    default:
      return {
        label: 'Đang xử lý',
        badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
      };
  }
}

export const FieldPoProposalDetailModal: React.FC<FieldPoProposalDetailModalProps> = ({
  project,
  proposal,
  currentUser,
  users = [],
  linkedPo,
  onClose,
  onPmReview,
  onRequestSupplement,
  onCreatePoFromProposal,
  onEditAndResubmit,
  onOpenLinkedPo,
  onCancelProposal,
  onHardDeleteProposal,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmHardDelete, setConfirmHardDelete] = useState(false);
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revisionReason, setRevisionReason] = useState('');
  const [showSupplementForm, setShowSupplementForm] = useState(false);
  const [selectedMissingFields, setSelectedMissingFields] = useState<string[]>(
    proposal.missingFields ?? []
  );
  const [supplementNote, setSupplementNote] = useState(proposal.supplementNote ?? '');
  const [zoomedImage, setZoomedImage] = useState<{ url: string; title: string } | null>(null);

  const delegationInfo = useMemo(
    () => getAccountantPoDelegationInfo(project, users),
    [project, users]
  );
  const nextProcessorLabel = delegationInfo.isDelegated
    ? 'Kế toán (Kiêm PO)'
    : 'Purchasing';

  const statusMeta = getProposalStatusMeta(proposal, delegationInfo.isDelegated);

  const isWaitingPm = isFieldProposalWaitingPmApproval(proposal.status);
  const isReturned = isFieldProposalReturnedToSupervisor(proposal.status);
  const canPmAct = isWaitingPm && canApproveSiteAdvance(currentUser, project) && Boolean(onPmReview);

  const canPurchasingCreatePo =
    proposal.status === 'PENDING_PURCHASING' &&
    canManagePurchaseOrders(currentUser, project) &&
    canEditOrDeletePoContract(currentUser, false, project, users) &&
    Boolean(onCreatePoFromProposal);

  const canPurchasingRequestSupplement =
    proposal.status === 'PENDING_PURCHASING' &&
    Boolean(onRequestSupplement) &&
    (currentUser.role === 'PURCHASING' ||
      currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR' ||
      (currentUser.role === 'ACCOUNTANT' && delegationInfo.isDelegated));

  const canSupervisorEditResubmit =
    isReturned &&
    Boolean(onEditAndResubmit) &&
    (proposal.createdById === currentUser.id ||
      project.leadPmId === currentUser.id ||
      currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR');

  const canCancelThisProposal = Boolean(
    onCancelProposal &&
      canCancelProposalOrPo(currentUser, project, {
        kind: 'PROPOSAL',
        proposal,
      })
  );

  const canHardDeleteThisProposal = Boolean(
    onHardDeleteProposal &&
      canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
        kind: 'PROPOSAL',
        proposal,
      })
  );

  const linkedAdvance = useMemo(() => {
    if (!proposal.isPaidFromAdvance || !proposal.linkedAdvanceId) return null;
    const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
    return allAdvances.find((a) => a.id === proposal.linkedAdvanceId) ?? null;
  }, [project, proposal.isPaidFromAdvance, proposal.linkedAdvanceId]);

  const workflowSteps = useMemo(() => {
    const pmDone =
      proposal.status === 'PENDING_PURCHASING' ||
      proposal.status === 'NEEDS_SUPPLEMENT' ||
      proposal.status === 'PO_CREATED';
    const pmReturned = proposal.status === 'PM_REVISION_REQUESTED' || proposal.status === 'REJECTED';
    const poDone = proposal.status === 'PO_CREATED';
    const poReturned = proposal.status === 'NEEDS_SUPPLEMENT';

    const linkedPoPaid = Boolean(
      linkedPo &&
        linkedPo.installments.length > 0 &&
        linkedPo.installments.every((i) => i.isPaid)
    );

    const createdByPmOrDir =
      proposal.createdByRole === 'PM' ||
      proposal.createdByRole === 'PROJECT_DIRECTOR' ||
      proposal.createdByRole === 'SUPER_ADMIN';

    return [
      {
        step: 1,
        title: createdByPmOrDir ? 'PM lập & duyệt KT' : 'Giám sát gửi',
        sub: proposal.createdByName,
        state: 'done' as const,
      },
      {
        step: 2,
        title: 'PM phê duyệt',
        sub: pmDone
          ? proposal.pmReviewedByName || proposal.pmAdvanceReviewedByName || 'Đã duyệt'
          : pmReturned
          ? 'Yêu cầu sửa lại'
          : 'Đang chờ PM duyệt',
        state: pmDone
          ? ('done' as const)
          : pmReturned
          ? ('returned' as const)
          : ('active' as const),
      },
      {
        step: 3,
        title: delegationInfo.isDelegated ? 'Kế toán lập PO' : 'Purchasing lập PO',
        sub: poDone
          ? proposal.linkedPoNumberDisplay || 'Đã lập PO'
          : poReturned
          ? 'Yêu cầu bổ sung'
          : pmDone
          ? 'Chờ lập PO & HĐ'
          : 'Chưa tới bước',
        state: poDone
          ? ('done' as const)
          : poReturned
          ? ('returned' as const)
          : pmDone
          ? ('active' as const)
          : ('pending' as const),
      },
      {
        step: 4,
        title: 'Kế toán thanh toán',
        sub: proposal.isPaidFromAdvance
          ? 'Trừ tạm ứng (Không lập ĐNTT)'
          : linkedPoPaid
          ? 'Đã thanh toán đủ'
          : poDone
          ? 'Theo tiến độ ĐNTT'
          : 'Chưa tới bước',
        state:
          linkedPoPaid || (poDone && proposal.isPaidFromAdvance)
            ? ('done' as const)
            : poDone
            ? ('active' as const)
            : ('pending' as const),
      },
    ];
  }, [proposal, linkedPo, delegationInfo.isDelegated]);

  const auditEntries = useMemo(() => {
    if (proposal.history && proposal.history.length > 0) {
      return proposal.history;
    }
    const fallback = [
      {
        at: proposal.createdAt,
        actorName: proposal.createdByName,
        actorRole: proposal.createdByRole,
        action: 'SUBMITTED',
        note: proposal.isPaidFromAdvance
          ? 'Gửi đề xuất (Chi từ tạm ứng công trường)'
          : 'Gửi đề xuất (Nguồn tiền mới)',
      },
    ];
    if (proposal.pmReviewedAt || proposal.pmAdvanceReviewedAt) {
      fallback.push({
        at: (proposal.pmReviewedAt || proposal.pmAdvanceReviewedAt)!,
        actorName: proposal.pmReviewedByName || proposal.pmAdvanceReviewedByName || 'PM',
        actorRole: 'PM',
        action: proposal.pmRevisionReason ? 'PM_REQUESTED_REVISION' : 'PM_APPROVED',
        note:
          proposal.pmRevisionReason ||
          proposal.pmReviewNote ||
          proposal.pmAdvanceNote ||
          'PM đã xử lý đề xuất',
      });
    }
    if (proposal.supplementRequestedAt) {
      fallback.push({
        at: proposal.supplementRequestedAt,
        actorName: proposal.supplementRequestedBy || 'Purchasing',
        actorRole: 'PURCHASING',
        action: 'PURCHASING_REQUESTED_SUPPLEMENT',
        note: proposal.supplementNote || (proposal.missingFields ?? []).join(', '),
      });
    }
    if (proposal.rejectedAt) {
      fallback.push({
        at: proposal.rejectedAt,
        actorName: proposal.rejectedByName || 'Quản lý',
        actorRole: 'PURCHASING',
        action: 'REJECTED',
        note: proposal.rejectionReason || 'Từ chối đề xuất',
      });
    }
    return fallback;
  }, [proposal]);

  const handlePmDecision = async (
    decision: PmFieldProposalReviewDecision,
    note?: string
  ) => {
    if (!onPmReview) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await onPmReview(proposal.id, decision, note);
      if (!res.ok) {
        setErrorMsg(res.error || 'Không thể xử lý phê duyệt đề xuất.');
      } else {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSupplement = async () => {
    if (!onRequestSupplement) return;
    setErrorMsg(null);
    if (selectedMissingFields.length === 0 && !supplementNote.trim()) {
      setErrorMsg('Vui lòng chọn ít nhất 1 mục thiếu hoặc nhập ghi chú yêu cầu bổ sung.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onRequestSupplement(
        proposal.id,
        selectedMissingFields,
        supplementNote.trim()
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Không thể gửi yêu cầu bổ sung.');
      } else {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const toggleMissingField = (field: string) => {
    setSelectedMissingFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Chi tiết đề xuất ${proposal.partnerName}`}
      data-testid="field-po-proposal-detail-modal"
      className="fixed inset-0 z-[88] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-slate-900 text-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                Đề xuất công trường
              </span>
              <span className="inline-flex items-center rounded-md bg-white border border-slate-300 text-slate-700 px-2 py-0.5 text-[11px] font-semibold">
                {proposal.targetType === 'LABOR'
                  ? 'Nhân công / Tổ thợ'
                  : 'Vật tư ngoài (NCC)'}
              </span>
              <span
                data-testid="proposal-detail-status-badge"
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 truncate">
              {proposal.partnerName}
            </h3>
            <p className="text-xs text-slate-500">
              Dự án: <strong className="text-slate-700">{project.code}</strong> — {project.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ chi tiết"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {proposal.status === 'CANCELLED' && (
            <div
              data-testid="proposal-cancelled-banner"
              className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-rose-950 space-y-1"
            >
              <div className="flex items-center gap-2 font-bold text-rose-800">
                <Ban className="w-4 h-4 shrink-0" />
                <span>
                  Đề xuất ĐÃ HỦY BỎ — Người hủy: {proposal.cancelledByName || 'Quản lý'}
                  {proposal.cancelledAt ? ` · ${formatDateTimeVn(proposal.cancelledAt)}` : ''}
                </span>
              </div>
              <p className="text-xs text-rose-900 pl-6">
                Lý do hủy bỏ: <strong>{proposal.cancelReason || 'Không ghi rõ lý do'}</strong>
              </p>
            </div>
          )}

          {/* Alert Banner if PM Revision / Purchasing Supplement / Rejected */}
          {proposal.status === 'PM_REVISION_REQUESTED' && (
            <div
              data-testid="proposal-pm-revision-banner"
              className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-rose-950 space-y-1"
            >
              <div className="flex items-center gap-2 font-bold text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  PM {proposal.pmReviewedByName || ''} yêu cầu chỉnh sửa lại đề xuất
                  {proposal.pmReviewedAt ? ` (${formatDateTimeVn(proposal.pmReviewedAt)})` : ''}
                </span>
              </div>
              <p className="text-xs text-rose-900 pl-6">
                Lý do: <strong>{proposal.pmRevisionReason || proposal.pmReviewNote || 'Chưa ghi rõ lý do'}</strong>
              </p>
            </div>
          )}

          {proposal.status === 'NEEDS_SUPPLEMENT' && (
            <div
              data-testid="proposal-supplement-banner"
              className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 text-orange-950 space-y-1.5"
            >
              <div className="flex items-center gap-2 font-bold text-orange-900">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {proposal.supplementRequestedBy || nextProcessorLabel} yêu cầu BỔ SUNG thông tin
                  {proposal.supplementRequestedAt
                    ? ` (${formatDateTimeVn(proposal.supplementRequestedAt)})`
                    : ''}
                </span>
              </div>
              {(proposal.missingFields ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {(proposal.missingFields ?? []).map((field) => (
                    <span
                      key={field}
                      className="inline-flex items-center rounded bg-white border border-orange-300 px-2 py-0.5 text-[11px] font-semibold text-orange-900"
                    >
                      • {field}
                    </span>
                  ))}
                </div>
              )}
              {proposal.supplementNote && (
                <p className="text-xs text-orange-900 pl-6">
                  Ghi chú: <strong>{proposal.supplementNote}</strong>
                </p>
              )}
            </div>
          )}

          {proposal.status === 'REJECTED' && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-rose-950 space-y-1">
              <div className="flex items-center gap-2 font-bold text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Đề xuất bị từ chối bởi {proposal.rejectedByName || 'Quản lý'}
                  {proposal.rejectedAt ? ` (${formatDateTimeVn(proposal.rejectedAt)})` : ''}
                </span>
              </div>
              <p className="text-xs text-rose-900 pl-6">
                Lý do: <strong>{proposal.rejectionReason || 'Không có ghi chú'}</strong>
              </p>
            </div>
          )}

          {/* 4-Step Workflow Progress Bar */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-3">
              Tiến trình luồng duyệt (4 bước)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {workflowSteps.map((s) => (
                <div
                  key={s.step}
                  className={`rounded-lg border px-3 py-2 ${
                    s.state === 'done'
                      ? 'border-emerald-200 bg-emerald-50/80'
                      : s.state === 'returned'
                      ? 'border-rose-300 bg-rose-50'
                      : s.state === 'active'
                      ? 'border-amber-300 bg-amber-50'
                      : 'border-slate-200 bg-white opacity-70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-[11px]">
                    {s.state === 'done' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : s.state === 'returned' ? (
                      <RotateCcw className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    ) : (
                      <Clock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          s.state === 'active' ? 'text-amber-600' : 'text-slate-400'
                        }`}
                      />
                    )}
                    <span className="text-slate-900">
                      {s.step}. {s.title}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5 truncate" title={s.sub}>
                    {s.sub}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Core Proposal Metadata Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left: Proposal & Funding */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-white">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Thông tin đề xuất &amp; Nguồn chi
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-400 block text-[11px]">Người đề xuất</span>
                  <span className="font-semibold text-slate-900 inline-flex items-center gap-1 mt-0.5">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    {proposal.createdByName}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Thời gian gửi</span>
                  <span className="font-semibold text-slate-800 inline-flex items-center gap-1 mt-0.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {formatDateTimeVn(proposal.createdAt)}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <span className="text-slate-400 block text-[11px]">Hạng mục công việc / Vật tư</span>
                <p className="font-semibold text-slate-900 mt-0.5 whitespace-pre-line">
                  {proposal.workScope}
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-400 block text-[11px]">Nguồn chi</span>
                  <span
                    className={`inline-flex items-center gap-1 font-bold mt-0.5 ${
                      proposal.isPaidFromAdvance ? 'text-amber-700' : 'text-sky-700'
                    }`}
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    {proposal.isPaidFromAdvance
                      ? 'Chi từ Tạm ứng công trường'
                      : 'Nguồn tiền mới (Lập PO & ĐNTT)'}
                  </span>
                  {linkedAdvance && (
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      Quỹ: {linkedAdvance.code} — {linkedAdvance.description}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Hóa đơn VAT</span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {proposal.targetType === 'LABOR'
                      ? 'Nhân công cá nhân (Khấu trừ 10% TNCN)'
                      : proposal.hasInvoice
                      ? 'Có hóa đơn VAT'
                      : 'Không hóa đơn VAT'}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Partner Identity & Bank */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-white">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Thông tin Đối tác &amp; Tài khoản nhận tiền
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-400 block text-[11px]">Số điện thoại</span>
                  <span className="font-semibold text-slate-900 inline-flex items-center gap-1 mt-0.5 font-mono-tabular">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {proposal.phone || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Số CCCD</span>
                  <span className="font-semibold text-slate-900 inline-flex items-center gap-1 mt-0.5 font-mono-tabular">
                    <IdCard className="w-3.5 h-3.5 text-slate-400" />
                    {proposal.idCardNumber || '—'}
                  </span>
                </div>
              </div>

              {(proposal.idCardDate || proposal.idCardPlace || proposal.partnerDob) && (
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  {proposal.partnerDob && (
                    <div>
                      Ngày sinh: <strong className="text-slate-800">{proposal.partnerDob}</strong>
                    </div>
                  )}
                  {(proposal.idCardDate || proposal.idCardPlace) && (
                    <div>
                      Cấp ngày: <strong className="text-slate-800">{proposal.idCardDate || '—'}</strong>
                      {proposal.idCardPlace ? ` · Nơi cấp: ${proposal.idCardPlace}` : ''}
                    </div>
                  )}
                </div>
              )}

              {proposal.partnerAddress && (
                <div>
                  <span className="text-slate-400 block text-[11px]">Địa chỉ</span>
                  <span className="text-slate-800 font-medium">{proposal.partnerAddress}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-1">
                <span className="text-slate-400 block text-[11px]">Tài khoản ngân hàng</span>
                {proposal.bankAccountNumber || proposal.bankName ? (
                  <div className="space-y-0.5">
                    <div className="font-bold text-slate-900 font-mono-tabular inline-flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                      {proposal.bankAccountNumber || 'Chưa nhập STK'}
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2">
                      {proposal.bankAccountHolder && (
                        <span>Chủ TK: <strong>{proposal.bankAccountHolder}</strong></span>
                      )}
                      {proposal.bankName && (
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-slate-400" />
                          {proposal.bankName}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="text-slate-400 italic">Chưa cập nhật số tài khoản</span>
                )}
              </div>
            </div>
          </div>

          {/* Financial Value Breakdown */}
          <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 inline-flex items-center gap-1.5">
                <Banknote className="w-4 h-4 text-emerald-600" />
                Giá trị đề xuất
              </span>
              <span className="font-mono-tabular text-base font-bold text-slate-900">
                {formatVND(proposal.amount)}
              </span>
            </div>

            {proposal.targetType === 'LABOR' &&
            proposal.laborWorkItems &&
            proposal.laborWorkItems.length > 0 ? (
              <div className="p-4 space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                      <tr>
                        <th className="py-2 px-2.5">Hạng mục thi công</th>
                        <th className="py-2 px-2.5 text-right">SL</th>
                        <th className="py-2 px-2.5">ĐVT</th>
                        <th className="py-2 px-2.5 text-right">Thực nhận (Net)</th>
                        <th className="py-2 px-2.5 text-right">Tổng Gross (gồm 10% TNCN)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {proposal.laborWorkItems.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 px-2.5 font-medium text-slate-800">
                            <div>{item.name}</div>
                            {item.acceptanceCriteria && (
                              <div className="text-[11px] text-slate-500">
                                Nghiệm thu: {item.acceptanceCriteria}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono-tabular">
                            {item.quantity}
                          </td>
                          <td className="py-2 px-2.5">{item.unit}</td>
                          <td className="py-2 px-2.5 text-right font-mono-tabular text-slate-700">
                            {formatVND(item.netAmount)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono-tabular font-semibold text-slate-900">
                            {formatVND(item.grossAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <span className="text-[11px] text-slate-500 block">Tổng thực nhận (Net)</span>
                    <span className="font-mono-tabular font-bold text-slate-900">
                      {formatVND(proposal.laborTotalNet ?? 0)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-amber-50/70 px-3 py-2">
                    <span className="text-[11px] text-amber-800 block">Thuế TNCN 10% (Gross-up)</span>
                    <span className="font-mono-tabular font-bold text-amber-900">
                      {formatVND(proposal.laborTncnTax ?? 0)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-emerald-50/80 px-3 py-2">
                    <span className="text-[11px] text-emerald-800 block">Tổng giá trị HĐ (Gross)</span>
                    <span className="font-mono-tabular font-bold text-emerald-900">
                      {formatVND(proposal.laborTotalGross ?? proposal.amount)}
                    </span>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* CCCD Images + Attached Quotation */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 p-3 bg-white space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700 inline-flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
                  CCCD Mặt trước
                </span>
                {proposal.idCardFrontUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomedImage({
                        url: proposal.idCardFrontUrl,
                        title: `CCCD Mặt trước — ${proposal.partnerName}`,
                      })
                    }
                    className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Phóng to
                  </button>
                )}
              </div>
              {proposal.idCardFrontUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      url: proposal.idCardFrontUrl,
                      title: `CCCD Mặt trước — ${proposal.partnerName}`,
                    })
                  }
                  className="block w-full h-32 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer"
                >
                  <img
                    src={proposal.idCardFrontUrl}
                    alt="CCCD Mặt trước"
                    className="w-full h-full object-cover hover:scale-105 transition-transform"
                  />
                </button>
              ) : (
                <div className="h-32 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400">
                  Chưa có ảnh
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-3 bg-white space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700 inline-flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
                  CCCD Mặt sau
                </span>
                {proposal.idCardBackUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomedImage({
                        url: proposal.idCardBackUrl,
                        title: `CCCD Mặt sau — ${proposal.partnerName}`,
                      })
                    }
                    className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Phóng to
                  </button>
                )}
              </div>
              {proposal.idCardBackUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      url: proposal.idCardBackUrl,
                      title: `CCCD Mặt sau — ${proposal.partnerName}`,
                    })
                  }
                  className="block w-full h-32 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer"
                >
                  <img
                    src={proposal.idCardBackUrl}
                    alt="CCCD Mặt sau"
                    className="w-full h-full object-cover hover:scale-105 transition-transform"
                  />
                </button>
              ) : (
                <div className="h-32 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400">
                  Chưa có ảnh
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-3 bg-white space-y-2 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700 inline-flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  File Báo giá đính kèm
                </span>
              </div>
              {proposal.quotationUrl ? (
                <div className="flex-1 flex flex-col justify-between gap-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-slate-700 font-medium break-all line-clamp-3">
                    {proposal.quotationName || 'File báo giá đính kèm'}
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={proposal.quotationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Mở file báo giá
                    </a>
                  </div>
                </div>
              ) : (
                <div className="h-32 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 text-center px-3">
                  Không đính kèm file báo giá
                </div>
              )}
            </div>
          </div>

          {/* Audit History */}
          <div className="rounded-xl border border-slate-200 p-4 bg-white space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 inline-flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Lịch sử xử lý đề xuất
            </div>
            <div className="space-y-2">
              {auditEntries.map((entry, idx) => (
                <div
                  key={`${entry.at}-${idx}`}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-l-2 border-slate-200 pl-3 py-0.5"
                >
                  <div>
                    <span className="font-bold text-slate-900">{entry.actorName}</span>
                    {entry.note && (
                      <span className="text-slate-600"> — {entry.note}</span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    {formatDateTimeVn(entry.at)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Inline PM Revision Reason Form */}
          {canPmAct && showRevisionForm && (
            <div
              data-testid="pm-revision-form"
              className="rounded-xl border border-rose-300 bg-rose-50/70 p-4 space-y-3"
            >
              <div className="font-bold text-rose-900">
                Nhập nội dung yêu cầu Giám sát chỉnh sửa / lý do từ chối:
              </div>
              <textarea
                rows={3}
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
                placeholder="Ví dụ: Đơn giá cao hơn dự toán, cần bổ sung lại bảng khối lượng hoặc chụp lại ảnh CCCD rõ nét hơn..."
                className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setShowRevisionForm(false);
                    setErrorMsg(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  data-testid="confirm-pm-revision-btn"
                  onClick={() =>
                    void handlePmDecision('REQUEST_REVISION', revisionReason)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Gửi yêu cầu sửa về Giám sát
                </button>
              </div>
            </div>
          )}

          {/* Inline Purchasing BỔ SUNG Form */}
          {canPurchasingRequestSupplement && showSupplementForm && (
            <div
              data-testid="proposal-supplement-form"
              className="rounded-xl border border-orange-300 bg-orange-50/80 p-4 space-y-3"
            >
              <div className="font-bold text-orange-950">
                Chọn các mục còn thiếu để gửi yêu cầu BỔ SUNG về Giám sát &amp; PM:
              </div>
              <div className="flex flex-wrap gap-2">
                {PROPOSAL_SUPPLEMENT_FIELD_OPTIONS.map((opt) => {
                  const active = selectedMissingFields.includes(opt);
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => toggleMissingField(opt)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-orange-600 border-orange-600 text-white'
                          : 'bg-white border-orange-200 text-orange-900 hover:bg-orange-100'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {opt}
                    </button>
                  );
                })}
              </div>
              <textarea
                rows={2}
                value={supplementNote}
                onChange={(e) => setSupplementNote(e.target.value)}
                placeholder="Ghi chú chi tiết yêu cầu bổ sung (ví dụ: Bổ sung số tài khoản ngân hàng chủ tổ thợ)..."
                className="w-full rounded-lg border border-orange-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-orange-500 focus:outline-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setShowSupplementForm(false);
                    setErrorMsg(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  data-testid="confirm-proposal-supplement-btn"
                  onClick={() => void handleConfirmSupplement()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Gửi yêu cầu BỔ SUNG
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Đóng
            </button>
            {canCancelThisProposal && onCancelProposal && (
              <button
                type="button"
                data-testid="proposal-detail-cancel-btn"
                onClick={() => onCancelProposal(proposal)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>✕ Hủy bỏ</span>
              </button>
            )}
            {canHardDeleteThisProposal && onHardDeleteProposal && (
              confirmHardDelete ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400 bg-rose-50 px-2.5 py-1.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmHardDelete(false)}
                    className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Thôi
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    data-testid="proposal-detail-hard-delete-confirm-btn"
                    onClick={async () => {
                      setErrorMsg(null);
                      setSubmitting(true);
                      try {
                        const res = await onHardDeleteProposal(proposal);
                        if (!res.ok) {
                          setErrorMsg(res.error || 'Không thể xóa hẳn đề xuất.');
                          setConfirmHardDelete(false);
                        } else {
                          onClose();
                        }
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="px-2.5 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    Xác nhận xóa hẳn
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="proposal-detail-hard-delete-btn"
                  onClick={() => setConfirmHardDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa hẳn</span>
                </button>
              )
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* PM / Director Approval Buttons */}
            {canPmAct && !showRevisionForm && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  data-testid="pm-request-revision-btn"
                  onClick={() => {
                    setShowRevisionForm(true);
                    setErrorMsg(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>↩ Yêu cầu Giám sát sửa / Từ chối</span>
                </button>

                {proposal.isPaidFromAdvance && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handlePmDecision('APPROVE_REDIRECT_NEW_FUND')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <span>Chuyển Nguồn mới (Không trừ tạm ứng)</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  data-testid="pm-approve-proposal-btn"
                  onClick={() => void handlePmDecision('APPROVE')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {proposal.isPaidFromAdvance
                      ? `✓ Duyệt trừ tạm ứng & Chuyển ${nextProcessorLabel}`
                      : `✓ Phê duyệt & Chuyển ${nextProcessorLabel}`}
                  </span>
                </button>
              </>
            )}

            {/* Purchasing / Delegated Accountant Buttons */}
            {canPurchasingRequestSupplement && !showSupplementForm && (
              <button
                type="button"
                disabled={submitting}
                data-testid="proposal-request-supplement-btn"
                onClick={() => {
                  setShowSupplementForm(true);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-orange-400 bg-orange-50 hover:bg-orange-100 text-orange-900 text-xs font-bold cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>BỔ SUNG</span>
              </button>
            )}

            {canPurchasingCreatePo && onCreatePoFromProposal && (
              <button
                type="button"
                disabled={submitting}
                data-testid="proposal-create-po-btn"
                onClick={() => {
                  onClose();
                  onCreatePoFromProposal(proposal);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <span>
                  {proposal.isPaidFromAdvance
                    ? 'Lập PO lưu hồ sơ (Tạm ứng)'
                    : 'Lập PO & Hợp đồng'}
                </span>
              </button>
            )}

            {/* Supervisor Edit & Resubmit Button */}
            {canSupervisorEditResubmit && onEditAndResubmit && (
              <button
                type="button"
                data-testid="supervisor-resubmit-proposal-btn"
                onClick={() => {
                  onClose();
                  onEditAndResubmit(proposal);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Chỉnh sửa &amp; GỬI LẠI</span>
              </button>
            )}

            {/* Open Linked PO Button */}
            {linkedPo && onOpenLinkedPo && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLinkedPo(linkedPo);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <span>Mở hồ sơ PO {proposal.linkedPoNumberDisplay || linkedPo.poNumber}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Lightbox Image Zoom */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-[95] bg-slate-950/85 flex flex-col items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setZoomedImage(null);
          }}
        >
          <div
            className="max-w-3xl w-full space-y-3"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-white">
              <span className="text-sm font-bold">{zoomedImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={zoomedImage.url}
              alt={zoomedImage.title}
              className="w-full max-h-[80vh] object-contain rounded-xl bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
