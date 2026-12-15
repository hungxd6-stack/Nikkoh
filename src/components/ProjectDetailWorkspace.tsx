import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ClipboardCheck,
  Coins,
  FileSignature,
  FileText,
  Flag,
  FolderKanban,
  Hammer,
  HardHat,
  Landmark,
  LayoutGrid,
  Lock,
  Package,
  Pencil,
  Plus,
  Receipt,
  Rocket,
  Scale,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AcceptanceRecord,
  ContractVariation,
  DailyProgressReport,
  DepartedBonusDecision,
  DirectoryPartner,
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
  PurchaseOrder,
  RoleId,
  SampleApprovalStatus,
  SampleItem,
  ScheduleTask,
  UserAccount,
  WarehouseItem,
  WarrantyIncident,
} from '../types/nikkoh';
import { ClientContractHubTab } from './tabs/ClientContractHubTab';
import { LaunchOrderBanner } from './LaunchOrderBanner';
import { StageDocumentFormsPanel } from './StageDocumentFormsPanel';
import {
  canAccessClientContractHub,
  canViewContractAndPaymentWarnings,
  computeStage1ContractGradient,
  computeStage2PaymentWarnings,
  computeStage3SettlementGradient,
} from '../utils/contractWorkflow';
import {
  formatCountdown,
  formatDateVN,
  formatVND,
  getRoleLabel,
} from '../utils/formatters';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
  evaluatePayment70Milestone,
  getPersonalBonusForUser,
  shouldAutoShowBonusPopup,
} from '../utils/calculations';
import { resolveProjectBonusShares } from '../utils/bonusShares';
import {
  AccountantUpsertKt02Payload,
  FieldPaymentRequestPayload,
} from '../utils/kt02';
import type { PoAdjustmentPayload } from '../utils/poCancellationAndAdjustment';
import { getDuplicateVendorPoStats } from '../utils/poDuplicateAudit';
import {
  canCloseProjectQuest,
  canDeleteProject,
  canDirectAssignQuestAfter24h,
  canEditOrDeletePoContract,
  canEditProjectBonusShares,
  canEditProjectInfoAndBudget,
  canManagePaymentRequests,
  canManageProjectTeam,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  canPartnerViewClientContractMoney,
  canToggleAccountantPoDelegation,
  canUserOpenPoInWorkspace,
  canViewFinancialProjectTotals,
  canViewSensitiveFinancials,
  doesQuestSlotAcceptUser,
  getAccountantPoDelegationInfo,
  getPartnerVisibleTabs,
  getProjectTabStatus,
  getVisibleWorkspaceTabsForUser,
  isExternalClientRole,
  isExternalPartner,
  isQuestSlot24hExpired,
  isRestrictedExpensesTabViewer,
  isSiteSupervisor,
} from '../utils/permissions';
import {
  CreatePartnerAccountPayload,
  NIKKOH_HOTLINE_DISPLAY,
} from '../utils/partnerPortal';
import { computeDefectStats, CreateDefectPayload } from '../utils/defectList';
import { isUserOnProjectTeam } from '../utils/questBoard';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../utils/paymentRequests';
import {
  computePoFinancials,
  doesPoRequirePendingContractAction,
  getEffectiveContractReviewStatus,
  resolveSmartInitialWorkspaceTab,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import type { InlineAddendumUpsertPayload } from '../utils/poInlineAddendums';
import { MissingInfoFieldKey } from '../utils/poProposalWorkflow';
import type { PoSupplementPatch } from './PoMissingInfoModal';
import { InfoTooltip } from './RowActionMenu';
import {
  computeAdvanceReconciliation,
  type CreateFieldPoProposalPayload,
  type CreateSiteAdvancePayload,
  type DisburseSiteAdvancePayload,
  type PmFieldProposalReviewDecision,
  type SubmitSiteAdvanceSettlementPayload,
} from '../utils/siteSupervisorWorkflow';
import { CreateThreeFlowExpensePayload } from '../utils/otherExpenses';
import {
  buildDeepLinkFromRoleAction,
  evaluateRoleScopedTabActionItems,
  getFlatRoleActionItemsForProject,
  type RoleActionAlertItem,
} from '../utils/projectAlerts';
import { scrollToAndHighlightDomId } from './TabAlertBanner';
import type { NotificationDeepLinkRequest } from '../utils/notificationNavigation';
import { normalizeProjectPOAndContracts } from '../utils/projectPoNormalizer';
import { isPoFullyPaid, isPoSettledOrCancelled } from '../utils/poAddendumWorkflow';
import {
  CompleteWarrantyIncidentPayload,
  ConfirmWarrantyRecoveryPayload,
  CreateWarrantyIncidentPayload,
  evaluateProjectWarranty,
} from '../utils/warranty';
import {
  canRemoveAndHandoverMember,
  MemberHandoverRemovalPayload,
} from '../utils/memberHandover';
import {
  calculateClientPaymentSchedule,
  ConfirmClientPaymentStagePayload,
  formatIsoDateVn,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../utils/clientPayments';
import {
  canViewFullTeamBonusTable,
  ConfirmBonusPayoutPayload,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from '../utils/bonusSettlement';
import { BonusCashflowModal } from './BonusCashflowModal';
import { BonusPoolTransparencyCard } from './BonusPoolTransparencyCard';
import { BonusSettlementPayoutCard } from './BonusSettlementPayoutCard';
import {
  DirectorBonusConfigPanel,
  ProjectBonusConfigPatch,
} from './DirectorBonusConfigPanel';
import { RevenueBonusOverridePanel } from './RevenueBonusOverridePanel';
import { BonusShareEditorModal } from './BonusShareEditorModal';
import { ClientPaymentTimelineBar } from './ClientPaymentTimelineBar';
import { ClientPaymentTrackingPanel } from './ClientPaymentTrackingPanel';
import { DefectListSection } from './DefectListSection';
import { MemberHandoverRemovalModal } from './MemberHandoverRemovalModal';
import { ProjectClosureChecklistModal } from './ProjectClosureChecklistModal';
import { ProjectEditModal } from './ProjectEditModal';
import { ProjectPartnersPanel } from './ProjectPartnersPanel';
import { ProjectProfitBreakdownCard } from './ProjectProfitBreakdownCard';
import { PROJECT_BONUS_LOCKED_NOTICE } from '../utils/projectClosureAudit';
import { getVerifiedProjectMemberIds } from '../utils/projectTeamSanitizer';
import { PoAdjustModal } from './PoAdjustModal';
import { PoAuditRequestModal } from './PoAuditRequestModal';
import { UnifiedPoWorkspaceModal } from './UnifiedPoWorkspaceModal';
import type { UnifiedPoTabId } from '../utils/unifiedPoWorkspace';
import { ClientDailyReportA4View } from './client/ClientDailyReportA4View';
import { ClientMaterialsA3View } from './client/ClientMaterialsA3View';
import { ClientScheduleA3View } from './client/ClientScheduleA3View';
import { ProjectExpensesTab } from './tabs/ProjectExpensesTab';
import type { Kt02ImportConfirmPayload } from './Kt02ExcelImportModal';
import { ProjectMaterialsTab } from './tabs/ProjectMaterialsTab';
import { ProjectPurchaseOrdersTab } from './tabs/ProjectPurchaseOrdersTab';
import { ProjectScheduleTab } from './tabs/ProjectScheduleTab';
import { ProjectHandoverTab } from './tabs/ProjectHandoverTab';
import {
  ProjectInitiationTab,
  type InitiationSubTabId,
} from './tabs/ProjectInitiationTab';
import { ProjectWarrantyTab } from './tabs/ProjectWarrantyTab';
import { ProjectHudSiteSchematic } from './ProjectHudOverviewCanvas';

interface ProjectDetailWorkspaceProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  companyLogoUrl?: string;
  acceptanceRecords: AcceptanceRecord[];
  onBack: () => void;
  onOpenStaffProfile: (staff: UserAccount) => void;
  onReplaceTeamRole: (
    projectId: string,
    role: 'PM' | 'SITE_SUPERVISOR',
    newUserId: string
  ) => void;
  onCompleteProjectHandover: (
    projectId: string,
    options?: { exceptionReason?: string; bypassedConditions?: string[] }
  ) => void;
  onDeleteProject?: (projectId: string) => void;
  onAssignQuestSlotUser?: (projectId: string, role: RoleId, userId: string) => void;
  onCloseProjectQuest?: (projectId: string) => void;
  onSaveContractors?: (
    projectId: string,
    contractors: ProjectContractor[]
  ) =>
    | Promise<{ ok?: boolean; error?: string } | void>
    | { ok?: boolean; error?: string }
    | void;
  onSendContractorsToAccountant?: (
    projectId: string,
    contractors: ProjectContractor[]
  ) =>
    | Promise<{ ok?: boolean; error?: string } | void>
    | { ok?: boolean; error?: string }
    | void;
  onAccountantConfirmContractor?: (projectId: string, contractorId: string) => void;
  onToggleAllowPmSubcontractors?: (projectId: string, allow: boolean) => void;
  onToggleAccountantPoDelegation?: (projectId: string, allow: boolean) => void;
  onKt02FieldRequest?: (
    projectId: string,
    payload: FieldPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: AccountantUpsertKt02Payload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantDelete?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02RemoveInstallment?: (
    projectId: string,
    entryId: string,
    installmentId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02SubmitForApproval?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02SettleEntry?: (
    projectId: string,
    entryId: string,
    settledAmount: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02LeaderApprove?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSoftDeleteKt02Entry?: (
    projectId: string,
    entryId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onTransferKt02Entry?: (
    sourceProjectId: string,
    targetProjectId: string,
    entryId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSoftDeleteOtherExpense?: (
    projectId: string,
    expenseId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onTransferOtherExpense?: (
    sourceProjectId: string,
    targetProjectId: string,
    expenseId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onApproveExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRejectExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateTaxRates: (
    projectId: string,
    expenseId: string,
    vat: number,
    tncn: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAddVariation: (
    projectId: string,
    variation: ContractVariation
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRefreshProjectExpenses?: (projectId: string) => Promise<void> | void;
  onAddMaterial: (projectId: string, item: MaterialItem) => void;
  onUpdateMaterial?: (projectId: string, item: MaterialItem) => void;
  onUpdateMaterialApproval?: (
    projectId: string,
    materialId: string,
    decision: MaterialApprovalDecision | undefined
  ) => void;
  onUpdateMaterialStatus: (
    projectId: string,
    materialId: string,
    status: MaterialOrderStatus
  ) => void;
  onAddSample: (projectId: string, sample: SampleItem) => void;
  onUpdateSampleStatus: (
    projectId: string,
    sampleId: string,
    status: SampleApprovalStatus,
    feedback?: string,
    approver?: string
  ) => void;
  onReplaceScheduleTasks: (projectId: string, tasks: ScheduleTask[]) => void;
  onUpdateTaskActualProgress: (
    projectId: string,
    taskId: string,
    actualProgress: number
  ) => void;
  onUpdateTaskDates: (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => void;
  onAddDailyReport: (
    projectId: string,
    report: DailyProgressReport
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateSettlementDates: (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => void;
  onAddAcceptanceRecord: (record: AcceptanceRecord) => void;
  onUpdateAcceptanceRecord: (
    recordId: string,
    updates: Partial<AcceptanceRecord>
  ) => void;
  onAddWarrantyIncident: (projectId: string, incident: WarrantyIncident) => void;
  onToggleWarrantyStatus: (projectId: string, incidentId: string) => void;
  warehouseItems: WarehouseItem[];
  projectRequisitions: MaterialRequisition[];
  onCreateRequisition: (req: MaterialRequisition) => void;
  onApproveRequisition: (reqId: string) => { ok: boolean; error?: string };
  onRejectRequisition: (reqId: string, reason: string) => void;
  onUpdateProjectInfo: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onDirectAdjustPenalty?: (
    projectId: string,
    amount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onProposePenaltyAdjustment?: (
    projectId: string,
    proposedAmount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewPenaltyProposal?: (
    projectId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNote?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusShares?: (
    projectId: string,
    shares: ProjectBonusShareItem[],
    reservePercent: number,
    reason: string
  ) => void;
  onAddTeamMember?: (
    projectId: string,
    userId: string
  ) => { ok: boolean; summary?: string } | void;
  onRemoveTeamMember?: (
    projectId: string,
    userId: string
  ) => { ok: boolean; summary?: string } | void;
  onRemoveAndHandoverMember?: (
    projectId: string,
    payload: MemberHandoverRemovalPayload
  ) => { ok: boolean; error?: string; summary?: string } | void;
  onUpdateDepartedBonusDecision?: (
    projectId: string,
    handoverRecordId: string,
    decision: DepartedBonusDecision,
    note?: string
  ) => { ok: boolean; error?: string; summary?: string } | void;
  initialTab?: DetailTab;
  onToggleAllowPmWarranty?: (projectId: string, allow: boolean) => void;
  onCreateWarrantyIncident?: (
    projectId: string,
    payload: CreateWarrantyIncidentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onCompleteWarrantyIncident?: (
    projectId: string,
    incidentId: string,
    payload: CompleteWarrantyIncidentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateHandoverDate?: (projectId: string, handoverDate: string) => void;
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmClientPaymentStage?: (
    projectId: string,
    payload: ConfirmClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRevokeClientPaymentStage?: (
    projectId: string,
    payload: RevokeClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpsertPurchaseOrder?: (
    projectId: string,
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onRequestPoMissingInfo?: (
    projectId: string,
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitPoSupplement?: (
    projectId: string,
    poId: string,
    patch: PoSupplementPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConvertPrToPo?: (
    projectId: string,
    poId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onQuickCreatePoFromFieldProposal?: (
    projectId: string,
    proposalId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePurchaseOrder?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePurchaseOrderTier?: (
    projectId: string,
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePurchaseOrder?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelFieldProposal?: (
    projectId: string,
    proposalId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelPurchaseOrder?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelContractor?: (
    projectId: string,
    contractorId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onHardDeleteCancelledItem?: (
    projectId: string,
    kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR',
    id: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAdjustPurchaseOrder?: (
    projectId: string,
    poId: string,
    payload: PoAdjustmentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestPurchasingAudit?: (
    projectId: string,
    poId: string,
    auditNote: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPoAuditValid?: (
    projectId: string,
    poId: string,
    resolutionNote: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelDuplicatePoAudit?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectCancelDuplicatePo?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMergeDuplicatePoAsInlineAddendum?: (
    projectId: string,
    duplicatePoId: string,
    targetRootPoId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkDuplicatePosIndependent?: (
    projectId: string,
    poId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpsertInlineAddendum?: (
    projectId: string,
    rootPoId: string,
    payload: InlineAddendumUpsertPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitInlineAddendumForDirector?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveInlineAddendumByDirector?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelInlineAddendum?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSuperAdminDeleteDuplicatePo?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkPoInstallmentPaid?: (
    projectId: string,
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateLinkedContract?: (
    projectId: string,
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSkipLinkedContract?: (
    projectId: string,
    poId: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApproveContractPrint?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnContract?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  initialFocusPoId?: string | null;
  initialFocusPaymentRequestId?: string | null;
  onClearPoDeepLink?: () => void;
  notificationDeepLink?: NotificationDeepLinkRequest | null;
  onClearNotificationDeepLink?: () => void;
  onCreateAdHocPaymentRequest?: (
    projectId: string,
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; paymentRequest?: PaymentRequest };
  onUpsertPaymentRequest?: (
    projectId: string,
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePaymentRequestPrint?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePaymentRequestTier?: (
    projectId: string,
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    projectId: string,
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaymentRequestPaid?: (
    projectId: string,
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      };
  onImportKt02Excel?: (
    projectId: string,
    payload: Kt02ImportConfirmPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; message?: string }>
    | { ok: boolean; error?: string; message?: string };
  onCreateFieldPoProposal?: (
    projectId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRejectFieldPoProposal?: (
    projectId: string,
    proposalId: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalAdvance?: (
    projectId: string,
    proposalId: string,
    decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalByPm?: (
    projectId: string,
    proposalId: string,
    decision: PmFieldProposalReviewDecision,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestFieldPoProposalSupplement?: (
    projectId: string,
    proposalId: string,
    missingFields: string[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResubmitFieldPoProposal?: (
    projectId: string,
    proposalId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateSiteAdvance?: (
    projectId: string,
    payload: CreateSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewSiteAdvance?: (
    projectId: string,
    advanceId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDisburseSiteAdvance?: (
    projectId: string,
    advanceId: string,
    payload: DisburseSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitSiteAdvanceSettlement?: (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReconcileSiteAdvance?: (
    projectId: string,
    advanceId: string,
    action:
      | 'CONFIRM_SURPLUS_RETURNED'
      | 'PM_APPROVE_OVERAGE'
      | 'CONFIRM_OVERAGE_PAID'
      | 'CONFIRM_EXACT_SETTLED',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateThreeFlowExpense?: (
    projectId: string,
    payload: CreateThreeFlowExpensePayload
  ) =>
    | Promise<{ ok: boolean; error?: string; expense?: ExpenseItem }>
    | { ok: boolean; error?: string; expense?: ExpenseItem };
  onLeaderReviewOtherExpense?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantCheckTh3Docs?: (
    projectId: string,
    expenseId: string,
    decision: 'NEED_MORE_DOCS' | 'SUBMIT_DNTT_TO_DIRECTOR',
    payload: {
      reason?: string;
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResubmitTh3Docs?: (
    projectId: string,
    expenseId: string,
    payload: { attachments: OtherExpenseAttachment[]; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorReviewTh3Dntt?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveOtherExpenseDntt?: (
    projectId: string,
    expenseId: string,
    dntt: OtherExpenseDnttData,
    uncAttachments: OtherExpenseAttachment[]
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onFinalizeOtherExpense?: (
    projectId: string,
    expenseId: string,
    payload: {
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
      voucherNo?: string;
      completedDate?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreatePartnerAccount?: (
    projectId: string,
    payload: CreatePartnerAccountPayload
  ) =>
    | Promise<{ ok: boolean; partner?: UserAccount; error?: string }>
    | { ok: boolean; partner?: UserAccount; error?: string };
  onUpdatePartnerAccessStage?: (
    projectId: string,
    targetUserId: string,
    nextStage: PartnerAccessStage
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResetPartnerPin?: (
    projectId: string,
    targetUserId: string,
    newPin: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePartnerAccount?: (
    projectId: string,
    targetUserId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onToggleAllowClientDefectTab?: (
    projectId: string,
    allow: boolean
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onCreateDefect?: (
    projectId: string,
    payload: CreateDefectPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkDefectFixed?: (
    projectId: string,
    defectId: string,
    payload: { afterPhotoUrls: string[]; fixNote: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewDefect?: (
    projectId: string,
    defectId: string,
    decision: 'APPROVE' | 'REJECT_REWORK',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onClientConfirmWarrantyIncident?: (
    projectId: string,
    incidentId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmBonusPaid?: (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRecalculateBonusSettlement?: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberBank?: (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberTncn?: (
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
  onSaveInitiationData?: (
    projectId: string,
    data: ProjectInitiationData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSavePreliminarySchedule?: (
    projectId: string,
    schedule: PreliminaryScheduleData
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onIssueLaunchOrder?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAcknowledgeLaunchOrder?: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
  clientContractToggleNonce?: number;
  onClientContractActiveChange?: (active: boolean) => void;
  partnerDirectory?: DirectoryPartner[];
  hideBackButton?: boolean;
}

export type DetailTab =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'materials'
  | 'schedule'
  | 'dailyReports'
  | 'handover'
  | 'warranty';

export const ProjectDetailWorkspace: React.FC<ProjectDetailWorkspaceProps> = ({
  project: rawProject,
  allProjects,
  currentUser,
  users,
  companyLogoUrl,
  acceptanceRecords,
  onBack,
  onOpenStaffProfile,
  onReplaceTeamRole,
  onCompleteProjectHandover,
  onDeleteProject,
  onAssignQuestSlotUser,
  onCloseProjectQuest,
  onSaveContractors,
  onSendContractorsToAccountant,
  onAccountantConfirmContractor,
  onToggleAllowPmSubcontractors,
  onToggleAccountantPoDelegation,
  onKt02FieldRequest,
  onKt02AccountantUpsert,
  onKt02AccountantDelete,
  onKt02AddInstallment,
  onKt02RemoveInstallment,
  onKt02SubmitForApproval,
  onKt02SettleEntry,
  onKt02LeaderApprove,
  onSoftDeleteKt02Entry,
  onTransferKt02Entry,
  onSoftDeleteOtherExpense,
  onTransferOtherExpense,
  onAddExpense,
  onApproveExpense,
  onRejectExpense,
  onUpdateTaxRates,
  onAddVariation,
  onAddMaterial,
  onUpdateMaterial,
  onUpdateMaterialApproval,
  onUpdateMaterialStatus,
  onAddSample,
  onUpdateSampleStatus,
  onReplaceScheduleTasks,
  onUpdateTaskActualProgress,
  onUpdateTaskDates,
  onAddDailyReport,
  onUpdateSettlementDates,
  onAddAcceptanceRecord,
  onUpdateAcceptanceRecord,
  onAddWarrantyIncident,
  onToggleWarrantyStatus,
  warehouseItems,
  projectRequisitions,
  onCreateRequisition,
  onApproveRequisition,
  onRejectRequisition,
  onUpdateProjectInfo,
  onRefreshProjectExpenses,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
  onUpdateBonusShares,
  onAddTeamMember,
  onRemoveTeamMember,
  onRemoveAndHandoverMember,
  onUpdateDepartedBonusDecision,
  initialTab,
  onToggleAllowPmWarranty,
  onCreateWarrantyIncident,
  onCompleteWarrantyIncident,
  onConfirmWarrantyRecovery,
  onUpdateHandoverDate,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onUpsertPurchaseOrder,
  onConvertPrToPo,
  onQuickCreatePoFromFieldProposal,
  onRequestPoMissingInfo,
  onSubmitPoSupplement,
  onCompletePurchaseOrder,
  onApprovePurchaseOrderTier,
  onDeletePurchaseOrder,
  onCancelFieldProposal,
  onCancelPurchaseOrder,
  onCancelContractor,
  onHardDeleteCancelledItem,
  onAdjustPurchaseOrder,
  onRequestPurchasingAudit,
  onConfirmPoAuditValid,
  onCancelDuplicatePoAudit,
  onDirectCancelDuplicatePo,
  onMergeDuplicatePoAsInlineAddendum,
  onMarkDuplicatePosIndependent,
  onUpsertInlineAddendum,
  onSubmitInlineAddendumForDirector,
  onApproveInlineAddendumByDirector,
  onCancelInlineAddendum,
  onSuperAdminDeleteDuplicatePo,
  onMarkPoInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onSkipLinkedContract,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  initialFocusPoId,
  initialFocusPaymentRequestId,
  onClearPoDeepLink,
  notificationDeepLink,
  onClearNotificationDeepLink,
  onCreateAdHocPaymentRequest,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onApprovePaymentRequestTier,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onImportKt02Excel,
  onCreateFieldPoProposal,
  onRejectFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  onReviewFieldPoProposalByPm,
  onRequestFieldPoProposalSupplement,
  onResubmitFieldPoProposal,
  onCreateSiteAdvance,
  onReviewSiteAdvance,
  onDisburseSiteAdvance,
  onSubmitSiteAdvanceSettlement,
  onReconcileSiteAdvance,
  onCreateThreeFlowExpense,
  onLeaderReviewOtherExpense,
  onAccountantCheckTh3Docs,
  onResubmitTh3Docs,
  onDirectorReviewTh3Dntt,
  onSaveOtherExpenseDntt,
  onFinalizeOtherExpense,
  onCreatePartnerAccount,
  onUpdatePartnerAccessStage,
  onResetPartnerPin,
  onDeletePartnerAccount,
  onToggleAllowClientDefectTab,
  onCreateDefect,
  onMarkDefectFixed,
  onReviewDefect,
  onClientConfirmWarrantyIncident,
  onConfirmBonusPaid,
  onRecalculateBonusSettlement,
  onUpdateBonusMemberBank,
  onUpdateBonusMemberTncn,
  onUpdateRevenueBonusConfig,
  onUpdateProjectTaxConfig,
  onUpdateProjectBonusConfig,
  onSaveInitiationData,
  onSavePreliminarySchedule,
  onIssueLaunchOrder,
  onAcknowledgeLaunchOrder,
  onSaveContractManagement,
  onNotifyFormAssigned,
  clientContractToggleNonce,
  onClientContractActiveChange,
  partnerDirectory = [],
  hideBackButton = false,
}) => {
  // PHẦN 0: Tự động chuẩn hóa dữ liệu PO / Hợp đồng / ĐNTT cho mọi dự án đang chạy
  const project = useMemo(
    () => normalizeProjectPOAndContracts(rawProject),
    [rawProject]
  );
  const isExternalClient = isExternalClientRole(currentUser?.role);
  const isPartner = isExternalClient;
  const visibleWorkspaceTabs = useMemo(
    () => getVisibleWorkspaceTabsForUser(currentUser, project),
    [
      currentUser?.role,
      currentUser?.partnerAccessStage,
      project.allowClientDefectTab,
      project.handoverAccepted,
      project.stage,
      project.completedDate,
    ]
  );
  const partnerVisibleTabs = useMemo(
    () => (isExternalClient ? getPartnerVisibleTabs(currentUser, project) : null),
    [
      isExternalClient,
      currentUser?.role,
      currentUser?.partnerAccessStage,
      project.allowClientDefectTab,
      project.handoverAccepted,
      project.stage,
      project.completedDate,
    ]
  );
  const partnerCanSeeClientMoney =
    isExternalClient && canPartnerViewClientContractMoney(currentUser);
  const defaultTabForUser: DetailTab = isExternalClient
    ? (partnerVisibleTabs?.[0] as DetailTab) ?? 'warranty'
    : initialTab ?? 'overview';

  const resolveStageFromDetailTab = (
    tab: DetailTab
  ): 'overview' | 'stage1_init' | 'stage2_exec' | 'stage3_close' => {
    if (tab === 'overview') return 'overview';
    if (
      tab === 'purchaseOrders' ||
      tab === 'expenses' ||
      tab === 'materials' ||
      tab === 'schedule' ||
      tab === 'dailyReports'
    ) {
      return 'stage2_exec';
    }
    return 'stage3_close';
  };

  const [activeTab, setActiveTab] = useState<DetailTab>(defaultTabForUser);
  const [activeStage, setActiveStage] = useState<
    'overview' | 'stage1_init' | 'stage2_exec' | 'stage3_close' | 'client_contract'
  >(() => (isExternalClient ? 'overview' : resolveStageFromDetailTab(defaultTabForUser)));
  const [stage1SubTab, setStage1SubTab] = useState<InitiationSubTabId>('init_schedule');
  const [stage2ShowClientCashflow, setStage2ShowClientCashflow] = useState(false);
  const [stage2ShowForms, setStage2ShowForms] = useState(false);
  const [stage3SubTab, setStage3SubTab] = useState<
    'handover_defect' | 'warranty' | 'handover_settlement' | 'handover_profit'
  >(() => (defaultTabForUser === 'warranty' ? 'warranty' : 'handover_defect'));
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showBonusShareModal, setShowBonusShareModal] = useState(false);
  const [handoverTargetMember, setHandoverTargetMember] = useState<UserAccount | null>(null);
  const [selectedAddMemberId, setSelectedAddMemberId] = useState<string>('');
  const [rebalanceNotice, setRebalanceNotice] = useState<string>('');
  const [slotSelectMap, setSlotSelectMap] = useState<Record<string, string>>({});
  const [pendingContractorForPo, setPendingContractorForPo] =
    useState<ProjectContractor | null>(null);
  const [focusPoId, setFocusPoId] = useState<string | null>(initialFocusPoId ?? null);
  const [focusPaymentRequestId, setFocusPaymentRequestId] = useState<string | null>(
    initialFocusPaymentRequestId ?? null
  );
  const [workspaceAuditRequestPoId, setWorkspaceAuditRequestPoId] = useState<string | null>(
    null
  );
  const [workspaceAdjustingPoId, setWorkspaceAdjustingPoId] = useState<string | null>(
    null
  );
  const [expenseWorkspaceTarget, setExpenseWorkspaceTarget] = useState<{
    sessionId: number;
    poId: string;
    initialTab: UnifiedPoTabId;
    installmentId: string | null;
  } | null>(null);
  const [localActionDeepLink, setLocalActionDeepLink] =
    useState<NotificationDeepLinkRequest | null>(null);
  const [showAllTopActions, setShowAllTopActions] = useState(false);
  const [overviewSection, setOverviewSection] = useState<
    'schematic' | 'payments' | 'financials' | 'team'
  >('schematic');
  const [quickProposalMenuOpen, setQuickProposalMenuOpen] = useState(false);

  const navigateToDetailTab = (
    tab: DetailTab,
    opts?: {
      clientCashflow?: boolean;
      stage3Sub?:
        | 'handover_defect'
        | 'warranty'
        | 'handover_settlement'
        | 'handover_profit';
      overviewSub?: 'schematic' | 'payments' | 'financials' | 'team';
    }
  ) => {
    setActiveTab(tab);
    if (isExternalClient) return;
    if (opts?.clientCashflow) {
      setActiveStage('stage2_exec');
      setStage2ShowClientCashflow(true);
      setStage2ShowForms(false);
      setActiveTab('expenses');
      return;
    }
    setStage2ShowClientCashflow(false);
    setStage2ShowForms(false);
    if (tab === 'overview') {
      setActiveStage('overview');
      setOverviewSection(opts?.overviewSub ?? 'schematic');
      return;
    }
    if (
      tab === 'purchaseOrders' ||
      tab === 'expenses' ||
      tab === 'materials' ||
      tab === 'schedule' ||
      tab === 'dailyReports'
    ) {
      setActiveStage('stage2_exec');
      return;
    }
    setActiveStage('stage3_close');
    if (opts?.stage3Sub) {
      setStage3SubTab(opts.stage3Sub);
    } else if (tab === 'warranty') {
      setStage3SubTab('warranty');
    } else {
      setStage3SubTab('handover_defect');
    }
  };

  const navigateToStage = (
    stage: 'overview' | 'stage1_init' | 'stage2_exec' | 'stage3_close' | 'client_contract'
  ) => {
    setActiveStage(stage);
    setStage2ShowClientCashflow(false);
    setStage2ShowForms(false);
    if (stage === 'overview') {
      setActiveTab('overview');
      setOverviewSection('schematic');
    } else if (stage === 'client_contract') {
      setActiveTab('overview');
    } else if (stage === 'stage1_init') {
      setActiveTab('overview');
    } else if (stage === 'stage2_exec') {
      if (
        activeTab !== 'purchaseOrders' &&
        activeTab !== 'expenses' &&
        activeTab !== 'materials' &&
        activeTab !== 'schedule'
      ) {
        setActiveTab('purchaseOrders');
      }
    } else if (stage === 'stage3_close') {
      if (stage3SubTab === 'warranty') {
        setActiveTab('warranty');
      } else {
        setActiveTab('handover');
      }
    }
  };

  useEffect(() => {
    if (!clientContractToggleNonce) return;
    if (!canAccessClientContractHub(currentUser)) return;
    setActiveStage((prev) => {
      if (prev === 'client_contract') {
        setActiveTab('overview');
        setOverviewSection('schematic');
        return 'overview';
      }
      setStage2ShowClientCashflow(false);
      setStage2ShowForms(false);
      setActiveTab('overview');
      return 'client_contract';
    });
  }, [clientContractToggleNonce, currentUser]);

  useEffect(() => {
    onClientContractActiveChange?.(activeStage === 'client_contract');
  }, [activeStage, onClientContractActiveChange]);

  const activeDeepLink = localActionDeepLink ?? notificationDeepLink ?? null;
  const handleClearAnyDeepLink = () => {
    setLocalActionDeepLink(null);
    onClearNotificationDeepLink?.();
  };
  const hasActiveDeepLinkForThisProject = Boolean(
    activeDeepLink && activeDeepLink.projectId === project.id
  );
  const [showClosureModal, setShowClosureModal] = useState(false);
  const [showBonusPopup, setShowBonusPopup] = useState<boolean>(() =>
    isPartner ||
    initialTab === 'warranty' ||
    hasActiveDeepLinkForThisProject ||
    (currentUser.role === 'ACCOUNTANT' && !isProjectBonusSettled(project))
      ? false
      : shouldAutoShowBonusPopup(project, currentUser)
  );

  useEffect(() => {
    setShowBonusPopup(
      isPartner ||
        initialTab === 'warranty' ||
        hasActiveDeepLinkForThisProject ||
        (currentUser.role === 'ACCOUNTANT' && !isProjectBonusSettled(project))
        ? false
        : shouldAutoShowBonusPopup(project, currentUser)
    );
    setRebalanceNotice('');
    setHandoverTargetMember(null);
    setPendingContractorForPo(null);
    setFocusPoId(initialFocusPoId ?? null);
    setFocusPaymentRequestId(initialFocusPaymentRequestId ?? null);
  }, [
    project.id,
    currentUser.id,
    initialTab,
    initialFocusPoId,
    initialFocusPaymentRequestId,
    isPartner,
    hasActiveDeepLinkForThisProject,
  ]);

  // Sync activeTab ONLY when switching project, changing user/role, or explicit deep-link initialTab changes
  // (NEVER include activeTab here — otherwise clicking any tab would snap back to initialTab!)
  useEffect(() => {
    if (isExternalClient) {
      const allowed = getPartnerVisibleTabs(currentUser, project);
      if (initialTab && (allowed as readonly string[]).includes(initialTab)) {
        setActiveTab(initialTab);
      } else {
        setActiveTab((allowed[0] as DetailTab) ?? 'warranty');
      }
      return;
    }
    const target = initialTab ?? 'overview';
    setActiveTab(target);
    setActiveStage(resolveStageFromDetailTab(target));
    setStage2ShowClientCashflow(false);
    setOverviewSection('schematic');
    if (target === 'warranty') {
      setStage3SubTab('warranty');
    } else if (target === 'handover') {
      setStage3SubTab('handover_defect');
    }
  }, [
    project.id,
    initialTab,
    isExternalClient,
    currentUser.id,
    currentUser.partnerAccessStage,
  ]);

  // Notification Bell deep-link: immediately activate exact tab even when already inside the same project
  useEffect(() => {
    if (!notificationDeepLink || notificationDeepLink.projectId !== project.id) return;
    setShowBonusPopup(false);
    const desiredTab = notificationDeepLink.targetTab as DetailTab;
    if (isExternalClient) {
      const allowed = getPartnerVisibleTabs(currentUser, project) as readonly string[];
      if (allowed.includes(desiredTab)) {
        setActiveTab(desiredTab);
      } else if (desiredTab === 'schedule' && allowed.includes('dailyReports')) {
        setActiveTab('dailyReports');
      }
      return;
    }
    if (
      desiredTab === 'handover' &&
      notificationDeepLink.targetEntityId === 'alert-target-bonus-payout'
    ) {
      navigateToDetailTab('handover', { stage3Sub: 'handover_profit' });
    } else {
      navigateToDetailTab(desiredTab);
    }
  }, [notificationDeepLink?.nonce, project.id, isExternalClient]);

  // External client tab-isolation guard ONLY (never affects internal Nikkoh staff)
  useEffect(() => {
    if (!isExternalClient || !partnerVisibleTabs) return;
    if (!(partnerVisibleTabs as readonly string[]).includes(activeTab)) {
      setActiveTab((partnerVisibleTabs[0] as DetailTab) ?? 'warranty');
    }
  }, [isExternalClient, partnerVisibleTabs, activeTab]);

  useEffect(() => {
    if (!isPartner && activeStage === 'stage2_exec' && activeTab === 'expenses') {
      void onRefreshProjectExpenses?.(project.id);
    }
  }, [activeStage, activeTab, project.id, isPartner]);

  const isSupervisor = isSiteSupervisor(currentUser);
  const isPurchasingOnly =
    currentUser.role === 'PURCHASING' && project.createdById !== currentUser.id;
  const canSeeClientPaymentBlock = isPartner
    ? partnerCanSeeClientMoney
    : !isSupervisor && !isPurchasingOnly;
  const showFinancialTotals = isPartner
    ? partnerCanSeeClientMoney
    : canViewFinancialProjectTotals(currentUser, project) && !isPurchasingOnly;
  const canSeeSensitive = !isPartner && canViewSensitiveFinancials(currentUser, project);
  const isBonusSettled = isProjectBonusSettled(project);
  const canSeeFullTeamBonus = !isPartner && canViewFullTeamBonusTable(currentUser, project);
  const verifiedMemberIds = useMemo(
    () => getVerifiedProjectMemberIds(project, users),
    [project, users]
  );
  const isProjectMemberOrDeparted =
    verifiedMemberIds.has(currentUser.id) ||
    (project.memberHandovers ?? []).some((h) => h.outgoingUserId === currentUser.id);
  const isDirectorPreview = currentUser.role === 'SUPER_ADMIN' && !isBonusSettled;
  const canSeeTransparencyPool =
    !isPartner &&
    (isDirectorPreview ||
      (isBonusSettled &&
        (currentUser.role === 'SUPER_ADMIN' ||
          currentUser.role === 'ACCOUNTANT' ||
          isProjectMemberOrDeparted)));
  const isAccountantHiddenRunningBonus =
    currentUser.role === 'ACCOUNTANT' && !isBonusSettled;
  const resolvedBonusSettlement = useMemo(
    () =>
      isBonusSettled && canSeeFullTeamBonus
        ? resolveBonusSettlementForDisplay(project, users)
        : null,
    [isBonusSettled, canSeeFullTeamBonus, project, users]
  );
  const canManageTeam = !isPartner && canManageProjectTeam(currentUser, project);
  const canEditProjectInfo = !isPartner && canEditProjectInfoAndBudget(currentUser, project);
  const canEditBonusShares = !isPartner && canEditProjectBonusShares(currentUser, project);
  const canEditTeamBonusShares = currentUser.role === 'SUPER_ADMIN' && canEditBonusShares;
  const canHandoverMembers = !isPartner && canRemoveAndHandoverMember(currentUser, project);
  const allowDelete = Boolean(
    !isPartner && onDeleteProject && canDeleteProject(currentUser, project)
  );
  const defectStats = useMemo(
    () => computeDefectStats(project.defectItems ?? []),
    [project.defectItems]
  );
  const roleActionMap = useMemo(
    () =>
      isExternalClient
        ? null
        : evaluateRoleScopedTabActionItems(
            project,
            currentUser,
            acceptanceRecords,
            undefined,
            users
          ),
    [project, currentUser, acceptanceRecords, isExternalClient, users]
  );

  const tabPendingCounts = useMemo(
    () =>
      isExternalClient || !roleActionMap
        ? {
            overview: 0,
            purchaseOrders: 0,
            expenses: 0,
            materials: 0,
            schedule: 0,
            dailyReports: 0,
            handover: defectStats.pendingReview,
            warranty: 0,
          }
        : {
            overview: roleActionMap.overview.length,
            purchaseOrders: roleActionMap.purchaseOrders.length,
            expenses: roleActionMap.expenses.length,
            materials: roleActionMap.materials.length,
            schedule: roleActionMap.schedule.length,
            handover: roleActionMap.handover.length,
            warranty: roleActionMap.warranty.length,
          },
    [isExternalClient, roleActionMap, defectStats.pendingReview]
  );

  const overviewActions = roleActionMap?.overview ?? [];
  const allMyProjectActions = useMemo(
    () =>
      isExternalClient
        ? []
        : getFlatRoleActionItemsForProject(
            project,
            currentUser,
            acceptanceRecords,
            undefined,
            users
          ),
    [project, currentUser, acceptanceRecords, isExternalClient, users]
  );

  const handleJumpToRoleAction = (item: RoleActionAlertItem) => {
    const deepLink = buildDeepLinkFromRoleAction(project.id, item);
    setLocalActionDeepLink(deepLink);
    setShowAllTopActions(false);
    if (item.tab === 'overview') {
      if (item.entityKind === 'PAYMENT_70' || item.targetDomId === 'alert-target-payment70') {
        navigateToDetailTab('expenses', { clientCashflow: true });
      } else if (
        item.entityKind === 'BONUS_PAYOUT' ||
        item.targetDomId === 'alert-target-bonus-payout'
      ) {
        navigateToDetailTab('handover', { stage3Sub: 'handover_profit' });
      } else if (item.targetDomId?.startsWith('alert-target-quest-')) {
        navigateToDetailTab('overview', { overviewSub: 'team' });
      } else {
        navigateToDetailTab('overview', { overviewSub: 'schematic' });
      }
      if (item.targetDomId) {
        window.setTimeout(() => {
          scrollToAndHighlightDomId(item.targetDomId!);
        }, 160);
      }
      return;
    }
    if (item.tab === 'handover') {
      const targetSub =
        item.entityKind === 'BONUS_PAYOUT'
          ? 'handover_profit'
          : item.targetDomId === 'alert-target-settlement'
          ? 'handover_settlement'
          : 'handover_defect';
      navigateToDetailTab('handover', { stage3Sub: targetSub });
      return;
    }
    navigateToDetailTab(deepLink.targetTab as DetailTab);
  };
  const payment70MyActionReason = overviewActions.find(
    (a) => a.entityKind === 'PAYMENT_70'
  )?.reason;
  const bonusPayoutMyActionReason = overviewActions.find(
    (a) => a.entityKind === 'BONUS_PAYOUT'
  )?.reason;
  const accountantPoDelegation = useMemo(
    () => getAccountantPoDelegationInfo(project, users),
    [project, users]
  );
  const canToggleAcctDelegation =
    !isPartner && canToggleAccountantPoDelegation(currentUser, project);
  const tabStatus = getProjectTabStatus(project);
  const projectFinancials = useMemo(
    () => calculateProjectFinancials(project),
    [project]
  );
  const effectiveContract = projectFinancials.effectiveContractValue;
  const initialBudgetTotal = projectFinancials.initialBudget;

  const purchasingOverviewStats = useMemo(() => {
    const pos = project.purchaseOrders ?? [];
    const prs = project.paymentRequests ?? [];
    const openPos = pos.filter((p) => !isPoSettledOrCancelled(p, prs));
    const openPoIdSet = new Set(openPos.map((p) => p.id));
    const linkedContractorIds = new Set(
      pos.filter((p) => p.status !== 'CANCELLED').map((p) => p.linkedContractorId).filter(Boolean)
    );
    const unlinkedContractorsCount = (project.contractors ?? []).filter(
      (c) => c.status !== 'Đã hủy bỏ' && c.name.trim() && !linkedContractorIds.has(c.id)
    ).length;
    const pendingFieldProposalsCount = (project.fieldPoProposals ?? []).filter(
      (p) => p.status === 'PENDING_PURCHASING'
    ).length;
    const draftPosCount = openPos.filter((p) => p.status === 'DRAFT').length;
    const contractsNeedActionCount = openPos.filter((p) =>
      doesPoRequirePendingContractAction(p, prs)
    ).length;
    const draftDnttsCount = prs.filter(
      (r) => r.status === 'DRAFT' && openPoIdSet.has(r.poId)
    ).length;
    return {
      totalPos: pos.filter((p) => p.status !== 'CANCELLED').length,
      waitingCreatePoCount: unlinkedContractorsCount + pendingFieldProposalsCount,
      draftPosCount,
      contractsNeedActionCount,
      draftDnttsCount,
    };
  }, [project]);

  const supervisorOverviewStats = useMemo(() => {
    const scheduleTasks = project.scheduleTasks ?? [];
    const avgProgress =
      scheduleTasks.length > 0
        ? Math.round(
            scheduleTasks.reduce((s, t) => s + (t.actualProgress || 0), 0) /
              scheduleTasks.length
          )
        : 0;
    const delayedTasksCount = scheduleTasks.filter(
      (t) => t.actualProgress < t.plannedProgress
    ).length;
    const materials = project.materials ?? [];
    const pendingMaterialsCount = materials.filter(
      (m) => m.status !== 'Đã tới công trường'
    ).length;
    const myAdvs = (project.siteAdvances ?? []).filter(
      (a) => a.createdById === currentUser.id
    );
    const myDisbursedTotal = myAdvs.reduce(
      (s, a) => s + (a.disbursedAmount || 0),
      0
    );
    const mySpentTotal = myAdvs.reduce(
      (s, a) => s + computeAdvanceReconciliation(a, project).totalActualSpent,
      0
    );
    const myAdvanceBalance = myDisbursedTotal - mySpentTotal;
    const projectAcceptances = acceptanceRecords.filter(
      (r) => r.projectId === project.id
    );
    const passedAcceptances = projectAcceptances.filter(
      (r) => r.status === 'Đạt'
    ).length;
    const needFixAcceptances = projectAcceptances.filter(
      (r) => r.status === 'Yêu cầu sửa chữa'
    ).length;
    const myFieldProposals = (project.fieldPoProposals ?? []).filter(
      (p) => p.createdById === currentUser.id
    );
    return {
      scheduleCount: scheduleTasks.length,
      avgProgress,
      delayedTasksCount,
      materialsCount: materials.length,
      pendingMaterialsCount,
      myAdvsCount: myAdvs.length,
      myDisbursedTotal,
      mySpentTotal,
      myAdvanceBalance,
      acceptancesCount: projectAcceptances.length,
      passedAcceptances,
      needFixAcceptances,
      myFieldProposalsCount: myFieldProposals.length,
    };
  }, [project, currentUser.id, acceptanceRecords]);

  const bonusSummary = useMemo(
    () => calculateBonusDistribution(project, users),
    [project, users]
  );
  const personalBonus = useMemo(
    () => getPersonalBonusForUser(bonusSummary, project, currentUser),
    [bonusSummary, project, currentUser]
  );
  const resolvedBonusShares = useMemo(
    () => resolveProjectBonusShares(project, users),
    [project, users]
  );
  const sharePercentByUserId = useMemo(
    () => new Map(resolvedBonusShares.shares.map((s) => [s.userId, s.sharePercent])),
    [resolvedBonusShares]
  );

  const payment70 = useMemo(() => evaluatePayment70Milestone(project), [project]);
  const warrantyEval = useMemo(() => evaluateProjectWarranty(project), [project]);
  const clientPaymentSummary = useMemo(
    () => calculateClientPaymentSchedule(project),
    [project]
  );

  const safeUsers = users ?? [];
  const activeSafeUsers = useMemo(
    () => safeUsers.filter((u) => u.status === 'ACTIVE'),
    [safeUsers]
  );
  const safeTeamMemberIds = project.teamMemberIds ?? [];
  const directorUser = activeSafeUsers.find((u) => u.id === project.directorId);
  const leadPmUser = activeSafeUsers.find((u) => u.id === project.leadPmId);
  const teamUsers = activeSafeUsers.filter((u) => safeTeamMemberIds.includes(u.id));
  const availableUsersToAdd = useMemo(
    () =>
      activeSafeUsers.filter(
        (u) =>
          !isExternalPartner(u) &&
          u.role !== 'SUPER_ADMIN' &&
          !safeTeamMemberIds.includes(u.id) &&
          u.id !== project.directorId
      ),
    [activeSafeUsers, safeTeamMemberIds, project.directorId]
  );

  const activePMs = users.filter((u) => u.role === 'PM' && u.status === 'ACTIVE');
  const activeSupervisors = users.filter(
    (u) => u.role === 'SITE_SUPERVISOR' && u.status === 'ACTIVE'
  );
  const currentSupervisor = teamUsers.find((u) => u.role === 'SITE_SUPERVISOR');

  const stageBadgeCounts = {
    stage1_init: tabPendingCounts.overview,
    stage2_exec:
      tabPendingCounts.purchaseOrders +
      tabPendingCounts.expenses +
      tabPendingCounts.materials +
      tabPendingCounts.schedule,
    stage3_close: tabPendingCounts.handover + tabPendingCounts.warranty,
  };

  const rightStageDockItems: Array<{
    id: 'overview' | 'stage1_init' | 'stage2_exec' | 'stage3_close';
    shortLabel: string;
    stageCode: string;
    icon: typeof LayoutGrid;
    badge: number;
  }> = [
    {
      id: 'overview',
      shortLabel: 'Tổng quan',
      stageCode: '',
      icon: LayoutGrid,
      badge: 0,
    },
    {
      id: 'stage1_init',
      shortLabel: 'Khởi tạo',
      stageCode: '01',
      icon: Rocket,
      badge: stageBadgeCounts.stage1_init,
    },
    {
      id: 'stage2_exec',
      shortLabel: 'Thực hiện',
      stageCode: '02',
      icon: Hammer,
      badge: stageBadgeCounts.stage2_exec,
    },
    {
      id: 'stage3_close',
      shortLabel: 'Kết thúc',
      stageCode: '03',
      icon: Flag,
      badge: stageBadgeCounts.stage3_close,
    },
  ];

  const clientDockTabs = (
    [
      { id: 'overview' as const, shortLabel: 'Tổng quan', icon: LayoutGrid },
      { id: 'materials' as const, shortLabel: 'Vật liệu', icon: Package },
      { id: 'schedule' as const, shortLabel: 'Tiến độ', icon: Calendar },
      { id: 'dailyReports' as const, shortLabel: 'Báo cáo', icon: FileText },
      { id: 'handover' as const, shortLabel: 'Defect', icon: ClipboardCheck },
      { id: 'warranty' as const, shortLabel: 'Bảo hành', icon: ShieldCheck },
    ] as const
  ).filter((t) => (visibleWorkspaceTabs as readonly string[]).includes(t.id));

  const dockTabs = clientDockTabs;
  const topPriorityAction = allMyProjectActions[0] ?? null;
  const isProjectOpenCanvas =
    !isPartner &&
    activeStage === 'overview' &&
    activeTab === 'overview' &&
    overviewSection === 'schematic';

  const leftContextualSubTabs = useMemo(() => {
    if (isPartner || activeStage === 'overview' || activeStage === 'client_contract') return [];
    if (activeStage === 'stage1_init') {
      return [
        {
          id: 'init_schedule',
          label: 'Tiến độ sơ bộ & Khởi công',
          icon: Rocket,
          badge: 0,
          active: stage1SubTab === 'init_schedule',
          onSelect: () => setStage1SubTab('init_schedule'),
        },
        {
          id: 'init_contract',
          label: 'Hợp đồng CĐT & AI',
          icon: FileSignature,
          badge: 0,
          active: stage1SubTab === 'init_contract',
          onSelect: () => setStage1SubTab('init_contract'),
        },
        {
          id: 'init_permit',
          label: 'Hồ sơ ĐK thi công',
          icon: Building2,
          badge: 0,
          active: stage1SubTab === 'init_permit',
          onSelect: () => setStage1SubTab('init_permit'),
        },
        {
          id: 'init_deposit',
          label: 'Đặt cọc & Tạm ứng',
          icon: Landmark,
          badge: 0,
          active: stage1SubTab === 'init_deposit',
          onSelect: () => setStage1SubTab('init_deposit'),
        },
        {
          id: 'init_siteprep',
          label: 'Chuẩn bị mặt bằng',
          icon: HardHat,
          badge: 0,
          active: stage1SubTab === 'init_siteprep',
          onSelect: () => setStage1SubTab('init_siteprep'),
        },
      ];
    }
    if (activeStage === 'stage2_exec') {
      const assignedS2Count = (project.contractManagement?.stageForms ?? []).filter(
        (f) => f.phase === 'STAGE_2' && f.assignedToUserId === currentUser.id && !f.resubmittedAt
      ).length;
      return [
        {
          id: 'purchaseOrders',
          label: 'Đặt hàng (PO)',
          icon: ShoppingCart,
          badge: tabPendingCounts.purchaseOrders,
          active: !stage2ShowClientCashflow && !stage2ShowForms && activeTab === 'purchaseOrders',
          onSelect: () => {
            setStage2ShowClientCashflow(false);
            setStage2ShowForms(false);
            setActiveTab('purchaseOrders');
          },
        },
        {
          id: 'expenses',
          label: isRestrictedExpensesTabViewer(currentUser, project)
            ? 'Tạm ứng & Chi phí'
            : 'Chi phí (KT-02)',
          icon: Receipt,
          badge: tabPendingCounts.expenses,
          active: !stage2ShowClientCashflow && !stage2ShowForms && activeTab === 'expenses',
          onSelect: () => {
            setStage2ShowClientCashflow(false);
            setStage2ShowForms(false);
            setActiveTab('expenses');
          },
        },
        {
          id: 'stage2_forms',
          label: 'Hồ sơ Thanh toán CĐT',
          icon: FileText,
          badge: assignedS2Count,
          active: stage2ShowForms,
          onSelect: () => {
            setStage2ShowClientCashflow(false);
            setStage2ShowForms(true);
            setActiveTab('expenses');
          },
        },
        ...(canSeeClientPaymentBlock
          ? [
              {
                id: 'clientCashflow',
                label: 'Dòng tiền CĐT',
                icon: Coins,
                badge: payment70MyActionReason ? 1 : 0,
                active: stage2ShowClientCashflow && !stage2ShowForms,
                onSelect: () => {
                  setStage2ShowForms(false);
                  setStage2ShowClientCashflow(true);
                  setActiveTab('expenses');
                },
              },
            ]
          : []),
        {
          id: 'materials',
          label: 'Vật tư & Mẫu',
          icon: Package,
          badge: tabPendingCounts.materials,
          active: !stage2ShowClientCashflow && !stage2ShowForms && activeTab === 'materials',
          onSelect: () => {
            setStage2ShowClientCashflow(false);
            setStage2ShowForms(false);
            setActiveTab('materials');
          },
        },
        {
          id: 'schedule',
          label: 'Tiến độ & Báo cáo',
          icon: Calendar,
          badge: tabPendingCounts.schedule,
          active: !stage2ShowClientCashflow && !stage2ShowForms && activeTab === 'schedule',
          onSelect: () => {
            setStage2ShowClientCashflow(false);
            setStage2ShowForms(false);
            setActiveTab('schedule');
          },
        },
      ];
    }
    // stage3_close
    const assignedS3Count = (project.contractManagement?.stageForms ?? []).filter(
      (f) => f.phase === 'STAGE_3' && f.assignedToUserId === currentUser.id && !f.resubmittedAt
    ).length;
    return [
      {
        id: 'handover_defect',
        label: 'Nghiệm thu & Defect',
        icon: ClipboardCheck,
        badge: defectStats.pendingReview,
        active: stage3SubTab === 'handover_defect' && activeTab === 'handover',
        onSelect: () => {
          setStage3SubTab('handover_defect');
          setActiveTab('handover');
        },
      },
      {
        id: 'warranty',
        label: 'Bảo hành & Bảo trì',
        icon: ShieldCheck,
        badge: tabPendingCounts.warranty,
        active: stage3SubTab === 'warranty' || activeTab === 'warranty',
        onSelect: () => {
          setStage3SubTab('warranty');
          setActiveTab('warranty');
        },
      },
      {
        id: 'handover_settlement',
        label: 'Quyết toán HĐ',
        icon: Scale,
        badge: assignedS3Count,
        active: stage3SubTab === 'handover_settlement' && activeTab === 'handover',
        onSelect: () => {
          setStage3SubTab('handover_settlement');
          setActiveTab('handover');
        },
      },
      {
        id: 'handover_profit',
        label: 'Lợi nhuận & Thưởng',
        icon: Award,
        badge: bonusPayoutMyActionReason ? 1 : 0,
        active: stage3SubTab === 'handover_profit' && activeTab === 'handover',
        onSelect: () => {
          setStage3SubTab('handover_profit');
          setActiveTab('handover');
        },
      },
    ];
  }, [
    isPartner,
    activeStage,
    stage1SubTab,
    stage2ShowClientCashflow,
    stage2ShowForms,
    stage3SubTab,
    activeTab,
    tabPendingCounts,
    currentUser,
    project,
    canSeeClientPaymentBlock,
    payment70MyActionReason,
    bonusPayoutMyActionReason,
    defectStats.pendingReview,
  ]);

  const activeStageHeading = (() => {
    if (activeStage === 'client_contract') return 'HĐ & Thu CĐT';
    if (activeStage === 'stage1_init') return '01. Khởi tạo dự án';
    if (activeStage === 'stage2_exec') return '02. Thực hiện dự án';
    if (activeStage === 'stage3_close') return '03. Kết thúc dự án';
    return 'Tổng quan dự án';
  })();

  const activeProjectPopupTitle = (() => {
    if (activeStage === 'client_contract') return 'HĐ & Thu CĐT (Quản lý Dòng tiền — Bảo mật GĐ & Kế toán)';
    if (activeStage === 'stage1_init') {
      if (stage1SubTab === 'init_schedule') return '01. Khởi tạo · Tiến độ sơ bộ & Lệnh Khởi công';
      if (stage1SubTab === 'init_contract') return '01. Khởi tạo · Hợp đồng CĐT & AI Rà soát';
      if (stage1SubTab === 'init_permit') return '01. Khởi tạo · Hồ sơ ĐK thi công';
      if (stage1SubTab === 'init_deposit') return '01. Khởi tạo · Đặt cọc & Tạm ứng';
      return '01. Khởi tạo · Chuẩn bị mặt bằng';
    }
    if (activeStage === 'stage2_exec') {
      if (stage2ShowForms) return '02. Thực hiện · Hồ sơ Thanh toán CĐT (AI Đối chiếu)';
      if (stage2ShowClientCashflow) return '02. Thực hiện · Dòng tiền CĐT & Phụ lục HĐ';
      if (activeTab === 'purchaseOrders') return '02. Thực hiện · Đặt hàng (PO) & Hợp đồng';
      if (activeTab === 'expenses') {
        return isRestrictedExpensesTabViewer(currentUser, project)
          ? '02. Thực hiện · Tạm ứng & Chi phí ngoài'
          : '02. Thực hiện · Chi phí (KT-02)';
      }
      if (activeTab === 'materials') return '02. Thực hiện · Vật tư & Mẫu';
      if (activeTab === 'schedule') return '02. Thực hiện · Tiến độ & Báo cáo ngày';
    }
    if (activeStage === 'stage3_close') {
      if (stage3SubTab === 'warranty' || activeTab === 'warranty') {
        return '03. Kết thúc · Bảo hành & Bảo trì';
      }
      if (stage3SubTab === 'handover_settlement') return '03. Kết thúc · Quyết toán HĐ';
      if (stage3SubTab === 'handover_profit') return '03. Kết thúc · Lợi nhuận & Thưởng';
      return '03. Kết thúc · Nghiệm thu & Defect';
    }
    if (activeTab === 'overview') {
      if (overviewSection === 'payments') return 'Dòng tiền CĐT & Hồ sơ 70%';
      if (overviewSection === 'financials') {
        return isSupervisor || isPurchasingOnly
          ? 'Chỉ số Vận hành Dự án'
          : 'Tài chính & Quỹ thưởng';
      }
      if (overviewSection === 'team') return `Đội ngũ & Tài khoản (${teamUsers.length})`;
      return 'Tổng quan Dự án';
    }
    return project.name;
  })();

  const renderDirectorQuickButtons = () => {
    if (isPartner) return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        {project.stage === 'COMPLETED' ? (
          !isSupervisor &&
          !isPurchasingOnly && (
            <button
              type="button"
              data-testid="header-bonus-cashflow-btn"
              onClick={() => setShowBonusPopup(true)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-amber text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>Quỹ thưởng đã chốt</span>
            </button>
          )
        ) : (
          <>
            {currentUser.role === 'SUPER_ADMIN' ? (
              <button
                type="button"
                data-testid="header-director-bonus-preview-btn"
                onClick={() => setShowBonusPopup(true)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-amber text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <span>💰 Quỹ thưởng tạm tính</span>
              </button>
            ) : (
              !isSupervisor &&
              !isPurchasingOnly && (
                <span
                  data-testid="header-bonus-locked-badge"
                  title={PROJECT_BONUS_LOCKED_NOTICE}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-xl bg-slate-800/80 border border-slate-600/70 text-slate-100 text-[11px] font-bold whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Quỹ thưởng đang khóa</span>
                </span>
              )
            )}
            {currentUser.role === 'SUPER_ADMIN' && (
              <button
                type="button"
                data-testid="header-close-project-btn"
                onClick={() => setShowClosureModal(true)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-emerald text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>🔒 Đóng &amp; Chốt Quyết Toán</span>
              </button>
            )}
          </>
        )}
        {canEditProjectInfo && (
          <button
            type="button"
            onClick={() => setShowEditModal(true)}
            className="inline-flex items-center justify-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-blue3d text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            <span>Sửa</span>
          </button>
        )}
        {allowDelete && (
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="inline-flex items-center justify-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl hud-btn-rose text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Xóa</span>
          </button>
        )}
      </div>
    );
  };

  const renderOverviewSubTabs = () => (
    <div className="flex flex-wrap items-center gap-2">
      {(
        [
          { id: 'schematic' as const, label: 'Sơ đồ & Mặt bằng' },
          ...(canSeeClientPaymentBlock
            ? [{ id: 'payments' as const, label: 'Dòng tiền CĐT' }]
            : []),
          {
            id: 'financials' as const,
            label:
              isSupervisor || isPurchasingOnly
                ? 'Chỉ số Vận hành'
                : 'Tài chính & Quỹ thưởng',
          },
          { id: 'team' as const, label: `Đội ngũ (${teamUsers.length})` },
        ] as const
      ).map((sub) => {
        const isActiveSub = overviewSection === sub.id;
        const showPaymentBadge =
          sub.id === 'payments' && Boolean(payment70MyActionReason);
        const showBonusBadge =
          sub.id === 'financials' && Boolean(bonusPayoutMyActionReason);
        return (
          <button
            key={sub.id}
            type="button"
            data-testid={`overview-subtab-${sub.id}`}
            onClick={() => setOverviewSection(sub.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
              isActiveSub ? 'hud-btn-blue3d' : 'hud-btn-neutral'
            }`}
          >
            <span>{sub.label}</span>
            {(showPaymentBadge || showBonusBadge) && (
              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-4 pb-4">
      {/* EXTERNAL CLIENT PORTAL HEADER ONLY */}
      {isPartner && (
        <div className="no-print hud-header-bar rounded-2xl px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {!hideBackButton && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold cursor-pointer shrink-0 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Quay lại</span>
              </button>
            )}
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-white truncate">
                {project.name}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-200/90 font-mono-tabular">
                <span className="font-bold text-white">{project.code}</span>
                <span>·</span>
                <span className="truncate max-w-[180px] sm:max-w-xs">{project.client}</span>
                <span>·</span>
                <span>
                  {formatDateVN(project.startDate)} – {formatDateVN(project.endDate)}
                </span>
                {currentUser.partnerAccessStage === 'WARRANTY_ONLY' && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-400/25 text-amber-100 font-sans font-bold">
                    Bảo hành Công trình
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BANNER LỆNH KHỞI CÔNG 12H (GHIM ĐẦU KHÔNG GIAN LÀM VIỆC) */}
      {!isPartner && onAcknowledgeLaunchOrder && (
        <LaunchOrderBanner
          projects={[project]}
          currentUser={currentUser}
          onAcknowledgeLaunchOrder={onAcknowledgeLaunchOrder}
        />
      )}

      {/* OPEN CENTER CANVAS OR STAGE WORKSPACE */}
      <div
        className={
          isPartner
            ? 'flex flex-col-reverse lg:flex-row lg:items-start gap-4'
            : `space-y-4 transition-[padding] duration-200 ${
                activeStage !== 'overview' && activeStage !== 'client_contract' ? 'md:pl-52' : ''
              }`
        }
      >
        <div className={isPartner ? 'flex-1 min-w-0 space-y-4' : 'min-w-0 space-y-4'}>
          {/* INTERNAL STAFF: OPEN CENTER OVERVIEW (NO LEFT SUB-TABS) */}
          {!isPartner && isProjectOpenCanvas && (
            <div className="space-y-4">
              <div className="bg-white/85 backdrop-blur-md border border-[#cbd5e1] rounded-2xl px-4 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <span className="px-2.5 py-1 rounded-xl bg-[#3b4b72] text-white text-xs font-extrabold font-mono-tabular shrink-0">
                    {project.code}
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                      {project.name}
                    </h1>
                    <p className="text-[11px] font-medium text-slate-500 truncate">
                      {project.client} · {formatDateVN(project.startDate)} – {formatDateVN(project.endDate)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="overview-subtab-team"
                    onClick={() => setOverviewSection('team')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-btn-neutral text-xs font-extrabold cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    <span>Đội ngũ ({teamUsers.length})</span>
                  </button>
                  {renderDirectorQuickButtons()}
                </div>
              </div>

              {project.stage === 'WAITING_DIRECTOR_APPROVAL' && (
                <div
                  id="alert-target-project-approval"
                  className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <p className="font-bold text-amber-950">
                    Dự án đang chờ Giám đốc phê duyệt khởi tạo
                  </p>
                  {currentUser.role === 'SUPER_ADMIN' && (
                    <button
                      type="button"
                      onClick={onBack}
                      className="px-3.5 py-2 rounded-xl hud-btn-blue3d text-xs font-bold cursor-pointer"
                    >
                      Mở Bảng nhận nhiệm vụ
                    </button>
                  )}
                </div>
              )}

              <ProjectHudSiteSchematic
                project={project}
                users={users}
                acceptanceRecords={acceptanceRecords}
                canSeeClientPaymentBlock={canSeeClientPaymentBlock}
                showFinancialTotals={showFinancialTotals}
                canSeeSensitive={canSeeSensitive}
                isSupervisor={isSupervisor}
                isPurchasingOnly={isPurchasingOnly}
                clientPaymentSummary={clientPaymentSummary}
                projectFinancials={projectFinancials}
                avgProgress={supervisorOverviewStats.avgProgress}
                defectStats={defectStats}
                stageBadges={stageBadgeCounts}
                onSelectStage={(stage) => navigateToStage(stage)}
                onOpenTeamPanel={() => setOverviewSection('team')}
                onOpenClientCashflow={() =>
                  navigateToDetailTab('expenses', { clientCashflow: true })
                }
                onNavigateTab={(t) => navigateToDetailTab(t)}
              />
            </div>
          )}

          {/* CLIENT PORTAL OR INTERNAL STAGE / SUB-TAB SHELL */}
          {(isPartner || !isProjectOpenCanvas) && (
            <section
              aria-label={isPartner ? project.name : activeProjectPopupTitle}
              className={
                isPartner
                  ? 'space-y-4'
                  : 'rounded-2xl border-2 border-[#cbd5e1] bg-[#f1f5f9] shadow-2xl overflow-hidden'
              }
            >
              {!isPartner && (
                <div className="no-print hud-header-bar px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      data-testid="hud-project-popup-back-btn"
                      onClick={() => navigateToStage('overview')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold cursor-pointer shrink-0 transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Tổng quan</span>
                    </button>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                        {activeProjectPopupTitle}
                      </h2>
                      <p className="text-[11px] text-slate-200/90 font-mono-tabular truncate">
                        {project.code} · {project.name}
                      </p>
                    </div>
                  </div>
                  {renderDirectorQuickButtons()}
                </div>
              )}

              {/* MOBILE CONTEXTUAL SUB-TAB BAR (visible < md when inside Stage 1/2/3) */}
              {!isPartner && leftContextualSubTabs.length > 0 && (
                <div className="no-print md:hidden px-3 pt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {leftContextualSubTabs.map((sub) => {
                    const SubIcon = sub.icon;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={sub.onSelect}
                        className={`relative shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
                          sub.active
                            ? 'hud-btn-blue3d'
                            : 'bg-white border border-[#cbd5e1] text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <SubIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="whitespace-nowrap">{sub.label}</span>
                        {sub.badge > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold inline-flex items-center justify-center font-mono-tabular">
                            {sub.badge > 99 ? '99+' : sub.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className={isPartner ? 'space-y-4' : 'p-3 sm:p-5 space-y-4'}>
                {/* TAB 1: OVERVIEW & TEAM (EXTERNAL CLIENT PORTAL) */}
                {activeTab === 'overview' && isExternalClient && (
                  <div data-testid="client-portal-overview" className="space-y-4">
                    <div className="hud-surface-cool p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cbd5e1] pb-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Tổng quan Tiến độ &amp; Tài liệu Dự án
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      <strong>{currentUser.name}</strong> ({getRoleLabel(currentUser.role)}) ·{' '}
                      {leadPmUser
                        ? `PM ${leadPmUser.name}${leadPmUser.phone ? ` (${leadPmUser.phone})` : ''}`
                        : 'Ban QLDA Nikkoh'}{' '}
                      · Hotline <strong className="font-mono-tabular">{NIKKOH_HOTLINE_DISPLAY}</strong>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {partnerVisibleTabs?.includes('materials') && (
                    <div className="p-4 rounded-xl border border-[#cbd5e1] bg-white space-y-2">
                      <span className="font-bold text-slate-600">Bảng Vật liệu &amp; Mẫu (A3 Đứng)</span>
                      <p className="text-2xl font-extrabold font-mono-tabular text-slate-900">
                        {(project.materials ?? []).length} vật liệu
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('materials')}
                        className="px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>Mở Bảng Vật liệu</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {partnerVisibleTabs?.includes('schedule') && (
                    <div className="p-4 rounded-xl border border-[#cbd5e1] bg-white space-y-2">
                      <span className="font-bold text-slate-600">Tiến độ Thi công (A3 Ngang)</span>
                      <p className="text-2xl font-extrabold font-mono-tabular text-slate-900">
                        {supervisorOverviewStats.avgProgress}%
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('schedule')}
                        className="px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>Xem Biểu đồ Tiến độ</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {partnerVisibleTabs?.includes('dailyReports') && (
                    <div className="p-4 rounded-xl border border-[#cbd5e1] bg-white space-y-2">
                      <span className="font-bold text-slate-600">Báo cáo Ngày (A4 Đứng)</span>
                      <p className="text-2xl font-extrabold font-mono-tabular text-slate-900">
                        {(project.dailyReports ?? []).length} báo cáo
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('dailyReports')}
                        className="px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>Xem Báo cáo Ngày</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {partnerVisibleTabs?.includes('handover') && (
                    <div className="p-4 rounded-xl border border-[#cbd5e1] bg-white space-y-2">
                      <span className="font-bold text-slate-600">Defect (Nghiệm thu lỗi)</span>
                      <p className="text-2xl font-extrabold font-mono-tabular text-slate-900">
                        {defectStats.closedApproved}/{defectStats.total}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('handover')}
                        className="px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>Mở Tab Defect</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {partnerVisibleTabs?.includes('warranty') && (
                    <div className="p-4 rounded-xl border border-[#cbd5e1] bg-white space-y-2">
                      <span className="font-bold text-slate-600">Bảo hành Công trình</span>
                      <p className="text-base font-extrabold text-slate-900 mt-1">
                        {warrantyEval.statusLabel}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('warranty')}
                        className="px-3 py-1.5 rounded-lg hud-btn-blue3d text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>Mở Bảo hành</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {partnerCanSeeClientMoney && <ClientPaymentTimelineBar project={project} />}
            </div>
                )}

                {/* TAB CHUYÊN BIỆT: HỢP ĐỒNG CĐT (CHỈ GIÁM ĐỐC & KẾ TOÁN) */}
                {!isPartner && activeStage === 'client_contract' && onSaveContractManagement && (
                  <ClientContractHubTab
                    project={project}
                    currentUser={currentUser}
                    onUpdateProjectInfo={onUpdateProjectInfo}
                    onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                    onSaveContractManagement={onSaveContractManagement}
                    onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
                    onConfirmClientPaymentStage={onConfirmClientPaymentStage}
                    onRevokeClientPaymentStage={onRevokeClientPaymentStage}
                    onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
                  />
                )}

                {/* STAGE 1: KHỞI TẠO DỰ ÁN */}
                {!isPartner && activeStage === 'stage1_init' && (
                  <ProjectInitiationTab
                    project={project}
                    currentUser={currentUser}
                    activeSubTab={stage1SubTab}
                    onSaveInitiationData={onSaveInitiationData}
                    onSavePreliminarySchedule={onSavePreliminarySchedule}
                    onIssueLaunchOrder={onIssueLaunchOrder}
                    onSaveContractManagement={onSaveContractManagement}
                    onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
                    onOpenClientCashflowTab={
                      canSeeClientPaymentBlock
                        ? () => navigateToDetailTab('expenses', { clientCashflow: true })
                        : undefined
                    }
                  />
                )}

                {activeStage === 'overview' && activeTab === 'overview' && !isPartner && (
                  <div className="space-y-4">
                    {renderOverviewSubTabs()}
                    {project.stage === 'WAITING_DIRECTOR_APPROVAL' && (
                      <div
                        id="alert-target-project-approval"
                        className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <p className="font-bold text-amber-950">
                          Dự án đang chờ Giám đốc phê duyệt khởi tạo
                        </p>
                        {currentUser.role === 'SUPER_ADMIN' && (
                          <button
                            type="button"
                            onClick={onBack}
                            className="px-3.5 py-2 rounded-xl hud-btn-blue3d text-xs font-bold cursor-pointer"
                          >
                            Mở Bảng nhận nhiệm vụ
                          </button>
                        )}
                      </div>
                    )}

              {/* 70% Payment Workflow Card & CĐT Payment Tracking inside Payments Sub-tab */}
              {overviewSection === 'payments' && canSeeClientPaymentBlock && (
                <div className="space-y-4">
                  {payment70.isUrgentOpen && (
                    <div
                      id="alert-target-payment70"
                      className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                        payment70MyActionReason
                          ? 'border-rose-200 bg-rose-50/40'
                          : 'border-[#cbd5e1] bg-[#f1f5f9]'
                      }`}
                    >
                      <div className={`text-xs ${payment70MyActionReason ? 'text-rose-900' : 'text-slate-800'}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold">
                            Hồ sơ Thanh toán 70% ({formatVND(payment70.payment70ValueVnd)})
                          </p>
                          {payment70MyActionReason && (
                            <span
                              data-testid="overview-payment70-my-action-badge"
                              className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                            >
                              🔴 Việc của bạn: {payment70MyActionReason}
                            </span>
                          )}
                        </div>
                        <p className={`mt-0.5 ${payment70MyActionReason ? 'text-rose-800' : 'text-slate-600'}`}>
                          {payment70.triggerReasons.join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {currentUser.role === 'ACCOUNTANT' &&
                          payment70.status === 'ALERT_OPEN' &&
                          onAccountantConfirmPayment70 && (
                            <button
                              type="button"
                              onClick={() => void onAccountantConfirmPayment70(project.id)}
                              className="px-3.5 py-2 rounded-xl hud-btn-blue3d text-xs font-bold cursor-pointer"
                            >
                              Xác nhận xong hồ sơ 70%
                            </button>
                          )}
                        {currentUser.role === 'SUPER_ADMIN' &&
                          payment70.status === 'ACCOUNTANT_CONFIRMED' &&
                          onDirectorClosePayment70 && (
                            <button
                              type="button"
                              onClick={() => void onDirectorClosePayment70(project.id)}
                              className="px-3.5 py-2 rounded-xl hud-btn-emerald text-xs font-bold cursor-pointer"
                            >
                              Giám đốc xác nhận
                            </button>
                          )}
                      </div>
                    </div>
                  )}

                  <div data-testid="overview-client-payment-section">
                    <ClientPaymentTrackingPanel
                      project={project}
                      currentUser={currentUser}
                      collapsible={false}
                      defaultCollapsed={false}
                      onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
                      onConfirmClientPaymentStage={onConfirmClientPaymentStage}
                      onRevokeClientPaymentStage={onRevokeClientPaymentStage}
                      onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
                    />
                  </div>
                </div>
              )}

              {overviewSection === 'financials' && (
                <div className="space-y-5">
              {isSupervisor ? (
                <div
                  data-testid="supervisor-site-overview-card"
                  className="hud-card p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900">
                        Bảng Điều hành Công trường — Giám sát
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {project.location || '—'} · {formatDateVN(project.startDate)} →{' '}
                        {formatDateVN(project.endDate)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    {/* 1. Tiến độ thi công */}
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-500" />
                          <span>Tiến độ thi công</span>
                        </span>
                        {supervisorOverviewStats.delayedTasksCount > 0 && (
                          <span className="text-[11px] font-bold text-rose-700">
                            {supervisorOverviewStats.delayedTasksCount} chậm
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-xl font-extrabold text-slate-900 font-mono-tabular">
                          {supervisorOverviewStats.avgProgress}%
                        </p>
                        <div className="hud-track h-1.5">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500"
                            style={{ width: `${Math.min(100, Math.max(4, supervisorOverviewStats.avgProgress))}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {supervisorOverviewStats.scheduleCount} hạng mục
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToDetailTab('schedule')}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 hover:underline cursor-pointer w-fit"
                      >
                        <span>Mở Tab Tiến độ</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    {/* 2. Vật tư công trường */}
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-col justify-between gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-slate-500" />
                          <span>Vật tư công trường</span>
                        </span>
                        {supervisorOverviewStats.pendingMaterialsCount > 0 && (
                          <span className="text-[11px] font-bold text-amber-700">
                            {supervisorOverviewStats.pendingMaterialsCount} đang chờ giao
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="text-xl font-bold text-slate-900 font-mono-tabular">
                          {supervisorOverviewStats.materialsCount} hạng mục
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Theo dõi đặt hàng, giao nhận &amp; trình mẫu vật tư
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToDetailTab('materials')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer w-fit"
                      >
                        <span>Mở Tab Vật tư &amp; Trình duyệt Mẫu</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    {/* 3. Số dư tạm ứng cá nhân */}
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-col justify-between gap-2">
                      <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5 text-slate-500" />
                        <span>Số dư tạm ứng cá nhân</span>
                      </span>
                      <div>
                        <p
                          className={`text-xl font-bold font-mono-tabular ${
                            supervisorOverviewStats.myAdvanceBalance < 0
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatVND(supervisorOverviewStats.myAdvanceBalance)}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                          Đã ứng: {formatVND(supervisorOverviewStats.myDisbursedTotal)} · Đã chi:{' '}
                          {formatVND(supervisorOverviewStats.mySpentTotal)} (
                          {supervisorOverviewStats.myAdvsCount} khoản)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToDetailTab('expenses')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer w-fit"
                      >
                        <span>Mở Bảng Tạm ứng &amp; Hoàn ứng</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    {/* 4. Checklist hiện trường & Đề xuất tổ thợ */}
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-col justify-between gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5 text-slate-500" />
                          <span>Checklist hiện trường</span>
                        </span>
                        {supervisorOverviewStats.needFixAcceptances > 0 && (
                          <span className="text-[11px] font-bold text-rose-700">
                            {supervisorOverviewStats.needFixAcceptances} cần khắc phục
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="text-xl font-bold text-slate-900 font-mono-tabular">
                          {supervisorOverviewStats.passedAcceptances}/
                          {supervisorOverviewStats.acceptancesCount} biên bản đạt
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {supervisorOverviewStats.myFieldProposalsCount} đề xuất Tổ thợ / Vật tư ngoài của tôi
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => navigateToDetailTab('handover')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer"
                        >
                          <span>Nghiệm thu hiện trường</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateToDetailTab('purchaseOrders')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:underline cursor-pointer"
                        >
                          <span>Đặt hàng PO ngoài</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : isPurchasingOnly ? (
                <div
                  data-testid="purchasing-po-overview-card"
                  className="hud-card p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                        <ShoppingCart className="w-4 h-4 text-amber-600" />
                        <span>Đặt hàng (PO) &amp; Hợp đồng — Purchasing</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {project.location || '—'} · {formatDateVN(project.startDate)} → {formatDateVN(project.endDate)}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="purchasing-overview-jump-po-btn"
                      onClick={() => navigateToDetailTab('purchaseOrders')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-slate text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Mở Tab Đặt hàng (PO)</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">Chờ lập PO mới</p>
                      <p
                        className={`text-xl font-bold font-mono-tabular mt-1 ${
                          purchasingOverviewStats.waitingCreatePoCount > 0
                            ? 'text-amber-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {purchasingOverviewStats.waitingCreatePoCount}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Nhà thầu &amp; đề xuất công trường
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">PO đang nháp</p>
                      <p
                        className={`text-xl font-bold font-mono-tabular mt-1 ${
                          purchasingOverviewStats.draftPosCount > 0
                            ? 'text-amber-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {purchasingOverviewStats.draftPosCount}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Tổng {purchasingOverviewStats.totalPos} PO dự án
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">Hợp đồng cần xử lý</p>
                      <p
                        className={`text-xl font-bold font-mono-tabular mt-1 ${
                          purchasingOverviewStats.contractsNeedActionCount > 0
                            ? 'text-rose-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {purchasingOverviewStats.contractsNeedActionCount}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Chưa gửi KT hoặc KT trả lại
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">ĐNTT nháp chờ gửi</p>
                      <p
                        className={`text-xl font-bold font-mono-tabular mt-1 ${
                          purchasingOverviewStats.draftDnttsCount > 0
                            ? 'text-blue-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {purchasingOverviewStats.draftDnttsCount}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Cần hoàn thiện chuyển Kế toán
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Dải màu Gradient kiểm soát tiến độ 3 Giai đoạn (CHỈ Giám đốc, Kế toán, GĐDA, PM) */}
                  {canViewContractAndPaymentWarnings(currentUser) && (() => {
                    const todayIso = new Date().toISOString().slice(0, 10);
                    const g1 = computeStage1ContractGradient(project, todayIso);
                    const g2List = computeStage2PaymentWarnings(project, todayIso, true);
                    const g3 = computeStage3SettlementGradient(project, todayIso);
                    const is100Settle =
                      project.contractManagement?.paymentScenario === 'SETTLEMENT_100_ONLY';
                    return (
                      <div className="bg-white border border-slate-200/90 rounded-xl shadow-sm p-5 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-extrabold text-slate-900">
                              Kiểm soát Tiến độ Hợp đồng · Tạm ứng · Quyết toán (3 Giai đoạn)
                            </h3>
                            <p className="text-[11px] text-slate-500">
                              Hiển thị riêng cho Giám đốc · Kế toán · GĐDA · PM (Dải màu Xanh → Vàng → Đỏ theo sát hạn chót)
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                          {/* GĐ 1: Chuẩn bị Hợp đồng */}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveStage('stage1_init');
                              setStage1SubTab('init_contract');
                            }}
                            className="text-left rounded-xl border border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30 p-3.5 space-y-2 transition-all cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-extrabold text-slate-900">
                                01. Khởi tạo · Hợp đồng CĐT
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${g1.badgeClass}`}
                              >
                                {g1.percent}%
                              </span>
                            </div>
                            <div className="h-3 w-full rounded-full bg-slate-200/80 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${Math.max(12, g1.percent)}%`,
                                  background: g1.cssGradient,
                                }}
                              />
                            </div>
                            <p className="text-[11px] font-semibold text-slate-700 truncate">
                              {g1.label}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{g1.subLabel}</p>
                          </button>

                          {/* GĐ 2: Tạm ứng / Thanh toán giữa kỳ */}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveStage('stage2_exec');
                              setStage2ShowForms(true);
                              setStage2ShowClientCashflow(false);
                            }}
                            className="text-left rounded-xl border border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30 p-3.5 space-y-2 transition-all cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-extrabold text-slate-900">
                                02. Thực hiện · Tạm ứng / Đợt TT
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                  g2List[0]?.warning.badgeClass ||
                                  'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                              >
                                {is100Settle
                                  ? '0 đợt'
                                  : g2List[0]
                                  ? `${g2List[0].warning.percent}%`
                                  : 'Đủ'}
                              </span>
                            </div>
                            <div className="h-3 w-full rounded-full bg-slate-200/80 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: is100Settle
                                    ? '100%'
                                    : `${Math.max(12, g2List[0]?.warning.percent ?? 100)}%`,
                                  background: is100Settle
                                    ? 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)'
                                    : g2List[0]?.warning.cssGradient ||
                                      'linear-gradient(90deg, #059669 0%, #10b981 100%)',
                                }}
                              />
                            </div>
                            <p className="text-[11px] font-semibold text-slate-700 truncate">
                              {is100Settle
                                ? 'Thanh toán 100% ở GĐ 3 (Không có đợt GĐ 2)'
                                : g2List[0]?.warning.label || 'Các đợt tạm ứng/TT đã hoàn tất'}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">
                              {is100Settle
                                ? 'Chuyển trực tiếp sang Quyết toán GĐ 3'
                                : g2List[0]?.warning.subLabel || 'Cảnh báo tự động trước 5 ngày'}
                            </p>
                          </button>

                          {/* GĐ 3: Quyết toán HĐ */}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveStage('stage3_close');
                              setStage3SubTab('handover_settlement');
                            }}
                            className="text-left rounded-xl border border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30 p-3.5 space-y-2 transition-all cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-extrabold text-slate-900">
                                03. Kết thúc · Quyết toán HĐ
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${g3.badgeClass}`}
                              >
                                {g3.percent}%
                              </span>
                            </div>
                            <div className="h-3 w-full rounded-full bg-slate-200/80 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${Math.max(12, g3.percent)}%`,
                                  background: g3.cssGradient,
                                }}
                              />
                            </div>
                            <p className="text-[11px] font-semibold text-slate-700 truncate">
                              {g3.label}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{g3.subLabel}</p>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Thông số hợp đồng &amp; Dự toán công trình
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">
                        Giá trúng thầu theo hợp đồng (Đã gồm VAT)
                      </p>
                      <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                        {formatVND(project.contractValue)}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                      <p className="text-slate-500">
                        Giá thầu phụ dự kiến (Đặt hàng tại Tab PO)
                      </p>
                      <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                        {formatVND(project.estimatedSubcontractorCost)}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        {clientPaymentSummary.isBankGuarantee ? (
                          <>
                            <p className="text-slate-500">
                              Bảo lãnh bảo hành ngân hàng ({clientPaymentSummary.warrantyDurationMonths} tháng · Chứng thư {clientPaymentSummary.warrantyRetentionPercent}% đã gộp Quyết toán)
                            </p>
                            <p className="text-sm font-bold text-slate-900 font-mono-tabular mt-0.5">
                              Giữ lại tiền mặt: 0 ₫ ·{' '}
                              <span
                                className={
                                  clientPaymentSummary.warrantyRow.guaranteeStatus === 'EXPIRED'
                                    ? 'text-rose-700'
                                    : clientPaymentSummary.warrantyRow.guaranteeStatus === 'EXPIRING_SOON'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }
                              >
                                {clientPaymentSummary.warrantyRow.guaranteeStartDate
                                  ? `Hiệu lực ${formatIsoDateVn(clientPaymentSummary.warrantyRow.guaranteeStartDate)} → ${formatIsoDateVn(clientPaymentSummary.warrantyRow.guaranteeEndDate)}`
                                  : 'Chưa thiết lập ngày bảo lãnh'}
                              </span>
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="text-slate-500">
                              Bảo hành hợp đồng ({warrantyEval.durationMonths} tháng · Giữ lại {warrantyEval.retentionPercent}%)
                            </p>
                            <p className="text-sm font-bold text-slate-900 font-mono-tabular mt-0.5">
                              Quỹ bảo hành: {formatVND(warrantyEval.retentionAmount)} ·{' '}
                              <span
                                className={
                                  warrantyEval.shouldShowExpiryAlert
                                    ? 'text-rose-700'
                                    : warrantyEval.recovered
                                    ? 'text-emerald-700'
                                    : 'text-slate-600'
                                }
                              >
                                {warrantyEval.statusLabel}
                              </span>
                            </p>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToDetailTab('warranty')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Mở Tab Bảo hành
                      </button>
                    </div>

                    {project.budgetMode !== 'PROFIT_TARGET' && (
                      <>
                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                          <p className="text-slate-500">Dự toán vật tư</p>
                          <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                            {formatVND(project.estimatedMaterialCost)}
                          </p>
                        </div>
                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                          <p className="text-slate-500">Chi phí quản lý dự án</p>
                          <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                            {formatVND(project.managementCost)}
                          </p>
                        </div>
                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                          <div className="flex items-center gap-1 text-slate-500">
                            <Lock className="w-3 h-3" />
                            <span>Chi phí ngoại giao (Bảo mật)</span>
                          </div>
                          <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                            {canSeeSensitive
                              ? formatVND(project.diplomaticCost)
                              : 'Chỉ Giám đốc & GĐDA'}
                          </p>
                        </div>
                      </>
                    )}

                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                      <div className="flex items-center gap-1 text-slate-500">
                        <Lock className="w-3 h-3" />
                        <span>Tỷ lệ lợi nhuận dự kiến</span>
                      </div>
                      <p className="text-base font-bold text-amber-700 font-mono-tabular mt-1">
                        {canSeeSensitive
                          ? `${project.expectedProfitMargin}%`
                          : 'Chỉ Giám đốc & GĐDA'}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/60">
                      <p className="text-amber-900 font-semibold flex items-center gap-1">
                        <span>Tổng dự toán chi phí dự kiến</span>
                        {project.budgetMode === 'PROFIT_TARGET' && (
                          <InfoTooltip
                            content={`= Giá trúng thầu × (1 − ${project.expectedProfitMargin}%)`}
                          />
                        )}
                      </p>
                      <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                        {formatVND(initialBudgetTotal)}
                      </p>
                    </div>

                    {isBonusSettled || currentUser.role === 'SUPER_ADMIN' ? (
                      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                        <p className="text-slate-500">
                          {project.revenueBonusConfig?.enabled &&
                          (isBonusSettled || currentUser.role === 'SUPER_ADMIN')
                            ? 'Quỹ thưởng team (Theo % Doanh thu)'
                            : 'Tỷ lệ quỹ thưởng team dự án'}
                        </p>
                        <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                          {project.revenueBonusConfig?.enabled &&
                          (isBonusSettled || currentUser.role === 'SUPER_ADMIN')
                            ? `${project.revenueBonusConfig.percent}% Doanh thu`
                            : `${project.bonusPoolRate}%`}
                        </p>
                      </div>
                    ) : (
                      <div
                        data-testid="overview-bonus-locked-card"
                        className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/60"
                      >
                        <p className="text-amber-900 font-semibold flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>Quỹ thưởng dự án</span>
                        </p>
                        <p className="text-[11px] font-semibold text-amber-800 mt-1">
                          {PROJECT_BONUS_LOCKED_NOTICE}
                        </p>
                      </div>
                    )}

                    {/* Khối Tài chính & Lợi nhuận ròng thực tế đồng bộ 100% từ calculateProjectFinancials */}
                    {showFinancialTotals && (
                      <div
                        data-testid="overview-financials-summary-card"
                        className="sm:col-span-2 p-4 rounded-xl border border-slate-200 bg-slate-900 text-white space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                            Tài chính &amp; Lợi nhuận ròng thực tế (Đồng bộ 4 nhóm chi phí)
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono-tabular">
                            HĐ / QT CĐT: {formatVND(projectFinancials.effectiveContractValue)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/70">
                            <p className="text-[11px] text-slate-400">Tổng Thực chi (4 nhóm)</p>
                            <p
                              data-testid="overview-actual-spent"
                              className="text-sm font-bold text-emerald-300 font-mono-tabular mt-0.5"
                            >
                              {formatVND(projectFinancials.totalActualSpent)}
                            </p>
                            <p className="text-[10px] text-slate-400 mt-1 font-mono-tabular">
                              PO: {formatVND(projectFinancials.group1PoActualPaid)} · TƯ:{' '}
                              {formatVND(projectFinancials.group2TotalPaid)} · NB:{' '}
                              {formatVND(projectFinancials.group3InternalExpensesPaid)} · Thuế/HĐ:{' '}
                              {formatVND(projectFinancials.group4TaxAndInvoiceFeesPaid)}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/70">
                            <p className="text-[11px] text-slate-400">Dự chi còn phải trả</p>
                            <p
                              data-testid="overview-projected-payable"
                              className="text-sm font-bold text-amber-300 font-mono-tabular mt-0.5"
                            >
                              {formatVND(projectFinancials.totalProjectedPayable)}
                            </p>
                            <p className="text-[10px] text-slate-400 mt-1 font-mono-tabular">
                              Tổng Cam Kết Chi:{' '}
                              <span data-testid="overview-committed-spend">
                                {formatVND(projectFinancials.totalCommittedSpend)}
                              </span>
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/70">
                            <p className="text-[11px] text-slate-400 flex items-center gap-1">
                              <span>
                                Lợi nhuận Ròng Sau Thuế ({projectFinancials.corporateTaxRate}% TNDN)
                              </span>
                              <InfoTooltip
                                content={`Đã loại trừ VAT đầu ra (${projectFinancials.clientVatRatePercent}%), VAT đầu vào và Thuế TNDN (${projectFinancials.corporateTaxRate}%).`}
                              />
                            </p>
                            {canSeeSensitive || isBonusSettled || currentUser.role === 'ACCOUNTANT' ? (
                              <p
                                data-testid="overview-net-profit"
                                className={`text-sm font-extrabold font-mono-tabular mt-0.5 ${
                                  projectFinancials.rawNetProfit >= 0
                                    ? 'text-emerald-300'
                                    : 'text-rose-300'
                                }`}
                              >
                                {formatVND(projectFinancials.rawNetProfit)} (
                                {projectFinancials.netProfitMargin}%)
                              </p>
                            ) : (
                              <p className="text-xs font-semibold text-slate-400 mt-1">
                                Chỉ Giám đốc, GĐDA &amp; Kế toán
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Bảng Chiết Tính 5 Dòng Minh Bạch: Doanh thu thuần -> Chi phí thuần (3 nhóm) -> EBT -> Thuế TNDN -> Lợi nhuận Ròng Sau Thuế */}
                    {showFinancialTotals &&
                      (canSeeSensitive || isBonusSettled || currentUser.role === 'ACCOUNTANT') && (
                        <div className="sm:col-span-2">
                          <ProjectProfitBreakdownCard
                            project={project}
                            financials={projectFinancials}
                            currentUser={currentUser}
                            testIdPrefix="overview-profit-breakdown"
                            onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                          />
                        </div>
                      )}

                    {/* Cấu hình Quỹ thưởng & Ngưỡng Lợi nhuận — CHỈ duy nhất Giám đốc (SUPER_ADMIN) */}
                    {currentUser.role === 'SUPER_ADMIN' && (
                      <div className="sm:col-span-2 space-y-3">
                        <DirectorBonusConfigPanel
                          project={project}
                          currentUser={currentUser}
                          summary={bonusSummary}
                          compact
                          canEditBonusShares={canEditTeamBonusShares}
                          onOpenBonusShareEditor={() => setShowBonusShareModal(true)}
                          onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
                        />
                        {onUpdateRevenueBonusConfig && (
                          <RevenueBonusOverridePanel
                            project={project}
                            currentUser={currentUser}
                            effectiveContractValue={projectFinancials.effectiveContractValue}
                            rawNetProfit={projectFinancials.rawNetProfit}
                            compact
                            onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {project.directPMNote && (
                    <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/50 text-xs text-amber-900">
                      <strong>Ghi chú phân luồng Giao thẳng PM:</strong>{' '}
                      {project.directPMNote}
                    </div>
                  )}
                </div>
                </div>
              )}
                </div>
              )}

              {overviewSection === 'team' && (
                <div className="space-y-4">
              {/* Open 24h Quest Slots inside Overview (hidden when isQuestClosed or for SITE_SUPERVISOR unless claiming own slot) */}
              {!project.isQuestClosed &&
                project.questSlots.some((s) => {
                  if (s.claimedUserIds.length >= s.requiredCount) return false;
                  if (isSupervisor) {
                    return (
                      !isUserOnProjectTeam(project, currentUser) &&
                      doesQuestSlotAcceptUser(s, currentUser)
                    );
                  }
                  return true;
                }) && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Trạng thái Giao việc 24h (Vị trí chưa nhận đủ)
                    </h4>
                    {canCloseProjectQuest(currentUser, project) && onCloseProjectQuest && (
                      <button
                        type="button"
                        data-testid="overview-close-quest-btn"
                        onClick={() => onCloseProjectQuest(project.id)}
                        className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Đóng nhận việc (Bỏ qua vị trí trống)</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {project.questSlots
                      .filter((s) => {
                        if (s.claimedUserIds.length >= s.requiredCount) return false;
                        if (isSupervisor) {
                          return (
                            !isUserOnProjectTeam(project, currentUser) &&
                            doesQuestSlotAcceptUser(s, currentUser)
                          );
                        }
                        return true;
                      })
                      .map((slot) => {
                        const cd = formatCountdown(
                          slot.openedAt
                            ? new Date(
                                new Date(slot.openedAt).getTime() + 24 * 3600 * 1000
                              ).toISOString()
                            : undefined
                        );
                        const isExpired = isQuestSlot24hExpired(slot);
                        const canSelfClaim =
                          !isUserOnProjectTeam(project, currentUser) &&
                          doesQuestSlotAcceptUser(slot, currentUser);
                        const candidates = users.filter(
                          (u) =>
                            u.role === slot.role &&
                            u.status === 'ACTIVE' &&
                            !slot.claimedUserIds.includes(u.id)
                        );
                        const allowDirect = canDirectAssignQuestAfter24h(
                          currentUser,
                          project,
                          slot
                        );
                        const selKey = `${project.id}-${slot.role}`;
                        return (
                          <div
                            key={slot.role}
                            id={`alert-target-quest-${slot.role}`}
                            className={`rounded-lg border p-3 space-y-2 ${
                              cd.isExpired
                                ? 'border-rose-200 bg-rose-50/50'
                                : 'border-slate-200 bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-slate-900">
                                {getRoleLabel(slot.role)}
                              </span>
                              <span
                                className={`font-mono-tabular font-semibold ${
                                  cd.isExpired ? 'text-rose-700' : 'text-amber-700'
                                }`}
                              >
                                {cd.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600">
                              Đã nhận {slot.claimedUserIds.length}/{slot.requiredCount} vị trí
                            </p>
                            {canSelfClaim && onAssignQuestSlotUser && (
                              <button
                                type="button"
                                onClick={() =>
                                  onAssignQuestSlotUser(
                                    project.id,
                                    slot.role,
                                    currentUser.id
                                  )
                                }
                                className="w-full py-1.5 px-3 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Nhận nhiệm vụ ngay
                              </button>
                            )}
                            {allowDirect &&
                              onAssignQuestSlotUser &&
                              candidates.length > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={
                                      slotSelectMap[selKey] ?? candidates[0]?.id ?? ''
                                    }
                                    onChange={(e) =>
                                      setSlotSelectMap((prev) => ({
                                        ...prev,
                                        [selKey]: e.target.value,
                                      }))
                                    }
                                    className="flex-1 px-2 py-1 text-[11px] rounded border border-slate-300 bg-white"
                                  >
                                    {candidates.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onAssignQuestSlotUser(
                                        project.id,
                                        slot.role,
                                        slotSelectMap[selKey] ??
                                          candidates[0]?.id ??
                                          ''
                                      )
                                    }
                                    className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    {isExpired
                                      ? 'Gán chỉ định trực tiếp'
                                      : 'Gán nhân sự ngay (Bỏ qua 24h)'}
                                  </button>
                                </div>
                              )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

            {/* Team & Replacement */}
            <div className="bg-white border border-[#cbd5e1] rounded-2xl p-5 space-y-5 h-fit">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Đội ngũ thực hiện
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono-tabular text-slate-500">
                    {teamUsers.length} nhân sự
                  </span>
                </div>
              </div>

              {canEditTeamBonusShares && (
                <button
                  type="button"
                  onClick={() => setShowBonusShareModal(true)}
                  data-testid="open-bonus-share-editor-overview"
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Điều chỉnh tỷ lệ chia thưởng</span>
                  {(project.bonusShareHistory?.length ?? 0) > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-amber-200/80 text-amber-950 font-mono-tabular text-[10px]">
                      {project.bonusShareHistory?.length}
                    </span>
                  )}
                </button>
              )}

              {/* Công tắc Ủy quyền Kế toán kiêm nhiệm lập PO / Auto-Fallback Status */}
              {(canToggleAcctDelegation || accountantPoDelegation.isDelegated) && (
                <div
                  data-testid="accountant-po-delegation-box"
                  className={`p-3 rounded-lg border text-xs space-y-2 ${
                    accountantPoDelegation.isDelegated
                      ? 'border-sky-200 bg-sky-50/70'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">
                        Ủy quyền Kế toán kiêm nhiệm lập PO
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                        {accountantPoDelegation.isDelegated
                          ? accountantPoDelegation.reasonLabel
                          : 'Bật khi Purchasing nghỉ phép hoặc quá tải để Kế toán lập PO/HĐ/ĐNTT.'}
                      </p>
                    </div>
                    {canToggleAcctDelegation && onToggleAccountantPoDelegation && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(project.allowAccountantPoDelegation)}
                        data-testid="toggle-accountant-po-delegation"
                        onClick={() =>
                          onToggleAccountantPoDelegation(
                            project.id,
                            !project.allowAccountantPoDelegation
                          )
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          project.allowAccountantPoDelegation
                            ? 'bg-sky-600'
                            : 'bg-slate-300'
                        }`}
                        title="Bật/tắt Ủy quyền Kế toán kiêm nhiệm lập PO"
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            project.allowAccountantPoDelegation
                              ? 'translate-x-6'
                              : 'translate-x-1'
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {rebalanceNotice && (
                <div
                  data-testid="bonus-rebalance-banner"
                  className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <Award className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{rebalanceNotice}</span>
                  </div>
                  {canEditTeamBonusShares && (
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRebalanceNotice('')}
                        className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Đã hiểu
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowBonusShareModal(true)}
                        className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Mở bảng điều chỉnh
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Giám đốc dự án (GĐDA)</p>
                  {project.isDirectPM ? (
                    <p className="font-semibold text-amber-700 mt-0.5">
                      Không áp dụng (Giao thẳng PM)
                    </p>
                  ) : directorUser ? (
                    <button
                      type="button"
                      onClick={() => onOpenStaffProfile(directorUser)}
                      className="font-bold text-slate-900 hover:text-amber-700 hover:underline mt-0.5 cursor-pointer"
                    >
                      {directorUser.name}
                    </button>
                  ) : (
                    <p className="text-slate-400 mt-0.5">Chưa có GĐDA nhận</p>
                  )}
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Quản lý dự án (PM chính)</p>
                  {leadPmUser ? (
                    <button
                      type="button"
                      onClick={() => onOpenStaffProfile(leadPmUser)}
                      className="font-bold text-slate-900 hover:text-amber-700 hover:underline mt-0.5 cursor-pointer"
                    >
                      {leadPmUser.name}
                    </button>
                  ) : (
                    <p className="text-slate-400 mt-0.5">Chưa phân công PM</p>
                  )}
                </div>
              </div>

              {canManageTeam && tabStatus !== 'COMPLETED' && (
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-amber-600" />
                    <span>Thay thế nhân sự điều hành</span>
                  </p>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Thay đổi PM phụ trách
                    </label>
                    <select
                      aria-label="Thay đổi PM phụ trách"
                      value={project.leadPmId ?? ''}
                      onChange={(e) => {
                        if (e.target.value)
                          onReplaceTeamRole(project.id, 'PM', e.target.value);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Chọn PM --</option>
                      {activePMs.map((pm) => (
                        <option key={pm.id} value={pm.id}>
                          {pm.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Thay đổi Giám sát công trình
                    </label>
                    <select
                      aria-label="Thay đổi Giám sát công trình"
                      value={currentSupervisor?.id ?? ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          onReplaceTeamRole(
                            project.id,
                            'SITE_SUPERVISOR',
                            e.target.value
                          );
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Chọn Giám sát --</option>
                      {activeSupervisors.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {(canManageTeam || canEditBonusShares) &&
                tabStatus !== 'COMPLETED' &&
                onAddTeamMember &&
                availableUsersToAdd.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <UserPlus className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Bổ sung thành viên vào dự án</span>
                    </p>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Chọn nhân sự bổ sung"
                        data-testid="add-team-member-select"
                        value={selectedAddMemberId || availableUsersToAdd[0]?.id || ''}
                        onChange={(e) => setSelectedAddMemberId(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {availableUsersToAdd.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({getRoleLabel(u.role)})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        data-testid="add-team-member-btn"
                        onClick={() => {
                          const targetId =
                            selectedAddMemberId || availableUsersToAdd[0]?.id || '';
                          if (!targetId) return;
                          const res = onAddTeamMember(project.id, targetId);
                          if (res && res.summary) {
                            setRebalanceNotice(res.summary);
                          }
                          setSelectedAddMemberId('');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        Thêm
                      </button>
                    </div>
                  </div>
                )}

              <div className="pt-3 border-t border-slate-100">
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Thành viên tham gia (bấm tên để xem hồ sơ)
                </p>
                <div className="divide-y divide-slate-100">
                  {teamUsers.map((member) => {
                    const sharePct = sharePercentByUserId.get(member.id);
                    const showShare =
                      !isSupervisor &&
                      !isPurchasingOnly &&
                      typeof sharePct === 'number' &&
                      (isBonusSettled
                        ? canSeeFullTeamBonus || member.id === currentUser.id
                        : currentUser.role === 'SUPER_ADMIN');
                    const showHandoverRemoveBtn =
                      canHandoverMembers &&
                      tabStatus !== 'COMPLETED' &&
                      Boolean(onRemoveAndHandoverMember);
                    const canQuickRemoveFallback =
                      !onRemoveAndHandoverMember &&
                      (canManageTeam || canEditBonusShares) &&
                      tabStatus !== 'COMPLETED' &&
                      Boolean(onRemoveTeamMember) &&
                      member.id !== project.directorId;
                    return (
                      <div
                        key={member.id}
                        data-testid={`team-member-row-${member.id}`}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenStaffProfile(member)}
                            className="font-semibold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer truncate block max-w-full"
                          >
                            {member.name}
                          </button>
                          <span className="text-[11px] text-slate-500">
                            {getRoleLabel(member.role)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {showShare && (
                            <span
                              title="Tỷ lệ chia quỹ thưởng dự kiến"
                              data-testid={`member-share-badge-${member.id}`}
                              className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-mono-tabular text-[11px] font-bold"
                            >
                              {sharePct}%
                            </span>
                          )}
                          {showHandoverRemoveBtn && (
                            <button
                              type="button"
                              title={`Loại bỏ / Bàn giao nhiệm vụ của ${member.name}`}
                              aria-label={`Loại bỏ / Bàn giao ${member.name}`}
                              data-testid={`open-handover-removal-${member.id}`}
                              onClick={() => setHandoverTargetMember(member)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                            >
                              <UserMinus className="w-3 h-3 shrink-0" />
                              <span>Loại bỏ / Bàn giao</span>
                            </button>
                          )}
                          {canQuickRemoveFallback && (
                            <button
                              type="button"
                              title={`Gỡ ${member.name} khỏi dự án`}
                              aria-label={`Gỡ ${member.name} khỏi dự án`}
                              data-testid={`remove-team-member-${member.id}`}
                              onClick={() => {
                                const res = onRemoveTeamMember?.(project.id, member.id);
                                if (res && res.summary) {
                                  setRebalanceNotice(res.summary);
                                }
                              }}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {(project.memberHandovers?.length ?? 0) > 0 && (
                <div
                  data-testid="departed-members-section"
                  className="pt-3 border-t border-slate-100 space-y-2"
                >
                  <p className="text-xs font-semibold text-slate-700">
                    Nhân sự đã rời dự án / Bàn giao ({project.memberHandovers!.length})
                  </p>
                  <div className="space-y-2">
                    {project.memberHandovers!.map((h) => {
                      const nextDecision: DepartedBonusDecision =
                        h.decision === 'KEEP_BY_PROGRESS' ? 'ZERO_OUT' : 'KEEP_BY_PROGRESS';
                      return (
                        <div
                          key={h.id}
                          data-testid={`departed-member-card-${h.id}`}
                          className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">
                                {h.outgoingUserName}{' '}
                                <span className="font-normal text-slate-500">
                                  → {h.replacementUserName}
                                </span>
                              </p>
                              <p className="text-slate-500">
                                {h.reasonDetail} · Mốc {h.projectProgressAtRemoval}% tiến độ
                              </p>
                            </div>
                            {canSeeFullTeamBonus && (
                              <span
                                className={`font-mono-tabular font-bold shrink-0 ${
                                  h.decision === 'KEEP_BY_PROGRESS'
                                    ? 'text-amber-800'
                                    : 'text-slate-500'
                                }`}
                              >
                                {isBonusSettled || currentUser.role === 'SUPER_ADMIN'
                                  ? h.decision === 'KEEP_BY_PROGRESS'
                                    ? formatVND(h.lockedBonusAmount)
                                    : '0 ₫'
                                  : h.decision === 'KEEP_BY_PROGRESS'
                                  ? '🔒 Đang khóa'
                                  : '0 ₫'}
                              </span>
                            )}
                          </div>
                          {h.handoverNote && (
                            <p className="text-slate-600 italic">Ghi chú: {h.handoverNote}</p>
                          )}
                          {canHandoverMembers && onUpdateDepartedBonusDecision && (
                            <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-200/70">
                              <span className="text-slate-500">
                                {h.decision === 'KEEP_BY_PROGRESS'
                                  ? 'Phương án A · Giữ theo tiến độ'
                                  : 'Phương án B · Không tính thưởng'}
                              </span>
                              <button
                                type="button"
                                data-testid={`overview-toggle-departed-${h.id}`}
                                onClick={() => {
                                  const res = onUpdateDepartedBonusDecision(
                                    project.id,
                                    h.id,
                                    nextDecision
                                  );
                                  if (res && res.summary) {
                                    setRebalanceNotice(res.summary);
                                  }
                                }}
                                className="font-semibold text-amber-800 hover:text-amber-950 underline cursor-pointer whitespace-nowrap"
                              >
                                {h.decision === 'KEEP_BY_PROGRESS'
                                  ? 'Đổi về 0 ₫'
                                  : isBonusSettled || currentUser.role === 'SUPER_ADMIN'
                                  ? `Giữ ${formatVND(h.proratedBonusAmount)}`
                                  : `Giữ theo mốc ${h.projectProgressAtRemoval}%`}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
                </div>
              )}

          {overviewSection === 'financials' &&
            !isPartner &&
            !isBonusSettled &&
            !isSupervisor &&
            !isPurchasingOnly &&
            currentUser.role !== 'SUPER_ADMIN' && (
              <div
                data-testid="overview-bonus-locked-banner"
                className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-center gap-2.5 text-xs text-amber-950"
              >
                <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                <p className="font-bold">{PROJECT_BONUS_LOCKED_NOTICE}</p>
              </div>
            )}

          {overviewSection === 'financials' && canSeeTransparencyPool && (
            <div className="space-y-4">
              <BonusPoolTransparencyCard
                project={project}
                users={users}
                allowPreview={isDirectorPreview}
                testId={`overview-transparency-${project.id}`}
              />

              {isDirectorPreview && (
                <div
                  data-testid={`overview-director-provisional-team-${project.id}`}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs shadow-xs"
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      Quỹ thưởng tạm tính theo nhân sự (Chế độ Giám đốc · Nhân viên đang khóa)
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowBonusPopup(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer"
                      >
                        <Wallet className="w-3 h-3" />
                        <span>Chiết tính dòng tiền &amp; phạt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowClosureModal(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                      >
                        <Lock className="w-3 h-3" />
                        <span>🔒 Đóng &amp; Chốt Quyết Toán</span>
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] text-slate-600 font-semibold">
                          <th className="py-2 px-3">Nhân sự</th>
                          <th className="py-2 px-3">Vai trò</th>
                          <th className="py-2 px-3 text-right">Tỷ lệ (%)</th>
                          <th className="py-2 px-3 text-right">Thưởng gốc</th>
                          <th className="py-2 px-3 text-right">Phạt</th>
                          <th className="py-2 px-3 text-right">Dự kiến Net (VNĐ)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bonusSummary.rows.map((r) => {
                          const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                          return (
                            <tr key={r.slotKey} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3 font-semibold text-slate-900">{r.userName}</td>
                              <td className="py-2 px-3 text-slate-600">{r.roleLabel}</td>
                              <td className="py-2 px-3 text-right font-mono-tabular font-bold">
                                {r.isDeparted
                                  ? r.departedDecision === 'KEEP_BY_PROGRESS'
                                    ? `Chốt ${r.departedProgressPercent ?? 0}%`
                                    : '0%'
                                  : `${r.sharePercentOfPool}%`}
                              </td>
                              <td className="py-2 px-3 text-right font-mono-tabular">
                                {formatVND(r.grossBonus)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono-tabular text-rose-700">
                                {pen > 0 ? `-${formatVND(pen)}` : '0 ₫'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono-tabular font-bold text-amber-800">
                                {formatVND(r.netBonus)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {!canSeeFullTeamBonus &&
                isProjectMemberOrDeparted &&
                !isSupervisor &&
                !isPurchasingOnly && (
                  <div
                    data-testid={`overview-personal-bonus-${project.id}`}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs"
                  >
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between font-semibold text-slate-800">
                      <span>Phần thưởng cá nhân của bạn: {personalBonus.roleLabel}</span>
                      <span className="font-mono-tabular">
                        Tỷ lệ hưởng quỹ: {personalBonus.sharePercentOfPool}%
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4">
                      <div>
                        <p className="text-[11px] text-slate-500">Thưởng gốc + Vượt chuẩn</p>
                        <p className="font-mono-tabular font-bold text-slate-900 mt-0.5">
                          {formatVND(personalBonus.baseBonus + personalBonus.excessBonus)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Khấu trừ phạt</p>
                        <p className="font-mono-tabular font-bold text-slate-700 mt-0.5">
                          -{formatVND(
                            personalBonus.schedulePenalty +
                              personalBonus.budgetPenalty +
                              personalBonus.settlementPenalty
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">
                          Thuế TNCN ({personalBonus.tncnRate}%)
                        </p>
                        <p className="font-mono-tabular font-bold text-slate-700 mt-0.5">
                          -{formatVND(personalBonus.tncnAmount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-amber-800 font-semibold">
                          Thực nhận (Net)
                        </p>
                        <p className="font-mono-tabular font-extrabold text-base text-amber-900 mt-0.5">
                          {formatVND(personalBonus.netBonus)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
            </div>
          )}

          {overviewSection === 'financials' &&
            isBonusSettled &&
            canSeeFullTeamBonus &&
            resolvedBonusSettlement && (
            <div
              id="alert-target-bonus-payout"
              className={
                bonusPayoutMyActionReason
                  ? 'rounded-xl border border-rose-200 bg-rose-50/40 p-2 space-y-2'
                  : undefined
              }
            >
              {bonusPayoutMyActionReason && (
                <div className="px-2 pt-1">
                  <span
                    data-testid="overview-bonus-my-action-badge"
                    className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-2 py-0.5 text-[11px] font-extrabold text-rose-900"
                  >
                    🔴 Việc của bạn: {bonusPayoutMyActionReason}
                  </span>
                </div>
              )}
              <BonusSettlementPayoutCard
                project={project}
                settlement={resolvedBonusSettlement}
                currentUser={currentUser}
                companyLogoUrl={companyLogoUrl}
                compact
                onConfirmPaid={onConfirmBonusPaid}
                onRecalculateSettlement={onRecalculateBonusSettlement}
                onUpdateMemberBank={onUpdateBonusMemberBank}
                onUpdateMemberTncn={onUpdateBonusMemberTncn}
                onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
              />
            </div>
          )}

          {/* PHẦN 1: QUẢN LÝ TÀI KHOẢN KHÁCH HÀNG & ĐỐI TÁC DỰ ÁN (SUPER_ADMIN, GĐDA & Người tạo) */}
          {overviewSection === 'team' && (
            <ProjectPartnersPanel
              project={project}
              currentUser={currentUser}
              users={users}
              onCreatePartnerAccount={onCreatePartnerAccount}
              onUpdatePartnerAccessStage={onUpdatePartnerAccessStage}
              onResetPartnerPin={onResetPartnerPin}
              onDeletePartnerAccount={onDeletePartnerAccount}
              onToggleAllowClientDefectTab={onToggleAllowClientDefectTab}
            />
          )}
        </div>
      )}

      {/* TAB 2: PURCHASE ORDERS & LINKED CONTRACTS (Tuyệt đối ẩn với Khách hàng / Đối tác) */}
      {!isPartner && activeTab === 'purchaseOrders' && (
        <ProjectPurchaseOrdersTab
          project={project}
          allProjects={allProjects ?? [project]}
          currentUser={currentUser}
          users={users}
          partnerDirectory={partnerDirectory}
          companyLogoUrl={companyLogoUrl}
          initialPrefillContractor={pendingContractorForPo}
          initialFocusPoId={focusPoId}
          initialFocusPaymentRequestId={focusPaymentRequestId}
          deepLinkRequest={
            activeDeepLink?.projectId === project.id &&
            activeDeepLink.targetTab === 'purchaseOrders'
              ? activeDeepLink
              : null
          }
          onConsumeDeepLink={handleClearAnyDeepLink}
          onClearExternalTriggers={() => {
            setPendingContractorForPo(null);
            setFocusPoId(null);
            setFocusPaymentRequestId(null);
            onClearPoDeepLink?.();
          }}
          onUpsertPurchaseOrder={onUpsertPurchaseOrder}
          onConvertPrToPo={onConvertPrToPo}
          onQuickCreatePoFromFieldProposal={onQuickCreatePoFromFieldProposal}
          onRequestPoMissingInfo={onRequestPoMissingInfo}
          onSubmitPoSupplement={onSubmitPoSupplement}
          onCompletePurchaseOrder={onCompletePurchaseOrder}
          onApprovePurchaseOrderTier={onApprovePurchaseOrderTier}
          onDeletePurchaseOrder={onDeletePurchaseOrder}
          onCancelFieldProposal={onCancelFieldProposal}
          onCancelPurchaseOrder={onCancelPurchaseOrder}
          onCancelContractor={onCancelContractor}
          onHardDeleteCancelledItem={onHardDeleteCancelledItem}
          onAdjustPurchaseOrder={onAdjustPurchaseOrder}
          onRequestPurchasingAudit={onRequestPurchasingAudit}
          onConfirmPoAuditValid={onConfirmPoAuditValid}
          onCancelDuplicatePoAudit={onCancelDuplicatePoAudit}
          onDirectCancelDuplicatePo={onDirectCancelDuplicatePo}
          onMergeDuplicatePoAsInlineAddendum={onMergeDuplicatePoAsInlineAddendum}
          onMarkDuplicatePosIndependent={onMarkDuplicatePosIndependent}
          onUpsertInlineAddendum={onUpsertInlineAddendum}
          onSubmitInlineAddendumForDirector={onSubmitInlineAddendumForDirector}
          onApproveInlineAddendumByDirector={onApproveInlineAddendumByDirector}
          onCancelInlineAddendum={onCancelInlineAddendum}
          onSuperAdminDeleteDuplicatePo={onSuperAdminDeleteDuplicatePo}
          onMarkPoInstallmentPaid={onMarkPoInstallmentPaid}
          onUpdateLinkedContract={onUpdateLinkedContract}
          onCompleteLinkedContract={onCompleteLinkedContract}
          onSkipLinkedContract={onSkipLinkedContract}
          onAccountantApproveContractPrint={onAccountantApproveContractPrint}
          onAccountantReturnContract={onAccountantReturnContract}
          onCreateAdHocPaymentRequest={onCreateAdHocPaymentRequest}
          onUpsertPaymentRequest={onUpsertPaymentRequest}
          onCompletePaymentRequest={onCompletePaymentRequest}
          onAccountantApprovePaymentRequestPrint={onAccountantApprovePaymentRequestPrint}
          onApprovePaymentRequestTier={onApprovePaymentRequestTier}
          onAccountantReturnPaymentRequest={onAccountantReturnPaymentRequest}
          onConfirmPaymentRequestPaid={onConfirmPaymentRequestPaid}
          onCreateFieldPoProposal={onCreateFieldPoProposal}
          onRejectFieldPoProposal={onRejectFieldPoProposal}
          onReviewFieldPoProposalAdvance={onReviewFieldPoProposalAdvance}
          onReviewFieldPoProposalByPm={onReviewFieldPoProposalByPm}
          onRequestFieldPoProposalSupplement={onRequestFieldPoProposalSupplement}
          onResubmitFieldPoProposal={onResubmitFieldPoProposal}
          onCreateThreeFlowExpense={onCreateThreeFlowExpense}
          onLeaderReviewOtherExpense={onLeaderReviewOtherExpense}
          onAccountantCheckTh3Docs={onAccountantCheckTh3Docs}
          onResubmitTh3Docs={onResubmitTh3Docs}
          onDirectorReviewTh3Dntt={onDirectorReviewTh3Dntt}
          onSaveOtherExpenseDntt={onSaveOtherExpenseDntt}
          onFinalizeOtherExpense={onFinalizeOtherExpense}
          onJumpToExpensesTab={() => navigateToDetailTab('expenses')}
        />
      )}

      {/* STAGE 2 SUB-TAB: HỒ SƠ THANH TOÁN CĐT (CHECKLIST + CẢNH BÁO 5 NGÀY + AI ĐỐI CHIẾU + GIAO VIỆC) */}
      {!isPartner && activeStage === 'stage2_exec' && stage2ShowForms && onSaveContractManagement && (
        <StageDocumentFormsPanel
          phase="STAGE_2"
          project={project}
          currentUser={currentUser}
          users={users}
          onSaveContractManagement={onSaveContractManagement}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onNotifyFormAssigned={onNotifyFormAssigned}
        />
      )}

      {/* STAGE 2 SUB-TAB 3: DÒNG TIỀN CĐT & PHỤ LỤC HỢP ĐỒNG */}
      {!isPartner &&
        activeStage === 'stage2_exec' &&
        stage2ShowClientCashflow &&
        !stage2ShowForms &&
        canSeeClientPaymentBlock && (
          <div className="space-y-4" data-testid="stage2-client-cashflow-panel">
            {payment70.isUrgentOpen && (
              <div
                id="alert-target-payment70"
                className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                  payment70MyActionReason
                    ? 'border-rose-200 bg-rose-50/40'
                    : 'border-[#cbd5e1] bg-white'
                }`}
              >
                <div className={`text-xs ${payment70MyActionReason ? 'text-rose-900' : 'text-slate-800'}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold">
                      Hồ sơ Thanh toán 70% ({formatVND(payment70.payment70ValueVnd)})
                    </p>
                    {payment70MyActionReason && (
                      <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                        🔴 Việc của bạn: {payment70MyActionReason}
                      </span>
                    )}
                  </div>
                  <p className={`mt-0.5 ${payment70MyActionReason ? 'text-rose-800' : 'text-slate-600'}`}>
                    {payment70.triggerReasons.join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {currentUser.role === 'ACCOUNTANT' &&
                    payment70.status === 'ALERT_OPEN' &&
                    onAccountantConfirmPayment70 && (
                      <button
                        type="button"
                        onClick={() => void onAccountantConfirmPayment70(project.id)}
                        className="px-3.5 py-2 rounded-xl hud-btn-blue3d text-xs font-bold cursor-pointer"
                      >
                        Xác nhận xong hồ sơ 70%
                      </button>
                    )}
                  {currentUser.role === 'SUPER_ADMIN' &&
                    payment70.status === 'ACCOUNTANT_CONFIRMED' &&
                    onDirectorClosePayment70 && (
                      <button
                        type="button"
                        onClick={() => void onDirectorClosePayment70(project.id)}
                        className="px-3.5 py-2 rounded-xl hud-btn-emerald text-xs font-bold cursor-pointer"
                      >
                        Giám đốc xác nhận
                      </button>
                    )}
                </div>
              </div>
            )}

            <ClientPaymentTrackingPanel
              project={project}
              currentUser={currentUser}
              collapsible={false}
              defaultCollapsed={false}
              onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
              onConfirmClientPaymentStage={onConfirmClientPaymentStage}
              onRevokeClientPaymentStage={onRevokeClientPaymentStage}
              onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
            />
          </div>
        )}

      {/* TAB 3: EXPENSES & FORM KT-02 (Tuyệt đối ẩn với Khách hàng / Đối tác) */}
      {!isPartner && !stage2ShowClientCashflow && !stage2ShowForms && activeTab === 'expenses' && (
        <ProjectExpensesTab
          project={project}
          allProjects={allProjects ?? [project]}
          currentUser={currentUser}
          users={users}
          companyLogoUrl={companyLogoUrl}
          deepLinkEntityId={
            activeDeepLink?.projectId === project.id &&
            activeDeepLink.targetTab === 'expenses'
              ? activeDeepLink.targetEntityId ?? null
              : null
          }
          deepLinkNonce={
            activeDeepLink?.projectId === project.id &&
            activeDeepLink.targetTab === 'expenses'
              ? activeDeepLink.nonce
              : undefined
          }
          onConsumeDeepLink={handleClearAnyDeepLink}
          onAddExpense={onAddExpense}
          onApproveExpense={onApproveExpense}
          onRejectExpense={onRejectExpense}
          onUpdateTaxRates={onUpdateTaxRates}
          onAddVariation={onAddVariation}
          onAccountantConfirmPayment70={onAccountantConfirmPayment70}
          onDirectorClosePayment70={onDirectorClosePayment70}
          onSaveContractors={onSaveContractors}
          onSendContractorsToAccountant={onSendContractorsToAccountant}
          onAccountantConfirmContractor={onAccountantConfirmContractor}
          onToggleAllowPmSubcontractors={onToggleAllowPmSubcontractors}
          onKt02FieldRequest={onKt02FieldRequest}
          onKt02AccountantUpsert={onKt02AccountantUpsert}
          onKt02AccountantDelete={onKt02AccountantDelete}
          onKt02AddInstallment={onKt02AddInstallment}
          onKt02RemoveInstallment={onKt02RemoveInstallment}
          onKt02SubmitForApproval={onKt02SubmitForApproval}
          onKt02SettleEntry={onKt02SettleEntry}
          onKt02LeaderApprove={onKt02LeaderApprove}
          onSoftDeleteKt02Entry={onSoftDeleteKt02Entry}
          onTransferKt02Entry={onTransferKt02Entry}
          onSoftDeleteOtherExpense={onSoftDeleteOtherExpense}
          onTransferOtherExpense={onTransferOtherExpense}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onConfirmClientPaymentStage={onConfirmClientPaymentStage}
          onRevokeClientPaymentStage={onRevokeClientPaymentStage}
          onCreateSiteAdvance={onCreateSiteAdvance}
          onReviewSiteAdvance={onReviewSiteAdvance}
          onDisburseSiteAdvance={onDisburseSiteAdvance}
          onSubmitSiteAdvanceSettlement={onSubmitSiteAdvanceSettlement}
          onReconcileSiteAdvance={onReconcileSiteAdvance}
          onCreateFieldPoProposal={onCreateFieldPoProposal}
          onReviewFieldPoProposalAdvance={onReviewFieldPoProposalAdvance}
          onCreateThreeFlowExpense={onCreateThreeFlowExpense}
          onLeaderReviewOtherExpense={onLeaderReviewOtherExpense}
          onAccountantCheckTh3Docs={onAccountantCheckTh3Docs}
          onResubmitTh3Docs={onResubmitTh3Docs}
          onDirectorReviewTh3Dntt={onDirectorReviewTh3Dntt}
          onSaveOtherExpenseDntt={onSaveOtherExpenseDntt}
          onFinalizeOtherExpense={onFinalizeOtherExpense}
          onCreateAdHocPaymentRequest={onCreateAdHocPaymentRequest}
          onUpsertPaymentRequest={onUpsertPaymentRequest}
          onCompletePaymentRequest={onCompletePaymentRequest}
          onAccountantApprovePaymentRequestPrint={onAccountantApprovePaymentRequestPrint}
          onApprovePaymentRequestTier={onApprovePaymentRequestTier}
          onAccountantReturnPaymentRequest={onAccountantReturnPaymentRequest}
          onConfirmPaymentRequestPaid={onConfirmPaymentRequestPaid}
          onImportKt02Excel={onImportKt02Excel}
          onRequestPurchasingAudit={onRequestPurchasingAudit}
          onDirectCancelDuplicatePo={onDirectCancelDuplicatePo}
          onMergeDuplicatePoAsInlineAddendum={onMergeDuplicatePoAsInlineAddendum}
          onMarkDuplicatePosIndependent={onMarkDuplicatePosIndependent}
          onJumpToWarrantyTab={() => navigateToDetailTab('warranty')}
          onOpenPoWorkspace={(opts) => {
            const foundPo = (project.purchaseOrders ?? []).find((p) => p.id === opts.poId);
            setExpenseWorkspaceTarget({
              sessionId: Date.now(),
              poId: opts.poId,
              initialTab:
                opts.initialTab ??
                resolveSmartInitialWorkspaceTab(foundPo, project.paymentRequests ?? []),
              installmentId: opts.installmentId ?? null,
            });
          }}
          onJumpToPurchaseOrdersTab={(target) => {
            if (typeof target === 'string') {
              setFocusPoId(target);
            } else if (target) {
              if (target.poId) setFocusPoId(target.poId);
              if (target.paymentRequestId) {
                setFocusPaymentRequestId(target.paymentRequestId);
              }
              if (target.contractorId) {
                const ctr = (project.contractors ?? []).find(
                  (c) => c.id === target.contractorId
                );
                if (ctr) setPendingContractorForPo(ctr);
              }
            }
            navigateToDetailTab('purchaseOrders');
          }}
        />
      )}

      {/* TAB 3: MATERIALS & SAMPLE APPROVAL */}
      {activeTab === 'materials' &&
        (isExternalClient ? (
          <ClientMaterialsA3View
            project={project}
            currentUser={currentUser}
            companyLogoUrl={companyLogoUrl}
            onUpdateMaterialApproval={onUpdateMaterialApproval}
            onUpdateSampleStatus={onUpdateSampleStatus}
          />
        ) : (
          <ProjectMaterialsTab
            project={project}
            currentUser={currentUser}
            companyLogoUrl={companyLogoUrl}
            warehouseItems={warehouseItems}
            projectRequisitions={projectRequisitions}
            deepLinkEntityId={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'materials'
                ? activeDeepLink.targetEntityId ?? null
                : null
            }
            deepLinkNonce={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'materials'
                ? activeDeepLink.nonce
                : undefined
            }
            onConsumeDeepLink={handleClearAnyDeepLink}
            onAddMaterial={onAddMaterial}
            onUpdateMaterial={onUpdateMaterial}
            onUpdateMaterialApproval={onUpdateMaterialApproval}
            onUpdateMaterialStatus={onUpdateMaterialStatus}
            onAddSample={onAddSample}
            onUpdateSampleStatus={onUpdateSampleStatus}
            onCreateRequisition={onCreateRequisition}
            onApproveRequisition={onApproveRequisition}
            onRejectRequisition={onRejectRequisition}
          />
        ))}

      {/* TAB 4: SCHEDULE */}
      {activeTab === 'schedule' &&
        (isExternalClient ? (
          <ClientScheduleA3View
            project={project}
            users={users}
            companyLogoUrl={companyLogoUrl}
          />
        ) : (
          <ProjectScheduleTab
            project={project}
            currentUser={currentUser}
            users={users}
            companyLogoUrl={companyLogoUrl}
            deepLinkDailyReportId={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'schedule' &&
              activeDeepLink.actionKind === 'OPEN_DAILY_REPORT_PDF'
                ? activeDeepLink.targetEntityId ?? null
                : null
            }
            deepLinkTaskId={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'schedule' &&
              activeDeepLink.actionKind !== 'OPEN_DAILY_REPORT_PDF'
                ? activeDeepLink.targetEntityId ?? null
                : null
            }
            deepLinkNonce={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'schedule'
                ? activeDeepLink.nonce
                : undefined
            }
            onConsumeDeepLink={handleClearAnyDeepLink}
            onReplaceScheduleTasks={onReplaceScheduleTasks}
            onUpdateTaskActualProgress={onUpdateTaskActualProgress}
            onUpdateTaskDates={onUpdateTaskDates}
            onAddDailyReport={onAddDailyReport}
          />
        ))}

      {/* CLIENT PORTAL DEDICATED TAB: DAILY REPORTS (A4 PORTRAIT FIT-TO-PAGE) */}
      {activeTab === 'dailyReports' && isExternalClient && (
        <ClientDailyReportA4View
          project={project}
          users={users}
          companyLogoUrl={companyLogoUrl}
        />
      )}

      {/* TAB 5: HANDOVER, ACCEPTANCE & BONUS DISTRIBUTION (or Conditional Client Defect Review) */}
      {activeTab === 'handover' &&
        (isExternalClient ? (
          partnerVisibleTabs?.includes('handover') ? (
            <DefectListSection
              project={project}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              deepLinkDefectId={
                activeDeepLink?.projectId === project.id &&
                activeDeepLink.targetTab === 'handover' &&
                activeDeepLink.actionKind === 'OPEN_DEFECT'
                  ? activeDeepLink.targetEntityId ?? null
                  : null
              }
              deepLinkNonce={
                activeDeepLink?.projectId === project.id &&
                activeDeepLink.targetTab === 'handover'
                  ? activeDeepLink.nonce
                  : undefined
              }
              onConsumeDeepLink={handleClearAnyDeepLink}
              onCreateDefect={onCreateDefect}
              onReviewDefect={onReviewDefect}
            />
          ) : null
        ) : (
          <ProjectHandoverTab
            project={project}
            currentUser={currentUser}
            users={users}
            companyLogoUrl={companyLogoUrl}
            deepLinkEntityId={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'handover'
                ? activeDeepLink.targetEntityId ?? null
                : null
            }
            deepLinkActionKind={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'handover'
                ? activeDeepLink.actionKind
                : undefined
            }
            deepLinkNonce={
              activeDeepLink?.projectId === project.id &&
              activeDeepLink.targetTab === 'handover'
                ? activeDeepLink.nonce
                : undefined
            }
            onConsumeDeepLink={handleClearAnyDeepLink}
            acceptanceRecords={acceptanceRecords}
            canManageTeam={canManageTeam}
            tabStatus={tabStatus}
            onCompleteProjectHandover={onCompleteProjectHandover}
            onOpenProjectClosureModal={() => setShowClosureModal(true)}
            onUpdateSettlementDates={onUpdateSettlementDates}
            onAddAcceptanceRecord={onAddAcceptanceRecord}
            onUpdateAcceptanceRecord={onUpdateAcceptanceRecord}
            onAddWarrantyIncident={onAddWarrantyIncident}
            onToggleWarrantyStatus={onToggleWarrantyStatus}
            onOpenBonusPopup={() => setShowBonusPopup(true)}
            onDirectAdjustPenalty={onDirectAdjustPenalty}
            onProposePenaltyAdjustment={onProposePenaltyAdjustment}
            onReviewPenaltyProposal={onReviewPenaltyProposal}
            canEditBonusShares={canEditTeamBonusShares}
            onOpenBonusShareEditor={() => setShowBonusShareModal(true)}
            onConfirmBonusPaid={onConfirmBonusPaid}
            onRecalculateBonusSettlement={onRecalculateBonusSettlement}
            onUpdateBonusMemberBank={onUpdateBonusMemberBank}
            onUpdateBonusMemberTncn={onUpdateBonusMemberTncn}
            onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
            onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
            onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
            onOpenWarrantyTab={() => navigateToDetailTab('warranty')}
            focusSection={
              stage3SubTab === 'handover_settlement'
                ? 'SETTLEMENT'
                : stage3SubTab === 'handover_profit'
                ? 'PROFIT_BONUS'
                : 'ACCEPTANCE_DEFECT'
            }
            onJumpToClientCashflow={
              canSeeClientPaymentBlock
                ? () => navigateToDetailTab('expenses', { clientCashflow: true })
                : undefined
            }
            onJumpToExpensesTab={() => navigateToDetailTab('expenses')}
            canEditDepartedBonus={canHandoverMembers}
            onUpdateDepartedBonusDecision={(pid, handoverRecordId, decision, note) => {
              const res = onUpdateDepartedBonusDecision?.(
                pid,
                handoverRecordId,
                decision,
                note
              );
              if (res && res.summary) {
                setRebalanceNotice(res.summary);
              }
              return res;
            }}
            onCreateDefect={onCreateDefect}
            onMarkDefectFixed={onMarkDefectFixed}
            onReviewDefect={onReviewDefect}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        ))}

      {/* TAB 6: PROJECT WARRANTY & RETENTION RECOVERY */}
      {activeTab === 'warranty' && (
        <ProjectWarrantyTab
          project={project}
          currentUser={currentUser}
          users={users}
          deepLinkIncidentId={
            activeDeepLink?.projectId === project.id &&
            activeDeepLink.targetTab === 'warranty'
              ? activeDeepLink.targetEntityId ?? null
              : null
          }
          deepLinkNonce={
            activeDeepLink?.projectId === project.id &&
            activeDeepLink.targetTab === 'warranty'
              ? activeDeepLink.nonce
              : undefined
          }
          onConsumeDeepLink={handleClearAnyDeepLink}
          onToggleAllowPmWarranty={onToggleAllowPmWarranty}
          onCreateWarrantyIncident={(pid, payload) =>
            onCreateWarrantyIncident
              ? onCreateWarrantyIncident(pid, payload)
              : { ok: false, error: 'Chức năng tạo phiếu bảo hành chưa sẵn sàng.' }
          }
          onCompleteWarrantyIncident={(pid, incidentId, payload) =>
            onCompleteWarrantyIncident
              ? onCompleteWarrantyIncident(pid, incidentId, payload)
              : { ok: false, error: 'Chức năng hoàn tất bảo hành chưa sẵn sàng.' }
          }
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
          onUpdateHandoverDate={onUpdateHandoverDate}
          onClientConfirmWarrantyIncident={onClientConfirmWarrantyIncident}
        />
      )}
              </div>
            </section>
          )}
        </div>

        {/* CLIENT PORTAL INLINE DOCK */}
        {isPartner && (
          <aside
            aria-label="Thanh công cụ chức năng dự án"
            className="no-print w-full lg:w-[88px] shrink-0 lg:sticky lg:top-4 flex lg:flex-col items-stretch lg:items-center gap-2.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0"
          >
            {dockTabs.map((t) => {
              const Icon = t.icon;
              const pendingCount = (tabPendingCounts as Record<string, number>)[t.id] ?? 0;
              const isActive = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`workspace-tab-${t.id}`}
                  onClick={() => setActiveTab(t.id)}
                  className={`relative w-[78px] shrink-0 rounded-2xl px-2 py-2.5 flex flex-col items-center justify-center gap-1 cursor-pointer ${
                    isActive ? 'hud-dock-tile-active' : 'hud-dock-tile'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="text-[10px] font-extrabold leading-tight text-center line-clamp-2">
                    {t.shortLabel}
                  </span>
                  {pendingCount > 0 && (
                    <span
                      data-testid={`workspace-tab-badge-${t.id}`}
                      className="absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm"
                    >
                      {pendingCount > 99 ? '99+' : pendingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </aside>
        )}
      </div>

      {/* INTERNAL STAFF: LEFT CONTEXTUAL SUB-TABS (Hidden on Tổng quan, Auto-Open for Stages 01/02/03) */}
      {!isPartner && leftContextualSubTabs.length > 0 && (
        <aside
          aria-label="Tab chi tiết theo giai đoạn"
          data-testid="hud-left-contextual-subtabs"
          className="no-print fixed left-3 top-1/2 -translate-y-1/2 z-30 hidden md:flex flex-col gap-1.5 w-48 rounded-2xl bg-white/95 backdrop-blur-md border-2 border-[#cbd5e1] shadow-xl p-2"
        >
          <div className="px-2 py-1 border-b border-slate-200 mb-0.5">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#3b4b72] truncate">
              {activeStageHeading}
            </p>
          </div>
          {leftContextualSubTabs.map((sub) => {
            const SubIcon = sub.icon;
            return (
              <button
                key={sub.id}
                type="button"
                data-testid={`left-subtab-${sub.id}`}
                onClick={sub.onSelect}
                className={`relative w-full text-left px-2.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-xs font-extrabold cursor-pointer transition-all ${
                  sub.active
                    ? 'bg-gradient-to-r from-[#2563eb] to-[#3b82f6] text-white shadow-md'
                    : 'bg-[#f8fafc] hover:bg-blue-50/80 text-slate-700 border border-slate-200/80'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <SubIcon
                    className={`w-4 h-4 shrink-0 ${
                      sub.active ? 'text-white' : 'text-[#3b4b72]'
                    }`}
                  />
                  <span className="truncate">{sub.label}</span>
                </span>
                {sub.badge > 0 && (
                  <span
                    data-testid={`left-subtab-badge-${sub.id}`}
                    className="shrink-0 min-w-[20px] h-[20px] px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-sm"
                  >
                    {sub.badge > 99 ? '99+' : sub.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>
      )}

      {/* INTERNAL STAFF: FIXED RIGHT FLOATING 3-STAGE DOCK */}
      {!isPartner && (
        <>
          <aside
            aria-label="3 giai đoạn vòng đời dự án"
            data-testid="hud-right-stage-dock"
            className="no-print fixed right-3 top-1/2 -translate-y-1/2 z-40 hidden md:flex flex-col items-center gap-2.5 py-1 pr-0.5"
          >
            {rightStageDockItems.map((st) => {
              const Icon = st.icon;
              const isActive = activeStage === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  data-testid={`workspace-stage-${st.id}`}
                  onClick={() => navigateToStage(st.id)}
                  className={`relative w-[76px] h-[68px] shrink-0 rounded-2xl border-2 px-1 py-1.5 flex flex-col items-center justify-center gap-1 cursor-pointer transition-all shadow-lg ${
                    isActive
                      ? 'bg-gradient-to-b from-amber-400 to-amber-600 border-amber-200 text-white scale-[1.04]'
                      : 'bg-gradient-to-b from-blue-400 to-blue-600 hover:from-blue-400 hover:to-blue-500 border-blue-200 text-white active:scale-95'
                  }`}
                >
                  {st.stageCode && (
                    <span className="text-[9px] font-mono-tabular font-black opacity-85 leading-none">
                      {st.stageCode}
                    </span>
                  )}
                  <Icon className="w-5 h-5 shrink-0 drop-shadow-xs" />
                  <span className="text-[10.5px] font-extrabold leading-tight text-center whitespace-nowrap px-0.5 drop-shadow-xs">
                    {st.shortLabel}
                  </span>
                  {st.badge > 0 && (
                    <span
                      data-testid={`workspace-stage-badge-${st.id}`}
                      className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-extrabold flex items-center justify-center font-mono-tabular shadow-md"
                    >
                      {st.badge > 99 ? '99+' : st.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </aside>

          {/* Mobile 3-Stage Dock Strip */}
          <div className="no-print md:hidden fixed bottom-[72px] inset-x-3 z-30 flex items-center justify-center gap-2 overflow-x-auto no-scrollbar py-1">
            {rightStageDockItems.map((st) => {
              const Icon = st.icon;
              const isActive = activeStage === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => navigateToStage(st.id)}
                  className={`relative shrink-0 h-11 px-3 rounded-2xl border-2 flex items-center gap-1.5 cursor-pointer shadow-lg text-white text-[11px] font-extrabold ${
                    isActive
                      ? 'bg-gradient-to-b from-amber-400 to-amber-600 border-amber-200'
                      : 'bg-gradient-to-b from-blue-400 to-blue-600 border-blue-200'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">
                    {st.stageCode ? `${st.stageCode}. ${st.shortLabel}` : st.shortLabel}
                  </span>
                  {st.badge > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 border border-white text-white text-[9px] font-extrabold flex items-center justify-center font-mono-tabular">
                      {st.badge > 99 ? '99+' : st.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* BOTTOM ACTION BAR (Internal Staff Only — Fixed Bottom Edge HUD) */}
      {!isPartner && (
        <div
          data-testid="hud-bottom-action-bar"
          className="no-print fixed bottom-3 inset-x-3 z-40 flex items-center justify-between gap-2 sm:gap-4 pointer-events-none"
        >
          {/* Bottom-Left: Large + Tạo mới 3D Blue CTA */}
          <div className="relative shrink-0 pointer-events-auto">
            <button
              type="button"
              data-testid="hud-bottom-propose-btn"
              onClick={() => setQuickProposalMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[46px] px-4 sm:px-5 py-2.5 rounded-2xl bg-gradient-to-b from-blue-400 to-blue-600 hover:from-blue-400 hover:to-blue-500 border-2 border-blue-200 text-white text-xs sm:text-sm font-extrabold shadow-xl cursor-pointer whitespace-nowrap active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Tạo mới</span>
            </button>
            {quickProposalMenuOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-64 rounded-2xl bg-white border-2 border-[#cbd5e1] shadow-2xl p-2 space-y-1 z-50">
                <button
                  type="button"
                  onClick={() => {
                    setQuickProposalMenuOpen(false);
                    navigateToDetailTab('purchaseOrders');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <ShoppingCart className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Đề xuất đặt hàng PR</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickProposalMenuOpen(false);
                    navigateToDetailTab('schedule');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Lập Báo cáo ngày</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickProposalMenuOpen(false);
                    navigateToDetailTab('expenses');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <Receipt className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Đề nghị hoàn ứng / Chi phí ngoài</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickProposalMenuOpen(false);
                    navigateToDetailTab('materials');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#f1f5f9] text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <Package className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Đề xuất Vật tư &amp; Mẫu</span>
                </button>
              </div>
            )}
          </div>

          {/* Bottom-Center: Dark #1 Priority Task Bar */}
          <div className="relative flex-1 max-w-xl mx-auto min-w-0 pointer-events-auto">
            {topPriorityAction ? (
              <div
                data-testid="workspace-top-my-actions-box"
                className="bg-slate-900/90 backdrop-blur-md text-white rounded-2xl border border-slate-700/80 shadow-2xl px-3.5 py-2 flex items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0 animate-pulse" />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-white truncate">
                      {topPriorityAction.title}
                    </p>
                    <p className="text-[11px] font-semibold text-amber-300 truncate">
                      {topPriorityAction.reason}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {allMyProjectActions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTopActions((v) => !v)}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-extrabold text-slate-100 cursor-pointer whitespace-nowrap"
                    >
                      +{allMyProjectActions.length - 1} việc
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`workspace-top-action-jump-${topPriorityAction.id}`}
                    onClick={() => handleJumpToRoleAction(topPriorityAction)}
                    className="px-3 py-1.5 rounded-xl bg-gradient-to-b from-amber-400 to-amber-600 border border-amber-200 text-white text-[11px] font-extrabold shadow cursor-pointer whitespace-nowrap"
                  >
                    Xử lý ngay
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-slate-900/85 backdrop-blur-md text-emerald-300 rounded-2xl border border-slate-700/80 shadow-xl px-4 py-2.5 flex items-center justify-center gap-2 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Không có đầu việc cá nhân tồn đọng</span>
              </div>
            )}

            {showAllTopActions && allMyProjectActions.length > 1 && (
              <div className="absolute bottom-full left-0 right-0 mb-2 max-h-64 overflow-y-auto rounded-2xl bg-white border-2 border-[#cbd5e1] shadow-2xl p-2.5 space-y-2 z-50">
                {allMyProjectActions.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`workspace-top-action-item-${item.id}`}
                    className="rounded-xl bg-[#f1f5f9] border border-[#cbd5e1] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] font-bold text-rose-700 truncate">
                        {item.reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleJumpToRoleAction(item)}
                      className="shrink-0 px-3 py-1.5 rounded-xl hud-btn-blue3d text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Mở
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bottom-Right: Large Tất cả Dự án 3D Blue CTA */}
          {!hideBackButton && (
            <button
              type="button"
              data-testid="hud-bottom-project-list-btn"
              onClick={onBack}
              className="pointer-events-auto inline-flex items-center gap-1.5 min-h-[46px] px-4 sm:px-5 py-2.5 rounded-2xl bg-gradient-to-b from-blue-400 to-blue-600 hover:from-blue-400 hover:to-blue-500 border-2 border-blue-200 text-white text-xs sm:text-sm font-extrabold shadow-xl cursor-pointer whitespace-nowrap shrink-0 active:scale-95 transition-transform"
            >
              <FolderKanban className="w-4 h-4 shrink-0" />
              <span>Tất cả Dự án</span>
            </button>
          )}
        </div>
      )}

      {!isSupervisor && !isPartner && !isAccountantHiddenRunningBonus && showBonusPopup && (
        <BonusCashflowModal
          project={project}
          currentUser={currentUser}
          users={users}
          onClose={() => setShowBonusPopup(false)}
          canEditBonusShares={canEditTeamBonusShares}
          onOpenBonusShareEditor={() => setShowBonusShareModal(true)}
          onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
          onDirectAdjustPenalty={onDirectAdjustPenalty}
          onProposePenaltyAdjustment={onProposePenaltyAdjustment}
          onReviewPenaltyProposal={onReviewPenaltyProposal}
        />
      )}

      {showBonusShareModal && canEditTeamBonusShares && (
        <BonusShareEditorModal
          project={project}
          users={users}
          estimatedBonusPool={bonusSummary.activeDistributablePool}
          isSuperAdmin={currentUser.role === 'SUPER_ADMIN'}
          onClose={() => setShowBonusShareModal(false)}
          onSave={(shares, reservePercent, reason) => {
            onUpdateBonusShares?.(project.id, shares, reservePercent, reason);
            setRebalanceNotice('');
          }}
        />
      )}

      {currentUser.role === 'SUPER_ADMIN' && (
        <ProjectClosureChecklistModal
          isOpen={showClosureModal}
          project={project}
          onClose={() => setShowClosureModal(false)}
          onConfirmClose={(options) => onCompleteProjectHandover(project.id, options)}
          onNavigateToTab={(tab) =>
            tab === 'clientPayments'
              ? navigateToDetailTab('expenses', { clientCashflow: true })
              : navigateToDetailTab(tab)
          }
        />
      )}

      {handoverTargetMember && canHandoverMembers && onRemoveAndHandoverMember && (
        <MemberHandoverRemovalModal
          project={project}
          outgoingMember={handoverTargetMember}
          users={users}
          acceptanceRecords={acceptanceRecords}
          canPreviewBonusAmounts={isBonusSettled || currentUser.role === 'SUPER_ADMIN'}
          onClose={() => setHandoverTargetMember(null)}
          onConfirm={(payload) => {
            const res = onRemoveAndHandoverMember(project.id, payload);
            if (res && res.ok && res.summary) {
              setRebalanceNotice(res.summary);
            }
            return res;
          }}
        />
      )}

      {showEditModal && canEditProjectInfo && (
        <ProjectEditModal
          project={project}
          currentUser={currentUser}
          onClose={() => setShowEditModal(false)}
          onSave={onUpdateProjectInfo}
        />
      )}

      {showDeleteConfirm && allowDelete && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa vĩnh viễn dự án"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-5 flex items-start gap-3">
              <div className="rounded-lg bg-rose-100 p-2 text-rose-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Xóa vĩnh viễn dự án {project.code}?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Toàn bộ hồ sơ dự án <strong>{project.name}</strong>, bảng chi phí, nghiệm thu và phiếu xuất kho liên quan sẽ bị xóa vĩnh viễn trên Supabase.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 bg-slate-50 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDeleteConfirm(false);
                  onDeleteProject?.(project.id);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {expenseWorkspaceTarget && (() => {
        const targetPo = (project.purchaseOrders ?? []).find(
          (p) => p.id === expenseWorkspaceTarget.poId
        );
        if (!targetPo || !canUserOpenPoInWorkspace(currentUser, targetPo)) return null;
        const canManagePoModal = canManagePurchaseOrders(currentUser, project);
        const hasAnyPaidInstallment =
          targetPo.installments.some((i) => i.isPaid) ||
          (project.paymentRequests ?? []).some(
            (r) => r.poId === targetPo.id && r.status === 'PAID'
          );
        const isFullyPaidLocked = isPoFullyPaid(targetPo, project.paymentRequests ?? []);
        const canStrictEditOrDeletePo =
          canEditOrDeletePoContract(currentUser, isFullyPaidLocked, project, users) &&
          canManagePoModal;
        const canEditDnttRole =
          canManagePaymentRequests(currentUser, project) &&
          (currentUser.role === 'PURCHASING' ||
            currentUser.role === 'ACCOUNTANT' ||
            currentUser.role === 'SUPER_ADMIN');
        return (
          <UnifiedPoWorkspaceModal
            key={expenseWorkspaceTarget.sessionId}
            project={project}
            currentUser={currentUser}
            users={users}
            partnerDirectory={partnerDirectory}
            companyLogoUrl={companyLogoUrl}
            editingPo={targetPo}
            initialTab={expenseWorkspaceTarget.initialTab}
            initialInstallmentId={expenseWorkspaceTarget.installmentId}
            canManage={canStrictEditOrDeletePo}
            canEditDntt={canEditDnttRole}
            canConfirmPaid={canMarkPoInstallmentPaid(currentUser, project)}
            isAccountant={currentUser.role === 'ACCOUNTANT'}
            canDelete={canStrictEditOrDeletePo && !hasAnyPaidInstallment}
            onClose={() => setExpenseWorkspaceTarget(null)}
            onSavePo={async (payload) => {
              if (!onUpsertPurchaseOrder) {
                return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
              }
              return onUpsertPurchaseOrder(project.id, payload);
            }}
            onConvertPrToPo={
              onConvertPrToPo
                ? (poId) => onConvertPrToPo(project.id, poId)
                : undefined
            }
            onCompletePo={
              onCompletePurchaseOrder
                ? (poId) => onCompletePurchaseOrder(project.id, poId)
                : undefined
            }
            onApprovePoTier={
              onApprovePurchaseOrderTier
                ? (poId, tier) => onApprovePurchaseOrderTier(project.id, poId, tier)
                : undefined
            }
            onDeletePo={
              onDeletePurchaseOrder && !hasAnyPaidInstallment
                ? async (poId) => {
                    await onDeletePurchaseOrder(project.id, poId);
                    setExpenseWorkspaceTarget(null);
                  }
                : undefined
            }
            onAdjustPo={
              onAdjustPurchaseOrder
                ? (po) => setWorkspaceAdjustingPoId(po.id)
                : undefined
            }
            onRequestPurchasingAudit={
              onRequestPurchasingAudit
                ? (po) => setWorkspaceAuditRequestPoId(po.id)
                : undefined
            }
            onConfirmPoAuditValid={
              onConfirmPoAuditValid
                ? (poId, note) => onConfirmPoAuditValid(project.id, poId, note)
                : undefined
            }
            onCancelDuplicatePoAudit={
              onCancelDuplicatePoAudit
                ? (poId, reason) => onCancelDuplicatePoAudit(project.id, poId, reason)
                : undefined
            }
            onUpsertInlineAddendum={
              onUpsertInlineAddendum
                ? (rootPoId, payload) => onUpsertInlineAddendum(project.id, rootPoId, payload)
                : undefined
            }
            onSubmitInlineAddendumForDirector={
              onSubmitInlineAddendumForDirector
                ? (rootPoId, addendumId) =>
                    onSubmitInlineAddendumForDirector(project.id, rootPoId, addendumId)
                : undefined
            }
            onApproveInlineAddendumByDirector={
              onApproveInlineAddendumByDirector
                ? (rootPoId, addendumId) =>
                    onApproveInlineAddendumByDirector(project.id, rootPoId, addendumId)
                : undefined
            }
            onCancelInlineAddendum={
              onCancelInlineAddendum
                ? (rootPoId, addendumId) =>
                    onCancelInlineAddendum(project.id, rootPoId, addendumId)
                : undefined
            }
            onMarkInstallmentPaid={
              onMarkPoInstallmentPaid
                ? (poId, instId, paidDate, voucherNo) =>
                    onMarkPoInstallmentPaid(project.id, poId, instId, paidDate, voucherNo)
                : undefined
            }
            onUpdateLinkedContract={
              onUpdateLinkedContract
                ? (poId, updates) => onUpdateLinkedContract(project.id, poId, updates)
                : undefined
            }
            onRequestMissingInfo={
              onRequestPoMissingInfo
                ? (poId, fields, note) =>
                    onRequestPoMissingInfo(project.id, poId, fields, note)
                : undefined
            }
            onSubmitSupplement={
              onSubmitPoSupplement
                ? (poId, patch) => onSubmitPoSupplement(project.id, poId, patch)
                : undefined
            }
            onCompleteLinkedContract={
              onCompleteLinkedContract
                ? (poId) => onCompleteLinkedContract(project.id, poId)
                : undefined
            }
            onSkipLinkedContract={
              onSkipLinkedContract
                ? (poId, reason) => onSkipLinkedContract(project.id, poId, reason)
                : undefined
            }
            onSelectPo={(nextTargetPo, nextTab) => {
              setExpenseWorkspaceTarget({
                sessionId: Date.now(),
                poId: nextTargetPo.id,
                initialTab:
                  nextTab ??
                  resolveSmartInitialWorkspaceTab(nextTargetPo, project.paymentRequests ?? []),
                installmentId: null,
              });
            }}
            onAccountantApproveContractPrint={
              onAccountantApproveContractPrint
                ? (poId) => onAccountantApproveContractPrint(project.id, poId)
                : undefined
            }
            onAccountantReturnContract={
              onAccountantReturnContract
                ? (poId, reason) =>
                    onAccountantReturnContract(project.id, poId, reason)
                : undefined
            }
            onCreateAdHocPaymentRequest={
              onCreateAdHocPaymentRequest
                ? (poId, payload) =>
                    onCreateAdHocPaymentRequest(project.id, poId, payload)
                : undefined
            }
            onUpsertPaymentRequest={
              onUpsertPaymentRequest
                ? (reqId, updates) => onUpsertPaymentRequest(project.id, reqId, updates)
                : undefined
            }
            onCompletePaymentRequest={
              onCompletePaymentRequest
                ? (reqId) => onCompletePaymentRequest(project.id, reqId)
                : undefined
            }
            onAccountantApprovePaymentRequestPrint={
              onAccountantApprovePaymentRequestPrint
                ? (reqId) => onAccountantApprovePaymentRequestPrint(project.id, reqId)
                : undefined
            }
            onApproveDnttTier={
              onApprovePaymentRequestTier
                ? (reqId, tier) => onApprovePaymentRequestTier(project.id, reqId, tier)
                : undefined
            }
            onAccountantReturnPaymentRequest={
              onAccountantReturnPaymentRequest
                ? (reqId, reason) =>
                    onAccountantReturnPaymentRequest(project.id, reqId, reason)
                : undefined
            }
            onConfirmPaymentRequestPaid={
              onConfirmPaymentRequestPaid
                ? (reqId, payload) =>
                    onConfirmPaymentRequestPaid(project.id, reqId, payload)
                : undefined
            }
          />
        );
      })()}
      {workspaceAuditRequestPoId && onRequestPurchasingAudit && (() => {
        const targetPo = (project.purchaseOrders ?? []).find(
          (p) => p.id === workspaceAuditRequestPoId
        );
        if (!targetPo) return null;
        const siblingPos = getDuplicateVendorPoStats(project.purchaseOrders).getSiblingActivePos(
          targetPo
        );
        return (
          <PoAuditRequestModal
            po={targetPo}
            siblingPos={siblingPos}
            onClose={() => setWorkspaceAuditRequestPoId(null)}
            onSubmit={async (poId, auditNote) => {
              const res = await onRequestPurchasingAudit(project.id, poId, auditNote);
              if (res.ok) {
                setWorkspaceAuditRequestPoId(null);
              }
              return res;
            }}
          />
        );
      })()}
      {workspaceAdjustingPoId && onAdjustPurchaseOrder && (() => {
        const targetPo = (project.purchaseOrders ?? []).find(
          (p) => p.id === workspaceAdjustingPoId
        );
        if (!targetPo) return null;
        return (
          <PoAdjustModal
            po={targetPo}
            onClose={() => setWorkspaceAdjustingPoId(null)}
            onSaveAdjustment={async (payload) => {
              const res = await onAdjustPurchaseOrder(project.id, targetPo.id, payload);
              if (res.ok) {
                setWorkspaceAdjustingPoId(null);
              }
              return res;
            }}
          />
        );
      })()}
    </div>
  );
};
