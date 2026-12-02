import { AcceptanceRecord, Project } from '../types/nikkoh';
import {
  addDaysToDateStr,
  diffDays,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateSampleAlert,
  evaluateScheduleTaskProgress,
  getLocalDateStr,
} from './calculations';
import { formatVND } from './formatters';
import { isQuestSlot24hExpired } from './permissions';
import { calculateClientPaymentSchedule } from './clientPayments';
import { evaluateProjectWarranty } from './warranty';

import {
  computePoFinancials,
  formatPoDisplayNumber,
  getContractTemplateType,
} from './purchaseOrders';

export type WorkspaceTabKey =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'materials'
  | 'schedule'
  | 'handover'
  | 'warranty';

export interface TabAlertItem {
  id: string;
  severity: 'danger' | 'warning';
  title: string;
  detail: string;
  targetDomId: string;
  subTab?: 'materials' | 'samples';
}

export function evaluateOverviewTabAlerts(
  project: Project,
  nowMs = Date.now(),
  todayStr = new Date().toISOString().slice(0, 10)
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];

  // 1. Overdue 24h quest slots
  for (const slot of project.questSlots) {
    if (
      slot.claimedUserIds.length < slot.requiredCount &&
      isQuestSlot24hExpired(slot, nowMs)
    ) {
      alerts.push({
        id: `ov-quest-${slot.role}`,
        severity: 'danger',
        title: `Vị trí ${slot.role} quá hạn 24h chưa đủ nhân sự nhận việc`,
        detail: `Mới nhận ${slot.claimedUserIds.length}/${slot.requiredCount} vị trí. Có thể mở khóa "Gán chỉ định trực tiếp".`,
        targetDomId: `alert-target-quest-${slot.role}`,
      });
    }
  }

  // 2. Payment 70% alert
  const payment70 = evaluatePayment70Milestone(project, todayStr);
  if (payment70.isUrgentOpen) {
    alerts.push({
      id: 'ov-payment-70',
      severity: 'danger',
      title:
        payment70.status === 'ACCOUNTANT_CONFIRMED'
          ? 'Hồ sơ thanh toán 70% đang chờ Giám đốc xác nhận đóng'
          : `Đạt mốc hồ sơ thanh toán 70% (${formatVND(payment70.payment70ValueVnd)})`,
      detail:
        payment70.triggerReasons.join(' · ') ||
        'Cần Kế toán xác nhận hoàn tất hồ sơ thanh toán đợt 70%.',
      targetDomId: 'alert-target-payment70',
    });
  }

  // 3. Contractors waiting Accountant contract / advance
  const pendingContractors = (project.contractors ?? []).filter(
    (c) => c.status === 'Đã chuyển Kế toán'
  );
  if (pendingContractors.length > 0) {
    alerts.push({
      id: 'ov-contractors-acct',
      severity: 'warning',
      title: `${pendingContractors.length} nhà thầu dự kiến đang chờ Kế toán lập HĐ / Tạm ứng`,
      detail: pendingContractors.map((c) => c.name).join(', '),
      targetDomId: `alert-target-contractor-${pendingContractors[0].id}`,
    });
  }

  return alerts;
}

export function evaluatePurchaseOrdersTabAlerts(project: Project): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const pos = project.purchaseOrders ?? [];

  for (const po of pos) {
    const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
    const fin = computePoFinancials(po);
    const contractCode = getContractTemplateType(po.partnerType) === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC';

    if (po.postCompletionEditedFields.length > 0) {
      alerts.push({
        id: `po-edited-${po.id}`,
        severity: 'warning',
        title: `PO ${poDisplay} đã chỉnh sửa sau Hoàn thành (${po.postCompletionEditedFields.length} mục)`,
        detail: `${po.partnerName} · Các trường thay đổi đang được tô vàng để đối chiếu.`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    } else if (po.status === 'DRAFT') {
      alerts.push({
        id: `po-draft-${po.id}`,
        severity: 'warning',
        title: `PO ${poDisplay} đang ở trạng thái Nháp`,
        detail: `${po.partnerName} (${formatVND(fin.totalAmount)}) · Bấm Hoàn thành sau khi rà soát.`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    }

    if (fin.needsContract && po.contractStatus === 'DRAFT') {
      alerts.push({
        id: `po-ctr-draft-${po.id}`,
        severity: 'warning',
        title: `PO ${poDisplay} (> 5 triệu) chưa Hoàn thành ${contractCode}`,
        detail: `${po.partnerName} · Cần hoàn thiện & xác nhận Hoàn thành hợp đồng ${po.contractNumber || contractCode}.`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    }

    if (fin.needsContract && po.contractPostCompletionEditedFields.length > 0) {
      alerts.push({
        id: `po-ctr-edited-${po.id}`,
        severity: 'danger',
        title: `Hợp đồng ${po.contractNumber || contractCode} của PO ${poDisplay} có chỉnh sửa sau Hoàn thành`,
        detail: `${po.partnerName} · Kiểm tra các trường tô vàng trong bản hợp đồng.`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    }
  }

  for (const pr of project.paymentRequests ?? []) {
    if (pr.postCompletionEditedFields.length > 0 && pr.status !== 'PAID') {
      alerts.push({
        id: `dntt-edited-${pr.id}`,
        severity: 'warning',
        title: `ĐNTT ${pr.requestNumber} (${pr.installmentLabel}) đã sửa sau Hoàn thành (${pr.postCompletionEditedFields.length} mục)`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    } else if (pr.status === 'COMPLETED') {
      alerts.push({
        id: `dntt-pending-paid-${pr.id}`,
        severity: 'danger',
        title: `Có Đề nghị thanh toán (ĐNTT) mới cần Kế toán xử lý: ${pr.installmentLabel}`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền đề nghị: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    }
  }

  return alerts;
}

export function evaluateExpensesTabAlerts(project: Project): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const pendingDntts = (project.paymentRequests ?? []).filter(
    (pr) => pr.status === 'COMPLETED'
  );
  if (pendingDntts.length > 0) {
    const totalPending = pendingDntts.reduce(
      (s, r) => s + (r.actualPaymentAmount || r.requestedAmount),
      0
    );
    alerts.push({
      id: `exp-dntt-pending-${project.id}`,
      severity: 'danger',
      title: `Có ${pendingDntts.length} Đề nghị thanh toán (ĐNTT) chờ Kế toán xác nhận chi (${formatVND(totalPending)})`,
      detail: pendingDntts
        .slice(0, 2)
        .map((r) => `${r.partnerName} (${r.installmentLabel}: ${formatVND(r.actualPaymentAmount)})`)
        .join(' · '),
      targetDomId: 'alert-target-kt02-summary',
    });
  }
  const budget = evaluateBudgetAlerts(project);

  if (budget.isOverTotalBudget) {
    alerts.push({
      id: 'exp-over-100',
      severity: 'danger',
      title: `Vượt 100% Tổng dự toán chi phí dự kiến (${budget.utilizationPercent}%)`,
      detail: `Chi phí thực tế ${formatVND(budget.actualTotal)} / Dự toán ${formatVND(budget.initialBudget)}.`,
      targetDomId: 'alert-target-kt02-summary',
    });
  } else if (budget.shouldTriggerAdvanceRequest) {
    alerts.push({
      id: 'exp-warn-67',
      severity: 'warning',
      title: `Giải ngân đã chạm mốc ${budget.utilizationPercent}% (>= 67% Tổng dự toán)`,
      detail: `Cần đối soát dòng tiền & chuẩn bị hồ sơ tạm ứng / thanh toán với Chủ đầu tư.`,
      targetDomId: 'alert-target-kt02-summary',
    });
  }

  const kt02 = project.kt02Entries ?? [];
  for (const row of kt02) {
    if (row.status === 'Chờ duyệt chi') {
      alerts.push({
        id: `exp-kt02-approve-${row.id}`,
        severity: 'warning',
        title: `Chờ duyệt chi KT-02: ${row.vendorName}`,
        detail: `${row.workScope} · Trạng thái Chờ duyệt chi${row.hasEditWarning ? ' (có chỉnh sửa số liệu)' : ''}.`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    } else if (row.status === 'Chờ Kế toán xử lý') {
      alerts.push({
        id: `exp-kt02-acct-${row.id}`,
        severity: 'warning',
        title: `Chờ Kế toán xử lý: ${row.vendorName}`,
        detail: `${row.createdByName} gửi yêu cầu ${row.hasAdvance ? `tạm ứng ${row.advancePercent}%` : 'thanh toán sau hoàn thành'}.`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    } else if (row.hasEditWarning) {
      alerts.push({
        id: `exp-kt02-warn-${row.id}`,
        severity: 'warning',
        title: `Số liệu KT-02 có chỉnh sửa cần kiểm tra: ${row.vendorName}`,
        detail: `Bấm biểu tượng tam giác vàng để xem lịch sử số cũ -> số mới.`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    }
  }

  for (const exp of project.expenses) {
    if (exp.approvalStatus === 'Chờ duyệt') {
      alerts.push({
        id: `exp-legacy-pending-${exp.id}`,
        severity: 'warning',
        title: `Khoản chi chờ duyệt: ${exp.description}`,
        detail: `Hạng mục ${exp.category} · Người nhập: ${exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    }
  }

  const warrantyEval = evaluateProjectWarranty(project);
  if (warrantyEval.shouldShowExpiryAlert) {
    alerts.push({
      id: `exp-warranty-expiry-${project.id}`,
      severity: 'danger',
      title: `Cảnh báo hết hạn bảo hành & thu hồi tiền BH (${
        warrantyEval.daysRemaining !== null && warrantyEval.daysRemaining < 0
          ? `Quá hạn ${Math.abs(warrantyEval.daysRemaining)} ngày`
          : `Còn ${Math.max(0, warrantyEval.daysRemaining ?? 0)} ngày`
      })`,
      detail: warrantyEval.expiryAlertMessage,
      targetDomId: 'alert-target-warranty-expiry-kt02',
    });
  }

  const cpSchedule = calculateClientPaymentSchedule(project);
  if (cpSchedule.isBankGuarantee && cpSchedule.warrantyRow.shouldShowGuaranteeExpiryAlert) {
    alerts.push({
      id: `exp-bank-guarantee-${project.id}`,
      severity: cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED' ? 'danger' : 'warning',
      title:
        cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED'
          ? 'Đã hết thời hạn Bảo lãnh bảo hành — Cần giải tỏa chứng thư ngân hàng'
          : `Sắp hết hạn Bảo lãnh bảo hành (còn ${Math.max(0, cpSchedule.warrantyRow.guaranteeDaysRemaining ?? 0)} ngày)`,
      detail: cpSchedule.warrantyRow.guaranteeAlertMessage,
      targetDomId: 'alert-target-client-payments',
    });
  }

  return alerts;
}

export function evaluateWarrantyTabAlerts(
  project: Project,
  todayStr?: string
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const warrantyEval = evaluateProjectWarranty(project, todayStr);
  const cpSchedule = calculateClientPaymentSchedule(project, todayStr);

  if (cpSchedule.isBankGuarantee && cpSchedule.warrantyRow.shouldShowGuaranteeExpiryAlert) {
    alerts.push({
      id: `war-bank-guarantee-${project.id}`,
      severity: cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED' ? 'danger' : 'warning',
      title:
        cpSchedule.warrantyRow.guaranteeStatus === 'EXPIRED'
          ? 'Đã hết thời hạn Bảo lãnh bảo hành ngân hàng'
          : 'Cảnh báo sắp hết hạn Bảo lãnh bảo hành (≤ 15 ngày)',
      detail: cpSchedule.warrantyRow.guaranteeAlertMessage,
      targetDomId: 'alert-target-warranty-guarantee',
    });
  } else if (warrantyEval.shouldShowExpiryAlert) {
    alerts.push({
      id: `war-expiry-${project.id}`,
      severity: 'danger',
      title: 'Cảnh báo sắp hết hạn bảo hành (≤ 15 ngày)',
      detail: warrantyEval.expiryAlertMessage,
      targetDomId: 'alert-target-warranty-recovery',
    });
  }

  if (warrantyEval.openIncidentsCount > 0) {
    const firstOpen = (project.warrantyIncidents ?? []).find(
      (i) => i.status === 'Đang xử lý'
    );
    alerts.push({
      id: `war-open-${project.id}`,
      severity: 'warning',
      title: `${warrantyEval.openIncidentsCount} phiếu bảo hành đang xử lý ngoài công trình`,
      detail: 'Cần Giám sát công trình xử lý, tải ảnh kết quả và báo cáo hoàn thành.',
      targetDomId: firstOpen ? `warranty-incident-${firstOpen.id}` : 'warranty-incidents-list',
    });
  }

  return alerts;
}

export function evaluateMaterialsTabAlerts(
  project: Project,
  todayStr = new Date().toISOString().slice(0, 10)
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];

  for (const item of project.materials) {
    const timing = evaluateMaterialTiming(item);
    if (timing.isLateOrAtRisk) {
      alerts.push({
        id: `mat-${item.id}`,
        severity: timing.bufferDays < 0 ? 'danger' : 'warning',
        title: `${timing.statusLabel}: ${item.code} - ${item.nameAndSpec}`,
        detail: `Dự kiến về ${timing.estimatedArrivalDate || 'N/A'} · Cần tại công trường ${item.requiredOnSiteDate} (chênh ${timing.bufferDays} ngày).`,
        targetDomId: `alert-target-material-${item.id}`,
        subTab: 'materials',
      });
    }
  }

  for (const sample of project.samples) {
    const evalAlert = evaluateSampleAlert(sample, todayStr);
    if (evalAlert.alertLevel !== 'none') {
      alerts.push({
        id: `smp-${sample.id}`,
        severity: evalAlert.alertLevel === 'danger' ? 'danger' : 'warning',
        title: `Trình duyệt mẫu ${sample.sampleCode}: ${evalAlert.reason}`,
        detail: `${sample.materialAndSpec} · Hạn phản hồi CĐT: ${sample.responseDueDate || 'Chưa đặt'}.`,
        targetDomId: `alert-target-sample-${sample.id}`,
        subTab: 'samples',
      });
    }
  }

  return alerts;
}

export function evaluateScheduleTabAlerts(
  project: Project,
  todayStr = getLocalDateStr()
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  for (const task of project.scheduleTasks) {
    const evaluation = evaluateScheduleTaskProgress(task, todayStr);
    if (evaluation.isDelayed) {
      const gap = evaluation.delayPercent;
      const isOverdue = evaluation.status === 'OVERDUE' || evaluation.isPastDue;
      alerts.push({
        id: `sch-${task.id}`,
        severity: isOverdue || gap >= 15 ? 'danger' : 'warning',
        title: isOverdue
          ? `Trễ hạn hoàn thành [${task.wbs}] ${task.name}`
          : `Chậm tiến độ [${task.wbs}] ${task.name}`,
        detail: isOverdue
          ? `Đã quá ngày kết thúc (${task.plannedEnd}), thực tế mới đạt ${evaluation.actualProgress}% (còn thiếu ${gap}%).`
          : `Thực tế ${evaluation.actualProgress}% so với kế hoạch hôm nay ${evaluation.plannedProgressToday}% (chậm ${gap}%).`,
        targetDomId: `alert-target-gantt-${task.id}`,
      });
    }
  }
  return alerts;
}

export function evaluateHandoverTabAlerts(
  project: Project,
  acceptanceRecords: AcceptanceRecord[],
  todayStr = new Date().toISOString().slice(0, 10)
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const projectRecords = acceptanceRecords.filter(
    (r) => r.projectId === project.id
  );

  for (const rec of projectRecords) {
    if (rec.status === 'Yêu cầu sửa chữa') {
      const daysLeft = rec.fixDeadline
        ? diffDays(rec.fixDeadline, todayStr)
        : null;
      alerts.push({
        id: `ho-acc-${rec.id}`,
        severity: daysLeft !== null && daysLeft < 0 ? 'danger' : 'warning',
        title: `Biên bản nghiệm thu chưa đạt: ${rec.title}`,
        detail: rec.fixDeadline
          ? `Hạn chót chỉnh sửa: ${rec.fixDeadline}${daysLeft !== null && daysLeft < 0 ? ` (quá hạn ${Math.abs(daysLeft)} ngày)` : ''}.`
          : 'Cần khắc phục theo biên bản và nghiệm thu lại.',
        targetDomId: `alert-target-acceptance-${rec.id}`,
      });
    }
  }

  // 30-day settlement deadline check
  if (!project.settlementCompletedDate) {
    const dueDays = project.settlementDueDays ?? 30;
    const baseDate =
      project.completedDate || project.expectedCompletionDate || project.endDate;
    const dueDate = addDaysToDateStr(baseDate, dueDays);
    if (dueDate) {
      const daysRemaining = diffDays(dueDate, todayStr);
      if (daysRemaining < 0) {
        alerts.push({
          id: 'ho-settlement-overdue',
          severity: 'danger',
          title: `Quá hạn quyết toán ${Math.abs(daysRemaining)} ngày (Hạn ${dueDate})`,
          detail:
            'Chậm quyết toán bị khấu trừ 1%/tháng trên lợi nhuận ròng dự án.',
          targetDomId: 'alert-target-settlement',
        });
      } else if (
        daysRemaining <= 7 &&
        (project.stage === 'COMPLETED' || project.handoverAccepted)
      ) {
        alerts.push({
          id: 'ho-settlement-soon',
          severity: 'warning',
          title: `Sắp đến hạn quyết toán 30 ngày (còn ${daysRemaining} ngày - ${dueDate})`,
          detail: 'Cần hoàn tất hồ sơ quyết toán để không bị khấu trừ quỹ thưởng.',
          targetDomId: 'alert-target-settlement',
        });
      }
    }
  }

  return alerts;
}
