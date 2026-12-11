import {
  MaterialApprovalDecision,
  MaterialItem,
  SampleApprovalStatus,
  SampleItem,
  StandardMaterialCategory,
  UserAccount,
} from '../types/nikkoh';

export const STANDARD_MATERIAL_GROUPS: readonly StandardMaterialCategory[] = [
  'Trần',
  'Tường',
  'Sàn',
  'Đồ nội thất',
  'M&E',
  'Đèn',
  'Khác',
] as const;

const STANDARD_SET = new Set<string>(STANDARD_MATERIAL_GROUPS);

/**
 * Chuẩn hóa nhóm vật liệu cũ trên Supabase về đúng 7 nhóm tiêu chuẩn
 * mà không làm mất dữ liệu hiện có của các dự án cũ.
 */
export function normalizeMaterialCategory(rawCategory?: string | null): StandardMaterialCategory {
  const trimmed = (rawCategory ?? '').trim();
  if (STANDARD_SET.has(trimmed)) {
    return trimmed as StandardMaterialCategory;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('trần') || lower.includes('ceiling')) return 'Trần';
  if (lower.includes('sơn') || lower.includes('tường') || lower.includes('wall') || lower.includes('giấy dán')) {
    return 'Tường';
  }
  if (lower.includes('gạch') || lower.includes('đá') || lower.includes('sàn') || lower.includes('floor')) {
    return 'Sàn';
  }
  if (
    lower.includes('gỗ') ||
    lower.includes('laminate') ||
    lower.includes('melamine') ||
    lower.includes('bọc nệm') ||
    lower.includes('nội thất')
  ) {
    return 'Đồ nội thất';
  }
  if (lower.includes('m&e') || lower.includes('điện') || lower.includes('nước') || lower.includes('hvac')) {
    return 'M&E';
  }
  if (lower.includes('đèn') || lower.includes('chiếu sáng') || lower.includes('light')) {
    return 'Đèn';
  }
  return 'Khác';
}

/**
 * Cho phép PM, GĐDA, Giám đốc hoặc Khách hàng / TVGS / Thiết kế (đối tác chưa bị khóa)
 * tích chọn trực tiếp trạng thái phê duyệt YES | NO | RE-SUBMIT trên bảng vật liệu & trình duyệt mẫu.
 */
export function canToggleMaterialApproval(user?: UserAccount | null): boolean {
  if (!user) return false;
  if (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'PROJECT_DIRECTOR' ||
    user.role === 'PM'
  ) {
    return true;
  }
  if (
    user.role === 'CLIENT_OWNER' ||
    user.role === 'CLIENT_CONSULTANT' ||
    user.role === 'CLIENT_DESIGNER'
  ) {
    return (
      user.partnerAccessStage !== 'LOCKED_SETTLED' &&
      user.partnerAccessStage !== 'WARRANTY_ONLY'
    );
  }
  return false;
}

export function applyMaterialApprovalDecision(
  item: MaterialItem,
  decision: MaterialApprovalDecision | undefined,
  actorName: string,
  todayStr = new Date().toISOString().slice(0, 10)
): MaterialItem {
  if (!decision) {
    return {
      ...item,
      approvalStatus: undefined,
      approvedByName: undefined,
      approvedDate: undefined,
    };
  }
  return {
    ...item,
    approvalStatus: decision,
    approvedByName: actorName.trim() || item.approvedByName,
    approvedDate: decision === 'YES' ? todayStr : undefined,
  };
}

export function resolveSampleDecision(
  sample: Pick<SampleItem, 'status' | 'approvalDecision'>
): MaterialApprovalDecision | undefined {
  if (sample.approvalDecision) return sample.approvalDecision;
  if (sample.status === 'Đã duyệt - Approved') return 'YES';
  if (sample.status === 'Không duyệt - Rejected') return 'NO';
  if (sample.status === 'Yêu cầu trình lại - Revise & Resubmit') return 'RE-SUBMIT';
  return undefined;
}

export function decisionToSampleStatus(
  decision: MaterialApprovalDecision | undefined
): SampleApprovalStatus {
  if (decision === 'YES') return 'Đã duyệt - Approved';
  if (decision === 'NO') return 'Không duyệt - Rejected';
  if (decision === 'RE-SUBMIT') return 'Yêu cầu trình lại - Revise & Resubmit';
  return 'Đã trình - Chờ duyệt';
}
