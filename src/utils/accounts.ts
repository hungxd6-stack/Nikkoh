import { AccountStatus, NhanSuTrangThaiVN, RoleId, UserAccount } from '../types/nikkoh';
import { hashPassword, validatePasswordStrength, verifyPassword } from './authCrypto';

export const ARCHIVE_RETENTION_DAYS = 365;

export function mapAccountStatusToVN(status: AccountStatus): NhanSuTrangThaiVN {
  switch (status) {
    case 'ACTIVE':
      return 'Đã kích hoạt';
    case 'PENDING_APPROVAL':
      return 'Chờ Giám đốc phê duyệt';
    case 'REJECTED':
      return 'Từ chối';
    case 'ARCHIVED':
      return 'Đã nghỉ việc';
  }
}

export function mapVNToAccountStatus(trangThai?: string | null): AccountStatus {
  switch ((trangThai ?? '').trim()) {
    case 'Đã kích hoạt':
    case 'ACTIVE':
      return 'ACTIVE';
    case 'Chờ Giám đốc phê duyệt':
    case 'PENDING_APPROVAL':
      return 'PENDING_APPROVAL';
    case 'Từ chối':
    case 'REJECTED':
      return 'REJECTED';
    case 'Đã nghỉ việc':
    case 'ARCHIVED':
      return 'ARCHIVED';
    default:
      return 'PENDING_APPROVAL';
  }
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[\s.\-()+]/g, '');
}

export function normalizeIdentifier(identifier: string): string {
  const trimmed = identifier.trim();
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  return normalizePhone(trimmed);
}

export interface AuthResult {
  ok: boolean;
  user?: UserAccount;
  error?: string;
}

export const SUPER_ADMIN_EMAIL_ALIASES = [
  'hungxd6@gmail.com',
  'admin@nikkoh.vn',
] as const;

export function isSuperAdminEmailAlias(email: string): boolean {
  const norm = email.trim().toLowerCase();
  return (SUPER_ADMIN_EMAIL_ALIASES as readonly string[]).includes(norm);
}

export function getAlternateSuperAdminEmails(email: string): string[] {
  const norm = email.trim().toLowerCase();
  if (!isSuperAdminEmailAlias(norm)) return [];
  return SUPER_ADMIN_EMAIL_ALIASES.filter((e) => e !== norm);
}

/**
 * Authenticates by Email OR Phone number against salted password hash.
 * Supports dual email login (`hungxd6@gmail.com` & `admin@nikkoh.vn`) for the Director (SUPER_ADMIN) profile.
 * Blocks PENDING_APPROVAL, REJECTED, and ARCHIVED accounts cleanly.
 */
export function authenticateUser(
  users: UserAccount[],
  identifier: string,
  rawPassword: string
): AuthResult {
  const normId = normalizeIdentifier(identifier);
  if (!normId || !rawPassword) {
    return {
      ok: false,
      error: 'Vui lòng nhập đầy đủ Email hoặc SĐT và mật khẩu.',
    };
  }

  let matched = users.find((u) => {
    if (u.email.trim().toLowerCase() === normId) return true;
    const uPhone = normalizePhone(u.phone);
    return uPhone.length >= 6 && uPhone === normId;
  });

  if (!matched && normId.includes('@') && isSuperAdminEmailAlias(normId)) {
    matched = users.find(
      (u) =>
        u.role === 'SUPER_ADMIN' &&
        (u.id === 'u-sa' || isSuperAdminEmailAlias(u.email))
    );
  }

  if (!matched || !verifyPassword(rawPassword, matched.passwordHash)) {
    return {
      ok: false,
      error: 'Email/SĐT hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.',
    };
  }

  if (matched.status === 'PENDING_APPROVAL') {
    return {
      ok: false,
      error: 'Tài khoản đang ở trạng thái "Chờ Giám đốc phê duyệt" nên chưa thể đăng nhập.',
    };
  }
  if (matched.status === 'REJECTED') {
    return {
      ok: false,
      error: 'Tài khoản này đã bị từ chối kích hoạt bởi Ban Giám đốc.',
    };
  }
  if (matched.status === 'ARCHIVED') {
    return {
      ok: false,
      error:
        'Tài khoản đã nghỉ việc và đang được lưu trữ bảo mật 1 năm. Không thể đăng nhập hệ thống.',
    };
  }
  if (matched.partnerAccessStage === 'LOCKED_SETTLED') {
    return {
      ok: false,
      error:
        'Dự án đã hoàn tất quyết toán nên cổng truy cập đã tự động khóa bảo mật. Nếu Quý khách cần mở lại chế độ theo dõi Bảo hành, vui lòng liên hệ Nikkoh — Hotline: 0936 056 339.',
    };
  }

  return { ok: true, user: matched };
}

export interface ArchiveRetentionInfo {
  archivedDateStr: string;
  daysElapsed: number;
  daysRemaining: number;
  canPermanentlyDelete: boolean;
  retentionEndDateStr: string;
}

export function getArchiveRetentionInfo(
  archivedAt?: string,
  nowMs: number = Date.now()
): ArchiveRetentionInfo {
  const startMs = archivedAt ? new Date(archivedAt).getTime() : nowMs;
  const safeStartMs = Number.isNaN(startMs) ? nowMs : startMs;
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysElapsed = Math.max(0, Math.floor((nowMs - safeStartMs) / msPerDay));
  const daysRemaining = Math.max(0, ARCHIVE_RETENTION_DAYS - daysElapsed);
  const retentionEndMs = safeStartMs + ARCHIVE_RETENTION_DAYS * msPerDay;

  return {
    archivedDateStr: new Date(safeStartMs).toISOString().slice(0, 10),
    daysElapsed,
    daysRemaining,
    canPermanentlyDelete: daysElapsed >= ARCHIVE_RETENTION_DAYS,
    retentionEndDateStr: new Date(retentionEndMs).toISOString().slice(0, 10),
  };
}

export function changeOwnPasswordInList(
  users: UserAccount[],
  userId: string,
  currentPassword: string | null, // null when forced first-login change
  newPassword: string,
  requireCurrentCheck: boolean
): { ok: boolean; users: UserAccount[]; error?: string } {
  const target = users.find((u) => u.id === userId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy tài khoản người dùng.' };
  }

  if (requireCurrentCheck) {
    if (!currentPassword || !verifyPassword(currentPassword, target.passwordHash)) {
      return { ok: false, users, error: 'Mật khẩu hiện tại không đúng.' };
    }
  }

  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    return { ok: false, users, error: strength.error };
  }

  if (verifyPassword(newPassword, target.passwordHash)) {
    return {
      ok: false,
      users,
      error: 'Mật khẩu mới phải khác mật khẩu hiện tại / mật khẩu tạm thời.',
    };
  }

  const newHash = hashPassword(newPassword);
  return {
    ok: true,
    users: users.map((u) =>
      u.id === userId ? { ...u, passwordHash: newHash, isFirstLogin: false } : u
    ),
  };
}

export function adminResetUserPasswordInList(
  users: UserAccount[],
  actor: UserAccount,
  targetUserId: string,
  tempPassword: string
): { ok: boolean; users: UserAccount[]; error?: string } {
  if (actor.role !== 'SUPER_ADMIN') {
    return { ok: false, users, error: 'Chỉ Super Admin mới có quyền cấp lại mật khẩu.' };
  }
  const strength = validatePasswordStrength(tempPassword);
  if (!strength.valid) {
    return { ok: false, users, error: strength.error };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy nhân sự cần cấp lại mật khẩu.' };
  }

  const newHash = hashPassword(tempPassword);
  return {
    ok: true,
    users: users.map((u) =>
      u.id === targetUserId ? { ...u, passwordHash: newHash, isFirstLogin: true } : u
    ),
  };
}

export function adminUpdateUserInfoInList(
  users: UserAccount[],
  actor: UserAccount,
  targetUserId: string,
  updates: {
    name?: string;
    email?: string;
    phone?: string;
    role?: RoleId;
    subRoleLabel?: string;
    position?: string;
    specialty?: string;
    salary?: number;
    personalTaxRate?: number;
    zaloUserId?: string;
    zaloNotifyEnabled?: boolean;
  }
): { ok: boolean; users: UserAccount[]; error?: string } {
  if (actor.role !== 'SUPER_ADMIN') {
    return { ok: false, users, error: 'Chỉ Super Admin mới có quyền chỉnh sửa hồ sơ nhân sự.' };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy nhân sự.' };
  }
  if (target.role === 'SUPER_ADMIN' && updates.role && updates.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      users,
      error: 'Không thể hạ quyền tài khoản Super Admin gốc của công ty.',
    };
  }

  let nextEmail = target.email;
  if (updates.email !== undefined) {
    const cleaned = updates.email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@') || !cleaned.includes('.')) {
      return { ok: false, users, error: 'Email đăng nhập không hợp lệ.' };
    }
    const duplicate = users.find(
      (u) => u.id !== targetUserId && u.email.trim().toLowerCase() === cleaned
    );
    if (duplicate) {
      return {
        ok: false,
        users,
        error: `Email ${cleaned} đã được sử dụng bởi nhân sự ${duplicate.name}.`,
      };
    }
    nextEmail = cleaned;
  }

  return {
    ok: true,
    users: users.map((u) =>
      u.id === targetUserId
        ? {
            ...u,
            name: updates.name !== undefined ? updates.name.trim() || u.name : u.name,
            email: nextEmail,
            phone: updates.phone !== undefined ? updates.phone.trim() || u.phone : u.phone,
            role: updates.role ?? u.role,
            subRoleLabel:
              updates.role === 'DESIGN_MARKETING'
                ? updates.subRoleLabel ?? u.subRoleLabel ?? 'Thiết kế & Marketing'
                : updates.role
                ? undefined
                : u.subRoleLabel,
            position: updates.position !== undefined ? updates.position.trim() : u.position,
            specialty:
              updates.specialty !== undefined ? updates.specialty.trim() || u.specialty : u.specialty,
            salary: updates.salary !== undefined ? Math.max(0, Number(updates.salary)) : u.salary,
            personalTaxRate:
              updates.personalTaxRate !== undefined
                ? Math.max(0, Math.min(35, Number(updates.personalTaxRate)))
                : u.personalTaxRate,
            zaloUserId:
              updates.zaloUserId !== undefined ? updates.zaloUserId.trim() : u.zaloUserId,
            zaloNotifyEnabled:
              updates.zaloNotifyEnabled !== undefined
                ? updates.zaloNotifyEnabled
                : u.zaloNotifyEnabled,
          }
        : u
    ),
  };
}

export function archiveUserInList(
  users: UserAccount[],
  actor: UserAccount,
  targetUserId: string,
  reason: string = 'Nghỉ việc',
  archivedAtIso: string = new Date().toISOString().slice(0, 10)
): { ok: boolean; users: UserAccount[]; error?: string } {
  if (actor.role !== 'SUPER_ADMIN') {
    return { ok: false, users, error: 'Chỉ Super Admin mới có quyền cho nhân sự nghỉ việc.' };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy nhân sự.' };
  }
  if (target.id === actor.id || target.role === 'SUPER_ADMIN') {
    return {
      ok: false,
      users,
      error: 'Không thể lưu trữ nghỉ việc đối với tài khoản Super Admin đang điều hành.',
    };
  }

  return {
    ok: true,
    users: users.map((u) =>
      u.id === targetUserId
        ? {
            ...u,
            status: 'ARCHIVED',
            archivedAt: archivedAtIso,
            archivedReason: reason.trim() || 'Nghỉ việc',
          }
        : u
    ),
  };
}

export function permanentlyDeleteArchivedUser(
  users: UserAccount[],
  actor: UserAccount,
  targetUserId: string,
  nowMs: number = Date.now()
): { ok: boolean; users: UserAccount[]; error?: string } {
  if (actor.role !== 'SUPER_ADMIN') {
    return { ok: false, users, error: 'Chỉ Super Admin mới có quyền xóa vĩnh viễn hồ sơ.' };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy hồ sơ nhân sự.' };
  }
  if (target.status !== 'ARCHIVED') {
    return {
      ok: false,
      users,
      error: 'Phải chuyển nhân sự vào mục Lưu trữ nghỉ việc trước khi xóa vĩnh viễn.',
    };
  }

  const retention = getArchiveRetentionInfo(target.archivedAt, nowMs);
  if (!retention.canPermanentlyDelete) {
    return {
      ok: false,
      users,
      error: `Hồ sơ đang trong thời gian lưu trữ bắt buộc 1 năm (365 ngày). Còn ${retention.daysRemaining} ngày mới được phép xóa vĩnh viễn.`,
    };
  }

  return {
    ok: true,
    users: users.filter((u) => u.id !== targetUserId),
  };
}

/**
 * Super Admin xóa vĩnh viễn tài khoản nhân sự (dùng khi tạo nhầm Email/SĐT hoặc dùng thử),
 * áp dụng cho cả nhân sự đang hoạt động hoặc đã nghỉ việc (trừ tài khoản Super Admin đang đăng nhập).
 */
export function permanentlyDeleteUserByAdmin(
  users: UserAccount[],
  actor: UserAccount,
  targetUserId: string
): { ok: boolean; users: UserAccount[]; error?: string } {
  if (actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      users,
      error: 'Chỉ Super Admin mới có quyền xóa vĩnh viễn tài khoản nhân sự.',
    };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target) {
    return { ok: false, users, error: 'Không tìm thấy tài khoản nhân sự cần xóa.' };
  }
  if (target.id === actor.id || target.role === 'SUPER_ADMIN') {
    return {
      ok: false,
      users,
      error: 'Không thể xóa vĩnh viễn tài khoản Super Admin đang điều hành.',
    };
  }

  return {
    ok: true,
    users: users.filter((u) => u.id !== targetUserId),
  };
}

