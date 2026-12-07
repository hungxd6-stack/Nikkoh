import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSuggestedBonusShares,
  rebalanceBonusSharesOnMemberAdd,
  rebalanceBonusSharesOnMemberRemove,
  rebalanceBonusSharesOnMemberReplace,
  validateBonusSharesTotal,
} from './bonusShares';
import { calculateBonusDistribution, getPersonalBonusForUser } from './calculations';
import { Project, UserAccount } from '../types/nikkoh';

function sumShares(shares: Array<{ sharePercent: number }>, reserve: number): number {
  const tenths =
    shares.reduce((s, x) => s + Math.round(x.sharePercent * 10), 0) + Math.round(reserve * 10);
  return Math.round(tenths) / 10;
}

test('Case 1 (Has GĐDA): standard 5 roles get 35/25/15/10/10 + 5% reserve = 100%', () => {
  const res = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  const byId = Object.fromEntries(res.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-gd'], 35);
  assert.equal(byId['u-pm'], 25);
  assert.equal(byId['u-gs'], 15);
  assert.equal(byId['u-qs'], 10);
  assert.equal(byId['u-kt'], 10);
  assert.equal(res.reservePercent, 5);
  assert.equal(sumShares(res.shares, res.reservePercent), 100);
});

test('Case 2 (Direct PM): standard 4 roles get 40/25/25/10 + 0% reserve = 100%', () => {
  const res = computeSuggestedBonusShares(
    [
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: true }
  );

  const byId = Object.fromEntries(res.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-pm'], 40);
  assert.equal(byId['u-gs'], 25);
  assert.equal(byId['u-qs'], 25);
  assert.equal(byId['u-kt'], 10);
  assert.equal(res.reservePercent, 0);
  assert.equal(sumShares(res.shares, res.reservePercent), 100);
});

test('Kiêm nhiệm: missing Giám sát & QS consolidates their shares into PM with zero blank slots', () => {
  const res = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  assert.equal(res.shares.length, 3);
  const byId = Object.fromEntries(res.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-gd'], 35);
  assert.equal(byId['u-pm'], 50); // 25 + 15 (GS) + 10 (QS)
  assert.equal(byId['u-kt'], 10);
  assert.equal(res.reservePercent, 5);
  assert.equal(sumShares(res.shares, res.reservePercent), 100);
});

test('Multiple members in same role split that role share evenly', () => {
  const res = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs-1', role: 'SITE_SUPERVISOR' },
      { userId: 'u-gs-2', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
      { userId: 'u-ad', role: 'ADMIN' },
    ],
    { isDirectPM: false }
  );

  const byId = Object.fromEntries(res.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-gs-1'], 7.5);
  assert.equal(byId['u-gs-2'], 7.5);
  assert.equal(byId['u-kt'], 5);
  assert.equal(byId['u-ad'], 5);
  assert.equal(sumShares(res.shares, res.reservePercent), 100);
});

test('Non-standard roles (Purchasing & Design) draw from 5% reserve first and normalize total to 100%', () => {
  const res = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
      { userId: 'u-pur', role: 'PURCHASING' },
      { userId: 'u-des', role: 'DESIGN_MARKETING' },
    ],
    { isDirectPM: false }
  );

  const byId = Object.fromEntries(res.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(res.reservePercent, 0);
  assert.equal(byId['u-pur'], 8);
  assert.equal(byId['u-des'], 7);
  assert.equal(sumShares(res.shares, res.reservePercent), 100);
  assert.equal(validateBonusSharesTotal(res.shares, res.reservePercent).isValid, true);
});

test('Validation blocks totals != 100% and reports exact diff', () => {
  const bad = validateBonusSharesTotal(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR', sharePercent: 40 },
      { userId: 'u-pm', role: 'PM', sharePercent: 50 },
    ],
    5
  );
  assert.equal(bad.isValid, false);
  assert.equal(bad.total, 95);
  assert.equal(bad.diff, -5);

  const ok = validateBonusSharesTotal(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR', sharePercent: 45 },
      { userId: 'u-pm', role: 'PM', sharePercent: 50 },
    ],
    5
  );
  assert.equal(ok.isValid, true);
  assert.equal(ok.total, 100);
  assert.equal(ok.diff, 0);
});

test('Runtime auto-rebalance: adding a new role member draws from reserve & keeps total 100%', () => {
  const initial = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  const added = rebalanceBonusSharesOnMemberAdd(
    initial.shares,
    initial.reservePercent,
    { userId: 'u-pur', role: 'PURCHASING' },
    { isDirectPM: false, newMemberName: 'Thu mua A' }
  );

  assert.equal(added.reservePercent, 0);
  assert.ok(added.suggestedShareForNewMember >= 7 && added.suggestedShareForNewMember <= 9);
  assert.equal(validateBonusSharesTotal(added.shares, added.reservePercent).isValid, true);
  assert.equal(added.shares.length, 6);
});

test('Runtime auto-rebalance: adding second member of same role splits that role evenly without changing others', () => {
  const initial = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs-1', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  const added = rebalanceBonusSharesOnMemberAdd(
    initial.shares,
    initial.reservePercent,
    { userId: 'u-gs-2', role: 'SITE_SUPERVISOR' },
    { isDirectPM: false, newMemberName: 'Giám sát 2' }
  );

  const byId = Object.fromEntries(added.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-gd'], 35);
  assert.equal(byId['u-pm'], 25);
  assert.equal(byId['u-gs-1'], 7.5);
  assert.equal(byId['u-gs-2'], 7.5);
  assert.equal(validateBonusSharesTotal(added.shares, added.reservePercent).isValid, true);
});

test('Runtime auto-rebalance: removing Giám sát removes row immediately and consolidates share into PM', () => {
  const initial = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm', role: 'PM' },
      { userId: 'u-gs', role: 'SITE_SUPERVISOR' },
      { userId: 'u-qs', role: 'QS' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  const removed = rebalanceBonusSharesOnMemberRemove(initial.shares, initial.reservePercent, 'u-gs', {
    removedMemberName: 'Giám sát 1',
  });

  const byId = Object.fromEntries(removed.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-gs'], undefined);
  assert.equal(byId['u-pm'], 40); // 25 + 15
  assert.equal(validateBonusSharesTotal(removed.shares, removed.reservePercent).isValid, true);
});

test('Runtime auto-rebalance: replacing PM transfers exact share % to incoming PM', () => {
  const initial = computeSuggestedBonusShares(
    [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR' },
      { userId: 'u-pm-old', role: 'PM' },
      { userId: 'u-kt', role: 'ACCOUNTANT' },
    ],
    { isDirectPM: false }
  );

  const replaced = rebalanceBonusSharesOnMemberReplace(
    initial.shares,
    initial.reservePercent,
    ['u-pm-old'],
    { userId: 'u-pm-new', role: 'PM' },
    { isDirectPM: false, incomingMemberName: 'PM Mới' }
  );

  const byId = Object.fromEntries(replaced.shares.map((s) => [s.userId, s.sharePercent]));
  assert.equal(byId['u-pm-old'], undefined);
  assert.equal(byId['u-pm-new'], 50);
  assert.equal(validateBonusSharesTotal(replaced.shares, replaced.reservePercent).isValid, true);
});

test('calculateBonusDistribution uses customBonusShares with zero Chưa phân công rows', () => {
  const users: UserAccount[] = [
    {
      id: 'u-gd',
      name: 'Nguyễn GĐDA',
      email: 'gd@nikkoh.vn',
      passwordHash: 'hash',
      role: 'PROJECT_DIRECTOR',
      status: 'ACTIVE',
      isFirstLogin: false,
      salary: 30000000,
      onTimeRate: 95,
      qaScore: 95,
      completedCount: 4,
      specialty: 'Điều hành dự án',
      createdBy: 'SYSTEM',
      createdAt: '2026-01-01',
      personalTaxRate: 10,
      phone: '0901',
    },
    {
      id: 'u-pm',
      name: 'Trần PM',
      email: 'pm@nikkoh.vn',
      passwordHash: 'hash',
      role: 'PM',
      status: 'ACTIVE',
      isFirstLogin: false,
      salary: 22000000,
      onTimeRate: 92,
      qaScore: 90,
      completedCount: 3,
      specialty: 'Quản lý thi công',
      createdBy: 'SYSTEM',
      createdAt: '2026-01-01',
      personalTaxRate: 10,
      phone: '0902',
    },
    {
      id: 'u-pur',
      name: 'Lê Thu mua',
      email: 'pur@nikkoh.vn',
      passwordHash: 'hash',
      role: 'PURCHASING',
      status: 'ACTIVE',
      isFirstLogin: false,
      salary: 16000000,
      onTimeRate: 90,
      qaScore: 88,
      completedCount: 2,
      specialty: 'Mua hàng',
      createdBy: 'SYSTEM',
      createdAt: '2026-01-01',
      personalTaxRate: 10,
      phone: '0903',
    },
  ];

  const project: Project = {
    id: 'p-custom-1',
    code: 'NKH-2026-99',
    name: 'Test Custom Shares',
    client: 'Client A',
    location: 'HCM',
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 800_000_000,
    suppliers: [],
    estimatedMaterialCost: 500_000_000,
    managementCost: 150_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 10,
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-gd',
    createdByRole: 'PROJECT_DIRECTOR',
    stage: 'IN_EXECUTION',
    directorId: 'u-gd',
    rejectedDirectorIds: [],
    teamMemberIds: ['u-gd', 'u-pm', 'u-pur'],
    leadPmId: 'u-pm',
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NKH-2026-99-SMP-001',
      revision: 'Rev.01',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'Hồ sơ TKCS',
      contactPerson: 'Nguyễn GĐDA',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    customBonusShares: [
      { userId: 'u-gd', role: 'PROJECT_DIRECTOR', sharePercent: 40 },
      { userId: 'u-pm', role: 'PM', sharePercent: 50 },
      { userId: 'u-pur', role: 'PURCHASING', sharePercent: 10 },
    ],
    customBonusReservePercent: 0,
  };

  const summary = calculateBonusDistribution(project, users);
  assert.equal(summary.rows.length, 3);
  assert.equal(summary.rows.some((r) => r.userName === 'Chưa phân công'), false);
  const pmRow = summary.rows.find((r) => r.userId === 'u-pm');
  assert.equal(pmRow?.sharePercentOfPool, 50);
  const purPersonal = getPersonalBonusForUser(summary, project, users[2]);
  assert.equal(purPersonal.sharePercentOfPool, 10);
  assert.ok(purPersonal.netBonus > 0);
});
