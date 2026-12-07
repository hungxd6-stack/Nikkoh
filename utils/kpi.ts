import { AcceptanceRecord, Project, UserAccount } from '../types/nikkoh';
import {
  diffDays,
  evaluateScheduleVariance,
  getInitialBudgetTotal,
  getTotalExpensesAfterTax,
} from './calculations';
import { getRoleShortLabel } from './formatters';
import { getProjectTabStatus } from './permissions';

export type StaffKpiRank = 'A' | 'B' | 'C';

export interface StaffProjectKpiRow {
  projectId: string;
  projectCode: string;
  projectName: string;
  client: string;
  roleInProject: string;
  plannedEndDate: string;
  completedDate: string;
  isCompleted: boolean;
  onTimeRate: number;
  qaScore: number;
  budgetDisciplineRate: number;
  initialBudget: number;
  actualCost: number;
  delayDays: number;
  statusLabel: string;
}

export interface StaffKpiSummary {
  staffId: string;
  trustScore: number;
  rank: StaffKpiRank;
  rankLabel: string;
  onTimeRate: number;
  qaScore: number;
  runningProjectsCount: number;
  completedProjectsCount: number;
  budgetDisciplineRate: number;
  showsBudgetDiscipline: boolean;
  projectHistory: StaffProjectKpiRow[];
}

export function getKpiRank(score: number): { rank: StaffKpiRank; rankLabel: string } {
  if (score >= 90) {
    return { rank: 'A', rankLabel: 'Hạng A' };
  }
  if (score >= 75) {
    return { rank: 'B', rankLabel: 'Hạng B' };
  }
  return { rank: 'C', rankLabel: 'Hạng C' };
}

function clampScore(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

function getStaffRoleInProject(staff: UserAccount, project: Project): string {
  if (project.directorId === staff.id) return 'Giám đốc dự án';
  if (project.leadPmId === staff.id) return 'PM phụ trách chính';
  return getRoleShortLabel(staff.role);
}

function computeProjectQaScore(
  project: Project,
  staff: UserAccount,
  acceptanceRecords: AcceptanceRecord[]
): number {
  const projAcceptance = acceptanceRecords.filter((r) => r.projectId === project.id);
  const warrantyPenalty = (project.warrantyIncidents ?? []).reduce((sum, inc) => {
    if (inc.severity === 'Nghiêm trọng') return sum + 10;
    if (inc.severity === 'Trung bình') return sum + 5;
    return sum + 2;
  }, 0);

  if (projAcceptance.length > 0) {
    const passed = projAcceptance.filter((r) => r.status === 'Đạt').length;
    const fixNeeded = projAcceptance.filter((r) => r.status === 'Yêu cầu sửa chữa').length;
    const baseRatio = Math.round((passed / projAcceptance.length) * 100);
    return clampScore(baseRatio - fixNeeded * 5 - warrantyPenalty);
  }

  if (warrantyPenalty > 0) {
    return clampScore((staff.qaScore || 95) - warrantyPenalty);
  }
  return clampScore(staff.qaScore || 90);
}

export function calculateStaffKpiSummary(
  staff: UserAccount,
  projects: Project[],
  acceptanceRecords: AcceptanceRecord[] = []
): StaffKpiSummary {
  const participatedProjects = projects.filter(
    (p) =>
      p.directorId === staff.id ||
      p.leadPmId === staff.id ||
      p.teamMemberIds.includes(staff.id)
  );

  const activeProjects = participatedProjects.filter(
    (p) => getProjectTabStatus(p) === 'ACTIVE'
  );
  const completedProjects = participatedProjects.filter(
    (p) => getProjectTabStatus(p) === 'COMPLETED'
  );

  const projectHistory: StaffProjectKpiRow[] = participatedProjects.map((p) => {
    const isCompleted = getProjectTabStatus(p) === 'COMPLETED';
    const actualEnd = p.completedDate || p.endDate;
    const delayDays =
      isCompleted && p.endDate && actualEnd
        ? Math.max(0, diffDays(actualEnd, p.endDate))
        : 0;

    let onTimeRate = clampScore(staff.onTimeRate);
    if (isCompleted) {
      onTimeRate = delayDays === 0 ? 100 : clampScore(100 - delayDays * 2);
    } else if (p.scheduleTasks.length > 0) {
      const sched = evaluateScheduleVariance(p.scheduleTasks);
      onTimeRate =
        sched.variancePercent >= 0
          ? 100
          : clampScore(100 + sched.variancePercent);
    }

    const qaScore = computeProjectQaScore(p, staff, acceptanceRecords);
    const initialBudget = getInitialBudgetTotal(p);
    const actualCost = getTotalExpensesAfterTax(p);

    let budgetDisciplineRate = 100;
    if (initialBudget > 0 && actualCost > initialBudget) {
      const overRatio = (actualCost - initialBudget) / initialBudget;
      budgetDisciplineRate = clampScore((1 - overRatio) * 100);
    }

    const statusLabel = isCompleted
      ? delayDays === 0
        ? 'Hoàn thành đúng hạn'
        : `Hoàn thành trễ ${delayDays} ngày`
      : getProjectTabStatus(p) === 'ACTIVE'
      ? 'Đang thi công'
      : 'Chờ triển khai';

    return {
      projectId: p.id,
      projectCode: p.code,
      projectName: p.name,
      client: p.client,
      roleInProject: getStaffRoleInProject(staff, p),
      plannedEndDate: p.endDate,
      completedDate: isCompleted ? actualEnd : '',
      isCompleted,
      onTimeRate,
      qaScore,
      budgetDisciplineRate,
      initialBudget,
      actualCost,
      delayDays,
      statusLabel,
    };
  });

  const completedHistory = projectHistory.filter((row) => row.isCompleted);
  const runningProjectsCount = activeProjects.length;
  const completedProjectsCount = Math.max(
    staff.completedCount ?? 0,
    completedHistory.length
  );

  const onTimeRate =
    completedHistory.length > 0
      ? clampScore(
          completedHistory.reduce((s, r) => s + r.onTimeRate, 0) /
            completedHistory.length
        )
      : clampScore(staff.onTimeRate);

  const qaScore =
    completedHistory.length > 0
      ? clampScore(
          completedHistory.reduce((s, r) => s + r.qaScore, 0) /
            completedHistory.length
        )
      : clampScore(staff.qaScore);

  const budgetDisciplineRate =
    completedHistory.length > 0
      ? clampScore(
          completedHistory.reduce((s, r) => s + r.budgetDisciplineRate, 0) /
            completedHistory.length
        )
      : projectHistory.length > 0
      ? clampScore(
          projectHistory.reduce((s, r) => s + r.budgetDisciplineRate, 0) /
            projectHistory.length
        )
      : clampScore(staff.onTimeRate >= 90 ? 96 : Math.max(70, staff.onTimeRate));

  const showsBudgetDiscipline =
    staff.role === 'PROJECT_DIRECTOR' || staff.role === 'PM';

  const trustScore = showsBudgetDiscipline
    ? clampScore(0.4 * onTimeRate + 0.35 * qaScore + 0.25 * budgetDisciplineRate)
    : clampScore(0.5 * onTimeRate + 0.5 * qaScore);

  const { rank, rankLabel } = getKpiRank(trustScore);

  return {
    staffId: staff.id,
    trustScore,
    rank,
    rankLabel,
    onTimeRate,
    qaScore,
    runningProjectsCount,
    completedProjectsCount,
    budgetDisciplineRate,
    showsBudgetDiscipline,
    projectHistory,
  };
}
