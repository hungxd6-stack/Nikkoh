import {
  Project,
  ProjectBonusShareItem,
  QuestRoleSlot,
  RoleId,
  UserAccount,
} from '../types/nikkoh';

const RAW_USER_ID_PATTERN = /^u-[a-z0-9_-]{4,}$/i;

function roundTenth(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

export function isRawGhostIdLabel(value: string | null | undefined): boolean {
  if (!value) return false;
  return RAW_USER_ID_PATTERN.test(value.trim());
}

/**
 * Xây dựng bản đồ nhân sự đang hoạt động (ACTIVE).
 * Tuyệt đối loại bỏ các tài khoản đã bị xóa, đã nghỉ việc (ARCHIVED) hoặc chưa kích hoạt.
 */
export function getActiveUserMap(users: UserAccount[]): Map<string, UserAccount> {
  const map = new Map<string, UserAccount>();
  for (const u of users) {
    if (u && u.id && u.status === 'ACTIVE') {
      map.set(u.id, u);
    }
  }
  return map;
}

/**
 * Tập hợp ID các nhân sự THỰC TẾ đã tham gia dự án theo đúng 1 trong 2 điều kiện:
 * 1) Được Giám đốc / GĐDA / PM chỉ định trực tiếp vào dự án (directorId, leadPmId, teamMemberIds).
 * 2) Tự bấm nút "Nhận việc" trên Quest Board của chính dự án đó (questSlots[].claimedUserIds).
 *
 * KHÔNG bao giờ tự động thêm các nhân sự khác cùng vai trò hoặc các lời mời chưa xác nhận.
 */
export function getVerifiedProjectMemberIds(
  project: Pick<
    Project,
    'directorId' | 'isDirectPM' | 'leadPmId' | 'teamMemberIds' | 'questSlots'
  >,
  users: UserAccount[]
): Set<string> {
  const activeMap = getActiveUserMap(users);
  const memberIds = new Set<string>();

  if (project.directorId && !project.isDirectPM && activeMap.has(project.directorId)) {
    memberIds.add(project.directorId);
  }
  if (project.leadPmId && activeMap.has(project.leadPmId)) {
    memberIds.add(project.leadPmId);
  }
  for (const id of project.teamMemberIds ?? []) {
    if (id && activeMap.has(id)) {
      memberIds.add(id);
    }
  }
  for (const slot of project.questSlots ?? []) {
    for (const id of slot.claimedUserIds ?? []) {
      if (id && activeMap.has(id)) {
        memberIds.add(id);
      }
    }
  }

  return memberIds;
}

/**
 * Kiểm tra dự án đã bước vào giai đoạn thực thi hoặc hoàn thành (không còn ở trạng thái chờ duyệt/mở Quest tạo mới).
 */
export function isProjectInExecutionOrCompleted(
  project: Pick<Project, 'stage' | 'handoverAccepted'>
): boolean {
  return (
    project.stage === 'IN_EXECUTION' ||
    project.stage === 'COMPLETED' ||
    Boolean(project.handoverAccepted)
  );
}

/**
 * Tập ID được phép xuất hiện trong bảng chia thưởng:
 * - Dự án đang thực hiện / đã hoàn thành: BẮT BUỘC phải là nhân sự ACTIVE thuộc đội ngũ thực tế
 *   (`directorId`, `leadPmId`, `teamMemberIds`, `questSlots[].claimedUserIds`).
 * - Dự án đang chờ duyệt / đang mở Quest Board lúc khởi tạo: chấp nhận thêm `invitedUserIds`
 *   đã được Giám đốc / GĐDA tích chọn đích danh lúc tạo dự án (và vẫn phải ACTIVE).
 */
export function getEligibleBonusMemberIds(
  project: Pick<
    Project,
    'stage' | 'handoverAccepted' | 'directorId' | 'isDirectPM' | 'leadPmId' | 'teamMemberIds' | 'questSlots'
  >,
  users: UserAccount[]
): Set<string> {
  const activeMap = getActiveUserMap(users);
  const eligible = getVerifiedProjectMemberIds(project, users);

  if (!isProjectInExecutionOrCompleted(project)) {
    for (const slot of project.questSlots ?? []) {
      for (const id of slot.invitedUserIds ?? []) {
        if (id && activeMap.has(id)) {
          eligible.add(id);
        }
      }
    }
  }

  return eligible;
}

function normalizeFilteredSharesToTarget(
  shares: ProjectBonusShareItem[],
  targetTotal: number
): ProjectBonusShareItem[] {
  if (shares.length === 0) return [];
  const targetTenths = Math.max(0, Math.round(targetTotal * 10));
  const rawSum = shares.reduce((s, item) => s + Math.max(0, Number(item.sharePercent) || 0), 0);

  const scaledTenths =
    rawSum > 0
      ? shares.map((item) =>
          Math.round((Math.max(0, Number(item.sharePercent) || 0) / rawSum) * targetTenths)
        )
      : shares.map(() => Math.floor(targetTenths / shares.length));

  let delta = targetTenths - scaledTenths.reduce((s, v) => s + v, 0);
  if (delta !== 0) {
    let anchorIdx = 0;
    for (let i = 1; i < shares.length; i += 1) {
      if (scaledTenths[i] > scaledTenths[anchorIdx]) {
        anchorIdx = i;
      }
    }
    scaledTenths[anchorIdx] = Math.max(0, scaledTenths[anchorIdx] + delta);
    delta = targetTenths - scaledTenths.reduce((s, v) => s + v, 0);
    for (let i = 0; i < scaledTenths.length && delta !== 0; i += 1) {
      const next = Math.max(0, scaledTenths[i] + delta);
      delta -= next - scaledTenths[i];
      scaledTenths[i] = next;
    }
  }

  return shares.map((item, idx) => ({
    ...item,
    sharePercent: roundTenth(scaledTenths[idx] / 10),
  }));
}

export interface SanitizeBonusSharesResult {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  removedUserIds: string[];
  changed: boolean;
}

/**
 * Làm sạch danh sách `customBonusShares`:
 * - Loại bỏ ngay lập tức mọi `userId` không tồn tại trong danh sách nhân sự ACTIVE (ví dụ ID rác `u-1796209907379`).
 * - Nếu truyền `allowedUserIds`, loại bỏ luôn nhân sự không thuộc đội ngũ thực tế của dự án.
 * - Đồng bộ lại `role` theo tài khoản nhân sự hiện tại nếu cần và tự cân đối lại tổng tỷ lệ về 100.0%
 *   khi có phần tử rác bị gỡ bỏ.
 */
export function sanitizeBonusShareItems(
  rawShares: ProjectBonusShareItem[] | undefined,
  rawReservePercent: number | undefined,
  users: UserAccount[],
  allowedUserIds?: Set<string>
): SanitizeBonusSharesResult {
  const safeReserve = roundTenth(Math.max(0, Number(rawReservePercent) || 0));
  if (!Array.isArray(rawShares) || rawShares.length === 0) {
    return {
      shares: [],
      reservePercent: safeReserve,
      removedUserIds: [],
      changed: false,
    };
  }

  if (users.length === 0) {
    return {
      shares: rawShares.map((s) => ({ ...s })),
      reservePercent: safeReserve,
      removedUserIds: [],
      changed: false,
    };
  }

  const activeMap = getActiveUserMap(users);
  const seen = new Set<string>();
  const kept: ProjectBonusShareItem[] = [];
  const removedUserIds: string[] = [];
  let changed = false;

  for (const item of rawShares) {
    const uid = item?.userId?.trim();
    if (!uid || seen.has(uid)) {
      if (uid) removedUserIds.push(uid);
      changed = true;
      continue;
    }

    const activeUser = activeMap.get(uid);
    if (!activeUser) {
      removedUserIds.push(uid);
      changed = true;
      continue;
    }

    if (allowedUserIds && allowedUserIds.size > 0 && !allowedUserIds.has(uid)) {
      removedUserIds.push(uid);
      changed = true;
      continue;
    }

    seen.add(uid);
    const nextRole: RoleId = activeUser.role || item.role;
    if (nextRole !== item.role) {
      changed = true;
    }
    kept.push({
      ...item,
      userId: uid,
      role: nextRole,
      sharePercent: roundTenth(Math.max(0, Number(item.sharePercent) || 0)),
    });
  }

  if (kept.length === 0) {
    return {
      shares: [],
      reservePercent: 0,
      removedUserIds,
      changed: changed || rawShares.length > 0 || safeReserve !== 0,
    };
  }

  if (changed) {
    const clampedReserve = Math.min(99, safeReserve);
    const targetForMembers = roundTenth(100 - clampedReserve);
    const normalized = normalizeFilteredSharesToTarget(kept, targetForMembers);
    return {
      shares: normalized,
      reservePercent: clampedReserve,
      removedUserIds,
      changed: true,
    };
  }

  return {
    shares: kept,
    reservePercent: safeReserve,
    removedUserIds: [],
    changed: false,
  };
}

export interface SanitizeProjectTeamResult {
  project: Project;
  changed: boolean;
  removedGhostIds: string[];
}

function arrayEquals(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Làm sạch toàn diện nhân sự rác / đã bị xóa (ví dụ `u-1796209907379`) khỏi một dự án:
 * - `teamMemberIds`, `directorId`, `leadPmId`
 * - `questSlots[].claimedUserIds` và `questSlots[].invitedUserIds`
 * - `customBonusShares` (gỡ ID không tồn tại / không thuộc đội ngũ thực tế & chuẩn hóa lại tổng 100%)
 * - `bonusSettlement` (gỡ các dòng ID rác nếu chưa chi thưởng hoặc bị lỗi hiển thị mã `u-...`)
 */
export function sanitizeProjectTeamAndBonus(
  project: Project,
  users: UserAccount[]
): SanitizeProjectTeamResult {
  if (!Array.isArray(users) || users.length === 0) {
    return { project, changed: false, removedGhostIds: [] };
  }

  const activeMap = getActiveUserMap(users);
  const allUserIds = new Set(users.map((u) => u.id));
  const removedSet = new Set<string>();
  let changed = false;

  // 1. Làm sạch teamMemberIds
  const rawTeam = Array.isArray(project.teamMemberIds) ? project.teamMemberIds : [];
  const cleanedTeam: string[] = [];
  const seenTeam = new Set<string>();
  for (const uid of rawTeam) {
    if (!uid) {
      changed = true;
      continue;
    }
    if (!activeMap.has(uid)) {
      removedSet.add(uid);
      changed = true;
      continue;
    }
    if (!seenTeam.has(uid)) {
      seenTeam.add(uid);
      cleanedTeam.push(uid);
    } else {
      changed = true;
    }
  }
  if (!arrayEquals(rawTeam, cleanedTeam)) {
    changed = true;
  }

  // 2. Làm sạch directorId & leadPmId
  let cleanedDirectorId = project.directorId ?? null;
  if (cleanedDirectorId && !activeMap.has(cleanedDirectorId)) {
    removedSet.add(cleanedDirectorId);
    cleanedDirectorId = null;
    changed = true;
  }

  let cleanedLeadPmId = project.leadPmId ?? null;
  if (cleanedLeadPmId && !activeMap.has(cleanedLeadPmId)) {
    removedSet.add(cleanedLeadPmId);
    const fallbackPm = cleanedTeam.find((id) => activeMap.get(id)?.role === 'PM') ?? null;
    cleanedLeadPmId = fallbackPm;
    changed = true;
  }

  // 3. Làm sạch questSlots
  const rawSlots = Array.isArray(project.questSlots) ? project.questSlots : [];
  const cleanedSlots: QuestRoleSlot[] = rawSlots.map((slot) => {
    const rawClaimed = Array.isArray(slot.claimedUserIds) ? slot.claimedUserIds : [];
    const nextClaimed: string[] = [];
    const seenClaimed = new Set<string>();
    for (const uid of rawClaimed) {
      if (!uid || !activeMap.has(uid)) {
        if (uid) removedSet.add(uid);
        changed = true;
        continue;
      }
      if (!seenClaimed.has(uid)) {
        seenClaimed.add(uid);
        nextClaimed.push(uid);
      } else {
        changed = true;
      }
    }

    let nextInvited = slot.invitedUserIds;
    if (Array.isArray(slot.invitedUserIds)) {
      const filteredInvited: string[] = [];
      const seenInvited = new Set<string>();
      for (const uid of slot.invitedUserIds) {
        if (!uid || !activeMap.has(uid)) {
          if (uid) removedSet.add(uid);
          changed = true;
          continue;
        }
        if (!seenInvited.has(uid)) {
          seenInvited.add(uid);
          filteredInvited.push(uid);
        } else {
          changed = true;
        }
      }
      if (!arrayEquals(slot.invitedUserIds, filteredInvited)) {
        changed = true;
      }
      nextInvited = filteredInvited.length > 0 ? filteredInvited : undefined;
    }

    if (!arrayEquals(rawClaimed, nextClaimed)) {
      changed = true;
    }

    return {
      ...slot,
      claimedUserIds: nextClaimed,
      invitedUserIds: nextInvited,
    };
  });

  // 4. Làm sạch customBonusShares đối chiếu nhân sự ACTIVE và đội ngũ thực tế
  const prelimProject: Project = {
    ...project,
    directorId: cleanedDirectorId,
    leadPmId: cleanedLeadPmId,
    teamMemberIds: cleanedTeam,
    questSlots: cleanedSlots,
  };

  const eligibleBonusIds = getEligibleBonusMemberIds(prelimProject, users);
  let nextCustomBonusShares = project.customBonusShares;
  let nextCustomReserve = project.customBonusReservePercent;

  if (Array.isArray(project.customBonusShares) && project.customBonusShares.length > 0) {
    const sanitizedShares = sanitizeBonusShareItems(
      project.customBonusShares,
      project.customBonusReservePercent,
      users,
      eligibleBonusIds.size > 0 ? eligibleBonusIds : undefined
    );
    if (sanitizedShares.changed) {
      changed = true;
      for (const id of sanitizedShares.removedUserIds) {
        removedSet.add(id);
      }
      if (sanitizedShares.shares.length > 0) {
        nextCustomBonusShares = sanitizedShares.shares;
        nextCustomReserve = sanitizedShares.reservePercent;
      } else {
        nextCustomBonusShares = undefined;
        nextCustomReserve = undefined;
      }
    }
  }

  // 5. Làm sạch bonusSettlement nếu còn chứa dòng ID rác
  let nextBonusSettlement = project.bonusSettlement;
  if (nextBonusSettlement && Array.isArray(nextBonusSettlement.rows)) {
    const hasGhostInSettlement = nextBonusSettlement.rows.some((row) => {
      if (row.isDeparted) return false;
      if (row.slotKey === 'RESERVE') return false;
      if (row.userId && !activeMap.has(row.userId)) {
        // Nếu đã PAID và vẫn còn trong bảng users (nhân sự nghỉ việc sau khi chi thưởng) thì giữ nguyên lịch sử
        if (nextBonusSettlement!.status === 'PAID' && allUserIds.has(row.userId)) {
          return false;
        }
        return true;
      }
      if (isRawGhostIdLabel(row.userName)) return true;
      return false;
    });

    if (hasGhostInSettlement) {
      changed = true;
      for (const row of nextBonusSettlement.rows) {
        if (!row.isDeparted && row.userId && !activeMap.has(row.userId)) {
          removedSet.add(row.userId);
        }
      }
      if (nextBonusSettlement.status !== 'PAID') {
        // Xóa snapshot bẩn để hệ thống tự tính lại chính xác theo đội ngũ sạch
        nextBonusSettlement = undefined;
      } else {
        const cleanedRows = nextBonusSettlement.rows.filter((row) => {
          if (row.isDeparted || row.slotKey === 'RESERVE') return true;
          if (isRawGhostIdLabel(row.userName)) return false;
          if (row.userId && !allUserIds.has(row.userId)) return false;
          return true;
        });
        const totalNetPayable = cleanedRows.reduce((s, r) => s + (Number(r.netBonus) || 0), 0);
        nextBonusSettlement = {
          ...nextBonusSettlement,
          rows: cleanedRows,
          totalNetPayable: Math.round(totalNetPayable),
        };
      }
    }
  }

  if (!changed) {
    return { project, changed: false, removedGhostIds: [] };
  }

  return {
    project: {
      ...prelimProject,
      customBonusShares: nextCustomBonusShares,
      customBonusReservePercent: nextCustomReserve,
      bonusSettlement: nextBonusSettlement,
    },
    changed: true,
    removedGhostIds: Array.from(removedSet),
  };
}
