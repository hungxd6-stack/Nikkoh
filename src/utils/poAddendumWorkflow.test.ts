import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDirectlyCreateAddendumPo,
  canInitiatePoOrAddendumProposal,
} from './permissions';
import {
  buildAddendumContractNumber,
  buildAddendumPoNumber,
  computePartnerAddendumKt02Summary,
  isPoFullyPaid,
  resolveAddendumRouting,
  resolveDnttDisbursementLabel,
  resolvePoDisbursementLabel,
} from './poAddendumWorkflow';
import { syncPurchaseOrderToKt02 } from './purchaseOrders';
import { computeKt02RowMetrics } from './kt02';
import { PurchaseOrder, UserAccount } from '../types/nikkoh';

const actorAdmin = {
  id: 'u-admin',
  name: 'Giám đốc',
  email: 'admin@nikkoh.vn',
  role: 'SUPER_ADMIN',
} as UserAccount;

function makePo(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id: 'po-root-1',
    poNumber: '2026.12.06.NK-PRJ-MINH-00',
    revision: 0,
    poDate: '2026-12-06',
    partnerType: 'SUBCONTRACTOR',
    partnerCode: 'MINH',
    partnerName: 'Công ty TNHH Kính Minh Anh',
    partnerAttention: 'Mr Minh',
    partnerAddress: 'Hà Nội',
    partnerEmail: '',
    partnerMobile: '0904123456',
    partnerTaxCode: '0107745077',
    refText: '',
    workScope: 'Thi công vách kính cường lực',
    preTaxAmount: 100_000_000,
    vatPercent: 8,
    contractNumber: '0612/2026/HĐTC/NIKKOH-MINH',
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 - Tạm ứng',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Sau ký HĐ',
        isPaid: false,
      },
      {
        id: 'inst-2',
        label: 'Đợt 2 - Quyết toán',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Sau nghiệm thu',
        isPaid: false,
      },
    ],
    bankAccountNumber: '190012345678',
    bankName: 'Techcombank',
    bankAccountHolder: 'Công ty TNHH Kính Minh Anh',
    startDate: '2026-12-06',
    endDate: '2027-01-06',
    warrantyMode: 'RETENTION',
    warrantyRetentionPercent: 5,
    warrantyMonths: 12,
    status: 'COMPLETED',
    postCompletionEditedFields: [],
    contractStatus: 'COMPLETED',
    contractPostCompletionEditedFields: [],
    editHistory: [],
    linkedContractorId: 'c-minh',
    createdById: 'u-admin',
    createdByName: 'Giám đốc',
    createdByRole: 'SUPER_ADMIN',
    createdAt: '2026-12-06T00:00:00Z',
    updatedAt: '2026-12-06T00:00:00Z',
    ...overrides,
  };
}

test('PURCHASING cannot self-initiate addendum proposals; only PM, SITE_SUPERVISOR, SUPER_ADMIN can', () => {
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'PM' }), true);
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'SITE_SUPERVISOR' }), true);
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'SUPER_ADMIN' }), true);
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'PURCHASING' }), false);
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'ACCOUNTANT' }), false);
  assert.equal(canInitiatePoOrAddendumProposal({ role: 'PROJECT_DIRECTOR' }), false);

  // Only SUPER_ADMIN can bypass proposal to create addendum directly
  assert.equal(canDirectlyCreateAddendumPo({ role: 'SUPER_ADMIN' }), true);
  assert.equal(canDirectlyCreateAddendumPo({ role: 'PURCHASING' }), false);
  assert.equal(canDirectlyCreateAddendumPo({ role: 'PM' }), false);
});

test('Case A: 100% paid PO routes addendum to a brand-new independent package (PO-02)', () => {
  const paidRoot = makePo({
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 100,
        amount: 108_000_000,
        dueCondition: 'Hoàn tất',
        isPaid: true,
        paidDate: '2026-12-05',
      },
    ],
  });
  assert.equal(isPoFullyPaid(paidRoot, []), true);
  assert.equal(resolvePoDisbursementLabel(paidRoot, []), 'Đã tất toán');

  const routing = resolveAddendumRouting(
    { purchaseOrders: [paidRoot], paymentRequests: [] },
    { partnerName: 'Công ty TNHH Kính Minh Anh', linkedContractorId: 'c-minh' }
  );
  assert.equal(routing.mode, 'NEW_INDEPENDENT_PACKAGE');
  assert.equal(routing.isAddendum, false);
  assert.equal(routing.rootPo, null);
  assert.equal(routing.packageSequence, 2);
});

test('Case B: unpaid or partially paid PO routes addendum to ATTACH_ADDENDUM with PL01 contract number', () => {
  const partialRoot = makePo({
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Sau ký',
        isPaid: true,
        paidDate: '2026-12-05',
      },
      {
        id: 'inst-2',
        label: 'Đợt 2',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Nghiệm thu',
        isPaid: false,
      },
    ],
  });
  assert.equal(isPoFullyPaid(partialRoot, []), false);
  assert.equal(resolvePoDisbursementLabel(partialRoot, []), 'Chờ quyết toán');
  const settlementPaidWithAdvanceWording = makePo({
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 - QUYẾT TOÁN',
        percent: 100,
        amount: 4_813_992,
        dueCondition: 'Ngay sau khi ký PO/Hợp đồng và nhận hồ sơ đề nghị tạm ứng',
        isPaid: true,
        paidDate: '2026-12-07',
      },
    ],
    finalSettlementAmount: 19_399_096,
  } as never);
  assert.equal(resolvePoDisbursementLabel(settlementPaidWithAdvanceWording, []), 'Chờ quyết toán');
  assert.equal(
    resolvePoDisbursementLabel(partialRoot, [
      {
        id: 'pr-2',
        poId: partialRoot.id,
        installmentId: 'inst-2',
        status: 'APPROVED_WAITING_PAYMENT',
      } as never,
    ]),
    'Đang chờ đi tiền'
  );
  assert.equal(
    resolvePoDisbursementLabel(makePo(), [
      {
        id: 'pr-review',
        poId: 'po-root-1',
        installmentId: 'inst-1',
        status: 'COMPLETED',
      } as never,
    ]),
    'Chờ duyệt'
  );

  const advancePaid = makePo({
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1 - Tạm ứng',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Sau ký',
        isPaid: true,
        paidDate: '2026-12-05',
      },
      {
        id: 'inst-2',
        label: 'Đợt 2 - Quyết toán',
        percent: 50,
        amount: 54_000_000,
        dueCondition: 'Nghiệm thu',
        isPaid: false,
      },
    ],
  });
  assert.equal(resolvePoDisbursementLabel(advancePaid, []), 'Đã tạm ứng');
  assert.equal(
    resolveDnttDisbursementLabel(
      {
        id: 'pr-1',
        poId: advancePaid.id,
        installmentId: 'inst-1',
        installmentLabel: 'Đợt 1 - Tạm ứng',
        status: 'PAID',
      } as never,
      advancePaid,
      []
    ),
    'Đã tạm ứng'
  );
  assert.equal(
    resolveDnttDisbursementLabel(
      {
        id: 'pr-draft',
        poId: advancePaid.id,
        installmentId: 'inst-2',
        installmentLabel: 'Đợt 2 - Quyết toán',
        status: 'DRAFT',
      } as never,
      advancePaid,
      []
    ),
    'Đang lập'
  );

  const routing = resolveAddendumRouting(
    { purchaseOrders: [partialRoot], paymentRequests: [] },
    { partnerName: 'Công ty TNHH Kính Minh Anh', linkedContractorId: 'c-minh' }
  );
  assert.equal(routing.mode, 'ATTACH_ADDENDUM');
  assert.equal(routing.isAddendum, true);
  assert.equal(routing.rootPo?.id, 'po-root-1');
  assert.equal(routing.addendumIndex, 1);
  assert.equal(
    routing.suggestedContractNumber,
    buildAddendumContractNumber(partialRoot.contractNumber, 1)
  );
  assert.equal(
    buildAddendumPoNumber(partialRoot.poNumber, 1),
    '2026.12.06.NK-PRJ-MINH-00-PS01'
  );
});

test('KT-02 auto-sums Case B addendum into variationAmount & recalculates remaining + 5% warranty without overwriting root PO', () => {
  const rootPo = makePo(); // 100M pre-tax + 8% VAT = 108M
  const addendumPo = makePo({
    id: 'po-add-1',
    poNumber: '2026.12.06.NK-PRJ-MINH-00-PS01',
    contractNumber: 'PL01/0612/2026/HĐTC/NIKKOH-MINH',
    workScope: 'Phát sinh nẹp inox cửa kính',
    preTaxAmount: 20_000_000, // + 8% VAT = 21.6M
    vatPercent: 8,
    isAddendum: true,
    parentPoId: rootPo.id,
    installments: [
      {
        id: 'inst-add-1',
        label: 'Thanh toán phát sinh',
        percent: 100,
        amount: 21_600_000,
        dueCondition: 'Sau nghiệm thu',
        isPaid: false,
      },
    ],
  });

  // Sync root PO first
  const sync1 = syncPurchaseOrderToKt02(
    rootPo,
    [],
    actorAdmin,
    '2026-12-06T00:00:00Z',
    [],
    [rootPo]
  );
  assert.equal(sync1.entries.length, 1);
  assert.equal(sync1.entries[0].preTaxAmount, 100_000_000);
  assert.equal(sync1.entries[0].variationAmount, 0);

  // Sync Case B addendum -> updates SAME KT-02 row with variationAmount = 20M, keeps root preTax = 100M!
  const sync2 = syncPurchaseOrderToKt02(
    addendumPo,
    sync1.entries,
    actorAdmin,
    '2026-12-06T01:00:00Z',
    [],
    [rootPo, addendumPo]
  );
  assert.equal(sync2.entries.length, 1);
  const ktRow = sync2.entries[0];
  assert.equal(ktRow.purchaseOrderId, rootPo.id);
  assert.equal(ktRow.preTaxAmount, 100_000_000);
  assert.equal(ktRow.variationAmount, 20_000_000);

  const metrics = computeKt02RowMetrics(ktRow);
  // (100M + 20M) * 1.08 = 129.6M
  assert.equal(metrics.contractValueAfterTax, 129_600_000);
  // 5% warranty on 129.6M = 6.48M
  assert.equal(metrics.warrantyRetentionAmount, 6_480_000);
  assert.equal(metrics.remainingPayableNow, 129_600_000 - 6_480_000);

  const summary = computePartnerAddendumKt02Summary(rootPo, [rootPo, addendumPo], []);
  assert.equal(summary.combinedAfterTax, 129_600_000);
  assert.equal(summary.warrantyRetentionAmount, 6_480_000);

  // Case A independent PO-02 for same contractor must create a SEPARATE KT-02 entry!
  const indepPo2 = makePo({
    id: 'po-indep-2',
    poNumber: '2026.12.06.NK-PRJ-MINH-00-PO-02',
    isAddendum: false,
    parentPoId: undefined,
    preTaxAmount: 15_000_000,
    installments: [
      {
        id: 'inst-p2-1',
        label: 'Đợt 1',
        percent: 100,
        amount: 16_200_000,
        dueCondition: 'Hoàn tất',
        isPaid: false,
      },
    ],
  });
  const sync3 = syncPurchaseOrderToKt02(
    indepPo2,
    sync2.entries,
    actorAdmin,
    '2026-12-06T02:00:00Z',
    [],
    [rootPo, addendumPo, indepPo2]
  );
  assert.equal(sync3.entries.length, 2);
});
