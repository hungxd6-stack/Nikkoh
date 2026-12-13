import type {
  AppNotification,
  NotificationTargetSubTab,
  NotificationTargetTab,
  Project,
} from '../types/nikkoh';

export type NotificationDeepLinkActionKind =
  | 'OPEN_PO_WORKSPACE'
  | 'OPEN_FIELD_PROPOSAL'
  | 'OPEN_OTHER_EXPENSE'
  | 'OPEN_DAILY_REPORT_PDF'
  | 'HIGHLIGHT_EXPENSE'
  | 'OPEN_DEFECT'
  | 'OPEN_ACCEPTANCE'
  | 'OPEN_WARRANTY'
  | 'HIGHLIGHT_MATERIAL'
  | 'TAB_ONLY';

export interface ResolvedNotificationTarget {
  projectId: string;
  targetTab: NotificationTargetTab;
  targetEntityId?: string;
  targetSubTab?: NotificationTargetSubTab;
  actionKind: NotificationDeepLinkActionKind;
}

export interface NotificationDeepLinkRequest extends ResolvedNotificationTarget {
  nonce: number;
}

const VALID_TABS = new Set<NotificationTargetTab>([
  'overview',
  'purchaseOrders',
  'expenses',
  'materials',
  'schedule',
  'dailyReports',
  'handover',
  'warranty',
]);

const VALID_SUB_TABS = new Set<NotificationTargetSubTab>([
  'PO',
  'CONTRACT',
  'DNTT',
  'ADDENDUMS',
]);

function normalizeText(value: string | undefined | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNotificationTargetTab(
  raw?: string | null
): NotificationTargetTab | undefined {
  if (!raw) return undefined;
  return VALID_TABS.has(raw as NotificationTargetTab)
    ? (raw as NotificationTargetTab)
    : undefined;
}

export function normalizeNotificationTargetSubTab(
  raw?: string | null
): NotificationTargetSubTab | undefined {
  if (!raw) return undefined;
  return VALID_SUB_TABS.has(raw as NotificationTargetSubTab)
    ? (raw as NotificationTargetSubTab)
    : undefined;
}

function inferPoSubTab(notif: Pick<AppNotification, 'id' | 'title' | 'message' | 'targetSubTab'>): NotificationTargetSubTab {
  if (notif.targetSubTab && VALID_SUB_TABS.has(notif.targetSubTab)) {
    return notif.targetSubTab;
  }
  const id = (notif.id || '').toLowerCase();
  const hay = normalizeText(`${notif.title} ${notif.message}`);
  if (
    id.startsWith('n-dntt-') ||
    id.startsWith('n-po-inst-paid-') ||
    hay.includes('dntt') ||
    hay.includes('de nghi thanh toan') ||
    hay.includes('thanh toan dot') ||
    hay.includes('da thanh toan')
  ) {
    return 'DNTT';
  }
  if (
    id.startsWith('n-ctr-done-') ||
    id.startsWith('n-ctr-edit-') ||
    id.startsWith('n-ctr-print-ok-') ||
    id.startsWith('n-ctr-return-') ||
    hay.includes('duyet in pdf hop dong') ||
    hay.includes('duyet in hop dong') ||
    hay.includes('tra lai hop dong') ||
    hay.includes('chinh sua hop dong')
  ) {
    return 'CONTRACT';
  }
  return 'PO';
}

function inferTabFromNotification(
  notif: Pick<AppNotification, 'id' | 'title' | 'message' | 'targetTab'>
): NotificationTargetTab {
  if (notif.targetTab && VALID_TABS.has(notif.targetTab)) {
    return notif.targetTab;
  }
  const id = (notif.id || '').toLowerCase();
  const hay = normalizeText(`${notif.title} ${notif.message}`);

  // 1. Structured notification ID prefixes
  if (id.startsWith('n-daily-report-')) return 'schedule';
  if (
    id.startsWith('n-po-') ||
    id.startsWith('n-field-po-') ||
    id.startsWith('n-dntt-') ||
    id.startsWith('n-ctr-done-') ||
    id.startsWith('n-ctr-edit-') ||
    id.startsWith('n-ctr-print-ok-') ||
    id.startsWith('n-ctr-return-') ||
    id.startsWith('n-ctr-purch-') ||
    id.startsWith('n-acct-po-deleg-')
  ) {
    return 'purchaseOrders';
  }
  if (
    id.startsWith('n-site-adv-') ||
    id.startsWith('n-3f-') ||
    id.startsWith('n-kt02-') ||
    id.startsWith('n-cp-') ||
    id.startsWith('n-exp-')
  ) {
    return 'expenses';
  }
  if (id.startsWith('n-war-')) return 'warranty';
  if (id.startsWith('n-defect-') || id.startsWith('n-accept-') || id.startsWith('n-departed-bonus-')) {
    return 'handover';
  }
  if (id.startsWith('n-sample-') || id.startsWith('n-mat-') || id.startsWith('n-req-')) {
    return 'materials';
  }

  // 2. Semantic fallback from title & message (supports legacy notifications in Supabase)
  if (
    hay.includes('bao cao tien do ngay') ||
    hay.includes('bao cao ngay') ||
    hay.includes('daily report')
  ) {
    return 'schedule';
  }
  if (
    hay.includes('de xuat to tho') ||
    hay.includes('vat tu ngoai') ||
    hay.includes('cho pm phe duyet') ||
    hay.includes('pm yeu cau sua') ||
    hay.includes('yeu cau chinh sua de xuat') ||
    hay.includes('yeu cau bo sung') ||
    hay.includes('da bo sung thong tin') ||
    hay.includes('don dat hang') ||
    hay.includes('lap po') ||
    hay.includes('dieu chinh thong tin doi tac po') ||
    hay.includes('hoan thanh don dat hang') ||
    hay.includes('duyet in pdf hop dong') ||
    hay.includes('duyet in hop dong') ||
    hay.includes('tra lai hop dong') ||
    hay.includes('chinh sua hop dong') ||
    hay.includes('dntt') && !hay.includes('hoan ung') ||
    hay.includes('po & dntt') ||
    /\bpo[-\s]?\d+/i.test(hay)
  ) {
    return 'purchaseOrders';
  }
  if (
    hay.includes('tam ung') ||
    hay.includes('hoan ung') ||
    hay.includes('chi phi') ||
    hay.includes('form kt-02') ||
    hay.includes('kt-02') ||
    hay.includes('khoan chi') ||
    hay.includes('xin chi') ||
    hay.includes('chi truoc') ||
    hay.includes('da nhan tien cdt')
  ) {
    return 'expenses';
  }
  if (
    hay.includes('bao hanh') ||
    hay.includes('thu hoi tien bao hanh') ||
    hay.includes('bao lanh bao hanh')
  ) {
    return 'warranty';
  }
  if (
    hay.includes('defect') ||
    hay.includes('loi thi cong') ||
    hay.includes('nghiem thu') ||
    hay.includes('ban giao') ||
    hay.includes('quyet toan')
  ) {
    return 'handover';
  }
  if (
    hay.includes('mau vat tu') ||
    hay.includes('trinh mau') ||
    hay.includes('xuat kho') ||
    hay.includes('vat tu')
  ) {
    return 'materials';
  }
  if (hay.includes('tien do') || hay.includes('gantt')) {
    return 'schedule';
  }

  return 'overview';
}

function findIdInsideNotifId(notifId: string, candidates: string[]): string | undefined {
  if (!notifId) return undefined;
  const sorted = [...candidates]
    .filter((id) => Boolean(id && id.length >= 4))
    .sort((a, b) => b.length - a.length);
  for (const id of sorted) {
    if (notifId.includes(id)) return id;
  }
  return undefined;
}

function findByPartnerOrTitleMatch<T>(
  hayNormalized: string,
  items: T[],
  getName: (item: T) => string | undefined,
  getId: (item: T) => string
): T | undefined {
  if (!hayNormalized || items.length === 0) return undefined;
  const ranked = items
    .map((item) => ({
      item,
      norm: normalizeText(getName(item)),
      id: getId(item),
    }))
    .filter((entry) => entry.norm.length >= 3)
    .sort((a, b) => b.norm.length - a.norm.length);

  for (const entry of ranked) {
    if (hayNormalized.includes(entry.norm)) {
      return entry.item;
    }
  }
  return undefined;
}

function extractIsoDateCandidates(text: string): string[] {
  const results: string[] = [];
  const isoMatches = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/g) ?? [];
  for (const m of isoMatches) results.push(m);
  const vnRegex = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  let match: RegExpExecArray | null;
  while ((match = vnRegex.exec(text)) !== null) {
    const dd = match[1].padStart(2, '0');
    const mm = match[2].padStart(2, '0');
    const yyyy = match[3];
    results.push(`${yyyy}-${mm}-${dd}`);
  }
  return results;
}

/**
 * Xác định chính xác Tab đích, Entity ID và Hành động mở Popup/Highlight
 * cho cả thông báo mới (có sẵn targetTab/targetEntityId/targetSubTab)
 * lẫn thông báo cũ đã tồn tại trên Supabase trước bản cập nhật.
 */
export function resolveNotificationNavigationTarget(
  notif: AppNotification,
  project: Project
): ResolvedNotificationTarget {
  const projectId = notif.projectId || project.id;
  const targetTab = inferTabFromNotification(notif);
  const explicitEntityId = notif.targetEntityId?.trim() || undefined;
  const hayRaw = `${notif.title} ${notif.message}`;
  const hayNorm = normalizeText(hayRaw);

  const pos = project.purchaseOrders ?? [];
  const proposals = project.fieldPoProposals ?? [];
  const paymentRequests = project.paymentRequests ?? [];
  const dailyReports = project.dailyReports ?? [];
  const expenses = project.expenses ?? [];
  const siteAdvances = project.siteAdvances ?? [];
  const kt02Entries = project.kt02Entries ?? [];
  const defects = project.defectItems ?? [];
  const warrantyIncidents = project.warrantyIncidents ?? [];
  const materials = project.materials ?? [];
  const materialSamples = project.samples ?? [];

  if (targetTab === 'purchaseOrders') {
    const subTab = inferPoSubTab(notif);

    // 1. Explicit entityId match
    if (explicitEntityId) {
      const poMatch = pos.find((p) => p.id === explicitEntityId);
      if (poMatch) {
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: poMatch.id,
          targetSubTab: subTab,
          actionKind: 'OPEN_PO_WORKSPACE',
        };
      }
      const prMatch = paymentRequests.find((r) => r.id === explicitEntityId);
      if (prMatch) {
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: prMatch.id,
          targetSubTab: 'DNTT',
          actionKind: 'OPEN_PO_WORKSPACE',
        };
      }
      const propMatch = proposals.find((p) => p.id === explicitEntityId);
      if (propMatch) {
        const linkedPo =
          (propMatch.linkedPoId
            ? pos.find((p) => p.id === propMatch.linkedPoId)
            : undefined) ?? pos.find((p) => p.linkedFieldProposalId === propMatch.id);
        if (linkedPo) {
          return {
            projectId,
            targetTab: 'purchaseOrders',
            targetEntityId: linkedPo.id,
            targetSubTab: subTab,
            actionKind: 'OPEN_PO_WORKSPACE',
          };
        }
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: propMatch.id,
          targetSubTab: 'PO',
          actionKind: 'OPEN_FIELD_PROPOSAL',
        };
      }
      const expMatch = expenses.find((e) => e.id === explicitEntityId);
      if (expMatch) {
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: expMatch.id,
          actionKind: 'OPEN_OTHER_EXPENSE',
        };
      }
    }

    // 2. Match ID embedded inside notif.id (handles existing Supabase notifications!)
    const matchedPrId = findIdInsideNotifId(
      notif.id,
      paymentRequests.map((r) => r.id)
    );
    if (matchedPrId) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: matchedPrId,
        targetSubTab: 'DNTT',
        actionKind: 'OPEN_PO_WORKSPACE',
      };
    }

    const matchedPoId = findIdInsideNotifId(
      notif.id,
      pos.map((p) => p.id)
    );
    if (matchedPoId) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: matchedPoId,
        targetSubTab: subTab,
        actionKind: 'OPEN_PO_WORKSPACE',
      };
    }

    const matchedPropId = findIdInsideNotifId(
      notif.id,
      proposals.map((p) => p.id)
    );
    if (matchedPropId) {
      const prop = proposals.find((p) => p.id === matchedPropId);
      const linkedPo =
        (prop?.linkedPoId ? pos.find((p) => p.id === prop.linkedPoId) : undefined) ??
        pos.find((p) => p.linkedFieldProposalId === matchedPropId);
      if (linkedPo) {
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: linkedPo.id,
          targetSubTab: subTab,
          actionKind: 'OPEN_PO_WORKSPACE',
        };
      }
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: matchedPropId,
        targetSubTab: 'PO',
        actionKind: 'OPEN_FIELD_PROPOSAL',
      };
    }

    // 3. Semantic match by PO number / PaymentRequest number / Partner Name (e.g. "NGUYỄN VĂN NAM")
    const prByNum = findByPartnerOrTitleMatch(
      hayNorm,
      paymentRequests,
      (r) => r.requestNumber,
      (r) => r.id
    );
    if (prByNum) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: prByNum.id,
        targetSubTab: 'DNTT',
        actionKind: 'OPEN_PO_WORKSPACE',
      };
    }

    const poByNumber = findByPartnerOrTitleMatch(
      hayNorm,
      pos,
      (p) => p.poNumber,
      (p) => p.id
    );
    if (poByNumber) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: poByNumber.id,
        targetSubTab: subTab,
        actionKind: 'OPEN_PO_WORKSPACE',
      };
    }

    // Check FieldPoProposal partner name first if notification specifically mentions "đề xuất tổ thợ / vật tư ngoài"
    const isFieldPropMsg =
      hayNorm.includes('de xuat to tho') ||
      hayNorm.includes('vat tu ngoai') ||
      hayNorm.includes('tru quy tam ung');
    if (isFieldPropMsg) {
      const sortedProps = [...proposals].sort((a, b) =>
        (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
      );
      const propByPartner = findByPartnerOrTitleMatch(
        hayNorm,
        sortedProps,
        (p) => p.partnerName,
        (p) => p.id
      );
      if (propByPartner) {
        const linkedPo =
          (propByPartner.linkedPoId
            ? pos.find((p) => p.id === propByPartner.linkedPoId)
            : undefined) ?? pos.find((p) => p.linkedFieldProposalId === propByPartner.id);
        if (linkedPo) {
          return {
            projectId,
            targetTab: 'purchaseOrders',
            targetEntityId: linkedPo.id,
            targetSubTab: subTab,
            actionKind: 'OPEN_PO_WORKSPACE',
          };
        }
        return {
          projectId,
          targetTab: 'purchaseOrders',
          targetEntityId: propByPartner.id,
          targetSubTab: 'PO',
          actionKind: 'OPEN_FIELD_PROPOSAL',
        };
      }
    }

    const poByPartner = findByPartnerOrTitleMatch(
      hayNorm,
      [...pos].sort((a, b) => (b.updatedAt ?? b.createdAt ?? '').localeCompare(a.updatedAt ?? a.createdAt ?? '')),
      (p) => p.partnerName,
      (p) => p.id
    );
    if (poByPartner) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: poByPartner.id,
        targetSubTab: subTab,
        actionKind: 'OPEN_PO_WORKSPACE',
      };
    }

    const propFallback = findByPartnerOrTitleMatch(
      hayNorm,
      [...proposals].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
      (p) => p.partnerName,
      (p) => p.id
    );
    if (propFallback) {
      return {
        projectId,
        targetTab: 'purchaseOrders',
        targetEntityId: propFallback.id,
        targetSubTab: 'PO',
        actionKind: 'OPEN_FIELD_PROPOSAL',
      };
    }

    return {
      projectId,
      targetTab: 'purchaseOrders',
      targetEntityId: explicitEntityId,
      targetSubTab: subTab,
      actionKind: 'TAB_ONLY',
    };
  }

  if (targetTab === 'schedule' || targetTab === 'dailyReports') {
    const isDaily =
      notif.id.toLowerCase().startsWith('n-daily-report-') ||
      hayNorm.includes('bao cao ngay') ||
      hayNorm.includes('bao cao tien do ngay') ||
      hayNorm.includes('daily report') ||
      Boolean(explicitEntityId && dailyReports.some((r) => r.id === explicitEntityId));

    if (isDaily) {
      let reportId =
        explicitEntityId && dailyReports.some((r) => r.id === explicitEntityId)
          ? explicitEntityId
          : findIdInsideNotifId(
              notif.id,
              dailyReports.map((r) => r.id)
            );
      if (!reportId) {
        const dateCandidates = extractIsoDateCandidates(hayRaw);
        for (const isoDate of dateCandidates) {
          const foundByDate = dailyReports.find((r) => r.date === isoDate);
          if (foundByDate) {
            reportId = foundByDate.id;
            break;
          }
        }
      }
      if (!reportId && dailyReports.length > 0) {
        const sorted = [...dailyReports].sort((a, b) =>
          String(b.date ?? '').localeCompare(String(a.date ?? ''))
        );
        reportId = sorted[0].id;
      }
      if (reportId) {
        return {
          projectId,
          targetTab: targetTab === 'dailyReports' ? 'dailyReports' : 'schedule',
          targetEntityId: reportId,
          actionKind: 'OPEN_DAILY_REPORT_PDF',
        };
      }
    }

    return {
      projectId,
      targetTab,
      targetEntityId: explicitEntityId,
      actionKind: 'TAB_ONLY',
    };
  }

  if (targetTab === 'expenses') {
    const allIds = [
      ...expenses.map((e) => e.id),
      ...siteAdvances.map((a) => a.id),
      ...kt02Entries.map((k) => k.id),
    ];
    let matchedId =
      explicitEntityId && allIds.includes(explicitEntityId)
        ? explicitEntityId
        : findIdInsideNotifId(notif.id, allIds);

    if (!matchedId) {
      const expByDesc = findByPartnerOrTitleMatch(
        hayNorm,
        expenses,
        (e) => e.description || e.recipientName,
        (e) => e.id
      );
      if (expByDesc) matchedId = expByDesc.id;
    }
    if (!matchedId) {
      const advByPurpose = findByPartnerOrTitleMatch(
        hayNorm,
        siteAdvances,
        (a) => a.description || a.createdByName || a.code,
        (a) => a.id
      );
      if (advByPurpose) matchedId = advByPurpose.id;
    }
    if (!matchedId) {
      const ktByVendor = findByPartnerOrTitleMatch(
        hayNorm,
        kt02Entries,
        (k) => k.vendorName || k.workScope,
        (k) => k.id
      );
      if (ktByVendor) matchedId = ktByVendor.id;
    }

    return {
      projectId,
      targetTab: 'expenses',
      targetEntityId: matchedId ?? explicitEntityId,
      actionKind: matchedId || explicitEntityId ? 'HIGHLIGHT_EXPENSE' : 'TAB_ONLY',
    };
  }

  if (targetTab === 'handover') {
    const isDefect =
      notif.id.toLowerCase().startsWith('n-defect-') ||
      hayNorm.includes('defect') ||
      Boolean(explicitEntityId && defects.some((d) => d.id === explicitEntityId));
    if (isDefect) {
      let defectId =
        explicitEntityId && defects.some((d) => d.id === explicitEntityId)
          ? explicitEntityId
          : findIdInsideNotifId(
              notif.id,
              defects.map((d) => d.id)
            );
      if (!defectId) {
        const byCode = findByPartnerOrTitleMatch(
          hayNorm,
          defects,
          (d) => d.code,
          (d) => d.id
        );
        if (byCode) defectId = byCode.id;
      }
      if (!defectId) {
        const byArea = findByPartnerOrTitleMatch(
          hayNorm,
          defects,
          (d) => d.area,
          (d) => d.id
        );
        if (byArea) defectId = byArea.id;
      }
      if (defectId) {
        return {
          projectId,
          targetTab: 'handover',
          targetEntityId: defectId,
          actionKind: 'OPEN_DEFECT',
        };
      }
    }

    return {
      projectId,
      targetTab: 'handover',
      targetEntityId: explicitEntityId,
      actionKind: explicitEntityId ? 'OPEN_ACCEPTANCE' : 'TAB_ONLY',
    };
  }

  if (targetTab === 'warranty') {
    let incId =
      explicitEntityId && warrantyIncidents.some((w) => w.id === explicitEntityId)
        ? explicitEntityId
        : findIdInsideNotifId(
            notif.id,
            warrantyIncidents.map((w) => w.id)
          );
    if (!incId) {
      const byTitle = findByPartnerOrTitleMatch(
        hayNorm,
        warrantyIncidents,
        (w) => w.title,
        (w) => w.id
      );
      if (byTitle) incId = byTitle.id;
    }

    return {
      projectId,
      targetTab: 'warranty',
      targetEntityId: incId ?? explicitEntityId,
      actionKind: incId ? 'OPEN_WARRANTY' : 'TAB_ONLY',
    };
  }

  if (targetTab === 'materials') {
    const matIds = [...materials.map((m) => m.id), ...materialSamples.map((s) => s.id)];
    const matchedId =
      explicitEntityId && matIds.includes(explicitEntityId)
        ? explicitEntityId
        : findIdInsideNotifId(notif.id, matIds);

    return {
      projectId,
      targetTab: 'materials',
      targetEntityId: matchedId ?? explicitEntityId,
      actionKind: matchedId || explicitEntityId ? 'HIGHLIGHT_MATERIAL' : 'TAB_ONLY',
    };
  }

  return {
    projectId,
    targetTab,
    targetEntityId: explicitEntityId,
    actionKind: 'TAB_ONLY',
  };
}

/**
 * Tự động bổ sung `targetTab`, `targetEntityId`, `targetSubTab` vào mỗi thông báo
 * trước khi lưu vào state & Supabase `thong_bao` (giữ nguyên nếu caller đã truyền rõ).
 */
export function enrichNotificationNavigationMetadata(
  notif: AppNotification,
  project?: Project | null
): AppNotification {
  if (!notif.projectId) return notif;
  if (project) {
    const resolved = resolveNotificationNavigationTarget(notif, project);
    return {
      ...notif,
      targetTab: notif.targetTab ?? resolved.targetTab,
      targetEntityId: notif.targetEntityId ?? resolved.targetEntityId,
      targetSubTab: notif.targetSubTab ?? resolved.targetSubTab,
    };
  }
  const inferredTab = inferTabFromNotification(notif);
  return {
    ...notif,
    targetTab: notif.targetTab ?? inferredTab,
    targetSubTab:
      notif.targetSubTab ??
      (inferredTab === 'purchaseOrders' ? inferPoSubTab(notif) : undefined),
  };
}
