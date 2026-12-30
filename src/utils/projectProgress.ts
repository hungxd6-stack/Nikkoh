import { Project } from '../types/nikkoh';
import { computePoFinancials } from './purchaseOrders';

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Tiến độ hiển thị: dự án hoàn thành = 100%; còn lại lấy nhật ký ngày mới nhất, rồi mới lấy trung bình hạng mục. */
export function resolveProjectProgressPercent(project: Project): number {
  if (project.stage === 'COMPLETED' || project.handoverAccepted) {
    return 100;
  }

  const reports = [...(project.dailyReports ?? [])]
    .filter((report) => typeof report.actualProgressPercent === 'number')
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (reports.length > 0) {
    return clampPercent(Number(reports[0].actualProgressPercent));
  }

  const tasks = project.scheduleTasks ?? [];
  if (tasks.length > 0) {
    const avg =
      tasks.reduce((sum, task) => sum + (Number(task.actualProgress) || 0), 0) / tasks.length;
    return clampPercent(avg);
  }

  return 0;
}

export function isProjectExecutionLocked(project: Project): boolean {
  return project.stage === 'COMPLETED' || Boolean(project.handoverAccepted);
}

export function listPoVaultDocs(
  project: Project,
  poId: string
): Array<{ category: string; fileName: string; fileUrl: string }> {
  const fromHeader = (
    (project.sampleHeader as unknown as Record<string, unknown> | undefined)?._contractDocVault as
      | Record<string, Array<{ category: string; fileName: string; fileUrl: string }>>
      | undefined
  )?.[poId];
  let fromStorage: Array<{ category: string; fileName: string; fileUrl: string }> = [];
  if (typeof window !== 'undefined') {
    try {
      const vaultRaw = window.localStorage.getItem(`nikkoh_po_doc_vault_${project.id}`);
      if (vaultRaw) {
        const vault = JSON.parse(vaultRaw) as Record<string, Array<{ category: string; fileName: string; fileUrl: string }>>;
        if (vault && Array.isArray(vault[poId])) fromStorage = vault[poId];
      }
    } catch {
      // ignore storage read error
    }
    try {
      const raw = window.localStorage.getItem(`nikkoh_po_docs_${project.id}_${poId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) fromStorage = [...fromStorage, ...parsed];
      }
    } catch {
      // ignore storage read error
    }
  }
  const combined = [...(Array.isArray(fromHeader) ? fromHeader : []), ...fromStorage];
  const seen = new Set<string>();
  return combined.filter((d) => {
    const k = `${d.category}|${d.fileName}|${d.fileUrl}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function listPaidPosMissingAcceptance(project: Project): string[] {
  const missing: string[] = [];
  for (const po of project.purchaseOrders ?? []) {
    if (po.status === 'CANCELLED' || po.isPaidFromAdvance) continue;
    const docs = listPoVaultDocs(project, po.id);
    const hasAcceptance = docs.some((d) => d.category === 'ACCEPTANCE');
    if (hasAcceptance) continue;
    const paid = computePoFinancials(po).paidTotal > 0;
    if (paid) {
      missing.push(`${po.poNumber || po.id} — ${po.partnerName}: đã chi nhưng chưa có biên bản NT`);
    }
  }
  return missing;
}
