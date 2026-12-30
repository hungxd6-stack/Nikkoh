import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileSignature,
  FileText,
  Gauge,
  GripVertical,
  History,
  Layers,
  ListFilter,
  Loader2,
  Package,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Rocket,
  ScanLine,
  ScrollText,
  Search,
  SkipForward,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { PaymentRequestPdfModal } from '../PaymentRequestPdfModal';
import { EditablePoA4Sheet } from '../PoDirectDocumentSheets';
import { LinkedContractModal } from '../LinkedContractModal';
import { CurrencyInput } from '../CurrencyInput';
import {
  ExcelStyleFilterBar,
  type PaymentStatusFilterValue,
} from '../ExcelStyleFilterBar';
import {
  ExpenseItem,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  DirectoryPartner,
  PaymentRequest,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { syncProjectToSupabase } from '../../services/nikkohStore';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import { uploadFileToNikkohStorage, type StorageFolder } from '../../services/storageService';
import { extractQuotationFromFile } from '../../services/quotationOcrService';
import { extractCccdFromImages } from '../../services/cccdOcrService';
import {
  evaluateBankReceiptLedgerRecordGuidance,
  loadProjectBankReceiptLedger,
  type BankReceiptLedgerRecord,
} from '../../features/bank-receipt-import/receiptReconciler';
import { calculateProjectFinancials } from '../../utils/calculations';
import { COMPANY_LEGAL_NAME } from '../../utils/companyInfo';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateOtherExpense,
  canCreateSupervisorLimitedPo,
  canDirectlyCreateAddendumPo,
  canEditOrDeletePoContract,
  canInitiatePoOrAddendumProposal,
  canManagePaymentRequests,
  canManagePurchaseOrders,
  canMarkPoInstallmentPaid,
  canUserOpenPoInWorkspace,
  getAccountantPoDelegationInfo,
  isSiteSupervisor,
} from '../../utils/permissions';
import {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import {
  computePoFinancials,
  doesPoRequirePendingContractAction,
  getEffectiveContractReviewStatus,
  resolveLaborTncnRateForPo,
  resolveSmartInitialWorkspaceTab,
  UpsertPurchaseOrderPayload,
} from '../../utils/purchaseOrders';
import {
  calculateLockedPoTaxBreakdown,
  normalizePoTaxRatePercent,
} from '../../utils/poTaxFormula';
import type { InlineAddendumUpsertPayload } from '../../utils/poInlineAddendums';
import type {
  CreateFieldPoProposalPayload,
  PmFieldProposalReviewDecision,
} from '../../utils/siteSupervisorWorkflow';
import {
  canLeaderApproveOtherExpense,
  CreateThreeFlowExpensePayload,
} from '../../utils/otherExpenses';
import {
  buildUnifiedPoTableRows,
  computeUnifiedPoTabKpis,
  filterUnifiedPoRows,
  PoUnifiedFilterId,
  resolvePoTabRoleGroup,
  UnifiedPoRow,
} from '../../utils/poUnifiedTable';
import { UnifiedPoTabId } from '../../utils/unifiedPoWorkspace';
import type { NotificationDeepLinkRequest } from '../../utils/notificationNavigation';
import {
  getPoMissingFields,
  isPoNeedsSupplement,
  isPoSupplementedReadyForPo,
  isPurchaseOrderInPrStage,
  MissingInfoFieldKey,
} from '../../utils/poProposalWorkflow';
import {
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoAccountantSigned,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
} from '../../utils/documentApprovals';
import { isPoSettledOrCancelled } from '../../utils/poAddendumWorkflow';
import {
  canAdjustExistingPo,
  canCancelProposalOrPo,
  canHardDeleteCancelledRecord,
  canHardDeleteUnlinkedOrProposedItem,
  isLaborPoEligibleForUnder5mTncnRelief,
  type PoAdjustmentPayload,
} from '../../utils/poCancellationAndAdjustment';
import {
  canRequestPurchasingAudit,
  canResolveDuplicatePo,
  canSuperAdminDeleteDuplicatePaidPo,
  getDuplicateVendorPoStats,
  normalizeVendorNameForDuplicateCheck,
} from '../../utils/poDuplicateAudit';
import { FieldPoProposalDetailModal } from '../FieldPoProposalDetailModal';
import { FieldPoProposalModal } from '../FieldPoProposalModal';
import { OtherExpenseDnttModal } from '../OtherExpenseDnttModal';
import { PaymentStatusStamp, ThreeStepPoProgress } from '../PartnerDocumentTray';
import { PoAdjustModal } from '../PoAdjustModal';
import { PoAuditRequestModal } from '../PoAuditRequestModal';
import { PoCancelModal } from '../PoCancelModal';
import { PoDuplicateResolveModal } from '../PoDuplicateResolveModal';
import {
  PoSupplementPatch,
  RequestMissingInfoModal,
  SupplementMissingInfoModal,
} from '../PoMissingInfoModal';
import { QuickOtherExpenseModal } from '../QuickOtherExpenseModal';
import { RowActionMenu, type RowActionItem } from '../RowActionMenu';
import { SmartPoProposalModal } from '../SmartPoProposalModal';
import { evaluateRoleScopedTabActionItems } from '../../utils/projectAlerts';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';
import { FieldAuditTriangleBadge, collectPoRowAuditLogs } from '../FieldAuditTriangleBadge';
import { UnifiedPoWorkspaceModal } from '../UnifiedPoWorkspaceModal';
import { computeRoleAwarePoAlerts } from '../ProjectDetailWorkspace';

function formatVndCard(amount: number): string {
  return `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')} đ`;
}

function formatShortDayMonth(iso?: string): string {
  if (!iso) return '--/--';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (m) return `${m[3]}/${m[2]}`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '--/--';
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

const PO_VISUAL_MERGE_SYNC_EVENT = 'nikkoh:po-visual-merge-updated';

type PurchaseOrderWithMerge = PurchaseOrder & {
  mergedGroupId?: string | null;
};

interface PoVisualMergeGroup {
  id: string;
  normalizedVendor: string;
  memberPoIds: string[];
  updatedAt: string;
}

const OPTIMISTIC_PO_MERGE_MEMORY_KEY = '__nikkohOptimisticPoMergeGroups__';

function getOptimisticPoMergeCache(): Record<string, PoVisualMergeGroup[]> {
  const g = globalThis as unknown as Record<string, Record<string, PoVisualMergeGroup[]> | undefined>;
  if (!g[OPTIMISTIC_PO_MERGE_MEMORY_KEY]) {
    g[OPTIMISTIC_PO_MERGE_MEMORY_KEY] = {};
  }
  return g[OPTIMISTIC_PO_MERGE_MEMORY_KEY]!;
}

function normalizeVendorKeyForVisualMerge(rawName: string | undefined | null): string {
  const base = normalizeVendorNameForDuplicateCheck(rawName);
  if (!base) return '';
  const stripped = base
    .replace(
      /(?:^|\s)(công ty|cty|tnhh|cổ phần|cp|mtv|tm|dv|xd|sx|thương mại|dịch vụ|xây dựng|sản xuất|&)(?=\s|$)/gu,
      ' '
    )
    .replace(/[.,\-_/()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length >= 2 ? stripped : base;
}

function comparePoChronologicalForMerge(a: PurchaseOrder, b: PurchaseOrder): number {
  const aTime = Date.parse(a.createdAt || a.poDate || '');
  const bTime = Date.parse(b.createdAt || b.poDate || '');
  const aValid = !Number.isNaN(aTime);
  const bValid = !Number.isNaN(bTime);
  if (aValid && bValid && aTime !== bTime) return aTime - bTime;
  const aDate = a.poDate || '';
  const bDate = b.poDate || '';
  if (aDate !== bDate) return aDate.localeCompare(bDate);
  return (a.poNumber || '').localeCompare(b.poNumber || '', undefined, { numeric: true });
}

/**
 * Xây dựng danh sách nhóm gộp PO trực tiếp từ thuộc tính `mergedGroupId` trên từng `PurchaseOrder`
 * đã được đồng bộ trong Supabase (`du_an._purchaseOrders`), đảm bảo khớp 100% giữa PC & Mobile.
 */
function derivePoMergeGroupsFromPurchaseOrders(
  purchaseOrders: PurchaseOrder[] | undefined
): PoVisualMergeGroup[] {
  const byGroupId = new Map<string, PurchaseOrder[]>();
  for (const po of purchaseOrders ?? []) {
    if (po.status === 'CANCELLED') continue;
    const rawGroupId = (po as PurchaseOrderWithMerge).mergedGroupId;
    const gid = typeof rawGroupId === 'string' ? rawGroupId.trim() : '';
    if (!gid) continue;
    const list = byGroupId.get(gid) ?? [];
    list.push(po);
    byGroupId.set(gid, list);
  }
  const groups: PoVisualMergeGroup[] = [];
  for (const [gid, members] of byGroupId.entries()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort(comparePoChronologicalForMerge);
    groups.push({
      id: gid,
      normalizedVendor: normalizeVendorKeyForVisualMerge(sorted[0].partnerName),
      memberPoIds: sorted.map((m) => m.id),
      updatedAt: sorted[sorted.length - 1].updatedAt || new Date().toISOString(),
    });
  }
  return groups;
}

interface MergeGlowPalette {
  outerBorder: string;
  pulseBorder: string;
  badgeClass: string;
  dropRing: string;
}

const SAME_VENDOR_GLOW_PALETTES: MergeGlowPalette[] = [
  {
    outerBorder: 'border-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.55)]',
    pulseBorder: 'border-amber-300 ring-2 ring-amber-400/75',
    badgeClass: 'bg-amber-400 text-slate-950 border-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.8)]',
    dropRing: 'border-dashed border-amber-300 ring-4 ring-amber-400 scale-[1.02]',
  },
  {
    outerBorder: 'border-fuchsia-300 shadow-[0_0_24px_rgba(232,121,249,0.55)]',
    pulseBorder: 'border-fuchsia-300 ring-2 ring-fuchsia-400/75',
    badgeClass: 'bg-fuchsia-400 text-slate-950 border-fuchsia-100 shadow-[0_0_12px_rgba(232,121,249,0.8)]',
    dropRing: 'border-dashed border-fuchsia-300 ring-4 ring-fuchsia-400 scale-[1.02]',
  },
  {
    outerBorder: 'border-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.55)]',
    pulseBorder: 'border-cyan-300 ring-2 ring-cyan-400/75',
    badgeClass: 'bg-cyan-300 text-slate-950 border-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.8)]',
    dropRing: 'border-dashed border-cyan-300 ring-4 ring-cyan-400 scale-[1.02]',
  },
  {
    outerBorder: 'border-orange-300 shadow-[0_0_24px_rgba(251,146,60,0.55)]',
    pulseBorder: 'border-orange-300 ring-2 ring-orange-400/75',
    badgeClass: 'bg-orange-400 text-slate-950 border-orange-100 shadow-[0_0_12px_rgba(251,146,60,0.8)]',
    dropRing: 'border-dashed border-orange-300 ring-4 ring-orange-400 scale-[1.02]',
  },
];

function CardMoneySummary({
  primaryLabel,
  totalAmount,
  paidAmount,
  remainingAmount,
  isDue = false,
  isCancelled = false,
  auditBadge,
}: {
  primaryLabel: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  isDue?: boolean;
  isCancelled?: boolean;
  auditBadge?: React.ReactNode;
}) {
  const safeTotal = Math.max(0, Math.round(Number(totalAmount) || 0));
  const safePaid = Math.max(0, Math.round(Number(paidAmount) || 0));
  const safeRemaining = Math.max(0, Math.round(Number(remainingAmount) || 0));
  const paidPct =
    safeTotal > 0 ? Math.min(100, Math.max(0, Math.round((safePaid / safeTotal) * 100))) : 0;

  return (
    <div className="space-y-1.5 w-full">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500 truncate">{primaryLabel}</span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <span
            className={`text-base font-extrabold tabular-nums tracking-tight whitespace-nowrap ${
              isCancelled ? 'text-slate-400 line-through' : 'text-blue-700'
            }`}
          >
            {formatVndCard(safeTotal)}
          </span>
          {auditBadge}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
        <div className="min-w-0">
          <div className="text-[10px] font-medium text-slate-500">Đã thanh toán</div>
          <div className="text-xs font-bold text-emerald-600 tabular-nums whitespace-nowrap">
            {formatVndCard(safePaid)}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-[10px] font-medium text-slate-500">
            {isDue && safeRemaining > 0 ? 'Còn lại (Đến hạn)' : 'Còn lại chưa thanh toán'}
          </div>
          <div
            className={`text-xs font-bold tabular-nums whitespace-nowrap ${
              safeRemaining === 0
                ? 'text-emerald-600'
                : isDue
                ? 'text-rose-600'
                : 'text-amber-600'
            }`}
          >
            {formatVndCard(safeRemaining)}
          </div>
        </div>
      </div>

      <div className="space-y-1 pt-0.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold text-slate-500">Tiến độ thanh toán</span>
          <span
            className={`tabular-nums font-extrabold ${
              paidPct >= 100
                ? 'text-emerald-600'
                : isDue && safeRemaining > 0
                ? 'text-rose-600'
                : 'text-blue-700'
            }`}
          >
            {paidPct}%
          </span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              paidPct >= 100
                ? 'bg-emerald-500'
                : isDue && safeRemaining > 0
                ? 'bg-rose-500'
                : 'bg-blue-600'
            }`}
            style={{ width: `${paidPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

interface ProjectPurchaseOrdersTabProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users?: UserAccount[];
  partnerDirectory?: DirectoryPartner[];
  companyLogoUrl?: string;
  initialPrefillContractor?: ProjectContractor | null;
  initialFocusPoId?: string | null;
  initialFocusPaymentRequestId?: string | null;
  quickCreatePoNonce?: number;
  quickCreatePrNonce?: number;
  deepLinkRequest?: NotificationDeepLinkRequest | null;
  onConsumeDeepLink?: () => void;
  onClearExternalTriggers?: () => void;
  onUpsertPurchaseOrder?: (
    projectId: string,
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onConvertPrToPo?: (
    projectId: string,
    poId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onQuickCreatePoFromFieldProposal?: (
    projectId: string,
    proposalId: string
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePurchaseOrder?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePurchaseOrderTier?: (
    projectId: string,
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeletePurchaseOrder?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkPoInstallmentPaid?: (
    projectId: string,
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateLinkedContract?: (
    projectId: string,
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteLinkedContract?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSkipLinkedContract?: (
    projectId: string,
    poId: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApproveContractPrint?: (
    projectId: string,
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnContract?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateAdHocPaymentRequest?: (
    projectId: string,
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; paymentRequest?: PaymentRequest };
  onUpsertPaymentRequest?: (
    projectId: string,
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePaymentRequest?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePaymentRequestPrint?: (
    projectId: string,
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePaymentRequestTier?: (
    projectId: string,
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnPaymentRequest?: (
    projectId: string,
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaymentRequestPaid?: (
    projectId: string,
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
  onJumpToExpensesTab?: () => void;
  onCreateFieldPoProposal?: (
    projectId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRejectFieldPoProposal?: (
    projectId: string,
    proposalId: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalAdvance?: (
    projectId: string,
    proposalId: string,
    decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalByPm?: (
    projectId: string,
    proposalId: string,
    decision: PmFieldProposalReviewDecision,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestFieldPoProposalSupplement?: (
    projectId: string,
    proposalId: string,
    missingFields: string[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResubmitFieldPoProposal?: (
    projectId: string,
    proposalId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreateThreeFlowExpense?: (
    projectId: string,
    payload: CreateThreeFlowExpensePayload
  ) =>
    | Promise<{ ok: boolean; error?: string; expense?: ExpenseItem }>
    | { ok: boolean; error?: string; expense?: ExpenseItem };
  onLeaderReviewOtherExpense?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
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
  onResubmitTh3Docs?: (
    projectId: string,
    expenseId: string,
    payload: { attachments: OtherExpenseAttachment[]; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorReviewTh3Dntt?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveOtherExpenseDntt?: (
    projectId: string,
    expenseId: string,
    dntt: OtherExpenseDnttData,
    uncAttachments: OtherExpenseAttachment[]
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
  onRequestPoMissingInfo?: (
    projectId: string,
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitPoSupplement?: (
    projectId: string,
    poId: string,
    patch: PoSupplementPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelFieldProposal?: (
    projectId: string,
    proposalId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelPurchaseOrder?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelContractor?: (
    projectId: string,
    contractorId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveSingleContractorToPurchasing?: (
    projectId: string,
    contractorId: string,
    patch?: Partial<ProjectContractor>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onHardDeleteCancelledItem?: (
    projectId: string,
    kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR',
    id: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAdjustPurchaseOrder?: (
    projectId: string,
    poId: string,
    payload: PoAdjustmentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRequestPurchasingAudit?: (
    projectId: string,
    poId: string,
    auditNote: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPoAuditValid?: (
    projectId: string,
    poId: string,
    resolutionNote: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelDuplicatePoAudit?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectCancelDuplicatePo?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMergeDuplicatePoAsInlineAddendum?: (
    projectId: string,
    duplicatePoId: string,
    targetRootPoId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkDuplicatePosIndependent?: (
    projectId: string,
    poId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpsertInlineAddendum?: (
    projectId: string,
    rootPoId: string,
    payload: InlineAddendumUpsertPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitInlineAddendumForDirector?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveInlineAddendumByDirector?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCancelInlineAddendum?: (
    projectId: string,
    rootPoId: string,
    addendumId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSuperAdminDeleteDuplicatePo?: (
    projectId: string,
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

interface PrimaryActionSpec {
  label: string;
  tone: 'emerald' | 'amber' | 'slate' | 'blue';
  onClick: () => void;
}

export const ProjectPurchaseOrdersTab: React.FC<ProjectPurchaseOrdersTabProps> = ({
  project,
  allProjects,
  currentUser,
  users,
  partnerDirectory = [],
  companyLogoUrl,
  initialPrefillContractor,
  initialFocusPoId,
  initialFocusPaymentRequestId,
  quickCreatePoNonce,
  quickCreatePrNonce,
  deepLinkRequest,
  onConsumeDeepLink,
  onClearExternalTriggers,
  onUpsertPurchaseOrder,
  onConvertPrToPo,
  onQuickCreatePoFromFieldProposal,
  onCompletePurchaseOrder,
  onApprovePurchaseOrderTier,
  onDeletePurchaseOrder,
  onMarkPoInstallmentPaid,
  onUpdateLinkedContract,
  onCompleteLinkedContract,
  onSkipLinkedContract,
  onAccountantApproveContractPrint,
  onAccountantReturnContract,
  onCreateAdHocPaymentRequest,
  onUpsertPaymentRequest,
  onCompletePaymentRequest,
  onAccountantApprovePaymentRequestPrint,
  onApprovePaymentRequestTier,
  onAccountantReturnPaymentRequest,
  onConfirmPaymentRequestPaid,
  onJumpToExpensesTab,
  onCreateFieldPoProposal,
  onRejectFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  onReviewFieldPoProposalByPm,
  onRequestFieldPoProposalSupplement,
  onResubmitFieldPoProposal,
  onCreateThreeFlowExpense,
  onLeaderReviewOtherExpense,
  onAccountantCheckTh3Docs,
  onDirectorReviewTh3Dntt,
  onSaveOtherExpenseDntt,
  onFinalizeOtherExpense,
  onRequestPoMissingInfo,
  onSubmitPoSupplement,
  onCancelFieldProposal,
  onCancelPurchaseOrder,
  onCancelContractor,
  onApproveSingleContractorToPurchasing,
  onHardDeleteCancelledItem,
  onAdjustPurchaseOrder,
  onRequestPurchasingAudit,
  onConfirmPoAuditValid,
  onCancelDuplicatePoAudit,
  onDirectCancelDuplicatePo,
  onMergeDuplicatePoAsInlineAddendum,
  onMarkDuplicatePosIndependent,
  onUpsertInlineAddendum,
  onSubmitInlineAddendumForDirector,
  onApproveInlineAddendumByDirector,
  onCancelInlineAddendum,
  onSuperAdminDeleteDuplicatePo,
}) => {
  const roleGroup = resolvePoTabRoleGroup(currentUser);
  const isSupervisor = isSiteSupervisor(currentUser);
  const isAccountant = roleGroup === 'ACCOUNTANT';
  const canCreateLimitedPo = canCreateSupervisorLimitedPo(currentUser, project);
  const canCreateOther = canCreateOtherExpense(currentUser, project);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const accountantDelegationInfo = getAccountantPoDelegationInfo(project, users);
  const canManage = canManagePurchaseOrders(currentUser, project);
  const canStrictEditOrDeletePo =
    canEditOrDeletePoContract(currentUser, false, project, users) && canManage;
  const canInitiateProposal = canInitiatePoOrAddendumProposal(currentUser);
  const canDirectAddendum = canDirectlyCreateAddendumPo(currentUser);
  const canEditDntt = canManagePaymentRequests(currentUser, project);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);

  const canApprovePlannedContractors =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM';

  const plannedDraftContractors = useMemo(() => {
    if (!canApprovePlannedContractors) return [];
    const linkedIds = new Set(
      (project.purchaseOrders ?? [])
        .filter((p) => p.status !== 'CANCELLED')
        .map((p) => p.linkedContractorId)
        .filter(Boolean)
    );
    return (project.contractors ?? []).filter(
      (c) => c.status === 'Dự kiến' && c.name.trim() && !linkedIds.has(c.id)
    );
  }, [canApprovePlannedContractors, project.contractors, project.purchaseOrders]);

  const [approvingContractorId, setApprovingContractorId] = useState<string | null>(null);
  const [approvalDraftAmount, setApprovalDraftAmount] = useState<number>(0);
  const [approvalDraftContact, setApprovalDraftContact] = useState<string>('');
  const [approvalDraftPhone, setApprovalDraftPhone] = useState<string>('');
  const [approvalDraftMethod, setApprovalDraftMethod] = useState<
    'FULL_100' | 'INSTALLMENT_ADVANCE'
  >('FULL_100');
  const [approvalDraftAdvancePct, setApprovalDraftAdvancePct] = useState<number>(30);
  const [approvalSubmittingId, setApprovalSubmittingId] = useState<string | null>(null);

  const openInlineContractorApproval = (ctr: ProjectContractor) => {
    setApprovingContractorId(ctr.id);
    setApprovalDraftAmount(ctr.quotedAmount || 0);
    setApprovalDraftContact(ctr.contactPerson ?? '');
    setApprovalDraftPhone(ctr.contactPhone ?? '');
    setApprovalDraftMethod(ctr.paymentMethod ?? 'FULL_100');
    setApprovalDraftAdvancePct(
      ctr.advancePercent && ctr.advancePercent > 0 ? ctr.advancePercent : 30
    );
  };

  const handleConfirmApproveContractorToPurchasing = async (ctr: ProjectContractor) => {
    if (!onApproveSingleContractorToPurchasing) return;
    if (approvalDraftAmount <= 0) {
      setFeedback({
        type: 'err',
        text: `Vui lòng nhập Giá chốt giao thầu (> 0 VNĐ) cho nhà thầu "${ctr.name}".`,
      });
      return;
    }
    setApprovalSubmittingId(ctr.id);
    try {
      const res = await onApproveSingleContractorToPurchasing(project.id, ctr.id, {
        quotedAmount: approvalDraftAmount,
        contactPerson: approvalDraftContact.trim() || undefined,
        contactPhone: approvalDraftPhone.trim() || undefined,
        paymentMethod: approvalDraftMethod,
        advancePercent:
          approvalDraftMethod === 'INSTALLMENT_ADVANCE' ? approvalDraftAdvancePct : undefined,
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể duyệt & chuyển nhà thầu sang Purchasing.',
        });
        return;
      }
      setApprovingContractorId(null);
      setFeedback({
        type: 'ok',
        text: `🚀 Đã duyệt "${ctr.name}" (${formatVND(
          approvalDraftAmount
        )}) và chuyển sang danh sách chờ Purchasing lập PO!`,
      });
    } finally {
      setApprovalSubmittingId(null);
    }
  };

  const [activeFilter, setActiveFilter] = useState<PoUnifiedFilterId>('ALL');
  const [paymentStatusFilter, setPaymentStatusFilter] =
    useState<PaymentStatusFilterValue>('ALL');
  const [onlyMyActions, setOnlyMyActions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceSessionId, setWorkspaceSessionId] = useState(0);
  const [workspacePoId, setWorkspacePoId] = useState<string | null>(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] =
    useState<UnifiedPoTabId>('PO');
  const [workspaceInstallmentId, setWorkspaceInstallmentId] =
    useState<string | null>(null);
  const [otherExpenseModalOpen, setOtherExpenseModalOpen] = useState(false);
  const [prefillContractor, setPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [prefillFieldProposal, setPrefillFieldProposal] =
    useState<FieldPoProposal | null>(null);
  const [fieldProposalModalOpen, setFieldProposalModalOpen] = useState(false);
  const [viewingProposalId, setViewingProposalId] = useState<string | null>(null);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(null);
  const [rejectingProposal, setRejectingProposal] = useState<FieldPoProposal | null>(null);
  const [rejectProposalReason, setRejectProposalReason] = useState('');
  const [activeOtherExpenseId, setActiveOtherExpenseId] = useState<string | null>(null);
  const [smartProposalOpen, setSmartProposalOpen] = useState(false);
  const [proposalBasePo, setProposalBasePo] = useState<PurchaseOrder | null>(null);
  const [requestingMissingInfoPoId, setRequestingMissingInfoPoId] = useState<string | null>(null);
  const [supplementingPoId, setSupplementingPoId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR';
    id: string;
    title: string;
    subtitle?: string;
    amount?: number;
  } | null>(null);
  const [adjustingPoId, setAdjustingPoId] = useState<string | null>(null);
  const [auditRequestPoId, setAuditRequestPoId] = useState<string | null>(null);
  const [resolvingDuplicatePoId, setResolvingDuplicatePoId] = useState<string | null>(null);
  const [confirmDeleteDupPoId, setConfirmDeleteDupPoId] = useState<string | null>(null);
  const [confirmHardDeleteKey, setConfirmHardDeleteKey] = useState<string | null>(null);
  const [convertingPrKey, setConvertingPrKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const formatCancelDateShort = (iso?: string): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const pos = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];
  const duplicatePoStats = useMemo(() => getDuplicateVendorPoStats(pos), [pos]);
  const pendingAuditPos = useMemo(
    () => pos.filter((p) => p.status !== 'CANCELLED' && p.needsPurchasingAudit),
    [pos]
  );

  const openUnifiedWorkspace = (opts: {
    poId?: string | null;
    tab?: UnifiedPoTabId;
    installmentId?: string | null;
    contractor?: ProjectContractor | null;
    proposal?: FieldPoProposal | null;
  }) => {
    setFeedback(null);
    setWorkspacePoId(opts.poId ?? null);
    setWorkspaceInitialTab(opts.tab ?? 'PO');
    setWorkspaceInstallmentId(opts.installmentId ?? null);
    setPrefillContractor(opts.contractor ?? null);
    setPrefillFieldProposal(opts.proposal ?? null);
    setWorkspaceSessionId((n) => n + 1);
    setWorkspaceOpen(true);
  };

  const closeUnifiedWorkspace = () => {
    setWorkspaceOpen(false);
    setWorkspacePoId(null);
    setWorkspaceInstallmentId(null);
    setPrefillContractor(null);
    setPrefillFieldProposal(null);
  };

  // Reset filter safely when switching role view
  useEffect(() => {
    setActiveFilter('ALL');
    setOnlyMyActions(false);
  }, [roleGroup, project.id, currentUser.id]);

  // Respond to external deep-links (Overview contractor "Lập PO" or KT-02 "[PO: ...]")
  useEffect(() => {
    if (initialPrefillContractor) {
      const existingLinked = pos.find(
        (p) => p.linkedContractorId === initialPrefillContractor.id
      );
      if (existingLinked) {
        openUnifiedWorkspace({ poId: existingLinked.id, tab: 'PO' });
      } else {
        openUnifiedWorkspace({ contractor: initialPrefillContractor, tab: 'PO' });
      }
      onClearExternalTriggers?.();
    }
  }, [initialPrefillContractor, onClearExternalTriggers, pos]);

  useEffect(() => {
    if (initialFocusPoId) {
      const target = pos.find((p) => p.id === initialFocusPoId);
      if (target) {
        setActiveFilter('ALL');
        setSearchQuery('');
        setTimeout(() => {
          scrollToAndHighlightDomId(`alert-target-po-${target.id}`);
        }, 120);
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPoId, onClearExternalTriggers, pos]);

  useEffect(() => {
    if (initialFocusPaymentRequestId) {
      const found = paymentRequests.find((r) => r.id === initialFocusPaymentRequestId);
      if (found) {
        openUnifiedWorkspace({
          poId: found.poId,
          tab: 'DNTT',
          installmentId: found.installmentId,
        });
      }
      onClearExternalTriggers?.();
    }
  }, [initialFocusPaymentRequestId, onClearExternalTriggers, paymentRequests]);

  // Notification Bell deep-link: immediately open 4-tier UnifiedPoWorkspaceModal (or Field Proposal / Other Expense modal)
  const lastHandledDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkRequest || deepLinkRequest.targetTab !== 'purchaseOrders') return;
    if (lastHandledDeepLinkNonceRef.current === deepLinkRequest.nonce) return;
    lastHandledDeepLinkNonceRef.current = deepLinkRequest.nonce;

    setOnlyMyActions(false);
    setActiveFilter('ALL');
    setSearchQuery('');

    const entityId = deepLinkRequest.targetEntityId;
    if (deepLinkRequest.actionKind === 'OPEN_PO_WORKSPACE' && entityId) {
      const matchedPr = paymentRequests.find((r) => r.id === entityId);
      const targetPo = pos.find(
        (p) => p.id === (matchedPr ? matchedPr.poId : entityId)
      );
      if (targetPo) {
        scrollToAndHighlightDomId(`alert-target-po-${targetPo.id}`);
        if (canUserOpenPoInWorkspace(currentUser, targetPo)) {
          openUnifiedWorkspace({
            poId: targetPo.id,
            tab: deepLinkRequest.targetSubTab ?? (matchedPr ? 'DNTT' : 'PO'),
            installmentId: matchedPr?.installmentId ?? null,
          });
        }
      }
    } else if (deepLinkRequest.actionKind === 'OPEN_FIELD_PROPOSAL' && entityId) {
      const proposal = (project.fieldPoProposals ?? []).find(
        (p) => p.id === entityId
      );
      if (proposal) {
        const linkedPo =
          (proposal.linkedPoId
            ? pos.find((p) => p.id === proposal.linkedPoId)
            : undefined) ?? pos.find((p) => p.linkedFieldProposalId === proposal.id);
        if (linkedPo) {
          scrollToAndHighlightDomId(`alert-target-po-${linkedPo.id}`);
          if (canUserOpenPoInWorkspace(currentUser, linkedPo)) {
            openUnifiedWorkspace({
              poId: linkedPo.id,
              tab: deepLinkRequest.targetSubTab ?? 'PO',
            });
          }
        } else {
          scrollToAndHighlightDomId(`alert-target-field-proposal-${proposal.id}`);
          setViewingProposalId(proposal.id);
        }
      }
    } else if (deepLinkRequest.actionKind === 'OPEN_OTHER_EXPENSE' && entityId) {
      if ((project.expenses ?? []).some((e) => e.id === entityId)) {
        scrollToAndHighlightDomId(`alert-target-legacy-expense-${entityId}`);
        setActiveOtherExpenseId(entityId);
      }
    } else if (entityId) {
      const matchedContractor = (project.contractors ?? []).find(
        (c) => c.id === entityId
      );
      if (matchedContractor) {
        scrollToAndHighlightDomId(`alert-target-unlinked-ctr-${matchedContractor.id}`);
        if (canStrictEditOrDeletePo) {
          openUnifiedWorkspace({ contractor: matchedContractor, tab: 'PO' });
        }
      }
    }

    onConsumeDeepLink?.();
  }, [
    deepLinkRequest,
    pos,
    paymentRequests,
    project.fieldPoProposals,
    project.expenses,
    project.contractors,
    currentUser,
    canStrictEditOrDeletePo,
    onConsumeDeepLink,
  ]);

  const lastQuickPoNonceRef = useRef<number>(quickCreatePoNonce ?? 0);
  useEffect(() => {
    if (!quickCreatePoNonce || quickCreatePoNonce === lastQuickPoNonceRef.current) return;
    lastQuickPoNonceRef.current = quickCreatePoNonce;
    if (canStrictEditOrDeletePo) {
      openCreateNew();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreatePoNonce]);

  const lastQuickPrNonceRef = useRef<number>(quickCreatePrNonce ?? 0);
  useEffect(() => {
    if (!quickCreatePrNonce || quickCreatePrNonce === lastQuickPrNonceRef.current) return;
    lastQuickPrNonceRef.current = quickCreatePrNonce;
    if (roleGroup === 'SUPERVISOR' && canProposeFieldPo && onCreateFieldPoProposal) {
      setFieldProposalModalOpen(true);
    } else if (
      onUpsertPurchaseOrder &&
      (canInitiateProposal || currentUser.role === 'PROJECT_DIRECTOR' || canStrictEditOrDeletePo)
    ) {
      setProposalBasePo(null);
      setSmartProposalOpen(true);
    } else if (canProposeFieldPo && onCreateFieldPoProposal) {
      setFieldProposalModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreatePrNonce]);

  // Unified dataset for single 5-column table
  const allRows = useMemo(
    () => buildUnifiedPoTableRows(project, currentUser),
    [project, currentUser]
  );

  const kpiCards = useMemo(
    () => computeUnifiedPoTabKpis(allRows, roleGroup),
    [allRows, roleGroup]
  );

  const myPoActionItems = useMemo(
    () =>
      evaluateRoleScopedTabActionItems(project, currentUser, [], undefined, users)
        .purchaseOrders,
    [project, currentUser, users]
  );

  useEffect(() => {
    if (onlyMyActions && myPoActionItems.length === 0) {
      setOnlyMyActions(false);
    }
  }, [onlyMyActions, myPoActionItems.length]);

  const getRowMyActionReasons = (row: UnifiedPoRow): string[] => {
    const reasons: string[] = [];
    for (const item of myPoActionItems) {
      if (
        row.kind === 'PO' &&
        row.po &&
        ((item.entityKind === 'PO' && item.entityId === row.po.id) ||
          (item.entityKind === 'DNTT' && item.poId === row.po.id))
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'FIELD_PROPOSAL' &&
        row.proposal &&
        item.entityKind === 'FIELD_PROPOSAL' &&
        item.entityId === row.proposal.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'UNLINKED_CONTRACTOR' &&
        row.contractor &&
        item.entityKind === 'CONTRACTOR' &&
        item.entityId === row.contractor.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      } else if (
        row.kind === 'OTHER_EXPENSE' &&
        row.expense &&
        item.entityKind === 'OTHER_EXPENSE' &&
        item.entityId === row.expense.id
      ) {
        if (!reasons.includes(item.reason)) reasons.push(item.reason);
      }
    }
    return reasons;
  };

  const filteredRows = useMemo(() => {
    const base = filterUnifiedPoRows(
      allRows,
      roleGroup,
      onlyMyActions ? 'ALL' : activeFilter,
      searchQuery
    );
    const statusFiltered =
      paymentStatusFilter === 'ALL'
        ? base
        : base.filter((r) =>
            paymentStatusFilter === 'PAID' ? Boolean(r.isPaid) : !r.isPaid
          );
    if (!onlyMyActions) return statusFiltered;
    return statusFiltered.filter((r) => getRowMyActionReasons(r).length > 0);
  }, [
    allRows,
    roleGroup,
    activeFilter,
    paymentStatusFilter,
    searchQuery,
    onlyMyActions,
    myPoActionItems,
  ]);

  const filterTabs = useMemo(() => {
    if (roleGroup === 'ACCOUNTANT') {
      const waitingPayCount = allRows.filter((r) => r.isWaitingAccountantPay).length;
      const docCheckCount = allRows.filter((r) => r.isAccountantDocCheck).length;
      const paidCount = allRows.filter((r) => r.isPaid).length;
      return [
        { id: 'ALL' as const, label: `Tất cả (${allRows.length})`, hasRedDot: false },
        {
          id: 'ACCT_WAITING_PAY' as const,
          label: `Chờ Kế toán đi tiền (${waitingPayCount})`,
          hasRedDot: waitingPayCount > 0,
        },
        {
          id: 'ACCT_DOC_CHECK' as const,
          label: `Kiểm tra chứng từ hoàn ứng (${docCheckCount})`,
          hasRedDot: false,
        },
        {
          id: 'ACCT_PAID' as const,
          label: `Đã thanh toán (${paidCount})`,
          hasRedDot: false,
        },
      ];
    }

    if (roleGroup === 'SUPERVISOR') {
      return [
        { id: 'ALL' as const, label: `Tất cả của tôi (${allRows.length})`, hasRedDot: false },
        {
          id: 'LABOR' as const,
          label: `Nhân công / Tổ thợ (${allRows.filter((r) => r.filterCategory === 'LABOR').length})`,
          hasRedDot: false,
        },
        {
          id: 'SUPPLIER' as const,
          label: `Vật tư ngoài (${allRows.filter((r) => r.filterCategory === 'SUPPLIER').length})`,
          hasRedDot: false,
        },
        {
          id: 'OTHER_EXPENSE' as const,
          label: `Chi phí ngoài (${allRows.filter((r) => r.filterCategory === 'OTHER_EXPENSE').length})`,
          hasRedDot: false,
        },
      ];
    }

    return [
      { id: 'ALL' as const, label: `Tất cả (${allRows.length})`, hasRedDot: false },
      {
        id: 'SUBCONTRACTOR' as const,
        label: `Nhà thầu phụ (${allRows.filter((r) => r.filterCategory === 'SUBCONTRACTOR').length})`,
        hasRedDot: false,
      },
      {
        id: 'SUPPLIER' as const,
        label: `Nhà cung cấp (${allRows.filter((r) => r.filterCategory === 'SUPPLIER').length})`,
        hasRedDot: false,
      },
      {
        id: 'LABOR' as const,
        label: `Nhân công (${allRows.filter((r) => r.filterCategory === 'LABOR').length})`,
        hasRedDot: false,
      },
      {
        id: 'OTHER_EXPENSE' as const,
        label: `Chi phí ngoài (${allRows.filter((r) => r.filterCategory === 'OTHER_EXPENSE').length})`,
        hasRedDot: false,
      },
    ];
  }, [allRows, roleGroup]);

  const workspacePo = useMemo(
    () => (workspacePoId ? pos.find((p) => p.id === workspacePoId) ?? null : null),
    [workspacePoId, pos]
  );
  const activeOtherExpense = useMemo(
    () =>
      activeOtherExpenseId
        ? (project.expenses ?? []).find((e) => e.id === activeOtherExpenseId) ?? null
        : null,
    [activeOtherExpenseId, project.expenses]
  );
  const viewingProposal = useMemo(
    () =>
      viewingProposalId
        ? (project.fieldPoProposals ?? []).find((p) => p.id === viewingProposalId) ??
          null
        : null,
    [viewingProposalId, project.fieldPoProposals]
  );
  const editingProposal = useMemo(
    () =>
      editingProposalId
        ? (project.fieldPoProposals ?? []).find((p) => p.id === editingProposalId) ??
          null
        : null,
    [editingProposalId, project.fieldPoProposals]
  );

  const openCreateNew = (contractor?: ProjectContractor) => {
    if (!canStrictEditOrDeletePo) return;
    openUnifiedWorkspace({ contractor: contractor ?? null, tab: 'PO' });
  };

  const openCreateFromProposal = (proposal: FieldPoProposal) => {
    if (!canStrictEditOrDeletePo) return;
    openUnifiedWorkspace({ proposal, tab: 'PO' });
  };

  const openEditPo = (
    po: PurchaseOrder,
    tab?: UnifiedPoTabId,
    installmentId?: string | null
  ) => {
    if (!canUserOpenPoInWorkspace(currentUser, po)) return;
    const resolvedTab = tab ?? resolveSmartInitialWorkspaceTab(po, paymentRequests);
    openUnifiedWorkspace({
      poId: po.id,
      tab: resolvedTab,
      installmentId: installmentId ?? null,
    });
  };

  const handleDeletePo = async (poId: string) => {
    if (!onDeletePurchaseOrder) return;
    const targetPo = pos.find((p) => p.id === poId);
    if (
      targetPo?.directorApproval ||
      paymentRequests.some((r) => r.poId === poId && Boolean(r.directorApproval))
    ) {
      return;
    }
    const isTargetPaid = Boolean(
      targetPo &&
        (targetPo.installments.some((i) => i.isPaid) ||
          paymentRequests.some((r) => r.poId === poId && r.status === 'PAID'))
    );
    if (!canEditOrDeletePoContract(currentUser, isTargetPaid, project, users)) return;
    const res = await onDeletePurchaseOrder(project.id, poId);
    closeUnifiedWorkspace();
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể xóa Đơn đặt hàng (PO).',
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: 'Đã xóa Đơn đặt hàng (PO) và đồng bộ lại bảng KT-02.',
    });
  };

  const handleLeaderApproveExpense = async (exp: ExpenseItem) => {
    if (!onLeaderReviewOtherExpense) return;
    const res = await onLeaderReviewOtherExpense(project.id, exp.id, 'APPROVE');
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể duyệt khoản chi phí này.',
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã duyệt chi phí "${exp.description}" và chuyển sang Kế toán xử lý.`,
    });
  };

  const handleQuickConvertPrToPo = async (po: PurchaseOrder) => {
    if (!onConvertPrToPo) {
      openEditPo(po, 'PO');
      return;
    }
    const key = `PO:${po.id}`;
    if (convertingPrKey === key) return;
    setConvertingPrKey(key);
    setFeedback(null);
    try {
      const res = await onConvertPrToPo(project.id, po.id);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể chuyển Phiếu Yêu Cầu (PR) thành Đơn Đặt Hàng (PO).',
        });
        return;
      }
      const nextPo = res.purchaseOrder ?? po;
      setFeedback({
        type: 'ok',
        text: `Đã tạo PO ${nextPo.poNumber} từ Phiếu Yêu Cầu (PR) — Bấm "🚀 Gửi duyệt PO" trên thanh Luồng duyệt 1 chạm để gửi thẳng Giám đốc / GĐDA duyệt.`,
      });
      openEditPo(nextPo, 'PO');
    } finally {
      setConvertingPrKey(null);
    }
  };

  const handleQuickCreatePoFromProposal = async (proposal: FieldPoProposal) => {
    if (!onQuickCreatePoFromFieldProposal) {
      openCreateFromProposal(proposal);
      return;
    }
    const key = `PROP:${proposal.id}`;
    if (convertingPrKey === key) return;
    setConvertingPrKey(key);
    setFeedback(null);
    try {
      const res = await onQuickCreatePoFromFieldProposal(project.id, proposal.id);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể tạo PO từ đề xuất công trường.',
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã tạo PO ${res.purchaseOrder?.poNumber ?? ''} từ đề xuất "${proposal.partnerName}" — Bấm "🚀 Gửi duyệt PO" trên thanh Luồng duyệt 1 chạm để gửi thẳng Giám đốc / GĐDA duyệt.`,
      });
      if (res.purchaseOrder) {
        openEditPo(res.purchaseOrder, 'PO');
      }
    } finally {
      setConvertingPrKey(null);
    }
  };

  const resolveRowPrimaryAction = (row: UnifiedPoRow): PrimaryActionSpec | null => {
    if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
      if (!canStrictEditOrDeletePo) return null;
      return {
        label: 'Lập PO ngay',
        tone: 'slate',
        onClick: () => openCreateNew(row.contractor),
      };
    }

    if (row.kind === 'FIELD_PROPOSAL' && row.proposal) {
      if (
        row.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL' &&
        canApproveSiteAdvance(currentUser, project) &&
        onReviewFieldPoProposalAdvance
      ) {
        return {
          label: 'Duyệt chi từ tạm ứng',
          tone: 'emerald',
          onClick: async () => {
            const res = await onReviewFieldPoProposalAdvance(
              project.id,
              row.proposal!.id,
              'APPROVE_ADVANCE'
            );
            if (!res.ok) {
              setFeedback({
                type: 'err',
                text: res.error || 'Không thể duyệt chi từ tạm ứng.',
              });
            } else {
              setFeedback({
                type: 'ok',
                text: `Đã duyệt chi ${formatVND(row.proposal!.amount)} từ tạm ứng và báo Purchasing lập PO lưu hồ sơ (không lập ĐNTT).`,
              });
            }
          },
        };
      }
      if (row.proposal.status === 'PENDING_PURCHASING' && canStrictEditOrDeletePo) {
        const busy = convertingPrKey === `PROP:${row.proposal.id}`;
        return {
          label: busy ? 'Đang tạo PO...' : '⚡ Tạo PO',
          tone: 'blue',
          onClick: () => void handleQuickCreatePoFromProposal(row.proposal!),
        };
      }
      return null;
    }

    if (row.kind === 'OTHER_EXPENSE' && row.expense) {
      const exp = row.expense;
      const wf = exp.workflowStatus;

      if (isAccountant) {
        if (wf === 'PENDING_ACCOUNTANT_DOC_CHECK') {
          return {
            label: 'Kiểm tra chứng từ & Lập ĐNTT',
            tone: 'amber',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
        if (
          wf === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
          wf === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
          wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
        ) {
          return {
            label:
              wf === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
                ? 'Xác nhận hạch toán'
                : 'Xác nhận đi tiền',
            tone: 'emerald',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
        return null;
      }

      if (canLeaderApproveOtherExpense(currentUser, project, exp)) {
        if (wf === 'PENDING_LEADER_APPROVAL' && onLeaderReviewOtherExpense) {
          return {
            label: 'Duyệt chi phí',
            tone: 'emerald',
            onClick: () => void handleLeaderApproveExpense(exp),
          };
        }
        if (wf === 'PENDING_DIRECTOR_DNTT_APPROVAL') {
          return {
            label: 'Duyệt ĐNTT hoàn ứng',
            tone: 'emerald',
            onClick: () => setActiveOtherExpenseId(exp.id),
          };
        }
      }

      if (wf === 'NEED_MORE_DOCS' && onJumpToExpensesTab) {
        return {
          label: 'Bổ sung chứng từ',
          tone: 'amber',
          onClick: onJumpToExpensesTab,
        };
      }
      return null;
    }

    // PO row
    if (row.kind === 'PO' && row.po) {
      const po = row.po;
      // Bỏ qua hoàn toàn mọi nút duyệt / hoàn tất quy trình nếu PO đã thanh toán 100% (remainingAmount <= 0) hoặc đã hủy
      if (row.isCancelled || row.isPaid || isPoSettledOrCancelled(po, paymentRequests)) {
        return null;
      }
      const fin = computePoFinancials(po);
      const contractRevStatus = getEffectiveContractReviewStatus(po);

      // Accountant priorities: 1) Confirm ĐNTT payout (only after Director APPROVED), 2) Sign ĐNTT (Step 2B), 3) Approve Contract print
      if (isAccountant) {
        if (
          row.pendingDntt &&
          canConfirmPaid &&
          canAccountantConfirmDnttPaidNow(row.pendingDntt, currentUser, project) &&
          !(canStrictEditOrDeletePo && po.status === 'DRAFT')
        ) {
          return {
            label: 'Xác nhận Đã Thanh Toán',
            tone: 'emerald',
            onClick: () =>
              openEditPo(po, 'DNTT', row.pendingDntt!.installmentId),
          };
        }
        if (
          row.pendingDntt &&
          canAccountantSignDnttNow(row.pendingDntt, currentUser)
        ) {
          return {
            label: '✓ Kế toán Ký duyệt ĐNTT',
            tone: 'blue',
            onClick: () =>
              openEditPo(po, 'DNTT', row.pendingDntt!.installmentId),
          };
        }
        if (!canStrictEditOrDeletePo) {
          return null;
        }
      }

      if (currentUser.role === 'SUPER_ADMIN') {
        const dnttNeedingDirector = paymentRequests.find(
          (pr) => pr.poId === po.id && canDirectorApproveDnttNow(pr, currentUser)
        );
        if (dnttNeedingDirector) {
          return {
            label: '✓ Giám đốc Duyệt ĐNTT (APPROVED)',
            tone: 'emerald',
            onClick: () =>
              openEditPo(po, 'DNTT', dnttNeedingDirector.installmentId),
          };
        }
        if (canDirectorApprovePoNow(po, currentUser)) {
          return {
            label: 'Duyệt PO',
            tone: 'emerald',
            onClick: () => openEditPo(po, 'PO'),
          };
        }
      }

      // Purchasing (hoặc Kế toán được ủy quyền): 1) Chuyển PR -> ⚡ Tạo PO, 2) Kiểm tra Checklist 3 bước & Gửi duyệt PO, 3) Hợp đồng, 4) ĐNTT
      if (canSubmitDocumentForApproval(currentUser, project, users)) {
        if (
          po.status === 'DRAFT' &&
          !po.directorApproval &&
          !isPoSubmittedForApproval(po) &&
          !isPoNeedsSupplement(po)
        ) {
          if (isPurchaseOrderInPrStage(po, paymentRequests)) {
            const busy = convertingPrKey === `PO:${po.id}`;
            return {
              label: busy ? 'Đang tạo PO...' : '⚡ Tạo PO',
              tone: 'blue',
              onClick: () => void handleQuickConvertPrToPo(po),
            };
          }
          return {
            label: '🚀 Gửi duyệt PO',
            tone: 'amber',
            onClick: () => openEditPo(po, 'PO'),
          };
        }
        if (doesPoRequirePendingContractAction(po, paymentRequests)) {
          return {
            label: 'Soạn / Upload HĐ',
            tone: 'amber',
            onClick: () => openEditPo(po, 'CONTRACT'),
          };
        }
        if (
          !po.isPaidFromAdvance &&
          isPoUnlockedForDntt(po) &&
          row.draftDntt &&
          !row.draftDntt.directorApproval &&
          canEditDntt
        ) {
          return {
            label: 'Gửi ĐNTT',
            tone: 'blue',
            onClick: () => openEditPo(po, 'DNTT', row.draftDntt!.installmentId),
          };
        }
      }

      return null;
    }

    return null;
  };

  const renderPrimaryButtonClass = (tone: PrimaryActionSpec['tone']) => {
    switch (tone) {
      case 'emerald':
        return 'hud-btn-emerald text-white';
      case 'amber':
        return 'hud-btn-amber text-white';
      case 'blue':
        return 'hud-btn-blue3d text-white';
      default:
        return 'hud-btn-blue3d text-white';
    }
  };

  const renderChecklistSteps = (row: UnifiedPoRow) => {
    const steps = row.purchasingStep.steps;
    if (!steps || steps.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-1 mt-1 text-[11px] font-medium">
        {steps.map((step, idx) => (
          <React.Fragment key={step.label}>
            {idx > 0 && <span className="text-slate-300">→</span>}
            <span
              className={`inline-flex items-center gap-0.5 ${
                step.state === 'done'
                  ? 'text-emerald-700 font-semibold'
                  : step.state === 'returned'
                  ? 'text-rose-700 font-semibold'
                  : step.state === 'na'
                  ? 'text-slate-400'
                  : 'text-slate-600'
              }`}
            >
              {step.state === 'done' ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : step.state === 'na' ? null : (
                <Circle className="w-2.5 h-2.5 shrink-0 opacity-60" />
              )}
              <span>{step.label}</span>
            </span>
          </React.Fragment>
        ))}
      </div>
    );
  };

  // ── 4-TAB WORKSPACE STATE (ĐƠN ĐẶT HÀNG PO | HỢP ĐỒNG & PHỤ LỤC | PHIẾU ĐNTT | LỊCH SỬ & ĐÍNH KÈM) ──
  const [threeTabMode, setThreeTabMode] = useState<'PO' | 'CONTRACT' | 'DNTT'>('PO');
  const [openedFormMode, setOpenedFormMode] = useState<'NONE' | 'PO' | 'CONTRACT' | 'DNTT' | 'HISTORY'>('NONE');
  const [creatingDirectVariationBusy, setCreatingDirectVariationBusy] = useState<boolean>(false);
  const [showInlineContractAddendumForm, setShowInlineContractAddendumForm] = useState<boolean>(false);
  const [inlineContractAddendumScope, setInlineContractAddendumScope] = useState<string>('');
  const [inlineContractAddendumPreTax, setInlineContractAddendumPreTax] = useState<number>(0);
  const [inlineContractAddendumVat, setInlineContractAddendumVat] = useState<number>(8);
  const [savingInlineContractAddendum, setSavingInlineContractAddendum] = useState<boolean>(false);
  const [showFullListView, setShowFullListView] = useState<boolean>(false);
  const [directSelectedPoId, setDirectSelectedPoId] = useState<string | null>(() => {
    const firstActive = (project.purchaseOrders ?? []).find((p) => p.status !== 'CANCELLED');
    return firstActive ? firstActive.id : null;
  });
  const [directIsCreatingNew, setDirectIsCreatingNew] = useState<boolean>(false);
  const [directPrefillContractor, setDirectPrefillContractor] =
    useState<ProjectContractor | null>(null);
  const [directPrefillProposal, setDirectPrefillProposal] =
    useState<FieldPoProposal | null>(null);
  const [directSelectedDnttId, setDirectSelectedDnttId] = useState<string | null>(null);
  const [dismissedRequestPopupIds, setDismissedRequestPopupIds] = useState<string[]>([]);

  const activeNonCancelledPos = useMemo(
    () => pos.filter((p) => p.status !== 'CANCELLED'),
    [pos]
  );

  const poRowById = useMemo(() => {
    const map = new Map<string, UnifiedPoRow>();
    for (const r of allRows) {
      if (r.kind === 'PO' && r.po) {
        map.set(r.po.id, r);
      }
    }
    return map;
  }, [allRows]);

  const todayIsoStr = new Date().toISOString().slice(0, 10);

  const resolvePoLockedTaxBreakdown = (targetPo: PurchaseOrder) => {
    const baseAmt =
      targetPo.partnerType === 'LABOR' &&
      typeof targetPo.laborTotalNet === 'number' &&
      targetPo.laborTotalNet > 0
        ? targetPo.laborTotalNet
        : targetPo.preTaxAmount;
    const tncnRate =
      targetPo.partnerType === 'LABOR'
        ? normalizePoTaxRatePercent(
            typeof targetPo.hdgktgData?.liquidationTncnRate === 'number' &&
              Number.isFinite(targetPo.hdgktgData.liquidationTncnRate)
              ? targetPo.hdgktgData.liquidationTncnRate
              : typeof targetPo.laborTncnTax === 'number' &&
                targetPo.laborTncnTax > 0 &&
                typeof targetPo.laborTotalNet === 'number' &&
                targetPo.laborTotalNet > 0
              ? Math.round(
                  (targetPo.laborTncnTax /
                    (targetPo.laborTotalNet + targetPo.laborTncnTax)) *
                    100
                )
              : resolveLaborTncnRateForPo(targetPo)
          )
        : 0;
    const vatRate =
      targetPo.partnerType === 'LABOR'
        ? 0
        : normalizePoTaxRatePercent(targetPo.vatPercent);
    return calculateLockedPoTaxBreakdown({
      baseAmount: baseAmt,
      partnerType: targetPo.partnerType,
      vatRatePercent: vatRate,
      tncnRatePercent: tncnRate,
    });
  };

  const getPoCardFinancials = (targetPo: PurchaseOrder) => {
    const matchedRow = poRowById.get(targetPo.id);
    const lockedTax = resolvePoLockedTaxBreakdown(targetPo);
    const totalAmount =
      lockedTax.mode === 'TNCN'
        ? lockedTax.grandTotal
        : matchedRow
        ? matchedRow.totalAmount
        : lockedTax.grandTotal;
    const paidAmount = matchedRow ? matchedRow.paidAmount : 0;
    const remainingAmount = Math.max(0, totalAmount - paidAmount);
    const poDntts = paymentRequests.filter((pr) => pr.poId === targetPo.id);
    const hasDueUnpaidDntt = poDntts.some(
      (pr) =>
        pr.status !== 'PAID' &&
        (Boolean(pr.directorApproval) ||
          Boolean(pr.accountantSentAt) ||
          (Boolean(pr.requestDate) && pr.requestDate <= todayIsoStr))
    );
    const isEndDatePast = Boolean(targetPo.endDate && targetPo.endDate <= todayIsoStr);
    const isDue =
      remainingAmount > 0 &&
      (hasDueUnpaidDntt || isEndDatePast || (matchedRow?.pendingPayAmount ?? 0) > 0);
    return { totalAmount, paidAmount, remainingAmount, isDue };
  };

  useEffect(() => {
    if (directIsCreatingNew) return;
    if (
      directSelectedPoId &&
      activeNonCancelledPos.some((p) => p.id === directSelectedPoId)
    ) {
      return;
    }
    setDirectSelectedPoId(activeNonCancelledPos[0]?.id ?? null);
  }, [activeNonCancelledPos, directSelectedPoId, directIsCreatingNew]);

  const directActivePo = useMemo(() => {
    if (directIsCreatingNew) return null;
    return activeNonCancelledPos.find((p) => p.id === directSelectedPoId) ?? null;
  }, [activeNonCancelledPos, directSelectedPoId, directIsCreatingNew]);

  // Lấy toàn bộ PO Gốc + PO Phát sinh của cùng nhà thầu / nhóm gói
  const getPackageSiblingPos = (targetPo: PurchaseOrder): PurchaseOrder[] => {
    const targetNorm = normalizeVendorNameForDuplicateCheck(targetPo.partnerName);
    const rootId = targetPo.parentPoId || targetPo.id;
    const matched = activeNonCancelledPos.filter((p) => {
      if (p.id === targetPo.id || p.id === rootId) return true;
      if (p.parentPoId && (p.parentPoId === rootId || p.parentPoId === targetPo.id)) return true;
      if (targetPo.linkedContractorId && p.linkedContractorId === targetPo.linkedContractorId) {
        return true;
      }
      if (targetNorm && normalizeVendorNameForDuplicateCheck(p.partnerName) === targetNorm) {
        return true;
      }
      return false;
    });
    const list = matched.length > 0 ? matched : [targetPo];
    return [...list].sort((a, b) => {
      const aVar = a.isAddendum ? 1 : 0;
      const bVar = b.isAddendum ? 1 : 0;
      if (aVar !== bVar) return aVar - bVar;
      return (a.poDate || a.createdAt || '').localeCompare(b.poDate || b.createdAt || '');
    });
  };

  const directSiblingPos = useMemo(() => {
    if (!directActivePo) return [];
    return getPackageSiblingPos(directActivePo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directActivePo, activeNonCancelledPos]);

  const directRootPackagePo = useMemo(() => {
    if (directSiblingPos.length === 0) return directActivePo;
    return directSiblingPos.find((p) => !p.isAddendum) ?? directSiblingPos[0];
  }, [directSiblingPos, directActivePo]);

  const getShortPoCodeLabel = (poCode?: string): string => {
    const clean = (poCode || 'PO').trim();
    if (clean.length <= 18) return clean;
    return `${clean.slice(0, 16)}…`;
  };

  const computePackageAggregatedFinancials = (targetPo: PurchaseOrder) => {
    const siblings = getPackageSiblingPos(targetPo);
    const rootPo = siblings.find((p) => !p.isAddendum) ?? siblings[0] ?? targetPo;
    let rootAmount = 0;
    let variationAmount = 0;
    let variationCount = 0;
    let totalPaid = 0;
    const itemLines: Array<{
      id: string;
      badge: string;
      code: string;
      scope: string;
      totalAmount: number;
      paidAmount: number;
      isVariation: boolean;
    }> = [];

    let vIdx = 0;
    for (const sib of siblings) {
      const fin = resolvePoLockedTaxBreakdown(sib);
      const amt = sib.finalSettlementAmount || fin.grandTotal;
      const paid = getPoPaidAmountForLiquidation(sib);
      totalPaid += paid;
      if (sib.isAddendum) {
        vIdx += 1;
        variationCount += 1;
        variationAmount += amt;
      } else {
        rootAmount += amt;
      }
      itemLines.push({
        id: sib.id,
        badge: sib.isAddendum ? `PO Phát sinh ${String(vIdx).padStart(2, '0')}` : 'PO Gốc',
        code: sib.poNumber,
        scope: sib.workScope || sib.partnerName,
        totalAmount: amt,
        paidAmount: paid,
        isVariation: Boolean(sib.isAddendum),
      });
    }

    const approvedInlineAddendums = (rootPo.inlineAddendums ?? []).filter(
      (a) => a.status === 'APPROVED'
    );
    let inlineAddendumTotal = 0;
    approvedInlineAddendums.forEach((add, idx) => {
      const addVal = Number(add.totalAmount || add.preTaxAmount || 0);
      inlineAddendumTotal += addVal;
      itemLines.push({
        id: `inline-${add.id}`,
        badge: `Phụ lục HĐ ${String(idx + 1).padStart(2, '0')}`,
        code: add.contractAddendumNumber || add.addendumPoNumber || `PL-${idx + 1}`,
        scope: add.workScope || 'Phụ lục phát sinh',
        totalAmount: addVal,
        paidAmount: 0,
        isVariation: true,
      });
    });

    const combinedTotal = rootAmount + variationAmount + inlineAddendumTotal;
    const remainingAmount = Math.max(0, combinedTotal - totalPaid);
    return {
      rootPo,
      siblings,
      rootAmount,
      variationAmount: variationAmount + inlineAddendumTotal,
      variationCount: variationCount + approvedInlineAddendums.length,
      combinedTotal,
      totalPaid,
      remainingAmount,
      itemLines,
    };
  };

  const directPackageSummary = useMemo(() => {
    if (!directActivePo) return null;
    return computePackageAggregatedFinancials(directActivePo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directActivePo, activeNonCancelledPos, paymentRequests]);

  // 1-chạm tạo PO Phát sinh kế thừa 100% thông tin NCC, MST, CCCD, STK, Ngân hàng từ PO Gốc
  const handleQuickCreateDirectVariationPo = async (baseOverride?: PurchaseOrder) => {
    const base = baseOverride ?? directRootPackagePo ?? directActivePo;
    if (!base || creatingDirectVariationBusy) return;
    if (!onUpsertPurchaseOrder) {
      setFeedback({ type: 'err', text: 'Chưa kết nối thao tác lưu PO Phát sinh.' });
      return;
    }
    setCreatingDirectVariationBusy(true);
    try {
      const siblings = getPackageSiblingPos(base);
      const rootPo = siblings.find((p) => !p.isAddendum) ?? base;
      const existingVarCount = siblings.filter((p) => p.isAddendum).length;
      const nextIdx = existingVarCount + 1;
      const baseNumClean = (rootPo.poNumber || 'PO').replace(/-PS\d+$/i, '');
      const nextPoNumber = `${baseNumClean}-PS${String(nextIdx).padStart(2, '0')}`;
      const todayIso = new Date().toISOString().slice(0, 10);
      const res = await onUpsertPurchaseOrder(project.id, {
        poNumber: nextPoNumber,
        poDate: todayIso,
        partnerType: rootPo.partnerType,
        partnerCode: rootPo.partnerCode || '',
        partnerName: rootPo.partnerName,
        partnerAttention: rootPo.partnerAttention || rootPo.partnerRepName || '',
        partnerAddress: rootPo.partnerAddress || '',
        partnerEmail: rootPo.partnerEmail || '',
        partnerMobile: rootPo.partnerMobile || '',
        partnerTaxCode: rootPo.partnerTaxCode || '',
        partnerRepName: rootPo.partnerRepName || '',
        partnerRepTitle: rootPo.partnerRepTitle || '',
        partnerDob: rootPo.partnerDob || '',
        partnerIdCard: rootPo.partnerIdCard || '',
        partnerIdCardDate: rootPo.partnerIdCardDate || '',
        partnerIdCardPlace: rootPo.partnerIdCardPlace || '',
        partnerIdCardFrontUrl: rootPo.partnerIdCardFrontUrl || '',
        partnerIdCardBackUrl: rootPo.partnerIdCardBackUrl || '',
        refText: `Phát sinh từ ${rootPo.poNumber}`,
        workScope: `Phát sinh đợt ${String(nextIdx).padStart(2, '0')} — ${rootPo.workScope || rootPo.partnerName}`,
        preTaxAmount: 0,
        vatPercent: rootPo.partnerType === 'LABOR' ? 0 : rootPo.vatPercent,
        contractNumber: rootPo.contractNumber
          ? `${rootPo.contractNumber}-PL${String(nextIdx).padStart(2, '0')}`
          : nextPoNumber,
        bankAccountNumber: rootPo.bankAccountNumber || '',
        bankName: rootPo.bankName || '',
        bankAccountHolder: rootPo.bankAccountHolder || rootPo.partnerName,
        startDate: todayIso,
        endDate: rootPo.endDate || todayIso,
        warrantyMode: rootPo.warrantyMode || 'NONE',
        warrantyRetentionPercent: rootPo.warrantyRetentionPercent || 0,
        warrantyMonths: rootPo.warrantyMonths || 0,
        isAddendum: true,
        parentPoId: rootPo.id,
        linkedContractorId: rootPo.linkedContractorId,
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
      if (!res.ok || !res.purchaseOrder) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể khởi tạo nhanh PO Phát sinh.',
        });
        return;
      }
      setDirectIsCreatingNew(false);
      setDirectPrefillContractor(null);
      setDirectPrefillProposal(null);
      setDirectSelectedPoId(res.purchaseOrder.id);
      setDirectSelectedDnttId(null);
      setThreeTabMode('PO');
      setOpenedFormMode('PO');
      setFeedback({
        type: 'ok',
        text: `Đã tạo ${nextPoNumber} kế thừa 100% thông tin NCC, MST, STK từ PO Gốc. Nhập hạng mục phát sinh rồi bấm Lưu PO.`,
      });
    } finally {
      setCreatingDirectVariationBusy(false);
    }
  };

  // =========================================================================
  // TRẠNG THÁI XÁC NHẬN YÊU CẦU PO TỪ GIÁM SÁT HIỆN TRƯỜNG (PM -> PURCHASING)
  // Lưu tại du_an.sample_header._poIntakeMeta + localStorage cache
  // =========================================================================
  type PoIntakeStateEntry = {
    state: 'PENDING_PM_REQUEST_CONFIRM' | 'READY_FOR_PURCHASING';
    confirmedByName?: string;
    confirmedAt?: string;
  };
  type PoIntakeMetaMap = Record<string, PoIntakeStateEntry>;
  const poIntakeStorageKey = `nikkoh_po_intake_meta_${project.id}`;
  const [poIntakeMeta, setPoIntakeMeta] = useState<PoIntakeMetaMap>(() => {
    try {
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(`nikkoh_po_intake_meta_${project.id}`);
        if (raw) return JSON.parse(raw) as PoIntakeMetaMap;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });
  const [confirmingIntakeKey, setConfirmingIntakeKey] = useState<string | null>(null);

  const persistPoIntakeMeta = async (
    nextMeta: PoIntakeMetaMap
  ): Promise<{ ok: boolean; error?: string }> => {
    setPoIntakeMeta(nextMeta);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(poIntakeStorageKey, JSON.stringify(nextMeta));
      }
    } catch {
      // non-fatal
    }
    if (!isSupabaseConfigured || !supabase || !project.id) {
      return { ok: true };
    }
    try {
      const { data: currentRow, error: readErr } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      if (readErr) {
        return { ok: false, error: `Không đọc được dữ liệu dự án: ${readErr.message}` };
      }
      const existingHeader =
        currentRow &&
        typeof (currentRow as { sample_header?: unknown }).sample_header === 'object' &&
        (currentRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(currentRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};
      const { error: writeErr } = await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...existingHeader,
            _poIntakeMeta: nextMeta,
          },
        })
        .eq('id', project.id);
      if (writeErr) {
        return { ok: false, error: `Không lưu được trạng thái chuyển Purchasing: ${writeErr.message}` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase.',
      };
    }
  };

  const isSubmittedBySiteSupervisor = (submitterId?: string): boolean => {
    if (!submitterId) return false;
    const submitter = (users ?? []).find((u) => u.id === submitterId);
    return submitter?.role === 'SITE_SUPERVISOR';
  };

  // Pending PO requests from SITE_SUPERVISOR waiting for PM confirmation (HIDDEN from PURCHASING)
  const pendingPmConfirmRequests = useMemo(() => {
    const items: Array<{
      key: string;
      kind: 'PROPOSAL' | 'PR_PO';
      partnerName: string;
      scope: string;
      amount: number;
      submittedByName: string;
      proposal?: FieldPoProposal;
      po?: PurchaseOrder;
    }> = [];
    for (const row of allRows) {
      if (row.isCancelled) continue;
      if (
        row.kind === 'FIELD_PROPOSAL' &&
        row.proposal &&
        (row.proposal.status === 'PENDING_PM_APPROVAL' ||
          row.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL')
      ) {
        const key = `PROP:${row.proposal.id}`;
        if (poIntakeMeta[key]?.state === 'READY_FOR_PURCHASING') continue;
        items.push({
          key,
          kind: 'PROPOSAL',
          partnerName: row.proposal.partnerName,
          scope: row.proposal.workScope,
          amount: row.proposal.amount,
          submittedByName: row.proposal.createdByName || 'Giám sát hiện trường',
          proposal: row.proposal,
        });
      } else if (
        row.kind === 'PO' &&
        row.po &&
        isPurchaseOrderInPrStage(row.po, paymentRequests)
      ) {
        const key = `PR:${row.po.id}`;
        const fromSupervisor =
          isSubmittedBySiteSupervisor(row.po.proposalSubmittedById) ||
          poIntakeMeta[key]?.state === 'PENDING_PM_REQUEST_CONFIRM';
        if (fromSupervisor && poIntakeMeta[key]?.state !== 'READY_FOR_PURCHASING') {
          items.push({
            key,
            kind: 'PR_PO',
            partnerName: row.po.partnerName,
            scope: row.po.workScope,
            amount: row.totalAmount,
            submittedByName: row.po.proposalSubmittedByName || 'Giám sát hiện trường',
            po: row.po,
          });
        }
      }
    }
    return items;
  }, [allRows, paymentRequests, poIntakeMeta, users]);

  const pendingPmConfirmKeySet = useMemo(
    () => new Set(pendingPmConfirmRequests.map((x) => x.key)),
    [pendingPmConfirmRequests]
  );

  // Incoming unhandled PO requests READY_FOR_PURCHASING (for Pop-up: "BẠN CÓ YÊU CẦU THỰC HIỆN PO")
  const incomingPoRequests = useMemo(() => {
    const items: Array<{
      key: string;
      kind: 'CONTRACTOR' | 'PROPOSAL' | 'PR_PO' | 'OTHER_EXPENSE';
      partnerName: string;
      scope: string;
      amount: number;
      contractor?: ProjectContractor;
      proposal?: FieldPoProposal;
      po?: PurchaseOrder;
      expense?: ExpenseItem;
    }> = [];
    for (const row of allRows) {
      if (row.isCancelled) continue;
      if (row.kind === 'UNLINKED_CONTRACTOR' && row.contractor) {
        items.push({
          key: `CTR:${row.contractor.id}`,
          kind: 'CONTRACTOR',
          partnerName: row.contractor.name,
          scope: row.contractor.trade || row.scopeText,
          amount: row.totalAmount,
          contractor: row.contractor,
        });
      } else if (
        row.kind === 'FIELD_PROPOSAL' &&
        row.proposal &&
        (row.proposal.status === 'PENDING_PURCHASING' ||
          poIntakeMeta[`PROP:${row.proposal.id}`]?.state === 'READY_FOR_PURCHASING')
      ) {
        items.push({
          key: `PROP:${row.proposal.id}`,
          kind: 'PROPOSAL',
          partnerName: row.proposal.partnerName,
          scope: row.proposal.workScope,
          amount: row.proposal.amount,
          proposal: row.proposal,
        });
      } else if (
        row.kind === 'PO' &&
        row.po &&
        isPurchaseOrderInPrStage(row.po, paymentRequests)
      ) {
        const key = `PR:${row.po.id}`;
        // Khóa: Yêu cầu từ Giám sát hiện trường CHƯA được PM xác nhận KHÔNG được hiện bên Purchasing
        if (pendingPmConfirmKeySet.has(key)) continue;
        items.push({
          key,
          kind: 'PR_PO',
          partnerName: row.po.partnerName,
          scope: row.po.workScope,
          amount: row.totalAmount,
          po: row.po,
        });
      }
    }
    // Chi phí khác đã được Giám đốc phê duyệt -> Chờ Purchasing thực hiện PO / ĐNTT
    for (const exp of project.expenses ?? []) {
      if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') continue;
      if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE') {
        const amt = Math.round(
          (Number(exp.preTaxAmount) || 0) *
            (1 + (Number(exp.vatPercent) || 0) / 100 - (Number(exp.tncnPercent) || 0) / 100)
        );
        items.push({
          key: `EXP:${exp.id}`,
          kind: 'OTHER_EXPENSE',
          partnerName: exp.recipientName || exp.enteredBy || 'Chi phí khác đã duyệt',
          scope: `[Chi phí khác - Đã duyệt GĐ] ${exp.description}`,
          amount: Math.max(0, amt),
          expense: exp,
        });
      }
    }
    return items;
  }, [allRows, paymentRequests, pendingPmConfirmKeySet, poIntakeMeta, project.expenses]);

  const activePopupRequest = useMemo(
    () => incomingPoRequests.find((req) => !dismissedRequestPopupIds.includes(req.key)) ?? null,
    [incomingPoRequests, dismissedRequestPopupIds]
  );

  // Role-aware red circular numeric badges (đồng bộ 100% với Tầng 1 Trang Chủ & Tầng 2 Trong Dự Án)
  const rolePoAlerts = useMemo(
    () => computeRoleAwarePoAlerts(project, currentUser, users),
    [project, currentUser, users]
  );

  const pendingPoTabCount = rolePoAlerts.poTabCount;

  // =========================================================================
  // KHO CHỨNG TỪ GỐC HỢP ĐỒNG (4 NHÓM) · NỢ CHỨNG TỪ · THANH LÝ HỢP ĐỒNG
  // Lưu trực tiếp vào du_an.sample_header._contractDocVault + localStorage cache
  // (KHÔNG chỉnh sửa công thức tài chính hay tệp lõi trong src/utils/)
  // =========================================================================
  type ContractDocCategory =
    | 'SIGNED_CONTRACT'
    | 'PAYMENT_REQUEST'
    | 'ACCEPTANCE'
    | 'LIQUIDATION_OTHER';

  interface ContractDocVaultItem {
    id: string;
    category: ContractDocCategory;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    size?: number;
    uploadedAt: string;
    uploadedByName: string;
  }

  interface ContractDocVaultPoEntry {
    files: ContractDocVaultItem[];
    deferredToDnttAt?: string;
    deferredByName?: string;
    liquidationText?: string;
    liquidationNo?: string;
    liquidationDate?: string;
    liquidationLocation?: string;
    liquidationCompletionDate?: string;
    liquidationDeductionAmount?: number;
    liquidationDeductionNote?: string;
    liquidationUpdatedAt?: string;
    liquidationUpdatedByName?: string;
  }

  type ContractDocVaultMap = Record<string, ContractDocVaultPoEntry>;

  const CONTRACT_DOC_CATEGORIES: Array<{
    id: ContractDocCategory;
    order: number;
    label: string;
    shortLabel: string;
    requiredForDebt: boolean;
    folder: StorageFolder;
  }> = [
    {
      id: 'SIGNED_CONTRACT',
      order: 1,
      label: 'Hợp đồng / Báo giá đã ký (Scan / Ảnh chụp)',
      shortLabel: 'HĐ / Báo giá đã ký',
      requiredForDebt: true,
      folder: 'signed-contracts',
    },
    {
      id: 'PAYMENT_REQUEST',
      order: 2,
      label: 'Yêu cầu thanh toán của Thầu phụ',
      shortLabel: 'Yêu cầu TT',
      requiredForDebt: false,
      folder: 'contract-templates',
    },
    {
      id: 'ACCEPTANCE',
      order: 3,
      label: 'Biên bản Nghiệm thu khối lượng',
      shortLabel: 'BB Nghiệm thu',
      requiredForDebt: true,
      folder: 'acceptance',
    },
    {
      id: 'LIQUIDATION_OTHER',
      order: 4,
      label: 'Thanh lý Hợp đồng / Giấy tờ khác',
      shortLabel: 'Thanh lý / Khác',
      requiredForDebt: false,
      folder: 'settlement-sheets',
    },
  ];

  const vaultStorageKey = `nikkoh_contract_doc_vault_v1_${project.id}`;
  const [contractDocVault, setContractDocVault] = useState<ContractDocVaultMap>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(vaultStorageKey) : null;
      return raw ? (JSON.parse(raw) as ContractDocVaultMap) : {};
    } catch {
      return {};
    }
  });
  const [activeDocUploadCategory, setActiveDocUploadCategory] =
    useState<ContractDocCategory>('SIGNED_CONTRACT');
  const [isDocDropActive, setIsDocDropActive] = useState(false);
  const [isUploadingContractDocs, setIsUploadingContractDocs] = useState(false);
  const [contractDocAiStatus, setContractDocAiStatus] = useState<string>('');
  const [contractDocExtracted, setContractDocExtracted] = useState<{
    poId: string;
    contractNumber: string;
    partnerName: string;
    contractTotalAmount: number;
    requestedAmount: number;
    bankAccountNumber: string;
    bankName: string;
    beneficiaryName: string;
    note: string;
  } | null>(null);
  const [isTransferringDocExtract, setIsTransferringDocExtract] = useState(false);
  const [showLiquidationModal, setShowLiquidationModal] = useState(false);
  const [showEarlyLiquidationPanel, setShowEarlyLiquidationPanel] = useState(false);
  const [liquidationDraft, setLiquidationDraft] = useState<{
    poId: string;
    liquidationNo: string;
    liquidationDate: string;
    liquidationLocation: string;
    liquidationCompletionDate: string;
    contractTotalAmount: number;
    settlementAmount: number;
    paidAmount: number;
    deductionAmount: number;
    deductionNote: string;
    bodyText: string;
  } | null>(null);
  const [isSavingLiquidation, setIsSavingLiquidation] = useState(false);
  const contractDocFileInputRef = useRef<HTMLInputElement | null>(null);
  const liquidationUploadInputRef = useRef<HTMLInputElement | null>(null);
  const [bankReceiptLedger, setBankReceiptLedger] = useState<BankReceiptLedgerRecord[]>([]);

  // Word/Excel-style Free-Edit Controller for PO & Contract inside UnifiedPoWorkspaceModal
  const canFreeEditForms =
    currentUser.role === 'PURCHASING' ||
    currentUser.role === 'ACCOUNTANT' ||
    currentUser.role === 'SUPER_ADMIN';
  const [poContractFreeEditActive, setPoContractFreeEditActive] = useState(false);
  const poContractFreeEditKey = `nikkoh_po_contract_free_edit_v1:${project.id}:${workspacePo?.id ?? 'draft'}`;
  const poContractFreeEditMapRef = useRef<Record<string, { origText: string; newText: string }>>({});
  const [poContractFreeEditCount, setPoContractFreeEditCount] = useState(0);

  useEffect(() => {
    if (!workspaceOpen) {
      setPoContractFreeEditActive(false);
      return;
    }
    try {
      const raw = window.localStorage.getItem(poContractFreeEditKey);
      const parsed = raw ? (JSON.parse(raw) as Record<string, { origText: string; newText: string }>) : {};
      poContractFreeEditMapRef.current = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      poContractFreeEditMapRef.current = {};
    }
    setPoContractFreeEditCount(Object.keys(poContractFreeEditMapRef.current).length);
  }, [workspaceOpen, poContractFreeEditKey]);

  useEffect(() => {
    if (!workspaceOpen || !canFreeEditForms) return;
    const FREE_TAGS = new Set([
      'H1', 'H2', 'H3', 'H4', 'H5', 'P', 'SPAN', 'DIV',
      'TH', 'TD', 'LI', 'STRONG', 'EM', 'B', 'I', 'U', 'SMALL', 'LABEL',
    ]);

    const getPath = (root: HTMLElement, el: HTMLElement): string => {
      const parts: string[] = [];
      let cur: HTMLElement | null = el;
      while (cur && cur !== root) {
        const parent: HTMLElement | null = cur.parentElement;
        if (!parent) break;
        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
        parts.push(`${cur.tagName}:${siblings.indexOf(cur)}`);
        cur = parent;
      }
      return parts.reverse().join('/');
    };

    const getLeaves = (root: HTMLElement): HTMLElement[] => {
      const out: HTMLElement[] = [];
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
        if (!FREE_TAGS.has(el.tagName)) continue;
        if (el.children.length > 0) continue;
        if (!(el.textContent || '').trim()) continue;
        if (
          el.closest(
            'button, input, textarea, select, .no-print, [data-no-free-edit], [data-testid="dntt-pdf-sheet"], [data-testid="po-contract-free-edit-bar"]'
          )
        ) {
          continue;
        }
        out.push(el);
      }
      return out;
    };

    const persistMap = (map: Record<string, { origText: string; newText: string }>) => {
      poContractFreeEditMapRef.current = map;
      setPoContractFreeEditCount(Object.keys(map).length);
      try {
        if (Object.keys(map).length === 0) {
          window.localStorage.removeItem(poContractFreeEditKey);
        } else {
          window.localStorage.setItem(poContractFreeEditKey, JSON.stringify(map));
        }
      } catch {
        // ignore quota error
      }
    };

    const syncDom = () => {
      const modalRoot = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
      if (!modalRoot) return;
      const leaves = getLeaves(modalRoot);
      const savedMap = poContractFreeEditMapRef.current;

      for (const el of leaves) {
        const key = getPath(modalRoot, el);
        if (el.dataset.feOrigText === undefined) {
          el.dataset.feOrigText = el.textContent ?? '';
        }
        const saved = savedMap[key];
        if (
          saved &&
          (el.textContent === saved.origText || el.dataset.feOrigText === saved.origText) &&
          el.textContent !== saved.newText
        ) {
          el.textContent = saved.newText;
        }
        if (poContractFreeEditActive) {
          if (el.getAttribute('contenteditable') !== 'true') {
            el.setAttribute('contenteditable', 'true');
            el.setAttribute('spellcheck', 'false');
            el.classList.add('nikkoh-fe-doc-leaf');
          }
          if (el.dataset.feBound !== '1') {
            el.dataset.feBound = '1';
            el.addEventListener('blur', () => {
              const root = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
              if (!root) return;
              const liveKey = getPath(root, el);
              const origText = el.dataset.feOrigText ?? '';
              const newText = el.textContent ?? '';
              const nextMap = { ...poContractFreeEditMapRef.current };
              if (newText !== origText) {
                nextMap[liveKey] = { origText, newText };
              } else {
                delete nextMap[liveKey];
              }
              persistMap(nextMap);
            });
          }
        } else if (el.getAttribute('contenteditable') === 'true') {
          el.removeAttribute('contenteditable');
          el.classList.remove('nikkoh-fe-doc-leaf');
        }
      }
    };

    const flushAll = () => {
      const modalRoot = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
      if (!modalRoot) return;
      const nextMap = { ...poContractFreeEditMapRef.current };
      for (const el of getLeaves(modalRoot)) {
        const key = getPath(modalRoot, el);
        const origText = el.dataset.feOrigText ?? (el.textContent ?? '');
        const newText = el.textContent ?? '';
        if (newText !== origText) {
          nextMap[key] = { origText, newText };
        }
      }
      persistMap(nextMap);
    };

    const onCaptureClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-testid="unified-save-btn"]')) {
        flushAll();
      }
    };

    const timer = window.setTimeout(syncDom, 80);
    const modalRoot = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
    const observer = modalRoot
      ? new MutationObserver(() => {
          window.setTimeout(syncDom, 30);
        })
      : null;
    if (observer && modalRoot) {
      observer.observe(modalRoot, { childList: true, subtree: true });
    }
    document.addEventListener('click', onCaptureClick, true);

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('click', onCaptureClick, true);
    };
  }, [workspaceOpen, canFreeEditForms, poContractFreeEditActive, poContractFreeEditKey]);

  useEffect(() => {
    let active = true;
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(vaultStorageKey) : null;
      if (raw) {
        setContractDocVault(JSON.parse(raw) as ContractDocVaultMap);
      } else {
        setContractDocVault({});
      }
    } catch {
      setContractDocVault({});
    }
    void loadProjectBankReceiptLedger(project.id).then((list) => {
      if (active) setBankReceiptLedger(list);
    });
    if (isSupabaseConfigured && supabase && project.id) {
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('du_an')
            .select('sample_header')
            .eq('id', project.id)
            .maybeSingle();
          if (!active || error || !data) return;
          const header = (data as { sample_header?: Record<string, unknown> | null }).sample_header;
          const remoteVault = header?._contractDocVault as ContractDocVaultMap | undefined;
          if (remoteVault && typeof remoteVault === 'object') {
            setContractDocVault(remoteVault);
            try {
              window.localStorage.setItem(vaultStorageKey, JSON.stringify(remoteVault));
            } catch {
              // ignore storage quota warning
            }
          }
          const remoteIntake = header?._poIntakeMeta as PoIntakeMetaMap | undefined;
          if (remoteIntake && typeof remoteIntake === 'object') {
            setPoIntakeMeta(remoteIntake);
            try {
              window.localStorage.setItem(poIntakeStorageKey, JSON.stringify(remoteIntake));
            } catch {
              // ignore storage quota warning
            }
          }
          const remoteBankRefs = header?._bankReceiptRefs;
          if (Array.isArray(remoteBankRefs)) {
            setBankReceiptLedger(remoteBankRefs as BankReceiptLedgerRecord[]);
          }
        } catch {
          // graceful fallback to local cache
        }
      })();
    }
    return () => {
      active = false;
    };
  }, [project.id, vaultStorageKey]);

  const persistContractDocVault = async (
    nextVault: ContractDocVaultMap
  ): Promise<{ ok: boolean; error?: string }> => {
    setContractDocVault(nextVault);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(vaultStorageKey, JSON.stringify(nextVault));
      }
    } catch {
      // non-fatal
    }
    if (!isSupabaseConfigured || !supabase || !project.id) {
      return { ok: true };
    }
    try {
      const { data: currentRow, error: readErr } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      if (readErr) {
        return { ok: false, error: `Không đọc được dữ liệu dự án: ${readErr.message}` };
      }
      const existingHeader =
        currentRow &&
        typeof (currentRow as { sample_header?: unknown }).sample_header === 'object' &&
        (currentRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(currentRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};
      const { error: writeErr } = await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...existingHeader,
            _contractDocVault: nextVault,
          },
        })
        .eq('id', project.id);
      if (writeErr) {
        return { ok: false, error: `Không lưu được kho chứng từ lên Supabase: ${writeErr.message}` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase.',
      };
    }
  };

  const isPoInFinalSettlementStage = (targetPo: PurchaseOrder): boolean => {
    if (targetPo.status === 'COMPLETED' || Boolean(targetPo.completedAt)) return true;
    if (targetPo.finalSettlementAmount && targetPo.finalSettlementAmount > 0) return true;
    const poPrs = paymentRequests.filter((pr) => pr.poId === targetPo.id);
    if (
      poPrs.some((pr) =>
        /cuối|quyết toán|đợt cuối|thanh lý/i.test(`${pr.installmentLabel || ''} ${pr.note || ''}`)
      )
    ) {
      return true;
    }
    const inst = targetPo.installments ?? [];
    if (inst.length >= 2) {
      const paidCnt = inst.filter((i) => i.isPaid).length;
      if (paidCnt >= inst.length - 1) return true;
    }
    return false;
  };

  const getPoContractDocDebtInfo = (targetPo: PurchaseOrder) => {
    const entry = contractDocVault[targetPo.id];
    const files = entry?.files ?? [];
    const hasSignedContract = files.some((f) => f.category === 'SIGNED_CONTRACT');
    const hasAcceptance = files.some((f) => f.category === 'ACCEPTANCE');
    const hasLiquidation = files.some((f) => f.category === 'LIQUIDATION_OTHER');
    const hasDnttForPo = paymentRequests.some((pr) => pr.poId === targetPo.id);
    const isDeferredOrStarted =
      Boolean(targetPo.skipContract) || Boolean(entry?.deferredToDnttAt) || hasDnttForPo;
    const inFinalStage = isPoInFinalSettlementStage(targetPo);

    const missingSignedContract = isDeferredOrStarted && !hasSignedContract;
    const missingAcceptance = isDeferredOrStarted && !hasAcceptance;
    const missingLiquidation = inFinalStage && (hasDnttForPo || Boolean(targetPo.skipContract)) && !hasLiquidation;

    const missingLabels: string[] = [];
    if (missingSignedContract) missingLabels.push('HĐ / Báo giá đã ký');
    if (missingAcceptance) missingLabels.push('BB Nghiệm thu khối lượng');
    if (missingLiquidation) missingLabels.push('Thanh lý Hợp đồng');

    const hasDebt = missingSignedContract || missingAcceptance || missingLiquidation;
    const badgeText =
      missingSignedContract || missingAcceptance
        ? '⚠️ Nợ chứng từ HĐ/NT'
        : missingLiquidation
        ? '⚠️ Nợ Thanh lý HĐ'
        : null;

    return {
      hasDebt,
      missingSignedContract,
      missingAcceptance,
      missingLiquidation,
      missingLabels,
      hasSignedContract,
      hasAcceptance,
      hasLiquidation,
      inFinalStage,
      isDeferredOrStarted,
      badgeText,
      files,
    };
  };

  const getPoPaidAmountForLiquidation = (targetPo: PurchaseOrder): number => {
    const paidFromPrs = paymentRequests
      .filter((pr) => pr.poId === targetPo.id && pr.status === 'PAID')
      .reduce((sum, pr) => sum + (pr.actualPaymentAmount || pr.requestedAmount || 0), 0);
    if (paidFromPrs > 0) return paidFromPrs;
    return (targetPo.installments ?? [])
      .filter((i) => i.isPaid)
      .reduce((sum, i) => sum + (i.amount || 0), 0);
  };

  const buildDefaultLiquidationText = (params: {
    targetPo: PurchaseOrder;
    liquidationNo: string;
    liquidationDate: string;
    liquidationLocation: string;
    liquidationCompletionDate: string;
    contractTotalAmount: number;
    settlementAmount: number;
    paidAmount: number;
    deductionAmount: number;
    deductionNote: string;
    packageBreakdownLines?: string[];
  }): string => {
    const {
      targetPo,
      liquidationNo,
      liquidationDate,
      liquidationLocation,
      liquidationCompletionDate,
      contractTotalAmount,
      settlementAmount,
      paidAmount,
      deductionAmount,
      deductionNote,
      packageBreakdownLines,
    } = params;
    const remainingAmount = Math.max(0, settlementAmount - deductionAmount - paidAmount);
    const contractRef = targetPo.contractNumber || targetPo.poNumber;
    return [
      'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
      'Độc lập - Tự do - Hạnh phúc',
      '---o0o---',
      '',
      'BIÊN BẢN THANH LÝ HỢP ĐỒNG',
      `Số: ${liquidationNo}`,
      `Hôm nay, ngày ${formatDateVN(liquidationDate)}, tại ${liquidationLocation}, chúng tôi gồm có:`,
      '',
      `BÊN A (BÊN GIAO THẦU / BÊN MUA): ${COMPANY_LEGAL_NAME}`,
      `Dự án: ${project.name} (${project.code})`,
      '',
      `BÊN B (BÊN NHẬN THẦU / NHÀ CUNG CẤP): ${targetPo.partnerName}`,
      `Mã số thuế: ${targetPo.partnerTaxCode || '........................'}`,
      `Điện thoại: ${targetPo.hdtcData?.partyBPhoneSecondary || targetPo.partnerMobile || '........................'}`,
      `Địa chỉ: ${targetPo.partnerAddress || '........................'}`,
      `Số tài khoản: ${targetPo.bankAccountNumber || '........................'} — ${targetPo.bankName || '........................'}`,
      '',
      `Căn cứ Hợp đồng / PO số: ${contractRef}`,
      `Căn cứ Biên bản nghiệm thu khối lượng hoàn thành ngày: ${formatDateVN(liquidationCompletionDate)}`,
      '',
      'Hai bên thống nhất thanh lý Hợp đồng với các nội dung sau:',
      '',
      'ĐIỀU 1: KHỐI LƯỢNG & GIÁ TRỊ QUYẾT TOÁN (GỘP PO GỐC + TẤT CẢ PO PHÁT SINH)',
      `- Hạng mục / Phạm vi công việc: ${targetPo.workScope || 'Theo hợp đồng gốc'}`,
      ...(packageBreakdownLines && packageBreakdownLines.length > 1
        ? ['Chi tiết tổng hợp các PO / Phụ lục phát sinh:', ...packageBreakdownLines]
        : []),
      `- Giá trị Hợp đồng / PO gốc: ${formatVND(contractTotalAmount)}`,
      `- Tổng giá trị Quyết toán thực tế (PO Gốc + Phát sinh): ${formatVND(settlementAmount)}`,
      deductionAmount > 0
        ? `- Khấu trừ / Giảm trừ / Bảo hành: ${formatVND(deductionAmount)}${deductionNote ? ` (${deductionNote})` : ''}`
        : '- Khấu trừ / Giảm trừ: 0 VNĐ',
      '',
      'ĐIỀU 2: ĐỐI CHIẾU CÔNG NỢ & THANH TOÁN',
      `- Tổng giá trị Bên A đã thanh toán các đợt trước: ${formatVND(paidAmount)}`,
      `- Số tiền còn lại Bên A phải thanh toán cho Bên B: ${formatVND(remainingAmount)}`,
      '',
      'ĐIỀU 3: ĐIỀU KHOẢN CHUNG',
      '- Hai bên xác nhận đã hoàn thành đầy đủ nghĩa vụ giao nhận, nghiệm thu và không còn khiếu nại gì về khối lượng, chất lượng (ngoài trách nhiệm bảo hành theo Hợp đồng gốc).',
      '- Kể từ khi Bên A thanh toán đủ số tiền còn lại nêu tại Điều 2, Hợp đồng số ' + contractRef + ' và toàn bộ các Phụ lục / PO phát sinh liên quan đương nhiên được thanh lý.',
      '- Biên bản lập thành 02 (hai) bản có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản.',
      '',
      'ĐẠI DIỆN BÊN A                                  ĐẠI DIỆN BÊN B',
      '(Ký, ghi rõ họ tên & đóng dấu)                  (Ký, ghi rõ họ tên & đóng dấu)',
    ].join('\n');
  };

  const docDebtPoIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const p of activeNonCancelledPos) {
      if (getPoContractDocDebtInfo(p).hasDebt) {
        ids.add(p.id);
      }
    }
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNonCancelledPos, paymentRequests, contractDocVault]);

  const combinedContractAlertPoIds = useMemo(() => {
    const merged = new Set<string>(rolePoAlerts.contractAlertPoIds);
    for (const id of docDebtPoIdSet) {
      merged.add(id);
    }
    return merged;
  }, [rolePoAlerts.contractAlertPoIds, docDebtPoIdSet]);

  const pendingContractPos = useMemo(
    () => activeNonCancelledPos.filter((p) => combinedContractAlertPoIds.has(p.id)),
    [activeNonCancelledPos, combinedContractAlertPoIds]
  );

  const pendingContractPoIdSet = combinedContractAlertPoIds;

  const pendingDnttList = useMemo(
    () => paymentRequests.filter((pr) => rolePoAlerts.dnttAlertIds.has(pr.id)),
    [paymentRequests, rolePoAlerts.dnttAlertIds]
  );

  const pendingDnttIdSet = rolePoAlerts.dnttAlertIds;

  const [onlyPendingCards, setOnlyPendingCards] = useState<boolean>(false);

  const getPoCardAlertLabel = (targetPo: PurchaseOrder): string | null => {
    if (!rolePoAlerts.poAlertIds.has(targetPo.id)) return null;
    if (currentUser.role === 'SUPER_ADMIN') {
      return '✍️ Chờ GĐ duyệt PO';
    }
    if (currentUser.role === 'ACCOUNTANT' && targetPo.status !== 'DRAFT') {
      return '📋 Chờ KT kiểm tra PO';
    }
    if (currentUser.role === 'PM' || currentUser.role === 'PROJECT_DIRECTOR') {
      return isPoNeedsSupplement(targetPo) ? '⚠️ Cần bổ sung PO' : '✅ Chờ PM xác nhận';
    }
    if (isPurchaseOrderInPrStage(targetPo, paymentRequests)) {
      return '⚠️ Chờ lập PO';
    }
    if (isPoNeedsSupplement(targetPo) && !targetPo.directorApproval) {
      return '⚠️ Cần bổ sung PO';
    }
    if (targetPo.status === 'DRAFT' && !targetPo.directorApproval) {
      return '⚠️ Chờ lập PO';
    }
    if (!targetPo.directorApproval && isPoSubmittedForApproval(targetPo)) {
      if (!isPoAccountantSigned(targetPo)) {
        return '🔎 Chờ KT xác nhận PO';
      }
      return '✍️ Chờ GĐ duyệt PO';
    }
    return null;
  };

  const getContractCardAlertLabel = (targetPo: PurchaseOrder): string | null => {
    const debt = getPoContractDocDebtInfo(targetPo);
    if (debt.hasDebt && debt.badgeText) return debt.badgeText;
    if (!pendingContractPoIdSet.has(targetPo.id)) return null;
    return '📄 Chờ lập / upload HĐ';
  };

  const getDnttCardAlertLabel = (pr: PaymentRequest): string | null => {
    if (!pendingDnttIdSet.has(pr.id)) return null;
    if (Boolean(pr.returnedReason || pr.returnedAt)) return '↩️ Trả về bổ sung ĐNTT';
    if (pr.directorApproval) return '💸 Chờ kế toán chi';
    if (Boolean(pr.accountantApproval) || Boolean(pr.accountantApprovedForPrint)) {
      return '✅ Chờ GĐ duyệt chi';
    }
    if (pr.status === 'DRAFT') return '💰 Chờ lập ĐNTT';
    if (currentUser.role === 'PM' || currentUser.role === 'PROJECT_DIRECTOR') {
      return '✅ Chờ PM xác nhận';
    }
    return '💰 Chờ KT kiểm tra';
  };

  // Tab 2 Contract cards: pending & missing-doc alert contracts floated to top
  const sortedContractCards = useMemo(() => {
    return [...activeNonCancelledPos].sort((a, b) => {
      const aAlert = pendingContractPoIdSet.has(a.id) ? 0 : 1;
      const bAlert = pendingContractPoIdSet.has(b.id) ? 0 : 1;
      if (aAlert !== bAlert) return aAlert - bAlert;
      return comparePoChronologicalForMerge(b, a);
    });
  }, [activeNonCancelledPos, pendingContractPoIdSet]);

  const visibleContractCards = useMemo(
    () =>
      onlyPendingCards
        ? sortedContractCards.filter((p) => pendingContractPoIdSet.has(p.id))
        : sortedContractCards,
    [sortedContractCards, onlyPendingCards, pendingContractPoIdSet]
  );

  // All active payment requests across the project for Tab 3 ĐNTT card grid (pending alert cards floated to top)
  const allActiveDnttCards = useMemo(() => {
    const poMap = new Map<string, PurchaseOrder>();
    for (const p of activeNonCancelledPos) {
      poMap.set(p.id, p);
    }
    return paymentRequests
      .map((pr) => {
        const linkedPo = poMap.get(pr.poId);
        if (!linkedPo) return null;
        return { pr, linkedPo };
      })
      .filter((entry): entry is { pr: PaymentRequest; linkedPo: PurchaseOrder } => entry !== null)
      .sort((a, b) => {
        const aPending = pendingDnttIdSet.has(a.pr.id) ? 0 : 1;
        const bPending = pendingDnttIdSet.has(b.pr.id) ? 0 : 1;
        if (aPending !== bPending) return aPending - bPending;
        if (currentUser.role === 'SUPER_ADMIN' && aPending === 0 && bPending === 0) {
          const aForDir =
            !a.pr.directorApproval &&
            (Boolean(a.pr.accountantApproval) || Boolean(a.pr.accountantApprovedForPrint))
              ? 0
              : 1;
          const bForDir =
            !b.pr.directorApproval &&
            (Boolean(b.pr.accountantApproval) || Boolean(b.pr.accountantApprovedForPrint))
              ? 0
              : 1;
          if (aForDir !== bForDir) return aForDir - bForDir;
        }
        return (b.pr.requestDate || '').localeCompare(a.pr.requestDate || '');
      });
  }, [paymentRequests, activeNonCancelledPos, pendingDnttIdSet, currentUser.role]);

  const visibleDnttCards = useMemo(
    () =>
      onlyPendingCards
        ? allActiveDnttCards.filter(({ pr }) => pendingDnttIdSet.has(pr.id))
        : allActiveDnttCards,
    [allActiveDnttCards, onlyPendingCards, pendingDnttIdSet]
  );

  // Payment requests belonging to the currently selected PO (when ĐNTT A4 Form is opened)
  const directPoDntts = useMemo(() => {
    if (!directActivePo) return [];
    return paymentRequests.filter((pr) => pr.poId === directActivePo.id);
  }, [directActivePo, paymentRequests]);

  const activeDirectDntt = useMemo(() => {
    if (directPoDntts.length === 0) return null;
    return (
      directPoDntts.find((pr) => pr.id === directSelectedDnttId) ??
      directPoDntts.find((pr) => pr.status !== 'PAID') ??
      directPoDntts[0]
    );
  }, [directPoDntts, directSelectedDnttId]);

  const handleConfirmPmRequestToPurchasing = async (
    item: (typeof pendingPmConfirmRequests)[number]
  ) => {
    setConfirmingIntakeKey(item.key);
    try {
      if (item.kind === 'PROPOSAL' && item.proposal) {
        if (item.proposal.status === 'PENDING_PM_ADVANCE_APPROVAL' && onReviewFieldPoProposalAdvance) {
          const res = await onReviewFieldPoProposalAdvance(
            project.id,
            item.proposal.id,
            'REDIRECT_TO_NEW_FUND'
          );
          if (!res.ok) {
            setFeedback({ type: 'err', text: res.error || 'Không thể chuyển yêu cầu sang Purchasing.' });
            return;
          }
        } else if (onReviewFieldPoProposalByPm) {
          const res = await onReviewFieldPoProposalByPm(
            project.id,
            item.proposal.id,
            'APPROVE'
          );
          if (!res.ok) {
            setFeedback({ type: 'err', text: res.error || 'Không thể xác nhận chuyển Purchasing.' });
            return;
          }
        }
      }
      const nextMeta: PoIntakeMetaMap = {
        ...poIntakeMeta,
        [item.key]: {
          state: 'READY_FOR_PURCHASING',
          confirmedByName: currentUser.name,
          confirmedAt: new Date().toISOString(),
        },
      };
      await persistPoIntakeMeta(nextMeta);
      setFeedback({
        type: 'ok',
        text: `Đã xác nhận yêu cầu "${item.partnerName}" và chuyển sang hàng đợi Purchasing lập PO.`,
      });
    } finally {
      setConfirmingIntakeKey(null);
    }
  };

  const handleAcceptIncomingRequest = (req: (typeof incomingPoRequests)[number]) => {
    if (req.kind === 'OTHER_EXPENSE' && req.expense) {
      setActiveOtherExpenseId(req.expense.id);
      setDismissedRequestPopupIds((prev) => (prev.includes(req.key) ? prev : [...prev, req.key]));
      return;
    }
    setShowFullListView(false);
    setThreeTabMode('PO');
    setOpenedFormMode('PO');
    if (req.kind === 'CONTRACTOR' && req.contractor) {
      setDirectIsCreatingNew(true);
      setDirectPrefillContractor(req.contractor);
      setDirectPrefillProposal(null);
      setDirectSelectedPoId(null);
    } else if (req.kind === 'PROPOSAL' && req.proposal) {
      setDirectIsCreatingNew(true);
      setDirectPrefillProposal(req.proposal);
      setDirectPrefillContractor(null);
      setDirectSelectedPoId(null);
    } else if (req.kind === 'PR_PO' && req.po) {
      setDirectIsCreatingNew(false);
      setDirectPrefillContractor(null);
      setDirectPrefillProposal(null);
      setDirectSelectedPoId(req.po.id);
    }
    setDismissedRequestPopupIds((prev) => (prev.includes(req.key) ? prev : [...prev, req.key]));
  };

  const handleCloseOpenedForm = () => {
    setOpenedFormMode('NONE');
    setDirectIsCreatingNew(false);
    setDirectPrefillContractor(null);
    setDirectPrefillProposal(null);
  };

  // Visual theme helper for PO / Contract / ĐNTT cards
  const getPoExecutionProgress = (targetPo: PurchaseOrder, paidPct: number): number => {
    if (isPoSettledOrCancelled(targetPo, paymentRequests) || paidPct >= 100) return 100;
    if (paidPct > 0) return Math.min(95, Math.max(40, paidPct));
    if (targetPo.directorApproval) return 55;
    if (isPoSubmittedForApproval(targetPo)) return 30;
    return 15;
  };

  // ── VISUAL DRAG & DROP PO MERGE STATE (SYNCED VIA SUPABASE mergedGroupId ON PurchaseOrder) ──
  const canDragMergePo =
    currentUser.role === 'PURCHASING' ||
    currentUser.role === 'ACCOUNTANT' ||
    currentUser.role === 'SUPER_ADMIN';

  const dbDerivedMergeGroups = useMemo(
    () => derivePoMergeGroupsFromPurchaseOrders(project.purchaseOrders),
    [project.purchaseOrders]
  );

  const [optimisticMergeGroups, setOptimisticMergeGroups] = useState<PoVisualMergeGroup[] | null>(
    () => {
      const cached = getOptimisticPoMergeCache()[project.id];
      return cached ?? null;
    }
  );

  // Khi dữ liệu `project.purchaseOrders` từ Supabase / Realtime cập nhật, đồng bộ trực tiếp theo DB
  const prevPoSignatureRef = useRef<string>('');
  useEffect(() => {
    const sig = (project.purchaseOrders ?? [])
      .map((p) => `${p.id}:${(p as PurchaseOrderWithMerge).mergedGroupId ?? ''}`)
      .join('|');
    if (prevPoSignatureRef.current && prevPoSignatureRef.current !== sig) {
      delete getOptimisticPoMergeCache()[project.id];
      setOptimisticMergeGroups(null);
    }
    prevPoSignatureRef.current = sig;
  }, [project.id, project.purchaseOrders]);

  useEffect(() => {
    const cached = getOptimisticPoMergeCache()[project.id];
    setOptimisticMergeGroups(cached ?? null);
    const handleSync = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{ projectId?: string; groups?: PoVisualMergeGroup[] }>
      ).detail;
      if (detail?.projectId === project.id && Array.isArray(detail.groups)) {
        setOptimisticMergeGroups(detail.groups);
      }
    };
    window.addEventListener(PO_VISUAL_MERGE_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener(PO_VISUAL_MERGE_SYNC_EVENT, handleSync);
    };
  }, [project.id]);

  const visualMergeGroups = optimisticMergeGroups ?? dbDerivedMergeGroups;

  const [draggingMergeCard, setDraggingMergeCard] = useState<{
    cardKey: string;
    normalizedVendor: string;
    poIds: string[];
    partnerLabel: string;
  } | null>(null);
  const [dragOverMergeCardKey, setDragOverMergeCardKey] = useState<string | null>(null);
  const [touchDragGhost, setTouchDragGhost] = useState<{
    x: number;
    y: number;
    partnerLabel: string;
  } | null>(null);
  const suppressCardClickUntilRef = useRef<number>(0);

  const persistMergeGroups = (nextGroups: PoVisualMergeGroup[]) => {
    const cleaned = nextGroups.filter((g) => g.memberPoIds.length >= 2);
    const groupIdByPoId = new Map<string, string>();
    for (const grp of cleaned) {
      for (const poId of grp.memberPoIds) {
        groupIdByPoId.set(poId, grp.id);
      }
    }

    const nowIso = new Date().toISOString();
    const updatedPurchaseOrders: PurchaseOrder[] = (project.purchaseOrders ?? []).map((po) => {
      const nextGroupId = groupIdByPoId.get(po.id);
      const currentGroupId = (po as PurchaseOrderWithMerge).mergedGroupId ?? undefined;
      if (currentGroupId === nextGroupId) {
        return po;
      }
      const nextPo: PurchaseOrderWithMerge = {
        ...po,
        mergedGroupId: nextGroupId,
        updatedAt: nowIso,
      };
      if (!nextGroupId) {
        delete nextPo.mergedGroupId;
      }
      return nextPo;
    });

    getOptimisticPoMergeCache()[project.id] = cleaned;
    setOptimisticMergeGroups(cleaned);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(PO_VISUAL_MERGE_SYNC_EVENT, {
          detail: { projectId: project.id, groups: cleaned },
        })
      );
    }

    void syncProjectToSupabase({
      ...project,
      purchaseOrders: updatedPurchaseOrders,
    }).then((res) => {
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể đồng bộ nhóm gộp PO lên cơ sở dữ liệu.',
        });
      }
    });
  };

  const handleMergePoSets = (
    sourcePoIds: string[],
    targetPoIds: string[],
    normalizedVendor: string
  ) => {
    if (!canDragMergePo || !normalizedVendor) return;
    const activeById = new Map(activeNonCancelledPos.map((p) => [p.id, p]));
    const combinedUniqueIds = Array.from(
      new Set([...sourcePoIds, ...targetPoIds])
    ).filter((id) => activeById.has(id));
    if (combinedUniqueIds.length < 2) return;

    const combinedSet = new Set(combinedUniqueIds);
    const remainingGroups = visualMergeGroups
      .map((g) => ({
        ...g,
        memberPoIds: g.memberPoIds.filter((id) => !combinedSet.has(id) && activeById.has(id)),
      }))
      .filter((g) => g.memberPoIds.length >= 2);

    const sortedCombinedIds = combinedUniqueIds.sort((idA, idB) =>
      comparePoChronologicalForMerge(activeById.get(idA)!, activeById.get(idB)!)
    );

    const nextGroup: PoVisualMergeGroup = {
      id: `po-merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      normalizedVendor,
      memberPoIds: sortedCombinedIds,
      updatedAt: new Date().toISOString(),
    };

    persistMergeGroups([...remainingGroups, nextGroup]);
  };

  const handleSplitPoFromGroup = (groupId: string, poIdToDetach?: string) => {
    if (!canDragMergePo) return;
    const nextGroups = visualMergeGroups
      .map((g) => {
        if (g.id !== groupId) return g;
        if (!poIdToDetach) {
          return { ...g, memberPoIds: [] };
        }
        const remaining = g.memberPoIds.filter((id) => id !== poIdToDetach);
        return {
          ...g,
          memberPoIds: remaining.length >= 2 ? remaining : [],
          updatedAt: new Date().toISOString(),
        };
      })
      .filter((g) => g.memberPoIds.length >= 2);
    persistMergeGroups(nextGroups);
  };

  // Build sorted PO display cards: auto-cluster same-vendor cards adjacent + assign synced glow palettes
  const { poGridDisplayCards, vendorGlowPaletteByKey } = useMemo(() => {
    const activeById = new Map(activeNonCancelledPos.map((p) => [p.id, p]));
    const consumedPoIds = new Set<string>();

    type PoGridCardItem =
      | {
          kind: 'MERGED_GROUP';
          cardKey: string;
          groupId: string;
          normalizedVendor: string;
          pos: PurchaseOrder[];
        }
      | {
          kind: 'SINGLE_PO';
          cardKey: string;
          normalizedVendor: string;
          po: PurchaseOrder;
        };

    const rawItems: PoGridCardItem[] = [];

    for (const grp of visualMergeGroups) {
      const validMembers = grp.memberPoIds
        .map((id) => activeById.get(id))
        .filter((p): p is PurchaseOrder => p !== undefined && !consumedPoIds.has(p.id))
        .sort(comparePoChronologicalForMerge);

      if (validMembers.length >= 2) {
        validMembers.forEach((p) => consumedPoIds.add(p.id));
        const normalizedVendor =
          normalizeVendorKeyForVisualMerge(validMembers[0].partnerName) ||
          grp.normalizedVendor;
        rawItems.push({
          kind: 'MERGED_GROUP',
          cardKey: `group:${grp.id}`,
          groupId: grp.id,
          normalizedVendor,
          pos: validMembers,
        });
      }
    }

    for (const po of activeNonCancelledPos) {
      if (consumedPoIds.has(po.id)) continue;
      rawItems.push({
        kind: 'SINGLE_PO',
        cardKey: `po:${po.id}`,
        normalizedVendor: normalizeVendorKeyForVisualMerge(po.partnerName),
        po,
      });
    }

    // Group items by normalizedVendor so cards of the same vendor ALWAYS stand side-by-side
    const clusterOrder: string[] = [];
    const clusterMap = new Map<string, PoGridCardItem[]>();
    for (const item of rawItems) {
      const clusterKey = item.normalizedVendor || item.cardKey;
      if (!clusterMap.has(clusterKey)) {
        clusterMap.set(clusterKey, []);
        clusterOrder.push(clusterKey);
      }
      clusterMap.get(clusterKey)!.push(item);
    }

    const itemHasAlert = (item: PoGridCardItem): boolean =>
      item.kind === 'MERGED_GROUP'
        ? item.pos.some((p) => getPoCardAlertLabel(p) !== null)
        : getPoCardAlertLabel(item.po) !== null;

    // Sort within each cluster: alert items first, then chronologically
    for (const list of clusterMap.values()) {
      list.sort((a, b) => {
        const aAlert = itemHasAlert(a) ? 0 : 1;
        const bAlert = itemHasAlert(b) ? 0 : 1;
        if (aAlert !== bAlert) return aAlert - bAlert;
        const poA = a.kind === 'MERGED_GROUP' ? a.pos[0] : a.po;
        const poB = b.kind === 'MERGED_GROUP' ? b.pos[0] : b.po;
        return comparePoChronologicalForMerge(poA, poB);
      });
    }

    // Float alert clusters to the VERY TOP while preserving same-vendor adjacency for Drag & Drop Merge
    const mergeableClusters: string[] = [];
    for (const k of clusterOrder) {
      const items = clusterMap.get(k)!;
      if (items.length >= 2 && items[0].normalizedVendor) {
        mergeableClusters.push(k);
      }
    }

    const glowMap = new Map<string, MergeGlowPalette>();
    mergeableClusters.forEach((vendorKey, idx) => {
      glowMap.set(
        vendorKey,
        SAME_VENDOR_GLOW_PALETTES[idx % SAME_VENDOR_GLOW_PALETTES.length]
      );
    });

    const sortedClusterKeys = [...clusterOrder].sort((ka, kb) => {
      const itemsA = clusterMap.get(ka)!;
      const itemsB = clusterMap.get(kb)!;
      const aHasAlert = itemsA.some(itemHasAlert) ? 0 : 1;
      const bHasAlert = itemsB.some(itemHasAlert) ? 0 : 1;
      if (aHasAlert !== bHasAlert) return aHasAlert - bHasAlert;
      const aMergeable = itemsA.length >= 2 && itemsA[0].normalizedVendor ? 0 : 1;
      const bMergeable = itemsB.length >= 2 && itemsB[0].normalizedVendor ? 0 : 1;
      if (aMergeable !== bMergeable) return aMergeable - bMergeable;
      return 0;
    });

    const orderedCards: PoGridCardItem[] = [];
    for (const k of sortedClusterKeys) {
      orderedCards.push(...clusterMap.get(k)!);
    }

    return {
      poGridDisplayCards: orderedCards,
      vendorGlowPaletteByKey: glowMap,
    };
  }, [activeNonCancelledPos, visualMergeGroups, paymentRequests, rolePoAlerts.poAlertIds, currentUser.role]);

  const visiblePoGridDisplayCards = useMemo(() => {
    if (!onlyPendingCards) return poGridDisplayCards;
    return poGridDisplayCards.filter((cardItem) =>
      cardItem.kind === 'MERGED_GROUP'
        ? cardItem.pos.some((p) => getPoCardAlertLabel(p) !== null)
        : getPoCardAlertLabel(cardItem.po) !== null
    );
  }, [poGridDisplayCards, onlyPendingCards, paymentRequests, rolePoAlerts.poAlertIds, currentUser.role]);

  // Group visible PO cards into render blocks: any vendor with >= 2 unmerged cards gets wrapped inside ONE shared glowing dashed perimeter box
  const visiblePoRenderBlocks = useMemo(() => {
    type CardItem = (typeof visiblePoGridDisplayCards)[number];
    const blocks: Array<
      | { kind: 'SAME_VENDOR_GROUP'; vendorKey: string; items: CardItem[] }
      | { kind: 'SINGLE_CARD'; item: CardItem }
    > = [];
    const seenVendor = new Set<string>();
    const vendorItemsMap = new Map<string, CardItem[]>();

    for (const item of visiblePoGridDisplayCards) {
      if (item.normalizedVendor) {
        const list = vendorItemsMap.get(item.normalizedVendor) ?? [];
        list.push(item);
        vendorItemsMap.set(item.normalizedVendor, list);
      }
    }

    for (const item of visiblePoGridDisplayCards) {
      const vKey = item.normalizedVendor;
      if (vKey && (vendorItemsMap.get(vKey)?.length ?? 0) >= 2) {
        if (seenVendor.has(vKey)) continue;
        seenVendor.add(vKey);
        blocks.push({
          kind: 'SAME_VENDOR_GROUP',
          vendorKey: vKey,
          items: vendorItemsMap.get(vKey)!,
        });
      } else {
        blocks.push({ kind: 'SINGLE_CARD', item });
      }
    }
    return blocks;
  }, [visiblePoGridDisplayCards]);

  // Mobile Long-Press Touch Drag-and-Drop listener (works directly on cards inside same-vendor glowing groups)
  const touchLongPressTimerRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const draggingMergeCardRef = useRef(draggingMergeCard);
  draggingMergeCardRef.current = draggingMergeCard;
  const dragOverMergeCardKeyRef = useRef(dragOverMergeCardKey);
  dragOverMergeCardKeyRef.current = dragOverMergeCardKey;
  const poGridDisplayCardsRef = useRef(poGridDisplayCards);
  poGridDisplayCardsRef.current = poGridDisplayCards;
  const handleMergePoSetsRef = useRef(handleMergePoSets);
  handleMergePoSetsRef.current = handleMergePoSets;

  useEffect(() => {
    if (!touchDragGhost) return;

    const handleTouchMove = (evt: TouchEvent) => {
      const activeDrag = draggingMergeCardRef.current;
      if (!activeDrag || evt.touches.length === 0) return;
      evt.preventDefault();
      const touch = evt.touches[0];
      setTouchDragGhost({
        x: touch.clientX,
        y: touch.clientY,
        partnerLabel: activeDrag.partnerLabel,
      });

      const els = document.elementsFromPoint(touch.clientX, touch.clientY);
      let matchedTargetKey: string | null = null;
      for (const el of els) {
        const cardEl = (el as HTMLElement).closest?.('[data-merge-card-key]') as HTMLElement | null;
        if (!cardEl) continue;
        const targetKey = cardEl.getAttribute('data-merge-card-key');
        const targetVendor = cardEl.getAttribute('data-merge-vendor');
        if (
          targetKey &&
          targetKey !== activeDrag.cardKey &&
          targetVendor &&
          targetVendor === activeDrag.normalizedVendor
        ) {
          matchedTargetKey = targetKey;
          break;
        }
      }
      setDragOverMergeCardKey(matchedTargetKey);
    };

    const handleTouchEnd = () => {
      const activeDrag = draggingMergeCardRef.current;
      const targetKey = dragOverMergeCardKeyRef.current;
      if (activeDrag && targetKey) {
        const targetCard = poGridDisplayCardsRef.current.find(
          (c) => c.cardKey === targetKey
        );
        if (targetCard && targetCard.normalizedVendor === activeDrag.normalizedVendor) {
          const targetPoIds =
            targetCard.kind === 'MERGED_GROUP'
              ? targetCard.pos.map((p) => p.id)
              : [targetCard.po.id];
          handleMergePoSetsRef.current(
            activeDrag.poIds,
            targetPoIds,
            activeDrag.normalizedVendor
          );
          suppressCardClickUntilRef.current = Date.now() + 350;
        }
      }
      setDraggingMergeCard(null);
      setDragOverMergeCardKey(null);
      setTouchDragGhost(null);
    };

    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchEnd);
    return () => {
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [touchDragGhost !== null]);

  const scheduleTouchMergeDrag = (
    evt: React.TouchEvent,
    payload: {
      cardKey: string;
      normalizedVendor: string;
      poIds: string[];
      partnerLabel: string;
    }
  ) => {
    if (!canDragMergePo || evt.touches.length === 0) return;
    const touch = evt.touches[0];
    const startX = touch.clientX;
    const startY = touch.clientY;
    touchStartPosRef.current = { x: startX, y: startY };
    if (touchLongPressTimerRef.current !== null) {
      window.clearTimeout(touchLongPressTimerRef.current);
    }
    touchLongPressTimerRef.current = window.setTimeout(() => {
      touchLongPressTimerRef.current = null;
      setDraggingMergeCard(payload);
      setTouchDragGhost({
        x: startX,
        y: startY,
        partnerLabel: payload.partnerLabel,
      });
      suppressCardClickUntilRef.current = Date.now() + 600;
    }, 260);
  };

  const cancelScheduledTouchMergeDrag = (evt?: React.TouchEvent) => {
    if (evt && evt.touches.length > 0 && touchStartPosRef.current) {
      const dx = Math.abs(evt.touches[0].clientX - touchStartPosRef.current.x);
      const dy = Math.abs(evt.touches[0].clientY - touchStartPosRef.current.y);
      if (dx < 8 && dy < 8) return;
    }
    if (touchLongPressTimerRef.current !== null) {
      window.clearTimeout(touchLongPressTimerRef.current);
      touchLongPressTimerRef.current = null;
    }
  };

  // =========================================================================
  // GIAO DIỆN BẢNG DỮ LIỆU PHẲNG CHUẨN EXCEL CHO TÀI KHOẢN PURCHASING
  // (Airtable / Procore Style — 3 KPI ngân sách sạch, 3 nút lọc 1 chạm, 6 cột,
  //  gộp nhóm nhà cung cấp, kéo thả hồ sơ tại dòng, 1 nút việc tiếp theo duy nhất)
  // =========================================================================
  const isPurchasingFlatView = currentUser.role === 'PURCHASING';
  const [purchasingFilterMode, setPurchasingFilterMode] = useState<
    'MY_TASKS' | 'ALL' | 'DUE_OR_MISSING_DOCS'
  >('MY_TASKS');
  const [purchasingSearchQuery, setPurchasingSearchQuery] = useState('');
  const [expandedVendorGroupKeys, setExpandedVendorGroupKeys] = useState<Record<string, boolean>>({});
  const [dragOverDocRowPoId, setDragOverDocRowPoId] = useState<string | null>(null);
  const [inlineUploadingPoId, setInlineUploadingPoId] = useState<string | null>(null);

  // Modal Chốt Quyết toán (PLHĐ / PO Phát sinh / Thanh lý)
  const [settlementModalPoId, setSettlementModalPoId] = useState<string | null>(null);
  const [settlementAddendumScope, setSettlementAddendumScope] = useState('');
  const [settlementAddendumPreTax, setSettlementAddendumPreTax] = useState<number>(0);
  const [settlementAddendumVat, setSettlementAddendumVat] = useState<number>(8);
  const [settlementAddendumNote, setSettlementAddendumNote] = useState('');
  const [isSavingSettlementAddendum, setIsSavingSettlementAddendum] = useState(false);

  // Modal Gợi ý đơn giá cũ từ các dự án trước
  const [showHistoryPricesModal, setShowHistoryPricesModal] = useState(false);
  const [historyPriceQuery, setHistoryPriceQuery] = useState('');

  // Modal Scan CCCD tự tra MST cá nhân
  const [showCccdLookupModal, setShowCccdLookupModal] = useState(false);
  const [cccdTargetPoId, setCccdTargetPoId] = useState<string | null>(null);
  const [cccdNumberInput, setCccdNumberInput] = useState('');
  const [cccdFullName, setCccdFullName] = useState('');
  const [cccdDob, setCccdDob] = useState('');
  const [cccdAddress, setCccdAddress] = useState('');
  const [cccdTaxCode, setCccdTaxCode] = useState('');
  const [cccdScanStatus, setCccdScanStatus] = useState<string | null>(null);
  const [isScanningCccd, setIsScanningCccd] = useState(false);
  const [isLookingUpMst, setIsLookingUpMst] = useState(false);

  // 3 chỉ số ngân sách mua hàng sạch cho PURCHASING (tính chuẩn bằng calculateLockedPoTaxBreakdown)
  const purchasingFlatBudgetKpis = useMemo(() => {
    const approvedMaterialAndSub =
      (project.estimatedSubcontractorCost || 0) + (project.estimatedMaterialCost || 0);
    const approvedBudget =
      approvedMaterialAndSub > 0
        ? approvedMaterialAndSub
        : Math.max(0, calculateProjectFinancials(project).initialBudget || 0);

    let committedPoTotal = 0;
    let committedPoNet = 0;
    for (const po of activeNonCancelledPos) {
      const locked = resolvePoLockedTaxBreakdown(po);
      const addendumsGross = (po.inlineAddendums ?? [])
        .filter((a) => a.status !== 'CANCELLED')
        .reduce((s, a) => s + (Number(a.totalAmount) || 0), 0);
      const addendumsNet = (po.inlineAddendums ?? [])
        .filter((a) => a.status !== 'CANCELLED')
        .reduce((s, a) => s + (Number(a.preTaxAmount) || 0), 0);
      committedPoTotal += locked.grandTotal + addendumsGross;
      committedPoNet += locked.netAmount + addendumsNet;
    }

    return {
      approvedBudget,
      committedPoTotal,
      committedPoNet,
      remainingBudget: approvedBudget - committedPoTotal,
    };
  }, [project, activeNonCancelledPos]);

  // Mở nhanh trình soạn Biên bản Thanh lý (tự động cộng gộp PO Gốc + Tất cả PO Phát sinh)
  const openLiquidationEditorForPo = (targetPo: PurchaseOrder) => {
    const pkg = computePackageAggregatedFinancials(targetPo);
    const anchorPo = pkg.rootPo;
    const paidAmt = pkg.totalPaid;
    const contractTotalAmt = pkg.rootAmount;
    const settlementAmt = pkg.combinedTotal;
    const packageBreakdownLines = pkg.itemLines.map(
      (l) => `  • [${l.badge}] ${l.code} — ${l.scope}: ${formatVND(l.totalAmount)}`
    );
    const existingEntry = contractDocVault[anchorPo.id] ?? contractDocVault[targetPo.id];
    const liqNo =
      existingEntry?.liquidationNo ||
      anchorPo.hdgktgData?.liquidationNo ||
      `TLHĐ-${anchorPo.contractNumber || anchorPo.poNumber}`;
    const liqDate =
      existingEntry?.liquidationDate ||
      anchorPo.hdgktgData?.liquidationDate ||
      new Date().toISOString().slice(0, 10);
    const liqLoc =
      existingEntry?.liquidationLocation ||
      anchorPo.hdgktgData?.liquidationLocation ||
      project.location ||
      'TP. Hồ Chí Minh';
    const liqCompDate =
      existingEntry?.liquidationCompletionDate ||
      anchorPo.hdgktgData?.liquidationCompletionDate ||
      new Date().toISOString().slice(0, 10);
    const liqDed =
      existingEntry?.liquidationDeductionAmount ??
      anchorPo.hdgktgData?.liquidationDeductionAmount ??
      0;
    const liqDedNote =
      existingEntry?.liquidationDeductionNote ||
      anchorPo.hdgktgData?.liquidationDeductionNote ||
      '';
    const bodyText =
      existingEntry?.liquidationText ||
      buildDefaultLiquidationText({
        targetPo: anchorPo,
        liquidationNo: liqNo,
        liquidationDate: liqDate,
        liquidationLocation: liqLoc,
        liquidationCompletionDate: liqCompDate,
        contractTotalAmount: contractTotalAmt,
        settlementAmount: settlementAmt,
        paidAmount: paidAmt,
        deductionAmount: liqDed,
        deductionNote: liqDedNote,
        packageBreakdownLines,
      });
    setLiquidationDraft({
      poId: anchorPo.id,
      liquidationNo: liqNo,
      liquidationDate: liqDate,
      liquidationLocation: liqLoc,
      liquidationCompletionDate: liqCompDate,
      contractTotalAmount: contractTotalAmt,
      settlementAmount: settlementAmt,
      paidAmount: paidAmt,
      deductionAmount: liqDed,
      deductionNote: liqDedNote,
      bodyText,
    });
    setShowLiquidationModal(true);
  };

  // Kéo thả / tải trực tiếp chứng từ (HĐ, PLHĐ, Nghiệm thu, Thanh lý) ngay trên dòng bảng
  const handleInlineRowDocUpload = async (
    targetPo: PurchaseOrder,
    files: File[],
    category: ContractDocCategory,
    filePrefix?: string
  ) => {
    if (!files || files.length === 0) return;
    const catMeta =
      CONTRACT_DOC_CATEGORIES.find((c) => c.id === category) ?? CONTRACT_DOC_CATEGORIES[0];
    setInlineUploadingPoId(targetPo.id);
    try {
      const newItems: ContractDocVaultItem[] = [];
      const uploadErrors: string[] = [];
      for (const file of files) {
        const res = await uploadFileToNikkohStorage(file, catMeta.folder, project.id);
        if (res.ok && res.publicUrl) {
          const baseName = res.fileName || file.name;
          const labeledName =
            filePrefix && !baseName.toUpperCase().includes(filePrefix.toUpperCase())
              ? `${filePrefix} ${baseName}`
              : baseName;
          newItems.push({
            id: `cdoc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            category,
            fileName: labeledName,
            fileUrl: res.publicUrl,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            uploadedAt: new Date().toISOString(),
            uploadedByName: currentUser.name,
          });
        } else {
          uploadErrors.push(`${file.name}: ${res.error || 'Lỗi tải lên'}`);
        }
      }
      if (newItems.length > 0) {
        const prevEntry = contractDocVault[targetPo.id] ?? { files: [] };
        const saveRes = await persistContractDocVault({
          ...contractDocVault,
          [targetPo.id]: {
            ...prevEntry,
            files: [...newItems, ...(prevEntry.files ?? [])],
          },
        });
        if (!saveRes.ok && saveRes.error) {
          uploadErrors.push(saveRes.error);
        } else {
          setFeedback({
            type: 'ok',
            text: `Đã đính kèm ${newItems.length} tệp vào "${catMeta.shortLabel}" của ${targetPo.poNumber}.`,
          });
        }
      }
      if (uploadErrors.length > 0) {
        setFeedback({ type: 'err', text: uploadErrors.join(' · ') });
      }
    } finally {
      setInlineUploadingPoId(null);
    }
  };

  const inferDocCategoryFromFileName = (
    fileName: string,
    targetPo: PurchaseOrder
  ): { category: ContractDocCategory; prefix?: string } => {
    const lower = fileName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (lower.includes('thanh ly') || lower.includes('thanh_ly') || lower.includes('tlhd')) {
      return { category: 'LIQUIDATION_OTHER' };
    }
    if (lower.includes('nghiem thu') || lower.includes('nghiem_thu') || lower.includes('bbnt')) {
      return { category: 'ACCEPTANCE' };
    }
    if (lower.includes('phu luc') || lower.includes('phu_luc') || lower.includes('plhd')) {
      return { category: 'SIGNED_CONTRACT', prefix: '[PLHĐ]' };
    }
    const debt = getPoContractDocDebtInfo(targetPo);
    if (!debt.hasSignedContract) return { category: 'SIGNED_CONTRACT' };
    if (!debt.hasAcceptance) return { category: 'ACCEPTANCE' };
    if (debt.inFinalStage && !debt.hasLiquidation) return { category: 'LIQUIDATION_OTHER' };
    return { category: 'SIGNED_CONTRACT' };
  };

  // Gợi ý đơn giá cũ từ tất cả các dự án trước
  const historicalUnitPrices = useMemo(() => {
    const items: Array<{
      id: string;
      projectCode: string;
      projectName: string;
      isCurrentProject: boolean;
      partnerName: string;
      itemName: string;
      unit: string;
      unitPrice: number;
      poDate: string;
      poNumber: string;
    }> = [];
    const projectsPool = allProjects && allProjects.length > 0 ? allProjects : [project];
    for (const proj of projectsPool) {
      const isCur = proj.id === project.id;
      for (const po of proj.purchaseOrders ?? []) {
        if (po.status === 'CANCELLED') continue;
        let addedDetail = false;
        if (Array.isArray(po.quotationItems) && po.quotationItems.length > 0) {
          for (const qItem of po.quotationItems) {
            if (!qItem.name || !(Number(qItem.unitPrice) > 0)) continue;
            addedDetail = true;
            items.push({
              id: `${proj.id}-${po.id}-q-${qItem.id}`,
              projectCode: proj.code,
              projectName: proj.name,
              isCurrentProject: isCur,
              partnerName: po.partnerName,
              itemName: qItem.name,
              unit: qItem.unit || 'Cái',
              unitPrice: Number(qItem.unitPrice) || 0,
              poDate: po.poDate || '',
              poNumber: po.poNumber,
            });
          }
        }
        if (Array.isArray(po.laborWorkItems) && po.laborWorkItems.length > 0) {
          for (const lItem of po.laborWorkItems) {
            const unitRate = Number(lItem.unitPriceGross || lItem.netAmount) || 0;
            if (!lItem.name || !(unitRate > 0)) continue;
            addedDetail = true;
            items.push({
              id: `${proj.id}-${po.id}-l-${lItem.id}`,
              projectCode: proj.code,
              projectName: proj.name,
              isCurrentProject: isCur,
              partnerName: po.partnerName,
              itemName: lItem.name,
              unit: lItem.unit || 'm2',
              unitPrice: unitRate,
              poDate: po.poDate || '',
              poNumber: po.poNumber,
            });
          }
        }
        if (!addedDetail && po.workScope && (po.preTaxAmount || 0) > 0) {
          items.push({
            id: `${proj.id}-${po.id}-scope`,
            projectCode: proj.code,
            projectName: proj.name,
            isCurrentProject: isCur,
            partnerName: po.partnerName,
            itemName: po.workScope,
            unit: 'Gói',
            unitPrice: Number(po.preTaxAmount) || 0,
            poDate: po.poDate || '',
            poNumber: po.poNumber,
          });
        }
      }
    }
    return items.sort((a, b) => {
      if (a.isCurrentProject !== b.isCurrentProject) return a.isCurrentProject ? 1 : -1;
      return (b.poDate || '').localeCompare(a.poDate || '');
    });
  }, [allProjects, project]);

  const filteredHistoricalPrices = useMemo(() => {
    const q = historyPriceQuery
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!q) return historicalUnitPrices.slice(0, 80);
    return historicalUnitPrices
      .filter((row) => {
        const hay = `${row.projectCode} ${row.projectName} ${row.partnerName} ${row.itemName} ${row.poNumber}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 80);
  }, [historicalUnitPrices, historyPriceQuery]);

  // Scan CCCD ảnh -> bóc tách số CCCD 12 số & tự tra MST cá nhân
  const handleLookupPersonalMst = async (rawCccd: string) => {
    const digits = rawCccd.replace(/\D/g, '');
    if (digits.length < 9) {
      setCccdScanStatus('Vui lòng nhập hoặc quét đủ số CCCD (12 số) hoặc CMND (9 số).');
      return;
    }
    setIsLookingUpMst(true);
    setCccdScanStatus(`Đang tra cứu MST cá nhân cho số CCCD ${digits}...`);
    try {
      const resp = await fetch(`https://api.vietqr.io/v2/business/${encodeURIComponent(digits)}`);
      if (resp.ok) {
        const json = (await resp.json()) as {
          code?: string;
          data?: { id?: string; name?: string; address?: string };
        };
        if (json?.code === '00' && json.data?.id) {
          setCccdTaxCode(json.data.id);
          if (json.data.name && !cccdFullName) setCccdFullName(json.data.name);
          if (json.data.address && !cccdAddress) setCccdAddress(json.data.address);
          setCccdScanStatus(`Đã tự động tra ra MST: ${json.data.id} (${json.data.name || 'Cá nhân'}).`);
          return;
        }
      }
      setCccdScanStatus(
        'Chưa thấy dữ liệu tự động từ cổng VietQR — bạn có thể bấm "Mở cổng tra MST cá nhân" để đối chiếu và dán nhanh MST.'
      );
    } catch {
      setCccdScanStatus(
        'Không thể gọi trực tiếp cổng tra cứu từ trình duyệt — bấm "Mở cổng tra MST cá nhân" để kiểm tra nhanh.'
      );
    } finally {
      setIsLookingUpMst(false);
    }
  };

  const handleScanCccdFile = async (file: File) => {
    setIsScanningCccd(true);
    setCccdScanStatus(`Đang đọc ảnh CCCD "${file.name}" bằng AI Vision...`);
    try {
      const parsed = await extractCccdFromImages({ frontFile: file });
      const detectedCccd = (parsed.data?.idNumber || '').replace(/\D/g, '');
      if (detectedCccd) setCccdNumberInput(detectedCccd);
      if (parsed.data?.fullName) setCccdFullName(parsed.data.fullName);
      if (parsed.data?.dateOfBirth) setCccdDob(parsed.data.dateOfBirth);
      if (parsed.data?.permanentAddress) setCccdAddress(parsed.data.permanentAddress);
      if (detectedCccd) {
        setCccdScanStatus(`Đã đọc số CCCD ${detectedCccd}. Đang tự động tra MST cá nhân...`);
        await handleLookupPersonalMst(detectedCccd);
      } else {
        setCccdScanStatus(
          parsed.error ||
            'Đã quét ảnh nhưng chưa thấy đủ 12 số CCCD rõ nét — vui lòng nhập 12 số CCCD bên dưới để tra MST.'
        );
      }
    } catch (err) {
      setCccdScanStatus(
        err instanceof Error ? `Lỗi quét CCCD: ${err.message}` : 'Không thể quét ảnh CCCD.'
      );
    } finally {
      setIsScanningCccd(false);
    }
  };

  // Xây dựng danh sách phẳng theo từng nhóm nhà cung cấp / yêu cầu lập PO cho PURCHASING
  type PurchasingNextActionKind =
    | 'CREATE_PO'
    | 'FIX_RETURNED'
    | 'CREATE_DNTT'
    | 'SUPPLEMENT_DOCS'
    | 'FINAL_SETTLEMENT'
    | 'NONE';

  interface PurchasingSinglePoEval {
    po: PurchaseOrder;
    lockedTax: ReturnType<typeof resolvePoLockedTaxBreakdown>;
    addendumNet: number;
    addendumGross: number;
    totalNet: number;
    totalGross: number;
    paidAmount: number;
    remainingAmount: number;
    deliveryDate: string;
    deliveryStatus: 'OVERDUE' | 'SOON' | 'ON_TRACK' | 'DONE' | 'NONE';
    daysToDelivery: number | null;
    debtInfo: ReturnType<typeof getPoContractDocDebtInfo>;
    contractFiles: ContractDocVaultItem[];
    addendumFiles: ContractDocVaultItem[];
    acceptanceFiles: ContractDocVaultItem[];
    liquidationFiles: ContractDocVaultItem[];
    missingDocsCount: number;
    returnNote: string | null;
    nextActionKind: PurchasingNextActionKind;
    nextActionLabel: string;
    nextActionSubtext?: string;
    nextActionBtnClass: string;
    waitingLabel: string;
    onTriggerNextAction: () => void;
  }

  interface PurchasingFlatRow {
    rowKey: string;
    rowType: 'INCOMING_REQUEST' | 'VENDOR_GROUP';
    incomingReq?: (typeof incomingPoRequests)[number];
    vendorName: string;
    partnerTypeLabel: string;
    rootPo?: PurchaseOrder;
    memberEvals: PurchasingSinglePoEval[];
    poCodeSummary: string;
    scopeSummary: string;
    deliveryDate: string;
    deliveryStatus: 'OVERDUE' | 'SOON' | 'ON_TRACK' | 'DONE' | 'NONE';
    daysToDelivery: number | null;
    totalNet: number;
    totalGross: number;
    hasAddendumValue: boolean;
    paidAmount: number;
    remainingAmount: number;
    missingDocsCount: number;
    hasMyTask: boolean;
    isDueOrMissingDocs: boolean;
    nextActionKind: PurchasingNextActionKind;
    nextActionLabel: string;
    nextActionSubtext?: string;
    nextActionBtnClass: string;
    waitingLabel: string;
    onTriggerNextAction: () => void;
  }

  const todayMidnightMs = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }, []);

  const evaluatePoForPurchasingRow = (po: PurchaseOrder): PurchasingSinglePoEval => {
    const lockedTax = resolvePoLockedTaxBreakdown(po);
    const activeInlineAddendums = (po.inlineAddendums ?? []).filter(
      (a) => a.status !== 'CANCELLED'
    );
    const addendumNet = activeInlineAddendums.reduce(
      (sum, a) => sum + (Number(a.preTaxAmount) || 0),
      0
    );
    const addendumGross = activeInlineAddendums.reduce(
      (sum, a) => sum + (Number(a.totalAmount) || 0),
      0
    );
    const totalNet = lockedTax.netAmount + addendumNet;
    const totalGross = lockedTax.grandTotal + addendumGross;
    const paidAmount = getPoPaidAmountForLiquidation(po);
    const remainingAmount = Math.max(0, totalGross - paidAmount);
    const isSettled = isPoSettledOrCancelled(po, paymentRequests) || (totalGross > 0 && remainingAmount <= 0);

    // Lịch giao hàng & cảnh báo <= 2 ngày hoặc trễ hạn
    const deliveryDate = (po.endDate || '').trim();
    let daysToDelivery: number | null = null;
    let deliveryStatus: 'OVERDUE' | 'SOON' | 'ON_TRACK' | 'DONE' | 'NONE' = 'NONE';
    if (deliveryDate) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(deliveryDate);
      const parsedMs = m
        ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
        : Date.parse(deliveryDate);
      if (!Number.isNaN(parsedMs)) {
        daysToDelivery = Math.round((parsedMs - todayMidnightMs) / 86400000);
        if (isSettled) {
          deliveryStatus = 'DONE';
        } else if (daysToDelivery < 0) {
          deliveryStatus = 'OVERDUE';
        } else if (daysToDelivery <= 2) {
          deliveryStatus = 'SOON';
        } else {
          deliveryStatus = 'ON_TRACK';
        }
      }
    }

    // Hồ sơ đính kèm (HĐ, PLHĐ, Nghiệm thu, Thanh lý)
    const debtInfo = getPoContractDocDebtInfo(po);
    const allVaultFiles = debtInfo.files;
    const addendumFiles = allVaultFiles.filter(
      (f) =>
        f.category === 'SIGNED_CONTRACT' &&
        /\[plhd\]|\[plhđ\]|phu.?luc|plhd|plhđ/i.test(f.fileName)
    );
    const contractFiles = allVaultFiles.filter(
      (f) => f.category === 'SIGNED_CONTRACT' && !addendumFiles.includes(f)
    );
    const acceptanceFiles = allVaultFiles.filter((f) => f.category === 'ACCEPTANCE');
    const liquidationFiles = allVaultFiles.filter((f) => f.category === 'LIQUIDATION_OTHER');
    const hasAnyContractScan = contractFiles.length > 0 || addendumFiles.length > 0;
    const hasAnyAcceptanceScan = acceptanceFiles.length > 0;
    const hasAnyLiquidationScan = liquidationFiles.length > 0;
    const inFinalStage = isPoInFinalSettlementStage(po);

    const missingContract = !po.skipContract && !hasAnyContractScan && (paidAmount > 0 || Boolean(po.directorApproval) || debtInfo.missingSignedContract);
    const missingAcceptance =
      !hasAnyAcceptanceScan && (paidAmount > 0 || deliveryStatus === 'OVERDUE' || deliveryStatus === 'SOON' || inFinalStage || debtInfo.missingAcceptance);
    const missingLiquidation = inFinalStage && !hasAnyLiquidationScan && paidAmount > 0;
    const missingDocsCount =
      (missingContract ? 1 : 0) + (missingAcceptance ? 1 : 0) + (missingLiquidation ? 1 : 0);

    // Kiểm tra bị trả lại từ Kế toán / Giám đốc
    const poDntts = paymentRequests.filter((pr) => pr.poId === po.id);
    const returnedDntt = poDntts.find(
      (pr) => pr.status !== 'PAID' && Boolean(pr.returnedReason || pr.returnedAt)
    );
    const contractReturned = getEffectiveContractReviewStatus(po) === 'RETURNED_TO_PURCHASING';
    const poReturned = isPoNeedsSupplement(po);
    const returnNote = poReturned
      ? po.supplementNote || po.missingInfoRequest?.note || 'Kế toán / GĐ yêu cầu sửa lại PO'
      : contractReturned
      ? po.contractReturnedReason || 'Kế toán trả lại Hợp đồng'
      : returnedDntt
      ? returnedDntt.returnedReason || 'Kế toán trả lại ĐNTT'
      : null;

    // Xác định DUY NHẤT 1 nút "Việc tiếp theo" trên dòng
    const openPoForm = () => {
      setShowFullListView(false);
      setDirectIsCreatingNew(false);
      setDirectSelectedPoId(po.id);
      setThreeTabMode('PO');
      setOpenedFormMode('PO');
    };
    const openContractForm = () => {
      setShowFullListView(false);
      setDirectIsCreatingNew(false);
      setDirectSelectedPoId(po.id);
      setThreeTabMode('CONTRACT');
      setOpenedFormMode('CONTRACT');
    };
    const openOrCreateNextDntt = async (nextIdx: number, nextAmount: number, draftDntt?: PaymentRequest) => {
      setShowFullListView(false);
      setDirectIsCreatingNew(false);
      setDirectSelectedPoId(po.id);
      setThreeTabMode('DNTT');
      if (draftDntt) {
        setDirectSelectedDnttId(draftDntt.id);
        setOpenedFormMode('DNTT');
        return;
      }
      if (onCreateAdHocPaymentRequest) {
        const res = await onCreateAdHocPaymentRequest(project.id, po.id, {
          label: `Đợt ${nextIdx} — Thanh toán theo PO ${po.poNumber}`,
          amount: Math.max(0, Math.round(nextAmount)),
        });
        if (res.ok && res.paymentRequest) {
          setDirectSelectedDnttId(res.paymentRequest.id);
          setOpenedFormMode('DNTT');
          return;
        }
      }
      setOpenedFormMode('DNTT');
    };

    const isDraftNotSent =
      po.status === 'DRAFT' &&
      !po.directorApproval &&
      !isPoSubmittedForApproval(po) &&
      !poReturned;

    const draftDntt = poDntts.find(
      (pr) =>
        pr.status !== 'PAID' &&
        !pr.directorApproval &&
        !pr.accountantApproval &&
        !pr.accountantApprovedForPrint &&
        !pr.returnedReason
    );
    const activeSubmittedDntt = poDntts.find(
      (pr) =>
        pr.status !== 'PAID' &&
        !pr.returnedReason &&
        (Boolean(pr.accountantApproval) ||
          Boolean(pr.accountantApprovedForPrint) ||
          Boolean(pr.directorApproval))
    );
    const installments = po.installments ?? [];
    const paidInstallmentCount = Math.max(
      installments.filter((i) => i.isPaid).length,
      poDntts.filter((pr) => pr.status === 'PAID').length
    );
    const nextUnpaidInstallmentIdx = installments.findIndex((i) => !i.isPaid);
    const nextMilestoneNumber = draftDntt?.installmentOrder
      ? draftDntt.installmentOrder
      : nextUnpaidInstallmentIdx >= 0
      ? nextUnpaidInstallmentIdx + 1
      : paidInstallmentCount + 1;
    const nextMilestoneAmount =
      nextUnpaidInstallmentIdx >= 0 && installments[nextUnpaidInstallmentIdx]?.amount > 0
        ? Math.min(remainingAmount, installments[nextUnpaidInstallmentIdx].amount)
        : remainingAmount;

    let nextActionKind: PurchasingNextActionKind = 'NONE';
    let nextActionLabel = '';
    let nextActionSubtext: string | undefined;
    let nextActionBtnClass = '';
    let waitingLabel = isSettled ? 'Hoàn tất 100%' : 'Đang chờ duyệt';
    let onTriggerNextAction: () => void = openPoForm;

    if (poReturned || contractReturned || returnedDntt) {
      nextActionKind = 'FIX_RETURNED';
      nextActionLabel = '🟠 Sửa lại theo ghi chú';
      nextActionSubtext = returnNote || undefined;
      nextActionBtnClass = 'bg-amber-600 hover:bg-amber-700 text-white';
      onTriggerNextAction = () => {
        if (poReturned) {
          openPoForm();
        } else if (contractReturned) {
          openContractForm();
        } else if (returnedDntt) {
          setShowFullListView(false);
          setDirectIsCreatingNew(false);
          setDirectSelectedPoId(po.id);
          setDirectSelectedDnttId(returnedDntt.id);
          setThreeTabMode('DNTT');
          setOpenedFormMode('DNTT');
        }
      };
    } else if (isDraftNotSent || isPurchaseOrderInPrStage(po, paymentRequests)) {
      nextActionKind = 'CREATE_PO';
      nextActionLabel = '🔴 Lập PO ngay';
      nextActionSubtext = isPurchaseOrderInPrStage(po, paymentRequests)
        ? 'Phiếu yêu cầu đã duyệt chờ lập PO'
        : 'PO đang ở bản nháp chờ gửi duyệt';
      nextActionBtnClass = 'bg-rose-600 hover:bg-rose-700 text-white';
      onTriggerNextAction = openPoForm;
    } else if (
      !isSettled &&
      inFinalStage &&
      (remainingAmount > 0 || !hasAnyLiquidationScan) &&
      (Boolean(po.directorApproval) || isPoUnlockedForDntt(po) || paidAmount > 0)
    ) {
      nextActionKind = 'FINAL_SETTLEMENT';
      nextActionLabel = '📜 Chốt Quyết toán';
      nextActionSubtext = 'PLHĐ / PO Phát sinh / Thanh lý';
      nextActionBtnClass = 'bg-emerald-700 hover:bg-emerald-800 text-white';
      onTriggerNextAction = () => {
        setSettlementAddendumScope('');
        setSettlementAddendumPreTax(0);
        setSettlementAddendumVat(po.partnerType === 'LABOR' ? 0 : po.vatPercent || 8);
        setSettlementAddendumNote('');
        setSettlementModalPoId(po.id);
      };
    } else if (
      !isSettled &&
      !po.isPaidFromAdvance &&
      remainingAmount > 0 &&
      (isPoUnlockedForDntt(po) || Boolean(po.directorApproval)) &&
      !activeSubmittedDntt &&
      canEditDntt
    ) {
      nextActionKind = 'CREATE_DNTT';
      nextActionLabel = `💰 Yêu cầu chi Đợt ${nextMilestoneNumber}`;
      nextActionSubtext = `Gửi thẳng Kế toán · ${formatVND(nextMilestoneAmount)}`;
      nextActionBtnClass = 'bg-violet-600 hover:bg-violet-700 text-white';
      onTriggerNextAction = () => {
        void openOrCreateNextDntt(nextMilestoneNumber, nextMilestoneAmount, draftDntt);
      };
    } else if (missingContract || missingAcceptance || missingLiquidation) {
      nextActionKind = 'SUPPLEMENT_DOCS';
      nextActionLabel = '🔵 Bổ sung HĐ / Nghiệm thu';
      const missingParts: string[] = [];
      if (missingContract) missingParts.push('HĐ');
      if (missingAcceptance) missingParts.push('Nghiệm thu');
      if (missingLiquidation) missingParts.push('Thanh lý');
      nextActionSubtext = `Còn thiếu: ${missingParts.join(', ')}`;
      nextActionBtnClass = 'bg-blue-600 hover:bg-blue-700 text-white';
      onTriggerNextAction = openContractForm;
    } else if (isSettled) {
      waitingLabel = 'Đã thanh toán đủ';
    } else if (activeSubmittedDntt) {
      waitingLabel = 'Chờ Kế toán xử lý chi';
    } else if (!po.directorApproval) {
      waitingLabel = 'Chờ Giám đốc / GĐDA duyệt PO';
    }

    return {
      po,
      lockedTax,
      addendumNet,
      addendumGross,
      totalNet,
      totalGross,
      paidAmount,
      remainingAmount,
      deliveryDate,
      deliveryStatus,
      daysToDelivery,
      debtInfo,
      contractFiles,
      addendumFiles,
      acceptanceFiles,
      liquidationFiles,
      missingDocsCount,
      returnNote,
      nextActionKind,
      nextActionLabel,
      nextActionSubtext,
      nextActionBtnClass,
      waitingLabel,
      onTriggerNextAction,
    };
  };

  const purchasingFlatRows = useMemo<PurchasingFlatRow[]>(() => {
    if (!isPurchasingFlatView) return [];

    const rows: PurchasingFlatRow[] = [];

    // 1. Yêu cầu mới từ PM duyệt (chưa có PO) -> Đưa lên đầu bảng với nút 🔴 Lập PO ngay
    const prPoIdsIncludedAsIncoming = new Set<string>();
    for (const req of incomingPoRequests) {
      if (req.kind === 'PR_PO' && req.po) {
        prPoIdsIncludedAsIncoming.add(req.po.id);
      }
      rows.push({
        rowKey: `INC:${req.key}`,
        rowType: 'INCOMING_REQUEST',
        incomingReq: req,
        vendorName: req.partnerName || 'Nhà cung cấp chưa rõ',
        partnerTypeLabel:
          req.kind === 'CONTRACTOR'
            ? 'Thầu phụ (PM duyệt)'
            : req.kind === 'PROPOSAL'
            ? 'Đề xuất công trường'
            : req.kind === 'OTHER_EXPENSE'
            ? 'Chi phí khác đã duyệt'
            : 'Phiếu yêu cầu (PR)',
        rootPo: req.po,
        memberEvals: req.po ? [evaluatePoForPurchasingRow(req.po)] : [],
        poCodeSummary: req.po?.poNumber || 'CHỜ LẬP PO',
        scopeSummary: req.scope || 'Theo đề xuất đã được PM phê duyệt',
        deliveryDate: req.po?.endDate || '',
        deliveryStatus: 'NONE',
        daysToDelivery: null,
        totalNet: req.amount || 0,
        totalGross: req.amount || 0,
        hasAddendumValue: false,
        paidAmount: 0,
        remainingAmount: req.amount || 0,
        missingDocsCount: 0,
        hasMyTask: true,
        isDueOrMissingDocs: false,
        nextActionKind: 'CREATE_PO',
        nextActionLabel: '🔴 Lập PO ngay',
        nextActionSubtext: 'Yêu cầu mới từ PM duyệt',
        nextActionBtnClass: 'bg-rose-600 hover:bg-rose-700 text-white',
        waitingLabel: '',
        onTriggerNextAction: () => handleAcceptIncomingRequest(req),
      });
    }

    // 2. Tự động gộp các PO (PO Gốc + PO Phụ / phát sinh) của cùng 1 nhà cung cấp thành 1 nhóm có thể bấm xổ
    const groupedMap = new Map<string, PurchaseOrder[]>();
    const groupOrder: string[] = [];
    const activePosForTable = activeNonCancelledPos.filter(
      (p) => !prPoIdsIncludedAsIncoming.has(p.id)
    );

    const poByIdLocal = new Map(activePosForTable.map((p) => [p.id, p]));
    for (const po of activePosForTable) {
      const parentPo = po.parentPoId ? poByIdLocal.get(po.parentPoId) : undefined;
      const vendorKey = normalizeVendorKeyForVisualMerge(
        parentPo ? parentPo.partnerName : po.partnerName
      );
      const groupKey = vendorKey ? `V:${vendorKey}` : `PO:${po.id}`;
      if (!groupedMap.has(groupKey)) {
        groupedMap.set(groupKey, []);
        groupOrder.push(groupKey);
      }
      groupedMap.get(groupKey)!.push(po);
    }

    const actionPriority: Record<PurchasingNextActionKind, number> = {
      FIX_RETURNED: 1,
      CREATE_PO: 2,
      FINAL_SETTLEMENT: 3,
      CREATE_DNTT: 4,
      SUPPLEMENT_DOCS: 5,
      NONE: 9,
    };

    for (const groupKey of groupOrder) {
      const members = [...(groupedMap.get(groupKey) ?? [])].sort((a, b) => {
        const aIsAdd = Boolean(a.isAddendum || a.parentPoId) ? 1 : 0;
        const bIsAdd = Boolean(b.isAddendum || b.parentPoId) ? 1 : 0;
        if (aIsAdd !== bIsAdd) return aIsAdd - bIsAdd;
        return comparePoChronologicalForMerge(a, b);
      });
      if (members.length === 0) continue;

      const evals = members.map(evaluatePoForPurchasingRow);
      const rootEval = evals[0];
      const rootPo = rootEval.po;

      // Chọn hành động ưu tiên cao nhất trong nhóm cho dòng cha
      const highestActionEval = [...evals].sort(
        (a, b) => actionPriority[a.nextActionKind] - actionPriority[b.nextActionKind]
      )[0];

      const totalNet = evals.reduce((s, e) => s + e.totalNet, 0);
      const totalGross = evals.reduce((s, e) => s + e.totalGross, 0);
      const paidAmount = evals.reduce((s, e) => s + e.paidAmount, 0);
      const remainingAmount = Math.max(0, totalGross - paidAmount);
      const missingDocsCount = evals.reduce((s, e) => s + e.missingDocsCount, 0);
      const hasAddendumValue =
        members.length > 1 || evals.some((e) => e.addendumGross !== 0);

      // Lịch giao hàng khẩn nhất trong nhóm
      const urgentDeliveryEval =
        evals.find((e) => e.deliveryStatus === 'OVERDUE') ??
        evals.find((e) => e.deliveryStatus === 'SOON') ??
        evals.find((e) => Boolean(e.deliveryDate)) ??
        rootEval;

      const partnerTypeLabel =
        rootPo.partnerType === 'LABOR'
          ? 'Tổ thợ / Nhân công'
          : rootPo.partnerType === 'SUPPLIER'
          ? 'Nhà cung cấp vật tư'
          : 'Nhà thầu phụ';

      const inlineAddCount = evals.reduce(
        (s, e) => s + (e.po.inlineAddendums ?? []).filter((a) => a.status !== 'CANCELLED').length,
        0
      );
      const extraSubCount = members.length - 1 + inlineAddCount;
      const poCodeSummary =
        extraSubCount > 0 ? `${rootPo.poNumber} (+${extraSubCount} phát sinh)` : rootPo.poNumber;

      const hasMyTask = highestActionEval.nextActionKind !== 'NONE';
      const isDueOrMissingDocs =
        urgentDeliveryEval.deliveryStatus === 'OVERDUE' ||
        urgentDeliveryEval.deliveryStatus === 'SOON' ||
        missingDocsCount > 0;

      rows.push({
        rowKey: groupKey,
        rowType: 'VENDOR_GROUP',
        vendorName: rootPo.partnerName || 'Chưa rõ nhà cung cấp',
        partnerTypeLabel,
        rootPo,
        memberEvals: evals,
        poCodeSummary,
        scopeSummary:
          members.length > 1
            ? `${rootPo.workScope || '—'} (+${members.length - 1} PO bổ sung)`
            : rootPo.workScope || '—',
        deliveryDate: urgentDeliveryEval.deliveryDate,
        deliveryStatus: urgentDeliveryEval.deliveryStatus,
        daysToDelivery: urgentDeliveryEval.daysToDelivery,
        totalNet,
        totalGross,
        hasAddendumValue,
        paidAmount,
        remainingAmount,
        missingDocsCount,
        hasMyTask,
        isDueOrMissingDocs,
        nextActionKind: highestActionEval.nextActionKind,
        nextActionLabel: highestActionEval.nextActionLabel,
        nextActionSubtext: highestActionEval.nextActionSubtext,
        nextActionBtnClass: highestActionEval.nextActionBtnClass,
        waitingLabel: highestActionEval.waitingLabel,
        onTriggerNextAction: highestActionEval.onTriggerNextAction,
      });
    }

    // Sắp xếp ưu tiên việc cần làm gấp nhất lên đầu
    return rows.sort((a, b) => {
      const pa = actionPriority[a.nextActionKind];
      const pb = actionPriority[b.nextActionKind];
      if (pa !== pb) return pa - pb;
      return a.vendorName.localeCompare(b.vendorName, 'vi');
    });
  }, [
    isPurchasingFlatView,
    incomingPoRequests,
    activeNonCancelledPos,
    paymentRequests,
    contractDocVault,
    todayMidnightMs,
    canEditDntt,
  ]);

  const purchasingFilterCounts = useMemo(() => {
    const myTasks = purchasingFlatRows.filter((r) => r.hasMyTask).length;
    const allCount = purchasingFlatRows.length;
    const dueOrMissing = purchasingFlatRows.filter((r) => r.isDueOrMissingDocs).length;
    return { myTasks, allCount, dueOrMissing };
  }, [purchasingFlatRows]);

  const visiblePurchasingFlatRows = useMemo(() => {
    const byTab = purchasingFlatRows.filter((r) => {
      if (purchasingFilterMode === 'MY_TASKS') return r.hasMyTask;
      if (purchasingFilterMode === 'DUE_OR_MISSING_DOCS') return r.isDueOrMissingDocs;
      return true;
    });
    const q = purchasingSearchQuery
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!q) return byTab;
    return byTab.filter((r) => {
      const hay = `${r.poCodeSummary} ${r.vendorName} ${r.scopeSummary} ${r.memberEvals
        .map((m) => `${m.po.poNumber} ${m.po.workScope}`)
        .join(' ')}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [purchasingFlatRows, purchasingFilterMode, purchasingSearchQuery]);

  return (
    <div className="space-y-3" data-testid="project-purchase-orders-tab">
      {/* 1. CLEAN STICKY 3-TAB BAR WITH RED BADGES (Ẩn đối với PURCHASING vì Purchasing dùng Bảng Dữ Liệu Phẳng Chuẩn Excel) */}
      {!isPurchasingFlatView && (
      <div className="no-print sticky top-14 md:top-16 z-30 rounded-2xl border border-slate-700/80 shadow-md bg-slate-900">
        {/* 3 Horizontal Navigation Tabs with Multi-Color SVG Logos & Downward Active Pointer */}
        <div className="grid grid-cols-3 bg-slate-900 p-1.5 rounded-t-2xl gap-1.5 md:gap-2 shadow-inner">
          {(
            [
              { id: 'PO' as const, label: 'ĐẶT HÀNG PO', badge: pendingPoTabCount },
              { id: 'CONTRACT' as const, label: 'HỢP ĐỒNG', badge: pendingContractPos.length },
              { id: 'DNTT' as const, label: 'ĐNTT', badge: pendingDnttList.length },
            ] as const
          ).map((tab) => {
            const isActive = !showFullListView && threeTabMode === tab.id;
            const renderPoTabLogo = () => {
              if (tab.id === 'PO') {
                return (
                  <svg
                    viewBox="0 0 36 36"
                    className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                      isActive ? 'drop-shadow-[0_2px_4px_rgba(249,115,22,0.45)]' : 'opacity-70 saturate-75'
                    }`}
                    aria-hidden="true"
                  >
                    <path d="M18 4 31 10.5v15L18 32 5 25.5v-15L18 4Z" fill="url(#poBoxSide)" stroke="#fef3c7" strokeWidth="1.2" />
                    <path d="M18 4 31 10.5 18 17 5 10.5 18 4Z" fill="url(#poBoxTop)" />
                    <path d="M18 17v15" stroke="#9a3412" strokeWidth="1.4" />
                    <path d="M11.5 7.2 24.5 13.7v4.3l-3-1.5v-2.8L11.5 8.8V7.2Z" fill="#fef08a" />
                    <circle cx="26.5" cy="25.5" r="6" fill="#0f172a" stroke="#fbbf24" strokeWidth="1.2" />
                    <path d="M23.5 23.5h1.2l1 3.6h3.2l.8-2.6h-3.9" stroke="#fde047" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                    <defs>
                      <linearGradient id="poBoxSide" x1="5" y1="10" x2="31" y2="32" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#f59e0b" />
                        <stop offset="1" stopColor="#c2410c" />
                      </linearGradient>
                      <linearGradient id="poBoxTop" x1="5" y1="4" x2="31" y2="17" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#fde047" />
                        <stop offset="1" stopColor="#f97316" />
                      </linearGradient>
                    </defs>
                  </svg>
                );
              }
              if (tab.id === 'CONTRACT') {
                return (
                  <svg
                    viewBox="0 0 36 36"
                    className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                      isActive ? 'drop-shadow-[0_2px_4px_rgba(59,130,246,0.4)]' : 'opacity-70 saturate-75'
                    }`}
                    aria-hidden="true"
                  >
                    <rect x="6" y="4" width="21" height="28" rx="3" fill="url(#contractDoc)" stroke="#2563eb" strokeWidth="1.5" />
                    <path d="M10.5 10h12M10.5 15h12M10.5 20h7.5" stroke="#1e40af" strokeWidth="1.8" strokeLinecap="round" />
                    <path d="M10.5 25.5c2-1.8 3.2 1.2 5-.4" stroke="#0f172a" strokeWidth="1.5" strokeLinecap="round" fill="none" />
                    <circle cx="25" cy="24.5" r="6.2" fill="url(#contractSeal)" stroke="#fecaca" strokeWidth="1.2" />
                    <path d="m22.6 24.5 1.7 1.7 3.3-3.4" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                    <defs>
                      <linearGradient id="contractDoc" x1="6" y1="4" x2="27" y2="32" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#ffffff" />
                        <stop offset="1" stopColor="#dbeafe" />
                      </linearGradient>
                      <linearGradient id="contractSeal" x1="19" y1="18" x2="31" y2="31" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#f43f5e" />
                        <stop offset="1" stopColor="#b91c1c" />
                      </linearGradient>
                    </defs>
                  </svg>
                );
              }
              return (
                <svg
                  viewBox="0 0 36 36"
                  className={`w-7 h-7 md:w-8 md:h-8 shrink-0 transition-all ${
                    isActive ? 'drop-shadow-[0_2px_4px_rgba(16,185,129,0.45)]' : 'opacity-70 saturate-75'
                  }`}
                  aria-hidden="true"
                >
                  <rect x="4" y="8" width="24" height="19" rx="3" fill="url(#dnttSlip)" stroke="#065f46" strokeWidth="1.4" />
                  <path d="M8.5 13.5h12M8.5 18.5h8" stroke="#ecfdf5" strokeWidth="1.8" strokeLinecap="round" />
                  <circle cx="25" cy="23.5" r="7.5" fill="url(#dnttCoin)" stroke="#fef9c3" strokeWidth="1.3" />
                  <text x="25" y="27" textAnchor="middle" fill="#78350f" fontSize="9.5" fontWeight="900" fontFamily="Arial, sans-serif">₫</text>
                  <defs>
                    <linearGradient id="dnttSlip" x1="4" y1="8" x2="28" y2="27" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#34d399" />
                      <stop offset="1" stopColor="#047857" />
                    </linearGradient>
                    <linearGradient id="dnttCoin" x1="17.5" y1="16" x2="32.5" y2="31" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#fef08a" />
                      <stop offset="1" stopColor="#d97706" />
                    </linearGradient>
                  </defs>
                </svg>
              );
            };
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`po-main-tab-${tab.id.toLowerCase()}`}
                onClick={() => {
                  setShowFullListView(false);
                  setThreeTabMode(tab.id);
                  setOpenedFormMode('NONE');
                  setDirectIsCreatingNew(false);
                }}
                className={`relative flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 py-2 md:py-2.5 px-1.5 md:px-4 rounded-xl text-[10px] sm:text-xs md:text-sm tracking-wide transition-all cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-b from-white via-amber-50 to-amber-100 border-2 border-white text-slate-950 font-black shadow-[0_4px_15px_rgba(251,191,36,0.35)] scale-[1.02] z-10'
                    : 'bg-slate-800/85 hover:bg-slate-800 border border-slate-700/70 text-slate-300 font-bold opacity-80'
                }`}
              >
                {renderPoTabLogo()}
                <span className="truncate leading-tight">{tab.label}</span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -bottom-[7px] left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-amber-100 border-r-2 border-b-2 border-white shadow-xs"
                  />
                )}
                {tab.badge > 0 && (
                  <span
                    data-testid={`po-tab-badge-${tab.id.toLowerCase()}`}
                    className="absolute -top-1.5 -right-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] md:text-xs font-extrabold leading-none flex items-center justify-center ring-2 ring-slate-900 tabular-nums shadow-sm"
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Compact Action Bar: Tổng số hồ sơ + Nút lọc nhanh việc cần xử lý + Nút Tạo PO mới + Nút Danh sách tổng hợp */}
        <div className="px-2.5 sm:px-3.5 py-2 bg-slate-900/95 border-t border-slate-800 rounded-b-2xl flex flex-wrap items-center justify-between gap-2 text-white">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] md:text-xs font-semibold text-slate-300 whitespace-nowrap">
              {threeTabMode === 'PO'
                ? `${onlyPendingCards ? visiblePoGridDisplayCards.length : activeNonCancelledPos.length} thẻ PO`
                : threeTabMode === 'CONTRACT'
                ? `${visibleContractCards.length} thẻ Hợp đồng`
                : `${visibleDnttCards.length} phiếu ĐNTT`}
            </span>
            <button
              type="button"
              data-testid="po-only-pending-toggle-btn"
              onClick={() => {
                setShowFullListView(false);
                setOpenedFormMode('NONE');
                setOnlyPendingCards((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 h-7 md:h-8 px-2.5 rounded-lg border text-[11px] md:text-xs font-extrabold cursor-pointer transition-all whitespace-nowrap ${
                onlyPendingCards
                  ? 'bg-rose-600 border-rose-400 text-white shadow-sm ring-2 ring-rose-400/50'
                  : 'bg-slate-800 hover:bg-slate-700 border-rose-500/50 text-rose-200 hover:text-white'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  onlyPendingCards ? 'bg-white animate-pulse' : 'bg-rose-500'
                }`}
              />
              <span>Chỉ xem việc cần xử lý</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canStrictEditOrDeletePo && (
              <button
                type="button"
                data-testid="po-direct-new-btn"
                onClick={() => {
                  setShowFullListView(false);
                  setThreeTabMode('PO');
                  setDirectIsCreatingNew(true);
                  setDirectPrefillContractor(null);
                  setDirectPrefillProposal(null);
                  setDirectSelectedPoId(null);
                  setOpenedFormMode('PO');
                }}
                className="inline-flex items-center justify-center gap-1 h-8 px-2.5 md:px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] md:text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Tạo PO mới</span>
              </button>
            )}
            <button
              type="button"
              data-testid="po-toggle-list-view-btn"
              onClick={() => {
                setShowFullListView((v) => !v);
                setOpenedFormMode('NONE');
              }}
              title={showFullListView ? 'Quay lại Lưới thẻ 3 Tab' : 'Xem bảng danh sách tổng hợp'}
              className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 md:px-3 rounded-lg border text-[11px] md:text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                showFullListView
                  ? 'bg-blue-600 border-blue-400 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>{showFullListView ? 'Lưới thẻ' : 'Bảng quản lý'}</span>
            </button>
          </div>
        </div>
      </div>
      )}

      {/* ==================================================================== */}
      {/* HEADER NGÂN SÁCH 3 CHỈ SỐ GỌN SẠCH & BỘ LỌC 1 CHẠM CHO PURCHASING    */}
      {/* ==================================================================== */}
      {isPurchasingFlatView && (
        <div
          data-testid="purchasing-flat-excel-header"
          className="no-print space-y-3"
        >
          {/* 3 CHỈ SỐ NGÂN SÁCH MUA HÀNG GỌN SẠCH (KHÔNG HIỂN THỊ DOANH THU CĐT / LỢI NHUẬN / QUỸ THƯỞNG) */}
          <div
            data-testid="purchasing-budget-3kpi-bar"
            className="rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
              <div className="px-4 py-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Ngân sách Vật tư &amp; Thầu phụ được duyệt
                </p>
                <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
                  {formatVND(purchasingFlatBudgetKpis.approvedBudget)}
                </p>
              </div>
              <div className="px-4 py-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Tổng giá trị đã chốt PO
                </p>
                <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
                  {formatVND(purchasingFlatBudgetKpis.committedPoTotal)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  NET: {formatVND(purchasingFlatBudgetKpis.committedPoNet)} · {activeNonCancelledPos.length} PO hoạt động
                </p>
              </div>
              <div className="px-4 py-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Ngân sách khả dụng còn lại
                </p>
                <p
                  className={`text-xl font-extrabold tabular-nums mt-1 ${
                    purchasingFlatBudgetKpis.remainingBudget < 0
                      ? 'text-rose-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {formatVND(purchasingFlatBudgetKpis.remainingBudget)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {purchasingFlatBudgetKpis.remainingBudget < 0
                    ? 'Đã vượt dự toán Vật tư & Thầu phụ'
                    : 'Còn lại trong hạn mức được duyệt'}
                </p>
              </div>
            </div>
          </div>

          {/* THANH LỌC 1 CHẠM (3 NÚT) + TÌM KIẾM + CÔNG CỤ ĐƠN GIÁ CŨ & SCAN CCCD */}
          {openedFormMode === 'NONE' && (
            <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    {
                      id: 'MY_TASKS' as const,
                      label: `Việc của tôi (${purchasingFilterCounts.myTasks})`,
                    },
                    {
                      id: 'ALL' as const,
                      label: `Tất cả gói thầu (${purchasingFilterCounts.allCount})`,
                    },
                    {
                      id: 'DUE_OR_MISSING_DOCS' as const,
                      label: `Sắp đến hạn giao hàng / Thiếu hồ sơ (${purchasingFilterCounts.dueOrMissing})`,
                    },
                  ] as const
                ).map((flt) => {
                  const active = purchasingFilterMode === flt.id;
                  return (
                    <button
                      key={flt.id}
                      type="button"
                      data-testid={`purchasing-filter-${flt.id.toLowerCase()}`}
                      onClick={() => setPurchasingFilterMode(flt.id)}
                      className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap border ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {flt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={purchasingSearchQuery}
                    onChange={(e) => setPurchasingSearchQuery(e.target.value)}
                    placeholder="Tìm mã PO, nhà cung cấp, hạng mục..."
                    className="h-8 pl-8 pr-3 w-56 sm:w-64 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 outline-none"
                  />
                </div>
                <button
                  type="button"
                  data-testid="purchasing-history-prices-btn"
                  onClick={() => {
                    setHistoryPriceQuery('');
                    setShowHistoryPricesModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5 text-slate-600" />
                  <span>Gợi ý đơn giá cũ</span>
                </button>
                <button
                  type="button"
                  data-testid="purchasing-cccd-lookup-btn"
                  onClick={() => {
                    setCccdTargetPoId(null);
                    setCccdScanStatus(null);
                    setShowCccdLookupModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <ScanLine className="w-3.5 h-3.5 text-slate-600" />
                  <span>Scan CCCD tra MST</span>
                </button>
                {canStrictEditOrDeletePo && (
                  <button
                    type="button"
                    data-testid="po-direct-new-btn"
                    onClick={() => {
                      setShowFullListView(false);
                      setThreeTabMode('PO');
                      setDirectIsCreatingNew(true);
                      setDirectPrefillContractor(null);
                      setDirectPrefillProposal(null);
                      setDirectSelectedPoId(null);
                      setOpenedFormMode('PO');
                    }}
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tạo PO mới</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Feedback Banner (only on user action result) */}
      {feedback && (
        <div
          className={`no-print rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Đóng thông báo"
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. ACTIVE 3-TAB CARD-GRID-FIRST WORKSPACE (Mặc định hiện Lưới Thẻ nhiều màu sắc -> Bấm vào thẻ mới mở Form A4 chuẩn) */}
      {!showFullListView && (
        <div className="space-y-3">
          {/* Incoming PO Request Pop-up Banner on Tab 1 — ẨN ở Bảng Phẳng Purchasing vì các yêu cầu đã nằm trực tiếp trên dòng bảng với nút 🔴 Lập PO ngay */}
          {!isPurchasingFlatView &&
            currentUser.role === 'PURCHASING' &&
            openedFormMode === 'NONE' &&
            threeTabMode === 'PO' &&
            activePopupRequest && (
              <div
                data-testid="po-incoming-request-popup"
                className="no-print rounded-2xl border-2 border-rose-500 ring-2 ring-rose-400/60 bg-gradient-to-r from-rose-50 via-white to-amber-50 p-3.5 sm:p-4 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-rose-600 text-white text-xs font-extrabold tabular-nums shrink-0 animate-pulse">
                      {incomingPoRequests.length}
                    </span>
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wide text-rose-700 animate-pulse">
                      BẠN CÓ YÊU CẦU THỰC HIỆN PO
                    </h4>
                  </div>
                  <p className="text-xs font-bold text-slate-900">
                    {activePopupRequest.partnerName} ·{' '}
                    <span className="text-base font-extrabold text-blue-700 tabular-nums">
                      {formatVndCard(activePopupRequest.amount)}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-600 line-clamp-1">
                    Hạng mục: {activePopupRequest.scope || 'Theo đề xuất công trường / dự kiến'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="po-request-accept-btn"
                    onClick={() => handleAcceptIncomingRequest(activePopupRequest)}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer shadow-md ring-2 ring-rose-300 animate-pulse"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Thực hiện</span>
                  </button>
                  <button
                    type="button"
                    data-testid="po-request-wait-btn"
                    onClick={() =>
                      setDismissedRequestPopupIds((prev) => [...prev, activePopupRequest.key])
                    }
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Chờ</span>
                  </button>
                </div>
              </div>
            )}

          {/* Waiting Queue Compact Strip when PURCHASING clicked "Chờ" */}
          {!isPurchasingFlatView &&
            currentUser.role === 'PURCHASING' &&
            openedFormMode === 'NONE' &&
            threeTabMode === 'PO' &&
            !activePopupRequest &&
            incomingPoRequests.length > 0 && (
              <div className="no-print rounded-xl border border-rose-200 bg-rose-50/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-rose-800">
                  Hàng đợi chờ lập PO ({incomingPoRequests.length} yêu cầu):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {incomingPoRequests.map((req) => (
                    <button
                      key={req.key}
                      type="button"
                      onClick={() => handleAcceptIncomingRequest(req)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 hover:border-rose-400 text-[11px] font-bold text-slate-800 cursor-pointer"
                    >
                      + {req.partnerName}{' '}
                      <span className="font-extrabold text-blue-700 tabular-nums">
                        ({formatVndCard(req.amount)})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

          {/* PM Red Alert Banner: Yêu cầu đặt hàng từ Giám sát hiện trường CHỜ PM XÁC NHẬN trước khi chuyển Purchasing */}
          {(currentUser.role === 'PM' ||
            currentUser.role === 'PROJECT_DIRECTOR' ||
            currentUser.role === 'SUPER_ADMIN') &&
            openedFormMode === 'NONE' &&
            threeTabMode === 'PO' &&
            pendingPmConfirmRequests.length > 0 && (
              <div
                data-testid="pm-pending-request-confirm-banner"
                className="no-print rounded-xl border border-rose-200 bg-white overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-rose-50/70 border-b border-rose-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-extrabold tabular-nums shrink-0">
                      {pendingPmConfirmRequests.length}
                    </span>
                    <h4 className="text-xs sm:text-sm font-extrabold text-rose-900 truncate">
                      Yêu cầu vật tư / nhân công từ Giám sát chờ PM chấp thuận
                    </h4>
                  </div>
                  <span className="text-[11px] font-semibold text-rose-700 hidden sm:inline">
                    1 chạm chuyển Purchasing
                  </span>
                </div>
                <div className="divide-y divide-slate-200">
                  {pendingPmConfirmRequests.map((item) => (
                    <div
                      key={item.key}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs bg-white"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-extrabold text-slate-900">
                          {item.partnerName} ·{' '}
                          <span className="text-blue-700 tabular-nums">
                            {formatVndCard(item.amount)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {item.scope || 'Theo đề xuất hiện trường'} · Người gửi: {item.submittedByName}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`pm-confirm-to-purchasing-${item.key}`}
                        disabled={confirmingIntakeKey === item.key}
                        onClick={() => void handleConfirmPmRequestToPurchasing(item)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {confirmingIntakeKey === item.key
                            ? 'Đang chuyển...'
                            : 'Chấp thuận → Purchasing'}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

          {/* CẢNH BÁO ĐÃ CHI QUA BIÊN LAI NGÂN HÀNG NHƯNG THIẾU PO / HĐTC / ĐNTT (QUY TẮC 3 — ẨN HOÀN TOÀN VỚI PURCHASING) */}
          {!isPurchasingFlatView &&
            openedFormMode === 'NONE' &&
            (() => {
              const missingDocEntries = bankReceiptLedger
                .map((rec) => ({
                  rec,
                  guidance: evaluateBankReceiptLedgerRecordGuidance(project, rec),
                }))
                .filter((entry) => entry.guidance.missingDocs.length > 0);
              if (missingDocEntries.length === 0) return null;
              const hasAnyMissingPo = missingDocEntries.some(
                (entry) => entry.guidance.recommendedAction === 'CREATE_PO'
              );
              return (
                <div
                  data-testid="po-missing-docs-bank-receipt-banner"
                  className={`no-print mb-3 rounded-2xl border-2 p-3.5 shadow-sm space-y-2 ${
                    hasAnyMissingPo
                      ? 'border-rose-300 bg-rose-50/95'
                      : 'border-amber-300 bg-amber-50/95'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className={`flex items-center gap-2 text-xs font-extrabold ${
                        hasAnyMissingPo ? 'text-rose-900' : 'text-amber-950'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          hasAnyMissingPo ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      />
                      <span>
                        {hasAnyMissingPo
                          ? `⚠️ Cảnh báo chứng từ chuyển khoản ngân hàng (${missingDocEntries.length} khoản)`
                          : `Đã có PO — Thiếu HĐTC / ĐNTT (${missingDocEntries.length} khoản chuyển khoản ngân hàng)`}
                      </span>
                    </div>
                    {canStrictEditOrDeletePo && hasAnyMissingPo && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowFullListView(false);
                          setThreeTabMode('PO');
                          setDirectIsCreatingNew(true);
                          setDirectPrefillContractor(null);
                          setDirectPrefillProposal(null);
                          setDirectSelectedPoId(null);
                          setOpenedFormMode('PO');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ Tạo PO bổ sung</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {missingDocEntries.slice(0, 6).map(({ rec, guidance }) => (
                      <div
                        key={rec.referenceCode || rec.confirmedAt}
                        className={`rounded-xl border bg-white px-3 py-2 flex items-center justify-between gap-2 text-[11px] ${
                          guidance.hasExistingPo ? 'border-amber-200' : 'border-rose-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">
                            {rec.recipientName || 'Chưa rõ người nhận'} ·{' '}
                            <span className="text-rose-700 tabular-nums">
                              {formatVND(rec.amount)}
                            </span>
                          </div>
                          <div className="text-slate-600 truncate">
                            Mã FT: <span className="font-mono font-semibold">{rec.referenceCode}</span>{' '}
                            · {formatDateVN(rec.transactionDate)} ·{' '}
                            <span
                              className={`font-bold ${
                                guidance.hasExistingPo ? 'text-amber-800' : 'text-rose-700'
                              }`}
                            >
                              {guidance.statusLabel}
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 flex items-center gap-1.5">
                          {guidance.recommendedAction === 'CREATE_DNTT' && guidance.matchedPo && (
                            <button
                              type="button"
                              onClick={async () => {
                                const po = guidance.matchedPo!;
                                setShowFullListView(false);
                                setDirectIsCreatingNew(false);
                                setDirectSelectedPoId(po.id);
                                setThreeTabMode('DNTT');
                                if (onCreateAdHocPaymentRequest) {
                                  const res = await onCreateAdHocPaymentRequest(
                                    project.id,
                                    po.id,
                                    {
                                      label: `ĐNTT bổ sung — FT ${rec.referenceCode || formatDateVN(rec.transactionDate)}`,
                                      amount: rec.amount > 0 ? rec.amount : computePoFinancials(po).totalAmount,
                                    }
                                  );
                                  if (res.ok && res.paymentRequest) {
                                    setDirectSelectedDnttId(res.paymentRequest.id);
                                    setOpenedFormMode('DNTT');
                                    return;
                                  }
                                }
                                setOpenedFormMode('DNTT');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                            >
                              <span>💰 Lập ĐNTT bổ sung</span>
                            </button>
                          )}
                          {guidance.recommendedAction === 'CREATE_PO' && canStrictEditOrDeletePo && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowFullListView(false);
                                setThreeTabMode('PO');
                                setDirectIsCreatingNew(true);
                                setDirectPrefillContractor(null);
                                setDirectPrefillProposal(null);
                                setDirectSelectedPoId(null);
                                setOpenedFormMode('PO');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                            >
                              <span>+ Tạo PO bổ sung</span>
                            </button>
                          )}
                          {rec.receiptUrl && (
                            <a
                              href={rec.receiptUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold"
                              title="Mở ảnh biên lai ngân hàng"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Biên lai</span>
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

          {/* ==================================================================== */}
          {/* MODE A0: BẢNG DỮ LIỆU PHẲNG CHUẨN EXCEL CHO PURCHASING               */}
          {/* ==================================================================== */}
          {isPurchasingFlatView && openedFormMode === 'NONE' && (
            <div
              data-testid="purchasing-excel-flat-table"
              className="no-print rounded-xl border border-slate-300 bg-white overflow-hidden"
            >
              {visiblePurchasingFlatRows.length === 0 ? (
                <div className="p-10 text-center space-y-2.5 bg-white">
                  <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
                  <p className="text-sm font-bold text-slate-900">
                    {purchasingFilterMode === 'MY_TASKS'
                      ? 'Bạn đã xử lý xong toàn bộ gói thầu chờ Purchasing.'
                      : purchasingFilterMode === 'DUE_OR_MISSING_DOCS'
                      ? 'Không có gói thầu nào sắp trễ giao hàng hoặc còn thiếu hồ sơ.'
                      : 'Chưa có gói thầu / PO nào khớp bộ lọc hiện tại.'}
                  </p>
                  {purchasingFilterMode !== 'ALL' && purchasingFlatRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPurchasingFilterMode('ALL')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      Xem tất cả {purchasingFlatRows.length} gói thầu
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* MOBILE: THẺ 1 CHẠM GỌN SẠCH KIỂU BASE.VN */}
                  <div
                    data-testid="purchasing-mobile-cards"
                    className="block md:hidden divide-y divide-slate-200 bg-white"
                  >
                    {visiblePurchasingFlatRows.map((row) => {
                      const primaryPo = row.rootPo;
                      const paidPct =
                        row.totalGross > 0
                          ? Math.min(100, Math.round((row.paidAmount / row.totalGross) * 100))
                          : 0;
                      return (
                        <div key={`mob-${row.rowKey}`} className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-mono text-[11px] font-bold text-slate-500">
                                {row.poCodeSummary} · {row.partnerTypeLabel}
                              </p>
                              <p className="text-sm font-extrabold text-slate-900 leading-snug">
                                {row.vendorName}
                              </p>
                            </div>
                            {row.deliveryStatus === 'OVERDUE' && (
                              <span className="px-1.5 py-0.5 rounded border border-rose-300 bg-rose-50 text-rose-800 text-[10px] font-bold shrink-0">
                                ⚠️ Trễ giao
                              </span>
                            )}
                            {row.deliveryStatus === 'SOON' && (
                              <span className="px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-900 text-[10px] font-bold shrink-0">
                                ⏰ Sắp hạn
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-700 line-clamp-2">{row.scopeSummary}</p>

                          <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums bg-slate-50 rounded-lg border border-slate-200 p-2.5">
                            <div>
                              <p className="text-slate-500">Giá trị chốt PO</p>
                              <p className="font-extrabold text-slate-900 mt-0.5">
                                {formatVND(row.totalGross)}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-slate-500">Đã chi / Còn ({paidPct}%)</p>
                              <p className="font-bold text-emerald-700 mt-0.5">
                                {formatVND(row.paidAmount)}
                              </p>
                              <p className="text-[10px] text-slate-600">
                                Còn: {formatVND(row.remainingAmount)}
                              </p>
                            </div>
                          </div>

                          {row.nextActionKind !== 'NONE' ? (
                            <button
                              type="button"
                              onClick={row.onTriggerNextAction}
                              className={`w-full py-2.5 px-3 rounded-lg text-xs font-extrabold cursor-pointer text-center ${row.nextActionBtnClass}`}
                            >
                              {row.nextActionLabel}
                            </button>
                          ) : (
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-500">
                                {row.waitingLabel}
                              </span>
                              {primaryPo && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowFullListView(false);
                                    setDirectIsCreatingNew(false);
                                    setDirectSelectedPoId(primaryPo.id);
                                    setThreeTabMode('PO');
                                    setOpenedFormMode('PO');
                                  }}
                                  className="font-bold text-blue-700 underline cursor-pointer"
                                >
                                  Xem hồ sơ
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* PC: BẢNG DỮ LIỆU PHẲNG CHUẨN EXCEL */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[1060px] border-collapse text-left text-xs text-slate-900 bg-white">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wide text-slate-700">
                        <th className="py-2.5 px-3 border-r border-slate-200 w-[22%]">
                          Mã &amp; Nhà cung cấp / Tổ thợ
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-200 w-[21%]">
                          Hạng mục &amp; Lịch giao hàng
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-200 text-right w-[14%]">
                          Giá trị Chốt (PO + Phát sinh)
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-200 text-right w-[13%]">
                          Đã thanh toán / Còn lại
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-200 w-[16%]">
                          Hồ sơ đính kèm
                        </th>
                        <th className="py-2.5 px-3 text-right w-[14%]">
                          Việc tiếp theo
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visiblePurchasingFlatRows.map((row) => {
                        const isExpandable =
                          row.rowType === 'VENDOR_GROUP' &&
                          (row.memberEvals.length > 1 ||
                            row.memberEvals.some(
                              (m) =>
                                (m.po.inlineAddendums ?? []).filter((a) => a.status !== 'CANCELLED')
                                  .length > 0
                            ));
                        const isExpanded = Boolean(expandedVendorGroupKeys[row.rowKey]);
                        const primaryEval = row.memberEvals[0];
                        const primaryPo = row.rootPo;
                        const paidPct =
                          row.totalGross > 0
                            ? Math.min(100, Math.round((row.paidAmount / row.totalGross) * 100))
                            : 0;

                        const renderDocCell = (evalItem: PurchasingSinglePoEval | undefined) => {
                          if (!evalItem) {
                            return (
                              <span className="text-[11px] text-slate-400">
                                Chưa lập PO
                              </span>
                            );
                          }
                          const targetPo = evalItem.po;
                          const isDragTarget = dragOverDocRowPoId === targetPo.id;
                          const isBusyUpload = inlineUploadingPoId === targetPo.id;

                          const docSlots: Array<{
                            key: string;
                            short: string;
                            category: ContractDocCategory;
                            prefix?: string;
                            files: ContractDocVaultItem[];
                          }> = [
                            {
                              key: 'HD',
                              short: 'HĐ',
                              category: 'SIGNED_CONTRACT',
                              files: evalItem.contractFiles,
                            },
                            {
                              key: 'PLHD',
                              short: 'PLHĐ',
                              category: 'SIGNED_CONTRACT',
                              prefix: '[PLHĐ]',
                              files: evalItem.addendumFiles,
                            },
                            {
                              key: 'NT',
                              short: 'Nghiệm thu',
                              category: 'ACCEPTANCE',
                              files: evalItem.acceptanceFiles,
                            },
                            {
                              key: 'TL',
                              short: 'Thanh lý',
                              category: 'LIQUIDATION_OTHER',
                              files: evalItem.liquidationFiles,
                            },
                          ];

                          return (
                            <div
                              onDragOver={(e) => {
                                e.preventDefault();
                                if (dragOverDocRowPoId !== targetPo.id) {
                                  setDragOverDocRowPoId(targetPo.id);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                  setDragOverDocRowPoId(null);
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragOverDocRowPoId(null);
                                const dropped = Array.from(e.dataTransfer.files || []);
                                if (dropped.length === 0) return;
                                const inferred = inferDocCategoryFromFileName(
                                  dropped[0].name,
                                  targetPo
                                );
                                void handleInlineRowDocUpload(
                                  targetPo,
                                  dropped,
                                  inferred.category,
                                  inferred.prefix
                                );
                              }}
                              className={`rounded-md p-1.5 transition-colors border ${
                                isDragTarget
                                  ? 'border-blue-500 bg-blue-50 border-dashed'
                                  : 'border-slate-200/80 bg-slate-50/40'
                              }`}
                              title="Kéo thả file scan/ảnh Hợp đồng, PLHĐ, Nghiệm thu, Thanh lý trực tiếp vào ô này"
                            >
                              {isBusyUpload ? (
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 py-1">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                  <span>Đang tải hồ sơ...</span>
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap gap-1">
                                    {docSlots.map((slot) => {
                                      const hasFile = slot.files.length > 0;
                                      const inputId = `flat-doc-upload-${targetPo.id}-${slot.key}`;
                                      return (
                                        <span
                                          key={slot.key}
                                          className="inline-flex items-center"
                                        >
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
                                                void handleInlineRowDocUpload(
                                                  targetPo,
                                                  picked,
                                                  slot.category,
                                                  slot.prefix
                                                );
                                              }
                                            }}
                                          />
                                          {hasFile ? (
                                            <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px] font-bold overflow-hidden">
                                              <a
                                                href={slot.files[0].fileUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`Mở ${slot.files[0].fileName}`}
                                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 hover:bg-emerald-100"
                                              >
                                                <Check className="w-2.5 h-2.5 shrink-0" />
                                                <span>
                                                  {slot.short}
                                                  {slot.files.length > 1 ? ` (${slot.files.length})` : ''}
                                                </span>
                                              </a>
                                              <label
                                                htmlFor={inputId}
                                                title={`Tải thêm ${slot.short}`}
                                                className="px-1 py-0.5 border-l border-emerald-200 hover:bg-emerald-100 cursor-pointer text-emerald-700"
                                              >
                                                +
                                              </label>
                                            </span>
                                          ) : (
                                            <label
                                              htmlFor={inputId}
                                              title={`Bấm tải lên hoặc kéo thả ${slot.short}`}
                                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:border-slate-500 text-slate-600 text-[10px] font-semibold cursor-pointer"
                                            >
                                              <Upload className="w-2.5 h-2.5 shrink-0 text-slate-400" />
                                              <span>{slot.short}</span>
                                            </label>
                                          )}
                                        </span>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-center justify-between gap-1 text-[10px]">
                                    <span className="text-slate-400 truncate">
                                      Kéo thả file vào đây
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowFullListView(false);
                                        setDirectIsCreatingNew(false);
                                        setDirectSelectedPoId(targetPo.id);
                                        setThreeTabMode('CONTRACT');
                                        setOpenedFormMode('CONTRACT');
                                      }}
                                      className="font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      Form chuẩn
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        };

                        return (
                          <React.Fragment key={row.rowKey}>
                            <tr
                              data-testid={`purchasing-flat-row-${row.rowKey}`}
                              className="hover:bg-slate-50/80 transition-colors align-top bg-white"
                            >
                              {/* CỘT 1: MÃ & NHÀ CUNG CẤP / TỔ THỢ */}
                              <td className="py-2.5 px-3 border-r border-slate-200">
                                <div className="flex items-start gap-1.5">
                                  {isExpandable ? (
                                    <button
                                      type="button"
                                      data-testid={`purchasing-expand-${row.rowKey}`}
                                      onClick={() =>
                                        setExpandedVendorGroupKeys((prev) => ({
                                          ...prev,
                                          [row.rowKey]: !prev[row.rowKey],
                                        }))
                                      }
                                      aria-label={isExpanded ? 'Thu gọn nhóm PO' : 'Mở rộng nhóm PO'}
                                      className="mt-0.5 p-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
                                    >
                                      {isExpanded ? (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  ) : (
                                    <span className="w-5 shrink-0" />
                                  )}
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (row.rowType === 'INCOMING_REQUEST' && row.incomingReq) {
                                            handleAcceptIncomingRequest(row.incomingReq);
                                          } else if (primaryPo) {
                                            setShowFullListView(false);
                                            setDirectIsCreatingNew(false);
                                            setDirectSelectedPoId(primaryPo.id);
                                            setThreeTabMode('PO');
                                            setOpenedFormMode('PO');
                                          }
                                        }}
                                        className="font-mono text-[11px] font-bold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer text-left"
                                      >
                                        {row.poCodeSummary}
                                      </button>
                                      <span className="text-[10px] font-semibold text-slate-500">
                                        · {row.partnerTypeLabel}
                                      </span>
                                    </div>
                                    <p className="text-xs font-bold text-slate-900 leading-snug">
                                      {row.vendorName}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px]">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setHistoryPriceQuery(row.vendorName);
                                          setShowHistoryPricesModal(true);
                                        }}
                                        className="text-slate-500 hover:text-slate-900 hover:underline cursor-pointer"
                                      >
                                        Đơn giá cũ
                                      </button>
                                      {primaryPo && primaryPo.partnerType === 'LABOR' && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setCccdTargetPoId(primaryPo.id);
                                            setCccdNumberInput(primaryPo.partnerIdCard || '');
                                            setCccdFullName(primaryPo.partnerName || '');
                                            setCccdDob(primaryPo.partnerDob || '');
                                            setCccdAddress(primaryPo.partnerAddress || '');
                                            setCccdTaxCode(primaryPo.partnerTaxCode || '');
                                            setCccdScanStatus(null);
                                            setShowCccdLookupModal(true);
                                          }}
                                          className="text-blue-700 hover:underline cursor-pointer font-semibold"
                                        >
                                          Scan CCCD / MST
                                        </button>
                                      )}
                                      {isExpandable && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedVendorGroupKeys((prev) => ({
                                              ...prev,
                                              [row.rowKey]: !prev[row.rowKey],
                                            }))
                                          }
                                          className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                                        >
                                          {isExpanded ? 'Ẩn chi tiết' : 'Xổ PO Gốc & Phụ'}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              {/* CỘT 2: HẠNG MỤC & LỊCH GIAO HÀNG */}
                              <td className="py-2.5 px-3 border-r border-slate-200">
                                <p
                                  className="text-xs text-slate-900 font-medium line-clamp-2 leading-snug"
                                  title={row.scopeSummary}
                                >
                                  {row.scopeSummary}
                                </p>
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 tabular-nums">
                                    <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                    <span>
                                      {row.deliveryDate ? formatDateVN(row.deliveryDate) : 'Chưa đặt hạn giao'}
                                    </span>
                                  </span>
                                  {row.deliveryStatus === 'SOON' && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-900 text-[10px] font-bold whitespace-nowrap">
                                      ⏰ Sắp đến hạn giao
                                    </span>
                                  )}
                                  {row.deliveryStatus === 'OVERDUE' && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-rose-300 bg-rose-50 text-rose-800 text-[10px] font-bold whitespace-nowrap">
                                      ⚠️ Trễ giao
                                      {typeof row.daysToDelivery === 'number'
                                        ? ` (${Math.abs(row.daysToDelivery)} ngày)`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* CỘT 3: GIÁ TRỊ CHỐT (PO + PHÁT SINH) */}
                              <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums">
                                <p className="text-xs font-extrabold text-slate-900">
                                  {formatVND(row.totalGross)}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  NET: {formatVND(row.totalNet)}
                                </p>
                                {primaryEval && primaryEval.lockedTax.taxAmount > 0 && (
                                  <p className="text-[10px] text-slate-500">
                                    {primaryEval.lockedTax.mode === 'TNCN'
                                      ? `TNCN ${primaryEval.lockedTax.tncnRatePercent}%`
                                      : `VAT ${primaryEval.lockedTax.vatRatePercent}%`}
                                    : {formatVND(row.totalGross - row.totalNet)}
                                  </p>
                                )}
                              </td>

                              {/* CỘT 4: ĐÃ THANH TOÁN / CÒN LẠI */}
                              <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums">
                                <p className="text-xs font-bold text-emerald-700">
                                  {formatVND(row.paidAmount)}
                                </p>
                                <p className="text-[11px] font-semibold text-slate-700 mt-0.5">
                                  Còn: {formatVND(row.remainingAmount)}
                                </p>
                                <div className="mt-1.5 w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-600"
                                    style={{ width: `${paidPct}%` }}
                                  />
                                </div>
                              </td>

                              {/* CỘT 5: HỒ SƠ ĐÍNH KÈM (KÉO THẢ TRỰC TIẾP TRÊN DÒNG) */}
                              <td className="py-2 px-2.5 border-r border-slate-200">
                                {renderDocCell(primaryEval)}
                              </td>

                              {/* CỘT 6: VIỆC TIẾP THEO (DUY NHẤT 1 NÚT MÀU ĐẬM TRÊN MỖI DÒNG) */}
                              <td className="py-2.5 px-3 text-right">
                                {row.nextActionKind !== 'NONE' ? (
                                  <div className="flex flex-col items-end gap-1">
                                    <button
                                      type="button"
                                      data-testid={`purchasing-next-action-${row.rowKey}`}
                                      onClick={row.onTriggerNextAction}
                                      className={`w-full px-2.5 py-2 rounded-lg text-[11px] font-bold shadow-xs cursor-pointer transition-colors text-center leading-tight ${row.nextActionBtnClass}`}
                                    >
                                      {row.nextActionLabel}
                                    </button>
                                    {row.nextActionSubtext && (
                                      <p
                                        className="text-[10px] text-slate-500 text-right line-clamp-2 max-w-[180px]"
                                        title={row.nextActionSubtext}
                                      >
                                        {row.nextActionSubtext}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex flex-col items-end gap-1">
                                    <span className="text-[11px] font-semibold text-slate-500">
                                      {row.waitingLabel}
                                    </span>
                                    {primaryPo && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setShowFullListView(false);
                                          setDirectIsCreatingNew(false);
                                          setDirectSelectedPoId(primaryPo.id);
                                          setThreeTabMode('PO');
                                          setOpenedFormMode('PO');
                                        }}
                                        className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                                      >
                                        Xem hồ sơ
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>

                            {/* CÁC DÒNG CON KHI BẤM XỔ NHÓM (PO GỐC, PO PHỤ 1, PHỤ LỤC PHÁT SINH) */}
                            {isExpandable &&
                              isExpanded &&
                              row.memberEvals.map((subEval, subIdx) => {
                                const subTag =
                                  subIdx === 0 ? 'PO Gốc' : `PO Phụ ${subIdx}`;
                                const subInlineAdds = (subEval.po.inlineAddendums ?? []).filter(
                                  (a) => a.status !== 'CANCELLED'
                                );
                                return (
                                  <React.Fragment key={subEval.po.id}>
                                    <tr className="bg-slate-50/90 hover:bg-slate-100/70 align-top">
                                      <td className="py-2 pl-9 pr-3 border-r border-slate-200">
                                        <div className="flex items-center gap-1.5">
                                          <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-bold whitespace-nowrap">
                                            {subTag}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setShowFullListView(false);
                                              setDirectIsCreatingNew(false);
                                              setDirectSelectedPoId(subEval.po.id);
                                              setThreeTabMode('PO');
                                              setOpenedFormMode('PO');
                                            }}
                                            className="font-mono text-[11px] font-bold text-blue-800 hover:underline cursor-pointer"
                                          >
                                            {subEval.po.poNumber}
                                          </button>
                                        </div>
                                        <p className="text-[10px] text-slate-500 mt-0.5">
                                          Ngày PO: {subEval.po.poDate ? formatDateVN(subEval.po.poDate) : '—'}
                                        </p>
                                      </td>
                                      <td className="py-2 px-3 border-r border-slate-200">
                                        <p className="text-[11px] text-slate-800 line-clamp-2">
                                          {subEval.po.workScope || '—'}
                                        </p>
                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                          <span>
                                            Hạn: {subEval.deliveryDate ? formatDateVN(subEval.deliveryDate) : '—'}
                                          </span>
                                          {subEval.deliveryStatus === 'SOON' && (
                                            <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-900 font-bold">
                                              ⏰ Sắp đến hạn giao
                                            </span>
                                          )}
                                          {subEval.deliveryStatus === 'OVERDUE' && (
                                            <span className="px-1 py-0.2 rounded bg-rose-100 text-rose-800 font-bold">
                                              ⚠️ Trễ giao
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="py-2 px-3 border-r border-slate-200 text-right tabular-nums">
                                        <p className="text-[11px] font-bold text-slate-900">
                                          {formatVND(subEval.lockedTax.grandTotal)}
                                        </p>
                                        <p className="text-[10px] text-slate-500">
                                          NET: {formatVND(subEval.lockedTax.netAmount)}
                                        </p>
                                      </td>
                                      <td className="py-2 px-3 border-r border-slate-200 text-right tabular-nums">
                                        <p className="text-[11px] font-semibold text-emerald-700">
                                          {formatVND(subEval.paidAmount)}
                                        </p>
                                        <p className="text-[10px] text-slate-600">
                                          Còn: {formatVND(subEval.remainingAmount)}
                                        </p>
                                      </td>
                                      <td className="py-2 px-2.5 border-r border-slate-200">
                                        {renderDocCell(subEval)}
                                      </td>
                                      <td className="py-2 px-3 text-right">
                                        {subEval.nextActionKind !== 'NONE' ? (
                                          <button
                                            type="button"
                                            onClick={subEval.onTriggerNextAction}
                                            className={`w-full px-2 py-1.5 rounded-md text-[10px] font-bold cursor-pointer ${subEval.nextActionBtnClass}`}
                                          >
                                            {subEval.nextActionLabel}
                                          </button>
                                        ) : (
                                          <span className="text-[10px] text-slate-500 font-semibold">
                                            {subEval.waitingLabel}
                                          </span>
                                        )}
                                      </td>
                                    </tr>

                                    {subInlineAdds.map((add, addIdx) => (
                                      <tr
                                        key={add.id}
                                        className="bg-slate-50/60 text-[11px] text-slate-700"
                                      >
                                        <td className="py-1.5 pl-12 pr-3 border-r border-slate-200">
                                          <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 text-[10px] font-bold mr-1.5">
                                            PL Phát sinh {addIdx + 1}
                                          </span>
                                          <span className="font-mono font-semibold text-slate-800">
                                            {add.addendumPoNumber}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-3 border-r border-slate-200">
                                          {add.workScope}
                                        </td>
                                        <td className="py-1.5 px-3 border-r border-slate-200 text-right tabular-nums font-bold">
                                          {formatVND(add.totalAmount)}
                                          <span className="block text-[10px] font-normal text-slate-500">
                                            NET: {formatVND(add.preTaxAmount)}
                                          </span>
                                        </td>
                                        <td
                                          colSpan={2}
                                          className="py-1.5 px-3 border-r border-slate-200 text-[10px] text-slate-500"
                                        >
                                          Ngày lập: {add.createdDate ? formatDateVN(add.createdDate) : '—'} · Trạng thái: {add.status}
                                        </td>
                                        <td className="py-1.5 px-3 text-right text-[10px] text-slate-500">
                                          Gộp vào {subEval.po.poNumber}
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
          )}

          {/* ==================================================================== */}
          {/* MODE A: GAME UI GRADIENT BANNER CARDS (DEFAULT VIEW CHO CÁC VAI TRÒ KHÁC) */}
          {/* ==================================================================== */}
          {!isPurchasingFlatView && openedFormMode === 'NONE' && (
            <div data-testid="po-3tab-cards-grid" className="no-print space-y-3">
              {/* TAB 1 BANNER GRID: ĐẶT HÀNG PO */}
              {threeTabMode === 'PO' &&
                (activeNonCancelledPos.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-3">
                    <FileText className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có đơn đặt hàng (PO) nào trong dự án
                    </p>
                    <p className="text-xs text-slate-500">
                      Bấm nút &ldquo;+ Tạo PO mới&rdquo; để lập đơn đặt hàng chuẩn Nikkoh.
                    </p>
                    {canStrictEditOrDeletePo && (
                      <button
                        type="button"
                        onClick={() => {
                          setDirectIsCreatingNew(true);
                          setDirectSelectedPoId(null);
                          setOpenedFormMode('PO');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Tạo PO mới</span>
                      </button>
                    )}
                  </div>
                ) : visiblePoGridDisplayCards.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-8 text-center space-y-2.5">
                    <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                    <p className="text-sm font-extrabold text-emerald-900">
                      Không còn thẻ PO nào đang chờ xử lý
                    </p>
                    <button
                      type="button"
                      onClick={() => setOnlyPendingCards(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      Hiển thị tất cả thẻ PO
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                    {(() => {
                      const renderPoGridCard = (
                        cardItem: (typeof visiblePoGridDisplayCards)[number],
                        isInsideSharedMergeFrame: boolean
                      ) => {
                        const glowPalette = cardItem.normalizedVendor
                          ? vendorGlowPaletteByKey.get(cardItem.normalizedVendor)
                          : undefined;
                        const isMergeCandidate = isInsideSharedMergeFrame || Boolean(glowPalette);
                        const isBeingDragged = draggingMergeCard?.cardKey === cardItem.cardKey;
                        const isValidDropTarget = Boolean(
                          draggingMergeCard &&
                            draggingMergeCard.cardKey !== cardItem.cardKey &&
                            draggingMergeCard.normalizedVendor === cardItem.normalizedVendor
                        );
                        const isHoveredDropTarget =
                          isValidDropTarget && dragOverMergeCardKey === cardItem.cardKey;

                        const cardPoIds =
                          cardItem.kind === 'MERGED_GROUP'
                            ? cardItem.pos.map((p) => p.id)
                            : [cardItem.po.id];
                        const cardPartnerLabel =
                          cardItem.kind === 'MERGED_GROUP'
                            ? cardItem.pos[0].partnerName
                            : cardItem.po.partnerName;

                        const dragHandlers =
                          canDragMergePo && isMergeCandidate
                            ? {
                                draggable: true,
                                onDragStart: (e: React.DragEvent<HTMLElement>) => {
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', cardItem.cardKey);
                                  setDraggingMergeCard({
                                    cardKey: cardItem.cardKey,
                                    normalizedVendor: cardItem.normalizedVendor,
                                    poIds: cardPoIds,
                                    partnerLabel: cardPartnerLabel,
                                  });
                                },
                                onDragOver: (e: React.DragEvent<HTMLElement>) => {
                                  if (
                                    draggingMergeCard &&
                                    draggingMergeCard.cardKey !== cardItem.cardKey &&
                                    draggingMergeCard.normalizedVendor === cardItem.normalizedVendor
                                  ) {
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverMergeCardKey !== cardItem.cardKey) {
                                      setDragOverMergeCardKey(cardItem.cardKey);
                                    }
                                  }
                                },
                                onDragLeave: (e: React.DragEvent<HTMLElement>) => {
                                  if (
                                    dragOverMergeCardKey === cardItem.cardKey &&
                                    !e.currentTarget.contains(e.relatedTarget as Node | null)
                                  ) {
                                    setDragOverMergeCardKey(null);
                                  }
                                },
                                onDrop: (e: React.DragEvent<HTMLElement>) => {
                                  if (
                                    draggingMergeCard &&
                                    draggingMergeCard.cardKey !== cardItem.cardKey &&
                                    draggingMergeCard.normalizedVendor === cardItem.normalizedVendor
                                  ) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleMergePoSets(
                                      draggingMergeCard.poIds,
                                      cardPoIds,
                                      cardItem.normalizedVendor
                                    );
                                    suppressCardClickUntilRef.current = Date.now() + 300;
                                    setDraggingMergeCard(null);
                                    setDragOverMergeCardKey(null);
                                  }
                                },
                                onDragEnd: () => {
                                  setDraggingMergeCard(null);
                                  setDragOverMergeCardKey(null);
                                },
                                onTouchStart: (e: React.TouchEvent<HTMLElement>) =>
                                  scheduleTouchMergeDrag(e, {
                                    cardKey: cardItem.cardKey,
                                    normalizedVendor: cardItem.normalizedVendor,
                                    poIds: cardPoIds,
                                    partnerLabel: cardPartnerLabel,
                                  }),
                                onTouchMove: (e: React.TouchEvent<HTMLElement>) =>
                                  cancelScheduledTouchMergeDrag(e),
                                onTouchEnd: () => cancelScheduledTouchMergeDrag(),
                                onTouchCancel: () => cancelScheduledTouchMergeDrag(),
                              }
                            : {};

                        const openSinglePoForm = (targetPo: PurchaseOrder) => {
                          if (Date.now() < suppressCardClickUntilRef.current) return;
                          setDirectIsCreatingNew(false);
                          setDirectPrefillContractor(null);
                          setDirectPrefillProposal(null);
                          setDirectSelectedPoId(targetPo.id);
                          setDirectSelectedDnttId(null);
                          setOpenedFormMode('PO');
                        };

                        // ── CASE 1: MERGED HORIZONTAL SPLIT CARD (PO GỐC + PO PHỤ 1, PO PHỤ 2...) ──
                        if (cardItem.kind === 'MERGED_GROUP') {
                          const groupPos = cardItem.pos;
                          const rootPo = groupPos[0];
                          const groupCombinedTotal = groupPos.reduce(
                            (acc, p) => acc + getPoCardFinancials(p).totalAmount,
                            0
                          );
                          const groupCombinedInstallments = groupPos.reduce(
                            (acc, p) =>
                              acc +
                              Math.max(
                                1,
                                (p.installments ?? []).length ||
                                  paymentRequests.filter((pr) => pr.poId === p.id).length
                              ),
                            0
                          );

                          const groupAlertLabel =
                            groupPos.map((p) => getPoCardAlertLabel(p)).find((lbl) => lbl !== null) ??
                            null;

                          return (
                            <div
                              key={cardItem.cardKey}
                              data-testid={`po-merged-split-card-${cardItem.groupId}`}
                              data-merge-card-key={cardItem.cardKey}
                              data-merge-vendor={cardItem.normalizedVendor}
                              {...dragHandlers}
                              className={`relative w-full rounded-2xl shadow-lg border text-white overflow-hidden transition-all bg-gradient-to-br from-slate-800/85 via-slate-700/80 to-slate-900/85 backdrop-blur-md ${
                                isHoveredDropTarget
                                  ? 'border-2 border-dashed border-amber-300 ring-4 ring-amber-400 scale-[1.02] z-20'
                                  : isValidDropTarget
                                  ? 'border-2 border-dashed border-amber-300/90 ring-2 ring-amber-400/70'
                                  : groupAlertLabel
                                  ? 'border-2 border-rose-400 ring-2 ring-rose-500/80 shadow-[0_0_20px_rgba(244,63,94,0.3)]'
                                  : 'border-white/25 shadow-[0_6px_20px_rgba(15,23,42,0.28)]'
                              } ${isBeingDragged ? 'opacity-60 scale-[0.98]' : ''} ${
                                canDragMergePo && isMergeCandidate
                                  ? 'cursor-grab active:cursor-grabbing'
                                  : ''
                              }`}
                            >
                              {/* Drop target active overlay */}
                              {isHoveredDropTarget && (
                                <div className="pointer-events-none absolute inset-0 z-30 bg-amber-400/20 backdrop-blur-[1px] flex items-center justify-center p-4">
                                  <span className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg border-2 border-white">
                                    🧲 Thả vào đây để gộp thành PO PHỤ {groupPos.length}
                                  </span>
                                </div>
                              )}

                              {/* Top Merged Header Bar: 2 clear rows so full vendor name is never cut mid-word */}
                              <div className="relative z-10 px-4 py-3 bg-gradient-to-r from-slate-900/80 via-slate-800/70 to-slate-900/80 border-b border-white/15 space-y-2">
                                {/* Row 1: Badge left + Gold Total & Split right */}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/65 text-[10px] font-black text-amber-200 tracking-wide shrink-0">
                                    <Layers className="w-3 h-3 shrink-0" />
                                    <span>ĐÃ GỘP {groupPos.length} PO</span>
                                  </span>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_3px_0_#92400e] rounded-xl px-2.5 sm:px-3 py-1 flex items-center gap-1.5">
                                      <span
                                        title={`Tổng ${groupCombinedInstallments} đợt thanh toán`}
                                        className="w-5 h-5 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border border-sky-100 text-white text-[10px] font-black flex items-center justify-center tabular-nums shrink-0"
                                      >
                                        {groupCombinedInstallments}
                                      </span>
                                      <span className="text-xs sm:text-sm font-black text-slate-950 tabular-nums whitespace-nowrap">
                                        {formatVndCard(groupCombinedTotal)}
                                      </span>
                                    </div>
                                    {canDragMergePo && (
                                      <button
                                        type="button"
                                        data-testid={`po-split-all-btn-${cardItem.groupId}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleSplitPoFromGroup(cardItem.groupId);
                                        }}
                                        title="Tách nhóm thành các thẻ PO riêng"
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-rose-600 border border-white/25 text-[11px] font-extrabold text-white transition-colors cursor-pointer whitespace-nowrap"
                                      >
                                        <Unlink className="w-3 h-3 shrink-0" />
                                        <span>Tách</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Row 2: Full Vendor Name (line-clamp-2, never squished beside buttons) */}
                                <h3 className="text-sm sm:text-base font-black text-white leading-snug line-clamp-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]">
                                  {rootPo.partnerName}
                                </h3>
                              </div>

                            {/* Horizontal Split Sub-Cards (PO GỐC, PO PHỤ 1, PO PHỤ 2...) */}
                            <div className="relative z-10 divide-y divide-white/20">
                              {groupPos.map((subPo, subIdx) => {
                                const subFin = getPoCardFinancials(subPo);
                                const subPaidPct =
                                  subFin.totalAmount > 0
                                    ? Math.min(
                                        100,
                                        Math.round((subFin.paidAmount / subFin.totalAmount) * 100)
                                      )
                                    : 0;
                                const subIsCompleted =
                                  isPoSettledOrCancelled(subPo, paymentRequests) ||
                                  (subFin.totalAmount > 0 && subFin.remainingAmount === 0);
                                const subIsOverdue =
                                  !subIsCompleted &&
                                  (subFin.isDue ||
                                    (Boolean(subPo.endDate) && subPo.endDate! < todayIsoStr));
                                const subIsPendingApproval =
                                  !subIsCompleted && !subPo.directorApproval;
                                const subExecPct = getPoExecutionProgress(subPo, subPaidPct);
                                const subInstallmentCount = Math.max(
                                  1,
                                  (subPo.installments ?? []).length ||
                                    paymentRequests.filter((pr) => pr.poId === subPo.id).length
                                );
                                const isRootBand = subIdx === 0;
                                const bandBgClass = isRootBand
                                  ? subIsCompleted
                                    ? 'bg-gradient-to-br from-emerald-900/80 via-slate-800/85 to-slate-900/85 hover:from-emerald-800/80'
                                    : 'bg-gradient-to-br from-slate-800/85 via-slate-700/80 to-slate-900/85 hover:from-slate-700/85'
                                  : 'bg-gradient-to-br from-purple-900/80 via-slate-800/85 to-slate-900/85 hover:from-purple-800/80';

                                const subRibbonClass = subIsOverdue
                                  ? 'bg-gradient-to-r from-rose-500/90 via-red-500/85 to-rose-400/80'
                                  : !isRootBand
                                  ? 'bg-gradient-to-r from-purple-500/85 via-fuchsia-500/80 to-slate-700/70'
                                  : subIsCompleted
                                  ? 'bg-gradient-to-r from-emerald-500/85 via-teal-500/80 to-slate-700/70'
                                  : subIsPendingApproval
                                  ? 'bg-gradient-to-r from-amber-500/90 via-orange-400/80 to-amber-400/70'
                                  : 'bg-gradient-to-r from-sky-500/85 via-blue-500/75 to-slate-700/70';

                                const subStatusText = subIsOverdue
                                  ? 'Trễ hạn / Đến hạn TT'
                                  : subIsCompleted
                                  ? 'Hoàn thành · Đủ TT'
                                  : subIsPendingApproval
                                  ? isPurchaseOrderInPrStage(subPo, paymentRequests)
                                    ? 'Chờ lập PO'
                                    : 'Chờ duyệt PO'
                                  : 'Đang thực hiện';

                                const subAlertLabel = getPoCardAlertLabel(subPo);

                                return (
                                  <div
                                    key={subPo.id}
                                    role="button"
                                    tabIndex={0}
                                    data-testid={`po-tab-card-${subPo.id}`}
                                    onClick={() => openSinglePoForm(subPo)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        openSinglePoForm(subPo);
                                      }
                                    }}
                                    className={`relative p-3.5 transition-colors cursor-pointer space-y-2 ${bandBgClass}`}
                                  >
                                    {subAlertLabel && (
                                      <span
                                        data-testid={`po-alert-corner-badge-${subPo.id}`}
                                        className="pointer-events-none absolute top-0 right-0 z-20 bg-rose-600 text-white text-xs font-extrabold px-2.5 py-1 rounded-bl-xl rounded-tr-xl shadow animate-pulse"
                                      >
                                        {subAlertLabel}
                                      </span>
                                    )}
                                    {/* Sub-PO header row: PO GỐC / PO PHỤ N + PO Number + Per-item Tách button */}
                                    <div
                                      className={`flex items-center justify-between gap-2 ${
                                        subAlertLabel ? 'pr-36' : ''
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                                        <span
                                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black tracking-wide shrink-0 ${
                                            isRootBand
                                              ? 'bg-sky-400 text-slate-950 border border-sky-200'
                                              : 'bg-fuchsia-400 text-slate-950 border border-fuchsia-200'
                                          }`}
                                        >
                                          {isRootBand ? 'PO GỐC' : `PO PHỤ ${subIdx}`}
                                        </span>
                                        <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                          {subPo.poNumber}
                                        </span>
                                      </div>

                                      {canDragMergePo && groupPos.length >= 3 && !isRootBand && (
                                        <button
                                          type="button"
                                          data-testid={`po-split-item-btn-${subPo.id}`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSplitPoFromGroup(cardItem.groupId, subPo.id);
                                          }}
                                          title={`Tách ${subPo.poNumber} ra thành thẻ riêng`}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950/60 hover:bg-rose-600 border border-white/20 text-[10px] font-bold text-slate-100 cursor-pointer shrink-0 transition-colors"
                                        >
                                          <Unlink className="w-2.5 h-2.5" />
                                          <span>Tách</span>
                                        </button>
                                      )}
                                    </div>

                                    {/* Sub-PO Colored Ribbon */}
                                    <div className="-ml-3.5 pr-2">
                                      <div
                                        className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-3.5 pr-3.5 py-0.5 shadow-sm border-y border-r border-white/20 ${subRibbonClass}`}
                                      >
                                        <span className="text-[11px] font-extrabold text-white truncate">
                                          {subStatusText}
                                          {subPo.workScope ? ` · ${subPo.workScope}` : ''}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Sub-PO Bottom Metrics + 3D Golden Value Button */}
                                    <div className="flex flex-wrap items-end justify-between gap-2 pt-0.5">
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <div className="w-12 h-12 rounded-xl border-2 border-amber-400 bg-slate-900/75 flex flex-col items-center justify-center px-0.5">
                                          <Gauge className="w-3 h-3 text-amber-300 shrink-0" />
                                          <span className="text-[11px] font-black text-white tabular-nums leading-tight">
                                            {subExecPct}%
                                          </span>
                                          <span className="text-[7px] font-bold text-amber-200/90 leading-none">
                                            Tiến độ
                                          </span>
                                        </div>
                                        <div className="w-12 h-12 rounded-xl border-2 border-emerald-400 bg-slate-900/75 flex flex-col items-center justify-center px-0.5">
                                          <Wallet className="w-3 h-3 text-emerald-300 shrink-0" />
                                          <span className="text-[11px] font-black text-white tabular-nums leading-tight">
                                            {subPaidPct}%
                                          </span>
                                          <span className="text-[7px] font-bold text-emerald-200/90 leading-none">
                                            Đã trả
                                          </span>
                                        </div>
                                        <div className="w-12 h-12 rounded-xl border-2 border-sky-400 bg-slate-900/75 flex flex-col items-center justify-center px-0.5">
                                          <Calendar className="w-3 h-3 text-sky-300 shrink-0" />
                                          <span className="text-[10px] font-black text-white tabular-nums leading-tight">
                                            {formatShortDayMonth(subPo.endDate)}
                                          </span>
                                          <span className="text-[7px] font-bold text-sky-200/90 leading-none">
                                            Hạn giao
                                          </span>
                                        </div>
                                      </div>

                                      <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_3px_0_#92400e] rounded-xl px-3 py-1.5 flex items-center gap-1.5 shrink-0">
                                        <span
                                          title={`${subInstallmentCount} đợt thanh toán`}
                                          className="w-5 h-5 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border border-sky-100 text-white text-[10px] font-black flex items-center justify-center tabular-nums shrink-0"
                                        >
                                          {subInstallmentCount}
                                        </span>
                                        <span className="text-xs sm:text-sm font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap">
                                          {formatVndCard(subFin.totalAmount)}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      // ── CASE 2: SINGLE PO CARD (WITH SYNCED PULSING GLOW & DRAG-DROP WHEN SAME VENDOR >= 2) ──
                      const item = cardItem.po;
                      const cardFin = getPoCardFinancials(item);
                      const paidPct =
                        cardFin.totalAmount > 0
                          ? Math.min(
                              100,
                              Math.round((cardFin.paidAmount / cardFin.totalAmount) * 100)
                            )
                          : 0;
                      const isAddendum =
                        Boolean(item.isAddendum) || Boolean(item.parentPoId);
                      const isCompleted =
                        isPoSettledOrCancelled(item, paymentRequests) ||
                        (cardFin.totalAmount > 0 && cardFin.remainingAmount === 0);
                      const isOverdue =
                        !isCompleted &&
                        (cardFin.isDue ||
                          (Boolean(item.endDate) && item.endDate! < todayIsoStr));
                      const isPendingApproval = !isCompleted && !item.directorApproval;
                      const execPct = getPoExecutionProgress(item, paidPct);
                      const installmentCount = Math.max(
                        1,
                        (item.installments ?? []).length ||
                          paymentRequests.filter((pr) => pr.poId === item.id).length
                      );

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md'
                        : isCompleted
                        ? 'bg-gradient-to-br from-emerald-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md'
                        : 'bg-gradient-to-br from-slate-800/85 via-slate-700/80 to-slate-900/85 backdrop-blur-md';

                      const defaultBorderClass = 'border border-white/25';

                      const ribbonClass = isOverdue
                        ? 'bg-gradient-to-r from-rose-500/90 via-red-500/85 to-rose-400/80'
                        : isAddendum
                        ? 'bg-gradient-to-r from-purple-500/85 via-fuchsia-500/80 to-slate-700/70'
                        : isCompleted
                        ? 'bg-gradient-to-r from-emerald-500/85 via-teal-500/80 to-slate-700/70'
                        : isPendingApproval
                        ? 'bg-gradient-to-r from-amber-500/90 via-orange-400/80 to-amber-400/70'
                        : 'bg-gradient-to-r from-sky-500/85 via-blue-500/75 to-slate-700/70';

                      const poCreator = item.createdById
                        ? users?.find((u) => u.id === item.createdById)
                        : undefined;
                      const isDirectorDraftWaitingRoles =
                        !item.directorApproval &&
                        poCreator?.role === 'SUPER_ADMIN' &&
                        (!item.requesterSignature || !item.contractApprovedForPrint);
                      const statusText = isOverdue
                        ? 'Trễ hạn / Đến hạn TT'
                        : isCompleted
                        ? 'Hoàn thành · Đủ TT'
                        : isDirectorDraftWaitingRoles
                        ? 'Chờ Purchasing & Kế toán kiểm tra ký xác nhận'
                        : isPendingApproval
                        ? isPurchaseOrderInPrStage(item, paymentRequests)
                          ? 'Chờ lập PO'
                          : 'Chờ duyệt PO'
                        : 'Đang thực hiện';

                      const poAlertLabel = getPoCardAlertLabel(item);

                      return (
                        <div
                          key={cardItem.cardKey}
                          role="button"
                          tabIndex={0}
                          data-testid={`po-tab-card-${item.id}`}
                          data-merge-card-key={cardItem.cardKey}
                          data-merge-vendor={cardItem.normalizedVendor}
                          {...dragHandlers}
                          onClick={() => openSinglePoForm(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openSinglePoForm(item);
                            }
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden transition-all flex flex-col justify-between gap-2 ${bannerBgClass} ${
                            isHoveredDropTarget
                              ? 'border-dashed border-amber-300 ring-4 ring-amber-400 scale-[1.02] z-20'
                              : isValidDropTarget
                              ? 'border-dashed border-amber-300/90 ring-2 ring-amber-400/70'
                              : poAlertLabel
                              ? 'border-rose-400 ring-2 ring-rose-500 shadow-[0_0_22px_rgba(244,63,94,0.4)]'
                              : defaultBorderClass
                          } ${isBeingDragged ? 'opacity-55 scale-[0.98]' : 'hover:scale-[1.01] active:scale-[0.99]'} ${
                            canDragMergePo && isMergeCandidate
                              ? 'cursor-grab active:cursor-grabbing'
                              : 'cursor-pointer'
                          }`}
                        >
                          {/* Pulsing Top-Right Corner Alert Badge for Pending/Actionable PO */}
                          {poAlertLabel && (
                            <span
                              data-testid={`po-alert-corner-badge-${item.id}`}
                              className="pointer-events-none absolute top-0 right-0 z-20 bg-rose-600 text-white text-xs font-extrabold px-2.5 py-1 rounded-bl-xl rounded-tr-xl shadow animate-pulse"
                            >
                              {poAlertLabel}
                            </span>
                          )}

                          {/* Active Drop Target Overlay */}
                          {isHoveredDropTarget && (
                            <div className="pointer-events-none absolute inset-0 z-30 bg-amber-400/20 backdrop-blur-[1px] flex items-center justify-center p-4">
                              <span className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg border-2 border-white">
                                🧲 Thả vào đây để gộp 2 PO cùng NCC
                              </span>
                            </div>
                          )}

                          {/* Glossy top sheen highlight */}
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Row: PO Code + Addendum Badge */}
                          <div className={`relative z-10 space-y-1 ${poAlertLabel ? 'pt-3' : ''}`}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                  {item.poNumber}
                                </span>
                                {isAddendum && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black tracking-wide text-amber-200">
                                    <Sparkles className="w-3 h-3 shrink-0" />
                                    <span>PO PHÁT SINH</span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {item.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Status + Work Scope */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {statusText}
                                {item.workScope ? ` · ${item.workScope}` : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles (Left) + 3D Golden Value Button (Right) */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            {/* 3 Rounded Square Stat Tiles */}
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Gauge className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {execPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Tiến độ
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {formatShortDayMonth(item.endDate)}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  Hạn giao
                                </span>
                              </div>
                            </div>

                            {/* 3D Embossed Golden Value Button */}
                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`${installmentCount} đợt thanh toán`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {installmentCount}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(cardFin.totalAmount)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                      };

                      return visiblePoRenderBlocks.map((block) => {
                        if (block.kind === 'SAME_VENDOR_GROUP') {
                          return (
                            <div
                              key={`same-vendor-merge-frame:${block.vendorKey}`}
                              data-testid={`po-same-vendor-group-${block.vendorKey}`}
                              className="col-span-full relative pt-3.5"
                            >
                              {/* Glowing pulsing dashed amber perimeter frame (separate layer so inner cards remain 100% crisp & non-faded) */}
                              <div className="pointer-events-none absolute inset-0 top-2.5 rounded-3xl border-2 border-dashed border-amber-400 bg-amber-50/80 ring-4 ring-amber-400/40 animate-pulse" />
                              {/* Prominent top-border badge */}
                              <div className="relative z-20 flex justify-center -mt-3.5 mb-2 px-3">
                                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-amber-400 via-orange-400 to-amber-500 text-slate-950 text-[11px] sm:text-xs font-black tracking-wide shadow-md border-2 border-white">
                                  ⚡ CÙNG NHÀ CUNG CẤP · Kéo 1 thẻ chồng lên thẻ kia để gộp
                                </span>
                              </div>
                              {/* Crisp un-faded inner cards */}
                              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-4 px-3 pb-3 items-start">
                                {block.items.map((item) => renderPoGridCard(item, true))}
                              </div>
                            </div>
                          );
                        }
                        return renderPoGridCard(block.item, false);
                      });
                    })()}

                    {/* Floating Mobile Touch Drag Ghost Pill */}
                    {touchDragGhost && (
                      <div
                        className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-full px-3.5 py-2 rounded-xl bg-amber-400 text-slate-950 border-2 border-white shadow-2xl text-xs font-black whitespace-nowrap"
                        style={{ left: touchDragGhost.x, top: touchDragGhost.y - 12 }}
                      >
                        🧲 Kéo gộp: {touchDragGhost.partnerLabel}
                      </div>
                    )}
                  </div>
                ))}

              {/* TAB 2 BANNER GRID: HỢP ĐỒNG */}
              {threeTabMode === 'CONTRACT' &&
                (activeNonCancelledPos.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-2">
                    <FileSignature className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có Hợp đồng thầu phụ / nhà cung cấp nào
                    </p>
                    <p className="text-xs text-slate-500">
                      Hợp đồng sẽ tự động liên kết ngay khi tạo PO ở tab ĐẶT HÀNG PO.
                    </p>
                  </div>
                ) : visibleContractCards.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-8 text-center space-y-2.5">
                    <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                    <p className="text-sm font-extrabold text-emerald-900">
                      Không còn Hợp đồng nào đang chờ xử lý
                    </p>
                    <button
                      type="button"
                      onClick={() => setOnlyPendingCards(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      Hiển thị tất cả Hợp đồng
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {visibleContractCards.map((item) => {
                      const cardFin = getPoCardFinancials(item);
                      const paidPct =
                        cardFin.totalAmount > 0
                          ? Math.min(
                              100,
                              Math.round((cardFin.paidAmount / cardFin.totalAmount) * 100)
                            )
                          : 0;
                      const fin = computePoFinancials(item);
                      const isAddendum =
                        Boolean(item.isAddendum) || Boolean(item.parentPoId);
                      const rev = getEffectiveContractReviewStatus(item);
                      const hasSignedScan = Boolean(item.contractCustomText);
                      const isContractCompleted =
                        item.contractStatus === 'COMPLETED' ||
                        Boolean(item.skipContract) ||
                        (!fin.needsContract &&
                          !doesPoRequirePendingContractAction(item, paymentRequests));
                      const isReturned = rev === 'RETURNED_TO_PURCHASING';
                      const isApprovedPrint =
                        rev === 'APPROVED_FOR_PRINT' || Boolean(item.contractApprovedForPrint);
                      const milestones = item.installments ?? [];
                      const installmentCount = Math.max(1, milestones.length);
                      const contractStepPct = isContractCompleted
                        ? 100
                        : isApprovedPrint || hasSignedScan
                        ? 75
                        : isReturned
                        ? 25
                        : 40;

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md border border-white/25'
                        : isContractCompleted
                        ? 'bg-gradient-to-br from-emerald-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md border border-white/25'
                        : 'bg-gradient-to-br from-slate-800/85 via-slate-700/80 to-slate-900/85 backdrop-blur-md border border-white/25';

                      const ribbonClass = isReturned
                        ? 'bg-gradient-to-r from-rose-500/90 via-red-500/85 to-rose-400/80'
                        : isAddendum
                        ? 'bg-gradient-to-r from-purple-500/85 via-fuchsia-500/80 to-slate-700/70'
                        : isContractCompleted
                        ? 'bg-gradient-to-r from-emerald-500/85 via-teal-500/80 to-slate-700/70'
                        : isApprovedPrint || hasSignedScan
                        ? 'bg-gradient-to-r from-sky-500/85 via-blue-500/75 to-slate-700/70'
                        : 'bg-gradient-to-r from-amber-500/90 via-orange-400/80 to-amber-400/70';

                      const contractStatusText =
                        item.contractStatus === 'COMPLETED'
                          ? 'Đã ký · Hoàn tất'
                          : !fin.needsContract
                          ? 'Miễn lập HĐ'
                          : hasSignedScan
                          ? 'Bản scan đã tải'
                          : 'Chờ soạn & upload bản ký';

                      const contractDateDisplay = item.contractCompletedAt
                        ? formatShortDayMonth(item.contractCompletedAt.slice(0, 10))
                        : formatShortDayMonth(item.endDate);

                      const contractAlertLabel = getContractCardAlertLabel(item);

                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`contract-tab-card-${item.id}`}
                          onClick={() => {
                            setDirectIsCreatingNew(false);
                            setDirectPrefillContractor(null);
                            setDirectPrefillProposal(null);
                            setDirectSelectedPoId(item.id);
                            setDirectSelectedDnttId(null);
                            setOpenedFormMode('CONTRACT');
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all flex flex-col justify-between gap-2 ${bannerBgClass} ${
                            contractAlertLabel
                              ? 'ring-2 ring-rose-500 border-rose-400 shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                              : ''
                          }`}
                        >
                          {contractAlertLabel && (
                            <span
                              data-testid={`contract-alert-corner-badge-${item.id}`}
                              className="pointer-events-none absolute top-0 right-0 z-20 bg-rose-600 text-white text-xs font-extrabold px-2.5 py-1 rounded-bl-xl rounded-tr-xl shadow animate-pulse"
                            >
                              {contractAlertLabel}
                            </span>
                          )}
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Left: Contract Code + PO Code + Partner Name */}
                          <div className={`relative z-10 space-y-1 ${contractAlertLabel ? 'pt-3' : ''}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                {item.contractNumber || `HĐ · ${item.poNumber}`}
                              </span>
                              <span className="text-[10px] font-bold text-slate-300 font-mono">
                                PO: {item.poNumber}
                              </span>
                              {isAddendum && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black text-amber-200">
                                  <Sparkles className="w-3 h-3 shrink-0" />
                                  <span>PO PHÁT SINH</span>
                                </span>
                              )}
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {item.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Contract Status + Scope */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {contractStatusText}
                                {item.workScope ? ` · ${item.workScope}` : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles + 3D Golden Value Button */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <FileSignature className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {contractStepPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Hợp đồng
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {contractDateDisplay}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  {item.contractCompletedAt ? 'Ngày ký' : 'Hạn giao'}
                                </span>
                              </div>
                            </div>

                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`${installmentCount} đợt thanh toán`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {installmentCount}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(cardFin.totalAmount)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}

              {/* TAB 3 BANNER GRID: ĐNTT (TOÀN BỘ PHIẾU ĐNTT TRONG DỰ ÁN) */}
              {threeTabMode === 'DNTT' &&
                (allActiveDnttCards.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 md:p-12 text-center space-y-3">
                    <Receipt className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm md:text-base font-extrabold text-slate-800">
                      Chưa có phiếu Đề nghị thanh toán (ĐNTT) nào
                    </p>
                    <p className="text-xs text-slate-500">
                      Phiếu ĐNTT sẽ tự động sinh theo từng đợt thanh toán của PO hoặc Hợp đồng.
                    </p>
                    {directActivePo && onCreateAdHocPaymentRequest && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await onCreateAdHocPaymentRequest(
                            project.id,
                            directActivePo.id,
                            {
                              label: 'Đợt 1 — Thanh toán theo PO / Hợp đồng',
                              amount: computePoFinancials(directActivePo).totalAmount,
                            }
                          );
                          if (res.ok && res.paymentRequest) {
                            setDirectSelectedPoId(directActivePo.id);
                            setDirectSelectedDnttId(res.paymentRequest.id);
                            setOpenedFormMode('DNTT');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Tạo nhanh Phiếu ĐNTT</span>
                      </button>
                    )}
                  </div>
                ) : visibleDnttCards.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-8 text-center space-y-2.5">
                    <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                    <p className="text-sm font-extrabold text-emerald-900">
                      Không còn phiếu ĐNTT nào đang chờ xử lý
                    </p>
                    <button
                      type="button"
                      onClick={() => setOnlyPendingCards(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      Hiển thị tất cả phiếu ĐNTT
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {visibleDnttCards.map(({ pr, linkedPo }) => {
                      const isAddendum =
                        Boolean(linkedPo.isAddendum) || Boolean(linkedPo.parentPoId);
                      const dnttAmount = pr.actualPaymentAmount || pr.requestedAmount || 0;
                      const isPaid = pr.status === 'PAID';
                      const isReturned = Boolean(pr.returnedReason || pr.returnedAt) && !isPaid;
                      const isDirectorApproved = Boolean(pr.directorApproval);
                      const isAccountantApproved =
                        Boolean(pr.accountantApproval) ||
                        Boolean(pr.accountantApprovedForPrint);

                      const approvalPct = isPaid
                        ? 100
                        : isDirectorApproved
                        ? 80
                        : isAccountantApproved
                        ? 55
                        : isReturned
                        ? 15
                        : 30;
                      const paidPct = isPaid ? 100 : 0;
                      const orderNum = pr.installmentOrder || 1;

                      const bannerBgClass = isAddendum
                        ? 'bg-gradient-to-br from-purple-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md border border-white/25'
                        : isPaid
                        ? 'bg-gradient-to-br from-emerald-900/80 via-slate-800/85 to-slate-900/85 backdrop-blur-md border border-white/25'
                        : 'bg-gradient-to-br from-slate-800/85 via-slate-700/80 to-slate-900/85 backdrop-blur-md border border-white/25';

                      const ribbonClass = isReturned
                        ? 'bg-gradient-to-r from-rose-500/90 via-red-500/85 to-rose-400/80'
                        : isPaid
                        ? 'bg-gradient-to-r from-emerald-500/85 via-teal-500/80 to-slate-700/70'
                        : isDirectorApproved
                        ? 'bg-gradient-to-r from-sky-500/85 via-blue-500/75 to-slate-700/70'
                        : isAddendum
                        ? 'bg-gradient-to-r from-purple-500/85 via-fuchsia-500/80 to-slate-700/70'
                        : 'bg-gradient-to-r from-amber-500/90 via-orange-400/80 to-amber-400/70';

                      const dnttStatusText = isPaid
                        ? 'Đã chi'
                        : isReturned
                        ? 'Kế toán trả về'
                        : isDirectorApproved
                        ? 'GĐ đã duyệt · Chờ chi'
                        : isAccountantApproved
                        ? 'Chờ Giám đốc duyệt'
                        : 'Chờ Kế toán kiểm tra';

                      const dnttAlertLabel = getDnttCardAlertLabel(pr);

                      return (
                        <button
                          key={pr.id}
                          type="button"
                          data-testid={`dntt-card-${pr.id}`}
                          onClick={() => {
                            setDirectIsCreatingNew(false);
                            setDirectSelectedPoId(pr.poId);
                            setDirectSelectedDnttId(pr.id);
                            setOpenedFormMode('DNTT');
                          }}
                          className={`group relative w-full text-left rounded-2xl p-4 shadow-lg border-2 text-white overflow-hidden cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all flex flex-col justify-between gap-2 ${bannerBgClass} ${
                            dnttAlertLabel
                              ? 'ring-2 ring-rose-500 border-rose-400 shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                              : ''
                          }`}
                        >
                          {dnttAlertLabel && (
                            <span
                              data-testid={`dntt-alert-corner-badge-${pr.id}`}
                              className="pointer-events-none absolute top-0 right-0 z-20 bg-rose-600 text-white text-xs font-extrabold px-2.5 py-1 rounded-bl-xl rounded-tr-xl shadow animate-pulse"
                            >
                              {dnttAlertLabel}
                            </span>
                          )}
                          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/12 to-transparent" />

                          {/* Top Left: ĐNTT Code + PO Code + Beneficiary Name */}
                          <div className={`relative z-10 space-y-1 ${dnttAlertLabel ? 'pt-3' : ''}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold font-mono tracking-wider text-sky-200 tabular-nums">
                                {pr.requestNumber}
                              </span>
                              <span className="text-[10px] font-bold text-slate-300 font-mono">
                                PO: {linkedPo.poNumber}
                              </span>
                              {isAddendum && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-400/30 border border-purple-200/70 text-[10px] font-black text-amber-200">
                                  <Sparkles className="w-3 h-3 shrink-0" />
                                  <span>PO PHÁT SINH</span>
                                </span>
                              )}
                            </div>
                            <h3 className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2 drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]">
                              {pr.beneficiaryName || pr.partnerName || linkedPo.partnerName}
                            </h3>
                          </div>

                          {/* Horizontal Colored Ribbon: Status + Installment Description */}
                          <div className="relative z-10 -ml-4 my-1.5 pr-2">
                            <div
                              className={`inline-flex items-center gap-1.5 max-w-full rounded-r-full pl-4 pr-4 py-1 shadow-md border-y border-r border-white/25 ${ribbonClass}`}
                            >
                              <span className="text-[11px] sm:text-xs font-extrabold text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                                {dnttStatusText}
                                {pr.installmentLabel
                                  ? ` · ${pr.installmentLabel}`
                                  : linkedPo.workScope
                                  ? ` · ${linkedPo.workScope}`
                                  : ''}
                              </span>
                            </div>
                          </div>

                          {/* Bottom Row: 3 Square Stat Tiles + 3D Golden Value Button */}
                          <div className="relative z-10 flex flex-wrap items-end justify-between gap-2.5 pt-1">
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-14 h-14 rounded-xl border-2 border-amber-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Gauge className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {approvalPct}%
                                </span>
                                <span className="text-[8px] font-bold text-amber-200/90 leading-none">
                                  Duyệt
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-emerald-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Wallet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {paidPct}%
                                </span>
                                <span className="text-[8px] font-bold text-emerald-200/90 leading-none">
                                  Đã trả
                                </span>
                              </div>
                              <div className="w-14 h-14 rounded-xl border-2 border-sky-400 bg-slate-900/75 shadow-inner flex flex-col items-center justify-center px-1">
                                <Calendar className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                <span className="text-xs font-black text-white tabular-nums leading-tight mt-0.5">
                                  {formatShortDayMonth(isPaid && pr.paidDate ? pr.paidDate : pr.requestDate)}
                                </span>
                                <span className="text-[8px] font-bold text-sky-200/90 leading-none">
                                  {isPaid ? 'Đã chi' : 'Ngày lập'}
                                </span>
                              </div>
                            </div>

                            <div className="bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 border-2 border-amber-200 shadow-[0_4px_0_#92400e] rounded-xl px-3.5 py-2 flex items-center gap-2 shrink-0 group-hover:brightness-105 transition-all">
                              <span
                                title={`Đợt ${orderNum}`}
                                className="w-6 h-6 rounded-full bg-gradient-to-b from-sky-400 to-blue-700 border-2 border-sky-100 shadow-sm text-white text-[11px] font-black flex items-center justify-center tabular-nums shrink-0"
                              >
                                {orderNum}
                              </span>
                              <span className="text-sm sm:text-base font-black text-slate-950 tabular-nums tracking-tight whitespace-nowrap drop-shadow-[0_1px_0_rgba(255,255,255,0.65)]">
                                {formatVndCard(dnttAmount)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
            </div>
          )}

          {/* ==================================================================== */}
          {/* MODE B: OPENED STANDARD A4 FORM (CHỈ HIỆN KHI BẤM VÀO THẺ / TẠO MỚI) */}
          {/* ==================================================================== */}
          {openedFormMode !== 'NONE' && (
            <div className="space-y-3">
              {/* ================= THANH HEADER MÀU XANH NAVY: 4 TAB CHÍNH (ĐÃ XÓA TAB PHÁT SINH & PHỤ LỤC) ================= */}
              <div className="no-print rounded-2xl overflow-hidden shadow-md border border-slate-800 bg-white">
                <div
                  data-testid="direct-po-navy-4tab-header"
                  className="bg-slate-900 text-white px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 py-0.5">
                    <button
                      type="button"
                      data-testid="po-back-to-cards-btn"
                      onClick={handleCloseOpenedForm}
                      className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                    >
                      <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                      <span>{isPurchasingFlatView ? 'Bảng PO' : 'Quay lại'}</span>
                    </button>

                    {(
                      [
                        {
                          id: 'PO' as const,
                          label: 'ĐƠN ĐẶT HÀNG (PO)',
                          badge:
                            directSiblingPos.filter((p) => p.isAddendum).length > 0
                              ? `+${directSiblingPos.filter((p) => p.isAddendum).length} PS`
                              : undefined,
                          activeClass: 'bg-white text-slate-950 border-white shadow-sm',
                          icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
                        },
                        {
                          id: 'CONTRACT' as const,
                          label: 'HỢP ĐỒNG & PHỤ LỤC',
                          badge:
                            (directPackageSummary?.variationCount ?? 0) > 0
                              ? `${directPackageSummary!.variationCount} PL/PS`
                              : undefined,
                          activeClass: 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm',
                          icon: <FileSignature className="w-3.5 h-3.5 shrink-0" />,
                        },
                        {
                          id: 'DNTT' as const,
                          label: 'PHIẾU ĐNTT',
                          badge:
                            directPoDntts.length > 0
                              ? `${directPoDntts.length} đợt`
                              : undefined,
                          activeClass: 'bg-emerald-500 text-white border-emerald-400 shadow-sm',
                          icon: <Receipt className="w-3.5 h-3.5 shrink-0" />,
                        },
                        {
                          id: 'HISTORY' as const,
                          label: 'LỊCH SỬ THANH TOÁN & ĐÍNH KÈM',
                          badge: (() => {
                            const paidCnt = (directActivePo?.installments ?? []).filter(
                              (i) => i.isPaid
                            ).length;
                            const fileCnt =
                              (directActivePo ? contractDocVault[directActivePo.id]?.files?.length ?? 0 : 0) +
                              (directActivePo?.quotationFileUrl ? 1 : 0) +
                              (directActivePo?.partnerIdCardFrontUrl ? 1 : 0) +
                              (directActivePo?.partnerIdCardBackUrl ? 1 : 0);
                            if (paidCnt > 0 && fileCnt > 0) return `${paidCnt} chi · ${fileCnt} tệp`;
                            if (paidCnt > 0) return `${paidCnt} đợt chi`;
                            if (fileCnt > 0) return `${fileCnt} tệp`;
                            return undefined;
                          })(),
                          activeClass: 'bg-indigo-600 text-white border-indigo-400 shadow-sm',
                          icon: <History className="w-3.5 h-3.5 shrink-0" />,
                        },
                      ] as const
                    ).map((tab) => {
                      const isActive = openedFormMode === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          data-testid={`direct-po-tab-${tab.id.toLowerCase()}`}
                          onClick={() => {
                            if (tab.id !== 'HISTORY') {
                              setThreeTabMode(tab.id);
                            }
                            setOpenedFormMode(tab.id);
                          }}
                          className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] sm:text-xs font-extrabold border transition-colors cursor-pointer whitespace-nowrap ${
                            isActive
                              ? tab.activeClass
                              : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-700 hover:text-white'
                          }`}
                        >
                          {tab.icon}
                          <span>{tab.label}</span>
                          {tab.badge && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                                isActive ? 'bg-black/15 text-current' : 'bg-slate-700 text-slate-200'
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
                    onClick={handleCloseOpenedForm}
                    aria-label="Đóng cửa sổ chi tiết PO"
                    className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white border border-slate-700 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* ================= THANH CHỌN NGANG HÀNG TRỰC DIỆN: PO GỐC | PO PHÁT SINH 01 | ➕ TẠO PO PHÁT SINH ================= */}
                {directActivePo && !directIsCreatingNew && (
                  <div
                    data-testid="direct-po-sibling-switcher-bar"
                    className="bg-slate-50 border-t border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-1">
                      {(() => {
                        let varIndex = 0;
                        return (directSiblingPos.length > 0 ? directSiblingPos : [directActivePo]).map(
                          (sib) => {
                            const isVar = Boolean(sib.isAddendum);
                            if (isVar) varIndex += 1;
                            const isCurrent = sib.id === directActivePo.id;
                            const sibFin = resolvePoLockedTaxBreakdown(sib);
                            const sibTotal = sib.finalSettlementAmount || sibFin.grandTotal;
                            const isSibApproved = Boolean(sib.directorApproval);
                            return (
                              <button
                                key={sib.id}
                                type="button"
                                data-testid={`direct-sibling-po-btn-${sib.id}`}
                                onClick={() => {
                                  setDirectIsCreatingNew(false);
                                  setDirectSelectedPoId(sib.id);
                                  setDirectSelectedDnttId(null);
                                }}
                                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer whitespace-nowrap ${
                                  isCurrent
                                    ? isVar
                                      ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                                      : 'bg-slate-900 text-white border-slate-900 shadow-xs'
                                    : isVar
                                    ? 'bg-orange-50 text-orange-900 border-orange-200 hover:bg-orange-100'
                                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                {isVar ? (
                                  <Zap className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <Package className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>
                                  {isVar
                                    ? `PO Phát sinh ${String(varIndex).padStart(2, '0')}`
                                    : 'PO Gốc'}
                                </span>
                                <span className="opacity-85 font-semibold">
                                  ({getShortPoCodeLabel(sib.poNumber)} · {formatVndCard(sibTotal)})
                                </span>
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    isSibApproved ? 'bg-emerald-400' : 'bg-amber-400'
                                  }`}
                                  title={isSibApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                                />
                              </button>
                            );
                          }
                        );
                      })()}

                      {(canStrictEditOrDeletePo ||
                        currentUser.role === 'PURCHASING' ||
                        currentUser.role === 'SUPER_ADMIN') &&
                        onUpsertPurchaseOrder && (
                          <button
                            type="button"
                            data-testid="direct-create-variation-po-btn"
                            disabled={creatingDirectVariationBusy}
                            onClick={() => void handleQuickCreateDirectVariationPo()}
                            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-orange-400 bg-orange-50 hover:bg-orange-100 text-orange-800 text-[11px] font-extrabold cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {creatingDirectVariationBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" />
                            )}
                            <span>➕ Tạo PO Phát sinh</span>
                          </button>
                        )}
                    </div>

                    {directPackageSummary && (
                      <div className="shrink-0 flex items-center gap-2 text-[11px]">
                        <span className="hidden xl:inline text-slate-500 font-semibold">
                          Tổng gói ({directPackageSummary.siblings.length} PO):{' '}
                          <strong className="text-slate-900 tabular-nums">
                            {formatVndCard(directPackageSummary.combinedTotal)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setThreeTabMode('CONTRACT');
                            setOpenedFormMode('CONTRACT');
                            openLiquidationEditorForPo(directActivePo);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold cursor-pointer whitespace-nowrap"
                        >
                          <ScrollText className="w-3.5 h-3.5" />
                          <span>Biên bản Thanh lý (Gộp)</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* TAB 1 FORM: Direct Inline-Editable Official Nikkoh PO A4 Form */}
              {openedFormMode === 'PO' && (
                <div className="space-y-2.5">
                  {isPurchasingFlatView && (
                    <div className="no-print rounded-xl border border-slate-200 bg-white px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-700">
                        Hỗ trợ lập PO nhanh:
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryPriceQuery(
                              directActivePo?.partnerName ||
                                directPrefillContractor?.name ||
                                directPrefillProposal?.partnerName ||
                                ''
                            );
                            setShowHistoryPricesModal(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5 text-slate-600" />
                          <span>Gợi ý đơn giá cũ từ các dự án trước</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCccdTargetPoId(directActivePo?.id ?? null);
                            setCccdNumberInput(directActivePo?.partnerIdCard || '');
                            setCccdFullName(directActivePo?.partnerName || '');
                            setCccdDob(directActivePo?.partnerDob || '');
                            setCccdAddress(directActivePo?.partnerAddress || '');
                            setCccdTaxCode(directActivePo?.partnerTaxCode || '');
                            setCccdScanStatus(null);
                            setShowCccdLookupModal(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer"
                        >
                          <ScanLine className="w-3.5 h-3.5 text-slate-600" />
                          <span>Scan CCCD tự tra MST cá nhân</span>
                        </button>
                      </div>
                    </div>
                  )}
                  {currentUser.role === 'SUPER_ADMIN' &&
                    directActivePo &&
                    !directActivePo.directorApproval &&
                    directActivePo.status !== 'CANCELLED' &&
                    users?.find((u) => u.id === directActivePo.createdById)?.role !==
                      'SUPER_ADMIN' &&
                    !canDirectorApprovePoNow(directActivePo, currentUser) && (
                      <div
                        data-testid="po-director-waiting-prior-lock"
                        className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-950 flex items-center gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>
                          {!isPoSubmittedForApproval(directActivePo)
                            ? '🔒 Khóa quy trình 4 bước: PO đang là Bản nháp — Chờ Purchasing ký chốt & Kế toán xác nhận hồ sơ trước khi Giám đốc phê duyệt.'
                            : '🔒 Khóa quy trình 4 bước: Chờ Kế toán kiểm tra & xác nhận hồ sơ PO trước khi hiện nút Phê duyệt / Trả lại của Giám đốc.'}
                        </span>
                      </div>
                    )}
                  {currentUser.role === 'SUPER_ADMIN' &&
                    directActivePo &&
                    !directActivePo.directorApproval &&
                    directActivePo.status !== 'CANCELLED' &&
                    users?.find((u) => u.id === directActivePo.createdById)?.role ===
                      'SUPER_ADMIN' &&
                    (!directActivePo.requesterSignature ||
                      !directActivePo.contractApprovedForPrint) && (
                      <div
                        data-testid="po-director-created-waiting-roles"
                        className="no-print rounded-xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-xs font-bold text-sky-950 flex items-center gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-sky-700 shrink-0" />
                        <span>
                          Chờ Purchasing &amp; Kế toán kiểm tra ký xác nhận (Giám đốc vẫn có thể Phê duyệt trước ở ô 4 bên dưới).
                        </span>
                      </div>
                    )}
                <EditablePoA4Sheet
                  project={project}
                  po={directActivePo}
                  prefillContractor={directPrefillContractor}
                  prefillProposal={directPrefillProposal}
                  currentUser={currentUser}
                  users={users}
                  partnerDirectory={partnerDirectory}
                  companyLogoUrl={companyLogoUrl}
                  canEdit={currentUser.role === 'SUPER_ADMIN' || canStrictEditOrDeletePo || canManage}
                  onSavePo={async (payload) => {
                    if (!onUpsertPurchaseOrder) {
                      return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
                    }
                    const res = await onUpsertPurchaseOrder(project.id, payload);
                    if (res.ok && res.purchaseOrder) {
                      setDirectIsCreatingNew(false);
                      setDirectPrefillContractor(null);
                      setDirectPrefillProposal(null);
                      setDirectSelectedPoId(res.purchaseOrder.id);
                    }
                    return res;
                  }}
                  onCompletePo={
                    onCompletePurchaseOrder
                      ? (poId) => onCompletePurchaseOrder(project.id, poId)
                      : undefined
                  }
                  onApprovePoTier={
                    onApprovePurchaseOrderTier &&
                    (currentUser.role !== 'SUPER_ADMIN' ||
                      (directActivePo !== null &&
                        (canDirectorApprovePoNow(directActivePo, currentUser) ||
                          users?.find((u) => u.id === directActivePo.createdById)?.role ===
                            'SUPER_ADMIN')))
                      ? (poId, tier) => onApprovePurchaseOrderTier(project.id, poId, tier)
                      : undefined
                  }
                  onAccountantConfirmPo={
                    onAccountantApproveContractPrint
                      ? (poId) => onAccountantApproveContractPrint(project.id, poId)
                      : undefined
                  }
                  onReturnPo={
                    onRequestPoMissingInfo
                      ? (poId, reason) =>
                          onRequestPoMissingInfo(project.id, poId, ['OTHER'], reason)
                      : undefined
                  }
                  onGoToContractTab={(poId) => {
                    setDirectIsCreatingNew(false);
                    setDirectSelectedPoId(poId);
                    setThreeTabMode('CONTRACT');
                    setOpenedFormMode('CONTRACT');
                  }}
                />
                </div>
              )}

              {/* TAB 2 FORM: Kéo thả chứng từ 4 nhóm + Bỏ qua sang ĐNTT + Thanh lý HĐ + Contract Template Editor */}
              {openedFormMode === 'CONTRACT' && (() => {
                const targetPoForVault = directActivePo;
                const vaultDebtInfo = targetPoForVault ? getPoContractDocDebtInfo(targetPoForVault) : null;
                const vaultEntry = targetPoForVault ? contractDocVault[targetPoForVault.id] : undefined;
                const handleUploadFilesToVault = async (
                  files: File[],
                  category: ContractDocCategory
                ) => {
                  if (!targetPoForVault || files.length === 0) return;
                  const catMeta =
                    CONTRACT_DOC_CATEGORIES.find((c) => c.id === category) ??
                    CONTRACT_DOC_CATEGORIES[0];
                  setIsUploadingContractDocs(true);
                  setContractDocAiStatus(
                    `Đang tải lên ${files.length} tệp vào nhóm "${catMeta.shortLabel}"...`
                  );

                  const newItems: ContractDocVaultItem[] = [];
                  const uploadErrors: string[] = [];

                  for (let i = 0; i < files.length; i += 1) {
                    const file = files[i];
                    const res = await uploadFileToNikkohStorage(file, catMeta.folder, project.id);
                    if (res.ok && res.publicUrl) {
                      newItems.push({
                        id: `cdoc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        category,
                        fileName: res.fileName || file.name,
                        fileUrl: res.publicUrl,
                        mimeType: file.type || 'application/octet-stream',
                        size: file.size,
                        uploadedAt: new Date().toISOString(),
                        uploadedByName: currentUser.name,
                      });
                    } else {
                      uploadErrors.push(`${file.name}: ${res.error || 'Lỗi upload'}`);
                    }
                  }

                  if (newItems.length > 0) {
                    const prevEntry = contractDocVault[targetPoForVault.id] ?? { files: [] };
                    const nextEntry: ContractDocVaultPoEntry = {
                      ...prevEntry,
                      files: [...newItems, ...(prevEntry.files ?? [])],
                    };
                    const saveRes = await persistContractDocVault({
                      ...contractDocVault,
                      [targetPoForVault.id]: nextEntry,
                    });
                    if (!saveRes.ok && saveRes.error) {
                      uploadErrors.push(saveRes.error);
                    } else {
                      setFeedback({
                        type: 'ok',
                        text: `Đã lưu ${newItems.length} chứng từ vào "${catMeta.shortLabel}".`,
                      });
                    }
                  }

                  if (uploadErrors.length > 0) {
                    setFeedback({
                      type: 'err',
                      text: uploadErrors.join(' · '),
                    });
                  }

                  // AI Extraction for Signed Contract / Payment Request files
                  if (
                    category === 'SIGNED_CONTRACT' ||
                    category === 'PAYMENT_REQUEST' ||
                    category === 'ACCEPTANCE'
                  ) {
                    try {
                      let mergedContractNo = targetPoForVault.contractNumber || '';
                      let mergedPartner = targetPoForVault.partnerName || '';
                      let mergedTotal = computePoFinancials(targetPoForVault).totalAmount;
                      let mergedRequested = 0;
                      let mergedBankAcc = targetPoForVault.bankAccountNumber || '';
                      let mergedBankName = targetPoForVault.bankName || '';
                      let mergedHolder =
                        targetPoForVault.bankAccountHolder || targetPoForVault.partnerName || '';
                      const notes: string[] = [];

                      for (let i = 0; i < files.length; i += 1) {
                        const f = files[i];
                        setContractDocAiStatus(
                          `AI đang bóc tách dữ liệu từ ${f.name} (${i + 1}/${files.length})...`
                        );
                        const parsed = await extractQuotationFromFile(f, f.name);
                        if (!parsed.ok || !parsed.data) continue;
                        const d = parsed.data;
                        if (d.refCode) mergedContractNo = d.refCode;
                        if (d.partnerName) mergedPartner = d.partnerName;
                        if (d.totalAmount > 0) {
                          if (d.totalAmount >= mergedTotal) mergedTotal = d.totalAmount;
                          mergedRequested = d.totalAmount;
                        }
                        if (d.bankAccountNumber) mergedBankAcc = d.bankAccountNumber;
                        if (d.bankName) mergedBankName = d.bankName;
                        if (d.bankAccountHolder) mergedHolder = d.bankAccountHolder;
                        if (d.notes) notes.push(d.notes);
                      }

                      if (
                        mergedRequested > 0 ||
                        mergedBankAcc ||
                        mergedContractNo !== (targetPoForVault.contractNumber || '')
                      ) {
                        setContractDocExtracted({
                          poId: targetPoForVault.id,
                          contractNumber: mergedContractNo,
                          partnerName: mergedPartner,
                          contractTotalAmount: mergedTotal,
                          requestedAmount: mergedRequested,
                          bankAccountNumber: mergedBankAcc,
                          bankName: mergedBankName,
                          beneficiaryName: mergedHolder,
                          note: notes.join(' · '),
                        });
                      }
                    } catch {
                      // Non-blocking AI extraction fallback
                    }
                  }

                  setIsUploadingContractDocs(false);
                  setContractDocAiStatus('');
                };

                const handleRemoveVaultFile = async (fileId: string) => {
                  if (!targetPoForVault) return;
                  const prevEntry = contractDocVault[targetPoForVault.id];
                  if (!prevEntry) return;
                  const nextEntry: ContractDocVaultPoEntry = {
                    ...prevEntry,
                    files: (prevEntry.files ?? []).filter((f) => f.id !== fileId),
                  };
                  await persistContractDocVault({
                    ...contractDocVault,
                    [targetPoForVault.id]: nextEntry,
                  });
                  setFeedback({ type: 'ok', text: 'Đã xóa tệp chứng từ khỏi hồ sơ.' });
                };

                const handleDeferToDnttNow = async () => {
                  if (!targetPoForVault) return;
                  const prevEntry = contractDocVault[targetPoForVault.id] ?? { files: [] };
                  await persistContractDocVault({
                    ...contractDocVault,
                    [targetPoForVault.id]: {
                      ...prevEntry,
                      deferredToDnttAt: new Date().toISOString(),
                      deferredByName: currentUser.name,
                    },
                  });
                  if (onSkipLinkedContract && !targetPoForVault.skipContract) {
                    await onSkipLinkedContract(
                      project.id,
                      targetPoForVault.id,
                      'Tạm bỏ qua để lập ĐNTT gấp — nợ chứng từ gốc HĐ/NT'
                    );
                  }
                  setFeedback({
                    type: 'ok',
                    text: 'Đã chuyển sang Tab ĐNTT. Cảnh báo "⚠️ Nợ chứng từ HĐ/NT" sẽ nhắc liên tục tới khi upload đủ hồ sơ gốc.',
                  });
                  setThreeTabMode('DNTT');
                  setOpenedFormMode('DNTT');
                };

                const handleOpenLiquidationEditor = () => {
                  if (!targetPoForVault) return;
                  openLiquidationEditorForPo(targetPoForVault);
                };

                const transferToDnttFn = async (extracted: {
                  contractNumber: string;
                  partnerName: string;
                  contractTotalAmount: number;
                  requestedAmount: number;
                  bankAccountNumber: string;
                  bankName: string;
                  beneficiaryName: string;
                  note: string;
                }) => {
                  if (!targetPoForVault) return { ok: false, error: 'Chưa chọn gói PO.' };
                  if (onUpdateLinkedContract && extracted.contractNumber) {
                    await onUpdateLinkedContract(project.id, targetPoForVault.id, {
                      contractNumber: extracted.contractNumber,
                    });
                  }
                  const existingDntt =
                    paymentRequests.find(
                      (pr) => pr.poId === targetPoForVault.id && pr.status !== 'PAID'
                    ) ?? paymentRequests.find((pr) => pr.poId === targetPoForVault.id);
                  if (existingDntt && onUpsertPaymentRequest) {
                    const res = await onUpsertPaymentRequest(project.id, existingDntt.id, {
                      contractNumber: extracted.contractNumber || existingDntt.contractNumber,
                      partnerName: extracted.partnerName || existingDntt.partnerName,
                      contractTotalAmount:
                        extracted.contractTotalAmount || existingDntt.contractTotalAmount,
                      requestedAmount:
                        extracted.requestedAmount || existingDntt.requestedAmount,
                      actualPaymentAmount:
                        extracted.requestedAmount || existingDntt.actualPaymentAmount,
                      bankAccountNumber:
                        extracted.bankAccountNumber || existingDntt.bankAccountNumber,
                      bankName: extracted.bankName || existingDntt.bankName,
                      beneficiaryName:
                        extracted.beneficiaryName || existingDntt.beneficiaryName,
                      note: extracted.note || existingDntt.note,
                    });
                    if (res.ok) {
                      setDirectSelectedDnttId(existingDntt.id);
                      setFeedback({
                        type: 'ok',
                        text: `Đã tự động điền dữ liệu từ chứng từ vào Phiếu ĐNTT của ${targetPoForVault.partnerName}!`,
                      });
                    }
                    return res;
                  }
                  if (onCreateAdHocPaymentRequest) {
                    const res = await onCreateAdHocPaymentRequest(project.id, targetPoForVault.id, {
                      label: `ĐNTT theo hồ sơ thầu phụ (${extracted.contractNumber || targetPoForVault.poNumber})`,
                      amount:
                        extracted.requestedAmount ||
                        computePoFinancials(targetPoForVault).totalAmount,
                      reason: extracted.note,
                    });
                    if (res.ok && res.paymentRequest) {
                      if (onUpsertPaymentRequest) {
                        await onUpsertPaymentRequest(project.id, res.paymentRequest.id, {
                          contractNumber:
                            extracted.contractNumber || targetPoForVault.contractNumber,
                          partnerName: extracted.partnerName || targetPoForVault.partnerName,
                          contractTotalAmount:
                            extracted.contractTotalAmount ||
                            computePoFinancials(targetPoForVault).totalAmount,
                          requestedAmount: extracted.requestedAmount,
                          actualPaymentAmount: extracted.requestedAmount,
                          bankAccountNumber: extracted.bankAccountNumber,
                          bankName: extracted.bankName,
                          beneficiaryName: extracted.beneficiaryName,
                          note: extracted.note,
                        });
                      }
                      setDirectSelectedDnttId(res.paymentRequest.id);
                      setFeedback({
                        type: 'ok',
                        text: `Đã tạo và điền tự động Phiếu ĐNTT cho ${targetPoForVault.partnerName}!`,
                      });
                    }
                    return res;
                  }
                  return {
                    ok: false,
                    error: 'PO này chưa có đợt ĐNTT — hãy lưu PO có đợt thanh toán trước.',
                  };
                };

                const isDirectorReadOnly = currentUser.role === 'SUPER_ADMIN';
                const missingStatusParts: string[] = [];
                if (vaultDebtInfo) {
                  if (vaultDebtInfo.missingLabels.length > 0) {
                    missingStatusParts.push(...vaultDebtInfo.missingLabels);
                  } else {
                    if (!vaultDebtInfo.hasSignedContract) missingStatusParts.push('HĐ / Báo giá đã ký');
                    if (!vaultDebtInfo.hasAcceptance) missingStatusParts.push('BB Nghiệm thu');
                  }
                }
                const directorHasCompleteDocs = Boolean(
                  vaultDebtInfo && vaultDebtInfo.hasSignedContract && vaultDebtInfo.hasAcceptance && !vaultDebtInfo.hasDebt
                );

                const handleSaveQuickContractAddendum = async () => {
                  const anchor = directRootPackagePo ?? targetPoForVault;
                  if (!anchor || !onUpsertPurchaseOrder) return;
                  if (!inlineContractAddendumScope.trim() || inlineContractAddendumPreTax === 0) {
                    setFeedback({
                      type: 'err',
                      text: 'Vui lòng nhập nội dung và giá trị phát sinh (khác 0) cho Phụ lục Hợp đồng.',
                    });
                    return;
                  }
                  setSavingInlineContractAddendum(true);
                  try {
                    const isLab = anchor.partnerType === 'LABOR';
                    const siblings = getPackageSiblingPos(anchor);
                    const nextIdx = siblings.filter((p) => p.isAddendum).length + 1;
                    const baseNumClean = (anchor.poNumber || 'PO').replace(/-PS\d+$/i, '');
                    const nextPoNumber = `${baseNumClean}-PS${String(nextIdx).padStart(2, '0')}`;
                    const todayIso = new Date().toISOString().slice(0, 10);
                    const absPre = Math.abs(inlineContractAddendumPreTax);
                    const sign = inlineContractAddendumPreTax < 0 ? -1 : 1;
                    const locked = calculateLockedPoTaxBreakdown({
                      baseAmount: absPre,
                      partnerType: anchor.partnerType,
                      vatRatePercent: isLab ? 0 : inlineContractAddendumVat,
                      tncnRatePercent: isLab ? resolveLaborTncnRateForPo(anchor) : 0,
                    });
                    const signedTotal = sign * locked.grandTotal;
                    const res = await onUpsertPurchaseOrder(project.id, {
                      poNumber: nextPoNumber,
                      poDate: todayIso,
                      partnerType: anchor.partnerType,
                      partnerCode: anchor.partnerCode || '',
                      partnerName: anchor.partnerName,
                      partnerAttention: anchor.partnerAttention || '',
                      partnerAddress: anchor.partnerAddress || '',
                      partnerEmail: anchor.partnerEmail || '',
                      partnerMobile: anchor.partnerMobile || '',
                      partnerTaxCode: anchor.partnerTaxCode || '',
                      partnerRepName: anchor.partnerRepName || '',
                      partnerRepTitle: anchor.partnerRepTitle || '',
                      partnerDob: anchor.partnerDob || '',
                      partnerIdCard: anchor.partnerIdCard || '',
                      partnerIdCardDate: anchor.partnerIdCardDate || '',
                      partnerIdCardPlace: anchor.partnerIdCardPlace || '',
                      partnerIdCardFrontUrl: anchor.partnerIdCardFrontUrl || '',
                      partnerIdCardBackUrl: anchor.partnerIdCardBackUrl || '',
                      refText: `Phụ lục / Phát sinh từ ${anchor.contractNumber || anchor.poNumber}`,
                      workScope: inlineContractAddendumScope.trim(),
                      preTaxAmount: inlineContractAddendumPreTax,
                      vatPercent: isLab ? 0 : inlineContractAddendumVat,
                      contractNumber: anchor.contractNumber
                        ? `${anchor.contractNumber}-PL${String(nextIdx).padStart(2, '0')}`
                        : nextPoNumber,
                      bankAccountNumber: anchor.bankAccountNumber || '',
                      bankName: anchor.bankName || '',
                      bankAccountHolder: anchor.bankAccountHolder || anchor.partnerName,
                      startDate: todayIso,
                      endDate: anchor.endDate || todayIso,
                      warrantyMode: anchor.warrantyMode || 'NONE',
                      warrantyRetentionPercent: anchor.warrantyRetentionPercent || 0,
                      warrantyMonths: anchor.warrantyMonths || 0,
                      isAddendum: true,
                      parentPoId: anchor.id,
                      linkedContractorId: anchor.linkedContractorId,
                      installments: [
                        {
                          id: `pl-inst-${Date.now()}`,
                          label: 'Đợt 1 - Thanh toán Phụ lục phát sinh (100%)',
                          percent: 100,
                          amount: signedTotal,
                          dueCondition: 'Sau nghiệm thu khối lượng phát sinh',
                          isPaid: false,
                        },
                      ],
                    });
                    if (!res.ok) {
                      setFeedback({
                        type: 'err',
                        text: res.error || 'Không thể lưu Phụ lục Hợp đồng phát sinh.',
                      });
                      return;
                    }
                    setInlineContractAddendumScope('');
                    setInlineContractAddendumPreTax(0);
                    setShowInlineContractAddendumForm(false);
                    setFeedback({
                      type: 'ok',
                      text: `Đã tạo Phụ lục phát sinh ${nextPoNumber} (${formatVND(signedTotal)}) và tự động cộng gộp vào Biên bản Thanh lý Hợp đồng.`,
                    });
                  } finally {
                    setSavingInlineContractAddendum(false);
                  }
                };

                return (
                <div className="space-y-3" data-testid="contract-tab-enhanced-wrapper">
                  {/* ================= 3 HỒ SƠ PHÁP LÝ TRONG TAB HỢP ĐỒNG & PHỤ LỤC (HĐ GỐC · PHỤ LỤC PHÁT SINH · BIÊN BẢN THANH LÝ GỘP) ================= */}
                  {targetPoForVault && directPackageSummary && (
                    <div
                      data-testid="contract-3pillar-legal-hub"
                      className="no-print grid grid-cols-1 lg:grid-cols-3 gap-3"
                    >
                      {/* CỘT 1: HỢP ĐỒNG GỐC */}
                      <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2.5 shadow-xs">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-900">
                              <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                              <span>1. Hợp đồng gốc</span>
                            </span>
                            <span className="text-[11px] font-extrabold text-slate-700 tabular-nums">
                              {formatVndCard(directPackageSummary.rootAmount)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Số HĐ: <strong className="text-slate-800">{directPackageSummary.rootPo.contractNumber || directPackageSummary.rootPo.poNumber}</strong>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const sheet = document.querySelector('[data-testid="contract-template-direct-sheet"], [data-testid="contract-director-readonly-sheet"]');
                              sheet?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <FileSignature className="w-3.5 h-3.5" />
                            <span>Soạn / In HĐ gốc</span>
                          </button>
                          {!isDirectorReadOnly && (
                            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-bold cursor-pointer">
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload scan HĐ</span>
                              <input
                                type="file"
                                multiple
                                accept=".pdf,.docx,.doc,image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const files = Array.from(e.target.files ?? []);
                                  e.target.value = '';
                                  if (files.length > 0) {
                                    void handleUploadFilesToVault(files, 'SIGNED_CONTRACT');
                                  }
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>

                      {/* CỘT 2: PHỤ LỤC HỢP ĐỒNG PHÁT SINH */}
                      <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-3.5 flex flex-col justify-between gap-2.5 shadow-xs">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-orange-950">
                              <Zap className="w-4 h-4 text-orange-600 shrink-0" />
                              <span>2. Phụ lục Hợp đồng phát sinh</span>
                            </span>
                            <span className="text-[11px] font-extrabold text-orange-700 tabular-nums">
                              {directPackageSummary.variationCount > 0
                                ? `+${directPackageSummary.variationCount} (${formatVndCard(directPackageSummary.variationAmount)})`
                                : '0 phát sinh'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1">
                            Soạn Phụ lục phát sinh (tự gắn với PO Gốc) hoặc tải bản scan PLHĐ đã ký.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!isDirectorReadOnly && onUpsertPurchaseOrder && (
                            <button
                              type="button"
                              data-testid="contract-toggle-inline-addendum-btn"
                              onClick={() => {
                                setInlineContractAddendumVat(
                                  targetPoForVault.partnerType === 'LABOR'
                                    ? 0
                                    : targetPoForVault.vatPercent || 8
                                );
                                setShowInlineContractAddendumForm((v) => !v);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Soạn Phụ lục phát sinh</span>
                            </button>
                          )}
                          {!isDirectorReadOnly && (
                            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-orange-300 bg-white hover:bg-orange-50 text-orange-900 text-[11px] font-bold cursor-pointer">
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload scan PLHĐ</span>
                              <input
                                type="file"
                                multiple
                                accept=".pdf,.docx,.doc,image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const files = Array.from(e.target.files ?? []);
                                  e.target.value = '';
                                  if (files.length > 0) {
                                    void handleInlineRowDocUpload(
                                      directPackageSummary.rootPo,
                                      files,
                                      'SIGNED_CONTRACT',
                                      '[PLHĐ]'
                                    );
                                  }
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>

                      {/* CỘT 3: BIÊN BẢN THANH LÝ HỢP ĐỒNG (CỘNG GỘP PO GỐC + TẤT CẢ PO PHÁT SINH) */}
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 flex flex-col justify-between gap-2.5 shadow-xs">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-indigo-950">
                              <ScrollText className="w-4 h-4 text-indigo-700 shrink-0" />
                              <span>3. Biên bản Thanh lý (Gộp)</span>
                            </span>
                            <span className="text-[11px] font-black text-indigo-800 tabular-nums">
                              {formatVndCard(directPackageSummary.combinedTotal)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1">
                            Tự cộng gộp PO Gốc + Phát sinh · Đã chi:{' '}
                            <strong className="text-emerald-700 tabular-nums">
                              {formatVndCard(directPackageSummary.totalPaid)}
                            </strong>{' '}
                            · Còn lại:{' '}
                            <strong className="text-slate-900 tabular-nums">
                              {formatVndCard(directPackageSummary.remainingAmount)}
                            </strong>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="contract-open-aggregated-liquidation-btn"
                            onClick={handleOpenLiquidationEditor}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <ScrollText className="w-3.5 h-3.5" />
                            <span>Soạn &amp; In BB Thanh lý</span>
                          </button>
                          {!isDirectorReadOnly && (
                            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-900 text-[11px] font-bold cursor-pointer">
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload scan Thanh lý</span>
                              <input
                                type="file"
                                multiple
                                accept=".pdf,.docx,.doc,image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const files = Array.from(e.target.files ?? []);
                                  e.target.value = '';
                                  if (files.length > 0) {
                                    void handleUploadFilesToVault(files, 'LIQUIDATION_OTHER');
                                  }
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* FORM SOẠN NHANH PHỤ LỤC HỢP ĐỒNG PHÁT SINH (MỞ TẠI CHỖ TRONG TAB HỢP ĐỒNG & PHỤ LỤC) */}
                  {showInlineContractAddendumForm && targetPoForVault && !isDirectorReadOnly && (
                    <div
                      data-testid="contract-inline-addendum-form"
                      className="no-print rounded-xl border-2 border-orange-300 bg-white p-4 shadow-sm space-y-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-black text-orange-950 flex items-center gap-1.5">
                          <Zap className="w-4 h-4 text-orange-600" />
                          <span>Soạn nhanh Phụ lục Hợp đồng / PO Phát sinh — {targetPoForVault.partnerName}</span>
                        </h4>
                        <button
                          type="button"
                          onClick={() => setShowInlineContractAddendumForm(false)}
                          className="p-1 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Nội dung hạng mục phát sinh / Phụ lục
                          </label>
                          <input
                            type="text"
                            value={inlineContractAddendumScope}
                            onChange={(e) => setInlineContractAddendumScope(e.target.value)}
                            placeholder="VD: Phát sinh thêm 15m2 vách kính cường lực theo hiện trạng..."
                            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:border-orange-500 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Giá trị trước thuế (VNĐ)
                          </label>
                          <CurrencyInput
                            value={inlineContractAddendumPreTax}
                            onChangeValue={(v) => setInlineContractAddendumPreTax(v)}
                            allowNegative
                            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            {targetPoForVault.partnerType === 'LABOR' ? 'TNCN (%)' : 'Thuế VAT (%)'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            disabled={targetPoForVault.partnerType === 'LABOR'}
                            value={
                              targetPoForVault.partnerType === 'LABOR'
                                ? resolveLaborTncnRateForPo(targetPoForVault)
                                : inlineContractAddendumVat
                            }
                            onChange={(e) => setInlineContractAddendumVat(Number(e.target.value) || 0)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShowInlineContractAddendumForm(false);
                            void handleQuickCreateDirectVariationPo();
                          }}
                          className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                        >
                          Hoặc mở Form A4 lập PO Phát sinh chi tiết (kế thừa 100% NCC/MST/STK) →
                        </button>
                        <button
                          type="button"
                          disabled={savingInlineContractAddendum}
                          onClick={() => void handleSaveQuickContractAddendum()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                        >
                          {savingInlineContractAddendum ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          <span>Lưu Phụ lục phát sinh</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* BẢNG TÓM TẮT CÁC PO GỐC & PO PHÁT SINH ĐANG GỘP TRONG HỢP ĐỒNG */}
                  {directPackageSummary && directPackageSummary.itemLines.length > 1 && (
                    <div className="no-print rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                        <span className="font-extrabold text-slate-800">
                          Danh mục PO Gốc &amp; Phụ lục / PO Phát sinh đã tự cộng gộp ({directPackageSummary.itemLines.length} mục)
                        </span>
                        <span className="font-black text-indigo-800 tabular-nums">
                          Tổng thanh lý: {formatVndCard(directPackageSummary.combinedTotal)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {directPackageSummary.itemLines.map((item) => (
                          <div
                            key={item.id}
                            className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                                  item.isVariation
                                    ? 'bg-orange-100 text-orange-800'
                                    : 'bg-slate-900 text-white'
                                }`}
                              >
                                {item.badge}
                              </span>
                              <span className="font-bold text-slate-900 shrink-0">{item.code}</span>
                              <span className="text-slate-600 truncate">{item.scope}</span>
                            </div>
                            <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                              {formatVndCard(item.totalAmount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {isDirectorReadOnly ? (
                    <>
                      {/* GIÁM ĐỐC (SUPER_ADMIN) — 1 THANH TRẠNG THÁI CHỈ ĐỌC NGẮN GỌN */}
                      {targetPoForVault && vaultDebtInfo && (
                        <div
                          data-testid="contract-director-readonly-status"
                          className={`no-print rounded-xl border px-3.5 py-2.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                            directorHasCompleteDocs
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : 'border-amber-300 bg-amber-50 text-amber-950'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {directorHasCompleteDocs ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            )}
                            <span>
                              {directorHasCompleteDocs
                                ? '✅ Đã đủ chứng từ gốc (Bản scan HĐ đã ký & BB Nghiệm thu)'
                                : `ℹ️ Tình trạng hồ sơ: Chờ Purchasing & Kế toán bổ sung bản scan ${
                                    missingStatusParts.length > 0
                                      ? missingStatusParts.join(' / ')
                                      : 'HĐ / Nghiệm thu'
                                  }`}
                            </span>
                          </span>
                          <span className="text-[11px] font-semibold opacity-80 whitespace-nowrap">
                            {vaultDebtInfo.files.length} tệp đính kèm · Chế độ xem chỉ đọc
                          </span>
                        </div>
                      )}

                      {/* DANH SÁCH FILE ĐÃ TẢI LÊN (CHỈ MỞ TỆP, KHÔNG CÓ UPLOAD/XÓA) */}
                      {targetPoForVault && vaultDebtInfo && vaultDebtInfo.files.length > 0 && (
                        <div
                          data-testid="contract-director-readonly-files"
                          className="no-print rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                        >
                          <p className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wide">
                            Chứng từ gốc đã lưu ({vaultDebtInfo.files.length} tệp)
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {vaultDebtInfo.files.map((f) => {
                              const catMeta = CONTRACT_DOC_CATEGORIES.find((c) => c.id === f.category);
                              return (
                                <div
                                  key={f.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="font-bold text-slate-900 truncate">{f.fileName}</p>
                                    <p className="text-[10px] text-slate-500 truncate">
                                      {catMeta ? catMeta.shortLabel : 'Chứng từ'}
                                      {f.uploadedByName ? ` · ${f.uploadedByName}` : ''}
                                    </p>
                                  </div>
                                  <a
                                    href={f.fileUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold shrink-0 whitespace-nowrap"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Mở tệp</span>
                                  </a>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                  {/* 1. KHU VỰC KÉO THẢ / UPLOAD 4 NHÓM CHỨNG TỪ GỐC THẦU PHỤ (ĐẶT TRƯỚC FORM SOẠN MẪU) */}
                  {targetPoForVault && vaultDebtInfo && (
                    <div className="rounded-2xl border-2 border-slate-300 bg-white shadow-sm overflow-hidden">
                      <div className="px-4 py-3 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-xs sm:text-sm font-black flex items-center gap-2">
                            <Upload className="w-4 h-4 text-amber-300 shrink-0" />
                            <span>Bộ Chứng Từ Gốc Thầu Phụ — {targetPoForVault.partnerName}</span>
                          </h3>
                          <p className="text-[11px] text-slate-300 mt-0.5">
                            Upload nhiều file cùng lúc (.pdf, .docx, .xlsx, .jpg/.png) · AI tự đọc trích xuất sang Tab ĐNTT
                          </p>
                        </div>
                        {vaultDebtInfo.hasDebt ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-black animate-pulse shadow-sm">
                            {vaultDebtInfo.badgeText}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600/90 text-white text-[11px] font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {vaultDebtInfo.hasSignedContract && vaultDebtInfo.hasAcceptance
                              ? 'Đủ chứng từ HĐ/NT'
                              : 'Chưa phát sinh nợ chứng từ'}
                          </span>
                        )}
                      </div>

                      {/* Persistent Missing Document Alert Bar */}
                      {vaultDebtInfo.hasDebt && (
                        <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
                          <p className="font-bold flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>
                              Đang nợ chứng từ gốc:{' '}
                              <strong className="text-rose-700">
                                {vaultDebtInfo.missingLabels.join(' · ')}
                              </strong>{' '}
                              — cảnh báo sẽ tự động tắt sau khi upload đủ file scan/ảnh chụp.
                            </span>
                          </p>
                        </div>
                      )}

                      <div className="p-3.5 sm:p-4 space-y-3">
                        {/* 4 Category Selector Pills */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                          {CONTRACT_DOC_CATEGORIES.map((cat) => {
                            const count = vaultDebtInfo.files.filter((f) => f.category === cat.id).length;
                            const isMissing =
                              (cat.id === 'SIGNED_CONTRACT' && vaultDebtInfo.missingSignedContract) ||
                              (cat.id === 'ACCEPTANCE' && vaultDebtInfo.missingAcceptance) ||
                              (cat.id === 'LIQUIDATION_OTHER' && vaultDebtInfo.missingLiquidation);
                            const isSelected = activeDocUploadCategory === cat.id;
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => setActiveDocUploadCategory(cat.id)}
                                className={`text-left rounded-xl border p-2.5 transition-all cursor-pointer ${
                                  isSelected
                                    ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-200'
                                    : isMissing
                                    ? 'border-rose-300 bg-rose-50/60 hover:bg-rose-50'
                                    : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10px] font-black text-slate-500">
                                    Nhóm {cat.order}
                                  </span>
                                  {count > 0 ? (
                                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold tabular-nums">
                                      {count} file
                                    </span>
                                  ) : isMissing ? (
                                    <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                                      Thiếu
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-semibold text-slate-400">
                                      0 file
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] font-extrabold text-slate-900 mt-1 leading-snug">
                                  {cat.shortLabel}
                                </p>
                              </button>
                            );
                          })}
                        </div>

                        {/* Multi-file Drag & Drop Zone */}
                        <input
                          ref={contractDocFileInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.docx,.doc,.xlsx,.xls,.jpg,.jpeg,.png,.webp,image/*,application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = '';
                            void handleUploadFilesToVault(files, activeDocUploadCategory);
                          }}
                        />
                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsDocDropActive(true);
                          }}
                          onDragLeave={() => setIsDocDropActive(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsDocDropActive(false);
                            const files = Array.from(e.dataTransfer.files ?? []);
                            void handleUploadFilesToVault(files, activeDocUploadCategory);
                          }}
                          onClick={() => contractDocFileInputRef.current?.click()}
                          className={`rounded-xl border-2 border-dashed p-4 text-center cursor-pointer transition-colors ${
                            isDocDropActive
                              ? 'border-blue-600 bg-blue-50'
                              : 'border-slate-300 hover:border-blue-500 bg-slate-50/70'
                          }`}
                        >
                          {isUploadingContractDocs ? (
                            <div className="flex flex-col items-center gap-1.5 text-blue-700 text-xs font-bold">
                              <Loader2 className="w-5 h-5 animate-spin" />
                              <span>{contractDocAiStatus || 'Đang tải tệp lên Supabase Storage...'}</span>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <p className="text-xs sm:text-sm font-extrabold text-slate-800">
                                Kéo thả nhiều file vào đây hoặc bấm để chọn —{' '}
                                <span className="text-blue-700">
                                  {
                                    CONTRACT_DOC_CATEGORIES.find(
                                      (c) => c.id === activeDocUploadCategory
                                    )?.label
                                  }
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Hỗ trợ PDF, Word (.docx), Excel (.xlsx), ảnh chụp (.jpg, .png) · Tự lưu lên Nikkoh Storage & AI đọc trích xuất sang ĐNTT
                              </p>
                            </div>
                          )}
                        </div>

                        {/* AI Extracted Preview Strip */}
                        {contractDocExtracted && contractDocExtracted.poId === targetPoForVault.id && (
                          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-black text-amber-950">
                                <Sparkles className="w-4 h-4 text-amber-600" />
                                AI đã trích xuất từ chứng từ tải lên — sẵn sàng điền sang Tab ĐNTT
                              </span>
                              <button
                                type="button"
                                onClick={() => setContractDocExtracted(null)}
                                className="text-amber-800 hover:text-slate-900 font-bold cursor-pointer"
                              >
                                Đóng
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <label className="block">
                                <span className="text-[10px] font-bold text-slate-600">Số HĐ</span>
                                <input
                                  type="text"
                                  value={contractDocExtracted.contractNumber}
                                  onChange={(e) =>
                                    setContractDocExtracted((prev) =>
                                      prev ? { ...prev, contractNumber: e.target.value } : prev
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-bold text-slate-600">
                                  Số tiền đề nghị TT
                                </span>
                                <input
                                  type="number"
                                  value={contractDocExtracted.requestedAmount || 0}
                                  onChange={(e) =>
                                    setContractDocExtracted((prev) =>
                                      prev
                                        ? { ...prev, requestedAmount: Number(e.target.value) || 0 }
                                        : prev
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold tabular-nums"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-bold text-slate-600">
                                  STK / Ngân hàng
                                </span>
                                <input
                                  type="text"
                                  value={`${contractDocExtracted.bankAccountNumber}${
                                    contractDocExtracted.bankName
                                      ? ` · ${contractDocExtracted.bankName}`
                                      : ''
                                  }`}
                                  onChange={(e) =>
                                    setContractDocExtracted((prev) =>
                                      prev ? { ...prev, bankAccountNumber: e.target.value } : prev
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold"
                                />
                              </label>
                            </div>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={isTransferringDocExtract}
                                onClick={async () => {
                                  setIsTransferringDocExtract(true);
                                  const res = await transferToDnttFn(contractDocExtracted);
                                  setIsTransferringDocExtract(false);
                                  if (res.ok) {
                                    setContractDocExtracted(null);
                                    setThreeTabMode('DNTT');
                                    setOpenedFormMode('DNTT');
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 font-extrabold cursor-pointer"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                {isTransferringDocExtract
                                  ? 'Đang chuyển...'
                                  : 'Điền sẵn sang Tab ĐNTT'}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Uploaded files grouped cleanly by 4 categories */}
                        {vaultDebtInfo.files.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {CONTRACT_DOC_CATEGORIES.map((cat) => {
                              const items = vaultDebtInfo.files.filter((f) => f.category === cat.id);
                              if (items.length === 0) return null;
                              return (
                                <div
                                  key={cat.id}
                                  className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5"
                                >
                                  <p className="text-[11px] font-extrabold text-slate-700">
                                    {cat.order}. {cat.shortLabel} ({items.length})
                                  </p>
                                  {items.map((f) => (
                                    <div
                                      key={f.id}
                                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px]"
                                    >
                                      <a
                                        href={f.fileUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-bold truncate min-w-0"
                                      >
                                        <ExternalLink className="w-3 h-3 shrink-0" />
                                        <span className="truncate">{f.fileName}</span>
                                      </a>
                                      <button
                                        type="button"
                                        title="Xóa tệp"
                                        onClick={() => void handleRemoveVaultFile(f.id)}
                                        className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* 2. NÚT TẠM BỎ QUA ĐỂ LÀM ĐNTT NGAY (GIỮ CẢNH BÁO NỢ CHỨNG TỪ LIÊN TỤC) */}
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200">
                          <span className="text-[11px] text-slate-500">
                            {vaultEntry?.deferredToDnttAt
                              ? `Đã chuyển làm ĐNTT gấp bởi ${vaultEntry.deferredByName || 'nhân sự'} · Đang theo dõi nợ hồ sơ gốc.`
                              : 'Cần chi gấp khi chưa đủ bản scan? Bấm chuyển nhanh sang lập ĐNTT.'}
                          </span>
                          <button
                            type="button"
                            data-testid="contract-defer-to-dntt-btn"
                            onClick={() => void handleDeferToDnttNow()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 border border-amber-500 text-slate-950 text-xs font-black cursor-pointer shadow-xs transition-colors"
                          >
                            <SkipForward className="w-4 h-4 shrink-0" />
                            <span>Chưa có đủ hồ sơ — Chuyển sang làm ĐNTT ngay</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 3. KHỐI THANH LÝ HỢP ĐỒNG (TỰ HIỆN KHI CHỐT QUYẾT TOÁN / THANH TOÁN ĐỢT CUỐI) */}
                  {targetPoForVault && vaultDebtInfo && (
                    <div
                      className={`rounded-2xl border-2 shadow-sm overflow-hidden ${
                        vaultDebtInfo.inFinalStage
                          ? 'border-amber-400 bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-100/70'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <input
                        ref={liquidationUploadInputRef}
                        type="file"
                        multiple
                        accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp,image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.target.files ?? []);
                          e.target.value = '';
                          void handleUploadFilesToVault(files, 'LIQUIDATION_OTHER');
                        }}
                      />
                      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-xs sm:text-sm font-black text-slate-950 flex items-center gap-2">
                            <ScrollText className="w-4 h-4 text-amber-700 shrink-0" />
                            <span>THANH LÝ HỢP ĐỒNG</span>
                            {vaultDebtInfo.inFinalStage && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-300 text-slate-950 text-[10px] font-black">
                                Giai đoạn quyết toán / Đợt cuối
                              </span>
                            )}
                            {vaultDebtInfo.hasLiquidation && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                                Đã có bản scan Thanh lý
                              </span>
                            )}
                          </h3>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {vaultEntry?.liquidationUpdatedAt
                              ? `Đã lưu bản soạn Thanh lý gần nhất bởi ${vaultEntry.liquidationUpdatedByName || 'nhân sự'}.`
                              : 'Soạn Biên bản Thanh lý chuẩn Nikkoh (tự điền số liệu HĐ/quyết toán) hoặc tải bản scan đã ký tươi.'}
                          </p>
                        </div>

                        {vaultDebtInfo.inFinalStage || showEarlyLiquidationPanel ? (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              data-testid="contract-open-liquidation-editor-btn"
                              onClick={handleOpenLiquidationEditor}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs font-extrabold cursor-pointer shadow-xs"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Soạn Thanh lý Hợp đồng</span>
                            </button>
                            <button
                              type="button"
                              data-testid="contract-upload-liquidation-btn"
                              disabled={isUploadingContractDocs}
                              onClick={() => liquidationUploadInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload Thanh lý HĐ (Scan / Ảnh chụp)</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowEarlyLiquidationPanel(true)}
                            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                          >
                            Mở sớm Thanh lý HĐ
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                    </>
                  )}

                  {/* 3. VĂN BẢN HỢP ĐỒNG CHUẨN (Bỏ dải 2 thẻ chọn thừa; SUPER_ADMIN chỉ xem + In PDF) */}
                  {!directActivePo ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
                      <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                      <p className="text-sm font-bold text-slate-800">
                        Chưa chọn Đơn đặt hàng (PO) để xem Hợp đồng
                      </p>
                      <p className="text-xs text-slate-500">
                        Hãy chọn một PO ở Tab <strong>ĐẶT HÀNG PO</strong> hoặc danh sách phía trên.
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid={
                        isDirectorReadOnly
                          ? 'contract-director-readonly-sheet'
                          : 'contract-template-direct-sheet'
                      }
                      className={
                        isDirectorReadOnly
                          ? '[&_[data-testid=contract-complete-and-send-btn]]:hidden [&_[data-testid=contract-edit-toggle-btn]]:hidden [&_[data-testid=contract-save-btn]]:hidden [&_[data-testid=contract-skip-to-dntt-btn]]:hidden'
                          : undefined
                      }
                    >
                      <LinkedContractModal
                        project={project}
                        po={directActivePo}
                        currentUser={currentUser}
                        canManage={
                          isDirectorReadOnly ? false : canStrictEditOrDeletePo || canManage
                        }
                        embedded
                        defaultEditMode={false}
                        overrideTemplateType={
                          directActivePo.partnerType === 'LABOR' ? 'HDGKTG' : 'HDTC'
                        }
                        onClose={() => undefined}
                        onSaveContract={async (updates) => {
                          if (!onUpdateLinkedContract) {
                            return { ok: false, error: 'Chưa kết nối thao tác lưu Hợp đồng.' };
                          }
                          return onUpdateLinkedContract(project.id, directActivePo.id, updates);
                        }}
                        onCompleteContract={async () => {
                          if (!onCompleteLinkedContract) {
                            return { ok: false, error: 'Chưa kết nối thao tác hoàn tất Hợp đồng.' };
                          }
                          return onCompleteLinkedContract(project.id, directActivePo.id);
                        }}
                        onSkipContract={
                          !isDirectorReadOnly && onSkipLinkedContract
                            ? () => onSkipLinkedContract(project.id, directActivePo.id)
                            : undefined
                        }
                        onAdvanceToDntt={
                          isDirectorReadOnly
                            ? undefined
                            : () => {
                                setThreeTabMode('DNTT');
                                setOpenedFormMode('DNTT');
                              }
                        }
                      />
                    </div>
                  )}
                </div>
                );
              })()}

              {/* TAB 3 FORM: Direct Inline-Editable Official Nikkoh A4 ĐNTT Form & Hard-Copy Print */}
              {openedFormMode === 'DNTT' && (
                <div className="space-y-3" data-testid="dntt-tab-workspace">
                  {directActivePo && directPoDntts.length > 0 && activeDirectDntt ? (
                    <PaymentRequestPdfModal
                      project={project}
                      paymentRequest={activeDirectDntt}
                      currentUser={currentUser}
                      users={users}
                      companyLogoUrl={companyLogoUrl}
                      canEdit={currentUser.role === 'SUPER_ADMIN' || canEditDntt || canStrictEditOrDeletePo}
                      embedded
                      defaultEditMode={false}
                      siblingPaymentRequests={directPoDntts}
                      onSelectSiblingRequest={(reqId) => setDirectSelectedDnttId(reqId)}
                      onClose={handleCloseOpenedForm}
                      onSaveDetails={async (requestId, updates) => {
                        if (!onUpsertPaymentRequest) {
                          return { ok: false, error: 'Chưa kết nối thao tác lưu ĐNTT.' };
                        }
                        return onUpsertPaymentRequest(project.id, requestId, updates);
                      }}
                      onCompleteRequest={async (requestId) => {
                        if (!onCompletePaymentRequest) {
                          return { ok: false, error: 'Chưa kết nối thao tác hoàn tất ĐNTT.' };
                        }
                        return onCompletePaymentRequest(project.id, requestId);
                      }}
                      onAccountantApprovePrint={
                        onAccountantApprovePaymentRequestPrint
                          ? (requestId) =>
                              onAccountantApprovePaymentRequestPrint(project.id, requestId)
                          : undefined
                      }
                      onApproveDnttTier={
                        onApprovePaymentRequestTier
                          ? (requestId, tier) =>
                              onApprovePaymentRequestTier(project.id, requestId, tier)
                          : undefined
                      }
                      onAccountantReturn={
                        onAccountantReturnPaymentRequest
                          ? (requestId, reason) =>
                              onAccountantReturnPaymentRequest(project.id, requestId, reason)
                          : undefined
                      }
                      onConfirmPaid={async (requestId, payload) => {
                        if (!onConfirmPaymentRequestPaid) {
                          return { ok: false, error: 'Chưa kết nối thao tác xác nhận đã thanh toán.' };
                        }
                        return onConfirmPaymentRequestPaid(project.id, requestId, payload);
                      }}
                      onOpenRemainderRequest={(remId) => setDirectSelectedDnttId(remId)}
                      onOpenPo={() => {
                        setThreeTabMode('PO');
                        setOpenedFormMode('PO');
                      }}
                      onOpenContract={() => {
                        setThreeTabMode('CONTRACT');
                        setOpenedFormMode('CONTRACT');
                      }}
                      onCreateAdHocPaymentRequest={
                        onCreateAdHocPaymentRequest
                          ? (poId, payload) =>
                              onCreateAdHocPaymentRequest(project.id, poId, payload)
                          : undefined
                      }
                    />
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
                      <FileText className="w-9 h-9 text-slate-300 mx-auto" />
                      <p className="text-sm font-bold text-slate-800">
                        {directActivePo
                          ? `PO "${directActivePo.partnerName}" chưa có phiếu ĐNTT`
                          : 'Chưa chọn phiếu Đề nghị thanh toán (ĐNTT)'}
                      </p>
                      {directActivePo && onCreateAdHocPaymentRequest && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onCreateAdHocPaymentRequest(
                              project.id,
                              directActivePo.id,
                              {
                                label: 'Đợt 1 — Thanh toán theo PO / Hợp đồng',
                                amount: computePoFinancials(directActivePo).totalAmount,
                              }
                            );
                            if (res.ok && res.paymentRequest) {
                              setDirectSelectedDnttId(res.paymentRequest.id);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tạo nhanh Phiếu ĐNTT từ PO này</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: LỊCH SỬ THANH TOÁN & ĐÍNH KÈM (GỘP LỊCH SỬ CHI + BÁO GIÁ / CCCD / CHỨNG TỪ GỐC) */}
              {openedFormMode === 'HISTORY' && directActivePo && (() => {
                const histVaultFiles = contractDocVault[directActivePo.id]?.files ?? [];
                const histAttachments: Array<{
                  id: string;
                  label: string;
                  name: string;
                  url: string;
                }> = [];
                const seenUrls = new Set<string>();
                const pushAtt = (id: string, label: string, url?: string, name?: string) => {
                  if (!url || !url.trim() || seenUrls.has(url.trim())) return;
                  seenUrls.add(url.trim());
                  histAttachments.push({
                    id,
                    label,
                    name: name || label,
                    url: url.trim(),
                  });
                };
                if (directActivePo.quotationFileUrl) {
                  pushAtt(
                    'po-quotation',
                    'Báo giá đính kèm PO',
                    directActivePo.quotationFileUrl,
                    directActivePo.quotationFileName || 'Báo giá nhà cung cấp'
                  );
                }
                if (directActivePo.partnerIdCardFrontUrl) {
                  pushAtt('cccd-front', 'CCCD mặt trước', directActivePo.partnerIdCardFrontUrl, 'CCCD mặt trước');
                }
                if (directActivePo.partnerIdCardBackUrl) {
                  pushAtt('cccd-back', 'CCCD mặt sau', directActivePo.partnerIdCardBackUrl, 'CCCD mặt sau');
                }
                histVaultFiles.forEach((vf) => {
                  const catMeta = CONTRACT_DOC_CATEGORIES.find((c) => c.id === vf.category);
                  pushAtt(vf.id, catMeta?.shortLabel || 'Chứng từ HĐ', vf.fileUrl, vf.fileName);
                });

                const packagePoIds = new Set(directSiblingPos.map((p) => p.id));
                const packagePaymentRequests = paymentRequests.filter((pr) =>
                  packagePoIds.has(pr.poId)
                );

                return (
                  <div className="space-y-4" data-testid="direct-po-history-attachments-tab">
                    {/* 1. LỊCH SỬ THANH TOÁN & CÁC ĐỢT ĐNTT */}
                    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                      <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <History className="w-4 h-4 text-emerald-400" />
                          <h3 className="text-xs sm:text-sm font-black">
                            Lịch sử Thanh toán &amp; Đối chiếu ĐNTT — {directActivePo.partnerName}
                          </h3>
                        </div>
                        {directPackageSummary && (
                          <span className="text-xs font-bold text-emerald-300 tabular-nums">
                            Đã chi: {formatVndCard(directPackageSummary.totalPaid)} /{' '}
                            {formatVndCard(directPackageSummary.combinedTotal)}
                          </span>
                        )}
                      </div>

                      <div className="p-4 space-y-3">
                        {packagePaymentRequests.length === 0 && (directActivePo.installments ?? []).length === 0 ? (
                          <p className="text-xs text-slate-500 text-center py-6">
                            Chưa có đợt thanh toán hoặc phiếu ĐNTT nào được ghi nhận cho gói này.
                          </p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-left text-[11px] font-bold text-slate-600">
                                  <th className="py-2 px-3">Mã ĐNTT / Đợt</th>
                                  <th className="py-2 px-3">PO liên kết</th>
                                  <th className="py-2 px-3 text-right">Số tiền</th>
                                  <th className="py-2 px-3">Trạng thái</th>
                                  <th className="py-2 px-3 text-right">Thao tác</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {packagePaymentRequests.map((pr) => {
                                  const linkedSib = directSiblingPos.find((s) => s.id === pr.poId);
                                  const amt = pr.actualPaymentAmount || pr.requestedAmount || 0;
                                  return (
                                    <tr key={pr.id} className="hover:bg-slate-50/70">
                                      <td className="py-2.5 px-3 font-bold text-slate-900">
                                        <div>{pr.requestNumber}</div>
                                        <div className="text-[11px] font-normal text-slate-500">
                                          {pr.installmentLabel}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 text-slate-700 font-semibold">
                                        {linkedSib?.poNumber || pr.poNumberDisplay}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-extrabold text-slate-900 tabular-nums">
                                        {formatVndCard(amt)}
                                      </td>
                                      <td className="py-2.5 px-3">
                                        {pr.status === 'PAID' ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                            <CheckCircle2 className="w-3 h-3" />
                                            Đã thanh toán {pr.paidAt ? `· ${formatDateVN(pr.paidAt)}` : ''}
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                            <Clock className="w-3 h-3" />
                                            Chờ chi / Đang xử lý
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3 text-right">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDirectSelectedPoId(pr.poId);
                                            setDirectSelectedDnttId(pr.id);
                                            setThreeTabMode('DNTT');
                                            setOpenedFormMode('DNTT');
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                                        >
                                          Mở ĐNTT →
                                        </button>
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

                    {/* 2. KHO CHỨNG TỪ ĐÍNH KÈM (BÁO GIÁ / CCCD / HỢP ĐỒNG / BIÊN BẢN) */}
                    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Paperclip className="w-4 h-4 text-indigo-600" />
                          <h3 className="text-xs sm:text-sm font-black text-slate-900">
                            Chứng từ đính kèm (Báo giá / CCCD / HĐ / Nghiệm thu / Thanh lý) · {histAttachments.length} tệp
                          </h3>
                        </div>
                        {currentUser.role !== 'SUPER_ADMIN' && (
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            <span>Tải thêm tệp đính kèm</span>
                            <input
                              type="file"
                              multiple
                              accept=".pdf,.docx,.doc,.xlsx,.xls,image/*"
                              className="hidden"
                              onChange={(e) => {
                                const picked = Array.from(e.target.files ?? []);
                                e.target.value = '';
                                if (picked.length > 0) {
                                  void handleInlineRowDocUpload(
                                    directActivePo,
                                    picked,
                                    'SIGNED_CONTRACT'
                                  );
                                }
                              }}
                            />
                          </label>
                        )}
                      </div>
                      <div className="p-4">
                        {histAttachments.length === 0 ? (
                          <p className="text-xs text-slate-500 text-center py-6">
                            Chưa có tệp đính kèm nào cho PO này.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {histAttachments.map((att) => (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-900 truncate">{att.name}</p>
                                  <p className="text-[11px] text-slate-500 truncate">{att.label}</p>
                                </div>
                                <a
                                  href={att.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold whitespace-nowrap"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Mở tệp</span>
                                </a>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* 3. FULL PO LIST & MANAGEMENT VIEW (Accessible anytime via "Danh sách" toggle in header) */}
      {showFullListView && (
        <div className="space-y-4">

      {isAccountant && accountantDelegationInfo.isDelegated && (
        <div
          data-testid="accountant-po-delegation-banner"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="font-semibold">
            Đang mở quyền Kế toán kiêm nhiệm lập PO / Hợp đồng / ĐNTT &amp; yêu cầu BỔ SUNG ({accountantDelegationInfo.reasonLabel}).
          </span>
          <span className="text-[11px] text-emerald-800">
            Luồng 1 chạm: ① PO (Purchasing gửi duyệt → Giám đốc / GĐDA duyệt 1 lần APPROVED) → ② ĐNTT trong hạn mức (Purchasing yêu cầu chi → Kế toán chi thẳng &amp; gắn biên lai).
          </span>
        </div>
      )}

      {pendingAuditPos.length > 0 &&
        (currentUser.role === 'PURCHASING' ||
          (currentUser.role === 'ACCOUNTANT' &&
            accountantDelegationInfo.isDelegated)) && (
        <div
          data-testid="po-pending-audit-banner"
          className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 text-xs text-orange-950 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="space-y-0.5">
            <div className="font-extrabold text-orange-950 flex items-center gap-1.5">
              <span>🔍 Có {pendingAuditPos.length} PO đang chờ Purchasing kiểm tra bất thường / nghi ngờ trùng lặp</span>
            </div>
            <p className="text-[11px] text-orange-900">
              Bấm trực tiếp vào từng PO bên dưới để mở khung đối chiếu và xác nhận hợp lệ hoặc hủy bỏ PO trùng lặp.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pendingAuditPos.map((auditPo) => (
              <button
                key={auditPo.id}
                type="button"
                data-testid={`po-pending-audit-chip-${auditPo.id}`}
                onClick={() => openEditPo(auditPo, 'PO')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <span>{auditPo.poNumber}</span>
                <span className="opacity-85">· {auditPo.partnerName}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4 Clean Horizontal Stat KPI Cards */}
      <div
        data-testid="po-4kpi-strip"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {kpiCards.map((card) => {
          const valColor =
            card.valueTone === 'amber'
              ? 'text-amber-600'
              : card.valueTone === 'emerald'
              ? 'text-emerald-600'
              : card.valueTone === 'sky'
              ? 'text-blue-600'
              : 'text-slate-900';
          return (
            <div
              key={card.id}
              data-testid={`po-kpi-${card.id}`}
              className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 flex flex-col justify-between"
            >
              <span className="text-xs font-medium text-slate-500">{card.label}</span>
              <span
                className={`font-mono-tabular text-lg font-bold mt-1.5 tracking-tight ${valColor}`}
              >
                {card.valueText}
              </span>
              {card.subText && (
                <span className="text-[11px] text-slate-400 mt-0.5">{card.subText}</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Danh sách Nhà thầu dự kiến (Chưa chuyển Purchasing) — CHỈ hiện cho PM / GĐDA / Giám đốc */}
      {canApprovePlannedContractors &&
        plannedDraftContractors.length > 0 &&
        onApproveSingleContractorToPurchasing && (
          <div
            data-testid="planned-contractors-approval-panel"
            className="rounded-xl border border-indigo-200 bg-indigo-50/60 overflow-hidden shadow-xs"
          >
            <div className="px-4 py-2.5 bg-indigo-100/70 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-700 text-white text-[11px] font-bold">
                  📋 Dự kiến ({plannedDraftContractors.length})
                </span>
                <span className="text-xs font-bold text-indigo-950">
                  Nhà thầu phụ dự kiến (Chưa chuyển Purchasing)
                </span>
              </div>
              <span className="text-[11px] text-indigo-800">
                Purchasing chưa thấy danh sách này cho đến khi PM / GĐDA / Giám đốc bấm Duyệt từng dòng
              </span>
            </div>

            <div className="divide-y divide-indigo-100 bg-white">
              {plannedDraftContractors.map((ctr, idx) => {
                const isExpanded = approvingContractorId === ctr.id;
                const isSubmitting = approvalSubmittingId === ctr.id;
                return (
                  <div key={ctr.id} className="px-4 py-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-mono-tabular font-bold text-slate-400">
                            #{idx + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {ctr.name}
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-[10px] font-bold text-indigo-800">
                            📋 Dự kiến (Chưa chuyển Purchasing)
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Hạng mục: <strong className="text-slate-800">{ctr.trade || 'Thầu phụ dự kiến'}</strong>
                          {ctr.note ? ` · ${ctr.note}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right">
                          <p className="text-[10px] font-medium text-slate-500">
                            Giá dự kiến (Đã VAT)
                          </p>
                          <p className="text-base font-extrabold text-blue-700 tabular-nums">
                            {formatVndCard(ctr.quotedAmount || 0)}
                          </p>
                        </div>

                        {!isExpanded ? (
                          <button
                            type="button"
                            data-testid={`po-approve-planned-ctr-${ctr.id}`}
                            onClick={() => openInlineContractorApproval(ctr)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer shadow-xs whitespace-nowrap"
                          >
                            <Rocket className="w-3.5 h-3.5" />
                            <span>🚀 Duyệt &amp; Chuyển Purchasing</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setApprovingContractorId(null)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Đóng</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
                        <p className="text-[11px] font-bold text-blue-900">
                          Xác nhận giá chốt sau đàm phán &amp; chuyển Purchasing lập PO:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Giá chốt giao thầu (VNĐ) *
                            </label>
                            <CurrencyInput
                              value={approvalDraftAmount}
                              onChangeValue={setApprovalDraftAmount}
                              className="w-full rounded-md border border-blue-300 bg-white px-2.5 py-1.5 text-right font-mono-tabular text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Người liên hệ
                            </label>
                            <input
                              type="text"
                              value={approvalDraftContact}
                              onChange={(e) => setApprovalDraftContact(e.target.value)}
                              placeholder="VD: Anh Hùng - Đại diện"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              SĐT liên hệ
                            </label>
                            <input
                              type="tel"
                              value={approvalDraftPhone}
                              onChange={(e) => setApprovalDraftPhone(e.target.value)}
                              placeholder="VD: 0909 123 456"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Điều kiện thanh toán
                            </label>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={approvalDraftMethod}
                                onChange={(e) =>
                                  setApprovalDraftMethod(
                                    e.target.value as 'FULL_100' | 'INSTALLMENT_ADVANCE'
                                  )
                                }
                                className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              >
                                <option value="FULL_100">Thanh toán 100%</option>
                                <option value="INSTALLMENT_ADVANCE">Tạm ứng (%)</option>
                              </select>
                              {approvalDraftMethod === 'INSTALLMENT_ADVANCE' && (
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={approvalDraftAdvancePct}
                                  onChange={(e) =>
                                    setApprovalDraftAdvancePct(
                                      Math.min(100, Math.max(1, Number(e.target.value) || 0))
                                    )
                                  }
                                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right font-mono-tabular text-xs font-bold text-slate-900"
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => setApprovingContractorId(null)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void handleConfirmApproveContractorToPurchasing(ctr)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shadow-xs"
                          >
                            <Rocket className="w-3.5 h-3.5" />
                            <span>
                              {isSubmitting
                                ? 'Đang chuyển Purchasing...'
                                : 'Xác nhận chuyển Purchasing lập PO'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

      {/* Main Unified Container: Cool-Slate HUD Surface + Rounded Status Tabs + Crisp List */}
      <div className="hud-surface-cool overflow-hidden">
        {/* Single-Row Excel-Style Filter Bar & Quick Search */}
        <ExcelStyleFilterBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Tìm đối tác, nội dung hoặc số PO..."
          searchTestId="po-unified-search-input"
          partnerOptions={filterTabs.map((t) => ({
            id: t.id,
            label: t.label,
            hasRedDot: t.hasRedDot,
          }))}
          selectedPartnerId={activeFilter}
          onSelectPartnerId={(id) => setActiveFilter(id as PoUnifiedFilterId)}
          paymentStatus={paymentStatusFilter}
          onSelectPaymentStatus={setPaymentStatusFilter}
          onlyMyActions={onlyMyActions}
          myActionsCount={myPoActionItems.length}
          onToggleOnlyMyActions={(next) => {
            setOnlyMyActions(next);
            if (next) setActiveFilter('ALL');
          }}
          testIdPrefix="po-excel-filter"
        />

        {/* Empty State */}
        {filteredRows.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              Không có hồ sơ PO, Hợp đồng hoặc Chi phí ngoài nào phù hợp.
            </p>
            <p className="text-xs text-slate-500">
              {searchQuery
                ? 'Thử xóa từ khóa tìm kiếm hoặc chuyển sang tab Tất cả.'
                : 'Bấm nút tạo mới ở góc trên bên phải để lập Đơn đặt hàng (PO) hoặc đề xuất chi phí.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop: Flat 2-Column Direct-Click Table */}
            <div className="hidden lg:block overflow-x-auto bg-white">
              <table
                data-testid="po-unified-2col-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead className="bg-[#f1f5f9] border-b border-slate-300/80 text-[11px] font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4 w-[58%]">
                      Đối tác &amp; Lĩnh vực thi công
                    </th>
                    <th className="py-3 px-4 w-[42%]">
                      Tình trạng Đặt hàng
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => {
                    const po = row.kind === 'PO' ? row.po : undefined;
                    const prop = row.kind === 'FIELD_PROPOSAL' ? row.proposal : undefined;
                    const ctr = row.kind === 'UNLINKED_CONTRACTOR' ? row.contractor : undefined;
                    const primaryAction = !po ? resolveRowPrimaryAction(row) : null;
                    const isDraftProposal =
                      po?.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
                      po.status === 'DRAFT';
                    const isNeedsInfo = isPoNeedsSupplement(po);
                    const missingCount = getPoMissingFields(po).length;
                    const isReadyForPo =
                      isPoSupplementedReadyForPo(po) && po?.status === 'DRAFT';
                    const isPrStageRow = Boolean(
                      po && po.status !== 'CANCELLED' && isPurchaseOrderInPrStage(po, paymentRequests)
                    );
                    const isIssuedDraftPo = Boolean(
                      po &&
                        !isPrStageRow &&
                        po.status === 'DRAFT' &&
                        !po.directorApproval &&
                        !isPoSubmittedForApproval(po)
                    );
                    const isPropWaitingPm = Boolean(
                      prop &&
                        (prop.status === 'PENDING_PM_APPROVAL' ||
                          prop.status === 'PENDING_PM_ADVANCE_APPROVAL')
                    );
                    const isPropPmRevision = prop?.status === 'PM_REVISION_REQUESTED';
                    const isPropNeedsSupp = prop?.status === 'NEEDS_SUPPLEMENT';
                    const isPropApprovedWaitingPo = prop?.status === 'PENDING_PURCHASING';

                    const handleRowClick = () => {
                      if (po) {
                        openEditPo(po);
                        return;
                      }
                      if (prop) {
                        setViewingProposalId(prop.id);
                        return;
                      }
                      if (ctr && ctr.status === 'Đã hủy bỏ') {
                        return;
                      }
                      if (row.kind === 'OTHER_EXPENSE' && row.expense) {
                        setActiveOtherExpenseId(row.expense.id);
                        return;
                      }
                      primaryAction?.onClick();
                    };

                    const isCancelledRow = Boolean(row.isCancelled);
                    const canCancelThisRow = Boolean(
                      !isCancelledRow &&
                        ((po &&
                          onCancelPurchaseOrder &&
                          canCancelProposalOrPo(currentUser, project, {
                            kind: 'PO',
                            po,
                            paidAmount: row.paidAmount,
                          })) ||
                          (prop &&
                            onCancelFieldProposal &&
                            canCancelProposalOrPo(currentUser, project, {
                              kind: 'PROPOSAL',
                              proposal: prop,
                            })) ||
                          (ctr &&
                            onCancelContractor &&
                            canCancelProposalOrPo(currentUser, project, {
                              kind: 'CONTRACTOR',
                              contractor: ctr,
                            })))
                    );
                    const canAdjustThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onAdjustPurchaseOrder &&
                        canAdjustExistingPo(currentUser, po)
                    );
                    const needsUnder5mTncnFix = Boolean(
                      canAdjustThisRow && po && isLaborPoEligibleForUnder5mTncnRelief(po)
                    );
                    const canHardDeleteThisRow = Boolean(
                      onHardDeleteCancelledItem &&
                        ((isCancelledRow &&
                          po &&
                          canHardDeleteCancelledRecord(currentUser, 'CANCELLED')) ||
                          (ctr &&
                            canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                              kind: 'CONTRACTOR',
                              contractor: ctr,
                            })) ||
                          (prop &&
                            canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                              kind: 'PROPOSAL',
                              proposal: prop,
                            })))
                    );
                    const hardDeleteKey = po
                      ? `PO:${po.id}`
                      : prop
                      ? `PROPOSAL:${prop.id}`
                      : ctr
                      ? `CONTRACTOR:${ctr.id}`
                      : '';
                    const dupVendorPoCount =
                      !isCancelledRow && po
                        ? duplicatePoStats.getDuplicateCountForPo(po)
                        : 0;
                    const canRequestAuditThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onRequestPurchasingAudit &&
                        canRequestPurchasingAudit(currentUser, po)
                    );
                    const canSuperAdminDeleteDupThisRow = Boolean(
                      !isCancelledRow &&
                        po &&
                        onSuperAdminDeleteDuplicatePo &&
                        canSuperAdminDeleteDuplicatePaidPo(currentUser, po, row.isPaid)
                    );

                    const myReasons = getRowMyActionReasons(row);
                    const isMyActionRow = !isCancelledRow && myReasons.length > 0;

                    return (
                      <tr
                        key={row.id}
                        id={row.domId}
                        data-testid={`po-unified-row-${row.id}`}
                        onClick={handleRowClick}
                        className={`group align-middle transition-colors cursor-pointer ${
                          isCancelledRow
                            ? 'bg-slate-50/90 opacity-65 hover:opacity-90'
                            : isMyActionRow
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Col 1: Đối tác & Lĩnh vực thi công */}
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-testid={`po-row-partner-${row.id}`}
                              className={`font-bold text-[13px] ${
                                isCancelledRow
                                  ? 'text-slate-500 line-through'
                                  : 'text-slate-900 group-hover:text-blue-600 group-hover:underline'
                              }`}
                            >
                              {row.partnerName}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500">
                              · {row.categoryLabel}
                            </span>
                            {isMyActionRow && (
                              <span
                                data-testid={`po-my-action-badge-${row.id}`}
                                title={myReasons.join(' • ')}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                              >
                                🔴 Việc của bạn: {myReasons[0]}
                                {myReasons.length > 1 ? ` (+${myReasons.length - 1})` : ''}
                              </span>
                            )}
                            {isCancelledRow && (
                              <span
                                data-testid={`row-cancelled-badge-${row.id}`}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-800"
                              >
                                ĐÃ HỦY BỎ
                              </span>
                            )}
                            {!isCancelledRow && dupVendorPoCount >= 2 && (
                              <>
                                <span
                                  data-testid={`po-duplicate-vendor-badge-${row.id}`}
                                  title={`Phát hiện ${dupVendorPoCount} PO đang hoạt động cùng nhà thầu "${row.partnerName}"`}
                                  className="inline-flex items-center gap-1 rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950"
                                >
                                  ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                                </span>
                                {po &&
                                  (onDirectCancelDuplicatePo ||
                                    onMergeDuplicatePoAsInlineAddendum ||
                                    onMarkDuplicatePosIndependent) &&
                                  canResolveDuplicatePo(currentUser, po, project, users) && (
                                    <button
                                      type="button"
                                      data-testid={`po-resolve-duplicate-btn-${row.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setResolvingDuplicatePoId(po.id);
                                      }}
                                      title="Mở bảng xử lý trùng PO (Hủy bỏ, Gộp thành Phụ lục phát sinh, hoặc Xác nhận 2 PO độc lập)"
                                      className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs cursor-pointer transition-colors"
                                    >
                                      🛠️ Xử lý trùng
                                    </button>
                                  )}
                              </>
                            )}
                            {!isCancelledRow &&
                              po &&
                              (po.inlineAddendums?.filter((a) => a.status === 'APPROVED')
                                .length ?? 0) > 0 && (
                                <button
                                  type="button"
                                  data-testid={`po-inline-addendum-badge-${row.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditPo(po, 'CONTRACT');
                                  }}
                                  title="Mở Tab Hợp đồng & Phụ lục"
                                  className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer transition-colors"
                                >
                                  +
                                  {
                                    po.inlineAddendums!.filter(
                                      (a) => a.status === 'APPROVED'
                                    ).length
                                  }{' '}
                                  Phụ lục / PS
                                </button>
                              )}
                            {!isCancelledRow && po?.needsPurchasingAudit && (
                              <span
                                data-testid={`po-needs-audit-badge-${row.id}`}
                                title={`Yêu cầu từ ${po.auditRequestedBy || 'Quản lý'}: ${po.auditNote || ''}`}
                                className="inline-flex items-center gap-1 rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                              >
                                🔍 Cần Purchasing kiểm tra
                              </span>
                            )}
                            {!isCancelledRow &&
                              po &&
                              !po.needsPurchasingAudit &&
                              po.auditStatus === 'VERIFIED_VALID' && (
                                <span
                                  data-testid={`po-audit-valid-badge-${row.id}`}
                                  title={`Purchasing ${po.auditResolvedBy || ''} xác nhận hợp lệ: ${po.auditResolvedNote || ''}`}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800"
                                >
                                  ✓ Đã kiểm tra hợp lệ
                                </span>
                              )}
                            {!isCancelledRow && isPropWaitingPm && (
                              <span className="inline-flex items-center rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                                ⏳ Chờ PM xác nhận yêu cầu
                              </span>
                            )}
                            {!isCancelledRow && isPropPmRevision && (
                              <span className="inline-flex items-center rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                                ↩ PM yêu cầu sửa lại
                              </span>
                            )}
                            {!isCancelledRow && isPropNeedsSupp && (
                              <span className="inline-flex items-center rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                ⚠️ Yêu cầu bổ sung ({(prop?.missingFields ?? []).length || 1} mục)
                              </span>
                            )}
                            {!isCancelledRow && isPropApprovedWaitingPo && (
                              <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                PM đã duyệt — Chờ lập PO
                              </span>
                            )}
                            {!isCancelledRow && isNeedsInfo && (
                              <span
                                data-testid={`po-needs-supplement-badge-${row.id}`}
                                className="inline-flex items-center rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800"
                              >
                                ⚠️ Purchasing yêu cầu bổ sung ({missingCount} mục)
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isPrStageRow && isReadyForPo && (
                              <span className="inline-flex items-center rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                PR · Đã bổ sung — Chờ ⚡ Tạo PO
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isPrStageRow && !isReadyForPo && (
                              <span className="inline-flex items-center rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                                {isDraftProposal ? 'PR · Phiếu Yêu Cầu mới' : 'PR · Chờ ⚡ Tạo PO'}
                              </span>
                            )}
                            {!isCancelledRow && !isNeedsInfo && isIssuedDraftPo && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                PO · Chờ Gửi duyệt
                              </span>
                            )}
                            {po?.isAddendum && (
                              <span className="inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                                PO phát sinh
                              </span>
                            )}
                            {!isCancelledRow && po && (po.revision ?? 0) > 0 && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                Rev.{String(po.revision).padStart(2, '0')}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 space-y-1.5 max-w-md">
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              <span className={isCancelledRow ? 'line-through' : ''}>
                                {row.codeLine}
                              </span>
                            </div>
                            <CardMoneySummary
                              primaryLabel={
                                row.kind === 'PO'
                                  ? 'Giá trị PO'
                                  : row.kind === 'OTHER_EXPENSE'
                                  ? 'Giá trị Đề nghị thanh toán'
                                  : 'Giá trị dự kiến'
                              }
                              totalAmount={row.totalAmount}
                              paidAmount={row.paidAmount}
                              remainingAmount={Math.max(0, row.totalAmount - row.paidAmount)}
                              isDue={row.pendingPayAmount > 0}
                              isCancelled={isCancelledRow}
                              auditBadge={
                                po ? (
                                  <FieldAuditTriangleBadge
                                    logs={collectPoRowAuditLogs(po, paymentRequests)}
                                    users={users}
                                    titleHint="Lịch sử điều chỉnh"
                                    testId={`po-row-audit-pin-${row.id}`}
                                  />
                                ) : undefined
                              }
                            />
                          </div>
                          <div className={`text-xs mt-0.5 line-clamp-1 ${isCancelledRow ? 'text-slate-400 line-through' : 'text-slate-600'}`}>
                            {row.scopeText}
                          </div>
                          {isCancelledRow && row.cancelMeta && (
                            <div
                              data-testid={`row-cancel-trace-${row.id}`}
                              className="mt-1.5 rounded-md border border-rose-200 bg-rose-50/80 px-2 py-1 text-[11px] text-rose-900"
                            >
                              <strong>Người hủy:</strong> {row.cancelMeta.byName}
                              {' · '}
                              <strong>Ngày hủy:</strong> {formatCancelDateShort(row.cancelMeta.at)}
                              {' · '}
                              <strong>Lý do:</strong> {row.cancelMeta.reason}
                            </div>
                          )}
                        </td>

                        {/* Col 2: Tình trạng Đặt hàng ([PO] -> [HĐ] -> [ĐNTT]) + Nút thao tác góc phải */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {isCancelledRow ? (
                                <div className="text-xs font-semibold text-rose-800">
                                  Đã hủy bỏ · Không tính vào ngân sách / cảnh báo
                                </div>
                              ) : po ? (
                                <ThreeStepPoProgress
                                  po={po}
                                  paymentRequests={paymentRequests}
                                  forceFullPaid={row.isPaid}
                                  stampTestId={`po-paid-stamp-${row.id}`}
                                />
                              ) : (
                                <div className="space-y-1">
                                  {!row.isPaid && (
                                    <div className="text-xs font-semibold text-slate-800">
                                      {row.purchasingStep.statusText}
                                    </div>
                                  )}
                                  {renderChecklistSteps(row)}
                                  {row.isPaid ? (
                                    <PaymentStatusStamp
                                      mode="PAID_FULL"
                                      paidDate={
                                        row.expense?.accountantCompletedAt ||
                                        row.expense?.directorDnttApprovedAt ||
                                        row.expense?.date
                                      }
                                      testId={`po-paid-stamp-${row.id}`}
                                    />
                                  ) : row.paidAmount > 0 && row.paidAmount < row.totalAmount ? (
                                    <PaymentStatusStamp
                                      mode="PARTIAL"
                                      paidDate={row.expense?.date}
                                      testId={`po-partial-stamp-${row.id}`}
                                    />
                                  ) : (
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      {row.accountantStep.statusText}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* 1 nút hành động chính của đúng vai trò + 1 menu ⋯ gom các thao tác phụ */}
                            {(() => {
                              const rowPrimaryCta = resolveRowPrimaryAction(row);
                              const overflowItems: RowActionItem[] = [];
                              if (canAdjustThisRow && po) {
                                overflowItems.push({
                                  id: 'adjust',
                                  label: needsUnder5mTncnFix
                                    ? 'Điều chỉnh TNCN 0%'
                                    : 'Điều chỉnh',
                                  icon: <Pencil className="w-3.5 h-3.5" />,
                                  tone: needsUnder5mTncnFix ? 'warning' : 'default',
                                  onClick: () => setAdjustingPoId(po.id),
                                });
                              }
                              if (
                                !isCancelledRow &&
                                dupVendorPoCount >= 2 &&
                                po &&
                                (onDirectCancelDuplicatePo ||
                                  onMergeDuplicatePoAsInlineAddendum ||
                                  onMarkDuplicatePosIndependent) &&
                                canResolveDuplicatePo(currentUser, po, project, users)
                              ) {
                                overflowItems.push({
                                  id: 'resolve-dup',
                                  label: 'Xử lý trùng PO',
                                  tone: 'warning',
                                  onClick: () => setResolvingDuplicatePoId(po.id),
                                });
                              }
                              if (canRequestAuditThisRow && po) {
                                overflowItems.push({
                                  id: 'request-audit',
                                  label: po.needsPurchasingAudit
                                    ? 'Cập nhật kiểm tra trùng'
                                    : 'Yêu cầu kiểm tra trùng',
                                  tone: po.needsPurchasingAudit ? 'warning' : 'default',
                                  onClick: () => setAuditRequestPoId(po.id),
                                });
                              }
                              if (canCancelThisRow) {
                                overflowItems.push({
                                  id: 'cancel',
                                  label: 'Hủy bỏ',
                                  icon: <Ban className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => {
                                    if (po) {
                                      setCancelTarget({
                                        kind: 'PO',
                                        id: po.id,
                                        title: `${po.poNumber} — ${po.partnerName}`,
                                        subtitle: po.workScope,
                                        amount: row.totalAmount,
                                      });
                                    } else if (prop) {
                                      setCancelTarget({
                                        kind: 'PROPOSAL',
                                        id: prop.id,
                                        title: prop.partnerName,
                                        subtitle: prop.workScope,
                                        amount: row.totalAmount,
                                      });
                                    } else if (ctr) {
                                      setCancelTarget({
                                        kind: 'CONTRACTOR',
                                        id: ctr.id,
                                        title: ctr.name,
                                        subtitle: ctr.trade || row.scopeText,
                                        amount: row.totalAmount,
                                      });
                                    }
                                  },
                                });
                              }
                              if (canSuperAdminDeleteDupThisRow && po) {
                                overflowItems.push({
                                  id: 'delete-dup',
                                  label: 'Xóa dòng trùng',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => setConfirmDeleteDupPoId(po.id),
                                });
                              }
                              if (canHardDeleteThisRow && hardDeleteKey) {
                                overflowItems.push({
                                  id: 'hard-delete',
                                  label: isCancelledRow ? 'Xóa hẳn dòng đã hủy' : 'Xóa hẳn',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  onClick: () => setConfirmHardDeleteKey(hardDeleteKey),
                                });
                              }

                              if (
                                !rowPrimaryCta &&
                                overflowItems.length === 0 &&
                                confirmDeleteDupPoId !== po?.id &&
                                confirmHardDeleteKey !== hardDeleteKey
                              ) {
                                return null;
                              }

                              return (
                                <div
                                  className="shrink-0 flex items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {po && confirmDeleteDupPoId === po.id ? (
                                    <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDupPoId(null)}
                                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                      >
                                        Thôi
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`confirm-delete-dup-po-btn-${row.id}`}
                                        onClick={async () => {
                                          if (!onSuperAdminDeleteDuplicatePo) return;
                                          const res = await onSuperAdminDeleteDuplicatePo(
                                            project.id,
                                            po.id,
                                            'Giám đốc xóa dòng PO trùng lặp'
                                          );
                                          setConfirmDeleteDupPoId(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text:
                                                res.error || 'Không thể xóa dòng trùng này.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã xóa dòng trùng ${po.poNumber} (${po.partnerName}) và cập nhật tổng chi phí KT-02.`,
                                            });
                                          }
                                        }}
                                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Xác nhận xóa
                                      </button>
                                    </div>
                                  ) : hardDeleteKey && confirmHardDeleteKey === hardDeleteKey ? (
                                    <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmHardDeleteKey(null)}
                                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                      >
                                        Thôi
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`confirm-hard-delete-cancelled-${row.id}`}
                                        onClick={async () => {
                                          if (!onHardDeleteCancelledItem) return;
                                          const kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR' = po
                                            ? 'PO'
                                            : prop
                                            ? 'PROPOSAL'
                                            : 'CONTRACTOR';
                                          const id = po ? po.id : prop ? prop.id : ctr!.id;
                                          const res = await onHardDeleteCancelledItem(
                                            project.id,
                                            kind,
                                            id
                                          );
                                          setConfirmHardDeleteKey(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text: res.error || 'Không thể xóa hẳn mục này.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã xóa hẳn "${row.partnerName}" khỏi hệ thống.`,
                                            });
                                          }
                                        }}
                                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Xóa hẳn
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      {rowPrimaryCta && (
                                        <button
                                          type="button"
                                          data-testid={`po-row-primary-cta-${row.id}`}
                                          onClick={rowPrimaryCta.onClick}
                                          className={`relative inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer ${renderPrimaryButtonClass(
                                            rowPrimaryCta.tone
                                          )}`}
                                        >
                                          {rowPrimaryCta.label}
                                          {isMyActionRow && (
                                            <span
                                              aria-hidden="true"
                                              className="ml-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white shrink-0"
                                            />
                                          )}
                                        </button>
                                      )}
                                      <RowActionMenu
                                        items={overflowItems}
                                        testId={`po-row-menu-${row.id}`}
                                      />
                                    </>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Direct-Click Card View */}
            <div className="lg:hidden divide-y divide-slate-200">
              {filteredRows.map((row) => {
                const po = row.kind === 'PO' ? row.po : undefined;
                const prop = row.kind === 'FIELD_PROPOSAL' ? row.proposal : undefined;
                const ctr = row.kind === 'UNLINKED_CONTRACTOR' ? row.contractor : undefined;
                const primaryAction = !po ? resolveRowPrimaryAction(row) : null;
                const rowPrimaryCta = !row.isCancelled ? resolveRowPrimaryAction(row) : null;
                const isDraftProposal =
                  po?.proposalOrigin === 'DRAFT_FROM_PROPOSAL' &&
                  po.status === 'DRAFT';
                const isNeedsInfo = isPoNeedsSupplement(po);
                const missingCount = getPoMissingFields(po).length;
                const isReadyForPo =
                  isPoSupplementedReadyForPo(po) && po?.status === 'DRAFT';
                const isPrStageRow = Boolean(
                  po && po.status !== 'CANCELLED' && isPurchaseOrderInPrStage(po, paymentRequests)
                );
                const isIssuedDraftPo = Boolean(
                  po &&
                    !isPrStageRow &&
                    po.status === 'DRAFT' &&
                    !po.directorApproval &&
                    !isPoSubmittedForApproval(po)
                );
                const isPropWaitingPm = Boolean(
                  prop &&
                    (prop.status === 'PENDING_PM_APPROVAL' ||
                      prop.status === 'PENDING_PM_ADVANCE_APPROVAL')
                );
                const isPropPmRevision = prop?.status === 'PM_REVISION_REQUESTED';
                const isPropNeedsSupp = prop?.status === 'NEEDS_SUPPLEMENT';
                const isPropApprovedWaitingPo = prop?.status === 'PENDING_PURCHASING';

                const handleCardClick = () => {
                  if (po) {
                    openEditPo(po);
                    return;
                  }
                  if (prop) {
                    setViewingProposalId(prop.id);
                    return;
                  }
                  if (ctr && ctr.status === 'Đã hủy bỏ') {
                    return;
                  }
                  if (row.kind === 'OTHER_EXPENSE' && row.expense) {
                    setActiveOtherExpenseId(row.expense.id);
                    return;
                  }
                  primaryAction?.onClick();
                };

                const isCancelledRow = Boolean(row.isCancelled);
                const canCancelThisRow = Boolean(
                  !isCancelledRow &&
                    ((po &&
                      onCancelPurchaseOrder &&
                      canCancelProposalOrPo(currentUser, project, {
                        kind: 'PO',
                        po,
                        paidAmount: row.paidAmount,
                      })) ||
                      (prop &&
                        onCancelFieldProposal &&
                        canCancelProposalOrPo(currentUser, project, {
                          kind: 'PROPOSAL',
                          proposal: prop,
                        })) ||
                      (ctr &&
                        onCancelContractor &&
                        canCancelProposalOrPo(currentUser, project, {
                          kind: 'CONTRACTOR',
                          contractor: ctr,
                        })))
                );
                const canAdjustThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onAdjustPurchaseOrder &&
                    canAdjustExistingPo(currentUser, po)
                );
                const needsUnder5mTncnFix = Boolean(
                  canAdjustThisRow && po && isLaborPoEligibleForUnder5mTncnRelief(po)
                );
                const canHardDeleteThisRow = Boolean(
                  onHardDeleteCancelledItem &&
                    ((isCancelledRow &&
                      po &&
                      canHardDeleteCancelledRecord(currentUser, 'CANCELLED')) ||
                      (ctr &&
                        canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                          kind: 'CONTRACTOR',
                          contractor: ctr,
                        })) ||
                      (prop &&
                        canHardDeleteUnlinkedOrProposedItem(currentUser, project, {
                          kind: 'PROPOSAL',
                          proposal: prop,
                        })))
                );
                const hardDeleteKey = po
                  ? `PO:${po.id}`
                  : prop
                  ? `PROPOSAL:${prop.id}`
                  : ctr
                  ? `CONTRACTOR:${ctr.id}`
                  : '';
                const dupVendorPoCount =
                  po && !isCancelledRow
                    ? duplicatePoStats.getDuplicateCountForPo(po)
                    : 0;
                const canRequestAuditThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onRequestPurchasingAudit &&
                    canRequestPurchasingAudit(currentUser, po)
                );
                const canSuperAdminDeleteDupThisRow = Boolean(
                  !isCancelledRow &&
                    po &&
                    onSuperAdminDeleteDuplicatePo &&
                    canSuperAdminDeleteDuplicatePaidPo(currentUser, po, row.isPaid)
                );

                const myReasons = getRowMyActionReasons(row);
                const isMyActionRow = !isCancelledRow && myReasons.length > 0;

                return (
                  <div
                    key={row.id}
                    id={`${row.domId}-mobile`}
                    onClick={handleCardClick}
                    className={`p-3.5 space-y-2 text-xs cursor-pointer transition-colors ${
                      isCancelledRow
                        ? 'bg-slate-50 opacity-70'
                        : isMyActionRow
                        ? 'bg-rose-50/40 active:bg-rose-50/70'
                        : 'bg-white active:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-bold text-sm ${
                              isCancelledRow
                                ? 'text-slate-500 line-through'
                                : 'text-slate-900 hover:text-blue-600 hover:underline'
                            }`}
                          >
                            {row.partnerName}
                          </span>
                          {isMyActionRow && (
                            <span
                              title={myReasons.join(' • ')}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                            >
                              🔴 Việc của bạn: {myReasons[0]}
                              {myReasons.length > 1 ? ` (+${myReasons.length - 1})` : ''}
                            </span>
                          )}
                          {isCancelledRow && (
                            <span className="rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-800">
                              ĐÃ HỦY BỎ
                            </span>
                          )}
                          {!isCancelledRow && isPropWaitingPm && (
                            <span className="rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                              ⏳ Chờ PM xác nhận yêu cầu
                            </span>
                          )}
                          {!isCancelledRow && isPropPmRevision && (
                            <span className="rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                              ↩ PM yêu cầu sửa lại
                            </span>
                          )}
                          {!isCancelledRow && isPropNeedsSupp && (
                            <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              ⚠️ Yêu cầu bổ sung ({(prop?.missingFields ?? []).length || 1} mục)
                            </span>
                          )}
                          {!isCancelledRow && isPropApprovedWaitingPo && (
                            <span className="rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                              PM đã duyệt — Chờ lập PO
                            </span>
                          )}
                          {!isCancelledRow && isNeedsInfo && (
                            <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              ⚠️ Purchasing yêu cầu bổ sung ({missingCount} mục)
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isPrStageRow && isReadyForPo && (
                            <span className="rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                              PR · Đã bổ sung — Chờ ⚡ Tạo PO
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isPrStageRow && !isReadyForPo && (
                            <span className="rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                              {isDraftProposal ? 'PR · Phiếu Yêu Cầu mới' : 'PR · Chờ ⚡ Tạo PO'}
                            </span>
                          )}
                          {!isCancelledRow && !isNeedsInfo && isIssuedDraftPo && (
                            <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              PO · Chờ Gửi duyệt
                            </span>
                          )}
                          {!isCancelledRow && dupVendorPoCount >= 2 && (
                            <>
                              <span className="rounded border border-orange-400 bg-orange-100 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-950">
                                ⚠️ Có {dupVendorPoCount} PO cùng nhà thầu
                              </span>
                              {po &&
                                (onDirectCancelDuplicatePo ||
                                  onMergeDuplicatePoAsInlineAddendum ||
                                  onMarkDuplicatePosIndependent) &&
                                canResolveDuplicatePo(currentUser, po, project, users) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setResolvingDuplicatePoId(po.id);
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-orange-600 bg-orange-600 hover:bg-orange-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white cursor-pointer"
                                  >
                                    🛠️ Xử lý trùng
                                  </button>
                                )}
                            </>
                          )}
                          {!isCancelledRow &&
                            po &&
                            (po.inlineAddendums?.filter((a) => a.status === 'APPROVED')
                              .length ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditPo(po, 'CONTRACT');
                                }}
                                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800 cursor-pointer"
                              >
                                +
                                {
                                  po.inlineAddendums!.filter(
                                    (a) => a.status === 'APPROVED'
                                  ).length
                                }{' '}
                                Phụ lục / PS
                              </button>
                            )}
                          {!isCancelledRow && po?.needsPurchasingAudit && (
                            <span className="rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900">
                              🔍 Cần Purchasing kiểm tra
                            </span>
                          )}
                          {!isCancelledRow &&
                            po &&
                            !po.needsPurchasingAudit &&
                            po.auditStatus === 'VERIFIED_VALID' && (
                              <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                ✓ Đã kiểm tra hợp lệ
                              </span>
                            )}
                        </div>
                        <div className={`text-[11px] text-slate-500 mt-0.5 ${isCancelledRow ? 'line-through' : ''}`}>
                          {row.categoryLabel} · {row.codeLine}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50/70 border border-slate-200/80 p-2.5">
                      <CardMoneySummary
                        primaryLabel={
                          row.kind === 'PO'
                            ? 'Giá trị PO'
                            : row.kind === 'OTHER_EXPENSE'
                            ? 'Giá trị Đề nghị thanh toán'
                            : 'Giá trị dự kiến'
                        }
                        totalAmount={row.totalAmount}
                        paidAmount={row.paidAmount}
                        remainingAmount={Math.max(0, row.totalAmount - row.paidAmount)}
                        isDue={row.pendingPayAmount > 0}
                        isCancelled={isCancelledRow}
                        auditBadge={
                          po ? (
                            <FieldAuditTriangleBadge
                              logs={collectPoRowAuditLogs(po, paymentRequests)}
                              users={users}
                              titleHint="Lịch sử điều chỉnh"
                              testId={`po-mobile-audit-pin-${row.id}`}
                            />
                          ) : undefined
                        }
                      />
                    </div>

                    {isCancelledRow && row.cancelMeta ? (
                      <div className="rounded-md border border-rose-200 bg-rose-50/80 px-2.5 py-1.5 text-[11px] text-rose-900">
                        <strong>Người hủy:</strong> {row.cancelMeta.byName} ·{' '}
                        <strong>Ngày:</strong> {formatCancelDateShort(row.cancelMeta.at)} ·{' '}
                        <strong>Lý do:</strong> {row.cancelMeta.reason}
                      </div>
                    ) : po ? (
                      <ThreeStepPoProgress
                        po={po}
                        paymentRequests={paymentRequests}
                        forceFullPaid={row.isPaid}
                        stampTestId={`po-mobile-paid-stamp-${row.id}`}
                      />
                    ) : row.isPaid ? (
                      <PaymentStatusStamp
                        mode="PAID_FULL"
                        paidDate={
                          row.expense?.accountantCompletedAt ||
                          row.expense?.directorDnttApprovedAt ||
                          row.expense?.date
                        }
                        testId={`po-mobile-paid-stamp-${row.id}`}
                      />
                    ) : row.paidAmount > 0 && row.paidAmount < row.totalAmount ? (
                      <PaymentStatusStamp
                        mode="PARTIAL"
                        paidDate={row.expense?.date}
                        testId={`po-mobile-partial-stamp-${row.id}`}
                      />
                    ) : (
                      <div className="text-xs font-semibold text-slate-700">
                        {row.purchasingStep.statusText}
                      </div>
                    )}

                    {(rowPrimaryCta ||
                      canAdjustThisRow ||
                      canRequestAuditThisRow ||
                      canSuperAdminDeleteDupThisRow ||
                      canCancelThisRow ||
                      canHardDeleteThisRow) && (
                      <div
                        className="flex flex-wrap items-center justify-end gap-1.5 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {rowPrimaryCta && (
                          <button
                            type="button"
                            data-testid={`po-mobile-primary-cta-${row.id}`}
                            onClick={rowPrimaryCta.onClick}
                            className={`relative inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${renderPrimaryButtonClass(
                              rowPrimaryCta.tone
                            )}`}
                          >
                            {rowPrimaryCta.label}
                            {isMyActionRow && (
                              <span
                                aria-hidden="true"
                                className="ml-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white shrink-0"
                              />
                            )}
                          </button>
                        )}
                        {canAdjustThisRow && po && (
                          <button
                            type="button"
                            onClick={() => setAdjustingPoId(po.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              needsUnder5mTncnFix
                                ? 'border-amber-400 bg-amber-100 text-amber-950'
                                : 'border-slate-300 bg-white text-slate-700'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{needsUnder5mTncnFix ? 'Điều chỉnh TNCN 0%' : 'Điều chỉnh'}</span>
                          </button>
                        )}
                        {canSuperAdminDeleteDupThisRow && po && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!onSuperAdminDeleteDuplicatePo) return;
                              const res = await onSuperAdminDeleteDuplicatePo(
                                project.id,
                                po.id,
                                'Giám đốc xóa dòng PO trùng lặp'
                              );
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text: res.error || 'Không thể xóa dòng trùng này.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: `Đã xóa dòng trùng ${po.poNumber} (${po.partnerName}).`,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-[11px] font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>🗑️ Xóa dòng trùng</span>
                          </button>
                        )}
                        {canRequestAuditThisRow && po && (
                          <button
                            type="button"
                            onClick={() => setAuditRequestPoId(po.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              po.needsPurchasingAudit
                                ? 'border-rose-400 bg-rose-100 text-rose-900'
                                : dupVendorPoCount >= 2
                                ? 'border-orange-400 bg-orange-100 text-orange-950'
                                : 'border-slate-300 bg-white text-slate-700'
                            }`}
                          >
                            <span>
                              {po.needsPurchasingAudit
                                ? '🔍 Đang chờ Pur kiểm tra'
                                : '🔍 Yêu cầu Purchasing kiểm tra'}
                            </span>
                          </button>
                        )}
                        {canCancelThisRow && (
                          <button
                            type="button"
                            onClick={() => {
                              if (po) {
                                setCancelTarget({
                                  kind: 'PO',
                                  id: po.id,
                                  title: `${po.poNumber} — ${po.partnerName}`,
                                  subtitle: po.workScope,
                                  amount: row.totalAmount,
                                });
                              } else if (prop) {
                                setCancelTarget({
                                  kind: 'PROPOSAL',
                                  id: prop.id,
                                  title: prop.partnerName,
                                  subtitle: prop.workScope,
                                  amount: row.totalAmount,
                                });
                              } else if (ctr) {
                                setCancelTarget({
                                  kind: 'CONTRACTOR',
                                  id: ctr.id,
                                  title: ctr.name,
                                  subtitle: ctr.trade || row.scopeText,
                                  amount: row.totalAmount,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-[11px] font-bold cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            <span>✕ Hủy bỏ</span>
                          </button>
                        )}
                        {canHardDeleteThisRow && hardDeleteKey && (
                          confirmHardDeleteKey === hardDeleteKey ? (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-400 bg-rose-50 px-2 py-1">
                              <button
                                type="button"
                                onClick={() => setConfirmHardDeleteKey(null)}
                                className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold text-slate-700 cursor-pointer"
                              >
                                Thôi
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!onHardDeleteCancelledItem) return;
                                  const kind: 'PO' | 'PROPOSAL' | 'CONTRACTOR' = po
                                    ? 'PO'
                                    : prop
                                    ? 'PROPOSAL'
                                    : 'CONTRACTOR';
                                  const id = po ? po.id : prop ? prop.id : ctr!.id;
                                  const res = await onHardDeleteCancelledItem(project.id, kind, id);
                                  setConfirmHardDeleteKey(null);
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text: res.error || 'Không thể xóa hẳn mục này.',
                                    });
                                  } else {
                                    setFeedback({
                                      type: 'ok',
                                      text: `Đã xóa hẳn "${row.partnerName}" khỏi hệ thống.`,
                                    });
                                  }
                                }}
                                className="px-2 py-0.5 rounded bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Xác nhận xóa hẳn
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmHardDeleteKey(hardDeleteKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-700 text-[11px] font-bold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{isCancelledRow ? 'Xóa hẳn dòng đã hủy' : 'Xóa hẳn'}</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
        </div>
      )}

      {/* CỬA SỔ HỒ SƠ 3-TRONG-1 DUY NHẤT: ① ĐƠN ĐẶT HÀNG (PO) | ② HỢP ĐỒNG | ③ PHIẾU ĐNTT */}
      {workspaceOpen && canFreeEditForms && (
        <>
          <style>{`
            @media screen {
              .nikkoh-fe-doc-leaf {
                outline: 1px dashed rgba(37, 99, 235, 0.45);
                outline-offset: 1px;
                border-radius: 3px;
                cursor: text;
              }
              .nikkoh-fe-doc-leaf:hover {
                background-color: rgba(219, 234, 254, 0.45);
              }
              .nikkoh-fe-doc-leaf:focus {
                outline: 2px solid #2563eb;
                background-color: rgba(239, 246, 255, 0.85);
              }
            }
            @media print {
              .nikkoh-fe-doc-leaf { outline: none !important; background: transparent !important; }
            }
          `}</style>
          <div
            data-testid="po-contract-free-edit-bar"
            className="no-print fixed bottom-4 right-4 z-[95] flex items-center gap-1.5 rounded-2xl bg-slate-900/95 border border-slate-700 shadow-2xl px-2.5 py-2 text-xs text-white"
          >
            <button
              type="button"
              data-testid="po-contract-free-edit-toggle-btn"
              onClick={() => setPoContractFreeEditActive((v) => !v)}
              className={`px-3 py-1.5 rounded-xl font-extrabold cursor-pointer whitespace-nowrap transition-colors ${
                poContractFreeEditActive
                  ? 'bg-blue-500 text-white hover:bg-blue-400'
                  : 'bg-white/10 text-sky-200 hover:bg-white/20'
              }`}
            >
              {poContractFreeEditActive ? '✅ Đang sửa tự do PO/HĐ' : '✏️ Sửa tự do PO / HĐ (Word/Excel)'}
            </button>
            {poContractFreeEditActive && (
              <button
                type="button"
                onClick={() => {
                  const modalRoot = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
                  if (modalRoot) {
                    const activeEl = document.activeElement as HTMLElement | null;
                    if (activeEl && modalRoot.contains(activeEl)) activeEl.blur();
                    const nextMap = { ...poContractFreeEditMapRef.current };
                    for (const el of Array.from(modalRoot.querySelectorAll<HTMLElement>('[contenteditable="true"]'))) {
                      const origText = el.dataset.feOrigText ?? '';
                      const newText = el.textContent ?? '';
                      const parts: string[] = [];
                      let cur: HTMLElement | null = el;
                      while (cur && cur !== modalRoot) {
                        const parent: HTMLElement | null = cur.parentElement;
                        if (!parent) break;
                        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
                        parts.push(`${cur.tagName}:${siblings.indexOf(cur)}`);
                        cur = parent;
                      }
                      const key = parts.reverse().join('/');
                      if (newText !== origText) {
                        nextMap[key] = { origText, newText };
                      } else {
                        delete nextMap[key];
                      }
                    }
                    poContractFreeEditMapRef.current = nextMap;
                    setPoContractFreeEditCount(Object.keys(nextMap).length);
                    try {
                      if (Object.keys(nextMap).length === 0) {
                        window.localStorage.removeItem(poContractFreeEditKey);
                      } else {
                        window.localStorage.setItem(poContractFreeEditKey, JSON.stringify(nextMap));
                      }
                    } catch {
                      // ignore quota error
                    }
                  }
                  setPoContractFreeEditActive(false);
                  setFeedback({ type: 'ok', text: 'Đã lưu toàn bộ nội dung sửa tự do trên PO / Hợp đồng.' });
                }}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold cursor-pointer whitespace-nowrap"
              >
                💾 Lưu bản sửa
              </button>
            )}
            {poContractFreeEditCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const modalRoot = document.querySelector<HTMLElement>('[data-testid="unified-po-workspace-modal"]');
                  if (modalRoot) {
                    for (const el of Array.from(modalRoot.querySelectorAll<HTMLElement>('[data-fe-orig-text]'))) {
                      if (el.dataset.feOrigText !== undefined) {
                        el.textContent = el.dataset.feOrigText;
                      }
                    }
                  }
                  poContractFreeEditMapRef.current = {};
                  setPoContractFreeEditCount(0);
                  setPoContractFreeEditActive(false);
                  try {
                    window.localStorage.removeItem(poContractFreeEditKey);
                  } catch {
                    // ignore
                  }
                  setFeedback({ type: 'ok', text: 'Đã khôi phục văn bản gốc của PO / Hợp đồng.' });
                }}
                className="px-2 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 font-bold cursor-pointer whitespace-nowrap"
              >
                ↩ Gốc
              </button>
            )}
          </div>
        </>
      )}
      {workspaceOpen && (
        <UnifiedPoWorkspaceModal
          key={workspaceSessionId}
          project={project}
          currentUser={currentUser}
          users={users}
          partnerDirectory={partnerDirectory}
          companyLogoUrl={companyLogoUrl}
          editingPo={workspacePo}
          prefillContractor={prefillContractor}
          prefillFieldProposal={prefillFieldProposal}
          restrictedPartnerTypes={
            isSupervisor ? ['LABOR', 'SUPPLIER'] : undefined
          }
          initialTab={workspaceInitialTab}
          initialInstallmentId={workspaceInstallmentId}
          canManage={canStrictEditOrDeletePo}
          canEditDntt={
            canEditDntt &&
            (canStrictEditOrDeletePo ||
              currentUser.role === 'ACCOUNTANT' ||
              currentUser.role === 'SUPER_ADMIN' ||
              currentUser.role === 'PURCHASING')
          }
          canConfirmPaid={canConfirmPaid}
          isAccountant={isAccountant}
          canDelete={Boolean(
            workspacePo &&
              !workspacePo.directorApproval &&
              !paymentRequests.some(
                (r) => r.poId === workspacePo.id && Boolean(r.directorApproval)
              ) &&
              canEditOrDeletePoContract(
                currentUser,
                workspacePo.installments.some((i) => i.isPaid) ||
                  paymentRequests.some(
                    (r) => r.poId === workspacePo.id && r.status === 'PAID'
                  ),
                project,
                users
              )
          )}
          onClose={closeUnifiedWorkspace}
          onCreateNewPo={canDirectAddendum ? () => openCreateNew() : undefined}
          onCreateAddendumPo={
            canDirectAddendum
              ? (basePo) => {
                  void handleQuickCreateDirectVariationPo(basePo);
                }
              : undefined
          }
          onProposeAddendumPo={
            canInitiateProposal &&
            currentUser.role !== 'SITE_SUPERVISOR' &&
            onUpsertPurchaseOrder
              ? (basePo) => {
                  setProposalBasePo(basePo);
                  setSmartProposalOpen(true);
                }
              : undefined
          }
          onSelectPo={(targetPo, tab) => openEditPo(targetPo, tab)}
          onOpenSupplementModal={
            onSubmitPoSupplement
              ? (targetPo) => setSupplementingPoId(targetPo.id)
              : undefined
          }
          onSubmitSupplement={
            onSubmitPoSupplement
              ? (poId, patch) => onSubmitPoSupplement(project.id, poId, patch)
              : undefined
          }
          onSavePo={async (payload) => {
            if (!onUpsertPurchaseOrder) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu PO.' };
            }
            const res = await onUpsertPurchaseOrder(project.id, payload);
            if (res.ok && res.purchaseOrder) {
              setWorkspacePoId(res.purchaseOrder.id);
              setPrefillContractor(null);
              setPrefillFieldProposal(null);
            }
            return res;
          }}
          onConvertPrToPo={
            onConvertPrToPo
              ? (poId) => onConvertPrToPo(project.id, poId)
              : undefined
          }
          onCompletePo={
            onCompletePurchaseOrder
              ? (poId) => onCompletePurchaseOrder(project.id, poId)
              : undefined
          }
          onApprovePoTier={
            onApprovePurchaseOrderTier &&
            (currentUser.role !== 'SUPER_ADMIN' ||
              (workspacePo !== null && canDirectorApprovePoNow(workspacePo, currentUser)))
              ? (poId, tier) => onApprovePurchaseOrderTier(project.id, poId, tier)
              : undefined
          }
          onDeletePo={onDeletePurchaseOrder ? (poId) => handleDeletePo(poId) : undefined}
          onRequestPurchasingAudit={
            onRequestPurchasingAudit
              ? (po) => setAuditRequestPoId(po.id)
              : undefined
          }
          onConfirmPoAuditValid={
            onConfirmPoAuditValid
              ? async (poId, note) => {
                  const res = await onConfirmPoAuditValid(project.id, poId, note);
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: 'Đã xác nhận PO hợp lệ (không trùng) và gửi thông báo phản hồi cho Quản lý.',
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCancelDuplicatePoAudit={
            onCancelDuplicatePoAudit
              ? async (poId, reason) => {
                  const res = await onCancelDuplicatePoAudit(project.id, poId, reason);
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: 'Đã hủy bỏ PO trùng lặp, tự động trừ khỏi tổng chi phí KT-02 và thông báo cho Quản lý.',
                    });
                    closeUnifiedWorkspace();
                  }
                  return res;
                }
              : undefined
          }
          onCancelPo={
            onCancelPurchaseOrder
              ? (po) =>
                  setCancelTarget({
                    kind: 'PO',
                    id: po.id,
                    title: `${po.poNumber} — ${po.partnerName}`,
                    subtitle: po.workScope,
                    amount: computePoFinancials(po).totalAmount,
                  })
              : undefined
          }
          onCancelContractor={
            onCancelContractor
              ? (ctr) =>
                  setCancelTarget({
                    kind: 'CONTRACTOR',
                    id: ctr.id,
                    title: ctr.name,
                    subtitle: ctr.trade,
                    amount: ctr.quotedAmount,
                  })
              : undefined
          }
          onHardDeleteContractor={
            onHardDeleteCancelledItem
              ? async (ctr) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'CONTRACTOR',
                    ctr.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn mục dự kiến "${ctr.name}" khỏi hệ thống.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCancelProposal={
            onCancelFieldProposal
              ? (prop) =>
                  setCancelTarget({
                    kind: 'PROPOSAL',
                    id: prop.id,
                    title: prop.partnerName,
                    subtitle: prop.workScope,
                    amount: prop.amount,
                  })
              : undefined
          }
          onHardDeleteProposal={
            onHardDeleteCancelledItem
              ? async (prop) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'PROPOSAL',
                    prop.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn đề xuất "${prop.partnerName}" khỏi hệ thống.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onAdjustPo={
            onAdjustPurchaseOrder
              ? (po) => setAdjustingPoId(po.id)
              : undefined
          }
          onMarkInstallmentPaid={
            onMarkPoInstallmentPaid
              ? (poId, instId, paidDate, voucherNo) =>
                  onMarkPoInstallmentPaid(
                    project.id,
                    poId,
                    instId,
                    paidDate,
                    voucherNo
                  )
              : undefined
          }
          onUpdateLinkedContract={
            onUpdateLinkedContract
              ? (poId, updates) => onUpdateLinkedContract(project.id, poId, updates)
              : undefined
          }
          onRequestMissingInfo={
            onRequestPoMissingInfo
              ? (poId, fields, note) =>
                  onRequestPoMissingInfo(project.id, poId, fields, note)
              : undefined
          }
          onCompleteLinkedContract={
            onCompleteLinkedContract
              ? (poId) => onCompleteLinkedContract(project.id, poId)
              : undefined
          }
          onSkipLinkedContract={
            onSkipLinkedContract
              ? (poId, reason) => onSkipLinkedContract(project.id, poId, reason)
              : undefined
          }
          onUpsertInlineAddendum={
            onUpsertInlineAddendum
              ? (rootPoId, payload) =>
                  onUpsertInlineAddendum(project.id, rootPoId, payload)
              : undefined
          }
          onSubmitInlineAddendumForDirector={
            onSubmitInlineAddendumForDirector
              ? (rootPoId, addendumId) =>
                  onSubmitInlineAddendumForDirector(project.id, rootPoId, addendumId)
              : undefined
          }
          onApproveInlineAddendumByDirector={
            onApproveInlineAddendumByDirector
              ? (rootPoId, addendumId) =>
                  onApproveInlineAddendumByDirector(project.id, rootPoId, addendumId)
              : undefined
          }
          onCancelInlineAddendum={
            onCancelInlineAddendum
              ? (rootPoId, addendumId) =>
                  onCancelInlineAddendum(project.id, rootPoId, addendumId)
              : undefined
          }
          onCreateAdHocPaymentRequest={
            onCreateAdHocPaymentRequest
              ? (poId, payload) =>
                  onCreateAdHocPaymentRequest(project.id, poId, payload)
              : undefined
          }
          onUpsertPaymentRequest={
            onUpsertPaymentRequest
              ? (reqId, updates) => onUpsertPaymentRequest(project.id, reqId, updates)
              : undefined
          }
          onCompletePaymentRequest={
            onCompletePaymentRequest
              ? (reqId) => onCompletePaymentRequest(project.id, reqId)
              : undefined
          }
          onAccountantApprovePaymentRequestPrint={
            onAccountantApprovePaymentRequestPrint
              ? (reqId) =>
                  onAccountantApprovePaymentRequestPrint(project.id, reqId)
              : undefined
          }
          onApproveDnttTier={
            onApprovePaymentRequestTier
              ? (reqId, tier) => onApprovePaymentRequestTier(project.id, reqId, tier)
              : undefined
          }
          onAccountantReturnPaymentRequest={
            onAccountantReturnPaymentRequest
              ? (reqId, reason) =>
                  onAccountantReturnPaymentRequest(project.id, reqId, reason)
              : undefined
          }
          onConfirmPaymentRequestPaid={
            onConfirmPaymentRequestPaid
              ? (reqId, payload) =>
                  onConfirmPaymentRequestPaid(project.id, reqId, payload)
              : undefined
          }
        />
      )}

      {/* MODAL: Other Expense / Reimbursement Doc Check & ĐNTT */}
      {activeOtherExpense && (
        <OtherExpenseDnttModal
          project={project}
          allProjects={allProjects ?? [project]}
          expense={activeOtherExpense}
          currentUser={currentUser}
          users={users ?? [currentUser]}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setActiveOtherExpenseId(null)}
          onSaveDntt={async (pid, eid, dntt, unc) => {
            if (!onSaveOtherExpenseDntt) {
              return { ok: false, error: 'Chưa kết nối thao tác lưu ĐNTT chi phí ngoài.' };
            }
            return onSaveOtherExpenseDntt(pid, eid, dntt, unc);
          }}
          onTh3CheckDocs={onAccountantCheckTh3Docs}
          onDirectorReviewTh3Dntt={onDirectorReviewTh3Dntt}
          onFinalizeOtherExpense={onFinalizeOtherExpense}
        />
      )}

      {/* MODAL: Field PO Proposal Detail Viewer (Mở cho TẤT CẢ các vai trò) */}
      {viewingProposal && (
        <FieldPoProposalDetailModal
          project={project}
          proposal={viewingProposal}
          currentUser={currentUser}
          users={users}
          linkedPo={
            viewingProposal.linkedPoId
              ? pos.find((p) => p.id === viewingProposal.linkedPoId) ?? null
              : pos.find((p) => p.linkedFieldProposalId === viewingProposal.id) ?? null
          }
          onClose={() => setViewingProposalId(null)}
          onPmReview={
            onReviewFieldPoProposalByPm
              ? async (proposalId, decision, note) => {
                  const res = await onReviewFieldPoProposalByPm(
                    project.id,
                    proposalId,
                    decision,
                    note
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text:
                        decision === 'REQUEST_REVISION'
                          ? `Đã gửi yêu cầu chỉnh sửa đề xuất "${viewingProposal.partnerName}" về Giám sát.`
                          : `Đã phê duyệt đề xuất "${viewingProposal.partnerName}" và chuyển sang ${
                              accountantDelegationInfo.isDelegated
                                ? 'Kế toán (Kiêm PO)'
                                : 'Purchasing'
                            }.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onRequestSupplement={
            onRequestFieldPoProposalSupplement
              ? async (proposalId, missingFields, note) => {
                  const res = await onRequestFieldPoProposalSupplement(
                    project.id,
                    proposalId,
                    missingFields,
                    note
                  );
                  if (res.ok) {
                    const creatorUser = (users ?? []).find(
                      (u) => u.id === viewingProposal.createdById
                    );
                    const creatorIsSup =
                      creatorUser?.role === 'SITE_SUPERVISOR' ||
                      (!creatorUser && viewingProposal.createdById !== project.leadPmId);
                    setFeedback({
                      type: 'ok',
                      text: creatorIsSup
                        ? `Đã gửi yêu cầu BỔ SUNG thông tin cho "${viewingProposal.partnerName}" về Giám sát & PM.`
                        : `Đã gửi yêu cầu BỔ SUNG thông tin cho "${viewingProposal.partnerName}" về PM phụ trách.`,
                    });
                  }
                  return res;
                }
              : undefined
          }
          onCreatePoFromProposal={
            canStrictEditOrDeletePo
              ? (prop) => openCreateFromProposal(prop)
              : undefined
          }
          onEditAndResubmit={
            onResubmitFieldPoProposal
              ? (prop) => setEditingProposalId(prop.id)
              : undefined
          }
          onOpenLinkedPo={(linked) => openEditPo(linked)}
          onCancelProposal={
            onCancelFieldProposal
              ? (prop) =>
                  setCancelTarget({
                    kind: 'PROPOSAL',
                    id: prop.id,
                    title: prop.partnerName,
                    subtitle: prop.workScope,
                    amount: prop.amount,
                  })
              : undefined
          }
          onHardDeleteProposal={
            onHardDeleteCancelledItem
              ? async (prop) => {
                  const res = await onHardDeleteCancelledItem(
                    project.id,
                    'PROPOSAL',
                    prop.id
                  );
                  if (res.ok) {
                    setFeedback({
                      type: 'ok',
                      text: `Đã xóa hẳn đề xuất "${prop.partnerName}" khỏi hệ thống.`,
                    });
                    if (viewingProposalId === prop.id) {
                      setViewingProposalId(null);
                    }
                  }
                  return res;
                }
              : undefined
          }
        />
      )}

      {/* MODAL: Field PO Proposal Create / Edit & Resubmit */}
      {(fieldProposalModalOpen || Boolean(editingProposal)) &&
        (editingProposal ? Boolean(onResubmitFieldPoProposal) : Boolean(onCreateFieldPoProposal)) && (
          <FieldPoProposalModal
            key={editingProposal ? `edit-${editingProposal.id}` : 'create-field-proposal'}
            project={project}
            currentUser={currentUser}
            partnerDirectory={partnerDirectory}
            editingProposal={editingProposal}
            onClose={() => {
              setFieldProposalModalOpen(false);
              setEditingProposalId(null);
            }}
            onSubmit={async (payload) => {
              if (editingProposal && onResubmitFieldPoProposal) {
                const res = await onResubmitFieldPoProposal(
                  project.id,
                  editingProposal.id,
                  payload
                );
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text:
                      editingProposal.status === 'NEEDS_SUPPLEMENT'
                        ? `Đã cập nhật bổ sung "${payload.partnerName}" và gửi lại ${
                            accountantDelegationInfo.isDelegated
                              ? 'Kế toán (Kiêm PO)'
                              : 'Purchasing'
                          }.`
                        : `Đã chỉnh sửa đề xuất "${payload.partnerName}" và gửi lại PM phê duyệt.`,
                  });
                }
                return res;
              }
              if (!onCreateFieldPoProposal) {
                return { ok: false, error: 'Chưa kết nối thao tác gửi đề xuất.' };
              }
              const res = await onCreateFieldPoProposal(project.id, payload);
              if (res.ok) {
                const isPmDirect =
                  currentUser.role === 'PM' ||
                  currentUser.role === 'PROJECT_DIRECTOR' ||
                  currentUser.role === 'SUPER_ADMIN';
                setFeedback({
                  type: 'ok',
                  text: isPmDirect
                    ? `Đã tự động duyệt kỹ thuật đề xuất "${payload.partnerName}" & chuyển thẳng sang ${
                        accountantDelegationInfo.isDelegated
                          ? 'Kế toán (Kiêm PO)'
                          : 'Purchasing'
                      }.`
                    : 'Đã gửi đề xuất Tổ thợ / Vật tư ngoài chờ PM phụ trách phê duyệt.',
                });
              }
              return res;
            }}
          />
        )}

      {/* MODAL: Quick Other Expense / Reimbursement */}
      {otherExpenseModalOpen && onCreateThreeFlowExpense && (
        <QuickOtherExpenseModal
          project={project}
          currentUser={currentUser}
          onClose={() => setOtherExpenseModalOpen(false)}
          onSubmit={async (payload) => {
            const res = await onCreateThreeFlowExpense(project.id, payload);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: 'Đã gửi đề xuất Chi phí ngoài / Hoàn ứng thành công.',
              });
              if (roleGroup !== 'ACCOUNTANT') {
                setActiveFilter('OTHER_EXPENSE');
              }
            }
            return res;
          }}
        />
      )}

      {/* MODAL: Reject Field PO Proposal */}
      {rejectingProposal && onRejectFieldPoProposal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Từ chối đề xuất công trường"
          className="fixed inset-0 z-[85] bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">
                Từ chối đề xuất: {rejectingProposal.partnerName}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Nhập lý do để gửi thông báo lại cho {rejectingProposal.createdByName}.
              </p>
            </div>
            <div className="p-5">
              <textarea
                rows={3}
                value={rejectProposalReason}
                onChange={(e) => setRejectProposalReason(e.target.value)}
                placeholder="Nhập lý do từ chối..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-500 focus:outline-none"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingProposal(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await onRejectFieldPoProposal(
                    project.id,
                    rejectingProposal.id,
                    rejectProposalReason
                  );
                  if (!res.ok) {
                    setFeedback({
                      type: 'err',
                      text: res.error || 'Không thể từ chối đề xuất.',
                    });
                  } else {
                    setFeedback({
                      type: 'ok',
                      text: `Đã từ chối đề xuất của ${rejectingProposal.partnerName}.`,
                    });
                    setRejectingProposal(null);
                    setRejectProposalReason('');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL: Smart PO Proposal (AI Quotation OCR -> Auto Draft PO) */}
      <SmartPoProposalModal
        isOpen={smartProposalOpen}
        onClose={() => {
          setSmartProposalOpen(false);
          setProposalBasePo(null);
        }}
        project={project}
        currentUser={currentUser}
        directoryPartners={partnerDirectory}
        prefillBasePo={proposalBasePo}
        onSubmitDraftPo={async (payload) => {
          if (!onUpsertPurchaseOrder) {
            setFeedback({
              type: 'err',
              text: 'Chưa kết nối thao tác tạo PO Đề xuất.',
            });
            return false;
          }
          const res = await onUpsertPurchaseOrder(project.id, payload);
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể tạo PO Đề xuất.',
            });
            return false;
          }
          const modeNote = payload.isAddendum
            ? ` (PO Phát sinh · Phụ lục HĐ ${payload.contractNumber}, đã cộng dồn KT-02)`
            : '';
          setFeedback({
            type: 'ok',
            text: `Đã tạo ${res.purchaseOrder?.poNumber ?? payload.poNumber}${modeNote} cho ${payload.partnerName} và chuyển lên Purchasing!`,
          });
          setActiveFilter('ALL');
          return true;
        }}
      />

      {/* MODAL: Purchasing Request Missing Info */}
      <RequestMissingInfoModal
        isOpen={Boolean(requestingMissingInfoPoId)}
        po={
          requestingMissingInfoPoId
            ? pos.find((p) => p.id === requestingMissingInfoPoId) ?? null
            : null
        }
        onClose={() => setRequestingMissingInfoPoId(null)}
        onConfirm={async (fields, note) => {
          if (!requestingMissingInfoPoId || !onRequestPoMissingInfo) return;
          const res = await onRequestPoMissingInfo(
            project.id,
            requestingMissingInfoPoId,
            fields,
            note
          );
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể gửi yêu cầu bổ sung thông tin.',
            });
          } else {
            setFeedback({
              type: 'ok',
              text: 'Đã gửi yêu cầu bổ sung thông tin về cho PM / Giám sát.',
            });
          }
        }}
      />

      {/* MODAL: PM / Supervisor 1-Tap Supplement Missing Info */}
      <SupplementMissingInfoModal
        isOpen={Boolean(supplementingPoId)}
        projectId={project.id}
        po={
          supplementingPoId
            ? pos.find((p) => p.id === supplementingPoId) ?? null
            : null
        }
        onClose={() => setSupplementingPoId(null)}
        onSubmit={async (patch) => {
          if (!supplementingPoId || !onSubmitPoSupplement) return;
          const res = await onSubmitPoSupplement(
            project.id,
            supplementingPoId,
            patch
          );
          if (!res.ok) {
            setFeedback({
              type: 'err',
              text: res.error || 'Không thể cập nhật thông tin bổ sung.',
            });
          } else {
            setFeedback({
              type: 'ok',
              text: 'Đã cập nhật trực tiếp vào PO Đề xuất và thông báo lại cho Purchasing!',
            });
          }
        }}
      />

      {/* MODAL: Hủy bỏ Đề xuất / PO (Lưu vết minh bạch) */}
      {cancelTarget && (
        <PoCancelModal
          title={cancelTarget.title}
          subtitle={cancelTarget.subtitle}
          amount={cancelTarget.amount}
          kindLabel={
            cancelTarget.kind === 'PO'
              ? 'Đơn đặt hàng (PO)'
              : cancelTarget.kind === 'CONTRACTOR'
              ? 'Mục dự kiến chưa lập PO'
              : 'Đề xuất đặt hàng'
          }
          onClose={() => setCancelTarget(null)}
          onConfirm={async (reason) => {
            if (cancelTarget.kind === 'PO') {
              if (!onCancelPurchaseOrder) {
                return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ PO.' };
              }
              const res = await onCancelPurchaseOrder(project.id, cancelTarget.id, reason);
              if (res.ok) {
                setFeedback({
                  type: 'ok',
                  text: `Đã hủy bỏ ${cancelTarget.title} — Lý do: ${reason}`,
                });
                if (workspacePoId === cancelTarget.id) {
                  closeUnifiedWorkspace();
                }
              }
              return res;
            }
            if (cancelTarget.kind === 'CONTRACTOR') {
              if (!onCancelContractor) {
                return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ mục dự kiến.' };
              }
              const res = await onCancelContractor(project.id, cancelTarget.id, reason);
              if (res.ok) {
                setFeedback({
                  type: 'ok',
                  text: `Đã hủy bỏ mục dự kiến "${cancelTarget.title}" — Lý do: ${reason}`,
                });
                if (prefillContractor?.id === cancelTarget.id) {
                  closeUnifiedWorkspace();
                }
              }
              return res;
            }
            if (!onCancelFieldProposal) {
              return { ok: false, error: 'Chưa kết nối thao tác hủy bỏ đề xuất.' };
            }
            const res = await onCancelFieldProposal(project.id, cancelTarget.id, reason);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: `Đã hủy bỏ đề xuất "${cancelTarget.title}" — Lý do: ${reason}`,
              });
              if (viewingProposalId === cancelTarget.id) {
                setViewingProposalId(null);
              }
              if (prefillFieldProposal?.id === cancelTarget.id) {
                closeUnifiedWorkspace();
              }
            }
            return res;
          }}
        />
      )}

      {/* MODAL: Điều chỉnh PO (Lưu lịch sử Rev.01/02 + Đồng bộ HĐ, ĐNTT, KT-02) */}
      {adjustingPoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === adjustingPoId);
          if (!targetPo || !onAdjustPurchaseOrder) return null;
          return (
            <PoAdjustModal
              po={targetPo}
              onClose={() => setAdjustingPoId(null)}
              onSaveAdjustment={async (payload) => {
                const res = await onAdjustPurchaseOrder(project.id, targetPo.id, payload);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã điều chỉnh ${targetPo.poNumber} (${targetPo.partnerName}), lưu lịch sử Rev.${String(
                      (targetPo.revision || 0) + 1
                    ).padStart(2, '0')} và tự động đồng bộ Hợp đồng / ĐNTT / KT-02.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}

      {/* MODAL: Quản lý yêu cầu Purchasing kiểm tra bất thường / nghi ngờ trùng PO */}
      {auditRequestPoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === auditRequestPoId);
          if (!targetPo || !onRequestPurchasingAudit) return null;
          const siblingPos = duplicatePoStats.getSiblingActivePos(targetPo);
          return (
            <PoAuditRequestModal
              po={targetPo}
              siblingPos={siblingPos}
              onClose={() => setAuditRequestPoId(null)}
              onSubmit={async (poId, auditNote) => {
                const res = await onRequestPurchasingAudit(project.id, poId, auditNote);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã gửi yêu cầu Purchasing kiểm tra ${targetPo.poNumber} (${targetPo.partnerName}) và đồng bộ Supabase.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}
      {/* MODAL: Xử lý trùng PO (Hủy bỏ / Gộp thành Phụ lục / Xác nhận 2 PO độc lập) */}
      {resolvingDuplicatePoId &&
        (() => {
          const targetPo = pos.find((p) => p.id === resolvingDuplicatePoId);
          if (!targetPo) return null;
          const siblingPos = duplicatePoStats.getSiblingActivePos(targetPo);
          return (
            <PoDuplicateResolveModal
              project={project}
              targetPo={targetPo}
              siblingPos={siblingPos}
              paymentRequests={paymentRequests}
              onClose={() => setResolvingDuplicatePoId(null)}
              onCancelDuplicate={async (poId, reason) => {
                if (!onDirectCancelDuplicatePo) {
                  return { ok: false, error: 'Chưa kết nối thao tác hủy PO trùng.' };
                }
                const res = await onDirectCancelDuplicatePo(project.id, poId, reason);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã hủy & gỡ bỏ PO trùng ${targetPo.poNumber} (${targetPo.partnerName}), tự động trừ khỏi KT-02 và gửi thông báo cho Giám đốc & Kế toán.`,
                  });
                }
                return res;
              }}
              onMergeAsAddendum={async (dupPoId, targetRootPoId) => {
                if (!onMergeDuplicatePoAsInlineAddendum) {
                  return { ok: false, error: 'Chưa kết nối thao tác gộp Phụ lục phát sinh.' };
                }
                const res = await onMergeDuplicatePoAsInlineAddendum(
                  project.id,
                  dupPoId,
                  targetRootPoId
                );
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã chuyển ${targetPo.poNumber} thành Phụ lục phát sinh gộp vào PO gốc và gộp gọn trên 1 dòng KT-02 duy nhất.`,
                  });
                }
                return res;
              }}
              onMarkIndependent={async (poId, note) => {
                if (!onMarkDuplicatePosIndependent) {
                  return { ok: false, error: 'Chưa kết nối thao tác xác nhận 2 PO độc lập.' };
                }
                const res = await onMarkDuplicatePosIndependent(project.id, poId, note);
                if (res.ok) {
                  setFeedback({
                    type: 'ok',
                    text: `Đã xác nhận các PO của "${targetPo.partnerName}" là các gói độc lập hợp lệ và tắt nhãn cảnh báo trùng.`,
                  });
                }
                return res;
              }}
            />
          );
        })()}

      {/* MODAL: SOẠN BIÊN BẢN THANH LÝ HỢP ĐỒNG (CHỈNH SỬA TOÀN VĂN, LƯU & IN PDF) */}
      {showLiquidationModal && liquidationDraft && (() => {
        const targetPoForLiq =
          (project.purchaseOrders ?? []).find((p) => p.id === liquidationDraft.poId) ?? null;
        if (!targetPoForLiq) return null;
        const remainingAmount = Math.max(
          0,
          liquidationDraft.settlementAmount -
            liquidationDraft.deductionAmount -
            liquidationDraft.paidAmount
        );

        const handleRegenerateBody = () => {
          setLiquidationDraft((prev) =>
            prev
              ? {
                  ...prev,
                  bodyText: buildDefaultLiquidationText({
                    targetPo: targetPoForLiq,
                    liquidationNo: prev.liquidationNo,
                    liquidationDate: prev.liquidationDate,
                    liquidationLocation: prev.liquidationLocation,
                    liquidationCompletionDate: prev.liquidationCompletionDate,
                    contractTotalAmount: prev.contractTotalAmount,
                    settlementAmount: prev.settlementAmount,
                    paidAmount: prev.paidAmount,
                    deductionAmount: prev.deductionAmount,
                    deductionNote: prev.deductionNote,
                  }),
                }
              : prev
          );
        };

        const handleSaveLiquidation = async () => {
          setIsSavingLiquidation(true);
          const prevEntry = contractDocVault[targetPoForLiq.id] ?? { files: [] };
          const vaultRes = await persistContractDocVault({
            ...contractDocVault,
            [targetPoForLiq.id]: {
              ...prevEntry,
              liquidationNo: liquidationDraft.liquidationNo,
              liquidationDate: liquidationDraft.liquidationDate,
              liquidationLocation: liquidationDraft.liquidationLocation,
              liquidationCompletionDate: liquidationDraft.liquidationCompletionDate,
              liquidationDeductionAmount: liquidationDraft.deductionAmount,
              liquidationDeductionNote: liquidationDraft.deductionNote,
              liquidationText: liquidationDraft.bodyText,
              liquidationUpdatedAt: new Date().toISOString(),
              liquidationUpdatedByName: currentUser.name,
            },
          });

          if (onUpdateLinkedContract) {
            const liqFields = {
              liquidationNo: liquidationDraft.liquidationNo,
              liquidationDate: liquidationDraft.liquidationDate,
              liquidationLocation: liquidationDraft.liquidationLocation,
              liquidationCompletionDate: liquidationDraft.liquidationCompletionDate,
              liquidationDeductionAmount: liquidationDraft.deductionAmount,
              liquidationDeductionNote: liquidationDraft.deductionNote,
            };
            if (targetPoForLiq.partnerType === 'LABOR' && targetPoForLiq.hdgktgData) {
              await onUpdateLinkedContract(project.id, targetPoForLiq.id, {
                hdgktgData: { ...targetPoForLiq.hdgktgData, ...liqFields },
              });
            }
          }

          setIsSavingLiquidation(false);
          if (vaultRes.ok) {
            setFeedback({
              type: 'ok',
              text: `Đã lưu Biên bản Thanh lý Hợp đồng ${liquidationDraft.liquidationNo}.`,
            });
          } else {
            setFeedback({
              type: 'err',
              text: vaultRes.error || 'Không lưu được Biên bản Thanh lý.',
            });
          }
        };

        const handlePrintLiquidationPdf = () => {
          const iframe = document.createElement('iframe');
          iframe.style.position = 'fixed';
          iframe.style.right = '0';
          iframe.style.bottom = '0';
          iframe.style.width = '0';
          iframe.style.height = '0';
          iframe.style.border = '0';
          document.body.appendChild(iframe);
          const doc = iframe.contentDocument || iframe.contentWindow?.document;
          if (!doc) {
            document.body.removeChild(iframe);
            return;
          }
          const escaped = liquidationDraft.bodyText
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          doc.open();
          doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${liquidationDraft.liquidationNo}</title><style>@page{size:A4;margin:18mm 20mm;}body{font-family:"Times New Roman",serif;font-size:13pt;line-height:1.55;color:#111;white-space:pre-wrap;}</style></head><body>${escaped}</body></html>`);
          doc.close();
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          window.setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 1500);
        };

        return (
          <div
            className="fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
            onClick={() => setShowLiquidationModal(false)}
          >
            <div
              className="w-full max-w-4xl max-h-[94vh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
                    <ScrollText className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>Soạn Biên bản Thanh lý Hợp đồng</span>
                  </h3>
                  <p className="text-[11px] text-slate-300 truncate">
                    {targetPoForLiq.partnerName} · HĐ/PO: {targetPoForLiq.contractNumber || targetPoForLiq.poNumber}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLiquidationModal(false)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3 flex-1 bg-slate-100">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-xl bg-white border border-slate-200 p-2.5">
                    <p
                      contentEditable={canFreeEditForms}
                      suppressContentEditableWarning
                      className="text-[10px] font-bold text-slate-500 outline-none focus:ring-1 focus:ring-blue-400 rounded px-0.5"
                    >
                      Giá trị HĐ gốc
                    </p>
                    <p className="font-black text-slate-900 tabular-nums mt-0.5">
                      {formatVND(liquidationDraft.contractTotalAmount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white border border-blue-200 p-2.5">
                    <p
                      contentEditable={canFreeEditForms}
                      suppressContentEditableWarning
                      className="text-[10px] font-bold text-blue-700 outline-none focus:ring-1 focus:ring-blue-400 rounded px-0.5"
                    >
                      Giá trị Quyết toán thực tế
                    </p>
                    <input
                      type="number"
                      value={liquidationDraft.settlementAmount}
                      onChange={(e) =>
                        setLiquidationDraft((prev) =>
                          prev ? { ...prev, settlementAmount: Number(e.target.value) || 0 } : prev
                        )
                      }
                      className="mt-0.5 w-full font-black text-blue-900 tabular-nums bg-blue-50/70 border border-blue-200 rounded-md px-1.5 py-0.5 outline-none"
                    />
                  </div>
                  <div className="rounded-xl bg-white border border-emerald-200 p-2.5">
                    <p
                      contentEditable={canFreeEditForms}
                      suppressContentEditableWarning
                      className="text-[10px] font-bold text-emerald-700 outline-none focus:ring-1 focus:ring-blue-400 rounded px-0.5"
                    >
                      Đã thanh toán các đợt trước
                    </p>
                    <p className="font-black text-emerald-800 tabular-nums mt-0.5">
                      {formatVND(liquidationDraft.paidAmount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-gradient-to-r from-amber-300 to-yellow-300 border border-amber-400 p-2.5">
                    <p
                      contentEditable={canFreeEditForms}
                      suppressContentEditableWarning
                      className="text-[10px] font-extrabold text-amber-950 outline-none focus:ring-1 focus:ring-blue-400 rounded px-0.5"
                    >
                      Còn lại phải thanh toán
                    </p>
                    <p className="font-black text-slate-950 tabular-nums mt-0.5">
                      {formatVND(remainingAmount)}
                    </p>
                  </div>
                </div>

                {/* Metadata Inputs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white border border-slate-200 rounded-xl p-3 text-xs">
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600">Số biên bản</span>
                    <input
                      type="text"
                      value={liquidationDraft.liquidationNo}
                      onChange={(e) =>
                        setLiquidationDraft((prev) =>
                          prev ? { ...prev, liquidationNo: e.target.value } : prev
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600">Ngày lập</span>
                    <input
                      type="date"
                      value={liquidationDraft.liquidationDate}
                      onChange={(e) =>
                        setLiquidationDraft((prev) =>
                          prev ? { ...prev, liquidationDate: e.target.value } : prev
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600">Địa điểm</span>
                    <input
                      type="text"
                      value={liquidationDraft.liquidationLocation}
                      onChange={(e) =>
                        setLiquidationDraft((prev) =>
                          prev ? { ...prev, liquidationLocation: e.target.value } : prev
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600">Khấu trừ (VNĐ)</span>
                    <input
                      type="number"
                      value={liquidationDraft.deductionAmount}
                      onChange={(e) =>
                        setLiquidationDraft((prev) =>
                          prev ? { ...prev, deductionAmount: Number(e.target.value) || 0 } : prev
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 font-bold tabular-nums"
                    />
                  </label>
                </div>

                {/* Word-like A4 Editable Body */}
                <div className="bg-white border border-slate-300 rounded-xl shadow-sm p-3 sm:p-5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-slate-700">
                      Toàn văn Biên bản Thanh lý (chỉnh sửa trực tiếp như Word)
                    </span>
                    <button
                      type="button"
                      onClick={handleRegenerateBody}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer"
                    >
                      Cập nhật lại số liệu vào văn bản
                    </button>
                  </div>
                  <textarea
                    rows={18}
                    value={liquidationDraft.bodyText}
                    onChange={(e) =>
                      setLiquidationDraft((prev) =>
                        prev ? { ...prev, bodyText: e.target.value } : prev
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 focus:border-blue-500 p-4 font-serif text-[13px] leading-relaxed text-slate-900 bg-white outline-none resize-y"
                  />
                </div>
              </div>

              <div className="px-4 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowLiquidationModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Đóng
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrintLiquidationPdf}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>In PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingLiquidation}
                    onClick={() => void handleSaveLiquidation()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                  >
                    {isSavingLiquidation ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>{isSavingLiquidation ? 'Đang lưu...' : 'Lưu Biên bản'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {/* MODAL: CHỐT QUYẾT TOÁN (PLHĐ / PO PHÁT SINH / THANH LÝ) CHO PURCHASING */}
      {settlementModalPoId && (() => {
        const settlePo =
          (project.purchaseOrders ?? []).find((p) => p.id === settlementModalPoId) ?? null;
        if (!settlePo) return null;
        const settleLocked = resolvePoLockedTaxBreakdown(settlePo);
        const settlePaid = getPoPaidAmountForLiquidation(settlePo);
        const settleRemaining = Math.max(0, settleLocked.grandTotal - settlePaid);
        const isLaborPo = settlePo.partnerType === 'LABOR';
        const previewAddBreakdown = calculateLockedPoTaxBreakdown({
          baseAmount: Math.abs(settlementAddendumPreTax || 0),
          partnerType: settlePo.partnerType,
          vatRatePercent: isLaborPo ? 0 : settlementAddendumVat,
          tncnRatePercent: isLaborPo ? resolveLaborTncnRateForPo(settlePo) : 0,
        });
        const signedAddTotal =
          settlementAddendumPreTax < 0
            ? -previewAddBreakdown.grandTotal
            : previewAddBreakdown.grandTotal;

        const handleCreateInlineAddendum = async () => {
          if (!onUpsertInlineAddendum) {
            setFeedback({ type: 'err', text: 'Chưa kết nối thao tác tạo PO phát sinh.' });
            return;
          }
          if (!settlementAddendumScope.trim() || !settlementAddendumPreTax) {
            setFeedback({
              type: 'err',
              text: 'Vui lòng nhập hạng mục phát sinh và giá trị trước thuế (khác 0).',
            });
            return;
          }
          setIsSavingSettlementAddendum(true);
          try {
            const res = await onUpsertInlineAddendum(project.id, settlePo.id, {
              workScope: settlementAddendumScope.trim(),
              preTaxAmount: settlementAddendumPreTax,
              vatPercent: isLaborPo ? 0 : settlementAddendumVat,
              note: settlementAddendumNote.trim() || undefined,
            });
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: `Đã tạo PO phát sinh cho ${settlePo.poNumber} (${formatVND(signedAddTotal)}).`,
              });
              setSettlementAddendumScope('');
              setSettlementAddendumPreTax(0);
              setSettlementAddendumNote('');
              setSettlementModalPoId(null);
            } else {
              setFeedback({
                type: 'err',
                text: res.error || 'Không thể lưu PO phát sinh.',
              });
            }
          } finally {
            setIsSavingSettlementAddendum(false);
          }
        };

        return (
          <div
            data-testid="purchasing-settlement-modal"
            className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    📜 Chốt Quyết toán · {settlePo.poNumber}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">{settlePo.partnerName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSettlementModalPoId(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 text-xs">
                <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/70">
                  <div className="p-3">
                    <p className="text-[11px] text-slate-500">Giá trị PO Gốc (sau thuế)</p>
                    <p className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                      {formatVND(settleLocked.grandTotal)}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[11px] text-slate-500">Đã thanh toán</p>
                    <p className="text-sm font-extrabold text-emerald-700 tabular-nums mt-0.5">
                      {formatVND(settlePaid)}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[11px] text-slate-500">Còn lại theo PO Gốc</p>
                    <p className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                      {formatVND(settleRemaining)}
                    </p>
                  </div>
                </div>

                {/* 1. TẠO PO PHÁT SINH / PHỤ LỤC PHÁT SINH */}
                <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-900">
                      1. Tạo PO Phát sinh (tự động gộp nhóm với PO Gốc)
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSettlementModalPoId(null);
                        setShowFullListView(false);
                        setThreeTabMode('PO');
                        setDirectIsCreatingNew(true);
                        setDirectSelectedPoId(null);
                        setDirectPrefillProposal(null);
                        setDirectPrefillContractor({
                          id: `addendum-${settlePo.id}`,
                          name: settlePo.partnerName,
                          trade: `Phát sinh — ${settlePo.workScope}`,
                          quotedAmount: 0,
                          contactPerson: settlePo.partnerAttention,
                          contactPhone: settlePo.partnerMobile,
                          status: 'Chờ Purchasing xử lý',
                          note: `PO phát sinh từ ${settlePo.poNumber}`,
                        });
                        setOpenedFormMode('PO');
                      }}
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      Hoặc lập PO Phụ độc lập →
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Nội dung hạng mục phát sinh
                      </label>
                      <input
                        type="text"
                        value={settlementAddendumScope}
                        onChange={(e) => setSettlementAddendumScope(e.target.value)}
                        placeholder="VD: Phát sinh thêm 12m2 vách thạch cao theo hiện trạng..."
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:border-slate-900 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Giá trị trước thuế (VNĐ)
                      </label>
                      <CurrencyInput
                        value={settlementAddendumPreTax}
                        onChangeValue={(val) => setSettlementAddendumPreTax(val)}
                        allowNegative
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {isLaborPo ? 'TNCN áp dụng (%)' : 'Thuế VAT (%)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        disabled={isLaborPo}
                        value={isLaborPo ? resolveLaborTncnRateForPo(settlePo) : settlementAddendumVat}
                        onChange={(e) => setSettlementAddendumVat(Number(e.target.value) || 0)}
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tổng sau thuế (Khóa chuẩn)
                      </label>
                      <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-end font-extrabold text-slate-900 tabular-nums">
                        {formatVND(signedAddTotal)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      disabled={isSavingSettlementAddendum}
                      onClick={() => void handleCreateInlineAddendum()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {isSavingSettlementAddendum ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>Lưu PO Phát sinh</span>
                    </button>
                  </div>
                </div>

                {/* 2. PHỤ LỤC HỢP ĐỒNG & THANH LÝ HỢP ĐỒNG */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 p-4 space-y-2.5">
                    <p className="font-bold text-slate-900">2. Phụ lục Hợp đồng (PLHĐ)</p>
                    <p className="text-[11px] text-slate-500">
                      Tải file scan Phụ lục đã ký hoặc mở trình soạn thảo Hợp đồng chuẩn.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload scan PLHĐ</span>
                        <input
                          type="file"
                          multiple
                          accept=".pdf,image/*,.doc,.docx"
                          className="hidden"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []);
                            e.currentTarget.value = '';
                            if (picked.length > 0) {
                              void handleInlineRowDocUpload(
                                settlePo,
                                picked,
                                'SIGNED_CONTRACT',
                                '[PLHĐ]'
                              );
                            }
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSettlementModalPoId(null);
                          setShowFullListView(false);
                          setDirectIsCreatingNew(false);
                          setDirectSelectedPoId(settlePo.id);
                          setThreeTabMode('CONTRACT');
                          setOpenedFormMode('CONTRACT');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                      >
                        Mở Form Hợp đồng
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-4 space-y-2.5">
                    <p className="font-bold text-slate-900">3. Biên bản Thanh lý Hợp đồng</p>
                    <p className="text-[11px] text-slate-500">
                      Soạn nhanh mẫu Thanh lý chuẩn để in PDF ký hoặc tải lên bản scan đã ký.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSettlementModalPoId(null);
                          openLiquidationEditorForPo(settlePo);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                      >
                        <ScrollText className="w-3.5 h-3.5" />
                        <span>Soạn BB Thanh lý</span>
                      </button>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload scan Thanh lý</span>
                        <input
                          type="file"
                          multiple
                          accept=".pdf,image/*"
                          className="hidden"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []);
                            e.currentTarget.value = '';
                            if (picked.length > 0) {
                              void handleInlineRowDocUpload(
                                settlePo,
                                picked,
                                'LIQUIDATION_OTHER'
                              );
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: GỢI Ý ĐƠN GIÁ CŨ TỪ CÁC DỰ ÁN TRƯỚC */}
      {showHistoryPricesModal && (
        <div
          data-testid="purchasing-history-prices-modal"
          className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-4xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <History className="w-4 h-4 text-slate-700" />
                  <span>Gợi ý đơn giá cũ từ các dự án trước</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tổng hợp đơn giá đã chốt từ các đơn đặt hàng (PO) trước đây để đối chiếu nhanh khi đàm phán.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryPricesModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200 bg-white">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={historyPriceQuery}
                  onChange={(e) => setHistoryPriceQuery(e.target.value)}
                  placeholder="Tìm theo tên vật tư, hạng mục, nhà cung cấp hoặc mã dự án..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:border-slate-900 outline-none"
                />
              </div>
            </div>

            <div className="overflow-auto flex-1">
              {filteredHistoricalPrices.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Không tìm thấy dữ liệu đơn giá cũ phù hợp.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 border-b border-slate-300 text-[11px] font-bold text-slate-700">
                    <tr>
                      <th className="py-2 px-3 border-r border-slate-200">Dự án / PO</th>
                      <th className="py-2 px-3 border-r border-slate-200">Nhà cung cấp / Tổ thợ</th>
                      <th className="py-2 px-3 border-r border-slate-200">Hạng mục / Quy cách</th>
                      <th className="py-2 px-3 border-r border-slate-200 text-center">ĐVT</th>
                      <th className="py-2 px-3 border-r border-slate-200 text-right">Đơn giá chốt</th>
                      <th className="py-2 px-3 text-right">Chép</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredHistoricalPrices.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 border-r border-slate-200 whitespace-nowrap">
                          <span className="font-mono font-bold text-slate-900">{item.projectCode}</span>
                          <span className="block text-[10px] text-slate-500">
                            {item.poNumber} · {item.poDate ? formatDateVN(item.poDate) : '—'}
                          </span>
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200 font-semibold text-slate-800">
                          {item.partnerName}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200 text-slate-700">
                          {item.itemName}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200 text-center text-slate-600">
                          {item.unit}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200 text-right font-bold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatVND(item.unitPrice)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(
                                `${item.itemName} | ${item.partnerName} | ${formatVND(item.unitPrice)}/${item.unit} (${item.projectCode})`
                              );
                              setFeedback({
                                type: 'ok',
                                text: `Đã sao chép đơn giá ${formatVND(item.unitPrice)}/${item.unit} của "${item.partnerName}".`,
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Chép</span>
                          </button>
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

      {/* MODAL: SCAN CCCD TỰ TRA MST CÁ NHÂN */}
      {showCccdLookupModal && (
        <div
          data-testid="purchasing-cccd-lookup-modal"
          className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <ScanLine className="w-4 h-4 text-slate-700" />
                <span>Scan CCCD &amp; Tự tra MST cá nhân</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowCccdLookupModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <label className="flex flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-slate-300 hover:border-slate-500 bg-slate-50/70 p-4 text-center cursor-pointer transition-colors">
                {isScanningCccd ? (
                  <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
                ) : (
                  <CreditCard className="w-5 h-5 text-slate-600" />
                )}
                <span className="font-bold text-slate-800">
                  {isScanningCccd
                    ? 'Đang quét ảnh CCCD...'
                    : 'Chọn hoặc thả ảnh chụp mặt trước CCCD'}
                </span>
                <span className="text-[11px] text-slate-500">
                  Tự động đọc số CCCD 12 số, Họ tên và tra Mã số thuế cá nhân
                </span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (f) void handleScanCccdFile(f);
                  }}
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Số CCCD (12 số)
                    </label>
                    <input
                      type="text"
                      value={cccdNumberInput}
                      onChange={(e) => setCccdNumberInput(e.target.value)}
                      placeholder="Nhập 12 số CCCD..."
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-900 focus:border-slate-900 outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isLookingUpMst}
                    onClick={() => void handleLookupPersonalMst(cccdNumberInput)}
                    className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {isLookingUpMst ? 'Đang tra...' : 'Tra MST cá nhân'}
                  </button>
                </div>

                {cccdScanStatus && (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                    {cccdScanStatus}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Mã số thuế (MST cá nhân)
                    </label>
                    <input
                      type="text"
                      value={cccdTaxCode}
                      onChange={(e) => setCccdTaxCode(e.target.value)}
                      placeholder="10 số MST..."
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono font-bold text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Họ và tên cá nhân / Tổ trưởng
                    </label>
                    <input
                      type="text"
                      value={cccdFullName}
                      onChange={(e) => setCccdFullName(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <a
                  href={`https://masothue.com/Search/?q=${encodeURIComponent(
                    cccdNumberInput.replace(/\D/g, '')
                  )}&type=auto`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Mở cổng tra MST cá nhân</span>
                </a>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        `Họ tên: ${cccdFullName} | CCCD: ${cccdNumberInput} | MST: ${cccdTaxCode}`
                      );
                      setFeedback({
                        type: 'ok',
                        text: 'Đã sao chép thông tin CCCD & MST cá nhân.',
                      });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép</span>
                  </button>
                  {cccdTargetPoId && onUpsertPurchaseOrder && (
                    <button
                      type="button"
                      onClick={async () => {
                        const targetPo = (project.purchaseOrders ?? []).find(
                          (p) => p.id === cccdTargetPoId
                        );
                        if (!targetPo) return;
                        const res = await onUpsertPurchaseOrder(project.id, {
                          ...targetPo,
                          partnerIdCard: cccdNumberInput.trim() || targetPo.partnerIdCard,
                          partnerTaxCode: cccdTaxCode.trim() || targetPo.partnerTaxCode,
                          partnerName: cccdFullName.trim() || targetPo.partnerName,
                          partnerDob: cccdDob.trim() || targetPo.partnerDob,
                          partnerAddress: cccdAddress.trim() || targetPo.partnerAddress,
                        });
                        if (res.ok) {
                          setFeedback({
                            type: 'ok',
                            text: `Đã cập nhật CCCD & MST vào ${targetPo.poNumber}.`,
                          });
                          setShowCccdLookupModal(false);
                        } else {
                          setFeedback({
                            type: 'err',
                            text: res.error || 'Không thể lưu CCCD & MST vào PO.',
                          });
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                    >
                      Lưu vào PO
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
