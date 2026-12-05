import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLivePaymentRequestForPo,
  buildLivePurchaseOrderFromPayload,
  buildPoPdfFilename,
  resolveUnifiedPoHeader,
} from './unifiedPoWorkspace';
import { PaymentRequest, Project, PurchaseOrder } from '../types/nikkoh';

const mockProject = {
  id: 'proj-1',
  code: 'NK-2026-001',
  name: 'Showroom Nikkoh',
  location: 'Hà Nội',
} as unknown as Project;

const actor = { id: 'u1', name: 'Nguyễn Duy Hưng' };

test('buildLivePurchaseOrderFromPayload computes Net -> Gross + 10% TNCN live for LABOR', () => {
  const livePo = buildLivePurchaseOrderFromPayload(
    {
      poNumber: '2026.12.05. NK - NK-2026-001 - NC-001',
      poDate: '2026-12-05',
      partnerType: 'LABOR',
      partnerCode: 'NC-001',
      partnerName: 'NGUYỄN VĂN HÙNG',
      partnerDob: '15/08/1988',
      partnerAttention: '',
      partnerAddress: '125 Hoàng Văn Thái, Hà Nội',
      partnerEmail: '',
      partnerMobile: '0912345678',
      partnerTaxCode: '001088001234',
      partnerRepName: '',
      partnerRepTitle: '',
      partnerIdCard: '001088001234',
      partnerIdCardDate: '20/11/2021',
      partnerIdCardPlace: 'Cục Cảnh sát QLHC về TTXH',
      refText: '',
      workScope: 'Thi công trần thạch cao',
      laborWorkItems: [
        {
          name: 'Thi công trần thạch cao',
          quantity: 1,
          unit: 'gói',
          netAmount: 4000000,
          acceptanceCriteria: 'Phẳng đẹp',
        },
      ],
      preTaxAmount: 4444444,
      vatPercent: 0,
      contractNumber: '05122026/HĐGKTG/NIKKOH-NC-001',
      installments: [
        {
          id: 'inst-1',
          label: 'Đợt 1',
          percent: 100,
          amount: 4444444,
          dueCondition: 'Sau nghiệm thu',
          paymentDays: 7,
          isPaid: false,
        },
      ],
      bankAccountNumber: '1900123456',
      bankName: 'Techcombank',
      bankAccountHolder: 'NGUYỄN VĂN HÙNG',
      startDate: '2026-12-05',
      endDate: '2026-12-20',
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      termsNote: '',
    },
    null,
    mockProject,
    actor
  );

  assert.equal(livePo.laborTotalNet, 4000000);
  assert.equal(livePo.laborTotalGross, 4444444);
  assert.equal(livePo.laborTncnTax, 444444);

  const header = resolveUnifiedPoHeader(livePo);
  assert.equal(header.partnerTitle, 'NGUYỄN VĂN HÙNG');
  assert.equal(header.categoryLabel, 'Nhân công / Tổ thợ');
  assert.equal(header.needsContract, true);
  assert.equal(header.contractLabel, 'HĐGKTG');
  assert.match(header.amountSummary, /4\.000\.000/);
  assert.match(header.amountSummary, /4\.444\.444/);
});

test('buildLivePaymentRequestForPo updates unpaid request with live PO values and preserves PAID requests', () => {
  const po = buildLivePurchaseOrderFromPayload(
    {
      id: 'po-99',
      poNumber: '2026.12.05. NK - NK-2026-001 - NC-001',
      poDate: '2026-12-05',
      partnerType: 'LABOR',
      partnerCode: 'NC-001',
      partnerName: 'TRẦN VĂN B',
      partnerAttention: '',
      partnerAddress: 'Hà Nội',
      partnerEmail: '',
      partnerMobile: '0909000111',
      partnerTaxCode: '001090001111',
      partnerRepName: '',
      partnerRepTitle: '',
      partnerIdCard: '001090001111',
      partnerIdCardDate: '10/10/2021',
      partnerIdCardPlace: 'Cục CS',
      refText: '',
      workScope: 'Sơn bả tường',
      laborWorkItems: [
        {
          name: 'Sơn bả tường',
          quantity: 1,
          unit: 'gói',
          netAmount: 9000000,
          acceptanceCriteria: 'Đều màu',
        },
      ],
      preTaxAmount: 10000000,
      vatPercent: 0,
      contractNumber: '05122026/HĐGKTG/NIKKOH-NC-002',
      installments: [
        {
          id: 'inst-1',
          label: 'Đợt 1',
          percent: 100,
          amount: 10000000,
          dueCondition: 'Nghiệm thu xong',
          paymentDays: 7,
          isPaid: false,
        },
      ],
      bankAccountNumber: '88889999',
      bankName: 'Vietcombank',
      bankAccountHolder: 'TRẦN VĂN B',
      startDate: '2026-12-05',
      endDate: '2026-12-15',
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      termsNote: '',
    },
    null,
    mockProject,
    actor
  );

  // Synthetic preview before saving
  const liveReq = buildLivePaymentRequestForPo(mockProject, po, [], 'inst-1', actor);
  assert.ok(liveReq);
  assert.equal(liveReq.partnerName, 'TRẦN VĂN B');
  assert.equal(liveReq.requestedAmount, 9000000);
  assert.equal(liveReq.bankAccountNumber, '88889999');

  // Paid request stays untouched
  const paidReq: PaymentRequest = {
    ...liveReq,
    status: 'PAID',
    requestedAmount: 5000000,
    actualPaymentAmount: 5000000,
    paidDate: '2026-12-04',
  };
  const kept = buildLivePaymentRequestForPo(mockProject, po, [paidReq], 'inst-1', actor);
  assert.equal(kept?.requestedAmount, 5000000);
  assert.equal(kept?.status, 'PAID');
});

test('buildPoPdfFilename formats yyyy.mm.dd.PO.NK-[Partner]', () => {
  const po = {
    poDate: '2026-12-05',
    partnerName: 'NGUYỄN VĂN HÙNG',
  } as PurchaseOrder;
  assert.equal(buildPoPdfFilename(po), '2026.12.05.PO.NK-NGUYỄN VĂN HÙNG');
});
