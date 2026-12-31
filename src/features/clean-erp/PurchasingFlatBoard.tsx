import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  IdCard,
  Loader2,
  Plus,
  Search,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  FieldPoProposal,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { calculateProjectFinancials, getLocalDateStr } from '../../utils/calculations';
import { calculateLockedPoTaxBreakdown } from '../../utils/poTaxFormula';
import { needsFormalContract, resolveLaborTncnRateForPo } from '../../utils/purchaseOrders';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { updateDuAnDirect } from '../../services/nikkohStore';
import { extractCccdFromImages } from '../../services/cccdOcrService';
import { listPoVaultDocs } from '../../utils/projectProgress';
import {
  resolvePoWorkflowCustody,
  resolveProposalCustody,
  type PoWorkflowCustody,
} from '../../utils/poWorkflowCustody';
import {
  VendorDossierWorkspace,
  type VendorDossierModel,
} from './VendorDossierWorkspace';
import type { InlineAddendumUpsertPayload } from '../../utils/poInlineAddendums';
import {
  buildPoWorkbookSheets,
  findPoWorkbookSheet,
  sheetsForVendor,
  type PoWorkbookSheet,
} from '../../utils/poWorkbookSheets';

import type { MissingInfoFieldKey } from '../../utils/poProposalWorkflow';

export type PurchasingBoardFilter = 'MY_TASKS' | 'ALL' | 'DUE_OR_MISSING_DOCS';

export interface PurchasingBoardOpenAction {
  mode:
    | 'CREATE_PO'
    | 'EDIT_PO'
    | 'CREATE_FROM_PROPOSAL'
    | 'CREATE_FROM_CONTRACTOR'
    | 'CREATE_VARIATION'
    | 'DNTT'
    | 'CONTRACT';
  poId?: string;
  proposalId?: string;
  contractorId?: string;
}

export interface PurchasingFlatBoardProps {
  project: Project;
  allProjects: Project[];
  currentUser: UserAccount;
  isExecutiveMode?: boolean;
  isReadOnlyBoard?: boolean;
  onOpenPoWorkspace: (action: PurchasingBoardOpenAction) => void;
  onQuickCreatePoFromFieldProposal?: (
    projectId: string,
    proposalId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onUpsertPurchaseOrder?: (
    projectId: string,
    payload: import('../../utils/purchaseOrders').UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onUpsertPaymentRequest?: (
    projectId: string,
    requestId: string,
    updates: import('../../utils/paymentRequests').UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePurchaseOrderTier?: (
    projectId: string,
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestPoMissingInfo?: (
    projectId: string,
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveInlineAddendumByDirector?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  users?: UserAccount[];
  companyLogoUrl?: string;
  onCompletePurchaseOrder?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePaymentRequestTier?: (
    projectId: string,
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePaymentRequestPrint?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    projectId: string,
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaymentRequestPaid?: (
    projectId: string,
    requestId: string,
    payload: import('../../utils/paymentRequests').ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: import('../../types/nikkoh').PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: import('../../types/nikkoh').PaymentRequest;
      };
  onUpdateLinkedContract?: (
    projectId: string,
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: import('../../types/nikkoh').HdtcContractData;
      hdgktgData?: import('../../types/nikkoh').HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpsertInlineAddendum?: (
    projectId: string,
    rootPoId: string,
    payload: InlineAddendumUpsertPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  focusPoId?: string | null;
  focusPaymentRequestId?: string | null;
  focusInstallmentId?: string | null;
  focusPreferDntt?: boolean;
  focusNonce?: number;
  onCreateAdHocPaymentRequest?: (
    projectId: string,
    poId: string,
    payload: import('../../utils/paymentRequests').CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        paymentRequest?: import('../../types/nikkoh').PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        paymentRequest?: import('../../types/nikkoh').PaymentRequest;
      };
}

type DocSlotKey = 'HD' | 'PLHD' | 'NT' | 'TL' | 'PXK';

interface StoredPoDocItem {
  id: string;
  category: 'SIGNED_CONTRACT' | 'ACCEPTANCE' | 'LIQUIDATION_OTHER';
  fileName: string;
  fileUrl: string;
  uploadedAt: string;
  uploadedByName: string;
}

interface SinglePoMetrics {
  po: PurchaseOrder;
  baseGrossTotal: number;
  inlineAddendumsTotal: number;
  inlineAddendumsCount: number;
  grossTotal: number;
  netTotal: number;
  taxAmount: number;
  taxLabel: string;
  isLabor: boolean;
  laborNetPortion: number;
  laborTncnPortion: number;
  paidAmount: number;
  remainingAmount: number;
  paidNetLabor: number;
  paidTncnLabor: number;
  deliveryDate?: string;
  deliveryStatus: 'OK' | 'SOON' | 'OVERDUE' | 'NONE';
  daysToDelivery: number | null;
  docs: Record<DocSlotKey, StoredPoDocItem[]>;
  missingRequiredDocs: boolean;
  missingDocLabels: string[];
  isWaitingDirectorApproval: boolean;
  pendingAddendumId?: string;
  executiveStatusLabel: string;
  needsAction: boolean;
  nextActionLabel: string;
  nextActionBtnClass: string;
  nextActionMode: PurchasingBoardOpenAction['mode'] | 'SETTLEMENT_MODAL' | 'NONE';
  waitingLabel: string;
  custody: PoWorkflowCustody;
}

interface FlatBoardRow {
  rowKey: string;
  kind: 'INCOMING_PROPOSAL' | 'UNLINKED_CONTRACTOR' | 'VENDOR_GROUP';
  codeSummary: string;
  partnerTypeLabel: string;
  vendorName: string;
  scopeSummary: string;
  deliveryDate?: string;
  deliveryStatus: 'OK' | 'SOON' | 'OVERDUE' | 'NONE';
  daysToDelivery: number | null;
  rootBaseAmount: number;
  variationAmount: number;
  variationCount: number;
  grossTotal: number;
  netTotal: number;
  taxLabel: string;
  isLabor: boolean;
  laborNetPortion: number;
  laborTncnPortion: number;
  paidAmount: number;
  remainingAmount: number;
  paidNetLabor: number;
  paidTncnLabor: number;
  missingRequiredDocs: boolean;
  missingDocLabels: string[];
  isWaitingDirectorApproval: boolean;
  pendingApprovalPo?: PurchaseOrder;
  pendingAddendumId?: string;
  executiveStatusLabel: string;
  needsMyAction: boolean;
  nextActionLabel: string;
  nextActionBtnClass: string;
  nextActionMode: PurchasingBoardOpenAction['mode'] | 'SETTLEMENT_MODAL' | 'NONE';
  waitingLabel: string;
  custody: PoWorkflowCustody;
  rootPo?: PurchaseOrder;
  primaryBasePo?: PurchaseOrder;
  proposal?: FieldPoProposal;
  contractor?: ProjectContractor;
  members: SinglePoMetrics[];
}

function normalizeVendorGroupKey(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function inferSlotFromFileName(name: string): {
  category: StoredPoDocItem['category'];
  prefix?: string;
} {
  const norm = normalizeVendorGroupKey(name);
  if (norm.includes('thanh ly') || norm.includes('bbtl') || norm.includes('quyet toan')) {
    return { category: 'LIQUIDATION_OTHER' };
  }
  if (norm.includes('nghiem thu') || norm.includes('bbnt')) {
    return { category: 'ACCEPTANCE' };
  }
  if (norm.includes('phu luc') || norm.includes('plhd') || norm.includes('phat sinh')) {
    return { category: 'SIGNED_CONTRACT', prefix: '[PLHĐ]' };
  }
  if (norm.includes('phieu xuat') || norm.includes('pxk') || norm.includes('xuat kho')) {
    return { category: 'LIQUIDATION_OTHER', prefix: '[PXK]' };
  }
  return { category: 'SIGNED_CONTRACT' };
}

function getPoPartnerTypeLabel(po: PurchaseOrder): string {
  if (po.partnerType === 'LABOR') return 'Tổ thợ / Nhân công';
  if (po.partnerType === 'SUBCONTRACTOR') return 'Thầu phụ';
  if (po.partnerType === 'SUPPLIER') return 'Vật tư / NCC';
  return 'Nhà cung cấp';
}

export const PurchasingFlatBoard: React.FC<PurchasingFlatBoardProps> = ({
  project,
  allProjects,
  currentUser,
  isExecutiveMode = false,
  isReadOnlyBoard = false,
  onOpenPoWorkspace,
  onQuickCreatePoFromFieldProposal,
  onUpsertPurchaseOrder,
  onUpsertPaymentRequest,
  onApprovePurchaseOrderTier,
  onRequestPoMissingInfo,
  onApproveInlineAddendumByDirector,
  users = [],
  companyLogoUrl,
  onCompletePurchaseOrder,
  onCompletePaymentRequest,
  onApprovePaymentRequestTier,
  onAccountantApprovePaymentRequestPrint,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onCreateAdHocPaymentRequest,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onUpsertInlineAddendum,
  focusPoId = null,
  focusPaymentRequestId = null,
  focusInstallmentId = null,
  focusPreferDntt = false,
  focusNonce = 0,
}) => {
  const isStaffPurchasingMode = !isExecutiveMode && !isReadOnlyBoard;
  const [filterMode, setFilterMode] = useState<PurchasingBoardFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [docSheetKind, setDocSheetKind] = useState<
    'CONTRACT' | 'ADDENDUM' | 'PXK' | 'RECEIPT' | 'ACCEPTANCE' | null
  >(null);
  const [dragOverPoId, setDragOverPoId] = useState<string | null>(null);
  const [uploadingPoId, setUploadingPoId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Executive inline approval / return reason state
  const [busyPoId, setBusyPoId] = useState<string | null>(null);
  const [returningPoId, setReturningPoId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');

  // Settlement choice modal (Chốt Quyết toán PLHĐ / PO Phát sinh / Thanh lý)
  const [settlementTargetPo, setSettlementTargetPo] = useState<PurchaseOrder | null>(null);

  // Historical unit price lookup modal
  const [showPriceHistoryModal, setShowPriceHistoryModal] = useState(false);
  const [priceHistoryQuery, setPriceHistoryQuery] = useState('');

  // CCCD-to-MST scanner modal
  const [showCccdModal, setShowCccdModal] = useState(false);
  const [cccdTargetPo, setCccdTargetPo] = useState<PurchaseOrder | null>(null);
  const [cccdScanning, setCccdScanning] = useState(false);
  const [cccdResult, setCccdResult] = useState<{
    fullName: string;
    idNumber: string;
    dob: string;
    address: string;
    personalTaxCode: string;
  }>({
    fullName: '',
    idNumber: '',
    dob: '',
    address: '',
    personalTaxCode: '',
  });

  // Load persisted contract doc vault per PO
  const readDocVault = (): Record<string, StoredPoDocItem[]> => {
    const merged: Record<string, StoredPoDocItem[]> = {};
    const fromHeader = (
      project.sampleHeader as { _contractDocVault?: Record<string, StoredPoDocItem[]> } | undefined
    )?._contractDocVault;
    if (fromHeader && typeof fromHeader === 'object') {
      Object.assign(merged, fromHeader);
    }
    try {
      const raw = window.localStorage.getItem(`nikkoh_po_doc_vault_${project.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, StoredPoDocItem[]>;
        if (parsed && typeof parsed === 'object') {
          for (const [poId, list] of Object.entries(parsed)) {
            if (Array.isArray(list)) merged[poId] = list;
          }
        }
      }
    } catch {
      // ignore storage error
    }
    for (const po of project.purchaseOrders ?? []) {
      const unified = listPoVaultDocs(project, po.id) as StoredPoDocItem[];
      if (unified.length === 0) continue;
      const existing = merged[po.id] ?? [];
      const seen = new Set(existing.map((d) => `${d.category}|${d.fileName}|${d.fileUrl}`));
      const extra = unified.filter((d) => !seen.has(`${d.category}|${d.fileName}|${d.fileUrl}`));
      if (extra.length > 0) merged[po.id] = [...existing, ...extra];
    }
    return merged;
  };

  const [docVault, setDocVault] = useState<Record<string, StoredPoDocItem[]>>(readDocVault);
  useEffect(() => {
    setDocVault(readDocVault());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, project.sampleHeader]);

  const handleUploadPoDocs = async (
    po: PurchaseOrder,
    files: File[],
    category: StoredPoDocItem['category'],
    prefix?: string
  ) => {
    if (files.length === 0) return;
    setUploadingPoId(po.id);
    setFeedback(null);
    try {
      const added: StoredPoDocItem[] = [];
      for (const file of files) {
        const up = await uploadFileToNikkohStorage(file, 'signed-contracts', project.id);
        const url = up.ok && up.publicUrl ? up.publicUrl : URL.createObjectURL(file);
        const displayName = prefix ? `${prefix} ${file.name}` : file.name;
        added.push({
          id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          category,
          fileName: displayName,
          fileUrl: url,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
        });
      }
      const nextVault: Record<string, StoredPoDocItem[]> = {
        ...docVault,
        [po.id]: [...added, ...(docVault[po.id] ?? [])],
      };
      setDocVault(nextVault);
      try {
        window.localStorage.setItem(
          `nikkoh_po_doc_vault_${project.id}`,
          JSON.stringify(nextVault)
        );
      } catch {
        // ignore storage error
      }
      try {
        await updateDuAnDirect({
          ...project,
          sampleHeader: {
            ...(project.sampleHeader ?? {}),
            _contractDocVault: nextVault,
          } as Project['sampleHeader'],
        });
      } catch {
        // ignore offline write error
      }
      setFeedback({
        type: 'ok',
        text: `Đã đính kèm ${added.length} tệp hồ sơ cho ${po.poNumber}.`,
      });
    } finally {
      setUploadingPoId(null);
    }
  };

  // 3 chỉ số ngân sách mua hàng sạch (tuyệt đối ẩn Doanh thu CĐT, Lợi nhuận, Quỹ thưởng)
  const budgetKpis = useMemo(() => {
    const fin = calculateProjectFinancials(project);
    const matAndSub =
      (project.estimatedSubcontractorCost || 0) + (project.estimatedMaterialCost || 0);
    const approvedBudget = matAndSub > 0 ? matAndSub : Math.max(0, fin.initialBudget || 0);

    let committedTotal = 0;
    let poCount = 0;
    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      poCount += 1;
      const baseAmt =
        po.partnerType === 'LABOR' &&
        typeof po.laborTotalNet === 'number' &&
        po.laborTotalNet > 0
          ? po.laborTotalNet
          : po.preTaxAmount;
      const locked = calculateLockedPoTaxBreakdown({
        baseAmount: baseAmt,
        partnerType: po.partnerType,
        vatRatePercent: po.partnerType === 'LABOR' ? 0 : po.vatPercent,
        tncnRatePercent: po.partnerType === 'LABOR' ? resolveLaborTncnRateForPo(po) : 0,
      });
      const adds = (po.inlineAddendums ?? [])
        .filter((a) => a.status !== 'CANCELLED')
        .reduce((s, a) => s + (Number(a.totalAmount) || 0), 0);
      committedTotal += locked.grandTotal + adds;
    }

    return {
      approvedBudget,
      committedTotal,
      remainingBudget: approvedBudget - committedTotal,
      poCount,
    };
  }, [project]);

  const flatRows = useMemo<FlatBoardRow[]>(() => {
    const todayStr = getLocalDateStr();
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const daysUntil = (iso?: string): number | null => {
      if (!iso) return null;
      const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
      if (!Number.isFinite(ms) || !Number.isFinite(todayMs)) return null;
      return Math.round((ms - todayMs) / 86_400_000);
    };

    const rows: FlatBoardRow[] = [];

    // 1 & 2: Hàng chờ đề xuất / lập PO — hiện cho mọi vai trò để thấy ai đang giữ hồ sơ
    {
      // 1. Đề xuất hiện trường chưa thành PO
      for (const prop of project.fieldPoProposals ?? []) {
        if (
          prop.status !== 'PENDING_PURCHASING' &&
          prop.status !== 'PENDING_PM_APPROVAL' &&
          prop.status !== 'PENDING_PM_ADVANCE_APPROVAL' &&
          prop.status !== 'NEEDS_SUPPLEMENT' &&
          prop.status !== 'PM_REVISION_REQUESTED'
        ) {
          continue;
        }
        if (!isStaffPurchasingMode && prop.linkedPoId) continue;
        const isLabor = prop.targetType === 'LABOR';
        rows.push({
          rowKey: `prop-${prop.id}`,
          kind: 'INCOMING_PROPOSAL',
          codeSummary: 'Y/C ĐÃ DUYỆT',
          partnerTypeLabel: isLabor ? 'Tổ thợ / Nhân công' : 'Vật tư ngoài',
          vendorName: prop.partnerName || 'Chưa rõ đối tác',
          scopeSummary: prop.workScope || 'Đề xuất từ công trường (PM đã duyệt)',
          deliveryDate: undefined,
          deliveryStatus: 'NONE',
          daysToDelivery: null,
          rootBaseAmount: prop.amount || 0,
          variationAmount: 0,
          variationCount: 0,
          grossTotal: prop.amount || 0,
          netTotal: prop.amount || 0,
          taxLabel: isLabor ? 'TNCN 10% dự kiến' : 'Chưa lập PO',
          isLabor,
          laborNetPortion: isLabor ? prop.amount || 0 : 0,
          laborTncnPortion: 0,
          paidAmount: 0,
          remainingAmount: prop.amount || 0,
          paidNetLabor: 0,
          paidTncnLabor: 0,
          missingRequiredDocs: true,
          missingDocLabels: ['Chưa lập PO'],
          isWaitingDirectorApproval: false,
          executiveStatusLabel: resolveProposalCustody(prop).currentStageLabel,
          needsMyAction: isStaffPurchasingMode && prop.status === 'PENDING_PURCHASING',
          nextActionLabel: 'Lập PO ngay',
          nextActionBtnClass: 'bg-slate-900 hover:bg-slate-800 text-white',
          nextActionMode: 'CREATE_FROM_PROPOSAL',
          waitingLabel: resolveProposalCustody(prop).currentStageLabel,
          custody: resolveProposalCustody(prop),
          proposal: prop,
          members: [],
        });
      }

      // 2. Nhà thầu / gói thầu trong danh sách dự toán đã được duyệt chuyển Purchasing nhưng chưa có PO
      const linkedContractorIds = new Set(
        (project.purchaseOrders ?? [])
          .filter((p) => p.status !== 'CANCELLED')
          .map((p) => p.linkedContractorId)
          .filter(Boolean)
      );
      for (const ctr of project.contractors ?? []) {
        if (
          ctr.status === 'Đã hủy bỏ' ||
          ctr.status === 'Dự kiến' ||
          !ctr.name.trim() ||
          linkedContractorIds.has(ctr.id)
        ) {
          continue;
        }
        rows.push({
          rowKey: `ctr-${ctr.id}`,
          kind: 'UNLINKED_CONTRACTOR',
          codeSummary: 'CHƯA LẬP PO',
          partnerTypeLabel: ctr.trade || 'Thầu phụ / Vật tư',
          vendorName: ctr.name,
          scopeSummary: ctr.note || ctr.trade || 'Gói thầu chờ lập PO',
          deliveryDate: undefined,
          deliveryStatus: 'NONE',
          daysToDelivery: null,
          rootBaseAmount: ctr.quotedAmount || 0,
          variationAmount: 0,
          variationCount: 0,
          grossTotal: ctr.quotedAmount || 0,
          netTotal: ctr.quotedAmount || 0,
          taxLabel: 'Chưa chốt thuế PO',
          isLabor: false,
          laborNetPortion: 0,
          laborTncnPortion: 0,
          paidAmount: 0,
          remainingAmount: ctr.quotedAmount || 0,
          paidNetLabor: 0,
          paidTncnLabor: 0,
          missingRequiredDocs: true,
          missingDocLabels: ['Chưa lập PO'],
          isWaitingDirectorApproval: false,
          executiveStatusLabel: 'Chưa lập PO',
          needsMyAction: true,
          nextActionLabel: 'Lập PO ngay',
          nextActionBtnClass: 'bg-slate-900 hover:bg-slate-800 text-white',
          nextActionMode: 'CREATE_FROM_CONTRACTOR',
          waitingLabel: '',
          custody: {
            proposedByName: 'Dự toán dự án',
            proposedByRoleLabel: 'PM',
            poCreatedByName: '',
            currentStageLabel: 'Chờ Purchasing lập PO',
            currentHolderRoleLabel: 'Purchasing',
            currentHolderName: '',
          },
          contractor: ctr,
          members: [],
        });
      }
    }

    // 3. Gom nhóm các PO hiện có theo cùng Nhà cung cấp / Tổ thợ
    const groupedMap = new Map<string, SinglePoMetrics[]>();
    const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');

    for (const po of activePos) {
      const isLabor = po.partnerType === 'LABOR';
      const baseAmt =
        isLabor && typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
          ? po.laborTotalNet
          : po.preTaxAmount;
      const tncnRate = isLabor ? resolveLaborTncnRateForPo(po) : 0;
      const locked = calculateLockedPoTaxBreakdown({
        baseAmount: baseAmt,
        partnerType: po.partnerType,
        vatRatePercent: isLabor ? 0 : po.vatPercent,
        tncnRatePercent: tncnRate,
      });
      const activeInlineAddendums = (po.inlineAddendums ?? []).filter(
        (a) => a.status !== 'CANCELLED'
      );
      const addsTotal = activeInlineAddendums.reduce(
        (s, a) => s + (Number(a.totalAmount) || 0),
        0
      );

      const baseGrossTotal = locked.grandTotal;
      const grossTotal = baseGrossTotal + addsTotal;
      const netTotal = locked.netAmount + addsTotal;
      const taxAmount = Math.max(0, grossTotal - netTotal);
      const laborNetPortion = isLabor ? locked.netAmount : 0;
      const laborTncnPortion = isLabor ? locked.tncnAmount : 0;

      // Đã chi từ ĐNTT đã thanh toán hoặc installments.isPaid
      const paidByInst = (po.installments ?? [])
        .filter((i) => i.isPaid)
        .reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const paidByPr = (project.paymentRequests ?? [])
        .filter((r) => r.poId === po.id && r.status === 'PAID')
        .reduce((s, r) => s + (Number(r.actualPaymentAmount || r.requestedAmount) || 0), 0);
      const paidAmount = Math.max(paidByInst, paidByPr);
      const remainingAmount = Math.max(0, grossTotal - paidAmount);

      // Tách tiền công thợ NET đã chi vs Thuế TNCN nộp hộ
      const paidRatio = grossTotal > 0 ? Math.min(1, paidAmount / grossTotal) : 0;
      const paidNetLabor = isLabor ? Math.round(laborNetPortion * paidRatio) : 0;
      const paidTncnLabor = isLabor ? Math.max(0, paidAmount - paidNetLabor) : 0;

      // Hạn giao lấy từ ngày kết thúc trên PO. PO đã chi hết thì không báo trễ giao.
      const deliveryDate = (po.endDate || '').trim().slice(0, 10) || undefined;
      const dLeft = remainingAmount > 0 ? daysUntil(deliveryDate) : null;
      const deliveryStatus: SinglePoMetrics['deliveryStatus'] =
        dLeft === null
          ? 'NONE'
          : dLeft < 0
          ? 'OVERDUE'
          : dLeft <= 2
          ? 'SOON'
          : 'OK';

      // Hồ sơ đính kèm
      const poDocs = docVault[po.id] ?? [];
      const docs: Record<DocSlotKey, StoredPoDocItem[]> = {
        HD: poDocs.filter(
          (d) => d.category === 'SIGNED_CONTRACT' && !d.fileName.startsWith('[PLHĐ]')
        ),
        PLHD: poDocs.filter(
          (d) => d.category === 'SIGNED_CONTRACT' && d.fileName.startsWith('[PLHĐ]')
        ),
        NT: poDocs.filter((d) => d.category === 'ACCEPTANCE'),
        PXK: poDocs.filter(
          (d) => d.category === 'LIQUIDATION_OTHER' && d.fileName.startsWith('[PXK]')
        ),
        TL: poDocs.filter(
          (d) => d.category === 'LIQUIDATION_OTHER' && !d.fileName.startsWith('[PXK]')
        ),
      };
      const missingDocLabels: string[] = [];
      if (needsFormalContract(grossTotal, po.partnerType, po.skipContract) && docs.HD.length === 0) {
        missingDocLabels.push(po.partnerType === 'LABOR' ? 'Thiếu HĐ giao khoán' : 'Thiếu hợp đồng');
      }
      if (paidAmount > 0 && docs.NT.length === 0) {
        missingDocLabels.push('Thiếu nghiệm thu');
      }
      const missingRequiredDocs = missingDocLabels.length > 0;

      // Duy nhất 1 nút việc tiếp theo
      const unpaidInstIdx = (po.installments ?? []).findIndex((i) => !i.isPaid);
      const isReturned = po.proposalStatus === 'NEEDS_SUPPLEMENT';
      const isDraft = po.status === 'DRAFT';
      const isNearFinal =
        unpaidInstIdx === -1 ||
        (po.installments && unpaidInstIdx === po.installments.length - 1 && paidAmount > 0);

      let nextActionLabel = '';
      let nextActionBtnClass = 'bg-slate-900 hover:bg-slate-800 text-white';
      let nextActionMode: SinglePoMetrics['nextActionMode'] = 'NONE';
      let waitingLabel = 'Đang chờ duyệt / chi';
      let needsAction = false;

      if (isReturned) {
        needsAction = true;
        nextActionLabel = 'Sửa & Gửi lại PO';
        nextActionBtnClass = 'bg-rose-600 hover:bg-rose-700 text-white';
        nextActionMode = 'EDIT_PO';
      } else if (isDraft) {
        needsAction = true;
        nextActionLabel = '🚀 Gửi duyệt PO';
        nextActionBtnClass = 'bg-slate-900 hover:bg-slate-800 text-white';
        nextActionMode = 'EDIT_PO';
      } else if (remainingAmount <= 0 && docs.NT.length === 0) {
        needsAction = true;
        nextActionLabel = 'Tải biên bản NT';
        nextActionBtnClass = 'bg-amber-600 hover:bg-amber-700 text-white';
        nextActionMode = 'EDIT_PO';
      } else if (remainingAmount <= 0 && docs.TL.length === 0) {
        needsAction = true;
        nextActionLabel = '📑 Thanh lý Gói';
        nextActionBtnClass = 'bg-emerald-600 hover:bg-emerald-700 text-white';
        nextActionMode = 'SETTLEMENT_MODAL';
      } else if (po.directorApproval && unpaidInstIdx >= 0) {
        needsAction = true;
        if (isNearFinal) {
          nextActionLabel = `💰 Yêu cầu chi Đợt ${unpaidInstIdx + 1} (QT)`;
          nextActionBtnClass = 'bg-emerald-600 hover:bg-emerald-700 text-white';
          nextActionMode = 'DNTT';
        } else {
          nextActionLabel = `💰 Yêu cầu chi Đợt ${unpaidInstIdx + 1}`;
          nextActionBtnClass = 'bg-blue-700 hover:bg-blue-800 text-white';
          nextActionMode = 'DNTT';
        }
      } else if (!po.directorApproval) {
        waitingLabel = 'Chờ Giám đốc / GĐDA duyệt PO';
      } else {
        waitingLabel = 'Đã thanh toán đủ';
      }

      const pendingAddendum = (po.inlineAddendums ?? []).find(
        (a) => a.status === 'PENDING_DIRECTOR'
      );
      const isWaitingDirectorApproval =
        (po.status === 'COMPLETED' &&
          !po.directorApproval &&
          po.proposalStatus !== 'NEEDS_SUPPLEMENT') ||
        Boolean(pendingAddendum);
      const executiveStatusLabel = isWaitingDirectorApproval
        ? pendingAddendum
          ? 'Chờ duyệt PLHĐ'
          : 'Chờ Giám đốc duyệt'
        : isReturned
        ? 'Đã trả lại bổ sung'
        : isDraft
        ? 'Đang lập nháp'
        : remainingAmount <= 0
        ? 'Đã thanh toán đủ'
        : 'Đã duyệt';

      const metric: SinglePoMetrics = {
        po,
        baseGrossTotal,
        inlineAddendumsTotal: addsTotal,
        inlineAddendumsCount: activeInlineAddendums.length,
        grossTotal,
        netTotal,
        taxAmount,
        taxLabel: isLabor
          ? `TNCN ${tncnRate}%`
          : po.vatPercent > 0
          ? `VAT ${po.vatPercent}%`
          : 'Không VAT',
        isLabor,
        laborNetPortion,
        laborTncnPortion,
        paidAmount,
        remainingAmount,
        paidNetLabor,
        paidTncnLabor,
        deliveryDate,
        deliveryStatus,
        daysToDelivery: dLeft,
        docs,
        missingRequiredDocs,
        missingDocLabels,
        isWaitingDirectorApproval,
        pendingAddendumId: pendingAddendum?.id,
        executiveStatusLabel,
        needsAction,
        nextActionLabel,
        nextActionBtnClass,
        nextActionMode,
        waitingLabel,
        custody: resolvePoWorkflowCustody(po, project),
      };

      const groupKey = normalizeVendorGroupKey(po.partnerName) || po.id;
      const list = groupedMap.get(groupKey) ?? [];
      list.push(metric);
      groupedMap.set(groupKey, list);
    }

    for (const [gKey, members] of groupedMap.entries()) {
      const sorted = [...members].sort((a, b) => {
        if (a.po.isAddendum && !b.po.isAddendum) return 1;
        if (!a.po.isAddendum && b.po.isAddendum) return -1;
        return String(a.po.poDate || '').localeCompare(String(b.po.poDate || ''));
      });
      const primary = sorted[0];
      const siblingVariations = sorted.slice(1);
      const inlineAddCount = sorted.reduce((s, m) => s + m.inlineAddendumsCount, 0);
      const inlineAddAmount = sorted.reduce((s, m) => s + m.inlineAddendumsTotal, 0);
      const siblingVariationAmount = siblingVariations.reduce((s, m) => s + m.baseGrossTotal, 0);
      const variationCount = siblingVariations.length + inlineAddCount;
      const rootBaseAmount = primary.baseGrossTotal;
      const variationAmount = siblingVariationAmount + inlineAddAmount;

      const urgentActionMember = sorted.find((m) => m.needsAction) ?? primary;
      const waitingApprovalMember = sorted.find((m) => m.isWaitingDirectorApproval);
      const overdueMember = sorted.find((m) => m.deliveryStatus === 'OVERDUE');
      const soonMember = sorted.find((m) => m.deliveryStatus === 'SOON');
      const deliveryRef = overdueMember ?? soonMember ?? primary;

      rows.push({
        rowKey: `grp-${gKey}`,
        kind: 'VENDOR_GROUP',
        codeSummary: primary.po.poNumber,
        partnerTypeLabel: getPoPartnerTypeLabel(primary.po),
        vendorName: primary.po.partnerName || 'Nhà cung cấp',
        scopeSummary:
          sorted
            .map((m) => m.po.workScope)
            .filter(Boolean)
            .join(' · ') || 'Đơn đặt hàng',
        deliveryDate: deliveryRef.deliveryDate,
        deliveryStatus: deliveryRef.deliveryStatus,
        daysToDelivery: deliveryRef.daysToDelivery,
        rootBaseAmount,
        variationAmount,
        variationCount,
        grossTotal: sorted.reduce((s, m) => s + m.grossTotal, 0),
        netTotal: sorted.reduce((s, m) => s + m.netTotal, 0),
        taxLabel: primary.taxLabel,
        isLabor: sorted.some((m) => m.isLabor),
        laborNetPortion: sorted.reduce((s, m) => s + m.laborNetPortion, 0),
        laborTncnPortion: sorted.reduce((s, m) => s + m.laborTncnPortion, 0),
        paidAmount: sorted.reduce((s, m) => s + m.paidAmount, 0),
        remainingAmount: sorted.reduce((s, m) => s + m.remainingAmount, 0),
        paidNetLabor: sorted.reduce((s, m) => s + m.paidNetLabor, 0),
        paidTncnLabor: sorted.reduce((s, m) => s + m.paidTncnLabor, 0),
        missingRequiredDocs: sorted.some((m) => m.missingRequiredDocs),
        missingDocLabels: Array.from(new Set(sorted.flatMap((m) => m.missingDocLabels))),
        isWaitingDirectorApproval: Boolean(waitingApprovalMember),
        pendingApprovalPo: waitingApprovalMember?.po,
        pendingAddendumId: waitingApprovalMember?.pendingAddendumId,
        executiveStatusLabel:
          waitingApprovalMember?.executiveStatusLabel ?? primary.executiveStatusLabel,
        needsMyAction: sorted.some((m) => m.needsAction),
        nextActionLabel: urgentActionMember.nextActionLabel,
        nextActionBtnClass: urgentActionMember.nextActionBtnClass,
        nextActionMode: urgentActionMember.nextActionMode,
        waitingLabel: urgentActionMember.waitingLabel,
        custody: urgentActionMember.custody,
        rootPo: (isExecutiveMode ? waitingApprovalMember?.po : undefined) ?? urgentActionMember.po,
        primaryBasePo: primary.po,
        members: sorted,
      });
    }

    return rows;
  }, [project, docVault, isStaffPurchasingMode, isExecutiveMode]);

  const filterCounts = useMemo(() => {
    const myTasks = isExecutiveMode
      ? flatRows.filter((r) => r.isWaitingDirectorApproval).length
      : flatRows.filter((r) => r.needsMyAction).length;
    const dueOrMissing = isExecutiveMode
      ? flatRows.filter((r) => r.missingRequiredDocs).length
      : flatRows.filter(
          (r) =>
            r.deliveryStatus === 'OVERDUE' ||
            r.deliveryStatus === 'SOON' ||
            r.missingRequiredDocs
        ).length;
    return {
      myTasks,
      all: flatRows.length,
      dueOrMissing,
    };
  }, [flatRows, isExecutiveMode]);

  // Nếu ở chế độ Giám đốc mà không còn PO chờ duyệt, tự động chuyển sang "Tất cả gói thầu" để thấy bảng ngay
  useEffect(() => {
    if (isExecutiveMode && filterMode === 'MY_TASKS' && filterCounts.myTasks === 0 && flatRows.length > 0) {
      setFilterMode('ALL');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExecutiveMode, project.id]);

  const visibleRows = useMemo(() => {
    const q = normalizeVendorGroupKey(searchQuery);
    return flatRows.filter((row) => {
      if (filterMode === 'MY_TASKS') {
        if (isExecutiveMode ? !row.isWaitingDirectorApproval : !row.needsMyAction) return false;
      }
      if (filterMode === 'DUE_OR_MISSING_DOCS') {
        if (isExecutiveMode) {
          if (!row.missingRequiredDocs) return false;
        } else if (
          row.deliveryStatus !== 'OVERDUE' &&
          row.deliveryStatus !== 'SOON' &&
          !row.missingRequiredDocs
        ) {
          return false;
        }
      }
      if (q) {
        const hay = normalizeVendorGroupKey(
          `${row.codeSummary} ${row.vendorName} ${row.scopeSummary}`
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flatRows, filterMode, searchQuery, isExecutiveMode]);

  const workbookSheets = useMemo(() => buildPoWorkbookSheets(project), [project]);

  const visibleSheets = useMemo(() => {
    const q = normalizeVendorGroupKey(searchQuery);
    return workbookSheets.filter((sheet) => {
      if (filterMode === 'DUE_OR_MISSING_DOCS' && sheet.cancelled) return false;
      if (!q) return true;
      return normalizeVendorGroupKey(sheet.searchText).includes(q);
    });
  }, [workbookSheets, searchQuery, filterMode]);

  const selectedSheet = selectedRowKey && !selectedSheetId
    ? null
    : visibleSheets.find((sheet) => sheet.id === selectedSheetId) ??
      workbookSheets.find((sheet) => sheet.id === selectedSheetId) ??
      visibleSheets[0] ??
      null;

  const selectedVendorSheets = selectedSheet
    ? sheetsForVendor(workbookSheets, selectedSheet.vendorKey)
    : [];

  const selectedPoMember = useMemo(() => {
    if (!selectedSheet) return null;
    for (const row of flatRows) {
      const member = row.members.find((item) => item.po.id === selectedSheet.poId);
      if (member) return { row, member };
    }
    return null;
  }, [flatRows, selectedSheet]);

  const selectedRow =
    selectedPoMember?.row ??
    visibleRows.find((row) => row.rowKey === selectedRowKey) ??
    null;

  useEffect(() => {
    if (!focusNonce && !focusPoId && !focusPaymentRequestId) return;
    const focused = findPoWorkbookSheet(workbookSheets, {
      poId: focusPoId,
      paymentRequestId: focusPaymentRequestId,
      installmentId: focusInstallmentId,
      preferDntt: focusPreferDntt,
    });
    if (!focused) return;
    setFilterMode('ALL');
    setSearchQuery('');
    setSelectedSheetId(focused.id);
    setDocSheetKind(null);
  }, [
    focusNonce,
    focusPoId,
    focusPaymentRequestId,
    focusInstallmentId,
    focusPreferDntt,
    workbookSheets,
  ]);

  const excelSheets = selectedSheet
    ? [
        ...selectedVendorSheets.map((sheet) => ({ id: sheet.id, label: sheet.label })),
        { id: `doc:${selectedSheet.poId}:CONTRACT`, label: `${selectedSheet.label.split(' · ')[0]} · Hợp đồng` },
        { id: `doc:${selectedSheet.poId}:ADDENDUM`, label: `${selectedSheet.label.split(' · ')[0]} · Phụ lục` },
        { id: `doc:${selectedSheet.poId}:PXK`, label: `${selectedSheet.label.split(' · ')[0]} · PXK` },
        { id: `doc:${selectedSheet.poId}:RECEIPT`, label: `${selectedSheet.label.split(' · ')[0]} · Biên lai` },
        { id: `doc:${selectedSheet.poId}:ACCEPTANCE`, label: `${selectedSheet.label.split(' · ')[0]} · Nghiệm thu` },
      ]
    : [];

  const activeExcelSheetId = docSheetKind
    ? `doc:${selectedSheet?.poId}:${docSheetKind}`
    : selectedSheet?.id;

  const selectedCancelledPo =
    !selectedPoMember && selectedSheet
      ? (project.purchaseOrders ?? []).find((po) => po.id === selectedSheet.poId) ?? null
      : null;

  const selectedDossier: VendorDossierModel | null = selectedPoMember
    ? {
        rowKey: `${selectedPoMember.row.rowKey}:${selectedSheet?.id || selectedPoMember.member.po.id}`,
        vendorName: selectedPoMember.member.po.partnerName || selectedPoMember.row.vendorName,
        scopeSummary: selectedPoMember.member.po.workScope || selectedPoMember.row.scopeSummary,
        custody: selectedPoMember.member.custody,
        grossTotal: selectedPoMember.member.grossTotal,
        paidAmount: selectedPoMember.member.paidAmount,
        remainingAmount: selectedPoMember.member.remainingAmount,
        po: selectedPoMember.member.po,
        docs: selectedPoMember.member.docs,
        needsMyAction: selectedPoMember.member.needsAction,
        missingRequiredDocs: selectedPoMember.member.missingRequiredDocs,
        missingDocLabels: selectedPoMember.member.missingDocLabels,
        deliveryStatus: selectedPoMember.member.deliveryStatus,
        waitingLabel: selectedPoMember.member.waitingLabel,
        nextActionLabel: selectedPoMember.member.nextActionLabel,
      }
    : selectedCancelledPo
    ? {
        rowKey: `cancelled:${selectedCancelledPo.id}:${selectedSheet?.id || ''}`,
        vendorName: selectedCancelledPo.partnerName || 'Nhà cung cấp',
        scopeSummary: selectedCancelledPo.workScope || selectedCancelledPo.poNumber,
        custody: resolvePoWorkflowCustody(selectedCancelledPo, project),
        grossTotal: Math.round(
          (selectedCancelledPo.preTaxAmount || 0) * (1 + (selectedCancelledPo.vatPercent || 0) / 100)
        ),
        paidAmount: 0,
        remainingAmount: 0,
        po: selectedCancelledPo,
        docs: { HD: [], PLHD: [], NT: [], TL: [], PXK: [] },
      }
    : selectedRow
    ? {
        rowKey: selectedRow.rowKey,
        vendorName: selectedRow.vendorName,
        scopeSummary: selectedRow.scopeSummary,
        custody: selectedRow.custody,
        grossTotal: selectedRow.grossTotal,
        paidAmount: selectedRow.paidAmount,
        remainingAmount: selectedRow.remainingAmount,
        po: selectedRow.rootPo ?? selectedRow.primaryBasePo ?? selectedRow.members[0]?.po,
        docs: selectedRow.members[0]?.docs ?? { HD: [], PLHD: [], NT: [], TL: [], PXK: [] },
        needsMyAction: selectedRow.needsMyAction,
        missingRequiredDocs: selectedRow.missingRequiredDocs,
        missingDocLabels: selectedRow.missingDocLabels,
        deliveryStatus: selectedRow.deliveryStatus,
        waitingLabel: selectedRow.waitingLabel,
        nextActionLabel: selectedRow.nextActionLabel,
      }
    : null;

  const handleExecutiveApprovePo = async (po: PurchaseOrder, pendingAddendumId?: string) => {
    setBusyPoId(po.id);
    setFeedback(null);
    try {
      const res =
        pendingAddendumId && onApproveInlineAddendumByDirector
          ? await onApproveInlineAddendumByDirector(project.id, po.id, pendingAddendumId)
          : onApprovePurchaseOrderTier
          ? await onApprovePurchaseOrderTier(project.id, po.id, 'DIRECTOR')
          : { ok: false, error: 'Chưa kết nối hàm phê duyệt.' };
      if (res?.ok) {
        setFeedback({
          type: 'ok',
          text: pendingAddendumId
            ? `Đã phê duyệt Phụ lục phát sinh thuộc ${po.poNumber}.`
            : `Đã phê duyệt ${po.poNumber} (${po.partnerName}).`,
        });
      } else {
        setFeedback({ type: 'err', text: res?.error || 'Không thể phê duyệt PO này.' });
      }
    } finally {
      setBusyPoId(null);
    }
  };

  const handleExecutiveSubmitReturn = async (po: PurchaseOrder) => {
    const trimmed = returnReason.trim();
    if (!trimmed) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập lý do trả lại trước khi xác nhận.' });
      return;
    }
    setBusyPoId(po.id);
    setFeedback(null);
    try {
      const res = onRequestPoMissingInfo
        ? await onRequestPoMissingInfo(project.id, po.id, ['OTHER'], trimmed)
        : { ok: false, error: 'Chưa kết nối hàm trả lại PO.' };
      if (res?.ok) {
        setReturningPoId(null);
        setReturnReason('');
        setFeedback({
          type: 'ok',
          text: `Đã trả lại ${po.poNumber} kèm lý do để Purchasing bổ sung.`,
        });
      } else {
        setFeedback({ type: 'err', text: res?.error || 'Không thể trả lại PO.' });
      }
    } finally {
      setBusyPoId(null);
    }
  };

  // Tạo nhanh PO Phát sinh (1 chạm) kế thừa 100% thông tin nhà cung cấp từ PO Gốc & tự đánh số ...-PS01, -PS02
  const handleQuickCreateVariationPo = async (row: FlatBoardRow) => {
    const basePo = row.primaryBasePo ?? row.rootPo;
    if (!basePo) return;
    if (!onUpsertPurchaseOrder) {
      onOpenPoWorkspace({ mode: 'CREATE_VARIATION', poId: basePo.id });
      return;
    }
    setBusyPoId(basePo.id);
    setFeedback(null);
    try {
      const cleanRootNum = (basePo.poNumber || 'PO').replace(/-PS\d+$/i, '').trim();
      const existingNums = new Set(
        (project.purchaseOrders ?? []).map((p) => (p.poNumber || '').toUpperCase())
      );
      let seq = Math.max(1, row.members.length);
      let nextPoNumber = `${cleanRootNum}-PS${String(seq).padStart(2, '0')}`;
      while (existingNums.has(nextPoNumber.toUpperCase())) {
        seq += 1;
        nextPoNumber = `${cleanRootNum}-PS${String(seq).padStart(2, '0')}`;
      }
      const todayStr = getLocalDateStr();
      const res = await onUpsertPurchaseOrder(project.id, {
        poNumber: nextPoNumber,
        poDate: todayStr,
        partnerType: basePo.partnerType,
        partnerCode: basePo.partnerCode || 'NCC',
        partnerName: basePo.partnerName,
        partnerAttention: basePo.partnerAttention || '',
        partnerAddress: basePo.partnerAddress || '',
        partnerEmail: basePo.partnerEmail || '',
        partnerMobile: basePo.partnerMobile || '',
        partnerTaxCode: basePo.partnerTaxCode || '',
        partnerRepName: basePo.partnerRepName,
        partnerRepTitle: basePo.partnerRepTitle,
        partnerDob: basePo.partnerDob,
        partnerIdCard: basePo.partnerIdCard,
        partnerIdCardDate: basePo.partnerIdCardDate,
        partnerIdCardPlace: basePo.partnerIdCardPlace,
        partnerIdCardFrontUrl: basePo.partnerIdCardFrontUrl,
        partnerIdCardBackUrl: basePo.partnerIdCardBackUrl,
        refText: `Phát sinh theo ${basePo.poNumber}`,
        workScope: `Phát sinh ${String(seq).padStart(2, '0')} — ${basePo.workScope || basePo.partnerName}`,
        preTaxAmount: 0,
        vatPercent: basePo.partnerType === 'LABOR' ? 0 : basePo.vatPercent,
        contractNumber: basePo.contractNumber ? `${basePo.contractNumber}-PL${String(seq).padStart(2, '0')}` : '',
        installments: [
          {
            id: `inst-ps-${Date.now()}`,
            label: 'Đợt 1 - Thanh toán phát sinh',
            percent: 100,
            amount: 0,
            dueCondition: 'Sau khi nghiệm thu khối lượng phát sinh',
            paymentDays: 7,
            isPaid: false,
          },
        ],
        bankAccountNumber: basePo.bankAccountNumber || '',
        bankName: basePo.bankName || '',
        bankAccountHolder: basePo.bankAccountHolder || basePo.partnerName,
        startDate: todayStr,
        endDate: basePo.endDate || todayStr,
        warrantyMode: basePo.warrantyMode || 'NONE',
        warrantyRetentionPercent: basePo.warrantyRetentionPercent || 0,
        warrantyMonths: basePo.warrantyMonths || 0,
        linkedContractorId: basePo.linkedContractorId,
        parentPoId: basePo.id,
        isAddendum: true,
        poStage: 'PO',
        poIssuedByPurchasing: true,
        poIssuedAt: new Date().toISOString(),
        poIssuedById: currentUser.id,
        poIssuedByName: currentUser.name,
        poIssuedBySignatureUrl: currentUser.signatureUrl,
      });
      if (res?.ok && res.purchaseOrder) {
        setExpandedKeys((p) => ({ ...p, [row.rowKey]: true }));
        setFeedback({
          type: 'ok',
          text: `Đã khởi tạo nhanh ${nextPoNumber} (kế thừa 100% MST, STK & thông tin ${basePo.partnerName}).`,
        });
        onOpenPoWorkspace({ mode: 'EDIT_PO', poId: res.purchaseOrder.id });
      } else {
        setFeedback({
          type: 'err',
          text: res?.error || 'Không thể khởi tạo PO Phát sinh lúc này.',
        });
      }
    } finally {
      setBusyPoId(null);
    }
  };

  // Historical unit prices across allProjects
  const historicalPrices = useMemo(() => {
    const q = normalizeVendorGroupKey(priceHistoryQuery);
    const results: Array<{
      id: string;
      projectName: string;
      vendorName: string;
      itemName: string;
      unit: string;
      unitPrice: number;
      date: string;
    }> = [];
    for (const proj of allProjects) {
      for (const po of proj.purchaseOrders ?? []) {
        if (po.status === 'CANCELLED') continue;
        const poItems = po.quotationItems ?? [];
        if (poItems.length > 0) {
          for (const it of poItems) {
            const hay = normalizeVendorGroupKey(
              `${po.partnerName} ${it.name} ${po.workScope} ${proj.name}`
            );
            if (!q || hay.includes(q)) {
              results.push({
                id: `${proj.id}-${po.id}-${it.id}`,
                projectName: proj.name,
                vendorName: po.partnerName,
                itemName: it.name || po.workScope,
                unit: it.unit || 'gói',
                unitPrice: Number(it.unitPrice) || Number(it.totalAmount) || 0,
                date: po.poDate || '',
              });
            }
          }
        } else {
          const hay = normalizeVendorGroupKey(`${po.partnerName} ${po.workScope} ${proj.name}`);
          if (!q || hay.includes(q)) {
            results.push({
              id: `${proj.id}-${po.id}`,
              projectName: proj.name,
              vendorName: po.partnerName,
              itemName: po.workScope || po.poNumber,
              unit: 'gói',
              unitPrice: po.preTaxAmount || 0,
              date: po.poDate || '',
            });
          }
        }
      }
    }
    return results.slice(0, 40);
  }, [allProjects, priceHistoryQuery]);

  const triggerRowNextAction = async (row: FlatBoardRow) => {
    if (row.nextActionMode === 'CREATE_FROM_PROPOSAL' && row.proposal) {
      if (onQuickCreatePoFromFieldProposal) {
        const res = await onQuickCreatePoFromFieldProposal(project.id, row.proposal.id);
        if (res.ok && res.purchaseOrder) {
          onOpenPoWorkspace({ mode: 'EDIT_PO', poId: res.purchaseOrder.id });
          return;
        }
      }
      onOpenPoWorkspace({ mode: 'CREATE_FROM_PROPOSAL', proposalId: row.proposal.id });
      return;
    }
    if (row.nextActionMode === 'CREATE_FROM_CONTRACTOR' && row.contractor) {
      onOpenPoWorkspace({ mode: 'CREATE_FROM_CONTRACTOR', contractorId: row.contractor.id });
      return;
    }
    if (row.nextActionMode === 'SETTLEMENT_MODAL') {
      if (row.rootPo) setSettlementTargetPo(row.rootPo);
      return;
    }
    if (row.nextActionMode !== 'NONE' && row.rootPo) {
      onOpenPoWorkspace({ mode: row.nextActionMode, poId: row.rootPo.id });
    }
  };

  const handleScanCccdFile = async (file?: File | null) => {
    if (!file) return;
    setCccdScanning(true);
    try {
      const res = await extractCccdFromImages({ frontFile: file });
      if (res.ok && res.data) {
        const idNum = res.data.idNumber || '';
        setCccdResult({
          fullName: res.data.fullName || cccdResult.fullName,
          idNumber: idNum || cccdResult.idNumber,
          dob: res.data.dateOfBirth || cccdResult.dob,
          address: res.data.permanentAddress || cccdResult.address,
          // Mã số thuế cá nhân theo quy định mới đồng bộ trực tiếp theo số định danh CCCD 12 số
          personalTaxCode: idNum || cccdResult.personalTaxCode,
        });
      } else {
        setFeedback({
          type: 'err',
          text: res.error || 'Không đọc được ảnh CCCD. Vui lòng chụp rõ nét hơn.',
        });
      }
    } finally {
      setCccdScanning(false);
    }
  };

  const renderDocDropCell = (metric: SinglePoMetrics | undefined) => {
    if (!metric) {
      return <span className="text-sm text-slate-500">Chưa lập PO</span>;
    }
    const po = metric.po;
    const isOver = dragOverPoId === po.id;
    const isBusy = uploadingPoId === po.id;
    const slots: Array<{
      key: DocSlotKey;
      label: string;
      category: StoredPoDocItem['category'];
      prefix?: string;
      files: StoredPoDocItem[];
    }> = [
      { key: 'HD', label: 'Hợp đồng', category: 'SIGNED_CONTRACT', files: metric.docs.HD },
      {
        key: 'PLHD',
        label: 'Phụ lục',
        category: 'SIGNED_CONTRACT',
        prefix: '[PLHĐ]',
        files: metric.docs.PLHD,
      },
      { key: 'NT', label: 'Nghiệm thu', category: 'ACCEPTANCE', files: metric.docs.NT },
      { key: 'TL', label: 'Thanh lý', category: 'LIQUIDATION_OTHER', files: metric.docs.TL },
    ];

    if (!isStaffPurchasingMode) {
      return (
        <div className="flex flex-wrap gap-1">
          {slots.map((slot) => {
            const hasFiles = slot.files.length > 0;
            return hasFiles ? (
              <a
                key={slot.key}
                href={slot.files[0].fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-sm font-bold"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{slot.label}</span>
              </a>
            ) : (
              <span
                key={slot.key}
                className="inline-flex items-center min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 text-sm font-medium"
              >
                {slot.label}
              </span>
            );
          })}
        </div>
      );
    }

    return (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (dragOverPoId !== po.id) setDragOverPoId(po.id);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragOverPoId(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverPoId(null);
          const dropped = Array.from(e.dataTransfer.files || []);
          if (dropped.length === 0) return;
          const inferred = inferSlotFromFileName(dropped[0].name);
          void handleUploadPoDocs(po, dropped, inferred.category, inferred.prefix);
        }}
        className={`rounded-md p-1.5 border transition-colors ${
          isOver
            ? 'border-blue-500 bg-blue-50 border-dashed'
            : 'border-slate-200 bg-slate-50/50'
        }`}
        title="Kéo thả file scan HĐ, PLHĐ, Nghiệm thu, Thanh lý trực tiếp vào đây"
      >
        {isBusy ? (
          <div className="flex items-center gap-1.5 text-sm font-semibold text-blue-700 py-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Đang tải...</span>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex flex-wrap gap-1">
              {slots.map((slot) => {
                const inputId = `clean-doc-${po.id}-${slot.key}`;
                const hasFiles = slot.files.length > 0;
                return (
                  <span key={slot.key} className="inline-flex items-center">
                    <input
                      id={inputId}
                      type="file"
                      multiple
                      accept=".pdf,image/*,.doc,.docx,.xls,.xlsx"
                      className="hidden"
                      onChange={(e) => {
                        const picked = Array.from(e.target.files || []);
                        e.currentTarget.value = '';
                        if (picked.length > 0) {
                          void handleUploadPoDocs(po, picked, slot.category, slot.prefix);
                        }
                      }}
                    />
                    {hasFiles ? (
                      <span className="inline-flex items-center rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-bold">
                        <a
                          href={slot.files[0].fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 hover:bg-emerald-100"
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>{slot.label}</span>
                        </a>
                        <label
                          htmlFor={inputId}
                          className="min-h-[40px] px-2.5 py-1.5 border-l border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                          title={`Tải thêm ${slot.label}`}
                        >
                          +
                        </label>
                      </span>
                    ) : (
                      <label
                        htmlFor={inputId}
                        className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-slate-500 text-slate-700 text-sm font-semibold cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{slot.label}</span>
                      </label>
                    )}
                  </span>
                );
              })}
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">
              {metric.docs.HD.length > 0 ? 'Hợp đồng đủ' : 'Thiếu hợp đồng'}
              {' · '}
              {metric.docs.NT.length > 0 ? 'Nghiệm thu đủ' : 'Thiếu nghiệm thu'}
              {' · '}
              {metric.docs.TL.length > 0 ? 'Thanh lý đủ' : 'Thiếu thanh lý'}
            </p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div data-testid="clean-purchasing-flat-board" className="space-y-4">
      {/* 3 Ô CHỈ SỐ NGÂN SÁCH MUA HÀNG SẠCH (ẨN HOÀN TOÀN DOANH THU CĐT / LỢI NHUẬN / QUỸ THƯỞNG) */}
      <div
        data-testid="clean-purchasing-budget-kpis"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <div className="px-4 py-3.5">
            <p className="text-sm font-semibold text-slate-600">
              Ngân sách Vật tư &amp; Thầu phụ được duyệt
            </p>
            <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
              {formatVND(budgetKpis.approvedBudget)}
            </p>
          </div>
          <div className="px-4 py-3.5">
            <p className="text-sm font-semibold text-slate-600">Tổng giá trị đã chốt PO</p>
            <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
              {formatVND(budgetKpis.committedTotal)}
            </p>
            <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
              {budgetKpis.poCount} đơn đặt hàng đang theo dõi
            </p>
          </div>
          <div className="px-4 py-3.5">
            <p className="text-sm font-semibold text-slate-600">Ngân sách khả dụng còn lại</p>
            <p
              className={`text-xl font-extrabold tabular-nums mt-1 ${
                budgetKpis.remainingBudget < 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {formatVND(budgetKpis.remainingBudget)}
            </p>
            <p className="text-sm text-slate-600 mt-0.5">
              {budgetKpis.remainingBudget < 0
                ? 'Vượt hạn mức dự toán mua hàng'
                : 'Trong hạn mức dự toán duyệt'}
            </p>
          </div>
        </div>
      </div>

      {/* THANH LỌC 1 CHẠM + CÔNG CỤ NHANH */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {!isReadOnlyBoard && (
            <button
              type="button"
              data-testid="purchasing-filter-my-tasks"
              onClick={() => setFilterMode('MY_TASKS')}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-bold cursor-pointer whitespace-nowrap transition-colors ${
                filterMode === 'MY_TASKS'
                  ? filterCounts.myTasks > 0
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 text-white'
                  : filterCounts.myTasks > 0
                  ? 'bg-amber-100 text-amber-950 border border-amber-400 hover:bg-amber-200'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {isExecutiveMode
                ? `Chờ Giám đốc duyệt (${filterCounts.myTasks})`
                : `Việc của tôi (${filterCounts.myTasks})`}
            </button>
          )}
          <button
            type="button"
            data-testid="purchasing-filter-all"
            onClick={() => setFilterMode('ALL')}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-bold cursor-pointer whitespace-nowrap transition-colors ${
              filterMode === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tất cả sheet ({workbookSheets.length})
          </button>
          <button
            type="button"
            data-testid="purchasing-filter-due"
            onClick={() => setFilterMode('DUE_OR_MISSING_DOCS')}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-bold cursor-pointer whitespace-nowrap transition-colors ${
              filterMode === 'DUE_OR_MISSING_DOCS'
                ? 'bg-rose-600 text-white'
                : filterCounts.dueOrMissing > 0
                ? 'bg-rose-100 text-rose-900 border border-rose-400 hover:bg-rose-200'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {isExecutiveMode || isReadOnlyBoard
              ? `Thiếu chứng từ (${filterCounts.dueOrMissing})`
              : `Sắp đến hạn giao / Thiếu hồ sơ (${filterCounts.dueOrMissing})`}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm PO-08, ĐNTT, nhà cung cấp..."
              className="w-full min-h-[40px] pl-8 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
          {isStaffPurchasingMode && (
            <>
              <p className="md:hidden w-full text-sm text-slate-600">
                Trên điện thoại chỉ xem hồ sơ PO. Lập và sửa PO làm trên máy tính.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPriceHistoryQuery('');
                  setShowPriceHistoryModal(true);
                }}
                className="hidden md:inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-700 cursor-pointer whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" />
                <span>Giá cũ</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCccdTargetPo(null);
                  setCccdResult({
                    fullName: '',
                    idNumber: '',
                    dob: '',
                    address: '',
                    personalTaxCode: '',
                  });
                  setShowCccdModal(true);
                }}
                className="hidden md:inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-700 cursor-pointer whitespace-nowrap"
              >
                <IdCard className="w-3.5 h-3.5" />
                <span>Scan CCCD / MST</span>
              </button>
              <button
                type="button"
                data-testid="purchasing-create-po-btn"
                onClick={() => onOpenPoWorkspace({ mode: 'CREATE_PO' })}
                className="hidden md:inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tạo PO mới</span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-sm font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* BẢNG PO / ĐNTT + SHEET EXCEL */}
      <div className="rounded-xl border border-slate-300 bg-white overflow-hidden min-h-[70vh]">
        {visibleSheets.length === 0 && visibleRows.filter((row) => row.kind !== 'VENDOR_GROUP').length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
            <p className="text-sm font-bold text-slate-900">
              {filterMode === 'MY_TASKS'
                ? isExecutiveMode
                  ? 'Không còn gói thầu PO nào chờ Giám đốc phê duyệt.'
                  : 'Bạn đã xử lý xong toàn bộ gói thầu chờ Purchasing.'
                : 'Không có PO hoặc ĐNTT nào khớp bộ lọc hiện tại.'}
            </p>
            {filterMode !== 'ALL' && workbookSheets.length > 0 && (
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-800 cursor-pointer"
              >
                Xem tất cả {workbookSheets.length} sheet
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col min-h-[70vh]">
            <div className="overflow-auto max-h-[280px] border-b border-slate-200">
              <table data-testid="po-workbook-table" className="w-full text-sm">
                <thead className="bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-600 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 font-extrabold">Sheet</th>
                    <th className="px-3 py-2 font-extrabold">Nhà cung cấp</th>
                    <th className="px-3 py-2 font-extrabold">Nội dung</th>
                    <th className="px-3 py-2 font-extrabold text-right">Giá trị</th>
                    <th className="px-3 py-2 font-extrabold">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows
                    .filter((row) => row.kind !== 'VENDOR_GROUP')
                    .map((row) => (
                      <tr
                        key={row.rowKey}
                        className={`cursor-pointer border-t border-slate-200 ${
                          selectedRowKey === row.rowKey && !selectedSheet ? 'bg-amber-50' : 'hover:bg-slate-50'
                        }`}
                        onClick={() => {
                          setSelectedRowKey(row.rowKey);
                          setSelectedSheetId(null);
                          setDocSheetKind(null);
                        }}
                      >
                        <td className="px-3 py-2 font-extrabold text-slate-900">{row.codeSummary}</td>
                        <td className="px-3 py-2">{row.vendorName}</td>
                        <td className="px-3 py-2">{row.scopeSummary}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatVND(row.grossTotal)}</td>
                        <td className="px-3 py-2">{row.custody.currentStageLabel}</td>
                      </tr>
                    ))}
                  {visibleSheets.map((sheet) => {
                    const active = !docSheetKind && selectedSheet?.id === sheet.id;
                    return (
                      <tr
                        key={sheet.id}
                        data-testid={`po-workbook-row-${sheet.id}`}
                        className={`cursor-pointer border-t border-slate-200 ${
                          active ? 'bg-slate-900 text-white' : sheet.cancelled ? 'bg-slate-50 text-slate-500' : 'hover:bg-slate-50'
                        }`}
                        onClick={() => {
                          setSelectedSheetId(sheet.id);
                          setSelectedRowKey(null);
                          setDocSheetKind(null);
                        }}
                      >
                        <td className="px-3 py-2 font-extrabold whitespace-nowrap">{sheet.label}</td>
                        <td className="px-3 py-2">{sheet.vendorName}</td>
                        <td className="px-3 py-2">{sheet.workScope || sheet.poNumber}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatVND(sheet.amount)}</td>
                        <td className="px-3 py-2">{sheet.statusLabel}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="p-2 md:p-3 min-w-0 bg-slate-50 min-h-[70vh]">
              {selectedDossier && (
                <VendorDossierWorkspace
                  project={project}
                  dossier={selectedDossier}
                  currentUser={currentUser}
                  users={users}
                  companyLogoUrl={companyLogoUrl}
                  canEditPo={Boolean(isStaffPurchasingMode && onUpsertPurchaseOrder)}
                  canEditDntt={Boolean(
                    onUpsertPaymentRequest &&
                      (currentUser.role === 'PURCHASING' ||
                        currentUser.role === 'ACCOUNTANT' ||
                        currentUser.role === 'SUPER_ADMIN')
                  )}
                  canUploadDocs={isStaffPurchasingMode || currentUser.role === 'ACCOUNTANT' || currentUser.role === 'SUPER_ADMIN'}
                  onSavePo={
                    onUpsertPurchaseOrder
                      ? (payload) => onUpsertPurchaseOrder(project.id, payload)
                      : undefined
                  }
                  onSaveDntt={
                    onUpsertPaymentRequest
                      ? (requestId, updates) => onUpsertPaymentRequest(project.id, requestId, updates)
                      : undefined
                  }
                  onCompletePo={
                    onCompletePurchaseOrder
                      ? (poId) => onCompletePurchaseOrder(project.id, poId)
                      : undefined
                  }
                  onApprovePoTier={
                    onApprovePurchaseOrderTier
                      ? (poId, tier) => onApprovePurchaseOrderTier(project.id, poId, tier)
                      : undefined
                  }
                  onCompleteDntt={
                    onCompletePaymentRequest
                      ? (requestId) => onCompletePaymentRequest(project.id, requestId)
                      : undefined
                  }
                  onApproveDnttTier={
                    onApprovePaymentRequestTier
                      ? (requestId, tier) => onApprovePaymentRequestTier(project.id, requestId, tier)
                      : undefined
                  }
                  onAccountantApproveDnttPrint={
                    onAccountantApprovePaymentRequestPrint
                      ? (requestId) => onAccountantApprovePaymentRequestPrint(project.id, requestId)
                      : undefined
                  }
                  onAccountantReturnDntt={
                    onAccountantReturnPaymentRequest
                      ? (requestId, reason) => onAccountantReturnPaymentRequest(project.id, requestId, reason)
                      : undefined
                  }
                  onConfirmDnttPaid={
                    onConfirmPaymentRequestPaid
                      ? (requestId, payload) => onConfirmPaymentRequestPaid(project.id, requestId, payload)
                      : undefined
                  }
                  onCreateAdHocDntt={
                    onCreateAdHocPaymentRequest
                      ? (poId, payload) => onCreateAdHocPaymentRequest(project.id, poId, payload)
                      : undefined
                  }
                  onSaveContract={
                    onUpdateLinkedContract
                      ? (poId, updates) => onUpdateLinkedContract(project.id, poId, updates)
                      : undefined
                  }
                  onCompleteContract={
                    onCompleteLinkedContract
                      ? (poId) => onCompleteLinkedContract(project.id, poId)
                      : undefined
                  }
                  onSaveAddendum={
                    onUpsertInlineAddendum
                      ? (poId, payload) => onUpsertInlineAddendum(project.id, poId, payload)
                      : undefined
                  }
                  onUploadDocs={(po, files, slot) => {
                    if (slot === 'HD') return handleUploadPoDocs(po, files, 'SIGNED_CONTRACT');
                    if (slot === 'PLHD') return handleUploadPoDocs(po, files, 'SIGNED_CONTRACT', '[PLHĐ]');
                    if (slot === 'PXK') return handleUploadPoDocs(po, files, 'LIQUIDATION_OTHER', '[PXK]');
                    if (slot === 'NT') return handleUploadPoDocs(po, files, 'ACCEPTANCE');
                    return handleUploadPoDocs(po, files, 'LIQUIDATION_OTHER');
                  }}
                  excelSheets={selectedSheet ? excelSheets : undefined}
                  activeExcelSheetId={activeExcelSheetId}
                  onSelectExcelSheet={(sheetId) => {
                    if (sheetId.startsWith('doc:')) {
                      const kind = sheetId.split(':')[2] as
                        | 'CONTRACT'
                        | 'ADDENDUM'
                        | 'PXK'
                        | 'RECEIPT'
                        | 'ACCEPTANCE';
                      setDocSheetKind(kind);
                      return;
                    }
                    setDocSheetKind(null);
                    setSelectedSheetId(sheetId);
                    setSelectedRowKey(null);
                  }}
                  excelView={
                    selectedSheet
                      ? docSheetKind
                        ? docSheetKind
                        : selectedSheet.kind === 'DNTT'
                        ? 'DNTT'
                        : 'PO'
                      : undefined
                  }
                  activePaymentRequestId={
                    selectedSheet?.kind === 'DNTT' ? selectedSheet.paymentRequestId ?? null : null
                  }
                  onCreatePo={
                    isStaffPurchasingMode
                      ? () => {
                          const row = selectedRow;
                          if (!row) return;
                          if (row.kind === 'INCOMING_PROPOSAL' && row.proposal) {
                            onOpenPoWorkspace({ mode: 'CREATE_FROM_PROPOSAL', proposalId: row.proposal.id });
                            return;
                          }
                          if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
                            onOpenPoWorkspace({ mode: 'CREATE_FROM_CONTRACTOR', contractorId: row.contractor.id });
                            return;
                          }
                          onOpenPoWorkspace({ mode: 'CREATE_PO' });
                        }
                      : undefined
                  }
                  executiveActions={
                    isExecutiveMode && selectedRow?.isWaitingDirectorApproval && selectedRow.pendingApprovalPo ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyPoId === selectedRow.pendingApprovalPo.id}
                          onClick={() =>
                            void handleExecutiveApprovePo(
                              selectedRow.pendingApprovalPo!,
                              selectedRow.pendingAddendumId
                            )
                          }
                          className="min-h-[40px] px-3 rounded-lg bg-emerald-600 text-white text-sm font-extrabold cursor-pointer disabled:opacity-60"
                        >
                          Chấp thuận PO
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReturningPoId(selectedRow.pendingApprovalPo!.id);
                            setReturnReason('');
                          }}
                          className="min-h-[40px] px-3 rounded-lg border border-rose-300 bg-white text-rose-700 text-sm font-extrabold cursor-pointer"
                        >
                          Từ chối
                        </button>
                      </div>
                    ) : null
                  }
                />
              )}
              {returningPoId && (
                <div className="mt-3 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Nhập lý do từ chối..."
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-base text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const po = selectedRow?.pendingApprovalPo;
                      if (po) void handleExecutiveSubmitReturn(po);
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-600 text-white text-sm font-bold cursor-pointer"
                  >
                    Gửi
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODAL CHỐT QUYẾT TOÁN: PLHĐ / PO PHÁT SINH / THANH LÝ */}
      {settlementTargetPo && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">
                Chốt Quyết toán — {settlementTargetPo.poNumber}
              </h4>
              <button
                type="button"
                onClick={() => setSettlementTargetPo(null)}
                className="p-1 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-sm">
              <p className="text-slate-600">
                Chọn nghiệp vụ chốt cho <strong>{settlementTargetPo.partnerName}</strong>:
              </p>
              <button
                type="button"
                onClick={() => {
                  const poId = settlementTargetPo.id;
                  setSettlementTargetPo(null);
                  onOpenPoWorkspace({ mode: 'EDIT_PO', poId });
                }}
                className="w-full text-left px-3.5 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-bold text-slate-900 cursor-pointer"
              >
                1. Lập Phụ lục phát sinh / PO Phát sinh (tăng hoặc giảm khối lượng)
              </button>
              <button
                type="button"
                onClick={() => {
                  const poId = settlementTargetPo.id;
                  setSettlementTargetPo(null);
                  onOpenPoWorkspace({ mode: 'DNTT', poId });
                }}
                className="w-full text-left px-3.5 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-bold text-slate-900 cursor-pointer"
              >
                2. Lập ĐNTT Quyết toán đợt cuối gửi Kế toán
              </button>
              <button
                type="button"
                onClick={() => {
                  const poId = settlementTargetPo.id;
                  setSettlementTargetPo(null);
                  onOpenPoWorkspace({ mode: 'CONTRACT', poId });
                }}
                className="w-full text-left px-3.5 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-bold text-slate-900 cursor-pointer"
              >
                3. Mở kho Hợp đồng / Đính kèm Biên bản Thanh lý &amp; Nghiệm thu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL GỢI Ý ĐƠN GIÁ CŨ TỪ CÁC DỰ ÁN TRƯỚC */}
      {showPriceHistoryModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white overflow-hidden max-h-[82vh] flex flex-col">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">
                Gợi ý đơn giá cũ từ các dự án trước
              </h4>
              <button
                type="button"
                onClick={() => setShowPriceHistoryModal(false)}
                className="p-1 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200">
              <input
                type="text"
                value={priceHistoryQuery}
                onChange={(e) => setPriceHistoryQuery(e.target.value)}
                placeholder="Nhập tên vật tư, hạng mục hoặc nhà cung cấp..."
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>
            <div className="overflow-y-auto flex-1">
              {historicalPrices.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500">
                  Không tìm thấy lịch sử đơn giá phù hợp.
                </p>
              ) : (
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-sm font-bold text-slate-600">
                      <th className="py-2 px-3">Dự án / Ngày</th>
                      <th className="py-2 px-3">Nhà cung cấp</th>
                      <th className="py-2 px-3">Hạng mục</th>
                      <th className="py-2 px-3 text-right">Đơn giá (VNĐ)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {historicalPrices.map((it) => (
                      <tr key={it.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-slate-600">
                          <p className="font-semibold text-slate-900">{it.projectName}</p>
                          <p className="text-sm tabular-nums">
                            {it.date ? formatDateVN(it.date) : '—'}
                          </p>
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{it.vendorName}</td>
                        <td className="py-2 px-3 text-slate-700">{it.itemName}</td>
                        <td className="py-2 px-3 text-right font-extrabold tabular-nums text-slate-900">
                          {formatVND(it.unitPrice)}/{it.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL SCAN CCCD TỰ TRA MST CÁ NHÂN */}
      {showCccdModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">
                Scan CCCD &amp; Tự tra MST cá nhân
                {cccdTargetPo ? ` · ${cccdTargetPo.poNumber}` : ''}
              </h4>
              <button
                type="button"
                onClick={() => setShowCccdModal(false)}
                className="p-1 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-sm">
              <label className="flex items-center justify-center gap-2 w-full py-3 rounded-lg border border-dashed border-slate-400 bg-slate-50 hover:bg-slate-100 font-bold text-slate-800 cursor-pointer">
                {cccdScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang quét ảnh CCCD...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>Chọn / Chụp ảnh mặt trước CCCD</span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  disabled={cccdScanning}
                  onChange={(e) => {
                    void handleScanCccdFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>

              <div className="space-y-2">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-0.5">
                    Họ và tên tổ trưởng / cá nhân
                  </label>
                  <input
                    type="text"
                    value={cccdResult.fullName}
                    onChange={(e) =>
                      setCccdResult((p) => ({ ...p, fullName: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-0.5">
                      Số CCCD (12 số)
                    </label>
                    <input
                      type="text"
                      value={cccdResult.idNumber}
                      onChange={(e) =>
                        setCccdResult((p) => ({
                          ...p,
                          idNumber: e.target.value,
                          personalTaxCode: p.personalTaxCode || e.target.value,
                        }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-0.5">
                      MST cá nhân (theo định danh)
                    </label>
                    <input
                      type="text"
                      value={cccdResult.personalTaxCode}
                      onChange={(e) =>
                        setCccdResult((p) => ({ ...p, personalTaxCode: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50/50 text-sm font-mono font-bold tabular-nums text-emerald-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-0.5">
                    Địa chỉ thường trú
                  </label>
                  <input
                    type="text"
                    value={cccdResult.address}
                    onChange={(e) =>
                      setCccdResult((p) => ({ ...p, address: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {cccdTargetPo && (
                  <button
                    type="button"
                    onClick={() => {
                      const poId = cccdTargetPo.id;
                      setShowCccdModal(false);
                      onOpenPoWorkspace({ mode: 'EDIT_PO', poId });
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold cursor-pointer"
                  >
                    Mở PO để cập nhật hồ sơ
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowCccdModal(false)}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
