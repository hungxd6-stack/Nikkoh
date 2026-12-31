import {
  ExternalPartnerRoleId,
  PartnerAccessStage,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { hashPassword } from './authCrypto';
import { getRoleLabel } from './formatters';
import { canManageProjectPartners, isExternalPartner } from './permissions';
import { evaluateProjectWarranty } from './warranty';

export const NIKKOH_HOTLINE_DISPLAY = '0936 056 339';
export const PARTNER_META_PREFIX = '__NIKKOH_PARTNER__:';

export interface PartnerMetaPayload {
  assignedProjectIds: string[];
  partnerAccessStage: PartnerAccessStage;
  partnerAccessPin?: string;
  partnerLockedAt?: string;
  partnerWarrantyUnlockedAt?: string;
  partnerWarrantyUnlockedByName?: string;
  createdById?: string;
  zaloUserId?: string;
  zaloNotifyEnabled?: boolean;
}

export function encodePartnerMetaToBoPhan(user: UserAccount): string | null {
  if (!isExternalPartner(user)) {
    return user.subRoleLabel ?? null;
  }
  const payload: PartnerMetaPayload = {
    assignedProjectIds: Array.from(new Set(user.assignedProjectIds ?? [])).filter(Boolean),
    partnerAccessStage: user.partnerAccessStage ?? 'ACTIVE_CONSTRUCTION',
    ...(user.partnerAccessPin ? { partnerAccessPin: user.partnerAccessPin } : {}),
    ...(user.partnerLockedAt ? { partnerLockedAt: user.partnerLockedAt } : {}),
    ...(user.partnerWarrantyUnlockedAt
      ? { partnerWarrantyUnlockedAt: user.partnerWarrantyUnlockedAt }
      : {}),
    ...(user.partnerWarrantyUnlockedByName
      ? { partnerWarrantyUnlockedByName: user.partnerWarrantyUnlockedByName }
      : {}),
    ...(user.createdById ? { createdById: user.createdById } : {}),
    ...(user.zaloUserId ? { zaloUserId: user.zaloUserId } : {}),
    ...(user.zaloNotifyEnabled === false ? { zaloNotifyEnabled: false } : {}),
  };
  return `${PARTNER_META_PREFIX}${JSON.stringify(payload)}`;
}

export function decodePartnerMetaFromBoPhan(
  raw?: string | null
): { partnerMeta?: PartnerMetaPayload; subRoleLabel?: string } {
  if (!raw) return {};
  if (raw.startsWith(PARTNER_META_PREFIX)) {
    try {
      const parsed = JSON.parse(raw.slice(PARTNER_META_PREFIX.length)) as Partial<PartnerMetaPayload>;
      return {
        partnerMeta: {
          assignedProjectIds: Array.isArray(parsed.assignedProjectIds)
            ? parsed.assignedProjectIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
            : [],
          partnerAccessStage:
            parsed.partnerAccessStage === 'LOCKED_SETTLED' ||
            parsed.partnerAccessStage === 'WARRANTY_ONLY' ||
            parsed.partnerAccessStage === 'ACTIVE_CONSTRUCTION'
              ? parsed.partnerAccessStage
              : 'ACTIVE_CONSTRUCTION',
          partnerAccessPin:
            typeof parsed.partnerAccessPin === 'string' ? parsed.partnerAccessPin : undefined,
          partnerLockedAt:
            typeof parsed.partnerLockedAt === 'string' ? parsed.partnerLockedAt : undefined,
          partnerWarrantyUnlockedAt:
            typeof parsed.partnerWarrantyUnlockedAt === 'string'
              ? parsed.partnerWarrantyUnlockedAt
              : undefined,
          partnerWarrantyUnlockedByName:
            typeof parsed.partnerWarrantyUnlockedByName === 'string'
              ? parsed.partnerWarrantyUnlockedByName
              : undefined,
          createdById:
            typeof parsed.createdById === 'string' ? parsed.createdById : undefined,
          zaloUserId:
            typeof parsed.zaloUserId === 'string' ? parsed.zaloUserId : undefined,
          zaloNotifyEnabled:
            typeof parsed.zaloNotifyEnabled === 'boolean' ? parsed.zaloNotifyEnabled : undefined,
        },
      };
    } catch {
      return {};
    }
  }
  return { subRoleLabel: raw };
}

export function generatePartnerPin(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export function isValidPartnerPin(pin: string): boolean {
  return /^\d{6}$/.test(pin.trim());
}

export function buildPartnerPortalUrl(
  origin: string,
  partner: Pick<UserAccount, 'email' | 'id'>
): string {
  const cleanOrigin = (origin || '').replace(/\/+$/, '');
  const token = (partner.email || partner.id).trim();
  return `${cleanOrigin}/?portal=${encodeURIComponent(token)}`;
}

export function parsePortalQueryFromUrl(search: string): string | null {
  try {
    const params = new URLSearchParams(search || '');
    const raw = params.get('portal');
    const trimmed = (raw ?? '').trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function getPartnerStageLabel(stage?: PartnerAccessStage): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose';
} {
  switch (stage) {
    case 'LOCKED_SETTLED':
      return { label: 'Đã khóa (Hoàn tất quyết toán)', tone: 'rose' };
    case 'WARRANTY_ONLY':
      return { label: 'Chế độ Bảo hành (Giới hạn)', tone: 'amber' };
    case 'ACTIVE_CONSTRUCTION':
    default:
      return { label: 'Đang hoạt động (Thi công)', tone: 'emerald' };
  }
}

export function buildZaloInviteMessage(params: {
  partner: UserAccount;
  project: Project;
  pmUser?: UserAccount;
  origin: string;
  pinOverride?: string;
}): string {
  const { partner, project, pmUser, origin, pinOverride } = params;
  const portalUrl = buildPartnerPortalUrl(origin, partner);
  const pin = (pinOverride ?? partner.partnerAccessPin ?? '******').trim();
  const roleLabel = getRoleLabel(partner.role);
  const pmInfo = pmUser
    ? `PM ${pmUser.name}${pmUser.phone ? ` - ${pmUser.phone}` : ''}`
    : 'PM phụ trách dự án';

  return [
    'CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH',
    `Kính gửi Anh/Chị ${partner.name},`,
    '',
    `Nikkoh trân trọng gửi tới Anh/Chị đường dẫn theo dõi trực tuyến tiến độ thi công, hình ảnh hiện trường (Daily Report) và trình duyệt mẫu của dự án ${project.name}:`,
    '',
    `🔗 Link truy cập nhanh: ${portalUrl}`,
    `🔑 Mật khẩu truy cập: ${pin}`,
    `📋 Quyền truy cập: ${roleLabel}`,
    '',
    `(Anh/Chị chỉ cần bấm trực tiếp vào link trên và nhập mật khẩu để xem ngay trên điện thoại hoặc máy tính. Hỗ trợ kỹ thuật: ${pmInfo} | Hotline Nikkoh: ${NIKKOH_HOTLINE_DISPLAY}).`,
    'Trân trọng!',
  ].join('\n');
}

export function getProjectPartners(users: UserAccount[], projectId: string): UserAccount[] {
  return users.filter(
    (u) => isExternalPartner(u) && (u.assignedProjectIds ?? []).includes(projectId)
  );
}

export interface CreatePartnerAccountPayload {
  name: string;
  email: string;
  phone: string;
  partnerCompany: string;
  role: ExternalPartnerRoleId;
  pin: string;
}

export function createPartnerAccountForProject(
  users: UserAccount[],
  actor: UserAccount,
  project: Project,
  payload: CreatePartnerAccountPayload
): { ok: boolean; partner?: UserAccount; users?: UserAccount[]; error?: string } {
  if (!canManageProjectPartners(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty hoặc GĐDA phụ trách mới có quyền cấp tài khoản đối tác.',
    };
  }

  const name = payload.name.trim();
  const email = payload.email.trim().toLowerCase();
  const phone = payload.phone.trim();
  const partnerCompany = payload.partnerCompany.trim();
  const pin = payload.pin.trim();

  if (!name) return { ok: false, error: 'Vui lòng nhập họ tên khách hàng / đối tác.' };
  if (!email || !email.includes('@')) {
    return { ok: false, error: 'Vui lòng nhập email hợp lệ cho tài khoản đối tác.' };
  }
  if (!isValidPartnerPin(pin)) {
    return { ok: false, error: 'Mật khẩu đối tác phải gồm đúng 6 chữ số (VD: 688239).' };
  }

  const existing = users.find((u) => u.email.trim().toLowerCase() === email);
  if (existing) {
    if (!isExternalPartner(existing)) {
      return {
        ok: false,
        error: 'Email này đã thuộc về tài khoản nhân sự nội bộ Nikkoh. Vui lòng dùng email khác.',
      };
    }
    const mergedProjects = Array.from(
      new Set([...(existing.assignedProjectIds ?? []), project.id])
    );
    const updatedPartner: UserAccount = {
      ...existing,
      name,
      phone: phone || existing.phone,
      role: payload.role,
      partnerCompany: partnerCompany || existing.partnerCompany,
      position: partnerCompany || existing.position,
      passwordHash: hashPassword(pin),
      partnerAccessPin: pin,
      isFirstLogin: false,
      status: 'ACTIVE',
      assignedProjectIds: mergedProjects,
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
      createdById: existing.createdById ?? actor.id,
    };
    return {
      ok: true,
      partner: updatedPartner,
      users: users.map((u) => (u.id === existing.id ? updatedPartner : u)),
    };
  }

  const newPartner: UserAccount = {
    id: `u-partner-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    email,
    phone,
    passwordHash: hashPassword(pin),
    isFirstLogin: false,
    role: payload.role,
    position: partnerCompany || getRoleLabel(payload.role),
    partnerCompany: partnerCompany || getRoleLabel(payload.role),
    status: 'ACTIVE',
    createdBy: actor.name,
    createdById: actor.id,
    createdAt: new Date().toISOString().slice(0, 10),
    salary: 0,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: `Đối tác dự án ${project.code}`,
    assignedProjectIds: [project.id],
    partnerAccessStage: 'ACTIVE_CONSTRUCTION',
    partnerAccessPin: pin,
  };

  return {
    ok: true,
    partner: newPartner,
    users: [...users, newPartner],
  };
}

/**
 * Giai đoạn 1 -> 2: Tự động khóa toàn bộ tài khoản đối tác của dự án khi hoàn tất quyết toán.
 */
export function lockPartnersForSettledProject(
  users: UserAccount[],
  projectId: string,
  nowIso: string = new Date().toISOString()
): { users: UserAccount[]; lockedUsers: UserAccount[] } {
  const lockedUsers: UserAccount[] = [];
  const nextUsers = users.map((u) => {
    if (!isExternalPartner(u)) return u;
    if (!(u.assignedProjectIds ?? []).includes(projectId)) return u;
    if (u.partnerAccessStage === 'LOCKED_SETTLED') return u;
    const locked: UserAccount = {
      ...u,
      partnerAccessStage: 'LOCKED_SETTLED',
      partnerLockedAt: nowIso,
    };
    lockedUsers.push(locked);
    return locked;
  });
  return { users: nextUsers, lockedUsers };
}

/**
 * Giai đoạn 2 -> 3: Giám đốc / GĐDA mở khóa lại tài khoản ở chế độ chỉ xem Bảo hành (WARRANTY_ONLY)
 * hoặc chủ động khóa lại (LOCKED_SETTLED).
 */
export function updatePartnerAccessStage(
  users: UserAccount[],
  actor: UserAccount,
  project: Project,
  targetUserId: string,
  nextStage: PartnerAccessStage,
  nowIso: string = new Date().toISOString()
): { ok: boolean; partner?: UserAccount; users?: UserAccount[]; error?: string } {
  if (!canManageProjectPartners(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty hoặc GĐDA phụ trách mới có quyền điều chỉnh trạng thái tài khoản đối tác.',
    };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target || !isExternalPartner(target)) {
    return { ok: false, error: 'Không tìm thấy tài khoản đối tác.' };
  }
  if (!(target.assignedProjectIds ?? []).includes(project.id)) {
    return { ok: false, error: 'Tài khoản đối tác không thuộc dự án này.' };
  }

  const updated: UserAccount = {
    ...target,
    partnerAccessStage: nextStage,
    ...(nextStage === 'LOCKED_SETTLED' ? { partnerLockedAt: nowIso } : {}),
    ...(nextStage === 'WARRANTY_ONLY'
      ? {
          partnerWarrantyUnlockedAt: nowIso,
          partnerWarrantyUnlockedByName: actor.name,
        }
      : {}),
  };

  return {
    ok: true,
    partner: updated,
    users: users.map((u) => (u.id === targetUserId ? updated : u)),
  };
}

export function canPermanentlyDeletePartnerForProject(
  project: Project,
  nowMs: number = Date.now()
): { allowed: boolean; reason: string } {
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const warrantySummary = evaluateProjectWarranty(project, todayStr);
  if (project.warrantyRecovery?.recovered || warrantySummary.status === 'RECOVERED') {
    return {
      allowed: true,
      reason: 'Dự án đã thu hồi tiền bảo hành — đủ điều kiện xóa vĩnh viễn tài khoản khách.',
    };
  }
  if (warrantySummary.status === 'EXPIRED') {
    return {
      allowed: true,
      reason: 'Dự án đã hết thời hạn bảo hành — đủ điều kiện xóa vĩnh viễn tài khoản khách.',
    };
  }
  if (warrantySummary.status === 'ACTIVE' || warrantySummary.status === 'EXPIRING_SOON') {
    return {
      allowed: false,
      reason: `Dự án đang trong thời hạn bảo hành (còn ${Math.max(0, warrantySummary.daysRemaining ?? 0)} ngày). Chỉ xóa vĩnh viễn sau khi hết hạn bảo hành hoặc đã thu hồi tiền bảo hành.`,
    };
  }
  return {
    allowed: false,
    reason: 'Chỉ được xóa vĩnh viễn tài khoản đối tác sau khi dự án hết thời hạn bảo hành hoặc hoàn tất thu hồi bảo hành.',
  };
}

export function permanentlyDeletePartnerAccount(
  users: UserAccount[],
  actor: UserAccount,
  project: Project,
  targetUserId: string,
  nowMs: number = Date.now()
): { ok: boolean; deletedPartner?: UserAccount; users?: UserAccount[]; error?: string } {
  if (!canManageProjectPartners(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty hoặc GĐDA phụ trách mới có quyền xóa vĩnh viễn tài khoản đối tác.',
    };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target || !isExternalPartner(target)) {
    return { ok: false, error: 'Không tìm thấy tài khoản đối tác cần xóa.' };
  }
  if (!(target.assignedProjectIds ?? []).includes(project.id)) {
    return { ok: false, error: 'Tài khoản đối tác không thuộc dự án này.' };
  }

  const check = canPermanentlyDeletePartnerForProject(project, nowMs);
  if (!check.allowed) {
    return { ok: false, error: check.reason };
  }

  return {
    ok: true,
    deletedPartner: target,
    users: users.filter((u) => u.id !== targetUserId),
  };
}

export function resetPartnerPinInList(
  users: UserAccount[],
  actor: UserAccount,
  project: Project,
  targetUserId: string,
  newPin: string
): { ok: boolean; partner?: UserAccount; users?: UserAccount[]; error?: string } {
  if (!canManageProjectPartners(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty hoặc GĐDA phụ trách mới có quyền đổi mật khẩu đối tác.',
    };
  }
  if (!isValidPartnerPin(newPin)) {
    return { ok: false, error: 'Mật khẩu đối tác phải gồm đúng 6 chữ số.' };
  }
  const target = users.find((u) => u.id === targetUserId);
  if (!target || !isExternalPartner(target)) {
    return { ok: false, error: 'Không tìm thấy tài khoản đối tác.' };
  }
  const updated: UserAccount = {
    ...target,
    passwordHash: hashPassword(newPin.trim()),
    partnerAccessPin: newPin.trim(),
    isFirstLogin: false,
  };
  return {
    ok: true,
    partner: updated,
    users: users.map((u) => (u.id === targetUserId ? updated : u)),
  };
}

/**
 * Kiểm tra quyền bật/tắt Tab Defect cho Khách hàng review:
 * - Giám đốc công ty (SUPER_ADMIN)
 * - Người tạo tài khoản khách hàng / đối tác của dự án (createdById / createdBy)
 * - GĐDA phụ trách hoặc người khởi tạo dự án (canManageProjectPartners)
 */
export function canToggleClientDefectTab(
  user?: UserAccount | null,
  project?: Project | null,
  partners: UserAccount[] = []
): boolean {
  if (!user || !project || isExternalPartner(user)) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (canManageProjectPartners(user, project)) return true;
  return partners.some(
    (p) =>
      (p.createdById && p.createdById === user.id) ||
      (p.createdBy && p.createdBy === user.name)
  );
}

