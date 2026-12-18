import {
  ExpenseItem,
  FieldPoProposal,
  PaymentRequest,
  PoPartnerType,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { calculateExpenseAfterTax } from './calculations';
import { formatDateVN, formatVND } from './formatters';
import {
  getOtherExpenseFlowLabel,
  getOtherExpenseStatusBadge,
} from './otherExpenses';
import { isSiteSupervisor } from './permissions';
import {
  computePoFinancials,
  doesPoRequirePendingContractAction,
  formatPoDisplayNumber,
  getContractTemplateType,
  getEffectiveContractReviewStatus,
  getPartnerTypeLabel,
} from './purchaseOrders';
import {
  getPoMissingFields,
  isPoNeedsSupplement,
  isPoSupplementedReadyForPo,
} from './poProposalWorkflow';
import { isPoSettledOrCancelled } from './poAddendumWorkflow';
import { formatContractorPaymentRequirement } from './subcontractors';

export type PoTabRoleGroup = 'MANAGEMENT' | 'ACCOUNTANT' | 'SUPERVISOR';

export type PoUnifiedFilterId =
  | 'ALL'
  | 'SUBCONTRACTOR'
  | 'SUPPLIER'
  | 'LABOR'
  | 'OTHER_EXPENSE'
  | 'ACCT_WAITING_PAY'
  | 'ACCT_DOC_CHECK'
  | 'ACCT_PAID';

export type UnifiedPoRowKind =
  | 'PO'
  | 'OTHER_EXPENSE'
  | 'UNLINKED_CONTRACTOR'
  | 'FIELD_PROPOSAL';

export interface UnifiedChecklistStep {
  label: string;
  state: 'done' | 'waiting' | 'returned' | 'na';
}

export interface UnifiedPoRow {
  id: string;
  domId: string;
  kind: UnifiedPoRowKind;
  partnerName: string;
  categoryLabel: string;
  contactLine?: string;
  codeLine: string;
  scopeText: string;
  totalAmount: number;
  paidAmount: number;
  pendingPayAmount: number;
  paymentConditionText: string;
  /** So sánh chênh lệch lãi/lỗ với Giá chào Chủ đầu tư (ẩn với Giám sát & Purchasing) */
  quoteDelta?: {
    clientQuotedAmount: number;
    diffAmount: number;
    isProfit: boolean;
  };
  purchasingStep: {
    statusText: string;
    tone: 'emerald' | 'amber' | 'slate' | 'rose';
    steps?: UnifiedChecklistStep[];
  };
  accountantStep: {
    statusText: string;
    subText?: string;
    tone: 'emerald' | 'amber' | 'rose' | 'sky' | 'slate';
  };
  filterCategory: 'SUBCONTRACTOR' | 'SUPPLIER' | 'LABOR' | 'OTHER_EXPENSE';
  isWaitingAccountantPay: boolean;
  isAccountantDocCheck: boolean;
  isPaid: boolean;
  isWaitingPurchasing: boolean;
  needsAttention: boolean;
  hasWarningHighlight: boolean;
  isCancelled?: boolean;
  cancelMeta?: {
    byName: string;
    at?: string;
    reason: string;
  };
  sortTimestamp: number;
  searchHaystack: string;
  po?: PurchaseOrder;
  pendingDntt?: PaymentRequest;
  draftDntt?: PaymentRequest;
  latestPaidDntt?: PaymentRequest;
  allPoDntts?: PaymentRequest[];
  expense?: ExpenseItem;
  contractor?: ProjectContractor;
  proposal?: FieldPoProposal;
}

export interface UnifiedPoKpiCard {
  id: string;
  label: string;
  valueText: string;
  subText?: string;
  valueTone: 'slate' | 'amber' | 'emerald' | 'sky';
}

export function resolvePoTabRoleGroup(currentUser: UserAccount): PoTabRoleGroup {
  if (currentUser.role === 'ACCOUNTANT') return 'ACCOUNTANT';
  if (isSiteSupervisor(currentUser)) return 'SUPERVISOR';
  return 'MANAGEMENT';
}

export function formatShortDayMonthRelative(
  iso?: string,
  nowRef: Date = new Date()
): { shortDate: string; relativeText: string } | null {
  if (!iso) return null;
  const parsed = new Date(iso.length === 10 ? `${iso}T08:00:00` : iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const shortDate = `${dd}/${mm}`;
  const startToday = new Date(
    nowRef.getFullYear(),
    nowRef.getMonth(),
    nowRef.getDate()
  ).getTime();
  const startTarget = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate()
  ).getTime();
  const diffDays = Math.floor((startToday - startTarget) / (24 * 60 * 60 * 1000));
  const relativeText =
    diffDays <= 0
      ? 'Hôm nay'
      : diffDays === 1
      ? '1 ngày trước'
      : `${diffDays} ngày trước`;
  return { shortDate, relativeText };
}

function safeTimestamp(iso?: string): number {
  if (!iso) return 0;
  const t = new Date(iso.length === 10 ? `${iso}T08:00:00` : iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function normalizeSearchToken(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function getOtherExpenseCategoryTag(exp: ExpenseItem): string {
  if (exp.flowType === 'PERSONAL_REIMBURSEMENT') {
    return 'Chi phí ngoài - Cá nhân tự chi trước';
  }
  if (exp.flowType === 'COMPANY_PREPAID') {
    return 'Chi phí ngoài - Công ty đã chi trước';
  }
  if (exp.flowType === 'NEW_ADVANCE') {
    return 'Chi phí ngoài - Xin chi / Tạm ứng mới';
  }
  return `Chi phí ngoài - ${exp.category || 'Khác'}`;
}

function buildPoPaymentConditionText(
  po: PurchaseOrder,
  fin: ReturnType<typeof computePoFinancials>,
  pendingDntt?: PaymentRequest,
  draftDntt?: PaymentRequest
): string {
  if (po.isPaidFromAdvance) {
    return 'Chi từ Tạm ứng — Không lập ĐNTT';
  }
  if (pendingDntt) {
    return `${pendingDntt.installmentLabel} (${formatVND(pendingDntt.actualPaymentAmount)})`;
  }
  const unpaidInst = fin.installments.find((i) => !i.isPaid);
  if (unpaidInst) {
    const pctPart =
      unpaidInst.percent && unpaidInst.percent > 0 ? ` ${unpaidInst.percent}%` : '';
    const hasPctInLabel = unpaidInst.label.includes('%');
    return `${unpaidInst.label}${hasPctInLabel ? '' : pctPart} (${formatVND(
      unpaidInst.computedAmount
    )})`;
  }
  if (draftDntt) {
    return `${draftDntt.installmentLabel} (${formatVND(draftDntt.actualPaymentAmount)})`;
  }
  if (fin.installments.length === 1 && fin.installments[0].percent === 100) {
    return 'Thanh toán 100%';
  }
  if (fin.installments.length > 0 && fin.installments.every((i) => i.isPaid)) {
    return `Đã thanh toán đủ ${fin.installments.length}/${fin.installments.length} đợt`;
  }
  return 'Thanh toán 100%';
}

export function buildUnifiedPoTableRows(
  project: Project,
  currentUser: UserAccount,
  nowRef: Date = new Date()
): UnifiedPoRow[] {
  const roleGroup = resolvePoTabRoleGroup(currentUser);
  const isSupervisor = roleGroup === 'SUPERVISOR';
  const canSeeQuoteComparison =
    !isSupervisor &&
    !(currentUser.role === 'PURCHASING' && project.createdById !== currentUser.id);
  const pos = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];
  const allProposals = project.fieldPoProposals ?? [];
  const contractorsById = new Map(
    (project.contractors ?? []).map((c) => [c.id, c])
  );
  const rows: UnifiedPoRow[] = [];

  const visibleProposals = isSupervisor
    ? allProposals.filter((p) => p.createdById === currentUser.id)
    : allProposals;
  const myProposalIds = new Set(visibleProposals.map((p) => p.id));

  const visiblePos = isSupervisor
    ? pos.filter(
        (p) =>
          p.partnerType !== 'SUBCONTRACTOR' &&
          ((p.linkedFieldProposalId && myProposalIds.has(p.linkedFieldProposalId)) ||
            p.proposalSubmittedById === currentUser.id ||
            p.createdById === currentUser.id)
      )
    : pos;

  // 1. Purchase Orders (each PO row carries its PO, Contract & ĐNTT lifecycle)
  for (const po of visiblePos) {
    const fin = computePoFinancials(po);
    const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
    const poDntts = paymentRequests.filter((r) => r.poId === po.id);
    const pendingDntt = poDntts.find(
      (r) => r.status === 'APPROVED_WAITING_PAYMENT' || r.status === 'COMPLETED'
    );
    const draftDntt = poDntts.find((r) => r.status === 'DRAFT');
    const paidDntts = poDntts.filter((r) => r.status === 'PAID');
    const latestPaidDntt = paidDntts[paidDntts.length - 1];
    const sentOrPaidDntt = pendingDntt || latestPaidDntt;

    const paidCount = po.installments.filter((i) => i.isPaid).length;
    const allInstallmentsPaid =
      po.installments.length > 0 && paidCount === po.installments.length;
    const contractRevStatus = getEffectiveContractReviewStatus(po);
    const contractLabel =
      getContractTemplateType(po.partnerType) === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC';

    const isCancelledPo = po.status === 'CANCELLED';
    const effectivePoTotal =
      fin.hasFinalSettlement && (fin.finalSettlementAmount ?? 0) > 0
        ? fin.finalSettlementAmount!
        : fin.totalAmount;
    const isFullyPaidPo =
      !isCancelledPo &&
      (isPoSettledOrCancelled(po, paymentRequests) ||
        allInstallmentsPaid ||
        (po.isPaidFromAdvance && po.status === 'COMPLETED') ||
        (effectivePoTotal > 0 && fin.paidTotal >= effectivePoTotal));

    const hasMovedToDntt =
      Boolean(sentOrPaidDntt) || poDntts.some((r) => r.status !== 'DRAFT');
    const contractPendingAction = doesPoRequirePendingContractAction(
      po,
      paymentRequests
    );
    const purSentInfo = formatShortDayMonthRelative(
      po.purchasingSentAt || po.createdAt,
      nowRef
    );
    const purDone =
      isFullyPaidPo ||
      (po.status === 'COMPLETED' &&
        !contractPendingAction &&
        (po.isPaidFromAdvance || Boolean(sentOrPaidDntt)));
    const purDoneInfo = formatShortDayMonthRelative(
      sentOrPaidDntt?.accountantSentAt ||
        po.contractSubmittedToAccountantAt ||
        po.completedAt,
      nowRef
    );

    const steps: UnifiedChecklistStep[] = [
      {
        label: 'PO',
        state: isFullyPaidPo || po.status === 'COMPLETED' ? 'done' : 'waiting',
      },
      {
        label: po.skipContract
          ? 'Bỏ qua HĐ'
          : fin.needsContract
          ? 'Hợp đồng'
          : po.partnerType === 'LABOR'
          ? 'Miễn HĐ (<5tr)'
          : '≤5tr',
        state: !fin.needsContract || po.skipContract
          ? 'na'
          : isFullyPaidPo ||
            hasMovedToDntt ||
            po.contractStatus === 'COMPLETED' ||
            Boolean(po.contractSubmittedToAccountantAt) ||
            contractRevStatus === 'APPROVED_FOR_PRINT' ||
            contractRevStatus === 'PENDING_ACCOUNTANT'
          ? 'done'
          : contractRevStatus === 'RETURNED_TO_PURCHASING'
          ? 'returned'
          : 'waiting',
      },
      {
        label: po.isPaidFromAdvance ? 'Tạm ứng' : 'ĐNTT',
        state:
          isFullyPaidPo || po.isPaidFromAdvance
            ? 'done'
            : sentOrPaidDntt
            ? 'done'
            : 'waiting',
      },
    ];

    const poNeedsSupplement = !isFullyPaidPo && isPoNeedsSupplement(po);
    const poReadyForPo =
      !isFullyPaidPo && isPoSupplementedReadyForPo(po) && po.status === 'DRAFT';
    const poMissingCount = getPoMissingFields(po).length;

    const purchasingStatusText = isFullyPaidPo
      ? 'Đã hoàn tất (Thanh toán 100%)'
      : poNeedsSupplement
      ? `Purchasing yêu cầu bổ sung (${poMissingCount} mục)`
      : poReadyForPo
      ? 'Đã bổ sung — Chờ Purchasing'
      : purDone
      ? `Purchasing xong${purDoneInfo ? `: ${purDoneInfo.shortDate}` : ''}`
      : contractRevStatus === 'RETURNED_TO_PURCHASING'
      ? `KT trả lại ${contractLabel} — cần sửa`
      : `Gửi Purchasing${
          purSentInfo
            ? `: ${purSentInfo.shortDate} (${purSentInfo.relativeText})`
            : `: ${formatDateVN(po.poDate)}`
        }`;

    const acctSentInfo = formatShortDayMonthRelative(
      pendingDntt?.accountantSentAt ||
        pendingDntt?.completedAt ||
        po.contractSubmittedToAccountantAt ||
        po.accountantSentAt,
      nowRef
    );
    const paidDateInfo = formatShortDayMonthRelative(
      latestPaidDntt?.paidDate || latestPaidDntt?.paidAt,
      nowRef
    );
    const returnedInfo = formatShortDayMonthRelative(po.contractReturnedAt, nowRef);

    let accountantStatusText = 'Chưa chuyển Kế toán';
    let accountantSubText: string | undefined;
    let accountantTone: UnifiedPoRow['accountantStep']['tone'] = 'slate';

    if (po.isPaidFromAdvance) {
      accountantStatusText = 'Đối trừ Tạm ứng (Không lập ĐNTT)';
      accountantTone = 'sky';
    } else if (isFullyPaidPo || allInstallmentsPaid) {
      const voucher = latestPaidDntt?.voucherNumber
        ? ` - ${latestPaidDntt.voucherNumber}`
        : '';
      accountantStatusText = `Đã thanh toán${
        paidDateInfo ? ` (${paidDateInfo.shortDate}${voucher})` : voucher
      }`;
      accountantTone = 'emerald';
    } else if (contractRevStatus === 'RETURNED_TO_PURCHASING') {
      accountantStatusText = `Kế toán trả lại${
        returnedInfo ? ` (${returnedInfo.shortDate})` : ''
      }`;
      accountantSubText = po.contractReturnedReason || 'Yêu cầu Purchasing bổ sung hồ sơ';
      accountantTone = 'rose';
    } else if (pendingDntt) {
      const isPendingDnttDirectorApproved =
        pendingDntt.status === 'APPROVED_WAITING_PAYMENT' ||
        Boolean(pendingDntt.directorApproval) ||
        !pendingDntt.requesterSignature;
      accountantStatusText = isPendingDnttDirectorApproved
        ? `Giám đốc APPROVED — Chờ Kế toán${
            acctSentInfo ? `: ${acctSentInfo.shortDate}` : ''
          }`
        : `Chờ Giám đốc duyệt ĐNTT${
            acctSentInfo
              ? `: ${acctSentInfo.shortDate} (${acctSentInfo.relativeText})`
              : ''
          }`;
      accountantSubText = isPendingDnttDirectorApproved
        ? contractRevStatus === 'PENDING_ACCOUNTANT'
          ? 'Chờ duyệt in HĐ & xác nhận đi tiền'
          : 'Đủ PO & ĐNTT (APPROVED) — Chờ Kế toán đi tiền'
        : 'ĐNTT đã chốt — Chờ Giám đốc phê duyệt (APPROVED)';
      accountantTone = isPendingDnttDirectorApproved ? 'amber' : 'sky';
    } else if (contractRevStatus === 'PENDING_ACCOUNTANT') {
      accountantStatusText = `Chờ Kế toán duyệt in ${contractLabel}${
        acctSentInfo ? ` (${acctSentInfo.shortDate})` : ''
      }`;
      accountantTone = 'amber';
    } else if (paidCount > 0) {
      accountantStatusText = `Đã chi ${paidCount}/${po.installments.length} đợt${
        paidDateInfo ? ` (${paidDateInfo.shortDate})` : ''
      }`;
      accountantSubText = `Còn lại: ${formatVND(fin.finalSettlementRemainingPayable)}`;
      accountantTone = 'emerald';
    } else if (po.contractApprovedForPrint) {
      accountantStatusText = 'HĐ đã duyệt in — Chờ ĐNTT';
      accountantTone = 'sky';
    }

    const pendingPayAmount = poDntts
      .filter((r) => r.status === 'APPROVED_WAITING_PAYMENT' || r.status === 'COMPLETED')
      .reduce((s, r) => s + (r.actualPaymentAmount || r.requestedAmount || 0), 0);

    const isWaitingAccountantPay =
      !isCancelledPo &&
      !isFullyPaidPo &&
      Boolean(pendingDntt) &&
      !po.isPaidFromAdvance &&
      (pendingDntt!.status === 'APPROVED_WAITING_PAYMENT' ||
        Boolean(pendingDntt!.directorApproval) ||
        !pendingDntt!.requesterSignature);
    const isAccountantDocCheck =
      !isCancelledPo &&
      !isFullyPaidPo &&
      fin.needsContract &&
      contractRevStatus === 'PENDING_ACCOUNTANT';
    const isPaid = isFullyPaidPo;
    const isWaitingPurchasing = !isCancelledPo && !isFullyPaidPo && !purDone;
    const hasWarningHighlight =
      !isCancelledPo &&
      (Boolean(po.needsPurchasingAudit) ||
        (!isFullyPaidPo &&
          (poNeedsSupplement ||
            po.postCompletionEditedFields.length > 0 ||
            po.contractPostCompletionEditedFields.length > 0 ||
            contractRevStatus === 'RETURNED_TO_PURCHASING')));

    const categoryLabel = getPartnerTypeLabel(po.partnerType);
    const codeLine = `PO: ${poDisplay}`;
    const linkedContractor = po.linkedContractorId
      ? contractorsById.get(po.linkedContractorId)
      : undefined;
    const contactParts = [
      po.partnerAttention?.trim() || linkedContractor?.contactPerson?.trim() || '',
      po.partnerMobile?.trim() || linkedContractor?.contactPhone?.trim() || '',
    ].filter(Boolean);
    const contactLine = contactParts.length > 0 ? contactParts.join(' · ') : undefined;

    const effectiveClientQuote =
      typeof po.clientQuotedAmount === 'number' && po.clientQuotedAmount > 0
        ? Math.round(po.clientQuotedAmount)
        : typeof linkedContractor?.initialQuotedAmount === 'number' &&
          linkedContractor.initialQuotedAmount > 0
        ? Math.round(linkedContractor.initialQuotedAmount)
        : 0;
    const quoteDelta =
      canSeeQuoteComparison && effectiveClientQuote > 0 && !isCancelledPo
        ? {
            clientQuotedAmount: effectiveClientQuote,
            diffAmount: effectiveClientQuote - effectivePoTotal,
            isProfit: effectiveClientQuote >= effectivePoTotal,
          }
        : undefined;

    rows.push({
      id: `po-${po.id}`,
      domId: `alert-target-po-${po.id}`,
      kind: 'PO',
      partnerName: po.partnerName,
      categoryLabel,
      contactLine,
      codeLine,
      scopeText: po.workScope || '—',
      totalAmount: effectivePoTotal,
      paidAmount: isCancelledPo ? 0 : fin.paidTotal,
      pendingPayAmount: isCancelledPo ? 0 : pendingPayAmount,
      paymentConditionText: isCancelledPo
        ? `Đã hủy bỏ${po.cancelReason ? ` — ${po.cancelReason}` : ''}`
        : buildPoPaymentConditionText(po, fin, pendingDntt, draftDntt),
      quoteDelta,
      purchasingStep: {
        statusText: isCancelledPo ? 'ĐÃ HỦY BỎ' : purchasingStatusText,
        tone: isCancelledPo
          ? 'slate'
          : poNeedsSupplement || contractRevStatus === 'RETURNED_TO_PURCHASING'
          ? 'rose'
          : purDone
          ? 'emerald'
          : 'amber',
        steps: isCancelledPo ? undefined : steps,
      },
      accountantStep: {
        statusText: isCancelledPo
          ? `Hủy bởi ${po.cancelledByName || 'Quản lý'}`
          : accountantStatusText,
        subText: isCancelledPo ? po.cancelReason : accountantSubText,
        tone: isCancelledPo ? 'slate' : accountantTone,
      },
      filterCategory: po.partnerType,
      isWaitingAccountantPay,
      isAccountantDocCheck,
      isPaid: Boolean(isPaid),
      isWaitingPurchasing,
      needsAttention: !isCancelledPo && (isWaitingPurchasing || hasWarningHighlight),
      hasWarningHighlight,
      isCancelled: isCancelledPo,
      cancelMeta: isCancelledPo
        ? {
            byName: po.cancelledByName || 'Quản lý',
            at: po.cancelledAt,
            reason: po.cancelReason || 'Không ghi lý do',
          }
        : undefined,
      sortTimestamp: Math.max(
        safeTimestamp(po.updatedAt),
        safeTimestamp(po.createdAt),
        safeTimestamp(po.poDate)
      ),
      searchHaystack: normalizeSearchToken(
        [
          po.partnerName,
          po.partnerCode,
          po.partnerAttention,
          po.partnerMobile,
          poDisplay,
          po.workScope,
          po.contractNumber,
          categoryLabel,
        ]
          .filter(Boolean)
          .join(' ')
      ),
      po,
      pendingDntt,
      draftDntt,
      latestPaidDntt,
      allPoDntts: poDntts,
    });
  }

  // 2. Unlinked Contractors (from Overview waiting for Purchasing to create PO — hidden from Supervisor)
  if (!isSupervisor) {
    const linkedContractorIds = new Set(
      pos.map((p) => p.linkedContractorId).filter(Boolean)
    );
    const unlinked = (project.contractors ?? []).filter(
      (c) =>
        c.name.trim() &&
        !linkedContractorIds.has(c.id) &&
        c.status !== 'Dự kiến'
    );
    for (const ctr of unlinked) {
      const isCancelledCtr = ctr.status === 'Đã hủy bỏ';
      const sentInfo = formatShortDayMonthRelative(
        ctr.sentToPurchasingAt || ctr.sentToAccountantAt,
        nowRef
      );
      const paymentReq = formatContractorPaymentRequirement(ctr);
      const ctrContactParts = [
        ctr.contactPerson?.trim() || '',
        ctr.contactPhone?.trim() || '',
      ].filter(Boolean);
      const ctrClientQuote =
        typeof ctr.initialQuotedAmount === 'number' && ctr.initialQuotedAmount > 0
          ? Math.round(ctr.initialQuotedAmount)
          : 0;
      const ctrQuoteDelta =
        !isCancelledCtr &&
        canSeeQuoteComparison &&
        ctrClientQuote > 0 &&
        (ctr.quotedAmount || 0) > 0
          ? {
              clientQuotedAmount: ctrClientQuote,
              diffAmount: ctrClientQuote - Math.round(ctr.quotedAmount || 0),
              isProfit: ctrClientQuote >= Math.round(ctr.quotedAmount || 0),
            }
          : undefined;
      rows.push({
        id: `ctr-${ctr.id}`,
        domId: `alert-target-unlinked-ctr-${ctr.id}`,
        kind: 'UNLINKED_CONTRACTOR',
        partnerName: ctr.name,
        categoryLabel: 'Nhà thầu phụ',
        contactLine: ctrContactParts.length > 0 ? ctrContactParts.join(' · ') : undefined,
        codeLine: 'Chưa lập PO · Nhà thầu dự kiến',
        scopeText: ctr.trade || 'Hạng mục dự kiến',
        totalAmount: ctr.quotedAmount || 0,
        paidAmount: 0,
        pendingPayAmount: 0,
        paymentConditionText: isCancelledCtr
          ? `Đã hủy bỏ${ctr.cancelReason ? ` — ${ctr.cancelReason}` : ''}`
          : paymentReq || 'Chờ lập điều kiện thanh toán',
        quoteDelta: ctrQuoteDelta,
        purchasingStep: isCancelledCtr
          ? {
              statusText: 'ĐÃ HỦY BỎ',
              tone: 'slate',
            }
          : {
              statusText: `Gửi Purchasing${
                sentInfo ? `: ${sentInfo.shortDate} (${sentInfo.relativeText})` : ''
              }`,
              tone: 'amber',
              steps: [
                { label: 'PO', state: 'waiting' },
                { label: 'Hợp đồng', state: 'waiting' },
                { label: 'ĐNTT', state: 'waiting' },
              ],
            },
        accountantStep: isCancelledCtr
          ? {
              statusText: `Hủy bởi ${ctr.cancelledByName || 'Quản lý'}`,
              subText: ctr.cancelReason,
              tone: 'slate',
            }
          : {
              statusText: 'Chưa chuyển Kế toán',
              subText: 'Chờ Purchasing lập PO & ĐNTT',
              tone: 'slate',
            },
        filterCategory: 'SUBCONTRACTOR',
        isWaitingAccountantPay: false,
        isAccountantDocCheck: false,
        isPaid: false,
        isWaitingPurchasing: !isCancelledCtr,
        needsAttention: !isCancelledCtr,
        hasWarningHighlight: false,
        isCancelled: isCancelledCtr,
        cancelMeta: isCancelledCtr
          ? {
              byName: ctr.cancelledByName || 'Quản lý',
              at: ctr.cancelledAt,
              reason: ctr.cancelReason || 'Không ghi lý do',
            }
          : undefined,
        sortTimestamp: safeTimestamp(ctr.sentToPurchasingAt || ctr.sentToAccountantAt) || 1,
        searchHaystack: normalizeSearchToken(
          [ctr.name, ctr.trade, ctr.contactPerson, ctr.contactPhone, 'nha thau phu']
            .filter(Boolean)
            .join(' ')
        ),
        contractor: ctr,
      });
    }
  }

  // 3. Pending / Returned / Rejected / Cancelled Field PO Proposals from Site Supervisor (not yet converted to PO)
  const linkedProposalIdsInPos = new Set(
    pos.map((p) => p.linkedFieldProposalId).filter(Boolean)
  );
  for (const prop of visibleProposals) {
    if (prop.status === 'PO_CREATED') continue; // Already represented by its PO row above
    if (prop.status === 'CANCELLED' && linkedProposalIdsInPos.has(prop.id)) continue;
    const sentInfo = formatShortDayMonthRelative(prop.createdAt, nowRef);
    const partnerType: PoPartnerType = prop.targetType === 'LABOR' ? 'LABOR' : 'SUPPLIER';
    const categoryLabel =
      prop.targetType === 'LABOR' ? 'Nhân công / Tổ thợ' : 'Vật tư ngoài';
    const isCancelledProp = prop.status === 'CANCELLED';
    const isRejected = prop.status === 'REJECTED';
    const isPmRevision = prop.status === 'PM_REVISION_REQUESTED';
    const isNeedsSupplement = prop.status === 'NEEDS_SUPPLEMENT';
    const isWaitingPmApproval =
      prop.status === 'PENDING_PM_APPROVAL' ||
      prop.status === 'PENDING_PM_ADVANCE_APPROVAL';
    const isRedirectedNewFund =
      prop.status === 'PENDING_PURCHASING' &&
      prop.pmAdvanceDecision === 'REDIRECTED_TO_NEW_FUND';
    const isApprovedAdvance =
      prop.status === 'PENDING_PURCHASING' &&
      prop.isPaidFromAdvance === true;

    const paymentConditionText = isCancelledProp
      ? `Đã hủy bỏ${prop.cancelReason ? ` — ${prop.cancelReason}` : ''}`
      : isWaitingPmApproval
      ? prop.isPaidFromAdvance
        ? 'Chi từ Tạm ứng — Chờ PM phê duyệt trừ tạm ứng'
        : 'Nguồn tiền mới — Chờ PM phê duyệt trước khi chuyển Purchasing'
      : isPmRevision
      ? `PM yêu cầu chỉnh sửa lại${prop.pmRevisionReason ? `: ${prop.pmRevisionReason}` : ''}`
      : isNeedsSupplement
      ? `Yêu cầu bổ sung thông tin${
          (prop.missingFields ?? []).length > 0
            ? ` (${(prop.missingFields ?? []).join(', ')})`
            : ''
        }`
      : isApprovedAdvance
      ? 'PM đã duyệt trừ Tạm ứng — Purchasing chỉ lập PO lưu hồ sơ (Không lập ĐNTT)'
      : isRedirectedNewFund
      ? `PM chuyển nguồn tiền mới — Chờ Purchasing lập PO & ĐNTT (${
          prop.hasInvoice ? 'Có hóa đơn VAT' : 'Không hóa đơn'
        })`
      : prop.hasInvoice
      ? 'Nguồn tiền mới — Thanh toán 100% (Có hóa đơn VAT)'
      : 'Nguồn tiền mới — Thanh toán 100% (Không hóa đơn)';

    rows.push({
      id: `fpo-${prop.id}`,
      domId: `alert-target-field-proposal-${prop.id}`,
      kind: 'FIELD_PROPOSAL',
      partnerName: prop.partnerName,
      categoryLabel,
      contactLine: prop.phone?.trim() ? `SĐT: ${prop.phone.trim()}` : undefined,
      codeLine: `Đề xuất công trường · ${prop.createdByName}`,
      scopeText: prop.workScope || '—',
      totalAmount: prop.amount || 0,
      paidAmount: 0,
      pendingPayAmount: 0,
      paymentConditionText,
      purchasingStep: {
        statusText: isCancelledProp
          ? 'ĐÃ HỦY BỎ'
          : isRejected
          ? 'Đề xuất bị từ chối'
          : isPmRevision
          ? 'PM yêu cầu Giám sát sửa lại'
          : isNeedsSupplement
          ? `Yêu cầu bổ sung (${(prop.missingFields ?? []).length || 1} mục)`
          : isWaitingPmApproval
          ? prop.isPaidFromAdvance
            ? `Chờ PM phê duyệt (Tạm ứng)${sentInfo ? ` (${sentInfo.shortDate})` : ''}`
            : `Chờ PM phê duyệt${sentInfo ? ` (${sentInfo.shortDate})` : ''}`
          : isRedirectedNewFund
          ? 'PM đã duyệt — Chờ lập PO & ĐNTT (Nguồn mới)'
          : isApprovedAdvance
          ? 'PM đã duyệt trừ Tạm ứng — Chờ lập PO lưu hồ sơ'
          : `PM đã duyệt — Chờ lập PO & ĐNTT${
              sentInfo ? ` (${sentInfo.shortDate})` : ''
            }`,
        tone: isCancelledProp
          ? 'slate'
          : isRejected || isPmRevision
          ? 'rose'
          : isNeedsSupplement || isWaitingPmApproval
          ? 'amber'
          : 'amber',
        steps:
          isCancelledProp ||
          isRejected ||
          isPmRevision ||
          isNeedsSupplement ||
          isWaitingPmApproval
            ? undefined
            : [
                { label: 'PM duyệt', state: 'done' },
                { label: 'PO', state: 'waiting' },
                {
                  label:
                    prop.targetType === 'LABOR' || prop.amount > 5_000_000
                      ? 'Hợp đồng'
                      : '≤5tr',
                  state:
                    prop.targetType === 'LABOR' || prop.amount > 5_000_000
                      ? 'waiting'
                      : 'na',
                },
                {
                  label: prop.isPaidFromAdvance ? 'Tạm ứng' : 'ĐNTT',
                  state: prop.isPaidFromAdvance ? 'done' : 'waiting',
                },
              ],
      },
      accountantStep: {
        statusText: isCancelledProp
          ? `Hủy bởi ${prop.cancelledByName || 'Quản lý'}`
          : isRejected
          ? 'Đề xuất bị từ chối'
          : isPmRevision
          ? `PM ${prop.pmReviewedByName || ''} yêu cầu sửa`
          : isNeedsSupplement
          ? `${prop.supplementRequestedBy || 'Purchasing'} yêu cầu bổ sung`
          : isWaitingPmApproval
          ? 'Bấm vào dòng để xem & duyệt chi tiết'
          : isApprovedAdvance
          ? 'Đã trừ quỹ Tạm ứng (Không lập ĐNTT)'
          : 'Chờ Purchasing / Kế toán lập PO & ĐNTT',
        subText: isCancelledProp
          ? prop.cancelReason
          : isRejected
          ? prop.rejectionReason
          : isPmRevision
          ? prop.pmRevisionReason
          : isNeedsSupplement
          ? prop.supplementNote || (prop.missingFields ?? []).join(', ')
          : isWaitingPmApproval
          ? 'Bắt buộc qua bước PM phê duyệt trước khi chuyển Purchasing'
          : isApprovedAdvance
          ? 'Chỉ lập PO lưu hồ sơ hoàn ứng'
          : isRedirectedNewFund
          ? `PM ${prop.pmAdvanceReviewedByName || prop.pmReviewedByName || ''} chuyển nguồn mới`
          : 'Bấm vào dòng để xem chi tiết hoặc lập PO',
        tone: isCancelledProp
          ? 'slate'
          : isRejected || isPmRevision
          ? 'rose'
          : isNeedsSupplement || isWaitingPmApproval
          ? 'amber'
          : isApprovedAdvance
          ? 'sky'
          : 'slate',
      },
      filterCategory: partnerType,
      isWaitingAccountantPay: false,
      isAccountantDocCheck: false,
      isPaid: false,
      isWaitingPurchasing: !isCancelledProp && prop.status === 'PENDING_PURCHASING',
      needsAttention: !isCancelledProp,
      hasWarningHighlight:
        !isCancelledProp &&
        (isRejected || isPmRevision || isNeedsSupplement || isWaitingPmApproval),
      isCancelled: isCancelledProp,
      cancelMeta: isCancelledProp
        ? {
            byName: prop.cancelledByName || 'Quản lý',
            at: prop.cancelledAt,
            reason: prop.cancelReason || 'Không ghi lý do',
          }
        : undefined,
      sortTimestamp: safeTimestamp(prop.updatedAt || prop.createdAt),
      searchHaystack: normalizeSearchToken(
        [
          prop.partnerName,
          prop.workScope,
          prop.createdByName,
          prop.phone,
          categoryLabel,
          prop.cancelReason,
        ]
          .filter(Boolean)
          .join(' ')
      ),
      proposal: prop,
    });
  }

  // 4. Other Expenses & Reimbursements (merged directly into the single unified table!)
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  const visibleOtherExpenses = isSupervisor
    ? activeExpenses.filter(
        (e) =>
          (e.enteredById && e.enteredById === currentUser.id) ||
          e.enteredBy === currentUser.name ||
          e.recipientName === currentUser.name
      )
    : activeExpenses;

  for (const exp of visibleOtherExpenses) {
    const amountAfterTax = calculateExpenseAfterTax(exp);
    const hasInvoice =
      (exp.receiptAttachments?.length ?? 0) > 0 ||
      Boolean(exp.attachmentUrl) ||
      (exp.vatPercent ?? 0) > 0;
    const statusBadge = getOtherExpenseStatusBadge(exp);
    const dateInfo = formatShortDayMonthRelative(
      exp.accountantCompletedAt ||
        exp.docCheckedAt ||
        exp.directorDnttApprovedAt ||
        exp.leaderReviewedAt ||
        exp.date,
      nowRef
    );
    const createdInfo = formatShortDayMonthRelative(exp.date, nowRef);
    const wf = exp.workflowStatus;

    const isCompleted =
      wf === 'COMPLETED' || (!wf && exp.approvalStatus === 'Đã duyệt');
    const isRejected =
      wf === 'REJECTED' || (!wf && exp.approvalStatus === 'Từ chối');
    const isDocCheck = wf === 'PENDING_ACCOUNTANT_DOC_CHECK';
    const isWaitingPay =
      wf === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
      wf === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
      wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD';
    const isNeedMoreDocs = wf === 'NEED_MORE_DOCS';
    const isWaitingDirector =
      wf === 'PENDING_LEADER_APPROVAL' ||
      wf === 'PENDING_DIRECTOR_DNTT_APPROVAL' ||
      (!wf && exp.approvalStatus === 'Chờ duyệt');

    let accountantStatusText = statusBadge.label;
    let accountantSubText: string | undefined;
    let accountantTone: UnifiedPoRow['accountantStep']['tone'] = 'slate';

    if (isCompleted) {
      const voucherText = exp.companyPrepaidVoucher || exp.dntt?.requestNumber || '';
      const voucher = voucherText ? ` - ${voucherText}` : '';
      accountantStatusText = `Đã thanh toán${
        dateInfo ? ` (${dateInfo.shortDate}${voucher})` : voucher
      }`;
      accountantTone = 'emerald';
    } else if (isDocCheck) {
      accountantStatusText = `Chờ Kế toán kiểm tra chứng từ${
        createdInfo ? ` (${createdInfo.relativeText})` : ''
      }`;
      accountantSubText = 'Kiểm tra hóa đơn & lập ĐNTT trình Giám đốc';
      accountantTone = 'amber';
    } else if (isWaitingPay) {
      accountantStatusText = `Chờ Kế toán${
        dateInfo
          ? `: ${dateInfo.shortDate} (${dateInfo.relativeText})`
          : ''
      } - Đã duyệt chi`;
      accountantSubText =
        wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
          ? 'Hạch toán công ty đã chi trước'
          : 'Mở ĐNTT & xác nhận đi tiền';
      accountantTone = 'amber';
    } else if (isNeedMoreDocs) {
      accountantStatusText = 'Kế toán yêu cầu bổ sung chứng từ';
      accountantSubText = exp.docReturnReason || 'Bổ sung hóa đơn & gửi lại';
      accountantTone = 'rose';
    } else if (isWaitingDirector) {
      accountantStatusText =
        wf === 'PENDING_DIRECTOR_DNTT_APPROVAL'
          ? 'Chờ Giám đốc duyệt ĐNTT hoàn ứng'
          : 'Chờ Giám đốc / GĐDA duyệt chi';
      accountantTone = 'sky';
    } else if (isRejected) {
      accountantStatusText = 'Đã từ chối';
      accountantSubText = exp.rejectionReason;
      accountantTone = 'rose';
    }

    const categoryLabel = getOtherExpenseCategoryTag(exp);
    const partnerName = exp.recipientName || exp.enteredBy || 'Chi phí nội bộ';
    const paymentConditionText =
      exp.flowType === 'PERSONAL_REIMBURSEMENT'
        ? 'Đề nghị hoàn ứng'
        : exp.flowType === 'COMPANY_PREPAID'
        ? 'Công ty đã chi trước (Hạch toán)'
        : exp.flowType === 'NEW_ADVANCE'
        ? 'Xin chi / Tạm ứng mới'
        : getOtherExpenseFlowLabel(exp.flowType);

    rows.push({
      id: `exp-${exp.id}`,
      domId: `alert-target-legacy-expense-${exp.id}`,
      kind: 'OTHER_EXPENSE',
      partnerName,
      categoryLabel,
      codeLine: `Chi phí ngoài · ${formatDateVN(exp.date)}`,
      scopeText: exp.description || '—',
      totalAmount: amountAfterTax,
      paidAmount: isCompleted ? amountAfterTax : 0,
      pendingPayAmount: isWaitingPay ? amountAfterTax : 0,
      paymentConditionText,
      purchasingStep: {
        statusText: hasInvoice
          ? 'Không qua PO (Có hóa đơn)'
          : 'Không qua PO (Không hóa đơn)',
        tone: 'slate',
      },
      accountantStep: {
        statusText: accountantStatusText,
        subText: accountantSubText,
        tone: accountantTone,
      },
      filterCategory: 'OTHER_EXPENSE',
      isWaitingAccountantPay: isWaitingPay,
      isAccountantDocCheck: isDocCheck,
      isPaid: isCompleted,
      isWaitingPurchasing: false,
      needsAttention: isNeedMoreDocs || isDocCheck || isWaitingPay || isWaitingDirector,
      hasWarningHighlight: isNeedMoreDocs || isRejected,
      sortTimestamp: safeTimestamp(exp.date),
      searchHaystack: normalizeSearchToken(
        [
          partnerName,
          exp.enteredBy,
          exp.description,
          exp.category,
          exp.companyPrepaidVoucher,
          exp.dntt?.requestNumber,
          categoryLabel,
        ]
          .filter(Boolean)
          .join(' ')
      ),
      expense: exp,
    });
  }

  // Sort root rows: active urgent/pending items first, cancelled rows always at bottom.
  // Child VO POs (isAddendum + parentPoId) are always pinned directly beneath their parent PO in ascending order (-VO-01, -VO-02...).
  const poIdSet = new Set(
    rows.filter((r) => r.kind === 'PO' && r.po).map((r) => r.po!.id)
  );
  const childrenByParentId = new Map<string, UnifiedPoRow[]>();
  const rootRows: UnifiedPoRow[] = [];

  for (const row of rows) {
    const parentId =
      row.kind === 'PO' && row.po?.isAddendum && row.po?.parentPoId
        ? row.po.parentPoId
        : undefined;
    if (parentId && poIdSet.has(parentId)) {
      const list = childrenByParentId.get(parentId) ?? [];
      list.push(row);
      childrenByParentId.set(parentId, list);
    } else {
      rootRows.push(row);
    }
  }

  rootRows.sort((a, b) => {
    if (Boolean(a.isCancelled) !== Boolean(b.isCancelled)) {
      return a.isCancelled ? 1 : -1;
    }
    const aNeedsSupp = a.po && !a.isCancelled && isPoNeedsSupplement(a.po) ? 6 : 0;
    const bNeedsSupp = b.po && !b.isCancelled && isPoNeedsSupplement(b.po) ? 6 : 0;
    const aPriority =
      aNeedsSupp +
      (a.isWaitingAccountantPay ? 4 : 0) +
      (a.isAccountantDocCheck ? 3 : 0) +
      (a.isWaitingPurchasing ? 2 : 0) +
      (a.hasWarningHighlight ? 1 : 0);
    const bPriority =
      bNeedsSupp +
      (b.isWaitingAccountantPay ? 4 : 0) +
      (b.isAccountantDocCheck ? 3 : 0) +
      (b.isWaitingPurchasing ? 2 : 0) +
      (b.hasWarningHighlight ? 1 : 0);
    if (aPriority !== bPriority) return bPriority - aPriority;
    return b.sortTimestamp - a.sortTimestamp;
  });

  const orderedRows: UnifiedPoRow[] = [];
  for (const root of rootRows) {
    orderedRows.push(root);
    if (root.kind === 'PO' && root.po) {
      const children = childrenByParentId.get(root.po.id);
      if (children && children.length > 0) {
        children.sort((a, b) => {
          if (Boolean(a.isCancelled) !== Boolean(b.isCancelled)) {
            return a.isCancelled ? 1 : -1;
          }
          const numA = (a.po?.poNumber || '').toLowerCase();
          const numB = (b.po?.poNumber || '').toLowerCase();
          if (numA !== numB) {
            return numA.localeCompare(numB, undefined, { numeric: true });
          }
          return a.sortTimestamp - b.sortTimestamp;
        });
        orderedRows.push(...children);
      }
    }
  }

  return orderedRows;
}

export function filterUnifiedPoRows(
  rows: UnifiedPoRow[],
  roleGroup: PoTabRoleGroup,
  filterId: PoUnifiedFilterId,
  searchQuery: string
): UnifiedPoRow[] {
  const normalizedQuery = normalizeSearchToken(searchQuery);

  return rows.filter((row) => {
    if (filterId !== 'ALL') {
      if (roleGroup === 'ACCOUNTANT') {
        if (filterId === 'ACCT_WAITING_PAY' && !row.isWaitingAccountantPay) {
          return false;
        }
        if (filterId === 'ACCT_DOC_CHECK' && !row.isAccountantDocCheck) {
          return false;
        }
        if (filterId === 'ACCT_PAID' && !row.isPaid) {
          return false;
        }
      } else {
        if (row.filterCategory !== filterId) {
          return false;
        }
      }
    }

    if (normalizedQuery && !row.searchHaystack.includes(normalizedQuery)) {
      return false;
    }

    return true;
  });
}

export function computeUnifiedPoTabKpis(
  rows: UnifiedPoRow[],
  roleGroup: PoTabRoleGroup
): UnifiedPoKpiCard[] {
  const activeRows = rows.filter((r) => !r.isCancelled);
  const totalValue = activeRows.reduce((s, r) => s + r.totalAmount, 0);
  const totalPaid = activeRows.reduce((s, r) => s + r.paidAmount, 0);
  const waitingPayRows = activeRows.filter((r) => r.isWaitingAccountantPay);
  const waitingPayAmount = waitingPayRows.reduce((s, r) => s + r.pendingPayAmount, 0);
  const docCheckCount = activeRows.filter((r) => r.isAccountantDocCheck).length;

  if (roleGroup === 'ACCOUNTANT') {
    return [
      {
        id: 'acct-total',
        label: 'Tổng giá trị PO & ĐNTT',
        valueText: formatVND(totalValue),
        subText: `${activeRows.length} hồ sơ hiệu lực`,
        valueTone: 'slate',
      },
      {
        id: 'acct-waiting-pay',
        label: 'Chờ Kế toán đi tiền',
        valueText: formatVND(waitingPayAmount),
        subText: `${waitingPayRows.length} phiếu sẵn sàng chi`,
        valueTone: 'amber',
      },
      {
        id: 'acct-paid',
        label: 'Đã giải ngân thực tế',
        valueText: formatVND(totalPaid),
        subText: `${activeRows.filter((r) => r.isPaid).length} hồ sơ hoàn tất`,
        valueTone: 'emerald',
      },
      {
        id: 'acct-doc-check',
        label: 'Hồ sơ cần kiểm tra chứng từ',
        valueText: `${docCheckCount} hồ sơ`,
        subText: 'Hoàn ứng & duyệt in HĐ',
        valueTone: docCheckCount > 0 ? 'amber' : 'slate',
      },
    ];
  }

  if (roleGroup === 'SUPERVISOR') {
    const laborSupplierCount = activeRows.filter(
      (r) => r.filterCategory === 'LABOR' || r.filterCategory === 'SUPPLIER'
    ).length;
    const otherCount = activeRows.filter((r) => r.filterCategory === 'OTHER_EXPENSE').length;
    const attentionCount = activeRows.filter((r) => r.needsAttention).length;
    return [
      {
        id: 'sup-total',
        label: 'Tổng hồ sơ của tôi',
        valueText: `${activeRows.length} hồ sơ`,
        subText: 'PO, Đề xuất & Chi phí ngoài',
        valueTone: 'slate',
      },
      {
        id: 'sup-labor-supplier',
        label: 'Nhân công / Vật tư ngoài',
        valueText: `${laborSupplierCount} hồ sơ`,
        subText: 'Tổ thợ & cửa hàng vật tư',
        valueTone: 'sky',
      },
      {
        id: 'sup-other',
        label: 'Chi phí ngoài / Hoàn ứng',
        valueText: `${otherCount} phiếu`,
        subText: 'Theo dõi hoàn ứng',
        valueTone: 'slate',
      },
      {
        id: 'sup-attention',
        label: 'Đang chờ xử lý / Bổ sung',
        valueText: `${attentionCount} hồ sơ`,
        subText: 'Cần theo dõi',
        valueTone: attentionCount > 0 ? 'amber' : 'emerald',
      },
    ];
  }

  // MANAGEMENT: Giám đốc / GĐDA / PM / Purchasing
  const waitingPurchasingCount = activeRows.filter((r) => r.isWaitingPurchasing).length;
  return [
    {
      id: 'mgmt-total',
      label: 'Tổng giá trị PO & Chi phí ngoài',
      valueText: formatVND(totalValue),
      subText: `${activeRows.length} hồ sơ hiệu lực`,
      valueTone: 'slate',
    },
    {
      id: 'mgmt-waiting-pur',
      label: 'Chờ Purchasing xử lý',
      valueText: `${waitingPurchasingCount} hồ sơ`,
      subText: 'Lập PO, Hợp đồng & ĐNTT',
      valueTone: waitingPurchasingCount > 0 ? 'amber' : 'slate',
    },
    {
      id: 'mgmt-waiting-acct',
      label: 'Chờ Kế toán đi tiền',
      valueText: formatVND(waitingPayAmount),
      subText: `${waitingPayRows.length} phiếu chờ chi`,
      valueTone: waitingPayRows.length > 0 ? 'sky' : 'slate',
    },
    {
      id: 'mgmt-paid',
      label: 'Đã giải ngân thực tế',
      valueText: formatVND(totalPaid),
      subText: `${activeRows.filter((r) => r.isPaid).length} hồ sơ đã thanh toán`,
      valueTone: 'emerald',
    },
  ];
}
