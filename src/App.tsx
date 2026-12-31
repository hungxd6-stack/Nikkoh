import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookUser,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Clock,
  FileSignature,
  FolderOpen,
  KeyRound,
  Landmark,
  Loader2,
  LogOut,
  Package,
  PenTool,
  Phone,
  Plus,
  RefreshCw,
  SearchCheck,
  Users,
  X,
  Bell,
} from 'lucide-react';
import {
  AcceptanceRecord,
  AppNotification,
  ContractVariation,
  DailyProgressReport,
  DepartedBonusDecision,
  ExpenseItem,
  HdgktgContractData,
  HdtcContractData,
  MaterialApprovalDecision,
  MaterialItem,
  MaterialOrderStatus,
  MaterialRequisition,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  PartnerAccessStage,
  PaymentRequest,
  PreliminaryScheduleData,
  Project,
  ProjectBonusShareItem,
  ProjectContractManagement,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  ProjectInitiationData,
  ProjectPaymentStageForm,
  ProjectRevenueBonusConfig,
  ProjectTabStatus,
  PurchaseOrder,
  RoleId,
  SampleApprovalStatus,
  SampleHeaderInfo,
  SampleItem,
  ScheduleTask,
  UserAccount,
  WarehouseItem,
  WarrantyIncident,
} from './types/nikkoh';
import {
  canAccessClientContractHub,
  canIssueLaunchOrder,
  createProjectLaunchOrder,
  getEffectiveContractManagement,
} from './utils/contractWorkflow';
import { LaunchOrderBanner } from './components/LaunchOrderBanner';
import { computeExecutiveProjectAlertSummary } from './features/clean-erp/ExecutiveRadarHeader';
import { formatDateVN, formatVND, getRoleLabel, getRoleShortLabel } from './utils/formatters';
import { COMPANY_LEGAL_NAME } from './utils/companyInfo';
import { resolveProjectProgressPercent } from './utils/projectProgress';
import {
  applyAccountantConfirmContractorContract,
  applyAccountantConfirmPayment70,
  applyApproveSingleContractorToPurchasing,
  applyDirectAssignQuestUser,
  applyDirectPenaltyAdjustment,
  applyDirectorClosePayment70,
  applyProjectInfoBudgetUpdate,
  applyProposePenaltyAdjustment,
  applyReviewPenaltyProposal,
  applySendContractorsToPurchasing,
  applyToggleAllowPmManageSubcontractors,
  applyUpdateProjectContractors,
  calculateProjectFinancials,
} from './utils/calculations';
import {
  formatContractorPaymentRequirement,
  reconcileProjectContractorMilestones,
} from './utils/subcontractors';
import {
  createBonusShareHistoryEntry,
  rebalanceBonusSharesOnMemberAdd,
  rebalanceBonusSharesOnMemberRemove,
  rebalanceBonusSharesOnMemberReplace,
  resolveProjectBonusShares,
  roundToTenth,
  validateBonusSharesTotal,
} from './utils/bonusShares';
import {
  sanitizeBonusShareItems,
  sanitizeProjectTeamAndBonus,
} from './utils/projectTeamSanitizer';
import { sanitizeAllProjectDocuments } from './utils/documentSignatureSanitizer';
import {
  applyMaterialApprovalDecision,
  resolveSampleDecision,
} from './utils/materialsApproval';
import {
  applyConfirmBonusSettlementPaid,
  applyUpdateBonusMemberTncn,
  buildProjectBonusSettlement,
  canConfirmBonusSettlementPayout,
  ConfirmBonusPayoutPayload,
  getPendingBonusSettlementCount,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
  syncSettledProjectsBonusSettlements,
} from './utils/bonusSettlement';
import { evaluateProjectClosureReadiness } from './utils/projectClosureAudit';
import { latestActualTaskEnd, localDateIso } from './utils/bonusCompletionDate';
import {
  applyMemberRemovalAndHandover,
  applyUpdateDepartedMemberBonusDecision,
  MemberHandoverRemovalPayload,
} from './utils/memberHandover';
import {
  applyConfirmClientPaymentStage,
  applyRevokeClientPaymentStage,
  applyUpdateClientPaymentTerms,
  calculateClientPaymentSchedule,
  canEditClientPaymentTerms,
  ConfirmClientPaymentStagePayload,
  evaluateClientSettlementHandoverReminder,
  getClientPaymentStageLabel,
  normalizeClientPaymentTracking,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from './utils/clientPayments';
import {
  AccountantUpsertKt02Payload,
  FieldPaymentRequestPayload,
  accountantAddKt02Installment,
  accountantDeleteKt02Entry,
  accountantRemoveKt02Installment,
  accountantSettleKt02Entry,
  accountantSubmitKt02ForApproval,
  accountantUpsertKt02Entry,
  computeKt02RowMetrics,
  createFieldKt02Request,
  getKt02ApproverRoleLabel,
  leaderApproveKt02Entry,
  syncContractorsToKt02Entries,
} from './utils/kt02';
import {
  applyChiPhiRealtimeDelta,
  buildExpenseNotificationId,
  buildExpenseSyncNotification,
} from './utils/expenseSync';
import {
  CreateThreeFlowExpensePayload,
  accountantCheckTh3Docs,
  accountantFinalizeOtherExpense,
  createThreeFlowExpenseItem,
  directorReviewTh3Dntt,
  getOtherExpenseCompletionRecipients,
  leaderReviewOtherExpense,
  resubmitTh3DocsByProposer,
  saveOtherExpenseDnttDraft,
} from './utils/otherExpenses';
import {
  getMissingInfoLabel,
  MissingInfoFieldKey,
  resolvePoSupplementRecipients,
} from './utils/poProposalWorkflow';
import {
  applyCancelContractor,
  applyCancelFieldProposal,
  applyCancelPurchaseOrder,
  applyHardDeleteCancelledItem,
  applyPoAdjustmentWithRevision,
  type PoAdjustmentPayload,
} from './utils/poCancellationAndAdjustment';
import {
  applyCancelDuplicatePoAudit,
  applyConfirmPoAuditValid,
  applyDirectCancelDuplicatePo,
  applyMarkDuplicatePosIndependent,
  applyMergeDuplicatePoAsInlineAddendum,
  applyRequestPurchasingAudit,
  applySuperAdminDeleteDuplicatePo,
} from './utils/poDuplicateAudit';
import {
  applyApproveInlineAddendumByDirector,
  applyCancelInlineAddendum,
  applySubmitInlineAddendumForDirector,
  applyUpsertInlineAddendum,
  type InlineAddendumUpsertPayload,
} from './utils/poInlineAddendums';
import type { PoSupplementPatch } from './components/PoMissingInfoModal';
import { BankTransactionInboxModal } from './features/bank-receipt-import/BankTransactionInboxModal';
import {
  softDeleteKt02Entry,
  softDeleteOtherExpense,
  transferKt02EntryToProject,
  transferOtherExpenseToProject,
} from './utils/expenseTransfer';
import { calculateExpenseAfterTax } from './utils/calculations';
import {
  applyWarehouseDispatch,
  approveWarehousePendingChange,
  restockWarehouseItems,
} from './utils/warehouse';
import {
  canAccountantApproveContractPrint,
  canCloseProjectQuest,
  canCreateFieldPoProposal,
  canCreateSupervisorLimitedPo,
  canDeleteProject,
  canEditOrDeletePoContract,
  canEditProjectBonusShares,
  canEditProjectInfoAndBudget,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  canPmOrSupervisorSupplementPo,
  canToggleAccountantPoDelegation,
  canViewFinancialProjectTotals,
  canViewProject,
  getProjectTabStatus,
  isAccountantPoDelegated,
  isExternalPartner,
} from './utils/permissions';
import {
  CreatePartnerAccountPayload,
  NIKKOH_HOTLINE_DISPLAY,
  canToggleClientDefectTab,
  createPartnerAccountForProject,
  getProjectPartners,
  lockPartnersForSettledProject,
  parsePortalQueryFromUrl,
  permanentlyDeletePartnerAccount,
  resetPartnerPinInList,
  updatePartnerAccessStage,
} from './utils/partnerPortal';
import {
  CreateDefectPayload,
  createDefectItem,
  markDefectFixedByNikkoh,
  reviewDefectByClient,
} from './utils/defectList';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
  accountantApprovePaymentRequestForPrint,
  stripPaidSettlementAmountOverrides,
  accountantReturnPaymentRequestToPurchasing,
  completePaymentRequest,
  confirmPaymentRequestPaid,
  createAdHocPaymentRequest,
  syncDnttListOntoPurchaseOrders,
  syncPaymentRequestsWithPurchaseOrders,
  upsertPaymentRequestDetails,
} from './utils/paymentRequests';
import {
  applyBypassGddaToDirectPm,
  normalizeLegacyProject,
  shouldShowProjectInQuestTab,
} from './utils/questBoard';
import {
  UpsertPurchaseOrderPayload,
  accountantApproveContractForPrint,
  accountantReturnContractToPurchasing,
  completeLinkedContract,
  completePurchaseOrder,
  computePoFinancials,
  formatPoDisplayNumber,
  markPoInstallmentPaid,
  skipLinkedContractOnPo,
  syncPurchaseOrderToKt02,
  updateLinkedContract,
  upsertPurchaseOrder,
} from './utils/purchaseOrders';
import {
  type CreateFieldPoProposalPayload,
  type CreateSiteAdvancePayload,
  type DisburseSiteAdvancePayload,
  type PmFieldProposalReviewDecision,
  type SubmitSiteAdvanceSettlementPayload,
  accountantDisburseSiteAdvance,
  computeAdvanceReconciliation,
  createFieldPoProposal,
  createSiteAdvanceRequest,
  markFieldPoProposalLinkedToPo,
  reconcileSiteAdvanceDifference,
  rejectFieldPoProposal,
  requestFieldPoProposalSupplement,
  resubmitFieldPoProposal,
  reviewFieldPoProposalByPm,
  reviewSiteAdvanceByPm,
  saveSiteAdvanceExpenseDraft,
  submitSiteAdvanceSettlement,
  syncConstructionAdvancesToSiteAdvances,
} from './utils/siteSupervisorWorkflow';
import {
  CompleteWarrantyIncidentPayload,
  ConfirmWarrantyRecoveryPayload,
  CreateWarrantyIncidentPayload,
  applyClientConfirmWarrantyIncident,
  applyCompleteWarrantyIncident,
  applyConfirmWarrantyRecovery,
  applyCreateWarrantyIncident,
  applyToggleAllowPmManageWarranty,
  evaluateProjectWarranty,
} from './utils/warranty';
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
  deleteDuAnCascadeDirect,
  deleteNhanSuDirect,
  deleteThongBaoManyDirect,
  fetchLatestDuAnAndChiPhi,
  fetchLatestThongBao,
  hydrateNikkohState,
  insertNhanSuDirect,
  markThongBaoManyReadDirect,
  markThongBaoReadDirect,
  NikkohAppState,
  saveUserBankInfoDirect,
  saveUserSignatureDirect,
  saveUserAvatarDirect,
  subscribeToNikkohRealtime,
  syncStateChangesToSupabase,
  updateChiPhiStatusDirect,
  updateChiPhiTaxDirect,
  updateDuAnDailyReportsDirect,
  updateDuAnDirect,
  updateNhanSuDirect,
  updateNhanSuPasswordDirect,
  upsertChiPhiExpenseDirect,
  upsertChiPhiVariationDirect,
  verifyNhanSuSessionUser,
} from './services/nikkohStore';
import {
  buildNotificationContentKey,
  deduplicateNotificationsList,
  DEFAULT_NOTIF_DEDUP_WINDOW_MS,
  emitSystemNotification,
  hasMatchingRecentNotification,
  isNotificationTargetedToUser,
  normalizeAndDeduplicateNotificationRecipients,
  playNotificationChime,
  syncWebPushSubscription,
  triggerDevicePushNotification,
  triggerDeviceVibration,
} from './services/notificationService';
import {
  enrichNotificationNavigationMetadata,
  NotificationDeepLinkRequest,
  resolveNotificationNavigationTarget,
  normalizeNotificationTargetTab,
  normalizeNotificationTargetSubTab,
} from './utils/notificationNavigation';
import {
  buildDeepLinkFromRoleAction,
  evaluateGlobalSidebarAndTabBadges,
  getFlatRoleActionItemsForProject,
} from './utils/projectAlerts';
import { buildDraftPoPayloadFromSmartProposal } from './utils/poProposalWorkflow';
import { NikkohLogo } from './components/NikkohLogo';
import { LoginScreen } from './components/LoginScreen';
import {
  collectGlobalPersonalTasks,
  GlobalHudPopupId,
  GlobalPriorityTask,
  HudBottomActionBar,
  HudCrossProjectQueue,
  HudTasksMailPopupShell,
  HudTopLeftBar,
  HudTopRightBar,
} from './components/GameHudShell';
import { ProjectListView } from './components/ProjectListView';
import {
  computeProjectRollupAlerts,
  DetailTab,
  ProjectDetailWorkspace,
  type WorkspaceExternalNavCommand,
  type WorkspaceStageId,
} from './components/ProjectDetailWorkspace';
import { uploadFileToNikkohStorage } from './services/storageService';
import { AccountManagementView } from './components/AccountManagementView';
import { BonusFundsView } from './components/BonusFundsView';
import { CompanyWarehouseView } from './components/CompanyWarehouseView';
import { PartnerDirectoryView } from './components/PartnerDirectoryView';
import { ContractHubPortfolioView } from './components/contracts/ContractHubPortfolioView';
import { AiTrainingTab } from './components/tabs/AiTrainingTab';
import { ClientContractHubTab } from './components/tabs/ClientContractHubTab';
import {
  buildProjectContractArtifactsFromAiTraining,
  fetchAiTrainingProfilesFromSupabase,
  findMatchingFinalizedAiTrainingProfiles,
} from './services/aiTrainingStore';
import { ProjectCreateModal } from './components/ProjectCreateModal';
import { ProjectEditModal } from './components/ProjectEditModal';
import { StaffProfileModal } from './components/StaffProfileModal';
import { SignatureEditorModal } from './components/SignatureEditorModal';
import {
  applyDnttTierApproval,
  applyPoTierApproval,
  buildSignatureStamp,
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canApproveAsDirector,
  canApproveDnttAsAccountant,
  canApproveDnttAsTechnical,
  canApprovePoAsPm,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canEditUserSignature,
  canSubmitDocumentForApproval,
  isDnttPurchasingSigned,
  isDnttSubmittedForApproval,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
  resolveAutoPmApprovalStamp,
} from './utils/documentApprovals';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { RealtimeNotificationToast } from './components/RealtimeNotificationToast';
import { ZaloNotifyPanel } from './components/ZaloNotifyPanel';
import { parseZaloWorkLink } from './utils/zaloNotify';
import { writeStaffZaloCacheEntry } from './services/nikkohStore';
import {
  clearDirectoryPartnerHighlights,
  countPartnerEditedFields,
  deleteDirectoryPartner,
  DirectoryPartnerInput,
  extractPartnersFromProjects,
  saveLocalPartnerDirectory,
  syncPartnerFromFieldProposal,
  syncPartnerFromPurchaseOrder,
  upsertDirectoryPartner,
} from './utils/partnerDirectory';
import {
  applyKt02ExcelImportToProject,
  isProjectPastEndDate,
  syncImportedKt02PartnersToDirectory,
} from './utils/kt02ExcelImporter';
import type { Kt02ImportConfirmPayload } from './components/Kt02ExcelImportModal';

interface ScheduleChangeAckEntry {
  userId: string;
  userName: string;
  role: RoleId;
  acknowledgedAt: string;
}

interface ScheduleChangeAlertPayload {
  id: string;
  oldStartDate: string;
  newStartDate: string;
  oldEndDate: string;
  newEndDate: string;
  deltaDays: number;
  shiftedTasksCount: number;
  updatedBy: string;
  updatedById?: string;
  updatedAt: string;
  acknowledgedBy: ScheduleChangeAckEntry[];
}

type SampleHeaderWithScheduleAlert = SampleHeaderInfo & {
  scheduleChangeAlert?: ScheduleChangeAlertPayload;
};

const SCHEDULE_CHANGE_ACK_EVENT = 'nikkoh:ack-schedule-change-alert';

function parseIsoDateToUtcDay(iso?: string): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function formatUtcDayToIso(dayIndex: number): string {
  const dt = new Date(dayIndex * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftSingleIsoDate(iso: string | undefined, deltaDays: number): string | undefined {
  if (!iso) return iso;
  const day = parseIsoDateToUtcDay(iso);
  if (day === null) return iso;
  return formatUtcDayToIso(day + deltaDays);
}

function shiftDateRangeIntoNewWindow(
  itemStartIso: string,
  itemEndIso: string,
  oldStartDay: number,
  oldEndDay: number,
  newStartDay: number,
  newEndDay: number
): { start: string; end: string } {
  const safeNewEnd = Math.max(newStartDay, newEndDay);
  const sDay = parseIsoDateToUtcDay(itemStartIso);
  const eDay = parseIsoDateToUtcDay(itemEndIso);
  if (sDay === null || eDay === null) {
    return {
      start: formatUtcDayToIso(newStartDay),
      end: formatUtcDayToIso(safeNewEnd),
    };
  }
  const normalizedEnd = Math.max(sDay, eDay);
  const deltaDays = newStartDay - oldStartDay;
  const oldSpan = Math.max(0, oldEndDay - oldStartDay);
  const newSpan = Math.max(0, safeNewEnd - newStartDay);

  let nextStart: number;
  let nextEnd: number;

  if (oldSpan > 0 && newSpan < oldSpan) {
    // Khung thời gian mới ngắn hơn: thu phóng tỉ lệ thuận để mọi đầu việc nằm gọn trong [newStart, newEnd]
    const relStart = Math.max(0, Math.min(1, (sDay - oldStartDay) / oldSpan));
    const relEnd = Math.max(relStart, Math.min(1, (normalizedEnd - oldStartDay) / oldSpan));
    nextStart = newStartDay + Math.round(relStart * newSpan);
    nextEnd = newStartDay + Math.round(relEnd * newSpan);
  } else {
    // Tịnh tiến theo độ lệch ngày (deltaDays) và kẹp gọn trong khung [newStart, newEnd]
    const duration = normalizedEnd - sDay;
    nextStart = sDay + deltaDays;
    nextEnd = normalizedEnd + deltaDays;
    if (nextStart < newStartDay) {
      nextStart = newStartDay;
      nextEnd = Math.min(safeNewEnd, nextStart + duration);
    }
    if (nextEnd > safeNewEnd) {
      nextEnd = safeNewEnd;
      nextStart = Math.max(newStartDay, nextEnd - duration);
    }
  }

  nextStart = Math.max(newStartDay, Math.min(safeNewEnd, nextStart));
  nextEnd = Math.max(nextStart, Math.min(safeNewEnd, nextEnd));

  return {
    start: formatUtcDayToIso(nextStart),
    end: formatUtcDayToIso(nextEnd),
  };
}

function shiftScheduleTasksForNewWindow(
  tasks: ScheduleTask[],
  oldStartIso: string,
  oldEndIso: string,
  newStartIso: string,
  newEndIso: string
): ScheduleTask[] {
  if (!Array.isArray(tasks) || tasks.length === 0) return tasks ?? [];
  const newStartDay = parseIsoDateToUtcDay(newStartIso);
  const newEndDay = parseIsoDateToUtcDay(newEndIso);
  if (newStartDay === null || newEndDay === null) return tasks;

  const taskDays = tasks
    .flatMap((t) => [parseIsoDateToUtcDay(t.plannedStart), parseIsoDateToUtcDay(t.plannedEnd)])
    .filter((d): d is number => d !== null);
  const fallbackOldStart = taskDays.length > 0 ? Math.min(...taskDays) : newStartDay;
  const fallbackOldEnd = taskDays.length > 0 ? Math.max(...taskDays) : newEndDay;

  const oldStartDay = parseIsoDateToUtcDay(oldStartIso) ?? fallbackOldStart;
  const oldEndDay = Math.max(oldStartDay, parseIsoDateToUtcDay(oldEndIso) ?? fallbackOldEnd);

  return tasks.map((task) => {
    const shifted = shiftDateRangeIntoNewWindow(
      task.plannedStart,
      task.plannedEnd,
      oldStartDay,
      oldEndDay,
      newStartDay,
      newEndDay
    );
    return {
      ...task,
      plannedStart: shifted.start,
      plannedEnd: shifted.end,
    };
  });
}

function shiftPreliminaryScheduleForNewWindow(
  prelim: PreliminaryScheduleData | undefined,
  oldStartIso: string,
  oldEndIso: string,
  newStartIso: string,
  newEndIso: string,
  options?: { keepUserEditedPrep?: boolean; actorName?: string }
): PreliminaryScheduleData | undefined {
  const newStartDay = parseIsoDateToUtcDay(newStartIso);
  const newEndDay = parseIsoDateToUtcDay(newEndIso);
  if (newStartDay === null || newEndDay === null) return prelim;

  const oldStartDay = parseIsoDateToUtcDay(oldStartIso) ?? newStartDay;
  const oldEndDay = Math.max(oldStartDay, parseIsoDateToUtcDay(oldEndIso) ?? newEndDay);
  const deltaDays = newStartDay - oldStartDay;
  const safeNewEnd = Math.max(newStartDay, newEndDay);

  const base: PreliminaryScheduleData = prelim ? { ...prelim } : {};
  const shiftedMilestones = Array.isArray(base.milestones)
    ? base.milestones.map((m) => {
        if (!m.startDate && !m.endDate) return m;
        if (m.category === 'CONSTRUCTION') {
          const shifted = shiftDateRangeIntoNewWindow(
            m.startDate || oldStartIso,
            m.endDate || m.startDate || oldEndIso,
            oldStartDay,
            oldEndDay,
            newStartDay,
            safeNewEnd
          );
          return {
            ...m,
            startDate: m.startDate ? shifted.start : undefined,
            endDate: m.endDate ? shifted.end : undefined,
          };
        }
        if (options?.keepUserEditedPrep) return m;
        const shiftedStart = shiftSingleIsoDate(m.startDate, deltaDays);
        let shiftedEnd = shiftSingleIsoDate(m.endDate, deltaDays);
        const endDay = parseIsoDateToUtcDay(shiftedEnd);
        if (endDay !== null && endDay > safeNewEnd) {
          shiftedEnd = formatUtcDayToIso(safeNewEnd);
        }
        return {
          ...m,
          startDate: shiftedStart,
          endDate: shiftedEnd,
        };
      })
    : undefined;

  return {
    ...base,
    ...(options?.keepUserEditedPrep
      ? {}
      : {
          prepContractStart: shiftSingleIsoDate(base.prepContractStart, deltaDays),
          prepContractEnd: shiftSingleIsoDate(base.prepContractEnd, deltaDays),
          shopDrawingStart: shiftSingleIsoDate(base.shopDrawingStart, deltaDays),
          shopDrawingEnd: shiftSingleIsoDate(base.shopDrawingEnd, deltaDays),
          registrationStart: shiftSingleIsoDate(base.registrationStart, deltaDays),
          registrationEnd: shiftSingleIsoDate(base.registrationEnd, deltaDays),
        }),
    constructionStart: newStartIso,
    constructionEnd: newEndIso,
    ...(shiftedMilestones ? { milestones: shiftedMilestones } : {}),
    updatedAt: new Date().toISOString(),
    updatedByName: options?.actorName || base.updatedByName,
  };
}

function getProjectScheduleChangeAlert(project: Project): ScheduleChangeAlertPayload | null {
  const header = project.sampleHeader as SampleHeaderWithScheduleAlert | undefined;
  const alert = header?.scheduleChangeAlert;
  if (!alert || typeof alert !== 'object' || !alert.newStartDate || !alert.newEndDate) {
    return null;
  }
  return {
    ...alert,
    acknowledgedBy: Array.isArray(alert.acknowledgedBy) ? alert.acknowledgedBy : [],
  };
}

function withProjectScheduleChangeAlert(
  project: Project,
  alert: ScheduleChangeAlertPayload
): SampleHeaderInfo {
  return {
    ...(project.sampleHeader ?? {}),
    scheduleChangeAlert: alert,
  } as SampleHeaderInfo;
}

function normalizeSchedulePersonName(name?: string | null): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function shouldUserAcknowledgeScheduleChangeAlert(
  user: UserAccount,
  project: Project
): boolean {
  if (isExternalPartner(user)) return false;
  const alert = getProjectScheduleChangeAlert(project);
  if (!alert) return false;
  const userNormName = normalizeSchedulePersonName(user.name);
  if (alert.updatedById && alert.updatedById === user.id) return false;
  if (
    !alert.updatedById &&
    alert.updatedBy &&
    userNormName.length > 0 &&
    normalizeSchedulePersonName(alert.updatedBy) === userNormName
  ) {
    return false;
  }

  const alreadyAck = (
    alert.acknowledgedBy as Array<ScheduleChangeAckEntry | string>
  ).some((entry) => {
    if (typeof entry === 'string') {
      return (
        entry === user.id ||
        (userNormName.length > 0 && normalizeSchedulePersonName(entry) === userNormName)
      );
    }
    return (
      entry.userId === user.id ||
      (!entry.userId &&
        userNormName.length > 0 &&
        normalizeSchedulePersonName(entry.userName) === userNormName)
    );
  });
  if (alreadyAck) return false;

  const projAny = project as unknown as Record<string, unknown>;
  const rawPmId = typeof projAny.pmId === 'string' ? projAny.pmId : undefined;
  const rawPmName = typeof projAny.pmName === 'string' ? projAny.pmName : undefined;
  const rawLeadPmName = typeof projAny.leadPmName === 'string' ? projAny.leadPmName : undefined;
  const rawSupervisorId =
    typeof projAny.supervisorId === 'string' ? projAny.supervisorId : undefined;
  const rawSupervisorName =
    typeof projAny.supervisorName === 'string' ? projAny.supervisorName : undefined;

  const isDirectlyNamedPmOrSupervisor =
    project.leadPmId === user.id ||
    rawPmId === user.id ||
    rawSupervisorId === user.id ||
    (userNormName.length > 0 &&
      [rawPmName, rawLeadPmName, rawSupervisorName].some(
        (n) => n && normalizeSchedulePersonName(n) === userNormName
      ));

  const isAssignedToProject =
    isDirectlyNamedPmOrSupervisor ||
    project.directorId === user.id ||
    project.createdById === user.id ||
    (project.teamMemberIds ?? []).includes(user.id) ||
    (project.questSlots ?? []).some((slot) => (slot.claimedUserIds ?? []).includes(user.id));

  if (user.role === 'SUPER_ADMIN') {
    return isDirectlyNamedPmOrSupervisor;
  }

  if (isAssignedToProject) return true;

  const roleStr = String(user.role);
  const isProjectOperationalRole =
    roleStr === 'PM' ||
    roleStr === 'PROJECT_MANAGER' ||
    roleStr === 'SITE_SUPERVISOR' ||
    roleStr === 'PURCHASING' ||
    roleStr === 'QS';

  if (isProjectOperationalRole && canViewProject(project, user)) {
    return true;
  }

  return false;
}

function formatDateTimeShortVN(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return formatDateVN(iso);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
}

function getHeaderRoleDisplayTitle(role: RoleId): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'GIÁM ĐỐC';
    case 'ACCOUNTANT':
      return 'KẾ TOÁN';
    case 'PROJECT_DIRECTOR':
      return 'GIÁM ĐỐC DỰ ÁN';
    case 'PM':
      return 'QUẢN LÝ DỰ ÁN';
    case 'PURCHASING':
      return 'THU MUA';
    case 'SITE_SUPERVISOR':
      return 'GIÁM SÁT';
    case 'QS':
      return 'QS';
    case 'ADMIN':
      return 'HÀNH CHÍNH';
    case 'DESIGN_MARKETING':
      return 'THIẾT KẾ';
    case 'CLIENT_OWNER':
      return 'CHỦ ĐẦU TƯ';
    case 'CLIENT_DESIGNER':
      return 'THIẾT KẾ CĐT';
    case 'CLIENT_CONSULTANT':
      return 'TƯ VẤN GIÁM SÁT';
    default:
      return getRoleLabel(role).toUpperCase();
  }
}

export default function App() {
  const [state, setState] = useState<NikkohAppState>(() => createProductionSeedState());
  const [isHydrating, setIsHydrating] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [realUserId, setRealUserId] = useState<string | null>(null);
  const [portalToken, setPortalToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parsePortalQueryFromUrl(window.location.search) : null
  );
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activeGlobalPopup, setActiveGlobalPopup] = useState<GlobalHudPopupId>(null);
  const [clientContractToggleNonce, setClientContractToggleNonce] = useState(0);
  const [isClientContractActive, setIsClientContractActive] = useState(false);
  const [showGlobalContractHub, setShowGlobalContractHub] = useState(false);
  const [showAiTraining, setShowAiTraining] = useState(false);
  const [showStandaloneDocCheck, setShowStandaloneDocCheck] = useState(false);
  const [showBankTransactionInbox, setShowBankTransactionInbox] = useState(false);
  const [contractHubProjectId, setContractHubProjectId] = useState<string | null>(null);
  const [projectInitialTab, setProjectInitialTab] = useState<ProjectTabStatus>('ACTIVE');
  const [projectTabNonce, setProjectTabNonce] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] = useState<DetailTab | undefined>(
    undefined
  );
  const [workspaceFocusPoId, setWorkspaceFocusPoId] = useState<string | null>(null);
  const [workspaceFocusPaymentRequestId, setWorkspaceFocusPaymentRequestId] = useState<
    string | null
  >(null);
  const [notificationDeepLink, setNotificationDeepLink] =
    useState<NotificationDeepLinkRequest | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [showCreateProjectModal, setShowCreateProjectModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [showMySignatureModal, setShowMySignatureModal] = useState(false);
  const [showZaloNotifyPanel, setShowZaloNotifyPanel] = useState(false);
  const zaloDeepLinkHandledRef = useRef(false);
  const [profileModalStaff, setProfileModalStaff] = useState<UserAccount | null>(null);
  const [activeToastNotif, setActiveToastNotif] = useState<AppNotification | null>(null);
  const [isRefreshingHud, setIsRefreshingHud] = useState(false);
  const [ackingScheduleAlertProjectId, setAckingScheduleAlertProjectId] = useState<string | null>(
    null
  );
  const [scheduleAlertAckError, setScheduleAlertAckError] = useState<string | null>(null);
  const [dismissedLoginSchedulePopupKey, setDismissedLoginSchedulePopupKey] = useState<
    string | null
  >(null);
  const [workspaceExternalNav, setWorkspaceExternalNav] =
    useState<WorkspaceExternalNavCommand | null>(null);
  const [mobileProjectTab, setMobileProjectTab] = useState<ProjectTabStatus>('ACTIVE');
  const [mobileAccountMenuOpen, setMobileAccountMenuOpen] = useState(false);
  const [isUploadingHeaderAvatar, setIsUploadingHeaderAvatar] = useState(false);
  const avatarUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMobileProjectTab(projectInitialTab);
  }, [projectInitialTab, projectTabNonce]);

  type AppNavEntry = {
    selectedProjectId: string | null;
    activeGlobalPopup: GlobalHudPopupId;
    showGlobalContractHub: boolean;
    showAiTraining?: boolean;
    showStandaloneDocCheck?: boolean;
    contractHubProjectId: string | null;
    workspaceStage?: WorkspaceStageId;
    workspaceTab?: DetailTab;
    workspaceStage2ClientCashflow?: boolean;
  };
  const INITIAL_NAV_ENTRY: AppNavEntry = {
    selectedProjectId: null,
    activeGlobalPopup: null,
    showGlobalContractHub: false,
    showAiTraining: false,
    showStandaloneDocCheck: false,
    contractHubProjectId: null,
  };
  const [navHistory, setNavHistory] = useState<AppNavEntry[]>([INITIAL_NAV_ENTRY]);
  const [navIndex, setNavIndex] = useState(0);
  const isApplyingNavHistoryRef = useRef(false);
  const currentWorkspaceNavRef = useRef<{
    stage: WorkspaceStageId;
    tab: DetailTab;
    stage2ShowClientCashflow: boolean;
  }>({ stage: 'overview', tab: 'overview', stage2ShowClientCashflow: false });

  const isRemoteSyncRef = useRef(false);
  const lastTouchMsRef = useRef(0);
  const lastProjectsRefreshMsRef = useRef(0);
  const autoWarrantyAlertedIdsRef = useRef<Set<string>>(new Set());
  const autoGuaranteeAlertedIdsRef = useRef<Set<string>>(new Set());
  const autoSettlementReminderIdsRef = useRef<Set<string>>(new Set());
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const recentNotifDispatchRef = useRef<Map<string, number>>(new Map());
  const latestProjectsByIdRef = useRef<Record<string, Project>>({});
  const currentUserRef = useRef<UserAccount | null>(null);

  const isSameNavEntry = (a: AppNavEntry, b: AppNavEntry) =>
    a.selectedProjectId === b.selectedProjectId &&
    a.activeGlobalPopup === b.activeGlobalPopup &&
    a.showGlobalContractHub === b.showGlobalContractHub &&
    Boolean(a.showAiTraining) === Boolean(b.showAiTraining) &&
    Boolean(a.showStandaloneDocCheck) === Boolean(b.showStandaloneDocCheck) &&
    a.contractHubProjectId === b.contractHubProjectId &&
    (a.workspaceStage ?? 'overview') === (b.workspaceStage ?? 'overview') &&
    (a.workspaceTab ?? 'overview') === (b.workspaceTab ?? 'overview') &&
    Boolean(a.workspaceStage2ClientCashflow) === Boolean(b.workspaceStage2ClientCashflow);

  const pushNavEntry = (entry: AppNavEntry) => {
    if (isApplyingNavHistoryRef.current) return;
    setNavHistory((prev) => {
      const current = prev[navIndex];
      if (current && isSameNavEntry(current, entry)) return prev;
      const truncated = prev.slice(0, navIndex + 1);
      const next = [...truncated, entry].slice(-40);
      setNavIndex(next.length - 1);
      return next;
    });
  };

  const applyNavEntry = (entry: AppNavEntry) => {
    isApplyingNavHistoryRef.current = true;
    setShowGlobalContractHub(entry.showGlobalContractHub);
    setShowAiTraining(Boolean(entry.showAiTraining));
    setShowStandaloneDocCheck(Boolean(entry.showStandaloneDocCheck));
    setContractHubProjectId(entry.contractHubProjectId);
    setActiveGlobalPopup(entry.activeGlobalPopup);
    setSelectedProjectId(entry.selectedProjectId);
    if (entry.selectedProjectId) {
      const nextStage: WorkspaceStageId = entry.workspaceStage ?? 'overview';
      const nextTab: DetailTab = entry.workspaceTab ?? 'overview';
      setWorkspaceInitialTab(nextTab);
      setWorkspaceExternalNav({
        nonce: Date.now() + Math.random(),
        stage: nextStage,
        tab: nextTab,
        stage2ShowClientCashflow: Boolean(entry.workspaceStage2ClientCashflow),
      });
    }
    window.setTimeout(() => {
      isApplyingNavHistoryRef.current = false;
    }, 60);
  };

  const handleNavBack = () => {
    if (navIndex <= 0) return;
    const targetIdx = navIndex - 1;
    const targetEntry = navHistory[targetIdx];
    if (!targetEntry) return;
    setNavIndex(targetIdx);
    applyNavEntry(targetEntry);
  };

  const handleNavForward = () => {
    if (navIndex >= navHistory.length - 1) return;
    const targetIdx = navIndex + 1;
    const targetEntry = navHistory[targetIdx];
    if (!targetEntry) return;
    setNavIndex(targetIdx);
    applyNavEntry(targetEntry);
  };

  const buildProjectChangeSummary = (prev: Project, next: Project): string | null => {
    const changes: string[] = [];
    if (prev.startDate !== next.startDate || prev.endDate !== next.endDate) {
      changes.push(
        `Tiến độ ${formatDateVN(next.startDate)} – ${formatDateVN(next.endDate)}`
      );
    }
    if (Math.round(prev.contractValue || 0) !== Math.round(next.contractValue || 0)) {
      changes.push(`Giá trị HĐ ${formatVND(next.contractValue)}`);
    }
    if (prev.leadPmId !== next.leadPmId) {
      const newPm = state.users.find((u) => u.id === next.leadPmId);
      changes.push(`Đổi PM: ${newPm?.name || 'Mới'}`);
    }
    if (prev.name !== next.name || prev.client !== next.client || prev.location !== next.location) {
      changes.push('Thông tin dự án');
    }
    const prevEst =
      Math.round(prev.estimatedSubcontractorCost || 0) +
      Math.round(prev.estimatedMaterialCost || 0) +
      Math.round(prev.managementCost || 0) +
      Math.round(prev.diplomaticCost || 0);
    const nextEst =
      Math.round(next.estimatedSubcontractorCost || 0) +
      Math.round(next.estimatedMaterialCost || 0) +
      Math.round(next.managementCost || 0) +
      Math.round(next.diplomaticCost || 0);
    if (prevEst !== nextEst) {
      changes.push('Dự toán ban đầu');
    }
    return changes.length > 0 ? changes.slice(0, 2).join(' · ') : null;
  };

  const markProjectChangeSeen = (projectId: string) => {
    const actor = currentUserRef.current;
    if (!actor) return;
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target || !target.recentChangeSummary) return;
    // Không tự tắt cảnh báo nếu PM / Giám sát chưa bấm xác nhận thay đổi Ngày khởi công / Tiến độ
    if (shouldUserAcknowledgeScheduleChangeAlert(actor, target)) return;
    const seenIds = target.seenByUserIds ?? [];
    if (seenIds.includes(actor.id)) return;
    const updatedProject: Project = {
      ...target,
      seenByUserIds: Array.from(new Set([...seenIds, actor.id])),
    };
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    void updateDuAnDirect(updatedProject);
  };

  const mergeAppNotifications = (
    prevList: AppNotification[],
    incomingList: AppNotification[]
  ): AppNotification[] => {
    const { cleaned } = deduplicateNotificationsList(
      [...prevList, ...incomingList],
      DEFAULT_NOTIF_DEDUP_WINDOW_MS
    );
    return cleaned;
  };

  useEffect(() => {
    const nextMap: Record<string, Project> = {};
    for (const p of state.projects) {
      nextMap[p.id] = p;
    }
    latestProjectsByIdRef.current = nextMap;
  }, [state.projects]);

  const refreshLatestProjectsFromSupabase = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastProjectsRefreshMsRef.current < 1500) {
      return;
    }
    lastProjectsRefreshMsRef.current = now;
    const [res, latestNotifs] = await Promise.all([
      fetchLatestDuAnAndChiPhi(state.users),
      fetchLatestThongBao(200),
    ]);
    if ((res.ok && res.projects) || latestNotifs.length > 0) {
      isRemoteSyncRef.current = true;
      setState((prev) => ({
        ...prev,
        projects: res.ok && res.projects ? res.projects : prev.projects,
        notifications:
          latestNotifs.length > 0
            ? mergeAppNotifications(prev.notifications, latestNotifs)
            : prev.notifications,
      }));
    }
  };

  // Hydrate from Supabase, verify stored 30-day session against nhan_su, and subscribe real-time
  useEffect(() => {
    let active = true;
    (async () => {
      const hydrated = await hydrateNikkohState();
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

      isRemoteSyncRef.current = true;
      const { cleaned: dedupedInitialNotifs } = deduplicateNotificationsList(
        hydrated.notifications,
        DEFAULT_NOTIF_DEDUP_WINDOW_MS
      );
      for (const n of hydrated.notifications) {
        seenNotifIdsRef.current.add(n.id);
      }

      // Tự động rà soát & làm sạch toàn bộ chữ ký chứng từ lịch sử (PO, ĐNTT, Hoàn ứng, Chi phí khác)
      // trên TẤT CẢ dự án (kể cả COMPLETED) và đồng bộ ngược lại Supabase một lần duy nhất
      const sigAudit = sanitizeAllProjectDocuments(hydrated.projects, nextUsers);
      const cleanedInitialProjects = sigAudit.projects;

      setState({
        ...hydrated,
        projects: cleanedInitialProjects,
        users: nextUsers,
        notifications: dedupedInitialNotifs,
      });
      if (restoredUser) {
        setRealUserId(restoredUser.id);
        setCurrentUserId(restoredUser.id);
      }
      setIsHydrating(false);

      if (sigAudit.changedProjects.length > 0) {
        void (async () => {
          for (const item of sigAudit.changedProjects) {
            await updateDuAnDirect(item.project);
            for (const expId of item.changedExpenseIds) {
              const cleanExp = item.project.expenses.find((e) => e.id === expId);
              if (cleanExp) {
                await upsertChiPhiExpenseDirect(item.project.id, cleanExp);
              }
            }
          }
        })();
      }
    })();

    const unsubscribe = subscribeToNikkohRealtime({
      onRefreshState: (fresh) => {
        if (!active) return;
        isRemoteSyncRef.current = true;
        for (const n of fresh.notifications) {
          seenNotifIdsRef.current.add(n.id);
        }
        setState((prev) => ({
          ...fresh,
          notifications: mergeAppNotifications(prev.notifications, fresh.notifications),
        }));
      },
      onThongBaoInsert: (notif) => {
        if (!active) return;
        const now = Date.now();
        const contentKey = buildNotificationContentKey(notif);
        const lastDispatchedAt = recentNotifDispatchRef.current.get(contentKey) ?? 0;
        const alreadySeenById = seenNotifIdsRef.current.has(notif.id);
        const alreadySeenByContent =
          lastDispatchedAt > 0 && now - lastDispatchedAt <= DEFAULT_NOTIF_DEDUP_WINDOW_MS;

        seenNotifIdsRef.current.add(notif.id);
        recentNotifDispatchRef.current.set(contentKey, now);

        setState((prev) => {
          if (prev.notifications.some((n) => n.id === notif.id)) return prev;
          if (
            hasMatchingRecentNotification(
              prev.notifications,
              notif,
              DEFAULT_NOTIF_DEDUP_WINDOW_MS
            )
          ) {
            return prev;
          }
          return {
            ...prev,
            notifications: mergeAppNotifications(prev.notifications, [notif]),
          };
        });
        if (
          !alreadySeenById &&
          !alreadySeenByContent &&
          !notif.read &&
          isNotificationTargetedToUser(notif, currentUserRef.current)
        ) {
          setActiveToastNotif(notif);
          const pushed = triggerDevicePushNotification(notif);
          if (!pushed) {
            playNotificationChime();
            triggerDeviceVibration([200, 100, 200]);
          }
        }
      },
      onThongBaoUpdate: (notif) => {
        if (!active) return;
        setState((prev) => ({
          ...prev,
          notifications: mergeAppNotifications(prev.notifications, [notif]),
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
            const candidateNotif = buildExpenseSyncNotification(
              delta.affectedProject,
              delta.changedExpense,
              prev.users,
              { id: notifId }
            );
            const expDescNorm = (delta.changedExpense.description || '')
              .trim()
              .toLowerCase();
            const nowMs = Date.now();
            const alreadyNotifiedExpense = prev.notifications.some((n) => {
              if (n.id === notifId) return true;
              if (n.projectId !== delta.affectedProject!.id) return false;
              const ts = Date.parse(n.createdAt || '');
              if (Number.isFinite(ts) && Math.abs(nowMs - ts) > DEFAULT_NOTIF_DEDUP_WINDOW_MS) {
                return false;
              }
              return (
                Boolean(expDescNorm) &&
                (n.message || '').toLowerCase().includes(expDescNorm)
              );
            });
            if (
              !alreadyNotifiedExpense &&
              !hasMatchingRecentNotification(
                prev.notifications,
                candidateNotif,
                DEFAULT_NOTIF_DEDUP_WINDOW_MS
              )
            ) {
              seenNotifIdsRef.current.add(notifId);
              nextNotifications = mergeAppNotifications(prev.notifications, [
                candidateNotif,
              ]);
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

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const currentUser =
    state.users.find((u) => u.id === currentUserId && u.status === 'ACTIVE') ?? null;
  currentUserRef.current = currentUser;

  const realUser =
    state.users.find((u) => u.id === (realUserId ?? currentUserId) && u.status === 'ACTIVE') ??
    currentUser;
  const isDirectorRealAccount = Boolean(realUser && realUser.role === 'SUPER_ADMIN');
  const isDirectorImpersonating = Boolean(
    isDirectorRealAccount && realUser && currentUser && currentUser.id !== realUser.id
  );

  const touchActivity = (user: UserAccount | null = realUser ?? currentUser) => {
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
        touchStoredAuthSession(realUser ?? currentUser, now);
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

  // Helper to update state & push changes to Supabase in real time
  const updateState = (updater: (prev: NikkohAppState) => NikkohAppState) => {
    touchActivity();
    setState((prev) => {
      const next = updater(prev);
      if (next !== prev) {
        void syncStateChangesToSupabase(prev, next);
      }
      return next;
    });
  };

  // Emit system notification -> in-app bell + Web Push device alert + Email webhook/Resend + Supabase thong_bao
  const dispatchAppNotification = (
    rawNotif: AppNotification,
    usersSnapshot: UserAccount[] = state.users
  ) => {
    const projectForNotif = rawNotif.projectId
      ? latestProjectsByIdRef.current[rawNotif.projectId] ??
        state.projects.find((p) => p.id === rawNotif.projectId)
      : undefined;
    const enrichedMeta = enrichNotificationNavigationMetadata(
      rawNotif,
      projectForNotif
    );
    const notif = normalizeAndDeduplicateNotificationRecipients(
      enrichedMeta,
      usersSnapshot
    );

    const now = Date.now();
    const contentKey = buildNotificationContentKey(notif);
    const prevDispatchedAt = recentNotifDispatchRef.current.get(contentKey) ?? 0;

    // Chặn tuyệt đối bắn trùng cùng ID hoặc cùng (dự án + tiêu đề + nội dung) trong 60 giây
    if (
      seenNotifIdsRef.current.has(notif.id) ||
      (prevDispatchedAt > 0 && now - prevDispatchedAt <= DEFAULT_NOTIF_DEDUP_WINDOW_MS)
    ) {
      return;
    }

    seenNotifIdsRef.current.add(notif.id);
    recentNotifDispatchRef.current.set(contentKey, now);
    if (recentNotifDispatchRef.current.size > 200) {
      for (const [k, ts] of recentNotifDispatchRef.current.entries()) {
        if (now - ts > 5 * 60_000) {
          recentNotifDispatchRef.current.delete(k);
        }
      }
    }

    setState((prev) => {
      if (
        prev.notifications.some((n) => n.id === notif.id) ||
        hasMatchingRecentNotification(
          prev.notifications,
          notif,
          DEFAULT_NOTIF_DEDUP_WINDOW_MS
        )
      ) {
        return prev;
      }
      return {
        ...prev,
        notifications: [notif, ...prev.notifications],
      };
    });
    void emitSystemNotification(notif, usersSnapshot, currentUser).then((enriched) => {
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => (n.id === enriched.id ? enriched : n)),
      }));
    });
  };

  // If currently logged-in user was archived/deleted remotely, force sign-out and clear session
  useEffect(() => {
    if (currentUserId && !currentUser) {
      clearStoredAuthSession();
      setRealUserId(null);
      setCurrentUserId(null);
      setSelectedProjectId(null);
      setSessionNotice(
        'Tài khoản đã bị xóa hoặc chuyển trạng thái Nghỉ việc nên phiên đăng nhập đã tự động đóng.'
      );
    }
  }, [currentUserId, currentUser]);

  // External Client/Partner strict project isolation & auto-lock guard
  useEffect(() => {
    if (!currentUser || !isExternalPartner(currentUser) || isDirectorImpersonating) return;
    if (currentUser.partnerAccessStage === 'LOCKED_SETTLED') {
      clearStoredAuthSession();
      setRealUserId(null);
      setCurrentUserId(null);
      setSelectedProjectId(null);
      setSessionNotice(
        `Dự án đã hoàn tất quyết toán và tài khoản tạm khóa bảo mật. Khi cần hỗ trợ bảo hành, vui lòng liên hệ Hotline Nikkoh: ${NIKKOH_HOTLINE_DISPLAY}.`
      );
      return;
    }
    const assigned = (currentUser.assignedProjectIds ?? []).filter((pid) =>
      state.projects.some((p) => p.id === pid)
    );
    if (assigned.length > 0 && (!selectedProjectId || !assigned.includes(selectedProjectId))) {
      setSelectedProjectId(assigned[0]);
    }
    if (currentUser.partnerAccessStage === 'WARRANTY_ONLY') {
      setWorkspaceInitialTab('warranty');
    }
  }, [
    currentUser?.id,
    currentUser?.partnerAccessStage,
    currentUser?.assignedProjectIds?.join(','),
    selectedProjectId,
    state.projects,
  ]);

  // Automatic 15-day pre-expiry warranty alert -> fires ONCE per project (bell + Web Push + Email) to ACCOUNTANT
  useEffect(() => {
    if (isHydrating || !currentUser) return;
    const dueProjects = state.projects.filter((p) => {
      if (autoWarrantyAlertedIdsRef.current.has(p.id)) return false;
      return evaluateProjectWarranty(p).shouldDispatchAutoExpiryNotification;
    });
    if (dueProjects.length === 0) return;

    const nowIso = new Date().toISOString();
    dueProjects.forEach((p) => {
      autoWarrantyAlertedIdsRef.current.add(p.id);
      const evalRes = evaluateProjectWarranty(p);
      const updatedProj: Project = {
        ...p,
        warrantyExpiryAlertSentAt: nowIso,
      };
      void updateDuAnDirect(updatedProj);
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((item) =>
          item.id === p.id ? updatedProj : item
        ),
      }));
      dispatchAppNotification(
        {
          id: `n-war-exp-${p.id}`,
          title: `Cảnh báo sắp hết hạn bảo hành — ${p.code}`,
          message: evalRes.expiryAlertMessage,
          type: 'danger',
          targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN'],
          projectId: p.id,
          createdAt: nowIso,
          read: false,
        },
        state.users
      );
    });
  }, [isHydrating, currentUser?.id, state.projects]);

  // Automatic Bank Guarantee expiry alert -> fires once for pre-expiry (<=15d) and once upon expiry (<=0d) to ACCOUNTANT & SUPER_ADMIN
  useEffect(() => {
    if (isHydrating || !currentUser) return;
    const dueGuaranteeProjects = state.projects.filter((p) => {
      const sched = calculateClientPaymentSchedule(p);
      if (!sched.warrantyRow.shouldDispatchGuaranteeExpiryNotification) return false;
      const dedupKey = `${p.id}:${sched.warrantyRow.guaranteeStatus}:${sched.warrantyRow.guaranteeEndDate ?? ''}`;
      return !autoGuaranteeAlertedIdsRef.current.has(dedupKey);
    });
    if (dueGuaranteeProjects.length === 0) return;

    const nowIso = new Date().toISOString();
    dueGuaranteeProjects.forEach((p) => {
      const sched = calculateClientPaymentSchedule(p);
      const dedupKey = `${p.id}:${sched.warrantyRow.guaranteeStatus}:${sched.warrantyRow.guaranteeEndDate ?? ''}`;
      autoGuaranteeAlertedIdsRef.current.add(dedupKey);
      const tracking = normalizeClientPaymentTracking(p);
      const isExpired = sched.warrantyRow.guaranteeStatus === 'EXPIRED';
      const updatedProj: Project = {
        ...p,
        clientPaymentTracking: {
          ...tracking,
          ...(isExpired
            ? { warrantyGuaranteeExpiryAlertSentAt: nowIso }
            : { warrantyGuaranteePreExpiryAlertSentAt: nowIso }),
        },
      };
      void updateDuAnDirect(updatedProj);
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((item) =>
          item.id === p.id ? updatedProj : item
        ),
      }));
      dispatchAppNotification(
        {
          id: `${isExpired ? 'n-bg-exp' : 'n-bg-soon'}-${p.id}-${sched.warrantyRow.guaranteeEndDate ?? 'due'}`,
          title: isExpired
            ? `Hết hạn Bảo lãnh bảo hành — ${p.code}`
            : `Sắp hết hạn Bảo lãnh bảo hành — ${p.code}`,
          message: sched.warrantyRow.guaranteeAlertMessage,
          type: 'danger',
          targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN'],
          projectId: p.id,
          createdAt: nowIso,
          read: false,
        },
        state.users
      );
    });
  }, [isHydrating, currentUser?.id, state.projects]);

  // Automatic 100% handover / acceptance -> unpaid Client Settlement reminder to ACCOUNTANT & Project PM
  useEffect(() => {
    if (isHydrating || !currentUser) return;
    const dueProjects = state.projects.filter((p) => {
      const evalRes = evaluateClientSettlementHandoverReminder(p);
      if (!evalRes.shouldDispatchNotification) return false;
      return !autoSettlementReminderIdsRef.current.has(p.id);
    });
    if (dueProjects.length === 0) return;

    const nowIso = new Date().toISOString();
    const accountantIds = state.users
      .filter((u) => u.status === 'ACTIVE' && u.role === 'ACCOUNTANT')
      .map((u) => u.id);

    dueProjects.forEach((p) => {
      const evalRes = evaluateClientSettlementHandoverReminder(p);
      autoSettlementReminderIdsRef.current.add(p.id);
      const tracking = normalizeClientPaymentTracking(p);
      const updatedProj: Project = {
        ...p,
        clientPaymentTracking: {
          ...tracking,
          settlementReminderSentAt: nowIso,
        },
      };
      void updateDuAnDirect(updatedProj);
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((item) => (item.id === p.id ? updatedProj : item)),
      }));
      const targetUserIds = Array.from(
        new Set([...accountantIds, ...(p.leadPmId ? [p.leadPmId] : [])])
      );
      dispatchAppNotification(
        {
          id: `n-settle-remind-${p.id}`,
          title: `Nhắc chốt Quyết toán CĐT — ${p.code}`,
          message: evalRes.message,
          type: 'warning',
          targetRoles: ['ACCOUNTANT', 'PM'],
          targetUserIds: targetUserIds.length > 0 ? targetUserIds : undefined,
          projectId: p.id,
          targetTab: 'expenses',
          createdAt: nowIso,
          read: false,
        },
        state.users
      );
    });
  }, [isHydrating, currentUser?.id, state.projects]);

  const selectedProject =
    state.projects.find((p) => p.id === selectedProjectId) ?? null;

  const handleSelectUserId = (userId: string) => {
    if (!isDirectorRealAccount) return;
    const target = state.users.find((u) => u.id === userId && u.status === 'ACTIVE');
    if (!target) return;
    if (realUser && !realUserId) {
      setRealUserId(realUser.id);
    }
    setCurrentUserId(target.id);
    // Giữ nguyên phiên đăng nhập gốc của Giám đốc trong localStorage
    if (realUser) {
      touchStoredAuthSession(realUser);
    }
    lastTouchMsRef.current = Date.now();
    if (selectedProject && !canViewProject(selectedProject, target)) {
      setSelectedProjectId(null);
    }
  };

  const getCleanHeaderRoleTitle = (role?: string): string => {
    switch (role) {
      case 'SUPER_ADMIN':
        return 'Giám đốc';
      case 'PROJECT_DIRECTOR':
        return 'Giám đốc Dự án';
      case 'PM':
        return 'PM';
      case 'SITE_SUPERVISOR':
        return 'Giám sát';
      case 'PURCHASING':
        return 'Purchasing';
      case 'ACCOUNTANT':
        return 'Kế toán';
      default:
        return role ? getRoleShortLabel(role as UserAccount['role']) : 'Giám đốc';
    }
  };

  const renderDirectorRoleSwitcher = (compact = false) => {
    if (!isDirectorRealAccount || !realUser) return null;
    const activeStaffList = state.users.filter((u) => u.status === 'ACTIVE');
    if (activeStaffList.length <= 1 && !isDirectorImpersonating) return null;

    const roleOrder: UserAccount['role'][] = [
      'SUPER_ADMIN',
      'PROJECT_DIRECTOR',
      'PM',
      'SITE_SUPERVISOR',
      'PURCHASING',
      'ACCOUNTANT',
    ];
    const roleOptions = roleOrder
      .map((r) => {
        const match =
          currentUser?.role === r
            ? currentUser
            : r === 'SUPER_ADMIN'
            ? realUser
            : activeStaffList.find((u) => u.role === r);
        return match ? { user: match, label: getCleanHeaderRoleTitle(r) } : null;
      })
      .filter((x): x is { user: UserAccount; label: string } => Boolean(x));

    return (
      <div
        data-testid="director-role-switcher"
        className={`inline-flex items-center gap-1.5 rounded-xl border ${
          isDirectorImpersonating
            ? 'bg-amber-400/20 border-amber-300/80'
            : 'bg-white/10 border-white/25'
        } ${compact ? 'px-2 py-1' : 'px-2.5 py-1.5'} shrink-0`}
      >
        <Users className="w-3.5 h-3.5 text-amber-300 shrink-0" />
        <div className="relative min-w-0">
          <select
            aria-label="Chuyển đổi góc nhìn chức danh"
            data-testid="director-role-switcher-select"
            value={currentUser?.id ?? realUser.id}
            onChange={(e) => handleSelectUserId(e.target.value)}
            className="appearance-none bg-transparent pr-5 pl-0.5 py-1 text-sm sm:text-xs font-bold text-white focus:outline-none cursor-pointer max-w-[140px] sm:max-w-[190px] truncate [&>option]:text-slate-900"
          >
            {roleOptions.map(({ user, label }) => (
              <option key={user.id} value={user.id}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-amber-200 pointer-events-none absolute right-0 top-1/2 -translate-y-1/2" />
        </div>
        {isDirectorImpersonating && (
          <button
            type="button"
            data-testid="director-switch-back-btn"
            onClick={() => handleSelectUserId(realUser.id)}
            title="Quay về góc nhìn Giám đốc"
            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-extrabold whitespace-nowrap cursor-pointer shrink-0 transition-colors"
          >
            <span>↩ Giám đốc</span>
          </button>
        )}
      </div>
    );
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
    void insertNhanSuDirect(newUser).then(() => {
      if (newUser.signatureUrl) {
        void saveUserSignatureDirect(newUser.id, newUser.signatureUrl);
      }
    });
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

  // Tự động làm mới đăng ký Web Push (Auto Re-subscribe) khi đăng nhập hoặc quay lại App trên điện thoại
  useEffect(() => {
    if (!currentUserId) return;
    void syncWebPushSubscription(currentUserId);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncWebPushSubscription(currentUserId);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentUserId]);

  const handleAdminUpdateUser = (
    userId: string,
    updates: {
      name: string;
      email?: string;
      phone: string;
      role: RoleId;
      subRoleLabel?: string;
      position: string;
      specialty: string;
      salary: number;
      personalTaxRate: number;
      zaloUserId?: string;
      zaloNotifyEnabled?: boolean;
    }
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = adminUpdateUserInfoInList(state.users, currentUser, userId, updates);
    if (!res.ok) return { ok: false, error: res.error };
    const updatedUser = res.users.find((u) => u.id === userId);
    if (updatedUser) {
      writeStaffZaloCacheEntry(
        updatedUser.id,
        updatedUser.zaloUserId ?? '',
        updatedUser.zaloNotifyEnabled !== false
      );
      void updateNhanSuDirect(updatedUser);
    }
    updateState((prev) => ({ ...prev, users: res.users }));
    return { ok: true };
  };

  const handleSaveOwnZalo = (zaloUserId: string, zaloNotifyEnabled: boolean) => {
    if (!currentUser) return;
    writeStaffZaloCacheEntry(currentUser.id, zaloUserId, zaloNotifyEnabled);
    const nextUser: UserAccount = {
      ...currentUser,
      zaloUserId: zaloUserId.trim() || undefined,
      zaloNotifyEnabled,
    };
    void updateNhanSuDirect(nextUser);
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((user) => (user.id === currentUser.id ? nextUser : user)),
    }));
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
    updateState((prev) => {
      const cleanedProjects = prev.projects.map((p) => {
        if (p.stage === 'COMPLETED' || p.handoverAccepted) return p;
        return sanitizeProjectTeamAndBonus(p, res.users).project;
      });
      return { ...prev, users: res.users, projects: cleanedProjects };
    });
    return { ok: true };
  };

  const handlePermanentDeleteArchivedUser = (
    userId: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = permanentlyDeleteArchivedUser(state.users, currentUser, userId);
    if (!res.ok) return { ok: false, error: res.error };
    void deleteNhanSuDirect(userId);
    updateState((prev) => ({
      ...prev,
      users: res.users,
      projects: prev.projects.map((p) => sanitizeProjectTeamAndBonus(p, res.users).project),
    }));
    return { ok: true };
  };

  const handlePermanentDeleteUser = (
    userId: string
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const res = permanentlyDeleteUserByAdmin(state.users, currentUser, userId);
    if (!res.ok) return { ok: false, error: res.error };
    void deleteNhanSuDirect(userId);
    updateState((prev) => ({
      ...prev,
      users: res.users,
      projects: prev.projects.map((p) => sanitizeProjectTeamAndBonus(p, res.users).project),
    }));
    return { ok: true };
  };

  const handleUpdateCompanyLogo = (logoUrl: string) => {
    updateState((prev) => ({
      ...prev,
      companyLogoUrl: logoUrl,
    }));
  };

  // Project Lifecycle Handlers
  const dispatchQuestLaunchNotifications = (proj: Project, triggerLabel: string) => {
    const invitedIds = Array.from(
      new Set(
        proj.questSlots.flatMap((slot) => slot.invitedUserIds ?? []).filter(Boolean)
      )
    );
    const openRoles = Array.from(
      new Set(
        proj.questSlots
          .filter((slot) => slot.claimedUserIds.length < slot.requiredCount)
          .map((slot) => slot.role)
      )
    );

    if (proj.directorId) {
      dispatchAppNotification({
        id: `n-gdda-${proj.id}-${Date.now()}`,
        title: `Nhiệm vụ Giám đốc dự án — ${proj.code}`,
        message: `${triggerLabel} Dự án "${proj.name}" (${formatVND(proj.contractValue)}) đã giao bạn phụ trách điều hành.`,
        type: 'info',
        targetRoles: ['PROJECT_DIRECTOR'],
        targetUserIds: [proj.directorId],
        projectId: proj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (proj.stage === 'WAITING_DIRECTOR_CLAIM') {
      dispatchAppNotification({
        id: `n-pool-${proj.id}-${Date.now()}`,
        title: `Mở Pool 48h Giám đốc dự án — ${proj.code}`,
        message: `Dự án "${proj.name}" (${formatVND(proj.contractValue)}) đang mở nhận quyền phụ trách trong 48 giờ.`,
        type: 'info',
        targetRoles: ['PROJECT_DIRECTOR'],
        projectId: proj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    if (invitedIds.length > 0 || openRoles.length > 0) {
      dispatchAppNotification({
        id: `n-quest-${proj.id}-${Date.now() + 1}`,
        title: `Nhiệm vụ dự án mới (Hạn nhận 24h) — ${proj.code}`,
        message: `${triggerLabel} Dự án "${proj.name}" đã mở Bảng nhận nhiệm vụ. Vui lòng vào xác nhận nhận việc trong 24 giờ.`,
        type: 'warning',
        targetRoles: openRoles.length > 0 ? openRoles : ['PM', 'SITE_SUPERVISOR', 'QS', 'PURCHASING', 'ACCOUNTANT'],
        targetUserIds: invitedIds.length > 0 ? invitedIds : undefined,
        projectId: proj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
  };

  const handleCreateProject = (
    newProj: Project,
    kt02ImportPayload?: Kt02ImportConfirmPayload
  ) => {
    const actor = currentUser ?? {
      id: newProj.createdById,
      name: 'Quản trị',
      role: 'SUPER_ADMIN' as RoleId,
    };
    const baseSyncedProj: Project = {
      ...newProj,
      kt02Entries: syncContractorsToKt02Entries(
        newProj.contractors,
        newProj.kt02Entries,
        actor
      ),
    };

    // PHẦN 4 (AI Training Auto-Apply): Nếu Chủ đầu tư / Tổng thầu đã có Bộ Mẫu Chuẩn chốt trong AI Training -> tự động gắn toàn bộ template & điền sẵn form các giai đoạn
    const matchedAiProfiles = findMatchingFinalizedAiTrainingProfiles(
      baseSyncedProj.client,
      baseSyncedProj.name
    );
    const matchedAiProfile = matchedAiProfiles[0];
    let syncedProj: Project = baseSyncedProj;
    if (matchedAiProfile) {
      const artifacts = buildProjectContractArtifactsFromAiTraining(
        matchedAiProfile,
        baseSyncedProj,
        actor.name
      );
      const existingCm = baseSyncedProj.contractManagement;
      const mergedTemplates = [
        ...(existingCm?.templates ?? []),
        ...artifacts.templates.filter(
          (t) => !(existingCm?.templates ?? []).some((e) => e.id === t.id || e.fileName === t.fileName)
        ),
      ];
      const mergedForms = [
        ...(existingCm?.stageForms ?? []),
        ...artifacts.stageForms.filter(
          (f) => !(existingCm?.stageForms ?? []).some((e) => e.id === f.id || e.title === f.title)
        ),
      ];
      syncedProj = {
        ...baseSyncedProj,
        contractManagement: {
          status: existingCm?.status ?? 'DRAFTING',
          ...(existingCm ?? {}),
          clientTaxCode: existingCm?.clientTaxCode || matchedAiProfile.partnerLegal?.taxCode,
          clientAddress: existingCm?.clientAddress || matchedAiProfile.partnerLegal?.address,
          clientRepresentative:
            existingCm?.clientRepresentative || matchedAiProfile.partnerLegal?.representative,
          clientBankAccount:
            existingCm?.clientBankAccount || matchedAiProfile.partnerLegal?.bankAccount,
          clientBankName: existingCm?.clientBankName || matchedAiProfile.partnerLegal?.bankName,
          partnerLegalSnapshot: existingCm?.partnerLegalSnapshot ?? matchedAiProfile.partnerLegal,
          templates: mergedTemplates,
          stageForms: mergedForms,
          appliedAiTrainingProfileId: matchedAiProfile.id,
          appliedAiTrainingProfileName: `${matchedAiProfile.partnerName} — ${matchedAiProfile.packageType}`,
          appliedAiTrainingAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          updatedByName: actor.name,
        },
      };
    }

    const nextDirectory =
      kt02ImportPayload && kt02ImportPayload.items.length > 0
        ? syncImportedKt02PartnersToDirectory(
            state.partnerDirectory ?? [],
            kt02ImportPayload.items,
            actor,
            syncedProj.code
          )
        : null;

    updateState((prev) => ({
      ...prev,
      projects: [syncedProj, ...prev.projects],
      ...(nextDirectory ? { partnerDirectory: nextDirectory } : {}),
    }));

    if (nextDirectory) {
      saveLocalPartnerDirectory(nextDirectory);
    }

    if (kt02ImportPayload) {
      void updateDuAnDirect(syncedProj);
      const selectedItems = kt02ImportPayload.items.filter(
        (it) => it.selected && it.contractTotal > 0
      );
      const paidCnt = selectedItems.filter(
        (it) => it.classification !== 'SITE_ADVANCE' && it.paymentStatus === 'PAID_100'
      ).length;
      const pendingPoCnt = selectedItems.filter(
        (it) => it.classification !== 'SITE_ADVANCE' && it.paymentStatus !== 'PAID_100'
      ).length;
      const advCnt = selectedItems.filter(
        (it) => it.classification === 'SITE_ADVANCE'
      ).length;
      const acctDelegated = isAccountantPoDelegated(syncedProj, state.users);
      const targetRoles: RoleId[] = acctDelegated
        ? ['ACCOUNTANT', 'PURCHASING', 'PM', 'SUPER_ADMIN']
        : ['PURCHASING', 'PM', 'SUPER_ADMIN', 'ACCOUNTANT'];
      const targetUserIds = Array.from(
        new Set(
          [
            syncedProj.leadPmId,
            ...state.users
              .filter(
                (u) =>
                  u.status === 'ACTIVE' &&
                  (u.role === 'SUPER_ADMIN' ||
                    u.role === 'PURCHASING' ||
                    (acctDelegated && u.role === 'ACCOUNTANT'))
              )
              .map((u) => u.id),
          ].filter((x): x is string => Boolean(x))
        )
      );
      const firstCreatedPo = (syncedProj.purchaseOrders ?? [])[0];
      dispatchAppNotification({
        id: `n-kt02-create-imp-${syncedProj.id}-${Date.now()}`,
        title: `Đã Import Form KT-02 khởi tạo dự án ${syncedProj.code}`,
        message: `${actor.name} vừa nạp dữ liệu KT-02 (${selectedItems.length} mục: ${paidCnt} ĐÃ TT, ${pendingPoCnt} PO cần lập hồ sơ, ${advCnt} tạm ứng chưa hoàn) cho dự án "${syncedProj.name}".${
          pendingPoCnt > 0
            ? ` ${acctDelegated ? 'Kế toán kiêm nhiệm PO' : 'Purchasing'} vui lòng kiểm tra Tab Đặt hàng (PO).`
            : ''
        }`,
        type: pendingPoCnt > 0 ? 'warning' : 'success',
        targetRoles,
        targetUserIds: targetUserIds.length > 0 ? targetUserIds : undefined,
        projectId: syncedProj.id,
        targetTab: pendingPoCnt > 0 ? 'purchaseOrders' : 'expenses',
        targetEntityId: firstCreatedPo?.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    if (syncedProj.stage === 'WAITING_DIRECTOR_APPROVAL') {
      dispatchAppNotification({
        id: `n-approve-${syncedProj.id}-${Date.now()}`,
        title: `Dự án "${syncedProj.name}" chờ Giám đốc phê duyệt`,
        message: `GĐDA đã tạo dự án mới (${formatVND(syncedProj.contractValue)}) và đề xuất danh sách nhân sự. Cần Giám đốc công ty duyệt kích hoạt.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN'],
        projectId: syncedProj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      dispatchQuestLaunchNotifications(syncedProj, 'Giám đốc công ty đã khởi tạo và kích hoạt ngay.');
      const waitingPurchContractors = (syncedProj.contractors ?? []).filter(
        (c) => c.status === 'Chờ Purchasing xử lý'
      );
      if (waitingPurchContractors.length > 0) {
        const summaryNames = waitingPurchContractors
          .map(
            (c) =>
              `${c.name} (${c.trade || 'Thầu phụ'}: ${formatVND(c.quotedAmount)} · ${formatContractorPaymentRequirement(c)})`
          )
          .join('; ');
        dispatchAppNotification({
          id: `n-ctr-purch-init-${syncedProj.id}-${Date.now()}`,
          title: `Có ${waitingPurchContractors.length} nhà thầu cần Purchasing lập PO / HĐ — ${syncedProj.code}`,
          message: `${currentUser?.name ?? 'Ban Giám đốc'} đã chỉ định nhà thầu dự án "${syncedProj.name}": ${summaryNames}.`,
          type: 'warning',
          targetRoles: ['PURCHASING', 'ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
          projectId: syncedProj.id,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
      if (syncedProj.allowPmManageSubcontractors) {
        const pmSlot = syncedProj.questSlots.find((s) => s.role === 'PM');
        const pmTargetIds = syncedProj.leadPmId
          ? [syncedProj.leadPmId]
          : pmSlot?.invitedUserIds && pmSlot.invitedUserIds.length > 0
          ? pmSlot.invitedUserIds
          : undefined;
        dispatchAppNotification({
          id: `n-pm-sub-create-${syncedProj.id}-${Date.now()}`,
          title: `Được giao quyền cập nhật nhà thầu — ${syncedProj.code}`,
          message: `${currentUser?.name ?? 'Ban Giám đốc'} đã bật quyền thêm, sửa, xóa danh sách nhà thầu dự kiến cho PM tại dự án "${syncedProj.name}".`,
          type: 'info',
          targetRoles: ['PM'],
          targetUserIds: pmTargetIds,
          projectId: syncedProj.id,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
    }

    setSelectedProjectId(null);
    setActiveGlobalPopup(null);
    setProjectInitialTab(getProjectTabStatus(syncedProj));
    setProjectTabNonce((n) => n + 1);
  };

  const handleImportKt02Excel = async (
    projectId: string,
    payload: Kt02ImportConfirmPayload
  ): Promise<{ ok: boolean; error?: string; message?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    if (!isProjectPastEndDate(target.endDate)) {
      return {
        ok: false,
        error:
          'Chỉ được phép Import Excel KT-02 cho các dự án đã qua ngày kết thúc (endDate < hôm nay).',
      };
    }

    const nowIso = new Date().toISOString();
    const { updatedProject, summary } = applyKt02ExcelImportToProject(
      target,
      payload.parseResult,
      payload.items,
      payload.options,
      currentUser,
      nowIso
    );

    const nextDirectory = syncImportedKt02PartnersToDirectory(
      state.partnerDirectory ?? [],
      payload.items,
      currentUser,
      updatedProject.code,
      nowIso
    );

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
      partnerDirectory: nextDirectory,
    }));
    saveLocalPartnerDirectory(nextDirectory);

    const dbRes = await updateDuAnDirect(updatedProject);
    if (!dbRes.ok) {
      return {
        ok: false,
        error:
          dbRes.error ||
          'Đã nạp dữ liệu cục bộ nhưng lỗi đồng bộ lên Supabase (du_an). Vui lòng thử lại.',
      };
    }

    const acctDelegated = isAccountantPoDelegated(updatedProject, state.users);
    const poHandlerTitle = acctDelegated ? 'Kế toán kiêm nhiệm PO' : 'Purchasing';
    const targetRoles: RoleId[] = acctDelegated
      ? ['ACCOUNTANT', 'PURCHASING', 'PM', 'SUPER_ADMIN']
      : ['PURCHASING', 'PM', 'SUPER_ADMIN', 'ACCOUNTANT'];
    const targetUserIds = Array.from(
      new Set(
        [
          updatedProject.leadPmId,
          updatedProject.directorId,
          ...state.users
            .filter(
              (u) =>
                u.status === 'ACTIVE' &&
                (u.role === 'SUPER_ADMIN' ||
                  u.role === 'PURCHASING' ||
                  (acctDelegated && u.role === 'ACCOUNTANT'))
            )
            .map((u) => u.id),
        ].filter((x): x is string => Boolean(x))
      )
    );

    dispatchAppNotification({
      id: `n-kt02-imp-${updatedProject.id}-${Date.now()}`,
      title:
        summary.pendingPoCount > 0
          ? `Import KT-02 tạo ${summary.pendingPoCount} PO cần xử lý — ${updatedProject.code}`
          : `Đã nạp ${summary.totalSelected} mục từ Form KT-02 — ${updatedProject.code}`,
      message: `${currentUser.name} đã Import File Excel "${payload.parseResult.fileName}" vào dự án "${updatedProject.name}": ${summary.paidCount} khoản ĐÃ TT, ${summary.pendingPoCount} khoản tạo PO mới (${poHandlerTitle}), ${summary.siteAdvanceCount} tạm ứng chưa hoàn ứng${
        summary.clientContractUpdated ? ', đã cập nhật HĐ CĐT' : ''
      }.`,
      type: summary.pendingPoCount > 0 ? 'warning' : 'success',
      targetRoles,
      targetUserIds: targetUserIds.length > 0 ? targetUserIds : undefined,
      projectId: updatedProject.id,
      targetTab: summary.pendingPoCount > 0 ? 'purchaseOrders' : 'expenses',
      targetEntityId: summary.createdPoIds[0] || summary.createdKt02Ids[0],
      createdAt: nowIso,
      read: false,
    });

    const cleanedTotal =
      summary.removedOldKt02Count +
      summary.removedOldPoCount +
      summary.removedOldAdvanceCount;
    const cleanedSuffix =
      cleanedTotal > 0
        ? ` · Đã tự dọn ${summary.removedOldKt02Count} dòng KT-02, ${summary.removedOldPoCount} PO, ${summary.removedOldAdvanceCount} tạm ứng import cũ để chống trùng`
        : '';
    const summaryMsg = `Đã nạp thành công ${summary.totalSelected} mục từ "${payload.parseResult.fileName}" (${summary.paidCount} ĐÃ TT · ${summary.pendingPoCount} PO mới tới ${poHandlerTitle} · ${summary.siteAdvanceCount} tạm ứng${cleanedSuffix}) và đồng bộ Supabase.`;
    return { ok: true, message: summaryMsg };
  };

  const handleApproveProjectByDirector = (projectId: string) => {
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const slots =
      target.questSlots.length > 0
        ? target.questSlots.map((s) => ({ ...s, openedAt: nowIso }))
        : (['PM', 'SITE_SUPERVISOR', 'QS', 'PURCHASING', 'ACCOUNTANT'] as RoleId[]).map(
            (r) => ({
              role: r,
              requiredCount: 1,
              claimedUserIds: [],
              openedAt: nowIso,
            })
          );
    const approvedProj: Project = {
      ...target,
      stage: 'OPEN_QUEST_BOARD',
      questSlots: slots,
    };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? approvedProj : p)),
    }));
    void updateDuAnDirect(approvedProj);
    dispatchQuestLaunchNotifications(
      approvedProj,
      'Giám đốc công ty đã phê duyệt dự án!'
    );
    const waitingPurchOnApprove = (approvedProj.contractors ?? []).filter(
      (c) => c.status === 'Chờ Purchasing xử lý'
    );
    if (waitingPurchOnApprove.length > 0) {
      const summaryNames = waitingPurchOnApprove
        .map(
          (c) =>
            `${c.name} (${c.trade || 'Thầu phụ'}: ${formatVND(c.quotedAmount)} · ${formatContractorPaymentRequirement(c)})`
        )
        .join('; ');
      dispatchAppNotification({
        id: `n-ctr-purch-approve-${approvedProj.id}-${Date.now()}`,
        title: `Có ${waitingPurchOnApprove.length} nhà thầu cần Purchasing lập PO / HĐ — ${approvedProj.code}`,
        message: `Dự án "${approvedProj.name}" đã được phê duyệt với nhà thầu chỉ định sẵn: ${summaryNames}.`,
        type: 'warning',
        targetRoles: ['PURCHASING', 'ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
        projectId: approvedProj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    if (approvedProj.pmSubcontractorAccessLocked !== true) {
      const pmSlot = approvedProj.questSlots.find((s) => s.role === 'PM');
      const pmTargetIds = approvedProj.leadPmId
        ? [approvedProj.leadPmId]
        : pmSlot?.invitedUserIds && pmSlot.invitedUserIds.length > 0
        ? pmSlot.invitedUserIds
        : undefined;
      dispatchAppNotification({
        id: `n-pm-sub-approve-${approvedProj.id}-${Date.now()}`,
        title: `Được giao quyền cập nhật nhà thầu — ${approvedProj.code}`,
        message: `Dự án "${approvedProj.name}" đã được duyệt kèm quyền thêm, sửa, xóa danh sách nhà thầu dự kiến cho PM phụ trách.`,
        type: 'info',
        targetRoles: ['PM'],
        targetUserIds: pmTargetIds,
        projectId: approvedProj.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target || !canDeleteProject(currentUser, target)) return;

    await deleteDuAnCascadeDirect(projectId);
    setState((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== projectId),
      acceptanceRecords: prev.acceptanceRecords.filter((r) => r.projectId !== projectId),
      materialRequisitions: prev.materialRequisitions.filter((r) => r.projectId !== projectId),
    }));
    if (selectedProjectId === projectId) {
      setSelectedProjectId(null);
      setActiveGlobalPopup(null);
    }
    if (editingProjectId === projectId) {
      setEditingProjectId(null);
    }
    dispatchAppNotification({
      id: `n-del-proj-${projectId}-${Date.now()}`,
      title: `Đã xóa vĩnh viễn dự án ${target.code}`,
      message: `${currentUser.name} đã xóa bỏ dự án "${target.name}" khỏi hệ thống và cơ sở dữ liệu.`,
      type: 'danger',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR'],
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleClaimProjectAsGdda = (projectId: string) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const defaultRoles: RoleId[] = [
      'PM',
      'SITE_SUPERVISOR',
      'ACCOUNTANT',
      'QS',
      'PURCHASING',
      'ADMIN',
    ];
    const resolved = resolveProjectBonusShares(target, state.users);
    const rebalanced = rebalanceBonusSharesOnMemberAdd(
      resolved.shares,
      resolved.reservePercent,
      { userId: currentUser.id, role: 'PROJECT_DIRECTOR' },
      { isDirectPM: false, newMemberName: currentUser.name }
    );
    const updatedProj: Project = {
      ...target,
      directorId: currentUser.id,
      teamMemberIds: Array.from(new Set([...target.teamMemberIds, currentUser.id])),
      stage: 'OPEN_QUEST_BOARD',
      questSlots:
        target.questSlots.length > 0
          ? target.questSlots
          : defaultRoles.map((r) => ({
              role: r,
              requiredCount: 1,
              claimedUserIds: [],
              openedAt: nowIso,
            })),
      customBonusShares: rebalanced.shares,
      customBonusReservePercent: rebalanced.reservePercent,
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'AUTO_MEMBER_ADDED',
          summary: rebalanced.summary,
          sharesSnapshot: rebalanced.shares,
          reservePercent: rebalanced.reservePercent,
        }),
      ],
    };
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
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

  const handleBypassGddaToDirectPm = (projectId: string) => {
    if (!currentUser || currentUser.role !== 'SUPER_ADMIN') return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const updatedProj = applyBypassGddaToDirectPm(target, currentUser.name, nowIso);
    void updateDuAnDirect(updatedProj);
    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    setProjectInitialTab('ACTIVE');
    dispatchAppNotification({
      id: `n-bypass-gdda-${projectId}-${Date.now()}`,
      title: `Chuyển Giao thẳng PM — ${updatedProj.code}`,
      message: `${currentUser.name} đã bỏ qua bước chờ GĐDA cho dự án "${updatedProj.name}" và chuyển thẳng sang Tab Đang thực hiện.`,
      type: 'info',
      projectId: updatedProj.id,
      targetTab: 'overview',
      targetRoles: ['SUPER_ADMIN', 'PM', 'ACCOUNTANT'],
      createdAt: nowIso,
      read: false,
    });
  };

  const handleAssignGddaOverride = (projectId: string, directorId: string) => {
    if (!directorId || !currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    const directorUser = state.users.find((u) => u.id === directorId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const defaultRoles: RoleId[] = ['PM', 'SITE_SUPERVISOR', 'QS', 'PURCHASING', 'ACCOUNTANT'];
    const resolved = resolveProjectBonusShares(target, state.users);
    const rebalanced = rebalanceBonusSharesOnMemberAdd(
      resolved.shares,
      resolved.reservePercent,
      { userId: directorId, role: 'PROJECT_DIRECTOR' },
      { isDirectPM: false, newMemberName: directorUser?.name ?? directorId }
    );
    const updatedProj: Project = {
      ...target,
      directorId,
      teamMemberIds: Array.from(new Set([...target.teamMemberIds, directorId])),
      stage: 'OPEN_QUEST_BOARD',
      questSlots:
        target.questSlots.length > 0
          ? target.questSlots
          : defaultRoles.map((r) => ({
              role: r,
              requiredCount: 1,
              claimedUserIds: [],
              openedAt: nowIso,
            })),
      customBonusShares: rebalanced.shares,
      customBonusReservePercent: rebalanced.reservePercent,
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'AUTO_MEMBER_ADDED',
          summary: rebalanced.summary,
          sharesSnapshot: rebalanced.shares,
          reservePercent: rebalanced.reservePercent,
        }),
      ],
    };
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
  };

  const assignUserToQuestSlot = (projectId: string, role: RoleId, userId: string) => {
    if (!userId || !currentUser) return;
    const rawTargetProj = state.projects.find((p) => p.id === projectId);
    if (!rawTargetProj) return;
    const targetProj = normalizeLegacyProject(rawTargetProj, state.users);

    // Self-claim by the user themselves vs direct assignment by Giám đốc/GĐDA/PM
    if (userId !== currentUser.id) {
      const directRes = applyDirectAssignQuestUser(targetProj, currentUser, role, userId);
      if (directRes.ok && directRes.project) {
        const targetStaff = state.users.find((u) => u.id === userId);
        let updatedProj = directRes.project;
        if (targetStaff) {
          const resolved = resolveProjectBonusShares(updatedProj, state.users);
          const rebalanced = rebalanceBonusSharesOnMemberAdd(
            resolved.shares,
            resolved.reservePercent,
            { userId: targetStaff.id, role: targetStaff.role },
            {
              isDirectPM: updatedProj.isDirectPM || !updatedProj.directorId,
              newMemberName: targetStaff.name,
            }
          );
          updatedProj = {
            ...updatedProj,
            customBonusShares: rebalanced.shares,
            customBonusReservePercent: rebalanced.reservePercent,
            bonusShareHistory: [
              ...(updatedProj.bonusShareHistory ?? []),
              createBonusShareHistoryEntry({
                actor: currentUser,
                action: 'AUTO_MEMBER_ADDED',
                summary: rebalanced.summary,
                sharesSnapshot: rebalanced.shares,
                reservePercent: rebalanced.reservePercent,
              }),
            ],
          };
        }
        void updateDuAnDirect(updatedProj);
        updateState((prev) => ({
          ...prev,
          projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
        }));
        dispatchAppNotification({
          id: `n-direct-assign-${projectId}-${role}-${Date.now()}`,
          title: `Gán chỉ định trực tiếp (${getRoleLabel(role)}) — ${updatedProj.code}`,
          message: `${currentUser.name} đã chỉ định ${targetStaff?.name ?? 'nhân sự'} đảm nhận vị trí ${getRoleLabel(role)} tại dự án "${updatedProj.name}" sau hạn 24h. Bảng chia thưởng đã tự động cân đối tổng 100%.`,
          type: 'warning',
          targetRoles: [role, 'SUPER_ADMIN'],
          targetUserIds: Array.from(new Set([userId, updatedProj.createdById])),
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
      return;
    }

    const claimingStaff = state.users.find((u) => u.id === userId);
    const updatedSlots = targetProj.questSlots.map((slot) => {
      if (slot.role !== role) return slot;
      if (slot.claimedUserIds.includes(userId) || slot.claimedUserIds.length >= slot.requiredCount) {
        return slot;
      }
      return {
        ...slot,
        claimedUserIds: [...slot.claimedUserIds, userId],
      };
    });
    const updatedTeam = Array.from(new Set([...targetProj.teamMemberIds, userId]));
    const nextLeadPm = role === 'PM' && !targetProj.leadPmId ? userId : targetProj.leadPmId;
    let nextProj: Project = {
      ...targetProj,
      questSlots: updatedSlots,
      teamMemberIds: updatedTeam,
      leadPmId: nextLeadPm,
    };

    if (claimingStaff) {
      const resolved = resolveProjectBonusShares(nextProj, state.users);
      const alreadyInShares = resolved.shares.some((s) => s.userId === claimingStaff.id);
      if (!alreadyInShares) {
        const rebalanced = rebalanceBonusSharesOnMemberAdd(
          resolved.shares,
          resolved.reservePercent,
          { userId: claimingStaff.id, role: claimingStaff.role },
          {
            isDirectPM: nextProj.isDirectPM || !nextProj.directorId,
            newMemberName: claimingStaff.name,
          }
        );
        nextProj = {
          ...nextProj,
          customBonusShares: rebalanced.shares,
          customBonusReservePercent: rebalanced.reservePercent,
          bonusShareHistory: [
            ...(nextProj.bonusShareHistory ?? []),
            createBonusShareHistoryEntry({
              actor: currentUser,
              action: 'AUTO_MEMBER_ADDED',
              summary: rebalanced.summary,
              sharesSnapshot: rebalanced.shares,
              reservePercent: rebalanced.reservePercent,
            }),
          ],
        };
      }
    }

    void updateDuAnDirect(nextProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? nextProj : p)),
    }));
    dispatchAppNotification({
      id: `n-quest-claim-${projectId}-${role}-${userId}-${Date.now()}`,
      title: `Nhận nhiệm vụ (${getRoleLabel(role)}) — ${nextProj.code}`,
      message: `${currentUser.name} đã xác nhận nhận vị trí ${getRoleLabel(role)} tại dự án "${nextProj.name}".`,
      type: 'success',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM'],
      targetUserIds: Array.from(
        new Set(
          [nextProj.createdById, nextProj.directorId, nextProj.leadPmId].filter(
            (id): id is string => Boolean(id)
          )
        )
      ),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleStartExecution = (projectId: string) => {
    const rawTarget = state.projects.find((p) => p.id === projectId);
    if (rawTarget) {
      const updatedProj = normalizeLegacyProject(
        { ...rawTarget, stage: 'IN_EXECUTION' },
        state.users
      );
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
    } else {
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? normalizeLegacyProject({ ...p, stage: 'IN_EXECUTION' }, prev.users)
            : p
        ),
      }));
    }
    setProjectInitialTab('ACTIVE');
  };

  const handleReplaceTeamRole = (
    projectId: string,
    role: 'PM' | 'SITE_SUPERVISOR',
    newUserId: string
  ) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    const incoming = state.users.find((u) => u.id === newUserId);
    if (!target || !incoming) return;

    const roleUserIds = new Set(
      state.users.filter((u) => u.role === role).map((u) => u.id)
    );
    const outgoingIds = target.teamMemberIds.filter((id) => roleUserIds.has(id));
    const filteredTeam = target.teamMemberIds.filter((id) => !roleUserIds.has(id));
    const nextTeam = Array.from(new Set([...filteredTeam, newUserId]));

    const resolved = resolveProjectBonusShares(target, state.users);
    const rebalanced = rebalanceBonusSharesOnMemberReplace(
      resolved.shares,
      resolved.reservePercent,
      outgoingIds,
      { userId: incoming.id, role: incoming.role },
      {
        isDirectPM: target.isDirectPM || !target.directorId,
        incomingMemberName: incoming.name,
      }
    );

    const changeSummary =
      role === 'PM'
        ? `Đổi PM phụ trách: ${incoming.name}`
        : `Đổi Giám sát công trường: ${incoming.name}`;
    const updatedProj: Project = {
      ...target,
      teamMemberIds: nextTeam,
      leadPmId: role === 'PM' ? newUserId : target.leadPmId,
      customBonusShares: rebalanced.shares,
      customBonusReservePercent: rebalanced.reservePercent,
      recentChangeSummary: changeSummary,
      recentChangeAt: new Date().toISOString(),
      recentChangeBy: currentUser.name,
      seenByUserIds: [currentUser.id],
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'AUTO_MEMBER_REPLACED',
          summary: rebalanced.summary,
          sharesSnapshot: rebalanced.shares,
          reservePercent: rebalanced.reservePercent,
        }),
      ],
    };

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    dispatchAppNotification({
      id: `n-role-change-${projectId}-${Date.now()}`,
      title: `Cập nhật nhân sự dự án — ${updatedProj.code}`,
      message: `${currentUser.name}: ${changeSummary}.`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR', 'ACCOUNTANT', 'PURCHASING'],
      targetUserIds: nextTeam,
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleUpdateProjectBonusShares = (
    projectId: string,
    shares: ProjectBonusShareItem[],
    reservePercent: number,
    reason: string
  ) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target || !canEditProjectBonusShares(currentUser, target)) return;

    const sanitizedInput = sanitizeBonusShareItems(shares, reservePercent, state.users);
    const validation = validateBonusSharesTotal(
      sanitizedInput.shares,
      sanitizedInput.reservePercent
    );
    if (!validation.isValid) return;

    const cleanShares = sanitizedInput.shares.map((s) => ({
      ...s,
      sharePercent: roundToTenth(s.sharePercent),
    }));
    const cleanReserve = roundToTenth(sanitizedInput.reservePercent);

    const updatedProj: Project = {
      ...target,
      customBonusShares: cleanShares,
      customBonusReservePercent: cleanReserve,
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'MANUAL_ADJUST',
          summary: `${currentUser.name} đã cập nhật tỷ lệ chia thưởng cho ${cleanShares.length} nhân sự${
            cleanReserve > 0 ? ` (+ ${cleanReserve}% Quỹ dự phòng)` : ''
          } — Tổng 100%.`,
          reason,
          sharesSnapshot: cleanShares,
          reservePercent: cleanReserve,
        }),
      ],
    };

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-bonus-shares-${projectId}-${Date.now()}`,
      title: `Cập nhật tỷ lệ chia thưởng — ${updatedProj.code}`,
      message: `${currentUser.name} đã điều chỉnh bảng phân bổ thưởng cá nhân tại dự án "${updatedProj.name}"${
        reason ? ` (${reason})` : ''
      }.`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR'],
      targetUserIds: Array.from(new Set([updatedProj.createdById, ...updatedProj.teamMemberIds])),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleAddTeamMember = (
    projectId: string,
    userId: string
  ): { ok: boolean; summary?: string } => {
    if (!currentUser) return { ok: false };
    const target = state.projects.find((p) => p.id === projectId);
    const member = state.users.find((u) => u.id === userId && u.status === 'ACTIVE');
    if (!target || !member) return { ok: false };

    const nextTeam = Array.from(new Set([...target.teamMemberIds, userId]));
    const nextLeadPm = member.role === 'PM' && !target.leadPmId ? userId : target.leadPmId;
    const resolved = resolveProjectBonusShares(target, state.users);
    const rebalanced = rebalanceBonusSharesOnMemberAdd(
      resolved.shares,
      resolved.reservePercent,
      { userId: member.id, role: member.role },
      {
        isDirectPM: target.isDirectPM || !target.directorId,
        newMemberName: member.name,
      }
    );

    const nextSlots = (target.questSlots ?? []).map((slot) => {
      if (slot.role !== member.role) return slot;
      if (slot.claimedUserIds.includes(userId)) return slot;
      const nextClaimed = [...slot.claimedUserIds, userId];
      return {
        ...slot,
        requiredCount: Math.max(slot.requiredCount, nextClaimed.length),
        claimedUserIds: nextClaimed,
      };
    });

    const updatedProj: Project = {
      ...target,
      teamMemberIds: nextTeam,
      leadPmId: nextLeadPm,
      questSlots: nextSlots,
      customBonusShares: rebalanced.shares,
      customBonusReservePercent: rebalanced.reservePercent,
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'AUTO_MEMBER_ADDED',
          summary: rebalanced.summary,
          sharesSnapshot: rebalanced.shares,
          reservePercent: rebalanced.reservePercent,
        }),
      ],
    };

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-team-add-${projectId}-${userId}-${Date.now()}`,
      title: `Bổ sung nhân sự & Đề xuất tỷ lệ thưởng — ${updatedProj.code}`,
      message: `${member.name} (${getRoleLabel(member.role)}) đã tham gia dự án "${updatedProj.name}". ${rebalanced.summary} Giám đốc/Người khởi tạo có thể điều chỉnh lại bất kỳ lúc nào.`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: Array.from(new Set([updatedProj.createdById, userId])),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true, summary: rebalanced.summary };
  };

  const handleRemoveTeamMember = (
    projectId: string,
    userId: string
  ): { ok: boolean; summary?: string } => {
    if (!currentUser) return { ok: false };
    const target = state.projects.find((p) => p.id === projectId);
    const member = state.users.find((u) => u.id === userId);
    if (!target || !member) return { ok: false };

    const nextTeam = target.teamMemberIds.filter((id) => id !== userId);
    const nextLeadPm =
      target.leadPmId === userId
        ? nextTeam.find((id) => state.users.find((u) => u.id === id)?.role === 'PM') ?? null
        : target.leadPmId;
    const nextQuestSlots = target.questSlots.map((slot) => ({
      ...slot,
      claimedUserIds: slot.claimedUserIds.filter((id) => id !== userId),
      invitedUserIds: slot.invitedUserIds?.filter((id) => id !== userId),
    }));

    const resolved = resolveProjectBonusShares(target, state.users);
    const rebalanced = rebalanceBonusSharesOnMemberRemove(
      resolved.shares,
      resolved.reservePercent,
      userId,
      { removedMemberName: member.name }
    );

    const updatedProj: Project = {
      ...target,
      teamMemberIds: nextTeam,
      leadPmId: nextLeadPm,
      questSlots: nextQuestSlots,
      customBonusShares: rebalanced.shares,
      customBonusReservePercent: rebalanced.reservePercent,
      bonusShareHistory: [
        ...(target.bonusShareHistory ?? []),
        createBonusShareHistoryEntry({
          actor: currentUser,
          action: 'AUTO_MEMBER_REMOVED',
          summary: rebalanced.summary,
          sharesSnapshot: rebalanced.shares,
          reservePercent: rebalanced.reservePercent,
        }),
      ],
    };

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-team-rem-${projectId}-${userId}-${Date.now()}`,
      title: `Gỡ nhân sự & Cân đối lại thưởng — ${updatedProj.code}`,
      message: `${rebalanced.summary} (Dự án "${updatedProj.name}").`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: [updatedProj.createdById],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true, summary: rebalanced.summary };
  };

  const handleRemoveAndHandoverMember = (
    projectId: string,
    payload: MemberHandoverRemovalPayload
  ): { ok: boolean; error?: string; summary?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyMemberRemovalAndHandover(
      target,
      state.users,
      state.acceptanceRecords,
      currentUser,
      payload
    );
    if (!res.ok || !res.project || !res.record) {
      return { ok: false, error: res.error ?? 'Không thể thực hiện bàn giao nhân sự.' };
    }

    const updatedProj = res.project;
    const record = res.record;
    const updatedAccMap = new Map(
      (res.updatedAcceptanceRecords ?? []).map((rec) => [rec.id, rec])
    );

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      acceptanceRecords:
        updatedAccMap.size > 0
          ? prev.acceptanceRecords.map((rec) => updatedAccMap.get(rec.id) ?? rec)
          : prev.acceptanceRecords,
    }));

    const notifyUserIds = Array.from(
      new Set(
        [
          record.replacementUserId,
          updatedProj.leadPmId,
          updatedProj.directorId,
          updatedProj.createdById,
        ].filter((id): id is string => Boolean(id))
      )
    );

    const workloadSummary = [
      record.transferredTaskCount > 0
        ? `${record.transferredTaskCount} hạng mục tiến độ`
        : null,
      record.transferredWarrantyCount > 0
        ? `${record.transferredWarrantyCount} sự cố bảo hành`
        : null,
      record.transferredAcceptanceCount > 0
        ? `${record.transferredAcceptanceCount} hồ sơ nghiệm thu`
        : null,
    ]
      .filter(Boolean)
      .join(', ');

    const settlementText =
      record.decision === 'KEEP_BY_PROGRESS'
        ? `Chốt thưởng bàn giao tại mốc ${record.projectProgressAtRemoval}% tiến độ: ${formatVND(record.lockedBonusAmount)}`
        : 'Chuyển giá trị thưởng bàn giao về 0 ₫ (100% quỹ chia đội ngũ hiện tại)';

    dispatchAppNotification({
      id: `n-member-handover-${projectId}-${record.id}`,
      title: `Bàn giao nhân sự dự án ${updatedProj.code}: ${record.outgoingUserName} → ${record.replacementUserName}`,
      message: `${currentUser.name} đã loại bỏ ${record.outgoingUserName} (${record.reasonDetail}) và chuyển giao sang ${record.replacementUserName}${
        workloadSummary ? ` (${workloadSummary})` : ''
      }. ${settlementText}.${record.handoverNote ? ` Ghi chú: ${record.handoverNote}` : ''}`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: notifyUserIds,
      projectId,
      createdAt: record.removedAt,
      read: false,
    });

    return { ok: true, summary: res.summary };
  };

  const handleUpdateDepartedBonusDecision = (
    projectId: string,
    handoverRecordId: string,
    decision: DepartedBonusDecision,
    note?: string
  ): { ok: boolean; error?: string; summary?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa đăng nhập.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyUpdateDepartedMemberBonusDecision(
      target,
      state.users,
      currentUser,
      handoverRecordId,
      decision,
      note
    );
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error ?? 'Không thể cập nhật thưởng bàn giao.' };
    }

    const updatedProj = res.project;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-departed-bonus-${projectId}-${handoverRecordId}-${Date.now()}`,
      title: `Cập nhật chốt thưởng bàn giao — ${updatedProj.code}`,
      message: res.summary ?? `Đã cập nhật phương án chốt thưởng cho dự án "${updatedProj.name}".`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: Array.from(
        new Set(
          [updatedProj.createdById, updatedProj.directorId, updatedProj.leadPmId].filter(
            (id): id is string => Boolean(id)
          )
        )
      ),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true, summary: res.summary };
  };

  const autoLockPartnersOnProjectSettled = (projectId: string) => {
    const nowIso = new Date().toISOString();
    const lockRes = lockPartnersForSettledProject(state.users, projectId, nowIso);
    if (lockRes.lockedUsers.length === 0) return;
    lockRes.lockedUsers.forEach((u) => {
      void updateNhanSuDirect(u);
    });
    updateState((prev) => {
      const nextLock = lockPartnersForSettledProject(prev.users, projectId, nowIso);
      return {
        ...prev,
        users: nextLock.users,
      };
    });
    const proj = state.projects.find((p) => p.id === projectId);
    dispatchAppNotification(
      {
        id: `n-partner-autolock-${projectId}-${Date.now()}`,
        title: `Đã tự động khóa ${lockRes.lockedUsers.length} tài khoản Đối tác — ${proj?.code ?? projectId}`,
        message: `Dự án ${proj?.name ?? ''} đã hoàn tất bàn giao/quyết toán. Hệ thống đã tự động khóa tài khoản khách/đối tác (Giám đốc/GĐDA có thể mở chế độ Bảo hành khi cần).`,
        type: 'info',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR'],
        projectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );
  };

  const handleCompleteProjectHandover = (
    projectId: string,
    options?: { exceptionReason?: string; bypassedConditions?: string[] }
  ) => {
    if (!currentUser || currentUser.role !== 'SUPER_ADMIN') {
      return;
    }
    const todayStr = localDateIso();
    const nowIso = new Date().toISOString();
    const existing = state.projects.find((p) => p.id === projectId);
    if (!existing) return;

    const audit = evaluateProjectClosureReadiness(existing);
    const exceptionReason = options?.exceptionReason?.trim();
    if (!audit.allPassed && !exceptionReason) {
      return;
    }

    const actor = { id: currentUser.id, name: currentUser.name };
    const closureException = exceptionReason
      ? {
          approvedById: currentUser.id,
          approvedByName: currentUser.name,
          approvedAt: nowIso,
          reason: exceptionReason,
          bypassedConditions:
            options?.bypassedConditions && options.bypassedConditions.length > 0
              ? options.bypassedConditions
              : audit.failedConditionTitles,
        }
      : undefined;

    // Đóng & xác nhận hoàn thành dự án CHỈ cập nhật trạng thái hoàn thành/bàn giao
    // và tự động cập nhật mốc ngày dự kiến Quyết toán (= ngày hoàn thành + 15 ngày hoặc offset HĐ nếu chưa nhập tay),
    // TUYỆT ĐỐI không tự tính nhảy, nhân thêm VAT hay ghi đè Giá trị Quyết toán / Phát sinh.
    // Ngày hoàn thành dùng để tính phạt: ưu tiên ngày đã chốt, rồi ngày kết thúc thực tế của hạng mục.
    // Không lấy ngày bấm đóng dự án nếu hạng mục đã có ngày kết thúc thực tế.
    const effectiveCompletedDate =
      existing.completedDate || latestActualTaskEnd(existing) || todayStr;
    const existingTerms = existing.clientPaymentTerms;
    const hasManualSettlementDate = Boolean(
      existingTerms?.manualExpectedDateOverrides?.SETTLEMENT
    );
    const hasFixedContractSettlementDate = Boolean(
      existingTerms?.contractPaymentScheduleDates?.settlement?.fixedDate
    );
    const settlementOffsetDays =
      existingTerms?.contractPaymentScheduleDates?.settlement?.offsetDays ?? 15;
    const autoSettlementDateAfterCompletion = (() => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(effectiveCompletedDate);
      if (!m) return undefined;
      const dt = new Date(
        Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) +
          settlementOffsetDays * 24 * 60 * 60 * 1000
      );
      return dt.toISOString().slice(0, 10);
    })();
    const nextClientPaymentTerms =
      !hasManualSettlementDate && !hasFixedContractSettlementDate && autoSettlementDateAfterCompletion
        ? {
            ...(existingTerms ?? {
              advance1Percent: 30,
              payment2Percent: 40,
              warrantyMode: 'CASH_RETENTION' as const,
            }),
            expectedSettlementDate: autoSettlementDateAfterCompletion,
          }
        : existingTerms;

    const completedBase: Project = {
      ...existing,
      stage: 'COMPLETED',
      handoverAccepted: true,
      completedDate: effectiveCompletedDate,
      clientPaymentTerms: nextClientPaymentTerms,
      contractVariations: existing.contractVariations,
      ...(closureException ? { closureException } : {}),
    };
    const compiledSettlement = buildProjectBonusSettlement(
      completedBase,
      state.users,
      actor,
      nowIso
    );
    const updatedProject: Project = {
      ...completedBase,
      bonusSettlement: compiledSettlement,
    };
    void updateDuAnDirect(updatedProject);

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-bonus-settle-${existing.id}-${Date.now()}`,
        title: `Đã đóng dự án & công bố Quỹ thưởng ${existing.code}`,
        message: `${actor.name} đã Đóng & Chốt Quyết Toán dự án ${existing.name}${
          closureException ? ` (Ngoại lệ: ${closureException.reason})` : ''
        }. Bảng Chiết Tính Minh Bạch Quỹ Thưởng Tổng đã mở khóa cho nhóm dự án và Bảng Quyết Toán Chi Thưởng (${compiledSettlement.rows.length} nhân sự · Tổng thực chi ${formatVND(compiledSettlement.totalNetPayable)}) đã gửi Kế toán.`,
        type: 'warning',
        projectId: existing.id,
        targetTab: 'handover',
        targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'QS'],
        createdAt: nowIso,
        read: false,
      },
      state.users
    );
    autoLockPartnersOnProjectSettled(projectId);
  };

  const handleConfirmBonusPaid = async (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !canConfirmBonusSettlementPayout(currentUser)) {
      return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền xác nhận đã chi thưởng.' };
    }
    const existing = state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    const baseSettlement = resolveBonusSettlementForDisplay(existing, state.users);
    if (baseSettlement.status === 'PAID') {
      return { ok: false, error: 'Dự án này đã được xác nhận chi thưởng trước đó.' };
    }
    const nowIso = new Date().toISOString();
    const paidSettlement = applyConfirmBonusSettlementPaid(
      baseSettlement,
      { id: currentUser.id, name: currentUser.name },
      payload,
      nowIso
    );
    const updatedProject: Project = {
      ...existing,
      bonusSettlement: paidSettlement,
    };
    void updateDuAnDirect(updatedProject);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    dispatchAppNotification(
      {
        id: `n-bonus-paid-${existing.id}-${Date.now()}`,
        title: `Đã chi thưởng dự án ${existing.code}`,
        message: `${currentUser.name} đã xác nhận giải ngân quỹ thưởng dự án ${existing.name} (${formatVND(paidSettlement.totalNetPayable)}${payload.voucherNumber ? ` · Chứng từ: ${payload.voucherNumber}` : ''}).`,
        type: 'success',
        projectId: existing.id,
        targetTab: 'handover',
        targetRoles: ['SUPER_ADMIN'],
        createdAt: nowIso,
        read: false,
      },
      state.users
    );
    return { ok: true };
  };

  const handleRecalculateBonusSettlement = async (
    projectId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !canConfirmBonusSettlementPayout(currentUser)) {
      return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền cập nhật số liệu quyết toán thưởng.' };
    }
    const existing =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    const refreshed = buildProjectBonusSettlement(
      existing,
      state.users,
      { id: currentUser.id, name: currentUser.name },
      existing.bonusSettlement?.generatedAt || new Date().toISOString()
    );
    const updatedProject: Project = {
      ...existing,
      bonusSettlement: refreshed,
    };
    latestProjectsByIdRef.current[projectId] = updatedProject;
    const dbRes = await updateDuAnDirect(updatedProject);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu số liệu quyết toán lên Supabase.' };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    return { ok: true };
  };

  const handleSyncAllBonusSettlementsToSupabase = async (): Promise<{
    ok: boolean;
    syncedCount?: number;
    error?: string;
  }> => {
    if (!currentUser || !canConfirmBonusSettlementPayout(currentUser)) {
      return {
        ok: false,
        error: 'Chỉ Giám đốc (SUPER_ADMIN) hoặc Kế toán mới có quyền đồng bộ quyết toán lên Supabase.',
      };
    }
    const { updatedProjects, changedProjects } = syncSettledProjectsBonusSettlements(
      state.projects,
      state.users,
      { id: currentUser.id, name: currentUser.name }
    );
    if (changedProjects.length === 0) {
      return { ok: true, syncedCount: 0 };
    }
    const dbResults = await Promise.all(
      changedProjects.map((proj) => updateDuAnDirect(proj))
    );
    const failed = dbResults.find((r) => !r.ok);
    updateState((prev) => {
      const updatedById = new Map(updatedProjects.map((p) => [p.id, p]));
      return {
        ...prev,
        projects: prev.projects.map((p) => updatedById.get(p.id) ?? p),
      };
    });
    if (failed) {
      return {
        ok: false,
        error: failed.error || 'Một số dự án chưa thể lưu lên Supabase. Vui lòng thử lại.',
      };
    }
    return { ok: true, syncedCount: changedProjects.length };
  };

  const handleUpdateRevenueBonusConfig = async (
    projectId: string,
    config: ProjectRevenueBonusConfig
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || currentUser.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền cấu hình thưởng theo % Doanh thu.',
      };
    }
    const existing = state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    if (existing.bonusSettlement?.status === 'PAID') {
      return {
        ok: false,
        error: 'Dự án đã xác nhận Đã chi thưởng, không thể thay đổi cơ chế thưởng.',
      };
    }
    const normalizedConfig: ProjectRevenueBonusConfig = {
      enabled: Boolean(config.enabled),
      percent: Math.min(100, Math.max(0, Math.round((Number(config.percent) || 0) * 100) / 100)),
      basis: config.basis === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT',
      vatRatePercent:
        typeof config.vatRatePercent === 'number' && Number.isFinite(config.vatRatePercent)
          ? Math.min(100, Math.max(0, Math.round(config.vatRatePercent * 10) / 10))
          : 10,
      updatedById: currentUser.id,
      updatedByName: currentUser.name,
      updatedAt: new Date().toISOString(),
    };
    const nextBase: Project = {
      ...existing,
      revenueBonusConfig: normalizedConfig,
    };
    const nextSettlement = existing.bonusSettlement
      ? buildProjectBonusSettlement(
          nextBase,
          state.users,
          { id: currentUser.id, name: currentUser.name },
          existing.bonusSettlement.generatedAt || new Date().toISOString()
        )
      : undefined;
    const updatedProject: Project = {
      ...nextBase,
      ...(nextSettlement ? { bonusSettlement: nextSettlement } : {}),
    };
    void updateDuAnDirect(updatedProject);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    return { ok: true };
  };

  const handleUpdateProjectBonusConfig = async (
    projectId: string,
    patch: {
      bonusPoolRate?: number;
      profitThresholdPercent?: number;
      excessProfitTeamSharePercent?: number;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || currentUser.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền cấu hình Quỹ thưởng & Ngưỡng lợi nhuận.',
      };
    }
    const existing =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    const clampPct = (val: number) =>
      Math.min(100, Math.max(0, Math.round(val * 100) / 100));

    const nextBase: Project = {
      ...existing,
      ...(typeof patch.bonusPoolRate === 'number' && Number.isFinite(patch.bonusPoolRate)
        ? { bonusPoolRate: clampPct(patch.bonusPoolRate) }
        : {}),
      ...(typeof patch.profitThresholdPercent === 'number' &&
      Number.isFinite(patch.profitThresholdPercent)
        ? { profitThresholdPercent: clampPct(patch.profitThresholdPercent) }
        : {}),
      ...(typeof patch.excessProfitTeamSharePercent === 'number' &&
      Number.isFinite(patch.excessProfitTeamSharePercent)
        ? { excessProfitTeamSharePercent: clampPct(patch.excessProfitTeamSharePercent) }
        : {}),
    };
    const nextSettlement = existing.bonusSettlement
      ? buildProjectBonusSettlement(
          nextBase,
          state.users,
          { id: currentUser.id, name: currentUser.name },
          existing.bonusSettlement.generatedAt || new Date().toISOString()
        )
      : undefined;
    const updatedProject: Project = {
      ...nextBase,
      ...(nextSettlement ? { bonusSettlement: nextSettlement } : {}),
    };
    const dbRes = await updateDuAnDirect(updatedProject);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu cấu hình quỹ thưởng lên Supabase.' };
    }
    latestProjectsByIdRef.current[projectId] = updatedProject;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    return { ok: true };
  };

  const handleUpdateBonusMemberBank = async (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !canConfirmBonusSettlementPayout(currentUser)) {
      return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền cập nhật số tài khoản nhận thưởng.' };
    }
    const existing = state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    const cleanAcc = bankAccountNumber.trim();
    const cleanBank = bankName.trim();
    const baseSettlement = resolveBonusSettlementForDisplay(existing, state.users);
    const nextSettlement: Project['bonusSettlement'] = {
      ...baseSettlement,
      rows: baseSettlement.rows.map((r) =>
        r.slotKey === slotKey
          ? { ...r, bankAccountNumber: cleanAcc, bankName: cleanBank }
          : r
      ),
    };
    const updatedProject: Project = {
      ...existing,
      bonusSettlement: nextSettlement,
    };
    void updateDuAnDirect(updatedProject);
    if (userId) {
      void saveUserBankInfoDirect(userId, cleanAcc, cleanBank);
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
      users: userId
        ? prev.users.map((u) =>
            u.id === userId
              ? { ...u, bankAccountNumber: cleanAcc, bankName: cleanBank }
              : u
          )
        : prev.users,
    }));
    return { ok: true };
  };

  const handleUpdateBonusMemberTncn = async (
    projectId: string,
    slotKey: string,
    tncnPercent: number
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !canConfirmBonusSettlementPayout(currentUser)) {
      return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền điều chỉnh % thuế TNCN.' };
    }
    const existing = state.projects.find((p) => p.id === projectId);
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy dự án.' };
    }
    const baseSettlement = resolveBonusSettlementForDisplay(existing, state.users);
    if (baseSettlement.status === 'PAID') {
      return { ok: false, error: 'Bảng quyết toán đã chi thưởng, không thể sửa % thuế TNCN.' };
    }
    const nextSettlement = applyUpdateBonusMemberTncn(baseSettlement, slotKey, tncnPercent);
    const updatedProject: Project = {
      ...existing,
      bonusSettlement: nextSettlement,
    };
    void updateDuAnDirect(updatedProject);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    return { ok: true };
  };

  const handleUpdateProjectInfo = async (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ): Promise<{ ok: boolean; error?: string }> => {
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

    const canChangeSettlement =
      currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT';
    const safeUpdates: ProjectInfoBudgetUpdate = canChangeSettlement
      ? updates
      : {
          ...updates,
          actualSettlementValue: target.clientPaymentTerms?.actualSettlementValue,
          settlementAddendumNumber: target.clientPaymentTerms?.settlementAddendumNumber,
          settlementDeductions: undefined,
          clientPaymentTerms: updates.clientPaymentTerms
            ? {
                ...updates.clientPaymentTerms,
                actualOriginalContractValue:
                  target.clientPaymentTerms?.actualOriginalContractValue,
                settlementAddenda: target.clientPaymentTerms?.settlementAddenda,
                settlementDiscountAmount:
                  target.clientPaymentTerms?.settlementDiscountAmount,
                manualSettlementOverride:
                  target.clientPaymentTerms?.manualSettlementOverride,
                actualSettlementValue: target.clientPaymentTerms?.actualSettlementValue,
                settlementAddendumNumber:
                  target.clientPaymentTerms?.settlementAddendumNumber,
              }
            : undefined,
        };

    const rawUpdated = applyProjectInfoBudgetUpdate(target, safeUpdates);
    const changeSummary = buildProjectChangeSummary(target, rawUpdated);
    const isLeadershipEditor =
      currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'PROJECT_DIRECTOR';
    const datesChanged =
      Boolean(rawUpdated.startDate && rawUpdated.endDate) &&
      (rawUpdated.startDate !== target.startDate || rawUpdated.endDate !== target.endDate);
    const nowIso = new Date().toISOString();

    let nextScheduleTasks = rawUpdated.scheduleTasks;
    let nextPreliminarySchedule = rawUpdated.preliminarySchedule;
    let nextSampleHeader = rawUpdated.sampleHeader;

    if (datesChanged && isLeadershipEditor) {
      const oldStartDay = parseIsoDateToUtcDay(target.startDate);
      const newStartDay = parseIsoDateToUtcDay(rawUpdated.startDate);
      const deltaDays =
        oldStartDay !== null && newStartDay !== null ? newStartDay - oldStartDay : 0;

      nextScheduleTasks = shiftScheduleTasksForNewWindow(
        rawUpdated.scheduleTasks,
        target.startDate,
        target.endDate,
        rawUpdated.startDate,
        rawUpdated.endDate
      );
      nextPreliminarySchedule = shiftPreliminaryScheduleForNewWindow(
        rawUpdated.preliminarySchedule,
        target.startDate,
        target.endDate,
        rawUpdated.startDate,
        rawUpdated.endDate,
        { actorName: currentUser.name }
      );

      const scheduleChangeAlert: ScheduleChangeAlertPayload = {
        id: `sca-${projectId}-${Date.now()}`,
        oldStartDate: target.startDate,
        newStartDate: rawUpdated.startDate,
        oldEndDate: target.endDate,
        newEndDate: rawUpdated.endDate,
        deltaDays,
        shiftedTasksCount: nextScheduleTasks.length,
        updatedBy: currentUser.name,
        updatedById: currentUser.id,
        updatedAt: nowIso,
        acknowledgedBy: [],
      };
      nextSampleHeader = withProjectScheduleChangeAlert(rawUpdated, scheduleChangeAlert);
    }

    const effectiveChangeSummary =
      datesChanged && isLeadershipEditor
        ? `🚨 THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ: ${formatDateVN(rawUpdated.startDate)} – ${formatDateVN(rawUpdated.endDate)}`
        : changeSummary;

    const updatedProject: Project = {
      ...rawUpdated,
      scheduleTasks: nextScheduleTasks,
      preliminarySchedule: nextPreliminarySchedule,
      sampleHeader: nextSampleHeader,
      ...(effectiveChangeSummary
        ? {
            recentChangeSummary: effectiveChangeSummary,
            recentChangeAt: nowIso,
            recentChangeBy: currentUser.name,
            seenByUserIds: [currentUser.id],
          }
        : {}),
      kt02Entries: syncContractorsToKt02Entries(
        rawUpdated.contractors,
        rawUpdated.kt02Entries,
        currentUser
      ),
    };
    const dbRes = await updateDuAnDirect(updatedProject);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu thay đổi dự án lên Supabase.' };
    }

    if (updates.clientPaymentTerms) {
      for (const key of Array.from(autoGuaranteeAlertedIdsRef.current)) {
        if (key.startsWith(`${projectId}:`)) {
          autoGuaranteeAlertedIdsRef.current.delete(key);
        }
      }
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProject : p)),
    }));
    dispatchAppNotification({
      id: `n-edit-proj-${projectId}-${Date.now()}`,
      title:
        datesChanged && isLeadershipEditor
          ? `🚨 THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ — ${updatedProject.code}`
          : `Cập nhật thông số & dự toán — ${updatedProject.code}`,
      message:
        datesChanged && isLeadershipEditor
          ? `${currentUser.name} đã điều chỉnh tiến độ từ ${formatDateVN(target.startDate)} – ${formatDateVN(target.endDate)} sang ${formatDateVN(updatedProject.startDate)} – ${formatDateVN(updatedProject.endDate)}. Toàn bộ bảng tiến độ đã tự động tịnh tiến — PM/Giám sát cần mở dự án xác nhận.`
          : `${currentUser.name} đã cập nhật thông số hợp đồng & dự toán ban đầu (${formatVND(updatedProject.contractValue)}).`,
      type: datesChanged && isLeadershipEditor ? 'warning' : 'info',
      targetRoles:
        datesChanged && isLeadershipEditor
          ? ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR', 'ACCOUNTANT', 'PURCHASING', 'QS']
          : ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT', 'QS'],
      targetUserIds:
        datesChanged && isLeadershipEditor
          ? Array.from(
              new Set(
                [updatedProject.leadPmId, ...(updatedProject.teamMemberIds ?? [])].filter(
                  (id): id is string => Boolean(id)
                )
              )
            )
          : undefined,
      projectId,
      createdAt: nowIso,
      read: false,
    });

    return { ok: true };
  };

  // Helper: Reconcile 4 subcontractor milestones & emit live notifications to PM / GĐDA / Super Admin
  const reconcileAndNotifyContractorMilestones = (
    prevProject: Project,
    nextProject: Project
  ): Project => {
    const res = reconcileProjectContractorMilestones(prevProject, nextProject);
    if (res.newlyCompletedEvents.length > 0) {
      const targetUserIds = Array.from(
        new Set(
          [
            nextProject.leadPmId,
            nextProject.createdById,
            nextProject.directorId,
          ].filter((id): id is string => Boolean(id))
        )
      );
      for (const ev of res.newlyCompletedEvents) {
        dispatchAppNotification({
          id: `n-ctr-ms-${ev.contractor.id}-${ev.milestoneKey}-${Date.now()}`,
          title: `Cập nhật nhà thầu (${ev.milestoneLabel}) — ${nextProject.code}`,
          message: `Nhà thầu "${ev.contractor.name}" (${ev.contractor.trade || 'Thầu phụ'}) đã hoàn thành mốc: ${ev.milestoneLabel}.`,
          type: 'success',
          targetRoles: ['PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
          targetUserIds: targetUserIds.length > 0 ? targetUserIds : undefined,
          projectId: nextProject.id,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
    }
    return res.project;
  };

  // Contractor Table & Purchasing Handover Handlers
  const handleSaveContractors = (
    projectId: string,
    contractors: ProjectContractor[]
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };
    const res = applyUpdateProjectContractors(target, currentUser, contractors);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error || 'Không thể lưu danh sách nhà thầu.' };
    }

    const syncedProj: Project = {
      ...res.project,
      kt02Entries: syncContractorsToKt02Entries(
        res.project.contractors,
        res.project.kt02Entries,
        currentUser
      ),
    };
    void updateDuAnDirect(syncedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? syncedProj : p)),
    }));

    const auditLogs = [
      ...(res.newAuditLogs ?? []),
      ...(res.deletedArchiveLogs ?? []),
    ];
    if (auditLogs.length > 0) {
      const summary = auditLogs
        .slice(0, 3)
        .map((l) => `${l.contractorName}: ${l.changesSummary}`)
        .join(' | ');
      dispatchAppNotification({
        id: `n-ctr-audit-${projectId}-${Date.now()}`,
        title: `Điều chỉnh danh sách nhà thầu đã chuyển Purchasing — ${syncedProj.code}`,
        message: `${currentUser.name} đã cập nhật/thay đổi thông tin nhà thầu: ${summary}.`,
        type: 'warning',
        targetRoles: ['PURCHASING', 'ACCOUNTANT', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleSendContractorsToAccountant = (
    projectId: string,
    contractors: ProjectContractor[]
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const saveRes = applyUpdateProjectContractors(target, currentUser, contractors);
    if (!saveRes.ok || !saveRes.project) {
      return { ok: false, error: saveRes.error || 'Không thể lưu danh sách nhà thầu.' };
    }
    const sendRes = applySendContractorsToPurchasing(saveRes.project, currentUser);
    if (!sendRes.ok || !sendRes.project) {
      return {
        ok: false,
        error: sendRes.error || 'Vui lòng điền đủ thông tin nhà thầu trước khi gửi.',
      };
    }

    const syncedProj: Project = {
      ...sendRes.project,
      kt02Entries: syncContractorsToKt02Entries(
        sendRes.project.contractors,
        sendRes.project.kt02Entries,
        currentUser
      ),
    };
    void updateDuAnDirect(syncedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? syncedProj : p)),
    }));

    const sentList = sendRes.sentContractors ?? [];
    if (sentList.length > 0) {
      const summaryNames = sentList
        .map(
          (c) =>
            `${c.name} (${c.trade || 'Thầu phụ'}: ${formatVND(c.quotedAmount)} · LH: ${c.contactPerson || '—'} ${c.contactPhone || ''} · ${formatContractorPaymentRequirement(c)})`
        )
        .join('; ');
      dispatchAppNotification({
        id: `n-ctr-purch-${projectId}-${Date.now()}`,
        title: `Chuyển ${sentList.length} nhà thầu sang Purchasing lập PO / HĐ — ${syncedProj.code}`,
        message: `${currentUser.name} gửi yêu cầu xử lý nhà thầu dự án "${syncedProj.name}": ${summaryNames}.`,
        type: 'warning',
        targetRoles: ['PURCHASING', 'ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleApproveSingleContractorToPurchasing = async (
    projectId: string,
    contractorId: string,
    patch?: Partial<ProjectContractor>
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const approveRes = applyApproveSingleContractorToPurchasing(
      target,
      currentUser,
      contractorId,
      patch
    );
    if (!approveRes.ok || !approveRes.project) {
      return {
        ok: false,
        error: approveRes.error || 'Không thể duyệt & chuyển nhà thầu sang Purchasing.',
      };
    }

    const syncedProj: Project = {
      ...approveRes.project,
      kt02Entries: syncContractorsToKt02Entries(
        approveRes.project.contractors,
        approveRes.project.kt02Entries,
        currentUser,
        undefined,
        approveRes.project.purchaseOrders
      ),
    };

    const dbRes = await updateDuAnDirect(syncedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể lưu trạng thái duyệt nhà thầu lên Supabase.',
      };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? syncedProj : p)),
    }));

    const approvedCtr = (approveRes.sentContractors ?? [])[0];
    if (approvedCtr) {
      const acctDelegated = isAccountantPoDelegated(syncedProj, state.users);
      const purchasingIds = state.users
        .filter(
          (u) =>
            u.status === 'ACTIVE' &&
            (u.role === 'PURCHASING' || (acctDelegated && u.role === 'ACCOUNTANT'))
        )
        .map((u) => u.id);

      dispatchAppNotification({
        id: `n-ctr-approve-purch-${contractorId}-${Date.now()}`,
        title: `🚀 Đã duyệt nhà thầu chuyển Purchasing lập PO — ${syncedProj.code}`,
        message: `${currentUser.name} đã chốt & chuyển nhà thầu "${approvedCtr.name}" (${
          approvedCtr.trade || 'Thầu phụ'
        } · Giá chốt: ${formatVND(approvedCtr.quotedAmount)} · ${formatContractorPaymentRequirement(
          approvedCtr
        )}${
          approvedCtr.contactPerson || approvedCtr.contactPhone
            ? ` · LH: ${approvedCtr.contactPerson || ''} ${approvedCtr.contactPhone || ''}`.trimEnd()
            : ''
        }) sang Purchasing để tạo Đơn đặt hàng (PO).`,
        type: 'warning',
        targetRoles: acctDelegated
          ? ['PURCHASING', 'ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR']
          : ['PURCHASING', 'SUPER_ADMIN', 'PROJECT_DIRECTOR', 'ACCOUNTANT'],
        targetUserIds: purchasingIds.length > 0 ? purchasingIds : undefined,
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: approvedCtr.id,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true };
  };

  const handleAccountantConfirmContractor = (projectId: string, contractorId: string) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    const res = applyAccountantConfirmContractorContract(target, currentUser, contractorId);
    if (!res.ok || !res.project) return;
    const updatedProj = res.project;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    const confirmed = (updatedProj.contractors ?? []).find((c) => c.id === contractorId);
    dispatchAppNotification({
      id: `n-ctr-ok-${contractorId}-${Date.now()}`,
      title: `Kế toán đã lập HĐ & Tạm ứng — ${updatedProj.code}`,
      message: `${currentUser.name} đã xác nhận hoàn tất hợp đồng & tạm ứng cho nhà thầu ${confirmed?.name ?? ''}.`,
      type: 'success',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM'],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleToggleAllowPmSubcontractors = (projectId: string, allow: boolean) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;

    const res = applyToggleAllowPmManageSubcontractors(target, currentUser, allow);
    if (!res.ok || !res.project) return;

    const updatedProj = res.project;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const pmSlot = updatedProj.questSlots.find((s) => s.role === 'PM');
    const pmTargetIds = updatedProj.leadPmId
      ? [updatedProj.leadPmId]
      : pmSlot?.invitedUserIds && pmSlot.invitedUserIds.length > 0
      ? pmSlot.invitedUserIds
      : undefined;

    if (allow) {
      dispatchAppNotification({
        id: `n-pm-sub-grant-${projectId}-${Date.now()}`,
        title: `Được giao quyền cập nhật nhà thầu — ${updatedProj.code}`,
        message: `${currentUser.name} đã giao quyền thêm, sửa, xóa danh sách nhà thầu dự kiến cho bạn tại dự án "${updatedProj.name}".`,
        type: 'info',
        targetRoles: ['PM'],
        targetUserIds: pmTargetIds,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      dispatchAppNotification({
        id: `n-pm-sub-revoke-${projectId}-${Date.now()}`,
        title: `Thu hồi quyền cập nhật nhà thầu — ${updatedProj.code}`,
        message: `${currentUser.name} đã thu hồi quyền cập nhật danh sách nhà thầu dự kiến của PM tại dự án "${updatedProj.name}".`,
        type: 'warning',
        targetRoles: ['PM'],
        targetUserIds: pmTargetIds,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
  };

  const handleToggleAccountantPoDelegation = (projectId: string, allow: boolean) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target || !canToggleAccountantPoDelegation(currentUser, target)) return;

    const updatedProj: Project = {
      ...target,
      allowAccountantPoDelegation: Boolean(allow),
    };
    void updateDuAnDirect(updatedProj);
    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const accountantIds = state.users
      .filter((u) => u.status === 'ACTIVE' && u.role === 'ACCOUNTANT')
      .map((u) => u.id);

    dispatchAppNotification({
      id: `n-acct-po-deleg-${projectId}-${Date.now()}`,
      title: allow
        ? `Ủy quyền Kế toán kiêm nhiệm lập PO — ${updatedProj.code}`
        : `Tắt ủy quyền Kế toán kiêm nhiệm lập PO — ${updatedProj.code}`,
      message: allow
        ? `${currentUser.name} đã bật ủy quyền cho Kế toán kiêm nhiệm lập/sửa PO, Hợp đồng, ĐNTT & yêu cầu BỔ SUNG tại dự án "${updatedProj.name}".`
        : `${currentUser.name} đã tắt chế độ ủy quyền thủ công Kế toán kiêm nhiệm lập PO tại dự án "${updatedProj.name}".`,
      type: allow ? 'info' : 'warning',
      targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PURCHASING'],
      targetUserIds: accountantIds.length > 0 ? accountantIds : undefined,
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleCloseProjectQuest = (projectId: string) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target || !canCloseProjectQuest(currentUser, target)) return;

    const nowIso = new Date().toISOString();
    const updatedProj: Project = {
      ...target,
      isQuestClosed: true,
      questClosedAt: nowIso,
      questClosedBy: currentUser.name,
      stage: target.stage === 'OPEN_QUEST_BOARD' ? 'IN_EXECUTION' : target.stage,
    };
    void updateDuAnDirect(updatedProj);
    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-quest-closed-${projectId}-${Date.now()}`,
      title: `Đã đóng nhận nhiệm vụ — ${updatedProj.code}`,
      message: `${currentUser.name} đã đóng trạng thái "Đang chờ nhận nhiệm vụ" (bỏ qua vị trí trống) cho dự án "${updatedProj.name}". Dự án chuyển hoàn toàn sang Đang thực hiện.`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT'],
      targetUserIds: [updatedProj.createdById, updatedProj.leadPmId ?? ''].filter(Boolean),
      projectId,
      createdAt: nowIso,
      read: false,
    });
  };

  // Form KT-02 Cost & Debt Handlers
  const persistKt02Entries = async (
    project: Project,
    nextEntries: NonNullable<Project['kt02Entries']>
  ): Promise<{ ok: boolean; error?: string; updatedProject?: Project }> => {
    const baseNext: Project = {
      ...project,
      kt02Entries: nextEntries,
    };
    const updatedProject = reconcileAndNotifyContractorMilestones(project, baseNext);
    const dbRes = await updateDuAnDirect(updatedProject);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === project.id ? updatedProject : p)),
    }));
    return { ok: true, updatedProject };
  };

  const handleKt02FieldRequest = async (
    projectId: string,
    payload: FieldPaymentRequestPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = createFieldKt02Request(project.kt02Entries ?? [], currentUser, payload);
    if (!res.ok || !res.entries || !res.entry) {
      return { ok: false, error: res.error };
    }
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    dispatchAppNotification({
      id: `n-kt02-req-${res.entry.id}`,
      title: `Yêu cầu mới cần Purchasing lập PO & HĐ — ${project.code}`,
      message: `${currentUser.name} (${getRoleShortLabel(currentUser.role)}) báo mục "${res.entry.vendorName} — ${res.entry.workScope}" (${formatVND(res.entry.preTaxAmount)})${res.entry.hasAdvance ? `, đề xuất tạm ứng ${res.entry.advancePercent}%` : ''}. Trạng thái KT-02: Chờ Purchasing lập PO & HĐ.`,
      type: 'warning',
      targetRoles: ['PURCHASING', 'PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
      targetUserIds: Array.from(
        new Set(
          [
            project.createdById,
            project.directorId ?? '',
            project.leadPmId ?? '',
          ].filter(Boolean)
        )
      ),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleKt02AccountantUpsert = async (
    projectId: string,
    payload: AccountantUpsertKt02Payload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantUpsertKt02Entry(project.kt02Entries ?? [], currentUser, payload);
    if (!res.ok || !res.entries || !res.entry) {
      return { ok: false, error: res.error };
    }
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    if (payload.id && res.entry.hasEditWarning) {
      dispatchAppNotification({
        id: `n-kt02-edit-${res.entry.id}-${Date.now()}`,
        title: `Cảnh báo chỉnh sửa Form KT-02 — ${project.code}`,
        message: `Kế toán ${currentUser.name} vừa điều chỉnh số liệu dòng "${res.entry.vendorName}". Hệ thống đã gắn tam giác cảnh báo vàng chờ kiểm tra.`,
        type: 'warning',
        targetRoles: project.isDirectPM ? ['SUPER_ADMIN'] : ['PROJECT_DIRECTOR', 'SUPER_ADMIN'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleKt02AccountantDelete = async (
    projectId: string,
    entryId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantDeleteKt02Entry(project.kt02Entries ?? [], currentUser, entryId);
    if (!res.ok || !res.entries) return { ok: false, error: res.error };
    return persistKt02Entries(project, res.entries);
  };

  const handleKt02AddInstallment = async (
    projectId: string,
    entryId: string,
    payload: {
      label?: string;
      amount: number;
      date: string;
      note?: string;
      fromBankReceipt?: boolean;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantAddKt02Installment(
      project.kt02Entries ?? [],
      currentUser,
      entryId,
      payload,
      undefined,
      project
    );
    if (!res.ok || !res.entries) return { ok: false, error: res.error };
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    const updatedEntry = res.entries.find((e) => e.id === entryId);
    if (updatedEntry) {
      const m = computeKt02RowMetrics(updatedEntry);
      const targetTotal = Math.max(0, m.effectiveBaseline);
      const paidTotal = Math.max(0, m.paidTotal);
      const pct = m.paidPercent;
      const stageLabel =
        targetTotal > 0 && paidTotal + 1 < targetTotal
          ? `Đã tạm ứng ${pct}%`
          : 'Đã thanh toán';
      dispatchAppNotification({
        id: `n-kt02-paid-${entryId}-${Date.now()}`,
        title: `${stageLabel} (${formatVND(payload.amount)}) — ${project.code}`,
        message: `Kế toán ${currentUser.name} xác nhận đã chuyển tiền ${formatVND(payload.amount)} cho "${updatedEntry.vendorName}" (${updatedEntry.workScope}). Lũy kế chi: ${formatVND(paidTotal)}/${formatVND(targetTotal)}.`,
        type: 'success',
        targetRoles: [
          'SUPER_ADMIN',
          'PROJECT_DIRECTOR',
          'PM',
          'SITE_SUPERVISOR',
          'PURCHASING',
        ],
        targetUserIds: Array.from(
          new Set(
            [
              project.createdById,
              project.directorId ?? '',
              project.leadPmId ?? '',
              ...(project.teamMemberIds ?? []),
            ].filter(Boolean)
          )
        ),
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return saved;
  };

  const handleKt02RemoveInstallment = async (
    projectId: string,
    entryId: string,
    installmentId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantRemoveKt02Installment(
      project.kt02Entries ?? [],
      currentUser,
      entryId,
      installmentId
    );
    if (!res.ok || !res.entries) return { ok: false, error: res.error };
    return persistKt02Entries(project, res.entries);
  };

  const handleKt02SubmitForApproval = async (
    projectId: string,
    entryId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantSubmitKt02ForApproval(project.kt02Entries ?? [], currentUser, entryId);
    if (!res.ok || !res.entries || !res.entry) return { ok: false, error: res.error };
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    const targetRoles: RoleId[] =
      project.isDirectPM || !project.directorId
        ? ['SUPER_ADMIN']
        : ['PROJECT_DIRECTOR', 'SUPER_ADMIN'];
    dispatchAppNotification({
      id: `n-kt02-submit-${entryId}-${Date.now()}`,
      title: `Chờ duyệt chi Form KT-02 — ${project.code}`,
      message: `Kế toán ${currentUser.name} đã gửi yêu cầu duyệt chi cho "${res.entry.vendorName}" tới ${getKt02ApproverRoleLabel(project)}.`,
      type: 'warning',
      targetRoles,
      targetUserIds:
        !project.isDirectPM && project.directorId ? [project.directorId] : undefined,
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleKt02SettleEntry = async (
    projectId: string,
    entryId: string,
    settledAmount: number
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantSettleKt02Entry(
      project.kt02Entries ?? [],
      currentUser,
      entryId,
      settledAmount
    );
    if (!res.ok || !res.entries || !res.entry) return { ok: false, error: res.error };
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    dispatchAppNotification({
      id: `n-kt02-settle-${entryId}-${Date.now()}`,
      title: `Đã chốt Quyết toán Form KT-02 — ${project.code}`,
      message: `Kế toán ${currentUser.name} đã chốt giá trị quyết toán "${res.entry.vendorName}": ${formatVND(settledAmount)}.`,
      type: 'success',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT'],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleKt02LeaderApprove = async (
    projectId: string,
    entryId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = leaderApproveKt02Entry(
      project.kt02Entries ?? [],
      currentUser,
      project,
      entryId
    );
    if (!res.ok || !res.entries || !res.entry) return { ok: false, error: res.error };
    const saved = await persistKt02Entries(project, res.entries);
    if (!saved.ok) return saved;

    dispatchAppNotification({
      id: `n-kt02-approved-${entryId}-${Date.now()}`,
      title: `Đã duyệt chi / điều chỉnh KT-02 — ${project.code}`,
      message: `${currentUser.name} đã phê duyệt dòng công nợ "${res.entry.vendorName}" và tắt cảnh báo chỉnh sửa.`,
      type: 'success',
      targetRoles: ['ACCOUNTANT', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleSoftDeleteKt02Entry = async (
    projectId: string,
    entryId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = softDeleteKt02Entry(project, entryId, reason, currentUser, state.users);
    if (!res.ok || !res.updatedProject) {
      return { ok: false, error: res.error };
    }

    const reconciledProject = reconcileAndNotifyContractorMilestones(
      project,
      res.updatedProject
    );
    const dbRes = await updateDuAnDirect(reconciledProject);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? reconciledProject : p
      ),
    }));

    if (res.notification) {
      dispatchAppNotification(res.notification);
    }
    return { ok: true };
  };

  const handleTransferKt02Entry = async (
    sourceProjectId: string,
    targetProjectId: string,
    entryId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const sourceProject = state.projects.find((p) => p.id === sourceProjectId);
    const targetProject = state.projects.find((p) => p.id === targetProjectId);
    if (!sourceProject || !targetProject) {
      return { ok: false, error: 'Không tìm thấy dự án gốc hoặc dự án đích.' };
    }

    const res = transferKt02EntryToProject(
      sourceProject,
      targetProject,
      entryId,
      reason,
      currentUser,
      state.users
    );
    if (!res.ok || !res.updatedSourceProject || !res.updatedTargetProject) {
      return { ok: false, error: res.error };
    }

    const reconciledSource = reconcileAndNotifyContractorMilestones(
      sourceProject,
      res.updatedSourceProject
    );
    const reconciledTarget = reconcileAndNotifyContractorMilestones(
      targetProject,
      res.updatedTargetProject
    );

    const dbSourceRes = await updateDuAnDirect(reconciledSource);
    if (!dbSourceRes.ok) return { ok: false, error: dbSourceRes.error };

    const dbTargetRes = await updateDuAnDirect(reconciledTarget);
    if (!dbTargetRes.ok) return { ok: false, error: dbTargetRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id === sourceProjectId) return reconciledSource;
        if (p.id === targetProjectId) return reconciledTarget;
        return p;
      }),
    }));

    if (res.notification) {
      dispatchAppNotification(res.notification);
    }
    if (res.targetBudgetAlertNotification) {
      dispatchAppNotification(res.targetBudgetAlertNotification);
    }
    return { ok: true };
  };

  const handleSoftDeleteOtherExpense = async (
    projectId: string,
    expenseId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = softDeleteOtherExpense(project, expenseId, reason, currentUser, state.users);
    if (!res.ok || !res.updatedProject || !res.deletedExpense) {
      return { ok: false, error: res.error };
    }

    const dbExpRes = await upsertChiPhiExpenseDirect(projectId, res.deletedExpense);
    if (!dbExpRes.ok) return { ok: false, error: dbExpRes.error };

    const dbProjRes = await updateDuAnDirect(res.updatedProject);
    if (!dbProjRes.ok) return { ok: false, error: dbProjRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? res.updatedProject! : p
      ),
    }));

    if (res.notification) {
      dispatchAppNotification(res.notification);
    }
    return { ok: true };
  };

  const handleTransferOtherExpense = async (
    sourceProjectId: string,
    targetProjectId: string,
    expenseId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const sourceProject = state.projects.find((p) => p.id === sourceProjectId);
    const targetProject = state.projects.find((p) => p.id === targetProjectId);
    if (!sourceProject || !targetProject) {
      return { ok: false, error: 'Không tìm thấy dự án gốc hoặc dự án đích.' };
    }

    const res = transferOtherExpenseToProject(
      sourceProject,
      targetProject,
      expenseId,
      reason,
      currentUser,
      state.users
    );
    if (
      !res.ok ||
      !res.updatedSourceProject ||
      !res.updatedTargetProject ||
      !res.sourceExpense ||
      !res.targetExpense
    ) {
      return { ok: false, error: res.error };
    }

    const dbSrcExpRes = await upsertChiPhiExpenseDirect(
      sourceProjectId,
      res.sourceExpense
    );
    if (!dbSrcExpRes.ok) return { ok: false, error: dbSrcExpRes.error };

    const dbDstExpRes = await upsertChiPhiExpenseDirect(
      targetProjectId,
      res.targetExpense
    );
    if (!dbDstExpRes.ok) return { ok: false, error: dbDstExpRes.error };

    const dbSrcProjRes = await updateDuAnDirect(res.updatedSourceProject);
    if (!dbSrcProjRes.ok) return { ok: false, error: dbSrcProjRes.error };

    const dbDstProjRes = await updateDuAnDirect(res.updatedTargetProject);
    if (!dbDstProjRes.ok) return { ok: false, error: dbDstProjRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id === sourceProjectId) return res.updatedSourceProject!;
        if (p.id === targetProjectId) return res.updatedTargetProject!;
        return p;
      }),
    }));

    if (res.notification) {
      dispatchAppNotification(res.notification);
    }
    if (res.targetBudgetAlertNotification) {
      dispatchAppNotification(res.targetBudgetAlertNotification);
    }
    return { ok: true };
  };

  // Centralized Partner Directory Handlers (RBAC: PURCHASING & SUPER_ADMIN edit; SUPER_ADMIN clears yellow)
  const handleUpsertDirectoryPartner = (input: DirectoryPartnerInput) => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const res = upsertDirectoryPartner(state.partnerDirectory ?? [], currentUser, input);
    if (!res.ok) return res;
    saveLocalPartnerDirectory(res.nextList);
    updateState((prev) => ({
      ...prev,
      partnerDirectory: res.nextList,
    }));
    return { ok: true, partner: res.partner };
  };

  const handleDeleteDirectoryPartner = (partnerId: string) => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const res = deleteDirectoryPartner(state.partnerDirectory ?? [], currentUser, partnerId);
    if (!res.ok) return res;
    saveLocalPartnerDirectory(res.nextList);
    updateState((prev) => ({
      ...prev,
      partnerDirectory: res.nextList,
    }));
    return { ok: true };
  };

  const handleClearPartnerHighlights = (partnerId: string, fieldKey?: string) => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const res = clearDirectoryPartnerHighlights(
      state.partnerDirectory ?? [],
      currentUser,
      partnerId,
      fieldKey
    );
    if (!res.ok) return res;
    saveLocalPartnerDirectory(res.nextList);
    updateState((prev) => ({
      ...prev,
      partnerDirectory: res.nextList,
    }));
    return { ok: true };
  };

  const handleRescanPartnerDirectory = (): number => {
    const currentList = state.partnerDirectory ?? [];
    const merged = extractPartnersFromProjects(state.projects, currentList);
    const added = Math.max(0, merged.length - currentList.length);
    saveLocalPartnerDirectory(merged);
    updateState((prev) => ({
      ...prev,
      partnerDirectory: merged,
    }));
    return added;
  };

  // Purchase Order & Linked Contract Handlers (PO / HĐTC / HĐGKTG)
  const handleUpsertPurchaseOrder = async (
    projectId: string,
    payload: UpsertPurchaseOrderPayload
  ): Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const canFullPo =
      currentUser.role === 'SUPER_ADMIN' || canManagePurchaseOrders(currentUser, project);
    const canSupLimitedPo = canCreateSupervisorLimitedPo(currentUser, project);
    const isSmartDraftProposal =
      !payload.id && payload.proposalOrigin === 'DRAFT_FROM_PROPOSAL';
    const canSubmitSmartProposal =
      isSmartDraftProposal && canCreateFieldPoProposal(currentUser, project);
    if (!canFullPo && !canSupLimitedPo && !canSubmitSmartProposal) {
      return {
        ok: false,
        error: 'Bạn không có quyền lập hoặc chỉnh sửa Đơn đặt hàng (PO) trong dự án này.',
      };
    }
    if (
      !canFullPo &&
      !canSubmitSmartProposal &&
      canSupLimitedPo &&
      payload.partnerType === 'SUBCONTRACTOR'
    ) {
      return {
        ok: false,
        error:
          'Giám sát chỉ được tạo PO cho Tổ thợ (Nhân công) hoặc Vật tư ngoài (Nhà cung cấp), không được lập PO Nhà thầu phụ.',
      };
    }
    if (payload.id) {
      const existingPo = (project.purchaseOrders ?? []).find((p) => p.id === payload.id);
      if (existingPo?.directorApproval && currentUser.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          error: 'Đơn đặt hàng (PO) đã được Giám đốc phê duyệt (APPROVED) và đã khóa chỉnh sửa.',
        };
      }
    }

    const res = upsertPurchaseOrder(project.purchaseOrders ?? [], currentUser, {
      ...payload,
      projectCode: payload.projectCode || project.code,
    });
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const kt02Sync = syncPurchaseOrderToKt02(
      res.purchaseOrder,
      project.kt02Entries ?? [],
      currentUser,
      undefined,
      project.paymentRequests ?? [],
      res.purchaseOrders
    );
    let syncedPo: PurchaseOrder = {
      ...res.purchaseOrder,
      linkedKt02EntryId: kt02Sync.entryId,
    };

    // PM / GĐDA duyệt 1 lần duy nhất ngay ở bước khởi tạo đề xuất đầu vào
    if (
      !payload.id &&
      payload.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
      (currentUser.role === 'PM' || currentUser.role === 'PROJECT_DIRECTOR')
    ) {
      syncedPo = {
        ...syncedPo,
        pmApproval: syncedPo.pmApproval ?? buildSignatureStamp(currentUser),
      };
    }

    let nextFieldProposals = project.fieldPoProposals ?? [];
    let linkedProposalCreatorId: string | undefined;
    if (payload.linkedFieldProposalId) {
      const targetProp = nextFieldProposals.find(
        (p) => p.id === payload.linkedFieldProposalId
      );
      nextFieldProposals = markFieldPoProposalLinkedToPo(
        nextFieldProposals,
        payload.linkedFieldProposalId,
        syncedPo
      );
      if (targetProp) {
        linkedProposalCreatorId = targetProp.createdById;
        if (!syncedPo.pmApproval && (targetProp.pmApproved || targetProp.pmReviewedById)) {
          const resolvedPm = resolveAutoPmApprovalStamp(
            { ...project, fieldPoProposals: nextFieldProposals },
            syncedPo,
            state.users
          );
          if (resolvedPm) {
            syncedPo = { ...syncedPo, pmApproval: resolvedPm };
          }
        }
      }
    }

    const nextPos = res.purchaseOrders.map((po) =>
      po.id === syncedPo.id ? syncedPo : po
    );

    const syncedDntt = syncPaymentRequestsWithPurchaseOrders(
      {
        ...project,
        purchaseOrders: nextPos,
      },
      currentUser
    );

    const nextPaymentRequests = syncedPo.pmApproval
      ? syncedDntt.paymentRequests.map((pr) =>
          pr.poId === syncedPo.id && !pr.technicalApproval
            ? { ...pr, technicalApproval: syncedPo.pmApproval }
            : pr
        )
      : syncedDntt.paymentRequests;

    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: syncedDntt.purchaseOrders,
      paymentRequests: nextPaymentRequests,
      kt02Entries: kt02Sync.entries,
      fieldPoProposals: nextFieldProposals,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    const finalSavedPo =
      syncedDntt.purchaseOrders.find((po) => po.id === syncedPo.id) ?? syncedPo;

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => {
      const nextDirectory = syncPartnerFromPurchaseOrder(
        prev.partnerDirectory ?? [],
        currentUser,
        finalSavedPo,
        project.code || project.name
      );
      saveLocalPartnerDirectory(nextDirectory);
      return {
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
        partnerDirectory: nextDirectory,
      };
    });

    const poDisplay = formatPoDisplayNumber(finalSavedPo.poNumber, finalSavedPo.revision);
    if ((res.changedFields?.length ?? 0) > 0) {
      const diffSummary = res
        .changedFields!.slice(0, 4)
        .map((c) => `${c.fieldLabel}: "${c.oldValue}" → "${c.newValue}"`)
        .join('; ');
      dispatchAppNotification({
        id: `n-po-edit-${syncedPo.id}-${Date.now()}`,
        title: res.bumpedRevision
          ? `Điều chỉnh thông tin Đối tác PO (${poDisplay}) — ${project.code}`
          : `Chỉnh sửa PO sau Hoàn thành (${poDisplay}) — ${project.code}`,
        message: `${currentUser.name} đã cập nhật PO "${syncedPo.partnerName}": ${diffSummary}${(res.changedFields?.length ?? 0) > 4 ? ` (+${res.changedFields!.length - 4} mục khác)` : ''}.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT'],
        targetUserIds: [project.createdById].filter(Boolean),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: syncedPo.id,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (!payload.id) {
      const acctDelegated = isAccountantPoDelegated(updatedProj, state.users);
      const isDirectorCreatedDraft = currentUser.role === 'SUPER_ADMIN';
      const activeAccountantIds = acctDelegated
        ? state.users
            .filter((u) => u.status === 'ACTIVE' && u.role === 'ACCOUNTANT')
            .map((u) => u.id)
        : [];
      dispatchAppNotification({
        id: `n-po-new-${syncedPo.id}`,
        title: isDirectorCreatedDraft
          ? `Chờ Purchasing & Kế toán kiểm tra ký xác nhận PO ${poDisplay} — ${project.code}`
          : acctDelegated
          ? `Đề xuất / PO mới ${poDisplay} (Chuyển Kế toán kiêm nhiệm) — ${project.code}`
          : `Đơn đặt hàng (PO) mới ${poDisplay} — ${project.code}`,
        message: isDirectorCreatedDraft
          ? `Giám đốc (${currentUser.name}) đã tạo bản nháp PO cho "${syncedPo.partnerName}" (${syncedPo.workScope}). Chờ Purchasing & Kế toán kiểm tra ký xác nhận (ô 1 → ô 2 → ô 3).`
          : `${currentUser.name} vừa gửi đề xuất/lập PO cho "${syncedPo.partnerName}" (${syncedPo.workScope})${
              syncedPo.isPaidFromAdvance
                ? ' · Đã chi bằng nguồn Tạm ứng (KHÔNG lập ĐNTT).'
                : acctDelegated
                ? ' · Chuyển thẳng Kế toán kiêm nhiệm lập PO & ĐNTT.'
                : ' · Đã đồng bộ sang KT-02.'
            }`,
        type: isDirectorCreatedDraft ? 'danger' : 'info',
        targetRoles: isDirectorCreatedDraft
          ? ['PURCHASING', 'ACCOUNTANT', 'PROJECT_DIRECTOR']
          : ['SUPER_ADMIN', 'ACCOUNTANT', 'PROJECT_DIRECTOR', 'PURCHASING'],
        targetUserIds: Array.from(
          new Set(
            [project.createdById, linkedProposalCreatorId ?? '', ...activeAccountantIds].filter(
              Boolean
            )
          )
        ),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: syncedPo.id,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true, purchaseOrder: finalSavedPo };
  };

  const handleRequestPoMissingInfo = async (
    projectId: string,
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canManagePurchaseOrders(currentUser, project)) {
      return { ok: false, error: 'Bạn không có quyền yêu cầu bổ sung thông tin PO.' };
    }
    const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!targetPo) return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
    if (fields.length === 0) {
      return { ok: false, error: 'Vui lòng chọn ít nhất 1 mục cần bổ sung.' };
    }

    const nowIso = new Date().toISOString();
    const cleanedNote = note.trim();
    const uniqueFields = Array.from(new Set(fields));
    const updatedPo: PurchaseOrder = {
      ...targetPo,
      proposalStatus: 'NEEDS_SUPPLEMENT',
      missingFields: uniqueFields,
      supplementNote: cleanedNote,
      supplementRequestedBy: currentUser.name,
      supplementRequestedById: currentUser.id,
      supplementRequestedAt: nowIso,
      supplementResolvedAt: undefined,
      supplementResolvedByName: undefined,
      missingInfoRequest: {
        fields: uniqueFields,
        note: cleanedNote,
        requestedById: currentUser.id,
        requestedByName: currentUser.name,
        requestedAt: nowIso,
      },
      updatedAt: nowIso,
    };
    const nextPos = (project.purchaseOrders ?? []).map((p) =>
      p.id === poId ? updatedPo : p
    );
    const updatedProj: Project = { ...project, purchaseOrders: nextPos };

    // Lưu đồng bộ trực tiếp xuống bảng `du_an` trên Supabase ngay lập tức
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    // Phân tuyến rạch ròi theo loại đối tác:
    // - SUBCONTRACTOR: CHỈ gửi tới PM phụ trách chính (leadPmId) + người tạo nếu là GĐDA/Giám đốc; TUYỆT ĐỐI KHÔNG gửi Giám sát.
    // - LABOR / SUPPLIER: gửi tới người trực tiếp tạo đề xuất (Giám sát/PM) + PM phụ trách chính (leadPmId).
    const recipients = resolvePoSupplementRecipients(updatedProj, updatedPo, state.users);
    const summary = uniqueFields.map((f) => getMissingInfoLabel(f)).join(', ');
    dispatchAppNotification({
      id: `n-po-missing-${poId}-${Date.now()}`,
      title: `Purchasing yêu cầu bổ sung: ${targetPo.partnerName} — ${project.code}`,
      message: `Purchasing yêu cầu bổ sung thông tin cho ${targetPo.partnerName} tại dự án ${project.name} (${uniqueFields.length} mục: ${summary})${cleanedNote ? `. Ghi chú: "${cleanedNote}"` : ''}.`,
      type: 'warning',
      targetRoles: recipients.targetRoles,
      targetUserIds: recipients.targetUserIds.length > 0 ? recipients.targetUserIds : undefined,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: nowIso,
      read: false,
    });

    return { ok: true };
  };

  const handleSubmitPoSupplement = async (
    projectId: string,
    poId: string,
    patch: PoSupplementPatch
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!targetPo) return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };

    const isAllowed =
      canPmOrSupervisorSupplementPo(currentUser, targetPo, false, project) ||
      currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PROJECT_DIRECTOR';
    if (!isAllowed) {
      return {
        ok: false,
        error:
          targetPo.partnerType === 'SUBCONTRACTOR'
            ? 'Chỉ PM phụ trách chính của dự án mới được bổ sung thông tin Nhà thầu phụ.'
            : 'Bạn không có quyền bổ sung thông tin cho đề xuất này.',
      };
    }

    const nowIso = new Date().toISOString();
    const updatedPo: PurchaseOrder = {
      ...targetPo,
      partnerIdCardFrontUrl:
        patch.partnerIdCardFrontUrl !== undefined
          ? patch.partnerIdCardFrontUrl || targetPo.partnerIdCardFrontUrl
          : targetPo.partnerIdCardFrontUrl,
      partnerIdCardBackUrl:
        patch.partnerIdCardBackUrl !== undefined
          ? patch.partnerIdCardBackUrl || targetPo.partnerIdCardBackUrl
          : targetPo.partnerIdCardBackUrl,
      partnerIdCard:
        patch.partnerIdCard !== undefined
          ? patch.partnerIdCard
          : targetPo.partnerIdCard,
      partnerDob:
        patch.partnerDob !== undefined ? patch.partnerDob : targetPo.partnerDob,
      partnerIdCardDate:
        patch.partnerIdCardDate !== undefined
          ? patch.partnerIdCardDate
          : targetPo.partnerIdCardDate,
      partnerIdCardPlace:
        patch.partnerIdCardPlace !== undefined
          ? patch.partnerIdCardPlace
          : targetPo.partnerIdCardPlace,
      partnerAddress:
        patch.partnerAddress !== undefined
          ? patch.partnerAddress
          : targetPo.partnerAddress,
      bankAccountNumber:
        patch.bankAccountNumber !== undefined
          ? patch.bankAccountNumber
          : targetPo.bankAccountNumber,
      bankName: patch.bankName !== undefined ? patch.bankName : targetPo.bankName,
      bankAccountHolder:
        patch.bankAccountHolder !== undefined
          ? patch.bankAccountHolder
          : targetPo.bankAccountHolder,
      workScope:
        patch.workScope !== undefined && patch.workScope.trim()
          ? patch.workScope.trim()
          : targetPo.workScope,
      partnerTaxCode:
        patch.partnerTaxCode !== undefined
          ? patch.partnerTaxCode
          : targetPo.partnerTaxCode,
      partnerMobile:
        patch.partnerMobile !== undefined
          ? patch.partnerMobile
          : targetPo.partnerMobile,
      partnerAttention:
        patch.partnerAttention !== undefined
          ? patch.partnerAttention
          : targetPo.partnerAttention,
      partnerEmail:
        patch.partnerEmail !== undefined
          ? patch.partnerEmail
          : targetPo.partnerEmail,
      quotationFileUrl:
        patch.quotationFileUrl !== undefined
          ? patch.quotationFileUrl || targetPo.quotationFileUrl
          : targetPo.quotationFileUrl,
      quotationFileName:
        patch.quotationFileName !== undefined
          ? patch.quotationFileName || targetPo.quotationFileName
          : targetPo.quotationFileName,
      refAttachmentUrl:
        patch.quotationFileUrl !== undefined && patch.quotationFileUrl
          ? patch.quotationFileUrl
          : targetPo.refAttachmentUrl,
      refAttachmentName:
        patch.quotationFileName !== undefined && patch.quotationFileName
          ? patch.quotationFileName
          : targetPo.refAttachmentName,
      termsNote: patch.supplementNote
        ? [targetPo.termsNote, `[Bổ sung ${currentUser.name}]: ${patch.supplementNote}`]
            .filter(Boolean)
            .join('\n')
        : targetPo.termsNote,
      proposalStatus: 'READY_FOR_PO',
      missingFields: [],
      supplementResolvedAt: nowIso,
      supplementResolvedByName: currentUser.name,
      missingInfoRequest: targetPo.missingInfoRequest
        ? {
            ...targetPo.missingInfoRequest,
            resolvedAt: nowIso,
            resolvedByName: currentUser.name,
          }
        : undefined,
      updatedAt: nowIso,
    };

    const nextPos = (project.purchaseOrders ?? []).map((p) =>
      p.id === poId ? updatedPo : p
    );
    const updatedProj: Project = { ...project, purchaseOrders: nextPos };

    // Lưu đồng bộ trực tiếp xuống bảng `du_an` trên Supabase ngay lập tức
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const acctDelegated = isAccountantPoDelegated(updatedProj, state.users);
    const purchasingRecipientIds = Array.from(
      new Set(
        [
          targetPo.supplementRequestedById,
          targetPo.missingInfoRequest?.requestedById,
          ...state.users
            .filter(
              (u) =>
                u.status === 'ACTIVE' &&
                (u.role === 'PURCHASING' || (acctDelegated && u.role === 'ACCOUNTANT'))
            )
            .map((u) => u.id),
        ].filter((id): id is string => Boolean(id && id.trim()))
      )
    );

    dispatchAppNotification({
      id: `n-po-supp-${poId}-${Date.now()}`,
      title: `Đã bổ sung thông tin ${targetPo.partnerName} — ${project.code}`,
      message: `${currentUser.name} đã bổ sung thông tin cho ${targetPo.partnerName} tại dự án ${project.name} (${
        acctDelegated ? 'Đã bổ sung — Chờ Kế toán/Purchasing xử lý PO' : 'Đã bổ sung — Chờ Purchasing'
      }).${patch.supplementNote ? ` Ghi chú: "${patch.supplementNote}"` : ''}`,
      type: 'success',
      targetRoles: acctDelegated
        ? ['PURCHASING', 'ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR']
        : ['PURCHASING', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
      targetUserIds: purchasingRecipientIds.length > 0 ? purchasingRecipientIds : undefined,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: nowIso,
      read: false,
    });

    return { ok: true };
  };

  const handleConvertPrToPo = async (
    projectId: string,
    poId: string
  ): Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canSubmitDocumentForApproval(currentUser, project, state.users)) {
      return {
        ok: false,
        error: 'Chỉ Purchasing (hoặc Kế toán được ủy quyền lập PO) mới có quyền bấm Tạo PO.',
      };
    }

    const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!targetPo) {
      return { ok: false, error: 'Không tìm thấy Phiếu Yêu Cầu Đặt Hàng (PR).' };
    }
    if (targetPo.status === 'CANCELLED') {
      return { ok: false, error: 'Phiếu yêu cầu này đã bị hủy bỏ.' };
    }

    const nowIso = new Date().toISOString();
    const autoPmStamp =
      targetPo.pmApproval ?? resolveAutoPmApprovalStamp(project, targetPo, state.users);

    const convertedPo: PurchaseOrder = {
      ...targetPo,
      poStage: 'PO',
      poIssuedByPurchasing: true,
      poIssuedAt: nowIso,
      poIssuedById: currentUser.id,
      poIssuedByName: currentUser.name,
      poIssuedBySignatureUrl: currentUser.signatureUrl,
      proposalSubmittedById:
        targetPo.proposalSubmittedById ||
        (targetPo.createdByRole !== 'PURCHASING' ? targetPo.createdById : undefined),
      proposalSubmittedByName:
        targetPo.proposalSubmittedByName ||
        (targetPo.createdByRole !== 'PURCHASING' ? targetPo.createdByName : undefined),
      proposalStatus: 'READY',
      missingFields: [],
      createdById: currentUser.id,
      createdByName: currentUser.name,
      createdByRole: currentUser.role,
      pmApproval: autoPmStamp,
      updatedAt: nowIso,
    };

    const nextPos = (project.purchaseOrders ?? []).map((p) =>
      p.id === poId ? convertedPo : p
    );
    const kt02Sync = syncPurchaseOrderToKt02(
      convertedPo,
      project.kt02Entries ?? [],
      currentUser,
      undefined,
      project.paymentRequests ?? []
    );
    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: nextPos,
      kt02Entries: kt02Sync.entries,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    return { ok: true, purchaseOrder: convertedPo };
  };

  const handleQuickCreatePoFromFieldProposal = async (
    projectId: string,
    proposalId: string
  ): Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canSubmitDocumentForApproval(currentUser, project, state.users)) {
      return {
        ok: false,
        error: 'Chỉ Purchasing (hoặc Kế toán được ủy quyền lập PO) mới có quyền bấm Tạo PO.',
      };
    }

    const proposal = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
    if (!proposal) {
      return { ok: false, error: 'Không tìm thấy Phiếu Yêu Cầu Đặt Hàng (PR).' };
    }
    if (proposal.linkedPoId) {
      const existingLinkedPo = (project.purchaseOrders ?? []).find(
        (po) => po.id === proposal.linkedPoId
      );
      if (existingLinkedPo) {
        return handleConvertPrToPo(projectId, existingLinkedPo.id);
      }
    }

    const draftPayload = buildDraftPoPayloadFromSmartProposal(project, {
      partnerType: proposal.targetType === 'LABOR' ? 'LABOR' : 'SUPPLIER',
      partnerName: proposal.partnerName,
      contactName: proposal.partnerName,
      phone: proposal.phone || '',
      email: '',
      address: proposal.partnerAddress || '',
      taxCode: proposal.idCardNumber || '',
      partnerDob: proposal.partnerDob || '',
      idCardNumber: proposal.idCardNumber || '',
      idCardDate: proposal.idCardDate || '',
      idCardPlace: proposal.idCardPlace || '',
      idCardFrontUrl: proposal.idCardFrontUrl || '',
      idCardBackUrl: proposal.idCardBackUrl || '',
      bankAccountNumber: proposal.bankAccountNumber || '',
      bankName: proposal.bankName || '',
      bankAccountHolder: proposal.bankAccountHolder || proposal.partnerName,
      workScope: proposal.workScope || 'Hạng mục theo Phiếu Yêu Cầu Đặt Hàng',
      preTaxAmount:
        proposal.targetType === 'LABOR'
          ? proposal.laborTotalNet || proposal.amount
          : proposal.amount,
      vatPercent: proposal.targetType === 'LABOR' ? 0 : proposal.hasInvoice ? 8 : 0,
      laborItems: (proposal.laborWorkItems ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        acceptanceCriteria: item.acceptanceCriteria,
        netAmount: item.netAmount,
        deadline: item.deadline,
      })),
      quotationItems: [],
      quotationFileUrl: proposal.quotationUrl,
      quotationFileName: proposal.quotationName,
      isPaidFromAdvance: proposal.isPaidFromAdvance,
      linkedAdvanceId: proposal.linkedAdvanceId,
      notes: proposal.pmReviewNote || '',
      submittedById: proposal.createdById,
      submittedByName: proposal.createdByName,
    });

    const nowIso = new Date().toISOString();
    const issuePayload: UpsertPurchaseOrderPayload = {
      ...draftPayload,
      linkedFieldProposalId: proposal.id,
      proposalOrigin: 'DIRECT',
      proposalStatus: 'READY',
      poStage: 'PO',
      poIssuedByPurchasing: true,
      poIssuedAt: nowIso,
      poIssuedById: currentUser.id,
      poIssuedByName: currentUser.name,
      poIssuedBySignatureUrl: currentUser.signatureUrl,
    };

    return handleUpsertPurchaseOrder(projectId, issuePayload);
  };

  const handleCompletePurchaseOrder = async (
    projectId: string,
    poId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (
      currentUser.role !== 'SUPER_ADMIN' &&
      !canSubmitDocumentForApproval(currentUser, project, state.users)
    ) {
      return {
        ok: false,
        error: 'Chỉ Purchasing (hoặc Kế toán được ủy quyền lập PO) mới có quyền Chốt & Gửi duyệt PO.',
      };
    }
    const existingPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!existingPo) return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
    if (existingPo.status === 'CANCELLED') {
      return { ok: false, error: 'Đơn đặt hàng (PO) đã hủy.' };
    }
    if (existingPo.requesterSignature) {
      return {
        ok: false,
        error: 'Ô NGƯỜI LẬP / PURCHASING đã có chữ ký xác nhận.',
      };
    }

    const res = existingPo.directorApproval
      ? {
          ok: true,
          purchaseOrder: existingPo,
          purchaseOrders: project.purchaseOrders ?? [],
        }
      : completePurchaseOrder(project.purchaseOrders ?? [], currentUser, poId);
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const nowIso = new Date().toISOString();
    const autoPmStamp = resolveAutoPmApprovalStamp(project, res.purchaseOrder, state.users);
    const stampedPoBase = applyPoTierApproval(
      res.purchaseOrder,
      'REQUESTER',
      currentUser,
      undefined,
      autoPmStamp,
      state.users
    );
    const isRealPurchasingSign = currentUser.role !== 'SUPER_ADMIN';
    const stampedPo: PurchaseOrder = {
      ...stampedPoBase,
      poStage: 'PO',
      poIssuedByPurchasing: isRealPurchasingSign ? true : stampedPoBase.poIssuedByPurchasing,
      poIssuedAt: stampedPoBase.poIssuedAt || (isRealPurchasingSign ? nowIso : undefined),
      poIssuedById: stampedPoBase.poIssuedById || (isRealPurchasingSign ? currentUser.id : undefined),
      poIssuedByName:
        stampedPoBase.poIssuedByName || (isRealPurchasingSign ? currentUser.name : undefined),
      poIssuedBySignatureUrl:
        stampedPoBase.poIssuedBySignatureUrl ||
        (isRealPurchasingSign ? currentUser.signatureUrl : undefined),
      purchasingChecklistConfirmedAt: isRealPurchasingSign
        ? nowIso
        : stampedPoBase.purchasingChecklistConfirmedAt,
    };
    const stampedPos = res.purchaseOrders.map((p) => (p.id === poId ? stampedPo : p));

    const kt02Sync = syncPurchaseOrderToKt02(
      stampedPo,
      project.kt02Entries ?? [],
      currentUser,
      undefined,
      project.paymentRequests ?? []
    );
    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: stampedPos,
      kt02Entries: kt02Sync.entries,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const poDisplay = formatPoDisplayNumber(
      stampedPo.poNumber,
      stampedPo.revision
    );
    dispatchAppNotification({
      id: `n-po-done-${poId}-${Date.now()}`,
      title: `Chờ Giám đốc duyệt PO ${poDisplay} — ${project.code}`,
      message: `${currentUser.name} đã chốt & gửi duyệt Đơn đặt hàng (PO) cho "${stampedPo.partnerName}". Chờ Giám đốc bấm APPROVED để mở khóa lập Phiếu ĐNTT.`,
      type: 'danger',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: [],
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleUpdateUserSignature = async (
    userId: string,
    signatureUrl: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !canEditUserSignature(currentUser, userId)) {
      return { ok: false, error: 'Bạn chỉ có thể cập nhật chữ ký của chính mình (hoặc là Giám đốc).' };
    }
    const cleanUrl = signatureUrl ? signatureUrl.trim() : undefined;
    await saveUserSignatureDirect(userId, cleanUrl ?? null);
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId ? { ...u, signatureUrl: cleanUrl } : u
      ),
    }));
    return { ok: true };
  };

  const handleUpdateUserAvatar = async (
    userId: string,
    avatarUrl: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || (currentUser.id !== userId && currentUser.role !== 'SUPER_ADMIN')) {
      return { ok: false, error: 'Bạn chỉ có thể đổi ảnh đại diện của chính mình.' };
    }
    const rawTrimmed = avatarUrl ? avatarUrl.trim() : '';
    if (rawTrimmed && (/^blob:/i.test(rawTrimmed) || /^data:/i.test(rawTrimmed))) {
      return {
        ok: false,
        error: 'Ảnh đại diện chưa được tải lên đám mây Supabase Storage. Vui lòng thử lại.',
      };
    }
    const cleanUrl = rawTrimmed || undefined;
    const targetUser = state.users.find((u) => u.id === userId);
    const saved = await saveUserAvatarDirect(userId, cleanUrl ?? null, targetUser);
    if (!saved) {
      console.warn('[Nikkoh] Lưu ảnh đại diện lên Supabase chưa hoàn tất, đã lưu tạm bộ nhớ cục bộ.');
    }
    updateState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId ? { ...u, avatarUrl: cleanUrl } : u
      ),
    }));
    return { ok: true };
  };

  const handleHeaderAvatarFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !currentUser) return;
    if (!file.type.startsWith('image/')) {
      setSessionNotice('Vui lòng chọn tệp hình ảnh (.jpg, .png, .webp) làm ảnh đại diện.');
      return;
    }
    setIsUploadingHeaderAvatar(true);
    try {
      const uploadRes = await uploadFileToNikkohStorage(file, 'avatars', currentUser.id);
      if (!uploadRes.ok || !uploadRes.publicUrl) {
        setSessionNotice(uploadRes.error || 'Tải ảnh đại diện lên Supabase thất bại.');
        return;
      }
      if (/^blob:/i.test(uploadRes.publicUrl) || /^data:/i.test(uploadRes.publicUrl)) {
        setSessionNotice('Không thể lưu ảnh tạm khi chưa kết nối Supabase Storage.');
        return;
      }
      const saveRes = await handleUpdateUserAvatar(currentUser.id, uploadRes.publicUrl);
      if (!saveRes.ok && saveRes.error) {
        setSessionNotice(saveRes.error);
      }
    } finally {
      setIsUploadingHeaderAvatar(false);
    }
  };

  const handleApprovePurchaseOrderTier = async (
    projectId: string,
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    if (tier === 'PM' && !canApprovePoAsPm(currentUser, project)) {
      return { ok: false, error: 'Chỉ PM phụ trách dự án hoặc GĐDA mới có quyền phê duyệt bước này.' };
    }
    if (tier === 'DIRECTOR' && !canApproveAsDirector(currentUser)) {
      return { ok: false, error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền phê duyệt cuối cùng & đóng dấu APPROVED.' };
    }

    const existingPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!existingPo) return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
    if (tier === 'DIRECTOR' && existingPo.directorApproval) {
      return { ok: false, error: 'Đơn đặt hàng (PO) này đã được Giám đốc phê duyệt (APPROVED).' };
    }
    if (
      tier === 'DIRECTOR' &&
      currentUser.role !== 'SUPER_ADMIN' &&
      !canDirectorApprovePoNow(existingPo, currentUser)
    ) {
      return {
        ok: false,
        error:
          'Đơn đặt hàng (PO) đang là Bản nháp — Purchasing cần bấm "✓ Chốt & Gửi duyệt PO" trước khi Giám đốc phê duyệt.',
      };
    }

    const poForApproval: PurchaseOrder =
      tier === 'DIRECTOR' && existingPo.status === 'DRAFT'
        ? {
            ...existingPo,
            status: 'COMPLETED',
            poStage: 'PO',
            completedAt: existingPo.completedAt || new Date().toISOString(),
            completedById: existingPo.completedById || currentUser.id,
            completedByName: existingPo.completedByName || currentUser.name,
          }
        : existingPo;

    const nextPo = applyPoTierApproval(
      poForApproval,
      tier,
      currentUser,
      undefined,
      undefined,
      state.users
    );
    const nextPos = (project.purchaseOrders ?? []).map((p) => (p.id === poId ? nextPo : p));
    const updatedProj: Project = { ...project, purchaseOrders: nextPos };

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const poDisplay = formatPoDisplayNumber(nextPo.poNumber, nextPo.revision);
    const delegatedAcctForPo = isAccountantPoDelegated(updatedProj, state.users);
    dispatchAppNotification({
      id: `n-po-approve-${tier.toLowerCase()}-${poId}-${Date.now()}`,
      title:
        tier === 'DIRECTOR'
          ? `APPROVED — PO ${poDisplay} đã được Giám đốc duyệt (${project.code})`
          : `PM/GĐDA đã duyệt PO ${poDisplay} — Chờ Giám đốc (${project.code})`,
      message:
        tier === 'DIRECTOR'
          ? `PO ${poDisplay} (${nextPo.partnerName}) đã được Giám đốc APPROVED — Vui lòng hoàn thiện Hợp đồng (nếu có) và lập Phiếu ĐNTT.`
          : `${currentUser.name} đã ký duyệt cấp PM/GĐDA cho PO "${nextPo.partnerName}".`,
      type: 'success',
      targetRoles:
        tier === 'DIRECTOR'
          ? delegatedAcctForPo
            ? ['PURCHASING', 'ACCOUNTANT']
            : ['PURCHASING']
          : ['SUPER_ADMIN'],
      targetUserIds:
        tier === 'DIRECTOR'
          ? [existingPo.createdById].filter(Boolean)
          : [],
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: tier === 'DIRECTOR' ? 'DNTT' : 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleDeletePurchaseOrder = async (
    projectId: string,
    poId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canEditOrDeletePoContract(currentUser, false, project, state.users)) {
      return { ok: false, error: 'Bạn không có quyền xóa Đơn đặt hàng (PO).' };
    }
    const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (!targetPo) return { ok: false, error: 'Không tìm thấy PO.' };
    if (targetPo.directorApproval) {
      return {
        ok: false,
        error: 'Đơn đặt hàng (PO) đã được Giám đốc phê duyệt (APPROVED) nên đã khóa xóa.',
      };
    }
    if (
      targetPo.installments.some((i) => i.isPaid) &&
      currentUser.role !== 'SUPER_ADMIN'
    ) {
      return {
        ok: false,
        error: 'PO đã có đợt thanh toán thực tế nên không thể xóa.',
      };
    }

    const updatedProj: Project = {
      ...project,
      purchaseOrders: (project.purchaseOrders ?? []).filter((p) => p.id !== poId),
      kt02Entries: (project.kt02Entries ?? []).filter(
        (e) => e.purchaseOrderId !== poId
      ),
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleCancelFieldProposal = async (
    projectId: string,
    proposalId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyCancelFieldProposal(project, proposalId, currentUser, reason);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'PURCHASING' || u.role === 'SUPER_ADMIN')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );
    dispatchAppNotification({
      id: `n-cancel-prop-${proposalId}-${Date.now()}`,
      title: `Hủy bỏ đề xuất — ${project.code}`,
      message: res.notificationMessage || `${currentUser.name} đã hủy bỏ đề xuất tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['PM', 'PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: proposalId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleCancelPurchaseOrder = async (
    projectId: string,
    poId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyCancelPurchaseOrder(project, poId, currentUser, reason);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'PURCHASING' || u.role === 'SUPER_ADMIN')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );
    dispatchAppNotification({
      id: `n-cancel-po-${poId}-${Date.now()}`,
      title: `Hủy bỏ PO — ${project.code}`,
      message: res.notificationMessage || `${currentUser.name} đã hủy bỏ PO tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['PM', 'PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleCancelContractor = async (
    projectId: string,
    contractorId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyCancelContractor(project, contractorId, currentUser, reason);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'PURCHASING' || u.role === 'SUPER_ADMIN')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );
    dispatchAppNotification({
      id: `n-cancel-ctr-${contractorId}-${Date.now()}`,
      title: `Hủy bỏ mục dự kiến — ${project.code}`,
      message:
        res.notificationMessage ||
        `${currentUser.name} đã hủy bỏ mục nhà thầu dự kiến tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['PM', 'PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: contractorId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleHardDeleteCancelledItem = async (
    projectId: string,
    kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR',
    id: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyHardDeleteCancelledItem(project, kind, id, currentUser);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));
    return { ok: true };
  };

  const handleRequestPurchasingAudit = async (
    projectId: string,
    poId: string,
    auditNote: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyRequestPurchasingAudit(project, poId, currentUser, auditNote);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const purchasingUserIds = state.users
      .filter((u) => u.role === 'PURCHASING')
      .map((u) => u.id);
    const fallbackAccountantIds =
      purchasingUserIds.length === 0
        ? state.users.filter((u) => u.role === 'ACCOUNTANT').map((u) => u.id)
        : [];
    const targetIds = Array.from(
      new Set([...purchasingUserIds, ...fallbackAccountantIds].filter(Boolean))
    );

    dispatchAppNotification({
      id: `n-po-audit-req-${poId}-${Date.now()}`,
      title: res.notificationTitle || `Yêu cầu kiểm tra PO — ${project.code}`,
      message:
        res.notificationMessage ||
        `${currentUser.name} yêu cầu Purchasing kiểm tra bất thường PO tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: purchasingUserIds.length > 0 ? ['PURCHASING'] : ['PURCHASING', 'ACCOUNTANT'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleConfirmPoAuditValid = async (
    projectId: string,
    poId: string,
    resolutionNote: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyConfirmPoAuditValid(
      project,
      poId,
      currentUser,
      resolutionNote,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          res.requesterUserId,
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'SUPER_ADMIN' || u.role === 'ACCOUNTANT')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );

    dispatchAppNotification({
      id: `n-po-audit-valid-${poId}-${Date.now()}`,
      title: res.notificationTitle || `Purchasing xác nhận PO hợp lệ — ${project.code}`,
      message:
        res.notificationMessage ||
        `Purchasing ${currentUser.name} đã xác nhận PO hợp lệ tại dự án ${project.name}.`,
      type: 'success',
      targetRoles: ['SUPER_ADMIN', 'PM', 'ACCOUNTANT'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleCancelDuplicatePoAudit = async (
    projectId: string,
    poId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyCancelDuplicatePoAudit(
      project,
      poId,
      currentUser,
      reason,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          res.requesterUserId,
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'SUPER_ADMIN' || u.role === 'ACCOUNTANT')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );

    dispatchAppNotification({
      id: `n-po-audit-cancel-${poId}-${Date.now()}`,
      title: res.notificationTitle || `Đã hủy bỏ PO trùng lặp — ${project.code}`,
      message:
        res.notificationMessage ||
        `Purchasing ${currentUser.name} đã hủy bỏ PO trùng lặp tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN', 'PM', 'ACCOUNTANT'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'expenses',
      targetEntityId: poId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleDirectCancelDuplicatePo = async (
    projectId: string,
    poId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyDirectCancelDuplicatePo(
      project,
      poId,
      currentUser,
      reason,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'SUPER_ADMIN' || u.role === 'ACCOUNTANT')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );

    dispatchAppNotification({
      id: `n-po-dup-direct-cancel-${poId}-${Date.now()}`,
      title: res.notificationTitle || `Đã gỡ bỏ PO trùng lặp — ${project.code}`,
      message:
        res.notificationMessage ||
        `${currentUser.name} đã hủy & gỡ bỏ PO trùng lặp tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT', 'PM'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'expenses',
      targetEntityId: poId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleMergeDuplicatePoAsInlineAddendum = async (
    projectId: string,
    duplicatePoId: string,
    targetRootPoId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyMergeDuplicatePoAsInlineAddendum(
      project,
      duplicatePoId,
      targetRootPoId,
      currentUser,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'SUPER_ADMIN' || u.role === 'ACCOUNTANT')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );

    dispatchAppNotification({
      id: `n-po-dup-merge-${duplicatePoId}-${Date.now()}`,
      title: res.notificationTitle || `Gộp PO trùng thành Phụ lục — ${project.code}`,
      message:
        res.notificationMessage ||
        `${currentUser.name} đã gộp PO trùng thành Phụ lục phát sinh tại dự án ${project.name}.`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT', 'PM'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: targetRootPoId,
      targetSubTab: 'ADDENDUMS',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleMarkDuplicatePosIndependent = async (
    projectId: string,
    poId: string,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyMarkDuplicatePosIndependent(
      project,
      poId,
      currentUser,
      note,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));
    return { ok: true };
  };

  const handleUpsertInlineAddendum = async (
    projectId: string,
    rootPoId: string,
    payload: InlineAddendumUpsertPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyUpsertInlineAddendum(
      project,
      rootPoId,
      payload,
      currentUser,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));
    return { ok: true };
  };

  const handleSubmitInlineAddendumForDirector = async (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applySubmitInlineAddendumForDirector(
      project,
      rootPoId,
      addendumId,
      currentUser,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    dispatchAppNotification({
      id: `n-inline-add-submit-${addendumId}-${Date.now()}`,
      title: res.notificationTitle || `Chờ Giám đốc duyệt Phụ lục phát sinh — ${project.code}`,
      message: res.notificationMessage || `${currentUser.name} đã gửi duyệt Phụ lục phát sinh.`,
      type: 'warning',
      targetRoles: ['SUPER_ADMIN'],
      targetUserIds: state.users.filter((u) => u.role === 'SUPER_ADMIN').map((u) => u.id),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: rootPoId,
      targetSubTab: 'ADDENDUMS',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleApproveInlineAddendumByDirector = async (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyApproveInlineAddendumByDirector(
      project,
      rootPoId,
      addendumId,
      currentUser,
      new Date().toISOString()
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    dispatchAppNotification({
      id: `n-inline-add-approved-${addendumId}-${Date.now()}`,
      title: res.notificationTitle || `Giám đốc APPROVED Phụ lục phát sinh — ${project.code}`,
      message: res.notificationMessage || `Giám đốc ${currentUser.name} đã phê duyệt Phụ lục phát sinh.`,
      type: 'success',
      targetRoles: ['PURCHASING', 'ACCOUNTANT', 'PM'],
      targetUserIds: state.users
        .filter((u) => u.role === 'PURCHASING' || u.role === 'ACCOUNTANT')
        .map((u) => u.id),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: rootPoId,
      targetSubTab: 'ADDENDUMS',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleCancelInlineAddendum = async (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyCancelInlineAddendum(
      project,
      rootPoId,
      addendumId,
      currentUser,
      new Date().toISOString(),
      state.users
    );
    if (!res.ok || !res.project) return { ok: false, error: res.error };

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));
    return { ok: true };
  };

  const handleSuperAdminDeleteDuplicatePo = async (
    projectId: string,
    poId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applySuperAdminDeleteDuplicatePo(project, poId, currentUser, reason);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'PURCHASING' || u.role === 'ACCOUNTANT')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );

    dispatchAppNotification({
      id: `n-po-del-dup-${poId}-${Date.now()}`,
      title: res.notificationTitle || `Xóa dòng PO trùng — ${project.code}`,
      message:
        res.notificationMessage ||
        `Giám đốc ${currentUser.name} đã xóa dòng PO trùng lặp tại dự án ${project.name}.`,
      type: 'warning',
      targetRoles: ['PURCHASING', 'ACCOUNTANT', 'PM'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleAdjustPurchaseOrder = async (
    projectId: string,
    poId: string,
    payload: PoAdjustmentPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = applyPoAdjustmentWithRevision(project, poId, currentUser, payload);
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error };
    }

    const dbRes = await updateDuAnDirect(res.project);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = res.project;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? res.project! : p)),
    }));

    const targetIds = Array.from(
      new Set(
        [
          project.leadPmId,
          ...state.users
            .filter((u) => u.role === 'SUPER_ADMIN')
            .map((u) => u.id),
        ].filter(Boolean) as string[]
      )
    );
    dispatchAppNotification({
      id: `n-adjust-po-${poId}-${Date.now()}`,
      title: `Điều chỉnh PO ${res.updatedPo?.poNumber ?? ''} — ${project.code}`,
      message:
        res.notificationMessage ||
        `${currentUser.name} đã điều chỉnh PO tại dự án ${project.name}.`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN', 'PM'],
      targetUserIds: targetIds,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleMarkPoInstallmentPaid = async (
    projectId: string,
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canMarkPoInstallmentPaid(currentUser, project)) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Ban Giám đốc mới được xác nhận đã thanh toán đợt chi PO.',
      };
    }

    const res = markPoInstallmentPaid(
      project.purchaseOrders ?? [],
      currentUser,
      poId,
      installmentId,
      paidDate,
      voucherNumber
    );
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const syncedDntt = syncPaymentRequestsWithPurchaseOrders(
      {
        ...project,
        purchaseOrders: res.purchaseOrders,
      },
      currentUser
    );
    const kt02Sync = syncPurchaseOrderToKt02(
      res.purchaseOrder,
      project.kt02Entries ?? [],
      currentUser,
      undefined,
      syncedDntt.paymentRequests
    );
    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: syncedDntt.purchaseOrders,
      paymentRequests: syncedDntt.paymentRequests,
      kt02Entries: kt02Sync.entries,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const paidInst = res.purchaseOrder.installments.find((i) => i.id === installmentId);
    const poFin = computePoFinancials(res.purchaseOrder);
    const paidSum = poFin.paidTotal;
    const grandTotal = Math.max(0, poFin.totalAmount);
    const paidPct =
      grandTotal > 0 ? Math.min(100, Math.round((paidSum / grandTotal) * 100)) : 100;
    const stageLabel =
      grandTotal > 0 && paidSum + 1 < grandTotal
        ? `Đã tạm ứng ${paidPct}%`
        : 'Đã thanh toán';
    dispatchAppNotification({
      id: `n-po-inst-paid-${poId}-${installmentId}-${Date.now()}`,
      title: `${stageLabel} (${formatVND(paidInst?.amount ?? paidSum)}) — ${project.code}`,
      message: `${currentUser.name} đã xác nhận chi ${formatVND(paidInst?.amount ?? paidSum)} cho "${res.purchaseOrder.partnerName}" (${paidInst?.label || 'Đợt thanh toán PO'}). Đã đồng bộ trạng thái KT-02.`,
      type: 'success',
      targetRoles: [
        'SUPER_ADMIN',
        'PROJECT_DIRECTOR',
        'PM',
        'SITE_SUPERVISOR',
        'PURCHASING',
      ],
      targetUserIds: Array.from(
        new Set(
          [
            project.createdById,
            project.directorId ?? '',
            project.leadPmId ?? '',
            ...(project.teamMemberIds ?? []),
          ].filter(Boolean)
        )
      ),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  // Payment Request (ĐNTT) Handlers
  const handleCreateAdHocPaymentRequest = async (
    projectId: string,
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ): Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const canCreate =
      currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'ACCOUNTANT' ||
      (currentUser.role === 'PURCHASING' &&
        canManagePaymentRequests(currentUser, project));
    if (!canCreate) {
      return {
        ok: false,
        error:
          'Chỉ Purchasing, Kế toán hoặc Giám đốc mới có quyền lập ĐNTT đợt tiếp theo / Đột xuất.',
      };
    }

    const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === poId);
    if (targetPo && !isPoUnlockedForDntt(targetPo)) {
      return {
        ok: false,
        error:
          '🔒 Vui lòng hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT.',
      };
    }

    const res = createAdHocPaymentRequest(project, currentUser, poId, payload);
    if (!res.ok || !res.project || !res.paymentRequest) {
      return { ok: false, error: res.error };
    }

    const reconciledProj = reconcileAndNotifyContractorMilestones(project, res.project);
    const dbRes = await updateDuAnDirect(reconciledProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = reconciledProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? reconciledProj : p)),
    }));

    return { ok: true, paymentRequest: res.paymentRequest };
  };

  const handleUpsertPaymentRequest = async (
    projectId: string,
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const isUnlockedAdjRole =
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'PURCHASING' ||
      currentUser.role === 'SUPER_ADMIN';
    if (!isUnlockedAdjRole && !canManagePaymentRequests(currentUser, project)) {
      return {
        ok: false,
        error: 'Bạn không có quyền chỉnh sửa Đề nghị thanh toán (ĐNTT).',
      };
    }

    const synced = syncPaymentRequestsWithPurchaseOrders(project, currentUser);
    const existingReq = synced.paymentRequests.find((r) => r.id === requestId);
    if (existingReq?.directorApproval && !isUnlockedAdjRole) {
      return {
        ok: false,
        error: 'Phiếu ĐNTT đã được Giám đốc phê duyệt (APPROVED) và đã khóa chỉnh sửa.',
      };
    }
    const safeUpdates = stripPaidSettlementAmountOverrides(existingReq?.status, updates);
    const res = upsertPaymentRequestDetails(
      synced.paymentRequests,
      currentUser,
      requestId,
      safeUpdates,
      undefined,
      synced.purchaseOrders
    );
    if (!res.ok || !res.paymentRequests || !res.paymentRequest) {
      return { ok: false, error: res.error };
    }

    let nextPurchaseOrders = synced.purchaseOrders;
    let nextKt02Entries = project.kt02Entries ?? [];
    const targetReq = res.paymentRequest;
    const targetPo = nextPurchaseOrders.find((p) => p.id === targetReq.poId);
    const nowIso = new Date().toISOString();

    if (targetPo) {
      const rootPo =
        targetPo.isAddendum && targetPo.parentPoId
          ? nextPurchaseOrders.find((p) => p.id === targetPo.parentPoId) ?? targetPo
          : targetPo;

      const isClearingSettlement = safeUpdates.finalSettlementAmount === null;
      const hasSettlementUpdate =
        safeUpdates.finalSettlementAmount !== undefined ||
        safeUpdates.finalSettlementNote !== undefined;
      const paidSettlementOnly =
        targetReq.status === 'PAID' &&
        hasSettlementUpdate &&
        safeUpdates.actualPaymentAmount === undefined &&
        safeUpdates.requestedAmount === undefined;

      const nextSettlementAmt = hasSettlementUpdate
        ? isClearingSettlement
          ? undefined
          : typeof safeUpdates.finalSettlementAmount === 'number' &&
            Number.isFinite(safeUpdates.finalSettlementAmount) &&
            safeUpdates.finalSettlementAmount >= 0
          ? Math.round(safeUpdates.finalSettlementAmount)
          : rootPo.finalSettlementAmount
        : rootPo.finalSettlementAmount;

      const nextSettlementNote = hasSettlementUpdate
        ? safeUpdates.finalSettlementNote !== undefined
          ? safeUpdates.finalSettlementNote.trim() || undefined
          : isClearingSettlement
          ? undefined
          : rootPo.finalSettlementNote
        : rootPo.finalSettlementNote;

      // Đồng bộ số tiền / tỷ lệ / ngày thanh toán / số UNC từ ĐNTT về đúng đợt trên PO (kể cả đợt ĐÃ THANH TOÁN)
      const instAmountForPo = paidSettlementOnly
        ? undefined
        : targetReq.isLaborTncnContract &&
          typeof targetReq.laborGrossAmount === 'number' &&
          targetReq.laborGrossAmount > 0
          ? targetReq.laborGrossAmount
          : targetReq.status === 'PAID'
          ? targetReq.actualPaymentAmount
          : safeUpdates.actualPaymentAmount !== undefined
          ? targetReq.actualPaymentAmount
          : safeUpdates.requestedAmount !== undefined
          ? targetReq.requestedAmount
          : undefined;

      const syncInstallmentsOnPo = (poItem: PurchaseOrder): PurchaseOrder => ({
        ...poItem,
        finalSettlementAmount:
          poItem.id === rootPo.id ? nextSettlementAmt : poItem.finalSettlementAmount,
        finalSettlementNote:
          poItem.id === rootPo.id ? nextSettlementNote : poItem.finalSettlementNote,
        installments:
          poItem.id === targetPo.id
            ? poItem.installments.map((inst) => {
                const isTargetInst =
                  inst.id === targetReq.installmentId ||
                  inst.linkedPaymentRequestId === targetReq.id;
                if (!isTargetInst) return inst;
                return {
                  ...inst,
                  amount:
                    typeof instAmountForPo === 'number'
                      ? Math.round(instAmountForPo)
                      : inst.amount,
                  percent:
                    safeUpdates.installmentPercent !== undefined
                      ? targetReq.installmentPercent
                      : inst.percent,
                  paidDate:
                    safeUpdates.paidDate !== undefined
                      ? targetReq.paidDate || inst.paidDate
                      : inst.paidDate,
                  voucherNumber:
                    safeUpdates.voucherNumber !== undefined
                      ? targetReq.voucherNumber
                      : inst.voucherNumber,
                };
              })
            : poItem.installments,
        updatedAt: nowIso,
      });

      nextPurchaseOrders = nextPurchaseOrders.map((p) =>
        p.id === rootPo.id || p.id === targetPo.id ? syncInstallmentsOnPo(p) : p
      );

      if (
        hasSettlementUpdate &&
        !isClearingSettlement &&
        typeof nextSettlementAmt === 'number' &&
        nextSettlementAmt !== rootPo.finalSettlementAmount
      ) {
        const beforeFin = computePoFinancials(rootPo);
        nextPurchaseOrders = nextPurchaseOrders.map((p) => {
          if (p.id !== rootPo.id) return p;
          const nextRevision = (p.revision || 0) + 1;
          const afterFin = computePoFinancials({
            ...p,
            finalSettlementAmount: nextSettlementAmt,
          });
          const revisionRecord = {
            id: `po-rev-${rootPo.id}-${nextRevision}-${Date.now()}`,
            revisionNumber: nextRevision,
            editedById: currentUser.id,
            editedByName: currentUser.name,
            editedByRole: currentUser.role,
            editedAt: nowIso,
            reason: 'Cập nhật giá trị quyết toán',
            oldTotalAmount: beforeFin.totalAmount,
            newTotalAmount: afterFin.finalSettlementAmount ?? afterFin.totalAmount,
            deltaAmount:
              (afterFin.finalSettlementAmount ?? afterFin.totalAmount) - beforeFin.totalAmount,
            changedFields: ['finalSettlementAmount'],
            changesSummary: `Giá trị quyết toán ${formatVND(nextSettlementAmt)}`,
          };
          return {
            ...p,
            revision: nextRevision,
            poRevisions: [...(p.poRevisions ?? []), revisionRecord],
            updatedAt: nowIso,
          };
        });
        const revisedRoot = nextPurchaseOrders.find((p) => p.id === rootPo.id);
        if (revisedRoot) {
          const revisedDisplay = formatPoDisplayNumber(revisedRoot.poNumber, revisedRoot.revision);
          res.paymentRequests = res.paymentRequests.map((req) =>
            req.poId === revisedRoot.id ? { ...req, poNumberDisplay: revisedDisplay } : req
          );
        }
      }

      const updatedRootPo =
        nextPurchaseOrders.find((p) => p.id === rootPo.id) ?? rootPo;

      const kt02Sync = syncPurchaseOrderToKt02(
        updatedRootPo,
        nextKt02Entries,
        currentUser,
        nowIso,
        res.paymentRequests,
        nextPurchaseOrders
      );
      nextKt02Entries = isClearingSettlement
        ? kt02Sync.entries.map((entry) =>
            entry.id === kt02Sync.entryId
              ? { ...entry, isSettled: false, settledAmount: 0, updatedAt: nowIso }
              : entry
          )
        : kt02Sync.entries;
    }

    const syncedPosWithDntt = syncDnttListOntoPurchaseOrders(
      nextPurchaseOrders,
      res.paymentRequests
    );
    const updatedProj: Project = {
      ...project,
      purchaseOrders: syncedPosWithDntt,
      paymentRequests: res.paymentRequests,
      kt02Entries: nextKt02Entries,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    if ((res.changedFields?.length ?? 0) > 0) {
      const req = res.paymentRequest;
      const diffSummary = res
        .changedFields!.slice(0, 4)
        .map((c) => `${c.fieldLabel}: "${c.oldValue}" → "${c.newValue}"`)
        .join('; ');
      dispatchAppNotification({
        id: `n-dntt-edit-${requestId}-${Date.now()}`,
        title: `Điều chỉnh ĐNTT (${req.requestNumber}) — ${project.code}`,
        message: `${currentUser.name} đã điều chỉnh ĐNTT cho "${req.partnerName}" (${req.installmentLabel}): ${diffSummary}.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT', 'PURCHASING'],
        targetUserIds: [project.createdById].filter(Boolean),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: requestId,
        targetSubTab: 'DNTT',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleCompletePaymentRequest = async (
    projectId: string,
    requestId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (
      currentUser.role !== 'SUPER_ADMIN' &&
      !canSubmitDocumentForApproval(currentUser, project, state.users)
    ) {
      return {
        ok: false,
        error: 'Chỉ Purchasing (hoặc Kế toán được ủy quyền lập PO) mới có quyền Chốt & Gửi duyệt ĐNTT.',
      };
    }

    const synced = syncPaymentRequestsWithPurchaseOrders(project, currentUser);
    const existingPr = synced.paymentRequests.find((r) => r.id === requestId);
    if (existingPr?.requesterSignature) {
      return {
        ok: false,
        error: 'Ô NGƯỜI LẬP / PURCHASING trên Phiếu ĐNTT đã có chữ ký xác nhận.',
      };
    }
    const preLinkedPo = existingPr
      ? synced.purchaseOrders.find((p) => p.id === existingPr.poId)
      : undefined;
    if (preLinkedPo && !existingPr?.directorApproval && !isPoUnlockedForDntt(preLinkedPo)) {
      return {
        ok: false,
        error:
          '🔒 Vui lòng hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT.',
      };
    }
    const res =
      existingPr && (existingPr.directorApproval || existingPr.status === 'PAID')
        ? {
            ok: true,
            paymentRequest: existingPr,
            paymentRequests: synced.paymentRequests,
          }
        : completePaymentRequest(
            synced.paymentRequests,
            currentUser,
            requestId,
            undefined,
            synced.purchaseOrders
          );
    if (!res.ok || !res.paymentRequests || !res.paymentRequest) {
      return { ok: false, error: res.error };
    }

    const linkedPo = synced.purchaseOrders.find(
      (p) => p.id === res.paymentRequest!.poId
    );
    const stampedPr = applyDnttTierApproval(
      res.paymentRequest,
      'REQUESTER',
      currentUser,
      undefined,
      undefined,
      state.users
    );
    const stampedPrs = res.paymentRequests.map((r) => (r.id === requestId ? stampedPr : r));

    const nextKt02Entries = linkedPo
      ? syncPurchaseOrderToKt02(
          linkedPo,
          project.kt02Entries ?? [],
          currentUser,
          undefined,
          stampedPrs
        ).entries
      : project.kt02Entries ?? [];

    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: syncDnttListOntoPurchaseOrders(
        synced.purchaseOrders,
        stampedPrs
      ),
      paymentRequests: stampedPrs,
      kt02Entries: nextKt02Entries,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const pr = stampedPr;
    dispatchAppNotification({
      id: `n-dntt-done-${requestId}-${Date.now()}`,
      title: `Chờ Kế toán ký xác nhận ĐNTT ${pr.requestNumber} — ${project.code}`,
      message: `${currentUser.name} đã ký & gửi Phiếu ĐNTT ${pr.requestNumber} (${pr.installmentLabel}) cho "${pr.partnerName}" · Giá trị: ${formatVND(pr.actualPaymentAmount || pr.requestedAmount)}. Vui lòng Kế toán ký xác nhận để trình Giám đốc duyệt.`,
      type: 'danger',
      targetRoles: ['ACCOUNTANT'],
      targetUserIds: [],
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: requestId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleApprovePaymentRequestTier = async (
    projectId: string,
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    if (tier === 'ACCOUNTANT' && !canApproveDnttAsAccountant(currentUser)) {
      return { ok: false, error: 'Chỉ Kế toán (ACCOUNTANT) mới có quyền ký duyệt cột Phòng Kế toán.' };
    }
    if (tier === 'TECHNICAL' && !canApproveDnttAsTechnical(currentUser, project)) {
      return { ok: false, error: 'Chỉ PM / GĐDA phụ trách mới có quyền ký duyệt cột Phòng Kỹ thuật.' };
    }
    if (tier === 'DIRECTOR' && !canApproveAsDirector(currentUser)) {
      return { ok: false, error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền phê duyệt cuối cùng & đóng dấu APPROVED.' };
    }

    const existingPr = (project.paymentRequests ?? []).find((r) => r.id === requestId);
    if (!existingPr) return { ok: false, error: 'Không tìm thấy Phiếu ĐNTT.' };
    if (tier === 'DIRECTOR' && existingPr.directorApproval) {
      return {
        ok: false,
        error: 'Phiếu ĐNTT đã được Giám đốc phê duyệt (APPROVED).',
      };
    }
    if (tier === 'ACCOUNTANT') {
      if (existingPr.accountantApproval || existingPr.accountantApprovedForPrint) {
        return {
          ok: false,
          error: 'Phòng Kế toán đã ký xác nhận Phiếu ĐNTT này.',
        };
      }
    }
    if (tier === 'DIRECTOR') {
      if (
        currentUser.role !== 'SUPER_ADMIN' &&
        !canDirectorApproveDnttNow(existingPr, currentUser)
      ) {
        return {
          ok: false,
          error:
            '⏳ Đang chờ Purchasing & Kế toán ký xác nhận ĐNTT trước khi trình Giám đốc phê duyệt (APPROVED).',
        };
      }
    }

    const nextPr = applyDnttTierApproval(
      existingPr,
      tier,
      currentUser,
      undefined,
      undefined,
      state.users
    );
    const nextPrs = (project.paymentRequests ?? []).map((r) =>
      r.id === requestId ? nextPr : r
    );
    const linkedPo = (project.purchaseOrders ?? []).find((p) => p.id === nextPr.poId);
    const nextKt02Entries = linkedPo
      ? syncPurchaseOrderToKt02(
          linkedPo,
          project.kt02Entries ?? [],
          currentUser,
          undefined,
          nextPrs
        ).entries
      : project.kt02Entries ?? [];
    const updatedProj: Project = {
      ...project,
      purchaseOrders: syncDnttListOntoPurchaseOrders(
        project.purchaseOrders ?? [],
        nextPrs
      ),
      paymentRequests: nextPrs,
      kt02Entries: nextKt02Entries,
    };

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const tierLabel =
      tier === 'ACCOUNTANT'
        ? 'Phòng Kế toán'
        : tier === 'TECHNICAL'
        ? 'Phòng Kỹ thuật / PM'
        : 'Giám đốc';
    const isAlreadyPaidRetro = nextPr.status === 'PAID';
    dispatchAppNotification({
      id: `n-dntt-approve-${tier.toLowerCase()}-${requestId}-${Date.now()}`,
      title:
        tier === 'DIRECTOR'
          ? isAlreadyPaidRetro
            ? `APPROVED — Giám đốc đã đóng dấu duyệt ĐNTT ${nextPr.requestNumber} (${project.code})`
            : `APPROVED — Chờ Kế toán đi tiền ĐNTT ${nextPr.requestNumber} (${project.code})`
          : tier === 'ACCOUNTANT'
          ? `Đã đủ chữ ký Purchasing & Kế toán — Chờ Giám đốc duyệt ĐNTT ${nextPr.requestNumber} (${project.code})`
          : `${tierLabel} đã duyệt ĐNTT ${nextPr.requestNumber} (${project.code})`,
      message:
        tier === 'DIRECTOR'
          ? isAlreadyPaidRetro
            ? `${currentUser.name} đã ký duyệt & đóng con dấu đỏ APPROVED bổ sung cho ĐNTT "${nextPr.partnerName}" (giữ nguyên trạng thái ĐÃ THANH TOÁN).`
            : `${currentUser.name} đã ký duyệt & đóng con dấu đỏ APPROVED cho ĐNTT "${nextPr.partnerName}" (${formatVND(nextPr.actualPaymentAmount || nextPr.requestedAmount)}). Đã mở khóa Kế toán xác nhận Đã Thanh Toán.`
          : tier === 'ACCOUNTANT'
          ? `${currentUser.name} đã ký xác nhận cột Phòng Kế toán cho ĐNTT "${nextPr.partnerName}" (${formatVND(nextPr.actualPaymentAmount || nextPr.requestedAmount)}). Đã đủ chữ ký để trình Giám đốc duyệt (APPROVED).`
          : `${currentUser.name} đã ký duyệt cấp ${tierLabel} cho ĐNTT "${nextPr.partnerName}".`,
      type: tier === 'DIRECTOR' || tier === 'ACCOUNTANT' ? 'danger' : 'success',
      targetRoles:
        tier === 'DIRECTOR'
          ? ['ACCOUNTANT']
          : tier === 'ACCOUNTANT'
          ? ['SUPER_ADMIN']
          : ['SUPER_ADMIN'],
      targetUserIds: [],
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: requestId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleConfirmPaymentRequestPaid = async (
    projectId: string,
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ): Promise<{
    ok: boolean;
    error?: string;
    remainderPaymentRequest?: PaymentRequest;
  }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const targetPr = (project.paymentRequests ?? []).find((r) => r.id === requestId);
    if (
      targetPr &&
      !payload.fromBankReceipt &&
      !canAccountantConfirmDnttPaidNow(targetPr, currentUser, project)
    ) {
      return {
        ok: false,
        error: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền.',
      };
    }

    const res = confirmPaymentRequestPaid(project, currentUser, requestId, payload);
    if (!res.ok || !res.project || !res.paidRequest) {
      return { ok: false, error: res.error };
    }

    const reconciledProj = reconcileAndNotifyContractorMilestones(project, res.project);
    const dbRes = await updateDuAnDirect(reconciledProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = reconciledProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? reconciledProj : p)),
    }));

    const paidReq = res.paidRequest;
    if (targetPr?.status === 'PAID') {
      return { ok: true };
    }
    const linkedPoAfter = (reconciledProj.purchaseOrders ?? []).find(
      (p) => p.id === paidReq.poId
    );
    const poAfterFin = linkedPoAfter ? computePoFinancials(linkedPoAfter) : null;
    const paidSumAfter = poAfterFin ? poAfterFin.paidTotal : paidReq.actualPaymentAmount;
    const totalAfter = poAfterFin
      ? Math.max(0, poAfterFin.totalAmount)
      : paidReq.actualPaymentAmount;
    const paidPct =
      totalAfter > 0 ? Math.min(100, Math.round((paidSumAfter / totalAfter) * 100)) : 100;
    const stageLabel =
      totalAfter > 0 && paidSumAfter + 1 < totalAfter
        ? `Đã tạm ứng ${paidPct}%`
        : 'Đã thanh toán';
    const remainderText = res.remainderPaymentRequest
      ? ` · Tự động tách phần còn lại ${formatVND(res.remainderPaymentRequest.requestedAmount)} thành dòng mới trên PO & đã cập nhật KT-02.`
      : ' · Đã đồng bộ sang Form KT-02.';
    dispatchAppNotification({
      id: `n-dntt-paid-${requestId}-${Date.now()}`,
      title: `${stageLabel} ĐNTT (${formatVND(paidReq.actualPaymentAmount)}) — ${project.code}`,
      message: `${currentUser.name} đã xác nhận chi ${formatVND(paidReq.actualPaymentAmount)} cho "${paidReq.partnerName}" (${paidReq.installmentLabel})${remainderText}`,
      type: 'success',
      targetRoles: [
        'SUPER_ADMIN',
        'PROJECT_DIRECTOR',
        'PM',
        'SITE_SUPERVISOR',
        'PURCHASING',
      ],
      targetUserIds: Array.from(
        new Set(
          [
            project.createdById,
            project.directorId ?? '',
            project.leadPmId ?? '',
            paidReq.createdById,
            ...(project.teamMemberIds ?? []),
          ].filter(Boolean)
        )
      ),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: requestId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });

    return {
      ok: true,
      remainderPaymentRequest: res.remainderPaymentRequest,
    };
  };

  const handleAccountantApprovePaymentRequestPrint = async (
    projectId: string,
    requestId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canAccountantApproveContractPrint(currentUser, project)) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc công ty mới có quyền duyệt cho phép in PDF ĐNTT.',
      };
    }

    const res = accountantApprovePaymentRequestForPrint(
      project.paymentRequests ?? [],
      currentUser,
      requestId
    );
    if (!res.ok || !res.paymentRequests || !res.paymentRequest) {
      return { ok: false, error: res.error };
    }

    const stampedPrs = res.paymentRequests.map((r) => {
      if (r.id !== requestId) return r;
      if (currentUser.role === 'ACCOUNTANT' && !r.accountantApproval) {
        return applyDnttTierApproval(r, 'ACCOUNTANT', currentUser);
      }
      if (currentUser.role === 'SUPER_ADMIN' && !r.directorApproval) {
        return applyDnttTierApproval(r, 'DIRECTOR', currentUser);
      }
      return r;
    });
    const updatedProj: Project = {
      ...project,
      purchaseOrders: syncDnttListOntoPurchaseOrders(
        project.purchaseOrders ?? [],
        stampedPrs
      ),
      paymentRequests: stampedPrs,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const pr = res.paymentRequest;
    dispatchAppNotification({
      id: `n-dntt-print-ok-${requestId}-${Date.now()}`,
      title: `Kế toán đã duyệt in PDF ĐNTT ${pr.requestNumber} — ${project.code}`,
      message: `${currentUser.name} đã kiểm tra & xác nhận ĐNTT "${pr.partnerName}" (${pr.installmentLabel}). Đã mở khóa xuất file PDF sạch.`,
      type: 'success',
      targetRoles: ['PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: [project.createdById, project.leadPmId ?? ''].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: requestId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleAccountantReturnPaymentRequest = async (
    projectId: string,
    requestId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canAccountantApproveContractPrint(currentUser, project)) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc công ty mới có quyền trả lại ĐNTT cho Purchasing.',
      };
    }

    const res = accountantReturnPaymentRequestToPurchasing(
      project.paymentRequests ?? [],
      currentUser,
      requestId,
      reason
    );
    if (!res.ok || !res.paymentRequests || !res.paymentRequest) {
      return { ok: false, error: res.error };
    }

    const linkedPo = (project.purchaseOrders ?? []).find(
      (p) => p.id === res.paymentRequest!.poId
    );
    const nextKt02Entries = linkedPo
      ? syncPurchaseOrderToKt02(
          linkedPo,
          project.kt02Entries ?? [],
          currentUser,
          undefined,
          res.paymentRequests
        ).entries
      : project.kt02Entries ?? [];

    const updatedProj: Project = {
      ...project,
      purchaseOrders: syncDnttListOntoPurchaseOrders(
        project.purchaseOrders ?? [],
        res.paymentRequests
      ),
      paymentRequests: res.paymentRequests,
      kt02Entries: nextKt02Entries,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const pr = res.paymentRequest;
    dispatchAppNotification({
      id: `n-dntt-return-${requestId}-${Date.now()}`,
      title: `Kế toán trả lại ĐNTT ${pr.requestNumber} — ${project.code}`,
      message: `${currentUser.name} đã trả lại ĐNTT "${pr.partnerName}" (${pr.installmentLabel}) cho Purchasing chỉnh sửa. Lý do: ${reason.trim()}.`,
      type: 'warning',
      targetRoles: ['PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: [project.createdById, project.leadPmId ?? ''].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: requestId,
      targetSubTab: 'DNTT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  // Flow 1 & Flow 2 Site Supervisor Handlers (Field PO Proposals & Site Advance Settlement)
  const handleCreateFieldPoProposal = async (
    projectId: string,
    payload: CreateFieldPoProposalPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = createFieldPoProposal(project, currentUser, payload);
    if (!res.ok || !res.proposal || !res.proposals) {
      return { ok: false, error: res.error };
    }

    const syncedAdvances = syncConstructionAdvancesToSiteAdvances(project);
    const updatedProj: Project = {
      ...project,
      siteAdvances: syncedAdvances,
      fieldPoProposals: res.proposals,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => {
      const nextDirectory = syncPartnerFromFieldProposal(
        prev.partnerDirectory ?? [],
        currentUser,
        res.proposal!,
        project.code || project.name
      );
      saveLocalPartnerDirectory(nextDirectory);
      return {
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
        partnerDirectory: nextDirectory,
      };
    });

    const linkedAdvDesc = res.proposal.isPaidFromAdvance
      ? syncedAdvances.find((a) => a.id === res.proposal!.linkedAdvanceId)?.description ||
        'Tạm ứng công trường'
      : '';

    if (res.proposal.status === 'PENDING_PURCHASING') {
      // PM / GĐDA trực tiếp gửi đề xuất -> tự động ghi nhận pmApproved & chuyển thẳng sang Purchasing
      const hasActivePurchasing = state.users.some(
        (u) => u.status === 'ACTIVE' && u.role === 'PURCHASING'
      );
      const purchasingRoles: RoleId[] = hasActivePurchasing
        ? ['PURCHASING', 'ACCOUNTANT']
        : ['ACCOUNTANT', 'SUPER_ADMIN'];
      dispatchAppNotification({
        id: `n-field-po-purchasing-${res.proposal.id}`,
        title: `Đề xuất từ PM đã duyệt, chuyển Purchasing — ${project.code}`,
        message: `${currentUser.name} gửi trực tiếp đề xuất "${res.proposal.partnerName}" (${res.proposal.workScope}) trị giá ${formatVND(res.proposal.amount)}${
          linkedAdvDesc ? ` từ quỹ tạm ứng "${linkedAdvDesc}"` : ''
        }. Đã tự động lưu xác nhận & chữ ký PM — mời Purchasing lập PO/ĐNTT.`,
        type: 'info',
        targetRoles: purchasingRoles,
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: res.proposal.id,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      // Giám sát gửi đề xuất -> BẮT BUỘC gửi PM phụ trách dự án phê duyệt trước
      const pmTargetRoles: RoleId[] = project.leadPmId
        ? ['PM']
        : ['PM', 'SUPER_ADMIN'];
      const pmTargetUserIds = project.leadPmId
        ? [project.leadPmId]
        : state.users
            .filter((u) => u.status === 'ACTIVE' && u.role === 'SUPER_ADMIN')
            .map((u) => u.id);

      dispatchAppNotification({
        id: `n-field-po-pm-approve-${res.proposal.id}`,
        title: res.proposal.isPaidFromAdvance
          ? `Đề xuất Tổ thợ / Vật tư ngoài (Trừ tạm ứng) chờ PM duyệt — ${project.code}`
          : `Đề xuất Tổ thợ / Vật tư ngoài chờ PM phê duyệt — ${project.code}`,
        message: `${currentUser.name} gửi đề xuất "${res.proposal.partnerName}" (${res.proposal.workScope}) trị giá ${formatVND(res.proposal.amount)}${
          linkedAdvDesc ? ` từ quỹ tạm ứng "${linkedAdvDesc}"` : ''
        }. PM phụ trách vui lòng kiểm tra & phê duyệt trước khi chuyển Purchasing / Kế toán.`,
        type: 'warning',
        targetRoles: pmTargetRoles,
        targetUserIds: Array.from(new Set(pmTargetUserIds.filter(Boolean))),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: res.proposal.id,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleRejectFieldPoProposal = async (
    projectId: string,
    proposalId: string,
    reason?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = rejectFieldPoProposal(project, currentUser, proposalId, reason ?? '');
    if (!res.ok || !res.proposal || !res.proposals) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      fieldPoProposals: res.proposals,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-field-po-rej-${proposalId}-${Date.now()}`,
      title: `Đề xuất Tổ thợ / Vật tư ngoài bị từ chối — ${project.code}`,
      message: `${currentUser.name} đã từ chối đề xuất "${res.proposal.partnerName}": ${res.proposal.rejectionReason || ''}.`,
      type: 'danger',
      targetRoles: ['SITE_SUPERVISOR'],
      targetUserIds: [res.proposal.createdById].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: proposalId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleReviewFieldPoProposalByPm = async (
    projectId: string,
    proposalId: string,
    decision: PmFieldProposalReviewDecision,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = reviewFieldPoProposalByPm(
      project,
      currentUser,
      proposalId,
      decision,
      note ?? ''
    );
    if (!res.ok || !res.proposal || !res.proposals) {
      return { ok: false, error: res.error };
    }

    const syncedAdvances = syncConstructionAdvancesToSiteAdvances(project);
    const updatedProj: Project = {
      ...project,
      siteAdvances: syncedAdvances,
      fieldPoProposals: res.proposals,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    if (decision === 'REQUEST_REVISION') {
      dispatchAppNotification({
        id: `n-field-po-pm-rev-${proposalId}-${Date.now()}`,
        title: `PM yêu cầu chỉnh sửa đề xuất "${res.proposal.partnerName}" — ${project.code}`,
        message: `${currentUser.name} yêu cầu chỉnh sửa đề xuất "${res.proposal.partnerName}" (${formatVND(res.proposal.amount)}): ${res.proposal.pmRevisionReason || note || ''}. Vui lòng mở phiếu để chỉnh sửa và gửi lại.`,
        type: 'danger',
        targetRoles: ['SITE_SUPERVISOR'],
        targetUserIds: [res.proposal.createdById].filter(Boolean),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
      return { ok: true };
    }

    const acctDelegated = isAccountantPoDelegated(updatedProj, state.users);
    const nextRoleLabel = acctDelegated ? 'Kế toán (Kiêm PO)' : 'Purchasing';
    const activeAccountantIds = acctDelegated
      ? state.users
          .filter((u) => u.status === 'ACTIVE' && u.role === 'ACCOUNTANT')
          .map((u) => u.id)
      : [];
    const targetRoles: RoleId[] = acctDelegated
      ? ['ACCOUNTANT', 'PURCHASING', 'SITE_SUPERVISOR', 'SUPER_ADMIN']
      : ['PURCHASING', 'SITE_SUPERVISOR', 'SUPER_ADMIN'];
    const targetUserIds = Array.from(
      new Set(
        [res.proposal.createdById, project.leadPmId ?? '', ...activeAccountantIds].filter(
          Boolean
        )
      )
    );

    if (decision === 'APPROVE_REDIRECT_NEW_FUND') {
      dispatchAppNotification({
        id: `n-field-po-pm-redir-${proposalId}-${Date.now()}`,
        title: `PM duyệt & chuyển nguồn mới gửi ${nextRoleLabel} — ${project.code}`,
        message: `${currentUser.name} đã duyệt đề xuất "${res.proposal.partnerName}" (${formatVND(res.proposal.amount)}) và chuyển sang luồng Nguồn tiền mới. ${nextRoleLabel} vui lòng lập PO & ĐNTT.${note?.trim() ? ` Ghi chú PM: ${note.trim()}` : ''}`,
        type: 'warning',
        targetRoles,
        targetUserIds,
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (res.proposal.isPaidFromAdvance) {
      const linkedAdvDesc =
        syncedAdvances.find((a) => a.id === res.proposal!.linkedAdvanceId)?.description ||
        'Tạm ứng công trường';
      dispatchAppNotification({
        id: `n-field-po-pm-ok-${proposalId}-${Date.now()}`,
        title: `PM đã duyệt trừ Tạm ứng — ${nextRoleLabel} lập PO lưu hồ sơ (${project.code})`,
        message: `${currentUser.name} đã duyệt chi ${formatVND(res.proposal.amount)} cho "${res.proposal.partnerName}" từ quỹ tạm ứng "${linkedAdvDesc}". ${nextRoleLabel} vui lòng lập PO lưu hồ sơ (KHÔNG lập ĐNTT).`,
        type: 'success',
        targetRoles,
        targetUserIds,
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      dispatchAppNotification({
        id: `n-field-po-pm-approved-${proposalId}-${Date.now()}`,
        title: `PM đã phê duyệt đề xuất "${res.proposal.partnerName}" — Chuyển ${nextRoleLabel} (${project.code})`,
        message: `${currentUser.name} đã phê duyệt đề xuất "${res.proposal.partnerName}" (${res.proposal.workScope}) trị giá ${formatVND(res.proposal.amount)}. ${nextRoleLabel} vui lòng lập PO, Hợp đồng (nếu > 5 triệu) & ĐNTT.`,
        type: 'success',
        targetRoles,
        targetUserIds,
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleRequestFieldPoProposalSupplement = async (
    projectId: string,
    proposalId: string,
    missingFields: string[],
    note: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = requestFieldPoProposalSupplement(
      project,
      currentUser,
      proposalId,
      missingFields,
      note,
      state.users
    );
    if (!res.ok || !res.proposal || !res.proposals) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      fieldPoProposals: res.proposals,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const creatorUser = state.users.find((u) => u.id === res.proposal!.createdById);
    const creatorIsSupervisor =
      creatorUser?.role === 'SITE_SUPERVISOR' ||
      (!creatorUser && res.proposal.createdById !== project.leadPmId);
    const suppTargetRoles: RoleId[] = creatorIsSupervisor
      ? ['SITE_SUPERVISOR', 'PM']
      : ['PM'];
    const missingSummary = (res.proposal.missingFields ?? []).join(', ');
    dispatchAppNotification({
      id: `n-field-po-supp-${proposalId}-${Date.now()}`,
      title: `Yêu cầu BỔ SUNG hồ sơ đề xuất "${res.proposal.partnerName}" — ${project.code}`,
      message: `${currentUser.name} yêu cầu bổ sung cho "${res.proposal.partnerName}": ${[
        missingSummary,
        res.proposal.supplementNote,
      ]
        .filter(Boolean)
        .join(' · ')}. Vui lòng mở phiếu cập nhật và gửi lại.`,
      type: 'danger',
      targetRoles: suppTargetRoles,
      targetUserIds: Array.from(
        new Set([res.proposal.createdById, project.leadPmId ?? ''].filter(Boolean))
      ),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: proposalId,
      targetSubTab: 'PO',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleResubmitFieldPoProposal = async (
    projectId: string,
    proposalId: string,
    payload: CreateFieldPoProposalPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = resubmitFieldPoProposal(project, currentUser, proposalId, payload);
    if (!res.ok || !res.proposal || !res.proposals) {
      return { ok: false, error: res.error };
    }

    const syncedAdvances = syncConstructionAdvancesToSiteAdvances(project);
    const updatedProj: Project = {
      ...project,
      siteAdvances: syncedAdvances,
      fieldPoProposals: res.proposals,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => {
      const nextDirectory = syncPartnerFromFieldProposal(
        prev.partnerDirectory ?? [],
        currentUser,
        res.proposal!,
        project.code || project.name
      );
      saveLocalPartnerDirectory(nextDirectory);
      return {
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
        partnerDirectory: nextDirectory,
      };
    });

    if (res.proposal.status === 'PENDING_PURCHASING') {
      const acctDelegated = isAccountantPoDelegated(updatedProj, state.users);
      const nextRoleLabel = acctDelegated ? 'Kế toán (Kiêm PO)' : 'Purchasing';
      const activeAccountantIds = acctDelegated
        ? state.users
            .filter((u) => u.status === 'ACTIVE' && u.role === 'ACCOUNTANT')
            .map((u) => u.id)
        : [];
      dispatchAppNotification({
        id: `n-field-po-resub-purch-${proposalId}-${Date.now()}`,
        title: `Đã bổ sung hồ sơ đề xuất "${res.proposal.partnerName}" — Chờ ${nextRoleLabel} (${project.code})`,
        message: `${currentUser.name} đã bổ sung đủ thông tin cho đề xuất "${res.proposal.partnerName}" (${formatVND(res.proposal.amount)}). ${nextRoleLabel} vui lòng tiếp tục lập PO & Hợp đồng.`,
        type: 'info',
        targetRoles: acctDelegated
          ? ['ACCOUNTANT', 'PURCHASING', 'PM', 'SUPER_ADMIN']
          : ['PURCHASING', 'PM', 'SUPER_ADMIN'],
        targetUserIds: Array.from(
          new Set([project.leadPmId ?? '', ...activeAccountantIds].filter(Boolean))
        ),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      const pmTargetRoles: RoleId[] = project.leadPmId
        ? ['PM']
        : ['PM', 'SUPER_ADMIN'];
      const pmTargetUserIds = project.leadPmId
        ? [project.leadPmId]
        : state.users
            .filter((u) => u.status === 'ACTIVE' && u.role === 'SUPER_ADMIN')
            .map((u) => u.id);
      dispatchAppNotification({
        id: `n-field-po-resub-pm-${proposalId}-${Date.now()}`,
        title: `Giám sát đã chỉnh sửa & gửi lại đề xuất "${res.proposal.partnerName}" chờ PM duyệt — ${project.code}`,
        message: `${currentUser.name} đã cập nhật lại đề xuất "${res.proposal.partnerName}" (${formatVND(res.proposal.amount)}) và gửi lại PM phụ trách phê duyệt.`,
        type: 'warning',
        targetRoles: pmTargetRoles,
        targetUserIds: Array.from(new Set(pmTargetUserIds.filter(Boolean))),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: proposalId,
        targetSubTab: 'PO',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleReviewFieldPoProposalAdvance = async (
    projectId: string,
    proposalId: string,
    decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    return handleReviewFieldPoProposalByPm(
      projectId,
      proposalId,
      decision === 'APPROVE_ADVANCE' ? 'APPROVE' : 'APPROVE_REDIRECT_NEW_FUND',
      note
    );
  };

  const handleCreateSiteAdvance = async (
    projectId: string,
    payload: CreateSiteAdvancePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = createSiteAdvanceRequest(project, currentUser, payload);
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-site-adv-new-${res.advance.id}`,
      title: `Đề xuất Tạm ứng công trường chờ PM duyệt — ${project.code}`,
      message: `${currentUser.name} đề xuất tạm ứng ${formatVND(res.advance.requestedAmount)} cho "${res.advance.description}".`,
      type: 'warning',
      targetRoles: ['PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
      targetUserIds: [project.leadPmId ?? '', project.directorId ?? '', project.createdById].filter(
        Boolean
      ),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleReviewSiteAdvance = async (
    projectId: string,
    advanceId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = reviewSiteAdvanceByPm(project, currentUser, advanceId, decision, note);
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    if (decision === 'APPROVE') {
      dispatchAppNotification({
        id: `n-site-adv-app-${advanceId}-${Date.now()}`,
        title: `Đề xuất Tạm ứng đã duyệt chờ Kế toán giải ngân — ${project.code}`,
        message: `${currentUser.name} đã duyệt tạm ứng ${formatVND(res.advance.requestedAmount)} cho "${res.advance.description}" (${res.advance.createdByName}).`,
        type: 'info',
        targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN'],
        targetUserIds: [res.advance.createdById].filter(Boolean),
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      dispatchAppNotification({
        id: `n-site-adv-rej-${advanceId}-${Date.now()}`,
        title: `Đề xuất Tạm ứng bị từ chối — ${project.code}`,
        message: `${currentUser.name} đã từ chối đề xuất "${res.advance.description}": ${res.advance.pmRejectionReason || ''}.`,
        type: 'danger',
        targetRoles: ['SITE_SUPERVISOR'],
        targetUserIds: [res.advance.createdById].filter(Boolean),
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleDisburseSiteAdvance = async (
    projectId: string,
    advanceId: string,
    payload: DisburseSiteAdvancePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = accountantDisburseSiteAdvance(project, currentUser, advanceId, payload);
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const adv = res.advance;
    const expenseId = adv.linkedExpenseId || `exp-adv-${adv.id}`;
    const advExpense: ExpenseItem = {
      id: expenseId,
      category: 'Chi phí khác',
      description: `[Tạm ứng công trường] ${adv.description}`,
      preTaxAmount: adv.disbursedAmount ?? adv.requestedAmount,
      vatPercent: 0,
      tncnPercent: 0,
      approvalStatus: 'Đã duyệt',
      enteredBy: adv.createdByName,
      enteredByRole: adv.createdByRole,
      attachmentName: adv.disbursedVoucherName || adv.disbursedVoucherNumber || 'UNC Tạm ứng',
      attachmentUrl: adv.disbursedVoucherUrl,
      date: adv.disbursedDate || new Date().toISOString().slice(0, 10),
    };

    const expDbRes = await upsertChiPhiExpenseDirect(projectId, advExpense);
    if (!expDbRes.ok) return { ok: false, error: expDbRes.error };

    const existingExp = project.expenses.some((e) => e.id === expenseId);
    const nextExpenses = existingExp
      ? project.expenses.map((e) => (e.id === expenseId ? advExpense : e))
      : [...project.expenses, advExpense];

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
      expenses: nextExpenses,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-site-adv-disb-${advanceId}-${Date.now()}`,
      title: `Đã giải ngân Tạm ứng công trường — ${project.code}`,
      message: `${currentUser.name} đã chi tạm ứng ${formatVND(adv.disbursedAmount ?? 0)} cho "${adv.description}". Đã mở theo dõi hoàn ứng.`,
      type: 'success',
      targetRoles: ['PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
      targetUserIds: [adv.createdById, project.leadPmId ?? ''].filter(Boolean),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleSubmitSiteAdvanceSettlement = async (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = submitSiteAdvanceSettlement(project, currentUser, advanceId, payload);
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const summary = computeAdvanceReconciliation(res.advance, updatedProj);
    dispatchAppNotification({
      id: `n-site-adv-settle-${advanceId}-${Date.now()}`,
      title: `Hồ sơ hoàn ứng công trường mới — ${project.code}`,
      message: `${currentUser.name} đã gửi hồ sơ hoàn ứng "${res.advance.description}" · Đã chi thực tế ${formatVND(summary.totalActualSpent)} / Tạm ứng ${formatVND(summary.disbursedAmount)}.`,
      type: 'warning',
      targetRoles:
        summary.overageAmount > 0
          ? ['ACCOUNTANT', 'PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN']
          : ['ACCOUNTANT', 'SUPER_ADMIN'],
      targetUserIds: [project.leadPmId ?? '', project.createdById].filter(Boolean),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleSaveSiteAdvanceDraft = async (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = saveSiteAdvanceExpenseDraft(project, currentUser, advanceId, payload);
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleReconcileSiteAdvance = async (
    projectId: string,
    advanceId: string,
    action:
      | 'CONFIRM_SURPLUS_RETURNED'
      | 'PM_APPROVE_OVERAGE'
      | 'CONFIRM_OVERAGE_PAID'
      | 'CONFIRM_EXACT_SETTLED',
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = reconcileSiteAdvanceDifference(
      project,
      currentUser,
      advanceId,
      action,
      note
    );
    if (!res.ok || !res.advance || !res.advances) {
      return { ok: false, error: res.error };
    }

    const adv = res.advance;
    const summary = computeAdvanceReconciliation(adv, project);
    let nextExpenses = project.expenses;

    if (adv.status === 'SETTLED') {
      const expenseId = adv.linkedExpenseId || `exp-adv-${adv.id}`;
      const existingExp = project.expenses.find((e) => e.id === expenseId);
      const settledExpense: ExpenseItem = existingExp
        ? {
            ...existingExp,
            description: `[Tạm ứng đã hoàn ứng] ${adv.description}`,
            preTaxAmount: summary.totalActualSpent,
            approvalStatus: 'Đã duyệt',
          }
        : {
            id: expenseId,
            category: 'Chi phí khác',
            description: `[Tạm ứng đã hoàn ứng] ${adv.description}`,
            preTaxAmount: summary.totalActualSpent,
            vatPercent: 0,
            tncnPercent: 0,
            approvalStatus: 'Đã duyệt',
            enteredBy: adv.createdByName,
            enteredByRole: adv.createdByRole,
            attachmentName: adv.disbursedVoucherName || 'Hoàn ứng công trường',
            attachmentUrl: adv.settlementAttachments?.[0]?.url ?? adv.disbursedVoucherUrl,
            date: adv.disbursedDate || new Date().toISOString().slice(0, 10),
          };

      const expDbRes = await upsertChiPhiExpenseDirect(projectId, settledExpense);
      if (!expDbRes.ok) return { ok: false, error: expDbRes.error };

      nextExpenses = existingExp
        ? project.expenses.map((e) => (e.id === expenseId ? settledExpense : e))
        : [...project.expenses, settledExpense];
    }

    const updatedProj: Project = {
      ...project,
      siteAdvances: res.advances,
      expenses: nextExpenses,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-site-adv-rec-${advanceId}-${action}-${Date.now()}`,
      title:
        action === 'PM_APPROVE_OVERAGE'
          ? `Giám đốc đã duyệt chi bổ sung vượt tạm ứng — ${project.code}`
          : `Đã tất toán hoàn ứng công trường — ${project.code}`,
      message:
        action === 'PM_APPROVE_OVERAGE'
          ? `${currentUser.name} đã duyệt chi bổ sung ${formatVND(summary.overageAmount)} cho "${adv.description}". Chờ Kế toán thanh toán bổ sung.`
          : `${currentUser.name} đã xác nhận hoàn ứng "${adv.description}" với tổng thực chi ${formatVND(summary.totalActualSpent)}.`,
      type: action === 'PM_APPROVE_OVERAGE' ? 'info' : 'success',
      targetRoles:
        action === 'PM_APPROVE_OVERAGE'
          ? ['ACCOUNTANT', 'SUPER_ADMIN']
          : ['PM', 'PROJECT_DIRECTOR', 'SUPER_ADMIN'],
      targetUserIds: [adv.createdById].filter(Boolean),
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleUpdateLinkedContract = async (
    projectId: string,
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (
      currentUser.role !== 'SUPER_ADMIN' &&
      !canManagePurchaseOrders(currentUser, project)
    ) {
      return { ok: false, error: 'Bạn không có quyền chỉnh sửa hợp đồng liên kết PO.' };
    }

    const res = updateLinkedContract(
      project.purchaseOrders ?? [],
      currentUser,
      poId,
      updates
    );
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      purchaseOrders: res.purchaseOrders,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    if ((res.changedFields?.length ?? 0) > 0) {
      const po = res.purchaseOrder;
      const diffText = res
        .changedFields!.slice(0, 4)
        .map((c) => `${c.fieldLabel}: "${c.oldValue}" → "${c.newValue}"`)
        .join('; ');
      dispatchAppNotification({
        id: `n-ctr-edit-${poId}-${Date.now()}`,
        title: `Chỉnh sửa Hợp đồng sau Hoàn thành (${po.contractNumber || po.poNumber}) — ${project.code}`,
        message: `${currentUser.name} đã sửa thông tin hợp đồng với "${po.partnerName}": ${diffText}.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT'],
        targetUserIds: [project.createdById].filter(Boolean),
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: poId,
        targetSubTab: 'CONTRACT',
        createdAt: new Date().toISOString(),
        read: false,
      });
    }
    return { ok: true };
  };

  const handleCompleteLinkedContract = async (
    projectId: string,
    poId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (
      currentUser.role !== 'SUPER_ADMIN' &&
      !canManagePurchaseOrders(currentUser, project)
    ) {
      return { ok: false, error: 'Bạn không có quyền xác nhận Hoàn thành hợp đồng.' };
    }

    const res = completeLinkedContract(project.purchaseOrders ?? [], currentUser, poId);
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const kt02Sync = syncPurchaseOrderToKt02(
      res.purchaseOrder,
      project.kt02Entries ?? [],
      currentUser,
      undefined,
      project.paymentRequests ?? []
    );
    const updatedContractors = res.purchaseOrder.linkedContractorId
      ? (project.contractors ?? []).map((c) =>
          c.id === res.purchaseOrder!.linkedContractorId
            ? {
                ...c,
                status: 'Đã lập HĐ & Tạm ứng' as const,
                contractPreparedAt: new Date().toISOString(),
                contractPreparedBy: currentUser.name,
              }
            : c
        )
      : project.contractors;

    const baseUpdatedProj: Project = {
      ...project,
      purchaseOrders: res.purchaseOrders,
      kt02Entries: kt02Sync.entries,
      contractors: updatedContractors,
    };
    const updatedProj = reconcileAndNotifyContractorMilestones(project, baseUpdatedProj);

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-ctr-done-${poId}-${Date.now()}`,
      title: `Chờ Kế toán duyệt in Hợp đồng ${res.purchaseOrder.contractNumber || res.purchaseOrder.poNumber} — ${project.code}`,
      message: `${currentUser.name} đã gửi hợp đồng với "${res.purchaseOrder.partnerName}" sang Kế toán rà soát & xác nhận cho phép in PDF.`,
      type: 'warning',
      targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
      targetUserIds: [project.createdById].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'CONTRACT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleSkipLinkedContract = async (
    projectId: string,
    poId: string,
    reason?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (
      currentUser.role !== 'SUPER_ADMIN' &&
      !canManagePurchaseOrders(currentUser, project)
    ) {
      return { ok: false, error: 'Bạn không có quyền bỏ qua bước Hợp đồng.' };
    }

    const res = skipLinkedContractOnPo(
      project.purchaseOrders ?? [],
      currentUser,
      poId,
      reason
    );
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      purchaseOrders: res.purchaseOrders,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleAccountantApproveContractPrint = async (
    projectId: string,
    poId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canAccountantApproveContractPrint(currentUser, project)) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc công ty mới có quyền duyệt cho phép in PDF Hợp đồng.',
      };
    }

    const res = accountantApproveContractForPrint(
      project.purchaseOrders ?? [],
      currentUser,
      poId
    );
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      purchaseOrders: res.purchaseOrders,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-ctr-print-ok-${poId}-${Date.now()}`,
      title: `Kế toán đã duyệt in PDF Hợp đồng ${res.purchaseOrder.contractNumber || res.purchaseOrder.poNumber} — ${project.code}`,
      message: `${currentUser.name} đã xác nhận duyệt hợp đồng "${res.purchaseOrder.partnerName}". Đã tắt nền vàng và mở khóa xuất file PDF sạch.`,
      type: 'success',
      targetRoles: ['PURCHASING', 'SUPER_ADMIN', 'PROJECT_DIRECTOR'],
      targetUserIds: [project.createdById, project.leadPmId ?? ''].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'CONTRACT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleAccountantReturnContract = async (
    projectId: string,
    poId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực người dùng.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    if (!canAccountantApproveContractPrint(currentUser, project)) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc công ty mới có quyền trả lại Hợp đồng cho Purchasing.',
      };
    }

    const res = accountantReturnContractToPurchasing(
      project.purchaseOrders ?? [],
      currentUser,
      poId,
      reason
    );
    if (!res.ok || !res.purchaseOrders || !res.purchaseOrder) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = {
      ...project,
      purchaseOrders: res.purchaseOrders,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) return { ok: false, error: dbRes.error };

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-ctr-return-${poId}-${Date.now()}`,
      title: `Kế toán trả lại Hợp đồng ${res.purchaseOrder.contractNumber || res.purchaseOrder.poNumber} — ${project.code}`,
      message: `${currentUser.name} đã trả lại hợp đồng "${res.purchaseOrder.partnerName}" cho Purchasing chỉnh sửa. Lý do: ${reason.trim()}.`,
      type: 'warning',
      targetRoles: ['PURCHASING', 'SUPER_ADMIN'],
      targetUserIds: [project.createdById, project.leadPmId ?? ''].filter(Boolean),
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: poId,
      targetSubTab: 'CONTRACT',
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleDirectAdjustPenalty = async (
    projectId: string,
    amount: number,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Phiên đăng nhập không hợp lệ.' };
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const isSuperAdminClosedUnlock =
      currentUser.role === 'SUPER_ADMIN' &&
      (target.stage === 'COMPLETED' ||
        target.bonusSettlement?.status === 'PAID' ||
        Boolean(target.bonusSettlement) ||
        Boolean(target.handoverAccepted) ||
        Boolean(target.completedDate));

    const targetForAdjust: Project = isSuperAdminClosedUnlock
      ? {
          ...target,
          stage: 'IN_EXECUTION',
          handoverAccepted: false,
          completedDate: undefined,
          bonusSettlement: undefined,
        }
      : target;

    const result = applyDirectPenaltyAdjustment(
      targetForAdjust,
      currentUser,
      state.users,
      amount,
      reason
    );
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const restoredProject: Project = isSuperAdminClosedUnlock
      ? {
          ...result.project,
          stage: target.stage,
          handoverAccepted: target.handoverAccepted,
          completedDate: target.completedDate,
        }
      : result.project;

    const recalculatedSettlement =
      target.bonusSettlement || isProjectBonusSettled(restoredProject)
        ? buildProjectBonusSettlement(
            restoredProject,
            state.users,
            { id: currentUser.id, name: currentUser.name },
            target.bonusSettlement?.generatedAt || new Date().toISOString()
          )
        : undefined;

    const updatedProj: Project = {
      ...restoredProject,
      ...(recalculatedSettlement ? { bonusSettlement: recalculatedSettlement } : {}),
    };

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return dbRes;
    }

    latestProjectsByIdRef.current[projectId] = updatedProj;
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

  const persistThreeFlowExpenseChange = async (
    project: Project,
    updatedExpense: ExpenseItem,
    savedDntt?: OtherExpenseDnttData
  ): Promise<{ ok: boolean; error?: string; updatedProject?: Project }> => {
    const dbExpRes = await upsertChiPhiExpenseDirect(project.id, updatedExpense);
    if (!dbExpRes.ok) {
      return dbExpRes;
    }

    const exists = project.expenses.some((e) => e.id === updatedExpense.id);
    const nextExpenses = exists
      ? project.expenses.map((e) => (e.id === updatedExpense.id ? updatedExpense : e))
      : [...project.expenses, updatedExpense];

    const effectiveDntt = savedDntt ?? updatedExpense.dntt;
    const nextOtherDntts = {
      ...(project.otherExpenseDntts ?? {}),
      ...(effectiveDntt ? { [updatedExpense.id]: effectiveDntt } : {}),
    };

    const updatedProj: Project = {
      ...project,
      expenses: nextExpenses,
      otherExpenseDntts: nextOtherDntts,
    };

    const dbProjRes = await updateDuAnDirect(updatedProj);
    if (!dbProjRes.ok) {
      return dbProjRes;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === project.id ? updatedProj : p)),
    }));
    return { ok: true, updatedProject: updatedProj };
  };

  const handleCreateThreeFlowExpense = async (
    projectId: string,
    payload: CreateThreeFlowExpensePayload
  ): Promise<{ ok: boolean; error?: string; expense?: ExpenseItem }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = createThreeFlowExpenseItem(project, currentUser, payload);
    if (!res.ok || !res.expense) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense);
    if (!saved.ok) return { ok: false, error: saved.error };

    const exp = res.expense;
    const amountAfterTax = calculateExpenseAfterTax(exp);
    const activeSuperAdminIds = state.users
      .filter((u) => u.status === 'ACTIVE' && u.role === 'SUPER_ADMIN')
      .map((u) => u.id);

    if (exp.workflowStatus === 'PENDING_LEADER_APPROVAL') {
      const leaderIds = Array.from(
        new Set([
          ...activeSuperAdminIds,
          ...(project.directorId ? [project.directorId] : []),
        ])
      );
      dispatchAppNotification({
        id: `n-3f-new-${exp.id}`,
        title:
          exp.flowType === 'COMPANY_PREPAID'
            ? `Xác nhận khoản Công ty đã chi trước (TH2) — ${project.code}`
            : `Đề xuất xin chi mới (TH1) chờ duyệt — ${project.code}`,
        message: `${currentUser.name} gửi đề xuất "${exp.description}" (${formatVND(amountAfterTax)})${
          exp.flowType === 'COMPANY_PREPAID'
            ? ` · Công ty đã chi ngày ${exp.companyPrepaidDate || exp.date}.`
            : '.'
        }`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR'],
        targetUserIds: leaderIds.length > 0 ? leaderIds : undefined,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE') {
      dispatchAppNotification({
        id: `n-3f-acct-disb-${exp.id}`,
        title: `Đã duyệt xin chi (TH1) — Chờ Kế toán lập ĐNTT & Giải ngân (${project.code})`,
        message: `${currentUser.name} đã duyệt khoản chi "${exp.description}" (${formatVND(amountAfterTax)}). Đề nghị Kế toán lập Phiếu ĐNTT và giải ngân.`,
        type: 'warning',
        targetRoles: ['ACCOUNTANT'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD') {
      dispatchAppNotification({
        id: `n-3f-acct-rec-${exp.id}`,
        title: `CHỈ GHI NHẬN HẠCH TOÁN — KHÔNG CHI TIỀN LẠI (${project.code})`,
        message: `${currentUser.name} đã xác nhận khoản Công ty đã chi trước "${exp.description}" (${formatVND(amountAfterTax)} · Ngày chi ${exp.companyPrepaidDate || exp.date}). Kế toán lập ĐNTT đối chiếu sổ quỹ & ghi nhận dự án.`,
        type: 'warning',
        targetRoles: ['ACCOUNTANT'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (exp.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK') {
      dispatchAppNotification({
        id: `n-3f-doc-chk-${exp.id}`,
        title: `Đề nghị hoàn ứng (TH3) chờ Kế toán kiểm tra chứng từ — ${project.code}`,
        message: `${currentUser.name} đề nghị hoàn ứng khoản "${exp.description}" (${formatVND(amountAfterTax)}) kèm ${exp.receiptAttachments?.length ?? 1} chứng từ. Kế toán vui lòng kiểm tra & lập ĐNTT.`,
        type: 'info',
        targetRoles: ['ACCOUNTANT'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true, expense: exp };
  };

  const handleLeaderReviewOtherExpense = async (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = leaderReviewOtherExpense(
      project,
      currentUser,
      expense,
      decision,
      rejectionReason
    );
    if (!res.ok || !res.expense) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense);
    if (!saved.ok) return { ok: false, error: saved.error };

    const updatedExp = res.expense;
    const amountAfterTax = calculateExpenseAfterTax(updatedExp);

    if (decision === 'APPROVE') {
      if (updatedExp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE') {
        dispatchAppNotification({
          id: `n-3f-approved-disb-${expenseId}-${Date.now()}`,
          title: `Đã duyệt xin chi (TH1) — Chờ Kế toán lập ĐNTT & Giải ngân (${project.code})`,
          message: `${currentUser.name} đã phê duyệt "${updatedExp.description}" (${formatVND(amountAfterTax)}). Chuyển Kế toán lập Phiếu ĐNTT, chuyển khoản và xác nhận giải ngân.`,
          type: 'warning',
          targetRoles: ['ACCOUNTANT'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        });
      } else if (updatedExp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD') {
        dispatchAppNotification({
          id: `n-3f-approved-rec-${expenseId}-${Date.now()}`,
          title: `CHỈ GHI NHẬN HẠCH TOÁN — KHÔNG CHI TIỀN LẠI (${project.code})`,
          message: `${currentUser.name} đã xác nhận khoản Công ty chi trước "${updatedExp.description}" (${formatVND(amountAfterTax)} · Ngày chi ${updatedExp.companyPrepaidDate || updatedExp.date}). Chuyển Kế toán lập ĐNTT hạch toán.`,
          type: 'warning',
          targetRoles: ['ACCOUNTANT'],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        });
      }
    } else {
      dispatchAppNotification({
        id: `n-3f-rejected-${expenseId}-${Date.now()}`,
        title: `Khoản chi bị từ chối — ${project.code}`,
        message: `${currentUser.name} đã từ chối khoản chi "${updatedExp.description}". Lý do: ${updatedExp.rejectionReason || 'Không đạt yêu cầu'}.`,
        type: 'danger',
        targetRoles: ['PM', 'SITE_SUPERVISOR', 'PROJECT_DIRECTOR', 'ACCOUNTANT'],
        targetUserIds: updatedExp.enteredById ? [updatedExp.enteredById] : undefined,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true };
  };

  const handleAccountantCheckTh3Docs = async (
    projectId: string,
    expenseId: string,
    decision: 'NEED_MORE_DOCS' | 'SUBMIT_DNTT_TO_DIRECTOR',
    payload: {
      reason?: string;
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = accountantCheckTh3Docs(
      project,
      currentUser,
      expense,
      decision,
      payload,
      state.users
    );
    if (!res.ok || !res.expense) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense, res.dntt);
    if (!saved.ok) return { ok: false, error: saved.error };

    if (decision === 'NEED_MORE_DOCS') {
      dispatchAppNotification({
        id: `n-3f-need-docs-${expenseId}-${Date.now()}`,
        title: `Yêu cầu bổ sung chứng từ hoàn ứng — ${project.code}`,
        message: `Kế toán ${currentUser.name} trả lại đề xuất "${res.expense.description}" để bổ sung chứng từ: ${res.expense.docReturnReason || ''}.`,
        type: 'danger',
        targetRoles: ['PM', 'SITE_SUPERVISOR', 'PROJECT_DIRECTOR'],
        targetUserIds: res.expense.enteredById ? [res.expense.enteredById] : undefined,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else if (res.dntt) {
      dispatchAppNotification({
        id: `n-3f-dir-dntt-${expenseId}-${Date.now()}`,
        title: `Chờ Giám đốc duyệt ĐNTT hoàn ứng (${res.dntt.requestNumber}) — ${project.code}`,
        message: `Kế toán ${currentUser.name} đã kiểm tra chứng từ đạt & lập Phiếu ĐNTT hoàn ứng ${formatVND(res.dntt.totalAmount)} cho ${res.dntt.recipientName} (${res.expense.description}). Kính trình Giám đốc phê duyệt.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true };
  };

  const handleResubmitTh3Docs = async (
    projectId: string,
    expenseId: string,
    payload: { attachments: OtherExpenseAttachment[]; note?: string }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = resubmitTh3DocsByProposer(project, currentUser, expense, payload);
    if (!res.ok || !res.expense) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense);
    if (!saved.ok) return { ok: false, error: saved.error };

    dispatchAppNotification({
      id: `n-3f-resub-${expenseId}-${Date.now()}`,
      title: `Đã bổ sung chứng từ hoàn ứng (TH3) — ${project.code}`,
      message: `${currentUser.name} đã tải bổ sung chứng từ cho "${res.expense.description}" và gửi lại Kế toán kiểm tra.`,
      type: 'info',
      targetRoles: ['ACCOUNTANT'],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleDirectorReviewTh3Dntt = async (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = directorReviewTh3Dntt(currentUser, expense, decision, rejectionReason);
    if (!res.ok || !res.expense) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense, res.dntt);
    if (!saved.ok) return { ok: false, error: saved.error };

    if (decision === 'APPROVE') {
      dispatchAppNotification({
        id: `n-3f-dir-app-${expenseId}-${Date.now()}`,
        title: `Giám đốc đã duyệt ĐNTT hoàn ứng — ${project.code}`,
        message: `${currentUser.name} đã phê duyệt chi hoàn ứng cho "${res.expense.description}" (${formatVND(res.dntt?.totalAmount ?? calculateExpenseAfterTax(res.expense))}). Chuyển Kế toán chuyển khoản trả ${res.expense.recipientName || res.expense.enteredBy}.`,
        type: 'success',
        targetRoles: ['ACCOUNTANT'],
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    } else {
      dispatchAppNotification({
        id: `n-3f-dir-rej-${expenseId}-${Date.now()}`,
        title: `Từ chối ĐNTT hoàn ứng — ${project.code}`,
        message: `${currentUser.name} đã từ chối ĐNTT hoàn ứng "${res.expense.description}". Lý do: ${res.expense.rejectionReason || ''}.`,
        type: 'danger',
        targetRoles: ['ACCOUNTANT', 'PM', 'SITE_SUPERVISOR'],
        targetUserIds: res.expense.enteredById ? [res.expense.enteredById] : undefined,
        projectId,
        createdAt: new Date().toISOString(),
        read: false,
      });
    }

    return { ok: true };
  };

  const handleSaveOtherExpenseDntt = async (
    projectId: string,
    expenseId: string,
    dnttInput: OtherExpenseDnttData,
    uncAttachments: OtherExpenseAttachment[]
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = saveOtherExpenseDnttDraft(
      project,
      currentUser,
      expense,
      dnttInput,
      uncAttachments
    );
    if (!res.ok || !res.expense || !res.dntt) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense, res.dntt);
    if (!saved.ok) return { ok: false, error: saved.error };

    return { ok: true };
  };

  const handleFinalizeOtherExpense = async (
    projectId: string,
    expenseId: string,
    payload: {
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
      voucherNo?: string;
      completedDate?: string;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };
    const expense = project.expenses.find((e) => e.id === expenseId);
    if (!expense) return { ok: false, error: 'Không tìm thấy khoản chi.' };

    const res = accountantFinalizeOtherExpense(
      project,
      currentUser,
      expense,
      payload,
      state.users
    );
    if (!res.ok || !res.expense || !res.dntt) {
      return { ok: false, error: res.error };
    }

    const saved = await persistThreeFlowExpenseChange(project, res.expense, res.dntt);
    if (!saved.ok) return { ok: false, error: saved.error };

    const recipients = getOtherExpenseCompletionRecipients(
      project,
      res.expense,
      state.users
    );
    dispatchAppNotification({
      id: `n-3f-done-${expenseId}-${Date.now()}`,
      title: `Hoàn tất xử lý & Ghi nhận chi phí — ${project.code}`,
      message:
        res.completionNotificationMessage ??
        `Khoản chi ${res.expense.description} (${formatVND(res.dntt.totalAmount)} - ${res.dntt.requestNumber}) tại dự án ${project.name} đã được Kế toán ${currentUser.name} hoàn tất xử lý và ghi nhận chính thức vào chi phí dự án.`,
      type: 'success',
      targetRoles: recipients.targetRoles,
      targetUserIds:
        recipients.targetUserIds.length > 0 ? recipients.targetUserIds : undefined,
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
  };

  const handleApproveExpense = async (
    projectId: string,
    expenseId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const project = state.projects.find((p) => p.id === projectId);
    const expense = project?.expenses.find((e) => e.id === expenseId);
    if (project && expense && expense.workflowStatus) {
      return handleLeaderReviewOtherExpense(projectId, expenseId, 'APPROVE');
    }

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
    const project = state.projects.find((p) => p.id === projectId);
    const expense = project?.expenses.find((e) => e.id === expenseId);
    if (project && expense && expense.workflowStatus) {
      return handleLeaderReviewOtherExpense(
        projectId,
        expenseId,
        'REJECT',
        'Không phê duyệt đề xuất chi'
      );
    }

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
    if (
      !currentUser ||
      (currentUser.role !== 'ACCOUNTANT' && currentUser.role !== 'SUPER_ADMIN')
    ) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền cập nhật Giá trị Phát sinh & Quyết toán.',
      };
    }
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
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        materials: [...targetProject.materials, item],
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
      return;
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, materials: [...p.materials, item] } : p
      ),
    }));
  };

  const handleUpdateMaterial = (projectId: string, updatedItem: MaterialItem) => {
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        materials: targetProject.materials.map((m) =>
          m.id === updatedItem.id ? updatedItem : m
        ),
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
      return;
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              materials: p.materials.map((m) =>
                m.id === updatedItem.id ? updatedItem : m
              ),
            }
          : p
      ),
    }));
  };

  const handleUpdateMaterialApproval = (
    projectId: string,
    materialId: string,
    decision: MaterialApprovalDecision | undefined
  ) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const actorName = currentUser?.name || 'Người duyệt';
    const targetProject = state.projects.find((p) => p.id === projectId);

    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        materials: targetProject.materials.map((m) =>
          m.id === materialId
            ? applyMaterialApprovalDecision(m, decision, actorName, todayStr)
            : m
        ),
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));

      if (currentUser && isExternalPartner(currentUser) && decision) {
        const materialItem = targetProject.materials.find((m) => m.id === materialId);
        dispatchAppNotification(
          {
            id: `n-mat-approval-${materialId}-${Date.now()}`,
            title: `Phê duyệt vật liệu (${decision}) — ${targetProject.code}`,
            message: `${currentUser.name} (${getRoleLabel(currentUser.role)}) đã chọn "${decision}" cho vật liệu "${materialItem?.nameAndSpec ?? materialId}".`,
            type: decision === 'YES' ? 'success' : 'warning',
            targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'],
            targetUserIds: [
              targetProject.leadPmId,
              targetProject.directorId,
              ...(targetProject.teamMemberIds ?? []),
            ].filter((id): id is string => Boolean(id)),
            projectId,
            createdAt: new Date().toISOString(),
            read: false,
          },
          state.users
        );
      }
      return;
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              materials: p.materials.map((m) =>
                m.id === materialId
                  ? applyMaterialApprovalDecision(m, decision, actorName, todayStr)
                  : m
              ),
            }
          : p
      ),
    }));
  };

  const handleUpdateMaterialStatus = (
    projectId: string,
    materialId: string,
    status: MaterialOrderStatus
  ) => {
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        materials: targetProject.materials.map((m) =>
          m.id === materialId ? { ...m, status } : m
        ),
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
      return;
    }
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
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        samples: [...targetProject.samples, sample],
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
      return;
    }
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
    status: SampleApprovalStatus,
    feedback?: string,
    approver?: string
  ) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const targetProject = state.projects.find((p) => p.id === projectId);
    const nextApprover =
      approver?.trim() ||
      (currentUser && isExternalPartner(currentUser) ? currentUser.name : undefined);
    const nextDecision = resolveSampleDecision({ status });

    if (targetProject) {
      const updatedProj: Project = {
        ...targetProject,
        samples: targetProject.samples.map((s) =>
          s.id === sampleId
            ? {
                ...s,
                status,
                approvalDecision: nextDecision,
                submittedDate:
                  status !== 'Chưa trình' && !s.submittedDate ? todayStr : s.submittedDate,
                approvedDate:
                  status === 'Đã duyệt - Approved' ? todayStr : '',
                approverName:
                  nextApprover ||
                  (status === 'Đã duyệt - Approved' && !s.approverName
                    ? currentUser?.name || 'Đại diện Chủ đầu tư'
                    : s.approverName),
                clientFeedback: feedback !== undefined ? feedback : s.clientFeedback,
              }
            : s
        ),
      };
      void updateDuAnDirect(updatedProj);
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));

      if (currentUser && isExternalPartner(currentUser)) {
        const sampleItem = targetProject.samples.find((s) => s.id === sampleId);
        dispatchAppNotification(
          {
            id: `n-sample-client-${sampleId}-${Date.now()}`,
            title: `Đối tác phản hồi mẫu vật tư — ${targetProject.code}`,
            message: `${currentUser.name} (${getRoleLabel(currentUser.role)}) đã chuyển mẫu "${sampleItem?.materialAndSpec ?? sampleItem?.sampleCode ?? sampleId}" sang "${status}"${feedback ? `. Ghi chú: ${feedback}` : ''}.`,
            type: status === 'Đã duyệt - Approved' ? 'success' : 'warning',
            targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'],
            targetUserIds: [
              targetProject.leadPmId,
              targetProject.directorId,
              ...(targetProject.teamMemberIds ?? []),
            ].filter((id): id is string => Boolean(id)),
            projectId,
            createdAt: new Date().toISOString(),
            read: false,
          },
          state.users
        );
      }
      return;
    }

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
                        nextApprover ||
                        (status === 'Đã duyệt - Approved' && !s.approverName
                          ? 'Đại diện Chủ đầu tư'
                          : s.approverName),
                      clientFeedback: feedback !== undefined ? feedback : s.clientFeedback,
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
    const safeProgress = Math.max(
      0,
      Math.min(100, Math.round(Number.isFinite(actualProgress) ? actualProgress : 0))
    );
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              scheduleTasks: p.scheduleTasks.map((t) =>
                t.id === taskId ? { ...t, actualProgress: safeProgress } : t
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

  const handleAddDailyReport = async (
    projectId: string,
    report: DailyProgressReport
  ): Promise<{ ok: boolean; error?: string }> => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' };

    const normalizedReport: DailyProgressReport = {
      ...report,
      createdAt: report.createdAt ?? new Date().toISOString(),
      reporterId: report.reporterId ?? currentUser?.id,
    };

    const existing = project.dailyReports ?? [];
    const merged = [
      normalizedReport,
      ...existing.filter((r) => r.id !== normalizedReport.id),
    ].sort((a, b) => {
      const dateCmp = String(b.date ?? '').localeCompare(String(a.date ?? ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.createdAt ?? b.id ?? '').localeCompare(String(a.createdAt ?? a.id ?? ''));
    });

    const nextLayoutUrl = normalizedReport.layoutMapUrl || project.dailyReportLayoutUrl;
    const layoutChanged = Boolean(
      normalizedReport.layoutMapUrl && normalizedReport.layoutMapUrl !== project.dailyReportLayoutUrl
    );

    const updatedProj: Project = {
      ...project,
      dailyReports: merged,
      dailyReportLayoutUrl: nextLayoutUrl,
    };

    // Directly persist bao_cao_ngay to Supabase (and sample_header._dailyReportLayoutUrl when updated)
    const dbRes = layoutChanged
      ? await updateDuAnDirect(updatedProj)
      : await updateDuAnDailyReportsDirect(projectId, merged);

    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const dateDisplay = normalizedReport.date
      ? normalizedReport.date.split('-').reverse().join('/')
      : '';
    dispatchAppNotification({
      id: `n-daily-report-${normalizedReport.id}`,
      title: `Báo cáo tiến độ ngày ${dateDisplay} — ${project.code}`,
      message: `${normalizedReport.reporterName} đã hoàn tất Daily Report ngày ${dateDisplay} cho công trình "${project.name}"${
        typeof normalizedReport.actualProgressPercent === 'number'
          ? ` (Tiến độ thực tế: ${normalizedReport.actualProgressPercent}%)`
          : ''
      }${normalizedReport.pdfUrl ? ' kèm file PDF chuẩn Nikkoh.' : '.'}`,
      type: 'info',
      targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM'],
      targetUserIds: [project.leadPmId ?? '', project.directorId ?? '', project.createdById].filter(
        Boolean
      ),
      projectId,
      targetTab: 'schedule',
      targetEntityId: normalizedReport.id,
      createdAt: new Date().toISOString(),
      read: false,
    });

    return { ok: true };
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
                      status:
                        inc.status === 'Đã khắc phục' || inc.status === 'Đã hoàn thành'
                          ? 'Đang xử lý'
                          : 'Đã hoàn thành',
                      resolvedAt:
                        inc.status === 'Đã khắc phục' || inc.status === 'Đã hoàn thành'
                          ? undefined
                          : todayStr,
                    }
                  : inc
              ),
            }
          : p
      ),
    }));
  };

  const handleToggleAllowPmWarranty = (projectId: string, allow: boolean) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    const result = applyToggleAllowPmManageWarranty(target, currentUser, allow);
    if (!result.ok || !result.project) return;
    const updatedProj = result.project;

    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    if (updatedProj.leadPmId) {
      dispatchAppNotification(
        {
          id: `n-war-deleg-${projectId}-${Date.now()}`,
          title: allow
            ? `Đã giao quyền quản lý bảo hành — ${updatedProj.code}`
            : `Đã thu hồi quyền quản lý bảo hành — ${updatedProj.code}`,
          message: allow
            ? `${currentUser.name} đã giao quyền tạo phiếu bảo hành và phân công Giám sát cho bạn tại dự án ${updatedProj.name}.`
            : `${currentUser.name} đã thu hồi quyền quản lý bảo hành của PM tại dự án ${updatedProj.name}.`,
          type: allow ? 'info' : 'warning',
          targetRoles: ['PM'],
          targetUserIds: [updatedProj.leadPmId],
          projectId,
          createdAt: new Date().toISOString(),
          read: false,
        },
        state.users
      );
    }
  };

  const handleCreateWarrantyIncident = (
    projectId: string,
    payload: CreateWarrantyIncidentPayload
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const result = applyCreateWarrantyIncident(target, currentUser, payload, nowIso);
    if (!result.ok || !result.project || !result.incident) {
      return { ok: false, error: result.error };
    }

    const updatedProj = result.project;
    const incident = result.incident;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const isClientSubmitted = isExternalPartner(currentUser);
    dispatchAppNotification(
      {
        id: `n-war-create-${incident.id}`,
        title: isClientSubmitted
          ? `Khách hàng gửi yêu cầu bảo hành (${incident.severity}) — ${updatedProj.code}`
          : `Phân công xử lý bảo hành (${incident.severity}) — ${updatedProj.code}`,
        message: isClientSubmitted
          ? `${currentUser.name} (${getRoleLabel(currentUser.role)}) vừa gửi phiếu yêu cầu bảo hành "${incident.title}". Nikkoh cần tiếp nhận và xử lý trước ${incident.committedEndDate}.`
          : `${currentUser.name} giao phiếu bảo hành "${incident.title}" cho Giám sát ${incident.assignedSupervisorName}. Cam kết xong trước ${incident.committedEndDate}.`,
        type: 'danger',
        targetRoles: isClientSubmitted
          ? ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR']
          : ['SITE_SUPERVISOR'],
        targetUserIds: isClientSubmitted
          ? [
              updatedProj.directorId,
              updatedProj.leadPmId,
              ...(updatedProj.teamMemberIds ?? []),
            ].filter((id): id is string => Boolean(id))
          : incident.assignedSupervisorId
          ? [incident.assignedSupervisorId]
          : undefined,
        projectId,
        targetTab: 'warranty',
        targetEntityId: incident.id,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleClientConfirmWarrantyIncident = async (
    projectId: string,
    incidentId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = applyClientConfirmWarrantyIncident(target, currentUser, incidentId, nowIso);
    if (!res.ok || !res.project || !res.incident) {
      return { ok: false, error: res.error };
    }

    const updatedProj = res.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu xác nhận bảo hành lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-war-client-confirm-${incidentId}-${Date.now()}`,
        title: `Chủ đầu tư xác nhận hoàn thành bảo hành — ${updatedProj.code}`,
        message: `${currentUser.name} đã xác nhận hoàn thành phiếu bảo hành "${res.incident.title}".`,
        type: 'success',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'],
        targetUserIds: [
          updatedProj.directorId,
          updatedProj.leadPmId,
          ...(updatedProj.teamMemberIds ?? []),
        ].filter((id): id is string => Boolean(id)),
        projectId,
        targetTab: 'warranty',
        targetEntityId: incidentId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  // External Partner Account Management Handlers
  const handleCreatePartnerAccount = async (
    projectId: string,
    payload: CreatePartnerAccountPayload
  ): Promise<{ ok: boolean; partner?: UserAccount; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const existedBefore = state.users.some(
      (u) => u.email.trim().toLowerCase() === payload.email.trim().toLowerCase()
    );
    const res = createPartnerAccountForProject(state.users, currentUser, targetProject, payload);
    if (!res.ok || !res.partner || !res.users) {
      return { ok: false, error: res.error };
    }

    if (existedBefore) {
      await updateNhanSuDirect(res.partner);
    } else {
      await insertNhanSuDirect(res.partner);
    }

    updateState((prev) => ({
      ...prev,
      users: res.users!,
    }));
    return { ok: true, partner: res.partner };
  };

  const handleUpdatePartnerAccessStage = async (
    projectId: string,
    targetUserId: string,
    nextStage: PartnerAccessStage
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = updatePartnerAccessStage(
      state.users,
      currentUser,
      targetProject,
      targetUserId,
      nextStage
    );
    if (!res.ok || !res.partner || !res.users) {
      return { ok: false, error: res.error };
    }

    await updateNhanSuDirect(res.partner);

    updateState((prev) => ({
      ...prev,
      users: res.users!,
    }));
    return { ok: true };
  };

  const handleResetPartnerPin = async (
    projectId: string,
    targetUserId: string,
    newPin: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = resetPartnerPinInList(state.users, currentUser, targetProject, targetUserId, newPin);
    if (!res.ok || !res.partner || !res.users) {
      return { ok: false, error: res.error };
    }

    await updateNhanSuDirect(res.partner);

    updateState((prev) => ({
      ...prev,
      users: res.users!,
    }));
    return { ok: true };
  };

  const handleDeletePartnerAccount = async (
    projectId: string,
    targetUserId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const res = permanentlyDeletePartnerAccount(
      state.users,
      currentUser,
      targetProject,
      targetUserId
    );
    if (!res.ok || !res.users) {
      return { ok: false, error: res.error };
    }

    await deleteNhanSuDirect(targetUserId);

    updateState((prev) => ({
      ...prev,
      users: res.users!,
    }));
    return { ok: true };
  };

  const handleToggleAllowClientDefectTab = async (
    projectId: string,
    allow: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const partners = getProjectPartners(state.users, projectId);
    if (!canToggleClientDefectTab(currentUser, targetProject, partners)) {
      return {
        ok: false,
        error: 'Chỉ Giám đốc hoặc người tạo tài khoản Khách hàng mới có quyền mở Tab Defect.',
      };
    }

    const updatedProj: Project = {
      ...targetProject,
      allowClientDefectTab: allow,
    };

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu cấu hình Tab Defect lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  // Handover Defect List (Snagging List) Handlers
  const handleCreateDefect = async (
    projectId: string,
    payload: CreateDefectPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = createDefectItem(targetProject, currentUser, payload, nowIso);
    if (!res.ok || !res.defect || !res.defects) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = { ...targetProject, defectItems: res.defects };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu mục Defect lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-defect-create-${res.defect.id}`,
        title: `Defect mới ${res.defect.code} (${res.defect.priority}) — ${updatedProj.code}`,
        message: `${currentUser.name} đã tạo lỗi ${res.defect.code} tại "${res.defect.area}": ${res.defect.description}.`,
        type: res.defect.priority === 'Khẩn cấp' ? 'danger' : 'warning',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'],
        targetUserIds: [
          updatedProj.leadPmId,
          updatedProj.directorId,
          ...(updatedProj.teamMemberIds ?? []),
          res.defect.assignedSupervisorId,
        ].filter((id): id is string => Boolean(id)),
        projectId,
        targetTab: 'handover',
        targetEntityId: res.defect.id,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleMarkDefectFixed = async (
    projectId: string,
    defectId: string,
    payload: { afterPhotoUrls: string[]; fixNote: string }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = markDefectFixedByNikkoh(targetProject, currentUser, defectId, payload, nowIso);
    if (!res.ok || !res.defect || !res.defects) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = { ...targetProject, defectItems: res.defects };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể cập nhật trạng thái sửa Defect lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const projectPartnerIds = state.users
      .filter(
        (u) =>
          (u.role === 'CLIENT_OWNER' || u.role === 'CLIENT_CONSULTANT') &&
          (u.assignedProjectIds ?? []).includes(projectId)
      )
      .map((u) => u.id);

    dispatchAppNotification(
      {
        id: `n-defect-fixed-${defectId}-${Date.now()}`,
        title: `Nikkoh đã sửa ${res.defect.code} — Chờ Khách duyệt (${updatedProj.code})`,
        message: `${currentUser.name} đã khắc phục lỗi ${res.defect.code} (${res.defect.area}) kèm ảnh sau sửa. Kính mời Chủ đầu tư/TVGS kiểm tra và xác nhận.`,
        type: 'info',
        targetRoles: ['CLIENT_OWNER', 'CLIENT_CONSULTANT', 'PROJECT_DIRECTOR', 'PM'],
        targetUserIds: [
          ...projectPartnerIds,
          updatedProj.leadPmId,
          updatedProj.directorId,
        ].filter((id): id is string => Boolean(id)),
        projectId,
        targetTab: 'handover',
        targetEntityId: defectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleReviewDefect = async (
    projectId: string,
    defectId: string,
    decision: 'APPROVE' | 'REJECT_REWORK',
    note: string = ''
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const targetProject = state.projects.find((p) => p.id === projectId);
    if (!targetProject) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const res = reviewDefectByClient(targetProject, currentUser, defectId, decision, note, nowIso);
    if (!res.ok || !res.defect || !res.defects) {
      return { ok: false, error: res.error };
    }

    const updatedProj: Project = { ...targetProject, defectItems: res.defects };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu kết quả nghiệm thu Defect lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-defect-review-${defectId}-${Date.now()}`,
        title:
          decision === 'APPROVE'
            ? `Khách đã duyệt đạt ${res.defect.code} — ${updatedProj.code}`
            : `Khách yêu cầu sửa lại ${res.defect.code} — ${updatedProj.code}`,
        message: `${currentUser.name} (${getRoleLabel(currentUser.role)}) ${
          decision === 'APPROVE' ? 'đã xác nhận đạt & đóng' : 'yêu cầu khắc phục lại'
        } lỗi ${res.defect.code} (${res.defect.area})${note ? `. Ghi chú: ${note}` : ''}.`,
        type: decision === 'APPROVE' ? 'success' : 'danger',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR'],
        targetUserIds: [
          updatedProj.leadPmId,
          updatedProj.directorId,
          ...(updatedProj.teamMemberIds ?? []),
          res.defect.assignedSupervisorId,
        ].filter((id): id is string => Boolean(id)),
        projectId,
        targetTab: 'handover',
        targetEntityId: defectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleCompleteWarrantyIncident = (
    projectId: string,
    incidentId: string,
    payload: CompleteWarrantyIncidentPayload
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const result = applyCompleteWarrantyIncident(
      target,
      currentUser,
      incidentId,
      payload,
      nowIso
    );
    if (!result.ok || !result.project || !result.incident) {
      return { ok: false, error: result.error };
    }

    const updatedProj = result.project;
    const incident = result.incident;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    const targetUserIds = Array.from(
      new Set(
        [
          updatedProj.createdById,
          updatedProj.directorId,
          updatedProj.leadPmId,
        ].filter((id): id is string => Boolean(id))
      )
    );

    dispatchAppNotification(
      {
        id: `n-war-done-${incident.id}-${Date.now()}`,
        title: `Hoàn thành bảo hành — ${updatedProj.code}`,
        message: `Giám sát ${currentUser.name} đã báo cáo hoàn thành "${incident.title}" kèm ảnh nghiệm thu. Chi phí phát sinh: ${formatVND(incident.repairCost ?? 0)}.`,
        type: 'success',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'ACCOUNTANT'],
        targetUserIds: targetUserIds.length > 0 ? targetUserIds : undefined,
        projectId,
        targetTab: 'warranty',
        targetEntityId: incident.id,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleConfirmWarrantyRecovery = (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const result = applyConfirmWarrantyRecovery(target, currentUser, payload, nowIso);
    if (!result.ok || !result.project) {
      return { ok: false, error: result.error };
    }

    const updatedProj = result.project;
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-war-rec-${projectId}-${Date.now()}`,
        title: `Đã thu hồi tiền bảo hành — ${updatedProj.code}`,
        message: `Kế toán ${currentUser.name} xác nhận nghiệm thu hết hạn & thu hồi ${formatVND(payload.recoveredAmount)} tiền bảo hành dự án ${updatedProj.name} (Ngày ${payload.recoveredDate}).`,
        type: 'success',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'ACCOUNTANT'],
        projectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleUpdateHandoverDate = (projectId: string, handoverDate: string) => {
    if (!handoverDate) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    // Reset auto-alert sentinel when handover date changes so newly qualifying <= 15-day projects re-evaluate cleanly
    autoWarrantyAlertedIdsRef.current.delete(projectId);
    // Tự động cập nhật ngày dự kiến Quyết toán = Ngày PM chốt hoàn thành + 15 ngày (hoặc offset HĐ) nếu chưa nhập tay
    const existingTerms = target.clientPaymentTerms;
    const hasManualSettlementDate = Boolean(
      existingTerms?.manualExpectedDateOverrides?.SETTLEMENT
    );
    const hasFixedContractSettlementDate = Boolean(
      existingTerms?.contractPaymentScheduleDates?.settlement?.fixedDate
    );
    const settlementOffsetDays =
      existingTerms?.contractPaymentScheduleDates?.settlement?.offsetDays ?? 15;
    const autoSettlementDate = (() => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(handoverDate);
      if (!m) return undefined;
      const dt = new Date(
        Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) +
          settlementOffsetDays * 24 * 60 * 60 * 1000
      );
      return dt.toISOString().slice(0, 10);
    })();
    const nextTerms =
      !hasManualSettlementDate && !hasFixedContractSettlementDate && autoSettlementDate
        ? {
            ...(existingTerms ?? {
              advance1Percent: 30,
              payment2Percent: 40,
              warrantyMode: 'CASH_RETENTION' as const,
            }),
            expectedSettlementDate: autoSettlementDate,
          }
        : existingTerms;

    const datedProject: Project = {
      ...target,
      completedDate: handoverDate,
      clientPaymentTerms: nextTerms,
      warrantyExpiryAlertSentAt: undefined,
    };
    const rebuiltSettlement =
      datedProject.stage === 'COMPLETED' && datedProject.bonusSettlement?.status !== 'PAID'
        ? buildProjectBonusSettlement(
            datedProject,
            state.users,
            currentUser
              ? { id: currentUser.id, name: currentUser.name }
              : { id: 'system', name: 'Hệ thống tự động' },
            new Date().toISOString()
          )
        : datedProject.bonusSettlement;
    const updatedProj: Project = {
      ...datedProject,
      ...(rebuiltSettlement ? { bonusSettlement: rebuiltSettlement } : {}),
    };
    void updateDuAnDirect(updatedProj);
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
  };

  const handleSaveInitiationData = async (
    projectId: string,
    initiationData: ProjectInitiationData
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const updatedProj: Project = {
      ...target,
      initiationData,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể lưu dữ liệu Chuẩn bị dự án lên Supabase.',
      };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleSavePreliminarySchedule = async (
    projectId: string,
    schedule: PreliminaryScheduleData
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nextStart = schedule.constructionStart || target.startDate;
    const nextEnd = schedule.constructionEnd || target.endDate;
    const scheduleDateChanged = nextStart !== target.startDate || nextEnd !== target.endDate;
    const isLeadershipEditor =
      currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'PROJECT_DIRECTOR';
    const nowIso = new Date().toISOString();

    let nextScheduleTasks = target.scheduleTasks;
    let nextPrelim: PreliminaryScheduleData = schedule;
    let nextSampleHeader = target.sampleHeader;

    if (scheduleDateChanged && isLeadershipEditor) {
      const oldStartDay = parseIsoDateToUtcDay(target.startDate);
      const newStartDay = parseIsoDateToUtcDay(nextStart);
      const deltaDays =
        oldStartDay !== null && newStartDay !== null ? newStartDay - oldStartDay : 0;

      nextScheduleTasks = shiftScheduleTasksForNewWindow(
        target.scheduleTasks,
        target.startDate,
        target.endDate,
        nextStart,
        nextEnd
      );
      nextPrelim =
        shiftPreliminaryScheduleForNewWindow(
          schedule,
          target.startDate,
          target.endDate,
          nextStart,
          nextEnd,
          { keepUserEditedPrep: true, actorName: currentUser.name }
        ) ?? schedule;

      const scheduleChangeAlert: ScheduleChangeAlertPayload = {
        id: `sca-${projectId}-${Date.now()}`,
        oldStartDate: target.startDate,
        newStartDate: nextStart,
        oldEndDate: target.endDate,
        newEndDate: nextEnd,
        deltaDays,
        shiftedTasksCount: nextScheduleTasks.length,
        updatedBy: currentUser.name,
        updatedById: currentUser.id,
        updatedAt: nowIso,
        acknowledgedBy: [],
      };
      nextSampleHeader = withProjectScheduleChangeAlert(target, scheduleChangeAlert);
    }

    const updatedProj: Project = {
      ...target,
      preliminarySchedule: nextPrelim,
      scheduleTasks: nextScheduleTasks,
      sampleHeader: nextSampleHeader,
      startDate: nextStart,
      endDate: nextEnd,
      ...(scheduleDateChanged
        ? {
            recentChangeSummary: isLeadershipEditor
              ? `🚨 THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ: ${formatDateVN(nextStart)} – ${formatDateVN(nextEnd)}`
              : `Tiến độ ${formatDateVN(nextStart)} – ${formatDateVN(nextEnd)}`,
            recentChangeAt: nowIso,
            recentChangeBy: currentUser.name,
            seenByUserIds: [currentUser.id],
          }
        : {}),
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể lưu Tiến độ sơ bộ lên Supabase.',
      };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    if (scheduleDateChanged) {
      dispatchAppNotification({
        id: `n-sched-change-${projectId}-${Date.now()}`,
        title: isLeadershipEditor
          ? `🚨 THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ — ${updatedProj.code}`
          : `Cập nhật mốc tiến độ — ${updatedProj.code}`,
        message: `${currentUser.name} đã cập nhật thời gian thi công: ${formatDateVN(target.startDate)} – ${formatDateVN(target.endDate)} → ${formatDateVN(nextStart)} – ${formatDateVN(nextEnd)}. Toàn bộ bảng tiến độ đã tự động cập nhật.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR', 'PURCHASING', 'ACCOUNTANT'],
        targetUserIds: updatedProj.teamMemberIds,
        projectId,
        createdAt: nowIso,
        read: false,
      });
    }
    return { ok: true };
  };

  const handleIssueLaunchOrder = async (
    projectId: string,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    if (!canIssueLaunchOrder(currentUser)) {
      return {
        ok: false,
        error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền phát lệnh đồng ý thực hiện dự án.',
      };
    }
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const launchOrder = createProjectLaunchOrder(currentUser, note);
    const shouldUnlockStage =
      target.stage === 'WAITING_DIRECTOR_APPROVAL' ||
      target.stage === 'WAITING_DIRECTOR_CLAIM' ||
      target.stage === 'OPEN_QUEST_BOARD';

    const updatedProj: Project = {
      ...target,
      launchOrder,
      stage: shouldUnlockStage ? 'IN_EXECUTION' : target.stage,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể phát lệnh triển khai dự án lên Supabase.',
      };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification({
      id: `n-launch-order-${projectId}-${Date.now()}`,
      title: `🚀 Lệnh triển khai dự án (12h) — ${target.code}`,
      message: `${currentUser.name} đã đồng ý thực hiện dự án "${target.name}". Các bộ phận liên quan vui lòng xem tiến độ sơ bộ và bấm xác nhận đã nắm thông tin.`,
      type: 'warning',
      targetRoles: ['PROJECT_DIRECTOR', 'PM', 'SITE_SUPERVISOR', 'PURCHASING', 'ACCOUNTANT'],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return { ok: true };
  };

  const handleAcknowledgeLaunchOrder = async (
    projectId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target || !target.launchOrder) {
      return { ok: false, error: 'Không tìm thấy lệnh triển khai đang hoạt động.' };
    }

    const updatedProj: Project = {
      ...target,
      launchOrder: {
        ...target.launchOrder,
        acknowledgedBy: {
          ...(target.launchOrder.acknowledgedBy ?? {}),
          [currentUser.id]: {
            userId: currentUser.id,
            userName: currentUser.name,
            role: currentUser.role,
            at: new Date().toISOString(),
          },
        },
      },
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể lưu xác nhận đã nắm thông tin lên Supabase.',
      };
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleAcknowledgeScheduleChangeAlert = async (
    projectId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const actor = currentUserRef.current ?? currentUser;
    if (!actor) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const existingAlert = getProjectScheduleChangeAlert(target);
    if (!existingAlert) return { ok: true };

    setScheduleAlertAckError(null);
    setAckingScheduleAlertProjectId(projectId);
    try {
      const nowIso = new Date().toISOString();
      const actorNormName = normalizeSchedulePersonName(actor.name);
      const nextAckList: ScheduleChangeAckEntry[] = [
        ...existingAlert.acknowledgedBy.filter((entry) => {
          if (typeof entry === 'string') {
            return (
              entry !== actor.id &&
              normalizeSchedulePersonName(entry) !== actorNormName
            );
          }
          return entry.userId !== actor.id;
        }),
        {
          userId: actor.id,
          userName: actor.name,
          role: actor.role,
          acknowledgedAt: nowIso,
        },
      ];
      const nextAlert: ScheduleChangeAlertPayload = {
        ...existingAlert,
        acknowledgedBy: nextAckList,
      };
      const updatedProj: Project = {
        ...target,
        sampleHeader: withProjectScheduleChangeAlert(target, nextAlert),
        seenByUserIds: Array.from(new Set([...(target.seenByUserIds ?? []), actor.id])),
      };

      const dbRes = await updateDuAnDirect(updatedProj);
      if (!dbRes.ok) {
        const errMsg = dbRes.error || 'Không thể lưu xác nhận thay đổi tiến độ lên Supabase.';
        setScheduleAlertAckError(errMsg);
        return {
          ok: false,
          error: errMsg,
        };
      }
      updateState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
      }));
      return { ok: true };
    } finally {
      setAckingScheduleAlertProjectId(null);
    }
  };

  const handleAckScheduleAlertRef = useRef(handleAcknowledgeScheduleChangeAlert);
  handleAckScheduleAlertRef.current = handleAcknowledgeScheduleChangeAlert;

  useEffect(() => {
    const onAckEvent = (ev: Event) => {
      const customEv = ev as CustomEvent<{ projectId?: string }>;
      const pid = customEv.detail?.projectId;
      if (pid) {
        void handleAckScheduleAlertRef.current(pid);
      }
    };
    window.addEventListener(SCHEDULE_CHANGE_ACK_EVENT, onAckEvent);
    return () => window.removeEventListener(SCHEDULE_CHANGE_ACK_EVENT, onAckEvent);
  }, []);

  const handleSaveContractManagement = async (
    projectId: string,
    next: ProjectContractManagement
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const derivedContractStatus: 'NEGOTIATING' | 'DRAFTING' | 'PENDING_SIGN' | 'SIGNED' =
      next.status === 'SIGNED' || next.prepSteps?.signed
        ? 'SIGNED'
        : next.prepSteps?.submittedForSign
        ? 'PENDING_SIGN'
        : next.prepSteps?.drafted || next.prepSteps?.negotiated
        ? 'DRAFTING'
        : 'NEGOTIATING';

    const existingInit = target.initiationData ?? {};
    const existingContractInit = existingInit.clientContract ?? {
      status: derivedContractStatus,
      contractNumber: next.contractNumber || `HĐTC-${target.code}`,
      expectedSignDate: next.targetSignDate || target.startDate || '',
      signedDate: next.signedDate || '',
      contactPerson: target.client || '',
      note: '',
      attachments: [],
    };
    const nextInitiationData: ProjectInitiationData = {
      ...existingInit,
      clientContract: {
        ...existingContractInit,
        status: derivedContractStatus,
        contractNumber: next.contractNumber || existingContractInit.contractNumber,
        expectedSignDate: next.targetSignDate || existingContractInit.expectedSignDate,
        signedDate: next.signedDate || existingContractInit.signedDate,
      },
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };

    const updatedProj: Project = {
      ...target,
      contractManagement: next,
      initiationData: nextInitiationData,
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return {
        ok: false,
        error: dbRes.error || 'Không thể lưu hồ sơ Hợp đồng CĐT lên Supabase.',
      };
    }
    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));
    return { ok: true };
  };

  const handleNotifyFormAssigned = (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => {
    if (!currentUser) return;
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return;
    dispatchAppNotification({
      id: `n-stage-form-assign-${form.id}-${Date.now()}`,
      title: `👤 Bạn được giao xử lý hồ sơ — ${target.code}`,
      message: `${currentUser.name} đã giao mục "${form.title}" (${
        form.phase === 'STAGE_3' ? 'Giai đoạn 3 · Quyết toán HĐ' : 'Giai đoạn 2 · Hồ sơ Thanh toán CĐT'
      }) cho ${assignee.name}.${form.assignmentNote ? ` Ghi chú: ${form.assignmentNote}` : ''}`,
      type: 'warning',
      targetRoles: [assignee.role, 'SUPER_ADMIN'],
      targetUserIds: [assignee.id],
      projectId,
      createdAt: new Date().toISOString(),
      read: false,
    });
  };

  const handleUpdateClientPaymentTerms = async (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const result = applyUpdateClientPaymentTerms(target, currentUser, payload);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const nextSchedule = calculateClientPaymentSchedule(result.project);
    const existingCm = getEffectiveContractManagement(result.project);
    const syncedAt = new Date().toISOString();
    const advPlanned =
      nextSchedule.stages.find((s) => s.stage === 'ADVANCE_1')?.expectedAmount ?? 0;
    const pay2Planned =
      nextSchedule.stages.find((s) => s.stage === 'PAYMENT_2')?.expectedAmount ?? 0;
    const settPlanned =
      nextSchedule.stages.find((s) => s.stage === 'SETTLEMENT')?.expectedAmount ??
      nextSchedule.effectiveContractValue;

    const syncedStageForms = existingCm.stageForms.map((f) => {
      if (f.stageKey === 'ADVANCE_1') {
        return {
          ...f,
          percent: nextSchedule.validation.advance1Percent,
          amount: advPlanned,
          expectedDate: result.project.clientPaymentTerms?.expectedAdvance1Date || f.expectedDate,
          updatedAt: syncedAt,
        };
      }
      if (f.stageKey === 'PAYMENT_2') {
        return {
          ...f,
          percent: nextSchedule.validation.payment2Percent,
          amount: pay2Planned,
          expectedDate: result.project.clientPaymentTerms?.expectedPayment2Date || f.expectedDate,
          updatedAt: syncedAt,
        };
      }
      if (f.phase === 'STAGE_3' || f.stageKey === 'SETTLEMENT') {
        return {
          ...f,
          percent: nextSchedule.validation.settlementPercent,
          amount: settPlanned,
          expectedDate:
            result.project.clientPaymentTerms?.expectedSettlementDate || f.expectedDate,
          updatedAt: syncedAt,
        };
      }
      return f;
    });

    const baseUpdatedProj: Project = {
      ...result.project,
      contractManagement: {
        ...existingCm,
        stageForms: syncedStageForms,
        settlementTargetDate:
          result.project.clientPaymentTerms?.expectedSettlementDate ||
          existingCm.settlementTargetDate,
        updatedAt: syncedAt,
        updatedByName: currentUser.name,
      },
    };
    const recalculatedSettlement = isProjectBonusSettled(baseUpdatedProj)
      ? buildProjectBonusSettlement(
          baseUpdatedProj,
          state.users,
          { id: currentUser.id, name: currentUser.name },
          baseUpdatedProj.bonusSettlement?.generatedAt || syncedAt
        )
      : baseUpdatedProj.bonusSettlement;
    const updatedProj: Project = {
      ...baseUpdatedProj,
      ...(recalculatedSettlement ? { bonusSettlement: recalculatedSettlement } : {}),
    };
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu điều khoản thanh toán lên Supabase.' };
    }

    latestProjectsByIdRef.current[projectId] = updatedProj;
    for (const key of Array.from(autoGuaranteeAlertedIdsRef.current)) {
      if (key.startsWith(`${projectId}:`)) {
        autoGuaranteeAlertedIdsRef.current.delete(key);
      }
    }
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    return { ok: true };
  };

  const handleUpdateProjectTaxConfig = async (
    projectId: string,
    patch: { clientVatRatePercent?: number; corporateTaxRate?: number }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target =
      latestProjectsByIdRef.current[projectId] ??
      state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const updatingCit = patch.corporateTaxRate !== undefined;
    const updatingVat = patch.clientVatRatePercent !== undefined;

    if (
      updatingCit &&
      currentUser.role !== 'ACCOUNTANT' &&
      currentUser.role !== 'SUPER_ADMIN'
    ) {
      return {
        ok: false,
        error: 'Chỉ Kế toán hoặc Giám đốc mới có quyền điều chỉnh tỷ lệ Thuế TNDN.',
      };
    }

    if (
      updatingVat &&
      currentUser.role !== 'SUPER_ADMIN' &&
      currentUser.role !== 'ACCOUNTANT' &&
      !canEditClientPaymentTerms(currentUser, target)
    ) {
      return {
        ok: false,
        error: 'Bạn không có quyền điều chỉnh thuế suất VAT hợp đồng của dự án này.',
      };
    }

    const nowIso = new Date().toISOString();
    const nextClientVat = updatingVat
      ? Math.round(Math.min(50, Math.max(0, Number(patch.clientVatRatePercent) || 0)) * 10) / 10
      : target.clientVatRatePercent ?? target.clientPaymentTerms?.clientVatRatePercent;

    const nextCorporateTaxRate = updatingCit
      ? Math.round(Math.min(100, Math.max(0, Number(patch.corporateTaxRate) || 0)) * 100) / 100
      : target.corporateTaxRate;

    const nextPaymentTerms = updatingVat
      ? {
          advance1Percent: target.clientPaymentTerms?.advance1Percent ?? 30,
          payment2Percent: target.clientPaymentTerms?.payment2Percent ?? 40,
          warrantyMode: target.clientPaymentTerms?.warrantyMode ?? 'CASH_RETENTION',
          ...target.clientPaymentTerms,
          clientVatRatePercent: nextClientVat,
        }
      : target.clientPaymentTerms;

    const draftProj: Project = {
      ...target,
      clientVatRatePercent: nextClientVat,
      clientPaymentTerms: nextPaymentTerms,
      corporateTaxRate: nextCorporateTaxRate,
      corporateTaxUpdatedByName: updatingCit ? currentUser.name : target.corporateTaxUpdatedByName,
      corporateTaxUpdatedAt: updatingCit ? nowIso : target.corporateTaxUpdatedAt,
    };

    const nextSettlement = isProjectBonusSettled(draftProj)
      ? buildProjectBonusSettlement(
          draftProj,
          state.users,
          { id: currentUser.id, name: currentUser.name },
          draftProj.bonusSettlement?.generatedAt || nowIso
        )
      : draftProj.bonusSettlement;

    const updatedProj: Project = {
      ...draftProj,
      ...(nextSettlement ? { bonusSettlement: nextSettlement } : {}),
    };

    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu cấu hình thuế lên Supabase.' };
    }

    latestProjectsByIdRef.current[projectId] = updatedProj;
    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    return { ok: true };
  };

  const handleConfirmClientPaymentStage = async (
    projectId: string,
    payload: ConfirmClientPaymentStagePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const previousStage = target.clientPaymentTracking?.stages?.[payload.stage];
    const wasAlreadyReceived = Boolean(previousStage?.received);
    const previousAmount = previousStage?.actualAmount ?? 0;

    const nowIso = new Date().toISOString();
    const result = applyConfirmClientPaymentStage(target, currentUser, payload, nowIso);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const updatedProj = result.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu xác nhận thanh toán CĐT lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-cp-${wasAlreadyReceived ? 'edit' : 'confirm'}-${projectId}-${payload.stage}-${Date.now()}`,
        title: wasAlreadyReceived
          ? `Điều chỉnh thực nhận CĐT (${getClientPaymentStageLabel(payload.stage)}) — ${updatedProj.code}`
          : `Đã nhận tiền CĐT (${getClientPaymentStageLabel(payload.stage)}) — ${updatedProj.code}`,
        message: wasAlreadyReceived
          ? `${currentUser.name} đã cập nhật thực nhận ${getClientPaymentStageLabel(payload.stage)} dự án ${updatedProj.name} từ ${formatVND(previousAmount)} thành ${formatVND(payload.actualAmount)} (Ngày ${payload.receivedDate}${payload.voucherNumber ? ` · CT: ${payload.voucherNumber}` : ''}).`
          : `${currentUser.name} xác nhận đã nhận ${formatVND(payload.actualAmount)} từ Chủ đầu tư dự án ${updatedProj.name} (Ngày ${payload.receivedDate}${payload.voucherNumber ? ` · CT: ${payload.voucherNumber}` : ''}).`,
        type: wasAlreadyReceived ? 'info' : 'success',
        targetRoles: ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'ACCOUNTANT'],
        projectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    if (payload.stage === 'SETTLEMENT' && !wasAlreadyReceived) {
      autoLockPartnersOnProjectSettled(projectId);
    }

    return { ok: true };
  };

  const handleRevokeClientPaymentStage = async (
    projectId: string,
    payload: RevokeClientPaymentStagePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: 'Chưa xác thực tài khoản.' };
    const target = state.projects.find((p) => p.id === projectId);
    if (!target) return { ok: false, error: 'Không tìm thấy dự án.' };

    const nowIso = new Date().toISOString();
    const result = applyRevokeClientPaymentStage(target, currentUser, payload, nowIso);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const updatedProj = result.project;
    const dbRes = await updateDuAnDirect(updatedProj);
    if (!dbRes.ok) {
      return { ok: false, error: dbRes.error || 'Không thể lưu lịch sử thu hồi lên Supabase.' };
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updatedProj : p)),
    }));

    dispatchAppNotification(
      {
        id: `n-cp-revoke-${projectId}-${payload.stage}-${Date.now()}`,
        title: `Thu hồi xác nhận tiền CĐT (${result.log.stageLabel}) — ${updatedProj.code}`,
        message: `${currentUser.name} đã thu hồi xác nhận ${result.log.stageLabel} (${formatVND(result.log.previousAmount)}) của dự án ${updatedProj.name}. Lý do: ${result.log.reason}.`,
        type: 'warning',
        targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT'],
        projectId,
        createdAt: nowIso,
        read: false,
      },
      state.users
    );

    return { ok: true };
  };

  const handleUpdateSettlementDates = (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => {
    const existing = state.projects.find((p) => p.id === projectId);
    const hasCompletedSettlement = Boolean(settlementCompletedDate.trim());
    const hadCompletedSettlement = Boolean(existing?.settlementCompletedDate?.trim());
    const nowIso = new Date().toISOString();
    const actor = currentUser
      ? { id: currentUser.id, name: currentUser.name }
      : { id: 'system', name: 'Hệ thống tự động' };

    let nextSettlement = existing?.bonusSettlement;
    if (
      existing &&
      existing.stage === 'COMPLETED' &&
      hasCompletedSettlement &&
      existing.bonusSettlement?.status !== 'PAID'
    ) {
      const withDates: Project = {
        ...existing,
        settlementDueDays,
        settlementCompletedDate,
      };
      nextSettlement = buildProjectBonusSettlement(withDates, state.users, actor, nowIso);
    }

    if (existing) {
      void updateDuAnDirect({
        ...existing,
        settlementDueDays,
        settlementCompletedDate,
        ...(nextSettlement ? { bonusSettlement: nextSettlement } : {}),
      });
    }

    updateState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              settlementDueDays,
              settlementCompletedDate,
              ...(nextSettlement ? { bonusSettlement: nextSettlement } : {}),
            }
          : p
      ),
    }));

    if (existing && existing.stage === 'COMPLETED' && hasCompletedSettlement) {
      if (!hadCompletedSettlement && nextSettlement && nextSettlement.status !== 'PAID') {
        dispatchAppNotification(
          {
            id: `n-bonus-qt-${existing.id}-${Date.now()}`,
            title: `Chốt quyết toán · Chờ chi thưởng ${existing.code}`,
            message: `${actor.name} vừa cập nhật ngày hoàn tất quyết toán cho dự án ${existing.name}. Bảng Quyết Toán Chi Thưởng (${formatVND(nextSettlement.totalNetPayable)}) đã được tổng hợp và gửi sang Kế toán.`,
            type: 'warning',
            projectId: existing.id,
            targetTab: 'handover',
            targetRoles: ['ACCOUNTANT', 'SUPER_ADMIN'],
            createdAt: nowIso,
            read: false,
          },
          state.users
        );
      }
      autoLockPartnersOnProjectSettled(projectId);
    }
  };

  const handleMarkNotificationRead = (id: string) => {
    void markThongBaoReadDirect(id);
    updateState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    }));
  };

  const handleMarkAllNotificationsRead = (ids: string[]) => {
    const idSet = new Set(ids.filter(Boolean));
    if (idSet.size === 0) return;
    void markThongBaoManyReadDirect(Array.from(idSet));
    updateState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) =>
        idSet.has(n.id) ? { ...n, read: true } : n
      ),
    }));
  };

  const handleCleanDuplicateNotifications = async (): Promise<number> => {
    // Dọn dẹp toàn bộ bản ghi trùng lặp (cùng dự án + tiêu đề + nội dung trong vòng 5 phút)
    // đồng thời đồng bộ xóa/đánh dấu đã đọc trên bảng `thong_bao` Supabase.
    const latestRemote = await fetchLatestThongBao(200);
    const combined = [...state.notifications, ...latestRemote];
    const { cleaned, duplicateIds } = deduplicateNotificationsList(
      combined,
      5 * 60_000
    );
    setState((prev) => ({
      ...prev,
      notifications: deduplicateNotificationsList(
        [...prev.notifications, ...cleaned],
        5 * 60_000
      ).cleaned,
    }));
    if (duplicateIds.length > 0) {
      await Promise.all([
        markThongBaoManyReadDirect(duplicateIds),
        deleteThongBaoManyDirect(duplicateIds),
      ]);
    }
    return duplicateIds.length;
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

  useEffect(() => {
    if (!currentUser || isHydrating || zaloDeepLinkHandledRef.current) return;
    if (typeof window === 'undefined') return;
    const parsed = parseZaloWorkLink(window.location.search);
    if (!parsed) return;
    zaloDeepLinkHandledRef.current = true;
    const notif = state.notifications.find((item) => item.id === parsed.notificationId);
    const projectId = parsed.projectId || notif?.projectId;
    if (!projectId) return;
    const project = state.projects.find((item) => item.id === projectId);
    if (!project || !canViewProject(project, currentUser)) return;
    const targetTab =
      normalizeNotificationTargetTab(parsed.targetTab || notif?.targetTab) || 'overview';
    setSelectedProjectId(projectId);
    setWorkspaceInitialTab(targetTab as DetailTab);
    setNotificationDeepLink({
      nonce: Date.now(),
      projectId,
      targetTab,
      targetEntityId: parsed.targetEntityId || notif?.targetEntityId,
      targetSubTab: normalizeNotificationTargetSubTab(parsed.targetSubTab || notif?.targetSubTab),
      actionKind: parsed.targetEntityId || notif?.targetEntityId ? 'OPEN_PO_WORKSPACE' : 'TAB_ONLY',
    });
    if (notif && !notif.read) handleMarkNotificationRead(notif.id);
    const cleanUrl = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
  }, [currentUser, isHydrating, state.notifications, state.projects]);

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
        portalToken={portalToken}
        users={state.users}
        projects={state.projects}
        onClearPortalMode={() => {
          setPortalToken(null);
          if (typeof window !== 'undefined' && window.location.search.includes('portal=')) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }}
        onAuthenticate={(identifier, password) =>
          authenticateWithNhanSu(identifier, password, state.users)
        }
        onLoginSuccess={(user) => {
          setSessionNotice(null);
          setUsersSafeAfterLogin(user);
          setRealUserId(user.id);
          setCurrentUserId(user.id);
          touchStoredAuthSession(user);
          lastTouchMsRef.current = Date.now();
          if (isExternalPartner(user)) {
            const assigned = (user.assignedProjectIds ?? []).filter((pid) =>
              state.projects.some((p) => p.id === pid)
            );
            setSelectedProjectId(assigned[0] ?? null);
            setWorkspaceInitialTab(
              user.partnerAccessStage === 'WARRANTY_ONLY' ? 'warranty' : 'overview'
            );
          } else {
            setActiveGlobalPopup(null);
            setSelectedProjectId(null);
          }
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
  const visiblePendingProjectsCount = state.projects.filter((p) =>
    shouldShowProjectInQuestTab(p, currentUser)
  ).length;
  const openRequisitionsCount = state.materialRequisitions.filter(
    (r) => r.status === 'Chờ duyệt xuất kho'
  ).length;

  const editedPartnersCount = (state.partnerDirectory ?? []).filter(
    (p) => countPartnerEditedFields(p) > 0
  ).length;
  const globalAlertBadges = evaluateGlobalSidebarAndTabBadges(
    state.projects,
    currentUser,
    state.acceptanceRecords,
    state.users
  );
  const pendingBonusPayoutCount = globalAlertBadges.bonusFundsBadge;
  const showBonusPayoutReminderBadge = pendingBonusPayoutCount > 0;

  const globalPriorityTasks = collectGlobalPersonalTasks(
    state.projects,
    currentUser,
    state.acceptanceRecords,
    state.users
  );
  const poActionCount = globalPriorityTasks.filter(
    (t) => t.actionItem?.tab === 'purchaseOrders'
  ).length;
  const expenseActionCount = globalPriorityTasks.filter(
    (t) =>
      t.actionItem?.tab === 'expenses' ||
      t.actionItem?.entityKind === 'PAYMENT_70' ||
      t.actionItem?.entityKind === 'BONUS_PAYOUT'
  ).length;
  const scheduleActionCount = globalPriorityTasks.filter(
    (t) => t.actionItem?.tab === 'schedule'
  ).length;

  const canOpenClientContractHubAction = canAccessClientContractHub(currentUser);
  const canOpenDocCheckAction =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'ACCOUNTANT' ||
    currentUser.role === 'PM';
  const canOpenAccountsAction = currentUser.role === 'SUPER_ADMIN';
  const canOpenPartnersAction =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'ACCOUNTANT' ||
    currentUser.role === 'PURCHASING' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM';
  const canOpenWarehouseAction =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'ACCOUNTANT' ||
    currentUser.role === 'PURCHASING' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM' ||
    currentUser.role === 'SITE_SUPERVISOR';
  const canCreateProjectAction =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM' ||
    currentUser.role === 'ACCOUNTANT';

  const visibleProjectsForUser = state.projects.filter((p) => canViewProject(p, currentUser));
  const clientContractAlertsCount = canOpenClientContractHubAction
    ? visibleProjectsForUser.reduce((sum, p) => {
        const actions = getFlatRoleActionItemsForProject(
          p,
          currentUser,
          state.acceptanceRecords,
          undefined,
          state.users
        );
        const paymentOrWarrantyActions = actions.filter(
          (a) =>
            a.entityKind === 'PAYMENT_70' ||
            a.targetDomId === 'alert-target-payment70' ||
            a.tab === 'warranty'
        ).length;
        const settlementRem = evaluateClientSettlementHandoverReminder(p);
        return sum + paymentOrWarrantyActions + (settlementRem.shouldDispatchNotification ? 1 : 0);
      }, 0)
    : 0;

  const handleToggleClientContractHub = () => {
    setActiveGlobalPopup(null);
    setIsClientContractActive(false);
    setShowAiTraining(false);
    setShowStandaloneDocCheck(false);
    const nextShow = !showGlobalContractHub;
    setShowGlobalContractHub(nextShow);
    setContractHubProjectId(null);
    pushNavEntry({
      selectedProjectId,
      activeGlobalPopup: null,
      showGlobalContractHub: nextShow,
      showAiTraining: false,
      showStandaloneDocCheck: false,
      contractHubProjectId: null,
      workspaceStage: currentWorkspaceNavRef.current.stage,
      workspaceTab: currentWorkspaceNavRef.current.tab,
      workspaceStage2ClientCashflow: currentWorkspaceNavRef.current.stage2ShowClientCashflow,
    });
  };

  const handleOpenStandaloneDocCheck = () => {
    setActiveGlobalPopup(null);
    setIsClientContractActive(false);
    setShowAiTraining(false);
    setShowGlobalContractHub(false);
    setContractHubProjectId(null);
    const nextShow = !showStandaloneDocCheck;
    setShowStandaloneDocCheck(nextShow);
    pushNavEntry({
      selectedProjectId: null,
      activeGlobalPopup: null,
      showGlobalContractHub: false,
      showAiTraining: false,
      showStandaloneDocCheck: nextShow,
      contractHubProjectId: null,
    });
  };

  const handleOpenAccountsFromTop = () => {
    setShowGlobalContractHub(false);
    setShowAiTraining(false);
    setShowStandaloneDocCheck(false);
    setContractHubProjectId(null);
    setSelectedProjectId(null);
    setIsClientContractActive(false);
    handleOpenGlobalPopup('accounts');
  };

  const handleCloseMobileSubScreen = () => {
    setShowGlobalContractHub(false);
    setShowStandaloneDocCheck(false);
    setShowAiTraining(false);
    setContractHubProjectId(null);
    setActiveGlobalPopup(null);
    setSelectedProjectId(null);
    setIsClientContractActive(false);
    pushNavEntry({
      selectedProjectId: null,
      activeGlobalPopup: null,
      showGlobalContractHub: false,
      showAiTraining: false,
      showStandaloneDocCheck: false,
      contractHubProjectId: null,
    });
  };

  const handleLogoutInternalUser = () => {
    setMobileAccountMenuOpen(false);
    clearStoredAuthSession();
    setSessionNotice(null);
    setActiveToastNotif(null);
    setRealUserId(null);
    setCurrentUserId(null);
    setSelectedProjectId(null);
    setShowGlobalContractHub(false);
    setShowAiTraining(false);
    setShowStandaloneDocCheck(false);
    setContractHubProjectId(null);
    setNavHistory([INITIAL_NAV_ENTRY]);
    setNavIndex(0);
  };

  const mobileHomeRailItems: Array<{
    id: string;
    label: string;
    icon: typeof Users;
    badge: number;
    onClick: () => void;
  }> = [
    ...(canOpenAccountsAction
      ? [
          {
            id: 'accounts',
            label: 'Nhân sự',
            icon: Users,
            badge: pendingApprovalsCount,
            onClick: handleOpenAccountsFromTop,
          },
        ]
      : []),
    ...(canOpenClientContractHubAction
      ? [
          {
            id: 'clients',
            label: 'Khách hàng',
            icon: Building2,
            badge: clientContractAlertsCount,
            onClick: handleToggleClientContractHub,
          },
        ]
      : []),
    ...(canOpenPartnersAction
      ? [
          {
            id: 'partners',
            label: 'Thầu phụ',
            icon: BookUser,
            badge: editedPartnersCount,
            onClick: () => {
              setShowGlobalContractHub(false);
              setShowStandaloneDocCheck(false);
              setShowAiTraining(false);
              setSelectedProjectId(null);
              handleOpenGlobalPopup('partners');
            },
          },
        ]
      : []),
    ...(canOpenWarehouseAction
      ? [
          {
            id: 'warehouse',
            label: 'Kho',
            icon: Package,
            badge: openRequisitionsCount,
            onClick: () => {
              setShowGlobalContractHub(false);
              setShowStandaloneDocCheck(false);
              setShowAiTraining(false);
              setSelectedProjectId(null);
              handleOpenGlobalPopup('warehouse');
            },
          },
        ]
      : []),
    ...(currentUser &&
    (currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT')
      ? [
          {
            id: 'bank-statement',
            label: 'Sao kê NH',
            icon: Landmark,
            badge: 0,
            onClick: () => setShowBankTransactionInbox(true),
          },
        ]
      : []),
  ];

  const isMobileSubScreenActive =
    !selectedProject &&
    (showGlobalContractHub ||
      showStandaloneDocCheck ||
      showAiTraining ||
      activeGlobalPopup !== null);
  const isMobileHomeActive = !selectedProject && !isMobileSubScreenActive;

  const openProjectById = (
    pid: string,
    opts?: {
      initialTab?: DetailTab;
      deepLink?: NotificationDeepLinkRequest | null;
      stage?: WorkspaceStageId;
    }
  ) => {
    markProjectChangeSeen(pid);
    const targetTab: DetailTab = opts?.initialTab ?? 'overview';
    const targetStage: WorkspaceStageId =
      opts?.stage ??
      (targetTab === 'overview'
        ? 'overview'
        : targetTab === 'handover' || targetTab === 'warranty'
        ? 'stage3_close'
        : 'stage2_exec');
    setShowGlobalContractHub(false);
    setShowAiTraining(false);
    setShowStandaloneDocCheck(false);
    setContractHubProjectId(null);
    setActiveGlobalPopup(null);
    setIsClientContractActive(false);
    setNotificationDeepLink(opts?.deepLink ?? null);
    setWorkspaceInitialTab(targetTab);
    setSelectedProjectId(pid);
    pushNavEntry({
      selectedProjectId: pid,
      activeGlobalPopup: null,
      showGlobalContractHub: false,
      showAiTraining: false,
      showStandaloneDocCheck: false,
      contractHubProjectId: null,
      workspaceStage: targetStage,
      workspaceTab: targetTab,
      workspaceStage2ClientCashflow: false,
    });
  };

  const handleOpenGlobalPopup = (id: Exclude<GlobalHudPopupId, null>) => {
    setShowStandaloneDocCheck(false);
    if (id === 'quest') {
      setProjectInitialTab('PENDING');
      setProjectTabNonce((n) => n + 1);
      setActiveGlobalPopup(null);
      pushNavEntry({
        selectedProjectId: null,
        activeGlobalPopup: null,
        showGlobalContractHub: false,
        showStandaloneDocCheck: false,
        contractHubProjectId: null,
      });
      return;
    }
    const nextPopup: GlobalHudPopupId = activeGlobalPopup === id ? null : id;
    setActiveGlobalPopup(nextPopup);
    pushNavEntry({
      selectedProjectId: null,
      activeGlobalPopup: nextPopup,
      showGlobalContractHub: false,
      showStandaloneDocCheck: false,
      contractHubProjectId: null,
    });
  };

  const handleNavRefresh = async () => {
    if (isRefreshingHud) return;
    setIsRefreshingHud(true);
    try {
      await refreshLatestProjectsFromSupabase(true);
    } finally {
      window.setTimeout(() => setIsRefreshingHud(false), 350);
    }
  };

  const handleExecuteGlobalTask = (task: GlobalPriorityTask) => {
    if (task.kind === 'ROLE_ACTION' && task.actionItem) {
      const deepLink = buildDeepLinkFromRoleAction(task.project.id, task.actionItem);
      openProjectById(task.project.id, {
        initialTab: deepLink.targetTab,
        deepLink,
      });
      return;
    }
    setProjectInitialTab('PENDING');
    setProjectTabNonce((n) => n + 1);
    setActiveGlobalPopup(null);
    setShowStandaloneDocCheck(false);
    setSelectedProjectId(null);
    pushNavEntry({
      selectedProjectId: null,
      activeGlobalPopup: null,
      showGlobalContractHub: false,
      showStandaloneDocCheck: false,
      contractHubProjectId: null,
    });
  };

  const globalPopupTitle =
    activeGlobalPopup === 'quest'
      ? `Bảng nhận nhiệm vụ (${visiblePendingProjectsCount})`
      : activeGlobalPopup === 'poQueue'
      ? 'Đặt hàng (PO) & Đề xuất'
      : activeGlobalPopup === 'expenseQueue'
      ? 'Chi phí (KT-02) & Thanh toán'
      : activeGlobalPopup === 'scheduleQueue'
      ? 'Tiến độ Thi công Công trường'
      : activeGlobalPopup === 'warehouse'
      ? 'Kho Vật Tư Công Ty (KCT)'
      : activeGlobalPopup === 'bonusFunds'
      ? 'Quỹ thưởng & Quyết toán'
      : activeGlobalPopup === 'partners'
      ? 'Nhà thầu & Nhân công'
      : activeGlobalPopup === 'accounts'
      ? 'Nhân sự & Tài khoản'
      : '';

  const mobileSubScreenTitle = showGlobalContractHub
    ? 'Hợp đồng & Thu CĐT'
    : showStandaloneDocCheck
    ? 'Kiểm tra HĐ & Hồ sơ'
    : showAiTraining
    ? 'Huấn luyện AI'
    : globalPopupTitle || 'Chi tiết';

  // Dedicated External Client & Partner Portal Shell (100% isolated from internal ERP sidebar/finance)
  if (isExternalPartner(currentUser)) {
    const assignedProjects = state.projects.filter((p) =>
      (currentUser.assignedProjectIds ?? []).includes(p.id)
    );
    const activePartnerProject =
      assignedProjects.find((p) => p.id === selectedProjectId) ?? assignedProjects[0] ?? null;

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="no-print sticky top-0 z-30 bg-[#2C334A] text-white border-b border-slate-700/80 shadow-sm">
          <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <NikkohLogo
                variant="light"
                size="xs"
                layout="inline"
                customLogoUrl={state.companyLogoUrl}
              />
              <span className="hidden sm:inline-block h-5 w-px bg-white/20" />
              <div className="hidden sm:block min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300 leading-none">
                  Cổng Thông Tin Dự Án Trực Tuyến
                </p>
                {activePartnerProject && (
                  <p className="text-xs font-semibold text-white truncate max-w-[320px] mt-0.5">
                    {activePartnerProject.code} — {activePartnerProject.name}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {renderDirectorRoleSwitcher(true)}
              {assignedProjects.length > 1 && (
                <select
                  aria-label="Chọn dự án được phân quyền"
                  value={activePartnerProject?.id ?? ''}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="bg-slate-800 border border-slate-600 text-white text-xs font-semibold rounded-lg px-2.5 py-1.5 max-w-[180px] sm:max-w-[240px]"
                >
                  {assignedProjects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.code} — {proj.name}
                    </option>
                  ))}
                </select>
              )}

              <a
                href={`tel:${NIKKOH_HOTLINE_DISPLAY.replace(/\s+/g, '')}`}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 text-xs font-semibold transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                Hotline: {NIKKOH_HOTLINE_DISPLAY}
              </a>

              <div className="text-right hidden sm:block">
                <p className="text-xs font-bold text-white leading-tight">{currentUser.name}</p>
                <p className="text-[10px] text-amber-300 font-semibold leading-tight">
                  {getRoleLabel(currentUser.role)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  clearStoredAuthSession();
                  setRealUserId(null);
                  setCurrentUserId(null);
                  setSelectedProjectId(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-rose-600 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-2 sm:p-3 w-full mx-auto">
          {activePartnerProject ? (
            <ProjectDetailWorkspace
              project={activePartnerProject}
              allProjects={assignedProjects}
              currentUser={currentUser}
              users={state.users}
              companyLogoUrl={state.companyLogoUrl}
              acceptanceRecords={state.acceptanceRecords.filter(
                (r) => r.projectId === activePartnerProject.id
              )}
              hideBackButton={true}
              onBack={() => {}}
              onOpenStaffProfile={() => {}}
              onReplaceTeamRole={() => {}}
              onCompleteProjectHandover={() => {}}
              onAddExpense={() => {}}
              onApproveExpense={() => {}}
              onRejectExpense={() => {}}
              onUpdateTaxRates={() => {}}
              onAddVariation={() => {}}
              onAddMaterial={() => {}}
              onUpdateMaterialApproval={handleUpdateMaterialApproval}
              onUpdateMaterialStatus={() => {}}
              onAddSample={() => {}}
              onUpdateSampleStatus={handleUpdateSampleStatus}
              onReplaceScheduleTasks={() => {}}
              onUpdateTaskActualProgress={() => {}}
              onUpdateTaskDates={() => {}}
              onAddDailyReport={() => {}}
              onUpdateSettlementDates={() => {}}
              onAddAcceptanceRecord={handleAddAcceptanceRecord}
              onUpdateAcceptanceRecord={handleUpdateAcceptanceRecord}
              onAddWarrantyIncident={handleAddWarrantyIncident}
              onToggleWarrantyStatus={() => {}}
              warehouseItems={[]}
              projectRequisitions={[]}
              onCreateRequisition={() => {}}
              onApproveRequisition={() => ({ ok: false })}
              onRejectRequisition={() => {}}
              onUpdateProjectInfo={async () => ({ ok: false })}
              initialTab={
                currentUser.partnerAccessStage === 'WARRANTY_ONLY' ? 'warranty' : workspaceInitialTab
              }
              onCreateWarrantyIncident={handleCreateWarrantyIncident}
              onClientConfirmWarrantyIncident={handleClientConfirmWarrantyIncident}
              onCreateDefect={handleCreateDefect}
              onReviewDefect={handleReviewDefect}
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto mt-10">
              <p className="text-base font-bold text-slate-900">
                Chưa có dự án nào được phân quyền cho tài khoản này
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Vui lòng liên hệ Ban Quản lý dự án Nikkoh qua Hotline{' '}
                <strong className="text-[#8B1E12]">{NIKKOH_HOTLINE_DISPLAY}</strong> để được hỗ trợ.
              </p>
            </div>
          )}
        </main>

        <footer className="no-print border-t border-slate-200 bg-white px-4 sm:px-6 py-3 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-700">{COMPANY_LEGAL_NAME}</span>
          <span>
            Hotline hỗ trợ Chủ đầu tư & Bảo hành:{' '}
            <strong className="text-[#8B1E12]">{NIKKOH_HOTLINE_DISPLAY}</strong>
          </span>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen hud-shell-bg relative overflow-x-hidden">
      {/* 1. UNIFIED STICKY DARK HEADER — HOME SCREEN (Dùng chung duy nhất cho cả Mobile & PC) */}
      {isMobileHomeActive && (
        <header
          data-testid="mobile-home-header"
          className="sticky top-0 z-40 min-h-[72px] md:min-h-[82px] py-2 bg-slate-900 text-white px-2.5 md:px-6 flex items-center border-b border-slate-700/80 shadow-md no-print"
        >
          <input
            ref={avatarUploadInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleHeaderAvatarFileChange(e)}
            className="hidden"
          />
          <div className="w-full max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 md:gap-4">
            <div className="relative min-w-0 flex-1 flex items-center gap-2.5 md:gap-3.5">
              {/* Khung Avatar hình vuông bo góc lớn (bấm trực tiếp để tải ảnh đại diện mới lên Supabase) */}
              <button
                type="button"
                data-testid="header-avatar-upload-btn"
                disabled={isUploadingHeaderAvatar}
                onClick={() => avatarUploadInputRef.current?.click()}
                title="Bấm để đổi ảnh đại diện"
                aria-label="Đổi ảnh đại diện"
                className="relative group w-14 h-14 md:w-16 md:h-16 rounded-xl border-2 border-amber-400/80 shadow-md overflow-hidden shrink-0 bg-gradient-to-br from-slate-700 to-slate-800 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
              >
                {currentUser.avatarUrl ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt={getHeaderRoleDisplayTitle(currentUser.role)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-blue-600 to-indigo-800 text-white">
                    <span className="text-sm md:text-base font-extrabold tracking-wide leading-none">
                      {getHeaderRoleDisplayTitle(currentUser.role).slice(0, 2)}
                    </span>
                    <Camera className="w-3.5 h-3.5 text-amber-300 mt-1 opacity-90" />
                  </div>
                )}

                {isUploadingHeaderAvatar ? (
                  <div className="absolute inset-0 bg-slate-950/70 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 text-amber-300 animate-spin" />
                  </div>
                ) : (
                  <div className="absolute inset-x-0 bottom-0 bg-slate-950/60 py-0.5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <Camera className="w-3 h-3 text-amber-300" />
                  </div>
                )}
              </button>

              {/* Chức danh viết hoa in đậm gọn gàng (Ẩn hoàn toàn tên cá nhân & Super Admin) + Nút mở menu tài khoản */}
              <button
                type="button"
                data-testid="mobile-account-menu-trigger"
                onClick={() => setMobileAccountMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 min-w-0 max-w-full text-left py-2 px-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
              >
                <span className="text-sm md:text-lg font-extrabold tracking-wide uppercase text-white truncate">
                  {getHeaderRoleDisplayTitle(currentUser.role)}
                </span>
                <ChevronDown className="w-4 h-4 md:w-5 md:h-5 text-amber-300 shrink-0" />
              </button>

              {mobileAccountMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMobileAccountMenuOpen(false)}
                  />
                  <div className="absolute left-0 top-full mt-2 w-64 rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-2xl p-1.5 z-50 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAccountMenuOpen(false);
                        avatarUploadInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-amber-600" />
                      <span>Đổi ảnh đại diện</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAccountMenuOpen(false);
                        void handleNavRefresh();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 text-blue-600 ${isRefreshingHud ? 'animate-spin' : ''}`}
                      />
                      <span>Đồng bộ dữ liệu mới nhất</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAccountMenuOpen(false);
                        setShowChangePasswordModal(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4 text-slate-600" />
                      <span>Đổi mật khẩu</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAccountMenuOpen(false);
                        setShowMySignatureModal(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <PenTool className="w-4 h-4 text-indigo-600" />
                      <span>Chữ ký số cá nhân</span>
                    </button>
                    <button
                      type="button"
                      data-testid="account-menu-zalo-btn"
                      onClick={() => {
                        setMobileAccountMenuOpen(false);
                        setShowZaloNotifyPanel(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <Bell className="w-4 h-4 text-blue-600" />
                      <span>Thông báo Zalo</span>
                    </button>
                    <div className="h-px bg-slate-200 my-1" />
                    <button
                      type="button"
                      onClick={handleLogoutInternalUser}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-rose-50 text-xs font-extrabold text-rose-700 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Đăng xuất</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-1.5 md:gap-2.5 w-full sm:w-auto">
              <HudTopRightBar
                currentUser={currentUser}
                notifications={state.notifications}
                companyLogoUrl={state.companyLogoUrl}
                pendingApprovalsCount={pendingApprovalsCount}
                isAccountsActive={activeGlobalPopup === 'accounts'}
                onOpenAccountsPopup={() => handleOpenGlobalPopup('accounts')}
                onMarkNotificationRead={handleMarkNotificationRead}
                onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
                onCleanDuplicateNotifications={handleCleanDuplicateNotifications}
                onSelectProjectFromNotification={(projectId) => setSelectedProjectId(projectId)}
                onSelectNotification={(notif) => {
                  if (!notif.read) handleMarkNotificationRead(notif.id);
                  if (!notif.projectId) return;
                  const found =
                    latestProjectsByIdRef.current[notif.projectId] ??
                    state.projects.find((p) => p.id === notif.projectId);
                  if (!found || !canViewProject(found, currentUser)) return;
                  const resolved = resolveNotificationNavigationTarget(notif, found);
                  openProjectById(found.id, {
                    initialTab: resolved.targetTab as DetailTab,
                    deepLink: { nonce: Date.now(), ...resolved },
                  });
                }}
                onOpenZaloSettings={() => setShowZaloNotifyPanel(true)}
                inline
              />
              {renderDirectorRoleSwitcher(false)}
              {canOpenClientContractHubAction && (
                <button
                  type="button"
                  data-testid="mobile-top-contract-btn"
                  onClick={handleToggleClientContractHub}
                  className="relative inline-flex items-center gap-1.5 h-9 px-2.5 md:h-11 md:px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold md:text-sm md:font-bold shadow-sm active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
                >
                  <FileSignature className="w-3.5 h-3.5 md:w-4 md:h-4 shrink-0" />
                  <span>HỢP ĐỒNG</span>
                  {clientContractAlertsCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] md:min-w-[20px] md:h-[20px] px-1 rounded-full bg-rose-600 text-white text-[10px] md:text-xs font-extrabold leading-none flex items-center justify-center ring-2 ring-white tabular-nums shadow-sm">
                      {clientContractAlertsCount > 99 ? '99+' : clientContractAlertsCount}
                    </span>
                  )}
                </button>
              )}
              {canOpenDocCheckAction && (
                <button
                  type="button"
                  data-testid="mobile-top-doc-check-btn"
                  onClick={handleOpenStandaloneDocCheck}
                  className="relative inline-flex items-center gap-1.5 h-9 px-2.5 md:h-11 md:px-5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-extrabold md:text-sm md:font-bold shadow-sm active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
                >
                  <SearchCheck className="w-3.5 h-3.5 md:w-4 md:h-4 shrink-0" />
                  <span className="md:hidden">Hồ sơ</span>
                  <span className="hidden md:inline">Kiểm tra Hồ sơ</span>
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* 2. UNIFIED STICKY DARK HEADER — SUB-SCREENS (Hợp đồng, Hồ sơ, Nhân sự, Thầu phụ, Kho...) */}
      {isMobileSubScreenActive && (
        <header
          data-testid="mobile-subscreen-header"
          className="sticky top-0 z-40 h-14 md:h-16 bg-slate-900 text-white px-2.5 md:px-6 flex items-center border-b border-slate-700/80 shadow-md no-print"
        >
          <div className="w-full max-w-5xl mx-auto flex items-center gap-2.5 md:gap-4">
            <button
              type="button"
              data-testid="mobile-subscreen-back-btn"
              onClick={handleCloseMobileSubScreen}
              aria-label="Quay lại"
              className="w-11 h-11 md:w-12 md:h-12 shrink-0 rounded-xl bg-gradient-to-b from-slate-700 to-slate-800 hover:from-slate-600 hover:to-slate-700 border-2 border-slate-400/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_3px_8px_rgba(0,0,0,0.48)] flex items-center justify-center text-amber-200 active:scale-95 transition-transform cursor-pointer"
            >
              <ChevronLeft className="w-6 h-6 md:w-7 md:h-7 stroke-[2.75]" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-sm md:text-base font-extrabold text-white truncate leading-tight">
                {mobileSubScreenTitle}
              </h1>
              <p className="text-[10px] md:text-xs font-semibold text-amber-200/90 uppercase tracking-wide truncate">
                {getHeaderRoleDisplayTitle(currentUser.role)}
              </p>
            </div>
            {renderDirectorRoleSwitcher(true)}
            <button
              type="button"
              onClick={handleCloseMobileSubScreen}
              aria-label="Đóng"
              className="w-9 h-9 md:w-10 md:h-10 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4 md:w-5 md:h-5" />
            </button>
          </div>
        </header>
      )}

      <RealtimeNotificationToast
        notification={activeToastNotif}
        onDismiss={() => setActiveToastNotif(null)}
        onOpen={(notif) => {
          setActiveToastNotif(null);
          if (!notif.read) {
            handleMarkNotificationRead(notif.id);
          }
          if (!notif.projectId) return;
          const found =
            latestProjectsByIdRef.current[notif.projectId] ??
            state.projects.find((p) => p.id === notif.projectId);
          if (!found || !canViewProject(found, currentUser)) return;
          touchActivity();
          const resolved = resolveNotificationNavigationTarget(notif, found);
          openProjectById(found.id, {
            initialTab: resolved.targetTab as DetailTab,
            deepLink: {
              nonce: Date.now(),
              ...resolved,
            },
          });
        }}
      />

      {/* 3. UNIFIED OPEN CENTER CANVAS (Mobile & PC dùng chung khung gọn gàng) */}
      <main
        className={`min-h-screen pb-28 md:pb-12 w-full mx-auto ${
          selectedProject || isMobileHomeActive
            ? 'pt-0 px-0'
            : 'pt-2.5 px-2.5 md:pt-5 md:px-6 max-w-5xl'
        }`}
      >
        {showAiTraining &&
        (currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') ? (
          <AiTrainingTab
            currentUser={currentUser}
            projects={state.projects.filter((p) => canViewProject(p, currentUser))}
            partnerDirectory={state.partnerDirectory ?? []}
            onClose={() => {
              setShowAiTraining(false);
              pushNavEntry({
                selectedProjectId,
                activeGlobalPopup: null,
                showGlobalContractHub: false,
                showAiTraining: false,
                contractHubProjectId: null,
                workspaceStage: currentWorkspaceNavRef.current.stage,
                workspaceTab: currentWorkspaceNavRef.current.tab,
                workspaceStage2ClientCashflow:
                  currentWorkspaceNavRef.current.stage2ShowClientCashflow,
              });
            }}
          />
        ) : showStandaloneDocCheck &&
          (currentUser.role === 'SUPER_ADMIN' ||
            currentUser.role === 'ACCOUNTANT' ||
            currentUser.role === 'PM') ? (
          <ClientContractHubTab
            standalone
            allProjects={state.projects.filter((p) => canViewProject(p, currentUser))}
            currentUser={currentUser}
            users={state.users}
            onCloseStandalone={() => {
              setShowStandaloneDocCheck(false);
              pushNavEntry({
                selectedProjectId: null,
                activeGlobalPopup: null,
                showGlobalContractHub: false,
                showAiTraining: false,
                showStandaloneDocCheck: false,
                contractHubProjectId: null,
              });
            }}
          />
        ) : showGlobalContractHub && canAccessClientContractHub(currentUser) ? (
          <ContractHubPortfolioView
            projects={state.projects.filter((p) => canViewProject(p, currentUser))}
            currentUser={currentUser}
            users={state.users}
            selectedProjectId={contractHubProjectId}
            onSelectProjectId={(pid) => {
              setContractHubProjectId(pid);
              pushNavEntry({
                selectedProjectId,
                activeGlobalPopup: null,
                showGlobalContractHub: true,
                contractHubProjectId: pid,
              });
            }}
            onCloseHub={() => {
              setShowGlobalContractHub(false);
              setContractHubProjectId(null);
              pushNavEntry({
                selectedProjectId,
                activeGlobalPopup: null,
                showGlobalContractHub: false,
                contractHubProjectId: null,
                workspaceStage: currentWorkspaceNavRef.current.stage,
                workspaceTab: currentWorkspaceNavRef.current.tab,
                workspaceStage2ClientCashflow:
                  currentWorkspaceNavRef.current.stage2ShowClientCashflow,
              });
            }}
            onUpdateProjectInfo={handleUpdateProjectInfo}
            onUpdateProjectTaxConfig={handleUpdateProjectTaxConfig}
            onSaveContractManagement={handleSaveContractManagement}
            onUpdateClientPaymentTerms={handleUpdateClientPaymentTerms}
            onConfirmClientPaymentStage={handleConfirmClientPaymentStage}
            onRevokeClientPaymentStage={handleRevokeClientPaymentStage}
            onConfirmWarrantyRecovery={handleConfirmWarrantyRecovery}
            onNotifyFormAssigned={handleNotifyFormAssigned}
          />
        ) : selectedProject ? (
          <div className="space-y-3">
            {isDirectorRealAccount && (
              <div
                data-testid="project-director-switcher-bar"
                className="no-print sticky top-0 z-30 bg-slate-900/95 backdrop-blur-xs border-b border-slate-700/80 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-sm text-white"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-amber-300 truncate">
                    {isDirectorImpersonating && currentUser
                      ? `Đang xem góc nhìn: ${getCleanHeaderRoleTitle(currentUser.role)}`
                      : `Góc nhìn chức danh:`}
                  </span>
                </div>
                {renderDirectorRoleSwitcher(true)}
              </div>
            )}
            {shouldUserAcknowledgeScheduleChangeAlert(currentUser, selectedProject) &&
              (() => {
                const activeAlert = getProjectScheduleChangeAlert(selectedProject);
                if (!activeAlert) return null;
                const isSavingAck = ackingScheduleAlertProjectId === selectedProject.id;
                return (
                  <div
                    data-testid={`project-top-schedule-alert-${selectedProject.id}`}
                    className="w-full max-w-[1220px] mx-auto rounded-2xl border-2 border-rose-500 bg-gradient-to-r from-rose-600 via-red-600 to-orange-600 text-white shadow-xl shadow-rose-500/35 px-4 py-3.5 sm:px-5 no-print"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/40 flex items-center justify-center shrink-0 animate-pulse">
                          <AlertTriangle className="w-6 h-6 text-yellow-200" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-yellow-300 text-rose-950 text-[11px] font-black uppercase tracking-wide animate-pulse">
                              Khẩn cấp · Chưa xác nhận
                            </span>
                            <span className="text-sm sm:text-base font-black tracking-tight">
                              🚨 THÔNG BÁO THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ
                            </span>
                          </div>
                          <p className="text-xs sm:text-sm font-bold text-rose-50">
                            Lịch cũ:{' '}
                            <span className="line-through opacity-85 font-mono-tabular">
                              {formatDateVN(activeAlert.oldStartDate)} – {formatDateVN(activeAlert.oldEndDate)}
                            </span>{' '}
                            → Lịch mới:{' '}
                            <span className="px-1.5 py-0.5 rounded bg-white text-rose-700 font-black font-mono-tabular">
                              {formatDateVN(activeAlert.newStartDate)} – {formatDateVN(activeAlert.newEndDate)}
                            </span>{' '}
                            · Người điều chỉnh: <span className="underline">{activeAlert.updatedBy}</span> (
                            {formatDateTimeShortVN(activeAlert.updatedAt)})
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isSavingAck}
                        data-testid={`project-top-schedule-ack-btn-${selectedProject.id}`}
                        onClick={() => void handleAcknowledgeScheduleChangeAlert(selectedProject.id)}
                        className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-white text-xs sm:text-sm font-black shadow-lg border border-white/30 cursor-pointer whitespace-nowrap transition-all"
                      >
                        {isSavingAck ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        <span>✅ Tôi đã nắm thông tin &amp; Xác nhận</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
          <ProjectDetailWorkspace
            project={selectedProject}
            allProjects={state.projects}
            currentUser={currentUser}
            users={state.users}
            companyLogoUrl={state.companyLogoUrl}
            acceptanceRecords={state.acceptanceRecords.filter(
              (r) => r.projectId === selectedProject.id
            )}
            onBack={() => {
              setSelectedProjectId(null);
              setActiveGlobalPopup(null);
              pushNavEntry({
                selectedProjectId: null,
                activeGlobalPopup: null,
                showGlobalContractHub: false,
                contractHubProjectId: null,
              });
            }}
            onOpenStaffProfile={(staff) => setProfileModalStaff(staff)}
            onReplaceTeamRole={handleReplaceTeamRole}
            onCompleteProjectHandover={handleCompleteProjectHandover}
            onDeleteProject={(pid) => void handleDeleteProject(pid)}
            onAssignQuestSlotUser={assignUserToQuestSlot}
            onCloseProjectQuest={handleCloseProjectQuest}
            onSaveContractors={handleSaveContractors}
            onSendContractorsToAccountant={handleSendContractorsToAccountant}
            onApproveSingleContractorToPurchasing={handleApproveSingleContractorToPurchasing}
            onAccountantConfirmContractor={handleAccountantConfirmContractor}
            onToggleAllowPmSubcontractors={handleToggleAllowPmSubcontractors}
            onToggleAccountantPoDelegation={handleToggleAccountantPoDelegation}
            onKt02FieldRequest={handleKt02FieldRequest}
            onKt02AccountantUpsert={handleKt02AccountantUpsert}
            onKt02AccountantDelete={handleKt02AccountantDelete}
            onKt02AddInstallment={handleKt02AddInstallment}
            onKt02RemoveInstallment={handleKt02RemoveInstallment}
            onKt02SubmitForApproval={handleKt02SubmitForApproval}
            onKt02SettleEntry={handleKt02SettleEntry}
            onKt02LeaderApprove={handleKt02LeaderApprove}
            onSoftDeleteKt02Entry={handleSoftDeleteKt02Entry}
            onTransferKt02Entry={handleTransferKt02Entry}
            onSoftDeleteOtherExpense={handleSoftDeleteOtherExpense}
            onTransferOtherExpense={handleTransferOtherExpense}
            onAddExpense={handleAddExpense}
            onApproveExpense={handleApproveExpense}
            onRejectExpense={handleRejectExpense}
            onUpdateTaxRates={handleUpdateTaxRates}
            onAddVariation={handleAddVariation}
            onAddMaterial={handleAddMaterial}
            onUpdateMaterial={handleUpdateMaterial}
            onUpdateMaterialApproval={handleUpdateMaterialApproval}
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
            onRefreshProjectExpenses={() => void refreshLatestProjectsFromSupabase(true)}
            onDirectAdjustPenalty={handleDirectAdjustPenalty}
            onProposePenaltyAdjustment={handleProposePenaltyAdjustment}
            onReviewPenaltyProposal={handleReviewPenaltyProposal}
            onAccountantConfirmPayment70={handleAccountantConfirmPayment70}
            onDirectorClosePayment70={handleDirectorClosePayment70}
            onUpdateBonusShares={handleUpdateProjectBonusShares}
            onAddTeamMember={handleAddTeamMember}
            onRemoveTeamMember={handleRemoveTeamMember}
            onRemoveAndHandoverMember={handleRemoveAndHandoverMember}
            onUpdateDepartedBonusDecision={handleUpdateDepartedBonusDecision}
            initialTab={workspaceInitialTab}
            onToggleAllowPmWarranty={handleToggleAllowPmWarranty}
            onCreateWarrantyIncident={handleCreateWarrantyIncident}
            onCompleteWarrantyIncident={handleCompleteWarrantyIncident}
            onConfirmWarrantyRecovery={handleConfirmWarrantyRecovery}
            onUpdateHandoverDate={handleUpdateHandoverDate}
            onUpdateClientPaymentTerms={handleUpdateClientPaymentTerms}
            onConfirmClientPaymentStage={handleConfirmClientPaymentStage}
            onRevokeClientPaymentStage={handleRevokeClientPaymentStage}
            onUpsertPurchaseOrder={handleUpsertPurchaseOrder}
            onConvertPrToPo={handleConvertPrToPo}
            onQuickCreatePoFromFieldProposal={handleQuickCreatePoFromFieldProposal}
            onRequestPoMissingInfo={handleRequestPoMissingInfo}
            onSubmitPoSupplement={handleSubmitPoSupplement}
            onCompletePurchaseOrder={handleCompletePurchaseOrder}
            onApprovePurchaseOrderTier={handleApprovePurchaseOrderTier}
            onDeletePurchaseOrder={handleDeletePurchaseOrder}
            onCancelFieldProposal={handleCancelFieldProposal}
            onCancelPurchaseOrder={handleCancelPurchaseOrder}
            onCancelContractor={handleCancelContractor}
            onHardDeleteCancelledItem={handleHardDeleteCancelledItem}
            onAdjustPurchaseOrder={handleAdjustPurchaseOrder}
            onRequestPurchasingAudit={handleRequestPurchasingAudit}
            onConfirmPoAuditValid={handleConfirmPoAuditValid}
            onCancelDuplicatePoAudit={handleCancelDuplicatePoAudit}
            onDirectCancelDuplicatePo={handleDirectCancelDuplicatePo}
            onMergeDuplicatePoAsInlineAddendum={handleMergeDuplicatePoAsInlineAddendum}
            onMarkDuplicatePosIndependent={handleMarkDuplicatePosIndependent}
            onUpsertInlineAddendum={handleUpsertInlineAddendum}
            onSubmitInlineAddendumForDirector={handleSubmitInlineAddendumForDirector}
            onApproveInlineAddendumByDirector={handleApproveInlineAddendumByDirector}
            onCancelInlineAddendum={handleCancelInlineAddendum}
            onSuperAdminDeleteDuplicatePo={handleSuperAdminDeleteDuplicatePo}
            onMarkPoInstallmentPaid={handleMarkPoInstallmentPaid}
            onUpdateLinkedContract={handleUpdateLinkedContract}
            onCompleteLinkedContract={handleCompleteLinkedContract}
            onSkipLinkedContract={handleSkipLinkedContract}
            onAccountantApproveContractPrint={handleAccountantApproveContractPrint}
            onAccountantReturnContract={handleAccountantReturnContract}
            initialFocusPoId={workspaceFocusPoId}
            initialFocusPaymentRequestId={workspaceFocusPaymentRequestId}
            onClearPoDeepLink={() => {
              setWorkspaceFocusPoId(null);
              setWorkspaceFocusPaymentRequestId(null);
            }}
            notificationDeepLink={notificationDeepLink}
            onClearNotificationDeepLink={() => setNotificationDeepLink(null)}
            onCreateAdHocPaymentRequest={handleCreateAdHocPaymentRequest}
            onUpsertPaymentRequest={handleUpsertPaymentRequest}
            onCompletePaymentRequest={handleCompletePaymentRequest}
            onAccountantApprovePaymentRequestPrint={handleAccountantApprovePaymentRequestPrint}
            onApprovePaymentRequestTier={handleApprovePaymentRequestTier}
            onAccountantReturnPaymentRequest={handleAccountantReturnPaymentRequest}
            onConfirmPaymentRequestPaid={handleConfirmPaymentRequestPaid}
            onImportKt02Excel={handleImportKt02Excel}
            onCreateFieldPoProposal={handleCreateFieldPoProposal}
            onRejectFieldPoProposal={handleRejectFieldPoProposal}
            onReviewFieldPoProposalAdvance={handleReviewFieldPoProposalAdvance}
            onReviewFieldPoProposalByPm={handleReviewFieldPoProposalByPm}
            onRequestFieldPoProposalSupplement={handleRequestFieldPoProposalSupplement}
            onResubmitFieldPoProposal={handleResubmitFieldPoProposal}
            onCreateSiteAdvance={handleCreateSiteAdvance}
            onReviewSiteAdvance={handleReviewSiteAdvance}
            onDisburseSiteAdvance={handleDisburseSiteAdvance}
            onSaveSiteAdvanceDraft={handleSaveSiteAdvanceDraft}
            onSubmitSiteAdvanceSettlement={handleSubmitSiteAdvanceSettlement}
            onReconcileSiteAdvance={handleReconcileSiteAdvance}
            onCreateThreeFlowExpense={handleCreateThreeFlowExpense}
            onLeaderReviewOtherExpense={handleLeaderReviewOtherExpense}
            onAccountantCheckTh3Docs={handleAccountantCheckTh3Docs}
            onResubmitTh3Docs={handleResubmitTh3Docs}
            onDirectorReviewTh3Dntt={handleDirectorReviewTh3Dntt}
            onSaveOtherExpenseDntt={handleSaveOtherExpenseDntt}
            onFinalizeOtherExpense={handleFinalizeOtherExpense}
            onCreatePartnerAccount={handleCreatePartnerAccount}
            onUpdatePartnerAccessStage={handleUpdatePartnerAccessStage}
            onResetPartnerPin={handleResetPartnerPin}
            onDeletePartnerAccount={handleDeletePartnerAccount}
            onToggleAllowClientDefectTab={handleToggleAllowClientDefectTab}
            onCreateDefect={handleCreateDefect}
            onMarkDefectFixed={handleMarkDefectFixed}
            onReviewDefect={handleReviewDefect}
            onClientConfirmWarrantyIncident={handleClientConfirmWarrantyIncident}
            onConfirmBonusPaid={handleConfirmBonusPaid}
            onRecalculateBonusSettlement={handleRecalculateBonusSettlement}
            onUpdateBonusMemberBank={handleUpdateBonusMemberBank}
            onUpdateBonusMemberTncn={handleUpdateBonusMemberTncn}
            onUpdateRevenueBonusConfig={handleUpdateRevenueBonusConfig}
            onUpdateProjectTaxConfig={handleUpdateProjectTaxConfig}
            onUpdateProjectBonusConfig={handleUpdateProjectBonusConfig}
            onSaveInitiationData={handleSaveInitiationData}
            onSavePreliminarySchedule={handleSavePreliminarySchedule}
            onIssueLaunchOrder={handleIssueLaunchOrder}
            onAcknowledgeLaunchOrder={handleAcknowledgeLaunchOrder}
            onSaveContractManagement={handleSaveContractManagement}
            onNotifyFormAssigned={handleNotifyFormAssigned}
            clientContractToggleNonce={clientContractToggleNonce}
            onClientContractActiveChange={setIsClientContractActive}
            partnerDirectory={state.partnerDirectory ?? []}
            onOpenCompanyWarehouse={() => {
              setSelectedProjectId(null);
              setShowGlobalContractHub(false);
              setActiveGlobalPopup('warehouse');
              pushNavEntry({
                selectedProjectId: null,
                activeGlobalPopup: 'warehouse',
                showGlobalContractHub: false,
                contractHubProjectId: null,
              });
            }}
            onUpsertDirectoryPartner={handleUpsertDirectoryPartner}
            onDeleteDirectoryPartner={handleDeleteDirectoryPartner}
            onClearPartnerHighlights={handleClearPartnerHighlights}
            onRescanPartnerDirectory={handleRescanPartnerDirectory}
            onSyncAllBonusSettlements={handleSyncAllBonusSettlementsToSupabase}
            externalNavCommand={workspaceExternalNav}
            onWorkspaceNavChange={(nav) => {
              currentWorkspaceNavRef.current = nav;
              pushNavEntry({
                selectedProjectId: selectedProject.id,
                activeGlobalPopup: null,
                showGlobalContractHub: false,
                contractHubProjectId: null,
                workspaceStage: nav.stage,
                workspaceTab: nav.tab,
                workspaceStage2ClientCashflow: nav.stage2ShowClientCashflow,
              });
            }}
          />
          </div>
        ) : activeGlobalPopup === null ? (
          <div className="w-full max-w-5xl mx-auto">
            {/* UNIFIED MINIMAL HOME SCREEN (Dùng chung cho cả Mobile & PC: 3-Tab Filter + Lưới thẻ 4 dòng gọn 2 cột trên PC + Thanh nút dọc phải theo phân quyền) */}
            {(() => {
              const mobilePendingList = visibleProjectsForUser.filter((p) =>
                shouldShowProjectInQuestTab(p, currentUser)
              );
              const mobileActiveList = visibleProjectsForUser.filter(
                (p) => getProjectTabStatus(p) === 'ACTIVE'
              );
              const mobileCompletedList = visibleProjectsForUser.filter(
                (p) => getProjectTabStatus(p) === 'COMPLETED'
              );
              const activeMobileProjects =
                mobileProjectTab === 'PENDING'
                  ? mobilePendingList
                  : mobileProjectTab === 'COMPLETED'
                  ? mobileCompletedList
                  : mobileActiveList;
              const getProjectGrandTotalAlerts = (p: Project) => {
                const hasScheduleAlert = shouldUserAcknowledgeScheduleChangeAlert(currentUser, p);
                return computeProjectRollupAlerts(
                  p,
                  currentUser,
                  state.acceptanceRecords,
                  state.users,
                  { hasScheduleChangeAlert: hasScheduleAlert }
                ).projectGrandTotalAlerts;
              };
              const countAlertsForList = (list: Project[]) =>
                list.reduce((acc, p) => acc + getProjectGrandTotalAlerts(p), 0);
              const pendingTotalAlerts = Math.max(
                mobilePendingList.length,
                countAlertsForList(mobilePendingList)
              );
              const mobileTabs: Array<{
                id: ProjectTabStatus;
                label: string;
                count: number;
                alertCount: number;
              }> = [
                {
                  id: 'PENDING',
                  label: 'Chờ nhận',
                  count: mobilePendingList.length,
                  alertCount: pendingTotalAlerts,
                },
                {
                  id: 'ACTIVE',
                  label: 'Đang chạy',
                  count: mobileActiveList.length,
                  alertCount: countAlertsForList(mobileActiveList),
                },
                {
                  id: 'COMPLETED',
                  label: 'Hoàn thành',
                  count: mobileCompletedList.length,
                  alertCount: countAlertsForList(mobileCompletedList),
                },
              ];
              const hasMobileRightRail = mobileHomeRailItems.length > 0;
              const todayHome = new Date().toISOString().slice(0, 10);
              const overdueRunning = mobileActiveList.filter(
                (p) => Boolean(p.endDate) && String(p.endDate).slice(0, 10) < todayHome
              );
              const homeAlertCount = mobileActiveList.reduce((acc, p) => {
                const hasScheduleAlert = shouldUserAcknowledgeScheduleChangeAlert(currentUser, p);
                const totalCardAlerts = computeProjectRollupAlerts(
                  p,
                  currentUser,
                  state.acceptanceRecords,
                  state.users,
                  { hasScheduleChangeAlert: hasScheduleAlert }
                ).projectGrandTotalAlerts;
                const isExecutiveViewer =
                  currentUser.role === 'SUPER_ADMIN' ||
                  currentUser.role === 'PROJECT_DIRECTOR';
                const execAlertSummary = isExecutiveViewer
                  ? computeExecutiveProjectAlertSummary(
                      p,
                      state.users,
                      state.acceptanceRecords
                    )
                  : null;
                return (
                  acc +
                  (execAlertSummary
                    ? Math.max(totalCardAlerts, execAlertSummary.totalAlertItems)
                    : totalCardAlerts)
                );
              }, 0);

              return (
                <div
                  data-testid="mobile-home-view"
                  className={`px-3 pt-3 md:px-6 md:pt-5 space-y-3 md:space-y-4 ${
                    hasMobileRightRail ? 'pb-28 md:pb-10 md:pr-24' : 'pb-6 md:pb-10'
                  }`}
                >
                  <div className="space-y-1">
                    <h1 className="text-2xl md:text-3xl font-extrabold text-slate-950 leading-tight">
                      Dự án
                    </h1>
                    <p className="text-sm md:text-base font-semibold text-slate-700">
                      {getHeaderRoleDisplayTitle(currentUser.role)} · xem việc cần làm trước, rồi mở dự án.
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-slate-300 bg-white px-3 py-3 md:px-4 md:py-3.5">
                      <p className="text-xs md:text-sm font-bold text-slate-600">Đang chạy</p>
                      <p className="text-2xl md:text-3xl font-extrabold text-slate-950 tabular-nums mt-0.5">
                        {mobileActiveList.length}
                      </p>
                    </div>
                    <div className={`rounded-xl border px-3 py-3 md:px-4 md:py-3.5 ${overdueRunning.length > 0 ? 'border-rose-300 bg-rose-50' : 'border-slate-300 bg-white'}`}>
                      <p className="text-xs md:text-sm font-bold text-slate-600">Quá hạn</p>
                      <p className={`text-2xl md:text-3xl font-extrabold tabular-nums mt-0.5 ${overdueRunning.length > 0 ? 'text-rose-700' : 'text-slate-950'}`}>
                        {overdueRunning.length}
                      </p>
                    </div>
                    <div className={`rounded-xl border px-3 py-3 md:px-4 md:py-3.5 ${homeAlertCount > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-300 bg-white'}`}>
                      <p className="text-xs md:text-sm font-bold text-slate-600">Cảnh báo</p>
                      <p className={`text-2xl md:text-3xl font-extrabold tabular-nums mt-0.5 ${homeAlertCount > 0 ? 'text-amber-800' : 'text-slate-950'}`}>
                        {homeAlertCount}
                      </p>
                    </div>
                  </div>
                  {/* 3-Tab Horizontal Filter Bar + Quick Create (+) */}
                  <div className="flex items-center gap-2 md:gap-3">
                    <div
                      role="tablist"
                      aria-label="Lọc dự án theo trạng thái"
                      className="flex-1 grid grid-cols-3 gap-1 bg-white p-1 rounded-xl border border-slate-200"
                    >
                      {mobileTabs.map((t) => {
                        const isSelected = mobileProjectTab === t.id;
                        const renderTabLogo = () => {
                          if (t.id === 'PENDING') {
                            return (
                              <svg
                                viewBox="0 0 36 36"
                                className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                                  isSelected ? 'drop-shadow-[0_2px_4px_rgba(217,119,6,0.45)]' : 'opacity-70 saturate-75'
                                }`}
                                aria-hidden="true"
                              >
                                <rect x="4" y="9" width="28" height="22" rx="4" fill="#d97706" />
                                <rect x="7" y="4" width="22" height="14" rx="2.5" fill="#fef3c7" stroke="#f59e0b" strokeWidth="1.5" />
                                <path d="M12 9h12M12 13h8" stroke="#b45309" strokeWidth="1.8" strokeLinecap="round" />
                                <path d="M4 15h8l2.5 3.5h7L24 15h8v12a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V15Z" fill="url(#pendingBoxGrad)" />
                                <rect x="13" y="21.5" width="10" height="3" rx="1.5" fill="#fef9c3" />
                                <defs>
                                  <linearGradient id="pendingBoxGrad" x1="4" y1="15" x2="32" y2="31" gradientUnits="userSpaceOnUse">
                                    <stop stopColor="#fbbf24" />
                                    <stop offset="1" stopColor="#b45309" />
                                  </linearGradient>
                                </defs>
                              </svg>
                            );
                          }
                          if (t.id === 'ACTIVE') {
                            return (
                              <svg
                                viewBox="0 0 36 36"
                                className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                                  isSelected ? 'drop-shadow-[0_2px_4px_rgba(37,99,235,0.45)]' : 'opacity-70 saturate-75'
                                }`}
                                aria-hidden="true"
                              >
                                <circle cx="18" cy="18" r="15" fill="url(#activeBgGrad)" />
                                <path d="M9 21a9 9 0 0 1 18 0v2H9v-2Z" fill="url(#helmetGrad)" stroke="#fef9c3" strokeWidth="1.2" />
                                <rect x="16" y="10" width="4" height="9" rx="2" fill="#fef08a" />
                                <rect x="6.5" y="22.5" width="23" height="3.5" rx="1.75" fill="#f59e0b" stroke="#78350f" strokeWidth="0.9" />
                                <path d="M12.5 26.5c1.3 1.9 3.2 2.8 5.5 2.8s4.2-.9 5.5-2.8" stroke="#dbeafe" strokeWidth="1.8" strokeLinecap="round" fill="none" />
                                <defs>
                                  <linearGradient id="activeBgGrad" x1="3" y1="3" x2="33" y2="33" gradientUnits="userSpaceOnUse">
                                    <stop stopColor="#2563eb" />
                                    <stop offset="1" stopColor="#1e3a8a" />
                                  </linearGradient>
                                  <linearGradient id="helmetGrad" x1="9" y1="11" x2="27" y2="23" gradientUnits="userSpaceOnUse">
                                    <stop stopColor="#fde047" />
                                    <stop offset="1" stopColor="#f59e0b" />
                                  </linearGradient>
                                </defs>
                              </svg>
                            );
                          }
                          return (
                            <svg
                              viewBox="0 0 36 36"
                              className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                                isSelected ? 'drop-shadow-[0_2px_4px_rgba(16,185,129,0.45)]' : 'opacity-70 saturate-75'
                              }`}
                              aria-hidden="true"
                            >
                              <path d="M18 3 30 7.5v9.8c0 7.2-5 12.6-12 15.7C11 29.9 6 24.5 6 17.3V7.5L18 3Z" fill="url(#doneShieldGrad)" stroke="#a7f3d0" strokeWidth="1.3" />
                              <path d="M12.5 11.5h11v4.2a5.5 5.5 0 0 1-11 0v-4.2Z" fill="url(#doneCupGrad)" stroke="#fef9c3" strokeWidth="1" />
                              <path d="M12.5 13H10a2 2 0 0 0 2 2.5h.6M23.5 13H26a2 2 0 0 1-2 2.5h-.6" stroke="#fde047" strokeWidth="1.5" strokeLinecap="round" fill="none" />
                              <rect x="16.5" y="21" width="3" height="3.2" fill="#fbbf24" />
                              <rect x="13.5" y="24" width="9" height="2.4" rx="1.2" fill="#fde047" />
                              <path d="m18 13.4.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3.9-1.8Z" fill="#78350f" />
                              <defs>
                                <linearGradient id="doneShieldGrad" x1="6" y1="3" x2="30" y2="33" gradientUnits="userSpaceOnUse">
                                  <stop stopColor="#10b981" />
                                  <stop offset="1" stopColor="#065f46" />
                                </linearGradient>
                                <linearGradient id="doneCupGrad" x1="12" y1="11" x2="24" y2="21" gradientUnits="userSpaceOnUse">
                                  <stop stopColor="#fef08a" />
                                  <stop offset="1" stopColor="#d97706" />
                                </linearGradient>
                              </defs>
                            </svg>
                          );
                        };
                        return (
                          <button
                            key={t.id}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            data-testid={`mobile-home-tab-${t.id}`}
                            onClick={() => setMobileProjectTab(t.id)}
                            className={`relative min-h-[44px] py-2 px-1.5 md:px-3 rounded-lg text-xs md:text-sm transition-all cursor-pointer flex items-center justify-center gap-1 ${
                              isSelected
                                ? 'bg-slate-900 text-white font-extrabold'
                                : 'bg-transparent text-slate-700 font-semibold'
                            }`}
                          >
                            <span className="leading-tight text-center">
                              {t.label} ({t.count})
                            </span>
                            {t.alertCount > 0 && (
                              <span className="absolute -top-1.5 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold leading-none flex items-center justify-center ring-2 ring-white tabular-nums">
                                {t.alertCount > 99 ? '99+' : t.alertCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {canCreateProjectAction && (
                      <button
                        type="button"
                        data-testid="mobile-create-project-btn"
                        onClick={() => setShowCreateProjectModal(true)}
                        title="Tạo dự án mới"
                        aria-label="Tạo dự án mới"
                        className="w-10 h-10 md:w-12 md:h-12 shrink-0 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-md active:scale-95 transition-transform cursor-pointer"
                      >
                        <Plus className="w-5 h-5 md:w-6 md:h-6 stroke-[2.5]" />
                      </button>
                    )}
                  </div>

                  {/* Launch Order Banner */}
                  <LaunchOrderBanner
                    projects={state.projects}
                    currentUser={currentUser}
                    onAcknowledgeLaunchOrder={handleAcknowledgeLaunchOrder}
                    onOpenProject={(pid) => {
                      openProjectById(pid, { initialTab: 'overview' });
                    }}
                  />

                  {(() => {
                    const isDirectorHome =
                      currentUser.role === 'SUPER_ADMIN' ||
                      currentUser.role === 'PROJECT_DIRECTOR';
                    const directorWork = isDirectorHome
                      ? [...mobileActiveList, ...mobileCompletedList].flatMap((p) => {
                          const summary = computeExecutiveProjectAlertSummary(
                            p,
                            state.users,
                            state.acceptanceRecords
                          );
                          return summary.quickApprovalItems.slice(0, 4).map((item) => ({
                            projectId: p.id,
                            projectName: p.name,
                            title: item.title,
                          }));
                        })
                      : [];
                    if (overdueRunning.length === 0 && directorWork.length === 0) return null;
                    return (
                      <div className="space-y-2">
                        {overdueRunning.length > 0 && (
                          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 text-sm text-rose-950">
                            <p className="font-extrabold leading-snug text-base">
                              {overdueRunning.length} dự án đã quá ngày kết thúc nhưng vẫn đang chạy
                            </p>
                            <ul className="mt-2 space-y-1.5">
                              {overdueRunning.map((p) => (
                                <li key={p.id}>
                                  <button
                                    type="button"
                                    onClick={() => openProjectById(p.id, { initialTab: 'overview' })}
                                    className="w-full min-h-[44px] text-left font-bold hover:underline cursor-pointer break-words"
                                  >
                                    {p.name}
                                    <span className="block text-sm font-semibold text-rose-800">
                                      Hết hạn {formatDateVN(p.endDate)} · mở để đóng hoặc gia hạn
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {directorWork.length > 0 && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-950">
                            <p className="font-extrabold">Việc cần duyệt hôm nay</p>
                            <ul className="mt-2 space-y-2">
                              {directorWork.slice(0, 8).map((item, idx) => (
                                <li key={`${item.projectId}-${idx}`}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openProjectById(item.projectId, { initialTab: 'overview' })
                                    }
                                    className="w-full min-h-[44px] text-left font-semibold hover:underline cursor-pointer break-words"
                                  >
                                    {item.projectName}: {item.title}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Compact 4-Info Project Cards (1 cột trên Mobile, 2 cột thoáng mắt trên PC) */}
                  {activeMobileProjects.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 md:p-12 text-center">
                      <p className="text-sm md:text-base font-bold text-slate-700">
                        Không có dự án nào ở mục này
                      </p>
                      <p className="text-xs md:text-sm text-slate-500 mt-1">
                        Chuyển tab phía trên để xem các dự án khác.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeMobileProjects.map((p) => {
                        const hasScheduleAlert = shouldUserAcknowledgeScheduleChangeAlert(
                          currentUser,
                          p
                        );
                        const rollup = computeProjectRollupAlerts(
                          p,
                          currentUser,
                          state.acceptanceRecords,
                          state.users,
                          { hasScheduleChangeAlert: hasScheduleAlert }
                        );
                        const totalCardAlerts = rollup.projectGrandTotalAlerts;
                        const isExecutiveViewer =
                          currentUser.role === 'SUPER_ADMIN' ||
                          currentUser.role === 'PROJECT_DIRECTOR';
                        const execAlertSummary = isExecutiveViewer
                          ? computeExecutiveProjectAlertSummary(
                              p,
                              state.users,
                              state.acceptanceRecords
                            )
                          : null;
                        const effectiveCardAlerts = execAlertSummary
                          ? Math.max(totalCardAlerts, execAlertSummary.totalAlertItems)
                          : totalCardAlerts;
                        const leadPmName =
                          state.users.find((u) => u.id === p.leadPmId)?.name || 'Chưa gán';
                        const progressPct = resolveProjectProgressPercent(p);
                        const projectOverdue =
                          p.stage !== 'COMPLETED' && isProjectPastEndDate(p.endDate);
                        const progressStale =
                          p.stage !== 'COMPLETED' && progressPct <= 0;
                        const canSeeContractVal = canViewFinancialProjectTotals(currentUser, p);
                        const contractVal = canSeeContractVal
                          ? calculateProjectFinancials(p).effectiveContractValue
                          : 0;
                        const workChips = [
                          rollup.poTabCount > 0 ? `PO ${rollup.poTabCount}` : null,
                          rollup.contractTabCount > 0 ? `Hợp đồng ${rollup.contractTabCount}` : null,
                          rollup.dnttTabCount > 0 ? `ĐNTT ${rollup.dnttTabCount}` : null,
                          rollup.scheduleAlerts > 0 ? `Tiến độ ${rollup.scheduleAlerts}` : null,
                          rollup.expensesAlerts > 0 ? `Chi phí ${rollup.expensesAlerts}` : null,
                          rollup.clientCashflowAlerts > 0 ? `Thu CĐT ${rollup.clientCashflowAlerts}` : null,
                          rollup.materialsAlerts > 0 ? `Vật tư ${rollup.materialsAlerts}` : null,
                          rollup.handoverAlerts > 0 ? `Nghiệm thu ${rollup.handoverAlerts}` : null,
                        ].filter((label): label is string => Boolean(label));

                        return (
                          <div
                            key={p.id}
                            role="button"
                            tabIndex={0}
                            data-testid={`mobile-project-card-${p.id}`}
                            onClick={() => openProjectById(p.id, { initialTab: 'overview' })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openProjectById(p.id, { initialTab: 'overview' });
                              }
                            }}
                            className={`relative w-full text-left rounded-xl border px-3.5 py-3.5 md:px-5 md:py-4 hover:bg-slate-50 active:bg-slate-100 cursor-pointer space-y-3 ${
                              projectOverdue || hasScheduleAlert || (execAlertSummary && execAlertSummary.redGroupCount > 0)
                                ? 'border-rose-300 bg-rose-50/70'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <h2 className="text-lg md:text-xl font-extrabold text-slate-950 leading-snug break-words">
                                  {p.name}
                                </h2>
                                <p className="text-sm md:text-base font-semibold text-slate-700 mt-1 break-words">
                                  {p.code}
                                  {p.client ? ` · ${p.client}` : ''}
                                </p>
                              </div>
                              {effectiveCardAlerts > 0 && (
                                <span
                                  data-testid={`mobile-project-card-badge-${p.id}`}
                                  className="shrink-0 inline-flex items-center min-h-[32px] px-2.5 rounded-full bg-rose-600 text-white text-sm font-extrabold tabular-nums"
                                >
                                  {effectiveCardAlerts > 99 ? '99+' : effectiveCardAlerts} việc
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {p.stage === 'COMPLETED' ? (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-emerald-600 text-white text-xs md:text-sm font-extrabold">
                                  Hoàn thành
                                </span>
                              ) : projectOverdue ? (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-rose-600 text-white text-xs md:text-sm font-extrabold">
                                  Quá hạn
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-800 text-white text-xs md:text-sm font-extrabold">
                                  Đang chạy
                                </span>
                              )}
                              {progressStale && (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-xs md:text-sm font-extrabold">
                                  Tiến độ chưa cập nhật
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm md:text-base">
                              <p className="rounded-lg bg-white/80 border border-slate-200 px-3 py-2">
                                <span className="block text-xs font-bold text-slate-500">PIC</span>
                                <span className="font-extrabold text-slate-950 break-words">{leadPmName}</span>
                              </p>
                              <p className="rounded-lg bg-white/80 border border-slate-200 px-3 py-2 tabular-nums">
                                <span className="block text-xs font-bold text-slate-500">Lịch thi công</span>
                                <span className="font-extrabold text-slate-950">
                                  {formatDateVN(p.startDate)} – {formatDateVN(p.endDate)}
                                </span>
                              </p>
                              {canSeeContractVal && (
                                <p className="rounded-lg bg-white/80 border border-slate-200 px-3 py-2 tabular-nums sm:col-span-2">
                                  <span className="block text-xs font-bold text-slate-500">Giá trị HĐ</span>
                                  <span className="font-extrabold text-slate-950">{formatVND(contractVal)}</span>
                                </p>
                              )}
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <p className="text-sm font-bold text-slate-700">Tiến độ thi công</p>
                                <p className="text-sm md:text-base font-extrabold text-slate-950 tabular-nums">
                                  {progressPct}%
                                </p>
                              </div>
                              <div className="w-full h-3 rounded-full bg-slate-200 border border-slate-300 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    p.stage === 'COMPLETED'
                                      ? 'bg-emerald-500'
                                      : projectOverdue
                                      ? 'bg-rose-600'
                                      : 'bg-sky-600'
                                  }`}
                                  style={{ width: `${Math.min(100, Math.max(progressPct > 0 ? 4 : 0, progressPct))}%` }}
                                />
                              </div>
                            </div>

                            {workChips.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {workChips.map((label) => (
                                  <span
                                    key={label}
                                    className="inline-flex items-center px-2.5 py-1 rounded-md bg-white border border-rose-200 text-rose-800 text-xs md:text-sm font-extrabold"
                                  >
                                    {label}
                                  </span>
                                ))}
                              </div>
                            )}

                            {execAlertSummary && execAlertSummary.homeBadges.length > 0 && (
                              <div
                                data-testid={`exec-project-card-alerts-${p.id}`}
                                className="flex flex-wrap gap-1.5"
                              >
                                {execAlertSummary.homeBadges.slice(0, 4).map((badge) => (
                                  <span
                                    key={badge.id}
                                    className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs md:text-sm font-bold leading-snug border ${
                                      badge.tone === 'red'
                                        ? 'bg-white border-rose-300 text-rose-800'
                                        : 'bg-white border-amber-300 text-amber-900'
                                    }`}
                                  >
                                    {badge.label}
                                  </span>
                                ))}
                                {execAlertSummary.homeBadges.length > 4 && (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs md:text-sm font-bold bg-white border border-slate-300 text-slate-700">
                                    +{execAlertSummary.homeBadges.length - 4} cảnh báo khác
                                  </span>
                                )}
                              </div>
                            )}

                            {hasScheduleAlert && (
                              <div className="flex items-start gap-1.5 px-2.5 py-2 rounded-lg bg-white border border-rose-300 text-sm font-bold text-rose-800">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                <span>Vừa đổi lịch khởi công — chạm để xác nhận</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Role-Based Fixed Right Vertical Action Rail (Phóng to 64x64px trên PC, ẩn hoàn toàn nếu tài khoản không có nút phụ nào) */}
                  {hasMobileRightRail && (
                    <aside
                      aria-label="Chức năng nhanh theo phân quyền"
                      data-testid="mobile-home-right-rail"
                      className="nikkoh-phone-rail no-print fixed right-1.5 md:right-4 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-2 md:gap-3 py-2 px-1 md:py-3 md:px-2 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-600/70 shadow-2xl"
                    >
                      {mobileHomeRailItems.map((item) => {
                        const ItemIcon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-testid={`mobile-home-rail-${item.id}`}
                            onClick={item.onClick}
                            title={item.label}
                            aria-label={item.label}
                            className="relative w-11 h-11 md:w-16 md:h-16 rounded-xl md:rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-500/75 text-white flex flex-col items-center justify-center gap-0.5 md:gap-1 active:scale-95 transition-transform cursor-pointer shadow-sm"
                          >
                            <ItemIcon className="w-4 h-4 md:w-6 md:h-6 text-amber-200 shrink-0" />
                            <span className="text-[8px] md:text-xs font-bold md:font-semibold leading-none text-slate-100 max-w-[40px] md:max-w-[58px] truncate">
                              {item.label}
                            </span>
                            {item.badge > 0 && (
                              <span
                                data-testid={`mobile-home-rail-badge-${item.id}`}
                                className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] md:min-w-[20px] md:h-[20px] px-1 rounded-full bg-rose-600 text-white text-[10px] md:text-xs font-extrabold leading-none flex items-center justify-center ring-2 ring-white tabular-nums shadow-sm"
                              >
                                {item.badge > 99 ? '99+' : item.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </aside>
                  )}
                </div>
              );
            })()}
          </div>
        ) : (
          <HudTasksMailPopupShell
            title={globalPopupTitle}
            onBack={() => setActiveGlobalPopup(null)}
          >
            {activeGlobalPopup === 'bonusFunds' ? (
              <BonusFundsView
                projects={state.projects}
                users={state.users}
                currentUser={currentUser}
                companyLogoUrl={state.companyLogoUrl}
                onOpenProject={(pid) => {
                  setWorkspaceInitialTab('handover');
                  setWorkspaceFocusPoId(null);
                  setWorkspaceFocusPaymentRequestId(null);
                  setSelectedProjectId(pid);
                }}
                onConfirmBonusPaid={handleConfirmBonusPaid}
                onRecalculateBonusSettlement={handleRecalculateBonusSettlement}
                onUpdateBonusMemberBank={handleUpdateBonusMemberBank}
                onUpdateBonusMemberTncn={handleUpdateBonusMemberTncn}
                onUpdateRevenueBonusConfig={handleUpdateRevenueBonusConfig}
                onUpdateProjectTaxConfig={handleUpdateProjectTaxConfig}
                onUpdateProjectBonusConfig={handleUpdateProjectBonusConfig}
                onSyncAllBonusSettlements={handleSyncAllBonusSettlementsToSupabase}
              />
            ) : activeGlobalPopup === 'warehouse' ? (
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
                }}
              />
            ) : activeGlobalPopup === 'partners' ? (
              <PartnerDirectoryView
                currentUser={currentUser}
                partners={state.partnerDirectory ?? []}
                onUpsertPartner={handleUpsertDirectoryPartner}
                onDeletePartner={handleDeleteDirectoryPartner}
                onClearHighlights={handleClearPartnerHighlights}
                onRescanFromProjects={handleRescanPartnerDirectory}
              />
            ) : activeGlobalPopup === 'accounts' ? (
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
                onUpdateUserSignature={handleUpdateUserSignature}
              />
            ) : (
              <HudCrossProjectQueue
                mode={
                  activeGlobalPopup === 'expenseQueue' || activeGlobalPopup === 'scheduleQueue'
                    ? activeGlobalPopup
                    : 'poQueue'
                }
                projects={state.projects}
                currentUser={currentUser}
                users={state.users}
                acceptanceRecords={state.acceptanceRecords}
                onOpenProjectTab={(pid, tab) => {
                  setNotificationDeepLink(null);
                  setWorkspaceInitialTab(tab);
                  setSelectedProjectId(pid);
                }}
                onOpenProjectAction={(pid, item) => {
                  const deepLink = buildDeepLinkFromRoleAction(pid, item);
                  setWorkspaceInitialTab(deepLink.targetTab);
                  setSelectedProjectId(pid);
                  setNotificationDeepLink(deepLink);
                }}
              />
            )}
          </HudTasksMailPopupShell>
        )}
      </main>

      {/* Đã loại bỏ HudBottomActionBar cũ của PC để dùng chung 1 giao diện gọn tối giản duy nhất */}

      {showBankTransactionInbox &&
        (currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') && (
          <BankTransactionInboxModal
            projects={state.projects}
            currentUser={currentUser}
            onClose={() => setShowBankTransactionInbox(false)}
            onAddExpense={handleAddExpense}
            onConfirmClientPaymentStage={handleConfirmClientPaymentStage}
            onConfirmPaymentRequestPaid={handleConfirmPaymentRequestPaid}
            onKt02AddInstallment={handleKt02AddInstallment}
          />
        )}

      {showZaloNotifyPanel && (
        <ZaloNotifyPanel
          currentUser={currentUser}
          onClose={() => setShowZaloNotifyPanel(false)}
          onSaveOwnZalo={handleSaveOwnZalo}
        />
      )}

      {/* Mandatory First-Login Password Change Pop-up (Internal Staff Only — never force Client PIN change) */}
      {currentUser.isFirstLogin && !isExternalPartner(currentUser) && (
        <ChangePasswordModal
          user={currentUser}
          mode="first-login"
          onSubmitChange={(cur, next) => handlePasswordSubmit(cur, next, false)}
        />
      )}

      {/* Self-Service Voluntary Password Change Pop-up */}
      {!currentUser.isFirstLogin && !isExternalPartner(currentUser) && showChangePasswordModal && (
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
          partnerDirectory={state.partnerDirectory ?? []}
          onClose={() => setShowCreateProjectModal(false)}
          onCreateProject={handleCreateProject}
        />
      )}

      {editingProjectId && (() => {
        const editingProj = state.projects.find((p) => p.id === editingProjectId);
        if (!editingProj) return null;
        return (
          <ProjectEditModal
            project={editingProj}
            currentUser={currentUser}
            partnerDirectory={state.partnerDirectory ?? []}
            onClose={() => setEditingProjectId(null)}
            onSave={handleUpdateProjectInfo}
          />
        );
      })()}

      {profileModalStaff && (
        <StaffProfileModal
          staff={profileModalStaff}
          viewer={currentUser}
          projects={state.projects}
          onClose={() => setProfileModalStaff(null)}
        />
      )}

      {showMySignatureModal && !isExternalPartner(currentUser) && (
        <SignatureEditorModal
          targetUser={currentUser}
          onClose={() => setShowMySignatureModal(false)}
          onSaveSignature={handleUpdateUserSignature}
        />
      )}

      {/* Pop-up cảnh báo tổng hợp ngay khi đăng nhập (Màn hình Danh sách dự án) */}
      {!selectedProject &&
        !currentUser.isFirstLogin &&
        (() => {
          const pendingLoginProjects = state.projects.filter((p) =>
            shouldUserAcknowledgeScheduleChangeAlert(currentUser, p)
          );
          if (pendingLoginProjects.length === 0) return null;
          const popupSignature = `${currentUser.id}::${pendingLoginProjects
            .map((p) => `${p.id}:${getProjectScheduleChangeAlert(p)?.id ?? ''}`)
            .join('|')}`;
          if (dismissedLoginSchedulePopupKey === popupSignature) return null;

          return (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-label="Cảnh báo tổng hợp thay đổi ngày khởi công / tiến độ"
              data-testid="schedule-change-login-summary-modal"
              className="fixed inset-0 z-[115] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
            >
              <div className="w-full max-w-2xl rounded-3xl bg-white border-4 border-rose-500 shadow-2xl shadow-rose-600/45 overflow-hidden max-h-[90vh] flex flex-col">
                <div className="bg-gradient-to-r from-rose-600 via-red-600 to-orange-600 px-6 py-5 text-white animate-pulse shrink-0">
                  <div className="flex items-start gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-white/20 border-2 border-yellow-300 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-7 h-7 text-yellow-200" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-black uppercase tracking-widest text-yellow-200">
                        Cảnh báo khẩn cấp · {pendingLoginProjects.length} dự án chưa xác nhận
                      </div>
                      <h2 className="text-lg sm:text-xl font-black leading-tight mt-0.5">
                        🚨 DỰ ÁN VỪA ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ
                      </h2>
                      <p className="text-xs sm:text-sm font-bold text-rose-100 mt-1">
                        Vui lòng bấm vào từng dự án bên dưới để xem chi tiết lịch mới và bấm xác nhận. Cảnh báo sẽ giữ nguyên cho tới khi bạn xác nhận trong dự án.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-3 overflow-y-auto flex-1">
                  {pendingLoginProjects.map((p) => {
                    const alert = getProjectScheduleChangeAlert(p);
                    if (!alert) return null;
                    return (
                      <div
                        key={p.id}
                        className="rounded-2xl border-2 border-rose-300 bg-rose-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm sm:text-base font-black text-slate-900">
                            {p.name}{' '}
                            <span className="text-xs font-extrabold text-rose-700">({p.code})</span>
                          </div>
                          <div className="text-xs sm:text-sm font-bold text-slate-700">
                            Lịch cũ:{' '}
                            <span className="line-through text-slate-500 font-mono-tabular">
                              {formatDateVN(alert.oldStartDate)} – {formatDateVN(alert.oldEndDate)}
                            </span>{' '}
                            → Lịch mới:{' '}
                            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-black font-mono-tabular">
                              {formatDateVN(alert.newStartDate)} – {formatDateVN(alert.newEndDate)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600">
                            Điều chỉnh bởi <strong className="text-slate-800">{alert.updatedBy}</strong> ·{' '}
                            {formatDateTimeShortVN(alert.updatedAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid={`login-schedule-modal-open-${p.id}`}
                          onClick={() => {
                            setActiveGlobalPopup(null);
                            setShowGlobalContractHub(false);
                            setShowAiTraining(false);
                            setShowStandaloneDocCheck(false);
                            openProjectById(p.id, { initialTab: 'overview' });
                          }}
                          className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-orange-600 hover:brightness-105 text-white text-xs sm:text-sm font-black shadow-md cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-4 h-4" />
                          <span>Vào dự án để xác nhận</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end shrink-0">
                  <button
                    type="button"
                    onClick={() => setDismissedLoginSchedulePopupKey(popupSignature)}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Tạm ẩn để xem danh sách (cảnh báo vẫn nổi bật ngoài thẻ dự án)
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Mandatory Urgent Pop-up: Nhân sự liên quan dự án phải xác nhận khi Giám đốc / GĐDA đổi Ngày khởi công / Tiến độ */}
      {selectedProject &&
        shouldUserAcknowledgeScheduleChangeAlert(currentUser, selectedProject) &&
        (() => {
          const alert = getProjectScheduleChangeAlert(selectedProject);
          if (!alert) return null;
          const isSavingAck = ackingScheduleAlertProjectId === selectedProject.id;
          const deltaLabel =
            alert.deltaDays > 0
              ? `Dời trễ +${alert.deltaDays} ngày`
              : alert.deltaDays < 0
              ? `Đẩy sớm ${Math.abs(alert.deltaDays)} ngày`
              : 'Thay đổi thời hạn thi công';
          return (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-label="Thông báo thay đổi ngày khởi công / tiến độ"
              data-testid={`schedule-change-mandatory-modal-${selectedProject.id}`}
              className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
            >
              <div className="w-full max-w-xl rounded-3xl bg-white border-4 border-rose-500 shadow-2xl shadow-rose-600/45 overflow-hidden">
                {/* Header đỏ nhấp nháy nổi bật */}
                <div className="bg-gradient-to-r from-rose-600 via-red-600 to-orange-600 px-6 py-5 text-white animate-pulse">
                  <div className="flex items-start gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-white/20 border-2 border-white/50 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-7 h-7 text-yellow-200" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-black uppercase tracking-widest text-yellow-200">
                        Cảnh báo khẩn cấp · Bắt buộc xác nhận
                      </div>
                      <h2 className="text-lg sm:text-xl font-black leading-tight mt-0.5">
                        🚨 THÔNG BÁO THAY ĐỔI NGÀY KHỞI CÔNG / TIẾN ĐỘ
                      </h2>
                      <p className="text-xs sm:text-sm font-bold text-rose-100 mt-1 truncate">
                        Dự án: {selectedProject.name} ({selectedProject.code})
                      </p>
                    </div>
                  </div>
                </div>

                {/* Nội dung chi tiết Ngày cũ -> Ngày mới */}
                <div className="p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        Lịch cũ
                      </div>
                      <div className="mt-1.5 text-sm sm:text-base font-extrabold text-slate-500 line-through font-mono-tabular">
                        {formatDateVN(alert.oldStartDate)} – {formatDateVN(alert.oldEndDate)}
                      </div>
                    </div>

                    <div className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full bg-rose-100 text-rose-600">
                      <ArrowRight className="w-5 h-5" />
                    </div>

                    <div className="rounded-2xl border-2 border-rose-500 bg-rose-50/80 p-4 text-center shadow-xs">
                      <div className="text-[11px] font-black uppercase tracking-wider text-rose-700">
                        Lịch mới áp dụng
                      </div>
                      <div className="mt-1.5 text-base sm:text-lg font-black text-rose-700 font-mono-tabular">
                        {formatDateVN(alert.newStartDate)} – {formatDateVN(alert.newEndDate)}
                      </div>
                      <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">
                        <Calendar className="w-3 h-3" />
                        <span>{deltaLabel}</span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                    <div>
                      <span className="font-semibold text-slate-500">Người điều chỉnh: </span>
                      <strong className="text-slate-900">{alert.updatedBy}</strong>
                    </div>
                    <div className="inline-flex items-center gap-1.5 font-mono-tabular">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span className="font-semibold text-slate-800">
                        {formatDateTimeShortVN(alert.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm font-semibold text-emerald-900 leading-relaxed">
                    Toàn bộ bảng <strong>Tiến độ sơ bộ</strong> &amp; <strong>Tiến độ thi công</strong>
                    {alert.shiftedTasksCount > 0
                      ? ` (${alert.shiftedTasksCount} hạng mục)`
                      : ''}{' '}
                    đã tự động cập nhật tịnh tiến theo mốc thời gian mới. Vui lòng kiểm tra lại kế hoạch triển khai và bấm xác nhận bên dưới.
                  </div>

                  {scheduleAlertAckError && (
                    <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                      ⚠️ {scheduleAlertAckError} — Vui lòng thử bấm xác nhận lại.
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isSavingAck}
                    data-testid={`schedule-change-modal-confirm-btn-${selectedProject.id}`}
                    onClick={() => void handleAcknowledgeScheduleChangeAlert(selectedProject.id)}
                    className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-105 disabled:opacity-60 text-white text-sm sm:text-base font-black shadow-lg shadow-emerald-600/30 cursor-pointer transition-all"
                  >
                    {isSavingAck ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5" />
                    )}
                    <span>✅ Tôi đã nắm thông tin &amp; Xác nhận</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
