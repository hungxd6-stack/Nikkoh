import {
  ExpenseCategory,
  ExpenseItem,
  MaterialItem,
  Project,
  ProjectInfoBudgetUpdate,
  SampleItem,
  ScheduleTask,
  UserAccount,
} from '../types/nikkoh';

export const SMALL_PROJECT_THRESHOLD_VND = 1_000_000_000;

export function isAutoSmallProject(contractValue: number): boolean {
  return contractValue > 0 && contractValue < SMALL_PROJECT_THRESHOLD_VND;
}

export function calculateExpenseAfterTax(item: Pick<ExpenseItem, 'preTaxAmount' | 'vatPercent' | 'tncnPercent'>): number {
  const vatAmount = item.preTaxAmount * (item.vatPercent / 100);
  const tncnAmount = item.preTaxAmount * (item.tncnPercent / 100);
  return Math.round(item.preTaxAmount + vatAmount + tncnAmount);
}

export function getEffectiveContractValue(project: Project): number {
  const variationsTotal = project.contractVariations.reduce((sum, v) => sum + v.amount, 0);
  return project.contractValue + variationsTotal;
}

export function getInitialBudgetTotal(project: Project): number {
  return (
    project.estimatedSubcontractorCost +
    project.estimatedMaterialCost +
    project.managementCost +
    project.diplomaticCost
  );
}

function normalizeNonNegativeVnd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function normalizePercentage(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * 100) / 100;
}

export function applyProjectInfoBudgetUpdate(
  project: Project,
  updates: ProjectInfoBudgetUpdate
): Project {
  const contractValue = normalizeNonNegativeVnd(updates.contractValue);
  const estimatedSubcontractorCost = normalizeNonNegativeVnd(updates.estimatedSubcontractorCost);
  const estimatedMaterialCost = normalizeNonNegativeVnd(updates.estimatedMaterialCost);
  const managementCost = normalizeNonNegativeVnd(updates.managementCost);
  const diplomaticCost = normalizeNonNegativeVnd(updates.diplomaticCost);
  const expectedProfitMargin = normalizePercentage(updates.expectedProfitMargin, 0, 100);
  const bonusPoolRate = normalizePercentage(updates.bonusPoolRate, 0, 50);
  const suppliers = updates.suppliers.map((s) => s.trim()).filter(Boolean);

  return {
    ...project,
    name: updates.name.trim(),
    client: updates.client.trim(),
    location: updates.location.trim(),
    startDate: updates.startDate,
    endDate: updates.endDate,
    contractValue,
    estimatedSubcontractorCost,
    estimatedMaterialCost,
    managementCost,
    diplomaticCost,
    expectedProfitMargin,
    bonusPoolRate,
    suppliers,
    isAutoSmallProject: isAutoSmallProject(contractValue),
  };
}

export function isExpenseApproved(item: Pick<ExpenseItem, 'approvalStatus'>): boolean {
  return item.approvalStatus !== 'Chờ duyệt' && item.approvalStatus !== 'Từ chối';
}

export function getTotalExpensesAfterTax(project: Project): number {
  return project.expenses
    .filter(isExpenseApproved)
    .reduce((sum, e) => sum + calculateExpenseAfterTax(e), 0);
}

export function getTotalExpensesPreTax(project: Project): number {
  return project.expenses
    .filter(isExpenseApproved)
    .reduce((sum, e) => sum + e.preTaxAmount, 0);
}

export interface BudgetAlertState {
  initialBudget: number;
  actualTotal: number;
  utilizationPercent: number;
  shouldTriggerAdvanceRequest: boolean; // >= 67%
  isOverTotalBudget: boolean;          // > 100%
  overBudgetCategories: ExpenseCategory[];
}

export function evaluateBudgetAlerts(project: Project): BudgetAlertState {
  const initialBudget = getInitialBudgetTotal(project);
  const actualTotal = getTotalExpensesAfterTax(project);
  const utilizationPercent = initialBudget > 0 ? Math.round((actualTotal / initialBudget) * 1000) / 10 : 0;

  const categoryBudgets: Partial<Record<ExpenseCategory, number>> = {
    'Thầu phụ thi công': project.estimatedSubcontractorCost,
    'Vật tư hoàn thiện': project.estimatedMaterialCost,
    'Chi phí quản lý': project.managementCost,
    'Chi phí ngoại giao': project.diplomaticCost,
  };

  const categoryTotals: Partial<Record<ExpenseCategory, number>> = {};
  for (const exp of project.expenses.filter(isExpenseApproved)) {
    categoryTotals[exp.category] = (categoryTotals[exp.category] ?? 0) + calculateExpenseAfterTax(exp);
  }

  const overBudgetCategories: ExpenseCategory[] = [];
  for (const [cat, limit] of Object.entries(categoryBudgets) as [ExpenseCategory, number][]) {
    if (limit > 0 && (categoryTotals[cat] ?? 0) > limit) {
      overBudgetCategories.push(cat);
    }
  }

  return {
    initialBudget,
    actualTotal,
    utilizationPercent,
    shouldTriggerAdvanceRequest: utilizationPercent >= 67,
    isOverTotalBudget: initialBudget > 0 && actualTotal > initialBudget,
    overBudgetCategories,
  };
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00`).getTime();
  const b = new Date(`${dateB}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / (1000 * 3600 * 24));
}

export interface MaterialDelayEvaluation {
  estimatedArrivalDate: string;
  bufferDays: number; // positive means arrives early, negative means late
  isLateOrAtRisk: boolean; // true if bufferDays <= 3 and not yet on site
  statusLabel: 'Đúng hạn' | 'Cảnh báo cận hạn (<= 3 ngày)' | 'Trễ tiến độ';
}

/**
 * Tự động tính Ngày đặt hàng + Thời gian SX.
 * Nếu trễ hoặc sát Ngày cần có mặt tại công trường trong vòng 3 ngày -> cảnh báo đỏ.
 */
export function evaluateMaterialTiming(item: MaterialItem): MaterialDelayEvaluation {
  if (item.status === 'Đã tới công trường') {
    const est = item.orderDate ? addDaysToDateStr(item.orderDate, item.productionDays) : item.requiredOnSiteDate;
    return {
      estimatedArrivalDate: est,
      bufferDays: 99,
      isLateOrAtRisk: false,
      statusLabel: 'Đúng hạn',
    };
  }
  if (!item.orderDate || !item.requiredOnSiteDate) {
    return {
      estimatedArrivalDate: '',
      bufferDays: 0,
      isLateOrAtRisk: false,
      statusLabel: 'Đúng hạn',
    };
  }
  const estimatedArrivalDate = addDaysToDateStr(item.orderDate, item.productionDays);
  const bufferDays = diffDays(item.requiredOnSiteDate, estimatedArrivalDate);
  if (bufferDays < 0) {
    return {
      estimatedArrivalDate,
      bufferDays,
      isLateOrAtRisk: true,
      statusLabel: 'Trễ tiến độ',
    };
  }
  if (bufferDays <= 3) {
    return {
      estimatedArrivalDate,
      bufferDays,
      isLateOrAtRisk: true,
      statusLabel: 'Cảnh báo cận hạn (<= 3 ngày)',
    };
  }
  return {
    estimatedArrivalDate,
    bufferDays,
    isLateOrAtRisk: false,
    statusLabel: 'Đúng hạn',
  };
}

export interface SampleAlertEvaluation {
  alertLevel: 'none' | 'warning' | 'danger';
  reason: string;
}

/**
 * Cảnh báo mẫu:
 * - Tô Vàng/Cam mẫu "Chưa trình" khi sát hạn phản hồi / đặt hàng SX (<= 5 ngày).
 * - Tô Đỏ nếu quá Hạn phản hồi mà Chủ đầu tư chưa duyệt.
 */
export function evaluateSampleAlert(sample: SampleItem, referenceDate: string): SampleAlertEvaluation {
  if (sample.status === 'Đã duyệt - Approved') {
    return { alertLevel: 'none', reason: '' };
  }
  if (sample.responseDueDate) {
    const daysLeft = diffDays(sample.responseDueDate, referenceDate);
    if (daysLeft < 0) {
      return {
        alertLevel: 'danger',
        reason: `Quá hạn phản hồi ${Math.abs(daysLeft)} ngày`,
      };
    }
    if (sample.status === 'Chưa trình' && daysLeft <= 5) {
      return {
        alertLevel: 'warning',
        reason: `Chưa trình · còn ${daysLeft} ngày tới hạn`,
      };
    }
  }
  if (sample.status === 'Yêu cầu trình lại - Revise & Resubmit') {
    return {
      alertLevel: 'warning',
      reason: 'Cần trình lại mẫu theo góp ý CĐT',
    };
  }
  return { alertLevel: 'none', reason: '' };
}

export interface BonusDistributionRow {
  slotKey: string;
  roleId?: UserAccount['role'] | 'RESERVE';
  roleLabel: string;
  userId?: string | null;
  userName: string;
  sharePercentOfPool: number;
  baseBonus: number;
  excessBonus: number;
  grossBonus: number;
  schedulePenalty: number;
  budgetPenalty: number;
  settlementPenalty: number;
  preTaxBonus: number;
  tncnRate: number;
  tncnAmount: number;
  netBonus: number;
  /** @deprecated Alias of preTaxBonus or netBonus for backward table summary */
  amount: number;
}

export interface ProjectBonusSummary {
  effectiveContractValue: number;
  initialBudget: number;
  actualCost: number;
  projectedTotalCost: number;
  netProfit: number;
  netProfitMargin: number;
  standardProfit25: number;
  isExceedingStandard: boolean;
  excessProfitAmount: number;
  excessProfitPercent: number;
  bonusPoolRate: number;
  baseTeamBonusPool: number;
  excessTeamBonusPool: number;
  companyExcessShare: number;
  bonusPoolAmount: number;
  isDirectPMMode: boolean;
  modeLabel: string;

  // Step 2: Real-time tracking indicators & penalties
  currentExpectedEndDate: string;
  scheduleDelayDays: number;
  totalSchedulePenalty: number;
  overBudgetAmount: number;
  totalBudgetPenalty: number;
  settlementDueDate: string;
  settlementRefDate: string;
  settlementDelayDays: number;
  settlementDelayMonths: number;
  totalSettlementPenalty: number;

  rows: BonusDistributionRow[];
}

export interface PersonalBonusCashflow {
  roleLabel: string;
  userName: string;
  sharePercentOfPool: number;
  baseBonus: number;
  excessBonus: number;
  schedulePenalty: number;
  budgetPenalty: number;
  settlementPenalty: number;
  preTaxBonus: number;
  tncnRate: number;
  tncnAmount: number;
  netBonus: number;
}

/**
 * Logic tính Thưởng dự kiến & Khấu trừ Real-time (3 Bước):
 * - Bước 1: Quỹ thưởng cơ bản (10%-15% trên lợi nhuận trong chuẩn 25%) + Vượt chuẩn (>25%): 70% Công ty / 30% Team.
 *   - Trường hợp 1 (Có GĐDA): GĐDA 35%, PM 25%, Giám sát 15%, QS 10%, Kế toán-Admin 10%, Dự phòng 5%.
 *   - Trường hợp 2 (Không có GĐDA - Giao thẳng PM): PM 40%, QS 25%, Giám sát 25%, Kế toán 10%.
 * - Bước 2: Khấu trừ chậm tiến độ (0.1%/ngày * HĐ), vượt dự toán (100% phần vượt), chậm quyết toán (1%/tháng * Lợi nhuận).
 * - Bước 3: Thuế TNCN tạm tính (mặc định 10% hoặc cấu hình account) & Thực nhận Net.
 */
export function calculateBonusDistribution(
  project: Project,
  users: UserAccount[],
  referenceDate?: string
): ProjectBonusSummary {
  const effectiveContractValue = getEffectiveContractValue(project);
  const initialBudget = getInitialBudgetTotal(project);
  const actualCost = getTotalExpensesAfterTax(project);
  const isCompleted = project.stage === 'COMPLETED' || project.handoverAccepted;
  const projectedTotalCost = isCompleted ? actualCost : Math.max(initialBudget, actualCost);
  const netProfit = Math.max(0, effectiveContractValue - projectedTotalCost);
  const netProfitMargin =
    effectiveContractValue > 0
      ? Math.round((netProfit / effectiveContractValue) * 1000) / 10
      : 0;

  const standardProfit25 = Math.round(effectiveContractValue * 0.25);
  const isExceedingStandard = netProfit > standardProfit25;
  const excessProfitAmount = Math.max(0, netProfit - standardProfit25);
  const excessProfitPercent =
    effectiveContractValue > 0
      ? Math.round((excessProfitAmount / effectiveContractValue) * 1000) / 10
      : 0;

  const baseTeamBonusPool = isExceedingStandard
    ? Math.round(standardProfit25 * (project.bonusPoolRate / 100))
    : Math.round(netProfit * (project.bonusPoolRate / 100));
  const excessTeamBonusPool = isExceedingStandard ? Math.round(excessProfitAmount * 0.3) : 0;
  const companyExcessShare = isExceedingStandard
    ? Math.max(0, excessProfitAmount - excessTeamBonusPool)
    : 0;
  const bonusPoolAmount = baseTeamBonusPool + excessTeamBonusPool;

  // Step 2 metrics
  const taskEnds = project.scheduleTasks
    .map((t) => t.actualEnd || t.plannedEnd)
    .filter(Boolean)
    .sort();
  const maxTaskEnd = taskEnds.length > 0 ? taskEnds[taskEnds.length - 1] : '';
  const currentExpectedEndDate =
    project.completedDate ||
    project.expectedCompletionDate ||
    (maxTaskEnd && maxTaskEnd > project.endDate ? maxTaskEnd : project.endDate);

  const scheduleDelayDays =
    currentExpectedEndDate && project.endDate
      ? Math.max(0, diffDays(currentExpectedEndDate, project.endDate))
      : 0;
  const totalSchedulePenalty =
    scheduleDelayDays > 0 ? Math.round(scheduleDelayDays * 0.001 * effectiveContractValue) : 0;

  const overBudgetAmount = Math.max(0, actualCost - initialBudget);
  const totalBudgetPenalty = Math.round(overBudgetAmount);

  const settlementDueDays = project.settlementDueDays ?? 30;
  const settlementBaseDate = project.completedDate || currentExpectedEndDate || project.endDate;
  const settlementDueDate = addDaysToDateStr(settlementBaseDate, settlementDueDays);
  const todayStr = referenceDate ?? new Date().toISOString().slice(0, 10);
  const settlementRefDate =
    project.settlementCompletedDate || (isCompleted ? todayStr : '');
  const settlementDelayDays =
    settlementRefDate && settlementDueDate
      ? Math.max(0, diffDays(settlementRefDate, settlementDueDate))
      : 0;
  const settlementDelayMonths =
    settlementDelayDays > 0 ? Math.round((settlementDelayDays / 30) * 100) / 100 : 0;
  const totalSettlementPenalty =
    settlementDelayMonths > 0 ? Math.round(settlementDelayMonths * 0.01 * netProfit) : 0;

  const findUserByRole = (
    role: UserAccount['role'],
    preferredId?: string | null
  ): UserAccount | undefined => {
    if (preferredId) {
      const u = users.find((x) => x.id === preferredId);
      if (u) return u;
    }
    return users.find((u) => project.teamMemberIds.includes(u.id) && u.role === role);
  };

  const isDirectPMMode = project.isDirectPM || !project.directorId;

  interface RoleSplitDef {
    slotKey: string;
    roleId: UserAccount['role'] | 'RESERVE';
    roleLabel: string;
    user?: UserAccount;
    userNameOverride?: string;
    pct: number;
    schedPenPct: number;
    budgetPenPct: number;
    settlePenPct: number;
  }

  let defs: RoleSplitDef[];

  if (isDirectPMMode) {
    const pmUser = findUserByRole('PM', project.leadPmId);
    const qsUser = findUserByRole('QS');
    const gsUser = findUserByRole('SITE_SUPERVISOR');
    const ktUser = findUserByRole('ACCOUNTANT');

    defs = [
      {
        slotKey: 'PM',
        roleId: 'PM',
        roleLabel: 'PM phụ trách chính (Không GĐDA)',
        user: pmUser,
        pct: 40,
        schedPenPct: 60,
        budgetPenPct: 100,
        settlePenPct: 70,
      },
      {
        slotKey: 'QS',
        roleId: 'QS',
        roleLabel: 'QS (Khối lượng & Quyết toán)',
        user: qsUser,
        pct: 25,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
      {
        slotKey: 'SITE_SUPERVISOR',
        roleId: 'SITE_SUPERVISOR',
        roleLabel: 'Giám sát công trình',
        user: gsUser,
        pct: 25,
        schedPenPct: 40,
        budgetPenPct: 0,
        settlePenPct: 30,
      },
      {
        slotKey: 'ACCOUNTANT',
        roleId: 'ACCOUNTANT',
        roleLabel: 'Kế toán dự án',
        user: ktUser,
        pct: 10,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
    ];
  } else {
    const gdUser = findUserByRole('PROJECT_DIRECTOR', project.directorId);
    const pmUser = findUserByRole('PM', project.leadPmId);
    const gsUser = findUserByRole('SITE_SUPERVISOR');
    const qsUser = findUserByRole('QS');
    const ktUser = findUserByRole('ACCOUNTANT');
    const adUser = findUserByRole('ADMIN');
    const hasBothKtAndAdmin = Boolean(ktUser && adUser);

    defs = [
      {
        slotKey: 'PROJECT_DIRECTOR',
        roleId: 'PROJECT_DIRECTOR',
        roleLabel: 'Giám đốc dự án (GĐDA)',
        user: gdUser,
        pct: 35,
        schedPenPct: 50,
        budgetPenPct: 70,
        settlePenPct: 60,
      },
      {
        slotKey: 'PM',
        roleId: 'PM',
        roleLabel: 'Quản lý dự án (PM)',
        user: pmUser,
        pct: 25,
        schedPenPct: 30,
        budgetPenPct: 30,
        settlePenPct: 25,
      },
      {
        slotKey: 'SITE_SUPERVISOR',
        roleId: 'SITE_SUPERVISOR',
        roleLabel: 'Giám sát công trình',
        user: gsUser,
        pct: 15,
        schedPenPct: 20,
        budgetPenPct: 0,
        settlePenPct: 15,
      },
      {
        slotKey: 'QS',
        roleId: 'QS',
        roleLabel: 'QS (Khối lượng & Quyết toán)',
        user: qsUser,
        pct: 10,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
      ...(hasBothKtAndAdmin
        ? [
            {
              slotKey: 'ACCOUNTANT',
              roleId: 'ACCOUNTANT' as const,
              roleLabel: 'Kế toán (Nhóm Kế toán - Admin 10%)',
              user: ktUser,
              pct: 5,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
            {
              slotKey: 'ADMIN',
              roleId: 'ADMIN' as const,
              roleLabel: 'Admin (Nhóm Kế toán - Admin 10%)',
              user: adUser,
              pct: 5,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
          ]
        : [
            {
              slotKey: 'ACCOUNTANT_ADMIN',
              roleId: (ktUser ? 'ACCOUNTANT' : 'ADMIN') as UserAccount['role'],
              roleLabel: 'Kế toán - Admin dự án',
              user: ktUser ?? adUser,
              pct: 10,
              schedPenPct: 0,
              budgetPenPct: 0,
              settlePenPct: 0,
            },
          ]),
      {
        slotKey: 'RESERVE',
        roleId: 'RESERVE',
        roleLabel: 'Quỹ dự phòng team',
        userNameOverride: 'Quỹ dự phòng (Điều phối)',
        pct: 5,
        schedPenPct: 0,
        budgetPenPct: 0,
        settlePenPct: 0,
      },
    ];
  }

  const rows: BonusDistributionRow[] = defs.map((def) => {
    const baseBonus = Math.round((baseTeamBonusPool * def.pct) / 100);
    const excessBonus = Math.round((excessTeamBonusPool * def.pct) / 100);
    const grossBonus = baseBonus + excessBonus;

    const schedulePenalty = Math.round((totalSchedulePenalty * def.schedPenPct) / 100);
    const budgetPenalty = Math.round((totalBudgetPenalty * def.budgetPenPct) / 100);
    const settlementPenalty = Math.round((totalSettlementPenalty * def.settlePenPct) / 100);

    const totalPenalty = schedulePenalty + budgetPenalty + settlementPenalty;
    const preTaxBonus = Math.max(0, grossBonus - totalPenalty);
    const tncnRate = def.roleId === 'RESERVE' ? 0 : def.user?.personalTaxRate ?? 10;
    const tncnAmount = Math.round((preTaxBonus * tncnRate) / 100);
    const netBonus = Math.max(0, preTaxBonus - tncnAmount);

    return {
      slotKey: def.slotKey,
      roleId: def.roleId,
      roleLabel: def.roleLabel,
      userId: def.user?.id ?? null,
      userName: def.userNameOverride ?? def.user?.name ?? 'Chưa phân công',
      sharePercentOfPool: def.pct,
      baseBonus,
      excessBonus,
      grossBonus,
      schedulePenalty,
      budgetPenalty,
      settlementPenalty,
      preTaxBonus,
      tncnRate,
      tncnAmount,
      netBonus,
      amount: netBonus,
    };
  });

  return {
    effectiveContractValue,
    initialBudget,
    actualCost,
    projectedTotalCost,
    netProfit,
    netProfitMargin,
    standardProfit25,
    isExceedingStandard,
    excessProfitAmount,
    excessProfitPercent,
    bonusPoolRate: project.bonusPoolRate,
    baseTeamBonusPool,
    excessTeamBonusPool,
    companyExcessShare,
    bonusPoolAmount,
    isDirectPMMode,
    modeLabel: isDirectPMMode
      ? 'Trường hợp 2: Dự án giao thẳng PM (Không có GĐDA)'
      : 'Trường hợp 1: Dự án tiêu chuẩn (Có GĐDA điều phối)',
    currentExpectedEndDate,
    scheduleDelayDays,
    totalSchedulePenalty,
    overBudgetAmount,
    totalBudgetPenalty,
    settlementDueDate,
    settlementRefDate,
    settlementDelayDays,
    settlementDelayMonths,
    totalSettlementPenalty,
    rows,
  };
}

export function getPersonalBonusForUser(
  summary: ProjectBonusSummary,
  project: Project,
  user: UserAccount
): PersonalBonusCashflow {
  const matched =
    summary.rows.find((r) => r.userId === user.id) ??
    summary.rows.find((r) => r.roleId === user.role);

  if (matched) {
    return {
      roleLabel: matched.roleLabel,
      userName: user.name,
      sharePercentOfPool: matched.sharePercentOfPool,
      baseBonus: matched.baseBonus,
      excessBonus: matched.excessBonus,
      schedulePenalty: matched.schedulePenalty,
      budgetPenalty: matched.budgetPenalty,
      settlementPenalty: matched.settlementPenalty,
      preTaxBonus: matched.preTaxBonus,
      tncnRate: user.personalTaxRate ?? matched.tncnRate ?? 10,
      tncnAmount: matched.tncnAmount,
      netBonus: matched.netBonus,
    };
  }

  const isInTeam =
    project.directorId === user.id ||
    project.leadPmId === user.id ||
    project.teamMemberIds.includes(user.id);

  return {
    roleLabel: isInTeam ? 'Thành viên hỗ trợ (Quỹ dự phòng / Chưa có tỷ lệ cứng)' : 'Không thuộc quỹ thưởng trực tiếp',
    userName: user.name,
    sharePercentOfPool: 0,
    baseBonus: 0,
    excessBonus: 0,
    schedulePenalty: 0,
    budgetPenalty: 0,
    settlementPenalty: 0,
    preTaxBonus: 0,
    tncnRate: user.personalTaxRate ?? 10,
    tncnAmount: 0,
    netBonus: 0,
  };
}

export const BONUS_POPUP_ELIGIBLE_ROLES: UserAccount['role'][] = [
  'PROJECT_DIRECTOR',
  'PM',
  'QS',
  'SITE_SUPERVISOR',
  'ACCOUNTANT',
];

export function shouldAutoShowBonusPopup(project: Project, user: UserAccount): boolean {
  if (!BONUS_POPUP_ELIGIBLE_ROLES.includes(user.role)) return false;
  if (project.stage !== 'IN_EXECUTION' && project.stage !== 'COMPLETED') return false;
  return (
    project.directorId === user.id ||
    project.leadPmId === user.id ||
    project.teamMemberIds.includes(user.id)
  );
}

export interface ScheduleVarianceSummary {
  totalTasks: number;
  avgPlannedProgress: number;
  avgActualProgress: number;
  variancePercent: number;
  delayedTasksCount: number;
  completedTasksCount: number;
}

export function evaluateScheduleVariance(tasks: ScheduleTask[]): ScheduleVarianceSummary {
  if (tasks.length === 0) {
    return {
      totalTasks: 0,
      avgPlannedProgress: 0,
      avgActualProgress: 0,
      variancePercent: 0,
      delayedTasksCount: 0,
      completedTasksCount: 0,
    };
  }
  const avgPlanned = Math.round(tasks.reduce((s, t) => s + t.plannedProgress, 0) / tasks.length);
  const avgActual = Math.round(tasks.reduce((s, t) => s + t.actualProgress, 0) / tasks.length);
  const delayedTasksCount = tasks.filter((t) => t.actualProgress < t.plannedProgress).length;
  const completedTasksCount = tasks.filter((t) => t.actualProgress >= 100).length;
  return {
    totalTasks: tasks.length,
    avgPlannedProgress: avgPlanned,
    avgActualProgress: avgActual,
    variancePercent: avgActual - avgPlanned,
    delayedTasksCount,
    completedTasksCount,
  };
}

export type GanttDragMode = 'move' | 'resize-start' | 'resize-end';

export function getTaskDurationDays(startDate: string, endDate: string): number {
  return Math.max(1, diffDays(endDate, startDate) + 1);
}

export function applyGanttDragDelta(
  startDate: string,
  endDate: string,
  mode: GanttDragMode,
  deltaDays: number
): { plannedStart: string; plannedEnd: string } {
  if (!startDate || !endDate || deltaDays === 0) {
    return { plannedStart: startDate, plannedEnd: endDate };
  }

  if (mode === 'move') {
    return {
      plannedStart: addDaysToDateStr(startDate, deltaDays),
      plannedEnd: addDaysToDateStr(endDate, deltaDays),
    };
  }

  if (mode === 'resize-start') {
    const candidateStart = addDaysToDateStr(startDate, deltaDays);
    if (diffDays(endDate, candidateStart) < 0) {
      return { plannedStart: endDate, plannedEnd: endDate };
    }
    return { plannedStart: candidateStart, plannedEnd: endDate };
  }

  // resize-end
  const candidateEnd = addDaysToDateStr(endDate, deltaDays);
  if (diffDays(candidateEnd, startDate) < 0) {
    return { plannedStart: startDate, plannedEnd: startDate };
  }
  return { plannedStart: startDate, plannedEnd: candidateEnd };
}

export function getGanttTimelineDates(
  tasks: ScheduleTask[],
  fallbackStart: string,
  fallbackEnd: string
): { timelineStart: string; timelineEnd: string; dates: string[] } {
  const starts = tasks.map((t) => t.plannedStart).filter(Boolean).sort();
  const ends = tasks.map((t) => t.plannedEnd).filter(Boolean).sort();
  const rawStart = starts[0] || fallbackStart;
  const rawEnd = ends[ends.length - 1] || fallbackEnd;

  const timelineStart = addDaysToDateStr(rawStart, -2);
  const timelineEnd = addDaysToDateStr(rawEnd, 3);
  const totalDays = Math.max(7, Math.min(240, diffDays(timelineEnd, timelineStart) + 1));

  const dates: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    dates.push(addDaysToDateStr(timelineStart, i));
  }
  return {
    timelineStart,
    timelineEnd: dates[dates.length - 1] || timelineEnd,
    dates,
  };
}

