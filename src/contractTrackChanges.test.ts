import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWordDiff, formatStampDateVN } from './contractTrackChanges';

test('computeWordDiff returns no changes for identical Vietnamese legal clauses', () => {
  const text = 'Điều 1. Phạm vi công việc\nBên B nhận thi công trọn gói hạng mục điện chiếu sáng.';
  const res = computeWordDiff(text, text);
  assert.equal(res.hasChanges, false);
  assert.equal(res.insertCount, 0);
  assert.equal(res.deleteCount, 0);
  assert.equal(res.segments.length, 1);
  assert.equal(res.segments[0].type, 'equal');
});

test('computeWordDiff highlights insertions and deletions accurately', () => {
  const base = 'Thời gian bảo hành là 12 tháng kể từ ngày nghiệm thu.';
  const curr = 'Thời gian bảo hành là 24 tháng kể từ ngày bàn giao và nghiệm thu.';
  const res = computeWordDiff(base, curr);
  assert.equal(res.hasChanges, true);
  assert.ok(res.deleteCount >= 1);
  assert.ok(res.insertCount >= 2);
  const deleted = res.segments.filter((s) => s.type === 'delete').map((s) => s.text).join('');
  const inserted = res.segments.filter((s) => s.type === 'insert').map((s) => s.text).join('');
  assert.ok(deleted.includes('12'));
  assert.ok(inserted.includes('24'));
  assert.ok(inserted.includes('bàn'));
  // Reconstruct current text from equal + insert
  const rebuilt = res.segments.filter((s) => s.type !== 'delete').map((s) => s.text).join('');
  assert.equal(rebuilt, curr);
});

test('computeWordDiff handles empty baseline and CRLF normalization', () => {
  const res = computeWordDiff('Dòng 1\r\nDòng 2', 'Dòng 1\nDòng 2');
  assert.equal(res.hasChanges, false);

  const added = computeWordDiff('', 'Điều khoản bổ sung mới');
  assert.equal(added.hasChanges, true);
  assert.equal(added.insertCount, 1);
  assert.equal(added.deleteCount, 0);
});

test('formatStampDateVN converts ISO timestamps to DD/MM/YYYY', () => {
  assert.equal(formatStampDateVN('2026-12-06'), '06/12/2026');
  assert.equal(formatStampDateVN('2026-12-06T08:30:00Z'), '06/12/2026');
  assert.equal(formatStampDateVN('06/12/2026'), '06/12/2026');
  assert.equal(formatStampDateVN(''), '');
});
