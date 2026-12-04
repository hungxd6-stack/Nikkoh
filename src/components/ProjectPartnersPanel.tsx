import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  MessageSquareShare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ExternalPartnerRoleId,
  PartnerAccessStage,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { EXTERNAL_PARTNER_ROLES, getRoleLabel } from '../utils/formatters';
import {
  buildPartnerPortalUrl,
  buildZaloInviteMessage,
  canPermanentlyDeletePartnerForProject,
  canToggleClientDefectTab,
  CreatePartnerAccountPayload,
  generatePartnerPin,
  getPartnerStageLabel,
  getProjectPartners,
  isValidPartnerPin,
} from '../utils/partnerPortal';
import { canManageProjectPartners } from '../utils/permissions';

interface ProjectPartnersPanelProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  onCreatePartnerAccount?: (
    projectId: string,
    payload: CreatePartnerAccountPayload
  ) =>
    | Promise<{ ok: boolean; partner?: UserAccount; error?: string }>
    | { ok: boolean; partner?: UserAccount; error?: string };
  onUpdatePartnerAccessStage?: (
    projectId: string,
    targetUserId: string,
    nextStage: PartnerAccessStage
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResetPartnerPin?: (
    projectId: string,
    targetUserId: string,
    newPin: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePartnerAccount?: (
    projectId: string,
    targetUserId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onToggleAllowClientDefectTab?: (
    projectId: string,
    allow: boolean
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const ProjectPartnersPanel: React.FC<ProjectPartnersPanelProps> = ({
  project,
  currentUser,
  users,
  onCreatePartnerAccount,
  onUpdatePartnerAccessStage,
  onResetPartnerPin,
  onDeletePartnerAccount,
  onToggleAllowClientDefectTab,
}) => {
  const canManage = canManageProjectPartners(currentUser, project);
  const partners = useMemo(() => getProjectPartners(users, project.id), [users, project.id]);
  const canToggleDefect = canToggleClientDefectTab(currentUser, project, partners);
  const leadPmUser = useMemo(
    () => users.find((u) => u.id === project.leadPmId),
    [users, project.leadPmId]
  );
  const deleteGate = useMemo(() => canPermanentlyDeletePartnerForProject(project), [project]);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createdPartner, setCreatedPartner] = useState<{
    partner: UserAccount;
    pin: string;
  } | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [partnerCompany, setPartnerCompany] = useState(project.client || '');
  const [role, setRole] = useState<ExternalPartnerRoleId>('CLIENT_OWNER');
  const [pin, setPin] = useState<string>(() => generatePartnerPin());
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeletePartner, setConfirmDeletePartner] = useState<UserAccount | null>(null);

  if (!canManage && !canToggleDefect) return null;

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nikkoh.vn';

  const triggerToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3600);
  };

  const handleCopyZalo = async (partner: UserAccount, pinOverride?: string) => {
    const msg = buildZaloInviteMessage({
      partner,
      project,
      pmUser: leadPmUser,
      origin,
      pinOverride,
    });
    const ok = await copyTextSafe(msg);
    if (ok) {
      triggerToast('Đã copy mẫu tin nhắn Zalo — Sẵn sàng dán gửi khách!');
    } else {
      setActionError('Không thể tự động copy vào bộ nhớ tạm. Vui lòng thử lại.');
    }
  };

  const openCreateModal = () => {
    setCreatedPartner(null);
    setName('');
    setEmail('');
    setPhone('');
    setPartnerCompany(project.client || '');
    setRole('CLIENT_OWNER');
    setPin(generatePartnerPin());
    setFormError('');
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!onCreatePartnerAccount) return;
    const cleanPin = pin.trim();
    if (!isValidPartnerPin(cleanPin)) {
      setFormError('Mật khẩu đối tác phải gồm đúng 6 chữ số (VD: 688239).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreatePartnerAccount(project.id, {
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        partnerCompany: partnerCompany.trim(),
        role,
        pin: cleanPin,
      });
      if (!res.ok || !res.partner) {
        setFormError(res.error ?? 'Không thể tạo tài khoản đối tác.');
        return;
      }
      setCreatedPartner({ partner: res.partner, pin: cleanPin });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStageChange = async (partner: UserAccount, nextStage: PartnerAccessStage) => {
    if (!onUpdatePartnerAccessStage) return;
    setActionError(null);
    const res = await onUpdatePartnerAccessStage(project.id, partner.id, nextStage);
    if (!res.ok) {
      setActionError(res.error ?? 'Không thể cập nhật trạng thái tài khoản đối tác.');
      return;
    }
    if (nextStage === 'WARRANTY_ONLY') {
      triggerToast(`Đã mở khóa chế độ Bảo hành (chỉ xem Bảo hành) cho ${partner.name}.`);
    } else if (nextStage === 'LOCKED_SETTLED') {
      triggerToast(`Đã khóa quyền truy cập của ${partner.name}.`);
    } else {
      triggerToast(`Đã mở lại chế độ Thi công cho ${partner.name}.`);
    }
  };

  const handleResetPin = async (partner: UserAccount) => {
    if (!onResetPartnerPin) return;
    setActionError(null);
    const newPin = generatePartnerPin();
    const res = await onResetPartnerPin(project.id, partner.id, newPin);
    if (!res.ok) {
      setActionError(res.error ?? 'Không thể cấp lại mã PIN 6 số.');
      return;
    }
    triggerToast(`Đã cấp mã PIN mới (${newPin}) cho ${partner.name}. Bấm Copy tin nhắn Zalo để gửi khách.`);
  };

  const handlePermanentDelete = async () => {
    if (!confirmDeletePartner || !onDeletePartnerAccount) return;
    setActionError(null);
    const res = await onDeletePartnerAccount(project.id, confirmDeletePartner.id);
    if (!res.ok) {
      setActionError(res.error ?? 'Không thể xóa vĩnh viễn tài khoản khách.');
      setConfirmDeletePartner(null);
      return;
    }
    triggerToast(
      `Đã xóa vĩnh viễn tài khoản ${confirmDeletePartner.name} (lịch sử bảo hành Nikkoh vẫn được bảo toàn).`
    );
    setConfirmDeletePartner(null);
  };

  return (
    <div
      data-testid="project-partners-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#8B2626]" />
            <h3 className="text-sm font-bold text-slate-900">
              Tài khoản Khách hàng &amp; Đối tác Dự án ({partners.length})
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Cấp quyền xem tiến độ, Báo cáo Ngày, Bảng Vật liệu &amp; cấu hình mở Tab Defect review khi nghiệm thu. Tuyệt đối cách ly dữ liệu tài chính nội bộ, PO, KT-02 và quỹ thưởng Nikkoh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canToggleDefect && onToggleAllowClientDefectTab && (
            <button
              type="button"
              data-testid="toggle-client-defect-tab-btn"
              onClick={async () => {
                setActionError(null);
                const nextAllow = !Boolean(project.allowClientDefectTab);
                const res = await onToggleAllowClientDefectTab(project.id, nextAllow);
                if (res && res.ok === false) {
                  setActionError(res.error ?? 'Không thể thay đổi quyền hiển thị Tab Defect.');
                } else {
                  triggerToast(
                    nextAllow
                      ? 'Đã mở Tab Defect cho Khách hàng review nghiệm thu.'
                      : 'Đã ẩn Tab Defect khỏi Cổng Khách hàng.'
                  );
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                project.allowClientDefectTab
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>
                {project.allowClientDefectTab
                  ? 'Tab Defect Khách hàng: Đang mở'
                  : 'Mở Tab Defect cho Khách hàng review'}
              </span>
            </button>
          )}

          {canManage && (
            <button
              type="button"
              data-testid="open-create-partner-btn"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2C334A] hover:bg-slate-900 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Cấp tài khoản Đối tác</span>
            </button>
          )}
        </div>
      </div>

      {toastMsg && (
        <div
          role="status"
          data-testid="partner-zalo-toast"
          className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800"
        >
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-rose-600 hover:underline font-semibold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {partners.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2">
          <p className="text-xs text-slate-600">
            Chưa cấp tài khoản cổng thông tin cho Chủ đầu tư, Đơn vị Thiết kế hoặc Tư vấn Giám sát của dự án này.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo tài khoản &amp; lấy link gửi Zalo</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {partners.map((partner) => {
            const stage = partner.partnerAccessStage ?? 'ACTIVE_CONSTRUCTION';
            const stageMeta = getPartnerStageLabel(stage);
            const stageClass =
              stageMeta.tone === 'emerald'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : stageMeta.tone === 'amber'
                ? 'bg-amber-50 text-amber-900 border-amber-200'
                : 'bg-rose-50 text-rose-800 border-rose-200';
            const portalUrl = buildPartnerPortalUrl(origin, partner);

            return (
              <div
                key={partner.id}
                data-testid={`partner-card-${partner.id}`}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{partner.name}</span>
                      <span className="px-2 py-0.5 rounded bg-[#2C334A] text-white text-[11px] font-semibold">
                        {getRoleLabel(partner.role)}
                      </span>
                      <span
                        data-testid={`partner-stage-${partner.id}`}
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${stageClass}`}
                      >
                        {stageMeta.label}
                      </span>
                    </div>
                    <p className="text-slate-600">
                      {partner.partnerCompany || partner.position} ·{' '}
                      <span className="font-mono-tabular">{partner.email}</span>
                      {partner.phone ? ` · ${partner.phone}` : ''}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span>
                        Mã PIN truy cập:{' '}
                        <strong className="font-mono-tabular text-slate-900 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                          {partner.partnerAccessPin || '••••••'}
                        </strong>
                      </span>
                      <span className="truncate max-w-[320px] font-mono-tabular text-slate-500">
                        Link: {portalUrl}
                      </span>
                    </div>
                  </div>

                  {/* Primary Action: 1-Click Copy Zalo Message */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`copy-zalo-btn-${partner.id}`}
                      onClick={() => void handleCopyZalo(partner)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer shadow-xs"
                    >
                      <MessageSquareShare className="w-3.5 h-3.5" />
                      <span>Copy tin nhắn Zalo</span>
                    </button>

                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void handleResetPin(partner)}
                        title="Cấp lại mật khẩu 6 số mới"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                        <span>Đổi PIN</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 3-Stage Security Lifecycle Controls */}
                {canManage && (
                  <div className="pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {stage === 'LOCKED_SETTLED' ? (
                        <>
                          <button
                            type="button"
                            data-testid={`unlock-warranty-btn-${partner.id}`}
                            onClick={() => void handleStageChange(partner, 'WARRANTY_ONLY')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Mở khóa chế độ Bảo hành</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStageChange(partner, 'ACTIVE_CONSTRUCTION')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                          >
                            <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Mở lại Thi công</span>
                          </button>
                        </>
                      ) : stage === 'WARRANTY_ONLY' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleStageChange(partner, 'LOCKED_SETTLED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Khóa tài khoản</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStageChange(partner, 'ACTIVE_CONSTRUCTION')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                          >
                            <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Chuyển về Thi công</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleStageChange(partner, 'WARRANTY_ONLY')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Chỉ xem Bảo hành</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStageChange(partner, 'LOCKED_SETTLED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Khóa tài khoản</span>
                          </button>
                        </>
                      )}
                    </div>

                    {/* Permanent Delete after Warranty Expiry / Recovery */}
                    <button
                      type="button"
                      data-testid={`delete-partner-btn-${partner.id}`}
                      disabled={!deleteGate.allowed}
                      title={deleteGate.reason}
                      onClick={() => setConfirmDeletePartner(partner)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                        deleteGate.allowed
                          ? 'border-rose-300 bg-white hover:bg-rose-50 text-rose-700 cursor-pointer'
                          : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa vĩnh viễn tài khoản khách</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Partner Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Cấp tài khoản Đối tác Dự án"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#2C334A] text-white flex items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold">
                  {createdPartner
                    ? 'Đã cấp tài khoản Đối tác thành công'
                    : 'Cấp tài khoản Khách hàng / Đối tác Dự án'}
                </h4>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Dự án: {project.code} — {project.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded hover:bg-white/10 text-slate-200 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdPartner ? (
              <div className="p-5 space-y-4 text-xs">
                <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                  <p className="font-bold">
                    {createdPartner.partner.name} ({getRoleLabel(createdPartner.partner.role)})
                  </p>
                  <p>
                    Link đăng nhập nhanh:{' '}
                    <span className="font-mono-tabular font-semibold break-all">
                      {buildPartnerPortalUrl(origin, createdPartner.partner)}
                    </span>
                  </p>
                  <p>
                    Mật khẩu 6 số:{' '}
                    <strong className="font-mono-tabular text-sm bg-white px-2 py-0.5 rounded border border-emerald-300">
                      {createdPartner.pin}
                    </strong>
                  </p>
                </div>

                <div>
                  <p className="font-semibold text-slate-700 mb-1.5">
                    Xem trước mẫu tin nhắn gửi Zalo:
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 whitespace-pre-wrap font-sans leading-relaxed max-h-52 overflow-y-auto">
                    {buildZaloInviteMessage({
                      partner: createdPartner.partner,
                      project,
                      pmUser: leadPmUser,
                      origin,
                      pinOverride: createdPartner.pin,
                    })}
                  </pre>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    data-testid="modal-copy-zalo-btn"
                    onClick={() => void handleCopyZalo(createdPartner.partner, createdPartner.pin)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy tin nhắn Zalo ngay</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateSubmit} className="p-5 space-y-4 text-xs">
                {formError && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                    {formError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pt-name" className="block font-semibold text-slate-700 mb-1">
                      Họ tên Khách hàng / Đối tác *
                    </label>
                    <input
                      id="pt-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="VD: Anh Nguyễn Minh Tuấn"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="pt-company" className="block font-semibold text-slate-700 mb-1">
                      Đơn vị / Công ty
                    </label>
                    <input
                      id="pt-company"
                      type="text"
                      value={partnerCompany}
                      onChange={(e) => setPartnerCompany(e.target.value)}
                      placeholder="VD: Công ty TNHH ABC"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="pt-email" className="block font-semibold text-slate-700 mb-1">
                      Email đăng nhập *
                    </label>
                    <input
                      id="pt-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="client@company.vn"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="pt-phone" className="block font-semibold text-slate-700 mb-1">
                      Số điện thoại (Zalo)
                    </label>
                    <input
                      id="pt-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0909 123 456"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Vai trò Đối tác *
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {EXTERNAL_PARTNER_ROLES.map((item) => {
                      const desc =
                        item.id === 'CLIENT_OWNER'
                          ? 'Xem Tiến độ, Daily Report, Duyệt Mẫu, Nghiệm thu Defect, Bảo hành & Tiến độ thanh toán HĐ CĐT.'
                          : item.id === 'CLIENT_DESIGNER'
                          ? 'Xem Tiến độ, Daily Report & chuyên trách Phê duyệt / Yêu cầu sửa Mẫu vật tư (ẩn tiền HĐ).'
                          : 'Xem Tiến độ, Daily Report, Nghiệm thu Defect & Bảo hành (ẩn hoàn toàn thông tin tiền HĐ).';
                      return (
                        <label
                          key={item.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                            role === item.id
                              ? 'border-[#2C334A] bg-slate-50'
                              : 'border-slate-200 hover:bg-slate-50/50'
                          }`}
                        >
                          <input
                            type="radio"
                            name="partner-role"
                            checked={role === item.id}
                            onChange={() => setRole(item.id)}
                            className="mt-0.5"
                          />
                          <div>
                            <p className="font-bold text-slate-900">{item.name}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">{desc}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="pt-pin" className="block font-semibold text-slate-700 mb-1">
                    Mật khẩu truy cập nhanh (6 chữ số — Không ép khách đổi mật khẩu) *
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="pt-pin"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular font-bold text-sm tracking-widest focus:outline-none focus:border-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setPin(generatePartnerPin())}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tạo mã mới</span>
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    data-testid="submit-create-partner-btn"
                    className="px-4 py-2 rounded-lg bg-[#2C334A] hover:bg-slate-900 disabled:opacity-60 text-white font-semibold cursor-pointer"
                  >
                    {submitting ? 'Đang lưu...' : 'Tạo tài khoản & Lấy link Zalo'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Permanent Delete Confirm Modal */}
      {confirmDeletePartner && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa vĩnh viễn tài khoản khách"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs">
            <div className="p-5 space-y-2">
              <h4 className="text-sm font-bold text-slate-900">
                Xóa vĩnh viễn tài khoản {confirmDeletePartner.name}?
              </h4>
              <p className="text-slate-600 leading-relaxed">
                Tài khoản đối tác <strong>{confirmDeletePartner.email}</strong> sẽ bị xóa khỏi bảng{' '}
                <span className="font-mono-tabular">nhan_su</span> trên Supabase. Toàn bộ hồ sơ Daily Report, biên bản Defect List và lịch sử bảo hành của Nikkoh vẫn được lưu trữ nguyên vẹn.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePartner(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="confirm-permanent-delete-partner-btn"
                onClick={() => void handlePermanentDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
