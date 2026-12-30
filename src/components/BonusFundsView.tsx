import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  RefreshCw,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Project, ProjectRevenueBonusConfig, UserAccount } from '../types/nikkoh';
import {
  ConfirmBonusPayoutPayload,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from '../utils/bonusSettlement';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
  getPersonalBonusForUser,
} from '../utils/calculations';
import { formatVND } from '../utils/formatters';
import { getVerifiedProjectMemberIds } from '../utils/projectTeamSanitizer';
import { PROJECT_BONUS_LOCKED_NOTICE } from '../utils/projectClosureAudit';
import { BonusPoolTransparencyCard } from './BonusPoolTransparencyCard';
import { BonusSettlementPayoutCard } from './BonusSettlementPayoutCard';
import {
  DirectorBonusConfigPanel,
  ProjectBonusConfigPatch,
} from './DirectorBonusConfigPanel';
import { ProjectProfitBreakdownCard } from './ProjectProfitBreakdownCard';
import { RevenueBonusOverridePanel } from './RevenueBonusOverridePanel';

interface BonusFundsViewProps {
  projects: Project[];
  users: UserAccount[];
  currentUser: UserAccount;
  companyLogoUrl?: string;
  onOpenProject: (projectId: string) => void;
  onConfirmBonusPaid: (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRecalculateBonusSettlement: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberBank: (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberTncn: (
    projectId: string,
    slotKey: string,
    tncnPercent: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateRevenueBonusConfig?: (
    projectId: string,
    config: ProjectRevenueBonusConfig
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateProjectTaxConfig?: (
    projectId: string,
    patch: { clientVatRatePercent?: number; corporateTaxRate?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateProjectBonusConfig?: (
    projectId: string,
    patch: ProjectBonusConfigPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSyncAllBonusSettlements?: () =>
    | Promise<{ ok: boolean; syncedCount?: number; error?: string }>
    | { ok: boolean; syncedCount?: number; error?: string };
}

type AdminFilterTab = 'PENDING_PAYOUT' | 'PAID' | 'IN_PROGRESS';

export const BonusFundsView: React.FC<BonusFundsViewProps> = ({
  projects,
  users,
  currentUser,
  companyLogoUrl,
  onOpenProject,
  onConfirmBonusPaid,
  onRecalculateBonusSettlement,
  onUpdateBonusMemberBank,
  onUpdateBonusMemberTncn,
  onUpdateRevenueBonusConfig,
  onUpdateProjectTaxConfig,
  onUpdateProjectBonusConfig,
  onSyncAllBonusSettlements,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const isAccountant = currentUser.role === 'ACCOUNTANT';

  const [filterTab, setFilterTab] = useState<AdminFilterTab>(() => {
    if (projects.length === 1) {
      const onlyProj = projects[0];
      if (!isProjectBonusSettled(onlyProj)) {
        return isSuperAdmin ? 'IN_PROGRESS' : 'PENDING_PAYOUT';
      }
      const sheet = resolveBonusSettlementForDisplay(onlyProj, users);
      return sheet.status === 'PAID' ? 'PAID' : 'PENDING_PAYOUT';
    }
    return 'PENDING_PAYOUT';
  });
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() =>
    projects.length === 1 ? projects[0].id : 'ALL'
  );
  const [expandedInProgressAdvanced, setExpandedInProgressAdvanced] = useState<
    Record<string, boolean>
  >({});
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const settledProjects = useMemo(
    () => projects.filter((p) => isProjectBonusSettled(p)),
    [projects]
  );
  const runningProjects = useMemo(
    () => projects.filter((p) => !isProjectBonusSettled(p)),
    [projects]
  );

  const settledWithSheets = useMemo(
    () =>
      settledProjects.map((project) => ({
        project,
        settlement: resolveBonusSettlementForDisplay(project, users),
      })),
    [settledProjects, users]
  );

  const pendingPayoutItems = useMemo(
    () => settledWithSheets.filter((item) => item.settlement.status !== 'PAID'),
    [settledWithSheets]
  );
  const paidItems = useMemo(
    () => settledWithSheets.filter((item) => item.settlement.status === 'PAID'),
    [settledWithSheets]
  );

  const visibleTab: AdminFilterTab =
    !isSuperAdmin && filterTab === 'IN_PROGRESS' ? 'PENDING_PAYOUT' : filterTab;

  const activeTabProjects = useMemo<Project[]>(() => {
    if (visibleTab === 'PENDING_PAYOUT') return pendingPayoutItems.map((i) => i.project);
    if (visibleTab === 'PAID') return paidItems.map((i) => i.project);
    return runningProjects;
  }, [visibleTab, pendingPayoutItems, paidItems, runningProjects]);

  useEffect(() => {
    if (
      selectedProjectId !== 'ALL' &&
      !activeTabProjects.some((p) => p.id === selectedProjectId)
    ) {
      setSelectedProjectId('ALL');
    }
  }, [activeTabProjects, selectedProjectId]);

  const handleSyncAll = async () => {
    if (!onSyncAllBonusSettlements || syncingAll) return;
    setSyncingAll(true);
    setSyncFeedback(null);
    try {
      const res = await onSyncAllBonusSettlements();
      if (res.ok) {
        const count = res.syncedCount ?? settledProjects.length;
        setSyncFeedback({
          type: 'ok',
          text:
            count > 0
              ? `Đã đồng bộ quyết toán cho ${count} dự án đã hoàn thành lên Supabase.`
              : 'Không có dự án đã hoàn thành nào cần đồng bộ quyết toán.',
        });
      } else {
        setSyncFeedback({
          type: 'err',
          text: res.error || 'Không thể đồng bộ dữ liệu quyết toán lên Supabase.',
        });
      }
    } catch {
      setSyncFeedback({
        type: 'err',
        text: 'Có lỗi xảy ra khi đồng bộ quyết toán lên Supabase.',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  // =========================================================================
  // 1. VAI TRÒ KHÁC (GĐDA, PM, Giám sát, Purchasing, QS):
  //    Chỉ hiển thị phần thưởng dự kiến / thực nhận của RIÊNG cá nhân mình.
  // =========================================================================
  if (!isSuperAdmin && !isAccountant) {
    const myProjects = projects.filter((p) => {
      const verifiedIds = getVerifiedProjectMemberIds(p, users);
      const isDepartedMember = (p.memberHandovers ?? []).some(
        (h) => h.outgoingUserId === currentUser.id
      );
      return verifiedIds.has(currentUser.id) || isDepartedMember;
    });

    const personalRows = myProjects.map((project) => {
      const settled = isProjectBonusSettled(project);
      const summary = calculateBonusDistribution(project, users);
      const personal = getPersonalBonusForUser(summary, project, currentUser);
      const isPaid = project.bonusSettlement?.status === 'PAID';
      return { project, settled, personal, isPaid };
    });

    const settledPersonalRows = personalRows.filter((r) => r.settled);
    const totalMyEstimated = settledPersonalRows.reduce(
      (s, r) => s + Math.max(0, r.personal.netBonus),
      0
    );

    return (
      <div className="space-y-5" data-testid="bonus-funds-personal-view">
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-amber-600 shrink-0" />
            <h1 className="text-xl font-extrabold text-slate-900">
              Quỹ thưởng cá nhân — {currentUser.name}
            </h1>
          </div>
          <div className="px-4 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-right font-mono-tabular">
            <p className="font-sans text-[11px] text-amber-800">
              Tổng thưởng Net ({settledPersonalRows.length} dự án đã đóng)
            </p>
            <p className="text-base font-extrabold text-amber-900 tabular-nums">
              {formatVND(totalMyEstimated)}
            </p>
          </div>
        </div>

        {personalRows.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-10 text-center text-sm text-slate-500">
            Bạn chưa được phân bổ tỷ lệ thưởng trên dự án nào.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {personalRows.map(({ project, settled, personal, isPaid }) => (
              <div
                key={project.id}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenProject(project.id)}
                      className="text-xl font-extrabold text-slate-900 hover:text-blue-700 text-left cursor-pointer leading-snug"
                    >
                      <span className="font-mono-tabular text-indigo-700">{project.code}</span>
                      <span className="mx-1.5 text-slate-300 font-normal">—</span>
                      <span>{project.name}</span>
                    </button>
                    <p className="text-xs text-slate-500 mt-1">
                      Vai trò: {personal.roleLabel}
                      {settled && (
                        <>
                          {' · '}Tỷ lệ của bạn:{' '}
                          <strong className="font-mono-tabular text-slate-800">
                            {personal.sharePercentOfPool}%
                          </strong>
                        </>
                      )}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide shrink-0 ${
                      isPaid
                        ? 'bg-emerald-600 text-white'
                        : settled
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isPaid ? 'ĐÃ CHI THƯỞNG' : settled ? 'CHỜ GIẢI NGÂN' : 'ĐANG THI CÔNG'}
                  </span>
                </div>

                {!settled ? (
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center gap-2 text-xs font-semibold text-amber-950">
                    <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{PROJECT_BONUS_LOCKED_NOTICE}</span>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 font-mono-tabular tabular-nums text-xs">
                      <div>
                        <p className="font-sans text-[11px] text-slate-500">Thưởng gốc</p>
                        <p className="font-bold text-slate-900 mt-0.5">
                          {formatVND(personal.baseBonus + personal.excessBonus)}
                        </p>
                      </div>
                      <div>
                        <p className="font-sans text-[11px] text-slate-500">Phạt + TNCN</p>
                        <p className="font-bold text-slate-600 mt-0.5">
                          -
                          {formatVND(
                            personal.schedulePenalty +
                              personal.budgetPenalty +
                              personal.settlementPenalty +
                              personal.tncnAmount
                          )}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-sans text-[11px] text-amber-800">Thực nhận Net</p>
                        <p className="font-extrabold text-amber-900 text-sm mt-0.5">
                          {formatVND(personal.netBonus)}
                        </p>
                      </div>
                    </div>
                    <BonusPoolTransparencyCard
                      project={project}
                      users={users}
                      compact
                      testId={`bonus-funds-personal-transparency-${project.id}`}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 2. GIÁM ĐỐC (SUPER_ADMIN) & KẾ TOÁN (ACCOUNTANT)
  // =========================================================================
  const totalPendingNet = pendingPayoutItems.reduce(
    (s, i) => s + i.settlement.totalNetPayable,
    0
  );
  const totalPaidNet = paidItems.reduce((s, i) => s + i.settlement.totalNetPayable, 0);

  const displayedPendingItems =
    selectedProjectId === 'ALL'
      ? pendingPayoutItems
      : pendingPayoutItems.filter((i) => i.project.id === selectedProjectId);

  const displayedPaidItems =
    selectedProjectId === 'ALL'
      ? paidItems
      : paidItems.filter((i) => i.project.id === selectedProjectId);

  const displayedRunningProjects =
    selectedProjectId === 'ALL'
      ? runningProjects
      : runningProjects.filter((p) => p.id === selectedProjectId);

  return (
    <div className="space-y-5" data-testid="bonus-funds-view">
      {/* Top Bar: Title + Filter Tabs + Quick 1-Click Project Selector */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-amber-600 shrink-0" />
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              Quỹ thưởng &amp; Quyết toán Dự án
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(isSuperAdmin || isAccountant) && onSyncAllBonusSettlements && (
              <button
                type="button"
                data-testid="btn-sync-all-bonus-supabase"
                disabled={syncingAll}
                onClick={() => void handleSyncAll()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingAll ? 'animate-spin' : ''}`} />
                <span>{syncingAll ? 'Đang đồng bộ...' : 'Đồng bộ quyết toán'}</span>
              </button>
            )}
            {isAccountant && (
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 text-xs font-medium text-slate-600">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Ẩn {runningProjects.length} dự án đang thi công</span>
              </span>
            )}
          </div>
        </div>

        {syncFeedback && (
          <div
            data-testid="sync-all-bonus-feedback"
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              syncFeedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{syncFeedback.text}</span>
            <button
              type="button"
              onClick={() => setSyncFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              aria-label="Đóng thông báo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Status Tabs with inline totals */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            data-testid="bonus-tab-pending"
            onClick={() => {
              setFilterTab('PENDING_PAYOUT');
              setSelectedProjectId('ALL');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
              visibleTab === 'PENDING_PAYOUT'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <span>Chờ chi thưởng ({pendingPayoutItems.length})</span>
            {totalPendingNet > 0 && (
              <span className="font-mono-tabular tabular-nums opacity-90">
                · {formatVND(totalPendingNet)}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="bonus-tab-paid"
            onClick={() => {
              setFilterTab('PAID');
              setSelectedProjectId('ALL');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
              visibleTab === 'PAID'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <span>Đã chi thưởng ({paidItems.length})</span>
            {totalPaidNet > 0 && (
              <span className="font-mono-tabular tabular-nums opacity-90">
                · {formatVND(totalPaidNet)}
              </span>
            )}
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              data-testid="bonus-tab-in-progress"
              onClick={() => {
                setFilterTab('IN_PROGRESS');
                setSelectedProjectId('ALL');
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                visibleTab === 'IN_PROGRESS'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>Đang thi công ({runningProjects.length})</span>
            </button>
          )}
        </div>

        {/* 1-Click Quick Project Switcher */}
        {activeTabProjects.length > 0 && (
          <div
            data-testid="bonus-quick-project-switcher"
            className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100"
          >
            <span className="text-xs font-semibold text-slate-500 mr-1">
              Chọn nhanh dự án:
            </span>
            <button
              type="button"
              onClick={() => setSelectedProjectId('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                selectedProjectId === 'ALL'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              Tất cả ({activeTabProjects.length})
            </button>
            {activeTabProjects.map((p) => {
              const isSelected = selectedProjectId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`bonus-quick-select-${p.id}`}
                  onClick={() => setSelectedProjectId(p.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer max-w-[280px] ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-50 border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 text-slate-800'
                  }`}
                >
                  <span className="font-mono-tabular shrink-0">{p.code}</span>
                  <span className="opacity-50">—</span>
                  <span className="truncate">{p.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Tab 1: PENDING PAYOUT */}
      {visibleTab === 'PENDING_PAYOUT' && (
        <div className="space-y-5">
          {displayedPendingItems.length === 0 ? (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center text-sm text-slate-500 space-y-2 shadow-sm">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="font-semibold text-slate-700">
                Hiện không có dự án nào đang chờ chi thưởng.
              </p>
              <p className="text-xs">
                Khi dự án được bấm <strong>Hoàn thành &amp; Bàn giao</strong> hoặc chốt ngày quyết toán, Bảng Quyết Toán Chi Thưởng sẽ tự động xuất hiện tại đây.
              </p>
            </div>
          ) : (
            displayedPendingItems.map(({ project, settlement }) => (
              <BonusSettlementPayoutCard
                key={project.id}
                project={project}
                settlement={settlement}
                currentUser={currentUser}
                companyLogoUrl={companyLogoUrl}
                onOpenProject={onOpenProject}
                onConfirmPaid={onConfirmBonusPaid}
                onRecalculateSettlement={onRecalculateBonusSettlement}
                onUpdateMemberBank={onUpdateBonusMemberBank}
                onUpdateMemberTncn={onUpdateBonusMemberTncn}
                onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                topSlot={
                  <>
                    <BonusPoolTransparencyCard
                      project={project}
                      users={users}
                      testId={`bonus-funds-pending-transparency-${project.id}`}
                    />
                    {isSuperAdmin && settlement.status !== 'PAID' && (
                      <DirectorBonusConfigPanel
                        project={project}
                        currentUser={currentUser}
                        summary={calculateBonusDistribution(project, users)}
                        onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
                      />
                    )}
                  </>
                }
              />
            ))
          )}
        </div>
      )}

      {/* Tab 2: PAID */}
      {visibleTab === 'PAID' && (
        <div className="space-y-5">
          {displayedPaidItems.length === 0 ? (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center text-sm text-slate-500 shadow-sm">
              Chưa có dự án nào được xác nhận đã chi thưởng.
            </div>
          ) : (
            displayedPaidItems.map(({ project, settlement }) => (
              <BonusSettlementPayoutCard
                key={project.id}
                project={project}
                settlement={settlement}
                currentUser={currentUser}
                companyLogoUrl={companyLogoUrl}
                onOpenProject={onOpenProject}
                onRecalculateSettlement={onRecalculateBonusSettlement}
                onUpdateMemberBank={onUpdateBonusMemberBank}
                onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                topSlot={
                  <BonusPoolTransparencyCard
                    project={project}
                    users={users}
                    testId={`bonus-funds-paid-transparency-${project.id}`}
                  />
                }
              />
            ))
          )}
        </div>
      )}

      {/* Tab 3: IN PROGRESS (SUPER_ADMIN Preview) */}
      {visibleTab === 'IN_PROGRESS' && isSuperAdmin && (
        <div className="space-y-5">
          {displayedRunningProjects.length === 0 ? (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center text-sm text-slate-500 shadow-sm">
              Không có dự án đang thi công.
            </div>
          ) : (
            displayedRunningProjects.map((project) => {
              const financials = calculateProjectFinancials(project);
              const summary = calculateBonusDistribution(project, users);
              const isAdvancedOpen = Boolean(expandedInProgressAdvanced[project.id]);

              return (
                <div
                  key={project.id}
                  data-testid={`bonus-funds-in-progress-${project.id}`}
                  className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-sm"
                >
                  {/* Hero Project Title Header */}
                  <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id)}
                        className="text-left text-xl sm:text-2xl font-extrabold text-slate-900 hover:text-blue-700 transition-colors cursor-pointer leading-snug"
                      >
                        <span className="font-mono-tabular text-indigo-700">
                          {project.code}
                        </span>
                        <span className="mx-2 text-slate-300 font-normal">—</span>
                        <span>{project.name}</span>
                      </button>
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wide shrink-0">
                        ĐANG THI CÔNG · TẠM TÍNH
                      </span>
                    </div>
                  </div>

                  <div className="p-5 space-y-4">
                    {/* Streamlined 4-row Breakdown + 7-step toggle */}
                    <BonusPoolTransparencyCard
                      project={project}
                      users={users}
                      allowPreview
                      testId={`in-progress-transparency-${project.id}`}
                    />

                    {/* Compact 1-row Director Config */}
                    <DirectorBonusConfigPanel
                      project={project}
                      currentUser={currentUser}
                      summary={summary}
                      onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
                    />

                    {/* Collapsible VAT/TNDN & Revenue Override */}
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInProgressAdvanced((prev) => ({
                            ...prev,
                            [project.id]: !prev[project.id],
                          }))
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5 text-slate-400" />
                        <span>Tùy chỉnh Thuế VAT/TNDN &amp; Thưởng theo % Doanh thu</span>
                        {isAdvancedOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {isAdvancedOpen && (
                        <div className="space-y-3">
                          <ProjectProfitBreakdownCard
                            project={project}
                            financials={financials}
                            currentUser={currentUser}
                            compact
                            testIdPrefix={`in-progress-breakdown-${project.id}`}
                            onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                          />

                          {onUpdateRevenueBonusConfig && (
                            <RevenueBonusOverridePanel
                              project={project}
                              currentUser={currentUser}
                              effectiveContractValue={financials.effectiveContractValue}
                              profitBeforeBonus={financials.profitBeforeBonus}
                              compact
                              onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Member Breakdown Table */}
                    <div className="border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                            <th className="py-2.5 px-4">Nhân sự</th>
                            <th className="py-2.5 px-4">Vai trò</th>
                            <th className="py-2.5 px-4 text-right">Tỷ lệ (%)</th>
                            <th className="py-2.5 px-4 text-right">Thưởng gốc</th>
                            <th className="py-2.5 px-4 text-right">Khấu trừ phạt</th>
                            <th className="py-2.5 px-4 text-right">Dự kiến Net (VNĐ)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {summary.rows.map((r) => {
                            const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                            return (
                              <tr key={r.slotKey} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-4 font-semibold text-slate-900">
                                  {r.userName}
                                </td>
                                <td className="py-2.5 px-4 text-slate-600">{r.roleLabel}</td>
                                <td className="py-2.5 px-4 text-right font-mono-tabular tabular-nums font-semibold">
                                  {r.isDeparted
                                    ? r.departedDecision === 'KEEP_BY_PROGRESS'
                                      ? `Chốt ${r.departedProgressPercent ?? 0}%`
                                      : '0%'
                                    : `${r.sharePercentOfPool}%`}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono-tabular tabular-nums text-slate-800">
                                  {formatVND(r.grossBonus)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono-tabular tabular-nums text-rose-700">
                                  {pen > 0 ? `-${formatVND(pen)}` : '0 ₫'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono-tabular tabular-nums font-bold text-amber-800">
                                  {formatVND(r.netBonus)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
