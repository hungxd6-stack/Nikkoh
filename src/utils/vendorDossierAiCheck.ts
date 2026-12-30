import type { PaymentRequest, PurchaseOrder } from '../types/nikkoh';
import { analyzeAnyDocumentSmart, extractDocumentTextFast } from './aiDocumentParser';
import { computePoFinancials } from './purchaseOrders';

export type DossierCheckLevel = 'ok' | 'warn' | 'bad';

export type DossierCheckFinding = {
  level: DossierCheckLevel;
  text: string;
};

export type DossierDocSlot = 'HD' | 'PLHD' | 'PXK' | 'RECEIPT' | 'NT';

type ExtractedDossierFields = {
  documentType?: string;
  vendorName?: string;
  taxCode?: string;
  contractNumber?: string;
  poNumber?: string;
  amount?: number;
  vatPercent?: number;
  bankAccount?: string;
  date?: string;
};

function fold(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function digits(value?: string): string {
  return String(value || '').replace(/\D+/g, '');
}

function parseAmount(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const text = String(raw || '');
  const cleaned = text.replace(/[^\d]/g, '');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function amountsClose(a: number, b: number): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) <= Math.max(1000, Math.round(Math.max(a, b) * 0.01));
}

function namesClose(a?: string, b?: string): boolean {
  const left = fold(a);
  const right = fold(b);
  if (!left || !right) return false;
  return left.includes(right) || right.includes(left);
}

function extractByRules(text: string): ExtractedDossierFields {
  const tax = text.match(/\b\d{10}(?:-\d{3})?\b/);
  const bank = text.match(/\b\d{8,19}\b/);
  const amountMatch = text.match(/(\d{1,3}(?:[.\s]\d{3}){1,4}|\d{6,12})\s*(?:đ|vnd|vnđ)?/i);
  return {
    taxCode: tax?.[0],
    bankAccount: bank?.[0],
    amount: amountMatch ? parseAmount(amountMatch[1]) : undefined,
  };
}

function compareExtracted(
  slot: DossierDocSlot,
  extracted: ExtractedDossierFields,
  po: PurchaseOrder,
  dntt: PaymentRequest | undefined,
  poGross: number
): DossierCheckFinding[] {
  const findings: DossierCheckFinding[] = [];
  const dnttAmount = dntt
    ? Number(dntt.actualPaymentAmount || dntt.requestedAmount) || 0
    : 0;

  if (extracted.vendorName) {
    if (namesClose(extracted.vendorName, po.partnerName)) {
      findings.push({ level: 'ok', text: `Tên bên bán khớp PO: ${po.partnerName}.` });
    } else {
      findings.push({
        level: 'bad',
        text: `Tên trên file "${extracted.vendorName}" lệch với PO "${po.partnerName}".`,
      });
    }
  } else {
    findings.push({ level: 'warn', text: 'Chưa đọc được tên bên bán trên file.' });
  }

  if (extracted.taxCode && po.partnerTaxCode) {
    if (digits(extracted.taxCode) === digits(po.partnerTaxCode)) {
      findings.push({ level: 'ok', text: `MST khớp PO: ${po.partnerTaxCode}.` });
    } else {
      findings.push({
        level: 'bad',
        text: `MST trên file ${extracted.taxCode} lệch với PO ${po.partnerTaxCode}.`,
      });
    }
  }

  if (extracted.contractNumber && po.contractNumber) {
    if (fold(extracted.contractNumber).includes(fold(po.contractNumber)) || fold(po.contractNumber).includes(fold(extracted.contractNumber))) {
      findings.push({ level: 'ok', text: `Số hợp đồng khớp PO: ${po.contractNumber}.` });
    } else {
      findings.push({
        level: 'warn',
        text: `Số hợp đồng trên file "${extracted.contractNumber}" khác PO "${po.contractNumber}".`,
      });
    }
  }

  if (extracted.poNumber && po.poNumber) {
    if (fold(extracted.poNumber).includes(fold(po.poNumber)) || fold(po.poNumber).includes(fold(extracted.poNumber))) {
      findings.push({ level: 'ok', text: `Số PO trên file khớp ${po.poNumber}.` });
    } else {
      findings.push({
        level: 'warn',
        text: `Số PO trên file "${extracted.poNumber}" khác ${po.poNumber}.`,
      });
    }
  }

  if (extracted.amount) {
    const target = slot === 'RECEIPT' || slot === 'NT' ? dnttAmount || poGross : poGross;
    const targetLabel = slot === 'RECEIPT' || slot === 'NT' ? 'ĐNTT / PO' : 'PO';
    if (amountsClose(extracted.amount, target) || amountsClose(extracted.amount, poGross) || (dnttAmount > 0 && amountsClose(extracted.amount, dnttAmount))) {
      findings.push({
        level: 'ok',
        text: `Số tiền trên file khớp ${targetLabel}.`,
      });
    } else {
      findings.push({
        level: 'bad',
        text: `Số tiền trên file ${extracted.amount.toLocaleString('vi-VN')} lệch với PO ${poGross.toLocaleString('vi-VN')}${
          dnttAmount ? ` và ĐNTT ${dnttAmount.toLocaleString('vi-VN')}` : ''
        }.`,
      });
    }
  } else {
    findings.push({ level: 'warn', text: 'Chưa đọc được số tiền trên file để đối chiếu.' });
  }

  if (extracted.bankAccount && (po.bankAccountNumber || dntt?.bankAccountNumber)) {
    const expected = dntt?.bankAccountNumber || po.bankAccountNumber;
    if (digits(extracted.bankAccount) === digits(expected)) {
      findings.push({ level: 'ok', text: `Số tài khoản khớp hồ sơ: ${expected}.` });
    } else {
      findings.push({
        level: 'bad',
        text: `Số tài khoản trên file ${extracted.bankAccount} lệch với hồ sơ ${expected}.`,
      });
    }
  }

  if (findings.every((item) => item.level !== 'bad') && findings.some((item) => item.level === 'ok')) {
    findings.unshift({ level: 'ok', text: 'AI đã đối chiếu file với PO và ĐNTT đang mở.' });
  } else if (findings.some((item) => item.level === 'bad')) {
    findings.unshift({ level: 'bad', text: 'Có điểm lệch giữa file vừa thả với PO hoặc ĐNTT.' });
  }

  return findings;
}

export async function checkVendorDossierFile(params: {
  file: File;
  slot: DossierDocSlot;
  po: PurchaseOrder;
  dntt?: PaymentRequest;
  onProgress?: (message: string) => void;
}): Promise<{ findings: DossierCheckFinding[]; usedAi: boolean }> {
  const { file, slot, po, dntt, onProgress } = params;
  const poGross = computePoFinancials(po).combinedTotalAmount || computePoFinancials(po).totalAmount;
  onProgress?.('Đang đọc file...');

  let extracted: ExtractedDossierFields = {};
  let usedAi = false;

  try {
    const fast = await extractDocumentTextFast(file);
    if (fast.documentText) extracted = extractByRules(fast.documentText);
  } catch {
    // keep going with AI
  }

  try {
    onProgress?.('AI đang đối chiếu với PO và ĐNTT...');
    const ai = await analyzeAnyDocumentSmart<ExtractedDossierFields>({
      file,
      fastMode: true,
      prompt: `Đọc chứng từ tiếng Việt loại ${slot} (hợp đồng, phụ lục, phiếu xuất kho, biên lai hoặc nghiệm thu).
Trả JSON với các khóa: documentType, vendorName, taxCode, contractNumber, poNumber, amount (số, không dấu chấm), vatPercent, bankAccount, date.
PO đang đối chiếu: số ${po.poNumber}, bên bán ${po.partnerName}, MST ${po.partnerTaxCode || ''}, HĐ ${po.contractNumber || ''}, giá trị gồm thuế khoảng ${poGross}.
ĐNTT đang đối chiếu: ${dntt ? `${dntt.requestNumber}, số tiền ${dntt.actualPaymentAmount || dntt.requestedAmount}, người nhận ${dntt.beneficiaryName}` : 'chưa có ĐNTT'}.
Chỉ lấy số liệu có trên file. Không bịa.`,
      responseSchema: {
        type: 'object',
        properties: {
          documentType: { type: 'string' },
          vendorName: { type: 'string' },
          taxCode: { type: 'string' },
          contractNumber: { type: 'string' },
          poNumber: { type: 'string' },
          amount: { type: 'number' },
          vatPercent: { type: 'number' },
          bankAccount: { type: 'string' },
          date: { type: 'string' },
        },
      },
    });
    if (ai.ok && ai.data) {
      usedAi = true;
      extracted = {
        ...extracted,
        ...ai.data,
        amount: parseAmount(ai.data.amount) ?? extracted.amount,
      };
    } else if (ai.extractedText) {
      extracted = { ...extractByRules(ai.extractedText), ...extracted };
    }
  } catch {
    // rule-based findings still apply
  }

  return {
    findings: compareExtracted(slot, extracted, po, dntt, poGross),
    usedAi,
  };
}
