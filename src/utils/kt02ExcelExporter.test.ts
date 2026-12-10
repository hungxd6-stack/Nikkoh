import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx-js-style';
import type { Project } from '../types/nikkoh';
import {
  buildKt02ExportFileName,
  buildKt02Workbook,
} from './kt02ExcelExporter';

function makeSampleProject(): Project {
  return {
    id: 'prj-kt02-test',
    code: 'NK-2026-888',
    name: 'Văn phòng Acecook Hưng Yên',
    client: 'Công ty Cổ phần Acecook Việt Nam',
    location: 'Hưng Yên',
    contractValue: 2_000_000_000,
    actualContractValue: 2_000_000_000,
    initialBudget: {
      subcontractor: 1_000_000_000,
      labor: 250_000_000,
      material: 150_000_000,
      other: 100_000_000,
    },
    startDate: '2026-01-10',
    endDate: '2026-04-30',
    status: 'Đang thi công',
    isSmallProject: false,
    leadPmId: 'u-pm',
    directorId: 'u-dir',
    teamMemberIds: ['u-pm', 'u-sup'],
    warrantyDurationMonths: 12,
    warrantyRetentionPercent: 5,
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 40,
      settlementPercent: 25,
      warrantyMode: 'CASH_RETENTION',
    },
    clientPaymentTracking: {
      stages: {
        ADVANCE_1: {
          received: true,
          actualAmount: 600_000_000,
          receivedDate: '2026-01-15',
          voucherNumber: 'BC-01',
        },
        PAYMENT_2: {
          received: true,
          actualAmount: 800_000_000,
          receivedDate: '2026-03-01',
          voucherNumber: 'BC-02',
        },
        SETTLEMENT: {
          received: false,
          actualAmount: 0,
        },
      },
    },
    contractors: [],
    purchaseOrders: [
      {
        id: 'po-1',
        poNumber: 'PO-NK-001',
        projectId: 'prj-kt02-test',
        partnerType: 'SUBCONTRACTOR',
        partnerName: 'Công ty TNHH Nội thất Minh Anh',
        workScope: 'Thi công vách kính và cửa nhôm Xingfa tầng 2',
        preTaxAmount: 400_000_000,
        vatPercent: 10,
        tncnPercent: 0,
        linkedKt02EntryId: 'kt-1',
        status: 'APPROVED',
        createdById: 'u-pur',
        createdByName: 'Purchasing',
        createdAt: '2026-01-12',
      } as unknown as NonNullable<Project['purchaseOrders']>[number],
    ],
    paymentRequests: [
      {
        id: 'pr-1',
        requestNumber: 'DNTT-001',
        projectId: 'prj-kt02-test',
        poId: 'po-1',
        partnerName: 'Công ty TNHH Nội thất Minh Anh',
        requestedAmount: 200_000_000,
        actualPaymentAmount: 200_000_000,
        status: 'PAID',
        paidDate: '2026-01-20',
        createdAt: '2026-01-18',
      } as unknown as NonNullable<Project['paymentRequests']>[number],
      {
        id: 'pr-2',
        requestNumber: 'DNTT-002',
        projectId: 'prj-kt02-test',
        poId: 'po-1',
        partnerName: 'Công ty TNHH Nội thất Minh Anh',
        requestedAmount: 218_000_000,
        actualPaymentAmount: 218_000_000,
        status: 'PAID',
        paidDate: '2026-03-10',
        createdAt: '2026-03-08',
      } as unknown as NonNullable<Project['paymentRequests']>[number],
    ],
    kt02Entries: [
      {
        id: 'kt-1',
        category: 'Nhà thầu phụ',
        vendorName: 'Công ty TNHH Nội thất Minh Anh',
        workScope: 'Thi công vách kính và cửa nhôm Xingfa tầng 2',
        preTaxAmount: 400_000_000,
        variationAmount: 0,
        vatPercent: 10,
        tncnPercent: 0,
        hasAdvance: true,
        advancePercent: 50,
        requestedAdvanceAmount: 200_000_000,
        installments: [
          { id: 'i-1', label: 'Tạm ứng Lần 1', amount: 200_000_000, date: '2026-01-20', approved: true },
          { id: 'i-2', label: 'Thanh toán Lần 2', amount: 218_000_000, date: '2026-03-10', approved: true },
        ],
        isSettled: true,
        settledAmount: 440_000_000,
        hasWarrantyRetention: true,
        warrantyPercent: 5,
        status: 'Đã quyết toán',
        note: '',
        purchaseOrderId: 'po-1',
        createdById: 'u-acc',
        createdByName: 'Kế toán',
        createdAt: '2026-01-12',
        updatedAt: '2026-03-10',
      },
      {
        id: 'kt-2',
        category: 'Tổ thợ - Nhân công',
        vendorName: 'Tổ thợ sơn bả Nguyễn Văn Nam',
        workScope: 'Nhân công sơn bả tường và trần thạch cao',
        preTaxAmount: 90_000_000,
        variationAmount: 0,
        vatPercent: 0,
        tncnPercent: 10,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [],
        isSettled: false,
        settledAmount: 0,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        status: 'Chờ Purchasing lập PO',
        note: '',
        createdById: 'u-acc',
        createdByName: 'Kế toán',
        createdAt: '2026-02-01',
        updatedAt: '2026-02-01',
      },
      {
        id: 'kt-deleted',
        category: 'Nhà thầu phụ',
        vendorName: 'Nhà thầu ĐÃ XÓA LƯU VẾT',
        workScope: 'Không được xuất ra file KT-02',
        preTaxAmount: 500_000_000,
        variationAmount: 0,
        vatPercent: 10,
        tncnPercent: 0,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [],
        isSettled: false,
        settledAmount: 0,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        status: 'Chờ Purchasing lập PO',
        note: '',
        recordState: 'DELETED',
        createdById: 'u-acc',
        createdByName: 'Kế toán',
        createdAt: '2026-01-05',
        updatedAt: '2026-01-06',
      },
    ],
    siteAdvances: [
      {
        id: 'adv-1',
        code: 'TU-01',
        projectId: 'prj-kt02-test',
        description: 'Tạm ứng mua vật tư phụ & vận chuyển công trường',
        requestedAmount: 15_000_000,
        neededDate: '2026-02-05',
        status: 'DISBURSED_OPEN',
        createdById: 'u-sup',
        createdByName: 'Lê Văn Giám Sát',
        createdByRole: 'SITE_SUPERVISOR',
        createdAt: '2026-02-01',
        updatedAt: '2026-02-05',
        disbursedAmount: 15_000_000,
        disbursedDate: '2026-02-05',
      },
    ],
    expenses: [
      {
        id: 'exp-1',
        category: 'Chi phí khác',
        description: 'Phí gửi xe và tiếp khách kiểm tra hiện trường',
        preTaxAmount: 5_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'PM Hùng',
        enteredByRole: 'PM',
        attachmentName: 'bill.jpg',
        date: '2026-02-20',
      },
      {
        id: 'exp-deleted',
        category: 'Chi phí khác',
        description: 'Khoản chi đã xóa không được xuất',
        preTaxAmount: 99_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'PM Hùng',
        enteredByRole: 'PM',
        attachmentName: '',
        date: '2026-02-21',
        recordState: 'DELETED',
      },
    ],
    contractVariations: [],
    materials: [],
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
  } as unknown as Project;
}

test('buildKt02ExportFileName follows Form_KT-02_CONG_NO_NHA_THAU_[Ma_Du_An].xlsx', () => {
  assert.equal(
    buildKt02ExportFileName('NK-2026-888'),
    'Form_KT-02_CONG_NO_NHA_THAU_NK-2026-888.xlsx'
  );
  assert.equal(
    buildKt02ExportFileName('NK/2026 01'),
    'Form_KT-02_CONG_NO_NHA_THAU_NK_2026_01.xlsx'
  );
});

test('buildKt02Workbook produces exact Nikkoh A..AF FORM KT-02 layout, -1..-22 header numbers, and live Excel formulas', () => {
  const project = makeSampleProject();
  const res = buildKt02Workbook(project);
  const ws = res.worksheet;

  // 1. Header rows 1-3
  assert.equal(ws['A1'].v, 'NIKKOH CONSTRUCTION AND TRADING JSC');
  assert.equal(ws['Z1'].v, 'FORM KT - 02');
  assert.equal(ws['A2'].v, 'CÔNG NỢ CÁC NHÀ THẦU - DỰ ÁN VĂN PHÒNG ACECOOK HƯNG YÊN');
  assert.equal(ws['A3'].v, '* Các giá trị trong bảng đã bao gồm thuế VAT');

  // Row 4 headers & Row 5 numbering (-1 .. -22)
  assert.equal(ws['A4'].v, 'SỐ TT');
  assert.equal(ws['A5'].v, '-1');
  assert.equal(ws['C4'].v, 'NHÀ THẦU / Nội dung công việc');
  assert.equal(ws['C5'].v, '-2');
  assert.equal(ws['I4'].v, 'GIÁ TRỊ THEO HĐ / BG / PO');
  assert.equal(ws['I5'].v, '-3');
  assert.equal(ws['J4'].v, 'TẠM ỨNG (LẦN 1)');
  assert.equal(ws['J5'].v, '-4');
  assert.equal(ws['K4'].v, '%');
  assert.equal(ws['K5'].v, '-5');
  assert.equal(ws['L4'].v, 'THANH TOÁN (LẦN 2)');
  assert.equal(ws['L5'].v, '-6');
  assert.equal(ws['M5'].v, '-7');
  assert.equal(ws['N4'].v, 'THANH TOÁN (LẦN 3)');
  assert.equal(ws['N5'].v, '-8');
  assert.equal(ws['O5'].v, '-9');
  assert.equal(ws['P4'].v, 'THANH TOÁN (LẦN 4)');
  assert.equal(ws['P5'].v, '-10');
  assert.equal(ws['Q5'].v, '-11');
  assert.equal(ws['R4'].v, 'THANH TOÁN (LẦN 5)');
  assert.equal(ws['R5'].v, '-12');
  assert.equal(ws['S5'].v, '-13');
  assert.equal(ws['U4'].v, 'ĐÃ THANH TOÁN');
  assert.equal(ws['U5'].v, '-14');
  assert.equal(ws['V5'].v, '-15');
  assert.equal(ws['W4'].v, 'GIÁ TRỊ HĐ CÒN LẠI (cả GT bảo hành)');
  assert.equal(ws['W5'].v, '-16');
  assert.equal(ws['X5'].v, '-17');
  assert.equal(ws['Z4'].v, 'GIÁ TRỊ QUYẾT TOÁN');
  assert.equal(ws['Z5'].v, '-18');
  assert.equal(ws['AA4'].v, 'GIÁ TRỊ CÒN LẠI (đã trừ GT bảo hành)');
  assert.equal(ws['AA5'].v, '-19');
  assert.equal(ws['AB5'].v, '-20');
  assert.equal(ws['AD4'].v, 'GIÁ TRỊ BẢO HÀNH 5%');
  assert.equal(ws['AD5'].v, '-21');
  assert.equal(ws['AF4'].v, 'GHI CHÚ');
  assert.equal(ws['AF5'].v, '-22');

  // Verify C4:H4 and C5:H5 merges
  const merges = ws['!merges'] ?? [];
  assert.ok(merges.some((m) => m.s.r === 3 && m.s.c === 2 && m.e.r === 3 && m.e.c === 7));
  assert.ok(merges.some((m) => m.s.r === 4 && m.s.c === 2 && m.e.r === 4 && m.e.c === 7));

  // 2. Active items only (4 active items, deleted skipped)
  assert.equal(res.items.length, 4);
  assert.ok(!res.items.some((i) => i.vendorName.includes('ĐÃ XÓA')));

  // Item 1 (Row 6 main, Row 7 sub-row D7)
  assert.equal(ws['A6'].v, 1);
  assert.equal(ws['C6'].v, 'Công ty TNHH Nội thất Minh Anh');
  assert.equal(ws['C6'].s?.font?.bold, true);
  assert.equal(ws['D7'].v, 'Thi công vách kính và cửa nhôm Xingfa tầng 2');
  assert.equal(ws['D7'].s?.font?.italic, true);

  assert.equal(ws['I6'].v, 440_000_000);
  assert.equal(ws['J6'].v, 200_000_000);
  assert.equal(ws['K6'].f, 'IF(I6>0,J6/I6,0)');
  assert.equal(ws['L6'].v, 218_000_000);
  assert.equal(ws['M6'].f, 'IF(I6>0,L6/I6,0)');
  assert.equal(ws['O6'].f, 'IF(I6>0,N6/I6,0)');
  assert.equal(ws['Q6'].f, 'IF(I6>0,P6/I6,0)');
  assert.equal(ws['S6'].f, 'IF(I6>0,R6/I6,0)');
  assert.equal(ws['U6'].f, 'SUM(J6,L6,N6,P6,R6)');
  assert.equal(ws['U6'].v, 418_000_000);
  assert.equal(ws['V6'].f, 'IF(I6>0,U6/I6,0)');
  assert.equal(ws['W6'].f, 'I6-U6');
  assert.equal(ws['W6'].v, 22_000_000);
  assert.equal(ws['X6'].f, 'IF(I6>0,W6/I6,0)');
  assert.equal(ws['Z6'].v, 440_000_000);
  assert.equal(ws['AD6'].f, 'ROUND(Z6*0.05,0)');
  assert.equal(ws['AD6'].v, 22_000_000);
  assert.equal(ws['AA6'].f, 'Z6-U6-AD6');
  assert.equal(ws['AA6'].v, 0);
  assert.equal(ws['AB6'].f, 'IF(Z6>0,AA6/Z6,0)');
  assert.equal(ws['AF6'].v, 'ĐÃ TT · BAO GỒM VAT');

  // Item 2 (Row 8 main, Row 9 sub-row D9): Unsettled labor team defaults Z8 = I8, AD8 = 0 (no warranty)
  assert.equal(ws['A8'].v, 2);
  assert.equal(ws['C8'].v, 'Tổ thợ sơn bả Nguyễn Văn Nam');
  assert.equal(ws['D9'].v, 'Nhân công sơn bả tường và trần thạch cao');
  assert.equal(ws['I8'].v, 99_000_000);
  assert.equal(ws['Z8'].v, 99_000_000);
  assert.equal(ws['AD8'].v, 0);
  assert.equal(ws['AD8'].f, undefined);
  assert.equal(ws['AA8'].f, 'Z8-U8-AD8');
  assert.equal(ws['AF8'].v, 'CHƯA TT · BAO GỒM THUẾ TNCN 10%');

  // Item 3 (Row 10): Site advance
  assert.equal(ws['A10'].v, 3);
  assert.ok(String(ws['C10'].v).includes('Tạm ứng công trường'));
  assert.equal(ws['J10'].v, 15_000_000);
  assert.equal(ws['AF10'].v, 'CHƯA HOÀN ỨNG');

  // Item 4 (Row 12): Approved internal expense
  assert.equal(ws['A12'].v, 4);
  assert.equal(ws['J12'].v, 5_000_000);
  assert.equal(ws['AF12'].v, 'ĐÃ TT · CHI PHÍ NỘI BỘ');

  // 3. Summary Row 1: TỔNG CỘNG / TOTAL (Row 14) with real SUM formulas
  assert.equal(res.totalRowNumber, 14);
  assert.equal(ws['C14'].v, 'TỔNG CỘNG / TOTAL');
  for (const col of ['I', 'J', 'L', 'N', 'P', 'R', 'U', 'W', 'Z', 'AA', 'AD']) {
    assert.equal(ws[`${col}14`].f, `SUM(${col}6:${col}13)`, `Expected SUM formula in ${col}14`);
    assert.equal(ws[`${col}14`].z, '#,##0');
  }
  assert.equal(ws['I14'].v, 440_000_000 + 99_000_000 + 15_000_000 + 5_000_000);
  assert.equal(ws['U14'].v, 418_000_000 + 15_000_000 + 5_000_000);
  assert.equal(ws['V14'].f, 'IF(I14>0,U14/I14,0)');
  assert.equal(ws['AB14'].f, 'IF(Z14>0,AA14/Z14,0)');

  // 4. Summary Row 2: HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN (Row 15) with live formulas
  assert.equal(res.clientRowNumber, 15);
  assert.ok(String(ws['C15'].v).startsWith('HỢP ĐỒNG CHỦ ĐẦU TƯ THANH TOÁN'));
  assert.equal(ws['I15'].v, 2_000_000_000);
  assert.equal(ws['J15'].v, 600_000_000);
  assert.equal(ws['L15'].v, 800_000_000);
  assert.equal(ws['U15'].f, 'SUM(J15,L15,N15,P15,R15)');
  assert.equal(ws['U15'].v, 1_400_000_000);
  assert.equal(ws['V15'].f, 'IF(I15>0,U15/I15,0)');
  assert.equal(ws['W15'].f, 'I15-U15');
  assert.equal(ws['W15'].v, 600_000_000);
  assert.equal(ws['Z15'].v, 2_000_000_000);
  assert.equal(ws['AD15'].f, 'ROUND(Z15*0.05,0)');
  assert.equal(ws['AD15'].v, 100_000_000);
  assert.equal(ws['AA15'].f, 'Z15-U15-AD15');
  assert.equal(ws['AA15'].v, 500_000_000);
  assert.equal(ws['AB15'].f, 'IF(Z15>0,AA15/Z15,0)');
  assert.equal(ws['AF15'].v, 'ĐÃ TT LẦN 2 · BAO GỒM VAT');

  // 5. Binary OOXML round-trip check verifying formulas survive serialization
  assert.equal(ws['!cols']?.length, 32);
  const binary = XLSX.write(res.workbook, { type: 'buffer', bookType: 'xlsx' });
  const parsed = XLSX.read(binary, { type: 'buffer', cellFormula: true });
  const ps = parsed.Sheets['FORM KT-02'];
  assert.equal(ps['A1'].v, 'NIKKOH CONSTRUCTION AND TRADING JSC');
  assert.equal(ps['Z1'].v, 'FORM KT - 02');
  assert.equal(ps['U6'].f, 'SUM(J6,L6,N6,P6,R6)');
  assert.equal(ps['AD6'].f, 'ROUND(Z6*0.05,0)');
  assert.equal(ps['AA6'].f, 'Z6-U6-AD6');
  assert.equal(ps['I14'].f, 'SUM(I6:I13)');
  assert.equal(ps['AA15'].f, 'Z15-U15-AD15');
});
