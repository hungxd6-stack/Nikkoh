// @LOCKED-CORE-FORMULA: TUYET DOI KHONG SUA DOI CONG THUC NAY
// Cong thuc chuan doc lap cho tinh Thue TNCN (To tho / Ca nhan) & VAT (NCC / Thau phu)
// cho Don dat hang (PO) va De nghi thanh toan (DNTT).

import { numberToVietnameseWords } from './vietnameseNumberWords';

export type PoTaxPartnerType = 'LABOR' | 'SUBCONTRACTOR' | 'SUPPLIER' | string;

export interface LockedPoTaxInput {
  baseAmount: number;
  partnerType?: PoTaxPartnerType;
  vatRatePercent?: number;
  tncnRatePercent?: number;
}

export interface LockedPoTaxBreakdown {
  mode: 'TNCN' | 'VAT' | 'NONE';
  netAmount: number;
  vatRatePercent: number;
  vatAmount: number;
  tncnRatePercent: number;
  tncnAmount: number;
  taxAmount: number;
  appliedRatePercent: number;
  grandTotal: number;
  workerPayableBase: number;
  grandTotalInWords: string;
}

/**
 * Chuan hoa ty le thue ve don vi phan tram (VD: 0.1 -> 10, 1000 -> 10, 10 -> 10).
 */
export function normalizePoTaxRatePercent(rawRate: number | undefined | null): number {
  const rate = Number(rawRate) || 0;
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  if (rate > 100) return rate / 100;
  if (rate > 0 && rate < 1) return rate * 100;
  return rate;
}

/**
 * Ham duy nhat da khoa cung de tinh Thue TNCN / VAT cho PO & DNTT.
 *
 * - Truong hop 1 (TNCN > 0):
 *     netAmount         = Math.round(baseAmount)
 *     grandTotal        = Math.round(netAmount / (1 - tncnRate / 100))
 *     tncnAmount        = grandTotal - netAmount   (dam bao netAmount + tncnAmount === grandTotal)
 *     workerPayableBase = netAmount
 *
 * - Truong hop 2 (VAT > 0):
 *     netAmount         = Math.round(baseAmount)
 *     vatAmount         = Math.round(netAmount * (vatRate / 100))
 *     grandTotal        = netAmount + vatAmount
 *     workerPayableBase = grandTotal
 *
 * - Truong hop 3 (Khong thue):
 *     netAmount = grandTotal = workerPayableBase = Math.round(baseAmount)
 *     vatAmount = 0, tncnAmount = 0
 */
export function calculateLockedPoTaxBreakdown(
  input: LockedPoTaxInput
): LockedPoTaxBreakdown {
  const safeBase = Number.isFinite(Number(input.baseAmount))
    ? Math.max(0, Math.round(Number(input.baseAmount)))
    : 0;
  const rawTncn = normalizePoTaxRatePercent(input.tncnRatePercent);
  const rawVat = normalizePoTaxRatePercent(input.vatRatePercent);
  const tncnRate = Math.min(99, Math.max(0, rawTncn));
  const vatRate = Math.min(100, Math.max(0, rawVat));

  // Truong hop 1: To tho / Ca nhan chiu Thue TNCN (tncnRate > 0)
  if (tncnRate > 0) {
    const netAmount = safeBase;
    const grandTotal = Math.round(netAmount / (1 - tncnRate / 100));
    const tncnAmount = grandTotal - netAmount;
    return {
      mode: 'TNCN',
      netAmount,
      vatRatePercent: 0,
      vatAmount: 0,
      tncnRatePercent: tncnRate,
      tncnAmount,
      taxAmount: tncnAmount,
      appliedRatePercent: tncnRate,
      grandTotal,
      workerPayableBase: netAmount,
      grandTotalInWords: numberToVietnameseWords(grandTotal),
    };
  }

  // Truong hop 2: Nha cung cap / Thau phu chiu Thue VAT (vatRate > 0)
  if (vatRate > 0) {
    const netAmount = safeBase;
    const vatAmount = Math.round(netAmount * (vatRate / 100));
    const grandTotal = netAmount + vatAmount;
    return {
      mode: 'VAT',
      netAmount,
      vatRatePercent: vatRate,
      vatAmount,
      tncnRatePercent: 0,
      tncnAmount: 0,
      taxAmount: vatAmount,
      appliedRatePercent: vatRate,
      grandTotal,
      workerPayableBase: grandTotal,
      grandTotalInWords: numberToVietnameseWords(grandTotal),
    };
  }

  // Truong hop 3: Khong thue
  return {
    mode: 'NONE',
    netAmount: safeBase,
    vatRatePercent: 0,
    vatAmount: 0,
    tncnRatePercent: 0,
    tncnAmount: 0,
    taxAmount: 0,
    appliedRatePercent: 0,
    grandTotal: safeBase,
    workerPayableBase: safeBase,
    grandTotalInWords: numberToVietnameseWords(safeBase),
  };
}
