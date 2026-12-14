import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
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
  }, [initialTab]);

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
    <div className="space-y-6">
      {/* Header & Search & Create CTA */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-bold text-slate-900">
            Dự án Thi công
          </h2>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã, tên dự án, CĐT..."
                className="pl-9 pr-3 py-2 min-h-[40px] text-xs border border-slate-200 rounded-xl w-full sm:w-60 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {canCreateProject(currentUser) && (
              <button
                type="button"
                onClick={onOpenCreateModal}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 cursor-pointer w-full sm:w-auto"
              >
                <FolderPlus className="w-4 h-4" />
                <span>+ Dự án mới</span>
              </button>
            )}
          </div>
        </div>

        {/* 3 Status Tabs with Count & Personal Red Alert Badges */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            data-testid="projects-tab-pending"
            onClick={() => setActiveTab('PENDING')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'PENDING'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span>Chờ nhận ({pendingProjects.length})</span>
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
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ACTIVE'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'COMPLETED'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span>Đã hoàn thành ({completedProjectsAll.length})</span>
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
      </div>

      {/* TAB 1: PENDING / QUEST BOARD */}
      {activeTab === 'PENDING' && (
        <div className="space-y-4">
          {pendingProjects.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Hiện không có dự án nào đang chờ nhận hoặc mở tuyển vị trí phù hợp với vai trò của bạn.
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

              return (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono-tabular font-bold text-slate-800">
                          {p.code}
                        </span>
                        {totalCardActions > 0 && (
                          <span
                            data-testid={`project-card-my-actions-badge-${p.id}`}
                            title={`${totalCardActions} việc của tôi cần xử lý`}
                            className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm shrink-0"
                          >
                            {totalCardActions}
                          </span>
                        )}
                        <span>·</span>
                        <span>{p.client}</span>
                        <span>·</span>
                        <span>{p.location}</span>
                        {p.isDirectPM && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-amber-700">
                              Giao thẳng PM (Không GĐDA)
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 mt-1">
                        {p.name}
                      </h3>
                      {isRunningWithOpenSlots && (
                        <div className="mt-2 inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-md border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900">
                          <span>
                            {myOpenSlots.length > 0
                              ? `Dự án đang chạy — Đang tuyển vị trí ${getRoleLabel(myOpenSlots[0].role)} (${myOpenSlots[0].claimedUserIds.length}/${myOpenSlots[0].requiredCount})`
                              : `Dự án đang chạy — Còn ${unfilledSlots.length} vị trí chưa nhận đủ`}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      {canViewFinancialProjectTotals(currentUser) ? (
                        <div className="text-right">
                          <p className="text-base font-bold font-mono-tabular text-slate-900">
                            {formatVND(p.contractValue)}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.stage === 'COMPLETED' || currentUser.role === 'SUPER_ADMIN'
                              ? canSeeSensitive
                                ? `Dự toán CP: ${formatVND(expectedBudget)} · LN: ${p.expectedProfitMargin}% · Thưởng: ${p.bonusPoolRate}%`
                                : `Quỹ thưởng team: ${p.bonusPoolRate}%`
                              : canSeeSensitive
                              ? `Dự toán CP: ${formatVND(expectedBudget)} · LN: ${p.expectedProfitMargin}% · 🔒 Quỹ thưởng đang khóa`
                              : '🔒 Quỹ thưởng đang khóa đến khi đóng dự án'}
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
                        <button
                          type="button"
                          onClick={() => onOpenProject(p.id)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Mở chi tiết
                        </button>
                        {renderEditDeleteActions(p)}
                      </div>
                    </div>
                  </div>

                  {totalCardActions > 0 && (
                    <div
                      data-testid={`project-card-my-actions-box-${p.id}`}
                      className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-2"
                    >
                      <p className="text-[11px] font-extrabold text-rose-800">
                        🔴 Việc của tôi cần xử lý ({totalCardActions})
                      </p>
                      <div className="space-y-2">
                        {myQuestTasks.map((qt) => (
                          <div
                            key={qt.id}
                            className="rounded-md bg-white border border-rose-200/80 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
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
                                className="shrink-0 px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap"
                              >
                                Nhận dự án ngay
                              </button>
                            ) : qt.role ? (
                              <button
                                type="button"
                                onClick={() => onClaimQuestSlot(p.id, qt.role!)}
                                className="shrink-0 px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap"
                              >
                                Nhận nhiệm vụ ngay
                              </button>
                            ) : null}
                          </div>
                        ))}
                        {myActions.slice(0, 2).map((act) => (
                          <div
                            key={act.id}
                            className="rounded-md bg-white border border-rose-200/80 px-2.5 py-2 flex flex-wrap items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold text-slate-900 truncate">
                                {act.title}
                              </p>
                              <p className="text-[11px] font-semibold text-rose-700">
                                {act.reason}
                              </p>
                              {act.locationPath && (
                                <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                                  📍 Vị trí: {act.locationPath}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              data-testid={`project-card-jump-action-${act.id}`}
                              onClick={() => {
                                if (onOpenProjectAction) {
                                  onOpenProjectAction(p.id, act);
                                } else {
                                  onOpenProject(p.id);
                                }
                              }}
                              className="shrink-0 px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap"
                            >
                              👉 Đi tới vị trí xử lý ngay
                            </button>
                          </div>
                        ))}
                        {myActions.length > 2 && (
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                          >
                            + Xem thêm {myActions.length - 2} việc khác bên trong dự án →
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Stage 1: GĐDA created -> Waiting Super Admin Approval */}
                  {p.stage === 'WAITING_DIRECTOR_APPROVAL' && (
                    <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-amber-900">
                        <p className="font-bold">
                          Trạng thái: Chờ Giám đốc công ty phê duyệt
                        </p>
                        <p className="mt-0.5">
                          Dự án do GĐDA khởi tạo. Sau khi Giám đốc công ty bấm Phê duyệt, thông báo nhiệm vụ 24h sẽ chính thức đẩy tới toàn bộ nhân sự đã chọn.
                        </p>
                      </div>
                      {currentUser.role === 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          onClick={() => onApproveProjectByDirector(p.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Phê duyệt &amp; Đẩy nhiệm vụ cho Team</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Stage 2: Waiting 48h GĐDA Claim */}
                  {p.stage === 'WAITING_DIRECTOR_CLAIM' && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3 text-xs">
                        <Clock
                          className={`w-5 h-5 ${
                            countdown48.isUrgent ? 'text-red-600' : 'text-amber-600'
                          }`}
                        />
                        <div>
                          <p className="font-bold text-slate-900">
                            Đếm ngược 48 giờ chờ Giám đốc dự án (GĐDA) nhận dự án:{' '}
                            <span className="font-mono-tabular text-amber-700">
                              {countdown48.label}
                            </span>
                          </p>
                          <p className="text-slate-500 mt-0.5">
                            {activeGddas.length === 0
                              ? 'Hiện chưa có tài khoản Giám đốc dự án (PROJECT_DIRECTOR) nào đang hoạt động. Bấm "Giao thẳng PM (Bỏ qua GĐDA)" để tắt đếm ngược và chuyển ngay sang Đang thực hiện.'
                              : 'Quá 48h chưa có GĐDA nhận, Giám đốc công ty có thể chỉ định trực tiếp GĐDA hoặc chuyển Giao thẳng PM.'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {currentUser.role === 'PROJECT_DIRECTOR' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onClaimProjectAsGdda(p.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Nhận dự án</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRejectProjectAsGdda(p.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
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
                                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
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
                                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Chỉ định Giám đốc dự án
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
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Giao thẳng PM (Bỏ qua GĐDA)</span>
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
                            ? 'Vị trí nhân sự còn trống cần nhận / bổ sung vào dự án đang chạy'
                            : 'Bảng nhận nhiệm vụ 24 giờ (Quá 24h mở khóa “Gán chỉ định trực tiếp”)'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {canCloseProjectQuest(currentUser, p) &&
                            onCloseProjectQuest &&
                            !p.isQuestClosed && (
                              <button
                                type="button"
                                data-testid={`close-quest-btn-${p.id}`}
                                onClick={() => onCloseProjectQuest(p.id)}
                                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Đóng nhận việc (Bỏ qua vị trí trống)</span>
                              </button>
                            )}
                          {p.stage === 'OPEN_QUEST_BOARD' && canManage && (
                            <button
                              type="button"
                              onClick={() => onStartExecution(p.id)}
                              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Chốt Team &amp; Chuyển sang Đang thực hiện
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

      {/* TAB 2: ACTIVE PROJECTS */}
      {activeTab === 'ACTIVE' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {activeProjects.length === 0 ? (
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Bạn chưa được phân công vào công trình đang thực hiện nào.
            </div>
          ) : (
            activeProjects.map((p) => {
              const sched = evaluateScheduleVariance(p.scheduleTasks);
              const gdda = users.find((u) => u.id === p.directorId);
              const pm = users.find((u) => u.id === p.leadPmId);
              const myActions = getFlatRoleActionItemsForProject(
                p,
                currentUser,
                acceptanceRecords.filter((r) => r.projectId === p.id),
                undefined,
                users
              );
              return (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-bold text-slate-800">
                        {p.code}
                      </span>
                      <div className="flex items-center gap-2">
                        {myActions.length > 0 && (
                          <span
                            data-testid={`project-card-my-actions-badge-${p.id}`}
                            title={`${myActions.length} việc của tôi cần xử lý`}
                            className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm shrink-0"
                          >
                            {myActions.length}
                          </span>
                        )}
                        <span>
                          {p.isDirectPM
                            ? 'Giao thẳng PM (Không GĐDA)'
                            : `GĐDA: ${gdda?.name ?? '—'}`}
                        </span>
                      </div>
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 mt-1">
                      {p.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {p.client} · {p.location}
                    </p>
                  </div>

                  {myActions.length > 0 && (
                    <div
                      data-testid={`project-card-my-actions-box-${p.id}`}
                      className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-2"
                    >
                      <p className="text-[11px] font-extrabold text-rose-800">
                        🔴 Việc của tôi cần xử lý ({myActions.length})
                      </p>
                      <div className="space-y-2">
                        {myActions.slice(0, 2).map((act) => (
                          <div
                            key={act.id}
                            className="rounded-md bg-white border border-rose-200/80 px-2.5 py-2 flex flex-col gap-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-slate-900 truncate">
                                  {act.title}
                                </p>
                                <p className="text-[11px] font-semibold text-rose-700">
                                  {act.reason}
                                </p>
                                {act.locationPath && (
                                  <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                                    📍 Vị trí: {act.locationPath}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                data-testid={`project-card-jump-action-${act.id}`}
                                onClick={() => {
                                  if (onOpenProjectAction) {
                                    onOpenProjectAction(p.id, act);
                                  } else {
                                    onOpenProject(p.id);
                                  }
                                }}
                                className="shrink-0 px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap"
                              >
                                👉 Đi tới vị trí xử lý ngay
                              </button>
                            </div>
                          </div>
                        ))}
                        {myActions.length > 2 && (
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                          >
                            + Xem thêm {myActions.length - 2} việc khác bên trong dự án →
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div
                    className={`grid ${
                      canViewFinancialProjectTotals(currentUser) ? 'grid-cols-3' : 'grid-cols-2'
                    } gap-3 py-3 border-y border-slate-100 text-xs`}
                  >
                    {canViewFinancialProjectTotals(currentUser) && (
                      <div>
                        <p className="text-slate-400">Giá trị hợp đồng</p>
                        <p className="font-mono-tabular font-bold text-slate-900 mt-0.5">
                          {formatVND(p.contractValue)}
                        </p>
                      </div>
                    )}
                    <div>
                      <p className="text-slate-400">PM phụ trách</p>
                      <p className="font-semibold text-slate-900 mt-0.5 truncate">
                        {pm?.name ?? 'Chưa gán'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Tiến độ thực tế</p>
                      <p className="font-mono-tabular font-bold text-emerald-700 mt-0.5">
                        {sched.avgActualProgress}% / {sched.avgPlannedProgress}%
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono-tabular text-slate-500">
                      {formatDateVN(p.startDate)} → {formatDateVN(p.endDate)}
                    </span>
                    <div className="flex items-center gap-2">
                      {renderEditDeleteActions(p)}
                      <button
                        type="button"
                        onClick={() => onOpenProject(p.id)}
                        className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                      >
                        Mở chi tiết công trình
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: COMPLETED PROJECTS (YEAR -> MONTH 2-TIER FILTER) */}
      {activeTab === 'COMPLETED' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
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
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold font-mono-tabular cursor-pointer ${
                      selectedYear === yr
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  selectedMonth === 'ALL'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100'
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
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium font-mono-tabular cursor-pointer ${
                      selectedMonth === m
                        ? 'bg-amber-600 text-white font-semibold'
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
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Không có công trình hoàn thành nào trong bộ lọc thời gian đã chọn.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Mobile Card View (< md) */}
              <div className="md:hidden divide-y divide-slate-100">
                {completedFiltered.map((p) => {
                  const myActions = getFlatRoleActionItemsForProject(
                    p,
                    currentUser,
                    acceptanceRecords.filter((r) => r.projectId === p.id),
                    undefined,
                    users
                  );
                  return (
                    <div key={p.id} className="p-4 space-y-2.5 text-xs">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono-tabular text-slate-500">
                            {p.code} {p.isDirectPM ? '· Giao thẳng PM' : ''}
                          </p>
                          {myActions.length > 0 && (
                            <span
                              data-testid={`project-card-my-actions-badge-${p.id}-mobile`}
                              title={`${myActions.length} việc của tôi cần xử lý`}
                              className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm shrink-0"
                            >
                              {myActions.length}
                            </span>
                          )}
                        </div>
                        <p className="font-bold text-slate-900 text-sm mt-0.5">
                          {p.name}
                        </p>
                        <p className="text-slate-600 mt-0.5">{p.client}</p>
                      </div>
                      {myActions.length > 0 && (
                        <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-2.5 space-y-1.5">
                          {myActions.slice(0, 1).map((act) => (
                            <div key={act.id} className="space-y-1">
                              <p className="font-bold text-rose-800">{act.reason}</p>
                              {act.locationPath && (
                                <p className="text-[10px] text-slate-600">
                                  📍 Vị trí: {act.locationPath}
                                </p>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenProjectAction
                                    ? onOpenProjectAction(p.id, act)
                                    : onOpenProject(p.id)
                                }
                                className="px-2.5 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                👉 Đi tới vị trí xử lý ngay
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between bg-slate-50 p-3 rounded-lg border border-slate-100">
                        <div>
                          <span className="text-slate-400 block">Hoàn thành</span>
                          <span className="font-mono-tabular text-emerald-700 font-semibold">
                            {formatDateVN(p.completedDate || p.endDate)}
                          </span>
                        </div>
                        {canViewFinancialProjectTotals(currentUser) && (
                          <div className="text-right">
                            <span className="text-slate-400 block">
                              Giá trị quyết toán
                            </span>
                            <span className="font-mono-tabular font-bold text-slate-900">
                              {formatVND(p.contractValue)}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenProject(p.id)}
                          className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-900 hover:text-white font-semibold cursor-pointer"
                        >
                          Xem hồ sơ &amp; Quyết toán
                        </button>
                        {renderEditDeleteActions(p)}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="py-3 px-4">Mã &amp; Tên dự án</th>
                      <th className="py-3 px-4">Chủ đầu tư</th>
                      <th className="py-3 px-4">Ngày hoàn thành</th>
                      {canViewFinancialProjectTotals(currentUser) && (
                        <th className="py-3 px-4 text-right">
                          Giá trị quyết toán HĐ
                        </th>
                      )}
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completedFiltered.map((p) => {
                      const myActions = getFlatRoleActionItemsForProject(
                        p,
                        currentUser,
                        acceptanceRecords.filter((r) => r.projectId === p.id),
                        undefined,
                        users
                      );
                      const firstAction = myActions[0];
                      return (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-bold text-slate-900 text-sm">
                                {p.name}
                              </p>
                              {myActions.length > 0 && (
                                <span
                                  data-testid={`project-card-my-actions-badge-${p.id}`}
                                  title={`${myActions.length} việc của tôi cần xử lý`}
                                  className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white font-mono-tabular text-[11px] font-bold shadow-sm shrink-0"
                                >
                                  {myActions.length}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-500 font-mono-tabular mt-0.5">
                              {p.code} {p.isDirectPM ? '· Giao thẳng PM' : ''}
                            </p>
                            {firstAction && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-md border border-rose-200 bg-rose-50/50 px-2.5 py-1.5">
                                <div className="text-[11px] text-rose-800">
                                  <span className="font-bold">{firstAction.reason}</span>
                                  {firstAction.locationPath && (
                                    <span className="block text-[10px] text-slate-600">
                                      📍 Vị trí: {firstAction.locationPath}
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenProjectAction
                                      ? onOpenProjectAction(p.id, firstAction)
                                      : onOpenProject(p.id)
                                  }
                                  className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap"
                                >
                                  👉 Đi tới vị trí xử lý ngay
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-slate-700">{p.client}</td>
                          <td className="py-3.5 px-4 font-mono-tabular text-emerald-700 font-semibold">
                            {formatDateVN(p.completedDate || p.endDate)}
                          </td>
                          {canViewFinancialProjectTotals(currentUser) && (
                            <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-slate-900">
                              {formatVND(p.contractValue)}
                            </td>
                          )}
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              {renderEditDeleteActions(p)}
                              <button
                                type="button"
                                onClick={() => onOpenProject(p.id)}
                                className="px-3.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-900 hover:text-white font-semibold cursor-pointer"
                              >
                                Xem hồ sơ &amp; Quyết toán
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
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
