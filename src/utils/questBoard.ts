import {
  Project,
  QuestRoleSlot,
  RoleId,
  SampleHeaderInfo,
  UserAccount,
} from '../types/nikkoh';
import {
  normalizeClientPaymentTerms,
  normalizeClientPaymentTracking,
} from './clientPayments';
import {
  canViewProject,
  doesQuestSlotAcceptUser,
  getProjectTabStatus,
} from './permissions';
import { syncPaymentRequestsWithPurchaseOrders } from './paymentRequests';

export const CORE_EXECUTION_QUEST_ROLES: RoleId[] = [
  'PM',
  'SITE_SUPERVISOR',
  'PURCHASING',
  'ACCOUNTANT',
];

const TEAM_QUEST_ROLE_SET = new Set<RoleId>([
  'PM',
  'SITE_SUPERVISOR',
  'QS',
  'PURCHASING',
  'ACCOUNTANT',
  'ADMIN',
  'DESIGN_MARKETING',
]);

export function isUserOnProjectTeam(
  project: Project,
  user: UserAccount
): boolean {
  if (project.leadPmId === user.id) return true;
  if ((project.teamMemberIds ?? []).includes(user.id)) return true;
  return (project.questSlots ?? []).some(
    (slot) => slot.role === user.role && slot.claimedUserIds.includes(user.id)
  );
}

export function getOpenQuestSlotsForUser(
  project: Project,
  user: UserAccount
): QuestRoleSlot[] {
  if (project.isQuestClosed) {
    return [];
  }
  if (getProjectTabStatus(project) === 'COMPLETED') {
    return [];
  }
  if (isUserOnProjectTeam(project, user)) {
    return [];
  }
  return (project.questSlots ?? []).filter((slot) =>
    doesQuestSlotAcceptUser(slot, user)
  );
}

export function getUnfilledQuestSlots(project: Project): QuestRoleSlot[] {
  if (project.isQuestClosed) {
    return [];
  }
  return (project.questSlots ?? []).filter(
    (slot) => slot.claimedUserIds.length < slot.requiredCount
  );
}

/**
 * Tab 1: Đang chờ nhận / Quest Board
 * - Hiển thị tất cả dự án chưa hoàn thành (bao gồm cả dự án đang chạy IN_EXECUTION)
 *   nếu chưa đóng trạng thái nhận việc (`!project.isQuestClosed`) và:
 *   1) Dự án đang ở giai đoạn chờ duyệt / chờ GĐDA nhận / mở Quest Board mà người dùng được xem; HOẶC
 *   2) Dự án đang chạy (IN_EXECUTION) nhưng vị trí tương ứng với vai trò của người dùng vẫn còn trống (0/1)
 *      và người dùng chưa nhận nhiệm vụ ở dự án đó; HOẶC
 *   3) Người dùng là Giám đốc công ty / GĐDA phụ trách (hoặc khởi tạo) và dự án đang chạy vẫn còn vị trí trống
 *      cần gán nhân sự.
 */
export function shouldShowProjectInQuestTab(
  project: Project,
  user: UserAccount
): boolean {
  if (project.isQuestClosed) {
    return false;
  }
  const tab = getProjectTabStatus(project);
  if (tab === 'COMPLETED') {
    return false;
  }
  if (tab === 'PENDING') {
    return canViewProject(project, user);
  }

  // tab === 'ACTIVE' (IN_EXECUTION)
  if (user.role === 'SUPER_ADMIN') {
    return getUnfilledQuestSlots(project).length > 0;
  }
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return getUnfilledQuestSlots(project).length > 0;
  }

  return getOpenQuestSlotsForUser(project, user).length > 0;
}

/**
 * Tab 2: Đang thực hiện
 * - Không hiển thị nhầm các dự án đang chạy mà nhân sự chuyên môn (Purchasing, Giám sát, QS...) chưa bấm nhận nhiệm vụ.
 * - Ngay khi bấm "Nhận nhiệm vụ ngay", user.id được thêm vào teamMemberIds và dự án tự động chuyển từ Tab 1 sang Tab 2.
 */
export function shouldShowProjectInActiveTab(
  project: Project,
  user: UserAccount
): boolean {
  if (getProjectTabStatus(project) !== 'ACTIVE') {
    return false;
  }
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') {
    return true;
  }
  if (user.role === 'PROJECT_DIRECTOR') {
    return project.directorId === user.id;
  }

  const isAssignedToWarranty = (project.warrantyIncidents ?? []).some(
    (inc) => inc.assignedSupervisorId === user.id
  );
  return (
    project.leadPmId === user.id ||
    (project.teamMemberIds ?? []).includes(user.id) ||
    isAssignedToWarranty
  );
}

/**
 * Tự động chuẩn hóa / nâng cấp các dự án cũ đang chạy trên Supabase (ví dụ NK-2026-969):
 * - Bổ sung an toàn các mảng / đối tượng mới (PO, KT-02, Nhà thầu, Điều khoản CĐT, Bảo hành...) nếu bị null/undefined,
 *   tuyệt đối KHÔNG ghi đè dữ liệu hiện có.
 * - Nếu dự án đang ở trạng thái IN_EXECUTION (chưa hoàn thành/bàn giao) và thiếu slot cho các vị trí cốt lõi
 *   (PM, Giám sát công trình, Purchasing, Kế toán), tự động đồng bộ đội ngũ hiện tại và mở khóa vị trí trống (0/1)
 *   để xuất hiện ngay trên Quest Board và cho phép Giám đốc gán trực tiếp ngay lập tức.
 */
export function normalizeLegacyProject(
  project: Project,
  users: UserAccount[] = []
): Project {
  const userById = new Map(users.map((u) => [u.id, u]));
  const teamMemberIds = Array.isArray(project.teamMemberIds)
    ? Array.from(new Set(project.teamMemberIds.filter(Boolean)))
    : [];

  // Map role -> existing team user IDs from leadPmId + teamMemberIds
  const teamIdsByRole = new Map<RoleId, string[]>();
  const registerRoleMember = (role: RoleId, userId: string) => {
    const existing = teamIdsByRole.get(role) ?? [];
    if (!existing.includes(userId)) {
      teamIdsByRole.set(role, [...existing, userId]);
    }
  };

  if (project.leadPmId) {
    registerRoleMember('PM', project.leadPmId);
  }
  for (const uid of teamMemberIds) {
    const matchedUser = userById.get(uid);
    if (matchedUser && TEAM_QUEST_ROLE_SET.has(matchedUser.role)) {
      registerRoleMember(matchedUser.role, uid);
    }
  }

  const rawSlots = Array.isArray(project.questSlots) ? project.questSlots : [];
  const defaultOpenedAt = project.startDate
    ? `${project.startDate.slice(0, 10)}T00:00:00.000Z`
    : new Date().toISOString();

  // Preserve existing slots & sync any team members already assigned on that role
  const normalizedSlots: QuestRoleSlot[] = rawSlots.map((slot) => {
    const rawClaimed = Array.isArray(slot.claimedUserIds)
      ? slot.claimedUserIds.filter(Boolean)
      : [];
    const roleMembers = teamIdsByRole.get(slot.role) ?? [];
    const mergedClaimed = Array.from(new Set([...rawClaimed, ...roleMembers]));
    return {
      ...slot,
      requiredCount: Math.max(1, Number(slot.requiredCount) || 1, mergedClaimed.length),
      claimedUserIds: mergedClaimed,
      openedAt: slot.openedAt || defaultOpenedAt,
    };
  });

  // Only backfill missing core execution roles on active/running projects when quest is NOT closed
  if (
    project.stage === 'IN_EXECUTION' &&
    !project.handoverAccepted &&
    !project.isQuestClosed
  ) {
    for (const role of CORE_EXECUTION_QUEST_ROLES) {
      const hasSlot = normalizedSlots.some((s) => s.role === role);
      if (!hasSlot) {
        const existingRoleUsers = teamIdsByRole.get(role) ?? [];
        normalizedSlots.push({
          role,
          requiredCount: Math.max(1, existingRoleUsers.length),
          claimedUserIds: existingRoleUsers,
          openedAt: defaultOpenedAt,
        });
      }
    }
  }

  const safeSampleHeader: SampleHeaderInfo = {
    docCode: project.sampleHeader?.docCode ?? `${project.code || 'NK'}-SMP-001`,
    revision: project.sampleHeader?.revision ?? 'Rev.01',
    issueDate:
      project.sampleHeader?.issueDate ??
      (project.startDate ? project.startDate.slice(0, 10) : new Date().toISOString().slice(0, 10)),
    designer: project.sampleHeader?.designer ?? 'Nikkoh Interior Studio',
    drawingBasis: project.sampleHeader?.drawingBasis ?? 'Hồ sơ thiết kế cơ sở',
    contactPerson: project.sampleHeader?.contactPerson ?? '',
  };

  const mergedExpenses = Array.isArray(project.expenses)
    ? project.expenses.map((exp) => {
        const mirrored = project.otherExpenseDntts?.[exp.id];
        if (!mirrored) return exp;
        if (!exp.dntt || (mirrored.updatedAt && exp.dntt.updatedAt && mirrored.updatedAt > exp.dntt.updatedAt)) {
          return { ...exp, dntt: mirrored };
        }
        return exp;
      })
    : [];

  const baseNormalized: Project = {
    ...project,
    suppliers: Array.isArray(project.suppliers) ? project.suppliers : [],
    rejectedDirectorIds: Array.isArray(project.rejectedDirectorIds)
      ? project.rejectedDirectorIds
      : [],
    teamMemberIds,
    questSlots: normalizedSlots,
    expenses: mergedExpenses,
    contractVariations: Array.isArray(project.contractVariations)
      ? project.contractVariations
      : [],
    materials: Array.isArray(project.materials) ? project.materials : [],
    sampleHeader: safeSampleHeader,
    samples: Array.isArray(project.samples) ? project.samples : [],
    scheduleTasks: Array.isArray(project.scheduleTasks) ? project.scheduleTasks : [],
    dailyReports: Array.isArray(project.dailyReports) ? project.dailyReports : [],
    warrantyIncidents: Array.isArray(project.warrantyIncidents)
      ? project.warrantyIncidents
      : [],
    contractors: Array.isArray(project.contractors) ? project.contractors : [],
    kt02Entries: Array.isArray(project.kt02Entries) ? project.kt02Entries : [],
    purchaseOrders: Array.isArray(project.purchaseOrders)
      ? project.purchaseOrders
      : [],
    paymentRequests: Array.isArray(project.paymentRequests)
      ? project.paymentRequests
      : [],
    fieldPoProposals: Array.isArray(project.fieldPoProposals)
      ? project.fieldPoProposals
      : [],
    siteAdvances: Array.isArray(project.siteAdvances)
      ? project.siteAdvances
      : [],
    memberHandovers: Array.isArray(project.memberHandovers)
      ? project.memberHandovers
      : [],
    otherExpenseDntts: project.otherExpenseDntts ?? undefined,
    warrantyDurationMonths:
      typeof project.warrantyDurationMonths === 'number'
        ? project.warrantyDurationMonths
        : 12,
    warrantyRetentionPercent:
      typeof project.warrantyRetentionPercent === 'number'
        ? project.warrantyRetentionPercent
        : 5,
    clientPaymentTerms: normalizeClientPaymentTerms(project),
    clientPaymentTracking: normalizeClientPaymentTracking(project),
    allowAccountantPoDelegation: Boolean(project.allowAccountantPoDelegation),
    isQuestClosed: Boolean(project.isQuestClosed),
  };

  if (baseNormalized.purchaseOrders && baseNormalized.purchaseOrders.length > 0) {
    const synced = syncPaymentRequestsWithPurchaseOrders(baseNormalized);
    return {
      ...baseNormalized,
      purchaseOrders: synced.purchaseOrders,
      paymentRequests: synced.paymentRequests,
    };
  }

  return baseNormalized;
}
