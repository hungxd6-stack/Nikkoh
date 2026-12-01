import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  parseStrictScheduleDate,
  parseScheduleMatrix,
  parseCsvSchedule,
  parseScheduleFile,
} from './scheduleParser';

test('parseStrictScheduleDate handles Excel serial numbers and rejects small numeric durations', () => {
  // Excel serial date for 2026-10-08 (1900 epoch with Excel leap-year bug)
  // 2026-10-08 is serial 46303
  const parsedSerial = parseStrictScheduleDate(46303, 2026);
  assert.ok(parsedSerial);
  assert.equal(parsedSerial.date, '2026-10-08');
  assert.equal(parsedSerial.hasExplicitYear, true);

  // Small integers like task durations (5, 10, 30 days) must NOT be treated as dates
  assert.equal(parseStrictScheduleDate(5, 2026), null);
  assert.equal(parseStrictScheduleDate(10, 2026), null);
  assert.equal(parseStrictScheduleDate(30, 2026), null);
});

test('parseStrictScheduleDate attaches projectYear to short month strings like 3-Sep, 8-Oct, 2-Nov', () => {
  const sep = parseStrictScheduleDate('3-Sep', 2026);
  assert.deepEqual(sep, { date: '2026-09-03', hasExplicitYear: false });

  const oct = parseStrictScheduleDate('8-Oct', 2026);
  assert.deepEqual(oct, { date: '2026-10-08', hasExplicitYear: false });

  const nov = parseStrictScheduleDate('2-Nov', 2026);
  assert.deepEqual(nov, { date: '2026-11-02', hasExplicitYear: false });

  const monFirst = parseStrictScheduleDate('Sep 15', 2026);
  assert.deepEqual(monFirst, { date: '2026-09-15', hasExplicitYear: false });

  const dmy = parseStrictScheduleDate('15/10/2026', 2026);
  assert.deepEqual(dmy, { date: '2026-10-15', hasExplicitYear: true });

  // Empty, dash, or N/A never get default dates
  assert.equal(parseStrictScheduleDate('', 2026), null);
  assert.equal(parseStrictScheduleDate('-', 2026), null);
  assert.equal(parseStrictScheduleDate('N/A', 2026), null);
  assert.equal(parseStrictScheduleDate('TBD', 2026), null);
});

test('parseScheduleMatrix strictly filters metadata, header, holiday, and dateless Roman numeral rows', () => {
  const matrix: unknown[][] = [
    ['NIKKOH CONSTRUCTION & TRADING JSC', '', '', '', '', '', '', ''],
    ['Project: Showroom Nội thất Cao cấp Nikkoh', '', '', '', '', '', '', ''],
    ['Person in Charge: Lê Hoàng Nam', '', '', '', '', '', '', ''],
    ['MASTER SCHEDULE', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['NO', 'Description', 'Days', 'Start', 'End', 'Planned', 'Actual', 'PIC'],
    ['', 'ID WORK', '', '', '', '', '', ''],
    ['I', 'PHẦN THÔ & XÂY DỰNG CƠ BẢN', '', '', '', '', '', ''],
    ['1.1', 'Phá dỡ & Che chắn mặt bằng', 5, '3-Sep', '8-Oct', 100, 90, 'Giám sát'],
    ['', 'Holiday - Nghỉ lễ Quốc khánh', 2, '2-Sep', '3-Sep', 0, 0, ''],
    ['', 'NIKKOH Internal Sign-off', '', '10-Sep', '11-Sep', 0, 0, ''],
    ['II', 'HẠNG MỤC HOÀN THIỆN NỘI THẤT', '', '10-Oct', '', 0, 0, ''],
    ['2.0', 'Hạng mục thiếu ngày thực hiện', 12, '', '', 0, 0, 'PM'],
    ['NO', 'Description', 'Days', 'Start', 'End', 'Planned', 'Actual', 'PIC'],
    ['2.1', 'Thi công vách kính cường lực', 10, 46303, 46313, 60, 45, 'PM'],
    ['2.2', 'Nghiệm thu bàn giao (Start only)', '', '2-Nov', '', 0, 0, 'PM'],
    ['2.3', 'Bảo dưỡng qua giao thừa', 26, '15-Dec', '10-Jan', 20, 10, 'GS'],
  ];

  const tasks = parseScheduleMatrix(matrix, {
    projectStartDate: '2026-09-01',
    projectEndDate: '2027-01-31',
  });

  assert.equal(tasks.length, 4);

  assert.equal(tasks[0].wbs, '1.1');
  assert.equal(tasks[0].name, 'Phá dỡ & Che chắn mặt bằng');
  assert.equal(tasks[0].plannedStart, '2026-09-03');
  assert.equal(tasks[0].plannedEnd, '2026-10-08');
  assert.equal(tasks[0].plannedProgress, 100);
  assert.equal(tasks[0].actualProgress, 90);

  assert.equal(tasks[1].wbs, '2.1');
  assert.equal(tasks[1].name, 'Thi công vách kính cường lực');
  assert.equal(tasks[1].plannedStart, '2026-10-08');
  assert.equal(tasks[1].plannedEnd, '2026-10-18');

  assert.equal(tasks[2].wbs, '2.2');
  assert.equal(tasks[2].plannedStart, '2026-11-02');
  assert.equal(tasks[2].plannedEnd, '2026-11-02');

  // Year rollover from 15-Dec-2026 to 10-Jan-2027
  assert.equal(tasks[3].wbs, '2.3');
  assert.equal(tasks[3].plannedStart, '2026-12-15');
  assert.equal(tasks[3].plannedEnd, '2027-01-10');
});

test('parseCsvSchedule ignores rows above header and keeps only valid dated tasks', () => {
  const csv = [
    'NIKKOH CONSTRUCTION',
    'Project: Văn phòng Hà Nội',
    'MASTER SCHEDULE',
    'WBS,Hạng mục,Bắt đầu,Kết thúc,% Kế hoạch,% Thực tế',
    'I,PHẦN MEP,,',
    '1.1,Đi dây nguồn chính,3-Sep,8-Oct,100,80',
    '1.2,Đầu việc chưa có ngày,,',
    '1.3,Nghiệm thu cuối,2-Nov,2-Nov,0,0',
  ].join('\n');

  const tasks = parseCsvSchedule(csv, { projectStartDate: '2026-08-01' });
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].name, 'Đi dây nguồn chính');
  assert.equal(tasks[0].plannedStart, '2026-09-03');
  assert.equal(tasks[0].plannedEnd, '2026-10-08');
  assert.equal(tasks[1].name, 'Nghiệm thu cuối');
  assert.equal(tasks[1].plannedStart, '2026-11-02');
});

test('parseScheduleFile reads a real .xlsx binary workbook and filters non-task rows', async () => {
  const aoa: unknown[][] = [
    ['NIKKOH JSC'],
    ['Project: Căn hộ mẫu Starlake'],
    ['Person in Charge: Nguyễn Duy Hưng'],
    ['MASTER SCHEDULE'],
    ['NO', 'Description', 'Start', 'End', 'Planned', 'Actual'],
    ['', 'ID WORK', '', '', '', ''],
    ['I', 'PHẦN CHUẨN BỊ', '', '', '', ''],
    ['1.1', 'Lắp dựng khung xương trần', '3-Sep', '8-Oct', 80, 75],
    ['', 'Holiday', '10-Oct', '11-Oct', 0, 0],
    ['1.2', 'Sơn bả hoàn thiện', '2-Nov', '15-Nov', 50, 40],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'MasterSchedule');
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const file = new File([bytes], 'master_schedule.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const tasks = await parseScheduleFile(file, { projectStartDate: '2026-09-01' });
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].name, 'Lắp dựng khung xương trần');
  assert.equal(tasks[0].plannedStart, '2026-09-03');
  assert.equal(tasks[0].plannedEnd, '2026-10-08');
  assert.equal(tasks[1].name, 'Sơn bả hoàn thiện');
  assert.equal(tasks[1].plannedStart, '2026-11-02');
  assert.equal(tasks[1].plannedEnd, '2026-11-15');
});

test('parseScheduleMatrix filters Vietnamese header rows, A/B/C/I/II group headings, 2-row merged headers, and dateless rows', () => {
  const matrix: unknown[][] = [
    ['BẢNG TIẾN ĐỘ TỔNG THỂ THI CÔNG NỘI THẤT', '', '', '', ''],
    ['STT', 'Nội dung công việc', 'Thời gian thực hiện', '', 'Ghi chú'],
    ['', '', 'Ngày bắt đầu', 'Ngày kết thúc', ''],
    ['STT', 'Nội dung công việc', 'Ngày bắt đầu', 'Ngày kết thúc', 'Ghi chú'],
    ['A', 'PHẦN CHUNG', '', '', ''],
    ['A', 'PHẦN CHUNG', '01/11/2026', '15/11/2026', 'Tổng nhóm A'],
    ['1.1', 'Khảo sát & Nhận bàn giao mặt bằng', '01.11.2026', '03.11.2026', ''],
    ['B', 'TIẾN ĐỘ TRÌNH MẪU', '', '', ''],
    ['2.1', 'Trình mẫu đá Marble & Gỗ An Cường', '05/11/2026', '12/11/2026', ''],
    ['C', 'TIẾN ĐỘ THI CÔNG', '', '', ''],
    ['I', 'PHẦN XÂY DỰNG CƠ BẢN', '', '', ''],
    ['II', 'PHẦN HOÀN THIỆN', '15/11/2026', '', ''],
    ['3.1', 'Hạng mục chưa chốt lịch', '', '', 'Không tự điền ngày mặc định'],
    ['3.2', 'Thi công lắp đặt hệ tủ nội thất', '05/12/2026', '20/12/2026', ''],
  ];

  const tasks = parseScheduleMatrix(matrix, {
    projectStartDate: '2026-11-01',
    projectEndDate: '2026-12-31',
  });

  assert.equal(tasks.length, 3);
  assert.deepEqual(
    tasks.map((t) => [t.wbs, t.name, t.plannedStart, t.plannedEnd]),
    [
      ['1.1', 'Khảo sát & Nhận bàn giao mặt bằng', '2026-11-01', '2026-11-03'],
      ['2.1', 'Trình mẫu đá Marble & Gỗ An Cường', '2026-11-05', '2026-11-12'],
      ['3.2', 'Thi công lắp đặt hệ tủ nội thất', '2026-12-05', '2026-12-20'],
    ]
  );
});

test('parseScheduleMatrix strictly skips blank/symbol names and invalid non-empty date cells without assigning default dates', () => {
  const matrix: unknown[][] = [
    ['WBS', 'Tên công việc', 'Start', 'End', '% Thực tế'],
    ['1', '', '2026-12-01', '2026-12-10', 0],
    ['2', '---', '2026-12-01', '2026-12-10', 0],
    ['3', 'Đầu việc lỗi ngày Start', 'TBD', '2026-12-15', 0],
    ['4', 'Đầu việc lỗi ngày End', '2026-12-05', '#REF!', 0],
    ['5', 'Đầu việc không có ngày', '', '', 0],
    ['6', 'Thi công hợp lệ duy nhất', '2026-12-02', '2026-12-12', 40],
  ];

  const tasks = parseScheduleMatrix(matrix, {
    projectStartDate: '2026-11-01',
    projectEndDate: '2026-11-15',
  });

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].name, 'Thi công hợp lệ duy nhất');
  assert.equal(tasks[0].plannedStart, '2026-12-02');
  assert.equal(tasks[0].plannedEnd, '2026-12-12');
});


