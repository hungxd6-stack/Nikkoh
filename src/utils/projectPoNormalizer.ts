import {
  ContractReviewStatus,
  PaymentRequest,
  PoPartnerType,
  PoPaymentInstallment,
  Project,
  PurchaseOrder,
} from '../types/nikkoh';
import { mapPartnerTypeToPoCategory } from './purchaseOrders';
import { syncPaymentRequestsWithPurchaseOrders } from './paymentRequests';
import { syncConstructionAdvancesToSiteAdvances } from './siteSupervisorWorkflow';

function normalizePartnerType(raw: unknown): PoPartnerType {
  if (raw === 'SUPPLIER' || raw === 'LABOR' || raw === 'SUBCONTRACTOR') {
    return raw;
  }
  const str = String(raw ?? '').toLowerCase();
  if (str.includes('vật tư') || str.includes('cung cấp') || str.includes('supplier')) {
    return 'SUPPLIER';
  }
  if (str.includes('nhân công') || str.includes('tổ thợ') || str.includes('labor')) {
    return 'LABOR';
  }
  return 'SUBCONTRACTOR';
}

function normalizeInstallments(raw: unknown, poId: string): PoPaymentInstallment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Partial<PoPaymentInstallment>;
    return {
      ...obj,
      id: obj.id || `${poId}-inst-${idx + 1}`,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label : `Đợt ${idx + 1}`,
      percent: Number.isFinite(Number(obj.percent)) ? Number(obj.percent) : 0,
      amount: Number.isFinite(Number(obj.amount)) ? Math.round(Number(obj.amount)) : 0,
      dueCondition: typeof obj.dueCondition === 'string' ? obj.dueCondition : '',
      isPaid: Boolean(obj.isPaid),
    };
  });
}

/**
 * PHẦN 0: Cơ chế tự động tương thích và chuyển đổi dữ liệu cũ cho tất cả dự án đang thực hiện trên Supabase.
 * - Đọc toàn bộ contractors, purchaseOrders, paymentRequests, fieldPoProposals, siteAdvances, expenses hiện có.
 * - Tự động điền giá trị mặc định an toàn cho mọi trường mới (`poCategory`, `purchasingSentAt`,
 *   `accountantSentAt`, `contractApprovedForPrint`, `contractReviewStatus`, `paymentStages`...)
 *   để tuyệt đối không bao giờ lỗi `undefined` hay trắng màn hình trên các dự án đang chạy.
 */
export function normalizeProjectPOAndContracts(project: Project): Project {
  const contractors = Array.isArray(project.contractors) ? project.contractors : [];
  const rawPos = Array.isArray(project.purchaseOrders) ? project.purchaseOrders : [];
  const rawReqs = Array.isArray(project.paymentRequests) ? project.paymentRequests : [];
  const fieldPoProposals = Array.isArray(project.fieldPoProposals)
    ? project.fieldPoProposals
    : [];
  const siteAdvances = Array.isArray(project.siteAdvances) ? project.siteAdvances : [];
  const expenses = Array.isArray(project.expenses) ? project.expenses : [];
  const kt02Entries = Array.isArray(project.kt02Entries) ? project.kt02Entries : [];

  const contractorById = new Map(contractors.map((c) => [c.id, c]));
  const proposalById = new Map(fieldPoProposals.map((p) => [p.id, p]));

  const reqsByPoId = new Map<string, PaymentRequest[]>();
  for (const r of rawReqs) {
    if (!r || !r.poId) continue;
    const list = reqsByPoId.get(r.poId) ?? [];
    list.push(r);
    reqsByPoId.set(r.poId, list);
  }

  const normalizedPos: PurchaseOrder[] = rawPos
    .filter((po): po is PurchaseOrder => Boolean(po && typeof po === 'object' && po.id))
    .map((po) => {
      const partnerType = normalizePartnerType(po.partnerType);
      const poCategory = po.poCategory || mapPartnerTypeToPoCategory(partnerType);
      const installments = normalizeInstallments(
        Array.isArray(po.installments) && po.installments.length > 0
          ? po.installments
          : po.paymentStages,
        po.id
      );

      const linkedProposal = po.linkedFieldProposalId
        ? proposalById.get(po.linkedFieldProposalId)
        : undefined;
      const linkedContractor = po.linkedContractorId
        ? contractorById.get(po.linkedContractorId)
        : undefined;
      const linkedReqs = reqsByPoId.get(po.id) ?? [];

      const fallbackCreated =
        po.createdAt ||
        (po.poDate ? `${po.poDate}T08:00:00.000Z` : new Date().toISOString());

      const purchasingSentAt =
        po.purchasingSentAt ||
        linkedProposal?.createdAt ||
        linkedContractor?.sentToPurchasingAt ||
        fallbackCreated;

      const firstSentDntt = linkedReqs.find(
        (r) => r.accountantSentAt || r.completedAt || r.status === 'COMPLETED' || r.status === 'PAID'
      );

      const accountantSentAt =
        po.accountantSentAt ||
        po.contractSubmittedToAccountantAt ||
        firstSentDntt?.accountantSentAt ||
        firstSentDntt?.completedAt ||
        undefined;

      const contractStatus = po.contractStatus === 'COMPLETED' ? 'COMPLETED' : 'DRAFT';

      let contractReviewStatus: ContractReviewStatus;
      let contractApprovedForPrint: boolean;
      if (po.contractReviewStatus) {
        contractReviewStatus = po.contractReviewStatus;
        contractApprovedForPrint =
          typeof po.contractApprovedForPrint === 'boolean'
            ? po.contractApprovedForPrint
            : po.contractReviewStatus === 'APPROVED_FOR_PRINT';
      } else if (typeof po.contractApprovedForPrint === 'boolean') {
        contractApprovedForPrint = po.contractApprovedForPrint;
        contractReviewStatus = po.contractApprovedForPrint
          ? 'APPROVED_FOR_PRINT'
          : contractStatus === 'COMPLETED'
          ? 'PENDING_ACCOUNTANT'
          : 'DRAFT';
      } else if (contractStatus === 'COMPLETED') {
        // Legacy projects with already-completed contracts remain printable immediately
        contractReviewStatus = 'APPROVED_FOR_PRINT';
        contractApprovedForPrint = true;
      } else {
        contractReviewStatus = 'DRAFT';
        contractApprovedForPrint = false;
      }

      return {
        ...po,
        poNumber: po.poNumber || `PO-${po.id}`,
        revision: Number.isFinite(Number(po.revision)) ? Number(po.revision) : 0,
        poDate: po.poDate || fallbackCreated.slice(0, 10),
        partnerType,
        poCategory,
        partnerCode: po.partnerCode || 'NCC',
        partnerName: po.partnerName || linkedContractor?.name || 'Đối tác',
        partnerAttention: po.partnerAttention || '',
        partnerAddress: po.partnerAddress || '',
        partnerEmail: po.partnerEmail || '',
        partnerMobile: po.partnerMobile || '',
        partnerTaxCode: po.partnerTaxCode || (partnerType === 'LABOR' ? po.partnerIdCard || '' : ''),
        partnerDob: po.partnerDob ?? po.hdgktgData?.partyBDob ?? '',
        refText: po.refText || '',
        workScope: po.workScope || linkedContractor?.trade || '',
        laborWorkItems: Array.isArray(po.laborWorkItems) ? po.laborWorkItems : undefined,
        laborTotalNet: typeof po.laborTotalNet === 'number' ? po.laborTotalNet : undefined,
        laborTncnTax: typeof po.laborTncnTax === 'number' ? po.laborTncnTax : undefined,
        laborTotalGross: typeof po.laborTotalGross === 'number' ? po.laborTotalGross : undefined,
        preTaxAmount: Number.isFinite(Number(po.preTaxAmount)) ? Number(po.preTaxAmount) : 0,
        vatPercent: Number.isFinite(Number(po.vatPercent)) ? Number(po.vatPercent) : 0,
        contractNumber: po.contractNumber || '',
        installments,
        paymentStages: installments,
        bankAccountNumber: po.bankAccountNumber || '',
        bankName: po.bankName || '',
        bankAccountHolder: po.bankAccountHolder || '',
        startDate: po.startDate || po.poDate || project.startDate || '',
        endDate: po.endDate || project.endDate || '',
        warrantyMode: po.warrantyMode || 'RETENTION',
        warrantyRetentionPercent: Number.isFinite(Number(po.warrantyRetentionPercent))
          ? Number(po.warrantyRetentionPercent)
          : 5,
        warrantyMonths: Number.isFinite(Number(po.warrantyMonths))
          ? Number(po.warrantyMonths)
          : 12,
        status:
          po.status === 'COMPLETED'
            ? 'COMPLETED'
            : po.status === 'CANCELLED'
            ? 'CANCELLED'
            : 'DRAFT',
        postCompletionEditedFields: Array.isArray(po.postCompletionEditedFields)
          ? po.postCompletionEditedFields
          : [],
        poRevisions: Array.isArray(po.poRevisions) ? po.poRevisions : undefined,
        lastAdjustedFields: Array.isArray(po.lastAdjustedFields)
          ? po.lastAdjustedFields
          : undefined,
        contractStatus,
        contractPostCompletionEditedFields: Array.isArray(po.contractPostCompletionEditedFields)
          ? po.contractPostCompletionEditedFields
          : [],
        contractReviewStatus,
        contractApprovedForPrint,
        purchasingSentAt,
        accountantSentAt,
        editHistory: Array.isArray(po.editHistory) ? po.editHistory : [],
        inlineAddendums: Array.isArray(po.inlineAddendums)
          ? po.inlineAddendums.map((add) => ({
              ...add,
              editHistory: Array.isArray(add.editHistory) ? add.editHistory : undefined,
              editedFields: Array.isArray(add.editedFields) ? add.editedFields : undefined,
            }))
          : po.inlineAddendums,
        missingFields:
          Array.isArray(po.missingFields) && po.missingFields.length > 0
            ? po.missingFields
            : Array.isArray(po.missingInfoRequest?.fields) &&
              (po.proposalStatus === 'NEEDS_SUPPLEMENT' || po.proposalStatus === 'NEEDS_INFO')
            ? po.missingInfoRequest!.fields
            : po.missingFields,
        supplementNote:
          po.supplementNote !== undefined
            ? po.supplementNote
            : po.missingInfoRequest?.note,
        supplementRequestedBy:
          po.supplementRequestedBy !== undefined
            ? po.supplementRequestedBy
            : po.missingInfoRequest?.requestedByName,
        supplementRequestedById:
          po.supplementRequestedById !== undefined
            ? po.supplementRequestedById
            : po.missingInfoRequest?.requestedById,
        supplementRequestedAt:
          po.supplementRequestedAt !== undefined
            ? po.supplementRequestedAt
            : po.missingInfoRequest?.requestedAt,
        missingInfoRequest:
          po.missingInfoRequest ??
          (Array.isArray(po.missingFields) && po.missingFields.length > 0
            ? {
                fields: po.missingFields,
                note: po.supplementNote ?? '',
                requestedById: po.supplementRequestedById ?? '',
                requestedByName: po.supplementRequestedBy ?? 'Purchasing',
                requestedAt: po.supplementRequestedAt ?? fallbackCreated,
                resolvedAt: po.supplementResolvedAt,
                resolvedByName: po.supplementResolvedByName,
              }
            : undefined),
        createdById: po.createdById || project.createdById || 'u-admin',
        createdByName: po.createdByName || 'Hệ thống',
        createdByRole: po.createdByRole || 'PURCHASING',
        createdAt: fallbackCreated,
        updatedAt: po.updatedAt || fallbackCreated,
      };
    });

  const normalizedReqs: PaymentRequest[] = rawReqs
    .filter((r): r is PaymentRequest => Boolean(r && typeof r === 'object' && r.id))
    .map((r) => ({
      ...r,
      postCompletionEditedFields: Array.isArray(r.postCompletionEditedFields)
        ? r.postCompletionEditedFields
        : [],
      poSyncedFields: Array.isArray(r.poSyncedFields) ? r.poSyncedFields : [],
      editHistory: Array.isArray(r.editHistory) ? r.editHistory : [],
      accountantSentAt:
        r.accountantSentAt ||
        (r.status === 'COMPLETED' || r.status === 'PAID' ? r.completedAt || r.updatedAt : undefined),
      purchasingSentAt: r.purchasingSentAt || r.createdAt,
    }));

  const baseProject: Project = {
    ...project,
    contractors,
    purchaseOrders: normalizedPos,
    paymentRequests: normalizedReqs,
    fieldPoProposals,
    siteAdvances,
    expenses,
    kt02Entries,
  };
  const syncedSiteAdvances = syncConstructionAdvancesToSiteAdvances(baseProject);
  const preSyncedProject: Project = {
    ...baseProject,
    siteAdvances: syncedSiteAdvances,
  };

  // Run ĐNTT synchronization cleanly so legacy POs automatically expose valid PaymentRequests
  const synced = syncPaymentRequestsWithPurchaseOrders(preSyncedProject);

  // Backfill PO.accountantSentAt if any linked ĐNTT was already sent to Accountant
  const reqsByPoAfterSync = new Map<string, PaymentRequest[]>();
  for (const r of synced.paymentRequests) {
    const list = reqsByPoAfterSync.get(r.poId) ?? [];
    list.push(r);
    reqsByPoAfterSync.set(r.poId, list);
  }

  const finalPos = synced.purchaseOrders.map((po) => {
    const poReqs = reqsByPoAfterSync.get(po.id) ?? [];
    const sentReq = poReqs.find(
      (r) => r.status === 'COMPLETED' || r.status === 'PAID' || r.accountantSentAt
    );
    const accountantSentAt =
      po.accountantSentAt ||
      po.contractSubmittedToAccountantAt ||
      sentReq?.accountantSentAt ||
      sentReq?.completedAt;
    return {
      ...po,
      paymentStages: po.installments,
      accountantSentAt,
    };
  });

  const poByIdAfterSync = new Map(finalPos.map((po) => [po.id, po]));
  const finalReqs: PaymentRequest[] = synced.paymentRequests.map((r) => {
    const linkedPo = poByIdAfterSync.get(r.poId);
    return {
      ...r,
      purchasingSentAt: r.purchasingSentAt || linkedPo?.purchasingSentAt || r.createdAt,
      accountantSentAt:
        r.accountantSentAt ||
        (r.status === 'COMPLETED' || r.status === 'PAID'
          ? r.completedAt || r.updatedAt
          : undefined),
    };
  });

  return {
    ...preSyncedProject,
    purchaseOrders: finalPos,
    paymentRequests: finalReqs,
  };
}
