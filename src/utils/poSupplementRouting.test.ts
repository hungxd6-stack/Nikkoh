import test from 'node:test';
import assert from 'node:assert/strict';
import type { Project, PurchaseOrder, UserAccount } from '../types/nikkoh';
import {
  resolvePoSupplementRecipients,
  resolveThreeStepProgress,
} from './poProposalWorkflow';
import { canPmOrSupervisorSupplementPo } from './permissions';
import {
  evaluatePurchaseOrdersTabAlerts,
  evaluateWorkspaceTabPendingCounts,
} from './projectAlerts';
import { buildUnifiedPoTableRows } from './poUnifiedTable';

function isNotificationTargetedToUser(
  notif: { targetRoles: UserAccount['role'][]; targetUserIds?: string[] },
  user: Pick<UserAccount, 'id' | 'role'>
): boolean {
  if (notif.targetUserIds && notif.targetUserIds.length > 0) {
    return notif.targetUserIds.includes(user.id);
  }
  return notif.targetRoles.includes(user.role);
}

function makeUser(
  id: string,
  name: string,
  role: UserAccount['role']
): UserAccount {
  return {
    id,
    name,
    role,
    email: `${id}@nikkoh.vn`,
    phone: '0900000000',
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00Z',
    passwordHash: 'hash',
    createdBy: 'u-admin',
    salary: 15_000_000,
    onTimeRate: 100,
    qaScore: 95,
    completedCount: 5,
    specialty: 'Quản lý',
  };
}

function makePo(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id: 'po-thien-an',
    poNumber: 'PO-01/0326',
    poDate: '2026-03-01',
    partnerType: 'SUBCONTRACTOR',
    partnerCode: 'TA',
    partnerName: 'Thiên An',
    partnerAttention: 'Anh An',
    partnerAddress: 'TP.HCM',
    partnerEmail: '',
    partnerMobile: '0909123456',
    partnerTaxCode: '',
    refText: '',
    workScope: 'Thi công sơn bả nội thất',
    preTaxAmount: 100_000_000,
    vatPercent: 8,
    contractNumber: 'HĐTC-01/0326',
    installments: [
      {
        id: 'inst-1',
        label: 'Đợt 1',
        percent: 100,
        amount: 108_000_000,
        dueCondition: 'Sau nghiệm thu',
        isPaid: false,
      },
    ],
    bankAccountNumber: '',
    bankName: '',
    bankAccountHolder: '',
    startDate: '2026-03-01',
    endDate: '2026-04-01',
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    warrantyMonths: 12,
    status: 'DRAFT',
    contractStatus: 'DRAFT',
    revision: 0,
    editHistory: [],
    postCompletionEditedFields: [],
    contractPostCompletionEditedFields: [],
    createdById: 'u-pur',
    createdByName: 'Purchasing A',
    createdByRole: 'PURCHASING',
    createdAt: '2026-03-01T08:00:00Z',
    updatedAt: '2026-03-01T09:00:00Z',
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    code: 'NK-2026-01',
    name: 'Văn phòng ABC',
    clientName: 'CĐT ABC',
    location: 'TP.HCM',
    status: 'Đang thi công',
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    contractValue: 2_000_000_000,
    contractValueBeforeTax: 1_851_851_852,
    contractVatRate: 8,
    estimatedBudget: 1_400_000_000,
    actualCost: 0,
    progressPercent: 20,
    leadPmId: 'u-pm-cuong',
    directorId: 'u-dir',
    createdById: 'u-dir',
    teamMemberIds: ['u-pm-cuong', 'u-sup-1', 'u-sup-2', 'u-pur'],
    questSlots: [],
    contractors: [],
    materials: [],
    samples: [],
    scheduleTasks: [],
    expenses: [],
    contractVariations: [],
    dailyReports: [],
    purchaseOrders: [],
    paymentRequests: [],
    fieldPoProposals: [],
    kt02Entries: [],
    ...overrides,
  } as Project;
}

const pmCuong = makeUser('u-pm-cuong', 'Trần Tăng Cường', 'PM');
const otherPm = makeUser('u-pm-other', 'PM Khác', 'PM');
const sup1 = makeUser('u-sup-1', 'Giám sát 1', 'SITE_SUPERVISOR');
const sup2 = makeUser('u-sup-2', 'Giám sát 2', 'SITE_SUPERVISOR');
const dir = makeUser('u-dir', 'Giám đốc DA', 'PROJECT_DIRECTOR');
const admin = makeUser('u-admin', 'Tổng Giám đốc', 'SUPER_ADMIN');
const pur = makeUser('u-pur', 'Purchasing', 'PURCHASING');
const allUsers = [pmCuong, otherPm, sup1, sup2, dir, admin, pur];

test('Case 1 (SUBCONTRACTOR Thiên An): routes ONLY to Lead PM (Trần Tăng Cường), strictly excludes SITE_SUPERVISOR', () => {
  const po = makePo({
    partnerType: 'SUBCONTRACTOR',
    partnerName: 'Thiên An',
    proposalStatus: 'NEEDS_SUPPLEMENT',
    missingFields: ['BANK_INFO', 'CONTACT_TAX'],
    supplementNote: 'Thiếu số tài khoản và MST',
    supplementRequestedBy: 'Purchasing',
    supplementRequestedById: 'u-pur',
    supplementRequestedAt: '2026-03-02T10:00:00Z',
    createdById: 'u-pur',
    createdByRole: 'PURCHASING',
  });
  const project = makeProject({ purchaseOrders: [po] });

  const recipients = resolvePoSupplementRecipients(project, po, allUsers);
  assert.deepEqual(recipients.targetUserIds, ['u-pm-cuong']);
  assert.equal(recipients.targetRoles.includes('SITE_SUPERVISOR'), false);

  const notif = {
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
  };
  assert.equal(isNotificationTargetedToUser(notif, pmCuong), true);
  assert.equal(isNotificationTargetedToUser(notif, sup1), false);
  assert.equal(isNotificationTargetedToUser(notif, sup2), false);
  assert.equal(isNotificationTargetedToUser(notif, otherPm), false);

  // Unlock permission: ONLY Lead PM Trần Tăng Cường
  assert.equal(canPmOrSupervisorSupplementPo(pmCuong, po, false, project), true);
  assert.equal(canPmOrSupervisorSupplementPo(sup1, po, false, project), false);
  assert.equal(canPmOrSupervisorSupplementPo(otherPm, po, false, project), false);

  // Tab pending badge & alerts: PM gets badge + danger alert; Supervisor gets 0 & no visibility
  const pmCounts = evaluateWorkspaceTabPendingCounts(project, pmCuong);
  assert.equal(pmCounts.purchaseOrders >= 1, true);
  const pmAlerts = evaluatePurchaseOrdersTabAlerts(project, pmCuong);
  assert.equal(
    pmAlerts.some((a) => a.id === `po-needs-supp-${po.id}` && a.severity === 'danger'),
    true
  );

  const supCounts = evaluateWorkspaceTabPendingCounts(project, sup1);
  assert.equal(supCounts.purchaseOrders, 0);
  const supAlerts = evaluatePurchaseOrdersTabAlerts(project, sup1);
  assert.equal(supAlerts.length, 0);
  const supRows = buildUnifiedPoTableRows(project, sup1);
  assert.equal(supRows.length, 0);
});

test('Case 1 (SUBCONTRACTOR created by PROJECT_DIRECTOR): routes to Lead PM AND creator Director, still excludes SITE_SUPERVISOR', () => {
  const po = makePo({
    partnerType: 'SUBCONTRACTOR',
    proposalStatus: 'NEEDS_SUPPLEMENT',
    missingFields: ['CONTACT_TAX'],
    proposalSubmittedById: 'u-dir',
  });
  const project = makeProject({ purchaseOrders: [po] });

  const recipients = resolvePoSupplementRecipients(project, po, allUsers);
  assert.deepEqual(recipients.targetUserIds.sort(), ['u-dir', 'u-pm-cuong']);
  assert.equal(recipients.targetRoles.includes('SITE_SUPERVISOR'), false);
  assert.equal(canPmOrSupervisorSupplementPo(pmCuong, po, false, project), true);
  assert.equal(canPmOrSupervisorSupplementPo(dir, po, false, project), true);
  assert.equal(canPmOrSupervisorSupplementPo(sup1, po, false, project), false);
});

test('Case 2 (LABOR / SUPPLIER created by Supervisor 1): routes to creator Supervisor 1 AND Lead PM, excludes other Supervisor 2', () => {
  const po = makePo({
    id: 'po-labor-1',
    partnerType: 'LABOR',
    partnerName: 'Tổ thợ Minh Đức',
    proposalStatus: 'NEEDS_SUPPLEMENT',
    missingFields: ['CCCD_IMAGES', 'BANK_INFO'],
    supplementNote: 'Bổ sung ảnh CCCD 2 mặt và STK',
    proposalSubmittedById: 'u-sup-1',
    createdById: 'u-pur',
    createdByRole: 'PURCHASING',
  });
  const project = makeProject({ purchaseOrders: [po] });

  const recipients = resolvePoSupplementRecipients(project, po, allUsers);
  assert.deepEqual(recipients.targetUserIds.sort(), ['u-pm-cuong', 'u-sup-1']);

  const notif = {
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
  };
  assert.equal(isNotificationTargetedToUser(notif, sup1), true);
  assert.equal(isNotificationTargetedToUser(notif, pmCuong), true);
  assert.equal(isNotificationTargetedToUser(notif, sup2), false);

  // Unlock permission: creator Supervisor 1 + Lead PM
  assert.equal(canPmOrSupervisorSupplementPo(sup1, po, false, project), true);
  assert.equal(canPmOrSupervisorSupplementPo(pmCuong, po, false, project), true);
  assert.equal(canPmOrSupervisorSupplementPo(sup2, po, false, project), false);

  // Badge & alerts & unified table row visibility for Supervisor 1 vs Supervisor 2
  const sup1Counts = evaluateWorkspaceTabPendingCounts(project, sup1);
  assert.equal(sup1Counts.purchaseOrders, 1);
  const sup1Alerts = evaluatePurchaseOrdersTabAlerts(project, sup1);
  assert.equal(
    sup1Alerts.some((a) => a.id === `po-needs-supp-${po.id}`),
    true
  );
  const sup1Rows = buildUnifiedPoTableRows(project, sup1);
  assert.equal(sup1Rows.length, 1);
  assert.equal(sup1Rows[0].purchasingStep.tone, 'rose');

  const sup2Counts = evaluateWorkspaceTabPendingCounts(project, sup2);
  assert.equal(sup2Counts.purchaseOrders, 0);
  const sup2Rows = buildUnifiedPoTableRows(project, sup2);
  assert.equal(sup2Rows.length, 0);
});

test('resolveThreeStepProgress transitions cleanly from NEEDS_SUPPLEMENT to READY_FOR_PO', () => {
  const needsSuppPo = makePo({
    proposalStatus: 'NEEDS_SUPPLEMENT',
    missingFields: ['BANK_INFO'],
  });
  const prog1 = resolveThreeStepProgress(needsSuppPo, []);
  assert.equal(prog1.statusTone, 'rose');
  assert.match(prog1.statusText, /bổ sung/i);

  const readyPo = makePo({
    proposalStatus: 'READY_FOR_PO',
    missingFields: [],
    status: 'DRAFT',
  });
  const prog2 = resolveThreeStepProgress(readyPo, []);
  assert.equal(prog2.statusTone, 'sky');
  assert.match(prog2.statusText, /Đã bổ sung — Chờ Purchasing/);
});
