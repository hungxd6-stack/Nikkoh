import type {
  DocumentSignatureStamp,
  PaymentRequest,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { getRoleLabel } from './formatters';
import { isAccountantPoDelegated } from './permissions';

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
  const isSubmitted = Boolean(
    paymentRequest.requesterSignature ||
      paymentRequest.status === 'COMPLETED' ||
      paymentRequest.status === 'APPROVED_WAITING_PAYMENT' ||
      isPaid
  );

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

