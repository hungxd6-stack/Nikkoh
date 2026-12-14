import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  BellRing,
  BookUser,
  Building2,
  Calendar,
  Camera,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FolderKanban,
  FolderPlus,
  Info,
  KeyRound,
  LogOut,
  MapPin,
  Package,
  PenTool,
  Plus,
  Receipt,
  ShoppingCart,
  Users,
  Wallet,
  Warehouse,
  X,
} from 'lucide-react';
import {
  AcceptanceRecord,
  AppNotification,
  Project,
  UserAccount,
} from '../types/nikkoh';
import {
  formatDateVN,
  formatVND,
  getRoleLabel,
  getRoleShortLabel,
} from '../utils/formatters';
import {
  calculateProjectFinancials,
  evaluateScheduleVariance,
} from '../utils/calculations';
import { calculateClientPaymentSchedule } from '../utils/clientPayments';
import {
  canCreateProject,
  canViewFinancialProjectTotals,
  canViewProject,
  canViewSensitiveFinancials,
  getProjectTabStatus,
  isSiteSupervisor,
} from '../utils/permissions';
import { computeAdvanceReconciliation } from '../utils/siteSupervisorWorkflow';
import {
  shouldShowProjectInActiveTab,
  shouldShowProjectInQuestTab,
} from '../utils/questBoard';
import {
  getFlatRoleActionItemsForProject,
  getPendingQuestPersonalTasks,
  type RoleActionAlertItem,
} from '../utils/projectAlerts';
import {
  BrowserPushPermission,
  deduplicateNotificationsList,
  DEFAULT_NOTIF_DEDUP_WINDOW_MS,
  getBrowserNotificationPermission,
  isIosSafariNonStandalone,
  requestBrowserNotificationPermission,
  syncWebPushSubscription,
} from '../services/notificationService';
import { NikkohLogo } from './NikkohLogo';

export type GlobalHudPopupId =
  | 'projects'
  | 'quest'
  | 'poQueue'
  | 'expenseQueue'
  | 'scheduleQueue'
  | 'warehouse'
  | 'bonusFunds'
  | 'partners'
  | 'accounts'
  | null;

export interface GlobalPriorityTask {
  id: string;
  project: Project;
  title: string;
  subtitle: string;
  severity: 'danger' | 'warning';
  kind: 'ROLE_ACTION' | 'QUEST';
  actionItem?: RoleActionAlertItem;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NK';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function collectGlobalPersonalTasks(
  projects: Project[],
  currentUser: UserAccount,
  acceptanceRecords: AcceptanceRecord[],
  users: UserAccount[]
): GlobalPriorityTask[] {
  const visible = projects.filter((p) => canViewProject(p, currentUser));
  const list: GlobalPriorityTask[] = [];

  for (const proj of visible) {
    const projAcc = acceptanceRecords.filter((r) => r.projectId === proj.id);
    const items = getFlatRoleActionItemsForProject(
      proj,
      currentUser,
      projAcc,
      undefined,
      users
    );
    for (const item of items) {
      list.push({
        id: `${proj.id}-${item.id}`,
        project: proj,
        title: `${proj.code} · ${item.title}`,
        subtitle: item.reason,
        severity: item.severity,
        kind: 'ROLE_ACTION',
        actionItem: item,
      });
    }

    if (shouldShowProjectInQuestTab(proj, currentUser)) {
      const qTasks = getPendingQuestPersonalTasks(proj, currentUser);
      for (const qt of qTasks) {
        list.push({
          id: `${proj.id}-${qt.id}`,
          project: proj,
          title: `${proj.code} · ${qt.title}`,
          subtitle: qt.reason,
          severity: 'warning',
          kind: 'QUEST',
        });
      }
    }
  }

  return list.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'danger' ? -1 : 1;
    return 0;
  });
}

// ============================================================================
// 1. TOP-LEFT FIXED HUD (Avatar + Name/Role + 2 Glossy Resource Bars)
// ============================================================================

interface HudTopLeftBarProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  selectedProject: Project | null;
  globalActionCount: number;
  onSelectUserId: (userId: string) => void;
  onOpenChangePassword: () => void;
  onOpenMySignature?: () => void;
  onLogout: () => void;
}

export const HudTopLeftBar: React.FC<HudTopLeftBarProps> = ({
  currentUser,
  users,
  projects,
  selectedProject,
  globalActionCount,
  onSelectUserId,
  onOpenChangePassword,
  onOpenMySignature,
  onLogout,
}) => {
  const [accountOpen, setAccountOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!accountOpen) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside, { passive: true });
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [accountOpen]);

  const activeUsers = users.filter((u) => u.status === 'ACTIVE');
  const isSupervisor = isSiteSupervisor(currentUser);
  const isPurchasingOnly =
    currentUser.role === 'PURCHASING' &&
    (!selectedProject || selectedProject.createdById !== currentUser.id);
  const showFinancialAggregate =
    canViewFinancialProjectTotals(currentUser) &&
    (canViewSensitiveFinancials(currentUser) ||
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'QS');

  // Compute Global or Project Resource Metrics
  const resourceBars = useMemo(() => {
    if (selectedProject) {
      const canSeeClientMoney = !isSupervisor && !isPurchasingOnly;
      const fin = calculateProjectFinancials(selectedProject);
      const clientPay = calculateClientPaymentSchedule(selectedProject);
      const sched = evaluateScheduleVariance(selectedProject.scheduleTasks);
      const activePos = (selectedProject.purchaseOrders ?? []).filter(
        (p) => p.status !== 'CANCELLED'
      );
      const approvedPos = activePos.filter((p) => p.status !== 'DRAFT');

      if (isSupervisor) {
        const myAdvs = (selectedProject.siteAdvances ?? []).filter(
          (a) => a.createdById === currentUser.id
        );
        const disbursed = myAdvs.reduce((s, a) => s + (a.disbursedAmount || 0), 0);
        const spent = myAdvs.reduce(
          (s, a) => s + computeAdvanceReconciliation(a, selectedProject).totalActualSpent,
          0
        );
        const bal = disbursed - spent;
        const pctSpent =
          disbursed > 0 ? Math.min(100, Math.round((spent / disbursed) * 100)) : 0;
        return {
          bar1: {
            label: 'TIẾN ĐỘ CT',
            value: `${sched.avgActualProgress}%`,
            pct: sched.avgActualProgress > 0 ? sched.avgActualProgress : 0,
            cssGradient: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
            icon: Calendar,
          },
          bar2: {
            label: 'TẠM ỨNG',
            value: formatVND(bal),
            pct: pctSpent > 0 ? pctSpent : 0,
            cssGradient: 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
            icon: Wallet,
          },
        };
      }

      if (isPurchasingOnly) {
        const poPct =
          activePos.length > 0
            ? Math.round((approvedPos.length / activePos.length) * 100)
            : 0;
        const draftCount = activePos.filter((p) => p.status === 'DRAFT').length;
        return {
          bar1: {
            label: 'PO ĐÃ DUYỆT',
            value: `${approvedPos.length}/${activePos.length}`,
            pct: approvedPos.length > 0 ? poPct : 0,
            cssGradient: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
            icon: ShoppingCart,
          },
          bar2: {
            label: 'PO ĐANG NHÁP',
            value: `${draftCount} hồ sơ`,
            pct: draftCount > 0 ? Math.min(100, draftCount * 20) : 0,
            cssGradient: 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
            icon: ClipboardCheck,
          },
        };
      }

      const effContract = Math.max(
        0,
        clientPay.effectiveContractValue || fin.effectiveContractValue
      );
      const totalCovered = Math.max(
        0,
        clientPay.totalReceivedFromClient + (clientPay.totalSettlementDeductions ?? 0)
      );
      const isFullyCollected =
        effContract > 0 &&
        (clientPay.totalRemainingFromClient <= 0 || totalCovered >= effContract);
      const collectedDisplayAmount = isFullyCollected
        ? effContract
        : Math.max(0, clientPay.totalReceivedFromClient);
      const collectedPct =
        effContract > 0
          ? isFullyCollected
            ? 100
            : totalCovered > 0
            ? Math.min(100, Math.round((totalCovered / effContract) * 100))
            : 0
          : 0;

      const actualSpent = Math.max(0, fin.totalActualSpent);
      const projectedPayable = Math.max(0, fin.totalProjectedPayable);
      const committed = actualSpent + projectedPayable;
      const cap = Math.max(fin.initialBudget, committed, effContract, 1);
      const actualPct =
        actualSpent > 0 ? Math.min(100, Math.round((actualSpent / cap) * 100)) : 0;
      const projectedPct =
        projectedPayable > 0
          ? Math.min(
              Math.max(0, 100 - actualPct),
              Math.round((projectedPayable / cap) * 100)
            )
          : 0;

      return {
        bar1: canSeeClientMoney
          ? {
              label: 'THỰC THU CĐT',
              value: `${formatVND(collectedDisplayAmount)} (${collectedPct}%)`,
              pct: collectedPct,
              cssGradient: 'linear-gradient(90deg, #059669 0%, #14b8a6 55%, #38bdf8 100%)',
              icon: Coins,
            }
          : {
              label: 'TIẾN ĐỘ CT',
              value: `${sched.avgActualProgress}%`,
              pct: sched.avgActualProgress > 0 ? sched.avgActualProgress : 0,
              cssGradient: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
              icon: Calendar,
            },
        bar2: {
          label: 'DỰ TOÁN CHI',
          value: formatVND(committed),
          pct: actualPct,
          secondPct: projectedPct,
          actualSpentText: formatVND(actualSpent),
          projectedPayableText: formatVND(projectedPayable),
          cssGradient: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 100%)',
          secondCssGradient: 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
          icon: Wallet,
        },
      };
    }

    // Global Metrics
    const visible = projects.filter((p) => canViewProject(p, currentUser));
    const active = projects.filter((p) =>
      shouldShowProjectInActiveTab(p, currentUser)
    );
    if (showFinancialAggregate) {
      const totalContract = active.reduce(
        (sum, p) => sum + calculateProjectFinancials(p).effectiveContractValue,
        0
      );
      const totalSpent = active.reduce(
        (sum, p) => sum + calculateProjectFinancials(p).totalActualSpent,
        0
      );
      const spendPct =
        totalContract > 0 && totalSpent > 0
          ? Math.min(100, Math.round((totalSpent / totalContract) * 100))
          : 0;
      return {
        bar1: {
          label: 'GIÁ TRỊ HĐ',
          value: formatVND(totalContract),
          pct: totalContract > 0 ? 100 : 0,
          cssGradient: 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 55%, #22d3ee 100%)',
          icon: Coins,
        },
        bar2: {
          label: 'THỰC CHI',
          value: `${formatVND(totalSpent)} (${spendPct}%)`,
          pct: totalSpent > 0 ? spendPct : 0,
          cssGradient: 'linear-gradient(90deg, #10b981 0%, #14b8a6 55%, #f59e0b 100%)',
          icon: Wallet,
        },
      };
    }

    const activeRatio =
      visible.length > 0 && active.length > 0
        ? Math.min(100, Math.round((active.length / visible.length) * 100))
        : 0;
    return {
      bar1: {
        label: 'CÔNG TRÌNH',
        value: `${active.length}/${visible.length} đang chạy`,
        pct: activeRatio,
        cssGradient: 'linear-gradient(90deg, #10b981 0%, #14b8a6 55%, #22d3ee 100%)',
        icon: Building2,
      },
      bar2: {
        label: 'VIỆC CỦA TÔI',
        value: `${globalActionCount} đầu việc`,
        pct: globalActionCount > 0 ? Math.min(100, globalActionCount * 16) : 0,
        cssGradient: 'linear-gradient(90deg, #2563eb 0%, #38bdf8 55%, #f59e0b 100%)',
        icon: ClipboardCheck,
      },
    };
  }, [
    currentUser,
    globalActionCount,
    isPurchasingOnly,
    isSupervisor,
    projects,
    selectedProject,
    showFinancialAggregate,
  ]);

  const Icon1 = resourceBars.bar1.icon;
  const Icon2 = resourceBars.bar2.icon;

  return (
    <div
      ref={menuRef}
      data-testid="game-hud-resource-bar"
      className="no-print fixed top-3 left-3 z-40 max-w-[calc(100vw-118px)] sm:max-w-[calc(100vw-230px)]"
    >
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        {/* Avatar + Name/Role Cluster */}
        <div className="relative">
          <button
            type="button"
            data-testid="hud-user-avatar-btn"
            onClick={() => setAccountOpen((v) => !v)}
            className="flex items-center gap-2 rounded-2xl bg-[#3b4b72]/95 hover:bg-[#435582] backdrop-blur-md border-2 border-blue-200/70 px-2.5 py-1.5 text-left text-white shadow-lg cursor-pointer transition-all"
          >
            <span className="w-9 h-9 rounded-xl bg-gradient-to-b from-blue-400 to-blue-600 border border-blue-200 flex items-center justify-center text-xs font-extrabold tracking-wide shadow-inner shrink-0">
              {getInitials(currentUser.name)}
            </span>
            <div className="min-w-0 pr-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold text-white truncate max-w-[130px] sm:max-w-[165px]">
                  {currentUser.name}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-blue-200 shrink-0" />
              </div>
              <p className="text-[10px] font-bold text-amber-300 truncate leading-tight">
                {getRoleShortLabel(currentUser.role)}
                {selectedProject ? ` · ${selectedProject.code}` : ''}
              </p>
            </div>
          </button>

          {accountOpen && (
            <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-[#f1f5f9] border-2 border-[#cbd5e1] shadow-2xl overflow-hidden z-50">
              <div className="hud-header-bar px-3.5 py-2.5 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-white truncate">
                    {currentUser.name}
                  </p>
                  <p className="text-[10px] text-amber-300 font-bold truncate">
                    {currentUser.position || getRoleLabel(currentUser.role)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAccountOpen(false)}
                  className="p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-2.5 space-y-2 text-xs">
                {currentUser.role === 'SUPER_ADMIN' && activeUsers.length > 1 && (
                  <div className="bg-white border border-[#cbd5e1] rounded-xl p-2 space-y-1">
                    <label
                      htmlFor="member-switcher-select"
                      className="text-[10px] font-extrabold uppercase tracking-wider text-[#3b4b72] block"
                    >
                      Chuyển góc nhìn nhân sự
                    </label>
                    <select
                      id="member-switcher-select"
                      value={currentUser.id}
                      onChange={(e) => {
                        onSelectUserId(e.target.value);
                        setAccountOpen(false);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2 py-1.5 text-xs font-bold text-slate-900"
                    >
                      {activeUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({getRoleShortLabel(u.role)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {onOpenMySignature && (
                  <button
                    type="button"
                    data-testid="header-my-signature-btn"
                    onClick={() => {
                      setAccountOpen(false);
                      onOpenMySignature();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-blue-50 border border-[#cbd5e1] text-slate-800 font-bold cursor-pointer"
                  >
                    <PenTool className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      {currentUser.signatureUrl
                        ? 'Cập nhật Chữ ký điện tử'
                        : 'Tạo Chữ ký điện tử'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenChangePassword();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-blue-50 border border-[#cbd5e1] text-slate-800 font-bold cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                  <span>Đổi mật khẩu</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    onLogout();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2 Smooth Linear-Gradient Resource Bars (Hidden on tiny xs, shown >= md) */}
        <div className="hidden md:flex items-center gap-2">
          {/* Bar 1 */}
          <div className="min-w-[196px] rounded-2xl bg-slate-900/88 backdrop-blur-md border-2 border-blue-200/75 px-3 py-1.5 text-white shadow-lg">
            <div className="flex items-center justify-between gap-2 text-[10px] whitespace-nowrap">
              <span className="inline-flex items-center gap-1 font-extrabold tracking-wider text-blue-200 shrink-0">
                <Icon1 className="w-3 h-3 text-cyan-300" />
                <span>{resourceBars.bar1.label}</span>
              </span>
              <span className="font-mono-tabular font-extrabold text-white">
                {resourceBars.bar1.value}
              </span>
            </div>
            <div className="mt-1 h-2.5 rounded-full bg-slate-800 border border-white/25 overflow-hidden">
              {resourceBars.bar1.pct > 0 && (
                <div
                  className="h-full rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, resourceBars.bar1.pct)}%`,
                    backgroundImage: resourceBars.bar1.cssGradient,
                  }}
                />
              )}
            </div>
          </div>

          {/* Bar 2 */}
          <div className="min-w-[210px] rounded-2xl bg-slate-900/88 backdrop-blur-md border-2 border-blue-200/75 px-3 py-1.5 text-white shadow-lg">
            <div className="flex items-center justify-between gap-2 text-[10px] whitespace-nowrap">
              <span className="inline-flex items-center gap-1 font-extrabold tracking-wider text-amber-200 shrink-0">
                <Icon2 className="w-3 h-3 text-amber-300" />
                <span>{resourceBars.bar2.label}</span>
              </span>
              <span className="font-mono-tabular font-extrabold text-white">
                {resourceBars.bar2.value}
              </span>
            </div>
            <div className="mt-1 h-2.5 rounded-full bg-slate-800 border border-white/25 overflow-hidden flex">
              {resourceBars.bar2.pct > 0 && (
                <div
                  className="h-full shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, resourceBars.bar2.pct)}%`,
                    backgroundImage: resourceBars.bar2.cssGradient,
                  }}
                />
              )}
              {'secondPct' in resourceBars.bar2 &&
                typeof resourceBars.bar2.secondPct === 'number' &&
                resourceBars.bar2.secondPct > 0 && (
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100 - resourceBars.bar2.pct, resourceBars.bar2.secondPct)}%`,
                      backgroundImage:
                        'secondCssGradient' in resourceBars.bar2 &&
                        resourceBars.bar2.secondCssGradient
                          ? resourceBars.bar2.secondCssGradient
                          : 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
                    }}
                  />
                )}
            </div>
            {'actualSpentText' in resourceBars.bar2 &&
              'projectedPayableText' in resourceBars.bar2 && (
                <div className="mt-1 flex items-center justify-between gap-2.5 text-[10px] font-mono-tabular whitespace-nowrap leading-none">
                  <span className="text-sky-300 font-bold">
                    Thực chi: {resourceBars.bar2.actualSpentText}
                  </span>
                  <span className="text-amber-300 font-bold">
                    Dự chi: {resourceBars.bar2.projectedPayableText}
                  </span>
                </div>
              )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. TOP-RIGHT FIXED HUD (Director Nhân sự button + Thông báo Bell & Popover)
// ============================================================================

interface HudTopRightBarProps {
  currentUser: UserAccount;
  notifications: AppNotification[];
  companyLogoUrl?: string;
  pendingApprovalsCount: number;
  isAccountsActive: boolean;
  onOpenAccountsPopup: () => void;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead?: (ids: string[]) => void;
  onCleanDuplicateNotifications?: () => Promise<number> | number | void;
  onSelectProjectFromNotification: (projectId: string) => void;
  onSelectNotification?: (notif: AppNotification) => void;
}

export const HudTopRightBar: React.FC<HudTopRightBarProps> = ({
  currentUser,
  notifications,
  companyLogoUrl,
  pendingApprovalsCount,
  isAccountsActive,
  onOpenAccountsPopup,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onCleanDuplicateNotifications,
  onSelectProjectFromNotification,
  onSelectNotification,
}) => {
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const [cleaningDuplicates, setCleaningDuplicates] = useState(false);
  const [cleanFeedback, setCleanFeedback] = useState<string | null>(null);
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const [pushPermission, setPushPermission] = useState<BrowserPushPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [iosHintDismissed, setIosHintDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('nikkoh_ios_a2hs_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [showIosHint] = useState(() => isIosSafariNonStandalone());
  const [requestingPush, setRequestingPush] = useState(false);

  useEffect(() => {
    if (!showNotifMenu) return;
    const handlePointerOutside = (event: MouseEvent | TouchEvent) => {
      const container = notifContainerRef.current;
      if (!container) return;
      if (!container.contains(event.target as Node)) {
        setShowNotifMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowNotifMenu(false);
    };
    document.addEventListener('mousedown', handlePointerOutside);
    document.addEventListener('touchstart', handlePointerOutside, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerOutside);
      document.removeEventListener('touchstart', handlePointerOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNotifMenu]);

  const rawVisibleNotifs = notifications.filter((n) => {
    if (currentUser.role === 'SITE_SUPERVISOR') {
      if (n.targetUserIds && n.targetUserIds.length > 0) {
        return n.targetUserIds.includes(currentUser.id);
      }
      if (!n.targetRoles.includes('SITE_SUPERVISOR')) return false;
      const text = `${n.title} ${n.message}`.toLowerCase();
      if (
        text.includes('70%') ||
        text.includes('kt-02') ||
        text.includes('đntt') ||
        text.includes('thu hồi tiền bảo hành') ||
        text.includes('bảo lãnh bảo hành') ||
        text.includes('quỹ thưởng')
      ) {
        return false;
      }
      return true;
    }
    if (n.targetUserIds && n.targetUserIds.length > 0) {
      return n.targetUserIds.includes(currentUser.id);
    }
    return n.targetRoles.includes(currentUser.role);
  });

  const { cleaned: visibleNotifs } = deduplicateNotificationsList(
    rawVisibleNotifs,
    DEFAULT_NOTIF_DEDUP_WINDOW_MS
  );
  const unreadCount = visibleNotifs.filter((n) => !n.read).length;

  const handleCleanDuplicatesClick = async () => {
    if (cleaningDuplicates || !onCleanDuplicateNotifications) return;
    setCleaningDuplicates(true);
    setCleanFeedback(null);
    try {
      const removed = await onCleanDuplicateNotifications();
      const count = typeof removed === 'number' ? removed : 0;
      setCleanFeedback(
        count > 0 ? `Đã dọn ${count} trùng` : 'Danh sách sạch'
      );
      setTimeout(() => setCleanFeedback(null), 3000);
    } finally {
      setCleaningDuplicates(false);
    }
  };

  const handleEnableDevicePush = async () => {
    setRequestingPush(true);
    try {
      const next = await requestBrowserNotificationPermission();
      setPushPermission(next);
      if (next === 'granted') {
        void syncWebPushSubscription(currentUser.id);
      }
    } finally {
      setRequestingPush(false);
    }
  };

  return (
    <div className="no-print fixed top-3 right-3 z-40 flex items-center gap-2">
      {/* Compact Brand Emblem (desktop) */}
      <div className="hidden xl:flex items-center rounded-2xl bg-[#3b4b72]/90 backdrop-blur-md border-2 border-blue-200/60 px-3 py-1.5 shadow-lg">
        <NikkohLogo
          variant="light"
          size="xs"
          layout="inline"
          customLogoUrl={companyLogoUrl}
        />
      </div>

      {/* Director-only Nhân sự icon button next to Thông báo */}
      {currentUser.role === 'SUPER_ADMIN' && (
        <button
          type="button"
          data-testid="hud-top-accounts-btn"
          onClick={onOpenAccountsPopup}
          title="Nhân sự & Tài khoản"
          className={`relative h-11 px-3 rounded-2xl border-2 shadow-lg flex items-center gap-1.5 text-xs font-extrabold text-white cursor-pointer transition-all ${
            isAccountsActive
              ? 'bg-gradient-to-b from-amber-400 to-amber-600 border-amber-200'
              : 'bg-gradient-to-b from-blue-400 to-blue-600 border-blue-200 hover:brightness-105'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Nhân sự</span>
          {pendingApprovalsCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm">
              {pendingApprovalsCount}
            </span>
          )}
        </button>
      )}

      {/* Notification Bell Button + Tasks/Mail Popover */}
      <div className="relative" ref={notifContainerRef}>
        <button
          type="button"
          onClick={() => setShowNotifMenu((prev) => !prev)}
          aria-label="Thông báo hệ thống"
          aria-expanded={showNotifMenu}
          aria-haspopup="dialog"
          data-testid="notification-bell-btn"
          className="relative h-11 w-11 sm:w-auto sm:px-3 rounded-2xl bg-gradient-to-b from-blue-400 to-blue-600 border-2 border-blue-200 shadow-lg text-white flex items-center justify-center gap-1.5 text-xs font-extrabold cursor-pointer hover:brightness-105"
        >
          <Bell className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Thông báo</span>
          {unreadCount > 0 && (
            <span
              data-testid="notification-unread-badge"
              className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm"
            >
              {unreadCount}
            </span>
          )}
        </button>

        {showNotifMenu && (
          <div
            role="dialog"
            aria-label="Hộp thoại thông báo hệ thống"
            data-testid="notification-popover"
            className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-[420px] bg-[#f1f5f9] border-2 border-[#cbd5e1] rounded-2xl shadow-2xl z-50 overflow-hidden"
          >
            <div className="px-4 py-3 hud-header-bar flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold text-white">
                    Thông báo ({visibleNotifs.length})
                  </span>
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold font-mono-tabular">
                      {unreadCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-200 truncate">
                  {getRoleLabel(currentUser.role)}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    data-testid="mark-all-notifs-read-btn"
                    onClick={() => {
                      const unreadIds = visibleNotifs
                        .filter((n) => !n.read)
                        .map((n) => n.id);
                      if (unreadIds.length === 0) return;
                      if (onMarkAllNotificationsRead) {
                        onMarkAllNotificationsRead(unreadIds);
                      } else {
                        unreadIds.forEach((id) => onMarkNotificationRead(id));
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-[11px] font-bold text-white cursor-pointer whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Đã đọc hết</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="close-notif-menu-btn"
                  onClick={() => setShowNotifMenu(false)}
                  aria-label="Đóng hộp thoại thông báo"
                  className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {showIosHint && !iosHintDismissed && (
              <div
                data-testid="ios-a2hs-hint-bar"
                className="bg-sky-50 border-b border-sky-200 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-sky-950"
              >
                <span>Thêm vào Màn hình chính trên iPhone để nhận thông báo đẩy.</span>
                <button
                  type="button"
                  onClick={() => {
                    setIosHintDismissed(true);
                    try {
                      sessionStorage.setItem('nikkoh_ios_a2hs_dismissed', '1');
                    } catch {
                      // ignore
                    }
                  }}
                  className="p-0.5 text-sky-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="px-3.5 py-2 bg-white border-b border-[#cbd5e1] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-slate-600 min-w-0">
                <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="truncate">
                  {pushPermission === 'granted'
                    ? 'Thông báo đẩy: Đã bật'
                    : pushPermission === 'denied'
                    ? 'Đang chặn Push'
                    : pushPermission === 'unsupported'
                    ? 'Không hỗ trợ Push'
                    : 'Chưa bật thông báo đẩy'}
                </span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {onCleanDuplicateNotifications && (
                  <button
                    type="button"
                    data-testid="clean-duplicate-notifs-btn"
                    disabled={cleaningDuplicates}
                    onClick={() => void handleCleanDuplicatesClick()}
                    className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                  >
                    {cleaningDuplicates
                      ? 'Đang dọn...'
                      : cleanFeedback ?? '🧹 Dọn trùng'}
                  </button>
                )}
                {pushPermission === 'default' && (
                  <button
                    type="button"
                    disabled={requestingPush}
                    onClick={() => void handleEnableDevicePush()}
                    className="px-2 py-1 rounded bg-[#3b4b72] text-white font-semibold cursor-pointer"
                  >
                    Bật ngay
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto p-2.5 space-y-2">
              {visibleNotifs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Chưa có thông báo mới.
                </div>
              ) : (
                visibleNotifs.map((n) => {
                  const handleOpenNotif = () => {
                    setShowNotifMenu(false);
                    if (!n.read) onMarkNotificationRead(n.id);
                    if (onSelectNotification) {
                      onSelectNotification(n);
                    } else if (n.projectId) {
                      onSelectProjectFromNotification(n.projectId);
                    }
                  };
                  return (
                    <div
                      key={n.id}
                      onClick={handleOpenNotif}
                      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                        n.read
                          ? 'bg-white/80 border-[#cbd5e1] opacity-75 hover:bg-white'
                          : 'bg-white border-blue-300 shadow-xs hover:border-blue-400'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="w-8 h-8 rounded-lg bg-[#f1f5f9] border border-[#cbd5e1] flex items-center justify-center shrink-0">
                          {n.type === 'danger' ? (
                            <AlertTriangle className="w-4 h-4 text-rose-600" />
                          ) : n.type === 'warning' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-600" />
                          ) : n.type === 'success' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Info className="w-4 h-4 text-[#3b4b72]" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold text-slate-900 truncate">
                            {n.title}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {n.message}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenNotif();
                        }}
                        className="relative shrink-0 px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                      >
                        Mở
                        {!n.read && (
                          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-600 border border-white" />
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 3. RIGHT FLOATING 3D BLUE SQUARE DOCK (Global View)
// ============================================================================

interface HudRightDockProps {
  activePopup: GlobalHudPopupId;
  totalProjectsBadge: number;
  pendingProjectsBadge: number;
  poActionCount: number;
  expenseActionCount: number;
  scheduleActionCount: number;
  openRequisitionsCount: number;
  bonusFundsBadge: number;
  editedPartnersCount: number;
  onSelectPopup: (id: Exclude<GlobalHudPopupId, null>) => void;
}

export const HudGlobalRightDock: React.FC<HudRightDockProps> = ({
  activePopup,
  totalProjectsBadge,
  pendingProjectsBadge,
  poActionCount,
  expenseActionCount,
  scheduleActionCount,
  openRequisitionsCount,
  bonusFundsBadge,
  editedPartnersCount,
  onSelectPopup,
}) => {
  const buttons: {
    id: Exclude<GlobalHudPopupId, null>;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge: number;
    testId?: string;
    badgeTestId?: string;
  }[] = [
    {
      id: 'projects',
      label: 'Dự án',
      icon: Building2,
      badge: totalProjectsBadge,
      testId: 'nav-projects',
      badgeTestId: 'sidebar-projects-alert-badge',
    },
    {
      id: 'quest',
      label: 'Nhiệm vụ',
      icon: ClipboardList,
      badge: pendingProjectsBadge,
    },
    {
      id: 'poQueue',
      label: 'Đặt hàng',
      icon: ShoppingCart,
      badge: poActionCount,
    },
    {
      id: 'expenseQueue',
      label: 'Chi phí',
      icon: Coins,
      badge: expenseActionCount,
    },
    {
      id: 'scheduleQueue',
      label: 'Tiến độ',
      icon: Calendar,
      badge: scheduleActionCount,
    },
    {
      id: 'warehouse',
      label: 'Vật tư',
      icon: Warehouse,
      badge: openRequisitionsCount,
    },
    {
      id: 'bonusFunds',
      label: 'Quỹ thưởng',
      icon: Award,
      badge: bonusFundsBadge,
      testId: 'nav-bonus-funds',
      badgeTestId: 'bonus-funds-pending-badge',
    },
    {
      id: 'partners',
      label: 'Đối tác',
      icon: BookUser,
      badge: editedPartnersCount,
    },
  ];

  return (
    <>
      {/* Desktop: Fixed Vertical Right-Edge Dock */}
      <aside
        aria-label="Thanh công cụ chức năng phải"
        className="no-print hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 z-40 flex-col gap-2 max-h-[calc(100vh-148px)] overflow-y-auto no-scrollbar py-1 pr-0.5"
      >
        {buttons.map((b) => {
          const Icon = b.icon;
          const isActive = activePopup === b.id;
          return (
            <button
              key={b.id}
              type="button"
              data-testid={b.testId}
              onClick={() => onSelectPopup(b.id)}
              className={`relative w-[62px] h-[58px] shrink-0 rounded-2xl border-2 shadow-lg flex flex-col items-center justify-center gap-0.5 text-white cursor-pointer transition-all ${
                isActive
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 border-amber-200 scale-[1.03]'
                  : 'bg-gradient-to-b from-blue-400 to-blue-600 border-blue-200 hover:brightness-105 active:translate-y-0.5'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0 drop-shadow-xs" />
              <span className="text-[10px] font-extrabold leading-none tracking-tight">
                {b.label}
              </span>
              {b.badge > 0 && (
                <span
                  data-testid={b.badgeTestId}
                  className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm"
                >
                  {b.badge > 99 ? '99+' : b.badge}
                </span>
              )}
            </button>
          );
        })}
      </aside>

      {/* Mobile: Compact Scrollable Floating Strip above Bottom Bar */}
      <div className="no-print md:hidden fixed bottom-[64px] inset-x-3 z-30 flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
        {buttons.map((b) => {
          const Icon = b.icon;
          const isActive = activePopup === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onSelectPopup(b.id)}
              className={`relative w-[54px] h-[52px] shrink-0 rounded-2xl border-2 shadow-md flex flex-col items-center justify-center gap-0.5 text-white cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 border-amber-200'
                  : 'bg-gradient-to-b from-blue-400 to-blue-600 border-blue-200'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-[9px] font-extrabold leading-none">{b.label}</span>
              {b.badge > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 border border-white text-white text-[9px] font-extrabold flex items-center justify-center font-mono-tabular">
                  {b.badge > 99 ? '99+' : b.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
};

// ============================================================================
// 4. OPEN CENTER CANVAS: VISUAL PROJECT MAP (Zero 4-KPI bloat / charts)
// ============================================================================

interface HudGlobalProjectMapCanvasProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  acceptanceRecords: AcceptanceRecord[];
  onOpenProject: (projectId: string) => void;
  onOpenProjectAction: (projectId: string, item: RoleActionAlertItem) => void;
  onOpenPopup: (id: Exclude<GlobalHudPopupId, null>) => void;
}

export const HudGlobalProjectMapCanvas: React.FC<HudGlobalProjectMapCanvasProps> = ({
  currentUser,
  users,
  projects,
  acceptanceRecords,
  onOpenProject,
  onOpenProjectAction,
  onOpenPopup,
}) => {
  const [filter, setFilter] = useState<'ACTIVE' | 'PENDING' | 'COMPLETED'>('ACTIVE');

  const visible = useMemo(
    () => projects.filter((p) => canViewProject(p, currentUser)),
    [projects, currentUser]
  );

  const activeList = useMemo(
    () => visible.filter((p) => shouldShowProjectInActiveTab(p, currentUser)),
    [visible, currentUser]
  );
  const pendingList = useMemo(
    () => visible.filter((p) => shouldShowProjectInQuestTab(p, currentUser)),
    [visible, currentUser]
  );
  const completedList = useMemo(
    () => visible.filter((p) => getProjectTabStatus(p) === 'COMPLETED'),
    [visible]
  );

  const shownProjects =
    filter === 'ACTIVE'
      ? activeList
      : filter === 'PENDING'
      ? pendingList
      : completedList;

  const isSupervisor = isSiteSupervisor(currentUser);
  const isPurchasingOnly = currentUser.role === 'PURCHASING';

  return (
    <div
      data-testid="hud-global-open-canvas"
      className="w-full max-w-[1160px] mx-auto space-y-5"
    >
      {/* Compact Floating Stage Switcher on Open Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-[#3b4b72] text-white inline-flex items-center justify-center shadow-sm">
            <MapPin className="w-4 h-4" />
          </span>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
              Bản đồ Công trình Trực quan
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 bg-white/85 backdrop-blur-md border border-[#cbd5e1] rounded-2xl p-1 shadow-sm">
          {(
            [
              { id: 'ACTIVE' as const, label: `Đang thi công (${activeList.length})` },
              { id: 'PENDING' as const, label: `Chờ nhận (${pendingList.length})` },
              { id: 'COMPLETED' as const, label: `Hoàn thành (${completedList.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-all whitespace-nowrap ${
                filter === t.id
                  ? 'hud-btn-blue3d'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Airy Visual Project Site Islands */}
      {shownProjects.length === 0 ? (
        <div className="hud-surface-cool p-10 text-center space-y-3">
          <p className="text-sm font-extrabold text-slate-800">
            Chưa có công trình trong mục này
          </p>
          <button
            type="button"
            onClick={() => onOpenPopup('projects')}
            className="px-4 py-2 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer"
          >
            Mở Danh sách Dự án
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {shownProjects.map((p) => {
            const sched = evaluateScheduleVariance(p.scheduleTasks);
            const projAcc = acceptanceRecords.filter((r) => r.projectId === p.id);
            const myItems = getFlatRoleActionItemsForProject(
              p,
              currentUser,
              projAcc,
              undefined,
              users
            );
            const questCount =
              filter === 'PENDING'
                ? getPendingQuestPersonalTasks(p, currentUser).length
                : 0;
            const badgeCount = myItems.length + questCount;
            const activePosCount = (p.purchaseOrders ?? []).filter(
              (po) => po.status !== 'CANCELLED'
            ).length;
            const passedAcc = projAcc.filter((a) => a.status === 'Đạt').length;
            const fin =
              !isSupervisor && !isPurchasingOnly
                ? calculateProjectFinancials(p)
                : null;

            const stageNodes = [
              { label: 'Team', done: p.stage !== 'WAITING_DIRECTOR_APPROVAL' },
              { label: 'PO', done: activePosCount > 0 },
              { label: 'Thi công', done: sched.avgActualProgress >= 100 || p.stage === 'COMPLETED' },
              { label: 'Nghiệm thu', done: passedAcc > 0 || p.stage === 'COMPLETED' },
            ];

            return (
              <div
                key={p.id}
                onClick={() => onOpenProject(p.id)}
                className="group relative rounded-2xl bg-white/95 backdrop-blur-md border-2 border-[#cbd5e1] hover:border-blue-400 p-4 shadow-md hover:shadow-xl hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between gap-3.5"
              >
                {badgeCount > 0 && (
                  <span
                    title={`${badgeCount} việc cần bạn xử lý`}
                    className="absolute -top-2 -right-2 min-w-[24px] h-6 px-1.5 rounded-full bg-rose-600 border-2 border-white text-white text-[11px] font-extrabold flex items-center justify-center font-mono-tabular shadow-md"
                  >
                    {badgeCount}
                  </span>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-[#3b4b72] text-white text-[10px] font-mono-tabular font-extrabold">
                      {p.code}
                    </span>
                    <span className="text-[11px] font-mono-tabular font-bold text-slate-500">
                      {formatDateVN(p.startDate)} → {formatDateVN(p.endDate)}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-blue-700 truncate">
                    {p.name}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {p.client}
                    {p.location ? ` · ${p.location}` : ''}
                  </p>
                </div>

                {/* Milestone Mini Spine */}
                <div className="grid grid-cols-4 gap-1.5">
                  {stageNodes.map((n) => (
                    <div
                      key={n.label}
                      className={`rounded-lg px-1.5 py-1 text-center text-[10px] font-extrabold border ${
                        n.done
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-[#f1f5f9] border-[#cbd5e1] text-slate-500'
                      }`}
                    >
                      {n.label}
                    </div>
                  ))}
                </div>

                {/* Progress Bar + Primary CTA */}
                <div className="space-y-2 pt-1 border-t border-slate-100">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                    <span className="font-bold text-slate-600">
                      Tiến độ: <strong className="text-slate-900">{sched.avgActualProgress}%</strong>
                    </span>
                    {fin && (
                      <span className="font-extrabold text-[#3b4b72]">
                        {formatVND(fin.effectiveContractValue)}
                      </span>
                    )}
                  </div>
                  <div className="h-2.5 rounded-full bg-[#e2e8f0] border border-[#cbd5e1] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-emerald-400 transition-all duration-300"
                      style={{
                        width: `${Math.max(5, Math.min(100, sched.avgActualProgress))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] font-bold text-slate-500 truncate">
                      {myItems[0] ? myItems[0].reason : `${activePosCount} PO · ${passedAcc} NT`}
                    </span>
                    {myItems[0] ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProjectAction(p.id, myItems[0]);
                        }}
                        className="relative shrink-0 px-3 py-1.5 rounded-xl hud-btn-blue3d text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                      >
                        Xử lý
                        <span className="ml-1.5 inline-block w-2 h-2 rounded-full bg-rose-500 ring-1 ring-white" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProject(p.id);
                        }}
                        className="shrink-0 px-3 py-1.5 rounded-xl hud-btn-blue3d text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                      >
                        Mở
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 5. TASKS / MAIL POPUP FRAME (#3b4b72 Header + < Quay lại + Cool Slate Body)
// ============================================================================

interface HudTasksMailPopupShellProps {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
  headerRight?: React.ReactNode;
}

export const HudTasksMailPopupShell: React.FC<HudTasksMailPopupShellProps> = ({
  title,
  onBack,
  children,
  headerRight,
}) => {
  return (
    <div
      data-testid="hud-tasks-mail-popup"
      className="w-full max-w-[1220px] mx-auto rounded-2xl border-2 border-[#cbd5e1] bg-[#f1f5f9] shadow-2xl overflow-hidden"
    >
      <div className="hud-header-bar px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            data-testid="hud-popup-back-btn"
            onClick={onBack}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold cursor-pointer shrink-0 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>
          <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
            {title}
          </h2>
        </div>
        {headerRight && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {headerRight}
          </div>
        )}
      </div>
      <div className="p-3.5 sm:p-5">{children}</div>
    </div>
  );
};

// ============================================================================
// 6. CROSS-PROJECT TASKS/MAIL QUEUE (Đặt hàng / Chi phí / Tiến độ)
// ============================================================================

interface HudCrossProjectQueueProps {
  mode: 'poQueue' | 'expenseQueue' | 'scheduleQueue';
  projects: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  acceptanceRecords: AcceptanceRecord[];
  onOpenProjectTab: (projectId: string, tab: 'purchaseOrders' | 'expenses' | 'schedule') => void;
  onOpenProjectAction: (projectId: string, item: RoleActionAlertItem) => void;
}

export const HudCrossProjectQueue: React.FC<HudCrossProjectQueueProps> = ({
  mode,
  projects,
  currentUser,
  users,
  acceptanceRecords,
  onOpenProjectTab,
  onOpenProjectAction,
}) => {
  const visible = useMemo(
    () => projects.filter((p) => canViewProject(p, currentUser)),
    [projects, currentUser]
  );

  const myQueueRows = useMemo(() => {
    const out: {
      id: string;
      project: Project;
      title: string;
      subtitle: string;
      ctaLabel: string;
      actionItem: RoleActionAlertItem;
    }[] = [];

    for (const p of visible) {
      const projAcc = acceptanceRecords.filter((r) => r.projectId === p.id);
      const items = getFlatRoleActionItemsForProject(
        p,
        currentUser,
        projAcc,
        undefined,
        users
      );
      for (const item of items) {
        const matches =
          mode === 'poQueue'
            ? item.tab === 'purchaseOrders'
            : mode === 'expenseQueue'
            ? item.tab === 'expenses' ||
              item.entityKind === 'PAYMENT_70' ||
              item.entityKind === 'BONUS_PAYOUT'
            : item.tab === 'schedule';
        if (!matches) continue;

        let ctaLabel = 'Mở';
        if (item.entityKind === 'FIELD_PROPOSAL' || item.entityKind === 'CONTRACTOR') {
          ctaLabel = 'Tạo PO';
        } else if (item.entityKind === 'DNTT' || item.entityKind === 'KT02') {
          ctaLabel = 'Thanh toán';
        } else if (item.id.includes('approve') || item.id.includes('dir-')) {
          ctaLabel = 'Duyệt';
        }

        out.push({
          id: `${p.id}-${item.id}`,
          project: p,
          title: `${p.code} — ${item.title}`,
          subtitle: item.reason,
          ctaLabel,
          actionItem: item,
        });
      }
    }
    return out;
  }, [acceptanceRecords, currentUser, mode, users, visible]);

  const targetTab =
    mode === 'poQueue'
      ? 'purchaseOrders'
      : mode === 'expenseQueue'
      ? 'expenses'
      : 'schedule';

  return (
    <div className="space-y-4">
      {/* Priority Personal Tasks Cards */}
      {myQueueRows.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-[#3b4b72]">
            Cần bạn xử lý ({myQueueRows.length})
          </p>
          <div className="space-y-2">
            {myQueueRows.map((row) => (
              <div
                key={row.id}
                onClick={() => onOpenProjectAction(row.project.id, row.actionItem)}
                className="rounded-xl bg-[#cbd5e1]/55 hover:bg-white border border-[#cbd5e1] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="w-9 h-9 rounded-xl bg-white border border-[#cbd5e1] flex items-center justify-center shrink-0 text-[#3b4b72]">
                    {mode === 'poQueue' ? (
                      <ShoppingCart className="w-4 h-4" />
                    ) : mode === 'expenseQueue' ? (
                      <Coins className="w-4 h-4" />
                    ) : (
                      <Calendar className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                      {row.title}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-600 truncate">
                      {row.subtitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProjectAction(row.project.id, row.actionItem);
                  }}
                  className="relative shrink-0 px-3.5 py-1.5 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  {row.ctaLabel}
                  <span className="ml-1.5 inline-block w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick Open by Project (Clean Tasks/Mail Horizontal Rows) */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
          Mở theo từng dự án ({visible.length})
        </p>
        <div className="space-y-2">
          {visible.map((p) => {
            const sched = evaluateScheduleVariance(p.scheduleTasks);
            const activePosCount = (p.purchaseOrders ?? []).filter(
              (po) => po.status !== 'CANCELLED'
            ).length;
            const subtitle =
              mode === 'poQueue'
                ? `${p.client} · ${activePosCount} đơn PO`
                : mode === 'expenseQueue'
                ? `${p.client} · ${(p.kt02Entries ?? []).length} khoản KT-02`
                : `${p.client} · Tiến độ ${sched.avgActualProgress}%`;

            return (
              <div
                key={p.id}
                onClick={() => onOpenProjectTab(p.id, targetTab)}
                className="rounded-xl bg-white hover:border-blue-400 border border-[#cbd5e1] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="w-9 h-9 rounded-xl bg-[#f1f5f9] border border-[#cbd5e1] flex items-center justify-center shrink-0 text-[#3b4b72] font-mono-tabular text-[11px] font-extrabold">
                    {p.code.slice(0, 6)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                      {p.code} — {p.name}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProjectTab(p.id, targetTab);
                  }}
                  className="shrink-0 px-3.5 py-1.5 rounded-xl hud-btn-blue3d text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Mở
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 7. BOTTOM ACTION HUD (+ Tạo mới | Dark #1 Priority Task | Tất cả Dự án)
// ============================================================================

interface HudBottomActionBarProps {
  currentUser: UserAccount;
  priorityTasks: GlobalPriorityTask[];
  isProjectsPopupOpen: boolean;
  onOpenCreateProject: () => void;
  onQuickCreatePr?: () => void;
  onQuickCreateDailyReport?: () => void;
  onQuickCreateExpense?: () => void;
  onOpenWarehouse: () => void;
  onExecuteTask: (task: GlobalPriorityTask) => void;
  onToggleProjectsPopup: () => void;
}

export const HudBottomActionBar: React.FC<HudBottomActionBarProps> = ({
  currentUser,
  priorityTasks,
  isProjectsPopupOpen,
  onOpenCreateProject,
  onQuickCreatePr,
  onQuickCreateDailyReport,
  onQuickCreateExpense,
  onOpenWarehouse,
  onExecuteTask,
  onToggleProjectsPopup,
}) => {
  const [createOpen, setCreateOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const topTask = priorityTasks[0] ?? null;

  return (
    <div
      data-testid="hud-bottom-action-bar"
      className="no-print fixed bottom-3 inset-x-3 z-40 flex items-center justify-between gap-2 sm:gap-4 pointer-events-none"
    >
      {/* Bottom-Left: Large + Tạo mới */}
      <div className="relative shrink-0 pointer-events-auto">
        <button
          type="button"
          data-testid="hud-bottom-create-btn"
          onClick={() => setCreateOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 min-h-[46px] px-4 sm:px-5 py-2 rounded-2xl hud-btn-blue3d text-xs sm:text-sm font-extrabold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Tạo mới</span>
        </button>

        {createOpen && (
          <div className="absolute bottom-full left-0 mb-2 w-68 rounded-2xl bg-white border-2 border-[#cbd5e1] shadow-2xl p-2 space-y-1 z-50">
            {onQuickCreatePr && (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  onQuickCreatePr();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-extrabold text-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <ShoppingCart className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Đề xuất đặt hàng PR</span>
              </button>
            )}
            {onQuickCreateDailyReport && (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  onQuickCreateDailyReport();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-extrabold text-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <Camera className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Lập Báo cáo ngày</span>
              </button>
            )}
            {onQuickCreateExpense && (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  onQuickCreateExpense();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-extrabold text-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <Receipt className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Đề nghị hoàn ứng / Chi phí ngoài</span>
              </button>
            )}
            {canCreateProject(currentUser) && (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  onOpenCreateProject();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-extrabold text-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Tạo Dự án mới</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                onOpenWarehouse();
              }}
              className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-bold text-slate-600 flex items-center gap-2 cursor-pointer border-t border-slate-100 mt-1 pt-2"
            >
              <Package className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Kho &amp; Xuất vật tư KCT</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom-Center: Dark Task Bar (ONLY #1 Priority Pending Task) */}
      <div className="relative flex-1 max-w-2xl min-w-0 pointer-events-auto">
        {topTask ? (
          <div
            onClick={() => onExecuteTask(topTask)}
            className="bg-slate-900/90 backdrop-blur-md text-white rounded-2xl border border-slate-700/80 shadow-2xl px-3.5 py-2 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-slate-900 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-rose-300/60 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {topTask.title}
                </p>
                <p className="text-[11px] font-medium text-amber-300 truncate">
                  {topTask.subtitle}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {priorityTasks.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerOpen((v) => !v);
                  }}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-[10px] font-extrabold text-white cursor-pointer whitespace-nowrap"
                >
                  +{priorityTasks.length - 1} việc
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExecuteTask(topTask);
                }}
                className="px-3 py-1.5 rounded-xl hud-btn-blue3d text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
              >
                Xử lý ngay
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-900/85 backdrop-blur-md text-emerald-300 rounded-2xl border border-slate-700/80 shadow-xl px-4 py-2.5 flex items-center justify-center gap-2 text-xs font-bold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="truncate">Không có đầu việc ưu tiên tồn đọng</span>
          </div>
        )}

        {drawerOpen && priorityTasks.length > 1 && (
          <div className="absolute bottom-full left-0 right-0 mb-2 max-h-64 overflow-y-auto rounded-2xl bg-[#f1f5f9] border-2 border-[#cbd5e1] shadow-2xl p-2.5 space-y-2 z-50">
            {priorityTasks.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setDrawerOpen(false);
                  onExecuteTask(t);
                }}
                className="rounded-xl bg-white border border-[#cbd5e1] px-3 py-2 flex items-center justify-between gap-2 cursor-pointer hover:border-blue-400"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-slate-900 truncate">
                    {t.title}
                  </p>
                  <p className="text-[11px] text-rose-700 font-semibold truncate">
                    {t.subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  className="shrink-0 px-3 py-1 rounded-lg hud-btn-blue3d text-[11px] font-extrabold cursor-pointer"
                >
                  Mở
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom-Right: Large Tất cả Dự án Button */}
      <button
        type="button"
        data-testid="hud-bottom-world-projects-btn"
        onClick={onToggleProjectsPopup}
        className="pointer-events-auto inline-flex items-center gap-1.5 min-h-[46px] px-4 sm:px-5 py-2 rounded-2xl hud-btn-blue3d text-xs sm:text-sm font-extrabold cursor-pointer whitespace-nowrap shrink-0"
      >
        <FolderKanban className="w-4 h-4 shrink-0" />
        <span className="hidden sm:inline">
          {isProjectsPopupOpen ? 'Bản đồ Dự án' : 'Tất cả Dự án'}
        </span>
        <span className="sm:hidden">Dự án</span>
      </button>
    </div>
  );
};
