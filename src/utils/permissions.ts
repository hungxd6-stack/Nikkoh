import {
  Project,
  ProjectTabStatus,
  PurchaseOrder,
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

export function doesQuestSlotAcceptUser(
  slot: QuestRoleSlot,
  user: UserAccount
): boolean {
  if (slot.role !== user.role) return false;
  if (slot.claimedUserIds.length >= slot.requiredCount) return false;
  if (slot.claimedUserIds.includes(user.id)) return false;
  if (slot.invitedUserIds && slot.invitedUserIds.length > 0) {
    return slot.invitedUserIds.includes(user.id);
  }
  return true;
}

/**
 * Phương án A - Bảo mật chặt:
 * - Giám đốc công ty: Xem toàn bộ cả 3 tab.
 * - GĐDA: Tab 1 xem dự án chờ nhận (48h) hoặc dự án do mình tạo / phụ trách; Tab 2 & Tab 3 chỉ xem dự án mình phụ trách.
 * - Các vai trò còn lại:
 *   - Tab 1: Thấy dự án đang mở tuyển (hoặc dự án đang chạy còn vị trí trống 0/1) có tên mình trong danh sách mời (`invitedUserIds`) hoặc đúng vị trí chuyên môn đang mở trống.
 *   - Tab 2: Chỉ thấy dự án có tên mình trong danh sách team (teamMemberIds hoặc leadPmId).
 *   - Tab 3: Chỉ thấy dự án có tên mình trong team (Riêng Kế toán được mở quyền xem toàn bộ Tab 3 để quyết toán/thuế).
 */
export function isExternalClientRole(role?: RoleId | string | null): boolean {
  return (
    role === 'CLIENT_OWNER' ||
    role === 'CLIENT_DESIGNER' ||
    role === 'CLIENT_CONSULTANT'
  );
}

export function isExternalPartnerRole(role?: RoleId | string | null): boolean {
  return isExternalClientRole(role);
}

export function isExternalPartner(user?: Pick<UserAccount, 'role'> | null): boolean {
  return Boolean(user) && isExternalClientRole(user?.role);
}

/** Kiểm tra tài khoản có phải là nhân sự nội bộ Nikkoh đang hoạt động hay không (loại bỏ tuyệt đối CĐT / Thiết kế CĐT / Tư vấn / Đối tác ngoài). */
export function isInternalNikkohStaff(
  user?: Pick<UserAccount, 'role' | 'status' | 'partnerCompany'> | null
): boolean {
  if (!user) return false;
  if (user.status !== 'ACTIVE') return false;
  if (isExternalClientRole(user.role)) return false;
  const roleStr = String(user.role || '').toUpperCase();
  if (roleStr === 'CLIENT' || roleStr === 'PARTNER' || roleStr.startsWith('CLIENT_')) {
    return false;
  }
  if (user.partnerCompany && user.partnerCompany.trim().length > 0) {
    return false;
  }
  return true;
}

export function getInternalNikkohStaff(users: UserAccount[]): UserAccount[] {
  return (users ?? []).filter((u) => isInternalNikkohStaff(u));
}

export function canManageProjectPartners(user: UserAccount, project: Project): boolean {
  if (!user || isExternalClientRole(user.role)) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canPartnerViewProject(user: UserAccount, project: Project): boolean {
  if (!isExternalPartner(user)) return false;
  if (user.partnerAccessStage === 'LOCKED_SETTLED') return false;
  return (user.assignedProjectIds ?? []).includes(project.id);
}

export type WorkspaceTabId =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'materials'
  | 'schedule'
  | 'handover'
  | 'warranty';

export const ALL_INTERNAL_WORKSPACE_TABS: readonly WorkspaceTabId[] = [
  'overview',
  'purchaseOrders',
  'expenses',
  'materials',
  'schedule',
  'handover',
  'warranty',
] as const;

export type PartnerWorkspaceTabId =
  | 'overview'
  | 'materials'
  | 'schedule'
  | 'dailyReports'
  | 'handover'
  | 'warranty';

export function isProjectHandedOver(project?: Project | null): boolean {
  if (!project) return false;
  return Boolean(
    project.handoverAccepted ||
      project.stage === 'COMPLETED' ||
      (typeof project.completedDate === 'string' && project.completedDate.trim().length > 0)
  );
}

export function getPartnerVisibleTabs(
  user?: UserAccount | null,
  project?: Project | null
): PartnerWorkspaceTabId[] {
  if (!user || !isExternalPartner(user)) return [];
  if (user.partnerAccessStage === 'LOCKED_SETTLED') return [];
  if (user.partnerAccessStage === 'WARRANTY_ONLY') {
    return ['warranty'];
  }
  switch (user.role) {
    case 'CLIENT_OWNER':
    case 'CLIENT_DESIGNER':
    case 'CLIENT_CONSULTANT': {
      const tabs: PartnerWorkspaceTabId[] = ['overview', 'materials', 'schedule', 'dailyReports'];
      if (project?.allowClientDefectTab === true) {
        tabs.push('handover');
      }
      if (isProjectHandedOver(project)) {
        tabs.push('warranty');
      }
      return tabs;
    }
    default:
      return [];
  }
}

export function getVisibleWorkspaceTabsForUser(
  user?: UserAccount | null,
  project?: Project | null
): readonly (WorkspaceTabId | PartnerWorkspaceTabId)[] {
  if (!user || !isExternalClientRole(user.role)) {
    return ALL_INTERNAL_WORKSPACE_TABS;
  }
  return getPartnerVisibleTabs(user, project);
}

export function canPartnerViewClientContractMoney(user?: UserAccount | null): boolean {
  if (!user) return false;
  return (
    user.role === 'CLIENT_OWNER' &&
    user.partnerAccessStage !== 'LOCKED_SETTLED' &&
    user.partnerAccessStage !== 'WARRANTY_ONLY'
  );
}

export function canPartnerReviewSamples(user: UserAccount): boolean {
  return (
    (user.role === 'CLIENT_OWNER' || user.role === 'CLIENT_DESIGNER') &&
    user.partnerAccessStage !== 'LOCKED_SETTLED' &&
    user.partnerAccessStage !== 'WARRANTY_ONLY'
  );
}

export function canPartnerReviewDefects(user: UserAccount): boolean {
  return (
    (user.role === 'CLIENT_OWNER' || user.role === 'CLIENT_CONSULTANT') &&
    user.partnerAccessStage !== 'LOCKED_SETTLED' &&
    user.partnerAccessStage !== 'WARRANTY_ONLY'
  );
}

export function canPartnerCreateDefect(user: UserAccount): boolean {
  return (
    isExternalPartner(user) &&
    user.partnerAccessStage !== 'LOCKED_SETTLED' &&
    user.partnerAccessStage !== 'WARRANTY_ONLY'
  );
}

export function canViewProject(project: Project, user: UserAccount): boolean {
  // Đối tác bên ngoài CHỈ được truy cập đúng dự án được gán và chưa bị khóa quyết toán
  if (isExternalPartner(user)) {
    return canPartnerViewProject(user, project);
  }

  if (user.role === 'SUPER_ADMIN') {
    return true;
  }

  // Kế toán được mở quyền xem toàn bộ dự án để quản lý danh sách nhà thầu phụ, bảng KT-02 và quyết toán/thuế
  if (user.role === 'ACCOUNTANT') {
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

  const isAssignedToWarranty = (project.warrantyIncidents ?? []).some(
    (inc) => inc.assignedSupervisorId === user.id
  );
  const isTeamOrWarranty =
    project.leadPmId === user.id ||
    project.teamMemberIds.includes(user.id) ||
    isAssignedToWarranty;

  if (isTeamOrWarranty) {
    return true;
  }

  // Dự án đang chạy (IN_EXECUTION) vẫn còn vị trí trống phù hợp với vai trò người dùng -> mở quyền xem để nhận nhiệm vụ ở Tab 1
  if (tab === 'ACTIVE' && !project.isQuestClosed) {
    return (project.questSlots ?? []).some((slot) =>
      doesQuestSlotAcceptUser(slot, user)
    );
  }

  return false;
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

/**
 * Quyền quản trị toàn diện trên Tab Chi phí & Công nợ (KT-02):
 * Kế toán (ACCOUNTANT) có đầy đủ toàn bộ quyền thao tác ngang bằng Giám đốc công ty (SUPER_ADMIN).
 */
export function canManageAllExpenses(user: Pick<UserAccount, 'role'>): boolean {
  return user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT';
}

export function canEditExpenseAmounts(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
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

export function canDelegateSubcontractorsToPm(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canManageProjectContractors(
  user: UserAccount,
  project: Project
): boolean {
  // Giám đốc công ty luôn có toàn quyền
  if (user.role === 'SUPER_ADMIN') return true;
  // Kế toán luôn có quyền thêm mới, cập nhật và chỉnh sửa nhà thầu phụ trên tất cả dự án
  if (user.role === 'ACCOUNTANT') return true;
  // GĐDA phụ trách dự án (hoặc người khởi tạo GĐDA) luôn có toàn quyền kể cả sau khi giao quyền PM
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  // PM phụ trách chính được phép quản lý trực tiếp nhà thầu phụ theo mặc định trên dự án đang chạy,
  // trừ khi Giám đốc hoặc GĐDA chủ động thu hồi quyền (pmSubcontractorAccessLocked === true)
  const isAssignedPm =
    user.role === 'PM' &&
    (project.leadPmId === user.id ||
      (project.isDirectPM && (project.teamMemberIds ?? []).includes(user.id)));
  if (isAssignedPm && project.pmSubcontractorAccessLocked !== true) {
    return true;
  }
  return false;
}

export const canManageSubcontractors = canManageProjectContractors;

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
  // Giám đốc công ty (SUPER_ADMIN) và GĐDA phụ trách / khởi tạo được quyền gán nhân sự ngay (Bỏ qua 24h)
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canManagePurchaseOrders(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (project.createdById && project.createdById === user.id) return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  const isTeamMember =
    project.leadPmId === user.id || project.teamMemberIds.includes(user.id);
  if (!isTeamMember) return false;
  return (
    user.role === 'PM' ||
    user.role === 'PURCHASING' ||
    user.role === 'QS' ||
    user.role === 'ADMIN'
  );
}

export interface AccountantPoDelegationInfo {
  isDelegated: boolean;
  isManualToggleOn: boolean;
  isProjectMissingPurchasing: boolean;
  isCompanyMissingPurchasing: boolean;
  reasonLabel: string;
}

/**
 * Kiểm tra xem dự án đã có nhân sự Purchasing đang hoạt động tham gia hay chưa.
 */
export function hasProjectPurchasingMember(
  project?: Project | null,
  users?: UserAccount[]
): boolean {
  if (!project) return false;
  const slots = Array.isArray(project.questSlots) ? project.questSlots : [];
  const teamIds = Array.isArray(project.teamMemberIds) ? project.teamMemberIds : [];
  const claimedPurIds = slots
    .filter((s) => s.role === 'PURCHASING')
    .flatMap((s) => (Array.isArray(s.claimedUserIds) ? s.claimedUserIds : []))
    .filter(Boolean);

  if (users && users.length > 0) {
    const activePurIds = new Set(
      users
        .filter((u) => u.role === 'PURCHASING' && u.status === 'ACTIVE')
        .map((u) => u.id)
    );
    if (activePurIds.size === 0) return false;
    return (
      teamIds.some((id) => activePurIds.has(id)) ||
      claimedPurIds.some((id) => activePurIds.has(id))
    );
  }

  return claimedPurIds.length > 0;
}

/**
 * Cơ chế Kế toán kiêm nhiệm lập PO / Hợp đồng / ĐNTT (Auto-Fallback + Công tắc Ủy quyền):
 * Tự động kích hoạt khi:
 * 1) Giám đốc / GĐDA bật công tắc `allowAccountantPoDelegation = true` trên dự án; HOẶC
 * 2) Toàn công ty hiện không có nhân sự `PURCHASING` nào đang `ACTIVE`; HOẶC
 * 3) Dự án chưa có nhân sự `PURCHASING` nào trong đội ngũ thực hiện.
 */
export function getAccountantPoDelegationInfo(
  project?: Project | null,
  users?: UserAccount[]
): AccountantPoDelegationInfo {
  if (!project) {
    return {
      isDelegated: false,
      isManualToggleOn: false,
      isProjectMissingPurchasing: false,
      isCompanyMissingPurchasing: false,
      reasonLabel: '',
    };
  }
  const isManualToggleOn = Boolean(project.allowAccountantPoDelegation);
  const isCompanyMissingPurchasing = Boolean(
    users &&
      users.length > 0 &&
      !users.some((u) => u.role === 'PURCHASING' && u.status === 'ACTIVE')
  );
  const isProjectMissingPurchasing = !hasProjectPurchasingMember(project, users);
  const isDelegated =
    isManualToggleOn || isCompanyMissingPurchasing || isProjectMissingPurchasing;

  let reasonLabel = '';
  if (isManualToggleOn) {
    reasonLabel = 'Đã bật Ủy quyền Kế toán kiêm nhiệm lập PO';
  } else if (isCompanyMissingPurchasing) {
    reasonLabel = 'Tự động mở (Auto-Fallback): Công ty hiện chưa có Purchasing đang hoạt động';
  } else if (isProjectMissingPurchasing) {
    reasonLabel = 'Tự động mở (Auto-Fallback): Dự án chưa có nhân sự Purchasing';
  }

  return {
    isDelegated,
    isManualToggleOn,
    isProjectMissingPurchasing,
    isCompanyMissingPurchasing,
    reasonLabel,
  };
}

export function isAccountantPoDelegated(
  project?: Project | null,
  users?: UserAccount[]
): boolean {
  return getAccountantPoDelegationInfo(project, users).isDelegated;
}

export function canToggleAccountantPoDelegation(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canCloseProjectQuest(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  if (user.role === 'PM' && project.leadPmId === user.id) {
    return true;
  }
  return false;
}

/**
 * Khóa chặt quyền Lập, Sửa và Xóa PO / Hợp đồng / ĐNTT bên trong Popup 4 tầng:
 * - `PURCHASING` và `SUPER_ADMIN` (Giám đốc) — khi chưa bị khóa thanh toán.
 * - `ACCOUNTANT` (Kế toán) được mở khóa khi `isAccountantPoDelegated(project, users)` là `true`
 *   (Auto-Fallback khi thiếu/nghỉ Purchasing hoặc bật công tắc Ủy quyền).
 * - PM, Giám sát (SITE_SUPERVISOR), GĐDA (PROJECT_DIRECTOR) luôn trả về `false`.
 */
export function canEditOrDeletePoContract(
  user: Pick<UserAccount, 'role'>,
  isPaidLocked: boolean = false,
  project?: Project | null,
  users?: UserAccount[]
): boolean {
  if (isPaidLocked) return false;
  if (user.role === 'PURCHASING' || user.role === 'SUPER_ADMIN') {
    return true;
  }
  if (
    user.role === 'ACCOUNTANT' &&
    project &&
    isAccountantPoDelegated(project, users)
  ) {
    return true;
  }
  return false;
}

/**
 * Mở khóa quyền điều chỉnh sau duyệt / sau thanh toán đối với:
 * Kế toán (`ACCOUNTANT`), Purchasing (`PURCHASING`), Giám đốc (`SUPER_ADMIN`)
 * trên PO, Phiếu ĐNTT (tất cả các đợt) và Phát sinh & Phụ lục.
 */
export function canUnlockPostPaymentAdjustment(
  user?: Pick<UserAccount, 'role'> | null
): boolean {
  if (!user) return false;
  return (
    user.role === 'ACCOUNTANT' ||
    user.role === 'PURCHASING' ||
    user.role === 'SUPER_ADMIN'
  );
}

/**
 * Kiểm tra quyền mở 1 hồ sơ PO trong Popup Full Màn Hình:
 * - Đối tác bên ngoài: chặn hoàn toàn.
 * - Giám sát công trình (`SITE_SUPERVISOR`): CHỈ được mở Tổ thợ (`LABOR`) và Vật tư ngoài (`SUPPLIER`),
 *   ẩn hoàn toàn gói Nhà thầu phụ (`SUBCONTRACTOR`).
 */
export function canUserOpenPoInWorkspace(
  user: Pick<UserAccount, 'role'>,
  po: Pick<PurchaseOrder, 'partnerType'>
): boolean {
  if (isExternalClientRole(user.role)) return false;
  if (user.role === 'SITE_SUPERVISOR') {
    return po.partnerType === 'LABOR' || po.partnerType === 'SUPPLIER';
  }
  return true;
}

/**
 * Quyền bổ sung thông tin có điều kiện khi Purchasing bấm `BỔ SUNG` (`NEEDS_SUPPLEMENT` / `NEEDS_INFO`):
 * - Trường hợp 1 — Nhà thầu phụ (`SUBCONTRACTOR`):
 *   Chỉ mở quyền bổ sung cho PM phụ trách chính (`project.leadPmId`) hoặc người khởi tạo nếu là GĐDA/Giám đốc.
 *   Tuyệt đối KHÓA đối với Giám sát (`SITE_SUPERVISOR`).
 * - Trường hợp 2 — Nhân công / Tổ thợ (`LABOR`) hoặc Nhà cung cấp vật tư ngoài (`SUPPLIER`):
 *   Mở quyền bổ sung cho người trực tiếp tạo đề xuất (Giám sát hoặc PM) và PM phụ trách dự án (`project.leadPmId`).
 */
export function canPmOrSupervisorSupplementPo(
  user: Pick<UserAccount, 'role'> & Partial<Pick<UserAccount, 'id'>>,
  po:
    | (Pick<PurchaseOrder, 'proposalStatus' | 'missingInfoRequest'> &
        Partial<
          Pick<
            PurchaseOrder,
            | 'partnerType'
            | 'missingFields'
            | 'proposalSubmittedById'
            | 'linkedFieldProposalId'
            | 'createdById'
            | 'createdByRole'
          >
        >)
    | null
    | undefined,
  isPaidLocked: boolean = false,
  project?: Pick<
    Project,
    'leadPmId' | 'directorId' | 'createdById' | 'fieldPoProposals'
  >
): boolean {
  if (isPaidLocked || !po) return false;
  const isNeedsSupplement =
    po.proposalStatus === 'NEEDS_SUPPLEMENT' || po.proposalStatus === 'NEEDS_INFO';
  const missingCount =
    (Array.isArray(po.missingFields) && po.missingFields.length > 0
      ? po.missingFields.length
      : po.missingInfoRequest?.fields?.length) ?? 0;
  if (!isNeedsSupplement || missingCount === 0) return false;

  // Bảo mật tuyệt đối: Giám sát công trình KHÔNG BAO GIỜ được bổ sung hồ sơ Nhà thầu phụ
  if (user.role === 'SITE_SUPERVISOR' && po.partnerType === 'SUBCONTRACTOR') {
    return false;
  }

  // Khi có đầy đủ ngữ cảnh dự án và user.id -> áp dụng đúng tuyến phân quyền theo từng vai trò
  if (project && user.id) {
    const linkedProposal = po.linkedFieldProposalId
      ? (project.fieldPoProposals ?? []).find(
          (p) => p.id === po.linkedFieldProposalId
        )
      : undefined;
    const creatorId =
      po.proposalSubmittedById?.trim() ||
      linkedProposal?.createdById?.trim() ||
      (po.createdByRole !== 'PURCHASING' ? po.createdById?.trim() : '') ||
      '';
    const isCreator = Boolean(creatorId && creatorId === user.id);
    const isLeadPm = Boolean(project.leadPmId && project.leadPmId === user.id);

    if (po.partnerType === 'SUBCONTRACTOR') {
      if (isLeadPm) return true;
      if (!project.leadPmId && user.role === 'PM') return true;
      if (
        (user.role === 'PROJECT_DIRECTOR' || user.role === 'SUPER_ADMIN') &&
        isCreator
      ) {
        return true;
      }
      return false;
    }

    // LABOR / SUPPLIER (hoặc không rõ partnerType)
    if (isLeadPm) return true;
    if (!project.leadPmId && user.role === 'PM') return true;
    if (user.role === 'PM' && isCreator) return true;
    if (user.role === 'SITE_SUPERVISOR' && isCreator) return true;
    if (
      (user.role === 'PROJECT_DIRECTOR' || user.role === 'SUPER_ADMIN') &&
      isCreator
    ) {
      return true;
    }
    return false;
  }

  if (user.role !== 'PM' && user.role !== 'SITE_SUPERVISOR') return false;
  return true;
}

/**
 * Quy tắc đầu vào 100% từ hiện trường:
 * Chỉ `PM`, `SITE_SUPERVISOR` (Giám sát) và `SUPER_ADMIN` (Giám đốc chỉ định trực tiếp)
 * được khởi tạo đề xuất Phát sinh / Gửi PO mới.
 * `PURCHASING` KHÔNG tự khởi tạo phát sinh nếu chưa có đề xuất từ PM hoặc Giám sát.
 */
export function canInitiatePoOrAddendumProposal(
  user: Pick<UserAccount, 'role'>
): boolean {
  return (
    user.role === 'PM' ||
    user.role === 'SITE_SUPERVISOR' ||
    user.role === 'SUPER_ADMIN'
  );
}

/**
 * Quyền tự tạo trực tiếp PO phát sinh / phụ lục không qua đề xuất PM/Giám sát:
 * CHỈ DUY NHẤT `SUPER_ADMIN` (Giám đốc trực tiếp chỉ định). `PURCHASING` phải tiếp nhận từ đề xuất PM/GS.
 */
export function canDirectlyCreateAddendumPo(
  user: Pick<UserAccount, 'role'>
): boolean {
  return user.role === 'SUPER_ADMIN';
}

/**
 * Giám sát công trình (thuộc dự án) được tạo PO giới hạn cho Tổ thợ (LABOR) và Vật tư ngoài (SUPPLIER),
 * KHÔNG được tạo hoặc xem nhóm Nhà thầu phụ (SUBCONTRACTOR).
 */
export function canCreateSupervisorLimitedPo(user: UserAccount, project: Project): boolean {
  if (user.role !== 'SITE_SUPERVISOR') return false;
  return isUserMemberOrWarrantyOnProject(user, project);
}

/**
 * Kế toán (hoặc Giám đốc công ty) có quyền kiểm tra & xác nhận duyệt cho phép in PDF Hợp đồng / ĐNTT.
 */
export function canAccountantApproveContractPrint(
  user: UserAccount,
  _project?: Project
): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

export function canMarkPoInstallmentPaid(user: UserAccount, project: Project): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canCreateOtherExpense(user: UserAccount, project: Project): boolean {
  if (isExternalPartner(user)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return project.leadPmId === user.id || project.teamMemberIds.includes(user.id);
}

export function canManagePaymentRequests(user: UserAccount, project: Project): boolean {
  return canManagePurchaseOrders(user, project) || user.role === 'ACCOUNTANT';
}

export function canConfirmPaymentRequestPaid(user: UserAccount, project: Project): boolean {
  return canMarkPoInstallmentPaid(user, project);
}

export function canAdjustPaymentRequestAmount(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

export function isSiteSupervisor(user: UserAccount): boolean {
  return user.role === 'SITE_SUPERVISOR';
}

/**
 * Giám sát công trình KHÔNG được xem tổng giá trị hợp đồng CĐT, dự toán, lợi nhuận,
 * quỹ thưởng dự án, chi phí ngoại giao/quản lý, công nợ nhà thầu phụ khác hoặc bảng thu tiền CĐT.
 */
export function canViewFinancialProjectTotals(
  user: UserAccount,
  _project?: Project
): boolean {
  return user.role !== 'SITE_SUPERVISOR' && !isExternalPartner(user);
}

function isUserMemberOrWarrantyOnProject(
  user: UserAccount,
  project: Project
): boolean {
  if (project.leadPmId === user.id) return true;
  if ((project.teamMemberIds ?? []).includes(user.id)) return true;
  return (project.warrantyIncidents ?? []).some(
    (inc) => inc.assignedSupervisorId === user.id
  );
}

/**
 * Luồng 1: Giám sát công trình (thuộc dự án) tạo đề xuất Tổ thợ / Cửa hàng vật tư ngoài gửi Purchasing.
 * Cấp quản lý (PM phụ trách, GĐDA, Giám đốc) cũng có thể hỗ trợ lập nếu cần.
 */
export function canCreateFieldPoProposal(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  if (!isUserMemberOrWarrantyOnProject(user, project)) return false;
  return user.role === 'SITE_SUPERVISOR' || user.role === 'PM';
}

/**
 * Luồng 2 - Bước 1: Giám sát, Purchasing hoặc PM thuộc dự án đề xuất Tạm ứng / Hoàn ứng gửi PM duyệt.
 */
export function canCreateSiteAdvanceRequest(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (!isUserMemberOrWarrantyOnProject(user, project)) return false;
  return (
    user.role === 'SITE_SUPERVISOR' ||
    user.role === 'PURCHASING' ||
    user.role === 'PM'
  );
}

/**
 * Quyền ghi nhận Chi phí nội bộ (Không qua PO) tại Tab Chi phí & Công nợ:
 * Chỉ dành riêng cho Kế toán (ACCOUNTANT) và Giám đốc công ty (SUPER_ADMIN).
 */
export function canRecordInternalNonPoExpense(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

/**
 * Phân quyền Nhóm 3 trên Tab Chi phí & Công nợ (KT-02):
 * Giám sát (SITE_SUPERVISOR) và Purchasing (trừ khi là Người khởi tạo dự án)
 * bị ẩn hoàn toàn giá trị HĐ CĐT, lợi nhuận, dự toán tổng và bảng công nợ nhà thầu chung —
 * chỉ hiển thị Bảng Theo dõi Tạm ứng & Hoàn ứng Công trường của chính mình.
 */
export function isRestrictedExpensesTabViewer(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SITE_SUPERVISOR') return true;
  if (user.role === 'PURCHASING' && project.createdById !== user.id) return true;
  return false;
}

/**
 * Luồng 2 - Bước 2 & Duyệt chi vượt: Chỉ huy trưởng / PM phụ trách chính, GĐDA phụ trách, Kế toán hoặc Giám đốc.
 */
export function canApproveSiteAdvance(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  if (user.role === 'PM' && project.leadPmId === user.id) {
    return true;
  }
  return false;
}

/**
 * Luồng 2 - Bước 3 & 4 (Chi tiền tạm ứng / Thu hồi tiền thừa / Chi bổ sung): Kế toán hoặc Giám đốc.
 */
export function canDisburseOrReconcileSiteAdvance(
  user: UserAccount,
  _project: Project
): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

/**
 * Phân quyền Xóa & Điều chuyển khoản chi phí / công nợ KT-02 sang dự án khác:
 * 1. Giám đốc công ty (SUPER_ADMIN)
 * 2. Kế toán (ACCOUNTANT) — toàn quyền ngang bằng Giám đốc trên bảng Chi phí & Công nợ
 * 3. PM phụ trách chính của dự án (project.leadPmId === user.id)
 * 4. Người khởi tạo dự án (project.createdById === user.id)
 */
export function canManageOrTransferExpense(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (project.leadPmId && project.leadPmId === user.id) return true;
  if (project.createdById && project.createdById === user.id) return true;
  return false;
}
