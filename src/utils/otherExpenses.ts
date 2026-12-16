import {
  ExpenseCategory,
  ExpenseItem,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  OtherExpenseDnttLineItem,
  OtherExpenseFlowType,
  OtherExpenseWorkflowStatus,
  Project,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import { calculateExpenseAfterTax } from './calculations';
import { isSuperAdminIdentity } from './documentApprovals';
import { formatVND } from './formatters';
import { canViewSensitiveFinancials } from './permissions';

const EXPENSE_META_PREFIX = '__NK_EXP_V1__:';

export interface CreateThreeFlowExpensePayload {
  category: ExpenseCategory;
  description: string;
  date: string;
  preTaxAmount: number;
  vatPercent: number;
  tncnPercent: number;
  flowType: OtherExpenseFlowType;
  companyPrepaidDate?: string;
  companyPrepaidVoucher?: string;
  recipientName?: string;
  bankAccountNumber?: string;
  bankName?: string;
  note?: string;
  receiptAttachments: OtherExpenseAttachment[];
}

export interface OtherExpenseMutationResult {
  ok: boolean;
  error?: string;
  expense?: ExpenseItem;
  dntt?: OtherExpenseDnttData;
  completionNotificationMessage?: string;
}

export function normalizeVndInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

export function getOtherExpenseFlowLabel(flowType?: OtherExpenseFlowType): string {
  switch (flowType) {
    case 'NEW_ADVANCE':
      return 'TH1 — Xin chi / Tạm ứng mới';
    case 'COMPANY_PREPAID':
      return 'TH2 — Công ty đã chi trước (Hợp thức hóa)';
    case 'PERSONAL_REIMBURSEMENT':
      return 'TH3 — Cá nhân tự chi trước (Đề nghị hoàn ứng)';
    default:
      return 'Chi phí trực tiếp';
  }
}

export function getOtherExpenseStatusBadge(expense: ExpenseItem): {
  label: string;
  tone: 'slate' | 'amber' | 'sky' | 'purple' | 'rose' | 'emerald';
} {
  if (expense.recordState === 'DELETED') {
    return { label: 'Đã xóa (Lưu vết)', tone: 'rose' };
  }
  if (expense.recordState === 'TRANSFERRED_OUT') {
    return { label: 'Đã điều chuyển đi', tone: 'amber' };
  }
  if (!expense.workflowStatus) {
    if (expense.approvalStatus === 'Chờ duyệt') {
      return { label: 'Chờ duyệt', tone: 'amber' };
    }
    if (expense.approvalStatus === 'Từ chối') {
      return { label: 'Từ chối', tone: 'rose' };
    }
    return { label: 'Đã duyệt', tone: 'emerald' };
  }

  switch (expense.workflowStatus) {
    case 'PENDING_LEADER_APPROVAL':
      return {
        label: expense.dntt
          ? '⏳ Chờ PM / Giám đốc duyệt ĐNTT'
          : expense.flowType === 'COMPANY_PREPAID'
          ? '⏳ Chờ PM / Giám đốc xác nhận vào dự án'
          : '⏳ Chờ PM / Giám đốc duyệt xin chi',
        tone: 'amber',
      };
    case 'APPROVED_WAITING_ACCOUNTANT_DISBURSE':
      return {
        label: expense.dntt
          ? 'Đã duyệt ĐNTT — Chờ Kế toán chi tiền'
          : 'Đã duyệt — Chờ Kế toán lập ĐNTT & Giải ngân',
        tone: 'sky',
      };
    case 'APPROVED_WAITING_ACCOUNTANT_RECORD':
      return {
        label: expense.dntt
          ? 'Đã duyệt ĐNTT — Chờ Kế toán ghi nhận'
          : 'Đã duyệt — Chờ Kế toán lập ĐNTT & Ghi nhận',
        tone: 'purple',
      };
    case 'PENDING_ACCOUNTANT_DOC_CHECK':
      return {
        label: 'Chờ Kế toán kiểm tra chứng từ',
        tone: 'amber',
      };
    case 'NEED_MORE_DOCS':
      return {
        label: 'Yêu cầu bổ sung chứng từ',
        tone: 'rose',
      };
    case 'PENDING_DIRECTOR_DNTT_APPROVAL':
      return {
        label: '⏳ Chờ PM / Giám đốc duyệt ĐNTT',
        tone: 'purple',
      };
    case 'APPROVED_WAITING_REIMBURSEMENT_PAY':
      return {
        label: 'Đã duyệt ĐNTT — Chờ Kế toán chi tiền',
        tone: 'sky',
      };
    case 'COMPLETED':
      if (expense.flowType === 'COMPANY_PREPAID') {
        return { label: 'Đã ghi nhận vào dự án (Không chi lại)', tone: 'emerald' };
      }
      if (expense.flowType === 'PERSONAL_REIMBURSEMENT') {
        return { label: 'Đã chi hoàn ứng & Ghi nhận chi phí', tone: 'emerald' };
      }
      return { label: 'Đã giải ngân & Ghi nhận chi phí', tone: 'emerald' };
    case 'REJECTED':
      return { label: 'Từ chối', tone: 'rose' };
    default:
      return { label: expense.approvalStatus ?? 'Đã duyệt', tone: 'slate' };
  }
}

/**
 * Kiểm tra Phiếu ĐNTT / Khoản chi đã thực sự được Giám đốc (SUPER_ADMIN) phê duyệt hợp lệ chưa.
 * Nếu lưu nhầm tên người không phải SUPER_ADMIN (ví dụ Kế toán Trần Hà Trang) -> trả về false.
 */
export function hasValidDirectorDnttApproval(
  expense: Pick<
    ExpenseItem,
    'directorDnttApprovedById' | 'directorDnttApprovedByName' | 'dntt'
  >,
  users: UserAccount[],
  dnttOverride?: OtherExpenseDnttData
): boolean {
  const effectiveDntt = dnttOverride ?? expense.dntt;
  const expDirName = (expense.directorDnttApprovedByName || '').trim();
  const expDirId = (expense.directorDnttApprovedById || '').trim();
  const dnttDirName = (effectiveDntt?.approvedByDirectorName || '').trim();

  if (expDirId || expDirName) {
    return isSuperAdminIdentity(expDirId || undefined, expDirName || undefined, users);
  }
  if (dnttDirName) {
    return isSuperAdminIdentity(undefined, dnttDirName, users);
  }
  return false;
}

/**
 * Kiểm tra khoản chi / ĐNTT có dấu xác nhận hợp lệ của PM / Giám đốc dự án hay không.
 */
export function hasValidPmDnttConfirmation(
  expense: Pick<ExpenseItem, 'leaderReviewedById' | 'leaderReviewedByName'>,
  users: UserAccount[]
): boolean {
  const name = (expense.leaderReviewedByName || '').trim();
  const id = (expense.leaderReviewedById || '').trim();
  if (!name && !id) return false;
  if (isSuperAdminIdentity(id || undefined, name || undefined, users)) return false;
  const matched =
    (id ? users.find((u) => u.id === id) : undefined) ||
    (name ? users.find((u) => u.name.trim().toLowerCase() === name.toLowerCase()) : undefined);
  if (matched) {
    return matched.role === 'PM' || matched.role === 'PROJECT_DIRECTOR';
  }
  return Boolean(name);
}

export function canLeaderApproveOtherExpense(
  user: UserAccount,
  project: Project,
  expense: ExpenseItem
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    // Prevent non-super-admin self-approval
    if (expense.enteredById && expense.enteredById === user.id) return false;
    return true;
  }
  return false;
}

export function canPmConfirmOtherExpenseDntt(
  user: UserAccount,
  project: Project,
  expense: ExpenseItem
): boolean {
  if (expense.recordState === 'DELETED' || expense.recordState === 'TRANSFERRED_OUT') {
    return false;
  }
  if (expense.workflowStatus === 'COMPLETED' || expense.workflowStatus === 'REJECTED') {
    return false;
  }
  if (user.role === 'PM') {
    return (
      !project.leadPmId ||
      project.leadPmId === user.id ||
      project.teamMemberIds.includes(user.id)
    );
  }
  if (user.role === 'PROJECT_DIRECTOR') {
    return (
      !project.directorId ||
      project.directorId === user.id ||
      project.createdById === user.id ||
      project.teamMemberIds.includes(user.id)
    );
  }
  return false;
}

export function canAccountantProcessOtherExpense(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

export function canDirectorApproveReimbursementDntt(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN';
}

export function canResubmitOtherExpenseDocs(
  user: UserAccount,
  project: Project,
  expense: ExpenseItem
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (expense.enteredById && expense.enteredById === user.id) return true;
  if (expense.enteredBy === user.name) return true;
  if (user.role === 'PM' && project.leadPmId === user.id) return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  return false;
}

export function canViewOrOpenOtherExpenseDntt(
  user: UserAccount,
  project: Project,
  expense: ExpenseItem
): boolean {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (
    user.role === 'PROJECT_DIRECTOR' &&
    (project.directorId === user.id || project.createdById === user.id)
  ) {
    return true;
  }
  if (user.role === 'PM' && (project.leadPmId === user.id || project.teamMemberIds.includes(user.id))) {
    return true;
  }
  if (
    user.role === 'SITE_SUPERVISOR' &&
    Boolean(expense.dntt) &&
    (expense.enteredById === user.id || expense.enteredBy === user.name)
  ) {
    return true;
  }
  return false;
}

export function generateOtherExpenseDnttNumber(
  project: Project,
  expenses: ExpenseItem[],
  dateStr = new Date().toISOString().slice(0, 10)
): string {
  const cleanDate = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01'] = cleanDate.split('-');
  const code = (project.code || 'NK').trim().replace(/\s+/g, '');

  const used = new Set<string>();
  for (const e of expenses) {
    if (e.dntt?.requestNumber) used.add(e.dntt.requestNumber);
  }
  if (project.otherExpenseDntts) {
    for (const d of Object.values(project.otherExpenseDntts)) {
      if (d?.requestNumber) used.add(d.requestNumber);
    }
  }

  let seq = used.size + 1;
  let candidate = `${yyyy}.${mm}.ĐNTT-${code}-${String(seq).padStart(2, '0')}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${yyyy}.${mm}.ĐNTT-${code}-${String(seq).padStart(2, '0')}`;
  }
  return candidate;
}

export function recomputeDnttTotals(items: OtherExpenseDnttLineItem[]): {
  items: OtherExpenseDnttLineItem[];
  totalPreTax: number;
  totalTax: number;
  totalAmount: number;
} {
  const normalizedItems = items.map((item, idx) => {
    const preTax = normalizeVndInt(item.preTaxAmount);
    const tax = normalizeVndInt(item.taxAmount);
    return {
      id: item.id || `dntt-li-${idx + 1}`,
      description: item.description,
      preTaxAmount: preTax,
      taxAmount: tax,
      totalAmount: preTax + tax,
    };
  });
  const totalPreTax = normalizedItems.reduce((s, i) => s + i.preTaxAmount, 0);
  const totalTax = normalizedItems.reduce((s, i) => s + i.taxAmount, 0);
  return {
    items: normalizedItems,
    totalPreTax,
    totalTax,
    totalAmount: totalPreTax + totalTax,
  };
}

export function buildDefaultDnttForExpense(
  project: Project,
  expense: ExpenseItem,
  actor: Pick<UserAccount, 'id' | 'name'> & { role?: RoleId },
  users: UserAccount[],
  existingDntt?: OtherExpenseDnttData,
  nowIso = new Date().toISOString()
): OtherExpenseDnttData {
  if (existingDntt) {
    const rec = recomputeDnttTotals(existingDntt.items);
    const creatorIsSuperAdmin =
      Boolean(existingDntt.createdById || existingDntt.createdByName) &&
      isSuperAdminIdentity(existingDntt.createdById, existingDntt.createdByName, users);
    const hasInvalidDirectorName =
      Boolean(existingDntt.approvedByDirectorName) &&
      !isSuperAdminIdentity(undefined, existingDntt.approvedByDirectorName, users);
    const isAccountantActor = actor.role === 'ACCOUNTANT';
    const nextCreatorId = creatorIsSuperAdmin
      ? isAccountantActor
        ? actor.id
        : undefined
      : existingDntt.createdById || (isAccountantActor ? actor.id : undefined);
    const nextCreatorName = creatorIsSuperAdmin
      ? isAccountantActor
        ? actor.name
        : ''
      : existingDntt.createdByName || (isAccountantActor ? actor.name : '');
    return {
      ...existingDntt,
      createdById: nextCreatorId,
      createdByName: nextCreatorName,
      ...(hasInvalidDirectorName
        ? { approvedByDirectorName: undefined, approvedByDirectorAt: undefined }
        : {}),
      items: rec.items,
      totalPreTax: rec.totalPreTax,
      totalTax: rec.totalTax,
      totalAmount: rec.totalAmount,
    };
  }

  const todayStr = nowIso.slice(0, 10);
  const preTax = normalizeVndInt(expense.preTaxAmount);
  const afterTax = calculateExpenseAfterTax(expense);
  const taxAmount = Math.max(0, afterTax - preTax);
  const flowType: OtherExpenseFlowType = expense.flowType ?? 'NEW_ADVANCE';
  const matchedUser = users.find(
    (u) =>
      (expense.enteredById && u.id === expense.enteredById) ||
      u.name.trim().toLowerCase() === expense.enteredBy.trim().toLowerCase()
  );
  const dnttProjectId = project.id;
  const dnttProjectCode = project.code;
  const dnttProjectName = project.name;

  const initialItems: OtherExpenseDnttLineItem[] = [
    {
      id: `dntt-li-1`,
      description: expense.description || expense.category,
      preTaxAmount: preTax,
      taxAmount,
      totalAmount: preTax + taxAmount,
    },
  ];
  const totals = recomputeDnttTotals(initialItems);
  const isAccountantActor = actor.role === 'ACCOUNTANT';

  return {
    requestNumber: generateOtherExpenseDnttNumber(project, project.expenses, todayStr),
    requestDate: todayStr,
    dnttProjectId,
    dnttProjectCode,
    dnttProjectName,
    recipientName: expense.recipientName?.trim() || matchedUser?.name || expense.enteredBy,
    bankAccountNumber:
      expense.bankAccountNumber?.trim() || matchedUser?.bankAccountNumber?.trim() || '',
    bankName: expense.bankName?.trim() || matchedUser?.bankName?.trim() || '',
    flowType,
    paymentStatusActual: flowType === 'COMPANY_PREPAID' ? 'PREPAID' : 'UNPAID',
    prepaidDate:
      expense.companyPrepaidDate || (flowType === 'COMPANY_PREPAID' ? expense.date : undefined),
    prepaidVoucherNumber: expense.companyPrepaidVoucher || undefined,
    items: totals.items,
    totalPreTax: totals.totalPreTax,
    totalTax: totals.totalTax,
    totalAmount: totals.totalAmount,
    note: expense.note || '',
    // CHỈ Kế toán (ACCOUNTANT) mới được ghi tên vào cột KẾ TOÁN LẬP PHIẾU; xem chỉ đọc bằng SUPER_ADMIN tuyệt đối để trống
    createdById: isAccountantActor ? actor.id : undefined,
    createdByName: isAccountantActor ? actor.name : '',
    updatedAt: nowIso,
  };
}

export function createThreeFlowExpenseItem(
  project: Project,
  actor: UserAccount,
  payload: CreateThreeFlowExpensePayload,
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  const desc = payload.description.trim();
  if (!desc) {
    return { ok: false, error: 'Vui lòng nhập nội dung khoản chi.' };
  }
  const preTax = normalizeVndInt(payload.preTaxAmount);
  if (preTax <= 0) {
    return { ok: false, error: 'Số tiền trước thuế phải lớn hơn 0 VNĐ.' };
  }
  if (
    payload.category === 'Chi phí ngoại giao' &&
    !canViewSensitiveFinancials(actor, project)
  ) {
    return {
      ok: false,
      error: 'Bạn không có quyền tạo khoản Chi phí ngoại giao bảo mật.',
    };
  }
  if (
    payload.flowType !== 'NEW_ADVANCE' &&
    payload.flowType !== 'COMPANY_PREPAID' &&
    payload.flowType !== 'PERSONAL_REIMBURSEMENT'
  ) {
    return { ok: false, error: 'Vui lòng chọn 1 trong 3 hình thức chi phí hợp lệ.' };
  }

  const attachments = (payload.receiptAttachments ?? []).filter((a) => Boolean(a.url?.trim()));
  if (payload.flowType === 'COMPANY_PREPAID' && !payload.companyPrepaidDate?.trim()) {
    return {
      ok: false,
      error: 'Vui lòng nhập ngày công ty đã chi trước để Kế toán đối chiếu sổ quỹ.',
    };
  }
  if (payload.flowType === 'PERSONAL_REIMBURSEMENT' && attachments.length === 0) {
    return {
      ok: false,
      error:
        'TH3 bắt buộc phải tải lên ít nhất 1 ảnh hóa đơn / biên lai / chứng từ đảm bảo (nikkoh_files) trước khi gửi.',
    };
  }

  const isSuperAdmin = actor.role === 'SUPER_ADMIN';
  let workflowStatus: OtherExpenseWorkflowStatus;
  if (payload.flowType === 'NEW_ADVANCE') {
    workflowStatus = isSuperAdmin
      ? 'APPROVED_WAITING_ACCOUNTANT_DISBURSE'
      : 'PENDING_LEADER_APPROVAL';
  } else if (payload.flowType === 'COMPANY_PREPAID') {
    workflowStatus = isSuperAdmin
      ? 'APPROVED_WAITING_ACCOUNTANT_RECORD'
      : 'PENDING_LEADER_APPROVAL';
  } else {
    workflowStatus = 'PENDING_ACCOUNTANT_DOC_CHECK';
  }

  const primaryAtt = attachments[0];
  const item: ExpenseItem = {
    id: `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    category: payload.category,
    description: desc,
    preTaxAmount: preTax,
    vatPercent: Math.max(0, Number(payload.vatPercent) || 0),
    tncnPercent: Math.max(0, Number(payload.tncnPercent) || 0),
    approvalStatus: 'Chờ duyệt',
    enteredBy: actor.name,
    enteredById: actor.id,
    enteredByRole: actor.role,
    attachmentName: primaryAtt?.name || (attachments.length > 0 ? 'Chung_tu_dinh_kem' : 'Chưa đính kèm chứng từ'),
    attachmentUrl: primaryAtt?.url || undefined,
    date: payload.date || nowIso.slice(0, 10),
    note: payload.note?.trim() || undefined,
    flowType: payload.flowType,
    workflowStatus,
    companyPrepaidDate:
      payload.flowType === 'COMPANY_PREPAID' ? payload.companyPrepaidDate?.trim() : undefined,
    companyPrepaidVoucher:
      payload.flowType === 'COMPANY_PREPAID'
        ? payload.companyPrepaidVoucher?.trim() || undefined
        : undefined,
    recipientName: payload.recipientName?.trim() || actor.name,
    bankAccountNumber: payload.bankAccountNumber?.trim() || undefined,
    bankName: payload.bankName?.trim() || undefined,
    receiptAttachments: attachments,
    uncAttachments: [],
    ...(isSuperAdmin &&
    (payload.flowType === 'NEW_ADVANCE' || payload.flowType === 'COMPANY_PREPAID')
      ? {
          directorDnttApprovedById: actor.id,
          directorDnttApprovedByName: actor.name,
          directorDnttApprovedAt: nowIso,
        }
      : {}),
  };

  return { ok: true, expense: item };
}

export function leaderReviewOtherExpense(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  decision: 'APPROVE' | 'REJECT',
  rejectionReason = '',
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  if (!canLeaderApproveOtherExpense(actor, project, expense)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty hoặc GĐDA phụ trách mới có quyền phê duyệt khoản chi này.',
    };
  }

  const roleApprovalPatch =
    actor.role === 'SUPER_ADMIN'
      ? {
          directorDnttApprovedById: actor.id,
          directorDnttApprovedByName: actor.name,
          directorDnttApprovedAt: nowIso,
        }
      : actor.role === 'PROJECT_DIRECTOR' || actor.role === 'PM'
      ? {
          leaderReviewedById: actor.id,
          leaderReviewedByName: actor.name,
          leaderReviewedAt: nowIso,
        }
      : {
          docCheckedByName: actor.name,
          docCheckedAt: nowIso,
        };

  // Legacy expense without flowType
  if (!expense.workflowStatus) {
    if (decision === 'REJECT') {
      return {
        ok: true,
        expense: {
          ...expense,
          approvalStatus: 'Từ chối',
          rejectionReason: rejectionReason.trim() || undefined,
          ...roleApprovalPatch,
        },
      };
    }
    return {
      ok: true,
      expense: {
        ...expense,
        approvalStatus: 'Đã duyệt',
        ...roleApprovalPatch,
      },
    };
  }

  if (expense.workflowStatus !== 'PENDING_LEADER_APPROVAL') {
    return {
      ok: false,
      error: 'Khoản chi này không ở trạng thái chờ Giám đốc / GĐDA phê duyệt.',
    };
  }

  if (decision === 'REJECT') {
    if (!rejectionReason.trim()) {
      return { ok: false, error: 'Vui lòng nhập lý do từ chối khoản chi.' };
    }
    return {
      ok: true,
      expense: {
        ...expense,
        approvalStatus: 'Từ chối',
        workflowStatus: 'REJECTED',
        rejectionReason: rejectionReason.trim(),
        ...roleApprovalPatch,
      },
    };
  }

  const nextStatus: OtherExpenseWorkflowStatus =
    expense.flowType === 'COMPANY_PREPAID'
      ? 'APPROVED_WAITING_ACCOUNTANT_RECORD'
      : 'APPROVED_WAITING_ACCOUNTANT_DISBURSE';

  return {
    ok: true,
    expense: {
      ...expense,
      approvalStatus: 'Chờ duyệt', // Only becomes 'Đã duyệt' after Accountant confirms final step!
      workflowStatus: nextStatus,
      ...roleApprovalPatch,
    },
  };
}

export function accountantCheckTh3Docs(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  decision: 'NEED_MORE_DOCS' | 'SUBMIT_DNTT_TO_DIRECTOR',
  payload: {
    reason?: string;
    dntt?: OtherExpenseDnttData;
    uncAttachments?: OtherExpenseAttachment[];
  },
  users: UserAccount[],
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  if (!canAccountantProcessOtherExpense(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán mới có quyền kiểm tra chứng từ và lập ĐNTT hoàn ứng.',
    };
  }
  if (expense.flowType !== 'PERSONAL_REIMBURSEMENT') {
    return { ok: false, error: 'Thao tác này chỉ áp dụng cho luồng hoàn ứng cá nhân (TH3).' };
  }
  if (
    expense.workflowStatus !== 'PENDING_ACCOUNTANT_DOC_CHECK' &&
    expense.workflowStatus !== 'NEED_MORE_DOCS'
  ) {
    return {
      ok: false,
      error: 'Khoản hoàn ứng này không ở bước Kế toán kiểm tra chứng từ.',
    };
  }

  if (decision === 'NEED_MORE_DOCS') {
    const cleanReason = (payload.reason ?? '').trim();
    if (!cleanReason) {
      return {
        ok: false,
        error: 'Vui lòng ghi rõ nội dung chứng từ còn thiếu để trả lại người đề nghị.',
      };
    }
    return {
      ok: true,
      expense: {
        ...expense,
        approvalStatus: 'Chờ duyệt',
        workflowStatus: 'NEED_MORE_DOCS',
        docReturnReason: cleanReason,
        docCheckedByName: actor.name,
        docCheckedAt: nowIso,
      },
    };
  }

  const nextDntt = buildDefaultDnttForExpense(
    project,
    expense,
    actor,
    users,
    payload.dntt ?? expense.dntt,
    nowIso
  );
  if (!nextDntt.requestNumber.trim()) {
    return { ok: false, error: 'Số phiếu ĐNTT không được để trống.' };
  }
  if (nextDntt.totalAmount <= 0) {
    return { ok: false, error: 'Tổng số tiền trên Phiếu ĐNTT phải lớn hơn 0 VNĐ.' };
  }

  const syncedPreTax = nextDntt.totalPreTax;
  const syncedVatPct =
    syncedPreTax > 0 && nextDntt.totalTax > 0
      ? Math.round((nextDntt.totalTax / syncedPreTax) * 10000) / 100
      : 0;

  const isAccountantActor = actor.role === 'ACCOUNTANT';
  const accountantCreatorId =
    nextDntt.createdById || (isAccountantActor ? actor.id : undefined);
  const accountantCreatorName =
    nextDntt.createdByName || (isAccountantActor ? actor.name : '');

  return {
    ok: true,
    dntt: {
      ...nextDntt,
      createdById: accountantCreatorId,
      createdByName: accountantCreatorName,
      approvedByDirectorName: undefined,
      approvedByDirectorAt: undefined,
      updatedAt: nowIso,
    },
    expense: {
      ...expense,
      preTaxAmount: syncedPreTax,
      vatPercent: syncedVatPct,
      tncnPercent: 0,
      recipientName: nextDntt.recipientName,
      bankAccountNumber: nextDntt.bankAccountNumber,
      bankName: nextDntt.bankName,
      approvalStatus: 'Chờ duyệt',
      workflowStatus: 'PENDING_DIRECTOR_DNTT_APPROVAL',
      docReturnReason: undefined,
      directorDnttApprovedById: undefined,
      directorDnttApprovedByName: undefined,
      directorDnttApprovedAt: undefined,
      ...(isAccountantActor ? { docCheckedByName: actor.name, docCheckedAt: nowIso } : {}),
      uncAttachments: payload.uncAttachments ?? expense.uncAttachments,
      dntt: {
        ...nextDntt,
        createdById: accountantCreatorId,
        createdByName: accountantCreatorName,
        approvedByDirectorName: undefined,
        approvedByDirectorAt: undefined,
        updatedAt: nowIso,
      },
    },
  };
}

export function resubmitTh3DocsByProposer(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  payload: {
    attachments: OtherExpenseAttachment[];
    note?: string;
  },
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  if (!canResubmitOtherExpenseDocs(actor, project, expense)) {
    return {
      ok: false,
      error: 'Bạn không có quyền bổ sung chứng từ cho đề xuất hoàn ứng này.',
    };
  }
  if (expense.workflowStatus !== 'NEED_MORE_DOCS') {
    return {
      ok: false,
      error: 'Khoản chi này không ở trạng thái yêu cầu bổ sung chứng từ.',
    };
  }
  const cleanAtts = (payload.attachments ?? []).filter((a) => Boolean(a.url?.trim()));
  if (cleanAtts.length === 0) {
    return {
      ok: false,
      error: 'Vui lòng đính kèm ít nhất 1 chứng từ hợp lệ trước khi gửi lại Kế toán.',
    };
  }

  return {
    ok: true,
    expense: {
      ...expense,
      approvalStatus: 'Chờ duyệt',
      workflowStatus: 'PENDING_ACCOUNTANT_DOC_CHECK',
      receiptAttachments: cleanAtts,
      attachmentName: cleanAtts[0]?.name || expense.attachmentName,
      attachmentUrl: cleanAtts[0]?.url || expense.attachmentUrl,
      note: payload.note?.trim() || expense.note,
      docReturnReason: undefined,
    },
  };
}

/**
 * PM / Giám đốc dự án bấm xác nhận ĐNTT (CHỈ điền cột GIÁM ĐỐC DỰ ÁN / PM, tuyệt đối không ký thay Giám đốc công ty).
 */
export function pmConfirmOtherExpenseDntt(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  if (!canPmConfirmOtherExpenseDntt(actor, project, expense)) {
    return {
      ok: false,
      error: 'Chỉ PM hoặc Giám đốc dự án phụ trách mới có quyền xác nhận cột GIÁM ĐỐC DỰ ÁN / PM.',
    };
  }

  const nextStatus: OtherExpenseWorkflowStatus | undefined =
    expense.workflowStatus === 'PENDING_LEADER_APPROVAL'
      ? 'PENDING_DIRECTOR_DNTT_APPROVAL'
      : expense.workflowStatus;

  return {
    ok: true,
    expense: {
      ...expense,
      workflowStatus: nextStatus,
      leaderReviewedById: actor.id,
      leaderReviewedByName: actor.name,
      leaderReviewedAt: nowIso,
    },
  };
}

/**
 * Giám đốc công ty (SUPER_ADMIN) phê duyệt hoặc từ chối Phiếu ĐNTT (áp dụng cho cả TH1, TH2, TH3).
 */
export function directorReviewTh3Dntt(
  actor: UserAccount,
  expense: ExpenseItem,
  decision: 'APPROVE' | 'REJECT',
  rejectionReason = '',
  nowIso = new Date().toISOString(),
  project?: Project,
  users: UserAccount[] = []
): OtherExpenseMutationResult {
  if (!canDirectorApproveReimbursementDntt(actor)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc công ty (Super Admin) mới có quyền phê duyệt Phiếu ĐNTT.',
    };
  }
  if (expense.workflowStatus === 'REJECTED') {
    return {
      ok: false,
      error: 'Phiếu ĐNTT này đã bị từ chối trước đó.',
    };
  }

  if (decision === 'REJECT') {
    if (!rejectionReason.trim()) {
      return { ok: false, error: 'Vui lòng nhập lý do từ chối Phiếu ĐNTT.' };
    }
    return {
      ok: true,
      expense: {
        ...expense,
        approvalStatus: 'Từ chối',
        workflowStatus: 'REJECTED',
        rejectionReason: rejectionReason.trim(),
        directorDnttApprovedById: actor.id,
        directorDnttApprovedByName: actor.name,
        directorDnttApprovedAt: nowIso,
      },
    };
  }

  const baseDntt =
    expense.dntt ??
    (project
      ? buildDefaultDnttForExpense(project, expense, actor, users, undefined, nowIso)
      : undefined);

  const nextDntt: OtherExpenseDnttData | undefined = baseDntt
    ? {
        ...baseDntt,
        approvedByDirectorName: actor.name,
        approvedByDirectorAt: nowIso,
        updatedAt: nowIso,
      }
    : undefined;

  const nextWorkflowStatus: OtherExpenseWorkflowStatus =
    expense.workflowStatus === 'COMPLETED'
      ? 'COMPLETED'
      : expense.flowType === 'COMPANY_PREPAID'
      ? 'APPROVED_WAITING_ACCOUNTANT_RECORD'
      : expense.flowType === 'PERSONAL_REIMBURSEMENT'
      ? 'APPROVED_WAITING_REIMBURSEMENT_PAY'
      : 'APPROVED_WAITING_ACCOUNTANT_DISBURSE';

  return {
    ok: true,
    dntt: nextDntt,
    expense: {
      ...expense,
      approvalStatus: expense.workflowStatus === 'COMPLETED' ? 'Đã duyệt' : 'Chờ duyệt',
      workflowStatus: nextWorkflowStatus,
      directorDnttApprovedById: actor.id,
      directorDnttApprovedByName: actor.name,
      directorDnttApprovedAt: nowIso,
      ...(nextDntt ? { dntt: nextDntt } : {}),
    },
  };
}

export function saveOtherExpenseDnttDraft(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  dnttInput: OtherExpenseDnttData,
  uncAttachments?: OtherExpenseAttachment[],
  nowIso = new Date().toISOString(),
  users: UserAccount[] = []
): OtherExpenseMutationResult {
  if (!canAccountantProcessOtherExpense(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Giám đốc mới được chỉnh sửa Phiếu ĐNTT.',
    };
  }
  if (expense.workflowStatus === 'COMPLETED') {
    return {
      ok: false,
      error: 'Khoản chi đã hoàn tất xử lý và chốt chi phí dự án, không thể chỉnh sửa ĐNTT.',
    };
  }

  if (!dnttInput.requestNumber.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số phiếu ĐNTT.' };
  }
  if (!dnttInput.recipientName.trim()) {
    return { ok: false, error: 'Vui lòng nhập Đối tượng nhận tiền (Chi cho ai).' };
  }

  const recomputed = recomputeDnttTotals(dnttInput.items);
  if (recomputed.totalAmount <= 0) {
    return { ok: false, error: 'Tổng cộng trên Phiếu ĐNTT phải lớn hơn 0 VNĐ.' };
  }

  const isAccountantActor = actor.role === 'ACCOUNTANT';
  const directorApprovedValid =
    users.length > 0
      ? hasValidDirectorDnttApproval(expense, users, dnttInput)
      : Boolean(
          expense.directorDnttApprovedByName &&
            (!isAccountantActor ||
              expense.directorDnttApprovedByName.trim().toLowerCase() !==
                actor.name.trim().toLowerCase())
        );

  const creatorInvalid =
    Boolean(dnttInput.createdById || dnttInput.createdByName) &&
    users.length > 0 &&
    isSuperAdminIdentity(dnttInput.createdById, dnttInput.createdByName, users);

  const savedDntt: OtherExpenseDnttData = {
    ...dnttInput,
    requestNumber: dnttInput.requestNumber.trim(),
    recipientName: dnttInput.recipientName.trim(),
    bankAccountNumber: dnttInput.bankAccountNumber.trim(),
    bankName: dnttInput.bankName.trim(),
    dnttProjectId: dnttInput.dnttProjectId || project.id,
    dnttProjectCode: dnttInput.dnttProjectCode || project.code,
    dnttProjectName: dnttInput.dnttProjectName || project.name,
    items: recomputed.items,
    totalPreTax: recomputed.totalPreTax,
    totalTax: recomputed.totalTax,
    totalAmount: recomputed.totalAmount,
    createdById: creatorInvalid
      ? isAccountantActor
        ? actor.id
        : undefined
      : dnttInput.createdById || (isAccountantActor ? actor.id : undefined),
    createdByName: creatorInvalid
      ? isAccountantActor
        ? actor.name
        : ''
      : dnttInput.createdByName || (isAccountantActor ? actor.name : ''),
    approvedByDirectorName: directorApprovedValid
      ? dnttInput.approvedByDirectorName || expense.directorDnttApprovedByName
      : undefined,
    approvedByDirectorAt: directorApprovedValid
      ? dnttInput.approvedByDirectorAt || expense.directorDnttApprovedAt
      : undefined,
    updatedAt: nowIso,
  };

  const vatPct =
    savedDntt.totalPreTax > 0 && savedDntt.totalTax > 0
      ? Math.round((savedDntt.totalTax / savedDntt.totalPreTax) * 10000) / 100
      : 0;

  // Khi Kế toán tạo / lưu ĐNTT (TH1, TH2, TH3) mà chưa có Giám đốc (SUPER_ADMIN) phê duyệt:
  // TUYỆT ĐỐI giữ trạng thái chờ PM / Giám đốc duyệt ĐNTT, xóa sạch dấu Giám đốc bị ghi nhầm (nếu có).
  const nextWorkflowStatus: OtherExpenseWorkflowStatus = directorApprovedValid
    ? expense.workflowStatus ||
      (expense.flowType === 'COMPANY_PREPAID'
        ? 'APPROVED_WAITING_ACCOUNTANT_RECORD'
        : expense.flowType === 'PERSONAL_REIMBURSEMENT'
        ? 'APPROVED_WAITING_REIMBURSEMENT_PAY'
        : 'APPROVED_WAITING_ACCOUNTANT_DISBURSE')
    : 'PENDING_DIRECTOR_DNTT_APPROVAL';

  return {
    ok: true,
    dntt: savedDntt,
    expense: {
      ...expense,
      preTaxAmount: savedDntt.totalPreTax,
      vatPercent: vatPct,
      tncnPercent: 0,
      approvalStatus: 'Chờ duyệt',
      workflowStatus: nextWorkflowStatus,
      recipientName: savedDntt.recipientName,
      bankAccountNumber: savedDntt.bankAccountNumber,
      bankName: savedDntt.bankName,
      companyPrepaidDate:
        savedDntt.paymentStatusActual === 'PREPAID'
          ? savedDntt.prepaidDate || expense.companyPrepaidDate
          : expense.companyPrepaidDate,
      companyPrepaidVoucher:
        savedDntt.paymentStatusActual === 'PREPAID'
          ? savedDntt.prepaidVoucherNumber || expense.companyPrepaidVoucher
          : expense.companyPrepaidVoucher,
      ...(isAccountantActor ? { docCheckedByName: actor.name, docCheckedAt: nowIso } : {}),
      ...(directorApprovedValid
        ? {}
        : {
            directorDnttApprovedById: undefined,
            directorDnttApprovedByName: undefined,
            directorDnttApprovedAt: undefined,
          }),
      uncAttachments: uncAttachments ?? expense.uncAttachments,
      dntt: savedDntt,
    },
  };
}

export function accountantFinalizeOtherExpense(
  project: Project,
  actor: UserAccount,
  expense: ExpenseItem,
  payload: {
    dntt?: OtherExpenseDnttData;
    uncAttachments?: OtherExpenseAttachment[];
    voucherNo?: string;
    completedDate?: string;
  },
  users: UserAccount[],
  nowIso = new Date().toISOString()
): OtherExpenseMutationResult {
  if (!canAccountantProcessOtherExpense(actor)) {
    return {
      ok: false,
      error: 'Chỉ Kế toán hoặc Giám đốc mới được xác nhận hoàn tất khoản chi này.',
    };
  }

  const validStates: OtherExpenseWorkflowStatus[] = [
    'APPROVED_WAITING_ACCOUNTANT_DISBURSE',
    'APPROVED_WAITING_ACCOUNTANT_RECORD',
    'APPROVED_WAITING_REIMBURSEMENT_PAY',
  ];
  if (expense.workflowStatus && !validStates.includes(expense.workflowStatus)) {
    return {
      ok: false,
      error: 'Khoản chi này chưa được Giám đốc duyệt ĐNTT để Kế toán xác nhận chi tiền / ghi nhận.',
    };
  }
  if (!expense.workflowStatus && expense.approvalStatus !== 'Đã duyệt') {
    return {
      ok: false,
      error: 'Khoản chi chưa được lãnh đạo phê duyệt.',
    };
  }
  if (
    actor.role !== 'SUPER_ADMIN' &&
    expense.workflowStatus &&
    !hasValidDirectorDnttApproval(expense, users, payload.dntt)
  ) {
    return {
      ok: false,
      error:
        'Phiếu ĐNTT chưa có chữ ký phê duyệt hợp lệ của Giám đốc công ty (Super Admin). Vui lòng trình Giám đốc duyệt ĐNTT trước khi xác nhận chi tiền.',
    };
  }

  const baseDntt = buildDefaultDnttForExpense(
    project,
    expense,
    actor,
    users,
    payload.dntt ?? expense.dntt,
    nowIso
  );
  const isAccountantActor = actor.role === 'ACCOUNTANT';
  const finalDntt: OtherExpenseDnttData = {
    ...baseDntt,
    ...(isAccountantActor
      ? {
          createdById: baseDntt.createdById || actor.id,
          createdByName: baseDntt.createdByName || actor.name,
          paidByAccountantName: actor.name,
          paidByAccountantAt: payload.completedDate || nowIso.slice(0, 10),
        }
      : {}),
    prepaidVoucherNumber:
      payload.voucherNo?.trim() || baseDntt.prepaidVoucherNumber || undefined,
    updatedAt: nowIso,
  };

  const finalPreTax = finalDntt.totalPreTax;
  const finalVatPct =
    finalPreTax > 0 && finalDntt.totalTax > 0
      ? Math.round((finalDntt.totalTax / finalPreTax) * 10000) / 100
      : 0;
  const finalTotal = finalDntt.totalAmount;
  const nextUncs = payload.uncAttachments ?? expense.uncAttachments ?? [];

  const updated: ExpenseItem = {
    ...expense,
    preTaxAmount: finalPreTax,
    vatPercent: finalVatPct,
    tncnPercent: 0,
    approvalStatus: 'Đã duyệt',
    workflowStatus: 'COMPLETED',
    recipientName: finalDntt.recipientName,
    bankAccountNumber: finalDntt.bankAccountNumber,
    bankName: finalDntt.bankName,
    uncAttachments: nextUncs,
    ...(isAccountantActor
      ? {
          accountantCompletedById: actor.id,
          accountantCompletedByName: actor.name,
          accountantCompletedAt: nowIso,
        }
      : {
          directorDnttApprovedById: expense.directorDnttApprovedById || actor.id,
          directorDnttApprovedByName: expense.directorDnttApprovedByName || actor.name,
          directorDnttApprovedAt: expense.directorDnttApprovedAt || nowIso,
        }),
    dntt: finalDntt,
  };

  const projectLabel = finalDntt.dnttProjectName || project.name;
  const completionNotificationMessage = `Khoản chi ${updated.description} (${formatVND(
    finalTotal
  )} - ${finalDntt.requestNumber}) tại dự án ${projectLabel} đã được Kế toán ${
    actor.name
  } hoàn tất xử lý và ghi nhận chính thức vào chi phí dự án.`;

  return {
    ok: true,
    expense: updated,
    dntt: finalDntt,
    completionNotificationMessage,
  };
}

export function getOtherExpenseCompletionRecipients(
  project: Project,
  expense: ExpenseItem,
  users: UserAccount[]
): { targetRoles: RoleId[]; targetUserIds: string[] } {
  const activeUsers = users.filter((u) => u.status === 'ACTIVE');
  const ids = new Set<string>();

  for (const u of activeUsers) {
    if (u.role === 'SUPER_ADMIN') {
      ids.add(u.id);
    }
  }
  if (project.leadPmId) ids.add(project.leadPmId);
  if (project.createdById) ids.add(project.createdById);
  if (project.directorId) ids.add(project.directorId);
  if (expense.enteredById) {
    ids.add(expense.enteredById);
  } else {
    const matchedProposer = activeUsers.find(
      (u) => u.name.trim().toLowerCase() === expense.enteredBy.trim().toLowerCase()
    );
    if (matchedProposer) ids.add(matchedProposer.id);
  }

  return {
    targetRoles: ['SUPER_ADMIN', 'PM', 'PROJECT_DIRECTOR', 'SITE_SUPERVISOR', 'ACCOUNTANT'],
    targetUserIds: Array.from(ids),
  };
}

// ============================================================================
// SUPABASE `chi_phi.ghi_chu` SERIALIZATION (BACKWARD-COMPATIBLE)
// ============================================================================

interface SerializedExpenseMeta {
  enteredById?: string;
  note?: string;
  flowType?: OtherExpenseFlowType;
  workflowStatus?: OtherExpenseWorkflowStatus;
  companyPrepaidDate?: string;
  companyPrepaidVoucher?: string;
  recipientName?: string;
  bankAccountNumber?: string;
  bankName?: string;
  receiptAttachments?: OtherExpenseAttachment[];
  uncAttachments?: OtherExpenseAttachment[];
  docReturnReason?: string;
  docCheckedByName?: string;
  docCheckedAt?: string;
  leaderReviewedById?: string;
  leaderReviewedByName?: string;
  leaderReviewedAt?: string;
  rejectionReason?: string;
  directorDnttApprovedById?: string;
  directorDnttApprovedByName?: string;
  directorDnttApprovedAt?: string;
  accountantCompletedById?: string;
  accountantCompletedByName?: string;
  accountantCompletedAt?: string;
  dntt?: OtherExpenseDnttData;
  recordState?: ExpenseItem['recordState'];
  deletedById?: string;
  deletedByName?: string;
  deletedAt?: string;
  deleteReason?: string;
  transferredById?: string;
  transferredByName?: string;
  transferredAt?: string;
  transferReason?: string;
  transferredToProjectId?: string;
  transferredToProjectCode?: string;
  transferredToProjectName?: string;
  transferredTargetId?: string;
  transferredFromProjectId?: string;
  transferredFromProjectCode?: string;
  transferredFromProjectName?: string;
  transferredFromById?: string;
  transferredFromByName?: string;
  transferredFromAt?: string;
  transferInReason?: string;
  transferredFromId?: string;
  linkedExpenseId?: string;
  isNoPersonalTransfer?: boolean;
}

export function serializeExpenseMetaToGhiChu(e: ExpenseItem): string {
  const hasMeta = Boolean(
    e.flowType ||
      e.workflowStatus ||
      e.dntt ||
      (e.receiptAttachments && e.receiptAttachments.length > 0) ||
      (e.uncAttachments && e.uncAttachments.length > 0) ||
      e.companyPrepaidDate ||
      e.companyPrepaidVoucher ||
      e.enteredById ||
      e.recipientName ||
      e.bankAccountNumber ||
      e.bankName ||
      e.docReturnReason ||
      e.docCheckedByName ||
      e.leaderReviewedByName ||
      e.rejectionReason ||
      e.directorDnttApprovedByName ||
      e.accountantCompletedByName ||
      e.recordState ||
      e.deletedAt ||
      e.transferredAt ||
      e.transferredFromProjectId ||
      e.linkedExpenseId ||
      e.isNoPersonalTransfer ||
      e.note
  );
  if (!hasMeta) return '';

  const payload: SerializedExpenseMeta = {
    ...(e.enteredById ? { enteredById: e.enteredById } : {}),
    ...(e.note ? { note: e.note } : {}),
    ...(e.flowType ? { flowType: e.flowType } : {}),
    ...(e.workflowStatus ? { workflowStatus: e.workflowStatus } : {}),
    ...(e.companyPrepaidDate ? { companyPrepaidDate: e.companyPrepaidDate } : {}),
    ...(e.companyPrepaidVoucher ? { companyPrepaidVoucher: e.companyPrepaidVoucher } : {}),
    ...(e.recipientName ? { recipientName: e.recipientName } : {}),
    ...(e.bankAccountNumber ? { bankAccountNumber: e.bankAccountNumber } : {}),
    ...(e.bankName ? { bankName: e.bankName } : {}),
    ...(e.receiptAttachments?.length ? { receiptAttachments: e.receiptAttachments } : {}),
    ...(e.uncAttachments?.length ? { uncAttachments: e.uncAttachments } : {}),
    ...(e.docReturnReason ? { docReturnReason: e.docReturnReason } : {}),
    ...(e.docCheckedByName ? { docCheckedByName: e.docCheckedByName } : {}),
    ...(e.docCheckedAt ? { docCheckedAt: e.docCheckedAt } : {}),
    ...(e.leaderReviewedById ? { leaderReviewedById: e.leaderReviewedById } : {}),
    ...(e.leaderReviewedByName ? { leaderReviewedByName: e.leaderReviewedByName } : {}),
    ...(e.leaderReviewedAt ? { leaderReviewedAt: e.leaderReviewedAt } : {}),
    ...(e.rejectionReason ? { rejectionReason: e.rejectionReason } : {}),
    ...(e.directorDnttApprovedById ? { directorDnttApprovedById: e.directorDnttApprovedById } : {}),
    ...(e.directorDnttApprovedByName ? { directorDnttApprovedByName: e.directorDnttApprovedByName } : {}),
    ...(e.directorDnttApprovedAt ? { directorDnttApprovedAt: e.directorDnttApprovedAt } : {}),
    ...(e.accountantCompletedById ? { accountantCompletedById: e.accountantCompletedById } : {}),
    ...(e.accountantCompletedByName ? { accountantCompletedByName: e.accountantCompletedByName } : {}),
    ...(e.accountantCompletedAt ? { accountantCompletedAt: e.accountantCompletedAt } : {}),
    ...(e.dntt ? { dntt: e.dntt } : {}),
    ...(e.recordState ? { recordState: e.recordState } : {}),
    ...(e.deletedById ? { deletedById: e.deletedById } : {}),
    ...(e.deletedByName ? { deletedByName: e.deletedByName } : {}),
    ...(e.deletedAt ? { deletedAt: e.deletedAt } : {}),
    ...(e.deleteReason ? { deleteReason: e.deleteReason } : {}),
    ...(e.transferredById ? { transferredById: e.transferredById } : {}),
    ...(e.transferredByName ? { transferredByName: e.transferredByName } : {}),
    ...(e.transferredAt ? { transferredAt: e.transferredAt } : {}),
    ...(e.transferReason ? { transferReason: e.transferReason } : {}),
    ...(e.transferredToProjectId ? { transferredToProjectId: e.transferredToProjectId } : {}),
    ...(e.transferredToProjectCode ? { transferredToProjectCode: e.transferredToProjectCode } : {}),
    ...(e.transferredToProjectName ? { transferredToProjectName: e.transferredToProjectName } : {}),
    ...(e.transferredTargetId ? { transferredTargetId: e.transferredTargetId } : {}),
    ...(e.transferredFromProjectId ? { transferredFromProjectId: e.transferredFromProjectId } : {}),
    ...(e.transferredFromProjectCode ? { transferredFromProjectCode: e.transferredFromProjectCode } : {}),
    ...(e.transferredFromProjectName ? { transferredFromProjectName: e.transferredFromProjectName } : {}),
    ...(e.transferredFromById ? { transferredFromById: e.transferredFromById } : {}),
    ...(e.transferredFromByName ? { transferredFromByName: e.transferredFromByName } : {}),
    ...(e.transferredFromAt ? { transferredFromAt: e.transferredFromAt } : {}),
    ...(e.transferInReason ? { transferInReason: e.transferInReason } : {}),
    ...(e.transferredFromId ? { transferredFromId: e.transferredFromId } : {}),
    ...(e.linkedExpenseId ? { linkedExpenseId: e.linkedExpenseId } : {}),
    ...(e.isNoPersonalTransfer ? { isNoPersonalTransfer: true } : {}),
  };

  return `${EXPENSE_META_PREFIX}${JSON.stringify(payload)}`;
}

export function deserializeExpenseMetaFromGhiChu(
  ghiChu: string | null | undefined,
  base: ExpenseItem
): ExpenseItem {
  const raw = (ghiChu ?? '').trim();
  if (!raw) return base;
  if (!raw.startsWith(EXPENSE_META_PREFIX)) {
    return { ...base, note: raw };
  }
  try {
    const parsed = JSON.parse(raw.slice(EXPENSE_META_PREFIX.length)) as SerializedExpenseMeta;
    return {
      ...base,
      ...parsed,
    };
  } catch {
    return base;
  }
}
