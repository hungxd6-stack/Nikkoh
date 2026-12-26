import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CornerUpLeft,
  FileWarning,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  ExpenseItem,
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
import { resolveLaborTncnRateForPo } from '../../utils/purchaseOrders';
import type { MissingInfoFieldKey } from '../../utils/poProposalWorkflow';
import {
  evaluateBankReceiptLedgerRecordGuidance,
  getBankReceiptLedgerKey,
  type BankReceiptLedgerRecord,
} from '../bank-receipt-import/receiptReconciler';

export type CleanExecutiveTabTarget =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'clientCashflow'
  | 'schedule'
  | 'handover';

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
  onNavigateTab: (tab: CleanExecutiveTabTarget) => void;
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

type QuickApprovalItem =
  | {
      kind: 'PO';
      key: string;
      po: PurchaseOrder;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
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
    }
  | {
      kind: 'EXPENSE';
      key: string;
      expense: ExpenseItem;
      title: string;
      subtitle: string;
      amount: number;
      dateLabel: string;
    };

export const ExecutiveRadarHeader: React.FC<ExecutiveRadarHeaderProps> = ({
  project,
  currentUser,
  users,
  onNavigateTab,
  onApprovePurchaseOrderTier,
  onRequestPoMissingInfo,
  onApproveInlineAddendumByDirector,
  onApproveExpense,
  onRejectExpense,
  onLeaderReviewOtherExpense,
  onDirectorReviewTh3Dntt,
}) => {
  const [refreshTick, setRefreshTick] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [returningKey, setReturningKey] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const onSignal = () => setRefreshTick((n) => n + 1);
    window.addEventListener('nikkoh:site-issues-updated', onSignal);
    window.addEventListener('storage', onSignal);
    return () => {
      window.removeEventListener('nikkoh:site-issues-updated', onSignal);
      window.removeEventListener('storage', onSignal);
    };
  }, []);

  const projectFinancials = useMemo(() => calculateProjectFinancials(project), [project]);
  const bonusSummary = useMemo(
    () => calculateBonusDistribution(project, users ?? []),
    [project, users]
  );
  const clientPaymentSummary = useMemo(
    () => calculateClientPaymentSchedule(project),
    [project]
  );

  const openSiteIssues = useMemo<SiteIssueCardShared[]>(() => {
    void refreshTick;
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
      const raw = window.localStorage.getItem(`nikkoh_site_issues_${project.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SiteIssueCardShared[];
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) map.set(item.id, item);
          }
        }
      }
    } catch {
      // ignore storage read error
    }
    return Array.from(map.values())
      .filter((i) => i.status === 'OPEN')
      .sort((a, b) => String(b.reportedAt || '').localeCompare(String(a.reportedAt || '')));
  }, [project.id, project.sampleHeader, refreshTick]);

  const radarData = useMemo(() => {
    void refreshTick;
    const todayStr = getLocalDateStr();
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const calcDaysDiff = (isoDate?: string): number => {
      if (!isoDate) return 0;
      const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
      if (!Number.isFinite(ms) || !Number.isFinite(todayMs)) return 0;
      return Math.round((todayMs - ms) / (1000 * 60 * 60 * 24));
    };

    // 1. Ngân sách & Lợi nhuận
    const isOverBudget =
      projectFinancials.initialBudget > 0 &&
      projectFinancials.totalCommittedSpend > projectFinancials.initialBudget;
    const overBudgetVnd = Math.max(
      0,
      Math.round(projectFinancials.totalCommittedSpend - projectFinancials.initialBudget)
    );
    const targetMargin =
      bonusSummary.profitThresholdPercent || project.profitThresholdPercent || 25;
    const actualMargin = Number(projectFinancials.netProfitMargin || 0);
    const marginShortfallPct = Math.max(0, Math.round((targetMargin - actualMargin) * 10) / 10);
    const isBelowMargin = projectFinancials.netRevenue > 0 && actualMargin < targetMargin;
    const hasBudgetProfitAlert = isOverBudget || isBelowMargin;

    // 2. Thu tiền CĐT quá hạn
    const overdueClientStages = clientPaymentSummary.stages
      .filter(
        (s) =>
          !s.received &&
          !s.isNotApplicable &&
          s.expectedAmount > 0 &&
          Boolean(s.expectedDate) &&
          String(s.expectedDate).slice(0, 10) < todayStr
      )
      .map((s) => ({
        stage: s.stage,
        label: s.label,
        amount: s.expectedAmount,
        expectedDate: s.expectedDate || '',
        daysLate: Math.max(1, calcDaysDiff(s.expectedDate)),
      }));
    const overdueClientTotal = overdueClientStages.reduce((sum, s) => sum + s.amount, 0);

    // 3. Chi trả Nhà thầu & Thiếu chứng từ
    type VendorAlertItem = {
      id: string;
      vendor: string;
      refCode: string;
      label: string;
      amount: number;
      daysLate: number;
      kind: 'PAYABLE' | 'MISSING_DOC';
    };
    const vendorAlerts: VendorAlertItem[] = [];
    const seenKeys = new Set<string>();

    for (const pr of project.paymentRequests ?? []) {
      if (pr.status === 'PAID') continue;
      const refDate = pr.requestDate?.slice(0, 10) || pr.createdAt?.slice(0, 10);
      if (!refDate) continue;
      const diff = calcDaysDiff(refDate);
      if (pr.status === 'APPROVED_WAITING_PAYMENT' || diff >= 0) {
        const po = (project.purchaseOrders ?? []).find((p) => p.id === pr.poId);
        const key = `pr-${pr.id}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          vendorAlerts.push({
            id: key,
            vendor: pr.partnerName || po?.partnerName || 'Nhà thầu',
            refCode: po?.poNumber || pr.poNumberDisplay || pr.requestNumber,
            label: pr.installmentLabel || 'ĐNTT chờ chi',
            amount: pr.actualPaymentAmount || pr.requestedAmount || 0,
            daysLate: Math.max(0, diff),
            kind: 'PAYABLE',
          });
        }
      }
    }

    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      const basePoDate = po.poDate?.slice(0, 10);
      if (!basePoDate) continue;
      const baseMs = Date.parse(`${basePoDate}T00:00:00Z`);
      for (const inst of po.installments ?? []) {
        if (inst.isPaid) continue;
        const dueMs = Number.isFinite(baseMs)
          ? baseMs + (Number(inst.paymentDays || 0) || 0) * 86_400_000
          : NaN;
        if (!Number.isFinite(dueMs)) continue;
        const dueIso = new Date(dueMs).toISOString().slice(0, 10);
        const diff = calcDaysDiff(dueIso);
        if (diff >= -3) {
          const key = `poinst-${po.id}-${inst.id}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            vendorAlerts.push({
              id: key,
              vendor: po.partnerName || po.poNumber,
              refCode: po.poNumber,
              label: inst.label || 'Đợt thanh toán PO',
              amount: inst.amount || 0,
              daysLate: diff,
              kind: 'PAYABLE',
            });
          }
        }
      }
    }

    try {
      const rawLedger = window.localStorage.getItem(getBankReceiptLedgerKey(project.id));
      if (rawLedger) {
        const ledgerRecords = JSON.parse(rawLedger) as BankReceiptLedgerRecord[];
        if (Array.isArray(ledgerRecords)) {
          for (const rec of ledgerRecords) {
            const guidance = evaluateBankReceiptLedgerRecordGuidance(project, rec);
            if (guidance.missingDocs.length > 0) {
              vendorAlerts.push({
                id: `rcpt-${rec.referenceCode}`,
                vendor: rec.recipientName || 'Chuyển khoản NH',
                refCode: rec.referenceCode,
                label: `Đã chi NH · Thiếu ${guidance.missingDocs.join(', ')}`,
                amount: rec.amount || 0,
                daysLate: Math.max(0, calcDaysDiff(rec.transactionDate)),
                kind: 'MISSING_DOC',
              });
            }
          }
        }
      }
    } catch {
      // ignore ledger parse error
    }

    vendorAlerts.sort((a, b) => b.daysLate - a.daysLate || b.amount - a.amount);

    // 4. Tiến độ & Vướng mắc hiện trường
    const delayedTasks = (project.scheduleTasks ?? [])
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
      .filter((t) => t.lagPct > 0)
      .sort((a, b) => b.lagPct - a.lagPct || b.endLateDays - a.endLateDays);

    const openIssues = openSiteIssues.map((iss) => ({
      ...iss,
      daysOpen: Math.max(0, calcDaysDiff(iss.reportedAt)),
    }));

    return {
      isOverBudget,
      overBudgetVnd,
      targetMargin,
      actualMargin,
      marginShortfallPct,
      isBelowMargin,
      hasBudgetProfitAlert,
      overdueClientStages,
      overdueClientTotal,
      vendorAlerts,
      delayedTasks,
      openIssues,
      totalAlerts:
        (hasBudgetProfitAlert ? 1 : 0) +
        overdueClientStages.length +
        vendorAlerts.length +
        delayedTasks.length +
        openIssues.length,
    };
  }, [
    project,
    projectFinancials,
    bonusSummary.profitThresholdPercent,
    clientPaymentSummary.stages,
    openSiteIssues,
    refreshTick,
  ]);

  // HỘP DUYỆT NHANH: CHỈ HIỆN PO MỚI & ĐỀ XUẤT CHI NGOÀI ĐANG CHỜ DUYỆT
  const quickApprovalItems = useMemo<QuickApprovalItem[]>(() => {
    const items: QuickApprovalItem[] = [];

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
        items.push({
          kind: 'PO',
          key: `po-${po.id}`,
          po,
          title: `${po.poNumber} · ${po.partnerName}`,
          subtitle: po.workScope || 'Đơn đặt hàng chờ phê duyệt',
          amount: lockedTax.grandTotal,
          dateLabel: po.poDate ? formatDateVN(po.poDate) : 'Mới gửi',
        });
      }

      for (const add of po.inlineAddendums ?? []) {
        if (add.status === 'PENDING_DIRECTOR') {
          items.push({
            kind: 'ADDENDUM',
            key: `add-${po.id}-${add.id}`,
            po,
            addendumId: add.id,
            title: `Phát sinh ${add.addendumPoNumber || add.contractAddendumNumber || po.poNumber} · ${po.partnerName}`,
            subtitle: add.workScope || add.note || 'Phụ lục phát sinh chờ Giám đốc duyệt',
            amount: Number(add.totalAmount) || 0,
            dateLabel: add.createdAt ? formatDateVN(add.createdAt.slice(0, 10)) : 'Mới gửi',
          });
        }
      }
    }

    for (const exp of project.expenses ?? []) {
      if (!isExpenseActiveRecord(exp)) continue;
      const wfStatus = exp.workflowStatus;
      const isPendingLeader =
        wfStatus === 'PENDING_LEADER_APPROVAL' ||
        (wfStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' &&
          (currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'PROJECT_DIRECTOR'));
      const isLegacyPending = !wfStatus && exp.approvalStatus === 'Chờ duyệt';

      if (isPendingLeader || isLegacyPending) {
        items.push({
          kind: 'EXPENSE',
          key: `exp-${exp.id}`,
          expense: exp,
          title: `Chi ngoài · ${exp.category}`,
          subtitle: exp.description || 'Đề xuất chi phí ngoài dự án',
          amount: calculateExpenseAfterTax(exp) || exp.preTaxAmount || 0,
          dateLabel: exp.date ? formatDateVN(exp.date) : 'Mới gửi',
        });
      }
    }

    return items;
  }, [project.purchaseOrders, project.expenses, currentUser.role]);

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
        setFeedback({ type: 'ok', text: `Đã phê duyệt: ${item.title}` });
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

  return (
    <div className="space-y-4">
      {/* RA-ĐA 4 CẢNH BÁO CHI TIẾT & THỰC TẾ */}
      <section
        data-testid="clean-executive-radar"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                radarData.totalAlerts > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
            <h2 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Ra-đa Điều hành 4 Cảnh báo Thực tế
            </h2>
            <span className="text-xs text-slate-500 hidden md:inline">
              · Bấm vào từng ô để chuyển thẳng tới tab xử lý
            </span>
          </div>
          <span
            className={`text-xs font-bold tabular-nums ${
              radarData.totalAlerts > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {radarData.totalAlerts > 0
              ? `${radarData.totalAlerts} cảnh báo đang mở`
              : 'Ổn định · 0 cảnh báo'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {/* Ô 1: NGÂN SÁCH & LỢI NHUẬN */}
          <button
            type="button"
            data-testid="clean-radar-budget"
            onClick={() => onNavigateTab('expenses')}
            className="w-full text-left p-4 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  1. Ngân sách &amp; Lợi nhuận
                </span>
                <span
                  className={`text-[11px] font-bold ${
                    radarData.hasBudgetProfitAlert ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {radarData.hasBudgetProfitAlert ? 'Cảnh báo đỏ' : 'Trong ngưỡng'}
                </span>
              </div>
              <div className="space-y-1 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Cam kết chi:</span>
                  <span className="font-bold text-slate-900">
                    {formatVND(projectFinancials.totalCommittedSpend)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Dự toán duyệt:</span>
                  <span className="font-semibold text-slate-700">
                    {formatVND(projectFinancials.initialBudget)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Tỷ suất LN sau thuế:</span>
                  <span
                    className={`font-extrabold ${
                      radarData.isBelowMargin ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {radarData.actualMargin.toFixed(1)}% / {radarData.targetMargin}%
                  </span>
                </div>
              </div>
              {radarData.isOverBudget && (
                <p className="text-[11px] font-bold text-rose-700 tabular-nums">
                  Vượt dự toán {formatVND(radarData.overBudgetVnd)}
                </p>
              )}
              {radarData.isBelowMargin && (
                <p className="text-[11px] font-bold text-rose-700 tabular-nums">
                  Tụt {radarData.marginShortfallPct.toFixed(1)}% so với mục tiêu
                </p>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <span>Mở Chi phí &amp; Tài chính</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </button>

          {/* Ô 2: THU TIỀN CĐT QUÁ HẠN */}
          <button
            type="button"
            data-testid="clean-radar-client"
            onClick={() => onNavigateTab('clientCashflow')}
            className="w-full text-left p-4 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  2. Thu tiền CĐT quá hạn
                </span>
                <span
                  className={`text-[11px] font-bold tabular-nums ${
                    radarData.overdueClientStages.length > 0
                      ? 'text-rose-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {radarData.overdueClientStages.length > 0
                    ? `${radarData.overdueClientStages.length} đợt trễ`
                    : 'Đúng hạn'}
                </span>
              </div>
              {radarData.overdueClientStages.length === 0 ? (
                <div className="space-y-1 text-xs tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Đã thu CĐT:</span>
                    <span className="font-bold text-emerald-700">
                      {formatVND(clientPaymentSummary.totalReceivedFromClient)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Còn phải thu:</span>
                    <span className="font-semibold text-slate-800">
                      {formatVND(clientPaymentSummary.totalRemainingFromClient)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  <p className="font-extrabold text-rose-700 tabular-nums">
                    Quá hạn: {formatVND(radarData.overdueClientTotal)}
                  </p>
                  {radarData.overdueClientStages.slice(0, 2).map((st) => (
                    <div key={st.stage} className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 truncate">
                        {st.label} ({formatIsoDateVn(st.expectedDate)})
                      </span>
                      <span className="font-bold text-rose-700 shrink-0 tabular-nums">
                        Trễ {st.daysLate}ng
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <span>Mở Thu tiền CĐT</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </button>

          {/* Ô 3: CHI TRẢ NHÀ THẦU & THIẾU CHỨNG TỪ */}
          <button
            type="button"
            data-testid="clean-radar-vendors"
            onClick={() => onNavigateTab('purchaseOrders')}
            className="w-full text-left p-4 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  3. Chi trả Nhà thầu &amp; Thiếu hồ sơ
                </span>
                <span
                  className={`text-[11px] font-bold tabular-nums ${
                    radarData.vendorAlerts.length > 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {radarData.vendorAlerts.length} khoản
                </span>
              </div>
              {radarData.vendorAlerts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Không có đợt PO/ĐNTT quá hạn chi hay biên lai NH thiếu PO/HĐ/ĐNTT.
                </p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {radarData.vendorAlerts.slice(0, 2).map((item) => (
                    <div key={item.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 truncate">{item.vendor}</span>
                        <span className="font-extrabold text-slate-900 shrink-0 tabular-nums">
                          {formatVND(item.amount)}
                        </span>
                      </div>
                      <p className="text-[10px] font-semibold text-rose-700 truncate">
                        {item.label}
                        {item.kind === 'PAYABLE' && item.daysLate > 0
                          ? ` · Trễ ${item.daysLate}ng`
                          : ''}
                      </p>
                    </div>
                  ))}
                  {radarData.vendorAlerts.length > 2 && (
                    <p className="text-[10px] font-semibold text-slate-500">
                      + {radarData.vendorAlerts.length - 2} khoản khác
                    </p>
                  )}
                </div>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <span>Mở Mua hàng PO</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </button>

          {/* Ô 4: TIẾN ĐỘ & VƯỚNG MẮC HIỆN TRƯỜNG */}
          <button
            type="button"
            data-testid="clean-radar-schedule"
            onClick={() => onNavigateTab('schedule')}
            className="w-full text-left p-4 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  4. Tiến độ &amp; Vướng mắc hiện trường
                </span>
                <span
                  className={`text-[11px] font-bold tabular-nums ${
                    radarData.delayedTasks.length + radarData.openIssues.length > 0
                      ? 'text-rose-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {radarData.delayedTasks.length} chậm · {radarData.openIssues.length} vướng mắc
                </span>
              </div>
              {radarData.delayedTasks.length === 0 && radarData.openIssues.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Tiến độ đang bám sát kế hoạch và không còn vướng mắc tồn đọng.
                </p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {radarData.openIssues.slice(0, 2).map((iss) => (
                    <div key={iss.id} className="flex items-center justify-between gap-2">
                      <span className="font-bold text-rose-800 truncate">
                        [{iss.categoryLabel}] {iss.note}
                      </span>
                      <span className="text-[10px] font-semibold text-rose-700 shrink-0 tabular-nums">
                        {iss.daysOpen > 0 ? `${iss.daysOpen}ng` : 'Hôm nay'}
                      </span>
                    </div>
                  ))}
                  {radarData.delayedTasks.slice(0, 2).map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 truncate">
                        {t.wbs ? `${t.wbs} ` : ''}
                        {t.name}
                      </span>
                      <span className="font-bold text-rose-700 shrink-0 tabular-nums">
                        -{t.lagPct}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <span>Mở Tiến độ &amp; Nhật ký</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      </section>

      {/* HỘP DUYỆT NHANH CỦA GIÁM ĐỐC / GĐDA (CHỈ PO MỚI & ĐỀ XUẤT CHI NGOÀI — KHÔNG LẪN NÚT NHÂN VIÊN) */}
      <section
        data-testid="executive-quick-approval-box"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-800 shrink-0" />
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Hộp duyệt nhanh của {currentUser.role === 'SUPER_ADMIN' ? 'Giám đốc' : 'Giám đốc Dự án'}
            </h3>
            <span className="text-xs text-slate-500 hidden sm:inline">
              · Chỉ hiển thị PO mới &amp; Đề xuất chi ngoài đang chờ phê duyệt
            </span>
          </div>
          <span className="text-xs font-bold text-slate-700 tabular-nums">
            {quickApprovalItems.length} hồ sơ chờ duyệt
          </span>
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

        {quickApprovalItems.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Hiện không có PO mới hoặc Đề xuất chi ngoài nào chờ duyệt trong dự án này.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {quickApprovalItems.map((item) => {
              const isBusy = busyKey === item.key;
              const isReturning = returningKey === item.key;
              return (
                <div
                  key={item.key}
                  data-testid={`quick-approval-row-${item.key}`}
                  className="px-4 py-3 space-y-2.5 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {item.kind === 'EXPENSE' ? (
                          <Wallet className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        ) : (
                          <FileWarning className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        )}
                        <span className="font-extrabold text-slate-900">{item.title}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {item.dateLabel}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 truncate">{item.subtitle}</p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 shrink-0">
                      <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                        {formatVND(item.amount)}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid={`quick-approve-btn-${item.key}`}
                          disabled={isBusy}
                          onClick={() => void handleApproveOneTap(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'Đang xử lý...' : '✅ Phê duyệt'}</span>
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
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 pl-0 md:pl-5">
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
            })}
          </div>
        )}
      </section>
    </div>
  );
};
