import {
  FieldPoProposal,
  FieldPoProposalTargetType,
  Project,
  PurchaseOrder,
  SiteAdvanceAttachment,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateSiteAdvanceRequest,
  canDisburseOrReconcileSiteAdvance,
  canManagePurchaseOrders,
} from './permissions';
import { computePoFinancials, formatPoDisplayNumber } from './purchaseOrders';

export interface CreateFieldPoProposalPayload {
  targetType: FieldPoProposalTargetType;
  partnerName: string;
  workScope: string;
  amount: number;
  phone: string;
  idCardNumber: string;
  idCardFrontUrl: string;
  idCardFrontName?: string;
  idCardBackUrl: string;
  idCardBackName?: string;
  hasInvoice: boolean;
  isPaidFromAdvance: boolean;
  linkedAdvanceId?: string;
}

export interface FieldPoProposalMutationResult {
  ok: boolean;
  error?: string;
  proposal?: FieldPoProposal;
  proposals?: FieldPoProposal[];
}

export interface CreateSiteAdvancePayload {
  description: string;
  requestedAmount: number;
  neededDate: string;
  note?: string;
  requestAttachments?: SiteAdvanceAttachment[];
}

export interface DisburseSiteAdvancePayload {
  disbursedAmount: number;
  disbursedDate: string;
  voucherNumber?: string;
  voucherUrl?: string;
  voucherName?: string;
}

export interface SubmitSiteAdvanceSettlementPayload {
  manualSpentAmount: number;
  attachments: SiteAdvanceAttachment[];
  note?: string;
}

export interface SiteAdvanceMutationResult {
  ok: boolean;
  error?: string;
  advance?: SiteAdvanceRequest;
  advances?: SiteAdvanceRequest[];
}

export interface AdvanceReconciliationSummary {
  disbursedAmount: number;
  linkedPoItems: Array<{
    id: string;
    source: 'PO' | 'PROPOSAL';
    label: string;
    partnerName: string;
    amount: number;
    statusLabel: string;
  }>;
  linkedPoSpent: number;
  manualSpentAmount: number;
  totalActualSpent: number;
  /** > 0: Dư tạm ứng cần hoàn trả công ty; < 0: Chi vượt tạm ứng cần thanh toán bổ sung; 0: Khớp */
  difference: number;
  surplusAmount: number;
  overageAmount: number;
}

export function getDisbursedOpenAdvancesForUser(
  project: Project,
  userId?: string
): SiteAdvanceRequest[] {
  return (project.siteAdvances ?? []).filter((adv) => {
    const isDisbursed =
      adv.status === 'DISBURSED_OPEN' || adv.status === 'SETTLEMENT_SUBMITTED';
    if (!isDisbursed) return false;
    if (!userId) return true;
    return adv.createdById === userId;
  });
}

export function computeAdvanceReconciliation(
  advance: SiteAdvanceRequest,
  project: Project
): AdvanceReconciliationSummary {
  const disbursedAmount = Math.max(0, Math.round(Number(advance.disbursedAmount) || 0));
  const manualSpentAmount = Math.max(0, Math.round(Number(advance.manualSpentAmount) || 0));

  const linkedPos = (project.purchaseOrders ?? []).filter(
    (po) => po.isPaidFromAdvance === true && po.linkedAdvanceId === advance.id
  );
  const linkedPoIds = new Set(linkedPos.map((po) => po.id));

  // Include Case-A field proposals linked to this advance only if PO hasn't been created yet (prevents double counting!)
  const pendingLinkedProposals = (project.fieldPoProposals ?? []).filter(
    (p) =>
      p.isPaidFromAdvance === true &&
      p.linkedAdvanceId === advance.id &&
      p.status === 'PENDING_PURCHASING' &&
      (!p.linkedPoId || !linkedPoIds.has(p.linkedPoId))
  );

  const linkedPoItems: AdvanceReconciliationSummary['linkedPoItems'] = [
    ...linkedPos.map((po) => {
      const fin = computePoFinancials(po);
      return {
        id: po.id,
        source: 'PO' as const,
        label: `PO ${formatPoDisplayNumber(po.poNumber, po.revision)} — ${po.workScope}`,
        partnerName: po.partnerName,
        amount: fin.totalAmount,
        statusLabel: po.status === 'COMPLETED' ? 'PO đã hoàn thành' : 'PO đang xử lý',
      };
    }),
    ...pendingLinkedProposals.map((p) => ({
      id: p.id,
      source: 'PROPOSAL' as const,
      label: `Đề xuất chờ PO — ${p.workScope}`,
      partnerName: p.partnerName,
      amount: Math.max(0, Math.round(Number(p.amount) || 0)),
      statusLabel: 'Chờ Purchasing lập PO',
    })),
  ];

  const linkedPoSpent = linkedPoItems.reduce((sum, item) => sum + item.amount, 0);
  const totalActualSpent = linkedPoSpent + manualSpentAmount;
  const difference = disbursedAmount - totalActualSpent;

  return {
    disbursedAmount,
    linkedPoItems,
    linkedPoSpent,
    manualSpentAmount,
    totalActualSpent,
    difference,
    surplusAmount: difference > 0 ? difference : 0,
    overageAmount: difference < 0 ? Math.abs(difference) : 0,
  };
}

export function createFieldPoProposal(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: CreateFieldPoProposalPayload,
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  if (!canCreateFieldPoProposal(actor as UserAccount, project)) {
    return { ok: false, error: 'Bạn không có quyền gửi đề xuất Tổ thợ / Vật tư ngoài cho dự án này.' };
  }
  if (payload.targetType !== 'LABOR' && payload.targetType !== 'SUPPLIER') {
    return {
      ok: false,
      error: 'Giám sát chỉ được đề xuất Tổ thợ / Nhân công hoặc Cửa hàng bán vật tư (không bao gồm Nhà thầu phụ).',
    };
  }
  if (!payload.partnerName.trim()) {
    return { ok: false, error: 'Vui lòng nhập Tên tổ thợ hoặc Tên cửa hàng bán vật tư.' };
  }
  if (!payload.workScope.trim()) {
    return { ok: false, error: 'Vui lòng nhập Nội dung công việc / Hạng mục vật tư.' };
  }
  const cleanAmount = Math.max(0, Math.round(Number(payload.amount) || 0));
  if (cleanAmount <= 0) {
    return { ok: false, error: 'Giá trị thầu / Giá trị mua phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.phone.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số điện thoại liên hệ.' };
  }
  if (!payload.idCardNumber.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số CCCD.' };
  }
  if (!payload.idCardFrontUrl.trim() || !payload.idCardBackUrl.trim()) {
    return { ok: false, error: 'Vui lòng tải lên đầy đủ Hình ảnh CCCD 2 mặt (Mặt trước & Mặt sau).' };
  }

  let linkedAdvanceId: string | undefined;
  if (payload.isPaidFromAdvance) {
    if (!payload.linkedAdvanceId) {
      return { ok: false, error: 'Vui lòng chọn khoản Tạm ứng công trường đã sử dụng để chi trả.' };
    }
    const targetAdvance = (project.siteAdvances ?? []).find(
      (a) => a.id === payload.linkedAdvanceId
    );
    if (
      !targetAdvance ||
      (targetAdvance.status !== 'DISBURSED_OPEN' &&
        targetAdvance.status !== 'SETTLEMENT_SUBMITTED')
    ) {
      return {
        ok: false,
        error: 'Khoản tạm ứng được chọn chưa được Kế toán giải ngân hoặc đã quyết toán xong.',
      };
    }
    linkedAdvanceId = targetAdvance.id;
  }

  const created: FieldPoProposal = {
    id: `fpo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    projectId: project.id,
    targetType: payload.targetType,
    partnerName: payload.partnerName.trim(),
    workScope: payload.workScope.trim(),
    amount: cleanAmount,
    phone: payload.phone.trim(),
    idCardNumber: payload.idCardNumber.trim(),
    idCardFrontUrl: payload.idCardFrontUrl.trim(),
    idCardFrontName: payload.idCardFrontName,
    idCardBackUrl: payload.idCardBackUrl.trim(),
    idCardBackName: payload.idCardBackName,
    hasInvoice: Boolean(payload.hasInvoice),
    isPaidFromAdvance: Boolean(payload.isPaidFromAdvance),
    linkedAdvanceId,
    status: 'PENDING_PURCHASING',
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: created,
    proposals: [created, ...(project.fieldPoProposals ?? [])],
  };
}

export function markFieldPoProposalLinkedToPo(
  proposals: FieldPoProposal[],
  proposalId: string,
  po: PurchaseOrder,
  nowIso = new Date().toISOString()
): FieldPoProposal[] {
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  return proposals.map((p) =>
    p.id === proposalId
      ? {
          ...p,
          status: 'PO_CREATED',
          linkedPoId: po.id,
          linkedPoNumberDisplay: poDisplay,
          updatedAt: nowIso,
        }
      : p
  );
}

export function rejectFieldPoProposal(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  proposalId: string,
  reason: string,
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  if (!canManagePurchaseOrders(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Purchasing hoặc cấp quản lý mới được từ chối đề xuất này.' };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập lý do từ chối đề xuất.' };
  }
  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất cần từ chối.' };
  }
  if (existing.status === 'PO_CREATED') {
    return { ok: false, error: 'Đề xuất này đã được lập PO, không thể từ chối.' };
  }

  const updated: FieldPoProposal = {
    ...existing,
    status: 'REJECTED',
    rejectionReason: cleanReason,
    rejectedByName: actor.name,
    rejectedAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: updated,
    proposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updated : p
    ),
  };
}

export function buildNextAdvanceCode(project: Project): string {
  const count = (project.siteAdvances ?? []).length + 1;
  return `TU-${project.code || 'NK'}-${String(count).padStart(2, '0')}`;
}

export function createSiteAdvanceRequest(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: CreateSiteAdvancePayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canCreateSiteAdvanceRequest(actor as UserAccount, project)) {
    return { ok: false, error: 'Bạn không có quyền gửi đề xuất Tạm ứng công trường cho dự án này.' };
  }
  if (!payload.description.trim()) {
    return { ok: false, error: 'Vui lòng nhập Nội dung chi / Lý do tạm ứng.' };
  }
  const requestedAmount = Math.max(0, Math.round(Number(payload.requestedAmount) || 0));
  if (requestedAmount <= 0) {
    return { ok: false, error: 'Số tiền đề nghị tạm ứng phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.neededDate.trim()) {
    return { ok: false, error: 'Vui lòng chọn Ngày cần chi.' };
  }

  const created: SiteAdvanceRequest = {
    id: `adv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    code: buildNextAdvanceCode(project),
    projectId: project.id,
    description: payload.description.trim(),
    requestedAmount,
    neededDate: payload.neededDate.trim(),
    note: payload.note?.trim() || '',
    requestAttachments: payload.requestAttachments ?? [],
    status: 'PENDING_PM_APPROVAL',
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: created,
    advances: [created, ...(project.siteAdvances ?? [])],
  };
}

export function reviewSiteAdvanceByPm(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  decision: 'APPROVE' | 'REJECT',
  rejectionReason = '',
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canApproveSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Chỉ huy trưởng / PM phụ trách hoặc cấp Giám đốc mới được duyệt đề xuất tạm ứng.' };
  }
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất tạm ứng.' };
  }
  if (existing.status !== 'PENDING_PM_APPROVAL') {
    return { ok: false, error: 'Đề xuất tạm ứng này không ở trạng thái chờ PM phê duyệt.' };
  }
  if (decision === 'REJECT' && !rejectionReason.trim()) {
    return { ok: false, error: 'Vui lòng nhập lý do từ chối đề xuất tạm ứng.' };
  }

  const updated: SiteAdvanceRequest = {
    ...existing,
    status: decision === 'APPROVE' ? 'APPROVED_WAITING_ACCOUNTANT' : 'REJECTED_BY_PM',
    pmReviewedById: actor.id,
    pmReviewedByName: actor.name,
    pmReviewedAt: nowIso,
    pmRejectionReason: decision === 'REJECT' ? rejectionReason.trim() : undefined,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function accountantDisburseSiteAdvance(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  payload: DisburseSiteAdvancePayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canDisburseOrReconcileSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới được xác nhận chi tiền tạm ứng.' };
  }
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất tạm ứng.' };
  }
  if (existing.status !== 'APPROVED_WAITING_ACCOUNTANT') {
    return { ok: false, error: 'Đề xuất tạm ứng chưa được PM phê duyệt hoặc đã giải ngân trước đó.' };
  }
  const disbursedAmount = Math.max(0, Math.round(Number(payload.disbursedAmount) || 0));
  if (disbursedAmount <= 0) {
    return { ok: false, error: 'Số tiền thực tế tạm ứng phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.disbursedDate.trim()) {
    return { ok: false, error: 'Vui lòng chọn Ngày chi tạm ứng.' };
  }

  const updated: SiteAdvanceRequest = {
    ...existing,
    status: 'DISBURSED_OPEN',
    disbursedAmount,
    disbursedDate: payload.disbursedDate.trim(),
    disbursedVoucherNumber: payload.voucherNumber?.trim() || '',
    disbursedVoucherUrl: payload.voucherUrl,
    disbursedVoucherName: payload.voucherName,
    disbursedById: actor.id,
    disbursedByName: actor.name,
    disbursedAt: nowIso,
    manualSpentAmount: existing.manualSpentAmount ?? 0,
    reconciliationAction: 'NONE',
    linkedExpenseId: existing.linkedExpenseId || `exp-adv-${existing.id}`,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function submitSiteAdvanceSettlement(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  payload: SubmitSiteAdvanceSettlementPayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản tạm ứng cần hoàn ứng.' };
  }
  const isOwner = existing.createdById === actor.id;
  const isManager =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    (actor.role === 'PM' && project.leadPmId === actor.id);
  if (!isOwner && !isManager) {
    return { ok: false, error: 'Chỉ Giám sát lập tạm ứng hoặc cấp quản lý mới được gửi hồ sơ hoàn ứng.' };
  }
  if (
    existing.status !== 'DISBURSED_OPEN' &&
    existing.status !== 'SETTLEMENT_SUBMITTED'
  ) {
    return { ok: false, error: 'Khoản tạm ứng chưa giải ngân hoặc đã hoàn ứng tất toán.' };
  }

  const manualSpentAmount = Math.max(0, Math.round(Number(payload.manualSpentAmount) || 0));
  const nextAttachments = payload.attachments ?? [];
  const nextCandidate: SiteAdvanceRequest = {
    ...existing,
    manualSpentAmount,
    settlementNote: payload.note?.trim() || '',
    settlementAttachments: nextAttachments,
  };
  const summary = computeAdvanceReconciliation(nextCandidate, project);
  if (summary.totalActualSpent > 0 && nextAttachments.length === 0 && summary.linkedPoItems.length === 0) {
    return {
      ok: false,
      error: 'Vui lòng tải lên ít nhất 1 ảnh hóa đơn / chứng từ chi tiêu thực tế để hoàn ứng.',
    };
  }

  const updated: SiteAdvanceRequest = {
    ...nextCandidate,
    status: 'SETTLEMENT_SUBMITTED',
    settlementSubmittedAt: nowIso,
    settlementSubmittedByName: actor.name,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function reconcileSiteAdvanceDifference(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  action:
    | 'CONFIRM_SURPLUS_RETURNED'
    | 'PM_APPROVE_OVERAGE'
    | 'CONFIRM_OVERAGE_PAID'
    | 'CONFIRM_EXACT_SETTLED',
  note = '',
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản tạm ứng.' };
  }
  if (
    existing.status !== 'DISBURSED_OPEN' &&
    existing.status !== 'SETTLEMENT_SUBMITTED'
  ) {
    return { ok: false, error: 'Khoản tạm ứng này chưa giải ngân hoặc đã hoàn ứng xong.' };
  }

  const summary = computeAdvanceReconciliation(existing, project);

  if (action === 'PM_APPROVE_OVERAGE') {
    if (!canApproveSiteAdvance(actor as UserAccount, project)) {
      return { ok: false, error: 'Chỉ PM phụ trách / GĐDA / Giám đốc mới được duyệt chi bổ sung phần vượt tạm ứng.' };
    }
    if (summary.overageAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng này không phát sinh chi vượt.' };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLEMENT_SUBMITTED',
      reconciliationAction: 'OVERAGE_PM_APPROVED',
      overageApprovedByName: actor.name,
      overageApprovedAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  if (!canDisburseOrReconcileSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới được xác nhận thu hồi / thanh toán hoàn ứng.' };
  }

  if (action === 'CONFIRM_SURPLUS_RETURNED') {
    if (summary.surplusAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng không có tiền thừa cần thu hồi.' };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLED',
      reconciliationAction: 'SURPLUS_RETURNED',
      settledById: actor.id,
      settledByName: actor.name,
      settledAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  if (action === 'CONFIRM_OVERAGE_PAID') {
    if (summary.overageAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng không có phần chi vượt cần thanh toán bổ sung.' };
    }
    if (existing.reconciliationAction !== 'OVERAGE_PM_APPROVED' && actor.role !== 'SUPER_ADMIN') {
      return { ok: false, error: 'Cần PM phụ trách duyệt chi bổ sung trước khi Kế toán thanh toán phần vượt tạm ứng.' };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLED',
      reconciliationAction: 'OVERAGE_PAID',
      settledById: actor.id,
      settledByName: actor.name,
      settledAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  // CONFIRM_EXACT_SETTLED
  if (summary.difference !== 0) {
    return { ok: false, error: 'Số tiền tạm ứng và tổng chi thực tế chưa khớp bằng 0.' };
  }
  const updated: SiteAdvanceRequest = {
    ...existing,
    status: 'SETTLED',
    reconciliationAction: 'NONE',
    settledById: actor.id,
    settledByName: actor.name,
    settledAt: nowIso,
    reconciliationNote: note.trim() || existing.reconciliationNote,
    updatedAt: nowIso,
  };
  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}
