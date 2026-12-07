import {
  ContractorEditLog,
  ContractorMilestoneKey,
  ContractorMilestonesState,
  Kt02Entry,
  PaymentRequest,
  PoPaymentInstallment,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { computeKt02RowMetrics } from './kt02';
import { computePoFinancials } from './purchaseOrders';

export function normalizeVnd(value: number | undefined | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

/**
 * Format raw integer string with dot thousand separators (e.g. "1890998" -> "1.890.998").
 */
export function formatDotVndNumber(value: number | undefined | null): string {
  const num = normalizeVnd(value);
  if (num === 0) return '0';
  return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Parse a user-typed formatted string (with dots/spaces/non-digits) into exact integer VNĐ.
 */
export function parseDotVndInput(raw: string): number {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 0;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed);
}

export function isContractorSent(c: ProjectContractor): boolean {
  return (
    c.status === 'Chờ Purchasing xử lý' ||
    c.status === 'Đã chuyển Kế toán' ||
    c.status === 'Đã lập HĐ & Tạm ứng'
  );
}

export function hasMissingLegacyContactOrPayment(c: ProjectContractor): boolean {
  if (!c.name.trim()) return false;
  return (
    !(c.contactPerson ?? '').trim() ||
    !(c.contactPhone ?? '').trim() ||
    !c.paymentMethod
  );
}

export interface ContractorPriceDelta {
  initialQuotedAmount: number;
  finalAmount: number;
  diffAmount: number;
  absDiffAmount: number;
  diffPercent: number;
  kind: 'SAVED' | 'OVER' | 'EQUAL' | 'NONE';
}

export function computeContractorPriceDelta(
  c: Pick<ProjectContractor, 'initialQuotedAmount' | 'quotedAmount'>
): ContractorPriceDelta {
  const initialQuotedAmount = normalizeVnd(c.initialQuotedAmount);
  const finalAmount = normalizeVnd(c.quotedAmount);
  if (initialQuotedAmount <= 0 || finalAmount <= 0) {
    return {
      initialQuotedAmount,
      finalAmount,
      diffAmount: 0,
      absDiffAmount: 0,
      diffPercent: 0,
      kind: 'NONE',
    };
  }
  const diffAmount = initialQuotedAmount - finalAmount;
  const absDiffAmount = Math.abs(diffAmount);
  const diffPercent = Math.round((absDiffAmount / initialQuotedAmount) * 1000) / 10;
  if (diffAmount > 0) {
    return {
      initialQuotedAmount,
      finalAmount,
      diffAmount,
      absDiffAmount,
      diffPercent,
      kind: 'SAVED',
    };
  }
  if (diffAmount < 0) {
    return {
      initialQuotedAmount,
      finalAmount,
      diffAmount,
      absDiffAmount,
      diffPercent,
      kind: 'OVER',
    };
  }
  return {
    initialQuotedAmount,
    finalAmount,
    diffAmount: 0,
    absDiffAmount: 0,
    diffPercent: 0,
    kind: 'EQUAL',
  };
}

export function computeContractorAdvanceAmount(
  c: Pick<ProjectContractor, 'quotedAmount' | 'paymentMethod' | 'advancePercent'>
): number {
  if (c.paymentMethod !== 'INSTALLMENT_ADVANCE') return 0;
  const pct = Math.max(0, Math.min(100, Number(c.advancePercent) || 0));
  return Math.round((normalizeVnd(c.quotedAmount) * pct) / 100);
}

export function formatContractorPaymentRequirement(
  c: Pick<ProjectContractor, 'quotedAmount' | 'paymentMethod' | 'advancePercent'>
): string {
  if (c.paymentMethod === 'FULL_100') {
    return 'Yêu cầu: Thanh toán 100%';
  }
  if (c.paymentMethod === 'INSTALLMENT_ADVANCE') {
    const pct = Math.round(Math.max(0, Math.min(100, Number(c.advancePercent) || 0)) * 10) / 10;
    const advAmt = computeContractorAdvanceAmount(c);
    return `Yêu cầu: Tạm ứng ${pct}% (${formatVND(advAmt)})`;
  }
  return 'Chưa chọn hình thức thanh toán';
}

export interface ContractorValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateContractorForHandover(
  c: ProjectContractor
): ContractorValidationResult {
  const errors: string[] = [];
  if (!c.name.trim()) errors.push('Thiếu tên nhà thầu');
  if (!c.trade.trim()) errors.push('Thiếu hạng mục / phạm vi công việc');
  if (!(c.contactPerson ?? '').trim()) errors.push('Thiếu tên người liên hệ');
  if (!(c.contactPhone ?? '').trim()) errors.push('Thiếu số điện thoại liên hệ');
  if (normalizeVnd(c.quotedAmount) <= 0) {
    errors.push('Giá chốt giao thầu phải lớn hơn 0 VNĐ');
  }
  if (!c.paymentMethod) {
    errors.push('Chưa chọn hình thức thanh toán (Thanh toán 100% hoặc Tạm ứng theo đợt)');
  } else if (c.paymentMethod === 'INSTALLMENT_ADVANCE') {
    const pct = Number(c.advancePercent);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      errors.push('Tỷ lệ % tạm ứng phải nằm trong khoảng 0.1% - 100%');
    }
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}

export function buildInstallmentsFromContractor(
  contractor: ProjectContractor,
  poTotalAmount: number,
  nowMs = Date.now()
): PoPaymentInstallment[] {
  const total = normalizeVnd(poTotalAmount);
  if (contractor.paymentMethod === 'FULL_100') {
    return [
      {
        id: `po-inst-${nowMs}-1`,
        label: 'Đợt 1 - Thanh toán 100%',
        percent: 100,
        amount: total,
        dueCondition:
          'Thanh toán 100% giá trị đơn hàng/hợp đồng sau khi nghiệm thu và nhận đủ chứng từ',
        paymentDays: 15,
        isPaid: false,
      },
    ];
  }

  if (contractor.paymentMethod === 'INSTALLMENT_ADVANCE') {
    const advPct = Math.round(
      Math.max(1, Math.min(100, Number(contractor.advancePercent) || 30)) * 10
    ) / 10;
    if (advPct >= 100) {
      return [
        {
          id: `po-inst-${nowMs}-1`,
          label: 'Đợt 1 - Tạm ứng 100%',
          percent: 100,
          amount: total,
          dueCondition: 'Ngay sau khi ký PO/Hợp đồng và nhận hồ sơ đề nghị tạm ứng',
          paymentDays: 7,
          isPaid: false,
        },
      ];
    }
    const remPct = Math.round((100 - advPct) * 10) / 10;
    const advAmount = Math.round((total * advPct) / 100);
    const remAmount = Math.max(0, total - advAmount);
    return [
      {
        id: `po-inst-${nowMs}-1`,
        label: `Đợt 1 - Tạm ứng ${advPct}%`,
        percent: advPct,
        amount: advAmount,
        dueCondition: 'Ngay sau khi ký PO/Hợp đồng và nhận hồ sơ đề nghị tạm ứng',
        paymentDays: 7,
        isPaid: false,
      },
      {
        id: `po-inst-${nowMs}-2`,
        label: `Đợt 2 - Quyết toán ${remPct}%`,
        percent: remPct,
        amount: remAmount,
        dueCondition: 'Sau khi nghiệm thu hoàn thành và đầy đủ hồ sơ quyết toán',
        paymentDays: 15,
        isPaid: false,
      },
    ];
  }

  return [
    {
      id: `po-inst-${nowMs}-1`,
      label: 'Đợt 1 - Tạm ứng',
      percent: 30,
      amount: Math.round(total * 0.3),
      dueCondition: 'Ngay sau khi ký PO/Hợp đồng và nhận hồ sơ đề nghị tạm ứng',
      paymentDays: 7,
      isPaid: false,
    },
    {
      id: `po-inst-${nowMs}-2`,
      label: 'Đợt 2 - Quyết toán',
      percent: 70,
      amount: Math.max(0, total - Math.round(total * 0.3)),
      dueCondition: 'Sau khi nghiệm thu hoàn thành và đầy đủ hồ sơ quyết toán',
      paymentDays: 15,
      isPaid: false,
    },
  ];
}

export interface ComputedContractorMilestones {
  poCompleted: boolean;
  poLabel: string;
  contractCompleted: boolean;
  contractWaivedBelowThreshold: boolean;
  contractLabel: string;
  dnttCompleted: boolean;
  dnttLabel: string;
  paidCompleted: boolean;
  paidLabel: string;
  linkedPo?: PurchaseOrder;
  linkedPaymentRequests: PaymentRequest[];
  linkedKt02Entry?: Kt02Entry;
  completedStepsCount: number;
}

export function computeContractorMilestones(
  contractor: ProjectContractor,
  project: Pick<Project, 'purchaseOrders' | 'paymentRequests' | 'kt02Entries'>
): ComputedContractorMilestones {
  const pos = project.purchaseOrders ?? [];
  const linkedPo =
    pos.find((p) => p.linkedContractorId === contractor.id) ??
    pos.find(
      (p) =>
        p.partnerName.trim().toLowerCase() === contractor.name.trim().toLowerCase() &&
        Boolean(contractor.name.trim())
    );

  const poFin = linkedPo ? computePoFinancials(linkedPo) : null;
  const poCompleted =
    Boolean(linkedPo && linkedPo.status === 'COMPLETED') ||
    Boolean(contractor.milestones?.poCompleted);

  const contractWaivedBelowThreshold = Boolean(
    linkedPo && poCompleted && poFin && !poFin.needsContract
  );
  const contractCompleted =
    Boolean(
      linkedPo &&
        (linkedPo.contractStatus === 'COMPLETED' || contractWaivedBelowThreshold)
    ) || Boolean(contractor.milestones?.contractCompleted);

  const allPrs = project.paymentRequests ?? [];
  const linkedPaymentRequests = linkedPo
    ? allPrs.filter((r) => r.poId === linkedPo.id)
    : [];

  const dnttCompleted =
    linkedPaymentRequests.some(
      (r) => r.status === 'COMPLETED' || r.status === 'PAID'
    ) || Boolean(contractor.milestones?.dnttCompleted);

  const kt02Entries = (project.kt02Entries ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  const linkedKt02Entry = kt02Entries.find(
    (e) =>
      e.contractorId === contractor.id ||
      (linkedPo && e.purchaseOrderId === linkedPo.id)
  );
  const kt02PaidTotal = linkedKt02Entry
    ? computeKt02RowMetrics(linkedKt02Entry).paidTotal
    : 0;

  const paidCompleted =
    linkedPaymentRequests.some((r) => r.status === 'PAID') ||
    Boolean(linkedPo && linkedPo.installments.some((i) => i.isPaid)) ||
    kt02PaidTotal > 0 ||
    Boolean(contractor.milestones?.paidCompleted);

  const completedStepsCount = [
    poCompleted,
    contractCompleted,
    dnttCompleted,
    paidCompleted,
  ].filter(Boolean).length;

  return {
    poCompleted,
    poLabel: poCompleted
      ? `Đã xong PO (${linkedPo ? linkedPo.poNumber : 'OK'})`
      : linkedPo
      ? `PO Nháp (${linkedPo.poNumber})`
      : 'Chờ lập PO',
    contractCompleted,
    contractWaivedBelowThreshold,
    contractLabel: contractWaivedBelowThreshold
      ? 'Không cần HĐ (≤ 5tr)'
      : contractCompleted
      ? 'Đã xong Hợp đồng'
      : linkedPo && poFin?.needsContract
      ? 'Chờ hoàn thiện HĐ'
      : 'Chờ Hợp đồng',
    dnttCompleted,
    dnttLabel: dnttCompleted ? 'Đã xong ĐNTT' : 'Chờ ĐNTT',
    paidCompleted,
    paidLabel: paidCompleted ? 'Đã thanh toán' : 'Chờ Kế toán chi',
    linkedPo,
    linkedPaymentRequests,
    linkedKt02Entry,
    completedStepsCount,
  };
}

export function diffContractorEdits(
  prevContractors: ProjectContractor[],
  nextContractors: ProjectContractor[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  nowIso = new Date().toISOString()
): {
  contractors: ProjectContractor[];
  newAuditLogs: ContractorEditLog[];
  deletedArchiveLogs: ContractorEditLog[];
} {
  const prevMap = new Map<string, ProjectContractor>(
    prevContractors.map((c) => [c.id, c])
  );
  const nextIds = new Set(nextContractors.map((c) => c.id));
  const newAuditLogs: ContractorEditLog[] = [];
  const deletedArchiveLogs: ContractorEditLog[] = [];

  const updatedNext = nextContractors.map((next) => {
    const prev = prevMap.get(next.id);
    if (!prev || !isContractorSent(prev)) {
      return next;
    }

    const diffs: string[] = [];
    const prevName = prev.name.trim();
    const nextName = next.name.trim();
    const isReplaced = prevName !== nextName && Boolean(prevName) && Boolean(nextName);

    if (prevName !== nextName) {
      diffs.push(`Tên nhà thầu: "${prevName}" → "${nextName}"`);
    }
    if (prev.trade.trim() !== next.trade.trim()) {
      diffs.push(`Hạng mục: "${prev.trade}" → "${next.trade}"`);
    }
    if ((prev.contactPerson ?? '').trim() !== (next.contactPerson ?? '').trim()) {
      diffs.push(
        `Người liên hệ: "${prev.contactPerson || '—'}" → "${next.contactPerson || '—'}"`
      );
    }
    if ((prev.contactPhone ?? '').trim() !== (next.contactPhone ?? '').trim()) {
      diffs.push(
        `SĐT: "${prev.contactPhone || '—'}" → "${next.contactPhone || '—'}"`
      );
    }
    if (normalizeVnd(prev.initialQuotedAmount) !== normalizeVnd(next.initialQuotedAmount)) {
      diffs.push(
        `Giá chào ban đầu: ${formatVND(normalizeVnd(prev.initialQuotedAmount))} → ${formatVND(normalizeVnd(next.initialQuotedAmount))}`
      );
    }
    if (normalizeVnd(prev.quotedAmount) !== normalizeVnd(next.quotedAmount)) {
      diffs.push(
        `Giá chốt giao thầu: ${formatVND(normalizeVnd(prev.quotedAmount))} → ${formatVND(normalizeVnd(next.quotedAmount))}`
      );
    }
    if (
      prev.paymentMethod !== next.paymentMethod ||
      Number(prev.advancePercent ?? 0) !== Number(next.advancePercent ?? 0)
    ) {
      diffs.push(
        `Thanh toán: "${formatContractorPaymentRequirement(prev)}" → "${formatContractorPaymentRequirement(next)}"`
      );
    }
    if (prev.note.trim() !== next.note.trim()) {
      diffs.push(`Ghi chú: "${prev.note || '—'}" → "${next.note || '—'}"`);
    }

    if (diffs.length === 0) return next;

    const log: ContractorEditLog = {
      id: `ctr-log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      contractorId: next.id,
      contractorName: nextName || prevName,
      action: isReplaced ? 'REPLACED' : 'EDITED',
      changesSummary: diffs.join('; '),
      editedById: actor.id,
      editedBy: actor.name,
      editedAt: nowIso,
    };
    newAuditLogs.push(log);

    return {
      ...next,
      editHistory: [log, ...(next.editHistory ?? prev.editHistory ?? [])],
    };
  });

  for (const prev of prevContractors) {
    if (!nextIds.has(prev.id) && isContractorSent(prev)) {
      const log: ContractorEditLog = {
        id: `ctr-del-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        contractorId: prev.id,
        contractorName: prev.name,
        action: 'DELETED',
        changesSummary: `Đã xóa nhà thầu "${prev.name}" (${prev.trade || 'Thầu phụ'} · ${formatVND(normalizeVnd(prev.quotedAmount))})`,
        editedById: actor.id,
        editedBy: actor.name,
        editedAt: nowIso,
      };
      deletedArchiveLogs.push(log);
    }
  }

  return {
    contractors: updatedNext,
    newAuditLogs,
    deletedArchiveLogs,
  };
}

export interface MilestoneTransitionEvent {
  contractor: ProjectContractor;
  milestoneKey: ContractorMilestoneKey;
  milestoneLabel: string;
}

export function reconcileProjectContractorMilestones(
  prevProject: Project,
  nextProject: Project,
  nowIso = new Date().toISOString()
): {
  project: Project;
  newlyCompletedEvents: MilestoneTransitionEvent[];
} {
  const prevMap = new Map<string, ProjectContractor>(
    (prevProject.contractors ?? []).map((c) => [c.id, c])
  );
  const newlyCompletedEvents: MilestoneTransitionEvent[] = [];

  const updatedContractors = (nextProject.contractors ?? []).map((c) => {
    const prevContractor = prevMap.get(c.id);
    const prevComputed = prevContractor
      ? computeContractorMilestones(prevContractor, prevProject)
      : null;
    const nextComputed = computeContractorMilestones(c, nextProject);

    const prevState: ContractorMilestonesState = {
      ...(prevContractor?.milestones ?? c.milestones ?? {}),
    };

    const nextState: ContractorMilestonesState = {
      poCompleted: nextComputed.poCompleted,
      poCompletedAt: nextComputed.poCompleted
        ? prevState.poCompletedAt ?? nowIso
        : undefined,
      contractCompleted: nextComputed.contractCompleted,
      contractCompletedAt: nextComputed.contractCompleted
        ? prevState.contractCompletedAt ?? nowIso
        : undefined,
      dnttCompleted: nextComputed.dnttCompleted,
      dnttCompletedAt: nextComputed.dnttCompleted
        ? prevState.dnttCompletedAt ?? nowIso
        : undefined,
      paidCompleted: nextComputed.paidCompleted,
      paidCompletedAt: nextComputed.paidCompleted
        ? prevState.paidCompletedAt ?? nowIso
        : undefined,
    };

    if (nextComputed.poCompleted && !prevComputed?.poCompleted) {
      newlyCompletedEvents.push({
        contractor: c,
        milestoneKey: 'PO',
        milestoneLabel: 'Đã xong PO',
      });
    }
    if (nextComputed.contractCompleted && !prevComputed?.contractCompleted) {
      newlyCompletedEvents.push({
        contractor: c,
        milestoneKey: 'CONTRACT',
        milestoneLabel: nextComputed.contractWaivedBelowThreshold
          ? 'Đã xong PO (≤ 5tr không cần HĐ)'
          : 'Đã xong Hợp đồng',
      });
    }
    if (nextComputed.dnttCompleted && !prevComputed?.dnttCompleted) {
      newlyCompletedEvents.push({
        contractor: c,
        milestoneKey: 'DNTT',
        milestoneLabel: 'Đã xong ĐNTT',
      });
    }
    if (nextComputed.paidCompleted && !prevComputed?.paidCompleted) {
      newlyCompletedEvents.push({
        contractor: c,
        milestoneKey: 'PAID',
        milestoneLabel: 'Đã thanh toán',
      });
    }

    let nextStatus = c.status;
    if (
      (nextComputed.contractCompleted || nextComputed.paidCompleted) &&
      (c.status === 'Chờ Purchasing xử lý' || c.status === 'Đã chuyển Kế toán')
    ) {
      nextStatus = 'Đã lập HĐ & Tạm ứng';
    }

    return {
      ...c,
      status: nextStatus,
      milestones: nextState,
    };
  });

  return {
    project: {
      ...nextProject,
      contractors: updatedContractors,
    },
    newlyCompletedEvents,
  };
}
