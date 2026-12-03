import test from 'node:test';
import assert from 'node:assert/strict';
import { DailyProgressReport, Project } from '../types/nikkoh';
import {
  buildDailyReportPdfFileName,
  chunkDailyReportPhotoGroups,
  computeManpowerTotals,
  formatDateDotVN,
  formatDateSlashVN,
  getTomorrowDateIso,
  NIKKOH_DAILY_REPORT_CONTRACTOR,
  normalizeLegacyDailyReport,
} from './dailyReportPdf';
import { normalizeLegacyProject } from './questBoard';

test('Daily Report date formatters and PDF filename match Nikkoh specification', () => {
  assert.equal(formatDateSlashVN('2019-12-21'), '21/12/2019');
  assert.equal(formatDateDotVN('2019-12-21'), '21.12.2019');
  assert.equal(getTomorrowDateIso('2019-12-31'), '2020-01-01');
  assert.equal(
    buildDailyReportPdfFileName('2019-12-21', 'NK-2026-01'),
    '21.12.2019._Daily_report_NK-2026-01.pdf'
  );
  assert.equal(
    buildDailyReportPdfFileName('2026-06-15', 'NK / 02'),
    '15.06.2026._Daily_report_NK_02.pdf'
  );
});

test('chunkDailyReportPhotoGroups strictly paginates at most 3 clusters per A4 page', () => {
  const items = [1, 2, 3, 4, 5, 6, 7];
  const pages = chunkDailyReportPhotoGroups(items, 3);
  assert.equal(pages.length, 3);
  assert.deepEqual(pages[0], [1, 2, 3]);
  assert.deepEqual(pages[1], [4, 5, 6]);
  assert.deepEqual(pages[2], [7]);
});

test('computeManpowerTotals sums TODAY and TOMORROW manpower counts accurately', () => {
  const totals = computeManpowerTotals([
    { id: '1', role: 'Site Engineer', todayCount: 2, tomorrowCount: 2 },
    { id: '2', role: 'M&E', todayCount: 8, tomorrowCount: 10 },
    { id: '3', role: 'Gypsum', todayCount: 6, tomorrowCount: 4 },
  ]);
  assert.deepEqual(totals, { todayTotal: 16, tomorrowTotal: 16 });
});

test('normalizeLegacyDailyReport upgrades legacy simple reports into structured Nikkoh Daily Report', () => {
  const project: Project = normalizeLegacyProject({
    id: 'prj-dr-1',
    code: 'NK-DR-01',
    name: 'Văn phòng Keangnam Tầng 14',
    client: 'CĐT ABC',
    location: 'Phạm Hùng, Hà Nội',
    contractValue: 1_500_000_000,
    estimatedSubcontractorCost: 800_000_000,
    estimatedMaterialCost: 200_000_000,
    managementCost: 50_000_000,
    diplomaticCost: 20_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    startDate: '2026-06-01',
    endDate: '2026-08-30',
    suppliers: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-sa',
    createdByRole: 'SUPER_ADMIN',
    stage: 'IN_EXECUTION',
    directorId: null,
    rejectedDirectorIds: [],
    teamMemberIds: ['u-pm', 'u-sup'],
    leadPmId: 'u-pm',
    questSlots: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-SM-01',
      revision: '00',
      issueDate: '2026-06-01',
      designer: 'Nikkoh',
      drawingBasis: 'CD',
      contactPerson: 'PM',
    },
    samples: [],
    scheduleTasks: [],
    expenses: [],
    contractVariations: [],
    handoverAccepted: false,
    dailyReportLayoutUrl: 'https://cdn.example/layout.jpg',
  });

  const legacyReport: DailyProgressReport = {
    id: 'dr-old-1',
    date: '2026-06-10',
    reporterName: 'Trần Tăng Cường',
    reporterRole: 'SITE_SUPERVISOR',
    summary: 'Đóng trần thạch cao sảnh\nSơn lót phòng họp',
    photoUrls: [
      'https://cdn.example/p1.jpg',
      'https://cdn.example/p2.jpg',
      'https://cdn.example/p3.jpg',
    ],
  };

  const normalized = normalizeLegacyDailyReport(legacyReport, project, []);
  assert.equal(normalized.contractorName, NIKKOH_DAILY_REPORT_CONTRACTOR);
  assert.equal(normalized.tomorrowDate, '2026-06-11');
  assert.deepEqual(normalized.todayWorkContent, [
    'Đóng trần thạch cao sảnh',
    'Sơn lót phòng họp',
  ]);
  assert.equal(normalized.photoGroups!.length, 2);
  assert.equal(normalized.photoGroups![0].photoUrls.length, 2);
  assert.equal(normalized.photoGroups![1].photoUrls.length, 1);
  assert.equal(normalized.photoGroups![0].locationImageUrl, 'https://cdn.example/layout.jpg');
});
