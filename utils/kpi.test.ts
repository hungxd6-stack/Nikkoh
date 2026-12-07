import assert from 'node:assert/strict';
import test from 'node:test';
import { AcceptanceRecord, Project, UserAccount } from '../types/nikkoh';
import { calculateStaffKpiSummary, getKpiRank } from './kpi';

const makeStaff = (
  id: string,
  role: UserAccount['role'],
  onTimeRate: number,
  qaScore: number
): UserAccount => ({
  id,
  name: `Staff ${id}`,
  email: `${id}@nikkoh.vn`,
  phone: '0911111111',
  role,
  position: role,
  specialty: role,
  salary: 25_000_000,
  personalTaxRate: 10,
  status: 'ACTIVE',
  onTimeRate,
  qaScore,
  completedCount: 1,
  passwordHash: 'hash',
  createdBy: 'u-admin',
  createdAt: '2026-01-01',
});

const completedProject: Project = {
  id: 'p-done',
  code: 'NK-DONE',
  name: 'Văn phòng Bitexco',
  client: 'Bitexco',
  location: 'Q1',
  startDate: '2026-01-01',
  endDate: '2026-03-01',
  completedDate: '2026-03-01',
  contractValue: 1_000_000_000,
  budgetMode: 'PROFIT_TARGET',
  expectedProfitMargin: 25,
  bonusPoolRate: 12,
  estimatedMaterialCost: 0,
  estimatedSubcontractorCost: 0,
  managementCost: 0,
  diplomaticCost: 0,
  suppliers: [],
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-admin',
  createdByRole: 'SUPER_ADMIN',
  directorId: 'u-gdda',
  leadPmId: 'u-pm',
  teamMemberIds: ['u-pm', 'u-gs'],
  stage: 'COMPLETED',
  rejectedDirectorIds: [],
  questSlots: [],
  expenses: [
    {
      id: 'e-1',
      date: '2026-02-01',
      category: 'Vật tư hoàn thiện',
      description: 'Gỗ hoàn thiện',
      preTaxAmount: 650_000_000,
      vatPercent: 0,
      tncnPercent: 0,
      approvalStatus: 'Đã duyệt',
      enteredBy: 'KT',
      enteredByRole: 'ACCOUNTANT',
      attachmentName: 'hd.pdf',
    },
  ],
  kt02Entries: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'SM-01',
    revision: '01',
    issueDate: '2026-01-01',
    designer: '',
    drawingBasis: '',
    contactPerson: '',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: true,
  settlementDueDays: 30,
};

test('getKpiRank classifies Rank A (90-100), B (75-89), C (<75)', () => {
  assert.equal(getKpiRank(95).rank, 'A');
  assert.equal(getKpiRank(90).rank, 'A');
  assert.equal(getKpiRank(82).rank, 'B');
  assert.equal(getKpiRank(75).rank, 'B');
  assert.equal(getKpiRank(74).rank, 'C');
});

test('calculateStaffKpiSummary computes Trust Score, budget discipline for PM/GĐDA, and project history', () => {
  const pm = makeStaff('u-pm', 'PM', 92, 95);
  const acceptance: AcceptanceRecord[] = [
    {
      id: 'acc-1',
      projectId: 'p-done',
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Sơn bả hoàn thiện',
      title: 'Nghiệm thu sơn tường',
      date: '2026-02-25',
      status: 'Đạt',
      checklist: [{ id: 'c1', label: 'Phẳng mịn', passed: true }],
      photoUrls: [],
      note: '',
      createdById: 'u-gs',
      createdByName: 'Giám sát',
    },
  ];

  const summary = calculateStaffKpiSummary(pm, [completedProject], acceptance);
  assert.equal(summary.showsBudgetDiscipline, true);
  assert.equal(summary.completedProjectsCount, 1);
  assert.equal(summary.onTimeRate, 100);
  assert.equal(summary.qaScore, 100);
  assert.equal(summary.budgetDisciplineRate, 100);
  assert.equal(summary.trustScore, 100);
  assert.equal(summary.rank, 'A');
  assert.equal(summary.projectHistory.length, 1);
  assert.equal(summary.projectHistory[0].statusLabel, 'Hoàn thành đúng hạn');

  const gs = makeStaff('u-gs', 'SITE_SUPERVISOR', 80, 82);
  const gsSummary = calculateStaffKpiSummary(gs, [], []);
  assert.equal(gsSummary.showsBudgetDiscipline, false);
  assert.equal(gsSummary.trustScore, 81);
  assert.equal(gsSummary.rank, 'B');
});
