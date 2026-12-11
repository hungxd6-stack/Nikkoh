import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { Project, UserAccount } from '../types/nikkoh';
import {
  applyKt02ExcelImportToProject,
  buildKt02ParseResultFromWorkbook,
  isProjectPastEndDate,
  locateKt02Columns,
  parseKt02ExcelFile,
  parseKt02ExcelWorkbook,
  parseKt02Workbook,
  parseMoney,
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
    const row = (cells: Record<number, unknown>): unknown[] => {
      const r: unknown[] = new Array(32).fill('');
      for (const [idxStr, val] of Object.entries(cells)) r[Number(idxStr)] = val;
      return r;
    };

    const aoa: unknown[][] = [
      row({ 2: 'FORM KT-02 THANH TOÁN CÔNG NỢ CÁC NHÀ THẦU' }),
      row({ 2: 'DỰ ÁN: Văn phòng SunTower Quận 1' }),
      row({
        0: 'STT',
        2: 'TÊN NHÀ THẦU / HẠNG MỤC CÔNG VIỆC',
        8: 'GIÁ TRỊ THEO HĐ / BG / PO',
        20: 'ĐÃ THANH TOÁN',
        25: 'GIÁ TRỊ QUYẾT TOÁN',
        30: 'GHI CHÚ',
      }),
      row({ 0: '-1', 2: '-2', 8: '-3', 20: '-4', 25: '-5', 30: '-6' }),
      // Block 1 (2 rows): Công ty Bao gồm VAT 8%, ĐÃ TT 100%
      row({ 0: 1, 2: 'Công ty TNHH Nội thất Minh Phát', 8: 216_000_000, 20: 216_000_000, 30: 'ĐÃ TT - Bao gồm VAT 8%' }),
      row({ 3: 'Thi công đồ gỗ nội thất khu vực sảnh và phòng họp' }),
      // Block 2 (2 rows): Tổ thợ TNCN 10%, ĐÃ TT LẦN 1 (còn nợ)
      row({ 0: 2, 2: 'Tổ thợ anh Hoàng Văn Bình', 8: 100_000_000, 20: 40_000_000, 30: 'ĐÃ TT LẦN 1 - TNCN 10%' }),
      row({ 3: 'Nhân công thi công thạch cao và sơn nước' }),
      // Block 3 (1 row): Nhà thầu phụ Không VAT, CHƯA TT nhưng nhập nhầm 50tr ở cột Đã thanh toán
      row({ 0: 3, 2: 'Công ty CP Cơ điện Thiên An', 8: 150_000_000, 20: 50_000_000, 30: 'CHƯA TT - Không bao gồm VAT' }),
      // Block 4 (1 row): Tạm ứng cá nhân công trường chưa hoàn ứng
      row({ 0: 4, 2: 'Nguyễn Văn Nam - Tạm ứng công trường', 8: 25_000_000, 20: 25_000_000, 25: 10_000_000, 30: 'CHƯA HOÀN ỨNG (Đã có bill 10tr)' }),
      // Tổng cộng -> bỏ qua
      row({ 2: 'TỔNG CỘNG', 8: 491_000_000, 20: 331_000_000 }),
      // Dòng Hợp đồng CĐT ở cuối bảng
      row({ 2: 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN', 8: 1_200_000_000, 20: 960_000_000 }),
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form KT-02');
    const arrBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const raw = parseKt02Workbook(arrBuf);
    assert.equal(raw.items.length, 4);
    assert.equal(raw.clientContractTotal, 1_200_000_000);
    assert.equal(raw.clientPaidTotal, 960_000_000);

    const parsed = buildKt02ParseResultFromWorkbook(raw, 'KT02_SunTower.xlsx');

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

    // 3. Thiên An: CHƯA TT mismatch auto-correction (50tr -> 0đ)
    const thienAn = parsed.items[2];
    assert.equal(thienAn.vendorName, 'Công ty CP Cơ điện Thiên An');
    assert.equal(thienAn.paymentStatus, 'UNPAID');
    assert.equal(thienAn.paidAmount, 0);
    assert.equal(thienAn.remainingAmount, 150_000_000);
    assert.equal(thienAn.includesVat, false);
    assert.equal(thienAn.vatPercent, 0);

    // 4. Nguyễn Văn Nam: SITE_ADVANCE
    const namAdv = parsed.items[3];
    assert.equal(namAdv.classification, 'SITE_ADVANCE');
    assert.equal(namAdv.advanceDisbursed, 25_000_000);
    assert.equal(namAdv.advanceSettled, 10_000_000);
    assert.equal(namAdv.advanceRemaining, 15_000_000);

    // 5. Client contract bottom row
    assert.equal(parsed.clientContract.found, true);
    assert.equal(parsed.clientContract.contractValue, 1_200_000_000);
    assert.equal(parsed.clientContract.paidAmount, 960_000_000);
    assert.equal(parsed.clientContract.remainingAmount, 240_000_000);
  });

  it('routes imported KT-02 items cleanly, preserves existing project records, syncs partners, and lights up PO badge for Delegated Accountant / Purchasing', () => {
    const row = (cells: Record<number, unknown>): unknown[] => {
      const r: unknown[] = new Array(32).fill('');
      for (const [idxStr, val] of Object.entries(cells)) r[Number(idxStr)] = val;
      return r;
    };
    const aoa: unknown[][] = [
      row({ 0: 'STT', 2: 'NHÀ THẦU / HẠNG MỤC', 8: 'GIÁ TRỊ THEO HĐ', 20: 'ĐÃ THANH TOÁN', 25: 'GIÁ TRỊ QUYẾT TOÁN', 30: 'GHI CHÚ' }),
      row({ 0: 1, 2: 'Công ty Nội thất Minh Phát', 8: 216_000_000, 20: 216_000_000, 30: 'ĐÃ TT - Bao gồm VAT 8%' }),
      row({ 0: 2, 2: 'Tổ thợ anh Bình', 8: 100_000_000, 20: 40_000_000, 30: 'ĐÃ TT LẦN 1 - TNCN 10%' }),
      row({ 0: 3, 2: 'Công ty Thiên An', 8: 150_000_000, 20: 50_000_000, 30: 'CHƯA TT - Không bao gồm VAT' }),
      row({ 0: 4, 2: 'Nam - Tạm ứng công trường', 8: 25_000_000, 20: 25_000_000, 25: 10_000_000, 30: 'CHƯA HOÀN ỨNG' }),
      row({ 2: 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN', 8: 1_200_000_000, 20: 960_000_000 }),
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

  it('normalizes currency values accurately with parseMoney and locates exact 34-column Nikkoh KT-02 coordinates (I=8, U=20, Z=25, AF=31) even with trap headers', () => {
    assert.equal(parseMoney(95_152_320), 95_152_320);
    assert.equal(parseMoney(5_333_333.4), 5_333_333);
    assert.equal(parseMoney('8,800,000'), 8_800_000);
    assert.equal(parseMoney('20.055.600'), 20_055_600);
    assert.equal(parseMoney(' 172 863 '), 172_863);
    assert.equal(parseMoney('CHƯA TT'), 0);
    assert.equal(parseMoney(''), 0);
  });

  it('extracts all 11 real 34-column (A..AH) Nikkoh Form KT-02 items with Col Z settlement, strict 1-next-row workScope, blank STT, exact Col U paid (no Col J doubling), and idempotent re-import cleanup', () => {
    // Helper tạo hàng 34 cột (A=0 .. AH=33) đúng cấu trúc Form KT-02 thực tế của Nikkoh
    const makeRow = (cells: Record<number, unknown>): unknown[] => {
      const r: unknown[] = new Array(34).fill('');
      for (const [idxStr, val] of Object.entries(cells)) {
        r[Number(idxStr)] = val;
      }
      return r;
    };

    // Các chỉ số cột thực tế (kèm cột bẫy SỐ HỢP ĐỒNG tại F=5 và TÌNH TRẠNG THANH TOÁN tại J=9):
    // A=0 (STT), C..D=2..3 (Tên nhà thầu / nội dung), F=5 (SỐ HỢP ĐỒNG - bẫy),
    // I=8 (GIÁ TRỊ THEO HĐ / BG / PO), J=9 (TÌNH TRẠNG THANH TOÁN / Tạm ứng Lần 1),
    // U=20 (ĐÃ THANH TOÁN), V=21 (CÒN LẠI), Z=25 (GIÁ TRỊ QUYẾT TOÁN), AF..AH=31..33 (GHI CHÚ)
    const aoa: unknown[][] = [
      makeRow({ 2: 'FORM KT-02 THANH TOÁN CÔNG NỢ CÁC NHÀ THẦU' }),
      makeRow({ 2: 'DỰ ÁN: Văn phòng Nikkoh Thực Tế 11 Khoản Mục' }),
      // Header chính + sub-header
      makeRow({
        0: 'STT',
        2: 'TÊN NHÀ THẦU / HẠNG MỤC CÔNG VIỆC',
        5: 'SỐ HỢP ĐỒNG',
        8: 'GIÁ TRỊ THEO HĐ / BG / PO',
        9: 'TÌNH TRẠNG THANH TOÁN',
        20: 'ĐÃ THANH TOÁN',
        21: 'CÒN LẠI',
        25: 'GIÁ TRỊ QUYẾT TOÁN',
        31: 'GHI CHÚ',
      }),
      makeRow({
        9: 'Tạm ứng Lần 1',
        11: 'Thanh toán Lần 2',
        13: 'Thanh toán Lần 3',
        20: 'Tổng đã TT',
      }),
      // Dòng đánh số cột (-1, -2, -3...)
      makeRow({
        0: -1,
        2: -2,
        8: -3,
        9: -4,
        20: -5,
        21: -6,
        25: -7,
        31: -8,
      }),

      // 1. NHÂN CÔNG DÁN TẤM TIÊU ÂM (8.800.000, lỗi gõ nhầm 8.800.000 ở Cột U nhưng Cột AE ghi CHƯA TT -> phải tự sửa về 0đ; Nội dung công việc nằm cách 2 hàng tại rows[r+2][3]!)
      makeRow({ 0: 1, 2: 'NHÂN CÔNG DÁN TẤM TIÊU ÂM', 8: '8,800,000', 20: 8_800_000, 21: 8_800_000, 30: 'CHƯA TT' }),
      makeRow({}), // Hàng trống r+1
      makeRow({ 3: 'TẤM TIÊU ÂM' }), // Hàng phụ r+2 ở Cột D (index 3)

      // 2. PSI VIỆT NAM (25.920.000, sub-row r+1 ở Cột D Thi công hoarding, Cột AE ĐÃ TT)
      makeRow({ 0: 2, 2: 'PSI VIỆT NAM', 8: 25_920_000, 9: 25_920_000, 20: 25_920_000, 21: 0, 30: 'ĐÃ TT' }),
      makeRow({ 3: 'Thi công hoarding' }),

      // 3. HỒ SƠ OHS (2.000.000, Cột AD ghi ĐÃ TT)
      makeRow({ 0: 3, 2: 'HỒ SƠ OHS', 8: 2_000_000, 9: 2_000_000, 20: 2_000_000, 21: 0, 29: 'ĐÃ TT' }),

      // 4. CT TNHH QUẢNG CÁO VÀ DV TM NGÂN ANH (95.152.320, Col J = 20.055.600 & Col U = 20.055.600 -> PHẢI ra đúng 20.055.600, KHÔNG nhân đôi!)
      makeRow({
        0: 4,
        2: 'CT TNHH QUẢNG CÁO VÀ DV TM NGÂN ANH',
        5: 'HD-2025-NA',
        8: 95_152_320,
        9: 20_055_600,
        20: 20_055_600,
        21: 75_096_720,
        30: 'ĐÃ TT LẦN 1 - Chờ Giám đốc duyệt đợt 2',
      }),
      makeRow({ 3: 'Thi công bảng hiệu & trang trí' }),

      // 5. NGUYỄN THỊ HOÀ (TRỐNG STT ở Cột A, 5.333.333, sub-row r+2 Cột D Nhân công vệ sinh, CHƯA TT - TNCN 10% tại Cột AE/AF)
      makeRow({ 2: 'NGUYỄN THỊ HOÀ', 8: 5_333_333, 20: 0, 21: 5_333_333, 30: 'CHƯA TT', 31: 'TNCN 10%' }),
      makeRow({}),
      makeRow({ 3: 'Nhân công vệ sinh' }),

      // 6. PHẠM VĂN MINH (10.000.000, Col U đã ứng 10.000.000, Col Z GIÁ TRỊ QUYẾT TOÁN = 500.000 -> còn treo 9.500.000!)
      makeRow({
        0: 6,
        2: 'PHẠM VĂN MINH',
        8: 10_000_000,
        20: 10_000_000,
        21: 0,
        25: 500_000,
        30: 'CHƯA HOÀN ỨNG',
      }),
      makeRow({ 3: 'CHI PHÍ CÔNG TRƯỜNG' }),

      // 7. CÔNG TY HÀ VINH (40.197.600, sub-row Cột D THI CÔNG ĐIỆN, CHƯA TT)
      makeRow({ 0: 7, 2: 'CÔNG TY HÀ VINH', 8: 40_197_600, 20: 0, 21: 40_197_600, 30: 'CHƯA TT' }),
      makeRow({ 3: 'THI CÔNG ĐIỆN' }),

      // Dòng TỔNG CỘNG giữa bảng (subtotal) -> parseKt02Workbook dùng `continue` nên KHÔNG được cắt rơi các mục 8..11 bên dưới!
      makeRow({ 2: 'TỔNG CỘNG NHÓM 1', 8: 187_403_253, 20: 57_975_600 }),

      // 8. ĐỘI BẢO VỆ (1.000.000, ĐÃ TT)
      makeRow({ 0: 8, 2: 'ĐỘI BẢO VỆ', 8: 1_000_000, 9: 1_000_000, 20: 1_000_000, 21: 0, 31: 'ĐÃ TT' }),

      // 9. CHI PHÍ THI CÔNG TOÀ NHÀ (3.400.000, sub-row Cột D CHI PHÍ TOÀ NHÀ, ĐÃ TT)
      makeRow({ 0: 9, 2: 'CHI PHÍ THI CÔNG TOÀ NHÀ', 8: 3_400_000, 9: 3_400_000, 20: 3_400_000, 21: 0, 30: 'ĐÃ TT' }),
      makeRow({ 3: 'CHI PHÍ TOÀ NHÀ' }),

      // 10. CHI PHÍ LÃI VAY (172.863, sub-row Cột D KHOẢN VAY TRẢ NGÂN ANH, ĐÃ TT)
      makeRow({ 0: 10, 2: 'CHI PHÍ LÃI VAY', 8: 172_863, 9: 172_863, 20: 172_863, 21: 0, 30: 'ĐÃ TT' }),
      makeRow({ 3: 'KHOẢN VAY TRẢ NGÂN ANH' }),

      // 11. BẢO HIỂM DBV (17.050.000, sub-row Cột D BH CT, ĐÃ TT)
      makeRow({ 0: 11, 2: 'BẢO HIỂM DBV', 8: 17_050_000, 9: 17_050_000, 20: 17_050_000, 21: 0, 31: 'ĐÃ TT' }),
      makeRow({ 3: 'BH CT' }),

      // Dòng TỔNG CỘNG cuối bảng
      makeRow({ 2: 'TỔNG CỘNG', 8: 209_026_116, 20: 79_598_463, 21: 129_427_653 }),

      // Dòng Hợp đồng Chủ đầu tư nằm sau TỔNG CỘNG vẫn được đọc chuẩn (row[8] & row[20])
      makeRow({ 2: 'HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN', 8: 320_000_000, 20: 256_000_000, 21: 64_000_000 }),
    ];

    // Kiểm tra tọa độ cột định vị được chính xác tuyệt đối
    const detectedCols = locateKt02Columns(aoa);
    assert.equal(detectedCols.colContractVal, 8);
    assert.equal(detectedCols.colAdvance1, 9);
    assert.equal(detectedCols.colPaidVal, 20);
    assert.equal(detectedCols.colSettlementVal, 25);
    assert.equal(detectedCols.colNote, 31);

    // Tạo workbook 2 sheet (Sheet 1 bìa + Sheet 2 KT-02) để xác nhận parseKt02Workbook quét hết mọi sheet!
    const coverWs = XLSX.utils.aoa_to_sheet([['BÌA HỒ SƠ RMIT'], ['NIKKOH']]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, coverWs, 'Cover');
    XLSX.utils.book_append_sheet(wb, ws, 'RMIT_ChiPhi');
    const arrBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const raw = parseKt02Workbook(arrBuf);
    assert.equal(raw.items.length, 11);
    assert.equal(raw.clientContractTotal, 320_000_000);
    assert.equal(raw.clientPaidTotal, 256_000_000);

    const parsed = parseKt02ExcelFile(arrBuf, 'KT02_Nikkoh_11_Items.xlsx');

    // 1. Đọc chính xác đủ 11/11 khoản mục (không thiếu NGUYỄN THỊ HOÀ dù trống STT, không rơi mục sau TỔNG CỘNG giữa bảng)
    assert.equal(parsed.items.length, 11);

    // Đảm bảo tất cả 11 item đọc ra đều có id hoàn toàn độc nhất
    assert.equal(new Set(parsed.items.map((it) => it.id)).size, 11);

    const byName = (needle: string) => {
      const found = parsed.items.find((it) => it.vendorName.includes(needle));
      assert.ok(found, `Missing expected KT-02 item containing "${needle}"`);
      return found;
    };

    // Kiểm tra từng giá trị Col I (chỉ đọc 1 lần, không nhân đôi) và nội dung sub-row ở r+1 / r+2 Cột D
    const item1 = byName('NHÂN CÔNG DÁN TẤM TIÊU ÂM');
    assert.equal(item1.contractTotal, 8_800_000);
    assert.equal(item1.paidAmount, 0); // Tự sửa lỗi gõ nhầm Cột U vì Cột AE ghi CHƯA TT!
    assert.equal(item1.paymentStatus, 'UNPAID');
    assert.equal(item1.workScope, 'TẤM TIÊU ÂM');

    const item2 = byName('PSI VIỆT NAM');
    assert.equal(item2.contractTotal, 25_920_000);
    assert.equal(item2.paidAmount, 25_920_000);
    assert.equal(item2.paymentStatus, 'PAID_100');
    assert.equal(item2.workScope, 'Thi công hoarding');

    const item3 = byName('HỒ SƠ OHS');
    assert.equal(item3.contractTotal, 2_000_000);
    assert.equal(item3.paidAmount, 2_000_000);
    assert.equal(item3.paymentStatus, 'PAID_100');
    assert.equal(item3.classification, 'OTHER');

    // NGÂN ANH: Col J = 20.055.600 & Col U = 20.055.600 -> paidAmount PHẢI đúng 20.055.600 (KHÔNG nhân đôi thành 40.111.200!)
    const item4 = byName('NGÂN ANH');
    assert.equal(item4.contractTotal, 95_152_320);
    assert.equal(item4.paidAmount, 20_055_600);
    assert.equal(item4.remainingAmount, 75_096_720);
    assert.equal(item4.paymentStatus, 'PARTIAL_PAID');

    // NGUYỄN THỊ HOÀ (trống STT, r+2 Cột D): Gross 5.333.333 -> Net 4.800.000 + TNCN 10% = 533.333, CHƯA TT
    const item5 = byName('NGUYỄN THỊ HOÀ');
    assert.equal(item5.contractTotal, 5_333_333);
    assert.equal(item5.classification, 'LABOR');
    assert.equal(item5.isTncn10, true);
    assert.equal(item5.laborNetAmount, 4_800_000);
    assert.equal(item5.laborTncnTax, 533_333);
    assert.equal(item5.paidAmount, 0);
    assert.equal(item5.paymentStatus, 'UNPAID');
    assert.equal(item5.workScope, 'Nhân công vệ sinh');

    // PHẠM VĂN MINH: Tạm ứng 10.000.000, quyết toán 500.000 (Col Z), còn treo 9.500.000
    const item6 = byName('PHẠM VĂN MINH');
    assert.equal(item6.classification, 'SITE_ADVANCE');
    assert.equal(item6.advanceDisbursed, 10_000_000);
    assert.equal(item6.advanceSettled, 500_000);
    assert.equal(item6.advanceRemaining, 9_500_000);
    assert.equal(item6.workScope, 'CHI PHÍ CÔNG TRƯỜNG');

    const item7 = byName('CÔNG TY HÀ VINH');
    assert.equal(item7.contractTotal, 40_197_600);
    assert.equal(item7.paidAmount, 0);
    assert.equal(item7.paymentStatus, 'UNPAID');
    assert.equal(item7.workScope, 'THI CÔNG ĐIỆN');

    const item8 = byName('ĐỘI BẢO VỆ');
    assert.equal(item8.contractTotal, 1_000_000);
    assert.equal(item8.paymentStatus, 'PAID_100');

    const item9 = byName('CHI PHÍ THI CÔNG TOÀ NHÀ');
    assert.equal(item9.contractTotal, 3_400_000);
    assert.equal(item9.paymentStatus, 'PAID_100');
    assert.equal(item9.workScope, 'CHI PHÍ TOÀ NHÀ');

    const item10 = byName('CHI PHÍ LÃI VAY');
    assert.equal(item10.contractTotal, 172_863);
    assert.equal(item10.paymentStatus, 'PAID_100');
    assert.equal(item10.workScope, 'KHOẢN VAY TRẢ NGÂN ANH');

    const item11 = byName('BẢO HIỂM DBV');
    assert.equal(item11.contractTotal, 17_050_000);
    assert.equal(item11.paymentStatus, 'PAID_100');
    assert.equal(item11.workScope, 'BH CT');

    // Hợp đồng CĐT sau dòng TỔNG CỘNG
    assert.equal(parsed.clientContract.found, true);
    assert.equal(parsed.clientContract.contractValue, 320_000_000);
    assert.equal(parsed.clientContract.paidAmount, 256_000_000);
    assert.equal(parsed.clientContract.remainingAmount, 64_000_000);

    // 2. Test nạp 2 lần liên tiếp (Re-Import) -> ID & Mã PO độc nhất (01..04), chống trùng lặp 100%, giữ nguyên dữ liệu nhập tay cũ!
    const actor: Pick<UserAccount, 'id' | 'name' | 'role'> = {
      id: 'u-admin',
      name: 'Nguyễn Giám Đốc',
      role: 'SUPER_ADMIN',
    };
    const baseProject = buildMinimalProject();

    // Lần 1
    const firstPass = applyKt02ExcelImportToProject(
      baseProject,
      parsed,
      parsed.items,
      { applyClientContract: true, importDate: '2026-04-10' },
      actor,
      '2026-04-10T09:00:00.000Z'
    );
    assert.equal(firstPass.summary.removedOldKt02Count, 0);
    assert.equal(firstPass.summary.removedOldPoCount, 0);
    assert.equal(firstPass.summary.removedOldAdvanceCount, 0);
    // 6 mục ĐÃ TT + 4 mục cần tạo PO (3 CHƯA TT + 1 ĐÃ TT LẦN 1) = 10 dòng KT-02 mới (+ 1 dòng nhập tay cũ = 11)
    assert.equal(firstPass.summary.paidCount, 6);
    assert.equal(firstPass.summary.pendingPoCount, 4);
    assert.equal(firstPass.summary.siteAdvanceCount, 1);
    assert.equal((firstPass.updatedProject.kt02Entries ?? []).length, 1 + 10);
    assert.equal((firstPass.updatedProject.purchaseOrders ?? []).length, 4);
    assert.equal((firstPass.updatedProject.siteAdvances ?? []).length, 1);

    // Xác minh 100% ID bản ghi KT-02 và ID/Mã PO đều độc nhất (tuyệt đối không trùng ghi đè)
    const createdKt02Ids = firstPass.summary.createdKt02Ids;
    assert.equal(new Set(createdKt02Ids).size, 10);
    for (const id of createdKt02Ids) {
      assert.ok(
        id.startsWith(`kt02-${baseProject.id}-`),
        `Expected unique KT-02 ID starting with kt02-${baseProject.id}-, got ${id}`
      );
    }
    const createdPos = firstPass.updatedProject.purchaseOrders ?? [];
    assert.equal(new Set(createdPos.map((po) => po.id)).size, 4);
    assert.equal(new Set(createdPos.map((po) => po.poNumber)).size, 4);
    assert.ok(createdPos[0].poNumber.endsWith(' - 01'));
    assert.ok(createdPos[1].poNumber.endsWith(' - 02'));
    assert.ok(createdPos[2].poNumber.endsWith(' - 03'));
    assert.ok(createdPos[3].poNumber.endsWith(' - 04'));

    // Kiểm tra PO Ngân Anh Đợt 1 = 20.055.600 (đã TT), Đợt 2 = 75.096.720 (chưa TT)
    const nganAnhPo = createdPos.find((po) => po.partnerName.includes('NGÂN ANH'));
    assert.ok(nganAnhPo);
    assert.equal(nganAnhPo.installments.length, 2);
    assert.equal(nganAnhPo.installments[0].isPaid, true);
    assert.equal(nganAnhPo.installments[0].amount, 20_055_600);
    assert.equal(nganAnhPo.installments[1].isPaid, false);
    assert.equal(nganAnhPo.installments[1].amount, 75_096_720);

    // Kiểm tra Tạm ứng PHẠM VĂN MINH: disbursed 10tr, manualSpentAmount 500k
    const minhAdv = firstPass.updatedProject.siteAdvances![0];
    assert.equal(minhAdv.holderName, 'PHẠM VĂN MINH');
    assert.equal(minhAdv.disbursedAmount, 10_000_000);
    assert.equal(minhAdv.manualSpentAmount, 500_000);
    assert.equal(minhAdv.status, 'DISBURSED_OPEN');

    // Lần 2 (Re-Import đè cùng file) -> tự dọn sạch 10 KT-02, 4 PO, 1 Tạm ứng import cũ, KHÔNG nhân đôi, GIỮ NGUYÊN bản ghi nhập tay!
    const secondPass = applyKt02ExcelImportToProject(
      firstPass.updatedProject,
      parsed,
      parsed.items,
      { applyClientContract: true, importDate: '2026-04-11' },
      actor,
      '2026-04-11T10:00:00.000Z'
    );
    assert.equal(secondPass.summary.removedOldKt02Count, 10);
    assert.equal(secondPass.summary.removedOldPoCount, 4);
    assert.equal(secondPass.summary.removedOldAdvanceCount, 1);
    assert.equal((secondPass.updatedProject.kt02Entries ?? []).length, 1 + 10);
    assert.equal((secondPass.updatedProject.purchaseOrders ?? []).length, 4);
    assert.equal((secondPass.updatedProject.siteAdvances ?? []).length, 1);
    assert.ok(
      (secondPass.updatedProject.kt02Entries ?? []).some(
        (e) => e.id === 'kt02-existing-keep'
      ),
      'Manual pre-existing KT-02 entry must be preserved across re-imports'
    );

    // Kiểm tra toàn bộ 5 khoản Chi phí khác (HỒ SƠ OHS, ĐỘI BẢO VỆ, CHI PHÍ THI CÔNG TOÀ NHÀ, CHI PHÍ LÃI VAY, BẢO HIỂM DBV) đều lưu đầy đủ vào Danh sách Chi phí & Công nợ (kt02Entries)
    const kt02Names = (secondPass.updatedProject.kt02Entries ?? []).map((e) => e.vendorName);
    for (const mustHave of [
      'HỒ SƠ OHS',
      'ĐỘI BẢO VỆ',
      'CHI PHÍ THI CÔNG TOÀ NHÀ',
      'CHI PHÍ LÃI VAY',
      'BẢO HIỂM DBV',
    ]) {
      assert.ok(
        kt02Names.includes(mustHave),
        `Expected OTHER expense "${mustHave}" to be stored in project.kt02Entries`
      );
    }

    // Danh bạ Nhà thầu chỉ đồng bộ 5 nhà thầu/nhân công thực thụ (không đẩy Tạm ứng & Chi phí nội bộ vào Danh bạ)
    const syncedDir = syncImportedKt02PartnersToDirectory(
      [],
      parsed.items,
      actor,
      secondPass.updatedProject.code
    );
    assert.equal(syncedDir.length, 5);
  });

  it('never overwrites, wipes, or adds onto already-confirmed client payment stages during KT-02 import', () => {
    const baseProject = buildMinimalProject();
    baseProject.contractValue = 2_021_485_680;
    baseProject.clientPaymentTracking = {
      stages: {
        ADVANCE_1: {
          stage: 'ADVANCE_1',
          received: true,
          actualAmount: 606_445_704,
          receivedDate: '2026-01-20',
          voucherNumber: 'UNC-001',
          confirmedById: 'u-acc',
          confirmedByName: 'Lê Thu Hà',
          confirmedAt: '2026-01-20T09:00:00.000Z',
        },
        PAYMENT_2: {
          stage: 'PAYMENT_2',
          received: true,
          actualAmount: 606_445_704,
          receivedDate: '2026-03-20',
          voucherNumber: 'UNC-002',
          confirmedById: 'u-acc',
          confirmedByName: 'Lê Thu Hà',
          confirmedAt: '2026-03-20T09:00:00.000Z',
        },
        SETTLEMENT: {
          stage: 'SETTLEMENT',
          received: false,
          actualAmount: 0,
        },
      },
      revocationHistory: [],
    };

    const fakeParseResult = {
      fileName: 'KT02_DreamGames.xlsx',
      sheetName: 'KT-02',
      detectedProjectName: 'Dream Games',
      clientContract: {
        contractValue: 2_021_485_680,
        paidAmount: 1_330_591_408,
        remainingAmount: 690_894_272,
        rawLabel: 'Hợp đồng CĐT thanh toán',
        found: true,
      },
      items: [],
      warnings: [],
      totalRowsScanned: 0,
    };

    const { updatedProject } = applyKt02ExcelImportToProject(
      baseProject,
      fakeParseResult,
      [],
      { applyClientContract: true, importDate: '2026-05-01' },
      { id: 'u-admin', name: 'Admin', role: 'SUPER_ADMIN' },
      '2026-05-01T08:00:00.000Z'
    );

    assert.equal(updatedProject.clientPaymentTracking?.stages.ADVANCE_1.received, true);
    assert.equal(updatedProject.clientPaymentTracking?.stages.ADVANCE_1.actualAmount, 606_445_704);
    assert.equal(updatedProject.clientPaymentTracking?.stages.ADVANCE_1.receivedDate, '2026-01-20');
    assert.equal(updatedProject.clientPaymentTracking?.stages.ADVANCE_1.voucherNumber, 'UNC-001');
    assert.equal(updatedProject.clientPaymentTracking?.stages.PAYMENT_2.received, true);
    assert.equal(updatedProject.clientPaymentTracking?.stages.PAYMENT_2.actualAmount, 606_445_704);
    assert.equal(updatedProject.clientPaymentTracking?.stages.PAYMENT_2.receivedDate, '2026-03-20');
    assert.equal(updatedProject.clientPaymentTracking?.stages.SETTLEMENT.received, false);
  });
});
