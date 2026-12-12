import test from 'node:test';
import assert from 'node:assert/strict';
import { Kt02Entry, Project, PurchaseOrder, SiteAdvanceRequest, UserAccount } from '../types/nikkoh';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
  getTotalExpensesAfterTax,
} from './calculations';
import { computeVerifiedProjectSpendSummary } from './expenseSummaryBars';
import {
  resolveBonusSettlementForDisplay,
  syncSettledProjectsBonusSettlements,
} from './bonusSettlement';

const adminUser: UserAccount = {
  id: 'u-sa',
  name: 'Giám đốc Nikkoh',
  email: 'admin@nikkoh.vn',
  passwordHash: 'test',
  role: 'SUPER_ADMIN',
  status: 'ACTIVE',
  createdBy: 'system',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 60_000_000,
  onTimeRate: 100,
  qaScore: 100,
  completedCount: 10,
  specialty: 'Điều hành',
  personalTaxRate: 10,
};

const pmUser: UserAccount = {
  ...adminUser,
  id: 'u-pm',
  name: 'PM Nguyễn Văn A',
  email: 'pm@nikkoh.vn',
  role: 'PM',
};

const supUser: UserAccount = {
  ...adminUser,
  id: 'u-sup',
  name: 'GS Trần Văn B',
  email: 'sup@nikkoh.vn',
  role: 'SITE_SUPERVISOR',
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-fin-1',
    code: 'NK-FIN-01',
    name: 'Dự án Chuẩn hóa Tài chính 4 Nhóm',
    client: 'CĐT Alpha',
    location: 'TP.HCM',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    stage: 'IN_EXECUTION',
    contractValue: 500_000_000,
    estimatedSubcontractorCost: 300_000_000,
    estimatedMaterialCost: 50_000_000,
    managementCost: 15_000_000,
    diplomaticCost: 10_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    budgetMode: 'PROFIT_TARGET',
    isDirectPM: true,
    isAutoSmallProject: false,
    directPMNote: '',
    directorId: null,
    rejectedDirectorIds: [],
    leadPmId: pmUser.id,
    teamMemberIds: [pmUser.id, supUser.id],
    createdById: adminUser.id,
    createdByRole: 'SUPER_ADMIN',
    questSlots: [],
    suppliers: [],
    contractors: [],
    expenses: [],
    kt02Entries: [],
    purchaseOrders: [],
    siteAdvances: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-FIN-01-SMP',
      revision: 'Rev.01',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'Hồ sơ TKBVTC',
      contactPerson: adminUser.name,
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    handoverAccepted: false,
    ...overrides,
  };
}

test('calculateProjectFinancials aggregates all 4 cost groups accurately with zero double-counting and 100% cross-view parity', () => {
  // === GROUP 1: PO / Hợp đồng / Tổ thợ ===
  // 1a. Active PO with finalSettlementAmount = 120M (overrides original 150M!), paid 80M -> Remaining 40M
  const po1: PurchaseOrder = {
    id: 'po-1',
    poNumber: 'PO-001',
    revision: 0,
    projectId: 'p-fin-1',
    partnerType: 'SUBCONTRACTOR',
    partnerName: 'Thầu phụ Perfecthome',
    workScope: 'Thi công nội thất gỗ',
    preTaxAmount: 150_000_000,
    vatPercent: 0,
    finalSettlementAmount: 120_000_000,
    status: 'APPROVED',
    linkedKt02EntryId: 'kt-1',
    linkedContractorId: 'c-1',
    createdById: adminUser.id,
    createdByName: adminUser.name,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
  } as unknown as PurchaseOrder;

  const kt1: Kt02Entry = {
    id: 'kt-1',
    purchaseOrderId: 'po-1',
    contractorId: 'c-1',
    category: 'Nhà thầu phụ',
    vendorName: 'Thầu phụ Perfecthome',
    workScope: 'Thi công nội thất gỗ',
    preTaxAmount: 150_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    installments: [
      { id: 'inst-1', label: 'Đợt 1', amount: 80_000_000, date: '2026-02-01', approved: true, note: '' },
    ],
    isSettled: true,
    settledAmount: 120_000_000,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    status: 'Đã quyết toán',
    hasEditWarning: false,
    editHistory: [],
    note: '',
    createdById: adminUser.id,
    createdByName: adminUser.name,
    createdByRole: 'SUPER_ADMIN',
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
  };

  // 1b. Cancelled PO & KT-02 row -> MUST BE EXCLUDED (0 đ)
  const poCancelled: PurchaseOrder = {
    ...po1,
    id: 'po-cancel',
    poNumber: 'PO-002',
    status: 'CANCELLED',
    linkedKt02EntryId: 'kt-cancel',
    linkedContractorId: undefined,
  };
  const ktCancelled: Kt02Entry = {
    ...kt1,
    id: 'kt-cancel',
    purchaseOrderId: 'po-cancel',
    contractorId: undefined,
    vendorName: 'NCC Đã Hủy',
    preTaxAmount: 90_000_000,
    settledAmount: 0,
    isSettled: false,
    installments: [],
    status: 'ĐÃ HỦY BỎ' as Kt02Entry['status'],
  };

  // 1c. Duplicate draft proposal for contractor c-1 (already covered by po-1) -> MUST BE EXCLUDED
  const ktDraftDup: Kt02Entry = {
    ...kt1,
    id: 'kt-draft-dup',
    purchaseOrderId: undefined,
    contractorId: 'c-1',
    preTaxAmount: 150_000_000,
    settledAmount: 0,
    isSettled: false,
    installments: [],
    status: 'Chờ Purchasing lập PO & HĐ',
  };

  // 1d. PO paid from site advance -> MUST BE EXCLUDED from Group 1 (already counted in Group 2 advance)
  const poPaidFromAdvance: PurchaseOrder = {
    ...po1,
    id: 'po-from-adv',
    poNumber: 'PO-003',
    partnerName: 'Tổ thợ phụ công trường',
    preTaxAmount: 12_000_000,
    finalSettlementAmount: undefined,
    isPaidFromAdvance: true,
    linkedAdvanceId: 'adv-settled',
    linkedKt02EntryId: 'kt-from-adv',
    linkedContractorId: undefined,
  };
  const ktPaidFromAdvance: Kt02Entry = {
    ...kt1,
    id: 'kt-from-adv',
    purchaseOrderId: 'po-from-adv',
    contractorId: undefined,
    preTaxAmount: 12_000_000,
    settledAmount: 0,
    isSettled: false,
    installments: [{ id: 'i-adv', label: 'Trừ TU', amount: 12_000_000, date: '2026-02-05', approved: true, note: '' }],
    status: 'Đã duyệt chi',
  };

  // === GROUP 2: Tạm ứng & Chi phí ngoài công trường ===
  // 2a. Open disbursed site advance: disbursed 20M -> counts 20M (linked expense MUST NOT double-count)
  const advOpen: SiteAdvanceRequest = {
    id: 'adv-open',
    code: 'TU-01',
    projectId: 'p-fin-1',
    description: 'Tạm ứng mua vật tư phụ đợt 1',
    requestedAmount: 20_000_000,
    disbursedAmount: 20_000_000,
    neededDate: '2026-02-01',
    note: '',
    requestAttachments: [],
    status: 'DISBURSED_OPEN',
    linkedExpenseId: 'exp-adv-adv-open',
    createdById: supUser.id,
    createdByName: supUser.name,
    createdByRole: 'SITE_SUPERVISOR',
    createdAt: '2026-02-01',
    updatedAt: '2026-02-01',
  };

  // 2b. Settled site advance: disbursed 25M, spent 12M (po-from-adv) + 5M manual = 17M (8M surplus returned)
  // -> counts EXACT settled spend 17M! Linked expense MUST NOT double-count!
  const advSettled: SiteAdvanceRequest = {
    id: 'adv-settled',
    code: 'TU-02',
    projectId: 'p-fin-1',
    description: 'Tạm ứng nhân công phát sinh',
    requestedAmount: 25_000_000,
    disbursedAmount: 25_000_000,
    manualSpentAmount: 5_000_000,
    neededDate: '2026-02-02',
    note: '',
    requestAttachments: [],
    status: 'SETTLED',
    reconciliationAction: 'SURPLUS_RETURNED',
    linkedExpenseId: 'exp-adv-adv-settled',
    createdById: supUser.id,
    createdByName: supUser.name,
    createdByRole: 'SITE_SUPERVISOR',
    createdAt: '2026-02-02',
    updatedAt: '2026-02-10',
  };

  // 2c. Pending advance (not yet disbursed) -> MUST BE 0 đ
  const advPending: SiteAdvanceRequest = {
    ...advOpen,
    id: 'adv-pending',
    code: 'TU-03',
    requestedAmount: 15_000_000,
    disbursedAmount: undefined,
    status: 'PENDING_PM_APPROVAL',
    linkedExpenseId: undefined,
  };

  const project = makeProject({
    contractValue: 500_000_000,
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 40,
      warrantyMode: 'CASH_RETENTION',
      actualOriginalContractValue: 480_000_000, // Adjusted settlement 480M + 20M addendum = 500M
      settlementAddenda: [{ id: 'a1', addendumNumber: 'PL-01', amount: 20_000_000 }],
    },
    purchaseOrders: [po1, poCancelled, poPaidFromAdvance],
    kt02Entries: [kt1, ktCancelled, ktDraftDup, ktPaidFromAdvance],
    siteAdvances: [advOpen, advSettled, advPending],
    expenses: [
      // Linked advance expense for adv-open (MUST NOT double-count)
      {
        id: 'exp-adv-adv-open',
        category: 'Chi phí khác',
        description: '[Tạm ứng công trường] TU-01',
        preTaxAmount: 20_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'unc-tu1.pdf',
        date: '2026-02-01',
        approvalStatus: 'Đã duyệt',
      },
      // Linked advance expense for adv-settled (MUST NOT double-count)
      {
        id: 'exp-adv-adv-settled',
        category: 'Chi phí khác',
        description: '[Tạm ứng đã hoàn ứng] TU-02',
        preTaxAmount: 17_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'qt-tu2.pdf',
        date: '2026-02-10',
        approvalStatus: 'Đã duyệt',
      },
      // Out-of-pocket TH3 reimbursement -> Group 2 (10M)
      {
        id: 'exp-th3',
        category: 'Chi phí khác',
        description: 'Hoàn ứng tiền mua khóa cửa gấp',
        preTaxAmount: 10_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        flowType: 'PERSONAL_REIMBURSEMENT',
        workflowStatus: 'COMPLETED',
        approvalStatus: 'Đã duyệt',
        enteredBy: pmUser.name,
        enteredByRole: 'PM',
        attachmentName: 'hd-khoa.pdf',
        date: '2026-02-12',
      },
      // Group 3: Internal non-PO expense (Chi phí quản lý / tòa nhà / bảo hiểm) -> 30M + 10% VAT = 33M
      {
        id: 'exp-internal-1',
        category: 'Chi phí quản lý',
        description: 'Phí quản lý thi công tòa nhà & bảo hiểm công trình',
        preTaxAmount: 30_000_000,
        vatPercent: 10,
        tncnPercent: 0,
        workflowStatus: 'COMPLETED',
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'hd-toanha.pdf',
        date: '2026-02-14',
      },
      // Group 4: Extra TNCN tax & invoice processing fee supplements -> 3M + 2M = 5M
      {
        id: 'exp-tax-1',
        category: 'Nộp Thuế TNCN',
        description: 'Thuế TNCN 10% chi phí ngoài',
        preTaxAmount: 3_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        isNoPersonalTransfer: true,
        linkedExpenseId: 'exp-internal-1',
        workflowStatus: 'COMPLETED',
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'thue-tncn.pdf',
        date: '2026-02-15',
      },
      {
        id: 'exp-fee-1',
        category: 'Phí xử lý hóa đơn',
        description: 'Phí xử lý hóa đơn đầu vào',
        preTaxAmount: 2_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        isNoPersonalTransfer: true,
        linkedExpenseId: 'exp-internal-1',
        workflowStatus: 'COMPLETED',
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'phi-hd.pdf',
        date: '2026-02-15',
      },
      // Unapproved / pending internal expense -> MUST BE EXCLUDED
      {
        id: 'exp-pending',
        category: 'Chi phí khác',
        description: 'Khoản chi chờ duyệt',
        preTaxAmount: 50_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        workflowStatus: 'PENDING_LEADER_APPROVAL',
        approvalStatus: 'Chờ duyệt',
        enteredBy: supUser.name,
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: '',
        date: '2026-02-16',
      },
      // Sub-expense marked "Chi từ nguồn tạm ứng công trường" -> MUST BE EXCLUDED
      {
        id: 'exp-from-adv-note',
        category: 'Chi phí khác',
        description: 'Mua băng keo (Chi từ nguồn tạm ứng công trường)',
        preTaxAmount: 4_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: supUser.name,
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: 'bill.jpg',
        date: '2026-02-16',
      },
    ],
  });

  const fin = calculateProjectFinancials(project);

  // Verify exact 4-group breakdown
  assert.equal(fin.effectiveContractValue, 500_000_000);
  assert.equal(fin.group1PoActualPaid, 80_000_000);
  assert.equal(fin.group1PoCommitted, 120_000_000);
  assert.equal(fin.group1PoProjectedPayable, 40_000_000);
  assert.equal(fin.group2SiteAdvancesOpenPaid, 20_000_000);
  assert.equal(fin.group2SiteAdvancesSettledPaid, 17_000_000);
  assert.equal(fin.group2OutOfPocketPaid, 10_000_000);
  assert.equal(fin.group2TotalPaid, 47_000_000);
  assert.equal(fin.group3InternalExpensesPaid, 33_000_000);
  assert.equal(fin.group4TaxAndInvoiceFeesPaid, 5_000_000);

  // Total Actual Spent = 80M + 47M + 33M + 5M = 165M
  assert.equal(fin.totalActualSpent, 165_000_000);
  // Total Projected Payable = 40M
  assert.equal(fin.totalProjectedPayable, 40_000_000);
  // Total Committed Spend = 165M + 40M = 205M
  assert.equal(fin.totalCommittedSpend, 205_000_000);

  // In-progress Ex-VAT (8%) & CIT (17%) Net Profit:
  // netRevenue = round(500M / 1.08) = 462,962,963
  // Group 1/2/3/4 items in this fixture have vatPercent=0 except kt02-1 (hasVat=false) & exp-int-1 (vatPercent=10 on 30M -> 33M gross, 30M net!)
  // So netTotalCost = 205M - 3M (VAT 10% stripped from exp-int-1) = 202M
  // EBT = 462,962,963 - 202,000,000 = 260,962,963
  // CIT (17%) = round(260,962,963 * 0.17) = 44,363,704
  // Net Profit After Tax = 260,962,963 - 44,363,704 = 216,599,259
  const expectedNetRevenue = Math.round(500_000_000 / 1.08);
  const expectedInProgressNetCost = 202_000_000;
  const expectedInProgressEbt = expectedNetRevenue - expectedInProgressNetCost;
  const expectedInProgressCit = Math.round(expectedInProgressEbt * 0.17);
  const expectedInProgressNetProfit = expectedInProgressEbt - expectedInProgressCit;
  const expectedInProgressMargin =
    Math.round((expectedInProgressNetProfit / expectedNetRevenue) * 1000) / 10;

  assert.equal(fin.isCompleted, false);
  assert.equal(fin.effectiveTotalCost, 205_000_000);
  assert.equal(fin.netRevenue, expectedNetRevenue);
  assert.equal(fin.netEffectiveTotalCost, expectedInProgressNetCost);
  assert.equal(fin.inputVatDeducted, 3_000_000);
  assert.equal(fin.profitBeforeTax, expectedInProgressEbt);
  assert.equal(fin.corporateTaxAmount, expectedInProgressCit);
  assert.equal(fin.rawNetProfit, expectedInProgressNetProfit);
  assert.equal(fin.netProfit, expectedInProgressNetProfit);
  assert.equal(fin.netProfitMargin, expectedInProgressMargin);

  // === 100% CROSS-VIEW PARITY CHECK ===
  // 1. ProjectExpensesTab (`computeVerifiedProjectSpendSummary`)
  const expSummary = computeVerifiedProjectSpendSummary(project.kt02Entries ?? [], project);
  assert.equal(expSummary.actualSpent, fin.totalActualSpent);
  assert.equal(expSummary.projectedPayable, fin.totalProjectedPayable);
  assert.equal(expSummary.totalCommittedSpend, fin.totalCommittedSpend);
  assert.equal(expSummary.financials.rawNetProfit, fin.rawNetProfit);
  assert.equal(expSummary.financials.netProfitMargin, fin.netProfitMargin);

  // 2. Dashboard / KPI (`getTotalExpensesAfterTax`)
  assert.equal(getTotalExpensesAfterTax(project), fin.totalActualSpent);

  // 3. Bonus Funds (`calculateBonusDistribution`)
  const bonus = calculateBonusDistribution(project, [adminUser, pmUser, supUser]);
  assert.equal(bonus.actualCost, fin.totalActualSpent);
  assert.equal(bonus.projectedTotalCost, fin.effectiveTotalCost);
  assert.equal(bonus.netProfit, fin.netProfit);
  assert.equal(bonus.netProfitMargin, fin.netProfitMargin);

  // === COMPLETED PROJECT CHECK (excludes remaining projected payable from profit & live-syncs unpaid settlement) ===
  const completedProject: Project = {
    ...project,
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-06-20',
    // Simulate stale unpaid bonusSettlement saved before Group 4 taxes were added
    bonusSettlement: {
      id: 'bs-p-fin-1',
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      status: 'PENDING_PAYOUT',
      generatedAt: '2026-06-20T00:00:00.000Z',
      sentToAccountantAt: '2026-06-20T00:00:00.000Z',
      generatedById: adminUser.id,
      generatedByName: adminUser.name,
      effectiveContractValue: 500_000_000,
      actualTotalCost: 80_000_000, // STALE old cost
      actualNetProfit: 420_000_000, // STALE old profit
      actualNetProfitMargin: 84,
      bonusPoolRate: 12,
      totalBonusPoolAmount: 99_999_999,
      totalNetPayable: 99_999_999,
      rows: [
        {
          slotKey: 'PM',
          userId: pmUser.id,
          userName: pmUser.name,
          roleLabel: 'PM',
          sharePercent: 40,
          grossBonus: 40_000_000,
          penaltyTotal: 0,
          tncnPercent: 5, // Must preserve saved TNCN %
          tncnAmount: 2_000_000,
          netBonus: 38_000_000,
          bankAccountNumber: '123456789',
          bankName: 'Vietcombank',
        },
      ],
    },
  };

  const completedFin = calculateProjectFinancials(completedProject);
  const expectedCompletedNetCost = 162_000_000; // 165M gross - 3M input VAT
  const expectedCompletedEbt = expectedNetRevenue - expectedCompletedNetCost;
  const expectedCompletedCit = Math.round(expectedCompletedEbt * 0.17);
  const expectedCompletedNetProfit = expectedCompletedEbt - expectedCompletedCit;
  const expectedCompletedMargin =
    Math.round((expectedCompletedNetProfit / expectedNetRevenue) * 1000) / 10;

  assert.equal(completedFin.isCompleted, true);
  assert.equal(completedFin.effectiveTotalCost, 165_000_000);
  assert.equal(completedFin.netEffectiveTotalCost, expectedCompletedNetCost);
  assert.equal(completedFin.rawNetProfit, expectedCompletedNetProfit);
  assert.equal(completedFin.netProfitMargin, expectedCompletedMargin);

  // Accountant's unpaid Bonus Settlement Card MUST auto-sync live to Ex-VAT/CIT profit while preserving 5% TNCN & bank!
  const liveSettlement = resolveBonusSettlementForDisplay(completedProject, [
    adminUser,
    pmUser,
    supUser,
  ]);
  assert.equal(liveSettlement.actualTotalCost, 165_000_000);
  assert.equal(liveSettlement.actualNetProfit, expectedCompletedNetProfit);
  assert.equal(liveSettlement.actualNetProfitMargin, expectedCompletedMargin);
  const pmRow = liveSettlement.rows.find((r) => r.userId === pmUser.id);
  assert.ok(pmRow);
  assert.equal(pmRow.tncnPercent, 5);
  assert.equal(pmRow.bankAccountNumber, '123456789');
  assert.equal(pmRow.bankName, 'Vietcombank');
});

test('Loss-making project (Lợi nhuận <= 0) defaults bonus pool to 0 đ and supports SUPER_ADMIN revenue-percentage override (POST_VAT & PRE_VAT) synced to Accountant', () => {
  // Contract 1.8B, actual expenses 1.95B => rawNetProfit = -150M <= 0
  const lossProject = makeProject({
    id: 'p-loss-1',
    code: 'NK-LOSS-01',
    name: 'Dự án Lợi nhuận âm',
    contractValue: 1_800_000_000,
    estimatedSubcontractorCost: 1_300_000_000,
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expenses: [
      {
        id: 'exp-big-loss',
        category: 'Chi phí khác',
        description: 'Chi phí thi công thực tế vượt HĐ',
        preTaxAmount: 1_950_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'unc.pdf',
        date: '2026-03-01',
      },
    ],
  });

  // 1. Default rule when rawNetProfit <= 0: Ex-VAT netRevenue (1.8B / 1.08 = 1,666,666,667) - 1.95B = -283,333,333, CIT = 0
  const expectedLossNetProfit = Math.round(1_800_000_000 / 1.08) - 1_950_000_000;
  const defaultBonus = calculateBonusDistribution(lossProject, [adminUser, pmUser, supUser]);
  assert.equal(defaultBonus.rawNetProfit, expectedLossNetProfit);
  assert.equal(defaultBonus.corporateTaxAmount, 0);
  assert.equal(defaultBonus.netProfit, 0);
  assert.equal(defaultBonus.isRevenueBonusOverride, false);
  assert.equal(defaultBonus.bonusPoolAmount, 0);
  for (const row of defaultBonus.rows) {
    assert.equal(row.grossBonus, 0);
    assert.equal(row.netBonus, 0);
  }

  // 2. SUPER_ADMIN activates 1.5% of POST_VAT contract value (1.8B * 1.5% = 27.000.000 đ)
  const postVatOverrideProject: Project = {
    ...lossProject,
    revenueBonusConfig: {
      enabled: true,
      percent: 1.5,
      basis: 'POST_VAT',
      vatRatePercent: 10,
      updatedById: adminUser.id,
      updatedByName: adminUser.name,
      updatedAt: '2026-04-01T00:00:00.000Z',
    },
  };

  const postVatBonus = calculateBonusDistribution(postVatOverrideProject, [
    adminUser,
    pmUser,
    supUser,
  ]);
  assert.equal(postVatBonus.rawNetProfit, expectedLossNetProfit);
  assert.equal(postVatBonus.isRevenueBonusOverride, true);
  assert.equal(postVatBonus.revenueBonusPercent, 1.5);
  assert.equal(postVatBonus.revenueBonusBasis, 'POST_VAT');
  assert.equal(postVatBonus.revenueBonusBaseAmount, 1_800_000_000);
  assert.equal(postVatBonus.bonusPoolAmount, 27_000_000);
  // Automatic over-budget penalty must be exempted when Director approves revenue-based override
  assert.equal(postVatBonus.effectiveTotalPenalty, 0);
  const sumGross = postVatBonus.rows.reduce((s, r) => s + r.grossBonus, 0);
  assert.equal(sumGross, 27_000_000);
  assert.ok(postVatBonus.rows.every((r) => r.netBonus > 0));

  // 3. SUPER_ADMIN switches basis to PRE_VAT (VAT 10%): 1.8B / 1.1 = 1.636.363.636 đ -> 1% = 16.363.636 đ
  const preVatOverrideProject: Project = {
    ...lossProject,
    revenueBonusConfig: {
      enabled: true,
      percent: 1,
      basis: 'PRE_VAT',
      vatRatePercent: 10,
      updatedById: adminUser.id,
      updatedByName: adminUser.name,
      updatedAt: '2026-04-01T00:00:00.000Z',
    },
  };
  const preVatBonus = calculateBonusDistribution(preVatOverrideProject, [
    adminUser,
    pmUser,
    supUser,
  ]);
  const expectedPreVatBase = Math.round(1_800_000_000 / 1.1);
  assert.equal(preVatBonus.revenueBonusBasis, 'PRE_VAT');
  assert.equal(preVatBonus.revenueBonusBaseAmount, expectedPreVatBase);
  assert.equal(preVatBonus.bonusPoolAmount, Math.round((expectedPreVatBase * 1) / 100));

  // 4. Completed project syncs to Accountant's BonusSettlementPayoutCard with REVENUE_OVERRIDE metadata & negative signed actualNetProfit
  const completedOverrideProject: Project = {
    ...postVatOverrideProject,
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-04-05',
  };
  const settlement = resolveBonusSettlementForDisplay(completedOverrideProject, [
    adminUser,
    pmUser,
    supUser,
  ]);
  assert.equal(settlement.actualNetProfit, expectedLossNetProfit);
  assert.equal(settlement.bonusMode, 'REVENUE_OVERRIDE');
  assert.equal(settlement.revenueBonusPercent, 1.5);
  assert.equal(settlement.revenueBonusBasis, 'POST_VAT');
  assert.equal(settlement.revenueBonusBaseAmount, 1_800_000_000);
  assert.equal(settlement.totalBonusPoolAmount, 27_000_000);
  assert.ok(settlement.totalNetPayable > 0);
});

test('Ex-VAT (8% / 10% output & input), 3-bucket Net Cost, EBT, and Corporate Income Tax (17% default & custom 20%)', () => {
  // Contract Gross = 1,080,000,000 đ (at 8% VAT -> Net Revenue = 1,000,000,000 đ)
  const proj = makeProject({
    id: 'p-tax-1',
    code: 'NK-TAX-01',
    name: 'Dự án Test VAT & Thuế TNDN',
    contractValue: 1_080_000_000,
    bonusPoolRate: 10,
    expenses: [
      // 1. Direct construction WITH 8% VAT: preTax 400M + 8% VAT = 432M Gross -> Net Cost = 400M (Input VAT 32M stripped)
      {
        id: 'e-dir-vat8',
        category: 'Thầu phụ thi công',
        description: 'Thầu phụ hạng mục M&E có HĐ VAT 8%',
        preTaxAmount: 400_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'vat8.pdf',
        date: '2026-03-01',
      },
      // 2. Direct construction WITHOUT VAT but WITH 10% TNCN (Tổ thợ): 100M + 10% TNCN = 110M Gross -> kept 100% (110M)
      {
        id: 'e-dir-tncn',
        category: 'Thầu phụ thi công',
        description: 'Nhân công tổ thợ không HĐ VAT (chịu 10% TNCN)',
        preTaxAmount: 100_000_000,
        vatPercent: 0,
        tncnPercent: 10,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'tncn.pdf',
        date: '2026-03-05',
      },
      // 3. Direct construction WITH 10% VAT material: 100M + 10% VAT = 110M Gross -> Net Cost = 100M (Input VAT 10M stripped)
      {
        id: 'e-mat-vat10',
        category: 'Vật tư hoàn thiện',
        description: 'Gỗ An Cường có VAT 10%',
        preTaxAmount: 100_000_000,
        vatPercent: 10,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'vat10.pdf',
        date: '2026-03-08',
      },
      // 4. Financial cost (Lãi vay / Phí ngân hàng) WITHOUT VAT: 20M -> kept 100% (20M) in FINANCIAL bucket
      {
        id: 'e-fin-bank',
        category: 'Chi phí khác',
        description: 'Lãi vay ngân hàng & phí bảo lãnh thực hiện HĐ',
        preTaxAmount: 20_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'bank.pdf',
        date: '2026-03-10',
      },
      // 5. Management & Sales cost (Phí quản lý tòa nhà / xử lý hóa đơn) WITHOUT VAT: 30M -> kept 100% (30M) in MANAGEMENT_AND_SALES bucket
      {
        id: 'e-mgmt',
        category: 'Chi phí quản lý',
        description: 'Phí quản lý tòa nhà & bảo hiểm công trình',
        preTaxAmount: 30_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        workflowStatus: 'COMPLETED',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'mgmt.pdf',
        date: '2026-03-12',
      },
    ],
  });

  // Case A: Default VAT 8% & Default CIT 17%
  const finDefault = calculateProjectFinancials(proj);
  assert.equal(finDefault.clientVatRatePercent, 8);
  assert.equal(finDefault.netRevenue, 1_000_000_000);
  assert.equal(finDefault.outputVatAmount, 80_000_000);
  assert.equal(finDefault.totalActualSpent, 702_000_000); // 432 + 110 + 110 + 20 + 30
  assert.equal(finDefault.inputVatDeducted, 42_000_000); // 32M + 10M
  assert.equal(finDefault.netDirectConstructionCost, 610_000_000); // 400 + 110 + 100
  assert.equal(finDefault.netFinancialCost, 20_000_000);
  assert.equal(finDefault.netManagementAndSalesCost, 30_000_000);
  assert.equal(finDefault.netEffectiveTotalCost, 660_000_000);
  assert.equal(finDefault.grossProfit, 390_000_000); // 1,000M - 610M
  assert.equal(finDefault.profitBeforeTax, 340_000_000); // 390M - 20M - 30M
  assert.equal(finDefault.corporateTaxRate, 17);
  assert.equal(finDefault.corporateTaxAmount, 57_800_000); // 340M * 17%
  assert.equal(finDefault.netProfitAfterTax, 282_200_000); // 340M - 57.8M
  assert.equal(finDefault.rawNetProfit, 282_200_000);
  assert.equal(finDefault.netProfitMargin, 28.2); // 282.2M / 1000M

  // Bonus pool uses exact Net Profit After Tax (282.2M > 25% of 1000M = 250M standard)
  const bonusDefault = calculateBonusDistribution(proj, [adminUser, pmUser, supUser]);
  assert.equal(bonusDefault.netProfit, 282_200_000);
  assert.equal(bonusDefault.standardProfit25, 250_000_000);
  assert.equal(bonusDefault.baseTeamBonusPool, 25_000_000); // 250M * 10%
  assert.equal(bonusDefault.excessTeamBonusPool, Math.round(32_200_000 * 0.3)); // 9,660,000
  assert.equal(bonusDefault.bonusPoolAmount, 25_000_000 + Math.round(32_200_000 * 0.3));

  // Case B: Client VAT switched to 10% & Corporate Tax Rate updated to 20%
  const projVat10Cit20: Project = {
    ...proj,
    clientVatRatePercent: 10,
    corporateTaxRate: 20,
  };
  const finCustom = calculateProjectFinancials(projVat10Cit20);
  const expectedNetRev10 = Math.round(1_080_000_000 / 1.1); // 981,818,182
  const expectedEbt10 = expectedNetRev10 - 660_000_000; // 321,818,182
  const expectedCit20 = Math.round(expectedEbt10 * 0.2); // 64,363,636
  const expectedNetAfterTax20 = expectedEbt10 - expectedCit20;

  assert.equal(finCustom.clientVatRatePercent, 10);
  assert.equal(finCustom.netRevenue, expectedNetRev10);
  assert.equal(finCustom.corporateTaxRate, 20);
  assert.equal(finCustom.corporateTaxAmount, expectedCit20);
  assert.equal(finCustom.netProfitAfterTax, expectedNetAfterTax20);
});

function makeKt02(overrides: Partial<Kt02Entry> = {}): Kt02Entry {
  return {
    id: 'kt-local-1',
    category: 'Nhà thầu phụ',
    vendorName: 'Nhà thầu A',
    workScope: 'Thi công nội thất',
    preTaxAmount: 100_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    variationAmount: 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    installments: [],
    isSettled: false,
    settledAmount: 0,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    status: 'Đã duyệt chi',
    hasEditWarning: false,
    editHistory: [],
    note: '',
    createdById: adminUser.id,
    createdByName: adminUser.name,
    createdByRole: 'SUPER_ADMIN',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('COMPLETED & PAID projects dynamically recalculate Ex-VAT + CIT Net Profit & bonus while preserving saved TNCN %, bank details, and PAID history', () => {
  const completedPaidProject = makeProject({
    id: 'p-completed-paid',
    code: 'NK-DONE-01',
    name: 'Dự án Đã Hoàn Thành & Đã Chi Thưởng',
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-03-01',
    contractValue: 1_080_000_000, // Ex-VAT 8% = 1,000,000,000
    clientVatRatePercent: 8,
    corporateTaxRate: 17,
    kt02Entries: [
      makeKt02({
        id: 'kt-done-1',
        vendorName: 'Nhà thầu Chính',
        preTaxAmount: 500_000_000,
        vatPercent: 8, // 540M gross, 500M net
        isSettled: true,
        settledAmount: 540_000_000,
        installments: [
          {
            id: 'i-done-1',
            label: 'Quyết toán',
            amount: 540_000_000,
            date: '2026-02-28',
            note: '',
            approved: true,
          },
        ],
      }),
    ],
    // Stale legacy bonusSettlement saved BEFORE Ex-VAT + CIT formula (profit was 540M gross!)
    bonusSettlement: {
      id: 'bs-legacy-paid',
      projectId: 'p-completed-paid',
      projectCode: 'NK-DONE-01',
      projectName: 'Dự án Đã Hoàn Thành & Đã Chi Thưởng',
      status: 'PAID',
      generatedAt: '2026-03-01T10:00:00.000Z',
      generatedById: adminUser.id,
      generatedByName: adminUser.name,
      effectiveContractValue: 1_080_000_000,
      actualTotalCost: 540_000_000,
      actualNetProfit: 540_000_000, // STALE old formula!
      actualNetProfitMargin: 50,
      bonusPoolRate: 15,
      totalBonusPoolAmount: 81_000_000, // STALE!
      totalNetPayable: 72_900_000, // STALE!
      sentToAccountantAt: '2026-03-01T10:00:00.000Z',
      paidAt: '2026-03-05T08:00:00.000Z',
      paidDate: '2026-03-05',
      paidById: 'u-acc',
      paidByName: 'Kế toán trưởng',
      voucherNumber: 'UNC-2026-099',
      payoutNote: 'Đã chuyển khoản đợt 1',
      rows: [
        {
          slotKey: 'PM',
          userId: pmUser.id,
          userName: pmUser.name,
          roleLabel: 'PM',
          sharePercent: 60,
          grossBonus: 48_600_000,
          penaltyTotal: 0,
          tncnPercent: 10, // Saved 10% TNCN by Accountant -> MUST BE PRESERVED!
          tncnAmount: 4_860_000,
          netBonus: 43_740_000,
          bankAccountNumber: '190333888999',
          bankName: 'Techcombank',
        },
        {
          slotKey: 'SUP_1',
          userId: supUser.id,
          userName: supUser.name,
          roleLabel: 'Giám sát',
          sharePercent: 40,
          grossBonus: 32_400_000,
          penaltyTotal: 0,
          tncnPercent: 5, // Saved 5% TNCN -> MUST BE PRESERVED!
          tncnAmount: 1_620_000,
          netBonus: 30_780_000,
          bankAccountNumber: '0011002233445',
          bankName: 'Vietcombank',
        },
      ],
    },
  });

  const runningProject = makeProject({
    id: 'p-running',
    code: 'NK-RUN-01',
    stage: 'IN_EXECUTION',
    handoverAccepted: false,
  });

  // Latest Ex-VAT (8%) + CIT (17%) math:
  // netRevenue = 1,000,000,000; netCost = 500,000,000; EBT = 500,000,000
  // CIT (17%) = 85,000,000; Net Profit After Tax = 415,000,000!
  const fin = calculateProjectFinancials(completedPaidProject);
  assert.equal(fin.netProfitAfterTax, 415_000_000);

  const displayed = resolveBonusSettlementForDisplay(completedPaidProject, [
    adminUser,
    pmUser,
    supUser,
  ]);
  // MUST NOT return stale 540M! Must reflect 415M dynamically even though status === 'PAID'!
  assert.equal(displayed.status, 'PAID');
  assert.equal(displayed.actualNetProfit, 415_000_000);
  assert.equal(displayed.corporateTaxRate, 17);
  assert.equal(displayed.corporateTaxAmount, 85_000_000);
  // Paid metadata preserved 100%
  assert.equal(displayed.paidDate, '2026-03-05');
  assert.equal(displayed.paidByName, 'Kế toán trưởng');
  assert.equal(displayed.voucherNumber, 'UNC-2026-099');
  assert.equal(displayed.payoutNote, 'Đã chuyển khoản đợt 1');

  // Saved % TNCN and bank details preserved 100%, while grossBonus & netBonus recalculated from 415M!
  const pmRow = displayed.rows.find((r) => r.userId === pmUser.id);
  const supRow = displayed.rows.find((r) => r.userId === supUser.id);
  assert.ok(pmRow);
  assert.ok(supRow);
  assert.equal(pmRow.tncnPercent, 10);
  assert.equal(pmRow.bankAccountNumber, '190333888999');
  assert.equal(pmRow.bankName, 'Techcombank');
  assert.equal(pmRow.tncnAmount, Math.round(pmRow.grossBonus * 0.1));
  assert.equal(pmRow.netBonus, pmRow.grossBonus - pmRow.tncnAmount - pmRow.penaltyTotal);

  assert.equal(supRow.tncnPercent, 5);
  assert.equal(supRow.bankAccountNumber, '0011002233445');
  assert.equal(supRow.bankName, 'Vietcombank');
  assert.equal(supRow.tncnAmount, Math.round(supRow.grossBonus * 0.05));
  assert.equal(supRow.netBonus, supRow.grossBonus - supRow.tncnAmount - supRow.penaltyTotal);

  // Bulk 1-click Supabase sync helper updates ONLY settled/completed projects and preserves running ones untouched
  const synced = syncSettledProjectsBonusSettlements(
    [completedPaidProject, runningProject],
    [adminUser, pmUser, supUser],
    { id: adminUser.id, name: adminUser.name },
    '2026-04-01T00:00:00.000Z'
  );
  assert.equal(synced.changedProjects.length, 1);
  assert.equal(synced.changedProjects[0].id, completedPaidProject.id);
  assert.equal(synced.changedProjects[0].bonusSettlement?.actualNetProfit, 415_000_000);
  assert.equal(synced.changedProjects[0].bonusSettlement?.status, 'PAID');
  assert.equal(synced.updatedProjects[1].bonusSettlement, undefined);
});

test('Site advance 60M duplicated in both siteAdvances and KT-02 (Tạm ứng công trình) is strictly deduplicated with exact Thực chi + Dự chi === Tổng Cam Kết Chi', () => {
  const proj = makeProject({
    kt02Entries: [
      makeKt02({
        id: 'kt-po-main',
        vendorName: 'Nhà thầu Nội thất A',
        preTaxAmount: 164_332_121,
        installments: [
          {
            id: 'i-1',
            label: 'Đợt 1',
            amount: 33_231_269,
            date: '2026-03-01',
            note: '',
            approved: true,
          },
        ],
      }),
      // Duplicate unlinked KT-02 row for 60M "Tạm ứng công trình" -> MUST NOT inflate Dự chi by +60M!
      makeKt02({
        id: 'kt-dup-advance-60m',
        vendorName: 'Nguyễn Văn B',
        workScope: 'Tạm ứng công trình mua vật tư phụ',
        preTaxAmount: 60_000_000,
        installments: [],
      }),
    ],
    siteAdvances: [
      {
        id: 'adv-60m',
        code: 'TU-01',
        projectId: 'p-fin',
        description: 'Tạm ứng công trình',
        requestedAmount: 60_000_000,
        disbursedAmount: 60_000_000,
        neededDate: '2026-03-01',
        status: 'DISBURSED_OPEN',
        createdById: supUser.id,
        createdByName: supUser.name,
        createdByRole: 'SITE_SUPERVISOR',
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
        manualSpentAmount: 0,
        reconciliationAction: 'NONE',
      } as SiteAdvanceRequest,
    ],
  });

  const fin = calculateProjectFinancials(proj);
  // Thực chi = 33.231.269 (PO) + 60.000.000 (Tạm ứng) = 93.231.269 đ (KHÔNG nhân đôi 120M!)
  assert.equal(fin.totalActualSpent, 93_231_269);
  // Tổng Cam Kết Chi = 164.332.121 (PO) + 60.000.000 (Tạm ứng) = 224.332.121 đ (KHÔNG cộng thừa 60M từ kt-dup-advance-60m!)
  assert.equal(fin.totalCommittedSpend, 224_332_121);
  // Dự chi = Tổng Cam Kết Chi - Thực chi = 224.332.121 - 93.231.269 = 131.100.852 đ
  assert.equal(fin.totalProjectedPayable, 131_100_852);
  assert.equal(fin.totalActualSpent + fin.totalProjectedPayable, fin.totalCommittedSpend);
});


