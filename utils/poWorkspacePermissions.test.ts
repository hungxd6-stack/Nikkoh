import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditOrDeletePoContract,
  canPmOrSupervisorSupplementPo,
  canUserOpenPoInWorkspace,
  getAccountantPoDelegationInfo,
  isAccountantPoDelegated,
} from './permissions';
import { evaluateWorkspaceTabPendingCounts } from './projectAlerts';
import { Project, RoleId, UserAccount } from '../types/nikkoh';

test('canEditOrDeletePoContract allows ONLY PURCHASING and SUPER_ADMIN when unpaid', () => {
  const allRoles: RoleId[] = [
    'SUPER_ADMIN',
    'PURCHASING',
    'PROJECT_DIRECTOR',
    'PM',
    'SITE_SUPERVISOR',
    'ACCOUNTANT',
    'QS',
    'ADMIN',
    'CLIENT_OWNER',
    'CLIENT_DESIGNER',
    'CLIENT_CONSULTANT',
  ];

  for (const role of allRoles) {
    const expectedUnpaid = role === 'PURCHASING' || role === 'SUPER_ADMIN';
    assert.equal(
      canEditOrDeletePoContract({ role }, false),
      expectedUnpaid,
      `role=${role} unpaid`
    );
    assert.equal(
      canEditOrDeletePoContract({ role }, true),
      false,
      `role=${role} paid must be locked`
    );
  }
});

test('canUserOpenPoInWorkspace blocks SITE_SUPERVISOR from SUBCONTRACTOR and blocks external clients', () => {
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'SITE_SUPERVISOR' }, { partnerType: 'LABOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'SITE_SUPERVISOR' }, { partnerType: 'SUPPLIER' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace(
      { role: 'SITE_SUPERVISOR' },
      { partnerType: 'SUBCONTRACTOR' }
    ),
    false
  );

  assert.equal(
    canUserOpenPoInWorkspace({ role: 'PM' }, { partnerType: 'SUBCONTRACTOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'ACCOUNTANT' }, { partnerType: 'SUBCONTRACTOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'CLIENT_OWNER' }, { partnerType: 'LABOR' }),
    false
  );
});

test('canPmOrSupervisorSupplementPo unlocks ONLY when NEEDS_INFO has requested fields and PO is unpaid', () => {
  const needsInfoPo = {
    proposalStatus: 'NEEDS_INFO' as const,
    missingInfoRequest: {
      fields: ['BANK_INFO' as const],
      note: 'Bổ sung số tài khoản',
      requestedById: 'u-pur',
      requestedByName: 'Purchasing',
      requestedAt: '2026-12-06T00:00:00Z',
    },
  };
  const readyPo = {
    proposalStatus: 'READY' as const,
    missingInfoRequest: undefined,
  };

  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, needsInfoPo, false), true);
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'SITE_SUPERVISOR' }, needsInfoPo, false),
    true
  );
  // Paid -> locked even if NEEDS_INFO
  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, needsInfoPo, true), false);
  // Not NEEDS_INFO -> read-only
  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, readyPo, false), false);
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'SITE_SUPERVISOR' }, readyPo, false),
    false
  );
  // Other roles do not use PM/Supervisor supplement bar
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'ACCOUNTANT' }, needsInfoPo, false),
    false
  );
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'PROJECT_DIRECTOR' }, needsInfoPo, false),
    false
  );
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'PURCHASING' }, needsInfoPo, false),
    false
  );
});

const mkStaff = (
  id: string,
  role: UserAccount['role'],
  status: UserAccount['status'] = 'ACTIVE'
): UserAccount => ({
  id,
  name: id,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status,
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 20_000_000,
  onTimeRate: 95,
  qaScore: 95,
  completedCount: 1,
  specialty: 'Interior',
});

const mkDelegationProject = (overrides: Partial<Project> = {}): Project => ({
  id: 'p-del',
  code: 'NK-2026-DEL',
  name: 'Dự án kiểm thử kiêm nhiệm PO',
  client: 'Nikkoh Client',
  location: 'Hà Nội',
  startDate: '2026-11-01',
  endDate: '2026-12-30',
  contractValue: 800_000_000,
  estimatedSubcontractorCost: 300_000_000,
  suppliers: [],
  estimatedMaterialCost: 100_000_000,
  managementCost: 40_000_000,
  diplomaticCost: 10_000_000,
  expectedProfitMargin: 20,
  bonusPoolRate: 10,
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: 'u-sa',
  createdByRole: 'SUPER_ADMIN',
  stage: 'IN_EXECUTION',
  directorId: 'u-gd1',
  rejectedDirectorIds: [],
  teamMemberIds: ['u-gd1', 'u-pm1', 'u-acc1'],
  leadPmId: 'u-pm1',
  questSlots: [],
  expenses: [],
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'DOC-1',
    revision: 'Rev.01',
    issueDate: '2026-11-01',
    designer: 'Nikkoh',
    drawingBasis: 'ID-01',
    contactPerson: 'PM 1',
  },
  samples: [],
  scheduleTasks: [],
  handoverAccepted: false,
  ...overrides,
});

test('Accountant PO delegation activates via Auto-Fallback (no project/company Purchasing) or manual toggle, and still locks when paid', () => {
  const acc = mkStaff('u-acc1', 'ACCOUNTANT', 'ACTIVE');
  const activePur = mkStaff('u-pur1', 'PURCHASING', 'ACTIVE');
  const lockedPur = mkStaff('u-pur-off', 'PURCHASING', 'ARCHIVED');

  // Case 1: Dự án chưa có Purchasing trong đội ngũ (Auto-Fallback)
  const projNoPur = mkDelegationProject({ teamMemberIds: ['u-pm1', 'u-acc1'] });
  const info1 = getAccountantPoDelegationInfo(projNoPur, [acc, activePur]);
  assert.equal(info1.isDelegated, true);
  assert.equal(info1.isProjectMissingPurchasing, true);
  assert.equal(canEditOrDeletePoContract(acc, false, projNoPur, [acc, activePur]), true);
  // Đã thanh toán vẫn khóa cứng 100%
  assert.equal(canEditOrDeletePoContract(acc, true, projNoPur, [acc, activePur]), false);

  // Case 2: Toàn công ty không có Purchasing ACTIVE (Purchasing đã nghỉ việc / bị khóa)
  const projPurLeft = mkDelegationProject({ teamMemberIds: ['u-pm1', 'u-acc1', 'u-pur-off'] });
  const info2 = getAccountantPoDelegationInfo(projPurLeft, [acc, lockedPur]);
  assert.equal(info2.isDelegated, true);
  assert.equal(info2.isCompanyMissingPurchasing, true);
  assert.equal(canEditOrDeletePoContract(acc, false, projPurLeft, [acc, lockedPur]), true);

  // Case 3: Dự án có Purchasing ACTIVE và chưa bật công tắc -> Kế toán không được sửa PO
  const projWithActivePur = mkDelegationProject({
    teamMemberIds: ['u-pm1', 'u-acc1', 'u-pur1'],
    allowAccountantPoDelegation: false,
  });
  assert.equal(isAccountantPoDelegated(projWithActivePur, [acc, activePur]), false);
  assert.equal(
    canEditOrDeletePoContract(acc, false, projWithActivePur, [acc, activePur]),
    false
  );

  // Case 4: Bật công tắc Ủy quyền Kế toán kiêm nhiệm lập PO -> mở khóa ngay cho Kế toán
  const projManualToggle = { ...projWithActivePur, allowAccountantPoDelegation: true };
  const info4 = getAccountantPoDelegationInfo(projManualToggle, [acc, activePur]);
  assert.equal(info4.isDelegated, true);
  assert.equal(info4.isManualToggleOn, true);
  assert.equal(
    canEditOrDeletePoContract(acc, false, projManualToggle, [acc, activePur]),
    true
  );

  // Badge số tròn đỏ Tab Đặt hàng (PO) tự động nhảy sang Kế toán khi có đề xuất chờ xử lý
  const projWithProposal = mkDelegationProject({
    teamMemberIds: ['u-pm1', 'u-acc1'],
    fieldPoProposals: [
      {
        id: 'fp-1',
        projectId: 'p-del',
        targetType: 'LABOR',
        partnerName: 'Tổ thợ Điện',
        workScope: 'Đi dây điện tầng 1',
        amount: 12_000_000,
        phone: '0901234567',
        idCardNumber: '001090012345',
        idCardFrontUrl: 'https://example.com/front.jpg',
        idCardBackUrl: 'https://example.com/back.jpg',
        hasInvoice: false,
        isPaidFromAdvance: false,
        status: 'PENDING_PURCHASING',
        createdById: 'u-pm1',
        createdByName: 'PM 1',
        createdByRole: 'PM',
        createdAt: '2026-12-06T00:00:00Z',
        updatedAt: '2026-12-06T00:00:00Z',
      },
    ],
  });
  const counts = evaluateWorkspaceTabPendingCounts(
    projWithProposal,
    acc,
    [],
    '2026-12-06',
    [acc, activePur]
  );
  assert.ok(
    counts.purchaseOrders >= 1,
    `Expected delegated Accountant purchaseOrders badge >= 1, got ${counts.purchaseOrders}`
  );
});

