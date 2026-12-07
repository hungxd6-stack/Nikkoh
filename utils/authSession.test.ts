import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAuthSessionPayload,
  isSessionExpired,
  MAX_INACTIVE_MS,
  parseAuthSession,
  refreshAuthSessionTimestamp,
} from './authSession';

test('MAX_INACTIVE_MS equals exactly 30 days in milliseconds', () => {
  assert.equal(MAX_INACTIVE_MS, 30 * 24 * 60 * 60 * 1000);
});

test('createAuthSessionPayload and parseAuthSession round-trip valid session', () => {
  const now = 1_700_000_000_000;
  const payload = createAuthSessionPayload(
    { id: 'u-1', email: 'Admin@Nikkoh.vn' },
    now
  );
  const parsed = parseAuthSession(JSON.stringify(payload));
  assert.deepEqual(parsed, {
    userId: 'u-1',
    email: 'admin@nikkoh.vn',
    lastActiveAt: now,
  });
});

test('parseAuthSession rejects malformed or incomplete payloads', () => {
  assert.equal(parseAuthSession(null), null);
  assert.equal(parseAuthSession('not-json'), null);
  assert.equal(parseAuthSession(JSON.stringify({ userId: '', email: 'a@b.vn', lastActiveAt: 123 })), null);
  assert.equal(parseAuthSession(JSON.stringify({ userId: 'u-1', email: 'a@b.vn', lastActiveAt: -5 })), null);
});

test('isSessionExpired allows <= 30 days and expires strictly after > 30 days', () => {
  const base = 1_700_000_000_000;
  const session = createAuthSessionPayload({ id: 'u-1', email: 'admin@nikkoh.vn' }, base);

  assert.equal(isSessionExpired(session, base), false);
  assert.equal(isSessionExpired(session, base + MAX_INACTIVE_MS), false);
  assert.equal(isSessionExpired(session, base + MAX_INACTIVE_MS + 1), true);
});

test('refreshAuthSessionTimestamp updates lastActiveAt cleanly', () => {
  const base = 1_700_000_000_000;
  const session = createAuthSessionPayload({ id: 'u-1', email: 'admin@nikkoh.vn' }, base);
  const later = base + MAX_INACTIVE_MS - 1000;
  const refreshed = refreshAuthSessionTimestamp(session, later);

  assert.equal(refreshed.lastActiveAt, later);
  assert.equal(isSessionExpired(refreshed, later + 10_000), false);
});
