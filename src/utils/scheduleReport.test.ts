import test from 'node:test';
import assert from 'node:assert/strict';
import { ScheduleTask } from '../types/nikkoh';
import { buildSchedulePdfReportData } from './scheduleReport';

const sampleTasks: ScheduleTask[] = [
  {
    id: 't1',
    wbs: '1',
    name: 'Phá dỡ & dọn mặt bằng',
    plannedStart: '2026-05-01',
    plannedEnd: '2026-05-05',
    plannedProgress: 100,
    actualProgress: 100,
    assigneeRole: 'SITE_SUPERVISOR',
  },
  {
    id: 't2',
    wbs: '2',
    name: 'Thi công MEP âm tường',
    plannedStart: '2026-05-06',
    plannedEnd: '2026-05-15',
    plannedProgress: 100,
    actualProgress: 20, // behind on 2026-05-12
    assigneeRole: 'SITE_SUPERVISOR',
  },
  {
    id: 't3',
    wbs: '3',
    name: 'Trần thạch cao & sơn bả',
    plannedStart: '2026-05-10',
    plannedEnd: '2026-05-20',
    plannedProgress: 100,
    actualProgress: 90, // ahead on 2026-05-12
    assigneeRole: 'SITE_SUPERVISOR',
  },
  {
    id: 't4',
    wbs: '4',
    name: 'Lắp đặt nội thất rời & vệ sinh bàn giao',
    plannedStart: '2026-05-21',
    plannedEnd: '2026-05-28',
    plannedProgress: 0,
    actualProgress: 0, // future not started
    assigneeRole: 'SITE_SUPERVISOR',
  },
];

test('buildSchedulePdfReportData computes 4 KPI summary metrics accurately', () => {
  const report = buildSchedulePdfReportData(
    sampleTasks,
    '2026-05-01',
    '2026-05-28',
    '2026-05-12',
    { ganttWidthPx: 560, rowHeightPx: 34 }
  );

  assert.equal(report.metrics.totalTasks, 4);
  assert.equal(report.metrics.completedTasksCount, 1);
  assert.equal(report.metrics.delayedTasksCount, 1);
  assert.equal(report.metrics.aheadTasksCount, 1);
  assert.equal(report.metrics.notStartedTasksCount, 1);
  assert.equal(report.rows.length, 4);
  assert.equal(report.rows[0].status, 'COMPLETED');
  assert.equal(report.rows[1].status, 'DELAYED');
  assert.equal(report.rows[2].status, 'AHEAD');
  assert.equal(report.rows[3].status, 'NOT_STARTED');
});

test('buildSchedulePdfReportData generates Dynamic Jagged Progress Line vertices (left for delayed, right for ahead, vertical for completed/not-started)', () => {
  const report = buildSchedulePdfReportData(
    sampleTasks,
    '2026-05-01',
    '2026-05-28',
    '2026-05-12',
    { ganttWidthPx: 560, rowHeightPx: 34 }
  );

  assert.equal(report.todayInRange, true);
  assert.ok(report.polylinePoints.split(' ').length === 6); // top + 4 rows + bottom

  // Completed past task -> stays on xToday
  assert.equal(report.rows[0].segment.kind, 'on_track');
  assert.ok(Math.abs(report.rows[0].segment.xPoint - report.xToday) < 0.5);

  // Delayed task -> jags LEFT of xToday
  assert.equal(report.rows[1].segment.kind, 'behind');
  assert.ok(report.rows[1].segment.xPoint < report.xToday);

  // Ahead task -> jags RIGHT of xToday
  assert.equal(report.rows[2].segment.kind, 'ahead');
  assert.ok(report.rows[2].segment.xPoint > report.xToday);

  // Future task 0% -> stays on xToday
  assert.equal(report.rows[3].segment.kind, 'on_track');
  assert.ok(Math.abs(report.rows[3].segment.xPoint - report.xToday) < 0.5);
});

test('buildSchedulePdfReportData auto-fits long 120-day schedule within ganttWidthPx with bounded non-colliding ticks', () => {
  const longTasks: ScheduleTask[] = [
    {
      id: 'l1',
      wbs: '1',
      name: 'Khởi công',
      plannedStart: '2026-01-01',
      plannedEnd: '2026-02-15',
      plannedProgress: 100,
      actualProgress: 100,
      assigneeRole: 'SITE_SUPERVISOR',
    },
    {
      id: 'l2',
      wbs: '2',
      name: 'Hoàn thiện & bàn giao',
      plannedStart: '2026-02-16',
      plannedEnd: '2026-05-01',
      plannedProgress: 60,
      actualProgress: 50,
      assigneeRole: 'SITE_SUPERVISOR',
    },
  ];

  const report = buildSchedulePdfReportData(
    longTasks,
    '2026-01-01',
    '2026-05-01',
    '2026-03-15',
    { ganttWidthPx: 560, rowHeightPx: 34, maxTicks: 10 }
  );

  assert.ok(report.ticks.length >= 4 && report.ticks.length <= 12);
  for (const row of report.rows) {
    assert.ok(row.xStart >= 0);
    assert.ok(row.xStart + row.barWidth <= 560.5);
  }
});
