import type {
  DocumentSignatureStamp,
  PaymentRequest,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { getRoleLabel } from './formatters';
import {
  canConfirmPaymentRequestPaid,
  isAccountantPoDelegated,
} from './permissions';

export type PoApprovalTier = 'REQUESTER' | 'PM' | 'DIRECTOR';
export type DnttApprovalTier = 'REQUESTER' | 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR';

function isAssignedPmOrDirector(user: UserAccount, project: Project): boolean {
  if (user.role === 'PROJECT_DIRECTOR') {
    return (
      !project.directorId ||
      project.directorId === user.id ||
      (project.teamMemberIds ?? []).includes(user.id)
    );
  }
  if (user.role === 'PM') {
    return (
      project.leadPmId === user.id ||
      (project.teamMemberIds ?? []).includes(user.id) ||
      !project.leadPmId
    );
  }
  return false;
}

/** PM phụ trách dự án (`project.leadPmId`) hoặc GĐDA (`PROJECT_DIRECTOR`) duyệt PO */
export function canApprovePoAsPm(user: UserAccount, project: Project): boolean {
  return isAssignedPmOrDirector(user, project);
}

/**
 * Quyền bấm nút `✓ Chốt & Gửi duyệt` (trên PO và ĐNTT) hoặc `Hoàn tất & Gửi Kế toán`:
 * CHỈ DÀNH CHO `PURCHASING` hoặc `ACCOUNTANT` khi được ủy quyền lập PO (`isAccountantPoDelegated`).
 * BẮT BUỘC trả về `false` cho Giám đốc (`SUPER_ADMIN`), `PM`, `SITE_SUPERVISOR`, `PROJECT_DIRECTOR`,
 * và Kế toán không được ủy quyền.
 */
export function canSubmitDocumentForApproval(
  user: Pick<UserAccount, 'role'> | null | undefined,
  project?: Project | null,
  users?: UserAccount[]
): boolean {
  if (!user) return false;
  if (user.role === 'PURCHASING') return true;
  if (
    user.role === 'ACCOUNTANT' &&
    project &&
    isAccountantPoDelegated(project, users)
  ) {
    return true;
  }
  return false;
}

/** Kế toán (`ACCOUNTANT`) duyệt cột PHÒNG KẾ TOÁN trên Phiếu ĐNTT */
export function canApproveDnttAsAccountant(user: UserAccount): boolean {
  return user.role === 'ACCOUNTANT';
}

/** PM / GĐDA duyệt cột PHÒNG KỸ THUẬT trên Phiếu ĐNTT */
export function canApproveDnttAsTechnical(user: UserAccount, project: Project): boolean {
  return isAssignedPmOrDirector(user, project);
}

/** Chỉ duy nhất Giám đốc (`SUPER_ADMIN`) phê duyệt cuối cùng & đóng dấu đỏ APPROVED */
export function canApproveAsDirector(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN';
}

/**
 * Kiểm tra PO đã được người lập (`PURCHASING` hoặc `ACCOUNTANT` kiêm nhiệm) bấm `✓ Chốt & Gửi duyệt` chưa.
 * BẮT BUỘC trả về `false` nếu PO đang ở trạng thái Bản nháp (`status === 'DRAFT'`).
 */
export function isPoSubmittedForApproval(
  po: Pick<PurchaseOrder, 'status' | 'requesterSignature'> | null | undefined
): boolean {
  if (!po) return false;
  if (po.status === 'DRAFT') return false;
  return po.status === 'COMPLETED' || Boolean(po.requesterSignature);
}

/**
 * Điều kiện hiển thị & thực thi nút `✓ Giám đốc Phê duyệt (APPROVED)` trên PO:
 * - Khóa hoàn toàn khi PO chưa lưu (`isUnsavedDraft`) hoặc còn là Bản nháp (`status === 'DRAFT'` / chưa chốt gửi duyệt).
 * - Chỉ mở cho Giám đốc (`SUPER_ADMIN`) sau khi người lập đã bấm `✓ Chốt & Gửi duyệt`, và PO chưa APPROVED / chưa thanh toán đủ.
 */
export function canDirectorApprovePoNow(
  po:
    | Pick<PurchaseOrder, 'status' | 'requesterSignature' | 'directorApproval' | 'installments'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !po || !user) return false;
  if (!canApproveAsDirector(user)) return false;
  if (!isPoSubmittedForApproval(po)) return false;
  if (po.directorApproval) return false;
  const isFullyPaid =
    Array.isArray(po.installments) &&
    po.installments.length > 0 &&
    po.installments.every((inst) => inst.isPaid);
  if (isFullyPaid) return false;
  return true;
}

/**
 * Kiểm tra Phiếu ĐNTT đã được người lập bấm `✓ Chốt & Gửi duyệt` chưa.
 * BẮT BUỘC trả về `false` nếu ĐNTT đang ở trạng thái Bản nháp (`status === 'DRAFT'`).
 */
export function isDnttSubmittedForApproval(
  req: Pick<PaymentRequest, 'status' | 'requesterSignature'> | null | undefined
): boolean {
  if (!req) return false;
  if (req.status === 'DRAFT') return false;
  return (
    req.status === 'COMPLETED' ||
    req.status === 'APPROVED_WAITING_PAYMENT' ||
    req.status === 'PAID'
  );
}

/**
 * Điều kiện hiển thị & thực thi nút `✓ Giám đốc Phê duyệt (APPROVED)` trên Phiếu ĐNTT:
 * - Khóa hoàn toàn khi ĐNTT chưa lưu (`isUnsavedDraft`) hoặc còn là Bản nháp (`status === 'DRAFT'`).
 * - Chỉ mở cho Giám đốc (`SUPER_ADMIN`) sau khi người lập đã bấm `✓ Chốt & Gửi duyệt` (`status === 'COMPLETED'`),
 *   trước khi Giám đốc APPROVED và trước khi ĐÃ THANH TOÁN.
 */
export function canDirectorApproveDnttNow(
  req:
    | Pick<PaymentRequest, 'status' | 'requesterSignature' | 'directorApproval'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (!canApproveAsDirector(user)) return false;
  if (!isDnttSubmittedForApproval(req)) return false;
  if (req.status === 'PAID' || req.status === 'APPROVED_WAITING_PAYMENT') return false;
  if (req.directorApproval) return false;
  return req.status === 'COMPLETED';
}

/**
 * Điều kiện hiển thị & thực thi nút `✓ Xác nhận Đã Thanh Toán` trên Phiếu ĐNTT:
 * - Khóa hoàn toàn khi ĐNTT chưa lưu (`isUnsavedDraft`), còn là Bản nháp (`status === 'DRAFT'`),
 *   hoặc đang chờ Giám đốc duyệt (`status === 'COMPLETED'` chưa có `directorApproval`).
 * - Chỉ mở sau khi Giám đốc đã phê duyệt (`status === 'APPROVED_WAITING_PAYMENT'` / đã có `directorApproval`)
 *   và chưa thanh toán (`status !== 'PAID'`).
 */
export function canAccountantConfirmDnttPaidNow(
  req:
    | Pick<PaymentRequest, 'status' | 'requesterSignature' | 'directorApproval'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  project: Project | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user || !project) return false;
  if (!canConfirmPaymentRequestPaid(user, project)) return false;
  if (!isDnttSubmittedForApproval(req)) return false;
  if (req.status === 'PAID') return false;
  return req.status === 'APPROVED_WAITING_PAYMENT' || Boolean(req.directorApproval);
}

/** Quyền tải / cập nhật mẫu chữ ký điện tử của 1 nhân sự */
export function canEditUserSignature(viewer: UserAccount, targetUserId: string): boolean {
  return viewer.role === 'SUPER_ADMIN' || viewer.id === targetUserId;
}

export function buildSignatureStamp(
  actor: UserAccount,
  nowIso = new Date().toISOString()
): DocumentSignatureStamp {
  return {
    userId: actor.id,
    userName: actor.name,
    roleLabel: getRoleLabel(actor.role),
    signatureUrl: actor.signatureUrl || undefined,
    signedAt: nowIso,
  };
}

/**
 * Lấy URL ảnh chữ ký để hiển thị trên PO / ĐNTT:
 * Ưu tiên ảnh chữ ký mới nhất trong hồ sơ nhân sự (nếu khớp userId),
 * fallback về snapshot `stamp.signatureUrl` đã lưu tại thời điểm ký.
 */
export function resolveSignatureImageUrl(
  stamp: DocumentSignatureStamp | undefined,
  users?: UserAccount[]
): string | undefined {
  if (!stamp) return undefined;
  if (users && stamp.userId) {
    const matched = users.find((u) => u.id === stamp.userId);
    if (matched?.signatureUrl) return matched.signatureUrl;
  }
  return stamp.signatureUrl || undefined;
}

/**
 * Tự động lấy thông tin phê duyệt & chữ ký PM từ bước khởi tạo đề xuất đầu vào
 * (KHÔNG yêu cầu PM phải bấm duyệt lại ở bước PO và ĐNTT).
 * Thứ tự ưu tiên:
 *   1. `po.pmApproval` đã lưu sẵn
 *   2. Đề xuất công trường (`FieldPoProposal`) liên kết đã có `pmApproved` / `pmReviewedById`
 *   3. Người gửi đề xuất `DRAFT_FROM_PROPOSAL` nếu là PM / GĐDA
 *   4. PM phụ trách dự án (`project.leadPmId`) hoặc GĐDA (`project.directorId`)
 */
export function resolveAutoPmApprovalStamp(
  project: Project,
  po: PurchaseOrder | undefined,
  users: UserAccount[] = [],
  fallbackNowIso = new Date().toISOString()
): DocumentSignatureStamp | undefined {
  if (po?.pmApproval) {
    const liveSig = resolveSignatureImageUrl(po.pmApproval, users);
    return liveSig && liveSig !== po.pmApproval.signatureUrl
      ? { ...po.pmApproval, signatureUrl: liveSig }
      : po.pmApproval;
  }

  // 2. Check linked FieldPoProposal
  const linkedProposal = po
    ? (project.fieldPoProposals ?? []).find(
        (fp) =>
          (po.linkedFieldProposalId && fp.id === po.linkedFieldProposalId) ||
          fp.linkedPoId === po.id
      )
    : undefined;
  if (linkedProposal && (linkedProposal.pmApproved || linkedProposal.pmReviewedById)) {
    const matchedPm = linkedProposal.pmReviewedById
      ? users.find((u) => u.id === linkedProposal.pmReviewedById)
      : undefined;
    return {
      userId: linkedProposal.pmReviewedById || matchedPm?.id || '',
      userName: linkedProposal.pmReviewedByName || matchedPm?.name || 'PM Dự án',
      roleLabel: matchedPm ? getRoleLabel(matchedPm.role) : 'Quản lý dự án (PM)',
      signatureUrl: matchedPm?.signatureUrl || linkedProposal.pmSignatureUrl || undefined,
      signedAt: linkedProposal.pmReviewedAt || linkedProposal.createdAt || fallbackNowIso,
    };
  }

  // 3. Check Smart PO Proposal submitted directly by PM / GĐDA
  if (po?.proposalOrigin === 'DRAFT_FROM_PROPOSAL' && po.proposalSubmittedById) {
    const submitter = users.find((u) => u.id === po.proposalSubmittedById);
    if (submitter && (submitter.role === 'PM' || submitter.role === 'PROJECT_DIRECTOR')) {
      return buildSignatureStamp(submitter, po.proposalSubmittedAt || po.createdAt || fallbackNowIso);
    }
  }

  // 4. Default to project's assigned Lead PM (or GĐDA if no PM assigned)
  const leadPm =
    (project.leadPmId ? users.find((u) => u.id === project.leadPmId) : undefined) ||
    (project.directorId ? users.find((u) => u.id === project.directorId) : undefined);
  if (leadPm) {
    return buildSignatureStamp(leadPm, po?.createdAt || fallbackNowIso);
  }

  return undefined;
}

/**
 * Áp dụng chữ ký phê duyệt 1 cấp lên Đơn đặt hàng (PO).
 * Khi Người lập (Purchasing) chốt gửi duyệt, tự động chèn luôn `pmApproval` từ bước khởi tạo.
 * KHÔNG động chạm tới Hợp đồng (HĐTC / HĐGKTG).
 */
export function applyPoTierApproval(
  po: PurchaseOrder,
  tier: PoApprovalTier,
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  autoPmStamp?: DocumentSignatureStamp
): PurchaseOrder {
  const stamp = buildSignatureStamp(actor, nowIso);
  if (tier === 'REQUESTER') {
    return {
      ...po,
      requesterSignature: stamp,
      pmApproval: po.pmApproval ?? autoPmStamp,
      updatedAt: nowIso,
    };
  }
  if (tier === 'PM') {
    return {
      ...po,
      status: po.status === 'DRAFT' ? 'COMPLETED' : po.status,
      completedAt: po.completedAt || nowIso,
      pmApproval: stamp,
      updatedAt: nowIso,
    };
  }
  return {
    ...po,
    status: 'COMPLETED',
    completedAt: po.completedAt || nowIso,
    directorApproval: stamp,
    updatedAt: nowIso,
  };
}

/**
 * Áp dụng chữ ký phê duyệt 1 cấp lên Phiếu Đề nghị Thanh toán (ĐNTT) theo quy trình 3 bước:
 * - Bước 1 (`REQUESTER`): Purchasing bấm `✓ Chốt & Gửi duyệt` → lưu chữ ký Người đề nghị.
 * - Bước 2 (`DIRECTOR`): Giám đốc bấm `✓ Giám đốc Phê duyệt (APPROVED)` → đóng dấu đỏ APPROVED & chuyển sang `APPROVED_WAITING_PAYMENT` chờ Kế toán đi tiền.
 * - Bước 3 (`ACCOUNTANT`): Kế toán bấm `✓ Xác nhận Đã Thanh Toán` → tự động chèn chữ ký Kế toán vào cột PHÒNG KẾ TOÁN đồng thời đóng dấu đỏ ĐÃ THANH TOÁN.
 */
export function applyDnttTierApproval(
  req: PaymentRequest,
  tier: DnttApprovalTier,
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  _autoPmStamp?: DocumentSignatureStamp
): PaymentRequest {
  const stamp = buildSignatureStamp(actor, nowIso);
  if (tier === 'REQUESTER') {
    return {
      ...req,
      requesterSignature: stamp,
      updatedAt: nowIso,
    };
  }
  if (tier === 'ACCOUNTANT') {
    return {
      ...req,
      status: req.status === 'DRAFT' ? 'COMPLETED' : req.status,
      completedAt: req.completedAt || nowIso,
      accountantApproval: stamp,
      accountantApprovedForPrint: true,
      accountantApprovedAt: nowIso,
      accountantApprovedByName: actor.name,
      returnedReason: undefined,
      returnedByName: undefined,
      returnedAt: undefined,
      updatedAt: nowIso,
    };
  }
  if (tier === 'TECHNICAL') {
    return {
      ...req,
      status: req.status === 'DRAFT' ? 'COMPLETED' : req.status,
      completedAt: req.completedAt || nowIso,
      technicalApproval: stamp,
      updatedAt: nowIso,
    };
  }
  return {
    ...req,
    status: req.status === 'PAID' ? 'PAID' : 'APPROVED_WAITING_PAYMENT',
    completedAt: req.completedAt || nowIso,
    directorApproval: stamp,
    accountantApprovedForPrint: true,
    updatedAt: nowIso,
  };
}

function normalizeMatchName(name?: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export interface DnttFooterSignaturesResult {
  requesterSigUrl?: string;
  requesterName: string;
  acctSigUrl?: string;
  acctName: string;
  dirSigUrl?: string;
  dirName: string;
  showDirectorApprovedStamp: boolean;
  directorApprovedDate?: string;
}

/**
 * Tự động đồng bộ & phân giải đầy đủ chữ ký 3 cột (NGƯỜI ĐỀ NGHỊ | PHÒNG KẾ TOÁN | GIÁM ĐỐC)
 * cho cả phiếu ĐNTT mới lẫn các phiếu ĐÃ THANH TOÁN cũ trên Supabase chưa kịp lưu snapshot chữ ký.
 */
export function resolveDnttFooterSignatures(
  paymentRequest: PaymentRequest,
  users: UserAccount[] = []
): DnttFooterSignaturesResult {
  const isPaid = paymentRequest.status === 'PAID';
  const isSubmitted = isDnttSubmittedForApproval(paymentRequest);

  // 1. NGƯỜI ĐỀ NGHỊ (Purchasing / Người lập ĐNTT)
  const matchedRequester =
    (paymentRequest.requesterSignature?.userId
      ? users.find((u) => u.id === paymentRequest.requesterSignature!.userId)
      : undefined) ||
    (paymentRequest.completedById
      ? users.find((u) => u.id === paymentRequest.completedById)
      : undefined) ||
    (paymentRequest.createdById
      ? users.find((u) => u.id === paymentRequest.createdById)
      : undefined) ||
    (isSubmitted
      ? users.find((u) => u.role === 'PURCHASING' && u.status === 'ACTIVE') ||
        users.find((u) => u.role === 'PURCHASING')
      : undefined);

  const requesterSigUrl =
    resolveSignatureImageUrl(paymentRequest.requesterSignature, users) ||
    (isSubmitted ? matchedRequester?.signatureUrl : undefined);
  const requesterName =
    paymentRequest.requesterSignature?.userName ||
    paymentRequest.completedByName ||
    paymentRequest.createdByName ||
    matchedRequester?.name ||
    '';

  // 2. PHÒNG KẾ TOÁN (Tự động lấy từ snapshot hoặc đồng bộ từ người xác nhận chi / Kế toán ACTIVE khi đã PAID)
  const targetAcctName = normalizeMatchName(
    paymentRequest.accountantApproval?.userName ||
      paymentRequest.paidByName ||
      paymentRequest.accountantApprovedByName
  );
  const matchedAcct =
    (paymentRequest.accountantApproval?.userId
      ? users.find((u) => u.id === paymentRequest.accountantApproval!.userId)
      : undefined) ||
    (paymentRequest.paidById
      ? users.find((u) => u.id === paymentRequest.paidById)
      : undefined) ||
    (targetAcctName
      ? users.find((u) => normalizeMatchName(u.name) === targetAcctName)
      : undefined) ||
    (isPaid
      ? users.find((u) => u.role === 'ACCOUNTANT' && u.status === 'ACTIVE') ||
        users.find((u) => u.role === 'ACCOUNTANT')
      : undefined);

  const acctSigUrl =
    resolveSignatureImageUrl(paymentRequest.accountantApproval, users) ||
    (isPaid ? matchedAcct?.signatureUrl : undefined);
  const acctName =
    paymentRequest.accountantApproval?.userName ||
    paymentRequest.accountantApprovedByName ||
    paymentRequest.paidByName ||
    (isPaid ? matchedAcct?.name : '') ||
    '';

  // 3. GIÁM ĐỐC (Tự động lấy từ snapshot directorApproval hoặc hồ sơ SUPER_ADMIN khi đã PAID)
  const matchedDirector =
    (paymentRequest.directorApproval?.userId
      ? users.find((u) => u.id === paymentRequest.directorApproval!.userId)
      : undefined) ||
    users.find((u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'SUPER_ADMIN');

  const dirSigUrl =
    resolveSignatureImageUrl(paymentRequest.directorApproval, users) ||
    (isPaid ? matchedDirector?.signatureUrl : undefined);
  const dirName =
    paymentRequest.directorApproval?.userName ||
    matchedDirector?.name ||
    'Nguyễn Duy Hưng';
  const showDirectorApprovedStamp = Boolean(paymentRequest.directorApproval) || isPaid;
  const directorApprovedDate =
    paymentRequest.directorApproval?.signedAt ||
    paymentRequest.paidAt ||
    paymentRequest.paidDate ||
    paymentRequest.completedAt ||
    paymentRequest.requestDate;

  return {
    requesterSigUrl,
    requesterName,
    acctSigUrl,
    acctName,
    dirSigUrl,
    dirName,
    showDirectorApprovedStamp,
    directorApprovedDate,
  };
}

