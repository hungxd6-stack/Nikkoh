import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCreateAccountForRole,
  canDeleteProject,
  canDirectAssignQuestAfter24h,
  canEditExpenseAmounts,
  canEditProjectInfoAndBudget,
  canEditTaxRates,
  canManageProjectContractors,
  canViewProject,
  canViewSensitiveFinancials,
  isQuestSlot24hExpired,
} from './permissions';
import { Project, UserAccount } from '../types/nikkoh';

const mkUser = (id: string, role: UserAccount['role']): UserAccount => ({
  id,
  name: id,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 20_000_000,
  onTimeRate: 90,
  qaScore: 90,
  completedCount: 3,
  specialty: 'Test',
});

const mkProject = (overrides: Partial<Project>): Project => ({
  id: 'p1',
  code: 'NK-01',
  name: 'Project 1',
  client: 'Client',
  location: 'HCM',
  startDate: '2026-01-01',
  endDate: '2026-03-01',
  contractValue: 2_000_000_000,
  estimatedSubcontractorCost: 800_000_000,
  suppliers: [],
  estimatedMaterialCost: 400_000_000,
  managementCost: 100_000_000,
  diplomaticCost: 50_000_000,
  expectedProfitMargin: 20,
  bonusPoolRate: 12,
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-sa',
  createdByRole: 'SUPER_ADMIN',
  stage: 'IN_EXECUTION',
  directorId: 'u-gd1',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-pm1', 'u-gs1'],
  leadPmId: 'u-pm1',
  questSlots: [{ role: 'QS', requiredCount: 1, claimedUserIds: [], openedAt: '2026-11-29T00:00:00Z' }],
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

test('Option A RBAC: GĐDA only views assigned active/completed projects and pending claimable projects', () => {
  const gd1 = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const gd2 = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const activeProj = mkProject({ stage: 'IN_EXECUTION', directorId: 'u-gd1' });
  assert.equal(canViewProject(activeProj, gd1), true);
  assert.equal(canViewProject(activeProj, gd2), false);

  const pendingClaim = mkProject({ stage: 'WAITING_DIRECTOR_CLAIM', directorId: null });
  assert.equal(canViewProject(pendingClaim, gd2), true);
});

test('Option A RBAC: Accountant can view Tab 3 Completed projects even if not on team, others cannot', () => {
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const gsOther = mkUser('u-gs2', 'SITE_SUPERVISOR');
  const completedProj = mkProject({ stage: 'COMPLETED', handoverAccepted: true });
  assert.equal(canViewProject(completedProj, acc), true);
  assert.equal(canViewProject(completedProj, gsOther), false);
});

test('Option A RBAC: Quest Board role filtering in Tab 1', () => {
  const qs = mkUser('u-qs', 'QS');
  const pur = mkUser('u-pur', 'PURCHASING');
  const questProj = mkProject({ stage: 'OPEN_QUEST_BOARD' });
  assert.equal(canViewProject(questProj, qs), true);
  assert.equal(canViewProject(questProj, pur), false);
});

test('Account creation 2-layer rules: GĐDA can only create PM and Site Supervisor', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gd = mkUser('u-gd', 'PROJECT_DIRECTOR');
  assert.equal(canCreateAccountForRole(gd, 'PM'), true);
  assert.equal(canCreateAccountForRole(gd, 'SITE_SUPERVISOR'), true);
  assert.equal(canCreateAccountForRole(gd, 'ACCOUNTANT'), false);
  assert.equal(canCreateAccountForRole(sa, 'ACCOUNTANT'), true);
});

test('Sensitive financial lock & Accountant tax-only edit permissions', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const pmDirect = mkUser('u-pm1', 'PM');
  const directProj = mkProject({ isDirectPM: true, directorId: null, leadPmId: 'u-pm1' });

  assert.equal(canViewSensitiveFinancials(sa, directProj), true);
  assert.equal(canViewSensitiveFinancials(acc, directProj), false);
  assert.equal(canEditExpenseAmounts(acc, directProj), false);
  assert.equal(canEditTaxRates(acc), true);
  assert.equal(canEditExpenseAmounts(pmDirect, directProj), true);
});

test('Project info & initial budget editing is restricted to Super Admin and assigned/creator GĐDA', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gdAssigned = mkUser('u-gd1', 'PROJECT_DIRECTOR');
  const gdCreator = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const gdOther = mkUser('u-gd3', 'PROJECT_DIRECTOR');
  const pmDirect = mkUser('u-pm1', 'PM');
  const acc = mkUser('u-acc', 'ACCOUNTANT');
  const qs = mkUser('u-qs', 'QS');

  const proj = mkProject({
    directorId: 'u-gd1',
    createdById: 'u-gd2',
    isDirectPM: true,
    leadPmId: 'u-pm1',
  });

  assert.equal(canEditProjectInfoAndBudget(sa, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdAssigned, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdCreator, proj), true);
  assert.equal(canViewSensitiveFinancials(gdCreator, proj), true);
  assert.equal(canEditProjectInfoAndBudget(gdOther, proj), false);
  assert.equal(canEditProjectInfoAndBudget(pmDirect, proj), false);
  assert.equal(canEditProjectInfoAndBudget(acc, proj), false);
  assert.equal(canEditProjectInfoAndBudget(qs, proj), false);
});

test('Project deletion & contractor management permissions and 24h direct assignment lock', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN');
  const gdCreator = mkUser('u-gd2', 'PROJECT_DIRECTOR');
  const gdOther = mkUser('u-gd3', 'PROJECT_DIRECTOR');
  const pmAssigned = mkUser('u-pm1', 'PM');
  const acc = mkUser('u-acc', 'ACCOUNTANT');

  const proj = mkProject({
    createdById: 'u-gd2',
    directorId: 'u-gd1',
    teamMemberIds: ['u-pm1'],
    leadPmId: 'u-pm1',
    questSlots: [
      {
        role: 'QS',
        requiredCount: 1,
        invitedUserIds: ['u-qs1'],
        claimedUserIds: [],
        openedAt: '2026-11-29T10:00:00.000Z',
      },
    ],
  });

  // Delete restricted to Super Admin & Creator
  assert.equal(canDeleteProject(sa, proj), true);
  assert.equal(canDeleteProject(gdCreator, proj), true);
  assert.equal(canDeleteProject(gdOther, proj), false);
  assert.equal(canDeleteProject(pmAssigned, proj), false);

  // Contractor management restricted to Super Admin, Creator, Assigned GĐDA
  assert.equal(canManageProjectContractors(sa, proj), true);
  assert.equal(canManageProjectContractors(gdCreator, proj), true);
  assert.equal(canManageProjectContractors(acc, proj), false);

  // 24h direct assignment lock check
  const before24h = new Date('2026-11-30T09:59:00.000Z').getTime();
  const after24h = new Date('2026-11-30T10:01:00.000Z').getTime();
  const slot = proj.questSlots[0];
  assert.equal(isQuestSlot24hExpired(slot, before24h), false);
  assert.equal(isQuestSlot24hExpired(slot, after24h), true);
  assert.equal(canDirectAssignQuestAfter24h(pmAssigned, proj, slot, before24h), false);
  assert.equal(canDirectAssignQuestAfter24h(pmAssigned, proj, slot, after24h), true);
});

