import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  CornerUpLeft,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  Loader2,
  Lock,
  Package,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Save,
  SearchCheck,
  Send,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  DirectoryPartner,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  PaymentRequest,
  PoPartnerType,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import { COMPANY_REPRESENTATIVE_LABEL } from '../utils/companyInfo';
import {
  buildPaymentRequestPdfFilename,
  computePoDnttRemainingSummary,
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../utils/paymentRequests';
import {
  buildContractPdfFilename,
  computePoFinancials,
  formatPoDisplayNumber,
  isPurchaseOrderPaidFromSiteAdvance,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  resolveSmartInitialWorkspaceTab,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import {
  buildLivePaymentRequestForPo,
  buildPoPdfFilename,
  resolveUnifiedPoHeader,
  UnifiedPoTabId,
} from '../utils/unifiedPoWorkspace';
import { ZoomableDocumentViewport } from './ZoomableDocumentViewport';
import {
  canDirectlyCreateAddendumPo,
  canEditOrDeletePoContract as checkCanEditOrDeletePoContract,
  canInitiatePoOrAddendumProposal,
  canManagePaymentRequests,
  canPmOrSupervisorSupplementPo,
  canUnlockPostPaymentAdjustment,
  canUserOpenPoInWorkspace,
} from '../utils/permissions';
import {
  canAccountantConfirmDnttPaidNow,
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  evaluateDnttPoLimit,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
} from '../utils/documentApprovals';
import {
  canAdjustExistingPo,
  canCancelProposalOrPo,
  canHardDeleteUnlinkedOrProposedItem,
} from '../utils/poCancellationAndAdjustment';
import {
  canPurchasingResolveAudit,
  canRequestPurchasingAudit,
  getDuplicateVendorPoStats,
  normalizeVendorNameForDuplicateCheck,
} from '../utils/poDuplicateAudit';
import {
  canManageInlineAddendums,
  computeInlineAddendumAmounts,
  suggestNextInlineAddendumNumbers,
  type InlineAddendumUpsertPayload,
} from '../utils/poInlineAddendums';
import { CurrencyInput } from './CurrencyInput';
import {
  computePartnerAddendumKt02Summary,
  isPoFullyPaid,
  resolveAddendumRouting,
} from '../utils/poAddendumWorkflow';
import {
  getPoSupplementNote,
  isPoNeedsSupplement,
  isPoSupplementedReadyForPo,
  isPurchaseOrderInPrStage,
  MissingInfoFieldKey,
} from '../utils/poProposalWorkflow';
import { LinkedContractModal } from './LinkedContractModal';
import { PaidRedStamp } from './PaidRedStamp';
import { PaymentRequestPdfModal } from './PaymentRequestPdfModal';
import { PoInlineAddendumPdfModal } from './PoInlineAddendumPdfModal';
import {
  InlinePoSupplementPanel,
  PoSupplementPatch,
} from './PoMissingInfoModal';
import {
  PurchaseOrderFormHandle,
  PurchaseOrderFormModal,
} from './PurchaseOrderFormModal';
import { PurchaseOrderPdfModal } from './PurchaseOrderPdfModal';
import {
  collectPoRowAuditLogs,
  FieldAuditTriangleBadge,
  formatAuditRoleLabel,
  formatAuditTimestamp,
  sortAuditLogsNewestFirst,
} from './FieldAuditTriangleBadge';
import { DocumentStatusBadge, InfoTooltip } from './RowActionMenu';

type UnifiedRibbonTabId =
  | 'PO'
  | 'CONTRACT'
  | 'DNTT'
  | 'HISTORY';

type ContractSubViewId = 'ORIGINAL' | 'ADDENDUMS' | 'LIQUIDATION';

interface UnifiedPoWorkspaceModalProps {
  project: Project;
  currentUser: UserAccount;
  users?: UserAccount[];
  partnerDirectory?: DirectoryPartner[];
  companyLogoUrl?: string;
  /** PO đang mở (null nếu đang lập mới) */
  editingPo: PurchaseOrder | null;
  prefillContractor?: ProjectContractor | null;
  prefillFieldProposal?: FieldPoProposal | null;
  restrictedPartnerTypes?: PoPartnerType[];
  initialTab?: UnifiedPoTabId;
  initialInstallmentId?: string | null;
  canManage: boolean;
  canEditDntt: boolean;
  canConfirmPaid: boolean;
  isAccountant: boolean;
  canDelete?: boolean;
  onClose: () => void;
  onCreateNewPo?: () => void;
  /** Chỉ dành cho SUPER_ADMIN chỉ định trực tiếp tạo PO phát sinh */
  onCreateAddendumPo?: (basePo: PurchaseOrder) => void;
  /** Dành cho PM / Giám sát / SUPER_ADMIN gửi Đề xuất Phát sinh (Case A / Case B) sang Purchasing */
  onProposeAddendumPo?: (basePo: PurchaseOrder) => void;
  onSelectPo?: (targetPo: PurchaseOrder, tab?: UnifiedPoTabId) => void;
  /** Mở form bổ sung đúng các ô được Purchasing bấm BỔ SUNG (dành riêng cho PM / Giám sát) */
  onOpenSupplementModal?: (po: PurchaseOrder) => void;
  /** Lưu trực tiếp thông tin bổ sung từ khung mở khóa inline trong workspace */
  onSubmitSupplement?: (
    poId: string,
    patch: PoSupplementPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSavePo: (
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onConvertPrToPo?: (
    poId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePo?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePoTier?: (
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePo?: (poId: string) => Promise<void> | void;
  onCancelPo?: (po: PurchaseOrder) => void;
  onCancelContractor?: (contractor: ProjectContractor) => void;
  onHardDeleteContractor?: (
    contractor: ProjectContractor
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelProposal?: (proposal: FieldPoProposal) => void;
  onHardDeleteProposal?: (
    proposal: FieldPoProposal
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAdjustPo?: (po: PurchaseOrder) => void;
  onRequestPurchasingAudit?: (po: PurchaseOrder) => void;
  onConfirmPoAuditValid?: (
    poId: string,
    resolutionNote: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelDuplicatePoAudit?: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkInstallmentPaid?: (
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateLinkedContract?: (
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestMissingInfo?: (
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSkipLinkedContract?: (
    poId: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpsertInlineAddendum?: (
    rootPoId: string,
    payload: InlineAddendumUpsertPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitInlineAddendumForDirector?: (
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveInlineAddendumByDirector?: (
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelInlineAddendum?: (
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApproveContractPrint?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnContract?: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateAdHocPaymentRequest?: (
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; paymentRequest?: PaymentRequest };
  onUpsertPaymentRequest?: (
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePaymentRequestPrint?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveDnttTier?: (
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaymentRequestPaid?: (
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      };
}

function isImageUrl(url: string, name?: string): boolean {
  const probe = `${url} ${name ?? ''}`.toLowerCase();
  if (probe.startsWith('data:image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp)(\?|$|\s)/.test(probe);
}

function formatDateShort(raw?: string): string {
  if (!raw) return '—';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const [y, m, d] = trimmed.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  return trimmed;
}

export const UnifiedPoWorkspaceModal: React.FC<UnifiedPoWorkspaceModalProps> = ({
  project,
  currentUser,
  users = [],
  partnerDirectory = [],
  companyLogoUrl,
  editingPo,
  prefillContractor,
  prefillFieldProposal,
  restrictedPartnerTypes,
  initialTab,
  initialInstallmentId = null,
  canManage,
  canEditDntt,
  canConfirmPaid,
  isAccountant,
  canDelete = false,
  onClose,
  onCreateNewPo,
  onCreateAddendumPo,
  onProposeAddendumPo,
  onSelectPo,
  onOpenSupplementModal,
  onSubmitSupplement,
  onSavePo,
  onConvertPrToPo,
  onCompletePo,
  onApprovePoTier,
  onDeletePo,
  onCancelPo,
  onCancelContractor,
  onHardDeleteContractor,
  onCancelProposal,
  onHardDeleteProposal,
  onAdjustPo,
  onRequestPurchasingAudit,
  onConfirmPoAuditValid,
  onCancelDuplicatePoAudit,
  onMarkInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onSkipLinkedContract,
  onUpsertInlineAddendum,
  onSubmitInlineAddendumForDirector,
  onApproveInlineAddendumByDirector,
  onCancelInlineAddendum,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  onCreateAdHocPaymentRequest,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onApproveDnttTier,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onRequestMissingInfo,
}) => {
  // Mặc định: PO đã lưu luôn mở thẳng Bản văn bản hoàn thiện A4; PO mới chưa lưu mở form cho PURCHASING / SUPER_ADMIN / Kế toán kiêm nhiệm
  const [isEditingMode, setIsEditingMode] = useState<boolean>(
    !editingPo &&
      checkCanEditOrDeletePoContract(currentUser, false, project, users) &&
      canManage
  );
  const [activeTab, setActiveTab] = useState<UnifiedRibbonTabId>(() => {
    const raw =
      initialTab ?? resolveSmartInitialWorkspaceTab(editingPo, project.paymentRequests ?? []);
    if ((raw as string) === 'ADDENDUMS') return 'CONTRACT';
    if ((raw as string) === 'ATTACHMENTS') return 'HISTORY';
    return (raw === 'PO' || raw === 'CONTRACT' || raw === 'DNTT' ? raw : 'PO') as UnifiedRibbonTabId;
  });
  const [contractSubView, setContractSubView] = useState<ContractSubViewId>(() =>
    (initialTab as string) === 'ADDENDUMS' ? 'ADDENDUMS' : 'ORIGINAL'
  );
  const [selectedInstallmentId, setSelectedInstallmentId] = useState<string | null>(
    initialInstallmentId
  );
  const [liveDraftPo, setLiveDraftPo] = useState<PurchaseOrder | null>(editingPo);
  const [busyAction, setBusyAction] = useState<'SAVE' | 'SUBMIT' | 'PRINT' | null>(
    null
  );
  const [printTarget, setPrintTarget] = useState<UnifiedPoTabId | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmHardDeletePrefill, setConfirmHardDeletePrefill] = useState(false);
  const [hardDeletePrefillBusy, setHardDeletePrefillBusy] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [showAdHocModal, setShowAdHocModal] = useState(false);
  const [adHocLabel, setAdHocLabel] = useState('');
  const [adHocAmount, setAdHocAmount] = useState(0);
  const [adHocReason, setAdHocReason] = useState('');
  const [adHocDate, setAdHocDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [adHocError, setAdHocError] = useState<string | null>(null);
  const [adHocSubmitting, setAdHocSubmitting] = useState(false);
  const [auditResolutionNote, setAuditResolutionNote] = useState('');
  const [auditResolutionError, setAuditResolutionError] = useState<string | null>(null);
  const [auditResolutionBusy, setAuditResolutionBusy] = useState<
    'VALID' | 'CANCEL' | null
  >(null);
  const [convertingPrBusy, setConvertingPrBusy] = useState(false);
  const [checklistByPoId, setChecklistByPoId] = useState<
    Record<string, [boolean, boolean, boolean]>
  >({});

  // Pre-submit Duplicate Vendor Warning Modal state (khi lập PO mới bên ngoài trùng nhà thầu đã có PO)
  const [duplicateSaveWarning, setDuplicateSaveWarning] = useState<{
    payload: UpsertPurchaseOrderPayload;
    matchedPos: PurchaseOrder[];
    exactAmountMatch: boolean;
  } | null>(null);
  const [duplicateSaveBusy, setDuplicateSaveBusy] = useState(false);

  // Tab ④ Inline PO Addendum & Contract Supplement form + PDF preview state
  const [showInlineAddendumForm, setShowInlineAddendumForm] = useState(false);
  const [editingInlineAddendumId, setEditingInlineAddendumId] = useState<string | null>(null);
  const [inlineAddPoNumber, setInlineAddPoNumber] = useState('');
  const [inlineAddContractNo, setInlineAddContractNo] = useState('');
  const [inlineAddScope, setInlineAddScope] = useState('');
  const [inlineAddSign, setInlineAddSign] = useState<1 | -1>(1);
  const [inlineAddAbsPreTax, setInlineAddAbsPreTax] = useState<number>(0);
  const [inlineAddVatPercent, setInlineAddVatPercent] = useState<number>(8);
  const [inlineAddTncnExempt, setInlineAddTncnExempt] = useState<boolean>(true);
  const [inlineAddNote, setInlineAddNote] = useState('');
  const [inlineAddError, setInlineAddError] = useState<string | null>(null);
  const [inlineAddBusy, setInlineAddBusy] = useState(false);
  const [inlineAddActionBusyId, setInlineAddActionBusyId] = useState<string | null>(null);
  const [previewInlineAddendumId, setPreviewInlineAddendumId] = useState<string | null>(null);

  const formActionRef = useRef<PurchaseOrderFormHandle | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Guarded Save PO: cảnh báo chống lập trùng nhà thầu khi tạo PO mới bên ngoài
  const handleGuardedSavePo = async (
    payload: UpsertPurchaseOrderPayload
  ): Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }> => {
    if (!editingPo && !payload.isIndependentPackage && (payload.partnerName || '').trim()) {
      const normVendor = normalizeVendorNameForDuplicateCheck(payload.partnerName);
      const matchedPos = (project.purchaseOrders ?? []).filter(
        (p) =>
          p.status !== 'CANCELLED' &&
          normalizeVendorNameForDuplicateCheck(p.partnerName) === normVendor
      );
      if (matchedPos.length > 0) {
        const draftTotal = Math.round(
          (Number(payload.preTaxAmount) || 0) * (1 + (Number(payload.vatPercent) || 0) / 100)
        );
        const exactAmountMatch = matchedPos.some(
          (p) => Math.abs(computePoFinancials(p).totalAmount - draftTotal) <= 1000
        );
        setDuplicateSaveWarning({
          payload,
          matchedPos,
          exactAmountMatch,
        });
        return {
          ok: false,
          error:
            'Phát hiện nhà thầu này đã có PO trong dự án — vui lòng chọn xử lý trong hộp thoại cảnh báo.',
        };
      }
    }
    return onSavePo(payload);
  };

  // Sync editingPo updates from store into liveDraftPo metadata
  useEffect(() => {
    if (editingPo) {
      setLiveDraftPo((prev) =>
        prev && prev.id === editingPo.id ? { ...prev, ...editingPo } : editingPo
      );
    }
  }, [editingPo]);

  useEffect(() => {
    setAuditResolutionNote('');
    setAuditResolutionError(null);
    setAuditResolutionBusy(null);
  }, [editingPo?.id]);

  const effectivePo = liveDraftPo ?? editingPo;
  const isUnsavedDraft = !editingPo;
  const header = useMemo(() => resolveUnifiedPoHeader(effectivePo), [effectivePo]);
  const paymentRequests = project.paymentRequests ?? [];

  const duplicatePoStats = useMemo(
    () => getDuplicateVendorPoStats(project.purchaseOrders),
    [project.purchaseOrders]
  );
  const siblingActivePos = useMemo(
    () => (effectivePo ? duplicatePoStats.getSiblingActivePos(effectivePo) : []),
    [duplicatePoStats, effectivePo]
  );
  const canPurchasingHandleAuditNow = Boolean(
    editingPo &&
      effectivePo &&
      canPurchasingResolveAudit(currentUser, effectivePo, project, users) &&
      (onConfirmPoAuditValid || onCancelDuplicatePoAudit)
  );

  // Có ít nhất 1 đợt đã chi (dùng để bảo vệ xóa cứng & hiển thị trạng thái thanh toán một phần)
  const hasAnyPaidInstallment = Boolean(
    effectivePo &&
      editingPo &&
      (effectivePo.installments.some((i) => i.isPaid) ||
        paymentRequests.some(
          (r) => r.poId === effectivePo.id && r.status === 'PAID'
        ))
  );

  // CHỈ khóa cứng toàn bộ hồ sơ khi đã thanh toán đủ 100% giá trị quyết toán cuối cùng (remainingAmount <= 0)
  const isFullyPaidLocked = Boolean(
    effectivePo && editingPo && isPoFullyPaid(effectivePo, paymentRequests)
  );
  const isPaidLocked = isFullyPaidLocked;
  const isPostPayAdjustmentUnlocked = canUnlockPostPaymentAdjustment(currentUser);

  // Khi Giám đốc đã bấm APPROVED (trên PO hoặc ĐNTT) hoặc PO đã hủy -> khóa cứng sửa / xóa ở cấp PO (riêng 3 vai trò Kế toán/Purchasing/Giám đốc được mở khóa Điều chỉnh lưu vết)
  const isPoCancelled = effectivePo?.status === 'CANCELLED';
  const isPoDirectorApproved = Boolean(
    effectivePo && editingPo && effectivePo.directorApproval
  );
  const isPoEditActionLocked =
    isFullyPaidLocked || isPoDirectorApproved || isPoCancelled;

  const isPrStage = Boolean(
    effectivePo && !isPoCancelled && isPurchaseOrderInPrStage(effectivePo, paymentRequests)
  );
  const canConvertPrNow = Boolean(
    editingPo &&
      effectivePo &&
      !isPoCancelled &&
      isPrStage &&
      onConvertPrToPo &&
      canSubmitDocumentForApproval(currentUser, project, users)
  );
  const activeChecklistKey = effectivePo?.id ?? '__draft__';
  const checklistSteps: [boolean, boolean, boolean] =
    checklistByPoId[activeChecklistKey] ??
    (effectivePo?.purchasingChecklistConfirmedAt
      ? [true, true, true]
      : [false, false, false]);
  const checklistCheckedCount = checklistSteps.filter(Boolean).length;
  const allChecklistChecked = checklistCheckedCount === 3;
  const showPurchasingChecklistPanel = Boolean(
    editingPo &&
      effectivePo &&
      !isPoCancelled &&
      !isPrStage &&
      effectivePo.status === 'DRAFT' &&
      !effectivePo.directorApproval &&
      !isPoSubmittedForApproval(effectivePo) &&
      !isPoNeedsSupplement(effectivePo) &&
      canSubmitDocumentForApproval(currentUser, project, users)
  );
  const poSubmitBlockedReason =
    showPurchasingChecklistPanel && !allChecklistChecked
      ? 'Vui lòng hoàn thành Checklist kiểm tra 3 bước của Purchasing (3/3) trước khi Chốt & Gửi duyệt PO.'
      : null;

  const toggleChecklistStep = (idx: 0 | 1 | 2) => {
    setChecklistByPoId((prev) => {
      const cur: [boolean, boolean, boolean] =
        prev[activeChecklistKey] ??
        (effectivePo?.purchasingChecklistConfirmedAt
          ? [true, true, true]
          : [false, false, false]);
      const next: [boolean, boolean, boolean] = [...cur] as [boolean, boolean, boolean];
      next[idx] = !next[idx];
      return { ...prev, [activeChecklistKey]: next };
    });
  };

  const handleRunConvertPrToPo = async () => {
    if (!editingPo || !onConvertPrToPo || convertingPrBusy) return;
    setBanner(null);
    setConvertingPrBusy(true);
    try {
      const res = await onConvertPrToPo(editingPo.id);
      if (!res.ok) {
        setBanner({
          type: 'err',
          text: res.error || 'Không thể chuyển Phiếu Yêu Cầu (PR) thành Đơn đặt hàng (PO).',
        });
        return;
      }
      if (res.purchaseOrder) {
        setLiveDraftPo(res.purchaseOrder);
      }
      setIsEditingMode(false);
      setBanner({
        type: 'ok',
        text: 'Đã chuyển Phiếu Yêu Cầu (PR) thành Đơn Đặt Hàng (PO). Vui lòng kiểm tra Checklist 3 bước bên dưới rồi bấm "✓ Chốt & Gửi duyệt PO".',
      });
    } finally {
      setConvertingPrBusy(false);
    }
  };

  // PURCHASING, SUPER_ADMIN, hoặc Kế toán được ủy quyền/Auto-Fallback lập PO khi chưa thanh toán đủ 100%
  const canEditOrDeletePoContract =
    checkCanEditOrDeletePoContract(currentUser, isFullyPaidLocked, project, users) &&
    canManage;

  // Purchasing, Kế toán và Giám đốc luôn được cập nhật/điều chỉnh ĐNTT (kể cả khi đã APPROVED hoặc Đã thanh toán)
  const canEditUnpaidDnttByRole = isPostPayAdjustmentUnlocked;

  // PM (leadPmId) & Giám sát (chỉ LABOR/SUPPLIER do mình đề xuất) CHỈ được nhập liệu đúng các ô Purchasing đã bấm BỔ SUNG
  const canSupplementOnly = Boolean(
    editingPo &&
      canPmOrSupervisorSupplementPo(currentUser, effectivePo, isFullyPaidLocked, project) &&
      (onSubmitSupplement || onOpenSupplementModal)
  );

  // Chặn SITE_SUPERVISOR mở gói Nhà thầu phụ (defense-in-depth)
  const isBlockedByRoleScope = Boolean(
    effectivePo && !canUserOpenPoInWorkspace(currentUser, effectivePo)
  );

  // Body print class + Escape to close
  useEffect(() => {
    document.body.classList.add('nikkoh-print-modal-open');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showAdHocModal) {
          setShowAdHocModal(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, showAdHocModal]);

  const installments = effectivePo?.installments ?? [];
  const activeInstallmentId = useMemo(() => {
    if (
      selectedInstallmentId &&
      installments.some((i) => i.id === selectedInstallmentId)
    ) {
      return selectedInstallmentId;
    }
    return installments[0]?.id ?? null;
  }, [installments, selectedInstallmentId]);

  const livePaymentRequest = useMemo(() => {
    if (!effectivePo) return null;
    return buildLivePaymentRequestForPo(
      project,
      effectivePo,
      paymentRequests,
      activeInstallmentId,
      currentUser
    );
  }, [project, effectivePo, paymentRequests, activeInstallmentId, currentUser]);

  const isActiveDnttDirectorApproved = Boolean(livePaymentRequest?.directorApproval);
  const isActiveDnttPaid = livePaymentRequest?.status === 'PAID';
  const hasAnyDnttDirectorApproved = Boolean(
    effectivePo &&
      editingPo &&
      paymentRequests.some(
        (r) => r.poId === effectivePo.id && Boolean(r.directorApproval)
      )
  );
  // Khóa sạch các nút Sửa / Xóa PO ở thanh đáy khi chứng từ đã có dấu đỏ APPROVED, Đã thanh toán, hoặc Đã hủy
  const isBottomEditDeleteLocked = Boolean(
    isFullyPaidLocked ||
      isPoDirectorApproved ||
      isActiveDnttDirectorApproved ||
      isActiveDnttPaid ||
      isPoCancelled
  );

  useEffect(() => {
    if ((!canEditOrDeletePoContract || isBottomEditDeleteLocked) && isEditingMode) {
      setIsEditingMode(false);
    }
    if ((!canEditOrDeletePoContract || isBottomEditDeleteLocked) && confirmDelete) {
      setConfirmDelete(false);
    }
  }, [canEditOrDeletePoContract, isBottomEditDeleteLocked, isEditingMode, confirmDelete]);

  const fin = useMemo(
    () => (effectivePo ? computePoFinancials(effectivePo) : null),
    [effectivePo]
  );

  const dnttRemainingSummary = useMemo(
    () =>
      effectivePo
        ? computePoDnttRemainingSummary(project, effectivePo, paymentRequests)
        : null,
    [project, effectivePo, paymentRequests]
  );

  const isPoUnlocked = isPoUnlockedForDntt(effectivePo);
  const effectivePoPaidFromAdvance = isPurchaseOrderPaidFromSiteAdvance(effectivePo);

  const canCreateAdHocDntt = Boolean(
    editingPo &&
      isPoUnlocked &&
      !effectivePoPaidFromAdvance &&
      !isFullyPaidLocked &&
      onCreateAdHocPaymentRequest &&
      dnttRemainingSummary &&
      dnttRemainingSummary.availableAmount > 0 &&
      (currentUser.role === 'SUPER_ADMIN' ||
        currentUser.role === 'ACCOUNTANT' ||
        (currentUser.role === 'PURCHASING' &&
          canManagePaymentRequests(currentUser, project)))
  );

  const openAdHocDnttModal = () => {
    if (!dnttRemainingSummary) return;
    const seq = dnttRemainingSummary.nextSequenceNumber;
    setAdHocLabel(seq <= 1 ? 'Đợt 1 - Tạm ứng' : `Đợt ${seq} - Đột xuất`);
    setAdHocAmount(dnttRemainingSummary.availableAmount);
    setAdHocReason('');
    setAdHocDate(new Date().toISOString().slice(0, 10));
    setAdHocError(null);
    setShowAdHocModal(true);
  };

  const handleSubmitAdHocDntt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPo || !onCreateAdHocPaymentRequest || !dnttRemainingSummary) return;
    const cleanLabel = adHocLabel.trim();
    if (!cleanLabel) {
      setAdHocError('Vui lòng nhập tên đợt thanh toán.');
      return;
    }
    const cleanAmount = Math.round(Number(adHocAmount) || 0);
    if (cleanAmount <= 0) {
      setAdHocError('Số tiền đề nghị thanh toán phải lớn hơn 0 VNĐ.');
      return;
    }
    if (cleanAmount > dnttRemainingSummary.availableAmount) {
      setAdHocError(
        `Số tiền đề nghị không được vượt quá giá trị còn lại (${formatVND(
          dnttRemainingSummary.availableAmount
        )}).`
      );
      return;
    }
    setAdHocSubmitting(true);
    setAdHocError(null);
    const res = await onCreateAdHocPaymentRequest(editingPo.id, {
      label: cleanLabel,
      amount: cleanAmount,
      reason: adHocReason.trim() || undefined,
      requestDate: adHocDate,
    });
    setAdHocSubmitting(false);
    if (!res.ok) {
      setAdHocError(res.error || 'Không thể lập phiếu ĐNTT đợt tiếp theo.');
      return;
    }
    if (res.paymentRequest?.installmentId) {
      setSelectedInstallmentId(res.paymentRequest.installmentId);
    }
    setActiveTab('DNTT');
    setShowAdHocModal(false);
    setBanner({
      type: 'ok',
      text: `Đã lập ĐNTT độc lập "${cleanLabel}" (${formatVND(
        cleanAmount
      )}) — sẵn sàng bấm "✓ Chốt & Gửi duyệt".`,
    });
  };

  // Danh sách PO liên quan cùng đối tác (Tab Phát sinh & Phụ lục + Thanh chuyển nhanh ngang)
  const relatedPartnerPos = useMemo(() => {
    if (!effectivePo) return [];
    const normName = (effectivePo.partnerName || '').trim().toLowerCase();
    return (project.purchaseOrders ?? [])
      .filter((candidate) => {
        if (candidate.status === 'CANCELLED') return false;
        if (!canUserOpenPoInWorkspace(currentUser, candidate)) return false;
        if (
          effectivePo.linkedContractorId &&
          candidate.linkedContractorId &&
          candidate.linkedContractorId === effectivePo.linkedContractorId
        ) {
          return true;
        }
        return (
          normName.length > 0 &&
          (candidate.partnerName || '').trim().toLowerCase() === normName
        );
      })
      .sort((a, b) => {
        const aVar = Boolean(a.isAddendum);
        const bVar = Boolean(b.isAddendum);
        if (aVar !== bVar) return aVar ? 1 : -1;
        return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      });
  }, [project.purchaseOrders, effectivePo, currentUser]);

  const [showPackageLiquidation, setShowPackageLiquidation] = useState(false);
  const [creatingVariationBusy, setCreatingVariationBusy] = useState(false);
  const [poRejectOpen, setPoRejectOpen] = useState(false);
  const [poRejectReason, setPoRejectReason] = useState('');
  const [poApprovalBusy, setPoApprovalBusy] = useState<'SUBMIT' | 'APPROVE' | 'REJECT' | null>(
    null
  );

  useEffect(() => {
    setPoRejectOpen(false);
    setPoRejectReason('');
  }, [editingPo?.id]);

  const rootPackagePo = useMemo(
    () => relatedPartnerPos.find((p) => !p.isAddendum) ?? relatedPartnerPos[0] ?? effectivePo ?? null,
    [relatedPartnerPos, effectivePo]
  );

  const packageLiquidationSummary = useMemo(() => {
    if (relatedPartnerPos.length === 0) return null;
    let totalPreTax = 0;
    let totalTax = 0;
    let totalGross = 0;
    let totalPaid = 0;
    const rows: Array<{
      id: string;
      label: string;
      poNumber: string;
      workScope: string;
      isVariation: boolean;
      isApproved: boolean;
      preTax: number;
      tax: number;
      gross: number;
      paid: number;
      remaining: number;
    }> = [];
    let varIdx = 0;
    for (const poItem of relatedPartnerPos) {
      const fin = computePoFinancials(poItem);
      const isVar = Boolean(poItem.isAddendum);
      if (isVar) varIdx += 1;
      const paidInst = (poItem.installments ?? []).reduce(
        (s, inst) => s + (inst.isPaid ? Number(inst.amount) || 0 : 0),
        0
      );
      const paidDntt = (project.paymentRequests ?? [])
        .filter((r) => r.poId === poItem.id && r.status === 'PAID')
        .reduce((s, r) => s + Number(r.actualPaymentAmount || r.requestedAmount || 0), 0);
      const paid = Math.max(paidInst, paidDntt);
      const preTax = Number(fin.preTaxAmount || poItem.preTaxAmount || 0);
      const gross = Number(fin.totalAmount || 0);
      const tax = Math.max(0, gross - preTax);
      totalPreTax += preTax;
      totalTax += tax;
      totalGross += gross;
      totalPaid += paid;
      rows.push({
        id: poItem.id,
        label: isVar ? `PO Phát sinh ${String(varIdx).padStart(2, '0')}` : 'PO Gốc',
        poNumber: formatPoDisplayNumber(poItem.poNumber, poItem.revision),
        workScope: poItem.workScope || '',
        isVariation: isVar,
        isApproved: Boolean(poItem.directorApproval),
        preTax,
        tax,
        gross,
        paid,
        remaining: Math.max(0, gross - paid),
      });
      for (const [aIdx, add] of (poItem.inlineAddendums ?? [])
        .filter((a) => a.status === 'APPROVED')
        .entries()) {
        const aPre = Number(add.preTaxAmount) || 0;
        const aTax = Number(add.vatAmount) || 0;
        const aGross = Number(add.totalAmount) || 0;
        totalPreTax += aPre;
        totalTax += aTax;
        totalGross += aGross;
        rows.push({
          id: add.id || `${poItem.id}-add-${aIdx}`,
          label: `Phụ lục PS ${String(aIdx + 1).padStart(2, '0')}`,
          poNumber: add.addendumPoNumber || poItem.poNumber,
          workScope: add.workScope || 'Phụ lục phát sinh',
          isVariation: true,
          isApproved: true,
          preTax: aPre,
          tax: aTax,
          gross: aGross,
          paid: 0,
          remaining: aGross,
        });
      }
    }
    return {
      partnerName: rootPackagePo?.partnerName || effectivePo?.partnerName || '',
      rows,
      totalPreTax,
      totalTax,
      totalGross,
      totalPaid,
      totalRemaining: Math.max(0, totalGross - totalPaid),
    };
  }, [relatedPartnerPos, project.paymentRequests, rootPackagePo, effectivePo]);

  const handleQuickCreateVariationFromSwitcher = async () => {
    const base = rootPackagePo ?? effectivePo;
    if (!base || creatingVariationBusy) return;
    setCreatingVariationBusy(true);
    setBanner(null);
    try {
      const existingVarCount = relatedPartnerPos.filter((p) => p.isAddendum).length;
      const nextIdx = existingVarCount + 1;
      const baseNumClean = (base.poNumber || 'PO').replace(/-PS\d+$/i, '');
      const nextPoNumber = `${baseNumClean}-PS${String(nextIdx).padStart(2, '0')}`;
      const todayIso = new Date().toISOString().slice(0, 10);
      const res = await onSavePo({
        poNumber: nextPoNumber,
        poDate: todayIso,
        partnerType: base.partnerType,
        partnerCode: base.partnerCode || '',
        partnerName: base.partnerName,
        partnerAttention: base.partnerAttention || base.partnerRepName || '',
        partnerAddress: base.partnerAddress || '',
        partnerEmail: base.partnerEmail || '',
        partnerMobile: base.partnerMobile || '',
        partnerTaxCode: base.partnerTaxCode || '',
        partnerRepName: base.partnerRepName || '',
        partnerRepTitle: base.partnerRepTitle || '',
        partnerDob: base.partnerDob || '',
        partnerIdCard: base.partnerIdCard || '',
        partnerIdCardDate: base.partnerIdCardDate || '',
        partnerIdCardPlace: base.partnerIdCardPlace || '',
        partnerIdCardFrontUrl: base.partnerIdCardFrontUrl || '',
        partnerIdCardBackUrl: base.partnerIdCardBackUrl || '',
        refText: `Phát sinh từ ${base.poNumber}`,
        workScope: `Phát sinh đợt ${String(nextIdx).padStart(2, '0')} — ${base.workScope || base.partnerName}`,
        preTaxAmount: 0,
        vatPercent: base.partnerType === 'LABOR' ? 0 : base.vatPercent,
        contractNumber: base.contractNumber
          ? `${base.contractNumber}-PL${String(nextIdx).padStart(2, '0')}`
          : nextPoNumber,
        bankAccountNumber: base.bankAccountNumber || '',
        bankName: base.bankName || '',
        bankAccountHolder: base.bankAccountHolder || base.partnerName,
        startDate: todayIso,
        endDate: base.endDate || todayIso,
        warrantyMode: base.warrantyMode || 'NONE',
        warrantyRetentionPercent: base.warrantyRetentionPercent || 0,
        warrantyMonths: base.warrantyMonths || 0,
        isAddendum: true,
        parentPoId: base.id,
        linkedContractorId: base.linkedContractorId,
        installments: [
          {
            id: `ps-inst-${Date.now()}`,
            label: 'Đợt 1 - Thanh toán phát sinh 100%',
            percent: 100,
            amount: 0,
            dueCondition: 'Sau nghiệm thu khối lượng phát sinh',
            isPaid: false,
          },
        ],
      });
      if (!res.ok) {
        setBanner({ type: 'err', text: res.error || 'Không thể khởi tạo nhanh PO Phát sinh.' });
      } else if (res.purchaseOrder) {
        setBanner({
          type: 'ok',
          text: `Đã tạo nhanh ${nextPoNumber} (tự kế thừa 100% thông tin đối tác & tài khoản từ PO Gốc).`,
        });
        onSelectPo?.(res.purchaseOrder, 'PO');
        setIsEditingMode(true);
      }
    } finally {
      setCreatingVariationBusy(false);
    }
  };

  // Danh sách file đính kèm (Báo giá + CCCD 2 mặt)
  const attachments = useMemo(() => {
    if (!effectivePo) return [];
    const items: Array<{
      id: string;
      label: string;
      name: string;
      url: string;
      isImage: boolean;
    }> = [];
    const seen = new Set<string>();
    const pushIf = (id: string, label: string, url?: string, name?: string) => {
      if (!url || !url.trim() || seen.has(url.trim())) return;
      seen.add(url.trim());
      items.push({
        id,
        label,
        name: name?.trim() || label,
        url: url.trim(),
        isImage: isImageUrl(url.trim(), name),
      });
    };
    pushIf(
      'quotation',
      'File Báo giá (AI OCR)',
      effectivePo.quotationFileUrl,
      effectivePo.quotationFileName
    );
    pushIf(
      'ref-attachment',
      'Tài liệu tham chiếu / Báo giá',
      effectivePo.refAttachmentUrl,
      effectivePo.refAttachmentName
    );
    pushIf(
      'cccd-front',
      'CCCD — Mặt trước',
      effectivePo.partnerIdCardFrontUrl,
      'CCCD mặt trước'
    );
    pushIf(
      'cccd-back',
      'CCCD — Mặt sau',
      effectivePo.partnerIdCardBackUrl,
      'CCCD mặt sau'
    );
    return items;
  }, [effectivePo]);

  // Clean print orchestration: renders ONLY the requested document sheet inside `@media print`
  const triggerIndependentPdfPrint = (target: UnifiedPoTabId) => {
    if (!effectivePo) return;
    if (target === 'CONTRACT' && !header.needsContract) {
      setBanner({
        type: 'err',
        text: 'PO này không yêu cầu lập Hợp đồng (giá trị ≤ 5.000.000 VNĐ và không thuộc nhóm Nhân công).',
      });
      return;
    }
    if (target === 'DNTT' && !livePaymentRequest) {
      setBanner({
        type: 'err',
        text: effectivePoPaidFromAdvance
          ? 'PO chi từ quỹ Tạm ứng công trường — không lập Phiếu ĐNTT.'
          : 'Vui lòng thêm ít nhất 1 đợt thanh toán ở Tab PO để xuất Phiếu ĐNTT.',
      });
      return;
    }

    setBanner(null);
    const prevTitle = document.title;
    if (target === 'PO') {
      document.title = buildPoPdfFilename(effectivePo);
    } else if (target === 'CONTRACT') {
      document.title = buildContractPdfFilename(effectivePo);
    } else if (target === 'DNTT' && livePaymentRequest) {
      document.title = buildPaymentRequestPdfFilename(livePaymentRequest);
    }

    setPrintTarget(target);
    setBusyAction('PRINT');

    const cleanup = () => {
      document.title = prevTitle;
      setPrintTarget(null);
      setBusyAction(null);
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        setTimeout(cleanup, 1200);
      });
    });
  };

  // Nút [ Lưu ] trên thanh đáy khi đang ở chế độ Sửa
  const handleSaveDraftClick = async () => {
    if (isPoEditActionLocked || !formActionRef.current) return;
    setBanner(null);
    setBusyAction('SAVE');
    try {
      const saved = await formActionRef.current.validateAndSave();
      if (!saved) {
        setActiveTab('PO');
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        setBanner({
          type: 'err',
          text: 'Vui lòng kiểm tra các trường thông tin bắt buộc còn thiếu hoặc sai định dạng.',
        });
        return;
      }
      setLiveDraftPo(saved);
      setIsEditingMode(false);
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      setBanner({
        type: 'ok',
        text: 'Đã lưu hồ sơ PO thành công và cập nhật bản in A4.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Primary Footer Action: Accountant -> Xác nhận đã thanh toán
  const handleAccountantPrimaryClick = async () => {
    setBanner(null);
    if (!effectivePo) return;
    if (activeTab !== 'DNTT') {
      setActiveTab('DNTT');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      setBanner({
        type: 'ok',
        text: 'Kiểm tra số tiền thực chi, ngày chi và số UNC rồi bấm "Xác nhận đã thanh toán".',
      });
      return;
    }
    const confirmBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="dntt-confirm-paid-btn"]'
    );
    if (confirmBtn && !confirmBtn.disabled) {
      confirmBtn.click();
      return;
    }
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const switchTab = (tab: UnifiedRibbonTabId) => {
    setActiveTab(tab);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  };

  const isLabor = effectivePo?.partnerType === 'LABOR';
  const taxOrCccdLabel = isLabor ? 'CCCD' : 'MST';
  const taxOrCccdValue =
    (isLabor
      ? effectivePo?.partnerIdCard || effectivePo?.partnerTaxCode
      : effectivePo?.partnerTaxCode) || '—';

  const ribbonTabs: Array<{
    id: UnifiedRibbonTabId;
    testId: string;
    label: string;
    badge?: string | number;
    icon: React.ReactNode;
    activeClass: string;
  }> = [
    {
      id: 'PO',
      testId: 'unified-tab-po',
      label: 'ĐƠN ĐẶT HÀNG (PO)',
      badge: (() => {
        const varCount = relatedPartnerPos.filter((p) => p.isAddendum).length;
        return varCount > 0 ? `+${varCount} PS` : undefined;
      })(),
      icon: <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />,
      activeClass: 'bg-slate-900 text-white border-slate-900 shadow-sm',
    },
    {
      id: 'CONTRACT',
      testId: 'unified-tab-contract',
      label: 'HỢP ĐỒNG & PHỤ LỤC',
      badge: (() => {
        const inlineCount = (rootPackagePo?.inlineAddendums ?? effectivePo?.inlineAddendums ?? []).filter(
          (a) => a.status !== 'CANCELLED'
        ).length;
        return inlineCount > 0 ? `${inlineCount} PL` : undefined;
      })(),
      icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
      activeClass: 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm',
    },
    {
      id: 'DNTT',
      testId: 'unified-tab-dntt',
      label: 'PHIẾU ĐNTT',
      badge:
        editingPo && !effectivePoPaidFromAdvance && !isPoUnlocked && !hasAnyPaidInstallment
          ? '🔒 Chờ duyệt PO'
          : installments.length > 1
          ? `${installments.length} đợt`
          : undefined,
      icon:
        editingPo && !effectivePoPaidFromAdvance && !isPoUnlocked && !hasAnyPaidInstallment ? (
          <Lock className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Receipt className="w-3.5 h-3.5 shrink-0" />
        ),
      activeClass: 'bg-emerald-600 text-white border-emerald-700 shadow-sm',
    },
    {
      id: 'HISTORY',
      testId: 'unified-tab-history',
      label: 'LỊCH SỬ THANH TOÁN & ĐÍNH KÈM',
      badge: (() => {
        const paidCount = installments.filter((i) => i.isPaid).length;
        if (paidCount > 0 && attachments.length > 0) {
          return `${paidCount}/${installments.length} · ${attachments.length} tệp`;
        }
        if (paidCount > 0) return `${paidCount}/${installments.length}`;
        if (attachments.length > 0) return `${attachments.length} tệp`;
        return undefined;
      })(),
      icon: <History className="w-3.5 h-3.5 shrink-0" />,
      activeClass: 'bg-indigo-700 text-white border-indigo-800 shadow-sm',
    },
  ];

  const paidTotalAmount = installments
    .filter((i) => i.isPaid)
    .reduce((sum, i) => sum + i.amount, 0);

  const modalNode = (
    <div
      data-testid="unified-po-workspace-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ đặt hàng & thanh toán: ${header.partnerTitle}`}
      className="fixed inset-0 z-[85] w-screen h-screen bg-slate-100 flex flex-col overflow-hidden print:static print:h-auto print:w-auto print:bg-white print:block print:overflow-visible print-only-sheet"
    >
      {/* ================= TẦNG 1: TOP RIBBON 6 TAB NGHIỆP VỤ + THOÁT ================= */}
      <header className="no-print bg-slate-900 text-white px-3 sm:px-5 py-2 shrink-0 border-b border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Hồ sơ đặt hàng & thanh toán 6 tab"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 py-0.5"
          >
            {ribbonTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={tab.testId}
                  onClick={() => switchTab(tab.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-bold tracking-tight border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? tab.activeClass
                      : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono-tabular ${
                        active
                          ? 'bg-black/20 text-current'
                          : 'bg-slate-700 text-slate-200'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="unified-po-close-btn"
            onClick={onClose}
            aria-label="Đóng cửa sổ hồ sơ"
            title="Đóng (Esc)"
            className="shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white border border-slate-700 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </header>

      {/* ================= THANH CHUYỂN NGANG 1 CHẠM: PO GỐC ([Số tiền]) | PO PHÁT SINH 01 ([Số tiền]) | ➕ TẠO PO PHÁT SINH ================= */}
      {effectivePo && (
        <div
          data-testid="po-sibling-switcher-bar"
          className="no-print bg-white border-b border-slate-200 px-3 sm:px-5 py-2 shrink-0 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar"
        >
          <div className="flex items-center gap-1.5 shrink-0">
            {(() => {
              let vNum = 0;
              return (relatedPartnerPos.length > 0 ? relatedPartnerPos : [effectivePo]).map((sib) => {
                const isVar = Boolean(sib.isAddendum);
                if (isVar) vNum += 1;
                const isCurrent = sib.id === effectivePo.id;
                const isSibApproved = Boolean(sib.directorApproval);
                const sibTotal = computePoFinancials(sib).totalAmount;
                return (
                  <button
                    key={sib.id}
                    type="button"
                    onClick={() => {
                      setShowPackageLiquidation(false);
                      if (!isCurrent) {
                        const targetTab: UnifiedPoTabId =
                          activeTab === 'DNTT'
                            ? 'DNTT'
                            : activeTab === 'CONTRACT'
                            ? 'CONTRACT'
                            : 'PO';
                        onSelectPo?.(sib, targetTab);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      isCurrent && !showPackageLiquidation
                        ? isVar
                          ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                          : 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : isVar
                        ? 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {isVar ? (
                      <Zap className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Package className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {isVar ? `PO Phát sinh ${String(vNum).padStart(2, '0')}` : 'PO Gốc'}
                    </span>
                    <span className="font-mono-tabular text-[11px] font-extrabold">
                      ({formatVND(sibTotal)})
                    </span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isSibApproved ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                      title={isSibApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                    />
                  </button>
                );
              });
            })()}

            {(currentUser.role === 'PURCHASING' || currentUser.role === 'SUPER_ADMIN') && (
              <button
                type="button"
                data-testid="switcher-add-variation-btn"
                disabled={creatingVariationBusy}
                onClick={() => void handleQuickCreateVariationFromSwitcher()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-orange-400 bg-orange-50/80 hover:bg-orange-100 text-orange-800 text-[11px] font-extrabold cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {creatingVariationBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>➕ Tạo PO Phát sinh</span>
              </button>
            )}
          </div>

          {packageLiquidationSummary && (
            <button
              type="button"
              data-testid="switcher-package-liquidation-btn"
              onClick={() => {
                setShowPackageLiquidation(false);
                setActiveTab('CONTRACT');
                setContractSubView('LIQUIDATION');
                scrollContainerRef.current?.scrollTo({ top: 0 });
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'CONTRACT' && contractSubView === 'LIQUIDATION'
                  ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
                  : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>Biên bản Thanh lý Gói</span>
            </button>
          )}
        </div>
      )}

      {/* Feedback Banner */}
      {banner && (
        <div
          data-testid="unified-po-feedback-banner"
          className={`no-print px-4 sm:px-6 py-2 text-xs font-semibold border-b flex items-center justify-between gap-2 shrink-0 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Đóng thông báo"
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================= TẦNG 3: KHU VỰC NỘI DUNG CHÍNH (MẶC ĐỊNH BẢN IN A4) ================= */}
      <main
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto bg-slate-200/70 print:overflow-visible print:bg-white"
      >
        {/* BẢNG TỔNG HỢP THANH LÝ GÓI (CỘNG DỒN PO GỐC + TẤT CẢ PO PHÁT SINH + PHỤ LỤC) */}
        {showPackageLiquidation && packageLiquidationSummary && (
          <div
            data-testid="package-liquidation-summary-panel"
            className="max-w-5xl mx-auto my-4 bg-white rounded-xl border border-indigo-200 shadow-md overflow-hidden print:shadow-none print:border-0"
          >
            <div className="px-5 py-3.5 bg-indigo-950 text-white flex flex-wrap items-center justify-between gap-2 print:bg-white print:text-slate-950 print:border-b print:border-slate-900">
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wide">
                  📑 Tổng hợp Thanh lý Gói thầu — {packageLiquidationSummary.partnerName}
                </h2>
                <p className="text-[11px] text-indigo-200 print:text-slate-600">
                  Dự án: {project.code} · {project.name} · Gồm PO Gốc &amp; toàn bộ Phát sinh ({packageLiquidationSummary.rows.length} hạng mục)
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-indigo-950 hover:bg-indigo-50 text-xs font-bold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>In Biên bản Thanh lý Gói</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPackageLiquidation(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-900 hover:bg-indigo-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Quay lại PO</span>
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold text-slate-500">Tổng trước thuế</p>
                  <p className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {formatVND(packageLiquidationSummary.totalPreTax)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold text-slate-500">Tổng giá trị quyết toán gói</p>
                  <p className="text-sm font-extrabold text-indigo-800 tabular-nums mt-0.5">
                    {formatVND(packageLiquidationSummary.totalGross)}
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold text-emerald-700">Tổng đã thanh toán</p>
                  <p className="text-sm font-extrabold text-emerald-800 tabular-nums mt-0.5">
                    {formatVND(packageLiquidationSummary.totalPaid)}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold text-amber-800">Còn lại cần thanh lý</p>
                  <p className="text-sm font-extrabold text-amber-900 tabular-nums mt-0.5">
                    {formatVND(packageLiquidationSummary.totalRemaining)}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 text-left">
                      <th className="px-3 py-2 font-bold">Phân loại / Số PO</th>
                      <th className="px-3 py-2 font-bold">Nội dung công việc</th>
                      <th className="px-3 py-2 font-bold text-center">Trạng thái</th>
                      <th className="px-3 py-2 font-bold text-right">Giá trị chốt</th>
                      <th className="px-3 py-2 font-bold text-right">Đã chi</th>
                      <th className="px-3 py-2 font-bold text-right">Còn lại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {packageLiquidationSummary.rows.map((r) => (
                      <tr
                        key={r.id}
                        className={r.isVariation ? 'bg-orange-50/40' : 'bg-white'}
                      >
                        <td className="px-3 py-2.5">
                          <span
                            className={`font-bold ${
                              r.isVariation ? 'text-orange-700' : 'text-slate-900'
                            }`}
                          >
                            {r.label}
                          </span>
                          <p className="text-[11px] font-mono-tabular text-slate-500">
                            {r.poNumber}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{r.workScope || '—'}</td>
                        <td className="px-3 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                              r.isApproved
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {r.isApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                          {formatVND(r.gross)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-700 tabular-nums">
                          {formatVND(r.paid)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 tabular-nums">
                          {formatVND(r.remaining)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-900 text-white font-extrabold">
                      <td colSpan={3} className="px-3 py-2.5 uppercase">
                        TỔNG CỘNG THANH LÝ TOÀN GÓI
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatVND(packageLiquidationSummary.totalGross)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-300">
                        {formatVND(packageLiquidationSummary.totalPaid)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-amber-300">
                        {formatVND(packageLiquidationSummary.totalRemaining)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Nhắc nhở nổi bật cho Purchasing khi Quản lý gắn cờ kiểm tra bất thường / trùng lặp PO */}
        {effectivePo && !isPoCancelled && effectivePo.needsPurchasingAudit && (
          <div
            data-testid="unified-po-audit-resolution-panel"
            className="no-print max-w-5xl mx-auto mt-3 mx-3 sm:mx-auto rounded-xl border-2 border-orange-400 bg-orange-50/95 shadow-sm overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-orange-100/90 border-b border-orange-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SearchCheck className="w-4 h-4 text-orange-800 shrink-0" />
                <span className="text-xs font-extrabold uppercase tracking-wide text-orange-950">
                  Yêu cầu Purchasing kiểm tra bất thường / Nghi ngờ trùng lặp PO
                </span>
              </div>
              {effectivePo.auditRequestedBy && (
                <span className="text-[11px] font-semibold text-orange-900">
                  Người yêu cầu: <strong>{effectivePo.auditRequestedBy}</strong>
                  {effectivePo.auditRequestedAt
                    ? ` · ${formatDateShort(effectivePo.auditRequestedAt)}`
                    : ''}
                </span>
              )}
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="px-3 py-2 rounded-lg bg-white border border-orange-200 text-slate-900">
                <span className="font-bold text-orange-900">Nội dung nhắc kiểm tra: </span>
                <span data-testid="po-audit-requested-note" className="font-semibold">
                  {effectivePo.auditNote || 'Kiểm tra nghi ngờ trùng lặp PO cùng nhà thầu'}
                </span>
              </div>

              {siblingActivePos.length > 0 && (
                <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      Có {siblingActivePos.length + 1} PO đang hoạt động cùng nhà thầu &ldquo;
                      {effectivePo.partnerName}&rdquo; trong dự án này:
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {siblingActivePos.map((sib) => {
                      const sibFin = computePoFinancials(sib);
                      const sibEff =
                        sibFin.hasFinalSettlement && (sibFin.finalSettlementAmount ?? 0) > 0
                          ? sibFin.finalSettlementAmount!
                          : sibFin.totalAmount;
                      return (
                        <button
                          key={sib.id}
                          type="button"
                          onClick={() => onSelectPo?.(sib, 'PO')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-semibold text-[11px] cursor-pointer"
                        >
                          <span>{formatPoDisplayNumber(sib.poNumber, sib.revision)}</span>
                          <span className="text-amber-800">({formatVND(sibEff)})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {canPurchasingHandleAuditNow && editingPo ? (
                <div className="space-y-2.5 pt-1">
                  <div>
                    <label
                      htmlFor="po-audit-resolution-note"
                      className="block text-[11px] font-bold text-slate-700 mb-1"
                    >
                      Ghi chú giải trình / Lý do xử lý của Purchasing{' '}
                      <span className="text-rose-600">*</span>
                    </label>
                    <textarea
                      id="po-audit-resolution-note"
                      data-testid="po-audit-resolution-note-input"
                      rows={2}
                      value={auditResolutionNote}
                      onChange={(e) => {
                        setAuditResolutionNote(e.target.value);
                        if (auditResolutionError) setAuditResolutionError(null);
                      }}
                      placeholder="Ví dụ: Đã kiểm tra, đây là đợt giao hàng bổ sung hợp lệ (không trùng) — hoặc — Xác nhận lập trùng với PO trước, tiến hành hủy bỏ..."
                      className="w-full px-3 py-2 rounded-lg border border-orange-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </div>
                  {auditResolutionError && (
                    <div
                      data-testid="po-audit-resolution-error"
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold"
                    >
                      {auditResolutionError}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {onConfirmPoAuditValid && (
                      <button
                        type="button"
                        data-testid="po-audit-confirm-valid-btn"
                        disabled={auditResolutionBusy !== null}
                        onClick={async () => {
                          const trimmed = auditResolutionNote.trim();
                          if (trimmed.length < 3) {
                            setAuditResolutionError(
                              'Vui lòng nhập ghi chú giải trình xác nhận hợp lệ (tối thiểu 3 ký tự).'
                            );
                            return;
                          }
                          setAuditResolutionBusy('VALID');
                          setAuditResolutionError(null);
                          try {
                            const res = await onConfirmPoAuditValid(editingPo.id, trimmed);
                            if (!res.ok) {
                              setAuditResolutionError(
                                res.error || 'Không thể xác nhận PO hợp lệ.'
                              );
                            } else {
                              setAuditResolutionNote('');
                              setBanner({
                                type: 'ok',
                                text: 'Đã xác nhận PO hợp lệ (Không trùng), tắt cờ cảnh báo và gửi phản hồi cho Quản lý.',
                              });
                            }
                          } finally {
                            setAuditResolutionBusy(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                      >
                        <span>
                          {auditResolutionBusy === 'VALID'
                            ? 'Đang xác nhận...'
                            : '✓ Xác nhận hợp lệ (Không trùng)'}
                        </span>
                      </button>
                    )}
                    {onCancelDuplicatePoAudit && (
                      <button
                        type="button"
                        data-testid="po-audit-cancel-duplicate-btn"
                        disabled={auditResolutionBusy !== null}
                        onClick={async () => {
                          const trimmed = auditResolutionNote.trim();
                          if (trimmed.length < 3) {
                            setAuditResolutionError(
                              'Vui lòng nhập lý do hủy bỏ PO trùng lặp (tối thiểu 3 ký tự).'
                            );
                            return;
                          }
                          setAuditResolutionBusy('CANCEL');
                          setAuditResolutionError(null);
                          try {
                            const res = await onCancelDuplicatePoAudit(editingPo.id, trimmed);
                            if (!res.ok) {
                              setAuditResolutionError(
                                res.error || 'Không thể hủy bỏ PO trùng lặp.'
                              );
                            } else {
                              setAuditResolutionNote('');
                              setBanner({
                                type: 'ok',
                                text: 'Đã hủy bỏ PO trùng lặp, tự động trừ khỏi tổng chi phí KT-02 và gửi thông báo cho Quản lý.',
                              });
                            }
                          } finally {
                            setAuditResolutionBusy(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                      >
                        <span>
                          {auditResolutionBusy === 'CANCEL'
                            ? 'Đang hủy bỏ...'
                            : '✕ Hủy bỏ PO trùng lặp'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] font-medium text-orange-900">
                  Đang chờ <strong>Purchasing</strong> tiếp nhận, đối chiếu và phản hồi trực tiếp trên hồ sơ PO này.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Banner xác nhận đã được Purchasing kiểm tra hợp lệ */}
        {effectivePo &&
          !isPoCancelled &&
          !effectivePo.needsPurchasingAudit &&
          effectivePo.auditStatus === 'VERIFIED_VALID' && (
            <div
              data-testid="unified-po-audit-verified-banner"
              className="no-print max-w-5xl mx-auto mt-3 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="font-bold">
                  ✓ Purchasing ({effectivePo.auditResolvedBy || 'Purchasing'}) đã kiểm tra &amp; xác nhận hợp lệ (Không trùng):
                </span>
                <span className="truncate font-medium text-emerald-900">
                  {effectivePo.auditResolvedNote}
                </span>
              </div>
            </div>
          )}

        {/* Cảnh báo mềm khi có >= 2 PO cùng nhà thầu (chưa bị gắn cờ) */}
        {effectivePo &&
          !isPoCancelled &&
          !effectivePo.needsPurchasingAudit &&
          siblingActivePos.length > 0 && (
            <div
              data-testid="unified-po-duplicate-warning-banner"
              className="no-print max-w-5xl mx-auto mt-3 px-4 py-2 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>
                  ⚠️ Có {siblingActivePos.length + 1} PO cùng nhà thầu &ldquo;{effectivePo.partnerName}&rdquo; trong dự án này (
                  {siblingActivePos
                    .map((sib) => formatPoDisplayNumber(sib.poNumber, sib.revision))
                    .join(', ')}
                  ).
                </span>
              </div>
              {editingPo &&
                onRequestPurchasingAudit &&
                canRequestPurchasingAudit(currentUser, editingPo) && (
                  <button
                    type="button"
                    data-testid="unified-banner-request-audit-btn"
                    onClick={() => onRequestPurchasingAudit(editingPo)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    <SearchCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>🔍 Yêu cầu Purchasing kiểm tra</span>
                  </button>
                )}
            </div>
          )}

        {/* Khung mở khóa trực tiếp đúng các trường thiếu cho PM / Giám sát khi trạng thái NEEDS_SUPPLEMENT */}
        {canSupplementOnly && effectivePo && onSubmitSupplement ? (
          <InlinePoSupplementPanel
            projectId={project.id}
            po={effectivePo}
            onSubmit={async (patch) => {
              const res = await onSubmitSupplement(effectivePo.id, patch);
              if (res.ok) {
                setBanner({
                  type: 'ok',
                  text: 'Đã lưu bổ sung lên Supabase và gửi thông báo lại cho Purchasing (Đã bổ sung — Chờ Purchasing).',
                });
              }
              return res;
            }}
          />
        ) : (
          canSupplementOnly &&
          editingPo && (
            <div
              data-testid="unified-supplement-banner"
              className="no-print max-w-5xl mx-auto mt-3 px-4 py-2.5 rounded-xl bg-orange-50 border border-orange-300 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-bold text-rose-900">
                  ⚠️ Purchasing yêu cầu bổ sung thông tin:
                </span>{' '}
                <span className="text-rose-800">
                  {getPoSupplementNote(effectivePo) ||
                    'Vui lòng bổ sung các trường đang thiếu để Purchasing hoàn tất PO.'}
                </span>
              </div>
              <button
                type="button"
                data-testid="unified-supplement-banner-btn"
                onClick={() => onOpenSupplementModal?.(editingPo)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>✓ Gửi bổ sung cho Purchasing</span>
              </button>
            </div>
          )
        )}

        {/* PHIẾU YÊU CẦU ĐẶT HÀNG (PR) -> 1 NÚT ⚡ TẠO PO */}
        {activeTab === 'PO' && editingPo && effectivePo && !isPoCancelled && isPrStage && (
          <div
            data-testid="unified-pr-stage-panel"
            className="no-print max-w-5xl mx-auto mt-3 px-3 sm:px-0"
          >
            <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50/90 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                    PR · Phiếu Yêu Cầu Đặt Hàng
                  </span>
                  <span className="text-xs font-extrabold text-indigo-950">
                    {isPoNeedsSupplement(effectivePo)
                      ? 'Đang chờ PM / Giám sát bổ sung thông tin còn thiếu'
                      : isPoSupplementedReadyForPo(effectivePo)
                      ? 'Hiện trường đã bổ sung đủ — Sẵn sàng chuyển sang Đơn Đặt Hàng (PO)'
                      : 'PM / Hiện trường đã gửi yêu cầu — Chờ Purchasing tiếp nhận tạo PO'}
                  </span>
                </div>
                <p className="text-[11px] text-indigo-900">
                  Bước 1: Bấm <strong>⚡ Tạo PO</strong> để chính thức tiếp nhận Phiếu Yêu Cầu thành Đơn Đặt Hàng (PO) và mở Checklist kiểm tra 3 bước trước khi gửi Giám đốc duyệt.
                </p>
              </div>
              {canConvertPrNow && !isPoNeedsSupplement(effectivePo) && (
                <button
                  type="button"
                  data-testid="unified-convert-pr-to-po-btn"
                  disabled={convertingPrBusy || busyAction !== null}
                  onClick={() => void handleRunConvertPrToPo()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Zap className="w-4 h-4 shrink-0" />
                  <span>{convertingPrBusy ? 'Đang tạo PO...' : '⚡ Tạo PO'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* CHECKLIST KIỂM TRA 3 BƯỚC CỦA PURCHASING (Bắt buộc tick 3/3 trước khi Chốt & Gửi duyệt PO) */}
        {activeTab === 'PO' && showPurchasingChecklistPanel && editingPo && effectivePo && (
          <div
            data-testid="purchasing-3step-checklist-panel"
            className="no-print max-w-5xl mx-auto mt-3 px-3 sm:px-0"
          >
            <div className="rounded-xl border border-amber-300 bg-amber-50/90 overflow-hidden shadow-xs">
              <div className="px-4 py-2.5 bg-amber-100/80 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-amber-800 shrink-0" />
                  <span className="text-xs font-extrabold text-amber-950">
                    Checklist kiểm tra 3 bước của Purchasing (Trước khi Chốt &amp; Gửi duyệt PO)
                  </span>
                </div>
                <span
                  data-testid="purchasing-checklist-progress"
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold font-mono-tabular ${
                    allChecklistChecked
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white border border-amber-300 text-amber-900'
                  }`}
                >
                  {checklistCheckedCount}/3 bước
                </span>
              </div>

              <div className="p-4 space-y-2.5 text-xs">
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white border border-amber-200 hover:border-amber-400 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="purchasing-checklist-step-1"
                    checked={checklistSteps[0]}
                    onChange={() => toggleChecklistStep(0)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">
                      Bước 1: Đối chiếu hồ sơ đối tác, {taxOrCccdLabel}, tài khoản ngân hàng &amp; file báo giá
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {effectivePo.partnerName} · {taxOrCccdLabel}: {taxOrCccdValue} · STK:{' '}
                      {effectivePo.bankAccountNumber || 'Chưa có'} ({effectivePo.bankName || 'Chưa có'}) · Đính kèm:{' '}
                      {attachments.length > 0 ? `${attachments.length} tệp` : 'Chưa đính kèm'}
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white border border-amber-200 hover:border-amber-400 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="purchasing-checklist-step-2"
                    checked={checklistSteps[1]}
                    onChange={() => toggleChecklistStep(1)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">
                      Bước 2: Kiểm tra đơn giá, VAT / Thuế TNCN, khối lượng &amp; điều kiện thanh toán
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Giá trị sau thuế: <strong className="font-mono-tabular">{formatVND(fin?.totalAmount ?? 0)}</strong> ·{' '}
                      {effectivePoPaidFromAdvance
                        ? 'Chi từ Tạm ứng công trường (không lập ĐNTT)'
                        : `${installments.length} đợt thanh toán`}{' '}
                      · {fin?.needsContract ? 'Có lập Hợp đồng' : 'Miễn Hợp đồng'}
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white border border-amber-200 hover:border-amber-400 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="purchasing-checklist-step-3"
                    checked={checklistSteps[2]}
                    onChange={() => toggleChecklistStep(2)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">
                      Bước 3: Xác nhận không lập trùng PO cùng nhà thầu &amp; phù hợp phạm vi dự toán
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {siblingActivePos.length > 0
                        ? `⚠️ Lưu ý: Đã phát hiện ${siblingActivePos.length} PO khác cùng nhà thầu trong dự án — hãy xác nhận đây là đơn tách riêng hợp lệ trước khi duyệt.`
                        : 'Chưa phát hiện PO trùng nhà thầu trong dự án.'}
                    </div>
                  </div>
                </label>

                {onCompletePo && (
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-amber-900">
                      {allChecklistChecked
                        ? '✓ Đã đủ 3/3 bước kiểm tra — sẵn sàng gửi Giám đốc duyệt PO.'
                        : 'Vui lòng tick đủ cả 3 bước kiểm tra để mở khóa nút "✓ Chốt & Gửi duyệt PO".'}
                    </span>
                    <button
                      type="button"
                      data-testid="purchasing-checklist-submit-btn"
                      disabled={!allChecklistChecked || busyAction !== null}
                      onClick={async () => {
                        if (!allChecklistChecked) return;
                        setBanner(null);
                        setBusyAction('SUBMIT');
                        try {
                          const res = await onCompletePo(editingPo.id);
                          if (!res.ok) {
                            setBanner({
                              type: 'err',
                              text: res.error || 'Không thể chốt & gửi duyệt PO.',
                            });
                          } else {
                            setIsEditingMode(false);
                            setBanner({
                              type: 'ok',
                              text: 'Đã hoàn tất Checklist 3 bước, chốt PO và chuyển thẳng Giám đốc phê duyệt.',
                            });
                          }
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>✓ Chốt &amp; Gửi duyệt PO</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* FORM NHẬP LIỆU PO: CHỈ mount & mở cho PURCHASING / Kế toán ủy quyền khi chưa thanh toán & chưa APPROVED */}
        {canEditOrDeletePoContract && !isPoEditActionLocked && (
          <div
            className={
              activeTab === 'PO' && isEditingMode
                ? 'block no-print max-w-5xl mx-auto my-3 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden'
                : 'hidden no-print'
            }
          >
            <PurchaseOrderFormModal
              embedded
              project={project}
              currentUser={currentUser}
              partnerDirectory={partnerDirectory}
              editingPo={editingPo}
              prefillContractor={prefillContractor}
              prefillFieldProposal={prefillFieldProposal}
              restrictedPartnerTypes={restrictedPartnerTypes}
              onClose={onClose}
              onSave={handleGuardedSavePo}
              onCompletePo={onCompletePo}
              onMarkInstallmentPaid={onMarkInstallmentPaid}
              onRequestMissingInfo={onRequestMissingInfo}
              allowRequestMissingInfo={canEditOrDeletePoContract}
              onOpenPrintPreview={() => triggerIndependentPdfPrint('PO')}
              onOpenLinkedContract={() => switchTab('CONTRACT')}
              onOpenPaymentRequest={(_po, instId) => {
                setSelectedInstallmentId(instId);
                switchTab('DNTT');
              }}
              onLiveDraftChange={setLiveDraftPo}
              formActionRef={formActionRef}
            />
          </div>
        )}

        {/* TAB 1 — BẢN VĂN BẢN HOÀN THIỆN PO (A4) — MẶC ĐỊNH KHI MỞ PO ĐÃ LƯU */}
        {effectivePo &&
          activeTab === 'PO' &&
          (!isEditingMode || !canEditOrDeletePoContract || isPoEditActionLocked) && (
            <div className="no-print">
              <ZoomableDocumentViewport
                label={`Đơn đặt hàng (${header.poCodeDisplay})`}
                baseWidthPx={820}
              >
                <PurchaseOrderPdfModal
                  embedded
                  project={project}
                  po={effectivePo}
                  currentUser={currentUser}
                  users={users}
                  companyLogoUrl={companyLogoUrl}
                  canManage={canEditOrDeletePoContract && !isPoEditActionLocked}
                  onCompletePo={
                    editingPo && onCompletePo ? () => onCompletePo(editingPo.id) : undefined
                  }
                  onApprovePoTier={
                    editingPo && onApprovePoTier
                      ? (tier) => onApprovePoTier(editingPo.id, tier)
                      : undefined
                  }
                  canAdjustPo={
                    !isPoCancelled &&
                    !isUnsavedDraft &&
                    Boolean(onAdjustPo) &&
                    canAdjustExistingPo(currentUser, effectivePo)
                  }
                  onOpenAdjustPo={
                    editingPo && onAdjustPo ? () => onAdjustPo(editingPo) : undefined
                  }
                  isUnsavedDraft={isUnsavedDraft}
                  isPrStage={isPrStage}
                  submitBlockedReason={poSubmitBlockedReason}
                  onClose={onClose}
                />
              </ZoomableDocumentViewport>
            </div>
          )}

        {/* BẢN IN PO SẠCH (Chỉ hiển thị khi bấm "Tải PDF: PO") */}
        {effectivePo && printTarget === 'PO' && (
          <div className="hidden print:block">
            <PurchaseOrderPdfModal
              embedded
              project={project}
              po={effectivePo}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              canManage={false}
              onClose={onClose}
            />
          </div>
        )}

        {/* TAB 2 — HỢP ĐỒNG & PHỤ LỤC (HỢP ĐỒNG GỐC · PHỤ LỤC HỢP ĐỒNG PHÁT SINH · BIÊN BẢN THANH LÝ HỢP ĐỒNG) */}
        {effectivePo && (activeTab === 'CONTRACT' || printTarget === 'CONTRACT') && (
          <div
            className={
              printTarget === 'CONTRACT'
                ? 'block'
                : activeTab === 'CONTRACT'
                ? 'block'
                : 'hidden'
            }
          >
            {/* Thanh chọn nhanh 3 hồ sơ pháp lý ngay trong Tab HỢP ĐỒNG & PHỤ LỤC */}
            <div className="no-print max-w-5xl mx-auto mt-3 mb-2 px-3 sm:px-0 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1 shadow-xs">
                <button
                  type="button"
                  data-testid="contract-subtab-original"
                  onClick={() => setContractSubView('ORIGINAL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    contractSubView === 'ORIGINAL'
                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  📄 Hợp đồng gốc ({header.contractLabel})
                </button>
                <button
                  type="button"
                  data-testid="contract-subtab-addendums"
                  onClick={() => setContractSubView('ADDENDUMS')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    contractSubView === 'ADDENDUMS'
                      ? 'bg-sky-700 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  📑 Phụ lục Hợp đồng phát sinh (
                  {(rootPackagePo?.inlineAddendums ?? effectivePo.inlineAddendums ?? []).filter(
                    (a) => a.status !== 'CANCELLED'
                  ).length}
                  )
                </button>
                <button
                  type="button"
                  data-testid="contract-subtab-liquidation"
                  onClick={() => setContractSubView('LIQUIDATION')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    contractSubView === 'LIQUIDATION'
                      ? 'bg-indigo-700 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  📋 Biên bản Thanh lý Hợp đồng (Gộp PO Gốc + Phát sinh)
                </button>
              </div>
            </div>

            {/* SUB-VIEW 2A: HỢP ĐỒNG GỐC */}
            {(contractSubView === 'ORIGINAL' || printTarget === 'CONTRACT') && (
              fin?.needsContract ? (
                <ZoomableDocumentViewport
                  label={`Hợp đồng (${header.poCodeDisplay})`}
                  baseWidthPx={820}
                >
                  <LinkedContractModal
                    embedded
                    isUnsavedDraft={isUnsavedDraft}
                    project={project}
                    po={effectivePo}
                    currentUser={currentUser}
                    canManage={canEditOrDeletePoContract}
                    onClose={onClose}
                    onSaveContract={async (updates) => {
                      if (isPaidLocked) {
                        return {
                          ok: false,
                          error: 'Hồ sơ đã thanh toán và đã khóa chỉnh sửa.',
                        };
                      }
                      if (!editingPo || !onUpdateLinkedContract) {
                        return {
                          ok: false,
                          error:
                            'Vui lòng lưu PO trước khi lưu chỉnh sửa hợp đồng.',
                        };
                      }
                      return onUpdateLinkedContract(editingPo.id, updates);
                    }}
                    onCompleteContract={async () => {
                      if (isPaidLocked) {
                        return {
                          ok: false,
                          error: 'Hồ sơ đã thanh toán và đã khóa chỉnh sửa.',
                        };
                      }
                      if (!editingPo || !onCompleteLinkedContract) {
                        return { ok: false, error: 'Chưa có PO đã lưu để gửi hợp đồng.' };
                      }
                      return onCompleteLinkedContract(editingPo.id);
                    }}
                    onSkipContract={
                      !isPaidLocked && editingPo && onSkipLinkedContract
                        ? () => onSkipLinkedContract(editingPo.id)
                        : undefined
                    }
                    onAdvanceToDntt={() => {
                      setActiveTab('DNTT');
                      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    onAccountantApprovePrint={
                      !isPaidLocked && editingPo && onAccountantApproveContractPrint
                        ? () => onAccountantApproveContractPrint(editingPo.id)
                        : undefined
                    }
                    onAccountantReturn={
                      !isPaidLocked && editingPo && onAccountantReturnContract
                        ? (reason) => onAccountantReturnContract(editingPo.id, reason)
                        : undefined
                    }
                  />
                </ZoomableDocumentViewport>
              ) : (
                <div className="p-10 text-center bg-white max-w-2xl mx-auto my-6 rounded-xl border border-slate-200 space-y-3">
                  <FileCheck2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {effectivePo.skipContract
                      ? 'Đã bỏ qua bước Hợp đồng (Chỉ làm PO & ĐNTT)'
                      : effectivePo.partnerType === 'LABOR'
                      ? 'Miễn bắt buộc Hợp đồng Giao khoán (< 5.000.000 VNĐ)'
                      : 'Không yêu cầu lập Hợp đồng'}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {effectivePo.skipContract
                      ? `Đã xác nhận bởi ${effectivePo.skipContractByName || 'Purchasing'} — Hồ sơ chuyển thẳng sang bước Phiếu ĐNTT.`
                      : effectivePo.partnerType === 'LABOR'
                      ? 'Gói Nhân công / Tổ thợ dưới 5.000.000 VNĐ được miễn lập HĐGKTG và miễn khấu trừ thuế TNCN.'
                      : 'PO nhóm Nhà thầu phụ / Nhà cung cấp có giá trị từ 5.000.000 VNĐ trở xuống chỉ cần Đơn đặt hàng (PO) và Phiếu ĐNTT.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setContractSubView('LIQUIDATION')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer"
                    >
                      <span>📋 Xem Biên bản Thanh lý Gói</span>
                    </button>
                    {!effectivePoPaidFromAdvance && (
                      <button
                        type="button"
                        onClick={() => switchTab('DNTT')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <span>→ Chuyển sang Phiếu ĐNTT</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            )}

            {/* SUB-VIEW 2C: BIÊN BẢN THANH LÝ HỢP ĐỒNG (TỰ ĐỘNG CỘNG GỘP PO GỐC + TẤT CẢ PO PHÁT SINH) */}
            {contractSubView === 'LIQUIDATION' && packageLiquidationSummary && (
              <div
                data-testid="contract-liquidation-sheet"
                className="max-w-5xl mx-auto my-4 bg-white rounded-xl border border-indigo-200 shadow-sm overflow-hidden print:shadow-none print:border-0"
              >
                <div className="px-5 py-4 bg-indigo-950 text-white flex flex-wrap items-center justify-between gap-2 print:bg-white print:text-slate-950 print:border-b-2 print:border-slate-900">
                  <div>
                    <h2 className="text-sm font-extrabold uppercase tracking-wide">
                      BIÊN BẢN THANH LÝ HỢP ĐỒNG &amp; QUYẾT TOÁN GÓI THẦU
                    </h2>
                    <p className="text-[11px] text-indigo-200 print:text-slate-700 mt-0.5">
                      Đối tác: <strong>{packageLiquidationSummary.partnerName}</strong> · Dự án:{' '}
                      {project.code} — {project.name} (Gộp PO Gốc + toàn bộ PO Phát sinh &amp; Phụ lục)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white text-indigo-950 hover:bg-indigo-50 text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>In Biên bản Thanh lý</span>
                  </button>
                </div>

                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold text-slate-500">Tổng trước thuế</p>
                      <p className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                        {formatVND(packageLiquidationSummary.totalPreTax)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold text-indigo-700">Tổng giá trị quyết toán gói</p>
                      <p className="text-sm font-extrabold text-indigo-900 tabular-nums mt-0.5">
                        {formatVND(packageLiquidationSummary.totalGross)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold text-emerald-700">Tổng đã thanh toán</p>
                      <p className="text-sm font-extrabold text-emerald-800 tabular-nums mt-0.5">
                        {formatVND(packageLiquidationSummary.totalPaid)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold text-amber-800">Giá trị còn lại thanh lý</p>
                      <p className="text-sm font-extrabold text-amber-900 tabular-nums mt-0.5">
                        {formatVND(packageLiquidationSummary.totalRemaining)}
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 text-left">
                          <th className="px-3 py-2 font-bold">Hạng mục / Số PO</th>
                          <th className="px-3 py-2 font-bold">Nội dung công việc</th>
                          <th className="px-3 py-2 font-bold text-center">Trạng thái</th>
                          <th className="px-3 py-2 font-bold text-right">Giá trị chốt</th>
                          <th className="px-3 py-2 font-bold text-right">Đã chi</th>
                          <th className="px-3 py-2 font-bold text-right">Còn lại</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {packageLiquidationSummary.rows.map((r) => (
                          <tr
                            key={r.id}
                            className={r.isVariation ? 'bg-orange-50/40' : 'bg-white'}
                          >
                            <td className="px-3 py-2.5">
                              <span
                                className={`font-bold ${
                                  r.isVariation ? 'text-orange-700' : 'text-slate-900'
                                }`}
                              >
                                {r.label}
                              </span>
                              <p className="text-[11px] font-mono-tabular text-slate-500">
                                {r.poNumber}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-slate-700">{r.workScope || '—'}</td>
                            <td className="px-3 py-2.5 text-center">
                              <span
                                className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                                  r.isApproved
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {r.isApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                              {formatVND(r.gross)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-emerald-700 tabular-nums">
                              {formatVND(r.paid)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 tabular-nums">
                              {formatVND(r.remaining)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-900 text-white font-extrabold print:bg-slate-100 print:text-slate-950">
                          <td colSpan={3} className="px-3 py-2.5 uppercase">
                            TỔNG GIÁ TRỊ THANH LÝ HỢP ĐỒNG (PO GỐC + PHÁT SINH)
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatVND(packageLiquidationSummary.totalGross)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-emerald-300 print:text-slate-950">
                            {formatVND(packageLiquidationSummary.totalPaid)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-amber-300 print:text-slate-950">
                            {formatVND(packageLiquidationSummary.totalRemaining)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Signature block for printed Biên bản Thanh lý */}
                  <div className="grid grid-cols-2 gap-6 pt-4 text-center text-xs">
                    <div>
                      <p className="font-bold uppercase text-slate-900">{COMPANY_REPRESENTATIVE_LABEL}</p>
                      <p className="italic text-[11px] text-slate-500 mt-0.5">(Ký, ghi rõ họ tên &amp; đóng dấu)</p>
                      <div className="h-16" />
                    </div>
                    <div>
                      <p className="font-bold uppercase text-slate-900">ĐẠI DIỆN BÊN B ({packageLiquidationSummary.partnerName})</p>
                      <p className="italic text-[11px] text-slate-500 mt-0.5">(Ký, ghi rõ họ tên &amp; đóng dấu)</p>
                      <div className="h-16" />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3 — PHIẾU ĐNTT (BẢN IN A4) */}
        {effectivePo && (activeTab === 'DNTT' || printTarget === 'DNTT') && (
          <div
            className={
              printTarget === 'DNTT'
                ? 'block'
                : activeTab === 'DNTT'
                ? 'block no-print'
                : 'hidden'
            }
          >
            {!effectivePoPaidFromAdvance && !isPoUnlocked && !hasAnyPaidInstallment ? (
              <div
                data-testid="unified-dntt-locked-by-po-card"
                className="p-8 sm:p-10 text-center bg-white max-w-2xl mx-auto my-6 rounded-xl border border-amber-300 shadow-xs space-y-3"
              >
                <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto">
                  <Lock className="w-6 h-6 text-amber-600" />
                </div>
                <h3 className="text-base font-extrabold text-slate-900">
                  🔒 Thẻ Phiếu ĐNTT đang bị khóa — Chờ Giám đốc duyệt PO (APPROVED)
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed max-w-lg mx-auto">
                  Theo quy trình kiểm tra tuần tự 6 bước, Đơn đặt hàng (PO) bắt buộc phải được{' '}
                  <strong>Purchasing bấm &quot;✓ Chốt &amp; Gửi duyệt PO&quot;</strong> và{' '}
                  <strong>Giám đốc ký duyệt đóng dấu đỏ APPROVED</strong> trước khi lập hoặc gửi Phiếu ĐNTT.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    data-testid="unified-dntt-back-to-po-btn"
                    onClick={() => setActiveTab('PO')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <span>← Quay lại thẻ ① ĐƠN ĐẶT HÀNG (PO)</span>
                  </button>
                </div>
              </div>
            ) : (
            <>
            {!effectivePoPaidFromAdvance &&
              (installments.length > 0 || canCreateAdHocDntt) && (
                <div
                  data-testid="dntt-installment-switcher-bar"
                  className="no-print px-4 sm:px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500 font-semibold mr-1">
                      Lịch sử ĐNTT ({installments.length} đợt):
                    </span>
                    {installments.map((inst, idx) => {
                      const active = inst.id === activeInstallmentId;
                      const matchedPr =
                        paymentRequests.find(
                          (r) =>
                            r.poId === effectivePo.id &&
                            (r.installmentId === inst.id ||
                              (inst.linkedPaymentRequestId &&
                                r.id === inst.linkedPaymentRequestId))
                        ) ??
                        effectivePo.dnttList?.find((r) => r.installmentId === inst.id);
                      const instIsPaid =
                        inst.isPaid || matchedPr?.status === 'PAID';
                      const instIsApproved =
                        !instIsPaid &&
                        Boolean(matchedPr?.directorApproval) &&
                        Boolean(matchedPr?.accountantApproval);
                      const instIsWaitingDirector =
                        !instIsPaid &&
                        !instIsApproved &&
                        Boolean(matchedPr?.accountantApproval);
                      const instIsPending =
                        !instIsPaid &&
                        !instIsApproved &&
                        !instIsWaitingDirector &&
                        (matchedPr?.status === 'COMPLETED' ||
                          Boolean(matchedPr?.requesterSignature));
                      const instIsReturned =
                        !instIsPaid &&
                        !instIsApproved &&
                        !instIsWaitingDirector &&
                        !instIsPending &&
                        Boolean(matchedPr?.returnedReason);

                      const statusChip = instIsPaid
                        ? '✓ Đã TT'
                        : instIsApproved
                        ? '✓ APPROVED'
                        : instIsWaitingDirector
                        ? '⏳ Chờ GĐ duyệt'
                        : instIsPending
                        ? '⏳ Chờ KT ký'
                        : instIsReturned
                        ? '↩ Trả lại'
                        : 'Nháp';

                      const instLogs = matchedPr?.editHistory ?? [];
                      return (
                        <div key={inst.id} className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            data-testid={`dntt-installment-tab-${inst.id}`}
                            onClick={() => setSelectedInstallmentId(inst.id)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors border inline-flex items-center gap-1.5 ${
                              active
                                ? instIsPaid
                                  ? 'bg-rose-700 text-white border-rose-800 shadow-xs'
                                  : instIsApproved
                                  ? 'bg-red-600 text-white border-red-700 shadow-xs'
                                  : 'bg-emerald-700 text-white border-emerald-800 shadow-xs'
                                : instIsPaid
                                ? 'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100'
                                : instIsApproved
                                ? 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
                                : instIsWaitingDirector || instIsPending
                                ? 'bg-sky-50 text-sky-900 border-sky-200 hover:bg-sky-100'
                                : instIsReturned
                                ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {!isPostPayAdjustmentUnlocked && (instIsPaid || instIsApproved) && (
                              <Lock className="w-2.5 h-2.5 shrink-0" />
                            )}
                            <span>{inst.label || `Đợt ${idx + 1}`}</span>
                            <span
                              className={`text-[10px] font-bold tracking-tight ${
                                active ? 'opacity-95' : 'opacity-85'
                              }`}
                            >
                              ({statusChip})
                            </span>
                          </button>
                          {instLogs.length > 0 && (
                            <FieldAuditTriangleBadge
                              logs={instLogs}
                              users={users}
                              titleHint={inst.label || `Đợt ${idx + 1}`}
                              testId={`dntt-installment-audit-pin-${inst.id}`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {canCreateAdHocDntt && (
                    <button
                      type="button"
                      data-testid="unified-add-next-installment-btn"
                      onClick={openAdHocDnttModal}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer shadow-xs whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>+ Lập ĐNTT đợt tiếp theo / Đột xuất</span>
                    </button>
                  )}
                </div>
              )}

            {livePaymentRequest ? (() => {
              const isActiveDnttPaid = livePaymentRequest.status === 'PAID';
              const isActiveDnttDirectorApproved = Boolean(livePaymentRequest.directorApproval);
              const poUnlockedForThisDntt = isPoUnlocked || isActiveDnttPaid;
              const canEditCurrentDntt =
                poUnlockedForThisDntt &&
                ((!isActiveDnttPaid &&
                  !isFullyPaidLocked &&
                  !isActiveDnttDirectorApproved &&
                  (canEditUnpaidDnttByRole || (canEditOrDeletePoContract && canEditDntt))) ||
                  isPostPayAdjustmentUnlocked);
              return (
              <ZoomableDocumentViewport
                label={`Phiếu Đề nghị Thanh toán (${livePaymentRequest.requestNumber || header.poCodeDisplay})`}
                baseWidthPx={820}
              >
              <PaymentRequestPdfModal
                embedded
                isUnsavedDraft={isUnsavedDraft}
                isPoApprovedForDntt={poUnlockedForThisDntt}
                project={project}
                paymentRequest={livePaymentRequest}
                currentUser={currentUser}
                users={users}
                companyLogoUrl={companyLogoUrl}
                canEdit={canEditCurrentDntt}
                onOpenPo={() => setActiveTab('PO')}
                onClose={onClose}
                onSaveDetails={async (reqId, updates) => {
                  if (
                    !isPostPayAdjustmentUnlocked &&
                    (isActiveDnttPaid || isFullyPaidLocked || isActiveDnttDirectorApproved)
                  ) {
                    return {
                      ok: false,
                      error: isFullyPaidLocked
                        ? 'Hồ sơ đã thanh toán đủ 100% quyết toán và đã khóa chỉnh sửa.'
                        : isActiveDnttDirectorApproved
                        ? 'Phiếu ĐNTT đã được Giám đốc phê duyệt (APPROVED) và đã khóa chỉnh sửa.'
                        : 'Phiếu ĐNTT của đợt này đã thanh toán và đã khóa chỉnh sửa. Vui lòng chọn đợt tiếp theo hoặc Đợt Quyết toán.',
                    };
                  }
                  if (!editingPo || !onUpsertPaymentRequest) {
                    return {
                      ok: false,
                      error: 'Vui lòng lưu PO trước khi sửa ĐNTT.',
                    };
                  }
                  return onUpsertPaymentRequest(reqId, updates);
                }}
                onCompleteRequest={async (reqId) => {
                  if (isActiveDnttPaid || isFullyPaidLocked || isActiveDnttDirectorApproved) {
                    return {
                      ok: false,
                      error: isFullyPaidLocked
                        ? 'Hồ sơ đã thanh toán đủ 100% quyết toán và đã khóa chỉnh sửa.'
                        : isActiveDnttDirectorApproved
                        ? 'Phiếu ĐNTT đã được Giám đốc phê duyệt (APPROVED).'
                        : 'Phiếu ĐNTT của đợt này đã thanh toán.',
                    };
                  }
                  if (!editingPo || !onCompletePaymentRequest) {
                    return { ok: false, error: 'Chưa có phiếu ĐNTT đã lưu.' };
                  }
                  return onCompletePaymentRequest(reqId);
                }}
                onAccountantApprovePrint={
                  !isActiveDnttPaid &&
                  !isFullyPaidLocked &&
                  editingPo &&
                  onAccountantApprovePaymentRequestPrint
                    ? (reqId) => onAccountantApprovePaymentRequestPrint(reqId)
                    : undefined
                }
                onApproveDnttTier={
                  editingPo && onApproveDnttTier
                    ? (reqId, tier) => onApproveDnttTier(reqId, tier)
                    : undefined
                }
                onAccountantReturn={
                  !isActiveDnttPaid &&
                  !isFullyPaidLocked &&
                  editingPo &&
                  onAccountantReturnPaymentRequest
                    ? (reqId, reason) =>
                        onAccountantReturnPaymentRequest(reqId, reason)
                    : undefined
                }
                onConfirmPaid={async (reqId, payload) => {
                  if (
                    !canAccountantConfirmDnttPaidNow(
                      livePaymentRequest,
                      currentUser,
                      project,
                      isUnsavedDraft
                    )
                  ) {
                    return {
                      ok: false,
                      error: '🔒 Chờ Giám đốc duyệt ĐNTT (APPROVED) mới được đi tiền.',
                    };
                  }
                  if (!editingPo || !onConfirmPaymentRequestPaid) {
                    return {
                      ok: false,
                      error: 'Chưa kết nối thao tác xác nhận thanh toán ĐNTT.',
                    };
                  }
                  return onConfirmPaymentRequestPaid(reqId, payload);
                }}
                onOpenRemainderRequest={(remainderId) => {
                  const rem = paymentRequests.find((r) => r.id === remainderId);
                  if (rem?.installmentId) {
                    setSelectedInstallmentId(rem.installmentId);
                  }
                }}
              />
              </ZoomableDocumentViewport>
              );
            })() : (
              <div className="p-10 text-center bg-white max-w-2xl mx-auto my-6 rounded-xl border border-slate-200 space-y-2">
                <Receipt className="w-10 h-10 text-slate-400 mx-auto" />
                <h3 className="text-sm font-bold text-slate-900">
                  {effectivePoPaidFromAdvance
                    ? 'PO chi từ quỹ Tạm ứng công trường'
                    : 'Chưa có đợt thanh toán'}
                </h3>
                <p className="text-xs text-slate-600">
                  {effectivePoPaidFromAdvance
                    ? 'Khoản chi này được đối trừ trực tiếp vào Sổ Tạm ứng & Hoàn ứng công trường nên không lập Phiếu ĐNTT.'
                    : 'Bấm nút Sửa bên dưới để bổ sung ít nhất 1 đợt thanh toán.'}
                </p>
              </div>
            )}
            </>
            )}
          </div>
        )}

        {/* SUB-VIEW 2B: PHỤ LỤC HỢP ĐỒNG PHÁT SINH (Gom thẳng vào Tab HỢP ĐỒNG & PHỤ LỤC — Đã xóa tab phụ PHÁT SINH & PHỤ LỤC) */}
        {activeTab === 'CONTRACT' && contractSubView === 'ADDENDUMS' && (() => {
          const allProjectPos = project.purchaseOrders ?? [];
          const rootPoForSummary = effectivePo
            ? effectivePo.isAddendum && effectivePo.parentPoId
              ? allProjectPos.find((p) => p.id === effectivePo.parentPoId) ?? effectivePo
              : effectivePo
            : null;
          const kt02PkgSummary = rootPoForSummary
            ? computePartnerAddendumKt02Summary(
                rootPoForSummary,
                allProjectPos,
                paymentRequests
              )
            : null;
          const nextRouting = effectivePo
            ? resolveAddendumRouting(project, {
                partnerName: effectivePo.partnerName,
                linkedContractorId: effectivePo.linkedContractorId,
                explicitBasePo: effectivePo,
              })
            : null;
          const canProposeAddendum = Boolean(
            canInitiatePoOrAddendumProposal(currentUser) &&
              effectivePo &&
              onProposeAddendumPo
          );
          const canManageInlineAdd = Boolean(
            editingPo &&
              rootPoForSummary &&
              onUpsertInlineAddendum &&
              canManageInlineAddendums(currentUser, project, users) &&
              rootPoForSummary.status !== 'CANCELLED'
          );
          const inlineAddendumsList = rootPoForSummary?.inlineAddendums ?? [];
          const activeInlineAddendums = inlineAddendumsList.filter(
            (a) => a.status !== 'CANCELLED'
          );
          const rootFin = rootPoForSummary ? computePoFinancials(rootPoForSummary) : null;
          const isRootLabor = rootPoForSummary?.partnerType === 'LABOR';

          // Tự động dò các đề xuất phát sinh ngoài hiện trường (PENDING_PURCHASING) cùng nhà thầu để điền sẵn
          const pendingPartnerFieldProposals = rootPoForSummary
            ? (project.fieldPoProposals ?? []).filter(
                (prop) =>
                  prop.status === 'PENDING_PURCHASING' &&
                  normalizeVendorNameForDuplicateCheck(prop.partnerName) ===
                    normalizeVendorNameForDuplicateCheck(rootPoForSummary.partnerName)
              )
            : [];

          const openNewInlineAddendumForm = (prefillProp?: FieldPoProposal) => {
            if (!rootPoForSummary) return;
            const suggested = suggestNextInlineAddendumNumbers(rootPoForSummary);
            const initAmt = prefillProp ? Math.abs(Math.round(prefillProp.amount || 0)) : 0;
            setEditingInlineAddendumId(null);
            setInlineAddPoNumber(suggested.addendumPoNumber);
            setInlineAddContractNo(suggested.contractAddendumNumber);
            setInlineAddScope(prefillProp?.workScope || '');
            setInlineAddSign(1);
            setInlineAddAbsPreTax(initAmt);
            setInlineAddVatPercent(isRootLabor ? 0 : rootPoForSummary.vatPercent ?? 8);
            setInlineAddTncnExempt(
              isRootLabor && initAmt < LABOR_TNCN_EXEMPT_THRESHOLD_VND
            );
            setInlineAddNote(
              prefillProp
                ? `Từ đề xuất hiện trường của ${prefillProp.createdByName}`
                : ''
            );
            setInlineAddError(null);
            setShowInlineAddendumForm(true);
          };

          const previewCalc = rootPoForSummary
            ? computeInlineAddendumAmounts(
                inlineAddSign * Math.abs(Math.round(inlineAddAbsPreTax || 0)),
                inlineAddVatPercent,
                rootPoForSummary.partnerType,
                isRootLabor ? inlineAddTncnExempt : undefined
              )
            : null;

          const handleSubmitInlineAddendumForm = async (e: React.FormEvent) => {
            e.preventDefault();
            if (!rootPoForSummary || !onUpsertInlineAddendum) return;
            setInlineAddError(null);
            const signedPreTax = inlineAddSign * Math.abs(Math.round(inlineAddAbsPreTax || 0));
            if (signedPreTax === 0) {
              setInlineAddError('Giá trị phát sinh phải khác 0 VNĐ.');
              return;
            }
            if (!inlineAddScope.trim()) {
              setInlineAddError('Vui lòng nhập Nội dung / Phạm vi công việc phát sinh.');
              return;
            }
            setInlineAddBusy(true);
            try {
              const res = await onUpsertInlineAddendum(rootPoForSummary.id, {
                id: editingInlineAddendumId ?? undefined,
                addendumPoNumber: inlineAddPoNumber.trim(),
                contractAddendumNumber: inlineAddContractNo.trim() || undefined,
                workScope: inlineAddScope.trim(),
                preTaxAmount: signedPreTax,
                vatPercent: isRootLabor ? (inlineAddTncnExempt ? 0 : 10) : inlineAddVatPercent,
                isTncnExempt: isRootLabor ? inlineAddTncnExempt : undefined,
                note: inlineAddNote.trim() || undefined,
              });
              if (!res.ok) {
                setInlineAddError(res.error || 'Không thể lưu PO Phát sinh / Phụ lục HĐ.');
                return;
              }
              const wasEditedExisting = Boolean(editingInlineAddendumId);
              const editedExisting = wasEditedExisting
                ? activeInlineAddendums.find((a) => a.id === editingInlineAddendumId)
                : undefined;
              setShowInlineAddendumForm(false);
              setEditingInlineAddendumId(null);
              setBanner({
                type: 'ok',
                text:
                  wasEditedExisting && editedExisting?.status !== 'DRAFT'
                    ? `Đã lưu điều chỉnh Phụ lục ${inlineAddPoNumber.trim()} và tự động đồng bộ số liệu KT-02.`
                    : `Đã lưu Phụ lục ${inlineAddPoNumber.trim()} trong hồ sơ PO gốc — Bấm "✓ Chốt & Gửi duyệt" để trình Giám đốc ký APPROVED.`,
              });
            } finally {
              setInlineAddBusy(false);
            }
          };

          return (
          <div className="no-print max-w-6xl mx-auto my-4 px-3 sm:px-4 space-y-4">
            {/* KHỐI 1: PO PHÁT SINH & PHỤ LỤC HỢP ĐỒNG NGAY TRONG HỒ SƠ PO GỐC */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-sky-50/70">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    PO Phát sinh &amp; Phụ lục Hợp đồng — {header.partnerTitle}
                  </h3>
                  <p className="text-xs text-slate-600">
                    Mọi phát sinh tăng/giảm của nhà thầu được lập &amp; duyệt ngay tại đây và tự động cộng dồn vào <strong>1 dòng KT-02 duy nhất</strong>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManageInlineAdd && (
                    <button
                      type="button"
                      data-testid="unified-create-inline-addendum-btn"
                      onClick={() => openNewInlineAddendumForm(pendingPartnerFieldProposals[0])}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold cursor-pointer shadow-xs"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>+ Lập PO Phát sinh &amp; Phụ lục HĐ</span>
                    </button>
                  )}
                  {canProposeAddendum && effectivePo && !canManageInlineAdd && (
                    <button
                      type="button"
                      data-testid="unified-propose-addendum-btn"
                      onClick={() => onProposeAddendumPo?.(effectivePo)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Đề xuất Phát sinh</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Thanh tổng hợp cộng dồn PO gốc + Phụ lục đã duyệt */}
              {rootFin && (
                <div
                  data-testid="inline-addendum-rollup-summary"
                  className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono-tabular"
                >
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Giá trị PO gốc
                    </div>
                    <div className="font-bold text-slate-900">
                      {formatVND(rootFin.totalAmount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Phát sinh đã APPROVED ({rootFin.approvedAddendumsCount} PL)
                    </div>
                    <div
                      className={`font-bold ${
                        rootFin.approvedAddendumsTotal > 0
                          ? 'text-sky-700'
                          : rootFin.approvedAddendumsTotal < 0
                          ? 'text-rose-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {rootFin.approvedAddendumsTotal > 0 ? '+' : ''}
                      {formatVND(rootFin.approvedAddendumsTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Tổng Giá trị HĐ &amp; Phụ lục
                    </div>
                    <div className="font-black text-emerald-700">
                      {formatVND(rootFin.combinedTotalAmount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Đã chi lũy kế / Còn lại
                    </div>
                    <div className="font-bold text-slate-800">
                      {formatVND(rootFin.paidTotal)} /{' '}
                      <span className="text-sky-800">
                        {formatVND(Math.max(0, rootFin.combinedTotalAmount - rootFin.paidTotal))}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Gợi ý tự điền nếu PM/Giám sát vừa gửi đề xuất phát sinh cùng nhà thầu */}
              {canManageInlineAdd && pendingPartnerFieldProposals.length > 0 && !showInlineAddendumForm && (
                <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-amber-950">
                    <strong>Có {pendingPartnerFieldProposals.length} đề xuất phát sinh từ hiện trường</strong> cho nhà thầu này ({pendingPartnerFieldProposals[0].workScope} —{' '}
                    <strong className="font-mono-tabular">
                      {formatVND(pendingPartnerFieldProposals[0].amount)}
                    </strong>
                    ).
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewInlineAddendumForm(pendingPartnerFieldProposals[0])}
                    className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Tự điền vào Form Phụ lục
                  </button>
                </div>
              )}

              {/* Form gọn lập/sửa PO Phát sinh & Phụ lục HĐ ngay trong Thẻ ④ */}
              {showInlineAddendumForm && rootPoForSummary && (
                <form
                  onSubmit={handleSubmitInlineAddendumForm}
                  data-testid="inline-addendum-form"
                  className="p-4 bg-sky-50/40 border-b border-sky-200 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold text-sky-950 uppercase">
                      {editingInlineAddendumId
                        ? 'Chỉnh sửa PO Phát sinh & Phụ lục HĐ'
                        : 'Lập mới PO Phát sinh & Phụ lục HĐ'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInlineAddendumForm(false);
                        setEditingInlineAddendumId(null);
                      }}
                      className="text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Mã PO Phát sinh *
                      </label>
                      <input
                        type="text"
                        data-testid="inline-addendum-po-number-input"
                        value={inlineAddPoNumber}
                        onChange={(e) => setInlineAddPoNumber(e.target.value)}
                        placeholder={`${rootPoForSummary.poNumber}-PS01`}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-semibold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Số Phụ lục Hợp đồng (tùy chọn)
                      </label>
                      <input
                        type="text"
                        data-testid="inline-addendum-contract-number-input"
                        value={inlineAddContractNo}
                        onChange={(e) => setInlineAddContractNo(e.target.value)}
                        placeholder="VD: PLHĐ số 01/2026..."
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nội dung / Phạm vi công việc phát sinh *
                    </label>
                    <textarea
                      rows={2}
                      data-testid="inline-addendum-scope-input"
                      value={inlineAddScope}
                      onChange={(e) => setInlineAddScope(e.target.value)}
                      placeholder="VD: Phát sinh thêm hạng mục vách thạch cao khu vực lễ tân / Giảm trừ khối lượng sơn bả..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Loại điều chỉnh
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInlineAddSign(1)}
                          className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                            inlineAddSign === 1
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          + Phát sinh tăng
                        </button>
                        <button
                          type="button"
                          onClick={() => setInlineAddSign(-1)}
                          className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                            inlineAddSign === -1
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          − Giảm trừ
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {isRootLabor
                          ? 'Giá trị thực trả Net (VNĐ) *'
                          : 'Giá trị trước thuế VAT (VNĐ) *'}
                      </label>
                      <CurrencyInput
                        value={inlineAddAbsPreTax}
                        onChangeValue={(val) => {
                          setInlineAddAbsPreTax(val);
                          if (isRootLabor) {
                            setInlineAddTncnExempt(val < LABOR_TNCN_EXEMPT_THRESHOLD_VND);
                          }
                        }}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
                      />
                    </div>

                    <div>
                      {isRootLabor ? (
                        <label className="flex items-center gap-2 py-2 px-2.5 rounded-lg border border-slate-300 bg-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={inlineAddTncnExempt}
                            onChange={(e) => setInlineAddTncnExempt(e.target.checked)}
                            className="accent-emerald-600"
                          />
                          <span className="text-[11px] font-semibold text-slate-800">
                            Miễn thuế TNCN (&lt; 5tr)
                          </span>
                        </label>
                      ) : (
                        <>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Thuế suất VAT
                          </label>
                          <select
                            value={inlineAddVatPercent}
                            onChange={(e) => setInlineAddVatPercent(Number(e.target.value))}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900"
                          >
                            <option value={0}>0% (Không VAT)</option>
                            <option value={8}>8% VAT</option>
                            <option value={10}>10% VAT</option>
                          </select>
                        </>
                      )}
                    </div>
                  </div>

                  {previewCalc && (
                    <div className="px-3 py-2 rounded-lg bg-white border border-sky-200 flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                      <span>
                        Trước thuế:{' '}
                        <strong>
                          {previewCalc.preTaxAmount > 0 ? '+' : ''}
                          {formatVND(previewCalc.preTaxAmount)}
                        </strong>
                      </span>
                      <span>
                        {isRootLabor ? 'Thuế TNCN' : `VAT (${previewCalc.vatPercent}%)`}:{' '}
                        <strong>
                          {previewCalc.vatAmount > 0 ? '+' : ''}
                          {formatVND(previewCalc.vatAmount)}
                        </strong>
                      </span>
                      <span className="text-sky-900 font-black">
                        Tổng sau thuế:{' '}
                        {previewCalc.totalAmount > 0 ? '+' : ''}
                        {formatVND(previewCalc.totalAmount)}
                      </span>
                    </div>
                  )}

                  {inlineAddError && (
                    <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800">
                      {inlineAddError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={inlineAddBusy}
                      onClick={() => {
                        setShowInlineAddendumForm(false);
                        setEditingInlineAddendumId(null);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      data-testid="inline-addendum-save-btn"
                      disabled={inlineAddBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{inlineAddBusy ? 'Đang lưu...' : 'Lưu PO Phát sinh & Phụ lục'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Danh sách Phụ lục nội bộ (inlineAddendums) */}
              {activeInlineAddendums.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Chưa có Phụ lục / Phát sinh nào bên trong PO gốc này.
                  {canManageInlineAdd && (
                    <span> Bấm <strong>&quot;+ Lập PO Phát sinh &amp; Phụ lục HĐ&quot;</strong> ở góc phải để lập ngay mà không tạo dòng trùng.</span>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activeInlineAddendums.map((addItem) => {
                    const isAddApproved = addItem.status === 'APPROVED';
                    const isAddPendingDir = addItem.status === 'PENDING_DIRECTOR';
                    const isAddDraft = addItem.status === 'DRAFT';
                    const isBusyRow = inlineAddActionBusyId === addItem.id;
                    return (
                      <div
                        key={addItem.id}
                        data-testid={`inline-addendum-row-${addItem.id}`}
                        className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isAddApproved
                            ? 'bg-emerald-50/35'
                            : isAddPendingDir
                            ? 'bg-amber-50/40'
                            : 'bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 font-mono-tabular font-extrabold text-xs text-slate-900">
                              <span>{addItem.addendumPoNumber}</span>
                              <FieldAuditTriangleBadge
                                logs={(addItem.editHistory ?? []).filter(
                                  (l) => l.fieldKey === 'addendumPoNumber'
                                )}
                                users={users}
                                titleHint="Mã PO Phát sinh"
                              />
                            </span>
                            {addItem.contractAddendumNumber && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700">
                                <span>{addItem.contractAddendumNumber}</span>
                                <FieldAuditTriangleBadge
                                  logs={(addItem.editHistory ?? []).filter(
                                    (l) => l.fieldKey === 'contractAddendumNumber'
                                  )}
                                  users={users}
                                  titleHint="Số Phụ lục HĐ"
                                />
                              </span>
                            )}
                            {isAddApproved ? (
                              <span className="px-2 py-0.5 rounded border border-red-400 bg-red-50 text-red-700 text-[10px] font-black tracking-wide">
                                ✓ APPROVED
                              </span>
                            ) : isAddPendingDir ? (
                              <span className="px-2 py-0.5 rounded border border-amber-300 bg-amber-100 text-amber-900 text-[10px] font-bold">
                                ⏳ Chờ Giám đốc duyệt
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-slate-700 text-[10px] font-bold">
                                Bản nháp
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500 font-mono-tabular">
                              · {formatDateShort(addItem.createdDate)}
                            </span>
                          </div>
                          <div className="inline-flex items-center gap-1 text-xs text-slate-800 font-medium">
                            <span>{addItem.workScope}</span>
                            <FieldAuditTriangleBadge
                              logs={(addItem.editHistory ?? []).filter(
                                (l) => l.fieldKey === 'workScope'
                              )}
                              users={users}
                              titleHint="Nội dung công việc"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular">
                            <span
                              className={`inline-flex items-center gap-1 font-black ${
                                addItem.totalAmount >= 0 ? 'text-sky-800' : 'text-rose-700'
                              }`}
                            >
                              <span>
                                {addItem.totalAmount > 0 ? '+' : ''}
                                {formatVND(addItem.totalAmount)}
                              </span>
                              <FieldAuditTriangleBadge
                                logs={(addItem.editHistory ?? []).filter(
                                  (l) => l.fieldKey === 'totalAmount'
                                )}
                                users={users}
                                titleHint="Tổng giá trị sau thuế"
                              />
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <span>
                                (Trước thuế: {formatVND(addItem.preTaxAmount)} ·{' '}
                                {isRootLabor && addItem.isTncnExempt
                                  ? 'Miễn TNCN 0%'
                                  : `${isRootLabor ? 'TNCN' : 'VAT'} ${addItem.vatPercent}%`}
                                )
                              </span>
                              <FieldAuditTriangleBadge
                                logs={(addItem.editHistory ?? []).filter(
                                  (l) =>
                                    l.fieldKey === 'preTaxAmount' ||
                                    l.fieldKey === 'vatPercent'
                                )}
                                users={users}
                                titleHint="Giá trị trước thuế / Thuế suất"
                              />
                            </span>
                            {addItem.requesterSignature && (
                              <span className="font-sans text-[10px] text-slate-500">
                                Pur: <strong>{addItem.requesterSignature.userName}</strong>
                              </span>
                            )}
                            {addItem.directorApproval && (
                              <span className="font-sans text-[10px] text-emerald-700">
                                GĐ: <strong>{addItem.directorApproval.userName}</strong>
                              </span>
                            )}
                          </div>
                          {(addItem.note ||
                            (addItem.editHistory ?? []).some((l) => l.fieldKey === 'note')) && (
                            <div className="inline-flex items-center gap-1 text-[11px] text-slate-600 italic">
                              <span>Ghi chú: {addItem.note || '—'}</span>
                              <FieldAuditTriangleBadge
                                logs={(addItem.editHistory ?? []).filter(
                                  (l) => l.fieldKey === 'note'
                                )}
                                users={users}
                                titleHint="Ghi chú"
                              />
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`inline-addendum-pdf-btn-${addItem.id}`}
                            onClick={() => setPreviewInlineAddendumId(addItem.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                          >
                            <FileDown className="w-3 h-3" />
                            <span>Xem / In PDF</span>
                          </button>

                          {canManageInlineAdd &&
                            (isAddDraft || isPostPayAdjustmentUnlocked) && (
                            <button
                              type="button"
                              data-testid={`inline-addendum-edit-btn-${addItem.id}`}
                              onClick={() => {
                                setEditingInlineAddendumId(addItem.id);
                                setInlineAddPoNumber(addItem.addendumPoNumber);
                                setInlineAddContractNo(addItem.contractAddendumNumber || '');
                                setInlineAddScope(addItem.workScope);
                                setInlineAddSign(addItem.preTaxAmount < 0 ? -1 : 1);
                                setInlineAddAbsPreTax(Math.abs(addItem.preTaxAmount));
                                setInlineAddVatPercent(addItem.vatPercent);
                                setInlineAddTncnExempt(Boolean(addItem.isTncnExempt));
                                setInlineAddNote(addItem.note || '');
                                setInlineAddError(null);
                                setShowInlineAddendumForm(true);
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                isAddDraft
                                  ? 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                                  : 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                              }`}
                            >
                              <Pencil className="w-3 h-3" />
                              <span>{isAddDraft ? 'Sửa' : 'Điều chỉnh'}</span>
                            </button>
                          )}

                          {isAddDraft &&
                            canManageInlineAdd &&
                            onSubmitInlineAddendumForDirector &&
                            rootPoForSummary && (
                              <button
                                type="button"
                                data-testid={`inline-addendum-submit-btn-${addItem.id}`}
                                disabled={isBusyRow}
                                onClick={async () => {
                                  setInlineAddActionBusyId(addItem.id);
                                  try {
                                    const res = await onSubmitInlineAddendumForDirector(
                                      rootPoForSummary.id,
                                      addItem.id
                                    );
                                    if (!res.ok) {
                                      setBanner({
                                        type: 'err',
                                        text: res.error || 'Không thể gửi duyệt Phụ lục.',
                                      });
                                    } else {
                                      setBanner({
                                        type: 'ok',
                                        text: `Đã chốt & gửi duyệt Phụ lục ${addItem.addendumPoNumber} lên Giám đốc.`,
                                      });
                                    }
                                  } finally {
                                    setInlineAddActionBusyId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <Send className="w-3 h-3" />
                                <span>✓ Chốt &amp; Gửi duyệt</span>
                              </button>
                            )}

                          {!isAddApproved &&
                            currentUser.role === 'SUPER_ADMIN' &&
                            onApproveInlineAddendumByDirector &&
                            rootPoForSummary && (
                              <button
                                type="button"
                                data-testid={`inline-addendum-approve-btn-${addItem.id}`}
                                disabled={isBusyRow}
                                onClick={async () => {
                                  setInlineAddActionBusyId(addItem.id);
                                  try {
                                    const res = await onApproveInlineAddendumByDirector(
                                      rootPoForSummary.id,
                                      addItem.id
                                    );
                                    if (!res.ok) {
                                      setBanner({
                                        type: 'err',
                                        text: res.error || 'Không thể phê duyệt Phụ lục.',
                                      });
                                    } else {
                                      setBanner({
                                        type: 'ok',
                                        text: `Đã phê duyệt APPROVED Phụ lục ${addItem.addendumPoNumber} và tự động cộng dồn vào 1 dòng KT-02 gốc.`,
                                      });
                                    }
                                  } finally {
                                    setInlineAddActionBusyId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3 h-3" />
                                <span>✓ Giám đốc APPROVED</span>
                              </button>
                            )}

                          {(!isAddApproved || currentUser.role === 'SUPER_ADMIN') &&
                            canManageInlineAdd &&
                            onCancelInlineAddendum &&
                            rootPoForSummary && (
                              <button
                                type="button"
                                disabled={isBusyRow}
                                onClick={async () => {
                                  setInlineAddActionBusyId(addItem.id);
                                  try {
                                    const res = await onCancelInlineAddendum(
                                      rootPoForSummary.id,
                                      addItem.id
                                    );
                                    if (!res.ok) {
                                      setBanner({
                                        type: 'err',
                                        text: res.error || 'Không thể hủy Phụ lục.',
                                      });
                                    }
                                  } finally {
                                    setInlineAddActionBusyId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* KHỐI 2: DANH SÁCH CÁC ĐƠN ĐẶT HÀNG (PO) CÙNG ĐỐI TÁC (TƯƠNG THÍCH DỮ LIỆU CŨ) */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Các Đơn đặt hàng (PO) cùng đối tác — {header.partnerTitle}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {relatedPartnerPos.length} đơn đặt hàng cùng đối tác
                    {nextRouting && nextRouting.mode !== 'NEW_FIRST_PACKAGE'
                      ? ` · ${nextRouting.badgeLabel}`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Tóm tắt cộng dồn KT-02 (Tình huống B: PO gốc + các PO phát sinh) */}
              {kt02PkgSummary && kt02PkgSummary.addendumCount > 0 && (
                <div
                  data-testid="unified-addendum-kt02-summary"
                  className="px-4 py-2.5 bg-sky-50/70 border-b border-sky-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono-tabular"
                >
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Tổng HĐ (+{kt02PkgSummary.addendumCount} PS)
                    </div>
                    <div className="font-bold text-slate-900">
                      {formatVND(kt02PkgSummary.combinedAfterTax)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Đã chi lũy kế
                    </div>
                    <div className="font-bold text-emerald-700">
                      {formatVND(kt02PkgSummary.paidTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Bảo hành ({kt02PkgSummary.warrantyPercent}%)
                    </div>
                    <div className="font-bold text-amber-800">
                      {formatVND(kt02PkgSummary.warrantyRetentionAmount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                      Còn lại phải trả
                    </div>
                    <div className="font-bold text-sky-900">
                      {formatVND(kt02PkgSummary.remainingPayableNow)}
                    </div>
                  </div>
                </div>
              )}

              {relatedPartnerPos.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Chưa có đơn đặt hàng nào được lưu cho đối tác này.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3">Mã PO</th>
                        <th className="py-2.5 px-3">Nội dung công việc</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Ngày lập</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Giá trị</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Đã chi</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {relatedPartnerPos.map((poItem) => {
                        const itemFin = computePoFinancials(poItem);
                        const itemPaid = poItem.installments
                          .filter((i) => i.isPaid)
                          .reduce((s, i) => s + i.amount, 0);
                        const isCurrent = editingPo?.id === poItem.id;
                        const itemIsPaid =
                          poItem.installments.some((i) => i.isPaid) ||
                          paymentRequests.some(
                            (r) => r.poId === poItem.id && r.status === 'PAID'
                          );
                        return (
                          <tr
                            key={poItem.id}
                            onClick={() => {
                              if (!isCurrent && onSelectPo) {
                                onSelectPo(poItem, 'PO');
                              }
                            }}
                            className={`transition-colors ${
                              isCurrent
                                ? 'bg-amber-50/70 font-semibold'
                                : onSelectPo
                                ? 'hover:bg-slate-50 cursor-pointer'
                                : ''
                            }`}
                          >
                            <td className="py-2.5 px-4 font-mono-tabular whitespace-nowrap">
                              <span
                                className={
                                  !isCurrent && onSelectPo
                                    ? 'text-blue-700 hover:underline font-bold'
                                    : 'text-slate-900 font-bold'
                                }
                              >
                                {poItem.poNumber}
                              </span>
                              {poItem.isAddendum && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                                  Phát sinh
                                </span>
                              )}
                              {isCurrent && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-bold">
                                  Đang mở
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700 max-w-xs truncate">
                              {poItem.workScope || '—'}
                            </td>
                            <td className="py-2.5 px-4 font-mono-tabular text-slate-600 whitespace-nowrap">
                              {formatDateShort(poItem.poDate)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                              <span className="inline-flex items-center justify-end gap-1">
                                <span>{formatVND(itemFin.totalAmount)}</span>
                                <FieldAuditTriangleBadge
                                  logs={collectPoRowAuditLogs(poItem, paymentRequests)}
                                  users={users}
                                  titleHint={poItem.poNumber}
                                />
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono-tabular text-emerald-700 whitespace-nowrap">
                              {formatVND(itemPaid)}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  itemIsPaid
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : poItem.status === 'COMPLETED'
                                    ? 'bg-sky-100 text-sky-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {itemIsPaid
                                  ? 'Đã thanh toán'
                                  : poItem.status === 'COMPLETED'
                                  ? 'Đã gửi Kế toán'
                                  : 'Bản nháp'}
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
          </div>
          );
        })()}

        {/* TAB 5 — LỊCH SỬ THANH TOÁN & CHỈNH SỬA */}
        {activeTab === 'HISTORY' && (
          <div className="no-print max-w-5xl mx-auto my-4 px-3 sm:px-4 space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                <h3 className="text-sm font-bold text-slate-900">
                  Tiến độ &amp; Lịch sử Thanh toán ({installments.length} đợt)
                </h3>
                <div className="text-xs font-mono-tabular text-slate-700">
                  Đã chi:{' '}
                  <span className="font-bold text-emerald-700">
                    {formatVND(paidTotalAmount)}
                  </span>
                  {fin && (
                    <>
                      {' / '}
                      <span className="font-bold text-slate-900">
                        {formatVND(fin.totalAmount)}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {installments.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Chưa có đợt thanh toán nào.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <tr>
                        <th className="py-2.5 px-4">Đợt</th>
                        <th className="py-2.5 px-4 text-right">Tỷ lệ</th>
                        <th className="py-2.5 px-4 text-right">Số tiền</th>
                        <th className="py-2.5 px-4">Ngày chi</th>
                        <th className="py-2.5 px-4">Số UNC / Chứng từ</th>
                        <th className="py-2.5 px-4 text-right">Xác nhận</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {installments.map((inst, idx) => {
                        const matchedPr = paymentRequests.find(
                          (r) =>
                            r.poId === effectivePo?.id &&
                            r.installmentId === inst.id
                        );
                        const instPaid =
                          inst.isPaid || matchedPr?.status === 'PAID';
                        const paidDate = inst.paidDate || matchedPr?.paidDate;
                        const voucher =
                          inst.voucherNumber || matchedPr?.voucherNumber;
                        return (
                          <tr key={inst.id} className="align-middle">
                            <td className="py-3 px-4 font-semibold text-slate-900">
                              {inst.label || `Đợt ${idx + 1}`}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular text-slate-700">
                              {inst.percent}%
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-bold text-slate-900">
                              {formatVND(inst.amount)}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-slate-700">
                              {formatDateShort(paidDate)}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-slate-700">
                              {voucher || '—'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {instPaid ? (
                                <PaidRedStamp
                                  size="sm"
                                  paidDate={paidDate}
                                  voucherNumber={voucher}
                                />
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                  Chưa thanh toán
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Nhật ký chỉnh sửa PO */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                <h3 className="text-sm font-bold text-slate-900">
                  Nhật ký thao tác hồ sơ
                </h3>
              </div>
              {!effectivePo?.editHistory || effectivePo.editHistory.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Chưa có lịch sử chỉnh sửa sau khi lập.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {sortAuditLogsNewestFirst(effectivePo.editHistory).map((log, i) => (
                    <li
                      key={log.id || i}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">
                          {log.editedBy || 'Hệ thống'}
                        </span>
                        {(() => {
                          const roleText = formatAuditRoleLabel(
                            log.editedByRole,
                            log.editedById,
                            users,
                            log.editedBy
                          );
                          return roleText ? (
                            <span className="text-slate-500"> · ({roleText})</span>
                          ) : null;
                        })()}
                        <span className="text-slate-600">
                          {' '}
                          — Sửa {log.fieldLabel}:{' '}
                          <span className="line-through text-slate-400">
                            {log.oldValue || '—'}
                          </span>{' '}
                          →{' '}
                          <span className="font-semibold text-slate-800">
                            {log.newValue || '—'}
                          </span>
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                        {formatAuditTimestamp(log.editedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {/* Chứng từ đính kèm (Báo giá / CCCD) — gộp thẳng vào Tab LỊCH SỬ THANH TOÁN & ĐÍNH KÈM */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Chứng từ đính kèm ({attachments.length})
                </h3>
              </div>

              {attachments.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                  <Paperclip className="w-7 h-7 text-slate-300 mx-auto" />
                  <p>Chưa có file báo giá hoặc ảnh CCCD đính kèm cho hồ sơ này.</p>
                </div>
              ) : (
                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex flex-col"
                    >
                      <div className="px-3.5 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {att.label}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {att.name}
                          </div>
                        </div>
                        <a
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Mở file</span>
                        </a>
                      </div>
                      {att.isImage ? (
                        <a
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="block p-2 bg-slate-100"
                        >
                          <img
                            src={att.url}
                            alt={att.label}
                            className="w-full max-h-64 object-contain rounded border border-slate-200 bg-white"
                          />
                        </a>
                      ) : (
                        <div className="p-6 text-center text-xs text-slate-600 flex flex-col items-center justify-center gap-2">
                          <FileText className="w-8 h-8 text-slate-400" />
                          <span className="truncate max-w-full">{att.name}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ================= TẦNG 4: THANH CÔNG CỤ ĐÁY 1 HÀNG DUY NHẤT ================= */}
      <footer className="no-print bg-white border-t border-slate-200 px-3 sm:px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shrink-0 shadow-[0_-4px_12px_rgba(15,23,42,0.05)]">
        <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          {/* Nhóm trái: Nhập mới / Lưu / Sửa / Điều chỉnh PO / Hủy bỏ / Xóa */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!isPoCancelled && !isPoEditActionLocked && canEditOrDeletePoContract ? (
              <>
                {onCreateNewPo && (
                  <button
                    type="button"
                    data-testid="unified-new-btn"
                    onClick={onCreateNewPo}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>PO mới</span>
                  </button>
                )}

                {isEditingMode ? (
                  <button
                    type="button"
                    data-testid="unified-save-btn"
                    disabled={busyAction !== null}
                    onClick={() => void handleSaveDraftClick()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[36px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {busyAction === 'SAVE' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Save className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>Lưu nháp</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="unified-edit-btn"
                    onClick={() => {
                      setIsEditingMode(true);
                      if (activeTab !== 'PO') {
                        setActiveTab('PO');
                      }
                      scrollContainerRef.current?.scrollTo({ top: 0 });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                    <span>Sửa</span>
                  </button>
                )}

                {editingPo &&
                  canDelete &&
                  !hasAnyPaidInstallment &&
                  !hasAnyDnttDirectorApproved &&
                  onDeletePo && (
                    !confirmDelete ? (
                      <button
                        type="button"
                        data-testid="unified-po-delete-btn"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Xóa</span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-300 px-2.5 py-1 rounded-xl whitespace-nowrap">
                        <span className="text-rose-900 font-semibold text-[11px]">
                          Xóa PO?
                        </span>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          data-testid="unified-po-delete-confirm-btn"
                          onClick={() => void onDeletePo(editingPo.id)}
                          className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Xóa ngay
                        </button>
                      </div>
                    )
                  )}
              </>
            ) : (
              editingPo &&
              !isPoCancelled &&
              onAdjustPo &&
              canAdjustExistingPo(currentUser, editingPo) && (
                <button
                  type="button"
                  data-testid="unified-adjust-po-btn"
                  onClick={() => onAdjustPo(editingPo)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Điều chỉnh</span>
                </button>
              )
            )}

            {/* Nút Kiểm tra trùng PO (khi có cờ hoặc cùng nhà thầu) */}
            {editingPo &&
              onRequestPurchasingAudit &&
              canRequestPurchasingAudit(currentUser, editingPo) && (
                <button
                  type="button"
                  data-testid="unified-request-po-audit-btn"
                  onClick={() => onRequestPurchasingAudit(editingPo)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    effectivePo?.needsPurchasingAudit || siblingActivePos.length > 0
                      ? 'border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <SearchCheck className="w-3.5 h-3.5 shrink-0 text-orange-600" />
                  <span>
                    {effectivePo?.needsPurchasingAudit
                      ? 'Cập nhật kiểm tra'
                      : 'Yêu cầu kiểm tra'}
                  </span>
                </button>
              )}

            {/* Nút ✕ Hủy bỏ (PM phụ trách / Purchasing / Giám đốc — Ẩn tuyệt đối khi đã APPROVED / có thanh toán / đã hủy) */}
            {editingPo &&
              onCancelPo &&
              canCancelProposalOrPo(currentUser, project, {
                kind: 'PO',
                po: editingPo,
                paidAmount: paidTotalAmount,
              }) && (
                <button
                  type="button"
                  data-testid="unified-cancel-po-btn"
                  onClick={() => onCancelPo(editingPo)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>✕ Hủy bỏ</span>
                </button>
              )}

            {/* Nút ✕ Hủy bỏ & 🗑️ Xóa hẳn cho Mục dự kiến chưa lập PO (prefillContractor) */}
            {!editingPo &&
              prefillContractor &&
              onCancelContractor &&
              canCancelProposalOrPo(currentUser, project, {
                kind: 'CONTRACTOR',
                contractor: prefillContractor,
              }) && (
                <button
                  type="button"
                  data-testid="unified-cancel-contractor-btn"
                  onClick={() => onCancelContractor(prefillContractor)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>✕ Hủy bỏ</span>
                </button>
              )}

            {!editingPo &&
              prefillContractor &&
              onHardDeleteContractor &&
              canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                kind: 'CONTRACTOR',
                contractor: prefillContractor,
              }) && (
                confirmHardDeletePrefill ? (
                  <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-300 px-2.5 py-1 rounded-lg whitespace-nowrap">
                    <span className="text-rose-900 font-semibold text-[11px]">
                      Xóa hẳn mục dự kiến?
                    </span>
                    <button
                      type="button"
                      disabled={hardDeletePrefillBusy}
                      onClick={() => setConfirmHardDeletePrefill(false)}
                      className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold cursor-pointer"
                    >
                      Thôi
                    </button>
                    <button
                      type="button"
                      disabled={hardDeletePrefillBusy}
                      data-testid="unified-hard-delete-contractor-confirm-btn"
                      onClick={async () => {
                        setHardDeletePrefillBusy(true);
                        try {
                          const res = await onHardDeleteContractor(prefillContractor);
                          if (!res.ok) {
                            setBanner({
                              type: 'err',
                              text: res.error || 'Không thể xóa hẳn mục dự kiến.',
                            });
                            setConfirmHardDeletePrefill(false);
                          } else {
                            onClose();
                          }
                        } finally {
                          setHardDeletePrefillBusy(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      Xác nhận xóa hẳn
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="unified-hard-delete-contractor-btn"
                    onClick={() => setConfirmHardDeletePrefill(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Xóa hẳn</span>
                  </button>
                )
              )}

            {/* Nút ✕ Hủy bỏ & 🗑️ Xóa hẳn cho Đề xuất công trường chưa lập PO (prefillFieldProposal) */}
            {!editingPo &&
              !prefillContractor &&
              prefillFieldProposal &&
              onCancelProposal &&
              canCancelProposalOrPo(currentUser, project, {
                kind: 'PROPOSAL',
                proposal: prefillFieldProposal,
              }) && (
                <button
                  type="button"
                  data-testid="unified-cancel-proposal-btn"
                  onClick={() => onCancelProposal(prefillFieldProposal)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>✕ Hủy bỏ</span>
                </button>
              )}

            {!editingPo &&
              !prefillContractor &&
              prefillFieldProposal &&
              onHardDeleteProposal &&
              canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                kind: 'PROPOSAL',
                proposal: prefillFieldProposal,
              }) && (
                confirmHardDeletePrefill ? (
                  <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-300 px-2.5 py-1 rounded-lg whitespace-nowrap">
                    <span className="text-rose-900 font-semibold text-[11px]">
                      Xóa hẳn đề xuất?
                    </span>
                    <button
                      type="button"
                      disabled={hardDeletePrefillBusy}
                      onClick={() => setConfirmHardDeletePrefill(false)}
                      className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold cursor-pointer"
                    >
                      Thôi
                    </button>
                    <button
                      type="button"
                      disabled={hardDeletePrefillBusy}
                      data-testid="unified-hard-delete-proposal-confirm-btn"
                      onClick={async () => {
                        setHardDeletePrefillBusy(true);
                        try {
                          const res = await onHardDeleteProposal(prefillFieldProposal);
                          if (!res.ok) {
                            setBanner({
                              type: 'err',
                              text: res.error || 'Không thể xóa hẳn đề xuất.',
                            });
                            setConfirmHardDeletePrefill(false);
                          } else {
                            onClose();
                          }
                        } finally {
                          setHardDeletePrefillBusy(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      Xác nhận xóa hẳn
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="unified-hard-delete-proposal-btn"
                    onClick={() => setConfirmHardDeletePrefill(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Xóa hẳn</span>
                  </button>
                )
              )}
          </div>

          {/* Nhóm phải: Duy nhất 1 nút xuất PDF của tab đang mở + Hành động chính */}
          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'PO' &&
              editingPo &&
              !isPoCancelled &&
              !isUnsavedDraft &&
              !editingPo.directorApproval &&
              !isPoSubmittedForApproval(editingPo) &&
              canSubmitDocumentForApproval(currentUser, project, users) &&
              onCompletePo && (
                <button
                  type="button"
                  data-testid="unified-po-submit-btn"
                  disabled={busyAction !== null || poApprovalBusy !== null}
                  onClick={async () => {
                    setPoApprovalBusy('SUBMIT');
                    const res = await onCompletePo(editingPo.id);
                    setPoApprovalBusy(null);
                    if (res && !res.ok) {
                      setBanner({ type: 'err', text: res.error || 'Không thể gửi duyệt PO.' });
                    } else {
                      setBanner({
                        type: 'ok',
                        text: 'Đã gửi duyệt PO! Hệ thống đã tự chèn chữ ký Purchasing và chuyển thẳng Giám đốc / GĐDA phê duyệt 1 chạm.',
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-55 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>{poApprovalBusy === 'SUBMIT' ? 'Đang gửi...' : '🚀 Gửi duyệt PO'}</span>
                </button>
              )}

            {activeTab === 'PO' &&
              editingPo &&
              !isPoCancelled &&
              canDirectorApprovePoNow(editingPo, currentUser, isUnsavedDraft) &&
              onApprovePoTier && (
                <>
                  <button
                    type="button"
                    data-testid="unified-po-base-approve-btn"
                    disabled={busyAction !== null || poApprovalBusy !== null}
                    onClick={async () => {
                      setPoApprovalBusy('APPROVE');
                      const res = await onApprovePoTier(editingPo.id, 'DIRECTOR');
                      setPoApprovalBusy(null);
                      if (res && !res.ok) {
                        setBanner({ type: 'err', text: res.error || 'Không thể phê duyệt PO.' });
                      } else {
                        setPoRejectOpen(false);
                        setBanner({
                          type: 'ok',
                          text: 'Đã Chấp thuận PO (APPROVED)! Kế toán có thể chi thẳng các ĐNTT trong hạn mức PO này.',
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-55 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      {poApprovalBusy === 'APPROVE' ? 'Đang duyệt...' : '✅ Chấp thuận PO'}
                    </span>
                  </button>
                  {onRequestMissingInfo && (
                    <button
                      type="button"
                      data-testid="unified-po-base-reject-btn"
                      disabled={busyAction !== null || poApprovalBusy !== null}
                      onClick={() => setPoRejectOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5 shrink-0" />
                      <span>↩️ Từ chối (Kèm lý do)</span>
                    </button>
                  )}
                </>
              )}

            {activeTab === 'PO' && (
              <button
                type="button"
                data-testid="unified-pdf-po-btn"
                disabled={!effectivePo || busyAction !== null}
                onClick={() => triggerIndependentPdfPrint('PO')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap shadow-xs"
              >
                <FileDown className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>Tải PDF: PO</span>
              </button>
            )}

            {activeTab === 'CONTRACT' && (
              <button
                type="button"
                data-testid="unified-pdf-contract-btn"
                disabled={!effectivePo || !header.needsContract || busyAction !== null}
                onClick={() => triggerIndependentPdfPrint('CONTRACT')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shadow-xs"
              >
                <FileDown className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Tải PDF: Hợp đồng</span>
              </button>
            )}

            {activeTab === 'DNTT' && (
              <button
                type="button"
                data-testid="unified-pdf-dntt-btn"
                disabled={!livePaymentRequest || busyAction !== null}
                onClick={() => triggerIndependentPdfPrint('DNTT')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shadow-xs"
              >
                <FileDown className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>Tải PDF: ĐNTT</span>
              </button>
            )}

            {!isPaidLocked &&
              isAccountant &&
              canConfirmPaid &&
              livePaymentRequest &&
              livePaymentRequest.status !== 'PAID' &&
              (canAccountantConfirmDnttPaidNow(
                livePaymentRequest,
                currentUser,
                project,
                isUnsavedDraft
              ) ? (
                <button
                  type="button"
                  data-testid="unified-primary-action-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleAccountantPrimaryClick()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-55 whitespace-nowrap"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>💸 Xác nhận chi &amp; Gắn biên lai</span>
                </button>
              ) : (
                (() => {
                  const footLimitEval = evaluateDnttPoLimit(project, livePaymentRequest);
                  const isOver = footLimitEval.poApproved && footLimitEval.isOverPoLimit;
                  return (
                    <span
                      data-testid="unified-payment-locked-badge"
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-bold whitespace-nowrap ${
                        isOver
                          ? 'border-rose-300 bg-rose-50 text-rose-800'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {isOver ? (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                      )}
                      <span>
                        {!footLimitEval.poApproved
                          ? 'Chờ Giám đốc duyệt PO gốc'
                          : isOver
                          ? '⚠️ Vượt hạn mức PO — Chờ GĐ duyệt bổ sung'
                          : 'Chờ Purchasing gửi yêu cầu chi'}
                      </span>
                      <InfoTooltip
                        text={
                          isOver
                            ? 'ĐNTT vượt hạn mức PO đã duyệt, cần Giám đốc phê duyệt bổ sung trước khi chi.'
                            : 'PO đã duyệt cho phép Kế toán chi thẳng ĐNTT trong hạn mức ngay sau khi Purchasing gửi.'
                        }
                      />
                    </span>
                  );
                })()
              ))}

            {canSupplementOnly && editingPo && (
              <button
                type="button"
                data-testid="unified-supplement-btn"
                onClick={() => onOpenSupplementModal?.(editingPo)}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>Gửi bổ sung</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Base Rejection Reason Strip in Sticky Footer */}
        {poRejectOpen && activeTab === 'PO' && editingPo && onRequestMissingInfo && (
          <div className="mt-2 pt-2 border-t border-rose-200 bg-rose-50/70 -mx-3 sm:-mx-5 px-3 sm:px-5 pb-1 flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={poRejectReason}
              onChange={(e) => setPoRejectReason(e.target.value)}
              placeholder="Nhập lý do từ chối PO để Purchasing chỉnh sửa..."
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-slate-900 focus:outline-none focus:border-rose-500"
            />
            <button
              type="button"
              disabled={poApprovalBusy !== null}
              onClick={async () => {
                const reason = poRejectReason.trim();
                if (!reason) {
                  setBanner({ type: 'err', text: 'Vui lòng nhập lý do từ chối PO.' });
                  return;
                }
                setPoApprovalBusy('REJECT');
                const res = await onRequestMissingInfo(editingPo.id, ['OTHER'], reason);
                setPoApprovalBusy(null);
                if (res && !res.ok) {
                  setBanner({ type: 'err', text: res.error || 'Không thể từ chối PO.' });
                } else {
                  setPoRejectOpen(false);
                  setPoRejectReason('');
                  setBanner({ type: 'ok', text: 'Đã từ chối và trả lại PO kèm lý do cho Purchasing.' });
                }
              }}
              className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-60"
            >
              {poApprovalBusy === 'REJECT' ? 'Đang gửi...' : 'Xác nhận từ chối'}
            </button>
            <button
              type="button"
              onClick={() => setPoRejectOpen(false)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
            >
              Hủy
            </button>
          </div>
        )}
      </footer>

      {/* Modal Lập ĐNTT Đợt tiếp theo / Chia nhỏ Thanh toán Đột xuất */}
      {showAdHocModal && dnttRemainingSummary && effectivePo && (
        <div
          data-testid="adhoc-dntt-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Lập ĐNTT đợt tiếp theo / Đột xuất"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdHocModal(false);
          }}
          className="no-print fixed inset-0 z-[95] bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs"
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">
                  Lập ĐNTT Đợt tiếp theo / Thanh toán Đột xuất
                </h3>
                <p className="text-[11px] text-slate-300 truncate">
                  {effectivePo.poNumber} · {effectivePo.partnerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdHocModal(false)}
                aria-label="Đóng cửa sổ lập ĐNTT đợt tiếp theo"
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdHocDntt} className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono-tabular">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">
                    {dnttRemainingSummary.isLabor
                      ? 'Tổng HĐ (Thực trả Net)'
                      : 'Tổng giá trị HĐ / PO'}
                  </div>
                  <div className="font-bold text-slate-900">
                    {formatVND(dnttRemainingSummary.contractTargetDisplay)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">
                    Đã chi + Đang trình duyệt
                  </div>
                  <div className="font-bold text-slate-700">
                    {formatVND(
                      dnttRemainingSummary.paidDisplayTotal +
                        dnttRemainingSummary.activeSubmittedDisplayTotal
                    )}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <div className="text-[10px] font-sans text-emerald-700 font-semibold">
                    Còn lại khả dụng
                  </div>
                  <div className="font-extrabold text-emerald-700">
                    {formatVND(dnttRemainingSummary.availableAmount)}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Tên đợt thanh toán *
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {[
                    `Đợt ${dnttRemainingSummary.nextSequenceNumber} - Đột xuất`,
                    `Đợt ${dnttRemainingSummary.nextSequenceNumber}`,
                    `Đợt ${dnttRemainingSummary.nextSequenceNumber} - Tạm ứng bổ sung`,
                    'Đợt Quyết toán',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAdHocLabel(preset)}
                      className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                        adHocLabel === preset
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  data-testid="adhoc-dntt-label-input"
                  value={adHocLabel}
                  onChange={(e) => setAdHocLabel(e.target.value)}
                  placeholder="VD: Đợt 2 - Đột xuất / Đợt 3 - Vật tư phát sinh..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="font-semibold text-slate-700">
                      {dnttRemainingSummary.isLabor
                        ? 'Số tiền thực trả Net (VNĐ) *'
                        : 'Số tiền đề nghị (VNĐ) *'}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setAdHocAmount(dnttRemainingSummary.availableAmount)
                      }
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      Lấy tối đa
                    </button>
                  </div>
                  <CurrencyInput
                    data-testid="adhoc-dntt-amount-input"
                    value={adHocAmount}
                    maxValue={dnttRemainingSummary.availableAmount}
                    onChangeValue={setAdHocAmount}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {dnttRemainingSummary.isLabor && adHocAmount > 0 && (
                    <p className="text-[11px] text-slate-600 mt-1 font-mono-tabular">
                      Tương đương Gross:{' '}
                      <strong>
                        {formatVND(
                          Math.round(
                            adHocAmount /
                              Math.max(
                                0.5,
                                (100 - dnttRemainingSummary.tncnRate) / 100
                              )
                          )
                        )}
                      </strong>{' '}
                      (Thuế TNCN {dnttRemainingSummary.tncnRate}%)
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày lập ĐNTT *
                  </label>
                  <input
                    type="date"
                    data-testid="adhoc-dntt-date-input"
                    value={adHocDate}
                    onChange={(e) => setAdHocDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Lý do / Nội dung đề nghị thanh toán
                </label>
                <textarea
                  rows={2}
                  data-testid="adhoc-dntt-reason-input"
                  value={adHocReason}
                  onChange={(e) => setAdHocReason(e.target.value)}
                  placeholder="VD: Chia nhỏ thanh toán tiến độ công trường / Tạm ứng bổ sung nhân công..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
                Các đợt đã thanh toán và đã đóng dấu <strong>APPROVED</strong> trước đó được giữ nguyên tuyệt đối. Phiếu mới tạo sẽ đi đủ quy trình: Purchasing chốt → Giám đốc APPROVED → Kế toán xác nhận chi tiền.
              </div>

              {adHocError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-800">
                  {adHocError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={adHocSubmitting}
                  onClick={() => setShowAdHocModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="adhoc-dntt-submit-btn"
                  disabled={adHocSubmitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {adHocSubmitting ? 'Đang tạo ĐNTT...' : 'Tạo phiếu ĐNTT đợt này'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CẢNH BÁO CHẶN LẬP TRÙNG PO CÙNG NHÀ THẦU TRƯỚC KHI LƯU */}
      {duplicateSaveWarning && (
        <div
          data-testid="pre-submit-duplicate-vendor-modal"
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-[100] bg-slate-900/70 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border-2 border-orange-400 max-w-lg w-full shadow-2xl overflow-hidden">
            <div
              className={`px-5 py-3.5 border-b flex items-center justify-between gap-2 ${
                duplicateSaveWarning.exactAmountMatch
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-orange-50 border-orange-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 ${
                    duplicateSaveWarning.exactAmountMatch
                      ? 'text-rose-600'
                      : 'text-orange-600'
                  }`}
                />
                <h3 className="text-sm font-extrabold text-slate-900">
                  {duplicateSaveWarning.exactAmountMatch
                    ? '⚠️ CẢNH BÁO TRÙNG LẶP PO & TRÙNG SỐ TIỀN!'
                    : '⚠️ Nhà thầu này đã có PO trong dự án'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDuplicateSaveWarning(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
              <p>
                ⚠️ Nhà thầu{' '}
                <strong className="text-slate-900">
                  {duplicateSaveWarning.payload.partnerName}
                </strong>{' '}
                đã có PO gốc{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {formatPoDisplayNumber(
                    duplicateSaveWarning.matchedPos[0].poNumber,
                    duplicateSaveWarning.matchedPos[0].revision
                  )}
                </strong>{' '}
                (
                <strong className="font-mono-tabular text-rose-700">
                  {formatVND(
                    computePoFinancials(duplicateSaveWarning.matchedPos[0]).totalAmount
                  )}
                </strong>
                ) trong dự án này. Để tránh trùng lặp, vui lòng lập PO Phát sinh hoặc Phụ lục ngay bên trong{' '}
                <strong>Hồ sơ PO gốc</strong>.
              </p>

              {duplicateSaveWarning.exactAmountMatch && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-800">
                  Cảnh báo mạnh: Số tiền bạn đang nhập trùng khớp với PO hiện có! Vui lòng kiểm tra kỹ để tránh tính chi phí 2 lần trên bảng KT-02.
                </div>
              )}

              <div className="flex flex-col gap-2 pt-2">
                {onSelectPo && (
                  <button
                    type="button"
                    data-testid="dup-warning-open-root-tab4-btn"
                    onClick={() => {
                      const rootTarget = duplicateSaveWarning.matchedPos[0];
                      setDuplicateSaveWarning(null);
                      setContractSubView('ADDENDUMS');
                      onSelectPo(rootTarget, 'CONTRACT');
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                  >
                    👉 Mở PO gốc &amp; Lập Phụ lục / PO Phát sinh
                  </button>
                )}

                <button
                  type="button"
                  data-testid="dup-warning-confirm-independent-btn"
                  disabled={duplicateSaveBusy}
                  onClick={async () => {
                    setDuplicateSaveBusy(true);
                    try {
                      const res = await onSavePo({
                        ...duplicateSaveWarning.payload,
                        isIndependentPackage: true,
                      });
                      setDuplicateSaveWarning(null);
                      if (res.ok && res.purchaseOrder) {
                        setLiveDraftPo(res.purchaseOrder);
                        setIsEditingMode(false);
                        setBanner({
                          type: 'ok',
                          text: 'Đã lưu PO độc lập mới (đã đánh dấu gói độc lập, không cảnh báo trùng).',
                        });
                      } else if (!res.ok) {
                        setBanner({
                          type: 'err',
                          text: res.error || 'Không thể lưu PO.',
                        });
                      }
                    } finally {
                      setDuplicateSaveBusy(false);
                    }
                  }}
                  className="w-full py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {duplicateSaveBusy
                    ? 'Đang lưu...'
                    : 'Xác nhận là PO Phát sinh / Gói độc lập mới'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BẢN XEM TRƯỚC & IN PDF CHO PHỤ LỤC PHÁT SINH NỘI BỘ (TAB ④) */}
      {previewInlineAddendumId && effectivePo && (() => {
        const rootPo =
          effectivePo.isAddendum && effectivePo.parentPoId
            ? (project.purchaseOrders ?? []).find((p) => p.id === effectivePo.parentPoId) ??
              effectivePo
            : effectivePo;
        const foundAddendum = (rootPo.inlineAddendums ?? []).find(
          (a) => a.id === previewInlineAddendumId
        );
        if (!foundAddendum) return null;
        return (
          <PoInlineAddendumPdfModal
            project={project}
            rootPo={rootPo}
            addendum={foundAddendum}
            users={users}
            companyLogoUrl={companyLogoUrl}
            onClose={() => setPreviewInlineAddendumId(null)}
          />
        );
      })()}
    </div>
  );

  if (isBlockedByRoleScope) {
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[85] bg-slate-900/70 flex items-center justify-center p-4"
      >
        <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 text-center space-y-3 shadow-xl">
          <Lock className="w-8 h-8 text-rose-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-900">
            Không có quyền truy cập hồ sơ này
          </h3>
          <p className="text-xs text-slate-600">
            Vai trò Giám sát công trình chỉ được xem hồ sơ Tổ thợ và Vật tư ngoài liên quan tới công trường.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(modalNode, document.body);
};
