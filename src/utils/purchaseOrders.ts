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
  PoWarrantyMode,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { numberToVietnameseWords } from './vietnameseNumberWords';

export const PO_CONTRACT_THRESHOLD_VND = 5_000_000;
export const DEFAULT_CCCD_ISSUE_PLACE = 'Cục Cảnh sát QLHC về TTXH';

function normalizeAdvanceDetectionText(input?: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Nhận diện văn bản nguồn thanh toán / ghi chú mang nghĩa chi từ "Tạm ứng công trường"
 * (không phân biệt hoa thường, có dấu hay không dấu).
 */
export function hasSiteAdvancePaymentText(input?: string): boolean {
  const norm = normalizeAdvanceDetectionText(input);
  if (!norm) return false;
  return (
    norm.includes('tam ung cong truong') ||
    norm.includes('chi tu tam ung') ||
    norm.includes('chi tu nguon tam ung') ||
    norm.includes('tu nguon tam ung') ||
    norm.includes('nguon tam ung cong truong') ||
    norm.includes('thanh toan bang tam ung') ||
    norm.includes('thanh toan tu tam ung') ||
    norm.includes('chi bang tam ung') ||
    norm.includes('tru vao tam ung') ||
    norm.includes('tru tam ung cong truong') ||
    norm.includes('site_advance')
  );
}

/**
 * Nhận diện mọi PO hợp lệ (KHÔNG bị hủy CANCELLED) được thanh toán từ Tạm ứng công trường:
 * - `isPaidFromAdvance === true`
 * - HOẶC `paymentSource === 'SITE_ADVANCE'`
 * - HOẶC có `linkedAdvanceId`
 * - HOẶC trường nguồn thanh toán / ghi chú / hạng mục chứa "Tạm ứng công trường" / "tạm ứng công trường"
 */
export function isPurchaseOrderPaidFromSiteAdvance(
  po?: Partial<
    Pick<
      PurchaseOrder,
      | 'status'
      | 'isPaidFromAdvance'
      | 'paymentSource'
      | 'linkedAdvanceId'
      | 'termsNote'
      | 'refText'
      | 'finalSettlementNote'
      | 'workScope'
      | 'partnerName'
      | 'installments'
    >
  > | null
): boolean {
  if (!po) return false;
  if (po.status === 'CANCELLED') return false;
  if (po.isPaidFromAdvance === true) return true;
  if (String(po.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE') {
    return true;
  }
  if (po.linkedAdvanceId && String(po.linkedAdvanceId).trim()) {
    return true;
  }
  const installmentsText = Array.isArray(po.installments)
    ? po.installments.map((i) => `${i.label || ''} ${i.dueCondition || ''}`).join(' ')
    : '';
  const combined = `${po.paymentSource || ''} ${po.termsNote || ''} ${po.refText || ''} ${
    po.finalSettlementNote || ''
  } ${po.workScope || ''} ${po.partnerName || ''} ${installmentsText}`;
  return hasSiteAdvancePaymentText(combined);
}

export function needsFormalContract(
  totalAfterVat: number,
  partnerType?: PoPartnerType,
  skipContract?: boolean
): boolean {
  if (skipContract) return false;
  const rounded = Math.round(totalAfterVat);
  // Gói Nhân công / Tổ thợ < 5.000.000 VNĐ được miễn bắt buộc lập Hợp đồng giao khoán (HĐGKTG)
  if (partnerType === 'LABOR') {
    return rounded >= PO_CONTRACT_THRESHOLD_VND;
  }
  return rounded > PO_CONTRACT_THRESHOLD_VND;
}

/**
 * Kiểm tra PO có thực sự đang cần Purchasing hoàn thiện Hợp đồng gửi Kế toán hay không.
 * TUYỆT ĐỐI trả về `false` nếu thỏa mãn 1 trong các điều kiện:
 * 1. PO đã hủy hoặc đã thanh toán 100% (`remaining <= 0`).
 * 2. PO đã chọn Bỏ qua Hợp đồng (`skipContract === true`) hoặc được miễn HĐ (VD: Tổ thợ < 5tr, NCC/Thầu phụ <= 5tr).
 * 3. Hợp đồng đã gửi Kế toán (`contractStatus === 'COMPLETED'`, `contractSubmittedToAccountantAt`, `PENDING_ACCOUNTANT`, `APPROVED_FOR_PRINT`).
 * 4. Hồ sơ đã chuyển sang bước lập/gửi/thanh toán ĐNTT hoặc đã chi từ Tạm ứng.
 */
export function doesPoRequirePendingContractAction(
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[] = []
): boolean {
  if (!po || po.status === 'CANCELLED') return false;
  if (po.skipContract) return false;
  if (po.isPaidFromAdvance) return false;

  const fin = computePoFinancials(po);
  if (!fin.needsContract) return false;

  const targetTotal =
    fin.hasFinalSettlement && (fin.finalSettlementAmount ?? 0) > 0
      ? fin.finalSettlementAmount!
      : fin.combinedTotalAmount;
  const allInstPaid =
    fin.installments.length > 0 && fin.installments.every((i) => i.isPaid);
  if (allInstPaid || (targetTotal > 0 && fin.paidTotal >= targetTotal)) {
    return false;
  }

  const revStatus = getEffectiveContractReviewStatus(po);
  // Nếu Kế toán trả về yêu cầu sửa thì mới cần Purchasing xử lý lại
  if (revStatus === 'RETURNED_TO_PURCHASING') return true;

  // Đã gửi Kế toán hoặc đã hoàn tất HĐ -> KHÔNG sinh cảnh báo nữa
  if (
    po.contractStatus === 'COMPLETED' ||
    Boolean(po.contractSubmittedToAccountantAt) ||
    revStatus === 'PENDING_ACCOUNTANT' ||
    revStatus === 'APPROVED_FOR_PRINT'
  ) {
    return false;
  }

  // Nếu hồ sơ đã chuyển sang bước ĐNTT (đã lập/gửi/chi ĐNTT) -> KHÔNG báo ngược lại bước HĐ
  const poDntts = paymentRequests.filter((r) => r.poId === po.id);
  const hasMovedToDntt =
    poDntts.some((r) => r.status !== 'DRAFT') ||
    fin.installments.some((i) => i.isPaid);
  if (hasMovedToDntt) return false;

  return true;
}

/**
 * Tự động chọn đúng thẻ đang cần thao tác (`PO` | `CONTRACT` | `DNTT`) khi mở UnifiedPoWorkspaceModal:
 * - PO chưa APPROVED (`DRAFT` hoặc chờ Giám đốc duyệt) -> Thẻ ① PO
 * - PO đã APPROVED, cần HĐ và chưa gửi Kế toán -> Thẻ ② HỢP ĐỒNG
 * - PO đã APPROVED và đã xong/miễn/bỏ qua HĐ (chưa thanh toán 100%) -> Thẻ ③ PHIẾU ĐNTT
 */
export function resolveSmartInitialWorkspaceTab(
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[] = []
): 'PO' | 'CONTRACT' | 'DNTT' {
  if (!po || po.status === 'CANCELLED') return 'PO';
  const fin = computePoFinancials(po);
  const targetTotal =
    fin.hasFinalSettlement && (fin.finalSettlementAmount ?? 0) > 0
      ? fin.finalSettlementAmount!
      : fin.combinedTotalAmount;
  const isPaid100 =
    (fin.installments.length > 0 && fin.installments.every((i) => i.isPaid)) ||
    (targetTotal > 0 && fin.paidTotal >= targetTotal);
  if (isPaid100) return 'PO';

  const isPoApproved = Boolean(po.directorApproval);
  if (!isPoApproved) return 'PO';

  if (doesPoRequirePendingContractAction(po, paymentRequests)) {
    return 'CONTRACT';
  }

  if (!po.isPaidFromAdvance) {
    return 'DNTT';
  }

  return 'PO';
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

export const LABOR_TNCN_EXEMPT_THRESHOLD_VND = 5_000_000;

export function getLaborTncnRateForNet(totalNet: number): number {
  const safeNet = Number.isFinite(totalNet) ? Math.max(0, Math.round(totalNet)) : 0;
  return safeNet >= LABOR_TNCN_EXEMPT_THRESHOLD_VND ? 10 : 0;
}

export function resolveLaborTncnRateForPo(
  po: Pick<
    PurchaseOrder,
    'partnerType' | 'laborTotalNet' | 'laborTncnTax' | 'preTaxAmount' | 'hdgktgData'
  >
): number {
  if (po.partnerType !== 'LABOR') return 0;
  if (
    typeof po.hdgktgData?.liquidationTncnRate === 'number' &&
    Number.isFinite(po.hdgktgData.liquidationTncnRate)
  ) {
    return Math.max(0, Math.min(50, po.hdgktgData.liquidationTncnRate));
  }
  if (typeof po.laborTncnTax === 'number' && po.laborTncnTax === 0) {
    return 0;
  }
  if (typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0) {
    return getLaborTncnRateForNet(po.laborTotalNet);
  }
  return getLaborTncnRateForNet(po.preTaxAmount);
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
    };
  }

  // Quy tắc mới Nikkoh: Tổng tiền thực trả Net < 5.000.000 VNĐ -> MIỄN thuế TNCN (0%), Gross = Net
  if (totalNet < LABOR_TNCN_EXEMPT_THRESHOLD_VND) {
    const exemptItems: LaborWorkItem[] = sanitized.map((item) => {
      const grossAmount = item.netAmount;
      const unitPriceGross =
        item.quantity > 0 ? Math.round(grossAmount / item.quantity) : grossAmount;
      return {
        ...item,
        grossAmount,
        unitPriceGross,
      };
    });
    return {
      items: exemptItems,
      totalNet,
      tncnTax: 0,
      totalGross: totalNet,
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
  /** Tổng số & giá trị các gói Phát sinh / Phụ lục đã được Giám đốc APPROVED trong Thẻ ④ */
  approvedAddendumsCount: number;
  approvedAddendumsPreTax: number;
  approvedAddendumsTotal: number;
  /** Tổng Giá trị Hợp đồng & Phụ lục (PO gốc + tổng các gói phát sinh đã APPROVED) */
  combinedTotalAmount: number;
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

/**
 * Chống nhầm lẫn Gross/Net cho Hợp đồng giao khoán Nhân công (LABOR / HĐGKTG):
 * Nếu giá trị quyết toán đã lưu bị ghi nhầm thành số tiền Net sau trừ 10% TNCN
 * (VD: 5.553.000 thay vì Gross 6.170.000), tự động quy đổi chuẩn về Gross
 * để tuyệt đối không khấu trừ thuế TNCN 10% thêm lần 2 trên PO / ĐNTT / BB Nghiệm thu / BB Thanh lý.
 */
export function normalizeLaborSettlementToGross(
  po: Pick<PurchaseOrder, 'partnerType'> &
    Partial<Pick<PurchaseOrder, 'laborTncnTax' | 'laborTotalNet' | 'hdgktgData'>>,
  rawSettlementAmount: number,
  contractGross: number
): number {
  const clean = Math.round(rawSettlementAmount);
  if (po.partnerType !== 'LABOR' || contractGross <= 0 || clean <= 0) {
    return clean;
  }
  const tncnRate = resolveLaborTncnRateForPo(po as PurchaseOrder);
  if (tncnRate <= 0) return clean;
  const expectedNetFromGross = Math.round(
    (contractGross * (100 - tncnRate)) / 100
  );
  const storedNet =
    typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
      ? Math.round(po.laborTotalNet)
      : expectedNetFromGross;
  if (
    Math.abs(clean - expectedNetFromGross) <= 10 ||
    (storedNet > 0 && storedNet < contractGross && Math.abs(clean - storedNet) <= 10)
  ) {
    return Math.round(contractGross);
  }
  return clean;
}

export function computePoFinancials(
  po: Pick<
    PurchaseOrder,
    | 'preTaxAmount'
    | 'vatPercent'
    | 'partnerType'
    | 'installments'
    | 'finalSettlementAmount'
    | 'warrantyMode'
    | 'warrantyRetentionPercent'
    | 'skipContract'
    | 'inlineAddendums'
  > &
    Partial<Pick<PurchaseOrder, 'laborTncnTax' | 'laborTotalNet' | 'hdgktgData'>>
): PoFinancialSummary {
  const preTaxAmount = Math.max(0, Math.round(Number(po.preTaxAmount) || 0));
  const vatPercent = Math.max(0, Math.min(50, Number(po.vatPercent) || 0));
  const vatAmount = Math.round((preTaxAmount * vatPercent) / 100);
  const totalAmount = preTaxAmount + vatAmount;
  const approvedAddendums = (po.inlineAddendums ?? []).filter(
    (a) => a.status === 'APPROVED'
  );
  const approvedAddendumsCount = approvedAddendums.length;
  const approvedAddendumsPreTax = approvedAddendums.reduce(
    (sum, a) => sum + Math.round(Number(a.preTaxAmount) || 0),
    0
  );
  const approvedAddendumsTotal = approvedAddendums.reduce(
    (sum, a) => sum + Math.round(Number(a.totalAmount) || 0),
    0
  );
  const combinedTotalAmount = Math.max(0, totalAmount + approvedAddendumsTotal);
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
    ? normalizeLaborSettlementToGross(po, po.finalSettlementAmount!, totalAmount)
    : undefined;

  const baseForWarranty = hasFinalSettlement
    ? finalSettlementAmount!
    : combinedTotalAmount;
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
    baseForWarranty - paidTotal
  );

  return {
    preTaxAmount,
    vatPercent,
    vatAmount,
    totalAmount,
    approvedAddendumsCount,
    approvedAddendumsPreTax,
    approvedAddendumsTotal,
    combinedTotalAmount,
    totalInWords,
    needsContract: needsFormalContract(totalAmount, po.partnerType, po.skipContract),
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

export interface PoLiveInstallmentDisplay extends ComputedPoInstallment {
  /** Giá trị đợt thanh toán trên hệ quy chiếu Gross (với VAT là giá trị sau VAT) */
  displayAmount: number;
  /** Số tiền thực chi trả thực tế (Net cho HĐGKTG có TNCN 10%; bằng displayAmount cho NCC/NTP VAT) */
  displayNetAmount: number;
  /** Thuế TNCN khấu trừ của riêng đợt này (0 cho NCC/NTP VAT) */
  displayTncnAmount: number;
  displayAmountInWords: string;
  displayNetAmountInWords: string;
  isSettlementRemainderTerm: boolean;
  termBracketText: string;
}

export interface PoLivePaymentProgress {
  baseContractAmount: number;
  addendumsTotal: number;
  variationAmount: number;
  finalSettlementGross: number;
  hasSettlementOrVariation: boolean;
  isLabor: boolean;
  tncnRate: number;
  settlementTncn: number;
  settlementNet: number;
  actualPaidTotal: number;
  actualPaidGrossTotal: number;
  remainingPayable: number;
  remainingPayableGross: number;
  remainingPayableInWords: string;
  installments: PoLiveInstallmentDisplay[];
}

/**
 * Phát hiện mảng `po.installments` của gói Nhân công khoán gọn (LABOR có TNCN) đang lưu số tiền theo Net hay Gross.
 * Giúp ngăn chặn triệt để lỗi lấy Gross trừ Net (VD: 8.222.222 Gross - 4.000.000 Net).
 */
export function detectLaborInstallmentsNetBased(
  po: PurchaseOrder,
  fin: PoFinancialSummary,
  tncnRate: number
): boolean {
  if (po.partnerType !== 'LABOR' || tncnRate <= 0) return false;
  const contractGross = fin.totalAmount;
  if (contractGross <= 0) return false;
  const netRatio = Math.max(0.5, (100 - tncnRate) / 100);
  const contractNet =
    typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0 && po.laborTotalNet < contractGross
      ? Math.round(po.laborTotalNet)
      : Math.round(contractGross * netRatio);
  const plannedSum = fin.plannedInstallmentsTotal;
  if (plannedSum <= 0) return false;
  return (
    Math.abs(plannedSum - contractNet) <= Math.max(120, contractGross * 0.015) &&
    Math.abs(plannedSum - contractGross) > 120
  );
}

/**
 * Chuẩn hóa cặp (Gross, Net, TNCN) cho từng đợt thanh toán của gói Nhân công khoán gọn (HĐGKTG).
 * Nguyên tắc bắt buộc:
 * - Nếu đợt đã chi (hoặc có ĐNTT đã trả số tiền Net thực tế, VD 4.000.000): giữ nguyên Net thực chi,
 *   quy đổi chuẩn Gross = Math.round(Net / (1 - tncnRate/100)) (= 4.444.444), TNCN = Gross - Net (= 444.444).
 * - Tuyệt đối không bao giờ coi số tiền Net thực chi là Gross.
 */
export function resolveLaborInstallmentGrossAndNet(params: {
  po: PurchaseOrder;
  instAmount: number;
  matchedPr?: PaymentRequest;
  tncnRate: number;
  installmentsAppearNetBased: boolean;
}): { gross: number; net: number; tncn: number } {
  const { po, instAmount, matchedPr, tncnRate, installmentsAppearNetBased } = params;
  const cleanInstAmt = Math.max(0, Math.round(Number(instAmount) || 0));
  const isLaborWithTncn = po.partnerType === 'LABOR' && tncnRate > 0;

  if (!isLaborWithTncn) {
    const stdAmt = Math.max(
      0,
      Math.round(
        (matchedPr?.status === 'PAID'
          ? matchedPr.actualPaymentAmount || matchedPr.requestedAmount
          : 0) || cleanInstAmt
      )
    );
    return { gross: stdAmt, net: stdAmt, tncn: 0 };
  }

  const netRatio = Math.max(0.5, (100 - tncnRate) / 100);

  // 1. Nếu có phiếu ĐNTT đã PAID (hoặc đang lưu số tiền Net thực chi)
  if (matchedPr && matchedPr.status === 'PAID') {
    const rawPrPaid = Math.max(
      0,
      Math.round(matchedPr.actualPaymentAmount || matchedPr.laborNetAmount || 0)
    );
    if (rawPrPaid > 0) {
      const storedGross = Math.max(0, Math.round(matchedPr.laborGrossAmount || 0));
      const storedGrossMatchesNet =
        storedGross > rawPrPaid &&
        Math.abs(Math.round(storedGross * netRatio) - rawPrPaid) <= 10;
      const gross = storedGrossMatchesNet ? storedGross : Math.round(rawPrPaid / netRatio);
      const tncn = Math.max(0, gross - rawPrPaid);
      return { gross, net: rawPrPaid, tncn };
    }
  }

  // 2. Nếu có ĐNTT cùng đợt chưa PAID nhưng instAmount vô tình bị lưu bằng đúng số Net của ĐNTT
  const prNetRef =
    matchedPr && (matchedPr.laborNetAmount || matchedPr.actualPaymentAmount || 0) > 0
      ? Math.round(matchedPr.laborNetAmount || matchedPr.actualPaymentAmount || 0)
      : 0;
  const instLooksLikeNet =
    installmentsAppearNetBased ||
    (prNetRef > 0 && cleanInstAmt > 0 && Math.abs(cleanInstAmt - prNetRef) <= 5);

  if (instLooksLikeNet && cleanInstAmt > 0) {
    const net = cleanInstAmt;
    const gross = Math.round(net / netRatio);
    const tncn = Math.max(0, gross - net);
    return { gross, net, tncn };
  }

  // 3. Mặc định instAmount đang ở hệ Gross -> tách chuẩn TNCN & Net
  const gross = cleanInstAmt;
  const tncn = Math.round((gross * tncnRate) / 100);
  const net = Math.max(0, gross - tncn);
  return { gross, net, tncn };
}

/**
 * Nguồn tính toán duy nhất (Single Source of Truth) cho:
 * - Phiếu PO (Còn lại phải thanh toán & Điều kiện thanh toán các đợt không còn % ảo > 100%)
 * - Hợp đồng (HĐTC / HĐGKTG), Biên bản Nghiệm thu & Biên bản Thanh lý
 * Nguyên tắc đồng nhất hệ quy chiếu: Gross trừ Gross — Net trừ Net.
 */
export function computePoLivePaymentProgress(
  po: PurchaseOrder,
  paymentRequests?: PaymentRequest[],
  allProjectPos?: PurchaseOrder[]
): PoLivePaymentProgress {
  const fin = computePoFinancials(po);
  const allReqs = paymentRequests ?? [];
  const allPos = allProjectPos ?? [];

  const childAddendumPos = allPos.filter(
    (p) =>
      p.id !== po.id &&
      p.isAddendum === true &&
      p.parentPoId === po.id &&
      p.status !== 'CANCELLED' &&
      !p.isPaidFromAdvance
  );
  const childAddendumTotal = childAddendumPos.reduce(
    (sum, a) => sum + computePoFinancials(a).totalAmount,
    0
  );
  const addendumsTotal = childAddendumTotal + fin.approvedAddendumsTotal;

  const baseContractAmount = fin.totalAmount;
  const finalSettlementGross = fin.hasFinalSettlement
    ? fin.finalSettlementAmount!
    : Math.max(0, baseContractAmount + addendumsTotal);
  const variationAmount = finalSettlementGross - baseContractAmount;
  const hasSettlementOrVariation = fin.hasFinalSettlement || variationAmount !== 0;

  const isLabor = po.partnerType === 'LABOR';
  const tncnRate = isLabor ? resolveLaborTncnRateForPo(po) : 0;
  const netRatio = Math.max(0.5, (100 - tncnRate) / 100);
  const settlementTncn =
    isLabor && tncnRate > 0 ? Math.round((finalSettlementGross * tncnRate) / 100) : 0;
  const settlementNet =
    isLabor && tncnRate > 0
      ? !hasSettlementOrVariation &&
        typeof po.laborTotalNet === 'number' &&
        po.laborTotalNet > 0 &&
        Math.abs(Math.round(po.laborTotalNet) - (finalSettlementGross - settlementTncn)) <= 2
        ? Math.round(po.laborTotalNet)
        : Math.max(0, finalSettlementGross - settlementTncn)
      : finalSettlementGross;

  const installmentsAppearNetBased = detectLaborInstallmentsNetBased(po, fin, tncnRate);

  const matchedPaidReqIds = new Set<string>();
  let actualPaidTotal = 0;
  let actualPaidGrossTotal = 0;

  const baseInstMeta = fin.installments.map((inst) => {
    const matchedAnyPr = allReqs.find(
      (r) =>
        r.poId === po.id &&
        (r.installmentId === inst.id ||
          (inst.linkedPaymentRequestId && r.id === inst.linkedPaymentRequestId))
    );
    const matchedPaidPr = matchedAnyPr?.status === 'PAID' ? matchedAnyPr : undefined;
    const isPaid = Boolean(inst.isPaid || matchedPaidPr);
    if (matchedPaidPr) matchedPaidReqIds.add(matchedPaidPr.id);

    const resolved = resolveLaborInstallmentGrossAndNet({
      po,
      instAmount: inst.computedAmount,
      matchedPr: matchedPaidPr ?? matchedAnyPr,
      tncnRate,
      installmentsAppearNetBased,
    });

    const paidAmountNetOrStd = isPaid ? resolved.net : 0;
    const paidAmountGross = isPaid ? resolved.gross : 0;
    if (isPaid) {
      actualPaidTotal += paidAmountNetOrStd;
      actualPaidGrossTotal += paidAmountGross;
    }

    return {
      inst,
      matchedPaidPr,
      isPaid,
      resolvedGross: resolved.gross,
      resolvedNet: resolved.net,
      resolvedTncn: resolved.tncn,
      paidAmountNetOrStd,
      paidAmountGross,
    };
  });

  // Cộng thêm mọi ĐNTT đột xuất đã PAID gắn với PO này nhưng chưa nằm trong mảng installments
  for (const r of allReqs) {
    if (r.poId !== po.id || r.status !== 'PAID' || matchedPaidReqIds.has(r.id)) continue;
    const paidAmt = Math.max(0, Math.round(r.actualPaymentAmount || r.requestedAmount || 0));
    if (paidAmt <= 0) continue;
    actualPaidTotal += paidAmt;
    if (isLabor && tncnRate > 0) {
      const storedGross = Math.max(0, Math.round(r.laborGrossAmount || 0));
      const storedGrossValid =
        storedGross > paidAmt && Math.abs(Math.round(storedGross * netRatio) - paidAmt) <= 10;
      actualPaidGrossTotal += storedGrossValid ? storedGross : Math.round(paidAmt / netRatio);
    } else {
      actualPaidGrossTotal += paidAmt;
    }
  }

  // Nguyên tắc đồng nhất hệ quy chiếu:
  // - LABOR có TNCN: Net còn lại = settlementNet - actualPaidTotal (Net trừ Net); Gross còn lại = finalSettlementGross - actualPaidGrossTotal (Gross trừ Gross)
  // - NCC/NTP VAT: Còn lại = finalSettlementGross - actualPaidTotal
  const remainingPayable =
    isLabor && tncnRate > 0
      ? Math.max(0, settlementNet - actualPaidTotal)
      : Math.max(0, finalSettlementGross - actualPaidTotal);
  const remainingPayableGross = Math.max(0, finalSettlementGross - actualPaidGrossTotal);

  const totalPercentSum = fin.installments.reduce(
    (sum, item) => sum + (Number(item.percent) || 0),
    0
  );
  const hasInvalidPercentSum = Math.abs(totalPercentSum - 100) > 0.5;
  let priorInstallmentsGrossSum = 0;
  let priorInstallmentsNetSum = 0;
  const installments: PoLiveInstallmentDisplay[] = baseInstMeta.map((meta, idx) => {
    const {
      inst,
      matchedPaidPr,
      isPaid,
      resolvedGross,
      resolvedNet,
      resolvedTncn,
      paidAmountNetOrStd,
      paidAmountGross,
    } = meta;
    const isLastInstallment = idx === baseInstMeta.length - 1;
    const shouldRecomputeFinalRemainder =
      !isPaid &&
      isLastInstallment &&
      (hasSettlementOrVariation ||
        (baseInstMeta.length >= 2 &&
          Math.abs(priorInstallmentsGrossSum + resolvedGross - finalSettlementGross) > 5));

    let displayAmount: number;
    let displayNetAmount: number;
    let displayTncnAmount: number;

    if (isPaid) {
      displayAmount = isLabor && tncnRate > 0 ? paidAmountGross : paidAmountNetOrStd;
      displayNetAmount = paidAmountNetOrStd;
      displayTncnAmount = isLabor && tncnRate > 0 ? Math.max(0, displayAmount - displayNetAmount) : 0;
    } else if (shouldRecomputeFinalRemainder) {
      // Đợt cuối (Quyết toán):
      // - Gross Đợt cuối = Tổng Gross Quyết toán - Tổng Gross các đợt trước
      // - Net Đợt cuối (LABOR TNCN) = Tổng Net Quyết toán - Tổng Net các đợt trước
      // - TNCN Đợt cuối = Gross Đợt cuối - Net Đợt cuối (tổng các đợt khớp 100% tới từng đồng!)
      displayAmount = Math.max(0, finalSettlementGross - priorInstallmentsGrossSum);
      if (isLabor && tncnRate > 0) {
        displayNetAmount = Math.max(0, settlementNet - priorInstallmentsNetSum);
        displayTncnAmount = Math.max(0, displayAmount - displayNetAmount);
      } else {
        displayNetAmount = displayAmount;
        displayTncnAmount = 0;
      }
    } else {
      displayAmount = resolvedGross;
      displayNetAmount = resolvedNet;
      displayTncnAmount = resolvedTncn;
    }

    priorInstallmentsGrossSum += displayAmount;
    priorInstallmentsNetSum += displayNetAmount;

    const rawPct = Number(inst.percent) || 0;
    const isBogusPct =
      rawPct > 100 ||
      hasInvalidPercentSum ||
      (baseContractAmount > 0 &&
        rawPct > 0 &&
        Math.abs(displayAmount - Math.round((baseContractAmount * rawPct) / 100)) > 1000 &&
        isLastInstallment);

    const isSettlementRemainderTerm =
      isLastInstallment &&
      (hasSettlementOrVariation ||
        isBogusPct ||
        (/quy[eế]t\s*to[aá]n/i.test(inst.label) &&
          (hasSettlementOrVariation || hasInvalidPercentSum)));

    const termBracketText =
      isLabor && tncnRate > 0
        ? isSettlementRemainderTerm
          ? `(Phần còn lại theo quyết toán — Gross ${displayAmount.toLocaleString('vi-VN')} / Thực chi Net ${displayNetAmount.toLocaleString('vi-VN')} VND)`
          : rawPct > 100 || rawPct <= 0
          ? `(Gross ${displayAmount.toLocaleString('vi-VN')} / Thực chi Net ${displayNetAmount.toLocaleString('vi-VN')} VND)`
          : `(${rawPct}% — Gross ${displayAmount.toLocaleString('vi-VN')} / Thực chi Net ${displayNetAmount.toLocaleString('vi-VN')} VND)`
        : isSettlementRemainderTerm
        ? `(Phần còn lại theo quyết toán — ${displayAmount.toLocaleString('vi-VN')} VND)`
        : rawPct > 100 || rawPct <= 0
        ? `(${displayAmount.toLocaleString('vi-VN')} VND)`
        : `(${rawPct}% — ${displayAmount.toLocaleString('vi-VN')} VND)`;

    return {
      ...inst,
      isPaid,
      paidDate: matchedPaidPr?.paidDate || inst.paidDate,
      voucherNumber: matchedPaidPr?.voucherNumber || inst.voucherNumber,
      displayAmount,
      displayNetAmount,
      displayTncnAmount,
      displayAmountInWords: numberToVietnameseWords(displayAmount),
      displayNetAmountInWords: numberToVietnameseWords(displayNetAmount),
      isSettlementRemainderTerm,
      termBracketText,
    };
  });

  return {
    baseContractAmount,
    addendumsTotal,
    variationAmount,
    finalSettlementGross,
    hasSettlementOrVariation,
    isLabor,
    tncnRate,
    settlementTncn,
    settlementNet,
    actualPaidTotal,
    actualPaidGrossTotal,
    remainingPayable,
    remainingPayableGross,
    remainingPayableInWords: numberToVietnameseWords(remainingPayable),
    installments,
  };
}

/**
 * Tự động tính lại Đợt cuối (Quyết toán) = Math.max(0, Tổng giá trị hiệu lực - Tổng các đợt trước đó)
 * nếu Đợt cuối chưa thanh toán. Đảm bảo tuyệt đối không bao giờ gán cả 100% giá trị quyết toán vào Đợt cuối
 * và không hiển thị tỷ lệ % ảo vượt 100%.
 */
export function recalculateFinalInstallmentForSettlement<
  T extends { amount: number; percent: number; isPaid?: boolean }
>(
  installments: T[],
  finalSettlementAmount: number | undefined | null,
  baseTotalAmount: number
): T[] {
  if (installments.length === 0) return [];
  const hasSettlement =
    typeof finalSettlementAmount === 'number' &&
    Number.isFinite(finalSettlementAmount) &&
    finalSettlementAmount >= 0;
  const effectiveTotal = hasSettlement
    ? Math.max(0, Math.round(finalSettlementAmount!))
    : Math.max(0, Math.round(baseTotalAmount || 0));

  const lastIdx = installments.length - 1;
  if (installments[lastIdx]?.isPaid) {
    return installments;
  }

  const priorSum = installments
    .slice(0, lastIdx)
    .reduce((sum, item) => sum + Math.max(0, Math.round(Number(item.amount) || 0)), 0);
  const nextLastAmount = Math.max(0, effectiveTotal - priorSum);
  const nextLastPercent =
    effectiveTotal > 0
      ? Math.min(100, Math.round((nextLastAmount / effectiveTotal) * 1000) / 10)
      : 0;

  return installments.map((item, idx) =>
    idx === lastIdx
      ? {
          ...item,
          amount: nextLastAmount,
          percent: nextLastPercent,
        }
      : item
  );
}

export interface HdgktgLiquidationSummary {
  contractGross: number;
  variationGross: number;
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
  contractData?: HdgktgContractData,
  paymentRequests?: PaymentRequest[],
  allProjectPos?: PurchaseOrder[]
): HdgktgLiquidationSummary {
  const fin = computePoFinancials(po);
  const progress = computePoLivePaymentProgress(po, paymentRequests, allProjectPos);
  const contractGross = fin.totalAmount;
  const poWithContractData = {
    ...po,
    hdgktgData: contractData ?? po.hdgktgData,
  };
  const acceptanceProposedGross =
    fin.hasFinalSettlement && typeof fin.finalSettlementAmount === 'number'
      ? fin.finalSettlementAmount
      : typeof contractData?.acceptanceProposedGross === 'number' &&
        contractData.acceptanceProposedGross > 0
      ? normalizeLaborSettlementToGross(
          poWithContractData,
          contractData.acceptanceProposedGross,
          contractGross
        )
      : progress.finalSettlementGross;
  const acceptanceApprovedGross =
    fin.hasFinalSettlement && typeof fin.finalSettlementAmount === 'number'
      ? fin.finalSettlementAmount
      : typeof contractData?.acceptanceApprovedGross === 'number' &&
        contractData.acceptanceApprovedGross > 0
      ? normalizeLaborSettlementToGross(
          poWithContractData,
          contractData.acceptanceApprovedGross,
          contractGross
        )
      : acceptanceProposedGross;
  const variationGross = acceptanceApprovedGross - contractGross;
  const deductionAmount = Math.max(
    0,
    Math.round(contractData?.liquidationDeductionAmount ?? 0)
  );
  const tncnRate = resolveLaborTncnRateForPo(poWithContractData);
  const taxableBase = Math.max(0, acceptanceApprovedGross - deductionAmount);
  const tncnWithheld = Math.round((taxableBase * tncnRate) / 100);
  const netPayable = Math.max(0, taxableBase - tncnWithheld);
  const alreadyPaid = progress.actualPaidTotal;
  const remainingPayable = Math.max(0, netPayable - alreadyPaid);

  return {
    contractGross,
    variationGross,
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
  paymentSource?: PurchaseOrder['paymentSource'];
  linkedAdvanceId?: string;
  linkedFieldProposalId?: string;
  proposalOrigin?: PurchaseOrder['proposalOrigin'];
  proposalStatus?: PurchaseOrder['proposalStatus'];
  proposalSubmittedById?: string;
  proposalSubmittedByName?: string;
  proposalSubmittedAt?: string;
  poStage?: 'PR' | 'PO';
  poIssuedByPurchasing?: boolean;
  poIssuedAt?: string;
  poIssuedById?: string;
  poIssuedByName?: string;
  poIssuedBySignatureUrl?: string;
  purchasingChecklistConfirmedAt?: string;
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
  skipContract?: boolean;
  isIndependentPackage?: boolean;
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
  actor: Pick<UserAccount, 'id' | 'name' | 'role'> & { signatureUrl?: string },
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
        (needsFormalContract(totalAmount, payload.partnerType, payload.skipContract)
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
      contractStatus: payload.skipContract ? 'COMPLETED' : 'DRAFT',
      contractPostCompletionEditedFields: [],
      contractReviewStatus: payload.skipContract ? 'APPROVED_FOR_PRINT' : 'DRAFT',
      contractApprovedForPrint: Boolean(payload.skipContract),
      skipContract: Boolean(payload.skipContract) || undefined,
      isIndependentPackage: Boolean(payload.isIndependentPackage) || undefined,
      poCategory: mapPartnerTypeToPoCategory(payload.partnerType),
      purchasingSentAt: nowIso,
      paymentStages: normalizedInstallments,
      editHistory: [],
      linkedContractorId: payload.linkedContractorId,
      isPaidFromAdvance: Boolean(
        payload.isPaidFromAdvance ||
          String(payload.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE'
      ),
      paymentSource:
        payload.isPaidFromAdvance ||
        String(payload.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE'
          ? 'SITE_ADVANCE'
          : payload.paymentSource ?? 'DIRECT_DNTT',
      linkedAdvanceId:
        payload.isPaidFromAdvance ||
        String(payload.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE'
          ? payload.linkedAdvanceId
          : undefined,
      linkedFieldProposalId: payload.linkedFieldProposalId,
      proposalOrigin: payload.proposalOrigin,
      proposalStatus: payload.proposalStatus,
      proposalSubmittedById: payload.proposalSubmittedById,
      proposalSubmittedByName: payload.proposalSubmittedByName,
      proposalSubmittedAt: payload.proposalSubmittedAt,
      ...(() => {
        const isProposalDraft =
          payload.poStage === 'PR' ||
          (payload.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
            payload.poStage !== 'PO' &&
            !payload.poIssuedByPurchasing);
        const isPurchasingOrAcctIssuer =
          actor.role === 'PURCHASING' || actor.role === 'ACCOUNTANT';
        const isDirectIssuedPo =
          !isProposalDraft &&
          (payload.poStage === 'PO' ||
            payload.poIssuedByPurchasing === true ||
            isPurchasingOrAcctIssuer);
        return {
          poStage: (payload.poStage ?? (isDirectIssuedPo ? 'PO' : 'PR')) as 'PR' | 'PO',
          poIssuedByPurchasing: payload.poIssuedByPurchasing ?? isDirectIssuedPo,
          poIssuedAt: isDirectIssuedPo ? payload.poIssuedAt ?? nowIso : undefined,
          poIssuedById: isDirectIssuedPo
            ? payload.poIssuedById ?? (isPurchasingOrAcctIssuer ? actor.id : undefined)
            : undefined,
          poIssuedByName: isDirectIssuedPo
            ? payload.poIssuedByName ?? (isPurchasingOrAcctIssuer ? actor.name : undefined)
            : undefined,
          poIssuedBySignatureUrl: isDirectIssuedPo
            ? payload.poIssuedBySignatureUrl ??
              (isPurchasingOrAcctIssuer ? actor.signatureUrl : undefined)
            : undefined,
          purchasingChecklistConfirmedAt: payload.purchasingChecklistConfirmedAt,
        };
      })(),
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
  const preservedHdgktgData: HdgktgContractData | undefined = existing.hdgktgData
    ? {
        ...existing.hdgktgData,
        partyBDob: payload.partnerDob?.trim() || existing.hdgktgData.partyBDob || '',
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
        : payload.paymentSource !== undefined
        ? String(payload.paymentSource).trim().toUpperCase() === 'SITE_ADVANCE'
        : existing.isPaidFromAdvance,
    paymentSource:
      payload.isPaidFromAdvance !== undefined
        ? payload.isPaidFromAdvance
          ? 'SITE_ADVANCE'
          : 'DIRECT_DNTT'
        : payload.paymentSource !== undefined
        ? payload.paymentSource
        : existing.paymentSource,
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
    poStage: payload.poStage ?? existing.poStage,
    poIssuedByPurchasing:
      payload.poIssuedByPurchasing ?? existing.poIssuedByPurchasing,
    poIssuedAt: payload.poIssuedAt ?? existing.poIssuedAt,
    poIssuedById: payload.poIssuedById ?? existing.poIssuedById,
    poIssuedByName: payload.poIssuedByName ?? existing.poIssuedByName,
    poIssuedBySignatureUrl:
      payload.poIssuedBySignatureUrl ?? existing.poIssuedBySignatureUrl,
    purchasingChecklistConfirmedAt:
      payload.purchasingChecklistConfirmedAt ?? existing.purchasingChecklistConfirmedAt,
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
    // Xóa bản HTML sửa tay cũ của Hợp đồng khi thông số PO thay đổi để HĐ/BBNT/BBTL luôn đồng bộ 100% theo PO
    contractInlineHtml: undefined,
    contractInlineEditedBy: undefined,
    contractInlineEditedAt: undefined,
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
    contractInlineHtml?: string;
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

  if (updates.contractInlineHtml !== undefined) {
    track(
      'contractInlineHtml',
      'Chỉnh sửa trực tiếp trên form chuẩn A4',
      existing.contractInlineHtml ? 'Đã sửa trực tiếp' : '(Mẫu chuẩn)',
      updates.contractInlineHtml ? 'Đã cập nhật nội dung trực tiếp trên form A4' : '(Khôi phục mẫu chuẩn)'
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
    contractInlineHtml:
      updates.contractInlineHtml !== undefined
        ? updates.contractInlineHtml || undefined
        : existing.contractInlineHtml,
    contractInlineEditedBy:
      updates.contractInlineHtml !== undefined
        ? updates.contractInlineHtml
          ? actor.name
          : undefined
        : existing.contractInlineEditedBy,
    contractInlineEditedAt:
      updates.contractInlineHtml !== undefined
        ? updates.contractInlineHtml
          ? nowIso
          : undefined
        : existing.contractInlineEditedAt,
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
 * Purchasing chọn "⏭️ Bỏ qua Hợp đồng (Chuyển thẳng sang ĐNTT)" cho gói vật tư nhỏ/lẻ không ký hợp đồng.
 * Đánh dấu `skipContract = true`, tắt ngay cảnh báo đỏ ở ngoài bảng & chuyển thẳng sang ĐNTT.
 */
export function skipLinkedContractOnPo(
  existingPos: PurchaseOrder[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  poId: string,
  reason = 'Bỏ qua Hợp đồng — Chỉ lập PO & Phiếu ĐNTT',
  nowIso = new Date().toISOString()
): PoMutationResult {
  const existing = existingPos.find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy PO liên kết.' };
  }
  const logItem: PoEditAuditLog = {
    id: `po-skip-ctr-${Date.now()}`,
    revisionNo: existing.revision ?? 0,
    target: 'CONTRACT',
    fieldKey: 'skipContract',
    fieldLabel: 'Bỏ qua Hợp đồng (Chuyển thẳng ĐNTT)',
    oldValue: existing.contractReviewStatus || 'DRAFT',
    newValue: reason,
    editedBy: actor.name,
    editedAt: nowIso,
  };
  const updated: PurchaseOrder = {
    ...existing,
    skipContract: true,
    skipContractReason: reason,
    skipContractByName: actor.name,
    skipContractAt: nowIso,
    contractStatus: 'COMPLETED',
    contractReviewStatus: 'APPROVED_FOR_PRINT',
    contractApprovedForPrint: true,
    contractReturnedReason: undefined,
    contractPostCompletionEditedFields: [],
    editHistory: [logItem, ...(existing.editHistory ?? [])],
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
  // Trường hợp PO đã hủy bỏ: tự động loại dòng KT-02 chưa có thanh toán để trừ ngay khỏi ngân sách/chi phí dự kiến
  if (po.status === 'CANCELLED') {
    return {
      entryId: '',
      entries: existingEntries.map((e) => {
        if (e.purchaseOrderId !== po.id) return e;
        const paidSum = (e.installments ?? []).reduce((s, inst) => s + (inst.amount || 0), 0);
        if (paidSum > 0) return e;
        return {
          ...e,
          recordState: 'DELETED' as const,
          deletedReason: po.cancelReason || 'PO đã hủy bỏ',
          deletedByName: po.cancelledByName || actor.name,
          deletedAt: po.cancelledAt || nowIso,
          updatedAt: nowIso,
        };
      }),
    };
  }

  // Trường hợp A (Tạm ứng): PO đã thanh toán bằng nguồn Tạm ứng công trường -> KHÔNG tạo dòng công nợ KT-02 trùng lặp
  if (isPurchaseOrderPaidFromSiteAdvance(po)) {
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
          !isPurchaseOrderPaidFromSiteAdvance(p) &&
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
        const pkgLive = computePoLivePaymentProgress(pkgPo, paymentRequests, posPool);
        const pkgDisp = formatPoDisplayNumber(pkgPo.poNumber, pkgPo.revision);
        for (const inst of pkgLive.installments) {
          if (!inst.isPaid) continue;
          mergedPaidPoInstallments.push({
            id: `kt02-po-${inst.id}`,
            label: `${inst.label} (${pkgDisp})`,
            amount: inst.displayAmount,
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
        tncnPercent: rootPo?.partnerType === 'LABOR' ? 0 : target.tncnPercent,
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
  const totalVariationPreTax = childVariationPreTax + fin.approvedAddendumsPreTax;
  const totalAddendumsCount = childAddendums.length + fin.approvedAddendumsCount;
  const combinedSettledAmount = fin.hasFinalSettlement
    ? fin.finalSettlementAmount!
    : 0;

  const paidPoInstallments: Kt02Installment[] = [po, ...childAddendums].flatMap(
    (pkgPo) => {
      const pkgLive = computePoLivePaymentProgress(pkgPo, paymentRequests, allProjectPos);
      const pkgDisp = formatPoDisplayNumber(pkgPo.poNumber, pkgPo.revision);
      return pkgLive.installments
        .map((i): Kt02Installment | null => {
          if (!i.isPaid) return null;
          // Đồng nhất hệ quy chiếu KT-02 (Gross): với LABOR có TNCN dùng displayAmount (Gross đã gồm 10% TNCN nộp thay),
          // tuyệt đối không lấy Net (4.000.000) trừ vào Gross (8.222.222).
          const paidAmt = Math.max(0, Math.round(i.displayAmount));
          return {
            id: `kt02-po-${i.id}`,
            label: `${i.label} (${pkgDisp})`,
            amount: paidAmt,
            date: i.paidDate || pkgPo.poDate,
            note: i.voucherNumber ? `UNC/CT: ${i.voucherNumber}` : i.dueCondition,
            approved: true,
            approvedBy: i.paidByName || actor.name,
            approvedAt: nowIso,
          };
        })
        .filter((x): x is Kt02Installment => x !== null);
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

    const updated: Kt02Entry = {
      ...target,
      purchaseOrderId: po.id,
      poNumberDisplay: poDisplay,
      category,
      vendorName: po.partnerName,
      workScope: po.workScope,
      preTaxAmount: fin.preTaxAmount,
      vatPercent: fin.vatPercent,
      tncnPercent: po.partnerType === 'LABOR' ? 0 : target.tncnPercent,
      variationAmount:
        totalAddendumsCount > 0 ? totalVariationPreTax : target.variationAmount,
      installments: mergedInstallments,
      isSettled: fin.hasFinalSettlement ? true : target.isSettled,
      settledAmount: fin.hasFinalSettlement
        ? combinedSettledAmount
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
    variationAmount: totalAddendumsCount > 0 ? totalVariationPreTax : 0,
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

// Re-export consolidated PO workflow helpers so consumers importing from `./utils/purchaseOrders`
// always resolve every PO adjustment, cancellation, addendum, proposal, and approval export.
export * from './poCancellationAndAdjustment';
export {
  applyPoAdjustmentWithRevision as adjustPurchaseOrderWithRevision,
  applyCancelPurchaseOrder as cancelPurchaseOrder,
  applyCancelFieldProposal as cancelFieldProposal,
  applyCancelContractor as cancelContractor,
  applyHardDeleteCancelledItem as hardDeleteCancelledItem,
} from './poCancellationAndAdjustment';
export * from './poAddendumWorkflow';
export * from './poProposalWorkflow';
export * from './documentApprovals';

