import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  CreditCard,
  FileWarning,
  Landmark,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import {
  AcceptanceRecord,
  ExpenseItem,
  PaymentRequest,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  calculateBonusDistribution,
  calculateExpenseAfterTax,
  calculateProjectFinancials,
  evaluateScheduleTaskProgress,
  getLocalDateStr,
  isExpenseActiveRecord,
} from '../../utils/calculations';
import {
  calculateClientPaymentSchedule,
  formatIsoDateVn,
} from '../../utils/clientPayments';
import { calculateLockedPoTaxBreakdown } from '../../utils/poTaxFormula';
import { resolveProjectProgressPercent } from '../../utils/projectProgress';
import { resolveLaborTncnRateForPo } from '../../utils/purchaseOrders';
import { evaluateDnttPoLimit } from '../../utils/documentApprovals';
import type { MissingInfoFieldKey } from '../../utils/poProposalWorkflow';
import type { UnifiedPoTabId } from '../../utils/unifiedPoWorkspace';
import {
  evaluateBankReceiptLedgerRecordGuidance,
  getBankReceiptLedgerKey,
  loadProjectBankReceiptLedger,
  type BankReceiptLedgerRecord,
} from '../bank-receipt-import/receiptReconciler';

export type CleanExecutiveTabTarget =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'clientCashflow'
  | 'schedule'
  | 'handover';

export type RadarGroupId =
  | 'urgentApprovals'
  | 'budgetProfit'
  | 'missingReceiptDocs'
  | 'clientCashflow'
  | 'vendorPayables'
  | 'scheduleIssues'
  | 'settlementBonus';

export type RadarSeverity = 'red' | 'amber' | 'green';

export interface SiteIssueCardShared {
  id: string;
  category: 'CHO_CDT' | 'THIEU_NHAN_CONG' | 'CHAM_VAT_TU' | 'SAI_KHAC_BAN_VE';
  categoryLabel: string;
  note: string;
  photoUrls?: string[];
  reportedById: string;
  reportedByName: string;
  reportedAt: string;
  status: 'OPEN' | 'RESOLVED';
  resolvedByName?: string;
  resolvedAt?: string;
}

export interface ExecutiveRadarHeaderProps {
  project: Project;
  currentUser: UserAccount;
  users?: UserAccount[];
  acceptanceRecords?: AcceptanceRecord[];
  onNavigateTab: (tab: CleanExecutiveTabTarget) => void;
  onOpenPoWorkspaceModal?: (opts: {
    poId: string;
    initialTab?: UnifiedPoTabId;
    installmentId?: string | null;
  }) => void;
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
  onApproveExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRejectExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onLeaderReviewOtherExpense?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorReviewTh3Dntt?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export type QuickApprovalItem =
  | {
      kind: 'PO';
      key: string;
      po: PurchaseOrder;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
      badgeLabel: string;
    }
  | {
      kind: 'ADDENDUM';
      key: string;
      po: PurchaseOrder;
      addendumId: string;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
      badgeLabel: string;
    }
  | {
      kind: 'OVER_LIMIT_DNTT';
      key: string;
      po?: PurchaseOrder;
      paymentRequest: PaymentRequest;
      overLimitAmount: number;
      approvedPoLimit: number;
      cumulativeTotal: number;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
      badgeLabel: string;
    }
  | {
      kind: 'EXPENSE';
      key: string;
      expense: ExpenseItem;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
      badgeLabel: string;
    };

export interface MissingReceiptDocItem {
  id: string;
  vendor: string;
  referenceCode: string;
  transactionDate: string;
  amount: number;
  missingDocs: string[];
  statusLabel: string;
  daysSince: number;
  matchedPoId?: string;
}

export interface ClientStageAlertItem {
  stage: string | number;
  label: string;
  amount: number;
  expectedDate: string;
  daysLate: number;
  daysUntil: number;
  isOverdue: boolean;
}

export interface VendorPayableAlertItem {
  id: string;
  vendor: string;
  refCode: string;
  label: string;
  amount: number;
  daysLate: number;
  poId?: string;
  installmentId?: string;
  isAccepted: boolean;
}

export interface DelayedTaskAlertItem {
  id: string;
  wbs?: string;
  name: string;
  actual: number;
  planned: number;
  lagPct: number;
  endLateDays: number;
}

export interface ExecutiveHomeBadge {
  id: string;
  label: string;
  tone: 'red' | 'amber';
}

export interface ExecutiveProjectAlertSummary {
  // 1. Duyệt gấp
  quickApprovalItems: QuickApprovalItem[];
  overLimitDnttCount: number;
  pendingPoCount: number;
  pendingExpenseCount: number;
  urgentApprovalSeverity: RadarSeverity;
  // 2. Ngân sách & Lợi nhuận
  initialBudget: number;
  totalCommittedSpend: number;
  netRevenue: number;
  isOverBudget: boolean;
  overBudgetVnd: number;
  targetMargin: number;
  actualMargin: number;
  marginShortfallPct: number;
  isBelowMargin: boolean;
  budgetProfitSeverity: RadarSeverity;
  // 3. Biên lai NH thiếu chứng từ
  missingReceiptDocs: MissingReceiptDocItem[];
  missingReceiptTotalAmount: number;
  missingReceiptSeverity: RadarSeverity;
  // 4. Tiến độ thu tiền CĐT
  overdueClientStages: ClientStageAlertItem[];
  upcomingClientStages: ClientStageAlertItem[];
  overdueClientTotal: number;
  totalReceivedFromClient: number;
  totalRemainingFromClient: number;
  clientCashflowSeverity: RadarSeverity;
  // 5. Công nợ chi trả Nhà thầu & Tổ thợ
  vendorPayables: VendorPayableAlertItem[];
  vendorPayablesTotal: number;
  overdueVendorPayableCount: number;
  vendorPayableSeverity: RadarSeverity;
  // 6. Tiến độ thi công & Vướng mắc hiện trường
  delayedTasks: DelayedTaskAlertItem[];
  openIssues: Array<SiteIssueCardShared & { daysOpen: number }>;
  scheduleIssuesSeverity: RadarSeverity;
  // 7. Quyết toán & Chốt thưởng cuối dự án
  isProjectFinishedOrHandedOver: boolean;
  isBonusFinalized: boolean;
  isBonusPaid: boolean;
  estimatedTeamBonusPool: number;
  settlementBonusMessage: string;
  settlementBonusSeverity: RadarSeverity;
  // Rollups
  redGroupCount: number;
  amberGroupCount: number;
  totalAlertItems: number;
  homeBadges: ExecutiveHomeBadge[];
}

export function loadBankReceiptLedgerSync(project: Project): BankReceiptLedgerRecord[] {
  const byKey = new Map<string, BankReceiptLedgerRecord>();
  const rawHeader = project.sampleHeader as unknown as Record<string, unknown> | undefined;
  const fromHeader = rawHeader?._bankReceiptRefs;
  if (Array.isArray(fromHeader)) {
    for (const rec of fromHeader as BankReceiptLedgerRecord[]) {
      if (!rec) continue;
      const key = String(rec.referenceCode || rec.confirmedAt || Math.random());
      byKey.set(key, rec);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(getBankReceiptLedgerKey(project.id));
      if (raw) {
        const parsed = JSON.parse(raw) as BankReceiptLedgerRecord[];
        if (Array.isArray(parsed)) {
          for (const rec of parsed) {
            if (!rec) continue;
            const key = String(rec.referenceCode || rec.confirmedAt || Math.random());
            if (!byKey.has(key)) byKey.set(key, rec);
          }
        }
      }
    }
  } catch {
    // ignore storage read error
  }
  return Array.from(byKey.values());
}

function loadOpenSiteIssuesSync(project: Project): SiteIssueCardShared[] {
  const map = new Map<string, SiteIssueCardShared>();
  const fromHeader = (
    project.sampleHeader as { _siteIssueCards?: SiteIssueCardShared[] } | undefined
  )?._siteIssueCards;
  if (Array.isArray(fromHeader)) {
    for (const item of fromHeader) {
      if (item?.id) map.set(item.id, item);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(`nikkoh_site_issues_${project.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SiteIssueCardShared[];
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) map.set(item.id, item);
          }
        }
      }
    }
  } catch {
    // ignore storage read error
  }
  return Array.from(map.values())
    .filter((i) => i.status === 'OPEN')
    .sort((a, b) => String(b.reportedAt || '').localeCompare(String(a.reportedAt || '')));
}

export function computeExecutiveProjectAlertSummary(
  project: Project,
  users?: UserAccount[],
  acceptanceRecords?: AcceptanceRecord[],
  externalBankLedger?: BankReceiptLedgerRecord[] | null
): ExecutiveProjectAlertSummary {
  const todayStr = getLocalDateStr();
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const calcDaysDiff = (isoDate?: string): number => {
    if (!isoDate) return 0;
    const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(ms) || !Number.isFinite(todayMs)) return 0;
    return Math.round((todayMs - ms) / (1000 * 60 * 60 * 24));
  };

  const projectFinancials = calculateProjectFinancials(project);
  const bonusSummary = calculateBonusDistribution(project, users ?? []);
  const clientPaymentSummary = calculateClientPaymentSchedule(project);

  // ============================================================================
  // 1. DUYỆT GẤP (PO mới + Phụ lục phát sinh + ĐNTT vượt hạn mức PO + Chi ngoài)
  // ============================================================================
  const quickApprovalItems: QuickApprovalItem[] = [];
  let pendingPoCount = 0;
  let overLimitDnttCount = 0;
  let pendingExpenseCount = 0;

  for (const po of project.purchaseOrders ?? []) {
    if (po.status === 'CANCELLED') continue;
    const baseAmt =
      po.partnerType === 'LABOR' &&
      typeof po.laborTotalNet === 'number' &&
      po.laborTotalNet > 0
        ? po.laborTotalNet
        : po.preTaxAmount;
    const lockedTax = calculateLockedPoTaxBreakdown({
      baseAmount: baseAmt,
      partnerType: po.partnerType,
      vatRatePercent: po.partnerType === 'LABOR' ? 0 : po.vatPercent,
      tncnRatePercent: po.partnerType === 'LABOR' ? resolveLaborTncnRateForPo(po) : 0,
    });

    const needsDirectorPoApproval =
      po.status === 'COMPLETED' &&
      !po.directorApproval &&
      po.proposalStatus !== 'NEEDS_SUPPLEMENT';

    if (needsDirectorPoApproval) {
      pendingPoCount += 1;
      quickApprovalItems.push({
        kind: 'PO',
        key: `po-${po.id}`,
        po,
        title: `${po.poNumber} · ${po.partnerName}`,
        subtitle: po.workScope || 'Đơn đặt hàng mới chờ Giám đốc phê duyệt',
        amount: lockedTax.grandTotal,
        dateLabel: po.poDate ? formatDateVN(po.poDate) : 'Mới gửi',
        badgeLabel: 'PO mới',
      });
    }

    for (const add of po.inlineAddendums ?? []) {
      if (add.status === 'PENDING_DIRECTOR') {
        pendingPoCount += 1;
        quickApprovalItems.push({
          kind: 'ADDENDUM',
          key: `add-${po.id}-${add.id}`,
          po,
          addendumId: add.id,
          title: `Phát sinh ${add.addendumPoNumber || add.contractAddendumNumber || po.poNumber} · ${po.partnerName}`,
          subtitle: add.workScope || add.note || 'Phụ lục phát sinh chờ Giám đốc duyệt',
          amount: Number(add.totalAmount) || 0,
          dateLabel: add.createdAt ? formatDateVN(add.createdAt.slice(0, 10)) : 'Mới gửi',
          badgeLabel: 'PO Phát sinh',
        });
      }
    }
  }

  // ĐNTT vượt hạn mức PO (VD: NỘI THẤT SP (+6.696.000 đ)) đang chờ Giám đốc duyệt gỡ khóa cho Kế toán
  for (const req of project.paymentRequests ?? []) {
    if (req.status === 'PAID' || req.status === 'DRAFT') continue;
    if (req.directorApproval) continue;
    const linkedPo = (project.purchaseOrders ?? []).find((p) => p.id === req.poId);
    if (linkedPo?.status === 'CANCELLED') continue;
    const limitEval = evaluateDnttPoLimit(project, req);
    if (limitEval.isOverPoLimit) {
      overLimitDnttCount += 1;
      quickApprovalItems.push({
        kind: 'OVER_LIMIT_DNTT',
        key: `dntt-over-${req.id}`,
        po: linkedPo,
        paymentRequest: req,
        overLimitAmount: limitEval.overLimitAmount,
        approvedPoLimit: limitEval.approvedPoLimit,
        cumulativeTotal: limitEval.cumulativeTotal,
        title: `${req.partnerName || linkedPo?.partnerName || 'Nhà thầu'} (+${formatVND(limitEval.overLimitAmount)})`,
        subtitle: `ĐNTT vượt hạn mức PO (${linkedPo?.poNumber || req.poNumberDisplay || req.requestNumber} · ${req.installmentLabel || 'Đợt TT'}) — Lũy kế ${formatVND(limitEval.cumulativeTotal)} / Hạn mức ${formatVND(limitEval.approvedPoLimit)}`,
        amount: Number(req.actualPaymentAmount || req.requestedAmount || 0),
        dateLabel: req.requestDate ? formatDateVN(req.requestDate) : 'Chờ duyệt',
        badgeLabel: 'ĐNTT vượt hạn mức PO',
      });
    }
  }

  for (const exp of project.expenses ?? []) {
    if (!isExpenseActiveRecord(exp)) continue;
    const wfStatus = exp.workflowStatus;
    const isPendingLeader =
      wfStatus === 'PENDING_LEADER_APPROVAL' || wfStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL';
    const isLegacyPending = !wfStatus && exp.approvalStatus === 'Chờ duyệt';

    if (isPendingLeader || isLegacyPending) {
      pendingExpenseCount += 1;
      quickApprovalItems.push({
        kind: 'EXPENSE',
        key: `exp-${exp.id}`,
        expense: exp,
        title: `Chi ngoài · ${exp.category}`,
        subtitle: exp.description || 'Đề xuất chi phí ngoài dự án',
        amount: calculateExpenseAfterTax(exp) || exp.preTaxAmount || 0,
        dateLabel: exp.date ? formatDateVN(exp.date) : 'Mới gửi',
        badgeLabel: 'Chi ngoài',
      });
    }
  }

  // Sort urgent items: OVER_LIMIT_DNTT first, then PO/ADDENDUM, then EXPENSE
  quickApprovalItems.sort((a, b) => {
    const rank = (k: QuickApprovalItem['kind']) =>
      k === 'OVER_LIMIT_DNTT' ? 0 : k === 'PO' || k === 'ADDENDUM' ? 1 : 2;
    return rank(a.kind) - rank(b.kind) || b.amount - a.amount;
  });

  const urgentApprovalSeverity: RadarSeverity =
    quickApprovalItems.length > 0 ? 'red' : 'green';

  // ============================================================================
  // 2. NGÂN SÁCH & LỢI NHUẬN DỰ ÁN
  // ============================================================================
  const initialBudget = projectFinancials.initialBudget || 0;
  const totalCommittedSpend = projectFinancials.totalCommittedSpend || 0;
  const netRevenue = projectFinancials.netRevenue || 0;
  const isOverBudget = initialBudget > 0 && totalCommittedSpend > initialBudget;
  const overBudgetVnd = Math.max(0, Math.round(totalCommittedSpend - initialBudget));
  const targetMargin =
    bonusSummary.profitThresholdPercent || project.profitThresholdPercent || 25;
  const profitBeforeBonus = Number(projectFinancials.profitBeforeBonus || 0);
  const actualMargin =
    netRevenue > 0 ? Math.round((profitBeforeBonus / netRevenue) * 1000) / 10 : 0;
  const marginShortfallPct = Math.max(0, Math.round((targetMargin - actualMargin) * 10) / 10);
  const isBelowMargin = netRevenue > 0 && actualMargin < targetMargin;
  const budgetProfitSeverity: RadarSeverity =
    isOverBudget || isBelowMargin
      ? 'red'
      : netRevenue > 0 && actualMargin < targetMargin + 3
      ? 'amber'
      : 'green';

  // ============================================================================
  // 3. ĐÃ CHI BIÊN LAI NH NHƯNG THIẾU CHỨNG TỪ (PO / HĐ / ĐNTT)
  // ============================================================================
  const ledgerSource =
    externalBankLedger && externalBankLedger.length > 0
      ? externalBankLedger
      : loadBankReceiptLedgerSync(project);
  const missingReceiptDocs: MissingReceiptDocItem[] = [];
  for (const rec of ledgerSource) {
    const guidance = evaluateBankReceiptLedgerRecordGuidance(project, rec);
    if (guidance.missingDocs.length > 0) {
      missingReceiptDocs.push({
        id: `rcpt-${rec.referenceCode || rec.confirmedAt}`,
        vendor: rec.recipientName || 'Chuyển khoản NH',
        referenceCode: rec.referenceCode || '—',
        transactionDate: rec.transactionDate || '',
        amount: Number(rec.amount) || 0,
        missingDocs: guidance.missingDocs,
        statusLabel: guidance.statusLabel,
        daysSince: Math.max(0, calcDaysDiff(rec.transactionDate)),
        matchedPoId: guidance.matchedPo?.id,
      });
    }
  }
  missingReceiptDocs.sort((a, b) => b.amount - a.amount || b.daysSince - a.daysSince);
  const missingReceiptTotalAmount = missingReceiptDocs.reduce((sum, r) => sum + r.amount, 0);
  const missingReceiptSeverity: RadarSeverity =
    missingReceiptDocs.some((r) => r.missingDocs.includes('PO')) ||
    missingReceiptDocs.length >= 3
      ? 'red'
      : missingReceiptDocs.length > 0
      ? 'amber'
      : 'green';

  // ============================================================================
  // 4. TIẾN ĐỘ THU TIỀN CĐT (Quá hạn & Sắp đến hạn <= 7 ngày)
  // ============================================================================
  const overdueClientStages: ClientStageAlertItem[] = [];
  const upcomingClientStages: ClientStageAlertItem[] = [];
  for (const s of clientPaymentSummary.stages) {
    if (s.received || s.isNotApplicable || s.expectedAmount <= 0 || !s.expectedDate) continue;
    const diff = calcDaysDiff(s.expectedDate);
    if (diff > 0) {
      overdueClientStages.push({
        stage: s.stage,
        label: s.label,
        amount: s.expectedAmount,
        expectedDate: s.expectedDate,
        daysLate: diff,
        daysUntil: 0,
        isOverdue: true,
      });
    } else if (diff >= -7) {
      upcomingClientStages.push({
        stage: s.stage,
        label: s.label,
        amount: s.expectedAmount,
        expectedDate: s.expectedDate,
        daysLate: 0,
        daysUntil: Math.abs(diff),
        isOverdue: false,
      });
    }
  }
  const overdueClientTotal = overdueClientStages.reduce((sum, s) => sum + s.amount, 0);
  const clientCashflowSeverity: RadarSeverity =
    overdueClientStages.length > 0
      ? 'red'
      : upcomingClientStages.length > 0
      ? 'amber'
      : 'green';

  // ============================================================================
  // 5. CÔNG NỢ CHI TRẢ NHÀ THẦU & TỔ THỢ (Đã nghiệm thu / Tới hạn chưa chi)
  // ============================================================================
  const acceptedTitles = new Set(
    (acceptanceRecords ?? [])
      .filter((r) => r.projectId === project.id && r.status === 'Đạt')
      .map((r) => r.title.toLowerCase())
  );
  const vendorPayables: VendorPayableAlertItem[] = [];
  const seenPayableKeys = new Set<string>();

  for (const pr of project.paymentRequests ?? []) {
    if (pr.status === 'PAID' || pr.status === 'DRAFT') continue;
    const po = (project.purchaseOrders ?? []).find((p) => p.id === pr.poId);
    if (po?.status === 'CANCELLED') continue;
    const refDate = pr.requestDate?.slice(0, 10) || pr.createdAt?.slice(0, 10);
    const diff = refDate ? calcDaysDiff(refDate) : 0;
    const isAccepted = Boolean(
      po?.poNumber &&
        Array.from(acceptedTitles).some((t) => t.includes(po.poNumber.toLowerCase()))
    );
    if (pr.status === 'APPROVED_WAITING_PAYMENT' || pr.status === 'COMPLETED' || diff >= 0) {
      const key = `pr-${pr.id}`;
      if (!seenPayableKeys.has(key)) {
        seenPayableKeys.add(key);
        vendorPayables.push({
          id: key,
          vendor: pr.partnerName || po?.partnerName || 'Nhà thầu',
          refCode: po?.poNumber || pr.poNumberDisplay || pr.requestNumber,
          label: pr.installmentLabel || 'ĐNTT chờ chi trả',
          amount: Number(pr.actualPaymentAmount || pr.requestedAmount || 0),
          daysLate: Math.max(0, diff),
          poId: pr.poId,
          installmentId: pr.installmentId,
          isAccepted,
        });
      }
    }
  }

  for (const po of project.purchaseOrders ?? []) {
    if (po.status === 'CANCELLED' || po.status === 'DRAFT') continue;
    const basePoDate = po.poDate?.slice(0, 10);
    const baseMs = basePoDate ? Date.parse(`${basePoDate}T00:00:00Z`) : NaN;
    const isAccepted = Boolean(
      po.poNumber &&
        Array.from(acceptedTitles).some((t) => t.includes(po.poNumber.toLowerCase()))
    );
    for (const inst of po.installments ?? []) {
      if (inst.isPaid) continue;
      // Skip if an active paymentRequest already represents this installment
      const hasActivePr = (project.paymentRequests ?? []).some(
        (pr) => pr.poId === po.id && pr.installmentId === inst.id && pr.status !== 'PAID'
      );
      if (hasActivePr) continue;

      const dueMs = Number.isFinite(baseMs)
        ? baseMs + (Number(inst.paymentDays || 0) || 0) * 86_400_000
        : NaN;
      const dueIso = Number.isFinite(dueMs) ? new Date(dueMs).toISOString().slice(0, 10) : '';
      const diff = dueIso ? calcDaysDiff(dueIso) : 0;

      if (isAccepted || (dueIso && diff >= -3)) {
        const key = `poinst-${po.id}-${inst.id}`;
        if (!seenPayableKeys.has(key)) {
          seenPayableKeys.add(key);
          vendorPayables.push({
            id: key,
            vendor: po.partnerName || po.poNumber,
            refCode: po.poNumber,
            label: isAccepted
              ? `${inst.label || 'Đợt thanh toán'} · Đã nghiệm thu`
              : inst.label || 'Đợt thanh toán PO tới hạn',
            amount: Number(inst.amount) || 0,
            daysLate: Math.max(0, diff),
            poId: po.id,
            installmentId: inst.id,
            isAccepted,
          });
        }
      }
    }
  }
  vendorPayables.sort((a, b) => b.daysLate - a.daysLate || b.amount - a.amount);
  const vendorPayablesTotal = vendorPayables.reduce((sum, v) => sum + v.amount, 0);
  const overdueVendorPayableCount = vendorPayables.filter((v) => v.daysLate > 0).length;
  const vendorPayableSeverity: RadarSeverity =
    overdueVendorPayableCount > 0 ? 'red' : vendorPayables.length > 0 ? 'amber' : 'green';

  // ============================================================================
  // 6. TIẾN ĐỘ THI CÔNG & VƯỚNG MẮC HIỆN TRƯỜNG
  // ============================================================================
  const displayedProgressPct = resolveProjectProgressPercent(project);
  const projectPastEnd =
    Boolean(project.endDate) &&
    String(project.endDate).slice(0, 10) < todayStr &&
    project.stage !== 'COMPLETED' &&
    !project.handoverAccepted;
  const delayedTasks: DelayedTaskAlertItem[] = (project.scheduleTasks ?? [])
    .map((t) => {
      const ev = evaluateScheduleTaskProgress(t, todayStr);
      const lagPct = Math.max(0, Math.round(ev.plannedProgressToday - ev.actualProgress));
      const endLateDays =
        t.plannedEnd && t.plannedEnd.slice(0, 10) < todayStr && ev.actualProgress < 100
          ? Math.max(1, calcDaysDiff(t.plannedEnd))
          : 0;
      return {
        id: t.id,
        wbs: t.wbs,
        name: t.name,
        actual: ev.actualProgress,
        planned: ev.plannedProgressToday,
        lagPct,
        endLateDays,
      };
    })
    .filter((t) => t.lagPct > 0 || t.endLateDays > 0)
    .sort((a, b) => b.lagPct - a.lagPct || b.endLateDays - a.endLateDays);

  const openIssues = loadOpenSiteIssuesSync(project).map((iss) => ({
    ...iss,
    daysOpen: Math.max(0, calcDaysDiff(iss.reportedAt)),
  }));

  const scheduleIssuesSeverity: RadarSeverity =
    openIssues.length > 0 ||
    delayedTasks.some((t) => t.lagPct >= 10 || t.endLateDays > 0) ||
    (projectPastEnd && displayedProgressPct < 100)
      ? 'red'
      : delayedTasks.length > 0 || (displayedProgressPct <= 0 && project.stage !== 'COMPLETED')
      ? 'amber'
      : 'green';

  // ============================================================================
  // 7. QUYẾT TOÁN & CHỐT THƯỞNG CUỐI DỰ ÁN
  // ============================================================================
  const isProjectFinishedOrHandedOver =
    project.stage === 'COMPLETED' ||
    Boolean(project.handoverAccepted) ||
    Boolean(project.settlementCompletedDate);
  const isBonusFinalized = Boolean(project.bonusSettlement);
  const isBonusPaid = project.bonusSettlement?.status === 'PAID';
  const estimatedTeamBonusPool = Math.max(
    0,
    Math.round(bonusSummary.bonusPoolAmount || bonusSummary.baseTeamBonusPool || 0)
  );

  let settlementBonusSeverity: RadarSeverity = 'green';
  let settlementBonusMessage = 'Dự án đang triển khai — chưa tới bước chốt thưởng cuối kỳ.';
  if (isProjectFinishedOrHandedOver) {
    if (!isBonusFinalized) {
      settlementBonusSeverity = 'red';
      settlementBonusMessage =
        'Dự án đã hoàn thành/quyết toán nhưng CHƯA chốt bảng thưởng cho team dự án.';
    } else if (!isBonusPaid) {
      settlementBonusSeverity = 'amber';
      settlementBonusMessage =
        'Đã chốt bảng thưởng — đang chờ Kế toán giải ngân thưởng cho team dự án.';
    } else {
      settlementBonusSeverity = 'green';
      settlementBonusMessage = 'Đã hoàn tất quyết toán và giải ngân thưởng cho toàn team.';
    }
  }

  const severities: RadarSeverity[] = [
    urgentApprovalSeverity,
    budgetProfitSeverity,
    missingReceiptSeverity,
    clientCashflowSeverity,
    vendorPayableSeverity,
    scheduleIssuesSeverity,
    settlementBonusSeverity,
  ];
  const redGroupCount = severities.filter((s) => s === 'red').length;
  const amberGroupCount = severities.filter((s) => s === 'amber').length;

  const totalAlertItems =
    quickApprovalItems.length +
    (isOverBudget || isBelowMargin ? 1 : 0) +
    missingReceiptDocs.length +
    overdueClientStages.length +
    upcomingClientStages.length +
    vendorPayables.length +
    delayedTasks.length +
    openIssues.length +
    (projectPastEnd && displayedProgressPct < 100 ? 1 : 0) +
    (settlementBonusSeverity !== 'green' ? 1 : 0);

  // ============================================================================
  // HUY HIỆU TÓM TẮT CHO THẺ DỰ ÁN NGOÀI TRANG CHỦ (GIÁM ĐỐC / GĐDA)
  // ============================================================================
  const homeBadges: ExecutiveHomeBadge[] = [];
  if (overLimitDnttCount > 0) {
    homeBadges.push({
      id: 'over-limit-dntt',
      label: `🔴 ${overLimitDnttCount} chờ duyệt vượt hạn mức`,
      tone: 'red',
    });
  }
  const otherApprovalsCount = pendingPoCount + pendingExpenseCount;
  if (otherApprovalsCount > 0) {
    homeBadges.push({
      id: 'pending-approvals',
      label: `🔴 ${otherApprovalsCount} PO/Chi chờ duyệt`,
      tone: 'red',
    });
  }
  if (missingReceiptDocs.length > 0) {
    homeBadges.push({
      id: 'missing-receipt-docs',
      label: `🟠 ${missingReceiptDocs.length} khoản thiếu HĐ/ĐNTT`,
      tone: missingReceiptSeverity === 'red' ? 'red' : 'amber',
    });
  }
  if (isBelowMargin) {
    homeBadges.push({
      id: 'low-margin',
      label: `⚠️ LN trước thưởng ${Math.round(actualMargin)}% < ${targetMargin}%`,
      tone: 'red',
    });
  } else if (isOverBudget) {
    homeBadges.push({
      id: 'over-budget',
      label: `🔴 Vượt dự toán +${formatVND(overBudgetVnd)}`,
      tone: 'red',
    });
  }
  if (overdueClientStages.length > 0) {
    homeBadges.push({
      id: 'overdue-client',
      label: `🔴 CĐT trễ ${overdueClientStages.length} đợt`,
      tone: 'red',
    });
  }
  if (openIssues.length > 0 || delayedTasks.length > 0 || (projectPastEnd && displayedProgressPct < 100)) {
    homeBadges.push({
      id: 'site-delay',
      label:
        projectPastEnd && displayedProgressPct <= 0
          ? '🔴 Quá hạn · tiến độ chưa cập nhật'
          : projectPastEnd
          ? '🔴 Quá hạn · cần đóng hoặc gia hạn'
          : openIssues.length > 0
          ? `🟠 ${openIssues.length} vướng mắc hiện trường`
          : `🟠 ${delayedTasks.length} hạng mục chậm tiến độ`,
      tone: openIssues.length > 0 || projectPastEnd ? 'red' : 'amber',
    });
  }
  if (settlementBonusSeverity !== 'green') {
    homeBadges.push({
      id: 'bonus-unsettled',
      label: isBonusFinalized ? '🟠 Chờ chi thưởng team' : '🔴 Chưa chốt thưởng team',
      tone: settlementBonusSeverity === 'red' ? 'red' : 'amber',
    });
  }

  return {
    quickApprovalItems,
    overLimitDnttCount,
    pendingPoCount,
    pendingExpenseCount,
    urgentApprovalSeverity,
    initialBudget,
    totalCommittedSpend,
    netRevenue,
    isOverBudget,
    overBudgetVnd,
    targetMargin,
    actualMargin,
    marginShortfallPct,
    isBelowMargin,
    budgetProfitSeverity,
    missingReceiptDocs,
    missingReceiptTotalAmount,
    missingReceiptSeverity,
    overdueClientStages,
    upcomingClientStages,
    overdueClientTotal,
    totalReceivedFromClient: clientPaymentSummary.totalReceivedFromClient,
    totalRemainingFromClient: clientPaymentSummary.totalRemainingFromClient,
    clientCashflowSeverity,
    vendorPayables,
    vendorPayablesTotal,
    overdueVendorPayableCount,
    vendorPayableSeverity,
    delayedTasks,
    openIssues,
    scheduleIssuesSeverity,
    isProjectFinishedOrHandedOver,
    isBonusFinalized,
    isBonusPaid,
    estimatedTeamBonusPool,
    settlementBonusMessage,
    settlementBonusSeverity,
    redGroupCount,
    amberGroupCount,
    totalAlertItems,
    homeBadges,
  };
}

export const ExecutiveRadarHeader: React.FC<ExecutiveRadarHeaderProps> = ({
  project,
  currentUser,
  users,
  acceptanceRecords,
  onNavigateTab,
  onOpenPoWorkspaceModal,
  onApprovePurchaseOrderTier,
  onRequestPoMissingInfo,
  onApproveInlineAddendumByDirector,
  onApprovePaymentRequestTier,
  onAccountantReturnPaymentRequest,
  onApproveExpense,
  onRejectExpense,
  onLeaderReviewOtherExpense,
  onDirectorReviewTh3Dntt,
}) => {
  const [refreshTick, setRefreshTick] = useState(0);
  const [liveBankLedger, setLiveBankLedger] = useState<BankReceiptLedgerRecord[] | null>(() =>
    loadBankReceiptLedgerSync(project)
  );
  const [expandedGroup, setExpandedGroup] = useState<RadarGroupId | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [returningKey, setReturningKey] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    const refreshBankLedger = async () => {
      const records = await loadProjectBankReceiptLedger(project.id);
      if (active) setLiveBankLedger(records);
    };
    void refreshBankLedger();

    const onSignal = () => {
      setRefreshTick((n) => n + 1);
      void refreshBankLedger();
    };
    window.addEventListener('nikkoh:site-issues-updated', onSignal);
    window.addEventListener('nikkoh:bank-receipt-ledger-updated', onSignal);
    window.addEventListener('storage', onSignal);
    return () => {
      active = false;
      window.removeEventListener('nikkoh:site-issues-updated', onSignal);
      window.removeEventListener('nikkoh:bank-receipt-ledger-updated', onSignal);
      window.removeEventListener('storage', onSignal);
    };
  }, [project.id]);

  const summary = useMemo(() => {
    void refreshTick;
    return computeExecutiveProjectAlertSummary(
      project,
      users,
      acceptanceRecords,
      liveBankLedger
    );
  }, [project, users, acceptanceRecords, liveBankLedger, refreshTick]);

  const toggleGroup = (id: RadarGroupId) => {
    setExpandedGroup((prev) => (prev === id ? null : id));
  };

  const handleApproveOneTap = async (item: QuickApprovalItem) => {
    setBusyKey(item.key);
    setFeedback(null);
    try {
      let res: { ok: boolean; error?: string } | void;
      if (item.kind === 'PO') {
        if (!onApprovePurchaseOrderTier) {
          setFeedback({ type: 'err', text: 'Chưa cấu hình luồng phê duyệt PO.' });
          return;
        }
        res = await onApprovePurchaseOrderTier(project.id, item.po.id, 'DIRECTOR');
      } else if (item.kind === 'ADDENDUM') {
        if (!onApproveInlineAddendumByDirector) {
          setFeedback({ type: 'err', text: 'Chưa cấu hình luồng duyệt phụ lục phát sinh.' });
          return;
        }
        res = await onApproveInlineAddendumByDirector(project.id, item.po.id, item.addendumId);
      } else if (item.kind === 'OVER_LIMIT_DNTT') {
        if (!onApprovePaymentRequestTier) {
          setFeedback({ type: 'err', text: 'Chưa cấu hình luồng duyệt ĐNTT vượt hạn mức.' });
          return;
        }
        res = await onApprovePaymentRequestTier(project.id, item.paymentRequest.id, 'DIRECTOR');
      } else {
        const wfStatus = item.expense.workflowStatus;
        if (wfStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' && onDirectorReviewTh3Dntt) {
          res = await onDirectorReviewTh3Dntt(project.id, item.expense.id, 'APPROVE');
        } else if (wfStatus === 'PENDING_LEADER_APPROVAL' && onLeaderReviewOtherExpense) {
          res = await onLeaderReviewOtherExpense(project.id, item.expense.id, 'APPROVE');
        } else {
          res = await onApproveExpense(project.id, item.expense.id);
        }
      }
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể phê duyệt mục này.' });
      } else {
        setFeedback({
          type: 'ok',
          text:
            item.kind === 'OVER_LIMIT_DNTT'
              ? `Đã duyệt ĐNTT vượt hạn mức: ${item.title} — Đã mở khóa chi cho Kế toán.`
              : `Đã phê duyệt: ${item.title}`,
        });
        if (returningKey === item.key) {
          setReturningKey(null);
          setReturnReason('');
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmReturnInline = async (item: QuickApprovalItem) => {
    const trimmed = returnReason.trim();
    if (!trimmed) {
      setFeedback({ type: 'err', text: 'Vui lòng nhập lý do trả lại ngắn gọn.' });
      return;
    }
    setBusyKey(item.key);
    setFeedback(null);
    try {
      let res: { ok: boolean; error?: string } | void;
      if (item.kind === 'PO' || item.kind === 'ADDENDUM') {
        if (!onRequestPoMissingInfo) {
          setFeedback({ type: 'err', text: 'Chưa cấu hình luồng trả lại PO.' });
          return;
        }
        res = await onRequestPoMissingInfo(project.id, item.po.id, ['OTHER'], trimmed);
      } else if (item.kind === 'OVER_LIMIT_DNTT') {
        if (!onAccountantReturnPaymentRequest) {
          setFeedback({ type: 'err', text: 'Chưa cấu hình luồng trả lại ĐNTT.' });
          return;
        }
        res = await onAccountantReturnPaymentRequest(project.id, item.paymentRequest.id, trimmed);
      } else {
        const wfStatus = item.expense.workflowStatus;
        if (wfStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' && onDirectorReviewTh3Dntt) {
          res = await onDirectorReviewTh3Dntt(project.id, item.expense.id, 'REJECT', trimmed);
        } else if (wfStatus === 'PENDING_LEADER_APPROVAL' && onLeaderReviewOtherExpense) {
          res = await onLeaderReviewOtherExpense(project.id, item.expense.id, 'REJECT', trimmed);
        } else {
          res = await onRejectExpense(project.id, item.expense.id);
        }
      }
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể trả lại mục này.' });
      } else {
        setFeedback({ type: 'ok', text: `Đã trả lại kèm lý do: ${item.title}` });
        setReturningKey(null);
        setReturnReason('');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const severityCardStyle = (sev: RadarSeverity, isActive: boolean) => {
    if (sev === 'red') {
      return isActive
        ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-300/80'
        : 'border-rose-300 bg-rose-50/60 hover:bg-rose-50';
    }
    if (sev === 'amber') {
      return isActive
        ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-300/80'
        : 'border-amber-300 bg-amber-50/60 hover:bg-amber-50';
    }
    return isActive
      ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-200'
      : 'border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50/60';
  };

  const severityTextClass = (sev: RadarSeverity) =>
    sev === 'red'
      ? 'text-rose-700'
      : sev === 'amber'
      ? 'text-amber-800'
      : 'text-emerald-700';

  const severityDotClass = (sev: RadarSeverity) =>
    sev === 'red'
      ? 'bg-rose-600'
      : sev === 'amber'
      ? 'bg-amber-500'
      : 'bg-emerald-600';

  const radarCards: Array<{
    id: RadarGroupId;
    num: string;
    title: string;
    icon: React.ReactNode;
    severity: RadarSeverity;
    headline: string;
    subline: string;
    targetTab: CleanExecutiveTabTarget;
  }> = [
    {
      id: 'urgentApprovals',
      num: '1',
      title: 'Duyệt Gấp (PO · ĐNTT · Chi)',
      icon: <ShieldAlert className="w-4 h-4 shrink-0" />,
      severity: summary.urgentApprovalSeverity,
      headline:
        summary.quickApprovalItems.length > 0
          ? `${summary.quickApprovalItems.length} phiếu chờ duyệt`
          : '0 phiếu chờ',
      subline:
        summary.overLimitDnttCount > 0
          ? `Gồm ${summary.overLimitDnttCount} ĐNTT vượt hạn mức PO`
          : summary.quickApprovalItems.length > 0
          ? `${summary.pendingPoCount} PO/PS · ${summary.pendingExpenseCount} chi ngoài`
          : 'Không có hồ sơ tồn đọng',
      targetTab: 'purchaseOrders',
    },
    {
      id: 'budgetProfit',
      num: '2',
      title: 'Ngân sách & LN trước thưởng',
      icon: <TrendingDown className="w-4 h-4 shrink-0" />,
      severity: summary.budgetProfitSeverity,
      headline: `${summary.actualMargin.toFixed(1)}% / ${summary.targetMargin}%`,
      subline: summary.isOverBudget
        ? `Vượt dự toán +${formatVND(summary.overBudgetVnd)}`
        : summary.isBelowMargin
        ? `Tụt ${summary.marginShortfallPct.toFixed(1)}% so với mục tiêu`
        : 'Trong ngưỡng an toàn',
      targetTab: 'expenses',
    },
    {
      id: 'missingReceiptDocs',
      num: '3',
      title: 'Biên lai NH thiếu chứng từ',
      icon: <FileWarning className="w-4 h-4 shrink-0" />,
      severity: summary.missingReceiptSeverity,
      headline:
        summary.missingReceiptDocs.length > 0
          ? `${summary.missingReceiptDocs.length} khoản thiếu HS`
          : 'Đủ chứng từ',
      subline:
        summary.missingReceiptDocs.length > 0
          ? `Tổng ${formatVND(summary.missingReceiptTotalAmount)}`
          : '100% biên lai NH đã đủ PO/HĐ/ĐNTT',
      targetTab: 'expenses',
    },
    {
      id: 'clientCashflow',
      num: '4',
      title: 'Tiến độ Thu tiền CĐT',
      icon: <Landmark className="w-4 h-4 shrink-0" />,
      severity: summary.clientCashflowSeverity,
      headline:
        summary.overdueClientStages.length > 0
          ? `${summary.overdueClientStages.length} đợt quá hạn`
          : summary.upcomingClientStages.length > 0
          ? `${summary.upcomingClientStages.length} đợt sắp đến hạn`
          : 'Đúng hạn',
      subline:
        summary.overdueClientStages.length > 0
          ? `Quá hạn ${formatVND(summary.overdueClientTotal)}`
          : `Còn phải thu ${formatVND(summary.totalRemainingFromClient)}`,
      targetTab: 'clientCashflow',
    },
    {
      id: 'vendorPayables',
      num: '5',
      title: 'Công nợ Chi Nhà thầu & Thợ',
      icon: <CreditCard className="w-4 h-4 shrink-0" />,
      severity: summary.vendorPayableSeverity,
      headline:
        summary.vendorPayables.length > 0
          ? `${summary.vendorPayables.length} đợt chờ chi`
          : '0 đợt tồn',
      subline:
        summary.vendorPayables.length > 0
          ? `${formatVND(summary.vendorPayablesTotal)}${summary.overdueVendorPayableCount > 0 ? ` · ${summary.overdueVendorPayableCount} trễ` : ''}`
          : 'Không có đợt tới hạn/nghiệm thu chưa chi',
      targetTab: 'purchaseOrders',
    },
    {
      id: 'scheduleIssues',
      num: '6',
      title: 'Tiến độ & Vướng mắc CT',
      icon: <CalendarClock className="w-4 h-4 shrink-0" />,
      severity: summary.scheduleIssuesSeverity,
      headline:
        summary.delayedTasks.length + summary.openIssues.length > 0
          ? `${summary.delayedTasks.length} chậm · ${summary.openIssues.length} vướng`
          : 'Bám tiến độ',
      subline:
        summary.openIssues.length > 0
          ? `Vướng mắc: ${summary.openIssues[0].categoryLabel}`
          : summary.delayedTasks.length > 0
          ? `Chậm lớn nhất -${summary.delayedTasks[0].lagPct}%`
          : 'Không có vướng mắc tồn đọng',
      targetTab: 'schedule',
    },
    {
      id: 'settlementBonus',
      num: '7',
      title: 'Quyết toán & Chốt thưởng',
      icon: <Award className="w-4 h-4 shrink-0" />,
      severity: summary.settlementBonusSeverity,
      headline:
        summary.settlementBonusSeverity === 'red'
          ? 'Chưa chốt thưởng'
          : summary.settlementBonusSeverity === 'amber'
          ? 'Chờ giải ngân thưởng'
          : summary.isBonusPaid
          ? 'Đã chi thưởng'
          : 'Đang triển khai',
      subline:
        summary.estimatedTeamBonusPool > 0
          ? `Quỹ thưởng dự kiến: ${formatVND(summary.estimatedTeamBonusPool)}`
          : 'Theo dõi kết thúc & chia thưởng team',
      targetTab: 'handover',
    },
  ];

  const renderApprovalRow = (item: QuickApprovalItem) => {
    const isBusy = busyKey === item.key;
    const isReturning = returningKey === item.key;
    const isOverLimit = item.kind === 'OVER_LIMIT_DNTT';
    return (
      <div
        key={item.key}
        data-testid={`quick-approval-row-${item.key}`}
        className={`px-4 py-3 space-y-2.5 transition-colors ${
          isOverLimit ? 'bg-rose-50/50 hover:bg-rose-50/80' : 'hover:bg-slate-50/70'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-extrabold text-[10px] ${
                  isOverLimit
                    ? 'bg-rose-600 text-white'
                    : item.kind === 'EXPENSE'
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-blue-100 text-blue-900 border border-blue-200'
                }`}
              >
                {item.badgeLabel}
              </span>
              <span className="font-extrabold text-slate-900">{item.title}</span>
              <span className="text-slate-400">·</span>
              <span className="text-[11px] text-slate-500 tabular-nums">{item.dateLabel}</span>
            </div>
            <p className="text-xs text-slate-600">{item.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between md:justify-end gap-2.5 shrink-0">
            <span
              className={`text-sm font-extrabold tabular-nums ${
                isOverLimit ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {formatVND(item.amount)}
            </span>
            <div className="flex items-center gap-1.5">
              {(item.kind === 'PO' || item.kind === 'ADDENDUM' || (item.kind === 'OVER_LIMIT_DNTT' && item.po)) &&
                onOpenPoWorkspaceModal && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenPoWorkspaceModal({
                        poId: item.po!.id,
                        initialTab: item.kind === 'OVER_LIMIT_DNTT' ? 'DNTT' : 'PO',
                        installmentId:
                          item.kind === 'OVER_LIMIT_DNTT'
                            ? item.paymentRequest.installmentId
                            : null,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <span>Xem phiếu</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              <button
                type="button"
                data-testid={`quick-approve-btn-${item.key}`}
                disabled={isBusy}
                onClick={() => void handleApproveOneTap(item)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isBusy ? 'Đang xử lý...' : '✅ Duyệt ngay'}</span>
              </button>
              <button
                type="button"
                data-testid={`quick-return-btn-${item.key}`}
                disabled={isBusy}
                onClick={() => {
                  if (isReturning) {
                    setReturningKey(null);
                    setReturnReason('');
                  } else {
                    setReturningKey(item.key);
                    setReturnReason('');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:border-rose-300 hover:text-rose-800 disabled:opacity-50 text-slate-700 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <CornerUpLeft className="w-3.5 h-3.5" />
                <span>↩️ Trả lại</span>
              </button>
            </div>
          </div>
        </div>

        {/* Ô nhập lý do trả lại gọn ngay tại chỗ trên dòng */}
        {isReturning && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 pl-0 md:pl-4">
            <input
              type="text"
              autoFocus
              data-testid={`quick-return-reason-${item.key}`}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleConfirmReturnInline(item);
                }
              }}
              placeholder="Nhập lý do trả lại để nhân sự chỉnh sửa ngay..."
              className="flex-1 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-rose-500"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid={`quick-return-confirm-${item.key}`}
                disabled={isBusy}
                onClick={() => void handleConfirmReturnInline(item)}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Xác nhận trả lại
              </button>
              <button
                type="button"
                onClick={() => {
                  setReturningKey(null);
                  setReturnReason('');
                }}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* BẢNG RA-ĐA 7 NHÓM CẢNH BÁO SỐNG CÒN DÀNH CHO GIÁM ĐỐC & GĐDA */}
      <section
        data-testid="clean-executive-radar"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                summary.redGroupCount > 0
                  ? 'text-rose-600'
                  : summary.amberGroupCount > 0
                  ? 'text-amber-600'
                  : 'text-emerald-600'
              }`}
            />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
              Việc cần xem trên dự án
            </h2>
            <span className="text-xs text-slate-500 hidden lg:inline">
              · Bấm từng dòng để mở chi tiết và xử lý
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
            {summary.redGroupCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">
                🔴 {summary.redGroupCount} khẩn cấp
              </span>
            )}
            {summary.amberGroupCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                🟡 {summary.amberGroupCount} lưu ý
              </span>
            )}
            {summary.redGroupCount === 0 && summary.amberGroupCount === 0 && (
              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                🟢 An toàn · 0 cảnh báo
              </span>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {radarCards.map((card) => {
            const isOpen = expandedGroup === card.id;
            return (
              <button
                key={card.id}
                type="button"
                data-testid={`clean-radar-${card.id}`}
                onClick={() => toggleGroup(card.id)}
                className={`w-full text-left px-3.5 py-3 min-h-[56px] cursor-pointer ${
                  isOpen ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${severityDotClass(card.severity)}`}
                      />
                      <span className="text-sm font-extrabold text-slate-900 break-words">
                        {card.num}. {card.title}
                      </span>
                    </div>
                    <p
                      className={`mt-1 text-base font-extrabold tabular-nums leading-snug break-words ${severityTextClass(
                        card.severity
                      )}`}
                    >
                      {card.headline}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600 leading-snug break-words">
                      {card.subline}
                    </p>
                  </div>
                  <span className={`shrink-0 mt-1 ${severityTextClass(card.severity)}`}>
                    {isOpen ? (
                      <ChevronUp className="w-5 h-5" />
                    ) : (
                      <ChevronDown className="w-5 h-5" />
                    )}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* INLINE DRILL-DOWN PANEL FOR SELECTED RADAR GROUP */}
        {expandedGroup && (
          <div
            data-testid={`clean-radar-detail-${expandedGroup}`}
            className="border-t border-slate-200 bg-slate-50/70"
          >
            {/* 1. DUYỆT GẤP DRILLDOWN */}
            {expandedGroup === 'urgentApprovals' && (
              <div className="bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 1. Duyệt Gấp (PO mới + ĐNTT vượt hạn mức PO + Chi ngoài)
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('purchaseOrders')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở toàn bộ Mua hàng PO</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {summary.quickApprovalItems.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    Không có PO, ĐNTT vượt hạn mức hay khoản chi ngoài nào đang chờ Giám đốc duyệt.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {summary.quickApprovalItems.map((item) => renderApprovalRow(item))}
                  </div>
                )}
              </div>
            )}

            {/* 2. NGÂN SÁCH & LỢI NHUẬN DRILLDOWN */}
            {expandedGroup === 'budgetProfit' && (
              <div className="p-4 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 2. Ngân sách &amp; Lợi nhuận dự án
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('expenses')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở Sổ Chi phí &amp; Biên lai NH</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                  <div className="rounded-lg border border-slate-200 p-3 bg-slate-50">
                    <p className="text-slate-500 font-semibold">Tổng cam kết chi vs Dự toán</p>
                    <p className="text-sm font-extrabold text-slate-900 mt-1">
                      {formatVND(summary.totalCommittedSpend)} / {formatVND(summary.initialBudget)}
                    </p>
                    {summary.isOverBudget ? (
                      <p className="text-rose-700 font-bold mt-1">
                        🔴 Vượt dự toán +{formatVND(summary.overBudgetVnd)}
                      </p>
                    ) : (
                      <p className="text-emerald-700 font-bold mt-1">🟢 Trong hạn mức dự toán</p>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-slate-50">
                    <p className="text-slate-500 font-semibold">Tỷ suất LN trước thưởng</p>
                    <p
                      className={`text-sm font-extrabold mt-1 ${
                        summary.isBelowMargin ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {summary.actualMargin.toFixed(1)}% (Mục tiêu {summary.targetMargin}%)
                    </p>
                    {summary.isBelowMargin ? (
                      <p className="text-rose-700 font-bold mt-1">
                        🔴 Thấp hơn mục tiêu -{summary.marginShortfallPct.toFixed(1)}%
                      </p>
                    ) : (
                      <p className="text-emerald-700 font-bold mt-1">🟢 Đạt chỉ tiêu lợi nhuận</p>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-slate-50">
                    <p className="text-slate-500 font-semibold">Doanh thu thuần dự án</p>
                    <p className="text-sm font-extrabold text-slate-900 mt-1">
                      {formatVND(summary.netRevenue)}
                    </p>
                    <p className="text-slate-600 mt-1">Kiểm soát trực tiếp tại tab Chi phí</p>
                  </div>
                </div>
              </div>
            )}

            {/* 3. ĐÃ CHI BIÊN LAI NH NHƯNG THIẾU CHỨNG TỪ DRILLDOWN */}
            {expandedGroup === 'missingReceiptDocs' && (
              <div className="bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 3. Đã chi Biên lai NH nhưng thiếu chứng từ ({summary.missingReceiptDocs.length} khoản · Tổng{' '}
                    <span className="text-rose-700 tabular-nums">
                      {formatVND(summary.missingReceiptTotalAmount)}
                    </span>
                    )
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('expenses')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở Chi phí &amp; Biên lai NH</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {summary.missingReceiptDocs.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    Tất cả khoản chuyển khoản trên biên lai ngân hàng đều đã có đầy đủ PO / HĐ / ĐNTT.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto">
                    {summary.missingReceiptDocs.map((rec) => (
                      <div
                        key={rec.id}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 truncate">
                            {rec.vendor}{' '}
                            <span className="font-mono text-[11px] font-semibold text-slate-500">
                              (FT: {rec.referenceCode})
                            </span>
                          </p>
                          <p className="text-[11px] font-bold text-rose-700">
                            Thiếu: {rec.missingDocs.join(', ')} · {rec.statusLabel}
                            {rec.transactionDate ? ` · Chi ngày ${formatDateVN(rec.transactionDate)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-extrabold text-slate-900 tabular-nums">
                            {formatVND(rec.amount)}
                          </span>
                          {rec.matchedPoId && onOpenPoWorkspaceModal ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPoWorkspaceModal({
                                  poId: rec.matchedPoId!,
                                  initialTab: rec.missingDocs.includes('HĐTC') ? 'CONTRACT' : 'DNTT',
                                })
                              }
                              className="px-2.5 py-1 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-bold cursor-pointer"
                            >
                              Mở PO xử lý
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onNavigateTab('expenses')}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                            >
                              Mở sổ NH
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 4. TIẾN ĐỘ THU TIỀN CĐT DRILLDOWN */}
            {expandedGroup === 'clientCashflow' && (
              <div className="bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 4. Tiến độ Thu tiền CĐT (Đã thu {formatVND(summary.totalReceivedFromClient)} · Còn lại{' '}
                    {formatVND(summary.totalRemainingFromClient)})
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('clientCashflow')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở Thu tiền CĐT</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {summary.overdueClientStages.length === 0 &&
                summary.upcomingClientStages.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    Không có đợt thanh toán CĐT nào quá hạn hoặc sắp đến hạn trong 7 ngày tới.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {[...summary.overdueClientStages, ...summary.upcomingClientStages].map((st) => (
                      <div
                        key={st.stage}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900">
                            Đợt {st.stage}: {st.label}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            Hạn dự kiến: {formatIsoDateVn(st.expectedDate)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="font-extrabold text-slate-900">{formatVND(st.amount)}</span>
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                              st.isOverdue
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {st.isOverdue
                              ? `Trễ ${st.daysLate} ngày`
                              : st.daysUntil === 0
                              ? 'Đến hạn hôm nay'
                              : `Còn ${st.daysUntil} ngày`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 5. CÔNG NỢ CHI TRẢ NHÀ THẦU & TỔ THỢ DRILLDOWN */}
            {expandedGroup === 'vendorPayables' && (
              <div className="bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 5. Công nợ Chi trả Nhà thầu &amp; Tổ thợ ({summary.vendorPayables.length} đợt · Tổng{' '}
                    {formatVND(summary.vendorPayablesTotal)})
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('purchaseOrders')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở Mua hàng PO</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {summary.vendorPayables.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    Không có đợt thanh toán PO nào đã nghiệm thu hoặc tới hạn mà chưa chi trả.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
                    {summary.vendorPayables.map((item) => (
                      <div
                        key={item.id}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 truncate">
                            {item.vendor}{' '}
                            <span className="text-slate-500 font-semibold">({item.refCode})</span>
                          </p>
                          <p className="text-[11px] text-slate-600">
                            {item.label}
                            {item.daysLate > 0 && (
                              <span className="text-rose-700 font-bold"> · Trễ {item.daysLate} ngày</span>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-extrabold text-slate-900 tabular-nums">
                            {formatVND(item.amount)}
                          </span>
                          {item.poId && onOpenPoWorkspaceModal && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPoWorkspaceModal({
                                  poId: item.poId!,
                                  initialTab: 'DNTT',
                                  installmentId: item.installmentId ?? null,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-bold cursor-pointer"
                            >
                              Mở ĐNTT
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 6. TIẾN ĐỘ THI CÔNG & VƯỚNG MẮC HIỆN TRƯỜNG DRILLDOWN */}
            {expandedGroup === 'scheduleIssues' && (
              <div className="bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Chi tiết 6. Tiến độ Thi công ({summary.delayedTasks.length} chậm) &amp; Vướng mắc hiện trường (
                    {summary.openIssues.length} chưa xử lý)
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('schedule')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>Mở Tiến độ &amp; Nhật ký</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {summary.openIssues.length === 0 && summary.delayedTasks.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    Tiến độ đang bám sát kế hoạch và không còn thẻ vướng mắc hiện trường nào tồn đọng.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
                    {summary.openIssues.map((iss) => (
                      <div
                        key={iss.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs bg-rose-50/40"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-extrabold text-rose-700">[{iss.categoryLabel}] </span>
                          <span className="font-semibold text-slate-900">{iss.note}</span>
                          <p className="text-[11px] text-slate-500">Người báo: {iss.reportedByName}</p>
                        </div>
                        <span className="font-bold text-rose-700 text-[11px] shrink-0 tabular-nums">
                          {iss.daysOpen > 0 ? `Mở ${iss.daysOpen} ngày` : 'Báo hôm nay'}
                        </span>
                      </div>
                    ))}
                    {summary.delayedTasks.map((t) => (
                      <div
                        key={t.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 truncate">
                            {t.wbs ? `${t.wbs} · ` : ''}
                            {t.name}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            Thực tế {t.actual}% / Kế hoạch {t.planned}%
                          </p>
                        </div>
                        <span className="font-extrabold text-rose-700 text-[11px] shrink-0 tabular-nums">
                          Chậm -{t.lagPct}%{t.endLateDays > 0 ? ` · Trễ ${t.endLateDays}ng` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 7. QUYẾT TOÁN & CHỐT THƯỞNG CUỐI DỰ ÁN DRILLDOWN */}
            {expandedGroup === 'settlementBonus' && (
              <div className="p-4 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="font-extrabold text-slate-900">
                    Chi tiết 7. Quyết toán &amp; Chốt thưởng cuối dự án
                  </p>
                  <p
                    className={`font-semibold ${severityTextClass(summary.settlementBonusSeverity)}`}
                  >
                    {summary.settlementBonusMessage}
                  </p>
                  <p className="text-slate-600 tabular-nums">
                    Quỹ thưởng team dự kiến:{' '}
                    <strong className="text-slate-900">
                      {formatVND(summary.estimatedTeamBonusPool)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('handover')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>Mở Kết thúc &amp; Chia thưởng</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* HỘP DUYỆT GẤP TRỰC TIẾP (PO MỚI + ĐNTT VƯỢT HẠN MỨC PO + ĐỀ XUẤT CHI NGOÀI) */}
      <section
        data-testid="executive-quick-approval-box"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-800 shrink-0" />
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Hộp Duyệt Gấp của {currentUser.role === 'SUPER_ADMIN' ? 'Giám đốc' : 'Giám đốc Dự án'}
            </h3>
            <span className="text-xs text-slate-500 hidden sm:inline">
              · PO mới, ĐNTT vượt hạn mức PO &amp; Đề xuất chi ngoài chờ duyệt
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
            {summary.overLimitDnttCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]">
                {summary.overLimitDnttCount} ĐNTT vượt hạn mức
              </span>
            )}
            <span className="text-slate-700">{summary.quickApprovalItems.length} hồ sơ chờ duyệt</span>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-2 border-b text-xs font-semibold ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {summary.quickApprovalItems.length === 0 ? (
          <div className="px-4 py-5 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Hiện không có PO mới, ĐNTT vượt hạn mức PO hoặc Đề xuất chi ngoài nào chờ duyệt.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {summary.quickApprovalItems.map((item) => renderApprovalRow(item))}
          </div>
        )}
      </section>
    </div>
  );
};
