import React, { useEffect, useRef, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  ClipboardList,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import {
  AcceptanceRecord,
  AppNotification,
  ContractVariation,
  DailyProgressReport,
  ExpenseItem,
  MaterialItem,
  MaterialOrderStatus,
  MaterialRequisition,
  Project,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  ProjectTabStatus,
  RoleId,
  SampleApprovalStatus,
  SampleItem,
  ScheduleTask,
  UserAccount,
  WarehouseItem,
  WarrantyIncident,
} from './types/nikkoh';
import { formatVND, getRoleLabel, getRoleShortLabel } from './utils/formatters';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from './utils/companyInfo';
import {
  applyAccountantConfirmContractorContract,
  applyAccountantConfirmPayment70,
  applyClaimQuestSlotUser,
  applyDirectAssignQuestUser,
  applyDirectPenaltyAdjustment,
  applyDirectorClosePayment70,
  applyProjectInfoBudgetUpdate,
  applyProposePenaltyAdjustment,
  applyReviewPenaltyProposal,
  applySendContractorsToAccountant,
  applyUpdateProjectContractors,
  buildContractorAccountantNotification,
  buildQuestInvitationNotifications,
} from './utils/calculations';
import {
  applyChiPhiRealtimeDelta,
  buildExpenseNotificationId,
  buildExpenseSyncNotification,
} from './utils/expenseSync';
import {
  applyWarehouseDispatch,
  approveWarehousePendingChange,
  restockWarehouseItems,
} from './utils/warehouse';
import {
  canDeleteProject,
  canEditProjectInfoAndBudget,
  canViewProject,
  getProjectTabStatus,
} from './utils/permissions';
import {
  adminResetUserPasswordInList,
  adminUpdateUserInfoInList,
  archiveUserInList,
  changeOwnPasswordInList,
  permanentlyDeleteArchivedUser,
  permanentlyDeleteUserByAdmin,
} from './utils/accounts';
import {
  clearStoredAuthSession,
  isSessionExpired,
  readStoredAuthSession,
  SESSION_EXPIRED_MESSAGE,
  touchStoredAuthSession,
} from './utils/authSession';
import {
  authenticateWithNhanSu,
  createProductionSeedState,
  deleteDuAnDirect,
  deleteNhanSuDirect,
  fetchLatestDuAnAndChiPhi,
  hydrateNikkohState,
  insertNhanSuDirect,
  NikkohAppState,
  subscribeToNikkohRealtime,
  syncStateChangesToSupabase,
  updateChiPhiStatusDirect,
  updateChiPhiTaxDirect,
  updateDuAnDirect,
  updateNhanSuDirect,
  updateNhanSuPasswordDirect,
  upsertChiPhiExpenseDirect,
  upsertChiPhiVariationDirect,
  verifyNhanSuSessionUser,
} from './services/nikkohStore';
import { isSupabaseConfigured, supabase } from './lib/supabaseClient';
import { isNotificationForUser } from './utils/tabAlerts';
import {
  dispatchNewNotifications,
  fetchNotificationsFromSupabase,
  getWebPushPermission,
  markNotificationReadInSupabase,
  parseThongBaoRow,
  requestWebPushPermission,
  ThongBaoRow,
  triggerDevicePushNotification,
} from './services/notificationService';
import { NikkohLogo } from './components/NikkohLogo';
import { LoginScreen } from './components/LoginScreen';
import { HeaderRoleSwitcher } from './components/HeaderRoleSwitcher';
import { OverviewDashboard } from './components/OverviewDashboard';
import { ProjectListView } from './components/ProjectListView';
import { ProjectDetailWorkspace } from './components/ProjectDetailWorkspace';
import { AccountManagementView } from './components/AccountManagementView';
import { CompanyWarehouseView } from './components/CompanyWarehouseView';
import { ProjectCreateModal } from './components/ProjectCreateModal';
import { StaffProfileModal } from './components/StaffProfileModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';

type NavSection = 'overview' | 'projects' | 'quest' | 'warehouse' | 'accounts';

export default function App() {
  const [state, setState] = useState<NikkohAppState>(() => createProductionSeedState());
  const [isHydrating, setIsHydrating] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [navSection, setNavSection] = useState<NavSection>('overview');
  const [projectInitialTab, setProjectInitialTab] = useState<ProjectTabStatus>('ACTIVE');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [showCreateProjectModal, setShowCreateProjectModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [profileModalStaff, setProfileModalStaff] = useState<UserAccount | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [webPushPermission, setWebPushPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getWebPushPermission());
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);
  const [pushStatusNotice, setPushStatusNotice] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);

  const isRemoteSyncRef = useRef(false);
  const lastTouchMsRef = useRef(0);
  const lastProjectsRefreshMsRef = useRef(0);
  const dispatchedNotifIdsRef = useRef<Set<string>>(
    new Set(state.notifications.map((n) => n.id))
  );
  const currentUserRef = useRef<UserAccount | null>(null);

  const scheduleDispatchForAddedNotifications = (
    prevNotifs: AppNotification[],
    nextNotifs: AppNotification[],
    users: UserAccount[]
  ) => {
    const prevIds = new Set(prevNotifs.map((n) => n.id));
    const newlyAdded = nextNotifs.filter(
      (n) => !prevIds.has(n.id) && !dispatchedNotifIdsRef.current.has(n.id)
    );
    if (newlyAdded.length === 0) return;

    newlyAdded.forEach((n) => dispatchedNotifIdsRef.current.add(n.id));
    void Promise.resolve().then(async () => {
      const enriched = await dispatchNewNotifications(
        newlyAdded,
        users,
        currentUserRef.current
      );
      if (enriched.length === 0) return;
      const byId = new Map(enriched.map((item) => [item.id, item]));
      setState((curr) => ({
        ...curr,
        notifications: curr.notifications.map((n) => byId.get(n.id) ?? n),
      }));
    });
  };

  const refreshLatestProjectsFromSupabase = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastProjectsRefreshMsRef.current < 1500) {
      return;
    }
    lastProjectsRefreshMsRef.current = now;
    const res = await fetchLatestDuAnAndChiPhi();
    if (res.ok && res.projects) {
      const freshProjects = res.projects;
      isRemoteSyncRef.current = true;
      setState((prev) => ({
        ...prev,
        projects: freshProjects,
      }));
    }
  };

  // Hydrate from Supabase, verify stored 30-day session against nhan_su, and subscribe real-time
  useEffect(() => {
    let active = true;
    (async () => {
      const [hydrated, dbNotifs] = await Promise.all([
        hydrateNikkohState(),
        fetchNotificationsFromSupabase(),
      ]);
      if (!active) return;

      const stored = readStoredAuthSession();
      let restoredUser: UserAccount | null = null;
      let nextUsers = hydrated.users;

      if (stored) {
        if (isSessionExpired(stored)) {
          clearStoredAuthSession();
          setSessionNotice(SESSION_EXPIRED_MESSAGE);
        } else {
          const verification = await verifyNhanSuSessionUser(
            stored.userId,
            stored.email,
            hydrated.users
          );
          if (!active) return;

          if (!verification.ok || !verification.user) {
            clearStoredAuthSession();
            setSessionNotice(
              verification.reason ??
                'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.'
            );
          } else {
            restoredUser = verification.user;
            const existsInList = nextUsers.some((u) => u.id === restoredUser!.id);
            nextUsers = existsInList
              ? nextUsers.map((u) => (u.id === restoredUser!.id ? restoredUser! : u))
              : [restoredUser, ...nextUsers];
            touchStoredAuthSession(restoredUser);
            lastTouchMsRef.current = Date.now();
          }
        }
      }

      const mergedNotifsMap = new Map<string, AppNotification>();
      for (const n of dbNotifs ?? []) {
        mergedNotifsMap.set(n.id, n);
      }
      for (const n of hydrated.notifications) {
        if (!mergedNotifsMap.has(n.id)) {
          mergedNotifsMap.set(n.id, n);
        }
      }
      const mergedNotifications = Array.from(mergedNotifsMap.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      mergedNotifications.forEach((n) => dispatchedNotifIdsRef.current.add(n.id));

      isRemoteSyncRef.current = true;
      setState({ ...hydrated, users: nextUsers, notifications: mergedNotifications });
      if (restoredUser) {
        setCurrentUserId(restoredUser.id);
      }
      setIsHydrating(false);
    })();

    const unsubscribe = subscribeToNikkohRealtime({
      onRefreshState: (fresh) => {
        if (!active) return;
        isRemoteSyncRef.current = true;
        setState((prev) => ({
          ...fresh,
          notifications: prev.notifications,
        }));
      },
      onChiPhiChange: ({ eventType, newRow, oldRow }) => {
        if (!active) return;
        isRemoteSyncRef.current = true;
        setState((prev) => {
          const delta = applyChiPhiRealtimeDelta(prev.projects, eventType, newRow, oldRow);
          let nextNotifications = prev.notifications;
          if (
            eventType === 'INSERT' &&
            delta.wasInserted &&
            delta.affectedProject &&
            delta.changedExpense
          ) {
            const notifId = buildExpenseNotificationId(delta.changedExpense.id, 'created');
            if (!prev.notifications.some((n) => n.id === notifId)) {
              nextNotifications = [
                buildExpenseSyncNotification(
                  delta.affectedProject,
                  delta.changedExpense,
                  prev.users,
                  { id: notifId }
                ),
                ...prev.notifications,
              ];
              scheduleDispatchForAddedNotifications(
                prev.notifications,
                nextNotifications,
                prev.users
              );
            }
          }
          return {
            ...prev,
            projects: delta.projects,
            notifications: nextNotifications,
          };
        });
      },
    });

    const thongBaoChannel =
      isSupabaseConfigured && supabase
        ? supabase
            .channel('nikkoh-thong-bao-realtime')
            .on(
              'postgres_changes',
              { event: 'INSERT', schema: 'public', table: 'thong_bao' },
              (payload) => {
                if (!active || !payload.new) return;
                const incoming = parseThongBaoRow(payload.new as ThongBaoRow);
                if (!dispatchedNotifIdsRef.current.has(incoming.id)) {
                  dispatchedNotifIdsRef.current.add(incoming.id);
                  if (
                    currentUserRef.current &&
                    isNotificationForUser(incoming, currentUserRef.current)
                  ) {
                    triggerDevicePushNotification(incoming);
                  }
                }
                setState((prev) => {
                  if (prev.notifications.some((n) => n.id === incoming.id)) return prev;
                  return {
                    ...prev,
                    notifications: [incoming, ...prev.notifications],
                  };
                });
              }
            )
            .subscribe()
        : null;

    return () => {
      active = false;
      unsubscribe();
      if (thongBaoChannel && supabase) {
        void supabase.removeChannel(thongBaoChannel);
      }
    };
  }, []);

  const currentUser =
    state.users.find((u) => u.id === currentUserId && u.status === 'ACTIVE') ?? null;
  currentUserRef.current = currentUser;

  const touchActivity = (user: UserAccount | null = currentUser) => {
    if (!user) return;
    const now = Date.now();
    if (now - lastTouchMsRef.current >= 5000) {
      lastTouchMsRef.current = now;
      touchStoredAuthSession(user, now);
    }
  };

  // Refresh lastActiveAt & pull latest chi_phi / du_an on focus or tab visibility change
  useEffect(() => {
    if (!currentUser) return;
    const handleActivity = () => {
      const now = Date.now();
      if (now - lastTouchMsRef.current >= 15_000) {
        lastTouchMsRef.current = now;
        touchStoredAuthSession(currentUser, now);
      }
    };
    const handleWindowFocus = () => {
      handleActivity();
      void refreshLatestProjectsFromSupabase();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleActivity();
        void refreshLatestProjectsFromSupabase();
      }
    };
    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUser?.id, currentUser?.email]);

  // Helper to update state & push changes to Supabase + dispatch email/push notifications
  const updateState = (updater: (prev: NikkohAppState) => NikkohAppState) => {
    touchActivity();
    setState((prev) => {
      const next = updater(prev);
      if (next !== prev) {
        void syncStateChangesToSupabase(prev, next);
        if (next.notifications !== prev.notifications) {
          scheduleDispatchForAddedNotifications(
            prev.notifications,
            next.notifications,
            next.users
          );
        }
      }
      return next;
    });
  };

  // If currently logged-in user was archived/deleted remotely, force sign-out and clear session
  useEffect(() => {
    if (currentUserId && !currentUser) {
      clearStoredAuthSession();
      setCurrentUserId(null);
      setSelectedProjectId(null);
      setSessionNotice(
        'Tài khoản đã bị xóa hoặc chuyển trạng thái Nghỉ việc nên phiên đăng nhập đã tự động đóng.'
      );
    }
  }, [currentUserId, currentUser]);

  const selectedProject =
    state.projects.find((p) => p.id === selectedProjectId) ?? null;

  const handleSelectUserId = (userId: string) => {
    const target = state.users.find((u) => u.id === userId && u.status === 'ACTIVE');
    if (!target) return;
    setCurrentUserId(target.id);
    touchStoredAuthSession(target);
    lastTouchMsRef.current = Date.now();
    if (selectedProject && !canViewProject(selectedProject, target)) {
      setSelectedProjectId(null);
    }
  };

  // Password Change Handlers (direct update on nhan_su)
  const handlePasswordSubmit = (
    currentPassword: string | null,
    newPassword: string,
    requireCurrentCheck: boolean
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const result = changeOwnPasswordInList(
      state.users,
      currentUser.id,
      currentPassword,
      newPassword,
      requireCurrentCheck
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    const updatedUser = result.users.find((u) => u.id === currentUser.id);
    if (updatedUser) {
      void updateNhanSuPasswordDirect(
        updatedUser.id,
        updatedUser.passwordHash,
        Boolean(updatedUser.isFirstLogin)
      );
    }
    updateState((prev) => ({
      ...prev,
      users: result.users,
    }));
    return { ok: true };
  };

  // Account Handlers (direct insert/update/delete on nhan_su)
  const handleCreateUser = (newUser: UserAccount) => {
    void insertNhanSuDirect(newUser);
    updateState((prev) => {
      const nextNotifs = [...prev.notifications];
      if (newUser.status === 'PENDING_APPROVAL') {
        nextNotifs.unshift({
          id: `n-${Date.now()}`,
          title: `Tài khoản ${newUser.name} (${getRoleLabel(newUser.role)}) chờ phê duyệt`,
          message: `Được khởi tạo bởi ${currentUser?.name ?? 'GĐDA'}. Cần Giám đốc duyệt kích hoạt trước khi đăng nhập.`,
          type: 'info',
          targetRoles: ['SUPER_ADMIN'],
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
      return {
        ...prev,
        users: [newUser, ...prev.users],
        notifications: nextNotifs,
      };
    });
  };

  const handleApproveUser = (userId: string) => {
    const target = state.users.find((u) => u.id === userId);
    if (target) {
      void updateNhanSuDirect({ ...target, status: 'ACTIVE' });
    }
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? { ...u, status: 'ACTIVE' } : u)),
    }));
  };

  const handleRejectUser = (userId: string) => {
    const target = state.users.find((u) => u.id === userId);
    if (target) {
      void updateNhanSuDirect({ ...target, status: 'REJECTED' });
    }
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? { ...u, status: 'REJECTED' } : u)),
    }));
  };

  const handleUpdateUserTaxRate = (userId: string, taxRate: number) => {
    const target = state.users.find((u) => u.id === userId);
    if (target) {
      void updateNhanSuDirect({ ...target, personalTaxRate: taxRate });
    }
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? { ...u, personalTaxRate: taxRate } : u)),
    }));
  };

  const handleAdminUpdateUser = (
    userId: string,
    updates: {
      name: string;
      phone: string;
      role: RoleId;
      subRoleLabel?: string;
      position: string;
      specialty: string;
      salary: number;
      personalTaxRate: number;
    }
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = adminUpdateUserInfoInList(state.users, currentUser, userId, updates);
    if (!res.ok) return { ok: false, error: res.error };
    const updatedUser = res.users.find((u) => u.id === userId);
    if (updatedUser) {
      void updateNhanSuDirect(updatedUser);
    }
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handleAdminResetPassword = (
    userId: string,
    tempPassword: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = adminResetUserPasswordInList(state.users, currentUser, userId, tempPassword);
    if (!res.ok) return { ok: false, error: res.error };
    const updatedUser = res.users.find((u) => u.id === userId);
    if (updatedUser) {
      void updateNhanSuPasswordDirect(
        updatedUser.id,
        updatedUser.passwordHash,
        Boolean(updatedUser.isFirstLogin)
      );
    }
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handleArchiveUser = (
    userId: string,
    reason: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = archiveUserInList(state.users, currentUser, userId, reason);
    if (!res.ok) return { ok: false, error: res.error };
    const archivedUser = res.users.find((u) => u.id === userId);
    if (archivedUser) {
      void updateNhanSuDirect(archivedUser);
    }
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handlePermanentDeleteArchivedUser = (
    userId: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = permanentlyDeleteArchivedUser(state.users, currentUser, userId);
    if (!res.ok) return { ok: false, error: res.error };
    void deleteNhanSuDirect(userId);
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handlePermanentDeleteUser = (
    userId: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = permanentlyDeleteUserByAdmin(state.users, currentUser, userId);
    if (!res.ok) return { ok: false, error: res.error };
    void deleteNhanSuDirect(userId);
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handleUpdateCompanyLogo = (logoUrl: string) => {
    updateState((prev) => ({
      ...prev,
      companyLogoUrl: logoUrl,
    }));
  };

  // Project Lifecycle Handlers
  const handleCreateProject = (newProj: Project) => {
    const nowIso = new Date().toISOString();
    updateState((prev) => {
      const nextNotifs = [...prev.notifications];
      if (newProj.stage === 'WAITING_DIRECTOR_APPROVAL') {
        nextNotifs.unshift({
          id: `n-${Date.now()}`,
          title: `Dự án "${newProj.name}" chờ Giám đốc phê duyệt`,
          message: `GĐDA đã tạo dự án mới (${formatVND(newProj.contractValue)}) và đề xuất đội ngũ thực hiện.`,
          type: 'info',
          targetRoles: ['SUPER_ADMIN'],
          projectId: newProj.id,
          createdAt: nowIso,
          read: false,
        });
      } else {
        const activationNotifs = buildQuestInvitationNotifications(newProj, nowIso);
        nextNotifs.unshift(...activationNotifs);
      }
      return {
        ...prev,
        projects: [newProj, ...prev.projects],
        notifications: nextNotifs,
      };
    });
    setSelectedProjectId(null);
    setNavSection('projects');
    setProjectInitialTab(getProjectTabStatus(newProj));
  };

  const handleApproveProjectByDirector = (projectId: string) => {
    const nowIso = new Date().toISOString();
    updateState((prev) => {
      let approvedProject: Project | null = null;
      const nextProjects = prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        const slots =
          p.questSlots.length > 0
            ? p.questSlots.map((s) => ({ ...s, openedAt: nowIso }))
            : (['PM', 'SITE_SUPERVISOR', 'QS', 'PURCHASING', 'ACCOUNTANT'] as RoleId[]).map(
                (r) => ({
                  role: r,
                  requiredCount: 1,
                  claimedUserIds: [],
                  openedAt: nowIso,
                })
              );
        approvedProject = {
          ...p,
          stage: 'OPEN_QUEST_BOARD',
          questSlots: slots,
        };
        return approvedProject;
      });

      const nextNotifs = [...prev.notifications];
      if (approvedProject) {
        nextNotifs.unshift(...buildQuestInvitationNotifications(approvedProject, nowIso));
      }

      return {
        ...prev,
        projects: nextProjects,
        notifications: nextNotifs,
      };
    });
  };

  const handleClaimProjectAsGdda = (projectId: string) => {
    if (!currentUser) return;
    const nowIso = new Date().toISOString();
    const defaultRoles: RoleId[] = [
      'PM',
      'SITE_SUPERVISOR',
      'ACCOUNTANT',
      'QS',
      'PURCHASING',
      'ADMIN',
    ];
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        return {
          ...p,
          directorId: currentUser.id,
          stage: 'OPEN_QUEST_BOARD',
          questSlots:
            p.questSlots.length > 0
              ? p.questSlots
              : defaultRoles.map((r) => ({
                  role: r,
                  requiredCount: 1,
                  claimedUserIds: [],
                  openedAt: nowIso,
                })),
        };
      }),
    }));
  };

  const handleRejectProjectAsGdda = (projectId: string) => {
    if (!currentUser) return;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              rejectedDirectorIds: Array.from(new Set([...p.rejectedDirectorIds, currentUser.id])),
            }
          : p
      ),
    }));
  };

  const handleAssignGddaOverride = (projectId: string, directorId: string) => {
    if (!directorId) return;
    const nowIso = new Date().toISOString();
    const defaultRoles: RoleId[] = ['PM', 'SITE_SUPERVISOR', 'QS', 'PURCHASING', 'ACCOUNTANT'];
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              directorId,
              stage: 'OPEN_QUEST_BOARD',
              questSlots:
                p.questSlots.length > 0
                  ? p.questSlots
                  : defaultRoles.map((r) => ({
                      role: r,
                      requiredCount: 1,
                      claimedUserIds: [],
                      openedAt: nowIso,
                    })),
            }
          : p
      ),
    }));
  };

  const handleClaimQuestSlot = (projectId: string, role: RoleId) => {
    if (!currentUser) return;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        const res = applyClaimQuestSlotUser(p, currentUser, role);
        return res.ok && res.project ? res.project : p;
      }),
    }));
  };

  const handleDirectAssignQuestUser = (projectId: string, role: RoleId, userId: string) => {
    if (!currentUser || !userId) return;
    const nowMs = Date.now();
    const targetProj = state.projects.find((p) => p.id === projectId);
    if (!targetProj) return;
    const res = applyDirectAssignQuestUser(targetProj, currentUser, role, userId, nowMs);
    if (!res.ok || !res.project) return;
    const updatedProj = res.project;
    void updateDuAnDirect(updatedProj);

    const assignedUser = state.users.find((u) => u.id === userId);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-assign-${Date.now()}`,
          title: `Gán chỉ định trực tiếp vào dự án — ${updatedProj.code}`,
          message: `${currentUser.name} đã chỉ định ${assignedUser?.name ?? 'nhân sự'} vào vị trí ${getRoleLabel(role)} của dự án "${updatedProj.name}".`,
          type: 'info',
          targetRoles: [role],
          targetUserIds: [userId],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
  };

  const handleStartExecution = (projectId: string) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, stage: 'IN_EXECUTION' } : p
      ),
    }));
    setProjectInitialTab('ACTIVE');
  };

  const handleReplaceTeamRole = (
    projectId: string,
    role: 'PM' | 'SITE_SUPERVISOR',
    newUserId: string
  ) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        const roleUserIds = new Set(
          prev.users.filter((u) => u.role === role).map((u) => u.id)
        );
        const filteredTeam = p.teamMemberIds.filter((id) => !roleUserIds.has(id));
        const nextTeam = Array.from(new Set([...filteredTeam, newUserId]));
        return {
          ...p,
          teamMemberIds: nextTeam,
          leadPmId: role === 'PM' ? newUserId : p.leadPmId,
        };
      }),
    }));
  };

  const handleCompleteProjectHandover = (projectId: string) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              stage: 'COMPLETED',
              handoverAccepted: true,
              completedDate: todayStr,
            }
          : p
      ),
    }));
  };

  const handleUpdateProjectInfo = (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ): { ok: boolean; error?: string } => {
    if (!currentUser) {
      return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    }
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) {
      return { ok: false, error: 'Không tìm thấy dự án cần chỉnh sửa.' };
    }
    if (!canEditProjectInfoAndBudget(currentUser, target)) {
      return {
        ok: false,
        error: 'Chỉ Super Admin hoặc Giám đốc dự án phụ trách mới được chỉnh sửa thông số & dự toán.',
      };
    }

    const updatedProject = applyProjectInfoBudgetUpdate(target, updates);
    void updateDuAnDirect(updatedProject);

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
      notifications: [
        {
          id: `n-${Date.now()}`,
          title: `Cập nhật thông số & dự toán — ${updatedProject.code}`,
          message: `${currentUser.name} đã cập nhật thông số hợp đồng & dự toán ban đầu (${formatVND(updatedProject.contractValue)}).`,
          type: 'info',
          targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT', 'QS'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));

    return { ok: true };
  };

  const handleDeleteProject = async (
    projectId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án cần xóa.' };
    if (!canDeleteProject(currentUser, target)) {
      return {
        ok: false,
        error: 'Chỉ Người khởi tạo dự án hoặc Giám đốc công ty (Super Admin) mới có quyền xóa dự án.',
      };
    }

    const dbRes = await deleteDuAnDirect(projectId);
    if (!dbRes.ok) {
      return dbRes;
    }

    if (selectedProjectId === projectId) {
      setSelectedProjectId(null);
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== projectId),
      acceptanceRecords: prev.acceptanceRecords.filter((r) => r.projectId !== projectId),
      materialRequisitions: prev.materialRequisitions.filter((r) => r.projectId !== projectId),
      notifications: prev.notifications.filter((n) => n.projectId !== projectId),
    }));

    return { ok: true };
  };

  const handleUpdateContractors = async (
    projectId: string,
    contractors: ProjectContractor[]
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyUpdateProjectContractors(target, currentUser, contractors);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const updatedProj = res.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return dbRes;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleSendContractorsToAccountant = async (
    projectId: string,
    contractorIds?: string[]
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = applySendContractorsToAccountant(target, currentUser, contractorIds, nowIso);
    if (!res.ok || !res.project || !res.sentContractors) {
      return { ok: false, error: res.error };
    }

    const updatedProj = res.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return dbRes;
    }

    const notif = buildContractorAccountantNotification(
      updatedProj,
      currentUser,
      res.sentContractors,
      nowIso
    );

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [notif, ...prev.notifications],
    }));
    return { ok: true };
  };

  const handleAccountantConfirmContractor = async (
    projectId: string,
    contractorId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = applyAccountantConfirmContractorContract(target, currentUser, contractorId, nowIso);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const updatedProj = res.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return dbRes;
    }

    const confirmedItem = updatedProj.contractors?.find((c) => c.id === contractorId);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-ctr-done-${Date.now()}`,
          title: `Kế toán đã lập HĐ & Tạm ứng nhà thầu — ${updatedProj.code}`,
          message: `Kế toán ${currentUser.name} đã xác nhận lập Hợp đồng & Tạm ứng cho nhà thầu ${confirmedItem?.name ?? ''} (${updatedProj.name}).`,
          type: 'success',
          targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM'],
          projectId,
          createdAt: nowIso,
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  const handleDirectAdjustPenalty = async (
    projectId: string,
    amount: number,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyDirectPenaltyAdjustment(target, currentUser, state.users, amount, reason);
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const dbRes = await updateDuAnDirect(result.project);
    if (!dbRes.ok) {
      return dbRes;
    }

    const updatedProj = result.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-pen-adj-${Date.now()}`,
          title: `Điều chỉnh khấu trừ phạt — ${updatedProj.code}`,
          message: `${currentUser.name} đã điều chỉnh mức khấu trừ phạt thành ${formatVND(amount)} (${reason}). Quỹ thưởng dự án đã được tính lại.`,
          type: 'info',
          targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  const handleProposePenaltyAdjustment = async (
    projectId: string,
    proposedAmount: number,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyProposePenaltyAdjustment(
      target,
      currentUser,
      state.users,
      proposedAmount,
      reason
    );
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const dbRes = await updateDuAnDirect(result.project);
    if (!dbRes.ok) {
      return dbRes;
    }

    const updatedProj = result.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-pen-prop-${Date.now()}`,
          title: `Đề xuất điều chỉnh mức phạt — ${updatedProj.code}`,
          message: `GĐDA ${currentUser.name} đề xuất mức khấu trừ phạt ${formatVND(proposedAmount)} (${reason}) · Chờ Giám đốc phê duyệt.`,
          type: 'warning',
          targetRoles: ['SUPER_ADMIN'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  const handleReviewPenaltyProposal = async (
    projectId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNote = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyReviewPenaltyProposal(
      target,
      currentUser,
      state.users,
      decision,
      reviewNote
    );
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const dbRes = await updateDuAnDirect(result.project);
    if (!dbRes.ok) {
      return dbRes;
    }

    const updatedProj = result.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-pen-rev-${Date.now()}`,
          title:
            decision === 'APPROVED'
              ? `Đã phê duyệt đề xuất phạt — ${updatedProj.code}`
              : `Đã từ chối đề xuất phạt — ${updatedProj.code}`,
          message:
            decision === 'APPROVED'
              ? `${currentUser.name} đã phê duyệt đề xuất điều chỉnh mức phạt. Quỹ thưởng thực tế đã được cập nhật.`
              : `${currentUser.name} đã từ chối đề xuất điều chỉnh và giữ nguyên mức phạt tự động ban đầu.`,
          type: decision === 'APPROVED' ? 'success' : 'warning',
          targetRoles: ['PROJECT_DIRECTOR', 'PM', 'SUPER_ADMIN'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  const handleAccountantConfirmPayment70 = async (
    projectId: string,
    note = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyAccountantConfirmPayment70(target, currentUser, note);
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const dbRes = await updateDuAnDirect(result.project);
    if (!dbRes.ok) {
      return dbRes;
    }

    const updatedProj = result.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-pay70-kt-${Date.now()}`,
          title: `Hồ sơ thanh toán 70% — ${updatedProj.code}`,
          message: `Kế toán ${currentUser.name} đã hoàn thành hồ sơ 70% — Chờ Giám đốc xác nhận đóng cảnh báo.${note.trim() ? ` (${note.trim()})` : ''}`,
          type: 'info',
          targetRoles: ['SUPER_ADMIN'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  const handleDirectorClosePayment70 = async (
    projectId: string,
    note = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyDirectorClosePayment70(target, currentUser, note);
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const dbRes = await updateDuAnDirect(result.project);
    if (!dbRes.ok) {
      return dbRes;
    }

    const updatedProj = result.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      notifications: [
        {
          id: `n-pay70-close-${Date.now()}`,
          title: `Đã hoàn tất hồ sơ thanh toán 70% — ${updatedProj.code}`,
          message: `${currentUser.name} đã xác nhận & đóng cảnh báo hồ sơ thanh toán 70% cho dự án ${updatedProj.name}.`,
          type: 'success',
          targetRoles: ['ACCOUNTANT', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
    return { ok: true };
  };

  // Expenses & Tax Handlers (direct write to Supabase `chi_phi` with explicit error check)
  const handleAddExpense = async (
    projectId: string,
    item: ExpenseItem
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await upsertChiPhiExpenseDirect(projectId, item);
    if (!res.ok) {
      return res;
    }

    updateState((prev) => {
      const targetProj = prev.projects.find((p) => p.id === projectId);
      let nextNotifs = prev.notifications;
      if (targetProj) {
        const notifId = buildExpenseNotificationId(item.id, 'created');
        if (!prev.notifications.some((n) => n.id === notifId)) {
          nextNotifs = [
            buildExpenseSyncNotification(targetProj, item, prev.users, { id: notifId }),
            ...prev.notifications,
          ];
        }
      }
      return {
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const exists = p.expenses.some((e) => e.id === item.id);
          return {
            ...p,
            expenses: exists
              ? p.expenses.map((e) => (e.id === item.id ? item : e))
              : [...p.expenses, item],
          };
        }),
        notifications: nextNotifs,
      };
    });

    return { ok: true };
  };

  const handleApproveExpense = async (
    projectId: string,
    expenseId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await updateChiPhiStatusDirect(expenseId, 'Đã duyệt');
    if (!res.ok) {
      return res;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              expenses: p.expenses.map((e) =>
                e.id === expenseId ? { ...e, approvalStatus: 'Đã duyệt' } : e
              ),
            }
          : p
      ),
    }));

    return { ok: true };
  };

  const handleRejectExpense = async (
    projectId: string,
    expenseId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await updateChiPhiStatusDirect(expenseId, 'Từ chối');
    if (!res.ok) {
      return res;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              expenses: p.expenses.map((e) =>
                e.id === expenseId ? { ...e, approvalStatus: 'Từ chối' } : e
              ),
            }
          : p
      ),
    }));

    return { ok: true };
  };

  const handleUpdateTaxRates = async (
    projectId: string,
    expenseId: string,
    vat: number,
    tncn: number
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await updateChiPhiTaxDirect(expenseId, vat, tncn);
    if (!res.ok) {
      return res;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        return {
          ...p,
          expenses: p.expenses.map((e) =>
            e.id === expenseId ? { ...e, vatPercent: vat, tncnPercent: tncn } : e
          ),
        };
      }),
    }));

    return { ok: true };
  };

  const handleAddVariation = async (
    projectId: string,
    variation: ContractVariation
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await upsertChiPhiVariationDirect(projectId, variation);
    if (!res.ok) {
      return res;
    }

    updateState((prev) => {
      const targetProj = prev.projects.find((p) => p.id === projectId);
      const nextNotifs = [...prev.notifications];
      if (targetProj) {
        nextNotifs.unshift({
          id: `n-${Date.now()}`,
          title: `Phát sinh hợp đồng CĐT — ${targetProj.code}`,
          message: `Giám đốc vừa cập nhật "${variation.title}" (${formatVND(variation.amount)}). Đề nghị Kế toán lập Phụ lục hợp đồng.`,
          type: 'info',
          targetRoles: ['ACCOUNTANT', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
      return {
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const exists = p.contractVariations.some((v) => v.id === variation.id);
          return {
            ...p,
            contractVariations: exists
              ? p.contractVariations.map((v) => (v.id === variation.id ? variation : v))
              : [...p.contractVariations, variation],
          };
        }),
        notifications: nextNotifs,
      };
    });

    return { ok: true };
  };

  // Materials & Samples Handlers
  const handleAddMaterial = (projectId: string, item: MaterialItem) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, materials: [...p.materials, item] } : p
      ),
    }));
  };

  const handleUpdateMaterialStatus = (
    projectId: string,
    materialId: string,
    status: MaterialOrderStatus
  ) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              materials: p.materials.map((m) =>
                m.id === materialId ? { ...m, status } : m
              ),
            }
          : p
      ),
    }));
  };

  const handleAddSample = (projectId: string, sample: SampleItem) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, samples: [...p.samples, sample] } : p
      ),
    }));
  };

  const handleUpdateSampleStatus = (
    projectId: string,
    sampleId: string,
    status: SampleApprovalStatus
  ) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              samples: p.samples.map((s) =>
                s.id === sampleId
                  ? {
                      ...s,
                      status,
                      submittedDate:
                        status !== 'Chưa trình' && !s.submittedDate ? todayStr : s.submittedDate,
                      approvedDate: status === 'Đã duyệt - Approved' ? todayStr : s.approvedDate,
                      approverName:
                        status === 'Đã duyệt - Approved' && !s.approverName
                          ? 'Đại diện Chủ đầu tư'
                          : s.approverName,
                    }
                  : s
              ),
            }
          : p
      ),
    }));
  };

  // Schedule Handlers
  const handleReplaceScheduleTasks = (projectId: string, tasks: ScheduleTask[]) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, scheduleTasks: tasks } : p
      ),
    }));
  };

  const handleUpdateTaskActualProgress = (
    projectId: string,
    taskId: string,
    actualProgress: number
  ) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              scheduleTasks: p.scheduleTasks.map((t) =>
                t.id === taskId ? { ...t, actualProgress } : t
              ),
            }
          : p
      ),
    }));
  };

  const handleUpdateTaskDates = (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              scheduleTasks: p.scheduleTasks.map((t) =>
                t.id === taskId ? { ...t, plannedStart, plannedEnd } : t
              ),
            }
          : p
      ),
    }));
  };

  const handleAddDailyReport = (projectId: string, report: DailyProgressReport) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? { ...p, dailyReports: [report, ...(p.dailyReports ?? [])] }
          : p
      ),
    }));
  };

  const handleAddAcceptanceRecord = (record: AcceptanceRecord) => {
    updateState((prev) => {
      const nextNotifs =
        record.status === 'Yêu cầu sửa chữa'
          ? [
              {
                id: `n-${Date.now()}`,
                title: `Nghiệm thu yêu cầu sửa chữa — ${record.category}`,
                message: `${record.title}. Hạn khắc phục: ${record.fixDeadline ?? 'Cần xử lý ngay'}.`,
                type: 'warning' as const,
                targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'] as RoleId[],
                projectId: record.projectId,
                createdAt: new Date().toISOString(),
                read: false,
              },
              ...prev.notifications,
            ]
          : prev.notifications;
      return {
        ...prev,
        acceptanceRecords: [record, ...prev.acceptanceRecords],
        notifications: nextNotifs,
      };
    });
  };

  const handleUpdateAcceptanceRecord = (
    recordId: string,
    updates: Partial<AcceptanceRecord>
  ) => {
    updateState((prev) => ({
      ...prev,
      acceptanceRecords: prev.acceptanceRecords.map((r) =>
        r.id === recordId ? { ...r, ...updates } : r
      ),
    }));
  };

  const handleAddWarrantyIncident = (projectId: string, incident: WarrantyIncident) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? { ...p, warrantyIncidents: [incident, ...(p.warrantyIncidents ?? [])] }
          : p
      ),
      notifications: [
        {
          id: `n-${Date.now()}`,
          title: `Ghi nhận sự cố / bảo hành (${incident.severity})`,
          message: `${incident.title} — báo cáo bởi ${incident.reportedByName}.`,
          type: 'danger' as const,
          targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'] as RoleId[],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));
  };

  const handleToggleWarrantyStatus = (projectId: string, incidentId: string) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              warrantyIncidents: (p.warrantyIncidents ?? []).map((inc) =>
                inc.id === incidentId
                  ? {
                      ...inc,
                      status: inc.status === 'Đã khắc phục' ? 'Đang xử lý' : 'Đã khắc phục',
                      resolvedAt: inc.status === 'Đã khắc phục' ? undefined : todayStr,
                    }
                  : inc
              ),
            }
          : p
      ),
    }));
  };

  const handleUpdateSettlementDates = (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => {
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? { ...p, settlementDueDays, settlementCompletedDate }
          : p
      ),
    }));
  };

  const handleMarkNotificationRead = (id: string) => {
    void markNotificationReadInSupabase(id);
    updateState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    }));
  };

  const handleRequestWebPush = async () => {
    const perm = await requestWebPushPermission();
    setWebPushPermission(perm);
    if (perm === 'granted') {
      setPushBannerDismissed(true);
      setPushStatusNotice({
        type: 'success',
        text: 'Đã bật thông báo đẩy trên thiết bị. Bạn sẽ nhận cảnh báo công việc & dự án ngay cả khi mở tab khác.',
      });
      if (currentUser) {
        triggerDevicePushNotification({
          id: `n-push-welcome-${Date.now()}`,
          title: 'Kích hoạt thông báo đẩy thành công',
          message: `${currentUser.name} sẽ nhận thông báo nhiệm vụ, dự án và cảnh báo tiến độ trên thiết bị này.`,
          type: 'success',
          targetRoles: [currentUser.role],
          targetUserIds: [currentUser.id],
          createdAt: new Date().toISOString(),
          read: true,
        });
      }
    } else if (perm === 'denied') {
      setPushBannerDismissed(true);
      setPushStatusNotice({
        type: 'warning',
        text: 'Trình duyệt đã chặn quyền thông báo đẩy. Bạn có thể mở lại quyền Thông báo trong cài đặt trình duyệt bất cứ lúc nào.',
      });
    }
  };

  // Company Warehouse (KCT) & Requisition Handlers
  const handleAddWarehouseItem = (item: WarehouseItem) => {
    updateState((prev) => {
      const nextNotifs =
        item.approvalStatus === 'Chờ Giám đốc phê duyệt'
          ? [
              {
                id: `n-${Date.now()}`,
                title: `Đề xuất thêm vật tư KCT chờ Giám đốc duyệt`,
                message: `${item.proposedBy ?? 'Kế toán'} đề xuất thêm mã ${item.sku} — ${item.name}.`,
                type: 'info' as const,
                targetRoles: ['SUPER_ADMIN'] as RoleId[],
                createdAt: new Date().toISOString(),
                read: false,
              },
              ...prev.notifications,
            ]
          : prev.notifications;
      return {
        ...prev,
        warehouseItems: [item, ...prev.warehouseItems],
        notifications: nextNotifs,
      };
    });
  };

  const handleRestockWarehouseItem = (
    itemId: string,
    addQuantity: number,
    newUnitPrice?: number
  ) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    updateState((prev) => {
      const nextItems = restockWarehouseItems(
        prev.warehouseItems,
        itemId,
        addQuantity,
        newUnitPrice,
        todayStr,
        currentUser ?? undefined
      );
      const targetItem = prev.warehouseItems.find((w) => w.id === itemId);
      const nextNotifs =
        currentUser?.role === 'ACCOUNTANT' && targetItem
          ? [
              {
                id: `n-${Date.now()}`,
                title: `Đề xuất cập nhật kho KCT ${targetItem.sku} chờ Giám đốc duyệt`,
                message: `${currentUser.name} đề xuất nhập thêm ${addQuantity} ${targetItem.unit} (đơn giá ${formatVND(newUnitPrice ?? targetItem.unitPrice)}).`,
                type: 'info' as const,
                targetRoles: ['SUPER_ADMIN'] as RoleId[],
                createdAt: new Date().toISOString(),
                read: false,
              },
              ...prev.notifications,
            ]
          : prev.notifications;
      return {
        ...prev,
        warehouseItems: nextItems,
        notifications: nextNotifs,
      };
    });
  };

  const handleApproveWarehouseItemEdit = (itemId: string) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    updateState((prev) => ({
      ...prev,
      warehouseItems: approveWarehousePendingChange(prev.warehouseItems, itemId, todayStr),
    }));
  };

  const handleCreateRequisition = (req: MaterialRequisition) => {
    updateState((prev) => {
      const targetProj = prev.projects.find((p) => p.id === req.projectId);
      const nextNotifs = [
        {
          id: `n-${Date.now()}`,
          title: `Yêu cầu xuất kho KCT ${req.code} — ${targetProj?.code ?? ''}`,
          message: `${req.requestedByName} đề xuất dùng ${req.quantity} ${req.unit} ${req.itemName} (${formatVND(req.totalAmount)}), cần tại CT: ${req.neededAtSiteTime}.`,
          type: 'info' as const,
          targetRoles: [
            'PURCHASING',
            'ACCOUNTANT',
            'PROJECT_DIRECTOR',
            'PM',
            'SUPER_ADMIN',
          ] as RoleId[],
          projectId: req.projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ];
      return {
        ...prev,
        materialRequisitions: [req, ...prev.materialRequisitions],
        notifications: nextNotifs,
      };
    });
  };

  const handleApproveRequisition = (reqId: string): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const req = state.materialRequisitions.find((r) => r.id === reqId);
    if (!req) return { ok: false, error: 'Không tìm thấy phiếu xuất kho.' };

    const todayStr = new Date().toISOString().slice(0, 10);
    const result = applyWarehouseDispatch(
      state.warehouseItems,
      req,
      currentUser.name,
      todayStr,
      currentUser.role
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    updateState((prev) => ({
      ...prev,
      warehouseItems: result.updatedItems,
      materialRequisitions: prev.materialRequisitions.map((r) =>
        r.id === reqId ? result.updatedRequisition : r
      ),
      projects: prev.projects.map((p) =>
        p.id === req.projectId
          ? { ...p, expenses: [...p.expenses, result.expenseItem] }
          : p
      ),
      notifications: [
        {
          id: `n-${Date.now()}`,
          title: `Đã duyệt xuất kho KCT ${req.code} (${formatVND(req.totalAmount)})`,
          message: `${currentUser.name} đã duyệt xuất ${req.quantity} ${req.unit} ${req.itemSku}, tự động trừ tồn kho KCT và ghi nhận vào Chi phí dự án.`,
          type: 'success' as const,
          targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT', 'PURCHASING'],
          projectId: req.projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        ...prev.notifications,
      ],
    }));

    return { ok: true };
  };

  const handleRejectRequisition = (reqId: string, reason: string) => {
    if (!currentUser) return;
    updateState((prev) => ({
      ...prev,
      materialRequisitions: prev.materialRequisitions.map((r) =>
        r.id === reqId
          ? {
              ...r,
              status: 'Từ chối',
              approvedByName: currentUser.name,
              rejectReason: reason,
            }
          : r
      ),
    }));
  };

  if (isHydrating) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 gap-4">
        <NikkohLogo variant="dark" size="lg" customLogoUrl={state.companyLogoUrl} />
        <p className="text-xs font-semibold text-slate-600">
          Đang tải dữ liệu Nikkoh ERP...
        </p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        companyLogoUrl={state.companyLogoUrl}
        sessionNotice={sessionNotice}
        onDismissSessionNotice={() => setSessionNotice(null)}
        onAuthenticate={(identifier, password) =>
          authenticateWithNhanSu(identifier, password, state.users)
        }
        onLoginSuccess={(user) => {
          setSessionNotice(null);
          setUsersSafeAfterLogin(user);
          setCurrentUserId(user.id);
          touchStoredAuthSession(user);
          lastTouchMsRef.current = Date.now();
          setNavSection('overview');
          setSelectedProjectId(null);
        }}
      />
    );
  }

  function setUsersSafeAfterLogin(user: UserAccount) {
    setState((prev) => {
      const exists = prev.users.some((u) => u.id === user.id);
      if (exists) {
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === user.id ? user : u)),
        };
      }
      return {
        ...prev,
        users: [user, ...prev.users],
      };
    });
  }

  const pendingApprovalsCount = state.users.filter((u) => u.status === 'PENDING_APPROVAL').length;
  const visiblePendingProjectsCount = state.projects.filter(
    (p) => canViewProject(p, currentUser) && getProjectTabStatus(p) === 'PENDING'
  ).length;
  const openRequisitionsCount = state.materialRequisitions.filter(
    (r) => r.status === 'Chờ duyệt xuất kho'
  ).length;

  const breadcrumbText = selectedProject
    ? `Dự án / ${selectedProject.code} — ${selectedProject.name}`
    : navSection === 'overview'
    ? 'Tổng quan điều hành'
    : navSection === 'projects'
    ? 'Quản lý Dự án (3 Trạng thái)'
    : navSection === 'quest'
    ? 'Bảng nhận nhiệm vụ (Quest Board)'
    : navSection === 'warehouse'
    ? 'Kho Vật Tư Công Ty (KCT)'
    : 'Nhân sự & Tài khoản';

  const navigateTo = (section: NavSection) => {
    if (currentUser) {
      touchStoredAuthSession(currentUser);
      lastTouchMsRef.current = Date.now();
    }
    setNavSection(section);
    if (section === 'quest') setProjectInitialTab('PENDING');
    if (section === 'projects') setProjectInitialTab('ACTIVE');
    setSelectedProjectId(null);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex overflow-x-hidden">
      {/* Left Sidebar (Desktop >= lg) */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col bg-slate-900 text-slate-100 shrink-0">
        <div className="py-4 px-5 flex items-center justify-center border-b border-slate-800">
          <NikkohLogo variant="light" size="sm" customLogoUrl={state.companyLogoUrl} />
        </div>

        <nav aria-label="Điều hướng chính" className="flex-1 p-4 space-y-1.5">
          <button
            type="button"
            onClick={() => navigateTo('overview')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              navSection === 'overview' && !selectedProject
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            <span>Tổng quan điều hành</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('projects')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              navSection === 'projects' || selectedProject
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <FolderKanban className="w-4 h-4 shrink-0" />
            <span>Quản lý Dự án (3 Tab)</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('quest')}
            className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              navSection === 'quest' && !selectedProject
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3">
              <ClipboardList className="w-4 h-4 shrink-0" />
              <span>Bảng nhận nhiệm vụ</span>
            </span>
            <span className="font-mono-tabular text-[11px] opacity-90">
              {visiblePendingProjectsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('warehouse')}
            className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              navSection === 'warehouse' && !selectedProject
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3">
              <Warehouse className="w-4 h-4 shrink-0" />
              <span>Kho Vật Tư (KCT)</span>
            </span>
            {openRequisitionsCount > 0 && (
              <span className="font-mono-tabular text-[11px] text-amber-300">
                {openRequisitionsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateTo('accounts')}
            className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              navSection === 'accounts' && !selectedProject
                ? 'bg-amber-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3">
              <Users className="w-4 h-4 shrink-0" />
              <span>Nhân sự &amp; Tài khoản</span>
            </span>
            {pendingApprovalsCount > 0 && (
              <span className="font-mono-tabular text-[11px] text-amber-300">
                {pendingApprovalsCount}
              </span>
            )}
          </button>
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2.5">
          <div className="text-xs">
            <p className="font-semibold text-white truncate">{currentUser.name}</p>
            <p className="text-slate-400 truncate mt-0.5">
              {currentUser.position || getRoleLabel(currentUser.role)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowChangePasswordModal(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] font-semibold text-slate-200 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-400" />
            <span>Đổi mật khẩu</span>
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[82vw] bg-slate-900 text-white flex flex-col justify-between p-4 z-10 overflow-y-auto">
            <div className="space-y-2">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <NikkohLogo
                  variant="light"
                  size="xs"
                  layout="inline"
                  customLogoUrl={state.companyLogoUrl}
                />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng menu"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-300"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {[
                { id: 'overview', label: 'Tổng quan điều hành' },
                { id: 'projects', label: 'Quản lý Dự án (3 Tab)' },
                { id: 'quest', label: `Bảng nhận nhiệm vụ (${visiblePendingProjectsCount})` },
                { id: 'warehouse', label: `Kho Vật Tư KCT (${openRequisitionsCount})` },
                { id: 'accounts', label: `Nhân sự & Tài khoản (${pendingApprovalsCount})` },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id as NavSection)}
                  className={`w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold ${
                    navSection === item.id ? 'bg-amber-600 text-white' : 'hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-800 space-y-2 text-xs">
              <div>
                <p className="font-semibold text-white truncate">{currentUser.name}</p>
                <p className="text-slate-400 truncate">
                  {currentUser.position || getRoleLabel(currentUser.role)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowChangePasswordModal(true);
                }}
                className="w-full min-h-[44px] flex items-center gap-2 py-2 px-3 rounded-lg border border-slate-700 text-slate-200 text-left hover:bg-slate-800"
              >
                <KeyRound className="w-4 h-4 text-amber-400" />
                <span>Đổi mật khẩu cá nhân</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearStoredAuthSession();
                  setSessionNotice(null);
                  setCurrentUserId(null);
                  setSelectedProjectId(null);
                  setMobileMenuOpen(false);
                }}
                className="w-full min-h-[44px] flex items-center gap-2 py-2 px-3 rounded-lg bg-slate-800 text-white font-semibold text-left hover:bg-slate-700"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Top Bar (< lg) */}
        <div className="no-print lg:hidden bg-slate-900 text-white px-3 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Mở menu điều hướng"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-200"
          >
            <Menu className="w-5 h-5" />
          </button>
          <NikkohLogo
            variant="light"
            size="xs"
            layout="inline"
            customLogoUrl={state.companyLogoUrl}
          />
          <span className="text-[11px] text-amber-400 font-semibold truncate max-w-[92px] text-right">
            {getRoleShortLabel(currentUser.role)}
          </span>
        </div>

        <HeaderRoleSwitcher
          currentUser={currentUser}
          users={state.users}
          breadcrumb={breadcrumbText}
          notifications={state.notifications}
          companyLogoUrl={state.companyLogoUrl}
          webPushPermission={webPushPermission}
          onRequestWebPush={() => void handleRequestWebPush()}
          onSelectUserId={handleSelectUserId}
          onMarkNotificationRead={handleMarkNotificationRead}
          onSelectProjectFromNotification={(pid) => {
            const found = state.projects.find((p) => p.id === pid);
            if (found && canViewProject(found, currentUser)) {
              touchActivity();
              setSelectedProjectId(pid);
              setNavSection('projects');
            }
          }}
          onOpenChangePassword={() => setShowChangePasswordModal(true)}
          onLogout={() => {
            clearStoredAuthSession();
            setSessionNotice(null);
            setCurrentUserId(null);
            setSelectedProjectId(null);
          }}
        />

        {webPushPermission === 'default' && !pushBannerDismissed && (
          <div className="no-print border-b border-amber-200 bg-amber-50/90 px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0 flex-1 text-xs text-amber-950">
              <BellRing className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="leading-snug">
                <strong>Bật thông báo đẩy trên thiết bị</strong> để nhận cảnh báo giao việc 24h,
                duyệt dự án và vật tư theo thời gian thực.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRequestWebPush()}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Bật thông báo đẩy trên thiết bị
              </button>
              <button
                type="button"
                onClick={() => setPushBannerDismissed(true)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-amber-100/70 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Để sau
              </button>
            </div>
          </div>
        )}

        {pushStatusNotice && (
          <div
            className={`no-print border-b px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs ${
              pushStatusNotice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{pushStatusNotice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setPushStatusNotice(null)}
              className="text-xs font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Đóng
            </button>
          </div>
        )}

        <main className="flex-1 p-3.5 sm:p-6 lg:p-7 max-w-[1440px] w-full mx-auto pb-20 md:pb-8">
          {selectedProject ? (
            <ProjectDetailWorkspace
              project={selectedProject}
              currentUser={currentUser}
              users={state.users}
              companyLogoUrl={state.companyLogoUrl}
              acceptanceRecords={state.acceptanceRecords.filter(
                (r) => r.projectId === selectedProject.id
              )}
              onBack={() => setSelectedProjectId(null)}
              onOpenStaffProfile={(staff) => setProfileModalStaff(staff)}
              onReplaceTeamRole={handleReplaceTeamRole}
              onCompleteProjectHandover={handleCompleteProjectHandover}
              onAddExpense={handleAddExpense}
              onApproveExpense={handleApproveExpense}
              onRejectExpense={handleRejectExpense}
              onUpdateTaxRates={handleUpdateTaxRates}
              onAddVariation={handleAddVariation}
              onAddMaterial={handleAddMaterial}
              onUpdateMaterialStatus={handleUpdateMaterialStatus}
              onAddSample={handleAddSample}
              onUpdateSampleStatus={handleUpdateSampleStatus}
              onReplaceScheduleTasks={handleReplaceScheduleTasks}
              onUpdateTaskActualProgress={handleUpdateTaskActualProgress}
              onUpdateTaskDates={handleUpdateTaskDates}
              onAddDailyReport={handleAddDailyReport}
              onUpdateSettlementDates={handleUpdateSettlementDates}
              onAddAcceptanceRecord={handleAddAcceptanceRecord}
              onUpdateAcceptanceRecord={handleUpdateAcceptanceRecord}
              onAddWarrantyIncident={handleAddWarrantyIncident}
              onToggleWarrantyStatus={handleToggleWarrantyStatus}
              warehouseItems={state.warehouseItems}
              projectRequisitions={state.materialRequisitions.filter(
                (r) => r.projectId === selectedProject.id
              )}
              onCreateRequisition={handleCreateRequisition}
              onApproveRequisition={handleApproveRequisition}
              onRejectRequisition={handleRejectRequisition}
              onUpdateProjectInfo={handleUpdateProjectInfo}
              onDeleteProject={handleDeleteProject}
              onUpdateContractors={handleUpdateContractors}
              onSendContractorsToAccountant={handleSendContractorsToAccountant}
              onAccountantConfirmContractor={handleAccountantConfirmContractor}
              onRefreshProjectExpenses={() => void refreshLatestProjectsFromSupabase(true)}
              onDirectAdjustPenalty={handleDirectAdjustPenalty}
              onProposePenaltyAdjustment={handleProposePenaltyAdjustment}
              onReviewPenaltyProposal={handleReviewPenaltyProposal}
              onAccountantConfirmPayment70={handleAccountantConfirmPayment70}
              onDirectorClosePayment70={handleDirectorClosePayment70}
            />
          ) : navSection === 'overview' ? (
            <OverviewDashboard
              currentUser={currentUser}
              users={state.users}
              projects={state.projects}
              onOpenProject={(pid) => {
                setSelectedProjectId(pid);
                setNavSection('projects');
              }}
              onNavigateTab={(menu) => {
                setNavSection(menu);
                if (menu === 'quest') setProjectInitialTab('PENDING');
                if (menu === 'projects') setProjectInitialTab('ACTIVE');
              }}
              onAccountantConfirmPayment70={handleAccountantConfirmPayment70}
              onDirectorClosePayment70={handleDirectorClosePayment70}
            />
          ) : navSection === 'warehouse' ? (
            <CompanyWarehouseView
              currentUser={currentUser}
              projects={state.projects}
              warehouseItems={state.warehouseItems}
              requisitions={state.materialRequisitions}
              onAddWarehouseItem={handleAddWarehouseItem}
              onRestockWarehouseItem={handleRestockWarehouseItem}
              onApproveWarehouseItemEdit={handleApproveWarehouseItemEdit}
              onCreateRequisition={handleCreateRequisition}
              onApproveRequisition={handleApproveRequisition}
              onRejectRequisition={handleRejectRequisition}
              onOpenProject={(pid) => {
                setSelectedProjectId(pid);
                setNavSection('projects');
              }}
            />
          ) : navSection === 'accounts' ? (
            <AccountManagementView
              currentUser={currentUser}
              users={state.users}
              onCreateUser={handleCreateUser}
              onApproveUser={handleApproveUser}
              onRejectUser={handleRejectUser}
              onUpdateUserTaxRate={handleUpdateUserTaxRate}
              onAdminUpdateUser={handleAdminUpdateUser}
              onAdminResetPassword={handleAdminResetPassword}
              onArchiveUser={handleArchiveUser}
              onPermanentDeleteArchivedUser={handlePermanentDeleteArchivedUser}
              onPermanentDeleteUser={handlePermanentDeleteUser}
              onOpenStaffProfile={(staff) => setProfileModalStaff(staff)}
              onUpdateCompanyLogo={handleUpdateCompanyLogo}
            />
          ) : (
            <ProjectListView
              currentUser={currentUser}
              users={state.users}
              projects={state.projects}
              initialTab={navSection === 'quest' ? 'PENDING' : projectInitialTab}
              onOpenProject={(pid) => setSelectedProjectId(pid)}
              onOpenCreateModal={() => setShowCreateProjectModal(true)}
              onUpdateProjectInfo={handleUpdateProjectInfo}
              onDeleteProject={handleDeleteProject}
              onApproveProjectByDirector={handleApproveProjectByDirector}
              onClaimProjectAsGdda={handleClaimProjectAsGdda}
              onRejectProjectAsGdda={handleRejectProjectAsGdda}
              onAssignGddaOverride={handleAssignGddaOverride}
              onClaimQuestSlot={handleClaimQuestSlot}
              onAssignQuestSlotUser={handleDirectAssignQuestUser}
              onStartExecution={handleStartExecution}
            />
          )}
        </main>

        <footer className="no-print border-t border-slate-200 bg-white px-4 sm:px-6 py-3 pb-20 md:pb-3 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-700">{COMPANY_LEGAL_NAME}</span>
          <span>
            {COMPANY_ADDRESS} · MST:{' '}
            <strong className="font-mono-tabular text-slate-700">{COMPANY_TAX_ID}</strong>
          </span>
        </footer>
      </div>

      {/* Mobile Bottom Navigation Bar (< md) */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white border-t border-slate-200 grid grid-cols-5 items-center px-1 shadow-lg"
      >
        {[
          { id: 'overview' as const, label: 'Tổng quan', icon: LayoutDashboard },
          { id: 'projects' as const, label: 'Dự án', icon: FolderKanban },
          { id: 'quest' as const, label: 'Nhiệm vụ', icon: ClipboardList },
          { id: 'warehouse' as const, label: 'Kho KCT', icon: Warehouse },
          { id: 'accounts' as const, label: 'Nhân sự', icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          const isActive =
            item.id === 'projects'
              ? navSection === 'projects' || Boolean(selectedProject)
              : navSection === item.id && !selectedProject;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                isActive ? 'text-amber-700' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full px-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mandatory First-Login Password Change Pop-up */}
      {currentUser.isFirstLogin && (
        <ChangePasswordModal
          user={currentUser}
          mode="first-login"
          onSubmitChange={(cur, next) => handlePasswordSubmit(cur, next, false)}
        />
      )}

      {/* Self-Service Voluntary Password Change Pop-up */}
      {!currentUser.isFirstLogin && showChangePasswordModal && (
        <ChangePasswordModal
          user={currentUser}
          mode="voluntary"
          onSubmitChange={(cur, next) => handlePasswordSubmit(cur, next, true)}
          onClose={() => setShowChangePasswordModal(false)}
        />
      )}

      {showCreateProjectModal && (
        <ProjectCreateModal
          currentUser={currentUser}
          users={state.users}
          projects={state.projects}
          acceptanceRecords={state.acceptanceRecords}
          onClose={() => setShowCreateProjectModal(false)}
          onCreateProject={handleCreateProject}
        />
      )}

      {profileModalStaff && (
        <StaffProfileModal
          staff={profileModalStaff}
          viewer={currentUser}
          projects={state.projects}
          onClose={() => setProfileModalStaff(null)}
        />
      )}
    </div>
  );
}
