import { Kt02Entry, PaymentRequest, Project, PurchaseOrder, UserAccount } from '../types/nikkoh';
import { syncPaymentRequestsWithPurchaseOrders } from './paymentRequests';
import {
  computePoFinancials,
  computePoLivePaymentProgress,
  isPurchaseOrderPaidFromSiteAdvance,
  normalizeLaborSettlementToGross,
  syncPurchaseOrderToKt02,
} from './purchaseOrders';

const SYSTEM_SYNC_ACTOR: Pick<UserAccount, 'id' | 'name' | 'role'> = {
  id: 'system-financial-sync',
  name: 'Hệ thống Chuẩn hóa Công thức',
  role: 'ACCOUNTANT',
};

function buildProjectFinancialFingerprint(project: Project): string {
  const pos = (project.purchaseOrders ?? []).map((po) => ({
    id: po.id,
    totalAmount: po.totalAmount ?? null,
    finalSettlementAmount: po.finalSettlementAmount ?? null,
    paidAmount: po.paidAmount ?? null,
    remainingAmount: po.remainingAmount ?? null,
    laborTotalGross: po.laborTotalGross ?? null,
    laborTncnTax: po.laborTncnTax ?? null,
    laborTotalNet: po.laborTotalNet ?? null,
    installments: (po.installments ?? []).map((inst) => ({
      id: inst.id,
      amount: Math.round(inst.amount || 0),
      percent: Number(inst.percent) || 0,
      isPaid: Boolean(inst.isPaid),
      linkedPaymentRequestId: inst.linkedPaymentRequestId ?? null,
    })),
  }));

  const reqs = (project.paymentRequests ?? []).map((r) => ({
    id: r.id,
    poId: r.poId,
    installmentId: r.installmentId,
    status: r.status,
    contractTotalAmount: Math.round(r.contractTotalAmount || 0),
    requestedAmount: Math.round(r.requestedAmount || 0),
    actualPaymentAmount: Math.round(r.actualPaymentAmount || 0),
    laborGrossAmount:
      typeof r.laborGrossAmount === 'number' ? Math.round(r.laborGrossAmount) : null,
    laborTncnTaxAmount:
      typeof r.laborTncnTaxAmount === 'number' ? Math.round(r.laborTncnTaxAmount) : null,
  }));

  const kt02 = (project.kt02Entries ?? []).map((e) => ({
    id: e.id,
    purchaseOrderId: e.purchaseOrderId ?? null,
    recordState: e.recordState ?? 'ACTIVE',
    preTaxAmount: Math.round(e.preTaxAmount || 0),
    vatPercent: Number(e.vatPercent || 0),
    tncnPercent: Number(e.tncnPercent || 0),
    variationAmount: Math.round(e.variationAmount || 0),
    settledAmount:
      typeof e.settledAmount === 'number' ? Math.round(e.settledAmount) : null,
    installments: (e.installments ?? []).map((inst) => ({
      id: inst.id,
      amount: Math.round(inst.amount || 0),
      date: inst.date ?? '',
    })),
  }));

  return JSON.stringify({ pos, reqs, kt02 });
}

function normalizePurchaseOrderFinancials(
  po: PurchaseOrder,
  paymentRequests: PaymentRequest[],
  allProjectPos: PurchaseOrder[]
): PurchaseOrder {
  if (po.status === 'CANCELLED') return po;

  const fin = computePoFinancials(po);
  const normalizedSettlement =
    typeof po.finalSettlementAmount === 'number' && po.finalSettlementAmount > 0
      ? po.partnerType === 'LABOR'
        ? normalizeLaborSettlementToGross(po, po.finalSettlementAmount, fin.totalAmount)
        : Math.round(po.finalSettlementAmount)
      : po.finalSettlementAmount;

  const poWithNormalizedSettlement: PurchaseOrder =
    normalizedSettlement !== po.finalSettlementAmount
      ? { ...po, finalSettlementAmount: normalizedSettlement }
      : po;

  const live = computePoLivePaymentProgress(
    poWithNormalizedSettlement,
    paymentRequests,
    allProjectPos
  );

  const nextInstallments = poWithNormalizedSettlement.installments.map((inst) => {
    const instLive = live.installments.find((li) => li.id === inst.id);
    if (!instLive) return inst;

    const rawPct = Number(inst.percent) || 0;
    const nextPercent =
      rawPct > 100 || rawPct < 0
        ? live.finalSettlementGross > 0
          ? Math.min(
              100,
              Math.max(
                0,
                Math.round((instLive.displayAmount / live.finalSettlementGross) * 1000) / 10
              )
            )
          : 0
        : rawPct;

    return {
      ...inst,
      amount: instLive.displayAmount,
      percent: nextPercent,
      isPaid: Boolean(inst.isPaid || instLive.isPaid),
      paidDate: instLive.paidDate || inst.paidDate,
      voucherNumber: instLive.voucherNumber || inst.voucherNumber,
    };
  });

  const laborFields =
    live.isLabor && live.tncnRate > 0
      ? (() => {
          const baseGross = fin.totalAmount;
          const baseTncn = Math.round((baseGross * live.tncnRate) / 100);
          const baseNet = Math.max(0, baseGross - baseTncn);
          return {
            laborTotalGross: baseGross,
            laborTncnTax: baseTncn,
            laborTotalNet: baseNet,
          };
        })()
      : {};

  return {
    ...poWithNormalizedSettlement,
    ...laborFields,
    totalAmount: fin.totalAmount,
    paidAmount: live.actualPaidTotal,
    remainingAmount: live.remainingPayable,
    installments: nextInstallments,
  };
}

/**
 * Chuẩn hóa & tính toán đồng bộ 100% số liệu PO -> ĐNTT -> KT-02 cho toàn bộ dự án
 * (bao gồm cả dự án đang chạy và dự án đã hoàn thành COMPLETED).
 * Tuyệt đối không xóa chứng từ lịch sử, không làm mất chữ ký hay số tiền đã thanh toán thực tế.
 */
export function recalculateAndSyncProject(project: Project): {
  project: Project;
  changed: boolean;
} {
  const existingPos = Array.isArray(project.purchaseOrders) ? project.purchaseOrders : [];
  if (existingPos.length === 0) {
    return { project, changed: false };
  }

  const beforeFingerprint = buildProjectFinancialFingerprint(project);
  const existingReqs = Array.isArray(project.paymentRequests) ? project.paymentRequests : [];
  const stableTimestamp =
    existingPos[0]?.updatedAt || existingPos[0]?.createdAt || '2026-01-01T00:00:00.000Z';

  // Bước 1: Chuẩn hóa PO theo nguyên tắc đồng nhất hệ quy chiếu (Gross - Gross / Net - Net)
  const normalizedPosPass1 = existingPos.map((po) =>
    normalizePurchaseOrderFinancials(po, existingReqs, existingPos)
  );

  // Bước 2: Đồng bộ toàn bộ ĐNTT (giữ nguyên chữ ký, ngày chi, số phiếu chi, trạng thái PAID)
  const syncedDntt = syncPaymentRequestsWithPurchaseOrders(
    {
      ...project,
      purchaseOrders: normalizedPosPass1,
      paymentRequests: existingReqs,
    },
    SYSTEM_SYNC_ACTOR,
    stableTimestamp
  );

  // Bước 3: Cập nhật ngược lại totalAmount / paidAmount / remainingAmount trên từng PO sau khi ĐNTT đồng bộ
  const finalPos = syncedDntt.purchaseOrders.map((po) =>
    normalizePurchaseOrderFinancials(po, syncedDntt.paymentRequests, syncedDntt.purchaseOrders)
  );

  // Bước 4: Đồng bộ bảng Chi phí KT-02 từ toàn bộ PO hiệu lực (giữ nguyên các dòng KT-02 thủ công)
  let nextKt02: Kt02Entry[] = Array.isArray(project.kt02Entries) ? [...project.kt02Entries] : [];
  const orderedActivePos = [
    ...finalPos.filter((p) => p.status !== 'CANCELLED' && !p.isAddendum),
    ...finalPos.filter((p) => p.status !== 'CANCELLED' && p.isAddendum),
  ];

  for (const po of orderedActivePos) {
    if (isPurchaseOrderPaidFromSiteAdvance(po)) continue;
    const synced = syncPurchaseOrderToKt02(
      po,
      nextKt02,
      SYSTEM_SYNC_ACTOR,
      po.updatedAt || stableTimestamp,
      syncedDntt.paymentRequests,
      finalPos
    );
    nextKt02 = synced.entries;
  }

  const candidateProject: Project = {
    ...project,
    purchaseOrders: finalPos,
    paymentRequests: syncedDntt.paymentRequests,
    kt02Entries: nextKt02,
  };

  const afterFingerprint = buildProjectFinancialFingerprint(candidateProject);
  if (beforeFingerprint === afterFingerprint) {
    return { project, changed: false };
  }

  return {
    project: candidateProject,
    changed: true,
  };
}

export function recalculateAndSyncAllProjects(projects: Project[]): {
  projects: Project[];
  changedProjects: Project[];
} {
  const nextProjects: Project[] = [];
  const changedProjects: Project[] = [];

  for (const proj of projects) {
    const res = recalculateAndSyncProject(proj);
    nextProjects.push(res.project);
    if (res.changed) {
      changedProjects.push(res.project);
    }
  }

  return { projects: nextProjects, changedProjects };
}
