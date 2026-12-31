import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLaborNetToGross,
  laborNetFromUnitPrice,
  laborUnitPriceFromNet,
  syncLaborUnitPriceAndNet,
  completeLinkedContract,
  completePurchaseOrder,
  computeHdgktgLiquidation,
  computePoFinancials,
  createDefaultHdgktgData,
  formatPoDisplayNumber,
  getContractTemplateType,
  markPoInstallmentPaid,
  needsFormalContract,
  suggestAcceptanceCriteria,
  suggestContractNumber,
  buildBankTransferMemo,
  resolvePoBankCode,
  suggestInstallmentBankCode,
  suggestPoBankCode,
  suggestPoNumber,
  syncPurchaseOrderToKt02,
  updateLinkedContract,
  upsertPurchaseOrder,
  UpsertPurchaseOrderPayload,
  validateLaborPoFields,
} from './purchaseOrders';
import {
  confirmPaymentRequestPaid,
  syncPaymentRequestsWithPurchaseOrders,
} from './paymentRequests';
import { computeKt02RowMetrics } from './kt02';
import {
  canCreateOtherExpense,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
} from './permissions';
import { Project, PurchaseOrder, UserAccount } from '../types/nikkoh';

const actorAdmin: UserAccount = {
  id: 'u-sa',
  name: 'Nguyễn Duy Hưng',
  email: 'hung@nikkoh.vn',
  passwordHash: 'nk1$test$test',
  role: 'SUPER_ADMIN',
  status: 'ACTIVE',
  createdBy: 'system',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 50_000_000,
  onTimeRate: 100,
  qaScore: 100,
  completedCount: 10,
  specialty: 'Giám đốc',
};

const actorAccountant: UserAccount = {
  ...actorAdmin,
  id: 'u-acc',
  name: 'Kế toán Minh',
  role: 'ACCOUNTANT',
};

const actorPm: UserAccount = {
  ...actorAdmin,
  id: 'u-pm',
  name: 'PM Tuấn',
  role: 'PM',
};

const actorSupervisor: UserAccount = {
  ...actorAdmin,
  id: 'u-sup',
  name: 'Giám sát An',
  role: 'SITE_SUPERVISOR',
};

const basePayload = (
  overrides: Partial<UpsertPurchaseOrderPayload> = {}
): UpsertPurchaseOrderPayload => ({
  poNumber: '2026.12.01. NK - RMIT - TAV - 00',
  poDate: '2026-12-01',
  partnerType: 'SUBCONTRACTOR',
  partnerCode: 'TAV',
  partnerName: 'Công ty TNHH TAV',
  partnerAttention: 'Mr. Trung',
  partnerAddress: 'Q1, TP.HCM',
  partnerEmail: 'tav@example.com',
  partnerMobile: '0909123456',
  partnerTaxCode: '0312345678',
  partnerRepName: 'Nguyễn Văn Trung',
  partnerRepTitle: 'Giám đốc',
  refText: 'Báo giá ngày 30/11/2026',
  workScope: 'Thi công vách kính phòng tầng 8',
  preTaxAmount: 100_000_000,
  vatPercent: 8,
  contractNumber: '0112/2026/HĐTC/NIKKOH - TAV',
  installments: [
    {
      id: 'inst-1',
      label: 'Đợt 1 - Tạm ứng',
      percent: 40,
      amount: 43_200_000,
      dueCondition: 'Sau khi ký hợp đồng',
      paymentDays: 7,
      isPaid: false,
    },
    {
      id: 'inst-2',
      label: 'Đợt 2 - Quyết toán',
      percent: 55,
      amount: 59_400_000,
      dueCondition: 'Sau khi nghiệm thu bàn giao',
      paymentDays: 14,
      isPaid: false,
    },
  ],
  bankAccountNumber: '1900112233',
  bankName: 'Techcombank',
  bankAccountHolder: 'Công ty TNHH TAV',
  startDate: '2026-12-05',
  endDate: '2026-12-25',
  warrantyMode: 'RETENTION',
  warrantyRetentionPercent: 5,
  warrantyMonths: 12,
  ...overrides,
});

test('needsFormalContract & getContractTemplateType apply >5,000,000đ threshold except LABOR (always HDGKTG)', () => {
  assert.equal(needsFormalContract(5_000_000), false);
  assert.equal(needsFormalContract(4_000_000, 'SUPPLIER'), false);
  assert.equal(needsFormalContract(4_000_000, 'SUBCONTRACTOR'), false);
  assert.equal(needsFormalContract(4_000_000, 'LABOR'), true);
  assert.equal(needsFormalContract(5_000_001), true);
  assert.equal(getContractTemplateType('SUBCONTRACTOR'), 'HDTC');
  assert.equal(getContractTemplateType('SUPPLIER'), 'HDTC');
  assert.equal(getContractTemplateType('LABOR'), 'HDGKTG');
});

test('suggestPoNumber and suggestContractNumber follow Nikkoh conventions', () => {
  assert.equal(
    suggestPoNumber('2025-06-10', 'RMIT', 'TAV', [], '00'),
    '2025.06.10. NK - RMIT - TAV - 00'
  );
  assert.equal(suggestPoBankCode('NK-2026-969', 'DIEN', '2026.12.03. NK - NK-2026-969 - DIEN - 03'), 'NK969-DIEN-03');
  assert.equal(
    suggestInstallmentBankCode('NK969-DIEN-03', 1),
    'NK969-DIEN-03-D01'
  );
  assert.equal(
    buildBankTransferMemo({
      poBankCode: 'NK969-DIEN-03',
      installmentOrder: 1,
      partnerName: 'Perfect Home',
    }),
    'NK969-DIEN-03-D01 TT Perfect Home'
  );
  assert.equal(
    resolvePoBankCode({
      poNumber: '2026.12.03. NK - NK-2026-969 - DIEN - 03',
      partnerCode: 'DIEN',
    }),
    'NK969-DIEN-03'
  );
  assert.equal(
    suggestContractNumber('2025-06-10', 'SUBCONTRACTOR', 'TAV', 1),
    '1006/2025/HĐTC/NIKKOH - TAV'
  );
  assert.equal(
    suggestContractNumber('2025-06-10', 'LABOR', 'NAM', 2),
    '10062025/HĐGKTG/NIKKOH-NAM'
  );
});

test('LABOR PO requires CCCD number and computes HDGKTG liquidation with 10% TNCN', () => {
  const missingCccd = upsertPurchaseOrder(
    [],
    actorPm,
    basePayload({
      partnerType: 'LABOR',
      partnerName: 'Tổ thợ Anh Nam',
      partnerIdCard: '',
      preTaxAmount: 20_000_000,
      vatPercent: 0,
    })
  );
  assert.equal(missingCccd.ok, false);

  const createdRes = upsertPurchaseOrder(
    [],
    actorPm,
    basePayload({
      partnerType: 'LABOR',
      partnerCode: 'NAM',
      partnerName: 'Nguyễn Văn Nam',
      partnerIdCard: '079090001234',
      preTaxAmount: 20_000_000,
      vatPercent: 0,
      warrantyMode: 'NONE',
      installments: [
        {
          id: 'inst-adv',
          label: 'Tạm ứng lần 1',
          percent: 30,
          amount: 6_000_000,
          dueCondition: 'Ngay khi nhận mặt bằng',
          isPaid: false,
        },
      ],
    })
  );
  assert.equal(createdRes.ok, true);
  const po = createdRes.purchaseOrder!;
  const paidRes = markPoInstallmentPaid(
    createdRes.purchaseOrders!,
    actorAccountant,
    po.id,
    'inst-adv',
    '2026-12-06',
    'UNC-01'
  );
  assert.equal(paidRes.ok, true);

  const liq = computeHdgktgLiquidation(paidRes.purchaseOrder!, {
    progressMilestones: [],
    boqItems: [],
    acceptanceApprovedGross: 20_000_000,
    liquidationDeductionAmount: 1_000_000,
    liquidationTncnRate: 10,
  });
  // taxableBase = 19,000,000; TNCN 10% = 1,900,000; net = 17,100,000; paid = 6,000,000; remaining = 11,100,000
  assert.equal(liq.taxableBase, 19_000_000);
  assert.equal(liq.tncnWithheld, 1_900_000);
  assert.equal(liq.netPayable, 17_100_000);
  assert.equal(liq.remainingPayable, 11_100_000);
});

test('PO Number stays immutable on payment/settlement updates and only bumps Rev when partner details change', () => {
  const createRes = upsertPurchaseOrder([], actorPm, basePayload());
  assert.equal(createRes.ok, true);
  let pos = createRes.purchaseOrders!;
  const poId = createRes.purchaseOrder!.id;
  const originalPoNumber = createRes.purchaseOrder!.poNumber;

  // Complete PO first
  const compRes = completePurchaseOrder(pos, actorPm, poId);
  assert.equal(compRes.ok, true);
  pos = compRes.purchaseOrders!;

  // Mark installment 1 paid -> locked
  const paidRes = markPoInstallmentPaid(
    pos,
    actorAccountant,
    poId,
    'inst-1',
    '2026-12-07',
    'UNC-001'
  );
  assert.equal(paidRes.ok, true);
  pos = paidRes.purchaseOrders!;

  // Update payment installments + finalSettlementAmount ONLY -> NO Rev bump, PO number identical, paid installment preserved!
  const updatePaymentsRes = upsertPurchaseOrder(
    pos,
    actorAccountant,
    basePayload({
      id: poId,
      poNumber: 'SHOULD_NOT_CHANGE',
      finalSettlementAmount: 108_000_000,
      installments: [
        // Attempt to tamper with paid inst-1 amount -> must be ignored because isPaid is locked
        {
          id: 'inst-1',
          label: 'Tampered',
          percent: 10,
          amount: 1_000_000,
          dueCondition: 'Tampered',
          isPaid: false,
        },
        {
          id: 'inst-2',
          label: 'Đợt 2 - Thanh toán',
          percent: 30,
          amount: 32_400_000,
          dueCondition: 'Hoàn thành thô',
          isPaid: false,
        },
      ],
    })
  );
  assert.equal(updatePaymentsRes.ok, true);
  assert.equal(updatePaymentsRes.bumpedRevision, false);
  const afterPayUpdate = updatePaymentsRes.purchaseOrder!;
  assert.equal(afterPayUpdate.poNumber, originalPoNumber);
  assert.equal(afterPayUpdate.revision, 0);
  assert.equal(formatPoDisplayNumber(afterPayUpdate.poNumber, afterPayUpdate.revision), originalPoNumber);
  assert.equal(afterPayUpdate.installments[0].amount, 43_200_000);
  assert.equal(afterPayUpdate.installments[0].isPaid, true);
  assert.ok(afterPayUpdate.postCompletionEditedFields.includes('finalSettlementAmount'));

  // Final settlement remaining payable = 108,000,000 - 43,200,000 (paid) - 5,400,000 (5% retention) = 59,400,000
  const fin = computePoFinancials(afterPayUpdate);
  assert.equal(fin.warrantyRetentionAmount, 5_400_000);
  assert.equal(fin.finalSettlementRemainingPayable, 59_400_000);

  // Now edit partner name -> MUST bump Rev.01 while preserving base PO number
  const partnerEditRes = upsertPurchaseOrder(
    updatePaymentsRes.purchaseOrders!,
    actorAdmin,
    basePayload({
      id: poId,
      partnerName: 'Công ty Cổ phần TAV Việt Nam',
      finalSettlementAmount: 108_000_000,
    })
  );
  assert.equal(partnerEditRes.ok, true);
  assert.equal(partnerEditRes.bumpedRevision, true);
  const rev1 = partnerEditRes.purchaseOrder!;
  assert.equal(rev1.poNumber, originalPoNumber);
  assert.equal(rev1.revision, 1);
  assert.equal(
    formatPoDisplayNumber(rev1.poNumber, rev1.revision),
    `${originalPoNumber} - Rev.01`
  );
  assert.ok(rev1.postCompletionEditedFields.includes('partnerName'));
});

test('Linked contract post-completion edits are flagged and cleared upon completion', () => {
  const createRes = upsertPurchaseOrder([], actorPm, basePayload());
  let pos = createRes.purchaseOrders!;
  const poId = createRes.purchaseOrder!.id;

  const compCtr = completeLinkedContract(pos, actorAdmin, poId);
  assert.equal(compCtr.ok, true);
  pos = compCtr.purchaseOrders!;
  assert.equal(compCtr.purchaseOrder!.contractStatus, 'COMPLETED');

  const editCtr = updateLinkedContract(pos, actorPm, poId, {
    contractNumber: '0112/2026/HĐTC/NIKKOH - TAV-PL1',
  });
  assert.equal(editCtr.ok, true);
  assert.ok(
    editCtr.purchaseOrder!.contractPostCompletionEditedFields.includes('contractNumber')
  );
  assert.ok(
    editCtr.purchaseOrder!.editHistory.some(
      (l) => l.target === 'CONTRACT' && l.fieldKey === 'contractNumber'
    )
  );
});

test('syncPurchaseOrderToKt02 deduplicates linked contractor/PO entries and reflects paid installments', () => {
  const poRes = upsertPurchaseOrder(
    [],
    actorPm,
    basePayload({ linkedContractorId: 'ctr-1' })
  );
  const paidRes = markPoInstallmentPaid(
    poRes.purchaseOrders!,
    actorAccountant,
    poRes.purchaseOrder!.id,
    'inst-1',
    '2026-12-08',
    'UNC-99'
  );
  const po: PurchaseOrder = paidRes.purchaseOrder!;

  const sync1 = syncPurchaseOrderToKt02(
    po,
    [
      {
        id: 'kt02-ctr-1',
        contractorId: 'ctr-1',
        category: 'Nhà thầu phụ',
        vendorName: 'Công ty TNHH TAV',
        workScope: 'Thi công vách kính',
        preTaxAmount: 90_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        variationAmount: 0,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [],
        isSettled: false,
        settledAmount: 0,
        hasWarrantyRetention: true,
        warrantyPercent: 5,
        status: 'Chờ Kế toán xử lý',
        hasEditWarning: false,
        editHistory: [],
        note: '',
        createdById: 'u-sa',
        createdByName: 'Admin',
        createdByRole: 'SUPER_ADMIN',
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
    ],
    actorAccountant
  );

  assert.equal(sync1.entries.length, 1);
  assert.equal(sync1.entries[0].purchaseOrderId, po.id);
  assert.equal(sync1.entries[0].installments.length, 1);
  assert.equal(sync1.entries[0].installments[0].amount, 43_200_000);

  // Syncing again does not duplicate
  const sync2 = syncPurchaseOrderToKt02(po, sync1.entries, actorAccountant);
  assert.equal(sync2.entries.length, 1);
  assert.equal(sync2.entries[0].installments.length, 1);
});

test('PO and Other Expense permissions respect role boundaries', () => {
  const project: Project = {
    id: 'p1',
    code: 'RMIT',
    name: 'RMIT Floor 8',
    client: 'RMIT',
    location: 'HCM',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 800_000_000,
    suppliers: [],
    estimatedMaterialCost: 400_000_000,
    managementCost: 100_000_000,
    diplomaticCost: 20_000_000,
    expectedProfitMargin: 20,
    bonusPoolRate: 10,
    stage: 'IN_EXECUTION',
    isAutoSmallProject: false,
    isDirectPM: false,
    directPMNote: '',
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    directorId: null,
    rejectedDirectorIds: [],
    leadPmId: 'u-pm',
    teamMemberIds: ['u-pm', 'u-sup'],
    questSlots: [],
    materials: [],
    samples: [],
    sampleHeader: {
      docCode: 'M-01',
      revision: '0',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'TK',
      contactPerson: 'PM',
    },
    expenses: [],
    contractVariations: [],
    scheduleTasks: [],
    handoverAccepted: false,
  };

  assert.equal(canManagePurchaseOrders(actorAdmin, project), true);
  assert.equal(canManagePurchaseOrders(actorAccountant, project), true);
  assert.equal(canManagePurchaseOrders(actorPm, project), true);
  assert.equal(canManagePurchaseOrders(actorSupervisor, project), false);

  assert.equal(canMarkPoInstallmentPaid(actorAccountant, project), true);
  assert.equal(canMarkPoInstallmentPaid(actorAdmin, project), true);
  assert.equal(canMarkPoInstallmentPaid(actorPm, project), false);

  assert.equal(canCreateOtherExpense(actorPm, project), true);
  assert.equal(canCreateOtherExpense(actorSupervisor, project), true);
  assert.equal(canCreateOtherExpense(actorAccountant, project), true);
});

test('syncLaborUnitPriceAndNet fills total from unit price and unit price from total', () => {
  const fromUnit = syncLaborUnitPriceAndNet(
    { quantity: 31, netAmount: 0, unitPriceNet: 0 },
    { unitPriceNet: 140_000 }
  );
  assert.equal(fromUnit.netAmount, 4_340_000);
  assert.equal(fromUnit.unitPriceNet, 140_000);

  const fromTotal = syncLaborUnitPriceAndNet(
    { quantity: 31, netAmount: 0, unitPriceNet: 0 },
    { netAmount: 2_480_000 }
  );
  assert.equal(fromTotal.unitPriceNet, 80_000);
  assert.equal(fromTotal.netAmount, 2_480_000);

  const fromQty = syncLaborUnitPriceAndNet(fromUnit, { quantity: 10 });
  assert.equal(fromQty.unitPriceNet, 140_000);
  assert.equal(fromQty.netAmount, 1_400_000);

  assert.equal(laborUnitPriceFromNet(4_340_000, 31), 140_000);
  assert.equal(laborNetFromUnitPrice(80_000, 31), 2_480_000);
});

test('calculateLaborNetToGross exempts TNCN for Net < 5,000,000đ and applies 10% for Net >= 5,000,000đ', () => {
  const under5m = calculateLaborNetToGross([
    { name: 'Phá dỡ, chuyển trạc', quantity: 20, unit: 'm2', netAmount: 1_000_000 },
    { name: 'Xây tường', quantity: 15, unit: 'm2', netAmount: 1_200_000 },
    { name: 'Trát tường', quantity: 15, unit: 'm2', netAmount: 800_000 },
    { name: 'Lát gạch', quantity: 20, unit: 'm2', netAmount: 1_000_000 },
  ]);

  assert.equal(under5m.totalNet, 4_000_000);
  assert.equal(under5m.tncnTax, 0);
  assert.equal(under5m.totalGross, 4_000_000);
  assert.equal(under5m.items.length, 4);
  assert.equal(
    under5m.items.reduce((sum, it) => sum + it.grossAmount, 0),
    4_000_000
  );
  assert.match(suggestAcceptanceCriteria('Phá dỡ tường'), /Phá dỡ/);
  assert.match(under5m.items[0].acceptanceCriteria, /Phá dỡ/);

  const over5m = calculateLaborNetToGross([
    { name: 'Xây tường', quantity: 20, unit: 'm2', netAmount: 3_000_000 },
    { name: 'Lát gạch', quantity: 20, unit: 'm2', netAmount: 3_300_000 },
  ]);
  assert.equal(over5m.totalNet, 6_300_000);
  assert.equal(over5m.tncnTax, 700_000);
  assert.equal(over5m.totalGross, 7_000_000);
});

test('validateLaborPoFields enforces DOB, address, 12-digit CCCD, 2-sided photos, bank info, and work items', () => {
  const missing = validateLaborPoFields({
    partnerName: 'Nguyễn Văn Thợ',
    partnerIdCard: '00109000',
  });
  assert.equal(missing.ok, false);

  const badCccd = validateLaborPoFields({
    partnerName: 'Nguyễn Văn Thợ',
    partnerDob: '15/08/1988',
    partnerAddress: 'Hà Nội',
    partnerMobile: '0909123456',
    partnerIdCard: '12345',
    partnerIdCardDate: '01/05/2021',
    partnerIdCardPlace: 'Cục Cảnh sát QLHC về TTXH',
    partnerIdCardFrontUrl: 'https://cdn.example/front.jpg',
    partnerIdCardBackUrl: 'https://cdn.example/back.jpg',
    bankAccountNumber: '1900112233',
    bankAccountHolder: 'NGUYEN VAN THO',
    bankName: 'Techcombank',
  });
  assert.equal(badCccd.ok, false);
  assert.match(badCccd.error || '', /12 chữ số/);

  const valid = validateLaborPoFields(
    {
      partnerName: 'Nguyễn Văn Thợ',
      partnerDob: '15/08/1988',
      partnerAddress: '125 Hoàng Văn Thái, Hà Nội',
      partnerMobile: '0909123456',
      partnerIdCard: '001088001234',
      partnerIdCardDate: '01/05/2021',
      partnerIdCardPlace: 'Cục Cảnh sát QLHC về TTXH',
      partnerIdCardFrontUrl: 'https://cdn.example/front.jpg',
      partnerIdCardBackUrl: 'https://cdn.example/back.jpg',
      bankAccountNumber: '1900112233',
      bankAccountHolder: 'NGUYEN VAN THO',
      bankName: 'Techcombank',
      laborWorkItems: [
        { name: 'Phá dỡ', quantity: 20, unit: 'm2', netAmount: 4_000_000 },
      ],
    },
    { requireWorkItems: true }
  );
  assert.equal(valid.ok, true);
});

test('End-to-end <5M LABOR PO syncs Single Source of Truth across HDGKTG, ĐNTT (Net/TNCN/Gross), KT-02, and BBTL', () => {
  const poRes = upsertPurchaseOrder(
    [],
    actorPm,
    basePayload({
      poNumber: '2026.12.04. NK - RMIT - THO - 00',
      poDate: '2026-12-04',
      partnerType: 'LABOR',
      partnerCode: 'THO',
      partnerName: 'Nguyễn Văn Thợ',
      partnerDob: '15/08/1988',
      partnerAddress: '125 Hoàng Văn Thái, Hà Nội',
      partnerMobile: '0909888777',
      partnerIdCard: '001088001234',
      partnerIdCardDate: '01/05/2021',
      partnerIdCardPlace: 'Cục Cảnh sát QLHC về TTXH',
      partnerIdCardFrontUrl: 'https://cdn.example/front.jpg',
      partnerIdCardBackUrl: 'https://cdn.example/back.jpg',
      partnerTaxCode: '',
      bankAccountHolder: '',
      contractNumber: '',
      laborWorkItems: [
        { name: 'Phá dỡ, chuyển trạc', quantity: 20, unit: 'm2', netAmount: 1_500_000 },
        { name: 'Xây tường', quantity: 10, unit: 'm2', netAmount: 2_500_000 },
      ],
      preTaxAmount: 0,
      vatPercent: 0,
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      installments: [
        {
          id: 'inst-tho-1',
          label: 'Đợt 1 - Thanh toán sau nghiệm thu',
          percent: 100,
          amount: 4_444_444,
          dueCondition: 'Nghiệm thu hoàn thành',
          paymentDays: 7,
          isPaid: false,
        },
      ],
    }),
    '2026-12-04T08:00:00.000Z'
  );
  assert.equal(poRes.ok, true);
  const createdPo = poRes.purchaseOrder!;
  // Auto MST = CCCD & bankAccountHolder = partnerName
  assert.equal(createdPo.partnerTaxCode, '001088001234');
  assert.equal(createdPo.bankAccountHolder, 'Nguyễn Văn Thợ');
  assert.equal(createdPo.contractNumber, '04122026/HĐGKTG/NIKKOH-THO');
  assert.equal(createdPo.laborTotalNet, 4_000_000);
  assert.equal(createdPo.laborTncnTax, 0);
  assert.equal(createdPo.laborTotalGross, 4_000_000);
  assert.equal(createdPo.preTaxAmount, 4_000_000);

  const compRes = completePurchaseOrder(poRes.purchaseOrders!, actorPm, createdPo.id);
  assert.equal(compRes.ok, true);

  const hdgktg = createDefaultHdgktgData(compRes.purchaseOrder!, 'Hà Nội');
  assert.equal(hdgktg.partyBDob, '15/08/1988');
  assert.equal(hdgktg.boqItems.length, 2);
  assert.equal(
    hdgktg.boqItems.reduce((s, b) => s + b.amount, 0),
    4_000_000
  );

  // Save hdgktgData onto PO then edit work items to 9,000,000đ Net (>= 5M -> 10% TNCN) -> verify Single Source of Truth auto-sync
  const withContract: PurchaseOrder = { ...compRes.purchaseOrder!, hdgktgData: hdgktg };
  const editedRes = upsertPurchaseOrder(
    [withContract],
    actorPm,
    basePayload({
      id: withContract.id,
      poNumber: withContract.poNumber,
      poDate: withContract.poDate,
      partnerType: 'LABOR',
      partnerCode: 'THO',
      partnerName: 'Nguyễn Văn Thợ',
      partnerDob: '15/08/1988',
      partnerAddress: '125 Hoàng Văn Thái, Hà Nội',
      partnerMobile: '0909888777',
      partnerIdCard: '001088001234',
      partnerIdCardDate: '01/05/2021',
      partnerIdCardPlace: 'Cục Cảnh sát QLHC về TTXH',
      laborWorkItems: [
        { name: 'Phá dỡ, chuyển trạc', quantity: 20, unit: 'm2', netAmount: 3_000_000 },
        { name: 'Xây tường', quantity: 10, unit: 'm2', netAmount: 3_000_000 },
        { name: 'Trát tường', quantity: 10, unit: 'm2', netAmount: 3_000_000 },
      ],
      preTaxAmount: 0,
      vatPercent: 0,
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      installments: [
        {
          id: 'inst-tho-1',
          label: 'Đợt 1 - Thanh toán sau nghiệm thu',
          percent: 100,
          amount: 10_000_000,
          dueCondition: 'Nghiệm thu hoàn thành',
          paymentDays: 7,
          isPaid: false,
        },
      ],
    })
  );
  assert.equal(editedRes.ok, true);
  const editedPo = editedRes.purchaseOrder!;
  assert.equal(editedPo.laborTotalNet, 9_000_000);
  assert.equal(editedPo.laborTncnTax, 1_000_000);
  assert.equal(editedPo.laborTotalGross, 10_000_000);
  assert.equal(editedPo.hdgktgData?.boqItems.length, 3);

  // Sync to ĐNTT and KT-02
  const baseProj: Project = {
    id: 'p-tho',
    code: 'RMIT',
    name: 'RMIT Floor 8',
    client: 'RMIT',
    location: 'Hà Nội',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    contractValue: 500_000_000,
    estimatedSubcontractorCost: 100_000_000,
    suppliers: [],
    estimatedMaterialCost: 50_000_000,
    managementCost: 10_000_000,
    diplomaticCost: 0,
    expectedProfitMargin: 20,
    bonusPoolRate: 10,
    stage: 'IN_EXECUTION',
    isAutoSmallProject: false,
    isDirectPM: false,
    directPMNote: '',
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    directorId: null,
    rejectedDirectorIds: [],
    leadPmId: 'u-pm',
    teamMemberIds: ['u-pm'],
    questSlots: [],
    materials: [],
    samples: [],
    sampleHeader: {
      docCode: 'M-01',
      revision: '0',
      issueDate: '2026-12-01',
      designer: 'Nikkoh',
      drawingBasis: 'TK',
      contactPerson: 'PM',
    },
    expenses: [],
    contractVariations: [],
    scheduleTasks: [],
    handoverAccepted: false,
    purchaseOrders: [editedPo],
  };

  const syncedDntt = syncPaymentRequestsWithPurchaseOrders(baseProj, actorPm);
  const req = syncedDntt.paymentRequests[0];
  assert.equal(req.basisType, 'CONTRACT');
  assert.equal(req.isLaborTncnContract, true);
  assert.equal(req.laborGrossAmount, 10_000_000);
  assert.equal(req.laborTncnTaxAmount, 1_000_000);
  assert.equal(req.laborNetAmount, 9_000_000);
  assert.equal(req.requestedAmount, 9_000_000);

  // Confirm Net payment of 9,000,000đ -> settles full 10,000,000đ Gross in KT-02 (no phantom 1M debt) & 0 remaining in BBTL
  const approvedReqs = syncedDntt.paymentRequests.map((r) =>
    r.id === req.id
      ? {
          ...r,
          status: 'APPROVED_WAITING_PAYMENT' as const,
          accountantApproval: {
            userId: actorAccountant.id,
            userName: actorAccountant.name,
            roleLabel: 'Kế toán',
            signedAt: '2026-12-09T08:00:00.000Z',
          },
          directorApproval: {
            userId: 'u-sa',
            userName: 'Giám đốc',
            roleLabel: 'Giám đốc',
            signedAt: '2026-12-09T09:00:00.000Z',
          },
        }
      : r
  );
  const paidRes = confirmPaymentRequestPaid(
    { ...baseProj, purchaseOrders: syncedDntt.purchaseOrders, paymentRequests: approvedReqs },
    actorAccountant,
    req.id,
    { paidAmount: 9_000_000, paidDate: '2026-12-10', voucherNumber: 'UNC-THO-01' }
  );
  assert.equal(paidRes.ok, true);
  assert.equal(paidRes.paidRequest!.actualPaymentAmount, 9_000_000);
  const kt02Entry = paidRes.project!.kt02Entries!.find((e) => e.purchaseOrderId === editedPo.id)!;
  const kt02Metrics = computeKt02RowMetrics(kt02Entry);
  assert.equal(kt02Metrics.paidTotal, 10_000_000);
  assert.equal(kt02Metrics.remainingTotal, 0);

  const finalLiq = computeHdgktgLiquidation(
    paidRes.project!.purchaseOrders![0],
    paidRes.project!.purchaseOrders![0].hdgktgData
  );
  assert.equal(finalLiq.alreadyPaid, 9_000_000);
  assert.equal(finalLiq.remainingPayable, 0);
});
