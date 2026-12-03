import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, ProjectContractor, UserAccount } from '../types/nikkoh';
import {
  applySendContractorsToPurchasing,
  applyUpdateProjectContractors,
} from './calculations';
import { syncContractorsToKt02Entries } from './kt02';
import {
  buildInstallmentsFromContractor,
  computeContractorAdvanceAmount,
  computeContractorMilestones,
  computeContractorPriceDelta,
  formatContractorPaymentRequirement,
  formatDotVndNumber,
  hasMissingLegacyContactOrPayment,
  parseDotVndInput,
  reconcileProjectContractorMilestones,
  validateContractorForHandover,
} from './subcontractors';

const pmLead: UserAccount = {
  id: 'u-pm',
  name: 'Trần Minh PM',
  email: 'pm@nikkoh.vn',
  passwordHash: 'hash',
  phone: '0901234567',
  salary: 25_000_000,
  role: 'PM',
  status: 'ACTIVE',
  position: 'PM',
  personalTaxRate: 10,
  specialty: 'Fitout',
  onTimeRate: 95,
  qaScore: 95,
  completedCount: 5,
  createdBy: 'SYSTEM',
  createdAt: '2026-01-01',
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-sub-1',
    code: 'NK-2026-SUB',
    name: 'Dự án Văn phòng Nikkoh',
    client: 'ABC Corp',
    location: 'HCM',
    startDate: '2026-05-01',
    endDate: '2026-07-01',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 0,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    stage: 'IN_EXECUTION',
    directorId: 'u-gd',
    rejectedDirectorIds: [],
    teamMemberIds: ['u-gd', 'u-pm'],
    leadPmId: 'u-pm',
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'DOC',
      revision: '01',
      issueDate: '2026-05-01',
      designer: 'Nikkoh',
      drawingBasis: '1/50',
      contactPerson: 'PM',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    contractors: [],
    purchaseOrders: [],
    paymentRequests: [],
    kt02Entries: [],
    ...overrides,
  };
}

test('Dot-separated VND formatting and parsing preserve 1-VND integer precision', () => {
  assert.equal(formatDotVndNumber(1890998), '1.890.998');
  assert.equal(formatDotVndNumber(0), '0');
  assert.equal(parseDotVndInput('1.890.998'), 1890998);
  assert.equal(parseDotVndInput('245.123.456 đ'), 245123456);
  assert.equal(parseDotVndInput(''), 0);
});

test('Negotiation price delta & advance calculation work accurately', () => {
  const saved = computeContractorPriceDelta({
    initialQuotedAmount: 200_000_000,
    quotedAmount: 185_000_000,
  });
  assert.equal(saved.kind, 'SAVED');
  assert.equal(saved.absDiffAmount, 15_000_000);
  assert.equal(saved.diffPercent, 7.5);

  const over = computeContractorPriceDelta({
    initialQuotedAmount: 100_000_000,
    quotedAmount: 108_000_000,
  });
  assert.equal(over.kind, 'OVER');
  assert.equal(over.absDiffAmount, 8_000_000);
  assert.equal(over.diffPercent, 8);

  const advAmt = computeContractorAdvanceAmount({
    quotedAmount: 150_000_000,
    paymentMethod: 'INSTALLMENT_ADVANCE',
    advancePercent: 30,
  });
  assert.equal(advAmt, 45_000_000);
  assert.match(
    formatContractorPaymentRequirement({
      quotedAmount: 150_000_000,
      paymentMethod: 'INSTALLMENT_ADVANCE',
      advancePercent: 30,
    }),
    /Tạm ứng 30%/
  );
  assert.equal(
    formatContractorPaymentRequirement({
      quotedAmount: 150_000_000,
      paymentMethod: 'FULL_100',
    }),
    'Yêu cầu: Thanh toán 100%'
  );
});

test('Handover validation enforces contact person, phone, amount, and payment method while legacy rows stay readable', () => {
  const legacyRow: ProjectContractor = {
    id: 'ctr-legacy',
    name: 'Nhà thầu Cũ',
    trade: 'Sơn nước',
    quotedAmount: 80_000_000,
    note: '',
    status: 'Dự kiến',
  };
  assert.equal(hasMissingLegacyContactOrPayment(legacyRow), true);
  const invalidCheck = validateContractorForHandover(legacyRow);
  assert.equal(invalidCheck.valid, false);
  assert.ok(invalidCheck.errors.length >= 3);

  const validRow: ProjectContractor = {
    ...legacyRow,
    contactPerson: 'Anh Tuấn',
    contactPhone: '0909123456',
    paymentMethod: 'FULL_100',
  };
  assert.equal(hasMissingLegacyContactOrPayment(validRow), false);
  assert.equal(validateContractorForHandover(validRow).valid, true);
});

test('applySendContractorsToPurchasing transitions status, syncs KT-02 advance, and prefills PO installments', () => {
  const proj = makeProject({
    contractors: [
      {
        id: 'ctr-1',
        name: 'Công ty Gỗ An Cường',
        trade: 'Đồ gỗ nội thất',
        contactPerson: 'Chị Lan',
        contactPhone: '0912345678',
        initialQuotedAmount: 300_000_000,
        quotedAmount: 270_000_000,
        paymentMethod: 'INSTALLMENT_ADVANCE',
        advancePercent: 30,
        note: 'Giao hàng 20 ngày',
        status: 'Dự kiến',
      },
    ],
  });

  const sendRes = applySendContractorsToPurchasing(
    proj,
    pmLead,
    undefined,
    '2026-06-01T10:00:00.000Z'
  );
  assert.equal(sendRes.ok, true);
  const sent = sendRes.project!.contractors![0];
  assert.equal(sent.status, 'Chờ Purchasing xử lý');

  const kt02 = syncContractorsToKt02Entries(
    sendRes.project!.contractors,
    [],
    pmLead
  );
  assert.equal(kt02.length, 1);
  assert.equal(kt02[0].hasAdvance, true);
  assert.equal(kt02[0].advancePercent, 30);
  assert.equal(kt02[0].requestedAdvanceAmount, 81_000_000);
  assert.equal(kt02[0].status, 'Chờ Purchasing lập PO & HĐ');

  const poInstallments = buildInstallmentsFromContractor(sent, 291_600_000);
  assert.equal(poInstallments.length, 2);
  assert.equal(poInstallments[0].percent, 30);
  assert.equal(poInstallments[0].amount, 87_480_000);
  assert.equal(poInstallments[1].percent, 70);

  const fullInstallments = buildInstallmentsFromContractor(
    { ...sent, paymentMethod: 'FULL_100', advancePercent: undefined },
    108_000_000
  );
  assert.equal(fullInstallments.length, 1);
  assert.equal(fullInstallments[0].percent, 100);
  assert.equal(fullInstallments[0].amount, 108_000_000);
});

test('Editing or deleting a sent contractor records audit history logs', () => {
  const sentContractor: ProjectContractor = {
    id: 'ctr-sent',
    name: 'Nhà thầu A',
    trade: 'MEP',
    contactPerson: 'Anh Hùng',
    contactPhone: '0901112223',
    quotedAmount: 120_000_000,
    paymentMethod: 'FULL_100',
    note: '',
    status: 'Chờ Purchasing xử lý',
  };
  const proj = makeProject({ contractors: [sentContractor] });

  const editRes = applyUpdateProjectContractors(proj, pmLead, [
    {
      ...sentContractor,
      name: 'Nhà thầu B (Thay thế)',
      quotedAmount: 115_000_000,
    },
  ]);
  assert.equal(editRes.ok, true);
  assert.equal(editRes.newAuditLogs?.length, 1);
  assert.equal(editRes.newAuditLogs![0].action, 'REPLACED');
  assert.equal(editRes.project!.contractors![0].editHistory?.length, 1);

  const delRes = applyUpdateProjectContractors(editRes.project!, pmLead, []);
  assert.equal(delRes.ok, true);
  assert.equal(delRes.deletedArchiveLogs?.length, 1);
  assert.equal(delRes.deletedArchiveLogs![0].action, 'DELETED');
  assert.equal(delRes.project!.contractorArchiveHistory?.length, 1);
});

test('4 milestones reconcile and emit transition events across PO, Contract, DNTT, and Paid', () => {
  const contractor: ProjectContractor = {
    id: 'ctr-m1',
    name: 'Nhà thầu Thạch Cao',
    trade: 'Trần vách',
    contactPerson: 'Anh Nam',
    contactPhone: '0988777666',
    quotedAmount: 100_000_000,
    paymentMethod: 'INSTALLMENT_ADVANCE',
    advancePercent: 30,
    note: '',
    status: 'Chờ Purchasing xử lý',
  };

  const baseProj = makeProject({ contractors: [contractor] });
  const poCompletedProj = makeProject({
    contractors: [contractor],
    purchaseOrders: [
      {
        id: 'po-1',
        poNumber: 'PO-01',
        revision: 0,
        poDate: '2026-06-01',
        partnerType: 'SUBCONTRACTOR',
        partnerCode: 'TC',
        partnerName: 'Nhà thầu Thạch Cao',
        partnerAttention: 'Anh Nam',
        partnerAddress: '',
        partnerEmail: '',
        partnerMobile: '0988777666',
        partnerTaxCode: '',
        refText: '',
        workScope: 'Trần vách',
        preTaxAmount: 100_000_000,
        vatPercent: 8,
        contractNumber: '01/2026/HĐTC',
        installments: [
          {
            id: 'inst-1',
            label: 'Đợt 1',
            percent: 30,
            amount: 32_400_000,
            dueCondition: '',
            isPaid: false,
          },
        ],
        bankAccountNumber: '',
        bankName: '',
        bankAccountHolder: '',
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        warrantyMode: 'RETENTION',
        warrantyRetentionPercent: 5,
        warrantyMonths: 12,
        status: 'COMPLETED',
        postCompletionEditedFields: [],
        contractStatus: 'DRAFT',
        contractPostCompletionEditedFields: [],
        editHistory: [],
        linkedContractorId: 'ctr-m1',
        createdById: 'u-pur',
        createdByName: 'Pur',
        createdByRole: 'PURCHASING',
        createdAt: '2026-06-01',
        updatedAt: '2026-06-01',
      },
    ],
  });

  const step1 = reconcileProjectContractorMilestones(baseProj, poCompletedProj);
  assert.equal(step1.newlyCompletedEvents.length, 1);
  assert.equal(step1.newlyCompletedEvents[0].milestoneKey, 'PO');

  const fullCompletedProj: Project = {
    ...step1.project,
    purchaseOrders: step1.project.purchaseOrders!.map((p) => ({
      ...p,
      contractStatus: 'COMPLETED',
      installments: p.installments.map((i) => ({ ...i, isPaid: true })),
    })),
    paymentRequests: [
      {
        id: 'dntt-1',
        requestNumber: 'DNTT-01',
        projectId: 'p-sub-1',
        poId: 'po-1',
        poNumberDisplay: 'PO-01',
        installmentId: 'inst-1',
        installmentLabel: 'Đợt 1',
        installmentOrder: 1,
        projectTitleHeader: 'Trần vách',
        basisType: 'CONTRACT',
        contractNumber: '01/2026/HĐTC',
        contractDate: '2026-06-01',
        partnerName: 'Nhà thầu Thạch Cao',
        contractTotalAmount: 108_000_000,
        installmentPercent: 30,
        requestedAmount: 32_400_000,
        actualPaymentAmount: 32_400_000,
        note: '',
        bankAccountNumber: '',
        beneficiaryName: '',
        bankName: '',
        requestDate: '2026-06-02',
        status: 'PAID',
        postCompletionEditedFields: [],
        editHistory: [],
        createdById: 'u-pur',
        createdByName: 'Pur',
        createdAt: '2026-06-02',
        updatedAt: '2026-06-02',
      },
    ],
  };

  const step2 = reconcileProjectContractorMilestones(step1.project, fullCompletedProj);
  assert.deepEqual(
    step2.newlyCompletedEvents.map((e) => e.milestoneKey),
    ['CONTRACT', 'DNTT', 'PAID']
  );
  const computed = computeContractorMilestones(
    step2.project.contractors![0],
    step2.project
  );
  assert.equal(computed.completedStepsCount, 4);
  assert.equal(step2.project.contractors![0].status, 'Đã lập HĐ & Tạm ứng');
});
