import {
  AcceptanceRecord,
  DepartedBonusDecision,
  MemberRemovalReason,
  Project,
  ProjectMemberHandoverRecord,
  RoleId,
  ScheduleTask,
  UserAccount,
  WarrantyIncident,
} from '../types/nikkoh';
import {
  createBonusShareHistoryEntry,
  rebalanceBonusSharesOnMemberReplace,
  resolveProjectBonusShares,
} from './bonusShares';
import { calculateBonusDistribution } from './calculations';
import { formatVND, getRoleLabel } from './formatters';

export const MEMBER_REMOVAL_REASONS: MemberRemovalReason[] = [
  'Nhân sự nghỉ việc',
  'Điều chuyển công tác',
  'Không đáp ứng tiến độ/chất lượng',
  'Lý do khác',
];

/**
 * Chỉ Giám đốc (SUPER_ADMIN) và Người khởi tạo dự án (createdById)
 * mới có quyền loại bỏ / bàn giao nhân sự & chốt quyền lợi thưởng.
 */
export function canRemoveAndHandoverMember(
  user: Pick<UserAccount, 'id' | 'role'> | null | undefined,
  project: Pick<Project, 'createdById'>
): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || project.createdById === user.id;
}

/**
 * Tính % tiến độ hoàn thành thực tế trung bình của dự án tại thời điểm hiện tại.
 * - Có danh sách công việc tiến độ: trung bình cộng actualProgress (0..100).
 * - Không có danh sách công việc: 100% nếu đã nghiệm thu bàn giao / hoàn thành, ngược lại 0%.
 */
export function getProjectActualProgressPercent(
  project: Pick<Project, 'scheduleTasks' | 'handoverAccepted' | 'stage'>
): number {
  const tasks = project.scheduleTasks ?? [];
  if (tasks.length > 0) {
    const total = tasks.reduce(
      (sum, t) => sum + Math.max(0, Math.min(100, Number(t.actualProgress) || 0)),
      0
    );
    return Math.round(total / tasks.length);
  }
  if (project.handoverAccepted || project.stage === 'COMPLETED') {
    return 100;
  }
  return 0;
}

function normalizeVietnameseToken(value: string): string {
  return value.trim().toLowerCase();
}

const ROLE_ASSIGNEE_ALIASES: Record<RoleId, string[]> = {
  SUPER_ADMIN: ['giám đốc', 'super_admin', 'gd'],
  PROJECT_DIRECTOR: ['gđda', 'giám đốc dự án', 'project_director'],
  PM: ['pm', 'quản lý dự án', 'chỉ huy trưởng'],
  SITE_SUPERVISOR: ['giám sát', 'gs', 'site_supervisor', 'giám sát công trình'],
  ACCOUNTANT: ['kế toán', 'kt', 'accountant'],
  ADMIN: ['admin', 'hành chính'],
  PURCHASING: ['thu mua', 'purchasing', 'vật tư'],
  QS: ['qs', 'khối lượng', 'dự toán'],
  DESIGN_MARKETING: ['thiết kế', 'design', 'marketing'],
  CLIENT_OWNER: ['chủ đầu tư', 'cđt', 'client_owner'],
  CLIENT_DESIGNER: ['đơn vị thiết kế', 'tvtk', 'client_designer'],
  CLIENT_CONSULTANT: ['tư vấn giám sát', 'tvgs', 'bql', 'client_consultant'],
};

/**
 * Kiểm tra hạng mục tiến độ chưa hoàn thành (< 100%) có thuộc phụ trách của nhân sự sắp rời dự án không.
 */
export function isScheduleTaskOwnedByUser(
  task: ScheduleTask,
  user: Pick<UserAccount, 'id' | 'name' | 'role'>,
  project: Pick<Project, 'leadPmId' | 'directorId'>
): boolean {
  if ((Number(task.actualProgress) || 0) >= 100) return false;
  if (task.assigneeUserId && task.assigneeUserId === user.id) return true;

  const userNameNorm = normalizeVietnameseToken(user.name);
  if (
    task.assigneeUserName &&
    normalizeVietnameseToken(task.assigneeUserName) === userNameNorm
  ) {
    return true;
  }

  const roleText = normalizeVietnameseToken(task.assigneeRole || '');
  if (!roleText) return false;
  if (roleText.includes(userNameNorm)) return true;

  // Match role alias when user is primary/same role (especially leadPmId / directorId / site supervisor)
  const aliases = ROLE_ASSIGNEE_ALIASES[user.role] ?? [];
  const matchesRoleAlias = aliases.some(
    (alias) => roleText === alias || roleText.includes(alias)
  );
  if (!matchesRoleAlias) return false;

  if (user.role === 'PM' && project.leadPmId && project.leadPmId !== user.id) {
    return false;
  }
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId && project.directorId !== user.id) {
    return false;
  }
  return true;
}

export function isWarrantyIncidentOwnedByUser(
  incident: WarrantyIncident,
  user: Pick<UserAccount, 'id' | 'name'>
): boolean {
  if (incident.status !== 'Đang xử lý') return false;
  if (incident.assignedSupervisorId && incident.assignedSupervisorId === user.id) {
    return true;
  }
  if (
    incident.assignedSupervisorName &&
    normalizeVietnameseToken(incident.assignedSupervisorName) ===
      normalizeVietnameseToken(user.name)
  ) {
    return true;
  }
  return false;
}

export function isAcceptanceRecordOwnedByUser(
  record: AcceptanceRecord,
  projectId: string,
  user: Pick<UserAccount, 'id' | 'name'>
): boolean {
  if (record.projectId !== projectId) return false;
  if (record.status === 'Đạt') return false;
  return (
    record.createdById === user.id ||
    normalizeVietnameseToken(record.createdByName || '') ===
      normalizeVietnameseToken(user.name)
  );
}

export interface MemberHandoverPreview {
  projectProgressPercent: number;
  outgoingSharePercent: number;
  expectedBonusGross: number;
  proratedBonusAmount: number;
  openTaskCount: number;
  openWarrantyCount: number;
  openAcceptanceCount: number;
  totalBonusPoolAmount: number;
}

export function calculateMemberHandoverPreview(
  project: Project,
  users: UserAccount[],
  acceptanceRecords: AcceptanceRecord[],
  outgoingUserId: string
): MemberHandoverPreview {
  const outgoingUser = users.find((u) => u.id === outgoingUserId);
  const progressPct = getProjectActualProgressPercent(project);
  const summary = calculateBonusDistribution(project, users);
  const resolvedShares = resolveProjectBonusShares(project, users);

  const shareEntry = resolvedShares.shares.find((s) => s.userId === outgoingUserId);
  const activeBonusRow = summary.rows.find(
    (r) => !r.isDeparted && r.userId === outgoingUserId
  );

  const outgoingSharePercent =
    shareEntry?.sharePercent ?? activeBonusRow?.sharePercentOfPool ?? 0;

  const expectedBonusGross =
    activeBonusRow?.grossBonus ??
    Math.round((summary.activeDistributablePool * outgoingSharePercent) / 100);

  const proratedBonusAmount = Math.round(
    (expectedBonusGross * progressPct) / 100
  );

  const openTaskCount = outgoingUser
    ? (project.scheduleTasks ?? []).filter((t) =>
        isScheduleTaskOwnedByUser(t, outgoingUser, project)
      ).length
    : 0;

  const openWarrantyCount = outgoingUser
    ? (project.warrantyIncidents ?? []).filter((w) =>
        isWarrantyIncidentOwnedByUser(w, outgoingUser)
      ).length
    : 0;

  const openAcceptanceCount = outgoingUser
    ? acceptanceRecords.filter((rec) =>
        isAcceptanceRecordOwnedByUser(rec, project.id, outgoingUser)
      ).length
    : 0;

  return {
    projectProgressPercent: progressPct,
    outgoingSharePercent,
    expectedBonusGross,
    proratedBonusAmount,
    openTaskCount,
    openWarrantyCount,
    openAcceptanceCount,
    totalBonusPoolAmount: summary.bonusPoolAmount,
  };
}

export interface MemberHandoverRemovalPayload {
  outgoingUserId: string;
  replacementUserId: string;
  reasonCategory: MemberRemovalReason;
  customReason?: string;
  decision: DepartedBonusDecision;
  handoverNote?: string;
}

export interface MemberHandoverRemovalResult {
  ok: boolean;
  error?: string;
  project?: Project;
  updatedAcceptanceRecords?: AcceptanceRecord[];
  record?: ProjectMemberHandoverRecord;
  summary?: string;
}

export function applyMemberRemovalAndHandover(
  project: Project,
  users: UserAccount[],
  acceptanceRecords: AcceptanceRecord[],
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: MemberHandoverRemovalPayload,
  nowIso: string = new Date().toISOString()
): MemberHandoverRemovalResult {
  if (!canRemoveAndHandoverMember(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty hoặc Người khởi tạo dự án mới có quyền loại bỏ & bàn giao nhân sự.',
    };
  }

  const outgoingUser = users.find((u) => u.id === payload.outgoingUserId);
  if (!outgoingUser) {
    return { ok: false, error: 'Không tìm thấy nhân sự cần loại bỏ.' };
  }

  const replacementUser = users.find(
    (u) => u.id === payload.replacementUserId && u.status === 'ACTIVE'
  );
  if (!replacementUser) {
    return {
      ok: false,
      error: 'Vui lòng chọn nhân sự nhận bàn giao đang hoạt động hợp lệ.',
    };
  }

  if (outgoingUser.id === replacementUser.id) {
    return {
      ok: false,
      error: 'Nhân sự nhận bàn giao không thể trùng với nhân sự đang bị loại bỏ.',
    };
  }

  const reasonDetail =
    payload.reasonCategory === 'Lý do khác'
      ? (payload.customReason ?? '').trim() || 'Lý do khác'
      : payload.reasonCategory;

  if (
    payload.reasonCategory === 'Lý do khác' &&
    !(payload.customReason ?? '').trim()
  ) {
    return {
      ok: false,
      error: 'Vui lòng nhập chi tiết lý do khi chọn "Lý do khác".',
    };
  }

  const preview = calculateMemberHandoverPreview(
    project,
    users,
    acceptanceRecords,
    outgoingUser.id
  );

  // 1. Update active team membership & leadership slots
  const teamWithoutOutgoing = project.teamMemberIds.filter(
    (id) => id !== outgoingUser.id
  );
  const nextTeamMemberIds = Array.from(
    new Set([...teamWithoutOutgoing, replacementUser.id])
  );

  let nextLeadPmId = project.leadPmId;
  if (project.leadPmId === outgoingUser.id) {
    nextLeadPmId = replacementUser.id;
  }

  let nextDirectorId = project.directorId;
  if (project.directorId === outgoingUser.id) {
    if (
      replacementUser.role === 'PROJECT_DIRECTOR' ||
      replacementUser.role === 'SUPER_ADMIN'
    ) {
      nextDirectorId = replacementUser.id;
    } else {
      const fallbackDirector = nextTeamMemberIds.find(
        (id) => users.find((u) => u.id === id)?.role === 'PROJECT_DIRECTOR'
      );
      nextDirectorId = fallbackDirector ?? null;
    }
  }

  const nextQuestSlots = (project.questSlots ?? []).map((slot) => {
    const hadOutgoing = slot.claimedUserIds.includes(outgoingUser.id);
    const cleanedClaimed = slot.claimedUserIds.filter((id) => id !== outgoingUser.id);
    const nextClaimed = hadOutgoing
      ? Array.from(new Set([...cleanedClaimed, replacementUser.id]))
      : cleanedClaimed;
    const nextInvited = slot.invitedUserIds?.filter((id) => id !== outgoingUser.id);
    return {
      ...slot,
      claimedUserIds: nextClaimed,
      invitedUserIds: nextInvited,
    };
  });

  // 2. Transfer open ScheduleTasks
  let transferredTaskCount = 0;
  const nextScheduleTasks: ScheduleTask[] = (project.scheduleTasks ?? []).map((task) => {
    if (!isScheduleTaskOwnedByUser(task, outgoingUser, project)) return task;
    transferredTaskCount += 1;
    return {
      ...task,
      assigneeUserId: replacementUser.id,
      assigneeUserName: replacementUser.name,
      assigneeRole: `${replacementUser.name} (${getRoleLabel(replacementUser.role)})`,
    };
  });

  // 3. Transfer open WarrantyIncidents
  let transferredWarrantyCount = 0;
  const nextWarrantyIncidents: WarrantyIncident[] = (
    project.warrantyIncidents ?? []
  ).map((incident) => {
    if (!isWarrantyIncidentOwnedByUser(incident, outgoingUser)) return incident;
    transferredWarrantyCount += 1;
    return {
      ...incident,
      assignedSupervisorId: replacementUser.id,
      assignedSupervisorName: replacementUser.name,
    };
  });

  // 4. Transfer open AcceptanceRecords
  let transferredAcceptanceCount = 0;
  const updatedAcceptanceRecords: AcceptanceRecord[] = [];
  acceptanceRecords.forEach((rec) => {
    if (!isAcceptanceRecordOwnedByUser(rec, project.id, outgoingUser)) return;
    transferredAcceptanceCount += 1;
    const transferTag = `[Bàn giao từ ${outgoingUser.name} → ${replacementUser.name}]`;
    const nextNote = rec.note ? `${rec.note} ${transferTag}` : transferTag;
    updatedAcceptanceRecords.push({
      ...rec,
      createdById: replacementUser.id,
      createdByName: replacementUser.name,
      note: nextNote,
    });
  });

  // 5. Transfer % bonus share from outgoing member -> incoming replacement member (keeping active shares = 100%)
  const resolved = resolveProjectBonusShares(project, users);
  const rebalanced = rebalanceBonusSharesOnMemberReplace(
    resolved.shares,
    resolved.reservePercent,
    [outgoingUser.id],
    { userId: replacementUser.id, role: replacementUser.role },
    {
      isDirectPM: project.isDirectPM || !nextDirectorId,
      incomingMemberName: replacementUser.name,
    }
  );

  const lockedBonusAmount =
    payload.decision === 'KEEP_BY_PROGRESS' ? preview.proratedBonusAmount : 0;

  const record: ProjectMemberHandoverRecord = {
    id: `mhr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    removedAt: nowIso,
    removedById: actor.id,
    removedByName: actor.name,
    removedByRole: actor.role,
    outgoingUserId: outgoingUser.id,
    outgoingUserName: outgoingUser.name,
    outgoingUserRole: outgoingUser.role,
    replacementUserId: replacementUser.id,
    replacementUserName: replacementUser.name,
    replacementUserRole: replacementUser.role,
    reasonCategory: payload.reasonCategory,
    reasonDetail,
    handoverNote: (payload.handoverNote ?? '').trim(),
    projectProgressAtRemoval: preview.projectProgressPercent,
    outgoingSharePercent: preview.outgoingSharePercent,
    expectedBonusAtRemoval: preview.expectedBonusGross,
    proratedBonusAmount: preview.proratedBonusAmount,
    decision: payload.decision,
    lockedBonusAmount,
    transferredTaskCount,
    transferredWarrantyCount,
    transferredAcceptanceCount,
  };

  const decisionText =
    payload.decision === 'KEEP_BY_PROGRESS'
      ? `Chốt thưởng theo tiến độ ${preview.projectProgressPercent}% = ${formatVND(lockedBonusAmount)}`
      : 'Chuyển giá trị thưởng về 0 ₫ (Không tính thưởng)';

  const summary = `Đã loại bỏ ${outgoingUser.name} và bàn giao sang ${replacementUser.name} (${rebalanced.transferredPercent}% quỹ thưởng active · ${decisionText}).`;

  const updatedProject: Project = {
    ...project,
    teamMemberIds: nextTeamMemberIds,
    leadPmId: nextLeadPmId,
    directorId: nextDirectorId,
    questSlots: nextQuestSlots,
    scheduleTasks: nextScheduleTasks,
    warrantyIncidents: nextWarrantyIncidents,
    customBonusShares: rebalanced.shares,
    customBonusReservePercent: rebalanced.reservePercent,
    memberHandovers: [...(project.memberHandovers ?? []), record],
    bonusShareHistory: [
      ...(project.bonusShareHistory ?? []),
      createBonusShareHistoryEntry({
        actor,
        action: 'MEMBER_HANDOVER_REMOVED',
        summary,
        reason: `${reasonDetail}${record.handoverNote ? ` · ${record.handoverNote}` : ''}`,
        sharesSnapshot: rebalanced.shares,
        reservePercent: rebalanced.reservePercent,
        timestamp: nowIso,
      }),
    ],
  };

  return {
    ok: true,
    project: updatedProject,
    updatedAcceptanceRecords,
    record,
    summary,
  };
}

export interface UpdateDepartedBonusResult {
  ok: boolean;
  error?: string;
  project?: Project;
  summary?: string;
}

/**
 * Cho phép Giám đốc / Người khởi tạo chỉnh sửa quyết định chốt thưởng (Phương án A <-> Phương án B)
 * của nhân sự đã rời dự án sau thời điểm bàn giao.
 */
export function applyUpdateDepartedMemberBonusDecision(
  project: Project,
  users: UserAccount[],
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  handoverRecordId: string,
  decision: DepartedBonusDecision,
  note?: string,
  nowIso: string = new Date().toISOString()
): UpdateDepartedBonusResult {
  if (!canRemoveAndHandoverMember(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty hoặc Người khởi tạo dự án mới có quyền điều chỉnh thưởng nhân sự đã rời dự án.',
    };
  }

  const existingHandovers = project.memberHandovers ?? [];
  const target = existingHandovers.find((h) => h.id === handoverRecordId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy bản ghi bàn giao nhân sự.' };
  }

  const nextLocked =
    decision === 'KEEP_BY_PROGRESS' ? target.proratedBonusAmount : 0;

  const updatedHandovers = existingHandovers.map((h) =>
    h.id === handoverRecordId
      ? {
          ...h,
          decision,
          lockedBonusAmount: nextLocked,
          lastDecisionUpdatedAt: nowIso,
          lastDecisionUpdatedByName: actor.name,
          lastDecisionNote: (note ?? '').trim() || undefined,
        }
      : h
  );

  const resolved = resolveProjectBonusShares(project, users);
  const summary =
    decision === 'KEEP_BY_PROGRESS'
      ? `Cập nhật thưởng bàn giao cho ${target.outgoingUserName}: Giữ ${formatVND(nextLocked)} theo mốc tiến độ ${target.projectProgressAtRemoval}%.`
      : `Cập nhật thưởng bàn giao cho ${target.outgoingUserName}: Chuyển giá trị thưởng về 0 ₫ (100% quỹ chia cho đội ngũ đang tham gia).`;

  const updatedProject: Project = {
    ...project,
    memberHandovers: updatedHandovers,
    bonusShareHistory: [
      ...(project.bonusShareHistory ?? []),
      createBonusShareHistoryEntry({
        actor,
        action: 'DEPARTED_BONUS_UPDATED',
        summary,
        reason: (note ?? '').trim() || undefined,
        sharesSnapshot: resolved.shares,
        reservePercent: resolved.reservePercent,
        timestamp: nowIso,
      }),
    ],
  };

  return {
    ok: true,
    project: updatedProject,
    summary,
  };
}
