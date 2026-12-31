import type { AppNotification, RoleId, UserAccount } from '../types/nikkoh';
import { getRoleLabel } from './formatters';

export type ZaloDispatchStatus =
  | 'SENT'
  | 'PARTIAL'
  | 'FALLBACK_LOGGED'
  | 'NOT_CONFIGURED'
  | 'SKIPPED';

export interface ZaloRecipientPayload {
  id: string;
  name: string;
  roleLabel: string;
  phone: string;
  zaloUserId: string;
  zaloNotifyEnabled: boolean;
}

export interface ZaloNotifyRequest {
  notificationId: string;
  title: string;
  message: string;
  projectId?: string;
  targetTab?: string;
  targetEntityId?: string;
  targetSubTab?: string;
  origin: string;
  recipients: ZaloRecipientPayload[];
  test?: boolean;
}

export interface ZaloDeliveryAttempt {
  channel: 'PERSONAL' | 'GROUP';
  target: string;
  ok: boolean;
  detail: string;
}

export interface ZaloNotifyResult {
  status: ZaloDispatchStatus;
  personalSent: number;
  groupSent: number;
  skipped: number;
  attempts: ZaloDeliveryAttempt[];
  preview: {
    personal: string[];
    group: string;
  };
}

const OA_TEXT_LIMIT = 1900;

export function normalizeZaloPhone(phone: string | undefined | null): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length >= 10) return `84${digits.slice(1)}`;
  if (digits.length === 9) return `84${digits}`;
  return digits;
}

export function isZaloNotifyEnabled(user: Pick<UserAccount, 'zaloNotifyEnabled'>): boolean {
  return user.zaloNotifyEnabled !== false;
}

export function buildZaloWorkLink(
  origin: string,
  notif: Pick<
    AppNotification,
    'id' | 'projectId' | 'targetTab' | 'targetEntityId' | 'targetSubTab'
  >
): string {
  const cleanOrigin = (origin || '').replace(/\/+$/, '') || '';
  const params = new URLSearchParams();
  params.set('notif', notif.id);
  if (notif.projectId) params.set('project', notif.projectId);
  if (notif.targetTab) params.set('tab', notif.targetTab);
  if (notif.targetEntityId) params.set('entity', notif.targetEntityId);
  if (notif.targetSubTab) params.set('sub', notif.targetSubTab);
  return `${cleanOrigin}/?${params.toString()}`;
}

export function parseZaloWorkLink(search: string): {
  notificationId: string;
  projectId?: string;
  targetTab?: string;
  targetEntityId?: string;
  targetSubTab?: string;
} | null {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const notificationId = (params.get('notif') ?? '').trim();
    if (!notificationId) return null;
    const projectId = (params.get('project') ?? '').trim() || undefined;
    const targetTab = (params.get('tab') ?? '').trim() || undefined;
    const targetEntityId = (params.get('entity') ?? '').trim() || undefined;
    const targetSubTab = (params.get('sub') ?? '').trim() || undefined;
    return { notificationId, projectId, targetTab, targetEntityId, targetSubTab };
  } catch {
    return null;
  }
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trim()}…`;
}

export function buildPersonalZaloText(params: {
  recipientName: string;
  title: string;
  message: string;
  workLink: string;
}): string {
  const lines = [
    'NIKKOH · Việc cần xử lý',
    `Kính gửi ${params.recipientName || 'Anh/Chị'},`,
    '',
    clip(params.title, 180),
    clip(params.message, 700),
    '',
    `Mở để xử lý: ${params.workLink}`,
    'Tin Zalo chỉ để báo việc. Hãy mở link và đăng nhập Nikkoh để xử lý hồ sơ.',
  ];
  return clipMultiline(lines.join('\n'), OA_TEXT_LIMIT);
}

export function buildGroupZaloText(params: {
  title: string;
  message: string;
  workLink: string;
  recipients: Array<Pick<ZaloRecipientPayload, 'name' | 'roleLabel'>>;
}): string {
  const names = params.recipients
    .map((item) => {
      const role = item.roleLabel ? ` (${item.roleLabel})` : '';
      return `${item.name}${role}`;
    })
    .filter(Boolean);
  const who = names.length > 0 ? names.join(', ') : 'Nhân sự phụ trách';
  const lines = [
    'NIKKOH · Việc cần xử lý',
    `Người cần vào xử lý: ${who}`,
    '',
    clip(params.title, 180),
    clip(params.message, 700),
    '',
    `Mở để xử lý: ${params.workLink}`,
  ];
  return clipMultiline(lines.join('\n'), OA_TEXT_LIMIT);
}

function clipMultiline(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trim()}…`;
}

export function resolveZaloRecipients(
  notif: Pick<AppNotification, 'targetRoles' | 'targetUserIds'>,
  users: UserAccount[]
): ZaloRecipientPayload[] {
  const active = users.filter((user) => user.status === 'ACTIVE');
  const matched = active.filter((user) => {
    if (notif.targetUserIds && notif.targetUserIds.length > 0) {
      return notif.targetUserIds.includes(user.id);
    }
    return (notif.targetRoles ?? []).includes(user.role);
  });

  const seen = new Set<string>();
  const recipients: ZaloRecipientPayload[] = [];
  for (const user of matched) {
    if (seen.has(user.id)) continue;
    seen.add(user.id);
    recipients.push({
      id: user.id,
      name: user.name,
      roleLabel: getRoleLabel(user.role as RoleId),
      phone: normalizeZaloPhone(user.phone),
      zaloUserId: (user.zaloUserId ?? '').trim(),
      zaloNotifyEnabled: isZaloNotifyEnabled(user),
    });
  }
  return recipients;
}

export function buildZaloNotifyRequest(
  notif: AppNotification,
  users: UserAccount[],
  origin: string
): ZaloNotifyRequest {
  return {
    notificationId: notif.id,
    title: notif.title,
    message: notif.message,
    projectId: notif.projectId,
    targetTab: notif.targetTab,
    targetEntityId: notif.targetEntityId,
    targetSubTab: notif.targetSubTab,
    origin,
    recipients: resolveZaloRecipients(notif, users),
  };
}

export function summarizeZaloResult(result: ZaloNotifyResult): string {
  if (result.status === 'SENT') {
    return `Đã gửi Zalo: ${result.personalSent} cá nhân, ${result.groupSent} nhóm.`;
  }
  if (result.status === 'PARTIAL') {
    return `Zalo gửi được một phần: ${result.personalSent} cá nhân, ${result.groupSent} nhóm.`;
  }
  if (result.status === 'NOT_CONFIGURED') {
    return 'Chưa gắn Official Account Zalo nên tin chưa ra Zalo. Thông báo trong app vẫn được lưu.';
  }
  if (result.status === 'SKIPPED') {
    return 'Không có người nhận Zalo cho thông báo này.';
  }
  return 'Zalo chưa gửi được. Hệ thống đã ghi lại nội dung để gửi khi OA sẵn sàng.';
}
