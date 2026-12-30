import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Project, RoleId, UserAccount } from '../types/nikkoh';
import {
  applyConfirmBonusSettlementPaid,
  applyUpdateBonusMemberTncn,
  buildProjectBonusSettlement,
  canConfirmBonusSettlementPayout,
  canViewFullTeamBonusTable,
  getPendingBonusSettlementCount,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from './bonusSettlement';

function makeUser(
  id: string,
  name: string,
  role: RoleId,
  extra: Partial<UserAccount> = {}
): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    role,
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  } as UserAccount;
}

function makeBaseProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-1',
    code: 'NK-2026-01',
    name: 'Nội thất Văn phòng Alpha',
    clientName: 'Công ty Alpha',
    location: 'TP.HCM',
    areaM2: 300,
    startDate: '2026-01-10',
    endDate: '2026-06-10',
    stage: 'IN_EXECUTION',
    contractValue: 2_000_000_000,
    expectedProfitMargin: 20,
    bonusPoolRate: 20,
    budgetMode: 'PROFIT_TARGET',
    workflowMode: 'DIRECT_TO_PM',
    createdById: 'u-admin',
    directorId: 'u-gdda',
    pmId: 'u-pm',
    siteSupervisorId: 'u-sup',
    teamMemberIds: ['u-gdda', 'u-pm', 'u-sup'],
    questSlots: [],
    contractors: [],
    expenses: [],
    variations: [],
    materials: [],
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    handoverAccepted: false,
    ...overrides,
  } as Project;
}

describe('bonusSettlement privacy & payout workflow', () => {
  const admin = makeUser('u-admin', 'Giám đốc A', 'SUPER_ADMIN');
  const accountant = makeUser('u-acc', 'Kế toán B', 'ACCOUNTANT');
  const gdda = makeUser('u-gdda', 'GĐDA C', 'PROJECT_DIRECTOR', {
    bankAccountNumber: '1900111222333',
    bankName: 'Techcombank',
  });
  const pm = makeUser('u-pm', 'PM D', 'PM', {
    bankAccountNumber: '007100999888',
    bankName: 'Vietcombank',
  });
  const sup = makeUser('u-sup', 'Giám sát E', 'SITE_SUPERVISOR');
  const purchasing = makeUser('u-pur', 'Purchasing F', 'PURCHASING');
  const users = [admin, accountant, gdda, pm, sup, purchasing];

  it('hides full team bonus table from everyone except SUPER_ADMIN while project is running', () => {
    const runningProject = makeBaseProject({
      stage: 'IN_EXECUTION',
      handoverAccepted: false,
      settlementCompletedDate: '',
    });

    assert.equal(isProjectBonusSettled(runningProject), false);
    assert.equal(canViewFullTeamBonusTable(admin, runningProject), true);
    assert.equal(canViewFullTeamBonusTable(accountant, runningProject), false);
    assert.equal(canViewFullTeamBonusTable(gdda, runningProject), false);
    assert.equal(canViewFullTeamBonusTable(pm, runningProject), false);
    assert.equal(canViewFullTeamBonusTable(sup, runningProject), false);
    assert.equal(canViewFullTeamBonusTable(purchasing, runningProject), false);
  });

  it('unlocks full team bonus table for ACCOUNTANT upon completion, handoverAccepted, or settlementCompletedDate while keeping non-admin staff restricted', () => {
    const completed = makeBaseProject({ stage: 'COMPLETED' });
    const handedOver = makeBaseProject({ handoverAccepted: true });
    const settledByDate = makeBaseProject({ settlementCompletedDate: '2026-06-20' });

    for (const p of [completed, handedOver, settledByDate]) {
      assert.equal(isProjectBonusSettled(p), true);
      assert.equal(canViewFullTeamBonusTable(admin, p), true);
      assert.equal(canViewFullTeamBonusTable(accountant, p), true);
      assert.equal(canViewFullTeamBonusTable(gdda, p), false);
      assert.equal(canViewFullTeamBonusTable(pm, p), false);
      assert.equal(canViewFullTeamBonusTable(sup, p), false);
      assert.equal(canViewFullTeamBonusTable(purchasing, p), false);
    }
  });

  it('allows only ACCOUNTANT and SUPER_ADMIN to confirm bonus payout', () => {
    assert.equal(canConfirmBonusSettlementPayout(admin), true);
    assert.equal(canConfirmBonusSettlementPayout(accountant), true);
    assert.equal(canConfirmBonusSettlementPayout(gdda), false);
    assert.equal(canConfirmBonusSettlementPayout(pm), false);
    assert.equal(canConfirmBonusSettlementPayout(purchasing), false);
  });

  it('builds settlement snapshot with profit, pool, member rows, bank accounts, and preserves PAID status on rebuild', () => {
    const project = makeBaseProject({
      stage: 'COMPLETED',
      handoverAccepted: true,
      completedDate: '2026-06-05',
    });

    const snapshot = buildProjectBonusSettlement(
      project,
      users,
      { id: admin.id, name: admin.name },
      '2026-06-05T10:00:00.000Z'
    );

    assert.equal(snapshot.projectCode, 'NK-2026-01');
    assert.equal(snapshot.projectName, 'Nội thất Văn phòng Alpha');
    assert.equal(snapshot.status, 'PENDING_PAYOUT');
    assert.ok(snapshot.rows.length > 0);

    const pmRow = snapshot.rows.find((r) => r.userId === 'u-pm');
    assert.ok(pmRow);
    assert.equal(pmRow.bankAccountNumber, '007100999888');
    assert.equal(pmRow.bankName, 'Vietcombank');

    assert.equal(
      getPendingBonusSettlementCount([
        makeBaseProject({ id: 'p-running', stage: 'IN_EXECUTION' }),
        { ...project, bonusSettlement: snapshot },
      ]),
      1
    );

    const paid = applyConfirmBonusSettlementPaid(
      snapshot,
      { id: accountant.id, name: accountant.name },
      { paidDate: '2026-06-15', voucherNumber: 'UNC-088', payoutNote: 'Chuyển khoản đủ' },
      '2026-06-15T08:30:00.000Z'
    );

    assert.equal(paid.status, 'PAID');
    assert.equal(paid.paidDate, '2026-06-15');
    assert.equal(paid.voucherNumber, 'UNC-088');
    assert.equal(paid.paidByName, 'Kế toán B');

    assert.equal(getPendingBonusSettlementCount([{ ...project, bonusSettlement: paid }]), 0);

    // Rebuilding keeps PAID status and historical payout metadata
    const rebuilt = buildProjectBonusSettlement(
      { ...project, bonusSettlement: paid },
      users,
      { id: admin.id, name: admin.name },
      '2026-06-20T00:00:00.000Z'
    );
    assert.equal(rebuilt.status, 'PAID');
    assert.equal(rebuilt.voucherNumber, 'UNC-088');
  });

  it('computes live settlement fallback for legacy completed projects without stored bonusSettlement', () => {
    const legacyCompleted = makeBaseProject({
      stage: 'COMPLETED',
      completedDate: '2026-05-01',
      bonusSettlement: undefined,
    });
    const resolved = resolveBonusSettlementForDisplay(legacyCompleted, users);
    assert.equal(resolved.projectId, legacyCompleted.id);
    assert.equal(resolved.status, 'PENDING_PAYOUT');
    assert.ok(resolved.rows.length > 0);
  });

  it('defaults TNCN to 0% on new/unpaid settlements and recalculates net & totals via applyUpdateBonusMemberTncn', () => {
    const project = makeBaseProject({
      stage: 'COMPLETED',
      completedDate: '2026-06-10',
    });
    const snapshot = buildProjectBonusSettlement(project, users, {
      id: admin.id,
      name: admin.name,
    });
    assert.ok(snapshot.rows.length > 0);
    for (const row of snapshot.rows) {
      assert.equal(row.tncnPercent, 0);
      assert.equal(row.tncnConfirmed, false);
      assert.equal(row.tncnAmount, 0);
      assert.equal(row.netBonus, Math.max(0, row.grossBonus - row.penaltyTotal));
    }

    const target = snapshot.rows[0];
    const updated10 = applyUpdateBonusMemberTncn(snapshot, target.slotKey, 10);
    const updatedRow10 = updated10.rows.find((r) => r.slotKey === target.slotKey)!;
    const expectedTax10 = Math.round(target.grossBonus * 0.1);
    assert.equal(updatedRow10.tncnPercent, 10);
    assert.equal(updatedRow10.tncnConfirmed, true);
    assert.equal(updatedRow10.tncnAmount, expectedTax10);
    assert.equal(
      updatedRow10.netBonus,
      Math.max(0, target.grossBonus - expectedTax10 - target.penaltyTotal)
    );
    assert.equal(
      updated10.totalNetPayable,
      updated10.rows.reduce((s, r) => s + r.netBonus, 0)
    );

    const updated5 = applyUpdateBonusMemberTncn(updated10, target.slotKey, 5);
    assert.equal(updated5.rows.find((r) => r.slotKey === target.slotKey)!.tncnPercent, 5);

    const clampedLow = applyUpdateBonusMemberTncn(updated5, target.slotKey, -5);
    assert.equal(clampedLow.rows.find((r) => r.slotKey === target.slotKey)!.tncnPercent, 0);
    assert.equal(clampedLow.rows.find((r) => r.slotKey === target.slotKey)!.tncnConfirmed, true);
    assert.equal(clampedLow.rows.find((r) => r.slotKey === target.slotKey)!.tncnAmount, 0);

    const clampedHigh = applyUpdateBonusMemberTncn(updated5, target.slotKey, 150);
    assert.equal(clampedHigh.rows.find((r) => r.slotKey === target.slotKey)!.tncnPercent, 100);
    assert.equal(clampedHigh.rows.find((r) => r.slotKey === target.slotKey)!.netBonus, 0);
  });
});
