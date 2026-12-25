import {
  AppNotification,
  ContractVariation,
  ExpenseApprovalStatus,
  ExpenseCategory,
  ExpenseItem,
  Project,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import { calculateExpenseAfterTax } from './calculations';
import { formatVND } from './formatters';

import {
  deserializeExpenseMetaFromGhiChu,
  getOtherExpenseFlowLabel,
  serializeExpenseMetaToGhiChu,
} from './otherExpenses';

export interface ChiPhiRecordRow {
  id: string;
  du_an_id: string;
  loai_ban_ghi: 'CHI_PHI' | 'PHAT_SINH_CDT';
  hang_muc: string;
  dien_giai: string;
  so_tien_truoc_thue: number;
  thue_vat: number;
  thue_tncn: number;
  trang_thai_duyet: ExpenseApprovalStatus;
  nguoi_nhap: string;
  vai_tro_nguoi_nhap: string;
  chung_tu_ten: string;
  chung_tu_url?: string | null;
  ngay_chi: string;
  la_phat_sinh: boolean;
  ghi_chu: string;
}

export type ChiPhiRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export function toChiPhiExpenseRow(projectId: string, e: ExpenseItem): ChiPhiRecordRow {
  return {
    id: e.id,
    du_an_id: projectId,
    loai_ban_ghi: 'CHI_PHI',
    hang_muc: e.category,
    dien_giai: e.description,
    so_tien_truoc_thue: Number(e.preTaxAmount) || 0,
    thue_vat: Number(e.vatPercent) || 0,
    thue_tncn: Number(e.tncnPercent) || 0,
    trang_thai_duyet: e.approvalStatus ?? 'Đã duyệt',
    nguoi_nhap: e.enteredBy,
    vai_tro_nguoi_nhap: e.enteredByRole,
    chung_tu_ten: e.attachmentName,
    chung_tu_url: e.attachmentUrl ?? null,
    ngay_chi: e.date,
    la_phat_sinh: Boolean(e.isVariation),
    ghi_chu: serializeExpenseMetaToGhiChu(e),
  };
}

export function toChiPhiVariationRow(
  projectId: string,
  v: ContractVariation
): ChiPhiRecordRow {
  return {
    id: v.id,
    du_an_id: projectId,
    loai_ban_ghi: 'PHAT_SINH_CDT',
    hang_muc: 'Phát sinh hợp đồng CĐT',
    dien_giai: v.title,
    so_tien_truoc_thue: Number(v.amount) || 0,
    thue_vat: 0,
    thue_tncn: 0,
    trang_thai_duyet: 'Đã duyệt',
    nguoi_nhap: v.createdBy,
    vai_tro_nguoi_nhap: 'SUPER_ADMIN',
    chung_tu_ten: 'PhuLuc_HopDong_CDT.pdf',
    chung_tu_url: null,
    ngay_chi: v.createdAt,
    la_phat_sinh: true,
    ghi_chu: v.note ?? '',
  };
}

export function fromChiPhiRowToExpense(row: ChiPhiRecordRow): ExpenseItem {
  return deserializeExpenseMetaFromGhiChu(row.ghi_chu, {
    id: row.id,
    category: row.hang_muc as ExpenseCategory,
    description: row.dien_giai,
    preTaxAmount: Number(row.so_tien_truoc_thue) || 0,
    vatPercent: Number(row.thue_vat) || 0,
    tncnPercent: Number(row.thue_tncn) || 0,
    approvalStatus: row.trang_thai_duyet ?? 'Đã duyệt',
    enteredBy: row.nguoi_nhap,
    enteredByRole: row.vai_tro_nguoi_nhap as RoleId,
    attachmentName: row.chung_tu_ten ?? '',
    attachmentUrl: row.chung_tu_url ?? undefined,
    date: row.ngay_chi,
    isVariation: Boolean(row.la_phat_sinh),
  });
}

export function fromChiPhiRowToVariation(row: ChiPhiRecordRow): ContractVariation {
  return {
    id: row.id,
    title: row.dien_giai,
    amount: Number(row.so_tien_truoc_thue) || 0,
    createdAt: row.ngay_chi,
    createdBy: row.nguoi_nhap,
    note: row.ghi_chu ?? '',
  };
}

export interface ChiPhiDeltaResult {
  projects: Project[];
  affectedProject?: Project;
  changedExpense?: ExpenseItem;
  wasInserted: boolean;
}

/**
 * Áp dụng thay đổi Realtime (INSERT / UPDATE / DELETE) từ bảng `chi_phi`
 * trực tiếp vào mảng `expenses` hoặc `contractVariations` của dự án tương ứng một cách bất biến & idempotent.
 */
export function applyChiPhiRealtimeDelta(
  projects: Project[],
  eventType: ChiPhiRealtimeEventType,
  newRow: ChiPhiRecordRow | null,
  oldRow: { id?: string; du_an_id?: string } | null
): ChiPhiDeltaResult {
  const rowId = newRow?.id ?? oldRow?.id;
  if (!rowId) {
    return { projects, wasInserted: false };
  }

  const targetProjectId = newRow?.du_an_id ?? oldRow?.du_an_id;

  if (eventType === 'DELETE') {
    let affectedProject: Project | undefined;
    const nextProjects = projects.map((p) => {
      if (targetProjectId && p.id !== targetProjectId) return p;
      const hadExpense = p.expenses.some((e) => e.id === rowId);
      const hadVariation = p.contractVariations.some((v) => v.id === rowId);
      if (!hadExpense && !hadVariation) return p;
      const updated: Project = {
        ...p,
        expenses: p.expenses.filter((e) => e.id !== rowId),
        contractVariations: p.contractVariations.filter((v) => v.id !== rowId),
      };
      affectedProject = updated;
      return updated;
    });
    return { projects: nextProjects, affectedProject, wasInserted: false };
  }

  if (!newRow) {
    return { projects, wasInserted: false };
  }

  let affectedProject: Project | undefined;
  let changedExpense: ExpenseItem | undefined;
  let wasInserted = false;

  const nextProjects = projects.map((p) => {
    if (p.id !== newRow.du_an_id) return p;

    if (newRow.loai_ban_ghi === 'PHAT_SINH_CDT') {
      const variation = fromChiPhiRowToVariation(newRow);
      const exists = p.contractVariations.some((v) => v.id === variation.id);
      const nextVariations = exists
        ? p.contractVariations.map((v) => (v.id === variation.id ? variation : v))
        : [...p.contractVariations, variation];
      wasInserted = !exists;
      const updated = { ...p, contractVariations: nextVariations };
      affectedProject = updated;
      return updated;
    }

    const expense = fromChiPhiRowToExpense(newRow);
    changedExpense = expense;
    const exists = p.expenses.some((e) => e.id === expense.id);
    const nextExpenses = exists
      ? p.expenses.map((e) => (e.id === expense.id ? expense : e))
      : [...p.expenses, expense];
    wasInserted = !exists;
    const updated = { ...p, expenses: nextExpenses };
    affectedProject = updated;
    return updated;
  });

  return {
    projects: nextProjects,
    affectedProject,
    changedExpense,
    wasInserted,
  };
}

/**
 * Xác định chính xác danh sách người nhận thông báo chi phí của dự án:
 * Giám đốc công ty (Super Admin), Kế toán dự án (hoặc Kế toán công ty nếu dự án chưa gán Kế toán),
 * GĐDA và PM phụ trách của dự án đó.
 */
export function getExpenseNotificationRecipients(
  project: Project,
  users: UserAccount[]
): { targetRoles: RoleId[]; targetUserIds: string[] } {
  const activeUsers = users.filter((u) => u.status === 'ACTIVE');
  const ids = new Set<string>();

  for (const u of activeUsers) {
    if (u.role === 'SUPER_ADMIN') {
      ids.add(u.id);
    }
  }

  if (project.directorId) {
    ids.add(project.directorId);
  }
  const creatorUser = activeUsers.find((u) => u.id === project.createdById);
  if (creatorUser?.role === 'PROJECT_DIRECTOR') {
    ids.add(creatorUser.id);
  }

  if (project.leadPmId) {
    ids.add(project.leadPmId);
  }

  const teamAccountants: string[] = [];
  for (const memberId of project.teamMemberIds) {
    const member = activeUsers.find((u) => u.id === memberId);
    if (!member) continue;
    if (member.role === 'PM' || member.role === 'PROJECT_DIRECTOR') {
      ids.add(member.id);
    } else if (member.role === 'ACCOUNTANT') {
      teamAccountants.push(member.id);
      ids.add(member.id);
    }
  }

  if (teamAccountants.length === 0) {
    for (const u of activeUsers) {
      if (u.role === 'ACCOUNTANT') {
        ids.add(u.id);
      }
    }
  }

  return {
    targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT', 'PROJECT_DIRECTOR', 'PM'],
    targetUserIds: Array.from(ids),
  };
}

export function buildExpenseNotificationId(expenseId: string, suffix = 'created'): string {
  return `notif-exp-${expenseId}-${suffix}`;
}

export function buildExpenseSyncNotification(
  project: Project,
  expense: ExpenseItem,
  users: UserAccount[],
  options?: { id?: string; createdAt?: string; titlePrefix?: string }
): AppNotification {
  const afterTaxAmount = calculateExpenseAfterTax(expense);
  const { targetRoles, targetUserIds } = getExpenseNotificationRecipients(project, users);
  const isPending = expense.approvalStatus === 'Chờ duyệt';
  const flowSuffix = expense.flowType ? ` (${getOtherExpenseFlowLabel(expense.flowType)})` : '';

  return {
    id: options?.id ?? buildExpenseNotificationId(expense.id, 'created'),
    title:
      options?.titlePrefix ??
      (isPending
        ? `Đề xuất chi phí mới chờ xử lý — ${project.code}`
        : `Cập nhật chi phí dự án — ${project.code}`),
    message: `${expense.enteredBy} vừa cập nhật khoản chi phí ${expense.category}${flowSuffix} (${formatVND(afterTaxAmount)}) tại dự án ${project.name}`,
    type: isPending ? 'warning' : 'info',
    targetRoles,
    targetUserIds,
    projectId: project.id,
    createdAt: options?.createdAt ?? new Date().toISOString(),
    read: false,
  };
}
