import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLockedPoTaxBreakdown,
  normalizePoTaxRatePercent,
} from './poTaxFormula';

test('normalizePoTaxRatePercent handles decimal, normal, and scaled rates', () => {
  assert.equal(normalizePoTaxRatePercent(0), 0);
  assert.equal(normalizePoTaxRatePercent(-5), 0);
  assert.equal(normalizePoTaxRatePercent(0.1), 10);
  assert.equal(normalizePoTaxRatePercent(0.08), 8);
  assert.equal(normalizePoTaxRatePercent(10), 10);
  assert.equal(normalizePoTaxRatePercent(8), 8);
  assert.equal(normalizePoTaxRatePercent(1000), 10);
});

test('Case 1 — LABOR TNCN 10% gross-up on 4,000,000 NET', () => {
  const res = calculateLockedPoTaxBreakdown({
    baseAmount: 4_000_000,
    partnerType: 'LABOR',
    vatRatePercent: 0,
    tncnRatePercent: 10,
  });
  assert.equal(res.mode, 'TNCN');
  assert.equal(res.netAmount, 4_000_000);
  assert.equal(res.grandTotal, 4_444_444);
  assert.equal(res.tncnAmount, 444_444);
  assert.equal(res.netAmount + res.tncnAmount, res.grandTotal);
  assert.equal(res.vatAmount, 0);
  assert.equal(res.workerPayableBase, 4_000_000);
  assert.match(res.grandTotalInWords.toLowerCase(), /bốn triệu bốn trăm bốn mươi tư nghìn bốn trăm bốn mươi tư đồng/);
});

test('Case 1 — Decimal rate 0.1 matches 10% TNCN', () => {
  const res = calculateLockedPoTaxBreakdown({
    baseAmount: 4_000_000,
    partnerType: 'LABOR',
    tncnRatePercent: 0.1,
  });
  assert.equal(res.grandTotal, 4_444_444);
  assert.equal(res.tncnAmount, 444_444);
});

test('Case 2 — VAT 8% and 10%', () => {
  const v8 = calculateLockedPoTaxBreakdown({
    baseAmount: 10_000_000,
    partnerType: 'SUPPLIER',
    vatRatePercent: 8,
    tncnRatePercent: 0,
  });
  assert.equal(v8.mode, 'VAT');
  assert.equal(v8.netAmount, 10_000_000);
  assert.equal(v8.vatAmount, 800_000);
  assert.equal(v8.grandTotal, 10_800_000);
  assert.equal(v8.workerPayableBase, 10_800_000);
  assert.equal(v8.tncnAmount, 0);

  const v10 = calculateLockedPoTaxBreakdown({
    baseAmount: 10_000_000,
    partnerType: 'SUBCONTRACTOR',
    vatRatePercent: 10,
    tncnRatePercent: 0,
  });
  assert.equal(v10.vatAmount, 1_000_000);
  assert.equal(v10.grandTotal, 11_000_000);
  assert.equal(v10.workerPayableBase, 11_000_000);
});

test('Case 3 — Tax exempt (0% VAT and 0% TNCN)', () => {
  const res = calculateLockedPoTaxBreakdown({
    baseAmount: 3_500_000,
    partnerType: 'LABOR',
    vatRatePercent: 0,
    tncnRatePercent: 0,
  });
  assert.equal(res.mode, 'NONE');
  assert.equal(res.netAmount, 3_500_000);
  assert.equal(res.grandTotal, 3_500_000);
  assert.equal(res.workerPayableBase, 3_500_000);
  assert.equal(res.vatAmount, 0);
  assert.equal(res.tncnAmount, 0);
});
