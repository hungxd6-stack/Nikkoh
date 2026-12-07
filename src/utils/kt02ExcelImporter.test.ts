import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { Project, UserAccount } from '../types/nikkoh';
import {
  applyKt02ExcelImportToProject,
  isProjectPastEndDate,
  parseKt02ExcelWorkbook,
  syncImportedKt02PartnersToDirectory,
} from './kt02ExcelImporter';
import { computeKt02RowMetrics } from './kt02';
import { calculateClientPaymentSchedule } from './clientPayments';
import { evaluateWorkspaceTabPendingCounts } from './projectAlerts';

function buildMinimalProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-ended-1',
    code: 'NK-2025-099',
    name: 'Dự án Văn phòng Đã Kết Thúc',
    client: 'Công ty Cổ phần ABC',
    location: 'TP. Hồ Chí Minh',
    startDate: '2025-06-01',
    endDate: '2025-11-30',
    settlementDueDays: 30,
    contractValue: 500_000_000,
    estimatedSubcontractorCost: 0,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 20,
    bonusPoolRate: 12,
    contractors: [],
    kt02Entries: [
      {
        id: 'kt02-existing-keep',
        category: 'Nhà thầu phụ',
        vendorName: 'Nhà thầu Hiện Hữu (Phải giữ nguyên)',
        workScope: 'Hạng mục cũ',
        preTaxAmount: 50_000_000,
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
        status: 'Chờ Purchasing lập PO & HĐ',
        note: '',
        hasEditWarning: false,
        editHistory: [],
        createdById: 'u-admin',
        createdByName: 'Giám đốc',
        createdByRole: 'SUPER_ADMIN',
        createdAt: '2025-10-01T00:00:00.000Z',
        updatedAt: '2025-10-01T00:00:00.000Z',
      },
    ],
    purchaseOrders: [],
    siteAdvances: [],
    createdById: 'u-admin',
    createdByRole: 'SUPER_ADMIN',
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    stage: 'IN_EXECUTION',
    directorId: null,
    rejectedDirectorIds: [],
    teamMemberIds: ['u-pm', 'u-acc'],
    leadPmId: 'u-pm',
    questSlots: [],
    contractVariations: [],
    expenses: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-2025-099-SMP-001',
      revision: 'Rev.01',
      issueDate: '2025-06-01',
      designer: 'Nikkoh Interior Studio',
      drawingBasis: 'Hồ sơ thiết kế cơ sở',
      contactPerson: 'Giám đốc',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    ...overrides,
  };
}

describe('KT-02 Excel Importer — Date Gating, SheetJS Parser & Auto-Routing', () => {
  it('strictly gates visibility to endDate < today (hidden for today and future dates)', () => {
    assert.equal(isProjectPastEndDate('2026-04-09', '2026-04-10'), true);
    assert.equal(isProjectPastEndDate('2025-12-31', '2026-04-10'), true);
    assert.equal(isProjectPastEndDate('2026-04-10', '2026-04-10'), false);
    assert.equal(isProjectPastEndDate('2026-04-11', '2026-04-10'), false);
    assert.equal(isProjectPastEndDate('', '2026-04-10'), false);
    assert.equal(isProjectPastEndDate(undefined, '2026-04-10'), false);
  });

  it('parses real Nikkoh Form KT-02 SheetJS workbook with 2-row blocks, TNCN 10%, VAT, site advances, typo correction, and client contract', () => {
    const aoa: unknown[][] = [
      ['FORM KT-02 THANH TOÁN CÔNG NỢ CÁC NHÀ THẦU', '', '', '', '', ''],
      ['DỰ ÁN: Văn phòng SunTower Quận 1', '', '', '', '', ''],
      ['STT', 'Nhà thầu / Hạng mục công việc', 'Giá trị HĐ', 'Đã thanh toán', 'Còn lại', 'Ghi chú'],
      ['-1', '-2', '-3', '-4', '-5', '-6'],
      // Block 1 (2 rows): Công ty Bao gồm VAT 8%, ĐÃ TT 100%
      [1, 'Công ty TNHH Nội thất Minh Phát', 216_000_000, 216_000_000, 0, 'ĐÃ TT - Bao gồm VAT 8%'],
      ['', 'Thi công đồ gỗ nội thất khu vực sảnh và phòng họp', '', '', '', ''],
      // Block 2 (2 rows): Tổ thợ TNCN 10%, ĐÃ TT LẦN 1 (còn nợ)
      [2, 'Tổ thợ anh Hoàng Văn Bình', 100_000_000, 40_000_000, 60_000_000, 'ĐÃ TT LẦN 1 - TNCN 10%'],
      ['', 'Nhân công thi công thạch cao và sơn nước', '', '', '', ''],
      // Block 3 (1 row): Nhà thầu phụ Không VAT, CHƯA TT nhưng nhập nhầm 50tr ở cột Đã thanh toán
      [3, 'Công ty CP Cơ điện Thiên An', 150_000_000, 50_000_000, 100_000_000, 'CHƯA TT - Không bao gồm VAT'],
      // Block 4 (1 row): Tạm ứng cá nhân công trường chưa hoàn ứng
      [4, 'Nguyễn Văn Nam - Tạm ứng công trường', 25_000_000, 25_000_000, 15_000_000, 'CHƯA HOÀN ỨNG (Đã có bill 10tr)'],
      // Tổng cộng -> bỏ qua
      ['', 'TỔNG CỘNG', 491_000_000, 331_000_000, 175_000_000, ''],
      // Dòng Hợp đồng CĐT ở cuối bảng
      ['', 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN', 1_200_000_000, 960_000_000, 240_000_000, 'Đã thu 80%'],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form KT-02');
    const arrBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseKt02ExcelWorkbook(arrBuf, 'KT02_SunTower.xlsx');

    assert.equal(parsed.detectedProjectName, 'Văn phòng SunTower Quận 1');
    assert.equal(parsed.items.length, 4);

    // 1. Minh Phát: 2-row merged, PAID_100, VAT 8%
    const minhPhat = parsed.items[0];
    assert.equal(minhPhat.vendorName, 'Công ty TNHH Nội thất Minh Phát');
    assert.match(minhPhat.workScope, /đồ gỗ nội thất/i);
    assert.equal(minhPhat.classification, 'SUBCONTRACTOR');
    assert.equal(minhPhat.paymentStatus, 'PAID_100');
    assert.equal(minhPhat.includesVat, true);
    assert.equal(minhPhat.vatPercent, 8);
    assert.equal(minhPhat.paidAmount, 216_000_000);
    assert.equal(minhPhat.remainingAmount, 0);

    // 2. Tổ thợ Hoàng Văn Bình: LABOR, TNCN 10% (Gross 100tr -> Net 90tr + TNCN 10tr), PARTIAL_PAID
    const binhLabor = parsed.items[1];
    assert.equal(binhLabor.classification, 'LABOR');
    assert.equal(binhLabor.isTncn10, true);
    assert.equal(binhLabor.contractTotal, 100_000_000);
    assert.equal(binhLabor.laborNetAmount, 90_000_000);
    assert.equal(binhLabor.laborTncnTax, 10_000_000);
    assert.equal(binhLabor.paymentStatus, 'PARTIAL_PAID');
    assert.equal(binhLabor.paidAmount, 40_000_000);
    assert.equal(binhLabor.remainingAmount, 60_000_000);

    // 3. Thiên An: CHƯA TT mismatch auto-correction (50tr -> 0đ) + warning
    const thienAn = parsed.items[2];
    assert.equal(thienAn.vendorName, 'Công ty CP Cơ điện Thiên An');
    assert.equal(thienAn.paymentStatus, 'UNPAID');
    assert.equal(thienAn.hasPaidMismatchWarning, true);
    assert.equal(thienAn.rawPaidAmount, 50_000_000);
    assert.equal(thienAn.paidAmount, 0);
    assert.equal(thienAn.remainingAmount, 150_000_000);
    assert.equal(thienAn.includesVat, false);
    assert.equal(thienAn.vatPercent, 0);
    assert.ok(parsed.warnings.some((w) => w.includes('Thiên An')));

    // 4. Nguyễn Văn Nam: SITE_ADVANCE
    const namAdv = parsed.items[3];
    assert.equal(namAdv.classification, 'SITE_ADVANCE');
    assert.equal(namAdv.advanceDisbursed, 25_000_000);
    assert.equal(namAdv.advanceRemaining, 15_000_000);

    // 5. Client contract bottom row
    assert.equal(parsed.clientContract.found, true);
    assert.equal(parsed.clientContract.contractValue, 1_200_000_000);
    assert.equal(parsed.clientContract.paidAmount, 960_000_000);
    assert.equal(parsed.clientContract.remainingAmount, 240_000_000);
  });

  it('routes imported KT-02 items cleanly, preserves existing project records, syncs partners, and lights up PO badge for Delegated Accountant / Purchasing', () => {
    const aoa: unknown[][] = [
      ['STT', 'Nhà thầu / Hạng mục', 'Giá trị HĐ', 'Đã thanh toán', 'Còn lại', 'Ghi chú'],
      [1, 'Công ty Nội thất Minh Phát', 216_000_000, 216_000_000, 0, 'ĐÃ TT - Bao gồm VAT 8%'],
      [2, 'Tổ thợ anh Bình', 100_000_000, 40_000_000, 60_000_000, 'ĐÃ TT LẦN 1 - TNCN 10%'],
      [3, 'Công ty Thiên An', 150_000_000, 50_000_000, 100_000_000, 'CHƯA TT - Không VAT'],
      [4, 'Nam - Tạm ứng công trường', 25_000_000, 25_000_000, 15_000_000, 'CHƯA HOÀN ỨNG'],
      ['', 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN', 1_200_000_000, 960_000_000, 240_000_000, ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'KT-02');
    const parsed = parseKt02ExcelWorkbook(
      XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer,
      'KT02.xlsx'
    );

    const project = buildMinimalProject();
    const actor: UserAccount = {
      id: 'u-admin',
      name: 'Nguyễn Giám Đốc',
      email: 'admin@nikkoh.vn',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      passwordHash: 'hash',
      isFirstLogin: false,
      createdBy: 'system',
      createdAt: '2025-01-01T00:00:00.000Z',
      phone: '0900000001',
      salary: 0,
      onTimeRate: 100,
      qaScore: 100,
      completedCount: 0,
      specialty: 'Quản trị',
    };
    const accountant: UserAccount = {
      id: 'u-acc',
      name: 'Lê Kế Toán',
      email: 'kt@nikkoh.vn',
      role: 'ACCOUNTANT',
      status: 'ACTIVE',
      passwordHash: 'hash',
      isFirstLogin: false,
      createdBy: 'u-admin',
      createdAt: '2025-01-01T00:00:00.000Z',
      phone: '0900000002',
      salary: 0,
      onTimeRate: 100,
      qaScore: 100,
      completedCount: 0,
      specialty: 'Kế toán',
    };

    const { updatedProject, summary } = applyKt02ExcelImportToProject(
      project,
      parsed,
      parsed.items,
      { applyClientContract: true, importDate: '2026-04-10' },
      actor,
      '2026-04-10T08:00:00.000Z'
    );

    // Existing KT-02 entry preserved!
    assert.ok(
      (updatedProject.kt02Entries ?? []).some((e) => e.id === 'kt02-existing-keep')
    );

    // Summary counts
    assert.equal(summary.paidCount, 1);
    assert.equal(summary.pendingPoCount, 2);
    assert.equal(summary.siteAdvanceCount, 1);
    assert.equal(summary.clientContractUpdated, true);

    // Client contract & payment tracking updated accurately
    assert.equal(updatedProject.contractValue, 1_200_000_000);
    const clientSummary = calculateClientPaymentSchedule(updatedProject);
    assert.equal(clientSummary.totalReceivedFromClient, 960_000_000);

    // PAID_100 item -> settled KT-02 entry, NO PO created for Minh Phát
    const paidKt02 = (updatedProject.kt02Entries ?? []).find((e) =>
      e.vendorName.includes('Minh Phát')
    );
    assert.ok(paidKt02);
    assert.equal(paidKt02.isSettled, true);
    assert.equal(paidKt02.status, 'Đã quyết toán');
    assert.equal(computeKt02RowMetrics(paidKt02).remainingTotal, 0);
    assert.equal(
      (updatedProject.purchaseOrders ?? []).some((po) =>
        po.partnerName.includes('Minh Phát')
      ),
      false
    );

    // LABOR partial paid -> DRAFT PO with Gross 100tr, Net 90tr, TNCN 10tr, Lần 1 paid 40tr, Lần 2 unpaid 60tr
    const laborPo = (updatedProject.purchaseOrders ?? []).find((po) =>
      po.partnerName.includes('anh Bình')
    );
    assert.ok(laborPo);
    assert.equal(laborPo.partnerType, 'LABOR');
    assert.equal(laborPo.status, 'DRAFT');
    assert.equal(laborPo.laborTotalGross, 100_000_000);
    assert.equal(laborPo.laborTotalNet, 90_000_000);
    assert.equal(laborPo.laborTncnTax, 10_000_000);
    assert.equal(laborPo.installments.length, 2);
    assert.equal(laborPo.installments[0].isPaid, true);
    assert.equal(laborPo.installments[0].amount, 40_000_000);
    assert.equal(laborPo.installments[1].isPaid, false);
    assert.equal(laborPo.installments[1].amount, 60_000_000);

    // UNPAID (corrected from typo) -> DRAFT PO with 100% unpaid
    const unpaidPo = (updatedProject.purchaseOrders ?? []).find((po) =>
      po.partnerName.includes('Thiên An')
    );
    assert.ok(unpaidPo);
    assert.equal(unpaidPo.status, 'DRAFT');
    assert.equal(unpaidPo.installments[0].isPaid, false);
    assert.equal(unpaidPo.installments[0].amount, 150_000_000);

    // SITE_ADVANCE -> added to project.siteAdvances
    assert.equal((updatedProject.siteAdvances ?? []).length, 1);
    assert.equal(updatedProject.siteAdvances![0].status, 'DISBURSED_OPEN');
    assert.equal(updatedProject.siteAdvances![0].disbursedAmount, 25_000_000);

    // Partner Directory synced (3 vendors, excluding Site Advance)
    const syncedDirectory = syncImportedKt02PartnersToDirectory(
      [],
      parsed.items,
      actor,
      updatedProject.code
    );
    assert.equal(syncedDirectory.length, 3);
    assert.ok(syncedDirectory.some((p) => p.name.includes('Minh Phát')));
    assert.ok(syncedDirectory.some((p) => p.name.includes('anh Bình')));
    assert.ok(syncedDirectory.some((p) => p.name.includes('Thiên An')));

    // Red badge on Tab Đặt hàng (PO) lights up automatically for Delegated Accountant (since no Purchasing exists)
    const badges = evaluateWorkspaceTabPendingCounts(
      updatedProject,
      accountant,
      [],
      '2026-04-10',
      [actor, accountant]
    );
    assert.ok(
      badges.purchaseOrders >= 2,
      `Expected purchaseOrders badge >= 2 for delegated accountant, got ${badges.purchaseOrders}`
    );
  });
});
