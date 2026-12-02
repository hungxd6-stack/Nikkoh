import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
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
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import {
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
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  canCreateFieldPoProposal,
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
  getPartnerTypeLabel,
  PO_CONTRACT_THRESHOLD_VND,
  UpsertPurchaseOrderPayload,
} from '../../utils/purchaseOrders';
import { CreateFieldPoProposalPayload } from '../../utils/siteSupervisorWorkflow';
import {
  computeContractorPriceDelta,
  formatContractorPaymentRequirement,
} from '../../utils/subcontractors';
import { FieldPoProposalModal } from '../FieldPoProposalModal';
import { LinkedContractModal } from '../LinkedContractModal';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { PurchaseOrderFormModal } from '../PurchaseOrderFormModal';
import { PurchaseOrderPdfModal } from '../PurchaseOrderPdfModal';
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
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onConfirmPaymentRequestPaid,
  onJumpToExpensesTab,
  onCreateFieldPoProposal,
  onRejectFieldPoProposal,
}) => {
  const isSupervisor = isSiteSupervisor(currentUser);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const canManage = canManagePurchaseOrders(currentUser, project);
  const canEditDntt = canManagePaymentRequests(currentUser, project);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);

  const [partnerFilter, setPartnerFilter] = useState<PoPartnerType | 'ALL'>('ALL');
  const [formOpen, setFormOpen] = useState(false);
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
        (p.linkedFieldProposalId && myProposalIds.has(p.linkedFieldProposalId)) ||
        p.createdById === currentUser.id
    );
  }, [isSupervisor, pos, visibleProposals, currentUser.id]);

  const filteredPos = useMemo(() => {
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
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Đơn Đặt Hàng (PO) &amp; Hợp đồng Liên kết (HĐTC / HĐGKTG)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Số PO giữ nguyên khi cập nhật các đợt thanh toán · Chỉ tăng hậu tố{' '}
              <span className="font-mono-tabular font-semibold text-slate-700">Rev</span> khi sửa thông tin đối tác · Tự động đồng bộ sang Form KT-02
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onJumpToExpensesTab && (
              <button
                type="button"
                onClick={onJumpToExpensesTab}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>
                  {isSupervisor
                    ? 'Mở Hoàn ứng & Chi phí cá nhân'
                    : 'Mở Chi phí & Công nợ (KT-02)'}
                </span>
              </button>
            )}
            {canProposeFieldPo && onCreateFieldPoProposal && (
              <button
                type="button"
                data-testid="open-field-po-proposal-btn"
                onClick={() => setFieldProposalModalOpen(true)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wrench className="w-4 h-4 shrink-0" />
                <span>+ Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Gửi Purchasing)</span>
              </button>
            )}
            {canManage && (
              <button
                type="button"
                data-testid="create-po-btn"
                onClick={() => openCreateNew()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Lập Đơn đặt hàng (PO) mới</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Clean KPI Cards (hidden for SITE_SUPERVISOR) */}
        {!isSupervisor && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Tổng số PO &amp; Giá trị (sau VAT)</span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {formatVND(summary.totalPoValue)}
              </span>
              <span className="text-[11px] text-slate-500">
                {summary.count} đơn đặt hàng
              </span>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Tổng đã chi thực tế (PO)</span>
              <span className="font-mono-tabular font-bold text-sm text-emerald-700 mt-1 block">
                {formatVND(summary.totalPaid)}
              </span>
              <span className="text-[11px] text-slate-500">
                {canConfirmPaid
                  ? 'Kế toán xác nhận chi từng đợt'
                  : 'Đồng bộ từ chứng từ Kế toán'}
              </span>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <span className="text-slate-500 block">Còn lại phải trả (sau BH)</span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {formatVND(summary.totalRemaining)}
              </span>
              <span className="text-[11px] text-slate-500">
                Theo tiến độ tạm ứng &amp; quyết toán
              </span>
            </div>

            <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/60">
              <span className="text-amber-900 block">
                Hợp đồng liên kết (&gt; {formatVND(PO_CONTRACT_THRESHOLD_VND)})
              </span>
              <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
                {summary.completedContractsCount} / {summary.contractRequiredCount} hoàn tất
              </span>
              <span className="text-[11px] text-amber-800">
                ≤ 5tr xuất thẳng PO PDF không cần HĐ
              </span>
            </div>
          </div>
        )}

        {/* Partner Type Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
              <Filter className="w-3.5 h-3.5" />
              Lọc đối tác:
            </span>
            {(
              [
                { id: 'ALL', label: `Tất cả (${visiblePos.length})` },
                {
                  id: 'SUBCONTRACTOR',
                  label: `Nhà thầu phụ (${visiblePos.filter((p) => p.partnerType === 'SUBCONTRACTOR').length})`,
                },
                {
                  id: 'SUPPLIER',
                  label: `Nhà cung cấp (${visiblePos.filter((p) => p.partnerType === 'SUPPLIER').length})`,
                },
                {
                  id: 'LABOR',
                  label: `Nhân công (${visiblePos.filter((p) => p.partnerType === 'LABOR').length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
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

      {/* Flow 1: Đề xuất thanh toán Tổ thợ / Vật tư ngoài từ Giám sát */}
      {(visibleProposals.length > 0 || isSupervisor || canManage) && (
        <div
          id="field-po-proposals-panel"
          data-testid="field-po-proposals-panel"
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Đề xuất Tổ thợ / Vật tư ngoài gửi Purchasing ({visibleProposals.length})
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSupervisor
                  ? 'Chỉ hiển thị các đề xuất do chính bạn gửi Purchasing lập PO (kèm CCCD & nguồn chi).'
                  : 'Kiểm tra hồ sơ CCCD, hóa đơn và nguồn chi (Tạm ứng hay ĐNTT mới) để bấm "Lập PO từ đề xuất".'}
              </p>
            </div>
          </div>

          {visibleProposals.length === 0 ? (
            <p className="text-xs text-slate-500 py-1">
              Chưa có đề xuất Tổ thợ / Vật tư ngoài nào được gửi.
            </p>
          ) : (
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
          )}
        </div>
      )}

      {/* Quick Launch from Contractors in Overview who don't have a PO yet */}
      {canManage && unlinkedContractors.length > 0 && (
        <div
          data-testid="unlinked-contractors-queue"
          className="bg-white border border-amber-200 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-amber-900">
              Nhà thầu được gán trực tiếp đang chờ Purchasing lập PO / HĐ ({unlinkedContractors.length})
            </p>
            <span className="text-[11px] text-amber-800">
              Bấm “Lập PO ngay” để tự động điền đối tác, người liên hệ, SĐT &amp; các đợt thanh toán
            </span>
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
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredPos.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 space-y-2">
            <p>Chưa có Đơn đặt hàng (PO) nào trong bộ lọc hiện tại.</p>
            {canManage && (
              <p className="text-xs text-slate-400">
                Bấm “+ Lập Đơn đặt hàng (PO) mới” để tạo PO chuẩn biểu mẫu Nikkoh và tự động liên kết hợp đồng (HĐTC / HĐGKTG) khi giá trị trên 5.000.000 VNĐ.
              </p>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="py-3 px-3 min-w-[180px]">Số PO &amp; Ngày lập</th>
                    <th className="py-3 px-3 min-w-[200px]">Đối tác &amp; Phân loại</th>
                    <th className="py-3 px-3 min-w-[200px]">Phạm vi &amp; Thời gian</th>
                    <th className="py-3 px-3 text-right min-w-[155px]">
                      Giá trị (sau VAT) &amp; Đợt TT
                    </th>
                    <th className="py-3 px-3 min-w-[155px]">Trạng thái &amp; Hợp đồng</th>
                    <th className="py-3 px-3 text-right min-w-[240px]">Thao tác</th>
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
                                {po.partnerCode ? ` · Mã: ${po.partnerCode}` : ''}
                              </div>
                              {po.partnerType === 'LABOR' ? (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  CCCD: {po.partnerIdCard || 'Chưa nhập'}
                                  {po.partnerIdCardFrontUrl && po.partnerIdCardBackUrl
                                    ? ' (Đủ 2 mặt)'
                                    : ' (Thiếu ảnh CCCD)'}
                                </div>
                              ) : (
                                po.partnerTaxCode && (
                                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                                    MST: {po.partnerTaxCode}
                                  </div>
                                )
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="text-slate-800 font-medium line-clamp-2">
                            {po.workScope}
                          </div>
                          {(po.startDate || po.endDate) && (
                            <div className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                              {formatDateVN(po.startDate)} → {formatDateVN(po.endDate)}
                            </div>
                          )}
                          {po.refText && (
                            <div className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[220px]">
                              Ref: {po.refText}
                            </div>
                          )}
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
                            <div className="mt-2 inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-50 border border-blue-200 text-blue-900 text-[10px] font-bold font-sans">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>Đã thanh toán bằng nguồn Tạm ứng — KHÔNG lập ĐNTT</span>
                            </div>
                          ) : (
                            fin.installments.length > 0 && (
                              <div className="mt-2 flex flex-col items-end gap-1 font-sans">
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
                                          ? `ĐNTT Đợt ${instIdx + 1} (Đã chi ${formatVND(inst.computedAmount)})`
                                          : isRemainder
                                          ? `Lập ĐNTT phần còn lại (${formatVND(inst.computedAmount)})`
                                          : isPendingAcct
                                          ? `ĐNTT Đợt ${instIdx + 1} (Chờ Kế toán chi)`
                                          : `Lập / Xem ĐNTT Đợt ${instIdx + 1}`}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )
                          )}
                        </td>

                        <td className="py-3 px-3 space-y-1">
                          <div>
                            {po.status === 'COMPLETED' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                PO Đã hoàn thành
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700">
                                PO Bản nháp
                              </span>
                            )}
                          </div>

                          {fin.needsContract ? (
                            <div className="text-[11px] space-y-0.5">
                              <div className="font-semibold text-slate-700">
                                Bắt buộc {contractLabel} (HĐ: {po.contractNumber || '—'})
                              </div>
                              <div
                                className={
                                  po.contractStatus === 'COMPLETED'
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-amber-700'
                                }
                              >
                                {po.contractStatus === 'COMPLETED'
                                  ? `${contractLabel} Đã hoàn thành`
                                  : `${contractLabel} Bản nháp`}
                              </div>
                              {hasContractEdited && (
                                <div className="text-amber-800 font-semibold">
                                  ⚠️ HĐ sửa sau hoàn thành
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-500">
                              ≤ 5.000.000đ · Không cần lập HĐ
                            </div>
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

      {/* Danh sách Chứng từ Đề nghị thanh toán (ĐNTT) liên kết theo từng đợt PO (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && (
      <div
        id="dntt-registry-panel"
        data-testid="dntt-registry-panel"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Danh sách Chứng từ Đề nghị Thanh toán (ĐNTT) ({dnttEligibleRequests.length})
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Tự động khởi tạo theo từng đợt trên PO · Kế toán xác nhận thanh toán thực tế &amp; tự động tách dòng phần còn lại khi chi một phần
            </p>
          </div>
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
              return { ok: false, error: 'Chưa kết nối thao tác hoàn thành hợp đồng.' };
            }
            return onCompleteLinkedContract(project.id, contractPo.id);
          }}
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
              return { ok: false, error: 'Chưa kết nối thao tác hoàn thành ĐNTT.' };
            }
            return onCompletePaymentRequest(project.id, reqId);
          }}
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
    </div>
  );
};
