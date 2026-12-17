import React from 'react';
import {
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Coins,
  Flag,
  Hammer,
  Layers,
  MapPin,
  Rocket,
  ShoppingCart,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AcceptanceRecord,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, formatVND, getRoleShortLabel } from '../utils/formatters';
import type { ClientPaymentScheduleSummary } from '../utils/clientPayments';
import type { ProjectFinancialsSummary } from '../utils/projectFinancials';
import { computeInitiationProgressPercent } from './tabs/ProjectInitiationTab';

interface ProjectHudResourceBarProps {
  project: Project;
  currentUser: UserAccount;
  canSeeClientPaymentBlock: boolean;
  showFinancialTotals: boolean;
  isSupervisor: boolean;
  isPurchasingOnly: boolean;
  clientPaymentSummary: ClientPaymentScheduleSummary;
  projectFinancials: ProjectFinancialsSummary;
  initialBudgetTotal: number;
  supervisorStats: {
    avgProgress: number;
    scheduleCount: number;
    myDisbursedTotal: number;
    mySpentTotal: number;
    myAdvanceBalance: number;
  };
  purchasingStats: {
    totalPos: number;
    waitingCreatePoCount: number;
    draftPosCount: number;
    contractsNeedActionCount: number;
  };
}

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NK';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function computeDurationDays(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return null;
  return Math.max(1, Math.round((e - s) / (24 * 3600 * 1000)) + 1);
}

export const ProjectHudResourceBar: React.FC<ProjectHudResourceBarProps> = ({
  project,
  currentUser,
  canSeeClientPaymentBlock,
  showFinancialTotals,
  isSupervisor,
  isPurchasingOnly,
  clientPaymentSummary,
  projectFinancials,
  initialBudgetTotal,
  supervisorStats,
  purchasingStats,
}) => {
  const effectiveContract = Math.max(0, projectFinancials.effectiveContractValue);
  const collected = Math.max(0, clientPaymentSummary.totalReceivedFromClient);
  const collectedPct =
    effectiveContract > 0
      ? clientPaymentSummary.totalRemainingFromClient <= 0 && collected > 0
        ? 100
        : Math.min(100, Math.round((collected / effectiveContract) * 100))
      : 0;

  const actualSpent = Math.max(0, projectFinancials.totalActualSpent);
  const projectedPayable = Math.max(0, projectFinancials.totalProjectedPayable);
  const committedTotal = actualSpent + projectedPayable;
  const budgetCap = Math.max(initialBudgetTotal, committedTotal, effectiveContract, 1);
  const actualPct =
    actualSpent > 0 ? Math.min(100, Math.round((actualSpent / budgetCap) * 100)) : 0;
  const projectedPct =
    projectedPayable > 0
      ? Math.min(Math.max(0, 100 - actualPct), Math.round((projectedPayable / budgetCap) * 100))
      : 0;

  const approvedPosCount = (project.purchaseOrders ?? []).filter(
    (po) => po.status !== 'CANCELLED' && po.status !== 'DRAFT'
  ).length;
  const poCompletionPct =
    purchasingStats.totalPos > 0
      ? Math.min(100, Math.round((approvedPosCount / purchasingStats.totalPos) * 100))
      : 0;

  const supSpentPct =
    supervisorStats.myDisbursedTotal > 0 && supervisorStats.mySpentTotal > 0
      ? Math.min(
          100,
          Math.round((supervisorStats.mySpentTotal / supervisorStats.myDisbursedTotal) * 100)
        )
      : 0;

  return (
    <div
      data-testid="hud-top-left-resource-bar"
      className="hud-surface-cool p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center gap-3.5 lg:gap-5"
    >
      {/* Avatar + Role Pill */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="w-12 h-12 rounded-2xl hud-btn-blue3d flex items-center justify-center font-extrabold text-sm tracking-wide shrink-0">
          {getUserInitials(currentUser.name)}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-[#3b4b72] text-white text-[10px] font-extrabold uppercase tracking-wider">
              {getRoleShortLabel(currentUser.role)}
            </span>
            <span className="font-mono-tabular text-[11px] font-bold text-slate-600">
              {project.code}
            </span>
          </div>
          <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate mt-0.5 max-w-[200px]">
            {currentUser.name}
          </p>
        </div>
      </div>

      {/* 2 Glossy Gradient Resource Meters */}
      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Bar 1: THỰC THU CĐT (or Role-Safe Progress for Supervisor / Purchasing) */}
        {canSeeClientPaymentBlock ? (
          <div
            data-testid="hud-bar-client-collected"
            className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <Coins className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>THỰC THU CĐT</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-slate-900">
                {formatVND(collected)}{' '}
                <span className="text-emerald-700">({collectedPct}%)</span>
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {collectedPct > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] transition-all duration-300"
                  style={{
                    width: `${collectedPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #10b981 0%, #14b8a6 55%, #06b6d4 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] font-mono-tabular font-semibold text-slate-500">
              <span>Đã thu CĐT</span>
              <span>HĐ: {formatVND(effectiveContract)}</span>
            </div>
          </div>
        ) : isSupervisor ? (
          <div className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>TIẾN ĐỘ CÔNG TRÌNH</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-blue-700">
                {supervisorStats.avgProgress}%
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {supervisorStats.avgProgress > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, supervisorStats.avgProgress)}%`,
                    backgroundImage: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] font-mono-tabular font-semibold text-slate-500">
              <span>{supervisorStats.scheduleCount} hạng mục</span>
              <span>
                {formatDateVN(project.startDate)} – {formatDateVN(project.endDate)}
              </span>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <ShoppingCart className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>ĐƠN HÀNG PO ĐÃ DUYỆT</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-blue-700">
                {approvedPosCount}/{purchasingStats.totalPos} ({poCompletionPct}%)
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {poCompletionPct > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] transition-all duration-300"
                  style={{
                    width: `${poCompletionPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] font-mono-tabular font-semibold text-slate-500">
              <span>PO đã phát hành</span>
              <span>Chờ tạo: {purchasingStats.waitingCreatePoCount}</span>
            </div>
          </div>
        )}

        {/* Bar 2: DỰ TOÁN CHI (Tách rõ Thực chi vs Dự chi) */}
        {showFinancialTotals ? (
          <div
            data-testid="hud-bar-budget-spend"
            className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <Wallet className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>DỰ TOÁN CHI</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-slate-900">
                {formatVND(committedTotal)}
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner flex">
              {actualPct > 0 && (
                <div
                  title={`Thực chi: ${formatVND(actualSpent)}`}
                  className="h-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-all duration-300"
                  style={{
                    width: `${actualPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #1d4ed8 0%, #3b82f6 100%)',
                  }}
                />
              )}
              {projectedPct > 0 && (
                <div
                  title={`Dự chi: ${formatVND(projectedPayable)}`}
                  className="h-full shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] transition-all duration-300"
                  style={{
                    width: `${projectedPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px] font-mono-tabular font-bold">
              <span className="text-blue-700 whitespace-nowrap">
                Thực chi: {formatVND(actualSpent)}
              </span>
              <span className="text-amber-700 whitespace-nowrap">
                Dự chi: {formatVND(projectedPayable)}
              </span>
            </div>
          </div>
        ) : isSupervisor ? (
          <div className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <Wallet className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>TẠM ỨNG CÁ NHÂN</span>
              </span>
              <span
                className={`font-mono-tabular text-xs font-extrabold ${
                  supervisorStats.myAdvanceBalance < 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {formatVND(supervisorStats.myAdvanceBalance)}
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {supSpentPct > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-all duration-300"
                  style={{
                    width: `${supSpentPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #f59e0b 0%, #f97316 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-mono-tabular font-bold">
              <span className="text-amber-700">
                Đã chi: {formatVND(supervisorStats.mySpentTotal)}
              </span>
              <span className="text-slate-600">
                Đã ứng: {formatVND(supervisorStats.myDisbursedTotal)}
              </span>
            </div>
          </div>
        ) : isPurchasingOnly ? (
          <div className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <ClipboardCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>TÁC VỤ PURCHASING</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-amber-700">
                {purchasingStats.draftPosCount + purchasingStats.contractsNeedActionCount} hồ sơ
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {purchasingStats.draftPosCount + purchasingStats.contractsNeedActionCount > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      (purchasingStats.draftPosCount +
                        purchasingStats.contractsNeedActionCount) *
                        18
                    )}%`,
                    backgroundImage: 'linear-gradient(90deg, #f59e0b 0%, #3b82f6 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-mono-tabular font-bold">
              <span className="text-blue-700">PO nháp: {purchasingStats.draftPosCount}</span>
              <span className="text-amber-700">
                HĐ chờ: {purchasingStats.contractsNeedActionCount}
              </span>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#cbd5e1] rounded-xl px-3.5 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#3b4b72]">
                <Wallet className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>DỰ TOÁN CHI</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-slate-900">
                {formatVND(initialBudgetTotal)}
              </span>
            </div>
            <div className="mt-2 h-3 rounded-full bg-slate-200 border border-[#cbd5e1] overflow-hidden shadow-inner">
              {actualPct > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]"
                  style={{
                    width: `${actualPct}%`,
                    backgroundImage: 'linear-gradient(90deg, #2563eb 0%, #38bdf8 100%)',
                  }}
                />
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-[10px] font-mono-tabular font-semibold text-slate-500">
              <span className="whitespace-nowrap">Thực chi: {formatVND(actualSpent)}</span>
              <span className="whitespace-nowrap">Dự chi: {formatVND(projectedPayable)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface ProjectHudSiteSchematicProps {
  project: Project;
  users?: UserAccount[];
  acceptanceRecords: AcceptanceRecord[];
  canSeeClientPaymentBlock: boolean;
  showFinancialTotals: boolean;
  canSeeSensitive: boolean;
  isSupervisor: boolean;
  isPurchasingOnly: boolean;
  clientPaymentSummary: ClientPaymentScheduleSummary;
  projectFinancials: ProjectFinancialsSummary;
  avgProgress: number;
  defectStats: { total: number; pendingReview: number; closedApproved: number };
  stageBadges?: {
    stage1_init: number;
    stage2_exec: number;
    stage3_close: number;
  };
  onSelectStage?: (stage: 'stage1_init' | 'stage2_exec' | 'stage3_close') => void;
  onOpenTeamPanel?: () => void;
  onOpenClientCashflow?: () => void;
  onNavigateTab: (
    tab:
      | 'overview'
      | 'purchaseOrders'
      | 'expenses'
      | 'materials'
      | 'schedule'
      | 'handover'
      | 'warranty'
  ) => void;
}

export const ProjectHudSiteSchematic: React.FC<ProjectHudSiteSchematicProps> = ({
  project,
  users = [],
  acceptanceRecords,
  canSeeClientPaymentBlock,
  isSupervisor,
  isPurchasingOnly,
  clientPaymentSummary,
  projectFinancials,
  avgProgress,
  defectStats,
  stageBadges,
  onSelectStage,
  onOpenTeamPanel,
  onOpenClientCashflow,
  onNavigateTab,
}) => {
  const initProgress = computeInitiationProgressPercent(project);
  const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
  const approvedPos = activePos.filter((p) => p.status !== 'DRAFT');
  const passedAcc = acceptanceRecords.filter((a) => a.status === 'Đạt').length;
  const isCompleted = project.stage === 'COMPLETED';

  // Stage 3 completion score (Acceptance + Warranty setup + Settlement/Closure)
  const stage3StepsDone =
    (Boolean(project.handoverAccepted) || passedAcc > 0 ? 1 : 0) +
    ((project.warrantyIncidents ?? []).length > 0 || Boolean(project.completedDate) ? 1 : 0) +
    (isCompleted ? 2 : 0);
  const stage3Progress = isCompleted ? 100 : Math.min(90, Math.round((stage3StepsDone / 4) * 100));

  const effectiveContract = Math.max(0, projectFinancials.effectiveContractValue);
  const collected = Math.max(0, clientPaymentSummary.totalReceivedFromClient);
  const collectedPct =
    effectiveContract > 0
      ? clientPaymentSummary.totalRemainingFromClient <= 0 && collected > 0
        ? 100
        : Math.min(100, Math.round((collected / effectiveContract) * 100))
      : 0;

  const directorUser = users.find((u) => u.id === project.directorId);
  const leadPmUser = users.find((u) => u.id === project.leadPmId);
  const teamCount = (project.teamMemberIds ?? []).length;
  const durationDays = computeDurationDays(project.startDate, project.endDate);

  // Xác định chính xác 1 giai đoạn đang chạy hiện tại của dự án
  const isStage3Running =
    !isCompleted &&
    (Boolean(project.handoverAccepted) || avgProgress >= 100 || passedAcc > 0);
  const isStage2Running =
    !isCompleted &&
    !isStage3Running &&
    (project.stage === 'IN_EXECUTION' ||
      initProgress >= 100 ||
      activePos.length > 0 ||
      avgProgress > 0);
  const isStage1Running = !isCompleted && !isStage3Running && !isStage2Running;

  const stages = [
    {
      id: 'stage1_init' as const,
      number: '01',
      title: 'Chuẩn bị',
      subtitle: 'Tiến độ sơ bộ · ĐK thi công · Đặt cọc · Mặt bằng',
      progress: initProgress,
      done: !isStage1Running && (initProgress >= 100 || isStage2Running || isStage3Running || isCompleted),
      active: isStage1Running,
      badge: stageBadges?.stage1_init ?? 0,
      icon: Rocket,
      accentGradient: 'linear-gradient(90deg, #0ea5e9 0%, #2563eb 100%)',
      onClick: () => {
        if (onSelectStage) {
          onSelectStage('stage1_init');
        } else {
          onNavigateTab('overview');
        }
      },
    },
    {
      id: 'stage2_exec' as const,
      number: '02',
      title: 'Thực hiện',
      subtitle: `${approvedPos.length}/${activePos.length} PO · ${avgProgress}% tiến độ · KT-02 · Vật tư`,
      progress: isCompleted ? 100 : avgProgress,
      done: isCompleted || isStage3Running,
      active: isStage2Running,
      badge: stageBadges?.stage2_exec ?? 0,
      icon: Hammer,
      accentGradient: 'linear-gradient(90deg, #2563eb 0%, #10b981 100%)',
      onClick: () => {
        if (onSelectStage) {
          onSelectStage('stage2_exec');
        } else {
          onNavigateTab('purchaseOrders');
        }
      },
    },
    {
      id: 'stage3_close' as const,
      number: '03',
      title: 'Kết thúc',
      subtitle: `${defectStats.closedApproved}/${defectStats.total} lỗi · Bảo hành · Quyết toán · Thưởng`,
      progress: stage3Progress,
      done: isCompleted,
      active: isStage3Running,
      badge: stageBadges?.stage3_close ?? 0,
      icon: Flag,
      accentGradient: 'linear-gradient(90deg, #f59e0b 0%, #10b981 100%)',
      onClick: () => {
        if (onSelectStage) {
          onSelectStage('stage3_close');
        } else {
          onNavigateTab('handover');
        }
      },
    },
  ];

  return (
    <div data-testid="hud-center-site-schematic" className="space-y-4">
      {/* 1. SƠ ĐỒ 3 GIAI ĐOẠN VÒNG ĐỜI DỰ ÁN */}
      <div className="hud-surface-cool p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-[#3b4b72] text-white inline-flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-extrabold text-slate-900">
              Sơ đồ 3 Giai đoạn Vòng đời Dự án
            </h3>
          </div>
          <span className="text-[11px] font-bold text-slate-500">
            Bấm vào giai đoạn để mở chi tiết
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {stages.map((st) => {
            const Icon = st.icon;
            return (
              <button
                key={st.id}
                type="button"
                data-testid={`overview-stage-card-${st.id}`}
                onClick={st.onClick}
                className={`group relative rounded-2xl border p-4 text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  st.active
                    ? 'ring-2 ring-blue-500 bg-blue-50/90 border-blue-500 shadow-md shadow-blue-200/60 hover:border-blue-600 hover:shadow-lg'
                    : st.done
                    ? 'bg-white border-emerald-300 shadow-xs hover:border-emerald-500 hover:shadow-md'
                    : 'bg-white/90 border-[#cbd5e1] hover:bg-white hover:border-blue-400 hover:shadow-sm'
                }`}
              >
                {st.badge > 0 && (
                  <span
                    data-testid={`overview-stage-badge-${st.id}`}
                    className="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-md"
                  >
                    {st.badge > 99 ? '99+' : st.badge}
                  </span>
                )}

                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-white shrink-0 shadow-sm ${
                        st.active
                          ? 'bg-blue-600 ring-2 ring-blue-300/80'
                          : st.done
                          ? 'bg-emerald-500'
                          : 'bg-[#3b4b72]'
                      }`}
                    >
                      {st.done ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : (
                        <Icon className="w-5 h-5" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`font-mono-tabular text-[10px] font-extrabold uppercase tracking-wider ${
                            st.active ? 'text-blue-700' : 'text-slate-400'
                          }`}
                        >
                          Giai đoạn {st.number}
                        </span>
                        {st.active && (
                          <span
                            data-testid={`overview-stage-running-badge-${st.id}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-blue-600 text-white text-[9px] font-extrabold tracking-wide shadow-xs"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-cyan-200 animate-pulse" />
                            ĐANG CHẠY
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-extrabold text-slate-900 truncate mt-0.5">
                        {st.number}. {st.title}
                      </p>
                    </div>
                  </div>
                  <ArrowRight
                    className={`w-4 h-4 group-hover:translate-x-0.5 transition-all shrink-0 mt-1 ${
                      st.active ? 'text-blue-600' : 'text-slate-400 group-hover:text-blue-600'
                    }`}
                  />
                </div>

                <p
                  className={`text-[11px] font-medium leading-relaxed ${
                    st.active ? 'text-slate-700' : 'text-slate-600'
                  }`}
                >
                  {st.subtitle}
                </p>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular font-bold">
                    <span className={st.active ? 'text-blue-800' : 'text-slate-500'}>
                      Hoàn thành
                    </span>
                    <span
                      className={
                        st.done ? 'text-emerald-700' : st.active ? 'text-blue-700' : 'text-slate-600'
                      }
                    >
                      {st.progress}%
                    </span>
                  </div>
                  <div
                    className={`h-2 rounded-full overflow-hidden border ${
                      st.active ? 'bg-white border-blue-300' : 'bg-slate-100 border-[#cbd5e1]'
                    }`}
                  >
                    {st.progress > 0 && (
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, st.progress)}%`,
                          backgroundImage: st.accentGradient,
                        }}
                      />
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. KHỐI THÔNG TIN DỰ ÁN — 4 THẺ THỰC TẾ, KHÔNG LẶP LẠI */}
      <div
        data-testid="overview-project-info-section"
        className="bg-white border border-[#cbd5e1] rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#3b4b72]">
            THÔNG TIN DỰ ÁN
          </h4>
          <span className="font-mono-tabular text-[11px] font-bold text-slate-500">
            {project.code}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Card 1: Chủ đầu tư & Địa điểm */}
          <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center gap-2 text-[#3b4b72]">
              <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="text-[11px] font-extrabold uppercase tracking-wider">
                Chủ đầu tư &amp; Địa điểm
              </span>
            </div>
            <div>
              <p className="text-sm font-extrabold text-slate-900">
                {project.client || 'Chưa cập nhật CĐT'}
              </p>
              <p className="text-xs font-medium text-slate-600 mt-1 inline-flex items-start gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>{project.location || 'Chưa cập nhật địa điểm công trình'}</span>
              </p>
            </div>
          </div>

          {/* Card 2: Thời gian & Thời hạn HĐ */}
          <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center gap-2 text-[#3b4b72]">
              <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-[11px] font-extrabold uppercase tracking-wider">
                Thời gian &amp; Thời hạn HĐ
              </span>
            </div>
            <div>
              <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                {formatDateVN(project.startDate)} → {formatDateVN(project.endDate)}
              </p>
              <p className="text-xs font-medium text-slate-600 mt-1 font-mono-tabular">
                {durationDays ? `${durationDays} ngày thi công` : 'Chưa xác định thời lượng'}
                {project.completedDate
                  ? ` · Hoàn thành: ${formatDateVN(project.completedDate)}`
                  : ''}
              </p>
            </div>
          </div>

          {/* Card 3: Đội ngũ phụ trách */}
          <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-4 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#3b4b72]">
                <Users className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-[11px] font-extrabold uppercase tracking-wider">
                  Đội ngũ phụ trách
                </span>
              </div>
              <span className="font-mono-tabular text-[11px] font-bold text-slate-500">
                {teamCount} nhân sự
              </span>
            </div>
            <div className="space-y-1 text-xs">
              <p className="text-slate-700">
                <span className="font-semibold text-slate-500">GĐDA:</span>{' '}
                <strong className="text-slate-900">{directorUser?.name || 'Chưa phân công'}</strong>
              </p>
              <p className="text-slate-700">
                <span className="font-semibold text-slate-500">Lead PM:</span>{' '}
                <strong className="text-slate-900">{leadPmUser?.name || 'Chưa phân công'}</strong>
              </p>
            </div>
            {onOpenTeamPanel && (
              <button
                type="button"
                onClick={onOpenTeamPanel}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:text-blue-900 cursor-pointer w-fit"
              >
                <span>Quản lý nhân sự &amp; tài khoản đối tác</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Card 4: Giá trị HĐ & Tiến độ thu tiền (Role-Safe) */}
          <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-4 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#3b4b72]">
                <Coins className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-[11px] font-extrabold uppercase tracking-wider">
                  {canSeeClientPaymentBlock
                    ? 'Giá trị HĐ & Tiến độ thu tiền'
                    : isSupervisor
                    ? 'Tiến độ & Tạm ứng hiện trường'
                    : 'Đơn hàng PO & Cung ứng'}
                </span>
              </div>
              {canSeeClientPaymentBlock && (
                <span className="font-mono-tabular text-[11px] font-extrabold text-emerald-700">
                  {collectedPct}%
                </span>
              )}
            </div>

            {canSeeClientPaymentBlock ? (
              <>
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                    {formatVND(effectiveContract)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular">
                    <span className="font-bold text-emerald-700">
                      Đã thu: {formatVND(collected)}
                    </span>
                    <span className="font-semibold text-slate-600">
                      Còn lại: {formatVND(Math.max(0, clientPaymentSummary.totalRemainingFromClient))}
                    </span>
                  </div>
                </div>
                {onOpenClientCashflow && (
                  <button
                    type="button"
                    onClick={onOpenClientCashflow}
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:text-blue-900 cursor-pointer w-fit"
                  >
                    <span>Mở Dòng tiền CĐT &amp; Phụ lục HĐ</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </>
            ) : isSupervisor ? (
              <>
                <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                  Tiến độ thi công: {avgProgress}%
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateTab('schedule')}
                  className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:text-blue-900 cursor-pointer w-fit"
                >
                  <span>Mở Tiến độ &amp; Báo cáo ngày</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </>
            ) : isPurchasingOnly ? (
              <>
                <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                  {approvedPos.length}/{activePos.length} PO đã phát hành
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateTab('purchaseOrders')}
                  className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:text-blue-900 cursor-pointer w-fit"
                >
                  <span>Mở Đặt hàng (PO)</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};
