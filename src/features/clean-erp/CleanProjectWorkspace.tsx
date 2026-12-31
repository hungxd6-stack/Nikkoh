import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronLeft,
  FileSpreadsheet,
  Lock,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  AcceptanceRecord,
  ContractVariation,
  DailyProgressReport,
  DepartedBonusDecision,
  DirectoryPartner,
  ExpenseItem,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  PaymentRequest,
  Project,
  ProjectBonusShareItem,
  ProjectContractManagement,
  ProjectContractor,
  ProjectPaymentStageForm,
  ProjectRevenueBonusConfig,
  ProjectTabStatus,
  PurchaseOrder,
  ScheduleTask,
  UserAccount,
  WarrantyIncident,
} from '../../types/nikkoh';
import { calculateProjectFinancials } from '../../utils/calculations';
import { isProjectBonusSettled } from '../../utils/bonusSettlement';
import { formatDateVN, getRoleShortLabel } from '../../utils/formatters';
import {
  AccountantUpsertKt02Payload,
  FieldPaymentRequestPayload,
} from '../../utils/kt02';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { UpsertPurchaseOrderPayload } from '../../utils/purchaseOrders';
import type { MissingInfoFieldKey } from '../../utils/poProposalWorkflow';
import type { PoSupplementPatch } from '../../components/PoMissingInfoModal';
import type { InlineAddendumUpsertPayload } from '../../utils/poInlineAddendums';
import type { PoAdjustmentPayload } from '../../utils/poCancellationAndAdjustment';
import type { UnifiedPoTabId } from '../../utils/unifiedPoWorkspace';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  CreateFieldPoProposalPayload,
  CreateSiteAdvancePayload,
  DisburseSiteAdvancePayload,
  PmFieldProposalReviewDecision,
  SubmitSiteAdvanceSettlementPayload,
} from '../../utils/siteSupervisorWorkflow';
import { CreateThreeFlowExpensePayload } from '../../utils/otherExpenses';
import { ConfirmBonusPayoutPayload } from '../../utils/bonusSettlement';
import { ProjectBonusConfigPatch } from '../../components/DirectorBonusConfigPanel';
import { CreateDefectPayload } from '../../utils/defectList';
import type { Kt02ImportConfirmPayload } from '../../components/Kt02ExcelImportModal';
import type { NotificationDeepLinkRequest } from '../../utils/notificationNavigation';

import { ProjectScheduleTab } from '../../components/tabs/ProjectScheduleTab';
import { ProjectHandoverTab } from '../../components/tabs/ProjectHandoverTab';
import { ClientPaymentTrackingPanel } from '../../components/ClientPaymentTrackingPanel';
import { ProjectProfitBreakdownCard } from '../../components/ProjectProfitBreakdownCard';
import { PurchaseOrderFormModal } from '../../components/PurchaseOrderFormModal';

import {
  CleanExecutiveTabTarget,
  ExecutiveRadarHeader,
} from './ExecutiveRadarHeader';
import { PurchasingFlatBoard } from './PurchasingFlatBoard';
import { FieldTeamMobileView } from './FieldTeamMobileView';
import { AccountantUnifiedLedger } from './AccountantUnifiedLedger';
import { TransparentBonusSettlement } from './TransparentBonusSettlement';
import { ClientBillingWorkbenchModal } from '../client-billing-workbench/ClientBillingWorkbenchModal';

type AccountantCleanTab = 'expenses' | 'purchaseOrders' | 'clientCashflow' | 'handover';

export interface CleanProjectWorkspaceProps {
  project: Project;
  allProjects: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  partnerDirectory: DirectoryPartner[];
  companyLogoUrl?: string;
  acceptanceRecords: AcceptanceRecord[];
  tabStatus: ProjectTabStatus;
  canEditProjectInfo: boolean;
  allowDelete: boolean;
  canManageTeam: boolean;
  canHandoverMembers: boolean;
  initialFocusPoId?: string | null;
  initialFocusPaymentRequestId?: string | null;
  activeDeepLink?: NotificationDeepLinkRequest | null;
  onConsumeDeepLink?: () => void;
  onClearPoDeepLink?: () => void;
  onBack: () => void;
  onOpenEditModal: () => void;
  onOpenClosureModal: () => void;
  onOpenDeleteConfirm: () => void;
  onOpenBonusShareEditor: () => void;
  onUpdateBonusShares?: (
    projectId: string,
    shares: ProjectBonusShareItem[],
    reservePercent: number,
    reason: string
  ) => void;
  onOpenBonusPopup: () => void;
  onOpenPoWorkspaceModal: (opts: {
    poId: string;
    initialTab?: UnifiedPoTabId;
    installmentId?: string | null;
  }) => void;
  // Executive & Project Handover Callbacks
  onCompleteProjectHandover: (
    projectId: string,
    options?: { exceptionReason?: string; bypassedConditions?: string[] }
  ) => void;
  onUpdateSettlementDates: (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => void;
  onUpdateHandoverDate?: (projectId: string, handoverDate: string) => void;
  onAddAcceptanceRecord: (record: AcceptanceRecord) => void;
  onUpdateAcceptanceRecord: (
    recordId: string,
    updates: Partial<AcceptanceRecord>
  ) => void;
  onAddWarrantyIncident: (projectId: string, incident: WarrantyIncident) => void;
  onToggleWarrantyStatus: (projectId: string, incidentId: string) => void;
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
  onUpdateDepartedBonusDecision?: (
    projectId: string,
    handoverRecordId: string,
    decision: DepartedBonusDecision,
    note?: string
  ) => { ok: boolean; error?: string; summary?: string } | void;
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
  onSaveContractManagement?: (
    projectId: string,
    data: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
  // Schedule Callbacks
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
  // Client Payments & Warranty Recovery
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
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  // Expenses & KT-02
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
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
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
  onApproveSingleContractorToPurchasing?: (
    projectId: string,
    contractorId: string,
    patch?: Partial<ProjectContractor>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantConfirmContractor?: (projectId: string, contractorId: string) => void;
  onToggleAllowPmSubcontractors?: (projectId: string, allow: boolean) => void;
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
  onImportKt02Excel?: (
    projectId: string,
    payload: Kt02ImportConfirmPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; message?: string }>
    | { ok: boolean; error?: string; message?: string };
  // Site Advances & Field Proposals & Three-Flow Outside Expenses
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
  onSaveSiteAdvanceDraft?: (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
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
  // PO & Linked Contracts & DNTT Callbacks
  onUpsertPurchaseOrder?: (
    projectId: string,
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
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
}

export const CleanProjectWorkspace: React.FC<CleanProjectWorkspaceProps> = (props) => {
  const {
    project,
    allProjects,
    currentUser,
    users,
    partnerDirectory,
    companyLogoUrl,
    acceptanceRecords,
    tabStatus,
    canEditProjectInfo,
    allowDelete,
    canManageTeam,
    canHandoverMembers,
    initialFocusPoId,
    initialFocusPaymentRequestId,
    activeDeepLink,
    onConsumeDeepLink,
    onClearPoDeepLink,
    onBack,
    onOpenEditModal,
    onOpenClosureModal,
    onOpenDeleteConfirm,
    onOpenBonusShareEditor,
    onOpenBonusPopup,
    onOpenPoWorkspaceModal,
  } = props;

  const role = currentUser.role;
  const isExecutive = role === 'SUPER_ADMIN' || role === 'PROJECT_DIRECTOR';
  const isAccountant = role === 'ACCOUNTANT';
  const isPurchasing = role === 'PURCHASING';
  const isPm = role === 'PM';
  const isSupervisor = role === 'SITE_SUPERVISOR';

  // Settlement & Bonus transparency opens to ALL verified team roles ONLY after Director closes/settles project
  const isProjectSettledForTeam = useMemo(
    () => project.stage === 'COMPLETED' || isProjectBonusSettled(project),
    [project]
  );

  // Executive tabs (6 clean tabs)
  const [execTab, setExecTab] = useState<CleanExecutiveTabTarget>('overview');
  // Accountant tabs (4 clean tabs)
  const [accTab, setAccTab] = useState<AccountantCleanTab>('expenses');
  // Purchasing view state (flat board vs post-settlement bonus view)
  const [purchView, setPurchView] = useState<'board' | 'settlement'>('board');
  // Supervisor / PM post-settlement read-only toggle
  const [fieldView, setFieldView] = useState<'field' | 'po' | 'settlement'>('field');
  const [sheetFocus, setSheetFocus] = useState<{
    poId: string | null;
    paymentRequestId: string | null;
    installmentId: string | null;
    preferDntt: boolean;
    nonce: number;
  }>({
    poId: null,
    paymentRequestId: null,
    installmentId: null,
    preferDntt: false,
    nonce: 0,
  });

  const openPoSheet = (opts: {
    poId: string;
    initialTab?: UnifiedPoTabId;
    installmentId?: string | null;
    paymentRequestId?: string | null;
  }) => {
    setSheetFocus({
      poId: opts.poId,
      paymentRequestId: opts.paymentRequestId ?? null,
      installmentId: opts.installmentId ?? null,
      preferDntt: opts.initialTab === 'DNTT',
      nonce: Date.now(),
    });
    if (isExecutive) setExecTab('purchaseOrders');
    else if (isAccountant) setAccTab('purchaseOrders');
    else if (isPm) setFieldView('po');
    else if (isPurchasing) setPurchView('board');
  };

  const sheetFocusProps = {
    focusPoId: sheetFocus.poId,
    focusPaymentRequestId: sheetFocus.paymentRequestId,
    focusInstallmentId: sheetFocus.installmentId,
    focusPreferDntt: sheetFocus.preferDntt,
    focusNonce: sheetFocus.nonce,
  };
  const isPoBoardOpen =
    (isPurchasing && purchView !== 'settlement') ||
    (isPm && fieldView === 'po') ||
    (isAccountant && accTab === 'purchaseOrders') ||
    (isExecutive && execTab === 'purchaseOrders');
  // 3-Step Client Billing Workbench Modal (Accountant, Super Admin, Project Director)
  const [showBillingWorkbench, setShowBillingWorkbench] = useState(false);

  // Clean PO Create Modal state for Purchasing (+ Tạo PO mới / Lập PO ngay từ Đề xuất / Nhà thầu)
  const [poCreateModalState, setPoCreateModalState] = useState<{
    open: boolean;
    prefillContractor?: ProjectContractor | null;
    prefillProposal?: FieldPoProposal | null;
  }>({ open: false });

  // Sync deep-link navigation cleanly without exposing unauthorized tabs
  useEffect(() => {
    if (!activeDeepLink || activeDeepLink.projectId !== project.id) return;
    const deepLinkPoId = activeDeepLink.targetEntityId
      ? (project.purchaseOrders ?? []).some((po) => po.id === activeDeepLink.targetEntityId)
        ? activeDeepLink.targetEntityId
        : (project.paymentRequests ?? []).find((req) => req.id === activeDeepLink.targetEntityId)?.poId
      : null;
    const deepLinkPaymentRequestId = activeDeepLink.targetEntityId
      ? (project.paymentRequests ?? []).find((req) => req.id === activeDeepLink.targetEntityId)?.id ?? null
      : null;
    if (isExecutive) {
      if (activeDeepLink.targetTab === 'purchaseOrders') {
        if (deepLinkPoId) {
          openPoSheet({
            poId: deepLinkPoId,
            initialTab: deepLinkPaymentRequestId ? 'DNTT' : 'PO',
            paymentRequestId: deepLinkPaymentRequestId,
          });
        } else {
          setExecTab('purchaseOrders');
        }
      } else if (activeDeepLink.targetTab === 'expenses') setExecTab('expenses');
      else if (activeDeepLink.targetTab === 'schedule') setExecTab('schedule');
      else if (activeDeepLink.targetTab === 'handover') setExecTab('handover');
    } else if (isAccountant) {
      if (activeDeepLink.targetTab === 'purchaseOrders') {
        if (deepLinkPoId) {
          openPoSheet({
            poId: deepLinkPoId,
            initialTab: deepLinkPaymentRequestId ? 'DNTT' : 'PO',
            paymentRequestId: deepLinkPaymentRequestId,
          });
        } else {
          setAccTab('purchaseOrders');
        }
      } else if (activeDeepLink.targetTab === 'expenses') setAccTab('expenses');
      else if (activeDeepLink.targetTab === 'handover') setAccTab('handover');
    } else if (isPurchasing && activeDeepLink.targetTab === 'purchaseOrders') {
      if (deepLinkPoId) {
        openPoSheet({
          poId: deepLinkPoId,
          initialTab: deepLinkPaymentRequestId ? 'DNTT' : 'PO',
          paymentRequestId: deepLinkPaymentRequestId,
        });
      }
      setPurchView('board');
    }
    onConsumeDeepLink?.();
  }, [
    activeDeepLink,
    project.id,
    project.purchaseOrders,
    project.paymentRequests,
    isExecutive,
    isAccountant,
    isPurchasing,
    onConsumeDeepLink,
  ]);

  useEffect(() => {
    if (initialFocusPoId) {
      if (isExecutive) setExecTab('purchaseOrders');
      else if (isAccountant) setAccTab('purchaseOrders');
      openPoSheet({
        poId: initialFocusPoId,
        initialTab: initialFocusPaymentRequestId ? 'DNTT' : 'PO',
        paymentRequestId: initialFocusPaymentRequestId,
      });
      onClearPoDeepLink?.();
    }
  }, [
    initialFocusPoId,
    initialFocusPaymentRequestId,
    isExecutive,
    isAccountant,
    onClearPoDeepLink,
  ]);

  const financials = useMemo(() => calculateProjectFinancials(project), [project]);

  const renderUnifiedLedger = (onJumpPo: (poId?: string) => void) => (
    <AccountantUnifiedLedger
      project={project}
      allProjects={allProjects}
      currentUser={currentUser}
      onOpenPoWorkspace={openPoSheet}
      onJumpToPurchaseOrdersTab={(target) => {
        if (typeof target === 'string') {
          openPoSheet({ poId: target, initialTab: 'PO' });
        } else if (target?.poId) {
          openPoSheet({
            poId: target.poId,
            initialTab: target.paymentRequestId ? 'DNTT' : 'PO',
            paymentRequestId: target.paymentRequestId,
          });
        } else {
          onJumpPo();
        }
      }}
      onAddExpense={props.onAddExpense}
      onKt02AddInstallment={props.onKt02AddInstallment}
      onKt02AccountantUpsert={props.onKt02AccountantUpsert}
      onConfirmPaymentRequestPaid={props.onConfirmPaymentRequestPaid}
      onAccountantApprovePaymentRequestPrint={props.onAccountantApprovePaymentRequestPrint}
      onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
      onDisburseSiteAdvance={props.onDisburseSiteAdvance}
      onReconcileSiteAdvance={props.onReconcileSiteAdvance}
      onAccountantCheckTh3Docs={props.onAccountantCheckTh3Docs}
      onFinalizeOtherExpense={props.onFinalizeOtherExpense}
    />
  );

  const renderTransparentSettlement = () => (
    <TransparentBonusSettlement
      project={project}
      users={users}
      currentUser={currentUser}
      onUpdateBonusShares={props.onUpdateBonusShares}
      onOpenBonusShareEditor={onOpenBonusShareEditor}
      onCompleteProjectHandover={props.onCompleteProjectHandover}
      onRecalculateBonusSettlement={props.onRecalculateBonusSettlement}
      onUpdateBonusMemberTncn={props.onUpdateBonusMemberTncn}
      onDirectAdjustPenalty={props.onDirectAdjustPenalty}
      onProposePenaltyAdjustment={props.onProposePenaltyAdjustment}
      onReviewPenaltyProposal={props.onReviewPenaltyProposal}
      onUpdateHandoverDate={props.onUpdateHandoverDate}
    />
  );

  const renderHandoverTab = (focusSection?: 'ACCEPTANCE_DEFECT' | 'SETTLEMENT' | 'PROFIT_BONUS') => (
    <ProjectHandoverTab
      project={project}
      currentUser={currentUser}
      users={users}
      companyLogoUrl={companyLogoUrl}
      acceptanceRecords={acceptanceRecords}
      canManageTeam={canManageTeam}
      tabStatus={tabStatus}
      onCompleteProjectHandover={props.onCompleteProjectHandover}
      onOpenProjectClosureModal={onOpenClosureModal}
      onUpdateSettlementDates={props.onUpdateSettlementDates}
      onAddAcceptanceRecord={props.onAddAcceptanceRecord}
      onUpdateAcceptanceRecord={props.onUpdateAcceptanceRecord}
      onAddWarrantyIncident={props.onAddWarrantyIncident}
      onToggleWarrantyStatus={props.onToggleWarrantyStatus}
      onOpenBonusPopup={onOpenBonusPopup}
      onDirectAdjustPenalty={props.onDirectAdjustPenalty}
      onProposePenaltyAdjustment={props.onProposePenaltyAdjustment}
      onReviewPenaltyProposal={props.onReviewPenaltyProposal}
      canEditBonusShares={role === 'SUPER_ADMIN'}
      onOpenBonusShareEditor={onOpenBonusShareEditor}
      onConfirmBonusPaid={props.onConfirmBonusPaid}
      onRecalculateBonusSettlement={props.onRecalculateBonusSettlement}
      onUpdateBonusMemberBank={props.onUpdateBonusMemberBank}
      onUpdateBonusMemberTncn={props.onUpdateBonusMemberTncn}
      onUpdateRevenueBonusConfig={props.onUpdateRevenueBonusConfig}
      onUpdateProjectTaxConfig={props.onUpdateProjectTaxConfig}
      onUpdateProjectBonusConfig={props.onUpdateProjectBonusConfig}
      focusSection={focusSection}
      onJumpToClientCashflow={
        isExecutive
          ? () => setExecTab('clientCashflow')
          : isAccountant
          ? () => setAccTab('clientCashflow')
          : undefined
      }
      onJumpToExpensesTab={
        isExecutive
          ? () => setExecTab('expenses')
          : isAccountant
          ? () => setAccTab('expenses')
          : undefined
      }
      canEditDepartedBonus={canHandoverMembers}
      onUpdateDepartedBonusDecision={props.onUpdateDepartedBonusDecision}
      onCreateDefect={props.onCreateDefect}
      onMarkDefectFixed={props.onMarkDefectFixed}
      onReviewDefect={props.onReviewDefect}
      onSaveContractManagement={props.onSaveContractManagement}
      onUpdateClientPaymentTerms={props.onUpdateClientPaymentTerms}
      onNotifyFormAssigned={props.onNotifyFormAssigned}
    />
  );

  return (
    <div
      data-testid="clean-erp-project-workspace"
      className={
        isPoBoardOpen
          ? 'w-full px-2 md:px-3 py-2 space-y-2 pb-20 md:pb-3'
          : 'max-w-[1600px] w-full mx-auto px-3 md:px-6 py-3 md:py-4 space-y-4 pb-28 md:pb-8'
      }
    >
      {/* SINGLE-ROW CLEAN BASE.VN HEADER BAR */}
      <header className="no-print bg-white border border-slate-200 rounded-xl px-3 sm:px-4 py-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 overflow-hidden">
        <div className="flex items-start sm:items-center gap-3 min-w-0 w-full sm:flex-1">
          <button
            type="button"
            data-testid="clean-workspace-back-btn"
            onClick={onBack}
            className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold whitespace-nowrap cursor-pointer shrink-0 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 leading-snug break-words">
                {project.name}
              </h1>
              {project.stage === 'COMPLETED' && (
                <span className="inline-flex items-center gap-1 text-sm font-bold text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đã quyết toán
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 break-words tabular-nums">
              <span className="font-bold text-slate-700">{project.code}</span>
              {' · '}
              {project.client}
            </p>
            <p className="text-sm text-slate-500 break-words tabular-nums">
              {formatDateVN(project.startDate)} – {formatDateVN(project.endDate)}
              {' · '}
              <span className="font-semibold text-blue-700">{getRoleShortLabel(role)}</span>
            </p>
          </div>
        </div>

        {/* Strict role-isolated header actions */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {(isExecutive || isAccountant) && (
            <button
              type="button"
              data-testid="open-client-billing-workbench-btn"
              onClick={() => setShowBillingWorkbench(true)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer transition-colors flex-1 sm:flex-none"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>HĐ &amp; Quyết Toán CĐT</span>
            </button>
          )}
          {canEditProjectInfo && (isExecutive || isAccountant) && (
            <button
              type="button"
              onClick={onOpenEditModal}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer transition-colors flex-1 sm:flex-none"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Sửa dự án</span>
            </button>
          )}
          {role === 'SUPER_ADMIN' && project.stage !== 'COMPLETED' && (
            <button
              type="button"
              onClick={onOpenClosureModal}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-colors flex-1 sm:flex-none"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Đóng & Chốt dự án</span>
            </button>
          )}
          {allowDelete && role === 'SUPER_ADMIN' && (
            <button
              type="button"
              onClick={onOpenDeleteConfirm}
              aria-label="Xóa dự án"
              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* ========================================================================
          ROLE 1: SITE_SUPERVISOR — 3 VERTICAL TOUCH CARDS ONLY (ZERO MONEY/PO)
          (Post-settlement read-only bonus transparency opens ONLY after Director closes project)
      ======================================================================== */}
      {isSupervisor && (
        <div className="space-y-4">
          {isProjectSettledForTeam && (
            <div className="max-w-2xl mx-auto flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-2">
              <button
                type="button"
                onClick={() => setFieldView('field')}
                className={`flex-1 min-h-[44px] py-2 rounded-lg text-sm font-bold cursor-pointer transition-colors ${
                  fieldView === 'field'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Công trường hằng ngày
              </button>
              <button
                type="button"
                onClick={() => setFieldView('settlement')}
                className={`flex-1 min-h-[44px] py-2 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  fieldView === 'settlement'
                    ? 'bg-emerald-700 text-white'
                    : 'text-emerald-800 hover:bg-emerald-50'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>Bảng Minh Bạch Quyết Toán & Thưởng</span>
              </button>
            </div>
          )}

          {fieldView === 'settlement' && isProjectSettledForTeam ? (
            renderTransparentSettlement()
          ) : (
            <FieldTeamMobileView
              project={project}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              acceptanceRecords={acceptanceRecords}
              onAddDailyReport={props.onAddDailyReport}
              onReplaceScheduleTasks={props.onReplaceScheduleTasks}
              onUpdateTaskActualProgress={props.onUpdateTaskActualProgress}
              onUpdateTaskDates={props.onUpdateTaskDates}
              onCreateFieldPoProposal={props.onCreateFieldPoProposal}
              onReviewFieldPoProposalByPm={props.onReviewFieldPoProposalByPm}
              onApproveSingleContractorToPurchasing={props.onApproveSingleContractorToPurchasing}
              onCreateSiteAdvance={props.onCreateSiteAdvance}
              onSubmitSiteAdvanceSettlement={props.onSubmitSiteAdvanceSettlement}
              onAddAcceptanceRecord={props.onAddAcceptanceRecord}
              onUpdateAcceptanceRecord={props.onUpdateAcceptanceRecord}
              onCreateThreeFlowExpense={props.onCreateThreeFlowExpense}
              onAddExpense={props.onAddExpense}
            />
          )}
        </div>
      )}

      {/* ========================================================================
          ROLE 2: PM — 3 OPERATIONAL AREAS ONLY
          (Post-settlement read-only bonus transparency opens ONLY after Director closes project)
      ======================================================================== */}
      {isPm && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
            <button
              type="button"
              onClick={() => setFieldView('field')}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-colors ${
                fieldView === 'field'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Điều hành công trường PM
            </button>
            <button
              type="button"
              data-testid="pm-po-review-tab"
              onClick={() => setFieldView('po')}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-colors ${
                fieldView === 'po'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Bảng PO đặt hàng
            </button>
            {isProjectSettledForTeam && (
              <button
                type="button"
                onClick={() => setFieldView('settlement')}
                className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  fieldView === 'settlement'
                    ? 'bg-emerald-700 text-white'
                    : 'text-emerald-800 hover:bg-emerald-50'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>Bảng Minh Bạch Quyết Toán & Thưởng</span>
              </button>
            )}
          </div>

          {fieldView === 'settlement' && isProjectSettledForTeam ? (
            renderTransparentSettlement()
          ) : fieldView === 'po' ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-700 bg-white border border-slate-200 rounded-xl px-4 py-3">
                PM đối chiếu giá trị PO đã đặt với ngân sách vật tư và thầu phụ. Giữ chi phí trong hạn mức để bảo vệ lợi nhuận dự án và quỹ thưởng team.
              </p>
              <PurchasingFlatBoard
                project={project}
                allProjects={allProjects}
                currentUser={currentUser}
                users={users}
                companyLogoUrl={companyLogoUrl}
                isReadOnlyBoard={true}
                onCompletePurchaseOrder={props.onCompletePurchaseOrder}
                onCompletePaymentRequest={props.onCompletePaymentRequest}
                onApprovePaymentRequestTier={props.onApprovePaymentRequestTier}
                onAccountantApprovePaymentRequestPrint={props.onAccountantApprovePaymentRequestPrint}
                onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
                onConfirmPaymentRequestPaid={props.onConfirmPaymentRequestPaid}
                onCreateAdHocPaymentRequest={props.onCreateAdHocPaymentRequest}
                onUpdateLinkedContract={props.onUpdateLinkedContract}
                onCompleteLinkedContract={props.onCompleteLinkedContract}
                onUpsertInlineAddendum={props.onUpsertInlineAddendum}
                onUpsertPaymentRequest={props.onUpsertPaymentRequest}
                onOpenPoWorkspace={(action) => {
                  if (action.poId) {
                    openPoSheet({
                      poId: action.poId,
                      initialTab: action.mode === 'DNTT' ? 'DNTT' : 'PO',
                    });
                  }
                }}
                {...sheetFocusProps}
              />
            </div>
          ) : (
            <FieldTeamMobileView
              project={project}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              acceptanceRecords={acceptanceRecords}
              onAddDailyReport={props.onAddDailyReport}
              onReplaceScheduleTasks={props.onReplaceScheduleTasks}
              onUpdateTaskActualProgress={props.onUpdateTaskActualProgress}
              onUpdateTaskDates={props.onUpdateTaskDates}
              onCreateFieldPoProposal={props.onCreateFieldPoProposal}
              onReviewFieldPoProposalByPm={props.onReviewFieldPoProposalByPm}
              onApproveSingleContractorToPurchasing={props.onApproveSingleContractorToPurchasing}
              onCreateSiteAdvance={props.onCreateSiteAdvance}
              onSubmitSiteAdvanceSettlement={props.onSubmitSiteAdvanceSettlement}
              onAddAcceptanceRecord={props.onAddAcceptanceRecord}
              onUpdateAcceptanceRecord={props.onUpdateAcceptanceRecord}
              onCreateThreeFlowExpense={props.onCreateThreeFlowExpense}
              onAddExpense={props.onAddExpense}
            />
          )}
        </div>
      )}

      {/* ========================================================================
          ROLE 3: PURCHASING — FLAT EXCEL PROCUREMENT BOARD
          (ZERO CLIENT REVENUE / PROFIT / BONUS / BANK RECEIPTS;
           NO LEGACY DARK PO GRID — OPENS CLEAN MODALS DIRECTLY)
      ======================================================================== */}
      {isPurchasing && (
        <div className="space-y-4">
          {isProjectSettledForTeam && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPurchView('board')}
                  className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer ${
                    purchView === 'board'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Bảng Mua hàng PO
                </button>
                <button
                  type="button"
                  onClick={() => setPurchView('settlement')}
                  className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                    purchView === 'settlement'
                      ? 'bg-emerald-700 text-white'
                      : 'text-emerald-800 hover:bg-emerald-50'
                  }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>Bảng Minh Bạch Quyết Toán & Thưởng</span>
                </button>
              </div>
            </div>
          )}

          {purchView === 'settlement' && isProjectSettledForTeam ? (
            renderTransparentSettlement()
          ) : (
            <PurchasingFlatBoard
              project={project}
              allProjects={allProjects}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              onCompletePurchaseOrder={props.onCompletePurchaseOrder}
              onCompletePaymentRequest={props.onCompletePaymentRequest}
              onApprovePaymentRequestTier={props.onApprovePaymentRequestTier}
              onAccountantApprovePaymentRequestPrint={props.onAccountantApprovePaymentRequestPrint}
              onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
              onConfirmPaymentRequestPaid={props.onConfirmPaymentRequestPaid}
              onCreateAdHocPaymentRequest={props.onCreateAdHocPaymentRequest}
              onUpdateLinkedContract={props.onUpdateLinkedContract}
              onCompleteLinkedContract={props.onCompleteLinkedContract}
              onUpsertInlineAddendum={props.onUpsertInlineAddendum}
              onApprovePurchaseOrderTier={props.onApprovePurchaseOrderTier}
              onOpenPoWorkspace={(action) => {
                if (action.poId) {
                  openPoSheet({
                    poId: action.poId,
                    initialTab: action.mode === 'DNTT' ? 'DNTT' : 'PO',
                  });
                  return;
                }
                if (action.mode === 'CREATE_FROM_CONTRACTOR' && action.contractorId) {
                  const ctr = (project.contractors ?? []).find(
                    (c) => c.id === action.contractorId
                  );
                  setPoCreateModalState({
                    open: true,
                    prefillContractor: ctr ?? null,
                    prefillProposal: null,
                  });
                  return;
                }
                if (action.mode === 'CREATE_FROM_PROPOSAL' && action.proposalId) {
                  const prop = (project.fieldPoProposals ?? []).find(
                    (p) => p.id === action.proposalId
                  );
                  setPoCreateModalState({
                    open: true,
                    prefillContractor: null,
                    prefillProposal: prop ?? null,
                  });
                  return;
                }
                setPoCreateModalState({
                  open: true,
                  prefillContractor: null,
                  prefillProposal: null,
                });
              }}
              onQuickCreatePoFromFieldProposal={props.onQuickCreatePoFromFieldProposal}
              onUpsertPurchaseOrder={props.onUpsertPurchaseOrder}
              onUpsertPaymentRequest={props.onUpsertPaymentRequest}
              {...sheetFocusProps}
            />
          )}
        </div>
      )}

      {/* ========================================================================
          ROLE 4: ACCOUNTANT — 4-TAB FLAT WORKSPACE
      ======================================================================== */}
      {isAccountant && (
        <div className="space-y-4">
          <nav
            aria-label="Phân khu Kế toán"
            className="no-print bg-white border border-slate-200 rounded-xl p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5"
          >
            {(
              [
                { id: 'expenses', label: '1. Chi phí & Biên lai NH' },
                { id: 'purchaseOrders', label: '2. Mua hàng PO & ĐNTT' },
                { id: 'clientCashflow', label: '3. Thu tiền CĐT' },
                { id: 'handover', label: '4. Kết thúc & Quyết toán' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAccTab(tab.id)}
                className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-bold text-left cursor-pointer transition-colors ${
                  accTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {accTab === 'expenses' &&
            renderUnifiedLedger(() => setAccTab('purchaseOrders'))}

          {accTab === 'purchaseOrders' && (
            <PurchasingFlatBoard
              project={project}
              allProjects={allProjects}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              isReadOnlyBoard={true}
              onUpsertPaymentRequest={props.onUpsertPaymentRequest}
              onCompletePurchaseOrder={props.onCompletePurchaseOrder}
              onCompletePaymentRequest={props.onCompletePaymentRequest}
              onApprovePaymentRequestTier={props.onApprovePaymentRequestTier}
              onAccountantApprovePaymentRequestPrint={props.onAccountantApprovePaymentRequestPrint}
              onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
              onConfirmPaymentRequestPaid={props.onConfirmPaymentRequestPaid}
              onCreateAdHocPaymentRequest={props.onCreateAdHocPaymentRequest}
              onUpdateLinkedContract={props.onUpdateLinkedContract}
              onCompleteLinkedContract={props.onCompleteLinkedContract}
              onUpsertInlineAddendum={props.onUpsertInlineAddendum}
              onOpenPoWorkspace={(action) => {
                if (action.poId) {
                  openPoSheet({
                    poId: action.poId,
                    initialTab: action.mode === 'DNTT' ? 'DNTT' : 'PO',
                  });
                }
              }}
              {...sheetFocusProps}
            />
          )}

          {accTab === 'clientCashflow' && (
            <div className="space-y-4">
              <ClientPaymentTrackingPanel
                project={project}
                currentUser={currentUser}
                collapsible={false}
                defaultCollapsed={false}
                onUpdateClientPaymentTerms={props.onUpdateClientPaymentTerms}
                onConfirmClientPaymentStage={props.onConfirmClientPaymentStage}
                onRevokeClientPaymentStage={props.onRevokeClientPaymentStage}
                onConfirmWarrantyRecovery={props.onConfirmWarrantyRecovery}
              />
            </div>
          )}

          {accTab === 'handover' && (
            <div className="space-y-4">
              {isProjectSettledForTeam && renderTransparentSettlement()}
              {renderHandoverTab('SETTLEMENT')}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================
          ROLE 5 & 6: PROJECT_DIRECTOR & SUPER_ADMIN — EXECUTIVE FLAT COCKPIT
          (6 CLEAN TABS; UNIFIED WHITE EXCEL TABLES ACROSS ALL TABS)
      ======================================================================== */}
      {isExecutive && (
        <div className="space-y-4">
          <nav
            aria-label="Phân khu Điều hành dự án"
            className="no-print bg-white border border-slate-200 rounded-xl p-2 grid grid-cols-2 lg:grid-cols-3 gap-1.5"
          >
            {(
              [
                { id: 'overview', label: '1. Tổng quan & Ra-đa' },
                { id: 'purchaseOrders', label: '2. Mua hàng PO' },
                { id: 'expenses', label: '3. Chi phí & Biên lai NH' },
                { id: 'clientCashflow', label: '4. Thu CĐT' },
                { id: 'schedule', label: '5. Tiến độ' },
                { id: 'handover', label: '6. Kết thúc & Chia thưởng' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`clean-exec-tab-${tab.id}`}
                onClick={() => setExecTab(tab.id)}
                className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-bold text-left cursor-pointer transition-colors whitespace-normal break-words ${
                  execTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {execTab === 'overview' && (
            <div className="space-y-4">
              <ExecutiveRadarHeader
                project={project}
                currentUser={currentUser}
                users={users}
                acceptanceRecords={acceptanceRecords}
                onNavigateTab={(target) => {
                  setExecTab(target);
                }}
                onOpenPoWorkspaceModal={openPoSheet}
                onApprovePurchaseOrderTier={props.onApprovePurchaseOrderTier}
                onRequestPoMissingInfo={props.onRequestPoMissingInfo}
                onApproveInlineAddendumByDirector={props.onApproveInlineAddendumByDirector}
                onApprovePaymentRequestTier={props.onApprovePaymentRequestTier}
                onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
                onLeaderReviewOtherExpense={props.onLeaderReviewOtherExpense}
                onDirectorReviewTh3Dntt={props.onDirectorReviewTh3Dntt}
                onApproveExpense={props.onApproveExpense}
                onRejectExpense={props.onRejectExpense}
              />

              <ProjectProfitBreakdownCard
                project={project}
                financials={financials}
                currentUser={currentUser}
                readOnly={role !== 'SUPER_ADMIN'}
                onUpdateProjectTaxConfig={
                  role === 'SUPER_ADMIN' ? props.onUpdateProjectTaxConfig : undefined
                }
              />
            </div>
          )}

          {execTab === 'purchaseOrders' && (
            <PurchasingFlatBoard
              project={project}
              allProjects={allProjects}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              isExecutiveMode={true}
              onCompletePurchaseOrder={props.onCompletePurchaseOrder}
              onCompletePaymentRequest={props.onCompletePaymentRequest}
              onApprovePaymentRequestTier={props.onApprovePaymentRequestTier}
              onAccountantApprovePaymentRequestPrint={props.onAccountantApprovePaymentRequestPrint}
              onAccountantReturnPaymentRequest={props.onAccountantReturnPaymentRequest}
              onConfirmPaymentRequestPaid={props.onConfirmPaymentRequestPaid}
              onCreateAdHocPaymentRequest={props.onCreateAdHocPaymentRequest}
              onUpdateLinkedContract={props.onUpdateLinkedContract}
              onCompleteLinkedContract={props.onCompleteLinkedContract}
              onUpsertInlineAddendum={props.onUpsertInlineAddendum}
              onUpsertPaymentRequest={props.onUpsertPaymentRequest}
              onOpenPoWorkspace={(action) => {
                if (action.poId) {
                  openPoSheet({
                    poId: action.poId,
                    initialTab: action.mode === 'DNTT' ? 'DNTT' : 'PO',
                  });
                }
              }}
              {...sheetFocusProps}
              onApprovePurchaseOrderTier={props.onApprovePurchaseOrderTier}
              onRequestPoMissingInfo={props.onRequestPoMissingInfo}
              onApproveInlineAddendumByDirector={props.onApproveInlineAddendumByDirector}
            />
          )}

          {execTab === 'expenses' &&
            renderUnifiedLedger(() => setExecTab('purchaseOrders'))}

          {execTab === 'clientCashflow' && (
            <ClientPaymentTrackingPanel
              project={project}
              currentUser={currentUser}
              collapsible={false}
              defaultCollapsed={false}
              onUpdateClientPaymentTerms={props.onUpdateClientPaymentTerms}
              onConfirmClientPaymentStage={props.onConfirmClientPaymentStage}
              onRevokeClientPaymentStage={props.onRevokeClientPaymentStage}
              onConfirmWarrantyRecovery={props.onConfirmWarrantyRecovery}
            />
          )}

          {execTab === 'schedule' && (
            <ProjectScheduleTab
              project={project}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              onReplaceScheduleTasks={props.onReplaceScheduleTasks}
              onUpdateTaskActualProgress={props.onUpdateTaskActualProgress}
              onUpdateTaskDates={props.onUpdateTaskDates}
              onAddDailyReport={props.onAddDailyReport}
            />
          )}

          {execTab === 'handover' && (
            <div className="space-y-4">
              {renderTransparentSettlement()}
              {renderHandoverTab('ACCEPTANCE_DEFECT')}
            </div>
          )}
        </div>
      )}

      {/* TRẠM HỢP ĐỒNG & THANH QUYẾT TOÁN CĐT 3 BƯỚC */}
      {(isExecutive || isAccountant) && (
        <ClientBillingWorkbenchModal
          isOpen={showBillingWorkbench}
          onClose={() => setShowBillingWorkbench(false)}
          project={project}
          currentUser={currentUser}
          onAddVariation={props.onAddVariation}
          onUpdateClientPaymentTerms={props.onUpdateClientPaymentTerms}
        />
      )}

      {/* FORM LẬP PO MỚI TRỰC TIẾP TỪ BẢNG PHẲNG PURCHASING */}
      {poCreateModalState.open && props.onUpsertPurchaseOrder && (
        <PurchaseOrderFormModal
          project={project}
          currentUser={currentUser}
          partnerDirectory={partnerDirectory}
          editingPo={null}
          prefillContractor={poCreateModalState.prefillContractor ?? null}
          prefillFieldProposal={poCreateModalState.prefillProposal ?? null}
          onClose={() => setPoCreateModalState({ open: false })}
          onSave={async (payload) => {
            const res = await props.onUpsertPurchaseOrder!(project.id, payload);
            if (res?.ok && res.purchaseOrder) {
              setPoCreateModalState({ open: false });
              openPoSheet({ poId: res.purchaseOrder.id, initialTab: 'PO' });
            }
            return res;
          }}
          onCompletePo={
            props.onCompletePurchaseOrder
              ? (poId) => props.onCompletePurchaseOrder!(project.id, poId)
              : undefined
          }
          onMarkInstallmentPaid={
            props.onMarkPoInstallmentPaid
              ? (poId, instId, paidDate, voucher) =>
                  props.onMarkPoInstallmentPaid!(project.id, poId, instId, paidDate, voucher)
              : undefined
          }
        />
      )}
    </div>
  );
};
