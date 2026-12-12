import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMemberRemovalAndHandover,
  applyUpdateDepartedMemberBonusDecision,
  calculateMemberHandoverPreview,
  canRemoveAndHandoverMember,
  getProjectActualProgressPercent,
} from './memberHandover';
import { calculateBonusDistribution, getPersonalBonusForUser } from './calculations';
import { validateBonusSharesTotal } from './bonusShares';
import { AcceptanceRecord, Project, UserAccount } from '../types/nikkoh';

function makeUser(overrides: Partial<UserAccount> & { id: string; name: string; role: UserAccount['role'] }): UserAccount {
  return {
    email: `${overrides.id}@nikkoh.vn`,
    passwordHash: 'hash',
    status: 'ACTIVE',
    createdBy: 'u-admin',
    createdAt: '2026-01-01T00:00:00.000Z',
    phone: '0900000000',
    salary: 20_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 3,
    specialty: 'Fit-out',
    personalTaxRate: 10,
    ...overrides,
  };
}

function makeFixture() {
  const admin = makeUser({ id: 'u-admin', name: 'Nguyễn Văn An', role: 'SUPER_ADMIN' });
  const director = makeUser({ id: 'u-gd', name: 'Trần Minh Đức', role: 'PROJECT_DIRECTOR' });
  const pm = makeUser({ id: 'u-pm', name: 'Lê Hoàng Nam', role: 'PM' });
  const gsOld = makeUser({ id: 'u-gs-1', name: 'Phạm Quốc Bảo', role: 'SITE_SUPERVISOR' });
  const gsNew = makeUser({ id: 'u-gs-2', name: 'Đỗ Tuấn Kiệt', role: 'SITE_SUPERVISOR' });
  const qs = makeUser({ id: 'u-qs', name: 'Ngô Thị Hạnh', role: 'QS' });
  const kt = makeUser({ id: 'u-kt', name: 'Vũ Thu Trang', role: 'ACCOUNTANT' });

  const users = [admin, director, pm, gsOld, gsNew, qs, kt];

  const project: Project = {
    id: 'p-1',
    code: 'NK-2026-01',
    name: 'Văn phòng Lumina Tower',
    client: 'Lumina Corp',
    location: 'Quận 1, TP.HCM',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    contractValue: 4_000_000_000,
    estimatedSubcontractorCost: 2_000_000_000,
    estimatedMaterialCost: 800_000_000,
    managementCost: 150_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 25,
    bonusPoolRate: 10, // Net profit = 1B -> Bonus pool = 100,000,000 VND
    suppliers: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: director.id,
    createdByRole: 'PROJECT_DIRECTOR',
    stage: 'IN_EXECUTION',
    directorId: director.id,
    rejectedDirectorIds: [],
    teamMemberIds: [director.id, pm.id, gsOld.id, qs.id, kt.id],
    leadPmId: pm.id,
    questSlots: [
      {
        role: 'SITE_SUPERVISOR',
        requiredCount: 1,
        claimedUserIds: [gsOld.id],
        openedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp-base-3b',
        category: 'Thầu phụ thi công',
        description: 'Chi phí thi công dự án',
        preTaxAmount: 3_000_000_000,
        vatPercent: 0,
        tncnPercent: 0,
        enteredBy: 'Kế toán',
        enteredByRole: 'ACCOUNTANT',
        attachmentName: 'cp-3b.pdf',
        date: '2026-02-01',
      },
    ],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-01',
      revision: 'R0',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'IFC',
      contactPerson: 'An',
    },
    samples: [],
    scheduleTasks: [
      {
        id: 't-1',
        wbs: '1.1',
        name: 'Thi công phần thô',
        plannedStart: '2026-01-05',
        plannedEnd: '2026-02-15',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'Giám sát',
        assigneeUserId: gsOld.id,
        assigneeUserName: gsOld.name,
      },
      {
        id: 't-2',
        wbs: '1.2',
        name: 'Lắp đặt MEP & trần thạch cao',
        plannedStart: '2026-02-16',
        plannedEnd: '2026-04-01',
        plannedProgress: 50,
        actualProgress: 20,
        assigneeRole: 'Giám sát',
        assigneeUserId: gsOld.id,
        assigneeUserName: gsOld.name,
      },
      {
        id: 't-3',
        wbs: '1.3',
        name: 'Sơn bả hoàn thiện',
        plannedStart: '2026-04-02',
        plannedEnd: '2026-05-15',
        plannedProgress: 0,
        actualProgress: 0,
        assigneeRole: 'PM',
        assigneeUserId: pm.id,
        assigneeUserName: pm.name,
      },
    ],
    warrantyIncidents: [
      {
        id: 'w-1',
        title: 'Thấm nhẹ khu vệ sinh',
        description: 'Cần xử lý lại silicone',
        severity: 'Trung bình',
        status: 'Đang xử lý',
        reportedByName: 'CĐT',
        reportedAt: '2026-03-01',
        assignedSupervisorId: gsOld.id,
        assignedSupervisorName: gsOld.name,
        photoUrls: [],
      },
      {
        id: 'w-2',
        title: 'Lỗi công tắc tầng 2',
        description: 'Đã xong',
        severity: 'Nhẹ',
        status: 'Đã hoàn thành',
        reportedByName: 'CĐT',
        reportedAt: '2026-02-10',
        assignedSupervisorId: gsOld.id,
        assignedSupervisorName: gsOld.name,
        photoUrls: [],
      },
    ],
    handoverAccepted: false,
    customBonusShares: [
      { userId: director.id, role: 'PROJECT_DIRECTOR', sharePercent: 35 },
      { userId: pm.id, role: 'PM', sharePercent: 25 },
      { userId: gsOld.id, role: 'SITE_SUPERVISOR', sharePercent: 20 },
      { userId: qs.id, role: 'QS', sharePercent: 10 },
      { userId: kt.id, role: 'ACCOUNTANT', sharePercent: 10 },
    ],
    customBonusReservePercent: 0,
  };

  const acceptanceRecords: AcceptanceRecord[] = [
    {
      id: 'acc-1',
      projectId: project.id,
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Hệ thống MEP & PCCC',
      title: 'Nghiệm thu ống đồng điều hòa',
      status: 'Chờ nghiệm thu',
      checklist: [],
      photoUrls: [],
      createdById: gsOld.id,
      createdByName: gsOld.name,
      date: '2026-03-02',
      note: 'Chờ kiểm tra áp lực',
    },
    {
      id: 'acc-2',
      projectId: project.id,
      type: 'NGHIEM_THU_HANG_MUC',
      category: 'Phá dỡ & Che chắn',
      title: 'Nghiệm thu phá dỡ',
      status: 'Đạt',
      checklist: [],
      photoUrls: [],
      createdById: gsOld.id,
      createdByName: gsOld.name,
      date: '2026-01-20',
      note: 'Đạt yêu cầu',
    },
  ];

  return { admin, director, pm, gsOld, gsNew, qs, kt, users, project, acceptanceRecords };
}

test('permission: only SUPER_ADMIN and createdById can remove & handover members', () => {
  const { admin, director, pm, gsOld, project } = makeFixture();
  assert.equal(canRemoveAndHandoverMember(admin, project), true);
  assert.equal(canRemoveAndHandoverMember(director, project), true); // createdById
  assert.equal(canRemoveAndHandoverMember(pm, project), false);
  assert.equal(canRemoveAndHandoverMember(gsOld, project), false);
});

test('preview calculates average progress, prorated bonus, and open workload counts accurately', () => {
  const { users, project, acceptanceRecords, gsOld } = makeFixture();
  // Avg progress = (100 + 20 + 0) / 3 = 40%
  assert.equal(getProjectActualProgressPercent(project), 40);

  const preview = calculateMemberHandoverPreview(project, users, acceptanceRecords, gsOld.id);
  assert.equal(preview.projectProgressPercent, 40);
  assert.equal(preview.outgoingSharePercent, 20);
  assert.equal(preview.totalBonusPoolAmount, 100_000_000);
  assert.equal(preview.expectedBonusGross, 20_000_000);
  assert.equal(preview.proratedBonusAmount, 8_000_000); // 40% of 20M
  assert.equal(preview.openTaskCount, 1); // only t-2 (<100%), not t-1 (100%)
  assert.equal(preview.openWarrantyCount, 1); // only w-1 (Đang xử lý), not w-2 (Đã hoàn thành)
  assert.equal(preview.openAcceptanceCount, 1); // only acc-1 (Chờ nghiệm thu), not acc-2 (Đạt)
});

test('Option A (KEEP_BY_PROGRESS): transfers workload, locks prorated bonus, balances total pool 100%', () => {
  const { admin, users, project, acceptanceRecords, gsOld, gsNew } = makeFixture();
  const res = applyMemberRemovalAndHandover(
    project,
    users,
    acceptanceRecords,
    admin,
    {
      outgoingUserId: gsOld.id,
      replacementUserId: gsNew.id,
      reasonCategory: 'Nhân sự nghỉ việc',
      decision: 'KEEP_BY_PROGRESS',
      handoverNote: 'Bàn giao toàn bộ hồ sơ MEP & chống thấm',
    },
    '2026-03-05T10:00:00.000Z'
  );

  assert.equal(res.ok, true);
  assert.ok(res.project);
  assert.ok(res.record);

  const updated = res.project!;
  // Team membership updated
  assert.equal(updated.teamMemberIds.includes(gsOld.id), false);
  assert.equal(updated.teamMemberIds.includes(gsNew.id), true);

  // Open schedule task transferred, completed task preserved
  const t1 = updated.scheduleTasks.find((t) => t.id === 't-1')!;
  const t2 = updated.scheduleTasks.find((t) => t.id === 't-2')!;
  assert.equal(t1.assigneeUserId, gsOld.id);
  assert.equal(t2.assigneeUserId, gsNew.id);
  assert.equal(t2.assigneeUserName, gsNew.name);

  // Open warranty incident transferred, completed incident untouched
  const w1 = updated.warrantyIncidents!.find((w) => w.id === 'w-1')!;
  const w2 = updated.warrantyIncidents!.find((w) => w.id === 'w-2')!;
  assert.equal(w1.assignedSupervisorId, gsNew.id);
  assert.equal(w2.assignedSupervisorId, gsOld.id);

  // Open acceptance record transferred
  assert.equal(res.updatedAcceptanceRecords?.length, 1);
  assert.equal(res.updatedAcceptanceRecords![0].id, 'acc-1');
  assert.equal(res.updatedAcceptanceRecords![0].createdById, gsNew.id);

  // Active bonus shares still sum to exactly 100% and gsNew inherited 20%
  const validation = validateBonusSharesTotal(
    updated.customBonusShares!,
    updated.customBonusReservePercent ?? 0
  );
  assert.equal(validation.isValid, true);
  const gsNewShare = updated.customBonusShares!.find((s) => s.userId === gsNew.id);
  assert.equal(gsNewShare?.sharePercent, 20);

  // Bonus distribution math balances exact 100,000,000 VND pool
  const bonus = calculateBonusDistribution(updated, users, '2026-03-05');
  assert.equal(bonus.bonusPoolAmount, 100_000_000);
  assert.equal(bonus.totalDepartedFixedBonus, 8_000_000);
  assert.equal(bonus.activeDistributablePool, 92_000_000);

  const departedRow = bonus.rows.find((r) => r.isDeparted && r.userId === gsOld.id);
  assert.ok(departedRow);
  assert.equal(departedRow!.roleLabel, 'Đã rời dự án (Chốt tại 40% tiến độ)');
  assert.equal(departedRow!.grossBonus, 8_000_000);
  assert.equal(departedRow!.tncnAmount, 800_000);
  assert.equal(departedRow!.netBonus, 7_200_000);

  const totalGrossDistributed = bonus.rows.reduce((sum, r) => sum + r.grossBonus, 0);
  assert.equal(totalGrossDistributed, 100_000_000);

  // Replacement member gets 20% of remaining 92,000,000 = 18,400,000 gross
  const gsNewRow = bonus.rows.find((r) => !r.isDeparted && r.userId === gsNew.id);
  assert.equal(gsNewRow?.grossBonus, 18_400_000);

  // Departed user personal bonus query resolves cleanly to their settled amount
  const personalDeparted = getPersonalBonusForUser(bonus, updated, gsOld);
  assert.equal(personalDeparted.netBonus, 7_200_000);
});

test('Option B (ZERO_OUT) & post-handover editing between Option A and Option B', () => {
  const { director, users, project, acceptanceRecords, gsOld, gsNew } = makeFixture();
  const res = applyMemberRemovalAndHandover(
    project,
    users,
    acceptanceRecords,
    director, // createdById allowed
    {
      outgoingUserId: gsOld.id,
      replacementUserId: gsNew.id,
      reasonCategory: 'Không đáp ứng tiến độ/chất lượng',
      decision: 'ZERO_OUT',
      handoverNote: 'Chấm dứt tham gia do vi phạm chất lượng',
    },
    '2026-03-05T10:00:00.000Z'
  );

  assert.equal(res.ok, true);
  const updatedZero = res.project!;
  const bonusZero = calculateBonusDistribution(updatedZero, users, '2026-03-05');
  assert.equal(bonusZero.totalDepartedFixedBonus, 0);
  assert.equal(bonusZero.activeDistributablePool, 100_000_000);

  const gsNewRowZero = bonusZero.rows.find((r) => !r.isDeparted && r.userId === gsNew.id);
  assert.equal(gsNewRowZero?.grossBonus, 20_000_000); // Full 20% of 100M

  const departedZeroRow = bonusZero.rows.find((r) => r.isDeparted && r.userId === gsOld.id);
  assert.equal(departedZeroRow?.grossBonus, 0);
  assert.equal(departedZeroRow?.netBonus, 0);

  // Later edit decision back to Option A (KEEP_BY_PROGRESS)
  const editRes = applyUpdateDepartedMemberBonusDecision(
    updatedZero,
    users,
    director,
    res.record!.id,
    'KEEP_BY_PROGRESS',
    'Giám đốc phê duyệt giữ lại thưởng theo tiến độ 40%'
  );
  assert.equal(editRes.ok, true);
  const bonusReverted = calculateBonusDistribution(editRes.project!, users, '2026-03-05');
  assert.equal(bonusReverted.totalDepartedFixedBonus, 8_000_000);
  assert.equal(bonusReverted.activeDistributablePool, 92_000_000);
  assert.equal(
    bonusReverted.rows.reduce((sum, r) => sum + r.grossBonus, 0),
    100_000_000
  );
});

test('replacing leadPmId transfers leadPmId and rejects unauthorized actors or missing custom reason', () => {
  const { admin, pm, gsNew, users, project, acceptanceRecords } = makeFixture();
  // Unauthorized PM cannot remove another member
  const denied = applyMemberRemovalAndHandover(project, users, acceptanceRecords, pm, {
    outgoingUserId: gsNew.id,
    replacementUserId: pm.id,
    reasonCategory: 'Nhân sự nghỉ việc',
    decision: 'ZERO_OUT',
  });
  assert.equal(denied.ok, false);

  // Missing custom reason when "Lý do khác"
  const badReason = applyMemberRemovalAndHandover(project, users, acceptanceRecords, admin, {
    outgoingUserId: pm.id,
    replacementUserId: gsNew.id,
    reasonCategory: 'Lý do khác',
    customReason: '   ',
    decision: 'ZERO_OUT',
  });
  assert.equal(badReason.ok, false);

  // Replacing leadPmId updates leadPmId cleanly
  const pmHandover = applyMemberRemovalAndHandover(project, users, acceptanceRecords, admin, {
    outgoingUserId: pm.id,
    replacementUserId: gsNew.id,
    reasonCategory: 'Điều chuyển công tác',
    decision: 'KEEP_BY_PROGRESS',
  });
  assert.equal(pmHandover.ok, true);
  assert.equal(pmHandover.project!.leadPmId, gsNew.id);
});
