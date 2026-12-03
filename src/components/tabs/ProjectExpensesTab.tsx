import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  ShoppingCart,
  Trash2,
  Upload,
  Wallet,
  Wrench,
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
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateExpenseAfterTax,
  evaluateBudgetAlerts,
  evaluatePayment70Milestone,
  getEffectiveContractValue,
  getInitialBudgetTotal,
  isExpenseActiveRecord,
  isExpenseApproved,
} from '../../utils/calculations';
import {
  AccountantUpsertKt02Payload,
  canAccountantEditKt02,
  canLeaderApproveKt02,
  computeKt02ProjectTotals,
  computeKt02RowMetrics,
  FieldPaymentRequestPayload,
  getKt02ApproverRoleLabel,
  isKt02EntryActive,
  KT02_CATEGORIES,
  Kt02PipelineState,
  resolveKt02PipelineState,
  syncContractorsToKt02Entries,
} from '../../utils/kt02';
import {
  canCreateOtherExpense,
  canManageOrTransferExpense,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canViewSensitiveFinancials,
} from '../../utils/permissions';
import {
  formatAuditDateTimeVN,
  getTransferableTargetProjects,
} from '../../utils/expenseTransfer';
import {
  ConfirmPaymentRequestPaidPayload,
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
import { evaluateExpensesTabAlerts } from '../../utils/projectAlerts';
import {
  ConfirmWarrantyRecoveryPayload,
  evaluateProjectWarranty,
} from '../../utils/warranty';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';
import { CurrencyInput } from '../CurrencyInput';
import { OtherExpenseDnttModal } from '../OtherExpenseDnttModal';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { SiteAdvanceSettlementPanel } from '../SiteAdvanceSettlementPanel';
import { scrollToAndHighlightDomId, TabAlertBanner } from '../TabAlertBanner';
import { WarrantyExpiryAlertBanner } from '../WarrantyExpiryAlertBanner';
import {
  CreateSiteAdvancePayload,
  DisburseSiteAdvancePayload,
  SubmitSiteAdvanceSettlementPayload,
} from '../../utils/siteSupervisorWorkflow';

interface ProjectExpensesTabProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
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
  onUpsertPaymentRequest?: (
    projectId: string,
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    projectId: string,
    requestId: string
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
}

export const ProjectExpensesTab: React.FC<ProjectExpensesTabProps> = ({
  project,
  allProjects,
  currentUser,
  users = [],
  companyLogoUrl,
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
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onConfirmPaymentRequestPaid,
}) => {
  const isAccountant = canAccountantEditKt02(currentUser);
  const isLeaderApprover = canLeaderApproveKt02(currentUser, project);
  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';
  const isPurchasing = currentUser.role === 'PURCHASING';
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canManagePo = canManagePurchaseOrders(currentUser, project);
  const canEditPoDntt = canManagePaymentRequests(currentUser, project);
  const canAddOtherExp = canCreateOtherExpense(currentUser, project);
  const canSeeSensitive = canViewSensitiveFinancials(currentUser, project);
  const canManageOrTransfer = canManageOrTransferExpense(currentUser, project);

  const [activePoDnttId, setActivePoDnttId] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<Kt02Category | 'ALL'>('ALL');
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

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

  const warrantyEval = useMemo(() => evaluateProjectWarranty(project), [project]);

  // Ensure expected contractors from project creation are always reflected in KT-02 view
  const kt02Entries = useMemo(() => {
    return syncContractorsToKt02Entries(
      project.contractors,
      project.kt02Entries,
      currentUser
    );
  }, [project.contractors, project.kt02Entries, currentUser]);

  const filteredEntries = useMemo(() => {
    if (categoryFilter === 'ALL') return kt02Entries;
    return kt02Entries.filter((e) => e.category === categoryFilter);
  }, [kt02Entries, categoryFilter]);

  const totals = useMemo(
    () => computeKt02ProjectTotals(kt02Entries, project),
    [kt02Entries, project]
  );

  const budgetAlerts = useMemo(() => evaluateBudgetAlerts(project), [project]);
  const payment70 = useMemo(() => evaluatePayment70Milestone(project), [project]);
  const tabAlerts = useMemo(
    () => evaluateExpensesTabAlerts(project, currentUser),
    [project, currentUser]
  );
  const visibleOtherExpenses = useMemo(() => {
    if (!isSupervisor) return project.expenses;
    return project.expenses.filter(
      (e) =>
        ((e.enteredById && e.enteredById === currentUser.id) ||
          e.enteredBy === currentUser.name) &&
        e.category !== 'Chi phí ngoại giao'
    );
  }, [isSupervisor, project.expenses, currentUser.id, currentUser.name]);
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
  const effectiveClientContract = getEffectiveContractValue(project);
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
        const m = computeKt02RowMetrics(entry);
        const amount = entry.isSettled && entry.settledAmount > 0
          ? entry.settledAmount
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

  const toggleExpandRow = (id: string) => {
    setExpandedRowIds((prev) => ({ ...prev, [id]: !prev[id] }));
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
    setOtherExpFormError(null);
    const uploaded: OtherExpenseAttachment[] = [];
    for (const file of Array.from(files)) {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadingOtherExpReceipt(false);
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
    setUploadingOtherExpReceipt(false);
    setOtherExpAttachments((prev) => [...prev, ...uploaded]);
  };

  const handleAddOtherExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtherExpFormError(null);
    if (!otherExpDesc.trim() || otherExpPreTax <= 0) {
      const msg = 'Vui lòng nhập nội dung khoản chi và số tiền trước thuế > 0.';
      setOtherExpFormError(msg);
      setFeedback({ type: 'err', text: msg });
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
        approvalStatus: isSuperAdmin ? 'Đã duyệt' : 'Chờ duyệt',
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
          ? isSuperAdmin
            ? 'Đã xác nhận khoản Công ty chi trước (TH2) — Chuyển Kế toán ghi nhận hạch toán.'
            : 'Đã gửi lệnh hợp thức hóa khoản Công ty chi trước (TH2) chờ Lãnh đạo xác nhận.'
          : isSuperAdmin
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
    const headerRows = [
      ['CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH — FORM KT-02'],
      [`BẢNG THEO DÕI CÔNG NỢ & CHI PHÍ DỰ ÁN: ${project.code} - ${project.name}`],
      [
        `Chủ đầu tư: ${project.client}`,
        '',
        `Giá trị HĐ CĐT (gồm PS): ${effectiveClientContract}`,
        '',
        `Tổng dự toán CP dự kiến: ${initialBudget}`,
      ],
      [],
      [
        'STT',
        'Phân loại',
        'Nhà thầu / Đối tượng',
        'Nội dung công việc',
        'Giá trị trước thuế (VNĐ)',
        'Phát sinh (VNĐ)',
        'VAT (%)',
        'TNCN (%)',
        'Tổng Giá trị HĐ/BG/PO (VNĐ)',
        'Các đợt Tạm ứng / Thanh toán',
        'Đã thanh toán (VNĐ)',
        '% Đã TT',
        'Giá trị Quyết toán (VNĐ)',
        'Giữ bảo hành 5% (VNĐ)',
        'Còn lại phải trả (VNĐ)',
        'Trạng thái',
        'Ghi chú',
      ],
    ];

    const dataRows = kt02Entries.map((entry, index) => {
      const m = computeKt02RowMetrics(entry);
      const instText =
        entry.installments.length > 0
          ? entry.installments
              .map((i) => `${i.label}: ${i.amount.toLocaleString('vi-VN')}đ (${i.date})`)
              .join('; ')
          : entry.hasAdvance
          ? `Đề nghị tạm ứng ${entry.advancePercent}% (${entry.requestedAdvanceAmount.toLocaleString('vi-VN')}đ)`
          : 'Chưa chi';

      const pipeline = resolveKt02PipelineState(entry, project);
      const auditStatus =
        entry.recordState === 'DELETED'
          ? `ĐÃ XÓA bởi ${entry.deletedByName || 'Quản lý'} lúc ${formatAuditDateTimeVN(entry.deletedAt)}`
          : entry.recordState === 'TRANSFERRED_OUT'
          ? `ĐÃ DI CHUYỂN SANG [${entry.transferredToProjectCode || ''} - ${entry.transferredToProjectName || ''}]`
          : pipeline.label;
      const auditNote =
        entry.recordState === 'DELETED'
          ? `Lý do xóa: ${entry.deleteReason || ''}${entry.note ? ` | ${entry.note}` : ''}`
          : entry.recordState === 'TRANSFERRED_OUT'
          ? `Lý do điều chuyển: ${entry.transferReason || ''}${entry.note ? ` | ${entry.note}` : ''}`
          : entry.transferredFromProjectId
          ? `Nhận điều chuyển từ [${entry.transferredFromProjectCode || ''} - ${entry.transferredFromProjectName || ''}] bởi ${entry.transferredFromByName || ''}${entry.note ? ` | ${entry.note}` : ''}`
          : entry.note;

      return [
        index + 1,
        entry.category,
        entry.vendorName,
        entry.workScope,
        entry.preTaxAmount,
        entry.variationAmount,
        entry.vatPercent,
        entry.tncnPercent,
        m.contractValueAfterTax,
        instText,
        m.paidTotal,
        `${m.paidPercent}%`,
        entry.isSettled ? entry.settledAmount : 'Chưa quyết toán',
        m.warrantyRetentionAmount,
        m.remainingTotal,
        auditStatus,
        auditNote,
      ];
    });

    const summaryRows = [
      [],
      [
        '',
        'TỔNG CỘNG KT-02',
        '',
        `${totals.rowCount} hạng mục`,
        '',
        '',
        '',
        '',
        totals.totalContractValue,
        '',
        totals.totalPaid,
        totals.totalContractValue > 0
          ? `${Math.round((totals.totalPaid / totals.totalContractValue) * 1000) / 10}%`
          : '0%',
        totals.totalSettled,
        totals.totalWarrantyRetention,
        totals.totalRemaining,
        '',
        `Đối chiếu HĐ CĐT: ${effectiveClientContract.toLocaleString('vi-VN')}đ`,
      ],
    ];

    const ws = XLSX.utils.aoa_to_sheet([...headerRows, ...dataRows, ...summaryRows]);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 24 },
      { wch: 26 },
      { wch: 30 },
      { wch: 18 },
      { wch: 15 },
      { wch: 9 },
      { wch: 9 },
      { wch: 20 },
      { wch: 34 },
      { wch: 18 },
      { wch: 10 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 24 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form_KT02');
    XLSX.writeFile(wb, `Form_KT02_${project.code}_${new Date().toISOString().slice(0, 10)}.xlsx`);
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
      case 'PO_READY_WAITING_DNTT':
        return (
          <span
            data-testid={`kt02-status-badge-${entry.id}`}
            className="inline-flex items-center rounded px-2 py-0.5 bg-sky-100 border border-sky-300 text-sky-900 font-bold text-[11px] leading-snug"
          >
            {pipeline.label}
          </span>
        );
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

  return (
    <div className="space-y-5">
      {/* 1. Per-tab Direct Alerts Banner with smooth scroll */}
      <TabAlertBanner
        alerts={tabAlerts}
        onJumpToAlert={(alert) => scrollToAndHighlightDomId(alert.targetDomId)}
      />

      {/* 1a. Audit Trail Control Banner for Deleted & Transferred-Out Expenses */}
      {(!isSupervisor || project.createdById === currentUser.id) &&
        auditTrailItems.length > 0 && (
          <div
            id="alert-target-expense-audit-banner"
            data-testid="expense-audit-trail-banner"
            className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-4 space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-amber-950 text-[13px]">
                    Cảnh báo Lưu vết Kiểm soát Chi phí &amp; Công nợ ({auditTrailItems.length} khoản đã xóa / điều chuyển đi)
                  </p>
                  <p className="text-amber-900 mt-0.5">
                    Các khoản dưới đây đã được loại bỏ hoàn toàn khỏi Tổng chi thực tế, Tỷ lệ giải ngân dự toán và Bảng Chia Quỹ Thưởng, nhưng vẫn giữ nguyên dòng lưu vết trên bảng để Giám đốc, Kế toán, GĐDA, PM và Người khởi tạo đối chiếu.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {auditTrailItems.filter((i) => i.state === 'DELETED').length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 font-bold">
                    Đã xóa: {auditTrailItems.filter((i) => i.state === 'DELETED').length}
                  </span>
                )}
                {auditTrailItems.filter((i) => i.state === 'TRANSFERRED_OUT').length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-200 border border-amber-400 text-amber-950 font-bold">
                    Đã chuyển dự án: {auditTrailItems.filter((i) => i.state === 'TRANSFERRED_OUT').length}
                  </span>
                )}
              </div>
            </div>
            <div className="space-y-1.5 pt-1">
              {auditTrailItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToAndHighlightDomId(item.domId)}
                  className={`w-full text-left rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition-colors cursor-pointer ${
                    item.state === 'DELETED'
                      ? 'border-rose-200 bg-white hover:bg-rose-50/70'
                      : 'border-amber-200 bg-white hover:bg-amber-100/50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span
                      className={`inline-block mr-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        item.state === 'DELETED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {item.state === 'DELETED'
                        ? 'ĐÃ XÓA'
                        : `ĐÃ CHUYỂN → ${item.targetProjectLabel}`}
                    </span>
                    <span className="font-semibold text-slate-900">{item.title}</span>
                    <span className="text-slate-600">
                      {' '}
                      · bởi <strong>{item.actorName}</strong> lúc{' '}
                      {formatAuditDateTimeVN(item.timestamp)}
                      {item.reason ? ` — Lý do: ${item.reason}` : ''}
                    </span>
                  </div>
                  <span className="font-mono-tabular font-bold text-slate-700 line-through shrink-0">
                    {formatVND(item.amount)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

      {/* 70% Payment Milestone Banner (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && payment70.isUrgentOpen && (
        <div
          id="alert-target-payment70"
          className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="text-xs text-rose-900">
            <p className="font-bold">
              Cảnh báo Hồ sơ Thanh toán 70% ({formatVND(payment70.payment70ValueVnd)})
            </p>
            <p className="mt-0.5 text-rose-800">
              {payment70.triggerReasons.join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isAccountant && payment70.status === 'ALERT_OPEN' && onAccountantConfirmPayment70 && (
              <button
                type="button"
                onClick={() => void onAccountantConfirmPayment70(project.id)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
              >
                Kế toán xác nhận đã xong hồ sơ 70%
              </button>
            )}
            {isSuperAdmin &&
              payment70.status === 'ACCOUNTANT_CONFIRMED' &&
              onDirectorClosePayment70 && (
                <button
                  type="button"
                  onClick={() => void onDirectorClosePayment70(project.id)}
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer"
                >
                  Giám đốc xác nhận &amp; Đóng cảnh báo 70%
                </button>
              )}
          </div>
        </div>
      )}

      {/* 1b. Urgent 15-Day Warranty Pre-Expiry Alert Banner (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && (
        <WarrantyExpiryAlertBanner
          project={project}
          currentUser={currentUser}
          domId="alert-target-warranty-expiry-kt02"
          onOpenWarrantyTab={onJumpToWarrantyTab ? () => onJumpToWarrantyTab() : undefined}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
        />
      )}

      {/* 1c. Bảng Thanh toán, Tạm ứng từ Chủ đầu tư (CĐT) — ẩn đối với Giám sát */}
      {!isSupervisor && (
        <ClientPaymentTrackingPanel
          project={project}
          currentUser={currentUser}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onConfirmClientPaymentStage={onConfirmClientPaymentStage}
          onRevokeClientPaymentStage={onRevokeClientPaymentStage}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
        />
      )}

      {/* 1d. Bảng Theo dõi Tạm ứng & Hoàn ứng Công trường (Flow 2) */}
      <SiteAdvanceSettlementPanel
        project={project}
        currentUser={currentUser}
        onCreateSiteAdvance={onCreateSiteAdvance}
        onReviewSiteAdvance={onReviewSiteAdvance}
        onDisburseSiteAdvance={onDisburseSiteAdvance}
        onSubmitSiteAdvanceSettlement={onSubmitSiteAdvanceSettlement}
        onReconcileSiteAdvance={onReconcileSiteAdvance}
        onJumpToPurchaseOrdersTab={onJumpToPurchaseOrdersTab}
      />

      {/* 2. Form KT-02 Summary & Budget Control Bar (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && (
      <>
      <div
        id="alert-target-kt02-summary"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Form KT-02 — Bảng Công nợ &amp; Chi phí Dự án
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tự động đồng bộ từ Nhà thầu dự kiến · Kiểm soát giải ngân theo Tổng dự toán chi phí dự kiến ({formatVND(initialBudget)}) · Người duyệt chi: <strong>{approverLabel}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAccountant && (
              <button
                type="button"
                onClick={openAccountantCreate}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm dòng KT-02</span>
              </button>
            )}

            {isSupervisor && (
              <button
                type="button"
                onClick={() => openFieldModal('SUPERVISOR')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Wrench className="w-4 h-4" />
                <span>+ Báo Tổ thợ / Vật tư ngoài</span>
              </button>
            )}

            {isPurchasing && (
              <button
                type="button"
                onClick={() => openFieldModal('PURCHASING')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>+ Báo Vật tư / Thiết bị đặt mua</span>
              </button>
            )}

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setShowVariationForm((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Phát sinh HĐ CĐT</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportKt02Excel}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất Form KT-02 (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* 5 Financial KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Giá trị HĐ CĐT (gồm PS)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(effectiveClientContract)}
            </span>
          </div>
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/60">
            <span className="text-amber-900 block">Tổng dự toán CP dự kiến</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(initialBudget)}
            </span>
            <span
              className={`font-mono-tabular text-[11px] font-semibold ${
                budgetAlerts.isOverTotalBudget
                  ? 'text-rose-700'
                  : budgetAlerts.shouldTriggerAdvanceRequest
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              Giải ngân: {budgetAlerts.utilizationPercent}% dự toán
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Tổng HĐ / BG / PO (KT-02)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(totals.totalContractValue)}
            </span>
            <span className="text-[11px] text-slate-500">
              {totals.rowCount} hạng mục
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Đã thanh toán / Quyết toán</span>
            <span className="font-mono-tabular font-bold text-sm text-emerald-700 mt-1 block">
              {formatVND(totals.totalPaid)}
            </span>
            <span className="text-[11px] font-mono-tabular text-slate-500">
              Đã QT: {formatVND(totals.totalSettled)} ({totals.settledRowCount}/{totals.rowCount})
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Còn lại &amp; Giữ bảo hành (5%)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(totals.totalRemaining)}
            </span>
            <span className="text-[11px] font-mono-tabular text-slate-500">
              BH giữ lại: {formatVND(totals.totalWarrantyRetention)}
            </span>
          </div>
        </div>

        {/* Client Contract Variation Quick Form */}
        {showVariationForm && isSuperAdmin && (
          <form
            onSubmit={handleAddVariationSubmit}
            className="p-4 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
          >
            <input
              type="text"
              required
              value={varTitle}
              onChange={(e) => setVarTitle(e.target.value)}
              placeholder="Nội dung phát sinh HĐ CĐT..."
              className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <CurrencyInput
              value={varAmount}
              onChangeValue={setVarAmount}
              placeholder="Số tiền (VNĐ)"
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 py-2 px-3 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
              >
                Lưu phát sinh
              </button>
              <button
                type="button"
                onClick={() => setShowVariationForm(false)}
                className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {/* Role permissions strip + Category Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                categoryFilter === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Tất cả ({kt02Entries.length})
            </button>
            {KT02_CATEGORIES.map((cat) => {
              const cnt = kt02Entries.filter((e) => e.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat} ({cnt})
                </button>
              );
            })}
          </div>

          {onJumpToPurchaseOrdersTab && (
            <button
              type="button"
              onClick={() => onJumpToPurchaseOrdersTab()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>
                Đơn đặt hàng (PO) &amp; Hợp đồng ({(project.purchaseOrders ?? []).length}) →
              </span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-xs font-semibold ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* 3. FORM KT-02 DATA VIEW (Responsive: Desktop 8-col Table + Mobile Card View) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có dòng công nợ / chi phí nào trong bộ lọc hiện tại.
            {isAccountant && ' Bấm "+ Thêm dòng KT-02" để tạo dòng đầu tiên.'}
            {isSupervisor && ' Bấm "+ Báo Tổ thợ / Vật tư ngoài" để gửi Kế toán.'}
            {isPurchasing && ' Bấm "+ Báo Vật tư / Thiết bị đặt mua" để gửi Kế toán.'}
          </div>
        ) : (
          <>
            {/* DESKTOP / TABLET: 8-Column Compact Form KT-02 Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[980px] table-fixed text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="py-2.5 px-2 w-[8%]">1. STT &amp; Loại</th>
                    <th className="py-2.5 px-2 w-[17%]">
                      2. Nhà thầu &amp; Nội dung
                    </th>
                    <th className="py-2.5 px-2 text-right w-[13%]">
                      3. Giá trị HĐ/BG/PO
                    </th>
                    <th className="py-2.5 px-2 w-[14%]">
                      4. Đợt Tạm ứng &amp; TT
                    </th>
                    <th className="py-2.5 px-2 text-right w-[11%]">
                      5. Đã thanh toán
                    </th>
                    <th className="py-2.5 px-2 text-right w-[10%]">
                      6. Quyết toán
                    </th>
                    <th
                      className={`py-2.5 px-2 text-right w-[12%] ${
                        warrantyEval.shouldShowExpiryAlert
                          ? 'bg-rose-100/80 text-rose-900'
                          : ''
                      }`}
                    >
                      7. Còn lại &amp; BH {warrantyEval.retentionPercent}%
                      {warrantyEval.shouldShowExpiryAlert && (
                        <span className="block text-[9px] font-bold text-rose-700 normal-case">
                          {warrantyEval.daysRemaining !== null && warrantyEval.daysRemaining < 0
                            ? `Quá hạn BH ${Math.abs(warrantyEval.daysRemaining)} ngày`
                            : `Sắp hết hạn BH (${Math.max(0, warrantyEval.daysRemaining ?? 0)} ngày)`}
                        </span>
                      )}
                    </th>
                    <th className="py-2.5 px-2 w-[15%]">
                      8. Trạng thái &amp; Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEntries.map((entry, idx) => {
                    const m = computeKt02RowMetrics(entry);
                    const pipeline = resolveKt02PipelineState(entry, project);
                    const isExpanded = Boolean(expandedRowIds[entry.id]);
                    const isDeleted = entry.recordState === 'DELETED';
                    const isTransferredOut = entry.recordState === 'TRANSFERRED_OUT';
                    const isInactive = !isKt02EntryActive(entry);
                    const primaryDntt =
                      pipeline.pendingAccountantDntts[0] ??
                      pipeline.paidDntts[0] ??
                      pipeline.draftDntts[0];
                    const draft = instDraftMap[entry.id] ?? {
                      label: `Lần ${entry.installments.length + 1}`,
                      amount:
                        entry.requestedAdvanceAmount > 0 &&
                        entry.installments.length === 0
                          ? entry.requestedAdvanceAmount
                          : 0,
                      date: new Date().toISOString().slice(0, 10),
                      note: '',
                    };
                    const entryDisplayValue =
                      entry.isSettled && entry.settledAmount > 0
                        ? entry.settledAmount
                        : m.contractValueAfterTax || m.paidTotal;

                    return (
                      <React.Fragment key={entry.id}>
                        <tr
                          id={`alert-target-kt02-${entry.id}`}
                          data-testid={`kt02-row-${entry.id}`}
                          className={`align-top transition-colors ${
                            isDeleted
                              ? 'bg-slate-100/90 text-slate-500'
                              : isTransferredOut
                              ? 'bg-amber-50/75 text-slate-600'
                              : pipeline.stage === 'READY_FOR_ACCOUNTANT'
                              ? 'bg-indigo-50/45'
                              : pipeline.stage === 'WAITING_PURCHASING_PO'
                              ? 'bg-amber-50/35'
                              : pipeline.stage === 'PO_READY_WAITING_DNTT'
                              ? 'bg-sky-50/30'
                              : entry.hasEditWarning
                              ? 'bg-amber-50/40'
                              : 'hover:bg-slate-50/70'
                          }`}
                        >
                          {/* Col 1: STT & Category */}
                          <td className="py-2.5 px-2 break-words">
                            <div
                              className={`font-mono-tabular font-bold ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-800'
                              }`}
                            >
                              #{idx + 1}
                            </div>
                            <div
                              className={`text-[11px] font-medium mt-0.5 leading-snug ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-600'
                              }`}
                            >
                              {entry.category}
                            </div>
                          </td>

                          {/* Col 2: Vendor & Work Scope */}
                          <td className="py-2.5 px-2 break-words">
                            <div
                              className={`font-bold leading-snug ${
                                isInactive ? 'text-slate-500 line-through' : 'text-slate-900'
                              }`}
                            >
                              {entry.vendorName}
                            </div>
                            <div
                              className={`mt-0.5 leading-snug ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-600'
                              }`}
                            >
                              {entry.workScope}
                            </div>

                            {isDeleted && (
                              <div className="mt-1.5 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-900 leading-snug">
                                ĐÃ XÓA bởi {entry.deletedByName || 'Quản lý'} lúc{' '}
                                {formatAuditDateTimeVN(entry.deletedAt)} — Lý do:{' '}
                                {entry.deleteReason || 'Không ghi rõ'}
                              </div>
                            )}

                            {isTransferredOut && (
                              <div className="mt-1.5 rounded border border-amber-400 bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-950 leading-snug">
                                ĐÃ DI CHUYỂN SANG DỰ ÁN [{entry.transferredToProjectCode || ''} -{' '}
                                {entry.transferredToProjectName || ''}] bởi{' '}
                                {entry.transferredByName || 'Quản lý'} lúc{' '}
                                {formatAuditDateTimeVN(entry.transferredAt)} — Lý do:{' '}
                                {entry.transferReason || 'Không ghi rõ'}
                              </div>
                            )}

                            {!isInactive && entry.transferredFromProjectId && (
                              <div className="mt-1.5 rounded border border-sky-300 bg-sky-50 px-2 py-1 text-[10px] font-bold text-sky-900 leading-snug">
                                Nhận điều chuyển từ Dự án [{entry.transferredFromProjectCode || ''} -{' '}
                                {entry.transferredFromProjectName || ''}] bởi{' '}
                                {entry.transferredFromByName || 'Quản lý'}
                              </div>
                            )}

                            {entry.purchaseOrderId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToPurchaseOrdersTab?.(entry.purchaseOrderId)
                                }
                                className="mt-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                <FileText className="w-3 h-3 shrink-0" />
                                <span>
                                  PO: {entry.poNumberDisplay || entry.purchaseOrderId}
                                </span>
                              </button>
                            )}
                            {!isInactive &&
                              entry.hasAdvance &&
                              entry.installments.length === 0 && (
                                <div className="text-[11px] text-amber-800 font-medium mt-1 leading-snug">
                                  Đề nghị tạm ứng {entry.advancePercent}%:{' '}
                                  <span className="font-mono-tabular font-bold">
                                    {formatVND(entry.requestedAdvanceAmount)}
                                  </span>
                                </div>
                              )}
                            {entry.note && (
                              <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                                {entry.note}
                              </div>
                            )}
                          </td>

                          {/* Col 3: Contract / BG / PO Value */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            <div
                              className={`font-bold ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                              }`}
                            >
                              {formatVND(m.contractValueAfterTax)}
                            </div>
                            <div
                              className={`text-[10px] mt-0.5 leading-snug ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-500'
                              }`}
                            >
                              Gốc: {formatVND(entry.preTaxAmount)}
                              {entry.variationAmount !== 0 &&
                                ` · PS: ${entry.variationAmount > 0 ? '+' : ''}${formatVND(entry.variationAmount)}`}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              VAT {entry.vatPercent}% · TNCN {entry.tncnPercent}%
                            </div>
                          </td>

                          {/* Col 4: Installments summary + expand toggle */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="space-y-1">
                              {entry.installments.length === 0 ? (
                                <span className="text-slate-400">Chưa có đợt chi</span>
                              ) : (
                                entry.installments.slice(0, 2).map((inst) => (
                                  <div
                                    key={inst.id}
                                    className={`flex flex-wrap items-center justify-between gap-1 text-[11px] ${
                                      isInactive ? 'line-through text-slate-400' : ''
                                    }`}
                                  >
                                    <span className={isInactive ? 'text-slate-400' : 'text-slate-700 font-medium'}>
                                      {inst.label}
                                      {!isInactive && !inst.approved && (
                                        <span className="text-amber-700"> (Chờ duyệt)</span>
                                      )}
                                    </span>
                                    <span
                                      className={`font-mono-tabular font-semibold ${
                                        isInactive ? 'text-slate-400' : 'text-slate-900'
                                      }`}
                                    >
                                      {formatVND(inst.amount)}
                                    </span>
                                  </div>
                                ))
                              )}
                              {entry.installments.length > 2 && (
                                <div className="text-[11px] text-slate-500">
                                  +{entry.installments.length - 2} đợt khác
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleExpandRow(entry.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline mt-1 cursor-pointer text-left"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                    Thu gọn đợt chi
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                    {isAccountant && !isInactive && pipeline.canAccountantDisburse
                                      ? 'Mở rộng / Thêm đợt'
                                      : `Xem (${entry.installments.length} đợt)`}
                                  </>
                                )}
                              </button>
                            </div>
                          </td>

                          {/* Col 5: Paid total & % */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            <div
                              className={`font-bold ${
                                isInactive
                                  ? 'text-slate-400 line-through'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {formatVND(m.paidTotal)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {isInactive ? 'Đã loại trừ' : `${m.paidPercent}% giá trị`}
                            </div>
                          </td>

                          {/* Col 6: Settled Value */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            {entry.isSettled ? (
                              <>
                                <div
                                  className={`font-bold ${
                                    isInactive
                                      ? 'text-slate-400 line-through'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {formatVND(entry.settledAmount)}
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {isInactive ? 'Lưu vết cũ' : 'Đã chốt QT'}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400 text-[11px]">Chưa QT</span>
                            )}
                          </td>

                          {/* Col 7: Remaining & Warranty */}
                          <td
                            className={`py-2.5 px-2 text-right font-mono-tabular break-words ${
                              !isInactive && warrantyEval.shouldShowExpiryAlert
                                ? 'bg-rose-50/60'
                                : ''
                            }`}
                          >
                            <div
                              className={`font-bold ${
                                isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                              }`}
                            >
                              {formatVND(m.remainingTotal)}
                            </div>
                            {entry.hasWarrantyRetention ? (
                              <div
                                className={`text-[10px] mt-0.5 leading-snug ${
                                  isInactive
                                    ? 'text-slate-400 line-through'
                                    : warrantyEval.shouldShowExpiryAlert
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-500'
                                }`}
                              >
                                BH {entry.warrantyPercent}%:{' '}
                                {formatVND(m.warrantyRetentionAmount)}
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Không giữ BH
                              </div>
                            )}
                          </td>

                          {/* Col 8: Status, Quick PO/HĐ/ĐNTT Links & Role-Gated Sequential Actions */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="flex items-center gap-1 flex-wrap">
                              {renderStatusText(entry, pipeline)}
                              {!isInactive && entry.hasEditWarning && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryModalEntry(entry)}
                                  title="Số liệu đã có chỉnh sửa — Bấm để xem lịch sử (số cũ -> số mới)"
                                  aria-label={`Xem lịch sử chỉnh sửa của ${entry.vendorName}`}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200 cursor-pointer"
                                >
                                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  <span className="text-[10px] font-bold">Đã sửa</span>
                                </button>
                              )}
                              {(!entry.hasEditWarning || isInactive) &&
                                entry.editHistory.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setHistoryModalEntry(entry)}
                                    title="Xem lịch sử thay đổi / lưu vết"
                                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                                  >
                                    <History className="w-3.5 h-3.5" />
                                    {isInactive && <span>Lịch sử</span>}
                                  </button>
                                )}
                            </div>

                            {!isInactive && pipeline.subLabel && (
                              <div className="mt-1 text-[10px] text-slate-500 leading-snug">
                                {pipeline.subLabel}
                              </div>
                            )}

                            {/* Quick-view buttons for PO / Hợp đồng / ĐNTT */}
                            {!isInactive && pipeline.linkedPo && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onJumpToPurchaseOrdersTab?.({
                                      poId: pipeline.linkedPo!.id,
                                    })
                                  }
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[10px] font-semibold cursor-pointer"
                                  title="Xem nhanh Đơn đặt hàng (PO)"
                                >
                                  <FileText className="w-3 h-3" />
                                  PO
                                </button>
                                {pipeline.needsContract && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpToPurchaseOrdersTab?.({
                                        poId: pipeline.linkedPo!.id,
                                      })
                                    }
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[10px] font-semibold cursor-pointer"
                                    title="Xem nhanh Hợp đồng thầu phụ / giao khoán"
                                  >
                                    <FileCheck2 className="w-3 h-3" />
                                    HĐ
                                  </button>
                                )}
                                {primaryDntt && (
                                  <button
                                    type="button"
                                    data-testid={`kt02-quick-dntt-${entry.id}`}
                                    onClick={() => setActivePoDnttId(primaryDntt.id)}
                                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                                      pipeline.pendingAccountantDntts.length > 0
                                        ? 'border-indigo-400 bg-indigo-50 hover:bg-indigo-100 text-indigo-950'
                                        : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                                    }`}
                                    title="Mở nhanh phiếu Đề nghị thanh toán (ĐNTT)"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    ĐNTT
                                  </button>
                                )}
                              </div>
                            )}

                            {!isInactive && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                {/* Stage 1 & Stage 2: Purchasing Action Button */}
                                {(isPurchasing || (canManagePo && !isAccountant)) &&
                                  pipeline.stage === 'WAITING_PURCHASING_PO' &&
                                  onJumpToPurchaseOrdersTab && (
                                    <button
                                      type="button"
                                      data-testid={`kt02-open-po-tab-${entry.id}`}
                                      onClick={() =>
                                        onJumpToPurchaseOrdersTab({
                                          contractorId: entry.contractorId,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <ShoppingCart className="w-3 h-3" />
                                      Mở tab PO xử lý
                                    </button>
                                  )}

                                {(isPurchasing || (canManagePo && !isAccountant)) &&
                                  pipeline.stage === 'PO_READY_WAITING_DNTT' && (
                                    <button
                                      type="button"
                                      data-testid={`kt02-open-dntt-tab-${entry.id}`}
                                      onClick={() => {
                                        if (pipeline.draftDntts[0]) {
                                          setActivePoDnttId(pipeline.draftDntts[0].id);
                                        } else {
                                          onJumpToPurchaseOrdersTab?.({
                                            poId: pipeline.linkedPo?.id,
                                          });
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Send className="w-3 h-3" />
                                      Lên &amp; Gửi ĐNTT
                                    </button>
                                  )}

                                {(isPurchasing || (canManagePo && !isAccountant)) &&
                                  pipeline.stage === 'PAID_OR_ADVANCE' &&
                                  pipeline.draftDntts[0] && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActivePoDnttId(pipeline.draftDntts[0].id)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Send className="w-3 h-3" />
                                      Lên ĐNTT đợt tiếp
                                    </button>
                                  )}

                                {/* Accountant: Locked (View-Only) during Stage 1 & Stage 2 */}
                                {isAccountant && !pipeline.canAccountantDisburse &&
                                  (pipeline.stage === 'WAITING_PURCHASING_PO' ||
                                    pipeline.stage === 'PO_READY_WAITING_DNTT') && (
                                    <span
                                      data-testid={`kt02-acct-locked-${entry.id}`}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 text-[10px] font-semibold"
                                      title="Kế toán chỉ theo dõi — Mở khóa chi tiền sau khi Purchasing hoàn tất PO và gửi ĐNTT"
                                    >
                                      <Lock className="w-3 h-3 text-slate-500 shrink-0" />
                                      {pipeline.stage === 'WAITING_PURCHASING_PO'
                                        ? 'Khóa chi · Chờ PO & ĐNTT'
                                        : 'Khóa chi · Chờ gửi ĐNTT'}
                                    </span>
                                  )}

                                {/* Accountant: Unlocked Disbursement at Stage 3 */}
                                {isAccountant &&
                                  pipeline.stage === 'READY_FOR_ACCOUNTANT' && (
                                    <button
                                      type="button"
                                      data-testid={`kt02-acct-pay-btn-${entry.id}`}
                                      onClick={() => {
                                        if (pipeline.pendingAccountantDntts[0]) {
                                          setActivePoDnttId(
                                            pipeline.pendingAccountantDntts[0].id
                                          );
                                        } else {
                                          setExpandedRowIds((prev) => ({
                                            ...prev,
                                            [entry.id]: true,
                                          }));
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Wallet className="w-3 h-3" />
                                      Chi tạm ứng / Thanh toán
                                    </button>
                                  )}

                                {/* Accountant: Edit / Settle once Stage 3 or Stage 4 */}
                                {isAccountant &&
                                  (pipeline.stage === 'READY_FOR_ACCOUNTANT' ||
                                    pipeline.stage === 'PAID_OR_ADVANCE') && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openAccountantEdit(entry)}
                                        className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Sửa
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSettlingEntry(entry);
                                          setSettleAmountInput(
                                            entry.isSettled
                                              ? entry.settledAmount
                                              : m.contractValueAfterTax
                                          );
                                        }}
                                        className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                      >
                                        <FileCheck2 className="w-3 h-3" />
                                        Quyết toán
                                      </button>
                                    </>
                                  )}

                                {isLeaderApprover &&
                                  (entry.status === 'Chờ duyệt chi' ||
                                    entry.hasEditWarning ||
                                    entry.installments.some((i) => !i.approved)) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onKt02LeaderApprove?.(project.id, entry.id)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Duyệt chi / Điều chỉnh
                                    </button>
                                  )}

                                {canManageOrTransfer && onTransferKt02Entry && (
                                  <button
                                    type="button"
                                    data-testid={`kt02-transfer-btn-${entry.id}`}
                                    onClick={() =>
                                      openTransferModal({
                                        kind: 'KT02',
                                        id: entry.id,
                                        title: `${entry.vendorName} — ${entry.workScope}`,
                                        subtitle: entry.category,
                                        amount: entryDisplayValue,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[11px] font-semibold cursor-pointer"
                                    title="Điều chuyển khoản chi phí / công nợ này sang dự án khác"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    Chuyển dự án
                                  </button>
                                )}

                                {canManageOrTransfer && onSoftDeleteKt02Entry && (
                                  <button
                                    type="button"
                                    data-testid={`kt02-delete-btn-${entry.id}`}
                                    onClick={() =>
                                      openDeleteModal({
                                        kind: 'KT02',
                                        id: entry.id,
                                        title: `${entry.vendorName} — ${entry.workScope}`,
                                        subtitle: entry.category,
                                        amount: entryDisplayValue,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-semibold cursor-pointer"
                                    title="Xóa khoản chi phí (Giữ dòng lưu vết trên bảng)"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Xóa
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>

                        {/* Expandable Payment Installments Row */}
                        {isExpanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={8} className="px-3 py-3 border-t border-slate-200">
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-800">
                                    Chi tiết các đợt Tạm ứng &amp; Thanh toán — {entry.vendorName}
                                    {isInactive && (
                                      <span className="ml-2 text-rose-700 font-semibold">
                                        (Chỉ xem lưu vết cũ)
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-xs font-mono-tabular text-slate-600">
                                    Tổng đã chi: <strong>{formatVND(m.paidTotal)}</strong> /{' '}
                                    {formatVND(m.effectiveBaseline)} ({m.paidPercent}%)
                                  </span>
                                </div>

                                {entry.installments.length > 0 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {entry.installments.map((inst) => (
                                      <div
                                        key={inst.id}
                                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-semibold text-slate-900">
                                            {inst.label} ·{' '}
                                            <span className="font-mono-tabular">
                                              {formatVND(inst.amount)}
                                            </span>
                                          </div>
                                          <div className="text-[11px] text-slate-500">
                                            {formatDateVN(inst.date)}
                                            {inst.note ? ` · ${inst.note}` : ''} ·{' '}
                                            <span
                                              className={
                                                inst.approved
                                                  ? 'text-emerald-700 font-semibold'
                                                  : 'text-amber-700 font-semibold'
                                              }
                                            >
                                              {inst.approved
                                                ? `Đã duyệt (${inst.approvedBy || 'Lãnh đạo'})`
                                                : 'Chờ duyệt'}
                                            </span>
                                          </div>
                                        </div>
                                        {isAccountant && !isInactive && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void onKt02RemoveInstallment?.(
                                                project.id,
                                                entry.id,
                                                inst.id
                                              )
                                            }
                                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                            title="Xóa đợt chi"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {isAccountant && !isInactive && !pipeline.canAccountantDisburse && (
                                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2">
                                    <Lock className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                                    <span>
                                      {pipeline.stage === 'PAID_OR_ADVANCE' && pipeline.linkedPo
                                        ? 'Chờ Purchasing gửi Đề nghị thanh toán (ĐNTT) cho đợt tiếp theo trước khi Kế toán chi bổ sung.'
                                        : 'Đang khóa nút nhập đợt chi tiền: Yêu cầu này cần Purchasing hoàn tất PO/HĐ và bấm "Hoàn tất & Gửi ĐNTT sang Kế toán" trước khi Kế toán đi tiền.'}
                                    </span>
                                  </div>
                                )}

                                {isAccountant &&
                                  !isInactive &&
                                  pipeline.canAccountantDisburse &&
                                  pipeline.pendingAccountantDntts.length > 0 && (
                                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 py-2 text-[11px] text-indigo-950 flex flex-wrap items-center justify-between gap-2">
                                      <span>
                                        Có <strong>{pipeline.pendingAccountantDntts.length}</strong> phiếu ĐNTT từ Purchasing đang chờ Kế toán xác nhận chi tiền &amp; đồng bộ PO.
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setActivePoDnttId(
                                            pipeline.pendingAccountantDntts[0].id
                                          )
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold cursor-pointer"
                                      >
                                        <Wallet className="w-3 h-3" />
                                        Mở ĐNTT &amp; Xác nhận chi
                                      </button>
                                    </div>
                                  )}

                                {isAccountant && !isInactive && pipeline.canAccountantDisburse && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2 border-t border-slate-200">
                                    <input
                                      type="text"
                                      value={draft.label}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, label: e.target.value },
                                        }))
                                      }
                                      placeholder="Đợt (VD: Lần 1 - Tạm ứng)"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                    <CurrencyInput
                                      value={draft.amount}
                                      onChangeValue={(v) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, amount: v },
                                        }))
                                      }
                                      placeholder="Số tiền (VNĐ)"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular text-xs"
                                    />
                                    <input
                                      type="date"
                                      value={draft.date}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, date: e.target.value },
                                        }))
                                      }
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular text-xs"
                                    />
                                    <input
                                      type="text"
                                      value={draft.note}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, note: e.target.value },
                                        }))
                                      }
                                      placeholder="Ghi chú chứng từ / UNC"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleAddInstallmentSubmit(entry)}
                                      className="min-w-0 px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                                    >
                                      + Ghi nhận đợt chi
                                    </button>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>

                {/* Reconciliation Summary Footer Row */}
                <tfoot className="bg-slate-900 text-white text-xs font-mono-tabular">
                  <tr>
                    <td colSpan={2} className="py-3 px-2 font-sans break-words">
                      <div className="font-bold leading-snug">
                        TỔNG CỘNG KT-02 &amp; ĐỐI CHIẾU HĐ CĐT
                      </div>
                      <div className="text-[10px] text-slate-300 mt-0.5 leading-snug">
                        HĐ CĐT: {formatVND(totals.clientEffectiveContractValue)} · LN tạm tính:{' '}
                        <span
                          className={
                            totals.projectedGrossMarginValue >= 0
                              ? 'text-emerald-300 font-bold'
                              : 'text-rose-300 font-bold'
                          }
                        >
                          {formatVND(totals.projectedGrossMarginValue)} ({totals.projectedGrossMarginPercent}%)
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      {formatVND(totals.totalContractValue)}
                    </td>
                    <td className="py-3 px-2 text-slate-300 font-sans text-[11px] break-words">
                      {totals.pendingPurchasingPoCount + totals.pendingPurchasingDnttCount > 0 &&
                        `${totals.pendingPurchasingPoCount + totals.pendingPurchasingDnttCount} chờ Pur`}
                      {totals.pendingAccountantCount > 0 &&
                        `${totals.pendingPurchasingPoCount + totals.pendingPurchasingDnttCount > 0 ? ' · ' : ''}${totals.pendingAccountantCount} chờ KT`}
                    </td>
                    <td className="py-3 px-2 text-right font-bold text-emerald-300 break-words">
                      {formatVND(totals.totalPaid)}
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      {formatVND(totals.totalSettled)}
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      <div>{formatVND(totals.totalRemaining)}</div>
                      <div className="text-[10px] text-amber-300 font-normal">
                        BH: {formatVND(totals.totalWarrantyRetention)}
                      </div>
                    </td>
                    <td className="py-3 px-2 text-right font-sans text-[10px] text-slate-300 break-words">
                      {totals.editWarningCount > 0
                        ? `⚠️ ${totals.editWarningCount} dòng có sửa`
                        : 'Số liệu đồng bộ'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* MOBILE CARD VIEW (< md) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredEntries.map((entry, idx) => {
                const m = computeKt02RowMetrics(entry);
                const pipeline = resolveKt02PipelineState(entry, project);
                const isExpanded = Boolean(expandedRowIds[entry.id]);
                const isDeleted = entry.recordState === 'DELETED';
                const isTransferredOut = entry.recordState === 'TRANSFERRED_OUT';
                const isInactive = !isKt02EntryActive(entry);
                const primaryDntt =
                  pipeline.pendingAccountantDntts[0] ??
                  pipeline.paidDntts[0] ??
                  pipeline.draftDntts[0];
                const entryDisplayValue =
                  entry.isSettled && entry.settledAmount > 0
                    ? entry.settledAmount
                    : m.contractValueAfterTax || m.paidTotal;
                const draft = instDraftMap[entry.id] ?? {
                  label: `Lần ${entry.installments.length + 1}`,
                  amount:
                    entry.requestedAdvanceAmount > 0 && entry.installments.length === 0
                      ? entry.requestedAdvanceAmount
                      : 0,
                  date: new Date().toISOString().slice(0, 10),
                  note: '',
                };

                return (
                  <div
                    key={entry.id}
                    id={`alert-target-kt02-mobile-${entry.id}`}
                    className={`p-4 space-y-3 text-xs ${
                      isDeleted
                        ? 'bg-slate-100/90'
                        : isTransferredOut
                        ? 'bg-amber-50/75'
                        : pipeline.stage === 'READY_FOR_ACCOUNTANT'
                        ? 'bg-indigo-50/45'
                        : pipeline.stage === 'WAITING_PURCHASING_PO'
                        ? 'bg-amber-50/35'
                        : pipeline.stage === 'PO_READY_WAITING_DNTT'
                        ? 'bg-sky-50/30'
                        : entry.hasEditWarning
                        ? 'bg-amber-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div
                          className={`text-[11px] font-medium ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-500'
                          }`}
                        >
                          #{idx + 1} · {entry.category}
                        </div>
                        <h4
                          className={`text-sm font-bold mt-0.5 ${
                            isInactive ? 'text-slate-500 line-through' : 'text-slate-900'
                          }`}
                        >
                          {entry.vendorName}
                        </h4>
                        <p
                          className={`mt-0.5 ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-600'
                          }`}
                        >
                          {entry.workScope}
                        </p>
                        {!isInactive && pipeline.linkedPo && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onJumpToPurchaseOrdersTab?.({
                                  poId: pipeline.linkedPo!.id,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-mono-tabular font-semibold text-amber-900"
                            >
                              <FileText className="w-3 h-3" />
                              <span>PO: {entry.poNumberDisplay || pipeline.linkedPo.poNumber}</span>
                            </button>
                            {pipeline.needsContract && (
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToPurchaseOrdersTab?.({
                                    poId: pipeline.linkedPo!.id,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-900"
                              >
                                <FileCheck2 className="w-3 h-3" />
                                <span>HĐ</span>
                              </button>
                            )}
                            {primaryDntt && (
                              <button
                                type="button"
                                onClick={() => setActivePoDnttId(primaryDntt.id)}
                                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-900"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>ĐNTT</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0 max-w-[55%]">
                        {renderStatusText(entry, pipeline)}
                        {!isInactive && pipeline.subLabel && (
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {pipeline.subLabel}
                          </p>
                        )}
                        {!isInactive && entry.hasEditWarning && (
                          <button
                            type="button"
                            onClick={() => setHistoryModalEntry(entry)}
                            className="mt-1 inline-flex items-center gap-1 rounded px-2 py-1 bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            Lịch sử sửa
                          </button>
                        )}
                      </div>
                    </div>

                    {isDeleted && (
                      <div className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-900">
                        ĐÃ XÓA bởi {entry.deletedByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(entry.deletedAt)} — Lý do:{' '}
                        {entry.deleteReason || 'Không ghi rõ'}
                      </div>
                    )}

                    {isTransferredOut && (
                      <div className="rounded-lg border border-amber-400 bg-amber-100 px-2.5 py-1.5 text-[11px] font-bold text-amber-950">
                        ĐÃ DI CHUYỂN SANG DỰ ÁN [{entry.transferredToProjectCode || ''} -{' '}
                        {entry.transferredToProjectName || ''}] bởi{' '}
                        {entry.transferredByName || 'Quản lý'} lúc{' '}
                        {formatAuditDateTimeVN(entry.transferredAt)} — Lý do:{' '}
                        {entry.transferReason || 'Không ghi rõ'}
                      </div>
                    )}

                    {!isInactive && entry.transferredFromProjectId && (
                      <div className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-sky-900">
                        Nhận điều chuyển từ Dự án [{entry.transferredFromProjectCode || ''} -{' '}
                        {entry.transferredFromProjectName || ''}] bởi{' '}
                        {entry.transferredFromByName || 'Quản lý'}
                      </div>
                    )}

                    {/* Progress bar for % paid */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Tiến độ thanh toán</span>
                        <span
                          className={`font-mono-tabular font-bold ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {m.paidPercent}% ({formatVND(m.paidTotal)} /{' '}
                          {formatVND(m.effectiveBaseline)})
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            isInactive ? 'bg-slate-400' : 'bg-emerald-600'
                          }`}
                          style={{ width: `${Math.min(100, m.paidPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono-tabular">
                      <div>
                        <span className="text-[11px] text-slate-500 font-sans block">
                          Giá trị HĐ/BG/PO
                        </span>
                        <span
                          className={`font-bold ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {formatVND(m.contractValueAfterTax)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-slate-500 font-sans block">
                          Còn lại &amp; BH ({entry.hasWarrantyRetention ? `${entry.warrantyPercent}%` : '0%'})
                        </span>
                        <span
                          className={`font-bold ${
                            isInactive ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {formatVND(m.remainingTotal)}
                        </span>
                      </div>
                    </div>

                    {/* Touch-friendly Action Buttons (min-h-[44px]) */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpandRow(entry.id)}
                        className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                      >
                        {isExpanded
                          ? 'Thu gọn đợt chi'
                          : `Đợt thanh toán (${entry.installments.length})`}
                      </button>

                      {!isInactive &&
                        (isPurchasing || (canManagePo && !isAccountant)) &&
                        pipeline.stage === 'WAITING_PURCHASING_PO' &&
                        onJumpToPurchaseOrdersTab && (
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToPurchaseOrdersTab({
                                contractorId: entry.contractorId,
                              })
                            }
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-amber-600 text-white font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <ShoppingCart className="w-4 h-4" />
                            Mở tab PO xử lý
                          </button>
                        )}

                      {!isInactive &&
                        (isPurchasing || (canManagePo && !isAccountant)) &&
                        pipeline.stage === 'PO_READY_WAITING_DNTT' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (pipeline.draftDntts[0]) {
                                setActivePoDnttId(pipeline.draftDntts[0].id);
                              } else {
                                onJumpToPurchaseOrdersTab?.({
                                  poId: pipeline.linkedPo?.id,
                                });
                              }
                            }}
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-sky-700 text-white font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Send className="w-4 h-4" />
                            Lên &amp; Gửi ĐNTT sang Kế toán
                          </button>
                        )}

                      {!isInactive &&
                        isAccountant &&
                        (pipeline.stage === 'WAITING_PURCHASING_PO' ||
                          pipeline.stage === 'PO_READY_WAITING_DNTT') && (
                          <div className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {pipeline.stage === 'WAITING_PURCHASING_PO'
                                ? 'Đang khóa chi — Chờ Purchasing lập PO & ĐNTT'
                                : 'Đang khóa chi — Chờ Purchasing gửi ĐNTT'}
                            </span>
                          </div>
                        )}

                      {!isInactive &&
                        isAccountant &&
                        pipeline.stage === 'READY_FOR_ACCOUNTANT' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (pipeline.pendingAccountantDntts[0]) {
                                setActivePoDnttId(pipeline.pendingAccountantDntts[0].id);
                              } else {
                                setExpandedRowIds((prev) => ({
                                  ...prev,
                                  [entry.id]: true,
                                }));
                              }
                            }}
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-indigo-700 text-white font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Wallet className="w-4 h-4" />
                            Chi tạm ứng / Thanh toán
                          </button>
                        )}

                      {!isInactive &&
                        isAccountant &&
                        (pipeline.stage === 'READY_FOR_ACCOUNTANT' ||
                          pipeline.stage === 'PAID_OR_ADVANCE') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openAccountantEdit(entry)}
                              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSettlingEntry(entry);
                                setSettleAmountInput(
                                  entry.isSettled
                                    ? entry.settledAmount
                                    : m.contractValueAfterTax
                                );
                              }}
                              className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold"
                            >
                              Quyết toán
                            </button>
                          </>
                        )}

                      {!isInactive &&
                        isLeaderApprover &&
                        (entry.status === 'Chờ duyệt chi' ||
                          entry.hasEditWarning ||
                          entry.installments.some((i) => !i.approved)) && (
                          <button
                            type="button"
                            onClick={() =>
                              void onKt02LeaderApprove?.(project.id, entry.id)
                            }
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold"
                          >
                            Phê duyệt chi / điều chỉnh
                          </button>
                        )}

                      {!isInactive && canManageOrTransfer && onTransferKt02Entry && (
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
                          className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-sky-300 bg-sky-50 text-sky-900 font-semibold inline-flex items-center justify-center gap-1"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          Chuyển dự án
                        </button>
                      )}

                      {!isInactive && canManageOrTransfer && onSoftDeleteKt02Entry && (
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
                          className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        {entry.installments.map((inst) => (
                          <div
                            key={inst.id}
                            className="flex items-center justify-between rounded bg-slate-50 px-3 py-2 border border-slate-200"
                          >
                            <span>
                              {inst.label} ({formatDateVN(inst.date)})
                            </span>
                            <span className="font-mono-tabular font-bold">
                              {formatVND(inst.amount)}
                            </span>
                          </div>
                        ))}
                        {isAccountant && !isInactive && !pipeline.canAccountantDisburse && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Chờ Purchasing hoàn tất PO/HĐ &amp; gửi ĐNTT sang Kế toán để mở khóa chi tiền.
                            </span>
                          </div>
                        )}
                        {isAccountant && !isInactive && pipeline.canAccountantDisburse && (
                          <div className="space-y-2 pt-1">
                            <CurrencyInput
                              value={draft.amount}
                              onChangeValue={(v) =>
                                setInstDraftMap((prev) => ({
                                  ...prev,
                                  [entry.id]: { ...draft, amount: v },
                                }))
                              }
                              placeholder="Số tiền đợt chi (VNĐ)"
                              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() => void handleAddInstallmentSubmit(entry)}
                              className="w-full min-h-[44px] rounded-lg bg-slate-900 text-white font-semibold"
                            >
                              + Ghi nhận {draft.label}
                            </button>
                          </div>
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
      </>
      )}

      {/* Other Expenses / Direct Non-PO Expenses Section (3-Flow + ĐNTT, scoped for SITE_SUPERVISOR) */}
      <div
        id="other-expenses-section"
        data-testid="other-expenses-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {isSupervisor
                ? `Đề xuất Chi phí khác & Hoàn ứng cá nhân của tôi (${visibleOtherExpenses.length})`
                : `Chi phí khác, Hoàn ứng & Phiếu ĐNTT ngoài PO (${visibleOtherExpenses.length})`}
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              {isSupervisor ? (
                'Phân luồng TH1 (Xin chi mới) · TH2 (Công ty đã chi trước) · TH3 (Cá nhân ứng trước hoàn ứng). Chỉ hiển thị phiếu của chính bạn.'
              ) : (
                <>
                  Chỉ cộng vào Tổng chi thực tế sau khi Kế toán hoàn tất xử lý &amp; đối chiếu ĐNTT · Tổng đã chốt:{' '}
                  <span className="font-mono-tabular font-bold text-slate-900">
                    {formatVND(
                      project.expenses
                        .filter((e) => isExpenseApproved(e))
                        .reduce((s, e) => s + calculateExpenseAfterTax(e), 0)
                    )}
                  </span>
                </>
              )}
            </p>
          </div>

          {canAddOtherExp && (
            <button
              type="button"
              data-testid="toggle-add-other-expense-btn"
              onClick={() => {
                setOtherExpFormError(null);
                setShowOtherExpenseForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showOtherExpenseForm ? 'Đóng biểu mẫu' : 'Thêm Chi phí khác'}</span>
            </button>
          )}
        </div>

        {showOtherExpenseForm && canAddOtherExp && (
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
                  value={otherExpCategory}
                  onChange={(e) =>
                    setOtherExpCategory(e.target.value as ExpenseCategory)
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="Chi phí khác">Chi phí khác</option>
                  <option value="Chi phí quản lý">Chi phí quản lý</option>
                  {canSeeSensitive && (
                    <option value="Chi phí ngoại giao">
                      Chi phí ngoại giao (Bảo mật)
                    </option>
                  )}
                </select>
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

            {/* Thông tin nhận tiền gợi ý cho Phiếu ĐNTT */}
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
                    Hóa đơn / Biên lai / Chứng từ đính kèm (nikkoh_files){' '}
                    {otherExpFlowType === 'PERSONAL_REIMBURSEMENT' && (
                      <span className="text-rose-700">* Bắt buộc với TH3</span>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Có thể chọn nhiều ảnh hóa đơn hoặc file PDF cùng lúc.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingOtherExpReceipt
                      ? 'Đang tải chứng từ...'
                      : '+ Tải lên hóa đơn / chứng từ'}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf"
                    onChange={(e) => void handleOtherExpenseReceiptUpload(e.target.files)}
                    className="hidden"
                  />
                </label>
              </div>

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
              const canLeaderReview =
                !isInactive &&
                canLeaderApproveOtherExpense(currentUser, project, exp) &&
                (exp.workflowStatus === 'PENDING_LEADER_APPROVAL' ||
                  (!exp.workflowStatus && exp.approvalStatus === 'Chờ duyệt'));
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
                      : exp.flowType === 'COMPANY_PREPAID' && exp.workflowStatus !== 'COMPLETED'
                      ? 'border-amber-300 bg-amber-50/40'
                      : exp.workflowStatus === 'NEED_MORE_DOCS' || exp.workflowStatus === 'REJECTED'
                      ? 'border-rose-300 bg-rose-50/40'
                      : !isExpenseApproved(exp) && exp.approvalStatus !== 'Từ chối'
                      ? 'border-amber-200 bg-amber-50/30'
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
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {exp.category}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-semibold">
                          {getOtherExpenseFlowLabel(exp.flowType)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            statusBadge.tone === 'emerald'
                              ? 'bg-emerald-100 text-emerald-800'
                              : statusBadge.tone === 'rose'
                              ? 'bg-rose-100 text-rose-800'
                              : statusBadge.tone === 'purple'
                              ? 'bg-purple-100 text-purple-800'
                              : statusBadge.tone === 'sky'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {statusBadge.label}
                        </span>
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
                      {isEditingTax && (isAccountant || isSuperAdmin) ? (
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
                            (isAccountant || isSuperAdmin) &&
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
                                : 'Duyệt xin chi'}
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
                          Tải bổ sung chứng từ hoàn ứng lên nikkoh_files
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

      {/* MODAL 1: Accountant Add / Edit KT-02 Entry */}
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
          currentUser={currentUser}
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
          onConfirmPaid={async (reqId, payload) => {
            if (!onConfirmPaymentRequestPaid) {
              return { ok: false, error: 'Chức năng xác nhận chi ĐNTT chưa sẵn sàng.' };
            }
            return onConfirmPaymentRequestPaid(project.id, reqId, payload);
          }}
          onOpenRemainderRequest={(remainderId) => setActivePoDnttId(remainderId)}
        />
      )}
    </div>
  );
};
