import { Project } from '../types/nikkoh';
import { calculateExpenseAfterTax } from './calculations';
import { calculateClientPaymentSchedule } from './clientPayments';
import { formatVND } from './formatters';
import {
  computeKt02RowMetrics,
  getActiveDeduplicatedKt02Entries,
  resolveLinkedPoForKt02Entry,
} from './kt02';
import { isPoSettledOrCancelled } from './poAddendumWorkflow';
import { computePoFinancials } from './purchaseOrders';
import { listPaidPosMissingAcceptance } from './projectProgress';
import {
  computeAdvanceReconciliation,
  isConstructionAdvanceKt02Entry,
  syncConstructionAdvancesToSiteAdvances,
} from './siteSupervisorWorkflow';

export const PROJECT_BONUS_LOCKED_NOTICE =
  '🔒 Quỹ thưởng đang khóa — Chỉ công bố sau khi hoàn tất quyết toán & đóng dự án';

export type ClosureConditionId =
  | 'PO_SETTLEMENT'
  | 'SITE_ADVANCES'
  | 'CLIENT_CONTRACT'
  | 'INTERNAL_EXPENSES';

export interface ClosureConditionResult {
  id: ClosureConditionId;
  order: 1 | 2 | 3 | 4;
  title: string;
  passed: boolean;
  summary: string;
  unfinishedItems: string[];
  targetTab: 'purchaseOrders' | 'expenses' | 'clientPayments';
  canApproveWarrantyException?: boolean;
}

export interface ProjectClosureAuditResult {
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  conditions: ClosureConditionResult[];
  failedConditionTitles: string[];
  warrantyOnlyPending: boolean;
}

const ADVANCE_STATUS_LABELS: Record<string, string> = {
  PENDING_PM_APPROVAL: 'Chờ PM duyệt tạm ứng',
  APPROVED_WAITING_ACCOUNTANT: 'Đã duyệt, chờ Kế toán giải ngân',
  DISBURSED_OPEN: 'Chưa nộp hồ sơ hoàn ứng',
  SETTLEMENT_SUBMITTED: 'Đã nộp hoàn ứng, chờ đối soát/thu hồi',
};

export function evaluateProjectClosureReadiness(
  project: Project
): ProjectClosureAuditResult {
  // -------------------------------------------------------------------------
  // 1. 100% PO / Nhà thầu / Tổ thợ hợp lệ đã thanh toán 100%
  // -------------------------------------------------------------------------
  const poUnfinished: string[] = [];
  const purchaseOrders = project.purchaseOrders ?? [];
  const paymentRequests = project.paymentRequests ?? [];

  const activePos = purchaseOrders.filter(
    (po) => po.status !== 'CANCELLED' && !po.isPaidFromAdvance
  );
  for (const po of activePos) {
    if (!isPoSettledOrCancelled(po, paymentRequests)) {
      const fin = computePoFinancials(po);
      const targetTotal =
        fin.hasFinalSettlement &&
        typeof fin.finalSettlementAmount === 'number' &&
        fin.finalSettlementAmount > 0
          ? fin.finalSettlementAmount
          : fin.totalAmount;
      const remaining = Math.max(0, targetTotal - fin.paidTotal);
      poUnfinished.push(
        `${po.poNumber || po.id} — ${po.partnerName}: còn lại ${formatVND(remaining)} (Đã chi ${formatVND(fin.paidTotal)} / ${formatVND(targetTotal)})`
      );
    }
  }

  // Kiểm tra đề xuất PO công trường chưa tạo PO (ngoài mục đã hủy/từ chối/tạm ứng)
  const pendingProposals = (project.fieldPoProposals ?? []).filter(
    (prop) =>
      !prop.isPaidFromAdvance &&
      prop.status !== 'PO_CREATED' &&
      prop.status !== 'CANCELLED' &&
      prop.status !== 'REJECTED'
  );
  for (const prop of pendingProposals) {
    poUnfinished.push(
      `Đề xuất "${prop.partnerName}" (${formatVND(prop.amount)}) chưa hoàn tất lập PO & thanh toán`
    );
  }

  // Kiểm tra các dòng KT-02 độc lập chưa liên kết PO và chưa thanh toán 100%
  const activeKt02 = getActiveDeduplicatedKt02Entries(
    project.kt02Entries ?? [],
    project
  );
  for (const entry of activeKt02) {
    if (isConstructionAdvanceKt02Entry(entry)) continue;
    const linkedPo = resolveLinkedPoForKt02Entry(entry, project);
    if (linkedPo || entry.purchaseOrderId) continue;
    const metrics = computeKt02RowMetrics(entry, null);
    if (metrics.remainingTotal > 0) {
      poUnfinished.push(
        `KT-02 "${entry.vendorName}" (${entry.category}): còn nợ ${formatVND(metrics.remainingTotal)}`
      );
    }
  }

  // Kiểm tra Nhà thầu dự kiến chưa có PO & chưa hủy bỏ
  const linkedContractorIds = new Set(
    purchaseOrders
      .filter((po) => po.status !== 'CANCELLED' && po.linkedContractorId)
      .map((po) => po.linkedContractorId as string)
  );
  const unlinkedActiveContractors = (project.contractors ?? []).filter(
    (c) =>
      c.status !== 'Đã hủy bỏ' &&
      c.name.trim().length > 0 &&
      Number(c.quotedAmount) > 0 &&
      !linkedContractorIds.has(c.id) &&
      !activeKt02.some((k) => k.contractorId === c.id)
  );
  for (const c of unlinkedActiveContractors) {
    poUnfinished.push(
      `Nhà thầu "${c.name}" (${formatVND(Number(c.quotedAmount) || 0)}) chưa lập PO / quyết toán`
    );
  }

  poUnfinished.push(...listPaidPosMissingAcceptance(project));

  const cond1: ClosureConditionResult = {
    id: 'PO_SETTLEMENT',
    order: 1,
    title: '100% PO / Nhà thầu / Tổ thợ đã thanh toán 100%',
    passed: poUnfinished.length === 0,
    summary:
      poUnfinished.length === 0
        ? `Tất cả ${activePos.length} PO & hồ sơ KT-02 hợp lệ đã thanh toán 100%.`
        : `Còn ${poUnfinished.length} khoản PO / Nhà thầu / KT-02 chưa thanh toán xong.`,
    unfinishedItems: poUnfinished,
    targetTab: 'purchaseOrders',
  };

  // -------------------------------------------------------------------------
  // 2. 100% Tạm ứng & Hoàn ứng công trường đã quyết toán & thu hồi tiền thừa
  // -------------------------------------------------------------------------
  const advanceUnfinished: string[] = [];
  const advances = syncConstructionAdvancesToSiteAdvances(project).filter(
    (adv) => adv.status !== 'REJECTED_BY_PM'
  );

  for (const adv of advances) {
    if (adv.status !== 'SETTLED') {
      const recon = computeAdvanceReconciliation(adv, project);
      const statusText =
        ADVANCE_STATUS_LABELS[adv.status] ?? `Trạng thái: ${adv.status}`;
      const detailParts = [statusText];
      if (recon.surplusAmount > 0) {
        detailParts.push(`Cần thu hồi tiền thừa ${formatVND(recon.surplusAmount)}`);
      } else if (recon.overageAmount > 0) {
        detailParts.push(`Cần chi bù vượt chi ${formatVND(recon.overageAmount)}`);
      }
      advanceUnfinished.push(
        `${adv.code || adv.id} (${adv.holderName || adv.createdByName || 'Nhân sự'} — ${formatVND(adv.requestedAmount)}): ${detailParts.join(' · ')}`
      );
    }
  }

  // Kiểm tra thêm các khoản cá nhân tự ứng tiền (PERSONAL_REIMBURSEMENT) chưa hoàn tất chi trả
  const pendingReimbursements = (project.expenses ?? []).filter(
    (exp) =>
      exp.recordState !== 'DELETED' &&
      exp.recordState !== 'TRANSFERRED_OUT' &&
      exp.approvalStatus !== 'Từ chối' &&
      exp.flowType === 'PERSONAL_REIMBURSEMENT' &&
      exp.workflowStatus !== 'COMPLETED'
  );
  for (const exp of pendingReimbursements) {
    advanceUnfinished.push(
      `Hoàn ứng cá nhân "${exp.description}" (${formatVND(calculateExpenseAfterTax(exp))}): chưa hoàn tất chi trả`
    );
  }

  const cond2: ClosureConditionResult = {
    id: 'SITE_ADVANCES',
    order: 2,
    title: '100% Tạm ứng & Hoàn ứng công trường đã quyết toán đầy đủ',
    passed: advanceUnfinished.length === 0,
    summary:
      advanceUnfinished.length === 0
        ? advances.length > 0
          ? `Toàn bộ ${advances.length} khoản tạm ứng công trường đã hoàn ứng & thu hồi đủ.`
          : 'Không có khoản tạm ứng công trường nào bị treo.'
        : `Còn ${advanceUnfinished.length} khoản tạm ứng / hoàn ứng chưa quyết toán xong.`,
    unfinishedItems: advanceUnfinished,
    targetTab: 'expenses',
  };

  // -------------------------------------------------------------------------
  // 3. Hợp đồng với Chủ đầu tư (CĐT) đã chốt quyết toán & thu tiền xong
  // -------------------------------------------------------------------------
  const clientUnfinished: string[] = [];
  const clientSchedule = calculateClientPaymentSchedule(project);
  const settlementStage = clientSchedule.stages.find(
    (s) => s.stage === 'SETTLEMENT'
  );
  const unreceivedStages = clientSchedule.stages.filter(
    (s) => !s.received && s.expectedAmount > 0
  );
  for (const st of unreceivedStages) {
    clientUnfinished.push(
      `${st.label}: chưa xác nhận thu tiền (${formatVND(st.expectedAmount)})`
    );
  }

  const hasPendingWarrantyRetention =
    !clientSchedule.isBankGuarantee &&
    !clientSchedule.warrantyRow.recovered &&
    clientSchedule.warrantyRow.expectedRetentionAmount > 0;

  if (hasPendingWarrantyRetention) {
    clientUnfinished.push(
      `Giữ lại bảo hành (${clientSchedule.warrantyRow.percent}%): chưa thu hồi ${formatVND(clientSchedule.warrantyRow.expectedRetentionAmount)}${clientSchedule.warrantyRow.expectedRecoveryDate ? ` (Hạn: ${clientSchedule.warrantyRow.expectedRecoveryDate})` : ''}`
    );
  }

  const clientPassed =
    Boolean(settlementStage?.received) &&
    clientSchedule.totalRemainingFromClient <= 0;

  const warrantyOnlyForClient =
    !clientPassed &&
    Boolean(settlementStage?.received) &&
    unreceivedStages.length === 0 &&
    hasPendingWarrantyRetention;

  const cond3: ClosureConditionResult = {
    id: 'CLIENT_CONTRACT',
    order: 3,
    title: 'Hợp đồng Chủ đầu tư (CĐT) đã chốt quyết toán & thu đủ tiền',
    passed: clientPassed,
    summary: clientPassed
      ? `Đã thu đủ ${formatVND(clientSchedule.totalReceivedFromClient)} / ${formatVND(clientSchedule.effectiveContractValue)} giá trị quyết toán CĐT.`
      : warrantyOnlyForClient
      ? `Đã thu xong các đợt thi công; còn giữ lại bảo hành ${formatVND(clientSchedule.warrantyRow.expectedRetentionAmount)} (có thể dùng ngoại lệ Giám đốc nếu đóng sớm).`
      : `Còn phải thu từ CĐT: ${formatVND(clientSchedule.totalRemainingFromClient)}.`,
    unfinishedItems: clientUnfinished,
    targetTab: 'clientPayments',
    canApproveWarrantyException: !clientPassed,
  };

  // -------------------------------------------------------------------------
  // 4. Kế toán đã xác nhận đầy đủ chi phí nội bộ / thuế TNCN / phí hóa đơn
  // -------------------------------------------------------------------------
  const expenseUnfinished: string[] = [];
  const activeExpenses = (project.expenses ?? []).filter(
    (exp) =>
      exp.recordState !== 'DELETED' &&
      exp.recordState !== 'TRANSFERRED_OUT' &&
      exp.approvalStatus !== 'Từ chối' &&
      exp.workflowStatus !== 'REJECTED' &&
      exp.flowType !== 'PERSONAL_REIMBURSEMENT'
  );

  for (const exp of activeExpenses) {
    const isPendingLegacy = exp.approvalStatus === 'Chờ duyệt';
    const isPendingWorkflow = Boolean(
      exp.workflowStatus && exp.workflowStatus !== 'COMPLETED'
    );
    if (isPendingLegacy || isPendingWorkflow) {
      expenseUnfinished.push(
        `${exp.category} — "${exp.description}" (${formatVND(calculateExpenseAfterTax(exp))}): ${
          isPendingLegacy ? 'Chờ duyệt' : 'Chưa hoàn tất xác nhận Kế toán / chứng từ'
        }`
      );
    }
  }

  const cond4: ClosureConditionResult = {
    id: 'INTERNAL_EXPENSES',
    order: 4,
    title: 'Kế toán đã xác nhận chi phí nội bộ / Thuế TNCN / Phí hóa đơn',
    passed: expenseUnfinished.length === 0,
    summary:
      expenseUnfinished.length === 0
        ? `Tất cả ${activeExpenses.length} khoản chi phí nội bộ, thuế & phí hóa đơn đã được Kế toán xác nhận.`
        : `Còn ${expenseUnfinished.length} khoản chi phí nội bộ / thuế / hóa đơn chưa hoàn tất xác nhận.`,
    unfinishedItems: expenseUnfinished,
    targetTab: 'expenses',
  };

  const conditions = [cond1, cond2, cond3, cond4];
  const passedCount = conditions.filter((c) => c.passed).length;
  const failedConditionTitles = conditions
    .filter((c) => !c.passed)
    .map((c) => `${c.order}. ${c.title}`);

  const warrantyOnlyPending =
    cond1.passed && cond2.passed && cond4.passed && warrantyOnlyForClient;

  return {
    allPassed: passedCount === conditions.length,
    passedCount,
    totalCount: conditions.length,
    conditions,
    failedConditionTitles,
    warrantyOnlyPending,
  };
}
