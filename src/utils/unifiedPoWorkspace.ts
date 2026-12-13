import {
  PaymentRequest,
  PoPartnerType,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import {
  buildDefaultPaymentRequestForInstallment,
} from './paymentRequests';
import {
  calculateLaborNetToGross,
  computePoFinancials,
  formatPoDisplayNumber,
  UpsertPurchaseOrderPayload,
} from './purchaseOrders';

export type UnifiedPoTabId = 'PO' | 'CONTRACT' | 'DNTT' | 'ADDENDUMS';

export function getPartnerTypeShortLabel(partnerType: PoPartnerType): string {
  switch (partnerType) {
    case 'LABOR':
      return 'Nhân công / Tổ thợ';
    case 'SUPPLIER':
      return 'Nhà cung cấp vật tư';
    case 'SUBCONTRACTOR':
    default:
      return 'Nhà thầu phụ';
  }
}

export interface UnifiedPoHeaderSummary {
  partnerTitle: string;
  categoryLabel: string;
  poCodeDisplay: string;
  amountSummary: string;
  isLabor: boolean;
  needsContract: boolean;
  contractLabel: string;
}

export function resolveUnifiedPoHeader(
  po: PurchaseOrder | null
): UnifiedPoHeaderSummary {
  if (!po) {
    return {
      partnerTitle: 'Hồ sơ PO mới',
      categoryLabel: 'Chưa chọn phân loại',
      poCodeDisplay: 'Đang khởi tạo mã PO...',
      amountSummary: '0 ₫',
      isLabor: false,
      needsContract: false,
      contractLabel: 'HĐTC',
    };
  }

  const fin = computePoFinancials(po);
  const isLabor = po.partnerType === 'LABOR';
  const partnerTitle = (po.partnerName || '').trim() || 'Chưa nhập tên đối tác';
  const categoryLabel = getPartnerTypeShortLabel(po.partnerType);
  const poCodeDisplay = po.poNumber
    ? formatPoDisplayNumber(po.poNumber, po.revision ?? 0)
    : 'Chưa cấp mã PO';

  let amountSummary =
    fin.approvedAddendumsCount > 0
      ? `Tổng HĐ (+${fin.approvedAddendumsCount} PL): ${formatVND(fin.combinedTotalAmount)}`
      : `Tổng giá trị PO: ${formatVND(fin.totalAmount)}`;
  if (isLabor) {
    const laborNet =
      typeof po.laborTotalNet === 'number' && po.laborTotalNet >= 0
        ? po.laborTotalNet
        : Math.round(fin.totalAmount * 0.9);
    const laborGross =
      typeof po.laborTotalGross === 'number' && po.laborTotalGross >= 0
        ? po.laborTotalGross
        : fin.totalAmount;
    amountSummary =
      fin.approvedAddendumsCount > 0
        ? `Tổng (+${fin.approvedAddendumsCount} PL): ${formatVND(fin.combinedTotalAmount)}`
        : `Net: ${formatVND(laborNet)} · Gross: ${formatVND(laborGross)}`;
  }

  return {
    partnerTitle,
    categoryLabel,
    poCodeDisplay,
    amountSummary,
    isLabor,
    needsContract: fin.needsContract,
    contractLabel: isLabor ? 'HĐGKTG' : 'HĐTC',
  };
}

/**
 * Xây dựng snapshot `PurchaseOrder` trực tiếp từ payload form đang nhập
 * để Thẻ ② Hợp đồng và Thẻ ③ Phiếu ĐNTT cập nhật tức thì theo từng thay đổi ở Thẻ ① PO.
 */
export function buildLivePurchaseOrderFromPayload(
  payload: UpsertPurchaseOrderPayload,
  existingPo: PurchaseOrder | null | undefined,
  project: Pick<Project, 'id' | 'code' | 'location'>,
  actor: Pick<UserAccount, 'id' | 'name'> & { role?: UserAccount['role'] }
): PurchaseOrder {
  const nowIso = new Date().toISOString();
  const isLabor = payload.partnerType === 'LABOR';
  const laborSummary =
    isLabor && payload.laborWorkItems && payload.laborWorkItems.length > 0
      ? calculateLaborNetToGross(payload.laborWorkItems)
      : null;

  const baseId = existingPo?.id || payload.id || 'po-live-draft';
  const revision = existingPo?.revision ?? 0;

  return {
    id: baseId,
    poNumber: payload.poNumber || existingPo?.poNumber || '',
    revision,
    poDate: payload.poDate || existingPo?.poDate || nowIso.slice(0, 10),
    partnerType: payload.partnerType,
    partnerCode: (payload.partnerCode || existingPo?.partnerCode || '').trim(),
    partnerName: payload.partnerName || '',
    partnerDob: isLabor ? payload.partnerDob : undefined,
    partnerAttention: payload.partnerAttention || '',
    partnerAddress: payload.partnerAddress || '',
    partnerEmail: payload.partnerEmail || '',
    partnerMobile: payload.partnerMobile || '',
    partnerTaxCode: payload.partnerTaxCode || '',
    partnerRepName: payload.partnerRepName || '',
    partnerRepTitle: payload.partnerRepTitle || '',
    partnerIdCard: payload.partnerIdCard || '',
    partnerIdCardDate: payload.partnerIdCardDate || '',
    partnerIdCardPlace: payload.partnerIdCardPlace || '',
    partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl || '',
    partnerIdCardBackUrl: payload.partnerIdCardBackUrl || '',
    refText: payload.refText || '',
    refAttachmentUrl: payload.refAttachmentUrl,
    refAttachmentName: payload.refAttachmentName,
    workScope: payload.workScope || '',
    laborWorkItems: laborSummary ? laborSummary.items : existingPo?.laborWorkItems,
    laborTotalNet: laborSummary
      ? laborSummary.totalNet
      : payload.laborTotalNet ?? existingPo?.laborTotalNet,
    laborTncnTax: laborSummary
      ? laborSummary.tncnTax
      : payload.laborTncnTax ?? existingPo?.laborTncnTax,
    laborTotalGross: laborSummary
      ? laborSummary.totalGross
      : payload.laborTotalGross ?? existingPo?.laborTotalGross,
    preTaxAmount: Number(payload.preTaxAmount) || 0,
    vatPercent: Number(payload.vatPercent) || 0,
    clientQuotedAmount: payload.clientQuotedAmount,
    contractNumber: payload.contractNumber || existingPo?.contractNumber || '',
    contractStatus: existingPo?.contractStatus ?? 'DRAFT',
    contractReviewStatus: existingPo?.contractReviewStatus,
    contractApprovedForPrint: existingPo?.contractApprovedForPrint,
    contractApprovedByName: existingPo?.contractApprovedByName,
    contractApprovedAt: existingPo?.contractApprovedAt,
    contractReturnedReason: existingPo?.contractReturnedReason,
    contractReturnedByName: existingPo?.contractReturnedByName,
    contractReturnedAt: existingPo?.contractReturnedAt,
    skipContract: payload.skipContract ?? existingPo?.skipContract,
    skipContractReason: existingPo?.skipContractReason,
    skipContractByName: existingPo?.skipContractByName,
    skipContractAt: existingPo?.skipContractAt,
    isIndependentPackage: payload.isIndependentPackage ?? existingPo?.isIndependentPackage,
    inlineAddendums: existingPo?.inlineAddendums,
    hdtcData: existingPo?.hdtcData,
    hdgktgData: existingPo?.hdgktgData,
    installments: payload.installments ?? existingPo?.installments ?? [],
    finalSettlementAmount: payload.finalSettlementAmount,
    finalSettlementNote: payload.finalSettlementNote ?? existingPo?.finalSettlementNote,
    bankAccountNumber: payload.bankAccountNumber || '',
    bankName: payload.bankName || '',
    bankAccountHolder: payload.bankAccountHolder || payload.partnerName || '',
    startDate: payload.startDate || '',
    endDate: payload.endDate || '',
    warrantyMode: payload.warrantyMode ?? 'NONE',
    warrantyRetentionPercent: Number(payload.warrantyRetentionPercent) || 0,
    warrantyMonths: Number(payload.warrantyMonths) || 0,
    termsNote: payload.termsNote || '',
    status: existingPo?.status ?? 'DRAFT',
    linkedContractorId: payload.linkedContractorId ?? existingPo?.linkedContractorId,
    linkedKt02EntryId: existingPo?.linkedKt02EntryId,
    isPaidFromAdvance: Boolean(payload.isPaidFromAdvance),
    linkedAdvanceId: payload.linkedAdvanceId,
    linkedFieldProposalId:
      payload.linkedFieldProposalId ?? existingPo?.linkedFieldProposalId,
    proposalOrigin: payload.proposalOrigin ?? existingPo?.proposalOrigin,
    proposalStatus: payload.proposalStatus ?? existingPo?.proposalStatus,
    proposalSubmittedById:
      payload.proposalSubmittedById ?? existingPo?.proposalSubmittedById,
    proposalSubmittedByName:
      payload.proposalSubmittedByName ?? existingPo?.proposalSubmittedByName,
    proposalSubmittedAt:
      payload.proposalSubmittedAt ?? existingPo?.proposalSubmittedAt,
    quotationFileUrl: payload.quotationFileUrl ?? existingPo?.quotationFileUrl,
    quotationFileName: payload.quotationFileName ?? existingPo?.quotationFileName,
    quotationItems: payload.quotationItems ?? existingPo?.quotationItems,
    missingFields: payload.missingFields ?? existingPo?.missingFields,
    supplementNote: payload.supplementNote ?? existingPo?.supplementNote,
    supplementRequestedBy:
      payload.supplementRequestedBy ?? existingPo?.supplementRequestedBy,
    supplementRequestedById:
      payload.supplementRequestedById ?? existingPo?.supplementRequestedById,
    supplementRequestedAt:
      payload.supplementRequestedAt ?? existingPo?.supplementRequestedAt,
    supplementResolvedAt:
      payload.supplementResolvedAt ?? existingPo?.supplementResolvedAt,
    supplementResolvedByName:
      payload.supplementResolvedByName ?? existingPo?.supplementResolvedByName,
    missingInfoRequest:
      payload.missingInfoRequest ?? existingPo?.missingInfoRequest,
    parentPoId: payload.parentPoId ?? existingPo?.parentPoId,
    isAddendum: payload.isAddendum ?? existingPo?.isAddendum,
    postCompletionEditedFields: existingPo?.postCompletionEditedFields ?? [],
    contractPostCompletionEditedFields:
      existingPo?.contractPostCompletionEditedFields ?? [],
    editHistory: existingPo?.editHistory ?? [],
    createdById: existingPo?.createdById ?? actor.id,
    createdByName: existingPo?.createdByName ?? actor.name,
    createdByRole: existingPo?.createdByRole ?? actor.role ?? 'PURCHASING',
    createdAt: existingPo?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Tạo bản xem trước `PaymentRequest` (ĐNTT) đồng bộ theo thời gian thực với `livePo`.
 * Nếu đã có phiếu ĐNTT lưu trong dự án, giữ nguyên metadata/trạng thái duyệt/đã chi
 * và đồng bộ số liệu sống khi phiếu chưa thanh toán (`status !== 'PAID'`).
 */
export function buildLivePaymentRequestForPo(
  project: Project,
  livePo: PurchaseOrder,
  existingRequests: PaymentRequest[],
  selectedInstallmentId?: string | null,
  actor?: Pick<UserAccount, 'id' | 'name'>
): PaymentRequest | null {
  if (livePo.isPaidFromAdvance) return null;
  const installments = livePo.installments ?? [];
  if (installments.length === 0) return null;

  let instIndex = 0;
  if (selectedInstallmentId) {
    const foundIdx = installments.findIndex((i) => i.id === selectedInstallmentId);
    if (foundIdx >= 0) instIndex = foundIdx;
  }
  const inst = installments[instIndex];
  const saved = existingRequests.find(
    (r) =>
      r.poId === livePo.id &&
      (r.installmentId === inst.id ||
        (inst.linkedPaymentRequestId && r.id === inst.linkedPaymentRequestId))
  );

  const fresh = buildDefaultPaymentRequestForInstallment(
    project,
    livePo,
    inst,
    instIndex,
    actor
  );

  if (!saved) return fresh;
  if (saved.status === 'PAID' || Boolean(saved.directorApproval)) return saved;

  return {
    ...saved,
    poNumberDisplay: fresh.poNumberDisplay,
    installmentLabel: fresh.installmentLabel,
    partnerName: fresh.partnerName || saved.partnerName,
    contractNumber: fresh.contractNumber || saved.contractNumber,
    contractDate: fresh.contractDate || saved.contractDate,
    contractTotalAmount: fresh.contractTotalAmount,
    installmentPercent: fresh.installmentPercent,
    requestedAmount: fresh.requestedAmount,
    actualPaymentAmount:
      saved.actualPaymentAmount &&
      saved.actualPaymentAmount !== saved.requestedAmount &&
      saved.status === 'COMPLETED'
        ? saved.actualPaymentAmount
        : fresh.requestedAmount,
    laborGrossAmount: fresh.laborGrossAmount,
    laborTncnTaxAmount: fresh.laborTncnTaxAmount,
    laborNetAmount: fresh.laborNetAmount,
    bankAccountNumber: fresh.bankAccountNumber || saved.bankAccountNumber,
    beneficiaryName: fresh.beneficiaryName || saved.beneficiaryName,
    bankName: fresh.bankName || saved.bankName,
    projectTitleHeader:
      saved.projectTitleHeader && saved.postCompletionEditedFields.includes('projectTitleHeader')
        ? saved.projectTitleHeader
        : fresh.projectTitleHeader,
    note: fresh.note || saved.note,
  };
}

export function buildPoPdfFilename(po: PurchaseOrder): string {
  const clean = (po.poDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  const safePartner = (po.partnerName || 'DoiTac')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .slice(0, 60);
  return `${yyyy}.${mm}.${dd}.PO.NK-${safePartner}`;
}
