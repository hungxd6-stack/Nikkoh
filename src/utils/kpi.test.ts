import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateStaffKpiSummary, getKpiRank } from './kpi';
import { AcceptanceRecord, Project, UserAccount } from '../types/nikkoh';

const makeUser = (overrides: Partial<UserAccount>): UserAccount => ({
  id: 'u-1',
  name: 'Nhân sự Test',
  email: 'test@nikkoh.vn',
  passwordHash: 'nk1$a$b',
  role: 'PM',
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0901',
  salary: 25_000_000,
  onTimeRate: 92,
  qaScore: 90,
  completedCount: 3,
  specialty: 'Thi công nội thất',
  ...overrides,
});

const makeProject = (overrides: Partial<Project>): Project => ({
  id: 'p-1',
  code: 'NK-01',
  name: 'Văn phòng Mẫu',
  client: 'Khách hàng A',
  location: 'TP.HCM',
  startDate: '2026-01-01',
  endDate: '2026-02-01',
  contractValue: 1_000_000_000,
  estimatedSubcontractorCost: 400_000_000,
  suppliers: [],
  estimatedMaterialCost: 0,
  managementCost: 0,
  diplomaticCost: 0,
  expectedProfitMargin: 25,
  bonusPoolRate: 12,
  budgetMode: 'PROFIT_TARGET',
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-sa',
  createdByRole: 'SUPER_ADMIN',
  stage: 'IN_EXECUTION',
  directorId: 'u-gd',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-pm'],
  leadPmId: 'u-pm',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'D1',
    revision: 'Rev.01',
    issueDate: '2026-01-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'A',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
  ...overrides,
});

test('getKpiRank classifies scores into Rank A (90-100), B (75-89), and C (<75)', () => {
  assert.equal(getKpiRank(95).rank, 'A');
  assert.equal(getKpiRank(90).rank, 'A');
  assert.equal(getKpiRank(89).rank, 'B');
  assert.equal(getKpiRank(75).rank, 'B');
  assert.equal(getKpiRank(74).rank, 'C');
});

test('calculateStaffKpiSummary computes trustScore, rank, workload, budget discipline & project history', () => {
  const pm = makeUser({ id: 'u-pm', role: 'PM', onTimeRate: 90, qaScore: 90, completedCount: 1 });
  const qs = makeUser({ id: 'u-qs', role: 'QS', onTimeRate: 70, qaScore: 72, completedCount: 0 });

  const completedOnBudget = makeProject({
    id: 'p-done',
    code: 'NK-DONE',
    stage: 'COMPLETED',
    handoverAccepted: true,
    endDate: '2026-02-01',
    completedDate: '2026-02-01',
    teamMemberIds: ['u-pm', 'u-qs'],
    leadPmId: 'u-pm',
    expenses: [
      {
        id: 'e1',
        category: 'Thầu phụ thi công',
        description: 'Gói thi công',
        preTaxAmount: 700_000_000, // <= 750M expected cost budget -> 100% budget discipline
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: 'PM',
        enteredByRole: 'PM',
        attachmentName: 'a.pdf',
        date: '2026-01-20',
      },
    ],
  });

  const activeProj = makeProject({
    id: 'p-act',
    code: 'NK-ACT',
    stage: 'IN_EXECUTION',
    teamMemberIds: ['u-pm'],
    leadPmId: 'u-pm',
  });

  const acceptances: AcceptanceRecord[] = [
    {
      id: 'acc-1',
      projectId: 'p-done',
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Hoàn thiện',
      title: 'NT bàn giao',
      status: 'Đạt',
      checklist: [],
      photoUrls: [],
      createdById: 'u-pm',
      createdByName: 'PM',
      date: '2026-02-01',
      note: '',
    },
  ];

  const pmSummary = calculateStaffKpiSummary(pm, [completedOnBudget, activeProj], acceptances);
  assert.equal(pmSummary.showsBudgetDiscipline, true);
  assert.equal(pmSummary.runningProjectsCount, 1);
  assert.equal(pmSummary.completedProjectsCount, 1);
  assert.equal(pmSummary.onTimeRate, 100);
  assert.equal(pmSummary.qaScore, 100);
  assert.equal(pmSummary.budgetDisciplineRate, 100);
  assert.equal(pmSummary.trustScore, 100);
  assert.equal(pmSummary.rank, 'A');
  assert.equal(pmSummary.projectHistory.length, 2);

  const qsSummary = calculateStaffKpiSummary(qs, [completedOnBudget, activeProj], acceptances);
  assert.equal(qsSummary.showsBudgetDiscipline, false);
  assert.equal(qsSummary.runningProjectsCount, 0);
  assert.equal(qsSummary.completedProjectsCount, 1);
  assert.equal(qsSummary.projectHistory.length, 1);
});
