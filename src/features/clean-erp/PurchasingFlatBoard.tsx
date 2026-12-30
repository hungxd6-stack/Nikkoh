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
import { resolveLaborTncnRateForPo } from '../../utils/purchaseOrders';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { updateDuAnDirect } from '../../services/nikkohStore';
import { extractCccdFromImages } from '../../services/cccdOcrService';
import { listPoVaultDocs } from '../../utils/projectProgress';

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
}

type DocSlotKey = 'HD' | 'PLHD' | 'NT' | 'TL';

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
  isWaitingDirectorApproval: boolean;
  pendingAddendumId?: string;
  executiveStatusLabel: string;
  needsAction: boolean;
  nextActionLabel: string;
  nextActionBtnClass: string;
  nextActionMode: PurchasingBoardOpenAction['mode'] | 'SETTLEMENT_MODAL' | 'NONE';
  waitingLabel: string;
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
  isWaitingDirectorApproval: boolean;
  pendingApprovalPo?: PurchaseOrder;
  pendingAddendumId?: string;
  executiveStatusLabel: string;
  needsMyAction: boolean;
  nextActionLabel: string;
  nextActionBtnClass: string;
  nextActionMode: PurchasingBoardOpenAction['mode'] | 'SETTLEMENT_MODAL' | 'NONE';
  waitingLabel: string;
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
  onApprovePurchaseOrderTier,
  onRequestPoMissingInfo,
  onApproveInlineAddendumByDirector,
}) => {
  const isStaffPurchasingMode = !isExecutiveMode && !isReadOnlyBoard;
  const [filterMode, setFilterMode] = useState<PurchasingBoardFilter>(
    isReadOnlyBoard ? 'ALL' : 'MY_TASKS'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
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

    // 1 & 2: Chỉ hiển thị hàng chờ lập PO trong chế độ nhân viên Purchasing
    if (isStaffPurchasingMode) {
      // 1. Đề xuất hiện trường đã được PM duyệt -> Chờ Purchasing lập PO ngay
      for (const prop of project.fieldPoProposals ?? []) {
        if (prop.status !== 'PENDING_PURCHASING') continue;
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
          isWaitingDirectorApproval: false,
          executiveStatusLabel: 'Chờ Purchasing lập PO',
          needsMyAction: true,
          nextActionLabel: 'Lập PO ngay',
          nextActionBtnClass: 'bg-slate-900 hover:bg-slate-800 text-white',
          nextActionMode: 'CREATE_FROM_PROPOSAL',
          waitingLabel: '',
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
          isWaitingDirectorApproval: false,
          executiveStatusLabel: 'Chưa lập PO',
          needsMyAction: true,
          nextActionLabel: 'Lập PO ngay',
          nextActionBtnClass: 'bg-slate-900 hover:bg-slate-800 text-white',
          nextActionMode: 'CREATE_FROM_CONTRACTOR',
          waitingLabel: '',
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

      // Lịch giao hàng dự kiến (lấy từ po.poDate + paymentDays hoặc ngày PO)
      const firstDueDays = (po.installments ?? []).find((i) => !i.isPaid)?.paymentDays;
      let deliveryDate: string | undefined = po.poDate?.slice(0, 10);
      if (deliveryDate && typeof firstDueDays === 'number' && firstDueDays > 0) {
        const ms = Date.parse(`${deliveryDate}T00:00:00Z`);
        if (Number.isFinite(ms)) {
          deliveryDate = new Date(ms + firstDueDays * 86_400_000).toISOString().slice(0, 10);
        }
      }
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
        TL: poDocs.filter((d) => d.category === 'LIQUIDATION_OTHER'),
      };
      const missingRequiredDocs =
        (grossTotal > 5_000_000 && docs.HD.length === 0 && !po.skipContract) ||
        (paidAmount > 0 && docs.NT.length === 0);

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
        isWaitingDirectorApproval,
        pendingAddendumId: pendingAddendum?.id,
        executiveStatusLabel,
        needsAction,
        nextActionLabel,
        nextActionBtnClass,
        nextActionMode,
        waitingLabel,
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
      return <span className="text-[11px] text-slate-400">Chưa lập PO</span>;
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
      { key: 'HD', label: 'HĐ', category: 'SIGNED_CONTRACT', files: metric.docs.HD },
      {
        key: 'PLHD',
        label: 'PLHĐ',
        category: 'SIGNED_CONTRACT',
        prefix: '[PLHĐ]',
        files: metric.docs.PLHD,
      },
      { key: 'NT', label: 'NT', category: 'ACCEPTANCE', files: metric.docs.NT },
      { key: 'TL', label: 'TL', category: 'LIQUIDATION_OTHER', files: metric.docs.TL },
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
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10px] font-bold"
              >
                <Check className="w-2.5 h-2.5 shrink-0" />
                <span>{slot.label}</span>
              </a>
            ) : (
              <span
                key={slot.key}
                className="inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-400 text-[10px] font-medium"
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
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 py-1">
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
                      <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px] font-bold">
                        <a
                          href={slot.files[0].fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 hover:bg-emerald-100"
                        >
                          <Check className="w-2.5 h-2.5 shrink-0" />
                          <span>{slot.label}</span>
                        </a>
                        <label
                          htmlFor={inputId}
                          className="px-1 py-0.5 border-l border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                          title={`Tải thêm ${slot.label}`}
                        >
                          +
                        </label>
                      </span>
                    ) : (
                      <label
                        htmlFor={inputId}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:border-slate-500 text-slate-600 text-[10px] font-semibold cursor-pointer"
                      >
                        <Upload className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                        <span>{slot.label}</span>
                      </label>
                    )}
                  </span>
                );
              })}
            </div>
            <p className="text-[10px] text-slate-500 truncate">
              {metric.docs.HD.length > 0 ? 'HĐ đủ' : 'Thiếu HĐ'}
              {' · '}
              {metric.docs.PLHD.length > 0 ? 'PL đủ' : 'PL —'}
              {' · '}
              {metric.docs.NT.length > 0 ? 'NT đủ' : 'Thiếu NT'}
              {' · '}
              {metric.docs.TL.length > 0 ? 'TL đủ' : 'Thiếu TL'}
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
            <p className="text-xs font-semibold text-slate-500">
              Ngân sách Vật tư &amp; Thầu phụ được duyệt
            </p>
            <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
              {formatVND(budgetKpis.approvedBudget)}
            </p>
          </div>
          <div className="px-4 py-3.5">
            <p className="text-xs font-semibold text-slate-500">Tổng giá trị đã chốt PO</p>
            <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
              {formatVND(budgetKpis.committedTotal)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {budgetKpis.poCount} đơn đặt hàng đang theo dõi
            </p>
          </div>
          <div className="px-4 py-3.5">
            <p className="text-xs font-semibold text-slate-500">Ngân sách khả dụng còn lại</p>
            <p
              className={`text-xl font-extrabold tabular-nums mt-1 ${
                budgetKpis.remainingBudget < 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {formatVND(budgetKpis.remainingBudget)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {budgetKpis.remainingBudget < 0
                ? 'Vượt hạn mức dự toán mua hàng'
                : 'Trong hạn mức dự toán duyệt'}
            </p>
          </div>
        </div>
      </div>

      {/* THANH LỌC 1 CHẠM + CÔNG CỤ NHANH */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {!isReadOnlyBoard && (
            <button
              type="button"
              data-testid="purchasing-filter-my-tasks"
              onClick={() => setFilterMode('MY_TASKS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                filterMode === 'MY_TASKS'
                  ? 'bg-slate-900 text-white'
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
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
              filterMode === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tất cả gói thầu ({filterCounts.all})
          </button>
          <button
            type="button"
            data-testid="purchasing-filter-due"
            onClick={() => setFilterMode('DUE_OR_MISSING_DOCS')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
              filterMode === 'DUE_OR_MISSING_DOCS'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {isExecutiveMode || isReadOnlyBoard
              ? `Thiếu chứng từ (${filterCounts.dueOrMissing})`
              : `Sắp đến hạn giao / Thiếu hồ sơ (${filterCounts.dueOrMissing})`}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-none sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã PO, nhà cung cấp..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
          {isStaffPurchasingMode && (
            <>
              <button
                type="button"
                onClick={() => {
                  setPriceHistoryQuery('');
                  setShowPriceHistoryModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
              >
                <IdCard className="w-3.5 h-3.5" />
                <span>Scan CCCD / MST</span>
              </button>
              <button
                type="button"
                data-testid="purchasing-create-po-btn"
                onClick={() => onOpenPoWorkspace({ mode: 'CREATE_PO' })}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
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
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* BẢNG PHẲNG CHUẨN EXCEL (PC: w-full table-fixed KHÔNG TRÀN NGANG · MOBILE: THẺ 1 CHẠM) */}
      <div className="rounded-xl border border-slate-300 bg-white overflow-hidden">
        {visibleRows.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
            <p className="text-sm font-bold text-slate-900">
              {filterMode === 'MY_TASKS'
                ? isExecutiveMode
                  ? 'Không còn gói thầu PO nào chờ Giám đốc phê duyệt.'
                  : 'Bạn đã xử lý xong toàn bộ gói thầu chờ Purchasing.'
                : 'Không có gói thầu nào khớp bộ lọc hiện tại.'}
            </p>
            {filterMode !== 'ALL' && flatRows.length > 0 && (
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
              >
                Xem tất cả {flatRows.length} gói thầu
              </button>
            )}
          </div>
        ) : (
          <>
            {/* MOBILE & TABLET CARDS */}
            <div className="block lg:hidden divide-y divide-slate-200">
              {visibleRows.map((row) => (
                <div key={`m-${row.rowKey}`} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-bold text-slate-500">
                        {row.codeSummary} · {row.partnerTypeLabel}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-extrabold text-slate-900 break-words">
                          {row.vendorName}
                        </p>
                        {row.variationCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-gradient-to-r from-orange-500 to-purple-600 text-white text-[10px] font-extrabold shadow-xs tabular-nums">
                            <Zap className="w-2.5 h-2.5 shrink-0" />
                            <span>
                              +{row.variationCount} PHÁT SINH ({row.variationAmount >= 0 ? '+' : ''}
                              {formatVND(row.variationAmount)})
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                    {row.deliveryStatus === 'OVERDUE' && (
                      <span className="text-[11px] font-bold text-rose-700 shrink-0">
                        Trễ giao
                      </span>
                    )}
                    {row.deliveryStatus === 'SOON' && (
                      <span className="text-[11px] font-bold text-amber-700 shrink-0">
                        Sắp hạn
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700">{row.scopeSummary}</p>
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs tabular-nums">
                    <div>
                      <p className="text-[11px] text-slate-500">Giá trị chốt</p>
                      <p className="font-extrabold text-slate-900">{formatVND(row.grossTotal)}</p>
                      {row.variationCount > 0 ? (
                        <>
                          <p className="text-[10px] text-slate-600">
                            Gốc: {formatVND(row.rootBaseAmount)}
                          </p>
                          <p className="text-[10px] font-bold text-orange-600">
                            Phát sinh: {row.variationAmount >= 0 ? '+' : ''}
                            {formatVND(row.variationAmount)}
                          </p>
                        </>
                      ) : (
                        <p className="text-[10px] text-slate-500">NET: {formatVND(row.netTotal)}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] text-slate-500">Đã chi / Còn lại</p>
                      <p className="font-bold text-emerald-700">{formatVND(row.paidAmount)}</p>
                      <p className="text-[10px] text-slate-600">
                        Còn: {formatVND(row.remainingAmount)}
                      </p>
                    </div>
                  </div>
                  {row.isLabor && (
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      Tổ thợ: Công NET <strong>{formatVND(row.laborNetPortion)}</strong> · Thuế TNCN nộp hộ{' '}
                      <strong>{formatVND(row.laborTncnPortion)}</strong>
                    </p>
                  )}
                  {isExecutiveMode ? (
                    row.isWaitingDirectorApproval && row.pendingApprovalPo ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busyPoId === row.pendingApprovalPo.id}
                            onClick={() =>
                              void handleExecutiveApprovePo(
                                row.pendingApprovalPo!,
                                row.pendingAddendumId
                              )
                            }
                            className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                          >
                            ✅ Chấp thuận PO
                          </button>
                          <button
                            type="button"
                            disabled={busyPoId === row.pendingApprovalPo.id}
                            onClick={() => {
                              setReturningPoId(row.pendingApprovalPo!.id);
                              setReturnReason('');
                            }}
                            className="py-2 px-3 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-extrabold cursor-pointer"
                          >
                            ↩️ Từ chối
                          </button>
                        </div>
                        {returningPoId === row.pendingApprovalPo.id && (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={returnReason}
                              onChange={(e) => setReturnReason(e.target.value)}
                              placeholder="Nhập lý do từ chối..."
                              className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => void handleExecutiveSubmitReturn(row.pendingApprovalPo!)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                            >
                              Gửi
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-600">
                          {row.executiveStatusLabel}
                        </span>
                        {row.rootPo && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenPoWorkspace({ mode: 'EDIT_PO', poId: row.rootPo!.id })
                            }
                            className="font-bold text-blue-700 hover:underline cursor-pointer"
                          >
                            Xem PO / ĐNTT
                          </button>
                        )}
                      </div>
                    )
                  ) : isReadOnlyBoard ? (
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">
                        {row.executiveStatusLabel}
                      </span>
                      {row.rootPo && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPoWorkspace({ mode: 'DNTT', poId: row.rootPo!.id })
                          }
                          className="font-bold text-blue-700 hover:underline cursor-pointer"
                        >
                          Mở PO / ĐNTT
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {row.nextActionMode !== 'NONE' ? (
                        <button
                          type="button"
                          onClick={() => void triggerRowNextAction(row)}
                          className={`w-full py-2.5 px-3 rounded-lg text-xs font-extrabold cursor-pointer ${row.nextActionBtnClass}`}
                        >
                          {row.nextActionLabel}
                        </button>
                      ) : (
                        <p className="text-xs font-semibold text-slate-500">{row.waitingLabel}</p>
                      )}
                      {row.kind === 'VENDOR_GROUP' && row.primaryBasePo && (
                        <button
                          type="button"
                          disabled={busyPoId === row.primaryBasePo.id}
                          onClick={() => void handleQuickCreateVariationPo(row)}
                          className="w-full py-1.5 px-3 rounded-lg border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                        >
                          + Phát sinh
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* PC FLAT EXCEL TABLE: w-full table-fixed, KHÔNG TRÀN NGANG, KHÔNG CẮT CHỮ ĐẦU DÒNG */}
            <div className="hidden lg:block w-full">
              <table className="w-full table-fixed border-collapse text-left text-xs text-slate-900 bg-white">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold text-slate-700">
                    <th className="py-2.5 px-3 border-r border-slate-200 w-[22%]">
                      Mã &amp; Nhà cung cấp / Tổ thợ
                    </th>
                    <th className="py-2.5 px-3 border-r border-slate-200 w-[19%]">
                      Hạng mục &amp; Lịch giao
                    </th>
                    <th className="py-2.5 px-3 border-r border-slate-200 text-right w-[14%]">
                      Giá trị Chốt
                    </th>
                    <th className="py-2.5 px-3 border-r border-slate-200 text-right w-[15%]">
                      Đã chi / Còn lại
                    </th>
                    <th className="py-2.5 px-3 border-r border-slate-200 w-[16%]">
                      Hồ sơ đủ / thiếu
                    </th>
                    <th className="py-2.5 px-3 text-right w-[14%]">
                      {isExecutiveMode
                        ? 'Hành động'
                        : isReadOnlyBoard
                        ? 'Trạng thái / In phiếu'
                        : 'Việc tiếp theo'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleRows.map((row) => {
                    const isExpandable =
                      row.kind === 'VENDOR_GROUP' &&
                      (row.members.length > 1 || row.variationCount > 0);
                    const isExpanded = Boolean(expandedKeys[row.rowKey]);
                    const primaryMember = row.members[0];
                    const paidPct =
                      row.grossTotal > 0
                        ? Math.min(100, Math.round((row.paidAmount / row.grossTotal) * 100))
                        : 0;

                    return (
                      <React.Fragment key={row.rowKey}>
                        <tr
                          data-testid={`clean-po-row-${row.rowKey}`}
                          className="hover:bg-slate-50/80 transition-colors align-top bg-white"
                        >
                          {/* CỘT 1: MÃ & NHÀ CUNG CẤP / TỔ THỢ + NHÃN PHÁT SINH NỔI BẬT */}
                          <td className="py-2.5 px-3 border-r border-slate-200 break-words">
                            <div className="flex items-start gap-1.5">
                              {isExpandable ? (
                                <button
                                  type="button"
                                  data-testid={`expand-po-group-${row.rowKey}`}
                                  onClick={() =>
                                    setExpandedKeys((p) => ({
                                      ...p,
                                      [row.rowKey]: !p[row.rowKey],
                                    }))
                                  }
                                  className="mt-0.5 p-0.5 rounded border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-700 cursor-pointer shrink-0"
                                  aria-label="Xổ danh sách PO Gốc & PO Phát sinh"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              ) : null}
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (row.rootPo) {
                                        onOpenPoWorkspace({
                                          mode: 'EDIT_PO',
                                          poId: row.rootPo.id,
                                        });
                                      } else {
                                        void triggerRowNextAction(row);
                                      }
                                    }}
                                    className="font-mono text-[11px] font-bold text-blue-800 hover:underline cursor-pointer text-left break-all"
                                  >
                                    {row.codeSummary}
                                  </button>
                                  <span className="text-[10px] text-slate-500">
                                    · {row.partnerTypeLabel}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-xs font-extrabold text-slate-900 leading-snug break-words">
                                    {row.vendorName}
                                  </p>
                                  {row.variationCount > 0 && (
                                    <button
                                      type="button"
                                      data-testid={`variation-badge-${row.rowKey}`}
                                      onClick={() =>
                                        setExpandedKeys((p) => ({
                                          ...p,
                                          [row.rowKey]: !p[row.rowKey],
                                        }))
                                      }
                                      title="Bấm để xổ chi tiết PO Gốc & các PO Phát sinh"
                                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-gradient-to-r from-orange-500 to-purple-600 hover:from-orange-600 hover:to-purple-700 text-white text-[10px] font-extrabold shadow-xs cursor-pointer tabular-nums transition-colors"
                                    >
                                      <Zap className="w-2.5 h-2.5 shrink-0" />
                                      <span>
                                        +{row.variationCount} PHÁT SINH (
                                        {row.variationAmount >= 0 ? '+' : ''}
                                        {formatVND(row.variationAmount)})
                                      </span>
                                    </button>
                                  )}
                                </div>
                                {isStaffPurchasingMode && (
                                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPriceHistoryQuery(row.vendorName);
                                        setShowPriceHistoryModal(true);
                                      }}
                                      className="text-slate-500 hover:text-slate-900 hover:underline cursor-pointer"
                                    >
                                      Giá cũ
                                    </button>
                                    {row.isLabor && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setCccdTargetPo(row.rootPo ?? null);
                                          setCccdResult({
                                            fullName: row.rootPo?.partnerName || row.vendorName,
                                            idNumber: row.rootPo?.partnerIdCard || '',
                                            dob: row.rootPo?.partnerDob || '',
                                            address: row.rootPo?.partnerAddress || '',
                                            personalTaxCode:
                                              row.rootPo?.partnerTaxCode ||
                                              row.rootPo?.partnerIdCard ||
                                              '',
                                          });
                                          setShowCccdModal(true);
                                        }}
                                        className="text-blue-700 font-semibold hover:underline cursor-pointer"
                                      >
                                        Scan CCCD / MST
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* CỘT 2: HẠNG MỤC & LỊCH GIAO */}
                          <td className="py-2.5 px-3 border-r border-slate-200 break-words">
                            <p
                              className="text-xs text-slate-900 font-medium line-clamp-2 leading-snug"
                              title={row.scopeSummary}
                            >
                              {row.scopeSummary}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                              <span className="inline-flex items-center gap-1 text-slate-600">
                                <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>
                                  {row.deliveryDate ? formatDateVN(row.deliveryDate) : 'Chưa đặt lịch'}
                                </span>
                              </span>
                              {row.deliveryStatus === 'SOON' && (
                                <span className="text-[10px] font-bold text-amber-800">
                                  · Sắp đến hạn giao
                                </span>
                              )}
                              {row.deliveryStatus === 'OVERDUE' && (
                                <span className="text-[10px] font-bold text-rose-700">
                                  · Trễ giao
                                  {typeof row.daysToDelivery === 'number'
                                    ? ` ${Math.abs(row.daysToDelivery)}ng`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* CỘT 3: GIÁ TRỊ CHỐT (TÁCH RÕ GỐC vs PHÁT SINH) */}
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums">
                            <p className="text-xs font-extrabold text-slate-900">
                              {formatVND(row.grossTotal)}
                            </p>
                            {row.variationCount > 0 ? (
                              <div className="mt-1 space-y-0.5 text-[10.5px]">
                                <p className="text-slate-600 font-medium">
                                  Gốc: {formatVND(row.rootBaseAmount)}
                                </p>
                                <p className="text-orange-600 font-extrabold">
                                  Phát sinh: {row.variationAmount >= 0 ? '+' : ''}
                                  {formatVND(row.variationAmount)}
                                </p>
                              </div>
                            ) : (
                              <>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  NET: {formatVND(row.netTotal)}
                                </p>
                                <p className="text-[10px] text-slate-500">{row.taxLabel}</p>
                              </>
                            )}
                          </td>

                          {/* CỘT 4: ĐÃ CHI / CÒN LẠI (TÁCH RÕ CÔNG THỢ NET VS THUẾ TNCN NỘP HỘ) */}
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums">
                            <p className="text-xs font-bold text-emerald-700">
                              {formatVND(row.paidAmount)}
                            </p>
                            <p className="text-[11px] font-semibold text-slate-700 mt-0.5">
                              Còn: {formatVND(row.remainingAmount)}
                            </p>
                            {row.isLabor && (
                              <div className="mt-1 pt-1 border-t border-slate-100 text-[10px] text-slate-600 space-y-0.5">
                                <p>Công NET: {formatVND(row.laborNetPortion)}</p>
                                <p>TNCN hộ: {formatVND(row.laborTncnPortion)}</p>
                              </div>
                            )}
                            <div className="mt-1.5 w-full h-1 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className="h-full bg-emerald-600"
                                style={{ width: `${paidPct}%` }}
                              />
                            </div>
                          </td>

                          {/* CỘT 5: HỒ SƠ ĐÍNH KÈM (KÉO THẢ TRỰC TIẾP) */}
                          <td className="py-2 px-2.5 border-r border-slate-200">
                            {renderDocDropCell(primaryMember)}
                          </td>

                          {/* CỘT 6: HÀNH ĐỘNG THEO ĐÚNG VAI TRÒ + NÚT + PHÁT SINH 1 CHẠM */}
                          <td className="py-2.5 px-3 text-right">
                            {isExecutiveMode ? (
                              row.isWaitingDirectorApproval && row.pendingApprovalPo ? (
                                <div className="flex flex-col gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`exec-po-approve-${row.pendingApprovalPo.id}`}
                                    disabled={busyPoId === row.pendingApprovalPo.id}
                                    onClick={() =>
                                      void handleExecutiveApprovePo(
                                        row.pendingApprovalPo!,
                                        row.pendingAddendumId
                                      )
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                                  >
                                    ✅ Chấp thuận PO
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`exec-po-return-${row.pendingApprovalPo.id}`}
                                    disabled={busyPoId === row.pendingApprovalPo.id}
                                    onClick={() => {
                                      setReturningPoId(row.pendingApprovalPo!.id);
                                      setReturnReason('');
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-bold cursor-pointer"
                                  >
                                    ↩️ Từ chối
                                  </button>
                                </div>
                              ) : (
                                <span
                                  className={`text-[11px] font-semibold ${
                                    row.executiveStatusLabel === 'Đã thanh toán đủ'
                                      ? 'text-emerald-700'
                                      : row.executiveStatusLabel === 'Đã trả lại bổ sung'
                                      ? 'text-rose-700'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  {row.executiveStatusLabel}
                                </span>
                              )
                            ) : isReadOnlyBoard ? (
                              <div className="space-y-1">
                                <p className="text-[11px] font-semibold text-slate-600">
                                  {row.executiveStatusLabel}
                                </p>
                                {row.rootPo && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPoWorkspace({ mode: 'DNTT', poId: row.rootPo!.id })
                                    }
                                    className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                                  >
                                    Xem PO / ĐNTT
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1.5">
                                {row.nextActionMode !== 'NONE' ? (
                                  <button
                                    type="button"
                                    data-testid={`clean-po-next-action-${row.rowKey}`}
                                    onClick={() => void triggerRowNextAction(row)}
                                    className={`w-full px-2.5 py-2 rounded-lg text-[11px] font-extrabold cursor-pointer text-center leading-tight ${row.nextActionBtnClass}`}
                                  >
                                    {row.nextActionLabel}
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-semibold text-slate-500">
                                    {row.waitingLabel}
                                  </span>
                                )}
                                {row.kind === 'VENDOR_GROUP' && row.primaryBasePo && (
                                  <button
                                    type="button"
                                    data-testid={`quick-create-variation-${row.rowKey}`}
                                    disabled={busyPoId === row.primaryBasePo.id}
                                    onClick={() => void handleQuickCreateVariationPo(row)}
                                    title="Tạo nhanh PO Phát sinh (tự kế thừa MST, STK & thông tin nhà cung cấp từ PO Gốc)"
                                    className="w-full px-2 py-1 rounded-lg border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-800 text-[11px] font-extrabold cursor-pointer text-center disabled:opacity-60 transition-colors"
                                  >
                                    {busyPoId === row.primaryBasePo.id
                                      ? 'Đang tạo...'
                                      : '+ Phát sinh'}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>

                        {/* DÒNG NHẬP LÝ DO TRẢ LẠI NGAY TẠI CHỖ (CHẾ ĐỘ GIÁM ĐỐC) */}
                        {isExecutiveMode &&
                          row.pendingApprovalPo &&
                          returningPoId === row.pendingApprovalPo.id && (
                            <tr className="bg-rose-50/70">
                              <td colSpan={6} className="px-4 py-2.5 border-t border-rose-200">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-rose-900">
                                    Lý do trả lại {row.pendingApprovalPo.poNumber}:
                                  </span>
                                  <input
                                    type="text"
                                    value={returnReason}
                                    onChange={(e) => setReturnReason(e.target.value)}
                                    placeholder="Nhập yêu cầu chỉnh sửa hoặc bổ sung gửi Purchasing..."
                                    className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-rose-600"
                                  />
                                  <button
                                    type="button"
                                    disabled={busyPoId === row.pendingApprovalPo.id}
                                    onClick={() =>
                                      void handleExecutiveSubmitReturn(row.pendingApprovalPo!)
                                    }
                                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                                  >
                                    Xác nhận trả lại
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReturningPoId(null);
                                      setReturnReason('');
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-semibold cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}

                        {/* DÒNG CON KHI BẤM XỔ NHÓM PO GỐC & PO PHÁT SINH / PHỤ LỤC */}
                        {isExpandable &&
                          isExpanded &&
                          row.members.map((sub, idx) => {
                            const activeInlineAdds = (sub.po.inlineAddendums ?? []).filter(
                              (a) => a.status !== 'CANCELLED'
                            );
                            const isVariationChild = idx > 0 || Boolean(sub.po.isAddendum);
                            return (
                              <React.Fragment key={sub.po.id}>
                                <tr
                                  className={`${
                                    isVariationChild
                                      ? 'bg-orange-50/55 hover:bg-orange-50/90'
                                      : 'bg-slate-50/90 hover:bg-slate-100/70'
                                  } align-top`}
                                >
                                  <td className="py-2 pl-7 pr-3 border-r border-slate-200 break-words">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                          isVariationChild
                                            ? 'bg-orange-100 text-orange-800 border border-orange-300'
                                            : 'bg-slate-200 text-slate-800'
                                        }`}
                                      >
                                        {idx === 0
                                          ? '↳ PO Gốc'
                                          : `↳ PO Phát sinh ${String(idx).padStart(2, '0')}`}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenPoWorkspace({
                                            mode: isReadOnlyBoard ? 'DNTT' : 'EDIT_PO',
                                            poId: sub.po.id,
                                          })
                                        }
                                        className="font-mono text-[11px] font-bold text-blue-800 hover:underline cursor-pointer"
                                      >
                                        {sub.po.poNumber}
                                      </button>
                                    </div>
                                    <p className="text-[10px] text-slate-500 mt-0.5">
                                      {sub.po.directorApproval
                                        ? '✓ Giám đốc đã duyệt'
                                        : sub.isWaitingDirectorApproval
                                        ? '⏳ Chờ Giám đốc duyệt'
                                        : sub.po.status === 'DRAFT'
                                        ? 'Bản nháp'
                                        : sub.executiveStatusLabel}
                                    </p>
                                  </td>
                                  <td className="py-2 px-3 border-r border-slate-200 break-words text-[11px] text-slate-700">
                                    {sub.po.workScope || '—'}
                                  </td>
                                  <td className="py-2 px-3 border-r border-slate-200 text-right tabular-nums text-[11px] font-bold text-slate-900">
                                    <span className={isVariationChild ? 'text-orange-700' : ''}>
                                      {isVariationChild ? '+' : ''}
                                      {formatVND(sub.baseGrossTotal)}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 border-r border-slate-200 text-right tabular-nums text-[11px]">
                                    <span className="text-emerald-700 font-semibold block">
                                      {formatVND(sub.paidAmount)}
                                    </span>
                                    <span className="text-slate-500">
                                      Còn: {formatVND(sub.remainingAmount)}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-200">
                                    {renderDocDropCell(sub)}
                                  </td>
                                  <td className="py-2 px-3 text-right">
                                    {isExecutiveMode ? (
                                      sub.isWaitingDirectorApproval ? (
                                        <div className="flex items-center justify-end gap-1">
                                          <button
                                            type="button"
                                            disabled={busyPoId === sub.po.id}
                                            onClick={() =>
                                              void handleExecutiveApprovePo(
                                                sub.po,
                                                sub.pendingAddendumId
                                              )
                                            }
                                            className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                                          >
                                            ✅ Chấp thuận
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busyPoId === sub.po.id}
                                            onClick={() => {
                                              setReturningPoId(sub.po.id);
                                              setReturnReason('');
                                            }}
                                            className="px-2 py-1 rounded border border-rose-300 bg-white text-rose-700 text-[10px] font-bold cursor-pointer"
                                          >
                                            ↩️ Từ chối
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-[10px] font-semibold text-slate-500">
                                          {sub.executiveStatusLabel}
                                        </span>
                                      )
                                    ) : isReadOnlyBoard ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenPoWorkspace({ mode: 'DNTT', poId: sub.po.id })
                                        }
                                        className="text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                                      >
                                        Mở ĐNTT
                                      </button>
                                    ) : sub.nextActionMode !== 'NONE' ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (sub.nextActionMode === 'SETTLEMENT_MODAL') {
                                            setSettlementTargetPo(sub.po);
                                          } else if (sub.nextActionMode !== 'NONE') {
                                            onOpenPoWorkspace({
                                              mode: sub.nextActionMode,
                                              poId: sub.po.id,
                                            });
                                          }
                                        }}
                                        className={`w-full px-2 py-1.5 rounded-md text-[10px] font-bold cursor-pointer ${sub.nextActionBtnClass}`}
                                      >
                                        {sub.nextActionLabel}
                                      </button>
                                    ) : (
                                      <span className="text-[10px] text-slate-500">
                                        {sub.waitingLabel}
                                      </span>
                                    )}
                                  </td>
                                </tr>

                                {activeInlineAdds.map((add, addIdx) => (
                                  <tr
                                    key={`${sub.po.id}-add-${add.id}`}
                                    className="bg-purple-50/45 hover:bg-purple-50/80 align-top"
                                  >
                                    <td className="py-2 pl-9 pr-3 border-r border-slate-200 break-words">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 border border-purple-300 text-[10px] font-extrabold">
                                          ↳ Phụ lục PS {String(addIdx + 1).padStart(2, '0')}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onOpenPoWorkspace({
                                              mode: 'EDIT_PO',
                                              poId: sub.po.id,
                                            })
                                          }
                                          className="font-mono text-[11px] font-bold text-purple-800 hover:underline cursor-pointer"
                                        >
                                          {add.addendumPoNumber || add.contractAddendumNumber || `PL-${addIdx + 1}`}
                                        </button>
                                      </div>
                                    </td>
                                    <td className="py-2 px-3 border-r border-slate-200 text-[11px] text-slate-700">
                                      {add.workScope || 'Phụ lục phát sinh nội bộ'}
                                    </td>
                                    <td className="py-2 px-3 border-r border-slate-200 text-right tabular-nums text-[11px] font-extrabold text-orange-700">
                                      {Number(add.totalAmount) >= 0 ? '+' : ''}
                                      {formatVND(Number(add.totalAmount) || 0)}
                                    </td>
                                    <td className="py-2 px-3 border-r border-slate-200 text-right text-[10px] text-slate-500">
                                      Gộp theo PO gốc
                                    </td>
                                    <td className="py-2 px-2.5 border-r border-slate-200 text-[10px] text-slate-500">
                                      Phụ lục HĐ
                                    </td>
                                    <td className="py-2 px-3 text-right">
                                      {isExecutiveMode &&
                                      add.status === 'PENDING_DIRECTOR' &&
                                      onApproveInlineAddendumByDirector ? (
                                        <button
                                          type="button"
                                          disabled={busyPoId === sub.po.id}
                                          onClick={() =>
                                            void handleExecutiveApprovePo(sub.po, add.id)
                                          }
                                          className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                                        >
                                          ✅ Duyệt PL
                                        </button>
                                      ) : (
                                        <span
                                          className={`text-[10px] font-bold ${
                                            add.status === 'APPROVED'
                                              ? 'text-emerald-700'
                                              : 'text-amber-700'
                                          }`}
                                        >
                                          {add.status === 'APPROVED'
                                            ? '✓ Đã duyệt'
                                            : '⏳ Chờ Giám đốc duyệt'}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </React.Fragment>
                            );
                          })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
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
            <div className="p-4 space-y-2.5 text-xs">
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
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>
            <div className="overflow-y-auto flex-1">
              {historicalPrices.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  Không tìm thấy lịch sử đơn giá phù hợp.
                </p>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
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
                          <p className="text-[10px] tabular-nums">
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
            <div className="p-4 space-y-3 text-xs">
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
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Họ và tên tổ trưởng / cá nhân
                  </label>
                  <input
                    type="text"
                    value={cccdResult.fullName}
                    onChange={(e) =>
                      setCccdResult((p) => ({ ...p, fullName: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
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
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      MST cá nhân (theo định danh)
                    </label>
                    <input
                      type="text"
                      value={cccdResult.personalTaxCode}
                      onChange={(e) =>
                        setCccdResult((p) => ({ ...p, personalTaxCode: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50/50 text-xs font-mono font-bold tabular-nums text-emerald-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Địa chỉ thường trú
                  </label>
                  <input
                    type="text"
                    value={cccdResult.address}
                    onChange={(e) =>
                      setCccdResult((p) => ({ ...p, address: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900"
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
                    className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    Mở PO để cập nhật hồ sơ
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowCccdModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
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
