import {
  PaymentRequest,
  Project,
  PurchaseOrder,
} from '../types/nikkoh';
import { computePoFinancials } from './purchaseOrders';

export type AddendumRoutingMode =
  | 'NEW_FIRST_PACKAGE'
  | 'NEW_INDEPENDENT_PACKAGE' // Tình huống A: Gói cũ đã thanh toán 100% -> PO-02 + HĐ mới + ĐNTT mới
  | 'ATTACH_ADDENDUM'; // Tình huống B: Gói cũ chưa thanh toán hết -> PO Phát sinh + Phụ lục HĐ

export interface AddendumRoutingResult {
  mode: AddendumRoutingMode;
  isAddendum: boolean;
  /** PO gốc để gắn phụ lục (chỉ có ở Tình huống B) */
  rootPo: PurchaseOrder | null;
  /** PO gần nhất cùng đối tác được đối chiếu */
  matchedPo: PurchaseOrder | null;
  /** Số thứ tự phụ lục (1 => PL01) cho Tình huống B */
  addendumIndex: number;
  /** Số thứ tự gói độc lập (2 => PO-02) cho Tình huống A */
  packageSequence: number;
  /** Gợi ý số Phụ lục HĐ kế thừa số HĐ gốc (Tình huống B) */
  suggestedContractNumber: string | null;
  /** Nhãn tóm tắt hiển thị trên form & thông báo */
  badgeLabel: string;
  summaryText: string;
}

function normalizePartnerKey(name?: string | null): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Kiểm tra 1 PO đã thanh toán 100% hay chưa (đã đóng dấu đỏ ĐÃ THANH TOÁN toàn bộ các đợt).
 */
export function isPoFullyPaid(
  po: PurchaseOrder,
  paymentRequests: PaymentRequest[] = []
): boolean {
  const fin = computePoFinancials(po);
  const installments = po.installments ?? [];
  if (installments.length === 0) return false;

  const targetTotal =
    fin.hasFinalSettlement && typeof fin.finalSettlementAmount === 'number'
      ? fin.finalSettlementAmount
      : fin.totalAmount;

  const paidSum = installments.reduce((sum, inst) => {
    const matchedPaidPr = paymentRequests.find(
      (r) =>
        r.poId === po.id &&
        r.installmentId === inst.id &&
        r.status === 'PAID'
    );
    if (inst.isPaid || matchedPaidPr) {
      return (
        sum +
        (matchedPaidPr?.actualPaymentAmount ||
          matchedPaidPr?.requestedAmount ||
          inst.amount)
      );
    }
    return sum;
  }, 0);

  if (targetTotal > 0 && paidSum >= targetTotal) return true;

  // Khi giữ lại bảo hành (ví dụ 5%), coi như đã thanh toán đủ đợt thi công nếu tất cả các đợt đều đã chi và tổng chi >= (Tổng quyết toán - Bảo hành).
  // Ngược lại, hồ sơ mới chi 1 phần (VD: import KT-02 mới có 1 đợt tạm ứng 30% đã chi) sẽ KHÔNG bị khóa cứng.
  const remainingBeforeWarranty = Math.max(0, targetTotal - fin.warrantyRetentionAmount - paidSum);
  const allInstallmentsPaid = installments.every((inst) => {
    if (inst.isPaid) return true;
    return paymentRequests.some(
      (r) =>
        r.poId === po.id &&
        r.installmentId === inst.id &&
        r.status === 'PAID'
    );
  });

  if (allInstallmentsPaid && targetTotal > 0 && remainingBeforeWarranty <= 0) {
    return true;
  }

  return false;
}

export type PoDisbursementLabel =
  | 'Đã tất toán'
  | 'Đã tạm ứng'
  | 'Đã thanh toán'
  | 'Đang chờ đi tiền'
  | 'Chờ quyết toán'
  | 'Chờ duyệt'
  | 'Chờ ĐNTT';

export type DnttDisbursementLabel =
  | 'Đã tất toán'
  | 'Đã tạm ứng'
  | 'Đã thanh toán'
  | 'Đang chờ đi tiền'
  | 'Chờ duyệt'
  | 'Đang lập';

const ADVANCE_PAYMENT_REGEX = /tạm\s*ứng|tam\s*ung/i;

function isPaymentRequestWaitingDisbursement(request: PaymentRequest): boolean {
  if (request.status === 'PAID' || request.status === 'DRAFT') return false;
  if (request.status === 'APPROVED_WAITING_PAYMENT') return true;
  return request.status === 'COMPLETED' && Boolean(request.directorApproval);
}

export function isAdvancePaymentText(...parts: Array<string | undefined | null>): boolean {
  return ADVANCE_PAYMENT_REGEX.test(parts.filter(Boolean).join(' '));
}

function paidInstallmentKinds(
  po: PurchaseOrder,
  paymentRequests: PaymentRequest[]
): Array<'advance' | 'payment'> {
  const poRequests = paymentRequests.filter((request) => request.poId === po.id);
  const kinds: Array<'advance' | 'payment'> = [];

  for (const installment of po.installments ?? []) {
    const matchedPaid = poRequests.find(
      (request) => request.installmentId === installment.id && request.status === 'PAID'
    );
    if (!installment.isPaid && !matchedPaid) continue;
    kinds.push(
      isAdvancePaymentText(installment.label, matchedPaid?.installmentLabel)
        ? 'advance'
        : 'payment'
    );
  }

  for (const request of poRequests) {
    if (request.status !== 'PAID') continue;
    const alreadyCovered = (po.installments ?? []).some(
      (installment) => installment.id === request.installmentId
    );
    if (alreadyCovered) continue;
    kinds.push(isAdvancePaymentText(request.installmentLabel) ? 'advance' : 'payment');
  }

  return kinds;
}

/**
 * Nhãn bước chi trên phiếu PO.
 * Tạm ứng đã chi ghi Đã tạm ứng. Chi hết công nợ ghi Đã tất toán.
 */
export function resolvePoDisbursementLabel(
  po: PurchaseOrder,
  paymentRequests: PaymentRequest[] = []
): PoDisbursementLabel {
  if (po.status !== 'CANCELLED' && isPoSettledOrCancelled(po, paymentRequests)) return 'Đã tất toán';

  const poRequests = paymentRequests.filter((request) => request.poId === po.id);
  if (poRequests.some(isPaymentRequestWaitingDisbursement)) return 'Đang chờ đi tiền';

  const paidKinds = paidInstallmentKinds(po, paymentRequests);
  if (paidKinds.length > 0) {
    if (paidKinds.every((kind) => kind === 'advance')) return 'Đã tạm ứng';
    return 'Chờ quyết toán';
  }

  if (poRequests.some((request) => request.status === 'COMPLETED')) return 'Chờ duyệt';

  return 'Chờ ĐNTT';
}

/** Nhãn bước chi trên phiếu ĐNTT đã thanh toán. */
export function resolveDnttDisbursementLabel(
  request: PaymentRequest,
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[] = []
): DnttDisbursementLabel {
  if (request.status !== 'PAID') {
    if (isPaymentRequestWaitingDisbursement(request)) return 'Đang chờ đi tiền';
    if (request.status === 'COMPLETED') return 'Chờ duyệt';
    return 'Đang lập';
  }

  const installment = po?.installments?.find((item) => item.id === request.installmentId);
  if (isAdvancePaymentText(request.installmentLabel, installment?.label)) {
    return 'Đã tạm ứng';
  }

  if (po && po.status !== 'CANCELLED' && isPoSettledOrCancelled(po, paymentRequests)) {
    return 'Đã tất toán';
  }

  return 'Đã thanh toán';
}

/**
 * Nguồn sự thật duy nhất: Kiểm tra 1 PO đã thanh toán xong 100% (`isPaid` / `remainingAmount <= 0`)
 * HOẶC đã hủy bỏ (`CANCELLED`) hay chưa.
 * Dùng để loại bỏ hoàn toàn cảnh báo ảo ở mọi vai trò và tự động coi quy trình PO/ĐNTT là đã hoàn tất.
 */
export function isPoSettledOrCancelled(
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[] = []
): boolean {
  if (!po) return true;
  if (po.status === 'CANCELLED') return true;
  if (isPoFullyPaid(po, paymentRequests)) return true;

  const fin = computePoFinancials(po);
  const targetTotal =
    fin.hasFinalSettlement &&
    typeof fin.finalSettlementAmount === 'number' &&
    fin.finalSettlementAmount > 0
      ? fin.finalSettlementAmount
      : fin.totalAmount;

  const remainingAmount = Math.max(0, targetTotal - fin.paidTotal);
  if (targetTotal > 0 && remainingAmount <= 0) return true;

  if (
    fin.installments.length > 0 &&
    fin.installments.every((i) => i.isPaid) &&
    fin.finalSettlementRemainingPayable <= 0
  ) {
    return true;
  }

  return false;
}

export function buildAddendumPoNumber(
  rootPoNumber: string,
  addendumIndex: number
): string {
  const seq = String(Math.max(1, addendumIndex)).padStart(2, '0');
  return `${rootPoNumber}-PS${seq}`;
}

export function buildAddendumContractNumber(
  rootContractNumber: string,
  addendumIndex: number
): string {
  const seq = String(Math.max(1, addendumIndex)).padStart(2, '0');
  const cleaned = (rootContractNumber || '').trim();
  if (!cleaned) return `PL${seq}`;
  return `PL${seq}/${cleaned}`;
}

export function buildIndependentPackagePoNumber(
  basePoNumber: string,
  packageSequence: number
): string {
  const seq = String(Math.max(2, packageSequence)).padStart(2, '0');
  const stripped = basePoNumber.replace(/-PO-\d+$/i, '').trim();
  return `${stripped}-PO-${seq}`;
}

/**
 * Tự động phân luồng đề xuất phát sinh theo 2 tình huống của gói cũ:
 * - Tình huống A (Gói cũ ĐÃ thanh toán 100%): Giữ nguyên khóa cứng gói cũ, tạo gói hồ sơ mới độc lập (`PO-02` + HĐ mới + ĐNTT mới).
 * - Tình huống B (Gói cũ CHƯA thanh toán hết / chưa quyết toán): Gắn thành `PO Phát sinh` + `Phụ lục Hợp đồng` kế thừa số HĐ gốc & cộng dồn KT-02.
 */
export function resolveAddendumRouting(
  project: Pick<Project, 'purchaseOrders' | 'paymentRequests'>,
  options: {
    partnerName?: string;
    linkedContractorId?: string;
    explicitBasePo?: PurchaseOrder | null;
    excludePoId?: string;
  }
): AddendumRoutingResult {
  const allPos = (project.purchaseOrders ?? []).filter(
    (p) => !options.excludePoId || p.id !== options.excludePoId
  );
  const paymentRequests = project.paymentRequests ?? [];

  const normName = normalizePartnerKey(options.partnerName);

  // Tìm danh sách PO cùng đối tác
  const partnerPos = allPos.filter((candidate) => {
    if (options.explicitBasePo && candidate.id === options.explicitBasePo.id) {
      return true;
    }
    if (
      options.linkedContractorId &&
      candidate.linkedContractorId &&
      candidate.linkedContractorId === options.linkedContractorId
    ) {
      return true;
    }
    return (
      normName.length >= 2 &&
      normalizePartnerKey(candidate.partnerName) === normName
    );
  });

  if (partnerPos.length === 0 && !options.explicitBasePo) {
    return {
      mode: 'NEW_FIRST_PACKAGE',
      isAddendum: false,
      rootPo: null,
      matchedPo: null,
      addendumIndex: 0,
      packageSequence: 1,
      suggestedContractNumber: null,
      badgeLabel: 'Gói mới',
      summaryText: 'Đối tác chưa có PO trước đó — khởi tạo hồ sơ PO mới.',
    };
  }

  // Xác định PO mục tiêu để đối chiếu (ưu tiên explicitBasePo -> root PO chưa thanh toán hết -> PO mới nhất)
  const rootCandidates = partnerPos.filter((p) => !p.isAddendum);
  const targetCandidate =
    options.explicitBasePo ??
    rootCandidates.find((p) => !isPoFullyPaid(p, paymentRequests)) ??
    partnerPos.find((p) => !isPoFullyPaid(p, paymentRequests)) ??
    rootCandidates[0] ??
    partnerPos[0];

  // Tìm root PO nếu targetCandidate bản thân là PO phát sinh
  const resolvedRoot =
    targetCandidate.isAddendum && targetCandidate.parentPoId
      ? allPos.find((p) => p.id === targetCandidate.parentPoId) ?? targetCandidate
      : targetCandidate;

  // Kiểm tra trạng thái thanh toán của toàn bộ gói (root + các phát sinh đang gắn)
  const packagePos = [
    resolvedRoot,
    ...allPos.filter((p) => p.isAddendum && p.parentPoId === resolvedRoot.id),
  ];
  const packageFullyPaid = packagePos.every((p) =>
    isPoFullyPaid(p, paymentRequests)
  );

  // Tình huống B: Gói cũ CHƯA thanh toán 100% -> PO Phát sinh + Phụ lục HĐ
  if (!packageFullyPaid) {
    const existingAddendums = allPos.filter(
      (p) => p.isAddendum && p.parentPoId === resolvedRoot.id
    );
    const addendumIndex = existingAddendums.length + 1;
    const suggestedContractNumber = buildAddendumContractNumber(
      resolvedRoot.contractNumber,
      addendumIndex
    );
    return {
      mode: 'ATTACH_ADDENDUM',
      isAddendum: true,
      rootPo: resolvedRoot,
      matchedPo: targetCandidate,
      addendumIndex,
      packageSequence: Math.max(1, rootCandidates.length),
      suggestedContractNumber,
      badgeLabel: `Tình huống B · PO Phát sinh & PL${String(addendumIndex).padStart(2, '0')}`,
      summaryText: `Gói gốc ${resolvedRoot.poNumber} chưa thanh toán hết — tự động sinh PO Phát sinh & Phụ lục HĐ ${suggestedContractNumber}, giữ nguyên PO gốc và cộng dồn giá trị lên KT-02.`,
    };
  }

  // Tình huống A: Gói cũ ĐÃ thanh toán 100% -> Gói hồ sơ mới độc lập (PO-02 + HĐ mới + ĐNTT mới)
  const packageSequence = Math.max(2, rootCandidates.length + 1);
  const seqLabel = `PO-${String(packageSequence).padStart(2, '0')}`;
  return {
    mode: 'NEW_INDEPENDENT_PACKAGE',
    isAddendum: false,
    rootPo: null,
    matchedPo: resolvedRoot,
    addendumIndex: 0,
    packageSequence,
    suggestedContractNumber: null,
    badgeLabel: `Tình huống A · Gói độc lập (${seqLabel})`,
    summaryText: `Gói cũ ${resolvedRoot.poNumber} đã thanh toán 100% (giữ nguyên khóa cứng) — tự động tạo Gói Hồ sơ mới độc lập (${seqLabel} + Hợp đồng mới + ĐNTT mới).`,
  };
}

export interface PartnerAddendumKt02Summary {
  rootPoId: string;
  basePreTax: number;
  addendumPreTaxTotal: number;
  addendumCount: number;
  combinedPreTax: number;
  combinedAfterTax: number;
  paidTotal: number;
  warrantyPercent: number;
  warrantyRetentionAmount: number;
  remainingTotal: number;
  remainingPayableNow: number;
}

/**
 * Tổng hợp giá trị gốc + toàn bộ PO Phát sinh (Tình huống B) cho 1 nhà thầu trên KT-02
 * để tính lại Tổng giá trị HĐ, Bảo hành (mặc định 5%) và Còn lại phải trả.
 */
export function computePartnerAddendumKt02Summary(
  rootPo: PurchaseOrder,
  allProjectPos: PurchaseOrder[],
  paymentRequests: PaymentRequest[] = []
): PartnerAddendumKt02Summary {
  const rootFin = computePoFinancials(rootPo);
  const addendums = allProjectPos.filter(
    (p) =>
      p.id !== rootPo.id &&
      p.isAddendum === true &&
      p.parentPoId === rootPo.id &&
      !p.isPaidFromAdvance
  );
  const addendumPreTaxTotal = addendums.reduce(
    (sum, a) => sum + computePoFinancials(a).preTaxAmount,
    0
  );
  const addendumAfterTaxTotal = addendums.reduce(
    (sum, a) => sum + computePoFinancials(a).totalAmount,
    0
  );

  const baseAfterTax =
    rootFin.hasFinalSettlement && typeof rootFin.finalSettlementAmount === 'number'
      ? rootFin.finalSettlementAmount
      : rootFin.totalAmount;
  const combinedPreTax = rootFin.preTaxAmount + addendumPreTaxTotal;
  const combinedAfterTax = baseAfterTax + addendumAfterTaxTotal;

  const packagePos = [rootPo, ...addendums];
  const paidTotal = packagePos.reduce((sum, poItem) => {
    const poFin = computePoFinancials(poItem);
    const poPaid = poFin.installments.reduce((s, inst) => {
      const matchedPaid = paymentRequests.find(
        (r) =>
          r.poId === poItem.id &&
          r.installmentId === inst.id &&
          r.status === 'PAID'
      );
      if (inst.isPaid || matchedPaid) {
        return s + (matchedPaid?.actualPaymentAmount || matchedPaid?.requestedAmount || inst.computedAmount);
      }
      return s;
    }, 0);
    return sum + poPaid;
  }, 0);

  const warrantyPercent =
    rootPo.warrantyMode === 'RETENTION'
      ? rootPo.warrantyRetentionPercent || 5
      : 0;
  const warrantyRetentionAmount = Math.round(
    (combinedAfterTax * warrantyPercent) / 100
  );
  const remainingTotal = Math.max(0, combinedAfterTax - paidTotal);
  const remainingPayableNow = Math.max(
    0,
    combinedAfterTax - warrantyRetentionAmount - paidTotal
  );

  return {
    rootPoId: rootPo.id,
    basePreTax: rootFin.preTaxAmount,
    addendumPreTaxTotal,
    addendumCount: addendums.length,
    combinedPreTax,
    combinedAfterTax,
    paidTotal,
    warrantyPercent,
    warrantyRetentionAmount,
    remainingTotal,
    remainingPayableNow,
  };
}
