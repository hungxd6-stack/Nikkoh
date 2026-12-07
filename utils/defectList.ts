import {
  DefectCategory,
  DefectPriority,
  DefectStatus,
  Project,
  ProjectDefectItem,
  UserAccount,
} from '../types/nikkoh';
import { canPartnerCreateDefect, canPartnerReviewDefects, isExternalPartner } from './permissions';

export const DEFECT_CATEGORIES: DefectCategory[] = [
  'Trần - Vách',
  'Sơn bả',
  'Sàn',
  'Đồ gỗ nội thất',
  'Điện - Chiếu sáng',
  'Cấp thoát nước',
  'Điều hòa MEP',
  'Kính - Kim loại',
  'Khác',
];

export const DEFECT_PRIORITIES: DefectPriority[] = ['Khẩn cấp', 'Trung bình', 'Nhẹ'];

export interface DefectStats {
  total: number;
  openOrInProgress: number;
  pendingReview: number;
  closedApproved: number;
  completionPercent: number;
}

export function computeDefectStats(items: ProjectDefectItem[] = []): DefectStats {
  const total = items.length;
  let openOrInProgress = 0;
  let pendingReview = 0;
  let closedApproved = 0;

  for (const item of items) {
    if (item.status === 'OPEN' || item.status === 'IN_PROGRESS') {
      openOrInProgress += 1;
    } else if (item.status === 'FIXED_PENDING_REVIEW') {
      pendingReview += 1;
    } else if (item.status === 'CLOSED_APPROVED') {
      closedApproved += 1;
    }
  }

  const completionPercent = total === 0 ? 0 : Math.round((closedApproved / total) * 100);
  return {
    total,
    openOrInProgress,
    pendingReview,
    closedApproved,
    completionPercent,
  };
}

export function getDefectStatusMeta(status: DefectStatus): {
  label: string;
  badgeClass: string;
  hexBg: string;
  hexText: string;
} {
  switch (status) {
    case 'OPEN':
      return {
        label: 'Đang mở / Chờ sửa',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
        hexBg: '#ffe4e6',
        hexText: '#9f1239',
      };
    case 'IN_PROGRESS':
      return {
        label: 'Đang khắc phục',
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
        hexBg: '#ffedd5',
        hexText: '#9a3412',
      };
    case 'FIXED_PENDING_REVIEW':
      return {
        label: 'Đã sửa — Chờ Khách duyệt',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
        hexBg: '#fef3c7',
        hexText: '#92400e',
      };
    case 'CLOSED_APPROVED':
      return {
        label: 'Khách đã duyệt đạt',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        hexBg: '#d1fae5',
        hexText: '#065f46',
      };
  }
}

export function getNextDefectCode(existing: ProjectDefectItem[] = []): string {
  let maxNum = 0;
  for (const item of existing) {
    const match = (item.code || '').match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const next = maxNum + 1;
  return `DEF-${String(next).padStart(2, '0')}`;
}

export function buildDefectListPdfFileName(
  projectCode: string,
  dateIso: string = new Date().toISOString().slice(0, 10)
): string {
  const cleanDate = dateIso.slice(0, 10).replace(/-/g, '.');
  const safeCode =
    (projectCode || 'DU_AN')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'DU_AN';
  return `${cleanDate}.Defect_List.${safeCode}.pdf`;
}

export interface CreateDefectPayload {
  area: string;
  priority: DefectPriority;
  category: DefectCategory;
  description: string;
  beforePhotoUrls: string[];
  assignedSupervisorId?: string;
  assignedSupervisorName?: string;
  subcontractorName?: string;
  dueDate?: string;
}

export function createDefectItem(
  project: Project,
  actor: UserAccount,
  payload: CreateDefectPayload,
  nowIso: string = new Date().toISOString()
): { ok: boolean; defect?: ProjectDefectItem; defects?: ProjectDefectItem[]; error?: string } {
  if (isExternalPartner(actor) && !canPartnerCreateDefect(actor)) {
    return {
      ok: false,
      error: 'Tài khoản đối tác hiện không ở trạng thái cho phép thêm Defect nghiệm thu.',
    };
  }
  const area = payload.area.trim();
  const description = payload.description.trim();
  if (!area) return { ok: false, error: 'Vui lòng nhập khu vực / vị trí xảy ra lỗi.' };
  if (!description) return { ok: false, error: 'Vui lòng nhập mô tả chi tiết lỗi.' };

  const existing = project.defectItems ?? [];
  const code = getNextDefectCode(existing);
  const defect: ProjectDefectItem = {
    id: `def-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    code,
    area,
    priority: payload.priority || 'Trung bình',
    category: payload.category || 'Khác',
    description,
    beforePhotoUrls: (payload.beforePhotoUrls ?? []).filter(Boolean),
    afterPhotoUrls: [],
    assignedSupervisorId: payload.assignedSupervisorId || undefined,
    assignedSupervisorName: payload.assignedSupervisorName?.trim() || undefined,
    subcontractorName: payload.subcontractorName?.trim() || undefined,
    dueDate: payload.dueDate || undefined,
    status: 'OPEN',
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
    history: [
      {
        id: `dlog-${Date.now()}`,
        action: 'CREATED',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: `Tạo lỗi ${code} tại ${area}`,
        createdAt: nowIso,
      },
    ],
  };

  return {
    ok: true,
    defect,
    defects: [...existing, defect],
  };
}

export function canInternalMarkDefectFixed(actor: UserAccount): boolean {
  if (isExternalPartner(actor)) return false;
  return (
    actor.role === 'SITE_SUPERVISOR' ||
    actor.role === 'PM' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    actor.role === 'SUPER_ADMIN'
  );
}

export function markDefectFixedByNikkoh(
  project: Project,
  actor: UserAccount,
  defectId: string,
  payload: { afterPhotoUrls: string[]; fixNote: string },
  nowIso: string = new Date().toISOString()
): { ok: boolean; defect?: ProjectDefectItem; defects?: ProjectDefectItem[]; error?: string } {
  if (!canInternalMarkDefectFixed(actor)) {
    return {
      ok: false,
      error: 'Chỉ Giám sát công trình, PM, GĐDA hoặc Giám đốc Nikkoh mới được báo đã sửa Defect.',
    };
  }

  const existing = project.defectItems ?? [];
  const target = existing.find((d) => d.id === defectId);
  if (!target) return { ok: false, error: 'Không tìm thấy mục Defect.' };

  const afterPhotos = (payload.afterPhotoUrls ?? []).filter(Boolean);
  const fixNote = (payload.fixNote ?? '').trim();
  if (afterPhotos.length === 0) {
    return {
      ok: false,
      error: 'Bắt buộc tải lên ít nhất 1 ảnh thực tế sau khi sửa chữa trước khi gửi Khách hàng duyệt.',
    };
  }
  if (!fixNote) {
    return { ok: false, error: 'Vui lòng nhập ghi chú phương án đã khắc phục.' };
  }

  const updated: ProjectDefectItem = {
    ...target,
    afterPhotoUrls: afterPhotos,
    fixNote,
    fixedById: actor.id,
    fixedByName: actor.name,
    fixedAt: nowIso,
    status: 'FIXED_PENDING_REVIEW',
    updatedAt: nowIso,
    history: [
      ...(target.history ?? []),
      {
        id: `dlog-fix-${Date.now()}`,
        action: 'MARKED_FIXED',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: fixNote,
        createdAt: nowIso,
      },
    ],
  };

  return {
    ok: true,
    defect: updated,
    defects: existing.map((d) => (d.id === defectId ? updated : d)),
  };
}

export function reviewDefectByClient(
  project: Project,
  actor: UserAccount,
  defectId: string,
  decision: 'APPROVE' | 'REJECT_REWORK',
  note: string = '',
  nowIso: string = new Date().toISOString()
): { ok: boolean; defect?: ProjectDefectItem; defects?: ProjectDefectItem[]; error?: string } {
  const canReview =
    canPartnerReviewDefects(actor) ||
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PROJECT_DIRECTOR';
  if (!canReview) {
    return {
      ok: false,
      error: 'Chỉ Chủ đầu tư (CLIENT_OWNER) hoặc Tư vấn Giám sát (CLIENT_CONSULTANT) mới có quyền duyệt nghiệm thu Defect.',
    };
  }

  const existing = project.defectItems ?? [];
  const target = existing.find((d) => d.id === defectId);
  if (!target) return { ok: false, error: 'Không tìm thấy mục Defect.' };
  if (target.status !== 'FIXED_PENDING_REVIEW') {
    return {
      ok: false,
      error: 'Mục Defect này chưa ở trạng thái "Đã sửa — Chờ Khách duyệt".',
    };
  }

  const trimmedNote = note.trim();
  if (decision === 'REJECT_REWORK' && !trimmedNote) {
    return {
      ok: false,
      error: 'Vui lòng nhập ghi chú điểm chưa đạt khi yêu cầu Nikkoh sửa lại.',
    };
  }

  const nextStatus: DefectStatus =
    decision === 'APPROVE' ? 'CLOSED_APPROVED' : 'IN_PROGRESS';

  const updated: ProjectDefectItem = {
    ...target,
    status: nextStatus,
    reviewedById: actor.id,
    reviewedByName: actor.name,
    reviewedByRole: actor.role,
    reviewedAt: nowIso,
    reviewNote: trimmedNote || (decision === 'APPROVE' ? 'Đã nghiệm thu đạt yêu cầu' : ''),
    updatedAt: nowIso,
    history: [
      ...(target.history ?? []),
      {
        id: `dlog-rev-${Date.now()}`,
        action: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED_REWORK',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: trimmedNote || (decision === 'APPROVE' ? 'Xác nhận đạt & Đóng Defect' : ''),
        createdAt: nowIso,
      },
    ],
  };

  return {
    ok: true,
    defect: updated,
    defects: existing.map((d) => (d.id === defectId ? updated : d)),
  };
}
