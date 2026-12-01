import { ScheduleTask } from '../types/nikkoh';
import {
  addDaysToDateStr,
  computeGanttProgressLinePoints,
  diffDays,
  evaluateScheduleTaskProgress,
  evaluateScheduleVariance,
  GanttProgressLineSegment,
  getTaskDurationDays,
} from './calculations';

export interface SchedulePdfTick {
  date: string;
  label: string;
  x: number;
  isMonthStart: boolean;
}

export type SchedulePdfRowStatus =
  | 'COMPLETED'
  | 'AHEAD'
  | 'ON_TRACK'
  | 'DELAYED'
  | 'NOT_STARTED';

export interface SchedulePdfTaskRow {
  index: number;
  task: ScheduleTask;
  plannedProgressToday: number;
  actualProgress: number;
  deltaPercent: number;
  status: SchedulePdfRowStatus;
  statusLabel: string;
  durationDays: number;
  xStart: number;
  barWidth: number;
  actualFillWidth: number;
  segment: GanttProgressLineSegment;
}

export interface SchedulePdfReportData {
  todayStr: string;
  timelineStart: string;
  timelineEnd: string;
  totalDays: number;
  ganttWidthPx: number;
  rowHeightPx: number;
  chartHeightPx: number;
  dayWidthPx: number;
  xToday: number;
  todayInRange: boolean;
  ticks: SchedulePdfTick[];
  rows: SchedulePdfTaskRow[];
  polylinePoints: string;
  metrics: {
    totalTasks: number;
    avgPlannedProgress: number;
    avgActualProgress: number;
    variancePercent: number;
    delayedTasksCount: number;
    completedTasksCount: number;
    onTrackTasksCount: number;
    aheadTasksCount: number;
    notStartedTasksCount: number;
  };
}

export interface BuildSchedulePdfOptions {
  ganttWidthPx?: number;
  rowHeightPx?: number;
  maxTicks?: number;
}

function formatShortDateDDMM(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

export function getScheduleStatusPrintLabel(
  status: SchedulePdfRowStatus,
  deltaPercent: number
): string {
  switch (status) {
    case 'COMPLETED':
      return 'Hoàn thành';
    case 'NOT_STARTED':
      return 'Chưa tới hạn';
    case 'DELAYED':
      return `Chậm ${Math.abs(deltaPercent)}%`;
    case 'AHEAD':
      return `Vượt +${Math.abs(deltaPercent)}%`;
    default:
      return 'Đúng tiến độ';
  }
}

/**
 * Pure builder for the A4 Landscape Construction Progress PDF Report.
 * Auto-fits the entire project timeline into a fixed vector SVG width (`ganttWidthPx`)
 * so bars, date ticks, Today line, and Dynamic Jagged Progress Line never overflow or clip on paper.
 */
export function buildSchedulePdfReportData(
  tasks: ScheduleTask[],
  projectStart: string,
  projectEnd: string,
  todayStr: string,
  options: BuildSchedulePdfOptions = {}
): SchedulePdfReportData {
  const ganttWidthPx = Math.max(320, options.ganttWidthPx ?? 560);
  const rowHeightPx = Math.max(24, options.rowHeightPx ?? 34);
  const maxTicks = Math.max(4, options.maxTicks ?? 10);

  const validStarts: string[] = [];
  const validEnds: string[] = [];

  for (const t of tasks) {
    if (t.plannedStart) validStarts.push(t.plannedStart);
    if (t.plannedEnd) validEnds.push(t.plannedEnd);
  }
  if (validStarts.length === 0 && projectStart) validStarts.push(projectStart);
  if (validEnds.length === 0 && projectEnd) validEnds.push(projectEnd);
  if (validStarts.length === 0) validStarts.push(todayStr);
  if (validEnds.length === 0) validEnds.push(addDaysToDateStr(todayStr, 14));

  const rawMin = validStarts.reduce((a, b) => (a < b ? a : b));
  const rawMax = validEnds.reduce((a, b) => (a > b ? a : b));

  // Include todayStr inside range when close to the schedule so the jagged progress line is crisp and visible
  const minWithToday = rawMin < todayStr ? rawMin : todayStr;
  const maxWithToday = rawMax > todayStr ? rawMax : todayStr;

  const spanDays = Math.max(1, diffDays(maxWithToday, minWithToday) + 1);
  const padDays = spanDays <= 21 ? 1 : 2;
  const timelineStart = addDaysToDateStr(minWithToday, -padDays);
  const timelineEnd = addDaysToDateStr(maxWithToday, padDays);
  const totalDays = Math.max(3, diffDays(timelineEnd, timelineStart) + 1);
  const dayWidthPx = ganttWidthPx / totalDays;

  // Build evenly spaced non-colliding date ticks
  const tickStep = Math.max(1, Math.ceil(totalDays / maxTicks));
  const ticks: SchedulePdfTick[] = [];
  for (let d = 0; d < totalDays; d += tickStep) {
    const date = addDaysToDateStr(timelineStart, d);
    const dayOfMonth = date.slice(8, 10);
    ticks.push({
      date,
      label: formatShortDateDDMM(date),
      x: d * dayWidthPx,
      isMonthStart: dayOfMonth === '01',
    });
  }
  // Ensure final tick near end only if enough horizontal spacing prevents label collision
  const lastTickX = ticks.length > 0 ? ticks[ticks.length - 1].x : 0;
  const endTickX = (totalDays - 1) * dayWidthPx;
  const minLabelSpacingPx = 46;
  if (endTickX - lastTickX >= minLabelSpacingPx && ganttWidthPx - lastTickX >= minLabelSpacingPx) {
    ticks.push({
      date: timelineEnd,
      label: formatShortDateDDMM(timelineEnd),
      x: endTickX,
      isMonthStart: timelineEnd.slice(8, 10) === '01',
    });
  }

  const segments = computeGanttProgressLinePoints(
    tasks,
    timelineStart,
    todayStr,
    dayWidthPx,
    rowHeightPx
  );

  const todayOffsetDays = diffDays(todayStr, timelineStart);
  const rawXToday = todayOffsetDays * dayWidthPx + dayWidthPx / 2;
  const xToday = Math.max(0, Math.min(ganttWidthPx, rawXToday));
  const todayInRange = rawXToday >= 0 && rawXToday <= ganttWidthPx;

  let completedTasksCount = 0;
  let onTrackTasksCount = 0;
  let aheadTasksCount = 0;
  let notStartedTasksCount = 0;

  const rows: SchedulePdfTaskRow[] = tasks.map((task, index) => {
    const evalRes = evaluateScheduleTaskProgress(task, todayStr);
    const seg = segments[index];

    let rowStatus: SchedulePdfRowStatus;
    if (evalRes.status === 'COMPLETED') {
      rowStatus = 'COMPLETED';
      completedTasksCount += 1;
    } else if (evalRes.status === 'DELAYED') {
      rowStatus = 'DELAYED';
    } else if (evalRes.status === 'NOT_STARTED') {
      if (evalRes.actualProgress > 0 || seg.kind === 'ahead') {
        rowStatus = 'AHEAD';
        aheadTasksCount += 1;
      } else {
        rowStatus = 'NOT_STARTED';
        notStartedTasksCount += 1;
      }
    } else if (evalRes.variancePercent > 0 || seg.kind === 'ahead') {
      rowStatus = 'AHEAD';
      aheadTasksCount += 1;
    } else {
      rowStatus = 'ON_TRACK';
      onTrackTasksCount += 1;
    }

    const deltaPercent = evalRes.variancePercent;
    const durationDays = getTaskDurationDays(task.plannedStart, task.plannedEnd);
    const startOffset = diffDays(task.plannedStart, timelineStart);
    const xStart = Math.max(0, startOffset * dayWidthPx);
    const rawBarWidth = Math.max(4, durationDays * dayWidthPx);
    const barWidth = Math.min(rawBarWidth, Math.max(4, ganttWidthPx - xStart));
    const actualFillWidth = Math.max(
      0,
      Math.min(barWidth, barWidth * (evalRes.actualProgress / 100))
    );

    return {
      index: index + 1,
      task,
      plannedProgressToday: evalRes.plannedProgressToday,
      actualProgress: evalRes.actualProgress,
      deltaPercent,
      status: rowStatus,
      statusLabel: getScheduleStatusPrintLabel(rowStatus, deltaPercent),
      durationDays,
      xStart,
      barWidth,
      actualFillWidth,
      segment: seg,
    };
  });

  // Build continuous polyline: top boundary (xToday, 0) -> each row's vertex (xPoint, yMid) -> bottom boundary (xToday, chartHeightPx)
  const chartHeightPx = Math.max(rowHeightPx, rows.length * rowHeightPx);
  const pointPairs: string[] = [];
  if (segments.length > 0) {
    pointPairs.push(`${xToday.toFixed(1)},0`);
    for (const seg of segments) {
      const clampedX = Math.max(2, Math.min(ganttWidthPx - 2, seg.xPoint));
      pointPairs.push(`${clampedX.toFixed(1)},${seg.yMid.toFixed(1)}`);
    }
    pointPairs.push(`${xToday.toFixed(1)},${chartHeightPx.toFixed(1)}`);
  }

  const varianceSummary = evaluateScheduleVariance(tasks, todayStr);

  return {
    todayStr,
    timelineStart,
    timelineEnd,
    totalDays,
    ganttWidthPx,
    rowHeightPx,
    chartHeightPx,
    dayWidthPx,
    xToday,
    todayInRange,
    ticks,
    rows,
    polylinePoints: pointPairs.join(' '),
    metrics: {
      totalTasks: tasks.length,
      avgPlannedProgress: varianceSummary.avgPlannedProgress,
      avgActualProgress: varianceSummary.avgActualProgress,
      variancePercent: varianceSummary.variancePercent,
      delayedTasksCount: varianceSummary.delayedTasksCount,
      completedTasksCount,
      onTrackTasksCount,
      aheadTasksCount,
      notStartedTasksCount,
    },
  };
}
