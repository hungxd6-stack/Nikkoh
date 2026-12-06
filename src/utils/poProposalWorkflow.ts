import {
  PaymentRequest,
  PoPartnerType,
  Project,
  PurchaseOrder,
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

  const effectivePreTax = isLabor
    ? laborSummary?.totalGross ?? Math.round((Number(input.preTaxAmount) || 0) / 0.9)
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
    linkedAdvanceId: input.isPaidFromAdvance ? input.linkedAdvanceId : undefined,
    proposalOrigin: 'DRAFT_FROM_PROPOSAL',
    proposalStatus: 'PENDING_PURCHASING',
    proposalSubmittedById: input.submittedById,
    proposalSubmittedByName: input.submittedByName,
    proposalSubmittedAt: new Date().toISOString(),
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
  const anyCompletedDntt = poReqs.some((r) => r.status === 'COMPLETED');

  // Special status: Purchasing requested missing info from PM/GS
  if (po.proposalStatus === 'NEEDS_INFO') {
    return {
      poState: 'warning',
      contractState: fin.needsContract ? 'pending' : 'na',
      contractLabel: fin.needsContract ? contractLabel : 'HĐ',
      dnttState: po.isPaidFromAdvance ? 'na' : 'pending',
      statusText: 'Chờ PM/GS bổ sung thông tin',
      statusTone: 'rose',
    };
  }

  const poState: ThreeStepState =
    po.status === 'COMPLETED' ? 'done' : 'active';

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
      statusText: 'Đã thanh toán hoàn tất',
      statusTone: 'emerald',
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
  if (anyCompletedDntt) {
    return {
      poState,
      contractState,
      contractLabel,
      dnttState: 'active',
      statusText: 'Đã gửi Kế toán · Chờ đi tiền',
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
    statusText: 'Đã đủ PO/HĐ · Chờ gửi ĐNTT',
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
