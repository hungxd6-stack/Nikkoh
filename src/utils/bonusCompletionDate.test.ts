import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBonusCompletionDate } from './bonusCompletionDate';

test('resolveBonusCompletionDate ignores planned and forecast dates', () => {
  const resolved = resolveBonusCompletionDate({
    completedDate: undefined,
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1',
        name: 'Thi công',
        plannedStart: '2026-12-24',
        plannedEnd: '2026-12-30',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'PM',
      },
    ],
  });
  assert.equal(resolved.date, '');
  assert.equal(resolved.source, 'none');

  const fromActual = resolveBonusCompletionDate({
    scheduleTasks: [
      {
        id: 't1',
        wbs: '1',
        name: 'Thi công',
        plannedStart: '2026-12-24',
        plannedEnd: '2026-12-27',
        actualEnd: '2026-12-28',
        plannedProgress: 100,
        actualProgress: 100,
        assigneeRole: 'PM',
      },
    ],
  });
  assert.equal(fromActual.date, '2026-12-28');
  assert.equal(fromActual.source, 'actualTaskEnd');
});
