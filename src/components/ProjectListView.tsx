import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FolderPlus,
  Search,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { Project, ProjectTabStatus, RoleId, UserAccount } from '../types/nikkoh';
import {
  formatCountdown,
  formatDateVN,
  formatVND,
  getRoleLabel,
} from '../utils/formatters';
import {
  canCreateProject,
  canManageProjectTeam,
  canViewProject,
  canViewSensitiveFinancials,
  getProjectTabStatus,
} from '../utils/permissions';
import { evaluateScheduleVariance } from '../utils/calculations';

interface ProjectListViewProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  initialTab?: ProjectTabStatus;
  onOpenProject: (projectId: string) => void;
  onOpenCreateModal: () => void;
  onApproveProjectByDirector: (projectId: string) => void;
  onClaimProjectAsGdda: (projectId: string) => void;
  onRejectProjectAsGdda: (projectId: string) => void;
  onAssignGddaOverride: (projectId: string, directorId: string) => void;
  onClaimQuestSlot: (projectId: string, role: RoleId) => void;
  onAssignQuestSlotUser: (projectId: string, role: RoleId, userId: string) => void;
  onStartExecution: (projectId: string) => void;
}

const YEARS = ['2025', '2026', '2027'];
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export const ProjectListView: React.FC<ProjectListViewProps> = ({
  currentUser,
  users,
  projects,
  initialTab = 'ACTIVE',
  onOpenProject,
  onOpenCreateModal,
  onApproveProjectByDirector,
  onClaimProjectAsGdda,
  onRejectProjectAsGdda,
  onAssignGddaOverride,
  onClaimQuestSlot,
  onAssignQuestSlotUser,
  onStartExecution,
}) => {
  const [activeTab, setActiveTab] = useState<ProjectTabStatus>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('2026');
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [gddaSelectMap, setGddaSelectMap] = useState<Record<string, string>>({});
  const [slotSelectMap, setSlotSelectMap] = useState<Record<string, string>>({});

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

  const pendingProjects = visibleProjects.filter((p) => getProjectTabStatus(p) === 'PENDING');
  const activeProjects = visibleProjects.filter((p) => getProjectTabStatus(p) === 'ACTIVE');
  const completedProjectsAll = visibleProjects.filter(
    (p) => getProjectTabStatus(p) === 'COMPLETED'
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

  const activeGddas = users.filter((u) => u.role === 'PROJECT_DIRECTOR' && u.status === 'ACTIVE');

  return (
    <div className="space-y-6">
      {/* Header & Search & Create CTA */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Quản lý Dự án Thi công (3 Trạng thái)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Phân quyền xem &amp; review theo Phương án A bảo mật chặt cho vai trò {getRoleLabel(currentUser.role)}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã, tên dự án, CĐT..."
                className="pl-9 pr-3 py-2 min-h-[44px] text-xs border border-slate-300 rounded-lg w-full sm:w-60 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {canCreateProject(currentUser) && (
              <button
                type="button"
                onClick={onOpenCreateModal}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer w-full sm:w-auto"
              >
                <FolderPlus className="w-4 h-4" />
                <span>Khởi tạo dự án mới</span>
              </button>
            )}
          </div>
        </div>

        {/* 3 Status Tabs with Count Badges */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setActiveTab('PENDING')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'PENDING'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tab 1: Đang chờ nhận / Quest Board ({pendingProjects.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ACTIVE')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ACTIVE'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tab 2: Đang thực hiện ({activeProjects.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('COMPLETED')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'COMPLETED'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tab 3: Đã hoàn thành ({completedProjectsAll.length})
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

              return (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono-tabular font-bold text-slate-800">{p.code}</span>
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
                      <h3 className="text-lg font-bold text-slate-900 mt-1">{p.name}</h3>
                    </div>

                    <div className="text-right">
                      <p className="text-base font-bold font-mono-tabular text-slate-900">
                        {formatVND(p.contractValue)}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {canSeeSensitive
                          ? `Lợi nhuận dự kiến: ${p.expectedProfitMargin}% · Quỹ thưởng: ${p.bonusPoolRate}%`
                          : `Quỹ thưởng team: ${p.bonusPoolRate}%`}
                      </p>
                    </div>
                  </div>

                  {/* Stage 1: GĐDA created -> Waiting Super Admin Approval */}
                  {p.stage === 'WAITING_DIRECTOR_APPROVAL' && (
                    <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-amber-900">
                        <p className="font-bold">Trạng thái: Chờ Giám đốc phê duyệt</p>
                        <p className="mt-0.5">
                          Dự án do GĐDA khởi tạo. Sau khi Giám đốc duyệt, các vị trí nhân sự sẽ được mở lên Bảng nhận nhiệm vụ (24h).
                        </p>
                      </div>
                      {currentUser.role === 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          onClick={() => onApproveProjectByDirector(p.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Duyệt dự án &amp; Mở Quest Board</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Stage 2: Waiting 48h GĐDA Claim */}
                  {p.stage === 'WAITING_DIRECTOR_CLAIM' && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3 text-xs">
                        <Clock className={`w-5 h-5 ${countdown48.isUrgent ? 'text-red-600' : 'text-amber-600'}`} />
                        <div>
                          <p className="font-bold text-slate-900">
                            Đếm ngược 48 giờ chờ Giám đốc dự án (GĐDA) nhận dự án:{' '}
                            <span className="font-mono-tabular text-amber-700">{countdown48.label}</span>
                          </p>
                          <p className="text-slate-500 mt-0.5">
                            Quá 48h chưa có GĐDA nhận, Giám đốc công ty có thể chỉ định trực tiếp GĐDA phụ trách.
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
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Chọn GĐDA chỉ định cho ${p.name}`}
                              value={gddaSelectMap[p.id] ?? activeGddas[0]?.id ?? ''}
                              onChange={(e) =>
                                setGddaSelectMap((prev) => ({ ...prev, [p.id]: e.target.value }))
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
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Stage 3: Quest Board (24h countdown per role) */}
                  {p.stage === 'OPEN_QUEST_BOARD' && (
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">
                          Bảng nhận nhiệm vụ (Giới hạn 24 giờ · Ai nhận trước được trước)
                        </p>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => onStartExecution(p.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Chốt Team &amp; Chuyển sang Đang thực hiện
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {p.questSlots.map((slot) => {
                          const cd24 = formatCountdown(slot.openedAt ? new Date(new Date(slot.openedAt).getTime() + 24 * 3600 * 1000).toISOString() : undefined, nowMs);
                          const filled = slot.claimedUserIds.length >= slot.requiredCount;
                          const claimedNames = slot.claimedUserIds
                            .map((uid) => users.find((u) => u.id === uid)?.name)
                            .filter(Boolean)
                            .join(', ');
                          const isMyRoleSlot = currentUser.role === slot.role;
                          const alreadyClaimedByMe = slot.claimedUserIds.includes(currentUser.id);
                          const candidatesForRole = users.filter(
                            (u) => u.role === slot.role && u.status === 'ACTIVE'
                          );
                          const slotKey = `${p.id}-${slot.role}`;

                          return (
                            <div
                              key={slot.role}
                              className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2.5 text-xs"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-slate-900">
                                    {getRoleLabel(slot.role)}
                                  </span>
                                  <span
                                    className={`font-mono-tabular font-semibold ${
                                      filled
                                        ? 'text-emerald-700'
                                        : cd24.isExpired
                                        ? 'text-red-600'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {filled ? 'Đã đủ' : cd24.label}
                                  </span>
                                </div>
                                <p className="text-slate-500 mt-1">
                                  {filled
                                    ? `Đã nhận: ${claimedNames}`
                                    : 'Đang mở vị trí chuyên môn'}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {!filled && isMyRoleSlot && !alreadyClaimedByMe && (
                                  <button
                                    type="button"
                                    onClick={() => onClaimQuestSlot(p.id, slot.role)}
                                    className="w-full py-1.5 px-3 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                                  >
                                    Nhận nhiệm vụ
                                  </button>
                                )}

                                {!filled && canManage && (cd24.isExpired || currentUser.role === 'SUPER_ADMIN') && (
                                  <div className="w-full flex items-center gap-1.5">
                                    <select
                                      aria-label={`Chỉ định ${getRoleLabel(slot.role)} cho ${p.name}`}
                                      value={slotSelectMap[slotKey] ?? candidatesForRole[0]?.id ?? ''}
                                      onChange={(e) =>
                                        setSlotSelectMap((prev) => ({
                                          ...prev,
                                          [slotKey]: e.target.value,
                                        }))
                                      }
                                      className="flex-1 px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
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
                                          slotSelectMap[slotKey] ?? candidatesForRole[0]?.id ?? ''
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      <UserCheck className="w-3 h-3" />
                                      <span>Chỉ định Team</span>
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
              return (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-bold text-slate-800">{p.code}</span>
                      <span>
                        {p.isDirectPM ? 'Giao thẳng PM (Không GĐDA)' : `GĐDA: ${gdda?.name ?? '—'}`}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 mt-1">{p.name}</h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {p.client} · {p.location}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100 text-xs">
                    <div>
                      <p className="text-slate-400">Giá trị hợp đồng</p>
                      <p className="font-mono-tabular font-bold text-slate-900 mt-0.5">
                        {formatVND(p.contractValue)}
                      </p>
                    </div>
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

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-tabular text-slate-500">
                      {formatDateVN(p.startDate)} → {formatDateVN(p.endDate)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenProject(p.id)}
                      className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      Mở chi tiết công trình
                    </button>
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
            {/* Tier 1: Years */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 mr-1">Năm nghiệm thu:</span>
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

            {/* Tier 2: Months 1 - 12 with counts */}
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
                {completedFiltered.map((p) => (
                  <div key={p.id} className="p-4 space-y-2.5 text-xs">
                    <div>
                      <p className="font-mono-tabular text-slate-500">
                        {p.code} {p.isDirectPM ? '· Giao thẳng PM' : ''}
                      </p>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">{p.name}</p>
                      <p className="text-slate-600 mt-0.5">{p.client}</p>
                    </div>
                    <div className="flex items-center justify-between bg-slate-50 p-3 rounded-lg border border-slate-100">
                      <div>
                        <span className="text-slate-400 block">Hoàn thành</span>
                        <span className="font-mono-tabular text-emerald-700 font-semibold">
                          {formatDateVN(p.completedDate || p.endDate)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">Giá trị quyết toán</span>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {formatVND(p.contractValue)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenProject(p.id)}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-900 hover:text-white font-semibold cursor-pointer"
                    >
                      Xem hồ sơ &amp; Quyết toán
                    </button>
                  </div>
                ))}
              </div>

              {/* Desktop Table View (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="py-3 px-4">Mã &amp; Tên dự án</th>
                      <th className="py-3 px-4">Chủ đầu tư</th>
                      <th className="py-3 px-4">Ngày hoàn thành</th>
                      <th className="py-3 px-4 text-right">Giá trị quyết toán HĐ</th>
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completedFiltered.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3.5 px-4">
                          <p className="font-bold text-slate-900 text-sm">{p.name}</p>
                          <p className="text-slate-500 font-mono-tabular mt-0.5">
                            {p.code} {p.isDirectPM ? '· Giao thẳng PM' : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700">{p.client}</td>
                        <td className="py-3.5 px-4 font-mono-tabular text-emerald-700 font-semibold">
                          {formatDateVN(p.completedDate || p.endDate)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-slate-900">
                          {formatVND(p.contractValue)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="px-3.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-900 hover:text-white font-semibold cursor-pointer"
                          >
                            Xem hồ sơ &amp; Quyết toán
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
