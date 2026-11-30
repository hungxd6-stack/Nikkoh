import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedWarehouseItems } from '../data/seedData';
import { hashPassword } from './authCrypto';
import { MaterialRequisition, Project, UserAccount } from '../types/nikkoh';
import {
  applyWarehouseDispatch,
  approveWarehousePendingChange,
  calculateWarehouseSummary,
  canApproveMaterialRequisition,
  canApproveWarehouseInventoryEdit,
  canManageWarehouseInventory,
  getVisibleWarehouseItems,
  restockWarehouseItems,
  validateRequisitionQuantity,
} from './warehouse';

function mkUser(id: string, role: UserAccount['role'], name: string): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    passwordHash: hashPassword('Test@123'),
    isFirstLogin: false,
    role,
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    phone: '0900000000',
    salary: 25_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 2,
    specialty: 'Kỹ thuật',
  };
}

function mkProject(overrides: Partial<Project>): Project {
  return {
    id: 'p-1',
    code: 'NK-001',
    name: 'Dự án Test Kho',
    client: 'Khách hàng Test',
    location: 'Hà Nội',
    startDate: '2026-10-01',
    endDate: '2026-12-30',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 800_000_000,
    suppliers: [],
    estimatedMaterialCost: 400_000_000,
    managementCost: 100_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 25,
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
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'DOC-01',
      revision: 'Rev.01',
      issueDate: '2026-10-01',
      designer: 'Nikkoh',
      drawingBasis: 'ID-01',
      contactPerson: 'Admin',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    ...overrides,
  };
}

const fixtureRequisitions: MaterialRequisition[] = [
  {
    id: 'req-1',
    code: 'XK-KCT-2601',
    projectId: 'p-std',
    warehouseItemId: 'wh-5',
    itemSku: 'KCT-PK-001',
    itemName: 'Bản lề giảm chấn Inox 304 Häfele (Bộ 2 chiếc)',
    unit: 'Bộ',
    quantity: 60,
    unitPrice: 145_000,
    totalAmount: 8_700_000,
    neededAtSiteTime: '2026-11-30 08:00',
    purposeAndArea: 'Lắp đặt hệ tủ hồ sơ phòng Giám đốc',
    requestedById: 'u-gs1',
    requestedByName: 'Đặng Tuấn Kiệt',
    requestedByRole: 'SITE_SUPERVISOR',
    requestedAt: '2026-11-28',
    status: 'Chờ duyệt xuất kho',
  },
  {
    id: 'req-2',
    code: 'XK-KCT-2602',
    projectId: 'p-std',
    warehouseItemId: 'wh-7',
    itemSku: 'KCT-DIEN-001',
    itemName: 'Đèn rọi ray LED Philips 20W',
    unit: 'Chiếc',
    quantity: 20,
    unitPrice: 410_000,
    totalAmount: 8_200_000,
    neededAtSiteTime: '2026-12-02 09:00',
    purposeAndArea: 'Chiếu sáng sảnh',
    requestedById: 'u-pm1',
    requestedByName: 'Lê Hoàng Nam',
    requestedByRole: 'PM',
    requestedAt: '2026-11-29',
    status: 'Đã duyệt xuất kho',
    approvedByName: 'Trần Minh Khôi',
    approvedAt: '2026-11-29',
  },
];

test('validateRequisitionQuantity rejects non-positive, pending-approval, or over-stock requests', () => {
  const items = createSeedWarehouseItems();
  const sampleItem = items[0];

  assert.equal(validateRequisitionQuantity(sampleItem, 0).valid, false);
  assert.equal(validateRequisitionQuantity(sampleItem, -5).valid, false);
  assert.equal(validateRequisitionQuantity(sampleItem, sampleItem.stockQuantity + 1).valid, false);
  assert.equal(
    validateRequisitionQuantity(
      { ...sampleItem, approvalStatus: 'Chờ Giám đốc phê duyệt' },
      5
    ).valid,
    false
  );
  assert.equal(validateRequisitionQuantity(sampleItem, 5).valid, true);
});

test('canApproveMaterialRequisition enforces Super Admin, assigned GĐDA, and Direct PM', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN', 'Nguyễn Duy Hưng');
  const gd1 = mkUser('u-gd1', 'PROJECT_DIRECTOR', 'Trần Minh Khôi');
  const gd2 = mkUser('u-gd2', 'PROJECT_DIRECTOR', 'Phạm Lan Anh');
  const pm1 = mkUser('u-pm1', 'PM', 'Lê Hoàng Nam');
  const gs1 = mkUser('u-gs1', 'SITE_SUPERVISOR', 'Đặng Tuấn Kiệt');
  const acc1 = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán trưởng');

  const standardProj = mkProject({ id: 'p-std', directorId: 'u-gd1', isDirectPM: false });
  const directPmProj = mkProject({
    id: 'p-dir',
    directorId: null,
    isDirectPM: true,
    leadPmId: 'u-pm1',
  });

  assert.equal(canApproveMaterialRequisition(sa, standardProj), true);
  assert.equal(canApproveMaterialRequisition(gd1, standardProj), true);
  assert.equal(canApproveMaterialRequisition(gd2, standardProj), false);
  assert.equal(canApproveMaterialRequisition(pm1, standardProj), false);
  assert.equal(canApproveMaterialRequisition(pm1, directPmProj), true);
  assert.equal(canApproveMaterialRequisition(gs1, directPmProj), false);
  assert.equal(canManageWarehouseInventory(acc1), true);
  assert.equal(canApproveWarehouseInventoryEdit(sa), true);
  assert.equal(canApproveWarehouseInventoryEdit(acc1), false);
});

test('Approval of Chờ duyệt xuất kho updates status to Đã duyệt xuất kho, deducts stock, and creates approved chi_phi item', () => {
  const items = createSeedWarehouseItems();
  const pendingReq = fixtureRequisitions[0];
  const stockBefore = items.find((i) => i.id === pendingReq.warehouseItemId)!.stockQuantity;

  const res = applyWarehouseDispatch(
    items,
    pendingReq,
    'Trần Minh Khôi',
    '2026-11-30',
    'PROJECT_DIRECTOR'
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    const stockAfter = res.updatedItems.find((i) => i.id === pendingReq.warehouseItemId)!.stockQuantity;
    assert.equal(stockAfter, stockBefore - pendingReq.quantity);
    assert.equal(res.updatedRequisition.status, 'Đã duyệt xuất kho');
    assert.equal(res.updatedRequisition.approvedByName, 'Trần Minh Khôi');
    assert.equal(res.expenseItem.category, 'Vật tư hoàn thiện');
    assert.equal(res.expenseItem.approvalStatus, 'Đã duyệt');
    assert.equal(res.expenseItem.preTaxAmount, pendingReq.totalAmount);
  }
});

test('applyWarehouseDispatch blocks approval when stock is insufficient', () => {
  const items = createSeedWarehouseItems();
  const overReq = { ...fixtureRequisitions[0], quantity: 999_999 };

  const res = applyWarehouseDispatch(items, overReq, 'Nguyễn Duy Hưng', '2026-11-30');
  assert.equal(res.ok, false);
});

test('Accountant KCT edits stay pending Super Admin approval and are visible only to Super Admin & Accountant', () => {
  const sa = mkUser('u-sa', 'SUPER_ADMIN', 'Nguyễn Duy Hưng');
  const acc = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán');
  const pm = mkUser('u-pm', 'PM', 'PM');
  const items = createSeedWarehouseItems();
  const target = items[0];

  const pendingList = restockWarehouseItems(items, target.id, 30, 560_000, '2026-11-30', acc);
  assert.equal(pendingList[0].approvalStatus, 'Chờ Giám đốc phê duyệt');
  assert.equal(pendingList[0].stockQuantity, target.stockQuantity); // not deducted/added yet

  assert.equal(getVisibleWarehouseItems(pendingList, pm).length, items.length - 1);
  assert.equal(getVisibleWarehouseItems(pendingList, acc).length, items.length);
  assert.equal(getVisibleWarehouseItems(pendingList, sa).length, items.length);

  const approvedList = approveWarehousePendingChange(pendingList, target.id, '2026-11-30');
  assert.equal(approvedList[0].approvalStatus, 'Đã duyệt');
  assert.equal(approvedList[0].stockQuantity, target.stockQuantity + 30);
  assert.equal(approvedList[0].unitPrice, 560_000);

  const summary = calculateWarehouseSummary(approvedList, fixtureRequisitions);
  assert.equal(summary.totalSkuCount, approvedList.length);
  assert.equal(summary.pendingRequisitionsCount, 1);
});
