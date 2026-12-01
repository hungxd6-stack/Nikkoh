import {
  AcceptanceRecord,
  AppNotification,
  ExpenseItem,
  MaterialItem,
  Project,
  ProjectContractor,
  QuestRoleSlot,
  RoleId,
  SampleItem,
  ScheduleTask,
  UserAccount,
} from '../types/nikkoh';
import {
  BudgetAlertState,
  calculateBonusDistribution,
  diffDays,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateSampleAlert,
  isExpenseApproved,
  MaterialDelayEvaluation,
  Payment70MilestoneEvaluation,
  SampleAlertEvaluation,
} from './calculations';
import { isQuestSlot24hExpired } from './permissions';

export interface OverdueQuestAlertItem {
  role: RoleId;
  missingCount: number;
  unclaimedUserIds: string[];
  openedAt?: string;
}

export interface OverviewTabAlerts {
  overdueQuestSlots: OverdueQuestAlertItem[];
  payment70: Payment70MilestoneEvaluation;
  contractorsAwaitingAccountant: ProjectContractor[];
  hasAnyAlert: boolean;
}

export function evaluateOverviewTabAlerts(
  project: Project,
  nowMs: number = Date.now(),
  referenceDate: string = new Date(nowMs).toISOString().slice(0, 10)
): OverviewTabAlerts {
  const overdueQuestSlots: OverdueQuestAlertItem[] = [];

  if (project.stage === 'OPEN_QUEST_BOARD') {
    for (const slot of project.questSlots) {
      if (!isQuestSlot24hExpired(slot, nowMs)) continue;
      const invited = slot.invitedUserIds ?? [];
      const targetCount = Math.max(slot.requiredCount, invited.length, 1);
      const missingCount = Math.max(0, targetCount - slot.claimedUserIds.length);
      const unclaimedUserIds = invited.filter((uid) => !slot.claimedUserIds.includes(uid));
      if (missingCount > 0 || unclaimedUserIds.length > 0) {
        overdueQuestSlots.push({
          role: slot.role,
          missingCount: Math.max(missingCount, unclaimedUserIds.length),
          unclaimedUserIds,
          openedAt: slot.openedAt,
        });
      }
    }
  }

  const payment70 = evaluatePayment70Milestone(project, referenceDate);
  const contractorsAwaitingAccountant = (project.contractors ?? []).filter(
    (c) => c.status === 'Đã chuyển Kế toán'
  );

  return {
    overdueQuestSlots,
    payment70,
    contractorsAwaitingAccountant,
    hasAnyAlert:
      overdueQuestSlots.length > 0 ||
      payment70.isUrgentOpen ||
      contractorsAwaitingAccountant.length > 0,
  };
}

export interface ExpensesTabAlerts {
  budgetAlerts: BudgetAlertState;
  pendingExpenses: ExpenseItem[];
  overBudgetExpenses: ExpenseItem[];
  firstPendingExpenseId: string | null;
  firstOverBudgetExpenseId: string | null;
  hasAnyAlert: boolean;
}

export function evaluateExpensesTabAlerts(project: Project): ExpensesTabAlerts {
  const budgetAlerts = evaluateBudgetAlerts(project);
  const pendingExpenses = project.expenses.filter((e) => e.approvalStatus === 'Chờ duyệt');

  const overCatSet = new Set(budgetAlerts.overBudgetCategories);
  let overBudgetExpenses = project.expenses.filter(
    (e) => isExpenseApproved(e) && overCatSet.has(e.category)
  );

  // If total budget exceeded (> 100%) but no single category threshold flagged (e.g., PROFIT_TARGET mode),
  // highlight the largest approved expenses as primary drivers so "Đi tới xử lý" always targets a real row.
  if (overBudgetExpenses.length === 0 && budgetAlerts.isOverTotalBudget) {
    overBudgetExpenses = project.expenses
      .filter(isExpenseApproved)
      .slice()
      .sort((a, b) => b.preTaxAmount - a.preTaxAmount);
  }

  return {
    budgetAlerts,
    pendingExpenses,
    overBudgetExpenses,
    firstPendingExpenseId: pendingExpenses[0]?.id ?? null,
    firstOverBudgetExpenseId: overBudgetExpenses[0]?.id ?? null,
    hasAnyAlert:
      budgetAlerts.shouldTriggerAdvanceRequest ||
      budgetAlerts.isOverTotalBudget ||
      budgetAlerts.overBudgetCategories.length > 0 ||
      pendingExpenses.length > 0,
  };
}

export interface MaterialAlertItem {
  material: MaterialItem;
  timing: MaterialDelayEvaluation;
}

export interface SampleAlertItem {
  sample: SampleItem;
  evaluation: SampleAlertEvaluation;
}

export interface MaterialsTabAlerts {
  lateMaterials: MaterialAlertItem[];
  alertSamples: SampleAlertItem[];
  hasAnyAlert: boolean;
}

export function evaluateMaterialsTabAlerts(
  project: Project,
  referenceDate: string = new Date().toISOString().slice(0, 10)
): MaterialsTabAlerts {
  const lateMaterials: MaterialAlertItem[] = [];
  for (const material of project.materials) {
    const timing = evaluateMaterialTiming(material);
    if (timing.isLateOrAtRisk) {
      lateMaterials.push({ material, timing });
    }
  }

  const alertSamples: SampleAlertItem[] = [];
  for (const sample of project.samples) {
    const evaluation = evaluateSampleAlert(sample, referenceDate);
    if (evaluation.alertLevel !== 'none') {
      alertSamples.push({ sample, evaluation });
    }
  }
  alertSamples.sort((a, b) => {
    if (a.evaluation.alertLevel === b.evaluation.alertLevel) return 0;
    return a.evaluation.alertLevel === 'danger' ? -1 : 1;
  });

  return {
    lateMaterials,
    alertSamples,
    hasAnyAlert: lateMaterials.length > 0 || alertSamples.length > 0,
  };
}

export interface DelayedScheduleTaskItem {
  task: ScheduleTask;
  lagPercent: number;
}

export interface ScheduleTabAlerts {
  delayedTasks: DelayedScheduleTaskItem[];
  hasAnyAlert: boolean;
}

export function evaluateScheduleTabAlerts(project: Project): ScheduleTabAlerts {
  const delayedTasks: DelayedScheduleTaskItem[] = project.scheduleTasks
    .filter((t) => t.actualProgress < t.plannedProgress)
    .map((task) => ({
      task,
      lagPercent: task.plannedProgress - task.actualProgress,
    }))
    .sort((a, b) => b.lagPercent - a.lagPercent);

  return {
    delayedTasks,
    hasAnyAlert: delayedTasks.length > 0,
  };
}

export interface SettlementDeadlineAlert {
  level: 'danger' | 'warning';
  settlementDueDate: string;
  daysRemaining: number;
  delayDays: number;
  message: string;
}

export interface HandoverTabAlerts {
  fixRequiredRecords: AcceptanceRecord[];
  settlementAlert: SettlementDeadlineAlert | null;
  hasAnyAlert: boolean;
}

export function evaluateHandoverTabAlerts(
  project: Project,
  acceptanceRecords: AcceptanceRecord[],
  users: UserAccount[],
  referenceDate: string = new Date().toISOString().slice(0, 10)
): HandoverTabAlerts {
  const fixRequiredRecords = acceptanceRecords.filter(
    (r) => r.projectId === project.id && r.status === 'Yêu cầu sửa chữa'
  );

  let settlementAlert: SettlementDeadlineAlert | null = null;
  const isCompletedOrHandedOver =
    project.stage === 'COMPLETED' || project.handoverAccepted || Boolean(project.completedDate);

  if (isCompletedOrHandedOver && !project.settlementCompletedDate) {
    const bonusSummary = calculateBonusDistribution(project, users, referenceDate);
    if (bonusSummary.settlementDueDate) {
      const daysRemaining = diffDays(bonusSummary.settlementDueDate, referenceDate);
      if (daysRemaining < 0 || bonusSummary.settlementDelayDays > 0) {
        const delayDays = Math.max(bonusSummary.settlementDelayDays, Math.abs(daysRemaining));
        settlementAlert = {
          level: 'danger',
          settlementDueDate: bonusSummary.settlementDueDate,
          daysRemaining,
          delayDays,
          message: `Quá hạn quyết toán ${delayDays} ngày (Hạn chót ${bonusSummary.settlementDueDate}) — cần hoàn tất quyết toán ngay để tránh phạt 1%/tháng lợi nhuận.`,
        };
      } else if (daysRemaining <= 7) {
        settlementAlert = {
          level: 'warning',
          settlementDueDate: bonusSummary.settlementDueDate,
          daysRemaining,
          delayDays: 0,
          message: `Còn ${daysRemaining} ngày đến hạn quyết toán 30 ngày (Mốc ${bonusSummary.settlementDueDate}).`,
        };
      }
    }
  }

  return {
    fixRequiredRecords,
    settlementAlert,
    hasAnyAlert: fixRequiredRecords.length > 0 || settlementAlert !== null,
  };
}

export function isNotificationForUser(
  notification: AppNotification,
  user: Pick<UserAccount, 'id' | 'role'>
): boolean {
  if (notification.targetUserIds && notification.targetUserIds.length > 0) {
    return notification.targetUserIds.includes(user.id);
  }
  return notification.targetRoles.includes(user.role);
}

export function filterNotificationsForUser(
  notifications: AppNotification[],
  user: Pick<UserAccount, 'id' | 'role'>
): AppNotification[] {
  return notifications.filter((n) => isNotificationForUser(n, user));
}

export function resolveNotificationRecipientEmails(
  notification: AppNotification,
  users: UserAccount[]
): string[] {
  const activeUsers = users.filter((u) => u.status === 'ACTIVE' && Boolean(u.email?.trim()));
  const matched =
    notification.targetUserIds && notification.targetUserIds.length > 0
      ? activeUsers.filter((u) => notification.targetUserIds!.includes(u.id))
      : activeUsers.filter((u) => notification.targetRoles.includes(u.role));

  return Array.from(
    new Set(
      matched
        .map((u) => u.email.trim().toLowerCase())
        .filter((email) => email.includes('@'))
    )
  );
}

export function getUnclaimedQuestSlotSummary(slot: QuestRoleSlot, nowMs: number = Date.now()): {
  isExpired24h: boolean;
  missingCount: number;
} {
  const target = Math.max(slot.requiredCount, (slot.invitedUserIds ?? []).length, 1);
  return {
    isExpired24h: isQuestSlot24hExpired(slot, nowMs),
    missingCount: Math.max(0, target - slot.claimedUserIds.length),
  };
}
