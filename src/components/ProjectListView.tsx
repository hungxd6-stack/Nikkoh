import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
  User,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { RowActionMenu, type RowActionItem } from './RowActionMenu';
import {
  AcceptanceRecord,
  Project,
  ProjectTabStatus,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import {
  formatCountdown,
  formatDateVN,
  formatVND,
  getRoleLabel,
} from '../utils/formatters';
import {
  canCloseProjectQuest,
  canCreateProject,
  canDeleteProject,
  canDirectAssignQuestAfter24h,
  canEditProjectInfoAndBudget,
  canManageProjectTeam,
  canViewFinancialProjectTotals,
  canViewProject,
  canViewSensitiveFinancials,
  getProjectTabStatus,
  isQuestSlot24hExpired,
} from '../utils/permissions';
import {
  getOpenQuestSlotsForUser,
  getUnfilledQuestSlots,
  shouldShowProjectInActiveTab,
  shouldShowProjectInQuestTab,
} from '../utils/questBoard';
import {
  evaluateScheduleVariance,
  getInitialBudgetTotal,
} from '../utils/calculations';
import {
  evaluateGlobalSidebarAndTabBadges,
  getFlatRoleActionItemsForProject,
  getPendingQuestPersonalTasks,
  type RoleActionAlertItem,
} from '../utils/projectAlerts';

interface ProjectListViewProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  acceptanceRecords?: AcceptanceRecord[];
  initialTab?: ProjectTabStatus;
  tabSwitchNonce?: number;
  onOpenProject: (projectId: string) => void;
  onOpenProjectAction?: (projectId: string, item: RoleActionAlertItem) => void;
  onOpenCreateModal: () => void;
  onEditProject?: (projectId: string) => void;
  onDeleteProject?: (projectId: string) => void;
  onApproveProjectByDirector: (projectId: string) => void;
  onClaimProjectAsGdda: (projectId: string) => void;
  onRejectProjectAsGdda: (projectId: string) => void;
  onAssignGddaOverride: (projectId: string, directorId: string) => void;
  onBypassGddaToDirectPm?: (projectId: string) => void;
  onClaimQuestSlot: (projectId: string, role: RoleId) => void;
  onAssignQuestSlotUser: (projectId: string, role: RoleId, userId: string) => void;
  onCloseProjectQuest?: (projectId: string) => void;
  onStartExecution: (projectId: string) => void;
}

const YEARS = ['2025', '2026', '2027'];
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export const ProjectListView: React.FC<ProjectListViewProps> = ({
  currentUser,
  users,
  projects,
  acceptanceRecords = [],
  initialTab = 'ACTIVE',
  tabSwitchNonce = 0,
  onOpenProject,
  onOpenProjectAction,
  onOpenCreateModal,
  onEditProject,
  onDeleteProject,
  onApproveProjectByDirector,
  onClaimProjectAsGdda,
  onRejectProjectAsGdda,
  onAssignGddaOverride,
  onBypassGddaToDirectPm,
  onClaimQuestSlot,
  onAssignQuestSlotUser,
  onCloseProjectQuest,
  onStartExecution,
}) => {
  const [activeTab, setActiveTab] = useState<ProjectTabStatus>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('2026');
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [gddaSelectMap, setGddaSelectMap] = useState<Record<string, string>>({});
  const [slotSelectMap, setSlotSelectMap] = useState<Record<string, string>>({});
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<Project | null>(
    null
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, tabSwitchNonce]);

  // Live 30s tick for 48h & 24h countdowns
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const visibleProjects = projects.filter((p) => {
    if (!canViewProject(p, currentUser)) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.client.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pendingProjects = visibleProjects.filter((p) =>
    shouldShowProjectInQuestTab(p, currentUser)
  );
  const activeProjects = visibleProjects.filter((p) =>
    shouldShowProjectInActiveTab(p, currentUser)
  );
  const completedProjectsAll = visibleProjects.filter(
    (p) => getProjectTabStatus(p) === 'COMPLETED'
  );

  const tabAlertBadges = evaluateGlobalSidebarAndTabBadges(
    visibleProjects,
    currentUser,
    acceptanceRecords,
    users
  );

  // Completed tab 2-tier filtering (Year -> Month)
  const completedInYear = completedProjectsAll.filter((p) => {
    const d = p.completedDate || p.endDate;
    return d.startsWith(selectedYear);
  });

  const completedFiltered =
    selectedMonth === 'ALL'
      ? completedInYear
      : completedInYear.filter((p) => {
          const d = p.completedDate || p.endDate;
          const m = Number(d.split('-')[1]);
          return m === selectedMonth;
        });

  const activeGddas = users.filter(
    (u) => u.role === 'PROJECT_DIRECTOR' && u.status === 'ACTIVE'
  );

  const renderEditDeleteActions = (p: Project) => {
    const allowEdit = Boolean(onEditProject && canEditProjectInfoAndBudget(currentUser, p));
    const allowDelete = Boolean(onDeleteProject && canDeleteProject(currentUser, p));
    if (!allowEdit && !allowDelete) return null;
    const menuItems: RowActionItem[] = [];
    if (allowEdit) {
      menuItems.push({
        id: `edit-${p.id}`,
        label: 'Sửa dự án',
        icon: <Pencil className="w-3.5 h-3.5" />,
        onClick: () => onEditProject?.(p.id),
      });
    }
    if (allowDelete) {
      menuItems.push({
        id: `delete-${p.id}`,
        label: 'Xóa dự án',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        dividerBefore: menuItems.length > 0,
        onClick: () => setConfirmDeleteProject(p),
      });
    }
    return <RowActionMenu items={menuItems} ariaLabel={`Thao tác khác cho ${p.code}`} />;
  };

  return (
    <div className="space-y-4">
      {/* #3b4b72 Top Header Bar */}
      <div className="hud-header-bar rounded-2xl px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
            Tất cả Dự án
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-none">
            <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã, tên dự án, CĐT..."
              className="pl-9 pr-3 py-2 min-h-[38px] text-xs border border-white/25 rounded-xl bg-white/15 text-white placeholder:text-slate-200 focus:bg-white focus:text-slate-900 focus:placeholder:text-slate-400 w-full sm:w-64 focus:outline-none transition-colors"
            />
          </div>
        </div>
      </div>

      {/* Rounded Status Tabs: Chờ nhận / Cần xử lý / Đang thực hiện / Hoàn thành */}
      <div className="hud-surface-cool px-3.5 py-2.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="projects-tab-pending"
          onClick={() => setActiveTab('PENDING')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'PENDING' ? 'hud-btn-blue3d' : 'hud-btn-neutral'
          }`}
        >
          <span>Chờ nhận / Cần xử lý ({pendingProjects.length})</span>
          {tabAlertBadges.pendingProjectsBadge > 0 && (
            <span
              data-testid="projects-tab-pending-alert-badge"
              title={`${tabAlertBadges.pendingProjectsBadge} việc của bạn cần xử lý`}
              className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm"
            >
              {tabAlertBadges.pendingProjectsBadge}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="projects-tab-active"
          onClick={() => setActiveTab('ACTIVE')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'ACTIVE' ? 'hud-btn-blue3d' : 'hud-btn-neutral'
          }`}
        >
          <span>Đang thực hiện ({activeProjects.length})</span>
          {tabAlertBadges.activeProjectsBadge > 0 && (
            <span
              data-testid="projects-tab-active-alert-badge"
              title={`${tabAlertBadges.activeProjectsBadge} việc của bạn cần xử lý`}
              className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm"
            >
              {tabAlertBadges.activeProjectsBadge}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="projects-tab-completed"
          onClick={() => setActiveTab('COMPLETED')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'COMPLETED' ? 'hud-btn-blue3d' : 'hud-btn-neutral'
          }`}
        >
          <span>Hoàn thành ({completedProjectsAll.length})</span>
          {tabAlertBadges.completedProjectsBadge > 0 && (
            <span
              data-testid="projects-tab-completed-alert-badge"
              title={`${tabAlertBadges.completedProjectsBadge} việc của bạn cần xử lý`}
              className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm"
            >
              {tabAlertBadges.completedProjectsBadge}
            </span>
          )}
        </button>
      </div>

      {/* TAB 1: PENDING / QUEST BOARD */}
      {activeTab === 'PENDING' && (
        <div className="space-y-4">
          {pendingProjects.length === 0 ? (
            <div className="hud-card p-10 text-center text-sm text-slate-500">
              Không có dự án chờ nhận phù hợp.
            </div>
          ) : (
            pendingProjects.map((p) => {
              const countdown48 = formatCountdown(p.directorClaimDeadline, nowMs);
              const canSeeSensitive = canViewSensitiveFinancials(currentUser, p);
              const canManage = canManageProjectTeam(currentUser, p);
              const expectedBudget = getInitialBudgetTotal(p);
              const myOpenSlots = getOpenQuestSlotsForUser(p, currentUser);
              const unfilledSlots = getUnfilledQuestSlots(p);
              const isRunningWithOpenSlots =
                p.stage === 'IN_EXECUTION' && unfilledSlots.length > 0;
              const myQuestTasks = getPendingQuestPersonalTasks(p, currentUser);
              const myActions = getFlatRoleActionItemsForProject(
                p,
                currentUser,
                acceptanceRecords.filter((r) => r.projectId === p.id),
                undefined,
                users
              );
              const totalCardActions = myQuestTasks.length + myActions.length;
              const hasUnseenChange = Boolean(
                p.recentChangeSummary &&
                  !(p.seenByUserIds ?? []).includes(currentUser.id)
              );

              return (
                <div
                  key={p.id}
                  className={`p-5 sm:p-6 space-y-4 rounded-2xl transition-all ${
                    hasUnseenChange
                      ? 'bg-gradient-to-b from-orange-50/75 to-white border-2 border-orange-500 ring-2 ring-orange-400/35 shadow-md shadow-orange-200/60'
                      : 'hud-card-interactive'
                  }`}
                >
                  {hasUnseenChange && (
                    <div
                      data-testid={`project-change-alert-${p.id}`}
                      onClick={() => onOpenProject(p.id)}
                      className="rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 text-white px-3 py-2 flex items-center gap-2 text-xs font-extrabold shadow-sm cursor-pointer"
                      title={
                        p.recentChangeBy
                          ? `Cập nhật bởi ${p.recentChangeBy} — Bấm mở dự án để xem`
                          : 'Bấm mở dự án để xem'
                      }
                    >
                      <BellRing className="w-4 h-4 shrink-0 animate-pulse" />
                      <span className="truncate">
                        Cập nhật: {p.recentChangeSummary}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="bg-indigo-50 text-indigo-700 font-bold px-2.5 py-1 rounded-lg text-xs font-mono-tabular">
                          {p.code}
                        </span>
                        {totalCardActions > 0 && (
                          <span
                            data-testid={`project-card-my-actions-badge-${p.id}`}
                            title={`${totalCardActions} việc của tôi cần xử lý`}
                            className="inline-flex items-center justify-center bg-rose-600 text-white font-bold px-2.5 py-1 rounded-full text-xs font-mono-tabular shadow-xs shrink-0"
                          >
                            {totalCardActions} việc cần xử lý
                          </span>
                        )}
                        {p.isDirectPM && (
                          <span className="text-xs font-semibold text-amber-700">
                            · Giao thẳng PM (Không GĐDA)
                          </span>
                        )}
                      </div>
                      <h3
                        onClick={() => onOpenProject(p.id)}
                        className="text-lg font-extrabold text-slate-900 mt-3 leading-snug hover:text-blue-700 transition-colors cursor-pointer"
                      >
                        {p.name}
                      </h3>
                      <p className="text-sm text-slate-500 mt-0.5">
                        {p.client}
                        {p.location ? ` · ${p.location}` : ''}
                      </p>
                      {isRunningWithOpenSlots && (
                        <div className="mt-2.5 inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900">
                          <span>
                            {myOpenSlots.length > 0
                              ? `Dự án đang chạy — Đang tuyển vị trí ${getRoleLabel(myOpenSlots[0].role)} (${myOpenSlots[0].claimedUserIds.length}/${myOpenSlots[0].requiredCount})`
                              : `Dự án đang chạy — Còn ${unfilledSlots.length} vị trí chưa nhận đủ`}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2.5 shrink-0">
                      {canViewFinancialProjectTotals(currentUser) ? (
                        <div className="text-right">
                          <p className="text-[11px] font-medium text-slate-400">
                            Giá trị Hợp đồng
                          </p>
                          <p className="text-base font-extrabold tabular-nums font-mono-tabular text-slate-900">
                            {formatVND(p.contractValue)}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.stage === 'COMPLETED' || currentUser.role === 'SUPER_ADMIN'
                              ? canSeeSensitive
                                ? `Dự toán CP: ${formatVND(expectedBudget)} · LN: ${p.expectedProfitMargin}% · Thưởng: ${p.bonusPoolRate}%`
                                : `Quỹ thưởng team: ${p.bonusPoolRate}%`
                              : canSeeSensitive
                              ? `Dự toán CP: ${formatVND(expectedBudget)} · LN: ${p.expectedProfitMargin}%`
                              : `${formatDateVN(p.startDate)} → ${formatDateVN(p.endDate)}`}
                          </p>
                        </div>
                      ) : (
                        <div className="text-right">
                          <p className="text-xs font-mono-tabular text-slate-500">
                            {formatDateVN(p.startDate)} → {formatDateVN(p.endDate)}
                          </p>
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        {renderEditDeleteActions(p)}
                        <button
                          type="button"
                          onClick={() => onOpenProject(p.id)}
                          className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold px-4 py-2 rounded-xl shadow-sm text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>Mở dự án</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {myQuestTasks.length > 0 && (
                    <div
                      data-testid={`project-card-quest-box-${p.id}`}
                      className="rounded-xl border border-rose-200 bg-rose-50/45 p-2.5 space-y-1.5"
                    >
                      {myQuestTasks.map((qt) => (
                        <div
                          key={qt.id}
                          className="rounded-xl bg-white border border-rose-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-900 truncate">
                              {qt.title}
                            </p>
                            <p className="text-[11px] font-semibold text-rose-700">
                              {qt.reason}
                            </p>
                          </div>
                          {qt.kind === 'DIRECTOR_CLAIM' ? (
                            <button
                              type="button"
                              onClick={() => onClaimProjectAsGdda(p.id)}
                              className="shrink-0 px-3 py-1.5 rounded-xl hud-btn-rose text-[10px] font-bold cursor-pointer whitespace-nowrap"
                            >
                              Nhận dự án ngay
                            </button>
                          ) : qt.role ? (
                            <button
                              type="button"
                              onClick={() => onClaimQuestSlot(p.id, qt.role!)}
                              className="shrink-0 px-3 py-1.5 rounded-xl hud-btn-rose text-[10px] font-bold cursor-pointer whitespace-nowrap"
                            >
                              Nhận nhiệm vụ ngay
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Stage 1: GĐDA created -> Waiting Super Admin Approval */}
                  {p.stage === 'WAITING_DIRECTOR_APPROVAL' && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs font-bold text-amber-950">
                        Chờ Giám đốc công ty phê duyệt khởi tạo
                      </p>
                      {currentUser.role === 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          onClick={() => onApproveProjectByDirector(p.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-emerald text-xs font-bold cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Phê duyệt &amp; Đẩy nhiệm vụ</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Stage 2: Waiting 48h GĐDA Claim */}
                  {p.stage === 'WAITING_DIRECTOR_CLAIM' && (
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5 text-xs">
                        <Clock
                          className={`w-4 h-4 shrink-0 ${
                            countdown48.isUrgent ? 'text-rose-600' : 'text-amber-600'
                          }`}
                        />
                        <p className="font-bold text-slate-900">
                          Chờ GĐDA nhận dự án:{' '}
                          <span className="font-mono-tabular text-amber-700">
                            {countdown48.label}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {currentUser.role === 'PROJECT_DIRECTOR' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onClaimProjectAsGdda(p.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-slate text-xs font-bold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Nhận dự án</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRejectProjectAsGdda(p.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl hud-btn-neutral text-xs font-bold cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Từ chối</span>
                            </button>
                          </>
                        )}

                        {currentUser.role === 'SUPER_ADMIN' && (
                          <div className="flex flex-wrap items-center gap-2">
                            {activeGddas.length > 0 && (
                              <>
                                <select
                                  aria-label={`Chọn GĐDA chỉ định cho ${p.name}`}
                                  value={gddaSelectMap[p.id] ?? activeGddas[0]?.id ?? ''}
                                  onChange={(e) =>
                                    setGddaSelectMap((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                                >
                                  {activeGddas.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAssignGddaOverride(
                                      p.id,
                                      gddaSelectMap[p.id] ?? activeGddas[0]?.id ?? ''
                                    )
                                  }
                                  className="px-3.5 py-2 rounded-xl hud-btn-amber text-xs font-bold cursor-pointer"
                                >
                                  Chỉ định GĐDA
                                </button>
                              </>
                            )}
                            {onBypassGddaToDirectPm && (
                              <button
                                type="button"
                                data-testid={`bypass-gdda-btn-${p.id}`}
                                onClick={() => {
                                  onBypassGddaToDirectPm(p.id);
                                  setActiveTab('ACTIVE');
                                }}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-emerald text-xs font-bold cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Giao thẳng PM</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Stage 3 & Stage 4 (IN_EXECUTION with unfilled slots): Quest Board */}
                  {(p.stage === 'OPEN_QUEST_BOARD' || isRunningWithOpenSlots) && (
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">
                          {p.stage === 'IN_EXECUTION'
                            ? 'Vị trí nhân sự còn trống'
                            : 'Bảng nhận nhiệm vụ 24 giờ'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {canCloseProjectQuest(currentUser, p) &&
                            onCloseProjectQuest &&
                            !p.isQuestClosed && (
                              <button
                                type="button"
                                data-testid={`close-quest-btn-${p.id}`}
                                onClick={() => onCloseProjectQuest(p.id)}
                                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-neutral text-emerald-800 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Đóng nhận việc</span>
                              </button>
                            )}
                          {p.stage === 'OPEN_QUEST_BOARD' && canManage && (
                            <button
                              type="button"
                              onClick={() => onStartExecution(p.id)}
                              className="min-h-[36px] px-3.5 py-1.5 rounded-xl hud-btn-emerald text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Chốt Team &amp; Thi công
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {p.questSlots.map((slot) => {
                          const cd24 = formatCountdown(
                            slot.openedAt
                              ? new Date(
                                  new Date(slot.openedAt).getTime() + 24 * 3600 * 1000
                                ).toISOString()
                              : undefined,
                            nowMs
                          );
                          const isExpired = isQuestSlot24hExpired(slot, nowMs);
                          const filled = slot.claimedUserIds.length >= slot.requiredCount;
                          const claimedNames = slot.claimedUserIds
                            .map((uid) => users.find((u) => u.id === uid)?.name)
                            .filter(Boolean)
                            .join(', ');
                          const invitedNames = (slot.invitedUserIds ?? [])
                            .map((uid) => users.find((u) => u.id === uid)?.name)
                            .filter(Boolean);

                          const isInvitedMe =
                            !slot.invitedUserIds ||
                            slot.invitedUserIds.length === 0 ||
                            slot.invitedUserIds.includes(currentUser.id);
                          const isMyRoleSlot =
                            currentUser.role === slot.role && isInvitedMe;
                          const alreadyClaimedByMe =
                            slot.claimedUserIds.includes(currentUser.id) ||
                            p.leadPmId === currentUser.id ||
                            p.teamMemberIds.includes(currentUser.id);
                          const candidatesForRole = users.filter(
                            (u) =>
                              u.role === slot.role &&
                              u.status === 'ACTIVE' &&
                              !slot.claimedUserIds.includes(u.id)
                          );
                          const slotKey = `${p.id}-${slot.role}`;
                          const canDirectAssignNow =
                            !filled &&
                            canDirectAssignQuestAfter24h(
                              currentUser,
                              p,
                              slot,
                              nowMs
                            );

                          return (
                            <div
                              key={slot.role}
                              className={`p-3.5 rounded-lg border flex flex-col justify-between gap-2.5 text-xs ${
                                !filled && cd24.isExpired
                                  ? 'border-rose-200 bg-rose-50/40'
                                  : 'border-slate-200 bg-slate-50'
                              }`}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-slate-900">
                                    {getRoleLabel(slot.role)} ({slot.claimedUserIds.length}/{slot.requiredCount})
                                  </span>
                                  <span
                                    className={`font-mono-tabular font-semibold ${
                                      filled
                                        ? 'text-emerald-700'
                                        : cd24.isExpired
                                        ? 'text-rose-600'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {filled ? 'Đã đủ' : cd24.label}
                                  </span>
                                </div>
                                {invitedNames.length > 0 && (
                                  <p className="text-[11px] text-slate-600 mt-1">
                                    Đề xuất: {invitedNames.join(', ')}
                                  </p>
                                )}
                                <p className="text-slate-500 mt-1">
                                  {claimedNames
                                    ? `Đã xác nhận: ${claimedNames}`
                                    : 'Đang chờ nhân sự xác nhận nhận việc'}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {!filled && isMyRoleSlot && !alreadyClaimedByMe && (
                                  <button
                                    type="button"
                                    onClick={() => onClaimQuestSlot(p.id, slot.role)}
                                    className="w-full py-1.5 px-3 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    Nhận nhiệm vụ ngay
                                  </button>
                                )}

                                {canDirectAssignNow && candidatesForRole.length > 0 && (
                                  <div className="w-full flex items-center gap-1.5">
                                    <select
                                      aria-label={`Gán chỉ định trực tiếp ${getRoleLabel(slot.role)} cho ${p.name}`}
                                      value={
                                        slotSelectMap[slotKey] ??
                                        candidatesForRole[0]?.id ??
                                        ''
                                      }
                                      onChange={(e) =>
                                        setSlotSelectMap((prev) => ({
                                          ...prev,
                                          [slotKey]: e.target.value,
                                        }))
                                      }
                                      className="flex-1 min-w-0 px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
                                    >
                                      {candidatesForRole.map((c) => (
                                        <option key={c.id} value={c.id}>
                                          {c.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onAssignQuestSlotUser(
                                          p.id,
                                          slot.role,
                                          slotSelectMap[slotKey] ??
                                            candidatesForRole[0]?.id ??
                                            ''
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      <UserCheck className="w-3 h-3" />
                                      <span>
                                        {isExpired
                                          ? 'Gán chỉ định trực tiếp'
                                          : 'Gán nhân sự ngay (Bỏ qua 24h)'}
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: ACTIVE PROJECTS (Modern Card Grid) */}
      {activeTab === 'ACTIVE' && (
        <div>
          {activeProjects.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 p-12 text-center shadow-sm space-y-3">
              <p className="text-sm font-semibold text-slate-600">
                Chưa có công trình đang thực hiện phù hợp.
              </p>
              {canCreateProject(currentUser) && (
                <button
                  type="button"
                  onClick={onOpenCreateModal}
                  className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl shadow-sm cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>Tạo Dự án mới</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {activeProjects.map((p) => {
                const sched = evaluateScheduleVariance(p.scheduleTasks);
                const progressPct = Math.min(100, Math.max(0, Math.round(sched.avgActualProgress || 0)));
                const pm = users.find((u) => u.id === p.leadPmId);
                const myActions = getFlatRoleActionItemsForProject(
                  p,
                  currentUser,
                  acceptanceRecords.filter((r) => r.projectId === p.id),
                  undefined,
                  users
                );
                const firstAction = myActions[0];
                const showFinancial = canViewFinancialProjectTotals(currentUser);
                const hasUnseenChange = Boolean(
                  p.recentChangeSummary &&
                    !(p.seenByUserIds ?? []).includes(currentUser.id)
                );

                return (
                  <div
                    key={p.id}
                    data-testid={`project-grid-card-${p.id}`}
                    className={`rounded-2xl p-5 transition-all flex flex-col justify-between gap-4 ${
                      hasUnseenChange
                        ? 'bg-gradient-to-b from-orange-50/75 to-white border-2 border-orange-500 ring-2 ring-orange-400/35 shadow-md shadow-orange-200/60'
                        : 'bg-white border border-slate-200/90 shadow-sm hover:shadow-md hover:border-blue-300/80'
                    }`}
                  >
                    {/* Top: Optional Unseen Change Banner + Code Badge + Action Alert Badge + Overflow Menu + Title & Client */}
                    <div>
                      {hasUnseenChange && (
                        <div
                          data-testid={`project-change-alert-${p.id}`}
                          onClick={() => onOpenProject(p.id)}
                          className="mb-3 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 text-white px-2.5 py-1.5 flex items-center gap-1.5 text-[11px] font-extrabold shadow-sm cursor-pointer"
                          title={
                            p.recentChangeBy
                              ? `Cập nhật bởi ${p.recentChangeBy} — Bấm mở dự án để xem`
                              : 'Bấm mở dự án để xem'
                          }
                        >
                          <BellRing className="w-3.5 h-3.5 shrink-0 animate-pulse" />
                          <span className="truncate">
                            Cập nhật: {p.recentChangeSummary}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <span className="bg-indigo-50 text-indigo-700 font-bold px-2.5 py-1 rounded-lg text-xs font-mono-tabular shrink-0">
                            {p.code}
                          </span>
                          {myActions.length > 0 && (
                            <span
                              data-testid={`project-card-my-actions-badge-${p.id}`}
                              title={`${myActions.length} việc của bạn cần xử lý`}
                              className="inline-flex items-center justify-center bg-rose-600 text-white font-bold px-2.5 py-1 rounded-full text-xs font-mono-tabular shadow-xs shrink-0"
                            >
                              {myActions.length} việc
                            </span>
                          )}
                        </div>
                        <div className="shrink-0">{renderEditDeleteActions(p)}</div>
                      </div>

                      <h3
                        onClick={() => onOpenProject(p.id)}
                        title={p.name}
                        className="text-lg font-extrabold text-slate-900 mt-3 leading-snug line-clamp-2 hover:text-blue-700 transition-colors cursor-pointer"
                      >
                        {p.name}
                      </h3>
                      <p className="text-sm text-slate-500 mt-1 truncate">
                        {p.client}
                      </p>
                    </div>

                    {/* Middle: Visual Progress Bar + PM & Timeline + Optional Urgent Task Jump */}
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-500">
                            Tiến độ thi công
                          </span>
                          <span className="font-mono-tabular tabular-nums font-extrabold text-blue-700">
                            {progressPct}%
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-500 to-indigo-600 transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            <span>PM phụ trách</span>
                          </span>
                          <span className="font-semibold text-slate-800 truncate">
                            {pm?.name ?? 'Chưa gán'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>Thời gian thi công</span>
                          </span>
                          <span className="font-mono-tabular tabular-nums font-medium text-slate-700 shrink-0">
                            {formatDateVN(p.startDate)} → {formatDateVN(p.endDate)}
                          </span>
                        </div>
                      </div>

                      {firstAction && (
                        <button
                          type="button"
                          data-testid={`project-card-jump-action-${firstAction.id}`}
                          onClick={() => {
                            if (onOpenProjectAction) {
                              onOpenProjectAction(p.id, firstAction);
                            } else {
                              onOpenProject(p.id);
                            }
                          }}
                          className="w-full rounded-xl border border-rose-200 bg-rose-50/75 hover:bg-rose-100/80 px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                        >
                          <span className="text-[11px] font-bold text-rose-800 truncate">
                            {firstAction.reason}
                          </span>
                          <span className="text-[11px] font-extrabold text-rose-700 whitespace-nowrap shrink-0">
                            Xử lý →
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Footer: Contract Value + Prominent Mở dự án CTA */}
                    <div className="pt-3.5 border-t border-slate-100 flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-[11px] font-medium text-slate-400">
                          {showFinancial ? 'Giá trị Hợp đồng' : 'Địa điểm'}
                        </span>
                        <span className="block text-base font-extrabold text-slate-900 tabular-nums font-mono-tabular truncate mt-0.5">
                          {showFinancial
                            ? formatVND(p.contractValue)
                            : p.location || '—'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenProject(p.id)}
                        className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Mở dự án</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: COMPLETED PROJECTS (YEAR -> MONTH 2-TIER FILTER) */}
      {activeTab === 'COMPLETED' && (
        <div className="space-y-4">
          <div className="hud-card p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 mr-1">
                Năm nghiệm thu:
              </span>
              {YEARS.map((yr) => {
                const yrCount = completedProjectsAll.filter((p) =>
                  (p.completedDate || p.endDate).startsWith(yr)
                ).length;
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => {
                      setSelectedYear(yr);
                      setSelectedMonth('ALL');
                    }}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold font-mono-tabular cursor-pointer ${
                      selectedYear === yr
                        ? 'hud-btn-slate'
                        : 'hud-btn-neutral'
                    }`}
                  >
                    {yr} ({yrCount})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedMonth('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  selectedMonth === 'ALL'
                    ? 'hud-btn-amber'
                    : 'hud-btn-neutral'
                }`}
              >
                Cả năm {selectedYear} ({completedInYear.length})
              </button>
              {MONTHS.map((m) => {
                const mCount = completedInYear.filter(
                  (p) => Number((p.completedDate || p.endDate).split('-')[1]) === m
                ).length;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMonth(m)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-medium font-mono-tabular cursor-pointer ${
                      selectedMonth === m
                        ? 'hud-btn-amber font-bold'
                        : mCount > 0
                        ? 'bg-slate-100 text-slate-900 hover:bg-slate-200'
                        : 'bg-white border border-slate-200 text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    Tháng {m} ({mCount})
                  </button>
                );
              })}
            </div>
          </div>

          {completedFiltered.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center text-sm text-slate-500 shadow-sm">
              Không có công trình hoàn thành trong bộ lọc này.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {completedFiltered.map((p) => {
                const pm = users.find((u) => u.id === p.leadPmId);
                const myActions = getFlatRoleActionItemsForProject(
                  p,
                  currentUser,
                  acceptanceRecords.filter((r) => r.projectId === p.id),
                  undefined,
                  users
                );
                const firstAction = myActions[0];
                const showFinancial = canViewFinancialProjectTotals(currentUser);
                const hasUnseenChange = Boolean(
                  p.recentChangeSummary &&
                    !(p.seenByUserIds ?? []).includes(currentUser.id)
                );

                return (
                  <div
                    key={p.id}
                    data-testid={`project-completed-card-${p.id}`}
                    className={`rounded-2xl p-5 transition-all flex flex-col justify-between gap-4 ${
                      hasUnseenChange
                        ? 'bg-gradient-to-b from-orange-50/75 to-white border-2 border-orange-500 ring-2 ring-orange-400/35 shadow-md shadow-orange-200/60'
                        : 'bg-white border border-slate-200/90 shadow-sm hover:shadow-md hover:border-emerald-300/80'
                    }`}
                  >
                    {/* Top */}
                    <div>
                      {hasUnseenChange && (
                        <div
                          data-testid={`project-change-alert-${p.id}`}
                          onClick={() => onOpenProject(p.id)}
                          className="mb-3 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 text-white px-2.5 py-1.5 flex items-center gap-1.5 text-[11px] font-extrabold shadow-sm cursor-pointer"
                        >
                          <BellRing className="w-3.5 h-3.5 shrink-0 animate-pulse" />
                          <span className="truncate">
                            Cập nhật: {p.recentChangeSummary}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <span className="bg-indigo-50 text-indigo-700 font-bold px-2.5 py-1 rounded-lg text-xs font-mono-tabular shrink-0">
                            {p.code}
                          </span>
                          <span className="bg-emerald-50 text-emerald-700 font-bold px-2.5 py-1 rounded-lg text-xs shrink-0">
                            Hoàn thành
                          </span>
                          {myActions.length > 0 && (
                            <span
                              data-testid={`project-card-my-actions-badge-${p.id}`}
                              title={`${myActions.length} việc của bạn cần xử lý`}
                              className="inline-flex items-center justify-center bg-rose-600 text-white font-bold px-2.5 py-1 rounded-full text-xs font-mono-tabular shadow-xs shrink-0"
                            >
                              {myActions.length} việc
                            </span>
                          )}
                        </div>
                        <div className="shrink-0">{renderEditDeleteActions(p)}</div>
                      </div>

                      <h3
                        onClick={() => onOpenProject(p.id)}
                        title={p.name}
                        className="text-lg font-extrabold text-slate-900 mt-3 leading-snug line-clamp-2 hover:text-blue-700 transition-colors cursor-pointer"
                      >
                        {p.name}
                      </h3>
                      <p className="text-sm text-slate-500 mt-1 truncate">
                        {p.client}
                      </p>
                    </div>

                    {/* Middle */}
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-500">
                            Tiến độ thi công
                          </span>
                          <span className="font-mono-tabular tabular-nums font-extrabold text-emerald-700">
                            100%
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500" />
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            <span>PM phụ trách</span>
                          </span>
                          <span className="font-semibold text-slate-800 truncate">
                            {pm?.name ?? 'Chưa gán'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>Ngày hoàn thành</span>
                          </span>
                          <span className="font-mono-tabular tabular-nums font-semibold text-emerald-700 shrink-0">
                            {formatDateVN(p.completedDate || p.endDate)}
                          </span>
                        </div>
                      </div>

                      {firstAction && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenProjectAction
                              ? onOpenProjectAction(p.id, firstAction)
                              : onOpenProject(p.id)
                          }
                          className="w-full rounded-xl border border-rose-200 bg-rose-50/75 hover:bg-rose-100/80 px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                        >
                          <span className="text-[11px] font-bold text-rose-800 truncate">
                            {firstAction.reason}
                          </span>
                          <span className="text-[11px] font-extrabold text-rose-700 whitespace-nowrap shrink-0">
                            Xử lý →
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Footer */}
                    <div className="pt-3.5 border-t border-slate-100 flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-[11px] font-medium text-slate-400">
                          {showFinancial ? 'Giá trị Hợp đồng' : 'Địa điểm'}
                        </span>
                        <span className="block text-base font-extrabold text-slate-900 tabular-nums font-mono-tabular truncate mt-0.5">
                          {showFinancial
                            ? formatVND(p.contractValue)
                            : p.location || '—'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenProject(p.id)}
                        className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Mở dự án</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Permanent Project Deletion Confirmation Modal */}
      {confirmDeleteProject && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa vĩnh viễn dự án"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="rounded-lg bg-rose-100 p-2 text-rose-700 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Xác nhận xóa vĩnh viễn dự án?
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">
                      Hành động này sẽ xóa hoàn toàn dự án{' '}
                      <strong>
                        {confirmDeleteProject.code} · {confirmDeleteProject.name}
                      </strong>{' '}
                      cùng toàn bộ dữ liệu liên quan. Không thể hoàn tác.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteProject(null)}
                  aria-label="Đóng"
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 bg-slate-50 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteProject.id;
                  setConfirmDeleteProject(null);
                  onDeleteProject?.(id);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
