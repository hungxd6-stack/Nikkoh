import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSeedNotifications,
  createSeedProjects,
  createSeedRequisitions,
  createSeedUsers,
  createSeedWarehouseItems,
} from '../data/seedData';
import { hashPassword, verifyPassword } from './authCrypto';
import {
  adminResetUserPasswordInList,
  adminUpdateUserInfoInList,
  archiveUserInList,
  authenticateUser,
  changeOwnPasswordInList,
  getArchiveRetentionInfo,
  mapAccountStatusToVN,
  mapVNToAccountStatus,
  permanentlyDeleteArchivedUser,
  permanentlyDeleteUserByAdmin,
} from './accounts';
import { UserAccount } from '../types/nikkoh';

test('Production seed contains only Super Admin Nguyễn Duy Hưng (isFirstLogin=true), 0 demo projects, and real KCT warehouse', () => {
  const users = createSeedUsers();
  const projects = createSeedProjects();
  const notifications = createSeedNotifications();
  const requisitions = createSeedRequisitions();
  const warehouse = createSeedWarehouseItems();

  assert.equal(users.length, 1);
  assert.equal(users[0].name, 'Nguyễn Duy Hưng');
  assert.equal(users[0].email, 'admin@nikkoh.vn');
  assert.equal(users[0].role, 'SUPER_ADMIN');
  assert.equal(users[0].isFirstLogin, true);
  assert.equal(verifyPassword('Admin@123', users[0].passwordHash), true);

  assert.equal(projects.length, 0);
  assert.equal(notifications.length, 0);
  assert.equal(requisitions.length, 0);
  assert.ok(warehouse.length >= 9);
});

test('authenticateUser supports Email or Phone login and enforces first-login password change', () => {
  const seed = createSeedUsers();

  // Login via email
  const byEmail = authenticateUser(seed, 'admin@nikkoh.vn', 'Admin@123');
  assert.equal(byEmail.ok, true);
  assert.equal(byEmail.user?.isFirstLogin, true);

  // Login via phone with/without spaces
  const byPhone = authenticateUser(seed, '0903888999', 'Admin@123');
  assert.equal(byPhone.ok, true);
  assert.equal(byPhone.user?.id, 'u-sa');

  // Wrong password fails
  const wrongPw = authenticateUser(seed, 'admin@nikkoh.vn', 'Wrong123');
  assert.equal(wrongPw.ok, false);

  // First-login password change sets isFirstLogin = false
  const changed = changeOwnPasswordInList(seed, 'u-sa', null, 'HungNikkoh2026', false);
  assert.equal(changed.ok, true);
  assert.equal(changed.users[0].isFirstLogin, false);
  assert.equal(authenticateUser(changed.users, 'admin@nikkoh.vn', 'Admin@123').ok, false);
  assert.equal(authenticateUser(changed.users, 'admin@nikkoh.vn', 'HungNikkoh2026').ok, true);

  // Self-service voluntary password change requires valid current password
  const badCurrent = changeOwnPasswordInList(changed.users, 'u-sa', 'WrongOld1', 'NewPass2026', true);
  assert.equal(badCurrent.ok, false);
  const goodSelfChange = changeOwnPasswordInList(
    changed.users,
    'u-sa',
    'HungNikkoh2026',
    'NewPass2026',
    true
  );
  assert.equal(goodSelfChange.ok, true);
});

test('Super Admin can update staff info, reset password (forces isFirstLogin), and enforce 365-day archive retention', () => {
  const sa = createSeedUsers()[0];
  const staff: UserAccount = {
    id: 'u-pm1',
    name: 'Lê Hoàng Nam',
    email: 'nam.le@nikkoh.vn',
    passwordHash: hashPassword('Temp@123'),
    isFirstLogin: false,
    position: 'Quản lý dự án',
    role: 'PM',
    status: 'ACTIVE',
    createdBy: sa.id,
    createdAt: '2026-01-10',
    phone: '0912334778',
    salary: 28_000_000,
    onTimeRate: 94,
    qaScore: 92,
    completedCount: 0,
    specialty: 'Fit-out Văn phòng',
    personalTaxRate: 10,
  };

  // 1. Update info
  const updated = adminUpdateUserInfoInList([sa, staff], sa, staff.id, {
    role: 'PROJECT_DIRECTOR',
    position: 'Giám đốc dự án khối Bắc',
    salary: 45_000_000,
  });
  assert.equal(updated.ok, true);
  const updatedStaff = updated.users.find((u) => u.id === staff.id)!;
  assert.equal(updatedStaff.role, 'PROJECT_DIRECTOR');
  assert.equal(updatedStaff.position, 'Giám đốc dự án khối Bắc');
  assert.equal(updatedStaff.salary, 45_000_000);

  // 2. Reset password forces isFirstLogin = true
  const reset = adminResetUserPasswordInList(updated.users, sa, staff.id, 'Reset@2026');
  assert.equal(reset.ok, true);
  const resetStaff = reset.users.find((u) => u.id === staff.id)!;
  assert.equal(resetStaff.isFirstLogin, true);
  assert.equal(authenticateUser(reset.users, '0912334778', 'Reset@2026').ok, true);

  // 3. Archive offboarded staff -> blocks login immediately, blocks permanent delete before 365 days
  const archiveDate = '2026-01-01';
  const archived = archiveUserInList(reset.users, sa, staff.id, 'Nghỉ việc theo nguyện vọng', archiveDate);
  assert.equal(archived.ok, true);
  assert.equal(archived.users.find((u) => u.id === staff.id)?.status, 'ARCHIVED');

  const blockedLogin = authenticateUser(archived.users, 'nam.le@nikkoh.vn', 'Reset@2026');
  assert.equal(blockedLogin.ok, false);

  const day100Ms = new Date('2026-04-11').getTime(); // 100 days elapsed
  const info100 = getArchiveRetentionInfo(archiveDate, day100Ms);
  assert.equal(info100.daysElapsed, 100);
  assert.equal(info100.daysRemaining, 265);
  assert.equal(info100.canPermanentlyDelete, false);

  const earlyDelete = permanentlyDeleteArchivedUser(archived.users, sa, staff.id, day100Ms);
  assert.equal(earlyDelete.ok, false);

  // After 365 days -> permanently delete succeeds
  const day366Ms = new Date('2027-01-02').getTime();
  const info366 = getArchiveRetentionInfo(archiveDate, day366Ms);
  assert.equal(info366.canPermanentlyDelete, true);

  const finalDelete = permanentlyDeleteArchivedUser(archived.users, sa, staff.id, day366Ms);
  assert.equal(finalDelete.ok, true);
  assert.equal(finalDelete.users.length, 1);
});

test('mapAccountStatusToVN and mapVNToAccountStatus round-trip all nhan_su statuses accurately', () => {
  assert.equal(mapAccountStatusToVN('ACTIVE'), 'Đã kích hoạt');
  assert.equal(mapAccountStatusToVN('PENDING_APPROVAL'), 'Chờ Giám đốc phê duyệt');
  assert.equal(mapAccountStatusToVN('REJECTED'), 'Từ chối');
  assert.equal(mapAccountStatusToVN('ARCHIVED'), 'Đã nghỉ việc');

  assert.equal(mapVNToAccountStatus('Đã kích hoạt'), 'ACTIVE');
  assert.equal(mapVNToAccountStatus('Chờ Giám đốc phê duyệt'), 'PENDING_APPROVAL');
  assert.equal(mapVNToAccountStatus('Từ chối'), 'REJECTED');
  assert.equal(mapVNToAccountStatus('Đã nghỉ việc'), 'ARCHIVED');
});

test('permanentlyDeleteUserByAdmin allows Super Admin to remove active or archived staff immediately while protecting self', () => {
  const sa = createSeedUsers()[0];
  const staff: UserAccount = {
    id: 'u-temp-1',
    name: 'Tài khoản Test',
    email: 'mistyped@nikkoh.vn',
    passwordHash: hashPassword('Test@123'),
    isFirstLogin: true,
    position: 'Giám sát',
    role: 'SITE_SUPERVISOR',
    status: 'ACTIVE',
    createdBy: sa.id,
    createdAt: '2026-01-10',
    phone: '0988777666',
    salary: 18_000_000,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: 'Nội thất',
    personalTaxRate: 10,
  };

  // Non-Super Admin cannot permanently delete
  const nonAdminTry = permanentlyDeleteUserByAdmin([sa, staff], staff, staff.id);
  assert.equal(nonAdminTry.ok, false);

  // Super Admin cannot delete self
  const selfTry = permanentlyDeleteUserByAdmin([sa, staff], sa, sa.id);
  assert.equal(selfTry.ok, false);

  // Super Admin can permanently delete active/mistyped staff immediately
  const adminDelete = permanentlyDeleteUserByAdmin([sa, staff], sa, staff.id);
  assert.equal(adminDelete.ok, true);
  assert.equal(adminDelete.users.length, 1);
  assert.equal(adminDelete.users.some((u) => u.email === 'mistyped@nikkoh.vn'), false);
});


test('Director SUPER_ADMIN supports dual email login (hungxd6@gmail.com & admin@nikkoh.vn) into the same profile id and in-place email update', () => {
  const seed = createSeedUsers();
  const sa = seed[0];

  // Login using primary alias hungxd6@gmail.com even when stored email is admin@nikkoh.vn
  const loginPrimary = authenticateUser(seed, 'hungxd6@gmail.com', 'Admin@123');
  assert.equal(loginPrimary.ok, true);
  assert.equal(loginPrimary.user?.id, sa.id);

  // Wrong password is still rejected on alias email
  const loginWrongPw = authenticateUser(seed, 'hungxd6@gmail.com', 'Wrong@999');
  assert.equal(loginWrongPw.ok, false);

  // Update email directly to hungxd6@gmail.com -> preserves exact same id
  const updated = adminUpdateUserInfoInList(seed, sa, sa.id, {
    email: 'HUNGXD6@GMAIL.COM',
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.users[0].id, sa.id);
  assert.equal(updated.users[0].email, 'hungxd6@gmail.com');

  // After switching stored email to hungxd6@gmail.com, fallback admin@nikkoh.vn still logs into the same profile id
  const loginFallback = authenticateUser(updated.users, 'admin@nikkoh.vn', 'Admin@123');
  assert.equal(loginFallback.ok, true);
  assert.equal(loginFallback.user?.id, sa.id);

  // Duplicate email check blocks reusing another staff member's email
  const other: UserAccount = {
    ...sa,
    id: 'u-pm-dup',
    name: 'PM Khác',
    email: 'pm.khac@nikkoh.vn',
    role: 'PM',
  };
  const dupRes = adminUpdateUserInfoInList([updated.users[0], other], updated.users[0], other.id, {
    email: 'hungxd6@gmail.com',
  });
  assert.equal(dupRes.ok, false);
});
