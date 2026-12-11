import {
  BonusShareHistoryAction,
  BonusShareHistoryItem,
  Project,
  ProjectBonusShareItem,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import {
  getActiveUserMap,
  getEligibleBonusMemberIds,
  getVerifiedProjectMemberIds,
  sanitizeBonusShareItems,
} from './projectTeamSanitizer';

export interface BonusMemberInput {
  userId: string;
  role: RoleId;
}

export interface SuggestedBonusShareResult {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  notes: string[];
}

export interface BonusShareValidationResult {
  total: number;
  isValid: boolean;
  diff: number;
}

export interface RebalanceAddResult {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  suggestedShareForNewMember: number;
  summary: string;
}

export interface RebalanceRemoveResult {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  redistributedPercent: number;
  summary: string;
}

export interface RebalanceReplaceResult {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  transferredPercent: number;
  summary: string;
}

const ROLE_ORDER: RoleId[] = [
  'PROJECT_DIRECTOR',
  'PM',
  'SITE_SUPERVISOR',
  'QS',
  'ACCOUNTANT',
  'ADMIN',
  'PURCHASING',
  'DESIGN_MARKETING',
  'SUPER_ADMIN',
];

const NON_STANDARD_ROLE_TARGETS: Partial<Record<RoleId, number>> = {
  PURCHASING: 8,
  DESIGN_MARKETING: 7,
  SUPER_ADMIN: 10,
};

export function roundToTenth(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function sortMembersByRole(members: BonusMemberInput[]): BonusMemberInput[] {
  const seen = new Set<string>();
  const unique: BonusMemberInput[] = [];
  for (const m of members) {
    if (!m.userId || seen.has(m.userId)) continue;
    seen.add(m.userId);
    unique.push(m);
  }
  return unique.sort((a, b) => {
    const idxA = ROLE_ORDER.indexOf(a.role);
    const idxB = ROLE_ORDER.indexOf(b.role);
    if (idxA !== idxB) return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    return a.userId.localeCompare(b.userId);
  });
}

/**
 * Normalize raw positive weights to sum to `targetTotal` with 1-decimal precision (tenths).
 * Any +/-0.1 rounding delta is absorbed by the largest weight (preferring PM or PROJECT_DIRECTOR on ties).
 */
function normalizeToTargetTenths(
  items: Array<{ userId: string; role: RoleId; raw: number; note?: string }>,
  targetTotal: number
): ProjectBonusShareItem[] {
  if (items.length === 0) return [];
  const targetTenths = Math.max(0, Math.round(targetTotal * 10));
  const rawSum = items.reduce((sum, item) => sum + Math.max(0, item.raw), 0);

  const scaledTenths =
    rawSum > 0
      ? items.map((item) => Math.round((Math.max(0, item.raw) / rawSum) * targetTenths))
      : items.map(() => Math.floor(targetTenths / items.length));

  const currentSum = scaledTenths.reduce((sum, v) => sum + v, 0);
  let delta = targetTenths - currentSum;

  if (delta !== 0 && items.length > 0) {
    // Pick anchor index: highest raw weight, breaking ties in favor of PM / PROJECT_DIRECTOR
    let anchorIdx = 0;
    for (let i = 1; i < items.length; i += 1) {
      if (scaledTenths[i] > scaledTenths[anchorIdx]) {
        anchorIdx = i;
      } else if (scaledTenths[i] === scaledTenths[anchorIdx]) {
        const prioI = items[i].role === 'PM' ? 2 : items[i].role === 'PROJECT_DIRECTOR' ? 1 : 0;
        const prioA =
          items[anchorIdx].role === 'PM'
            ? 2
            : items[anchorIdx].role === 'PROJECT_DIRECTOR'
              ? 1
              : 0;
        if (prioI > prioA) anchorIdx = i;
      }
    }
    scaledTenths[anchorIdx] = Math.max(0, scaledTenths[anchorIdx] + delta);
    delta = targetTenths - scaledTenths.reduce((sum, v) => sum + v, 0);
    // Distribute any remaining tenths safely if anchor hit 0
    for (let i = 0; i < scaledTenths.length && delta !== 0; i += 1) {
      const next = Math.max(0, scaledTenths[i] + delta);
      delta -= next - scaledTenths[i];
      scaledTenths[i] = next;
    }
  }

  return items.map((item, idx) => ({
    userId: item.userId,
    role: item.role,
    sharePercent: roundToTenth(scaledTenths[idx] / 10),
    ...(item.note ? { note: item.note } : {}),
  }));
}

/**
 * Smart bonus share suggestion engine:
 * - Zero blank slots: ONLY includes actually selected members.
 * - Case 1 (has GĐDA): GĐDA 35%, PM 25%, Giám sát 15%, QS 10%, Kế toán/Admin 10%, Dự phòng 5%.
 * - Case 2 (Direct PM): PM 40%, Giám sát 25%, QS 25%, Kế toán/Admin 10%, Dự phòng 0%.
 * - Role consolidation (Kiêm nhiệm):
 *   + Missing Giám sát -> add Giám sát's base share to PM.
 *   + Missing QS -> add QS's base share to PM (or Kế toán/Admin if PM missing).
 *   + Multiple people in the same role -> split that role's share evenly.
 * - Non-standard roles (Purchasing ~8%, Thiết kế/MKT ~7%):
 *   + Draw from the 5% Reserve first, then scale remaining standard shares cleanly so Total = 100.0%.
 */
export function computeSuggestedBonusShares(
  membersInput: BonusMemberInput[],
  options: { isDirectPM: boolean }
): SuggestedBonusShareResult {
  const members = sortMembersByRole(membersInput);
  if (members.length === 0) {
    return { shares: [], reservePercent: 0, notes: [] };
  }

  const byRole = (role: RoleId) => members.filter((m) => m.role === role);
  const gddas = byRole('PROJECT_DIRECTOR');
  const pms = byRole('PM');
  const supervisors = byRole('SITE_SUPERVISOR');
  const qss = byRole('QS');
  const ktAdmins = members.filter((m) => m.role === 'ACCOUNTANT' || m.role === 'ADMIN');
  const purchasings = byRole('PURCHASING');
  const designs = byRole('DESIGN_MARKETING');
  const others = members.filter((m) => m.role === 'SUPER_ADMIN');

  const isDirectPM = options.isDirectPM || gddas.length === 0;
  const notes: string[] = [];

  // Base role-group pools
  let gddaPool = isDirectPM ? 0 : 35;
  let pmPool = isDirectPM ? 40 : 25;
  let gsPool = isDirectPM ? 25 : 15;
  let qsPool = isDirectPM ? 25 : 10;
  let ktAdminPool = 10;
  let baseReserve = isDirectPM ? 0 : 5;

  // Consolidation (Kiêm nhiệm) for missing standard roles
  const pmConsolidationTags: string[] = [];
  if (supervisors.length === 0) {
    if (pms.length > 0) {
      pmPool += gsPool;
      pmConsolidationTags.push('kiêm Giám sát');
      notes.push(`Không chọn Giám sát: cộng dồn ${gsPool}% vào PM.`);
    }
    gsPool = 0;
  }

  if (qss.length === 0) {
    if (pms.length > 0) {
      pmPool += qsPool;
      pmConsolidationTags.push('kiêm QS');
      notes.push(`Không chọn QS: cộng dồn ${qsPool}% vào PM.`);
    } else if (ktAdmins.length > 0) {
      ktAdminPool += qsPool;
      notes.push(`Không chọn QS/PM: cộng dồn ${qsPool}% vào Kế toán/Admin.`);
    }
    qsPool = 0;
  }

  if (ktAdmins.length === 0) {
    if (pms.length > 0) {
      pmPool += ktAdminPool;
      pmConsolidationTags.push('kiêm KT/Admin');
    } else if (gddas.length > 0) {
      gddaPool += ktAdminPool;
    }
    ktAdminPool = 0;
  }

  if (pms.length === 0) {
    pmPool = 0;
  }
  if (gddas.length === 0) {
    gddaPool = 0;
  }

  // Non-standard roles
  const nonStandardEntries: Array<{ userId: string; role: RoleId; raw: number; note?: string }> = [];
  let nonStdTargetTotal = 0;

  if (purchasings.length > 0) {
    const target = NON_STANDARD_ROLE_TARGETS.PURCHASING ?? 8;
    nonStdTargetTotal += target;
    const perPerson = target / purchasings.length;
    purchasings.forEach((m) => {
      nonStandardEntries.push({
        userId: m.userId,
        role: m.role,
        raw: perPerson,
        note: 'Vị trí bổ sung (trích từ Quỹ dự phòng & cân đối)',
      });
    });
  }

  if (designs.length > 0) {
    const target = NON_STANDARD_ROLE_TARGETS.DESIGN_MARKETING ?? 7;
    nonStdTargetTotal += target;
    const perPerson = target / designs.length;
    designs.forEach((m) => {
      nonStandardEntries.push({
        userId: m.userId,
        role: m.role,
        raw: perPerson,
        note: 'Vị trí bổ sung (trích từ Quỹ dự phòng & cân đối)',
      });
    });
  }

  if (others.length > 0) {
    const target = NON_STANDARD_ROLE_TARGETS.SUPER_ADMIN ?? 10;
    nonStdTargetTotal += target;
    const perPerson = target / others.length;
    others.forEach((m) => {
      nonStandardEntries.push({
        userId: m.userId,
        role: m.role,
        raw: perPerson,
      });
    });
  }

  // Standard role member raw entries
  const standardEntries: Array<{ userId: string; role: RoleId; raw: number; note?: string }> = [];
  if (gddas.length > 0 && gddaPool > 0) {
    const each = gddaPool / gddas.length;
    gddas.forEach((m) => standardEntries.push({ userId: m.userId, role: m.role, raw: each }));
  }
  if (pms.length > 0 && pmPool > 0) {
    const each = pmPool / pms.length;
    const note =
      pmConsolidationTags.length > 0 ? `Kiêm nhiệm (${pmConsolidationTags.join(', ')})` : undefined;
    pms.forEach((m) => standardEntries.push({ userId: m.userId, role: m.role, raw: each, note }));
  }
  if (supervisors.length > 0 && gsPool > 0) {
    const each = gsPool / supervisors.length;
    supervisors.forEach((m) => standardEntries.push({ userId: m.userId, role: m.role, raw: each }));
  }
  if (qss.length > 0 && qsPool > 0) {
    const each = qsPool / qss.length;
    qss.forEach((m) => standardEntries.push({ userId: m.userId, role: m.role, raw: each }));
  }
  if (ktAdmins.length > 0 && ktAdminPool > 0) {
    const each = ktAdminPool / ktAdmins.length;
    ktAdmins.forEach((m) => standardEntries.push({ userId: m.userId, role: m.role, raw: each }));
  }

  // Draw from Reserve first when non-standard roles exist
  let reservePercent = baseReserve;
  if (nonStandardEntries.length > 0) {
    const drawnFromReserve = Math.min(reservePercent, nonStdTargetTotal);
    reservePercent = roundToTenth(reservePercent - drawnFromReserve);
    if (drawnFromReserve > 0) {
      notes.push(
        `Trích ${drawnFromReserve}% từ Quỹ dự phòng để phân bổ cho vị trí bổ sung và chuẩn hóa tổng 100%.`
      );
    }
  }

  // If no standard roles at all (only non-standard members selected), normalize non-standard directly to 100%
  if (standardEntries.length === 0) {
    const shares = normalizeToTargetTenths(nonStandardEntries, 100);
    return { shares, reservePercent: 0, notes };
  }

  // Combine standard + non-standard while keeping non-standard close to their suggested ~8% / ~7%
  const targetForMembers = roundToTenth(100 - reservePercent);

  if (nonStandardEntries.length === 0) {
    const shares = normalizeToTargetTenths(standardEntries, targetForMembers);
    return { shares, reservePercent, notes };
  }

  // Keep non-standard entries at their target share (capped at 50% total if somehow huge)
  const effectiveNonStdTotal = Math.min(nonStdTargetTotal, targetForMembers * 0.5);
  const targetForStandard = roundToTenth(targetForMembers - effectiveNonStdTotal);

  const stdRawSum = standardEntries.reduce((s, e) => s + e.raw, 0);
  const nonStdRawSum = nonStandardEntries.reduce((s, e) => s + e.raw, 0);

  const combined = [
    ...standardEntries.map((e) => ({
      ...e,
      raw: stdRawSum > 0 ? (e.raw / stdRawSum) * targetForStandard : targetForStandard / standardEntries.length,
    })),
    ...nonStandardEntries.map((e) => ({
      ...e,
      raw: nonStdRawSum > 0 ? (e.raw / nonStdRawSum) * effectiveNonStdTotal : effectiveNonStdTotal / nonStandardEntries.length,
    })),
  ];

  // Keep canonical role ordering
  const orderMap = new Map(members.map((m, i) => [m.userId, i]));
  combined.sort((a, b) => (orderMap.get(a.userId) ?? 999) - (orderMap.get(b.userId) ?? 999));

  const shares = normalizeToTargetTenths(combined, targetForMembers);
  return { shares, reservePercent, notes };
}

export function validateBonusSharesTotal(
  shares: ProjectBonusShareItem[],
  reservePercent: number = 0
): BonusShareValidationResult {
  const tenthsSum =
    shares.reduce((sum, item) => sum + Math.round((Number(item.sharePercent) || 0) * 10), 0) +
    Math.round((Number(reservePercent) || 0) * 10);
  const total = roundToTenth(tenthsSum / 10);
  const diff = roundToTenth(total - 100);
  return {
    total,
    isValid: tenthsSum === 1000,
    diff,
  };
}

/**
 * Resolve effective bonus shares for any project (custom or derived from real active team members).
 * - Tuyệt đối lọc bỏ mọi userId không tồn tại trong danh sách nhân sự ACTIVE (ví dụ ID rác u-...).
 * - Không bao giờ tự động thêm nhân sự cùng vai trò hoặc lời mời chưa bấm "Nhận việc".
 */
export function resolveProjectBonusShares(
  project: Project,
  users: UserAccount[]
): { shares: ProjectBonusShareItem[]; reservePercent: number; isCustom: boolean } {
  const activeMap = getActiveUserMap(users);
  const eligibleIds = getEligibleBonusMemberIds(project, users);

  if (project.customBonusShares && project.customBonusShares.length > 0) {
    const sanitized = sanitizeBonusShareItems(
      project.customBonusShares,
      project.customBonusReservePercent,
      users,
      eligibleIds.size > 0 ? eligibleIds : undefined
    );
    if (sanitized.shares.length > 0) {
      return {
        shares: sanitized.shares,
        reservePercent: sanitized.reservePercent,
        isCustom: true,
      };
    }
  }

  // Chỉ lấy nhân sự ACTIVE thực tế thuộc đội ngũ dự án (chỉ định trực tiếp hoặc tự bấm Nhận việc)
  const memberIds = getVerifiedProjectMemberIds(project, users);

  const members: BonusMemberInput[] = [];
  memberIds.forEach((id) => {
    const u = activeMap.get(id);
    if (u) {
      members.push({ userId: u.id, role: u.role });
    }
  });

  const suggested = computeSuggestedBonusShares(members, {
    isDirectPM: project.isDirectPM || !project.directorId,
  });

  return {
    shares: suggested.shares,
    reservePercent: suggested.reservePercent,
    isCustom: false,
  };
}

/**
 * Auto-rebalance bonus shares when a new member is added to a running project.
 * - If same role already exists in shares: split that role's existing pool evenly (preserving everyone else's %).
 * - Otherwise: compute smart suggested % for the new member, draw from Reserve first, then scale existing shares proportionally.
 */
export function rebalanceBonusSharesOnMemberAdd(
  currentShares: ProjectBonusShareItem[],
  currentReserve: number,
  newMember: BonusMemberInput,
  options: { isDirectPM: boolean; newMemberName?: string }
): RebalanceAddResult {
  const existing = currentShares.find((s) => s.userId === newMember.userId);
  if (existing) {
    return {
      shares: currentShares.map((s) => ({ ...s })),
      reservePercent: roundToTenth(currentReserve),
      suggestedShareForNewMember: existing.sharePercent,
      summary: `${options.newMemberName ?? newMember.userId} đã có trong bảng chia thưởng (${existing.sharePercent}%).`,
    };
  }

  if (currentShares.length === 0) {
    const fresh = computeSuggestedBonusShares([newMember], options);
    const pct = fresh.shares[0]?.sharePercent ?? 100;
    return {
      shares: fresh.shares,
      reservePercent: fresh.reservePercent,
      suggestedShareForNewMember: pct,
      summary: `Khởi tạo tỷ lệ thưởng ${pct}% cho ${options.newMemberName ?? newMember.userId}.`,
    };
  }

  const sameRoleShares = currentShares.filter((s) => s.role === newMember.role);
  if (sameRoleShares.length > 0) {
    const roleTotalTenths = sameRoleShares.reduce(
      (sum, s) => sum + Math.round(s.sharePercent * 10),
      0
    );
    if (roleTotalTenths > 0) {
      const count = sameRoleShares.length + 1;
      const baseEach = Math.floor(roleTotalTenths / count);
      let rem = roleTotalTenths - baseEach * count;

      const updated: ProjectBonusShareItem[] = currentShares.map((s) => {
        if (s.role !== newMember.role) return { ...s };
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        return { ...s, sharePercent: roundToTenth((baseEach + extra) / 10) };
      });
      const newPct = roundToTenth((baseEach + rem) / 10);
      updated.push({
        userId: newMember.userId,
        role: newMember.role,
        sharePercent: newPct,
        note: 'Bổ sung nhân sự thực tế cùng vị trí',
      });

      const orderMap = new Map(
        sortMembersByRole(updated.map((u) => ({ userId: u.userId, role: u.role }))).map(
          (m, idx) => [m.userId, idx]
        )
      );
      updated.sort((a, b) => (orderMap.get(a.userId) ?? 999) - (orderMap.get(b.userId) ?? 999));

      return {
        shares: updated,
        reservePercent: roundToTenth(currentReserve),
        suggestedShareForNewMember: newPct,
        summary: `Đề xuất ${newPct}% cho ${options.newMemberName ?? newMember.userId} (cân đối giữa nhân sự thực tế cùng vị trí, tổng giữ 100%).`,
      };
    }
  }

  // New role entering the project: ask suggestion engine for its fair share in the new composition
  const combinedMembers: BonusMemberInput[] = [
    ...currentShares.map((s) => ({ userId: s.userId, role: s.role })),
    newMember,
  ];
  const ideal = computeSuggestedBonusShares(combinedMembers, options);
  const idealForNew = ideal.shares.find((s) => s.userId === newMember.userId)?.sharePercent ?? 8;
  const targetNewPct = roundToTenth(Math.min(45, Math.max(2, idealForNew)));

  // Draw from reserve first
  const reserveAvail = roundToTenth(Math.max(0, currentReserve));
  const drawnFromReserve = Math.min(reserveAvail, targetNewPct);
  const nextReserve = roundToTenth(reserveAvail - drawnFromReserve);
  const targetRemainingExisting = roundToTenth(100 - nextReserve - targetNewPct);

  const scaledExisting = normalizeToTargetTenths(
    currentShares.map((s) => ({
      userId: s.userId,
      role: s.role,
      raw: Math.max(0.1, s.sharePercent),
      note: s.note,
    })),
    targetRemainingExisting
  );

  const combinedShares: ProjectBonusShareItem[] = [
    ...scaledExisting,
    {
      userId: newMember.userId,
      role: newMember.role,
      sharePercent: targetNewPct,
      note: 'Tự động đề xuất khi bổ sung vào dự án',
    },
  ];

  // Guarantee exact 100.0%
  const orderMap = new Map(
    sortMembersByRole(combinedShares.map((u) => ({ userId: u.userId, role: u.role }))).map(
      (m, idx) => [m.userId, idx]
    )
  );
  combinedShares.sort((a, b) => (orderMap.get(a.userId) ?? 999) - (orderMap.get(b.userId) ?? 999));

  const check = validateBonusSharesTotal(combinedShares, nextReserve);
  if (!check.isValid) {
    const fixed = normalizeToTargetTenths(
      combinedShares.map((s) => ({ userId: s.userId, role: s.role, raw: s.sharePercent, note: s.note })),
      roundToTenth(100 - nextReserve)
    );
    const actualNew = fixed.find((s) => s.userId === newMember.userId)?.sharePercent ?? targetNewPct;
    return {
      shares: fixed,
      reservePercent: nextReserve,
      suggestedShareForNewMember: actualNew,
      summary: `Tự động đề xuất ${actualNew}% cho ${options.newMemberName ?? newMember.userId} (cân đối lại tổng 100%).`,
    };
  }

  return {
    shares: combinedShares,
    reservePercent: nextReserve,
    suggestedShareForNewMember: targetNewPct,
    summary: `Tự động đề xuất ${targetNewPct}% cho ${options.newMemberName ?? newMember.userId}${
      drawnFromReserve > 0 ? ` (trích ${drawnFromReserve}% từ Quỹ dự phòng)` : ''
    }, tổng giữ nguyên 100%.`,
  };
}

/**
 * Auto-rebalance bonus shares when a member is removed from a running project.
 * - Immediately removes the member from the table.
 * - Redistributes their % to: (1) remaining members of the same role, (2) PM if Giám sát/QS was removed, or (3) remaining members proportionally.
 */
export function rebalanceBonusSharesOnMemberRemove(
  currentShares: ProjectBonusShareItem[],
  currentReserve: number,
  removedUserId: string,
  options: { removedMemberName?: string } = {}
): RebalanceRemoveResult {
  const removed = currentShares.find((s) => s.userId === removedUserId);
  if (!removed) {
    return {
      shares: currentShares.map((s) => ({ ...s })),
      reservePercent: roundToTenth(currentReserve),
      redistributedPercent: 0,
      summary: 'Không thay đổi bảng chia thưởng.',
    };
  }

  const remaining = currentShares.filter((s) => s.userId !== removedUserId).map((s) => ({ ...s }));
  const freedPct = roundToTenth(removed.sharePercent);

  if (remaining.length === 0) {
    return {
      shares: [],
      reservePercent: 0,
      redistributedPercent: freedPct,
      summary: `Đã gỡ ${options.removedMemberName ?? removedUserId} (${freedPct}%) khỏi bảng chia thưởng.`,
    };
  }

  const targetForRemaining = roundToTenth(100 - roundToTenth(currentReserve));

  // Priority 1: Other remaining members of the SAME role
  const sameRoleRemaining = remaining.filter((s) => s.role === removed.role);
  if (sameRoleRemaining.length > 0 && freedPct > 0) {
    const freedTenths = Math.round(freedPct * 10);
    const each = Math.floor(freedTenths / sameRoleRemaining.length);
    let rem = freedTenths - each * sameRoleRemaining.length;
    const sameIds = new Set(sameRoleRemaining.map((s) => s.userId));
    const next = remaining.map((s) => {
      if (!sameIds.has(s.userId)) return s;
      const extra = rem > 0 ? 1 : 0;
      if (rem > 0) rem -= 1;
      return {
        ...s,
        sharePercent: roundToTenth((Math.round(s.sharePercent * 10) + each + extra) / 10),
      };
    });
    const normalized = normalizeToTargetTenths(
      next.map((s) => ({ userId: s.userId, role: s.role, raw: s.sharePercent, note: s.note })),
      targetForRemaining
    );
    return {
      shares: normalized,
      reservePercent: roundToTenth(currentReserve),
      redistributedPercent: freedPct,
      summary: `Đã gỡ ${options.removedMemberName ?? removedUserId} và cộng lại ${freedPct}% cho nhóm cùng vai trò (tổng 100%).`,
    };
  }

  // Priority 2: Consolidate missing Giám sát / QS into PM
  const pms = remaining.filter((s) => s.role === 'PM');
  if (
    (removed.role === 'SITE_SUPERVISOR' || removed.role === 'QS') &&
    pms.length > 0 &&
    freedPct > 0
  ) {
    const freedTenths = Math.round(freedPct * 10);
    const each = Math.floor(freedTenths / pms.length);
    let rem = freedTenths - each * pms.length;
    const pmIds = new Set(pms.map((s) => s.userId));
    const next = remaining.map((s) => {
      if (!pmIds.has(s.userId)) return s;
      const extra = rem > 0 ? 1 : 0;
      if (rem > 0) rem -= 1;
      return {
        ...s,
        sharePercent: roundToTenth((Math.round(s.sharePercent * 10) + each + extra) / 10),
        note: `Kiêm nhiệm sau khi gỡ ${removed.role === 'SITE_SUPERVISOR' ? 'Giám sát' : 'QS'}`,
      };
    });
    const normalized = normalizeToTargetTenths(
      next.map((s) => ({ userId: s.userId, role: s.role, raw: s.sharePercent, note: s.note })),
      targetForRemaining
    );
    return {
      shares: normalized,
      reservePercent: roundToTenth(currentReserve),
      redistributedPercent: freedPct,
      summary: `Đã gỡ ${options.removedMemberName ?? removedUserId} và cộng dồn ${freedPct}% vào PM (tổng 100%).`,
    };
  }

  // Priority 3: Proportional redistribution across remaining members
  const normalized = normalizeToTargetTenths(
    remaining.map((s) => ({
      userId: s.userId,
      role: s.role,
      raw: Math.max(0.1, s.sharePercent),
      note: s.note,
    })),
    targetForRemaining
  );
  return {
    shares: normalized,
    reservePercent: roundToTenth(currentReserve),
    redistributedPercent: freedPct,
    summary: `Đã gỡ ${options.removedMemberName ?? removedUserId} và tái phân bổ ${freedPct}% đều cho team còn lại (tổng 100%).`,
  };
}

/**
 * Auto-rebalance when replacing one member with another in the same role.
 * Transfers the outgoing member's exact share % directly to the incoming member.
 */
export function rebalanceBonusSharesOnMemberReplace(
  currentShares: ProjectBonusShareItem[],
  currentReserve: number,
  outgoingUserIds: string[],
  incomingMember: BonusMemberInput,
  options: { isDirectPM: boolean; incomingMemberName?: string }
): RebalanceReplaceResult {
  const outgoingSet = new Set(outgoingUserIds.filter((id) => id !== incomingMember.userId));
  const outgoingEntries = currentShares.filter((s) => outgoingSet.has(s.userId));

  if (outgoingEntries.length === 0) {
    const added = rebalanceBonusSharesOnMemberAdd(
      currentShares,
      currentReserve,
      incomingMember,
      { isDirectPM: options.isDirectPM, newMemberName: options.incomingMemberName }
    );
    return {
      shares: added.shares,
      reservePercent: added.reservePercent,
      transferredPercent: added.suggestedShareForNewMember,
      summary: added.summary,
    };
  }

  const transferredTenths = outgoingEntries.reduce(
    (sum, s) => sum + Math.round(s.sharePercent * 10),
    0
  );
  const transferredPercent = roundToTenth(transferredTenths / 10);

  const kept = currentShares.filter((s) => !outgoingSet.has(s.userId));
  const existingIncoming = kept.find((s) => s.userId === incomingMember.userId);

  let nextShares: ProjectBonusShareItem[];
  if (existingIncoming) {
    nextShares = kept.map((s) =>
      s.userId === incomingMember.userId
        ? {
            ...s,
            sharePercent: roundToTenth(
              (Math.round(s.sharePercent * 10) + transferredTenths) / 10
            ),
          }
        : { ...s }
    );
  } else {
    nextShares = [
      ...kept.map((s) => ({ ...s })),
      {
        userId: incomingMember.userId,
        role: incomingMember.role,
        sharePercent: transferredPercent,
        note: 'Kế thừa tỷ lệ thưởng từ nhân sự thay thế',
      },
    ];
  }

  const orderMap = new Map(
    sortMembersByRole(nextShares.map((u) => ({ userId: u.userId, role: u.role }))).map(
      (m, idx) => [m.userId, idx]
    )
  );
  nextShares.sort((a, b) => (orderMap.get(a.userId) ?? 999) - (orderMap.get(b.userId) ?? 999));

  return {
    shares: nextShares,
    reservePercent: roundToTenth(currentReserve),
    transferredPercent,
    summary: `Đã chuyển nguyên tỷ lệ thưởng ${transferredPercent}% sang ${options.incomingMemberName ?? incomingMember.userId} (tổng giữ 100%).`,
  };
}

export function createBonusShareHistoryEntry(params: {
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>;
  action: BonusShareHistoryAction;
  summary: string;
  reason?: string;
  sharesSnapshot: ProjectBonusShareItem[];
  reservePercent: number;
  timestamp?: string;
}): BonusShareHistoryItem {
  return {
    id: `bsh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: params.timestamp ?? new Date().toISOString(),
    actorId: params.actor.id,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    action: params.action,
    summary: params.summary,
    ...(params.reason?.trim() ? { reason: params.reason.trim() } : {}),
    sharesSnapshot: params.sharesSnapshot.map((s) => ({ ...s })),
    reservePercent: roundToTenth(params.reservePercent),
  };
}
