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
 * Áp dụng chữ ký phê duyệt 1 cấp lên Phiếu Đề nghị Thanh toán (ĐNTT).
 * Khi Người lập (Purchasing) chốt gửi duyệt, tự động chèn luôn `technicalApproval` (chữ ký PM từ bước khởi tạo).
 */
export function applyDnttTierApproval(
  req: PaymentRequest,
  tier: DnttApprovalTier,
  actor: UserAccount,
  nowIso = new Date().toISOString(),
  autoPmStamp?: DocumentSignatureStamp
): PaymentRequest {
  const stamp = buildSignatureStamp(actor, nowIso);
  if (tier === 'REQUESTER') {
    return {
      ...req,
      requesterSignature: stamp,
      technicalApproval: req.technicalApproval ?? autoPmStamp,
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
    status: req.status === 'DRAFT' ? 'COMPLETED' : req.status,
    completedAt: req.completedAt || nowIso,
    directorApproval: stamp,
    accountantApprovedForPrint: true,
    updatedAt: nowIso,
  };
}
