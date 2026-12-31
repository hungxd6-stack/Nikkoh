import {
  DocumentSignatureStamp,
  LaborWorkItem,
  PaymentRequest,
  PaymentRequestEditLog,
  PoPaymentInstallment,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND, getRoleLabel } from './formatters';
import {
  canAdjustPaymentRequestAmount,
  canConfirmPaymentRequestPaid,
  canUnlockPostPaymentAdjustment,
} from './permissions';
import {
  computePoFinancials,
  formatPoDisplayNumber,
  needsFormalContract,
  resolveLaborTncnRateForPo,
  suggestContractNumber,
  syncPurchaseOrderToKt02,
} from './purchaseOrders';

export function isDnttSubmittedUnpaid(
  req: Pick<PaymentRequest, 'status'> | null | undefined
): boolean {
  return req?.status === 'COMPLETED' || req?.status === 'APPROVED_WAITING_PAYMENT';
}

export function shouldCollapseSplitDnttForFullBankPayment(
  po: Pick<PurchaseOrder, 'status' | 'installments' | 'preTaxAmount' | 'vatPercent' | 'partnerType' | 'inlineAddendums'> | null | undefined,
  paidAmount: number
): boolean {
  if (!po || po.status === 'CANCELLED') return false;
  const amount = Math.round(Number(paidAmount) || 0);
  const total = computePoFinancials(po as PurchaseOrder).totalAmount;
  if (amount <= 0 || total <= 0 || amount !== total) return false;
  const installments = po.installments ?? [];
  if (installments.length < 2) return false;
  if (installments.some((inst) => inst.isPaid)) return false;
  if (installments.some((inst) => Math.round(Number(inst.amount) || 0) === amount)) return false;
  const planned = installments.reduce((sum, inst) => sum + Math.round(Number(inst.amount) || 0), 0);
  return planned === amount;
}

export function collapseSplitDnttForFullBankPayment(
  project: Project,
  poId: string,
  actor?: Pick<UserAccount, 'id' | 'name'>,
  nowIso = new Date().toISOString()
): Project {
  const po = (project.purchaseOrders ?? []).find((item) => item.id === poId);
  if (!po || !shouldCollapseSplitDnttForFullBankPayment(po, computePoFinancials(po).totalAmount)) {
    return project;
  }
  const total = computePoFinancials(po).totalAmount;
  const keep = po.installments[0];
  const collapsedPo: PurchaseOrder = {
    ...po,
    installments: [
      {
        ...keep,
        label: 'Đợt 1 - Thanh toán một lần',
        percent: 100,
        amount: total,
        dueCondition: 'Thanh toán một lần theo biên lai ngân hàng',
        isPaid: false,
      },
    ],
    updatedAt: nowIso,
  };
  const synced = syncPaymentRequestsWithPurchaseOrders(
    {
      ...project,
      purchaseOrders: (project.purchaseOrders ?? []).map((item) =>
        item.id === poId ? collapsedPo : item
      ),
    },
    actor,
    nowIso
  );
  return {
    ...project,
    purchaseOrders: synced.purchaseOrders,
    paymentRequests: synced.paymentRequests,
  };
}

export function isDnttReadyForAccountantPayment(
  req:
    | Pick<
        PaymentRequest,
        'status' | 'directorApproval' | 'accountantApproval' | 'requesterSignature'
      >
    | null
    | undefined
): boolean {
  if (!req || req.status === 'PAID' || req.status === 'DRAFT') return false;
  return Boolean(req.accountantApproval) && Boolean(req.directorApproval);
}

export interface UpsertPaymentRequestPayload {
  projectTitleHeader?: string;
  basisType?: 'CONTRACT' | 'PO';
  contractNumber?: string;
  contractDate?: string;
  partnerName?: string;
  contractTotalAmount?: number;
  installmentPercent?: number;
  requestedAmount?: number;
  actualPaymentAmount?: number;
  note?: string;
  bankAccountNumber?: string;
  beneficiaryName?: string;
  bankName?: string;
  requestDate?: string;
  /** Cho phép Kế toán / Purchasing / Giám đốc điều chỉnh ngày thanh toán & số chứng từ sau khi Đã thanh toán */
  paidDate?: string;
  voucherNumber?: string;
  /** Trường hợp A: Giá trị nghiệm thu quyết toán thực tế của HĐ gốc (VNĐ). Truyền `null` để đặt lại theo HĐ gốc. */
  finalSettlementAmount?: number | null;
  /** Ghi chú căn cứ biên bản nghiệm thu khối lượng thực tế (Trường hợp A) */
  finalSettlementNote?: string;
  archivedPdfUrl?: string;
  archivedPdfName?: string;
  archivedAt?: string;
}

/**
 * Lưu quyết toán chỉ được đổi tổng phải trả.
 * Phiếu đã PAID giữ nguyên số đã chi; phần chênh còn lại để lập ĐNTT đợt tiếp theo.
 */
export function buildFinalSettlementSaveUpdates(args: {
  paymentRequest: Pick<PaymentRequest, 'status'>;
  finalSettlementAmount: number | null;
  finalSettlementNote: string;
  totalFinalSettlement: number;
  thisTimePayment: number;
}): UpsertPaymentRequestPayload {
  return {
    finalSettlementAmount: args.finalSettlementAmount,
    finalSettlementNote: args.finalSettlementNote,
  };
}

/** Khi lưu quyết toán trên phiếu đã chi, bỏ số tiền đợt này khỏi payload. */
export function stripPaidSettlementAmountOverrides(
  status: PaymentRequest['status'] | undefined,
  updates: UpsertPaymentRequestPayload
): UpsertPaymentRequestPayload {
  const isSettlementSave =
    updates.finalSettlementAmount !== undefined || updates.finalSettlementNote !== undefined;
  if (status !== 'PAID' || !isSettlementSave) return updates;
  const { requestedAmount: _requestedAmount, actualPaymentAmount: _actualPaymentAmount, ...rest } =
    updates;
  return rest;
}

export interface ConfirmPaymentRequestPaidPayload {
  paidAmount: number;
  paidDate: string;
  voucherNumber?: string;
  adjustmentNote?: string;
  /** Sao kê / biên lai NH đã chi thật: ghi sổ dù ĐNTT chưa duyệt trên app. */
  fromBankReceipt?: boolean;
}

export interface PaymentRequestMutationResult {
  ok: boolean;
  error?: string;
  paymentRequest?: PaymentRequest;
  paymentRequests?: PaymentRequest[];
  changedFields?: PaymentRequestEditLog[];
}

export interface ConfirmPaymentRequestPaidResult {
  ok: boolean;
  error?: string;
  project?: Project;
  paidRequest?: PaymentRequest;
  remainderInstallment?: PoPaymentInstallment;
  remainderPaymentRequest?: PaymentRequest;
}

export function findSettlementRemainderCoveredByOtherPo(
  project: Pick<Project, 'purchaseOrders'>,
  po: PurchaseOrder,
  remainderAmount: number
): PurchaseOrder | undefined {
  const remainder = Math.max(0, Math.round(remainderAmount));
  if (remainder <= 0) return undefined;
  return (project.purchaseOrders ?? []).find((other) => {
    if (other.id === po.id || other.status === 'CANCELLED') return false;
    if ((other.partnerName || '').trim() !== (po.partnerName || '').trim()) return false;
    const otherTotal = Math.round(
      typeof other.finalSettlementAmount === 'number' && other.finalSettlementAmount > 0
        ? other.finalSettlementAmount
        : (other.preTaxAmount || 0) + Math.round(((other.preTaxAmount || 0) * (other.vatPercent || 0)) / 100)
    );
    return Math.abs(otherTotal - remainder) <= 1;
  });
}

export function shouldCreateSettlementFollowUpInstallment(args: {
  previousSettlementAmount: number | null | undefined;
  nextSettlementAmount: number | null | undefined;
  contractAmount: number;
  remainingUnpaid: number;
  hasFollowUpInstallment: boolean;
}): boolean {
  const next = typeof args.nextSettlementAmount === 'number' ? Math.round(args.nextSettlementAmount) : null;
  if (next === null || args.remainingUnpaid <= 0 || args.hasFollowUpInstallment) return false;
  const previous =
    typeof args.previousSettlementAmount === 'number'
      ? Math.round(args.previousSettlementAmount)
      : Math.round(args.contractAmount);
  return next !== previous;
}

export function buildPaymentRequestNumber(
  po: PurchaseOrder,
  installmentOrder: number,
  isRemainderSplit?: boolean,
  existingNumbers: Set<string> = new Set()
): string {
  const cleanCode = (po.partnerCode || 'NCC').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const compactDate = (po.poDate || '2026-01-01').replace(/-/g, '').slice(0, 8);
  const base = `DNTT-${compactDate}-${cleanCode}-D${String(installmentOrder).padStart(2, '0')}${
    isRemainderSplit ? 'BS' : ''
  }`;
  if (!existingNumbers.has(base)) {
    return base;
  }
  let suffix = 2;
  while (existingNumbers.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function getPoBasisInfo(po: PurchaseOrder): {
  basisType: 'CONTRACT' | 'PO';
  contractNumber: string;
  contractDate: string;
  contractTotalAmount: number;
  poDisplay: string;
} {
  const fin = computePoFinancials(po);
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const needsContract = needsFormalContract(fin.totalAmount, po.partnerType);
  const contractDate = needsContract
    ? po.hdtcData?.contractDate || po.hdgktgData?.contractDate || po.poDate
    : po.poDate;
  const contractNumber = needsContract
    ? po.contractNumber ||
      suggestContractNumber(po.poDate, po.partnerType, po.partnerCode || 'NC', 1)
    : poDisplay;

  return {
    basisType: needsContract ? 'CONTRACT' : 'PO',
    contractNumber,
    contractDate,
    contractTotalAmount: fin.totalAmount,
    poDisplay,
  };
}

export function computeLaborInstallmentPaymentBreakdown(
  po: PurchaseOrder,
  installmentGross: number,
  finTotalGross: number
): {
  isLaborTncnContract: boolean;
  laborGrossAmount: number;
  laborTncnTaxAmount: number;
  laborNetAmount: number;
  laborWorkItems?: LaborWorkItem[];
} | null {
  if (po.partnerType !== 'LABOR') return null;
  const gross = Math.max(0, Math.round(installmentGross));
  let net: number;
  if (
    typeof po.laborTotalNet === 'number' &&
    po.laborTotalNet > 0 &&
    finTotalGross > 0
  ) {
    net =
      gross === finTotalGross
        ? Math.round(po.laborTotalNet)
        : Math.round((po.laborTotalNet * gross) / finTotalGross);
  } else {
    const tncnRate = resolveLaborTncnRateForPo(po);
    net = Math.round((gross * (100 - tncnRate)) / 100);
  }
  const tncn = Math.max(0, gross - net);
  return {
    isLaborTncnContract: true,
    laborGrossAmount: gross,
    laborTncnTaxAmount: tncn,
    laborNetAmount: net,
    laborWorkItems: po.laborWorkItems,
  };
}

export function stripRemainderSuffix(label: string): string {
  return label.replace(/\s*\(Bổ sung phần còn lại(?:\s*#\d+)?\)\s*$/i, '').trim();
}

export function buildDefaultPaymentRequestForInstallment(
  project: Project,
  po: PurchaseOrder,
  inst: PoPaymentInstallment,
  installmentIndex: number,
  actor?: Pick<UserAccount, 'id' | 'name'>,
  nowIso?: string,
  existingNumbers: Set<string> = new Set()
): PaymentRequest {
  const fin = computePoFinancials(po);
  const instFin = fin.installments[installmentIndex];
  const basis = getPoBasisInfo(po);
  const installmentOrder = installmentIndex + 1;
  const grossOrStandardAmount = instFin
    ? instFin.computedAmount
    : Math.max(0, Math.round(Number(inst.amount) || 0));
  const laborBreakdown = computeLaborInstallmentPaymentBreakdown(
    po,
    grossOrStandardAmount,
    fin.totalAmount
  );
  const requestedAmount = laborBreakdown
    ? laborBreakdown.laborNetAmount
    : grossOrStandardAmount;
  const requestDate =
    po.poDate || (nowIso ? nowIso.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const timestamp = nowIso || po.updatedAt || po.createdAt || `${requestDate}T00:00:00.000Z`;
  const requestNumber = buildPaymentRequestNumber(
    po,
    installmentOrder,
    inst.isRemainderSplit,
    existingNumbers
  );

  return {
    id: inst.linkedPaymentRequestId || `pr-${po.id}-${inst.id}`,
    requestNumber,
    projectId: project.id,
    poId: po.id,
    poNumberDisplay: basis.poDisplay,
    installmentId: inst.id,
    installmentLabel: inst.label,
    installmentOrder,
    isRemainderSplit: Boolean(inst.isRemainderSplit),
    parentPaymentRequestId: inst.parentInstallmentId
      ? `pr-${po.id}-${inst.parentInstallmentId}`
      : undefined,
    isAdHocSplit: Boolean(inst.isAdHocSplit),
    projectTitleHeader: `${po.workScope || 'Hạng mục công việc'} - ${project.name}`,
    basisType: basis.basisType,
    contractNumber: basis.contractNumber,
    contractDate: basis.contractDate,
    partnerName: po.partnerName,
    contractTotalAmount: basis.contractTotalAmount,
    installmentPercent: instFin ? instFin.percent : Number(inst.percent) || 0,
    requestedAmount,
    actualPaymentAmount: requestedAmount,
    ...(laborBreakdown ?? {}),
    note: inst.dueCondition || '',
    bankAccountNumber: po.bankAccountNumber || '',
    beneficiaryName: po.bankAccountHolder || po.partnerName || '',
    bankName: po.bankName || '',
    requestDate,
    status: inst.isPaid ? 'PAID' : 'DRAFT',
    postCompletionEditedFields: [],
    editHistory: [],
    paidDate: inst.isPaid ? inst.paidDate : undefined,
    voucherNumber: inst.isPaid ? inst.voucherNumber : undefined,
    paidByName: inst.isPaid ? inst.paidByName : undefined,
    createdById: actor?.id || po.createdById || 'SYSTEM',
    createdByName: actor?.name || po.createdByName || 'Hệ thống Nikkoh',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * Đồng bộ thuộc tính `po.dnttList` trên mỗi Đơn đặt hàng khớp 1-1 với `project.paymentRequests`.
 */
export function syncDnttListOntoPurchaseOrders(
  purchaseOrders: PurchaseOrder[],
  paymentRequests: PaymentRequest[]
): PurchaseOrder[] {
  return purchaseOrders.map((po) => {
    if (po.isPaidFromAdvance) {
      return po.dnttList && po.dnttList.length > 0 ? { ...po, dnttList: [] } : po;
    }
    const instOrderMap = new Map(po.installments.map((inst, i) => [inst.id, i]));
    const dnttList = paymentRequests
      .filter((r) => r.poId === po.id)
      .sort((a, b) => {
        const oa = instOrderMap.get(a.installmentId) ?? a.installmentOrder;
        const ob = instOrderMap.get(b.installmentId) ?? b.installmentOrder;
        return oa - ob;
      });
    return { ...po, dnttList };
  });
}

/**
 * Tự động đồng bộ danh sách Đề nghị thanh toán (ĐNTT) theo từng đợt của tất cả PO trong dự án:
 * - Tự động khởi tạo phiếu ĐNTT cho mỗi đợt chưa có phiếu (áp dụng cho cả PO cũ đang chạy và đợt vừa thêm mới).
 * - Khóa cứng vĩnh viễn các phiếu đã thanh toán (PAID) hoặc đã Giám đốc duyệt (APPROVED) — tuyệt đối không ghi đè chữ ký/dấu đỏ/số tiền.
 * - Cập nhật dữ liệu nền trên các phiếu ĐNTT đang ở trạng thái DRAFT khi PO thay đổi.
 * - Đồng bộ trạng thái PAID nếu đợt thanh toán trên PO đã được đánh dấu đã chi.
 * - Đồng bộ `po.dnttList` khớp 1-1 với `project.paymentRequests`.
 * - Dọn bỏ phiếu ĐNTT DRAFT mồ côi nếu PO hoặc đợt chưa chi bị xóa.
 */
export function syncPaymentRequestsWithPurchaseOrders(
  project: Project,
  actor?: Pick<UserAccount, 'id' | 'name'>,
  nowIso?: string
): { paymentRequests: PaymentRequest[]; purchaseOrders: PurchaseOrder[] } {
  const pos = Array.isArray(project.purchaseOrders) ? project.purchaseOrders : [];
  const existingReqs = Array.isArray(project.paymentRequests)
    ? project.paymentRequests
    : [];

  const reqByKey = new Map<string, PaymentRequest>();
  const reqById = new Map<string, PaymentRequest>();
  const usedNumbers = new Set<string>();

  for (const r of existingReqs) {
    reqByKey.set(`${r.poId}::${r.installmentId}`, r);
    reqById.set(r.id, r);
    if (r.requestNumber) usedNumbers.add(r.requestNumber);
  }
  for (const po of pos) {
    for (const r of po.dnttList ?? []) {
      const k = `${r.poId}::${r.installmentId}`;
      if (!reqByKey.has(k) && !reqById.has(r.id)) {
        reqByKey.set(k, r);
        reqById.set(r.id, r);
        if (r.requestNumber) usedNumbers.add(r.requestNumber);
      }
    }
  }

  const validPoIds = new Set(pos.map((p) => p.id));
  const validPairKeys = new Set<string>();
  const nextRequests: PaymentRequest[] = [];

  const nextPosBeforeDnttList: PurchaseOrder[] = pos.map((po) => {
    // Trường hợp A: PO đã chi bằng nguồn Tạm ứng công trường -> khóa & không tạo ĐNTT
    if (po.isPaidFromAdvance) {
      let poChanged = false;
      const clearedInstallments = po.installments.map((inst) => {
        if (inst.linkedPaymentRequestId) {
          poChanged = true;
          return { ...inst, linkedPaymentRequestId: undefined };
        }
        return inst;
      });
      return poChanged ? { ...po, installments: clearedInstallments } : po;
    }

    const fin = computePoFinancials(po);
    const basis = getPoBasisInfo(po);
    let poChanged = false;

    const nextInstallments = po.installments.map((inst, idx) => {
      const pairKey = `${po.id}::${inst.id}`;
      validPairKeys.add(pairKey);

      const instFin = fin.installments[idx];
      const computedGrossOrStandardAmt = instFin
        ? instFin.computedAmount
        : Math.max(0, Math.round(Number(inst.amount) || 0));
      const laborBreakdown = computeLaborInstallmentPaymentBreakdown(
        po,
        computedGrossOrStandardAmt,
        fin.totalAmount
      );
      const computedAmt = laborBreakdown
        ? laborBreakdown.laborNetAmount
        : computedGrossOrStandardAmt;
      const instPercent = instFin ? instFin.percent : Number(inst.percent) || 0;

      const existing =
        reqByKey.get(pairKey) ||
        (inst.linkedPaymentRequestId ? reqById.get(inst.linkedPaymentRequestId) : undefined);

      if (!existing) {
        const created = buildDefaultPaymentRequestForInstallment(
          project,
          po,
          inst,
          idx,
          actor,
          nowIso,
          usedNumbers
        );
        usedNumbers.add(created.requestNumber);
        nextRequests.push(created);
        if (inst.linkedPaymentRequestId !== created.id) {
          poChanged = true;
          return { ...inst, linkedPaymentRequestId: created.id };
        }
        return inst;
      }

      if (inst.linkedPaymentRequestId !== existing.id) {
        poChanged = true;
      }

      const poSentAt =
        existing.purchasingSentAt || po.purchasingSentAt || po.createdAt || nowIso;

      // Khóa cứng vĩnh viễn các đợt ĐÃ THANH TOÁN hoặc đã Giám đốc phê duyệt (APPROVED):
      // Tuyệt đối không ghi đè chữ ký, ngày duyệt, dấu đỏ APPROVED / ĐÃ THANH TOÁN hay số tiền đã duyệt.
      if (existing.status === 'PAID' || Boolean(existing.directorApproval)) {
        if (inst.isPaid && existing.status !== 'PAID') {
          nextRequests.push({
            ...existing,
            poNumberDisplay: existing.poNumberDisplay || basis.poDisplay,
            status: 'PAID',
            paidDate: inst.paidDate || existing.paidDate,
            voucherNumber: inst.voucherNumber ?? existing.voucherNumber,
            paidByName: inst.paidByName || existing.paidByName,
          });
        } else {
          nextRequests.push(
            existing.poNumberDisplay
              ? existing
              : { ...existing, poNumberDisplay: basis.poDisplay }
          );
        }
      } else if (existing.status === 'DRAFT') {
        const nextStatus = inst.isPaid ? 'PAID' : 'DRAFT';
        const preserveAdHocLaborNet =
          Boolean(existing.isAdHocSplit) &&
          Boolean(laborBreakdown) &&
          typeof existing.laborNetAmount === 'number' &&
          existing.laborNetAmount > 0 &&
          existing.laborGrossAmount === computedGrossOrStandardAmt;
        const effectiveComputedAmt = preserveAdHocLaborNet
          ? existing.laborNetAmount!
          : computedAmt;
        const effectiveTncn = preserveAdHocLaborNet
          ? Math.max(0, computedGrossOrStandardAmt - effectiveComputedAmt)
          : laborBreakdown?.laborTncnTaxAmount;

        const syncedReq: PaymentRequest = {
          ...existing,
          poNumberDisplay: basis.poDisplay,
          installmentLabel: inst.label,
          installmentOrder: idx + 1,
          isRemainderSplit: Boolean(inst.isRemainderSplit),
          isAdHocSplit: existing.isAdHocSplit ?? Boolean(inst.isAdHocSplit),
          projectTitleHeader: `${po.workScope || 'Hạng mục công việc'} - ${project.name}`,
          basisType: basis.basisType,
          contractNumber: basis.contractNumber,
          contractDate: basis.contractDate,
          partnerName: po.partnerName,
          contractTotalAmount: basis.contractTotalAmount,
          installmentPercent: instPercent,
          requestedAmount: effectiveComputedAmt,
          actualPaymentAmount: effectiveComputedAmt,
          isLaborTncnContract: laborBreakdown?.isLaborTncnContract ?? false,
          laborGrossAmount: laborBreakdown?.laborGrossAmount,
          laborTncnTaxAmount: effectiveTncn,
          laborNetAmount: laborBreakdown ? effectiveComputedAmt : undefined,
          laborWorkItems: laborBreakdown?.laborWorkItems,
          bankAccountNumber: po.bankAccountNumber || existing.bankAccountNumber,
          beneficiaryName:
            po.bankAccountHolder || po.partnerName || existing.beneficiaryName,
          bankName: po.bankName || existing.bankName,
          purchasingSentAt: poSentAt,
          poSyncedFields: [
            'projectTitleHeader',
            'contractNumber',
            'contractDate',
            'partnerName',
            'contractTotalAmount',
            'installmentPercent',
            'requestedAmount',
            'actualPaymentAmount',
            'bankAccountNumber',
            'beneficiaryName',
            'bankName',
          ],
          status: nextStatus,
          ...(inst.isPaid
            ? {
                paidDate: inst.paidDate || existing.paidDate,
                voucherNumber: inst.voucherNumber ?? existing.voucherNumber,
                paidByName: inst.paidByName || existing.paidByName,
              }
            : {}),
        };
        nextRequests.push(syncedReq);
      } else if (
        (existing.status === 'COMPLETED' || existing.status === 'APPROVED_WAITING_PAYMENT') &&
        inst.isPaid
      ) {
        nextRequests.push({
          ...existing,
          status: 'PAID',
          paidDate: inst.paidDate || existing.paidDate,
          voucherNumber: inst.voucherNumber ?? existing.voucherNumber,
          paidByName: inst.paidByName || existing.paidByName,
          actualPaymentAmount: computedAmt,
          isLaborTncnContract: laborBreakdown?.isLaborTncnContract ?? existing.isLaborTncnContract,
          laborGrossAmount: laborBreakdown?.laborGrossAmount ?? existing.laborGrossAmount,
          laborTncnTaxAmount: laborBreakdown?.laborTncnTaxAmount ?? existing.laborTncnTaxAmount,
          laborNetAmount: laborBreakdown?.laborNetAmount ?? existing.laborNetAmount,
          laborWorkItems: laborBreakdown?.laborWorkItems ?? existing.laborWorkItems,
          purchasingSentAt: poSentAt,
          accountantSentAt: existing.accountantSentAt || existing.completedAt,
          postCompletionEditedFields: [],
          poSyncedFields: [],
        });
      } else if (
        existing.status === 'COMPLETED' ||
        existing.status === 'APPROVED_WAITING_PAYMENT'
      ) {
        // Propagate PO updates / Rev bumps into unpaid COMPLETED ĐNTTs while highlighting changed fields in yellow
        const nextHeader = `${po.workScope || 'Hạng mục công việc'} - ${project.name}`;
        const nextBankAcc = po.bankAccountNumber || existing.bankAccountNumber;
        const nextBeneficiary =
          po.bankAccountHolder || po.partnerName || existing.beneficiaryName;
        const nextBankName = po.bankName || existing.bankName;

        const syncedChangedKeys = new Set<string>(existing.poSyncedFields ?? []);
        const postEditedKeys = new Set<string>(existing.postCompletionEditedFields ?? []);
        let financialOrPartnerChanged = false;

        const markIfChanged = (key: string, prevVal: unknown, nextVal: unknown) => {
          if (String(prevVal ?? '') !== String(nextVal ?? '')) {
            syncedChangedKeys.add(key);
            postEditedKeys.add(key);
            financialOrPartnerChanged = true;
          }
        };

        markIfChanged('projectTitleHeader', existing.projectTitleHeader, nextHeader);
        markIfChanged('contractNumber', existing.contractNumber, basis.contractNumber);
        markIfChanged('partnerName', existing.partnerName, po.partnerName);
        markIfChanged('contractTotalAmount', existing.contractTotalAmount, basis.contractTotalAmount);
        markIfChanged('installmentPercent', existing.installmentPercent, instPercent);
        markIfChanged('requestedAmount', existing.requestedAmount, computedAmt);
        markIfChanged('bankAccountNumber', existing.bankAccountNumber, nextBankAcc);
        markIfChanged('beneficiaryName', existing.beneficiaryName, nextBeneficiary);
        markIfChanged('bankName', existing.bankName, nextBankName);

        nextRequests.push({
          ...existing,
          poNumberDisplay: basis.poDisplay,
          installmentLabel: inst.label,
          installmentOrder: idx + 1,
          projectTitleHeader: nextHeader,
          basisType: basis.basisType,
          contractNumber: basis.contractNumber,
          partnerName: po.partnerName,
          contractTotalAmount: basis.contractTotalAmount,
          installmentPercent: instPercent,
          requestedAmount: computedAmt,
          actualPaymentAmount: financialOrPartnerChanged
            ? computedAmt
            : existing.actualPaymentAmount,
          isLaborTncnContract: laborBreakdown?.isLaborTncnContract ?? false,
          laborGrossAmount: laborBreakdown?.laborGrossAmount,
          laborTncnTaxAmount: laborBreakdown?.laborTncnTaxAmount,
          laborNetAmount: laborBreakdown?.laborNetAmount,
          laborWorkItems: laborBreakdown?.laborWorkItems,
          bankAccountNumber: nextBankAcc,
          beneficiaryName: nextBeneficiary,
          bankName: nextBankName,
          purchasingSentAt: poSentAt,
          accountantSentAt: existing.accountantSentAt || existing.completedAt,
          poSyncedFields: Array.from(syncedChangedKeys),
          postCompletionEditedFields: Array.from(postEditedKeys),
          accountantApprovedForPrint: financialOrPartnerChanged
            ? false
            : existing.accountantApprovedForPrint,
        });
      } else {
        nextRequests.push({
          ...existing,
          poNumberDisplay: basis.poDisplay,
          purchasingSentAt: poSentAt,
          accountantSentAt: existing.accountantSentAt || existing.completedAt,
        });
      }

      return inst.linkedPaymentRequestId !== existing.id
        ? { ...inst, linkedPaymentRequestId: existing.id }
        : inst;
    });

    return poChanged ? { ...po, installments: nextInstallments } : po;
  });

  // Preserve any historical non-DRAFT requests belonging to an existing PO even if installment id shifted
  const collectedIds = new Set(nextRequests.map((r) => r.id));
  for (const r of existingReqs) {
    if (collectedIds.has(r.id)) continue;
    if (!validPoIds.has(r.poId)) continue;
    if (r.status !== 'DRAFT' && !validPairKeys.has(`${r.poId}::${r.installmentId}`)) {
      nextRequests.push(r);
    }
  }

  const nextPos = syncDnttListOntoPurchaseOrders(nextPosBeforeDnttList, nextRequests);

  return {
    paymentRequests: nextRequests,
    purchaseOrders: nextPos,
  };
}

export function upsertPaymentRequestDetails(
  existingRequests: PaymentRequest[],
  actor: Pick<UserAccount, 'id' | 'name'> & Partial<Pick<UserAccount, 'role'>>,
  requestId: string,
  updates: UpsertPaymentRequestPayload,
  nowIso = new Date().toISOString(),
  purchaseOrders?: PurchaseOrder[]
): PaymentRequestMutationResult {
  const existing = existingRequests.find((r) => r.id === requestId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu Đề nghị thanh toán (ĐNTT).' };
  }
  const linkedPo = purchaseOrders?.find((p) => p.id === existing.poId);
  if (linkedPo?.isPaidFromAdvance) {
    return {
      ok: false,
      error:
        'Đơn đặt hàng (PO) này đã thanh toán bằng nguồn Tạm ứng công trường — KHÔNG lập hoặc chỉnh sửa ĐNTT.',
    };
  }
  const isPostPayUnlocked = canUnlockPostPaymentAdjustment(
    actor.role ? { role: actor.role } : null
  );
  if (existing.status === 'PAID' && !isPostPayUnlocked) {
    return {
      ok: false,
      error: 'Phiếu Đề nghị thanh toán đã xác nhận thanh toán hoàn tất, không thể chỉnh sửa.',
    };
  }

  const nextProjectTitleHeader =
    updates.projectTitleHeader !== undefined
      ? updates.projectTitleHeader.trim()
      : existing.projectTitleHeader;
  const nextContractNumber =
    updates.contractNumber !== undefined
      ? updates.contractNumber.trim()
      : existing.contractNumber;
  const nextContractDate =
    updates.contractDate !== undefined
      ? updates.contractDate.trim()
      : existing.contractDate;
  const nextPartnerName =
    updates.partnerName !== undefined
      ? updates.partnerName.trim()
      : existing.partnerName;
  const nextContractTotalAmount =
    updates.contractTotalAmount !== undefined
      ? Math.max(0, Math.round(Number(updates.contractTotalAmount) || 0))
      : existing.contractTotalAmount;
  const nextInstallmentPercent =
    updates.installmentPercent !== undefined
      ? Math.max(0, Math.min(100, Number(updates.installmentPercent) || 0))
      : existing.installmentPercent;
  const nextRequestedAmount =
    updates.requestedAmount !== undefined
      ? Math.max(0, Math.round(Number(updates.requestedAmount) || 0))
      : existing.requestedAmount;
  const nextActualPaymentAmount =
    updates.actualPaymentAmount !== undefined
      ? Math.max(0, Math.round(Number(updates.actualPaymentAmount) || 0))
      : existing.actualPaymentAmount;
  const nextNote =
    updates.note !== undefined ? updates.note.trim() : existing.note;
  const nextBankAccountNumber =
    updates.bankAccountNumber !== undefined
      ? updates.bankAccountNumber.trim()
      : existing.bankAccountNumber;
  const nextBeneficiaryName =
    updates.beneficiaryName !== undefined
      ? updates.beneficiaryName.trim()
      : existing.beneficiaryName;
  const nextBankName =
    updates.bankName !== undefined ? updates.bankName.trim() : existing.bankName;
  const nextRequestDate =
    updates.requestDate !== undefined
      ? updates.requestDate.trim() || existing.requestDate
      : existing.requestDate;
  const nextPaidDate =
    updates.paidDate !== undefined
      ? updates.paidDate.trim() || existing.paidDate
      : existing.paidDate;
  const nextVoucherNumber =
    updates.voucherNumber !== undefined
      ? updates.voucherNumber.trim()
      : existing.voucherNumber;
  const nextBasisType = updates.basisType ?? existing.basisType;

  let nextLaborNetAmount = existing.laborNetAmount;
  let nextLaborGrossAmount = existing.laborGrossAmount;
  let nextLaborTncnTaxAmount = existing.laborTncnTaxAmount;
  if (
    existing.isLaborTncnContract &&
    updates.actualPaymentAmount !== undefined &&
    nextActualPaymentAmount !== existing.actualPaymentAmount
  ) {
    const tncnRate = linkedPo ? resolveLaborTncnRateForPo(linkedPo) : 10;
    const netRatio = Math.max(0.5, (100 - tncnRate) / 100);
    nextLaborNetAmount = nextActualPaymentAmount;
    nextLaborGrossAmount = Math.round(nextActualPaymentAmount / netRatio);
    nextLaborTncnTaxAmount = Math.max(0, nextLaborGrossAmount - nextActualPaymentAmount);
  }

  const shouldTrackAudit =
    existing.status !== 'DRAFT' || Boolean(existing.directorApproval);
  const changedFields: PaymentRequestEditLog[] = [];
  const editedKeys = new Set<string>(
    shouldTrackAudit ? existing.postCompletionEditedFields : []
  );

  const track = (key: string, label: string, oldVal: string, newVal: string) => {
    if (oldVal !== newVal && shouldTrackAudit) {
      editedKeys.add(key);
      changedFields.push({
        id: `pr-log-${Date.now()}-${changedFields.length}-${key}`,
        fieldKey: key,
        fieldLabel: label,
        oldValue: oldVal || '(Trống)',
        newValue: newVal || '(Trống)',
        editedBy: actor.name,
        editedByRole: actor.role,
        editedById: actor.id,
        editedAt: nowIso,
      });
    }
  };

  track(
    'projectTitleHeader',
    'Hạng mục & Dự án',
    existing.projectTitleHeader,
    nextProjectTitleHeader
  );
  track('contractNumber', 'Số Hợp đồng / PO căn cứ', existing.contractNumber, nextContractNumber);
  track('contractDate', 'Ngày ký Hợp đồng / PO', existing.contractDate, nextContractDate);
  track('partnerName', 'Đơn vị / Cá nhân nhận thanh toán', existing.partnerName, nextPartnerName);
  track(
    'contractTotalAmount',
    'Giá trị Hợp đồng (bao gồm VAT)',
    formatVND(existing.contractTotalAmount),
    formatVND(nextContractTotalAmount)
  );
  track(
    'installmentPercent',
    'Tỷ lệ thanh toán (%)',
    `${existing.installmentPercent}%`,
    `${nextInstallmentPercent}%`
  );
  track(
    'requestedAmount',
    'Giá trị đề nghị đợt này',
    formatVND(existing.requestedAmount),
    formatVND(nextRequestedAmount)
  );
  track(
    'actualPaymentAmount',
    'Giá trị thanh toán lần này',
    formatVND(existing.actualPaymentAmount),
    formatVND(nextActualPaymentAmount)
  );
  track('note', 'Ghi chú', existing.note, nextNote);
  track('bankAccountNumber', 'Số tài khoản (VND)', existing.bankAccountNumber, nextBankAccountNumber);
  track('beneficiaryName', 'Bên thụ hưởng', existing.beneficiaryName, nextBeneficiaryName);
  track('bankName', 'Tại Ngân hàng', existing.bankName, nextBankName);
  track('requestDate', 'Ngày lập ĐNTT', existing.requestDate, nextRequestDate);
  if (existing.status === 'PAID' || existing.paidDate) {
    track(
      'paidDate',
      'Ngày thanh toán thực tế',
      existing.paidDate || '',
      nextPaidDate || ''
    );
    track(
      'voucherNumber',
      'Số chứng từ / UNC',
      existing.voucherNumber || '',
      nextVoucherNumber || ''
    );
  }

  const updated: PaymentRequest = {
    ...existing,
    projectTitleHeader: nextProjectTitleHeader,
    basisType: nextBasisType,
    contractNumber: nextContractNumber,
    contractDate: nextContractDate,
    partnerName: nextPartnerName,
    contractTotalAmount: nextContractTotalAmount,
    installmentPercent: nextInstallmentPercent,
    requestedAmount: nextRequestedAmount,
    actualPaymentAmount: nextActualPaymentAmount,
    laborNetAmount: nextLaborNetAmount,
    laborGrossAmount: nextLaborGrossAmount,
    laborTncnTaxAmount: nextLaborTncnTaxAmount,
    note: nextNote,
    bankAccountNumber: nextBankAccountNumber,
    beneficiaryName: nextBeneficiaryName,
    bankName: nextBankName,
    requestDate: nextRequestDate,
    paidDate: nextPaidDate,
    voucherNumber: nextVoucherNumber || undefined,
    archivedPdfUrl:
      updates.archivedPdfUrl !== undefined
        ? updates.archivedPdfUrl.trim() || undefined
        : existing.archivedPdfUrl,
    archivedPdfName:
      updates.archivedPdfName !== undefined
        ? updates.archivedPdfName.trim() || undefined
        : existing.archivedPdfName,
    archivedAt:
      updates.archivedAt !== undefined
        ? updates.archivedAt.trim() || undefined
        : existing.archivedAt,
    postCompletionEditedFields: Array.from(editedKeys),
    editHistory: [...changedFields, ...existing.editHistory],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    paymentRequest: updated,
    paymentRequests: existingRequests.map((r) => (r.id === requestId ? updated : r)),
    changedFields,
  };
}

export function buildPaymentRequestPdfFilename(req: PaymentRequest): string {
  const cleanDate = (req.requestDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [y, m, d] = cleanDate.split('-');
  const datePart =
    y && m && d ? `${y}.${m.padStart(2, '0')}.${d.padStart(2, '0')}` : cleanDate.replace(/-/g, '.');
  const cleanPartner = (req.partnerName || 'DoiTac')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${datePart}.DNTT.NK-${cleanPartner || 'DoiTac'}`;
}

export function completePaymentRequest(
  existingRequests: PaymentRequest[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  requestId: string,
  nowIso = new Date().toISOString(),
  purchaseOrders?: PurchaseOrder[]
): PaymentRequestMutationResult {
  const existing = existingRequests.find((r) => r.id === requestId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu Đề nghị thanh toán (ĐNTT).' };
  }
  const linkedPo = purchaseOrders?.find((p) => p.id === existing.poId);
  if (linkedPo?.isPaidFromAdvance) {
    return {
      ok: false,
      error:
        'Đơn đặt hàng (PO) này đã thanh toán bằng nguồn Tạm ứng công trường — KHÔNG lập hoặc hoàn thành ĐNTT.',
    };
  }
  if (linkedPo && !linkedPo.directorApproval) {
    return {
      ok: false,
      error:
        '🔒 Vui lòng hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT.',
    };
  }
  if (existing.status === 'PAID') {
    return { ok: false, error: 'Phiếu ĐNTT này đã hoàn tất thanh toán.' };
  }

  const updated: PaymentRequest = {
    ...existing,
    status: 'COMPLETED',
    completedAt: nowIso,
    completedById: actor.id,
    completedByName: actor.name,
    accountantSentAt: nowIso,
    returnedReason: undefined,
    accountantApprovedForPrint: false,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    paymentRequest: updated,
    paymentRequests: existingRequests.map((r) => (r.id === requestId ? updated : r)),
  };
}

export function accountantApprovePaymentRequestForPrint(
  existingRequests: PaymentRequest[],
  actor: Pick<UserAccount, 'id' | 'name'> & { role?: UserAccount['role'] },
  requestId: string,
  nowIso = new Date().toISOString()
): PaymentRequestMutationResult {
  const existing = existingRequests.find((r) => r.id === requestId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu Đề nghị thanh toán (ĐNTT).' };
  }
  const isAccountantActor = actor.role === 'ACCOUNTANT';
  const updated: PaymentRequest = {
    ...existing,
    status: existing.status === 'DRAFT' ? 'COMPLETED' : existing.status,
    completedAt: existing.completedAt || nowIso,
    accountantSentAt: existing.accountantSentAt || existing.completedAt || nowIso,
    accountantApprovedForPrint: true,
    accountantApprovedAt: existing.accountantApprovedAt || nowIso,
    accountantApprovedByName: isAccountantActor
      ? actor.name
      : existing.accountantApprovedByName,
    returnedReason: undefined,
    postCompletionEditedFields: [],
    poSyncedFields: [],
    updatedAt: nowIso,
  };
  return {
    ok: true,
    paymentRequest: updated,
    paymentRequests: existingRequests.map((r) => (r.id === requestId ? updated : r)),
  };
}

export function accountantReturnPaymentRequestToPurchasing(
  existingRequests: PaymentRequest[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  requestId: string,
  reason: string,
  nowIso = new Date().toISOString()
): PaymentRequestMutationResult {
  const existing = existingRequests.find((r) => r.id === requestId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu Đề nghị thanh toán (ĐNTT).' };
  }
  if (existing.status === 'PAID') {
    return { ok: false, error: 'Phiếu ĐNTT đã thanh toán, không thể trả lại.' };
  }
  if (existing.directorApproval) {
    return {
      ok: false,
      error: 'Phiếu ĐNTT đã được Giám đốc phê duyệt (APPROVED), không thể trả lại.',
    };
  }
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    return { ok: false, error: 'Vui lòng nhập lý do trả lại để Purchasing chỉnh sửa.' };
  }
  const returnLog: PaymentRequestEditLog = {
    id: `pr-ret-${Date.now()}`,
    fieldKey: 'status',
    fieldLabel: 'Kế toán trả lại ĐNTT',
    oldValue: 'Chờ Kế toán xử lý',
    newValue: trimmedReason,
    editedBy: actor.name,
    editedAt: nowIso,
  };
  const updated: PaymentRequest = {
    ...existing,
    status: 'DRAFT',
    requesterSignature: undefined,
    accountantApproval: undefined,
    accountantApprovedForPrint: false,
    returnedReason: trimmedReason,
    returnedByName: actor.name,
    returnedAt: nowIso,
    editHistory: [returnLog, ...existing.editHistory],
    updatedAt: nowIso,
  };
  return {
    ok: true,
    paymentRequest: updated,
    paymentRequests: existingRequests.map((r) => (r.id === requestId ? updated : r)),
  };
}

/**
 * Kế toán xác nhận đã thanh toán hoàn tất phiếu ĐNTT:
 * - Hỗ trợ Kế toán điều chỉnh trực tiếp "Số tiền thực chi lần này" thấp hơn đề nghị (VD: đề nghị 100tr, thực chi 30tr).
 * - Nếu thực chi < số đề nghị:
 *   1) ĐNTT hiện tại chuyển PAID với số tiền thực chi (30tr).
 *   2) Đợt thanh toán trên PO được chốt Đã chi = 30tr (không làm thay đổi số PO gốc).
 *   3) Tự động tách & chèn ngay dòng "Đợt [N] (Bổ sung phần còn lại)" = 70tr ngay bên dưới trên PO,
 *      đồng thời tạo sẵn phiếu ĐNTT DRAFT cho phần còn lại để sẵn sàng bấm "Lập ĐNTT phần còn lại".
 *   4) Đồng bộ số tiền đã thanh toán (30tr) & công nợ còn lại (70tr) sang Form KT-02.
 */
export function confirmPaymentRequestPaid(
  project: Project,
  actor: UserAccount,
  requestId: string,
  payload: ConfirmPaymentRequestPaidPayload,
  nowIso = new Date().toISOString()
): ConfirmPaymentRequestPaidResult {
  if (!canConfirmPaymentRequestPaid(actor, project)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Ban Giám đốc mới có quyền xác nhận đã thanh toán ĐNTT.',
    };
  }

  const synced = syncPaymentRequestsWithPurchaseOrders(project, actor, nowIso);
  const targetReq = synced.paymentRequests.find((r) => r.id === requestId);
  if (!targetReq) {
    return { ok: false, error: 'Không tìm thấy phiếu Đề nghị thanh toán (ĐNTT).' };
  }
  if (targetReq.status === 'PAID') {
    const voucherNumber = payload.voucherNumber?.trim() || '';
    if (!payload.fromBankReceipt || !voucherNumber) {
      return { ok: false, error: 'Phiếu ĐNTT này đã được xác nhận thanh toán trước đó.' };
    }
    const existingVoucher = String(targetReq.voucherNumber || '').trim();
    if (existingVoucher && existingVoucher !== voucherNumber) {
      return {
        ok: true,
        project,
        paidRequest: targetReq,
      };
    }
    const paidDate = payload.paidDate?.trim() || targetReq.paidDate || nowIso.slice(0, 10);
    const paidRequest: PaymentRequest = {
      ...targetReq,
      voucherNumber,
      paidDate: targetReq.paidDate || paidDate,
      updatedAt: nowIso,
    };
    const targetPo = synced.purchaseOrders.find((p) => p.id === targetReq.poId);
    if (!targetPo) {
      return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) liên kết với phiếu ĐNTT.' };
    }
    const updatedPo: PurchaseOrder = {
      ...targetPo,
      installments: targetPo.installments.map((inst) =>
        inst.id === targetReq.installmentId || inst.linkedPaymentRequestId === targetReq.id
          ? { ...inst, voucherNumber: inst.voucherNumber || voucherNumber, paidDate: inst.paidDate || paidDate }
          : inst
      ),
    };
    const nextPosBeforeSync = synced.purchaseOrders.map((p) =>
      p.id === updatedPo.id ? updatedPo : p
    );
    const nextReqsBeforeSync = synced.paymentRequests.map((r) =>
      r.id === paidRequest.id ? paidRequest : r
    );
    const kt02Sync = syncPurchaseOrderToKt02(
      updatedPo,
      project.kt02Entries ?? [],
      actor,
      nowIso,
      nextReqsBeforeSync,
      nextPosBeforeSync
    );
    return {
      ok: true,
      project: {
        ...project,
        purchaseOrders: nextPosBeforeSync.map((p) =>
          p.id === updatedPo.id ? { ...p, linkedKt02EntryId: kt02Sync.entryId } : p
        ),
        paymentRequests: nextReqsBeforeSync,
        kt02Entries: kt02Sync.entries,
      },
      paidRequest,
    };
  }
  const fromBankReceipt = Boolean(payload.fromBankReceipt);
  const paidAmountPreview = Math.max(0, Math.round(Number(payload.paidAmount) || 0));
  const targetPoPreview = synced.purchaseOrders.find((p) => p.id === targetReq.poId);
  if (
    fromBankReceipt &&
    targetPoPreview &&
    shouldCollapseSplitDnttForFullBankPayment(targetPoPreview, paidAmountPreview)
  ) {
    const collapsed = collapseSplitDnttForFullBankPayment(
      {
        ...project,
        purchaseOrders: synced.purchaseOrders,
        paymentRequests: synced.paymentRequests,
      },
      targetPoPreview.id,
      actor,
      nowIso
    );
    const collapsedReq = (collapsed.paymentRequests ?? []).find(
      (req) => req.poId === targetPoPreview.id && req.status !== 'PAID'
    );
    if (collapsedReq) {
      return confirmPaymentRequestPaid(collapsed, actor, collapsedReq.id, payload, nowIso);
    }
  }
  if (!fromBankReceipt && targetReq.status === 'DRAFT') {
    return {
      ok: false,
      error: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền.',
    };
  }
  if (!fromBankReceipt && (!targetReq.accountantApproval || !targetReq.directorApproval)) {
    return {
      ok: false,
      error: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền.',
    };
  }

  const targetPo = synced.purchaseOrders.find((p) => p.id === targetReq.poId);
  if (!targetPo) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) liên kết với phiếu ĐNTT.' };
  }
  if (targetPo.isPaidFromAdvance) {
    return {
      ok: false,
      error:
        'Đơn đặt hàng (PO) này đã thanh toán bằng nguồn Tạm ứng công trường — KHÔNG lập hoặc thanh toán ĐNTT.',
    };
  }

  const paidAmount = Math.max(0, Math.round(Number(payload.paidAmount) || 0));
  if (paidAmount <= 0) {
    return { ok: false, error: 'Số tiền thực chi lần này phải lớn hơn 0 VNĐ.' };
  }

  const maxAllowed = Math.max(0, Math.round(targetReq.requestedAmount));
  if (maxAllowed > 0 && paidAmount !== maxAllowed && !canAdjustPaymentRequestAmount(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Giám đốc công ty mới được điều chỉnh số tiền thực chi khác với đề nghị.',
    };
  }
  if (maxAllowed > 0 && paidAmount > maxAllowed) {
    return {
      ok: false,
      error: `Số tiền thực chi (${formatVND(paidAmount)}) không được vượt quá giá trị đề nghị của đợt này (${formatVND(maxAllowed)}).`,
    };
  }

  const paidDate = payload.paidDate?.trim() || nowIso.slice(0, 10);
  const voucherNumber = payload.voucherNumber?.trim() || '';
  const adjustmentNote = payload.adjustmentNote?.trim() || '';
  const remainingAmount = maxAllowed > paidAmount ? maxAllowed - paidAmount : 0;

  const fin = computePoFinancials(targetPo);
  const poTotal = fin.totalAmount;

  const adjustmentLogs: PaymentRequestEditLog[] = [];
  if (fromBankReceipt && (targetReq.status === 'DRAFT' || !targetReq.directorApproval)) {
    adjustmentLogs.push({
      id: `pr-bank-paid-${Date.now()}`,
      fieldKey: 'status',
      fieldLabel: 'Ghi sổ từ biên lai ngân hàng',
      oldValue: targetReq.status,
      newValue: 'PAID · tiền đã chi trên sao kê, hồ sơ app bổ sung sau',
      editedBy: actor.name,
      editedAt: nowIso,
    });
  }
  if (maxAllowed > 0 && paidAmount !== maxAllowed) {
    adjustmentLogs.push({
      id: `pr-acct-adj-${Date.now()}`,
      fieldKey: 'actualPaymentAmount',
      fieldLabel: 'Kế toán điều chỉnh số tiền thực chi',
      oldValue: formatVND(maxAllowed),
      newValue: `${formatVND(paidAmount)}${adjustmentNote ? ` (${adjustmentNote})` : ''}`,
      editedBy: actor.name,
      editedAt: nowIso,
    });
  }

  const autoAccountantStamp: DocumentSignatureStamp | undefined =
    targetReq.accountantApproval ||
    (actor.role === 'ACCOUNTANT'
      ? {
          userId: actor.id,
          userName: actor.name,
          roleLabel: getRoleLabel(actor.role),
          signatureUrl: actor.signatureUrl || undefined,
          signedAt: nowIso,
        }
      : undefined);

  const paidRequest: PaymentRequest = {
    ...targetReq,
    actualPaymentAmount: paidAmount,
    status: 'PAID',
    paidDate,
    voucherNumber,
    paidById: actor.id,
    paidByName: actor.name,
    paidAt: nowIso,
    accountantApproval: autoAccountantStamp,
    accountantApprovedForPrint: true,
    accountantApprovedAt: targetReq.accountantApprovedAt || nowIso,
    accountantApprovedByName:
      targetReq.accountantApprovedByName ||
      (actor.role === 'ACCOUNTANT' ? actor.name : undefined),
    accountantAdjustmentNote: adjustmentNote || undefined,
    postCompletionEditedFields: [],
    editHistory: [...adjustmentLogs, ...targetReq.editHistory],
    updatedAt: nowIso,
  };

  let remainderInstallment: PoPaymentInstallment | undefined;
  const nextInstallments: PoPaymentInstallment[] = [];

  for (const inst of targetPo.installments) {
    if (inst.id !== targetReq.installmentId) {
      nextInstallments.push(inst);
      continue;
    }

    const instOriginalGross = Math.max(0, Math.round(Number(inst.amount) || 0));
    const poTncnRate = resolveLaborTncnRateForPo(targetPo);
    const poNetToGrossRatio = Math.max(0.5, (100 - poTncnRate) / 100);
    const settledGrossForInst =
      targetPo.partnerType === 'LABOR'
        ? remainingAmount === 0
          ? instOriginalGross > 0
            ? instOriginalGross
            : Math.round(paidAmount / poNetToGrossRatio)
          : maxAllowed > 0
          ? Math.min(
              instOriginalGross || Math.round(paidAmount / poNetToGrossRatio),
              Math.round(
                ((instOriginalGross || Math.round(maxAllowed / poNetToGrossRatio)) *
                  paidAmount) /
                  maxAllowed
              )
            )
          : Math.round(paidAmount / poNetToGrossRatio)
        : paidAmount;
    const remGrossForInst =
      targetPo.partnerType === 'LABOR'
        ? Math.max(0, instOriginalGross - settledGrossForInst)
        : remainingAmount;

    const paidPercent =
      poTotal > 0
        ? Math.round((settledGrossForInst / poTotal) * 1000) / 10
        : inst.percent;

    const updatedPaidInst: PoPaymentInstallment = {
      ...inst,
      amount: settledGrossForInst,
      percent: paidPercent,
      originalRequestedAmount:
        inst.originalRequestedAmount ?? (targetPo.partnerType === 'LABOR' ? instOriginalGross : maxAllowed),
      isPaid: true,
      paidDate,
      voucherNumber,
      paidByName: actor.name,
      linkedPaymentRequestId: paidRequest.id,
    };
    nextInstallments.push(updatedPaidInst);

    if (remainingAmount > 0) {
      const baseLabel = stripRemainderSuffix(inst.label) || `Đợt ${targetReq.installmentOrder}`;
      const baseRemId = `po-inst-rem-${inst.id}`;
      let remId = baseRemId;
      let counter = 2;
      const existingIds = new Set(targetPo.installments.map((i) => i.id));
      while (existingIds.has(remId)) {
        remId = `${baseRemId}-${counter}`;
        counter += 1;
      }

      const remPercent =
        poTotal > 0 ? Math.round((remGrossForInst / poTotal) * 1000) / 10 : 0;

      remainderInstallment = {
        id: remId,
        label: `${baseLabel} (Bổ sung phần còn lại)`,
        percent: remPercent,
        amount: remGrossForInst,
        dueCondition: inst.dueCondition
          ? `Phần còn lại (${formatVND(remainingAmount)}) — ${inst.dueCondition}`
          : `Thanh toán phần còn lại của ${baseLabel}`,
        paymentDays: inst.paymentDays,
        isPaid: false,
        isRemainderSplit: true,
        parentInstallmentId: inst.id,
      };
      nextInstallments.push(remainderInstallment);
    }
  }

  // Keep original poNumber and revision completely untouched!
  const updatedPo: PurchaseOrder = {
    ...targetPo,
    installments: nextInstallments,
    updatedAt: nowIso,
  };

  const nextPosBeforeSync = synced.purchaseOrders.map((p) =>
    p.id === updatedPo.id ? updatedPo : p
  );
  const nextReqsBeforeSync = synced.paymentRequests.map((r) =>
    r.id === paidRequest.id ? paidRequest : r
  );

  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextReqsBeforeSync,
    nextPosBeforeSync
  );

  const finalSynced = syncPaymentRequestsWithPurchaseOrders(
    {
      ...project,
      purchaseOrders: nextPosBeforeSync.map((p) =>
        p.id === updatedPo.id ? { ...p, linkedKt02EntryId: kt02Sync.entryId } : p
      ),
      paymentRequests: nextReqsBeforeSync,
    },
    actor,
    nowIso
  );

  const remainderPaymentRequest = remainderInstallment
    ? finalSynced.paymentRequests.find(
        (r) =>
          r.poId === updatedPo.id && r.installmentId === remainderInstallment!.id
      )
    : undefined;

  const updatedProject: Project = {
    ...project,
    purchaseOrders: finalSynced.purchaseOrders,
    paymentRequests: finalSynced.paymentRequests,
    kt02Entries: kt02Sync.entries,
  };

  return {
    ok: true,
    project: updatedProject,
    paidRequest,
    remainderInstallment,
    remainderPaymentRequest,
  };
}

export function getCompletedPendingPaymentRequests(project: Project): PaymentRequest[] {
  return (project.paymentRequests ?? []).filter(
    (r) => r.status === 'COMPLETED' || r.status === 'APPROVED_WAITING_PAYMENT'
  );
}

export interface PriorPaidInstallmentDetail {
  id: string;
  label: string;
  amount: number;
  paidDate?: string;
  poNumber?: string;
}

export interface AddendumContractDetail {
  poId: string;
  poNumber: string;
  contractNumber: string;
  amount: number;
}

export interface FinalSettlementDnttBreakdown {
  /** Có phải Đợt Quyết toán (Đợt cuối) hay không */
  isFinalStage: boolean;
  /** Có hiển thị Bảng Lũy kế & Số tiền Còn lại (từ Đợt 2 trở đi, Đợt đột xuất, hoặc Đợt Quyết toán) hay không */
  isMultiInstallmentView: boolean;
  /** (1) Giá trị Hợp đồng gốc đã ký (bao gồm VAT; với tổ thợ là Gross) */
  baseContractAmount: number;
  /** Giá trị nghiệm thu quyết toán thực tế của riêng HĐ gốc (mặc định = baseContractAmount nếu chưa điều chỉnh) */
  actualBaseAcceptanceAmount: number;
  /** (2) Chênh lệch Nghiệm thu khối lượng thực tế (+/-) = actualBaseAcceptanceAmount - baseContractAmount */
  volumeAdjustmentDelta: number;
  /** Chỉ hiển thị dòng (2) nếu có tăng/giảm khối lượng so với HĐ gốc */
  hasVolumeAdjustment: boolean;
  /** Ghi chú căn cứ biên bản nghiệm thu khối lượng */
  volumeAdjustmentNote: string;
  /** (3) Tổng giá trị Phụ lục Hợp đồng phát sinh (Trường hợp B) */
  addendumTotal: number;
  /** Chỉ hiển thị dòng (3) nếu có lập Phụ lục HĐ phát sinh */
  hasAddendums: boolean;
  /** Chi tiết từng Phụ lục HĐ phát sinh */
  addendums: AddendumContractDetail[];
  /** (4) TỔNG GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG = (1) + (2) + (3) */
  totalFinalSettlement: number;
  /** (5) Tổng giá trị đã Tạm ứng / Thanh toán các đợt trước (không bao gồm đợt hiện tại) */
  priorPaidTotal: number;
  /** Chi tiết từng đợt đã chi trước đó */
  priorPaidItems: PriorPaidInstallmentDetail[];
  /** Chuỗi tóm tắt chi tiết các đợt đã chi (VD: "Đợt 1 đã chi 20.055.600 VND (ngày 05/06/2026)") */
  priorPaidDetailText: string;
  /** (6) Giá trị giữ lại Bảo hành (VNĐ) */
  warrantyRetentionAmount: number;
  /** Phần trăm giữ lại Bảo hành (%) */
  warrantyRetentionPercent: number;
  /** Số tháng bảo hành */
  warrantyMonths: number;
  /** (7) Giá trị thanh toán quyết toán lần này = Math.max(0, (4) - (5) - (6)) */
  thisTimePayment: number;
  /** Giá trị còn lại chưa thanh toán sau đợt này = Math.max(0, Tổng HĐ/QT - Đã chi các đợt trước - Đợt này - Bảo hành) */
  remainingUnpaidAfterThis: number;
}

const FINAL_STAGE_LABEL_REGEX = /quyết\s*toán|đợt\s*cuối|thanh\s*lý|final|settlement/i;

/**
 * Xác định 1 phiếu ĐNTT có phải là Đợt Quyết toán (Đợt cuối) hay không:
 * - Nhãn đợt chứa "quyết toán" / "đợt cuối" / "thanh lý", HOẶC
 * - Là đợt cuối cùng trong danh sách `po.installments` (khi PO có >= 2 đợt).
 */
export function isFinalSettlementPaymentRequest(
  po: PurchaseOrder | null | undefined,
  paymentRequest: Pick<PaymentRequest, 'installmentId' | 'installmentLabel' | 'installmentOrder'>
): boolean {
  if (FINAL_STAGE_LABEL_REGEX.test(paymentRequest.installmentLabel || '')) {
    return true;
  }
  const installments = po?.installments ?? [];
  if (installments.length >= 2) {
    const idx = installments.findIndex((i) => i.id === paymentRequest.installmentId);
    if (idx >= 0 && idx === installments.length - 1) return true;
    if (idx < 0 && paymentRequest.installmentOrder >= installments.length) return true;
  }
  return false;
}

/**
 * Tính bảng đối chiếu chênh lệch 7 dòng minh bạch cho Phiếu ĐNTT Đợt Quyết toán (Đợt cuối):
 * (1) Giá trị HĐ gốc đã ký
 * (2) Chênh lệch Nghiệm thu khối lượng thực tế (+/-) — chỉ hiện nếu !== 0
 * (3) Giá trị Phụ lục HĐ phát sinh (nếu có) — chỉ hiện nếu có phụ lục
 * (4) TỔNG GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG = (1) + (2) + (3)
 * (5) Trừ: Giá trị đã Tạm ứng / Thanh toán các đợt trước
 * (6) Trừ: Giá trị giữ lại Bảo hành (nếu có)
 * (7) Giá trị thanh toán quyết toán lần này = max(0, (4) - (5) - (6))
 */
export function computeFinalSettlementDnttBreakdown(
  project: Pick<Project, 'purchaseOrders' | 'paymentRequests'>,
  po: PurchaseOrder | null | undefined,
  paymentRequest: Pick<
    PaymentRequest,
    | 'id'
    | 'poId'
    | 'installmentId'
    | 'installmentLabel'
    | 'installmentOrder'
    | 'contractTotalAmount'
    | 'actualPaymentAmount'
    | 'requestedAmount'
    | 'status'
  > &
    Partial<Pick<PaymentRequest, 'isLaborTncnContract' | 'laborGrossAmount' | 'isAdHocSplit'>>,
  override?: {
    actualBaseAcceptanceAmount?: number | null;
    volumeAdjustmentNote?: string;
    currentInstallmentAmountOverride?: number | null;
  }
): FinalSettlementDnttBreakdown {
  const allPos = project.purchaseOrders ?? [];
  const allReqs = project.paymentRequests ?? [];

  const isFinalStage = isFinalSettlementPaymentRequest(po, paymentRequest);

  if (!po) {
    const base = Math.max(0, Math.round(paymentRequest.contractTotalAmount || 0));
    const thisPay = Math.max(
      0,
      Math.round(paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount || 0)
    );
    return {
      isFinalStage,
      isMultiInstallmentView: isFinalStage || paymentRequest.installmentOrder >= 2,
      baseContractAmount: base,
      actualBaseAcceptanceAmount: base,
      volumeAdjustmentDelta: 0,
      hasVolumeAdjustment: false,
      volumeAdjustmentNote: '',
      addendumTotal: 0,
      hasAddendums: false,
      addendums: [],
      totalFinalSettlement: base,
      priorPaidTotal: 0,
      priorPaidItems: [],
      priorPaidDetailText: '',
      warrantyRetentionAmount: 0,
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      thisTimePayment: thisPay,
      remainingUnpaidAfterThis: Math.max(0, base - thisPay),
    };
  }

  const rootPo =
    po.isAddendum && po.parentPoId
      ? allPos.find((p) => p.id === po.parentPoId) ?? po
      : po;
  const rootFin = computePoFinancials(rootPo);
  const baseContractAmount = rootFin.totalAmount;

  // Phụ lục HĐ phát sinh (Trường hợp B) gắn vào PO gốc
  const childAddendumPos = allPos.filter(
    (p) =>
      p.id !== rootPo.id &&
      p.isAddendum === true &&
      p.parentPoId === rootPo.id &&
      !p.isPaidFromAdvance
  );
  const addendums: AddendumContractDetail[] = childAddendumPos.map((a) => ({
    poId: a.id,
    poNumber: formatPoDisplayNumber(a.poNumber, a.revision),
    contractNumber: a.contractNumber?.trim() || formatPoDisplayNumber(a.poNumber, a.revision),
    amount: computePoFinancials(a).totalAmount,
  }));
  const addendumTotal = addendums.reduce((s, a) => s + a.amount, 0);
  const hasAddendums = addendums.length > 0 && addendumTotal !== 0;

  // Trường hợp A: Nghiệm thu khối lượng thực tế Tăng/Giảm của HĐ gốc
  const rawAcceptance =
    override && override.actualBaseAcceptanceAmount !== undefined
      ? override.actualBaseAcceptanceAmount
      : rootFin.hasFinalSettlement
      ? rootFin.finalSettlementAmount!
      : null;

  const actualBaseAcceptanceAmount =
    typeof rawAcceptance === 'number' && Number.isFinite(rawAcceptance) && rawAcceptance >= 0
      ? Math.round(rawAcceptance)
      : baseContractAmount;

  const volumeAdjustmentDelta = actualBaseAcceptanceAmount - baseContractAmount;
  const hasVolumeAdjustment = volumeAdjustmentDelta !== 0;
  const volumeAdjustmentNote = (
    override?.volumeAdjustmentNote ??
    rootPo.finalSettlementNote ??
    ''
  ).trim();

  // (4) TỔNG GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG = (1) + (2) + (3)
  const totalFinalSettlement = Math.max(
    0,
    baseContractAmount + volumeAdjustmentDelta + addendumTotal
  );

  // (5) Các đợt đã Tạm ứng / Thanh toán trước đó (CHỈ đếm các đợt đứng TRƯỚC đợt đang xem)
  const currentPo = allPos.find((p) => p.id === paymentRequest.poId) ?? po;
  const currentInstIdx = currentPo.installments.findIndex(
    (x) => x.id === paymentRequest.installmentId
  );

  const packagePos = [rootPo, ...childAddendumPos];
  const priorPaidItems: PriorPaidInstallmentDetail[] = [];
  for (const pkgPo of packagePos) {
    const pkgFin = pkgPo.id === rootPo.id ? rootFin : computePoFinancials(pkgPo);
    for (let i = 0; i < pkgFin.installments.length; i++) {
      const inst = pkgFin.installments[i];
      if (pkgPo.id === paymentRequest.poId) {
        if (inst.id === paymentRequest.installmentId) {
          continue;
        }
        if (currentInstIdx >= 0 && i >= currentInstIdx) {
          continue;
        }
        if (currentInstIdx < 0 && i + 1 >= paymentRequest.installmentOrder) {
          continue;
        }
      }
      const matchedPaidPr = allReqs.find(
        (r) =>
          r.id !== paymentRequest.id &&
          r.poId === pkgPo.id &&
          r.installmentId === inst.id &&
          r.status === 'PAID'
      );
      if (inst.isPaid || matchedPaidPr) {
        const isPkgLabor = pkgPo.partnerType === 'LABOR';
        const pkgRatio = Math.max(0.5, (100 - resolveLaborTncnRateForPo(pkgPo)) / 100);
        const paidAmt = isPkgLabor
          ? Math.max(
              0,
              Math.round(
                inst.computedAmount ||
                  matchedPaidPr?.laborGrossAmount ||
                  Math.round((matchedPaidPr?.actualPaymentAmount || 0) / pkgRatio)
              )
            )
          : Math.max(
              0,
              Math.round(
                matchedPaidPr?.actualPaymentAmount ||
                  matchedPaidPr?.requestedAmount ||
                  inst.computedAmount
              )
            );
        if (paidAmt > 0) {
          const shortLabel = inst.label?.trim() || `Đợt ${i + 1}`;
          priorPaidItems.push({
            id: `${pkgPo.id}:${inst.id}`,
            label: pkgPo.isAddendum ? `${shortLabel} (${pkgPo.poNumber})` : shortLabel,
            amount: paidAmt,
            paidDate: matchedPaidPr?.paidDate || inst.paidDate,
            poNumber: pkgPo.poNumber,
          });
        }
      }
    }
  }
  const priorPaidTotal = priorPaidItems.reduce((s, item) => s + item.amount, 0);
  const priorPaidDetailText = priorPaidItems
    .map((item) => {
      const dateStr = item.paidDate
        ? /^\d{4}-\d{2}-\d{2}/.test(item.paidDate.trim())
          ? ` (ngày ${item.paidDate.slice(8, 10)}/${item.paidDate.slice(5, 7)}/${item.paidDate.slice(0, 4)})`
          : ` (ngày ${item.paidDate})`
        : '';
      return `${item.label} đã chi ${new Intl.NumberFormat('vi-VN').format(item.amount)} VND${dateStr}`;
    })
    .join('; ');

  // (6) Giá trị giữ lại Bảo hành (tính trên Tổng giá trị quyết toán cuối cùng)
  const warrantyRetentionPercent =
    rootPo.warrantyMode === 'RETENTION'
      ? Math.max(0, Math.min(30, Number(rootPo.warrantyRetentionPercent) || 0))
      : 0;
  const warrantyMonths = Math.max(0, Number(rootPo.warrantyMonths) || 0);
  const warrantyRetentionAmount =
    warrantyRetentionPercent > 0
      ? Math.round((totalFinalSettlement * warrantyRetentionPercent) / 100)
      : 0;

  // (7) Giá trị thanh toán quyết toán lần này
  const computedThisTime = Math.max(
    0,
    totalFinalSettlement - priorPaidTotal - warrantyRetentionAmount
  );

  const isLabor = Boolean(paymentRequest.isLaborTncnContract || po.partnerType === 'LABOR');
  const currentInstFin = currentInstIdx >= 0 ? computePoFinancials(currentPo).installments[currentInstIdx] : undefined;
  const currentEquivalentGross =
    typeof override?.currentInstallmentAmountOverride === 'number' &&
    Number.isFinite(override.currentInstallmentAmountOverride) &&
    override.currentInstallmentAmountOverride >= 0
      ? Math.round(override.currentInstallmentAmountOverride)
      : isLabor
      ? Math.max(
          0,
          Math.round(
            paymentRequest.laborGrossAmount ||
              currentInstFin?.computedAmount ||
              Math.round(
                (paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount || 0) /
                  Math.max(0.5, (100 - resolveLaborTncnRateForPo(po)) / 100)
              )
          )
        )
      : Math.max(
          0,
          Math.round(
            paymentRequest.actualPaymentAmount ||
              paymentRequest.requestedAmount ||
              currentInstFin?.computedAmount ||
              0
          )
        );

  const remainingUnpaidAfterThis = Math.max(
    0,
    totalFinalSettlement - priorPaidTotal - currentEquivalentGross - warrantyRetentionAmount
  );

  const isMultiInstallmentView = Boolean(
    isFinalStage ||
      paymentRequest.installmentOrder >= 2 ||
      currentInstIdx >= 1 ||
      priorPaidItems.length > 0 ||
      paymentRequest.isAdHocSplit
  );

  return {
    isFinalStage,
    isMultiInstallmentView,
    baseContractAmount,
    actualBaseAcceptanceAmount,
    volumeAdjustmentDelta,
    hasVolumeAdjustment,
    volumeAdjustmentNote,
    addendumTotal,
    hasAddendums,
    addendums,
    totalFinalSettlement,
    priorPaidTotal,
    priorPaidItems,
    priorPaidDetailText,
    warrantyRetentionAmount,
    warrantyRetentionPercent,
    warrantyMonths,
    thisTimePayment:
      paymentRequest.status === 'PAID'
        ? Math.max(
            0,
            Math.round(
              isLabor
                ? paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount || 0
                : currentEquivalentGross
            )
          )
        : computedThisTime,
    remainingUnpaidAfterThis,
  };
}

export interface PoDnttRemainingSummary {
  contractTargetGross: number;
  contractTargetDisplay: number;
  paidGrossTotal: number;
  paidDisplayTotal: number;
  activeSubmittedGrossTotal: number;
  activeSubmittedDisplayTotal: number;
  availableGross: number;
  availableAmount: number;
  warrantyRetentionAmount: number;
  remainingBeforeWarranty: number;
  isLabor: boolean;
  tncnRate: number;
  nextSequenceNumber: number;
}

/**
 * Tính phần giá trị còn lại chưa lập/chưa chi trên 1 PO để phục vụ "Lập ĐNTT đợt tiếp theo / Đột xuất".
 * Các đợt ĐÃ THANH TOÁN hoặc ĐÃ GỬI DUYỆT / ĐÃ APPROVED được giữ nguyên tuyệt đối; chỉ các đợt DRAFT chưa gửi mới có thể điều chỉnh phần còn lại.
 */
export function computePoDnttRemainingSummary(
  project: Pick<Project, 'paymentRequests'>,
  po: PurchaseOrder,
  paymentRequestsOverride?: PaymentRequest[]
): PoDnttRemainingSummary {
  const allReqs = paymentRequestsOverride ?? project.paymentRequests ?? [];
  const fin = computePoFinancials(po);
  const isLabor = po.partnerType === 'LABOR';
  const tncnRate = resolveLaborTncnRateForPo(po);
  const netToGrossRatio = Math.max(0.5, (100 - tncnRate) / 100);

  const contractTargetGross =
    fin.hasFinalSettlement && typeof fin.finalSettlementAmount === 'number'
      ? fin.finalSettlementAmount
      : fin.totalAmount;

  let paidGrossTotal = 0;
  let paidDisplayTotal = 0;
  let activeSubmittedGrossTotal = 0;
  let activeSubmittedDisplayTotal = 0;

  po.installments.forEach((inst, idx) => {
    const instFin = fin.installments[idx];
    const instGross = instFin
      ? instFin.computedAmount
      : Math.max(0, Math.round(Number(inst.amount) || 0));
    const matchedReq = allReqs.find(
      (r) =>
        r.poId === po.id &&
        (r.installmentId === inst.id ||
          (inst.linkedPaymentRequestId && r.id === inst.linkedPaymentRequestId))
    );

    if (inst.isPaid || matchedReq?.status === 'PAID') {
      const paidGross = isLabor
        ? Math.max(
            0,
            Math.round(
              instGross > 0
                ? instGross
                : matchedReq?.laborGrossAmount ||
                    Math.round((matchedReq?.actualPaymentAmount || 0) / netToGrossRatio)
            )
          )
        : Math.max(
            0,
            Math.round(
              matchedReq?.actualPaymentAmount ||
                matchedReq?.requestedAmount ||
                instGross
            )
          );
      paidGrossTotal += paidGross;
      const paidNet = isLabor
        ? Math.max(
            0,
            Math.round(
              matchedReq?.actualPaymentAmount ||
                computeLaborInstallmentPaymentBreakdown(po, paidGross, fin.totalAmount)
                  ?.laborNetAmount ||
                Math.round((paidGross * (100 - tncnRate)) / 100)
            )
          )
        : paidGross;
      paidDisplayTotal += paidNet;
    } else if (
      matchedReq &&
      (matchedReq.status === 'COMPLETED' ||
        matchedReq.status === 'APPROVED_WAITING_PAYMENT' ||
        Boolean(matchedReq.directorApproval) ||
        Boolean(matchedReq.requesterSignature))
    ) {
      const subGross = isLabor
        ? Math.max(
            0,
            Math.round(
              matchedReq.laborGrossAmount ||
                instGross ||
                Math.round(
                  (matchedReq.actualPaymentAmount || matchedReq.requestedAmount || 0) /
                    netToGrossRatio
                )
            )
          )
        : Math.max(
            0,
            Math.round(
              matchedReq.actualPaymentAmount ||
                matchedReq.requestedAmount ||
                instGross
            )
          );
      activeSubmittedGrossTotal += subGross;
      activeSubmittedDisplayTotal += Math.max(
        0,
        Math.round(
          matchedReq.actualPaymentAmount || matchedReq.requestedAmount || 0
        )
      );
    }
  });

  const availableGross = Math.max(
    0,
    contractTargetGross - paidGrossTotal - activeSubmittedGrossTotal
  );
  const availableLabor = isLabor
    ? computeLaborInstallmentPaymentBreakdown(po, availableGross, fin.totalAmount)
    : null;
  const availableAmount = availableLabor ? availableLabor.laborNetAmount : availableGross;

  const contractTargetLabor = isLabor
    ? computeLaborInstallmentPaymentBreakdown(po, contractTargetGross, fin.totalAmount)
    : null;
  const contractTargetDisplay = contractTargetLabor
    ? contractTargetLabor.laborNetAmount
    : contractTargetGross;

  const remainingBeforeWarranty = Math.max(
    0,
    contractTargetGross -
      fin.warrantyRetentionAmount -
      paidGrossTotal -
      activeSubmittedGrossTotal
  );

  return {
    contractTargetGross,
    contractTargetDisplay,
    paidGrossTotal,
    paidDisplayTotal,
    activeSubmittedGrossTotal,
    activeSubmittedDisplayTotal,
    availableGross,
    availableAmount,
    warrantyRetentionAmount: fin.warrantyRetentionAmount,
    remainingBeforeWarranty,
    isLabor,
    tncnRate,
    nextSequenceNumber: po.installments.length + 1,
  };
}

export interface CreateAdHocPaymentRequestPayload {
  label: string;
  amount: number;
  reason?: string;
  requestDate?: string;
  /** Nối thêm đợt mới, giữ nguyên các đợt DRAFT hiện có. Dùng khi lập ĐNTT quyết toán đợt 2. */
  appendWithoutAbsorbingDrafts?: boolean;
}

export interface CreateAdHocPaymentRequestResult {
  ok: boolean;
  error?: string;
  project?: Project;
  purchaseOrder?: PurchaseOrder;
  paymentRequest?: PaymentRequest;
  installment?: PoPaymentInstallment;
}

/**
 * Lập Phiếu ĐNTT Đợt tiếp theo / Chia nhỏ Thanh toán Đột xuất (lưu thành bản ghi ĐNTT độc lập trong `dnttList`):
 * - Tuyệt đối không ghi đè hoặc xóa chữ ký, ngày duyệt, dấu đỏ APPROVED / ĐÃ THANH TOÁN của các đợt trước.
 * - Hoạt động bình thường ngay cả khi `po.directorApproval` đã được đóng hoặc Đợt 1 đã PAID.
 * - Nếu PO đang có đợt DRAFT chưa trình duyệt (VD: Đợt Quyết toán dự kiến), tự động giảm trừ phần giá trị DRAFT đó cho khớp 100% tổng HĐ; nếu không có đợt DRAFT sẽ nối thêm đợt mới.
 */
export function createAdHocPaymentRequest(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  poId: string,
  payload: CreateAdHocPaymentRequestPayload,
  nowIso = new Date().toISOString()
): CreateAdHocPaymentRequestResult {
  const preSynced = syncPaymentRequestsWithPurchaseOrders(project, actor, nowIso);
  const targetPo = preSynced.purchaseOrders.find((p) => p.id === poId);
  if (!targetPo) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
  }
  if (targetPo.isPaidFromAdvance) {
    return {
      ok: false,
      error:
        'Đơn đặt hàng (PO) này đã thanh toán bằng nguồn Tạm ứng công trường — KHÔNG lập ĐNTT.',
    };
  }
  if (!targetPo.directorApproval) {
    return {
      ok: false,
      error:
        '🔒 Vui lòng hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT.',
    };
  }

  const label = (payload.label || '').trim();
  if (!label) {
    return { ok: false, error: 'Vui lòng nhập tên đợt thanh toán (VD: Đợt 2 - Đột xuất).' };
  }

  const summary = computePoDnttRemainingSummary(
    { paymentRequests: preSynced.paymentRequests },
    targetPo
  );
  if (summary.availableAmount <= 0) {
    return {
      ok: false,
      error:
        'Giá trị còn lại chưa lập/chưa chi của PO đã bằng 0 đ — không thể lập thêm ĐNTT.',
    };
  }

  const inputAmount = Math.round(Number(payload.amount) || 0);
  if (inputAmount <= 0) {
    return { ok: false, error: 'Số tiền đề nghị thanh toán phải lớn hơn 0 VNĐ.' };
  }
  if (inputAmount > summary.availableAmount) {
    return {
      ok: false,
      error: `Số tiền đề nghị (${formatVND(inputAmount)}) vượt quá số tiền còn lại chưa chi/chưa gửi duyệt (${formatVND(summary.availableAmount)}).`,
    };
  }

  const fin = computePoFinancials(targetPo);
  const isLabor = targetPo.partnerType === 'LABOR';
  let newInstGross: number;
  if (!isLabor) {
    newInstGross = inputAmount;
  } else if (inputAmount === summary.availableAmount) {
    newInstGross = summary.availableGross;
  } else if (
    typeof targetPo.laborTotalNet === 'number' &&
    targetPo.laborTotalNet > 0 &&
    fin.totalAmount > 0
  ) {
    newInstGross = Math.min(
      summary.availableGross,
      Math.max(inputAmount, Math.round((inputAmount * fin.totalAmount) / targetPo.laborTotalNet))
    );
  } else {
    const ratio = (100 - summary.tncnRate) / 100;
    newInstGross = Math.min(
      summary.availableGross,
      ratio > 0 ? Math.round(inputAmount / ratio) : inputAmount
    );
  }

  const reason = (payload.reason || '').trim();
  const requestDate =
    (payload.requestDate || '').trim() || nowIso.slice(0, 10);

  const existingInstIds = new Set(targetPo.installments.map((i) => i.id));
  const existingPrIds = new Set(preSynced.paymentRequests.map((r) => r.id));
  const usedNumbers = new Set(
    preSynced.paymentRequests.map((r) => r.requestNumber).filter(Boolean)
  );

  const stampNonce = nowIso.replace(/[^0-9]/g, '').slice(-8) || String(Date.now()).slice(-8);
  let instId = `po-inst-adhoc-${stampNonce}`;
  let suffix = 2;
  while (existingInstIds.has(instId)) {
    instId = `po-inst-adhoc-${stampNonce}-${suffix}`;
    suffix += 1;
  }

  let prId = `pr-${targetPo.id}-${instId}`;
  let prSuffix = 2;
  while (existingPrIds.has(prId)) {
    prId = `pr-${targetPo.id}-${instId}-${prSuffix}`;
    prSuffix += 1;
  }

  const percentDenom =
    summary.contractTargetGross > 0 ? summary.contractTargetGross : fin.totalAmount;
  const newPercent =
    percentDenom > 0 ? Math.round((newInstGross / percentDenom) * 1000) / 10 : 0;

  const newInstallment: PoPaymentInstallment = {
    id: instId,
    label,
    percent: newPercent,
    amount: newInstGross,
    dueCondition: reason || label,
    isPaid: false,
    isAdHocSplit: true,
    linkedPaymentRequestId: prId,
  };

  // Xác định các đợt DRAFT chưa trình duyệt (chưa ký / chưa APPROVED / chưa chi) để tách bớt phần tiền đã phân bổ trước
  const prByInstId = new Map<string, PaymentRequest>();
  for (const r of preSynced.paymentRequests) {
    if (r.poId === targetPo.id) {
      prByInstId.set(r.installmentId, r);
    }
  }

  const nextInstallments: PoPaymentInstallment[] = [];
  let remainingToAbsorb = payload.appendWithoutAbsorbingDrafts ? 0 : newInstGross;
  let insertedNew = false;

  for (let i = 0; i < targetPo.installments.length; i++) {
    const inst = targetPo.installments[i];
    const matchedPr = prByInstId.get(inst.id);
    const isLockedInst = Boolean(
      payload.appendWithoutAbsorbingDrafts ||
        inst.isPaid ||
        matchedPr?.status === 'PAID' ||
        matchedPr?.status === 'COMPLETED' ||
        matchedPr?.status === 'APPROVED_WAITING_PAYMENT' ||
        matchedPr?.directorApproval ||
        matchedPr?.requesterSignature
    );

    if (isLockedInst) {
      nextInstallments.push(inst);
      continue;
    }

    if (!insertedNew) {
      nextInstallments.push(newInstallment);
      insertedNew = true;
    }

    if (remainingToAbsorb > 0) {
      const instFin = fin.installments[i];
      const currentGross = instFin
        ? instFin.computedAmount
        : Math.max(0, Math.round(Number(inst.amount) || 0));
      const absorb = Math.min(currentGross, remainingToAbsorb);
      const leftover = Math.max(0, currentGross - absorb);
      remainingToAbsorb -= absorb;
      if (leftover > 0) {
        const leftoverPercent =
          percentDenom > 0 ? Math.round((leftover / percentDenom) * 1000) / 10 : 0;
        nextInstallments.push({
          ...inst,
          amount: leftover,
          percent: leftoverPercent,
        });
      }
    } else {
      nextInstallments.push(inst);
    }
  }

  if (!nextInstallments.some((inst) => inst.id === newInstallment.id)) {
    nextInstallments.push(newInstallment);
  }

  const newInstOrder =
    nextInstallments.findIndex((i) => i.id === newInstallment.id) + 1;
  const basis = getPoBasisInfo(targetPo);
  const requestNumber = buildPaymentRequestNumber(
    targetPo,
    newInstOrder,
    false,
    usedNumbers
  );
  const laborBreakdown = isLabor
    ? {
        isLaborTncnContract: true,
        laborGrossAmount: newInstGross,
        laborTncnTaxAmount: Math.max(0, newInstGross - inputAmount),
        laborNetAmount: inputAmount,
        laborWorkItems: targetPo.laborWorkItems,
      }
    : null;

  const createdPr: PaymentRequest = {
    id: prId,
    requestNumber,
    projectId: project.id,
    poId: targetPo.id,
    poNumberDisplay: basis.poDisplay,
    installmentId: newInstallment.id,
    installmentLabel: label,
    installmentOrder: newInstOrder,
    isAdHocSplit: true,
    adHocReason: reason || undefined,
    projectTitleHeader: `${targetPo.workScope || 'Hạng mục công việc'} - ${project.name}`,
    basisType: basis.basisType,
    contractNumber: basis.contractNumber,
    contractDate: basis.contractDate,
    partnerName: targetPo.partnerName,
    contractTotalAmount: basis.contractTotalAmount,
    installmentPercent: newPercent,
    requestedAmount: inputAmount,
    actualPaymentAmount: inputAmount,
    ...(laborBreakdown ?? {}),
    note: reason || label,
    bankAccountNumber: targetPo.bankAccountNumber || '',
    beneficiaryName: targetPo.bankAccountHolder || targetPo.partnerName || '',
    bankName: targetPo.bankName || '',
    requestDate,
    status: 'DRAFT',
    technicalApproval: targetPo.pmApproval,
    postCompletionEditedFields: [],
    editHistory: [],
    createdById: actor.id,
    createdByName: actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...targetPo,
    installments: nextInstallments,
    updatedAt: nowIso,
  };

  const nextPosBeforeSync = preSynced.purchaseOrders.map((p) =>
    p.id === updatedPo.id ? updatedPo : p
  );
  const nextReqsBeforeSync = [...preSynced.paymentRequests, createdPr];

  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextReqsBeforeSync,
    nextPosBeforeSync
  );

  const finalSynced = syncPaymentRequestsWithPurchaseOrders(
    {
      ...project,
      purchaseOrders: nextPosBeforeSync.map((p) =>
        p.id === updatedPo.id ? { ...p, linkedKt02EntryId: kt02Sync.entryId } : p
      ),
      paymentRequests: nextReqsBeforeSync,
    },
    actor,
    nowIso
  );

  const finalPo =
    finalSynced.purchaseOrders.find((p) => p.id === updatedPo.id) ?? updatedPo;
  const finalPr =
    finalSynced.paymentRequests.find((r) => r.id === createdPr.id) ?? createdPr;

  const updatedProject: Project = {
    ...project,
    purchaseOrders: finalSynced.purchaseOrders,
    paymentRequests: finalSynced.paymentRequests,
    kt02Entries: kt02Sync.entries,
  };

  return {
    ok: true,
    project: updatedProject,
    purchaseOrder: finalPo,
    paymentRequest: finalPr,
    installment: newInstallment,
  };
}

