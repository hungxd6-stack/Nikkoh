import type { PoPartnerType } from '../types/nikkoh.ts';

export interface QuotationExtractedItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalAmount: number;
}

export interface ExtractedQuotationData {
  partnerName: string;
  contactName: string;
  address: string;
  taxCodeOrId: string;
  phone: string;
  email: string;
  refCode: string;
  items: QuotationExtractedItem[];
  preTaxAmount: number;
  vatPercent: number;
  vatAmount: number;
  totalAmount: number;
  paymentTerms: string;
  bankAccountNumber: string;
  bankName: string;
  bankAccountHolder: string;
  notes: string;
}

function cleanText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (/^(null|none|n\/a|không rõ|không có|-+)$/i.test(trimmed)) return '';
  return trimmed;
}

function cleanNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^\d.,-]/g, '').trim();
    if (!cleaned) return 0;
    // Handle Vietnamese formatting like 4.000.000 or 4,000,000
    const normalized =
      (cleaned.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(cleaned)
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
    const num = Number(normalized);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }
  return 0;
}

function cleanQuantity(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const num = Number(raw.replace(',', '.').replace(/[^\d.]/g, ''));
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 1;
}

export function sanitizeExtractedQuotationData(
  raw: Record<string, unknown> | null | undefined
): ExtractedQuotationData {
  const rawItems = Array.isArray(raw?.items) ? raw!.items : [];
  const items: QuotationExtractedItem[] = rawItems
    .map((item, idx) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const name = cleanText(obj.name);
      if (!name) return null;
      const quantity = cleanQuantity(obj.quantity);
      const unit = cleanText(obj.unit) || 'gói';
      let unitPrice = cleanNumber(obj.unitPrice);
      let totalAmount = cleanNumber(obj.totalAmount);
      if (totalAmount === 0 && unitPrice > 0) {
        totalAmount = Math.round(unitPrice * quantity);
      } else if (unitPrice === 0 && totalAmount > 0 && quantity > 0) {
        unitPrice = Math.round(totalAmount / quantity);
      }
      return {
        id: `qi-${Date.now()}-${idx}`,
        name,
        quantity,
        unit,
        unitPrice,
        totalAmount,
      };
    })
    .filter((x): x is QuotationExtractedItem => x !== null);

  const itemsSum = items.reduce((s, it) => s + it.totalAmount, 0);
  let preTaxAmount = cleanNumber(raw?.preTaxAmount);
  const vatPercentRaw = Number(raw?.vatPercent);
  let vatPercent =
    Number.isFinite(vatPercentRaw) && vatPercentRaw >= 0 && vatPercentRaw <= 20
      ? Math.round(vatPercentRaw)
      : 0;
  let vatAmount = cleanNumber(raw?.vatAmount);
  let totalAmount = cleanNumber(raw?.totalAmount);

  if (preTaxAmount === 0 && itemsSum > 0) {
    preTaxAmount = itemsSum;
  }
  if (vatPercent === 0 && preTaxAmount > 0 && vatAmount > 0) {
    const inferred = Math.round((vatAmount / preTaxAmount) * 100);
    if ([5, 8, 10].includes(inferred)) vatPercent = inferred;
  }
  if (vatAmount === 0 && preTaxAmount > 0 && vatPercent > 0) {
    vatAmount = Math.round((preTaxAmount * vatPercent) / 100);
  }
  if (totalAmount === 0 && preTaxAmount > 0) {
    totalAmount = preTaxAmount + vatAmount;
  }
  if (preTaxAmount === 0 && totalAmount > 0) {
    preTaxAmount = vatPercent > 0 ? Math.round(totalAmount / (1 + vatPercent / 100)) : totalAmount;
  }

  return {
    partnerName: cleanText(raw?.partnerName),
    contactName: cleanText(raw?.contactName),
    address: cleanText(raw?.address),
    taxCodeOrId: cleanText(raw?.taxCodeOrId).replace(/\s+/g, ''),
    phone: cleanText(raw?.phone),
    email: cleanText(raw?.email),
    refCode: cleanText(raw?.refCode),
    items,
    preTaxAmount,
    vatPercent,
    vatAmount,
    totalAmount,
    paymentTerms: cleanText(raw?.paymentTerms),
    bankAccountNumber: cleanText(raw?.bankAccountNumber).replace(/\s+/g, ''),
    bankName: cleanText(raw?.bankName),
    bankAccountHolder: cleanText(raw?.bankAccountHolder),
    notes: cleanText(raw?.notes),
  };
}

export interface ParsedPaymentInstallmentHint {
  label: string;
  percent: number;
  amount: number;
  dueCondition: string;
  paymentDays: number;
}

/**
 * Tự động phân tích chuỗi điều kiện thanh toán từ báo giá (VD: "Tạm ứng 50%, thanh toán 50% sau khi giao hàng")
 * thành các đợt thanh toán chuẩn nếu tổng % = 100%.
 */
export function parsePaymentInstallmentsFromText(
  paymentTerms: string,
  totalAmount: number
): ParsedPaymentInstallmentHint[] | null {
  const text = (paymentTerms || '').trim();
  if (!text) return null;

  const pctMatches = Array.from(text.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g))
    .map((m) => Number(m[1].replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);

  if (pctMatches.length === 0 || pctMatches.length > 5) return null;

  const sum = pctMatches.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 100) > 0.5) return null;

  const safeTotal = Math.max(0, Math.round(totalAmount));
  if (pctMatches.length === 1 && Math.abs(pctMatches[0] - 100) <= 0.5) {
    return [
      {
        label: 'Đợt 1 - Thanh toán 100%',
        percent: 100,
        amount: safeTotal,
        dueCondition: text,
        paymentDays: 7,
      },
    ];
  }

  let runningAmount = 0;
  return pctMatches.map((pct, idx) => {
    const isLast = idx === pctMatches.length - 1;
    const amount = isLast
      ? Math.max(0, safeTotal - runningAmount)
      : Math.round((safeTotal * pct) / 100);
    runningAmount += amount;
    const label =
      idx === 0
        ? `Đợt 1 - Tạm ứng (${pct}%)`
        : isLast
        ? `Đợt ${idx + 1} - Quyết toán (${pct}%)`
        : `Đợt ${idx + 1} - Thanh toán (${pct}%)`;
    return {
      label,
      percent: pct,
      amount,
      dueCondition: text,
      paymentDays: isLast ? 15 : 7,
    };
  });
}

export function countExtractedQuotationFields(data: ExtractedQuotationData): number {
  let count = 0;
  if (data.partnerName) count++;
  if (data.phone) count++;
  if (data.address) count++;
  if (data.taxCodeOrId) count++;
  if (data.email) count++;
  if (data.contactName) count++;
  if (data.refCode) count++;
  if (data.items.length > 0) count++;
  if (data.preTaxAmount > 0 || data.totalAmount > 0) count++;
  if (data.paymentTerms) count++;
  if (data.bankAccountNumber) count++;
  if (data.bankName) count++;
  return count;
}

export type ProposalRequiredFieldKey =
  | 'partnerName'
  | 'phone'
  | 'contactName'
  | 'amount'
  | 'idCardNumber'
  | 'idCardFrontUrl'
  | 'idCardBackUrl'
  | 'workScope';

export interface ProposalValidationInput {
  partnerType: PoPartnerType;
  partnerName: string;
  phone: string;
  contactName: string;
  workScope: string;
  amount: number; // preTax for SUB/SUPPLIER, totalNet for LABOR
  idCardNumber: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
}

export interface ProposalMissingField {
  key: ProposalRequiredFieldKey;
  label: string;
}

export function validateProposalRequiredFields(
  input: ProposalValidationInput
): { ok: boolean; missing: ProposalMissingField[]; missingKeys: Set<ProposalRequiredFieldKey> } {
  const missing: ProposalMissingField[] = [];
  const name = (input.partnerName || '').trim();
  const phone = (input.phone || '').replace(/\s+/g, '');
  const contact = (input.contactName || '').trim();
  const scope = (input.workScope || '').trim();
  const idDigits = (input.idCardNumber || '').replace(/\D/g, '');

  if (!name) {
    missing.push({
      key: 'partnerName',
      label:
        input.partnerType === 'LABOR'
          ? 'Họ và tên người nhận khoán'
          : 'Tên đơn vị / nhà cung cấp',
    });
  }
  if (!phone || phone.length < 8) {
    missing.push({ key: 'phone', label: 'Số điện thoại liên hệ' });
  }
  if (input.partnerType !== 'LABOR' && !contact) {
    missing.push({ key: 'contactName', label: 'Người liên hệ' });
  }
  if (!scope) {
    missing.push({ key: 'workScope', label: 'Nội dung / hạng mục công việc' });
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    missing.push({
      key: 'amount',
      label:
        input.partnerType === 'LABOR'
          ? 'Tiền thực trả cho thợ (Net > 0)'
          : 'Giá trị báo giá / đặt hàng (> 0)',
    });
  }
  if (input.partnerType === 'LABOR') {
    if (idDigits.length !== 12) {
      missing.push({ key: 'idCardNumber', label: 'Số CCCD (đủ 12 số)' });
    }
    if (!(input.idCardFrontUrl || '').trim()) {
      missing.push({ key: 'idCardFrontUrl', label: 'Ảnh CCCD mặt trước' });
    }
    if (!(input.idCardBackUrl || '').trim()) {
      missing.push({ key: 'idCardBackUrl', label: 'Ảnh CCCD mặt sau' });
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    missingKeys: new Set(missing.map((m) => m.key)),
  };
}
