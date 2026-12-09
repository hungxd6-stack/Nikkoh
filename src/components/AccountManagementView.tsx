import React, { useState } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  KeyRound,
  Lock,
  PenTool,
  Shield,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { RoleId, UserAccount } from '../types/nikkoh';
import { ALL_ROLES, formatDateVN, formatVND, getRoleLabel } from '../utils/formatters';
import {
  canCreateAccountForRole,
  canViewStaffSalaryAndEvaluation,
  isExternalPartner,
} from '../utils/permissions';
import { hashPassword, validatePasswordStrength } from '../utils/authCrypto';
import { getArchiveRetentionInfo, normalizePhone } from '../utils/accounts';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { SignatureEditorModal } from './SignatureEditorModal';

interface AccountManagementViewProps {
  currentUser: UserAccount;
  users: UserAccount[];
  onCreateUser: (newUser: UserAccount) => void;
  onApproveUser: (userId: string) => void;
  onRejectUser: (userId: string) => void;
  onUpdateUserTaxRate: (userId: string, taxRate: number) => void;
  onAdminUpdateUser: (
    userId: string,
    updates: {
      name: string;
      email?: string;
      phone: string;
      role: RoleId;
      subRoleLabel?: string;
      position: string;
      specialty: string;
      salary: number;
      personalTaxRate: number;
    }
  ) => { ok: boolean; error?: string };
  onAdminResetPassword: (userId: string, tempPassword: string) => { ok: boolean; error?: string };
  onArchiveUser: (userId: string, reason: string) => { ok: boolean; error?: string };
  onPermanentDeleteArchivedUser: (userId: string) => { ok: boolean; error?: string };
  onPermanentDeleteUser?: (userId: string) => { ok: boolean; error?: string };
  onOpenStaffProfile: (staff: UserAccount) => void;
  onUpdateCompanyLogo?: (logoUrl: string) => void;
  onUpdateUserSignature?: (
    userId: string,
    signatureUrl: string | null
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const AccountManagementView: React.FC<AccountManagementViewProps> = ({
  currentUser,
  users,
  onCreateUser,
  onApproveUser,
  onRejectUser,
  onUpdateUserTaxRate,
  onAdminUpdateUser,
  onAdminResetPassword,
  onArchiveUser,
  onPermanentDeleteArchivedUser,
  onPermanentDeleteUser,
  onOpenStaffProfile,
  onUpdateCompanyLogo,
  onUpdateUserSignature,
}) => {
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [signatureTarget, setSignatureTarget] = useState<UserAccount | null>(null);
  const [directoryTab, setDirectoryTab] = useState<'active' | 'archived'>('active');
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [position, setPosition] = useState('Chuyên viên dự án');
  const [tempPassword, setTempPassword] = useState('Nikkoh@2026');
  const [salary, setSalary] = useState(22_000_000);
  const [specialty, setSpecialty] = useState('Thi công nội thất & hoàn thiện');
  const [subRoleLabel, setSubRoleLabel] = useState('Thiết kế');
  const allowedTargetRoles = ALL_ROLES.filter((r) => canCreateAccountForRole(currentUser, r.id));
  const [selectedRole, setSelectedRole] = useState<RoleId>(
    allowedTargetRoles[0]?.id ?? 'PM'
  );
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<RoleId>('PM');
  const [editSubRole, setEditSubRole] = useState('Thiết kế & Marketing');
  const [editPosition, setEditPosition] = useState('');
  const [editSpecialty, setEditSpecialty] = useState('');
  const [editSalary, setEditSalary] = useState(20_000_000);
  const [editTaxRate, setEditTaxRate] = useState(10);
  const [editError, setEditError] = useState('');

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<UserAccount | null>(null);
  const [resetNewPass, setResetNewPass] = useState('Nikkoh@2026');
  const [resetError, setResetError] = useState('');

  // Archive Confirmation Modal
  const [archiveTarget, setArchiveTarget] = useState<UserAccount | null>(null);
  const [archiveReason, setArchiveReason] = useState('Nghỉ việc theo thỏa thuận');

  // Permanent Delete Confirmation Modal (Super Admin)
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<UserAccount | null>(null);

  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canSeeSalary = canViewStaffSalaryAndEvaluation(currentUser);
  const canConfigureTncn = isSuperAdmin || currentUser.role === 'ACCOUNTANT';

  const internalUsers = users.filter((u) => !isExternalPartner(u));
  const pendingUsers = internalUsers.filter((u) => u.status === 'PENDING_APPROVAL');
  const activeUsers = internalUsers.filter((u) => u.status === 'ACTIVE');
  const archivedUsers = internalUsers.filter((u) => u.status === 'ARCHIVED');

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (!cleanName || !cleanEmail || !cleanPhone) {
      setFormError('Vui lòng nhập đầy đủ Họ tên, Email công việc và Số điện thoại đăng nhập.');
      return;
    }

    if (users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      setFormError('Email này đã tồn tại trong hồ sơ nhân sự Nikkoh.');
      return;
    }

    const normPhone = normalizePhone(cleanPhone);
    if (normPhone.length < 9) {
      setFormError('Số điện thoại đăng nhập cần có ít nhất 9 chữ số.');
      return;
    }
    if (users.some((u) => normalizePhone(u.phone) === normPhone)) {
      setFormError('Số điện thoại này đã được cấp cho một nhân sự khác.');
      return;
    }

    const pwCheck = validatePasswordStrength(tempPassword);
    if (!pwCheck.valid) {
      setFormError(pwCheck.error ?? 'Mật khẩu tạm thời chưa đủ mạnh.');
      return;
    }

    if (!canCreateAccountForRole(currentUser, selectedRole)) {
      setFormError('Vai trò hiện tại không có quyền khởi tạo chức danh này.');
      return;
    }

    const isDirectActive = isSuperAdmin;
    const newAccount: UserAccount = {
      id: `u-${Date.now()}`,
      name: cleanName,
      email: cleanEmail,
      passwordHash: hashPassword(tempPassword),
      isFirstLogin: true,
      position: position.trim() || getRoleLabel(selectedRole),
      role: selectedRole,
      subRoleLabel: selectedRole === 'DESIGN_MARKETING' ? subRoleLabel : undefined,
      status: isDirectActive ? 'ACTIVE' : 'PENDING_APPROVAL',
      createdBy: currentUser.id,
      createdAt: new Date().toISOString().slice(0, 10),
      phone: cleanPhone,
      salary: Number(salary) || 20_000_000,
      onTimeRate: 100,
      qaScore: 100,
      completedCount: 0,
      specialty: specialty.trim() || 'Thi công & Nội thất Nikkoh',
      personalTaxRate: 10,
    };

    onCreateUser(newAccount);
    setBanner({
      type: 'success',
      text: isDirectActive
        ? `Đã cấp và kích hoạt tài khoản cho ${cleanName} (${cleanEmail} / ${cleanPhone}). Nhân sự sẽ được yêu cầu đổi mật khẩu tạm thời ngay lần đăng nhập đầu tiên.`
        : `Đã gửi đề xuất tạo tài khoản ${cleanName} lên Giám đốc phê duyệt.`,
    });
    setName('');
    setEmail('');
    setPhone('');
    setShowCreateForm(false);
  };

  const openEditModal = (u: UserAccount) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditPhone(u.phone);
    setEditRole(u.role);
    setEditSubRole(u.subRoleLabel ?? 'Thiết kế & Marketing');
    setEditPosition(u.position ?? getRoleLabel(u.role));
    setEditSpecialty(u.specialty);
    setEditSalary(u.salary);
    setEditTaxRate(u.personalTaxRate ?? 10);
    setEditError('');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const res = onAdminUpdateUser(editingUser.id, {
      name: editName,
      email: editEmail,
      phone: editPhone,
      role: editRole,
      subRoleLabel: editRole === 'DESIGN_MARKETING' ? editSubRole : undefined,
      position: editPosition,
      specialty: editSpecialty,
      salary: Number(editSalary),
      personalTaxRate: Number(editTaxRate),
    });
    if (!res.ok) {
      setEditError(res.error ?? 'Không thể cập nhật thông tin.');
      return;
    }
    setBanner({
      type: 'success',
      text: `Đã cập nhật thông tin, email đăng nhập và phân quyền cho nhân sự ${editName} (giữ nguyên toàn bộ liên kết dự án).`,
    });
    setEditingUser(null);
  };

  const handleConfirmResetPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const res = onAdminResetPassword(resetTarget.id, resetNewPass);
    if (!res.ok) {
      setResetError(res.error ?? 'Không thể cấp lại mật khẩu.');
      return;
    }
    setBanner({
      type: 'success',
      text: `Đã cấp lại mật khẩu tạm thời cho ${resetTarget.name}. Hệ thống sẽ bắt buộc nhân sự đổi mật khẩu mới khi đăng nhập lại.`,
    });
    setResetTarget(null);
  };

  const handleConfirmArchive = (e: React.FormEvent) => {
    e.preventDefault();
    if (!archiveTarget) return;
    const res = onArchiveUser(archiveTarget.id, archiveReason);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error ?? 'Không thể cho nghỉ việc.' });
    } else {
      setBanner({
        type: 'success',
        text: `Đã khóa đăng nhập và chuyển hồ sơ ${archiveTarget.name} sang mục Lưu trữ nghỉ việc 1 năm (365 ngày).`,
      });
    }
    setArchiveTarget(null);
  };

  const handlePermanentDelete = (u: UserAccount) => {
    const res = onPermanentDeleteArchivedUser(u.id);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error ?? 'Chưa đủ thời gian lưu trữ 365 ngày.' });
    } else {
      setBanner({
        type: 'success',
        text: `Đã xóa vĩnh viễn hồ sơ nhân sự ${u.name} sau khi hết hạn lưu trữ 1 năm.`,
      });
    }
  };

  const handleConfirmPermanentDeleteUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!permanentDeleteTarget) return;
    const handler = onPermanentDeleteUser ?? onPermanentDeleteArchivedUser;
    const res = handler(permanentDeleteTarget.id);
    if (!res.ok) {
      setBanner({
        type: 'error',
        text: res.error ?? 'Không thể xóa vĩnh viễn tài khoản này.',
      });
    } else {
      setBanner({
        type: 'success',
        text: `Đã xóa vĩnh viễn tài khoản ${permanentDeleteTarget.name} (${permanentDeleteTarget.email}) khỏi hệ thống. Có thể tạo lại tài khoản mới với Email này nếu cần.`,
      });
    }
    setPermanentDeleteTarget(null);
  };

  const nowMs = Date.now();

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUpdateCompanyLogo) return;
    setIsUploadingLogo(true);
    try {
      const res = await uploadFileToNikkohStorage(file, 'company-logo');
      if (!res.ok || !res.publicUrl) {
        setBanner({ type: 'error', text: res.error ?? 'Không thể tải Logo lên Supabase Storage.' });
      } else {
        onUpdateCompanyLogo(res.publicUrl);
        setBanner({
          type: 'success',
          text: 'Đã cập nhật Logo Công ty NIKKOH lên Supabase Storage (nikkoh_files).',
        });
      }
    } finally {
      setIsUploadingLogo(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            Quản lý Nhân sự &amp; Tài khoản Bảo mật
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {isSuperAdmin
              ? 'Super Admin quản lý cấp phát tài khoản (Email/SĐT), chức vụ, mức lương, cấp lại mật khẩu và lưu trữ hồ sơ nghỉ việc 1 năm.'
              : currentUser.role === 'PROJECT_DIRECTOR'
              ? 'GĐDA được phép khởi tạo tài khoản PM và Giám sát công trình. Tài khoản sẽ chờ Giám đốc duyệt kích hoạt.'
              : 'Danh bạ nhân sự các bộ phận thuộc Nikkoh. Bấm vào tên nhân sự để xem hồ sơ năng lực.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {isSuperAdmin && onUpdateCompanyLogo && (
            <label className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap w-full sm:w-auto">
              <Upload className="w-3.5 h-3.5 text-amber-700" />
              <span>{isUploadingLogo ? 'Đang tải Logo...' : 'Tải lên Logo công ty'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                disabled={isUploadingLogo}
                onChange={handleLogoFileChange}
                className="hidden"
              />
            </label>
          )}
          {allowedTargetRoles.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedRole(allowedTargetRoles[0].id);
                setDirectoryTab('active');
                setShowCreateForm((v) => !v);
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer w-full sm:w-auto"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {currentUser.role === 'PROJECT_DIRECTOR'
                  ? 'Đề xuất tạo PM / Giám sát'
                  : 'Cấp tài khoản nhân sự mới'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-4 rounded-xl border flex items-start justify-between gap-3 text-xs ${
            banner.type === 'error'
              ? 'bg-red-50 border-red-300 text-red-900'
              : 'bg-emerald-50 border-emerald-300 text-emerald-900'
          }`}
        >
          <div className="flex items-start gap-2 font-semibold">
            {banner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline shrink-0 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Sub-Tabs: Active Staff vs 1-Year Archived Former Staff */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setDirectoryTab('active')}
          className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            directoryTab === 'active'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Nhân sự đang hoạt động ({activeUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setDirectoryTab('archived')}
          className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            directoryTab === 'archived'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Archive className="w-4 h-4" />
          <span>Hồ sơ Nhân sự Nghỉ việc (Lưu trữ 1 năm: {archivedUsers.length})</span>
        </button>
      </div>

      {/* Create User Form */}
      {showCreateForm && allowedTargetRoles.length > 0 && directoryTab === 'active' && (
        <form
          onSubmit={handleSubmitCreate}
          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {isSuperAdmin
                ? 'Khởi tạo & Kích hoạt tài khoản nhân sự mới'
                : 'Đề xuất tài khoản chờ Giám đốc phê duyệt'}
            </h3>
            <span className="text-xs text-amber-700 font-medium">
              Bắt buộc đổi mật khẩu khi đăng nhập lần đầu
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="acc-name" className="block text-xs font-semibold text-slate-700 mb-1">
                Họ và tên *
              </label>
              <input
                id="acc-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Trần Minh Khôi"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="acc-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Email đăng nhập *
              </label>
              <input
                id="acc-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="khoi.tran@nikkoh.vn"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="acc-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                SĐT đăng nhập *
              </label>
              <input
                id="acc-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0908 112 334"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="acc-role" className="block text-xs font-semibold text-slate-700 mb-1">
                Vai trò phân quyền (9 vai trò) *
              </label>
              <select
                id="acc-role"
                value={selectedRole}
                onChange={(e) => {
                  const r = e.target.value as RoleId;
                  setSelectedRole(r);
                  setPosition(getRoleLabel(r));
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {allowedTargetRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="acc-position" className="block text-xs font-semibold text-slate-700 mb-1">
                Chức vụ cụ thể *
              </label>
              <input
                id="acc-position"
                type="text"
                required
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="VD: Trưởng phòng QS / Giám sát hiện trường"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {selectedRole === 'DESIGN_MARKETING' && (
              <div>
                <label htmlFor="acc-subrole" className="block text-xs font-semibold text-slate-700 mb-1">
                  Bộ phận chuyên môn
                </label>
                <select
                  id="acc-subrole"
                  value={subRoleLabel}
                  onChange={(e) => setSubRoleLabel(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="Thiết kế">Thiết kế (Design)</option>
                  <option value="Marketing">Marketing</option>
                  <option value="Thiết kế & Marketing">Thiết kế &amp; Marketing</option>
                </select>
              </div>
            )}

            <div>
              <label htmlFor="acc-salary" className="block text-xs font-semibold text-slate-700 mb-1">
                Mức lương cơ bản (VNĐ/tháng)
              </label>
              <input
                id="acc-salary"
                type="number"
                min={5000000}
                step={500000}
                value={salary}
                onChange={(e) => setSalary(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="acc-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                Mật khẩu tạm thời *
              </label>
              <input
                id="acc-pass"
                type="text"
                required
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="acc-spec" className="block text-xs font-semibold text-slate-700 mb-1">
                Chuyên môn chính
              </label>
              <input
                id="acc-spec"
                type="text"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {formError && <p className="text-xs text-red-600 font-semibold">{formError}</p>}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
            >
              {isSuperAdmin ? 'Tạo & Kích hoạt ngay' : 'Gửi Giám đốc phê duyệt'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: ACTIVE & PENDING */}
      {directoryTab === 'active' && (
        <>
          {pendingUsers.length > 0 && (
            <div className="bg-white border border-amber-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Danh sách chờ Giám đốc phê duyệt ({pendingUsers.length})
                  </h3>
                </div>
                <span className="text-xs text-amber-800">
                  Chỉ tài khoản được duyệt mới có thể đăng nhập hệ thống
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {pendingUsers.map((u) => {
                  const creator = users.find((x) => x.id === u.createdBy);
                  return (
                    <div
                      key={u.id}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenStaffProfile(u)}
                          className="text-sm font-bold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
                        >
                          {u.name}
                        </button>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {u.position || getRoleLabel(u.role)} · {u.email} · {u.phone} · Đề xuất bởi:{' '}
                          {creator?.name ?? 'GĐDA'} ({formatDateVN(u.createdAt)})
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-amber-700 mr-1">
                          Chờ phê duyệt
                        </span>
                        {isSuperAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => onApproveUser(u.id)}
                              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Duyệt</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRejectUser(u.id)}
                              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Từ chối</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Staff List */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Nhân sự đang hoạt động ({activeUsers.length})
                </h3>
              </div>
              {!canSeeSalary && (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Cột Lương &amp; Đánh giá bị ẩn theo bảo mật Phương án A</span>
                </span>
              )}
            </div>

            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {activeUsers.map((u) => (
                <div key={u.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenStaffProfile(u)}
                        className="text-sm font-bold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
                      >
                        {u.name}
                      </button>
                      <p className="text-xs font-medium text-slate-700 mt-0.5">
                        {u.position || getRoleLabel(u.role)} · {getRoleLabel(u.role)}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">{u.specialty}</p>
                    </div>
                    {u.isFirstLogin && (
                      <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                        Chờ đổi MK
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <div>
                      <span className="text-slate-400 block">Email / SĐT</span>
                      <span className="text-slate-800 break-all">{u.email}</span>
                      <span className="font-mono-tabular text-slate-600 block">{u.phone}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Mức lương</span>
                      <span className="font-mono-tabular font-bold text-slate-900">
                        {canSeeSalary ? formatVND(u.salary) : 'Đã bảo mật'}
                      </span>
                    </div>
                  </div>

                  {(isSuperAdmin || u.id === currentUser.id) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {onUpdateUserSignature && (
                        <button
                          type="button"
                          onClick={() => setSignatureTarget(u)}
                          className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                            u.signatureUrl
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-sky-300 bg-sky-50 text-sky-900'
                          }`}
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          <span>{u.signatureUrl ? 'Chữ ký (Đã lưu)' : 'Tải chữ ký'}</span>
                        </button>
                      )}
                      {isSuperAdmin && (
                      <>
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Sửa TT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(u);
                          setResetNewPass('Nikkoh@2026');
                          setResetError('');
                        }}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Cấp lại MK</span>
                      </button>
                      {u.id !== currentUser.id && u.role !== 'SUPER_ADMIN' && (
                        <div className="w-full grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setArchiveTarget(u);
                              setArchiveReason('Nghỉ việc theo thỏa thuận');
                            }}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>Nghỉ việc</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPermanentDeleteTarget(u)}
                            aria-label={`Xóa hẳn ${u.name}`}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-xs font-semibold text-white cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa hẳn</span>
                          </button>
                        </div>
                      )}
                      </>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Desktop Table View (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Họ và tên &amp; Chuyên môn</th>
                    <th className="py-3 px-4">Vai trò / Chức vụ</th>
                    <th className="py-3 px-4">Email &amp; SĐT đăng nhập</th>
                    <th className="py-3 px-4 text-right">Mức lương</th>
                    <th className="py-3 px-4 text-center">% TNCN thưởng</th>
                    <th className="py-3 px-4">Trạng thái bảo mật</th>
                    {isSuperAdmin && <th className="py-3 px-4 text-right">Quản trị Super Admin</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {activeUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onOpenStaffProfile(u)}
                          className="font-semibold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
                        >
                          {u.name}
                        </button>
                        <p className="text-xs text-slate-500">{u.specialty}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <p className="font-semibold text-slate-900">
                          {u.position || getRoleLabel(u.role)}
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          {u.subRoleLabel
                            ? `${getRoleLabel(u.role)} (${u.subRoleLabel})`
                            : getRoleLabel(u.role)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <p>{u.email}</p>
                        <p className="font-mono-tabular text-slate-500">{u.phone}</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {canSeeSalary ? formatVND(u.salary) : 'Đã bảo mật'}
                      </td>
                      <td className="py-3 px-4 text-center text-xs">
                        {canConfigureTncn ? (
                          <input
                            type="number"
                            aria-label={`Thuế suất TNCN thưởng của ${u.name}`}
                            min={0}
                            max={35}
                            step={0.5}
                            value={u.personalTaxRate ?? 10}
                            onChange={(e) =>
                              onUpdateUserTaxRate(
                                u.id,
                                Math.max(0, Math.min(35, Number(e.target.value)))
                              )
                            }
                            className="w-16 px-2 py-1 text-center border border-slate-300 rounded font-mono-tabular bg-white"
                          />
                        ) : (
                          <span className="font-mono-tabular text-slate-600">
                            {u.id === currentUser.id ? `${u.personalTaxRate ?? 10}%` : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Đang hoạt động</span>
                        </span>
                        {u.isFirstLogin && (
                          <p className="text-[11px] text-amber-700 mt-0.5">
                            Chờ đổi mật khẩu lần đầu
                          </p>
                        )}
                        {u.signatureUrl && (
                          <p className="text-[10.5px] text-emerald-700 mt-0.5 inline-flex items-center gap-1">
                            <PenTool className="w-3 h-3" />
                            <span>Đã có mẫu chữ ký</span>
                          </p>
                        )}
                        {!isSuperAdmin && u.id === currentUser.id && onUpdateUserSignature && (
                          <button
                            type="button"
                            onClick={() => setSignatureTarget(u)}
                            className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-[10.5px] font-semibold text-sky-900 cursor-pointer"
                          >
                            <PenTool className="w-3 h-3" />
                            <span>{u.signatureUrl ? 'Đổi chữ ký' : 'Mẫu chữ ký'}</span>
                          </button>
                        )}
                      </td>
                      {isSuperAdmin && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {onUpdateUserSignature && (
                              <button
                                type="button"
                                data-testid={`staff-signature-btn-${u.id}`}
                                onClick={() => setSignatureTarget(u)}
                                title={
                                  u.signatureUrl
                                    ? 'Xem / thay mẫu chữ ký điện tử (PO & ĐNTT)'
                                    : 'Tải lên mẫu chữ ký điện tử (PO & ĐNTT)'
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  u.signatureUrl
                                    ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                    : 'border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900'
                                }`}
                              >
                                <PenTool className="w-3 h-3" />
                                <span>Chữ ký</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              title="Chỉnh sửa vai trò, chức vụ, lương"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(u);
                                setResetNewPass('Nikkoh@2026');
                                setResetError('');
                              }}
                              title="Cấp lại mật khẩu tạm thời"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 cursor-pointer"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>Cấp lại MK</span>
                            </button>
                            {u.id !== currentUser.id && u.role !== 'SUPER_ADMIN' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setArchiveTarget(u);
                                    setArchiveReason('Nghỉ việc theo thỏa thuận');
                                  }}
                                  title="Cho nghỉ việc & Lưu trữ 1 năm"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                >
                                  <UserMinus className="w-3 h-3" />
                                  <span>Nghỉ việc</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPermanentDeleteTarget(u)}
                                  title="Xóa vĩnh viễn tài khoản khỏi hệ thống"
                                  aria-label={`Xóa hẳn ${u.name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Xóa hẳn</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* TAB 2: 1-YEAR ARCHIVED FORMER STAFF */}
      {directoryTab === 'archived' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Hồ sơ Nhân sự Nghỉ việc (Lưu trữ bắt buộc 1 năm / 365 ngày)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tài khoản đã nghỉ việc bị khóa đăng nhập tức thì và được lưu trữ đối soát trách nhiệm công trình trong 365 ngày trước khi được phép xóa vĩnh viễn.
              </p>
            </div>
          </div>

          {archivedUsers.length === 0 ? (
            <div className="p-10 text-center text-xs sm:text-sm text-slate-500">
              Chưa có hồ sơ nhân sự nghỉ việc nào đang lưu trữ.
            </div>
          ) : (
            <>
              {/* Mobile Cards (< md) */}
              <div className="md:hidden divide-y divide-slate-100">
                {archivedUsers.map((u) => {
                  const retention = getArchiveRetentionInfo(u.archivedAt, nowMs);
                  return (
                    <div key={u.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{u.name}</p>
                          <p className="text-xs text-slate-600">
                            {u.position || getRoleLabel(u.role)} · {u.email}
                          </p>
                        </div>
                        <span className="text-xs font-mono-tabular font-semibold text-amber-800">
                          Còn {retention.daysRemaining}/365 ngày
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Nghỉ từ {formatDateVN(retention.archivedDateStr)} · Lý do:{' '}
                        {u.archivedReason || 'Nghỉ việc'}
                      </p>
                      {isSuperAdmin && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={!retention.canPermanentlyDelete}
                            onClick={() => handlePermanentDelete(u)}
                            className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold ${
                              retention.canPermanentlyDelete
                                ? 'bg-red-600 hover:bg-red-700 text-white cursor-pointer'
                                : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>
                              {retention.canPermanentlyDelete
                                ? 'Xóa hết hạn 365 ngày'
                                : `Chờ 365 ngày (Còn ${retention.daysRemaining}d)`}
                            </span>
                          </button>
                          {u.id !== currentUser.id && u.role !== 'SUPER_ADMIN' && (
                            <button
                              type="button"
                              onClick={() => setPermanentDeleteTarget(u)}
                              aria-label={`Xóa hẳn ${u.name}`}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa hẳn</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-3 px-4">Nhân sự</th>
                      <th className="py-3 px-4">Chức vụ &amp; Vai trò cũ</th>
                      <th className="py-3 px-4">Ngày nghỉ việc &amp; Lý do</th>
                      <th className="py-3 px-4">Thời hạn lưu trữ (365 ngày)</th>
                      {isSuperAdmin && (
                        <th className="py-3 px-4 text-right">Quản trị Super Admin</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {archivedUsers.map((u) => {
                      const retention = getArchiveRetentionInfo(u.archivedAt, nowMs);
                      return (
                        <tr key={u.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <p className="font-bold text-slate-900">{u.name}</p>
                            <p className="text-slate-500">
                              {u.email} · {u.phone}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-800">
                              {u.position || getRoleLabel(u.role)}
                            </p>
                            <p className="text-slate-500">{getRoleLabel(u.role)}</p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-mono-tabular font-semibold text-slate-800">
                              {formatDateVN(retention.archivedDateStr)}
                            </p>
                            <p className="text-slate-500 mt-0.5">
                              {u.archivedReason || 'Nghỉ việc'}
                            </p>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            {retention.canPermanentlyDelete ? (
                              <span className="font-bold text-emerald-700">
                                Đã đủ 365 ngày · Có thể xóa vĩnh viễn
                              </span>
                            ) : (
                              <div>
                                <p className="font-bold text-amber-800">
                                  Còn {retention.daysRemaining} / 365 ngày
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Mở khóa xóa từ: {formatDateVN(retention.retentionEndDateStr)}
                                </p>
                              </div>
                            )}
                          </td>
                          {isSuperAdmin && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {retention.canPermanentlyDelete && (
                                  <button
                                    type="button"
                                    onClick={() => handlePermanentDelete(u)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Xóa hết hạn 365d</span>
                                  </button>
                                )}
                                {u.id !== currentUser.id && u.role !== 'SUPER_ADMIN' && (
                                  <button
                                    type="button"
                                    onClick={() => setPermanentDeleteTarget(u)}
                                    title="Xóa vĩnh viễn tài khoản khỏi hệ thống"
                                    aria-label={`Xóa hẳn ${u.name}`}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Xóa hẳn</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal: Edit Staff Info (Super Admin) */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Cập nhật thông tin nhân sự
                </h3>
                <p className="text-xs text-slate-500">{editingUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Đóng chỉnh sửa nhân sự"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Họ và tên</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">SĐT đăng nhập</label>
                <input
                  type="text"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Email đăng nhập{' '}
                  <span className="font-normal text-slate-500">
                    (Cập nhật không làm mất liên kết dự án cũ)
                  </span>
                </label>
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  data-testid="edit-user-email-input"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
                {editingUser.role === 'SUPER_ADMIN' && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Tài khoản Giám đốc luôn hỗ trợ đăng nhập song song bằng cả{' '}
                    <strong>hungxd6@gmail.com</strong> và <strong>admin@nikkoh.vn</strong>.
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Vai trò</label>
                <select
                  value={editRole}
                  disabled={editingUser.role === 'SUPER_ADMIN'}
                  onChange={(e) => setEditRole(e.target.value as RoleId)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm disabled:bg-slate-100"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Chức vụ</label>
                <input
                  type="text"
                  required
                  value={editPosition}
                  onChange={(e) => setEditPosition(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              {editRole === 'DESIGN_MARKETING' && (
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Bộ phận Thiết kế / Marketing
                  </label>
                  <input
                    type="text"
                    value={editSubRole}
                    onChange={(e) => setEditSubRole(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mức lương cơ bản (VNĐ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500000}
                  value={editSalary}
                  onChange={(e) => setEditSalary(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">% Thuế TNCN thưởng</label>
                <input
                  type="number"
                  min={0}
                  max={35}
                  step={0.5}
                  value={editTaxRate}
                  onChange={(e) => setEditTaxRate(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Chuyên môn</label>
                <input
                  type="text"
                  value={editSpecialty}
                  onChange={(e) => setEditSpecialty(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              {onUpdateUserSignature && (
                <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {users.find((x) => x.id === editingUser.id)?.signatureUrl ? (
                      <div className="bg-white border border-slate-200 rounded px-2.5 py-1 shrink-0">
                        <img
                          src={users.find((x) => x.id === editingUser.id)?.signatureUrl}
                          alt={`Chữ ký ${editingUser.name}`}
                          className="h-9 max-w-[110px] object-contain"
                        />
                      </div>
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-slate-200/70 flex items-center justify-center shrink-0">
                        <PenTool className="w-4 h-4 text-slate-500" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">Mẫu chữ ký điện tử</p>
                      <p className="text-[11px] text-slate-500">
                        {users.find((x) => x.id === editingUser.id)?.signatureUrl
                          ? 'Đã lưu PNG trong suốt — tự động chèn vào PO & ĐNTT'
                          : 'Chưa có mẫu chữ ký (chỉ dùng cho PO & ĐNTT)'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSignatureTarget(
                        users.find((x) => x.id === editingUser.id) ?? editingUser
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    <span>
                      {users.find((x) => x.id === editingUser.id)?.signatureUrl
                        ? 'Cập nhật chữ ký'
                        : 'Tải lên & Xử lý chữ ký'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {editError && <p className="text-xs text-red-600 font-semibold">{editError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reset Password (Super Admin) */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmResetPassword}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Cấp lại mật khẩu tạm thời
                </h3>
                <p className="text-xs text-slate-500">
                  {resetTarget.name} · {resetTarget.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Đóng cấp lại mật khẩu"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Sau khi cấp lại, hệ thống tự động đặt cờ bảo mật{' '}
              <strong className="font-mono-tabular">isFirstLogin = true</strong> để nhân sự buộc phải tự đổi mật khẩu mới khi đăng nhập lại.
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Mật khẩu tạm thời mới *
              </label>
              <input
                type="text"
                required
                value={resetNewPass}
                onChange={(e) => setResetNewPass(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>

            {resetError && <p className="text-xs text-red-600 font-semibold">{resetError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                Xác nhận cấp lại mật khẩu
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Archive / Offboard Confirmation */}
      {archiveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmArchive}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-red-700">
                Xác nhận cho nhân sự nghỉ việc
              </h3>
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                aria-label="Đóng hộp thoại nghỉ việc"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              Tài khoản của <strong>{archiveTarget.name}</strong> ({archiveTarget.email}) sẽ bị{' '}
              <strong>khóa quyền đăng nhập ngay lập tức</strong> và chuyển sang mục{' '}
              <strong>Hồ sơ Nhân sự Nghỉ việc (Lưu trữ 1 năm)</strong>. Hồ sơ chỉ có thể xóa vĩnh viễn sau đủ 365 ngày.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Lý do / Ghi chú lưu trữ
              </label>
              <input
                type="text"
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                Khóa tài khoản &amp; Lưu trữ 1 năm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Permanent Delete Confirmation (Super Admin) */}
      {permanentDeleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPermanentDeleteUser}
            role="dialog"
            aria-modal="true"
            aria-labelledby="permanent-delete-user-title"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4 text-red-700" />
                </div>
                <h3
                  id="permanent-delete-user-title"
                  className="text-base font-bold text-red-800"
                >
                  Xóa vĩnh viễn tài khoản nhân sự
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPermanentDeleteTarget(null)}
                aria-label="Đóng hộp thoại xóa vĩnh viễn"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 leading-relaxed">
              Bạn có chắc chắn muốn xóa vĩnh viễn tài khoản{' '}
              <strong>{permanentDeleteTarget.name}</strong> (
              <strong className="font-mono-tabular">{permanentDeleteTarget.email}</strong>) khỏi
              hệ thống? Thao tác này dùng khi nhập sai thông tin hoặc xóa tài khoản test và không thể hoàn tác.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPermanentDeleteTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa hẳn vĩnh viễn</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Electronic Signature Canvas Editor */}
      {signatureTarget && onUpdateUserSignature && (
        <SignatureEditorModal
          targetUser={users.find((x) => x.id === signatureTarget.id) ?? signatureTarget}
          onClose={() => setSignatureTarget(null)}
          onSaveSignature={async (userId, signatureUrl) => {
            const res = await onUpdateUserSignature(userId, signatureUrl);
            if (res.ok) {
              setBanner({
                type: 'success',
                text: signatureUrl
                  ? `Đã lưu mẫu chữ ký điện tử trong suốt cho ${signatureTarget.name}.`
                  : `Đã xóa mẫu chữ ký điện tử của ${signatureTarget.name}.`,
              });
            }
            return res;
          }}
        />
      )}
    </div>
  );
};
