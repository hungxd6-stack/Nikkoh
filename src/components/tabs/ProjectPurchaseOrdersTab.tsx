import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSignature,
  FileText,
  Filter,
  HardHat,
  Lock,
  Package,
  Pencil,
  Phone,
  Plus,
  Printer,
  Receipt,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import {
  ExpenseItem,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  PaymentRequest,
  PoPartnerType,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { calculateExpenseAfterTax } from '../../utils/calculations';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  canCreateFieldPoProposal,
  canCreateOtherExpense,
  canCreateSupervisorLimitedPo,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  isSiteSupervisor,
} from '../../utils/permissions';
import { evaluatePurchaseOrdersTabAlerts } from '../../utils/projectAlerts';
import {
  ConfirmPaymentRequestPaidPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  computePoFinancials,
  formatPoDisplayNumber,
  getContractTemplateType,
  getEffectiveContractReviewStatus,
  getPartnerTypeLabel,
  PO_CONTRACT_THRESHOLD_VND,
  UpsertPurchaseOrderPayload,
} from '../../utils/purchaseOrders';
import { CreateFieldPoProposalPayload } from '../../utils/siteSupervisorWorkflow';
import {
  CreateThreeFlowExpensePayload,
  getOtherExpenseFlowLabel,
  getOtherExpenseStatusBadge,
} from '../../utils/otherExpenses';
import {
  computeContractorPriceDelta,
  formatContractorPaymentRequirement,
} from '../../utils/subcontractors';
import { FieldPoProposalModal } from '../FieldPoProposalModal';
import { LinkedContractModal } from '../LinkedContractModal';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { PurchaseOrderFormModal } from '../PurchaseOrderFormModal';
import { PurchaseOrderPdfModal } from '../PurchaseOrderPdfModal';
import { QuickOtherExpenseModal } from '../QuickOtherExpenseModal';
import { scrollToAndHighlightDomId, TabAlertBanner } from '../TabAlertBanner';

interface ProjectPurchaseOrdersTabProps {
  project: Project;
  currentUser: UserAccount;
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
  onCreateThreeFlowExpense?: (
    projectId: string,
    payload: CreateThreeFlowExpensePayload
  ) =>
    | Promise<{ ok: boolean; error?: string; expense?: ExpenseItem }>
    | { ok: boolean; error?: string; expense?: ExpenseItem };
}

type PoTabFilterId = 'ALL' | PoPartnerType | 'OTHER_EXPENSE';

function formatShortDayMonthAndRelative(iso?: string): {
  shortDate: string;
  relativeText: string;
} | null {
  if (!iso) return null;
  const parsed = new Date(iso.length === 10 ? `${iso}T08:00:00` : iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const shortDate = `${dd}/${mm}`;
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate()
  ).getTime();
  const diffDays = Math.floor((startToday - startTarget) / (24 * 60 * 60 * 1000));
  const relativeText =
    diffDays <= 0
      ? 'hôm nay'
      : diffDays === 1
      ? '1 ngày trước'
      : `${diffDays} ngày trước`;
  return { shortDate, relativeText };
}

export const ProjectPurchaseOrdersTab: React.FC<ProjectPurchaseOrdersTabProps> = ({
  project,
  currentUser,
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
  onCreateThreeFlowExpense,
}) => {
  const isSupervisor = isSiteSupervisor(currentUser);
  const canCreateLimitedPo = canCreateSupervisorLimitedPo(currentUser, project);
  const canCreateOther = canCreateOtherExpense(currentUser, project);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const canManage = canManagePurchaseOrders(currentUser, project);
  const canEditDntt = canManagePaymentRequests(currentUser, project);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);

  const [partnerFilter, setPartnerFilter] = useState<PoTabFilterId>('ALL');
  const [formOpen, setFormOpen] = useState(false);
  const [otherExpenseModalOpen, setOtherExpenseModalOpen] = useState(false);
  const [editingPoId, setEditingPoId] = useState<string | null>(null);
  const [prefillContractor, setPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [prefillFieldProposal, setPrefillFieldProposal] =
    useState<FieldPoProposal | null>(null);
  const [fieldProposalModalOpen, setFieldProposalModalOpen] = useState(false);
  const [rejectingProposalId, setRejectingProposalId] = useState<string | null>(null);
  const [rejectProposalReason, setRejectProposalReason] = useState('');
  const [printPoId, setPrintPoId] = useState<string | null>(null);
  const [contractPoId, setContractPoId] = useState<string | null>(null);
  const [confirmDeletePoId, setConfirmDeletePoId] = useState<string | null>(null);
  const [activeDnttId, setActiveDnttId] = useState<string | null>(null);
  const [dnttStatusFilter, setDnttStatusFilter] = useState<
    'ALL' | 'COMPLETED' | 'DRAFT' | 'PAID'
  >('ALL');
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const pos = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];
  const allProposals = project.fieldPoProposals ?? [];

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
        setPartnerFilter('ALL');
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
        setDnttStatusFilter('ALL');
        setActiveDnttId(found.id);
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPaymentRequestId, onClearExternalTriggers, paymentRequests]);

  const tabAlerts = useMemo(
    () => evaluatePurchaseOrdersTabAlerts(project, currentUser),
    [project, currentUser]
  );

  const visibleProposals = useMemo(() => {
    if (!isSupervisor) return allProposals;
    return allProposals.filter((p) => p.createdById === currentUser.id);
  }, [allProposals, isSupervisor, currentUser.id]);

  const visiblePos = useMemo(() => {
    if (!isSupervisor) return pos;
    const myProposalIds = new Set(visibleProposals.map((p) => p.id));
    return pos.filter(
      (p) =>
        p.partnerType !== 'SUBCONTRACTOR' &&
        ((p.linkedFieldProposalId && myProposalIds.has(p.linkedFieldProposalId)) ||
          p.createdById === currentUser.id)
    );
  }, [isSupervisor, pos, visibleProposals, currentUser.id]);

  const visibleOtherExpenses = useMemo(() => {
    const active = (project.expenses ?? []).filter(
      (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
    );
    if (!isSupervisor) return active;
    return active.filter(
      (e) => e.enteredBy === currentUser.name || e.recipientName === currentUser.name
    );
  }, [project.expenses, isSupervisor, currentUser.name]);

  const filteredPos = useMemo(() => {
    if (partnerFilter === 'OTHER_EXPENSE') return [];
    if (partnerFilter === 'ALL') return visiblePos;
    return visiblePos.filter((p) => p.partnerType === partnerFilter);
  }, [visiblePos, partnerFilter]);

  const unlinkedContractors = useMemo(() => {
    const linkedIds = new Set(
      pos.map((p) => p.linkedContractorId).filter(Boolean)
    );
    return (project.contractors ?? []).filter(
      (c) => c.name.trim() && !linkedIds.has(c.id)
    );
  }, [pos, project.contractors]);

  const summary = useMemo(() => {
    let totalPoValue = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    let contractRequiredCount = 0;
    let completedContractsCount = 0;

    for (const po of pos) {
      const fin = computePoFinancials(po);
      totalPoValue += fin.totalAmount;
      totalPaid += fin.paidTotal;
      totalRemaining += fin.finalSettlementRemainingPayable;
      if (fin.needsContract) {
        contractRequiredCount += 1;
        if (po.contractStatus === 'COMPLETED') {
          completedContractsCount += 1;
        }
      }
    }

    return {
      count: pos.length,
      totalPoValue,
      totalPaid,
      totalRemaining,
      contractRequiredCount,
      completedContractsCount,
    };
  }, [pos]);

  const editingPo = useMemo(
    () => (editingPoId ? pos.find((p) => p.id === editingPoId) ?? null : null),
    [editingPoId, pos]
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
  const dnttEligibleRequests = useMemo(() => {
    const advancePoIds = new Set(
      pos.filter((p) => p.isPaidFromAdvance).map((p) => p.id)
    );
    return paymentRequests.filter((r) => !advancePoIds.has(r.poId));
  }, [paymentRequests, pos]);

  const filteredDntts = useMemo(() => {
    if (dnttStatusFilter === 'ALL') return dnttEligibleRequests;
    return dnttEligibleRequests.filter((r) => r.status === dnttStatusFilter);
  }, [dnttEligibleRequests, dnttStatusFilter]);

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
    setConfirmDeletePoId(null);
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

  const handleQuickCompletePo = async (po: PurchaseOrder) => {
    if (!onCompletePurchaseOrder) return;
    const res = await onCompletePurchaseOrder(project.id, po.id);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể xác nhận hoàn thành PO.',
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã chốt hoàn thành PO ${formatPoDisplayNumber(po.poNumber, po.revision)}.`,
    });
  };

  const renderPartnerIcon = (type: PoPartnerType) => {
    if (type === 'LABOR') return <HardHat className="w-3.5 h-3.5 text-amber-700 shrink-0" />;
    if (type === 'SUPPLIER') return <Package className="w-3.5 h-3.5 text-blue-700 shrink-0" />;
    return <Building2 className="w-3.5 h-3.5 text-slate-700 shrink-0" />;
  };

  const hasContractDetailsStarted = (po: PurchaseOrder): boolean => {
    if (po.contractStatus === 'COMPLETED') return true;
    const type = getContractTemplateType(po.partnerType);
    if (type === 'HDTC') {
      return Boolean(
        po.hdtcData &&
          ((po.hdtcData.boqItems?.length ?? 0) > 0 || po.hdtcData.contractDate)
      );
    }
    return Boolean(
      po.hdgktgData &&
        ((po.hdgktgData.boqItems?.length ?? 0) > 0 || po.hdgktgData.contractDate)
    );
  };

  return (
    <div className="space-y-5" data-testid="project-purchase-orders-tab">
      <TabAlertBanner
        alerts={tabAlerts}
        onJumpToAlert={(alert) => scrollToAndHighlightDomId(alert.targetDomId)}
      />

      {/* Header & KPI Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">
            Đặt hàng (PO) &amp; Hợp đồng
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <button
                type="button"
                data-testid="create-po-btn"
                onClick={() => openCreateNew()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>+ Lập Đơn đặt hàng (PO)</span>
              </button>
            )}
            {canCreateLimitedPo && !canManage && (
              <button
                type="button"
                data-testid="create-supervisor-po-btn"
                onClick={() => openCreateNew()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>+ Tạo PO Tổ thợ / Vật tư ngoài</span>
              </button>
            )}
            {canCreateOther && onCreateThreeFlowExpense && (
              <button
                type="button"
                data-testid="open-quick-other-expense-btn"
                onClick={() => setOtherExpenseModalOpen(true)}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Receipt className="w-4 h-4 shrink-0" />
                <span>+ Đề xuất Chi phí ngoài / Hoàn ứng</span>
              </button>
            )}
            {canProposeFieldPo && onCreateFieldPoProposal && isSupervisor && (
              <button
                type="button"
                data-testid="open-field-po-proposal-btn"
                onClick={() => setFieldProposalModalOpen(true)}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5 shrink-0" />
                <span>Gửi đề xuất Purchasing</span>
              </button>
            )}
            {onJumpToExpensesTab && (
              <button
                type="button"
                onClick={onJumpToExpensesTab}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>
                  {isSupervisor ? 'Tạm ứng & Hoàn ứng' : 'Mở KT-02'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Clean KPI Cards (hidden for SITE_SUPERVISOR) */}
        {!isSupervisor && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Tổng giá trị PO (sau VAT)</span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {formatVND(summary.totalPoValue)}
              </span>
              <span className="text-[11px] text-slate-500">{summary.count} PO</span>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Đã thanh toán thực tế</span>
              <span className="font-mono-tabular font-bold text-sm text-emerald-700 mt-1 block">
                {formatVND(summary.totalPaid)}
              </span>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Còn lại phải trả</span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {formatVND(summary.totalRemaining)}
              </span>
            </div>

            <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/60">
              <span className="text-amber-900 block">
                Hợp đồng (&gt; {formatVND(PO_CONTRACT_THRESHOLD_VND)})
              </span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {summary.completedContractsCount} / {summary.contractRequiredCount} hoàn tất
              </span>
            </div>
          </div>
        )}

        {/* 5 Category Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
              <Filter className="w-3.5 h-3.5" />
              Phân loại:
            </span>
            {(
              [
                {
                  id: 'ALL' as const,
                  label: `Tất cả (${visiblePos.length + visibleOtherExpenses.length})`,
                },
                ...(!isSupervisor
                  ? [
                      {
                        id: 'SUBCONTRACTOR' as const,
                        label: `Nhà thầu phụ (${visiblePos.filter((p) => p.partnerType === 'SUBCONTRACTOR').length})`,
                      },
                    ]
                  : []),
                {
                  id: 'SUPPLIER' as const,
                  label: `Nhà cung cấp (${visiblePos.filter((p) => p.partnerType === 'SUPPLIER').length})`,
                },
                {
                  id: 'LABOR' as const,
                  label: `Nhân công (${visiblePos.filter((p) => p.partnerType === 'LABOR').length})`,
                },
                {
                  id: 'OTHER_EXPENSE' as const,
                  label: `Chi phí ngoài (${visibleOtherExpenses.length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`po-filter-${opt.id}`}
                onClick={() => setPartnerFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  partnerFilter === opt.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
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

      {/* Flow 1: Đề xuất thanh toán Tổ thợ / Vật tư ngoài từ Giám sát (chỉ hiện khi có dữ liệu) */}
      {visibleProposals.length > 0 && partnerFilter !== 'OTHER_EXPENSE' && (
        <div
          id="field-po-proposals-panel"
          data-testid="field-po-proposals-panel"
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              Đề xuất Tổ thợ / Vật tư ngoài gửi Purchasing ({visibleProposals.length})
            </h4>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
              {visibleProposals.map((prop) => {
                const linkedAdvance = prop.linkedAdvanceId
                  ? (project.siteAdvances ?? []).find(
                      (a) => a.id === prop.linkedAdvanceId
                    )
                  : undefined;
                const linkedPo = prop.linkedPoId
                  ? pos.find((p) => p.id === prop.linkedPoId)
                  : undefined;

                return (
                  <div
                    key={prop.id}
                    id={`alert-target-field-proposal-${prop.id}`}
                    data-testid={`field-proposal-row-${prop.id}`}
                    className="py-3 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold">
                          {prop.targetType === 'LABOR'
                            ? 'Tổ thợ / Nhân công'
                            : 'Cửa hàng vật tư'}
                        </span>
                        <span className="font-bold text-slate-900">
                          {prop.partnerName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            prop.isPaidFromAdvance
                              ? 'bg-blue-100 text-blue-900'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {prop.isPaidFromAdvance
                            ? 'Đã thanh toán bằng nguồn Tạm ứng — KHÔNG lập ĐNTT'
                            : 'Chưa tạm ứng — Lập PO & ĐNTT mới'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            prop.status === 'PO_CREATED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : prop.status === 'REJECTED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-sky-100 text-sky-900'
                          }`}
                        >
                          {prop.status === 'PO_CREATED'
                            ? `Đã lập PO${
                                linkedPo
                                  ? ` (${formatPoDisplayNumber(
                                      linkedPo.poNumber,
                                      linkedPo.revision
                                    )})`
                                  : ''
                              }`
                            : prop.status === 'REJECTED'
                            ? 'Từ chối'
                            : 'Chờ Purchasing lập PO'}
                        </span>
                      </div>

                      <div className="text-slate-700">
                        Hạng mục: <strong>{prop.workScope}</strong> · Giá trị đề xuất:{' '}
                        <strong className="font-mono-tabular text-slate-900">
                          {formatVND(prop.amount)}
                        </strong>{' '}
                        · {prop.hasInvoice ? 'Có hóa đơn (VAT 8%)' : 'Không hóa đơn (VAT 0%)'}
                      </div>

                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                        <span>Người gửi: {prop.createdByName}</span>
                        <span>· SĐT: {prop.phone}</span>
                        <span>· CCCD: {prop.idCardNumber}</span>
                        {prop.idCardFrontUrl && (
                          <a
                            href={prop.idCardFrontUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-blue-700 hover:underline font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            CCCD mặt trước
                          </a>
                        )}
                        {prop.idCardBackUrl && (
                          <a
                            href={prop.idCardBackUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-blue-700 hover:underline font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            CCCD mặt sau
                          </a>
                        )}
                        {linkedAdvance && (
                          <span className="text-blue-800 font-semibold">
                            · Khoản tạm ứng: {linkedAdvance.description}
                          </span>
                        )}
                      </div>

                      {prop.status === 'REJECTED' && prop.rejectionReason && (
                        <div className="text-[11px] text-rose-700 font-semibold">
                          Lý do từ chối: {prop.rejectionReason}
                        </div>
                      )}
                    </div>

                    {prop.status === 'PENDING_PURCHASING' && canManage && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {rejectingProposalId === prop.id && onRejectFieldPoProposal ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={rejectProposalReason}
                              onChange={(e) => setRejectProposalReason(e.target.value)}
                              placeholder="Lý do từ chối..."
                              className="px-2.5 py-1.5 rounded border border-rose-300 bg-white text-xs"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onRejectFieldPoProposal(
                                  project.id,
                                  prop.id,
                                  rejectProposalReason
                                );
                                if (!res.ok) {
                                  setFeedback({
                                    type: 'err',
                                    text: res.error || 'Không thể từ chối đề xuất.',
                                  });
                                } else {
                                  setRejectingProposalId(null);
                                  setRejectProposalReason('');
                                }
                              }}
                              className="px-2.5 py-1.5 rounded bg-rose-700 text-white font-semibold cursor-pointer"
                            >
                              Xác nhận
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectingProposalId(null)}
                              className="px-2 py-1.5 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <>
                            {onRejectFieldPoProposal && (
                              <button
                                type="button"
                                onClick={() => setRejectingProposalId(prop.id)}
                                className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Từ chối
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`create-po-from-proposal-${prop.id}`}
                              onClick={() => openCreateFromProposal(prop)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Lập PO từ đề xuất</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
        </div>
      )}

      {/* Quick Launch from Contractors in Overview who don't have a PO yet */}
      {canManage && unlinkedContractors.length > 0 && partnerFilter !== 'OTHER_EXPENSE' && (
        <div
          data-testid="unlinked-contractors-queue"
          className="bg-white border border-amber-200 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-amber-900">
              Nhà thầu chờ Purchasing lập PO / HĐ ({unlinkedContractors.length})
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {unlinkedContractors.map((ctr) => {
              const delta = computeContractorPriceDelta(ctr);
              const paymentReq = formatContractorPaymentRequirement(ctr);
              const isWaiting = ctr.status === 'Chờ Purchasing xử lý';
              return (
                <div
                  key={ctr.id}
                  id={`alert-target-unlinked-ctr-${ctr.id}`}
                  data-testid={`unlinked-contractor-card-${ctr.id}`}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                    isWaiting
                      ? 'border-amber-300 bg-amber-50/50'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">{ctr.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                          isWaiting
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {ctr.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      {ctr.trade || 'Hạng mục dự kiến'} ·{' '}
                      <span className="font-mono-tabular font-bold text-slate-900">
                        {formatVND(ctr.quotedAmount)}
                      </span>
                      {delta.kind === 'SAVED' && (
                        <span className="ml-1.5 text-emerald-700 font-semibold font-mono-tabular">
                          (Tiết kiệm {formatVND(delta.absDiffAmount)})
                        </span>
                      )}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3 text-slate-400" />
                        {ctr.contactPerson || 'Chưa có người LH'}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {ctr.contactPhone || 'Chưa có SĐT'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-800 font-semibold">
                        {paymentReq}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`create-po-from-ctr-${ctr.id}`}
                    onClick={() => openCreateNew(ctr)}
                    className="px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    Lập PO ngay
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main PO Table / Mobile Cards */}
      {partnerFilter !== 'OTHER_EXPENSE' && (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredPos.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có Đơn đặt hàng (PO) nào trong bộ lọc này.
          </div>
        ) : (
          <>
            {/* Desktop Table with 2-Column Visual Progress (Purchasing & Accountant) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="py-3 px-3 min-w-[165px]">Số PO &amp; Ngày lập</th>
                    <th className="py-3 px-3 min-w-[185px]">Đối tác &amp; Phạm vi</th>
                    <th className="py-3 px-3 text-right min-w-[165px]">
                      Giá trị &amp; Đợt TT
                    </th>
                    <th className="py-3 px-3 min-w-[205px]">Tiến độ Purchasing</th>
                    <th className="py-3 px-3 min-w-[185px]">Tiến độ Kế toán</th>
                    <th className="py-3 px-3 text-right min-w-[215px]">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPos.map((po) => {
                    const fin = computePoFinancials(po);
                    const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
                    const templateType = getContractTemplateType(po.partnerType);
                    const contractLabel =
                      templateType === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC';
                    const paidCount = po.installments.filter((i) => i.isPaid).length;
                    const hasEdited = po.postCompletionEditedFields.length > 0;
                    const hasContractEdited =
                      po.contractPostCompletionEditedFields.length > 0;
                    const canDeleteRow =
                      canManage &&
                      (!po.installments.some((i) => i.isPaid) ||
                        currentUser.role === 'SUPER_ADMIN');
                    const contractButtonLabel = hasContractDetailsStarted(po)
                      ? `Mở ${contractLabel}`
                      : 'Tạo hợp đồng';
                    const poDntts = paymentRequests.filter((r) => r.poId === po.id);
                    const sentOrPaidDntt = poDntts.find(
                      (r) => r.status === 'COMPLETED' || r.status === 'PAID'
                    );
                    const pendingAcctDntt = poDntts.find((r) => r.status === 'COMPLETED');
                    const latestPaidDntt = poDntts.find((r) => r.status === 'PAID');
                    const contractRevStatus = getEffectiveContractReviewStatus(po);
                    const purSentInfo = formatShortDayMonthAndRelative(
                      po.purchasingSentAt || po.createdAt
                    );
                    const purDone =
                      po.status === 'COMPLETED' &&
                      (!fin.needsContract ||
                        contractRevStatus === 'PENDING_ACCOUNTANT' ||
                        contractRevStatus === 'APPROVED_FOR_PRINT') &&
                      (po.isPaidFromAdvance || Boolean(sentOrPaidDntt));
                    const purDoneDateInfo = formatShortDayMonthAndRelative(
                      sentOrPaidDntt?.accountantSentAt ||
                        po.contractSubmittedToAccountantAt ||
                        po.completedAt
                    );
                    const acctSentInfo = formatShortDayMonthAndRelative(
                      pendingAcctDntt?.accountantSentAt ||
                        pendingAcctDntt?.completedAt ||
                        po.contractSubmittedToAccountantAt ||
                        po.accountantSentAt
                    );
                    const acctPaidInfo = formatShortDayMonthAndRelative(
                      latestPaidDntt?.paidDate || latestPaidDntt?.paidAt
                    );
                    const acctApprovedInfo = formatShortDayMonthAndRelative(
                      po.contractApprovedAt
                    );
                    const acctReturnedInfo = formatShortDayMonthAndRelative(
                      po.contractReturnedAt
                    );

                    return (
                      <tr
                        key={po.id}
                        id={`alert-target-po-${po.id}`}
                        className={`align-top transition-colors ${
                          hasEdited || hasContractEdited
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-3 px-3">
                          <div className="font-mono-tabular font-bold text-slate-900">
                            {poDisplay}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                            Ngày PO: {formatDateVN(po.poDate)}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {po.revision > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-700 font-mono-tabular text-[10px] font-bold">
                                Rev.{String(po.revision).padStart(2, '0')}
                              </span>
                            )}
                            {hasEdited && (
                              <button
                                type="button"
                                onClick={() => setPrintPoId(po.id)}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold cursor-pointer"
                              >
                                <AlertTriangle className="w-3 h-3 text-amber-700" />
                                Sửa sau HT ({po.postCompletionEditedFields.length})
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-start gap-1.5">
                            {renderPartnerIcon(po.partnerType)}
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900">
                                {po.partnerName}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {getPartnerTypeLabel(po.partnerType)}
                                {po.partnerCode ? ` · ${po.partnerCode}` : ''}
                              </div>
                              <div className="text-[11px] text-slate-700 font-medium line-clamp-2 mt-0.5">
                                {po.workScope}
                              </div>
                              {(po.startDate || po.endDate) && (
                                <div className="text-[10px] text-slate-400 font-mono-tabular mt-0.5">
                                  {formatDateVN(po.startDate)} → {formatDateVN(po.endDate)}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-tabular">
                          <div className="font-bold text-slate-900">
                            {formatVND(fin.totalAmount)}
                          </div>
                          <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                            Đã chi: {formatVND(fin.paidTotal)} ({paidCount}/
                            {po.installments.length} đợt)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Còn lại: {formatVND(fin.finalSettlementRemainingPayable)}
                          </div>
                          {po.isPaidFromAdvance ? (
                            <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 text-[10px] font-bold font-sans">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>Chi từ Tạm ứng</span>
                            </div>
                          ) : (
                            fin.installments.length > 0 && (
                              <div className="mt-1.5 flex flex-col items-end gap-1 font-sans">
                                {fin.installments.map((inst, instIdx) => {
                                  const pr = paymentRequests.find(
                                    (r) => r.poId === po.id && r.installmentId === inst.id
                                  );
                                  const isPendingAcct = pr?.status === 'COMPLETED';
                                  const isRemainder = Boolean(inst.isRemainderSplit && !inst.isPaid);
                                  return (
                                    <button
                                      key={inst.id}
                                      type="button"
                                      data-testid={`po-inst-dntt-btn-${inst.id}`}
                                      onClick={() => openDnttForInstallment(po.id, inst.id)}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
                                        inst.isPaid
                                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                          : isPendingAcct
                                          ? 'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                                          : isRemainder
                                          ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                          : 'border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100'
                                      }`}
                                    >
                                      <FileText className="w-2.5 h-2.5 shrink-0" />
                                      <span>
                                        {inst.isPaid
                                          ? `ĐNTT Đ${instIdx + 1} (${formatVND(inst.computedAmount)})`
                                          : isRemainder
                                          ? `ĐNTT phần còn lại (${formatVND(inst.computedAmount)})`
                                          : isPendingAcct
                                          ? `ĐNTT Đ${instIdx + 1} (Chờ KT)`
                                          : `Lập ĐNTT Đ${instIdx + 1}`}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )
                          )}
                        </td>

                        {/* CỘT 1: TIẾN ĐỘ PURCHASING */}
                        <td className="py-3 px-3 space-y-1.5">
                          {purDone ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>
                                Xong Purchasing
                                {purDoneDateInfo ? ` (${purDoneDateInfo.shortDate})` : ''}
                              </span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                              <Clock className="w-3 h-3 shrink-0 text-amber-700" />
                              <span>
                                Gửi Purchasing:{' '}
                                {purSentInfo
                                  ? `${purSentInfo.shortDate} (${purSentInfo.relativeText})`
                                  : formatDateVN(po.poDate)}
                              </span>
                            </div>
                          )}

                          {/* 3-Step Visual Progression: PO -> Hợp đồng -> ĐNTT */}
                          <div className="flex flex-wrap items-center gap-1 text-[10px] font-bold">
                            <span
                              className={`px-1.5 py-0.5 rounded border ${
                                po.status === 'COMPLETED'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-amber-50 border-amber-300 text-amber-800'
                              }`}
                            >
                              PO
                            </span>
                            <ArrowRight className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                            {fin.needsContract ? (
                              <span
                                className={`px-1.5 py-0.5 rounded border ${
                                  contractRevStatus === 'APPROVED_FOR_PRINT'
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : contractRevStatus === 'PENDING_ACCOUNTANT'
                                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                                    : contractRevStatus === 'RETURNED_TO_PURCHASING'
                                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                                    : 'bg-amber-50 border-amber-300 text-amber-800'
                                }`}
                              >
                                Hợp đồng
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-500">
                                ≤5tr
                              </span>
                            )}
                            <ArrowRight className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                            <span
                              className={`px-1.5 py-0.5 rounded border ${
                                po.isPaidFromAdvance
                                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                                  : latestPaidDntt
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : sentOrPaidDntt
                                  ? 'bg-sky-50 border-sky-200 text-sky-800'
                                  : 'bg-amber-50 border-amber-300 text-amber-800'
                              }`}
                            >
                              {po.isPaidFromAdvance ? 'Tạm ứng' : 'ĐNTT'}
                            </span>
                          </div>

                          {hasContractEdited && (
                            <div className="text-[10px] text-amber-800 font-semibold">
                              ⚠️ Có cập nhật cần kiểm tra (tô vàng)
                            </div>
                          )}
                        </td>

                        {/* CỘT 2: TIẾN ĐỘ KẾ TOÁN */}
                        <td className="py-3 px-3 space-y-1">
                          {po.isPaidFromAdvance ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-semibold">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>Đối trừ Hoàn ứng</span>
                            </span>
                          ) : paidCount > 0 && paidCount === po.installments.length ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>
                                Đã thanh toán
                                {acctPaidInfo ? ` (${acctPaidInfo.shortDate})` : ''}
                              </span>
                            </div>
                          ) : contractRevStatus === 'RETURNED_TO_PURCHASING' ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-300 text-rose-800 text-[11px] font-bold">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>
                                  KT trả lại
                                  {acctReturnedInfo ? ` (${acctReturnedInfo.shortDate})` : ''}
                                </span>
                              </span>
                              {po.contractReturnedReason && (
                                <p className="text-[10px] text-rose-700 line-clamp-2">
                                  {po.contractReturnedReason}
                                </p>
                              )}
                            </div>
                          ) : pendingAcctDntt || contractRevStatus === 'PENDING_ACCOUNTANT' ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>
                                  Chờ Kế toán
                                  {acctSentInfo
                                    ? `: ${acctSentInfo.shortDate} (${acctSentInfo.relativeText})`
                                    : ''}
                                </span>
                              </span>
                              <div className="text-[10px] text-slate-600 font-medium">
                                {contractRevStatus === 'PENDING_ACCOUNTANT' && pendingAcctDntt
                                  ? 'Chờ duyệt in HĐ & chi ĐNTT'
                                  : contractRevStatus === 'PENDING_ACCOUNTANT'
                                  ? 'Chờ KT xác nhận duyệt in HĐ'
                                  : 'Chờ KT kiểm tra & chi ĐNTT'}
                              </div>
                            </div>
                          ) : paidCount > 0 ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>
                                  Đã chi {paidCount}/{po.installments.length} đợt
                                  {acctPaidInfo ? ` (${acctPaidInfo.shortDate})` : ''}
                                </span>
                              </span>
                              {po.contractApprovedForPrint && (
                                <div className="text-[10px] text-emerald-700">
                                  HĐ đã duyệt in PDF
                                </div>
                              )}
                            </div>
                          ) : po.contractApprovedForPrint ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>
                                Đã duyệt in PDF
                                {acctApprovedInfo ? ` (${acctApprovedInfo.shortDate})` : ''}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Chưa chuyển Kế toán
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {fin.needsContract ? (
                              <>
                                <button
                                  type="button"
                                  data-testid={`po-open-contract-${po.id}`}
                                  onClick={() => setContractPoId(po.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <FileSignature className="w-3.5 h-3.5" />
                                  <span>{contractButtonLabel}</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`po-open-pdf-${po.id}`}
                                  onClick={() => setPrintPoId(po.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span>In PO PDF</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                data-testid={`po-export-pdf-direct-${po.id}`}
                                onClick={() => setPrintPoId(po.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Xuất PO ra file PDF</span>
                              </button>
                            )}

                            {canManage && (
                              <button
                                type="button"
                                data-testid={`po-edit-btn-${po.id}`}
                                onClick={() => openEditPo(po)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Sửa</span>
                              </button>
                            )}

                            {canManage &&
                              po.status === 'DRAFT' &&
                              onCompletePurchaseOrder && (
                                <button
                                  type="button"
                                  onClick={() => void handleQuickCompletePo(po)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Hoàn thành</span>
                                </button>
                              )}

                            {canDeleteRow &&
                              (confirmDeletePoId === po.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeletePo(po.id)}
                                    className="px-2 py-1 rounded bg-rose-700 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Xác nhận xóa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePoId(null)}
                                    className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 text-[11px] cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePoId(po.id)}
                                  title="Xóa PO"
                                  aria-label={`Xóa PO ${poDisplay}`}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden divide-y divide-slate-200">
              {filteredPos.map((po) => {
                const fin = computePoFinancials(po);
                const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
                const contractLabel =
                  getContractTemplateType(po.partnerType) === 'HDGKTG'
                    ? 'HĐGKTG'
                    : 'HĐTC';
                const paidCount = po.installments.filter((i) => i.isPaid).length;
                const contractButtonLabel = hasContractDetailsStarted(po)
                  ? `Mở ${contractLabel}`
                  : 'Tạo hợp đồng';

                return (
                  <div
                    key={po.id}
                    id={`alert-target-po-mobile-${po.id}`}
                    className="p-4 space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono-tabular font-bold text-slate-900">
                          {poDisplay}
                        </div>
                        <div className="font-bold text-sm text-slate-900 mt-0.5">
                          {po.partnerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {getPartnerTypeLabel(po.partnerType)} · {formatDateVN(po.poDate)}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-bold shrink-0 ${
                          po.status === 'COMPLETED'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {po.status === 'COMPLETED' ? 'Hoàn thành' : 'Bản nháp'}
                      </span>
                    </div>

                    <p className="text-slate-700">{po.workScope}</p>

                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono-tabular">
                      <div>
                        <span className="text-[10px] font-sans text-slate-500 block">
                          Tổng sau VAT
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatVND(fin.totalAmount)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-sans text-slate-500 block">
                          Đã chi ({paidCount}/{po.installments.length} đợt)
                        </span>
                        <span className="font-bold text-emerald-700">
                          {formatVND(fin.paidTotal)}
                        </span>
                      </div>
                    </div>

                    {po.isPaidFromAdvance ? (
                      <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-bold">
                        <Lock className="w-3 h-3 shrink-0" />
                        <span>Đã thanh toán bằng nguồn Tạm ứng — KHÔNG lập ĐNTT</span>
                      </div>
                    ) : (
                      fin.installments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {fin.installments.map((inst, instIdx) => {
                            const isRemainder = Boolean(inst.isRemainderSplit && !inst.isPaid);
                            return (
                              <button
                                key={inst.id}
                                type="button"
                                onClick={() => openDnttForInstallment(po.id, inst.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  inst.isPaid
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : isRemainder
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-sky-200 bg-sky-50 text-sky-900'
                                }`}
                              >
                                <FileText className="w-3 h-3 shrink-0" />
                                <span>
                                  {isRemainder
                                    ? `Lập ĐNTT phần còn lại (${formatVND(inst.computedAmount)})`
                                    : `ĐNTT Đợt ${instIdx + 1} (${formatVND(inst.computedAmount)})`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )
                    )}

                    <div className="flex flex-wrap gap-2">
                      {fin.needsContract ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setContractPoId(po.id)}
                            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 text-white font-semibold"
                          >
                            <FileSignature className="w-4 h-4" />
                            <span>{contractButtonLabel}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPrintPoId(po.id)}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                          >
                            <FileText className="w-4 h-4" />
                            <span>In PO</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPrintPoId(po.id)}
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                        >
                          <Printer className="w-4 h-4" />
                          <span>Xuất PO ra file PDF</span>
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => openEditPo(po)}
                          className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                        >
                          Sửa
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
      )}

      {/* Bảng Chi phí ngoài / Hoàn ứng (hiển thị khi lọc 'Chi phí ngoài' hoặc 'Tất cả') */}
      {(partnerFilter === 'OTHER_EXPENSE' ||
        (partnerFilter === 'ALL' && visibleOtherExpenses.length > 0)) && (
        <div
          data-testid="po-tab-other-expenses-panel"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              Chi phí ngoài / Hoàn ứng ({visibleOtherExpenses.length})
            </h4>
            {onJumpToExpensesTab && (
              <button
                type="button"
                onClick={onJumpToExpensesTab}
                className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
              >
                Xử lý chi tiết tại Chi phí &amp; Công nợ →
              </button>
            )}
          </div>
          {visibleOtherExpenses.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Chưa có khoản Chi phí ngoài / Hoàn ứng nào.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Ngày &amp; Nhóm</th>
                    <th className="py-2.5 px-3">Nội dung &amp; Hình thức</th>
                    <th className="py-2.5 px-3">Người đề nghị</th>
                    <th className="py-2.5 px-3 text-right">Số tiền</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleOtherExpenses.map((exp) => {
                    const badge = getOtherExpenseStatusBadge(exp);
                    const toneClass =
                      badge.tone === 'emerald'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : badge.tone === 'rose'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : badge.tone === 'amber'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : badge.tone === 'sky'
                        ? 'bg-sky-50 border-sky-200 text-sky-800'
                        : badge.tone === 'purple'
                        ? 'bg-purple-50 border-purple-200 text-purple-800'
                        : 'bg-slate-100 border-slate-200 text-slate-700';
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular font-semibold text-slate-800">
                            {formatDateVN(exp.date)}
                          </div>
                          <div className="text-[11px] text-slate-500">{exp.category}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{exp.description}</div>
                          <div className="text-[11px] text-slate-500">
                            {getOtherExpenseFlowLabel(exp.flowType)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          {exp.recipientName || exp.enteredBy}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                          {formatVND(calculateExpenseAfterTax(exp))}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${toneClass}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Danh sách Chứng từ Đề nghị thanh toán (ĐNTT) liên kết theo từng đợt PO (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && partnerFilter !== 'OTHER_EXPENSE' && (
      <div
        id="dntt-registry-panel"
        data-testid="dntt-registry-panel"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h4 className="text-sm font-bold text-slate-900">
            Chứng từ Đề nghị Thanh toán (ĐNTT) ({dnttEligibleRequests.length})
          </h4>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: 'ALL', label: `Tất cả (${dnttEligibleRequests.length})` },
                {
                  id: 'COMPLETED',
                  label: `Chờ Kế toán chi (${dnttEligibleRequests.filter((r) => r.status === 'COMPLETED').length})`,
                },
                {
                  id: 'DRAFT',
                  label: `Bản nháp (${dnttEligibleRequests.filter((r) => r.status === 'DRAFT').length})`,
                },
                {
                  id: 'PAID',
                  label: `Đã thanh toán (${dnttEligibleRequests.filter((r) => r.status === 'PAID').length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDnttStatusFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  dnttStatusFilter === opt.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredDntts.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Chưa có phiếu Đề nghị thanh toán (ĐNTT) nào trong trạng thái đã chọn.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredDntts.map((pr) => {
              const isEditedAfter =
                pr.postCompletionEditedFields.length > 0 && pr.status !== 'PAID';
              return (
                <div
                  key={pr.id}
                  id={`alert-target-dntt-${pr.id}`}
                  className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
                    pr.status === 'COMPLETED'
                      ? 'bg-rose-50/50'
                      : isEditedAfter
                      ? 'bg-amber-50/50'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-bold text-slate-900">
                        {pr.requestNumber}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-slate-800">
                        {pr.installmentLabel}
                      </span>
                      {pr.isRemainderSplit && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                          Phần còn lại tách tự động
                        </span>
                      )}
                      {isEditedAfter && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-bold">
                          Sửa sau Hoàn thành ({pr.postCompletionEditedFields.length})
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">{pr.partnerName}</span>
                      <span>·</span>
                      <span className="font-mono-tabular">PO: {pr.poNumberDisplay}</span>
                      <span>·</span>
                      <span>Ngày ĐNTT: {formatDateVN(pr.requestDate)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-right font-mono-tabular">
                      <div className="font-bold text-slate-900">
                        {formatVND(pr.actualPaymentAmount)}
                      </div>
                      {pr.status === 'PAID' &&
                        pr.actualPaymentAmount !== pr.requestedAmount && (
                          <div className="text-[10px] text-slate-500">
                            Đề nghị gốc: {formatVND(pr.requestedAmount)}
                          </div>
                        )}
                      <div
                        className={`text-[11px] font-sans font-semibold ${
                          pr.status === 'PAID'
                            ? 'text-emerald-700'
                            : pr.status === 'COMPLETED'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {pr.status === 'PAID'
                          ? `Đã thanh toán (${formatDateVN(pr.paidDate || '')})`
                          : pr.status === 'COMPLETED'
                          ? 'Chờ Kế toán xác nhận chi'
                          : 'Bản nháp'}
                      </div>
                    </div>

                    <button
                      type="button"
                      data-testid={`open-dntt-modal-${pr.id}`}
                      onClick={() => setActiveDnttId(pr.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        pr.status === 'COMPLETED' && canConfirmPaid
                          ? 'bg-rose-700 hover:bg-rose-800 text-white'
                          : pr.isRemainderSplit && pr.status === 'DRAFT'
                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>
                        {pr.status === 'COMPLETED' && canConfirmPaid
                          ? 'Mở ĐNTT & Xác nhận chi'
                          : pr.isRemainderSplit && pr.status === 'DRAFT'
                          ? 'Lập ĐNTT phần còn lại'
                          : 'Xem / Xuất ĐNTT PDF'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* Modals */}
      {formOpen && (
        <PurchaseOrderFormModal
          project={project}
          currentUser={currentUser}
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
        />
      )}

      {contractPo && (
        <LinkedContractModal
          project={project}
          po={contractPo}
          currentUser={currentUser}
          canManage={canManage}
          onClose={() => setContractPoId(null)}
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

      {activeDntt && (
        <PaymentRequestPdfModal
          project={project}
          paymentRequest={activeDntt}
          currentUser={currentUser}
          companyLogoUrl={companyLogoUrl}
          canEdit={canEditDntt}
          onClose={() => setActiveDnttId(null)}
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

      {fieldProposalModalOpen && onCreateFieldPoProposal && (
        <FieldPoProposalModal
          project={project}
          currentUser={currentUser}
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
              setPartnerFilter('OTHER_EXPENSE');
            }
            return res;
          }}
        />
      )}
    </div>
  );
};
