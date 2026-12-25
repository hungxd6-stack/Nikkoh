import {
  Kt02Entry,
  Project,
  UserAccount,
  WarrantyIncident,
  WarrantyRecoveryState,
} from '../types/nikkoh';
import { getEffectiveContractValue } from './calculations';
import { formatDateVN, formatVND } from './formatters';

export const DEFAULT_WARRANTY_DURATION_MONTHS = 12;
export const DEFAULT_WARRANTY_RETENTION_PERCENT = 5;
export const WARRANTY_EXPIRY_ALERT_DAYS = 15;

export type ProjectWarrantyLifecycleStatus =
  | 'NOT_STARTED'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'RECOVERED';

export interface ProjectWarrantyEvaluation {
  durationMonths: number;
  retentionPercent: number;
  isBankGuarantee: boolean;
  effectiveContractValue: number;
  retentionAmount: number;
  isActivated: boolean;
  startDate?: string;
  endDate?: string;
  daysRemaining: number | null;
  status: ProjectWarrantyLifecycleStatus;
  statusLabel: string;
  totalRepairCost: number;
  netRecoverableAmount: number;
  openIncidentsCount: number;
  completedIncidentsCount: number;
  totalIncidentsCount: number;
  recovered: boolean;
  recovery?: WarrantyRecoveryState;
  shouldShowExpiryAlert: boolean;
  shouldDispatchAutoExpiryNotification: boolean;
  expiryAlertMessage: string;
}

export interface CreateWarrantyIncidentPayload {
  title: string;
  description: string;
  severity: WarrantyIncident['severity'];
  startDate: string;
  committedEndDate: string;
  assignedSupervisorId: string;
  assignedSupervisorName: string;
  photoUrls: string[];
}

export interface CompleteWarrantyIncidentPayload {
  completionPhotoUrls: string[];
  repairCost: number;
  completionNote: string;
  completedDate?: string;
}

export interface ConfirmWarrantyRecoveryPayload {
  recoveredDate: string;
  recoveredAmount: number;
  note?: string;
}

export interface WarrantyMutationResult {
  ok: boolean;
  error?: string;
  project?: Project;
  incident?: WarrantyIncident;
}

export function normalizeWarrantyDurationMonths(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_WARRANTY_DURATION_MONTHS;
  }
  return Math.max(0, Math.min(120, Math.round(value)));
}

export function normalizeWarrantyRetentionPercent(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_WARRANTY_RETENTION_PERCENT;
  }
  const clamped = Math.max(0, Math.min(50, value));
  return Math.round(clamped * 10) / 10;
}

export function calculateWarrantyRetentionAmount(
  contractValue: number,
  retentionPercent?: number | null
): number {
  const pct = normalizeWarrantyRetentionPercent(retentionPercent);
  const base = Number.isFinite(contractValue) ? Math.max(0, contractValue) : 0;
  return Math.round((base * pct) / 100);
}

/**
 * Cộng số tháng vào chuỗi ngày YYYY-MM-DD, tự động clamp về cuối tháng hợp lệ
 * (VD: 2026-01-31 + 1 tháng -> 2026-02-28).
 */
export function addMonthsToDateStr(dateStr: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  if (!match) return dateStr;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);

  const totalMonths = year * 12 + monthIdx + Math.round(months);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIdx = ((totalMonths % 12) + 12) % 12;

  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  const mm = String(targetMonthIdx + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function diffDateDays(fromDateStr: string, toDateStr: string): number | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec((fromDateStr || '').trim());
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec((toDateStr || '').trim());
  if (!a || !b) return null;
  const t1 = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const t2 = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((t2 - t1) / 86400000);
}

export function isWarrantyIncidentCompleted(inc: Pick<WarrantyIncident, 'status'>): boolean {
  return inc.status === 'Đã hoàn thành' || inc.status === 'Đã khắc phục';
}

export function evaluateProjectWarranty(
  project: Project,
  todayStr: string = new Date().toISOString().slice(0, 10)
): ProjectWarrantyEvaluation {
  const durationMonths = normalizeWarrantyDurationMonths(project.warrantyDurationMonths);
  const rawRetentionPercent = normalizeWarrantyRetentionPercent(project.warrantyRetentionPercent);
  const isBankGuarantee = project.clientPaymentTerms?.warrantyMode === 'BANK_GUARANTEE';
  const retentionPercent = isBankGuarantee ? 0 : rawRetentionPercent;
  const effectiveContractValue = getEffectiveContractValue(project);
  const retentionAmount = calculateWarrantyRetentionAmount(
    effectiveContractValue,
    retentionPercent
  );

  const incidents = project.warrantyIncidents ?? [];
  const completedIncidents = incidents.filter(isWarrantyIncidentCompleted);
  const openIncidentsCount = incidents.length - completedIncidents.length;
  const completedIncidentsCount = completedIncidents.length;
  const totalRepairCost = completedIncidents.reduce(
    (sum, inc) => sum + Math.max(0, Math.round(Number(inc.repairCost) || 0)),
    0
  );
  const netRecoverableAmount = isBankGuarantee
    ? 0
    : Math.max(0, retentionAmount - totalRepairCost);

  const hasHandover = Boolean(
    project.handoverAccepted || project.stage === 'COMPLETED' || project.completedDate
  );
  const startDate = hasHandover ? project.completedDate || todayStr : undefined;
  const endDate = startDate ? addMonthsToDateStr(startDate, durationMonths) : undefined;
  const daysRemaining = endDate ? diffDateDays(todayStr, endDate) : null;

  const recovered = !isBankGuarantee && Boolean(project.warrantyRecovery?.recovered);

  let status: ProjectWarrantyLifecycleStatus = 'NOT_STARTED';
  let statusLabel = 'Chưa kích hoạt (Chưa bàn giao)';

  if (recovered) {
    status = 'RECOVERED';
    statusLabel = 'Đã thu hồi tiền bảo hành';
  } else if (hasHandover && daysRemaining !== null) {
    if (daysRemaining < 0) {
      status = 'EXPIRED';
      statusLabel = 'Đã kết thúc bảo hành';
    } else if (daysRemaining <= WARRANTY_EXPIRY_ALERT_DAYS) {
      status = 'EXPIRING_SOON';
      statusLabel = `Sắp hết hạn ≤ ${WARRANTY_EXPIRY_ALERT_DAYS} ngày`;
    } else {
      status = 'ACTIVE';
      statusLabel = isBankGuarantee
        ? 'Bảo lãnh bảo hành ngân hàng'
        : 'Đang bảo hành';
    }
  }

  const shouldShowExpiryAlert =
    !isBankGuarantee &&
    hasHandover &&
    !recovered &&
    daysRemaining !== null &&
    daysRemaining <= WARRANTY_EXPIRY_ALERT_DAYS;

  const shouldDispatchAutoExpiryNotification =
    shouldShowExpiryAlert && !project.warrantyExpiryAlertSentAt;

  const formattedEndDate = endDate ? formatDateVN(endDate) : '—';
  const amountLabel = formatVND(netRecoverableAmount);
  const expiryAlertMessage = isBankGuarantee
    ? ''
    : daysRemaining !== null && daysRemaining < 0
    ? `Cảnh báo: Dự án ${project.name} đã kết thúc thời hạn bảo hành ${Math.abs(daysRemaining)} ngày (Ngày ${formattedEndDate}). Đề nghị Kế toán lập hồ sơ nghiệm thu hết hạn bảo hành và thu hồi số tiền bảo hành ${amountLabel} từ Chủ đầu tư.`
    : `Cảnh báo: Dự án ${project.name} còn ${Math.max(0, daysRemaining ?? 0)} ngày nữa kết thúc thời hạn bảo hành (Ngày ${formattedEndDate}). Đề nghị Kế toán lập hồ sơ nghiệm thu hết hạn bảo hành và thu hồi số tiền bảo hành ${amountLabel} từ Chủ đầu tư.`;

  return {
    durationMonths,
    retentionPercent,
    isBankGuarantee,
    effectiveContractValue,
    retentionAmount,
    isActivated: hasHandover,
    startDate,
    endDate,
    daysRemaining,
    status,
    statusLabel,
    totalRepairCost,
    netRecoverableAmount,
    openIncidentsCount,
    completedIncidentsCount,
    totalIncidentsCount: incidents.length,
    recovered,
    recovery: project.warrantyRecovery,
    shouldShowExpiryAlert,
    shouldDispatchAutoExpiryNotification,
    expiryAlertMessage,
  };
}

/**
 * Quyền giao quyền quản lý bảo hành cho PM:
 * Giám đốc (SUPER_ADMIN), Người khởi tạo dự án (createdById), hoặc GĐDA phụ trách dự án.
 */
export function canDelegateWarrantyToPm(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (project.createdById === user.id) return true;
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId === user.id) return true;
  return false;
}

/**
 * Quyền tạo phiếu bảo hành & phân công Giám sát:
 * Người khởi tạo / SUPER_ADMIN / GĐDA phụ trách luôn có quyền.
 * PM chính (leadPmId) CHỈ có quyền khi được bật allowPmManageWarranty === true.
 */
export function canManageProjectWarranty(user: UserAccount, project: Project): boolean {
  if (canDelegateWarrantyToPm(user, project)) return true;
  if (
    user.role === 'PM' &&
    project.leadPmId === user.id &&
    project.allowPmManageWarranty === true
  ) {
    return true;
  }
  return false;
}

/**
 * Quyền báo cáo hoàn thành sự cố bảo hành:
 * Giám sát công trình (SITE_SUPERVISOR) được phân công xử lý sự cố (hoặc thuộc đội ngũ dự án nếu sự cố cũ chưa gán người),
 * hoặc SUPER_ADMIN trong trường hợp can thiệp quản trị.
 */
export function canCompleteWarrantyIncident(
  user: UserAccount,
  project: Project,
  incident: WarrantyIncident
): boolean {
  if (isWarrantyIncidentCompleted(incident)) return false;
  if (user.role === 'SITE_SUPERVISOR') {
    if (incident.assignedSupervisorId) {
      return incident.assignedSupervisorId === user.id;
    }
    return project.teamMemberIds.includes(user.id);
  }
  if (user.role === 'SUPER_ADMIN') return true;
  return false;
}

/**
 * Quyền xác nhận nghiệm thu hết hạn & thu hồi tiền bảo hành:
 * Kế toán (ACCOUNTANT).
 */
export function canConfirmWarrantyRecovery(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT';
}

export function applyToggleAllowPmManageWarranty(
  project: Project,
  actor: UserAccount,
  allow: boolean
): WarrantyMutationResult {
  if (!canDelegateWarrantyToPm(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc, GĐDA phụ trách hoặc Người khởi tạo dự án mới được giao/thu hồi quyền bảo hành cho PM.',
    };
  }
  return {
    ok: true,
    project: {
      ...project,
      allowPmManageWarranty: Boolean(allow),
    },
  };
}

export function applyCreateWarrantyIncident(
  project: Project,
  actor: UserAccount,
  payload: CreateWarrantyIncidentPayload,
  nowIso: string = new Date().toISOString()
): WarrantyMutationResult {
  const isClientReporter =
    (actor.role === 'CLIENT_OWNER' || actor.role === 'CLIENT_CONSULTANT') &&
    (actor.assignedProjectIds ?? []).includes(project.id) &&
    actor.partnerAccessStage !== 'LOCKED_SETTLED';

  if (!canManageProjectWarranty(actor, project) && !isClientReporter) {
    return {
      ok: false,
      error: 'Bạn chưa được cấp quyền tạo phiếu bảo hành cho dự án này.',
    };
  }
  const title = payload.title.trim();
  if (!title) {
    return { ok: false, error: 'Vui lòng nhập Tiêu đề / Hạng mục cần bảo hành.' };
  }
  if (!isClientReporter && !payload.assignedSupervisorId) {
    return { ok: false, error: 'Vui lòng chọn Giám sát công trình thực hiện bảo hành.' };
  }
  if (payload.startDate && payload.committedEndDate && payload.committedEndDate < payload.startDate) {
    return {
      ok: false,
      error: 'Thời gian cam kết kết thúc phải sau hoặc bằng Thời gian bắt đầu xử lý.',
    };
  }

  const incident: WarrantyIncident = {
    id: `war-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title,
    description: payload.description.trim(),
    severity: payload.severity,
    status: 'Đang xử lý',
    reportedById: actor.id,
    reportedByName: actor.name,
    reportedAt: nowIso.slice(0, 10),
    startDate: payload.startDate || nowIso.slice(0, 10),
    committedEndDate: payload.committedEndDate || payload.startDate || nowIso.slice(0, 10),
    assignedSupervisorId: payload.assignedSupervisorId || '',
    assignedSupervisorName: payload.assignedSupervisorName.trim() || 'Đội bảo hành Nikkoh',
    photoUrls: payload.photoUrls.filter(Boolean),
    completionPhotoUrls: [],
    repairCost: 0,
  };

  return {
    ok: true,
    incident,
    project: {
      ...project,
      warrantyIncidents: [incident, ...(project.warrantyIncidents ?? [])],
    },
  };
}

export function applyClientConfirmWarrantyIncident(
  project: Project,
  actor: UserAccount,
  incidentId: string,
  nowIso: string = new Date().toISOString()
): WarrantyMutationResult {
  if (
    actor.role !== 'CLIENT_OWNER' ||
    !(actor.assignedProjectIds ?? []).includes(project.id) ||
    actor.partnerAccessStage === 'LOCKED_SETTLED'
  ) {
    return {
      ok: false,
      error: 'Chỉ Chủ đầu tư (CLIENT_OWNER) của dự án mới được xác nhận hoàn thành bảo hành.',
    };
  }
  const incidents = project.warrantyIncidents ?? [];
  const target = incidents.find((i) => i.id === incidentId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy phiếu bảo hành.' };
  }
  if (!isWarrantyIncidentCompleted(target)) {
    return {
      ok: false,
      error: 'Phiếu bảo hành chưa được Nikkoh báo cáo hoàn thành sửa chữa.',
    };
  }
  const updated: WarrantyIncident = {
    ...target,
    clientConfirmedAt: nowIso,
    clientConfirmedById: actor.id,
    clientConfirmedByName: actor.name,
  };
  return {
    ok: true,
    incident: updated,
    project: {
      ...project,
      warrantyIncidents: incidents.map((i) => (i.id === incidentId ? updated : i)),
    },
  };
}

function upsertWarrantyRepairKt02Entry(
  existingEntries: Kt02Entry[],
  incident: WarrantyIncident,
  repairCost: number,
  completionNote: string,
  actor: UserAccount,
  resolvedDate: string,
  nowIso: string
): Kt02Entry[] {
  const entryId = `kt02-war-${incident.id}`;
  const cleanCost = Math.max(0, Math.round(repairCost));

  if (cleanCost <= 0) {
    return existingEntries.filter(
      (e) => e.id !== entryId && e.warrantyIncidentId !== incident.id
    );
  }

  const nextEntry: Kt02Entry = {
    id: entryId,
    warrantyIncidentId: incident.id,
    category: 'Chi phí khác',
    vendorName: 'Bảo hành công trình',
    workScope: `Sửa chữa bảo hành: ${incident.title}`,
    preTaxAmount: cleanCost,
    vatPercent: 0,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    installments: [
      {
        id: `inst-war-${incident.id}`,
        label: 'Chi phí sửa chữa bảo hành thực tế',
        amount: cleanCost,
        date: resolvedDate,
        note: completionNote || `Hoàn thành bảo hành bởi ${actor.name}`,
        approved: true,
        approvedBy: actor.name,
        approvedAt: nowIso,
      },
    ],
    isSettled: true,
    settledAmount: cleanCost,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    status: 'Đã duyệt chi',
    hasEditWarning: false,
    editHistory: [],
    note: completionNote || `Tự động đồng bộ từ phiếu bảo hành "${incident.title}"`,
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
    approvedByName: actor.name,
    approvedAt: nowIso,
    settledByName: actor.name,
    settledAt: nowIso,
  };

  const exists = existingEntries.some(
    (e) => e.id === entryId || e.warrantyIncidentId === incident.id
  );
  if (exists) {
    return existingEntries.map((e) =>
      e.id === entryId || e.warrantyIncidentId === incident.id ? nextEntry : e
    );
  }
  return [...existingEntries, nextEntry];
}

export function applyCompleteWarrantyIncident(
  project: Project,
  actor: UserAccount,
  incidentId: string,
  payload: CompleteWarrantyIncidentPayload,
  nowIso: string = new Date().toISOString()
): WarrantyMutationResult {
  const incidents = project.warrantyIncidents ?? [];
  const target = incidents.find((i) => i.id === incidentId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy phiếu bảo hành cần cập nhật.' };
  }
  if (!canCompleteWarrantyIncident(actor, project, target)) {
    return {
      ok: false,
      error: 'Chỉ Giám sát công trình được phân công mới có quyền báo cáo hoàn thành phiếu bảo hành này.',
    };
  }

  const photos = (payload.completionPhotoUrls ?? []).filter(Boolean);
  if (photos.length === 0) {
    return {
      ok: false,
      error: 'Bắt buộc tải lên ít nhất 1 ảnh báo cáo kết quả sau khi sửa chữa trước khi xác nhận hoàn thành.',
    };
  }

  const repairCost = Number.isFinite(payload.repairCost)
    ? Math.max(0, Math.round(payload.repairCost))
    : 0;
  const resolvedDate = payload.completedDate || nowIso.slice(0, 10);
  const completionNote = (payload.completionNote || '').trim();

  const updatedIncident: WarrantyIncident = {
    ...target,
    status: 'Đã hoàn thành',
    completionPhotoUrls: photos,
    repairCost,
    completionNote,
    resolvedAt: resolvedDate,
    completedById: actor.id,
    completedByName: actor.name,
  };

  const nextIncidents = incidents.map((inc) =>
    inc.id === incidentId ? updatedIncident : inc
  );

  const nextKt02Entries = upsertWarrantyRepairKt02Entry(
    project.kt02Entries ?? [],
    updatedIncident,
    repairCost,
    completionNote,
    actor,
    resolvedDate,
    nowIso
  );

  return {
    ok: true,
    incident: updatedIncident,
    project: {
      ...project,
      warrantyIncidents: nextIncidents,
      kt02Entries: nextKt02Entries,
    },
  };
}

export function applyConfirmWarrantyRecovery(
  project: Project,
  actor: UserAccount,
  payload: ConfirmWarrantyRecoveryPayload,
  nowIso: string = new Date().toISOString()
): WarrantyMutationResult {
  if (!canConfirmWarrantyRecovery(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền xác nhận nghiệm thu hết hạn & thu hồi tiền bảo hành.',
    };
  }
  if (!payload.recoveredDate) {
    return { ok: false, error: 'Vui lòng chọn Ngày thu hồi tiền bảo hành.' };
  }
  if (!Number.isFinite(payload.recoveredAmount) || payload.recoveredAmount < 0) {
    return { ok: false, error: 'Số tiền thực thu phải >= 0 VNĐ.' };
  }

  const recovery: WarrantyRecoveryState = {
    recovered: true,
    recoveredDate: payload.recoveredDate,
    recoveredAmount: Math.round(payload.recoveredAmount),
    confirmedById: actor.id,
    confirmedByName: actor.name,
    confirmedAt: nowIso,
    note: (payload.note || '').trim() || undefined,
  };

  return {
    ok: true,
    project: {
      ...project,
      warrantyRecovery: recovery,
    },
  };
}
