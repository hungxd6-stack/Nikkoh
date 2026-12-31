import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  ExternalLink,
  FileCheck2,
  FileText,
  HardHat,
  Landmark,
  Loader2,
  Lock,
  Plus,
  Receipt,
  Search,
  Upload,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  ExpenseCategory,
  ExpenseItem,
  Kt02Category,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  PaymentRequest,
  Project,
  PurchaseOrder,
  SiteAdvanceRequest,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateExpenseAfterTax,
  calculateProjectFinancials,
  getLocalDateStr,
  isExpenseActiveRecord,
} from '../../utils/calculations';
import { calculateLockedPoTaxBreakdown } from '../../utils/poTaxFormula';
import { computePoFinancials, resolveLaborTncnRateForPo } from '../../utils/purchaseOrders';
import { listPoVaultDocs } from '../../utils/projectProgress';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { ConfirmPaymentRequestPaidPayload } from '../../utils/paymentRequests';
import {
  canApproveAsDirector,
  DnttPoLimitEvaluation,
  evaluateDnttPoLimit,
} from '../../utils/documentApprovals';
import {
  DisburseSiteAdvancePayload,
  listUnmatchedSettlementAttachments,
  resolveSiteAdvancePettySpent,
} from '../../utils/siteSupervisorWorkflow';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { ProjectBankReceiptDropzone } from '../bank-receipt-import/ProjectBankReceiptDropzone';

export type AccountantLedgerTab =
  | 'PENDING_QUEUE'
  | 'PO_VENDORS'
  | 'SITE_ADVANCES'
  | 'INTERNAL_OVERHEAD';

type InternalCostPresetKey =
  | 'INVOICE_FEE'
  | 'HOSPITALITY'
  | 'COMMISSION'
  | 'MANAGEMENT_BUILDING'
  | 'BANK_INTEREST';

const INTERNAL_COST_PRESETS: Array<{
  key: InternalCostPresetKey;
  label: string;
  category: ExpenseCategory;
  tagPrefix: string;
}> = [
  {
    key: 'INVOICE_FEE',
    label: 'Phí xử lý hóa đơn',
    category: 'Phí xử lý hóa đơn',
    tagPrefix: '[Phí xử lý hóa đơn]',
  },
  {
    key: 'HOSPITALITY',
    label: 'Tiếp khách / Ngoại giao',
    category: 'Chi phí ngoại giao',
    tagPrefix: '[Tiếp khách / Ngoại giao]',
  },
  {
    key: 'COMMISSION',
    label: 'Chi phí hoa hồng',
    category: 'Chi phí quản lý / Chi phí ngoài không hóa đơn',
    tagPrefix: '[Chi phí hoa hồng]',
  },
  {
    key: 'MANAGEMENT_BUILDING',
    label: 'Quản lý / Tòa nhà / Bảo hiểm',
    category: 'Chi phí quản lý',
    tagPrefix: '[Quản lý / Tòa nhà / Bảo hiểm]',
  },
  {
    key: 'BANK_INTEREST',
    label: 'Lãi vay ngân hàng',
    category: 'Chi phí khác',
    tagPrefix: '[Lãi vay ngân hàng]',
  },
];

function normalizeVendorKey(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getPoVaultDocs(project: Project, poId: string): Array<{
  category: string;
  fileName: string;
  fileUrl: string;
}> {
  return listPoVaultDocs(project, poId);
}

export interface AccountantUnifiedLedgerProps {
  project: Project;
  allProjects: Project[];
  currentUser: UserAccount;
  onOpenPoWorkspace: (opts: {
    poId: string;
    initialTab?: 'PO' | 'CONTRACT' | 'DNTT' | 'ADDENDUMS';
    installmentId?: string | null;
  }) => void;
  onJumpToPurchaseOrdersTab?: (
    target?: string | { poId?: string; contractorId?: string; paymentRequestId?: string }
  ) => void;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: {
      id?: string;
      category: Kt02Category;
      vendorName: string;
      workScope: string;
      preTaxAmount: number;
      vatPercent: number;
      tncnPercent: number;
      variationAmount: number;
      hasWarrantyRetention: boolean;
      warrantyPercent: number;
      note?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmPaymentRequestPaid?: (
    projectId: string,
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; remainderPaymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; remainderPaymentRequest?: PaymentRequest };
  onAccountantApprovePaymentRequestPrint?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    projectId: string,
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDisburseSiteAdvance?: (
    projectId: string,
    advanceId: string,
    payload: DisburseSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReconcileSiteAdvance?: (
    projectId: string,
    advanceId: string,
    action:
      | 'CONFIRM_SURPLUS_RETURNED'
      | 'PM_APPROVE_OVERAGE'
      | 'CONFIRM_OVERAGE_PAID'
      | 'CONFIRM_EXACT_SETTLED',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantCheckTh3Docs?: (
    projectId: string,
    expenseId: string,
    decision: 'NEED_MORE_DOCS' | 'SUBMIT_DNTT_TO_DIRECTOR',
    payload: {
      reason?: string;
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onFinalizeOtherExpense?: (
    projectId: string,
    expenseId: string,
    payload: {
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
      voucherNo?: string;
      completedDate?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

type PendingQueueItem =
  | {
      kind: 'DNTT';
      id: string;
      title: string;
      subtitle: string;
      requester: string;
      dateStr: string;
      amount: number;
      poId?: string;
      request: PaymentRequest;
      attachments: Array<{ name: string; url: string }>;
      limitEval: DnttPoLimitEvaluation;
      requiresDirectorOverride: boolean;
      missingRequiredContract: boolean;
    }
  | {
      kind: 'SITE_ADVANCE';
      id: string;
      title: string;
      subtitle: string;
      requester: string;
      dateStr: string;
      amount: number;
      advance: SiteAdvanceRequest;
      attachments: Array<{ name: string; url: string }>;
    }
  | {
      kind: 'OUTSIDE_EXPENSE';
      id: string;
      title: string;
      subtitle: string;
      requester: string;
      dateStr: string;
      amount: number;
      expense: ExpenseItem;
      attachments: Array<{ name: string; url: string }>;
    };

export const AccountantUnifiedLedger: React.FC<AccountantUnifiedLedgerProps> = ({
  project,
  allProjects,
  currentUser,
  onOpenPoWorkspace,
  onJumpToPurchaseOrdersTab,
  onAddExpense,
  onKt02AddInstallment,
  onKt02AccountantUpsert,
  onConfirmPaymentRequestPaid,
  onAccountantReturnPaymentRequest,
  onDisburseSiteAdvance,
  onReconcileSiteAdvance,
  onAccountantCheckTh3Docs,
  onFinalizeOtherExpense,
}) => {
  const canAccountantAct =
    currentUser.role === 'ACCOUNTANT' || currentUser.role === 'SUPER_ADMIN';
  const todayStr = getLocalDateStr();

  const [activeTab, setActiveTab] = useState<AccountantLedgerTab>('PENDING_QUEUE');
  const [searchTerm, setSearchTerm] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Inline payment confirmation strip state (for Pending Queue)
  const [payingItemKey, setPayingItemKey] = useState<string | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payDateInput, setPayDateInput] = useState(todayStr);
  const [payVoucherInput, setPayVoucherInput] = useState('');
  const [payReceiptUrl, setPayReceiptUrl] = useState('');
  const [payReceiptName, setPayReceiptName] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  // Inline return strip state
  const [returningKey, setReturningKey] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');

  // Site advance final spent override per advance ID
  const [advanceFinalSpentMap, setAdvanceFinalSpentMap] = useState<Record<string, string>>({});

  // Expandable PO / Variation child rows in Tab 2
  const [expandedVendorKeys, setExpandedVendorKeys] = useState<Record<string, boolean>>({});
  const toggleVendorExpand = (key: string) => {
    setExpandedVendorKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Tab 4: Internal overhead form
  const [showAddInternalForm, setShowAddInternalForm] = useState(false);
  const [internalPreset, setInternalPreset] = useState<InternalCostPresetKey>('INVOICE_FEE');
  const [internalDesc, setInternalDesc] = useState('');
  const [internalPreTax, setInternalPreTax] = useState('');
  const [internalVat, setInternalVat] = useState('0');
  const [internalDate, setInternalDate] = useState(todayStr);
  const [internalNote, setInternalNote] = useState('');
  const [internalAttachment, setInternalAttachment] = useState<{ name: string; url: string } | null>(
    null
  );
  const [internalUploading, setInternalUploading] = useState(false);

  const financials = useMemo(() => calculateProjectFinancials(project), [project]);

  // ============================================================================
  // TAB 1: CHỜ KẾ TOÁN XỬ LÝ (ĐNTT Purchasing + Hoàn ứng + Chi ngoài đã duyệt)
  // ============================================================================
  const pendingQueueItems = useMemo<PendingQueueItem[]>(() => {
    const list: PendingQueueItem[] = [];

    for (const req of project.paymentRequests ?? []) {
      if (req.status === 'COMPLETED' || req.status === 'APPROVED_WAITING_PAYMENT') {
        const linkedPo = (project.purchaseOrders ?? []).find((p) => p.id === req.poId);
        const vaultDocs = linkedPo ? getPoVaultDocs(project, linkedPo.id) : [];
        const attachments: Array<{ name: string; url: string }> = vaultDocs.map((d) => ({
          name: d.fileName,
          url: d.fileUrl,
        }));
        if (linkedPo?.refAttachmentUrl) {
          attachments.push({
            name: linkedPo.refAttachmentName || 'Báo giá / Căn cứ PO',
            url: linkedPo.refAttachmentUrl,
          });
        }
        const limitEval = evaluateDnttPoLimit(project, req);
        const poGross = linkedPo ? computePoFinancials(linkedPo).totalAmount : 0;
        const hasSignedContract = vaultDocs.some(
          (d) => d.category === 'SIGNED_CONTRACT' && !d.fileName.startsWith('[PLHĐ]')
        );
        const missingRequiredContract =
          Boolean(linkedPo) &&
          poGross > 5_000_000 &&
          !linkedPo?.skipContract &&
          !hasSignedContract;
        const requiresDirectorOverride =
          !limitEval.poApproved ||
          (limitEval.isOverPoLimit && !req.directorApproval) ||
          missingRequiredContract;
        list.push({
          kind: 'DNTT',
          id: `dntt-${req.id}`,
          title: `ĐNTT ${req.requestNumber || req.installmentLabel} · ${req.partnerName}`,
          subtitle: `${linkedPo?.poNumber || 'PO'} — ${req.installmentLabel || 'Đợt thanh toán'}`,
          requester: req.createdByName || 'Purchasing',
          dateStr: req.requestDate || todayStr,
          amount: Number(req.actualPaymentAmount || req.requestedAmount || 0),
          poId: req.poId,
          request: req,
          attachments,
          limitEval,
          requiresDirectorOverride,
          missingRequiredContract,
        });
      }
    }

    for (const adv of project.siteAdvances ?? []) {
      if (
        adv.status === 'APPROVED_WAITING_ACCOUNTANT' ||
        adv.status === 'SETTLEMENT_SUBMITTED'
      ) {
        const atts = [
          ...(adv.requestAttachments ?? []),
          ...(adv.settlementAttachments ?? []),
        ].map((a) => ({ name: a.name, url: a.url }));
        const spent = resolveSiteAdvancePettySpent(adv);
        list.push({
          kind: 'SITE_ADVANCE',
          id: `adv-${adv.id}`,
          title:
            adv.status === 'APPROVED_WAITING_ACCOUNTANT'
              ? `Giải ngân Tạm ứng ${adv.code} · ${adv.createdByName}`
              : `Hoàn ứng công trường ${adv.code} · ${adv.createdByName}`,
          subtitle: adv.description,
          requester: adv.createdByName,
          dateStr: adv.neededDate || adv.createdAt.slice(0, 10),
          amount:
            adv.status === 'SETTLEMENT_SUBMITTED' && spent > 0
              ? spent
              : adv.requestedAmount,
          advance: adv,
          attachments: atts,
        });
      }
    }

    for (const exp of project.expenses ?? []) {
      if (!isExpenseActiveRecord(exp)) continue;
      const wf = exp.workflowStatus;
      const waitingAcc =
        wf === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
        wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
        wf === 'PENDING_ACCOUNTANT_DOC_CHECK' ||
        wf === 'APPROVED_WAITING_REIMBURSEMENT_PAY';
      if (waitingAcc) {
        const atts: Array<{ name: string; url: string }> = [];
        if (exp.attachmentUrl) {
          atts.push({ name: exp.attachmentName || 'Chứng từ đính kèm', url: exp.attachmentUrl });
        }
        for (const a of exp.receiptAttachments ?? []) {
          atts.push({ name: a.name, url: a.url });
        }
        list.push({
          kind: 'OUTSIDE_EXPENSE',
          id: `exp-${exp.id}`,
          title: `Chi ngoài đã duyệt · ${exp.category}`,
          subtitle: exp.description,
          requester: exp.enteredBy,
          dateStr: exp.date || todayStr,
          amount: calculateExpenseAfterTax(exp) || exp.preTaxAmount || 0,
          expense: exp,
          attachments: atts,
        });
      }
    }

    return list.sort((a, b) => String(b.dateStr).localeCompare(String(a.dateStr)));
  }, [project, todayStr]);

  // ============================================================================
  // TAB 2: THẦU PHỤ & TỔ THỢ (PO GỘP PHÁT SINH — TÁCH BẠCH NET vs THUẾ VAT/TNCN)
  // ============================================================================
  const vendorPoRows = useMemo(() => {
    interface PoChildSummary {
      po: PurchaseOrder;
      isVariation: boolean;
      netPartner: number;
      stateTax: number;
      gross: number;
      paid: number;
      remaining: number;
      isApproved: boolean;
    }
    interface InlineAddendumSummary {
      id: string;
      poId: string;
      poNumber: string;
      title: string;
      preTaxAmount: number;
      vatAmount: number;
      totalAmount: number;
    }

    const groups = new Map<
      string,
      {
        key: string;
        vendorName: string;
        partnerType: PurchaseOrder['partnerType'];
        pos: PurchaseOrder[];
        poSummaries: PoChildSummary[];
        inlineAddendums: InlineAddendumSummary[];
        netPartnerAmount: number;
        stateTaxAmount: number;
        taxLabel: string;
        grossTotal: number;
        rootBaseGross: number;
        variationGross: number;
        variationCount: number;
        paidTotal: number;
        remainingTotal: number;
        hasContractDoc: boolean;
        hasAcceptanceDoc: boolean;
        hasInvoiceDoc: boolean;
        rootPoId: string;
      }
    >();

    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      const key = normalizeVendorKey(po.partnerName) || po.id;
      const isLabor = po.partnerType === 'LABOR';
      const baseAmt =
        isLabor && typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
          ? po.laborTotalNet
          : po.preTaxAmount;
      const locked = calculateLockedPoTaxBreakdown({
        baseAmount: baseAmt,
        partnerType: po.partnerType,
        vatRatePercent: isLabor ? 0 : po.vatPercent,
        tncnRatePercent: isLabor ? resolveLaborTncnRateForPo(po) : 0,
      });

      const approvedAddendums = (po.inlineAddendums ?? []).filter(
        (a) => a.status === 'APPROVED'
      );
      const addendumPreTax = approvedAddendums.reduce(
        (s, a) => s + (Number(a.preTaxAmount) || 0),
        0
      );
      const addendumTax = approvedAddendums.reduce(
        (s, a) => s + (Number(a.vatAmount) || 0),
        0
      );
      const addendumGross = approvedAddendums.reduce(
        (s, a) => s + (Number(a.totalAmount) || 0),
        0
      );

      // Đối với Tổ thợ (LABOR): Tiền trả đối tác là NET (netAmount), Thuế nộp Nhà nước là TNCN (tncnAmount)
      // Đối với Nhà thầu / NCC (VAT): Tiền trước thuế là netAmount, Thuế GTGT là vatAmount
      const rowNetPartner = locked.netAmount + addendumPreTax;
      const rowStateTax = isLabor
        ? locked.tncnAmount
        : locked.vatAmount + addendumTax;
      const rowGross = locked.grandTotal + addendumGross;

      const paidFromInst = (po.installments ?? []).reduce(
        (s, inst) => s + (inst.isPaid ? Number(inst.amount) || 0 : 0),
        0
      );
      const paidFromDntt = (project.paymentRequests ?? [])
        .filter((r) => r.poId === po.id && r.status === 'PAID')
        .reduce((s, r) => s + Number(r.actualPaymentAmount || r.requestedAmount || 0), 0);
      const rowPaid = Math.max(paidFromInst, paidFromDntt);

      const poSummary: PoChildSummary = {
        po,
        isVariation: Boolean(po.isAddendum),
        netPartner: locked.netAmount,
        stateTax: isLabor ? locked.tncnAmount : locked.vatAmount,
        gross: locked.grandTotal,
        paid: rowPaid,
        remaining: Math.max(0, locked.grandTotal - rowPaid),
        isApproved: Boolean(po.directorApproval),
      };

      const inlineAddSummaries: InlineAddendumSummary[] = approvedAddendums.map((a, idx) => ({
        id: a.id || `${po.id}-add-${idx}`,
        poId: po.id,
        poNumber: po.poNumber,
        title: a.addendumPoNumber || a.workScope || `Phụ lục PS ${String(idx + 1).padStart(2, '0')}`,
        preTaxAmount: Number(a.preTaxAmount) || 0,
        vatAmount: Number(a.vatAmount) || 0,
        totalAmount: Number(a.totalAmount) || 0,
      }));

      const docs = getPoVaultDocs(project, po.id);
      const hasContract =
        po.contractStatus === 'COMPLETED' ||
        po.skipContract ||
        docs.some((d) => d.category === 'SIGNED_CONTRACT');
      const hasAcceptance = docs.some((d) => d.category === 'ACCEPTANCE');
      const hasInvoice =
        isLabor ||
        po.vatPercent === 0 ||
        docs.some(
          (d) =>
            d.category === 'LIQUIDATION_OTHER' ||
            /hoa\s*don|vat|invoice/i.test(d.fileName)
        );

      const isVariationPo = Boolean(po.isAddendum);
      const addedRootGross = isVariationPo ? 0 : locked.grandTotal;
      const addedVarGross = (isVariationPo ? locked.grandTotal : 0) + addendumGross;
      const addedVarCount = (isVariationPo ? 1 : 0) + approvedAddendums.length;

      const existing = groups.get(key);
      if (existing) {
        existing.pos.push(po);
        existing.poSummaries.push(poSummary);
        existing.inlineAddendums.push(...inlineAddSummaries);
        existing.netPartnerAmount += rowNetPartner;
        existing.stateTaxAmount += rowStateTax;
        existing.grossTotal += rowGross;
        existing.rootBaseGross += addedRootGross;
        existing.variationGross += addedVarGross;
        existing.variationCount += addedVarCount;
        existing.paidTotal += rowPaid;
        existing.remainingTotal = Math.max(0, existing.grossTotal - existing.paidTotal);
        existing.hasContractDoc = existing.hasContractDoc && hasContract;
        existing.hasAcceptanceDoc = existing.hasAcceptanceDoc || hasAcceptance;
        existing.hasInvoiceDoc = existing.hasInvoiceDoc || hasInvoice;
        if (!po.isAddendum && existing.poSummaries[0]?.isVariation) {
          existing.rootPoId = po.id;
        }
      } else {
        groups.set(key, {
          key,
          vendorName: po.partnerName,
          partnerType: po.partnerType,
          pos: [po],
          poSummaries: [poSummary],
          inlineAddendums: inlineAddSummaries,
          netPartnerAmount: rowNetPartner,
          stateTaxAmount: rowStateTax,
          taxLabel: isLabor
            ? `Thuế TNCN ${resolveLaborTncnRateForPo(po)}% nộp hộ`
            : po.vatPercent > 0
            ? `VAT ${po.vatPercent}%`
            : 'Không VAT',
          grossTotal: rowGross,
          rootBaseGross: addedRootGross,
          variationGross: addedVarGross,
          variationCount: addedVarCount,
          paidTotal: rowPaid,
          remainingTotal: Math.max(0, rowGross - rowPaid),
          hasContractDoc: hasContract,
          hasAcceptanceDoc: hasAcceptance,
          hasInvoiceDoc: hasInvoice,
          rootPoId: po.id,
        });
      }
    }

    return Array.from(groups.values())
      .map((row) => ({
        ...row,
        poSummaries: [...row.poSummaries].sort((a, b) => {
          if (a.isVariation !== b.isVariation) return a.isVariation ? 1 : -1;
          return String(a.po.createdAt || '').localeCompare(String(b.po.createdAt || ''));
        }),
      }))
      .sort((a, b) => b.remainingTotal - a.remainingTotal);
  }, [project]);

  // ============================================================================
  // TAB 3: TẠM ỨNG & HOÀN ỨNG CÔNG TRƯỜNG
  // ============================================================================
  const siteAdvancesList = useMemo(
    () =>
      [...(project.siteAdvances ?? [])].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      ),
    [project.siteAdvances]
  );

  // ============================================================================
  // TAB 4: CHI PHÍ QUẢN LÝ, HÓA ĐƠN, HOA HỒNG & LÃI VAY
  // ============================================================================
  const internalOverheadExpenses = useMemo(
    () =>
      (project.expenses ?? [])
        .filter((e) => isExpenseActiveRecord(e))
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    [project.expenses]
  );

  const normalizedSearch = normalizeVendorKey(searchTerm);

  const filteredPendingQueue = useMemo(() => {
    if (!normalizedSearch) return pendingQueueItems;
    return pendingQueueItems.filter((it) =>
      normalizeVendorKey(`${it.title} ${it.subtitle} ${it.requester}`).includes(normalizedSearch)
    );
  }, [pendingQueueItems, normalizedSearch]);

  const filteredVendorRows = useMemo(() => {
    if (!normalizedSearch) return vendorPoRows;
    return vendorPoRows.filter((row) =>
      normalizeVendorKey(
        `${row.vendorName} ${row.pos.map((p) => `${p.poNumber} ${p.workScope}`).join(' ')}`
      ).includes(normalizedSearch)
    );
  }, [vendorPoRows, normalizedSearch]);

  const filteredSiteAdvances = useMemo(() => {
    if (!normalizedSearch) return siteAdvancesList;
    return siteAdvancesList.filter((a) =>
      normalizeVendorKey(`${a.code} ${a.description} ${a.createdByName}`).includes(normalizedSearch)
    );
  }, [siteAdvancesList, normalizedSearch]);

  const filteredInternalExpenses = useMemo(() => {
    if (!normalizedSearch) return internalOverheadExpenses;
    return internalOverheadExpenses.filter((e) =>
      normalizeVendorKey(`${e.category} ${e.description} ${e.enteredBy}`).includes(normalizedSearch)
    );
  }, [internalOverheadExpenses, normalizedSearch]);

  // Totals for top KPI strip
  const totalPoGross = useMemo(
    () => vendorPoRows.reduce((s, r) => s + r.grossTotal, 0),
    [vendorPoRows]
  );
  const totalPoPaid = useMemo(
    () => vendorPoRows.reduce((s, r) => s + r.paidTotal, 0),
    [vendorPoRows]
  );
  const totalPoRemaining = Math.max(0, totalPoGross - totalPoPaid);

  // ============================================================================
  // ACTION HANDLERS
  // ============================================================================
  const openPayStrip = (item: PendingQueueItem) => {
    setPayingItemKey(item.id);
    setReturningKey(null);
    setPayAmountInput(String(Math.round(item.amount)));
    setPayDateInput(todayStr);
    setPayVoucherInput('');
    setPayReceiptUrl('');
    setPayReceiptName('');
    setFeedback(null);
  };

  const handleUploadPayReceipt = async (file?: File | null) => {
    if (!file) return;
    setUploadingReceipt(true);
    try {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (res.ok && res.publicUrl) {
        setPayReceiptUrl(res.publicUrl);
        setPayReceiptName(file.name);
      } else {
        setFeedback({ type: 'err', text: res.error || 'Chưa tải được ảnh biên lai.' });
      }
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleConfirmPayItem = async (item: PendingQueueItem) => {
    const amountNum = Number(payAmountInput.replace(/[^\d]/g, '')) || item.amount;
    setBusyKey(item.id);
    setFeedback(null);
    try {
      let res: { ok: boolean; error?: string } | void = undefined;
      if (item.kind === 'DNTT') {
        if (item.requiresDirectorOverride) {
          setFeedback({
            type: 'err',
            text: item.missingRequiredContract
              ? 'Khóa chi — PO trên 5 triệu chưa có HĐ đã ký.'
              : 'Khóa chi — hồ sơ chưa đủ điều kiện hoặc đang chờ Giám đốc duyệt.',
          });
          return;
        }
        if (!onConfirmPaymentRequestPaid) {
          setFeedback({ type: 'err', text: 'Chưa kết nối hàm xác nhận thanh toán ĐNTT.' });
          return;
        }
        res = await onConfirmPaymentRequestPaid(project.id, item.request.id, {
          paidDate: payDateInput || todayStr,
          voucherNumber: payVoucherInput.trim() || `UNC-${Date.now().toString().slice(-6)}`,
          paidAmount: amountNum,
        });
      } else if (item.kind === 'SITE_ADVANCE') {
        if (item.advance.status === 'APPROVED_WAITING_ACCOUNTANT') {
          if (!onDisburseSiteAdvance) return;
          res = await onDisburseSiteAdvance(project.id, item.advance.id, {
            disbursedAmount: amountNum,
            disbursedDate: payDateInput || todayStr,
            voucherNumber:
              payVoucherInput.trim() || `TU-${Date.now().toString().slice(-5)}`,
            voucherUrl: payReceiptUrl || undefined,
            voucherName: payReceiptName || undefined,
          });
        } else if (onReconcileSiteAdvance) {
          res = await onReconcileSiteAdvance(
            project.id,
            item.advance.id,
            'CONFIRM_EXACT_SETTLED',
            `Kế toán chốt hoàn ứng ngày ${formatDateVN(payDateInput || todayStr)}`
          );
        }
      } else {
        if (onFinalizeOtherExpense) {
          const uncList: OtherExpenseAttachment[] = payReceiptUrl
            ? [
                {
                  id: `unc-${Date.now()}`,
                  name: payReceiptName || 'Biên lai UNC',
                  url: payReceiptUrl,
                  uploadedAt: new Date().toISOString(),
                  uploadedByName: currentUser.name,
                  kind: 'UNC',
                },
              ]
            : [];
          res = await onFinalizeOtherExpense(project.id, item.expense.id, {
            uncAttachments: uncList,
            voucherNo: payVoucherInput.trim() || undefined,
            completedDate: payDateInput || todayStr,
          });
        }
      }

      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Chưa xác nhận chi được mục này.' });
      } else {
        setFeedback({ type: 'ok', text: `Đã xác nhận chi & ghi nhận biên lai: ${item.title}` });
        setPayingItemKey(null);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmReturnItem = async (item: PendingQueueItem) => {
    const trimmed = returnReason.trim();
    if (!trimmed) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập lý do trả lại hồ sơ.' });
      return;
    }
    setBusyKey(item.id);
    setFeedback(null);
    try {
      let res: { ok: boolean; error?: string } | void = undefined;
      if (item.kind === 'DNTT' && onAccountantReturnPaymentRequest) {
        res = await onAccountantReturnPaymentRequest(project.id, item.request.id, trimmed);
      } else if (item.kind === 'OUTSIDE_EXPENSE' && onAccountantCheckTh3Docs) {
        res = await onAccountantCheckTh3Docs(project.id, item.expense.id, 'NEED_MORE_DOCS', {
          reason: trimmed,
        });
      }
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không trả lại được hồ sơ.' });
      } else {
        setFeedback({ type: 'ok', text: `Đã trả lại hồ sơ kèm lý do: ${item.title}` });
        setReturningKey(null);
        setReturnReason('');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleReconcileAdvance = async (
    adv: SiteAdvanceRequest,
    action: 'CONFIRM_SURPLUS_RETURNED' | 'CONFIRM_OVERAGE_PAID' | 'CONFIRM_EXACT_SETTLED',
    finalSpentNum: number
  ) => {
    if (!onReconcileSiteAdvance) return;
    setBusyKey(`adv-rec-${adv.id}`);
    setFeedback(null);
    try {
      const diff = (adv.disbursedAmount || adv.requestedAmount) - finalSpentNum;
      const note =
        action === 'CONFIRM_SURPLUS_RETURNED'
          ? `Kế toán chốt thực chi ${formatVND(finalSpentNum)} — Đã thu lại tiền thừa ${formatVND(Math.abs(diff))}`
          : action === 'CONFIRM_OVERAGE_PAID'
          ? `Kế toán chốt thực chi ${formatVND(finalSpentNum)} — Lập ĐNTT chi bổ sung phần thiếu ${formatVND(Math.abs(diff))}`
          : `Kế toán chốt quyết toán khớp 100% (${formatVND(finalSpentNum)})`;
      const res = await onReconcileSiteAdvance(project.id, adv.id, action, note);
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Chưa chốt được phiếu hoàn ứng.' });
      } else {
        setFeedback({ type: 'ok', text: note });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddInternalCost = async (e: React.FormEvent) => {
    e.preventDefault();
    const preTax = Number(internalPreTax.replace(/[^\d]/g, '')) || 0;
    const vatPct = Math.max(0, Math.min(20, Number(internalVat) || 0));
    if (!internalDesc.trim() || preTax <= 0) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập nội dung và số tiền chi phí nội bộ.' });
      return;
    }
    const presetObj =
      INTERNAL_COST_PRESETS.find((p) => p.key === internalPreset) ?? INTERNAL_COST_PRESETS[0];
    setBusyKey('add-internal');
    setFeedback(null);
    try {
      const newExpense: ExpenseItem = {
        id: `exp-int-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: presetObj.category,
        description: `${presetObj.tagPrefix} ${internalDesc.trim()}`,
        preTaxAmount: preTax,
        vatPercent: vatPct,
        tncnPercent: 0,
        approvalStatus: canAccountantAct ? 'Đã duyệt' : 'Chờ duyệt',
        enteredBy: currentUser.name,
        enteredById: currentUser.id,
        enteredByRole: currentUser.role,
        attachmentName: internalAttachment?.name || '',
        attachmentUrl: internalAttachment?.url,
        date: internalDate || todayStr,
        note: internalNote.trim() || undefined,
        workflowStatus: canAccountantAct ? 'COMPLETED' : 'PENDING_LEADER_APPROVAL',
      };
      const res = await onAddExpense(project.id, newExpense);
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Chưa ghi nhận được chi phí nội bộ.' });
      } else {
        setFeedback({
          type: 'ok',
          text: `Đã ghi nhận ${presetObj.label}: ${formatVND(calculateExpenseAfterTax(newExpense))}`,
        });
        setInternalDesc('');
        setInternalPreTax('');
        setInternalVat('0');
        setInternalNote('');
        setInternalAttachment(null);
        setShowAddInternalForm(false);
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div data-testid="clean-accountant-unified-ledger" className="space-y-4">
      {/* 1. KHUNG KÉO THẢ BIÊN LAI NGÂN HÀNG (GIỮ NGUYÊN 100% CƠ CHẾ ĐỌC & ĐỐI CHIẾU) */}
      <ProjectBankReceiptDropzone
        project={project}
        allProjects={allProjects && allProjects.length > 0 ? allProjects : [project]}
        currentUser={currentUser}
        onAddExpense={onAddExpense}
        onKt02AddInstallment={onKt02AddInstallment}
        onKt02AccountantUpsert={onKt02AccountantUpsert}
        onJumpToPurchaseOrdersTab={onJumpToPurchaseOrdersTab}
        onOpenPoWorkspace={onOpenPoWorkspace}
      />

      {/* 2. THANH 4 CHỈ SỐ TỔNG HỢP CÔNG NỢ & CHI PHÍ (KHÔNG HIỂN THỊ QUỸ THƯỞNG NỘI BỘ) */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] font-semibold text-slate-500">
            Tổng chi phí dự án (Chưa VAT)
          </p>
          <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
            {formatVND(financials.netEffectiveTotalCost)}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            PO đã chốt: {formatVND(totalPoGross)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] font-semibold text-slate-500">Đã thực chi (PO & UNC)</p>
          <p className="text-lg font-extrabold text-emerald-700 tabular-nums mt-0.5">
            {formatVND(totalPoPaid)}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            {totalPoGross > 0 ? `${Math.round((totalPoPaid / totalPoGross) * 100)}%` : '0%'} giá trị PO
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] font-semibold text-slate-500">Công nợ Nhà thầu còn phải trả</p>
          <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
            {formatVND(totalPoRemaining)}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            {vendorPoRows.length} nhà thầu / tổ thợ
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] font-semibold text-slate-500">Hồ sơ chờ Kế toán xử lý</p>
          <p
            className={`text-lg font-extrabold tabular-nums mt-0.5 ${
              pendingQueueItems.length > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {pendingQueueItems.length} hồ sơ
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            ĐNTT · Hoàn ứng · Chi ngoài đã duyệt
          </p>
        </div>
      </div>

      {/* 3. BẢNG PHẲNG CHUẨN EXCEL VỚI 4 THẺ LỌC NHANH */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Toolbar: 4 Filter Tabs + Search + Add Internal Cost */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="acc-tab-pending"
              onClick={() => setActiveTab('PENDING_QUEUE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'PENDING_QUEUE'
                  ? 'bg-rose-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Chờ Kế toán xử lý ({pendingQueueItems.length})
            </button>
            <button
              type="button"
              data-testid="acc-tab-po-vendors"
              onClick={() => setActiveTab('PO_VENDORS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'PO_VENDORS'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Thầu phụ & Tổ thợ ({vendorPoRows.length})
            </button>
            <button
              type="button"
              data-testid="acc-tab-site-advances"
              onClick={() => setActiveTab('SITE_ADVANCES')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'SITE_ADVANCES'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Tạm ứng & Hoàn ứng công trường ({siteAdvancesList.length})
            </button>
            <button
              type="button"
              data-testid="acc-tab-internal"
              onClick={() => setActiveTab('INTERNAL_OVERHEAD')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'INTERNAL_OVERHEAD'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Chi phí quản lý, Hóa đơn, Hoa hồng & Lãi vay ({internalOverheadExpenses.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm nhà thầu, mã PO, nội dung..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 w-52 sm:w-64 focus:outline-none focus:border-blue-600"
              />
            </div>

            {activeTab === 'INTERNAL_OVERHEAD' && canAccountantAct && (
              <button
                type="button"
                data-testid="add-internal-expense-btn"
                onClick={() => setShowAddInternalForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ghi nhận chi phí nội bộ</span>
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-2.5 border-b text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ====================================================================
            VIEW 1: CHỜ KẾ TOÁN XỬ LÝ
        ==================================================================== */}
        {activeTab === 'PENDING_QUEUE' && (
          <div>
            {filteredPendingQueue.length === 0 ? (
              <div className="p-10 text-center space-y-1">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="text-sm font-bold text-slate-900">
                  Không còn hồ sơ chờ Kế toán xử lý
                </p>
                <p className="text-xs text-slate-500">
                  Toàn bộ ĐNTT từ Purchasing, phiếu hoàn ứng công trường và đề nghị chi ngoài đã duyệt đều đã xử lý xong.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <th className="w-[12%] px-3 py-2.5 font-bold">Phân loại / Ngày</th>
                      <th className="w-[30%] px-3 py-2.5 font-bold">Nội dung & Người đề xuất</th>
                      <th className="w-[18%] px-3 py-2.5 font-bold">Chứng từ đính kèm</th>
                      <th className="w-[16%] px-3 py-2.5 font-bold text-right">Số tiền cần chi</th>
                      <th className="w-[24%] px-3 py-2.5 font-bold text-right">Thao tác Kế toán</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredPendingQueue.map((item) => {
                      const isPaying = payingItemKey === item.id;
                      const isReturning = returningKey === item.id;
                      const isBusy = busyKey === item.id;
                      return (
                        <React.Fragment key={item.id}>
                          <tr className="hover:bg-slate-50/70 align-top">
                            <td className="px-3 py-3">
                              <p
                                className={`font-bold ${
                                  item.kind === 'DNTT'
                                    ? 'text-blue-700'
                                    : item.kind === 'SITE_ADVANCE'
                                    ? 'text-amber-700'
                                    : 'text-slate-800'
                                }`}
                              >
                                {item.kind === 'DNTT'
                                  ? 'ĐNTT Purchasing'
                                  : item.kind === 'SITE_ADVANCE'
                                  ? 'Tạm ứng / Hoàn ứng'
                                  : 'Chi ngoài đã duyệt'}
                              </p>
                              <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                                {formatDateVN(item.dateStr)}
                              </p>
                            </td>

                            <td className="px-3 py-3">
                              {item.kind === 'DNTT' && item.poId ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPoWorkspace({
                                      poId: item.poId!,
                                      initialTab: 'DNTT',
                                    })
                                  }
                                  className="text-left font-bold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer"
                                >
                                  {item.title}
                                </button>
                              ) : (
                                <p className="font-bold text-slate-900">{item.title}</p>
                              )}
                              <p className="text-slate-600 mt-0.5 line-clamp-2">{item.subtitle}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Gửi bởi: <strong className="text-slate-700">{item.requester}</strong>
                              </p>
                              {item.kind === 'DNTT' && (
                                <div className="mt-1.5">
                                  {!item.limitEval.poApproved ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold">
                                      <Lock className="w-3 h-3 shrink-0" />
                                      <span>Chờ Giám đốc duyệt PO gốc</span>
                                    </span>
                                  ) : item.missingRequiredContract ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold">
                                      <Lock className="w-3 h-3 shrink-0" />
                                      <span>Khóa chi — Thiếu HĐ đã ký</span>
                                    </span>
                                  ) : item.limitEval.isOverPoLimit && !item.request.directorApproval ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-900 border border-rose-300 text-[10.5px] font-bold">
                                      <AlertTriangle className="w-3 h-3 shrink-0" />
                                      <span>
                                        Vượt hạn mức PO (+{formatVND(item.limitEval.overLimitAmount)}) — Chờ Giám đốc duyệt bổ sung
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                                      <span>
                                        {item.limitEval.isOverPoLimit
                                          ? 'Giám đốc đã duyệt vượt hạn mức — Sẵn sàng chi'
                                          : 'Trong hạn mức PO — Chi thẳng (không cần duyệt lại)'}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="px-3 py-3">
                              {item.attachments.length === 0 ? (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  Chưa có file đính kèm
                                </span>
                              ) : (
                                <div className="space-y-1">
                                  {item.attachments.slice(0, 3).map((att, idx) => (
                                    <a
                                      key={`${item.id}-att-${idx}`}
                                      href={att.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline truncate"
                                    >
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                      <span className="truncate">{att.name}</span>
                                    </a>
                                  ))}
                                </div>
                              )}
                            </td>

                            <td className="px-3 py-3 text-right">
                              <p className="font-extrabold text-slate-900 tabular-nums">
                                {formatVND(item.amount)}
                              </p>
                              {item.kind === 'DNTT' && item.limitEval.approvedPoLimit > 0 && (
                                <p className="text-[10.5px] text-slate-500 tabular-nums mt-0.5">
                                  Hạn mức PO: {formatVND(item.limitEval.approvedPoLimit)}
                                </p>
                              )}
                            </td>

                            <td className="px-3 py-3 text-right">
                              {item.kind === 'DNTT' && item.requiresDirectorOverride ? (
                                <div className="inline-flex flex-col items-end gap-1.5">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                                    <Lock className="w-3.5 h-3.5" />
                                    <span>
                                      {!item.limitEval.poApproved
                                        ? 'Khóa chi — Chờ duyệt PO'
                                        : item.missingRequiredContract
                                        ? 'Khóa chi — Thiếu HĐ đã ký'
                                        : 'Khóa chi — Chờ GĐ duyệt vượt'}
                                    </span>
                                  </span>
                                  {canApproveAsDirector(currentUser) && item.poId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenPoWorkspace({
                                          poId: item.poId!,
                                          initialTab: item.limitEval.poApproved ? 'DNTT' : 'PO',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
                                    >
                                      <span>Mở duyệt ngay</span>
                                    </button>
                                  )}
                                  {canAccountantAct && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setReturningKey(isReturning ? null : item.id);
                                        setPayingItemKey(null);
                                        setReturnReason('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      <CornerUpLeft className="w-3 h-3" />
                                      <span>Trả lại Purchasing</span>
                                    </button>
                                  )}
                                </div>
                              ) : canAccountantAct ? (
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      isPaying ? setPayingItemKey(null) : openPayStrip(item)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                                  >
                                    <Wallet className="w-3.5 h-3.5" />
                                    <span>Xác nhận chi & Gắn biên lai</span>
                                  </button>
                                  {(item.kind === 'DNTT' || item.kind === 'OUTSIDE_EXPENSE') && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setReturningKey(isReturning ? null : item.id);
                                        setPayingItemKey(null);
                                        setReturnReason('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      <CornerUpLeft className="w-3 h-3" />
                                      <span>Trả lại</span>
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  Đang chờ Kế toán xử lý
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Inline Confirm Payment & Attach Bank Receipt Row */}
                          {isPaying && (
                            <tr className="bg-emerald-50/60">
                              <td colSpan={5} className="px-4 py-3">
                                <div className="flex flex-wrap items-end gap-2.5">
                                  <div>
                                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                      Số tiền thực chi (VNĐ)
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={payAmountInput}
                                      onChange={(e) => setPayAmountInput(e.target.value)}
                                      className="w-36 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                      Ngày chuyển khoản
                                    </label>
                                    <input
                                      type="date"
                                      value={payDateInput}
                                      onChange={(e) => setPayDateInput(e.target.value)}
                                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                      Số UNC / Mã giao dịch
                                    </label>
                                    <input
                                      type="text"
                                      value={payVoucherInput}
                                      onChange={(e) => setPayVoucherInput(e.target.value)}
                                      placeholder="VD: FT2612..."
                                      className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                      Ảnh biên lai NH (tùy chọn)
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                                      {uploadingReceipt ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Upload className="w-3.5 h-3.5" />
                                      )}
                                      <span className="max-w-[140px] truncate">
                                        {payReceiptName || 'Tải biên lai'}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/*,.pdf"
                                        className="hidden"
                                        onChange={(e) =>
                                          void handleUploadPayReceipt(e.target.files?.[0])
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div className="flex items-center gap-1.5 ml-auto">
                                    <button
                                      type="button"
                                      onClick={() => setPayingItemKey(null)}
                                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                                    >
                                      Hủy
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleConfirmPayItem(item)}
                                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                      )}
                                      <span>Hoàn tất xác nhận chi</span>
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}

                          {/* Inline Return Reason Row */}
                          {isReturning && (
                            <tr className="bg-rose-50/60">
                              <td colSpan={5} className="px-4 py-2.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={returnReason}
                                    onChange={(e) => setReturnReason(e.target.value)}
                                    placeholder="Nhập lý do trả lại hồ sơ (VD: Thiếu biên bản nghiệm thu, sai số tài khoản)..."
                                    className="flex-1 min-w-[240px] rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setReturningKey(null)}
                                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleConfirmReturnItem(item)}
                                    className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                                  >
                                    Gửi trả lại
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            VIEW 2: THẦU PHỤ & TỔ THỢ (PO GỘP PHÁT SINH — TÁCH BẠCH NET vs THUẾ)
        ==================================================================== */}
        {activeTab === 'PO_VENDORS' && (
          <div className="overflow-x-auto">
            {filteredVendorRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có đơn hàng PO thầu phụ / tổ thợ nào trong dự án.
              </div>
            ) : (
              <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                    <th className="w-[26%] px-3 py-2.5 font-bold">Nhà thầu / Tổ thợ & Mã PO</th>
                    <th className="w-[16%] px-3 py-2.5 font-bold text-right">
                      Trả đối tác (NET / Chưa VAT)
                    </th>
                    <th className="w-[15%] px-3 py-2.5 font-bold text-right">
                      Thuế VAT / TNCN nộp NN
                    </th>
                    <th className="w-[14%] px-3 py-2.5 font-bold text-right">Đã chi trả</th>
                    <th className="w-[14%] px-3 py-2.5 font-bold text-right">Còn lại phải trả</th>
                    <th className="w-[15%] px-3 py-2.5 font-bold text-right">
                      Chứng từ (HĐ / NT / Hóa đơn)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredVendorRows.map((row) => {
                    const hasChildren =
                      row.poSummaries.length > 1 || row.inlineAddendums.length > 0;
                    const isExpanded = Boolean(expandedVendorKeys[row.key]);
                    let varCounter = 0;

                    return (
                      <React.Fragment key={row.key}>
                        <tr className="hover:bg-slate-50/70 align-top">
                          <td className="px-3 py-3">
                            <div className="flex items-start gap-1.5">
                              {hasChildren ? (
                                <button
                                  type="button"
                                  onClick={() => toggleVendorExpand(row.key)}
                                  title="Mở rộng PO Gốc & các PO Phát sinh"
                                  className="mt-0.5 p-0.5 rounded hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-4 shrink-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPoWorkspace({ poId: row.rootPoId, initialTab: 'PO' })
                                    }
                                    className="text-left font-bold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer"
                                  >
                                    {row.vendorName}
                                  </button>
                                  {row.variationCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => toggleVendorExpand(row.key)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-orange-500 to-purple-600 text-white text-[10px] font-extrabold tracking-tight shadow-xs hover:opacity-95 cursor-pointer whitespace-nowrap"
                                    >
                                      <Zap className="w-2.5 h-2.5 shrink-0" />
                                      <span>
                                        +{row.variationCount} PHÁT SINH (+
                                        {formatVND(row.variationGross)})
                                      </span>
                                    </button>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                  {row.pos.map((p) => p.poNumber).join(' + ')}
                                  {row.partnerType === 'LABOR'
                                    ? ' · Tổ thợ nhân công'
                                    : ' · Thầu phụ / NCC'}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            <p className="font-bold text-slate-900">
                              {formatVND(row.netPartnerAmount)}
                            </p>
                            {row.variationCount > 0 ? (
                              <div className="mt-0.5 space-y-0.5 text-[10.5px]">
                                <p className="text-slate-500">
                                  Gốc: {formatVND(row.rootBaseGross)}
                                </p>
                                <p className="font-bold text-orange-600">
                                  Phát sinh: +{formatVND(row.variationGross)}
                                </p>
                              </div>
                            ) : (
                              <p className="text-[10px] font-medium text-slate-500">
                                {row.partnerType === 'LABOR'
                                  ? 'Công NET trả tổ thợ'
                                  : 'Giá trị trước VAT'}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-bold text-amber-800 tabular-nums">
                            {formatVND(row.stateTaxAmount)}
                            <p className="text-[10px] font-medium text-slate-500">
                              {row.taxLabel}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-right font-bold text-emerald-700 tabular-nums">
                            {formatVND(row.paidTotal)}
                          </td>
                          <td className="px-3 py-3 text-right font-extrabold text-slate-900 tabular-nums">
                            {formatVND(row.remainingTotal)}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <div className="flex flex-wrap justify-end gap-1.5 text-[11px] font-bold">
                              <span
                                className={
                                  row.hasContractDoc ? 'text-emerald-700' : 'text-rose-700'
                                }
                              >
                                {row.hasContractDoc ? '✓ HĐ' : '✕ HĐ'}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span
                                className={
                                  row.hasAcceptanceDoc ? 'text-emerald-700' : 'text-amber-700'
                                }
                              >
                                {row.hasAcceptanceDoc ? '✓ NT' : '✕ NT'}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span
                                className={
                                  row.hasInvoiceDoc ? 'text-emerald-700' : 'text-rose-700'
                                }
                              >
                                {row.hasInvoiceDoc ? '✓ Hóa đơn' : '✕ Hóa đơn'}
                              </span>
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Child Rows: PO Gốc + PO Phát sinh + Phụ lục phát sinh */}
                        {isExpanded && hasChildren && (
                          <>
                            {row.poSummaries.map((child) => {
                              if (child.isVariation) varCounter += 1;
                              const childLabel = child.isVariation
                                ? `↳ PO Phát sinh ${String(varCounter).padStart(2, '0')}`
                                : '↳ PO Gốc';
                              return (
                                <tr
                                  key={`child-${child.po.id}`}
                                  className={
                                    child.isVariation
                                      ? 'bg-orange-50/40 hover:bg-orange-50/80'
                                      : 'bg-slate-50/70 hover:bg-slate-100/70'
                                  }
                                >
                                  <td className="pl-8 pr-3 py-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenPoWorkspace({
                                            poId: child.po.id,
                                            initialTab: 'PO',
                                          })
                                        }
                                        className={`font-bold text-[11px] hover:underline cursor-pointer ${
                                          child.isVariation
                                            ? 'text-orange-700'
                                            : 'text-slate-800'
                                        }`}
                                      >
                                        {childLabel} · {child.po.poNumber}
                                      </button>
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                          child.isApproved
                                            ? 'bg-emerald-100 text-emerald-800'
                                            : 'bg-amber-100 text-amber-800'
                                        }`}
                                      >
                                        {child.isApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                                      </span>
                                    </div>
                                    {child.po.workScope && (
                                      <p className="text-[10.5px] text-slate-500 truncate mt-0.5">
                                        {child.po.workScope}
                                      </p>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-right font-semibold text-slate-800 tabular-nums text-[11px]">
                                    {formatVND(child.netPartner)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-semibold text-amber-700 tabular-nums text-[11px]">
                                    {formatVND(child.stateTax)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums text-[11px]">
                                    {formatVND(child.paid)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-bold text-slate-900 tabular-nums text-[11px]">
                                    {formatVND(child.remaining)}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenPoWorkspace({
                                          poId: child.po.id,
                                          initialTab: 'DNTT',
                                        })
                                      }
                                      className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                                    >
                                      Mở ĐNTT
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                            {row.inlineAddendums.map((add, aIdx) => (
                              <tr
                                key={`inline-add-${add.id}`}
                                className="bg-purple-50/40 hover:bg-purple-50/80"
                              >
                                <td className="pl-8 pr-3 py-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPoWorkspace({
                                        poId: add.poId,
                                        initialTab: 'ADDENDUMS',
                                      })
                                    }
                                    className="font-bold text-[11px] text-purple-800 hover:underline cursor-pointer"
                                  >
                                    ↳ Phụ lục PS {String(aIdx + 1).padStart(2, '0')} · {add.title}
                                  </button>
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                    Đã duyệt
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right font-semibold text-purple-900 tabular-nums text-[11px]">
                                  +{formatVND(add.preTaxAmount)}
                                </td>
                                <td className="px-3 py-2 text-right font-semibold text-amber-700 tabular-nums text-[11px]">
                                  +{formatVND(add.vatAmount)}
                                </td>
                                <td className="px-3 py-2 text-right text-slate-400 text-[11px]">
                                  Gộp thanh toán
                                </td>
                                <td className="px-3 py-2 text-right font-bold text-purple-900 tabular-nums text-[11px]">
                                  +{formatVND(add.totalAmount)}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPoWorkspace({
                                        poId: add.poId,
                                        initialTab: 'ADDENDUMS',
                                      })
                                    }
                                    className="text-[11px] font-bold text-purple-700 hover:underline cursor-pointer"
                                  >
                                    Xem phụ lục
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ====================================================================
            VIEW 3: TẠM ỨNG & HOÀN ỨNG CÔNG TRƯỜNG (CHỐT THỪA / THIẾU)
        ==================================================================== */}
        {activeTab === 'SITE_ADVANCES' && (
          <div className="divide-y divide-slate-200">
            {filteredSiteAdvances.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có khoản tạm ứng công trường nào từ Giám sát / PM.
              </div>
            ) : (
              filteredSiteAdvances.map((adv) => {
                const disbursed = adv.disbursedAmount || adv.requestedAmount;
                const reportedSpent = resolveSiteAdvancePettySpent(adv);
                const expenseLines = adv.expenseItems ?? [];
                const unmatchedFiles = listUnmatchedSettlementAttachments(adv);
                const rawInput =
                  advanceFinalSpentMap[adv.id] !== undefined
                    ? advanceFinalSpentMap[adv.id]
                    : String(reportedSpent || disbursed);
                const finalSpent = Number(rawInput.replace(/[^\d]/g, '')) || 0;
                const diff = disbursed - finalSpent; // > 0: thừa tiền, < 0: thiếu tiền
                const isBusy = busyKey === `adv-rec-${adv.id}`;
                const photos = adv.settlementAttachments ?? [];

                return (
                  <div key={adv.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs">
                          <HardHat className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span className="font-bold text-slate-900">{adv.code}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{adv.createdByName}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-500 tabular-nums">
                            Ngày cần: {formatDateVN(adv.neededDate)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 mt-1">{adv.description}</p>
                        {photos.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            {photos.map((ph) => (
                              <a
                                key={ph.id}
                                href={ph.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                              >
                                <FileText className="w-3 h-3" />
                                <span>{ph.name}</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="text-right tabular-nums text-xs shrink-0 space-y-0.5">
                        <p className="text-slate-500">
                          Đã tạm ứng: <strong className="text-slate-900">{formatVND(disbursed)}</strong>
                        </p>
                        <p className="text-slate-500">
                          Bảng kê đã nộp: <strong className="text-slate-900">{formatVND(reportedSpent)}</strong>
                        </p>
                        <p
                          className={`font-bold ${
                            adv.status === 'SETTLED'
                              ? 'text-emerald-700'
                              : adv.status === 'SETTLEMENT_SUBMITTED'
                              ? 'text-blue-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {adv.status === 'PENDING_PM_APPROVAL'
                            ? 'Chờ PM duyệt'
                            : adv.status === 'APPROVED_WAITING_ACCOUNTANT'
                            ? 'Chờ Kế toán giải ngân'
                            : adv.status === 'DISBURSED_OPEN'
                            ? 'Đã giải ngân · Chờ nộp hóa đơn'
                            : adv.status === 'SETTLEMENT_SUBMITTED'
                            ? 'Đã nộp hóa đơn · Chờ Kế toán chốt'
                            : adv.status === 'SETTLED'
                            ? 'Đã quyết toán xong'
                            : 'Đã từ chối'}
                        </p>
                      </div>
                    </div>

                    {expenseLines.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                        {expenseLines.map((line) => (
                          <div key={line.id} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900">{line.description || 'Khoản chi lẻ'}</p>
                              <p className="text-slate-500 tabular-nums">{formatDateVN(line.date)}</p>
                              {line.receiptUrl ? (
                                <a
                                  href={line.receiptUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 mt-0.5 text-[11px] font-semibold text-blue-700 hover:underline"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>{line.receiptName || 'Xem chứng từ'}</span>
                                </a>
                              ) : (
                                <p className="mt-0.5 text-[11px] font-semibold text-amber-700">Chưa có chứng từ</p>
                              )}
                            </div>
                            <span className="font-bold text-slate-900 tabular-nums shrink-0">
                              {formatVND(line.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {unmatchedFiles.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <p className="font-bold">File đã upload nhưng chưa có dòng chi</p>
                        <div className="mt-1 flex flex-wrap gap-2">
                          {unmatchedFiles.map((file) => (
                            <a
                              key={file.id}
                              href={file.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                            >
                              <FileText className="w-3 h-3" />
                              <span>{file.name}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {canAccountantAct && adv.status === 'SETTLEMENT_SUBMITTED' && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-end justify-between gap-3">
                        <div className="flex flex-wrap items-end gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              Kế toán chốt số thực chi cuối cùng (VNĐ)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={rawInput}
                              onChange={(e) =>
                                setAdvanceFinalSpentMap((prev) => ({
                                  ...prev,
                                  [adv.id]: e.target.value,
                                }))
                              }
                              className="w-44 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 tabular-nums"
                            />
                          </div>
                          <div className="text-xs pb-1.5 tabular-nums">
                            {diff > 0 ? (
                              <span className="font-bold text-emerald-700">
                                Thừa tiền cần thu lại: {formatVND(diff)}
                              </span>
                            ) : diff < 0 ? (
                              <span className="font-bold text-rose-700">
                                Thiếu tiền cần chi bổ sung: {formatVND(Math.abs(diff))}
                              </span>
                            ) : (
                              <span className="font-bold text-slate-700">Khớp số tiền tạm ứng</span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0">
                          {diff > 0 ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReconcileAdvance(
                                  adv,
                                  'CONFIRM_SURPLUS_RETURNED',
                                  finalSpent
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Xác nhận đã nhận tiền thừa</span>
                            </button>
                          ) : diff < 0 ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReconcileAdvance(adv, 'CONFIRM_OVERAGE_PAID', finalSpent)
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              <span>Lập ĐNTT chi bổ sung ({formatVND(Math.abs(diff))})</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReconcileAdvance(
                                  adv,
                                  'CONFIRM_EXACT_SETTLED',
                                  finalSpent
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Chốt hoàn ứng khớp 100%</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ====================================================================
            VIEW 4: CHI PHÍ QUẢN LÝ, HÓA ĐƠN, HOA HỒNG & LÃI VAY
        ==================================================================== */}
        {activeTab === 'INTERNAL_OVERHEAD' && (
          <div>
            {showAddInternalForm && canAccountantAct && (
              <form
                onSubmit={handleAddInternalCost}
                className="p-4 bg-slate-50 border-b border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-900">
                    Ghi nhận chi phí nội bộ dự án (Phí hóa đơn · Tiếp khách · Hoa hồng · Quản lý · Lãi vay)
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowAddInternalForm(false)}
                    className="text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Nhóm chi phí nội bộ
                    </label>
                    <select
                      value={internalPreset}
                      onChange={(e) =>
                        setInternalPreset(e.target.value as InternalCostPresetKey)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                    >
                      {INTERNAL_COST_PRESETS.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Diễn giải chi tiết
                    </label>
                    <input
                      type="text"
                      value={internalDesc}
                      onChange={(e) => setInternalDesc(e.target.value)}
                      placeholder="VD: Phí quản lý BQL tháng 12 / Lãi vay giải ngân đợt 2..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Số tiền chưa VAT
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={internalPreTax}
                      onChange={(e) => setInternalPreTax(e.target.value)}
                      placeholder="VD: 5000000"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-1">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      VAT (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={internalVat}
                      onChange={(e) => setInternalVat(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Ngày chứng từ
                    </label>
                    <input
                      type="date"
                      value={internalDate}
                      onChange={(e) => setInternalDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 flex-1">
                    <input
                      type="text"
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="Ghi chú số hóa đơn / người thụ hưởng..."
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer">
                      {internalUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>{internalAttachment?.name || 'Đính kèm chứng từ'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={async (ev) => {
                          const f = ev.target.files?.[0];
                          if (!f) return;
                          setInternalUploading(true);
                          try {
                            const res = await uploadFileToNikkohStorage(f, 'expenses', project.id);
                            if (res.ok && res.publicUrl) {
                              setInternalAttachment({ name: f.name, url: res.publicUrl });
                            }
                          } finally {
                            setInternalUploading(false);
                          }
                        }}
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busyKey === 'add-internal'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Lưu vào sổ chi phí</span>
                  </button>
                </div>
              </form>
            )}

            {filteredInternalExpenses.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có khoản chi phí quản lý, hóa đơn, hoa hồng hoặc lãi vay nào được ghi nhận.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <th className="w-[12%] px-3 py-2.5 font-bold">Ngày</th>
                      <th className="w-[22%] px-3 py-2.5 font-bold">Nhóm chi phí</th>
                      <th className="w-[32%] px-3 py-2.5 font-bold">Diễn giải & Chứng từ</th>
                      <th className="w-[12%] px-3 py-2.5 font-bold text-right">Chưa VAT</th>
                      <th className="w-[12%] px-3 py-2.5 font-bold text-right">Tổng sau thuế</th>
                      <th className="w-[10%] px-3 py-2.5 font-bold text-right">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredInternalExpenses.map((exp) => {
                      const total = calculateExpenseAfterTax(exp);
                      const isApproved =
                        exp.approvalStatus === 'Đã duyệt' || exp.workflowStatus === 'COMPLETED';
                      const isRejected =
                        exp.approvalStatus === 'Từ chối' || exp.workflowStatus === 'REJECTED';
                      return (
                        <tr key={exp.id} className="hover:bg-slate-50/70 align-top">
                          <td className="px-3 py-2.5 text-slate-600 tabular-nums">
                            {formatDateVN(exp.date)}
                          </td>
                          <td className="px-3 py-2.5 font-bold text-slate-900">
                            {exp.category}
                            <p className="text-[11px] font-normal text-slate-500">
                              {exp.enteredBy}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="text-slate-900">{exp.description}</p>
                            {exp.attachmentUrl && (
                              <a
                                href={exp.attachmentUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline mt-0.5"
                              >
                                <FileCheck2 className="w-3 h-3" />
                                <span>{exp.attachmentName || 'Xem chứng từ'}</span>
                              </a>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-800 tabular-nums">
                            {formatVND(exp.preTaxAmount)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 tabular-nums">
                            {formatVND(total)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold">
                            <span
                              className={
                                isRejected
                                  ? 'text-rose-700'
                                  : isApproved
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }
                            >
                              {isRejected ? 'Từ chối' : isApproved ? 'Đã ghi sổ' : 'Chờ duyệt'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
