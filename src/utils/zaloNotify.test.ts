import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserAccount } from '../types/nikkoh.ts';
import {
  buildGroupZaloText,
  buildPersonalZaloText,
  buildZaloWorkLink,
  normalizeZaloPhone,
  parseZaloWorkLink,
  resolveZaloRecipients,
} from './zaloNotify.ts';

function user( partial: Partial<UserAccount> & Pick<UserAccount, 'id' | 'name' | 'role'>): UserAccount {
  return {
    email: `${partial.id}@nikkoh.vn`,
    passwordHash: 'x',
    status: 'ACTIVE',
    createdBy: 'SYSTEM',
    createdAt: '2026-01-01',
    phone: '0903 111 222',
    salary: 0,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: '',
    ...partial,
  };
}

test('normalizeZaloPhone converts Vietnamese mobiles to 84 format', () => {
  assert.equal(normalizeZaloPhone('0903 888 999'), '84903888999');
  assert.equal(normalizeZaloPhone('+84 903 888 999'), '84903888999');
  assert.equal(normalizeZaloPhone(''), '');
});

test('work link round-trips notification target for opening the task', () => {
  const link = buildZaloWorkLink('https://nikkoh.example', {
    id: 'n-po-1',
    projectId: 'prj-1',
    targetTab: 'purchaseOrders',
    targetEntityId: 'po-05',
    targetSubTab: 'DNTT',
  });
  const parsed = parseZaloWorkLink(new URL(link).search);
  assert.equal(parsed?.notificationId, 'n-po-1');
  assert.equal(parsed?.projectId, 'prj-1');
  assert.equal(parsed?.targetTab, 'purchaseOrders');
  assert.equal(parsed?.targetEntityId, 'po-05');
  assert.equal(parsed?.targetSubTab, 'DNTT');
});

test('resolveZaloRecipients keeps active targeted staff and honors opt-out flag', () => {
  const users = [
    user({ id: 'kt', name: 'Lan', role: 'ACCOUNTANT', phone: '0912 000 111', zaloUserId: 'z-lan' }),
    user({ id: 'pm', name: 'Hùng', role: 'PM', zaloNotifyEnabled: false }),
    user({ id: 'old', name: 'Cũ', role: 'ACCOUNTANT', status: 'ARCHIVED' }),
  ];
  const recipients = resolveZaloRecipients({ targetRoles: ['ACCOUNTANT', 'PM'] }, users);
  assert.deepEqual(
    recipients.map((item) => item.id),
    ['kt', 'pm']
  );
  assert.equal(recipients[0]?.phone, '84912000111');
  assert.equal(recipients[0]?.zaloUserId, 'z-lan');
  assert.equal(recipients[1]?.zaloNotifyEnabled, false);
});

test('Zalo texts name the work and include the handling link', () => {
  const link = 'https://nikkoh.example/?notif=n1';
  const personal = buildPersonalZaloText({
    recipientName: 'Lan',
    title: 'ĐNTT chờ kế toán',
    message: 'PO-05 đã đủ hồ sơ.',
    workLink: link,
  });
  const group = buildGroupZaloText({
    title: 'ĐNTT chờ kế toán',
    message: 'PO-05 đã đủ hồ sơ.',
    workLink: link,
    recipients: [{ name: 'Lan', roleLabel: 'Kế toán' }],
  });
  assert.match(personal, /Lan/);
  assert.match(personal, /ĐNTT chờ kế toán/);
  assert.match(personal, /notif=n1/);
  assert.match(group, /Lan \(Kế toán\)/);
  assert.match(group, /notif=n1/);
});
