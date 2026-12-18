import {
  Kt02Category,
  Kt02EditHistoryItem,
  Kt02Entry,
  Kt02Installment,
  PaymentRequest,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import {
  hasSiteAdvancePaymentText,
  isPurchaseOrderPaidFromSiteAdvance,
  normalizeLaborSettlementToGross,
} from './purchaseOrders';

export const KT02_CATEGORIES: Kt02Category[] = [
  'Nhà thầu phụ',
  'Tổ thợ - Nhân công',
  'Vật tư công trường',
  'Vật tư - Thiết bị đặt mua',
  'Chi phí khác',
];

function normalizeVnd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function normalizePercent(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

export interface Kt02RowMetrics {
  basePreTaxWithVariation: number;
  vatAmount: number;
  tncnAmount: number;
  contractValueAfterTax: number;
  paidTotal: number;
  pendingInstallmentsTotal: number;
  paidPercent: number;
  hasFinalSettlement: boolean;
  finalSettlementAmount: number;
  effectiveBaseline: number;
  warrantyRetentionAmount: number;
  remainingTotal: number;
  remainingPayableNow: number;
}

export function resolveLinkedPoForKt02Entry(
  entry: Pick<Kt02Entry, 'id' | 'purchaseOrderId' | 'contractorId'>,
  project?: Pick<Project, 'purchaseOrders'>
): PurchaseOrder | undefined {
  const pos = project?.purchaseOrders ?? [];
  if (pos.length === 0) return undefined;
  return pos.find(
    (po) =>
      po.status !== 'CANCELLED' &&
      !isPurchaseOrderPaidFromSiteAdvance(po) &&
      ((entry.purchaseOrderId && po.id === entry.purchaseOrderId) ||
        (po.linkedKt02EntryId && po.linkedKt02EntryId === entry.id))
  );
}

export function computeKt02RowMetrics(
  entry: Kt02Entry,
  linkedPo?: Pick<
    PurchaseOrder,
    'finalSettlementAmount' | 'partnerType' | 'preTaxAmount' | 'vatPercent'
  > &
    Partial<Pick<PurchaseOrder, 'laborTncnTax' | 'laborTotalNet' | 'hdgktgData'>> | null
): Kt02RowMetrics {
  const preTax = normalizeVnd(entry.preTaxAmount);
  const variation = Number.isFinite(entry.variationAmount)
    ? Math.round(entry.variationAmount)
    : 0;
  const basePreTaxWithVariation = Math.max(0, preTax + variation);
  const vatPct = normalizePercent(entry.vatPercent, 0, 50);
  // Với PO Nhân công khoán gọn (HĐGKTG), preTaxAmount đồng bộ từ PO đã là tổng Gross (Net + 10% TNCN),
  // không cộng thêm tncnPercent lần 2 để tuyệt đối tránh tính trùng thuế TNCN vào chi phí KT-02.
  const tncnPct =
    linkedPo?.partnerType === 'LABOR'
      ? 0
      : normalizePercent(entry.tncnPercent, 0, 50);

  const vatAmount = Math.round((basePreTaxWithVariation * vatPct) / 100);
  const tncnAmount = Math.round((basePreTaxWithVariation * tncnPct) / 100);
  const contractValueAfterTax = Math.max(
    0,
    basePreTaxWithVariation + vatAmount + tncnAmount
  );

  const paidTotal = entry.installments.reduce(
    (sum, inst) => sum + normalizeVnd(inst.amount),
    0
  );
  const pendingInstallmentsTotal = entry.installments
    .filter((inst) => !inst.approved)
    .reduce((sum, inst) => sum + normalizeVnd(inst.amount), 0);

  // Ưu tiên tuyệt đối Giá trị Quyết toán cuối cùng (chuẩn hóa về Gross đối với HĐ Nhân công)
  const rawPoFinalSettlement =
    linkedPo &&
    typeof linkedPo.finalSettlementAmount === 'number' &&
    Number.isFinite(linkedPo.finalSettlementAmount) &&
    linkedPo.finalSettlementAmount > 0
      ? Math.round(linkedPo.finalSettlementAmount)
      : 0;
  const poFinalSettlement =
    rawPoFinalSettlement > 0 && linkedPo
      ? normalizeLaborSettlementToGross(
          linkedPo,
          rawPoFinalSettlement,
          contractValueAfterTax ||
            Math.round(
              (Number(linkedPo.preTaxAmount) || 0) *
                (1 + (Number(linkedPo.vatPercent) || 0) / 100)
            )
        )
      : rawPoFinalSettlement;
  const rawEntryFinalSettlement =
    Number.isFinite(entry.settledAmount) && entry.settledAmount > 0
      ? normalizeVnd(entry.settledAmount)
      : 0;
  const entryFinalSettlement =
    rawEntryFinalSettlement > 0 && linkedPo
      ? normalizeLaborSettlementToGross(
          linkedPo,
          rawEntryFinalSettlement,
          contractValueAfterTax
        )
      : rawEntryFinalSettlement;

  const finalSettlementAmount =
    poFinalSettlement > 0
      ? poFinalSettlement
      : entryFinalSettlement > 0
      ? entryFinalSettlement
      : entry.isSettled
      ? normalizeVnd(entry.settledAmount)
      : 0;

  const hasFinalSettlement =
    poFinalSettlement > 0 || entryFinalSettlement > 0 || Boolean(entry.isSettled);

  const effectiveBaseline = hasFinalSettlement
    ? finalSettlementAmount
    : contractValueAfterTax > 0
    ? contractValueAfterTax
    : paidTotal;

  const paidPercent =
    effectiveBaseline > 0
      ? Math.round((paidTotal / effectiveBaseline) * 1000) / 10
      : 0;

  const warrantyPct = entry.hasWarrantyRetention
    ? normalizePercent(entry.warrantyPercent ?? 5, 0, 30)
    : 0;
  const warrantyRetentionAmount = entry.hasWarrantyRetention
    ? Math.round((effectiveBaseline * warrantyPct) / 100)
    : 0;

  const remainingTotal = Math.max(0, effectiveBaseline - paidTotal);
  const remainingPayableNow = Math.max(
    0,
    effectiveBaseline - warrantyRetentionAmount - paidTotal
  );

  return {
    basePreTaxWithVariation,
    vatAmount,
    tncnAmount,
    contractValueAfterTax,
    paidTotal,
    pendingInstallmentsTotal,
    paidPercent,
    hasFinalSettlement,
    finalSettlementAmount,
    effectiveBaseline,
    warrantyRetentionAmount,
    remainingTotal,
    remainingPayableNow,
  };
}

export function isKt02EntryActive(
  entry: Pick<Kt02Entry, 'recordState' | 'status'>
): boolean {
  if (entry.recordState === 'DELETED' || entry.recordState === 'TRANSFERRED_OUT') {
    return false;
  }
  const rawStatus = String(entry.status ?? '').trim().toUpperCase();
  if (rawStatus === 'CANCELLED' || rawStatus === 'ĐÃ HỦY BỎ' || rawStatus === 'DA HUY BO') {
    return false;
  }
  return true;
}

function normalizeTextForAdvanceCheck(input: string | undefined): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function isKt02EntryPaidFromSiteAdvance(
  entry: Kt02Entry,
  project?: Pick<Project, 'purchaseOrders'>
): boolean {
  const pos = project?.purchaseOrders ?? [];
  const matchedPo = pos.find(
    (po) =>
      (entry.purchaseOrderId && po.id === entry.purchaseOrderId) ||
      (po.linkedKt02EntryId && po.linkedKt02EntryId === entry.id)
  );
  if (matchedPo && isPurchaseOrderPaidFromSiteAdvance(matchedPo)) {
    return true;
  }
  const combined = `${entry.vendorName || ''} ${entry.workScope || ''} ${entry.note || ''} ${
    entry.category || ''
  }`;
  if (hasSiteAdvancePaymentText(combined)) {
    return true;
  }
  const text = normalizeTextForAdvanceCheck(combined);
  if (
    text.includes('chi tu nguon tam ung cong truong') ||
    text.includes('chi tu tam ung cong truong') ||
    text.includes('nguon tam ung cong truong') ||
    text.includes('tu nguon tam ung')
  ) {
    return true;
  }
  return false;
}

/**
 * Lọc và chống trùng lặp các dòng KT-02 đang hoạt động:
 * 1. Loại bỏ dòng đã xóa, điều chuyển, hoặc đã hủy (entry / PO / contractor bị CANCELLED hoặc Đã hủy bỏ).
 * 2. Loại bỏ dòng liên kết PO đã chi từ nguồn Tạm ứng công trường (`isPaidFromAdvance` / `SITE_ADVANCE` / ghi chú "Tạm ứng công trường").
 * 3. Chống cộng đúp giữa dòng Đề xuất / Nhà thầu dự kiến chưa lập PO (`!purchaseOrderId`) với dòng PO chính thức cùng `contractorId`.
 * 4. Chống trùng lặp nhiều dòng KT-02 trỏ cùng một `purchaseOrderId` hoặc dòng PO phụ lục đã cộng vào PO gốc.
 */
export function getActiveDeduplicatedKt02Entries(
  entries: Kt02Entry[],
  project?: Pick<Project, 'purchaseOrders' | 'contractors'>
): Kt02Entry[] {
  const allPos = project?.purchaseOrders ?? [];
  const allContractors = project?.contractors ?? [];

  const poById = new Map<string, PurchaseOrder>();
  const poByKt02Id = new Map<string, PurchaseOrder>();
  const activePoByContractorId = new Map<string, PurchaseOrder[]>();

  for (const po of allPos) {
    poById.set(po.id, po);
    if (po.linkedKt02EntryId) {
      poByKt02Id.set(po.linkedKt02EntryId, po);
    }
    if (
      po.status !== 'CANCELLED' &&
      !isPurchaseOrderPaidFromSiteAdvance(po) &&
      po.linkedContractorId
    ) {
      const list = activePoByContractorId.get(po.linkedContractorId) ?? [];
      list.push(po);
      activePoByContractorId.set(po.linkedContractorId, list);
    }
  }

  const contractorById = new Map<string, ProjectContractor>();
  for (const c of allContractors) {
    contractorById.set(c.id, c);
  }

  // Bước 1: Loại bỏ dòng không hoạt động, đã hủy hoặc chi từ nguồn tạm ứng công trường
  const preliminaries: Kt02Entry[] = [];
  for (const entry of entries) {
    if (!isKt02EntryActive(entry)) continue;

    const linkedPo =
      (entry.purchaseOrderId ? poById.get(entry.purchaseOrderId) : undefined) ??
      poByKt02Id.get(entry.id);

    if (linkedPo) {
      if (linkedPo.status === 'CANCELLED') continue;
      if (isPurchaseOrderPaidFromSiteAdvance(linkedPo)) continue;
    } else if (isKt02EntryPaidFromSiteAdvance(entry, project)) {
      continue;
    }

    if (!linkedPo && entry.contractorId) {
      const ctr = contractorById.get(entry.contractorId);
      if (ctr && ctr.status === 'Đã hủy bỏ') continue;
    }

    preliminaries.push(entry);
  }

  // Bước 2: Chống trùng nhiều dòng KT-02 cùng purchaseOrderId (ưu tiên dòng được linkedKt02EntryId trỏ tới / có paidTotal lớn hơn / updatedAt mới hơn)
  const bestByPoId = new Map<string, Kt02Entry>();
  for (const entry of preliminaries) {
    const linkedPo =
      (entry.purchaseOrderId ? poById.get(entry.purchaseOrderId) : undefined) ??
      poByKt02Id.get(entry.id);
    if (!linkedPo) continue;

    const existing = bestByPoId.get(linkedPo.id);
    if (!existing) {
      bestByPoId.set(linkedPo.id, entry);
      continue;
    }
    const existingIsPrimary = linkedPo.linkedKt02EntryId === existing.id;
    const candidateIsPrimary = linkedPo.linkedKt02EntryId === entry.id;
    if (candidateIsPrimary && !existingIsPrimary) {
      bestByPoId.set(linkedPo.id, entry);
      continue;
    }
    if (!candidateIsPrimary && existingIsPrimary) {
      continue;
    }
    const existingPaid = computeKt02RowMetrics(existing).paidTotal;
    const candidatePaid = computeKt02RowMetrics(entry).paidTotal;
    if (candidatePaid > existingPaid) {
      bestByPoId.set(linkedPo.id, entry);
      continue;
    }
    if (candidatePaid === existingPaid && (entry.updatedAt || '') > (existing.updatedAt || '')) {
      bestByPoId.set(linkedPo.id, entry);
    }
  }

  const keptPoEntryIds = new Set<string>(
    Array.from(bestByPoId.values()).map((e) => e.id)
  );
  const keptPoIds = new Set<string>(Array.from(bestByPoId.keys()));

  // Tập contractorId đã có dòng KT-02 gắn PO chính thức đang hoạt động
  const contractorsCoveredByPoEntry = new Set<string>();
  for (const [poId, entry] of bestByPoId.entries()) {
    const po = poById.get(poId);
    if (po?.linkedContractorId) {
      contractorsCoveredByPoEntry.add(po.linkedContractorId);
    }
    if (entry.contractorId) {
      contractorsCoveredByPoEntry.add(entry.contractorId);
    }
  }

  // Bước 3: Lọc bỏ dòng đề xuất dư thừa khi đã có PO chính thức và bỏ dòng PO phụ lục đã gộp vào PO cha
  const result: Kt02Entry[] = [];
  for (const entry of preliminaries) {
    const linkedPo =
      (entry.purchaseOrderId ? poById.get(entry.purchaseOrderId) : undefined) ??
      poByKt02Id.get(entry.id);

    if (linkedPo) {
      if (!keptPoEntryIds.has(entry.id)) continue;
      // Nếu là PO phụ lục đã có PO cha trong bảng KT-02 (giá trị đã cộng vào variationAmount của PO cha) -> không cộng trùng
      if (linkedPo.isAddendum && linkedPo.parentPoId && keptPoIds.has(linkedPo.parentPoId)) {
        continue;
      }
      result.push(entry);
      continue;
    }

    // Dòng dự kiến / chưa gắn PO: nếu contractorId đã có PO chính thức trên bảng KT-02 -> bỏ dòng đề xuất dự kiến để chống cộng đúp
    if (entry.contractorId && contractorsCoveredByPoEntry.has(entry.contractorId)) {
      continue;
    }
    // Trường hợp contractorId có PO chính thức đang hiệu lực nhưng PO đó paidFromAdvance -> bỏ luôn dòng dự kiến trùng
    if (entry.contractorId) {
      const anyPaidFromAdvancePo = allPos.some(
        (po) =>
          po.linkedContractorId === entry.contractorId &&
          isPurchaseOrderPaidFromSiteAdvance(po)
      );
      if (anyPaidFromAdvancePo) continue;
    }

    result.push(entry);
  }

  return result;
}

export type Kt02PipelineStage =
  | 'WAITING_PURCHASING_PO'
  | 'PO_READY_WAITING_DNTT'
  | 'READY_FOR_ACCOUNTANT'
  | 'PAID_OR_ADVANCE';

export interface Kt02PipelineState {
  stage: Kt02PipelineStage;
  label: string;
  subLabel?: string;
  linkedPo?: PurchaseOrder;
  linkedPaymentRequests: PaymentRequest[];
  pendingAccountantDntts: PaymentRequest[];
  paidDntts: PaymentRequest[];
  draftDntts: PaymentRequest[];
  needsContract: boolean;
  isContractCompleted: boolean;
  canAccountantDisburse: boolean;
  showOpenPoTabForPurchasing: boolean;
  needsUrgentAccountantAlert: boolean;
  hasAnyPayment: boolean;
  paidPercent: number;
}

/**
 * Chuẩn hóa 4 trạng thái tuần tự trên Bảng KT-02 (tự động đồng bộ cả các dòng hiện có chưa có PO/ĐNTT):
 * 1. WAITING_PURCHASING_PO: Chờ Purchasing lập PO & HĐ (Cam/Vàng) — Khóa nút chi của Kế toán
 * 2. PO_READY_WAITING_DNTT: Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT (Xanh dương nhạt) — Khóa nút chi của Kế toán
 * 3. READY_FOR_ACCOUNTANT: Chờ Kế toán xử lý (Đã đủ PO & ĐNTT) (Tím/Xanh đậm) — Mở khóa chi & bắn cảnh báo khẩn Kế toán
 * 4. PAID_OR_ADVANCE: Đã tạm ứng [X]% / Đã thanh toán (Xanh lá)
 */
export function resolveKt02PipelineState(
  entry: Kt02Entry,
  project?: Pick<Project, 'purchaseOrders' | 'paymentRequests'>
): Kt02PipelineState {
  const pos = (project?.purchaseOrders ?? []).filter(
    (po) => po.status !== 'CANCELLED' && !isPurchaseOrderPaidFromSiteAdvance(po)
  );
  const linkedPo = pos.find(
    (po) =>
      (entry.purchaseOrderId && po.id === entry.purchaseOrderId) ||
      (po.linkedKt02EntryId && po.linkedKt02EntryId === entry.id) ||
      (entry.contractorId && po.linkedContractorId === entry.contractorId)
  );
  const m = computeKt02RowMetrics(entry, linkedPo);

  const linkedPaymentRequests = linkedPo
    ? (project?.paymentRequests ?? []).filter((pr) => pr.poId === linkedPo.id)
    : [];
  const readyForPaymentDntts = linkedPaymentRequests.filter(
    (pr) =>
      pr.status !== 'PAID' &&
      pr.status !== 'DRAFT' &&
      Boolean(pr.accountantApproval) &&
      Boolean(pr.directorApproval)
  );
  const waitingApprovalDntts = linkedPaymentRequests.filter(
    (pr) =>
      pr.status !== 'PAID' &&
      pr.status !== 'DRAFT' &&
      (!pr.accountantApproval || !pr.directorApproval)
  );
  const pendingAccountantDntts =
    readyForPaymentDntts.length > 0 ? readyForPaymentDntts : waitingApprovalDntts;
  const paidDntts = linkedPaymentRequests.filter((pr) => pr.status === 'PAID');
  const draftDntts = linkedPaymentRequests.filter((pr) => pr.status === 'DRAFT');

  const poTotal = linkedPo
    ? Math.round(linkedPo.preTaxAmount + (linkedPo.preTaxAmount * linkedPo.vatPercent) / 100)
    : 0;
  const needsContract = linkedPo ? linkedPo.partnerType === 'LABOR' || poTotal > 5_000_000 : false;
  const isContractCompleted = linkedPo
    ? !needsContract || linkedPo.contractStatus === 'COMPLETED'
    : false;

  const hasPaidInstallments = m.paidTotal > 0 || paidDntts.length > 0;
  const isFullyPaid =
    entry.isSettled ||
    entry.status === 'Đã quyết toán' ||
    (m.effectiveBaseline > 0 && m.paidTotal >= m.effectiveBaseline) ||
    m.paidPercent >= 100;

  const isNonPoOtherExpense = entry.category === 'Chi phí khác' && !linkedPo;
  const isOtherExpenseLeaderApproved =
    isNonPoOtherExpense &&
    (entry.status === 'Đã duyệt chi' ||
      entry.status === 'Chờ Kế toán xử lý (Đã đủ PO & ĐNTT)' ||
      Boolean(entry.approvedByName));

  // Trạng thái 3 (Ưu tiên khi có ĐNTT đã đủ chữ ký Purchasing + Kế toán + Giám đốc APPROVED chờ đi tiền)
  if (readyForPaymentDntts.length > 0) {
    return {
      stage: 'READY_FOR_ACCOUNTANT',
      label: 'Chờ Kế toán xử lý (Đã đủ PO & ĐNTT)',
      subLabel: hasPaidInstallments
        ? `Đã tạm ứng ${m.paidPercent}% · ${readyForPaymentDntts.length} ĐNTT đã APPROVED chờ chi`
        : 'Giám đốc đã duyệt ĐNTT (APPROVED) — Sẵn sàng đi tiền',
      linkedPo,
      linkedPaymentRequests,
      pendingAccountantDntts: readyForPaymentDntts,
      paidDntts,
      draftDntts,
      needsContract,
      isContractCompleted,
      canAccountantDisburse: true,
      showOpenPoTabForPurchasing: false,
      needsUrgentAccountantAlert: true,
      hasAnyPayment: hasPaidInstallments,
      paidPercent: m.paidPercent,
    };
  }

  // ĐNTT đã lập/gửi nhưng CHƯA đủ Kế toán ký & Giám đốc APPROVED -> KHÓA CỨNG nút đi tiền
  if (waitingApprovalDntts.length > 0) {
    const waitingAcctCount = waitingApprovalDntts.filter((pr) => !pr.accountantApproval).length;
    return {
      stage: 'PO_READY_WAITING_DNTT',
      label: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền',
      subLabel:
        waitingAcctCount > 0
          ? `${waitingAcctCount} ĐNTT chờ Kế toán ký xác nhận & trình Giám đốc`
          : `${waitingApprovalDntts.length} ĐNTT đã đủ chữ ký Purchasing & Kế toán — Chờ Giám đốc APPROVED`,
      linkedPo,
      linkedPaymentRequests,
      pendingAccountantDntts: waitingApprovalDntts,
      paidDntts,
      draftDntts,
      needsContract,
      isContractCompleted,
      canAccountantDisburse: false,
      showOpenPoTabForPurchasing: false,
      needsUrgentAccountantAlert: waitingAcctCount > 0,
      hasAnyPayment: hasPaidInstallments,
      paidPercent: m.paidPercent,
    };
  }

  // Trạng thái 4 (Đã thanh toán / Đã tạm ứng [X]% sau khi Kế toán xác nhận chuyển tiền)
  if (isFullyPaid || hasPaidInstallments) {
    const formattedPct = Number.isInteger(m.paidPercent)
      ? `${m.paidPercent}`
      : `${m.paidPercent}`;
    return {
      stage: 'PAID_OR_ADVANCE',
      label: isFullyPaid ? 'Đã thanh toán' : `Đã tạm ứng ${formattedPct}%`,
      subLabel: entry.isSettled ? 'Đã quyết toán' : undefined,
      linkedPo,
      linkedPaymentRequests,
      pendingAccountantDntts,
      paidDntts,
      draftDntts,
      needsContract,
      isContractCompleted,
      canAccountantDisburse:
        !linkedPo && (isOtherExpenseLeaderApproved || isNonPoOtherExpense || entry.status === 'Đã duyệt chi'),
      showOpenPoTabForPurchasing: Boolean(linkedPo && !isFullyPaid),
      needsUrgentAccountantAlert: false,
      hasAnyPayment: true,
      paidPercent: m.paidPercent,
    };
  }

  // Trạng thái 3 (Luồng riêng cho Chi phí khác đã được Giám đốc / GĐDA duyệt chi)
  if (isOtherExpenseLeaderApproved) {
    return {
      stage: 'READY_FOR_ACCOUNTANT',
      label: 'Chờ Kế toán xử lý (Đã duyệt chi)',
      subLabel: 'Chi phí khác đã được Giám đốc duyệt theo luồng riêng',
      linkedPo,
      linkedPaymentRequests,
      pendingAccountantDntts,
      paidDntts,
      draftDntts,
      needsContract: false,
      isContractCompleted: true,
      canAccountantDisburse: true,
      showOpenPoTabForPurchasing: false,
      needsUrgentAccountantAlert: true,
      hasAnyPayment: false,
      paidPercent: 0,
    };
  }

  // Trạng thái 2 (Purchasing đã lưu PO & Hợp đồng nếu có, nhưng chưa gửi ĐNTT sang Kế toán)
  if (linkedPo) {
    const poNeedsDirectorApproval = !linkedPo.directorApproval;
    return {
      stage: 'PO_READY_WAITING_DNTT',
      label: poNeedsDirectorApproval
        ? 'Đã lập PO — Chờ Giám đốc duyệt PO (APPROVED)'
        : 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT',
      subLabel: poNeedsDirectorApproval
        ? '🔒 Hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT'
        : needsContract && !isContractCompleted
        ? 'Hợp đồng đang nháp — cần hoàn tất & gửi ĐNTT'
        : draftDntts.length > 0
        ? `${draftDntts.length} ĐNTT bản nháp chưa gửi Kế toán`
        : 'Chưa gửi ĐNTT sang Kế toán',
      linkedPo,
      linkedPaymentRequests,
      pendingAccountantDntts,
      paidDntts,
      draftDntts,
      needsContract,
      isContractCompleted,
      canAccountantDisburse: false,
      showOpenPoTabForPurchasing: true,
      needsUrgentAccountantAlert: false,
      hasAnyPayment: false,
      paidPercent: 0,
    };
  }

  // Trạng thái 1 (Mặc định khi vừa tạo mới hoặc dòng cũ chưa có PO/ĐNTT liên kết)
  return {
    stage: 'WAITING_PURCHASING_PO',
    label: 'Chờ Purchasing lập PO & HĐ',
    linkedPo: undefined,
    linkedPaymentRequests: [],
    pendingAccountantDntts: [],
    paidDntts: [],
    draftDntts: [],
    needsContract: false,
    isContractCompleted: false,
    canAccountantDisburse: false,
    showOpenPoTabForPurchasing: true,
    needsUrgentAccountantAlert: false,
    hasAnyPayment: false,
    paidPercent: 0,
  };
}

export interface Kt02ProjectSummary {
  rowCount: number;
  deletedCount: number;
  transferredOutCount: number;
  totalContractValue: number;
  totalEffectiveBaseline: number;
  totalPaid: number;
  totalSettled: number;
  settledRowCount: number;
  totalWarrantyRetention: number;
  totalRemaining: number;
  totalRemainingPayableNow: number;
  totalEffectiveCostForBudget: number;
  pendingPurchasingPoCount: number;
  pendingPurchasingDnttCount: number;
  pendingAccountantCount: number;
  pendingApprovalCount: number;
  editWarningCount: number;
  clientContractValue: number;
  clientVariationsTotal: number;
  clientEffectiveContractValue: number;
  projectedGrossMarginValue: number;
  projectedGrossMarginPercent: number;
}

export function getKt02EffectiveCostTotal(
  entries?: Kt02Entry[],
  project?: Pick<Project, 'purchaseOrders'>
): number {
  if (!entries || entries.length === 0) return 0;
  return entries.reduce((sum, entry) => {
    if (!isKt02EntryActive(entry)) return sum;
    const linkedPo = resolveLinkedPoForKt02Entry(entry, project);
    const m = computeKt02RowMetrics(entry, linkedPo);
    if (m.hasFinalSettlement) {
      return sum + m.effectiveBaseline;
    }
    // Include paid amounts for approved/active entries so budget tracking reflects real cash outflow
    if (entry.status === 'Đã duyệt chi' || entry.status === 'Đã quyết toán') {
      return sum + m.paidTotal;
    }
    // Include approved installments even if a newer installment is waiting approval
    const approvedPaid = entry.installments
      .filter((inst) => inst.approved)
      .reduce((s, inst) => s + normalizeVnd(inst.amount), 0);
    return sum + approvedPaid;
  }, 0);
}

export function computeKt02ProjectTotals(
  entries: Kt02Entry[],
  project: Project
): Kt02ProjectSummary {
  let deletedCount = 0;
  let transferredOutCount = 0;
  for (const entry of entries) {
    if (entry.recordState === 'DELETED') {
      deletedCount += 1;
    } else if (entry.recordState === 'TRANSFERRED_OUT') {
      transferredOutCount += 1;
    }
  }

  const activeEntries = getActiveDeduplicatedKt02Entries(entries, project);
  let activeRowCount = 0;
  let totalContractValue = 0;
  let totalEffectiveBaseline = 0;
  let totalPaid = 0;
  let totalSettled = 0;
  let settledRowCount = 0;
  let totalWarrantyRetention = 0;
  let pendingPurchasingPoCount = 0;
  let pendingPurchasingDnttCount = 0;
  let pendingAccountantCount = 0;
  let pendingApprovalCount = 0;
  let editWarningCount = 0;

  for (const entry of activeEntries) {
    activeRowCount += 1;
    const linkedPo = resolveLinkedPoForKt02Entry(entry, project);
    const m = computeKt02RowMetrics(entry, linkedPo);
    totalContractValue += m.contractValueAfterTax;
    totalEffectiveBaseline += m.effectiveBaseline;
    totalPaid += m.paidTotal;
    if (m.hasFinalSettlement) {
      totalSettled += m.effectiveBaseline;
      settledRowCount += 1;
    }
    totalWarrantyRetention += m.warrantyRetentionAmount;

    const pipeline = resolveKt02PipelineState(entry, project);
    if (pipeline.stage === 'WAITING_PURCHASING_PO') pendingPurchasingPoCount += 1;
    if (pipeline.stage === 'PO_READY_WAITING_DNTT') pendingPurchasingDnttCount += 1;
    if (pipeline.stage === 'READY_FOR_ACCOUNTANT') pendingAccountantCount += 1;
    if (entry.status === 'Chờ duyệt chi') pendingApprovalCount += 1;
    if (entry.hasEditWarning) editWarningCount += 1;
  }

  totalContractValue = Math.max(0, Math.round(totalContractValue));
  totalEffectiveBaseline = Math.max(0, Math.round(totalEffectiveBaseline));
  totalPaid = Math.max(0, Math.round(totalPaid));
  totalSettled = Math.max(0, Math.round(totalSettled));
  totalWarrantyRetention = Math.max(0, Math.round(totalWarrantyRetention));

  // Dự chi (Công nợ còn phải trả) tính trực tiếp từ hiệu Tổng Cam Kết Chi - Thực chi
  // để luôn đảm bảo Thực chi + Dự chi === 100% Tổng Cam Kết Chi
  const totalRemaining = Math.max(0, totalEffectiveBaseline - totalPaid);
  const totalRemainingPayableNow = Math.max(
    0,
    totalEffectiveBaseline - totalWarrantyRetention - totalPaid
  );

  const totalEffectiveCostForBudget = getKt02EffectiveCostTotal(activeEntries, project);
  const clientVariationsTotal = (project.contractVariations ?? []).reduce(
    (sum, v) => sum + v.amount,
    0
  );
  const clientEffectiveContractValue =
    project.contractValue + clientVariationsTotal;
  const baselineCost = Math.max(totalEffectiveBaseline, totalEffectiveCostForBudget);
  const projectedGrossMarginValue = clientEffectiveContractValue - baselineCost;
  const projectedGrossMarginPercent =
    clientEffectiveContractValue > 0
      ? Math.round(
          (projectedGrossMarginValue / clientEffectiveContractValue) * 1000
        ) / 10
      : 0;

  return {
    rowCount: activeRowCount,
    deletedCount,
    transferredOutCount,
    totalContractValue,
    totalEffectiveBaseline,
    totalPaid,
    totalSettled,
    settledRowCount,
    totalWarrantyRetention,
    totalRemaining,
    totalRemainingPayableNow,
    totalEffectiveCostForBudget,
    pendingPurchasingPoCount,
    pendingPurchasingDnttCount,
    pendingAccountantCount,
    pendingApprovalCount,
    editWarningCount,
    clientContractValue: project.contractValue,
    clientVariationsTotal,
    clientEffectiveContractValue,
    projectedGrossMarginValue,
    projectedGrossMarginPercent,
  };
}

/**
 * Tự động đồng bộ danh sách Nhà thầu dự kiến từ lúc khởi tạo dự án thành các dòng KT-02
 * mà không ghi đè dữ liệu Kế toán đã chỉnh sửa trước đó.
 */
export function syncContractorsToKt02Entries(
  contractors: ProjectContractor[] | undefined,
  existingEntries: Kt02Entry[] | undefined,
  creator: Pick<UserAccount, 'id' | 'name' | 'role'>,
  nowIso = new Date().toISOString(),
  purchaseOrders?: PurchaseOrder[]
): Kt02Entry[] {
  const current = existingEntries ? [...existingEntries] : [];
  if (!contractors || contractors.length === 0) return current;

  const existingByContractorId = new Map<string, number>();
  current.forEach((entry, idx) => {
    if (entry.contractorId) {
      existingByContractorId.set(entry.contractorId, idx);
    }
  });

  // Các contractor đã có PO chính thức (có dòng KT-02 hoặc chi từ tạm ứng công trường) -> không tạo lại dòng dự kiến trùng lặp
  const contractorIdsCoveredByPo = new Set<string>();
  if (Array.isArray(purchaseOrders) && purchaseOrders.length > 0) {
    const activePoIdsInKt02 = new Set(
      current
        .filter((e) => isKt02EntryActive(e) && e.purchaseOrderId)
        .map((e) => e.purchaseOrderId as string)
    );
    const activeKt02Ids = new Set(
      current.filter((e) => isKt02EntryActive(e)).map((e) => e.id)
    );
    for (const po of purchaseOrders) {
      if (po.status === 'CANCELLED' || !po.linkedContractorId) continue;
      if (
        isPurchaseOrderPaidFromSiteAdvance(po) ||
        activePoIdsInKt02.has(po.id) ||
        (po.linkedKt02EntryId && activeKt02Ids.has(po.linkedKt02EntryId))
      ) {
        contractorIdsCoveredByPo.add(po.linkedContractorId);
      }
    }
  }

  for (const c of contractors) {
    if (!c.name.trim()) continue;
    if (c.status === 'Đã hủy bỏ') {
      const existingIdx = existingByContractorId.get(c.id);
      if (existingIdx !== undefined) {
        const target = current[existingIdx];
        if (
          isKt02EntryActive(target) &&
          !target.purchaseOrderId &&
          computeKt02RowMetrics(target).paidTotal === 0
        ) {
          current[existingIdx] = {
            ...target,
            recordState: 'DELETED',
            deletedAt: c.cancelledAt || nowIso,
            deletedById: c.cancelledById || creator.id,
            deletedByName: c.cancelledByName || creator.name,
            deleteReason: c.cancelReason || 'Đã hủy bỏ mục dự kiến',
          };
        }
      }
      continue;
    }
    if (contractorIdsCoveredByPo.has(c.id)) {
      continue;
    }
    const hasAdv = c.paymentMethod === 'INSTALLMENT_ADVANCE';
    const advPct = hasAdv
      ? Math.round(Math.min(100, Math.max(0, Number(c.advancePercent) || 0)) * 10) / 10
      : 0;
    const reqAdvAmt = hasAdv
      ? Math.round((normalizeVnd(c.quotedAmount) * advPct) / 100)
      : 0;
    const isSentStatus =
      c.status === 'Chờ Purchasing xử lý' || c.status === 'Đã chuyển Kế toán';

    const existingIdx = existingByContractorId.get(c.id);
    if (existingIdx !== undefined) {
      // Only sync basic name/scope/quote/advance if Accountant hasn't manually edited/settled and entry is still active
      const target = current[existingIdx];
      if (
        isKt02EntryActive(target) &&
        target.editHistory.length === 0 &&
        target.installments.length === 0 &&
        !target.isSettled
      ) {
        const isLegacyPrePoStatus =
          !target.purchaseOrderId &&
          (target.status === 'Chờ Kế toán xử lý' ||
            target.status === 'Nháp Kế toán');
        current[existingIdx] = {
          ...target,
          vendorName: c.name.trim(),
          workScope: c.trade.trim() || target.workScope,
          preTaxAmount: normalizeVnd(c.quotedAmount),
          hasAdvance: hasAdv,
          advancePercent: advPct,
          requestedAdvanceAmount: reqAdvAmt,
          status:
            isLegacyPrePoStatus
              ? 'Chờ Purchasing lập PO & HĐ'
              : target.status,
          note: c.note.trim() || target.note,
        };
      }
      continue;
    }

    current.push({
      id: `kt02-c-${c.id}`,
      contractorId: c.id,
      category: 'Nhà thầu phụ',
      vendorName: c.name.trim(),
      workScope: c.trade.trim() || 'Thi công hạng mục thầu phụ',
      preTaxAmount: normalizeVnd(c.quotedAmount),
      vatPercent: 0,
      tncnPercent: 0,
      variationAmount: 0,
      hasAdvance: hasAdv,
      advancePercent: advPct,
      requestedAdvanceAmount: reqAdvAmt,
      installments: [],
      isSettled: false,
      settledAmount: 0,
      hasWarrantyRetention: true,
      warrantyPercent: 5,
      status: isSentStatus ? 'Chờ Purchasing lập PO & HĐ' : 'Chờ Purchasing lập PO & HĐ',
      hasEditWarning: false,
      editHistory: [],
      note: c.note.trim(),
      createdById: creator.id,
      createdByName: creator.name,
      createdByRole: creator.role,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return current;
}

// ============================================================================
// RBAC & WORKFLOW MUTATORS (4-ROLE MODEL)
// ============================================================================

export function canAccountantEditKt02(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

export function canLeaderApproveKt02(
  user: UserAccount,
  project: Project
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (user.role === 'PROJECT_DIRECTOR') {
    return (
      !project.isDirectPM &&
      (project.directorId === user.id || project.createdById === user.id)
    );
  }
  return false;
}

export function getKt02ApproverRoleLabel(project: Project): string {
  return project.isDirectPM || !project.directorId
    ? 'Giám đốc công ty (Super Admin)'
    : 'Giám đốc dự án (GĐDA)';
}

export interface Kt02MutationResult {
  ok: boolean;
  entries?: Kt02Entry[];
  entry?: Kt02Entry;
  error?: string;
}

export interface FieldPaymentRequestPayload {
  category: Kt02Category;
  vendorName: string;
  workScope: string;
  preTaxAmount: number;
  hasAdvance: boolean;
  advancePercent: number;
  note?: string;
}

/**
 * Giám sát công trường (+ Báo Tổ thợ / Vật tư ngoài)
 * hoặc Mua hàng (+ Báo Vật tư / Thiết bị đặt mua)
 * gửi yêu cầu sang Kế toán xử lý.
 */
export function createFieldKt02Request(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  payload: FieldPaymentRequestPayload,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (actor.role !== 'SITE_SUPERVISOR' && actor.role !== 'PURCHASING') {
    return {
      ok: false,
      error:
        'Chỉ Giám sát công trình hoặc Mua hàng mới sử dụng biểu mẫu báo chi phí hiện trường / đặt mua này.',
    };
  }
  if (!payload.vendorName.trim() || !payload.workScope.trim()) {
    return {
      ok: false,
      error: 'Vui lòng nhập đầy đủ Tên đối tượng/NCC và Nội dung công việc/vật tư.',
    };
  }
  const preTax = normalizeVnd(payload.preTaxAmount);
  if (preTax <= 0) {
    return { ok: false, error: 'Số tiền trước thuế phải lớn hơn 0 VNĐ.' };
  }

  const hasAdvance = Boolean(payload.hasAdvance);
  const advancePercent = hasAdvance
    ? normalizePercent(payload.advancePercent, 0, 100)
    : 0;
  const requestedAdvanceAmount = hasAdvance
    ? Math.round((preTax * advancePercent) / 100)
    : 0;

  const newEntry: Kt02Entry = {
    id: `kt02-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    category: payload.category,
    vendorName: payload.vendorName.trim(),
    workScope: payload.workScope.trim(),
    preTaxAmount: preTax,
    vatPercent: 0,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance,
    advancePercent,
    requestedAdvanceAmount,
    installments: [],
    isSettled: false,
    settledAmount: 0,
    hasWarrantyRetention: false,
    warrantyPercent: 5,
    status: 'Chờ Purchasing lập PO & HĐ',
    hasEditWarning: false,
    editHistory: [],
    note: (payload.note ?? '').trim(),
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: newEntry,
    entries: [newEntry, ...existingEntries],
  };
}

export interface AccountantUpsertKt02Payload {
  id?: string;
  category: Kt02Category;
  vendorName: string;
  workScope: string;
  preTaxAmount: number;
  vatPercent: number;
  tncnPercent: number;
  variationAmount: number;
  hasWarrantyRetention: boolean;
  warrantyPercent: number;
  note?: string;
}

/**
 * Kế toán thêm mới hoặc chỉnh sửa dòng công nợ KT-02.
 * Khi chỉnh sửa dòng đã có, hệ thống TỰ ĐỘNG gắn Tam giác cảnh báo màu vàng (hasEditWarning = true)
 * và lưu lịch sử thay đổi (số cũ -> số mới, thời gian, người sửa).
 */
export function accountantUpsertKt02Entry(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  payload: AccountantUpsertKt02Payload,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error:
        'Chỉ Kế toán (Accountant) mới có quyền nhập và chỉnh sửa số liệu bảng công nợ KT-02.',
    };
  }
  if (!payload.vendorName.trim() || !payload.workScope.trim()) {
    return {
      ok: false,
      error: 'Vui lòng nhập Tên nhà thầu / đối tượng và Nội dung công việc.',
    };
  }

  const preTaxAmount = normalizeVnd(payload.preTaxAmount);
  const vatPercent = normalizePercent(payload.vatPercent, 0, 50);
  const tncnPercent = normalizePercent(payload.tncnPercent, 0, 50);
  const variationAmount = Number.isFinite(payload.variationAmount)
    ? Math.round(payload.variationAmount)
    : 0;
  const warrantyPercent = normalizePercent(payload.warrantyPercent ?? 5, 0, 30);

  if (!payload.id) {
    const created: Kt02Entry = {
      id: `kt02-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      category: payload.category,
      vendorName: payload.vendorName.trim(),
      workScope: payload.workScope.trim(),
      preTaxAmount,
      vatPercent,
      tncnPercent,
      variationAmount,
      hasAdvance: false,
      advancePercent: 0,
      requestedAdvanceAmount: 0,
      installments: [],
      isSettled: false,
      settledAmount: 0,
      hasWarrantyRetention: Boolean(payload.hasWarrantyRetention),
      warrantyPercent,
      status: 'Nháp Kế toán',
      hasEditWarning: false,
      editHistory: [],
      note: (payload.note ?? '').trim(),
      createdById: actor.id,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      entry: created,
      entries: [created, ...existingEntries],
    };
  }

  const existing = existingEntries.find((e) => e.id === payload.id);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ cần chỉnh sửa.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển sang dự án khác nên chỉ giữ để lưu vết, không thể chỉnh sửa.',
    };
  }

  const diffLogs: Kt02EditHistoryItem[] = [];
  const pushDiff = (fieldLabel: string, oldVal: string, newVal: string) => {
    if (oldVal !== newVal) {
      diffLogs.push({
        id: `kt02-h-${Date.now()}-${diffLogs.length}`,
        fieldLabel,
        oldValue: oldVal,
        newValue: newVal,
        editedBy: actor.name,
        editedAt: nowIso,
      });
    }
  };

  pushDiff('Phân loại', existing.category, payload.category);
  pushDiff('Nhà thầu / Đối tượng', existing.vendorName, payload.vendorName.trim());
  pushDiff('Nội dung công việc', existing.workScope, payload.workScope.trim());
  pushDiff(
    'Giá trị HĐ/BG/PO (trước thuế)',
    formatVND(existing.preTaxAmount),
    formatVND(preTaxAmount)
  );
  pushDiff('Thuế VAT (%)', `${existing.vatPercent}%`, `${vatPercent}%`);
  pushDiff('Thuế TNCN (%)', `${existing.tncnPercent}%`, `${tncnPercent}%`);
  pushDiff(
    'Phát sinh HĐ/PO',
    formatVND(existing.variationAmount),
    formatVND(variationAmount)
  );
  pushDiff(
    'Giữ bảo hành',
    existing.hasWarrantyRetention ? `${existing.warrantyPercent}%` : 'Không',
    payload.hasWarrantyRetention ? `${warrantyPercent}%` : 'Không'
  );

  const hasChanges = diffLogs.length > 0;
  const updated: Kt02Entry = {
    ...existing,
    category: payload.category,
    vendorName: payload.vendorName.trim(),
    workScope: payload.workScope.trim(),
    preTaxAmount,
    vatPercent,
    tncnPercent,
    variationAmount,
    hasWarrantyRetention: Boolean(payload.hasWarrantyRetention),
    warrantyPercent,
    note: (payload.note ?? '').trim(),
    hasEditWarning: existing.hasEditWarning || hasChanges,
    editHistory: [...diffLogs, ...existing.editHistory],
    status:
      existing.status === 'Chờ Kế toán xử lý' ? 'Nháp Kế toán' : existing.status,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === existing.id ? updated : e)),
  };
}

export function accountantDeleteKt02Entry(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  entryId: string
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán (Accountant) mới có quyền xóa dòng công nợ KT-02.',
    };
  }
  const target = existingEntries.find((e) => e.id === entryId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  return {
    ok: true,
    entry: target,
    entries: existingEntries.filter((e) => e.id !== entryId),
  };
}

export function accountantAddKt02Installment(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  entryId: string,
  payload: { label?: string; amount: number; date: string; note?: string },
  nowIso = new Date().toISOString(),
  project?: Pick<Project, 'purchaseOrders' | 'paymentRequests'>
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền thêm đợt tạm ứng / thanh toán.',
    };
  }
  const existing = existingEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển đi, không thể thêm đợt chi.',
    };
  }
  if (project) {
    const pipeline = resolveKt02PipelineState(existing, project);
    if (!pipeline.canAccountantDisburse) {
      return {
        ok: false,
        error: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền.',
      };
    }
  }
  const amount = normalizeVnd(payload.amount);
  if (amount <= 0) {
    return { ok: false, error: 'Số tiền đợt thanh toán phải lớn hơn 0 VNĐ.' };
  }

  const nextIndex = existing.installments.length + 1;
  const label = (payload.label ?? '').trim() || `Lần ${nextIndex}`;
  const newInst: Kt02Installment = {
    id: `kt02-inst-${Date.now()}-${nextIndex}`,
    label,
    amount,
    date: payload.date || nowIso.slice(0, 10),
    note: (payload.note ?? '').trim(),
    approved: false,
  };

  const oldPaid = computeKt02RowMetrics(existing).paidTotal;
  const newPaid = oldPaid + amount;
  const editItem: Kt02EditHistoryItem = {
    id: `kt02-h-${Date.now()}`,
    fieldLabel: `Thêm đợt chi (${label})`,
    oldValue: formatVND(oldPaid),
    newValue: formatVND(newPaid),
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updated: Kt02Entry = {
    ...existing,
    installments: [...existing.installments, newInst],
    hasEditWarning: true,
    editHistory: [editItem, ...existing.editHistory],
    status:
      existing.status === 'Chờ Kế toán xử lý' ? 'Nháp Kế toán' : existing.status,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === entryId ? updated : e)),
  };
}

export function accountantRemoveKt02Installment(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  entryId: string,
  installmentId: string,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền xóa đợt thanh toán.',
    };
  }
  const existing = existingEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển đi, không thể thay đổi đợt thanh toán.',
    };
  }
  const target = existing.installments.find((i) => i.id === installmentId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy đợt thanh toán.' };
  }

  const oldPaid = computeKt02RowMetrics(existing).paidTotal;
  const newPaid = Math.max(0, oldPaid - normalizeVnd(target.amount));
  const editItem: Kt02EditHistoryItem = {
    id: `kt02-h-${Date.now()}`,
    fieldLabel: `Xóa đợt chi (${target.label})`,
    oldValue: formatVND(oldPaid),
    newValue: formatVND(newPaid),
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updated: Kt02Entry = {
    ...existing,
    installments: existing.installments.filter((i) => i.id !== installmentId),
    hasEditWarning: true,
    editHistory: [editItem, ...existing.editHistory],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === entryId ? updated : e)),
  };
}

export function accountantSubmitKt02ForApproval(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  entryId: string,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền gửi duyệt chi cho Trưởng dự án.',
    };
  }
  const existing = existingEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển đi, không thể gửi duyệt chi.',
    };
  }
  const updated: Kt02Entry = {
    ...existing,
    status: 'Chờ duyệt chi',
    updatedAt: nowIso,
  };
  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === entryId ? updated : e)),
  };
}

export function accountantSettleKt02Entry(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  entryId: string,
  settledAmount: number,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (!canAccountantEditKt02(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền chốt Quyết toán hạng mục công nợ.',
    };
  }
  const existing = existingEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển đi, không thể quyết toán.',
    };
  }
  const normalized = normalizeVnd(settledAmount);
  if (normalized <= 0) {
    return { ok: false, error: 'Giá trị quyết toán phải lớn hơn 0 VNĐ.' };
  }

  const prevLabel = existing.isSettled
    ? formatVND(existing.settledAmount)
    : 'Chưa quyết toán';
  const editItem: Kt02EditHistoryItem = {
    id: `kt02-h-${Date.now()}`,
    fieldLabel: 'Chốt Giá trị Quyết toán',
    oldValue: prevLabel,
    newValue: formatVND(normalized),
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updated: Kt02Entry = {
    ...existing,
    isSettled: true,
    settledAmount: normalized,
    status: 'Đã quyết toán',
    settledByName: actor.name,
    settledAt: nowIso,
    hasEditWarning: existing.isSettled ? true : existing.hasEditWarning,
    editHistory: [editItem, ...existing.editHistory],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === entryId ? updated : e)),
  };
}

export function leaderApproveKt02Entry(
  existingEntries: Kt02Entry[],
  actor: UserAccount,
  project: Project,
  entryId: string,
  nowIso = new Date().toISOString()
): Kt02MutationResult {
  if (!canLeaderApproveKt02(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty hoặc Giám đốc dự án phụ trách mới có quyền phê duyệt chi / điều chỉnh.',
    };
  }
  const existing = existingEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ đã bị xóa hoặc điều chuyển đi, không thể phê duyệt.',
    };
  }

  const approvedInstallments = existing.installments.map((inst) =>
    inst.approved
      ? inst
      : {
          ...inst,
          approved: true,
          approvedBy: actor.name,
          approvedAt: nowIso,
        }
  );

  const updated: Kt02Entry = {
    ...existing,
    installments: approvedInstallments,
    status: existing.isSettled ? 'Đã quyết toán' : 'Đã duyệt chi',
    approvedByName: actor.name,
    approvedAt: nowIso,
    hasEditWarning: false,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    entry: updated,
    entries: existingEntries.map((e) => (e.id === entryId ? updated : e)),
  };
}
