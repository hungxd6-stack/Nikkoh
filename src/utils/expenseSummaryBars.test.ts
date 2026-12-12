import test from 'node:test';
import assert from 'node:assert/strict';
import { Kt02Entry, Project, PurchaseOrder } from '../types/nikkoh';
import {
  computeBudgetUsageBarModel,
  computeClientRevenueBarModel,
  computeVerifiedProjectSpendSummary,
  formatBarVnd,
  isExpensePaidFromSiteAdvance,
} from './expenseSummaryBars';
import { syncContractorsToKt02Entries } from './kt02';

function makeBaseProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-test',
    code: 'NK-2026-001',
    name: 'Dự án Test',
    clientName: 'CĐT Test',
    location: 'HN',
    contractValue: 1_000_000_000,
    expectedProfitMargin: 25,
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    status: 'IN_PROGRESS',
    createdById: 'u-1',
    createdByName: 'Admin',
    contractors: [],
    expenses: [],
    kt02Entries: [],
    purchaseOrders: [],
    paymentRequests: [],
    contractVariations: [],
    materials: [],
    samples: [],
    schedule: [],
    dailyReports: [],
    defects: [],
    siteAdvances: [],
    fieldPoProposals: [],
    ...overrides,
  } as Project;
}

function makeKt02(overrides: Partial<Kt02Entry> = {}): Kt02Entry {
  return {
    id: 'kt-1',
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
    hasWarrantyRetention: true,
    warrantyPercent: 5,
    status: 'Chờ Purchasing lập PO & HĐ',
    hasEditWarning: false,
    editHistory: [],
    note: '',
    createdById: 'u-1',
    createdByName: 'Admin',
    createdByRole: 'SUPER_ADMIN',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('formatBarVnd formats Vietnamese currency cleanly with đ suffix', () => {
  assert.equal(formatBarVnd(357470000), '357.470.000 đ');
  assert.equal(formatBarVnd(0), '0 đ');
});

test('Client revenue bar calculates continuous filled width and proportional stage spans', () => {
  const model = computeClientRevenueBarModel({
    effectiveContractValue: 1_000_000_000,
    stages: [
      {
        stage: 'ADVANCE_1',
        label: 'Tạm ứng lần 1',
        percent: 30,
        expectedAmount: 300_000_000,
        received: true,
        actualAmount: 300_000_000,
      },
      {
        stage: 'PAYMENT_2',
        label: 'Thanh toán lần 2',
        percent: 40,
        expectedAmount: 400_000_000,
        received: true,
        actualAmount: 400_000_000,
      },
      {
        stage: 'SETTLEMENT',
        label: 'Thanh toán Quyết toán',
        percent: 30,
        expectedAmount: 300_000_000,
        received: false,
        actualAmount: 0,
      },
    ],
    warrantyRow: {
      percent: 0,
      expectedRetentionAmount: 0,
      recovered: false,
      recoveredAmount: 0,
      guaranteeDaysRemaining: null,
      guaranteeStatus: 'NOT_APPLICABLE',
      shouldShowGuaranteeExpiryAlert: false,
      shouldDispatchGuaranteeExpiryNotification: false,
      guaranteeAlertMessage: '',
    },
  });

  assert.equal(model.filledWidthPercent, 70);
  assert.equal(model.remainingPercent, 30);
  assert.equal(model.segments.length, 2);
  assert.equal(model.segments[0].widthPercent, 30);
  assert.equal(model.segments[1].widthPercent, 40);
});

test('Client revenue bar includes Khấu trừ / Bù trừ CĐT and fills 100% width with compact Bù trừ label (DG - DEMOLISHION BOWLING case)', () => {
  const model = computeClientRevenueBarModel({
    effectiveContractValue: 1_864_367_280,
    totalSettlementDeductions: 117_700_000,
    stages: [
      {
        stage: 'ADVANCE_1',
        label: 'Tạm ứng lần 1',
        percent: 30,
        expectedAmount: 559_310_184,
        received: true,
        actualAmount: 559_310_184,
      },
      {
        stage: 'PAYMENT_2',
        label: 'Thanh toán lần 2',
        percent: 40,
        expectedAmount: 745_746_912,
        received: true,
        actualAmount: 745_746_912,
      },
      {
        stage: 'SETTLEMENT',
        label: 'Thanh toán Quyết toán',
        percent: 30,
        expectedAmount: 559_310_184,
        received: true,
        actualAmount: 441_610_184,
      },
    ],
    warrantyRow: {
      percent: 0,
      expectedRetentionAmount: 0,
      recovered: false,
      recoveredAmount: 0,
      guaranteeDaysRemaining: null,
      guaranteeStatus: 'NOT_APPLICABLE',
      shouldShowGuaranteeExpiryAlert: false,
      shouldDispatchGuaranteeExpiryNotification: false,
      guaranteeAlertMessage: '',
    },
  });

  // 559.310.184 + 745.746.912 + 441.610.184 = 1.746.667.280 đ thực nhận
  // + 117.700.000 đ bù trừ = 1.864.367.280 đ (100% HĐ)
  assert.equal(model.totalReceived, 1_746_667_280);
  assert.equal(model.totalDeductions, 117_700_000);
  assert.equal(model.totalSettledWithClient, 1_864_367_280);
  assert.equal(model.filledWidthPercent, 100);
  assert.equal(model.remainingPercent, 0);
  const deductionSeg = model.segments.find((s) => s.key === 'DEDUCTION');
  assert.ok(deductionSeg);
  assert.equal(deductionSeg.isDeduction, true);
  assert.equal(deductionSeg.amount, 117_700_000);
  assert.equal(deductionSeg.displayText, 'Bù trừ: -117.700.000 đ');
});

test('Client revenue bar sums partial cash receipts + deductions proportionally when still below 100%', () => {
  const model = computeClientRevenueBarModel({
    effectiveContractValue: 1_000_000_000,
    totalSettlementDeductions: 100_000_000,
    stages: [
      {
        stage: 'ADVANCE_1',
        label: 'Tạm ứng lần 1',
        percent: 50,
        expectedAmount: 500_000_000,
        received: true,
        actualAmount: 500_000_000,
      },
    ],
    warrantyRow: {
      percent: 0,
      expectedRetentionAmount: 0,
      recovered: false,
      recoveredAmount: 0,
      guaranteeDaysRemaining: null,
      guaranteeStatus: 'NOT_APPLICABLE',
      shouldShowGuaranteeExpiryAlert: false,
      shouldDispatchGuaranteeExpiryNotification: false,
      guaranteeAlertMessage: '',
    },
  });

  assert.equal(model.totalReceived, 500_000_000);
  assert.equal(model.totalDeductions, 100_000_000);
  assert.equal(model.totalSettledWithClient, 600_000_000);
  assert.equal(model.filledWidthPercent, 60);
  assert.equal(model.remainingPercent, 40);
  assert.equal(model.segments.length, 2);
  assert.equal(model.segments[1].key, 'DEDUCTION');
  assert.equal(model.segments[1].displayText, 'Bù trừ: -100.000.000 đ');
});

test('Budget usage bar strictly separates Thực chi and Dự chi with accurate widths, BELOW_BAR for narrow segments, & over-budget scaling', () => {
  const wide = computeBudgetUsageBarModel({
    totalBudget: 1_000_000_000,
    actualSpent: 400_000_000,
    projectedPayable: 400_000_000,
  });
  assert.equal(wide.actualWidthPercent, 40);
  assert.equal(wide.projectedWidthPercent, 40);
  assert.equal(wide.totalFillPercent, 80);
  assert.equal(wide.remainingBudgetPercent, 20);
  assert.equal(wide.isOverBudget, false);
  assert.equal(wide.actualLabelText, 'Thực chi: 400.000.000 đ');
  assert.equal(wide.projectedLabelText, 'Dự chi: 400.000.000 đ');
  assert.equal(wide.labelLayoutMode, 'SEPARATE');

  // Narrow Thực chi (< 28% / < 38%): switches cleanly to BELOW_BAR so "Thực chi: 93.231.269 đ" is NEVER truncated with `...`
  const narrow = computeBudgetUsageBarModel({
    totalBudget: 500_000_000,
    actualSpent: 93_231_269,
    totalCommittedSpend: 164_332_121,
  });
  assert.equal(narrow.projectedPayable, 71_100_852);
  assert.equal(narrow.actualSpent + narrow.projectedPayable, 164_332_121);
  assert.equal(narrow.actualLabelText, 'Thực chi: 93.231.269 đ');
  assert.equal(narrow.projectedLabelText, 'Dự chi: 71.100.852 đ');
  assert.equal(narrow.labelLayoutMode, 'BELOW_BAR');

  const over = computeBudgetUsageBarModel({
    totalBudget: 1_000_000_000,
    actualSpent: 600_000_000,
    projectedPayable: 600_000_000,
  });
  assert.equal(over.isOverBudget, true);
  assert.equal(over.overBudgetAmount, 200_000_000);
  assert.equal(over.totalFillPercent, 100);
  assert.equal(over.actualWidthPercent, 50);
  assert.equal(over.projectedWidthPercent, 50);
  assert.equal(over.remainingBudgetPercent, 0);
  assert.equal(over.labelLayoutMode, 'SEPARATE');
});

test('Spend summary excludes CANCELLED POs, deduplicates proposal vs official PO, and excludes site-advance sub-items', () => {
  const officialPo = {
    id: 'po-1',
    poNumber: 'PO-01',
    status: 'APPROVED',
    isPaidFromAdvance: false,
    linkedContractorId: 'ctr-1',
    linkedKt02EntryId: 'kt-po-1',
  } as unknown as PurchaseOrder;

  const cancelledPo = {
    id: 'po-cancelled',
    poNumber: 'PO-02',
    status: 'CANCELLED',
    isPaidFromAdvance: false,
    linkedKt02EntryId: 'kt-po-cancelled',
  } as unknown as PurchaseOrder;

  const advancePo = {
    id: 'po-adv',
    poNumber: 'PO-03',
    status: 'APPROVED',
    isPaidFromAdvance: true,
    linkedKt02EntryId: 'kt-po-adv',
  } as unknown as PurchaseOrder;

  const project = makeBaseProject({
    contractors: [
      {
        id: 'ctr-1',
        name: 'Nhà thầu Gỗ A',
        trade: 'Nội thất gỗ',
        quotedAmount: 200_000_000,
        paymentMethod: 'FULL_100',
        status: 'Đã chuyển Kế toán',
        note: '',
      },
      {
        id: 'ctr-cancelled',
        name: 'Thợ nề đã hủy',
        trade: 'Xây trát',
        quotedAmount: 50_000_000,
        paymentMethod: 'FULL_100',
        status: 'Đã hủy bỏ',
        note: '',
      },
    ],
    purchaseOrders: [officialPo, cancelledPo, advancePo],
    kt02Entries: [
      // Duplicate stale proposal row for ctr-1 (should be excluded because official PO row kt-po-1 exists!)
      makeKt02({
        id: 'kt02-c-ctr-1',
        contractorId: 'ctr-1',
        vendorName: 'Nhà thầu Gỗ A',
        preTaxAmount: 200_000_000,
      }),
      // Official PO row for ctr-1: 200M total, 80M paid, 120M remaining
      makeKt02({
        id: 'kt-po-1',
        purchaseOrderId: 'po-1',
        contractorId: 'ctr-1',
        vendorName: 'Nhà thầu Gỗ A',
        preTaxAmount: 200_000_000,
        installments: [
          {
            id: 'i-1',
            label: 'Tạm ứng',
            amount: 80_000_000,
            date: '2026-02-01',
            note: '',
            approved: true,
          },
        ],
      }),
      // Cancelled PO row: MUST be excluded
      makeKt02({
        id: 'kt-po-cancelled',
        purchaseOrderId: 'po-cancelled',
        vendorName: 'Nhà thầu B đã hủy',
        preTaxAmount: 150_000_000,
      }),
      // Paid-from-advance PO row: MUST be excluded
      makeKt02({
        id: 'kt-po-adv',
        purchaseOrderId: 'po-adv',
        vendorName: 'Vật tư lẻ công trường',
        preTaxAmount: 30_000_000,
      }),
    ],
    expenses: [
      // Sub-expense paid from site advance -> MUST NOT double count
      {
        id: 'exp-adv-sub',
        category: 'Vật tư hoàn thiện',
        description: 'Mua keo silicon (Chi từ nguồn tạm ứng công trường)',
        preTaxAmount: 15_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'GS',
        enteredByRole: 'SITE_SUPERVISOR',
        attachmentName: '',
        date: '2026-02-05',
      },
    ],
  });

  const synced = syncContractorsToKt02Entries(
    project.contractors,
    project.kt02Entries,
    { id: 'u-1', name: 'Admin', role: 'SUPER_ADMIN' },
    '2026-02-10T00:00:00.000Z',
    project.purchaseOrders
  );

  const summary = computeVerifiedProjectSpendSummary(synced, project);

  assert.equal(isExpensePaidFromSiteAdvance(project.expenses[0]), true);
  assert.equal(summary.activeKt02Count, 1);
  assert.equal(summary.actualSpent, 80_000_000);
  assert.equal(summary.projectedPayable, 120_000_000);
  assert.equal(summary.kt02ActiveBaselineTotal, 200_000_000);
  assert.equal(summary.actualSpent + summary.projectedPayable, summary.kt02ActiveBaselineTotal);
  assert.equal(summary.actualSpent, summary.kt02Totals.totalPaid);
  assert.equal(summary.projectedPayable, summary.kt02Totals.totalRemaining);
});

test('Top DỰ TOÁN CHI bar and bottom TỔNG CỘNG KT-02 bar match 100% down to the exact đồng with zero double-counting from project.expenses', () => {
  const project = makeBaseProject({
    kt02Entries: [
      makeKt02({
        id: 'kt-row-1',
        vendorName: 'Perfecthome',
        preTaxAmount: 100_000_000,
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
      makeKt02({
        id: 'kt-row-2',
        vendorName: 'Nhà thầu Cơ điện',
        preTaxAmount: 64_332_121,
        installments: [],
      }),
      // Dòng đã hủy bỏ -> phải loại trừ hoàn toàn
      makeKt02({
        id: 'kt-cancelled-status',
        vendorName: 'Thợ nề đã hủy',
        preTaxAmount: 45_000_000,
        status: 'Đã hủy bỏ' as Kt02Entry['status'],
      }),
      // Dòng đã xóa mềm -> phải loại trừ hoàn toàn
      makeKt02({
        id: 'kt-deleted',
        vendorName: 'Nhà thầu đã xóa',
        preTaxAmount: 30_000_000,
        recordState: 'DELETED',
      }),
      // Dòng chi lẻ ghi chú "Chi từ nguồn tạm ứng công trường" -> phải loại trừ hoàn toàn
      makeKt02({
        id: 'kt-from-advance',
        vendorName: 'Vật tư phụ công trường',
        workScope: 'Mua vật tư lẻ (Chi từ nguồn tạm ứng công trường)',
        preTaxAmount: 12_000_000,
        installments: [
          {
            id: 'i-adv',
            label: 'Chi lẻ',
            amount: 12_000_000,
            date: '2026-03-02',
            note: '',
            approved: true,
          },
        ],
      }),
    ],
    // Khoản chi nội bộ nằm ở bảng project.expenses (40.000.000 đ) -> KHÔNG được cộng đúp vào thanh DỰ TOÁN CHI
    expenses: [
      {
        id: 'exp-internal-40m',
        category: 'Chi phí khác',
        description: 'Phí bảo hiểm công trình & lệ phí tòa nhà ngoài PO',
        preTaxAmount: 40_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: '',
        date: '2026-03-03',
      },
    ],
  });

  const summary = computeVerifiedProjectSpendSummary(project.kt02Entries ?? [], project);

  // Khớp 100% từng đồng theo hàm chuẩn hóa 4 nhóm chi phí:
  // - Nhóm 1 (PO/KT-02 hợp lệ): Đã chi 33.231.269 đ / Cam kết KT-02 164.332.121 đ / Dự chi còn lại 131.100.852 đ
  // - Nhóm 3 (Chi phí nội bộ ngoài PO): 40.000.000 đ (được cộng đầy đủ vào Tổng Thực Chi)
  // - Tổng Thực Chi = 33.231.269 + 40.000.000 = 73.231.269 đ
  // - Tổng Cam Kết Chi = 73.231.269 + 131.100.852 = 204.332.121 đ
  assert.equal(summary.kt02ActiveBaselineTotal, 164_332_121);
  assert.equal(summary.kt02Paid, 33_231_269);
  assert.equal(summary.validOtherExpensesActualPaid, 40_000_000);
  assert.equal(summary.actualSpent, 73_231_269);
  assert.equal(summary.projectedPayable, 131_100_852);
  assert.equal(summary.totalCommittedSpend, 204_332_121);
  assert.equal(summary.actualSpent + summary.projectedPayable, summary.totalCommittedSpend);
  assert.equal(summary.kt02Paid, summary.kt02Totals.totalPaid);
  assert.equal(summary.projectedPayable, summary.kt02Totals.totalRemaining);
  assert.equal(summary.kt02ActiveBaselineTotal, summary.kt02Totals.totalEffectiveBaseline);
});

test('Direct aggregate subtraction guarantees Thực chi + Dự chi === Tổng Cam Kết Chi even when a settled row was overpaid', () => {
  const project = makeBaseProject({
    kt02Entries: [
      // Dòng 1: Quyết toán cuối 10M nhưng đã tạm ứng 12M (vượt 2M so với quyết toán dòng này)
      makeKt02({
        id: 'kt-overpaid',
        vendorName: 'Nhà thầu QT giảm',
        preTaxAmount: 20_000_000,
        isSettled: true,
        settledAmount: 10_000_000,
        installments: [
          {
            id: 'i-ov',
            label: 'Tạm ứng',
            amount: 12_000_000,
            date: '2026-03-01',
            note: '',
            approved: true,
          },
        ],
      }),
      // Dòng 2: 20M chưa thanh toán
      makeKt02({
        id: 'kt-unpaid',
        vendorName: 'Nhà thầu Sơn',
        preTaxAmount: 20_000_000,
        installments: [],
      }),
    ],
  });

  const summary = computeVerifiedProjectSpendSummary(project.kt02Entries ?? [], project);

  // Tổng Cam Kết Chi = 10M + 20M = 30M; Thực chi = 12M; Dự chi = 30M - 12M = 18M (KHÔNG phải 20M)
  assert.equal(summary.kt02ActiveBaselineTotal, 30_000_000);
  assert.equal(summary.actualSpent, 12_000_000);
  assert.equal(summary.projectedPayable, 18_000_000);
  assert.equal(summary.actualSpent + summary.projectedPayable, summary.kt02ActiveBaselineTotal);
  assert.equal(summary.kt02Totals.totalRemaining, 18_000_000);
});

