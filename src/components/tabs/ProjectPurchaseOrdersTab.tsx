import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  Circle,
  Clock,
  FileSignature,
  FileText,
  Gauge,
  ListFilter,
  Pencil,
  Plus,
  Receipt,
  Rocket,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import {
  ContractTabWorkspace,
  EditablePoA4Sheet,
} from '../PoDirectDocumentSheets';
import { CurrencyInput } from '../CurrencyInput';
import {
  ExcelStyleFilterBar,
  type PaymentStatusFilterValue,
} from '../ExcelStyleFilterBar';
import {
  ExpenseItem,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  DirectoryPartner,
  PaymentRequest,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateOtherExpense,
  canCreateSupervisorLimitedPo,
  canDirectlyCreateAddendumPo,
  canEditOrDeletePoContract,
  canInitiatePoOrAddendumProposal,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  canUserOpenPoInWorkspace,
  getAccountantPoDelegationInfo,
  isSiteSupervisor,
} from '../../utils/permissions';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  computePoFinancials,
  doesPoRequirePendingContractAction,
  getEffectiveContractReviewStatus,
  resolveSmartInitialWorkspaceTab,
  UpsertPurchaseOrderPayload,
} from '../../utils/purchaseOrders';
import type { InlineAddendumUpsertPayload } from '../../utils/poInlineAddendums';
import type {
  CreateFieldPoProposalPayload,
  PmFieldProposalReviewDecision,
} from '../../utils/siteSupervisorWorkflow';
import {
  canLeaderApproveOtherExpense,
  CreateThreeFlowExpensePayload,
} from '../../utils/otherExpenses';
import {
  buildUnifiedPoTableRows,
  computeUnifiedPoTabKpis,
  filterUnifiedPoRows,
  PoUnifiedFilterId,
  resolvePoTabRoleGroup,
  UnifiedPoRow,
} from '../../utils/poUnifiedTable';
import { UnifiedPoTabId } from '../../utils/unifiedPoWorkspace';
import type { NotificationDeepLinkRequest } from '../../utils/notificationNavigation';
import {
  getPoMissingFields,
  isPoNeedsSupplement,
  isPoSupplementedReadyForPo,
  isPurchaseOrderInPrStage,
  MissingInfoFieldKey,
} from '../../utils/poProposalWorkflow';
import {
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
} from '../../utils/documentApprovals';
import { isPoSettledOrCancelled } from '../../utils/poAddendumWorkflow';
import {
  canAdjustExistingPo,
  canCancelProposalOrPo,
  canHardDeleteCancelledRecord,
  canHardDeleteUnlinkedOrProposedItem,
  isLaborPoEligibleForUnder5mTncnRelief,
  type PoAdjustmentPayload,
} from '../../utils/poCancellationAndAdjustment';
import {
  canRequestPurchasingAudit,
  canResolveDuplicatePo,
  canSuperAdminDeleteDuplicatePaidPo,
  getDuplicateVendorPoStats,
} from '../../utils/poDuplicateAudit';
import { FieldPoProposalDetailModal } from '../FieldPoProposalDetailModal';
import { FieldPoProposalModal } from '../FieldPoProposalModal';
import { OtherExpenseDnttModal } from '../OtherExpenseDnttModal';
import { PaymentStatusStamp, ThreeStepPoProgress } from '../PartnerDocumentTray';
import { PoAdjustModal } from '../PoAdjustModal';
import { PoAuditRequestModal } from '../PoAuditRequestModal';
import { PoCancelModal } from '../PoCancelModal';
import { PoDuplicateResolveModal } from '../PoDuplicateResolveModal';
import {
  PoSupplementPatch,
  RequestMissingInfoModal,
  SupplementMissingInfoModal,
} from '../PoMissingInfoModal';
import { QuickOtherExpenseModal } from '../QuickOtherExpenseModal';
import { RowActionMenu, type RowActionItem } from '../RowActionMenu';
import { SmartPoProposalModal } from '../SmartPoProposalModal';
import { evaluateRoleScopedTabActionItems } from '../../utils/projectAlerts';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';
import { FieldAuditTriangleBadge, collectPoRowAuditLogs } from '../FieldAuditTriangleBadge';
import { UnifiedPoWorkspaceModal } from '../UnifiedPoWorkspaceModal';

function formatVndCard(amount: number): string {
  return `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')} đ`;
}

function formatShortDayMonth(iso?: string): string {
  if (!iso) return '--/--';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (m) return `${m[3]}/${m[2]}`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '--/--';
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

function CardMoneySummary({
  primaryLabel,
  totalAmount,
  paidAmount,
  remainingAmount,
  isDue = false,
  isCancelled = false,
  auditBadge,
}: {
  primaryLabel: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  isDue?: boolean;
  isCancelled?: boolean;
  auditBadge?: React.ReactNode;
}) {
  const safeTotal = Math.max(0, Math.round(Number(totalAmount) || 0));
  const safePaid = Math.max(0, Math.round(Number(paidAmount) || 0));
  const safeRemaining = Math.max(0, Math.round(Number(remainingAmount) || 0));
  const paidPct =
    safeTotal > 0 ? Math.min(100, Math.max(0, Math.round((safePaid / safeTotal) * 100))) : 0;

  return (
    <div className="space-y-1.5 w-full">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500 truncate">{primaryLabel}</span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <span
            className={`text-base font-extrabold tabular-nums tracking-tight whitespace-nowrap ${
              isCancelled ? 'text-slate-400 line-through' : 'text-blue-700'
            }`}
          >
            {formatVndCard(safeTotal)}
          </span>
          {auditBadge}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
        <div className="min-w-0">
          <div className="text-[10px] font-medium text-slate-500">Đã thanh toán</div>
          <div className="text-xs font-bold text-emerald-600 tabular-nums whitespace-nowrap">
            {formatVndCard(safePaid)}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-[10px] font-medium text-slate-500">
            {isDue && safeRemaining > 0 ? 'Còn lại (Đến hạn)' : 'Còn lại chưa thanh toán'}
          </div>
          <div
            className={`text-xs font-bold tabular-nums whitespace-nowrap ${
              safeRemaining === 0
                ? 'text-emerald-600'
                : isDue
                ? 'text-rose-600'
                : 'text-amber-600'
            }`}
          >
            {formatVndCard(safeRemaining)}
          </div>
        </div>
      </div>

      <div className="space-y-1 pt-0.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold text-slate-500">Tiến độ thanh toán</span>
          <span
            className={`tabular-nums font-extrabold ${
              paidPct >= 100
                ? 'text-emerald-600'
                : isDue && safeRemaining > 0
                ? 'text-rose-600'
                : 'text-blue-700'
            }`}
          >
            {paidPct}%
          </span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              paidPct >= 100
                ? 'bg-emerald-500'
                : isDue && safeRemaining > 0
                ? 'bg-rose-500'
                : 'bg-blue-600'
            }`}
            style={{ width: `${paidPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

interface ProjectPurchaseOrdersTabProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users?: UserAccount[];
  partnerDirectory?: DirectoryPartner[];
  companyLogoUrl?: string;
  initialPrefillContractor?: ProjectContractor | null;
  initialFocusPoId?: string | null;
  initialFocusPaymentRequestId?: string | null;
  quickCreatePoNonce?: number;
  quickCreatePrNonce?: number;
  deepLinkRequest?: NotificationDeepLinkRequest | null;
  onConsumeDeepLink?: () => void;
  onClearExternalTriggers?: () => void;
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
  onJumpToExpensesTab?: () => void;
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
  onApproveSingleContractorToPurchasing?: (
    projectId: string,
    contractorId: string,
    patch?: Partial<ProjectContractor>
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
}

interface PrimaryActionSpec {
  label: string;
  tone: 'emerald' | 'amber' | 'slate' | 'blue';
  onClick: () => void;
}

export const ProjectPurchaseOrdersTab: React.FC<ProjectPurchaseOrdersTabProps> = ({
  project,
  allProjects,
  currentUser,
  users,
  partnerDirectory = [],
  companyLogoUrl,
  initialPrefillContractor,
  initialFocusPoId,
  initialFocusPaymentRequestId,
  quickCreatePoNonce,
  quickCreatePrNonce,
  deepLinkRequest,
  onConsumeDeepLink,
  onClearExternalTriggers,
  onUpsertPurchaseOrder,
  onConvertPrToPo,
  onQuickCreatePoFromFieldProposal,
  onCompletePurchaseOrder,
  onApprovePurchaseOrderTier,
  onDeletePurchaseOrder,
  onMarkPoInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onSkipLinkedContract,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  onCreateAdHocPaymentRequest,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onApprovePaymentRequestTier,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onJumpToExpensesTab,
  onCreateFieldPoProposal,
  onRejectFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  onReviewFieldPoProposalByPm,
  onRequestFieldPoProposalSupplement,
  onResubmitFieldPoProposal,
  onCreateThreeFlowExpense,
  onLeaderReviewOtherExpense,
  onAccountantCheckTh3Docs,
  onDirectorReviewTh3Dntt,
  onSaveOtherExpenseDntt,
  onFinalizeOtherExpense,
  onRequestPoMissingInfo,
  onSubmitPoSupplement,
  onCancelFieldProposal,
  onCancelPurchaseOrder,
  onCancelContractor,
  onApproveSingleContractorToPurchasing,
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
}) => {
  const roleGroup = resolvePoTabRoleGroup(currentUser);
  const isSupervisor = isSiteSupervisor(currentUser);
  const isAccountant = roleGroup === 'ACCOUNTANT';
  const canCreateLimitedPo = canCreateSupervisorLimitedPo(currentUser, project);
  const canCreateOther = canCreateOtherExpense(currentUser, project);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const accountantDelegationInfo = getAccountantPoDelegationInfo(project, users);
  const canManage = canManagePurchaseOrders(currentUser, project);
  const canStrictEditOrDeletePo =
    canEditOrDeletePoContract(currentUser, false, project, users) && canManage;
  const canInitiateProposal = canInitiatePoOrAddendumProposal(currentUser);
  const canDirectAddendum = canDirectlyCreateAddendumPo(currentUser);
  const canEditDntt = canManagePaymentRequests(currentUser, project);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);

  const canApprovePlannedContractors =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM';

  const plannedDraftContractors = useMemo(() => {
    if (!canApprovePlannedContractors) return [];
    const linkedIds = new Set(
      (project.purchaseOrders ?? [])
        .filter((p) => p.status !== 'CANCELLED')
        .map((p) => p.linkedContractorId)
        .filter(Boolean)
    );
    return (project.contractors ?? []).filter(
      (c) => c.status === 'Dự kiến' && c.name.trim() && !linkedIds.has(c.id)
    );
  }, [canApprovePlannedContractors, project.contractors, project.purchaseOrders]);

  const [approvingContractorId, setApprovingContractorId] = useState<string | null>(null);
  const [approvalDraftAmount, setApprovalDraftAmount] = useState<number>(0);
  const [approvalDraftContact, setApprovalDraftContact] = useState<string>('');
  const [approvalDraftPhone, setApprovalDraftPhone] = useState<string>('');
  const [approvalDraftMethod, setApprovalDraftMethod] = useState<
    'FULL_100' | 'INSTALLMENT_ADVANCE'
  >('FULL_100');
  const [approvalDraftAdvancePct, setApprovalDraftAdvancePct] = useState<number>(30);
  const [approvalSubmittingId, setApprovalSubmittingId] = useState<string | null>(null);

  const openInlineContractorApproval = (ctr: ProjectContractor) => {
    setApprovingContractorId(ctr.id);
    setApprovalDraftAmount(ctr.quotedAmount || 0);
    setApprovalDraftContact(ctr.contactPerson ?? '');
    setApprovalDraftPhone(ctr.contactPhone ?? '');
    setApprovalDraftMethod(ctr.paymentMethod ?? 'FULL_100');
    setApprovalDraftAdvancePct(
      ctr.advancePercent && ctr.advancePercent > 0 ? ctr.advancePercent : 30
    );
  };

  const handleConfirmApproveContractorToPurchasing = async (ctr: ProjectContractor) => {
    if (!onApproveSingleContractorToPurchasing) return;
    if (approvalDraftAmount <= 0) {
      setFeedback({
        type: 'err',
        text: `Vui lòng nhập Giá chốt giao thầu (> 0 VNĐ) cho nhà thầu "${ctr.name}".`,
      });
      return;
    }
    setApprovalSubmittingId(ctr.id);
    try {
      const res = await onApproveSingleContractorToPurchasing(project.id, ctr.id, {
        quotedAmount: approvalDraftAmount,
        contactPerson: approvalDraftContact.trim() || undefined,
        contactPhone: approvalDraftPhone.trim() || undefined,
        paymentMethod: approvalDraftMethod,
        advancePercent:
          approvalDraftMethod === 'INSTALLMENT_ADVANCE' ? approvalDraftAdvancePct : undefined,
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể duyệt & chuyển nhà thầu sang Purchasing.',
        });
        return;
      }
      setApprovingContractorId(null);
      setFeedback({
        type: 'ok',
        text: `🚀 Đã duyệt "${ctr.name}" (${formatVND(
          approvalDraftAmount
        )}) và chuyển sang danh sách chờ Purchasing lập PO!`,
      });
    } finally {
      setApprovalSubmittingId(null);
    }
  };

  const [activeFilter, setActiveFilter] = useState<PoUnifiedFilterId>('ALL');
  const [paymentStatusFilter, setPaymentStatusFilter] =
    useState<PaymentStatusFilterValue>('ALL');
  const [onlyMyActions, setOnlyMyActions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceSessionId, setWorkspaceSessionId] = useState(0);
  const [workspacePoId, setWorkspacePoId] = useState<string | null>(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] =
    useState<UnifiedPoTabId>('PO');
  const [workspaceInstallmentId, setWorkspaceInstallmentId] =
    useState<string | null>(null);
  const [otherExpenseModalOpen, setOtherExpenseModalOpen] = useState(false);
  const [prefillContractor, setPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [prefillFieldProposal, setPrefillFieldProposal] =
    useState<FieldPoProposal | null>(null);
  const [fieldProposalModalOpen, setFieldProposalModalOpen] = useState(false);
  const [viewingProposalId, setViewingProposalId] = useState<string | null>(null);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(null);
  const [rejectingProposal, setRejectingProposal] = useState<FieldPoProposal | null>(null);
  const [rejectProposalReason, setRejectProposalReason] = useState('');
  const [activeOtherExpenseId, setActiveOtherExpenseId] = useState<string | null>(null);
  const [smartProposalOpen, setSmartProposalOpen] = useState(false);
  const [proposalBasePo, setProposalBasePo] = useState<PurchaseOrder | null>(null);
  const [requestingMissingInfoPoId, setRequestingMissingInfoPoId] = useState<string | null>(null);
  const [supplementingPoId, setSupplementingPoId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR';
    id: string;
    title: string;
    subtitle?: string;
    amount?: number;
  } | null>(null);
  const [adjustingPoId, setAdjustingPoId] = useState<string | null>(null);
  const [auditRequestPoId, setAuditRequestPoId] = useState<string | null>(null);
  const [resolvingDuplicatePoId, setResolvingDuplicatePoId] = useState<string | null>(null);
  const [confirmDeleteDupPoId, setConfirmDeleteDupPoId] = useState<string | null>(null);
  const [confirmHardDeleteKey, setConfirmHardDeleteKey] = useState<string | null>(null);
  const [convertingPrKey, setConvertingPrKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const formatCancelDateShort = (iso?: string): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const pos = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];
  const duplicatePoStats = useMemo(() => getDuplicateVendorPoStats(pos), [pos]);
  const pendingAuditPos = useMemo(
    () => pos.filter((p) => p.status !== 'CANCELLED' && p.needsPurchasingAudit),
    [pos]
  );

  const openUnifiedWorkspace = (opts: {
    poId?: string | null;
    tab?: UnifiedPoTabId;
    installmentId?: string | null;
    contractor?: ProjectContractor | null;
    proposal?: FieldPoProposal | null;
  }) => {
    setFeedback(null);
    setWorkspacePoId(opts.poId ?? null);
    setWorkspaceInitialTab(opts.tab ?? 'PO');
    setWorkspaceInstallmentId(opts.installmentId ?? null);
    setPrefillContractor(opts.contractor ?? null);
    setPrefillFieldProposal(opts.proposal ?? null);
    setWorkspaceSessionId((n) => n + 1);
    setWorkspaceOpen(true);
  };

  const closeUnifiedWorkspace = () => {
    setWorkspaceOpen(false);
    setWorkspacePoId(null);
    setWorkspaceInstallmentId(null);
    setPrefillContractor(null);
    setPrefillFieldProposal(null);
  };

  // Reset filter safely when switching role view
  useEffect(() => {
    setActiveFilter('ALL');
    setOnlyMyActions(false);
  }, [roleGroup, project.id, currentUser.id]);

  // Respond to external deep-links (Overview contractor "Lập PO" or KT-02 "[PO: ...]")
  useEffect(() => {
    if (initialPrefillContractor) {
      const existingLinked = pos.find(
        (p) => p.linkedContractorId === initialPrefillContractor.id
      );
      if (existingLinked) {
        openUnifiedWorkspace({ poId: existingLinked.id, tab: 'PO' });
      } else {
        openUnifiedWorkspace({ contractor: initialPrefillContractor, tab: 'PO' });
      }
      onClearExternalTriggers?.();
    }
  }, [initialPrefillContractor, onClearExternalTriggers, pos]);

  useEffect(() => {
    if (initialFocusPoId) {
      const target = pos.find((p) => p.id === initialFocusPoId);
      if (target) {
        setActiveFilter('ALL');
        setSearchQuery('');
        setTimeout(() => {
          scrollToAndHighlightDomId(`alert-target-po-${target.id}`);
        }, 120);
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPoId, onClearExternalTriggers, pos]);

  useEffect(() => {
    if (initialFocusPaymentRequestId) {
      const found = paymentRequests.find((r) => r.id === initialFocusPaymentRequestId);
      if (found) {
        openUnifiedWorkspace({
          poId: found.poId,
          tab: 'DNTT',
          installmentId: found.installmentId,
        });
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPaymentRequestId, onClearExternalTriggers, paymentRequests]);

  // Notification Bell deep-link: immediately open 4-tier UnifiedPoWorkspaceModal (or Field Proposal / Other Expense modal)
  const lastHandledDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkRequest || deepLinkRequest.targetTab !== 'purchaseOrders') return;
    if (lastHandledDeepLinkNonceRef.current === deepLinkRequest.nonce) return;
    lastHandledDeepLinkNonceRef.current = deepLinkRequest.nonce;

    setOnlyMyActions(false);
    setActiveFilter('ALL');
    setSearchQuery('');

    const entityId = deepLinkRequest.targetEntityId;
    if (deepLinkRequest.actionKind === 'OPEN_PO_WORKSPACE' && entityId) {
      const matchedPr = paymentRequests.find((r) => r.id === entityId);
      const targetPo = pos.find(
        (p) => p.id === (matchedPr ? matchedPr.poId : entityId)
      );
      if (targetPo) {
        scrollToAndHighlightDomId(`alert-target-po-${targetPo.id}`);
        if (canUserOpenPoInWorkspace(currentUser, targetPo)) {
          openUnifiedWorkspace({
            poId: targetPo.id,
            tab: deepLinkRequest.targetSubTab ?? (matchedPr ? 'DNTT' : 'PO'),
            installmentId: matchedPr?.installmentId ?? null,
          });
        }
      }
    } else if (deepLinkRequest.actionKind === 'OPEN_FIELD_PROPOSAL' && entityId) {
      const proposal = (project.fieldPoProposals ?? []).find(
        (p) => p.id === entityId
      );
      if (proposal) {
        const linkedPo =
          (proposal.linkedPoId
            ? pos.find((p) => p.id === proposal.linkedPoId)
            : undefined) ?? pos.find((p) => p.linkedFieldProposalId === proposal.id);
        if (linkedPo) {
          scrollToAndHighlightDomId(`alert-target-po-${linkedPo.id}`);
          if (canUserOpenPoInWorkspace(currentUser, linkedPo)) {
            openUnifiedWorkspace({
              poId: linkedPo.id,
              tab: deepLinkRequest.targetSubTab ?? 'PO',
            });
          }
        } else {
          scrollToAndHighlightDomId(`alert-target-field-proposal-${proposal.id}`);
          setViewingProposalId(proposal.id);
        }
      }
    } else if (deepLinkRequest.actionKind === 'OPEN_OTHER_EXPENSE' && entityId) {
      if ((project.expenses ?? []).some((e) => e.id === entityId)) {
        scrollToAndHighlightDomId(`alert-target-legacy-expense-${entityId}`);
        setActiveOtherExpenseId(entityId);
      }
    } else if (entityId) {
      const matchedContractor = (project.contractors ?? []).find(
        (c) => c.id === entityId
      );
      if (matchedContractor) {
        scrollToAndHighlightDomId(`alert-target-unlinked-ctr-${matchedContractor.id}`);
        if (canStrictEditOrDeletePo) {
          openUnifiedWorkspace({ contractor: matchedContractor, tab: 'PO' });
        }
      }
    }

    onConsumeDeepLink?.();
  }, [
    deepLinkRequest,
    pos,
    paymentRequests,
    project.fieldPoProposals,
    project.expenses,
    project.contractors,
    currentUser,
    canStrictEditOrDeletePo,
    onConsumeDeepLink,
  ]);

  const lastQuickPoNonceRef = useRef<number>(quickCreatePoNonce ?? 0);
  useEffect(() => {
    if (!quickCreatePoNonce || quickCreatePoNonce === lastQuickPoNonceRef.current) return;
    lastQuickPoNonceRef.current = quickCreatePoNonce;
    if (canStrictEditOrDeletePo) {
      openCreateNew();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreatePoNonce]);

  const lastQuickPrNonceRef = useRef<number>(quickCreatePrNonce ?? 0);
  useEffect(() => {
    if (!quickCreatePrNonce || quickCreatePrNonce === lastQuickPrNonceRef.current) return;
    lastQuickPrNonceRef.current = quickCreatePrNonce;
    if (roleGroup === 'SUPERVISOR' && canProposeFieldPo && onCreateFieldPoProposal) {
      setFieldProposalModalOpen(true);
    } else if (
      onUpsertPurchaseOrder &&
      (canInitiateProposal || currentUser.role === 'PROJECT_DIRECTOR' || canStrictEditOrDeletePo)
    ) {
      setProposalBasePo(null);
      setSmartProposalOpen(true);
    } else if (canProposeFieldPo && onCreateFieldPoProposal) {
      setFieldProposalModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreatePrNonce]);

  // Unified dataset for single 5-column table
  const allRows = useMemo(
    () => buildUnifiedPoTableRows(project, currentUser),
    [project, currentUser]
  );

  const kpiCards = useMemo(
    () => computeUnifiedPoTabKpis(allRows, roleGroup),
    [allRows, roleGroup]
  );

  const myPoActionItems = useMemo(
    () =>
      evaluateRoleScopedTabActionItems(project, currentUser, [], undefined, users)
        .purchaseOrders,
    [project, currentUser, users]
  );

  useEffect(() => {
    if (onlyMyActions && myPoActionItems.length === 0) {
      setOnlyMyActions(false);
    }
  }, [onlyMyActions, myPoActionItems.length]);

  const getRowMyActionReasons = (row: UnifiedPoRow): string[] => {
    const reasons: string[] = [];
    for (const item of myPoActionItems) {
      if (
        row.kind === 'PO' &&
        row.po &&
        ((item.entityKind === 'PO' && item.entityId === row.po.id) ||
          (item.entityKind === 'DNTT' && item.poId === row.po.id))
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'FIELD_PROPOSAL' &&
        row.proposal &&
        item.entityKind === 'FIELD_PROPOSAL' &&
        item.entityId === row.proposal.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'UNLINKED_CONTRACTOR' &&
        row.contractor &&
        item.entityKind === 'CONTRACTOR' &&
        item.entityId === row.contractor.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'OTHER_EXPENSE' &&
        row.expense &&
        item.entityKind === 'OTHER_EXPENSE' &&
        item.entityId === row.expense.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      }
    }
    return reasons;
  };

  const filteredRows = useMemo(() => {
    const base = filterUnifiedPoRows(
      allRows,
      roleGroup,
      onlyMyActions ? 'ALL' : activeFilter,
      searchQuery
    );
    const statusFiltered =
      paymentStatusFilter === 'ALL'
        ? base
        : base.filter((r) =>
            paymentStatusFilter === 'PAID' ? Boolean(r.isPaid) : !r.isPaid
          );
    if (!onlyMyActions) return statusFiltered;
    return statusFiltered.filter((r) => getRowMyActionReasons(r).length > 0);
  }, [
    allRows,
    roleGroup,
    activeFilter,
    paymentStatusFilter,
    searchQuery,
    onlyMyActions,
    myPoActionItems,
  ]);

  const filterTabs = useMemo(() => {
    if (roleGroup === 'ACCOUNTANT') {
      const waitingPayCount = allRows.filter((r) => r.isWaitingAccountantPay).length;
      const docCheckCount = allRows.filter((r) => r.isAccountantDocCheck).length;
      const paidCount = allRows.filter((r) => r.isPaid).length;
      return [
        { id: 'ALL' as const, label: `Tất cả (${allRows.length})`, hasRedDot: false },
        {
          id: 'ACCT_WAITING_PAY' as const,
          label: `Chờ Kế toán đi tiền (${waitingPayCount})`,
          hasRedDot: waitingPayCount > 0,
        },
        {
          id: 'ACCT_DOC_CHECK' as const,
          label: `Kiểm tra chứng từ hoàn ứng (${docCheckCount})`,
          hasRedDot: false,
        },
        {
          id: 'ACCT_PAID' as const,
          label: `Đã thanh toán (${paidCount})`,
          hasRedDot: false,
        },
      ];
    }

    if (roleGroup === 'SUPERVISOR') {
      return [
        { id: 'ALL' as const, label: `Tất cả của tôi (${allRows.length})`, hasRedDot: false },
        {
          id: 'LABOR' as const,
          label: `Nhân công / Tổ thợ (${allRows.filter((r) => r.filterCategory === 'LABOR').length})`,
          hasRedDot: false,
        },
        {
          id: 'SUPPLIER' as const,
          label: `Vật tư ngoài (${allRows.filter((r) => r.filterCategory === 'SUPPLIER').length})`,
          hasRedDot: false,
        },
        {
          id: 'OTHER_EXPENSE' as const,
          label: `Chi phí ngoài (${allRows.filter((r) => r.filterCategory === 'OTHER_EXPENSE').length})`,
          hasRedDot: false,
        },
      ];
    }

    return [
      { id: 'ALL' as const, label: `Tất cả (${allRows.length})`, hasRedDot: false },
      {
        id: 'SUBCONTRACTOR' as const,
        label: `Nhà thầu phụ (${allRows.filter((r) => r.filterCategory === 'SUBCONTRACTOR').length})`,
        hasRedDot: false,
      },
      {
        id: 'SUPPLIER' as const,
        label: `Nhà cung cấp (${allRows.filter((r) => r.filterCategory === 'SUPPLIER').length})`,
        hasRedDot: false,
      },
      {
        id: 'LABOR' as const,
        label: `Nhân công (${allRows.filter((r) => r.filterCategory === 'LABOR').length})`,
        hasRedDot: false,
      },
      {
        id: 'OTHER_EXPENSE' as const,
        label: `Chi phí ngoài (${allRows.filter((r) => r.filterCategory === 'OTHER_EXPENSE').length})`,
        hasRedDot: false,
      },
    ];
  }, [allRows, roleGroup]);

  const workspacePo = useMemo(
    () => (workspacePoId ? pos.find((p) => p.id === workspacePoId) ?? null : null),
    [workspacePoId, pos]
  );
  const activeOtherExpense = useMemo(
    () =>
      activeOtherExpenseId
        ? (project.expenses ?? []).find((e) => e.id === activeOtherExpenseId) ?? null
        : null,
    [activeOtherExpenseId, project.expenses]
  );
  const viewingProposal = useMemo(
    () =>
      viewingProposalId
        ? (project.fieldPoProposals ?? []).find((p) => p.id === viewingProposalId) ??
          null
        : null,
    [viewingProposalId, project.fieldPoProposals]
  );
  const editingProposal = useMemo(
    () =>
      editingProposalId
        ? (project.fieldPoProposals ?? []).find((p) => p.id === editingProposalId) ??
          null
        : null,
    [editingProposalId, project.fieldPoProposals]
  );

  const openCreateNew = (contractor?: ProjectContractor) => {
    if (!canStrictEditOrDeletePo) return;
    openUnifiedWorkspace({ contractor: contractor ?? null, tab: 'PO' });
  };

  const openCreateFromProposal = (proposal: FieldPoProposal) => {
    if (!canStrictEditOrDeletePo) return;
    openUnifiedWorkspace({ proposal, tab: 'PO' });
  };

  const openEditPo = (
    po: PurchaseOrder,
    tab?: UnifiedPoTabId,
    installmentId?: string | null
  ) => {
    if (!canUserOpenPoInWorkspace(currentUser, po)) return;
    const resolvedTab = tab ?? resolveSmartInitialWorkspaceTab(po, paymentRequests);
    openUnifiedWorkspace({
      poId: po.id,
      tab: resolvedTab,
      installmentId: installmentId ?? null,
    });
  };

  const handleDeletePo = async (poId: string) => {
    if (!onDeletePurchaseOrder) return;
    const targetPo = pos.find((p) => p.id === poId);
    if (
      targetPo?.directorApproval ||
      paymentRequests.some((r) => r.poId === poId && Boolean(r.directorApproval))
    ) {
      return;
    }
    const isTargetPaid = Boolean(
      targetPo &&
        (targetPo.installments.some((i) => i.isPaid) ||
          paymentRequests.some((r) => r.poId === poId && r.status === 'PAID'))
    );
    if (!canEditOrDeletePoContract(currentUser, isTargetPaid, project, users)) return;
    const res = await onDeletePurchaseOrder(project.id, poId);
    closeUnifiedWorkspace();
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể xóa Đơn đặt hàng (PO).',
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: 'Đã xóa Đơn đặt hàng (PO) và đồng bộ lại bảng KT-02.',
    });
  };

  const handleLeaderApproveExpense = async (exp: ExpenseItem) => {
    if (!onLeaderReviewOtherExpense) return;
    const res = await onLeaderReviewOtherExpense(project.id, exp.id, 'APPROVE');
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể duyệt khoản chi phí này.',
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã duyệt chi phí "${exp.description}" và chuyển sang Kế toán xử lý.`,
    });
  };

  const handleQuickConvertPrToPo = async (po: PurchaseOrder) => {
    if (!onConvertPrToPo) {
      openEditPo(po, 'PO');
      return;
    }
    const key = `PO:${po.id}`;
    if (convertingPrKey === key) return;
    setConvertingPrKey(key);
    setFeedback(null);
    try {
      const res = await onConvertPrToPo(project.id, po.id);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể chuyển Phiếu Yêu Cầu (PR) thành Đơn Đặt Hàng (PO).',
        });
        return;
      }
      const nextPo = res.purchaseOrder ?? po;
      setFeedback({
        type: 'ok',
        text: `Đã tạo PO ${nextPo.poNumber} từ Phiếu Yêu Cầu (PR) — Vui lòng kiểm tra Checklist 3 bước trước khi gửi duyệt.`,
      });
      openEditPo(nextPo, 'PO');
    } finally {
      setConvertingPrKey(null);
    }
  };

  const handleQuickCreatePoFromProposal = async (proposal: FieldPoProposal) => {
    if (!onQuickCreatePoFromFieldProposal) {
      openCreateFromProposal(proposal);
      return;
    }
    const key = `PROP:${proposal.id}`;
    if (convertingPrKey === key) return;
    setConvertingPrKey(key);
    setFeedback(null);
    try {
      const res = await onQuickCreatePoFromFieldProposal(project.id, proposal.id);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể tạo PO từ đề xuất công trường.',
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã tạo PO ${res.purchaseOrder?.poNumber ?? ''} từ đề xuất "${proposal.partnerName}" — Vui lòng kiểm tra Checklist 3 bước.`,
      });
      if (res.purchaseOrder) {
        openEditPo(res.purchaseOrder, 'PO');
      }
    } finally {
      setConvertingPrKey(null);
    }
  };

  const resolveRowPrimaryAction = (row: UnifiedPoRow): PrimaryActionSpec | null => {
    if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
      if (!canStrictEditOrDeletePo) return null;
      return {
        label: 'Lập PO ngay',
        tone: 'slate',
        onClick: () => openCreateNew(row.contractor),
      };
    }

    if (row.kind === 'FIELD_PROPOSAL' && row.proposal) {
      if (
        row.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL' &&
        canApproveSiteAdvance(currentUser, project) &&
        onReviewFieldPoProposalAdvance
      ) {
        return {
          label: 'Duyệt chi từ tạm ứng',
          tone: 'emerald',
          onClick: async () => {
            const res = await onReviewFieldPoProposalAdvance(
              project.id,
              row.proposal!.id,
              'APPROVE_ADVANCE'
            );
            if (!res.ok) {
              setFeedback({
                type: 'err',
                text: res.error || 'Không thể duyệt chi từ tạm ứng.',
              });
            } else {
              setFeedback({
                type: 'ok',
                text: `Đã duyệt chi ${formatVND(row.proposal!.amount)} từ tạm ứng và báo Purchasing lập PO lưu hồ sơ (không lập ĐNTT).`,
              });
            }
          },
        };
      }
      if (row.proposal.status === 'PENDING_PURCHASING' && canStrictEditOrDeletePo) {
        const busy = convertingPrKey === `PROP:${row.proposal.id}`;
        return {
          label: busy ? 'Đang tạo PO...' : '⚡ Tạo PO',
          tone: 'blue',
          onClick: () => void handleQuickCreatePoFromProposal(row.proposal!),
        };
      }
      return null;
    }

    if (row.kind === 'OTHER_EXPENSE' && row.expense) {
      const exp = row.expense;
      const wf = exp.workflowStatus;

      if (isAccountant) {
        if (wf === 'PENDING_ACCOUNTANT_DOC_CHECK') {
          return {
            label: 'Kiểm tra chứng từ & Lập ĐNTT',
            tone: 'amber',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
        if (
          wf === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
          wf === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
          wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
        ) {
          return {
            label:
              wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
                ? 'Xác nhận hạch toán'
                : 'Xác nhận đi tiền',
            tone: 'emerald',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
        return null;
      }

      if (canLeaderApproveOtherExpense(currentUser, project, exp)) {
        if (wf === 'PENDING_LEADER_APPROVAL' && onLeaderReviewOtherExpense) {
          return {
            label: 'Duyệt chi phí',
            tone: 'emerald',
            onClick: () => void handleLeaderApproveExpense(exp),
          };
        }
        if (wf === 'PENDING_DIRECTOR_DNTT_APPROVAL') {
          return {
            label: 'Duyệt ĐNTT hoàn ứng',
            tone: 'emerald',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
      }

      if (wf === 'NEED_MORE_DOCS' && onJumpToExpensesTab) {
        return {
          label: 'Bổ sung chứng từ',
          tone: 'amber',
          onClick: onJumpToExpensesTab,
        };
      }
      return null;
    }

    // PO row
    if (row.kind === 'PO' && row.po) {
      const po = row.po;
      // Bỏ qua hoàn toàn mọi nút duyệt / hoàn tất quy trình nếu PO đã thanh toán 100% (remainingAmount <= 0) hoặc đã hủy
      if (row.isCancelled || row.isPaid || isPoSettledOrCancelled(po, paymentRequests)) {
        return null;
      }
      const fin = computePoFinancials(po);
      const contractRevStatus = getEffectiveContractReviewStatus(po);

      // Accountant priorities: 1) Confirm ĐNTT payout (only after Director APPROVED), 2) Sign ĐNTT (Step 2B), 3) Approve Contract print
      if (isAccountant) {
        if (
          row.pendingDntt &&
          canConfirmPaid &&
          canAccountantConfirmDnttPaidNow(row.pendingDntt, currentUser, project) &&
          !(canStrictEditOrDeletePo && po.status === 'DRAFT')
        ) {
          return {
            label: 'Xác nhận Đã Thanh Toán',
            tone: 'emerald',
            onClick: () =>
              openEditPo(po, 'DNTT', row.pendingDntt!.installmentId),
          };
        }
        if (
          row.pendingDntt &&
          canAccountantSignDnttNow(row.pendingDntt, currentUser)
        ) {
          return {
            label: '✓ Kế toán Ký duyệt ĐNTT',
            tone: 'blue',
            onClick: () =>
              openEditPo(po, 'DNTT', row.pendingDntt!.installmentId),
          };
        }
        if (fin.needsContract && contractRevStatus === 'PENDING_ACCOUNTANT') {
          return {
            label: 'Duyệt in Hợp đồng',
            tone: 'amber',
            onClick: () => openEditPo(po, 'CONTRACT'),
          };
        }
        if (!canStrictEditOrDeletePo) {
          return null;
        }
      }

      if (currentUser.role === 'SUPER_ADMIN') {
        const dnttNeedingDirector = paymentRequests.find(
          (pr) => pr.poId === po.id && canDirectorApproveDnttNow(pr, currentUser)
        );
        if (dnttNeedingDirector) {
          return {
            label: '✓ Giám đốc Duyệt ĐNTT (APPROVED)',
            tone: 'emerald',
            onClick: () =>
              openEditPo(po, 'DNTT', dnttNeedingDirector.installmentId),
          };
        }
        if (canDirectorApprovePoNow(po, currentUser)) {
          return {
            label: 'Duyệt PO',
            tone: 'emerald',
            onClick: () => openEditPo(po, 'PO'),
          };
        }
      }

      // Purchasing (hoặc Kế toán được ủy quyền): 1) Chuyển PR -> ⚡ Tạo PO, 2) Kiểm tra Checklist 3 bước & Gửi duyệt PO, 3) Hợp đồng, 4) ĐNTT
      if (canSubmitDocumentForApproval(currentUser, project, users)) {
        if (
          po.status === 'DRAFT' &&
          !po.directorApproval &&
          !isPoSubmittedForApproval(po) &&
          !isPoNeedsSupplement(po)
        ) {
          if (isPurchaseOrderInPrStage(po, paymentRequests)) {
            const busy = convertingPrKey === `PO:${po.id}`;
            return {
              label: busy ? 'Đang tạo PO...' : '⚡ Tạo PO',
              tone: 'blue',
              onClick: () => void handleQuickConvertPrToPo(po),
            };
          }
          return {
            label: 'Kiểm tra & Gửi duyệt PO',
            tone: 'amber',
            onClick: () => openEditPo(po, 'PO'),
          };
        }
        if (doesPoRequirePendingContractAction(po, paymentRequests)) {
          return {
            label:
              contractRevStatus === 'RETURNED_TO_PURCHASING'
                ? 'Sửa Hợp đồng'
                : 'Gửi Hợp đồng',
            tone: 'amber',
            onClick: () => openEditPo(po, 'CONTRACT'),
          };
        }
        if (
          !po.isPaidFromAdvance &&
          isPoUnlockedForDntt(po) &&
          row.draftDntt &&
          !row.draftDntt.directorApproval &&
          canEditDntt
        ) {
          return {
            label: 'Gửi ĐNTT',
            tone: 'blue',
            onClick: () => openEditPo(po, 'DNTT', row.draftDntt!.installmentId),
          };
        }
      }

      return null;
    }

    return null;
  };

  const renderPrimaryButtonClass = (tone: PrimaryActionSpec['tone']) => {
    switch (tone) {
      case 'emerald':
        return 'hud-btn-emerald text-white';
      case 'amber':
        return 'hud-btn-amber text-white';
      case 'blue':
        return 'hud-btn-blue3d text-white';
      default:
        return 'hud-btn-blue3d text-white';
    }
  };

  const renderChecklistSteps = (row: UnifiedPoRow) => {
    const steps = row.purchasingStep.steps;
    if (!steps || steps.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-1 mt-1 text-[11px] font-medium">
        {steps.map((step, idx) => (
          <React.Fragment key={step.label}>
            {idx > 0 && <span className="text-slate-300">→</span>}
            <span
              className={`inline-flex items-center gap-0.5 ${
                step.state === 'done'
                  ? 'text-emerald-700 font-semibold'
                  : step.state === 'returned'
                  ? 'text-rose-700 font-semibold'
                  : step.state === 'na'
                  ? 'text-slate-400'
                  : 'text-slate-600'
              }`}
            >
              {step.state === 'done' ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : step.state === 'na' ? null : (
                <Circle className="w-2.5 h-2.5 shrink-0 opacity-60" />
              )}
              <span>{step.label}</span>
            </span>
          </React.Fragment>
        ))}
      </div>
    );
  };

  // ── 3-TAB CARD-GRID-FIRST WORKFLOW STATE (Lưới Thẻ Nhiều Màu Sắc -> Bấm vào Thẻ mới mở Form A4 chuẩn) ──
  const [threeTabMode, setThreeTabMode] = useState<'PO' | 'CONTRACT' | 'DNTT'>('PO');
  const [openedFormMode, setOpenedFormMode] = useState<'NONE' | 'PO' | 'CONTRACT' | 'DNTT'>('NONE');
  const [showFullListView, setShowFullListView] = useState<boolean>(false);
  const [directSelectedPoId, setDirectSelectedPoId] = useState<string | null>(() => {
    const firstActive = (project.purchaseOrders ?? []).find((p) => p.status !== 'CANCELLED');
    return firstActive ? firstActive.id : null;
  });
  const [directIsCreatingNew, setDirectIsCreatingNew] = useState<boolean>(false);
  const [directPrefillContractor, setDirectPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [directPrefillProposal, setDirectPrefillProposal] =
    useState<FieldPoProposal | null>(null);
  const [directSelectedDnttId, setDirectSelectedDnttId] = useState<string | null>(null);
  const [dismissedRequestPopupIds, setDismissedRequestPopupIds] = useState<string[]>([]);

  const activeNonCancelledPos = useMemo(
    () => pos.filter((p) => p.status !== 'CANCELLED'),
    [pos]
  );

  const poRowById = useMemo(() => {
    const map = new Map<string, UnifiedPoRow>();
    for (const r of allRows) {
      if (r.kind === 'PO' && r.po) {
        map.set(r.po.id, r);
      }
    }
    return map;
  }, [allRows]);

  const todayIsoStr = new Date().toISOString().slice(0, 10);

  const getPoCardFinancials = (targetPo: PurchaseOrder) => {
    const matchedRow = poRowById.get(targetPo.id);
    const fin = computePoFinancials(targetPo);
    const totalAmount = matchedRow ? matchedRow.totalAmount : fin.totalAmount;
    const paidAmount = matchedRow ? matchedRow.paidAmount : 0;
    const remainingAmount = Math.max(0, totalAmount - paidAmount);
    const poDntts = paymentRequests.filter((pr) => pr.poId === targetPo.id);
    const hasDueUnpaidDntt = poDntts.some(
      (pr) =>
        pr.status !== 'PAID' &&
        (Boolean(pr.directorApproval) ||
          Boolean(pr.accountantSentAt) ||
          (Boolean(pr.requestDate) && pr.requestDate <= todayIsoStr))
    );
    const isEndDatePast = Boolean(targetPo.endDate && targetPo.endDate <= todayIsoStr);
    const isDue =
      remainingAmount > 0 &&
      (hasDueUnpaidDntt || isEndDatePast || (matchedRow?.pendingPayAmount ?? 0) > 0);
    return { totalAmount, paidAmount, remainingAmount, isDue };
  };

  useEffect(() => {
    if (directIsCreatingNew) return;
    if (
      directSelectedPoId &&
      activeNonCancelledPos.some((p) => p.id === directSelectedPoId)
    ) {
      return;
    }
    setDirectSelectedPoId(activeNonCancelledPos[0]?.id ?? null);
  }, [activeNonCancelledPos, directSelectedPoId, directIsCreatingNew]);

  const directActivePo = useMemo(() => {
    if (directIsCreatingNew) return null;
    return activeNonCancelledPos.find((p) => p.id === directSelectedPoId) ?? null;
  }, [activeNonCancelledPos, directSelectedPoId, directIsCreatingNew]);

  // Incoming unhandled PO requests (for Pop-up: "BẠN CÓ YÊU CẦU THỰC HIỆN PO")
  const incomingPoRequests = useMemo(() => {
    const items: Array<{
      key: string;
      kind: 'CONTRACTOR' | 'PROPOSAL' | 'PR_PO';
      partnerName: string;
      scope: string;
      amount: number;
      contractor?: ProjectContractor;
      proposal?: FieldPoProposal;
      po?: PurchaseOrder;
    }> = [];
    for (const row of allRows) {
      if (row.isCancelled) continue;
      if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
        items.push({
          key: `CTR:${row.contractor.id}`,
          kind: 'CONTRACTOR',
          partnerName: row.contractor.name,
          scope: row.contractor.trade || row.scopeText,
          amount: row.totalAmount,
          contractor: row.contractor,
        });
      } else if (
        row.kind === 'FIELD_PROPOSAL' &&
        row.proposal &&
        row.proposal.status === 'PENDING_PURCHASING'
      ) {
        items.push({
          key: `PROP:${row.proposal.id}`,
          kind: 'PROPOSAL',
          partnerName: row.proposal.partnerName,
          scope: row.proposal.workScope,
          amount: row.proposal.amount,
          proposal: row.proposal,
        });
      } else if (
        row.kind === 'PO' &&
        row.po &&
        isPurchaseOrderInPrStage(row.po, paymentRequests)
      ) {
        items.push({
          key: `PR:${row.po.id}`,
          kind: 'PR_PO',
          partnerName: row.po.partnerName,
          scope: row.po.workScope,
          amount: row.totalAmount,
          po: row.po,
        });
      }
    }
    return items;
  }, [allRows, paymentRequests]);

  const activePopupRequest = useMemo(
    () => incomingPoRequests.find((req) => !dismissedRequestPopupIds.includes(req.key)) ?? null,
    [incomingPoRequests, dismissedRequestPopupIds]
  );

  // Red circular numeric badges for the 3 top tabs
  const pendingPoTabCount = useMemo(() => {
    const draftNeedAction = activeNonCancelledPos.filter(
      (p) =>
        p.status === 'DRAFT' &&
        !isPurchaseOrderInPrStage(p, paymentRequests) &&
        !p.directorApproval
    ).length;
    return incomingPoRequests.length + draftNeedAction;
  }, [incomingPoRequests.length, activeNonCancelledPos, paymentRequests]);

  const pendingContractPos = useMemo(
    () =>
      activeNonCancelledPos.filter((p) => {
        if (isPoSettledOrCancelled(p, paymentRequests)) return false;
        const fin = computePoFinancials(p);
        const rev = getEffectiveContractReviewStatus(p);
        return (
          doesPoRequirePendingContractAction(p, paymentRequests) ||
          (fin.needsContract &&
            p.contractStatus !== 'COMPLETED' &&
            rev !== 'APPROVED_FOR_PRINT' &&
            !p.contractApprovedForPrint)
        );
      }),
    [activeNonCancelledPos, paymentRequests]
  );

  const pendingDnttList = useMemo(
    () =>
      paymentRequests.filter((pr) => {
        const linkedPo = pos.find((p) => p.id === pr.poId);
        if (!linkedPo || linkedPo.status === 'CANCELLED') return false;
        return pr.status !== 'PAID';
      }),
    [paymentRequests, pos]
  );

  // All active payment requests across the project for Tab 3 ĐNTT card grid (unpaid/due first)
  const allActiveDnttCards = useMemo(() => {
    const poMap = new Map<string, PurchaseOrder>();
    for (const p of activeNonCancelledPos) {
      poMap.set(p.id, p);
    }
    return paymentRequests
      .map((pr) => {
        const linkedPo = poMap.get(pr.poId);
        if (!linkedPo) return null;
        return { pr, linkedPo };
      })
      .filter((entry): entry is { pr: PaymentRequest; linkedPo: PurchaseOrder } => entry !== null)
      .sort((a, b) => {
        const aPaid = a.pr.status === 'PAID' ? 1 : 0;
        const bPaid = b.pr.status === 'PAID' ? 1 : 0;
        if (aPaid !== bPaid) return aPaid - bPaid;
        return (b.pr.requestDate || '').localeCompare(a.pr.requestDate || '');
      });
  }, [paymentRequests, activeNonCancelledPos]);

  // Payment requests belonging to the currently selected PO (when ĐNTT A4 Form is opened)
  const directPoDntts = useMemo(() => {
    if (!directActivePo) return [];
    return paymentRequests.filter((pr) => pr.poId === directActivePo.id);
  }, [directActivePo, paymentRequests]);

  const activeDirectDntt = useMemo(() => {
    if (directPoDntts.length === 0) return null;
    return (
      directPoDntts.find((pr) => pr.id === directSelectedDnttId) ??
      directPoDntts.find((pr) => pr.status !== 'PAID') ??
      directPoDntts[0]
    );
  }, [directPoDntts, directSelectedDnttId]);

  const handleAcceptIncomingRequest = (req: (typeof incomingPoRequests)[number]) => {
    setShowFullListView(false);
    setThreeTabMode('PO');
    setOpenedFormMode('PO');
    if (req.kind === 'CONTRACTOR' && req.contractor) {
      setDirectIsCreatingNew(true);
      setDirectPrefillContractor(req.contractor);
      setDirectPrefillProposal(null);
      setDirectSelectedPoId(null);
    } else if (req.kind === 'PROPOSAL' && req.proposal) {
      setDirectIsCreatingNew(true);
      setDirectPrefillProposal(req.proposal);
      setDirectPrefillContractor(null);
      setDirectSelectedPoId(null);
    } else if (req.kind === 'PR_PO' && req.po) {
      setDirectIsCreatingNew(false);
      setDirectPrefillContractor(null);
      setDirectPrefillProposal(null);
      setDirectSelectedPoId(req.po.id);
    }
    setDismissedRequestPopupIds((prev) => (prev.includes(req.key) ? prev : [...prev, req.key]));
  };

  const handleCloseOpenedForm = () => {
    setOpenedFormMode('NONE');
    setDirectIsCreatingNew(false);
    setDirectPrefillContractor(null);
    setDirectPrefillProposal(null);
  };

  // Visual theme helper for PO / Contract / ĐNTT cards
  const getPoExecutionProgress = (targetPo: PurchaseOrder, paidPct: number): number => {
    if (isPoSettledOrCancelled(targetPo, paymentRequests) || paidPct >= 100) return 100;
    if (paidPct > 0) return Math.min(95, Math.max(40, paidPct));
    if (targetPo.directorApproval) return 55;
    if (isPoSubmittedForApproval(targetPo)) return 30;
    return 15;
  };

  return (
    <div className="space-y-3" data-testid="project-purchase-orders-tab">
      {/* 1. CLEAN STICKY 3-TAB BAR WITH RED BADGES (Dùng chung duy nhất thanh Header tối trên cùng của ProjectDetailWorkspace) */}
      <div className="no-print sticky top-14 md:top-16 z-30 rounded-2xl overflow-hidden border border-slate-800 shadow-md bg-slate-900">
        {/* 3 Horizontal Navigation Tabs with Red Circular Numeric Badges */}
        <div className="grid grid-cols-3 bg-slate-950/90 p-1.5 md:p-2 gap-1.5 md:gap-2">
          {(
            [
              { id: 'PO' as const, label: 'ĐẶT HÀNG PO', badge: pendingPoTabCount },
              { id: 'CONTRACT' as const, label: 'HỢP ĐỒNG', badge: pendingContractPos.length },
              { id: 'DNTT' as const, label: 'ĐNTT', badge: pendingDnttList.length },
            ] as const
          ).map((tab) => {
            const isActive = !showFullListView && threeTabMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`po-main-tab-${tab.id.toLowerCase()}`}
                onClick={() => {
                  setShowFullListView(false);
                  setThreeTabMode(tab.id);
                  setOpenedFormMode('NONE');
                  setDirectIsCreatingNew(false);
                }}
                className={`relative flex items-center justify-center py-2.5 md:py-3 px-2 md:px-4 rounded-xl text-[11px] sm:text-xs md:text-sm font-extrabold tracking-wide transition-all cursor-pointer ${
                  isActive
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="truncate">{tab.label}</span>
                {tab.badge > 0 && (
                  <span
                    data-testid={`po-tab-badge-${tab.id.toLowerCase()}`}
                    className="absolute -top-1 -right-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] md:text-xs font-extrabold leading-none flex items-center justify-center ring-2 ring-slate-900 tabular-nums shadow-sm"
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Compact Action Bar: Tổng số hồ sơ + Nút Tạo PO mới + Nút Danh sách tổng hợp */}
        <div className="px-2.5 sm:px-3.5 py-1.5 bg-slate-900/95 border-t border-slate-800 flex items-center justify-between gap-2 text-white">
          <span className="text-[11px] md:text-xs font-semibold text-slate-300 truncate">
            {threeTabMode === 'PO'
              ? `${activeNonCancelledPos.length} thẻ PO`
              : threeTabMode === 'CONTRACT'
              ? `${activeNonCancelledPos.length} thẻ Hợp đồng`
              : `${allActiveDnttCards.length} phiếu ĐNTT`}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {canStrictEditOrDeletePo && (
              <button
                type="button"
                data-testid="po-direct-new-btn"
                onClick={() => {
                  setShowFullListView(false);
                  setThreeTabMode('PO');
                  setDirectIsCreatingNew(true);
                  setDirectPrefillContractor(null);
                  setDirectPrefillProposal(null);
                  setDirectSelectedPoId(null);
                  setOpenedFormMode('PO');
                }}
                className="inline-flex items-center justify-center gap-1 h-8 px-2.5 md:px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] md:text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Tạo PO mới</span>
              </button>
            )}
            <button
              type="button"
              data-testid="po-toggle-list-view-btn"
              onClick={() => {
                setShowFullListView((v) => !v);
                setOpenedFormMode('NONE');
              }}
              title={showFullListView ? 'Quay lại Lưới thẻ 3 Tab' : 'Xem bảng danh sách tổng hợp'}
              className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 md:px-3 rounded-lg border text-[11px] md:text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                showFullListView
                  ? 'bg-blue-600 border-blue-400 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>{showFullListView ? 'Lưới thẻ' : 'Bảng quản lý'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner (only on user action result) */}
      {feedback && (
        <div
          className={`no-print rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Đóng thông báo"
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. ACTIVE 3-TAB CARD-GRID-FIRST WORKSPACE (Mặc định hiện Lưới Thẻ nhiều màu sắc -> Bấm vào thẻ mới mở Form A4 chuẩn) */}
      {!showFullListView && (
        <div className="space-y-3">
          {/* Incoming PO Request Pop-up Banner on Tab 1 — CHỈ HIỂN THỊ DUY NHẤT CHO PURCHASING (kèm hiệu ứng nhấp nháy nổi bật) */}
          {currentUser.role === 'PURCHASING' &&
            openedFormMode === 'NONE' &&
            threeTabMode === 'PO' &&
            activePopupRequest && (
              <div
                data-testid="po-incoming-request-popup"
                className="no-print rounded-2xl border-2 border-rose-500 ring-2 ring-rose-400/60 bg-gradient-to-r from-rose-50 via-white to-amber-50 p-3.5 sm:p-4 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-rose-600 text-white text-xs font-extrabold tabular-nums shrink-0 animate-pulse">
                      {incomingPoRequests.length}
                    </span>
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wide text-rose-700 animate-pulse">
                      BẠN CÓ YÊU CẦU THỰC HIỆN PO
                    </h4>
                  </div>
                  <p className="text-xs font-bold text-slate-900">
                    {activePopupRequest.partnerName} ·{' '}
                    <span className="text-base font-extrabold text-blue-700 tabular-nums">
                      {formatVndCard(activePopupRequest.amount)}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-600 line-clamp-1">
                    Hạng mục: {activePopupRequest.scope || 'Theo đề xuất công trường / dự kiến'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="po-request-accept-btn"
                    onClick={() => handleAcceptIncomingRequest(activePopupRequest)}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer shadow-md ring-2 ring-rose-300 animate-pulse"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Thực hiện</span>
                  </button>
                  <button
                    type="button"
                    data-testid="po-request-wait-btn"
                    onClick={() =>
                      setDismissedRequestPopupIds((prev) => [...prev, activePopupRequest.key])
                    }
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Chờ</span>
                  </button>
                </div>
              </div>
            )}

          {/* Waiting Queue Compact Strip when PURCHASING clicked "Chờ" */}
          {currentUser.role === 'PURCHASING' &&
            openedFormMode === 'NONE' &&
            threeTabMode === 'PO' &&
            !activePopupRequest &&
            incomingPoRequests.length > 0 && (
              <div className="no-print rounded-xl border border-rose-200 bg-rose-50/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-rose-800">
                  Hàng đợi chờ lập PO ({incomingPoRequests.length} yêu cầu):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {incomingPoRequests.map((req) => (
                    <button
                      key={req.key}
                      type="button"
                      onClick={() => handleAcceptIncomingRequest(req)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 hover:border-rose-400 text-[11px] font-bold text-slate-800 cursor-pointer"
                    >
                      + {req.partnerName}{' '}
                      <span className="font-extrabold text-blue-700 tabular-nums">
                        ({formatVndCard(req.amount)})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

          {/* ==================================================================== */}
          {/* MODE A: GAME UI GRADIENT BANNER CARDS (DEFAULT VIEW — ẨN FORM GIẤY)  */}
          {/* ==================================================================== */}
          {openedFormMode === 'NONE' && (
            <div data-testid="po-3tab-cards-grid" className="no-print space-y-3">
              {/* TAB 1 BANNER GRID: ĐẶT HÀNG PO */}
              {threeTabMode === 'PO' &&
                (activeNonCancelledPos.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-3">
                    <FileText className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có đơn đặt hàng (PO) nào trong dự án
                    </p>
                    <p className="text-xs text-slate-500">
                      Bấm nút &ldquo;+ Tạo PO mới&rdquo; để lập đơn đặt hàng chuẩn Nikkoh.
                    </p>
                    {canStrictEditOrDeletePo && (
                      <button
                        type="button"
                        onClick={() => {
                          setDirectIsCreatingNew(true);
                          setDirectSelectedPoId(null);
                          setOpenedFormMode('PO');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Tạo PO mới</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {activeNonCancelledPos.map((item) => {
                      const cardFin = getPoCardFinancials(item);
                      const paidPct =
                        cardFin.totalAmount > 0
                          ? Math.min(
                              100,
                              Math.round((cardFin.paidAmount / cardFin.totalAmount) * 100)
                            )
                          : 0;
                      const isAddendum =
                        Boolean(item.isAddendum) || Boolean(item.parentPoId);
                      const isCompleted =
                        isPoSettledOrCancelled(item, paymentRequests) ||
                        (cardFin.totalAmount > 0 && cardFin.remainingAmount === 0);
                      const isOverdue =
                        !isCompleted &&
                        (cardFin.isDue ||
                          (Boolean(item.endDate) && item.endDate! < todayIsoStr));
                      const isPendingApproval = !isCompleted && !item.directorApproval;
                      const execPct = getPoExecutionProgress(item, paidPct);
                      const installmentCount = Math.max(
                        1,
                        (item.installments ?? []).length ||
                          paymentRequests.filter((pr) => pr.poId === item.id).length
                      );

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900 via-fuchsia-900 to-slate-900 border-purple-400/75'
                        : isCompleted
                        ? 'bg-gradient-to-br from-emerald-800 via-teal-900 to-slate-900 border-emerald-400/75'
                        : 'bg-gradient-to-br from-slate-800 via-blue-900 to-indigo-950 border-sky-400/65';

                      const ribbonClass = isOverdue
                        ? 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-500/90'
                        : isAddendum
                        ? 'bg-gradient-to-r from-fuchsia-600 via-purple-600 to-violet-500/90'
                        : isCompleted
                        ? 'bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400/90'
                        : isPendingApproval
                        ? 'bg-gradient-to-r from-amber-600 via-orange-500 to-amber-500/90'
                        : 'bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-500/90';

                      const statusText = isOverdue
                        ? 'Trễ hạn / Đến hạn TT'
                        : isCompleted
                        ? 'Hoàn thành · Đủ TT'
                        : isPendingApproval
                        ? isPurchaseOrderInPrStage(item, paymentRequests)
                          ? 'Chờ lập PO'
                          : 'Chờ duyệt PO'
                        : 'Đang thực hiện';

                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`po-tab-card-${item.id}`}
                          onClick={() => {
                            setDirectIsCreatingNew(false);
                            setDirectPrefillContractor(null);
                            setDirectPrefillProposal(null);
                            setDirectSelectedPoId(item.id);
                            setDirectSelectedDnttId(null);
                            setOpenedFormMode('PO');
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all flex flex-col justify-between gap-2 ${bannerBgClass}`}
                        >
                          {/* Glossy top sheen highlight */}
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Left: PO Code + Partner Name */}
                          <div className="relative z-10 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                {item.poNumber}
                              </span>
                              {isAddendum && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black tracking-wide text-amber-200">
                                  <Sparkles className="w-3 h-3 shrink-0" />
                                  <span>PO PHÁT SINH</span>
                                </span>
                              )}
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {item.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Status + Work Scope */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {statusText}
                                {item.workScope ? ` · ${item.workScope}` : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles (Left) + 3D Golden Value Button (Right) */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            {/* 3 Rounded Square Stat Tiles */}
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Gauge className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {execPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Tiến độ
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {formatShortDayMonth(item.endDate)}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  Hạn giao
                                </span>
                              </div>
                            </div>

                            {/* 3D Embossed Golden Value Button */}
                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`${installmentCount} đợt thanh toán`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {installmentCount}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(cardFin.totalAmount)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}

              {/* TAB 2 BANNER GRID: HỢP ĐỒNG */}
              {threeTabMode === 'CONTRACT' &&
                (activeNonCancelledPos.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-2">
                    <FileSignature className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có Hợp đồng thầu phụ / nhà cung cấp nào
                    </p>
                    <p className="text-xs text-slate-500">
                      Hợp đồng sẽ tự động liên kết ngay khi tạo PO ở tab ĐẶT HÀNG PO.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {activeNonCancelledPos.map((item) => {
                      const cardFin = getPoCardFinancials(item);
                      const paidPct =
                        cardFin.totalAmount > 0
                          ? Math.min(
                              100,
                              Math.round((cardFin.paidAmount / cardFin.totalAmount) * 100)
                            )
                          : 0;
                      const fin = computePoFinancials(item);
                      const isAddendum =
                        Boolean(item.isAddendum) || Boolean(item.parentPoId);
                      const rev = getEffectiveContractReviewStatus(item);
                      const hasSignedScan = Boolean(item.contractCustomText);
                      const isContractCompleted =
                        item.contractStatus === 'COMPLETED' ||
                        Boolean(item.skipContract) ||
                        (!fin.needsContract &&
                          !doesPoRequirePendingContractAction(item, paymentRequests));
                      const isReturned = rev === 'RETURNED_TO_PURCHASING';
                      const isApprovedPrint =
                        rev === 'APPROVED_FOR_PRINT' || Boolean(item.contractApprovedForPrint);
                      const milestones = item.installments ?? [];
                      const installmentCount = Math.max(1, milestones.length);
                      const contractStepPct = isContractCompleted
                        ? 100
                        : isApprovedPrint || hasSignedScan
                        ? 75
                        : isReturned
                        ? 25
                        : 40;

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900 via-fuchsia-900 to-slate-900 border-purple-400/75'
                        : isContractCompleted
                        ? 'bg-gradient-to-br from-emerald-800 via-teal-900 to-slate-900 border-emerald-400/75'
                        : 'bg-gradient-to-br from-slate-800 via-blue-900 to-indigo-950 border-sky-400/65';

                      const ribbonClass = isReturned
                        ? 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-500/90'
                        : isAddendum
                        ? 'bg-gradient-to-r from-fuchsia-600 via-purple-600 to-violet-500/90'
                        : isContractCompleted
                        ? 'bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400/90'
                        : isApprovedPrint || hasSignedScan
                        ? 'bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-500/90'
                        : 'bg-gradient-to-r from-amber-600 via-orange-500 to-amber-500/90';

                      const contractStatusText = isReturned
                        ? 'Trả về bổ sung'
                        : item.contractStatus === 'COMPLETED'
                        ? 'Đã ký · Hoàn tất'
                        : !fin.needsContract
                        ? 'Miễn lập HĐ'
                        : hasSignedScan
                        ? 'Bản scan đã tải'
                        : isApprovedPrint
                        ? 'Đã duyệt in · Chờ ký'
                        : 'Chờ ký / KT duyệt';

                      const contractDateDisplay = item.contractCompletedAt
                        ? formatShortDayMonth(item.contractCompletedAt.slice(0, 10))
                        : formatShortDayMonth(item.endDate);

                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`contract-tab-card-${item.id}`}
                          onClick={() => {
                            setDirectIsCreatingNew(false);
                            setDirectPrefillContractor(null);
                            setDirectPrefillProposal(null);
                            setDirectSelectedPoId(item.id);
                            setDirectSelectedDnttId(null);
                            setOpenedFormMode('CONTRACT');
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all flex flex-col justify-between gap-2 ${bannerBgClass}`}
                        >
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Left: Contract Code + PO Code + Partner Name */}
                          <div className="relative z-10 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                {item.contractNumber || `HĐ · ${item.poNumber}`}
                              </span>
                              <span className="text-[10px] font-bold text-slate-300 font-mono">
                                PO: {item.poNumber}
                              </span>
                              {isAddendum && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black text-amber-200">
                                  <Sparkles className="w-3 h-3 shrink-0" />
                                  <span>PO PHÁT SINH</span>
                                </span>
                              )}
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {item.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Contract Status + Scope */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {contractStatusText}
                                {item.workScope ? ` · ${item.workScope}` : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles + 3D Golden Value Button */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <FileSignature className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {contractStepPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Hợp đồng
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {contractDateDisplay}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  {item.contractCompletedAt ? 'Ngày ký' : 'Hạn giao'}
                                </span>
                              </div>
                            </div>

                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`${installmentCount} đợt thanh toán`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {installmentCount}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(cardFin.totalAmount)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}

              {/* TAB 3 BANNER GRID: ĐNTT (TOÀN BỘ PHIẾU ĐNTT TRONG DỰ ÁN) */}
              {threeTabMode === 'DNTT' &&
                (allActiveDnttCards.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-3">
                    <Receipt className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có phiếu Đề nghị thanh toán (ĐNTT) nào
                    </p>
                    <p className="text-xs text-slate-500">
                      Phiếu ĐNTT sẽ tự động sinh theo từng đợt thanh toán của PO hoặc Hợp đồng.
                    </p>
                    {directActivePo && onCreateAdHocPaymentRequest && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await onCreateAdHocPaymentRequest(
                            project.id,
                            directActivePo.id,
                            {
                              label: 'Đợt 1 — Thanh toán theo PO / Hợp đồng',
                              amount: computePoFinancials(directActivePo).totalAmount,
                            }
                          );
                          if (res.ok && res.paymentRequest) {
                            setDirectSelectedPoId(directActivePo.id);
                            setDirectSelectedDnttId(res.paymentRequest.id);
                            setOpenedFormMode('DNTT');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Tạo nhanh Phiếu ĐNTT</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {allActiveDnttCards.map(({ pr, linkedPo }) => {
                      const isAddendum =
                        Boolean(linkedPo.isAddendum) || Boolean(linkedPo.parentPoId);
                      const dnttAmount = pr.actualPaymentAmount || pr.requestedAmount || 0;
                      const isPaid = pr.status === 'PAID';
                      const isReturned = Boolean(pr.returnedReason || pr.returnedAt) && !isPaid;
                      const isDirectorApproved = Boolean(pr.directorApproval);
                      const isAccountantApproved =
                        Boolean(pr.accountantApproval) ||
                        Boolean(pr.accountantApprovedForPrint);

                      const approvalPct = isPaid
                        ? 100
                        : isDirectorApproved
                        ? 80
                        : isAccountantApproved
                        ? 55
                        : isReturned
                        ? 15
                        : 30;
                      const paidPct = isPaid ? 100 : 0;
                      const orderNum = pr.installmentOrder || 1;

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900 via-fuchsia-900 to-slate-900 border-purple-400/75'
                        : isPaid
                        ? 'bg-gradient-to-br from-emerald-800 via-teal-900 to-slate-900 border-emerald-400/75'
                        : 'bg-gradient-to-br from-slate-800 via-blue-900 to-indigo-950 border-sky-400/65';

                      const ribbonClass = isReturned
                        ? 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-500/90'
                        : isPaid
                        ? 'bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400/90'
                        : isDirectorApproved
                        ? 'bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-500/90'
                        : isAddendum
                        ? 'bg-gradient-to-r from-fuchsia-600 via-purple-600 to-violet-500/90'
                        : 'bg-gradient-to-r from-amber-600 via-orange-500 to-amber-500/90';

                      const dnttStatusText = isPaid
                        ? 'Đã chi'
                        : isReturned
                        ? 'Kế toán trả về'
                        : isDirectorApproved
                        ? 'GĐ đã duyệt · Chờ chi'
                        : isAccountantApproved
                        ? 'Chờ Giám đốc duyệt'
                        : 'Chờ Kế toán kiểm tra';

                      return (
                        <button
                          key={pr.id}
                          type="button"
                          data-testid={`dntt-card-${pr.id}`}
                          onClick={() => {
                            setDirectIsCreatingNew(false);
                            setDirectSelectedPoId(pr.poId);
                            setDirectSelectedDnttId(pr.id);
                            setOpenedFormMode('DNTT');
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all flex flex-col justify-between gap-2 ${bannerBgClass}`}
                        >
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Left: ĐNTT Code + PO Code + Beneficiary Name */}
                          <div className="relative z-10 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                {pr.requestNumber}
                              </span>
                              <span className="text-[10px] font-bold text-slate-300 font-mono">
                                PO: {linkedPo.poNumber}
                              </span>
                              {isAddendum && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black text-amber-200">
                                  <Sparkles className="w-3 h-3 shrink-0" />
                                  <span>PO PHÁT SINH</span>
                                </span>
                              )}
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {pr.beneficiaryName || pr.partnerName || linkedPo.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Status + Installment Description */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {dnttStatusText}
                                {pr.installmentLabel
                                  ? ` · ${pr.installmentLabel}`
                                  : linkedPo.workScope
                                  ? ` · ${linkedPo.workScope}`
                                  : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles + 3D Golden Value Button */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Gauge className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {approvalPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Duyệt
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {formatShortDayMonth(isPaid && pr.paidDate ? pr.paidDate : pr.requestDate)}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  {isPaid ? 'Đã chi' : 'Ngày lập'}
                                </span>
                              </div>
                            </div>

                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`Đợt ${orderNum}`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {orderNum}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(dnttAmount)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
            </div>
          )}

          {/* ==================================================================== */}
          {/* MODE B: OPENED STANDARD A4 FORM (CHỈ HIỆN KHI BẤM VÀO THẺ / TẠO MỚI) */}
          {/* ==================================================================== */}
          {openedFormMode !== 'NONE' && (
            <div className="space-y-3">
              {/* Prominent Back-to-Cards Bar */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white border border-slate-200 px-3.5 py-2.5 shadow-sm">
                <button
                  type="button"
                  data-testid="po-back-to-cards-btn"
                  onClick={handleCloseOpenedForm}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs md:text-sm font-extrabold cursor-pointer shadow-sm active:scale-95 transition-all"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span>Quay lại danh sách thẻ</span>
                </button>
                <div className="text-right min-w-0">
                  <p className="text-xs md:text-sm font-extrabold text-slate-900 truncate">
                    {directIsCreatingNew
                      ? 'Đang tạo Đơn đặt hàng (PO) mới'
                      : openedFormMode === 'DNTT' && activeDirectDntt
                      ? `${activeDirectDntt.requestNumber} · ${activeDirectDntt.partnerName || directActivePo?.partnerName || ''}`
                      : directActivePo
                      ? `${directActivePo.poNumber} · ${directActivePo.partnerName}`
                      : 'Biểu mẫu chuẩn Nikkoh'}
                  </p>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Sửa trực tiếp trên biểu mẫu chuẩn rồi bấm Lưu hoặc In bản cứng
                  </p>
                </div>
              </div>

              {/* TAB 1 FORM: Direct Inline-Editable Official Nikkoh PO A4 Form */}
              {openedFormMode === 'PO' && (
                <EditablePoA4Sheet
                  project={project}
                  po={directActivePo}
                  prefillContractor={directPrefillContractor}
                  prefillProposal={directPrefillProposal}
                  currentUser={currentUser}
                  users={users}
                  partnerDirectory={partnerDirectory}
                  companyLogoUrl={companyLogoUrl}
                  canEdit={canStrictEditOrDeletePo || canManage}
                  onSavePo={async (payload) => {
                    if (!onUpsertPurchaseOrder) {
                      return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
                    }
                    const res = await onUpsertPurchaseOrder(project.id, payload);
                    if (res.ok && res.purchaseOrder) {
                      setDirectIsCreatingNew(false);
                      setDirectPrefillContractor(null);
                      setDirectPrefillProposal(null);
                      setDirectSelectedPoId(res.purchaseOrder.id);
                    }
                    return res;
                  }}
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
                  onGoToContractTab={(poId) => {
                    setDirectIsCreatingNew(false);
                    setDirectSelectedPoId(poId);
                    setThreeTabMode('CONTRACT');
                    setOpenedFormMode('CONTRACT');
                  }}
                />
              )}

              {/* TAB 2 FORM: Contract Template Direct Editor OR Drag & Drop AI Scan -> Auto-Transfer to Tab 3 ĐNTT */}
              {openedFormMode === 'CONTRACT' && (
                <ContractTabWorkspace
                  project={project}
                  po={directActivePo}
                  pendingContractPos={pendingContractPos}
                  onSelectPo={(poId) => {
                    setDirectIsCreatingNew(false);
                    setDirectSelectedPoId(poId);
                  }}
                  currentUser={currentUser}
                  canManage={canStrictEditOrDeletePo || canManage}
                  onSaveContract={async (poId, updates) => {
                    if (!onUpdateLinkedContract) {
                      return { ok: false, error: 'Chưa kết nối thao tác lưu Hợp đồng.' };
                    }
                    return onUpdateLinkedContract(project.id, poId, updates);
                  }}
                  onCompleteContract={async (poId) => {
                    if (!onCompleteLinkedContract) {
                      return { ok: false, error: 'Chưa kết nối thao tác hoàn tất Hợp đồng.' };
                    }
                    return onCompleteLinkedContract(project.id, poId);
                  }}
                  onSkipContract={
                    onSkipLinkedContract
                      ? (poId) => onSkipLinkedContract(project.id, poId)
                      : undefined
                  }
                  onAccountantApprovePrint={
                    onAccountantApproveContractPrint
                      ? (poId) => onAccountantApproveContractPrint(project.id, poId)
                      : undefined
                  }
                  onAccountantReturn={
                    onAccountantReturnContract
                      ? (poId, reason) => onAccountantReturnContract(project.id, poId, reason)
                      : undefined
                  }
                  onTransferExtractedToDntt={async (targetPo, extracted) => {
                    // 1) Update contract number on PO if available
                    if (onUpdateLinkedContract && extracted.contractNumber) {
                      await onUpdateLinkedContract(project.id, targetPo.id, {
                        contractNumber: extracted.contractNumber,
                      });
                    }
                    // 2) Locate existing unpaid ĐNTT for this PO, or create one via ad-hoc callback
                    const existingDntt =
                      paymentRequests.find((pr) => pr.poId === targetPo.id && pr.status !== 'PAID') ??
                      paymentRequests.find((pr) => pr.poId === targetPo.id);
                    if (existingDntt && onUpsertPaymentRequest) {
                      const res = await onUpsertPaymentRequest(project.id, existingDntt.id, {
                        contractNumber: extracted.contractNumber || existingDntt.contractNumber,
                        partnerName: extracted.partnerName || existingDntt.partnerName,
                        contractTotalAmount:
                          extracted.contractTotalAmount || existingDntt.contractTotalAmount,
                        requestedAmount:
                          extracted.requestedAmount || existingDntt.requestedAmount,
                        actualPaymentAmount:
                          extracted.requestedAmount || existingDntt.actualPaymentAmount,
                        bankAccountNumber:
                          extracted.bankAccountNumber || existingDntt.bankAccountNumber,
                        bankName: extracted.bankName || existingDntt.bankName,
                        beneficiaryName:
                          extracted.beneficiaryName || existingDntt.beneficiaryName,
                        note: extracted.note || existingDntt.note,
                      });
                      if (res.ok) {
                        setDirectSelectedDnttId(existingDntt.id);
                        setFeedback({
                          type: 'ok',
                          text: `Đã tự động điền dữ liệu từ bản scan Hợp đồng & Đề nghị TT vào Phiếu ĐNTT của ${targetPo.partnerName}!`,
                        });
                      }
                      return res;
                    }
                    if (onCreateAdHocPaymentRequest) {
                      const res = await onCreateAdHocPaymentRequest(project.id, targetPo.id, {
                        label: `ĐNTT theo hồ sơ thầu phụ (${extracted.contractNumber || targetPo.poNumber})`,
                        amount: extracted.requestedAmount || computePoFinancials(targetPo).totalAmount,
                        reason: extracted.note,
                      });
                      if (res.ok && res.paymentRequest) {
                        if (onUpsertPaymentRequest) {
                          await onUpsertPaymentRequest(project.id, res.paymentRequest.id, {
                            contractNumber: extracted.contractNumber || targetPo.contractNumber,
                            partnerName: extracted.partnerName || targetPo.partnerName,
                            contractTotalAmount:
                              extracted.contractTotalAmount || computePoFinancials(targetPo).totalAmount,
                            requestedAmount: extracted.requestedAmount,
                            actualPaymentAmount: extracted.requestedAmount,
                            bankAccountNumber: extracted.bankAccountNumber,
                            bankName: extracted.bankName,
                            beneficiaryName: extracted.beneficiaryName,
                            note: extracted.note,
                          });
                        }
                        setDirectSelectedDnttId(res.paymentRequest.id);
                        setFeedback({
                          type: 'ok',
                          text: `Đã tạo và điền tự động Phiếu ĐNTT cho ${targetPo.partnerName}!`,
                        });
                      }
                      return res;
                    }
                    return {
                      ok: false,
                      error: 'PO này chưa có đợt ĐNTT — hãy lưu PO có đợt thanh toán trước.',
                    };
                  }}
                  onGoToDnttTab={() => {
                    setThreeTabMode('DNTT');
                    setOpenedFormMode('DNTT');
                  }}
                />
              )}

              {/* TAB 3 FORM: Direct Inline-Editable Official Nikkoh A4 ĐNTT Form & Hard-Copy Print */}
              {openedFormMode === 'DNTT' && (
                <div className="space-y-3" data-testid="dntt-tab-workspace">
                  {directActivePo && directPoDntts.length > 0 && activeDirectDntt ? (
                    <PaymentRequestPdfModal
                      project={project}
                      paymentRequest={activeDirectDntt}
                      currentUser={currentUser}
                      users={users}
                      companyLogoUrl={companyLogoUrl}
                      canEdit={canEditDntt || canStrictEditOrDeletePo}
                      embedded
                      defaultEditMode={canEditDntt || canStrictEditOrDeletePo}
                      siblingPaymentRequests={directPoDntts}
                      onSelectSiblingRequest={(reqId) => setDirectSelectedDnttId(reqId)}
                      onClose={handleCloseOpenedForm}
                      onSaveDetails={async (requestId, updates) => {
                        if (!onUpsertPaymentRequest) {
                          return { ok: false, error: 'Chưa kết nối thao tác lưu ĐNTT.' };
                        }
                        return onUpsertPaymentRequest(project.id, requestId, updates);
                      }}
                      onCompleteRequest={async (requestId) => {
                        if (!onCompletePaymentRequest) {
                          return { ok: false, error: 'Chưa kết nối thao tác hoàn tất ĐNTT.' };
                        }
                        return onCompletePaymentRequest(project.id, requestId);
                      }}
                      onAccountantApprovePrint={
                        onAccountantApprovePaymentRequestPrint
                          ? (requestId) =>
                              onAccountantApprovePaymentRequestPrint(project.id, requestId)
                          : undefined
                      }
                      onApproveDnttTier={
                        onApprovePaymentRequestTier
                          ? (requestId, tier) =>
                              onApprovePaymentRequestTier(project.id, requestId, tier)
                          : undefined
                      }
                      onAccountantReturn={
                        onAccountantReturnPaymentRequest
                          ? (requestId, reason) =>
                              onAccountantReturnPaymentRequest(project.id, requestId, reason)
                          : undefined
                      }
                      onConfirmPaid={async (requestId, payload) => {
                        if (!onConfirmPaymentRequestPaid) {
                          return { ok: false, error: 'Chưa kết nối thao tác xác nhận đã thanh toán.' };
                        }
                        return onConfirmPaymentRequestPaid(project.id, requestId, payload);
                      }}
                      onOpenRemainderRequest={(remId) => setDirectSelectedDnttId(remId)}
                      onOpenPo={() => {
                        setThreeTabMode('PO');
                        setOpenedFormMode('PO');
                      }}
                      onOpenContract={() => {
                        setThreeTabMode('CONTRACT');
                        setOpenedFormMode('CONTRACT');
                      }}
                      onCreateAdHocPaymentRequest={
                        onCreateAdHocPaymentRequest
                          ? (poId, payload) =>
                              onCreateAdHocPaymentRequest(project.id, poId, payload)
                          : undefined
                      }
                    />
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
                      <FileText className="w-9 h-9 text-slate-300 mx-auto" />
                      <p className="text-sm font-bold text-slate-800">
                        {directActivePo
                          ? `PO "${directActivePo.partnerName}" chưa có phiếu ĐNTT`
                          : 'Chưa chọn phiếu Đề nghị thanh toán (ĐNTT)'}
                      </p>
                      {directActivePo && onCreateAdHocPaymentRequest && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onCreateAdHocPaymentRequest(
                              project.id,
                              directActivePo.id,
                              {
                                label: 'Đợt 1 — Thanh toán theo PO / Hợp đồng',
                                amount: computePoFinancials(directActivePo).totalAmount,
                              }
                            );
                            if (res.ok && res.paymentRequest) {
                              setDirectSelectedDnttId(res.paymentRequest.id);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tạo nhanh Phiếu ĐNTT từ PO này</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. FULL PO LIST & MANAGEMENT VIEW (Accessible anytime via "Danh sách" toggle in header) */}
      {showFullListView && (
        <div className="space-y-4">

      {isAccountant && accountantDelegationInfo.isDelegated && (
        <div
          data-testid="accountant-po-delegation-banner"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="font-semibold">
            Đang mở quyền Kế toán kiêm nhiệm lập PO / Hợp đồng / ĐNTT &amp; yêu cầu BỔ SUNG ({accountantDelegationInfo.reasonLabel}).
          </span>
          <span className="text-[11px] text-emerald-800">
            Quy trình 2 chặng: ① PO (Chốt &amp; Gửi duyệt → Giám đốc APPROVED) → ② ĐNTT (Purchasing ký → Kế toán ký → Giám đốc APPROVED → Kế toán Xác nhận Đã Thanh Toán).
          </span>
        </div>
      )}

      {pendingAuditPos.length > 0 &&
        (currentUser.role === 'PURCHASING' ||
          (currentUser.role === 'ACCOUNTANT' &&
            accountantDelegationInfo.isDelegated)) && (
        <div
          data-testid="po-pending-audit-banner"
          className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 text-xs text-orange-950 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="space-y-0.5">
            <div className="font-extrabold text-orange-950 flex items-center gap-1.5">
              <span>🔍 Có {pendingAuditPos.length} PO đang chờ Purchasing kiểm tra bất thường / nghi ngờ trùng lặp</span>
            </div>
            <p className="text-[11px] text-orange-900">
              Bấm trực tiếp vào từng PO bên dưới để mở khung đối chiếu và xác nhận hợp lệ hoặc hủy bỏ PO trùng lặp.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pendingAuditPos.map((auditPo) => (
              <button
                key={auditPo.id}
                type="button"
                data-testid={`po-pending-audit-chip-${auditPo.id}`}
                onClick={() => openEditPo(auditPo, 'PO')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <span>{auditPo.poNumber}</span>
                <span className="opacity-85">· {auditPo.partnerName}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4 Clean Horizontal Stat KPI Cards */}
      <div
        data-testid="po-4kpi-strip"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {kpiCards.map((card) => {
          const valColor =
            card.valueTone === 'amber'
              ? 'text-amber-600'
              : card.valueTone === 'emerald'
              ? 'text-emerald-600'
              : card.valueTone === 'sky'
              ? 'text-blue-600'
              : 'text-slate-900';
          return (
            <div
              key={card.id}
              data-testid={`po-kpi-${card.id}`}
              className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 flex flex-col justify-between"
            >
              <span className="text-xs font-medium text-slate-500">{card.label}</span>
              <span
                className={`font-mono-tabular text-lg font-bold mt-1.5 tracking-tight ${valColor}`}
              >
                {card.valueText}
              </span>
              {card.subText && (
                <span className="text-[11px] text-slate-400 mt-0.5">{card.subText}</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Danh sách Nhà thầu dự kiến (Chưa chuyển Purchasing) — CHỈ hiện cho PM / GĐDA / Giám đốc */}
      {canApprovePlannedContractors &&
        plannedDraftContractors.length > 0 &&
        onApproveSingleContractorToPurchasing && (
          <div
            data-testid="planned-contractors-approval-panel"
            className="rounded-xl border border-indigo-200 bg-indigo-50/60 overflow-hidden shadow-xs"
          >
            <div className="px-4 py-2.5 bg-indigo-100/70 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-700 text-white text-[11px] font-bold">
                  📋 Dự kiến ({plannedDraftContractors.length})
                </span>
                <span className="text-xs font-bold text-indigo-950">
                  Nhà thầu phụ dự kiến (Chưa chuyển Purchasing)
                </span>
              </div>
              <span className="text-[11px] text-indigo-800">
                Purchasing chưa thấy danh sách này cho đến khi PM / GĐDA / Giám đốc bấm Duyệt từng dòng
              </span>
            </div>

            <div className="divide-y divide-indigo-100 bg-white">
              {plannedDraftContractors.map((ctr, idx) => {
                const isExpanded = approvingContractorId === ctr.id;
                const isSubmitting = approvalSubmittingId === ctr.id;
                return (
                  <div key={ctr.id} className="px-4 py-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-mono-tabular font-bold text-slate-400">
                            #{idx + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {ctr.name}
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-[10px] font-bold text-indigo-800">
                            📋 Dự kiến (Chưa chuyển Purchasing)
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Hạng mục: <strong className="text-slate-800">{ctr.trade || 'Thầu phụ dự kiến'}</strong>
                          {ctr.note ? ` · ${ctr.note}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right">
                          <p className="text-[10px] font-medium text-slate-500">
                            Giá dự kiến (Đã VAT)
                          </p>
                          <p className="text-base font-extrabold text-blue-700 tabular-nums">
                            {formatVndCard(ctr.quotedAmount || 0)}
                          </p>
                        </div>

                        {!isExpanded ? (
                          <button
                            type="button"
                            data-testid={`po-approve-planned-ctr-${ctr.id}`}
                            onClick={() => openInlineContractorApproval(ctr)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer shadow-xs whitespace-nowrap"
                          >
                            <Rocket className="w-3.5 h-3.5" />
                            <span>🚀 Duyệt &amp; Chuyển Purchasing</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setApprovingContractorId(null)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Đóng</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
                        <p className="text-[11px] font-bold text-blue-900">
                          Xác nhận giá chốt sau đàm phán &amp; chuyển Purchasing lập PO:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Giá chốt giao thầu (VNĐ) *
                            </label>
                            <CurrencyInput
                              value={approvalDraftAmount}
                              onChangeValue={setApprovalDraftAmount}
                              className="w-full rounded-md border border-blue-300 bg-white px-2.5 py-1.5 text-right font-mono-tabular text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Người liên hệ
                            </label>
                            <input
                              type="text"
                              value={approvalDraftContact}
                              onChange={(e) => setApprovalDraftContact(e.target.value)}
                              placeholder="VD: Anh Hùng - Đại diện"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              SĐT liên hệ
                            </label>
                            <input
                              type="tel"
                              value={approvalDraftPhone}
                              onChange={(e) => setApprovalDraftPhone(e.target.value)}
                              placeholder="VD: 0909 123 456"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Điều kiện thanh toán
                            </label>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={approvalDraftMethod}
                                onChange={(e) =>
                                  setApprovalDraftMethod(
                                    e.target.value as 'FULL_100' | 'INSTALLMENT_ADVANCE'
                                  )
                                }
                                className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              >
                                <option value="FULL_100">Thanh toán 100%</option>
                                <option value="INSTALLMENT_ADVANCE">Tạm ứng (%)</option>
                              </select>
                              {approvalDraftMethod === 'INSTALLMENT_ADVANCE' && (
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={approvalDraftAdvancePct}
                                  onChange={(e) =>
                                    setApprovalDraftAdvancePct(
                                      Math.min(100, Math.max(1, Number(e.target.value) || 0))
                                    )
                                  }
                                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right font-mono-tabular text-xs font-bold text-slate-900"
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => setApprovingContractorId(null)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void handleConfirmApproveContractorToPurchasing(ctr)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shadow-xs"
                          >
                            <Rocket className="w-3.5 h-3.5" />
                            <span>
                              {isSubmitting
                                ? 'Đang chuyển Purchasing...'
                                : 'Xác nhận chuyển Purchasing lập PO'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

      {/* Main Unified Container: Cool-Slate HUD Surface + Rounded Status Tabs + Crisp List */}
      <div className="hud-surface-cool overflow-hidden">
        {/* Single-Row Excel-Style Filter Bar & Quick Search */}
        <ExcelStyleFilterBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Tìm đối tác, nội dung hoặc số PO..."
          searchTestId="po-unified-search-input"
          partnerOptions={filterTabs.map((t) => ({
            id: t.id,
            label: t.label,
            hasRedDot: t.hasRedDot,
          }))}
          selectedPartnerId={activeFilter}
          onSelectPartnerId={(id) => setActiveFilter(id as PoUnifiedFilterId)}
          paymentStatus={paymentStatusFilter}
          onSelectPaymentStatus={setPaymentStatusFilter}
          onlyMyActions={onlyMyActions}
          myActionsCount={myPoActionItems.length}
          onToggleOnlyMyActions={(next) => {
            setOnlyMyActions(next);
            if (next) setActiveFilter('ALL');
          }}
          testIdPrefix="po-excel-filter"
        />

        {/* Empty State */}
        {filteredRows.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              Không có hồ sơ PO, Hợp đồng hoặc Chi phí ngoài nào phù hợp.
            </p>
            <p className="text-xs text-slate-500">
              {searchQuery
                ? 'Thử xóa từ khóa tìm kiếm hoặc chuyển sang tab Tất cả.'
                : 'Bấm nút tạo mới ở góc trên bên phải để lập Đơn đặt hàng (PO) hoặc đề xuất chi phí.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop: Flat 2-Column Direct-Click Table */}
            <div className="hidden lg:block overflow-x-auto bg-white">
              <table
                data-testid="po-unified-2col-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead className="bg-[#f1f5f9] border-b border-slate-300/80 text-[11px] font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4 w-[58%]">
                      Đối tác &amp; Lĩnh vực thi công
                    </th>
                    <th className="py-3 px-4 w-[42%]">
                      Tình trạng Đặt hàng
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => {
                    const po = row.kind === 'PO' ? row.po : undefined;
                    const prop = row.kind === 'FIELD_PROPOSAL' ? row.proposal : undefined;
                    const ctr = row.kind === 'UNLINKED_CONTRACTOR' ? row.contractor : undefined;
                    const primaryAction = !po ? resolveRowPrimaryAction(row) : null;
                    const isDraftProposal =
                      po?.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
                      po.status === 'DRAFT';
                    const isNeedsInfo = isPoNeedsSupplement(po);
                    const missingCount = getPoMissingFields(po).length;
                    const isReadyForPo =
                      isPoSupplementedReadyForPo(po) && po?.status === 'DRAFT';
                    const isPrStageRow = Boolean(
                      po && po.status !== 'CANCELLED' && isPurchaseOrderInPrStage(po, paymentRequests)
                    );
                    const isIssuedDraftPo = Boolean(
                      po &&
                        !isPrStageRow &&
                        po.status === 'DRAFT' &&
                        !po.directorApproval &&
                        !isPoSubmittedForApproval(po)
                    );
                    const isPropWaitingPm = Boolean(
                      prop &&
                        (prop.status === 'PENDING_PM_APPROVAL' ||
                          prop.status === 'PENDING_PM_ADVANCE_APPROVAL')
                    );
                    const isPropPmRevision = prop?.status === 'PM_REVISION_REQUESTED';
                    const isPropNeedsSupp = prop?.status === 'NEEDS_SUPPLEMENT';
                    const isPropApprovedWaitingPo = prop?.status === 'PENDING_PURCHASING';

                    const handleRowClick = () => {
                      if (po) {
                        openEditPo(po);
                        return;
                      }
                      if (prop) {
                        setViewingProposalId(prop.id);
                        return;
                      }
                      if (ctr && ctr.status === 'Đã hủy bỏ') {
                        return;
                      }
                      if (row.kind === 'OTHER_EXPENSE' && row.expense) {
                        setActiveOtherExpenseId(row.expense.id);
                        return;
                      }
                      primaryAction?.onClick();
                    };

                    const isCancelledRow = Boolean(row.isCancelled);
                    const canCancelThisRow = Boolean(
                      !isCancelledRow &&
                        ((po &&
                          onCancelPurchaseOrder &&
                          canCancelProposalOrPo(currentUser, project, {
                            kind: 'PO',
                            po,
                            paidAmount: row.paidAmount,
                          })) ||
                          (prop &&
                            onCancelFieldProposal &&
                            canCancelProposalOrPo(currentUser, project, {
                              kind: 'PROPOSAL',
                              proposal: prop,
                            })) ||
                          (ctr &&
                            onCancelContractor &&
                            canCancelProposalOrPo(currentUser, project, {
                              kind: 'CONTRACTOR',
                              contractor: ctr,
                            })))
                    );
                    const canAdjustThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onAdjustPurchaseOrder &&
                        canAdjustExistingPo(currentUser, po)
                    );
                    const needsUnder5mTncnFix = Boolean(
                      canAdjustThisRow && po && isLaborPoEligibleForUnder5mTncnRelief(po)
                    );
                    const canHardDeleteThisRow = Boolean(
                      onHardDeleteCancelledItem &&
                        ((isCancelledRow &&
                          po &&
                          canHardDeleteCancelledRecord(currentUser, 'CANCELLED')) ||
                          (ctr &&
                            canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                              kind: 'CONTRACTOR',
                              contractor: ctr,
                            })) ||
                          (prop &&
                            canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                              kind: 'PROPOSAL',
                              proposal: prop,
                            })))
                    );
                    const hardDeleteKey = po
                      ? `PO:${po.id}`
                      : prop
                      ? `PROPOSAL:${prop.id}`
                      : ctr
                      ? `CONTRACTOR:${ctr.id}`
                      : '';
                    const dupVendorPoCount =
                      !isCancelledRow && po
                        ? duplicatePoStats.getDuplicateCountForPo(po)
                        : 0;
                    const canRequestAuditThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onRequestPurchasingAudit &&
                        canRequestPurchasingAudit(currentUser, po)
                    );
                    const canSuperAdminDeleteDupThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onSuperAdminDeleteDuplicatePo &&
                        canSuperAdminDeleteDuplicatePaidPo(currentUser, po, row.isPaid)
                    );

                    const myReasons = getRowMyActionReasons(row);
                    const isMyActionRow = !isCancelledRow && myReasons.length > 0;

                    return (
                      <tr
                        key={row.id}
                        id={row.domId}
                        data-testid={`po-unified-row-${row.id}`}
                        onClick={handleRowClick}
                        className={`group align-middle transition-colors cursor-pointer ${
                          isCancelledRow
                            ? 'bg-slate-50/90 opacity-65 hover:opacity-90'
                            : isMyActionRow
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Col 1: Đối tác & Lĩnh vực thi công */}
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-testid={`po-row-partner-${row.id}`}
                              className={`font-bold text-[13px] ${
                                isCancelledRow
                                  ? 'text-slate-500 line-through'
                                  : 'text-slate-900 group-hover:text-blue-600 group-hover:underline'
                              }`}
                            >
                              {row.partnerName}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500">
                              · {row.categoryLabel}
                            </span>
                            {isMyActionRow && (
                              <span
                                data-testid={`po-my-action-badge-${row.id}`}
                                title={myReasons.join(' • ')}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                              >
                                🔴 Việc của bạn: {myReasons[0]}
                                {myReasons.length > 1 ? ` (+${myReasons.length - 1})` : ''}
                              </span>
                            )}
                            {isCancelledRow && (
                              <span
                                data-testid={`row-cancelled-badge-${row.id}`}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-800"
                              >
                                ĐÃ HỦY BỎ
                              </span>
                            )}
                            {!isCancelledRow && dupVendorPoCount >= 2 && (
                              <>
                                <span
                                  data-testid={`po-duplicate-vendor-badge-${row.id}`}
                                  title={`Phát hiện ${dupVendorPoCount} PO đang hoạt động cùng nhà thầu "${row.partnerName}"`}
                                  className="inline-flex items-center gap-1 rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950"
                                >
                                  ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                                </span>
                                {po &&
                                  (onDirectCancelDuplicatePo ||
                                    onMergeDuplicatePoAsInlineAddendum ||
                                    onMarkDuplicatePosIndependent) &&
                                  canResolveDuplicatePo(currentUser, po, project, users) && (
                                    <button
                                      type="button"
                                      data-testid={`po-resolve-duplicate-btn-${row.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setResolvingDuplicatePoId(po.id);
                                      }}
                                      title="Mở bảng xử lý trùng PO (Hủy bỏ, Gộp thành Phụ lục phát sinh, hoặc Xác nhận 2 PO độc lập)"
                                      className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs cursor-pointer transition-colors"
                                    >
                                      🛠️ Xử lý trùng
                                    </button>
                                  )}
                              </>
                            )}
                            {!isCancelledRow &&
                              po &&
                              (po.inlineAddendums?.filter((a) => a.status === 'APPROVED')
                                .length ?? 0) > 0 && (
                                <button
                                  type="button"
                                  data-testid={`po-inline-addendum-badge-${row.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditPo(po, 'ADDENDUMS');
                                  }}
                                  title="Mở Thẻ ④ Phát sinh & Phụ lục HĐ"
                                  className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer transition-colors"
                                >
                                  +
                                  {
                                    po.inlineAddendums!.filter(
                                      (a) => a.status === 'APPROVED'
                                    ).length
                                  }{' '}
                                  Phụ lục / PS
                                </button>
                              )}
                            {!isCancelledRow && po?.needsPurchasingAudit && (
                              <span
                                data-testid={`po-needs-audit-badge-${row.id}`}
                                title={`Yêu cầu từ ${po.auditRequestedBy || 'Quản lý'}: ${po.auditNote || ''}`}
                                className="inline-flex items-center gap-1 rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                              >
                                🔍 Cần Purchasing kiểm tra
                              </span>
                            )}
                            {!isCancelledRow &&
                              po &&
                              !po.needsPurchasingAudit &&
                              po.auditStatus === 'VERIFIED_VALID' && (
                                <span
                                  data-testid={`po-audit-valid-badge-${row.id}`}
                                  title={`Purchasing ${po.auditResolvedBy || ''} xác nhận hợp lệ: ${po.auditResolvedNote || ''}`}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800"
                                >
                                  ✓ Đã kiểm tra hợp lệ
                                </span>
                              )}
                            {!isCancelledRow && isPropWaitingPm && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                Chờ PM phê duyệt
                              </span>
                            )}
                            {!isCancelledRow && isPropPmRevision && (
                              <span className="inline-flex items-center rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                                ↩ PM yêu cầu sửa lại
                              </span>
                            )}
                            {!isCancelledRow && isPropNeedsSupp && (
                              <span className="inline-flex items-center rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                ⚠️ Yêu cầu bổ sung ({(prop?.missingFields ?? []).length || 1} mục)
                              </span>
                            )}
                            {!isCancelledRow && isPropApprovedWaitingPo && (
                              <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                PM đã duyệt — Chờ lập PO
                              </span>
                            )}
                            {!isCancelledRow && isNeedsInfo && (
                              <span
                                data-testid={`po-needs-supplement-badge-${row.id}`}
                                className="inline-flex items-center rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800"
                              >
                                ⚠️ Purchasing yêu cầu bổ sung ({missingCount} mục)
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isPrStageRow && isReadyForPo && (
                              <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                PR · Đã bổ sung — Chờ ⚡ Tạo PO
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isPrStageRow && !isReadyForPo && (
                              <span className="inline-flex items-center rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                                {isDraftProposal ? 'PR · Phiếu Yêu Cầu mới' : 'PR · Chờ ⚡ Tạo PO'}
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isIssuedDraftPo && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                PO · Chờ Checklist 3 bước
                              </span>
                            )}
                            {po?.isAddendum && (
                              <span className="inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                                PO phát sinh
                              </span>
                            )}
                            {!isCancelledRow && po && (po.revision ?? 0) > 0 && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                Rev.{String(po.revision).padStart(2, '0')}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 space-y-1.5 max-w-md">
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              <span className={isCancelledRow ? 'line-through' : ''}>
                                {row.codeLine}
                              </span>
                            </div>
                            <CardMoneySummary
                              primaryLabel={
                                row.kind === 'PO'
                                  ? 'Giá trị PO'
                                  : row.kind === 'OTHER_EXPENSE'
                                  ? 'Giá trị Đề nghị thanh toán'
                                  : 'Giá trị dự kiến'
                              }
                              totalAmount={row.totalAmount}
                              paidAmount={row.paidAmount}
                              remainingAmount={Math.max(0, row.totalAmount - row.paidAmount)}
                              isDue={row.pendingPayAmount > 0}
                              isCancelled={isCancelledRow}
                              auditBadge={
                                po ? (
                                  <FieldAuditTriangleBadge
                                    logs={collectPoRowAuditLogs(po, paymentRequests)}
                                    users={users}
                                    titleHint="Lịch sử điều chỉnh"
                                    testId={`po-row-audit-pin-${row.id}`}
                                  />
                                ) : undefined
                              }
                            />
                          </div>
                          <div className={`text-xs mt-0.5 line-clamp-1 ${isCancelledRow ? 'text-slate-400 line-through' : 'text-slate-600'}`}>
                            {row.scopeText}
                          </div>
                          {isCancelledRow && row.cancelMeta && (
                            <div
                              data-testid={`row-cancel-trace-${row.id}`}
                              className="mt-1.5 rounded-md border border-rose-200 bg-rose-50/80 px-2 py-1 text-[11px] text-rose-900"
                            >
                              <strong>Người hủy:</strong> {row.cancelMeta.byName}
                              {' · '}
                              <strong>Ngày hủy:</strong> {formatCancelDateShort(row.cancelMeta.at)}
                              {' · '}
                              <strong>Lý do:</strong> {row.cancelMeta.reason}
                            </div>
                          )}
                        </td>

                        {/* Col 2: Tình trạng Đặt hàng ([PO] -> [HĐ] -> [ĐNTT]) + Nút thao tác góc phải */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {isCancelledRow ? (
                                <div className="text-xs font-semibold text-rose-800">
                                  Đã hủy bỏ · Không tính vào ngân sách / cảnh báo
                                </div>
                              ) : po ? (
                                <ThreeStepPoProgress
                                  po={po}
                                  paymentRequests={paymentRequests}
                                  forceFullPaid={row.isPaid}
                                  stampTestId={`po-paid-stamp-${row.id}`}
                                />
                              ) : (
                                <div className="space-y-1">
                                  {!row.isPaid && (
                                    <div className="text-xs font-semibold text-slate-800">
                                      {row.purchasingStep.statusText}
                                    </div>
                                  )}
                                  {renderChecklistSteps(row)}
                                  {row.isPaid ? (
                                    <PaymentStatusStamp
                                      mode="PAID_FULL"
                                      paidDate={
                                        row.expense?.accountantCompletedAt ||
                                        row.expense?.directorDnttApprovedAt ||
                                        row.expense?.date
                                      }
                                      testId={`po-paid-stamp-${row.id}`}
                                    />
                                  ) : row.paidAmount > 0 && row.paidAmount < row.totalAmount ? (
                                    <PaymentStatusStamp
                                      mode="PARTIAL"
                                      paidDate={row.expense?.date}
                                      testId={`po-partial-stamp-${row.id}`}
                                    />
                                  ) : (
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      {row.accountantStep.statusText}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* 1 nút hành động chính của đúng vai trò + 1 menu ⋯ gom các thao tác phụ */}
                            {(() => {
                              const rowPrimaryCta = resolveRowPrimaryAction(row);
                              const overflowItems: RowActionItem[] = [];
                              if (canAdjustThisRow && po) {
                                overflowItems.push({
                                  id: 'adjust',
                                  label: needsUnder5mTncnFix
                                    ? 'Điều chỉnh TNCN 0%'
                                    : 'Điều chỉnh',
                                  icon: <Pencil className="w-3.5 h-3.5" />,
                                  tone: needsUnder5mTncnFix ? 'warning' : 'default',
                                  onClick: () => setAdjustingPoId(po.id),
                                });
                              }
                              if (
                                !isCancelledRow &&
                                dupVendorPoCount >= 2 &&
                                po &&
                                (onDirectCancelDuplicatePo ||
                                  onMergeDuplicatePoAsInlineAddendum ||
                                  onMarkDuplicatePosIndependent) &&
                                canResolveDuplicatePo(currentUser, po, project, users)
                              ) {
                                overflowItems.push({
                                  id: 'resolve-dup',
                                  label: 'Xử lý trùng PO',
                                  tone: 'warning',
                                  onClick: () => setResolvingDuplicatePoId(po.id),
                                });
                              }
                              if (canRequestAuditThisRow && po) {
                                overflowItems.push({
                                  id: 'request-audit',
                                  label: po.needsPurchasingAudit
                                    ? 'Cập nhật kiểm tra trùng'
                                    : 'Yêu cầu kiểm tra trùng',
                                  tone: po.needsPurchasingAudit ? 'warning' : 'default',
                                  onClick: () => setAuditRequestPoId(po.id),
                                });
                              }
                              if (canCancelThisRow) {
                                overflowItems.push({
                                  id: 'cancel',
                                  label: 'Hủy bỏ',
                                  icon: <Ban className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => {
                                    if (po) {
                                      setCancelTarget({
                                        kind: 'PO',
                                        id: po.id,
                                        title: `${po.poNumber} — ${po.partnerName}`,
                                        subtitle: po.workScope,
                                        amount: row.totalAmount,
                                      });
                                    } else if (prop) {
                                      setCancelTarget({
                                        kind: 'PROPOSAL',
                                        id: prop.id,
                                        title: prop.partnerName,
                                        subtitle: prop.workScope,
                                        amount: row.totalAmount,
                                      });
                                    } else if (ctr) {
                                      setCancelTarget({
                                        kind: 'CONTRACTOR',
                                        id: ctr.id,
                                        title: ctr.name,
                                        subtitle: ctr.trade || row.scopeText,
                                        amount: row.totalAmount,
                                      });
                                    }
                                  },
                                });
                              }
                              if (canSuperAdminDeleteDupThisRow && po) {
                                overflowItems.push({
                                  id: 'delete-dup',
                                  label: 'Xóa dòng trùng',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => setConfirmDeleteDupPoId(po.id),
                                });
                              }
                              if (canHardDeleteThisRow && hardDeleteKey) {
                                overflowItems.push({
                                  id: 'hard-delete',
                                  label: isCancelledRow ? 'Xóa hẳn dòng đã hủy' : 'Xóa hẳn',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => setConfirmHardDeleteKey(hardDeleteKey),
                                });
                              }

                              if (
                                !rowPrimaryCta &&
                                overflowItems.length === 0 &&
                                confirmDeleteDupPoId !== po?.id &&
                                confirmHardDeleteKey !== hardDeleteKey
                              ) {
                                return null;
                              }

                              return (
                                <div
                                  className="shrink-0 flex items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {po && confirmDeleteDupPoId === po.id ? (
                                    <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDupPoId(null)}
                                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                      >
                                        Thôi
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`confirm-delete-dup-po-btn-${row.id}`}
                                        onClick={async () => {
                                          if (!onSuperAdminDeleteDuplicatePo) return;
                                          const res = await onSuperAdminDeleteDuplicatePo(
                                            project.id,
                                            po.id,
                                            'Giám đốc xóa dòng PO trùng lặp'
                                          );
                                          setConfirmDeleteDupPoId(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text:
                                                res.error || 'Không thể xóa dòng trùng này.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã xóa dòng trùng ${po.poNumber} (${po.partnerName}) và cập nhật tổng chi phí KT-02.`,
                                            });
                                          }
                                        }}
                                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Xác nhận xóa
                                      </button>
                                    </div>
                                  ) : hardDeleteKey && confirmHardDeleteKey === hardDeleteKey ? (
                                    <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmHardDeleteKey(null)}
                                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                      >
                                        Thôi
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`confirm-hard-delete-cancelled-${row.id}`}
                                        onClick={async () => {
                                          if (!onHardDeleteCancelledItem) return;
                                          const kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR' = po
                                            ? 'PO'
                                            : prop
                                            ? 'PROPOSAL'
                                            : 'CONTRACTOR';
                                          const id = po ? po.id : prop ? prop.id : ctr!.id;
                                          const res = await onHardDeleteCancelledItem(
                                            project.id,
                                            kind,
                                            id
                                          );
                                          setConfirmHardDeleteKey(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text: res.error || 'Không thể xóa hẳn mục này.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã xóa hẳn "${row.partnerName}" khỏi hệ thống.`,
                                            });
                                          }
                                        }}
                                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Xóa hẳn
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      {rowPrimaryCta && (
                                        <button
                                          type="button"
                                          data-testid={`po-row-primary-cta-${row.id}`}
                                          onClick={rowPrimaryCta.onClick}
                                          className={`relative inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer ${renderPrimaryButtonClass(
                                            rowPrimaryCta.tone
                                          )}`}
                                        >
                                          {rowPrimaryCta.label}
                                          {isMyActionRow && (
                                            <span
                                              aria-hidden="true"
                                              className="ml-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white shrink-0"
                                            />
                                          )}
                                        </button>
                                      )}
                                      <RowActionMenu
                                        items={overflowItems}
                                        testId={`po-row-menu-${row.id}`}
                                      />
                                    </>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Direct-Click Card View */}
            <div className="lg:hidden divide-y divide-slate-200">
              {filteredRows.map((row) => {
                const po = row.kind === 'PO' ? row.po : undefined;
                const prop = row.kind === 'FIELD_PROPOSAL' ? row.proposal : undefined;
                const ctr = row.kind === 'UNLINKED_CONTRACTOR' ? row.contractor : undefined;
                const primaryAction = !po ? resolveRowPrimaryAction(row) : null;
                const rowPrimaryCta = !row.isCancelled ? resolveRowPrimaryAction(row) : null;
                const isDraftProposal =
                  po?.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
                  po.status === 'DRAFT';
                const isNeedsInfo = isPoNeedsSupplement(po);
                const missingCount = getPoMissingFields(po).length;
                const isReadyForPo =
                  isPoSupplementedReadyForPo(po) && po?.status === 'DRAFT';
                const isPrStageRow = Boolean(
                  po && po.status !== 'CANCELLED' && isPurchaseOrderInPrStage(po, paymentRequests)
                );
                const isIssuedDraftPo = Boolean(
                  po &&
                    !isPrStageRow &&
                    po.status === 'DRAFT' &&
                    !po.directorApproval &&
                    !isPoSubmittedForApproval(po)
                );
                const isPropWaitingPm = Boolean(
                  prop &&
                    (prop.status === 'PENDING_PM_APPROVAL' ||
                      prop.status === 'PENDING_PM_ADVANCE_APPROVAL')
                );
                const isPropPmRevision = prop?.status === 'PM_REVISION_REQUESTED';
                const isPropNeedsSupp = prop?.status === 'NEEDS_SUPPLEMENT';
                const isPropApprovedWaitingPo = prop?.status === 'PENDING_PURCHASING';

                const handleCardClick = () => {
                  if (po) {
                    openEditPo(po);
                    return;
                  }
                  if (prop) {
                    setViewingProposalId(prop.id);
                    return;
                  }
                  if (ctr && ctr.status === 'Đã hủy bỏ') {
                    return;
                  }
                  if (row.kind === 'OTHER_EXPENSE' && row.expense) {
                    setActiveOtherExpenseId(row.expense.id);
                    return;
                  }
                  primaryAction?.onClick();
                };

                const isCancelledRow = Boolean(row.isCancelled);
                const canCancelThisRow = Boolean(
                  !isCancelledRow &&
                    ((po &&
                      onCancelPurchaseOrder &&
                      canCancelProposalOrPo(currentUser, project, {
                        kind: 'PO',
                        po,
                        paidAmount: row.paidAmount,
                      })) ||
                      (prop &&
                        onCancelFieldProposal &&
                        canCancelProposalOrPo(currentUser, project, {
                          kind: 'PROPOSAL',
                          proposal: prop,
                        })) ||
                      (ctr &&
                        onCancelContractor &&
                        canCancelProposalOrPo(currentUser, project, {
                          kind: 'CONTRACTOR',
                          contractor: ctr,
                        })))
                );
                const canAdjustThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onAdjustPurchaseOrder &&
                    canAdjustExistingPo(currentUser, po)
                );
                const needsUnder5mTncnFix = Boolean(
                  canAdjustThisRow && po && isLaborPoEligibleForUnder5mTncnRelief(po)
                );
                const canHardDeleteThisRow = Boolean(
                  onHardDeleteCancelledItem &&
                    ((isCancelledRow &&
                      po &&
                      canHardDeleteCancelledRecord(currentUser, 'CANCELLED')) ||
                      (ctr &&
                        canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                          kind: 'CONTRACTOR',
                          contractor: ctr,
                        })) ||
                      (prop &&
                        canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                          kind: 'PROPOSAL',
                          proposal: prop,
                        })))
                );
                const hardDeleteKey = po
                  ? `PO:${po.id}`
                  : prop
                  ? `PROPOSAL:${prop.id}`
                  : ctr
                  ? `CONTRACTOR:${ctr.id}`
                  : '';
                const dupVendorPoCount =
                  po && !isCancelledRow
                    ? duplicatePoStats.getDuplicateCountForPo(po)
                    : 0;
                const canRequestAuditThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onRequestPurchasingAudit &&
                    canRequestPurchasingAudit(currentUser, po)
                );
                const canSuperAdminDeleteDupThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onSuperAdminDeleteDuplicatePo &&
                    canSuperAdminDeleteDuplicatePaidPo(currentUser, po, row.isPaid)
                );

                const myReasons = getRowMyActionReasons(row);
                const isMyActionRow = !isCancelledRow && myReasons.length > 0;

                return (
                  <div
                    key={row.id}
                    id={`${row.domId}-mobile`}
                    onClick={handleCardClick}
                    className={`p-3.5 space-y-2 text-xs cursor-pointer transition-colors ${
                      isCancelledRow
                        ? 'bg-slate-50 opacity-70'
                        : isMyActionRow
                        ? 'bg-rose-50/40 active:bg-rose-50/70'
                        : 'bg-white active:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-bold text-sm ${
                              isCancelledRow
                                ? 'text-slate-500 line-through'
                                : 'text-slate-900 hover:text-blue-600 hover:underline'
                            }`}
                          >
                            {row.partnerName}
                          </span>
                          {isMyActionRow && (
                            <span
                              title={myReasons.join(' • ')}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                            >
                              🔴 Việc của bạn: {myReasons[0]}
                              {myReasons.length > 1 ? ` (+${myReasons.length - 1})` : ''}
                            </span>
                          )}
                          {isCancelledRow && (
                            <span className="rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-800">
                              ĐÃ HỦY BỎ
                            </span>
                          )}
                          {!isCancelledRow && isPropWaitingPm && (
                            <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Chờ PM phê duyệt
                            </span>
                          )}
                          {!isCancelledRow && isPropPmRevision && (
                            <span className="rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                              ↩ PM yêu cầu sửa lại
                            </span>
                          )}
                          {!isCancelledRow && isPropNeedsSupp && (
                            <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              ⚠️ Yêu cầu bổ sung ({(prop?.missingFields ?? []).length || 1} mục)
                            </span>
                          )}
                          {!isCancelledRow && isPropApprovedWaitingPo && (
                            <span className="rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                              PM đã duyệt — Chờ lập PO
                            </span>
                          )}
                          {!isCancelledRow && isNeedsInfo && (
                            <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              ⚠️ Purchasing yêu cầu bổ sung ({missingCount} mục)
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isPrStageRow && isReadyForPo && (
                            <span className="rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                              PR · Đã bổ sung — Chờ ⚡ Tạo PO
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isPrStageRow && !isReadyForPo && (
                            <span className="rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                              {isDraftProposal ? 'PR · Phiếu Yêu Cầu mới' : 'PR · Chờ ⚡ Tạo PO'}
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isIssuedDraftPo && (
                            <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              PO · Chờ Checklist 3 bước
                            </span>
                          )}
                          {!isCancelledRow && dupVendorPoCount >= 2 && (
                            <>
                              <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950">
                                ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                              </span>
                              {po &&
                                (onDirectCancelDuplicatePo ||
                                  onMergeDuplicatePoAsInlineAddendum ||
                                  onMarkDuplicatePosIndependent) &&
                                canResolveDuplicatePo(currentUser, po, project, users) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setResolvingDuplicatePoId(po.id);
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white cursor-pointer"
                                  >
                                    🛠️ Xử lý trùng
                                  </button>
                                )}
                            </>
                          )}
                          {!isCancelledRow &&
                            po &&
                            (po.inlineAddendums?.filter((a) => a.status === 'APPROVED')
                              .length ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditPo(po, 'ADDENDUMS');
                                }}
                                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer"
                              >
                                +
                                {
                                  po.inlineAddendums!.filter(
                                    (a) => a.status === 'APPROVED'
                                  ).length
                                }{' '}
                                Phụ lục / PS
                              </button>
                            )}
                          {!isCancelledRow && po?.needsPurchasingAudit && (
                            <span className="rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                              🔍 Cần Purchasing kiểm tra
                            </span>
                          )}
                          {!isCancelledRow &&
                            po &&
                            !po.needsPurchasingAudit &&
                            po.auditStatus === 'VERIFIED_VALID' && (
                              <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                ✓ Đã kiểm tra hợp lệ
                              </span>
                            )}
                        </div>
                        <div className={`text-[11px] text-slate-500 mt-0.5 ${isCancelledRow ? 'line-through' : ''}`}>
                          {row.categoryLabel} · {row.codeLine}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50/70 border border-slate-200/80 p-2.5">
                      <CardMoneySummary
                        primaryLabel={
                          row.kind === 'PO'
                            ? 'Giá trị PO'
                            : row.kind === 'OTHER_EXPENSE'
                            ? 'Giá trị Đề nghị thanh toán'
                            : 'Giá trị dự kiến'
                        }
                        totalAmount={row.totalAmount}
                        paidAmount={row.paidAmount}
                        remainingAmount={Math.max(0, row.totalAmount - row.paidAmount)}
                        isDue={row.pendingPayAmount > 0}
                        isCancelled={isCancelledRow}
                        auditBadge={
                          po ? (
                            <FieldAuditTriangleBadge
                              logs={collectPoRowAuditLogs(po, paymentRequests)}
                              users={users}
                              titleHint="Lịch sử điều chỉnh"
                              testId={`po-mobile-audit-pin-${row.id}`}
                            />
                          ) : undefined
                        }
                      />
                    </div>

                    {isCancelledRow && row.cancelMeta ? (
                      <div className="rounded-md border border-rose-200 bg-rose-50/80 px-2.5 py-1.5 text-[11px] text-rose-900">
                        <strong>Người hủy:</strong> {row.cancelMeta.byName} ·{' '}
                        <strong>Ngày:</strong> {formatCancelDateShort(row.cancelMeta.at)} ·{' '}
                        <strong>Lý do:</strong> {row.cancelMeta.reason}
                      </div>
                    ) : po ? (
                      <ThreeStepPoProgress
                        po={po}
                        paymentRequests={paymentRequests}
                        forceFullPaid={row.isPaid}
                        stampTestId={`po-mobile-paid-stamp-${row.id}`}
                      />
                    ) : row.isPaid ? (
                      <PaymentStatusStamp
                        mode="PAID_FULL"
                        paidDate={
                          row.expense?.accountantCompletedAt ||
                          row.expense?.directorDnttApprovedAt ||
                          row.expense?.date
                        }
                        testId={`po-mobile-paid-stamp-${row.id}`}
                      />
                    ) : row.paidAmount > 0 && row.paidAmount < row.totalAmount ? (
                      <PaymentStatusStamp
                        mode="PARTIAL"
                        paidDate={row.expense?.date}
                        testId={`po-mobile-partial-stamp-${row.id}`}
                      />
                    ) : (
                      <div className="text-xs font-semibold text-slate-700">
                        {row.purchasingStep.statusText}
                      </div>
                    )}

                    {(rowPrimaryCta ||
                      canAdjustThisRow ||
                      canRequestAuditThisRow ||
                      canSuperAdminDeleteDupThisRow ||
                      canCancelThisRow ||
                      canHardDeleteThisRow) && (
                      <div
                        className="flex flex-wrap items-center justify-end gap-1.5 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {rowPrimaryCta && (
                          <button
                            type="button"
                            data-testid={`po-mobile-primary-cta-${row.id}`}
                            onClick={rowPrimaryCta.onClick}
                            className={`relative inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${renderPrimaryButtonClass(
                              rowPrimaryCta.tone
                            )}`}
                          >
                            {rowPrimaryCta.label}
                            {isMyActionRow && (
                              <span
                                aria-hidden="true"
                                className="ml-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white shrink-0"
                              />
                            )}
                          </button>
                        )}
                        {canAdjustThisRow && po && (
                          <button
                            type="button"
                            onClick={() => setAdjustingPoId(po.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              needsUnder5mTncnFix
                                ? 'border-amber-400 bg-amber-100 text-amber-950'
                                : 'border-slate-300 bg-white text-slate-700'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{needsUnder5mTncnFix ? 'Điều chỉnh TNCN 0%' : 'Điều chỉnh'}</span>
                          </button>
                        )}
                        {canSuperAdminDeleteDupThisRow && po && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!onSuperAdminDeleteDuplicatePo) return;
                              const res = await onSuperAdminDeleteDuplicatePo(
                                project.id,
                                po.id,
                                'Giám đốc xóa dòng PO trùng lặp'
                              );
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text: res.error || 'Không thể xóa dòng trùng này.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: `Đã xóa dòng trùng ${po.poNumber} (${po.partnerName}).`,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-[11px] font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>🗑️ Xóa dòng trùng</span>
                          </button>
                        )}
                        {canRequestAuditThisRow && po && (
                          <button
                            type="button"
                            onClick={() => setAuditRequestPoId(po.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              po.needsPurchasingAudit
                                ? 'border-rose-400 bg-rose-100 text-rose-900'
                                : dupVendorPoCount >= 2
                                ? 'border-orange-400 bg-orange-100 text-orange-950'
                                : 'border-slate-300 bg-white text-slate-700'
                            }`}
                          >
                            <span>
                              {po.needsPurchasingAudit
                                ? '🔍 Đang chờ Pur kiểm tra'
                                : '🔍 Yêu cầu Purchasing kiểm tra'}
                            </span>
                          </button>
                        )}
                        {canCancelThisRow && (
                          <button
                            type="button"
                            onClick={() => {
                              if (po) {
                                setCancelTarget({
                                  kind: 'PO',
                                  id: po.id,
                                  title: `${po.poNumber} — ${po.partnerName}`,
                                  subtitle: po.workScope,
                                  amount: row.totalAmount,
                                });
                              } else if (prop) {
                                setCancelTarget({
                                  kind: 'PROPOSAL',
                                  id: prop.id,
                                  title: prop.partnerName,
                                  subtitle: prop.workScope,
                                  amount: row.totalAmount,
                                });
                              } else if (ctr) {
                                setCancelTarget({
                                  kind: 'CONTRACTOR',
                                  id: ctr.id,
                                  title: ctr.name,
                                  subtitle: ctr.trade || row.scopeText,
                                  amount: row.totalAmount,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-[11px] font-bold cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            <span>✕ Hủy bỏ</span>
                          </button>
                        )}
                        {canHardDeleteThisRow && hardDeleteKey && (
                          confirmHardDeleteKey === hardDeleteKey ? (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-400 bg-rose-50 px-2 py-1">
                              <button
                                type="button"
                                onClick={() => setConfirmHardDeleteKey(null)}
                                className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold text-slate-700 cursor-pointer"
                              >
                                Thôi
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!onHardDeleteCancelledItem) return;
                                  const kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR' = po
                                    ? 'PO'
                                    : prop
                                    ? 'PROPOSAL'
                                    : 'CONTRACTOR';
                                  const id = po ? po.id : prop ? prop.id : ctr!.id;
                                  const res = await onHardDeleteCancelledItem(project.id, kind, id);
                                  setConfirmHardDeleteKey(null);
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text: res.error || 'Không thể xóa hẳn mục này.',
                                    });
                                  } else {
                                    setFeedback({
                                      type: 'ok',
                                      text: `Đã xóa hẳn "${row.partnerName}" khỏi hệ thống.`,
                                    });
                                  }
                                }}
                                className="px-2 py-0.5 rounded bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Xác nhận xóa hẳn
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmHardDeleteKey(hardDeleteKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-700 text-[11px] font-bold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{isCancelledRow ? 'Xóa hẳn dòng đã hủy' : 'Xóa hẳn'}</span>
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
        </div>
      )}

      {/* CỬA SỔ HỒ SƠ 3-TRONG-1 DUY NHẤT: ① ĐƠN ĐẶT HÀNG (PO) | ② HỢP ĐỒNG | ③ PHIẾU ĐNTT */}
      {workspaceOpen && (
        <UnifiedPoWorkspaceModal
          key={workspaceSessionId}
          project={project}
          currentUser={currentUser}
          users={users}
          partnerDirectory={partnerDirectory}
          companyLogoUrl={companyLogoUrl}
          editingPo={workspacePo}
          prefillContractor={prefillContractor}
          prefillFieldProposal={prefillFieldProposal}
          restrictedPartnerTypes={
            isSupervisor ? ['LABOR', 'SUPPLIER'] : undefined
          }
          initialTab={workspaceInitialTab}
          initialInstallmentId={workspaceInstallmentId}
          canManage={canStrictEditOrDeletePo}
          canEditDntt={
            canEditDntt &&
            (canStrictEditOrDeletePo ||
              currentUser.role === 'ACCOUNTANT' ||
              currentUser.role === 'SUPER_ADMIN' ||
              currentUser.role === 'PURCHASING')
          }
          canConfirmPaid={canConfirmPaid}
          isAccountant={isAccountant}
          canDelete={Boolean(
            workspacePo &&
              !workspacePo.directorApproval &&
              !paymentRequests.some(
                (r) => r.poId === workspacePo.id && Boolean(r.directorApproval)
              ) &&
              canEditOrDeletePoContract(
                currentUser,
                workspacePo.installments.some((i) => i.isPaid) ||
                  paymentRequests.some(
                    (r) => r.poId === workspacePo.id && r.status === 'PAID'
                  ),
                project,
                users
              )
          )}
          onClose={closeUnifiedWorkspace}
          onCreateNewPo={canDirectAddendum ? () => openCreateNew() : undefined}
          onCreateAddendumPo={
            canDirectAddendum
              ? (basePo) => {
                  const linkedC = (project.contractors ?? []).find(
                    (c) => c.id === basePo.linkedContractorId
                  );
                  openCreateNew(linkedC);
                }
              : undefined
          }
          onProposeAddendumPo={
            canInitiateProposal &&
            currentUser.role !== 'SITE_SUPERVISOR' &&
            onUpsertPurchaseOrder
              ? (basePo) => {
                  setProposalBasePo(basePo);
                  setSmartProposalOpen(true);
                }
              : undefined
          }
          onSelectPo={(targetPo, tab) => openEditPo(targetPo, tab)}
          onOpenSupplementModal={
            onSubmitPoSupplement
              ? (targetPo) => setSupplementingPoId(targetPo.id)
              : undefined
          }
          onSubmitSupplement={
            onSubmitPoSupplement
              ? (poId, patch) => onSubmitPoSupplement(project.id, poId, patch)
              : undefined
          }
          onSavePo={async (payload) => {
            if (!onUpsertPurchaseOrder) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
            }
            const res = await onUpsertPurchaseOrder(project.id, payload);
            if (res.ok && res.purchaseOrder) {
              setWorkspacePoId(res.purchaseOrder.id);
              setPrefillContractor(null);
              setPrefillFieldProposal(null);
            }
            return res;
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
          onDeletePo={onDeletePurchaseOrder ? (poId) => handleDeletePo(poId) : undefined}
          onRequestPurchasingAudit={
            onRequestPurchasingAudit
              ? (po) => setAuditRequestPoId(po.id)
              : undefined
          }
          onConfirmPoAuditValid={
            onConfirmPoAuditValid
              ? async (poId, note) => {
                  const res = await onConfirmPoAuditValid(project.id, poId, note);
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: 'Đã xác nhận PO hợp lệ (không trùng) và gửi thông báo phản hồi cho Quản lý.',
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCancelDuplicatePoAudit={
            onCancelDuplicatePoAudit
              ? async (poId, reason) => {
                  const res = await onCancelDuplicatePoAudit(project.id, poId, reason);
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: 'Đã hủy bỏ PO trùng lặp, tự động trừ khỏi tổng chi phí KT-02 và thông báo cho Quản lý.',
                    });
                    closeUnifiedWorkspace();
                  }
                  return res;
                }
              : undefined
          }
          onCancelPo={
            onCancelPurchaseOrder
              ? (po) =>
                  setCancelTarget({
                    kind: 'PO',
                    id: po.id,
                    title: `${po.poNumber} — ${po.partnerName}`,
                    subtitle: po.workScope,
                    amount: computePoFinancials(po).totalAmount,
                  })
              : undefined
          }
          onCancelContractor={
            onCancelContractor
              ? (ctr) =>
                  setCancelTarget({
                    kind: 'CONTRACTOR',
                    id: ctr.id,
                    title: ctr.name,
                    subtitle: ctr.trade,
                    amount: ctr.quotedAmount,
                  })
              : undefined
          }
          onHardDeleteContractor={
            onHardDeleteCancelledItem
              ? async (ctr) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'CONTRACTOR',
                    ctr.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn mục dự kiến "${ctr.name}" khỏi hệ thống.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCancelProposal={
            onCancelFieldProposal
              ? (prop) =>
                  setCancelTarget({
                    kind: 'PROPOSAL',
                    id: prop.id,
                    title: prop.partnerName,
                    subtitle: prop.workScope,
                    amount: prop.amount,
                  })
              : undefined
          }
          onHardDeleteProposal={
            onHardDeleteCancelledItem
              ? async (prop) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'PROPOSAL',
                    prop.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn đề xuất "${prop.partnerName}" khỏi hệ thống.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onAdjustPo={
            onAdjustPurchaseOrder
              ? (po) => setAdjustingPoId(po.id)
              : undefined
          }
          onMarkInstallmentPaid={
            onMarkPoInstallmentPaid
              ? (poId, instId, paidDate, voucherNo) =>
                  onMarkPoInstallmentPaid(
                    project.id,
                    poId,
                    instId,
                    paidDate,
                    voucherNo
                  )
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
          onUpsertInlineAddendum={
            onUpsertInlineAddendum
              ? (rootPoId, payload) =>
                  onUpsertInlineAddendum(project.id, rootPoId, payload)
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
              ? (reqId) =>
                  onAccountantApprovePaymentRequestPrint(project.id, reqId)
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
      )}

      {/* MODAL: Other Expense / Reimbursement Doc Check & ĐNTT */}
      {activeOtherExpense && (
        <OtherExpenseDnttModal
          project={project}
          allProjects={allProjects ?? [project]}
          expense={activeOtherExpense}
          currentUser={currentUser}
          users={users ?? [currentUser]}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setActiveOtherExpenseId(null)}
          onSaveDntt={async (pid, eid, dntt, unc) => {
            if (!onSaveOtherExpenseDntt) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu ĐNTT chi phí ngoài.' };
            }
            return onSaveOtherExpenseDntt(pid, eid, dntt, unc);
          }}
          onTh3CheckDocs={onAccountantCheckTh3Docs}
          onDirectorReviewTh3Dntt={onDirectorReviewTh3Dntt}
          onFinalizeOtherExpense={onFinalizeOtherExpense}
        />
      )}

      {/* MODAL: Field PO Proposal Detail Viewer (Mở cho TẤT CẢ các vai trò) */}
      {viewingProposal && (
        <FieldPoProposalDetailModal
          project={project}
          proposal={viewingProposal}
          currentUser={currentUser}
          users={users}
          linkedPo={
            viewingProposal.linkedPoId
              ? pos.find((p) => p.id === viewingProposal.linkedPoId) ?? null
              : pos.find((p) => p.linkedFieldProposalId === viewingProposal.id) ?? null
          }
          onClose={() => setViewingProposalId(null)}
          onPmReview={
            onReviewFieldPoProposalByPm
              ? async (proposalId, decision, note) => {
                  const res = await onReviewFieldPoProposalByPm(
                    project.id,
                    proposalId,
                    decision,
                    note
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text:
                        decision === 'REQUEST_REVISION'
                          ? `Đã gửi yêu cầu chỉnh sửa đề xuất "${viewingProposal.partnerName}" về Giám sát.`
                          : `Đã phê duyệt đề xuất "${viewingProposal.partnerName}" và chuyển sang ${
                              accountantDelegationInfo.isDelegated
                                ? 'Kế toán (Kiêm PO)'
                                : 'Purchasing'
                            }.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onRequestSupplement={
            onRequestFieldPoProposalSupplement
              ? async (proposalId, missingFields, note) => {
                  const res = await onRequestFieldPoProposalSupplement(
                    project.id,
                    proposalId,
                    missingFields,
                    note
                  );
                  if (res.ok) {
                    const creatorUser = (users ?? []).find(
                      (u) => u.id === viewingProposal.createdById
                    );
                    const creatorIsSup =
                      creatorUser?.role === 'SITE_SUPERVISOR' ||
                      (!creatorUser && viewingProposal.createdById !== project.leadPmId);
                    setFeedback({
                      type: 'ok',
                      text: creatorIsSup
                        ? `Đã gửi yêu cầu BỔ SUNG thông tin cho "${viewingProposal.partnerName}" về Giám sát & PM.`
                        : `Đã gửi yêu cầu BỔ SUNG thông tin cho "${viewingProposal.partnerName}" về PM phụ trách.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCreatePoFromProposal={
            canStrictEditOrDeletePo
              ? (prop) => openCreateFromProposal(prop)
              : undefined
          }
          onEditAndResubmit={
            onResubmitFieldPoProposal
              ? (prop) => setEditingProposalId(prop.id)
              : undefined
          }
          onOpenLinkedPo={(linked) => openEditPo(linked)}
          onCancelProposal={
            onCancelFieldProposal
              ? (prop) =>
                  setCancelTarget({
                    kind: 'PROPOSAL',
                    id: prop.id,
                    title: prop.partnerName,
                    subtitle: prop.workScope,
                    amount: prop.amount,
                  })
              : undefined
          }
          onHardDeleteProposal={
            onHardDeleteCancelledItem
              ? async (prop) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'PROPOSAL',
                    prop.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn đề xuất "${prop.partnerName}" khỏi hệ thống.`,
                    });
                    if (viewingProposalId === prop.id) {
                      setViewingProposalId(null);
                    }
                  }
                  return res;
                }
              : undefined
          }
        />
      )}

      {/* MODAL: Field PO Proposal Create / Edit & Resubmit */}
      {(fieldProposalModalOpen || Boolean(editingProposal)) &&
        (editingProposal ? Boolean(onResubmitFieldPoProposal) : Boolean(onCreateFieldPoProposal)) && (
          <FieldPoProposalModal
            key={editingProposal ? `edit-${editingProposal.id}` : 'create-field-proposal'}
            project={project}
            currentUser={currentUser}
            partnerDirectory={partnerDirectory}
            editingProposal={editingProposal}
            onClose={() => {
              setFieldProposalModalOpen(false);
              setEditingProposalId(null);
            }}
            onSubmit={async (payload) => {
              if (editingProposal && onResubmitFieldPoProposal) {
                const res = await onResubmitFieldPoProposal(
                  project.id,
                  editingProposal.id,
                  payload
                );
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text:
                      editingProposal.status === 'NEEDS_SUPPLEMENT'
                        ? `Đã cập nhật bổ sung "${payload.partnerName}" và gửi lại ${
                            accountantDelegationInfo.isDelegated
                              ? 'Kế toán (Kiêm PO)'
                              : 'Purchasing'
                          }.`
                        : `Đã chỉnh sửa đề xuất "${payload.partnerName}" và gửi lại PM phê duyệt.`,
                  });
                }
                return res;
              }
              if (!onCreateFieldPoProposal) {
                return { ok: false, error: 'Chưa kết nối thao tác gửi đề xuất.' };
              }
              const res = await onCreateFieldPoProposal(project.id, payload);
              if (res.ok) {
                const isPmDirect =
                  currentUser.role === 'PM' ||
                  currentUser.role === 'PROJECT_DIRECTOR' ||
                  currentUser.role === 'SUPER_ADMIN';
                setFeedback({
                  type: 'ok',
                  text: isPmDirect
                    ? `Đã tự động duyệt kỹ thuật đề xuất "${payload.partnerName}" & chuyển thẳng sang ${
                        accountantDelegationInfo.isDelegated
                          ? 'Kế toán (Kiêm PO)'
                          : 'Purchasing'
                      }.`
                    : 'Đã gửi đề xuất Tổ thợ / Vật tư ngoài chờ PM phụ trách phê duyệt.',
                });
              }
              return res;
            }}
          />
        )}

      {/* MODAL: Quick Other Expense / Reimbursement */}
      {otherExpenseModalOpen && onCreateThreeFlowExpense && (
        <QuickOtherExpenseModal
          project={project}
          currentUser={currentUser}
          onClose={() => setOtherExpenseModalOpen(false)}
          onSubmit={async (payload) => {
            const res = await onCreateThreeFlowExpense(project.id, payload);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: 'Đã gửi đề xuất Chi phí ngoài / Hoàn ứng thành công.',
              });
              if (roleGroup !== 'ACCOUNTANT') {
                setActiveFilter('OTHER_EXPENSE');
              }
            }
            return res;
          }}
        />
      )}

      {/* MODAL: Reject Field PO Proposal */}
      {rejectingProposal && onRejectFieldPoProposal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Từ chối đề xuất công trường"
          className="fixed inset-0 z-[85] bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">
                Từ chối đề xuất: {rejectingProposal.partnerName}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Nhập lý do để gửi thông báo lại cho {rejectingProposal.createdByName}.
              </p>
            </div>
            <div className="p-5">
              <textarea
                rows={3}
                value={rejectProposalReason}
                onChange={(e) => setRejectProposalReason(e.target.value)}
                placeholder="Nhập lý do từ chối..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-500 focus:outline-none"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingProposal(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await onRejectFieldPoProposal(
                    project.id,
                    rejectingProposal.id,
                    rejectProposalReason
                  );
                  if (!res.ok) {
                    setFeedback({
                      type: 'err',
                      text: res.error || 'Không thể từ chối đề xuất.',
                    });
                  } else {
                    setFeedback({
                      type: 'ok',
                      text: `Đã từ chối đề xuất của ${rejectingProposal.partnerName}.`,
                    });
                    setRejectingProposal(null);
                    setRejectProposalReason('');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL: Smart PO Proposal (AI Quotation OCR -> Auto Draft PO) */}
      <SmartPoProposalModal
        isOpen={smartProposalOpen}
        onClose={() => {
          setSmartProposalOpen(false);
          setProposalBasePo(null);
        }}
        project={project}
        currentUser={currentUser}
        directoryPartners={partnerDirectory}
        prefillBasePo={proposalBasePo}
        onSubmitDraftPo={async (payload) => {
          if (!onUpsertPurchaseOrder) {
            setFeedback({
              type: 'err',
              text: 'Chưa kết nối thao tác tạo PO Đề xuất.',
            });
            return false;
          }
          const res = await onUpsertPurchaseOrder(project.id, payload);
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể tạo PO Đề xuất.',
            });
            return false;
          }
          const modeNote = payload.isAddendum
            ? ` (PO Phát sinh · Phụ lục HĐ ${payload.contractNumber}, đã cộng dồn KT-02)`
            : '';
          setFeedback({
            type: 'ok',
            text: `Đã tạo ${res.purchaseOrder?.poNumber ?? payload.poNumber}${modeNote} cho ${payload.partnerName} và chuyển lên Purchasing!`,
          });
          setActiveFilter('ALL');
          return true;
        }}
      />

      {/* MODAL: Purchasing Request Missing Info */}
      <RequestMissingInfoModal
        isOpen={Boolean(requestingMissingInfoPoId)}
        po={
          requestingMissingInfoPoId
            ? pos.find((p) => p.id === requestingMissingInfoPoId) ?? null
            : null
        }
        onClose={() => setRequestingMissingInfoPoId(null)}
        onConfirm={async (fields, note) => {
          if (!requestingMissingInfoPoId || !onRequestPoMissingInfo) return;
          const res = await onRequestPoMissingInfo(
            project.id,
            requestingMissingInfoPoId,
            fields,
            note
          );
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể gửi yêu cầu bổ sung thông tin.',
            });
          } else {
            setFeedback({
              type: 'ok',
              text: 'Đã gửi yêu cầu bổ sung thông tin về cho PM / Giám sát.',
            });
          }
        }}
      />

      {/* MODAL: PM / Supervisor 1-Tap Supplement Missing Info */}
      <SupplementMissingInfoModal
        isOpen={Boolean(supplementingPoId)}
        projectId={project.id}
        po={
          supplementingPoId
            ? pos.find((p) => p.id === supplementingPoId) ?? null
            : null
        }
        onClose={() => setSupplementingPoId(null)}
        onSubmit={async (patch) => {
          if (!supplementingPoId || !onSubmitPoSupplement) return;
          const res = await onSubmitPoSupplement(
            project.id,
            supplementingPoId,
            patch
          );
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể cập nhật thông tin bổ sung.',
            });
          } else {
            setFeedback({
              type: 'ok',
              text: 'Đã cập nhật trực tiếp vào PO Đề xuất và thông báo lại cho Purchasing!',
            });
          }
        }}
      />

      {/* MODAL: Hủy bỏ Đề xuất / PO (Lưu vết minh bạch) */}
      {cancelTarget && (
        <PoCancelModal
          title={cancelTarget.title}
          subtitle={cancelTarget.subtitle}
          amount={cancelTarget.amount}
          kindLabel={
            cancelTarget.kind === 'PO'
              ? 'Đơn đặt hàng (PO)'
              : cancelTarget.kind === 'CONTRACTOR'
              ? 'Mục dự kiến chưa lập PO'
              : 'Đề xuất đặt hàng'
          }
          onClose={() => setCancelTarget(null)}
          onConfirm={async (reason) => {
            if (cancelTarget.kind === 'PO') {
              if (!onCancelPurchaseOrder) {
                return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ PO.' };
              }
              const res = await onCancelPurchaseOrder(project.id, cancelTarget.id, reason);
              if (res.ok) {
                setFeedback({
                  type: 'ok',
                  text: `Đã hủy bỏ ${cancelTarget.title} — Lý do: ${reason}`,
                });
                if (workspacePoId === cancelTarget.id) {
                  closeUnifiedWorkspace();
                }
              }
              return res;
            }
            if (cancelTarget.kind === 'CONTRACTOR') {
              if (!onCancelContractor) {
                return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ mục dự kiến.' };
              }
              const res = await onCancelContractor(project.id, cancelTarget.id, reason);
              if (res.ok) {
                setFeedback({
                  type: 'ok',
                  text: `Đã hủy bỏ mục dự kiến "${cancelTarget.title}" — Lý do: ${reason}`,
                });
                if (prefillContractor?.id === cancelTarget.id) {
                  closeUnifiedWorkspace();
                }
              }
              return res;
            }
            if (!onCancelFieldProposal) {
              return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ đề xuất.' };
            }
            const res = await onCancelFieldProposal(project.id, cancelTarget.id, reason);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: `Đã hủy bỏ đề xuất "${cancelTarget.title}" — Lý do: ${reason}`,
              });
              if (viewingProposalId === cancelTarget.id) {
                setViewingProposalId(null);
              }
              if (prefillFieldProposal?.id === cancelTarget.id) {
                closeUnifiedWorkspace();
              }
            }
            return res;
          }}
        />
      )}

      {/* MODAL: Điều chỉnh PO (Lưu lịch sử Rev.01/02 + Đồng bộ HĐ, ĐNTT, KT-02) */}
      {adjustingPoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === adjustingPoId);
          if (!targetPo || !onAdjustPurchaseOrder) return null;
          return (
            <PoAdjustModal
              po={targetPo}
              onClose={() => setAdjustingPoId(null)}
              onSaveAdjustment={async (payload) => {
                const res = await onAdjustPurchaseOrder(project.id, targetPo.id, payload);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã điều chỉnh ${targetPo.poNumber} (${targetPo.partnerName}), lưu lịch sử Rev.${String(
                      (targetPo.revision || 0) + 1
                    ).padStart(2, '0')} và tự động đồng bộ Hợp đồng / ĐNTT / KT-02.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}

      {/* MODAL: Quản lý yêu cầu Purchasing kiểm tra bất thường / nghi ngờ trùng PO */}
      {auditRequestPoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === auditRequestPoId);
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
      {/* MODAL: Xử lý trùng PO (Hủy bỏ / Gộp thành Phụ lục / Xác nhận 2 PO độc lập) */}
      {resolvingDuplicatePoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === resolvingDuplicatePoId);
          if (!targetPo) return null;
          const siblingPos = duplicatePoStats.getSiblingActivePos(targetPo);
          return (
            <PoDuplicateResolveModal
              project={project}
              targetPo={targetPo}
              siblingPos={siblingPos}
              paymentRequests={paymentRequests}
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
