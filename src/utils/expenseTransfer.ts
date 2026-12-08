import {
  AppNotification,
  ExpenseItem,
  Kt02EditHistoryItem,
  Kt02Entry,
  OtherExpenseDnttData,
  Project,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateExpenseAfterTax,
  evaluateBudgetAlerts,
  isExpenseActiveRecord,
} from './calculations';
import { formatVND } from './formatters';
import {
  computeKt02RowMetrics,
  isKt02EntryActive,
  syncContractorsToKt02Entries,
} from './kt02';
import { canManageOrTransferExpense } from './permissions';

export function formatAuditDateTimeVN(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${hh}:${mm} ${dd}/${mo}/${yyyy}`;
}

export function getExpenseAuditStakeholderRecipients(
  project: Project,
  users: UserAccount[]
): { targetRoles: RoleId[]; targetUserIds: string[] } {
  const activeUsers = users.filter((u) => u.status === 'ACTIVE');
  const idSet = new Set<string>();

  // 1. Giám đốc công ty (SUPER_ADMIN) & Kế toán (ACCOUNTANT)
  for (const u of activeUsers) {
    if (u.role === 'SUPER_ADMIN' || u.role === 'ACCOUNTANT') {
      idSet.add(u.id);
    }
  }

  // 2. GĐDA, PM phụ trách chính, Người khởi tạo dự án & thành viên GĐDA/PM/KT trong team
  const directIds = [project.directorId, project.leadPmId, project.createdById].filter(
    (id): id is string => Boolean(id)
  );
  for (const id of directIds) {
    if (activeUsers.some((u) => u.id === id)) {
      idSet.add(id);
    }
  }

  for (const memberId of project.teamMemberIds ?? []) {
    const member = activeUsers.find((u) => u.id === memberId);
    if (
      member &&
      (member.role === 'PROJECT_DIRECTOR' ||
        member.role === 'PM' ||
        member.role === 'ACCOUNTANT')
    ) {
      idSet.add(member.id);
    }
  }

  return {
    targetRoles: ['SUPER_ADMIN', 'ACCOUNTANT', 'PROJECT_DIRECTOR', 'PM'],
    targetUserIds: Array.from(idSet),
  };
}

export function getTransferStakeholderRecipients(
  sourceProject: Project,
  targetProject: Project,
  users: UserAccount[]
): { targetRoles: RoleId[]; targetUserIds: string[] } {
  const src = getExpenseAuditStakeholderRecipients(sourceProject, users);
  const dst = getExpenseAuditStakeholderRecipients(targetProject, users);
  return {
    targetRoles: Array.from(new Set<RoleId>([...src.targetRoles, ...dst.targetRoles])),
    targetUserIds: Array.from(new Set<string>([...src.targetUserIds, ...dst.targetUserIds])),
  };
}

const STAGE_PRIORITY: Record<string, number> = {
  IN_EXECUTION: 0,
  INITIATED: 1,
  COMPLETED: 2,
  ARCHIVED: 3,
};

export function getTransferableTargetProjects(
  allProjects: Project[],
  sourceProjectId: string
): Project[] {
  return allProjects
    .filter((p) => p.id !== sourceProjectId)
    .sort((a, b) => {
      const sa = STAGE_PRIORITY[a.stage] ?? 9;
      const sb = STAGE_PRIORITY[b.stage] ?? 9;
      if (sa !== sb) return sa - sb;
      return a.code.localeCompare(b.code);
    });
}

function getKt02DisplayValue(entry: Kt02Entry): number {
  const m = computeKt02RowMetrics(entry);
  if (entry.isSettled && entry.settledAmount > 0) return entry.settledAmount;
  if (m.contractValueAfterTax > 0) return m.contractValueAfterTax;
  return m.paidTotal;
}

function buildTargetBudgetAlertNotification(
  prevTargetProject: Project,
  nextTargetProject: Project,
  users: UserAccount[],
  nowIso: string
): AppNotification | undefined {
  const prevBudget = evaluateBudgetAlerts(prevTargetProject);
  const nextBudget = evaluateBudgetAlerts(nextTargetProject);
  const recipients = getExpenseAuditStakeholderRecipients(nextTargetProject, users);

  if (!prevBudget.isOverTotalBudget && nextBudget.isOverTotalBudget) {
    return {
      id: `notif-tr-over100-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: 'danger',
      title: `Vượt 100% dự toán sau nhận điều chuyển: ${nextTargetProject.code}`,
      message: `Dự án ${nextTargetProject.code} - ${nextTargetProject.name} đã vượt 100% dự toán (${nextBudget.utilizationPercent}% · thực chi ${formatVND(nextBudget.actualTotal)} / dự toán ${formatVND(nextBudget.initialBudget)}) sau khi tiếp nhận khoản chi điều chuyển.`,
      projectId: nextTargetProject.id,
      targetRoles: recipients.targetRoles,
      targetUserIds: recipients.targetUserIds,
      read: false,
      createdAt: nowIso,
    };
  }

  if (!prevBudget.shouldTriggerAdvanceRequest && nextBudget.shouldTriggerAdvanceRequest) {
    return {
      id: `notif-tr-warn67-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: 'warning',
      title: `Chạm mốc ≥ 67% dự toán sau nhận điều chuyển: ${nextTargetProject.code}`,
      message: `Dự án ${nextTargetProject.code} - ${nextTargetProject.name} đã chạm mốc ${nextBudget.utilizationPercent}% dự toán (thực chi ${formatVND(nextBudget.actualTotal)} / dự toán ${formatVND(nextBudget.initialBudget)}) sau khi tiếp nhận khoản chi điều chuyển.`,
      projectId: nextTargetProject.id,
      targetRoles: recipients.targetRoles,
      targetUserIds: recipients.targetUserIds,
      read: false,
      createdAt: nowIso,
    };
  }

  return undefined;
}

export interface SoftDeleteKt02Result {
  ok: boolean;
  error?: string;
  updatedProject?: Project;
  deletedEntry?: Kt02Entry;
  notification?: AppNotification;
}

export function softDeleteKt02Entry(
  project: Project,
  entryId: string,
  reason: string,
  actor: UserAccount,
  users: UserAccount[],
  nowIso = new Date().toISOString()
): SoftDeleteKt02Result {
  if (!canManageOrTransferExpense(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, Kế toán, PM phụ trách chính hoặc Người khởi tạo dự án mới có quyền xóa khoản chi phí / công nợ.',
    };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập Lý do xóa khoản chi phí.' };
  }

  const materializedEntries = syncContractorsToKt02Entries(
    project.contractors,
    project.kt02Entries,
    actor,
    nowIso
  );
  const existing = materializedEntries.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ KT-02 cần xóa.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ này đã ở trạng thái xóa hoặc điều chuyển trước đó.',
    };
  }

  const displayValue = getKt02DisplayValue(existing);
  const historyItem: Kt02EditHistoryItem = {
    id: `kt02-h-del-${Date.now()}`,
    fieldLabel: 'Xóa khoản chi (Lưu vết)',
    oldValue: formatVND(displayValue),
    newValue: `ĐÃ XÓA (Loại trừ khỏi tổng chi) — Lý do: ${cleanReason}`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const deletedEntry: Kt02Entry = {
    ...existing,
    recordState: 'DELETED',
    deletedById: actor.id,
    deletedByName: actor.name,
    deletedAt: nowIso,
    deleteReason: cleanReason,
    hasEditWarning: false,
    editHistory: [historyItem, ...existing.editHistory],
    updatedAt: nowIso,
  };

  const updatedEntries = materializedEntries.map((e) =>
    e.id === entryId ? deletedEntry : e
  );
  const updatedProject: Project = {
    ...project,
    kt02Entries: updatedEntries,
  };

  const recipients = getExpenseAuditStakeholderRecipients(updatedProject, users);
  const itemLabel = `${existing.category} (${existing.vendorName} - ${existing.workScope})`;
  const notification: AppNotification = {
    id: `notif-del-kt02-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: 'warning',
    title: `Xóa khoản chi KT-02 — ${project.code}`,
    message: `${actor.name} đã XÓA khoản chi ${itemLabel} (${formatVND(displayValue)}) tại dự án ${project.code} - ${project.name}. Lý do: ${cleanReason}.`,
    projectId: project.id,
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
    read: false,
    createdAt: nowIso,
  };

  return {
    ok: true,
    updatedProject,
    deletedEntry,
    notification,
  };
}

export interface TransferKt02Result {
  ok: boolean;
  error?: string;
  updatedSourceProject?: Project;
  updatedTargetProject?: Project;
  sourceEntry?: Kt02Entry;
  targetEntry?: Kt02Entry;
  notification?: AppNotification;
  targetBudgetAlertNotification?: AppNotification;
}

export function transferKt02EntryToProject(
  sourceProject: Project,
  targetProject: Project,
  entryId: string,
  reason: string,
  actor: UserAccount,
  users: UserAccount[],
  nowIso = new Date().toISOString()
): TransferKt02Result {
  if (!canManageOrTransferExpense(actor, sourceProject)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, Kế toán, PM phụ trách chính hoặc Người khởi tạo dự án mới có quyền điều chuyển khoản chi sang dự án khác.',
    };
  }
  if (!targetProject || targetProject.id === sourceProject.id) {
    return {
      ok: false,
      error: 'Vui lòng chọn một Dự án đích khác với dự án hiện tại.',
    };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập Lý do điều chuyển dự án.' };
  }

  const materializedSource = syncContractorsToKt02Entries(
    sourceProject.contractors,
    sourceProject.kt02Entries,
    actor,
    nowIso
  );
  const existing = materializedSource.find((e) => e.id === entryId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy dòng công nợ KT-02 cần điều chuyển.' };
  }
  if (!isKt02EntryActive(existing)) {
    return {
      ok: false,
      error: 'Dòng công nợ này đã ở trạng thái xóa hoặc điều chuyển trước đó.',
    };
  }

  const displayValue = getKt02DisplayValue(existing);
  const targetEntryId = `kt02-tr-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  const sourceHistoryItem: Kt02EditHistoryItem = {
    id: `kt02-h-trout-${Date.now()}`,
    fieldLabel: 'Điều chuyển sang dự án khác',
    oldValue: `${sourceProject.code} (${formatVND(displayValue)})`,
    newValue: `ĐÃ DI CHUYỂN SANG ${targetProject.code} - ${targetProject.name} — Lý do: ${cleanReason}`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const sourceEntry: Kt02Entry = {
    ...existing,
    recordState: 'TRANSFERRED_OUT',
    transferredById: actor.id,
    transferredByName: actor.name,
    transferredAt: nowIso,
    transferReason: cleanReason,
    transferredToProjectId: targetProject.id,
    transferredToProjectCode: targetProject.code,
    transferredToProjectName: targetProject.name,
    transferredTargetId: targetEntryId,
    hasEditWarning: false,
    editHistory: [sourceHistoryItem, ...existing.editHistory],
    updatedAt: nowIso,
  };

  const targetHistoryItem: Kt02EditHistoryItem = {
    id: `kt02-h-trin-${Date.now()}`,
    fieldLabel: 'Nhận điều chuyển từ dự án khác',
    oldValue: `${sourceProject.code} - ${sourceProject.name}`,
    newValue: `${targetProject.code} (${formatVND(displayValue)}) — Lý do: ${cleanReason}`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const clonedInstallments = existing.installments.map((inst, idx) => ({
    ...inst,
    id: `kt02-inst-tr-${Date.now()}-${idx}`,
  }));

  const targetEntry: Kt02Entry = {
    ...existing,
    id: targetEntryId,
    contractorId: undefined,
    purchaseOrderId: undefined,
    installments: clonedInstallments,
    recordState: 'ACTIVE',
    deletedById: undefined,
    deletedByName: undefined,
    deletedAt: undefined,
    deleteReason: undefined,
    transferredById: undefined,
    transferredByName: undefined,
    transferredAt: undefined,
    transferReason: undefined,
    transferredToProjectId: undefined,
    transferredToProjectCode: undefined,
    transferredToProjectName: undefined,
    transferredTargetId: undefined,
    transferredFromProjectId: sourceProject.id,
    transferredFromProjectCode: sourceProject.code,
    transferredFromProjectName: sourceProject.name,
    transferredFromById: actor.id,
    transferredFromByName: actor.name,
    transferredFromAt: nowIso,
    transferInReason: cleanReason,
    transferredFromId: existing.id,
    hasEditWarning: false,
    editHistory: [targetHistoryItem, ...existing.editHistory],
    updatedAt: nowIso,
  };

  const updatedSourceProject: Project = {
    ...sourceProject,
    kt02Entries: materializedSource.map((e) =>
      e.id === entryId ? sourceEntry : e
    ),
  };

  const updatedTargetProject: Project = {
    ...targetProject,
    kt02Entries: [targetEntry, ...(targetProject.kt02Entries ?? [])],
  };

  const recipients = getTransferStakeholderRecipients(
    updatedSourceProject,
    updatedTargetProject,
    users
  );
  const itemLabel = `${existing.category} (${existing.vendorName} - ${existing.workScope})`;
  const notification: AppNotification = {
    id: `notif-tr-kt02-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: 'warning',
    title: `Điều chuyển khoản chi KT-02: ${sourceProject.code} → ${targetProject.code}`,
    message: `${actor.name} đã DI CHUYỂN khoản chi ${itemLabel} (${formatVND(displayValue)}) từ dự án ${sourceProject.code} - ${sourceProject.name} sang dự án ${targetProject.code} - ${targetProject.name}. Lý do: ${cleanReason}.`,
    projectId: sourceProject.id,
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
    read: false,
    createdAt: nowIso,
  };

  const targetBudgetAlertNotification = buildTargetBudgetAlertNotification(
    targetProject,
    updatedTargetProject,
    users,
    nowIso
  );

  return {
    ok: true,
    updatedSourceProject,
    updatedTargetProject,
    sourceEntry,
    targetEntry,
    notification,
    targetBudgetAlertNotification,
  };
}

export interface SoftDeleteOtherExpenseResult {
  ok: boolean;
  error?: string;
  updatedProject?: Project;
  deletedExpense?: ExpenseItem;
  notification?: AppNotification;
}

export function softDeleteOtherExpense(
  project: Project,
  expenseId: string,
  reason: string,
  actor: UserAccount,
  users: UserAccount[],
  nowIso = new Date().toISOString()
): SoftDeleteOtherExpenseResult {
  if (!canManageOrTransferExpense(actor, project)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, Kế toán, PM phụ trách chính hoặc Người khởi tạo dự án mới có quyền xóa khoản chi phí.',
    };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập Lý do xóa khoản chi phí.' };
  }

  const existing = project.expenses.find((e) => e.id === expenseId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản chi phí cần xóa.' };
  }
  if (!isExpenseActiveRecord(existing)) {
    return {
      ok: false,
      error: 'Khoản chi phí này đã ở trạng thái xóa hoặc điều chuyển trước đó.',
    };
  }

  const displayValue = calculateExpenseAfterTax(existing);
  const deletedExpense: ExpenseItem = {
    ...existing,
    recordState: 'DELETED',
    deletedById: actor.id,
    deletedByName: actor.name,
    deletedAt: nowIso,
    deleteReason: cleanReason,
  };

  const updatedProject: Project = {
    ...project,
    expenses: project.expenses.map((e) =>
      e.id === expenseId ? deletedExpense : e
    ),
  };

  const recipients = getExpenseAuditStakeholderRecipients(updatedProject, users);
  const itemLabel = `${existing.category} (${existing.description})`;
  const notification: AppNotification = {
    id: `notif-del-exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: 'warning',
    title: `Xóa khoản chi phí — ${project.code}`,
    message: `${actor.name} đã XÓA khoản chi ${itemLabel} (${formatVND(displayValue)}) tại dự án ${project.code} - ${project.name}. Lý do: ${cleanReason}.`,
    projectId: project.id,
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
    read: false,
    createdAt: nowIso,
  };

  return {
    ok: true,
    updatedProject,
    deletedExpense,
    notification,
  };
}

export interface TransferOtherExpenseResult {
  ok: boolean;
  error?: string;
  updatedSourceProject?: Project;
  updatedTargetProject?: Project;
  sourceExpense?: ExpenseItem;
  targetExpense?: ExpenseItem;
  notification?: AppNotification;
  targetBudgetAlertNotification?: AppNotification;
}

export function transferOtherExpenseToProject(
  sourceProject: Project,
  targetProject: Project,
  expenseId: string,
  reason: string,
  actor: UserAccount,
  users: UserAccount[],
  nowIso = new Date().toISOString()
): TransferOtherExpenseResult {
  if (!canManageOrTransferExpense(actor, sourceProject)) {
    return {
      ok: false,
      error:
        'Chỉ Giám đốc công ty, Kế toán, PM phụ trách chính hoặc Người khởi tạo dự án mới có quyền điều chuyển khoản chi sang dự án khác.',
    };
  }
  if (!targetProject || targetProject.id === sourceProject.id) {
    return {
      ok: false,
      error: 'Vui lòng chọn một Dự án đích khác với dự án hiện tại.',
    };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập Lý do điều chuyển dự án.' };
  }

  const existing = sourceProject.expenses.find((e) => e.id === expenseId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản chi phí cần điều chuyển.' };
  }
  if (!isExpenseActiveRecord(existing)) {
    return {
      ok: false,
      error: 'Khoản chi phí này đã ở trạng thái xóa hoặc điều chuyển trước đó.',
    };
  }

  const displayValue = calculateExpenseAfterTax(existing);
  const targetExpenseId = `exp-tr-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  const sourceExpense: ExpenseItem = {
    ...existing,
    recordState: 'TRANSFERRED_OUT',
    transferredById: actor.id,
    transferredByName: actor.name,
    transferredAt: nowIso,
    transferReason: cleanReason,
    transferredToProjectId: targetProject.id,
    transferredToProjectCode: targetProject.code,
    transferredToProjectName: targetProject.name,
    transferredTargetId: targetExpenseId,
  };

  const existingDntt =
    existing.dntt ?? sourceProject.otherExpenseDntts?.[existing.id];
  let clonedDntt: OtherExpenseDnttData | undefined;
  if (existingDntt) {
    clonedDntt = {
      ...existingDntt,
      dnttProjectId: targetProject.id,
      dnttProjectCode: targetProject.code,
      dnttProjectName: targetProject.name,
      items: existingDntt.items.map((it) => ({ ...it })),
      updatedAt: nowIso,
    };
  }

  const targetExpense: ExpenseItem = {
    ...existing,
    id: targetExpenseId,
    dntt: clonedDntt,
    receiptAttachments: existing.receiptAttachments
      ? existing.receiptAttachments.map((att) => ({ ...att }))
      : undefined,
    uncAttachments: existing.uncAttachments
      ? existing.uncAttachments.map((att) => ({ ...att }))
      : undefined,
    recordState: 'ACTIVE',
    deletedById: undefined,
    deletedByName: undefined,
    deletedAt: undefined,
    deleteReason: undefined,
    transferredById: undefined,
    transferredByName: undefined,
    transferredAt: undefined,
    transferReason: undefined,
    transferredToProjectId: undefined,
    transferredToProjectCode: undefined,
    transferredToProjectName: undefined,
    transferredTargetId: undefined,
    transferredFromProjectId: sourceProject.id,
    transferredFromProjectCode: sourceProject.code,
    transferredFromProjectName: sourceProject.name,
    transferredFromById: actor.id,
    transferredFromByName: actor.name,
    transferredFromAt: nowIso,
    transferInReason: cleanReason,
    transferredFromId: existing.id,
  };

  const updatedSourceProject: Project = {
    ...sourceProject,
    expenses: sourceProject.expenses.map((e) =>
      e.id === expenseId ? sourceExpense : e
    ),
  };

  const nextTargetDntts = clonedDntt
    ? {
        ...(targetProject.otherExpenseDntts ?? {}),
        [targetExpenseId]: clonedDntt,
      }
    : targetProject.otherExpenseDntts;

  const updatedTargetProject: Project = {
    ...targetProject,
    expenses: [targetExpense, ...targetProject.expenses],
    otherExpenseDntts: nextTargetDntts,
  };

  const recipients = getTransferStakeholderRecipients(
    updatedSourceProject,
    updatedTargetProject,
    users
  );
  const itemLabel = `${existing.category} (${existing.description})`;
  const notification: AppNotification = {
    id: `notif-tr-exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: 'warning',
    title: `Điều chuyển khoản chi phí: ${sourceProject.code} → ${targetProject.code}`,
    message: `${actor.name} đã DI CHUYỂN khoản chi ${itemLabel} (${formatVND(displayValue)}) từ dự án ${sourceProject.code} - ${sourceProject.name} sang dự án ${targetProject.code} - ${targetProject.name}. Lý do: ${cleanReason}.`,
    projectId: sourceProject.id,
    targetRoles: recipients.targetRoles,
    targetUserIds: recipients.targetUserIds,
    read: false,
    createdAt: nowIso,
  };

  const targetBudgetAlertNotification = buildTargetBudgetAlertNotification(
    targetProject,
    updatedTargetProject,
    users,
    nowIso
  );

  return {
    ok: true,
    updatedSourceProject,
    updatedTargetProject,
    sourceExpense,
    targetExpense,
    notification,
    targetBudgetAlertNotification,
  };
}
