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
  if (po.status === 'CANCELLED') return false;
  if (!canApproveAsDirector(user)) return false;
  if (po.directorApproval) return false;
  const hasAnyPaid =
    Array.isArray(po.installments) && po.installments.some((inst) => inst.isPaid);
  if (hasAnyPaid) return true;
  return isPoSubmittedForApproval(po);
}

/**
 * Điều kiện mở khóa Chặng 2 (Thẻ ③ Phiếu ĐNTT):
 * BẮT BUỘC PO đã được Giám đốc phê duyệt (`po.directorApproval`) và PO chưa bị hủy bỏ.
 */
export function canOpenOrSubmitDnttForPo(
  po: Pick<PurchaseOrder, 'status' | 'directorApproval'> | null | undefined
): boolean {
  if (!po) return false;
  if (po.status === 'CANCELLED') return false;
  return Boolean(po.directorApproval);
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
 * Bước 2A trên ĐNTT: Purchasing (hoặc Kế toán kiêm nhiệm) ký & gửi Kế toán
 * CHỈ mở sau khi PO đã được Giám đốc APPROVED (`canOpenOrSubmitDnttForPo(linkedPo)`).
 */
export function canPurchasingSignDnttNow(
  req: Pick<PaymentRequest, 'status' | 'requesterSignature'> | null | undefined,
  user: UserAccount | null | undefined,
  project?: Project | null,
  linkedPo?: Pick<PurchaseOrder, 'status' | 'directorApproval'> | null,
  users?: UserAccount[],
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (req.status === 'PAID') return false;
  if (!canSubmitDocumentForApproval(user, project, users)) return false;
  if (linkedPo && !canOpenOrSubmitDnttForPo(linkedPo)) return false;
  return req.status === 'DRAFT' || !req.requesterSignature;
}

/**
 * Bước 2B trên ĐNTT: Kế toán (`ACCOUNTANT`) ký xác nhận ĐNTT gửi Giám đốc
 * BẮT BUỘC Purchasing đã ký (`req.requesterSignature`) và chưa có `req.accountantApproval`.
 */
export function canAccountantSignDnttNow(
  req:
    | Pick<PaymentRequest, 'status' | 'requesterSignature' | 'accountantApproval'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (user.role !== 'ACCOUNTANT') return false;
  if (req.status === 'PAID') return false;
  if (!isDnttSubmittedForApproval(req) || !req.requesterSignature) return false;
  return !req.accountantApproval;
}

/**
 * Điều kiện hiển thị & thực thi nút `✓ Giám đốc Phê duyệt (APPROVED)` trên Phiếu ĐNTT (Bước 2C):
 * - Luôn hiển thị cho Giám đốc (`SUPER_ADMIN`) bất cứ khi nào `!req.directorApproval` nếu đơn đã `PAID` (khôi phục/duyệt lại Rev).
 * - Với đơn đang xử lý (chưa PAID): BẮT BUỘC có đủ chữ ký Purchasing (`requesterSignature`) VÀ chữ ký Kế toán (`accountantApproval`).
 */
export function canDirectorApproveDnttNow(
  req:
    | Pick<PaymentRequest, 'status' | 'requesterSignature' | 'accountantApproval' | 'directorApproval'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (!canApproveAsDirector(user)) return false;
  if (req.directorApproval) return false;
  if (req.status === 'PAID') return true;
  if (!isDnttSubmittedForApproval(req)) return false;
  return Boolean(req.requesterSignature && req.accountantApproval);
}

/**
 * Quy tắc 4 — Khóa cứng nút `✓ Xác nhận Đã Thanh Toán`:
 * CHỈ mở khóa khi ĐNTT có ĐỦ 3 chữ ký tuần tự (`requesterSignature` && `accountantApproval` && `directorApproval`),
 * PO liên kết chưa bị hủy & đã được Giám đốc duyệt, và phiếu chưa ở trạng thái `PAID`.
 */
export function canAccountantConfirmDnttPaidNow(
  req:
    | Pick<PaymentRequest, 'status' | 'requesterSignature' | 'accountantApproval' | 'directorApproval'>
    | null
    | undefined,
  user: UserAccount | null | undefined,
  project: Project | null | undefined,
  isUnsavedDraft = false,
  linkedPo?: Pick<PurchaseOrder, 'status' | 'directorApproval'> | null
): boolean {
  if (isUnsavedDraft || !req || !user || !project) return false;
  if (!canConfirmPaymentRequestPaid(user, project)) return false;
  if (!isDnttSubmittedForApproval(req)) return false;
  if (req.status === 'PAID') return false;
  if (linkedPo && (linkedPo.status === 'CANCELLED' || !linkedPo.directorApproval)) {
    return false;
  }
  return Boolean(req.requesterSignature && req.accountantApproval && req.directorApproval);
}

/**
 * Kiểm tra quyền hiển thị nút `✕ Hủy bỏ Đề xuất / PO`:
 * - Cho phép: PM phụ trách dự án (`project.leadPmId`), Purchasing (`PURCHASING`), Giám đốc (`SUPER_ADMIN`).
 * - Khóa & ẩn tuyệt đối nếu hồ sơ đã được Giám đốc duyệt (`directorApproval`) hoặc đã phát sinh thanh toán (`paidAmount > 0`).
 */
export function canCancelProposalOrPo(
  actor: Pick<UserAccount, 'id' | 'role'> | null | undefined,
  project: Pick<Project, 'leadPmId'> | null | undefined,
  target:
    | { kind: 'PO'; po: PurchaseOrder; paymentRequests?: PaymentRequest[] }
    | { kind: 'FIELD_PROPOSAL'; proposal: { status: string } }
): boolean {
  if (!actor || !project) return false;
  const roleAllowed =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PURCHASING' ||
    (actor.role === 'PM' && (!project.leadPmId || project.leadPmId === actor.id));
  if (!roleAllowed) return false;

  if (target.kind === 'FIELD_PROPOSAL') {
    return (
      target.proposal.status !== 'CANCELLED' &&
      target.proposal.status !== 'PO_CREATED'
    );
  }

  const po = target.po;
  if (po.status === 'CANCELLED') return false;
  if (po.directorApproval) return false;
  if ((po.installments ?? []).some((i) => i.isPaid)) return false;
  const linkedReqs = (target.paymentRequests ?? []).filter((r) => r.poId === po.id);
  if (linkedReqs.some((r) => Boolean(r.directorApproval) || r.status === 'PAID')) {
    return false;
  }
  return true;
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
    status: po.status === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED',
    completedAt: po.completedAt || nowIso,
    directorApproval: stamp,
    updatedAt: nowIso,
  };
}

/**
 * Áp dụng chữ ký phê duyệt 1 cấp lên Phiếu Đề nghị Thanh toán (ĐNTT) theo quy trình tuần tự 3 bước:
 * - Bước 2A (`REQUESTER`): Purchasing bấm `✓ Purchasing Ký & Gửi Kế toán` → lưu chữ ký Người đề nghị.
 * - Bước 2B (`ACCOUNTANT`): Kế toán bấm `✓ Kế toán Ký xác nhận ĐNTT` → lưu chữ ký PHÒNG KẾ TOÁN & gửi Giám đốc.
 * - Bước 2C (`DIRECTOR`): Giám đốc bấm `✓ Giám đốc Duyệt ĐNTT (APPROVED)` → đóng dấu đỏ APPROVED & mở khóa chi tiền.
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
      status: req.status === 'DRAFT' ? 'COMPLETED' : req.status,
      completedAt: req.completedAt || nowIso,
      completedById: req.completedById || actor.id,
      completedByName: req.completedByName || actor.name,
      accountantSentAt: req.accountantSentAt || nowIso,
      requesterSignature: stamp,
      returnedReason: undefined,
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

export interface PoFooterSignaturesResult {
  requesterSigUrl?: string;
  requesterName: string;
  pmSigUrl?: string;
  pmName: string;
  dirSigUrl?: string;
  dirName: string;
  showDirectorApprovedStamp: boolean;
  directorApprovedDate?: string;
}

/**
 * Tự động phân giải đầy đủ chữ ký 3 cột trên Đơn đặt hàng (PO):
 * - Người đề nghị / Purchasing: từ `po.requesterSignature` HOẶC tra cứu trực tiếp nhân sự `PURCHASING` trong `users`.
 * - Quản lý dự án / PM: từ `po.pmApproval` / đề xuất / `project.leadPmId`.
 * - Giám đốc / Director: từ `po.directorApproval` HOẶC nhân sự `SUPER_ADMIN` trong `users`.
 */
export function resolvePoFooterSignatures(
  po: PurchaseOrder,
  users: UserAccount[] = [],
  project?: Project | null
): PoFooterSignaturesResult {
  const isPaid =
    (po.installments ?? []).some((i) => i.isPaid) ||
    (po.dnttList ?? []).some((r) => r.status === 'PAID');
  const isSubmitted = isPoSubmittedForApproval(po) || isPaid;
  const hasRevisionPendingDirector =
    !po.directorApproval &&
    ((po.revision ?? 0) > 0 || (po.poRevisions?.length ?? 0) > 0);

  const purchasingFallback =
    users.find((u) => u.role === 'PURCHASING' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'PURCHASING');
  const matchedRequester =
    (po.requesterSignature?.userId
      ? users.find((u) => u.id === po.requesterSignature!.userId)
      : undefined) ||
    (po.completedById
      ? users.find((u) => u.id === po.completedById && u.role === 'PURCHASING')
      : undefined) ||
    (po.createdById
      ? users.find((u) => u.id === po.createdById && u.role === 'PURCHASING')
      : undefined) ||
    purchasingFallback;

  const requesterSigUrl =
    resolveSignatureImageUrl(po.requesterSignature, users) ||
    (isSubmitted ? matchedRequester?.signatureUrl : undefined);
  const requesterName =
    po.requesterSignature?.userName ||
    (po.completedByName && po.completedById === matchedRequester?.id ? po.completedByName : '') ||
    (isSubmitted ? matchedRequester?.name : '') ||
    po.createdByName ||
    '';

  const autoPm = project ? resolveAutoPmApprovalStamp(project, po, users) : undefined;
  const pmSigUrl =
    resolveSignatureImageUrl(po.pmApproval, users) || autoPm?.signatureUrl;
  const pmName = po.pmApproval?.userName || autoPm?.userName || '';

  const matchedDirector =
    (po.directorApproval?.userId
      ? users.find((u) => u.id === po.directorApproval!.userId)
      : undefined) ||
    users.find((u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'SUPER_ADMIN');

  const showDirectorApprovedStamp =
    Boolean(po.directorApproval) || (isPaid && !hasRevisionPendingDirector);
  const dirSigUrl =
    resolveSignatureImageUrl(po.directorApproval, users) ||
    (showDirectorApprovedStamp ? matchedDirector?.signatureUrl : undefined);
  const dirName =
    po.directorApproval?.userName || matchedDirector?.name || 'Nguyễn Duy Hưng';
  const directorApprovedDate =
    po.directorApproval?.signedAt || po.completedAt || po.poDate;

  return {
    requesterSigUrl,
    requesterName,
    pmSigUrl,
    pmName,
    dirSigUrl,
    dirName,
    showDirectorApprovedStamp,
    directorApprovedDate,
  };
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
 * từ `stamp` HOẶC tra cứu trực tiếp hồ sơ nhân sự `users` theo vai trò (`PURCHASING`, `ACCOUNTANT`, `SUPER_ADMIN`).
 */
export function resolveDnttFooterSignatures(
  paymentRequest: PaymentRequest,
  users: UserAccount[] = [],
  linkedPo?: Pick<PurchaseOrder, 'revision' | 'poRevisions' | 'directorApproval'> | null
): DnttFooterSignaturesResult {
  const isPaid = paymentRequest.status === 'PAID';
  const isSubmitted = isDnttSubmittedForApproval(paymentRequest);
  const hasRevisionPendingDirector =
    !paymentRequest.directorApproval &&
    Boolean(
      linkedPo &&
        !linkedPo.directorApproval &&
        ((linkedPo.revision ?? 0) > 0 || (linkedPo.poRevisions?.length ?? 0) > 0)
    );

  // 1. NGƯỜI ĐỀ NGHỊ (Purchasing / Người lập ĐNTT)
  const purchasingFallback =
    users.find((u) => u.role === 'PURCHASING' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'PURCHASING');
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
    purchasingFallback;

  const requesterSigUrl =
    resolveSignatureImageUrl(paymentRequest.requesterSignature, users) ||
    (Boolean(paymentRequest.requesterSignature) || isSubmitted || isPaid
      ? matchedRequester?.signatureUrl || purchasingFallback?.signatureUrl
      : undefined);
  const requesterName =
    paymentRequest.requesterSignature?.userName ||
    paymentRequest.completedByName ||
    (matchedRequester?.id !== 'SYSTEM' ? matchedRequester?.name : undefined) ||
    purchasingFallback?.name ||
    paymentRequest.createdByName ||
    '';

  // 2. PHÒNG KẾ TOÁN (Lấy từ accountantApproval HOẶC tra cứu nhân sự ACCOUNTANT khi đã duyệt/đã thanh toán)
  const accountantFallback =
    users.find((u) => u.role === 'ACCOUNTANT' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'ACCOUNTANT');
  const targetAcctName = normalizeMatchName(
    paymentRequest.accountantApproval?.userName ||
      paymentRequest.accountantApprovedByName ||
      paymentRequest.paidByName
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
    accountantFallback;

  const isAccountantTierSigned =
    Boolean(paymentRequest.accountantApproval) ||
    Boolean(paymentRequest.accountantApprovedForPrint) ||
    isPaid;
  const acctSigUrl =
    resolveSignatureImageUrl(paymentRequest.accountantApproval, users) ||
    (isAccountantTierSigned
      ? matchedAcct?.signatureUrl || accountantFallback?.signatureUrl
      : undefined);
  const acctName =
    paymentRequest.accountantApproval?.userName ||
    paymentRequest.accountantApprovedByName ||
    paymentRequest.paidByName ||
    (isAccountantTierSigned ? matchedAcct?.name || accountantFallback?.name : '') ||
    '';

  // 3. GIÁM ĐỐC (Lấy từ directorApproval HOẶC tra cứu nhân sự SUPER_ADMIN khi đã APPROVED / PAID)
  const matchedDirector =
    (paymentRequest.directorApproval?.userId
      ? users.find((u) => u.id === paymentRequest.directorApproval!.userId)
      : undefined) ||
    users.find((u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE') ||
    users.find((u) => u.role === 'SUPER_ADMIN');

  const showDirectorApprovedStamp =
    Boolean(paymentRequest.directorApproval) || (isPaid && !hasRevisionPendingDirector);
  const dirSigUrl =
    resolveSignatureImageUrl(paymentRequest.directorApproval, users) ||
    (showDirectorApprovedStamp ? matchedDirector?.signatureUrl : undefined);
  const dirName =
    paymentRequest.directorApproval?.userName ||
    matchedDirector?.name ||
    'Nguyễn Duy Hưng';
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

