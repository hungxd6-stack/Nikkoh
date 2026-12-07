import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project, RoleId, UserAccount } from '../types/nikkoh';
import {
  createFieldPoProposal,
  requestFieldPoProposalSupplement,
  resubmitFieldPoProposal,
  reviewFieldPoProposalByPm,
} from './siteSupervisorWorkflow';
import {
  evaluatePurchaseOrdersTabAlerts,
  evaluateWorkspaceTabPendingCounts,
} from './projectAlerts';
import { buildUnifiedPoTableRows } from './poUnifiedTable';
import { resolveNotificationNavigationTarget } from './notificationNavigation';

function makeUser(id: string, name: string, role: RoleId): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    passwordHash: 'hash',
    role,
    status: 'ACTIVE',
    phone: '0901111111',
    createdBy: 'u-dir-1',
    createdAt: '2026-01-01T00:00:00Z',
    salary: 15_000_000,
    onTimeRate: 100,
  } as unknown as UserAccount;
}

const supervisorUser = makeUser('u-gs-1', 'Giám sát An', 'SITE_SUPERVISOR');
const pmUser = makeUser('u-pm-1', 'Trần Tăng Cường', 'PM');
const purchasingUser = makeUser('u-pur-1', 'Purchasing Lan', 'PURCHASING');
const accountantUser = makeUser('u-acct-1', 'Kế toán Hoa', 'ACCOUNTANT');
const directorUser = makeUser('u-dir-1', 'Giám đốc Minh', 'SUPER_ADMIN');

const allUsers = [supervisorUser, pmUser, purchasingUser, accountantUser, directorUser];

function makeBaseProject(): Project {
  return {
    id: 'prj-fpo-test',
    code: 'NKH-26-FPO',
    name: 'Dự án Test Luồng Giám sát -> PM -> Purchasing',
    clientName: 'Khách hàng Test',
    clientPhone: '0909999999',
    address: 'Hà Nội',
    contractValue: 1_000_000_000,
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    status: 'IN_PROGRESS',
    leadPmId: pmUser.id,
    createdById: pmUser.id,
    createdAt: '2026-01-01T00:00:00Z',
    teamMemberIds: [pmUser.id, supervisorUser.id, purchasingUser.id, accountantUser.id],
    questSlots: [
      { role: 'PM', requiredCount: 1, claimedUserIds: [pmUser.id] },
      { role: 'SITE_SUPERVISOR', requiredCount: 1, claimedUserIds: [supervisorUser.id] },
      { role: 'PURCHASING', requiredCount: 1, claimedUserIds: [purchasingUser.id] },
      { role: 'ACCOUNTANT', requiredCount: 1, claimedUserIds: [accountantUser.id] },
    ],
    isQuestClosed: true,
    contractors: [],
    contractVariations: [],
    variations: [],
    budgetItems: [],
    milestones: [],
    requisitions: [],
    purchaseOrders: [],
    paymentRequests: [],
    fieldPoProposals: [],
    expenses: [],
    materials: [],
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    defectItems: [],
    warrantyIncidents: [],
    kt02Entries: [],
    siteAdvances: [
      {
        id: 'adv-1',
        code: 'TU-01',
        projectId: 'prj-fpo-test',
        description: 'Tạm ứng công trường đợt 1',
        requestedAmount: 20_000_000,
        disbursedAmount: 20_000_000,
        neededDate: '2026-02-01',
        disbursedDate: '2026-02-02',
        status: 'DISBURSED_OPEN',
        createdById: supervisorUser.id,
        createdByName: supervisorUser.name,
        createdAt: '2026-02-01T00:00:00Z',
        updatedAt: '2026-02-02T00:00:00Z',
      },
    ],
  } as unknown as Project;
}

const samplePayload = {
  targetType: 'LABOR' as const,
  partnerName: 'NGUYỄN VĂN NAM',
  workScope: 'Thi công sơn bả tường tầng 1',
  amount: 10_000_000,
  phone: '0988123456',
  idCardNumber: '001090012345',
  idCardFrontUrl: 'https://cdn.example.com/front.jpg',
  idCardBackUrl: 'https://cdn.example.com/back.jpg',
  quotationUrl: 'https://cdn.example.com/quote.pdf',
  quotationName: 'bao-gia-nam.pdf',
  hasInvoice: false,
  isPaidFromAdvance: false,
};

test('1. Supervisor submission MUST enter PENDING_PM_APPROVAL (never skip PM to Purchasing)', () => {
  const project = makeBaseProject();
  const res = createFieldPoProposal(project, supervisorUser, samplePayload, '2026-03-01T08:00:00Z');
  assert.equal(res.ok, true);
  assert.ok(res.proposal);
  assert.equal(res.proposal.status, 'PENDING_PM_APPROVAL');
  assert.equal(res.proposal.quotationUrl, 'https://cdn.example.com/quote.pdf');
  assert.equal(res.proposal.history?.length, 1);

  const projectWithProposal: Project = {
    ...project,
    fieldPoProposals: res.proposals,
  };

  // Badge counts: Lead PM sees red badge = 1, Purchasing & Accountant see 0!
  const pmCounts = evaluateWorkspaceTabPendingCounts(projectWithProposal, pmUser, [], '2026-03-01', allUsers);
  const purchCounts = evaluateWorkspaceTabPendingCounts(projectWithProposal, purchasingUser, [], '2026-03-01', allUsers);
  const acctCounts = evaluateWorkspaceTabPendingCounts(projectWithProposal, accountantUser, [], '2026-03-01', allUsers);
  const supCounts = evaluateWorkspaceTabPendingCounts(projectWithProposal, supervisorUser, [], '2026-03-01', allUsers);

  assert.equal(pmCounts.purchaseOrders, 1);
  assert.equal(purchCounts.purchaseOrders, 0);
  assert.equal(acctCounts.purchaseOrders, 0);
  assert.equal(supCounts.purchaseOrders, 0);

  // Supervisor, PM, Purchasing, Accountant all see the row in Unified PO Table
  const supRows = buildUnifiedPoTableRows(projectWithProposal, supervisorUser);
  const pmRows = buildUnifiedPoTableRows(projectWithProposal, pmUser);
  assert.equal(supRows.length, 1);
  assert.equal(supRows[0].kind, 'FIELD_PROPOSAL');
  assert.equal(supRows[0].partnerName, 'NGUYỄN VĂN NAM');
  assert.equal(pmRows.length, 1);
  assert.equal(pmRows[0].isWaitingPurchasing, false);
});

test('2. PM approves proposal -> moves to PENDING_PURCHASING, clears PM badge, lights up Purchasing badge', () => {
  const project = makeBaseProject();
  const created = createFieldPoProposal(project, supervisorUser, samplePayload);
  assert.equal(created.ok, true);
  const p1: Project = { ...project, fieldPoProposals: created.proposals };

  // Unauthorized role (Purchasing) cannot approve PM gate
  const badApprove = reviewFieldPoProposalByPm(p1, purchasingUser, created.proposal!.id, 'APPROVE');
  assert.equal(badApprove.ok, false);

  // Lead PM approves
  const approved = reviewFieldPoProposalByPm(p1, pmUser, created.proposal!.id, 'APPROVE', 'Đồng ý đơn giá');
  assert.equal(approved.ok, true);
  assert.equal(approved.proposal!.status, 'PENDING_PURCHASING');
  assert.equal(approved.proposal!.pmReviewedById, pmUser.id);
  assert.equal(approved.proposal!.history?.length, 2);

  const p2: Project = { ...p1, fieldPoProposals: approved.proposals };
  assert.equal(evaluateWorkspaceTabPendingCounts(p2, pmUser, [], '2026-03-01', allUsers).purchaseOrders, 0);
  assert.equal(evaluateWorkspaceTabPendingCounts(p2, purchasingUser, [], '2026-03-01', allUsers).purchaseOrders, 1);
});

test('3. PM requests revision -> moves to PM_REVISION_REQUESTED, lights up Supervisor badge & alert, Supervisor resubmits back to PENDING_PM_APPROVAL', () => {
  const project = makeBaseProject();
  const created = createFieldPoProposal(project, supervisorUser, samplePayload);
  assert.equal(created.ok, true);
  const p1: Project = { ...project, fieldPoProposals: created.proposals };

  // Reason is mandatory
  const emptyReason = reviewFieldPoProposalByPm(p1, pmUser, created.proposal!.id, 'REQUEST_REVISION', '   ');
  assert.equal(emptyReason.ok, false);

  // PM requests revision with reason
  const rev = reviewFieldPoProposalByPm(
    p1,
    pmUser,
    created.proposal!.id,
    'REQUEST_REVISION',
    'Đơn giá cao hơn dự toán 15%, đề nghị thương lượng lại'
  );
  assert.equal(rev.ok, true);
  assert.equal(rev.proposal!.status, 'PM_REVISION_REQUESTED');
  assert.equal(
    rev.proposal!.pmRevisionReason,
    'Đơn giá cao hơn dự toán 15%, đề nghị thương lượng lại'
  );

  const p2: Project = { ...p1, fieldPoProposals: rev.proposals };
  assert.equal(evaluateWorkspaceTabPendingCounts(p2, supervisorUser, [], '2026-03-01', allUsers).purchaseOrders, 1);
  const supAlerts = evaluatePurchaseOrdersTabAlerts(p2, supervisorUser);
  assert.equal(supAlerts.length, 1);
  assert.equal(supAlerts[0].targetDomId, `alert-target-field-proposal-${created.proposal!.id}`);

  // Supervisor edits & resubmits -> returns to PENDING_PM_APPROVAL
  const resub = resubmitFieldPoProposal(p2, supervisorUser, created.proposal!.id, {
    ...samplePayload,
    amount: 8_500_000,
  });
  assert.equal(resub.ok, true);
  assert.equal(resub.proposal!.status, 'PENDING_PM_APPROVAL');
  assert.equal(resub.proposal!.amount, 8_500_000);
  assert.equal(resub.proposal!.pmRevisionReason, undefined);

  const p3: Project = { ...p2, fieldPoProposals: resub.proposals };
  assert.equal(evaluateWorkspaceTabPendingCounts(p3, supervisorUser, [], '2026-03-01', allUsers).purchaseOrders, 0);
  assert.equal(evaluateWorkspaceTabPendingCounts(p3, pmUser, [], '2026-03-01', allUsers).purchaseOrders, 1);
});

test('4. Purchasing requests BỔ SUNG -> moves to NEEDS_SUPPLEMENT, alerts Supervisor & PM, Supervisor resubmits directly back to PENDING_PURCHASING', () => {
  const project = makeBaseProject();
  const created = createFieldPoProposal(project, supervisorUser, samplePayload);
  assert.equal(created.ok, true);
  const p1: Project = { ...project, fieldPoProposals: created.proposals };
  const approved = reviewFieldPoProposalByPm(p1, pmUser, created.proposal!.id, 'APPROVE');
  const p2: Project = { ...p1, fieldPoProposals: approved.proposals };

  const supp = requestFieldPoProposalSupplement(
    p2,
    purchasingUser,
    created.proposal!.id,
    ['Thông tin tài khoản ngân hàng'],
    'Bổ sung số tài khoản chủ tổ thợ',
    allUsers
  );
  assert.equal(supp.ok, true);
  assert.equal(supp.proposal!.status, 'NEEDS_SUPPLEMENT');
  assert.deepEqual(supp.proposal!.missingFields, ['Thông tin tài khoản ngân hàng']);

  const p3: Project = { ...p2, fieldPoProposals: supp.proposals };
  assert.equal(evaluateWorkspaceTabPendingCounts(p3, supervisorUser, [], '2026-03-01', allUsers).purchaseOrders, 1);
  assert.equal(evaluateWorkspaceTabPendingCounts(p3, pmUser, [], '2026-03-01', allUsers).purchaseOrders, 1);
  assert.equal(evaluateWorkspaceTabPendingCounts(p3, purchasingUser, [], '2026-03-01', allUsers).purchaseOrders, 0);

  // Resubmitting after Purchasing BỔ SUNG goes back straight to PENDING_PURCHASING
  const resub = resubmitFieldPoProposal(p3, supervisorUser, created.proposal!.id, {
    ...samplePayload,
    bankAccountNumber: '19033338888',
    bankName: 'Techcombank',
  });
  assert.equal(resub.ok, true);
  assert.equal(resub.proposal!.status, 'PENDING_PURCHASING');
  assert.equal(resub.proposal!.bankAccountNumber, '19033338888');
  assert.deepEqual(resub.proposal!.missingFields, []);
});

test('5. Accountant PO delegation auto-fallback lights up Accountant badge ONLY after PM approves', () => {
  const base = makeBaseProject();
  // Remove purchasing from project team and company active users
  const projectNoPurchasing: Project = {
    ...base,
    teamMemberIds: base.teamMemberIds.filter((id) => id !== purchasingUser.id),
    questSlots: base.questSlots.map((slot) =>
      slot.role === 'PURCHASING' ? { ...slot, claimedUserIds: [] } : slot
    ),
  };
  const usersNoPurchasing = allUsers.filter((u) => u.role !== 'PURCHASING');

  const created = createFieldPoProposal(projectNoPurchasing, supervisorUser, samplePayload);
  assert.equal(created.ok, true);
  const p1: Project = { ...projectNoPurchasing, fieldPoProposals: created.proposals };

  // Before PM approval: Delegated Accountant badge is 0
  assert.equal(
    evaluateWorkspaceTabPendingCounts(p1, accountantUser, [], '2026-03-01', usersNoPurchasing).purchaseOrders,
    0
  );

  // After PM approval: Delegated Accountant badge becomes 1
  const approved = reviewFieldPoProposalByPm(p1, pmUser, created.proposal!.id, 'APPROVE');
  const p2: Project = { ...p1, fieldPoProposals: approved.proposals };
  assert.equal(
    evaluateWorkspaceTabPendingCounts(p2, accountantUser, [], '2026-03-01', usersNoPurchasing).purchaseOrders,
    1
  );
});

test('6. Notification deep-link resolves directly to OPEN_FIELD_PROPOSAL for proposal notifications', () => {
  const project = makeBaseProject();
  const created = createFieldPoProposal(project, supervisorUser, samplePayload);
  assert.equal(created.ok, true);
  const p1: Project = { ...project, fieldPoProposals: created.proposals };

  const target = resolveNotificationNavigationTarget(
    {
      id: `n-field-po-pm-approve-${created.proposal!.id}`,
      title: `Đề xuất Tổ thợ / Vật tư ngoài chờ PM phê duyệt — ${project.code}`,
      message: `Giám sát An gửi đề xuất "NGUYỄN VĂN NAM" chờ PM duyệt`,
      type: 'warning',
      targetRoles: ['PM'],
      projectId: project.id,
      targetTab: 'purchaseOrders',
      targetEntityId: created.proposal!.id,
      targetSubTab: 'PO',
      createdAt: '2026-03-01T08:00:00Z',
      read: false,
    },
    p1
  );

  assert.equal(target.targetTab, 'purchaseOrders');
  assert.equal(target.actionKind, 'OPEN_FIELD_PROPOSAL');
  assert.equal(target.targetEntityId, created.proposal!.id);
});
