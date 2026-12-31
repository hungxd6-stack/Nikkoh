import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CASSO_DEFAULT_LOOKBACK_DAYS,
  defaultCassoLookbackRange,
  resolveCassoDateRange,
} from './cassoLookback.ts';

test('default Casso lookback covers 90 days so a monthly project pull is not cut at 14 days', () => {
  const range = defaultCassoLookbackRange(new Date('2026-12-31T05:00:00Z'));
  assert.equal(CASSO_DEFAULT_LOOKBACK_DAYS, 90);
  assert.equal(range.toDate, '2026-12-31');
  assert.equal(range.fromDate, '2026-10-02');
  assert.ok(range.fromDate <= '2026-12-16');
});

test('resolveCassoDateRange keeps an explicit older window and rejects ranges beyond 180 days', () => {
  const explicit = resolveCassoDateRange({
    fromDate: '2026-12-16',
    toDate: '2026-12-18',
    today: new Date('2026-12-31T05:00:00Z'),
  });
  assert.deepEqual(explicit, { fromDate: '2026-12-16', toDate: '2026-12-18' });

  assert.throws(
    () =>
      resolveCassoDateRange({
        fromDate: '2026-06-01',
        toDate: '2026-12-31',
        today: new Date('2026-12-31T05:00:00Z'),
      }),
    /180 ngày/
  );
});
