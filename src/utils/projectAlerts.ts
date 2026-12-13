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
  isAccountantPoDelegated,
  isQuestSlot24hExpired,
  isRestrictedExpensesTabViewer,
} from './permissions';
import { calculateClientPaymentSchedule } from './clientPayments';
import { evaluateProjectWarranty } from './warranty';
import { computeAdvanceReconciliation } from './siteSupervisorWorkflow';

import {
  computePoFinancials,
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
} from './poProposalWorkflow';
import { resolveKt02PipelineState } from './kt02';
import {
  canAccountantSignDnttNow,
  canDirectorApproveDnttNow,
  canDirectorApprovePoNow,
} from './documentApprovals';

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

  const pos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
  const cancelledPoIds = new Set(
    (project.purchaseOrders ?? [])
      .filter((p) => p.status === 'CANCELLED')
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
    if (cancelledPoIds.has(pr.poId)) continue;
    if (pr.postCompletionEditedFields.length > 0 && pr.status !== 'PAID') {
      alerts.push({
        id: `dntt-edited-${pr.id}`,
        severity: 'warning',
        title: `ĐNTT ${pr.requestNumber} (${pr.installmentLabel}) đã sửa sau Hoàn thành (${pr.postCompletionEditedFields.length} mục)`,
        detail: `${pr.partnerName} · PO ${pr.poNumberDisplay} · Số tiền: ${formatVND(pr.actualPaymentAmount)}.`,
        targetDomId: `alert-target-dntt-${pr.id}`,
      });
    } else if (
      pr.status !== 'PAID' &&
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
      pr.status !== 'PAID' &&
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
    } else if (pr.status !== 'PAID' && pr.status !== 'DRAFT' && !pr.accountantApproval) {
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

export type WorkspaceTabPendingCounts = Record<WorkspaceTabKey, number>;

/**
 * Tính số lượng đầu việc đang chờ xử lý của CHÍNH VAI TRÒ đang đăng nhập trên từng tab của dự án
 * để hiển thị huy hiệu hình tròn màu đỏ trên thanh điều hướng tab.
 */
export function evaluateWorkspaceTabPendingCounts(
  project: Project,
  viewer: UserAccount,
  acceptanceRecords: AcceptanceRecord[] = [],
  todayStr = getLocalDateStr(),
  users?: UserAccount[]
): WorkspaceTabPendingCounts {
  const role = viewer.role;
  const pos = project.purchaseOrders ?? [];
  const dntts = project.paymentRequests ?? [];
  const proposals = project.fieldPoProposals ?? [];
  const contractors = project.contractors ?? [];
  const kt02 = (project.kt02Entries ?? []).filter(
    (r) => r.recordState !== 'DELETED' && r.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );
  const siteAdvances = project.siteAdvances ?? [];

  // 1. Tab Tổng quan
  let overviewCount = 0;
  const overviewAlerts = evaluateOverviewTabAlerts(project, Date.now(), todayStr, viewer);
  if (role === 'SUPER_ADMIN' || role === 'PROJECT_DIRECTOR') {
    overviewCount = overviewAlerts.length;
  } else if (role === 'PM') {
    overviewCount = overviewAlerts.filter(
      (a) =>
        a.id.startsWith('ov-quest-') ||
        a.id.startsWith('ov-advance-') ||
        a.id === 'ov-payment-70' ||
        a.id === 'ov-settlement-ready' ||
        a.id.startsWith('ov-pay-')
    ).length;
  } else if (role === 'ACCOUNTANT') {
    overviewCount = overviewAlerts.filter(
      (a) =>
        a.id === 'ov-payment-70' ||
        a.id === 'ov-settlement-ready' ||
        a.id.startsWith('ov-cp-') ||
        a.id.startsWith('ov-warranty') ||
        a.id.startsWith('ov-advance-')
    ).length;
  } else {
    overviewCount = project.isQuestClosed
      ? 0
      : (project.questSlots ?? []).filter(
          (s) => s.role === role && s.claimedUserIds.length < s.requiredCount
        ).length;
  }

  // 2. Tab Đặt hàng (PO) & Hợp đồng
  let poTabCount = 0;
  const linkedContractorIds = new Set(
    pos.map((p) => p.linkedContractorId).filter(Boolean) as string[]
  );
  const unlinkedContractorsCount = contractors.filter(
    (c) => !linkedContractorIds.has(c.id) && c.status !== 'Đã hủy bỏ'
  ).length;
  const pendingProposals = proposals.filter((p) => p.status === 'PENDING_PURCHASING');
  const pendingPmApprovalProposals = proposals.filter(
    (p) =>
      p.status === 'PENDING_PM_APPROVAL' ||
      p.status === 'PENDING_PM_ADVANCE_APPROVAL'
  );
  const pendingPmAdvanceProposals = pendingPmApprovalProposals.filter(
    (p) => p.isPaidFromAdvance === true
  );
  const needsSupplementProposals = proposals.filter(
    (p) => p.status === 'NEEDS_SUPPLEMENT'
  );

  const isPoPaidLocked = (po: (typeof pos)[number]): boolean =>
    (po.installments ?? []).some((i) => i.isPaid) ||
    dntts.some((r) => r.poId === po.id && r.status === 'PAID');

  if (role === 'PURCHASING') {
    const draftPosOrReturnedContracts = pos.filter((po) => {
      if (po.status === 'CANCELLED') return false;
      if (po.needsPurchasingAudit) return true;
      const fin = computePoFinancials(po);
      const revStatus = getEffectiveContractReviewStatus(po);
      if (po.status === 'DRAFT') return true;
      if (revStatus === 'RETURNED_TO_PURCHASING') return true;
      if (needsFormalContract(fin.totalAmount, po.partnerType) && revStatus === 'DRAFT') return true;
      return false;
    }).length;
    const draftDntts = dntts.filter((r) => r.status === 'DRAFT').length;
    // Purchasing chỉ đếm các đề xuất ĐÃ được PM phê duyệt (PENDING_PURCHASING) + PO cần kiểm tra bất thường
    poTabCount =
      unlinkedContractorsCount +
      pendingProposals.length +
      draftPosOrReturnedContracts +
      draftDntts;
  } else if (role === 'ACCOUNTANT') {
    const contractsWaitingAcct = pos.filter((po) => {
      if (po.status === 'CANCELLED') return false;
      const fin = computePoFinancials(po);
      return (
        needsFormalContract(fin.totalAmount, po.partnerType) &&
        getEffectiveContractReviewStatus(po) === 'PENDING_ACCOUNTANT'
      );
    }).length;
    const dnttsWaitingAcct = dntts.filter(
      (r) =>
        canAccountantSignDnttNow(r, viewer) ||
        (r.status !== 'PAID' &&
          r.status !== 'DRAFT' &&
          Boolean(r.accountantApproval) &&
          Boolean(r.directorApproval))
    ).length;
    const acctDelegated = isAccountantPoDelegated(project, users);
    if (acctDelegated) {
      const draftPosOrReturnedContracts = pos.filter((po) => {
        if (po.status === 'CANCELLED') return false;
        if (po.needsPurchasingAudit) return true;
        const fin = computePoFinancials(po);
        const revStatus = getEffectiveContractReviewStatus(po);
        if (po.status === 'DRAFT') return true;
        if (revStatus === 'RETURNED_TO_PURCHASING') return true;
        if (needsFormalContract(fin.totalAmount, po.partnerType) && revStatus === 'DRAFT') {
          return true;
        }
        return false;
      }).length;
      const draftDntts = dntts.filter((r) => r.status === 'DRAFT').length;
      // Kế toán kiêm nhiệm chỉ đếm đề xuất ĐÃ được PM phê duyệt (PENDING_PURCHASING) + PO cần kiểm tra bất thường
      poTabCount =
        contractsWaitingAcct +
        dnttsWaitingAcct +
        unlinkedContractorsCount +
        pendingProposals.length +
        draftPosOrReturnedContracts +
        draftDntts;
    } else {
      poTabCount = contractsWaitingAcct + dnttsWaitingAcct;
    }
  } else if (role === 'SITE_SUPERVISOR') {
    // Giám sát bật huy hiệu đỏ khi có đề xuất bị PM yêu cầu sửa, Purchasing yêu cầu BỔ SUNG hoặc bị từ chối
    const ownReturnedProposals = proposals.filter(
      (p) =>
        p.createdById === viewer.id &&
        (p.status === 'PM_REVISION_REQUESTED' ||
          p.status === 'NEEDS_SUPPLEMENT' ||
          p.status === 'REJECTED')
    ).length;
    const ownNeedDocs = activeExpenses.filter(
      (e) =>
        e.workflowStatus === 'NEED_MORE_DOCS' &&
        (e.enteredBy === viewer.name || e.recipientName === viewer.name)
    ).length;
    // Chỉ đếm yêu cầu bổ sung của Nhân công/Tổ thợ & Vật tư ngoài do chính Giám sát đề xuất; TUYỆT ĐỐI ẩn Nhà thầu phụ
    const ownNeedsSupplementPos = pos.filter(
      (po) =>
        po.partnerType !== 'SUBCONTRACTOR' &&
        canPmOrSupervisorSupplementPo(viewer, po, isPoPaidLocked(po), project)
    ).length;
    poTabCount = ownReturnedProposals + ownNeedDocs + ownNeedsSupplementPos;
  } else {
    // SUPER_ADMIN / PROJECT_DIRECTOR / PM / createdById / QS / ADMIN
    const isProjectLeadPm =
      role === 'PM' && (!project.leadPmId || project.leadPmId === viewer.id);
    const isDirector = role === 'SUPER_ADMIN' || role === 'PROJECT_DIRECTOR';
    const contractsNeedingAttention = pos.filter((po) => {
      const fin = computePoFinancials(po);
      const revStatus = getEffectiveContractReviewStatus(po);
      return (
        needsFormalContract(fin.totalAmount, po.partnerType) &&
        (revStatus === 'PENDING_ACCOUNTANT' || revStatus === 'RETURNED_TO_PURCHASING')
      );
    }).length;
    const posWaitingDirector =
      role === 'SUPER_ADMIN'
        ? pos.filter((po) => canDirectorApprovePoNow(po, viewer)).length
        : 0;
    const pendingDntts =
      role === 'SUPER_ADMIN'
        ? dntts.filter((r) => canDirectorApproveDnttNow(r, viewer)).length
        : dntts.filter(
            (r) =>
              r.status !== 'PAID' &&
              r.status !== 'DRAFT' &&
              (!r.directorApproval || r.status === 'APPROVED_WAITING_PAYMENT')
          ).length;
    const pendingOtherForLeader = isDirector
      ? activeExpenses.filter(
          (e) =>
            e.workflowStatus === 'PENDING_LEADER_APPROVAL' ||
            e.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL'
        ).length
      : 0;
    const needsSupplementForViewer = pos.filter((po) =>
      canPmOrSupervisorSupplementPo(viewer, po, isPoPaidLocked(po), project)
    ).length;
    const pmPendingCount =
      isProjectLeadPm || isDirector ? pendingPmApprovalProposals.length : 0;
    const pmSupplementProposalCount =
      isProjectLeadPm || isDirector ? needsSupplementProposals.length : 0;
    const purchasingQueueForDirector = isDirector ? pendingProposals.length : 0;
    poTabCount =
      pmPendingCount +
      pmSupplementProposalCount +
      purchasingQueueForDirector +
      contractsNeedingAttention +
      posWaitingDirector +
      pendingDntts +
      pendingOtherForLeader +
      needsSupplementForViewer;
  }

  // 3. Tab Chi phí & Công nợ (KT-02)
  let expensesCount = 0;
  if (role === 'PURCHASING' && project.createdById !== viewer.id) {
    expensesCount = siteAdvances.filter(
      (a) =>
        a.createdById === viewer.id &&
        (a.status === 'DISBURSED_OPEN' || a.status === 'REJECTED_BY_PM')
    ).length;
  } else if (role === 'PURCHASING') {
    expensesCount = kt02.filter((row) => {
      const st = resolveKt02PipelineState(row, project).stage;
      return st === 'WAITING_PURCHASING_PO' || st === 'PO_READY_WAITING_DNTT';
    }).length;
  } else if (role === 'ACCOUNTANT') {
    const kt02Ready = kt02.filter(
      (row) => resolveKt02PipelineState(row, project).stage === 'READY_FOR_ACCOUNTANT'
    ).length;
    const otherWaitingAcct = activeExpenses.filter(
      (e) =>
        e.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
        e.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
        e.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK' ||
        e.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY'
    ).length;
    const advWaitingAcct = siteAdvances.filter(
      (a) =>
        a.status === 'APPROVED_WAITING_ACCOUNTANT' ||
        a.status === 'SETTLEMENT_SUBMITTED'
    ).length;
    expensesCount = kt02Ready + otherWaitingAcct + advWaitingAcct;
  } else if (role === 'SITE_SUPERVISOR') {
    const ownNeedDocs = activeExpenses.filter(
      (e) =>
        e.workflowStatus === 'NEED_MORE_DOCS' &&
        (e.enteredBy === viewer.name || e.recipientName === viewer.name)
    ).length;
    const ownOpenAdv = siteAdvances.filter(
      (a) =>
        (a.createdById === viewer.id || a.isAutoSyncedFromExpense) &&
        (a.status === 'DISBURSED_OPEN' || a.status === 'REJECTED_BY_PM')
    ).length;
    expensesCount = ownNeedDocs + ownOpenAdv;
  } else if (role === 'PM') {
    const advForPm = siteAdvances.filter((a) => a.status === 'PENDING_PM_APPROVAL').length;
    const kt02EditWarn = kt02.filter((r) => r.hasEditWarning).length;
    const needDocs = activeExpenses.filter((e) => e.workflowStatus === 'NEED_MORE_DOCS').length;
    expensesCount = advForPm + pendingPmAdvanceProposals.length + kt02EditWarn + needDocs;
  } else {
    // SUPER_ADMIN / PROJECT_DIRECTOR / QS / ADMIN
    const leaderOther = activeExpenses.filter(
      (e) =>
        e.workflowStatus === 'PENDING_LEADER_APPROVAL' ||
        e.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' ||
        (!e.workflowStatus && e.approvalStatus === 'Chờ duyệt')
    ).length;
    const kt02Attention = kt02.filter(
      (r) => r.hasEditWarning || r.status === 'Chờ duyệt chi'
    ).length;
    const advForLeader = siteAdvances.filter(
      (a) => a.status === 'PENDING_PM_APPROVAL'
    ).length;
    expensesCount =
      leaderOther + kt02Attention + advForLeader + pendingPmAdvanceProposals.length;
  }

  // 4. Tab Vật tư & Mẫu
  const materialsCount =
    role === 'ACCOUNTANT' ? 0 : evaluateMaterialsTabAlerts(project, todayStr).length;

  // 5. Tab Tiến độ
  const scheduleCount =
    role === 'ACCOUNTANT' || role === 'PURCHASING'
      ? 0
      : evaluateScheduleTabAlerts(project, todayStr).length;

  // 6. Tab Nghiệm thu & Bàn giao
  const handoverCount =
    role === 'PURCHASING'
      ? 0
      : evaluateHandoverTabAlerts(project, acceptanceRecords, todayStr, viewer).length;

  // 7. Tab Bảo hành
  const warrantyCount =
    role === 'PURCHASING'
      ? 0
      : evaluateWarrantyTabAlerts(project, todayStr, viewer).length;

  return {
    overview: overviewCount,
    purchaseOrders: poTabCount,
    expenses: expensesCount,
    materials: materialsCount,
    schedule: scheduleCount,
    handover: handoverCount,
    warranty: warrantyCount,
  };
}


