import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Circle,
  ExternalLink,
  Plus,
  Receipt,
  Search,
  X,
} from 'lucide-react';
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
import { formatVND } from '../../utils/formatters';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateOtherExpense,
  canCreateSupervisorLimitedPo,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  isSiteSupervisor,
} from '../../utils/permissions';
import {
  ConfirmPaymentRequestPaidPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  computePoFinancials,
  getEffectiveContractReviewStatus,
  UpsertPurchaseOrderPayload,
} from '../../utils/purchaseOrders';
import { CreateFieldPoProposalPayload } from '../../utils/siteSupervisorWorkflow';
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
import { FieldPoProposalModal } from '../FieldPoProposalModal';
import { LinkedContractModal } from '../LinkedContractModal';
import { OtherExpenseDnttModal } from '../OtherExpenseDnttModal';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { PoDocumentsHubModal } from '../PoDocumentsHubModal';
import { PurchaseOrderFormModal } from '../PurchaseOrderFormModal';
import { PurchaseOrderPdfModal } from '../PurchaseOrderPdfModal';
import { QuickOtherExpenseModal } from '../QuickOtherExpenseModal';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';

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
  onClearExternalTriggers?: () => void;
  onUpsertPurchaseOrder?: (
    projectId: string,
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePurchaseOrder?: (
    projectId: string,
    poId: string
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
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    projectId: string,
    poId: string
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
  onClearExternalTriggers,
  onUpsertPurchaseOrder,
  onCompletePurchaseOrder,
  onDeletePurchaseOrder,
  onMarkPoInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onJumpToExpensesTab,
  onCreateFieldPoProposal,
  onRejectFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  onCreateThreeFlowExpense,
  onLeaderReviewOtherExpense,
  onAccountantCheckTh3Docs,
  onDirectorReviewTh3Dntt,
  onSaveOtherExpenseDntt,
  onFinalizeOtherExpense,
}) => {
  const roleGroup = resolvePoTabRoleGroup(currentUser);
  const isSupervisor = isSiteSupervisor(currentUser);
  const isAccountant = roleGroup === 'ACCOUNTANT';
  const canCreateLimitedPo = canCreateSupervisorLimitedPo(currentUser, project);
  const canCreateOther = canCreateOtherExpense(currentUser, project);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const canManage = canManagePurchaseOrders(currentUser, project);
  const canEditDntt = canManagePaymentRequests(currentUser, project);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);

  const [activeFilter, setActiveFilter] = useState<PoUnifiedFilterId>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [otherExpenseModalOpen, setOtherExpenseModalOpen] = useState(false);
  const [editingPoId, setEditingPoId] = useState<string | null>(null);
  const [prefillContractor, setPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [prefillFieldProposal, setPrefillFieldProposal] =
    useState<FieldPoProposal | null>(null);
  const [fieldProposalModalOpen, setFieldProposalModalOpen] = useState(false);
  const [rejectingProposal, setRejectingProposal] = useState<FieldPoProposal | null>(null);
  const [rejectProposalReason, setRejectProposalReason] = useState('');
  const [hubPoId, setHubPoId] = useState<string | null>(null);
  const [printPoId, setPrintPoId] = useState<string | null>(null);
  const [contractPoId, setContractPoId] = useState<string | null>(null);
  const [activeDnttId, setActiveDnttId] = useState<string | null>(null);
  const [activeOtherExpenseId, setActiveOtherExpenseId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const pos = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];

  // Reset filter safely when switching role view
  useEffect(() => {
    setActiveFilter('ALL');
  }, [roleGroup, project.id]);

  // Respond to external deep-links (Overview contractor "Lập PO" or KT-02 "[PO: ...]")
  useEffect(() => {
    if (initialPrefillContractor) {
      const existingLinked = pos.find(
        (p) => p.linkedContractorId === initialPrefillContractor.id
      );
      if (existingLinked) {
        setEditingPoId(existingLinked.id);
        setPrefillContractor(null);
      } else {
        setEditingPoId(null);
        setPrefillContractor(initialPrefillContractor);
      }
      setFormOpen(true);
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
        setActiveDnttId(found.id);
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPaymentRequestId, onClearExternalTriggers, paymentRequests]);

  // Unified dataset for single 5-column table
  const allRows = useMemo(
    () => buildUnifiedPoTableRows(project, currentUser),
    [project, currentUser]
  );

  const kpiCards = useMemo(
    () => computeUnifiedPoTabKpis(allRows, roleGroup),
    [allRows, roleGroup]
  );

  const filteredRows = useMemo(
    () => filterUnifiedPoRows(allRows, roleGroup, activeFilter, searchQuery),
    [allRows, roleGroup, activeFilter, searchQuery]
  );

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

  const editingPo = useMemo(
    () => (editingPoId ? pos.find((p) => p.id === editingPoId) ?? null : null),
    [editingPoId, pos]
  );
  const hubPo = useMemo(
    () => (hubPoId ? pos.find((p) => p.id === hubPoId) ?? null : null),
    [hubPoId, pos]
  );
  const printPo = useMemo(
    () => (printPoId ? pos.find((p) => p.id === printPoId) ?? null : null),
    [printPoId, pos]
  );
  const contractPo = useMemo(
    () => (contractPoId ? pos.find((p) => p.id === contractPoId) ?? null : null),
    [contractPoId, pos]
  );
  const activeDntt = useMemo(
    () => (activeDnttId ? paymentRequests.find((r) => r.id === activeDnttId) ?? null : null),
    [activeDnttId, paymentRequests]
  );
  const activeOtherExpense = useMemo(
    () =>
      activeOtherExpenseId
        ? (project.expenses ?? []).find((e) => e.id === activeOtherExpenseId) ?? null
        : null,
    [activeOtherExpenseId, project.expenses]
  );

  const openDnttForInstallment = (poId: string, installmentId: string) => {
    const matched = paymentRequests.find(
      (r) => r.poId === poId && r.installmentId === installmentId
    );
    if (matched) {
      setActiveDnttId(matched.id);
      return;
    }
    setActiveDnttId(`pr-${poId}-${installmentId}`);
  };

  const openCreateNew = (contractor?: ProjectContractor) => {
    setFeedback(null);
    setEditingPoId(null);
    setPrefillFieldProposal(null);
    setPrefillContractor(contractor ?? null);
    setFormOpen(true);
  };

  const openCreateFromProposal = (proposal: FieldPoProposal) => {
    setFeedback(null);
    setEditingPoId(null);
    setPrefillContractor(null);
    setPrefillFieldProposal(proposal);
    setFormOpen(true);
  };

  const openEditPo = (po: PurchaseOrder) => {
    setFeedback(null);
    setPrefillContractor(null);
    setPrefillFieldProposal(null);
    setEditingPoId(po.id);
    setFormOpen(true);
  };

  const handleDeletePo = async (poId: string) => {
    if (!onDeletePurchaseOrder) return;
    const res = await onDeletePurchaseOrder(project.id, poId);
    setHubPoId(null);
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

  const resolveRowPrimaryAction = (row: UnifiedPoRow): PrimaryActionSpec | null => {
    if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
      if (!canManage) return null;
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
      if (row.proposal.status === 'PENDING_PURCHASING' && canManage) {
        return {
          label: row.proposal.isPaidFromAdvance
            ? 'Lập PO lưu hồ sơ (Tạm ứng)'
            : 'Lập PO & ĐNTT từ đề xuất',
          tone: 'slate',
          onClick: () => openCreateFromProposal(row.proposal!),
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
      const fin = computePoFinancials(po);
      const contractRevStatus = getEffectiveContractReviewStatus(po);

      // Accountant priorities: 1) Confirm ĐNTT payout, 2) Approve Contract print
      if (isAccountant) {
        if (row.pendingDntt && canConfirmPaid) {
          return {
            label: 'Xác nhận đi tiền',
            tone: 'emerald',
            onClick: () => setActiveDnttId(row.pendingDntt!.id),
          };
        }
        if (fin.needsContract && contractRevStatus === 'PENDING_ACCOUNTANT') {
          return {
            label: 'Duyệt in Hợp đồng',
            tone: 'amber',
            onClick: () => setContractPoId(po.id),
          };
        }
        return null;
      }

      // Management / Purchasing priorities: 1) Complete PO, 2) Complete Contract, 3) Send ĐNTT
      if (canManage) {
        if (po.status === 'DRAFT') {
          return {
            label: 'Hoàn tất PO / Hợp đồng',
            tone: 'amber',
            onClick: () => openEditPo(po),
          };
        }
        if (
          fin.needsContract &&
          (contractRevStatus === 'DRAFT' ||
            contractRevStatus === 'RETURNED_TO_PURCHASING')
        ) {
          return {
            label:
              contractRevStatus === 'RETURNED_TO_PURCHASING'
                ? 'Sửa & Gửi lại Hợp đồng'
                : 'Hoàn tất PO / Hợp đồng',
            tone: 'amber',
            onClick: () => setContractPoId(po.id),
          };
        }
        if (!po.isPaidFromAdvance && row.draftDntt && canEditDntt) {
          return {
            label: 'Lập & Gửi ĐNTT',
            tone: 'blue',
            onClick: () => setActiveDnttId(row.draftDntt!.id),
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
        return 'bg-emerald-600 hover:bg-emerald-700 text-white';
      case 'amber':
        return 'bg-amber-500 hover:bg-amber-600 text-white';
      case 'blue':
        return 'bg-blue-600 hover:bg-blue-700 text-white';
      default:
        return 'bg-slate-900 hover:bg-slate-800 text-white';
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

  const headerTitle = isSupervisor
    ? 'Đặt hàng (PO) Tổ thợ, Vật tư ngoài & Chi phí'
    : 'Đặt hàng (PO), Hợp đồng & Đề nghị thanh toán';

  return (
    <div className="space-y-4" data-testid="project-purchase-orders-tab">
      {/* Top Header Row: Role Title + Compact Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-slate-900 tracking-tight">
          {headerTitle}
        </h3>

        <div className="flex flex-wrap items-center gap-2">
          {/* MANAGEMENT: Giám đốc / GĐDA / PM / Purchasing */}
          {roleGroup === 'MANAGEMENT' && (
            <>
              {canManage && (
                <button
                  type="button"
                  data-testid="create-po-btn"
                  onClick={() => openCreateNew()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Lập Đơn đặt hàng (PO)</span>
                </button>
              )}
              {canCreateOther && onCreateThreeFlowExpense && (
                <button
                  type="button"
                  data-testid="open-quick-other-expense-btn"
                  onClick={() => setOtherExpenseModalOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Receipt className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span>+ Đề xuất Chi phí ngoài / Hoàn ứng</span>
                </button>
              )}
              {onJumpToExpensesTab && (
                <button
                  type="button"
                  data-testid="jump-to-kt02-btn"
                  onClick={onJumpToExpensesTab}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span>Mở Bảng Công nợ KT-02</span>
                </button>
              )}
            </>
          )}

          {/* ACCOUNTANT */}
          {roleGroup === 'ACCOUNTANT' && (
            <>
              {canManage && (
                <button
                  type="button"
                  data-testid="create-po-btn"
                  onClick={() => openCreateNew()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Lập Đơn đặt hàng (PO)</span>
                </button>
              )}
              {canCreateOther && onCreateThreeFlowExpense && (
                <button
                  type="button"
                  data-testid="open-quick-other-expense-btn"
                  onClick={() => setOtherExpenseModalOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Receipt className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span>+ Đề xuất Chi phí ngoài / Hoàn ứng</span>
                </button>
              )}
              {onJumpToExpensesTab && (
                <button
                  type="button"
                  data-testid="jump-to-kt02-btn"
                  onClick={onJumpToExpensesTab}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span>Mở Bảng Công nợ KT-02</span>
                </button>
              )}
            </>
          )}

          {/* SUPERVISOR */}
          {roleGroup === 'SUPERVISOR' && (
            <>
              {(canCreateLimitedPo || (canProposeFieldPo && onCreateFieldPoProposal)) && (
                <button
                  type="button"
                  data-testid="create-supervisor-po-btn"
                  onClick={() => {
                    if (canProposeFieldPo && onCreateFieldPoProposal) {
                      setFieldProposalModalOpen(true);
                    } else {
                      openCreateNew();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Tạo PO Tổ thợ / Vật tư ngoài</span>
                </button>
              )}
              {canCreateOther && onCreateThreeFlowExpense && (
                <button
                  type="button"
                  data-testid="open-quick-other-expense-btn"
                  onClick={() => setOtherExpenseModalOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Receipt className="w-3.5 h-3.5 shrink-0" />
                  <span>+ Đề xuất Chi phí ngoài / Hoàn ứng</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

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

      {/* Feedback Banner (only on user action result) */}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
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

      {/* Main Unified Container: Filter Pill Tabs + Search + Single 5-Column Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Filter Pill Bar & Search Input */}
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((tab) => {
              const isActive = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`po-filter-${tab.id}`}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.hasRedDot && (
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="po-unified-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm đối tác, nội dung hoặc số PO..."
              className="w-full pl-9 pr-8 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 focus:outline-none text-xs text-slate-800 placeholder:text-slate-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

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
            {/* Desktop: Single Unified 5-Column Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table
                data-testid="po-unified-5col-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-3 px-4 w-[27%]">Đối tác &amp; Nội dung / Số PO</th>
                    <th className="py-3 px-4 text-right w-[18%]">
                      Giá trị &amp; Đề nghị thanh toán
                    </th>
                    <th className="py-3 px-4 w-[20%]">Tiến độ Purchasing</th>
                    <th className="py-3 px-4 w-[19%]">Tiến độ Kế toán &amp; Chứng từ</th>
                    <th className="py-3 px-4 text-right w-[16%]">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => {
                    const primaryAction = resolveRowPrimaryAction(row);
                    const purToneClass =
                      row.purchasingStep.tone === 'emerald'
                        ? 'text-emerald-700 font-semibold'
                        : row.purchasingStep.tone === 'rose'
                        ? 'text-rose-700 font-semibold'
                        : row.purchasingStep.tone === 'amber'
                        ? 'text-amber-700 font-semibold'
                        : 'text-slate-600 font-medium';
                    const acctToneClass =
                      row.accountantStep.tone === 'emerald'
                        ? 'text-emerald-700 font-semibold'
                        : row.accountantStep.tone === 'rose'
                        ? 'text-rose-700 font-semibold'
                        : row.accountantStep.tone === 'amber'
                        ? 'text-amber-700 font-semibold'
                        : row.accountantStep.tone === 'sky'
                        ? 'text-blue-700 font-semibold'
                        : 'text-slate-500';

                    return (
                      <tr
                        key={row.id}
                        id={row.domId}
                        data-testid={`po-unified-row-${row.id}`}
                        className={`align-top transition-colors ${
                          row.hasWarningHighlight
                            ? 'bg-amber-50/35 hover:bg-amber-50/60'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Cột 1: Đối tác & Nội dung / Số PO */}
                        <td className="py-4 px-4">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-bold text-slate-900 text-[13px]">
                              {row.partnerName}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500">
                              · {row.categoryLabel}
                            </span>
                          </div>
                          {row.contactLine && (
                            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                              {row.contactLine}
                            </div>
                          )}
                          <div className="font-mono-tabular text-[11px] text-slate-500 mt-0.5">
                            {row.codeLine}
                          </div>
                          <div className="text-xs text-slate-700 mt-0.5 line-clamp-2">
                            {row.scopeText}
                          </div>
                        </td>

                        {/* Cột 2: Giá trị & Đề nghị thanh toán */}
                        <td className="py-4 px-4 text-right">
                          <div className="font-mono-tabular font-bold text-[13px] text-slate-900 whitespace-nowrap">
                            {formatVND(row.totalAmount)}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-1">
                            {row.paymentConditionText}
                          </div>
                          {row.quoteDelta && (
                            <div
                              data-testid={`po-quote-delta-${row.id}`}
                              className={`text-[11px] font-mono-tabular font-semibold mt-1 whitespace-nowrap ${
                                row.quoteDelta.isProfit
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}
                              title={`Giá chào CĐT: ${formatVND(row.quoteDelta.clientQuotedAmount)}`}
                            >
                              {row.quoteDelta.isProfit
                                ? `Lãi vs chào CĐT: +${formatVND(row.quoteDelta.diffAmount)}`
                                : `Vượt chào CĐT: ${formatVND(row.quoteDelta.diffAmount)}`}
                            </div>
                          )}
                        </td>

                        {/* Cột 3: Tiến độ Purchasing */}
                        <td className="py-4 px-4">
                          <div className={`text-xs ${purToneClass}`}>
                            {row.purchasingStep.statusText}
                          </div>
                          {renderChecklistSteps(row)}
                        </td>

                        {/* Cột 4: Tiến độ Kế toán & Chứng từ */}
                        <td className="py-4 px-4">
                          <div className={`text-xs ${acctToneClass}`}>
                            {row.accountantStep.statusText}
                          </div>
                          {row.accountantStep.subText && (
                            <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                              {row.accountantStep.subText}
                            </div>
                          )}
                        </td>

                        {/* Cột 5: Thao tác (Tối đa 2 nút xếp dọc gọn gàng) */}
                        <td className="py-4 px-4">
                          <div className="flex flex-col items-stretch gap-1.5 w-full min-w-[164px]">
                            {primaryAction && (
                              <button
                                type="button"
                                data-testid={`po-row-primary-${row.id}`}
                                onClick={primaryAction.onClick}
                                className={`w-full min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer text-center ${renderPrimaryButtonClass(
                                  primaryAction.tone
                                )}`}
                              >
                                {primaryAction.label}
                              </button>
                            )}

                            {row.kind === 'PO' && row.po && (
                              <button
                                type="button"
                                data-testid={`po-row-docs-${row.po.id}`}
                                onClick={() => setHubPoId(row.po!.id)}
                                className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer text-center"
                              >
                                Xem PO/HĐ/ĐNTT
                              </button>
                            )}

                            {row.kind === 'OTHER_EXPENSE' && row.expense && (
                              <button
                                type="button"
                                data-testid={`po-row-exp-docs-${row.expense.id}`}
                                onClick={() => setActiveOtherExpenseId(row.expense!.id)}
                                className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer text-center"
                              >
                                Xem chứng từ / ĐNTT
                              </button>
                            )}

                            {row.kind === 'FIELD_PROPOSAL' &&
                              row.proposal &&
                              row.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL' &&
                              canApproveSiteAdvance(currentUser, project) &&
                              onReviewFieldPoProposalAdvance && (
                                <button
                                  type="button"
                                  data-testid={`po-row-pm-redirect-${row.proposal.id}`}
                                  onClick={async () => {
                                    const res = await onReviewFieldPoProposalAdvance(
                                      project.id,
                                      row.proposal!.id,
                                      'REDIRECT_TO_NEW_FUND'
                                    );
                                    if (!res.ok) {
                                      setFeedback({
                                        type: 'err',
                                        text:
                                          res.error ||
                                          'Không thể chuyển đề xuất sang Purchasing.',
                                      });
                                    } else {
                                      setFeedback({
                                        type: 'ok',
                                        text: `Đã từ chối dùng quỹ tạm ứng và đẩy thẳng "${row.proposal!.partnerName}" sang Purchasing lập PO & ĐNTT (Nguồn mới).`,
                                      });
                                    }
                                  }}
                                  className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 text-[11px] font-semibold transition-colors cursor-pointer text-center"
                                >
                                  Từ chối dùng quỹ tạm ứng (Chuyển Purchasing đi tiền mới)
                                </button>
                              )}

                            {row.kind === 'FIELD_PROPOSAL' &&
                              row.proposal &&
                              row.proposal.status === 'PENDING_PURCHASING' &&
                              canManage &&
                              onRejectFieldPoProposal && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRejectingProposal(row.proposal!);
                                    setRejectProposalReason('');
                                  }}
                                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer text-center"
                                >
                                  Từ chối đề xuất
                                </button>
                              )}

                            {row.kind === 'FIELD_PROPOSAL' &&
                              row.proposal &&
                              (row.proposal.idCardFrontUrl || row.proposal.idCardBackUrl) &&
                              !(
                                row.proposal.status === 'PENDING_PURCHASING' &&
                                canManage &&
                                onRejectFieldPoProposal
                              ) && (
                                <a
                                  href={
                                    row.proposal.idCardFrontUrl ||
                                    row.proposal.idCardBackUrl
                                  }
                                  target="_blank"
                                  rel="noreferrer"
                                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>Xem ảnh CCCD</span>
                                </a>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Card View */}
            <div className="lg:hidden divide-y divide-slate-200">
              {filteredRows.map((row) => {
                const primaryAction = resolveRowPrimaryAction(row);
                return (
                  <div
                    key={row.id}
                    id={`${row.domId}-mobile`}
                    className="p-4 space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900">
                          {row.partnerName}
                        </div>
                        {row.contactLine && (
                          <div className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                            {row.contactLine}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {row.categoryLabel} · {row.codeLine}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono-tabular font-bold text-sm text-slate-900">
                          {formatVND(row.totalAmount)}
                        </div>
                        {row.quoteDelta && (
                          <div
                            className={`text-[11px] font-mono-tabular font-semibold mt-0.5 ${
                              row.quoteDelta.isProfit
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {row.quoteDelta.isProfit
                              ? `Lãi +${formatVND(row.quoteDelta.diffAmount)}`
                              : `Lỗ ${formatVND(row.quoteDelta.diffAmount)}`}
                          </div>
                        )}
                      </div>
                    </div>

                    <p className="text-slate-700">{row.scopeText}</p>
                    <div className="text-[11px] text-slate-600">
                      {row.paymentConditionText}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-400 block">
                          Tiến độ Purchasing
                        </span>
                        <span className="text-xs font-semibold text-slate-800">
                          {row.purchasingStep.statusText}
                        </span>
                        {renderChecklistSteps(row)}
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold text-slate-400 block">
                          Tiến độ Kế toán &amp; Chứng từ
                        </span>
                        <span className="text-xs font-semibold text-slate-800">
                          {row.accountantStep.statusText}
                        </span>
                        {row.accountantStep.subText && (
                          <span className="block text-[11px] text-slate-500 mt-0.5">
                            {row.accountantStep.subText}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 pt-1">
                      {primaryAction && (
                        <button
                          type="button"
                          onClick={primaryAction.onClick}
                          className={`w-full min-h-[42px] px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${renderPrimaryButtonClass(
                            primaryAction.tone
                          )}`}
                        >
                          {primaryAction.label}
                        </button>
                      )}
                      {row.kind === 'PO' && row.po && (
                        <button
                          type="button"
                          onClick={() => setHubPoId(row.po!.id)}
                          className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold cursor-pointer"
                        >
                          Xem PO/HĐ/ĐNTT
                        </button>
                      )}
                      {row.kind === 'OTHER_EXPENSE' && row.expense && (
                        <button
                          type="button"
                          onClick={() => setActiveOtherExpenseId(row.expense!.id)}
                          className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold cursor-pointer"
                        >
                          Xem chứng từ / ĐNTT
                        </button>
                      )}
                      {row.kind === 'FIELD_PROPOSAL' &&
                        row.proposal &&
                        row.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL' &&
                        canApproveSiteAdvance(currentUser, project) &&
                        onReviewFieldPoProposalAdvance && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onReviewFieldPoProposalAdvance(
                                project.id,
                                row.proposal!.id,
                                'REDIRECT_TO_NEW_FUND'
                              );
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text:
                                    res.error ||
                                    'Không thể chuyển đề xuất sang Purchasing.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: `Đã từ chối dùng quỹ tạm ứng và đẩy thẳng "${row.proposal!.partnerName}" sang Purchasing lập PO & ĐNTT (Nguồn mới).`,
                                });
                              }
                            }}
                            className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-amber-400 bg-amber-50 text-amber-950 text-xs font-semibold cursor-pointer"
                          >
                            Từ chối dùng quỹ tạm ứng (Chuyển Purchasing đi tiền mới)
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* HUB MODAL: Xem PO / Hợp đồng (Times New Roman) / Phiếu ĐNTT + Sửa / Xóa */}
      {hubPo && (
        <PoDocumentsHubModal
          po={hubPo}
          paymentRequests={paymentRequests}
          canManage={canManage}
          canDelete={
            canManage &&
            (!hubPo.installments.some((i) => i.isPaid) ||
              currentUser.role === 'SUPER_ADMIN')
          }
          onClose={() => setHubPoId(null)}
          onOpenPoPdf={() => {
            const id = hubPo.id;
            setHubPoId(null);
            setPrintPoId(id);
          }}
          onOpenContract={() => {
            const id = hubPo.id;
            setHubPoId(null);
            setContractPoId(id);
          }}
          onOpenDntt={(installmentId) => {
            const id = hubPo.id;
            setHubPoId(null);
            openDnttForInstallment(id, installmentId);
          }}
          onEditPo={() => {
            const target = hubPo;
            setHubPoId(null);
            openEditPo(target);
          }}
          onDeletePo={() => handleDeletePo(hubPo.id)}
        />
      )}

      {/* MODAL: Create / Edit PO */}
      {formOpen && (
        <PurchaseOrderFormModal
          project={project}
          currentUser={currentUser}
          partnerDirectory={partnerDirectory}
          editingPo={editingPo}
          prefillContractor={prefillContractor}
          prefillFieldProposal={prefillFieldProposal}
          restrictedPartnerTypes={
            isSupervisor ? ['LABOR', 'SUPPLIER'] : undefined
          }
          onClose={() => {
            setFormOpen(false);
            setEditingPoId(null);
            setPrefillContractor(null);
            setPrefillFieldProposal(null);
          }}
          onSave={async (payload) => {
            if (!onUpsertPurchaseOrder) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
            }
            const res = await onUpsertPurchaseOrder(project.id, payload);
            if (res.ok && res.purchaseOrder) {
              setEditingPoId(res.purchaseOrder.id);
              setPrefillContractor(null);
              setPrefillFieldProposal(null);
            }
            return res;
          }}
          onCompletePo={
            onCompletePurchaseOrder
              ? (poId) => onCompletePurchaseOrder(project.id, poId)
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
          onOpenPrintPreview={(po) => {
            setFormOpen(false);
            setPrintPoId(po.id);
          }}
          onOpenLinkedContract={(po) => {
            setFormOpen(false);
            setContractPoId(po.id);
          }}
          onOpenPaymentRequest={(po, instId) => {
            setFormOpen(false);
            openDnttForInstallment(po.id, instId);
          }}
        />
      )}

      {/* MODAL: PO Print PDF */}
      {printPo && (
        <PurchaseOrderPdfModal
          project={project}
          po={printPo}
          companyLogoUrl={companyLogoUrl}
          canManage={canManage}
          onClose={() => setPrintPoId(null)}
          onEdit={
            canManage
              ? () => {
                  const targetId = printPo.id;
                  setPrintPoId(null);
                  setEditingPoId(targetId);
                  setFormOpen(true);
                }
              : undefined
          }
          onCompletePo={
            canManage && onCompletePurchaseOrder
              ? async () => {
                  await onCompletePurchaseOrder(project.id, printPo.id);
                }
              : undefined
          }
          onOpenContract={() => {
            const targetId = printPo.id;
            setPrintPoId(null);
            setContractPoId(targetId);
          }}
          onOpenDntt={
            !printPo.isPaidFromAdvance && printPo.installments?.[0]?.id
              ? () => {
                  const targetPoId = printPo.id;
                  const firstInstId = printPo.installments[0].id;
                  setPrintPoId(null);
                  openDnttForInstallment(targetPoId, firstInstId);
                }
              : undefined
          }
        />
      )}

      {/* MODAL: Linked Contract (Times New Roman 12pt, clean white PDF print) */}
      {contractPo && (
        <LinkedContractModal
          project={project}
          po={contractPo}
          currentUser={currentUser}
          canManage={canManage}
          onClose={() => setContractPoId(null)}
          onOpenPo={() => {
            const targetId = contractPo.id;
            setContractPoId(null);
            setPrintPoId(targetId);
          }}
          onOpenDntt={
            !contractPo.isPaidFromAdvance && contractPo.installments?.[0]?.id
              ? () => {
                  const targetPoId = contractPo.id;
                  const firstInstId = contractPo.installments[0].id;
                  setContractPoId(null);
                  openDnttForInstallment(targetPoId, firstInstId);
                }
              : undefined
          }
          onSaveContract={async (updates) => {
            if (!onUpdateLinkedContract) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu hợp đồng.' };
            }
            return onUpdateLinkedContract(project.id, contractPo.id, updates);
          }}
          onCompleteContract={async () => {
            if (!onCompleteLinkedContract) {
              return { ok: false, error: 'Chưa kết nối thao tác gửi hợp đồng sang Kế toán.' };
            }
            return onCompleteLinkedContract(project.id, contractPo.id);
          }}
          onAccountantApprovePrint={
            onAccountantApproveContractPrint
              ? () => onAccountantApproveContractPrint(project.id, contractPo.id)
              : undefined
          }
          onAccountantReturn={
            onAccountantReturnContract
              ? (reason) => onAccountantReturnContract(project.id, contractPo.id, reason)
              : undefined
          }
        />
      )}

      {/* MODAL: PO Payment Request (ĐNTT) */}
      {activeDntt && (
        <PaymentRequestPdfModal
          project={project}
          paymentRequest={activeDntt}
          currentUser={currentUser}
          companyLogoUrl={companyLogoUrl}
          canEdit={canEditDntt}
          onClose={() => setActiveDnttId(null)}
          onOpenPo={() => {
            const targetPoId = activeDntt.poId;
            setActiveDnttId(null);
            setPrintPoId(targetPoId);
          }}
          onOpenContract={(() => {
            const targetPo = (project.purchaseOrders ?? []).find(
              (p) => p.id === activeDntt.poId
            );
            if (!targetPo || !computePoFinancials(targetPo).needsContract) {
              return undefined;
            }
            return () => {
              setActiveDnttId(null);
              setContractPoId(targetPo.id);
            };
          })()}
          onSaveDetails={async (reqId, updates) => {
            if (!onUpsertPaymentRequest) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu ĐNTT.' };
            }
            return onUpsertPaymentRequest(project.id, reqId, updates);
          }}
          onCompleteRequest={async (reqId) => {
            if (!onCompletePaymentRequest) {
              return { ok: false, error: 'Chưa kết nối thao tác gửi ĐNTT sang Kế toán.' };
            }
            return onCompletePaymentRequest(project.id, reqId);
          }}
          onAccountantApprovePrint={
            onAccountantApprovePaymentRequestPrint
              ? (reqId) => onAccountantApprovePaymentRequestPrint(project.id, reqId)
              : undefined
          }
          onAccountantReturn={
            onAccountantReturnPaymentRequest
              ? (reqId, reason) =>
                  onAccountantReturnPaymentRequest(project.id, reqId, reason)
              : undefined
          }
          onConfirmPaid={async (reqId, payload) => {
            if (!onConfirmPaymentRequestPaid) {
              return { ok: false, error: 'Chưa kết nối thao tác xác nhận thanh toán ĐNTT.' };
            }
            return onConfirmPaymentRequestPaid(project.id, reqId, payload);
          }}
          onOpenRemainderRequest={(remainderId) => {
            setActiveDnttId(remainderId);
          }}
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

      {/* MODAL: Field PO Proposal (for Supervisor fallback) */}
      {fieldProposalModalOpen && onCreateFieldPoProposal && (
        <FieldPoProposalModal
          project={project}
          currentUser={currentUser}
          partnerDirectory={partnerDirectory}
          onClose={() => setFieldProposalModalOpen(false)}
          onSubmit={async (payload) => {
            const res = await onCreateFieldPoProposal(project.id, payload);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: 'Đã gửi đề xuất thanh toán Tổ thợ / Vật tư ngoài sang Purchasing.',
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
    </div>
  );
};
