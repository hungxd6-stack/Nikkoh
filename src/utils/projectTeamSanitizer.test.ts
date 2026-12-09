import test from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  getVerifiedProjectMemberIds,
  sanitizeBonusShareItems,
  sanitizeProjectTeamAndBonus,
} from './projectTeamSanitizer';
import { resolveProjectBonusShares, validateBonusSharesTotal } from './bonusShares';
import { calculateBonusDistribution, getPersonalBonusForUser } from './calculations';
import { resolveBonusSettlementForDisplay } from './bonusSettlement';
import { normalizeLegacyProject } from './questBoard';

function mkUser(
  id: string,
  name: string,
  role: UserAccount['role'],
  status: UserAccount['status'] = 'ACTIVE'
): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    passwordHash: 'nk1$test$test',
    role,
    status,
    isFirstLogin: false,
    salary: 20_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 3,
    specialty: 'Thi công nội thất',
    createdBy: 'u-admin',
    createdAt: '2026-01-01',
    personalTaxRate: 10,
    phone: '0900000000',
  };
}

function mkProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-969',
    code: 'NK-2026-969',
    name: 'StarKitchen 57 Cầu Gỗ',
    client: 'StarKitchen',
    location: '57 Cầu Gỗ, Hà Nội',
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 800_000_000,
    suppliers: [],
    estimatedMaterialCost: 400_000_000,
    managementCost: 100_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    isDirectPM: true,
    isAutoSmallProject: false,
    directPMNote: 'Giao thẳng PM',
    createdById: 'u-admin',
    createdByRole: 'SUPER_ADMIN',
    stage: 'IN_EXECUTION',
    directorId: null,
    rejectedDirectorIds: [],
    teamMemberIds: ['u-pm-1', 'u-gs-haidang'],
    leadPmId: 'u-pm-1',
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-2026-969-SMP-001',
      revision: 'Rev.01',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'TKCS',
      contactPerson: 'PM 1',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    ...overrides,
  };
}

test('Purges ghost deleted ID (u-1796209907379) and archived users from teamMemberIds, customBonusShares, bonus distribution, and settlement', () => {
  const users: UserAccount[] = [
    mkUser('u-admin', 'Giám đốc', 'SUPER_ADMIN', 'ACTIVE'),
    mkUser('u-pm-1', 'Nguyễn Văn PM', 'PM', 'ACTIVE'),
    mkUser('u-gs-haidang', 'Hải Đăng', 'SITE_SUPERVISOR', 'ACTIVE'),
    mkUser('u-archived', 'Nhân sự đã nghỉ', 'QS', 'ARCHIVED'),
  ];

  const dirtyProject = mkProject({
    code: 'NK-2026-582',
    teamMemberIds: ['u-pm-1', 'u-gs-haidang', 'u-1796209907379', 'u-archived'],
    questSlots: [
      {
        role: 'SITE_SUPERVISOR',
        requiredCount: 1,
        claimedUserIds: ['u-gs-haidang', 'u-1796209907379'],
        invitedUserIds: ['u-1796209907379'],
        openedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    customBonusShares: [
      { userId: 'u-pm-1', role: 'PM', sharePercent: 40 },
      { userId: 'u-gs-haidang', role: 'SITE_SUPERVISOR', sharePercent: 25 },
      { userId: 'u-1796209907379', role: 'SITE_SUPERVISOR', sharePercent: 20 },
      { userId: 'u-archived', role: 'QS', sharePercent: 15 },
    ],
    customBonusReservePercent: 0,
    stage: 'COMPLETED',
    handoverAccepted: true,
    completedDate: '2026-05-20',
    bonusSettlement: {
      id: 'bs-dirty',
      projectId: 'p-969',
      projectCode: 'NK-2026-582',
      projectName: 'StarKitchen',
      status: 'PENDING_PAYOUT',
      generatedAt: '2026-05-20T00:00:00.000Z',
      sentToAccountantAt: '2026-05-20T00:00:00.000Z',
      generatedById: 'u-admin',
      generatedByName: 'Giám đốc',
      effectiveContractValue: 2_000_000_000,
      actualTotalCost: 1_350_000_000,
      actualNetProfit: 650_000_000,
      actualNetProfitMargin: 32.5,
      bonusPoolRate: 12,
      totalBonusPoolAmount: 105_000_000,
      totalNetPayable: 90_000_000,
      rows: [
        {
          slotKey: 'USER_u-pm-1',
          userId: 'u-pm-1',
          userName: 'Nguyễn Văn PM',
          roleLabel: 'PM',
          sharePercent: 40,
          grossBonus: 42_000_000,
          penaltyTotal: 0,
          tncnPercent: 5,
          tncnAmount: 2_100_000,
          netBonus: 39_900_000,
          bankAccountNumber: '123456789',
          bankName: 'Vietcombank',
        },
        {
          slotKey: 'USER_u-1796209907379',
          userId: 'u-1796209907379',
          userName: 'u-1796209907379',
          roleLabel: 'Giám sát',
          sharePercent: 20,
          grossBonus: 21_000_000,
          penaltyTotal: 0,
          tncnPercent: 0,
          tncnAmount: 0,
          netBonus: 21_000_000,
          bankAccountNumber: '',
          bankName: '',
        },
      ],
    },
  });

  // 1. Direct sanitizer strips u-1796209907379 & archived user cleanly and marks changed=true for DB persistence
  const sanitized = sanitizeProjectTeamAndBonus(dirtyProject, users);
  assert.equal(sanitized.changed, true);
  assert.ok(sanitized.removedGhostIds.includes('u-1796209907379'));
  assert.ok(sanitized.removedGhostIds.includes('u-archived'));
  assert.deepEqual(sanitized.project.teamMemberIds, ['u-pm-1', 'u-gs-haidang']);
  assert.deepEqual(sanitized.project.questSlots[0].claimedUserIds, ['u-gs-haidang']);
  assert.equal(sanitized.project.questSlots[0].invitedUserIds, undefined);
  assert.equal(sanitized.project.customBonusShares?.length, 2);
  assert.equal(
    validateBonusSharesTotal(
      sanitized.project.customBonusShares!,
      sanitized.project.customBonusReservePercent ?? 0
    ).isValid,
    true
  );

  // 2. Even if un-sanitized dirtyProject is passed directly to calculateBonusDistribution / resolveProjectBonusShares / resolveBonusSettlementForDisplay, ZERO ghost IDs appear
  const resolved = resolveProjectBonusShares(dirtyProject, users);
  assert.equal(resolved.shares.some((s) => s.userId === 'u-1796209907379'), false);
  assert.equal(resolved.shares.some((s) => s.userId === 'u-archived'), false);
  assert.equal(validateBonusSharesTotal(resolved.shares, resolved.reservePercent).isValid, true);

  const summary = calculateBonusDistribution(dirtyProject, users);
  assert.equal(summary.rows.some((r) => r.userId === 'u-1796209907379'), false);
  assert.equal(summary.rows.some((r) => r.userName.includes('u-1796209907379')), false);
  assert.equal(summary.rows.some((r) => r.userId === 'u-archived'), false);
  const sumPct = summary.rows.reduce((s, r) => s + r.sharePercentOfPool, 0);
  assert.equal(Math.round(sumPct * 10) / 10, 100);

  const settlement = resolveBonusSettlementForDisplay(dirtyProject, users);
  assert.equal(settlement.rows.some((r) => r.userId === 'u-1796209907379'), false);
  assert.equal(settlement.rows.some((r) => r.userName.includes('u-1796209907379')), false);
  // Preserved PM's existing TNCN % and bank account on automatic rebuild
  const pmSettlementRow = settlement.rows.find((r) => r.userId === 'u-pm-1');
  assert.ok(pmSettlementRow);
  assert.equal(pmSettlementRow.tncnPercent, 5);
  assert.equal(pmSettlementRow.bankAccountNumber, '123456789');

  // 3. normalizeLegacyProject also strips ghost IDs
  const normalized = normalizeLegacyProject(dirtyProject, users);
  assert.deepEqual(normalized.teamMemberIds, ['u-pm-1', 'u-gs-haidang']);
});

test('NEVER auto-adds other company staff of the same role: sole Site Supervisor (Hải Đăng) gets 100% of Supervisor share', () => {
  const pm = mkUser('u-pm-1', 'PM Minh', 'PM');
  const haiDang = mkUser('u-gs-haidang', 'Hải Đăng', 'SITE_SUPERVISOR');
  const otherSup1 = mkUser('u-gs-2', 'Giám sát B (Không tham gia)', 'SITE_SUPERVISOR');
  const otherSup2 = mkUser('u-gs-3', 'Giám sát C (Không tham gia)', 'SITE_SUPERVISOR');
  const qs = mkUser('u-qs-1', 'QS Lan', 'QS');
  const kt = mkUser('u-kt-1', 'Kế toán Hoa', 'ACCOUNTANT');
  const users = [pm, haiDang, otherSup1, otherSup2, qs, kt];

  // Project has ONLY Hải Đăng assigned as SITE_SUPERVISOR (otherSup1 & otherSup2 exist in company, otherSup1 was merely invited on a slot but never claimed)
  const project = mkProject({
    isDirectPM: true,
    directorId: null,
    leadPmId: pm.id,
    teamMemberIds: [pm.id, haiDang.id, qs.id, kt.id],
    questSlots: [
      {
        role: 'SITE_SUPERVISOR',
        requiredCount: 1,
        claimedUserIds: [haiDang.id],
        invitedUserIds: [otherSup1.id],
        openedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    customBonusShares: undefined,
  });

  // Verified members ONLY include real assigned/claimed members
  const verifiedIds = getVerifiedProjectMemberIds(project, users);
  assert.equal(verifiedIds.has(haiDang.id), true);
  assert.equal(verifiedIds.has(otherSup1.id), false);
  assert.equal(verifiedIds.has(otherSup2.id), false);

  // resolveProjectBonusShares gives FULL 25% Direct PM Supervisor share solely to Hải Đăng
  const resolved = resolveProjectBonusShares(project, users);
  const supShares = resolved.shares.filter((s) => s.role === 'SITE_SUPERVISOR');
  assert.equal(supShares.length, 1);
  assert.equal(supShares[0].userId, haiDang.id);
  assert.equal(supShares[0].sharePercent, 25);
  assert.equal(resolved.shares.some((s) => s.userId === otherSup1.id || s.userId === otherSup2.id), false);

  // calculateBonusDistribution + getPersonalBonusForUser: Hải Đăng gets 25%, uninvolved Supervisors get 0%
  const summary = calculateBonusDistribution(project, users);
  const haiDangPersonal = getPersonalBonusForUser(summary, project, haiDang);
  const otherSup1Personal = getPersonalBonusForUser(summary, project, otherSup1);
  const otherSup2Personal = getPersonalBonusForUser(summary, project, otherSup2);

  assert.equal(haiDangPersonal.sharePercentOfPool, 25);
  assert.ok(haiDangPersonal.netBonus > 0);
  assert.equal(otherSup1Personal.sharePercentOfPool, 0);
  assert.equal(otherSup1Personal.netBonus, 0);
  assert.equal(otherSup2Personal.sharePercentOfPool, 0);
  assert.equal(otherSup2Personal.netBonus, 0);
});

test('Running project strips uninvolved role member that was erroneously left in customBonusShares', () => {
  const pm = mkUser('u-pm-1', 'PM Minh', 'PM');
  const haiDang = mkUser('u-gs-haidang', 'Hải Đăng', 'SITE_SUPERVISOR');
  const strangerSup = mkUser('u-gs-stranger', 'Giám sát Lạ', 'SITE_SUPERVISOR');
  const users = [pm, haiDang, strangerSup];

  const project = mkProject({
    stage: 'IN_EXECUTION',
    teamMemberIds: [pm.id, haiDang.id],
    leadPmId: pm.id,
    customBonusShares: [
      { userId: pm.id, role: 'PM', sharePercent: 60 },
      { userId: haiDang.id, role: 'SITE_SUPERVISOR', sharePercent: 20 },
      // strangerSup is NOT in teamMemberIds and NOT in claimedUserIds
      { userId: strangerSup.id, role: 'SITE_SUPERVISOR', sharePercent: 20 },
    ],
    customBonusReservePercent: 0,
  });

  const resolved = resolveProjectBonusShares(project, users);
  assert.equal(resolved.shares.some((s) => s.userId === strangerSup.id), false);
  assert.equal(resolved.shares.length, 2);
  assert.equal(validateBonusSharesTotal(resolved.shares, resolved.reservePercent).isValid, true);

  const summary = calculateBonusDistribution(project, users);
  assert.equal(summary.rows.some((r) => r.userId === strangerSup.id), false);
  assert.equal(getPersonalBonusForUser(summary, project, strangerSup).netBonus, 0);
});

test('sanitizeBonusShareItems handles empty remaining list safely without NaN', () => {
  const users = [mkUser('u-admin', 'Giám đốc', 'SUPER_ADMIN')];
  const res = sanitizeBonusShareItems(
    [{ userId: 'u-1796209907379', role: 'SITE_SUPERVISOR', sharePercent: 100 }],
    0,
    users
  );
  assert.equal(res.changed, true);
  assert.deepEqual(res.shares, []);
  assert.equal(res.reservePercent, 0);
  assert.deepEqual(res.removedUserIds, ['u-1796209907379']);
});
