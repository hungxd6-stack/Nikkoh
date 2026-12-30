import { AcceptanceRecord, Project, UserAccount } from '../types/nikkoh';
import {
  addDaysToDateStr,
  diffDays,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateSampleAlert,
  evaluateScheduleTaskProgress,
  evaluateTwoStageSettlementReminder,
  getLocalDateStr,
} from './calculations';
import { formatVND } from './formatters';
import {
  canPmOrSupervisorSupplementPo,
  canViewProject,
  getProjectTabStatus,
  isAccountantPoDelegated,
  isQuestSlot24hExpired,
  isRestrictedExpensesTabViewer,
} from './permissions';
import {
  getOpenQuestSlotsForUser,
  shouldShowProjectInActiveTab,
  shouldShowProjectInQuestTab,
} from './questBoard';
import { calculateClientPaymentSchedule } from './clientPayments';
import { evaluateProjectWarranty } from './warranty';
import { computeAdvanceReconciliation } from './siteSupervisorWorkflow';

import {
  computePoFinancials,
  doesPoRequirePendingContractAction,
  formatPoDisplayNumber,
  getContractTemplateType,
  getEffectiveContractReviewStatus,
  needsFormalContract,
} from './purchaseOrders';
import {
  getMissingInfoLabel,
  getPoMissingFields,
  getPoSupplementNote,
  isPoNeedsSupplement,
  isPoSupplementedReadyForPo,
  isPurchaseOrderInPrStage,
} from './poProposalWorkflow';
import { resolveKt02PipelineState } from './kt02';
import {
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoSubmittedForApproval,
  isPoUnlockedForDntt,
} from './documentApprovals';
import { isPoSettledOrCancelled } from './poAddendumWorkflow';
import type { NotificationDeepLinkRequest } from './notificationNavigation';
import { isProjectBonusSettled } from './bonusSettlement';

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
  todayStr = new Date().toISOString().slice(0, 10),
  viewer?: UserAccount
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const isSupervisor = viewer?.role === 'SITE_SUPERVISOR';

  if (isSupervisor && viewer) {
    // Giám sát CHỈ thấy thông báo trạng thái đề xuất/tạm ứng của chính mình (hoặc slot Giám sát còn trống nếu chưa vào team)
    const ownSlot = project.isQuestClosed
      ? undefined
      : project.questSlots.find(
          (s) =>
            s.role === 'SITE_SUPERVISOR' &&
            s.claimedUserIds.length < s.requiredCount &&
            !s.claimedUserIds.includes(viewer.id) &&
            isQuestSlot24hExpired(s, nowMs)
        );
    if (ownSlot) {
      alerts.push({
        id: 'ov-quest-SITE_SUPERVISOR',
        severity: 'warning',
        title: 'Vị trí Giám sát công trình đang mở tuyển bổ sung',
        detail: `Hiện mới có ${ownSlot.claimedUserIds.length}/${ownSlot.requiredCount} Giám sát nhận việc.`,
        targetDomId: 'alert-target-quest-SITE_SUPERVISOR',
      });
    }

    for (const prop of project.fieldPoProposals ?? []) {
      if (prop.createdById !== viewer.id) continue;
      if (prop.status === 'REJECTED') {
        alerts.push({
          id: `ov-fpo-rej-${prop.id}`,
          severity: 'danger',
          title: `Đề xuất ${prop.partnerName} bị Purchasing từ chối`,
          detail: prop.rejectionReason || 'Vui lòng kiểm tra lý do và gửi lại đề xuất.',
          targetDomId: `alert-target-fpo-${prop.id}`,
        });
      }
    }

    for (const adv of project.siteAdvances ?? []) {
      if (adv.createdById !== viewer.id) continue;
      if (adv.status === 'REJECTED_BY_PM') {
        alerts.push({
          id: `ov-adv-rej-${adv.id}`,
          severity: 'danger',
          title: `Đề xuất tạm ứng ${adv.code} bị PM từ chối`,
          detail: adv.pmRejectionReason || 'Kiểm tra lại nội dung và gửi lại nếu cần.',
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (adv.status === 'DISBURSED_OPEN') {
        const rec = computeAdvanceReconciliation(adv, project);
        alerts.push({
          id: `ov-adv-open-${adv.id}`,
          severity: 'warning',
          title: `Tạm ứng ${adv.code} đã giải ngân — Chờ nộp hồ sơ hoàn ứng`,
          detail: `Đã nhận ${formatVND(rec.disbursedAmount)} · Đã ghi nhận chi ${formatVND(rec.totalActualSpent)}.`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (adv.status === 'SETTLEMENT_SUBMITTED') {
        const rec = computeAdvanceReconciliation(adv, project);
        if (rec.surplusAmount > 0) {
          alerts.push({
            id: `ov-adv-surplus-${adv.id}`,
            severity: 'danger',
            title: `Dư tạm ứng ${adv.code}: ${formatVND(rec.surplusAmount)}`,
            detail: 'Giám sát cần hoàn trả tiền thừa lại công ty để Kế toán chốt hoàn ứng.',
            targetDomId: `alert-target-adv-${adv.id}`,
          });
        }
      }
    }

    return alerts;
  }

  // 1. Overdue 24h quest slots (bỏ qua nếu đã đóng nhận việc)
  if (!project.isQuestClosed) {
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
  }

  // 2. Payment 70% alert (chỉ bật khi dự án đang thi công, có Đợt 2 > 0%, chưa thu đợt 2/quyết toán & còn nợ CĐT)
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
  } else {
    // Dự án hợp đồng 2 đợt (không có Thanh toán lần 2): chỉ nhắc lập hồ sơ Quyết toán khi tiến độ 100% hoặc đã nghiệm thu bàn giao
    const settlementReminder = evaluateTwoStageSettlementReminder(project, todayStr);
    if (settlementReminder.shouldRemind) {
      alerts.push({
        id: 'ov-settlement-ready',
        severity: 'warning',
        title: `Đủ điều kiện lập hồ sơ Quyết toán (${formatVND(settlementReminder.remainingAmount)} còn lại)`,
        detail: settlementReminder.reason,
        targetDomId: 'alert-target-client-payments',
      });
    }
  }

  // 3. Contractors waiting Purchasing PO or Accountant contract / advance
  const pendingContractors = (project.contractors ?? []).filter(
    (c) => c.status === 'Chờ Purchasing xử lý' || c.status === 'Đã chuyển Kế toán'
  );
  if (pendingContractors.length > 0) {
    alerts.push({
      id: 'ov-contractors-acct',
      severity: 'warning',
      title: `${pendingContractors.length} nhà thầu đang chờ Purchasing / Kế toán lập PO & Hợp đồng`,
      detail: pendingContractors.map((c) => c.name).join(', '),
      targetDomId: `alert-target-contractor-${pendingContractors[0].id}`,
    });
  }

  return alerts;
}

export function evaluatePurchaseOrdersTabAlerts(
  project: Project,
  viewer?: UserAccount
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const isSupervisor = viewer?.role === 'SITE_SUPERVISOR';

  if (isSupervisor && viewer) {
    // Giám sát chỉ xem cảnh báo đề xuất Tổ thợ / Vật tư ngoài của chính mình (tuyệt đối ẩn Nhà thầu phụ)
    for (const po of project.purchaseOrders ?? []) {
      if (po.status === 'CANCELLED') continue;
      if (po.partnerType === 'SUBCONTRACTOR') continue;
      if (!canPmOrSupervisorSupplementPo(viewer, po, false, project)) continue;
      const missingFields = getPoMissingFields(po);
      const summary = missingFields.map((f) => getMissingInfoLabel(f)).join(', ');
      const note = getPoSupplementNote(po);
      alerts.push({
        id: `po-needs-supp-${po.id}`,
        severity: 'danger',
        title: `Purchasing yêu cầu bổ sung (${missingFields.length} mục): ${po.partnerName}`,
        detail: `${summary}${note ? ` · "${note}"` : ''}`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    }
    for (const prop of project.fieldPoProposals ?? []) {
      if (prop.createdById !== viewer.id) continue;
      if (prop.status === 'PM_REVISION_REQUESTED') {
        alerts.push({
          id: `po-fpo-pm-rev-${prop.id}`,
          severity: 'danger',
          title: `PM yêu cầu chỉnh sửa lại đề xuất: ${prop.partnerName}`,
          detail:
            prop.pmRevisionReason ||
            prop.pmReviewNote ||
            'Bấm vào để xem ghi chú của PM và gửi lại đề xuất.',
          targetDomId: `alert-target-field-proposal-${prop.id}`,
        });
      } else if (prop.status === 'NEEDS_SUPPLEMENT') {
        const missingText = (prop.missingFields ?? []).join(', ');
        alerts.push({
          id: `po-fpo-supp-${prop.id}`,
          severity: 'danger',
          title: `${prop.supplementRequestedBy || 'Purchasing'} yêu cầu BỔ SUNG: ${prop.partnerName}`,
          detail: [missingText, prop.supplementNote].filter(Boolean).join(' · ') || 'Bấm để bổ sung và gửi lại.',
          targetDomId: `alert-target-field-proposal-${prop.id}`,
        });
      } else if (prop.status === 'REJECTED') {
        alerts.push({
          id: `po-fpo-rej-${prop.id}`,
          severity: 'danger',
          title: `Đề xuất ${prop.partnerName} bị từ chối`,
          detail: prop.rejectionReason || 'Kiểm tra lý do từ chối và chỉnh sửa gửi lại.',
          targetDomId: `alert-target-field-proposal-${prop.id}`,
        });
      }
    }
    return alerts;
  }

  // Cảnh báo đề xuất Tổ thợ / Vật tư ngoài đang chờ PM phê duyệt
  const pendingPmApprovalProposals = (project.fieldPoProposals ?? []).filter(
    (p) =>
      p.status === 'PENDING_PM_APPROVAL' ||
      p.status === 'PENDING_PM_ADVANCE_APPROVAL'
  );
  const canSeePmApprovalAlert =
    !viewer ||
    viewer.role === 'SUPER_ADMIN' ||
    viewer.role === 'PROJECT_DIRECTOR' ||
    (viewer.role === 'PM' &&
      (!project.leadPmId || project.leadPmId === viewer.id));
  if (pendingPmApprovalProposals.length > 0 && canSeePmApprovalAlert) {
    alerts.push({
      id: `po-fpo-pm-pending-${project.id}`,
      severity: 'warning',
      title: `Có ${pendingPmApprovalProposals.length} đề xuất Tổ thợ / Vật tư ngoài chờ PM phê duyệt`,
      detail: pendingPmApprovalProposals
        .slice(0, 2)
        .map((p) => `${p.partnerName} (${formatVND(p.amount)})`)
        .join(' · '),
      targetDomId: `alert-target-field-proposal-${pendingPmApprovalProposals[0].id}`,
    });
  }

  // Cảnh báo đề xuất công trường đang bị Purchasing yêu cầu BỔ SUNG (hiển thị cho PM phụ trách / Giám đốc)
  const needsSupplementProposals = (project.fieldPoProposals ?? []).filter(
    (p) => p.status === 'NEEDS_SUPPLEMENT'
  );
  if (needsSupplementProposals.length > 0 && canSeePmApprovalAlert) {
    for (const prop of needsSupplementProposals) {
      const missingText = (prop.missingFields ?? []).join(', ');
      alerts.push({
        id: `po-fpo-supp-mgr-${prop.id}`,
        severity: 'danger',
        title: `${prop.supplementRequestedBy || 'Purchasing'} yêu cầu BỔ SUNG đề xuất: ${prop.partnerName}`,
        detail: [missingText, prop.supplementNote].filter(Boolean).join(' · ') || 'Cần bổ sung thông tin hồ sơ.',
        targetDomId: `alert-target-field-proposal-${prop.id}`,
      });
    }
  }

  // Cảnh báo nhà thầu được gán trực tiếp đang chờ Purchasing lập PO
  const linkedContractorIds = new Set(
    (project.purchaseOrders ?? [])
      .map((po) => po.linkedContractorId)
      .filter((id): id is string => Boolean(id))
  );
  const pendingSubcontractorsForPo = (project.contractors ?? []).filter(
    (c) =>
      c.status === 'Chờ Purchasing xử lý' &&
      c.name.trim() &&
      !linkedContractorIds.has(c.id)
  );
  if (pendingSubcontractorsForPo.length > 0) {
    alerts.push({
      id: `po-contractors-pending-${project.id}`,
      severity: 'warning',
      title: `${pendingSubcontractorsForPo.length} nhà thầu phụ được chỉ định đang chờ Purchasing lập PO`,
      detail: pendingSubcontractorsForPo
        .slice(0, 2)
        .map((c) => `${c.name} (${formatVND(c.quotedAmount)})`)
        .join(' · '),
      targetDomId: `alert-target-unlinked-ctr-${pendingSubcontractorsForPo[0].id}`,
    });
  }

  // Cảnh báo đề xuất từ Giám sát ĐÃ được PM duyệt, đang chờ Purchasing lập PO
  const pendingProposals = (project.fieldPoProposals ?? []).filter(
    (p) => p.status === 'PENDING_PURCHASING'
  );
  if (pendingProposals.length > 0) {
    alerts.push({
      id: `po-fpo-pending-${project.id}`,
      severity: 'warning',
      title: `Có ${pendingProposals.length} đề xuất Tổ thợ / Vật tư ngoài (PM đã duyệt) chờ lập PO`,
      detail: pendingProposals
        .slice(0, 2)
        .map((p) => `${p.partnerName} (${formatVND(p.amount)})`)
        .join(' · '),
      targetDomId: `alert-target-field-proposal-${pendingProposals[0].id}`,
    });
  }

  const allProjectDntts = project.paymentRequests ?? [];
  const pos = (project.purchaseOrders ?? []).filter(
    (p) => !isPoSettledOrCancelled(p, allProjectDntts)
  );
  const settledOrCancelledPoIds = new Set(
    (project.purchaseOrders ?? [])
      .filter((p) => isPoSettledOrCancelled(p, allProjectDntts))
      .map((p) => p.id)
  );

  for (const po of pos) {
    const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
    const fin = computePoFinancials(po);
    const contractCode = getContractTemplateType(po.partnerType) === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC';

    if (isPoNeedsSupplement(po)) {
      const canSeeSupplementAlert =
        !viewer ||
        canPmOrSupervisorSupplementPo(viewer, po, false, project) ||
        viewer.role === 'SUPER_ADMIN' ||
        viewer.role === 'PROJECT_DIRECTOR';
      if (canSeeSupplementAlert) {
        const missingFields = getPoMissingFields(po);
        const summary = missingFields.map((f) => getMissingInfoLabel(f)).join(', ');
        const note = getPoSupplementNote(po);
        alerts.push({
          id: `po-needs-supp-${po.id}`,
          severity: 'danger',
          title: `Purchasing yêu cầu bổ sung (${missingFields.length} mục): ${po.partnerName}`,
          detail: `${summary}${note ? ` · "${note}"` : ''}`,
          targetDomId: `alert-target-po-${po.id}`,
        });
      }
    } else if (
      isPoSupplementedReadyForPo(po) &&
      po.status === 'DRAFT' &&
      (!viewer ||
        viewer.role === 'PURCHASING' ||
        viewer.role === 'SUPER_ADMIN' ||
        (viewer.role === 'ACCOUNTANT' && isAccountantPoDelegated(project)))
    ) {
      alerts.push({
        id: `po-ready-for-po-${po.id}`,
        severity: 'warning',
        title: `Đã bổ sung — Chờ xử lý PO: ${po.partnerName}`,
        detail: `${poDisplay} (${formatVND(fin.totalAmount)}) · Bấm mở hồ sơ để hoàn thiện PO.`,
        targetDomId: `alert-target-po-${po.id}`,
      });
    } else if (po.postCompletionEditedFields.length > 0) {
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

    if (doesPoRequirePendingContractAction(po, allProjectDntts)) {
      alerts.push({
        id: `po-ctr-draft-${po.id}`,
        severity: 'warning',
        title: `PO ${poDisplay} chưa Hoàn thành ${contractCode}`,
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

  for (const pr of allProjectDntts) {
    if (settledOrCancelledPoIds.has(pr.poId) || pr.status === 'PAID') continue;
    if (pr.postCompletionEditedFields.length > 0) {
      alerts.push({
        id: `dntt-edited-${pr.id}`,
        severity: 'warning',
        title: `ĐNTT ${pr.requestNumber} (${pr.installmentLabel}) đã sửa sau Hoàn thành (${pr.postCompletionEditedFields.length} mục)`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    } else if (
      pr.status !== 'DRAFT' &&
      Boolean(pr.accountantApproval) &&
      Boolean(pr.directorApproval)
    ) {
      alerts.push({
        id: `dntt-pending-paid-${pr.id}`,
        severity: 'danger',
        title: `Giám đốc đã APPROVED ĐNTT — Chờ Kế toán đi tiền: ${pr.installmentLabel}`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền đề nghị: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    } else if (
      pr.status !== 'DRAFT' &&
      Boolean(pr.accountantApproval) &&
      !pr.directorApproval
    ) {
      alerts.push({
        id: `dntt-pending-director-${pr.id}`,
        severity: 'warning',
        title: `Đã đủ chữ ký Purchasing & Kế toán — Chờ Giám đốc duyệt ĐNTT (APPROVED): ${pr.installmentLabel}`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền đề nghị: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    } else if (pr.status !== 'DRAFT' && !pr.accountantApproval) {
      alerts.push({
        id: `dntt-pending-acct-sign-${pr.id}`,
        severity: 'danger',
        title: `Purchasing đã ký ĐNTT — Chờ Kế toán ký xác nhận: ${pr.installmentLabel}`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền đề nghị: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    }
  }

  return alerts;
}

export function evaluateExpensesTabAlerts(
  project: Project,
  viewer?: UserAccount
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const isGroup3Restricted = viewer
    ? isRestrictedExpensesTabViewer(viewer, project)
    : false;

  if (isGroup3Restricted && viewer) {
    // Nhóm 3 (Giám sát & Purchasing): chỉ thấy cảnh báo liên quan đến Tạm ứng & Hoàn ứng của chính mình
    for (const adv of project.siteAdvances ?? []) {
      if (adv.createdById !== viewer.id) continue;
      const rec = computeAdvanceReconciliation(adv, project);
      if (adv.status === 'REJECTED_BY_PM') {
        alerts.push({
          id: `exp-adv-rej-${adv.id}`,
          severity: 'danger',
          title: `Đề xuất tạm ứng ${adv.code} bị PM từ chối`,
          detail: adv.pmRejectionReason || adv.description,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (adv.status === 'DISBURSED_OPEN') {
        alerts.push({
          id: `exp-adv-open-${adv.id}`,
          severity: 'warning',
          title: `Khoản tạm ứng ${adv.code} cần nộp hóa đơn & gửi hoàn ứng`,
          detail: `Đã tạm ứng ${formatVND(rec.disbursedAmount)} · Hiện đã ghi nhận chi ${formatVND(rec.totalActualSpent)}.`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (adv.status === 'SETTLEMENT_SUBMITTED' && rec.surplusAmount > 0) {
        alerts.push({
          id: `exp-adv-surplus-${adv.id}`,
          severity: 'danger',
          title: `Dư tạm ứng ${adv.code}: ${formatVND(rec.surplusAmount)} — Cần hoàn trả công ty`,
          detail: `Tổng tạm ứng ${formatVND(rec.disbursedAmount)} · Đã chi ${formatVND(rec.totalActualSpent)}.`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (
        adv.status === 'SETTLEMENT_SUBMITTED' &&
        rec.overageAmount > 0 &&
        adv.reconciliationAction === 'OVERAGE_PM_APPROVED'
      ) {
        alerts.push({
          id: `exp-adv-overage-pm-${adv.id}`,
          severity: 'warning',
          title: `Chi vượt tạm ứng ${adv.code} (${formatVND(rec.overageAmount)}) đã được PM duyệt — Chờ Kế toán chi bổ sung`,
          detail: adv.description,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      }
    }

    for (const exp of project.expenses) {
      const isOwnExp =
        (exp.enteredById && exp.enteredById === viewer.id) ||
        exp.enteredBy === viewer.name;
      if (!isOwnExp) continue;

      if (exp.workflowStatus === 'NEED_MORE_DOCS') {
        alerts.push({
          id: `exp-3f-more-docs-${exp.id}`,
          severity: 'danger',
          title: `Yêu cầu bổ sung chứng từ hoàn ứng: ${exp.description}`,
          detail:
            exp.docReturnReason ||
            'Kế toán yêu cầu bổ sung hóa đơn / chứng từ và gửi lại.',
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
        });
      } else if (
        exp.workflowStatus &&
        exp.workflowStatus !== 'COMPLETED' &&
        exp.workflowStatus !== 'REJECTED'
      ) {
        alerts.push({
          id: `exp-3f-own-${exp.id}`,
          severity: 'warning',
          title: `Phiếu đề xuất của bạn đang xử lý: ${exp.description}`,
          detail: `Hạng mục ${exp.category}.`,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
        });
      } else if (!exp.workflowStatus && exp.approvalStatus === 'Chờ duyệt') {
        alerts.push({
          id: `exp-legacy-pending-${exp.id}`,
          severity: 'warning',
          title: `Phiếu chi của bạn đang chờ duyệt: ${exp.description}`,
          detail: `Hạng mục ${exp.category}.`,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
        });
      }
    }

    return alerts;
  }

  // Cảnh báo luồng Tạm ứng & Hoàn ứng công trường cho PM / GĐDA / Kế toán / Giám đốc
  for (const adv of project.siteAdvances ?? []) {
    const rec = computeAdvanceReconciliation(adv, project);
    if (adv.status === 'PENDING_PM_APPROVAL') {
      alerts.push({
        id: `exp-adv-pm-${adv.id}`,
        severity: 'warning',
        title: `Đề xuất tạm ứng công trường chờ PM duyệt: ${adv.code}`,
        detail: `${adv.createdByName} đề nghị ${formatVND(adv.requestedAmount)} · ${adv.description}`,
        targetDomId: `alert-target-adv-${adv.id}`,
      });
    } else if (adv.status === 'APPROVED_WAITING_ACCOUNTANT') {
      alerts.push({
        id: `exp-adv-acct-${adv.id}`,
        severity: 'danger',
        title: `Tạm ứng ${adv.code} đã duyệt — Chờ Kế toán giải ngân (${formatVND(adv.requestedAmount)})`,
        detail: `${adv.createdByName} · Cần chi ngày ${adv.neededDate}.`,
        targetDomId: `alert-target-adv-${adv.id}`,
      });
    } else if (adv.status === 'SETTLEMENT_SUBMITTED') {
      if (rec.surplusAmount > 0) {
        alerts.push({
          id: `exp-adv-surplus-${adv.id}`,
          severity: 'warning',
          title: `Hoàn ứng ${adv.code} dư ${formatVND(rec.surplusAmount)} — Chờ Kế toán thu hồi`,
          detail: `${adv.createdByName} · Tạm ứng ${formatVND(rec.disbursedAmount)}, thực chi ${formatVND(rec.totalActualSpent)}.`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else if (rec.overageAmount > 0) {
        alerts.push({
          id: `exp-adv-overage-${adv.id}`,
          severity: 'danger',
          title:
            adv.reconciliationAction === 'OVERAGE_PM_APPROVED'
              ? `Chi vượt ${adv.code} (${formatVND(rec.overageAmount)}) chờ Kế toán chi bổ sung`
              : `Chi vượt tạm ứng ${adv.code} (${formatVND(rec.overageAmount)}) chờ PM duyệt chi bổ sung`,
          detail: `${adv.createdByName} · ${adv.description}`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      } else {
        alerts.push({
          id: `exp-adv-settle-${adv.id}`,
          severity: 'warning',
          title: `Hồ sơ hoàn ứng ${adv.code} chờ Kế toán chốt tất toán`,
          detail: `${adv.createdByName} · Tổng chi khớp ${formatVND(rec.totalActualSpent)}.`,
          targetDomId: `alert-target-adv-${adv.id}`,
        });
      }
    }
  }

  const pendingDntts = (project.paymentRequests ?? []).filter(
    (pr) =>
      pr.status !== 'PAID' &&
      pr.status !== 'DRAFT' &&
      Boolean(pr.accountantApproval) &&
      Boolean(pr.directorApproval)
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
  const deletedAuditCount =
    kt02.filter((r) => r.recordState === 'DELETED').length +
    project.expenses.filter((e) => e.recordState === 'DELETED').length;
  const transferredOutAuditCount =
    kt02.filter((r) => r.recordState === 'TRANSFERRED_OUT').length +
    project.expenses.filter((e) => e.recordState === 'TRANSFERRED_OUT').length;
  if (deletedAuditCount > 0 || transferredOutAuditCount > 0) {
    const parts: string[] = [];
    if (deletedAuditCount > 0) parts.push(`${deletedAuditCount} khoản ĐÃ XÓA`);
    if (transferredOutAuditCount > 0) {
      parts.push(`${transferredOutAuditCount} khoản ĐÃ ĐIỀU CHUYỂN sang dự án khác`);
    }
    alerts.push({
      id: `exp-audit-trail-${project.id}`,
      severity: 'warning',
      title: `Lưu vết kiểm soát chi phí: ${parts.join(' · ')}`,
      detail:
        'Các dòng này vẫn được giữ nguyên hình ảnh lưu vết trên bảng để đối chiếu và đã được loại trừ khỏi tổng chi & quỹ thưởng.',
      targetDomId: 'alert-target-expense-audit-banner',
    });
  }

  const isAccountantViewer = viewer?.role === 'ACCOUNTANT';
  const isPurchasingViewer = viewer?.role === 'PURCHASING';

  for (const row of kt02) {
    if (row.recordState === 'DELETED' || row.recordState === 'TRANSFERRED_OUT') {
      continue;
    }
    const pipeline = resolveKt02PipelineState(row, project);

    if (pipeline.stage === 'READY_FOR_ACCOUNTANT') {
      const pendingAmt = pipeline.pendingAccountantDntts.reduce(
        (s, pr) => s + (pr.actualPaymentAmount || pr.requestedAmount),
        0
      );
      alerts.push({
        id: `exp-kt02-acct-${row.id}`,
        severity: 'danger',
        title: `KHẨN — ${pipeline.label}: ${row.vendorName}`,
        detail:
          pipeline.pendingAccountantDntts.length > 0
            ? `Đã đủ PO (${pipeline.linkedPo?.poNumber || row.poNumberDisplay || 'PO'}) & ${pipeline.pendingAccountantDntts.length} ĐNTT (${formatVND(pendingAmt)}) chờ Kế toán chi tiền.`
            : `${row.workScope} · Đã duyệt chi, sẵn sàng để Kế toán xử lý thanh toán.`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    } else if (pipeline.stage === 'WAITING_PURCHASING_PO' && !isAccountantViewer) {
      alerts.push({
        id: `exp-kt02-pur-po-${row.id}`,
        severity: isPurchasingViewer ? 'danger' : 'warning',
        title: `Chờ Purchasing lập PO & HĐ: ${row.vendorName}`,
        detail: `${row.workScope} · Giá trị ${formatVND(row.preTaxAmount)}. Cần Purchasing mở tab PO xử lý trước khi chuyển Kế toán.`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    } else if (pipeline.stage === 'PO_READY_WAITING_DNTT' && !isAccountantViewer) {
      alerts.push({
        id: `exp-kt02-pur-dntt-${row.id}`,
        severity: 'warning',
        title: `Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT: ${row.vendorName}`,
        detail: `${pipeline.subLabel || 'Cần Purchasing hoàn tất & gửi ĐNTT sang Kế toán.'}`,
        targetDomId: `alert-target-kt02-${row.id}`,
      });
    } else if (row.status === 'Chờ duyệt chi') {
      alerts.push({
        id: `exp-kt02-approve-${row.id}`,
        severity: 'warning',
        title: `Chờ duyệt chi KT-02: ${row.vendorName}`,
        detail: `${row.workScope} · Trạng thái Chờ duyệt chi${row.hasEditWarning ? ' (có chỉnh sửa số liệu)' : ''}.`,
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
    if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') {
      continue;
    }
    if (exp.workflowStatus === 'PENDING_LEADER_APPROVAL') {
      alerts.push({
        id: `exp-3f-leader-${exp.id}`,
        severity: 'warning',
        title:
          exp.flowType === 'COMPANY_PREPAID'
            ? `Chờ GĐ / GĐDA xác nhận khoản Công ty đã chi trước: ${exp.description}`
            : `Chờ GĐ / GĐDA duyệt xin chi mới: ${exp.description}`,
        detail: `Hạng mục ${exp.category} · Người đề nghị: ${exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE') {
      alerts.push({
        id: `exp-3f-disburse-${exp.id}`,
        severity: 'danger',
        title: `Chờ Kế toán lập ĐNTT & Giải ngân: ${exp.description}`,
        detail: `TH1 · Người nhận: ${exp.recipientName || exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD') {
      alerts.push({
        id: `exp-3f-record-${exp.id}`,
        severity: 'warning',
        title: `Chờ Kế toán ghi nhận hạch toán (Không chi lại): ${exp.description}`,
        detail: `TH2 · Công ty đã chi ngày ${exp.companyPrepaidDate || exp.date}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK') {
      alerts.push({
        id: `exp-3f-docs-${exp.id}`,
        severity: 'warning',
        title: `Chờ Kế toán kiểm tra chứng từ hoàn ứng (TH3): ${exp.description}`,
        detail: `Người đề nghị: ${exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'NEED_MORE_DOCS') {
      alerts.push({
        id: `exp-3f-more-docs-${exp.id}`,
        severity: 'danger',
        title: `Yêu cầu bổ sung chứng từ hoàn ứng: ${exp.description}`,
        detail: exp.docReturnReason || `Người đề nghị: ${exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL') {
      alerts.push({
        id: `exp-3f-dir-dntt-${exp.id}`,
        severity: 'danger',
        title: `Chờ Giám đốc duyệt ĐNTT hoàn ứng: ${exp.description}`,
        detail: `Số phiếu ${exp.dntt?.requestNumber || 'ĐNTT'} · Người nhận: ${exp.recipientName || exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (exp.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY') {
      alerts.push({
        id: `exp-3f-reimb-${exp.id}`,
        severity: 'danger',
        title: `Đã duyệt ĐNTT — Chờ Kế toán chi hoàn ứng: ${exp.description}`,
        detail: `Người nhận: ${exp.recipientName || exp.enteredBy}.`,
        targetDomId: `alert-target-legacy-expense-${exp.id}`,
      });
    } else if (!exp.workflowStatus && exp.approvalStatus === 'Chờ duyệt') {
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
  todayStr?: string,
  viewer?: UserAccount
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const isSupervisor = viewer?.role === 'SITE_SUPERVISOR';
  const warrantyEval = evaluateProjectWarranty(project, todayStr);
  const cpSchedule = calculateClientPaymentSchedule(project, todayStr);

  if (!isSupervisor) {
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
  }

  const relevantOpenIncidents = isSupervisor && viewer
    ? (project.warrantyIncidents ?? []).filter(
        (i) =>
          i.status === 'Đang xử lý' &&
          (!i.assignedSupervisorId || i.assignedSupervisorId === viewer.id)
      )
    : (project.warrantyIncidents ?? []).filter((i) => i.status === 'Đang xử lý');

  if (relevantOpenIncidents.length > 0) {
    const firstOpen = relevantOpenIncidents[0];
    alerts.push({
      id: `war-open-${project.id}`,
      severity: 'warning',
      title: `${relevantOpenIncidents.length} phiếu bảo hành đang xử lý ngoài công trình`,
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
  todayStr = new Date().toISOString().slice(0, 10),
  viewer?: UserAccount
): TabAlertItem[] {
  const alerts: TabAlertItem[] = [];
  const isSupervisor = viewer?.role === 'SITE_SUPERVISOR';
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

  // 30-day settlement deadline check (ẩn cảnh báo khấu trừ lợi nhuận với Giám sát)
  if (!isSupervisor && !project.settlementCompletedDate) {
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
            'Chậm quyết toán bị khấu trừ 1%/tháng trên lợi nhuận trước thưởng của dự án.',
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

export type WorkspaceTabPendingCounts = Record<WorkspaceTabKey, number>;

export type RoleActionEntityKind =
  | 'PO'
  | 'DNTT'
  | 'FIELD_PROPOSAL'
  | 'CONTRACTOR'
  | 'KT02'
  | 'OTHER_EXPENSE'
  | 'SITE_ADVANCE'
  | 'SCHEDULE_TASK'
  | 'PAYMENT_70'
  | 'BONUS_PAYOUT'
  | 'PROJECT_APPROVAL'
  | 'PENALTY_PROPOSAL'
  | 'QUEST_SLOT'
  | 'MATERIAL'
  | 'SAMPLE'
  | 'ACCEPTANCE'
  | 'WARRANTY'
  | 'STAGE_FORM'
  | 'LAUNCH_ORDER';

export interface RoleActionAlertItem {
  id: string;
  tab: WorkspaceTabKey;
  entityKind: RoleActionEntityKind;
  entityId: string;
  /** Linked PO id when entityKind is DNTT or KT02 so unified PO rows highlight accurately */
  poId?: string;
  /** ID của chính cá nhân đang phải xử lý bước hiện tại */
  assigneeUserId?: string;
  /** Danh sách ID nhân sự có thẩm quyền xử lý bước hiện tại (lọc đúng currentUser.id) */
  assigneeUserIds?: string[];
  /** Thẻ con cần mở sẵn bên trong UnifiedPoWorkspaceModal */
  targetSubTab?: 'PO' | 'CONTRACT' | 'DNTT' | 'ADDENDUMS';
  /** Đường dẫn vị trí cụ thể: `Tab ... → Hồ sơ "..." → Nút [...]` */
  locationPath?: string;
  targetDomId: string;
  /** Specific actionable reason rendered as `🔴 Việc của bạn: [reason]` */
  reason: string;
  title: string;
  severity: 'danger' | 'warning';
}

export type WorkspaceRoleActionMap = Record<WorkspaceTabKey, RoleActionAlertItem[]>;

/**
 * Helper kiểm tra PO có phải PO cũ (Rev.00) đã thanh toán đủ 100% hay không.
 * Các PO cũ Rev.00 đã thanh toán 100% đã được coi là hoàn tất, không báo đỏ Giám đốc trừ khi vừa điều chỉnh (Rev.01+).
 */
function isLegacyFullyPaidRev0Po(
  po: NonNullable<Project['purchaseOrders']>[number]
): boolean {
  const isRevised = (po.revision ?? 0) > 0;
  if (isRevised) return false;
  const insts = po.installments ?? [];
  return insts.length > 0 && insts.every((i) => i.isPaid);
}

/**
 * NGUỒN DỮ LIỆU DUY NHẤT (Single Source of Truth) tính toán toàn bộ đầu việc cần xử lý
 * theo ĐÚNG VAI TRÒ ĐANG ĐĂNG NHẬP (`viewer`) ở từng bước hiện tại trên các Tab dự án.
 *
 * Bảo đảm tách bạch hoàn toàn giữa các bộ phận (không chồng chéo):
 * - SITE_SUPERVISOR: đề xuất của chính mình bị PM trả về / Purchasing yêu cầu BỔ SUNG, tạm ứng/chứng từ của mình, đầu việc chậm tiến độ của mình.
 * - PM: đề xuất mới từ Giám sát chờ PM duyệt kỹ thuật, hồ sơ BỔ SUNG thuộc trách nhiệm PM, tạm ứng chờ PM duyệt, đầu việc dự án mình phụ trách bị chậm.
 * - PURCHASING: đề xuất đã qua PM duyệt chờ lập PO/HĐ/ĐNTT, nhà thầu chưa lập PO, PO nháp/hợp đồng trả về/ĐNTT nháp, PO bị gắn cờ 🔍 Yêu cầu Purchasing kiểm tra.
 * - ACCOUNTANT: ĐNTT đã được Giám đốc APPROVED chờ chi tiền, ĐNTT mới gửi chờ Kế toán ký, HĐ chờ Kế toán kiểm tra, hoàn ứng công trường chờ đối chiếu, dự án hoàn thành chờ chi thưởng.
 * - SUPER_ADMIN (Giám đốc): CHỈ tính các đầu việc đang nằm đúng khâu chờ chính Giám đốc phê duyệt cuối cùng (PO đã gửi duyệt chờ APPROVED, ĐNTT đã đủ chữ ký Purchasing + Kế toán chờ APPROVED, hồ sơ hoàn ứng/chi nội bộ chờ Giám đốc duyệt, dự án/70%/điều chỉnh phạt chờ Giám đốc).
 */
export function evaluateRoleScopedTabActionItems(
  project: Project,
  viewer: UserAccount,
  acceptanceRecords: AcceptanceRecord[] = [],
  todayStr = getLocalDateStr(),
  users?: UserAccount[]
): WorkspaceRoleActionMap {
  const role = viewer.role;
  const pos = project.purchaseOrders ?? [];
  const allProjectDntts = project.paymentRequests ?? [];
  const activePos = pos.filter((p) => p.status !== 'CANCELLED');
  const settledOrCancelledPoIds = new Set(
    pos
      .filter((p) => isPoSettledOrCancelled(p, allProjectDntts))
      .map((p) => p.id)
  );
  const dntts = allProjectDntts.filter(
    (r) => !settledOrCancelledPoIds.has(r.poId) && r.status !== 'PAID'
  );
  const proposals = project.fieldPoProposals ?? [];
  const contractors = project.contractors ?? [];
  const kt02 = (project.kt02Entries ?? []).filter(
    (r) => r.recordState !== 'DELETED' && r.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  const siteAdvances = project.siteAdvances ?? [];

  const isProjectLeadPm =
    role === 'PM' && (!project.leadPmId || project.leadPmId === viewer.id);
  const isAssignedProjectDirector =
    role === 'PROJECT_DIRECTOR' &&
    (!project.directorId ||
      project.directorId === viewer.id ||
      (project.teamMemberIds ?? []).includes(viewer.id));
  const acctDelegated =
    role === 'ACCOUNTANT' && isAccountantPoDelegated(project, users);

  const isPoPaidLocked = (po: (typeof pos)[number]): boolean =>
    (po.installments ?? []).some((i) => i.isPaid) ||
    dntts.some((r) => r.poId === po.id && r.status === 'PAID');

  const isOwnExpense = (e: (typeof activeExpenses)[number]): boolean =>
    Boolean(
      (e.enteredById && e.enteredById === viewer.id) ||
        e.enteredBy === viewer.name ||
        e.recipientName === viewer.name
    );

  const result: WorkspaceRoleActionMap = {
    overview: [],
    purchaseOrders: [],
    expenses: [],
    materials: [],
    schedule: [],
    handover: [],
    warranty: [],
  };

  // =========================================================================
  // 1. TAB TỔNG QUAN (`overview`)
  // =========================================================================
  const payment70 = evaluatePayment70Milestone(project, todayStr);

  if (role === 'SUPER_ADMIN') {
    if (project.stage === 'WAITING_DIRECTOR_APPROVAL') {
      result.overview.push({
        id: `ov-dir-approve-${project.id}`,
        tab: 'overview',
        entityKind: 'PROJECT_APPROVAL',
        entityId: project.id,
        targetDomId: 'alert-target-project-approval',
        reason: 'Dự án mới chờ Giám đốc phê duyệt kích hoạt',
        title: `Phê duyệt kích hoạt dự án ${project.code}`,
        severity: 'danger',
      });
    }
    if (payment70.isUrgentOpen && payment70.status === 'ACCOUNTANT_CONFIRMED') {
      result.overview.push({
        id: 'ov-payment-70-dir',
        tab: 'overview',
        entityKind: 'PAYMENT_70',
        entityId: project.id,
        targetDomId: 'alert-target-payment70',
        reason: 'Kế toán đã xong hồ sơ 70% — Chờ Giám đốc xác nhận đóng',
        title: `Xác nhận đóng hồ sơ 70% (${formatVND(payment70.payment70ValueVnd)})`,
        severity: 'danger',
      });
    }
    if (project.penaltyAdjustment?.pendingProposal) {
      result.overview.push({
        id: `ov-penalty-prop-${project.id}`,
        tab: 'overview',
        entityKind: 'PENALTY_PROPOSAL',
        entityId: project.id,
        targetDomId: 'alert-target-penalty-adjustment',
        reason: 'Đề xuất điều chỉnh mức phạt chờ Giám đốc phê duyệt',
        title: 'Duyệt đề xuất điều chỉnh mức phạt',
        severity: 'warning',
      });
    }
  } else if (role === 'ACCOUNTANT') {
    if (payment70.isUrgentOpen && payment70.status === 'ALERT_OPEN') {
      result.overview.push({
        id: 'ov-payment-70-acct',
        tab: 'overview',
        entityKind: 'PAYMENT_70',
        entityId: project.id,
        targetDomId: 'alert-target-payment70',
        reason: 'Đạt mốc thanh toán 70% — Chờ Kế toán hoàn tất hồ sơ thu CĐT',
        title: `Hoàn tất hồ sơ thanh toán 70% (${formatVND(payment70.payment70ValueVnd)})`,
        severity: 'danger',
      });
    }
    if (
      isProjectBonusSettled(project) &&
      project.bonusSettlement?.status !== 'PAID'
    ) {
      result.overview.push({
        id: `ov-bonus-payout-${project.id}`,
        tab: 'overview',
        entityKind: 'BONUS_PAYOUT',
        entityId: project.id,
        targetDomId: 'alert-target-bonus-payout',
        reason: 'Dự án đã hoàn thành — Chờ Kế toán quyết toán & chi thưởng',
        title: `Chi thưởng dự án ${project.code}`,
        severity: 'danger',
      });
    }
  } else if (role === 'PROJECT_DIRECTOR' && isAssignedProjectDirector) {
    if (!project.isQuestClosed) {
      for (const slot of project.questSlots ?? []) {
        if (
          slot.claimedUserIds.length < slot.requiredCount &&
          isQuestSlot24hExpired(slot, Date.now())
        ) {
          result.overview.push({
            id: `ov-quest-${slot.role}`,
            tab: 'overview',
            entityKind: 'QUEST_SLOT',
            entityId: slot.role,
            targetDomId: `alert-target-quest-${slot.role}`,
            reason: `Vị trí ${slot.role} quá hạn 24h chưa đủ nhân sự nhận việc`,
            title: `Gán nhân sự vị trí ${slot.role}`,
            severity: 'warning',
          });
        }
      }
    }
  }

  // =========================================================================
  // 2. TAB ĐẶT HÀNG (PO) & HỢP ĐỒNG (`purchaseOrders`)
  // =========================================================================
  const linkedContractorIds = new Set(
    activePos.map((p) => p.linkedContractorId).filter(Boolean) as string[]
  );

  const collectPurchasingPoActions = () => {
    // 2A. Đề xuất đã qua PM duyệt đang chờ Purchasing lập PO / HĐ / ĐNTT
    for (const prop of proposals) {
      if (prop.status !== 'PENDING_PURCHASING') continue;
      result.purchaseOrders.push({
        id: `pur-prop-${prop.id}`,
        tab: 'purchaseOrders',
        entityKind: 'FIELD_PROPOSAL',
        entityId: prop.id,
        targetDomId: `alert-target-field-proposal-${prop.id}`,
        reason: 'PM đã duyệt — Chờ Purchasing lập PO / HĐ / ĐNTT',
        title: `Lập PO cho ${prop.partnerName} (${formatVND(prop.amount)})`,
        severity: 'danger',
      });
    }

    // 2B. Nhà thầu phụ đã chỉ định nhưng chưa lập PO
    for (const ctr of contractors) {
      if (
        ctr.status === 'Đã hủy bỏ' ||
        !ctr.name.trim() ||
        linkedContractorIds.has(ctr.id)
      ) {
        continue;
      }
      result.purchaseOrders.push({
        id: `pur-ctr-${ctr.id}`,
        tab: 'purchaseOrders',
        entityKind: 'CONTRACTOR',
        entityId: ctr.id,
        targetDomId: `alert-target-unlinked-ctr-${ctr.id}`,
        reason: 'Nhà thầu phụ đã chỉ định — Chờ lập PO / Hợp đồng',
        title: `Lập PO cho nhà thầu ${ctr.name}`,
        severity: 'warning',
      });
    }

    // 2C. PO bị gắn cờ 🔍 Yêu cầu Purchasing kiểm tra, PO bản nháp (không tính PO đang chờ PM/GS bổ sung), hoặc HĐ nháp/bị trả về
    for (const po of activePos) {
      const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
      const fin = computePoFinancials(po);
      const revStatus = getEffectiveContractReviewStatus(po);

      if (po.needsPurchasingAudit) {
        result.purchaseOrders.push({
          id: `pur-audit-${po.id}`,
          tab: 'purchaseOrders',
          entityKind: 'PO',
          entityId: po.id,
          poId: po.id,
          targetDomId: `alert-target-po-${po.id}`,
          reason: '🔍 Yêu cầu Purchasing kiểm tra bất thường / trùng lặp',
          title: `Kiểm tra PO ${poDisplay} (${po.partnerName})`,
          severity: 'danger',
        });
        continue;
      }

      // Bỏ qua HOÀN TOÀN mọi cảnh báo quy trình duyệt PO / HĐ / ĐNTT nếu PO đã thanh toán 100% (remainingAmount <= 0) hoặc đã hủy
      if (settledOrCancelledPoIds.has(po.id)) {
        continue;
      }

      // Nếu PO đang chờ PM / Giám sát bổ sung thông tin thì việc đang nằm ở PM/GS, không tính cho Purchasing
      if (isPoNeedsSupplement(po)) {
        continue;
      }

      // CHỈ sinh cảnh báo khi bên trong thực sự có nút [⚡ Tạo PO] hoặc [✓ Chốt & Gửi duyệt PO] cho tài khoản hiện tại
      if (
        po.status === 'DRAFT' &&
        !po.directorApproval &&
        !isPoSubmittedForApproval(po) &&
        canSubmitDocumentForApproval(viewer, project, users)
      ) {
        const isPrStage = isPurchaseOrderInPrStage(po, allProjectDntts);
        result.purchaseOrders.push({
          id: `pur-draft-${po.id}`,
          tab: 'purchaseOrders',
          entityKind: 'PO',
          entityId: po.id,
          poId: po.id,
          targetDomId: `alert-target-po-${po.id}`,
          reason: isPrStage
            ? isPoSupplementedReadyForPo(po)
              ? 'Đã bổ sung thông tin — Chờ Purchasing bấm ⚡ Tạo PO'
              : 'Phiếu Yêu Cầu Đặt Hàng mới — Chờ Purchasing tiếp nhận & bấm ⚡ Tạo PO'
            : isPoSupplementedReadyForPo(po)
            ? 'Đã bổ sung hồ sơ — Chờ Purchasing chốt & gửi duyệt PO'
            : 'PO đã tạo — Chờ Purchasing kiểm tra Checklist & gửi duyệt PO',
          title: isPrStage
            ? `Tiếp nhận Phiếu Yêu Cầu (PR): ${po.partnerName}`
            : `Kiểm tra Checklist & gửi duyệt PO ${poDisplay} (${po.partnerName})`,
          severity: isPrStage ? 'danger' : 'warning',
        });
        continue;
      }

      if (doesPoRequirePendingContractAction(po, allProjectDntts)) {
        result.purchaseOrders.push({
          id: `pur-ctr-doc-${po.id}`,
          tab: 'purchaseOrders',
          entityKind: 'PO',
          entityId: po.id,
          poId: po.id,
          targetSubTab: 'CONTRACT',
          targetDomId: `alert-target-po-${po.id}`,
          reason:
            revStatus === 'RETURNED_TO_PURCHASING'
              ? 'Hợp đồng bị Kế toán trả về — Chờ Purchasing chỉnh sửa'
              : 'Hợp đồng chưa hoàn thiện gửi Kế toán',
          title: `Hoàn thiện hợp đồng PO ${poDisplay} (${po.partnerName})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${po.partnerName}" → Thẻ ② Hợp đồng → Nút [✓ Hoàn tất Hợp đồng & Gửi Kế toán]`,
          severity: revStatus === 'RETURNED_TO_PURCHASING' ? 'danger' : 'warning',
        });
      }

      // Phụ lục phát sinh (Tab ④) bản nháp chờ Purchasing chốt & gửi Giám đốc duyệt
      for (const addItem of po.inlineAddendums ?? []) {
        if (addItem.status === 'DRAFT') {
          result.purchaseOrders.push({
            id: `pur-inline-add-${addItem.id}`,
            tab: 'purchaseOrders',
            entityKind: 'PO',
            entityId: po.id,
            poId: po.id,
            targetSubTab: 'ADDENDUMS',
            targetDomId: `alert-target-po-${po.id}`,
            reason: `Phụ lục ${addItem.addendumPoNumber} bản nháp — Chờ Purchasing chốt & gửi duyệt`,
            title: `Gửi duyệt Phụ lục ${addItem.addendumPoNumber} (${po.partnerName})`,
            locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${po.partnerName}" → Thẻ ④ Phát sinh & Phụ lục`,
            severity: 'warning',
          });
        }
      }
    }

    // 2D. Phiếu ĐNTT bản nháp hoặc bị Kế toán trả về chờ Purchasing ký & gửi lại
    // CHỈ đếm khi PO cha chưa tất toán 100%, chưa hủy và đã được Giám đốc APPROVED (isPoUnlockedForDntt)!
    for (const r of dntts) {
      if (r.status === 'PAID' || settledOrCancelledPoIds.has(r.poId)) continue;
      const parentPo = activePos.find((p) => p.id === r.poId);
      if (!parentPo || !isPoUnlockedForDntt(parentPo)) continue;
      if (r.status === 'DRAFT' || (Boolean(r.returnedReason) && !r.accountantApproval)) {
        result.purchaseOrders.push({
          id: `pur-dntt-${r.id}`,
          tab: 'purchaseOrders',
          entityKind: 'DNTT',
          entityId: r.id,
          poId: r.poId,
          targetSubTab: 'DNTT',
          targetDomId: `alert-target-po-${r.poId}`,
          reason: r.returnedReason
            ? `ĐNTT (${r.installmentLabel}) bị trả về — Chờ chỉnh sửa & gửi lại`
            : `PO đã APPROVED — Chờ Purchasing ký & gửi Kế toán ĐNTT (${r.installmentLabel})`,
          title: `Lập & gửi ĐNTT ${r.partnerName} (${r.installmentLabel})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${r.partnerName}" → Thẻ ③ Phiếu ĐNTT → Nút [✓ Purchasing Ký & Gửi Kế toán]`,
          severity: r.returnedReason ? 'danger' : 'warning',
        });
      }
    }
  };

  if (role === 'SITE_SUPERVISOR') {
    for (const prop of proposals) {
      if (prop.createdById !== viewer.id) continue;
      const st = prop.status as string;
      if (st === 'PM_REVISION_REQUESTED' || st === 'RETURNED_TO_SUPERVISOR' || st === 'REJECTED') {
        result.purchaseOrders.push({
          id: `sup-prop-rev-${prop.id}`,
          tab: 'purchaseOrders',
          entityKind: 'FIELD_PROPOSAL',
          entityId: prop.id,
          targetDomId: `alert-target-field-proposal-${prop.id}`,
          reason:
            st === 'REJECTED'
              ? 'Đề xuất bị từ chối — Kiểm tra lý do'
              : 'PM trả về yêu cầu sửa lại đề xuất',
          title: `Sửa đề xuất ${prop.partnerName}`,
          severity: 'danger',
        });
      } else if (st === 'NEEDS_SUPPLEMENT') {
        const missingCount = (prop.missingFields ?? []).length;
        result.purchaseOrders.push({
          id: `sup-prop-supp-${prop.id}`,
          tab: 'purchaseOrders',
          entityKind: 'FIELD_PROPOSAL',
          entityId: prop.id,
          targetDomId: `alert-target-field-proposal-${prop.id}`,
          reason: `Purchasing yêu cầu BỔ SUNG (${missingCount || 1} mục)`,
          title: `Bổ sung hồ sơ ${prop.partnerName}`,
          severity: 'danger',
        });
      }
    }
    for (const po of activePos) {
      if (settledOrCancelledPoIds.has(po.id)) continue;
      if (po.partnerType === 'SUBCONTRACTOR') continue;
      if (!canPmOrSupervisorSupplementPo(viewer, po, isPoPaidLocked(po), project)) {
        continue;
      }
      const missingCount = getPoMissingFields(po).length;
      result.purchaseOrders.push({
        id: `sup-po-supp-${po.id}`,
        tab: 'purchaseOrders',
        entityKind: 'PO',
        entityId: po.id,
        poId: po.id,
        targetDomId: `alert-target-po-${po.id}`,
        reason: `Purchasing yêu cầu BỔ SUNG hồ sơ PO (${missingCount || 1} mục)`,
        title: `Bổ sung hồ sơ ${po.partnerName}`,
        severity: 'danger',
      });
    }
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'NEED_MORE_DOCS' && isOwnExpense(exp)) {
        result.purchaseOrders.push({
          id: `sup-exp-docs-${exp.id}`,
          tab: 'purchaseOrders',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Kế toán yêu cầu bổ sung chứng từ hoàn ứng',
          title: `Bổ sung chứng từ: ${exp.description}`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'PM') {
    if (isProjectLeadPm) {
      for (const prop of proposals) {
        if (
          prop.status === 'PENDING_PM_APPROVAL' ||
          prop.status === 'PENDING_PM_ADVANCE_APPROVAL'
        ) {
          result.purchaseOrders.push({
            id: `pm-prop-app-${prop.id}`,
            tab: 'purchaseOrders',
            entityKind: 'FIELD_PROPOSAL',
            entityId: prop.id,
            targetDomId: `alert-target-field-proposal-${prop.id}`,
            reason: prop.isPaidFromAdvance
              ? 'Đề xuất trừ tạm ứng từ Giám sát chờ PM duyệt kỹ thuật'
              : 'Đề xuất mới từ Giám sát chờ PM duyệt kỹ thuật',
            title: `Duyệt kỹ thuật: ${prop.partnerName} (${formatVND(prop.amount)})`,
            severity: 'danger',
          });
        }
      }
    }
    // Hồ sơ bị Purchasing yêu cầu BỔ SUNG thuộc trách nhiệm PM (do PM lập, không chồng chéo với đề xuất do Giám sát lập)
    for (const prop of proposals) {
      if (prop.status !== 'NEEDS_SUPPLEMENT') continue;
      const creatorIsSupervisor = Boolean(
        prop.createdById &&
          prop.createdById !== viewer.id &&
          users?.some(
            (u) => u.id === prop.createdById && u.role === 'SITE_SUPERVISOR'
          )
      );
      if (prop.createdById === viewer.id || (isProjectLeadPm && !creatorIsSupervisor)) {
        const missingCount = (prop.missingFields ?? []).length;
        result.purchaseOrders.push({
          id: `pm-prop-supp-${prop.id}`,
          tab: 'purchaseOrders',
          entityKind: 'FIELD_PROPOSAL',
          entityId: prop.id,
          targetDomId: `alert-target-field-proposal-${prop.id}`,
          reason: `Purchasing yêu cầu PM BỔ SUNG (${missingCount || 1} mục)`,
          title: `Bổ sung đề xuất ${prop.partnerName}`,
          severity: 'danger',
        });
      }
    }
    for (const po of activePos) {
      if (settledOrCancelledPoIds.has(po.id)) continue;
      if (!canPmOrSupervisorSupplementPo(viewer, po, isPoPaidLocked(po), project)) {
        continue;
      }
      const linkedProp = po.linkedFieldProposalId
        ? proposals.find((p) => p.id === po.linkedFieldProposalId)
        : undefined;
      const ownedBySupervisor = Boolean(
        linkedProp &&
          linkedProp.createdById &&
          linkedProp.createdById !== viewer.id &&
          users?.some(
            (u) => u.id === linkedProp.createdById && u.role === 'SITE_SUPERVISOR'
          )
      );
      if (ownedBySupervisor) continue;
      const missingCount = getPoMissingFields(po).length;
      result.purchaseOrders.push({
        id: `pm-po-supp-${po.id}`,
        tab: 'purchaseOrders',
        entityKind: 'PO',
        entityId: po.id,
        poId: po.id,
        targetDomId: `alert-target-po-${po.id}`,
        reason: `Purchasing yêu cầu PM BỔ SUNG hồ sơ PO (${missingCount || 1} mục)`,
        title: `Bổ sung hồ sơ ${po.partnerName}`,
        severity: 'danger',
      });
    }
  } else if (role === 'PURCHASING') {
    collectPurchasingPoActions();
  } else if (role === 'ACCOUNTANT') {
    // 1. Hợp đồng chờ Kế toán kiểm tra (bỏ qua PO đã thanh toán 100%, đã hủy, bỏ qua HĐ hoặc miễn HĐ < 5tr)
    for (const po of activePos) {
      if (settledOrCancelledPoIds.has(po.id) || po.skipContract) continue;
      const fin = computePoFinancials(po);
      if (
        needsFormalContract(fin.totalAmount, po.partnerType, po.skipContract) &&
        getEffectiveContractReviewStatus(po) === 'PENDING_ACCOUNTANT'
      ) {
        const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
        result.purchaseOrders.push({
          id: `acct-ctr-${po.id}`,
          tab: 'purchaseOrders',
          entityKind: 'PO',
          entityId: po.id,
          poId: po.id,
          targetSubTab: 'CONTRACT',
          targetDomId: `alert-target-po-${po.id}`,
          reason: 'Hợp đồng (>5 triệu) chờ Kế toán kiểm tra',
          title: `Kiểm tra HĐ của PO ${poDisplay} (${po.partnerName})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${po.partnerName}" → Thẻ ② Hợp đồng → Nút [Duyệt in Hợp đồng]`,
          severity: 'warning',
        });
      }
    }

    // 2. Phiếu ĐNTT chờ Kế toán ký duyệt HOẶC đã Giám đốc APPROVED chờ Kế toán chi tiền
    for (const r of dntts) {
      if (canAccountantConfirmDnttPaidNow(r, viewer, project)) {
        result.purchaseOrders.push({
          id: `acct-dntt-pay-${r.id}`,
          tab: 'purchaseOrders',
          entityKind: 'DNTT',
          entityId: r.id,
          poId: r.poId,
          targetSubTab: 'DNTT',
          targetDomId: `alert-target-po-${r.poId}`,
          reason: `Giám đốc đã APPROVED ĐNTT (${r.installmentLabel}) — Chờ Kế toán chi tiền`,
          title: `Chi tiền ĐNTT ${r.partnerName} (${formatVND(r.actualPaymentAmount || r.requestedAmount)})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${r.partnerName}" → Thẻ ③ Phiếu ĐNTT → Nút [✓ Xác nhận Đã Thanh Toán]`,
          severity: 'danger',
        });
      } else if (canAccountantSignDnttNow(r, viewer)) {
        result.purchaseOrders.push({
          id: `acct-dntt-sign-${r.id}`,
          tab: 'purchaseOrders',
          entityKind: 'DNTT',
          entityId: r.id,
          poId: r.poId,
          targetSubTab: 'DNTT',
          targetDomId: `alert-target-po-${r.poId}`,
          reason: `ĐNTT mới gửi (${r.installmentLabel}) — Chờ Kế toán ký duyệt`,
          title: `Ký duyệt ĐNTT ${r.partnerName} (${r.installmentLabel})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${r.partnerName}" → Thẻ ③ Phiếu ĐNTT → Nút [✓ Kế toán Ký duyệt ĐNTT]`,
          severity: 'danger',
        });
      }
    }

    // 3. Nếu Kế toán đang kiêm nhiệm lập PO (khi công ty chưa có Purchasing)
    if (acctDelegated) {
      collectPurchasingPoActions();
    }
  } else if (role === 'SUPER_ADMIN') {
    // GIÁM ĐỐC: TUYỆT ĐỐI CHỈ đếm các PO chưa tất toán 100% & đã gửi duyệt chờ Giám đốc ký APPROVED
    // và các ĐNTT chưa tất toán đã đủ chữ ký Purchasing + Kế toán chờ Giám đốc ký APPROVED!
    for (const po of activePos) {
      if (settledOrCancelledPoIds.has(po.id) || isLegacyFullyPaidRev0Po(po)) continue;
      if (canDirectorApprovePoNow(po, viewer)) {
        const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
        result.purchaseOrders.push({
          id: `dir-po-approve-${po.id}`,
          tab: 'purchaseOrders',
          entityKind: 'PO',
          entityId: po.id,
          poId: po.id,
          targetSubTab: 'PO',
          targetDomId: `alert-target-po-${po.id}`,
          reason:
            (po.revision ?? 0) > 0
              ? `PO điều chỉnh (${poDisplay}) chờ Giám đốc ký APPROVED`
              : 'PO đã gửi duyệt — Chờ Giám đốc ký APPROVED',
          title: `Phê duyệt PO ${poDisplay} (${po.partnerName})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${po.partnerName}" → Nút [✓ Giám đốc Duyệt PO (APPROVED)]`,
          severity: 'danger',
        });
      }

      // Phụ lục phát sinh (Tab ④) đã gửi duyệt chờ Giám đốc ký APPROVED
      for (const addItem of po.inlineAddendums ?? []) {
        if (addItem.status === 'PENDING_DIRECTOR') {
          result.purchaseOrders.push({
            id: `dir-inline-add-${addItem.id}`,
            tab: 'purchaseOrders',
            entityKind: 'PO',
            entityId: po.id,
            poId: po.id,
            targetSubTab: 'ADDENDUMS',
            targetDomId: `alert-target-po-${po.id}`,
            reason: `Phụ lục phát sinh ${addItem.addendumPoNumber} (${formatVND(addItem.totalAmount)}) chờ Giám đốc ký APPROVED`,
            title: `Duyệt Phụ lục ${addItem.addendumPoNumber} (${po.partnerName})`,
            locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${po.partnerName}" → Thẻ ④ Phát sinh & Phụ lục`,
            severity: 'danger',
          });
        }
      }
    }

    for (const r of dntts) {
      if (r.status === 'PAID' || settledOrCancelledPoIds.has(r.poId)) continue;
      if (canDirectorApproveDnttNow(r, viewer)) {
        result.purchaseOrders.push({
          id: `dir-dntt-approve-${r.id}`,
          tab: 'purchaseOrders',
          entityKind: 'DNTT',
          entityId: r.id,
          poId: r.poId,
          targetSubTab: 'DNTT',
          targetDomId: `alert-target-po-${r.poId}`,
          reason: `ĐNTT (${r.installmentLabel}) đủ chữ ký Pur + KT — Chờ Giám đốc ký APPROVED`,
          title: `Phê duyệt ĐNTT ${r.partnerName} (${formatVND(r.actualPaymentAmount || r.requestedAmount)})`,
          locationPath: `Tab Đặt hàng (PO) → Hồ sơ "${r.partnerName}" → Thẻ ③ Phiếu ĐNTT → Nút [✓ Giám đốc Duyệt ĐNTT (APPROVED)]`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'PROJECT_DIRECTOR' && isAssignedProjectDirector) {
    // GĐDA chỉ đếm các đề xuất chờ duyệt kỹ thuật nếu dự án chưa có Lead PM
    if (!project.leadPmId) {
      for (const prop of proposals) {
        if (
          prop.status === 'PENDING_PM_APPROVAL' ||
          prop.status === 'PENDING_PM_ADVANCE_APPROVAL'
        ) {
          result.purchaseOrders.push({
            id: `gdda-prop-app-${prop.id}`,
            tab: 'purchaseOrders',
            entityKind: 'FIELD_PROPOSAL',
            entityId: prop.id,
            targetDomId: `alert-target-field-proposal-${prop.id}`,
            reason: 'Đề xuất từ Giám sát chờ GĐDA duyệt kỹ thuật',
            title: `Duyệt kỹ thuật: ${prop.partnerName}`,
            severity: 'warning',
          });
        }
      }
    }
  }

  // =========================================================================
  // 3. TAB CHI PHÍ & CÔNG NỢ (KT-02) (`expenses`)
  // =========================================================================
  if (role === 'SITE_SUPERVISOR') {
    for (const adv of siteAdvances) {
      if (adv.createdById !== viewer.id) continue;
      const rec = computeAdvanceReconciliation(adv, project);
      if (adv.status === 'REJECTED_BY_PM') {
        result.expenses.push({
          id: `sup-adv-rej-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason: 'Đề xuất tạm ứng bị PM từ chối',
          title: `Xem lại tạm ứng ${adv.code}`,
          severity: 'danger',
        });
      } else if (adv.status === 'DISBURSED_OPEN') {
        result.expenses.push({
          id: `sup-adv-open-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason: 'Tạm ứng đã giải ngân — Cần nộp hóa đơn & gửi hoàn ứng',
          title: `Hoàn ứng ${adv.code} (${formatVND(rec.disbursedAmount)})`,
          severity: 'warning',
        });
      } else if (adv.status === 'SETTLEMENT_SUBMITTED' && rec.surplusAmount > 0) {
        result.expenses.push({
          id: `sup-adv-surplus-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason: `Dư tạm ứng ${formatVND(rec.surplusAmount)} — Cần hoàn trả công ty`,
          title: `Hoàn trả tiền dư ${adv.code}`,
          severity: 'danger',
        });
      }
    }
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'NEED_MORE_DOCS' && isOwnExpense(exp)) {
        result.expenses.push({
          id: `sup-exp-more-docs-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Kế toán yêu cầu bổ sung chứng từ hoàn ứng',
          title: `Bổ sung chứng từ: ${exp.description}`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'PM') {
    if (isProjectLeadPm) {
      for (const adv of siteAdvances) {
        const rec = computeAdvanceReconciliation(adv, project);
        if (adv.status === 'PENDING_PM_APPROVAL') {
          result.expenses.push({
            id: `pm-adv-app-${adv.id}`,
            tab: 'expenses',
            entityKind: 'SITE_ADVANCE',
            entityId: adv.id,
            targetDomId: `alert-target-site-advance-${adv.id}`,
            reason: 'Đề xuất tạm ứng công trường chờ PM duyệt',
            title: `Duyệt tạm ứng ${adv.code} (${formatVND(adv.requestedAmount)})`,
            severity: 'danger',
          });
        }
      }
    }
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'NEED_MORE_DOCS' && isOwnExpense(exp)) {
        result.expenses.push({
          id: `pm-exp-docs-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Kế toán yêu cầu bổ sung chứng từ hoàn ứng',
          title: `Bổ sung chứng từ: ${exp.description}`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'PURCHASING') {
    // Purchasing chỉ đếm các khoản tạm ứng / chứng từ cá nhân của chính mình (nếu có)
    for (const adv of siteAdvances) {
      if (adv.createdById !== viewer.id) continue;
      if (adv.status === 'DISBURSED_OPEN' || adv.status === 'REJECTED_BY_PM') {
        result.expenses.push({
          id: `pur-adv-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason:
            adv.status === 'REJECTED_BY_PM'
              ? 'Đề xuất tạm ứng bị PM từ chối'
              : 'Tạm ứng đã giải ngân — Chờ nộp hoàn ứng',
          title: `Xử lý tạm ứng ${adv.code}`,
          severity: adv.status === 'REJECTED_BY_PM' ? 'danger' : 'warning',
        });
      }
    }
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'NEED_MORE_DOCS' && isOwnExpense(exp)) {
        result.expenses.push({
          id: `pur-exp-docs-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Kế toán yêu cầu bổ sung chứng từ hoàn ứng',
          title: `Bổ sung chứng từ: ${exp.description}`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'ACCOUNTANT') {
    // 3A. Dòng KT-02 đã có ĐNTT được Giám đốc APPROVED chờ Kế toán chi tiền (bỏ qua PO đã thanh toán 100% hoặc đã hủy)
    for (const row of kt02) {
      const pipeline = resolveKt02PipelineState(row, project);
      if (pipeline.linkedPo && settledOrCancelledPoIds.has(pipeline.linkedPo.id)) {
        continue;
      }
      if (pipeline.stage === 'READY_FOR_ACCOUNTANT') {
        const pendingAmt = pipeline.pendingAccountantDntts.reduce(
          (s, pr) => s + (pr.actualPaymentAmount || pr.requestedAmount),
          0
        );
        result.expenses.push({
          id: `acct-kt02-${row.id}`,
          tab: 'expenses',
          entityKind: 'KT02',
          entityId: row.id,
          poId: pipeline.linkedPo?.id,
          targetDomId: `alert-target-kt02-${row.id}`,
          reason:
            pendingAmt > 0
              ? `ĐNTT đã APPROVED (${formatVND(pendingAmt)}) — Chờ Kế toán chi tiền`
              : 'Đã duyệt thanh toán — Chờ Kế toán chi tiền',
          title: `Chi tiền KT-02: ${row.vendorName}`,
          severity: 'danger',
        });
      }
    }

    // 3B. Hồ sơ Tạm ứng & Hoàn ứng công trường chờ Kế toán giải ngân / đối chiếu
    for (const adv of siteAdvances) {
      const rec = computeAdvanceReconciliation(adv, project);
      if (adv.status === 'APPROVED_WAITING_ACCOUNTANT') {
        result.expenses.push({
          id: `acct-adv-disb-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason: `Tạm ứng đã duyệt (${formatVND(adv.requestedAmount)}) — Chờ Kế toán giải ngân`,
          title: `Giải ngân tạm ứng ${adv.code}`,
          severity: 'danger',
        });
      } else if (adv.status === 'SETTLEMENT_SUBMITTED') {
        // Nếu chi vượt nhưng PM chưa duyệt chi bổ sung thì việc đang nằm ở PM, chưa tới Kế toán
        if (
          rec.overageAmount > 0 &&
          adv.reconciliationAction !== 'OVERAGE_PM_APPROVED'
        ) {
          continue;
        }
        result.expenses.push({
          id: `acct-adv-settle-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason:
            rec.surplusAmount > 0
              ? `Hoàn ứng dư ${formatVND(rec.surplusAmount)} — Chờ Kế toán đối chiếu & thu hồi`
              : rec.overageAmount > 0
              ? `Chi vượt đã duyệt (${formatVND(rec.overageAmount)}) — Chờ Kế toán chi bổ sung`
              : 'Hồ sơ hoàn ứng công trường chờ Kế toán đối chiếu chốt',
          title: `Đối chiếu hoàn ứng ${adv.code}`,
          severity: 'danger',
        });
      }
    }

    // 3C. Các khoản Chi phí ngoài / Hoàn ứng chờ Kế toán kiểm tra chứng từ hoặc giải ngân
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE') {
        result.expenses.push({
          id: `acct-exp-disb-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Đã duyệt xin chi (TH1) — Chờ Kế toán lập ĐNTT & giải ngân',
          title: `Giải ngân: ${exp.description}`,
          severity: 'danger',
        });
      } else if (exp.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD') {
        result.expenses.push({
          id: `acct-exp-rec-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Chờ Kế toán ghi nhận hạch toán (Không chi tiền lại)',
          title: `Ghi nhận hạch toán: ${exp.description}`,
          severity: 'warning',
        });
      } else if (exp.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK') {
        result.expenses.push({
          id: `acct-exp-doc-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Hồ sơ hoàn ứng (TH3) chờ Kế toán kiểm tra chứng từ',
          title: `Kiểm tra chứng từ: ${exp.description}`,
          severity: 'danger',
        });
      } else if (exp.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY') {
        result.expenses.push({
          id: `acct-exp-reimb-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Giám đốc đã duyệt ĐNTT hoàn ứng — Chờ Kế toán chuyển khoản',
          title: `Chi hoàn ứng: ${exp.description}`,
          severity: 'danger',
        });
      }
    }
  } else if (role === 'SUPER_ADMIN') {
    // GIÁM ĐỐC: CHỈ đếm các hồ sơ hoàn ứng / chi nội bộ / KT-02 đang chờ chính Giám đốc phê duyệt
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL') {
        result.expenses.push({
          id: `dir-exp-dntt-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'ĐNTT hoàn ứng chờ Giám đốc phê duyệt',
          title: `Duyệt ĐNTT hoàn ứng: ${exp.description}`,
          severity: 'danger',
        });
      } else if (exp.workflowStatus === 'PENDING_LEADER_APPROVAL') {
        result.expenses.push({
          id: `dir-exp-leader-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason:
            exp.flowType === 'COMPANY_PREPAID'
              ? 'Khoản Công ty đã chi trước chờ Giám đốc xác nhận'
              : 'Đề xuất chi nội bộ chờ Giám đốc phê duyệt',
          title: `Duyệt chi nội bộ: ${exp.description}`,
          severity: 'danger',
        });
      } else if (!exp.workflowStatus && exp.approvalStatus === 'Chờ duyệt') {
        result.expenses.push({
          id: `dir-exp-legacy-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Khoản chi nội bộ chờ Giám đốc phê duyệt',
          title: `Duyệt khoản chi: ${exp.description}`,
          severity: 'warning',
        });
      }
    }
    for (const adv of siteAdvances) {
      const rec = computeAdvanceReconciliation(adv, project);
      if (
        adv.status === 'SETTLEMENT_SUBMITTED' &&
        rec.overageAmount > 0 &&
        adv.reconciliationAction !== 'OVERAGE_PM_APPROVED'
      ) {
        result.expenses.push({
          id: `dir-adv-overage-${adv.id}`,
          tab: 'expenses',
          entityKind: 'SITE_ADVANCE',
          entityId: adv.id,
          targetDomId: `alert-target-site-advance-${adv.id}`,
          reason: `Chi vượt tạm ứng (${formatVND(rec.overageAmount)}) chờ Giám đốc bấm [Duyệt chi bổ sung]`,
          title: `Duyệt chi bổ sung hoàn ứng ${adv.code}`,
          severity: 'danger',
        });
      }
    }
    for (const row of kt02) {
      if (row.status === 'Chờ duyệt chi') {
        result.expenses.push({
          id: `dir-kt02-app-${row.id}`,
          tab: 'expenses',
          entityKind: 'KT02',
          entityId: row.id,
          poId: resolveKt02PipelineState(row, project).linkedPo?.id,
          targetDomId: `alert-target-kt02-${row.id}`,
          reason: 'Dòng chi KT-02 chờ Giám đốc duyệt chi',
          title: `Duyệt chi KT-02: ${row.vendorName}`,
          severity: 'warning',
        });
      }
    }
  } else if (role === 'PROJECT_DIRECTOR' && isAssignedProjectDirector) {
    for (const exp of activeExpenses) {
      if (exp.workflowStatus === 'PENDING_LEADER_APPROVAL') {
        result.expenses.push({
          id: `gdda-exp-leader-${exp.id}`,
          tab: 'expenses',
          entityKind: 'OTHER_EXPENSE',
          entityId: exp.id,
          targetDomId: `alert-target-legacy-expense-${exp.id}`,
          reason: 'Đề xuất chi nội bộ chờ GĐDA phê duyệt',
          title: `Duyệt chi nội bộ: ${exp.description}`,
          severity: 'warning',
        });
      }
    }
  }

  // =========================================================================
  // 4. TAB VẬT TƯ & MẪU (`materials`)
  // =========================================================================
  if (role === 'PURCHASING' || (role === 'PM' && isProjectLeadPm)) {
    const matAlerts = evaluateMaterialsTabAlerts(project, todayStr);
    for (const a of matAlerts) {
      result.materials.push({
        id: a.id,
        tab: 'materials',
        entityKind: a.subTab === 'samples' ? 'SAMPLE' : 'MATERIAL',
        entityId: a.id.replace(/^(mat|smp)-/, ''),
        targetDomId: a.targetDomId,
        reason: a.title,
        title: a.title,
        severity: a.severity,
      });
    }
  }

  // =========================================================================
  // 5. TAB TIẾN ĐỘ THI CÔNG (`schedule`)
  // Chỉ đếm cho Giám sát (đầu việc của mình bị chậm) & PM phụ trách dự án (đầu việc dự án mình phụ trách bị chậm)
  // =========================================================================
  if (role === 'SITE_SUPERVISOR' || (role === 'PM' && isProjectLeadPm)) {
    for (const task of project.scheduleTasks ?? []) {
      const evaluation = evaluateScheduleTaskProgress(task, todayStr);
      if (!evaluation.isDelayed) continue;
      if (
        role === 'SITE_SUPERVISOR' &&
        task.assigneeUserId &&
        task.assigneeUserId !== viewer.id
      ) {
        continue;
      }
      const isOverdue = evaluation.status === 'OVERDUE' || evaluation.isPastDue;
      const gap = evaluation.delayPercent;
      result.schedule.push({
        id: `sch-${task.id}`,
        tab: 'schedule',
        entityKind: 'SCHEDULE_TASK',
        entityId: task.id,
        targetDomId: `alert-target-gantt-${task.id}`,
        reason: isOverdue
          ? `Quá hạn hoàn thành (${task.plannedEnd}) — Thực tế ${evaluation.actualProgress}% (thiếu ${gap}%)`
          : `Chậm tiến độ ${gap}% (Thực tế ${evaluation.actualProgress}% / Kế hoạch ${evaluation.plannedProgressToday}%)`,
        title: `[${task.wbs}] ${task.name}`,
        severity: isOverdue || gap >= 15 ? 'danger' : 'warning',
      });
    }
  }

  // =========================================================================
  // 6. TAB NGHIỆM THU & BÀN GIAO (`handover`)
  // =========================================================================
  if (
    role === 'SITE_SUPERVISOR' ||
    (role === 'PM' && isProjectLeadPm) ||
    role === 'ACCOUNTANT'
  ) {
    const hoAlerts = evaluateHandoverTabAlerts(
      project,
      acceptanceRecords,
      todayStr,
      viewer
    );
    for (const a of hoAlerts) {
      // Kế toán chỉ quan tâm hạn quyết toán, Giám sát chỉ quan tâm biên bản sửa chữa
      if (role === 'ACCOUNTANT' && !a.id.startsWith('ho-settlement')) continue;
      if (role === 'SITE_SUPERVISOR' && !a.id.startsWith('ho-acc-')) continue;
      result.handover.push({
        id: a.id,
        tab: 'handover',
        entityKind: 'ACCEPTANCE',
        entityId: a.id.replace(/^ho-acc-/, ''),
        targetDomId: a.targetDomId,
        reason: a.title,
        title: a.title,
        severity: a.severity,
      });
    }
  }

  // =========================================================================
  // 7. TAB BẢO HÀNH (`warranty`)
  // =========================================================================
  if (
    role === 'SITE_SUPERVISOR' ||
    (role === 'PM' && isProjectLeadPm) ||
    role === 'ACCOUNTANT'
  ) {
    const warAlerts = evaluateWarrantyTabAlerts(project, todayStr, viewer);
    for (const a of warAlerts) {
      if (role === 'ACCOUNTANT' && a.id.startsWith('war-open-')) continue;
      if (role === 'SITE_SUPERVISOR' && !a.id.startsWith('war-open-')) continue;
      result.warranty.push({
        id: a.id,
        tab: 'warranty',
        entityKind: 'WARRANTY',
        entityId: a.id,
        targetDomId: a.targetDomId,
        reason: a.title,
        title: a.title,
        severity: a.severity,
      });
    }
  }

  // =========================================================================
  // 8. GIAO VIỆC XỬ LÝ BIỂU MẪU HỒ SƠ GĐ 2 & GĐ 3 + LỆNH KHỞI CÔNG 12H
  // =========================================================================
  for (const form of project.contractManagement?.stageForms ?? []) {
    if (form.assignedToUserId === viewer.id && !form.resubmittedAt) {
      const targetTab: WorkspaceTabKey = form.phase === 'STAGE_3' ? 'handover' : 'expenses';
      result[targetTab].push({
        id: `form-task-${form.id}`,
        tab: targetTab,
        entityKind: 'STAGE_FORM',
        entityId: form.id,
        targetDomId: `alert-target-stage-form-${form.id}`,
        assigneeUserId: viewer.id,
        assigneeUserIds: [viewer.id],
        reason: `${form.assignedByName || 'Kế toán'} giao xử lý biểu mẫu: ${form.assignmentNote || 'Cần kiểm tra & chỉnh sửa'}`,
        title: `Xử lý hồ sơ: ${form.title}`,
        locationPath:
          form.phase === 'STAGE_3'
            ? `03. Kết thúc → Quyết toán HĐ → Biểu mẫu "${form.title}"`
            : `02. Thực hiện → Hồ sơ Thanh toán CĐT → Biểu mẫu "${form.title}"`,
        severity: 'danger',
      });
    }
  }

  if (
    project.launchOrder?.expiresAt &&
    new Date(project.launchOrder.expiresAt).getTime() > Date.now() &&
    !project.launchOrder.acknowledgedBy?.[viewer.id]
  ) {
    const isRelevant =
      role === 'ACCOUNTANT' ||
      role === 'PURCHASING' ||
      project.directorId === viewer.id ||
      project.leadPmId === viewer.id ||
      (project.teamMemberIds ?? []).includes(viewer.id);
    if (isRelevant) {
      result.overview.push({
        id: `launch-order-ack-${project.id}`,
        tab: 'overview',
        entityKind: 'LAUNCH_ORDER',
        entityId: project.id,
        targetDomId: `alert-target-launch-order-${project.id}`,
        assigneeUserId: viewer.id,
        assigneeUserIds: [viewer.id],
        reason: `Giám đốc ${project.launchOrder.issuedByName} đã ban hành Lệnh Khởi Công (12h) — Vui lòng bấm [✓ Tôi đã nắm thông tin]`,
        title: `🚀 Lệnh Khởi Công dự án ${project.code}`,
        locationPath: `Đầu trang dự án → Banner Lệnh Khởi Công 12h → Nút [✓ Tôi đã nắm thông tin]`,
        severity: 'danger',
      });
    }
  }

  // Gắn định danh cá nhân `assigneeUserId`, `assigneeUserIds`, `targetSubTab` và `locationPath`
  // cho 100% đầu việc để đảm bảo lọc đúng cá nhân và dẫn 1 click tới đúng vị trí xử lý.
  const tabLabelMap: Record<WorkspaceTabKey, string> = {
    overview: 'Tab Tổng quan',
    purchaseOrders: 'Tab Đặt hàng (PO)',
    expenses: 'Tab Chi phí (KT-02)',
    materials: 'Tab Vật tư & Mẫu',
    schedule: 'Tab Tiến độ thi công',
    handover: 'Tab Nghiệm thu & Bàn giao',
    warranty: 'Tab Bảo hành',
  };

  const enrichActionItem = (item: RoleActionAlertItem): RoleActionAlertItem => {
    const assigneeId = item.assigneeUserId || viewer.id;
    const assigneeIds =
      item.assigneeUserIds && item.assigneeUserIds.length > 0
        ? item.assigneeUserIds
        : [assigneeId];

    let targetSubTab = item.targetSubTab;
    if (!targetSubTab && item.tab === 'purchaseOrders') {
      if (item.entityKind === 'DNTT') {
        targetSubTab = 'DNTT';
      } else if (
        item.id.includes('-ctr-doc-') ||
        item.id.startsWith('acct-ctr-')
      ) {
        targetSubTab = 'CONTRACT';
      } else if (item.entityKind === 'PO') {
        targetSubTab = 'PO';
      }
    }

    let locationPath = item.locationPath;
    if (!locationPath) {
      const tabLabel = tabLabelMap[item.tab];
      if (item.entityKind === 'FIELD_PROPOSAL') {
        const prop = proposals.find((p) => p.id === item.entityId);
        const name = prop?.partnerName || item.title;
        if (role === 'PM' || role === 'PROJECT_DIRECTOR') {
          locationPath = `${tabLabel} → Đề xuất "${name}" → Nút [Duyệt đề xuất]`;
        } else if (role === 'PURCHASING' || acctDelegated) {
          locationPath = `${tabLabel} → Đề xuất "${name}" → Nút [Lập PO & ĐNTT]`;
        } else {
          locationPath = `${tabLabel} → Đề xuất "${name}" → Chỉnh sửa / Bổ sung hồ sơ`;
        }
      } else if (item.entityKind === 'CONTRACTOR') {
        const ctr = contractors.find((c) => c.id === item.entityId);
        locationPath = `${tabLabel} → Nhà thầu "${ctr?.name || item.title}" → Nút [Lập PO ngay]`;
      } else if (item.entityKind === 'PO') {
        const po = activePos.find((p) => p.id === item.entityId);
        const name = po?.partnerName || item.title;
        if (item.id.startsWith('pur-audit-')) {
          locationPath = `${tabLabel} → Hồ sơ "${name}" → Kiểm tra bất thường / trùng lặp PO`;
        } else if (item.id.startsWith('pur-draft-')) {
          locationPath = `${tabLabel} → Hồ sơ "${name}" → Nút [✓ Chốt & Gửi duyệt PO]`;
        } else if (targetSubTab === 'CONTRACT') {
          locationPath = `${tabLabel} → Hồ sơ "${name}" → Thẻ ② Hợp đồng`;
        } else if (item.id.includes('-supp-')) {
          locationPath = `${tabLabel} → Hồ sơ "${name}" → Nút [Gửi bổ sung cho Purchasing]`;
        } else {
          locationPath = `${tabLabel} → Hồ sơ "${name}"`;
        }
      } else if (item.entityKind === 'SITE_ADVANCE') {
        const adv = siteAdvances.find((a) => a.id === item.entityId);
        const holder = adv?.holderName || adv?.createdByName || adv?.description || item.title;
        locationPath = `${tabLabel} → Hồ sơ tạm ứng / hoàn ứng "${holder}"`;
      } else if (item.entityKind === 'OTHER_EXPENSE') {
        const exp = activeExpenses.find((e) => e.id === item.entityId);
        locationPath = `${tabLabel} → Khoản chi "${exp?.description || item.title}"`;
      } else if (item.entityKind === 'KT02') {
        const row = kt02.find((k) => k.id === item.entityId);
        locationPath = `${tabLabel} → Dòng công nợ "${row?.vendorName || item.title}"`;
      } else if (item.entityKind === 'SCHEDULE_TASK') {
        locationPath = `${tabLabel} → Đầu việc "${item.title}"`;
      } else if (item.entityKind === 'BONUS_PAYOUT') {
        locationPath = `${tabLabel} → Bảng quyết toán & chi thưởng dự án ${project.code}`;
      } else if (item.entityKind === 'PAYMENT_70') {
        locationPath = `${tabLabel} → Khối Hồ sơ Thanh toán 70%`;
      } else {
        locationPath = `${tabLabel} → ${item.title}`;
      }
    }

    return {
      ...item,
      assigneeUserId: assigneeId,
      assigneeUserIds: assigneeIds,
      targetSubTab,
      locationPath,
    };
  };

  (Object.keys(result) as WorkspaceTabKey[]).forEach((k) => {
    result[k] = result[k]
      .map(enrichActionItem)
      .filter((it) => !it.assigneeUserIds || it.assigneeUserIds.includes(viewer.id));
  });

  return result;
}

/**
 * Trả về danh sách phẳng toàn bộ việc cần xử lý của ĐÚNG cá nhân `viewer.id` trên 1 dự án
 * (sắp xếp mức ưu tiên `danger` trước `warning`), dùng chung cho Thẻ dự án (`ProjectListView`)
 * và Hộp thoại cảnh báo đầu trang dự án (`ProjectDetailWorkspace`).
 */
export function getFlatRoleActionItemsForProject(
  project: Project,
  viewer: UserAccount,
  acceptanceRecords: AcceptanceRecord[] = [],
  todayStr = getLocalDateStr(),
  users?: UserAccount[]
): RoleActionAlertItem[] {
  const map = evaluateRoleScopedTabActionItems(
    project,
    viewer,
    acceptanceRecords,
    todayStr,
    users
  );
  const orderedTabs: WorkspaceTabKey[] = [
    'purchaseOrders',
    'expenses',
    'overview',
    'schedule',
    'materials',
    'handover',
    'warranty',
  ];
  const all: RoleActionAlertItem[] = [];
  for (const t of orderedTabs) {
    all.push(...map[t]);
  }
  return all.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'danger' ? -1 : 1;
    return 0;
  });
}

/**
 * Chuyển 1 `RoleActionAlertItem` thành `NotificationDeepLinkRequest` để bấm 1 click
 * `👉 Đi tới vị trí xử lý ngay` sẽ mở đúng dự án, chuyển đúng Tab, cuộn mượt tới dòng
 * và mở sẵn Popup/Thẻ cần thao tác.
 */
export function buildDeepLinkFromRoleAction(
  projectId: string,
  item: RoleActionAlertItem
): NotificationDeepLinkRequest {
  const nonce = Date.now() + Math.floor(Math.random() * 1000);
  if (item.entityKind === 'PO' || item.entityKind === 'DNTT') {
    return {
      nonce,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: item.entityId,
      targetSubTab:
        item.targetSubTab ?? (item.entityKind === 'DNTT' ? 'DNTT' : 'PO'),
      actionKind: 'OPEN_PO_WORKSPACE',
    };
  }
  if (item.entityKind === 'FIELD_PROPOSAL') {
    return {
      nonce,
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: item.entityId,
      targetSubTab: 'PO',
      actionKind: 'OPEN_FIELD_PROPOSAL',
    };
  }
  if (item.entityKind === 'OTHER_EXPENSE') {
    return {
      nonce,
      projectId,
      targetTab: item.tab,
      targetEntityId: item.entityId,
      actionKind:
        item.tab === 'purchaseOrders'
          ? 'OPEN_OTHER_EXPENSE'
          : 'HIGHLIGHT_EXPENSE',
    };
  }
  if (item.entityKind === 'KT02' || item.entityKind === 'SITE_ADVANCE') {
    return {
      nonce,
      projectId,
      targetTab: 'expenses',
      targetEntityId: item.entityId,
      actionKind: 'HIGHLIGHT_EXPENSE',
    };
  }
  if (item.entityKind === 'MATERIAL' || item.entityKind === 'SAMPLE') {
    return {
      nonce,
      projectId,
      targetTab: 'materials',
      targetEntityId: item.entityId,
      actionKind: 'HIGHLIGHT_MATERIAL',
    };
  }
  if (item.entityKind === 'ACCEPTANCE') {
    return {
      nonce,
      projectId,
      targetTab: 'handover',
      targetEntityId: item.entityId,
      actionKind: 'OPEN_ACCEPTANCE',
    };
  }
  if (item.entityKind === 'WARRANTY') {
    return {
      nonce,
      projectId,
      targetTab: 'warranty',
      targetEntityId: item.entityId,
      actionKind: 'OPEN_WARRANTY',
    };
  }
  return {
    nonce,
    projectId,
    targetTab: item.tab,
    targetEntityId: item.targetDomId || item.entityId,
    actionKind: 'TAB_ONLY',
  };
}

/**
 * Tính số lượng đầu việc đang chờ xử lý của CHÍNH VAI TRÒ đang đăng nhập trên từng tab của dự án
 * để hiển thị huy hiệu hình tròn màu đỏ trên thanh điều hướng tab.
 * Dùng CHUNG 1 nguồn dữ liệu duy nhất với danh sách tô sáng & nút lọc `🔴 Việc của tôi cần xử lý (N)`.
 */
export function evaluateWorkspaceTabPendingCounts(
  project: Project,
  viewer: UserAccount,
  acceptanceRecords: AcceptanceRecord[] = [],
  todayStr = getLocalDateStr(),
  users?: UserAccount[]
): WorkspaceTabPendingCounts {
  const actionMap = evaluateRoleScopedTabActionItems(
    project,
    viewer,
    acceptanceRecords,
    todayStr,
    users
  );
  return {
    overview: actionMap.overview.length,
    purchaseOrders: actionMap.purchaseOrders.length,
    expenses: actionMap.expenses.length,
    materials: actionMap.materials.length,
    schedule: actionMap.schedule.length,
    handover: actionMap.handover.length,
    warranty: actionMap.warranty.length,
  };
}

export interface GlobalSidebarAndTabBadges {
  pendingProjectsBadge: number;
  activeProjectsBadge: number;
  completedProjectsBadge: number;
  totalProjectsBadge: number;
  bonusFundsBadge: number;
}

export interface PendingQuestPersonalTask {
  id: string;
  kind: 'DIRECTOR_CLAIM' | 'QUEST_SLOT';
  title: string;
  reason: string;
  role?: Project['questSlots'][number]['role'];
}

/**
 * Danh sách các đầu việc nhận nhiệm vụ cá nhân trên 1 dự án đang hiển thị tại Tab "Chờ nhận"
 * (GĐDA chờ nhận dự án / nhân sự có vị trí trống phù hợp để bấm nhận nhiệm vụ).
 */
export function getPendingQuestPersonalTasks(
  project: Project,
  viewer: UserAccount
): PendingQuestPersonalTask[] {
  const tasks: PendingQuestPersonalTask[] = [];
  if (
    project.stage === 'WAITING_DIRECTOR_CLAIM' &&
    viewer.role === 'PROJECT_DIRECTOR' &&
    !(project.rejectedDirectorIds ?? []).includes(viewer.id)
  ) {
    tasks.push({
      id: `quest-dir-claim-${project.id}`,
      kind: 'DIRECTOR_CLAIM',
      title: `Nhận phụ trách GĐDA dự án ${project.code}`,
      reason: 'Đang chờ Giám đốc dự án (GĐDA) xác nhận nhận dự án',
    });
  }
  const openSlots = getOpenQuestSlotsForUser(project, viewer);
  for (const slot of openSlots) {
    tasks.push({
      id: `quest-slot-${project.id}-${slot.role}`,
      kind: 'QUEST_SLOT',
      title: `Nhận nhiệm vụ vị trí trống (${slot.claimedUserIds.length}/${slot.requiredCount})`,
      reason: `Vị trí phù hợp vai trò của bạn đang mở nhận việc`,
      role: slot.role,
    });
  }
  return tasks;
}

/**
 * Đếm số việc nhận nhiệm vụ cá nhân trên 1 dự án đang hiển thị tại Tab "Chờ nhận"
 * (GĐDA chờ nhận dự án / nhân sự có vị trí trống phù hợp để bấm nhận nhiệm vụ).
 */
export function countPendingQuestPersonalTasks(
  project: Project,
  viewer: UserAccount
): number {
  return getPendingQuestPersonalTasks(project, viewer).length;
}

/**
 * Tính tổng hợp số tròn đỏ (Personal Action Alert Badges) đồng bộ 4 tầng:
 * Tầng 1 (Sidebar: `Quản lý Dự án`, `Quỹ thưởng`)
 * -> Tầng 2 (3 Tab danh sách: `Chờ nhận`, `Đang thực hiện`, `Đã hoàn thành`)
 * -> Tầng 3 (Thẻ dự án) -> Tầng 4 (Tab bên trong dự án).
 * CHỈ tính các đầu việc đích danh của tài khoản đang đăng nhập (`assigneeUserId === viewer.id`).
 */
export function evaluateGlobalSidebarAndTabBadges(
  projects: Project[],
  viewer: UserAccount,
  acceptanceRecords: AcceptanceRecord[] = [],
  users?: UserAccount[],
  todayStr = getLocalDateStr()
): GlobalSidebarAndTabBadges {
  const visibleProjects = projects.filter((p) => canViewProject(p, viewer));
  const flatCountByProjectId = new Map<string, number>();

  for (const p of visibleProjects) {
    const projectAcceptances = acceptanceRecords.filter((r) => r.projectId === p.id);
    const items = getFlatRoleActionItemsForProject(
      p,
      viewer,
      projectAcceptances,
      todayStr,
      users
    );
    flatCountByProjectId.set(p.id, items.length);
  }

  let pendingProjectsBadge = 0;
  let activeProjectsBadge = 0;
  let completedProjectsBadge = 0;
  const countedProjectIdsForTotal = new Set<string>();
  let totalProjectsBadge = 0;

  for (const p of visibleProjects) {
    const flatCount = flatCountByProjectId.get(p.id) ?? 0;
    const inPendingTab = shouldShowProjectInQuestTab(p, viewer);
    const inActiveTab = shouldShowProjectInActiveTab(p, viewer);
    const inCompletedTab = getProjectTabStatus(p) === 'COMPLETED';
    const questTaskCount = inPendingTab
      ? countPendingQuestPersonalTasks(p, viewer)
      : 0;

    if (inPendingTab) {
      pendingProjectsBadge += flatCount + questTaskCount;
    }
    if (inActiveTab) {
      activeProjectsBadge += flatCount;
    }
    if (inCompletedTab) {
      completedProjectsBadge += flatCount;
    }

    if (
      (inPendingTab || inActiveTab || inCompletedTab) &&
      !countedProjectIdsForTotal.has(p.id)
    ) {
      countedProjectIdsForTotal.add(p.id);
      totalProjectsBadge += flatCount + questTaskCount;
    }
  }

  // Quỹ thưởng: chỉ đếm số dự án đã hoàn thành có Bảng Quyết Toán Chi Thưởng chưa chi
  // thuộc trách nhiệm xử lý của Kế toán (giải ngân) hoặc Giám đốc (phê duyệt / rà soát)
  const bonusFundsBadge =
    viewer.role === 'ACCOUNTANT' || viewer.role === 'SUPER_ADMIN'
      ? visibleProjects.filter(
          (p) => isProjectBonusSettled(p) && p.bonusSettlement?.status !== 'PAID'
        ).length
      : 0;

  return {
    pendingProjectsBadge,
    activeProjectsBadge,
    completedProjectsBadge,
    totalProjectsBadge,
    bonusFundsBadge,
  };
}



