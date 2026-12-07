import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countExtractedQuotationFields,
  parsePaymentInstallmentsFromText,
  sanitizeExtractedQuotationData,
  validateProposalRequiredFields,
} from './quotationOcr';
import {
  buildDraftPoPayloadFromSmartProposal,
  groupPartnerPosAndDocs,
  resolveThreeStepProgress,
} from './poProposalWorkflow';
import { Project, PurchaseOrder } from '../types/nikkoh';

const mockProject = {
  id: 'p-1',
  code: 'NK-2026-100',
  name: 'Showroom Orion',
  location: 'Hà Nội',
  startDate: '2026-12-05',
  endDate: '2027-02-05',
  purchaseOrders: [],
  paymentRequests: [],
} as unknown as Project;

test('sanitizeExtractedQuotationData parses Vietnamese numbers and derives totals from items', () => {
  const res = sanitizeExtractedQuotationData({
    partnerName: 'Công ty TNHH Nội thất An Phát',
    contactName: 'Nguyễn Minh Quân',
    phone: '0904 123 456',
    taxCodeOrId: '0108 999 888',
    vatPercent: 8,
    items: [
      { name: 'Vách gỗ MDF chống ẩm', quantity: 10, unit: 'm2', unitPrice: '1.200.000' },
      { name: 'Thi công lắp đặt', quantity: 1, unit: 'gói', totalAmount: '3.000.000' },
    ],
    bankAccountNumber: '1900 888 999',
    bankName: 'Techcombank CN Hoàn Kiếm',
  });

  assert.equal(res.partnerName, 'Công ty TNHH Nội thất An Phát');
  assert.equal(res.taxCodeOrId, '0108999888');
  assert.equal(res.items.length, 2);
  assert.equal(res.preTaxAmount, 15000000);
  assert.equal(res.vatAmount, 1200000);
  assert.equal(res.totalAmount, 16200000);
  assert.equal(countExtractedQuotationFields(res) >= 7, true);
});

test('validateProposalRequiredFields enforces strict rules for SUBCONTRACTOR and LABOR', () => {
  const subMissing = validateProposalRequiredFields({
    partnerType: 'SUBCONTRACTOR',
    partnerName: 'Thầu A',
    phone: '',
    contactName: '',
    workScope: 'Điện nhẹ',
    amount: 0,
    idCardNumber: '',
    idCardFrontUrl: '',
    idCardBackUrl: '',
  });
  assert.equal(subMissing.ok, false);
  assert.equal(subMissing.missingKeys.has('phone'), true);
  assert.equal(subMissing.missingKeys.has('contactName'), true);
  assert.equal(subMissing.missingKeys.has('amount'), true);

  const laborMissing = validateProposalRequiredFields({
    partnerType: 'LABOR',
    partnerName: 'NGUYỄN VĂN HÙNG',
    phone: '0912345678',
    contactName: '',
    workScope: 'Trần thạch cao',
    amount: 4000000,
    idCardNumber: '12345',
    idCardFrontUrl: '',
    idCardBackUrl: 'https://example.com/back.png',
  });
  assert.equal(laborMissing.ok, false);
  assert.equal(laborMissing.missingKeys.has('idCardNumber'), true);
  assert.equal(laborMissing.missingKeys.has('idCardFrontUrl'), true);
  assert.equal(laborMissing.missingKeys.has('contactName'), false);

  const laborOk = validateProposalRequiredFields({
    partnerType: 'LABOR',
    partnerName: 'NGUYỄN VĂN HÙNG',
    phone: '0912345678',
    contactName: '',
    workScope: 'Trần thạch cao',
    amount: 4000000,
    idCardNumber: '001088001234',
    idCardFrontUrl: 'https://example.com/front.png',
    idCardBackUrl: 'https://example.com/back.png',
  });
  assert.equal(laborOk.ok, true);
});

test('buildDraftPoPayloadFromSmartProposal generates DRAFT_FROM_PROPOSAL with Net -> Gross for LABOR', () => {
  const payload = buildDraftPoPayloadFromSmartProposal(mockProject, {
    partnerType: 'LABOR',
    partnerName: 'NGUYỄN VĂN HÙNG',
    contactName: '',
    phone: '0912345678',
    email: '',
    address: '125 Hoàng Văn Thái, Hà Nội',
    taxCode: '',
    partnerDob: '15/08/1988',
    idCardNumber: '001088001234',
    idCardDate: '20/11/2021',
    idCardPlace: 'Cục CS QLHC',
    idCardFrontUrl: 'https://example.com/f.png',
    idCardBackUrl: 'https://example.com/b.png',
    bankAccountNumber: '1900123456',
    bankName: 'Techcombank',
    bankAccountHolder: 'NGUYỄN VĂN HÙNG',
    workScope: 'Trần thạch cao',
    preTaxAmount: 4000000,
    vatPercent: 0,
    laborItems: [
      {
        name: 'Trần thạch cao',
        quantity: 1,
        unit: 'gói',
        netAmount: 4000000,
        acceptanceCriteria: 'Phẳng đẹp',
      },
    ],
    quotationItems: [],
    submittedById: 'u-pm',
    submittedByName: 'PM Test',
  });

  assert.equal(payload.proposalOrigin, 'DRAFT_FROM_PROPOSAL');
  assert.equal(payload.proposalStatus, 'PENDING_PURCHASING');
  assert.equal(payload.laborTotalNet, 4000000);
  assert.equal(payload.laborTotalGross, 4444444);
  assert.equal(payload.laborTncnTax, 444444);
  assert.equal(payload.preTaxAmount, 4444444);
  assert.equal(payload.partnerTaxCode, '001088001234');
});

test('resolveThreeStepProgress shows NEEDS_INFO status when Purchasing requests missing info', () => {
  const po = {
    id: 'po-1',
    partnerType: 'LABOR',
    preTaxAmount: 4444444,
    vatPercent: 0,
    status: 'DRAFT',
    contractStatus: 'DRAFT',
    proposalOrigin: 'DRAFT_FROM_PROPOSAL',
    proposalStatus: 'NEEDS_INFO',
    installments: [],
  } as unknown as PurchaseOrder;

  const progress = resolveThreeStepProgress(po, []);
  assert.equal(progress.poState, 'warning');
  assert.equal(progress.statusTone, 'rose');
  assert.match(progress.statusText, /Chờ PM\/GS bổ sung thông tin/);
});

test('groupPartnerPosAndDocs groups original PO and its addenda together', () => {
  const rootPo = {
    id: 'po-root',
    partnerType: 'SUBCONTRACTOR',
    partnerName: 'Công ty An Phát',
    preTaxAmount: 20000000,
    vatPercent: 8,
    installments: [],
    createdAt: '2026-12-01T00:00:00Z',
  } as unknown as PurchaseOrder;
  const addendumPo = {
    id: 'po-add-1',
    parentPoId: 'po-root',
    isAddendum: true,
    partnerType: 'SUBCONTRACTOR',
    partnerName: 'Công ty An Phát',
    preTaxAmount: 6000000,
    vatPercent: 8,
    installments: [],
    createdAt: '2026-12-02T00:00:00Z',
  } as unknown as PurchaseOrder;

  const grouped = groupPartnerPosAndDocs(
    { ...mockProject, purchaseOrders: [addendumPo, rootPo], paymentRequests: [] },
    { primaryPoId: 'po-root' }
  );
  assert.equal(grouped.pos.length, 2);
  assert.equal(grouped.pos[0].id, 'po-root');
  assert.equal(grouped.pos[1].id, 'po-add-1');
  assert.equal(grouped.contracts.length, 2);
});

test('parsePaymentInstallmentsFromText converts Vietnamese payment schedule into structured PO installments', () => {
  const twoStage = parsePaymentInstallmentsFromText(
    'Tạm ứng 40% khi ký hợp đồng, thanh toán 60% còn lại sau khi nghiệm thu',
    100000000
  );
  assert.ok(twoStage);
  assert.equal(twoStage?.length, 2);
  assert.equal(twoStage?.[0].percent, 40);
  assert.equal(twoStage?.[0].amount, 40000000);
  assert.equal(twoStage?.[1].percent, 60);
  assert.equal(twoStage?.[1].amount, 60000000);

  const invalid = parsePaymentInstallmentsFromText('Tạm ứng 30%, đợt 2 30%', 100000000);
  assert.equal(invalid, null);
});

