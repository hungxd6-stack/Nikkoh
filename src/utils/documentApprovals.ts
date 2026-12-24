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
  isExternalClientRole,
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
 * Kiểm tra PO đã được Giám đốc phê duyệt (`APPROVED`) hay chưa.
 */
export function isPoDirectorApproved(
  po: Pick<PurchaseOrder, 'directorApproval'> | null | undefined
): boolean {
  return Boolean(po?.directorApproval);
}

/**
 * Chặng 1 -> Chặng 2: Chỉ mở khóa tạo/gửi Phiếu ĐNTT sau khi PO đã được Giám đốc phê duyệt (`APPROVED`).
 */
export function isPoUnlockedForDntt(
  po: Pick<PurchaseOrder, 'directorApproval'> | null | undefined
): boolean {
  return isPoDirectorApproved(po);
}

/**
 * Kiểm tra PO đã được người lập (`PURCHASING` hoặc `ACCOUNTANT` kiêm nhiệm) bấm `✓ Chốt & Gửi duyệt PO` chưa.
 * BẮT BUỘC trả về `false` nếu PO đang ở trạng thái Bản nháp (`status === 'DRAFT'`).
 */
export function isPoSubmittedForApproval(
  po: Pick<PurchaseOrder, 'status' | 'requesterSignature'> | null | undefined
): boolean {
  if (!po) return false;
  if (po.status === 'DRAFT' || po.status === 'CANCELLED') return false;
  return po.status === 'COMPLETED' || Boolean(po.requesterSignature);
}

/**
 * Kiểm tra PO đã được Kế toán kiểm tra & xác nhận hồ sơ chưa (`contractApprovedForPrint || contractApprovedByName || contractApprovedAt`).
 */
export function isPoAccountantSigned(
  po:
    | Partial<
        Pick<
          PurchaseOrder,
          'contractApprovedForPrint' | 'contractApprovedByName' | 'contractApprovedAt'
        >
      >
    | null
    | undefined
): boolean {
  if (!po) return false;
  return Boolean(
    po.contractApprovedForPrint || po.contractApprovedByName || po.contractApprovedAt
  );
}

/**
 * Điều kiện hiển thị & thực thi nút `✓ Giám đốc Duyệt PO (APPROVED)` trên PO:
 * - Khóa TUYỆT ĐỐI khi PO chưa lưu (`isUnsavedDraft`), đã hủy (`CANCELLED`),
 *   hoặc đang ở trạng thái Bản nháp (`status === 'DRAFT'` — Purchasing chưa bấm Chốt & Gửi duyệt).
 * - Quy trình 4 bước tuần tự: Chỉ mở cho Giám đốc (`SUPER_ADMIN`) khi PO đã được Purchasing
 *   ký chốt (`isPoSubmittedForApproval(po) === true`) VÀ Kế toán đã kiểm tra xác nhận
 *   (`isPoAccountantSigned(po) === true`), và chưa có `po.directorApproval`.
 */
export function canDirectorApprovePoNow(
  po:
    | (Pick<
        PurchaseOrder,
        'status' | 'requesterSignature' | 'directorApproval' | 'installments' | 'revision'
      > &
        Partial<
          Pick<
            PurchaseOrder,
            'contractApprovedForPrint' | 'contractApprovedByName' | 'contractApprovedAt'
          >
        >)
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !po || !user) return false;
  if (!canApproveAsDirector(user)) return false;
  if (po.status === 'DRAFT' || po.status === 'CANCELLED') return false;
  if (po.directorApproval) return false;
  if (!isPoSubmittedForApproval(po)) return false;
  if (!isPoAccountantSigned(po)) return false;
  return true;
}

/**
 * Kiểm tra Phiếu ĐNTT đã được Purchasing (hoặc Kế toán kiêm nhiệm) ký & gửi Kế toán chưa (`dnttPurchasingSigned`).
 * BẮT BUỘC trả về `false` nếu ĐNTT đang ở trạng thái Bản nháp (`status === 'DRAFT'`).
 */
export function isDnttPurchasingSigned(
  req: Pick<PaymentRequest, 'status' | 'requesterSignature'> | null | undefined
): boolean {
  if (!req) return false;
  if (req.status === 'DRAFT') return false;
  return (
    Boolean(req.requesterSignature) ||
    req.status === 'COMPLETED' ||
    req.status === 'APPROVED_WAITING_PAYMENT' ||
    req.status === 'PAID'
  );
}

/** Alias giữ tương thích ngược */
export function isDnttSubmittedForApproval(
  req: Pick<PaymentRequest, 'status' | 'requesterSignature'> | null | undefined
): boolean {
  return isDnttPurchasingSigned(req);
}

/** Kiểm tra Phiếu ĐNTT đã có chữ ký / xác nhận hồ sơ của Phòng Kế toán chưa (`dnttAccountantSigned`). */
export function isDnttAccountantSigned(
  req:
    | (Pick<PaymentRequest, 'accountantApproval'> & {
        accountantApprovedForPrint?: boolean;
      })
    | null
    | undefined
): boolean {
  return Boolean(req?.accountantApproval || req?.accountantApprovedForPrint);
}

/** Kiểm tra Phiếu ĐNTT đã được Giám đốc ký duyệt & đóng dấu đỏ APPROVED chưa (`dnttDirectorApproved`). */
export function isDnttDirectorApproved(
  req: Pick<PaymentRequest, 'directorApproval'> | null | undefined
): boolean {
  return Boolean(req?.directorApproval);
}

/**
 * Chặng 2 — Bước 2B: Nút `✓ Kế toán Ký xác nhận ĐNTT` CHỈ hiển thị cho Kế toán (`ACCOUNTANT`)
 * sau khi Purchasing đã ký ĐNTT (`dnttPurchasingSigned === true`), và trước khi Kế toán đã ký / Giám đốc đã duyệt / đã chi tiền.
 */
export function canAccountantSignDnttNow(
  req:
    | (Pick<
        PaymentRequest,
        'status' | 'requesterSignature' | 'accountantApproval' | 'directorApproval'
      > & { accountantApprovedForPrint?: boolean })
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (!canApproveDnttAsAccountant(user)) return false;
  if (req.status === 'DRAFT' || req.status === 'PAID') return false;
  if (!isDnttPurchasingSigned(req)) return false;
  if (isDnttAccountantSigned(req)) return false;
  if (isDnttDirectorApproved(req)) return false;
  return true;
}

/**
 * Chặng 2 — Bước 2C: Khóa chặt điều kiện hiển thị & thực thi nút `✓ Giám đốc Duyệt ĐNTT (APPROVED)`:
 * - CHỈ trả về `true` khi:
 *   1. `user.role === 'SUPER_ADMIN'` (Giám đốc)
 *   2. Phiếu đã lưu (`!isUnsavedDraft`) và KHÔNG ở trạng thái `DRAFT`
 *   3. Chưa có `directorApproval`
 *   4. Purchasing đã ký (`isDnttPurchasingSigned`) VÀ Kế toán đã kiểm tra/ký xác nhận (`accountantApproval || accountantApprovedForPrint`).
 */
export function canDirectorApproveDnttNow(
  req:
    | (Pick<
        PaymentRequest,
        'status' | 'requesterSignature' | 'accountantApproval' | 'directorApproval'
      > & { accountantApprovedForPrint?: boolean })
    | null
    | undefined,
  user: UserAccount | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user) return false;
  if (!canApproveAsDirector(user)) return false;
  if (req.status === 'DRAFT') return false;
  if (isDnttDirectorApproved(req)) return false;
  return isDnttPurchasingSigned(req) && isDnttAccountantSigned(req);
}

/**
 * Khóa cứng điều kiện hiển thị & thực thi nút `✓ Xác nhận Đã Thanh Toán` trên Phiếu ĐNTT & bảng KT-02:
 * CHỈ mở khi ĐNTT đã đủ TUẦN TỰ cả 3 chữ ký & phê duyệt:
 *   1. Purchasing đã ký ĐNTT (`dnttPurchasingSigned === true`)
 *   2. Kế toán đã ký xác nhận ĐNTT (`dnttAccountantSigned === true`)
 *   3. Giám đốc đã phê duyệt ĐNTT (`dnttDirectorApproved === true`)
 * và phiếu chưa ở trạng thái `PAID`.
 */
export function canAccountantConfirmDnttPaidNow(
  req:
    | (Pick<
        PaymentRequest,
        'status' | 'requesterSignature' | 'accountantApproval' | 'directorApproval'
      > & { accountantApprovedForPrint?: boolean })
    | null
    | undefined,
  user: UserAccount | null | undefined,
  project: Project | null | undefined,
  isUnsavedDraft = false
): boolean {
  if (isUnsavedDraft || !req || !user || !project) return false;
  if (!canConfirmPaymentRequestPaid(user, project)) return false;
  if (req.status === 'DRAFT' || req.status === 'PAID') return false;
  return (
    isDnttPurchasingSigned(req) &&
    isDnttAccountantSigned(req) &&
    isDnttDirectorApproved(req)
  );
}

/** Quyền tải / cập nhật mẫu chữ ký điện tử của 1 nhân sự */
export function canEditUserSignature(viewer: UserAccount, targetUserId: string): boolean {
  return viewer.role === 'SUPER_ADMIN' || viewer.id === targetUserId;
}

export function buildSignatureStamp(
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): DocumentSignatureStamp {
  const resolvedSigUrl =
    actor.signatureUrl ||
    (users ? users.find((u) => u.id === actor.id)?.signatureUrl : undefined) ||
    undefined;
  return {
    userId: actor.id,
    userName: actor.name,
    roleLabel: getRoleLabel(actor.role),
    signatureUrl: resolvedSigUrl,
    signedAt: nowIso,
  };
}

/**
 * Lấy URL ảnh chữ ký để hiển thị trên PO / ĐNTT:
 * Ưu tiên ảnh chữ ký mới nhất trong hồ sơ nhân sự (khớp `userId` hoặc họ tên),
 * fallback về snapshot `stamp.signatureUrl` đã lưu tại thời điểm ký.
 */
export function resolveSignatureImageUrl(
  stamp: DocumentSignatureStamp | undefined,
  users?: UserAccount[]
): string | undefined {
  if (!stamp) return undefined;
  if (users && users.length > 0) {
    if (stamp.userId) {
      const matched = users.find((u) => u.id === stamp.userId);
      if (matched?.signatureUrl) return matched.signatureUrl;
    }
    const targetName = normalizeMatchName(stamp.userName);
    if (targetName) {
      const matchedByName = users.find((u) => normalizeMatchName(u.name) === targetName);
      if (matchedByName?.signatureUrl) return matchedByName.signatureUrl;
    }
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
export function isSuperAdminIdentity(
  userId?: string,
  userName?: string,
  users: UserAccount[] = []
): boolean {
  if (userId) {
    const byId = users.find((u) => u.id === userId);
    if (byId) return byId.role === 'SUPER_ADMIN';
  }
  const norm = normalizeMatchName(userName);
  if (!norm) return false;
  const superAdmins = users.filter((u) => u.role === 'SUPER_ADMIN');
  if (superAdmins.some((u) => normalizeMatchName(u.name) === norm)) return true;
  if (superAdmins.length === 0 && norm === 'nguyen duy hung') return true;
  return false;
}

export function resolveAutoPmApprovalStamp(
  project: Project,
  po: PurchaseOrder | undefined,
  users: UserAccount[] = [],
  fallbackNowIso = new Date().toISOString()
): DocumentSignatureStamp | undefined {
  if (
    po?.pmApproval &&
    !isSuperAdminIdentity(po.pmApproval.userId, po.pmApproval.userName, users)
  ) {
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
  if (
    linkedProposal &&
    (linkedProposal.pmApproved || linkedProposal.pmReviewedById) &&
    !isSuperAdminIdentity(linkedProposal.pmReviewedById, linkedProposal.pmReviewedByName, users)
  ) {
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
      return buildSignatureStamp(
        submitter,
        po.proposalSubmittedAt || po.createdAt || fallbackNowIso,
        users
      );
    }
  }

  // 4. Default to project's assigned Lead PM or PROJECT_DIRECTOR (TUYỆT ĐỐI KHÔNG lấy SUPER_ADMIN)
  const leadPmCandidate = project.leadPmId
    ? users.find((u) => u.id === project.leadPmId && u.role !== 'SUPER_ADMIN')
    : undefined;
  const projDirCandidate = project.directorId
    ? users.find(
        (u) =>
          u.id === project.directorId &&
          (u.role === 'PROJECT_DIRECTOR' || u.role === 'PM')
      )
    : undefined;
  const teamPmCandidate = (project.teamMemberIds ?? [])
    .map((id) => users.find((u) => u.id === id))
    .find((u): u is UserAccount => Boolean(u && (u.role === 'PM' || u.role === 'PROJECT_DIRECTOR')));

  const leadPm = leadPmCandidate || projDirCandidate || teamPmCandidate;
  if (leadPm) {
    return buildSignatureStamp(leadPm, po?.createdAt || fallbackNowIso, users);
  }

  return undefined;
}

/**
 * Áp dụng chữ ký phê duyệt 1 cấp lên Đơn đặt hàng (PO).
 * Khi Người lập (Purchasing) chốt gửi duyệt, tự động chèn luôn `pmApproval` từ bước khởi tạo.
 * Khi Giám đốc duyệt, giữ nguyên mọi chữ ký & trạng thái đã thanh toán trước đó.
 * KHÔNG động chạm tới Hợp đồng (HĐTC / HĐGKTG).
 */
export function applyPoTierApproval(
  po: PurchaseOrder,
  tier: PoApprovalTier,
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  autoPmStamp?: DocumentSignatureStamp,
  users?: UserAccount[]
): PurchaseOrder {
  const stamp = buildSignatureStamp(actor, nowIso, users);
  if (tier === 'REQUESTER') {
    if (actor.role === 'SUPER_ADMIN') {
      return po;
    }
    return {
      ...po,
      requesterSignature: stamp,
      pmApproval: po.pmApproval ?? autoPmStamp,
      updatedAt: nowIso,
    };
  }
  if (tier === 'PM') {
    if (actor.role === 'SUPER_ADMIN') {
      return po;
    }
    return {
      ...po,
      status: po.status === 'DRAFT' ? 'COMPLETED' : po.status,
      completedAt: po.completedAt || nowIso,
      pmApproval: stamp,
      updatedAt: nowIso,
    };
  }
  if (actor.role !== 'SUPER_ADMIN') {
    return po;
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
 * Áp dụng chữ ký phê duyệt 1 cấp lên Phiếu Đề nghị Thanh toán (ĐNTT) theo quy trình tuần tự 4 bước:
 * - Bước 2A (`REQUESTER`): Purchasing bấm `✓ Purchasing Ký & Gửi Kế toán` → lưu chữ ký Người đề nghị & thông báo Kế toán.
 * - Bước 2B (`ACCOUNTANT`): Kế toán bấm `✓ Kế toán Ký xác nhận ĐNTT` → lưu chữ ký Phòng Kế toán & thông báo Giám đốc.
 * - Bước 2C (`DIRECTOR`): Giám đốc bấm `✓ Giám đốc Duyệt ĐNTT (APPROVED)` → đóng dấu đỏ APPROVED & mở khóa nút chi tiền cho Kế toán (hoặc giữ nguyên PAID nếu đã thanh toán).
 * - Bước 2D: Kế toán bấm `✓ Xác nhận Đã Thanh Toán` → đóng dấu đỏ ĐÃ THANH TOÁN.
 */
export function applyDnttTierApproval(
  req: PaymentRequest,
  tier: DnttApprovalTier,
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  _autoPmStamp?: DocumentSignatureStamp,
  users?: UserAccount[]
): PaymentRequest {
  const stamp = buildSignatureStamp(actor, nowIso, users);
  if (tier === 'REQUESTER') {
    if (actor.role === 'SUPER_ADMIN') return req;
    return {
      ...req,
      requesterSignature: stamp,
      updatedAt: nowIso,
    };
  }
  if (tier === 'ACCOUNTANT') {
    if (actor.role !== 'ACCOUNTANT') return req;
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
    if (actor.role === 'SUPER_ADMIN') return req;
    return {
      ...req,
      status: req.status === 'DRAFT' ? 'COMPLETED' : req.status,
      completedAt: req.completedAt || nowIso,
      technicalApproval: stamp,
      updatedAt: nowIso,
    };
  }
  if (actor.role !== 'SUPER_ADMIN') return req;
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
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function findActiveUserByRoleWithSignature(
  users: UserAccount[],
  role: UserAccount['role']
): UserAccount | undefined {
  return (
    users.find((u) => u.role === role && u.status === 'ACTIVE' && Boolean(u.signatureUrl)) ||
    users.find((u) => u.role === role && Boolean(u.signatureUrl)) ||
    users.find((u) => u.role === role && u.status === 'ACTIVE') ||
    users.find((u) => u.role === role)
  );
}

export interface PoFooterSignaturesResult {
  requesterSigUrl?: string;
  requesterName: string;
  pmStamp?: DocumentSignatureStamp;
  pmSigUrl?: string;
  pmName: string;
  dirSigUrl?: string;
  dirName: string;
  showDirectorApprovedStamp: boolean;
  directorApprovedDate?: string;
}

/**
 * Tự động tra cứu & phân giải đầy đủ chữ ký 3 cột trên chân trang PO
 * (`Người đề nghị / Requester` | `Giám đốc dự án / Project manager` | `Giám đốc / Director`)
 * từ snapshot của PO hoặc trực tiếp từ hồ sơ nhân sự `users` để không bao giờ bị mất chữ ký.
 */
export function resolvePoFooterSignatures(
  project: Project,
  po: PurchaseOrder,
  users: UserAccount[] = []
): PoFooterSignaturesResult {
  const isSubmitted = isPoSubmittedForApproval(po);
  const hasAnyPaid =
    Array.isArray(po.installments) && po.installments.some((inst) => inst.isPaid);
  const isFullyPaid =
    Array.isArray(po.installments) &&
    po.installments.length > 0 &&
    po.installments.every((inst) => inst.isPaid);
  const isSubmittedOrPaid = isSubmitted || hasAnyPaid;
  const isRevised = (po.revision ?? 0) > 0;

  // 1. Người lập PO / Requester (BẮT BUỘC CHỈ hiển thị Purchasing / Kế toán được ủy quyền — TUYỆT ĐỐI KHÔNG cho phép SUPER_ADMIN hay PM/Giám sát)
  const isInvalidPoIssuerRole = (role?: UserAccount['role']): boolean =>
    role === 'SUPER_ADMIN' ||
    role === 'PM' ||
    role === 'SITE_SUPERVISOR' ||
    role === 'PROJECT_DIRECTOR' ||
    isExternalClientRole(role);

  const fallbackPurchasing = findActiveUserByRoleWithSignature(users, 'PURCHASING');

  const reqSigUser = po.requesterSignature?.userId
    ? users.find((u) => u.id === po.requesterSignature!.userId)
    : po.requesterSignature?.userName
    ? users.find(
        (u) => normalizeMatchName(u.name) === normalizeMatchName(po.requesterSignature?.userName)
      )
    : undefined;
  const reqSigIsSuperAdmin = isSuperAdminIdentity(
    po.requesterSignature?.userId,
    po.requesterSignature?.userName,
    users
  );
  const reqSigIsValidIssuer =
    Boolean(po.requesterSignature) &&
    !reqSigIsSuperAdmin &&
    !isInvalidPoIssuerRole(reqSigUser?.role);

  const issuedByUser = po.poIssuedById
    ? users.find((u) => u.id === po.poIssuedById)
    : po.poIssuedByName
    ? users.find((u) => normalizeMatchName(u.name) === normalizeMatchName(po.poIssuedByName))
    : undefined;
  const issuedByIsSuperAdmin = isSuperAdminIdentity(po.poIssuedById, po.poIssuedByName, users);
  const issuedByIsValidIssuer =
    Boolean(po.poIssuedById || po.poIssuedByName) &&
    !issuedByIsSuperAdmin &&
    !isInvalidPoIssuerRole(issuedByUser?.role);

  const createdByUser = po.createdById
    ? users.find((u) => u.id === po.createdById)
    : undefined;
  const createdByIsSuperAdmin = isSuperAdminIdentity(po.createdById, po.createdByName, users);
  const createdByIsPurchasing =
    !createdByIsSuperAdmin &&
    (po.createdByRole === 'PURCHASING' ||
      createdByUser?.role === 'PURCHASING' ||
      (Boolean(project.allowAccountantPoDelegation) &&
        (po.createdByRole === 'ACCOUNTANT' || createdByUser?.role === 'ACCOUNTANT')));

  const isIssuedOrSubmittedByPurchasing =
    Boolean(po.poIssuedByPurchasing) ||
    po.poStage === 'PO' ||
    reqSigIsValidIssuer ||
    isSubmittedOrPaid ||
    Boolean(po.directorApproval);

  const matchedRequester =
    (reqSigIsValidIssuer ? reqSigUser : undefined) ||
    (issuedByIsValidIssuer ? issuedByUser : undefined) ||
    (createdByIsPurchasing ? createdByUser : undefined) ||
    (isIssuedOrSubmittedByPurchasing ? fallbackPurchasing : undefined);

  const requesterSigUrl = isIssuedOrSubmittedByPurchasing
    ? (reqSigIsValidIssuer
        ? resolveSignatureImageUrl(po.requesterSignature, users)
        : undefined) ||
      (issuedByIsValidIssuer
        ? po.poIssuedBySignatureUrl || issuedByUser?.signatureUrl
        : undefined) ||
      matchedRequester?.signatureUrl ||
      fallbackPurchasing?.signatureUrl
    : undefined;

  const requesterName =
    (reqSigIsValidIssuer ? po.requesterSignature?.userName : undefined) ||
    (issuedByIsValidIssuer ? po.poIssuedByName || issuedByUser?.name : undefined) ||
    (createdByIsPurchasing ? createdByUser?.name || po.createdByName : undefined) ||
    (isIssuedOrSubmittedByPurchasing
      ? matchedRequester?.name || fallbackPurchasing?.name
      : undefined) ||
    '';

  // 2. Giám đốc dự án / Project manager (CHỈ lấy PM phụ trách dự án / GĐDA — TUYỆT ĐỐI KHÔNG lấy SUPER_ADMIN)
  const validStoredPmApproval =
    po.pmApproval && !isSuperAdminIdentity(po.pmApproval.userId, po.pmApproval.userName, users)
      ? po.pmApproval
      : undefined;
  const pmStamp = validStoredPmApproval || resolveAutoPmApprovalStamp(project, po, users);
  const pmSigUrl = resolveSignatureImageUrl(pmStamp, users);
  const pmName = pmStamp?.userName || '';

  // 3. Giám đốc / Director (CHỈ hiển thị tên & chữ ký khi Giám đốc thực sự đã duyệt hoặc PO cũ đã thanh toán 100%)
  const targetDirName = normalizeMatchName(po.directorApproval?.userName);
  const matchedDirector =
    (po.directorApproval?.userId
      ? users.find((u) => u.id === po.directorApproval!.userId)
      : undefined) ||
    (targetDirName
      ? users.find((u) => normalizeMatchName(u.name) === targetDirName)
      : undefined) ||
    findActiveUserByRoleWithSignature(users, 'SUPER_ADMIN');

  const showDirectorApprovedStamp =
    Boolean(po.directorApproval) || (isFullyPaid && !isRevised);

  const dirSigUrl = showDirectorApprovedStamp
    ? resolveSignatureImageUrl(po.directorApproval, users) || matchedDirector?.signatureUrl
    : undefined;
  const dirName = showDirectorApprovedStamp
    ? po.directorApproval?.userName || matchedDirector?.name || 'Nguyễn Duy Hưng'
    : '';
  const directorApprovedDate =
    po.directorApproval?.signedAt ||
    (po.installments ?? []).find((i) => i.isPaid && i.paidDate)?.paidDate ||
    po.completedAt ||
    po.poDate;

  return {
    requesterSigUrl,
    requesterName,
    pmStamp,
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
 * khóa cứng theo đúng Vai trò: TUYỆT ĐỐI không cho SUPER_ADMIN xuất hiện ở cột Người đề nghị hay Phòng Kế toán.
 */
export function resolveDnttFooterSignatures(
  paymentRequest: PaymentRequest,
  users: UserAccount[] = []
): DnttFooterSignaturesResult {
  const isPaid = paymentRequest.status === 'PAID';
  const isDirectorApproved = Boolean(paymentRequest.directorApproval) || isPaid;
  const isPurchasingSigned = isDnttPurchasingSigned(paymentRequest);
  const validAcctApproval =
    paymentRequest.accountantApproval &&
    !isSuperAdminIdentity(
      paymentRequest.accountantApproval.userId,
      paymentRequest.accountantApproval.userName,
      users
    )
      ? paymentRequest.accountantApproval
      : undefined;
  const isAccountantSigned =
    Boolean(validAcctApproval) ||
    (Boolean(paymentRequest.accountantApprovedByName) &&
      !isSuperAdminIdentity(undefined, paymentRequest.accountantApprovedByName, users)) ||
    isPaid;

  // 1. NGƯỜI ĐỀ NGHỊ (Purchasing / Người lập ĐNTT — TUYỆT ĐỐI KHÔNG hiển thị SUPER_ADMIN)
  const validReqSig =
    paymentRequest.requesterSignature &&
    !isSuperAdminIdentity(
      paymentRequest.requesterSignature.userId,
      paymentRequest.requesterSignature.userName,
      users
    )
      ? paymentRequest.requesterSignature
      : undefined;
  const validCompletedByName =
    paymentRequest.completedByName &&
    !isSuperAdminIdentity(paymentRequest.completedById, paymentRequest.completedByName, users)
      ? paymentRequest.completedByName
      : undefined;
  const validCreatedByName =
    paymentRequest.createdByName &&
    !isSuperAdminIdentity(paymentRequest.createdById, paymentRequest.createdByName, users)
      ? paymentRequest.createdByName
      : undefined;

  const targetReqName = normalizeMatchName(
    validReqSig?.userName || validCompletedByName || validCreatedByName
  );
  const matchedRequester =
    (validReqSig?.userId
      ? users.find((u) => u.id === validReqSig.userId && u.role !== 'SUPER_ADMIN')
      : undefined) ||
    (paymentRequest.completedById
      ? users.find((u) => u.id === paymentRequest.completedById && u.role !== 'SUPER_ADMIN')
      : undefined) ||
    (paymentRequest.createdById
      ? users.find((u) => u.id === paymentRequest.createdById && u.role !== 'SUPER_ADMIN')
      : undefined) ||
    (targetReqName
      ? users.find((u) => normalizeMatchName(u.name) === targetReqName && u.role !== 'SUPER_ADMIN')
      : undefined) ||
    (isPurchasingSigned || isPaid || isDirectorApproved
      ? findActiveUserByRoleWithSignature(users, 'PURCHASING')
      : undefined);

  const fallbackPurchasing =
    isPurchasingSigned || isPaid || isDirectorApproved
      ? findActiveUserByRoleWithSignature(users, 'PURCHASING')
      : undefined;

  const requesterSigUrl =
    resolveSignatureImageUrl(validReqSig, users) ||
    (isPurchasingSigned || isPaid || isDirectorApproved
      ? matchedRequester?.signatureUrl || fallbackPurchasing?.signatureUrl
      : undefined);
  const requesterName =
    validReqSig?.userName ||
    validCompletedByName ||
    validCreatedByName ||
    matchedRequester?.name ||
    fallbackPurchasing?.name ||
    '';

  // 2. PHÒNG KẾ TOÁN (CHỈ hiển thị Kế toán ACCOUNTANT — TUYỆT ĐỐI KHÔNG hiển thị SUPER_ADMIN)
  const validAcctApprovedName =
    paymentRequest.accountantApprovedByName &&
    !isSuperAdminIdentity(undefined, paymentRequest.accountantApprovedByName, users)
      ? paymentRequest.accountantApprovedByName
      : undefined;
  const validPaidByName =
    paymentRequest.paidByName &&
    !isSuperAdminIdentity(paymentRequest.paidById, paymentRequest.paidByName, users)
      ? paymentRequest.paidByName
      : undefined;

  const targetAcctName = normalizeMatchName(
    validAcctApproval?.userName || validPaidByName || validAcctApprovedName
  );
  const matchedAcct =
    (validAcctApproval?.userId
      ? users.find((u) => u.id === validAcctApproval.userId && u.role === 'ACCOUNTANT')
      : undefined) ||
    (paymentRequest.paidById
      ? users.find((u) => u.id === paymentRequest.paidById && u.role === 'ACCOUNTANT')
      : undefined) ||
    (targetAcctName
      ? users.find((u) => normalizeMatchName(u.name) === targetAcctName && u.role === 'ACCOUNTANT')
      : undefined) ||
    (isAccountantSigned || isPaid
      ? findActiveUserByRoleWithSignature(users, 'ACCOUNTANT')
      : undefined);

  const fallbackAccountant =
    isAccountantSigned || isPaid
      ? findActiveUserByRoleWithSignature(users, 'ACCOUNTANT')
      : undefined;

  const acctSigUrl =
    resolveSignatureImageUrl(validAcctApproval, users) ||
    (isAccountantSigned || isPaid
      ? matchedAcct?.signatureUrl || fallbackAccountant?.signatureUrl
      : undefined);
  const acctName = isAccountantSigned || isPaid
    ? validAcctApproval?.userName ||
      validAcctApprovedName ||
      validPaidByName ||
      matchedAcct?.name ||
      fallbackAccountant?.name ||
      ''
    : '';

  // 3. GIÁM ĐỐC (CHỈ hiển thị khi Giám đốc đã ký duyệt tường minh hoặc chứng từ cũ đã PAID)
  const targetDirName = normalizeMatchName(paymentRequest.directorApproval?.userName);
  const matchedDirector =
    (paymentRequest.directorApproval?.userId
      ? users.find((u) => u.id === paymentRequest.directorApproval!.userId)
      : undefined) ||
    (targetDirName
      ? users.find((u) => normalizeMatchName(u.name) === targetDirName)
      : undefined) ||
    findActiveUserByRoleWithSignature(users, 'SUPER_ADMIN');

  const showDirectorApprovedStamp = isDirectorApproved;
  const dirSigUrl = showDirectorApprovedStamp
    ? resolveSignatureImageUrl(paymentRequest.directorApproval, users) ||
      matchedDirector?.signatureUrl
    : undefined;
  const dirName = showDirectorApprovedStamp
    ? paymentRequest.directorApproval?.userName ||
      matchedDirector?.name ||
      'Nguyễn Duy Hưng'
    : '';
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


