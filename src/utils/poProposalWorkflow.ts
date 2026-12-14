import {
  PaymentRequest,
  PoPartnerType,
  Project,
  PurchaseOrder,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import {
  buildWorkScopeSummaryFromLaborItems,
  calculateLaborNetToGross,
  computePoFinancials,
  getEffectiveContractReviewStatus,
  LaborWorkItemInput,
  suggestContractNumber,
  suggestPartnerCode,
  suggestPoNumber,
  UpsertPurchaseOrderPayload,
} from './purchaseOrders';
import { QuotationExtractedItem } from './quotationOcr';
import {
  buildAddendumPoNumber,
  buildIndependentPackagePoNumber,
  resolveAddendumRouting,
} from './poAddendumWorkflow';
import { getDisbursedOpenAdvancesForProject } from './siteSupervisorWorkflow';

export type MissingInfoFieldKey =
  | 'CCCD_IMAGES'
  | 'CCCD_INFO'
  | 'BANK_INFO'
  | 'WORK_SCOPE'
  | 'CONTACT_TAX'
  | 'QUOTATION_FILE'
  | 'OTHER';

export interface MissingInfoOption {
  key: MissingInfoFieldKey;
  label: string;
  hint: string;
}

export const MISSING_INFO_OPTIONS: MissingInfoOption[] = [
  {
    key: 'CCCD_IMAGES',
    label: 'Thiếu ảnh CCCD 2 mặt',
    hint: 'Mặt trước & mặt sau rõ nét (bắt buộc cho Nhân công / Tổ thợ)',
  },
  {
    key: 'CCCD_INFO',
    label: 'Thiếu thông tin CCCD / Ngày sinh / Địa chỉ thường trú',
    hint: 'Số CCCD 12 số, ngày cấp, nơi cấp, ngày sinh, địa chỉ theo CCCD',
  },
  {
    key: 'BANK_INFO',
    label: 'Thiếu Số tài khoản ngân hàng',
    hint: 'Số tài khoản, tên chủ tài khoản, tên ngân hàng / chi nhánh',
  },
  {
    key: 'WORK_SCOPE',
    label: 'Cần làm rõ phạm vi / khối lượng công việc',
    hint: 'Mô tả chi tiết hạng mục, khối lượng, đơn vị tính hoặc đơn giá',
  },
  {
    key: 'CONTACT_TAX',
    label: 'Thiếu MST / SĐT / Người liên hệ / Email',
    hint: 'Thông tin pháp lý hoặc đầu mối liên hệ nhà thầu / nhà cung cấp',
  },
  {
    key: 'QUOTATION_FILE',
    label: 'Thiếu file báo giá / xác nhận giá đính kèm',
    hint: 'Tải lên PDF, ảnh chụp hoặc Excel báo giá đã chốt',
  },
  {
    key: 'OTHER',
    label: 'Nội dung khác',
    hint: 'Bổ sung theo ghi chú chi tiết của Purchasing bên dưới',
  },
];

export function getMissingInfoLabel(key: MissingInfoFieldKey): string {
  return MISSING_INFO_OPTIONS.find((o) => o.key === key)?.label ?? key;
}

export function getPoMissingFields(
  po:
    | Pick<PurchaseOrder, 'missingFields' | 'missingInfoRequest'>
    | null
    | undefined
): MissingInfoFieldKey[] {
  if (!po) return [];
  const raw =
    Array.isArray(po.missingFields) && po.missingFields.length > 0
      ? po.missingFields
      : Array.isArray(po.missingInfoRequest?.fields)
      ? po.missingInfoRequest!.fields
      : [];
  return Array.from(new Set(raw)) as MissingInfoFieldKey[];
}

export function getPoSupplementNote(
  po:
    | Pick<PurchaseOrder, 'supplementNote' | 'missingInfoRequest'>
    | null
    | undefined
): string {
  if (!po) return '';
  return (po.supplementNote ?? po.missingInfoRequest?.note ?? '').trim();
}

export function getPoSupplementRequestedBy(
  po:
    | Pick<PurchaseOrder, 'supplementRequestedBy' | 'missingInfoRequest'>
    | null
    | undefined
): string {
  if (!po) return 'Purchasing';
  return (
    po.supplementRequestedBy?.trim() ||
    po.missingInfoRequest?.requestedByName?.trim() ||
    'Purchasing'
  );
}

export function getPoSupplementRequestedAt(
  po:
    | Pick<PurchaseOrder, 'supplementRequestedAt' | 'missingInfoRequest'>
    | null
    | undefined
): string | undefined {
  if (!po) return undefined;
  return po.supplementRequestedAt || po.missingInfoRequest?.requestedAt;
}

export function isPoNeedsSupplement(
  po:
    | Pick<PurchaseOrder, 'proposalStatus' | 'missingFields' | 'missingInfoRequest'>
    | null
    | undefined
): boolean {
  if (!po) return false;
  return (
    (po.proposalStatus === 'NEEDS_SUPPLEMENT' || po.proposalStatus === 'NEEDS_INFO') &&
    getPoMissingFields(po).length > 0
  );
}

export function isPoSupplementedReadyForPo(
  po: Pick<PurchaseOrder, 'proposalStatus'> | null | undefined
): boolean {
  return po?.proposalStatus === 'READY_FOR_PO';
}

/**
 * Kiểm tra xem một bản ghi PurchaseOrder đang ở giai đoạn **Phiếu Yêu Cầu Đặt Hàng (PR)**
 * hay đã được Purchasing chuyển thành **Đơn Đặt Hàng (PO)** chính thức.
 *
 * Áp dụng hồi tố cho TOÀN BỘ dữ liệu cũ trên Supabase:
 * - Bất kỳ PO nào đã Gửi duyệt (`COMPLETED` / có `requesterSignature`), đã `APPROVED` (`directorApproval`),
 *   đã Hủy (`CANCELLED`), đã Thanh toán (có đợt `isPaid` hoặc ĐNTT đã gửi/duyệt/chi),
 *   hoặc đã được Purchasing bấm `⚡ Tạo PO` / lập trực tiếp (`poIssuedByPurchasing === true` hoặc `poStage === 'PO'`)
 *   => ĐỀU là **PO chính thức** (`false`).
 * - Mọi đề xuất PM/Giám sát & PO nháp chưa phát hành còn lại (`status === 'DRAFT'`)
 *   => Tự động nhận diện là **Phiếu Yêu Cầu Đặt Hàng (PR)** (`true`).
 */
export function isPurchaseOrderInPrStage(
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[] = []
): boolean {
  if (!po) return false;
  if (po.status === 'CANCELLED' || po.status === 'COMPLETED') return false;
  if (po.directorApproval || po.requesterSignature) return false;
  if (po.poStage === 'PO' || po.poIssuedByPurchasing === true) return false;

  const hasPaidInstallment =
    Array.isArray(po.installments) && po.installments.some((inst) => Boolean(inst.isPaid));
  if (hasPaidInstallment) return false;

  const hasProgressedDntt = paymentRequests.some(
    (req) =>
      req.poId === po.id &&
      (req.status === 'PAID' ||
        req.status === 'APPROVED_WAITING_PAYMENT' ||
        req.status === 'COMPLETED' ||
        Boolean(req.accountantApproval) ||
        Boolean(req.directorApproval))
  );
  if (hasProgressedDntt) return false;

  return po.status === 'DRAFT';
}

/**
 * Xác định người trực tiếp khởi tạo đề xuất / hồ sơ PO (ưu tiên proposalSubmittedById,
 * kế tiếp fieldPoProposal.createdById, cuối cùng createdById nếu không phải Purchasing tự lập).
 */
export function resolvePoSupplementCreatorId(
  project: Pick<Project, 'fieldPoProposals'> | null | undefined,
  po:
    | Pick<
        PurchaseOrder,
        'proposalSubmittedById' | 'linkedFieldProposalId' | 'createdById' | 'createdByRole'
      >
    | null
    | undefined
): string | null {
  if (!po) return null;
  if (po.proposalSubmittedById?.trim()) {
    return po.proposalSubmittedById.trim();
  }
  if (po.linkedFieldProposalId && project?.fieldPoProposals) {
    const linked = project.fieldPoProposals.find(
      (p) => p.id === po.linkedFieldProposalId
    );
    if (linked?.createdById?.trim()) {
      return linked.createdById.trim();
    }
  }
  if (po.createdById?.trim() && po.createdByRole !== 'PURCHASING') {
    return po.createdById.trim();
  }
  return null;
}

export interface PoSupplementRecipients {
  targetUserIds: string[];
  targetRoles: RoleId[];
}

/**
 * Phân tuyến người nhận yêu cầu bổ sung (NEEDS_SUPPLEMENT) từ Purchasing theo loại đối tác:
 * - Trường hợp 1 — Nhà thầu phụ (`SUBCONTRACTOR`):
 *   Chỉ gửi cho PM phụ trách chính (`project.leadPmId`) và người khởi tạo nếu là GĐDA/Giám đốc.
 *   Tuyệt đối KHÔNG gửi cho Giám sát (`SITE_SUPERVISOR`).
 * - Trường hợp 2 — Nhân công / Tổ thợ (`LABOR`) hoặc Nhà cung cấp vật tư ngoài (`SUPPLIER`):
 *   Gửi cho người trực tiếp tạo đề xuất (`createdById` / `proposalSubmittedById` — Giám sát hoặc PM)
 *   đồng thời luôn thông báo cho PM phụ trách dự án (`project.leadPmId`).
 */
export function resolvePoSupplementRecipients(
  project: Pick<
    Project,
    'leadPmId' | 'directorId' | 'createdById' | 'teamMemberIds' | 'fieldPoProposals'
  >,
  po: Pick<
    PurchaseOrder,
    | 'partnerType'
    | 'proposalSubmittedById'
    | 'linkedFieldProposalId'
    | 'createdById'
    | 'createdByRole'
  >,
  users: Pick<UserAccount, 'id' | 'role' | 'status'>[] = []
): PoSupplementRecipients {
  const userById = new Map(users.map((u) => [u.id, u]));
  const isSupervisorUser = (uid: string): boolean => {
    const u = userById.get(uid);
    return u?.role === 'SITE_SUPERVISOR';
  };
  const isLeaderUser = (uid: string): boolean => {
    const u = userById.get(uid);
    if (u) return u.role === 'PROJECT_DIRECTOR' || u.role === 'SUPER_ADMIN';
    return (
      (uid === po.createdById &&
        (po.createdByRole === 'PROJECT_DIRECTOR' || po.createdByRole === 'SUPER_ADMIN')) ||
      uid === project.directorId
    );
  };

  const creatorId = resolvePoSupplementCreatorId(project, po);
  const recipientIds = new Set<string>();

  if (po.partnerType === 'SUBCONTRACTOR') {
    // Trường hợp 1: Nhà thầu phụ -> Chỉ PM phụ trách chính (leadPmId) + người khởi tạo nếu là GĐDA / Giám đốc
    if (project.leadPmId?.trim() && !isSupervisorUser(project.leadPmId.trim())) {
      recipientIds.add(project.leadPmId.trim());
    }
    if (creatorId && !isSupervisorUser(creatorId) && isLeaderUser(creatorId)) {
      recipientIds.add(creatorId);
    }
    // Fallback an toàn nếu dự án chưa gán leadPmId: tìm PM trong team hoặc GĐDA phụ trách (tuyệt đối không gửi Giám sát)
    if (recipientIds.size === 0) {
      for (const memberId of project.teamMemberIds ?? []) {
        const u = userById.get(memberId);
        if (u?.role === 'PM' && u.status === 'ACTIVE') {
          recipientIds.add(u.id);
        }
      }
      if (recipientIds.size === 0 && project.directorId?.trim()) {
        recipientIds.add(project.directorId.trim());
      }
    }

    const roles = new Set<RoleId>(['PM']);
    for (const uid of recipientIds) {
      const r = userById.get(uid)?.role;
      if (r && r !== 'SITE_SUPERVISOR') {
        roles.add(r);
      }
    }

    return {
      targetUserIds: Array.from(recipientIds),
      targetRoles: Array.from(roles),
    };
  }

  // Trường hợp 2: Nhân công / Tổ thợ (LABOR) hoặc Nhà cung cấp vật tư ngoài (SUPPLIER)
  if (project.leadPmId?.trim()) {
    recipientIds.add(project.leadPmId.trim());
  }
  if (creatorId) {
    const creator = userById.get(creatorId);
    if (!creator || creator.role !== 'PURCHASING') {
      recipientIds.add(creatorId);
    }
  }
  if (recipientIds.size === 0) {
    for (const memberId of project.teamMemberIds ?? []) {
      const u = userById.get(memberId);
      if (u?.role === 'PM' && u.status === 'ACTIVE') {
        recipientIds.add(u.id);
      }
    }
  }

  const roles = new Set<RoleId>(['PM']);
  for (const uid of recipientIds) {
    const r = userById.get(uid)?.role;
    if (r) roles.add(r);
  }
  if (
    creatorId &&
    !userById.has(creatorId) &&
    po.createdByRole === 'SITE_SUPERVISOR'
  ) {
    roles.add('SITE_SUPERVISOR');
  }

  return {
    targetUserIds: Array.from(recipientIds),
    targetRoles: Array.from(roles),
  };
}

export interface SmartPoProposalInput {
  partnerType: PoPartnerType;
  partnerName: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  taxCode: string;
  partnerDob: string;
  idCardNumber: string;
  idCardDate: string;
  idCardPlace: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
  bankAccountNumber: string;
  bankName: string;
  bankAccountHolder: string;
  workScope: string;
  preTaxAmount: number;
  vatPercent: number;
  laborItems: LaborWorkItemInput[];
  quotationItems: QuotationExtractedItem[];
  quotationFileUrl?: string;
  quotationFileName?: string;
  isPaidFromAdvance?: boolean;
  linkedAdvanceId?: string;
  notes?: string;
  linkedContractorId?: string;
  explicitBasePo?: PurchaseOrder | null;
  submittedById: string;
  submittedByName: string;
}

/**
 * Chuyển đổi Đề xuất từ PM / Giám sát (Chế độ A có file báo giá AI OCR hoặc Chế độ B nhập tay)
 * thành payload khởi tạo tự động **PO Đề xuất (`DRAFT_FROM_PROPOSAL`)** mang mã PO chuẩn Nikkoh.
 * - Nhân công (`LABOR`): tự động quy đổi Net -> Gross (`Net / 0.9`, Thuế TNCN 10%),
 *   KHÔNG miễn hợp đồng dưới 5.000.000 VNĐ.
 */
export function buildDraftPoPayloadFromSmartProposal(
  project: Project,
  input: SmartPoProposalInput
): UpsertPurchaseOrderPayload {
  const existingPos = project.purchaseOrders ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const partnerCode = suggestPartnerCode(input.partnerName, input.partnerType);

  // Tự động phân luồng Tình huống A (gói cũ đã thanh toán 100% -> PO-02 độc lập)
  // vs Tình huống B (gói cũ chưa thanh toán hết -> PO Phát sinh + Phụ lục HĐ)
  const routing = resolveAddendumRouting(project, {
    partnerName: input.partnerName,
    linkedContractorId:
      input.linkedContractorId ?? input.explicitBasePo?.linkedContractorId,
    explicitBasePo: input.explicitBasePo ?? null,
  });

  const baseSuggestedPoNumber = suggestPoNumber(
    todayIso,
    project.code,
    partnerCode,
    existingPos
  );
  const poNumber =
    routing.mode === 'ATTACH_ADDENDUM' && routing.rootPo
      ? buildAddendumPoNumber(routing.rootPo.poNumber, routing.addendumIndex)
      : routing.mode === 'NEW_INDEPENDENT_PACKAGE' && routing.matchedPo
      ? buildIndependentPackagePoNumber(
          routing.matchedPo.poNumber,
          routing.packageSequence
        )
      : baseSuggestedPoNumber;

  const contractNumber =
    routing.mode === 'ATTACH_ADDENDUM' && routing.suggestedContractNumber
      ? routing.suggestedContractNumber
      : suggestContractNumber(
          todayIso,
          input.partnerType,
          partnerCode,
          existingPos.length + 1
        );

  const isLabor = input.partnerType === 'LABOR';
  const laborSummary =
    isLabor && input.laborItems.length > 0
      ? calculateLaborNetToGross(input.laborItems)
      : null;

  const rawLaborNetFallback = Math.max(0, Math.round(Number(input.preTaxAmount) || 0));
  const fallbackLaborGross =
    rawLaborNetFallback < 5_000_000
      ? rawLaborNetFallback
      : Math.round(rawLaborNetFallback / 0.9);
  const effectivePreTax = isLabor
    ? laborSummary?.totalGross ?? fallbackLaborGross
    : Math.max(0, Math.round(Number(input.preTaxAmount) || 0));
  const effectiveVat = isLabor ? 0 : Math.max(0, Number(input.vatPercent) || 0);
  const effectiveTotal = isLabor
    ? effectivePreTax
    : Math.round(effectivePreTax * (1 + effectiveVat / 100));

  const scopeSummary =
    (input.workScope || '').trim() ||
    (isLabor && laborSummary
      ? buildWorkScopeSummaryFromLaborItems(laborSummary.items)
      : input.quotationItems.map((i) => i.name).filter(Boolean).join('; '));

  const defaultInstallmentId = `inst-${Date.now()}-1`;

  return {
    poNumber,
    poDate: todayIso,
    partnerType: input.partnerType,
    partnerCode,
    partnerName: input.partnerName.trim(),
    partnerDob: isLabor ? (input.partnerDob || '').trim() : undefined,
    partnerAttention: (input.contactName || '').trim(),
    partnerAddress: (input.address || '').trim(),
    partnerEmail: (input.email || '').trim(),
    partnerMobile: (input.phone || '').trim(),
    partnerTaxCode: isLabor
      ? (input.idCardNumber || '').replace(/\D/g, '')
      : (input.taxCode || '').trim(),
    partnerRepName: isLabor ? input.partnerName.trim() : (input.contactName || '').trim(),
    partnerRepTitle: isLabor ? 'Đại diện tổ thợ' : 'Đại diện',
    partnerIdCard: isLabor ? (input.idCardNumber || '').replace(/\D/g, '') : undefined,
    partnerIdCardDate: isLabor ? (input.idCardDate || '').trim() : undefined,
    partnerIdCardPlace: isLabor
      ? (input.idCardPlace || 'Cục Cảnh sát QLHC về TTXH').trim()
      : undefined,
    partnerIdCardFrontUrl: isLabor ? input.idCardFrontUrl || undefined : undefined,
    partnerIdCardBackUrl: isLabor ? input.idCardBackUrl || undefined : undefined,
    refText: input.quotationFileName
      ? `Theo báo giá đính kèm: ${input.quotationFileName}`
      : 'Theo đề xuất từ công trường / PM',
    refAttachmentUrl: input.quotationFileUrl || undefined,
    refAttachmentName: input.quotationFileName || undefined,
    workScope: scopeSummary || 'Hạng mục theo đề xuất',
    laborWorkItems: isLabor ? input.laborItems : undefined,
    laborTotalNet: isLabor ? laborSummary?.totalNet : undefined,
    laborTncnTax: isLabor ? laborSummary?.tncnTax : undefined,
    laborTotalGross: isLabor ? laborSummary?.totalGross : undefined,
    preTaxAmount: effectivePreTax,
    vatPercent: effectiveVat,
    contractNumber,
    installments: [
      {
        id: defaultInstallmentId,
        label: isLabor
          ? 'Đợt 1 - Thanh toán sau nghiệm thu'
          : 'Đợt 1 - Thanh toán theo tiến độ',
        percent: 100,
        amount: effectiveTotal,
        dueCondition: isLabor
          ? 'Sau khi nghiệm thu hoàn thành và ký Biên bản thanh lý'
          : 'Theo xác nhận nghiệm thu & hóa đơn hợp lệ',
        paymentDays: 7,
        isPaid: false,
      },
    ],
    bankAccountNumber: (input.bankAccountNumber || '').trim(),
    bankName: (input.bankName || '').trim(),
    bankAccountHolder: (input.bankAccountHolder || input.partnerName || '').trim(),
    startDate: project.startDate || todayIso,
    endDate: project.endDate || todayIso,
    warrantyMode: isLabor ? 'NONE' : 'RETENTION',
    warrantyRetentionPercent: isLabor ? 0 : 5,
    warrantyMonths: isLabor ? 0 : 12,
    termsNote: (input.notes || '').trim(),
    isPaidFromAdvance: Boolean(input.isPaidFromAdvance),
    paymentSource: input.isPaidFromAdvance ? 'SITE_ADVANCE' : 'DIRECT_DNTT',
    linkedAdvanceId: input.isPaidFromAdvance
      ? input.linkedAdvanceId ||
        getDisbursedOpenAdvancesForProject(project, input.submittedById)[0]?.id
      : undefined,
    proposalOrigin: 'DRAFT_FROM_PROPOSAL',
    proposalStatus: 'PENDING_PURCHASING',
    proposalSubmittedById: input.submittedById,
    proposalSubmittedByName: input.submittedByName,
    proposalSubmittedAt: new Date().toISOString(),
    poStage: 'PR',
    poIssuedByPurchasing: false,
    quotationFileUrl: input.quotationFileUrl || undefined,
    quotationFileName: input.quotationFileName || undefined,
    quotationItems: input.quotationItems.length > 0 ? input.quotationItems : undefined,
    linkedContractorId:
      input.linkedContractorId ??
      routing.rootPo?.linkedContractorId ??
      routing.matchedPo?.linkedContractorId,
    isAddendum: routing.isAddendum ? true : undefined,
    parentPoId: routing.isAddendum && routing.rootPo ? routing.rootPo.id : undefined,
  };
}

export type ThreeStepState = 'done' | 'active' | 'warning' | 'na' | 'pending';

export interface ThreeStepProgressResult {
  poState: ThreeStepState;
  contractState: ThreeStepState;
  contractLabel: string;
  dnttState: ThreeStepState;
  statusText: string;
  statusTone: 'emerald' | 'amber' | 'rose' | 'sky' | 'slate';
}

export function resolveThreeStepProgress(
  po: PurchaseOrder | null | undefined,
  paymentRequests: PaymentRequest[]
): ThreeStepProgressResult {
  if (!po) {
    return {
      poState: 'pending',
      contractState: 'pending',
      contractLabel: 'HĐ',
      dnttState: 'pending',
      statusText: 'Chưa lập PO',
      statusTone: 'slate',
    };
  }

  const fin = computePoFinancials(po);
  const contractLabel = po.partnerType === 'LABOR' ? 'HĐGKTG' : 'HĐTC';
  const contractRev = getEffectiveContractReviewStatus(po);
  const poReqs = paymentRequests.filter((r) => r.poId === po.id);
  const allPaid =
    po.installments.length > 0 && po.installments.every((i) => i.isPaid);
  const anyPaid =
    po.installments.some((i) => i.isPaid) || poReqs.some((r) => r.status === 'PAID');
  const anyCompletedDntt = poReqs.some(
    (r) => r.status === 'COMPLETED' || r.status === 'APPROVED_WAITING_PAYMENT'
  );
  const anyReadyForPaymentDntt = poReqs.some(
    (r) =>
      r.status !== 'PAID' &&
      r.status !== 'DRAFT' &&
      Boolean(r.accountantApproval) &&
      Boolean(r.directorApproval)
  );
  const anyWaitingDirectorDntt = poReqs.some(
    (r) =>
      r.status !== 'PAID' &&
      r.status !== 'DRAFT' &&
      Boolean(r.accountantApproval) &&
      !r.directorApproval
  );
  const anyWaitingAccountantDntt = poReqs.some(
    (r) => r.status !== 'PAID' && r.status !== 'DRAFT' && !r.accountantApproval
  );

  // Special status: Purchasing requested missing info from PM/GS
  if (
    po.proposalStatus === 'NEEDS_SUPPLEMENT' ||
    po.proposalStatus === 'NEEDS_INFO'
  ) {
    const missingCount = getPoMissingFields(po).length;
    const isSubcontractor = po.partnerType === 'SUBCONTRACTOR';
    return {
      poState: 'warning',
      contractState: fin.needsContract ? 'pending' : 'na',
      contractLabel: fin.needsContract ? contractLabel : 'HĐ',
      dnttState: po.isPaidFromAdvance ? 'na' : 'pending',
      statusText:
        missingCount > 0
          ? isSubcontractor
            ? `Chờ PM bổ sung thông tin (${missingCount} mục)`
            : `Chờ PM/GS bổ sung thông tin (${missingCount} mục)`
          : 'Chờ PM/GS bổ sung thông tin',
      statusTone: 'rose',
    };
  }

  // Special status: PM/GS has submitted supplemental info -> back to Purchasing
  if (po.proposalStatus === 'READY_FOR_PO' && po.status === 'DRAFT') {
    const isPr = isPurchaseOrderInPrStage(po, paymentRequests);
    return {
      poState: 'active',
      contractState: fin.needsContract ? 'pending' : 'na',
      contractLabel: fin.needsContract ? contractLabel : 'HĐ',
      dnttState: po.isPaidFromAdvance ? 'na' : 'pending',
      statusText: isPr
        ? 'Đã bổ sung — Chờ Purchasing bấm ⚡ Tạo PO'
        : 'Đã bổ sung — Chờ Purchasing xử lý',
      statusTone: 'sky',
    };
  }

  // Stage 1: Phiếu Yêu Cầu Đặt Hàng (PR) chờ Purchasing tiếp nhận & bấm ⚡ Tạo PO
  if (isPurchaseOrderInPrStage(po, paymentRequests)) {
    return {
      poState: 'active',
      contractState: fin.needsContract ? 'pending' : 'na',
      contractLabel: fin.needsContract ? contractLabel : 'HĐ',
      dnttState: po.isPaidFromAdvance ? 'na' : 'pending',
      statusText: 'YÊU CẦU MỚI · Chờ Purchasing tiếp nhận',
      statusTone: 'amber',
    };
  }

  const poState: ThreeStepState =
    po.status === 'COMPLETED' && Boolean(po.directorApproval) ? 'done' : 'active';

  let contractState: ThreeStepState = 'na';
  if (fin.needsContract) {
    if (
      po.contractStatus === 'COMPLETED' ||
      contractRev === 'APPROVED_FOR_PRINT' ||
      contractRev === 'PENDING_ACCOUNTANT'
    ) {
      contractState = 'done';
    } else if (contractRev === 'RETURNED_TO_PURCHASING') {
      contractState = 'warning';
    } else if (po.status === 'COMPLETED') {
      contractState = 'active';
    } else {
      contractState = 'pending';
    }
  }

  let dnttState: ThreeStepState = 'pending';
  if (po.isPaidFromAdvance) {
    dnttState = 'na';
  } else if (allPaid) {
    dnttState = 'done';
  } else if (anyPaid || anyCompletedDntt) {
    dnttState = 'active';
  } else if (poReqs.some((r) => Boolean(r.returnedReason))) {
    dnttState = 'warning';
  }

  // Overall status text
  if (po.isPaidFromAdvance) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState,
      statusText:
        po.status === 'COMPLETED'
          ? 'Đã chi từ tạm ứng (Đã lưu PO)'
          : 'PO Đề xuất (Tạm ứng công trường)',
      statusTone: po.status === 'COMPLETED' ? 'emerald' : 'amber',
    };
  }
  if (allPaid) {
    return {
      poState: 'done',
      contractState: fin.needsContract ? 'done' : 'na',
      contractLabel,
      dnttState: 'done',
      statusText: po.directorApproval
        ? 'Đã thanh toán hoàn tất'
        : 'Đã thanh toán · Chờ GĐ duyệt PO (APPROVED)',
      statusTone: po.directorApproval ? 'emerald' : 'amber',
    };
  }
  if (anyReadyForPaymentDntt) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState: 'active',
      statusText: 'Giám đốc đã APPROVED ĐNTT · Chờ Kế toán đi tiền',
      statusTone: 'emerald',
    };
  }
  if (anyWaitingDirectorDntt) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState: 'active',
      statusText: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền',
      statusTone: 'amber',
    };
  }
  if (anyWaitingAccountantDntt) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState: 'active',
      statusText: 'Purchasing đã ký ĐNTT · Chờ Kế toán ký xác nhận',
      statusTone: 'sky',
    };
  }
  if (anyPaid) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState: 'active',
      statusText: 'Đã chi một phần · Còn đợt chờ TT',
      statusTone: 'sky',
    };
  }
  if (contractRev === 'RETURNED_TO_PURCHASING') {
    return {
      poState,
      contractState: 'warning',
      contractLabel,
      dnttState,
      statusText: 'Kế toán trả lại Hợp đồng',
      statusTone: 'rose',
    };
  }
  if (po.proposalOrigin === 'DRAFT_FROM_PROPOSAL' && po.status === 'DRAFT') {
    return {
      poState: 'active',
      contractState,
      contractLabel,
      dnttState,
      statusText: 'PO Đề xuất mới · Chờ Purchasing kiểm tra',
      statusTone: 'amber',
    };
  }
  if (po.status === 'DRAFT') {
    return {
      poState: 'active',
      contractState,
      contractLabel,
      dnttState,
      statusText: 'Bản nháp PO · Chờ hoàn tất',
      statusTone: 'amber',
    };
  }
  if (!po.directorApproval) {
    return {
      poState: 'active',
      contractState,
      contractLabel,
      dnttState: 'pending',
      statusText: 'Chờ Giám đốc duyệt PO (APPROVED)',
      statusTone: 'amber',
    };
  }
  if (fin.needsContract && contractState !== 'done') {
    return {
      poState: 'done',
      contractState: 'active',
      contractLabel,
      dnttState,
      statusText: `Đã lập PO · Chờ hoàn tất ${contractLabel}`,
      statusTone: 'amber',
    };
  }
  return {
    poState: 'done',
    contractState,
    contractLabel,
    dnttState: 'active',
    statusText: 'Đã duyệt PO · Sẵn sàng lập ĐNTT',
    statusTone: 'amber',
  };
}

function normalizePartnerKey(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export interface PartnerGroupedDocuments {
  pos: PurchaseOrder[];
  contracts: PurchaseOrder[];
  paymentRequests: PaymentRequest[];
}

/**
 * Gom toàn bộ chứng từ (PO gốc + PO phát sinh, HĐ gốc + Phụ lục, ĐNTT theo đợt)
 * của cùng 1 đối tác/hồ sơ để hiển thị trong Khay 3 cột chứng từ nằm ngang.
 */
export function groupPartnerPosAndDocs(
  project: Project,
  opts: {
    primaryPoId?: string | null;
    linkedContractorId?: string | null;
    partnerName?: string | null;
  }
): PartnerGroupedDocuments {
  const allPos = project.purchaseOrders ?? [];
  const allReqs = project.paymentRequests ?? [];
  const targetKey = normalizePartnerKey(opts.partnerName || '');

  const primaryPo = opts.primaryPoId
    ? allPos.find((p) => p.id === opts.primaryPoId) ?? null
    : null;
  const rootPoId = primaryPo?.parentPoId || primaryPo?.id || null;

  const matchedPos = allPos.filter((p) => {
    if (opts.primaryPoId && p.id === opts.primaryPoId) return true;
    if (rootPoId && (p.id === rootPoId || p.parentPoId === rootPoId)) return true;
    if (
      opts.linkedContractorId &&
      p.linkedContractorId &&
      p.linkedContractorId === opts.linkedContractorId
    ) {
      return true;
    }
    if (!opts.primaryPoId && targetKey && normalizePartnerKey(p.partnerName) === targetKey) {
      return true;
    }
    return false;
  });

  // Sort: original POs first, then addenda by date
  matchedPos.sort((a, b) => {
    if (Boolean(a.isAddendum) !== Boolean(b.isAddendum)) {
      return a.isAddendum ? 1 : -1;
    }
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });

  const poIds = new Set(matchedPos.map((p) => p.id));
  const contracts = matchedPos.filter((p) => computePoFinancials(p).needsContract);
  const paymentRequests = allReqs
    .filter((r) => poIds.has(r.poId))
    .sort((a, b) => (a.installmentOrder ?? 0) - (b.installmentOrder ?? 0));

  return { pos: matchedPos, contracts, paymentRequests };
}
