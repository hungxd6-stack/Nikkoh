import test from 'node:test';
import assert from 'node:assert/strict';
import type { PaymentRequest, PurchaseOrder } from '../types/nikkoh';
import {
  buildPoWorkbookSheets,
  findPoWorkbookSheet,
  formatAddendumSheetLabel,
  formatDnttTabLabel,
  formatPoSheetLabel,
  sheetsForVendor,
} from './poWorkbookSheets';

function po(partial: Partial<PurchaseOrder> & Pick<PurchaseOrder, 'id' | 'poNumber' | 'partnerName'>): PurchaseOrder {
  return {
    poDate: '2026-12-03',
    partnerType: 'SUPPLIER',
    partnerCode: 'DIEN',
    workScope: 'Thiết bị điện',
    preTaxAmount: 1000,
    vatPercent: 0,
    installments: [],
    status: 'COMPLETED',
    revision: 0,
    ...partial,
  } as PurchaseOrder;
}

function dntt(
  partial: Partial<PaymentRequest> & Pick<PaymentRequest, 'id' | 'poId' | 'installmentOrder'>
): PaymentRequest {
  return {
    requestNumber: `DNTT-${partial.id}`,
    installmentId: `inst-${partial.id}`,
    installmentLabel: `Đợt ${partial.installmentOrder}`,
    partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
    requestedAmount: 100,
    actualPaymentAmount: 100,
    status: 'DRAFT',
    ...partial,
  } as PaymentRequest;
}

test('Perfect Home workbook lists PO-03, PO-08 and each DNTT as its own sheet', () => {
  const sheets = buildPoWorkbookSheets({
    purchaseOrders: [
      po({
        id: 'po-03',
        poNumber: '2026.12.03. NK - NK-2026-969 - DIEN - 03',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        poDate: '2026-12-03',
        preTaxAmount: 4813992,
      }),
      po({
        id: 'po-08',
        poNumber: '2026.12.22. NK - NK-2026-969 - DIEN - 08',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        poDate: '2026-12-22',
        workScope: 'vật tư điện',
        preTaxAmount: 14585104,
      }),
    ],
    paymentRequests: [
      dntt({ id: 'd01-03', poId: 'po-03', installmentOrder: 1, status: 'PAID', requestedAmount: 4813992 }),
      dntt({ id: 'd01-08', poId: 'po-08', installmentOrder: 1, requestedAmount: 4375531 }),
      dntt({ id: 'd02-08', poId: 'po-08', installmentOrder: 2, requestedAmount: 10209573 }),
    ],
  });

  assert.deepEqual(
    sheets.map((sheet) => sheet.label),
    ['PO-03', 'PO-03 · ĐNTT lần 1', 'PO-08', 'PO-08 · ĐNTT lần 1', 'PO-08 · ĐNTT lần 2']
  );
  assert.equal(sheetsForVendor(sheets, sheets[0].vendorKey).length, 5);
  assert.equal(findPoWorkbookSheet(sheets, { poId: 'po-08' })?.label, 'PO-08');
  assert.equal(
    findPoWorkbookSheet(sheets, { paymentRequestId: 'd02-08' })?.label,
    'PO-08 · ĐNTT lần 2'
  );
  assert.match(sheets.find((sheet) => sheet.poId === 'po-08' && sheet.kind === 'PO')!.searchText, /DIEN - 08/);
});

test('same PO sequence on two vendors still uses the PO sheet name', () => {
  const sheets = buildPoWorkbookSheets({
    purchaseOrders: [
      po({
        id: 'long',
        poNumber: '2026.12.03. NK - NK-2026-969 - LONG - 05',
        partnerName: 'LONG ANH',
        partnerCode: 'LONG',
      }),
      po({
        id: 'thinh',
        poNumber: '2026.12.03. NK - NK-2026-969 - THINH - 05',
        partnerName: 'NAM THINH',
        partnerCode: 'THINH',
      }),
    ],
    paymentRequests: [],
  });
  assert.deepEqual(
    sheets.map((sheet) => sheet.label),
    ['PO-05', 'PO-05']
  );
});

test('cancelled PO-09 keeps the PO sheet name and marks it cancelled', () => {
  const sheets = buildPoWorkbookSheets({
    purchaseOrders: [
      po({
        id: 'an-09',
        poNumber: '2026.12.20. NK - NK-2026-969 - AN - 09',
        partnerName: 'THIEN AN',
        partnerCode: 'AN',
      }),
      po({
        id: 'ncc-09',
        poNumber: '2026.12.25. NK - NK-2026-969 - NCC - 09',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        partnerCode: 'DIEN',
        status: 'CANCELLED',
      }),
    ],
    paymentRequests: [],
  });
  assert.deepEqual(
    sheets.map((sheet) => sheet.label),
    ['PO-09', 'PO-09 · Đã hủy']
  );
});

test('vendor dossier sheet tabs name PO, addendum and DNTT like Excel', () => {
  const po08 = po({
    id: 'po-08',
    poNumber: '2026.12.22. NK - NK-2026-969 - DIEN - 08',
    partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
  });
  assert.equal(formatPoSheetLabel(po08, [po08]), 'PO-08');
  const thinh = po({
    id: 'thinh',
    poNumber: '2026.12.03. NK - NK-2026-969 - THINH - 05',
    partnerName: 'NAM THINH',
    partnerCode: 'THINH',
  });
  const long = po({
    id: 'long',
    poNumber: '2026.12.03. NK - NK-2026-969 - LONG - 05',
    partnerName: 'LONG ANH',
    partnerCode: 'LONG',
  });
  assert.equal(formatPoSheetLabel(thinh, [thinh]), 'PO-05');
  assert.equal(formatPoSheetLabel(long, [long]), 'PO-05');
  assert.equal(
    formatAddendumSheetLabel(po08, { addendumPoNumber: '2026.12.22. NK - NK-2026-969 - DIEN - 08-PS01' }, [po08], 0),
    'PO-08-PS1'
  );
  assert.equal(formatDnttTabLabel(dntt({ id: 'd1', poId: 'po-08', installmentOrder: 1 })), 'ĐNTT-1');
  assert.equal(formatDnttTabLabel(dntt({ id: 'd2', poId: 'po-08', installmentOrder: 2 })), 'ĐNTT-2');
});
