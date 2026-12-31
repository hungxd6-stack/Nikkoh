import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import { getTotalExpensesAfterTax, shouldAutoShowBonusPopup } from './calculations';
import {
  completePaymentRequest,
  confirmPaymentRequestPaid,
  syncPaymentRequestsWithPurchaseOrders,
  upsertPaymentRequestDetails,
} from './paymentRequests';
import {
  canViewFinancialProjectTotals,
  isSiteSupervisor,
} from './permissions';
import {
  evaluateExpensesTabAlerts,
  evaluateHandoverTabAlerts,
  evaluateOverviewTabAlerts,
  evaluatePurchaseOrdersTabAlerts,
  evaluateWarrantyTabAlerts,
} from './projectAlerts';
import { syncPurchaseOrderToKt02, upsertPurchaseOrder } from './purchaseOrders';
import { normalizeLegacyProject } from './questBoard';
import {
  accountantDisburseSiteAdvance,
  listUnmatchedSettlementAttachments,
  resolveSiteAdvancePettySpent,
  computeAdvanceReconciliation,
  createFieldPoProposal,
  createSiteAdvanceRequest,
  getDisbursedOpenAdvancesForProject,
  getDisbursedOpenAdvancesForUser,
  markFieldPoProposalLinkedToPo,
  reconcileSiteAdvanceDifference,
  reviewFieldPoProposalAdvanceByPm,
  reviewSiteAdvanceByPm,
  submitSiteAdvanceSettlement,
  syncConstructionAdvancesToSiteAdvances,
} from './siteSupervisorWorkflow';

const mkUser = (id: string, role: UserAccount['role'], name = id): UserAccount => ({
  id,
  name,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900111222',
  salary: 20_000_000,
  onTimeRate: 96,
  qaScore: 95,
  completedCount: 3,
  specialty: 'Fitout',
});

const mkProject = (overrides: Partial<Project> = {}): Project =>
  normalizeLegacyProject({
    id: 'prj-sup-1',
    code: 'NK-SUP-01',
    name: 'Văn phòng Nikkoh Test',
    client: 'Chủ đầu tư ABC',
    location: 'Hà Nội',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 1_000_000_000,
    estimatedMaterialCost: 400_000_000,
    managementCost: 50_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 2.5,
    suppliers: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    startDate: '2026-06-01',
    endDate: '2026-09-01',
    stage: 'IN_EXECUTION',
    handoverAccepted: false,
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    directorId: 'u-dir',
    rejectedDirectorIds: [],
    leadPmId: 'u-pm',
    teamMemberIds: ['u-pm', 'u-sup', 'u-pur', 'u-acc'],
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-SMP-01',
      revision: 'Rev.01',
      issueDate: '2026-06-01',
      designer: 'Nikkoh Studio',
      drawingBasis: 'Hồ sơ TKTC',
      contactPerson: 'PM Nam',
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    contractors: [],
    kt02Entries: [],
    purchaseOrders: [],
    paymentRequests: [],
    fieldPoProposals: [],
    siteAdvances: [],
    ...overrides,
  });

test('SITE_SUPERVISOR hides financial totals, blocks bonus popup, and filters out sensitive financial alerts', () => {
  const supervisor = mkUser('u-sup', 'SITE_SUPERVISOR', 'Giám sát Hùng');
  const accountant = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán Lan');
  const purchasing = mkUser('u-pur', 'PURCHASING', 'Mua hàng Minh');

  assert.equal(isSiteSupervisor(supervisor), true);
  assert.equal(canViewFinancialProjectTotals(supervisor), false);
  assert.equal(canViewFinancialProjectTotals(accountant), true);

  const settledProject = mkProject({
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-01-01',
    settlementDueDays: 30,
    kt02Entries: [
      {
        id: 'kt-1',
        category: 'Chi phí khác',
        vendorName: 'BQL Tòa nhà XYZ',
        workScope: 'Phí thi công ngoài giờ',
        preTaxAmount: 400_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        variationAmount: 0,
        hasWarrantyRetention: true,
        warrantyPercent: 5,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [],
        isSettled: false,
        settledAmount: 0,
        status: 'Đã duyệt chi',
        approvedByName: 'Giám đốc Hưng',
        hasEditWarning: false,
        note: '',
        createdById: 'u-sa',
        createdByName: 'Giám đốc Hưng',
        createdByRole: 'SUPER_ADMIN',
        createdAt: '2026-06-01',
        updatedAt: '2026-06-01',
        editHistory: [],
      },
    ],
    materials: [
      {
        id: 'mat-1',
        category: 'Gỗ – Laminate – Melamine – Chỉ nẹp',
        code: 'MDF-01',
        colorCode: 'AC-01',
        nameAndSpec: 'Gỗ MDF chống ẩm',
        manufacturerAndDrawingCode: 'An Cường / NT-01',
        areaAndLocation: 'Phòng họp',
        drawingRefAndNotes: '',
        productionDays: 10,
        orderDate: '2026-06-01',
        requiredOnSiteDate: '2026-06-05',
        status: 'Chưa đặt hàng',
      },
    ],
    warrantyIncidents: [
      {
        id: 'war-1',
        title: 'Sửa bản lề cửa chính',
        description: 'Cửa bị xệ',
        severity: 'Trung bình',
        status: 'Đang xử lý',
        reportedByName: 'CĐT',
        reportedAt: '2026-06-15',
        assignedSupervisorId: 'u-sup',
        assignedSupervisorName: 'Giám sát Hùng',
        photoUrls: [],
        repairCost: 5_000_000,
      },
    ],
    siteAdvances: [
      {
        id: 'adv-sup-1',
        code: 'TU-NK-01',
        projectId: 'prj-sup-1',
        description: 'Tạm ứng mua phụ kiện gấp',
        requestedAmount: 5_000_000,
        neededDate: '2026-06-10',
        status: 'DISBURSED_OPEN',
        disbursedAmount: 5_000_000,
        disbursedDate: '2026-06-10',
        createdById: supervisor.id,
        createdByName: supervisor.name,
        createdByRole: supervisor.role,
        createdAt: '2026-06-09T08:00:00Z',
        updatedAt: '2026-06-10T08:00:00Z',
      },
    ],
  });

  // Never show bonus cashflow popup to SITE_SUPERVISOR
  assert.equal(shouldAutoShowBonusPopup(settledProject, supervisor), false);
  assert.equal(shouldAutoShowBonusPopup(settledProject, accountant), true);

  // Overview alerts: supervisor sees ONLY own proposal/advance alerts, NOT KT-02 / 70% / other roles' 24h quest slots
  const supOverviewAlerts = evaluateOverviewTabAlerts(
    settledProject,
    Date.now(),
    '2026-06-20',
    supervisor
  );
  assert.equal(
    supOverviewAlerts.some(
      (a) =>
        a.id.includes('kt02') ||
        a.id.includes('70') ||
        a.id.includes('warranty') ||
        a.title.toLowerCase().includes('quỹ thưởng')
    ),
    false
  );
  assert.equal(
    supOverviewAlerts.some((a) => a.id === 'ov-adv-open-adv-sup-1'),
    true
  );

  // Accountant still gets KT-02 alert, while supervisor does not
  const accExpenseAlerts = evaluateExpensesTabAlerts(settledProject, accountant);
  const supExpenseAlerts = evaluateExpensesTabAlerts(settledProject, supervisor);
  assert.equal(accExpenseAlerts.some((a) => a.id.includes('kt02')), true);
  assert.equal(supExpenseAlerts.some((a) => a.id.includes('kt02')), false);

  // Supervisor gets no warranty retention financial expiry alerts, while seeing assigned open warranty incident
  const supWarrantyAlerts = evaluateWarrantyTabAlerts(
    settledProject,
    '2027-06-01',
    supervisor
  );
  assert.equal(
    supWarrantyAlerts.some(
      (a) => a.id.startsWith('war-expiry-') || a.id.startsWith('war-bank-guarantee-')
    ),
    false
  );
  assert.equal(
    supWarrantyAlerts.some((a) => a.id === `war-open-${settledProject.id}`),
    true
  );

  // Supervisor gets no handover 30-day financial penalty alert
  const supHandoverAlerts = evaluateHandoverTabAlerts(
    settledProject,
    [],
    '2026-06-20',
    supervisor
  );
  assert.equal(
    supHandoverAlerts.some(
      (a) => a.id === 'ho-settlement-overdue' || a.id === 'ho-settlement-soon'
    ),
    false
  );

  // Purchasing sees field proposal alert when pending
  const projWithProposal = mkProject({
    fieldPoProposals: [
      {
        id: 'fpp-1',
        projectId: 'prj-sup-1',
        targetType: 'LABOR',
        partnerName: 'Tổ thợ sơn Hải',
        workScope: 'Sơn bả tầng 3',
        amount: 6_000_000,
        phone: '0911222333',
        idCardNumber: '001090001122',
        idCardFrontUrl: 'https://cdn.example/front.jpg',
        idCardBackUrl: 'https://cdn.example/back.jpg',
        hasInvoice: false,
        isPaidFromAdvance: false,
        status: 'PENDING_PURCHASING',
        createdById: supervisor.id,
        createdByName: supervisor.name,
        createdByRole: supervisor.role,
        createdAt: '2026-06-10T09:00:00Z',
        updatedAt: '2026-06-10T09:00:00Z',
      },
    ],
  });
  const purAlerts = evaluatePurchaseOrdersTabAlerts(projWithProposal, purchasing);
  assert.equal(
    purAlerts.some((a) => a.id === `po-fpo-pending-${projWithProposal.id}`),
    true
  );
});

test('Flow 1 & Case A vs Case B: Field PO proposal enforces CCCD, Case A locks ĐNTT & KT-02 and avoids double counting', () => {
  const supervisor = mkUser('u-sup', 'SITE_SUPERVISOR', 'Giám sát Hùng');
  const pm = mkUser('u-pm', 'PM', 'PM Nam');
  const purchasing = mkUser('u-pur', 'PURCHASING', 'Mua hàng Minh');
  const accountant = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán Lan');

  let project = mkProject();

  // First run Flow 2 up to DISBURSED_OPEN (10,000,000 VND advance)
  const advCreate = createSiteAdvanceRequest(project, supervisor, {
    description: 'Tạm ứng chi phí công trường đợt 1',
    requestedAmount: 10_000_000,
    neededDate: '2026-06-10',
  });
  assert.equal(advCreate.ok, true);
  project = { ...project, siteAdvances: advCreate.advances! };

  const advId = advCreate.advance!.id;
  const advApprove = reviewSiteAdvanceByPm(project, pm, advId, 'APPROVE');
  assert.equal(advApprove.ok, true);
  project = { ...project, siteAdvances: advApprove.advances! };

  const advDisburse = accountantDisburseSiteAdvance(project, accountant, advId, {
    disbursedAmount: 10_000_000,
    disbursedDate: '2026-06-11',
    voucherNumber: 'UNC-101',
  });
  assert.equal(advDisburse.ok, true);
  project = { ...project, siteAdvances: advDisburse.advances! };

  assert.equal(getDisbursedOpenAdvancesForUser(project, supervisor.id).length, 1);

  // Subcontractor proposal is blocked
  const invalidSub = createFieldPoProposal(project, supervisor, {
    targetType: 'SUBCONTRACTOR' as unknown as 'LABOR',
    partnerName: 'Thầu phụ ABC',
    workScope: 'MEP',
    amount: 5_000_000,
    phone: '0901',
    idCardNumber: '001',
    idCardFrontUrl: 'https://cdn.example/f.jpg',
    idCardBackUrl: 'https://cdn.example/b.jpg',
    hasInvoice: true,
    isPaidFromAdvance: false,
  });
  assert.equal(invalidSub.ok, false);

  // Missing CCCD back photo is blocked
  const missingCccd = createFieldPoProposal(project, supervisor, {
    targetType: 'LABOR',
    partnerName: 'Tổ thợ nề Tuấn',
    workScope: 'Xây trát tường',
    amount: 4_000_000,
    phone: '0901234567',
    idCardNumber: '001092001234',
    idCardFrontUrl: 'https://cdn.example/f.jpg',
    idCardBackUrl: '',
    hasInvoice: false,
    isPaidFromAdvance: true,
    linkedAdvanceId: advId,
  });
  assert.equal(missingCccd.ok, false);

  // Valid Case-A proposal (4,000,000 VND paid from advance)
  const caseAProp = createFieldPoProposal(project, supervisor, {
    targetType: 'LABOR',
    partnerName: 'Tổ thợ nề Tuấn',
    workScope: 'Xây trát tường',
    amount: 4_000_000,
    phone: '0901234567',
    idCardNumber: '001092001234',
    idCardFrontUrl: 'https://cdn.example/f.jpg',
    idCardBackUrl: 'https://cdn.example/b.jpg',
    hasInvoice: false,
    isPaidFromAdvance: true,
    linkedAdvanceId: advId,
  });
  assert.equal(caseAProp.ok, true);
  assert.equal(caseAProp.proposal!.status, 'PENDING_PM_ADVANCE_APPROVAL');
  project = { ...project, fieldPoProposals: caseAProp.proposals! };

  // Before PM approves deduction from advance, advance reconciliation has not deducted yet
  const recBeforePm = computeAdvanceReconciliation(project.siteAdvances![0], project);
  assert.equal(recBeforePm.linkedPoSpent, 0);

  // PM approves spending from advance -> immediately counted once & sent to Purchasing for archival PO
  const pmApproveAdvSpend = reviewFieldPoProposalAdvanceByPm(
    project,
    pm,
    caseAProp.proposal!.id,
    'APPROVE_ADVANCE',
    'Đồng ý trừ quỹ tạm ứng'
  );
  assert.equal(pmApproveAdvSpend.ok, true);
  assert.equal(pmApproveAdvSpend.proposal!.status, 'PENDING_PURCHASING');
  assert.equal(pmApproveAdvSpend.proposal!.pmAdvanceDecision, 'APPROVED_ADVANCE');
  project = { ...project, fieldPoProposals: pmApproveAdvSpend.proposals! };

  const recBeforePo = computeAdvanceReconciliation(project.siteAdvances![0], project);
  assert.equal(recBeforePo.linkedPoSpent, 4_000_000);

  // Purchasing creates Case-A PO from proposal
  const poARes = upsertPurchaseOrder(project.purchaseOrders ?? [], purchasing, {
    poNumber: '2026.06.12 - TUAN - NIKKOH - NK-SUP-01 - 00',
    poDate: '2026-06-12',
    partnerType: 'LABOR',
    partnerCode: 'TUAN',
    partnerName: 'Tổ thợ nề Tuấn',
    partnerAttention: '',
    partnerAddress: '',
    partnerEmail: '',
    partnerMobile: '0901234567',
    partnerTaxCode: '',
    partnerIdCard: '001092001234',
    partnerIdCardFrontUrl: 'https://cdn.example/f.jpg',
    partnerIdCardBackUrl: 'https://cdn.example/b.jpg',
    refText: '',
    workScope: 'Xây trát tường',
    preTaxAmount: 4_000_000,
    vatPercent: 0,
    contractNumber: '',
    installments: [
      {
        id: 'inst-a-1',
        label: 'Đợt 1 - Thanh toán 100%',
        percent: 100,
        amount: 4_000_000,
        dueCondition: 'Đã chi từ tạm ứng',
        paymentDays: 0,
        isPaid: false,
      },
    ],
    bankAccountNumber: '',
    bankName: '',
    bankAccountHolder: '',
    startDate: '2026-06-12',
    endDate: '2026-06-15',
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    warrantyMonths: 0,
    isPaidFromAdvance: true,
    linkedAdvanceId: advId,
    linkedFieldProposalId: caseAProp.proposal!.id,
  });
  assert.equal(poARes.ok, true);

  const nextProposals = markFieldPoProposalLinkedToPo(
    project.fieldPoProposals!,
    caseAProp.proposal!.id,
    poARes.purchaseOrder!
  );
  const kt02A = syncPurchaseOrderToKt02(
    poARes.purchaseOrder!,
    project.kt02Entries ?? [],
    purchasing
  );
  // Case-A PO MUST NOT create duplicate KT-02 row
  assert.equal(kt02A.entries.length, 0);

  project = {
    ...project,
    purchaseOrders: poARes.purchaseOrders!,
    fieldPoProposals: nextProposals,
    kt02Entries: kt02A.entries,
  };

  // Case-A PO MUST NOT generate any PaymentRequest (ĐNTT)
  const dnttSyncA = syncPaymentRequestsWithPurchaseOrders(project, purchasing);
  assert.equal(dnttSyncA.paymentRequests.length, 0);

  // Confirm advance reconciliation still counts 4,000,000 ONCE (no double count between PO and proposal)
  const recAfterPo = computeAdvanceReconciliation(project.siteAdvances![0], project);
  assert.equal(recAfterPo.linkedPoSpent, 4_000_000);
  assert.equal(recAfterPo.linkedPoItems.length, 1);
  assert.equal(recAfterPo.linkedPoItems[0].source, 'PO');

  // Guard checks on paymentRequests mutations even if a bogus request exists pointing to Case-A PO
  const bogusReqId = 'pr-bogus-a';
  const projectWithBogus = {
    ...project,
    paymentRequests: [
      {
        id: bogusReqId,
        requestNumber: 'ĐNTT-BOGUS',
        projectId: project.id,
        poId: poARes.purchaseOrder!.id,
        poNumberDisplay: poARes.purchaseOrder!.poNumber,
        installmentId: 'inst-a-1',
        installmentLabel: 'Đợt 1',
        installmentOrder: 1,
        projectTitleHeader: 'Test',
        basisType: 'PO' as const,
        contractNumber: poARes.purchaseOrder!.poNumber,
        contractDate: '2026-06-12',
        partnerName: 'Tổ thợ nề Tuấn',
        contractTotalAmount: 4_000_000,
        installmentPercent: 100,
        requestedAmount: 4_000_000,
        actualPaymentAmount: 4_000_000,
        note: '',
        bankAccountNumber: '',
        beneficiaryName: '',
        bankName: '',
        requestDate: '2026-06-12',
        status: 'DRAFT' as const,
        createdById: purchasing.id,
        createdByName: purchasing.name,
        createdAt: '2026-06-12T10:00:00Z',
        updatedAt: '2026-06-12T10:00:00Z',
        postCompletionEditedFields: [],
        editHistory: [],
      },
    ],
  };

  assert.equal(
    upsertPaymentRequestDetails(
      projectWithBogus.paymentRequests,
      purchasing,
      bogusReqId,
      { note: 'try' },
      undefined,
      projectWithBogus.purchaseOrders
    ).ok,
    false
  );
  assert.equal(
    completePaymentRequest(
      projectWithBogus.paymentRequests,
      purchasing,
      bogusReqId,
      undefined,
      projectWithBogus.purchaseOrders
    ).ok,
    false
  );
  assert.equal(
    confirmPaymentRequestPaid(projectWithBogus, accountant, bogusReqId, {
      paidAmount: 4_000_000,
      paidDate: '2026-06-12',
    }).ok,
    false
  );

  // Case B (not paid from advance): creates ĐNTT and KT-02 normally
  const poBRes = upsertPurchaseOrder(project.purchaseOrders!, purchasing, {
    poNumber: '2026.06.13 - MINHPHAT - NIKKOH - NK-SUP-01 - 01',
    poDate: '2026-06-13',
    partnerType: 'SUPPLIER',
    partnerCode: 'MINHPHAT',
    partnerName: 'Cửa hàng VLXD Minh Phát',
    partnerAttention: '',
    partnerAddress: '',
    partnerEmail: '',
    partnerMobile: '0909888777',
    partnerTaxCode: '',
    refText: '',
    workScope: 'Ống nước & phụ kiện',
    preTaxAmount: 3_000_000,
    vatPercent: 8,
    contractNumber: '',
    installments: [
      {
        id: 'inst-b-1',
        label: 'Đợt 1 - 100%',
        percent: 100,
        amount: 3_240_000,
        dueCondition: 'Sau giao hàng',
        paymentDays: 7,
        isPaid: false,
      },
    ],
    bankAccountNumber: '123456',
    bankName: 'VCB',
    bankAccountHolder: 'MINH PHAT',
    startDate: '2026-06-13',
    endDate: '2026-06-14',
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    warrantyMonths: 0,
    isPaidFromAdvance: false,
  });
  assert.equal(poBRes.ok, true);

  const kt02B = syncPurchaseOrderToKt02(
    poBRes.purchaseOrder!,
    project.kt02Entries ?? [],
    purchasing
  );
  assert.equal(kt02B.entries.length, 1);

  const dnttSyncB = syncPaymentRequestsWithPurchaseOrders(
    { ...project, purchaseOrders: poBRes.purchaseOrders! },
    purchasing
  );
  assert.equal(dnttSyncB.paymentRequests.length, 1);
  assert.equal(dnttSyncB.paymentRequests[0].poId, poBRes.purchaseOrder!.id);
});

test('Flow 2: Site Advance surplus return & overage PM-approval + Accountant payment lifecycle', () => {
  const supervisor = mkUser('u-sup', 'SITE_SUPERVISOR', 'Giám sát Hùng');
  const pm = mkUser('u-pm', 'PM', 'PM Nam');
  const accountant = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán Lan');

  // --- Scenario A: Surplus (Advance 10M, Actual spent 7M -> Surplus 3M) ---
  let project = mkProject();
  const c1 = createSiteAdvanceRequest(project, supervisor, {
    description: 'Tạm ứng vật tư phụ tuần 1',
    requestedAmount: 10_000_000,
    neededDate: '2026-06-10',
  });
  assert.equal(c1.ok, true);
  project = { ...project, siteAdvances: c1.advances! };
  const adv1Id = c1.advance!.id;

  project = {
    ...project,
    siteAdvances: reviewSiteAdvanceByPm(project, pm, adv1Id, 'APPROVE').advances!,
  };
  project = {
    ...project,
    siteAdvances: accountantDisburseSiteAdvance(project, accountant, adv1Id, {
      disbursedAmount: 10_000_000,
      disbursedDate: '2026-06-11',
      voucherNumber: 'UNC-201',
    }).advances!,
  };

  // Add a 4M Case-A PO + 3M manual expense = 7M spent (< 10M advance -> 3M surplus)
  project = {
    ...project,
    purchaseOrders: [
      {
        id: 'po-adv-only',
        poNumber: '2026.06.12 - THO - NIKKOH - NK-SUP-01 - 00',
        revision: 0,
        poDate: '2026-06-12',
        partnerType: 'LABOR',
        partnerCode: 'THO',
        partnerName: 'Tổ thợ A',
        partnerAttention: '',
        partnerAddress: '',
        partnerEmail: '',
        partnerMobile: '0901',
        partnerTaxCode: '',
        refText: '',
        workScope: 'Phá dỡ',
        preTaxAmount: 4_000_000,
        vatPercent: 0,
        contractNumber: '',
        installments: [],
        bankAccountNumber: '',
        bankName: '',
        bankAccountHolder: '',
        startDate: '2026-06-12',
        endDate: '2026-06-13',
        warrantyMode: 'NONE',
        warrantyRetentionPercent: 0,
        warrantyMonths: 0,
        status: 'COMPLETED',
        isPaidFromAdvance: true,
        linkedAdvanceId: adv1Id,
        createdById: 'u-pur',
        createdByName: 'Mua hàng Minh',
        createdByRole: 'PURCHASING',
        createdAt: '2026-06-12T10:00:00Z',
        updatedAt: '2026-06-12T10:00:00Z',
        postCompletionEditedFields: [],
        editHistory: [],
        contractStatus: 'DRAFT',
        contractPostCompletionEditedFields: [],
      },
    ],
  };

  const submitSurplus = submitSiteAdvanceSettlement(project, supervisor, adv1Id, {
    manualSpentAmount: 3_000_000,
    attachments: [
      {
        id: 'att-1',
        name: 'hoadon-le.jpg',
        url: 'https://cdn.example/hoadon.jpg',
        uploadedAt: '2026-06-14T10:00:00Z',
        uploadedByName: supervisor.name,
      },
    ],
    note: 'Còn dư 3 triệu hoàn trả công ty',
  });
  assert.equal(submitSurplus.ok, true);
  project = { ...project, siteAdvances: submitSurplus.advances! };

  const sumSurplus = computeAdvanceReconciliation(project.siteAdvances![0], project);
  assert.equal(sumSurplus.linkedPoSpent, 4_000_000);
  assert.equal(sumSurplus.manualSpentAmount, 3_000_000);
  assert.equal(sumSurplus.totalActualSpent, 7_000_000);
  assert.equal(sumSurplus.difference, 3_000_000);
  assert.equal(sumSurplus.surplusAmount, 3_000_000);
  assert.equal(sumSurplus.overageAmount, 0);

  const settleSurplus = reconcileSiteAdvanceDifference(
    project,
    accountant,
    adv1Id,
    'CONFIRM_SURPLUS_RETURNED'
  );
  assert.equal(settleSurplus.ok, true);
  assert.equal(settleSurplus.advance!.status, 'SETTLED');
  assert.equal(settleSurplus.advance!.reconciliationAction, 'SURPLUS_RETURNED');

  // --- Scenario B: Overage (Advance 10M, Actual spent 12.5M -> Overage 2.5M) ---
  let project2 = mkProject();
  const c2 = createSiteAdvanceRequest(project2, supervisor, {
    description: 'Tạm ứng bốc xếp & vật tư phát sinh',
    requestedAmount: 10_000_000,
    neededDate: '2026-06-15',
  });
  assert.equal(c2.ok, true);
  project2 = { ...project2, siteAdvances: c2.advances! };
  const adv2Id = c2.advance!.id;
  project2 = {
    ...project2,
    siteAdvances: reviewSiteAdvanceByPm(project2, pm, adv2Id, 'APPROVE').advances!,
  };
  project2 = {
    ...project2,
    siteAdvances: accountantDisburseSiteAdvance(project2, accountant, adv2Id, {
      disbursedAmount: 10_000_000,
      disbursedDate: '2026-06-15',
    }).advances!,
  };
  const submitOverage = submitSiteAdvanceSettlement(project2, supervisor, adv2Id, {
    manualSpentAmount: 12_500_000,
    attachments: [
      {
        id: 'att-2',
        name: 'hoadon-vuot.jpg',
        url: 'https://cdn.example/vuot.jpg',
        uploadedAt: '2026-06-18T10:00:00Z',
        uploadedByName: supervisor.name,
      },
    ],
  });
  assert.equal(submitOverage.ok, true);
  project2 = { ...project2, siteAdvances: submitOverage.advances! };

  const sumOverage = computeAdvanceReconciliation(project2.siteAdvances![0], project2);
  assert.equal(sumOverage.difference, -2_500_000);
  assert.equal(sumOverage.overageAmount, 2_500_000);

  // Unauthorized role (PM) cannot directly pay overage
  const blockedPay = reconcileSiteAdvanceDifference(
    project2,
    pm,
    adv2Id,
    'CONFIRM_OVERAGE_PAID'
  );
  assert.equal(blockedPay.ok, false);

  // PM approves overage
  const pmApproveOverage = reconcileSiteAdvanceDifference(
    project2,
    pm,
    adv2Id,
    'PM_APPROVE_OVERAGE'
  );
  assert.equal(pmApproveOverage.ok, true);
  assert.equal(pmApproveOverage.advance!.reconciliationAction, 'OVERAGE_PM_APPROVED');
  project2 = { ...project2, siteAdvances: pmApproveOverage.advances! };

  // Accountant pays overage -> SETTLED (also permitted directly without waiting for PM, matching SUPER_ADMIN)
  const acctPayOverage = reconcileSiteAdvanceDifference(
    project2,
    accountant,
    adv2Id,
    'CONFIRM_OVERAGE_PAID'
  );
  assert.equal(acctPayOverage.ok, true);
  assert.equal(acctPayOverage.advance!.status, 'SETTLED');
  assert.equal(acctPayOverage.advance!.reconciliationAction, 'OVERAGE_PAID');
});

test('Auto-syncs existing construction advance ("Tạm ứng chi phí thi công") with zero double-counting and supports PM redirect to new fund', () => {
  const pm = mkUser('u-pm', 'PM', 'PM Chính');
  const supervisor = mkUser('u-sup', 'SITE_SUPERVISOR', 'Trần Tăng Cường');

  const projectWithLegacyAdvance = mkProject({
    leadPmId: pm.id,
    expenses: [
      {
        id: 'exp-legacy-adv-1',
        category: 'Chi phí khác',
        description: 'Tạm ứng chi phí thi công',
        preTaxAmount: 20_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Trần Tăng Cường',
        enteredById: supervisor.id,
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: 'UNC-20M.pdf',
        date: '2026-06-05',
      },
      {
        id: 'exp-normal-1',
        category: 'Chi phí khác',
        description: 'Vận chuyển thiết bị điện',
        preTaxAmount: 3_000_000,
        vatPercent: 10,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'HD-3M.pdf',
        date: '2026-06-06',
      },
    ],
  });

  // 1. Auto-sync detects "Tạm ứng chi phí thi công" and maps Trần Tăng Cường + 20,000,000 VND
  const synced = syncConstructionAdvancesToSiteAdvances(projectWithLegacyAdvance);
  assert.equal(synced.length, 1);
  assert.equal(synced[0].isAutoSyncedFromExpense, true);
  assert.equal(synced[0].disbursedAmount, 20_000_000);
  assert.equal(synced[0].holderName, 'Trần Tăng Cường');
  assert.equal(synced[0].status, 'DISBURSED_OPEN');

  // 2. Open disbursed advance (20M) is counted ONCE in Group 2 + normal expense (3.3M) = 23.3M (zero double-counting)
  assert.equal(getTotalExpensesAfterTax(projectWithLegacyAdvance), 23_300_000);

  // 3. Supervisor sees the auto-synced 20M advance in dropdown and submits proposal
  const openList = getDisbursedOpenAdvancesForProject(projectWithLegacyAdvance, supervisor.id);
  assert.equal(openList.length, 1);
  const propRes = createFieldPoProposal(projectWithLegacyAdvance, supervisor, {
    targetType: 'SUPPLIER',
    partnerName: 'Cửa hàng vật tư Minh Phát',
    workScope: 'Mua ống gen, băng keo, vít thạch cao',
    amount: 4_500_000,
    phone: '0988777666',
    idCardNumber: '001090005555',
    idCardFrontUrl: 'https://cdn.example/front.jpg',
    idCardBackUrl: 'https://cdn.example/back.jpg',
    hasInvoice: true,
    isPaidFromAdvance: true,
    linkedAdvanceId: openList[0].id,
  });
  assert.equal(propRes.ok, true);
  assert.equal(propRes.proposal!.status, 'PENDING_PM_ADVANCE_APPROVAL');

  const projPendingPm: Project = {
    ...projectWithLegacyAdvance,
    siteAdvances: synced,
    fieldPoProposals: propRes.proposals!,
  };

  // 4. PM chooses "Từ chối dùng quỹ tạm ứng (Chuyển Purchasing đi tiền mới)"
  const redirectRes = reviewFieldPoProposalAdvanceByPm(
    projPendingPm,
    pm,
    propRes.proposal!.id,
    'REDIRECT_TO_NEW_FUND',
    'Giữ quỹ tạm ứng cho đội thợ nề, khoản vật tư này chuyển nguồn tiền mới'
  );
  assert.equal(redirectRes.ok, true);
  assert.equal(redirectRes.proposal!.status, 'PENDING_PURCHASING');
  assert.equal(redirectRes.proposal!.isPaidFromAdvance, false);
  assert.equal(redirectRes.proposal!.linkedAdvanceId, undefined);
  assert.equal(redirectRes.proposal!.pmAdvanceDecision, 'REDIRECTED_TO_NEW_FUND');
  // Original supervisor attachments & inputs remain intact
  assert.equal(redirectRes.proposal!.idCardFrontUrl, 'https://cdn.example/front.jpg');
  assert.equal(redirectRes.proposal!.idCardBackUrl, 'https://cdn.example/back.jpg');

  const projAfterRedirect: Project = {
    ...projPendingPm,
    fieldPoProposals: redirectRes.proposals!,
  };
  const recAfterRedirect = computeAdvanceReconciliation(synced[0], projAfterRedirect);
  assert.equal(recAfterRedirect.linkedPoSpent, 0);
  assert.equal(recAfterRedirect.difference, 20_000_000);
});

test('resolveSiteAdvancePettySpent counts expense lines once and keeps unmatched receipts visible', () => {
  const spent = resolveSiteAdvancePettySpent({
    manualSpentAmount: 500_000,
    expenseItems: [
      {
        id: 'line-1',
        date: '2026-11-28',
        description: 'Taxi',
        amount: 500_000,
        receiptUrl: 'https://cdn.example/taxi.jpg',
      },
    ],
  });
  assert.equal(spent, 500_000);

  const unmatched = listUnmatchedSettlementAttachments({
    expenseItems: [
      {
        id: 'line-1',
        date: '2026-11-28',
        description: 'Taxi',
        amount: 500_000,
        receiptUrl: 'https://cdn.example/reupload-taxi.jpg',
        receiptName: '1797270823037_taxi.jpg',
      },
    ],
    settlementAttachments: [
      {
        id: 'att-1',
        name: 'mb.jpg',
        url: 'https://cdn.example/mb.jpg',
        uploadedAt: '2026-12-14T17:33:57.318Z',
        uploadedByName: 'PM',
      },
      {
        id: 'att-2',
        name: 'taxi.png',
        url: 'https://cdn.example/taxi.jpg',
        uploadedAt: '2026-12-14T17:53:43.900Z',
        uploadedByName: 'PM',
      },
    ],
  });
  assert.equal(unmatched.length, 1);
  assert.equal(unmatched[0].name, 'mb.jpg');
});

