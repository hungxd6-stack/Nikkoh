import {
  Kt02Entry,
  PoEditAuditLog,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { computePoFinancials, formatPoDisplayNumber } from './purchaseOrders';
import { isAccountantPoDelegated } from './permissions';

export const DEFAULT_DUPLICATE_AUDIT_SUGGESTION =
  'Kiểm tra nghi ngờ trùng lặp PO cùng nhà thầu';

export const QUICK_AUDIT_SUGGESTIONS: string[] = [
  DEFAULT_DUPLICATE_AUDIT_SUGGESTION,
  'Kiểm tra chênh lệch giá trị quyết toán so với hợp đồng gốc',
  'Xác minh lại hạng mục vật tư / khối lượng có bị lập trùng không',
];

/**
 * Chuẩn hóa tên nhà thầu để so khớp không phân biệt chữ hoa/thường và dấu cách thừa.
 * (Giữ nguyên dấu tiếng Việt để tránh gộp nhầm 2 tên khác hẳn nghĩa, đồng thời gom mọi khoảng trắng về 1 dấu cách).
 */
export function normalizeVendorNameForDuplicateCheck(
  name: string | undefined | null
): string {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface DuplicateVendorPoStats {
  countByNormalizedName: Map<string, number>;
  posByNormalizedName: Map<string, PurchaseOrder[]>;
  getDuplicateCountForPo: (po: Pick<PurchaseOrder, 'status' | 'partnerName'> | null | undefined) => number;
  getDuplicateCountForVendorName: (vendorName: string | undefined | null) => number;
  getSiblingActivePos: (po: Pick<PurchaseOrder, 'id' | 'partnerName' | 'status'> | null | undefined) => PurchaseOrder[];
  totalDuplicateVendorGroups: number;
  pendingAuditCount: number;
}

/**
 * Thống kê các PO đang hoạt động (`status !== 'CANCELLED'`) có cùng tên nhà thầu
 * (so khớp không phân biệt hoa/thường và dấu cách thừa).
 * Không tự động xóa hay gộp đè — chỉ trả về số đếm để gắn nhãn cảnh báo trực quan
 * `⚠️ Có [N] PO cùng nhà thầu` khi N >= 2.
 */
export function getDuplicateVendorPoStats(
  purchaseOrders: PurchaseOrder[] | undefined | null
): DuplicateVendorPoStats {
  const pos = Array.isArray(purchaseOrders) ? purchaseOrders : [];
  const posByNormalizedName = new Map<string, PurchaseOrder[]>();
  let pendingAuditCount = 0;

  for (const po of pos) {
    if (po.status === 'CANCELLED') continue;
    if (po.needsPurchasingAudit) {
      pendingAuditCount += 1;
    }
    const key = normalizeVendorNameForDuplicateCheck(po.partnerName);
    if (!key) continue;
    const list = posByNormalizedName.get(key) ?? [];
    list.push(po);
    posByNormalizedName.set(key, list);
  }

  const countByNormalizedName = new Map<string, number>();
  let totalDuplicateVendorGroups = 0;
  for (const [key, list] of posByNormalizedName.entries()) {
    countByNormalizedName.set(key, list.length);
    if (list.length >= 2) {
      totalDuplicateVendorGroups += 1;
    }
  }

  const getDuplicateCountForVendorName = (vendorName: string | undefined | null): number => {
    const key = normalizeVendorNameForDuplicateCheck(vendorName);
    if (!key) return 0;
    const count = countByNormalizedName.get(key) ?? 0;
    return count >= 2 ? count : 0;
  };

  const getDuplicateCountForPo = (
    po: Pick<PurchaseOrder, 'status' | 'partnerName'> | null | undefined
  ): number => {
    if (!po || po.status === 'CANCELLED') return 0;
    return getDuplicateCountForVendorName(po.partnerName);
  };

  const getSiblingActivePos = (
    po: Pick<PurchaseOrder, 'id' | 'partnerName' | 'status'> | null | undefined
  ): PurchaseOrder[] => {
    if (!po || po.status === 'CANCELLED') return [];
    const key = normalizeVendorNameForDuplicateCheck(po.partnerName);
    if (!key) return [];
    return (posByNormalizedName.get(key) ?? []).filter((other) => other.id !== po.id);
  };

  return {
    countByNormalizedName,
    posByNormalizedName,
    getDuplicateCountForPo,
    getDuplicateCountForVendorName,
    getSiblingActivePos,
    totalDuplicateVendorGroups,
    pendingAuditCount,
  };
}

/**
 * Quyền bấm nút "🔍 Yêu cầu Purchasing kiểm tra":
 * Dành cho Giám đốc (`SUPER_ADMIN`), PM (`PM`) và Kế toán (`ACCOUNTANT`) trên mọi PO chưa bị hủy.
 */
export function canRequestPurchasingAudit(
  user: Pick<UserAccount, 'role'> | null | undefined,
  po: Pick<PurchaseOrder, 'status'> | null | undefined
): boolean {
  if (!user || !po) return false;
  if (po.status === 'CANCELLED') return false;
  return (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'PM' ||
    user.role === 'ACCOUNTANT'
  );
}

/**
 * Quyền tiếp nhận & xử lý PO đang bị gắn cờ "Cần kiểm tra bất thường":
 * Dành cho Purchasing (`PURCHASING`), hoặc Kế toán được ủy quyền kiêm nhiệm PO khi dự án không có Purchasing.
 */
export function canPurchasingResolveAudit(
  user: Pick<UserAccount, 'role'> | null | undefined,
  po: Pick<PurchaseOrder, 'status' | 'needsPurchasingAudit'> | null | undefined,
  project?: Project,
  users?: UserAccount[]
): boolean {
  if (!user || !po) return false;
  if (po.status === 'CANCELLED' || !po.needsPurchasingAudit) return false;
  if (user.role === 'PURCHASING') return true;
  if (user.role === 'ACCOUNTANT' && project && isAccountantPoDelegated(project, users)) {
    return true;
  }
  return false;
}

/**
 * Nút "🗑️ Xóa dòng trùng" bên cạnh "Điều chỉnh PO" trên các dòng đã thanh toán:
 * Dành riêng cho Giám đốc (`SUPER_ADMIN`) để dọn các dòng bị import trùng trước đây.
 */
export function canSuperAdminDeleteDuplicatePaidPo(
  user: Pick<UserAccount, 'role'> | null | undefined,
  po: Pick<PurchaseOrder, 'status'> | null | undefined,
  isPaidRow: boolean
): boolean {
  if (!user || !po) return false;
  if (user.role !== 'SUPER_ADMIN') return false;
  if (po.status === 'CANCELLED') return false;
  return isPaidRow;
}

export interface PoAuditMutationResult {
  ok: boolean;
  error?: string;
  project?: Project;
  updatedPo?: PurchaseOrder;
  notificationTitle?: string;
  notificationMessage?: string;
  requesterUserId?: string;
}

/**
 * Bước 1 (Quản lý: Giám đốc / PM / Kế toán): Gửi yêu cầu Purchasing kiểm tra bất thường / nghi ngờ trùng PO.
 */
export function applyRequestPurchasingAudit(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  auditNote: string,
  nowIso = new Date().toISOString()
): PoAuditMutationResult {
  const cleanNote = (auditNote || '').trim();
  if (cleanNote.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập nội dung cần Purchasing kiểm tra (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần kiểm tra.' };
  }
  if (!canRequestPurchasingAudit(actor, existing)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc, PM hoặc Kế toán mới có quyền gửi yêu cầu Purchasing kiểm tra.',
    };
  }

  const poDisplay = formatPoDisplayNumber(existing.poNumber, existing.revision);
  const logItem: PoEditAuditLog = {
    id: `po-audit-req-${Date.now()}`,
    revisionNo: existing.revision ?? 0,
    target: 'PO',
    fieldKey: 'needsPurchasingAudit',
    fieldLabel: 'Yêu cầu Purchasing kiểm tra bất thường',
    oldValue: existing.needsPurchasingAudit ? existing.auditNote || 'Đang chờ kiểm tra' : 'Bình thường',
    newValue: cleanNote,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...existing,
    needsPurchasingAudit: true,
    auditStatus: 'PENDING',
    auditNote: cleanNote,
    auditRequestedBy: actor.name,
    auditRequestedById: actor.id,
    auditRequestedByRole: actor.role,
    auditRequestedAt: nowIso,
    auditHistory: [
      {
        id: `audit-h-${Date.now()}`,
        action: 'REQUESTED',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: cleanNote,
        at: nowIso,
      },
      ...(existing.auditHistory ?? []),
    ],
    editHistory: [logItem, ...(existing.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextProject: Project = {
    ...project,
    purchaseOrders: (project.purchaseOrders ?? []).map((p) =>
      p.id === poId ? updatedPo : p
    ),
  };

  return {
    ok: true,
    project: nextProject,
    updatedPo,
    notificationTitle: `Yêu cầu kiểm tra PO ${poDisplay} — ${project.code}`,
    notificationMessage: `${actor.name} yêu cầu Purchasing kiểm tra PO ${poDisplay} (${existing.partnerName}) tại dự án ${project.name}: "${cleanNote}".`,
  };
}

/**
 * Bước 2A (Purchasing): Xác nhận PO hợp lệ (Không trùng) kèm ghi chú giải trình -> tắt cờ cảnh báo & phản hồi người yêu cầu.
 */
export function applyConfirmPoAuditValid(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  resolutionNote: string,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): PoAuditMutationResult {
  const cleanNote = (resolutionNote || '').trim();
  if (cleanNote.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập ghi chú giải trình xác nhận hợp lệ (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
  }
  if (!canPurchasingResolveAudit(actor, existing, project, users)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing (hoặc Kế toán kiêm nhiệm) mới có quyền xử lý yêu cầu kiểm tra bất thường này.',
    };
  }

  const poDisplay = formatPoDisplayNumber(existing.poNumber, existing.revision);
  const logItem: PoEditAuditLog = {
    id: `po-audit-valid-${Date.now()}`,
    revisionNo: existing.revision ?? 0,
    target: 'PO',
    fieldKey: 'auditStatus',
    fieldLabel: 'Purchasing xác nhận hợp lệ (Không trùng)',
    oldValue: existing.auditNote || 'Cần kiểm tra bất thường',
    newValue: cleanNote,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...existing,
    needsPurchasingAudit: false,
    auditStatus: 'VERIFIED_VALID',
    auditResolvedNote: cleanNote,
    auditResolvedBy: actor.name,
    auditResolvedById: actor.id,
    auditResolvedAt: nowIso,
    auditHistory: [
      {
        id: `audit-h-${Date.now()}`,
        action: 'CONFIRMED_VALID',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: cleanNote,
        at: nowIso,
      },
      ...(existing.auditHistory ?? []),
    ],
    editHistory: [logItem, ...(existing.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextProject: Project = {
    ...project,
    purchaseOrders: (project.purchaseOrders ?? []).map((p) =>
      p.id === poId ? updatedPo : p
    ),
  };

  return {
    ok: true,
    project: nextProject,
    updatedPo,
    requesterUserId: existing.auditRequestedById,
    notificationTitle: `Purchasing xác nhận PO ${poDisplay} hợp lệ — ${project.code}`,
    notificationMessage: `Purchasing ${actor.name} đã xác nhận PO ${poDisplay} (${existing.partnerName}) tại dự án ${project.name} là hợp lệ (không trùng) — Giải trình: "${cleanNote}".`,
  };
}

/**
 * Bước 2B (Purchasing): Hủy bỏ PO trùng lặp -> chuyển PO sang CANCELLED,
 * tự động loại khỏi tổng chi phí dự án trên Bảng KT-02, lưu vết lịch sử và gửi thông báo hoàn tất cho Quản lý.
 */
export function applyCancelDuplicatePoAudit(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  reason: string,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): PoAuditMutationResult {
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập lý do hủy bỏ PO trùng lặp (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO).' };
  }
  if (!canPurchasingResolveAudit(actor, existing, project, users)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing (hoặc Kế toán kiêm nhiệm) mới có quyền hủy PO trùng lặp đang kiểm tra.',
    };
  }

  const poDisplay = formatPoDisplayNumber(existing.poNumber, existing.revision);
  const fin = computePoFinancials(existing);
  const cancelledAmount =
    fin.hasFinalSettlement && (fin.finalSettlementAmount ?? 0) > 0
      ? fin.finalSettlementAmount!
      : fin.totalAmount;

  const logItem: PoEditAuditLog = {
    id: `po-audit-cancel-${Date.now()}`,
    revisionNo: existing.revision ?? 0,
    target: 'PO',
    fieldKey: 'status',
    fieldLabel: 'Hủy bỏ PO trùng lặp (Xử lý bất thường)',
    oldValue: `${existing.status} (${formatVND(cancelledAmount)})`,
    newValue: `CANCELLED — ${cleanReason}`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const cancelledPo: PurchaseOrder = {
    ...existing,
    status: 'CANCELLED',
    needsPurchasingAudit: false,
    auditStatus: 'CANCELLED_DUPLICATE',
    auditResolvedNote: cleanReason,
    auditResolvedBy: actor.name,
    auditResolvedById: actor.id,
    auditResolvedAt: nowIso,
    cancelledById: actor.id,
    cancelledByName: actor.name,
    cancelledByRole: actor.role,
    cancelledAt: nowIso,
    cancelReason: `PO trùng lặp — ${cleanReason}`,
    postCompletionEditedFields: [],
    contractPostCompletionEditedFields: [],
    auditHistory: [
      {
        id: `audit-h-${Date.now()}`,
        action: 'CANCELLED_DUPLICATE',
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        note: cleanReason,
        at: nowIso,
      },
      ...(existing.auditHistory ?? []),
    ],
    editHistory: [logItem, ...(existing.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === poId ? cancelledPo : p
  );

  // Loại bỏ các phiếu ĐNTT chưa thanh toán của PO bị hủy trùng
  const nextPaymentRequests = (project.paymentRequests ?? []).filter(
    (r) => !(r.poId === poId && r.status !== 'PAID')
  );

  // Đánh dấu lưu vết DELETED cho dòng KT-02 liên kết để tự động trừ ngay khỏi tổng chi phí dự án (Thực chi & Dự chi)
  const nextKt02Entries: Kt02Entry[] = (project.kt02Entries ?? []).map((entry) => {
    const isLinked =
      entry.purchaseOrderId === poId ||
      (existing.linkedKt02EntryId && entry.id === existing.linkedKt02EntryId);
    if (!isLinked) return entry;
    return {
      ...entry,
      recordState: 'DELETED',
      deletedById: actor.id,
      deletedByName: actor.name,
      deletedAt: nowIso,
      deleteReason: `Hủy bỏ PO trùng lặp ${poDisplay}: ${cleanReason}`,
      updatedAt: nowIso,
    };
  });

  const nextProject: Project = {
    ...project,
    purchaseOrders: nextPos,
    paymentRequests: nextPaymentRequests,
    kt02Entries: nextKt02Entries,
  };

  return {
    ok: true,
    project: nextProject,
    updatedPo: cancelledPo,
    requesterUserId: existing.auditRequestedById,
    notificationTitle: `Đã hủy bỏ PO trùng lặp ${poDisplay} — ${project.code}`,
    notificationMessage: `Purchasing ${actor.name} đã hủy bỏ PO trùng lặp ${poDisplay} (${existing.partnerName}, ${formatVND(cancelledAmount)}) tại dự án ${project.name} và tự động trừ khỏi tổng chi phí KT-02 — Lý do: "${cleanReason}".`,
  };
}

/**
 * Giám đốc (`SUPER_ADMIN`) xóa trực tiếp một dòng PO đã thanh toán bị import trùng trước đây
 * (nút `🗑️ Xóa dòng trùng` cạnh `Điều chỉnh PO`).
 */
export function applySuperAdminDeleteDuplicatePo(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  reason: string,
  nowIso = new Date().toISOString()
): PoAuditMutationResult {
  if (actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền xóa dòng PO trùng đã thanh toán.',
    };
  }
  const cleanReason = (reason || '').trim() || 'Xóa dòng PO bị import trùng lặp';
  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng PO cần xóa.' };
  }

  const poDisplay = formatPoDisplayNumber(existing.poNumber, existing.revision);
  const nextPos = (project.purchaseOrders ?? []).filter((p) => p.id !== poId);
  const nextPaymentRequests = (project.paymentRequests ?? []).filter(
    (r) => r.poId !== poId
  );
  // Đánh dấu lưu vết DELETED cho dòng KT-02 liên kết (hoặc xóa khỏi danh sách active) để trừ khỏi tổng chi phí
  const nextKt02Entries: Kt02Entry[] = (project.kt02Entries ?? []).map((entry) => {
    const isLinked =
      entry.purchaseOrderId === poId ||
      (existing.linkedKt02EntryId && entry.id === existing.linkedKt02EntryId);
    if (!isLinked) return entry;
    return {
      ...entry,
      recordState: 'DELETED',
      deletedById: actor.id,
      deletedByName: actor.name,
      deletedAt: nowIso,
      deleteReason: `Giám đốc xóa dòng PO trùng ${poDisplay}: ${cleanReason}`,
      updatedAt: nowIso,
    };
  });

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: nextPos,
      paymentRequests: nextPaymentRequests,
      kt02Entries: nextKt02Entries,
    },
    notificationTitle: `Xóa dòng PO trùng ${poDisplay} — ${project.code}`,
    notificationMessage: `Giám đốc ${actor.name} đã xóa dòng PO trùng ${poDisplay} (${existing.partnerName}) tại dự án ${project.name} — Lý do: ${cleanReason}.`,
  };
}
