import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STANDARD_MATERIAL_GROUPS,
  applyMaterialApprovalDecision,
  canToggleMaterialApproval,
  decisionToSampleStatus,
  normalizeMaterialCategory,
  resolveSampleDecision,
} from './materialsApproval';
import { MaterialItem, UserAccount } from '../types/nikkoh';

const makeUser = (
  role: UserAccount['role'],
  extra: Partial<UserAccount> = {}
): UserAccount => ({
  id: `u-${role}`,
  name: `User ${role}`,
  email: `${role.toLowerCase()}@nikkoh.vn`,
  passwordHash: 'hash',
  role,
  status: 'ACTIVE',
  createdBy: 'system',
  createdAt: '2026-01-01',
  phone: '0900000000',
  salary: 0,
  onTimeRate: 100,
  qaScore: 100,
  completedCount: 0,
  specialty: 'General',
  ...extra,
});

const sampleMaterial: MaterialItem = {
  id: 'm-1',
  category: 'Trần',
  code: 'VL-01',
  colorCode: 'M-01',
  nameAndSpec: 'Trần thạch cao Vĩnh Tường 9mm chống ẩm',
  manufacturerAndDrawingCode: 'Vĩnh Tường · CE-01',
  areaAndLocation: 'Khu vực văn phòng tầng 3',
  drawingRefAndNotes: 'Trang ID-101',
  productionDays: 7,
  orderDate: '2026-08-01',
  requiredOnSiteDate: '2026-08-15',
  status: 'Chưa đặt hàng',
};

test('STANDARD_MATERIAL_GROUPS has the exact 7 canonical finishing groups in order', () => {
  assert.deepEqual([...STANDARD_MATERIAL_GROUPS], [
    'Trần',
    'Tường',
    'Sàn',
    'Đồ nội thất',
    'M&E',
    'Đèn',
    'Khác',
  ]);
});

test('normalizeMaterialCategory preserves all 7 standard groups and non-destructively maps legacy Supabase categories', () => {
  for (const group of STANDARD_MATERIAL_GROUPS) {
    assert.equal(normalizeMaterialCategory(group), group);
  }

  // Legacy 5 categories mapped without losing existing data
  assert.equal(normalizeMaterialCategory('Sơn'), 'Tường');
  assert.equal(normalizeMaterialCategory('Gỗ – Laminate – Melamine – Chỉ nẹp'), 'Đồ nội thất');
  assert.equal(normalizeMaterialCategory('Bọc nệm'), 'Đồ nội thất');
  assert.equal(normalizeMaterialCategory('Gạch – Đá'), 'Sàn');
  assert.equal(normalizeMaterialCategory('Thiết bị/Phụ kiện'), 'Khác');
  assert.equal(normalizeMaterialCategory(undefined), 'Khác');
});

test('canToggleMaterialApproval permits Director, PD, PM, and active Client/TVGS/Designer roles', () => {
  assert.equal(canToggleMaterialApproval(makeUser('SUPER_ADMIN')), true);
  assert.equal(canToggleMaterialApproval(makeUser('PROJECT_DIRECTOR')), true);
  assert.equal(canToggleMaterialApproval(makeUser('PM')), true);
  assert.equal(canToggleMaterialApproval(makeUser('CLIENT_OWNER')), true);
  assert.equal(canToggleMaterialApproval(makeUser('CLIENT_CONSULTANT')), true);
  assert.equal(canToggleMaterialApproval(makeUser('CLIENT_DESIGNER')), true);

  // Locked or warranty-only external client cannot toggle
  assert.equal(
    canToggleMaterialApproval(makeUser('CLIENT_OWNER', { partnerAccessStage: 'LOCKED_SETTLED' })),
    false
  );
  assert.equal(
    canToggleMaterialApproval(makeUser('CLIENT_CONSULTANT', { partnerAccessStage: 'WARRANTY_ONLY' })),
    false
  );

  // Other internal roles cannot toggle approval
  assert.equal(canToggleMaterialApproval(makeUser('ACCOUNTANT')), false);
  assert.equal(canToggleMaterialApproval(makeUser('PURCHASING')), false);
  assert.equal(canToggleMaterialApproval(makeUser('SITE_SUPERVISOR')), false);
  assert.equal(canToggleMaterialApproval(makeUser('QS')), false);
  assert.equal(canToggleMaterialApproval(null), false);
});

test('applyMaterialApprovalDecision sets YES with approvedDate, clears approvedDate on NO/RE-SUBMIT, and clears all on undefined', () => {
  const yesItem = applyMaterialApprovalDecision(sampleMaterial, 'YES', 'Trần Thị Dung', '2026-08-20');
  assert.equal(yesItem.approvalStatus, 'YES');
  assert.equal(yesItem.approvedByName, 'Trần Thị Dung');
  assert.equal(yesItem.approvedDate, '2026-08-20');

  const noItem = applyMaterialApprovalDecision(yesItem, 'NO', 'Khách hàng A', '2026-08-21');
  assert.equal(noItem.approvalStatus, 'NO');
  assert.equal(noItem.approvedByName, 'Khách hàng A');
  assert.equal(noItem.approvedDate, undefined);

  const resubmitItem = applyMaterialApprovalDecision(yesItem, 'RE-SUBMIT', 'TVGS B', '2026-08-22');
  assert.equal(resubmitItem.approvalStatus, 'RE-SUBMIT');
  assert.equal(resubmitItem.approvedByName, 'TVGS B');
  assert.equal(resubmitItem.approvedDate, undefined);

  const cleared = applyMaterialApprovalDecision(yesItem, undefined, 'Trần Thị Dung', '2026-08-23');
  assert.equal(cleared.approvalStatus, undefined);
  assert.equal(cleared.approvedByName, undefined);
  assert.equal(cleared.approvedDate, undefined);
});

test('resolveSampleDecision and decisionToSampleStatus map cleanly between YES/NO/RE-SUBMIT and SampleApprovalStatus', () => {
  assert.equal(decisionToSampleStatus('YES'), 'Đã duyệt - Approved');
  assert.equal(decisionToSampleStatus('NO'), 'Không duyệt - Rejected');
  assert.equal(decisionToSampleStatus('RE-SUBMIT'), 'Yêu cầu trình lại - Revise & Resubmit');
  assert.equal(decisionToSampleStatus(undefined), 'Đã trình - Chờ duyệt');

  assert.equal(resolveSampleDecision({ status: 'Đã duyệt - Approved' }), 'YES');
  assert.equal(resolveSampleDecision({ status: 'Không duyệt - Rejected' }), 'NO');
  assert.equal(resolveSampleDecision({ status: 'Yêu cầu trình lại - Revise & Resubmit' }), 'RE-SUBMIT');
  assert.equal(resolveSampleDecision({ status: 'Chưa trình' }), undefined);
  assert.equal(
    resolveSampleDecision({ status: 'Đã trình - Chờ duyệt', approvalDecision: 'RE-SUBMIT' }),
    'RE-SUBMIT'
  );
});
