import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type {
  Kt02Entry,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  computeKt02ProjectTotals,
  computeKt02RowMetrics,
  getKt02EffectiveCostTotal,
} from './kt02';
import { computeVerifiedProjectSpendSummary } from './expenseSummaryBars';
import {
  applyKt02ExcelImportToProject,
  parseKt02ExcelWorkbook,
} from './kt02ExcelImporter';
import {
  applyCancelDuplicatePoAudit,
  applyConfirmPoAuditValid,
  applyRequestPurchasingAudit,
  applySuperAdminDeleteDuplicatePo,
  canPurchasingResolveAudit,
  canRequestPurchasingAudit,
  canSuperAdminDeleteDuplicatePaidPo,
  getDuplicateVendorPoStats,
  normalizeVendorNameForDuplicateCheck,
} from './poDuplicateAudit';
import { evaluateWorkspaceTabPendingCounts } from './projectAlerts';
import { buildUnifiedPoTableRows } from './poUnifiedTable';

function makePo(
  overrides: Partial<PurchaseOrder> & { baseAmount?: number } = {}
): PurchaseOrder {
  const { baseAmount, ...poOverrides } = overrides;
  const id = poOverrides.id ?? 'po-1';
  const amount = baseAmount ?? 26_558_172;
  return {
    id,
    poNumber: poOverrides.poNumber ?? 'PO-001',
    projectId: 'proj-1',
    partnerName: poOverrides.partnerName ?? 'Perfecthome',
    partnerType: poOverrides.partnerType ?? 'SUBCONTRACTOR',
    workScope: poOverrides.workScope ?? 'Thi công nội thất',
    createdDate: '2026-01-10',
    status: poOverrides.status ?? 'COMPLETED',
    contractReviewStatus: poOverrides.contractReviewStatus ?? 'APPROVED',
    preTaxAmount: poOverrides.preTaxAmount ?? amount,
    vatPercent: poOverrides.vatPercent ?? 0,
    finalSettlementAmount: poOverrides.finalSettlementAmount,
    installments: poOverrides.installments ?? [
      {
        id: `${id}-inst-1`,
        label: 'Đợt 1',
        percent: 50,
        amount: 10_000_000,
        dueCondition: 'Tạm ứng',
        isPaid: true,
        paidDate: '2026-01-15',
      },
    ],
    createdById: 'u-pur',
    createdByName: 'Purchasing A',
    createdAt: '2026-01-10T08:00:00.000Z',
    updatedAt: '2026-01-10T08:00:00.000Z',
    postCompletionEditedFields: [],
    contractPostCompletionEditedFields: [],
    ...poOverrides,
  } as PurchaseOrder;
}

function makeKt02Entry(overrides: Partial<Kt02Entry> = {}): Kt02Entry {
  const baseAmt = overrides.preTaxAmount ?? 26_558_172;
  return {
    id: overrides.id ?? 'kt02-1',
    category: overrides.category ?? 'Nhà thầu phụ',
    vendorName: overrides.vendorName ?? 'Perfecthome',
    workScope: overrides.workScope ?? 'Thi công nội thất',
    preTaxAmount: baseAmt,
    variationAmount: overrides.variationAmount ?? 0,
    vatPercent: overrides.vatPercent ?? 0,
    tncnPercent: overrides.tncnPercent ?? 0,
    hasAdvance: false,
    advancePercent: 0,
    requestedAdvanceAmount: 0,
    isSettled: overrides.isSettled ?? false,
    settledAmount: overrides.settledAmount ?? 0,
    hasWarrantyRetention: false,
    warrantyPercent: 0,
    installments: overrides.installments ?? [
      {
        id: 'k-inst-1',
        label: 'Tạm ứng (Lần 1)',
        amount: 10_000_000,
        date: '2026-01-15',
        note: '',
        approved: true,
      },
    ],
    status: overrides.status ?? 'Đã duyệt chi',
    note: '',
    hasEditWarning: false,
    editHistory: [],
    purchaseOrderId: overrides.purchaseOrderId ?? 'po-1',
    createdById: 'u-acc',
    createdByName: 'Kế toán',
    createdByRole: 'ACCOUNTANT',
    createdAt: '2026-01-10T08:00:00.000Z',
    updatedAt: '2026-01-10T08:00:00.000Z',
    ...overrides,
  } as Kt02Entry;
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    code: 'DA-TEST',
    name: 'Dự án Test KT02',
    client: 'CĐT Test',
    location: 'Hà Nội',
    stage: 'IN_EXECUTION',
    startDate: '2026-01-01',
    endDate: '2026-03-01',
    settlementDueDays: 30,
    contractValue: 300_000_000,
    estimatedSubcontractorCost: 0,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 20,
    bonusPoolRate: 12,
    leadPmId: 'u-pm',
    leadPmName: 'PM Test',
    createdById: 'u-dir',
    createdByRole: 'SUPER_ADMIN',
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    teamMembers: [],
    questSlots: [],
    schedule: [],
    scheduleTasks: [],
    tasks: [],
    materials: [],
    samples: [],
    materialRequisitions: [],
    reports: [],
    dailyReports: [],
    acceptances: [],
    warrantyIncidents: [],
    expenses: [],
    contractVariations: [],
    contractors: [],
    purchaseOrders: [],
    paymentRequests: [],
    kt02Entries: [],
    siteAdvances: [],
    ...overrides,
  } as unknown as Project;
}

const directorUser = {
  id: 'u-dir',
  name: 'Giám đốc',
  role: 'SUPER_ADMIN',
  email: 'admin@nikkoh.vn',
  status: 'ACTIVE',
} as unknown as UserAccount;

const pmUser = {
  id: 'u-pm',
  name: 'PM Nguyễn',
  role: 'PM',
  email: 'pm@nikkoh.vn',
  status: 'ACTIVE',
} as unknown as UserAccount;

const accountantUser = {
  id: 'u-acc',
  name: 'Kế toán Trần',
  role: 'ACCOUNTANT',
  email: 'acc@nikkoh.vn',
  status: 'ACTIVE',
} as unknown as UserAccount;

const purchasingUser = {
  id: 'u-pur',
  name: 'Purchasing Lê',
  role: 'PURCHASING',
  email: 'pur@nikkoh.vn',
  status: 'ACTIVE',
} as unknown as UserAccount;

describe('Final Settlement Priority on KT-02 & Expense Summary Bars', () => {
  it('prioritizes PO.finalSettlementAmount (18.957.618) over original contract value (26.558.172) in KT-02 row, totals & Dự chi', () => {
    const po = makePo({
      id: 'po-perfecthome',
      partnerName: 'Perfecthome',
      baseAmount: 26_558_172,
      finalSettlementAmount: 18_957_618,
      installments: [
        {
          id: 'inst-1',
          label: 'Tạm ứng L1',
          percent: 50,
          amount: 10_000_000,
          dueCondition: 'Tạm ứng',
          isPaid: true,
          paidDate: '2026-01-15',
        },
      ],
    });
    const entry = makeKt02Entry({
      id: 'kt02-ph',
      vendorName: 'Perfecthome',
      preTaxAmount: 26_558_172,
      isSettled: false, // Even if KT-02 entry was not marked settled yet, linked PO finalSettlementAmount MUST win!
      settledAmount: 0,
      purchaseOrderId: po.id,
      installments: [
        {
          id: 'k-1',
          label: 'Tạm ứng (Lần 1)',
          amount: 10_000_000,
          date: '2026-01-15',
          note: '',
          approved: true,
        },
      ],
    });
    const project = makeProject({
      purchaseOrders: [po],
      kt02Entries: [entry],
    });

    const rowMetrics = computeKt02RowMetrics(entry, po);
    assert.equal(rowMetrics.hasFinalSettlement, true);
    assert.equal(rowMetrics.finalSettlementAmount, 18_957_618);
    assert.equal(rowMetrics.effectiveBaseline, 18_957_618);
    assert.equal(rowMetrics.paidTotal, 10_000_000);
    assert.equal(rowMetrics.remainingTotal, 8_957_618);
    assert.equal(rowMetrics.remainingPayableNow, 8_957_618);

    const kt02Totals = computeKt02ProjectTotals(project.kt02Entries ?? [], project);
    assert.equal(kt02Totals.totalEffectiveBaseline, 18_957_618);
    assert.equal(kt02Totals.totalPaid, 10_000_000);
    assert.equal(kt02Totals.totalRemaining, 8_957_618);
    assert.equal(getKt02EffectiveCostTotal([entry], project), 18_957_618);

    const spendSummary = computeVerifiedProjectSpendSummary(
      project.kt02Entries ?? [],
      project
    );
    assert.equal(spendSummary.actualSpent, 10_000_000);
    assert.equal(spendSummary.projectedPayable, 8_957_618);
    assert.equal(spendSummary.totalCommittedSpend, 18_957_618);
    assert.equal(spendSummary.kt02ActiveBaselineTotal, 18_957_618);

    // Unified PO table row should also reflect 18.957.618
    const unifiedRows = buildUnifiedPoTableRows(project, directorUser);
    assert.equal(unifiedRows.length, 1);
    assert.equal(unifiedRows[0].totalAmount, 18_957_618);
  });

  it('preserves finalSettlementAmount from KT-02 Excel column Z and does NOT auto-merge duplicate vendor POs on import', () => {
    // Existing project already has a PO for "Perfecthome"
    const existingPo = makePo({
      id: 'po-existing',
      poNumber: 'PO-OLD-01',
      partnerName: 'Perfecthome',
      baseAmount: 26_558_172,
    });
    const existingProject = makeProject({
      purchaseOrders: [existingPo],
      kt02Entries: [
        makeKt02Entry({
          id: 'kt02-existing',
          vendorName: 'Perfecthome',
          preTaxAmount: 26_558_172,
          purchaseOrderId: existingPo.id,
        }),
      ],
    });

    // Build minimal 34-column Nikkoh KT-02 Excel workbook with "  PERFECTHOME  " and Column Z (index 25) = 18.957.618
    const rowHeader = new Array(34).fill('');
    rowHeader[0] = 'SỐ TT';
    rowHeader[2] = 'NHÀ THẦU / Nội dung công việc';
    rowHeader[8] = 'GIÁ TRỊ THEO HĐ / BG / PO';
    rowHeader[9] = 'TẠM ỨNG (LẦN 1)';
    rowHeader[20] = 'TỔNG GIÁ TRỊ ĐÃ THANH TOÁN';
    rowHeader[25] = 'GIÁ TRỊ QUYẾT TOÁN';
    rowHeader[31] = 'CÒN LẠI PHẢI THANH TOÁN';

    const rowData = new Array(34).fill('');
    rowData[0] = 1;
    rowData[2] = '  PERFECTHOME  ';
    rowData[8] = 26_558_172;
    rowData[9] = 10_000_000;
    rowData[20] = 10_000_000;
    rowData[25] = 18_957_618;
    rowData[31] = 8_957_618;

    const rows: unknown[][] = [
      ['NIKKOH CONSTRUCTION AND TRADING JSC'],
      ['CÔNG NỢ CÁC NHÀ THẦU - DỰ ÁN TEST'],
      ['* Các giá trị trong bảng đã bao gồm thuế VAT'],
      rowHeader,
      ['-1', '', '-2'],
      ['I', '', 'NHÀ THẦU PHỤ'],
      rowData,
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'KT-02');

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const parsed = parseKt02ExcelWorkbook(buf, 'kt02-test.xlsx');
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].finalSettlementAmount, 18_957_618);

    const imported = applyKt02ExcelImportToProject(
      existingProject,
      parsed,
      parsed.items,
      {
        applyClientContract: false,
        importDate: '2026-03-05',
      },
      accountantUser
    );

    // Should NOT overwrite or auto-merge the existing PO — now we have 2 independent active POs
    assert.equal(imported.updatedProject.purchaseOrders?.length, 2);
    const newPo = imported.updatedProject.purchaseOrders!.find((p) => p.id !== existingPo.id)!;
    assert.equal(newPo.finalSettlementAmount, 18_957_618);

    // Duplicate stats should flag BOTH POs as having 2 active POs for the same normalized vendor
    const dupStats = getDuplicateVendorPoStats(imported.updatedProject.purchaseOrders);
    assert.equal(dupStats.getDuplicateCountForPo(existingPo), 2);
    assert.equal(dupStats.getDuplicateCountForPo(newPo), 2);
  });
});

describe('Duplicate Vendor PO Detection & Purchasing Audit Workflow', () => {
  it('normalizes vendor names case-insensitively & collapses spaces, and ignores CANCELLED POs', () => {
    assert.equal(
      normalizeVendorNameForDuplicateCheck('  Công ty   PerfectHome  '),
      'công ty perfecthome'
    );

    const po1 = makePo({ id: 'po-1', poNumber: 'PO-01', partnerName: 'Perfecthome' });
    const po2 = makePo({ id: 'po-2', poNumber: 'PO-02', partnerName: '  PERFECTHOME ' });
    const po3 = makePo({
      id: 'po-3',
      poNumber: 'PO-03',
      partnerName: 'perfecthome',
      status: 'CANCELLED',
    });
    const poUnique = makePo({ id: 'po-4', poNumber: 'PO-04', partnerName: 'Nhà thầu Khác' });

    const stats = getDuplicateVendorPoStats([po1, po2, po3, poUnique]);
    assert.equal(stats.getDuplicateCountForPo(po1), 2);
    assert.equal(stats.getDuplicateCountForPo(po2), 2);
    assert.equal(stats.getDuplicateCountForPo(po3), 0);
    assert.equal(stats.getDuplicateCountForPo(poUnique), 0);
    assert.equal(stats.totalDuplicateVendorGroups, 1);
    assert.deepEqual(
      stats.getSiblingActivePos(po1).map((p) => p.id),
      ['po-2']
    );
  });

  it('allows Director/PM/Accountant to request audit, triggers Purchasing red tab badge, and supports Confirm Valid + Cancel Duplicate', () => {
    const po1 = makePo({
      id: 'po-1',
      poNumber: 'PO-01',
      partnerName: 'Perfecthome',
      baseAmount: 20_000_000,
    });
    const po2 = makePo({
      id: 'po-2',
      poNumber: 'PO-02',
      partnerName: 'PERFECTHOME',
      baseAmount: 15_000_000,
      linkedKt02EntryId: 'kt02-2',
    });
    const project = makeProject({
      purchaseOrders: [po1, po2],
      kt02Entries: [
        makeKt02Entry({
          id: 'kt02-1',
          vendorName: 'Perfecthome',
          preTaxAmount: 20_000_000,
          purchaseOrderId: 'po-1',
        }),
        makeKt02Entry({
          id: 'kt02-2',
          vendorName: 'PERFECTHOME',
          preTaxAmount: 15_000_000,
          purchaseOrderId: 'po-2',
        }),
      ],
    });

    // Role checks for requesting audit
    assert.equal(canRequestPurchasingAudit(directorUser, po2), true);
    assert.equal(canRequestPurchasingAudit(pmUser, po2), true);
    assert.equal(canRequestPurchasingAudit(accountantUser, po2), true);
    assert.equal(canRequestPurchasingAudit(purchasingUser, po2), false);

    // Baseline Purchasing pending count before audit flag
    const beforeAlerts = evaluateWorkspaceTabPendingCounts(
      project,
      purchasingUser,
      [],
      '2026-03-05',
      [directorUser, pmUser, accountantUser, purchasingUser]
    );

    // Step 1: PM requests Purchasing audit on po-2
    const reqRes = applyRequestPurchasingAudit(
      project,
      'po-2',
      pmUser,
      'Kiểm tra nghi ngờ trùng lặp PO cùng nhà thầu'
    );
    assert.equal(reqRes.ok, true);
    const flaggedProject = reqRes.project!;
    const flaggedPo2 = flaggedProject.purchaseOrders!.find((p) => p.id === 'po-2')!;
    assert.equal(flaggedPo2.needsPurchasingAudit, true);
    assert.equal(flaggedPo2.auditStatus, 'PENDING');
    assert.equal(flaggedPo2.auditRequestedBy, pmUser.name);

    // Purchasing tab red badge MUST increment by 1
    const afterAlerts = evaluateWorkspaceTabPendingCounts(
      flaggedProject,
      purchasingUser,
      [],
      '2026-03-05',
      [directorUser, pmUser, accountantUser, purchasingUser]
    );
    assert.equal(afterAlerts.purchaseOrders, beforeAlerts.purchaseOrders + 1);
    assert.equal(
      canPurchasingResolveAudit(purchasingUser, flaggedPo2, flaggedProject, [purchasingUser]),
      true
    );
    assert.equal(
      canPurchasingResolveAudit(pmUser, flaggedPo2, flaggedProject, [purchasingUser]),
      false
    );

    // Step 2A: Purchasing confirms PO is valid (not duplicate)
    const validRes = applyConfirmPoAuditValid(
      flaggedProject,
      'po-2',
      purchasingUser,
      'Đây là hạng mục bổ sung tủ bếp tầng 2, không trùng PO-01.'
    );
    assert.equal(validRes.ok, true);
    const verifiedPo2 = validRes.project!.purchaseOrders!.find((p) => p.id === 'po-2')!;
    assert.equal(verifiedPo2.needsPurchasingAudit, false);
    assert.equal(verifiedPo2.auditStatus, 'VERIFIED_VALID');
    assert.equal(verifiedPo2.auditResolvedBy, purchasingUser.name);
    assert.equal(validRes.requesterUserId, pmUser.id);

    // Step 2B: Purchasing cancels duplicate PO from flagged state -> subtracts from KT-02 immediately
    const cancelRes = applyCancelDuplicatePoAudit(
      flaggedProject,
      'po-2',
      purchasingUser,
      'Xác nhận lập trùng với PO-01 khi import Excel.'
    );
    assert.equal(cancelRes.ok, true);
    const cancelledProject = cancelRes.project!;
    const cancelledPo2 = cancelledProject.purchaseOrders!.find((p) => p.id === 'po-2')!;
    assert.equal(cancelledPo2.status, 'CANCELLED');
    assert.equal(cancelledPo2.needsPurchasingAudit, false);
    assert.equal(cancelledPo2.auditStatus, 'CANCELLED_DUPLICATE');

    // Linked KT-02 entry is marked DELETED and KT-02 total drops from 35M to 20M
    const kt02AfterCancel = computeKt02ProjectTotals(
      cancelledProject.kt02Entries ?? [],
      cancelledProject
    );
    assert.equal(kt02AfterCancel.totalEffectiveBaseline, 20_000_000);
    // Duplicate warning clears since only 1 active PO remains
    const dupAfterCancel = getDuplicateVendorPoStats(cancelledProject.purchaseOrders);
    assert.equal(dupAfterCancel.getDuplicateCountForPo(po1), 0);
  });

  it('allows only SUPER_ADMIN to delete paid duplicate POs and removes them from KT-02 totals', () => {
    const paidPo = makePo({
      id: 'po-dup-paid',
      partnerName: 'Perfecthome',
      baseAmount: 18_957_618,
      linkedKt02EntryId: 'kt02-dup',
    });
    const project = makeProject({
      purchaseOrders: [paidPo],
      kt02Entries: [
        makeKt02Entry({
          id: 'kt02-dup',
          vendorName: 'Perfecthome',
          preTaxAmount: 18_957_618,
          purchaseOrderId: 'po-dup-paid',
        }),
      ],
    });

    assert.equal(canSuperAdminDeleteDuplicatePaidPo(directorUser, paidPo, true), true);
    assert.equal(canSuperAdminDeleteDuplicatePaidPo(directorUser, paidPo, false), false);
    assert.equal(canSuperAdminDeleteDuplicatePaidPo(pmUser, paidPo, true), false);
    assert.equal(canSuperAdminDeleteDuplicatePaidPo(purchasingUser, paidPo, true), false);

    const denied = applySuperAdminDeleteDuplicatePo(project, 'po-dup-paid', pmUser, 'Test');
    assert.equal(denied.ok, false);

    const deleted = applySuperAdminDeleteDuplicatePo(
      project,
      'po-dup-paid',
      directorUser,
      'Dọn dòng import trùng'
    );
    assert.equal(deleted.ok, true);
    assert.equal(deleted.project!.purchaseOrders!.length, 0);
    assert.equal(
      computeKt02ProjectTotals(deleted.project!.kt02Entries ?? [], deleted.project!)
        .totalEffectiveBaseline,
      0
    );
  });
});
