import {
  FieldPoProposal,
  HdgktgContractData,
  Kt02EditHistoryItem,
  Kt02Entry,
  PaymentRequest,
  PoEditAuditLog,
  PoPaymentInstallment,
  PoRevisionRecord,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { computeKt02RowMetrics } from './kt02';
import {
  buildWorkScopeSummaryFromLaborItems,
  calculateLaborNetToGross,
  computePoFinancials,
  computePoLivePaymentProgress,
  formatPoDisplayNumber,
  getLaborTncnRateForNet,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  LaborWorkItemInput,
  recalculateFinalInstallmentForSettlement,
  syncPurchaseOrderToKt02,
} from './purchaseOrders';
import {
  computeLaborInstallmentPaymentBreakdown,
  getPoBasisInfo,
} from './paymentRequests';

export const QUICK_TNCN_UNDER_5M_REASON =
  'Cập nhật miễn thuế TNCN 10% cho HĐ nhân công dưới 5 triệu';

/**
 * Kiểm tra quyền Hủy bỏ Đề xuất / PO:
 * - Chỉ PM phụ trách dự án (`project.leadPmId`), Purchasing (`PURCHASING`), và Giám đốc (`SUPER_ADMIN`).
 * - Khóa & ẩn tuyệt đối nếu hồ sơ đã Giám đốc duyệt (`APPROVED`), đã có thanh toán (`paidAmount > 0`), hoặc đã hủy.
 */
export function canCancelProposalOrPo(
  user: Pick<UserAccount, 'id' | 'role'> | null | undefined,
  project:
    | Pick<Project, 'leadPmId' | 'paymentRequests' | 'kt02Entries' | 'purchaseOrders'>
    | null
    | undefined,
  target: {
    kind: 'PROPOSAL' | 'PO' | 'CONTRACTOR';
    proposal?: FieldPoProposal | null;
    po?: PurchaseOrder | null;
    contractor?: ProjectContractor | null;
    paidAmount?: number;
  }
): boolean {
  if (!user || !project) return false;
  const hasRole =
    user.role === 'SUPER_ADMIN' ||
    user.role === 'PURCHASING' ||
    (user.role === 'PM' && Boolean(project.leadPmId) && project.leadPmId === user.id);
  if (!hasRole) return false;

  if (target.kind === 'CONTRACTOR') {
    const ctr = target.contractor;
    if (!ctr) return false;
    if (ctr.status === 'Đã hủy bỏ') return false;
    const hasLinkedActivePo = (project.purchaseOrders ?? []).some(
      (p) => p.linkedContractorId === ctr.id && p.status !== 'CANCELLED'
    );
    if (hasLinkedActivePo) return false;
    const linkedKt02 = (project.kt02Entries ?? []).find(
      (e) =>
        e.contractorId === ctr.id &&
        e.recordState !== 'DELETED' &&
        e.recordState !== 'TRANSFERRED_OUT'
    );
    if (linkedKt02 && computeKt02RowMetrics(linkedKt02).paidTotal > 0) {
      return false;
    }
    return true;
  }

  if (target.kind === 'PROPOSAL') {
    const prop = target.proposal;
    if (!prop) return false;
    if (prop.status === 'CANCELLED' || prop.status === 'PO_CREATED') return false;
    return true;
  }

  const po = target.po;
  if (!po) return false;
  if (po.status === 'CANCELLED') return false;
  if (po.directorApproval) return false;

  // Khóa nếu có bất kỳ đợt thanh toán nào đã trả
  if (typeof target.paidAmount === 'number' && target.paidAmount > 0) return false;
  if (po.installments.some((i) => i.isPaid)) return false;

  const linkedReqs = (project.paymentRequests ?? []).filter((r) => r.poId === po.id);
  if (linkedReqs.some((r) => r.status === 'PAID' || Boolean(r.directorApproval))) {
    return false;
  }

  const linkedKt02 = (project.kt02Entries ?? []).find(
    (e) =>
      e.recordState !== 'DELETED' &&
      e.recordState !== 'TRANSFERRED_OUT' &&
      (e.purchaseOrderId === po.id ||
        (po.linkedKt02EntryId && e.id === po.linkedKt02EntryId))
  );
  if (linkedKt02 && computeKt02RowMetrics(linkedKt02).paidTotal > 0) {
    return false;
  }

  return true;
}

/**
 * Chỉ Giám đốc (`SUPER_ADMIN`) mới thấy nút "Xóa hẳn dòng đã hủy" trên các dòng PO đã hủy.
 */
export function canHardDeleteCancelledRecord(
  user: Pick<UserAccount, 'role'> | null | undefined,
  status: string | undefined
): boolean {
  return Boolean(
    user &&
      user.role === 'SUPER_ADMIN' &&
      (status === 'CANCELLED' || status === 'Đã hủy bỏ')
  );
}

/**
 * Quyền bấm nút "🗑️ Xóa hẳn" trên các dòng Nhà thầu dự kiến chưa lập PO hoặc Đề xuất chưa lập PO / chưa thanh toán:
 * - Dành cho Giám đốc (`SUPER_ADMIN`), PM (`PM`), và Purchasing (`PURCHASING`).
 * - Chỉ cho phép khi chưa liên kết PO đang hiệu lực và chưa phát sinh thanh toán trên KT-02.
 */
export function canHardDeleteUnlinkedOrProposedItem(
  user: Pick<UserAccount, 'id' | 'role'> | null | undefined,
  project:
    | Pick<Project, 'leadPmId' | 'purchaseOrders' | 'kt02Entries'>
    | null
    | undefined,
  target: {
    kind: 'CONTRACTOR' | 'PROPOSAL';
    contractor?: ProjectContractor | null;
    proposal?: FieldPoProposal | null;
  }
): boolean {
  if (!user || !project) return false;
  const hasRole =
    user.role === 'SUPER_ADMIN' ||
    user.role === 'PM' ||
    user.role === 'PURCHASING';
  if (!hasRole) return false;

  if (target.kind === 'CONTRACTOR') {
    const ctr = target.contractor;
    if (!ctr) return false;
    const hasLinkedActivePo = (project.purchaseOrders ?? []).some(
      (p) => p.linkedContractorId === ctr.id && p.status !== 'CANCELLED'
    );
    if (hasLinkedActivePo) return false;
    const linkedKt02 = (project.kt02Entries ?? []).find(
      (e) =>
        e.contractorId === ctr.id &&
        e.recordState !== 'DELETED' &&
        e.recordState !== 'TRANSFERRED_OUT'
    );
    if (linkedKt02 && computeKt02RowMetrics(linkedKt02).paidTotal > 0) {
      return false;
    }
    return true;
  }

  const prop = target.proposal;
  if (!prop) return false;
  if (prop.status === 'PO_CREATED') return false;
  const hasLinkedActivePo = (project.purchaseOrders ?? []).some(
    (p) => p.linkedFieldProposalId === prop.id && p.status !== 'CANCELLED'
  );
  if (hasLinkedActivePo) return false;
  return true;
}

/**
 * Quyền bấm "✏️ Điều chỉnh PO" (bao gồm cả PO đã APPROVED hoặc đã thanh toán để sửa thuế TNCN < 5tr, cập nhật khối lượng...).
 */
export function canAdjustExistingPo(
  user: Pick<UserAccount, 'role'> | null | undefined,
  po: Pick<PurchaseOrder, 'status'> | null | undefined
): boolean {
  if (!user || !po) return false;
  if (po.status === 'CANCELLED') return false;
  return (
    user.role === 'PURCHASING' ||
    user.role === 'ACCOUNTANT' ||
    user.role === 'SUPER_ADMIN'
  );
}

/**
 * Kiểm tra nhanh xem một PO Nhân công hiện tại có đang bị tính thừa thuế TNCN 10% dù Net < 5.000.000 VNĐ hay không.
 */
export function isLaborPoEligibleForUnder5mTncnRelief(
  po: PurchaseOrder | null | undefined
): boolean {
  if (!po || po.status === 'CANCELLED' || po.partnerType !== 'LABOR') return false;
  const fin = computePoFinancials(po);
  const net =
    typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
      ? po.laborTotalNet
      : Math.round(fin.totalAmount * 0.9);
  const currentTncn =
    typeof po.laborTncnTax === 'number'
      ? po.laborTncnTax
      : Math.max(0, fin.totalAmount - net);
  return net > 0 && net < LABOR_TNCN_EXEMPT_THRESHOLD_VND && currentTncn > 0;
}

export interface CancelMutationResult {
  ok: boolean;
  error?: string;
  project?: Project;
  cancelledItemName?: string;
  notificationMessage?: string;
}

export function applyCancelFieldProposal(
  project: Project,
  proposalId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  reason: string,
  nowIso = new Date().toISOString()
): CancelMutationResult {
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất cần hủy bỏ.' };
  }
  if (!canCancelProposalOrPo(actor, project, { kind: 'PROPOSAL', proposal: existing })) {
    return {
      ok: false,
      error: 'Bạn không có quyền hủy đề xuất này hoặc đề xuất đã được lập PO / đã hủy.',
    };
  }

  const updatedProp: FieldPoProposal = {
    ...existing,
    status: 'CANCELLED',
    cancelledById: actor.id,
    cancelledByName: actor.name,
    cancelledByRole: actor.role,
    cancelledAt: nowIso,
    cancelReason: cleanReason,
    history: [
      ...(existing.history ?? []),
      {
        at: nowIso,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CANCELLED',
        note: `Hủy bỏ đề xuất — Lý do: ${cleanReason}`,
      },
    ],
    updatedAt: nowIso,
  };

  const nextProject: Project = {
    ...project,
    fieldPoProposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updatedProp : p
    ),
  };

  const itemName = `${existing.partnerName} (${existing.workScope || 'Đề xuất công trường'})`;
  return {
    ok: true,
    project: nextProject,
    cancelledItemName: itemName,
    notificationMessage: `${actor.name} đã hủy bỏ đề xuất/PO ${itemName} tại dự án ${project.name} — Lý do: ${cleanReason}.`,
  };
}

export function applyCancelPurchaseOrder(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  reason: string,
  nowIso = new Date().toISOString()
): CancelMutationResult {
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần hủy bỏ.' };
  }
  if (!canCancelProposalOrPo(actor, project, { kind: 'PO', po: existing })) {
    return {
      ok: false,
      error:
        'Không thể hủy PO này: chỉ PM phụ trách, Purchasing hoặc Giám đốc mới được hủy PO chưa duyệt và chưa có thanh toán.',
    };
  }

  const cancelledPo: PurchaseOrder = {
    ...existing,
    status: 'CANCELLED',
    cancelledById: actor.id,
    cancelledByName: actor.name,
    cancelledByRole: actor.role,
    cancelledAt: nowIso,
    cancelReason: cleanReason,
    postCompletionEditedFields: [],
    contractPostCompletionEditedFields: [],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === poId ? cancelledPo : p
  );

  // Loại bỏ các phiếu ĐNTT nháp chưa thanh toán của PO đã hủy để xóa sạch số đếm cảnh báo
  const nextPaymentRequests = (project.paymentRequests ?? []).filter(
    (r) => !(r.poId === poId && r.status !== 'PAID')
  );

  // Gỡ dòng KT-02 chưa thanh toán để trừ khỏi ngân sách dự kiến
  const kt02Sync = syncPurchaseOrderToKt02(
    cancelledPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextPaymentRequests,
    nextPos
  );

  // Nếu PO được sinh từ 1 Đề xuất công trường, đồng bộ trạng thái CANCELLED cho đề xuất liên kết
  const nextProposals = existing.linkedFieldProposalId
    ? (project.fieldPoProposals ?? []).map((prop) =>
        prop.id === existing.linkedFieldProposalId
          ? {
              ...prop,
              status: 'CANCELLED' as const,
              cancelledById: actor.id,
              cancelledByName: actor.name,
              cancelledByRole: actor.role,
              cancelledAt: nowIso,
              cancelReason: cleanReason,
              updatedAt: nowIso,
            }
          : prop
      )
    : project.fieldPoProposals;

  const nextProject: Project = {
    ...project,
    purchaseOrders: nextPos,
    paymentRequests: nextPaymentRequests,
    kt02Entries: kt02Sync.entries,
    fieldPoProposals: nextProposals,
  };

  const poDisplay = formatPoDisplayNumber(existing.poNumber, existing.revision);
  const itemName = `${poDisplay} - ${existing.partnerName} (${existing.workScope || 'PO'})`;

  return {
    ok: true,
    project: nextProject,
    cancelledItemName: itemName,
    notificationMessage: `${actor.name} đã hủy bỏ đề xuất/PO ${itemName} tại dự án ${project.name} — Lý do: ${cleanReason}.`,
  };
}

export function applyCancelContractor(
  project: Project,
  contractorId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  reason: string,
  nowIso = new Date().toISOString()
): CancelMutationResult {
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do hủy bỏ (tối thiểu 3 ký tự).',
    };
  }
  const existing = (project.contractors ?? []).find((c) => c.id === contractorId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy hạng mục dự kiến cần hủy bỏ.' };
  }
  if (!canCancelProposalOrPo(actor, project, { kind: 'CONTRACTOR', contractor: existing })) {
    return {
      ok: false,
      error:
        'Bạn không có quyền hủy mục dự kiến này hoặc hạng mục đã lập PO / đã có thanh toán.',
    };
  }

  const cancelledContractor: ProjectContractor = {
    ...existing,
    status: 'Đã hủy bỏ',
    cancelledById: actor.id,
    cancelledByName: actor.name,
    cancelledByRole: actor.role,
    cancelledAt: nowIso,
    cancelReason: cleanReason,
    editHistory: [
      ...(existing.editHistory ?? []),
      {
        id: `ctr-cancel-${Date.now()}`,
        contractorId: existing.id,
        contractorName: existing.name,
        action: 'DELETED',
        changesSummary: `Hủy bỏ mục dự kiến chưa lập PO — Lý do: ${cleanReason}`,
        editedById: actor.id,
        editedBy: actor.name,
        editedAt: nowIso,
      },
    ],
  };

  // Gỡ dòng KT-02 chưa thanh toán gắn với nhà thầu dự kiến này để trừ khỏi dự toán công nợ
  const nextKt02Entries = (project.kt02Entries ?? []).map((entry) => {
    if (entry.contractorId !== contractorId) return entry;
    if (computeKt02RowMetrics(entry).paidTotal > 0) return entry;
    return {
      ...entry,
      recordState: 'DELETED' as const,
      deletedAt: nowIso,
      deletedBy: actor.name,
      deleteReason: `Hủy bỏ mục dự kiến ${existing.name} — Lý do: ${cleanReason}`,
    };
  });

  const nextProject: Project = {
    ...project,
    contractors: (project.contractors ?? []).map((c) =>
      c.id === contractorId ? cancelledContractor : c
    ),
    kt02Entries: nextKt02Entries,
  };

  const itemName = `${existing.name}${existing.trade ? ` (${existing.trade})` : ''}`;
  return {
    ok: true,
    project: nextProject,
    cancelledItemName: itemName,
    notificationMessage: `${actor.name} đã hủy bỏ mục dự kiến ${itemName} tại dự án ${project.name} — Lý do: ${cleanReason}.`,
  };
}

export function applyHardDeleteCancelledItem(
  project: Project,
  kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR',
  id: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>
): { ok: boolean; error?: string; project?: Project } {
  if (kind === 'CONTRACTOR') {
    const target = (project.contractors ?? []).find((c) => c.id === id);
    if (!target) {
      return { ok: false, error: 'Không tìm thấy mục nhà thầu dự kiến cần xóa.' };
    }
    if (
      !canHardDeleteUnlinkedOrProposedItem(actor, project, {
        kind: 'CONTRACTOR',
        contractor: target,
      })
    ) {
      return {
        ok: false,
        error:
          'Chỉ Giám đốc, PM hoặc Purchasing mới được xóa hẳn mục dự kiến chưa lập PO và chưa có thanh toán.',
      };
    }
    const nowIso = new Date().toISOString();
    return {
      ok: true,
      project: {
        ...project,
        contractors: (project.contractors ?? []).filter((c) => c.id !== id),
        kt02Entries: (project.kt02Entries ?? []).filter(
          (e) =>
            !(
              e.contractorId === id &&
              !e.purchaseOrderId &&
              (e.recordState === 'DELETED' || computeKt02RowMetrics(e).paidTotal === 0)
            )
        ),
        contractorArchiveHistory: [
          ...(project.contractorArchiveHistory ?? []),
          {
            id: `ctr-hard-del-${Date.now()}`,
            contractorId: target.id,
            contractorName: target.name,
            action: 'DELETED',
            changesSummary: `Xóa hẳn mục dự kiến chưa lập PO "${target.name}" (${target.trade || 'Hạng mục dự kiến'})`,
            editedById: actor.id,
            editedBy: actor.name,
            editedAt: nowIso,
          },
        ],
      },
    };
  }

  if (kind === 'PROPOSAL') {
    const target = (project.fieldPoProposals ?? []).find((p) => p.id === id);
    if (!target) return { ok: false, error: 'Không tìm thấy đề xuất cần xóa.' };
    if (
      !canHardDeleteUnlinkedOrProposedItem(actor, project, {
        kind: 'PROPOSAL',
        proposal: target,
      })
    ) {
      return {
        ok: false,
        error:
          'Chỉ Giám đốc, PM hoặc Purchasing mới được xóa hẳn đề xuất chưa lập PO / chưa thanh toán.',
      };
    }
    return {
      ok: true,
      project: {
        ...project,
        fieldPoProposals: (project.fieldPoProposals ?? []).filter((p) => p.id !== id),
      },
    };
  }

  if (actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền xóa hẳn dòng PO đã hủy.',
    };
  }

  const targetPo = (project.purchaseOrders ?? []).find((p) => p.id === id);
  if (!targetPo) return { ok: false, error: 'Không tìm thấy PO đã hủy.' };
  if (targetPo.status !== 'CANCELLED') {
    return { ok: false, error: 'Chỉ được xóa hẳn các PO đã ở trạng thái Hủy bỏ.' };
  }

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: (project.purchaseOrders ?? []).filter((p) => p.id !== id),
      paymentRequests: (project.paymentRequests ?? []).filter((r) => r.poId !== id),
      kt02Entries: (project.kt02Entries ?? []).filter(
        (e) =>
          !(
            e.purchaseOrderId === id &&
            (e.recordState === 'DELETED' || computeKt02RowMetrics(e).paidTotal === 0)
          )
      ),
    },
  };
}

export interface PoAdjustmentPayload {
  reason: string;
  poDate?: string;
  poNumber?: string;
  refText?: string;
  partnerName?: string;
  partnerAddress?: string;
  partnerAttention?: string;
  partnerEmail?: string;
  partnerMobile?: string;
  partnerDob?: string;
  partnerIdCard?: string;
  partnerTaxCode?: string;
  workScope?: string;
  /** Dành cho PO Nhân công: danh sách hạng mục công việc (nhập theo Net) */
  laborWorkItems?: LaborWorkItemInput[];
  /** Dành cho PO Nhân công (nhập nhanh tổng thực trả Net nếu không truyền từng hạng mục) */
  laborNetAmount?: number;
  /** Áp dụng nhanh miễn thuế TNCN 10% cho HĐ nhân công dưới 5 triệu */
  applyUnder5mTncnExemption?: boolean;
  /** Dành cho PO Nhà thầu phụ / Nhà cung cấp */
  preTaxAmount?: number;
  vatPercent?: number;
  contractNumber?: string;
  installments?: Array<{
    id: string;
    label?: string;
    percent: number;
    amount: number;
    dueCondition?: string;
    isPaid?: boolean;
    paidDate?: string;
    voucherNumber?: string;
  }>;
  bankAccountNumber?: string;
  bankName?: string;
  bankAccountHolder?: string;
  startDate?: string;
  endDate?: string;
  warrantyMode?: PurchaseOrder['warrantyMode'];
  warrantyRetentionPercent?: number;
  warrantyMonths?: number;
  termsNote?: string;
  finalSettlementAmount?: number | null;
}

export interface PoAdjustmentResult {
  ok: boolean;
  error?: string;
  project?: Project;
  updatedPo?: PurchaseOrder;
  revisionRecord?: PoRevisionRecord;
  notificationMessage?: string;
}

function rescaleInstallmentsToTotal(
  installments: PoPaymentInstallment[],
  oldTotal: number,
  newTotal: number
): PoPaymentInstallment[] {
  if (installments.length === 0) return [];
  if (installments.length === 1) {
    return [
      {
        ...installments[0],
        amount: newTotal,
        percent: 100,
      },
    ];
  }

  const rescaled = installments.map((inst) => {
    const ratio =
      oldTotal > 0 ? inst.amount / oldTotal : (Number(inst.percent) || 0) / 100;
    const nextAmt = Math.max(0, Math.round(newTotal * ratio));
    const nextPct =
      newTotal > 0 ? Math.round((nextAmt / newTotal) * 1000) / 10 : inst.percent;
    return {
      ...inst,
      amount: nextAmt,
      percent: nextPct,
    };
  });

  const sum = rescaled.reduce((s, i) => s + i.amount, 0);
  const diff = newTotal - sum;
  if (diff !== 0 && rescaled.length > 0) {
    const lastIdx = rescaled.length - 1;
    const adjusted = Math.max(0, rescaled[lastIdx].amount + diff);
    rescaled[lastIdx] = {
      ...rescaled[lastIdx],
      amount: adjusted,
      percent:
        newTotal > 0
          ? Math.round((adjusted / newTotal) * 1000) / 10
          : rescaled[lastIdx].percent,
    };
  }

  return rescaled;
}

/**
 * Điều chỉnh PO (cho phép Purchasing, Kế toán, Giám đốc sửa cả PO đã APPROVED hoặc đã thanh toán)
 * - Tự động áp dụng quy tắc mới miễn thuế TNCN 10% cho HĐ nhân công Net < 5.000.000 VNĐ
 * - Tự động tăng phiên bản `Rev.01`, `Rev.02`..., lưu lịch sử `poRevisions` & tô vàng các ô thay đổi
 * - Tự động đồng bộ PO -> HĐGKTG -> ĐNTT -> KT-02 (gỡ bỏ phần thuế TNCN thừa khỏi chi phí thực tế dự án)
 */
export function applyPoAdjustmentWithRevision(
  project: Project,
  poId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: PoAdjustmentPayload,
  nowIso = new Date().toISOString()
): PoAdjustmentResult {
  const cleanReason = (payload.reason || '').trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng nhập Lý do điều chỉnh PO (tối thiểu 3 ký tự).',
    };
  }

  const existing = (project.purchaseOrders ?? []).find((p) => p.id === poId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy Đơn đặt hàng (PO) cần điều chỉnh.' };
  }
  if (!canAdjustExistingPo(actor, existing)) {
    return {
      ok: false,
      error:
        'Chỉ Purchasing, Kế toán hoặc Giám đốc mới có quyền điều chỉnh PO đang hiệu lực.',
    };
  }

  const oldFin = computePoFinancials(existing);
  const oldTotalAmount = oldFin.totalAmount;
  const oldTncnTax = existing.partnerType === 'LABOR'
    ? existing.laborTncnTax ??
      (typeof existing.laborTotalNet === 'number'
        ? Math.max(0, oldTotalAmount - existing.laborTotalNet)
        : 0)
    : 0;

  const nextPoDate =
    typeof payload.poDate === 'string' && payload.poDate.trim()
      ? payload.poDate.trim()
      : existing.poDate;
  const nextPoNumber =
    typeof payload.poNumber === 'string' && payload.poNumber.trim()
      ? payload.poNumber.trim()
      : existing.poNumber;
  const nextRefText =
    typeof payload.refText === 'string' ? payload.refText.trim() : existing.refText;
  const nextPartnerName =
    typeof payload.partnerName === 'string' && payload.partnerName.trim()
      ? payload.partnerName.trim()
      : existing.partnerName;
  const nextPartnerAddress =
    typeof payload.partnerAddress === 'string'
      ? payload.partnerAddress.trim()
      : existing.partnerAddress;
  const nextPartnerAttention =
    typeof payload.partnerAttention === 'string'
      ? payload.partnerAttention.trim()
      : existing.partnerAttention;
  const nextPartnerEmail =
    typeof payload.partnerEmail === 'string'
      ? payload.partnerEmail.trim()
      : existing.partnerEmail;
  const nextPartnerMobile =
    typeof payload.partnerMobile === 'string'
      ? payload.partnerMobile.trim()
      : existing.partnerMobile;
  const nextPartnerDob =
    typeof payload.partnerDob === 'string'
      ? payload.partnerDob.trim()
      : existing.partnerDob;
  const nextPartnerIdCard =
    typeof payload.partnerIdCard === 'string'
      ? payload.partnerIdCard.trim()
      : existing.partnerIdCard;
  const nextPartnerTaxCode =
    typeof payload.partnerTaxCode === 'string'
      ? payload.partnerTaxCode.trim()
      : existing.partnerTaxCode;
  let nextWorkScope =
    typeof payload.workScope === 'string' && payload.workScope.trim()
      ? payload.workScope.trim()
      : existing.workScope;
  const nextContractNumber =
    typeof payload.contractNumber === 'string'
      ? payload.contractNumber.trim()
      : existing.contractNumber;
  const nextBankAccountNumber =
    typeof payload.bankAccountNumber === 'string'
      ? payload.bankAccountNumber.trim()
      : existing.bankAccountNumber;
  const nextBankName =
    typeof payload.bankName === 'string' ? payload.bankName.trim() : existing.bankName;
  const nextBankAccountHolder =
    typeof payload.bankAccountHolder === 'string'
      ? payload.bankAccountHolder.trim()
      : existing.bankAccountHolder;
  const nextStartDate =
    typeof payload.startDate === 'string' && payload.startDate.trim()
      ? payload.startDate.trim()
      : existing.startDate;
  const nextEndDate =
    typeof payload.endDate === 'string' && payload.endDate.trim()
      ? payload.endDate.trim()
      : existing.endDate;
  const nextWarrantyMode = payload.warrantyMode ?? existing.warrantyMode;
  const nextWarrantyRetentionPercent =
    typeof payload.warrantyRetentionPercent === 'number' &&
    Number.isFinite(payload.warrantyRetentionPercent)
      ? Math.max(0, Math.min(30, payload.warrantyRetentionPercent))
      : existing.warrantyRetentionPercent;
  const nextWarrantyMonths =
    typeof payload.warrantyMonths === 'number' &&
    Number.isFinite(payload.warrantyMonths)
      ? Math.max(0, Math.round(payload.warrantyMonths))
      : existing.warrantyMonths;
  const nextTermsNote =
    typeof payload.termsNote === 'string'
      ? payload.termsNote.trim()
      : existing.termsNote;

  let nextPreTax = existing.preTaxAmount;
  let nextVatPercent = existing.vatPercent;
  let nextLaborWorkItems = existing.laborWorkItems;
  let nextLaborTotalNet = existing.laborTotalNet;
  let nextLaborTncnTax = existing.laborTncnTax;
  let nextLaborTotalGross = existing.laborTotalGross;
  let nextHdgktgData: HdgktgContractData | undefined = existing.hdgktgData;

  if (existing.partnerType === 'LABOR') {
    let sourceLaborInputs: LaborWorkItemInput[] = [];
    if (payload.laborWorkItems && payload.laborWorkItems.length > 0) {
      sourceLaborInputs = payload.laborWorkItems;
    } else if (
      typeof payload.laborNetAmount === 'number' &&
      Number.isFinite(payload.laborNetAmount) &&
      payload.laborNetAmount > 0
    ) {
      const targetNet = Math.round(payload.laborNetAmount);
      if (existing.laborWorkItems && existing.laborWorkItems.length === 1) {
        sourceLaborInputs = [
          {
            ...existing.laborWorkItems[0],
            name: nextWorkScope || existing.laborWorkItems[0].name,
            netAmount: targetNet,
          },
        ];
      } else {
        sourceLaborInputs = [
          {
            id: existing.laborWorkItems?.[0]?.id || `labor-item-1`,
            name: nextWorkScope || 'Nhân công thi công',
            quantity: 1,
            unit: 'Gói',
            acceptanceCriteria:
              existing.laborWorkItems?.[0]?.acceptanceCriteria || '',
            netAmount: targetNet,
          },
        ];
      }
    } else if (existing.laborWorkItems && existing.laborWorkItems.length > 0) {
      sourceLaborInputs = existing.laborWorkItems.map((it) => ({
        id: it.id,
        name: it.name,
        quantity: it.quantity,
        unit: it.unit,
        acceptanceCriteria: it.acceptanceCriteria,
        netAmount: it.netAmount,
        deadline: it.deadline,
      }));
    } else {
      const inferredNet =
        typeof existing.laborTotalNet === 'number' && existing.laborTotalNet > 0
          ? existing.laborTotalNet
          : payload.applyUnder5mTncnExemption
          ? Math.round(oldTotalAmount * 0.9)
          : oldTotalAmount;
      sourceLaborInputs = [
        {
          id: 'labor-item-1',
          name: nextWorkScope || 'Nhân công thi công',
          quantity: 1,
          unit: 'Gói',
          netAmount: inferredNet,
        },
      ];
    }

    const computedLabor = calculateLaborNetToGross(sourceLaborInputs);
    if (computedLabor.totalNet <= 0) {
      return {
        ok: false,
        error: 'Giá trị thực trả (Net) của PO Nhân công phải lớn hơn 0 VNĐ.',
      };
    }

    nextLaborWorkItems = computedLabor.items;
    nextLaborTotalNet = computedLabor.totalNet;
    nextLaborTncnTax = computedLabor.tncnTax;
    nextLaborTotalGross = computedLabor.totalGross;
    nextPreTax = computedLabor.totalGross;
    nextVatPercent = 0;

    if (!payload.workScope?.trim() && payload.laborWorkItems && payload.laborWorkItems.length > 0) {
      const derivedScope = buildWorkScopeSummaryFromLaborItems(computedLabor.items);
      if (derivedScope) nextWorkScope = derivedScope;
    }

    const nextTncnRate = getLaborTncnRateForNet(computedLabor.totalNet);
    const updatedBoq = computedLabor.items.map((item, idx) => ({
      id: existing.hdgktgData?.boqItems?.[idx]?.id || item.id,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPriceGross,
      amount: item.grossAmount,
      acceptanceCriteria: item.acceptanceCriteria,
      deadline: item.deadline || existing.endDate,
      inspectionResult: existing.hdgktgData?.boqItems?.[idx]?.inspectionResult,
      conclusion: existing.hdgktgData?.boqItems?.[idx]?.conclusion,
    }));

    nextHdgktgData = {
      ...(existing.hdgktgData ?? { progressMilestones: [], boqItems: updatedBoq }),
      boqItems: updatedBoq,
      liquidationTncnRate: nextTncnRate,
      acceptanceProposedGross: computedLabor.totalGross,
      acceptanceApprovedGross: computedLabor.totalGross,
    };
  } else {
    if (typeof payload.preTaxAmount === 'number' && Number.isFinite(payload.preTaxAmount)) {
      if (payload.preTaxAmount <= 0) {
        return { ok: false, error: 'Giá trị trước thuế phải lớn hơn 0 VNĐ.' };
      }
      nextPreTax = Math.round(payload.preTaxAmount);
    }
    if (typeof payload.vatPercent === 'number' && Number.isFinite(payload.vatPercent)) {
      nextVatPercent = Math.max(0, Math.min(30, payload.vatPercent));
    }
  }

  const newTotalAmount =
    existing.partnerType === 'LABOR'
      ? nextPreTax
      : Math.round(nextPreTax * (1 + nextVatPercent / 100));

  // Điều chỉnh giá trị quyết toán cuối cùng trước khi tính lại đợt thanh toán
  let nextFinalSettlementAmount = existing.finalSettlementAmount;
  if (payload.finalSettlementAmount === null) {
    nextFinalSettlementAmount = undefined;
  } else if (
    typeof payload.finalSettlementAmount === 'number' &&
    Number.isFinite(payload.finalSettlementAmount) &&
    payload.finalSettlementAmount >= 0
  ) {
    nextFinalSettlementAmount = Math.round(payload.finalSettlementAmount);
  } else if (typeof existing.finalSettlementAmount === 'number' && existing.finalSettlementAmount > 0) {
    if (
      existing.finalSettlementAmount === oldTotalAmount ||
      (existing.partnerType === 'LABOR' &&
        oldTncnTax > 0 &&
        (nextLaborTncnTax ?? 0) === 0)
    ) {
      nextFinalSettlementAmount = newTotalAmount;
    }
  }

  const rawNextInstallments: PoPaymentInstallment[] =
    payload.installments && payload.installments.length > 0
      ? existing.installments.map((inst) => {
          const edited = payload.installments!.find((e) => e.id === inst.id);
          if (!edited) return inst;
          const nextIsPaid =
            typeof edited.isPaid === 'boolean' ? edited.isPaid : Boolean(inst.isPaid);
          return {
            ...inst,
            label: edited.label?.trim() || inst.label,
            percent: Number.isFinite(edited.percent) ? edited.percent : inst.percent,
            amount: Math.max(0, Math.round(Number(edited.amount) || 0)),
            dueCondition:
              typeof edited.dueCondition === 'string'
                ? edited.dueCondition.trim()
                : inst.dueCondition,
            isPaid: nextIsPaid,
            paidDate: nextIsPaid
              ? edited.paidDate?.trim() || inst.paidDate || nowIso.slice(0, 10)
              : undefined,
            voucherNumber: nextIsPaid
              ? edited.voucherNumber !== undefined
                ? edited.voucherNumber.trim()
                : inst.voucherNumber
              : undefined,
            paidByName: nextIsPaid ? inst.paidByName || actor.name : undefined,
          };
        })
      : rescaleInstallmentsToTotal(
          existing.installments,
          oldTotalAmount,
          newTotalAmount
        );

  const nextInstallments: PoPaymentInstallment[] =
    !payload.installments && typeof nextFinalSettlementAmount === 'number'
      ? recalculateFinalInstallmentForSettlement(
          rawNextInstallments,
          nextFinalSettlementAmount,
          newTotalAmount
        )
      : rawNextInstallments;

  // Đồng bộ dữ liệu Hợp đồng HĐTC & HĐGKTG (kèm BBNT & BBTL) theo PO mới
  const effectiveSettlementForContract =
    typeof nextFinalSettlementAmount === 'number' && nextFinalSettlementAmount >= 0
      ? nextFinalSettlementAmount
      : newTotalAmount;

  let nextHdtcData = existing.hdtcData;
  if (existing.hdtcData) {
    const syncedBoq =
      existing.hdtcData.boqItems && existing.hdtcData.boqItems.length === 1
        ? [
            {
              ...existing.hdtcData.boqItems[0],
              name:
                existing.hdtcData.boqItems[0].name === existing.workScope
                  ? nextWorkScope
                  : existing.hdtcData.boqItems[0].name,
              unitPrice:
                existing.hdtcData.boqItems[0].amount === oldTotalAmount
                  ? newTotalAmount
                  : existing.hdtcData.boqItems[0].unitPrice,
              amount:
                existing.hdtcData.boqItems[0].amount === oldTotalAmount
                  ? newTotalAmount
                  : existing.hdtcData.boqItems[0].amount,
            },
          ]
        : existing.hdtcData.boqItems;
    nextHdtcData = {
      ...existing.hdtcData,
      contractDate:
        !existing.hdtcData.contractDate || existing.hdtcData.contractDate === existing.poDate
          ? nextPoDate
          : existing.hdtcData.contractDate,
      partyBRepName:
        !existing.hdtcData.partyBRepName ||
        existing.hdtcData.partyBRepName === existing.partnerAttention
          ? nextPartnerAttention || existing.hdtcData.partyBRepName
          : existing.hdtcData.partyBRepName,
      boqItems: syncedBoq,
    };
  }

  if (nextHdgktgData) {
    nextHdgktgData = {
      ...nextHdgktgData,
      contractDate:
        !nextHdgktgData.contractDate || nextHdgktgData.contractDate === existing.poDate
          ? nextPoDate
          : nextHdgktgData.contractDate,
      partyBDob: nextPartnerDob || nextHdgktgData.partyBDob,
      acceptanceDate:
        !nextHdgktgData.acceptanceDate || nextHdgktgData.acceptanceDate === existing.endDate
          ? nextEndDate
          : nextHdgktgData.acceptanceDate,
      liquidationPaymentDeadline:
        !nextHdgktgData.liquidationPaymentDeadline ||
        nextHdgktgData.liquidationPaymentDeadline === existing.endDate
          ? nextEndDate
          : nextHdgktgData.liquidationPaymentDeadline,
      progressMilestones: (nextHdgktgData.progressMilestones ?? []).map((ms) =>
        ms.deadline === existing.endDate ? { ...ms, deadline: nextEndDate } : ms
      ),
      acceptanceProposedGross: effectiveSettlementForContract,
      acceptanceApprovedGross: effectiveSettlementForContract,
    };
  }

  const changedFields: string[] = [];
  const summaryParts: string[] = [];

  if (nextPoDate !== existing.poDate) {
    changedFields.push('poDate');
    summaryParts.push(`Ngày PO: ${existing.poDate} → ${nextPoDate}`);
  }
  if (nextPoNumber !== existing.poNumber) {
    changedFields.push('poNumber');
    summaryParts.push(`Số PO: ${existing.poNumber} → ${nextPoNumber}`);
  }
  if ((nextRefText ?? '') !== (existing.refText ?? '')) {
    changedFields.push('refText');
  }
  if (nextPartnerName !== existing.partnerName) {
    changedFields.push('partnerName');
    summaryParts.push(`Đối tác: ${existing.partnerName} → ${nextPartnerName}`);
  }
  if ((nextPartnerAddress ?? '') !== (existing.partnerAddress ?? '')) {
    changedFields.push('partnerAddress');
  }
  if ((nextPartnerAttention ?? '') !== (existing.partnerAttention ?? '')) {
    changedFields.push('partnerAttention');
  }
  if ((nextPartnerEmail ?? '') !== (existing.partnerEmail ?? '')) {
    changedFields.push('partnerEmail');
  }
  if ((nextPartnerMobile ?? '') !== (existing.partnerMobile ?? '')) {
    changedFields.push('partnerMobile');
  }
  if ((nextPartnerDob ?? '') !== (existing.partnerDob ?? '')) {
    changedFields.push('partnerDob');
  }
  if ((nextPartnerIdCard ?? '') !== (existing.partnerIdCard ?? '')) {
    changedFields.push('partnerIdCard');
  }
  if ((nextPartnerTaxCode ?? '') !== (existing.partnerTaxCode ?? '')) {
    changedFields.push('partnerTaxCode');
  }
  if (nextWorkScope !== existing.workScope) {
    changedFields.push('workScope');
    summaryParts.push(`Phạm vi: ${existing.workScope} → ${nextWorkScope}`);
  }
  if ((nextContractNumber ?? '') !== (existing.contractNumber ?? '')) {
    changedFields.push('contractNumber');
    summaryParts.push(`Số HĐ: ${existing.contractNumber || '—'} → ${nextContractNumber || '—'}`);
  }
  if (nextPreTax !== existing.preTaxAmount) {
    changedFields.push('preTaxAmount');
  }
  if (nextVatPercent !== existing.vatPercent) {
    changedFields.push('vatPercent');
    summaryParts.push(`VAT: ${existing.vatPercent}% → ${nextVatPercent}%`);
  }
  if (existing.partnerType === 'LABOR' && (nextLaborTncnTax ?? 0) !== oldTncnTax) {
    changedFields.push('laborTncnTax');
    summaryParts.push(
      `Thuế TNCN: ${formatVND(oldTncnTax)} → ${formatVND(nextLaborTncnTax ?? 0)}`
    );
  }
  if (
    existing.partnerType === 'LABOR' &&
    (nextLaborTotalNet ?? 0) !== (existing.laborTotalNet ?? 0)
  ) {
    changedFields.push('laborTotalNet');
    changedFields.push('laborWorkItems');
    summaryParts.push(
      `Thực trả Net: ${formatVND(existing.laborTotalNet ?? 0)} → ${formatVND(
        nextLaborTotalNet ?? 0
      )}`
    );
  }
  if (newTotalAmount !== oldTotalAmount) {
    changedFields.push('totalAmount');
    changedFields.push('installments');
    summaryParts.push(
      `Tổng PO: ${formatVND(oldTotalAmount)} → ${formatVND(newTotalAmount)}`
    );
  }
  const paidStatusChanges: string[] = [];
  const installmentsManuallyChanged =
    Boolean(payload.installments) &&
    nextInstallments.some((ni, idx) => {
      const oi = existing.installments[idx];
      if (!oi) return true;
      if (Boolean(ni.isPaid) !== Boolean(oi.isPaid)) {
        paidStatusChanges.push(
          ni.isPaid
            ? `Đánh dấu Đã thanh toán ${ni.label}`
            : `Bỏ đánh dấu thanh toán ${ni.label}`
        );
      }
      return (
        ni.percent !== oi.percent ||
        ni.amount !== oi.amount ||
        Boolean(ni.isPaid) !== Boolean(oi.isPaid) ||
        (ni.paidDate ?? '') !== (oi.paidDate ?? '') ||
        (ni.dueCondition ?? '') !== (oi.dueCondition ?? '')
      );
    });
  if (installmentsManuallyChanged && !changedFields.includes('installments')) {
    changedFields.push('installments');
    if (paidStatusChanges.length > 0) {
      summaryParts.push(paidStatusChanges.join(', '));
    } else {
      summaryParts.push('Điều chỉnh phân bổ / điều kiện các đợt thanh toán');
    }
  }
  if ((nextBankAccountNumber ?? '') !== (existing.bankAccountNumber ?? '')) {
    changedFields.push('bankAccountNumber');
  }
  if ((nextBankName ?? '') !== (existing.bankName ?? '')) {
    changedFields.push('bankName');
  }
  if ((nextBankAccountHolder ?? '') !== (existing.bankAccountHolder ?? '')) {
    changedFields.push('bankAccountHolder');
  }
  if (nextStartDate !== existing.startDate) {
    changedFields.push('startDate');
  }
  if (nextEndDate !== existing.endDate) {
    changedFields.push('endDate');
  }
  if (
    nextWarrantyMode !== existing.warrantyMode ||
    nextWarrantyRetentionPercent !== existing.warrantyRetentionPercent
  ) {
    changedFields.push('warrantyMode');
  }
  if (nextWarrantyMonths !== existing.warrantyMonths) {
    changedFields.push('warrantyMonths');
  }
  if ((nextTermsNote ?? '') !== (existing.termsNote ?? '')) {
    changedFields.push('termsNote');
  }
  if ((nextFinalSettlementAmount ?? null) !== (existing.finalSettlementAmount ?? null)) {
    changedFields.push('finalSettlementAmount');
    summaryParts.push(
      `Quyết toán: ${
        typeof existing.finalSettlementAmount === 'number'
          ? formatVND(existing.finalSettlementAmount)
          : 'Theo HĐ gốc'
      } → ${
        typeof nextFinalSettlementAmount === 'number'
          ? formatVND(nextFinalSettlementAmount)
          : 'Theo HĐ gốc'
      }`
    );
  }

  if (changedFields.length === 0) {
    return {
      ok: false,
      error: 'Không có thay đổi nào so với dữ liệu PO hiện tại.',
    };
  }

  const nextRevision = (existing.revision || 0) + 1;
  const deltaAmount = newTotalAmount - oldTotalAmount;
  const changesSummary = summaryParts.join(' · ') || 'Điều chỉnh thông tin PO';

  const revisionRecord: PoRevisionRecord = {
    id: `po-rev-${Date.now()}-${nextRevision}`,
    revisionNumber: nextRevision,
    editedById: actor.id,
    editedByName: actor.name,
    editedByRole: actor.role,
    editedAt: nowIso,
    reason: cleanReason,
    oldTotalAmount,
    newTotalAmount,
    deltaAmount,
    oldTncnTax: existing.partnerType === 'LABOR' ? oldTncnTax : undefined,
    newTncnTax: existing.partnerType === 'LABOR' ? (nextLaborTncnTax ?? 0) : undefined,
    changedFields,
    changesSummary,
  };

  const perFieldAuditEntries: PoEditAuditLog[] = [];
  const pushFieldLog = (
    fieldKey: string,
    fieldLabel: string,
    oldVal: string,
    newVal: string
  ) => {
    if (oldVal === newVal) return;
    perFieldAuditEntries.push({
      id: `po-adj-log-${Date.now()}-${perFieldAuditEntries.length}-${fieldKey}`,
      target: 'PO',
      fieldKey,
      fieldLabel,
      oldValue: oldVal || '(Trống)',
      newValue: newVal || '(Trống)',
      editedBy: actor.name,
      editedByRole: actor.role,
      editedById: actor.id,
      editedAt: nowIso,
      revisionNo: nextRevision,
    });
  };

  if (nextPartnerName !== existing.partnerName) {
    pushFieldLog('partnerName', 'Tên đối tác / Nhà cung cấp', existing.partnerName, nextPartnerName);
  }
  if (nextWorkScope !== existing.workScope) {
    pushFieldLog('workScope', 'Phạm vi công việc', existing.workScope, nextWorkScope);
  }
  if (nextPreTax !== existing.preTaxAmount) {
    pushFieldLog(
      'preTaxAmount',
      existing.partnerType === 'LABOR' ? 'Tổng giá trị Gross' : 'Giá trị trước thuế',
      formatVND(existing.preTaxAmount),
      formatVND(nextPreTax)
    );
  }
  if (nextVatPercent !== existing.vatPercent) {
    pushFieldLog('vatPercent', 'Thuế suất VAT', `${existing.vatPercent}%`, `${nextVatPercent}%`);
  }
  if (existing.partnerType === 'LABOR' && (nextLaborTncnTax ?? 0) !== oldTncnTax) {
    pushFieldLog(
      'laborTncnTax',
      'Thuế TNCN khấu trừ tại nguồn',
      formatVND(oldTncnTax),
      formatVND(nextLaborTncnTax ?? 0)
    );
  }
  if (
    existing.partnerType === 'LABOR' &&
    (nextLaborTotalNet ?? 0) !== (existing.laborTotalNet ?? 0)
  ) {
    pushFieldLog(
      'laborTotalNet',
      'Tổng tiền thực trả cho thợ (Net)',
      formatVND(existing.laborTotalNet ?? 0),
      formatVND(nextLaborTotalNet ?? 0)
    );
    pushFieldLog(
      'laborWorkItems',
      'Chi tiết hạng mục nhân công (Net/Gross)',
      formatVND(existing.laborTotalNet ?? 0),
      formatVND(nextLaborTotalNet ?? 0)
    );
  }
  if (newTotalAmount !== oldTotalAmount) {
    pushFieldLog(
      'totalAmount',
      'Tổng giá trị Hợp đồng / PO',
      formatVND(oldTotalAmount),
      formatVND(newTotalAmount)
    );
    pushFieldLog(
      'installments',
      'Giá trị phân bổ các đợt thanh toán',
      formatVND(oldTotalAmount),
      formatVND(newTotalAmount)
    );
  }
  if (perFieldAuditEntries.length === 0) {
    perFieldAuditEntries.push({
      id: `po-adj-log-${Date.now()}`,
      target: 'PO',
      fieldKey: changedFields[0] || 'totalAmount',
      fieldLabel: `Điều chỉnh PO (${cleanReason})`,
      oldValue: formatVND(oldTotalAmount),
      newValue: formatVND(newTotalAmount),
      editedBy: actor.name,
      editedByRole: actor.role,
      editedById: actor.id,
      editedAt: nowIso,
      revisionNo: nextRevision,
    });
  }

  if (nextPoDate !== existing.poDate) {
    pushFieldLog('poDate', 'Ngày lập PO', existing.poDate, nextPoDate);
  }
  if (nextPoNumber !== existing.poNumber) {
    pushFieldLog('poNumber', 'Số PO', existing.poNumber, nextPoNumber);
  }
  if ((nextPartnerAddress ?? '') !== (existing.partnerAddress ?? '')) {
    pushFieldLog('partnerAddress', 'Địa chỉ đối tác', existing.partnerAddress || '', nextPartnerAddress || '');
  }
  if ((nextPartnerMobile ?? '') !== (existing.partnerMobile ?? '')) {
    pushFieldLog('partnerMobile', 'Số điện thoại', existing.partnerMobile || '', nextPartnerMobile || '');
  }
  if ((nextPartnerIdCard ?? '') !== (existing.partnerIdCard ?? '')) {
    pushFieldLog('partnerIdCard', 'CCCD / MST cá nhân', existing.partnerIdCard || '', nextPartnerIdCard || '');
  }
  if ((nextPartnerTaxCode ?? '') !== (existing.partnerTaxCode ?? '')) {
    pushFieldLog('partnerTaxCode', 'Mã số thuế', existing.partnerTaxCode || '', nextPartnerTaxCode || '');
  }
  if ((nextContractNumber ?? '') !== (existing.contractNumber ?? '')) {
    pushFieldLog('contractNumber', 'Số Hợp đồng', existing.contractNumber || '', nextContractNumber || '');
  }
  if ((nextBankAccountNumber ?? '') !== (existing.bankAccountNumber ?? '')) {
    pushFieldLog('bankAccountNumber', 'Số tài khoản', existing.bankAccountNumber || '', nextBankAccountNumber || '');
  }
  if ((nextBankName ?? '') !== (existing.bankName ?? '')) {
    pushFieldLog('bankName', 'Ngân hàng', existing.bankName || '', nextBankName || '');
  }
  if ((nextBankAccountHolder ?? '') !== (existing.bankAccountHolder ?? '')) {
    pushFieldLog('bankAccountHolder', 'Tên tài khoản', existing.bankAccountHolder || '', nextBankAccountHolder || '');
  }
  if (nextStartDate !== existing.startDate) {
    pushFieldLog('startDate', 'Ngày bắt đầu', existing.startDate, nextStartDate);
  }
  if (nextEndDate !== existing.endDate) {
    pushFieldLog('endDate', 'Ngày kết thúc', existing.endDate, nextEndDate);
  }
  if (nextWarrantyMonths !== existing.warrantyMonths) {
    pushFieldLog('warrantyMonths', 'Thời hạn bảo hành', `${existing.warrantyMonths} tháng`, `${nextWarrantyMonths} tháng`);
  }

  if ((nextFinalSettlementAmount ?? null) !== (existing.finalSettlementAmount ?? null)) {
    pushFieldLog(
      'finalSettlementAmount',
      'Giá trị quyết toán cuối cùng',
      typeof existing.finalSettlementAmount === 'number'
        ? formatVND(existing.finalSettlementAmount)
        : formatVND(oldTotalAmount),
      typeof nextFinalSettlementAmount === 'number'
        ? formatVND(nextFinalSettlementAmount)
        : formatVND(newTotalAmount)
    );
  }

  const mergedHighlightFields = Array.from(
    new Set([...(existing.postCompletionEditedFields ?? []), ...changedFields])
  );

  const updatedPo: PurchaseOrder = {
    ...existing,
    revision: nextRevision,
    poDate: nextPoDate,
    poNumber: nextPoNumber,
    refText: nextRefText,
    partnerName: nextPartnerName,
    partnerAddress: nextPartnerAddress,
    partnerAttention: nextPartnerAttention,
    partnerEmail: nextPartnerEmail,
    partnerMobile: nextPartnerMobile,
    partnerDob: nextPartnerDob,
    partnerIdCard: nextPartnerIdCard,
    partnerTaxCode: nextPartnerTaxCode,
    workScope: nextWorkScope,
    contractNumber: nextContractNumber,
    preTaxAmount: nextPreTax,
    vatPercent: nextVatPercent,
    laborWorkItems: nextLaborWorkItems,
    laborTotalNet: nextLaborTotalNet,
    laborTncnTax: nextLaborTncnTax,
    laborTotalGross: nextLaborTotalGross,
    installments: nextInstallments,
    paymentStages: nextInstallments,
    finalSettlementAmount: nextFinalSettlementAmount,
    bankAccountNumber: nextBankAccountNumber,
    bankName: nextBankName,
    bankAccountHolder: nextBankAccountHolder,
    startDate: nextStartDate,
    endDate: nextEndDate,
    warrantyMode: nextWarrantyMode,
    warrantyRetentionPercent: nextWarrantyRetentionPercent,
    warrantyMonths: nextWarrantyMonths,
    termsNote: nextTermsNote,
    hdtcData: nextHdtcData,
    hdgktgData: nextHdgktgData,
    // Xóa bản HTML sửa tay cũ của Hợp đồng khi PO thay đổi để HĐTC/HĐGKTG/BBNT/BBTL đồng bộ 100% tức thì
    contractInlineHtml: undefined,
    contractInlineEditedBy: undefined,
    contractInlineEditedAt: undefined,
    // Giữ nguyên chữ ký Purchasing, PM & Giám đốc (APPROVED) khi điều chỉnh lưu vết để không khóa ngược Tab ĐNTT
    requesterSignature: existing.requesterSignature,
    pmApproval: existing.pmApproval,
    directorApproval: existing.directorApproval,
    postCompletionEditedFields: mergedHighlightFields,
    lastAdjustedFields: changedFields,
    poRevisions: [revisionRecord, ...(existing.poRevisions ?? [])],
    editHistory: [...perFieldAuditEntries, ...(existing.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === poId ? updatedPo : p
  );

  // Đồng bộ 100% tất cả Phiếu ĐNTT liên kết (Số HĐ, Ngày, Tài khoản NH, Giá trị HĐ, Trạng thái Đã thanh toán & Đợt quyết toán)
  const basis = getPoBasisInfo(updatedPo);
  const updatedFin = computePoFinancials(updatedPo);

  // Bước 1: Đồng bộ trước trạng thái PAID / chưa PAID của từng phiếu ĐNTT theo tick "☑ Đã thanh toán" trên PO
  // để computePoLivePaymentProgress tính chính xác 100% số đã chi & còn lại phải thanh toán
  const preSyncedPaymentRequests: PaymentRequest[] = (project.paymentRequests ?? []).map(
    (req) => {
      if (req.poId !== poId) return req;
      const inst = updatedPo.installments.find(
        (i) => i.id === req.installmentId || i.linkedPaymentRequestId === req.id
      );
      if (!inst) return req;
      const wasExplicitlyEdited = Boolean(
        payload.installments?.some((e) => e.id === inst.id && typeof e.isPaid === 'boolean')
      );
      if (!wasExplicitlyEdited) return req;

      if (inst.isPaid && req.status !== 'PAID') {
        return {
          ...req,
          status: 'PAID' as const,
          paidDate: inst.paidDate || nowIso.slice(0, 10),
          paidById: actor.id,
          paidByName: actor.name,
          paidAt: nowIso,
          voucherNumber: inst.voucherNumber ?? req.voucherNumber,
        };
      }
      if (!inst.isPaid && req.status === 'PAID') {
        const revertedStatus = req.directorApproval
          ? ('APPROVED_WAITING_PAYMENT' as const)
          : req.accountantApproval
          ? ('COMPLETED' as const)
          : ('DRAFT' as const);
        return {
          ...req,
          status: revertedStatus,
          paidDate: undefined,
          paidById: undefined,
          paidByName: undefined,
          paidAt: undefined,
        };
      }
      return req;
    }
  );

  const updatedLiveProgress = computePoLivePaymentProgress(
    updatedPo,
    preSyncedPaymentRequests,
    nextPos
  );
  const nextPaymentRequests: PaymentRequest[] = preSyncedPaymentRequests.map(
    (req) => {
      if (req.poId !== poId) return req;
      const instIdx = updatedPo.installments.findIndex(
        (i) => i.id === req.installmentId || i.linkedPaymentRequestId === req.id
      );
      const inst = instIdx >= 0 ? updatedPo.installments[instIdx] : undefined;
      const instLive = instIdx >= 0 ? updatedLiveProgress.installments[instIdx] : undefined;
      const instFin = instIdx >= 0 ? updatedFin.installments[instIdx] : undefined;
      const instGross =
        instLive?.displayAmount ??
        instFin?.computedAmount ??
        inst?.amount ??
        (oldTotalAmount > 0
          ? Math.round(((req.laborGrossAmount || req.actualPaymentAmount) * newTotalAmount) / oldTotalAmount)
          : newTotalAmount);
      const originalReq = (project.paymentRequests ?? []).find((r) => r.id === req.id);
      const justMarkedPaidFromPo = originalReq?.status !== 'PAID' && req.status === 'PAID';

      const commonSyncedFields = {
        poNumberDisplay: basis.poDisplay,
        basisType: basis.basisType,
        contractNumber: basis.contractNumber,
        contractDate: basis.contractDate,
        partnerName: updatedPo.partnerName,
        projectTitleHeader: `${updatedPo.workScope} - ${project.name}`,
        contractTotalAmount: updatedFin.totalAmount,
        installmentLabel: inst?.label ?? req.installmentLabel,
        installmentPercent:
          inst && Number.isFinite(inst.percent)
            ? Math.min(100, Math.max(0, inst.percent))
            : req.installmentPercent,
        bankAccountNumber: updatedPo.bankAccountNumber || req.bankAccountNumber,
        bankName: updatedPo.bankName || req.bankName,
        beneficiaryName:
          updatedPo.bankAccountHolder || updatedPo.partnerName || req.beneficiaryName,
        ...(req.status !== 'PAID'
          ? {
              dnttInlineHtml: undefined,
              dnttInlineEditedBy: undefined,
              dnttInlineEditedAt: undefined,
            }
          : {}),
        updatedAt: nowIso,
      };

      if (updatedPo.partnerType === 'LABOR') {
        const laborBreakdown = computeLaborInstallmentPaymentBreakdown(
          updatedPo,
          instGross,
          updatedFin.totalAmount
        );
        const nextNet = laborBreakdown ? laborBreakdown.laborNetAmount : instGross;
        const nextTncn = laborBreakdown ? laborBreakdown.laborTncnTaxAmount : 0;
        const nextGross = laborBreakdown ? laborBreakdown.laborGrossAmount : instGross;
        return {
          ...req,
          ...commonSyncedFields,
          requestedAmount: nextNet,
          actualPaymentAmount:
            req.status === 'PAID' &&
            !justMarkedPaidFromPo &&
            req.actualPaymentAmount > 0 &&
            oldTncnTax === (nextLaborTncnTax ?? 0) &&
            oldTotalAmount === newTotalAmount
              ? req.actualPaymentAmount
              : nextNet,
          isLaborTncnContract: true,
          laborGrossAmount: nextGross,
          laborTncnTaxAmount: nextTncn,
          laborNetAmount: nextNet,
          laborWorkItems: updatedPo.laborWorkItems,
        };
      }

      return {
        ...req,
        ...commonSyncedFields,
        requestedAmount: req.status === 'PAID' && !justMarkedPaidFromPo ? req.requestedAmount : instGross,
        actualPaymentAmount:
          req.status === 'PAID' && !justMarkedPaidFromPo
            ? req.actualPaymentAmount === oldTotalAmount && oldTotalAmount !== newTotalAmount
              ? instGross
              : req.actualPaymentAmount
            : instGross,
      };
    }
  );

  // Đồng bộ sang Bảng Chi phí & Công nợ KT-02 — tự động cập nhật cam kết, quyết toán & thực chi
  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    nextPaymentRequests,
    nextPos
  );

  const kt02EditLog: Kt02EditHistoryItem = {
    id: `kt02-adj-${Date.now()}`,
    fieldLabel: `Điều chỉnh PO ${basis.poDisplay} (${cleanReason})`,
    oldValue: formatVND(oldTotalAmount),
    newValue: formatVND(newTotalAmount),
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const nextKt02Entries: Kt02Entry[] = kt02Sync.entries.map((entry) => {
    const isMatch =
      entry.id === kt02Sync.entryId ||
      entry.purchaseOrderId === poId ||
      (updatedPo.linkedKt02EntryId && entry.id === updatedPo.linkedKt02EntryId);
    if (!isMatch) return entry;

    // Nếu KT-02 từng có tncnPercent > 0 cho PO nhân công, reset về 0 để không nhân đôi thuế
    const nextEntryTncnPercent =
      updatedPo.partnerType === 'LABOR' ? 0 : entry.tncnPercent;

    // Điều chỉnh mọi đợt chi manual cũ đang ghi theo giá trị Gross cũ có thuế TNCN thừa
    const cleanedInstallments = entry.installments.map((inst) => {
      if (inst.id.startsWith('kt02-po-')) return inst;
      if (inst.amount === oldTotalAmount || (oldTotalAmount > newTotalAmount && inst.amount > newTotalAmount)) {
        return {
          ...inst,
          amount: newTotalAmount,
          note: inst.note
            ? `${inst.note} · Điều chỉnh theo ${basis.poDisplay}`
            : `Điều chỉnh theo ${basis.poDisplay}`,
        };
      }
      return inst;
    });

    const nextIsSettled = updatedFin.hasFinalSettlement
      ? true
      : payload.finalSettlementAmount === null
      ? false
      : entry.isSettled;
    const nextSettledAmount = updatedFin.hasFinalSettlement
      ? updatedFin.finalSettlementAmount!
      : payload.finalSettlementAmount === null
      ? 0
      : entry.isSettled &&
        (entry.settledAmount === oldTotalAmount ||
          (oldTotalAmount > newTotalAmount && entry.settledAmount > newTotalAmount))
      ? newTotalAmount
      : entry.settledAmount;

    return {
      ...entry,
      vendorName: updatedPo.partnerName,
      workScope: updatedPo.workScope,
      preTaxAmount: updatedFin.preTaxAmount,
      vatPercent: updatedFin.vatPercent,
      tncnPercent: nextEntryTncnPercent,
      hasWarrantyRetention: updatedPo.warrantyMode === 'RETENTION',
      warrantyPercent:
        updatedPo.warrantyMode === 'RETENTION' ? updatedPo.warrantyRetentionPercent : 0,
      installments: cleanedInstallments,
      isSettled: nextIsSettled,
      settledAmount: nextSettledAmount,
      editHistory: [kt02EditLog, ...(entry.editHistory ?? [])],
      updatedAt: nowIso,
    };
  });

  const nextProject: Project = {
    ...project,
    purchaseOrders: nextPos,
    paymentRequests: nextPaymentRequests,
    kt02Entries: nextKt02Entries,
  };

  const deltaLabel =
    deltaAmount === 0
      ? 'không đổi tổng giá trị'
      : deltaAmount < 0
      ? `giảm ${formatVND(Math.abs(deltaAmount))}`
      : `tăng ${formatVND(deltaAmount)}`;

  return {
    ok: true,
    project: nextProject,
    updatedPo,
    revisionRecord,
    notificationMessage: `${actor.name} đã điều chỉnh PO ${basis.poDisplay} (${updatedPo.partnerName}) tại dự án ${project.name}: ${formatVND(oldTotalAmount)} → ${formatVND(newTotalAmount)} (${deltaLabel}) — Lý do: ${cleanReason}.`,
  };
}
