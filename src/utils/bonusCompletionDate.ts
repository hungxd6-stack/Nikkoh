import { Project } from '../types/nikkoh';

export type BonusCompletionDateSource = 'completedDate' | 'actualTaskEnd' | 'none';

export interface BonusCompletionDateResolution {
  date: string;
  source: BonusCompletionDateSource;
}

function isoDate(value?: string | null): string {
  return (value || '').trim().slice(0, 10);
}

/** Ngày lịch theo múi giờ máy, tránh lệch ngày khi lấy UTC. */
export function localDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Ngày hoàn thành dùng để tính phạt thưởng.
 * Chỉ lấy ngày chốt hoàn thành, hoặc ngày kết thúc thực tế của hạng mục.
 * Không lấy ngày dự kiến hay ngày kế hoạch, vì các mốc đó không phải ngày hoàn thành thật.
 */
export function resolveBonusCompletionDate(
  project: Pick<Project, 'completedDate' | 'scheduleTasks'>
): BonusCompletionDateResolution {
  const completed = isoDate(project.completedDate);
  if (completed) return { date: completed, source: 'completedDate' };

  const actualEnds = (project.scheduleTasks ?? [])
    .map((task) => isoDate(task.actualEnd))
    .filter(Boolean)
    .sort();
  if (actualEnds.length > 0) {
    return { date: actualEnds[actualEnds.length - 1], source: 'actualTaskEnd' };
  }

  return { date: '', source: 'none' };
}

export function latestActualTaskEnd(
  project: Pick<Project, 'scheduleTasks'>
): string {
  return resolveBonusCompletionDate({ scheduleTasks: project.scheduleTasks }).date;
}
