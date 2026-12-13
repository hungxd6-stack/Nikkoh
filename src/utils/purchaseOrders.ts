import {
  ContractBoqItem,
  ContractReviewStatus,
  HdgktgContractData,
  HdtcContractData,
  Kt02Category,
  Kt02Entry,
  Kt02Installment,
  Kt02WorkflowStatus,
  LaborWorkItem,
  PaymentRequest,
  PoCategoryLabel,
  PoContractType,
  PoEditAuditLog,
  PoPartnerType,
  PoPaymentInstallment,
  PoRevisionChange,
  PoRevisionEntry,
  PoWarrantyMode,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { numberToVietnameseWords } from './vietnameseNumberWords';

export const PO_CONTRACT_THRESHOLD_VND = 5_000_000;
export const LABOR_TNCN_EXEMPT_THRESHOLD_VND = 5_000_000;
export const DEFAULT_CCCD_ISSUE_PLACE = 'Cục Cảnh sát QLHC về TTXH';

export function getLaborTncnRate(totalNet: number): number {
  const cleanNet = Math.max(0, Math.round(Number(totalNet) || 0));
  return cleanNet >= LABOR_TNCN_EXEMPT_THRESHOLD_VND ? 10 : 0;
}

export function resolveLaborTotalsFromNet(totalNet: number): {
  totalNet: number;
  tncnTax: number;
  totalGross: number;
  tncnRate: number;
} {
  const cleanNet = Math.max(0, Math.round(Number(totalNet) || 0));
  if (cleanNet <= 0) {
    return { totalNet: 0, tncnTax: 0, totalGross: 0, tncnRate: 0 };
  }
  const tncnRate = getLaborTncnRate(cleanNet);
  if (tncnRate === 0) {
    return { totalNet: cleanNet, tncnTax: 0, totalGross: cleanNet, tncnRate: 0 };
  }
  const totalGross = Math.round(cleanNet / 0.9);
  return {
    totalNet: cleanNet,
    tncnTax: Math.max(0, totalGross - cleanNet),
    totalGross,
    tncnRate,
  };
}

export function needsFormalContract(
  totalAfterVat: number,
  partnerType?: PoPartnerType
): boolean {
  if (partnerType === 'LABOR') return true;
  return Math.round(totalAfterVat) > PO_CONTRACT_THRESHOLD_VND;
}

export interface LaborWorkItemInput {
  id?: string;
  name: string;
  quantity: number;
  unit: string;
  acceptanceCriteria?: string;
  netAmount: number;
  deadline?: string;
}

export interface LaborNetToGrossResult {
  items: LaborWorkItem[];
  totalNet: number;
  tncnTax: number;
  totalGross: number;
  tncnRate: number;
}

export function suggestAcceptanceCriteria(taskName: string): string {
  const norm = (taskName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

  if (norm.includes('pha do') || norm.includes('dap') || norm.includes('chuyen trac')) {
    return 'Phá dỡ đúng phạm vi bản vẽ, không ảnh hưởng kết cấu lân cận, thu gom và vận chuyển sạch trạc thải';
  }
  if (norm.includes('xay')) {
    return 'Xây thẳng hàng, đúng tim trục, mạch vữa đầy đặn, đúng kích thước theo bản vẽ';
  }
  if (norm.includes('trat') || norm.includes('to')) {
    return 'Bề mặt phẳng mịn, vuông góc ke cạnh, không rộp nứt theo TCVN';
  }
  if (norm.includes('lat') || norm.includes('op') || norm.includes('gach') || norm.includes('da')) {
    return 'Phẳng mặt, đều ron mạch, không rỗng bộp, độ dốc thoát nước đạt chuẩn';
  }
  if (norm.includes('son') || norm.includes('ba') || norm.includes('matit')) {
    return 'Bả phẳng mịn, sơn đều màu tối thiểu 2 lớp lót + phủ, không loang vệt';
  }
  if (norm.includes('thach cao') || norm.includes('tran') || norm.includes('vach')) {
    return 'Khung xương chắc chắn đúng khoảng cách, mặt phẳng đều, xử lý mối nối không nứt';
  }
  if (norm.includes('chong tham')) {
    return 'Xử lý sạch bề mặt, quét đủ định mức lớp, ngâm thử nước 24h không thấm dột';
  }
  if (norm.includes('dien') || norm.includes('nuoc') || norm.includes('mep') || norm.includes('ong')) {
    return 'Đi dây/ống gọn gàng đúng tuyến, thử áp/thông mạch đạt an toàn kỹ thuật';
  }
  if (norm.includes('moc') || norm.includes('noi that') || norm.includes('lap dat') || norm.includes('go')) {
    return 'Lắp đặt cân chỉnh khít khe, phụ kiện vận hành êm, bề mặt sạch không trầy xước';
  }
  return 'Hoàn thành đúng bản vẽ kỹ thuật, đảm bảo chất lượng mỹ thuật và vệ sinh công nghiệp';
}

export function calculateLaborNetToGross(
  rawItems: LaborWorkItemInput[]
): LaborNetToGrossResult {
  const sanitized = rawItems.map((item, idx) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const netAmount = Math.max(0, Math.round(Number(item.netAmount) || 0));
    const trimmedName = (item.name || '').trim();
    const criteria =
      (item.acceptanceCriteria || '').trim() ||
      (trimmedName ? suggestAcceptanceCriteria(trimmedName) : '');
    return {
      id: item.id || `labor-item-${idx + 1}`,
      name: trimmedName,
      quantity: qty > 0 ? qty : 1,
      unit: (item.unit || '').trim() || 'm2',
      acceptanceCriteria: criteria,
      netAmount,
      deadline: item.deadline?.trim() || undefined,
    };
  });

  const totalNet = sanitized.reduce((sum, item) => sum + item.netAmount, 0);
  if (totalNet <= 0) {
    return {
      items: sanitized.map((item) => ({
        ...item,
        grossAmount: 0,
        unitPriceGross: 0,
      })),
      totalNet: 0,
      tncnTax: 0,
      totalGross: 0,
      tncnRate: 0,
    };
  }

  // Quy định mới: Tổng tiền thực trả cho thợ (Net) < 5.000.000 VNĐ -> KHÔNG khấu trừ TNCN tại nguồn (Thuế TNCN = 0 đ, Gross = Net)
  if (totalNet < LABOR_TNCN_EXEMPT_THRESHOLD_VND) {
    return {
      items: sanitized.map((item) => ({
        ...item,
        grossAmount: item.netAmount,
        unitPriceGross:
          item.quantity > 0 ? Math.round(item.netAmount / item.quantity) : item.netAmount,
      })),
      totalNet,
      tncnTax: 0,
      totalGross: totalNet,
      tncnRate: 0,
    };
  }

  const tncnTax = Math.round(totalNet / 0.9 - totalNet);
  const totalGross = Math.round(totalNet / 0.9);

  const itemsWithRawGross: LaborWorkItem[] = sanitized.map((item) => {
    const grossAmount = item.netAmount > 0 ? Math.round(item.netAmount / 0.9) : 0;
    const unitPriceGross =
      item.quantity > 0 ? Math.round(grossAmount / item.quantity) : grossAmount;
    return {
      ...item,
      grossAmount,
      unitPriceGross,
    };
  });

  const rawGrossSum = itemsWithRawGross.reduce((sum, item) => sum + item.grossAmount, 0);
  const diff = totalGross - rawGrossSum;
  if (diff !== 0) {
    let targetIdx = -1;
    let maxNet = -1;
    itemsWithRawGross.forEach((item, idx) => {
      if (item.netAmount > maxNet) {
        maxNet = item.netAmount;
        targetIdx = idx;
      }
    });
    if (targetIdx >= 0) {
      const adjustedGross = Math.max(0, itemsWithRawGross[targetIdx].grossAmount + diff);
      const qty = itemsWithRawGross[targetIdx].quantity;
      itemsWithRawGross[targetIdx] = {
        ...itemsWithRawGross[targetIdx],
        grossAmount: adjustedGross,
        unitPriceGross: qty > 0 ? Math.round(adjustedGross / qty) : adjustedGross,
      };
    }
  }

  return {
    items: itemsWithRawGross,
    totalNet,
    tncnTax,
    totalGross,
    tncnRate: 10,
  };
}

export function buildWorkScopeSummaryFromLaborItems(items: LaborWorkItem[]): string {
  const names = items.map((i) => i.name.trim()).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  return names.map((n, idx) => `${idx + 1}. ${n}`).join('; ');
}

export interface LaborValidationInput {
  partnerName?: string;
  partnerDob?: string;
  partnerAddress?: string;
  partnerMobile?: string;
  partnerIdCard?: string;
  partnerIdCardDate?: string;
  partnerIdCardPlace?: string;
  partnerIdCardFrontUrl?: string;
  partnerIdCardBackUrl?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  bankName?: string;
  laborWorkItems?: LaborWorkItemInput[];
  preTaxAmount?: number;
}

export function validateLaborPoFields(
  input: LaborValidationInput,
  options: { requireWorkItems?: boolean } = {}
): { ok: boolean; error?: string; missingFields: string[] } {
  const missingFields: string[] = [];
  if (!(input.partnerName || '').trim()) missingFields.push('Họ và tên người nhận khoán');
  if (!(input.partnerDob || '').trim()) missingFields.push('Ngày sinh');
  if (!(input.partnerAddress || '').trim()) missingFields.push('Địa chỉ thường trú');
  if (!(input.partnerMobile || '').trim()) missingFields.push('Số điện thoại liên hệ');

  const cccd = (input.partnerIdCard || '').replace(/\s+/g, '');
  if (!cccd) {
    missingFields.push('Số CCCD (12 số)');
  } else if (!/^\d{12}$/.test(cccd)) {
    return {
      ok: false,
      error: 'Số CCCD của người nhận khoán phải gồm đúng 12 chữ số.',
      missingFields: ['Số CCCD (12 số)'],
    };
  }

  if (!(input.partnerIdCardDate || '').trim()) missingFields.push('Ngày cấp CCCD');
  if (!(input.partnerIdCardPlace || '').trim()) missingFields.push('Nơi cấp CCCD');
  if (!(input.partnerIdCardFrontUrl || '').trim()) missingFields.push('Ảnh CCCD mặt trước');
  if (!(input.partnerIdCardBackUrl || '').trim()) missingFields.push('Ảnh CCCD mặt sau');
  if (!(input.bankAccountNumber || '').trim()) missingFields.push('Số tài khoản ngân hàng');
  if (!(input.bankAccountHolder || '').trim()) missingFields.push('Tên chủ tài khoản');
  if (!(input.bankName || '').trim()) missingFields.push('Tên Ngân hàng');

  if (missingFields.length > 0) {
    return {
      ok: false,
      error: `PO Nhân công bắt buộc nhập đầy đủ: ${missingFields.join(', ')}.`,
      missingFields,
    };
  }

  if (options.requireWorkItems || (input.laborWorkItems && input.laborWorkItems.length > 0)) {
    const items = input.laborWorkItems ?? [];
    if (items.length === 0) {
      return {
        ok: false,
        error: 'Vui lòng thêm ít nhất 1 hạng mục công việc cho PO Nhân công.',
        missingFields: ['Bảng hạng mục công việc'],
      };
    }
    const invalidItemIdx = items.findIndex(
      (it) =>
        !(it.name || '').trim() ||
        !(Number(it.quantity) > 0) ||
        !(it.unit || '').trim() ||
        !(Number(it.netAmount) > 0)
    );
    if (invalidItemIdx >= 0) {
      return {
        ok: false,
        error: `Hạng mục công việc #${invalidItemIdx + 1} chưa đủ Tên công việc, Khối lượng, Đơn vị tính hoặc Thành tiền thực trả (Net > 0).`,
        missingFields: [`Hạng mục #${invalidItemIdx + 1}`],
      };
    }
  } else if (!(Number(input.preTaxAmount) > 0)) {
    return {
      ok: false,
      error: 'Giá trị công việc Nhân công phải lớn hơn 0 VNĐ.',
      missingFields: ['Giá trị công việc'],
    };
  }

  return { ok: true, missingFields: [] };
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
  _seqIndex = 1
): string {
  const cleanDate = (poDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [y, m, d] = cleanDate.split('-');
  const yearPart = y || String(new Date().getFullYear());
  const dd = d ? d.padStart(2, '0') : '01';
  const mm = m ? m.padStart(2, '0') : '01';
  const ddmm = `${dd}${mm}`;
  const partnerToken = (partnerCode || (partnerType === 'LABOR' ? 'NC' : 'NCC'))
    .trim()
    .toUpperCase();

  if (partnerType === 'LABOR') {
    return `${ddmm}${yearPart}/HĐGKTG/NIKKOH-${partnerToken}`;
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
    needsContract: needsFormalContract(totalAmount, po.partnerType),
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
  const defaultTncnRate =
    typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
      ? getLaborTncnRate(po.laborTotalNet)
      : contractGross < LABOR_TNCN_EXEMPT_THRESHOLD_VND
      ? 0
      : 10;
  const tncnRate = Math.max(
    0,
    Math.min(50, Number(contractData?.liquidationTncnRate ?? defaultTncnRate))
  );
  const taxableBase = Math.max(0, acceptanceApprovedGross - deductionAmount);
  const tncnWithheld = Math.round((taxableBase * tncnRate) / 100);
  const netPayable = Math.max(0, taxableBase - tncnWithheld);
  const alreadyPaid =
    typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0 && contractGross > 0
      ? fin.paidTotal === contractGross
        ? Math.round(po.laborTotalNet)
        : Math.round((fin.paidTotal * po.laborTotalNet) / contractGross)
      : fin.paidTotal;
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

export function buildBoqItemsFromLaborWorkItems(
  items: LaborWorkItem[],
  endDate: string,
  existingBoq?: ContractBoqItem[]
): ContractBoqItem[] {
  const prevById = new Map((existingBoq ?? []).map((b) => [b.id, b]));
  return items.map((item, idx) => {
    const prev = prevById.get(item.id) || existingBoq?.[idx];
    return {
      id: item.id || `gktg-boq-${idx + 1}`,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPriceGross,
      amount: item.grossAmount,
      acceptanceCriteria:
        item.acceptanceCriteria || suggestAcceptanceCriteria(item.name),
      deadline: item.deadline || prev?.deadline || endDate,
      inspectionResult: prev?.inspectionResult || 'Hoàn thành đúng yêu cầu',
      conclusion: prev?.conclusion || 'ĐẠT',
    };
  });
}

export function createDefaultHdgktgData(
  po: PurchaseOrder,
  projectLocation: string
): HdgktgContractData {
  const fin = computePoFinancials(po);
  const laborBoq =
    po.laborWorkItems && po.laborWorkItems.length > 0
      ? buildBoqItemsFromLaborWorkItems(
          po.laborWorkItems,
          po.endDate,
          po.hdgktgData?.boqItems
        )
      : null;

  const defaultItems: ContractBoqItem[] =
    laborBoq && laborBoq.length > 0
      ? laborBoq
      : po.hdgktgData?.boqItems && po.hdgktgData.boqItems.length > 0
      ? po.hdgktgData.boqItems
      : [
          {
            id: `gktg-boq-${Date.now()}`,
            name: po.workScope || 'Thực hiện công việc giao khoán trọn gói',
            quantity: 1,
            unit: 'Gói',
            unitPrice: fin.totalAmount,
            amount: fin.totalAmount,
            acceptanceCriteria: suggestAcceptanceCriteria(po.workScope || ''),
            deadline: po.endDate,
            inspectionResult: 'Hoàn thành đúng yêu cầu',
            conclusion: 'ĐẠT',
          },
        ];

  const baseCode = po.partnerCode || 'B';
  return {
    contractDate: po.hdgktgData?.contractDate ?? po.poDate,
    powerOfAttorney: po.hdgktgData?.powerOfAttorney ?? '',
    partyBDob: po.hdgktgData?.partyBDob || po.partnerDob || '',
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
    liquidationTncnRate:
      po.hdgktgData?.liquidationTncnRate ??
      (typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
        ? getLaborTncnRate(po.laborTotalNet)
        : fin.totalAmount < LABOR_TNCN_EXEMPT_THRESHOLD_VND
        ? 0
        : 10),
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
  partnerDob?: string;
  partnerIdCard?: string;
  partnerIdCardDate?: string;
  partnerIdCardPlace?: string;
  partnerIdCardFrontUrl?: string;
  partnerIdCardBackUrl?: string;
  refText: string;
  refAttachmentUrl?: string;
  refAttachmentName?: string;
  workScope: string;
  laborWorkItems?: LaborWorkItemInput[];
  laborTotalNet?: number;
  laborTncnTax?: number;
  laborTotalGross?: number;
  preTaxAmount: number;
  vatPercent: number;
  clientQuotedAmount?: number;
  contractNumber: string;
  installments: PoPaymentInstallment[];
  finalSettlementAmount?: number;
  finalSettlementNote?: string;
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
  proposalOrigin?: PurchaseOrder['proposalOrigin'];
  proposalStatus?: PurchaseOrder['proposalStatus'];
  proposalSubmittedById?: string;
  proposalSubmittedByName?: string;
  proposalSubmittedAt?: string;
  quotationFileUrl?: string;
  quotationFileName?: string;
  quotationItems?: PurchaseOrder['quotationItems'];
  missingFields?: PurchaseOrder['missingFields'];
  supplementNote?: string;
  supplementRequestedBy?: string;
  supplementRequestedById?: string;
  supplementRequestedAt?: string;
  supplementResolvedAt?: string;
  supplementResolvedByName?: string;
  missingInfoRequest?: PurchaseOrder['missingInfoRequest'];
  parentPoId?: string;
  isAddendum?: boolean;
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
    (existing.partnerDob ?? '').trim() !== (payload.partnerDob ?? '').trim() ||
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

  let computedLabor: LaborNetToGrossResult | undefined;
  const hasLaborItems =
    payload.partnerType === 'LABOR' &&
    Array.isArray(payload.laborWorkItems) &&
    payload.laborWorkItems.length > 0;

  if (hasLaborItems) {
    computedLabor = calculateLaborNetToGross(payload.laborWorkItems!);
  }

  const effectiveWorkScope =
    payload.workScope.trim() ||
    (computedLabor ? buildWorkScopeSummaryFromLaborItems(computedLabor.items) : '');

  if (!effectiveWorkScope) {
    return { ok: false, error: 'Vui lòng nhập Phạm vi công việc / Nội dung đặt hàng.' };
  }
  if (payload.partnerType === 'LABOR' && !(payload.partnerIdCard ?? '').trim()) {
    return {
      ok: false,
      error: 'Đối tượng Nhân công bắt buộc nhập Số Căn cước công dân (CCCD) để lập HĐGKTG.',
    };
  }

  const preTax =
    computedLabor && computedLabor.totalGross > 0
      ? computedLabor.totalGross
      : Math.max(0, Math.round(Number(payload.preTaxAmount) || 0));
  if (preTax <= 0) {
    return { ok: false, error: 'Giá trị hợp đồng (trước thuế) phải lớn hơn 0 VNĐ.' };
  }
  const vatPct =
    payload.partnerType === 'LABOR' && hasLaborItems
      ? 0
      : Math.max(0, Math.min(50, Number(payload.vatPercent) || 0));
  const totalAmount = preTax + Math.round((preTax * vatPct) / 100);

  const effectiveLaborTotalNet =
    payload.partnerType === 'LABOR'
      ? computedLabor && computedLabor.totalNet > 0
        ? computedLabor.totalNet
        : typeof payload.laborTotalNet === 'number' && payload.laborTotalNet > 0
        ? Math.round(payload.laborTotalNet)
        : undefined
      : undefined;
  const effectiveLaborTncnTax =
    payload.partnerType === 'LABOR' && effectiveLaborTotalNet
      ? computedLabor && computedLabor.totalNet > 0
        ? computedLabor.tncnTax
        : typeof payload.laborTncnTax === 'number' && payload.laborTncnTax >= 0
        ? Math.round(payload.laborTncnTax)
        : totalAmount - effectiveLaborTotalNet
      : undefined;
  const effectiveLaborTotalGross =
    payload.partnerType === 'LABOR' && effectiveLaborTotalNet
      ? totalAmount
      : undefined;

  const effectiveTaxCode =
    payload.partnerType === 'LABOR'
      ? payload.partnerTaxCode.trim() || (payload.partnerIdCard ?? '').trim()
      : payload.partnerTaxCode.trim();
  const effectiveBankHolder =
    payload.partnerType === 'LABOR'
      ? payload.bankAccountHolder.trim() || payload.partnerName.trim()
      : payload.bankAccountHolder.trim();
  const effectiveIdCardPlace =
    payload.partnerType === 'LABOR'
      ? (payload.partnerIdCardPlace ?? '').trim()
      : payload.partnerIdCardPlace?.trim();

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
      partnerTaxCode: effectiveTaxCode,
      partnerRepName: payload.partnerRepName?.trim(),
      partnerRepTitle: payload.partnerRepTitle?.trim(),
      partnerDob: payload.partnerDob?.trim(),
      partnerIdCard: payload.partnerIdCard?.trim(),
      partnerIdCardDate: payload.partnerIdCardDate?.trim(),
      partnerIdCardPlace: effectiveIdCardPlace,
      partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl,
      partnerIdCardBackUrl: payload.partnerIdCardBackUrl,
      refText: payload.refText.trim(),
      refAttachmentUrl: payload.refAttachmentUrl,
      refAttachmentName: payload.refAttachmentName,
      workScope: effectiveWorkScope,
      laborWorkItems: computedLabor?.items,
      laborTotalNet: effectiveLaborTotalNet,
      laborTncnTax: effectiveLaborTncnTax,
      laborTotalGross: effectiveLaborTotalGross,
      preTaxAmount: preTax,
      vatPercent: vatPct,
      clientQuotedAmount:
        typeof payload.clientQuotedAmount === 'number' && payload.clientQuotedAmount > 0
          ? Math.round(payload.clientQuotedAmount)
          : undefined,
      contractNumber:
        payload.contractNumber.trim() ||
        (needsFormalContract(totalAmount, payload.partnerType)
          ? suggestContractNumber(payload.poDate, payload.partnerType, cleanCode, existingPos.length + 1)
          : ''),
      installments: normalizedInstallments,
      finalSettlementAmount:
        typeof payload.finalSettlementAmount === 'number' && payload.finalSettlementAmount >= 0
          ? Math.round(payload.finalSettlementAmount)
          : undefined,
      finalSettlementNote: payload.finalSettlementNote?.trim() || undefined,
      bankAccountNumber: payload.bankAccountNumber.trim(),
      bankName: payload.bankName.trim(),
      bankAccountHolder: effectiveBankHolder,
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
      proposalOrigin: payload.proposalOrigin,
      proposalStatus: payload.proposalStatus,
      proposalSubmittedById: payload.proposalSubmittedById,
      proposalSubmittedByName: payload.proposalSubmittedByName,
      proposalSubmittedAt: payload.proposalSubmittedAt,
      quotationFileUrl: payload.quotationFileUrl,
      quotationFileName: payload.quotationFileName,
      quotationItems: payload.quotationItems,
      missingFields: payload.missingFields,
      supplementNote: payload.supplementNote,
      supplementRequestedBy: payload.supplementRequestedBy,
      supplementRequestedById: payload.supplementRequestedById,
      supplementRequestedAt: payload.supplementRequestedAt,
      supplementResolvedAt: payload.supplementResolvedAt,
      supplementResolvedByName: payload.supplementResolvedByName,
      missingInfoRequest: payload.missingInfoRequest,
      parentPoId: payload.parentPoId,
      isAddendum: payload.isAddendum,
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
  checkDiff('partnerTaxCode', 'MST / ĐKDN', existing.partnerTaxCode, effectiveTaxCode);
  checkDiff('partnerDob', 'Ngày sinh', existing.partnerDob ?? '', (payload.partnerDob ?? '').trim());
  checkDiff('partnerIdCard', 'Số CCCD', existing.partnerIdCard ?? '', (payload.partnerIdCard ?? '').trim());
  checkDiff('workScope', 'Phạm vi công việc', existing.workScope, effectiveWorkScope);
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
  checkDiff('bankAccountHolder', 'Chủ TK ngân hàng', existing.bankAccountHolder, effectiveBankHolder);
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

  const laborSignatureChanged =
    JSON.stringify(existing.laborWorkItems ?? []) !==
    JSON.stringify(computedLabor?.items ?? existing.laborWorkItems ?? []);

  // Sync PO changes into linked contract review highlights while preserving custom edits in hdtcData / hdgktgData
  const syncedContractEditedKeys = new Set<string>(
    existing.contractPostCompletionEditedFields ?? []
  );
  const poChangedForContract =
    isPartnerModified ||
    laborSignatureChanged ||
    existing.workScope !== effectiveWorkScope ||
    existing.preTaxAmount !== preTax ||
    existing.vatPercent !== vatPct ||
    existing.bankAccountNumber !== payload.bankAccountNumber.trim() ||
    existing.bankName !== payload.bankName.trim() ||
    existing.bankAccountHolder !== effectiveBankHolder ||
    existing.startDate !== payload.startDate ||
    existing.endDate !== payload.endDate ||
    oldInstSignature !== newInstSignature;

  if (poChangedForContract) {
    for (const k of editedFieldKeys) syncedContractEditedKeys.add(k);
    if (existing.partnerName !== payload.partnerName.trim()) syncedContractEditedKeys.add('partnerName');
    if ((existing.partnerDob ?? '') !== (payload.partnerDob ?? '').trim()) syncedContractEditedKeys.add('partyBDob');
    if (existing.partnerAddress !== payload.partnerAddress.trim()) syncedContractEditedKeys.add('partnerAddress');
    if (existing.partnerMobile !== payload.partnerMobile.trim()) syncedContractEditedKeys.add('partnerMobile');
    if (existing.partnerTaxCode !== effectiveTaxCode) syncedContractEditedKeys.add('partnerTaxCode');
    if (existing.workScope !== effectiveWorkScope) syncedContractEditedKeys.add('workScope');
    if (laborSignatureChanged) syncedContractEditedKeys.add('boqItems');
    if (existing.preTaxAmount !== preTax || existing.vatPercent !== vatPct) {
      syncedContractEditedKeys.add('preTaxAmount');
      syncedContractEditedKeys.add('vatPercent');
    }
    if (
      existing.bankAccountNumber !== payload.bankAccountNumber.trim() ||
      existing.bankName !== payload.bankName.trim() ||
      existing.bankAccountHolder !== effectiveBankHolder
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
                  name: effectiveWorkScope || existing.hdtcData.boqItems[0].name,
                  unitPrice: preTax,
                  amount: preTax,
                },
              ]
            : existing.hdtcData.boqItems,
      }
    : undefined;

  const syncedHdgktgBoq =
    computedLabor && computedLabor.items.length > 0
      ? buildBoqItemsFromLaborWorkItems(
          computedLabor.items,
          payload.endDate,
          existing.hdgktgData?.boqItems
        )
      : existing.hdgktgData &&
        existing.hdgktgData.boqItems.length === 1 &&
        existing.hdgktgData.boqItems[0].name === existing.workScope &&
        existing.hdgktgData.boqItems[0].amount === existing.preTaxAmount
      ? [
          {
            ...existing.hdgktgData.boqItems[0],
            name: effectiveWorkScope || existing.hdgktgData.boqItems[0].name,
            unitPrice: preTax,
            amount: preTax,
          },
        ]
      : existing.hdgktgData?.boqItems;

  const prevExistingGross = existing.preTaxAmount + Math.round((existing.preTaxAmount * existing.vatPercent) / 100);
  const nextLiquidationTncnRate =
    computedLabor && computedLabor.totalNet > 0
      ? getLaborTncnRate(computedLabor.totalNet)
      : existing.hdgktgData?.liquidationTncnRate;
  const preservedHdgktgData: HdgktgContractData | undefined = existing.hdgktgData
    ? {
        ...existing.hdgktgData,
        partyBDob: payload.partnerDob?.trim() || existing.hdgktgData.partyBDob || '',
        liquidationTncnRate:
          typeof nextLiquidationTncnRate === 'number'
            ? nextLiquidationTncnRate
            : existing.hdgktgData.liquidationTncnRate,
        acceptanceProposedGross:
          existing.hdgktgData.acceptanceProposedGross === undefined ||
          existing.hdgktgData.acceptanceProposedGross === prevExistingGross
            ? totalAmount
            : existing.hdgktgData.acceptanceProposedGross,
        acceptanceApprovedGross:
          existing.hdgktgData.acceptanceApprovedGross === undefined ||
          existing.hdgktgData.acceptanceApprovedGross === prevExistingGross
            ? totalAmount
            : existing.hdgktgData.acceptanceApprovedGross,
        boqItems: syncedHdgktgBoq ?? existing.hdgktgData.boqItems,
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
    partnerTaxCode: effectiveTaxCode,
    partnerRepName: payload.partnerRepName?.trim(),
    partnerRepTitle: payload.partnerRepTitle?.trim(),
    partnerDob: payload.partnerDob?.trim() ?? existing.partnerDob,
    partnerIdCard: payload.partnerIdCard?.trim(),
    partnerIdCardDate: payload.partnerIdCardDate?.trim(),
    partnerIdCardPlace: effectiveIdCardPlace,
    partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl ?? existing.partnerIdCardFrontUrl,
    partnerIdCardBackUrl: payload.partnerIdCardBackUrl ?? existing.partnerIdCardBackUrl,
    refText: payload.refText.trim(),
    refAttachmentUrl: payload.refAttachmentUrl ?? existing.refAttachmentUrl,
    refAttachmentName: payload.refAttachmentName ?? existing.refAttachmentName,
    workScope: effectiveWorkScope,
    laborWorkItems: computedLabor?.items ?? (payload.partnerType === 'LABOR' ? existing.laborWorkItems : undefined),
    laborTotalNet: effectiveLaborTotalNet ?? (payload.partnerType === 'LABOR' ? existing.laborTotalNet : undefined),
    laborTncnTax: effectiveLaborTncnTax ?? (payload.partnerType === 'LABOR' ? existing.laborTncnTax : undefined),
    laborTotalGross: effectiveLaborTotalGross ?? (payload.partnerType === 'LABOR' ? existing.laborTotalGross : undefined),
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
      (needsFormalContract(totalAmount, payload.partnerType)
        ? existing.contractNumber ||
          suggestContractNumber(payload.poDate, payload.partnerType, cleanCode, 1)
        : ''),
    installments: mergedInstallments,
    paymentStages: mergedInstallments,
    finalSettlementAmount:
      typeof payload.finalSettlementAmount === 'number' && payload.finalSettlementAmount >= 0
        ? Math.round(payload.finalSettlementAmount)
        : undefined,
    finalSettlementNote:
      payload.finalSettlementNote !== undefined
        ? payload.finalSettlementNote.trim() || undefined
        : existing.finalSettlementNote,
    bankAccountNumber: payload.bankAccountNumber.trim(),
    bankName: payload.bankName.trim(),
    bankAccountHolder: effectiveBankHolder,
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
    proposalOrigin: payload.proposalOrigin ?? existing.proposalOrigin,
    proposalStatus: payload.proposalStatus ?? existing.proposalStatus,
    proposalSubmittedById:
      payload.proposalSubmittedById ?? existing.proposalSubmittedById,
    proposalSubmittedByName:
      payload.proposalSubmittedByName ?? existing.proposalSubmittedByName,
    proposalSubmittedAt:
      payload.proposalSubmittedAt ?? existing.proposalSubmittedAt,
    quotationFileUrl: payload.quotationFileUrl ?? existing.quotationFileUrl,
    quotationFileName: payload.quotationFileName ?? existing.quotationFileName,
    quotationItems: payload.quotationItems ?? existing.quotationItems,
    missingFields:
      payload.missingFields !== undefined
        ? payload.missingFields
        : existing.missingFields,
    supplementNote:
      payload.supplementNote !== undefined
        ? payload.supplementNote
        : existing.supplementNote,
    supplementRequestedBy:
      payload.supplementRequestedBy !== undefined
        ? payload.supplementRequestedBy
        : existing.supplementRequestedBy,
    supplementRequestedById:
      payload.supplementRequestedById !== undefined
        ? payload.supplementRequestedById
        : existing.supplementRequestedById,
    supplementRequestedAt:
      payload.supplementRequestedAt !== undefined
        ? payload.supplementRequestedAt
        : existing.supplementRequestedAt,
    supplementResolvedAt:
      payload.supplementResolvedAt !== undefined
        ? payload.supplementResolvedAt
        : existing.supplementResolvedAt,
    supplementResolvedByName:
      payload.supplementResolvedByName !== undefined
        ? payload.supplementResolvedByName
        : existing.supplementResolvedByName,
    missingInfoRequest:
      payload.missingInfoRequest !== undefined
        ? payload.missingInfoRequest
        : existing.missingInfoRequest,
    parentPoId: payload.parentPoId ?? existing.parentPoId,
    isAddendum: payload.isAddendum ?? existing.isAddendum,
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
  if (target.partnerType === 'LABOR') {
    const check = validateLaborPoFields({
      partnerName: target.partnerName,
      partnerDob: target.partnerDob || target.hdgktgData?.partyBDob,
      partnerAddress: target.partnerAddress,
      partnerMobile: target.partnerMobile,
      partnerIdCard: target.partnerIdCard,
      partnerIdCardDate: target.partnerIdCardDate,
      partnerIdCardPlace: target.partnerIdCardPlace,
      partnerIdCardFrontUrl: target.partnerIdCardFrontUrl,
      partnerIdCardBackUrl: target.partnerIdCardBackUrl,
      bankAccountNumber: target.bankAccountNumber,
      bankAccountHolder: target.bankAccountHolder,
      bankName: target.bankName,
      laborWorkItems: target.laborWorkItems,
      preTaxAmount: target.preTaxAmount,
    });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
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

export function isPoCancelled(
  po: Pick<PurchaseOrder, 'status'> | null | undefined
): boolean {
  return po?.status === 'CANCELLED';
}

export interface CancelPurchaseOrderResult {
  ok: boolean;
  error?: string;
  purchaseOrder?: PurchaseOrder;
  purchaseOrders?: PurchaseOrder[];
  paymentRequests?: PaymentRequest[];
  kt02Entries?: Kt02Entry[];
}

/**
 * Hủy bỏ Đề xuất / PO có lưu vết minh bạch (`status = 'CANCELLED'`), KHÔNG xóa mất dấu vết:
 * - Chỉ PM phụ trách dự án (`project.leadPmId`), Purchasing (`PURCHASING`) hoặc Giám đốc (`SUPER_ADMIN`).
 * - Khóa tuyệt đối nếu Giám đốc đã phê duyệt (`directorApproval`) hoặc đã có thanh toán (`paidAmount > 0`).
 */
export function cancelPurchaseOrder(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  poId: string,
  reason: string,
  nowIso = new Date().toISOString()
): CancelPurchaseOrderResult {
  const existingPos = project.purchaseOrders ?? [];
  const existingReqs = project.paymentRequests ?? [];
  const target = existingPos.find((p) => p.id === poId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần hủy bỏ.' };
  }
  if (target.status === 'CANCELLED') {
    return { ok: false, error: 'Đề xuất / PO này đã được hủy bỏ trước đó.' };
  }

  const canActorCancel =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PURCHASING' ||
    (actor.role === 'PM' && (!project.leadPmId || project.leadPmId === actor.id));
  if (!canActorCancel) {
    return {
      ok: false,
      error: 'Chỉ PM phụ trách dự án, Purchasing hoặc Giám đốc mới được hủy bỏ đề xuất / PO.',
    };
  }

  const linkedReqs = existingReqs.filter((r) => r.poId === poId);
  const hasDirectorApproval =
    Boolean(target.directorApproval) || linkedReqs.some((r) => Boolean(r.directorApproval));
  if (hasDirectorApproval) {
    return {
      ok: false,
      error: 'Hồ sơ đã được Giám đốc phê duyệt (APPROVED), không thể hủy bỏ.',
    };
  }

  const paidAmount =
    (target.installments ?? [])
      .filter((i) => i.isPaid)
      .reduce((s, i) => s + Math.round(Number(i.amount) || 0), 0) +
    linkedReqs
      .filter((r) => r.status === 'PAID')
      .reduce((s, r) => s + Math.round(Number(r.actualPaymentAmount) || 0), 0);
  if (paidAmount > 0 || (target.installments ?? []).some((i) => i.isPaid)) {
    return {
      ok: false,
      error: 'Hồ sơ đã phát sinh thanh toán thực tế, không thể hủy bỏ.',
    };
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).',
    };
  }

  const cancelLog: PoEditAuditLog = {
    id: `po-cancel-${Date.now()}`,
    target: 'PO',
    fieldKey: 'status',
    fieldLabel: 'Hủy bỏ Đề xuất / PO',
    oldValue: target.status === 'COMPLETED' ? 'Đã chốt PO' : 'Bản nháp / Đề xuất',
    newValue: `ĐÃ HỦY BỎ — ${trimmedReason}`,
    editedBy: actor.name,
    editedAt: nowIso,
    revisionNo: target.revision,
  };

  const cancelledPo: PurchaseOrder = {
    ...target,
    status: 'CANCELLED',
    cancelledById: actor.id,
    cancelledByName: actor.name,
    cancelledByRole: actor.role,
    cancelledAt: nowIso,
    cancelReason: trimmedReason,
    dnttList: [],
    editHistory: [cancelLog, ...(target.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = existingPos.map((p) => (p.id === poId ? cancelledPo : p));
  const nextReqs = existingReqs.filter((r) => r.poId !== poId);
  const kt02Sync = syncPurchaseOrderToKt02(
    cancelledPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextReqs,
    nextPos
  );

  return {
    ok: true,
    purchaseOrder: cancelledPo,
    purchaseOrders: nextPos,
    paymentRequests: nextReqs,
    kt02Entries: kt02Sync.entries,
  };
}

export interface AdjustPoRevisionResult {
  ok: boolean;
  error?: string;
  purchaseOrder?: PurchaseOrder;
  purchaseOrders?: PurchaseOrder[];
  paymentRequests?: PaymentRequest[];
  kt02Entries?: Kt02Entry[];
  revisionEntry?: PoRevisionEntry;
  moneyChanged?: boolean;
  oldTotalAmount?: number;
  newTotalAmount?: number;
}

/**
 * Điều chỉnh PO có Lưu vết (`Audit Trail / Revision History`) dành cho Purchasing, Kế toán và Giám đốc:
 * - Mở khóa chỉnh sửa ngay cả khi PO Nhân công (< 5tr) hoặc PO thường đã APPROVED hoặc Đã thanh toán.
 * - Bắt buộc nhập lý do điều chỉnh (>= 3 ký tự), tăng Revision (`Rev.01`, `Rev.02`...), giữ nguyên mọi `signatureUrl`.
 * - Nếu tổng tiền thay đổi: đặt lại `directorApproval = undefined` trên PO (và ĐNTT bị thay đổi giá trị)
 *   để Giám đốc bấm `✓ Giám đốc Phê duyệt (APPROVED)` cho bản Rev mới, giữ nguyên `status === 'PAID'`.
 * - Đồng bộ ngay số tiền mới sang HĐGKTG / HĐTC, ĐNTT và bảng KT-02 (loại bỏ ngay thuế TNCN thừa).
 */
export function adjustPurchaseOrderWithRevision(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: UpsertPurchaseOrderPayload,
  reason: string,
  nowIso = new Date().toISOString()
): AdjustPoRevisionResult {
  if (
    actor.role !== 'PURCHASING' &&
    actor.role !== 'ACCOUNTANT' &&
    actor.role !== 'SUPER_ADMIN'
  ) {
    return {
      ok: false,
      error: 'Chỉ Purchasing, Kế toán hoặc Giám đốc mới được điều chỉnh PO.',
    };
  }
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do điều chỉnh PO (tối thiểu 3 ký tự).',
    };
  }
  if (!payload.id) {
    return { ok: false, error: 'Không xác định được PO cần điều chỉnh.' };
  }

  const existingPos = project.purchaseOrders ?? [];
  const existing = existingPos.find((p) => p.id === payload.id);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần điều chỉnh.' };
  }
  if (existing.status === 'CANCELLED') {
    return { ok: false, error: 'PO đã bị hủy bỏ, không thể điều chỉnh.' };
  }

  const oldFin = computePoFinancials(existing);
  const oldTotalAmount = oldFin.totalAmount;

  let computedLabor: LaborNetToGrossResult | undefined;
  const hasLaborItems =
    payload.partnerType === 'LABOR' &&
    Array.isArray(payload.laborWorkItems) &&
    payload.laborWorkItems.length > 0;
  if (hasLaborItems) {
    computedLabor = calculateLaborNetToGross(payload.laborWorkItems!);
  }

  const effectiveWorkScope =
    payload.workScope.trim() ||
    (computedLabor ? buildWorkScopeSummaryFromLaborItems(computedLabor.items) : '');
  if (!effectiveWorkScope) {
    return { ok: false, error: 'Vui lòng nhập Phạm vi công việc / Nội dung đặt hàng.' };
  }

  // Fallback for manual LABOR input without itemized rows
  let manualLaborNet =
    payload.partnerType === 'LABOR' &&
    typeof payload.laborTotalNet === 'number' &&
    payload.laborTotalNet > 0
      ? Math.round(payload.laborTotalNet)
      : undefined;
  let manualLaborSummary =
    payload.partnerType === 'LABOR' && !computedLabor && manualLaborNet
      ? resolveLaborTotalsFromNet(manualLaborNet)
      : undefined;

  const preTax =
    computedLabor && computedLabor.totalGross > 0
      ? computedLabor.totalGross
      : manualLaborSummary && manualLaborSummary.totalGross > 0
      ? manualLaborSummary.totalGross
      : Math.max(0, Math.round(Number(payload.preTaxAmount) || 0));
  if (preTax <= 0) {
    return { ok: false, error: 'Giá trị hợp đồng (trước thuế) phải lớn hơn 0 VNĐ.' };
  }

  const vatPct =
    payload.partnerType === 'LABOR'
      ? 0
      : Math.max(0, Math.min(50, Number(payload.vatPercent) || 0));
  const newTotalAmount = preTax + Math.round((preTax * vatPct) / 100);

  const effectiveLaborTotalNet =
    payload.partnerType === 'LABOR'
      ? computedLabor && computedLabor.totalNet > 0
        ? computedLabor.totalNet
        : manualLaborNet
      : undefined;
  const effectiveLaborTncnTax =
    payload.partnerType === 'LABOR'
      ? computedLabor && computedLabor.totalNet > 0
        ? computedLabor.tncnTax
        : manualLaborSummary
        ? manualLaborSummary.tncnTax
        : effectiveLaborTotalNet
        ? Math.max(0, newTotalAmount - effectiveLaborTotalNet)
        : 0
      : undefined;
  const effectiveLaborTotalGross =
    payload.partnerType === 'LABOR' ? newTotalAmount : undefined;

  const nextRevision = (existing.revision ?? 0) + 1;
  const effectiveTaxCode =
    payload.partnerType === 'LABOR'
      ? payload.partnerTaxCode.trim() || (payload.partnerIdCard ?? '').trim()
      : payload.partnerTaxCode.trim();
  const effectiveBankHolder =
    payload.partnerType === 'LABOR'
      ? payload.bankAccountHolder.trim() || payload.partnerName.trim()
      : payload.bankAccountHolder.trim();
  const cleanCode = payload.partnerCode.trim().toUpperCase() || existing.partnerCode;

  // Preserve isPaid state on installments while updating amounts cleanly when totalAmount changed
  const existingInstById = new Map(existing.installments.map((i) => [i.id, i]));
  const rawPayloadInstallments = (payload.installments ?? []).map((inst, idx) => {
    const prev = existingInstById.get(inst.id);
    const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
    const rawAmt = Math.round(Number(inst.amount) || 0);
    const amt = rawAmt > 0 ? rawAmt : Math.round((newTotalAmount * pct) / 100);
    return {
      ...prev,
      ...inst,
      id: inst.id || `po-inst-${Date.now()}-${idx + 1}`,
      label: inst.label.trim() || prev?.label || `Đợt ${idx + 1}`,
      percent: pct,
      amount: amt,
      dueCondition: inst.dueCondition.trim(),
      isPaid: Boolean(prev?.isPaid ?? inst.isPaid),
      paidDate: prev?.paidDate ?? inst.paidDate,
      voucherNumber: prev?.voucherNumber ?? inst.voucherNumber,
      paidByName: prev?.paidByName ?? inst.paidByName,
      linkedPaymentRequestId: prev?.linkedPaymentRequestId ?? inst.linkedPaymentRequestId,
    };
  });

  // If payload installments still summed to oldTotalAmount (e.g., programmatic labor < 5M adjustment)
  const payloadInstSum = rawPayloadInstallments.reduce((s, i) => s + i.amount, 0);
  const nextInstallments: PoPaymentInstallment[] =
    rawPayloadInstallments.length > 0 &&
    oldTotalAmount > 0 &&
    newTotalAmount !== oldTotalAmount &&
    payloadInstSum === oldTotalAmount
      ? rawPayloadInstallments.map((inst, idx) => {
          if (rawPayloadInstallments.length === 1) {
            return { ...inst, percent: 100, amount: newTotalAmount };
          }
          if (idx === rawPayloadInstallments.length - 1) {
            const prevSum = rawPayloadInstallments
              .slice(0, idx)
              .reduce(
                (s, it) => s + Math.round((newTotalAmount * (Number(it.percent) || 0)) / 100),
                0
              );
            const remAmt = Math.max(0, newTotalAmount - prevSum);
            return { ...inst, amount: remAmt };
          }
          return {
            ...inst,
            amount: Math.round((newTotalAmount * (Number(inst.percent) || 0)) / 100),
          };
        })
      : rawPayloadInstallments;

  const changes: PoRevisionChange[] = [];
  const auditLogs: PoEditAuditLog[] = [];
  const editedFieldKeys = new Set<string>(existing.postCompletionEditedFields ?? []);

  const recordDiff = (
    fieldKey: string,
    fieldLabel: string,
    oldVal: string,
    newVal: string
  ) => {
    if (oldVal !== newVal) {
      changes.push({
        fieldKey,
        fieldLabel,
        oldValue: oldVal || '(Trống)',
        newValue: newVal || '(Trống)',
      });
      auditLogs.push({
        id: `po-rev-${Date.now()}-${auditLogs.length}`,
        target: 'PO',
        fieldKey,
        fieldLabel,
        oldValue: oldVal || '(Trống)',
        newValue: newVal || '(Trống)',
        editedBy: actor.name,
        editedAt: nowIso,
        revisionNo: nextRevision,
      });
      editedFieldKeys.add(fieldKey);
    }
  };

  recordDiff('partnerName', 'Tên đối tác/NCC', existing.partnerName, payload.partnerName.trim());
  recordDiff('workScope', 'Phạm vi công việc', existing.workScope, effectiveWorkScope);
  if (payload.partnerType === 'LABOR') {
    recordDiff(
      'laborTotalNet',
      'Tiền thực trả cho thợ (Net)',
      formatVND(existing.laborTotalNet ?? oldTotalAmount),
      formatVND(effectiveLaborTotalNet ?? newTotalAmount)
    );
    recordDiff(
      'laborTncnTax',
      'Thuế TNCN khấu trừ',
      formatVND(existing.laborTncnTax ?? 0),
      formatVND(effectiveLaborTncnTax ?? 0)
    );
  }
  recordDiff(
    'preTaxAmount',
    payload.partnerType === 'LABOR' ? 'Tổng giá trị HĐ (Gross)' : 'Giá trị trước thuế',
    formatVND(existing.preTaxAmount),
    formatVND(preTax)
  );
  recordDiff('vatPercent', 'VAT (%)', `${existing.vatPercent}%`, `${vatPct}%`);
  recordDiff('totalAmount', 'Tổng giá trị PO', formatVND(oldTotalAmount), formatVND(newTotalAmount));
  recordDiff('bankAccountNumber', 'Số TK ngân hàng', existing.bankAccountNumber, payload.bankAccountNumber.trim());
  recordDiff('bankName', 'Ngân hàng', existing.bankName, payload.bankName.trim());
  recordDiff('bankAccountHolder', 'Chủ TK ngân hàng', existing.bankAccountHolder, effectiveBankHolder);

  const oldInstSig = existing.installments.map((i) => `${i.label}:${i.amount}`).join('; ');
  const newInstSig = nextInstallments.map((i) => `${i.label}:${i.amount}`).join('; ');
  recordDiff('installments', 'Các đợt thanh toán', oldInstSig, newInstSig);

  if (changes.length === 0) {
    changes.push({
      fieldKey: 'termsNote',
      fieldLabel: 'Điều chỉnh hồ sơ PO',
      oldValue: `Rev.${String(existing.revision ?? 0).padStart(2, '0')}`,
      newValue: `Rev.${String(nextRevision).padStart(2, '0')} (${trimmedReason})`,
    });
  }

  const nextFinalSettlement =
    typeof payload.finalSettlementAmount === 'number' && payload.finalSettlementAmount >= 0
      ? payload.finalSettlementAmount === oldTotalAmount && newTotalAmount !== oldTotalAmount
        ? newTotalAmount
        : Math.round(payload.finalSettlementAmount)
      : existing.finalSettlementAmount === oldTotalAmount && newTotalAmount !== oldTotalAmount
      ? newTotalAmount
      : existing.finalSettlementAmount;

  const moneyChanged =
    oldTotalAmount !== newTotalAmount ||
    (existing.finalSettlementAmount ?? null) !== (nextFinalSettlement ?? null);
  const wasAnyPaid = existing.installments.some((i) => i.isPaid);

  const nextTncnRate =
    payload.partnerType === 'LABOR' && effectiveLaborTotalNet
      ? getLaborTncnRate(effectiveLaborTotalNet)
      : undefined;

  const syncedHdgktgBoq =
    computedLabor && computedLabor.items.length > 0
      ? buildBoqItemsFromLaborWorkItems(
          computedLabor.items,
          payload.endDate,
          existing.hdgktgData?.boqItems
        )
      : existing.hdgktgData?.boqItems;

  const updatedHdgktgData: HdgktgContractData | undefined = existing.hdgktgData
    ? {
        ...existing.hdgktgData,
        partyBDob: payload.partnerDob?.trim() || existing.hdgktgData.partyBDob || '',
        liquidationTncnRate:
          typeof nextTncnRate === 'number'
            ? nextTncnRate
            : existing.hdgktgData.liquidationTncnRate,
        acceptanceProposedGross:
          existing.hdgktgData.acceptanceProposedGross === undefined ||
          existing.hdgktgData.acceptanceProposedGross === oldTotalAmount
            ? newTotalAmount
            : existing.hdgktgData.acceptanceProposedGross,
        acceptanceApprovedGross:
          existing.hdgktgData.acceptanceApprovedGross === undefined ||
          existing.hdgktgData.acceptanceApprovedGross === oldTotalAmount
            ? newTotalAmount
            : existing.hdgktgData.acceptanceApprovedGross,
        boqItems: syncedHdgktgBoq ?? existing.hdgktgData.boqItems,
      }
    : undefined;

  const revisionEntry: PoRevisionEntry = {
    id: `rev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    revisionNo: nextRevision,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    timestamp: nowIso,
    reason: trimmedReason,
    changes,
    oldTotalAmount,
    newTotalAmount,
    isPaidAdjustment: wasAnyPaid,
  };

  const updatedPo: PurchaseOrder = {
    ...existing,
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
    partnerTaxCode: effectiveTaxCode,
    partnerRepName: payload.partnerRepName?.trim(),
    partnerRepTitle: payload.partnerRepTitle?.trim(),
    partnerDob: payload.partnerDob?.trim() ?? existing.partnerDob,
    partnerIdCard: payload.partnerIdCard?.trim(),
    partnerIdCardDate: payload.partnerIdCardDate?.trim(),
    partnerIdCardPlace:
      payload.partnerType === 'LABOR'
        ? (payload.partnerIdCardPlace ?? '').trim()
        : payload.partnerIdCardPlace?.trim(),
    partnerIdCardFrontUrl: payload.partnerIdCardFrontUrl ?? existing.partnerIdCardFrontUrl,
    partnerIdCardBackUrl: payload.partnerIdCardBackUrl ?? existing.partnerIdCardBackUrl,
    refText: payload.refText.trim(),
    refAttachmentUrl: payload.refAttachmentUrl ?? existing.refAttachmentUrl,
    refAttachmentName: payload.refAttachmentName ?? existing.refAttachmentName,
    workScope: effectiveWorkScope,
    laborWorkItems:
      computedLabor?.items ?? (payload.partnerType === 'LABOR' ? existing.laborWorkItems : undefined),
    laborTotalNet: effectiveLaborTotalNet ?? (payload.partnerType === 'LABOR' ? existing.laborTotalNet : undefined),
    laborTncnTax: effectiveLaborTncnTax ?? (payload.partnerType === 'LABOR' ? existing.laborTncnTax : undefined),
    laborTotalGross: effectiveLaborTotalGross ?? (payload.partnerType === 'LABOR' ? existing.laborTotalGross : undefined),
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
      (needsFormalContract(newTotalAmount, payload.partnerType)
        ? existing.contractNumber ||
          suggestContractNumber(payload.poDate, payload.partnerType, cleanCode, 1)
        : ''),
    installments: nextInstallments,
    paymentStages: nextInstallments,
    finalSettlementAmount: nextFinalSettlement,
    finalSettlementNote:
      payload.finalSettlementNote !== undefined
        ? payload.finalSettlementNote.trim() || undefined
        : existing.finalSettlementNote,
    bankAccountNumber: payload.bankAccountNumber.trim(),
    bankName: payload.bankName.trim(),
    bankAccountHolder: effectiveBankHolder,
    startDate: payload.startDate,
    endDate: payload.endDate,
    warrantyMode: payload.warrantyMode,
    warrantyRetentionPercent:
      payload.warrantyMode === 'RETENTION'
        ? Math.max(0, Math.min(30, Number(payload.warrantyRetentionPercent) || 5))
        : 0,
    warrantyMonths: Math.max(0, Math.round(Number(payload.warrantyMonths) || 12)),
    termsNote: payload.termsNote?.trim(),
    // Giữ nguyên chữ ký Người đề nghị & PM qua các phiên bản Rev; nếu giá trị tiền thay đổi -> chờ Giám đốc duyệt lại Rev mới
    requesterSignature: existing.requesterSignature,
    pmApproval: existing.pmApproval,
    directorApproval: moneyChanged ? undefined : existing.directorApproval,
    hdgktgData: updatedHdgktgData,
    postCompletionEditedFields: Array.from(editedFieldKeys),
    poRevisions: [revisionEntry, ...(existing.poRevisions ?? [])],
    editHistory: [...auditLogs, ...(existing.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = existingPos.map((p) => (p.id === updatedPo.id ? updatedPo : p));
  const updatedPoDisplay = formatPoDisplayNumber(updatedPo.poNumber, updatedPo.revision);
  const updatedFin = computePoFinancials(updatedPo);

  // Đồng bộ ngay vào các ĐNTT liên kết (kể cả đơn đã PAID khi điều chỉnh bỏ TNCN < 5tr)
  const instFinById = new Map(updatedFin.installments.map((i) => [i.id, i]));
  const nextReqs = (project.paymentRequests ?? []).map((req) => {
    if (req.poId !== updatedPo.id) return req;
    const matchedInst = instFinById.get(req.installmentId);
    const instGross = matchedInst?.computedAmount ?? req.laborGrossAmount ?? req.requestedAmount;
    const isLabor = updatedPo.partnerType === 'LABOR';
    const nextLaborNet =
      isLabor && typeof updatedPo.laborTotalNet === 'number' && updatedFin.totalAmount > 0
        ? instGross === updatedFin.totalAmount
          ? updatedPo.laborTotalNet
          : Math.round((updatedPo.laborTotalNet * instGross) / updatedFin.totalAmount)
        : undefined;
    const nextLaborTncn =
      isLabor && nextLaborNet !== undefined ? Math.max(0, instGross - nextLaborNet) : undefined;
    const nextReqAmount = isLabor && nextLaborNet !== undefined ? nextLaborNet : instGross;
    const reqMoneyChanged =
      req.contractTotalAmount !== updatedFin.totalAmount ||
      req.requestedAmount !== nextReqAmount ||
      (isLabor && req.laborGrossAmount !== instGross) ||
      (isLabor && req.laborTncnTaxAmount !== nextLaborTncn);

    return {
      ...req,
      poNumberDisplay: updatedPoDisplay,
      projectTitleHeader: `${updatedPo.workScope || 'Hạng mục công việc'} - ${project.name}`,
      contractNumber: updatedPo.contractNumber || req.contractNumber,
      partnerName: updatedPo.partnerName,
      contractTotalAmount: updatedFin.totalAmount,
      installmentPercent: matchedInst ? matchedInst.percent : req.installmentPercent,
      requestedAmount: nextReqAmount,
      actualPaymentAmount:
        req.status === 'PAID'
          ? isLabor && nextLaborNet !== undefined
            ? nextLaborNet
            : req.actualPaymentAmount
          : nextReqAmount,
      isLaborTncnContract: isLabor ? true : req.isLaborTncnContract,
      laborGrossAmount: isLabor ? instGross : req.laborGrossAmount,
      laborTncnTaxAmount: isLabor ? nextLaborTncn : req.laborTncnTaxAmount,
      laborNetAmount: isLabor ? nextLaborNet : req.laborNetAmount,
      laborWorkItems: isLabor ? updatedPo.laborWorkItems : req.laborWorkItems,
      bankAccountNumber: updatedPo.bankAccountNumber || req.bankAccountNumber,
      beneficiaryName: updatedPo.bankAccountHolder || updatedPo.partnerName || req.beneficiaryName,
      bankName: updatedPo.bankName || req.bankName,
      // Giữ nguyên requesterSignature, accountantApproval và status === 'PAID'; nếu tiền thay đổi -> reset directorApproval để Giám đốc duyệt Rev mới
      directorApproval: moneyChanged || reqMoneyChanged ? undefined : req.directorApproval,
      postCompletionEditedFields: Array.from(
        new Set([
          ...(req.postCompletionEditedFields ?? []),
          ...Array.from(editedFieldKeys),
        ])
      ),
      updatedAt: nowIso,
    };
  });

  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextReqs,
    nextPos
  );

  const finalPos = nextPos.map((p) =>
    p.id === updatedPo.id
      ? {
          ...p,
          linkedKt02EntryId: kt02Sync.entryId || p.linkedKt02EntryId,
          dnttList: nextReqs.filter((r) => r.poId === p.id),
        }
      : p
  );

  return {
    ok: true,
    purchaseOrder: finalPos.find((p) => p.id === updatedPo.id) ?? updatedPo,
    purchaseOrders: finalPos,
    paymentRequests: nextReqs,
    kt02Entries: kt02Sync.entries,
    revisionEntry,
    moneyChanged,
    oldTotalAmount,
    newTotalAmount,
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
    contractCustomText?: string;
    contractBaselineText?: string;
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

  if (updates.contractCustomText !== undefined) {
    track(
      'contractCustomText',
      'Nội dung toàn văn Hợp đồng (Track Changes)',
      existing.contractCustomText ? `${existing.contractCustomText.length} ký tự` : '(Mẫu chuẩn)',
      updates.contractCustomText ? `${updates.contractCustomText.length} ký tự` : '(Mẫu chuẩn)'
    );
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
    contractCustomText:
      updates.contractCustomText !== undefined
        ? updates.contractCustomText || undefined
        : existing.contractCustomText,
    contractBaselineText:
      updates.contractBaselineText !== undefined
        ? updates.contractBaselineText || undefined
        : existing.contractBaselineText,
    contractCustomUpdatedBy:
      updates.contractCustomText !== undefined ? actor.name : existing.contractCustomUpdatedBy,
    contractCustomUpdatedAt:
      updates.contractCustomText !== undefined ? nowIso : existing.contractCustomUpdatedAt,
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
  paymentRequests: PaymentRequest[] = [],
  allProjectPos?: PurchaseOrder[]
): { entries: Kt02Entry[]; entryId: string } {
  // PO đã hủy bỏ -> vô hiệu hóa dòng KT-02 liên kết để trừ khỏi tổng chi dự toán & thực tế
  if (po.status === 'CANCELLED') {
    const nextEntries = existingEntries.map((e) => {
      if (e.purchaseOrderId === po.id || (po.linkedKt02EntryId && e.id === po.linkedKt02EntryId)) {
        return {
          ...e,
          recordState: 'DELETED' as const,
          deletedById: po.cancelledById || actor.id,
          deletedByName: po.cancelledByName || actor.name,
          deletedAt: po.cancelledAt || nowIso,
          deleteReason: po.cancelReason || 'PO đã hủy bỏ',
          preTaxAmount: 0,
          settledAmount: 0,
          isSettled: false,
          installments: [],
          updatedAt: nowIso,
        };
      }
      return e;
    });
    return { entryId: '', entries: nextEntries };
  }

  // Trường hợp A (Tạm ứng): PO đã thanh toán bằng nguồn Tạm ứng công trường -> KHÔNG tạo dòng công nợ KT-02 trùng lặp
  if (po.isPaidFromAdvance) {
    return {
      entryId: '',
      entries: existingEntries.filter((e) => e.purchaseOrderId !== po.id),
    };
  }

  const fin = computePoFinancials(po);
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const category = mapPoPartnerTypeToKt02Category(po.partnerType);

  // Tình huống B (PO Phát sinh gắn gói gốc chưa thanh toán hết):
  // Cộng dồn giá trị phát sinh vào `variationAmount` của dòng KT-02 gốc (KHÔNG ghi đè PO gốc),
  // tự động tính lại Tổng giá trị HĐ, Bảo hành 5% và Còn lại phải trả.
  const isAttachedAddendum = Boolean(po.isAddendum && po.parentPoId);
  if (isAttachedAddendum && po.parentPoId) {
    const posPool = allProjectPos && allProjectPos.length > 0 ? allProjectPos : [po];
    const rootPo = posPool.find((p) => p.id === po.parentPoId) ?? null;
    const parentIdx = existingEntries.findIndex(
      (e) =>
        e.recordState !== 'DELETED' &&
        e.recordState !== 'TRANSFERRED_OUT' &&
        (e.purchaseOrderId === po.parentPoId ||
          (rootPo?.linkedKt02EntryId && e.id === rootPo.linkedKt02EntryId))
    );

    if (parentIdx >= 0) {
      const target = existingEntries[parentIdx];
      const activeAddendums = posPool.filter(
        (p) =>
          p.isAddendum === true &&
          p.parentPoId === po.parentPoId &&
          !p.isPaidFromAdvance &&
          p.id !== po.id
      );
      const allAddendums = [...activeAddendums, po];
      const totalAddendumPreTax = allAddendums.reduce(
        (sum, item) => sum + computePoFinancials(item).preTaxAmount,
        0
      );

      const packagePos = rootPo ? [rootPo, ...allAddendums] : allAddendums;
      const mergedPaidPoInstallments: Kt02Installment[] = [];
      for (const pkgPo of packagePos) {
        const pkgFin = computePoFinancials(pkgPo);
        const pkgDisp = formatPoDisplayNumber(pkgPo.poNumber, pkgPo.revision);
        for (const inst of pkgFin.installments) {
          if (!inst.isPaid) continue;
          mergedPaidPoInstallments.push({
            id: `kt02-po-${inst.id}`,
            label: `${inst.label} (${pkgDisp})`,
            amount: inst.computedAmount,
            date: inst.paidDate || pkgPo.poDate,
            note: inst.voucherNumber ? `UNC/CT: ${inst.voucherNumber}` : inst.dueCondition,
            approved: true,
            approvedBy: inst.paidByName || actor.name,
            approvedAt: nowIso,
          });
        }
      }
      const manualInstallments = target.installments.filter(
        (i) => !i.id.startsWith('kt02-po-')
      );
      const rootFin = rootPo ? computePoFinancials(rootPo) : null;
      const updatedParent: Kt02Entry = {
        ...target,
        preTaxAmount: rootFin ? rootFin.preTaxAmount : target.preTaxAmount,
        variationAmount: totalAddendumPreTax,
        installments: [...mergedPaidPoInstallments, ...manualInstallments],
        note: `Liên kết PO ${target.poNumberDisplay || (rootPo?.poNumber ?? '')} · +${allAddendums.length} PO phát sinh`,
        updatedAt: nowIso,
      };
      return {
        entryId: updatedParent.id,
        entries: existingEntries.map((e, i) => (i === parentIdx ? updatedParent : e)),
      };
    }
  }

  const linkedReqs = paymentRequests.filter((r) => r.poId === po.id);
  const hasCompletedDntt = linkedReqs.some(
    (r) => r.status === 'COMPLETED' || r.status === 'APPROVED_WAITING_PAYMENT'
  );
  const hasPaidDntt = linkedReqs.some((r) => r.status === 'PAID');

  // Tình huống A: Nếu đối tác đã có PO cũ thanh toán 100% và tạo gói độc lập mới (PO-02),
  // CHỈ ghép theo contractorId khi dòng KT-02 đó chưa gắn với PO khác.
  const existingIdx = existingEntries.findIndex(
    (e) =>
      e.recordState !== 'DELETED' &&
      e.recordState !== 'TRANSFERRED_OUT' &&
      (e.purchaseOrderId === po.id ||
        (po.linkedKt02EntryId && e.id === po.linkedKt02EntryId) ||
        (po.linkedContractorId &&
          e.contractorId === po.linkedContractorId &&
          (!e.purchaseOrderId || e.purchaseOrderId === po.id)))
  );

  // Nếu PO gốc này đang có các PO phát sinh (Tình huống B), bảo toàn tổng variationAmount & các đợt đã chi của phát sinh
  const childAddendums = (allProjectPos ?? []).filter(
    (p) =>
      p.id !== po.id &&
      p.isAddendum === true &&
      p.parentPoId === po.id &&
      !p.isPaidFromAdvance
  );
  const childVariationPreTax = childAddendums.reduce(
    (sum, item) => sum + computePoFinancials(item).preTaxAmount,
    0
  );
  const childAddendumAfterTax = childAddendums.reduce(
    (sum, item) => sum + computePoFinancials(item).totalAmount,
    0
  );
  const combinedSettledAmount = fin.hasFinalSettlement
    ? fin.finalSettlementAmount! + childAddendumAfterTax
    : 0;

  const paidPoInstallments: Kt02Installment[] = [po, ...childAddendums].flatMap(
    (pkgPo) => {
      const pkgFin = pkgPo.id === po.id ? fin : computePoFinancials(pkgPo);
      const pkgDisp = formatPoDisplayNumber(pkgPo.poNumber, pkgPo.revision);
      return pkgFin.installments
        .filter((i) => i.isPaid)
        .map((i) => ({
          id: `kt02-po-${i.id}`,
          label: `${i.label} (${pkgDisp})`,
          amount: i.computedAmount,
          date: i.paidDate || pkgPo.poDate,
          note: i.voucherNumber ? `UNC/CT: ${i.voucherNumber}` : i.dueCondition,
          approved: true,
          approvedBy: i.paidByName || actor.name,
          approvedAt: nowIso,
        }));
    }
  );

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

    const oldTargetBase = Math.round(
      (Number(target.preTaxAmount) || 0) + (Number(target.variationAmount) || 0)
    );
    const oldTargetTotal =
      oldTargetBase +
      Math.round((oldTargetBase * (Number(target.vatPercent) || 0)) / 100) +
      Math.round((oldTargetBase * (Number(target.tncnPercent) || 0)) / 100);
    const hasPoRevisions = (po.poRevisions?.length ?? 0) > 0;
    const syncedSettledAmount = fin.hasFinalSettlement
      ? combinedSettledAmount
      : target.isSettled && (target.settledAmount === oldTargetTotal || hasPoRevisions)
      ? fin.totalAmount + childAddendumAfterTax
      : target.settledAmount;

    const updated: Kt02Entry = {
      ...target,
      purchaseOrderId: po.id,
      poNumberDisplay: poDisplay,
      category,
      vendorName: po.partnerName,
      workScope: po.workScope,
      preTaxAmount: fin.preTaxAmount,
      vatPercent: fin.vatPercent,
      tncnPercent: 0,
      variationAmount:
        childAddendums.length > 0 ? childVariationPreTax : target.variationAmount,
      installments: mergedInstallments,
      isSettled: fin.hasFinalSettlement ? true : target.isSettled,
      settledAmount: syncedSettledAmount,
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
    settledAmount: fin.hasFinalSettlement ? combinedSettledAmount : 0,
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
