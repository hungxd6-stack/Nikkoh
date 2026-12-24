import React, { useEffect, useMemo, useRef, useState } from 'react';
import { exportKt02ExcelFile } from '../../utils/kt02ExcelExporter';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ContractVariation,
  ExpenseCategory,
  ExpenseItem,
  Kt02Category,
  Kt02Entry,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  OtherExpenseFlowType,
  PaymentRequest,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateExpenseAfterTax,
  evaluatePayment70Milestone,
  getInitialBudgetTotal,
  isExpenseActiveRecord,
  isExpenseApproved,
} from '../../utils/calculations';
import {
  AccountantUpsertKt02Payload,
  canAccountantEditKt02,
  canLeaderApproveKt02,
  computeKt02RowMetrics,
  FieldPaymentRequestPayload,
  getActiveDeduplicatedKt02Entries,
  getKt02ApproverRoleLabel,
  isKt02EntryActive,
  KT02_CATEGORIES,
  Kt02PipelineState,
  resolveKt02PipelineState,
  resolveLinkedPoForKt02Entry,
  syncContractorsToKt02Entries,
} from '../../utils/kt02';
import {
  canRequestPurchasingAudit,
  canResolveDuplicatePo,
  getDuplicateVendorPoStats,
} from '../../utils/poDuplicateAudit';
import { PoAuditRequestModal } from '../PoAuditRequestModal';
import { PoDuplicateResolveModal } from '../PoDuplicateResolveModal';
import {
  ExcelStyleFilterBar,
  type PaymentStatusFilterValue,
} from '../ExcelStyleFilterBar';
import {
  canManageOrTransferExpense,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canRecordInternalNonPoExpense,
  canViewSensitiveFinancials,
  isAccountantPoDelegated,
  isRestrictedExpensesTabViewer,
} from '../../utils/permissions';
import { isProjectPastEndDate } from '../../utils/kt02ExcelImporter';
import {
  Kt02ExcelImportModal,
  type Kt02ImportConfirmPayload,
} from '../Kt02ExcelImportModal';
import {
  formatAuditDateTimeVN,
  getTransferableTargetProjects,
} from '../../utils/expenseTransfer';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  CreateThreeFlowExpensePayload,
  canAccountantProcessOtherExpense,
  canDirectorApproveReimbursementDntt,
  canLeaderApproveOtherExpense,
  canResubmitOtherExpenseDocs,
  canViewOrOpenOtherExpenseDntt,
  getOtherExpenseFlowLabel,
  getOtherExpenseStatusBadge,
} from '../../utils/otherExpenses';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { extractReceiptWithAi } from '../../services/contractAiService';
import {
  evaluateExpensesTabAlerts,
  evaluateRoleScopedTabActionItems,
} from '../../utils/projectAlerts';
import {
  ConfirmWarrantyRecoveryPayload,
  evaluateProjectWarranty,
} from '../../utils/warranty';
import {
  calculateClientPaymentSchedule,
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  computeBudgetUsageBarModel,
  computeClientRevenueBarModel,
  computeVerifiedProjectSpendSummary,
  formatBarVnd,
} from '../../utils/expenseSummaryBars';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';
import { CurrencyInput } from '../CurrencyInput';
import { OtherExpenseDnttModal } from '../OtherExpenseDnttModal';
import { PaymentStatusStamp, ThreeStepPoProgress } from '../PartnerDocumentTray';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { RowActionMenu, type RowActionItem } from '../RowActionMenu';
import { SiteAdvanceSettlementPanel } from '../SiteAdvanceSettlementPanel';
import { ProjectBankReceiptDropzone } from '../../features/bank-receipt-import/ProjectBankReceiptDropzone';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';
import {
  collectPoRowAuditLogs,
  FieldAuditTriangleBadge,
} from '../FieldAuditTriangleBadge';
import { isExpensePaidFromSiteAdvance } from '../../utils/projectFinancials';
import {
  isConstructionAdvanceExpense,
  type CreateFieldPoProposalPayload,
  type CreateSiteAdvancePayload,
  type DisburseSiteAdvancePayload,
  type SubmitSiteAdvanceSettlementPayload,
} from '../../utils/siteSupervisorWorkflow';

const PO_VISUAL_MERGE_SYNC_EVENT = 'nikkoh:po-visual-merge-updated';
const OPTIMISTIC_PO_MERGE_MEMORY_KEY = '__nikkohOptimisticPoMergeGroups__';

type PurchaseOrderWithMerge = PurchaseOrder & {
  mergedGroupId?: string | null;
};

interface PoVisualMergeGroup {
  id: string;
  normalizedVendor: string;
  memberPoIds: string[];
  updatedAt: string;
}

function getOptimisticPoMergeCache(): Record<string, PoVisualMergeGroup[]> {
  const g = globalThis as unknown as Record<string, Record<string, PoVisualMergeGroup[]> | undefined>;
  if (!g[OPTIMISTIC_PO_MERGE_MEMORY_KEY]) {
    g[OPTIMISTIC_PO_MERGE_MEMORY_KEY] = {};
  }
  return g[OPTIMISTIC_PO_MERGE_MEMORY_KEY]!;
}

function derivePoMergeGroupsFromPurchaseOrders(
  purchaseOrders: PurchaseOrder[] | undefined
): PoVisualMergeGroup[] {
  const byGroupId = new Map<string, PurchaseOrder[]>();
  for (const po of purchaseOrders ?? []) {
    if (po.status === 'CANCELLED') continue;
    const rawGroupId = (po as PurchaseOrderWithMerge).mergedGroupId;
    const gid = typeof rawGroupId === 'string' ? rawGroupId.trim() : '';
    if (!gid) continue;
    const list = byGroupId.get(gid) ?? [];
    list.push(po);
    byGroupId.set(gid, list);
  }
  const groups: PoVisualMergeGroup[] = [];
  for (const [gid, members] of byGroupId.entries()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort(comparePoChronologicalForKt02Group);
    groups.push({
      id: gid,
      normalizedVendor: (sorted[0].partnerName || '').trim().toLowerCase(),
      memberPoIds: sorted.map((m) => m.id),
      updatedAt: sorted[sorted.length - 1].updatedAt || new Date().toISOString(),
    });
  }
  return groups;
}

function comparePoChronologicalForKt02Group(
  a: PurchaseOrder | null | undefined,
  b: PurchaseOrder | null | undefined
): number {
  const aTime = Date.parse(a?.createdAt || a?.poDate || '');
  const bTime = Date.parse(b?.createdAt || b?.poDate || '');
  const aValid = !Number.isNaN(aTime);
  const bValid = !Number.isNaN(bTime);
  if (aValid && bValid && aTime !== bTime) return aTime - bTime;
  const aDate = a?.poDate || '';
  const bDate = b?.poDate || '';
  if (aDate !== bDate) return aDate.localeCompare(bDate);
  return (a?.poNumber || '').localeCompare(b?.poNumber || '', undefined, { numeric: true });
}

interface ProjectExpensesTabProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
  deepLinkEntityId?: string | null;
  deepLinkNonce?: number;
  quickCreateExpenseNonce?: number;
  onConsumeDeepLink?: () => void;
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
  // New Contractor & Form KT-02 Handlers
  onSaveContractors?: (projectId: string, contractors: ProjectContractor[]) => void;
  onSendContractorsToAccountant?: (
    projectId: string,
    contractors: ProjectContractor[]
  ) => void;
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
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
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
  onJumpToWarrantyTab?: () => void;
  onJumpToPurchaseOrdersTab?: (
    target?:
      | string
      | { poId?: string; contractorId?: string; paymentRequestId?: string }
  ) => void;
  onOpenPoWorkspace?: (opts: {
    poId: string;
    initialTab?: 'PO' | 'CONTRACT' | 'DNTT' | 'ADDENDUMS';
    installmentId?: string | null;
  }) => void;
  onRequestPurchasingAudit?: (
    projectId: string,
    poId: string,
    auditNote: string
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
  onReviewFieldPoProposalAdvance?: (
    projectId: string,
    proposalId: string,
    decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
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
  onImportKt02Excel?: (
    projectId: string,
    payload: Kt02ImportConfirmPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; message?: string }>
    | { ok: boolean; error?: string; message?: string };
}

export const ProjectExpensesTab: React.FC<ProjectExpensesTabProps> = ({
  project,
  allProjects,
  currentUser,
  users = [],
  companyLogoUrl,
  deepLinkEntityId,
  deepLinkNonce,
  quickCreateExpenseNonce,
  onConsumeDeepLink,
  onAddExpense,
  onApproveExpense,
  onRejectExpense,
  onUpdateTaxRates,
  onAddVariation,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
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
  onConfirmWarrantyRecovery,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onJumpToWarrantyTab,
  onJumpToPurchaseOrdersTab,
  onOpenPoWorkspace,
  onCreateSiteAdvance,
  onReviewSiteAdvance,
  onDisburseSiteAdvance,
  onSaveSiteAdvanceDraft,
  onSubmitSiteAdvanceSettlement,
  onReconcileSiteAdvance,
  onCreateFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  onCreateThreeFlowExpense,
  onLeaderReviewOtherExpense,
  onAccountantCheckTh3Docs,
  onResubmitTh3Docs,
  onDirectorReviewTh3Dntt,
  onSaveOtherExpenseDntt,
  onFinalizeOtherExpense,
  onCreateAdHocPaymentRequest,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onApprovePaymentRequestTier,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onImportKt02Excel,
  onRequestPurchasingAudit,
  onDirectCancelDuplicatePo,
  onMergeDuplicatePoAsInlineAddendum,
  onMarkDuplicatePosIndependent,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canManageAllExpenses = isSuperAdmin || currentUser.role === 'ACCOUNTANT';
  const isAccountant = canManageAllExpenses || canAccountantEditKt02(currentUser);
  const isLeaderApprover =
    canManageAllExpenses || canLeaderApproveKt02(currentUser, project);
  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';
  const isPurchasing = currentUser.role === 'PURCHASING';
  const isGroup3Restricted = isRestrictedExpensesTabViewer(currentUser, project);
  const canRecordInternalExp =
    canManageAllExpenses || canRecordInternalNonPoExpense(currentUser);
  const canManagePo = canManageAllExpenses || canManagePurchaseOrders(currentUser, project);
  const canEditPoDntt =
    canManageAllExpenses || canManagePaymentRequests(currentUser, project);
  const canSeeSensitive =
    canManageAllExpenses || canViewSensitiveFinancials(currentUser, project);
  const canManageOrTransfer =
    canManageAllExpenses || canManageOrTransferExpense(currentUser, project);
  // Chỉ khóa ghi nhận chi phí nội bộ đối với Kế toán/nhân sự khác khi dự án đã
  // "Hoàn thành & Quyết toán xong" (đã chi thưởng xong). Giám đốc (SUPER_ADMIN) KHÔNG BAO GIỜ bị khóa.
  // Không khóa chỉ vì CĐT đã thanh toán đủ 100% (Còn lại 0 đ) hay đã có ngày quyết toán CĐT.
  const isProjectFinalClosed =
    project.stage === 'COMPLETED' && project.bonusSettlement?.status === 'PAID';
  const isInternalExpenseLocked = !isSuperAdmin && isProjectFinalClosed;
  const internalExpenseLockReason =
    'Dự án đã hoàn thành, chốt quyết toán sổ sách và chi thưởng xong — Đã khóa đối với Kế toán (chỉ Giám đốc mới có quyền điều chỉnh).';
  const canAccountantRecordTaxOrInternal =
    canManageAllExpenses && !isInternalExpenseLocked;
  const canShowKt02Import = useMemo(
    () =>
      isProjectPastEndDate(project.endDate) &&
      !isInternalExpenseLocked &&
      Boolean(onImportKt02Excel) &&
      (canManageAllExpenses ||
        ['PROJECT_DIRECTOR', 'PM', 'PURCHASING'].includes(currentUser.role)),
    [
      project.endDate,
      isInternalExpenseLocked,
      onImportKt02Excel,
      canManageAllExpenses,
      currentUser.role,
    ]
  );
  const [showKt02ImportModal, setShowKt02ImportModal] = useState(false);

  const DIRECT_ACCOUNTING_CATEGORIES = useMemo(
    () =>
      new Set<ExpenseCategory>([
        'Nộp Thuế TNCN',
        'Phí xử lý hóa đơn',
        'Chi phí quản lý / Chi phí ngoài không hóa đơn',
      ]),
    []
  );

  const [taxFeeTargetExpId, setTaxFeeTargetExpId] = useState<string | null>(null);
  const [taxFeeCategory, setTaxFeeCategory] = useState<
    'Nộp Thuế TNCN' | 'Phí xử lý hóa đơn'
  >('Nộp Thuế TNCN');
  const [taxFeeAmount, setTaxFeeAmount] = useState<number>(0);
  const [taxFeeVoucher, setTaxFeeVoucher] = useState<string>('');
  const [taxFeeError, setTaxFeeError] = useState<string | null>(null);
  const [savingTaxFee, setSavingTaxFee] = useState(false);

  const [activePoDnttId, setActivePoDnttId] = useState<string | null>(null);
  const [detailModalEntryId, setDetailModalEntryId] = useState<string | null>(null);
  const [resolvingDuplicatePoId, setResolvingDuplicatePoId] = useState<string | null>(null);

  type Kt02UnifiedFilter = 'ALL' | 'SUBCONTRACTOR' | 'LABOR' | 'MATERIAL' | 'OTHER';
  const [categoryFilter, setCategoryFilter] = useState<Kt02UnifiedFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const lastDeepLinkNonceRef = useRef<number>(0);

  // Soft-Delete & Cross-Project Transfer Modal States
  const [deleteModalTarget, setDeleteModalTarget] = useState<{
    kind: 'KT02' | 'OTHER_EXPENSE';
    id: string;
    title: string;
    subtitle: string;
    amount: number;
  } | null>(null);
  const [deleteReasonInput, setDeleteReasonInput] = useState('');
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const [transferModalTarget, setTransferModalTarget] = useState<{
    kind: 'KT02' | 'OTHER_EXPENSE';
    id: string;
    title: string;
    subtitle: string;
    amount: number;
  } | null>(null);
  const [transferTargetProjectId, setTransferTargetProjectId] = useState('');
  const [transferReasonInput, setTransferReasonInput] = useState('');
  const [transferModalError, setTransferModalError] = useState<string | null>(null);
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  // Accountant Add/Edit Modal State
  const [accountantModalOpen, setAccountantModalOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | undefined>(undefined);
  const [acctCategory, setAcctCategory] = useState<Kt02Category>('Nhà thầu phụ');
  const [acctVendor, setAcctVendor] = useState('');
  const [acctScope, setAcctScope] = useState('');
  const [acctPreTax, setAcctPreTax] = useState<number>(0);
  const [acctVat, setAcctVat] = useState<number>(8);
  const [acctTncn, setAcctTncn] = useState<number>(0);
  const [acctVariation, setAcctVariation] = useState<number>(0);
  const [acctHasWarranty, setAcctHasWarranty] = useState<boolean>(true);
  const [acctWarrantyPct, setAcctWarrantyPct] = useState<number>(5);
  const [acctNote, setAcctNote] = useState('');

  // Field Request Modal (Site Supervisor / Purchasing)
  const [fieldModalMode, setFieldModalMode] = useState<'SUPERVISOR' | 'PURCHASING' | null>(
    null
  );
  const [fieldCategory, setFieldCategory] = useState<Kt02Category>('Tổ thợ - Nhân công');
  const [fieldVendor, setFieldVendor] = useState('');
  const [fieldScope, setFieldScope] = useState('');
  const [fieldPreTax, setFieldPreTax] = useState<number>(0);
  const [fieldHasAdvance, setFieldHasAdvance] = useState<boolean>(true);
  const [fieldAdvancePct, setFieldAdvancePct] = useState<number>(30);
  const [fieldNote, setFieldNote] = useState('');

  // Add Installment inline draft per row
  const [instDraftMap, setInstDraftMap] = useState<
    Record<string, { label: string; amount: number; date: string; note: string }>
  >({});

  // Settlement Modal
  const [settlingEntry, setSettlingEntry] = useState<Kt02Entry | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<number>(0);

  // Edit History Modal (Yellow Warning Triangle ⚠️)
  const [historyModalEntry, setHistoryModalEntry] = useState<Kt02Entry | null>(null);

  // Client Contract Variation Form (Super Admin)
  const [showVariationForm, setShowVariationForm] = useState(false);
  const [varTitle, setVarTitle] = useState('');
  const [varAmount, setVarAmount] = useState<number>(0);
  const [varNote, setVarNote] = useState('');

  // Other Expenses ("Chi phí khác / Chi trực tiếp không qua PO" - 3 luồng + ĐNTT) State
  const [showOtherExpenseForm, setShowOtherExpenseForm] = useState(false);
  const [otherExpFlowType, setOtherExpFlowType] =
    useState<OtherExpenseFlowType>('NEW_ADVANCE');
  const [otherExpCategory, setOtherExpCategory] =
    useState<ExpenseCategory>('Chi phí khác');
  const [otherExpDesc, setOtherExpDesc] = useState('');
  const [otherExpDate, setOtherExpDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [otherExpPreTax, setOtherExpPreTax] = useState<number>(0);
  const [otherExpVat, setOtherExpVat] = useState<number>(0);
  const [otherExpTncn, setOtherExpTncn] = useState<number>(0);
  const [otherExpPrepaidDate, setOtherExpPrepaidDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [otherExpPrepaidVoucher, setOtherExpPrepaidVoucher] = useState('');
  const [otherExpRecipientName, setOtherExpRecipientName] = useState(currentUser.name);
  const [otherExpBankAccount, setOtherExpBankAccount] = useState('');
  const [otherExpBankName, setOtherExpBankName] = useState('');
  const [otherExpNote, setOtherExpNote] = useState('');
  const [otherExpAttachments, setOtherExpAttachments] = useState<OtherExpenseAttachment[]>([]);
  const [uploadingOtherExpReceipt, setUploadingOtherExpReceipt] = useState(false);
  const [otherExpAiProgressText, setOtherExpAiProgressText] = useState('');
  const [otherExpAiNotice, setOtherExpAiNotice] = useState<string | null>(null);
  const [savingOtherExp, setSavingOtherExp] = useState(false);
  const [otherExpFormError, setOtherExpFormError] = useState<string | null>(null);
  const [editingTaxExpId, setEditingTaxExpId] = useState<string | null>(null);
  const [editTaxVat, setEditTaxVat] = useState<number>(0);
  const [editTaxTncn, setEditTaxTncn] = useState<number>(0);

  // Active ĐNTT modal & inline review/resubmission states
  const [activeDnttExpenseId, setActiveDnttExpenseId] = useState<string | null>(null);
  const [rejectingExpenseId, setRejectingExpenseId] = useState<string | null>(null);
  const [rejectExpenseReason, setRejectExpenseReason] = useState('');
  const [resubmittingExpenseId, setResubmittingExpenseId] = useState<string | null>(null);
  const [resubmitAttachments, setResubmitAttachments] = useState<OtherExpenseAttachment[]>([]);
  const [resubmitNote, setResubmitNote] = useState('');
  const [uploadingResubmit, setUploadingResubmit] = useState(false);

  const lastQuickExpenseNonceRef = useRef<number>(quickCreateExpenseNonce ?? 0);
  useEffect(() => {
    if (
      !quickCreateExpenseNonce ||
      quickCreateExpenseNonce === lastQuickExpenseNonceRef.current
    ) {
      return;
    }
    lastQuickExpenseNonceRef.current = quickCreateExpenseNonce;
    setOtherExpFormError(null);
    setShowOtherExpenseForm(true);
    window.setTimeout(() => {
      scrollToAndHighlightDomId('other-expenses-section');
    }, 60);
  }, [quickCreateExpenseNonce]);

  const warrantyEval = useMemo(() => evaluateProjectWarranty(project), [project]);

  // Ensure expected contractors from project creation are always reflected in KT-02 view
  // while deduplicating cancelled rows, paid-from-advance POs, and proposal rows already converted to official POs
  const kt02Entries = useMemo(() => {
    const synced = syncContractorsToKt02Entries(
      project.contractors,
      project.kt02Entries,
      currentUser,
      undefined,
      project.purchaseOrders
    );
    const activeClean = getActiveDeduplicatedKt02Entries(synced, project);
    const activeCleanIds = new Set(activeClean.map((e) => e.id));
    return synced.filter(
      (e) =>
        activeCleanIds.has(e.id) ||
        e.recordState === 'DELETED' ||
        e.recordState === 'TRANSFERRED_OUT'
    );
  }, [project, currentUser]);

  const matchesKt02Filter = (entry: Kt02Entry, filter: Kt02UnifiedFilter): boolean => {
    if (filter === 'ALL') return true;
    if (filter === 'SUBCONTRACTOR') return entry.category === 'Nhà thầu phụ';
    if (filter === 'LABOR') return entry.category === 'Tổ thợ - Nhân công';
    if (filter === 'MATERIAL') {
      return (
        entry.category === 'Vật tư công trường' ||
        entry.category === 'Vật tư - Thiết bị đặt mua'
      );
    }
    return entry.category === 'Chi phí khác';
  };

  const myExpenseActionItems = useMemo(
    () =>
      evaluateRoleScopedTabActionItems(project, currentUser, [], undefined, users)
        .expenses,
    [project, currentUser, users]
  );

  const [onlyMyActions, setOnlyMyActions] = useState(false);
  const [paymentStatusFilter, setPaymentStatusFilter] =
    useState<PaymentStatusFilterValue>('ALL');

  useEffect(() => {
    setOnlyMyActions(false);
    setPaymentStatusFilter('ALL');
  }, [project.id, currentUser.id]);

  useEffect(() => {
    if (onlyMyActions && myExpenseActionItems.length === 0) {
      setOnlyMyActions(false);
    }
  }, [onlyMyActions, myExpenseActionItems.length]);

  const {
    kt02ActionReasonById,
    advanceActionReasonById,
    otherExpActionReasonById,
  } = useMemo(() => {
    const kt02Map: Record<string, string> = {};
    const advMap: Record<string, string> = {};
    const otherMap: Record<string, string> = {};
    for (const item of myExpenseActionItems) {
      if (item.entityKind === 'KT02' && item.entityId) {
        if (!kt02Map[item.entityId]) kt02Map[item.entityId] = item.reason;
      } else if (item.entityKind === 'SITE_ADVANCE' && item.entityId) {
        if (!advMap[item.entityId]) advMap[item.entityId] = item.reason;
      } else if (item.entityKind === 'OTHER_EXPENSE' && item.entityId) {
        if (!otherMap[item.entityId]) otherMap[item.entityId] = item.reason;
      }
    }
    return {
      kt02ActionReasonById: kt02Map,
      advanceActionReasonById: advMap,
      otherExpActionReasonById: otherMap,
    };
  }, [myExpenseActionItems]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kt02Entries.filter((e) => {
      if (onlyMyActions && !kt02ActionReasonById[e.id]) return false;
      if (!onlyMyActions && !matchesKt02Filter(e, categoryFilter)) return false;
      const linkedPo = resolveKt02PipelineState(e, project).linkedPo;
      if (paymentStatusFilter !== 'ALL') {
        const metrics = computeKt02RowMetrics(e, linkedPo ?? null);
        const isPaidRow = metrics.effectiveBaseline > 0 && metrics.remainingTotal <= 0;
        if (paymentStatusFilter === 'PAID' && !isPaidRow) return false;
        if (paymentStatusFilter === 'UNPAID' && isPaidRow) return false;
      }
      if (!q) return true;
      const haystack = [
        e.vendorName,
        e.workScope,
        e.category,
        e.poNumberDisplay || '',
        linkedPo?.poNumber || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    kt02Entries,
    categoryFilter,
    paymentStatusFilter,
    searchQuery,
    project,
    onlyMyActions,
    kt02ActionReasonById,
  ]);

  // Live sync with Drag & Drop PO Merge Groups persisted in Supabase (`po.mergedGroupId`)
  const dbDerivedPoMergeGroups = useMemo(
    () => derivePoMergeGroupsFromPurchaseOrders(project.purchaseOrders),
    [project.purchaseOrders]
  );
  const [optimisticPoMergeGroups, setOptimisticPoMergeGroups] = useState<
    PoVisualMergeGroup[] | null
  >(() => getOptimisticPoMergeCache()[project.id] ?? null);
  const [expandedMergedGroupIds, setExpandedMergedGroupIds] = useState<Record<string, boolean>>(
    {}
  );

  const prevPoMergeSigRef = useRef<string>('');
  useEffect(() => {
    const sig = (project.purchaseOrders ?? [])
      .map((p) => `${p.id}:${(p as PurchaseOrderWithMerge).mergedGroupId ?? ''}`)
      .join('|');
    if (prevPoMergeSigRef.current && prevPoMergeSigRef.current !== sig) {
      delete getOptimisticPoMergeCache()[project.id];
      setOptimisticPoMergeGroups(null);
    }
    prevPoMergeSigRef.current = sig;
  }, [project.id, project.purchaseOrders]);

  useEffect(() => {
    setOptimisticPoMergeGroups(getOptimisticPoMergeCache()[project.id] ?? null);
    setExpandedMergedGroupIds({});
    const handleSync = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{ projectId?: string; groups?: PoVisualMergeGroup[] }>
      ).detail;
      if (detail?.projectId === project.id && Array.isArray(detail.groups)) {
        setOptimisticPoMergeGroups(detail.groups);
      }
    };
    window.addEventListener(PO_VISUAL_MERGE_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener(PO_VISUAL_MERGE_SYNC_EVENT, handleSync);
    };
  }, [project.id]);

  const poVisualMergeGroups = optimisticPoMergeGroups ?? dbDerivedPoMergeGroups;

  // Group KT-02 rows belonging to the same merged PO group into 1 consolidated vendor row
  // (pure display aggregation — exact sum of member rows, 0 VND drift vs table totals)
  const displayKt02Rows = useMemo(() => {
    type SingleKt02DisplayRow = {
      kind: 'SINGLE';
      key: string;
      entry: Kt02Entry;
    };
    type MergedKt02DisplayRow = {
      kind: 'MERGED_GROUP';
      key: string;
      groupId: string;
      members: Array<{
        entry: Kt02Entry;
        pipeline: Kt02PipelineState;
        linkedPo: PurchaseOrder | null;
      }>;
    };

    if (poVisualMergeGroups.length === 0) {
      return filteredEntries.map<SingleKt02DisplayRow>((entry) => ({
        kind: 'SINGLE',
        key: entry.id,
        entry,
      }));
    }

    const poIdToGroupId = new Map<string, string>();
    for (const grp of poVisualMergeGroups) {
      for (const poId of grp.memberPoIds) {
        if (!poIdToGroupId.has(poId)) {
          poIdToGroupId.set(poId, grp.id);
        }
      }
    }

    const groupedMembersMap = new Map<
      string,
      Array<{
        entry: Kt02Entry;
        pipeline: Kt02PipelineState;
        linkedPo: PurchaseOrder | null;
      }>
    >();

    for (const entry of filteredEntries) {
      if (!isKt02EntryActive(entry)) continue;
      const pipeline = resolveKt02PipelineState(entry, project);
      const linkedPo =
        pipeline.linkedPo ?? resolveLinkedPoForKt02Entry(entry, project) ?? null;
      if (!linkedPo) continue;
      const groupId = poIdToGroupId.get(linkedPo.id);
      if (!groupId) continue;
      const list = groupedMembersMap.get(groupId) ?? [];
      list.push({ entry, pipeline, linkedPo });
      groupedMembersMap.set(groupId, list);
    }

    const result: Array<SingleKt02DisplayRow | MergedKt02DisplayRow> = [];
    const emittedGroupIds = new Set<string>();

    for (const entry of filteredEntries) {
      if (isKt02EntryActive(entry)) {
        const pipeline = resolveKt02PipelineState(entry, project);
        const linkedPo =
          pipeline.linkedPo ?? resolveLinkedPoForKt02Entry(entry, project) ?? null;
        const groupId = linkedPo ? poIdToGroupId.get(linkedPo.id) : undefined;
        const groupMembers = groupId ? groupedMembersMap.get(groupId) : undefined;

        if (groupId && groupMembers && groupMembers.length >= 2) {
          if (!emittedGroupIds.has(groupId)) {
            emittedGroupIds.add(groupId);
            const sortedMembers = [...groupMembers].sort((a, b) =>
              comparePoChronologicalForKt02Group(a.linkedPo, b.linkedPo)
            );
            result.push({
              kind: 'MERGED_GROUP',
              key: `merged-kt02-${groupId}`,
              groupId,
              members: sortedMembers,
            });
          }
          continue;
        }
      }

      result.push({
        kind: 'SINGLE',
        key: entry.id,
        entry,
      });
    }

    return result;
  }, [filteredEntries, poVisualMergeGroups, project]);

  const filterTabs: { id: Kt02UnifiedFilter; label: string; count: number }[] = useMemo(
    () => [
      { id: 'ALL', label: 'Tất cả', count: kt02Entries.length },
      {
        id: 'SUBCONTRACTOR',
        label: 'Nhà thầu phụ',
        count: kt02Entries.filter((e) => matchesKt02Filter(e, 'SUBCONTRACTOR')).length,
      },
      {
        id: 'LABOR',
        label: 'Tổ thợ - Nhân công',
        count: kt02Entries.filter((e) => matchesKt02Filter(e, 'LABOR')).length,
      },
      {
        id: 'MATERIAL',
        label: 'Vật tư',
        count: kt02Entries.filter((e) => matchesKt02Filter(e, 'MATERIAL')).length,
      },
      {
        id: 'OTHER',
        label: 'Chi phí khác',
        count: kt02Entries.filter((e) => matchesKt02Filter(e, 'OTHER')).length,
      },
    ],
    [kt02Entries]
  );

  const detailModalEntry = useMemo(
    () =>
      detailModalEntryId
        ? kt02Entries.find((e) => e.id === detailModalEntryId) ?? null
        : null,
    [detailModalEntryId, kt02Entries]
  );

  const handleOpenPartnerRecord = (
    entry: Kt02Entry,
    pipeline: Kt02PipelineState
  ) => {
    const linkedPo = pipeline.linkedPo ?? null;
    const primaryDntt =
      pipeline.pendingAccountantDntts[0] ??
      pipeline.paidDntts[0] ??
      pipeline.draftDntts[0] ??
      null;

    if (linkedPo && onOpenPoWorkspace) {
      onOpenPoWorkspace({
        poId: linkedPo.id,
        initialTab: 'DNTT',
        installmentId: primaryDntt?.installmentId ?? null,
      });
      return;
    }
    if (primaryDntt) {
      setActivePoDnttId(primaryDntt.id);
      return;
    }
    if (linkedPo && onJumpToPurchaseOrdersTab) {
      onJumpToPurchaseOrdersTab({ poId: linkedPo.id });
      return;
    }
    setDetailModalEntryId(entry.id);
  };

  // Notification Bell & Top Action Box 1-click direct jump: reset filters, scroll + highlight, and open exact ĐNTT/record modal
  useEffect(() => {
    if (!deepLinkEntityId || !deepLinkNonce) return;
    if (lastDeepLinkNonceRef.current === deepLinkNonce) return;
    lastDeepLinkNonceRef.current = deepLinkNonce;

    setOnlyMyActions(false);
    setCategoryFilter('ALL');
    setSearchQuery('');

    const matchedExp = (project.expenses ?? []).find((e) => e.id === deepLinkEntityId);
    const matchedAdv = (project.siteAdvances ?? []).find((a) => a.id === deepLinkEntityId);
    const matchedKt02 = (project.kt02Entries ?? []).find((k) => k.id === deepLinkEntityId);

    if (matchedExp) {
      scrollToAndHighlightDomId(`alert-target-legacy-expense-${matchedExp.id}`);
      if (Boolean(matchedExp.flowType) || Boolean(matchedExp.dntt)) {
        setActiveDnttExpenseId(matchedExp.id);
      }
    } else if (matchedAdv) {
      scrollToAndHighlightDomId(`alert-target-site-advance-${matchedAdv.id}`);
    } else if (matchedKt02) {
      scrollToAndHighlightDomId(
        `alert-target-kt02-${matchedKt02.id}`,
        `alert-target-kt02-mobile-${matchedKt02.id}`
      );
      const pipeline = resolveKt02PipelineState(matchedKt02, project);
      handleOpenPartnerRecord(matchedKt02, pipeline);
    } else {
      scrollToAndHighlightDomId(
        `alert-target-legacy-expense-${deepLinkEntityId}`,
        `alert-target-kt02-${deepLinkEntityId}`
      );
    }

    onConsumeDeepLink?.();
  }, [
    deepLinkEntityId,
    deepLinkNonce,
    project,
    onConsumeDeepLink,
  ]);

  const [auditRequestPoId, setAuditRequestPoId] = useState<string | null>(null);
  const duplicatePoStats = useMemo(
    () => getDuplicateVendorPoStats(project.purchaseOrders),
    [project.purchaseOrders]
  );

  const verifiedSpend = useMemo(
    () => computeVerifiedProjectSpendSummary(kt02Entries, project),
    [kt02Entries, project]
  );
  const totals = verifiedSpend.kt02Totals;

  const payment70 = useMemo(() => evaluatePayment70Milestone(project), [project]);
  const clientPaymentSummary = useMemo(
    () => calculateClientPaymentSchedule(project),
    [project]
  );
  const approvedOtherExpensesTotal = verifiedSpend.validOtherExpensesActualPaid;
  const tabAlerts = useMemo(
    () => evaluateExpensesTabAlerts(project, currentUser),
    [project, currentUser]
  );
  const visibleOtherExpenses = useMemo(() => {
    const base = !isGroup3Restricted
      ? project.expenses
      : project.expenses.filter(
          (e) =>
            ((e.enteredById && e.enteredById === currentUser.id) ||
              e.enteredBy === currentUser.name) &&
            e.category !== 'Chi phí ngoại giao'
        );
    if (!onlyMyActions) return base;
    return base.filter((e) => Boolean(otherExpActionReasonById[e.id]));
  }, [
    isGroup3Restricted,
    project.expenses,
    currentUser.id,
    currentUser.name,
    onlyMyActions,
    otherExpActionReasonById,
  ]);
  const activeDnttExpense = useMemo(
    () =>
      activeDnttExpenseId
        ? project.expenses.find((e) => e.id === activeDnttExpenseId) ?? null
        : null,
    [activeDnttExpenseId, project.expenses]
  );
  const activePoDntt = useMemo(
    () =>
      activePoDnttId
        ? (project.paymentRequests ?? []).find((r) => r.id === activePoDnttId) ?? null
        : null,
    [activePoDnttId, project.paymentRequests]
  );
  const initialBudget = getInitialBudgetTotal(project);
  const clientRevenueBar = useMemo(
    () => computeClientRevenueBarModel(clientPaymentSummary),
    [clientPaymentSummary]
  );
  const budgetUsageBar = useMemo(
    () =>
      computeBudgetUsageBarModel({
        totalBudget: initialBudget,
        actualSpent: verifiedSpend.actualSpent,
        totalCommittedSpend: verifiedSpend.totalCommittedSpend,
      }),
    [initialBudget, verifiedSpend.actualSpent, verifiedSpend.totalCommittedSpend]
  );
  const approverLabel = getKt02ApproverRoleLabel(project);
  const transferableTargets = useMemo(
    () => getTransferableTargetProjects(allProjects ?? [], project.id),
    [allProjects, project.id]
  );

  const auditTrailItems = useMemo(() => {
    const items: {
      id: string;
      kind: 'KT02' | 'OTHER_EXPENSE';
      state: 'DELETED' | 'TRANSFERRED_OUT';
      title: string;
      amount: number;
      actorName: string;
      timestamp?: string;
      reason?: string;
      targetProjectLabel?: string;
      domId: string;
    }[] = [];

    for (const entry of kt02Entries) {
      if (entry.recordState === 'DELETED' || entry.recordState === 'TRANSFERRED_OUT') {
        const linked = resolveLinkedPoForKt02Entry(entry, project);
        const m = computeKt02RowMetrics(entry, linked);
        const amount = m.hasFinalSettlement
          ? m.effectiveBaseline
          : m.contractValueAfterTax || m.paidTotal;
        items.push({
          id: `kt02-${entry.id}`,
          kind: 'KT02',
          state: entry.recordState,
          title: `${entry.vendorName} — ${entry.workScope}`,
          amount,
          actorName:
            entry.recordState === 'DELETED'
              ? entry.deletedByName || 'Quản lý'
              : entry.transferredByName || 'Quản lý',
          timestamp:
            entry.recordState === 'DELETED' ? entry.deletedAt : entry.transferredAt,
          reason:
            entry.recordState === 'DELETED' ? entry.deleteReason : entry.transferReason,
          targetProjectLabel:
            entry.recordState === 'TRANSFERRED_OUT'
              ? `${entry.transferredToProjectCode || ''} - ${entry.transferredToProjectName || ''}`
              : undefined,
          domId: `alert-target-kt02-${entry.id}`,
        });
      }
    }

    for (const exp of project.expenses) {
      if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') {
        items.push({
          id: `exp-${exp.id}`,
          kind: 'OTHER_EXPENSE',
          state: exp.recordState,
          title: `${exp.category}: ${exp.description}`,
          amount: calculateExpenseAfterTax(exp),
          actorName:
            exp.recordState === 'DELETED'
              ? exp.deletedByName || 'Quản lý'
              : exp.transferredByName || 'Quản lý',
          timestamp:
            exp.recordState === 'DELETED' ? exp.deletedAt : exp.transferredAt,
          reason:
            exp.recordState === 'DELETED' ? exp.deleteReason : exp.transferReason,
          targetProjectLabel:
            exp.recordState === 'TRANSFERRED_OUT'
              ? `${exp.transferredToProjectCode || ''} - ${exp.transferredToProjectName || ''}`
              : undefined,
          domId: `alert-target-legacy-expense-${exp.id}`,
        });
      }
    }

    return items.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }, [kt02Entries, project.expenses]);

  const openDeleteModal = (target: {
    kind: 'KT02' | 'OTHER_EXPENSE';
    id: string;
    title: string;
    subtitle: string;
    amount: number;
  }) => {
    setDeleteModalTarget(target);
    setDeleteReasonInput('');
    setDeleteModalError(null);
  };

  const openTransferModal = (target: {
    kind: 'KT02' | 'OTHER_EXPENSE';
    id: string;
    title: string;
    subtitle: string;
    amount: number;
  }) => {
    setTransferModalTarget(target);
    setTransferTargetProjectId(transferableTargets[0]?.id ?? '');
    setTransferReasonInput('');
    setTransferModalError(null);
  };

  const handleConfirmSoftDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteModalTarget) return;
    const reason = deleteReasonInput.trim();
    if (!reason) {
      setDeleteModalError('Vui lòng nhập Lý do xóa khoản chi phí.');
      return;
    }
    setSubmittingDelete(true);
    setDeleteModalError(null);
    const res =
      deleteModalTarget.kind === 'KT02'
        ? await onSoftDeleteKt02Entry?.(project.id, deleteModalTarget.id, reason)
        : await onSoftDeleteOtherExpense?.(project.id, deleteModalTarget.id, reason);
    setSubmittingDelete(false);
    if (res && res.ok === false) {
      setDeleteModalError(res.error || 'Không thể xóa khoản chi phí.');
      return;
    }
    setDeleteModalTarget(null);
    setFeedback({
      type: 'ok',
      text: `Đã chuyển khoản "${deleteModalTarget.title}" sang trạng thái ĐÃ XÓA (giữ hình ảnh lưu vết trên bảng, loại khỏi tổng chi & gửi thông báo cho các bên liên quan).`,
    });
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferModalTarget) return;
    if (!transferTargetProjectId) {
      setTransferModalError('Vui lòng chọn Dự án đích để điều chuyển.');
      return;
    }
    const reason = transferReasonInput.trim();
    if (!reason) {
      setTransferModalError('Vui lòng nhập Lý do điều chuyển dự án.');
      return;
    }
    setSubmittingTransfer(true);
    setTransferModalError(null);
    const res =
      transferModalTarget.kind === 'KT02'
        ? await onTransferKt02Entry?.(
            project.id,
            transferTargetProjectId,
            transferModalTarget.id,
            reason
          )
        : await onTransferOtherExpense?.(
            project.id,
            transferTargetProjectId,
            transferModalTarget.id,
            reason
          );
    setSubmittingTransfer(false);
    if (res && res.ok === false) {
      setTransferModalError(res.error || 'Không thể điều chuyển khoản chi phí.');
      return;
    }
    const dstProj = transferableTargets.find((p) => p.id === transferTargetProjectId);
    setTransferModalTarget(null);
    setFeedback({
      type: 'ok',
      text: `Đã điều chuyển "${transferModalTarget.title}" sang dự án ${dstProj ? `${dstProj.code} - ${dstProj.name}` : 'đích'} (giữ lưu vết tại dự án gốc, tự động cộng dồn & tính lại ngân sách/quỹ thưởng ở dự án đích).`,
    });
  };


  const openAccountantCreate = () => {
    setEditingEntryId(undefined);
    setAcctCategory('Nhà thầu phụ');
    setAcctVendor('');
    setAcctScope('');
    setAcctPreTax(0);
    setAcctVat(8);
    setAcctTncn(0);
    setAcctVariation(0);
    setAcctHasWarranty(true);
    setAcctWarrantyPct(5);
    setAcctNote('');
    setAccountantModalOpen(true);
  };

  const openAccountantEdit = (entry: Kt02Entry) => {
    setEditingEntryId(entry.id);
    setAcctCategory(entry.category);
    setAcctVendor(entry.vendorName);
    setAcctScope(entry.workScope);
    setAcctPreTax(entry.preTaxAmount);
    setAcctVat(entry.vatPercent);
    setAcctTncn(entry.tncnPercent);
    setAcctVariation(entry.variationAmount);
    setAcctHasWarranty(entry.hasWarrantyRetention);
    setAcctWarrantyPct(entry.warrantyPercent ?? 5);
    setAcctNote(entry.note);
    setAccountantModalOpen(true);
  };

  const handleAccountantSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onKt02AccountantUpsert?.(project.id, {
      id: editingEntryId,
      category: acctCategory,
      vendorName: acctVendor,
      workScope: acctScope,
      preTaxAmount: acctPreTax,
      vatPercent: acctVat,
      tncnPercent: acctTncn,
      variationAmount: acctVariation,
      hasWarrantyRetention: acctHasWarranty,
      warrantyPercent: acctWarrantyPct,
      note: acctNote,
    });
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu dòng KT-02.' });
      return;
    }
    setAccountantModalOpen(false);
    setFeedback({
      type: 'ok',
      text: editingEntryId
        ? 'Đã cập nhật số liệu KT-02 và gắn cảnh báo lịch sử chỉnh sửa (⚠️).'
        : 'Đã thêm dòng công nợ mới vào bảng Form KT-02.',
    });
  };

  const openFieldModal = (mode: 'SUPERVISOR' | 'PURCHASING') => {
    setFieldModalMode(mode);
    setFieldCategory(
      mode === 'SUPERVISOR' ? 'Tổ thợ - Nhân công' : 'Vật tư - Thiết bị đặt mua'
    );
    setFieldVendor('');
    setFieldScope('');
    setFieldPreTax(0);
    setFieldHasAdvance(true);
    setFieldAdvancePct(30);
    setFieldNote('');
  };

  const handleFieldRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onKt02FieldRequest?.(project.id, {
      category: fieldCategory,
      vendorName: fieldVendor,
      workScope: fieldScope,
      preTaxAmount: fieldPreTax,
      hasAdvance: fieldHasAdvance,
      advancePercent: fieldHasAdvance ? fieldAdvancePct : 0,
      note: fieldNote,
    });
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể gửi yêu cầu Kế toán.' });
      return;
    }
    setFieldModalMode(null);
    setFeedback({
      type: 'ok',
      text: 'Đã ghi nhận yêu cầu với trạng thái "Chờ Purchasing lập PO & HĐ". Sau khi Purchasing hoàn tất PO & ĐNTT mới chuyển sang Kế toán đi tiền.',
    });
  };

  const handleAddInstallmentSubmit = async (entry: Kt02Entry) => {
    const draft = instDraftMap[entry.id] ?? {
      label: `Lần ${entry.installments.length + 1}`,
      amount: entry.requestedAdvanceAmount > 0 && entry.installments.length === 0
        ? entry.requestedAdvanceAmount
        : 0,
      date: new Date().toISOString().slice(0, 10),
      note: '',
    };
    const res = await onKt02AddInstallment?.(project.id, entry.id, draft);
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể thêm đợt thanh toán.' });
      return;
    }
    setInstDraftMap((prev) => ({
      ...prev,
      [entry.id]: {
        label: `Lần ${entry.installments.length + 2}`,
        amount: 0,
        date: new Date().toISOString().slice(0, 10),
        note: '',
      },
    }));
    setFeedback({ type: 'ok', text: `Đã ghi nhận đợt thanh toán cho ${entry.vendorName}.` });
  };

  const handleConfirmSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingEntry) return;
    const res = await onKt02SettleEntry?.(
      project.id,
      settlingEntry.id,
      settleAmountInput
    );
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể chốt quyết toán.' });
      return;
    }
    setSettlingEntry(null);
    setFeedback({
      type: 'ok',
      text: 'Đã chốt Giá trị Quyết toán chính thức và cộng vào tổng chi phí thực tế dự án.',
    });
  };

  const handleAddVariationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varTitle.trim() || varAmount === 0) return;
    await onAddVariation(project.id, {
      id: `var-${Date.now()}`,
      title: varTitle.trim(),
      amount: Math.round(varAmount),
      createdAt: new Date().toISOString().slice(0, 10),
      createdBy: currentUser.name,
      note: varNote.trim(),
    });
    setVarTitle('');
    setVarAmount(0);
    setVarNote('');
    setShowVariationForm(false);
    setFeedback({ type: 'ok', text: 'Đã bổ sung phụ lục phát sinh hợp đồng CĐT.' });
  };

  const handleOtherExpenseReceiptUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingOtherExpReceipt(true);
    setOtherExpAiProgressText('Đang tải hóa đơn / chứng từ...');
    setOtherExpAiNotice(null);
    setOtherExpFormError(null);
    const fileArr = Array.from(files);
    const uploaded: OtherExpenseAttachment[] = [];
    for (const file of fileArr) {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadingOtherExpReceipt(false);
        setOtherExpAiProgressText('');
        const msg = res.error || `Không thể tải lên chứng từ ${file.name}.`;
        setOtherExpFormError(msg);
        setFeedback({ type: 'err', text: msg });
        return;
      }
      uploaded.push({
        id: `exp-att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: res.fileName || file.name,
        url: res.publicUrl,
        fileType: file.type,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.name,
      });
    }
    setOtherExpAttachments((prev) => [...prev, ...uploaded]);

    // Tự động đọc chứng từ / hóa đơn VAT đầu tiên vừa tải để gợi ý thông tin còn trống
    const firstScanFile = fileArr[0];
    if (firstScanFile) {
      try {
        setOtherExpAiProgressText('AI đang đọc hóa đơn VAT / biên lai...');
        const aiRes = await extractReceiptWithAi(firstScanFile, (p) =>
          setOtherExpAiProgressText(p.message)
        );
        if (aiRes.ok && aiRes.data) {
          const ext = aiRes.data;
          if (!otherExpDesc.trim() && ext.description) {
            setOtherExpDesc(ext.description);
          }
          if (otherExpPreTax <= 0 && ext.amount > 0) {
            setOtherExpPreTax(ext.amount);
          }
          const todayIso = new Date().toISOString().slice(0, 10);
          if (ext.date && otherExpDate === todayIso) {
            setOtherExpDate(ext.date);
          }
          setOtherExpAiNotice(
            `✨ AI đã đọc nhanh chứng từ "${firstScanFile.name}" và hỗ trợ điền các mục còn trống.`
          );
        }
      } catch {
        // Bỏ qua lỗi OCR phụ trợ, file chứng từ vẫn đã được lưu thành công
      }
    }

    setUploadingOtherExpReceipt(false);
    setOtherExpAiProgressText('');
  };

  const handleOpenTaxFeeQuickAdd = (exp: ExpenseItem, expAfterTax: number) => {
    if (!canAccountantRecordTaxOrInternal) return;
    if (taxFeeTargetExpId === exp.id) {
      setTaxFeeTargetExpId(null);
      setTaxFeeError(null);
      return;
    }
    setTaxFeeTargetExpId(exp.id);
    setTaxFeeCategory('Nộp Thuế TNCN');
    setTaxFeeAmount(Math.max(0, Math.round(expAfterTax * 0.1)));
    setTaxFeeVoucher('');
    setTaxFeeError(null);
  };

  const handleSubmitTaxFeeQuickAdd = async (parentExp: ExpenseItem) => {
    if (!canAccountantRecordTaxOrInternal) {
      setTaxFeeError(internalExpenseLockReason);
      return;
    }
    const cleanAmount = Math.round(Number(taxFeeAmount) || 0);
    if (cleanAmount <= 0) {
      setTaxFeeError('Vui lòng nhập số tiền thực tế > 0 VNĐ.');
      return;
    }
    setSavingTaxFee(true);
    setTaxFeeError(null);
    const todayIso = new Date().toISOString().slice(0, 10);
    const voucherText = taxFeeVoucher.trim();
    const newItem: ExpenseItem = {
      id: `exp-tax-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      category: taxFeeCategory,
      description: `${taxFeeCategory} — ${parentExp.description}`,
      preTaxAmount: cleanAmount,
      vatPercent: 0,
      tncnPercent: 0,
      approvalStatus: 'Đã duyệt',
      enteredBy: currentUser.name,
      enteredById: currentUser.id,
      enteredByRole: currentUser.role,
      accountantCompletedByName: currentUser.name,
      accountantCompletedAt: todayIso,
      attachmentName: voucherText || 'Hạch toán trực tiếp (Không CK cá nhân)',
      date: todayIso,
      flowType: 'COMPANY_PREPAID',
      workflowStatus: 'COMPLETED',
      companyPrepaidDate: todayIso,
      companyPrepaidVoucher: voucherText || undefined,
      note: voucherText
        ? `Chứng từ / Ghi chú: ${voucherText} (Gắn với khoản: ${parentExp.description})`
        : `Hạch toán trực tiếp gắn với khoản: ${parentExp.description}`,
      linkedExpenseId: parentExp.id,
      isNoPersonalTransfer: true,
    };
    const res = await onAddExpense(project.id, newItem);
    setSavingTaxFee(false);
    if (res && res.ok === false) {
      setTaxFeeError(res.error || 'Không thể lưu khoản Thuế TNCN / Phí hóa đơn.');
      return;
    }
    setTaxFeeTargetExpId(null);
    setTaxFeeVoucher('');
    setFeedback({
      type: 'ok',
      text: `Đã hạch toán ${taxFeeCategory} (${formatVND(cleanAmount)}) trực tiếp vào tổng chi phí dự án (Không tạo lệnh chuyển tiền cá nhân).`,
    });
  };

  const handleAddOtherExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtherExpFormError(null);
    const isDirectAccounting =
      canManageAllExpenses &&
      DIRECT_ACCOUNTING_CATEGORIES.has(otherExpCategory);

    if (isDirectAccounting && isInternalExpenseLocked) {
      setOtherExpFormError(internalExpenseLockReason);
      setFeedback({ type: 'err', text: internalExpenseLockReason });
      return;
    }

    if (!otherExpDesc.trim() || otherExpPreTax <= 0) {
      const msg = 'Vui lòng nhập nội dung khoản chi và số tiền > 0.';
      setOtherExpFormError(msg);
      setFeedback({ type: 'err', text: msg });
      return;
    }

    if (isDirectAccounting) {
      setSavingOtherExp(true);
      const primaryAtt = otherExpAttachments[0];
      const entryDate = otherExpDate || new Date().toISOString().slice(0, 10);
      const directItem: ExpenseItem = {
        id: `exp-dir-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        category: otherExpCategory,
        description: otherExpDesc.trim(),
        preTaxAmount: Math.round(otherExpPreTax),
        vatPercent: Math.max(0, Number(otherExpVat) || 0),
        tncnPercent: Math.max(0, Number(otherExpTncn) || 0),
        approvalStatus: 'Đã duyệt',
        enteredBy: currentUser.name,
        enteredById: currentUser.id,
        enteredByRole: currentUser.role,
        accountantCompletedByName: currentUser.name,
        accountantCompletedAt: new Date().toISOString().slice(0, 10),
        attachmentName: primaryAtt?.name || 'Hạch toán trực tiếp (Không CK cá nhân)',
        attachmentUrl: primaryAtt?.url || undefined,
        date: entryDate,
        flowType: 'COMPANY_PREPAID',
        workflowStatus: 'COMPLETED',
        companyPrepaidDate: otherExpPrepaidDate || entryDate,
        companyPrepaidVoucher: otherExpPrepaidVoucher.trim() || undefined,
        note: otherExpNote.trim() || undefined,
        receiptAttachments: otherExpAttachments,
        isNoPersonalTransfer: true,
      };
      const res = await onAddExpense(project.id, directItem);
      setSavingOtherExp(false);
      if (res && res.ok === false) {
        const msg = res.error || 'Không thể lưu khoản hạch toán trực tiếp.';
        setOtherExpFormError(msg);
        setFeedback({ type: 'err', text: msg });
        return;
      }
      setOtherExpDesc('');
      setOtherExpPreTax(0);
      setOtherExpVat(0);
      setOtherExpTncn(0);
      setOtherExpPrepaidVoucher('');
      setOtherExpNote('');
      setOtherExpAttachments([]);
      setShowOtherExpenseForm(false);
      setFeedback({
        type: 'ok',
        text: `Đã hạch toán trực tiếp "${directItem.category}" vào tổng chi phí dự án (Không tạo lệnh chi cá nhân).`,
      });
      return;
    }

    if (otherExpFlowType === 'COMPANY_PREPAID' && !otherExpPrepaidDate.trim()) {
      const msg = 'TH2 bắt buộc nhập ngày Công ty đã chi trước để Kế toán đối chiếu sổ quỹ.';
      setOtherExpFormError(msg);
      setFeedback({ type: 'err', text: msg });
      return;
    }
    if (
      otherExpFlowType === 'PERSONAL_REIMBURSEMENT' &&
      otherExpAttachments.length === 0
    ) {
      const msg =
        'TH3 bắt buộc phải tải lên ít nhất 1 ảnh hóa đơn / biên lai / chứng từ trước khi gửi.';
      setOtherExpFormError(msg);
      setFeedback({ type: 'err', text: msg });
      return;
    }

    setSavingOtherExp(true);
    let res: { ok: boolean; error?: string } | void;
    if (onCreateThreeFlowExpense) {
      res = await onCreateThreeFlowExpense(project.id, {
        category: otherExpCategory,
        description: otherExpDesc.trim(),
        date: otherExpDate || new Date().toISOString().slice(0, 10),
        preTaxAmount: Math.round(otherExpPreTax),
        vatPercent: Math.max(0, Number(otherExpVat) || 0),
        tncnPercent: Math.max(0, Number(otherExpTncn) || 0),
        flowType: otherExpFlowType,
        companyPrepaidDate:
          otherExpFlowType === 'COMPANY_PREPAID' ? otherExpPrepaidDate : undefined,
        companyPrepaidVoucher:
          otherExpFlowType === 'COMPANY_PREPAID'
            ? otherExpPrepaidVoucher.trim() || undefined
            : undefined,
        recipientName: otherExpRecipientName.trim() || currentUser.name,
        bankAccountNumber: otherExpBankAccount.trim() || undefined,
        bankName: otherExpBankName.trim() || undefined,
        note: otherExpNote.trim() || undefined,
        receiptAttachments: otherExpAttachments,
      });
    } else {
      const primaryAtt = otherExpAttachments[0];
      const fallbackItem: ExpenseItem = {
        id: `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        category: otherExpCategory,
        description: otherExpDesc.trim(),
        preTaxAmount: Math.round(otherExpPreTax),
        vatPercent: Math.max(0, Number(otherExpVat) || 0),
        tncnPercent: Math.max(0, Number(otherExpTncn) || 0),
        approvalStatus: canManageAllExpenses ? 'Đã duyệt' : 'Chờ duyệt',
        enteredBy: currentUser.name,
        enteredById: currentUser.id,
        enteredByRole: currentUser.role,
        attachmentName: primaryAtt?.name || 'Không đính kèm chứng từ',
        attachmentUrl: primaryAtt?.url || undefined,
        date: otherExpDate || new Date().toISOString().slice(0, 10),
        flowType: otherExpFlowType,
        receiptAttachments: otherExpAttachments,
      };
      res = await onAddExpense(project.id, fallbackItem);
    }

    setSavingOtherExp(false);
    if (res && res.ok === false) {
      const msg = res.error || 'Không thể lưu đề xuất chi phí khác.';
      setOtherExpFormError(msg);
      setFeedback({ type: 'err', text: msg });
      return;
    }

    setOtherExpDesc('');
    setOtherExpPreTax(0);
    setOtherExpVat(0);
    setOtherExpTncn(0);
    setOtherExpPrepaidVoucher('');
    setOtherExpNote('');
    setOtherExpAttachments([]);
    setShowOtherExpenseForm(false);
    setFeedback({
      type: 'ok',
      text:
        otherExpFlowType === 'PERSONAL_REIMBURSEMENT'
          ? 'Đã gửi Đề nghị hoàn ứng (TH3) kèm chứng từ tới Kế toán kiểm tra.'
          : otherExpFlowType === 'COMPANY_PREPAID'
          ? canManageAllExpenses
            ? 'Đã xác nhận khoản Công ty chi trước (TH2) — Chuyển Kế toán ghi nhận hạch toán.'
            : 'Đã gửi lệnh hợp thức hóa khoản Công ty chi trước (TH2) chờ Lãnh đạo xác nhận.'
          : canManageAllExpenses
          ? 'Đã duyệt xin chi (TH1) — Chuyển Kế toán lập ĐNTT & Giải ngân.'
          : 'Đã gửi lệnh xin chi mới (TH1) chờ Giám đốc / GĐDA phê duyệt.',
    });
  };

  const handleResubmitUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingResubmit(true);
    const uploaded: OtherExpenseAttachment[] = [];
    for (const file of Array.from(files)) {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadingResubmit(false);
        setFeedback({ type: 'err', text: res.error || 'Không thể tải lên chứng từ bổ sung.' });
        return;
      }
      uploaded.push({
        id: `exp-resub-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: res.fileName || file.name,
        url: res.publicUrl,
        fileType: file.type,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.name,
      });
    }
    setUploadingResubmit(false);
    setResubmitAttachments((prev) => [...prev, ...uploaded]);
  };

  const handleSaveExpenseTax = async (expenseId: string) => {
    const res = await onUpdateTaxRates(
      project.id,
      expenseId,
      Math.max(0, Number(editTaxVat) || 0),
      Math.max(0, Number(editTaxTncn) || 0)
    );
    if (res && res.ok === false) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể cập nhật thuế suất.',
      });
      return;
    }
    setEditingTaxExpId(null);
    setFeedback({ type: 'ok', text: 'Đã cập nhật VAT / TNCN cho khoản chi.' });
  };

  const handleExportKt02Excel = () => {
    const exported = exportKt02ExcelFile(project, {
      kt02Entries,
      currentUser,
    });
    setFeedback({
      type: 'ok',
      text: `Đã xuất file chuẩn FORM KT-02: ${exported.fileName} (${exported.items.length} hạng mục).`,
    });
  };

  const renderStatusText = (entry: Kt02Entry, pipeline: Kt02PipelineState) => {
    if (entry.recordState === 'DELETED') {
      return (
        <span className="inline-flex items-center rounded px-2 py-0.5 bg-rose-100 border border-rose-300 text-rose-800 font-bold text-[11px] leading-snug">
          Đã xóa (Lưu vết)
        </span>
      );
    }
    if (entry.recordState === 'TRANSFERRED_OUT') {
      return (
        <span className="inline-flex items-center rounded px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[11px] leading-snug">
          Đã điều chuyển đi
        </span>
      );
    }
    switch (pipeline.stage) {
      case 'WAITING_PURCHASING_PO':
        return (
          <span
            data-testid={`kt02-status-badge-${entry.id}`}
            className="inline-flex items-center rounded px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[11px] leading-snug"
          >
            {pipeline.label}
          </span>
        );
      case 'PO_READY_WAITING_DNTT': {
        const isLockedWaitingApproval = pipeline.label.startsWith('🔒');
        return (
          <span
            data-testid={`kt02-status-badge-${entry.id}`}
            className={`inline-flex items-center rounded px-2 py-0.5 font-bold text-[11px] leading-snug ${
              isLockedWaitingApproval
                ? 'bg-amber-50 border border-amber-300 text-amber-950'
                : 'bg-sky-100 border border-sky-300 text-sky-900'
            }`}
          >
            {pipeline.label}
          </span>
        );
      }
      case 'READY_FOR_ACCOUNTANT':
        return (
          <span
            data-testid={`kt02-status-badge-${entry.id}`}
            className="inline-flex items-center rounded px-2 py-0.5 bg-indigo-100 border border-indigo-400 text-indigo-950 font-bold text-[11px] leading-snug"
          >
            {pipeline.label}
          </span>
        );
      case 'PAID_OR_ADVANCE':
        return (
          <span
            data-testid={`kt02-status-badge-${entry.id}`}
            className="inline-flex items-center rounded px-2 py-0.5 bg-emerald-100 border border-emerald-300 text-emerald-900 font-bold text-[11px] leading-snug"
          >
            {pipeline.label}
          </span>
        );
    }
  };

  if (isGroup3Restricted) {
    return (
      <div className="space-y-5" data-testid="expenses-group3-restricted-view">
        {/* Nhóm 3 (Giám sát & Purchasing): Chỉ hiển thị Bảng Theo dõi Tạm ứng & Hoàn ứng Công trường của tôi */}
        <SiteAdvanceSettlementPanel
          project={project}
          currentUser={currentUser}
          onCreateSiteAdvance={onCreateSiteAdvance}
          onReviewSiteAdvance={onReviewSiteAdvance}
          onDisburseSiteAdvance={onDisburseSiteAdvance}
          onSaveSiteAdvanceDraft={onSaveSiteAdvanceDraft}
          onSubmitSiteAdvanceSettlement={onSubmitSiteAdvanceSettlement}
          onReconcileSiteAdvance={onReconcileSiteAdvance}
          onCreateFieldPoProposal={onCreateFieldPoProposal}
          onReviewFieldPoProposalAdvance={onReviewFieldPoProposalAdvance}
          onJumpToPurchaseOrdersTab={onJumpToPurchaseOrdersTab}
          onCreateAdHocPaymentRequest={onCreateAdHocPaymentRequest}
          actionReasonByAdvanceId={advanceActionReasonById}
          onlyShowActionable={onlyMyActions}
          onToggleOnlyShowActionable={() => setOnlyMyActions((v) => !v)}
          actionableCount={myExpenseActionItems.length}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KHU VỰC KÉO THẢ & ĐỐI SOÁT BIÊN LAI CHUYỂN KHOẢN NGÂN HÀNG */}
      <ProjectBankReceiptDropzone
        project={project}
        allProjects={allProjects && allProjects.length > 0 ? allProjects : [project]}
        currentUser={currentUser}
        onAddExpense={onAddExpense}
        onKt02AddInstallment={onKt02AddInstallment}
        onKt02AccountantUpsert={onKt02AccountantUpsert}
        onJumpToPurchaseOrdersTab={
          onJumpToPurchaseOrdersTab ? () => onJumpToPurchaseOrdersTab() : undefined
        }
      />

      {/* TOP HEADER BAR + 4 SUMMARY KPI CARDS */}
      <div
        id="alert-target-kt02-summary"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">
              Chi phí &amp; Công nợ Dự án (KT-02)
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
              <span>{totals.rowCount} hạng mục</span>
              <span aria-hidden="true">·</span>
              <span>
                Duyệt chi: <strong className="text-slate-700">{approverLabel}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            {canShowKt02Import && (
              <button
                type="button"
                data-testid="import-kt02-excel-btn"
                onClick={() => setShowKt02ImportModal(true)}
                title="Import nhanh dữ liệu công nợ & thanh toán từ File Excel Form KT-02"
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>Import KT-02</span>
              </button>
            )}

            <button
              type="button"
              data-testid="export-kt02-excel-btn"
              onClick={handleExportKt02Excel}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                !canShowKt02Import
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
                  : 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
              }`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Xuất Excel</span>
            </button>
          </div>
        </div>

        {/* 2 Khối Biểu Đồ Thanh Kép Dải Màu Mượt: Thực thu CĐT & Dự toán Chi (Thực chi / Dự chi) */}
        <div
          data-testid="expenses-dual-bar-summary"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4"
        >
          {/* Khối 1: THỰC THU CHỦ ĐẦU TƯ (CĐT) — Dải chuyển màu mượt liên tục */}
          <div
            data-testid="expenses-dual-bar-client-revenue"
            className="border border-slate-300 rounded-md overflow-hidden bg-white"
          >
            <div className="bg-slate-50 border-b border-slate-300 px-3.5 py-2.5 grid grid-cols-[auto_1fr] sm:grid-cols-[116px_1fr_116px] items-center gap-2">
              <span className="text-[11px] font-bold tracking-wider text-slate-500 whitespace-nowrap">
                THỰC THU CĐT
              </span>
              <span
                data-testid="client-revenue-total-value"
                className="text-center font-mono-tabular text-base sm:text-[17px] font-extrabold text-slate-900 tracking-tight whitespace-nowrap"
              >
                {formatBarVnd(clientRevenueBar.totalContractValue)}
              </span>
              <span className="hidden sm:block" aria-hidden="true" />
            </div>

            <div
              className="relative h-[44px] w-full bg-slate-100 overflow-hidden"
              role="img"
              aria-label={`Thực thu CĐT: ${formatBarVnd(clientRevenueBar.totalReceived)}${
                clientRevenueBar.totalDeductions > 0
                  ? ` + Bù trừ: ${formatBarVnd(clientRevenueBar.totalDeductions)} = ${formatBarVnd(
                      clientRevenueBar.totalSettledWithClient
                    )}`
                  : ''
              } trên tổng ${formatBarVnd(clientRevenueBar.totalContractValue)}`}
              title={
                clientRevenueBar.totalDeductions > 0
                  ? `Đã thực nhận: ${formatBarVnd(clientRevenueBar.totalReceived)} + Khấu trừ / Bù trừ CĐT: ${formatBarVnd(
                      clientRevenueBar.totalDeductions
                    )} = Tổng đã tất toán CĐT: ${formatBarVnd(
                      clientRevenueBar.totalSettledWithClient
                    )} / ${formatBarVnd(clientRevenueBar.totalContractValue)} (${Math.round(
                      clientRevenueBar.filledWidthPercent * 10
                    ) / 10}%)`
                  : `Thực thu CĐT: ${formatBarVnd(clientRevenueBar.totalReceived)} / ${formatBarVnd(
                      clientRevenueBar.totalContractValue
                    )} (${Math.round(clientRevenueBar.filledWidthPercent * 10) / 10}%)`
              }
            >
              {clientRevenueBar.segments.length === 0 ? (
                <div
                  className="w-full h-full flex items-center justify-center font-mono-tabular text-xs font-semibold text-slate-400"
                  title="Chưa ghi nhận đợt thu tiền nào từ Chủ đầu tư"
                >
                  0 đ
                </div>
              ) : (
                <>
                  {/* Lớp dải chuyển màu mượt liên tục (Cam -> Vàng -> Xanh lá) trải trên toàn bộ phần đã tất toán với CĐT (Thực nhận + Khấu trừ/Bù trừ) */}
                  <div
                    data-testid="client-revenue-gradient-fill"
                    data-filled-percent={Math.round(clientRevenueBar.filledWidthPercent * 10) / 10}
                    className="absolute inset-0 pointer-events-none transition-[clip-path] duration-300"
                    style={{
                      backgroundImage:
                        'linear-gradient(90deg, #f97316 0%, #facc15 50%, #84cc16 100%)',
                      clipPath: `inset(0 ${Math.max(0, 100 - clientRevenueBar.filledWidthPercent)}% 0 0)`,
                    }}
                  />
                  {/* Các mốc số tiền Đợt 1, Đợt 2, Đợt cuối và nhãn Bù trừ (nếu có) nằm gọn trên dải màu mượt */}
                  <div className="relative z-10 h-full w-full flex items-stretch">
                    <div
                      className="h-full flex items-stretch shrink-0"
                      style={{ width: `${clientRevenueBar.filledWidthPercent}%` }}
                    >
                      {clientRevenueBar.segments
                        .filter((seg) => !seg.isDeduction || clientRevenueBar.filledWidthPercent >= 24)
                        .map((seg) =>
                          seg.isDeduction ? (
                            <div
                              key={seg.key}
                              data-testid={`client-revenue-segment-${seg.key}`}
                              title={`${seg.label}: -${formatBarVnd(seg.amount)} (${seg.rawPercent}% giá trị QT CĐT)`}
                              className="h-full shrink-0 flex items-center justify-center px-2 border-l border-slate-900/15 bg-slate-950/10"
                            >
                              <span className="font-mono-tabular text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap [text-shadow:0_1px_0_rgba(255,255,255,0.45)]">
                                {seg.displayText ?? `Bù trừ: -${formatBarVnd(seg.amount)}`}
                              </span>
                            </div>
                          ) : (
                            <div
                              key={seg.key}
                              data-testid={`client-revenue-segment-${seg.key}`}
                              style={{
                                flexGrow: Math.max(seg.widthPercent, 1),
                                flexBasis: 0,
                              }}
                              title={`${seg.label}: ${formatBarVnd(seg.amount)} (${seg.rawPercent}%)`}
                              className={`h-full min-w-0 flex items-center justify-center overflow-hidden ${
                                clientRevenueBar.segments.length >= 4 ? 'px-1' : 'px-1.5'
                              }`}
                            >
                              <span
                                className={`font-mono-tabular font-extrabold text-slate-950 leading-none truncate [text-shadow:0_1px_0_rgba(255,255,255,0.45)] ${
                                  clientRevenueBar.segments.length >= 4
                                    ? 'text-[11px]'
                                    : 'text-xs sm:text-[13px]'
                                }`}
                              >
                                {formatBarVnd(seg.amount)}
                              </span>
                            </div>
                          )
                        )}
                    </div>
                    {clientRevenueBar.filledWidthPercent < 24 &&
                      clientRevenueBar.segments
                        .filter((seg) => seg.isDeduction)
                        .map((seg) => (
                          <div
                            key={seg.key}
                            data-testid={`client-revenue-segment-${seg.key}`}
                            title={`${seg.label}: -${formatBarVnd(seg.amount)} (${seg.rawPercent}% giá trị QT CĐT)`}
                            className="h-full shrink-0 flex items-center px-2.5"
                          >
                            <span className="font-mono-tabular text-[11px] font-extrabold text-slate-800 leading-none whitespace-nowrap">
                              {seg.displayText ?? `Bù trừ: -${formatBarVnd(seg.amount)}`}
                            </span>
                          </div>
                        ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Khối 2: DỰ TOÁN CHI — Dải chuyển màu mượt Xanh -> Vàng -> Đỏ, tách riêng Thực chi & Dự chi */}
          <div
            data-testid="expenses-dual-bar-budget-usage"
            className={`border rounded-md overflow-hidden bg-white ${
              budgetUsageBar.isOverBudget ? 'border-red-500' : 'border-slate-300'
            }`}
          >
            <div className="bg-slate-50 border-b border-slate-300 px-3.5 py-2.5 grid grid-cols-[auto_1fr] sm:grid-cols-[116px_1fr_116px] items-center gap-2">
              <span className="text-[11px] font-bold tracking-wider text-slate-500 whitespace-nowrap">
                DỰ TOÁN CHI
              </span>
              <span
                data-testid="budget-usage-total-value"
                className="text-center font-mono-tabular text-base sm:text-[17px] font-extrabold text-slate-900 tracking-tight whitespace-nowrap"
              >
                {formatBarVnd(budgetUsageBar.totalBudget)}
              </span>
              <span className="hidden sm:block" aria-hidden="true" />
            </div>

            <div
              className={`relative w-full bg-slate-100 overflow-hidden ${
                budgetUsageBar.labelLayoutMode === 'BELOW_BAR' ? 'h-[34px]' : 'h-[44px]'
              }`}
              role="img"
              aria-label={`${budgetUsageBar.actualLabelText} · ${budgetUsageBar.projectedLabelText} trên dự toán ${formatBarVnd(budgetUsageBar.totalBudget)}`}
              title={`${budgetUsageBar.actualLabelText} (${budgetUsageBar.actualRawPercent}% — PO/KT-02: ${formatBarVnd(verifiedSpend.financials.group1PoActualPaid)} · Tạm ứng/Ngoài CT: ${formatBarVnd(verifiedSpend.financials.group2TotalPaid)} · Nội bộ: ${formatBarVnd(verifiedSpend.financials.group3InternalExpensesPaid)} · Thuế/Phí HĐ: ${formatBarVnd(verifiedSpend.financials.group4TaxAndInvoiceFeesPaid)}) + ${budgetUsageBar.projectedLabelText} (${budgetUsageBar.projectedRawPercent}%) = ${formatBarVnd(budgetUsageBar.totalCommittedSpend)} (${budgetUsageBar.totalUtilizationPercent}% dự toán${budgetUsageBar.isOverBudget ? ` · Vượt ${formatBarVnd(budgetUsageBar.overBudgetAmount)}` : ''})`}
            >
              {budgetUsageBar.labelLayoutMode === 'EMPTY' ? (
                <div className="w-full h-full flex items-center justify-center font-mono-tabular text-xs font-semibold text-slate-400">
                  0 đ
                </div>
              ) : (
                <>
                  {/* Phần A (Bên trái — Thực chi): Dải màu gradient đậm nét cố định theo 100% chiều rộng Dự toán */}
                  {budgetUsageBar.actualWidthPercent > 0 && (
                    <div
                      data-testid="budget-bar-actual-fill"
                      className="absolute inset-0 pointer-events-none transition-[clip-path] duration-300"
                      style={{
                        backgroundImage:
                          'linear-gradient(90deg, #22c55e 0%, #eab308 65%, #ef4444 100%)',
                        clipPath: `inset(0 ${Math.max(0, 100 - budgetUsageBar.actualWidthPercent)}% 0 0)`,
                      }}
                    />
                  )}

                  {/* Phần B (Nối tiếp bên phải Phần A — Dự chi): Dải gradient mờ + sọc chéo phân biệt */}
                  {budgetUsageBar.projectedWidthPercent > 0 && (
                    <div
                      data-testid="budget-bar-projected-fill"
                      className="absolute inset-0 pointer-events-none opacity-65 transition-[clip-path] duration-300"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-45deg, rgba(255,255,255,0.32) 0px, rgba(255,255,255,0.32) 4px, transparent 4px, transparent 8px), linear-gradient(90deg, #22c55e 0%, #eab308 65%, #ef4444 100%)',
                        clipPath: `inset(0 ${Math.max(0, 100 - budgetUsageBar.totalFillPercent)}% 0 ${budgetUsageBar.actualWidthPercent}%)`,
                      }}
                    />
                  )}

                  {/* Chế độ SEPARATE (Cả 2 vùng >= 38%): Nhãn đầy đủ trực tiếp trên dải màu, KHÔNG bao giờ dùng truncate */}
                  {budgetUsageBar.labelLayoutMode === 'SEPARATE' && (
                    <div className="relative z-10 h-full w-full flex items-stretch">
                      {budgetUsageBar.actualSpent > 0 && (
                        <div
                          data-testid="budget-bar-actual-label"
                          style={{ width: `${budgetUsageBar.actualWidthPercent}%` }}
                          className="h-full flex items-center justify-center px-1.5"
                        >
                          <span
                            className={`font-mono-tabular text-xs sm:text-sm font-extrabold leading-none whitespace-nowrap ${
                              budgetUsageBar.isOverBudget && budgetUsageBar.actualWidthPercent >= 80
                                ? 'text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.4)]'
                                : 'text-slate-950 [text-shadow:0_1px_0_rgba(255,255,255,0.45)]'
                            }`}
                          >
                            {budgetUsageBar.actualLabelText}
                          </span>
                        </div>
                      )}

                      {budgetUsageBar.projectedPayable > 0 && (
                        <div
                          data-testid="budget-bar-projected-label"
                          style={{ width: `${budgetUsageBar.projectedWidthPercent}%` }}
                          className="h-full flex items-center justify-center px-1.5"
                        >
                          <span className="font-mono-tabular text-xs sm:text-sm font-extrabold leading-none whitespace-nowrap text-slate-950 [text-shadow:0_1px_0_rgba(255,255,255,0.55)]">
                            {budgetUsageBar.projectedLabelText}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Chế độ BELOW_BAR: Bên trong thanh chỉ hiển thị % gọn khi vùng đủ rộng (>= 12%), toàn bộ số tiền hiển thị trọn vẹn ngay dưới thanh */}
                  {budgetUsageBar.labelLayoutMode === 'BELOW_BAR' && (
                    <div className="relative z-10 h-full w-full flex items-stretch">
                      {budgetUsageBar.actualWidthPercent > 0 && (
                        <div
                          style={{ width: `${budgetUsageBar.actualWidthPercent}%` }}
                          className="h-full flex items-center justify-center px-1"
                        >
                          {budgetUsageBar.actualWidthPercent >= 12 && (
                            <span
                              className={`font-mono-tabular text-[11px] font-extrabold leading-none whitespace-nowrap ${
                                budgetUsageBar.isOverBudget && budgetUsageBar.actualWidthPercent >= 80
                                  ? 'text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.4)]'
                                  : 'text-slate-950 [text-shadow:0_1px_0_rgba(255,255,255,0.5)]'
                              }`}
                            >
                              {budgetUsageBar.actualRawPercent}%
                            </span>
                          )}
                        </div>
                      )}
                      {budgetUsageBar.projectedWidthPercent > 0 && (
                        <div
                          style={{ width: `${budgetUsageBar.projectedWidthPercent}%` }}
                          className="h-full flex items-center justify-center px-1"
                        >
                          {budgetUsageBar.projectedWidthPercent >= 12 && (
                            <span className="font-mono-tabular text-[11px] font-extrabold leading-none whitespace-nowrap text-slate-950 [text-shadow:0_1px_0_rgba(255,255,255,0.55)]">
                              {budgetUsageBar.projectedRawPercent}%
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Dải nhãn đầy đủ dưới thanh khi vùng màu hẹp (< 38%): đảm bảo 100% không bao giờ cắt chữ `...` */}
            {budgetUsageBar.labelLayoutMode === 'BELOW_BAR' && (
              <div
                data-testid="budget-bar-caption-strip"
                className="border-t border-slate-200 bg-white px-3 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5"
              >
                {budgetUsageBar.actualSpent > 0 && (
                  <div className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0 bg-emerald-500 border border-emerald-700/30"
                      aria-hidden="true"
                    />
                    <span
                      data-testid="budget-bar-actual-label"
                      className="font-mono-tabular text-xs sm:text-sm font-extrabold text-slate-900 whitespace-nowrap"
                    >
                      {budgetUsageBar.actualLabelText}
                    </span>
                  </div>
                )}
                {budgetUsageBar.projectedPayable > 0 && (
                  <div className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0 border border-amber-600/40"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-45deg, rgba(255,255,255,0.55) 0px, rgba(255,255,255,0.55) 2px, #f59e0b 2px, #f59e0b 4px)',
                      }}
                      aria-hidden="true"
                    />
                    <span
                      data-testid="budget-bar-projected-label"
                      className="font-mono-tabular text-xs sm:text-sm font-extrabold text-slate-700 whitespace-nowrap"
                    >
                      {budgetUsageBar.projectedLabelText}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              aria-label="Đóng thông báo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* KHỐI 1 (Thu gọn mặc định để ưu tiên bảng công nợ): Dòng tiền CĐT */}
      <ClientPaymentTrackingPanel
        project={project}
        currentUser={currentUser}
        collapsible
        defaultCollapsed={true}
        onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
        onConfirmClientPaymentStage={onConfirmClientPaymentStage}
        onRevokeClientPaymentStage={onRevokeClientPaymentStage}
        onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
      />

      {/* KHỐI 2: Bảng Chi phí & Công nợ Tối Giản 4 Cột (Đồng bộ Tab Đặt hàng PO) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* 1-Row Excel-Style Quick Search & Filter Dropdown */}
        <ExcelStyleFilterBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Tìm đối tác, hạng mục hoặc số PO..."
          searchTestId="kt02-search-input"
          partnerOptions={filterTabs.map((tab) => ({
            id: tab.id,
            label: tab.label,
            count: tab.count,
          }))}
          selectedPartnerId={categoryFilter}
          onSelectPartnerId={(id) => {
            setOnlyMyActions(false);
            setCategoryFilter(id as Kt02UnifiedFilter);
          }}
          paymentStatus={paymentStatusFilter}
          onSelectPaymentStatus={(st) => setPaymentStatusFilter(st)}
          onlyMyActions={onlyMyActions}
          myActionsCount={myExpenseActionItems.length}
          onToggleOnlyMyActions={(next) => {
            setOnlyMyActions(next);
            if (next) {
              setCategoryFilter('ALL');
              const first = myExpenseActionItems[0];
              if (first?.targetDomId) {
                setTimeout(() => {
                  scrollToAndHighlightDomId(first.targetDomId!);
                }, 60);
              }
            }
          }}
          testIdPrefix="kt02-filter"
        />

        {filteredEntries.length === 0 ? (
          <div>
            <div className="py-10 px-6 text-center text-xs text-slate-500">
              {searchQuery
                ? 'Không tìm thấy đối tác, hạng mục hoặc số PO phù hợp.'
                : 'Chưa có dữ liệu công nợ PO / nhà thầu trong nhóm này.'}
            </div>
            {!searchQuery &&
              (verifiedSpend.actualSpent > 0 ||
                verifiedSpend.totalCommittedSpend > 0) && (
                <div className="bg-slate-900 text-white text-xs font-mono-tabular px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="font-sans">
                    <div className="font-bold">TỔNG CỘNG KT-02 &amp; CHI PHÍ DỰ ÁN</div>
                    <div className="text-[10px] text-slate-300 mt-0.5">
                      LN ròng sau thuế (chưa VAT · TNDN {verifiedSpend.financials.corporateTaxRate}%):{' '}
                      <span
                        data-testid="kt02-footer-net-profit"
                        className={
                          verifiedSpend.financials.rawNetProfit >= 0
                            ? 'text-emerald-300 font-bold'
                            : 'text-rose-300 font-bold'
                        }
                      >
                        {formatVND(verifiedSpend.financials.rawNetProfit)} (
                        {verifiedSpend.financials.netProfitMargin}%)
                      </span>
                    </div>
                    {verifiedSpend.financials.nonPoActualPaid > 0 && (
                      <div className="text-[10px] text-slate-400 mt-0.5 font-mono-tabular">
                        PO/KT-02: {formatVND(verifiedSpend.kt02Paid)} + Ngoài PO (Tạm ứng/Nội bộ/Thuế phí):{' '}
                        {formatVND(verifiedSpend.financials.nonPoActualPaid)}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-bold">
                    <div>
                      <span
                        data-testid="kt02-footer-paid"
                        className="text-emerald-300"
                      >
                        {formatVND(verifiedSpend.actualSpent)}
                      </span>
                      <span className="mx-1 text-slate-500">/</span>
                      <span data-testid="kt02-footer-committed">
                        {formatVND(verifiedSpend.totalCommittedSpend)}
                      </span>
                    </div>
                    <div className="text-[10px] text-amber-300 font-normal">
                      Còn lại (Dự chi):{' '}
                      <span data-testid="kt02-footer-remaining">
                        {formatVND(verifiedSpend.projectedPayable)}
                      </span>{' '}
                      · BH: {formatVND(totals.totalWarrantyRetention)}
                    </div>
                  </div>
                </div>
              )}
          </div>
        ) : (
          <>
            {/* DESKTOP / TABLET: Minimalist 4-Column Flat Table */}
            <div className="hidden md:block overflow-x-auto">
              <table
                data-testid="kt02-4col-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 w-[35%]">
                      Nhà thầu / Tổ thợ &amp; Lĩnh vực
                    </th>
                    <th className="py-2.5 px-4 w-[27%]">Tình trạng Hồ sơ</th>
                    <th className="py-2.5 px-4 text-right w-[23%]">
                      Đã chi / Tổng HĐ &amp; Còn lại
                    </th>
                    <th className="py-2.5 px-4 text-right w-[15%]">Quản trị</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayKt02Rows.map((displayRow, idx) => {
                    if (displayRow.kind === 'MERGED_GROUP') {
                      const members = displayRow.members;
                      const rootMember = members[0];
                      const rootEntry = rootMember.entry;
                      const memberMetrics = members.map((mem) => {
                        const metrics = computeKt02RowMetrics(mem.entry, mem.linkedPo);
                        return { ...mem, metrics };
                      });
                      const groupTotalValue = memberMetrics.reduce(
                        (sum, item) => sum + item.metrics.effectiveBaseline,
                        0
                      );
                      const groupPaidTotal = memberMetrics.reduce(
                        (sum, item) => sum + item.metrics.paidTotal,
                        0
                      );
                      const groupRemainingTotal = memberMetrics.reduce(
                        (sum, item) => sum + item.metrics.remainingTotal,
                        0
                      );
                      const groupWarrantyTotal = memberMetrics.reduce(
                        (sum, item) =>
                          sum +
                          (item.entry.hasWarrantyRetention
                            ? item.metrics.warrantyRetentionAmount
                            : 0),
                        0
                      );
                      const paidMemberCount = memberMetrics.filter(
                        (item) =>
                          item.metrics.effectiveBaseline > 0 &&
                          item.metrics.remainingTotal <= 0
                      ).length;
                      const isGroupFullyPaid =
                        groupTotalValue > 0 && groupRemainingTotal <= 0;
                      const isGroupPartiallyPaid = !isGroupFullyPaid && groupPaidTotal > 0;
                      const latestGroupPaidDate = memberMetrics
                        .flatMap((item) => [
                          ...item.pipeline.paidDntts.map((r) => r.paidDate || r.paidAt),
                          ...(item.linkedPo?.installments ?? [])
                            .filter((i) => i.isPaid)
                            .map((i) => i.paidDate),
                        ])
                        .filter(Boolean)
                        .sort()
                        .slice(-1)[0];
                      const groupMyActionItem = memberMetrics.find((item) =>
                        Boolean(kt02ActionReasonById[item.entry.id])
                      );
                      const groupMyReason = groupMyActionItem
                        ? kt02ActionReasonById[groupMyActionItem.entry.id]
                        : undefined;
                      const isExpanded = Boolean(expandedMergedGroupIds[displayRow.groupId]);

                      return (
                        <tr
                          key={displayRow.key}
                          id={`alert-target-kt02-${rootEntry.id}`}
                          data-testid={`kt02-merged-group-row-${displayRow.groupId}`}
                          className={`align-top transition-colors ${
                            groupMyReason
                              ? 'bg-rose-50/40 hover:bg-rose-50/70'
                              : 'bg-indigo-50/25 hover:bg-indigo-50/50'
                          }`}
                        >
                          {/* Col 1: Consolidated Vendor + Merged PO Chips + Expandable Sub-PO Breakdown */}
                          <td className="py-3 px-4 break-words">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span className="font-mono-tabular font-semibold text-slate-500">
                                #{idx + 1}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{rootEntry.category}</span>
                              <span className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-900">
                                <Layers className="w-3 h-3 shrink-0" />
                                Gộp {members.length} PO
                              </span>
                            </div>

                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`kt02-partner-btn-${rootEntry.id}`}
                                onClick={() =>
                                  handleOpenPartnerRecord(rootMember.entry, rootMember.pipeline)
                                }
                                className="text-left font-bold text-[13px] leading-snug text-slate-900 hover:text-blue-600 hover:underline transition-colors cursor-pointer"
                              >
                                {rootEntry.vendorName}
                              </button>
                              {groupMyReason && (
                                <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                                  🔴 Việc của bạn: {groupMyReason}
                                </span>
                              )}
                            </div>

                            {/* Individual PO Number Chips (PO GỐC, PO PHỤ 1, ...) */}
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {memberMetrics.map((mem, memIdx) => (
                                <button
                                  key={mem.entry.id}
                                  type="button"
                                  onClick={() =>
                                    handleOpenPartnerRecord(mem.entry, mem.pipeline)
                                  }
                                  title={`${memIdx === 0 ? 'PO GỐC' : `PO PHỤ ${memIdx}`}: ${mem.entry.workScope || ''} (${formatVND(mem.metrics.effectiveBaseline)})`}
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold cursor-pointer transition-colors ${
                                    memIdx === 0
                                      ? 'border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100'
                                      : 'border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100'
                                  }`}
                                >
                                  <span className="font-sans font-extrabold">
                                    {memIdx === 0 ? 'PO GỐC' : `PHỤ ${memIdx}`}:
                                  </span>
                                  <span>
                                    {mem.linkedPo?.poNumber ||
                                      mem.entry.poNumberDisplay ||
                                      `#${memIdx + 1}`}
                                  </span>
                                </button>
                              ))}
                            </div>

                            {/* Expandable per-PO detail breakdown */}
                            {isExpanded && (
                              <div className="mt-2 rounded-lg border border-indigo-200/80 bg-white divide-y divide-slate-100 overflow-hidden">
                                {memberMetrics.map((mem, memIdx) => (
                                  <div
                                    key={mem.entry.id}
                                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenPartnerRecord(mem.entry, mem.pipeline)
                                      }
                                      className="text-left min-w-0 flex-1 hover:text-blue-600 cursor-pointer"
                                    >
                                      <span className="font-bold text-slate-800">
                                        {memIdx === 0 ? 'PO GỐC' : `PO PHỤ ${memIdx}`} ·{' '}
                                        {mem.linkedPo?.poNumber || mem.entry.poNumberDisplay}
                                      </span>
                                      {mem.entry.workScope && (
                                        <span className="block text-[10px] text-slate-500 truncate">
                                          {mem.entry.workScope}
                                        </span>
                                      )}
                                    </button>
                                    <span className="font-mono-tabular font-bold text-slate-800 whitespace-nowrap shrink-0">
                                      <span className="text-emerald-700">
                                        {formatVND(mem.metrics.paidTotal)}
                                      </span>{' '}
                                      / {formatVND(mem.metrics.effectiveBaseline)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>

                          {/* Col 2: Consolidated Document Status */}
                          <td className="py-3 px-4">
                            <div className="space-y-1.5">
                              {isGroupFullyPaid ? (
                                <PaymentStatusStamp
                                  mode="PAID_FULL"
                                  paidDate={latestGroupPaidDate}
                                  testId={`kt02-merged-paid-stamp-${displayRow.groupId}`}
                                />
                              ) : isGroupPartiallyPaid ? (
                                <PaymentStatusStamp
                                  mode="PARTIAL"
                                  paidCount={paidMemberCount}
                                  paidDate={latestGroupPaidDate}
                                  testId={`kt02-merged-partial-stamp-${displayRow.groupId}`}
                                />
                              ) : (
                                <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                                  Đang thực hiện ({paidMemberCount}/{members.length} PO đủ TT)
                                </span>
                              )}
                              <div className="text-[10px] text-slate-500">
                                Đã thanh toán đủ {paidMemberCount}/{members.length} PO trong nhóm
                              </div>
                            </div>
                          </td>

                          {/* Col 3: Summed Paid / Total Order Value & Remaining */}
                          <td className="py-3 px-4 text-right font-mono-tabular">
                            <div className="text-xs font-bold">
                              <span className="text-emerald-700">
                                {formatVND(groupPaidTotal)}
                              </span>
                              <span className="mx-1 text-slate-300 font-normal">/</span>
                              <span className="text-slate-900">
                                {formatVND(groupTotalValue)}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[10px] font-semibold text-indigo-700">
                              Tổng giá trị {members.length} PO đã gộp
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600">
                              Còn lại:{' '}
                              <strong
                                className={
                                  groupRemainingTotal > 0
                                    ? 'text-slate-900'
                                    : 'text-emerald-700'
                                }
                              >
                                {formatVND(groupRemainingTotal)}
                              </strong>
                              {groupWarrantyTotal > 0 && (
                                <span className="block text-[10px] text-amber-700">
                                  (BH giữ lại: {formatVND(groupWarrantyTotal)})
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Col 4: Expand/Collapse & Action */}
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {groupMyActionItem && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenPartnerRecord(
                                      groupMyActionItem.entry,
                                      groupMyActionItem.pipeline
                                    )
                                  }
                                  className="inline-flex items-center px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer shadow-xs"
                                >
                                  Xử lý
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`kt02-merged-toggle-${displayRow.groupId}`}
                                onClick={() =>
                                  setExpandedMergedGroupIds((prev) => ({
                                    ...prev,
                                    [displayRow.groupId]: !prev[displayRow.groupId],
                                  }))
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5" />
                                    <span>Thu gọn</span>
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5" />
                                    <span>Chi tiết</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    const entry = displayRow.entry;
                    const pipeline = resolveKt02PipelineState(entry, project);
                    const linkedPo =
                      pipeline.linkedPo ??
                      resolveLinkedPoForKt02Entry(entry, project) ??
                      null;
                    const m = computeKt02RowMetrics(entry, linkedPo);
                    const isDeleted = entry.recordState === 'DELETED';
                    const isTransferredOut = entry.recordState === 'TRANSFERRED_OUT';
                    const isInactive = !isKt02EntryActive(entry);
                    const entryDisplayValue = m.effectiveBaseline;
                    const dupVendorPoCount =
                      !isInactive && linkedPo
                        ? duplicatePoStats.getDuplicateCountForPo(linkedPo)
                        : 0;
                    const canRequestAuditThisRow = Boolean(
                      !isInactive &&
                        linkedPo &&
                        onRequestPurchasingAudit &&
                        canRequestPurchasingAudit(currentUser, linkedPo)
                    );
                    const isFullyPaid =
                      !isInactive &&
                      entryDisplayValue > 0 &&
                      m.remainingTotal <= 0;
                    const isFullyPaidLocked = isFullyPaid;
                    const isPaidLocked = isFullyPaidLocked;
                    const isPartiallyPaid =
                      !isInactive &&
                      !isFullyPaid &&
                      (m.paidTotal > 0 ||
                        pipeline.paidDntts.length > 0 ||
                        Boolean(linkedPo?.installments.some((i) => i.isPaid)));
                    const latestKt02PaidDate =
                      [...pipeline.paidDntts]
                        .reverse()
                        .map((r) => r.paidDate || r.paidAt)
                        .find(Boolean) ||
                      [...(linkedPo?.installments ?? [])]
                        .filter((i) => i.isPaid)
                        .reverse()
                        .map((i) => i.paidDate)
                        .find(Boolean) ||
                      [...(entry.installments ?? [])]
                        .filter((i) => i.amount > 0)
                        .reverse()
                        .map((i) => i.date || i.approvedAt)
                        .find(Boolean) ||
                      undefined;
                    const paidInstallmentCount = Math.max(
                      pipeline.paidDntts.length,
                      (linkedPo?.installments ?? []).filter((i) => i.isPaid).length,
                      (entry.installments ?? []).filter((i) => i.amount > 0).length
                    );

                    const myKt02Reason = !isInactive
                      ? kt02ActionReasonById[entry.id]
                      : undefined;

                    return (
                      <tr
                        key={entry.id}
                        id={`alert-target-kt02-${entry.id}`}
                        data-testid={`kt02-row-${entry.id}`}
                        className={`align-middle transition-colors ${
                          isDeleted
                            ? 'bg-slate-100/90 text-slate-400 opacity-75'
                            : isTransferredOut
                            ? 'bg-amber-50/70 text-slate-500 opacity-80'
                            : myKt02Reason
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        {/* Col 1: Nhà thầu / Tổ thợ & Lĩnh vực (Direct click -> 4-tier workspace modal) */}
                        <td className="py-3 px-4 break-words">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span
                              className={`font-mono-tabular font-semibold ${
                                isInactive
                                  ? 'text-slate-400 line-through'
                                  : 'text-slate-500'
                              }`}
                            >
                              #{idx + 1}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={isInactive ? 'line-through text-slate-400' : ''}>
                              {entry.category}
                            </span>
                            {linkedPo?.poNumber && !isInactive && (
                              <span className="font-mono-tabular text-[10px] text-slate-700 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
                                {entry.poNumberDisplay || linkedPo.poNumber}
                              </span>
                            )}
                          </div>

                          {isInactive ? (
                            <div className="font-bold text-[13px] leading-snug mt-0.5 text-slate-500 line-through">
                              {entry.vendorName}
                            </div>
                          ) : (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`kt02-partner-btn-${entry.id}`}
                                onClick={() => handleOpenPartnerRecord(entry, pipeline)}
                                className="text-left font-bold text-[13px] leading-snug text-slate-900 hover:text-blue-600 hover:underline transition-colors cursor-pointer"
                              >
                                {entry.vendorName}
                              </button>
                              {myKt02Reason && (
                                <span
                                  data-testid={`kt02-my-action-badge-${entry.id}`}
                                  className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                                >
                                  🔴 Việc của bạn: {myKt02Reason}
                                </span>
                              )}
                              {dupVendorPoCount >= 2 && (
                                <>
                                  <span
                                    data-testid={`kt02-duplicate-vendor-badge-${entry.id}`}
                                    title={`Phát hiện ${dupVendorPoCount} PO đang hoạt động cùng nhà thầu "${entry.vendorName}"`}
                                    className="inline-flex items-center gap-1 rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950"
                                  >
                                    ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                                  </span>
                                  {linkedPo &&
                                    (onDirectCancelDuplicatePo ||
                                      onMergeDuplicatePoAsInlineAddendum ||
                                      onMarkDuplicatePosIndependent) &&
                                    canResolveDuplicatePo(
                                      currentUser,
                                      linkedPo,
                                      project,
                                      users
                                    ) && (
                                      <button
                                        type="button"
                                        data-testid={`kt02-resolve-duplicate-btn-${entry.id}`}
                                        onClick={() =>
                                          setResolvingDuplicatePoId(linkedPo.id)
                                        }
                                        title="Mở bảng xử lý trùng PO (Hủy bỏ, Gộp Phụ lục, hoặc Xác nhận 2 PO độc lập)"
                                        className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs cursor-pointer transition-colors"
                                      >
                                        🛠️ Xử lý trùng
                                      </button>
                                    )}
                                </>
                              )}
                              {linkedPo &&
                                (() => {
                                  const approvedAddendumCount =
                                    (linkedPo.inlineAddendums?.filter(
                                      (a) => a.status === 'APPROVED'
                                    ).length ?? 0) +
                                    (project.purchaseOrders ?? []).filter(
                                      (p) =>
                                        p.status !== 'CANCELLED' &&
                                        p.isAddendum &&
                                        p.parentPoId === linkedPo.id
                                    ).length;
                                  if (approvedAddendumCount <= 0) return null;
                                  return (
                                    <button
                                      type="button"
                                      data-testid={`kt02-addendum-badge-${entry.id}`}
                                      onClick={() =>
                                        onOpenPoWorkspace?.({
                                          poId: linkedPo.id,
                                          initialTab: 'ADDENDUMS',
                                        })
                                      }
                                      title="Mở Thẻ ④ Phát sinh & Phụ lục HĐ"
                                      className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer transition-colors"
                                    >
                                      +{approvedAddendumCount} Phụ lục / PS
                                    </button>
                                  );
                                })()}
                              {linkedPo?.needsPurchasingAudit && (
                                <span
                                  data-testid={`kt02-needs-audit-badge-${entry.id}`}
                                  title={`Yêu cầu từ ${linkedPo.auditRequestedBy || 'Quản lý'}: ${linkedPo.auditNote || ''}`}
                                  className="inline-flex items-center gap-1 rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                                >
                                  🔍 Cần Pur kiểm tra
                                </span>
                              )}
                              {linkedPo &&
                                !linkedPo.needsPurchasingAudit &&
                                linkedPo.auditStatus === 'VERIFIED_VALID' && (
                                  <span
                                    title={`Purchasing ${linkedPo.auditResolvedBy || ''} xác nhận hợp lệ: ${linkedPo.auditResolvedNote || ''}`}
                                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800"
                                  >
                                    ✓ Đã kiểm tra hợp lệ
                                  </span>
                                )}
                            </div>
                          )}

                          <div
                            className={`mt-0.5 text-[11px] leading-snug line-clamp-1 ${
                              isInactive
                                ? 'text-slate-400 line-through'
                                : 'text-slate-500'
                            }`}
                          >
                            {entry.workScope}
                          </div>

                          {isDeleted && (
                            <div className="mt-1.5 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-800 leading-snug">
                              Đã xóa bởi {entry.deletedByName || 'Quản lý'} lúc{' '}
                              {formatAuditDateTimeVN(entry.deletedAt)} —{' '}
                              {entry.deleteReason || 'Không ghi rõ lý do'}
                            </div>
                          )}

                          {isTransferredOut && (
                            <div className="mt-1.5 rounded border border-amber-300 bg-amber-100/80 px-2 py-1 text-[10px] font-semibold text-amber-950 leading-snug">
                              Đã chuyển sang DA [{entry.transferredToProjectCode || ''} -{' '}
                              {entry.transferredToProjectName || ''}] bởi{' '}
                              {entry.transferredByName || 'Quản lý'} lúc{' '}
                              {formatAuditDateTimeVN(entry.transferredAt)} —{' '}
                              {entry.transferReason || 'Không ghi rõ lý do'}
                            </div>
                          )}

                          {!isInactive && entry.transferredFromProjectId && (
                            <div className="mt-1 text-[10px] font-semibold text-sky-800">
                              Chuyển từ DA [{entry.transferredFromProjectCode || ''} -{' '}
                              {entry.transferredFromProjectName || ''}]
                            </div>
                          )}
                        </td>

                        {/* Col 2: Tình trạng Hồ sơ ([PO] ──► [HĐ] ──► [ĐNTT]) */}
                        <td className="py-3 px-4">
                          {isInactive ? (
                            <span className="text-[11px] font-semibold text-slate-400 line-through">
                              {isDeleted ? 'Đã xóa (Lưu vết)' : 'Đã chuyển dự án'}
                            </span>
                          ) : linkedPo ? (
                            <ThreeStepPoProgress
                              po={linkedPo}
                              paymentRequests={project.paymentRequests ?? []}
                              overrideStatusText={
                                isFullyPaid ? 'Đã thanh toán 100%' : undefined
                              }
                              forceFullPaid={isFullyPaid}
                              forcePartialPaid={isPartiallyPaid}
                              fallbackPaidDate={latestKt02PaidDate}
                              stampTestId={`kt02-paid-stamp-${entry.id}`}
                            />
                          ) : (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1 text-[11px]">
                                <span className="inline-flex items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-400">
                                  PO
                                </span>
                                <ArrowRight className="h-3 w-3 text-slate-300 shrink-0" />
                                <span className="inline-flex items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-400">
                                  HĐ
                                </span>
                                <ArrowRight className="h-3 w-3 text-slate-300 shrink-0" />
                                <span
                                  className={`inline-flex items-center rounded border px-1.5 py-0.5 ${
                                    isFullyPaid
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 font-bold'
                                      : isPartiallyPaid
                                      ? 'border-amber-300 bg-amber-50 text-amber-800 font-bold'
                                      : 'border-slate-200 bg-white text-slate-400'
                                  }`}
                                >
                                  {isFullyPaid || isPartiallyPaid ? '✓ ĐNTT' : 'ĐNTT'}
                                </span>
                              </div>
                              <div className="text-[11px] leading-snug text-slate-600">
                                {isFullyPaid ? (
                                  <PaymentStatusStamp
                                    mode="PAID_FULL"
                                    paidDate={latestKt02PaidDate}
                                    testId={`kt02-paid-stamp-${entry.id}`}
                                  />
                                ) : isPartiallyPaid ? (
                                  <PaymentStatusStamp
                                    mode="PARTIAL"
                                    paidCount={paidInstallmentCount}
                                    paidDate={latestKt02PaidDate}
                                    testId={`kt02-partial-stamp-${entry.id}`}
                                  />
                                ) : (
                                  renderStatusText(entry, pipeline)
                                )}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Col 3: Đã chi / Tổng HĐ & Còn lại + ⚠️ Edit Warning */}
                        <td className="py-3 px-4 text-right font-mono-tabular">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!isInactive && entry.hasEditWarning && (
                              <button
                                type="button"
                                data-testid={`kt02-edit-warning-${entry.id}`}
                                onClick={() => setHistoryModalEntry(entry)}
                                className="inline-flex items-center justify-center rounded p-0.5 bg-amber-100 border border-amber-300 text-amber-700 hover:bg-amber-200 cursor-pointer"
                                title="Kế toán đã điều chỉnh số liệu — Xem lịch sử"
                                aria-label="Xem lịch sử chỉnh sửa số liệu"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!isInactive && linkedPo && (
                              <FieldAuditTriangleBadge
                                logs={collectPoRowAuditLogs(
                                  linkedPo,
                                  project.paymentRequests ?? []
                                )}
                                users={users}
                                titleHint={entry.vendorName}
                                testId={`kt02-po-audit-pin-${entry.id}`}
                              />
                            )}
                            <span
                              className={`text-xs font-bold ${
                                isInactive ? 'line-through text-slate-400' : ''
                              }`}
                            >
                              <span
                                className={
                                  isInactive ? 'text-slate-400' : 'text-emerald-700'
                                }
                              >
                                {formatVND(m.paidTotal)}
                              </span>
                              <span className="mx-1 text-slate-300 font-normal">/</span>
                              <span
                                className={
                                  isInactive ? 'text-slate-400' : 'text-slate-900'
                                }
                              >
                                {formatVND(entryDisplayValue)}
                              </span>
                            </span>
                          </div>

                          {!isInactive &&
                            m.hasFinalSettlement &&
                            m.effectiveBaseline !== m.contractValueAfterTax && (
                              <div
                                data-testid={`kt02-final-settlement-note-${entry.id}`}
                                className="mt-0.5 text-[10px] font-semibold text-emerald-800"
                              >
                                QT cuối (HĐ gốc:{' '}
                                <span className="line-through text-slate-400">
                                  {formatVND(m.contractValueAfterTax)}
                                </span>
                                )
                              </div>
                            )}

                          {!isInactive && entry.variationAmount > 0 && (
                            <div
                              data-testid={`kt02-variation-badge-${entry.id}`}
                              className="mt-0.5 text-[10px] font-semibold text-sky-800"
                            >
                              Gồm phát sinh: +{formatVND(entry.variationAmount)} (trước thuế)
                            </div>
                          )}

                          <div
                            className={`mt-0.5 text-[11px] ${
                              isInactive
                                ? 'line-through text-slate-400'
                                : 'text-slate-600'
                            }`}
                          >
                            Còn lại:{' '}
                            <strong
                              className={
                                isInactive
                                  ? 'text-slate-400'
                                  : m.remainingTotal > 0
                                  ? 'text-slate-900'
                                  : 'text-emerald-700'
                              }
                            >
                              {formatVND(m.remainingTotal)}
                            </strong>
                            {entry.hasWarrantyRetention &&
                              m.warrantyRetentionAmount > 0 &&
                              !isInactive && (
                                <span className="block text-[10px] text-amber-700">
                                  (BH {entry.warrantyPercent || 5}%:{' '}
                                  {formatVND(m.warrantyRetentionAmount)})
                                </span>
                              )}
                          </div>
                        </td>

                        {/* Col 4: Hành động chính (nếu cần xử lý) + Menu ⋯ thao tác phụ */}
                        <td className="py-3.5 px-4 text-right">
                          {isInactive ? (
                            <span className="text-[11px] text-slate-400">Lưu vết</span>
                          ) : (
                            (() => {
                              const rowMenuItems: RowActionItem[] = [];
                              if (
                                dupVendorPoCount >= 2 &&
                                linkedPo &&
                                (onDirectCancelDuplicatePo ||
                                  onMergeDuplicatePoAsInlineAddendum ||
                                  onMarkDuplicatePosIndependent) &&
                                canResolveDuplicatePo(currentUser, linkedPo, project, users)
                              ) {
                                rowMenuItems.push({
                                  id: 'resolve-dup',
                                  label: 'Xử lý trùng PO',
                                  tone: 'warning',
                                  onClick: () => setResolvingDuplicatePoId(linkedPo.id),
                                });
                              }
                              if (canRequestAuditThisRow && linkedPo) {
                                rowMenuItems.push({
                                  id: 'request-audit',
                                  label: linkedPo.needsPurchasingAudit
                                    ? 'Cập nhật kiểm tra trùng'
                                    : 'Yêu cầu kiểm tra trùng',
                                  tone: linkedPo.needsPurchasingAudit ? 'warning' : 'default',
                                  onClick: () => setAuditRequestPoId(linkedPo.id),
                                });
                              }
                              if (canManageOrTransfer && onTransferKt02Entry) {
                                rowMenuItems.push({
                                  id: 'transfer',
                                  label: 'Chuyển sang dự án khác',
                                  icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
                                  onClick: () =>
                                    openTransferModal({
                                      kind: 'KT02',
                                      id: entry.id,
                                      title: `${entry.vendorName} — ${entry.workScope}`,
                                      subtitle: entry.category,
                                      amount: entryDisplayValue,
                                    }),
                                });
                              }
                              if (!isPaidLocked && canManageOrTransfer && onSoftDeleteKt02Entry) {
                                rowMenuItems.push({
                                  id: 'delete',
                                  label: 'Xóa lưu vết',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () =>
                                    openDeleteModal({
                                      kind: 'KT02',
                                      id: entry.id,
                                      title: `${entry.vendorName} — ${entry.workScope}`,
                                      subtitle: entry.category,
                                      amount: entryDisplayValue,
                                    }),
                                });
                              }
                              if (entry.hasEditWarning) {
                                rowMenuItems.push({
                                  id: 'history',
                                  label: 'Lịch sử chỉnh sửa',
                                  icon: <History className="w-3.5 h-3.5" />,
                                  onClick: () => setHistoryModalEntry(entry),
                                });
                              }

                              return (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {myKt02Reason && (
                                    <button
                                      type="button"
                                      data-testid={`kt02-primary-cta-${entry.id}`}
                                      onClick={() => handleOpenPartnerRecord(entry, pipeline)}
                                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer shadow-xs"
                                    >
                                      Xử lý
                                    </button>
                                  )}
                                  {isPaidLocked && rowMenuItems.length === 0 ? (
                                    <span
                                      data-testid={`kt02-locked-badge-${entry.id}`}
                                      title="Đã thanh toán đủ 100% — Đã khóa sửa/xóa"
                                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-100 text-slate-400"
                                    >
                                      <Lock className="w-3.5 h-3.5" />
                                    </span>
                                  ) : rowMenuItems.length > 0 ? (
                                    <RowActionMenu
                                      items={rowMenuItems}
                                      testId={`kt02-row-menu-${entry.id}`}
                                    />
                                  ) : (
                                    <span className="text-[11px] text-slate-300">—</span>
                                  )}
                                </div>
                              );
                            })()
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {/* Reconciliation Summary Footer Row (4 columns) */}
                <tfoot className="bg-slate-900 text-white text-xs font-mono-tabular">
                  <tr>
                    <td className="py-3 px-4 font-sans">
                      <div className="font-bold">TỔNG CỘNG KT-02 &amp; CHI PHÍ DỰ ÁN</div>
                      <div className="text-[10px] text-slate-300 mt-0.5">
                        LN ròng sau thuế (chưa VAT · TNDN {verifiedSpend.financials.corporateTaxRate}%):{' '}
                        <span
                          data-testid="kt02-footer-net-profit"
                          className={
                            verifiedSpend.financials.rawNetProfit >= 0
                              ? 'text-emerald-300 font-bold'
                              : 'text-rose-300 font-bold'
                          }
                        >
                          {formatVND(verifiedSpend.financials.rawNetProfit)} (
                          {verifiedSpend.financials.netProfitMargin}%)
                        </span>
                      </div>
                      {verifiedSpend.financials.nonPoActualPaid > 0 && (
                        <div className="text-[10px] text-slate-400 mt-0.5 font-mono-tabular">
                          PO/KT-02: {formatVND(verifiedSpend.kt02Paid)} + Ngoài PO (Tạm ứng/Nội bộ/Thuế phí):{' '}
                          {formatVND(verifiedSpend.financials.nonPoActualPaid)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-300 font-sans text-[11px]">
                      {totals.pendingPurchasingPoCount +
                        totals.pendingPurchasingDnttCount >
                        0 &&
                        `${totals.pendingPurchasingPoCount + totals.pendingPurchasingDnttCount} chờ Pur`}
                      {totals.pendingAccountantCount > 0 &&
                        `${
                          totals.pendingPurchasingPoCount +
                            totals.pendingPurchasingDnttCount >
                          0
                            ? ' · '
                            : ''
                        }${totals.pendingAccountantCount} chờ KT`}
                      {totals.pendingPurchasingPoCount +
                        totals.pendingPurchasingDnttCount +
                        totals.pendingAccountantCount ===
                        0 && 'Đã đồng bộ'}
                    </td>
                    <td className="py-3 px-4 text-right font-bold">
                      <div>
                        <span
                          data-testid="kt02-footer-paid"
                          className="text-emerald-300"
                        >
                          {formatVND(verifiedSpend.actualSpent)}
                        </span>
                        <span className="mx-1 text-slate-500">/</span>
                        <span data-testid="kt02-footer-committed">
                          {formatVND(verifiedSpend.totalCommittedSpend)}
                        </span>
                      </div>
                      <div className="text-[10px] text-amber-300 font-normal">
                        Còn lại (Dự chi):{' '}
                        <span data-testid="kt02-footer-remaining">
                          {formatVND(verifiedSpend.projectedPayable)}
                        </span>{' '}
                        · BH: {formatVND(totals.totalWarrantyRetention)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-sans text-[10px] text-slate-300">
                      {totals.editWarningCount > 0
                        ? `⚠️ ${totals.editWarningCount} dòng đã sửa`
                        : 'Đã đối chiếu'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* MOBILE CARD VIEW (< md) — Flat & Clean, Direct Partner Click */}
            <div className="md:hidden divide-y divide-slate-200">
              {displayKt02Rows.map((displayRow, idx) => {
                if (displayRow.kind === 'MERGED_GROUP') {
                  const members = displayRow.members;
                  const rootMember = members[0];
                  const rootEntry = rootMember.entry;
                  const memberMetrics = members.map((mem) => ({
                    ...mem,
                    metrics: computeKt02RowMetrics(mem.entry, mem.linkedPo),
                  }));
                  const groupTotalValue = memberMetrics.reduce(
                    (sum, item) => sum + item.metrics.effectiveBaseline,
                    0
                  );
                  const groupPaidTotal = memberMetrics.reduce(
                    (sum, item) => sum + item.metrics.paidTotal,
                    0
                  );
                  const groupRemainingTotal = memberMetrics.reduce(
                    (sum, item) => sum + item.metrics.remainingTotal,
                    0
                  );
                  const groupWarrantyTotal = memberMetrics.reduce(
                    (sum, item) =>
                      sum +
                      (item.entry.hasWarrantyRetention
                        ? item.metrics.warrantyRetentionAmount
                        : 0),
                    0
                  );
                  const paidMemberCount = memberMetrics.filter(
                    (item) =>
                      item.metrics.effectiveBaseline > 0 &&
                      item.metrics.remainingTotal <= 0
                  ).length;
                  const isGroupFullyPaid = groupTotalValue > 0 && groupRemainingTotal <= 0;
                  const isGroupPartiallyPaid = !isGroupFullyPaid && groupPaidTotal > 0;
                  const isExpanded = Boolean(expandedMergedGroupIds[displayRow.groupId]);

                  return (
                    <div
                      key={displayRow.key}
                      id={`alert-target-kt02-mobile-${rootEntry.id}`}
                      data-testid={`kt02-mobile-merged-group-${displayRow.groupId}`}
                      className="p-4 space-y-2.5 text-xs bg-indigo-50/30"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span>
                              #{idx + 1} · {rootEntry.category}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-900">
                              <Layers className="w-3 h-3 shrink-0" />
                              Gộp {members.length} PO
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenPartnerRecord(rootMember.entry, rootMember.pipeline)
                            }
                            className="mt-0.5 text-left text-sm font-bold text-slate-900 hover:text-blue-600 hover:underline cursor-pointer"
                          >
                            {rootEntry.vendorName}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {memberMetrics.map((mem, memIdx) => (
                              <button
                                key={mem.entry.id}
                                type="button"
                                onClick={() =>
                                  handleOpenPartnerRecord(mem.entry, mem.pipeline)
                                }
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold cursor-pointer ${
                                  memIdx === 0
                                    ? 'border-sky-300 bg-sky-50 text-sky-900'
                                    : 'border-purple-300 bg-purple-50 text-purple-900'
                                }`}
                              >
                                <span className="font-sans font-extrabold">
                                  {memIdx === 0 ? 'PO GỐC' : `PHỤ ${memIdx}`}:
                                </span>
                                <span>
                                  {mem.linkedPo?.poNumber || mem.entry.poNumberDisplay}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMergedGroupIds((prev) => ({
                              ...prev,
                              [displayRow.groupId]: !prev[displayRow.groupId],
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 shrink-0 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          <span>{isExpanded ? 'Thu gọn' : 'Chi tiết'}</span>
                        </button>
                      </div>

                      {isGroupFullyPaid ? (
                        <PaymentStatusStamp mode="PAID_FULL" />
                      ) : isGroupPartiallyPaid ? (
                        <PaymentStatusStamp mode="PARTIAL" paidCount={paidMemberCount} />
                      ) : (
                        <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          Đã TT đủ {paidMemberCount}/{members.length} PO
                        </span>
                      )}

                      <div className="flex items-center justify-between gap-2 rounded-lg bg-white border border-indigo-200/80 px-3 py-2 font-mono-tabular">
                        <div>
                          <span className="text-[10px] text-slate-500 font-sans block">
                            Đã chi / Tổng {members.length} PO gộp
                          </span>
                          <span className="font-bold text-slate-900">
                            <span className="text-emerald-700">
                              {formatVND(groupPaidTotal)}
                            </span>{' '}
                            / {formatVND(groupTotalValue)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] text-slate-500 font-sans block">
                            Còn lại{groupWarrantyTotal > 0 ? ' (Gồm BH)' : ''}
                          </span>
                          <span className="font-bold text-slate-900">
                            {formatVND(groupRemainingTotal)}
                          </span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="rounded-lg border border-indigo-200 bg-white divide-y divide-slate-100 overflow-hidden">
                          {memberMetrics.map((mem, memIdx) => (
                            <button
                              key={mem.entry.id}
                              type="button"
                              onClick={() =>
                                handleOpenPartnerRecord(mem.entry, mem.pipeline)
                              }
                              className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-bold text-slate-800">
                                  {memIdx === 0 ? 'PO GỐC' : `PO PHỤ ${memIdx}`} ·{' '}
                                  {mem.linkedPo?.poNumber || mem.entry.poNumberDisplay}
                                </div>
                                {mem.entry.workScope && (
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {mem.entry.workScope}
                                  </div>
                                )}
                              </div>
                              <div className="font-mono-tabular text-[11px] font-bold text-slate-900 whitespace-nowrap shrink-0">
                                <span className="text-emerald-700">
                                  {formatVND(mem.metrics.paidTotal)}
                                </span>{' '}
                                / {formatVND(mem.metrics.effectiveBaseline)}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }

                const entry = displayRow.entry;
                const pipeline = resolveKt02PipelineState(entry, project);
                const linkedPo =
                  pipeline.linkedPo ??
                  resolveLinkedPoForKt02Entry(entry, project) ??
                  null;
                const m = computeKt02RowMetrics(entry, linkedPo);
                const isDeleted = entry.recordState === 'DELETED';
                const isTransferredOut = entry.recordState === 'TRANSFERRED_OUT';
                const isInactive = !isKt02EntryActive(entry);
                const entryDisplayValue = m.effectiveBaseline;
                const dupVendorPoCount =
                  !isInactive && linkedPo
                    ? duplicatePoStats.getDuplicateCountForPo(linkedPo)
                    : 0;
                const canRequestAuditThisRow = Boolean(
                  !isInactive &&
                    linkedPo &&
                    onRequestPurchasingAudit &&
                    canRequestPurchasingAudit(currentUser, linkedPo)
                );
                const isFullyPaid =
                  !isInactive &&
                  entryDisplayValue > 0 &&
                  m.remainingTotal <= 0;
                const isFullyPaidLocked = isFullyPaid;
                const isPaidLocked = isFullyPaidLocked;
                const isPartiallyPaid =
                  !isInactive &&
                  !isFullyPaid &&
                  (m.paidTotal > 0 ||
                    pipeline.paidDntts.length > 0 ||
                    Boolean(linkedPo?.installments.some((i) => i.isPaid)));
                const latestKt02PaidDate =
                  [...pipeline.paidDntts]
                    .reverse()
                    .map((r) => r.paidDate || r.paidAt)
                    .find(Boolean) ||
                  [...(linkedPo?.installments ?? [])]
                    .filter((i) => i.isPaid)
                    .reverse()
                    .map((i) => i.paidDate)
                    .find(Boolean) ||
                  [...(entry.installments ?? [])]
                    .filter((i) => i.amount > 0)
                    .reverse()
                    .map((i) => i.date || i.approvedAt)
                    .find(Boolean) ||
                  undefined;
                const paidInstallmentCount = Math.max(
                  pipeline.paidDntts.length,
                  (linkedPo?.installments ?? []).filter((i) => i.isPaid).length,
                  (entry.installments ?? []).filter((i) => i.amount > 0).length
                );

                const myKt02Reason = !isInactive
                  ? kt02ActionReasonById[entry.id]
                  : undefined;

                return (
                  <div
                    key={entry.id}
                    id={`alert-target-kt02-mobile-${entry.id}`}
                    className={`p-4 space-y-2.5 text-xs ${
                      isDeleted
                        ? 'bg-slate-100/90 opacity-75'
                        : isTransferredOut
                        ? 'bg-amber-50/70 opacity-80'
                        : myKt02Reason
                        ? 'bg-rose-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span className={isInactive ? 'line-through' : ''}>
                            #{idx + 1} · {entry.category}
                          </span>
                          {linkedPo?.poNumber && !isInactive && (
                            <span className="font-mono-tabular text-[10px] bg-slate-100 border border-slate-200 rounded px-1 py-0.5 text-slate-700">
                              {entry.poNumberDisplay || linkedPo.poNumber}
                            </span>
                          )}
                        </div>
                        {isInactive ? (
                          <div className="text-sm font-bold mt-0.5 text-slate-500 line-through">
                            {entry.vendorName}
                          </div>
                        ) : (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenPartnerRecord(entry, pipeline)}
                              className="text-left text-sm font-bold text-slate-900 hover:text-blue-600 hover:underline cursor-pointer"
                            >
                              {entry.vendorName}
                            </button>
                            {myKt02Reason && (
                              <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                                🔴 Việc của bạn: {myKt02Reason}
                              </span>
                            )}
                            {dupVendorPoCount >= 2 && (
                              <>
                                <span className="inline-flex items-center gap-1 rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950">
                                  ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                                </span>
                                {linkedPo &&
                                  (onDirectCancelDuplicatePo ||
                                    onMergeDuplicatePoAsInlineAddendum ||
                                    onMarkDuplicatePosIndependent) &&
                                  canResolveDuplicatePo(
                                    currentUser,
                                    linkedPo,
                                    project,
                                    users
                                  ) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setResolvingDuplicatePoId(linkedPo.id)
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white cursor-pointer"
                                    >
                                      🛠️ Xử lý trùng
                                    </button>
                                  )}
                              </>
                            )}
                            {linkedPo &&
                              (() => {
                                const approvedAddendumCount =
                                  (linkedPo.inlineAddendums?.filter(
                                    (a) => a.status === 'APPROVED'
                                  ).length ?? 0) +
                                  (project.purchaseOrders ?? []).filter(
                                    (p) =>
                                      p.status !== 'CANCELLED' &&
                                      p.isAddendum &&
                                      p.parentPoId === linkedPo.id
                                  ).length;
                                if (approvedAddendumCount <= 0) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPoWorkspace?.({
                                        poId: linkedPo.id,
                                        initialTab: 'ADDENDUMS',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer"
                                  >
                                    +{approvedAddendumCount} Phụ lục / PS
                                  </button>
                                );
                              })()}
                            {linkedPo?.needsPurchasingAudit && (
                              <span className="inline-flex items-center gap-1 rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                                🔍 Cần Pur kiểm tra
                              </span>
                            )}
                          </div>
                        )}
                        <p
                          className={`mt-0.5 text-[11px] line-clamp-1 ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-500'
                          }`}
                        >
                          {entry.workScope}
                        </p>
                      </div>

                      {!isInactive && entry.hasEditWarning && (
                        <button
                          type="button"
                          onClick={() => setHistoryModalEntry(entry)}
                          className="inline-flex items-center justify-center rounded p-1 bg-amber-100 border border-amber-300 text-amber-700 shrink-0 cursor-pointer"
                          title="Xem lịch sử chỉnh sửa"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!isInactive && linkedPo && (
                        <FieldAuditTriangleBadge
                          logs={collectPoRowAuditLogs(
                            linkedPo,
                            project.paymentRequests ?? []
                          )}
                          users={users}
                          titleHint={entry.vendorName}
                          testId={`kt02-mobile-po-audit-pin-${entry.id}`}
                        />
                      )}
                    </div>

                    {isDeleted && (
                      <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] font-semibold text-rose-800">
                        Đã xóa bởi {entry.deletedByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(entry.deletedAt)} —{' '}
                        {entry.deleteReason || 'Không ghi rõ lý do'}
                      </div>
                    )}

                    {isTransferredOut && (
                      <div className="rounded border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-[10px] font-semibold text-amber-950">
                        Đã chuyển sang DA [{entry.transferredToProjectCode || ''} -{' '}
                        {entry.transferredToProjectName || ''}] bởi{' '}
                        {entry.transferredByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(entry.transferredAt)} —{' '}
                        {entry.transferReason || 'Không ghi rõ lý do'}
                      </div>
                    )}

                    {!isInactive && linkedPo ? (
                      <ThreeStepPoProgress
                        po={linkedPo}
                        paymentRequests={project.paymentRequests ?? []}
                        overrideStatusText={isFullyPaid ? 'Đã thanh toán 100%' : undefined}
                        forceFullPaid={isFullyPaid}
                        forcePartialPaid={isPartiallyPaid}
                        fallbackPaidDate={latestKt02PaidDate}
                        stampTestId={`kt02-mobile-paid-stamp-${entry.id}`}
                      />
                    ) : !isInactive && isFullyPaid ? (
                      <PaymentStatusStamp
                        mode="PAID_FULL"
                        paidDate={latestKt02PaidDate}
                        testId={`kt02-mobile-paid-stamp-${entry.id}`}
                      />
                    ) : !isInactive && isPartiallyPaid ? (
                      <PaymentStatusStamp
                        mode="PARTIAL"
                        paidCount={paidInstallmentCount}
                        paidDate={latestKt02PaidDate}
                        testId={`kt02-mobile-partial-stamp-${entry.id}`}
                      />
                    ) : null}

                    <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 font-mono-tabular">
                      <div>
                        <span className="text-[10px] text-slate-500 font-sans block">
                          Đã chi / Tổng HĐ
                        </span>
                        <span
                          className={`font-bold ${
                            isInactive ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          <span className={isInactive ? '' : 'text-emerald-700'}>
                            {formatVND(m.paidTotal)}
                          </span>{' '}
                          / {formatVND(entryDisplayValue)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-500 font-sans block">
                          Còn lại
                          {entry.hasWarrantyRetention && m.warrantyRetentionAmount > 0
                            ? ` (BH ${entry.warrantyPercent || 5}%)`
                            : ''}
                        </span>
                        <span
                          className={`font-bold ${
                            isInactive ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {formatVND(m.remainingTotal)}
                        </span>
                      </div>
                    </div>

                    {!isInactive && (isPaidLocked || canManageOrTransfer || canRequestAuditThisRow) && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                        {canRequestAuditThisRow && linkedPo && (
                          <button
                            type="button"
                            onClick={() => setAuditRequestPoId(linkedPo.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              linkedPo.needsPurchasingAudit
                                ? 'border-rose-400 bg-rose-100 text-rose-900'
                                : dupVendorPoCount >= 2
                                ? 'border-orange-400 bg-orange-100 text-orange-950'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            <span>
                              {linkedPo.needsPurchasingAudit
                                ? '🔍 Đang chờ Pur'
                                : '🔍 Yêu cầu Pur kiểm tra'}
                            </span>
                          </button>
                        )}
                        {canManageOrTransfer && onTransferKt02Entry && (
                          <button
                            type="button"
                            onClick={() =>
                              openTransferModal({
                                kind: 'KT02',
                                id: entry.id,
                                title: `${entry.vendorName} — ${entry.workScope}`,
                                subtitle: entry.category,
                                amount: entryDisplayValue,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-800 text-[11px] font-semibold cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            Chuyển DA
                          </button>
                        )}
                        {isPaidLocked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-100 text-slate-600 text-[11px] font-semibold">
                            <Lock className="w-3 h-3" />
                            Đã khóa
                          </span>
                        ) : (
                          canManageOrTransfer &&
                          onSoftDeleteKt02Entry && (
                            <button
                              type="button"
                              onClick={() =>
                                openDeleteModal({
                                  kind: 'KT02',
                                  id: entry.id,
                                  title: `${entry.vendorName} — ${entry.workScope}`,
                                  subtitle: entry.category,
                                  amount: entryDisplayValue,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Xóa
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* KHỐI 3: Chi phí nội bộ (Không qua PO) & Hoàn ứng ngoài PO (Chỉ Kế toán / Giám đốc mới có nút tạo ở trên cùng) */}
      <div
        id="other-expenses-section"
        data-testid="other-expenses-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Chi phí nội bộ (Không qua PO) &amp; Hoàn ứng ngoài PO ({visibleOtherExpenses.length})
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Phí ngân hàng, bảo hiểm, lệ phí tòa nhà &amp; phiếu hoàn ứng · Tổng đã chốt:{' '}
              <span className="font-mono-tabular font-bold text-slate-900">
                {formatVND(approvedOtherExpensesTotal)}
              </span>
            </p>
          </div>

          {showOtherExpenseForm && canRecordInternalExp && (
            <button
              type="button"
              onClick={() => setShowOtherExpenseForm(false)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng biểu mẫu</span>
            </button>
          )}
        </div>

        {showOtherExpenseForm && canRecordInternalExp && (
          <form
            data-testid="other-expense-3flow-form"
            onSubmit={handleAddOtherExpenseSubmit}
            className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-4 text-xs"
          >
            {otherExpFormError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {otherExpFormError}
              </div>
            )}

            {/* Bắt buộc chọn 1 trong 3 tình huống chi phí thực tế */}
            <div className="space-y-2">
              <p className="font-bold text-slate-900">
                1. Chọn hình thức chi phí thực tế (Bắt buộc) *
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  {
                    value: 'NEW_ADVANCE' as OtherExpenseFlowType,
                    title: 'TH1 — Xin chi / Tạm ứng mới',
                    desc: 'Chưa chi tiền. Gửi GĐ/GĐDA duyệt → Kế toán lập ĐNTT & giải ngân.',
                    activeClass: 'border-sky-600 bg-sky-50 text-sky-950',
                  },
                  {
                    value: 'COMPANY_PREPAID' as OtherExpenseFlowType,
                    title: 'TH2 — Công ty đã chi trước',
                    desc: 'Hợp thức hóa ghi nhận vào dự án (CHỈ HẠCH TOÁN — KHÔNG CHI LẠI).',
                    activeClass: 'border-amber-600 bg-amber-50 text-amber-950',
                  },
                  {
                    value: 'PERSONAL_REIMBURSEMENT' as OtherExpenseFlowType,
                    title: 'TH3 — Cá nhân tự chi trước',
                    desc: 'Đề nghị hoàn ứng: Bắt buộc ảnh hóa đơn → Kế toán kiểm tra → GĐ duyệt → Trả tiền.',
                    activeClass: 'border-purple-600 bg-purple-50 text-purple-950',
                  },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    data-testid={`flow-option-${opt.value}`}
                    className={`rounded-xl border-2 p-3 cursor-pointer transition-colors flex items-start gap-2 ${
                      otherExpFlowType === opt.value
                        ? opt.activeClass
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="other-exp-flow-type"
                      checked={otherExpFlowType === opt.value}
                      onChange={() => {
                        setOtherExpFlowType(opt.value);
                        setOtherExpFormError(null);
                      }}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    />
                    <div>
                      <p className="font-bold">{opt.title}</p>
                      <p className="text-[11px] opacity-85 mt-0.5">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Conditional TH2 fields */}
            {otherExpFlowType === 'COMPANY_PREPAID' && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-3 text-[11px] font-bold text-amber-950 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    LUỒNG HỢP THỨC HÓA: Khoản này sẽ gắn cảnh báo &quot;CHỈ GHI NHẬN HẠCH TOÁN — KHÔNG CHI TIỀN LẠI&quot; khi chuyển Kế toán.
                  </span>
                </div>
                <div>
                  <label className="block font-semibold text-amber-950 mb-1">
                    Ngày Công ty đã chi trước *
                  </label>
                  <input
                    type="date"
                    required
                    value={otherExpPrepaidDate}
                    onChange={(e) => setOtherExpPrepaidDate(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-amber-950 mb-1">
                    Số phiếu chi / Đợt chi trước (để Kế toán đối chiếu sổ quỹ)
                  </label>
                  <input
                    type="text"
                    value={otherExpPrepaidVoucher}
                    onChange={(e) => setOtherExpPrepaidVoucher(e.target.value)}
                    placeholder="VD: PC-042 / Chuyển khoản quỹ công ty ngày..."
                    className="w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Phân loại chi phí *
                </label>
                <select
                  data-testid="other-exp-category-select"
                  value={otherExpCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as ExpenseCategory;
                    setOtherExpCategory(nextCat);
                    if (DIRECT_ACCOUNTING_CATEGORIES.has(nextCat)) {
                      setOtherExpFlowType('COMPANY_PREPAID');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="Chi phí khác">Chi phí khác</option>
                  <option value="Chi phí quản lý">Chi phí quản lý</option>
                  {canAccountantRecordTaxOrInternal && (
                    <>
                      <option value="Nộp Thuế TNCN">
                        Nộp Thuế TNCN (Hạch toán trực tiếp)
                      </option>
                      <option value="Phí xử lý hóa đơn">
                        Phí xử lý hóa đơn (Hạch toán trực tiếp)
                      </option>
                      <option value="Chi phí quản lý / Chi phí ngoài không hóa đơn">
                        Chi phí quản lý / Chi phí ngoài không hóa đơn
                      </option>
                    </>
                  )}
                  {canSeeSensitive && (
                    <option value="Chi phí ngoại giao">
                      Chi phí ngoại giao (Bảo mật)
                    </option>
                  )}
                </select>
                {DIRECT_ACCOUNTING_CATEGORIES.has(otherExpCategory) && (
                  <p className="mt-1 text-[11px] font-semibold text-indigo-800">
                    Hạch toán thẳng vào chi phí dự án — KHÔNG tạo lệnh chuyển tiền cho cá nhân.
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Nội dung khoản chi *
                </label>
                <input
                  type="text"
                  required
                  value={otherExpDesc}
                  onChange={(e) => setOtherExpDesc(e.target.value)}
                  placeholder="VD: Xin phép thi công tòa nhà, tiếp khách CĐT, phát sinh hiện trường..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ngày phát sinh
                </label>
                <input
                  type="date"
                  value={otherExpDate}
                  onChange={(e) => setOtherExpDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số tiền trước thuế (VNĐ) *
                </label>
                <CurrencyInput
                  data-testid="other-exp-pretax-input"
                  value={otherExpPreTax}
                  onChangeValue={setOtherExpPreTax}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  VAT (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={otherExpVat}
                  onChange={(e) =>
                    setOtherExpVat(Math.max(0, Number(e.target.value) || 0))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  TNCN (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={otherExpTncn}
                  onChange={(e) =>
                    setOtherExpTncn(Math.max(0, Number(e.target.value) || 0))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <span className="text-[11px] text-amber-900 block">
                  Tổng chi sau thuế
                </span>
                <span className="font-mono-tabular font-bold text-slate-900">
                  {formatVND(
                    calculateExpenseAfterTax({
                      preTaxAmount: otherExpPreTax,
                      vatPercent: otherExpVat,
                      tncnPercent: otherExpTncn,
                    })
                  )}
                </span>
              </div>
            </div>

            {/* Thông tin nhận tiền gợi ý cho Phiếu ĐNTT (Ẩn khi là khoản hạch toán trực tiếp không CK cá nhân) */}
            {!DIRECT_ACCOUNTING_CATEGORIES.has(otherExpCategory) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Người / Đơn vị nhận tiền (trên ĐNTT)
                  </label>
                  <input
                    type="text"
                    value={otherExpRecipientName}
                    onChange={(e) => setOtherExpRecipientName(e.target.value)}
                    placeholder="Họ tên cá nhân hoặc đơn vị..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số tài khoản nhận
                  </label>
                  <input
                    type="text"
                    value={otherExpBankAccount}
                    onChange={(e) => setOtherExpBankAccount(e.target.value)}
                    placeholder="Số TK (nếu cần CK)..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngân hàng
                  </label>
                  <input
                    type="text"
                    value={otherExpBankName}
                    onChange={(e) => setOtherExpBankName(e.target.value)}
                    placeholder="Tên ngân hàng..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ghi chú chi tiết
              </label>
              <input
                type="text"
                value={otherExpNote}
                onChange={(e) => setOtherExpNote(e.target.value)}
                placeholder="Thông tin giải trình thêm (nếu có)..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>

            {/* Upload Chứng từ (Bắt buộc với TH3) */}
            <div
              className={`rounded-lg border p-3 space-y-2 ${
                otherExpFlowType === 'PERSONAL_REIMBURSEMENT'
                  ? 'border-purple-300 bg-purple-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">
                    Hóa đơn / Biên lai / Chứng từ đính kèm{' '}
                    {otherExpFlowType === 'PERSONAL_REIMBURSEMENT' && (
                      <span className="text-rose-700">* Bắt buộc với TH3</span>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Có thể chọn nhiều ảnh hóa đơn hoặc file PDF cùng lúc.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer">
                  {uploadingOtherExpReceipt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {uploadingOtherExpReceipt
                      ? otherExpAiProgressText || 'Đang tải & AI đọc chứng từ...'
                      : '+ Tải lên hóa đơn / chứng từ (AI tự đọc)'}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,.docx,.doc,.xlsx,.xls"
                    disabled={uploadingOtherExpReceipt}
                    onChange={(e) => {
                      void handleOtherExpenseReceiptUpload(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {otherExpAiNotice && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-medium text-indigo-900">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    {otherExpAiNotice}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOtherExpAiNotice(null)}
                    className="text-indigo-700 hover:text-indigo-950 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {otherExpAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {otherExpAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px]"
                    >
                      <a
                        href={att.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{att.name}</span>
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          setOtherExpAttachments((prev) =>
                            prev.filter((x) => x.id !== att.id)
                          )
                        }
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowOtherExpenseForm(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                data-testid="submit-other-expense-btn"
                disabled={savingOtherExp || uploadingOtherExpReceipt}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savingOtherExp ? 'Đang gửi...' : 'Gửi đề xuất chi phí'}
              </button>
            </div>
          </form>
        )}

        {visibleOtherExpenses.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            {isSupervisor
              ? 'Bạn chưa gửi đề xuất chi phí khác hoặc hoàn ứng nào trong dự án này.'
              : 'Chưa có khoản chi trực tiếp / chi phí khác nào được ghi nhận ngoài các hợp đồng KT-02 và PO.'}
          </p>
        ) : (
          <div className="space-y-2.5 text-xs">
            {visibleOtherExpenses.map((exp) => {
              const isDeleted = exp.recordState === 'DELETED';
              const isTransferredOut = exp.recordState === 'TRANSFERRED_OUT';
              const isInactive = !isExpenseActiveRecord(exp);
              const isDiplomatic = exp.category === 'Chi phí ngoại giao';
              const hideSensitiveAmount = isDiplomatic && !canSeeSensitive;
              const isEditingTax = !isInactive && editingTaxExpId === exp.id;
              const statusBadge = getOtherExpenseStatusBadge(exp);
              const receipts =
                exp.receiptAttachments && exp.receiptAttachments.length > 0
                  ? exp.receiptAttachments
                  : exp.attachmentUrl
                  ? [{ id: `leg-${exp.id}`, name: exp.attachmentName || 'Chứng từ', url: exp.attachmentUrl }]
                  : [];
              const uncs = exp.uncAttachments ?? [];
              const isPendingDirectorOtherExp =
                exp.workflowStatus === 'PENDING_LEADER_APPROVAL' ||
                (!exp.workflowStatus && exp.approvalStatus === 'Chờ duyệt');
              const isWaitingPurchasingOtherExp =
                !isInactive && exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE';
              const canLeaderReview =
                !isInactive &&
                isPendingDirectorOtherExp &&
                (currentUser.role === 'SUPER_ADMIN' ||
                  (exp.flowType === 'COMPANY_PREPAID' &&
                    canLeaderApproveOtherExpense(currentUser, project, exp)));
              const displayStatusBadge = isPendingDirectorOtherExp
                ? { label: 'Chờ Giám đốc duyệt', tone: 'amber' as const }
                : isWaitingPurchasingOtherExp
                ? { label: 'Chờ Purchasing thực hiện', tone: 'sky' as const }
                : statusBadge;
              const canAcctProcess = !isInactive && canAccountantProcessOtherExpense(currentUser);
              const canOpenDntt =
                !hideSensitiveAmount &&
                canViewOrOpenOtherExpenseDntt(currentUser, project, exp) &&
                (!isInactive || Boolean(exp.dntt));
              const canResubmit =
                !isInactive &&
                exp.workflowStatus === 'NEED_MORE_DOCS' &&
                canResubmitOtherExpenseDocs(currentUser, project, exp);
              const canDirectorApproveDntt =
                !isInactive &&
                exp.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' &&
                canDirectorApproveReimbursementDntt(currentUser);
              const expAfterTax = calculateExpenseAfterTax(exp);

              const myOtherExpReason = !isInactive
                ? otherExpActionReasonById[exp.id]
                : undefined;

              return (
                <div
                  key={exp.id}
                  id={`alert-target-legacy-expense-${exp.id}`}
                  data-testid={`other-expense-card-${exp.id}`}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    isDeleted
                      ? 'border-slate-300 bg-slate-100/90'
                      : isTransferredOut
                      ? 'border-amber-300 bg-amber-50/75'
                      : myOtherExpReason
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  {/* Visual Audit Trail Badges (DELETED / TRANSFERRED_OUT / TRANSFERRED_IN) */}
                  {isDeleted && (
                    <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-900 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        ĐÃ XÓA bởi {exp.deletedByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(exp.deletedAt)} — Lý do:{' '}
                        {exp.deleteReason || 'Không ghi rõ'}
                      </span>
                    </div>
                  )}

                  {isTransferredOut && (
                    <div className="rounded-lg border border-amber-400 bg-amber-100 px-3 py-1.5 text-[11px] font-bold text-amber-950 flex items-start gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-amber-800 shrink-0 mt-0.5" />
                      <span>
                        ĐÃ DI CHUYỂN SANG DỰ ÁN [{exp.transferredToProjectCode || ''} -{' '}
                        {exp.transferredToProjectName || ''}] bởi{' '}
                        {exp.transferredByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(exp.transferredAt)} — Lý do:{' '}
                        {exp.transferReason || 'Không ghi rõ'}
                      </span>
                    </div>
                  )}

                  {!isInactive && exp.transferredFromProjectId && (
                    <div className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-[11px] font-bold text-sky-900 flex items-start gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
                      <span>
                        Nhận điều chuyển từ Dự án [{exp.transferredFromProjectCode || ''} -{' '}
                        {exp.transferredFromProjectName || ''}] bởi{' '}
                        {exp.transferredFromByName || 'Quản lý'}
                      </span>
                    </div>
                  )}

                  {/* Site Advance Linked Expense Banner (No double-counting) */}
                  {!isInactive &&
                    !isConstructionAdvanceExpense(exp) &&
                    isExpensePaidFromSiteAdvance(exp) && (
                      <div className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-[11px] font-bold text-sky-900 flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                          <span>
                            ĐÃ LIÊN KẾT TRỪ VÀO TẠM ỨNG CÔNG TRƯỜNG — KHÔNG CỘNG TRÙNG TỔNG THỰC CHI
                          </span>
                        </span>
                      </div>
                    )}

                  {/* TH2 Accounting-Only Warning Banner */}
                  {!isInactive && exp.flowType === 'COMPANY_PREPAID' && (
                    <div className="rounded-lg border border-amber-400 bg-amber-100 px-3 py-1.5 text-[11px] font-extrabold text-amber-950 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>CHỈ GHI NHẬN HẠCH TOÁN — KHÔNG CHI TIỀN LẠI</span>
                      </span>
                      <span className="font-mono-tabular font-semibold">
                        Công ty đã chi: {formatDateVN(exp.companyPrepaidDate || exp.date)}
                        {exp.companyPrepaidVoucher ? ` · CT: ${exp.companyPrepaidVoucher}` : ''}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`font-bold text-[13px] ${
                            isInactive ? 'text-slate-500 line-through' : 'text-slate-900'
                          }`}
                        >
                          {hideSensitiveAmount
                            ? 'Chi phí ngoại giao (Bảo mật)'
                            : exp.description}
                        </span>
                        {myOtherExpReason && (
                          <span
                            data-testid={`other-expense-my-action-badge-${exp.id}`}
                            className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                          >
                            🔴 Việc của bạn: {myOtherExpReason}
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {exp.category}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-semibold">
                          {exp.isNoPersonalTransfer
                            ? 'Hạch toán trực tiếp · Không CK cá nhân'
                            : getOtherExpenseFlowLabel(exp.flowType)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            displayStatusBadge.tone === 'emerald'
                              ? 'bg-emerald-100 text-emerald-800'
                              : displayStatusBadge.tone === 'rose'
                              ? 'bg-rose-100 text-rose-800'
                              : displayStatusBadge.tone === 'purple'
                              ? 'bg-purple-100 text-purple-800'
                              : displayStatusBadge.tone === 'sky'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {displayStatusBadge.label}
                        </span>
                        {isWaitingPurchasingOtherExp && onJumpToPurchaseOrdersTab && (
                          <button
                            type="button"
                            onClick={() => onJumpToPurchaseOrdersTab()}
                            className="px-2 py-0.5 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[10px] font-bold cursor-pointer"
                          >
                            → Mở hàng đợi Purchasing
                          </button>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          Người đề nghị: <strong>{exp.enteredBy}</strong>
                        </span>
                        <span>· {formatDateVN(exp.date)}</span>
                        <span>
                          · VAT {exp.vatPercent}% · TNCN {exp.tncnPercent}%
                        </span>
                        {exp.recipientName && (
                          <span>
                            · Nhận tiền: <strong>{exp.recipientName}</strong>
                            {exp.bankAccountNumber
                              ? ` (${exp.bankAccountNumber}${exp.bankName ? ` - ${exp.bankName}` : ''})`
                              : ''}
                          </span>
                        )}
                        {exp.dntt?.requestNumber && (
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            · ĐNTT: {exp.dntt.requestNumber}
                          </span>
                        )}
                      </div>

                      {!hideSensitiveAmount && (receipts.length > 0 || uncs.length > 0) && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                          {receipts.map((att) => (
                            <a
                              key={att.id}
                              href={att.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-700 hover:underline font-semibold"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>HĐ/CT: {att.name}</span>
                            </a>
                          ))}
                          {uncs.map((att) => (
                            <a
                              key={att.id}
                              href={att.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800 hover:underline font-semibold"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>UNC: {att.name}</span>
                            </a>
                          ))}
                        </div>
                      )}

                      {!isInactive &&
                        exp.docReturnReason &&
                        exp.workflowStatus === 'NEED_MORE_DOCS' && (
                          <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                            <strong>Kế toán yêu cầu bổ sung chứng từ:</strong> {exp.docReturnReason}
                          </div>
                        )}

                      {!isInactive &&
                        exp.rejectionReason &&
                        (exp.workflowStatus === 'REJECTED' || exp.approvalStatus === 'Từ chối') && (
                          <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                            <strong>Lý do từ chối:</strong> {exp.rejectionReason}
                          </div>
                        )}
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      {isEditingTax && canManageAllExpenses ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.1}
                            value={editTaxVat}
                            onChange={(e) =>
                              setEditTaxVat(Math.max(0, Number(e.target.value) || 0))
                            }
                            aria-label="VAT (%)"
                            className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right"
                          />
                          <span>% VAT</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.1}
                            value={editTaxTncn}
                            onChange={(e) =>
                              setEditTaxTncn(Math.max(0, Number(e.target.value) || 0))
                            }
                            aria-label="TNCN (%)"
                            className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right"
                          />
                          <span>% TNCN</span>
                          <button
                            type="button"
                            onClick={() => void handleSaveExpenseTax(exp.id)}
                            className="px-2 py-1 rounded bg-slate-900 text-white font-semibold cursor-pointer"
                          >
                            Lưu
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTaxExpId(null)}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono-tabular font-bold text-sm ${
                              isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                            }`}
                          >
                            {hideSensitiveAmount
                              ? 'Bảo mật'
                              : formatVND(expAfterTax)}
                          </span>
                          {!isInactive &&
                            canManageAllExpenses &&
                            !hideSensitiveAmount &&
                            exp.workflowStatus !== 'COMPLETED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTaxExpId(exp.id);
                                  setEditTaxVat(exp.vatPercent);
                                  setEditTaxTncn(exp.tncnPercent);
                                }}
                                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Sửa thuế
                              </button>
                            )}
                        </div>
                      )}

                      {/* Action Buttons Strip */}
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {canOpenDntt && (
                          <button
                            type="button"
                            data-testid={`open-other-dntt-btn-${exp.id}`}
                            onClick={() => setActiveDnttExpenseId(exp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 font-semibold cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-amber-700" />
                            <span>
                              {isInactive
                                ? 'Xem lại Phiếu ĐNTT cũ'
                                : exp.dntt
                                ? 'Xem / Sửa Phiếu ĐNTT'
                                : 'Lập / Xem Phiếu ĐNTT'}
                            </span>
                          </button>
                        )}

                        {canLeaderReview && (
                          <>
                            <button
                              type="button"
                              data-testid={`leader-approve-other-exp-${exp.id}`}
                              onClick={() => {
                                if (exp.workflowStatus && onLeaderReviewOtherExpense) {
                                  void onLeaderReviewOtherExpense(
                                    project.id,
                                    exp.id,
                                    'APPROVE'
                                  );
                                } else {
                                  void onApproveExpense(project.id, exp.id);
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                            >
                              {exp.flowType === 'COMPANY_PREPAID'
                                ? 'Xác nhận vào dự án'
                                : '✅ Phê duyệt'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingExpenseId(exp.id);
                                setRejectExpenseReason('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-semibold cursor-pointer"
                            >
                              Từ chối
                            </button>
                          </>
                        )}

                        {canAcctProcess &&
                          exp.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK' && (
                            <button
                              type="button"
                              data-testid={`acct-check-docs-btn-${exp.id}`}
                              onClick={() => setActiveDnttExpenseId(exp.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                            >
                              <FileCheck2 className="w-3.5 h-3.5" />
                              <span>Kiểm tra chứng từ &amp; Lập ĐNTT</span>
                            </button>
                          )}

                        {canDirectorApproveDntt && onDirectorReviewTh3Dntt && (
                          <button
                            type="button"
                            data-testid={`director-approve-th3-btn-${exp.id}`}
                            onClick={() =>
                              void onDirectorReviewTh3Dntt(project.id, exp.id, 'APPROVE')
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-800 text-white font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Phê duyệt chi hoàn ứng</span>
                          </button>
                        )}

                        {canAcctProcess &&
                          (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
                            exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
                            exp.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY') &&
                          onFinalizeOtherExpense && (
                            <button
                              type="button"
                              data-testid={`acct-finalize-other-exp-${exp.id}`}
                              onClick={() =>
                                void onFinalizeOtherExpense(project.id, exp.id, {})
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
                                  ? 'Xác nhận đã ghi nhận vào dự án'
                                  : exp.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY'
                                  ? 'Xác nhận đã chi hoàn ứng'
                                  : 'Xác nhận đã giải ngân'}
                              </span>
                            </button>
                          )}

                        {canResubmit && (
                          <button
                            type="button"
                            onClick={() => {
                              setResubmittingExpenseId(exp.id);
                              setResubmitAttachments(exp.receiptAttachments ?? []);
                              setResubmitNote(exp.note || '');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Bổ sung chứng từ &amp; Gửi lại</span>
                          </button>
                        )}

                        {!isInactive &&
                          canManageAllExpenses &&
                          !exp.isNoPersonalTransfer && (
                            <button
                              type="button"
                              data-testid={`add-tax-fee-btn-${exp.id}`}
                              disabled={isInternalExpenseLocked}
                              title={
                                isInternalExpenseLocked
                                  ? internalExpenseLockReason
                                  : 'Bổ sung Thuế TNCN / Phí xử lý hóa đơn (Hạch toán trực tiếp vào chi phí dự án)'
                              }
                              onClick={() => {
                                if (isInternalExpenseLocked) return;
                                handleOpenTaxFeeQuickAdd(exp, expAfterTax);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {isInternalExpenseLocked ? (
                                <Lock className="w-3.5 h-3.5" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>Thuế TNCN / Phí HĐ</span>
                            </button>
                          )}

                        {!isInactive && canManageOrTransfer && onTransferOtherExpense && (
                          <button
                            type="button"
                            data-testid={`other-exp-transfer-btn-${exp.id}`}
                            onClick={() =>
                              openTransferModal({
                                kind: 'OTHER_EXPENSE',
                                id: exp.id,
                                title: exp.description,
                                subtitle: exp.category,
                                amount: expAfterTax,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>Chuyển dự án</span>
                          </button>
                        )}

                        {!isInactive && canManageOrTransfer && onSoftDeleteOtherExpense && (
                          <button
                            type="button"
                            data-testid={`other-exp-delete-btn-${exp.id}`}
                            onClick={() =>
                              openDeleteModal({
                                kind: 'OTHER_EXPENSE',
                                id: exp.id,
                                title: exp.description,
                                subtitle: exp.category,
                                amount: expAfterTax,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Inline Quick-Add: Thuế TNCN / Phí xử lý hóa đơn (Trước quyết toán) */}
                  {taxFeeTargetExpId === exp.id && canAccountantRecordTaxOrInternal && (
                    <div
                      data-testid={`tax-fee-inline-form-${exp.id}`}
                      className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-indigo-950">
                          Bổ sung Thuế TNCN / Phí xử lý hóa đơn (Hạch toán thẳng vào chi phí dự án — Không CK cá nhân)
                        </span>
                        <button
                          type="button"
                          onClick={() => setTaxFeeTargetExpId(null)}
                          className="text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {taxFeeError && (
                        <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800">
                          {taxFeeError}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                        <div>
                          <label className="block font-semibold text-indigo-950 mb-1">
                            Loại hạch toán
                          </label>
                          <select
                            value={taxFeeCategory}
                            onChange={(e) =>
                              setTaxFeeCategory(
                                e.target.value as 'Nộp Thuế TNCN' | 'Phí xử lý hóa đơn'
                              )
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-semibold"
                          >
                            <option value="Nộp Thuế TNCN">Nộp Thuế TNCN</option>
                            <option value="Phí xử lý hóa đơn">Phí xử lý hóa đơn</option>
                          </select>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="font-semibold text-indigo-950">
                              Số tiền thực tế (VNĐ)
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setTaxFeeAmount(Math.max(0, Math.round(expAfterTax * 0.1)))
                              }
                              className="text-[10px] font-bold text-indigo-700 hover:underline cursor-pointer"
                            >
                              Gợi ý 10%
                            </button>
                          </div>
                          <CurrencyInput
                            data-testid={`tax-fee-amount-input-${exp.id}`}
                            value={taxFeeAmount}
                            onChangeValue={setTaxFeeAmount}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono-tabular font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-indigo-950 mb-1">
                            Số chứng từ / Ghi chú
                          </label>
                          <input
                            type="text"
                            value={taxFeeVoucher}
                            onChange={(e) => setTaxFeeVoucher(e.target.value)}
                            placeholder="VD: GNT thuế / Hóa đơn VAT số..."
                            className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setTaxFeeTargetExpId(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          data-testid={`submit-tax-fee-btn-${exp.id}`}
                          disabled={savingTaxFee}
                          onClick={() => void handleSubmitTaxFeeQuickAdd(exp)}
                          className="px-3.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          {savingTaxFee
                            ? 'Đang hạch toán...'
                            : 'Ghi nhận vào chi phí dự án'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Reject Reason Prompt */}
                  {rejectingExpenseId === exp.id && (
                    <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 space-y-2 text-xs">
                      <label className="block font-bold text-rose-900">
                        Nhập lý do từ chối khoản chi *
                      </label>
                      <input
                        type="text"
                        value={rejectExpenseReason}
                        onChange={(e) => setRejectExpenseReason(e.target.value)}
                        placeholder="VD: Chưa đúng định mức hoặc thiếu thông tin..."
                        className="w-full px-3 py-1.5 rounded border border-rose-300 bg-white"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRejectingExpenseId(null)}
                          className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (exp.workflowStatus && onLeaderReviewOtherExpense) {
                              const r = await onLeaderReviewOtherExpense(
                                project.id,
                                exp.id,
                                'REJECT',
                                rejectExpenseReason
                              );
                              if (r && !r.ok) {
                                setFeedback({
                                  type: 'err',
                                  text: r.error || 'Vui lòng nhập lý do từ chối.',
                                });
                                return;
                              }
                            } else {
                              await onRejectExpense(project.id, exp.id);
                            }
                            setRejectingExpenseId(null);
                          }}
                          className="px-3 py-1 rounded bg-rose-700 text-white font-semibold cursor-pointer"
                        >
                          Xác nhận từ chối
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline TH3 Resubmit Additional Docs */}
                  {resubmittingExpenseId === exp.id && canResubmit && onResubmitTh3Docs && (
                    <div className="rounded-lg border border-purple-300 bg-purple-50 p-3 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-purple-950">
                          Tải bổ sung chứng từ hoàn ứng
                        </span>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-semibold cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{uploadingResubmit ? 'Đang tải...' : 'Chọn thêm tệp'}</span>
                          <input
                            type="file"
                            multiple
                            accept="image/*,.pdf"
                            onChange={(e) => void handleResubmitUpload(e.target.files)}
                            className="hidden"
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {resubmitAttachments.map((att) => (
                          <div
                            key={att.id}
                            className="inline-flex items-center gap-1 rounded border border-purple-200 bg-white px-2 py-0.5"
                          >
                            <span>{att.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setResubmitAttachments((prev) =>
                                  prev.filter((x) => x.id !== att.id)
                                )
                              }
                              className="text-rose-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={resubmitNote}
                        onChange={(e) => setResubmitNote(e.target.value)}
                        placeholder="Ghi chú giải trình gửi Kế toán..."
                        className="w-full px-3 py-1.5 rounded border border-purple-300 bg-white"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setResubmittingExpenseId(null)}
                          className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={uploadingResubmit}
                          onClick={async () => {
                            const r = await onResubmitTh3Docs(project.id, exp.id, {
                              attachments: resubmitAttachments,
                              note: resubmitNote,
                            });
                            if (r && !r.ok) {
                              setFeedback({
                                type: 'err',
                                text: r.error || 'Không thể gửi lại chứng từ.',
                              });
                              return;
                            }
                            setResubmittingExpenseId(null);
                            setFeedback({
                              type: 'ok',
                              text: 'Đã bổ sung chứng từ và gửi lại Kế toán kiểm tra.',
                            });
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded bg-purple-700 text-white font-semibold cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>Gửi lại Kế toán</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KHỐI 4: Theo dõi & Đối soát Tạm ứng Công trường (PM / GĐDA / Kế toán / Giám đốc duyệt & tất toán) */}
      <SiteAdvanceSettlementPanel
        project={project}
        currentUser={currentUser}
        onCreateSiteAdvance={onCreateSiteAdvance}
        onReviewSiteAdvance={onReviewSiteAdvance}
        onDisburseSiteAdvance={onDisburseSiteAdvance}
        onSaveSiteAdvanceDraft={onSaveSiteAdvanceDraft}
        onSubmitSiteAdvanceSettlement={onSubmitSiteAdvanceSettlement}
        onReconcileSiteAdvance={onReconcileSiteAdvance}
        onCreateFieldPoProposal={onCreateFieldPoProposal}
        onReviewFieldPoProposalAdvance={onReviewFieldPoProposalAdvance}
        onJumpToPurchaseOrdersTab={onJumpToPurchaseOrdersTab}
        onCreateAdHocPaymentRequest={onCreateAdHocPaymentRequest}
        actionReasonByAdvanceId={advanceActionReasonById}
        onlyShowActionable={onlyMyActions}
      />

      {/* MODAL 1: Accountant Edit KT-02 Entry */}
      {accountantModalOpen && isAccountant && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Nhập hoặc chỉnh sửa dòng công nợ KT-02"
        >
          <div className="w-full max-w-xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
              <h3 className="text-sm font-bold">
                {editingEntryId
                  ? 'Chỉnh sửa dòng công nợ KT-02 (Tự động lưu lịch sử ⚠️)'
                  : 'Thêm dòng công nợ / chi phí mới (Form KT-02)'}
              </h3>
              <button
                type="button"
                onClick={() => setAccountantModalOpen(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAccountantSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phân loại công nợ *
                  </label>
                  <select
                    value={acctCategory}
                    onChange={(e) => setAcctCategory(e.target.value as Kt02Category)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {KT02_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nhà thầu / Đối tượng *
                  </label>
                  <input
                    type="text"
                    required
                    value={acctVendor}
                    onChange={(e) => setAcctVendor(e.target.value)}
                    placeholder="VD: Công ty Nội thất An Cường"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nội dung công việc / Hàng hóa *
                  </label>
                  <input
                    type="text"
                    required
                    value={acctScope}
                    onChange={(e) => setAcctScope(e.target.value)}
                    placeholder="VD: Cung cấp & lắp đặt vách gỗ veneer khu sảnh"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá trị HĐ / BG / PO trước thuế (VNĐ) *
                  </label>
                  <CurrencyInput
                    value={acctPreTax}
                    onChangeValue={setAcctPreTax}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phát sinh tăng/giảm (VNĐ)
                  </label>
                  <CurrencyInput
                    allowNegative
                    value={acctVariation}
                    onChangeValue={setAcctVariation}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thuế VAT (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={acctVat}
                    onChange={(e) => setAcctVat(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thuế TNCN (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={acctTncn}
                    onChange={(e) => setAcctTncn(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acctHasWarranty}
                      onChange={(e) => setAcctHasWarranty(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <span className="font-semibold text-slate-800">
                      Tách giữ lại Bảo hành
                    </span>
                  </label>
                  {acctHasWarranty && (
                    <div className="flex items-center gap-1.5">
                      <span>Tỷ lệ:</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={0.5}
                        value={acctWarrantyPct}
                        onChange={(e) =>
                          setAcctWarrantyPct(Number(e.target.value) || 5)
                        }
                        className="w-16 px-2 py-1 rounded border border-slate-300 bg-white font-mono-tabular text-right"
                      />
                      <span>%</span>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú chứng từ / điều khoản
                  </label>
                  <input
                    type="text"
                    value={acctNote}
                    onChange={(e) => setAcctNote(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAccountantModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                >
                  Lưu vào bảng KT-02
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Site Supervisor / Purchasing Field Payment Request */}
      {fieldModalMode && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Gửi đề nghị Kế toán làm Tạm ứng hoặc Thanh toán"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
              <h3 className="text-sm font-bold">
                {fieldModalMode === 'SUPERVISOR'
                  ? 'Báo Tổ thợ / Vật tư ngoài công trường'
                  : 'Báo Vật tư / Thiết bị đặt mua'}
              </h3>
              <button
                type="button"
                onClick={() => setFieldModalMode(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleFieldRequestSubmit} className="p-5 space-y-4 text-xs">
              {fieldModalMode === 'SUPERVISOR' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Loại chi phí công trường
                  </label>
                  <select
                    value={fieldCategory}
                    onChange={(e) => setFieldCategory(e.target.value as Kt02Category)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Tổ thợ - Nhân công">Tổ thợ - Nhân công</option>
                    <option value="Vật tư công trường">Vật tư công trường</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Tên Tổ thợ / Cửa hàng vật tư *'
                    : 'Tên Nhà cung cấp *'}
                </label>
                <input
                  type="text"
                  required
                  value={fieldVendor}
                  onChange={(e) => setFieldVendor(e.target.value)}
                  placeholder={
                    fieldModalMode === 'SUPERVISOR'
                      ? 'VD: Tổ thợ nề anh Hùng / Cửa hàng VLXD Thành Công'
                      : 'VD: Công ty TNHH Thiết bị Chiếu sáng Philips'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Nội dung công việc / Vật tư ngoài *'
                    : 'Tên Vật tư / Thiết bị đặt mua *'}
                </label>
                <input
                  type="text"
                  required
                  value={fieldScope}
                  onChange={(e) => setFieldScope(e.target.value)}
                  placeholder="Mô tả rõ khối lượng, quy cách..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số tiền trước thuế (VNĐ) *
                </label>
                <CurrencyInput
                  value={fieldPreTax}
                  onChangeValue={setFieldPreTax}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-semibold"
                />
                <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                  {formatVND(fieldPreTax)}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fieldHasAdvance}
                    onChange={(e) => setFieldHasAdvance(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="font-semibold text-slate-900">
                    Có tạm ứng trước khi hoàn thành?
                  </span>
                </label>

                {fieldHasAdvance ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600">% Tạm ứng:</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={fieldAdvancePct}
                        onChange={(e) =>
                          setFieldAdvancePct(
                            Math.min(100, Math.max(0, Number(e.target.value) || 0))
                          )
                        }
                        className="w-20 px-2.5 py-1 rounded border border-slate-300 bg-white font-mono-tabular text-right"
                      />
                      <span>%</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-slate-500 block">
                        Số tiền đề nghị tạm ứng
                      </span>
                      <span className="font-mono-tabular font-bold text-amber-800">
                        {formatVND(Math.round((fieldPreTax * fieldAdvancePct) / 100))}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    Thanh toán toàn bộ sau khi hoàn thành &amp; nghiệm thu.
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú thêm
                </label>
                <input
                  type="text"
                  value={fieldNote}
                  onChange={(e) => setFieldNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setFieldModalMode(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Gửi Kế toán làm Tạm ứng / Thanh toán'
                    : 'Gửi Kế toán tạm ứng / thanh toán'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Accountant Settle Entry (Chốt Quyết toán) */}
      {settlingEntry && isAccountant && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Chốt giá trị quyết toán"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Chốt Giá trị Quyết toán (Form KT-02)</h3>
              <button
                type="button"
                onClick={() => setSettlingEntry(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSettle} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600">
                Hạng mục: <strong className="text-slate-900">{settlingEntry.vendorName}</strong> —{' '}
                {settlingEntry.workScope}
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Giá trị Quyết toán chính thức (VNĐ) *
                </label>
                <CurrencyInput
                  value={settleAmountInput}
                  onChangeValue={setSettleAmountInput}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold text-sm"
                />
                <p className="text-[11px] font-mono-tabular text-emerald-700 mt-1">
                  {formatVND(settleAmountInput)} · Sau khi chốt sẽ tự động cộng vào tổng chi phí thực tế dự án.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSettlingEntry(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                >
                  Xác nhận Quyết toán
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Yellow Warning Triangle (⚠️) Edit History Inspector */}
      {historyModalEntry && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lịch sử chỉnh sửa số liệu KT-02"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-amber-200 bg-amber-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-amber-950">
                  Lịch sử chỉnh sửa số liệu — {historyModalEntry.vendorName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalEntry(null)}
                className="text-amber-800 hover:text-amber-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[65vh] overflow-y-auto space-y-2.5 text-xs">
              {historyModalEntry.editHistory.length === 0 ? (
                <p className="text-slate-500">Chưa có lịch sử chỉnh sửa nào.</p>
              ) : (
                historyModalEntry.editHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{item.fieldLabel}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {new Date(item.editedAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    <div className="mt-1 font-mono-tabular">
                      <span className="line-through text-rose-600">{item.oldValue}</span>
                      <span className="mx-2 text-slate-400">→</span>
                      <span className="font-bold text-emerald-700">{item.newValue}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Người chỉnh sửa: {item.editedBy}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
              {isLeaderApprover && historyModalEntry.hasEditWarning ? (
                <button
                  type="button"
                  onClick={() => {
                    const id = historyModalEntry.id;
                    setHistoryModalEntry(null);
                    void onKt02LeaderApprove?.(project.id, id);
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Phê duyệt thay đổi này
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setHistoryModalEntry(null)}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Other Expense ĐNTT (Request for Payment - A4 Portrait) */}
      {activeDnttExpense && onSaveOtherExpenseDntt && (
        <OtherExpenseDnttModal
          project={project}
          allProjects={allProjects && allProjects.length > 0 ? allProjects : [project]}
          expense={activeDnttExpense}
          currentUser={currentUser}
          users={users}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setActiveDnttExpenseId(null)}
          onSaveDntt={onSaveOtherExpenseDntt}
          onTh3CheckDocs={onAccountantCheckTh3Docs}
          onDirectorReviewTh3Dntt={onDirectorReviewTh3Dntt}
          onFinalizeOtherExpense={onFinalizeOtherExpense}
        />
      )}

      {/* MODAL 6: Soft-Delete Expense / KT-02 Entry (Keep Visual Audit Row) */}
      {deleteModalTarget && canManageOrTransfer && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa khoản chi phí (Giữ lưu vết)"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-700" />
                <h3 className="text-sm font-bold text-rose-950">
                  Xóa khoản chi phí / công nợ (Lưu vết kiểm soát)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalTarget(null)}
                className="text-rose-700 hover:text-rose-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSoftDelete} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">
                  {deleteModalTarget.subtitle} · Dự án {project.code}
                </p>
                <p className="font-bold text-slate-900 text-sm">
                  {deleteModalTarget.title}
                </p>
                <p className="font-mono-tabular font-bold text-rose-700">
                  Giá trị: {formatVND(deleteModalTarget.amount)}
                </p>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950 space-y-1">
                <p className="font-bold">Cơ chế lưu vết &amp; loại trừ tài chính:</p>
                <p>
                  • Dòng này sẽ <strong>KHÔNG biến mất</strong> khỏi bảng mà chuyển sang trạng thái{' '}
                  <strong>ĐÃ XÓA</strong> (nền xám, gạch ngang, gắn huy hiệu lưu vết).
                </p>
                <p>
                  • Giá trị tiền sẽ bị loại trừ hoàn toàn khỏi Tổng chi thực tế, % giải ngân dự toán và Bảng Chia Quỹ Thưởng.
                </p>
                <p>
                  • Hệ thống tự động gửi thông báo tới Giám đốc, Kế toán, GĐDA, PM và Người khởi tạo dự án.
                </p>
              </div>

              {deleteModalError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 font-semibold">
                  {deleteModalError}
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Lý do xóa khoản chi *
                </label>
                <textarea
                  rows={3}
                  required
                  value={deleteReasonInput}
                  onChange={(e) => setDeleteReasonInput(e.target.value)}
                  placeholder="VD: Nhập trùng chứng từ, hủy hạng mục thi công hoặc đã quyết toán ở phiếu khác..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setDeleteModalTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="confirm-soft-delete-btn"
                  disabled={submittingDelete}
                  className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {submittingDelete ? 'Đang xử lý...' : 'Xác nhận Xóa & Lưu vết'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 7: Transfer Expense / KT-02 Entry to Another Project */}
      {transferModalTarget && canManageOrTransfer && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Điều chuyển khoản chi phí sang dự án khác"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-sky-200 bg-sky-50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-sky-700" />
                <h3 className="text-sm font-bold text-sky-950">
                  Điều chuyển Chi phí / Công nợ sang Dự án khác
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalTarget(null)}
                className="text-sky-700 hover:text-sky-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmTransfer} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">
                  Dự án gốc (A): {project.code} - {project.name}
                </p>
                <p className="font-bold text-slate-900 text-sm">
                  {transferModalTarget.title}
                </p>
                <p className="font-mono-tabular font-bold text-sky-800">
                  Giá trị điều chuyển: {formatVND(transferModalTarget.amount)}
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Chọn Dự án đích (B) *
                </label>
                {transferableTargets.length === 0 ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                    Hiện chưa có dự án nào khác trong hệ thống để điều chuyển.
                  </p>
                ) : (
                  <select
                    required
                    data-testid="transfer-target-project-select"
                    value={transferTargetProjectId}
                    onChange={(e) => setTransferTargetProjectId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900"
                  >
                    <option value="">-- Chọn dự án tiếp nhận --</option>
                    {transferableTargets.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.code}] {p.name} ({p.stage === 'IN_EXECUTION' ? 'Đang thực hiện' : p.stage === 'COMPLETED' ? 'Hoàn thành' : p.stage})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Lý do điều chuyển *
                </label>
                <textarea
                  rows={3}
                  required
                  value={transferReasonInput}
                  onChange={(e) => setTransferReasonInput(e.target.value)}
                  placeholder="VD: Hạch toán nhầm mã dự án, vật tư chuyển sang thi công công trình B..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-3 text-[11px] text-sky-950 space-y-1">
                <p className="font-bold">Đồng bộ tự động tại cả 2 dự án:</p>
                <p>
                  • <strong>Dự án gốc ({project.code}):</strong> Giữ nguyên dòng hiển thị ở trạng thái <strong>ĐÃ ĐIỀU CHUYỂN ĐI</strong> (gạch ngang, loại khỏi tổng chi &amp; quỹ thưởng).
                </p>
                <p>
                  • <strong>Dự án đích:</strong> Tiếp nhận nguyên vẹn số tiền, VAT/TNCN, chứng từ, tự động cộng dồn Tổng chi thực tế, cảnh báo 67%/100% dự toán và tính lại Quỹ thưởng.
                </p>
                <p>
                  • Tự động gửi thông báo kiểm soát tới các bên liên quan của cả 2 dự án.
                </p>
              </div>

              {transferModalError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 font-semibold">
                  {transferModalError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTransferModalTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="confirm-transfer-expense-btn"
                  disabled={submittingTransfer || transferableTargets.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>
                    {submittingTransfer ? 'Đang điều chuyển...' : 'Xác nhận Điều chuyển Dự án'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 8: Quick PO Payment Request (ĐNTT) View / Complete / Confirm Payment directly from KT-02 */}
      {activePoDntt && (
        <PaymentRequestPdfModal
          project={project}
          paymentRequest={activePoDntt}
          siblingPaymentRequests={(project.paymentRequests ?? []).filter(
            (r) => r.poId === activePoDntt.poId
          )}
          onSelectSiblingRequest={(reqId) => setActivePoDnttId(reqId)}
          onCreateAdHocPaymentRequest={
            onCreateAdHocPaymentRequest
              ? (poId, payload) =>
                  onCreateAdHocPaymentRequest(project.id, poId, payload)
              : undefined
          }
          currentUser={currentUser}
          users={users}
          companyLogoUrl={companyLogoUrl}
          canEdit={canEditPoDntt}
          onClose={() => setActivePoDnttId(null)}
          onSaveDetails={async (reqId, updates) => {
            if (!onUpsertPaymentRequest) {
              return { ok: false, error: 'Chức năng lưu ĐNTT chưa sẵn sàng.' };
            }
            return onUpsertPaymentRequest(project.id, reqId, updates);
          }}
          onCompleteRequest={async (reqId) => {
            if (!onCompletePaymentRequest) {
              return { ok: false, error: 'Chức năng gửi ĐNTT sang Kế toán chưa sẵn sàng.' };
            }
            return onCompletePaymentRequest(project.id, reqId);
          }}
          onAccountantApprovePrint={
            onAccountantApprovePaymentRequestPrint
              ? async (reqId) => onAccountantApprovePaymentRequestPrint(project.id, reqId)
              : undefined
          }
          onApproveDnttTier={
            onApprovePaymentRequestTier
              ? async (reqId, tier) => onApprovePaymentRequestTier(project.id, reqId, tier)
              : undefined
          }
          onAccountantReturn={
            onAccountantReturnPaymentRequest
              ? async (reqId, reason) =>
                  onAccountantReturnPaymentRequest(project.id, reqId, reason)
              : undefined
          }
          onConfirmPaid={async (reqId, payload) => {
            if (!onConfirmPaymentRequestPaid) {
              return { ok: false, error: 'Chức năng xác nhận chi ĐNTT chưa sẵn sàng.' };
            }
            return onConfirmPaymentRequestPaid(project.id, reqId, payload);
          }}
          onOpenRemainderRequest={(remainderId) => setActivePoDnttId(remainderId)}
        />
      )}
      {/* MODAL 9: Direct Payment History Modal for legacy KT-02 rows without a linked PO */}
      {detailModalEntry && (() => {
        const dp = resolveKt02PipelineState(detailModalEntry, project);
        const detailLinkedPo =
          dp.linkedPo ?? resolveLinkedPoForKt02Entry(detailModalEntry, project) ?? null;
        const dm = computeKt02RowMetrics(detailModalEntry, detailLinkedPo);
        const dmDisplayTotal = dm.hasFinalSettlement
          ? dm.effectiveBaseline
          : dm.contractValueAfterTax || dm.paidTotal;
        const dmPaidLocked = dmDisplayTotal > 0 && dm.remainingTotal <= 0;
        return (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
            role="dialog"
            aria-modal="true"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDetailModalEntryId(null);
            }}
          >
            <div
              className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 bg-slate-900 text-white px-5 py-3.5">
                <div className="min-w-0">
                  <h4 className="font-bold text-sm truncate">
                    {detailModalEntry.vendorName}
                  </h4>
                  <p className="text-[11px] text-slate-300 truncate">
                    {detailModalEntry.category} · {detailModalEntry.workScope}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModalEntryId(null)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Đóng
                </button>
              </div>
              <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
                <div className="grid grid-cols-3 gap-3 font-mono-tabular">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="font-sans text-[11px] text-slate-500 block">Tổng HĐ</span>
                    <span className="font-bold text-slate-900 text-sm">{formatVND(dmDisplayTotal)}</span>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                    <span className="font-sans text-[11px] text-emerald-800 block">Đã thanh toán</span>
                    <span className="font-bold text-emerald-700 text-sm">{formatVND(dm.paidTotal)}</span>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <span className="font-sans text-[11px] text-slate-500 block">Còn lại</span>
                    <span className="font-bold text-slate-900 text-sm">{formatVND(dm.remainingTotal)}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-bold text-slate-800">
                    Lịch sử thanh toán ({detailModalEntry.installments.length})
                  </div>
                  {detailModalEntry.installments.length === 0 ? (
                    <p className="text-slate-500">Chưa phát sinh đợt thanh toán.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {detailModalEntry.installments.map((inst) => (
                        <div
                          key={inst.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">{inst.label}</span>
                            <span className="text-slate-500 ml-2">{formatDateVN(inst.date)}</span>
                            {inst.note && <span className="text-slate-500 ml-2">· {inst.note}</span>}
                          </div>
                          <span className="font-mono-tabular font-bold text-emerald-700">
                            {formatVND(inst.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    {dmPaidLocked ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600">
                        <Lock className="w-3.5 h-3.5" />
                        Đã thanh toán — Khóa Sửa/Xóa
                      </span>
                    ) : (
                      isAccountant && (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailModalEntryId(null);
                            openAccountantEdit(detailModalEntry);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Sửa KT-02
                        </button>
                      )
                    )}
                    {isAccountant && (
                      <button
                        type="button"
                        onClick={() => {
                          setDetailModalEntryId(null);
                          setSettlingEntry(detailModalEntry);
                          setSettleAmountInput(
                            detailModalEntry.isSettled
                              ? detailModalEntry.settledAmount
                              : dm.contractValueAfterTax
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        Quyết toán
                      </button>
                    )}
                    {detailModalEntry.editHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setDetailModalEntryId(null);
                          setHistoryModalEntry(detailModalEntry);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        Lịch sử sửa
                      </button>
                    )}
                  </div>
                  {isLeaderApprover &&
                    (detailModalEntry.status === 'Chờ duyệt chi' ||
                      detailModalEntry.hasEditWarning ||
                      detailModalEntry.installments.some((i) => !i.approved)) && (
                      <button
                        type="button"
                        onClick={() => {
                          void onKt02LeaderApprove?.(project.id, detailModalEntry.id);
                          setDetailModalEntryId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Duyệt chi
                      </button>
                    )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {showKt02ImportModal && onImportKt02Excel && (
        <Kt02ExcelImportModal
          isOpen={showKt02ImportModal}
          onClose={() => setShowKt02ImportModal(false)}
          projectLabel={`${project.code} — ${project.name}`}
          mode="existing"
          isAccountantDelegated={isAccountantPoDelegated(project, users)}
          onConfirmImport={async (payload) => {
            const res = await onImportKt02Excel(project.id, payload);
            if (res && !res.ok) {
              setFeedback({
                type: 'err',
                text: res.error || 'Không thể nạp dữ liệu KT-02 lên máy chủ.',
              });
            } else {
              setFeedback({
                type: 'ok',
                text:
                  res?.message ||
                  'Đã nạp thành công dữ liệu từ File Excel Form KT-02 và đồng bộ Supabase.',
              });
            }
          }}
        />
      )}
      {auditRequestPoId &&
        (() => {
          const targetPo = (project.purchaseOrders ?? []).find(
            (p) => p.id === auditRequestPoId
          );
          if (!targetPo || !onRequestPurchasingAudit) return null;
          const siblingPos = duplicatePoStats.getSiblingActivePos(targetPo);
          return (
            <PoAuditRequestModal
              po={targetPo}
              siblingPos={siblingPos}
              onClose={() => setAuditRequestPoId(null)}
              onSubmit={async (poId, auditNote) => {
                const res = await onRequestPurchasingAudit(project.id, poId, auditNote);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã gửi yêu cầu Purchasing kiểm tra ${targetPo.poNumber} (${targetPo.partnerName}) và đồng bộ Supabase.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}
      {resolvingDuplicatePoId &&
        (() => {
          const targetPo = (project.purchaseOrders ?? []).find(
            (p) => p.id === resolvingDuplicatePoId
          );
          if (!targetPo) return null;
          const siblingPos = duplicatePoStats.getSiblingActivePos(targetPo);
          return (
            <PoDuplicateResolveModal
              project={project}
              targetPo={targetPo}
              siblingPos={siblingPos}
              paymentRequests={project.paymentRequests ?? []}
              onClose={() => setResolvingDuplicatePoId(null)}
              onCancelDuplicate={async (poId, reason) => {
                if (!onDirectCancelDuplicatePo) {
                  return { ok: false, error: 'Chưa kết nối thao tác hủy PO trùng.' };
                }
                const res = await onDirectCancelDuplicatePo(project.id, poId, reason);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã hủy & gỡ bỏ PO trùng ${targetPo.poNumber} (${targetPo.partnerName}), tự động trừ khỏi KT-02 và gửi thông báo cho Giám đốc & Kế toán.`,
                  });
                }
                return res;
              }}
              onMergeAsAddendum={async (dupPoId, targetRootPoId) => {
                if (!onMergeDuplicatePoAsInlineAddendum) {
                  return { ok: false, error: 'Chưa kết nối thao tác gộp Phụ lục phát sinh.' };
                }
                const res = await onMergeDuplicatePoAsInlineAddendum(
                  project.id,
                  dupPoId,
                  targetRootPoId
                );
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã chuyển ${targetPo.poNumber} thành Phụ lục phát sinh gộp vào PO gốc và gộp gọn trên 1 dòng KT-02 duy nhất.`,
                  });
                }
                return res;
              }}
              onMarkIndependent={async (poId, note) => {
                if (!onMarkDuplicatePosIndependent) {
                  return { ok: false, error: 'Chưa kết nối thao tác xác nhận 2 PO độc lập.' };
                }
                const res = await onMarkDuplicatePosIndependent(project.id, poId, note);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã xác nhận các PO của "${targetPo.partnerName}" là các gói độc lập hợp lệ và tắt nhãn cảnh báo trùng.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}
    </div>
  );
};
