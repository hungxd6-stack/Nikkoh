import {
  Project,
  ProjectTabStatus,
  QuestRoleSlot,
  RoleId,
  UserAccount,
} from '../types/nikkoh';

export function getProjectTabStatus(project: Project): ProjectTabStatus {
  if (project.stage === 'COMPLETED' || project.handoverAccepted) {
    return 'COMPLETED';
  }
  if (project.stage === 'IN_EXECUTION') {
    return 'ACTIVE';
  }
  return 'PENDING';
}

/**
 * Phương án A - Bảo mật chặt:
 * - Giám đốc công ty: Xem toàn bộ cả 3 tab.
 * - GĐDA: Tab 1 xem dự án chờ nhận (48h) hoặc dự án do mình tạo / phụ trách; Tab 2 & Tab 3 chỉ xem dự án mình phụ trách.
 * - Các vai trò còn lại:
 *   - Tab 1: Thấy dự án đang mở tuyển có tên mình trong danh sách mời (`invitedUserIds`) hoặc đúng vị trí chuyên môn đang mở trống.
 *   - Tab 2: Chỉ thấy dự án có tên mình trong danh sách team (teamMemberIds hoặc leadPmId).
 *   - Tab 3: Chỉ thấy dự án có tên mình trong team (Riêng Kế toán được mở quyền xem toàn bộ Tab 3 để quyết toán/thuế).
 */
export function canViewProject(project: Project, user: UserAccount): boolean {
  if (user.role === 'SUPER_ADMIN') {
    return true;
  }

  const tab = getProjectTabStatus(project);

  if (user.role === 'PROJECT_DIRECTOR') {
    if (tab === 'PENDING') {
      if (project.stage === 'WAITING_DIRECTOR_CLAIM') {
        return !project.rejectedDirectorIds.includes(user.id);
      }
      return project.directorId === user.id || project.createdById === user.id;
    }
    return project.directorId === user.id;
  }

  if (
    user.role === 'ACCOUNTANT' &&
    (project.contractors ?? []).some((c) => c.status === 'Đã chuyển Kế toán')
  ) {
    return true;
  }

  // Các vai trò còn lại
  if (tab === 'PENDING') {
    if (project.stage !== 'OPEN_QUEST_BOARD') {
      return false;
    }
    const isAlreadyInTeam =
      project.leadPmId === user.id || project.teamMemberIds.includes(user.id);
    if (isAlreadyInTeam) return true;

    return project.questSlots.some((slot) => {
      if (slot.invitedUserIds && slot.invitedUserIds.length > 0) {
        return slot.invitedUserIds.includes(user.id);
      }
      return slot.role === user.role && slot.claimedUserIds.length < slot.requiredCount;
    });
  }

  if (tab === 'COMPLETED' && user.role === 'ACCOUNTANT') {
    return true;
  }

  return project.leadPmId === user.id || project.teamMemberIds.includes(user.id);
}

/**
 * Khóa bảo mật dữ liệu nhạy cảm:
 * Mức lương nhân sự, Tỷ lệ lợi nhuận ròng, Chi phí ngoại giao chỉ hiển thị cho:
 * - Giám đốc công ty
 * - GĐDA phụ trách (hoặc khi xem hồ sơ nhân sự ở vai trò GĐDA)
 */
export function canViewSensitiveFinancials(user: UserAccount, project?: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'PROJECT_DIRECTOR') {
    if (!project) return true;
    return (
      project.directorId === user.id ||
      project.createdById === user.id ||
      project.stage === 'WAITING_DIRECTOR_CLAIM'
    );
  }
  return false;
}

export function canViewStaffSalaryAndEvaluation(viewer: UserAccount): boolean {
  return viewer.role === 'SUPER_ADMIN' || viewer.role === 'PROJECT_DIRECTOR';
}

export function canCreateProject(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN' || user.role === 'PROJECT_DIRECTOR';
}

export function canCreateAccountForRole(creator: UserAccount, targetRole: RoleId): boolean {
  if (creator.role === 'SUPER_ADMIN') {
    return targetRole !== 'SUPER_ADMIN';
  }
  if (creator.role === 'PROJECT_DIRECTOR') {
    return targetRole === 'PM' || targetRole === 'SITE_SUPERVISOR';
  }
  return false;
}

export function canEditExpenseAmounts(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId === user.id) return true;
  if (project.isDirectPM && user.role === 'PM' && project.leadPmId === user.id) return true;
  return false;
}

export function canEditTaxRates(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT';
}

export function canEditContractVariations(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN';
}

export function canManageProjectTeam(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId === user.id) return true;
  if (project.isDirectPM && user.role === 'PM' && project.leadPmId === user.id) return true;
  return false;
}

export function canEditProjectInfoAndBudget(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (project.createdById === user.id) return true;
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId === user.id) {
    return true;
  }
  return false;
}

export function canDeleteProject(user: UserAccount, project: Project): boolean {
  return user.role === 'SUPER_ADMIN' || project.createdById === user.id;
}

export function canEditProjectBonusShares(user: UserAccount, project: Project): boolean {
  return user.role === 'SUPER_ADMIN' || project.createdById === user.id;
}

export function canManageProjectContractors(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (project.createdById === user.id) return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function isQuestSlot24hExpired(slot: QuestRoleSlot, nowMs: number = Date.now()): boolean {
  if (!slot.openedAt) return false;
  const deadlineMs = new Date(slot.openedAt).getTime() + 24 * 3600 * 1000;
  return Number.isFinite(deadlineMs) && nowMs >= deadlineMs;
}

export function canUserDirectAssignQuestSlot(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  if (
    user.role === 'PM' &&
    (project.leadPmId === user.id || project.teamMemberIds.includes(user.id))
  ) {
    return true;
  }
  return false;
}

export function canDirectAssignQuestAfter24h(
  user: UserAccount,
  project: Project,
  slot: QuestRoleSlot,
  nowMs: number = Date.now()
): boolean {
  if (!canUserDirectAssignQuestSlot(user, project)) return false;
  if (isQuestSlot24hExpired(slot, nowMs)) return true;
  // Legacy open slots (no pre-invited users) still allow Super Admin quick override
  const hasInvited = Boolean(slot.invitedUserIds && slot.invitedUserIds.length > 0);
  return !hasInvited && user.role === 'SUPER_ADMIN';
}

