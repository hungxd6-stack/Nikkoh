import {
  ContractBoqItem,
  ContractReviewStatus,
  HdgktgContractData,
  HdtcContractData,
  Kt02Category,
  Kt02Entry,
  Kt02Installment,
  Kt02WorkflowStatus,
  PaymentRequest,
  PoCategoryLabel,
  PoContractType,
  PoEditAuditLog,
  PoPartnerType,
  PoPaymentInstallment,
  PoWarrantyMode,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { numberToVietnameseWords } from './vietnameseNumberWords';

export const PO_CONTRACT_THRESHOLD_VND = 5_000_000;

export function needsFormalContract(totalAfterVat: number): boolean {
  return Math.round(totalAfterVat) > PO_CONTRACT_THRESHOLD_VND;
}

export function getContractTemplateType(partnerType: PoPartnerType): PoContractType {
  return partnerType === 'LABOR' ? 'HDGKTG' : 'HDTC';
}

export function getContractTemplateLabel(partnerType: PoPartnerType): string {
  return partnerType === 'LABOR'
    ? 'Hợp đồng Giao khoán trọn gói (HĐGKTG)'
    : 'Hợp đồng Thầu phụ / Cung cấp (HĐTC)';
}

export function getPartnerTypeLabel(partnerType: PoPartnerType): string {
  switch (partnerType) {
    case 'SUBCONTRACTOR':
      return 'Nhà thầu phụ';
    case 'SUPPLIER':
      return 'Nhà cung cấp (Vật tư)';
    case 'LABOR':
      return 'Nhân công';
  }
}

export function mapPartnerTypeToPoCategory(partnerType?: PoPartnerType | string): PoCategoryLabel {
  if (partnerType === 'SUPPLIER') return 'Nhà cung cấp';
  if (partnerType === 'LABOR') return 'Nhân công';
  return 'Nhà thầu phụ';
}

/**
 * Tên file PDF Hợp đồng chuẩn Nikkoh:
 * yyyy.mm.dd.[Loại hợp đồng].NK-[Tên nhà thầu]
 * VD: 2026.12.03.Thầu phụ.NK-Nội Thất SP
 */
export function buildContractPdfFilename(po: PurchaseOrder): string {
  const rawDate =
    po.hdtcData?.contractDate ||
    po.hdgktgData?.contractDate ||
    po.poDate ||
    new Date().toISOString().slice(0, 10);
  const cleanDate = rawDate.slice(0, 10);
  const [y, m, d] = cleanDate.split('-');
  const datePart =
    y && m && d ? `${y}.${m.padStart(2, '0')}.${d.padStart(2, '0')}` : cleanDate.replace(/-/g, '.');
  const typeLabel =
    po.partnerType === 'LABOR'
      ? 'Nhân công'
      : po.partnerType === 'SUPPLIER'
      ? 'Vật tư'
      : 'Thầu phụ';
  const cleanPartner = (po.partnerName || po.partnerCode || 'DoiTac')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${datePart}.${typeLabel}.NK-${cleanPartner || 'DoiTac'}`;
}

export function getEffectiveContractReviewStatus(po: PurchaseOrder): ContractReviewStatus {
  if (po.contractReviewStatus) return po.contractReviewStatus;
  if (po.contractApprovedForPrint) return 'APPROVED_FOR_PRINT';
  if (po.contractStatus === 'COMPLETED') return 'APPROVED_FOR_PRINT';
  return 'DRAFT';
}

export function getWarrantyModeLabel(mode: PoWarrantyMode, retentionPercent: number): string {
  switch (mode) {
    case 'NONE':
      return 'Không giữ lại bảo hành';
    case 'BANK_GUARANTEE':
      return 'Bảo lãnh ngân hàng';
    case 'RETENTION':
      return `Giữ lại ${retentionPercent}% giá trị hợp đồng`;
  }
}

export function sanitizeCodeToken(input: string, fallback = 'NCC'): string {
  const cleaned = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
  return cleaned.slice(0, 12) || fallback;
}

export function suggestPartnerCode(partnerName: string, partnerType: PoPartnerType): string {
  const words = partnerName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return partnerType === 'LABOR' ? 'NC' : 'NCC';
  }

  // Filter out common company prefixes
  const stopWords = new Set(['CONG', 'TY', 'CP', 'TNHH', 'CO', 'PHAN', 'TM', 'XD', 'SX', 'DV', 'ANH', 'CHI', 'ONG', 'BA', 'TO', 'THO']);
  const meaningful = words.filter((w) => !stopWords.has(w.toUpperCase()));
  const targetWords = meaningful.length > 0 ? meaningful : words;

  if (targetWords.length === 1) {
    return targetWords[0].toUpperCase().slice(0, 8);
  }
  const lastToken = targetWords[targetWords.length - 1].toUpperCase();
  if (lastToken.length >= 2 && lastToken.length <= 6 && partnerType !== 'LABOR') {
    return lastToken;
  }
  return targetWords
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 8);
}

/**
 * Định dạng Số PO thông minh Nikkoh:
 * [YYYY].[MM].[DD]. NK - [Mã dự án] - [Mã NCC/Nhân công] - [Số thứ tự 00, 01, 02...]
 */
export function suggestPoNumber(
  poDateIso: string,
  projectCode: string,
  partnerCode: string,
  existingPos: PurchaseOrder[] = [],
  seqOverride?: string
): string {
  const cleanDate = (poDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [y, m, d] = cleanDate.split('-');
  const datePart = y && m && d ? `${y}.${m}.${d}` : cleanDate.replace(/-/g, '.');
  const projToken = (projectCode || 'PRJ').trim().toUpperCase();
  const partnerToken = (partnerCode || 'NCC').trim().toUpperCase();
  const seq =
    seqOverride !== undefined && seqOverride.trim() !== ''
      ? seqOverride.trim().padStart(2, '0')
      : String(existingPos.length).padStart(2, '0');
  return `${datePart}. NK - ${projToken} - ${partnerToken} - ${seq}`;
}

export function suggestContractNumber(
  poDateIso: string,
  partnerType: PoPartnerType,
  partnerCode: string,
  seqIndex = 1
): string {
  const cleanDate = (poDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [y, m, d] = cleanDate.split('-');
  const yearPart = y || String(new Date().getFullYear());
  const ddmm = d && m ? `${d}${m}` : '0101';
  const partnerToken = (partnerCode || (partnerType === 'LABOR' ? 'NC' : 'NCC'))
    .trim()
    .toUpperCase();

  if (partnerType === 'LABOR') {
    const seq = String(Math.max(1, seqIndex)).padStart(2, '0');
    return `${seq}/HĐGKTG/NIKKOH - ${partnerToken}`;
  }
  return `${ddmm}/${yearPart}/HĐTC/NIKKOH - ${partnerToken}`;
}

export function formatPoDisplayNumber(poNumber: string, revision: number): string {
  if (!revision || revision <= 0) return poNumber;
  return `${poNumber} - Rev.${String(revision).padStart(2, '0')}`;
}

export interface ComputedPoInstallment extends PoPaymentInstallment {
  computedAmount: number;
  amountInWords: string;
}

export interface PoFinancialSummary {
  preTaxAmount: number;
  vatPercent: number;
  vatAmount: number;
  totalAmount: number;
  totalInWords: string;
  needsContract: boolean;
  contractTemplateType: PoContractType;
  installments: ComputedPoInstallment[];
  plannedInstallmentsTotal: number;
  paidTotal: number;
  paidInstallmentsCount: number;
  hasFinalSettlement: boolean;
  finalSettlementAmount?: number;
  warrantyRetentionAmount: number;
  finalSettlementRemainingPayable: number;
  finalSettlementRemainingInWords: string;
}

export function computePoFinancials(po: Pick<
  PurchaseOrder,
  | 'preTaxAmount'
  | 'vatPercent'
  | 'partnerType'
  | 'installments'
  | 'finalSettlementAmount'
  | 'warrantyMode'
  | 'warrantyRetentionPercent'
>): PoFinancialSummary {
  const preTaxAmount = Math.max(0, Math.round(Number(po.preTaxAmount) || 0));
  const vatPercent = Math.max(0, Math.min(50, Number(po.vatPercent) || 0));
  const vatAmount = Math.round((preTaxAmount * vatPercent) / 100);
  const totalAmount = preTaxAmount + vatAmount;
  const totalInWords = numberToVietnameseWords(totalAmount);

  const installments: ComputedPoInstallment[] = (po.installments ?? []).map((inst) => {
    const rawAmt = Math.round(Number(inst.amount) || 0);
    const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
    const computedAmount = rawAmt > 0 ? rawAmt : Math.round((totalAmount * pct) / 100);
    return {
      ...inst,
      amount: computedAmount,
      computedAmount,
      amountInWords: numberToVietnameseWords(computedAmount),
    };
  });

  const plannedInstallmentsTotal = installments.reduce(
    (s, i) => s + i.computedAmount,
    0
  );
  const paidInstallments = installments.filter((i) => i.isPaid);
  const paidTotal = paidInstallments.reduce((s, i) => s + i.computedAmount, 0);

  const hasFinalSettlement =
    typeof po.finalSettlementAmount === 'number' &&
    Number.isFinite(po.finalSettlementAmount) &&
    po.finalSettlementAmount >= 0;
  const finalSettlementAmount = hasFinalSettlement
    ? Math.round(po.finalSettlementAmount!)
    : undefined;

  const baseForWarranty = hasFinalSettlement ? finalSettlementAmount! : totalAmount;
  const retentionPct =
    po.warrantyMode === 'RETENTION'
      ? Math.max(0, Math.min(30, Number(po.warrantyRetentionPercent) || 0))
      : 0;
  const warrantyRetentionAmount =
    po.warrantyMode === 'RETENTION'
      ? Math.round((baseForWarranty * retentionPct) / 100)
      : 0;

  const finalSettlementRemainingPayable = Math.max(
    0,
    baseForWarranty - paidTotal - warrantyRetentionAmount
  );

  return {
    preTaxAmount,
    vatPercent,
    vatAmount,
    totalAmount,
    totalInWords,
    needsContract: needsFormalContract(totalAmount),
    contractTemplateType: getContractTemplateType(po.partnerType),
    installments,
    plannedInstallmentsTotal,
    paidTotal,
    paidInstallmentsCount: paidInstallments.length,
    hasFinalSettlement,
    finalSettlementAmount,
    warrantyRetentionAmount,
    finalSettlementRemainingPayable,
    finalSettlementRemainingInWords: numberToVietnameseWords(
      finalSettlementRemainingPayable
    ),
  };
}

export interface HdgktgLiquidationSummary {
  contractGross: number;
  acceptanceProposedGross: number;
  acceptanceApprovedGross: number;
  deductionAmount: number;
  taxableBase: number;
  tncnRate: number;
  tncnWithheld: number;
  netPayable: number;
  alreadyPaid: number;
  remainingPayable: number;
}

export function computeHdgktgLiquidation(
  po: PurchaseOrder,
  contractData?: HdgktgContractData
): HdgktgLiquidationSummary {
  const fin = computePoFinancials(po);
  const contractGross = fin.totalAmount;
  const acceptanceProposedGross =
    typeof contractData?.acceptanceProposedGross === 'number' &&
    contractData.acceptanceProposedGross > 0
      ? Math.round(contractData.acceptanceProposedGross)
      : fin.finalSettlementAmount ?? contractGross;
  const acceptanceApprovedGross =
    typeof contractData?.acceptanceApprovedGross === 'number' &&
    contractData.acceptanceApprovedGross > 0
      ? Math.round(contractData.acceptanceApprovedGross)
      : acceptanceProposedGross;
  const deductionAmount = Math.max(
    0,
    Math.round(contractData?.liquidationDeductionAmount ?? 0)
  );
  const tncnRate = Math.max(
    0,
    Math.min(50, Number(contractData?.liquidationTncnRate ?? 10))
  );
  const taxableBase = Math.max(0, acceptanceApprovedGross - deductionAmount);
  const tncnWithheld = Math.round((taxableBase * tncnRate) / 100);
  const netPayable = Math.max(0, taxableBase - tncnWithheld);
  const alreadyPaid = fin.paidTotal;
  const remainingPayable = netPayable - alreadyPaid;

  return {
    contractGross,
    acceptanceProposedGross,
    acceptanceApprovedGross,
    deductionAmount,
    taxableBase,
    tncnRate,
    tncnWithheld,
    netPayable,
    alreadyPaid,
    remainingPayable,
  };
}

export function createDefaultHdtcData(po: PurchaseOrder): HdtcContractData {
  const fin = computePoFinancials(po);
  const defaultItems: ContractBoqItem[] =
    po.hdtcData?.boqItems && po.hdtcData.boqItems.length > 0
      ? po.hdtcData.boqItems
      : [
          {
            id: `boq-${Date.now()}`,
            name: po.workScope || 'Hạng mục theo đơn đặt hàng',
            quantity: 1,
            unit: 'Gói',
            unitPrice: fin.totalAmount,
            amount: fin.totalAmount,
          },
        ];

  return {
    contractDate: po.hdtcData?.contractDate ?? po.poDate,
    projectLocationOverride: po.hdtcData?.projectLocationOverride ?? '',
    partyBPhoneSecondary: po.hdtcData?.partyBPhoneSecondary ?? '',
    partyBUsdAccount: po.hdtcData?.partyBUsdAccount ?? '',
    partyBSwiftCode: po.hdtcData?.partyBSwiftCode ?? '',
    partyBRepName:
      po.hdtcData?.partyBRepName ?? (po.partnerRepName || po.partnerAttention || ''),
    partyBRepTitle: po.hdtcData?.partyBRepTitle ?? (po.partnerRepTitle || 'Giám đốc'),
    delayPenaltyNote:
      po.hdtcData?.delayPenaltyNote ??
      'Tối đa là mười hai phần trăm (12%) của Giá trị Hợp đồng với mức phạt một phần trăm (1%) của Giá trị Hợp đồng cho mỗi ngày trì hoãn',
    advanceGuaranteeNote: po.hdtcData?.advanceGuaranteeNote ?? 'Không áp dụng',
    performanceGuaranteeNote: po.hdtcData?.performanceGuaranteeNote ?? 'Không áp dụng',
    warrantyGuaranteeNote: po.hdtcData?.warrantyGuaranteeNote ?? 'Không áp dụng',
    publicLiabilityInsuranceNote:
      po.hdtcData?.publicLiabilityInsuranceNote ?? 'Không áp dụng',
    boqItems: defaultItems,
  };
}

export function createDefaultHdgktgData(
  po: PurchaseOrder,
  projectLocation: string
): HdgktgContractData {
  const fin = computePoFinancials(po);
  const defaultItems: ContractBoqItem[] =
    po.hdgktgData?.boqItems && po.hdgktgData.boqItems.length > 0
      ? po.hdgktgData.boqItems
      : [
          {
            id: `gktg-boq-${Date.now()}`,
            name: po.workScope || 'Thực hiện công việc giao khoán trọn gói',
            quantity: 1,
            unit: 'Gói',
            unitPrice: fin.totalAmount,
            amount: fin.totalAmount,
            acceptanceCriteria: 'Đúng kỹ thuật, mỹ thuật, tiến độ theo yêu cầu Nikkoh',
            deadline: po.endDate,
            inspectionResult: 'Hoàn thành đúng yêu cầu',
            conclusion: 'ĐẠT',
          },
        ];

  const baseCode = po.partnerCode || 'B';
  return {
    contractDate: po.hdgktgData?.contractDate ?? po.poDate,
    powerOfAttorney: po.hdgktgData?.powerOfAttorney ?? '',
    partyBDob: po.hdgktgData?.partyBDob ?? '',
    partyBNationality: po.hdgktgData?.partyBNationality ?? 'Việt Nam',
    isResident: po.hdgktgData?.isResident ?? true,
    isNonBusinessIndividual: po.hdgktgData?.isNonBusinessIndividual ?? true,
    isGrossDefault: po.hdgktgData?.isGrossDefault ?? true,
    expenseReimbursedByReceipt: po.hdgktgData?.expenseReimbursedByReceipt ?? false,
    portfolioClauseOption: po.hdgktgData?.portfolioClauseOption ?? 'A',
    workLocation: po.hdgktgData?.workLocation ?? projectLocation,
    progressMilestones:
      po.hdgktgData?.progressMilestones && po.hdgktgData.progressMilestones.length > 0
        ? po.hdgktgData.progressMilestones
        : [
            {
              id: 'ms-1',
              milestone: 'Hoàn thành toàn bộ công việc',
              criteria: 'Hoàn thành các hạng mục theo phụ lục 01',
              deadline: po.endDate,
            },
          ],
    appendixNo: po.hdgktgData?.appendixNo ?? '01',
    appendixInputDocs:
      po.hdgktgData?.appendixInputDocs ??
      'Bản vẽ kỹ thuật, mặt bằng thi công và chỉ dẫn kỹ thuật của Bên A',
    appendixReimbursableExpense:
      po.hdgktgData?.appendixReimbursableExpense ?? 'Không',
    appendixAssetsProvided: po.hdgktgData?.appendixAssetsProvided ?? 'Không',
    appendixReturnDeadline: po.hdgktgData?.appendixReturnDeadline ?? 'Không',
    acceptanceNo: po.hdgktgData?.acceptanceNo ?? `01/BBNT/NIKKOH-${baseCode}`,
    acceptanceDate: po.hdgktgData?.acceptanceDate ?? po.endDate,
    acceptanceLocation: po.hdgktgData?.acceptanceLocation ?? projectLocation,
    acceptancePartyARep: po.hdgktgData?.acceptancePartyARep ?? 'NGUYỄN DUY HƯNG',
    acceptancePartyARepTitle: po.hdgktgData?.acceptancePartyARepTitle ?? 'Giám đốc',
    acceptanceDeliveredDocs:
      po.hdgktgData?.acceptanceDeliveredDocs ??
      'Kết quả công việc hoàn thành tại công trình theo Phụ lục 01',
    acceptanceConclusionType: po.hdgktgData?.acceptanceConclusionType ?? 'FULL',
    acceptanceProposedGross:
      po.hdgktgData?.acceptanceProposedGross ?? fin.totalAmount,
    acceptanceApprovedGross:
      po.hdgktgData?.acceptanceApprovedGross ?? fin.totalAmount,
    acceptanceFixRequired: po.hdgktgData?.acceptanceFixRequired ?? 'Không',
    acceptanceFixDeadline: po.hdgktgData?.acceptanceFixDeadline ?? 'Không',
    acceptancePaymentRecommendation:
      po.hdgktgData?.acceptancePaymentRecommendation ??
      'Thanh toán theo giá trị nghiệm thu tại Điều 4',
    liquidationNo: po.hdgktgData?.liquidationNo ?? `01/BBTL/NIKKOH-${baseCode}`,
    liquidationDate: po.hdgktgData?.liquidationDate ?? po.endDate,
    liquidationLocation: po.hdgktgData?.liquidationLocation ?? projectLocation,
    liquidationCompletionDate: po.hdgktgData?.liquidationCompletionDate ?? po.endDate,
    liquidationDeductionAmount: po.hdgktgData?.liquidationDeductionAmount ?? 0,
    liquidationDeductionNote: po.hdgktgData?.liquidationDeductionNote ?? 'Không',
    liquidationTncnRate: po.hdgktgData?.liquidationTncnRate ?? 10,
    liquidationPaymentDeadline: po.hdgktgData?.liquidationPaymentDeadline ?? po.endDate,
    liquidationOutstandingIssues:
      po.hdgktgData?.liquidationOutstandingIssues ?? 'KHÔNG CÓ',
    boqItems: defaultItems,
  };
}

export interface UpsertPurchaseOrderPayload {
  id?: string;
  poNumber: string;
  poDate: string;
  partnerType: PoPartnerType;
  partnerCode: string;
  partnerName: string;
  partnerAttention: string;
  partnerAddress: string;
  partnerEmail: string;
  partnerMobile: string;
  partnerTaxCode: string;
  partnerRepName?: string;
  partnerRepTitle?: string;
  partnerIdCard?: string;
  partnerIdCardDate?: string;
  partnerIdCardPlace?: string;
  partnerIdCardFrontUrl?: string;
  partnerIdCardBackUrl?: string;
  refText: string;
  refAttachmentUrl?: string;
  refAttachmentName?: string;
  workScope: string;
  preTaxAmount: number;
  vatPercent: number;
  clientQuotedAmount?: number;
  contractNumber: string;
  installments: PoPaymentInstallment[];
  finalSettlementAmount?: number;
  bankAccountNumber: string;
  bankName: string;
  bankAccountHolder: string;
  startDate: string;
  endDate: string;
  warrantyMode: PoWarrantyMode;
  warrantyRetentionPercent: number;
  warrantyMonths: number;
  termsNote?: string;
  linkedContractorId?: string;
  isPaidFromAdvance?: boolean;
  linkedAdvanceId?: string;
  linkedFieldProposalId?: string;
}

export interface PoMutationResult {
  ok: boolean;
  purchaseOrders?: PurchaseOrder[];
  purchaseOrder?: PurchaseOrder;
  error?: string;
  changedFields?: PoEditAuditLog[];
  bumpedRevision?: boolean;
}

function partnerDetailsChanged(
  existing: PurchaseOrder,
  payload: UpsertPurchaseOrderPayload
): boolean {
  return (
    existing.partnerType !== payload.partnerType ||
    existing.partnerCode.trim() !== payload.partnerCode.trim() ||
    existing.partnerName.trim() !== payload.partnerName.trim() ||
    existing.partnerAttention.trim() !== payload.partnerAttention.trim() ||
    existing.partnerAddress.trim() !== payload.partnerAddress.trim() ||
    existing.partnerEmail.trim() !== payload.partnerEmail.trim() ||
    existing.partnerMobile.trim() !== payload.partnerMobile.trim() ||
    existing.partnerTaxCode.trim() !== payload.partnerTaxCode.trim() ||
    (existing.partnerRepName ?? '').trim() !== (payload.partnerRepName ?? '').trim() ||
    (existing.partnerRepTitle ?? '').trim() !== (payload.partnerRepTitle ?? '').trim() ||
    (existing.partnerIdCard ?? '').trim() !== (payload.partnerIdCard ?? '').trim() ||
    (existing.partnerIdCardDate ?? '').trim() !== (payload.partnerIdCardDate ?? '').trim() ||
    (existing.partnerIdCardPlace ?? '').trim() !== (payload.partnerIdCardPlace ?? '').trim()
  );
}

/**
 * Tạo mới hoặc cập nhật PO:
 * - Số PO gốc giữ nguyên tuyệt đối (không đổi khi cập nhật đợt thanh toán / tạm ứng / quyết toán).
 * - CHỈ tăng `- Rev.01`, `- Rev.02`... khi phải sửa thông tin Đối tác / NCC.
 * - Các đợt đã thanh toán (`isPaid === true`) bị khóa, không được sửa/xóa.
 * - Nếu PO đã ở trạng thái `COMPLETED`, mọi trường bị sửa sẽ được đánh dấu highlight vàng & ghi audit log.
 */
export function upsertPurchaseOrder(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: UpsertPurchaseOrderPayload,
  nowIso = new Date().toISOString()
): PoMutationResult {
  if (!payload.partnerName.trim()) {
    return { ok: false, error: 'Vui lòng nhập Tên nhà cung cấp / Nhà thầu / Tổ trưởng nhân công.' };
  }
  if (!payload.workScope.trim()) {
    return { ok: false, error: 'Vui lòng nhập Phạm vi công việc / Nội dung đặt hàng.' };
  }
  if (payload.partnerType === 'LABOR' && !(payload.partnerIdCard ?? '').trim()) {
    return {
      ok: false,
      error: 'Đối tượng Nhân công bắt buộc nhập Số Căn cước công dân (CCCD) để lập HĐGKTG.',
    };
  }

  const preTax = Math.max(0, Math.round(Number(payload.preTaxAmount) || 0));
  if (preTax <= 0) {
    return { ok: false, error: 'Giá trị hợp đồng (trước thuế) phải lớn hơn 0 VNĐ.' };
  }
  const vatPct = Math.max(0, Math.min(50, Number(payload.vatPercent) || 0));
  const totalAmount = preTax + Math.round((preTax * vatPct) / 100);

  const normalizedInstallments: PoPaymentInstallment[] = (payload.installments ?? []).map(
    (inst, idx) => {
      const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
      const rawAmt = Math.round(Number(inst.amount) || 0);
      const amt = rawAmt > 0 ? rawAmt : Math.round((totalAmount * pct) / 100);
      return {
        ...inst,
        id: inst.id || `po-inst-${Date.now()}-${idx + 1}`,
        label: inst.label.trim() || `Đợt ${idx + 1}`,
        percent: pct,
        amount: amt,
        dueCondition: inst.dueCondition.trim(),
      };
    }
  );

  if (!payload.id) {
    const cleanCode =
      payload.partnerCode.trim().toUpperCase() ||
      suggestPartnerCode(payload.partnerName, payload.partnerType);
    const created: PurchaseOrder = {
      id: `po-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      poNumber: payload.poNumber.trim(),
      revision: 0,
      poDate: payload.poDate || nowIso.slice(0, 10),
      partnerType: payload.partnerType,
      partnerCode: cleanCode,
      partnerName: payload.partnerName.trim(),
      partnerAttention: payload.partnerAttention.trim(),
      partnerAddress: payload.partnerAddress.trim(),
      partnerEmail: payload.partnerEmail.trim(),
      partnerMobile: payload.partnerMobile.trim(),
      partnerTaxCode: payload.partnerTaxCode.trim(),
      partnerRepName: payload.partnerRepName?.trim(),
      partnerRepTitle: payload.partnerRepTitle?.trim(),
      partnerIdCard: payload.partnerIdCard?.trim(),
      partnerIdCardDate: payload.partnerIdCardDate?.trim(),
      partnerIdCardPlace: payload.partnerIdCardPlace?.trim(),
      partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl,
      partnerIdCardBackUrl: payload.partnerIdCardBackUrl,
      refText: payload.refText.trim(),
      refAttachmentUrl: payload.refAttachmentUrl,
      refAttachmentName: payload.refAttachmentName,
      workScope: payload.workScope.trim(),
      preTaxAmount: preTax,
      vatPercent: vatPct,
      clientQuotedAmount:
        typeof payload.clientQuotedAmount === 'number' && payload.clientQuotedAmount > 0
          ? Math.round(payload.clientQuotedAmount)
          : undefined,
      contractNumber:
        payload.contractNumber.trim() ||
        (needsFormalContract(totalAmount)
          ? suggestContractNumber(payload.poDate, payload.partnerType, cleanCode, existingPos.length + 1)
          : ''),
      installments: normalizedInstallments,
      finalSettlementAmount:
        typeof payload.finalSettlementAmount === 'number' && payload.finalSettlementAmount >= 0
          ? Math.round(payload.finalSettlementAmount)
          : undefined,
      bankAccountNumber: payload.bankAccountNumber.trim(),
      bankName: payload.bankName.trim(),
      bankAccountHolder: payload.bankAccountHolder.trim(),
      startDate: payload.startDate,
      endDate: payload.endDate,
      warrantyMode: payload.warrantyMode,
      warrantyRetentionPercent:
        payload.warrantyMode === 'RETENTION'
          ? Math.max(0, Math.min(30, Number(payload.warrantyRetentionPercent) || 5))
          : 0,
      warrantyMonths: Math.max(0, Math.round(Number(payload.warrantyMonths) || 12)),
      termsNote: payload.termsNote?.trim(),
      status: 'DRAFT',
      postCompletionEditedFields: [],
      contractStatus: 'DRAFT',
      contractPostCompletionEditedFields: [],
      contractReviewStatus: 'DRAFT',
      contractApprovedForPrint: false,
      poCategory: mapPartnerTypeToPoCategory(payload.partnerType),
      purchasingSentAt: nowIso,
      paymentStages: normalizedInstallments,
      editHistory: [],
      linkedContractorId: payload.linkedContractorId,
      isPaidFromAdvance: Boolean(payload.isPaidFromAdvance),
      linkedAdvanceId: payload.isPaidFromAdvance ? payload.linkedAdvanceId : undefined,
      linkedFieldProposalId: payload.linkedFieldProposalId,
      createdById: actor.id,
      createdByName: actor.name,
      createdByRole: actor.role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    return {
      ok: true,
      purchaseOrder: created,
      purchaseOrders: [created, ...existingPos],
      changedFields: [],
      bumpedRevision: false,
    };
  }

  const existing = existingPos.find((p) => p.id === payload.id);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần cập nhật.' };
  }

  // Enforce lock on paid installments
  const mergedInstallments: PoPaymentInstallment[] = [];
  for (const oldInst of existing.installments) {
    if (oldInst.isPaid) {
      mergedInstallments.push(oldInst);
    }
  }
  const paidIds = new Set(
    existing.installments.filter((i) => i.isPaid).map((i) => i.id)
  );
  for (const nextInst of normalizedInstallments) {
    if (!paidIds.has(nextInst.id)) {
      mergedInstallments.push(nextInst);
    }
  }

  const isPartnerModified = partnerDetailsChanged(existing, payload);
  const nextRevision = isPartnerModified ? existing.revision + 1 : existing.revision;

  const changedFields: PoEditAuditLog[] = [];
  const editedFieldKeys = new Set<string>(
    existing.status === 'COMPLETED' ? existing.postCompletionEditedFields : []
  );

  const checkDiff = (
    fieldKey: string,
    fieldLabel: string,
    oldVal: string,
    newVal: string
  ) => {
    if (oldVal !== newVal) {
      if (existing.status === 'COMPLETED' || isPartnerModified) {
        changedFields.push({
          id: `po-log-${Date.now()}-${changedFields.length}`,
          target: 'PO',
          fieldKey,
          fieldLabel,
          oldValue: oldVal || '(Trống)',
          newValue: newVal || '(Trống)',
          editedBy: actor.name,
          editedAt: nowIso,
          revisionNo: nextRevision,
        });
      }
      if (existing.status === 'COMPLETED') {
        editedFieldKeys.add(fieldKey);
      }
    }
  };

  checkDiff('poDate', 'Ngày lập PO', existing.poDate, payload.poDate);
  checkDiff(
    'partnerType',
    'Phân loại đối tác',
    getPartnerTypeLabel(existing.partnerType),
    getPartnerTypeLabel(payload.partnerType)
  );
  checkDiff('partnerCode', 'Mã đối tác/NCC', existing.partnerCode, payload.partnerCode.trim().toUpperCase());
  checkDiff('partnerName', 'Tên đối tác/NCC', existing.partnerName, payload.partnerName.trim());
  checkDiff('partnerAttention', 'Người liên hệ', existing.partnerAttention, payload.partnerAttention.trim());
  checkDiff('partnerAddress', 'Địa chỉ đối tác', existing.partnerAddress, payload.partnerAddress.trim());
  checkDiff('partnerEmail', 'Email đối tác', existing.partnerEmail, payload.partnerEmail.trim());
  checkDiff('partnerMobile', 'SĐT đối tác', existing.partnerMobile, payload.partnerMobile.trim());
  checkDiff('partnerTaxCode', 'MST / ĐKDN', existing.partnerTaxCode, payload.partnerTaxCode.trim());
  checkDiff('partnerIdCard', 'Số CCCD', existing.partnerIdCard ?? '', (payload.partnerIdCard ?? '').trim());
  checkDiff('workScope', 'Phạm vi công việc', existing.workScope, payload.workScope.trim());
  checkDiff('preTaxAmount', 'Giá trị trước thuế', formatVND(existing.preTaxAmount), formatVND(preTax));
  checkDiff('vatPercent', 'VAT (%)', `${existing.vatPercent}%`, `${vatPct}%`);
  checkDiff('contractNumber', 'Số hợp đồng', existing.contractNumber, payload.contractNumber.trim());
  checkDiff(
    'finalSettlementAmount',
    'Giá trị quyết toán cuối cùng',
    typeof existing.finalSettlementAmount === 'number'
      ? formatVND(existing.finalSettlementAmount)
      : 'Chưa quyết toán',
    typeof payload.finalSettlementAmount === 'number'
      ? formatVND(payload.finalSettlementAmount)
      : 'Chưa quyết toán'
  );
  checkDiff('bankAccountNumber', 'Số TK ngân hàng', existing.bankAccountNumber, payload.bankAccountNumber.trim());
  checkDiff('bankName', 'Ngân hàng', existing.bankName, payload.bankName.trim());
  checkDiff('bankAccountHolder', 'Chủ TK ngân hàng', existing.bankAccountHolder, payload.bankAccountHolder.trim());
  checkDiff('startDate', 'Ngày bắt đầu', existing.startDate, payload.startDate);
  checkDiff('endDate', 'Ngày kết thúc', existing.endDate, payload.endDate);
  checkDiff(
    'warrantyMode',
    'Giữ lại bảo hành',
    getWarrantyModeLabel(existing.warrantyMode, existing.warrantyRetentionPercent),
    getWarrantyModeLabel(
      payload.warrantyMode,
      payload.warrantyMode === 'RETENTION' ? payload.warrantyRetentionPercent : 0
    )
  );
  checkDiff('warrantyMonths', 'Thời hạn bảo hành', `${existing.warrantyMonths} tháng`, `${payload.warrantyMonths} tháng`);

  const oldInstSignature = existing.installments
    .map((i) => `${i.label}:${i.percent}%:${i.amount}`)
    .join('; ');
  const newInstSignature = mergedInstallments
    .map((i) => `${i.label}:${i.percent}%:${i.amount}`)
    .join('; ');
  checkDiff('installments', 'Các đợt thanh toán', oldInstSignature, newInstSignature);

  const cleanCode =
    payload.partnerCode.trim().toUpperCase() || existing.partnerCode;

  // Sync PO changes into linked contract review highlights while preserving custom edits in hdtcData / hdgktgData
  const syncedContractEditedKeys = new Set<string>(
    existing.contractPostCompletionEditedFields ?? []
  );
  const poChangedForContract =
    isPartnerModified ||
    existing.workScope !== payload.workScope.trim() ||
    existing.preTaxAmount !== preTax ||
    existing.vatPercent !== vatPct ||
    existing.bankAccountNumber !== payload.bankAccountNumber.trim() ||
    existing.bankName !== payload.bankName.trim() ||
    existing.bankAccountHolder !== payload.bankAccountHolder.trim() ||
    existing.startDate !== payload.startDate ||
    existing.endDate !== payload.endDate ||
    oldInstSignature !== newInstSignature;

  if (poChangedForContract) {
    for (const k of editedFieldKeys) syncedContractEditedKeys.add(k);
    if (existing.partnerName !== payload.partnerName.trim()) syncedContractEditedKeys.add('partnerName');
    if (existing.partnerAddress !== payload.partnerAddress.trim()) syncedContractEditedKeys.add('partnerAddress');
    if (existing.partnerMobile !== payload.partnerMobile.trim()) syncedContractEditedKeys.add('partnerMobile');
    if (existing.partnerTaxCode !== payload.partnerTaxCode.trim()) syncedContractEditedKeys.add('partnerTaxCode');
    if (existing.workScope !== payload.workScope.trim()) syncedContractEditedKeys.add('workScope');
    if (existing.preTaxAmount !== preTax || existing.vatPercent !== vatPct) {
      syncedContractEditedKeys.add('preTaxAmount');
      syncedContractEditedKeys.add('vatPercent');
    }
    if (
      existing.bankAccountNumber !== payload.bankAccountNumber.trim() ||
      existing.bankName !== payload.bankName.trim() ||
      existing.bankAccountHolder !== payload.bankAccountHolder.trim()
    ) {
      syncedContractEditedKeys.add('bankAccountNumber');
      syncedContractEditedKeys.add('bankName');
      syncedContractEditedKeys.add('bankAccountHolder');
    }
    if (oldInstSignature !== newInstSignature) syncedContractEditedKeys.add('installments');
  }

  // Update default single-row BOQ ONLY when it still matches the auto-generated default, preserving all custom text edits
  const preservedHdtcData: HdtcContractData | undefined = existing.hdtcData
    ? {
        ...existing.hdtcData,
        boqItems:
          existing.hdtcData.boqItems.length === 1 &&
          existing.hdtcData.boqItems[0].id === 'boq-1' &&
          existing.hdtcData.boqItems[0].name === existing.workScope &&
          existing.hdtcData.boqItems[0].amount === existing.preTaxAmount
            ? [
                {
                  ...existing.hdtcData.boqItems[0],
                  name: payload.workScope.trim() || existing.hdtcData.boqItems[0].name,
                  unitPrice: preTax,
                  amount: preTax,
                },
              ]
            : existing.hdtcData.boqItems,
      }
    : undefined;

  const preservedHdgktgData: HdgktgContractData | undefined = existing.hdgktgData
    ? {
        ...existing.hdgktgData,
        boqItems:
          existing.hdgktgData.boqItems.length === 1 &&
          existing.hdgktgData.boqItems[0].id === 'boq-1' &&
          existing.hdgktgData.boqItems[0].name === existing.workScope &&
          existing.hdgktgData.boqItems[0].amount === existing.preTaxAmount
            ? [
                {
                  ...existing.hdgktgData.boqItems[0],
                  name: payload.workScope.trim() || existing.hdgktgData.boqItems[0].name,
                  unitPrice: preTax,
                  amount: preTax,
                },
              ]
            : existing.hdgktgData.boqItems,
      }
    : undefined;

  const updated: PurchaseOrder = {
    ...existing,
    // PO Number MUST NEVER CHANGE when updating an existing PO
    poNumber: existing.poNumber,
    revision: nextRevision,
    poDate: payload.poDate || existing.poDate,
    partnerType: payload.partnerType,
    poCategory: mapPartnerTypeToPoCategory(payload.partnerType),
    partnerCode: cleanCode,
    partnerName: payload.partnerName.trim(),
    partnerAttention: payload.partnerAttention.trim(),
    partnerAddress: payload.partnerAddress.trim(),
    partnerEmail: payload.partnerEmail.trim(),
    partnerMobile: payload.partnerMobile.trim(),
    partnerTaxCode: payload.partnerTaxCode.trim(),
    partnerRepName: payload.partnerRepName?.trim(),
    partnerRepTitle: payload.partnerRepTitle?.trim(),
    partnerIdCard: payload.partnerIdCard?.trim(),
    partnerIdCardDate: payload.partnerIdCardDate?.trim(),
    partnerIdCardPlace: payload.partnerIdCardPlace?.trim(),
    partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl ?? existing.partnerIdCardFrontUrl,
    partnerIdCardBackUrl: payload.partnerIdCardBackUrl ?? existing.partnerIdCardBackUrl,
    refText: payload.refText.trim(),
    refAttachmentUrl: payload.refAttachmentUrl ?? existing.refAttachmentUrl,
    refAttachmentName: payload.refAttachmentName ?? existing.refAttachmentName,
    workScope: payload.workScope.trim(),
    preTaxAmount: preTax,
    vatPercent: vatPct,
    clientQuotedAmount:
      typeof payload.clientQuotedAmount === 'number'
        ? payload.clientQuotedAmount > 0
          ? Math.round(payload.clientQuotedAmount)
          : undefined
        : existing.clientQuotedAmount,
    contractNumber:
      payload.contractNumber.trim() ||
      (needsFormalContract(totalAmount)
        ? existing.contractNumber ||
          suggestContractNumber(payload.poDate, payload.partnerType, cleanCode, 1)
        : ''),
    installments: mergedInstallments,
    paymentStages: mergedInstallments,
    finalSettlementAmount:
      typeof payload.finalSettlementAmount === 'number' && payload.finalSettlementAmount >= 0
        ? Math.round(payload.finalSettlementAmount)
        : undefined,
    bankAccountNumber: payload.bankAccountNumber.trim(),
    bankName: payload.bankName.trim(),
    bankAccountHolder: payload.bankAccountHolder.trim(),
    startDate: payload.startDate,
    endDate: payload.endDate,
    warrantyMode: payload.warrantyMode,
    warrantyRetentionPercent:
      payload.warrantyMode === 'RETENTION'
        ? Math.max(0, Math.min(30, Number(payload.warrantyRetentionPercent) || 5))
        : 0,
    warrantyMonths: Math.max(0, Math.round(Number(payload.warrantyMonths) || 12)),
    termsNote: payload.termsNote?.trim(),
    isPaidFromAdvance:
      payload.isPaidFromAdvance !== undefined
        ? Boolean(payload.isPaidFromAdvance)
        : existing.isPaidFromAdvance,
    linkedAdvanceId:
      payload.isPaidFromAdvance !== undefined
        ? payload.isPaidFromAdvance
          ? payload.linkedAdvanceId
          : undefined
        : existing.linkedAdvanceId,
    linkedFieldProposalId:
      payload.linkedFieldProposalId ?? existing.linkedFieldProposalId,
    purchasingSentAt: existing.purchasingSentAt || existing.createdAt || nowIso,
    hdtcData: preservedHdtcData,
    hdgktgData: preservedHdgktgData,
    contractPostCompletionEditedFields: Array.from(syncedContractEditedKeys),
    contractApprovedForPrint: poChangedForContract ? false : existing.contractApprovedForPrint,
    contractReviewStatus: poChangedForContract
      ? existing.contractReviewStatus === 'APPROVED_FOR_PRINT'
        ? 'DRAFT'
        : existing.contractReviewStatus || 'DRAFT'
      : existing.contractReviewStatus,
    postCompletionEditedFields: Array.from(editedFieldKeys),
    editHistory: [...changedFields, ...existing.editHistory],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === updated.id ? updated : p)),
    changedFields,
    bumpedRevision: isPartnerModified,
  };
}

export function completePurchaseOrder(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  nowIso = new Date().toISOString()
): PoMutationResult {
  const target = existingPos.find((p) => p.id === poId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy PO.' };
  }
  const updated: PurchaseOrder = {
    ...target,
    status: 'COMPLETED',
    completedAt: nowIso,
    completedById: actor.id,
    completedByName: actor.name,
    postCompletionEditedFields: [],
    updatedAt: nowIso,
  };
  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
  };
}

export function markPoInstallmentPaid(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  installmentId: string,
  paidDate: string,
  voucherNumber = '',
  nowIso = new Date().toISOString()
): PoMutationResult {
  const target = existingPos.find((p) => p.id === poId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy PO.' };
  }
  const inst = target.installments.find((i) => i.id === installmentId);
  if (!inst) {
    return { ok: false, error: 'Không tìm thấy đợt thanh toán.' };
  }
  const updated: PurchaseOrder = {
    ...target,
    installments: target.installments.map((i) =>
      i.id === installmentId
        ? {
            ...i,
            isPaid: true,
            paidDate: paidDate || nowIso.slice(0, 10),
            voucherNumber: voucherNumber.trim(),
            paidByName: actor.name,
          }
        : i
    ),
    updatedAt: nowIso,
  };
  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
  };
}

export function updateLinkedContract(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  updates: {
    contractNumber?: string;
    hdtcData?: HdtcContractData;
    hdgktgData?: HdgktgContractData;
  },
  nowIso = new Date().toISOString()
): PoMutationResult {
  const existing = existingPos.find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy PO liên kết.' };
  }

  const changedFields: PoEditAuditLog[] = [];
  const editedKeys = new Set<string>(
    existing.contractStatus === 'COMPLETED'
      ? existing.contractPostCompletionEditedFields
      : []
  );

  const track = (key: string, label: string, oldVal: string, newVal: string) => {
    if (oldVal !== newVal) {
      editedKeys.add(key);
      if (
        existing.contractStatus === 'COMPLETED' ||
        existing.contractReviewStatus === 'PENDING_ACCOUNTANT' ||
        existing.contractReviewStatus === 'APPROVED_FOR_PRINT'
      ) {
        changedFields.push({
          id: `ctr-log-${Date.now()}-${changedFields.length}`,
          target: 'CONTRACT',
          fieldKey: key,
          fieldLabel: label,
          oldValue: oldVal || '(Trống)',
          newValue: newVal || '(Trống)',
          editedBy: actor.name,
          editedAt: nowIso,
          revisionNo: existing.revision,
        });
      }
    }
  };

  if (updates.contractNumber !== undefined) {
    track(
      'contractNumber',
      'Số hợp đồng',
      existing.contractNumber,
      updates.contractNumber.trim()
    );
  }

  if (updates.hdtcData) {
    const prev = existing.hdtcData;
    const next = updates.hdtcData;
    track('contractDate', 'Ngày ký HĐTC', prev?.contractDate ?? '', next.contractDate ?? '');
    track('partyBRepName', 'Đại diện Bên B', prev?.partyBRepName ?? '', next.partyBRepName ?? '');
    track('partyBRepTitle', 'Chức vụ đại diện Bên B', prev?.partyBRepTitle ?? '', next.partyBRepTitle ?? '');
    track('boqItems', 'Bảng kê khối lượng HĐTC', JSON.stringify(prev?.boqItems ?? []), JSON.stringify(next.boqItems));
  }

  if (updates.hdgktgData) {
    const prev = existing.hdgktgData;
    const next = updates.hdgktgData;
    track('contractDate', 'Ngày ký HĐGKTG', prev?.contractDate ?? '', next.contractDate ?? '');
    track('portfolioClauseOption', 'Phương án Portfolio (Điều 8.5)', prev?.portfolioClauseOption ?? 'A', next.portfolioClauseOption ?? 'A');
    track('acceptanceApprovedGross', 'Giá trị nghiệm thu (gross)', String(prev?.acceptanceApprovedGross ?? ''), String(next.acceptanceApprovedGross ?? ''));
    track('liquidationDeductionAmount', 'Giảm trừ/phạt thanh lý', String(prev?.liquidationDeductionAmount ?? 0), String(next.liquidationDeductionAmount ?? 0));
    track('liquidationTncnRate', 'Thuế TNCN khấu trừ (%)', String(prev?.liquidationTncnRate ?? 10), String(next.liquidationTncnRate ?? 10));
    track('boqItems', 'Phụ lục 01 / Bảng kê HĐGKTG', JSON.stringify(prev?.boqItems ?? []), JSON.stringify(next.boqItems));
  }

  const hasAnyEdit = editedKeys.size > (existing.contractPostCompletionEditedFields?.length ?? 0) || changedFields.length > 0;

  const updated: PurchaseOrder = {
    ...existing,
    contractNumber:
      updates.contractNumber !== undefined
        ? updates.contractNumber.trim()
        : existing.contractNumber,
    hdtcData: updates.hdtcData ?? existing.hdtcData,
    hdgktgData: updates.hdgktgData ?? existing.hdgktgData,
    contractPostCompletionEditedFields: Array.from(editedKeys),
    contractApprovedForPrint: hasAnyEdit ? false : existing.contractApprovedForPrint,
    contractReviewStatus:
      hasAnyEdit && existing.contractReviewStatus === 'APPROVED_FOR_PRINT'
        ? 'DRAFT'
        : existing.contractReviewStatus,
    editHistory: [...changedFields, ...existing.editHistory],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
    changedFields,
  };
}

/**
 * Bước 1 (Purchasing): Gửi Hợp đồng sang Kế toán kiểm tra & xác nhận cho phép in PDF.
 * Giữ nguyên toàn bộ dấu tô vàng (#FEF08A) để Kế toán đối chiếu thông tin mới.
 */
export function submitLinkedContractToAccountant(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  nowIso = new Date().toISOString()
): PoMutationResult {
  const existing = existingPos.find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy PO liên kết.' };
  }
  const updated: PurchaseOrder = {
    ...existing,
    contractStatus: 'COMPLETED',
    contractReviewStatus: 'PENDING_ACCOUNTANT',
    contractSubmittedToAccountantAt: nowIso,
    contractSubmittedByName: actor.name,
    contractCompletedAt: existing.contractCompletedAt || nowIso,
    contractCompletedByName: existing.contractCompletedByName || actor.name,
    contractApprovedForPrint: false,
    contractReturnedReason: undefined,
    accountantSentAt: existing.accountantSentAt || nowIso,
    updatedAt: nowIso,
  };
  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
  };
}

/**
 * Bước 2A (Kế toán): Xác nhận duyệt Hợp đồng — mở khóa nút Xuất file PDF sạch cho Purchasing.
 */
export function accountantApproveContractForPrint(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  nowIso = new Date().toISOString()
): PoMutationResult {
  const existing = existingPos.find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy PO liên kết.' };
  }
  const updated: PurchaseOrder = {
    ...existing,
    contractStatus: 'COMPLETED',
    contractReviewStatus: 'APPROVED_FOR_PRINT',
    contractApprovedForPrint: true,
    contractApprovedById: actor.id,
    contractApprovedByName: actor.name,
    contractApprovedAt: nowIso,
    contractCompletedAt: existing.contractCompletedAt || nowIso,
    contractCompletedByName: existing.contractCompletedByName || actor.name,
    contractReturnedReason: undefined,
    contractPostCompletionEditedFields: [],
    updatedAt: nowIso,
  };
  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
  };
}

/**
 * Bước 2B (Kế toán): Trả lại Hợp đồng cho Purchasing chỉnh sửa kèm lý do cụ thể.
 */
export function accountantReturnContractToPurchasing(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  reason: string,
  nowIso = new Date().toISOString()
): PoMutationResult {
  const existing = existingPos.find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy PO liên kết.' };
  }
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    return { ok: false, error: 'Vui lòng nhập lý do trả lại để Purchasing chỉnh sửa.' };
  }
  const returnLog: PoEditAuditLog = {
    id: `ctr-ret-${Date.now()}`,
    target: 'CONTRACT',
    fieldKey: 'contractReviewStatus',
    fieldLabel: 'Kế toán trả lại Hợp đồng',
    oldValue: 'Chờ Kế toán kiểm tra',
    newValue: trimmedReason,
    editedBy: actor.name,
    editedAt: nowIso,
    revisionNo: existing.revision,
  };
  const updated: PurchaseOrder = {
    ...existing,
    contractStatus: 'DRAFT',
    contractReviewStatus: 'RETURNED_TO_PURCHASING',
    contractApprovedForPrint: false,
    contractReturnedReason: trimmedReason,
    contractReturnedByName: actor.name,
    contractReturnedAt: nowIso,
    editHistory: [returnLog, ...existing.editHistory],
    updatedAt: nowIso,
  };
  return {
    ok: true,
    purchaseOrder: updated,
    purchaseOrders: existingPos.map((p) => (p.id === poId ? updated : p)),
  };
}

export function completeLinkedContract(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  nowIso = new Date().toISOString()
): PoMutationResult {
  // Backward-compatible alias that submits linked contract to Accountant for print review
  return submitLinkedContractToAccountant(existingPos, actor, poId, nowIso);
}

export function mapPoPartnerTypeToKt02Category(partnerType: PoPartnerType): Kt02Category {
  switch (partnerType) {
    case 'SUBCONTRACTOR':
      return 'Nhà thầu phụ';
    case 'SUPPLIER':
      return 'Vật tư - Thiết bị đặt mua';
    case 'LABOR':
      return 'Tổ thợ - Nhân công';
  }
}

/**
 * Đồng bộ PO sang Form KT-02 mà không tạo dòng trùng lặp:
 * - Nếu PO gắn với Nhà thầu dự kiến (`linkedContractorId`), cập nhật thẳng dòng KT-02 của nhà thầu đó.
 * - Nếu chưa có dòng KT-02, tạo mới 1 dòng duy nhất gắn `purchaseOrderId`.
 * - Các đợt đã thanh toán trên PO tự động phản ánh vào KT-02.
 */
export function syncPurchaseOrderToKt02(
  po: PurchaseOrder,
  existingEntries: Kt02Entry[] = [],
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  nowIso = new Date().toISOString(),
  paymentRequests: PaymentRequest[] = []
): { entries: Kt02Entry[]; entryId: string } {
  // Trường hợp A: PO đã thanh toán bằng nguồn Tạm ứng công trường -> KHÔNG tạo dòng công nợ KT-02 trùng lặp
  if (po.isPaidFromAdvance) {
    return {
      entryId: '',
      entries: existingEntries.filter((e) => e.purchaseOrderId !== po.id),
    };
  }

  const fin = computePoFinancials(po);
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const category = mapPoPartnerTypeToKt02Category(po.partnerType);

  const linkedReqs = paymentRequests.filter((r) => r.poId === po.id);
  const hasCompletedDntt = linkedReqs.some((r) => r.status === 'COMPLETED');
  const hasPaidDntt = linkedReqs.some((r) => r.status === 'PAID');

  const existingIdx = existingEntries.findIndex(
    (e) =>
      e.recordState !== 'DELETED' &&
      e.recordState !== 'TRANSFERRED_OUT' &&
      (e.purchaseOrderId === po.id ||
        (po.linkedKt02EntryId && e.id === po.linkedKt02EntryId) ||
        (po.linkedContractorId && e.contractorId === po.linkedContractorId))
  );

  const paidPoInstallments: Kt02Installment[] = fin.installments
    .filter((i) => i.isPaid)
    .map((i) => ({
      id: `kt02-po-${i.id}`,
      label: `${i.label} (${poDisplay})`,
      amount: i.computedAmount,
      date: i.paidDate || po.poDate,
      note: i.voucherNumber ? `UNC/CT: ${i.voucherNumber}` : i.dueCondition,
      approved: true,
      approvedBy: i.paidByName || actor.name,
      approvedAt: nowIso,
    }));

  const deriveSequentialStatus = (existingInstallmentsCount = 0): Kt02WorkflowStatus => {
    if (fin.hasFinalSettlement) return 'Đã quyết toán';
    if (hasCompletedDntt) return 'Chờ Kế toán xử lý (Đã đủ PO & ĐNTT)';
    if (paidPoInstallments.length > 0 || hasPaidDntt || existingInstallmentsCount > 0) {
      return 'Đã duyệt chi';
    }
    return 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT';
  };

  if (existingIdx >= 0) {
    const target = existingEntries[existingIdx];
    const manualInstallments = target.installments.filter(
      (i) => !i.id.startsWith('kt02-po-')
    );
    const mergedInstallments = [...paidPoInstallments, ...manualInstallments];

    const updated: Kt02Entry = {
      ...target,
      purchaseOrderId: po.id,
      poNumberDisplay: poDisplay,
      category,
      vendorName: po.partnerName,
      workScope: po.workScope,
      preTaxAmount: fin.preTaxAmount,
      vatPercent: fin.vatPercent,
      installments: mergedInstallments,
      isSettled: fin.hasFinalSettlement ? true : target.isSettled,
      settledAmount: fin.hasFinalSettlement
        ? fin.finalSettlementAmount!
        : target.settledAmount,
      hasWarrantyRetention: po.warrantyMode === 'RETENTION',
      warrantyPercent:
        po.warrantyMode === 'RETENTION' ? po.warrantyRetentionPercent : 0,
      status: deriveSequentialStatus(mergedInstallments.length),
      updatedAt: nowIso,
    };

    return {
      entryId: updated.id,
      entries: existingEntries.map((e, i) => (i === existingIdx ? updated : e)),
    };
  }

  const entryId = po.linkedKt02EntryId || `kt02-po-${po.id}`;
  const created: Kt02Entry = {
    id: entryId,
    purchaseOrderId: po.id,
    poNumberDisplay: poDisplay,
    contractorId: po.linkedContractorId,
    category,
    vendorName: po.partnerName,
    workScope: po.workScope,
    preTaxAmount: fin.preTaxAmount,
    vatPercent: fin.vatPercent,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: fin.installments.length > 0,
    advancePercent: fin.installments[0]?.percent ?? 0,
    requestedAdvanceAmount: fin.installments[0]?.computedAmount ?? 0,
    installments: paidPoInstallments,
    isSettled: fin.hasFinalSettlement,
    settledAmount: fin.hasFinalSettlement ? fin.finalSettlementAmount! : 0,
    hasWarrantyRetention: po.warrantyMode === 'RETENTION',
    warrantyPercent:
      po.warrantyMode === 'RETENTION' ? po.warrantyRetentionPercent : 0,
    status: deriveSequentialStatus(paidPoInstallments.length),
    hasEditWarning: false,
    editHistory: [],
    note: `Liên kết PO ${poDisplay}${po.contractNumber ? ` · HĐ ${po.contractNumber}` : ''}`,
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    entryId,
    entries: [created, ...existingEntries],
  };
}
