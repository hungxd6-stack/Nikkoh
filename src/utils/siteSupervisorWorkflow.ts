import {
  ExpenseItem,
  FieldPoProposal,
  FieldPoProposalHistoryEntry,
  FieldPoProposalStatus,
  FieldPoProposalTargetType,
  Kt02Entry,
  LaborWorkItem,
  Project,
  PurchaseOrder,
  SiteAdvanceAttachment,
  SiteAdvanceExpenseLineItem,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateSiteAdvanceRequest,
  canDisburseOrReconcileSiteAdvance,
  canManagePurchaseOrders,
  isAccountantPoDelegated,
} from './permissions';
import {
  buildWorkScopeSummaryFromLaborItems,
  calculateLaborNetToGross,
  computePoFinancials,
  formatPoDisplayNumber,
  hasSiteAdvancePaymentText,
  isPurchaseOrderPaidFromSiteAdvance,
  LaborWorkItemInput,
} from './purchaseOrders';

export { hasSiteAdvancePaymentText, isPurchaseOrderPaidFromSiteAdvance };

export interface CreateFieldPoProposalPayload {
  targetType: FieldPoProposalTargetType;
  partnerName: string;
  partnerDob?: string;
  partnerAddress?: string;
  workScope: string;
  amount: number;
  phone: string;
  idCardNumber: string;
  idCardDate?: string;
  idCardPlace?: string;
  idCardFrontUrl: string;
  idCardFrontName?: string;
  idCardBackUrl: string;
  idCardBackName?: string;
  quotationUrl?: string;
  quotationName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  bankName?: string;
  laborWorkItems?: LaborWorkItemInput[];
  hasInvoice: boolean;
  isPaidFromAdvance: boolean;
  linkedAdvanceId?: string;
}

export function isFieldProposalWaitingPmApproval(
  status: FieldPoProposalStatus | undefined
): boolean {
  return (
    status === 'PENDING_PM_APPROVAL' || status === 'PENDING_PM_ADVANCE_APPROVAL'
  );
}

export function isFieldProposalReturnedToSupervisor(
  status: FieldPoProposalStatus | undefined
): boolean {
  return (
    status === 'PM_REVISION_REQUESTED' ||
    status === 'NEEDS_SUPPLEMENT' ||
    status === 'REJECTED'
  );
}

export interface FieldPoProposalMutationResult {
  ok: boolean;
  error?: string;
  proposal?: FieldPoProposal;
  proposals?: FieldPoProposal[];
}

export interface CreateSiteAdvancePayload {
  description: string;
  requestedAmount: number;
  neededDate: string;
  note?: string;
  requestAttachments?: SiteAdvanceAttachment[];
}

export interface DisburseSiteAdvancePayload {
  disbursedAmount: number;
  disbursedDate: string;
  voucherNumber?: string;
  voucherUrl?: string;
  voucherName?: string;
}

export interface SubmitSiteAdvanceSettlementPayload {
  manualSpentAmount: number;
  expenseItems?: SiteAdvanceExpenseLineItem[];
  attachments: SiteAdvanceAttachment[];
  note?: string;
}

export interface SiteAdvanceMutationResult {
  ok: boolean;
  error?: string;
  advance?: SiteAdvanceRequest;
  advances?: SiteAdvanceRequest[];
}

export interface AdvanceReconciliationSummary {
  disbursedAmount: number;
  linkedPoItems: Array<{
    id: string;
    source: 'PO' | 'PROPOSAL' | 'EXPENSE' | 'KT02';
    label: string;
    partnerName: string;
    amount: number;
    statusLabel: string;
    date?: string;
    autoLinked?: boolean;
  }>;
  linkedPoSpent: number;
  /** Tổng bảng kê chi lẻ (nếu có expenseItems thì cộng từ expenseItems, ngược lại fallback về manualSpentAmount cũ để bảo toàn dữ liệu Supabase) */
  manualSpentAmount: number;
  expenseItemsTotal: number;
  expenseItemsCount: number;
  totalActualSpent: number;
  /** > 0: Dư tạm ứng cần hoàn trả công ty; < 0: Chi vượt tạm ứng cần thanh toán bổ sung; 0: Khớp */
  difference: number;
  surplusAmount: number;
  overageAmount: number;
}

function normalizeVnToken(text?: string): string {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function calcExpenseGross(exp: Pick<ExpenseItem, 'preTaxAmount' | 'vatPercent' | 'tncnPercent'>): number {
  const pre = Number(exp.preTaxAmount) || 0;
  const vat = pre * ((Number(exp.vatPercent) || 0) / 100);
  const tncn = pre * ((Number(exp.tncnPercent) || 0) / 100);
  return Math.max(0, Math.round(pre + vat + tncn));
}

function hasSpendingFromAdvanceMarker(normText: string): boolean {
  return (
    normText.includes('chi tu nguon tam ung') ||
    normText.includes('chi tu tam ung') ||
    normText.includes('nguon tam ung cong truong') ||
    normText.includes('tu nguon tam ung') ||
    normText.includes('thanh toan bang tam ung') ||
    normText.includes('thanh toan tu tam ung') ||
    normText.includes('chi bang tam ung') ||
    normText.includes('tru vao tam ung') ||
    normText.includes('tru tam ung') ||
    normText.includes('bang tam ung cong truong')
  );
}

/**
 * Nhận diện khoản chi trong `project.expenses` mang tính chất "Tạm ứng thi công / Tạm ứng công trường"
 * (khoản giải ngân tạm ứng gốc, bao gồm cả các bản ghi cũ như "Tạm ứng chi phí thi công") để tự động đồng bộ vào bảng Tạm ứng & Hoàn ứng.
 */
export function isConstructionAdvanceExpense(exp: ExpenseItem): boolean {
  if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') {
    return false;
  }
  if (exp.approvalStatus === 'Từ chối' || exp.workflowStatus === 'REJECTED') {
    return false;
  }
  // Khoản chi lẻ đã gắn cờ thanh toán TỪ nguồn tạm ứng -> đây là khoản chi trừ tạm ứng, KHÔNG phải khoản giải ngân tạm ứng mới
  if (
    exp.isPaidFromAdvance === true ||
    String(exp.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE' ||
    Boolean(exp.linkedAdvanceId)
  ) {
    return false;
  }

  const descNorm = normalizeVnToken(exp.description);
  const noteNorm = normalizeVnToken(exp.note);
  const combined = `${descNorm} ${noteNorm}`.trim();

  // Khoản đã hoàn ứng tất toán -> đã là chi phí thực tế quyết toán, không phải tạm ứng đang mở
  if (descNorm.includes('[tam ung da hoan ung]') || descNorm.includes('da hoan ung')) {
    return false;
  }

  // Khoản chi lẻ lấy TỪ nguồn tạm ứng công trường -> đã nằm trong khoản tạm ứng gốc, tuyệt đối không tạo thêm tạm ứng mới
  if (hasSpendingFromAdvanceMarker(combined)) {
    return false;
  }

  // Chỉ đồng bộ khoản đã được duyệt / giải ngân (không lấy nháp chờ duyệt)
  const isApprovedOrCompleted =
    exp.workflowStatus === 'COMPLETED' ||
    (!exp.workflowStatus && exp.approvalStatus !== 'Chờ duyệt');
  if (!isApprovedOrCompleted) {
    return false;
  }

  // Khoản giải ngân tạm ứng gốc phải có từ "tạm ứng" trong chính tên/mô tả khoản chi
  // (tránh hiểu nhầm các khoản như "VẬT TƯ XÂY DỰNG" có ghi chú "Tạm ứng công trường" là một đợt tạm ứng mới)
  if (!descNorm.includes('tam ung')) {
    return false;
  }

  if (
    combined.includes('tam ung thi cong') ||
    combined.includes('tam ung chi phi thi cong') ||
    combined.includes('tam ung cong truong') ||
    combined.includes('tam ung cong trinh') ||
    combined.includes('tam ung chi phi cong trinh') ||
    combined.includes('[tam ung cong truong]')
  ) {
    return true;
  }

  // Trường hợp ghi "Tạm ứng..." dưới mục Chi phí khác / Nhân công công trường / Vật tư công trường
  if (
    descNorm.startsWith('tam ung') &&
    (combined.includes('thi cong') ||
      combined.includes('cong truong') ||
      combined.includes('cong trinh') ||
      combined.includes('chi phi') ||
      combined.includes('vat tu') ||
      combined.includes('nhan cong'))
  ) {
    return true;
  }

  return false;
}

/**
 * Nhận diện dòng KT-02 mang tính chất "Tạm ứng thi công / Tạm ứng công trường / Tạm ứng công trình" đã chi tiền (khoản giải ngân tạm ứng gốc).
 */
export function isConstructionAdvanceKt02Entry(entry: Kt02Entry): boolean {
  if (entry.recordState === 'DELETED' || entry.recordState === 'TRANSFERRED_OUT') {
    return false;
  }
  if (entry.purchaseOrderId || entry.contractorId) {
    return false;
  }
  const primaryNorm = normalizeVnToken(`${entry.vendorName} ${entry.workScope}`);
  const combined = normalizeVnToken(
    `${entry.vendorName} ${entry.workScope} ${entry.note}`
  );
  if (combined.includes('da hoan ung') || hasSpendingFromAdvanceMarker(combined)) {
    return false;
  }
  if (!primaryNorm.includes('tam ung')) {
    return false;
  }
  return (
    combined.includes('tam ung thi cong') ||
    combined.includes('tam ung chi phi thi cong') ||
    combined.includes('tam ung cong truong') ||
    combined.includes('tam ung cong trinh') ||
    combined.includes('tam ung chi phi cong trinh')
  );
}

/**
 * Nhận diện khoản chi trong `project.expenses` thanh toán TỪ nguồn Tạm ứng công trường
 * (không bị hủy/từ chối/xóa, và KHÔNG phải chính bản ghi giải ngân tạm ứng gốc).
 */
export function isOtherExpensePaidFromSiteAdvance(
  exp: ExpenseItem,
  advanceOwnExpenseIds?: Set<string>
): boolean {
  if (exp.recordState === 'DELETED' || exp.recordState === 'TRANSFERRED_OUT') {
    return false;
  }
  if (exp.approvalStatus === 'Từ chối') {
    return false;
  }
  const wf = String(exp.workflowStatus ?? '').trim().toUpperCase();
  if (wf === 'CANCELLED' || wf === 'REJECTED') {
    return false;
  }
  if (advanceOwnExpenseIds?.has(exp.id)) {
    return false;
  }
  if (isConstructionAdvanceExpense(exp)) {
    return false;
  }
  const descNorm = normalizeVnToken(exp.description);
  if (
    descNorm.startsWith('[tam ung da hoan ung]') ||
    descNorm.startsWith('[tam ung cong truong]')
  ) {
    return false;
  }
  if (exp.isPaidFromAdvance === true) return true;
  if (String(exp.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE') {
    return true;
  }
  if (exp.linkedAdvanceId && String(exp.linkedAdvanceId).trim()) {
    return true;
  }
  const combined = `${exp.paymentSource || ''} ${exp.description || ''} ${exp.note || ''} ${
    exp.category || ''
  }`;
  return hasSiteAdvancePaymentText(combined);
}

/**
 * Nhận diện Đề xuất PO công trường (`FieldPoProposal`) thanh toán từ nguồn Tạm ứng công trường.
 */
export function isFieldProposalPaidFromSiteAdvance(p: FieldPoProposal): boolean {
  if (p.status === 'REJECTED') return false;
  if (p.isPaidFromAdvance === true) return true;
  if (String(p.paymentSource ?? '').trim().toUpperCase() === 'SITE_ADVANCE') {
    return true;
  }
  if (p.linkedAdvanceId && String(p.linkedAdvanceId).trim()) {
    return true;
  }
  return hasSiteAdvancePaymentText(
    `${p.paymentSource || ''} ${p.workScope || ''} ${p.pmAdvanceNote || ''}`
  );
}

/**
 * Xác định ĐÚNG 1 hồ sơ Tạm ứng công trường mặc định cho các PO / khoản chi thanh toán từ tạm ứng
 * nhưng chưa gắn `linkedAdvanceId` (hoặc `linkedAdvanceId` cũ không còn tồn tại).
 * Đảm bảo mỗi khoản chi chỉ được gắn vào DUY NHẤT 1 hồ sơ tạm ứng, không bao giờ cộng đúp.
 */
export function resolveTargetAdvanceIdForUnlinkedItem(
  allAdvances: SiteAdvanceRequest[],
  preferredUserId?: string
): string | null {
  const valid = allAdvances.filter((a) => a.status !== 'REJECTED_BY_PM');
  if (valid.length === 0) return null;

  const openDisbursed = valid.filter(
    (a) => a.status === 'DISBURSED_OPEN' || a.status === 'SETTLEMENT_SUBMITTED'
  );
  if (openDisbursed.length === 1) {
    return openDisbursed[0].id;
  }
  if (openDisbursed.length > 1) {
    if (preferredUserId) {
      const own = openDisbursed.find((a) => a.createdById === preferredUserId);
      if (own) return own.id;
    }
    return openDisbursed[0].id;
  }

  const settled = valid.filter((a) => a.status === 'SETTLED');
  if (settled.length > 0) {
    if (preferredUserId) {
      const own = settled.find((a) => a.createdById === preferredUserId);
      if (own) return own.id;
    }
    return settled[0].id;
  }

  return valid[0].id;
}

/**
 * Tự động quét và đồng bộ mọi khoản "Tạm ứng thi công / Tạm ứng công trường" hiện có
 * (từ `project.expenses` & `project.kt02Entries`) vào `SiteAdvanceRequest[]` một cách idempotent,
 * chống cộng đúp nếu cùng 1 khoản tạm ứng đã tồn tại song song ở `siteAdvances` và `kt02Entries`/`expenses`.
 */
export function syncConstructionAdvancesToSiteAdvances(
  project: Project
): SiteAdvanceRequest[] {
  const existing = Array.isArray(project.siteAdvances) ? project.siteAdvances : [];
  const linkedExpenseIds = new Set<string>();
  const linkedKt02Ids = new Set<string>();
  const existingIds = new Set<string>();
  const activeExistingAmounts = new Set<number>();

  for (const adv of existing) {
    existingIds.add(adv.id);
    if (adv.linkedExpenseId) linkedExpenseIds.add(adv.linkedExpenseId);
    if (adv.sourceExpenseId) linkedExpenseIds.add(adv.sourceExpenseId);
    if (adv.sourceKt02EntryId) linkedKt02Ids.add(adv.sourceKt02EntryId);
    if (adv.status !== 'REJECTED_BY_PM') {
      const amt = Math.round(Number(adv.disbursedAmount || adv.requestedAmount) || 0);
      if (amt > 0) activeExistingAmounts.add(amt);
    }
  }

  const syncedExtras: SiteAdvanceRequest[] = [];
  let seq = existing.length;

  for (const exp of project.expenses ?? []) {
    if (!isConstructionAdvanceExpense(exp)) continue;
    const syncId = `adv-sync-exp-${exp.id}`;
    if (linkedExpenseIds.has(exp.id) || existingIds.has(syncId)) continue;

    const grossAmount = calcExpenseGross(exp);
    if (grossAmount <= 0) continue;

    seq += 1;
    const holderName = (exp.recipientName || exp.enteredBy || 'Nhân sự dự án').trim();
    const dateStr = exp.date || new Date().toISOString().slice(0, 10);
    const createdAtIso =
      exp.accountantCompletedAt ||
      (dateStr.length === 10 ? `${dateStr}T08:00:00.000Z` : dateStr);

    syncedExtras.push({
      id: syncId,
      code: `TU-${project.code || 'NK'}-${String(seq).padStart(2, '0')}`,
      projectId: project.id,
      description: exp.description.replace(/^\[Tạm ứng công trường\]\s*/i, '').trim() || 'Tạm ứng chi phí thi công',
      requestedAmount: grossAmount,
      neededDate: dateStr,
      note: exp.note || 'Tự động đồng bộ từ khoản chi Tạm ứng thi công',
      requestAttachments: exp.attachmentUrl
        ? [
            {
              id: `sync-att-${exp.id}`,
              name: exp.attachmentName || 'Chứng từ tạm ứng',
              url: exp.attachmentUrl,
              uploadedAt: createdAtIso,
              uploadedByName: holderName,
            },
          ]
        : [],
      status: 'DISBURSED_OPEN',
      createdById: exp.enteredById || project.leadPmId || project.createdById,
      createdByName: holderName,
      holderName,
      createdByRole: exp.enteredByRole || 'SITE_SUPERVISOR',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      disbursedAmount: grossAmount,
      disbursedDate: dateStr,
      disbursedVoucherNumber:
        exp.companyPrepaidVoucher || exp.dntt?.requestNumber || '',
      disbursedVoucherUrl: exp.uncAttachments?.[0]?.url || exp.attachmentUrl,
      disbursedVoucherName:
        exp.uncAttachments?.[0]?.name || exp.attachmentName || undefined,
      disbursedByName: exp.accountantCompletedByName || 'Kế toán',
      disbursedAt: createdAtIso,
      manualSpentAmount: 0,
      reconciliationAction: 'NONE',
      linkedExpenseId: exp.id,
      sourceExpenseId: exp.id,
      isAutoSyncedFromExpense: true,
    });
    linkedExpenseIds.add(exp.id);
    existingIds.add(syncId);
    activeExistingAmounts.add(grossAmount);
  }

  for (const entry of project.kt02Entries ?? []) {
    if (!isConstructionAdvanceKt02Entry(entry)) continue;
    const syncId = `adv-sync-kt02-${entry.id}`;
    if (linkedKt02Ids.has(entry.id) || existingIds.has(syncId)) continue;

    const paidFromInst = (entry.installments ?? []).reduce(
      (s, i) => s + (Number(i.amount) || 0),
      0
    );
    const amount = Math.round(
      paidFromInst > 0
        ? paidFromInst
        : entry.settledAmount > 0
        ? entry.settledAmount
        : entry.preTaxAmount
    );
    if (amount <= 0) continue;

    // Nếu khoản tạm ứng cùng số tiền đã có trong siteAdvances (hoặc vừa đồng bộ từ project.expenses) -> không nhân đôi!
    if (activeExistingAmounts.has(amount)) {
      linkedKt02Ids.add(entry.id);
      continue;
    }

    seq += 1;
    const holderName = (entry.vendorName || entry.createdByName || 'Nhân sự dự án').trim();
    const dateStr = (entry.createdAt || new Date().toISOString()).slice(0, 10);

    syncedExtras.push({
      id: syncId,
      code: `TU-${project.code || 'NK'}-${String(seq).padStart(2, '0')}`,
      projectId: project.id,
      description: entry.workScope || entry.vendorName || 'Tạm ứng chi phí thi công',
      requestedAmount: amount,
      neededDate: dateStr,
      note: entry.note || 'Tự động đồng bộ từ KT-02 (Tạm ứng thi công)',
      status: 'DISBURSED_OPEN',
      createdById: entry.createdById || project.leadPmId || project.createdById,
      createdByName: holderName,
      holderName,
      createdByRole: entry.createdByRole || 'SITE_SUPERVISOR',
      createdAt: entry.createdAt || `${dateStr}T08:00:00.000Z`,
      updatedAt: entry.updatedAt || entry.createdAt || `${dateStr}T08:00:00.000Z`,
      disbursedAmount: amount,
      disbursedDate: entry.installments?.[0]?.date || dateStr,
      manualSpentAmount: 0,
      reconciliationAction: 'NONE',
      sourceKt02EntryId: entry.id,
      isAutoSyncedFromExpense: true,
    });
    linkedKt02Ids.add(entry.id);
    existingIds.add(syncId);
    activeExistingAmounts.add(amount);
  }

  return [...existing, ...syncedExtras];
}

/**
 * Tập hợp ID các khoản chi trong `project.expenses` đang là Tạm ứng công trường CHƯA hoàn ứng tất toán.
 * Được tách biệt khỏi Tổng chi thực tế đã quyết toán để tuyệt đối không tính trùng 2 lần.
 */
export function getOpenAdvanceExpenseIds(project: Project): Set<string> {
  const advances = syncConstructionAdvancesToSiteAdvances(project);
  const openIds = new Set<string>();
  for (const adv of advances) {
    if (adv.status === 'SETTLED' || adv.status === 'REJECTED_BY_PM') continue;
    if (adv.linkedExpenseId) openIds.add(adv.linkedExpenseId);
    if (adv.sourceExpenseId) openIds.add(adv.sourceExpenseId);
  }
  return openIds;
}

/**
 * Tập hợp ID các dòng KT-02 đang là Tạm ứng thi công chưa tất toán (đã đồng bộ sang Bảng Tạm ứng).
 */
export function getOpenAdvanceKt02Ids(project: Project): Set<string> {
  const advances = syncConstructionAdvancesToSiteAdvances(project);
  const openIds = new Set<string>();
  for (const adv of advances) {
    if (adv.status === 'SETTLED' || adv.status === 'REJECTED_BY_PM') continue;
    if (adv.sourceKt02EntryId) openIds.add(adv.sourceKt02EntryId);
  }
  return openIds;
}

/**
 * Danh sách toàn bộ các khoản Tạm ứng công trường đang mở của dự án (bao gồm cả các khoản tự động đồng bộ).
 */
export function getDisbursedOpenAdvancesForProject(
  project: Project,
  prioritizeUserId?: string
): SiteAdvanceRequest[] {
  const open = syncConstructionAdvancesToSiteAdvances(project).filter(
    (adv) => adv.status === 'DISBURSED_OPEN' || adv.status === 'SETTLEMENT_SUBMITTED'
  );
  if (!prioritizeUserId) return open;
  return [...open].sort((a, b) => {
    const aOwn = a.createdById === prioritizeUserId ? 1 : 0;
    const bOwn = b.createdById === prioritizeUserId ? 1 : 0;
    return bOwn - aOwn;
  });
}

export function getDisbursedOpenAdvancesForUser(
  project: Project,
  userId?: string
): SiteAdvanceRequest[] {
  return syncConstructionAdvancesToSiteAdvances(project).filter((adv) => {
    const isDisbursed =
      adv.status === 'DISBURSED_OPEN' || adv.status === 'SETTLEMENT_SUBMITTED';
    if (!isDisbursed) return false;
    if (!userId) return true;
    return adv.createdById === userId;
  });
}

export function resolveSiteAdvancePettySpent(
  advance: Pick<SiteAdvanceRequest, 'manualSpentAmount' | 'expenseItems'>
): number {
  const items = Array.isArray(advance.expenseItems) ? advance.expenseItems : [];
  if (items.length > 0) {
    return items.reduce(
      (sum, item) => sum + Math.max(0, Math.round(Number(item.amount) || 0)),
      0
    );
  }
  return Math.max(0, Math.round(Number(advance.manualSpentAmount) || 0));
}

function receiptStem(value?: string): string {
  return String(value || '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .trim() || '';
}

export function listUnmatchedSettlementAttachments(
  advance: Pick<SiteAdvanceRequest, 'expenseItems' | 'settlementAttachments'>
): SiteAdvanceAttachment[] {
  const items = advance.expenseItems ?? [];
  return (advance.settlementAttachments ?? []).filter((attachment) => {
    const url = String(attachment.url || '').trim();
    const stem = receiptStem(attachment.name);
    return !items.some((item) => {
      const itemUrl = String(item.receiptUrl || '').trim();
      const itemStem = receiptStem(item.receiptName);
      if (url && itemUrl && url === itemUrl) return true;
      if (stem && itemStem && (itemStem.includes(stem) || stem.includes(itemStem))) return true;
      return false;
    });
  });
}

export function computeAdvanceReconciliation(
  advance: SiteAdvanceRequest,
  project: Project
): AdvanceReconciliationSummary {
  const disbursedAmount = Math.max(0, Math.round(Number(advance.disbursedAmount) || 0));
  const rawExpenseItems = Array.isArray(advance.expenseItems) ? advance.expenseItems : [];
  const expenseItemsTotal = rawExpenseItems.reduce(
    (sum, item) => sum + Math.max(0, Math.round(Number(item.amount) || 0)),
    0
  );
  const manualSpentAmount = resolveSiteAdvancePettySpent(advance);

  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const validAdvanceIds = new Set(
    allAdvances.filter((a) => a.status !== 'REJECTED_BY_PM').map((a) => a.id)
  );
  // Luôn coi chính hồ sơ `advance` đang tính là hợp lệ ngay cả khi được gọi với bản nháp cục bộ
  if (advance.status !== 'REJECTED_BY_PM') {
    validAdvanceIds.add(advance.id);
  }

  const advanceOwnExpenseIds = new Set<string>();
  const advanceOwnKt02Ids = new Set<string>();
  for (const a of allAdvances) {
    if (a.linkedExpenseId) advanceOwnExpenseIds.add(a.linkedExpenseId);
    if (a.sourceExpenseId) advanceOwnExpenseIds.add(a.sourceExpenseId);
    advanceOwnExpenseIds.add(`exp-adv-${a.id}`);
    if (a.sourceKt02EntryId) advanceOwnKt02Ids.add(a.sourceKt02EntryId);
  }

  const belongsToThisAdvance = (
    linkedId?: string,
    ownerUserId?: string
  ): { matched: boolean; autoLinked: boolean } => {
    const cleanId = linkedId?.trim();
    if (cleanId && validAdvanceIds.has(cleanId)) {
      return { matched: cleanId === advance.id, autoLinked: false };
    }
    const targetId = resolveTargetAdvanceIdForUnlinkedItem(allAdvances, ownerUserId);
    return { matched: targetId === advance.id, autoLinked: true };
  };

  // 1. Mọi PO hợp lệ (không CANCELLED) thanh toán từ Tạm ứng công trường
  const linkedPosWithMeta: Array<{ po: PurchaseOrder; autoLinked: boolean }> = [];
  const countedPoIds = new Set<string>();
  const countedKt02Ids = new Set<string>();

  for (const po of project.purchaseOrders ?? []) {
    if (!isPurchaseOrderPaidFromSiteAdvance(po)) continue;
    const ownerId = po.proposalSubmittedById || po.createdById;
    const match = belongsToThisAdvance(po.linkedAdvanceId, ownerId);
    if (!match.matched) continue;
    linkedPosWithMeta.push({ po, autoLinked: match.autoLinked });
    countedPoIds.add(po.id);
    if (po.linkedKt02EntryId) countedKt02Ids.add(po.linkedKt02EntryId);
  }

  // 2. Các đề xuất trừ tạm ứng ĐÃ được PM phê duyệt (PENDING_PURCHASING) và chưa lập PO để tránh tính trùng
  const approvedLinkedProposalsWithMeta: Array<{
    proposal: FieldPoProposal;
    autoLinked: boolean;
  }> = [];
  for (const p of project.fieldPoProposals ?? []) {
    if (!isFieldProposalPaidFromSiteAdvance(p)) continue;
    if (p.status !== 'PENDING_PURCHASING') continue;
    if (p.linkedPoId && countedPoIds.has(p.linkedPoId)) continue;
    const match = belongsToThisAdvance(p.linkedAdvanceId, p.createdById);
    if (!match.matched) continue;
    approvedLinkedProposalsWithMeta.push({ proposal: p, autoLinked: match.autoLinked });
  }

  // 3. Các khoản chi trực tiếp trong `project.expenses` thanh toán bằng Tạm ứng công trường
  const linkedExpensesWithMeta: Array<{
    exp: ExpenseItem;
    amount: number;
    autoLinked: boolean;
  }> = [];
  for (const exp of project.expenses ?? []) {
    if (!isOtherExpensePaidFromSiteAdvance(exp, advanceOwnExpenseIds)) continue;
    const amount = calcExpenseGross(exp);
    if (amount <= 0) continue;
    const match = belongsToThisAdvance(exp.linkedAdvanceId, exp.enteredById);
    if (!match.matched) continue;
    linkedExpensesWithMeta.push({ exp, amount, autoLinked: match.autoLinked });
  }

  // 4. Các dòng KT-02 độc lập (chưa gắn PO đã tính) ghi rõ thanh toán từ Tạm ứng công trường
  const linkedKt02WithMeta: Array<{
    entry: Kt02Entry;
    amount: number;
    autoLinked: boolean;
  }> = [];
  for (const entry of project.kt02Entries ?? []) {
    if (entry.recordState === 'DELETED' || entry.recordState === 'TRANSFERRED_OUT') continue;
    if (advanceOwnKt02Ids.has(entry.id) || countedKt02Ids.has(entry.id)) continue;
    if (entry.purchaseOrderId && countedPoIds.has(entry.purchaseOrderId)) continue;
    if (isConstructionAdvanceKt02Entry(entry)) continue;
    const combined = `${entry.vendorName || ''} ${entry.workScope || ''} ${entry.note || ''} ${
      entry.category || ''
    }`;
    if (!hasSiteAdvancePaymentText(combined)) continue;

    const paidFromInst = (entry.installments ?? []).reduce(
      (s, i) => s + (Number(i.amount) || 0),
      0
    );
    const preTax = Math.max(0, Number(entry.preTaxAmount) || 0) + (Number(entry.variationAmount) || 0);
    const grossFromPreTax = Math.max(
      0,
      Math.round(
        preTax * (1 + ((Number(entry.vatPercent) || 0) + (Number(entry.tncnPercent) || 0)) / 100)
      )
    );
    const amount = Math.round(
      paidFromInst > 0
        ? paidFromInst
        : entry.settledAmount > 0
        ? entry.settledAmount
        : grossFromPreTax
    );
    if (amount <= 0) continue;

    const match = belongsToThisAdvance(undefined, entry.createdById);
    if (!match.matched) continue;
    linkedKt02WithMeta.push({ entry, amount, autoLinked: match.autoLinked });
  }

  const linkedPoItems: AdvanceReconciliationSummary['linkedPoItems'] = [
    ...linkedPosWithMeta.map(({ po, autoLinked }) => {
      const fin = computePoFinancials(po);
      return {
        id: po.id,
        source: 'PO' as const,
        label: `PO ${formatPoDisplayNumber(po.poNumber, po.revision)} — ${po.workScope}`,
        partnerName: po.partnerName,
        amount: fin.totalAmount,
        statusLabel:
          po.status === 'COMPLETED'
            ? 'PO đã hoàn thành'
            : po.poStage === 'PR'
            ? 'Đề xuất PO tạm ứng'
            : 'PO đang xử lý',
        date: po.poDate,
        autoLinked,
      };
    }),
    ...approvedLinkedProposalsWithMeta.map(({ proposal: p, autoLinked }) => ({
      id: p.id,
      source: 'PROPOSAL' as const,
      label: `PM đã duyệt trừ tạm ứng — ${p.workScope}`,
      partnerName: p.partnerName,
      amount: Math.max(0, Math.round(Number(p.amount) || 0)),
      statusLabel: 'Chờ Purchasing lập PO lưu hồ sơ (Không lập ĐNTT)',
      date: p.createdAt?.slice(0, 10),
      autoLinked,
    })),
    ...linkedExpensesWithMeta.map(({ exp, amount, autoLinked }) => ({
      id: exp.id,
      source: 'EXPENSE' as const,
      label: exp.description || exp.category || 'Khoản chi tạm ứng công trường',
      partnerName: exp.recipientName || exp.enteredBy || 'Chi phí công trường',
      amount,
      statusLabel: 'Khoản chi thanh toán từ Tạm ứng công trường',
      date: exp.date,
      autoLinked,
    })),
    ...linkedKt02WithMeta.map(({ entry, amount, autoLinked }) => ({
      id: entry.id,
      source: 'KT02' as const,
      label: entry.workScope || entry.category || 'Hạng mục KT-02 tạm ứng',
      partnerName: entry.vendorName || 'Công trường',
      amount,
      statusLabel: 'Hạng mục KT-02 chi từ Tạm ứng công trường',
      date: entry.createdAt?.slice(0, 10),
      autoLinked,
    })),
  ];

  const linkedPoSpent = linkedPoItems.reduce((sum, item) => sum + item.amount, 0);
  const totalActualSpent = linkedPoSpent + manualSpentAmount;
  const difference = disbursedAmount - totalActualSpent;

  return {
    disbursedAmount,
    linkedPoItems,
    linkedPoSpent,
    manualSpentAmount,
    expenseItemsTotal,
    expenseItemsCount: rawExpenseItems.length,
    totalActualSpent,
    difference,
    surplusAmount: difference > 0 ? difference : 0,
    overageAmount: difference < 0 ? Math.abs(difference) : 0,
  };
}

export function createFieldPoProposal(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'> & { signatureUrl?: string },
  payload: CreateFieldPoProposalPayload,
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  if (!canCreateFieldPoProposal(actor as UserAccount, project)) {
    return { ok: false, error: 'Bạn không có quyền gửi đề xuất Tổ thợ / Vật tư ngoài cho dự án này.' };
  }
  if (payload.targetType !== 'LABOR' && payload.targetType !== 'SUPPLIER') {
    return {
      ok: false,
      error: 'Giám sát chỉ được đề xuất Tổ thợ / Nhân công hoặc Cửa hàng bán vật tư (không bao gồm Nhà thầu phụ).',
    };
  }
  if (!payload.partnerName.trim()) {
    return { ok: false, error: 'Vui lòng nhập Tên tổ thợ hoặc Tên cửa hàng bán vật tư.' };
  }

  let computedLabor:
    | { items: LaborWorkItem[]; totalNet: number; tncnTax: number; totalGross: number }
    | undefined;
  if (
    payload.targetType === 'LABOR' &&
    Array.isArray(payload.laborWorkItems) &&
    payload.laborWorkItems.length > 0
  ) {
    computedLabor = calculateLaborNetToGross(payload.laborWorkItems);
  }

  const effectiveWorkScope =
    payload.workScope.trim() ||
    (computedLabor ? buildWorkScopeSummaryFromLaborItems(computedLabor.items) : '');
  if (!effectiveWorkScope) {
    return { ok: false, error: 'Vui lòng nhập Nội dung công việc / Hạng mục vật tư.' };
  }
  const cleanAmount =
    computedLabor && computedLabor.totalGross > 0
      ? computedLabor.totalGross
      : Math.max(0, Math.round(Number(payload.amount) || 0));
  if (cleanAmount <= 0) {
    return { ok: false, error: 'Giá trị thầu / Giá trị mua phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.phone.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số điện thoại liên hệ.' };
  }
  if (!payload.idCardNumber.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số CCCD.' };
  }
  if (!payload.idCardFrontUrl.trim() || !payload.idCardBackUrl.trim()) {
    return { ok: false, error: 'Vui lòng tải lên đầy đủ Hình ảnh CCCD 2 mặt (Mặt trước & Mặt sau).' };
  }

  let linkedAdvanceId: string | undefined;
  if (payload.isPaidFromAdvance) {
    if (!payload.linkedAdvanceId) {
      return { ok: false, error: 'Vui lòng chọn khoản Tạm ứng công trường đã sử dụng để chi trả.' };
    }
    const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
    const targetAdvance = allAdvances.find((a) => a.id === payload.linkedAdvanceId);
    if (
      !targetAdvance ||
      (targetAdvance.status !== 'DISBURSED_OPEN' &&
        targetAdvance.status !== 'SETTLEMENT_SUBMITTED')
    ) {
      return {
        ok: false,
        error: 'Khoản tạm ứng được chọn chưa được Kế toán giải ngân hoặc đã quyết toán xong.',
      };
    }
    linkedAdvanceId = targetAdvance.id;
  }

  const isPmDirectSubmit =
    actor.role === 'PM' || actor.role === 'PROJECT_DIRECTOR' || actor.role === 'SUPER_ADMIN';

  const initialHistory: FieldPoProposalHistoryEntry[] = [
    {
      at: nowIso,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: isPmDirectSubmit ? 'PM_APPROVED' : 'SUBMITTED',
      note: isPmDirectSubmit
        ? payload.isPaidFromAdvance
          ? 'PM trực tiếp gửi đề xuất (Chi từ tạm ứng) — Tự động duyệt & chuyển thẳng Purchasing'
          : 'PM trực tiếp gửi đề xuất (Nguồn tiền mới) — Tự động duyệt & chuyển thẳng Purchasing'
        : payload.isPaidFromAdvance
        ? 'Giám sát gửi đề xuất (Chi từ tạm ứng công trường) — Chờ PM phê duyệt'
        : 'Giám sát gửi đề xuất (Nguồn tiền mới) — Chờ PM phê duyệt',
    },
  ];

  const created: FieldPoProposal = {
    id: `fpo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    projectId: project.id,
    targetType: payload.targetType,
    partnerName: payload.partnerName.trim(),
    partnerDob: payload.partnerDob?.trim() || undefined,
    partnerAddress: payload.partnerAddress?.trim() || undefined,
    workScope: effectiveWorkScope,
    amount: cleanAmount,
    phone: payload.phone.trim(),
    idCardNumber: payload.idCardNumber.trim(),
    idCardDate: payload.idCardDate?.trim() || undefined,
    idCardPlace: payload.idCardPlace?.trim() || undefined,
    idCardFrontUrl: payload.idCardFrontUrl.trim(),
    idCardFrontName: payload.idCardFrontName,
    idCardBackUrl: payload.idCardBackUrl.trim(),
    idCardBackName: payload.idCardBackName,
    quotationUrl: payload.quotationUrl?.trim() || undefined,
    quotationName: payload.quotationName?.trim() || undefined,
    bankAccountNumber: payload.bankAccountNumber?.trim() || undefined,
    bankAccountHolder:
      payload.bankAccountHolder?.trim() ||
      (payload.targetType === 'LABOR' ? payload.partnerName.trim() : undefined),
    bankName: payload.bankName?.trim() || undefined,
    laborWorkItems: computedLabor?.items,
    laborTotalNet: computedLabor?.totalNet,
    laborTncnTax: computedLabor?.tncnTax,
    laborTotalGross: computedLabor?.totalGross,
    hasInvoice: payload.targetType === 'LABOR' ? false : Boolean(payload.hasInvoice),
    isPaidFromAdvance: Boolean(payload.isPaidFromAdvance),
    linkedAdvanceId,
    // Nếu chính PM/GĐDA gửi -> tự động duyệt 1 lần & chuyển thẳng Purchasing kèm chữ ký PM
    // Nếu Giám sát gửi -> chờ PM phê duyệt trước khi sang Purchasing
    status: isPmDirectSubmit ? 'PENDING_PURCHASING' : 'PENDING_PM_APPROVAL',
    ...(isPmDirectSubmit
      ? {
          pmApproved: true,
          pmSignatureUrl: actor.signatureUrl || undefined,
          pmReviewedById: actor.id,
          pmReviewedByName: actor.name,
          pmReviewedAt: nowIso,
          pmAdvanceDecision: payload.isPaidFromAdvance
            ? ('APPROVED_ADVANCE' as const)
            : undefined,
        }
      : {}),
    history: initialHistory,
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: created,
    proposals: [created, ...(project.fieldPoProposals ?? [])],
  };
}

export type PmFieldProposalReviewDecision =
  | 'APPROVE'
  | 'APPROVE_REDIRECT_NEW_FUND'
  | 'REQUEST_REVISION';

/**
 * PM phụ trách chính (hoặc Giám đốc / GĐDA) phê duyệt đề xuất Tổ thợ / Vật tư ngoài
 * để chuyển sang Purchasing / Kế toán lập PO, HOẶC yêu cầu Giám sát chỉnh sửa lại.
 */
export function reviewFieldPoProposalByPm(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'> & { signatureUrl?: string },
  proposalId: string,
  decision: PmFieldProposalReviewDecision,
  note = '',
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  if (!canApproveSiteAdvance(actor as UserAccount, project)) {
    return {
      ok: false,
      error:
        'Chỉ PM phụ trách dự án hoặc cấp Giám đốc / GĐDA mới có quyền phê duyệt hoặc yêu cầu sửa đề xuất công trường.',
    };
  }
  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu đề xuất cần xử lý.' };
  }
  if (!isFieldProposalWaitingPmApproval(existing.status)) {
    return {
      ok: false,
      error: 'Phiếu đề xuất này không ở trạng thái chờ PM phê duyệt.',
    };
  }

  const cleanNote = note.trim();
  const prevHistory = existing.history ?? [];

  if (decision === 'REQUEST_REVISION') {
    if (!cleanNote) {
      return {
        ok: false,
        error: 'Vui lòng nhập nội dung lý do yêu cầu Giám sát chỉnh sửa / từ chối.',
      };
    }
    const updated: FieldPoProposal = {
      ...existing,
      status: 'PM_REVISION_REQUESTED',
      pmReviewedById: actor.id,
      pmReviewedByName: actor.name,
      pmReviewedAt: nowIso,
      pmRevisionReason: cleanNote,
      pmReviewNote: cleanNote,
      history: [
        ...prevHistory,
        {
          at: nowIso,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'PM_REQUESTED_REVISION',
          note: cleanNote,
        },
      ],
      updatedAt: nowIso,
    };
    return {
      ok: true,
      proposal: updated,
      proposals: (project.fieldPoProposals ?? []).map((p) =>
        p.id === proposalId ? updated : p
      ),
    };
  }

  if (decision === 'APPROVE_REDIRECT_NEW_FUND') {
    const updated: FieldPoProposal = {
      ...existing,
      status: 'PENDING_PURCHASING',
      isPaidFromAdvance: false,
      linkedAdvanceId: undefined,
      pmApproved: true,
      pmSignatureUrl: actor.signatureUrl || undefined,
      pmReviewedById: actor.id,
      pmReviewedByName: actor.name,
      pmReviewedAt: nowIso,
      pmReviewNote: cleanNote || undefined,
      pmRevisionReason: undefined,
      pmAdvanceDecision: 'REDIRECTED_TO_NEW_FUND',
      pmAdvanceReviewedById: actor.id,
      pmAdvanceReviewedByName: actor.name,
      pmAdvanceReviewedAt: nowIso,
      pmAdvanceNote: cleanNote || undefined,
      history: [
        ...prevHistory,
        {
          at: nowIso,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'PM_APPROVED_REDIRECT_NEW_FUND',
          note: cleanNote || 'PM duyệt chuyển sang Nguồn tiền mới (Lập PO & ĐNTT)',
        },
      ],
      updatedAt: nowIso,
    };
    return {
      ok: true,
      proposal: updated,
      proposals: (project.fieldPoProposals ?? []).map((p) =>
        p.id === proposalId ? updated : p
      ),
    };
  }

  // APPROVE (giữ nguyên nguồn chi: nếu Chi từ tạm ứng thì APPROVED_ADVANCE, nếu Nguồn mới thì đi PO & ĐNTT)
  const updated: FieldPoProposal = {
    ...existing,
    status: 'PENDING_PURCHASING',
    pmApproved: true,
    pmSignatureUrl: actor.signatureUrl || undefined,
    pmReviewedById: actor.id,
    pmReviewedByName: actor.name,
    pmReviewedAt: nowIso,
    pmReviewNote: cleanNote || undefined,
    pmRevisionReason: undefined,
    pmAdvanceDecision: existing.isPaidFromAdvance ? 'APPROVED_ADVANCE' : existing.pmAdvanceDecision,
    pmAdvanceReviewedById: existing.isPaidFromAdvance ? actor.id : existing.pmAdvanceReviewedById,
    pmAdvanceReviewedByName: existing.isPaidFromAdvance ? actor.name : existing.pmAdvanceReviewedByName,
    pmAdvanceReviewedAt: existing.isPaidFromAdvance ? nowIso : existing.pmAdvanceReviewedAt,
    pmAdvanceNote: existing.isPaidFromAdvance ? cleanNote || undefined : existing.pmAdvanceNote,
    history: [
      ...prevHistory,
      {
        at: nowIso,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'PM_APPROVED',
        note:
          cleanNote ||
          (existing.isPaidFromAdvance
            ? 'PM duyệt trừ tạm ứng — Chuyển Purchasing lập PO lưu hồ sơ'
            : 'PM phê duyệt — Chuyển Purchasing lập PO & ĐNTT'),
      },
    ],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: updated,
    proposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updated : p
    ),
  };
}

/**
 * PM phụ trách chính (hoặc Giám đốc / GĐDA) duyệt trừ quỹ Tạm ứng công trường
 * hoặc từ chối dùng quỹ tạm ứng để chuyển thẳng sang Purchasing lập PO & ĐNTT (Nguồn mới).
 * Tương thích cả PENDING_PM_APPROVAL lẫn PENDING_PM_ADVANCE_APPROVAL cũ trên Supabase.
 */
export function reviewFieldPoProposalAdvanceByPm(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  proposalId: string,
  decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
  note = '',
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  return reviewFieldPoProposalByPm(
    project,
    actor,
    proposalId,
    decision === 'APPROVE_ADVANCE' ? 'APPROVE' : 'APPROVE_REDIRECT_NEW_FUND',
    note,
    nowIso
  );
}

/**
 * Purchasing (hoặc Kế toán kiêm nhiệm / Giám đốc) yêu cầu Giám sát & PM BỔ SUNG thông tin cho phiếu đề xuất.
 */
export function requestFieldPoProposalSupplement(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  proposalId: string,
  missingFields: string[],
  note: string,
  users?: UserAccount[],
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  const canRequest =
    actor.role === 'PURCHASING' ||
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    (actor.role === 'ACCOUNTANT' && isAccountantPoDelegated(project, users));

  if (!canRequest) {
    return {
      ok: false,
      error:
        'Chỉ Purchasing, Kế toán kiêm nhiệm hoặc Giám đốc mới được gửi yêu cầu BỔ SUNG thông tin.',
    };
  }

  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu đề xuất cần bổ sung.' };
  }
  if (existing.status === 'PO_CREATED') {
    return { ok: false, error: 'Đề xuất này đã lập PO, hãy thao tác BỔ SUNG trực tiếp trên PO.' };
  }

  const cleanFields = Array.from(
    new Set(missingFields.map((f) => f.trim()).filter(Boolean))
  );
  const cleanNote = note.trim();
  if (cleanFields.length === 0 && !cleanNote) {
    return {
      ok: false,
      error: 'Vui lòng chọn ít nhất 1 mục cần bổ sung hoặc nhập ghi chú yêu cầu.',
    };
  }

  const prevHistory = existing.history ?? [];
  const updated: FieldPoProposal = {
    ...existing,
    status: 'NEEDS_SUPPLEMENT',
    missingFields: cleanFields,
    supplementNote: cleanNote || undefined,
    supplementRequestedBy: actor.name,
    supplementRequestedAt: nowIso,
    history: [
      ...prevHistory,
      {
        at: nowIso,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'PURCHASING_REQUESTED_SUPPLEMENT',
        note: [
          cleanFields.length > 0 ? `Mục thiếu: ${cleanFields.join(', ')}` : '',
          cleanNote,
        ]
          .filter(Boolean)
          .join(' — '),
      },
    ],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: updated,
    proposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updated : p
    ),
  };
}

/**
 * Giám sát (hoặc PM phụ trách / Giám đốc) chỉnh sửa & GỬI LẠI phiếu đề xuất sau khi bị PM yêu cầu sửa hoặc Purchasing yêu cầu BỔ SUNG.
 * - Nếu gửi lại sau Purchasing BỔ SUNG (`NEEDS_SUPPLEMENT`) -> chuyển thẳng lại `PENDING_PURCHASING`.
 * - Nếu gửi lại sau PM yêu cầu sửa (`PM_REVISION_REQUESTED` / `REJECTED`) -> chuyển về `PENDING_PM_APPROVAL`.
 */
export function resubmitFieldPoProposal(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'> & Partial<Pick<UserAccount, 'signatureUrl'>>,
  proposalId: string,
  payload: CreateFieldPoProposalPayload,
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy phiếu đề xuất cần chỉnh sửa.' };
  }

  const canResubmit =
    existing.createdById === actor.id ||
    project.leadPmId === actor.id ||
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'PROJECT_DIRECTOR';
  if (!canResubmit) {
    return {
      ok: false,
      error: 'Bạn không có quyền chỉnh sửa & gửi lại phiếu đề xuất này.',
    };
  }

  if (existing.status === 'PO_CREATED') {
    return { ok: false, error: 'Đề xuất này đã được lập PO, không thể gửi lại.' };
  }

  if (payload.targetType !== 'LABOR' && payload.targetType !== 'SUPPLIER') {
    return {
      ok: false,
      error: 'Chỉ được đề xuất Tổ thợ / Nhân công hoặc Cửa hàng bán vật tư.',
    };
  }
  if (!payload.partnerName.trim()) {
    return { ok: false, error: 'Vui lòng nhập Tên tổ thợ hoặc Tên cửa hàng bán vật tư.' };
  }

  let computedLabor:
    | { items: LaborWorkItem[]; totalNet: number; tncnTax: number; totalGross: number }
    | undefined;
  if (
    payload.targetType === 'LABOR' &&
    Array.isArray(payload.laborWorkItems) &&
    payload.laborWorkItems.length > 0
  ) {
    computedLabor = calculateLaborNetToGross(payload.laborWorkItems);
  }

  const effectiveWorkScope =
    payload.workScope.trim() ||
    (computedLabor ? buildWorkScopeSummaryFromLaborItems(computedLabor.items) : '');
  if (!effectiveWorkScope) {
    return { ok: false, error: 'Vui lòng nhập Nội dung công việc / Hạng mục vật tư.' };
  }
  const cleanAmount =
    computedLabor && computedLabor.totalGross > 0
      ? computedLabor.totalGross
      : Math.max(0, Math.round(Number(payload.amount) || 0));
  if (cleanAmount <= 0) {
    return { ok: false, error: 'Giá trị thầu / Giá trị mua phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.phone.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số điện thoại liên hệ.' };
  }
  if (!payload.idCardNumber.trim()) {
    return { ok: false, error: 'Vui lòng nhập Số CCCD.' };
  }
  if (!payload.idCardFrontUrl.trim() || !payload.idCardBackUrl.trim()) {
    return { ok: false, error: 'Vui lòng tải lên đầy đủ Hình ảnh CCCD 2 mặt (Mặt trước & Mặt sau).' };
  }

  let linkedAdvanceId: string | undefined;
  if (payload.isPaidFromAdvance) {
    if (!payload.linkedAdvanceId) {
      return { ok: false, error: 'Vui lòng chọn khoản Tạm ứng công trường đã sử dụng để chi trả.' };
    }
    const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
    const targetAdvance = allAdvances.find((a) => a.id === payload.linkedAdvanceId);
    if (
      !targetAdvance ||
      (targetAdvance.status !== 'DISBURSED_OPEN' &&
        targetAdvance.status !== 'SETTLEMENT_SUBMITTED')
    ) {
      return {
        ok: false,
        error: 'Khoản tạm ứng được chọn chưa được Kế toán giải ngân hoặc đã quyết toán xong.',
      };
    }
    linkedAdvanceId = targetAdvance.id;
  }

  const wasSupplement = existing.status === 'NEEDS_SUPPLEMENT';
  const isPmDirectResubmit =
    actor.role === 'PM' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    actor.role === 'SUPER_ADMIN';
  const nextStatus: FieldPoProposalStatus =
    wasSupplement || isPmDirectResubmit
      ? 'PENDING_PURCHASING'
      : 'PENDING_PM_APPROVAL';
  const prevHistory = existing.history ?? [];

  const updated: FieldPoProposal = {
    ...existing,
    targetType: payload.targetType,
    partnerName: payload.partnerName.trim(),
    partnerDob: payload.partnerDob?.trim() || undefined,
    partnerAddress: payload.partnerAddress?.trim() || undefined,
    workScope: effectiveWorkScope,
    amount: cleanAmount,
    phone: payload.phone.trim(),
    idCardNumber: payload.idCardNumber.trim(),
    idCardDate: payload.idCardDate?.trim() || undefined,
    idCardPlace: payload.idCardPlace?.trim() || undefined,
    idCardFrontUrl: payload.idCardFrontUrl.trim(),
    idCardFrontName: payload.idCardFrontName,
    idCardBackUrl: payload.idCardBackUrl.trim(),
    idCardBackName: payload.idCardBackName,
    quotationUrl: payload.quotationUrl?.trim() || existing.quotationUrl,
    quotationName: payload.quotationName?.trim() || existing.quotationName,
    bankAccountNumber: payload.bankAccountNumber?.trim() || undefined,
    bankAccountHolder:
      payload.bankAccountHolder?.trim() ||
      (payload.targetType === 'LABOR' ? payload.partnerName.trim() : undefined),
    bankName: payload.bankName?.trim() || undefined,
    laborWorkItems: computedLabor?.items,
    laborTotalNet: computedLabor?.totalNet,
    laborTncnTax: computedLabor?.tncnTax,
    laborTotalGross: computedLabor?.totalGross,
    hasInvoice: payload.targetType === 'LABOR' ? false : Boolean(payload.hasInvoice),
    isPaidFromAdvance: Boolean(payload.isPaidFromAdvance),
    linkedAdvanceId,
    status: nextStatus,
    ...(isPmDirectResubmit
      ? {
          pmApproved: true,
          pmSignatureUrl: actor.signatureUrl || existing.pmSignatureUrl || undefined,
          pmReviewedById: actor.id,
          pmReviewedByName: actor.name,
          pmReviewedAt: nowIso,
        }
      : {}),
    pmRevisionReason: wasSupplement ? existing.pmRevisionReason : undefined,
    rejectionReason: undefined,
    missingFields: wasSupplement ? [] : existing.missingFields,
    supplementNote: wasSupplement ? undefined : existing.supplementNote,
    supplementedAt: wasSupplement ? nowIso : existing.supplementedAt,
    supplementedByName: wasSupplement ? actor.name : existing.supplementedByName,
    history: [
      ...prevHistory,
      {
        at: nowIso,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: wasSupplement
          ? 'SUPPLEMENTED_RESUBMITTED'
          : isPmDirectResubmit
          ? 'PM_DIRECT_SUBMITTED'
          : 'RESUBMITTED_TO_PM',
        note: wasSupplement
          ? `${actor.name} đã bổ sung đủ thông tin và gửi lại Purchasing`
          : isPmDirectResubmit
          ? `${actor.name} đã chỉnh sửa, duyệt kỹ thuật & gửi thẳng Purchasing`
          : `${actor.name} đã chỉnh sửa đề xuất và gửi lại PM phê duyệt`,
      },
    ],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: updated,
    proposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updated : p
    ),
  };
}

export function markFieldPoProposalLinkedToPo(
  proposals: FieldPoProposal[],
  proposalId: string,
  po: PurchaseOrder,
  nowIso = new Date().toISOString()
): FieldPoProposal[] {
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  return proposals.map((p) =>
    p.id === proposalId
      ? {
          ...p,
          status: 'PO_CREATED',
          linkedPoId: po.id,
          linkedPoNumberDisplay: poDisplay,
          history: [
            ...(p.history ?? []),
            {
              at: nowIso,
              actorName: po.createdByName || 'Purchasing',
              actorRole: 'PURCHASING' as const,
              action: 'PO_CREATED',
              note: `Đã lập Đơn đặt hàng ${poDisplay}`,
            },
          ],
          updatedAt: nowIso,
        }
      : p
  );
}

export function rejectFieldPoProposal(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  proposalId: string,
  reason: string,
  nowIso = new Date().toISOString()
): FieldPoProposalMutationResult {
  if (!canManagePurchaseOrders(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Purchasing hoặc cấp quản lý mới được từ chối đề xuất này.' };
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Vui lòng nhập lý do từ chối đề xuất.' };
  }
  const existing = (project.fieldPoProposals ?? []).find((p) => p.id === proposalId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất cần từ chối.' };
  }
  if (existing.status === 'PO_CREATED') {
    return { ok: false, error: 'Đề xuất này đã được lập PO, không thể từ chối.' };
  }

  const updated: FieldPoProposal = {
    ...existing,
    status: 'REJECTED',
    rejectionReason: cleanReason,
    rejectedByName: actor.name,
    rejectedAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    proposal: updated,
    proposals: (project.fieldPoProposals ?? []).map((p) =>
      p.id === proposalId ? updated : p
    ),
  };
}

export function buildNextAdvanceCode(project: Project): string {
  const count = (project.siteAdvances ?? []).length + 1;
  return `TU-${project.code || 'NK'}-${String(count).padStart(2, '0')}`;
}

export function createSiteAdvanceRequest(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  payload: CreateSiteAdvancePayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canCreateSiteAdvanceRequest(actor as UserAccount, project)) {
    return { ok: false, error: 'Bạn không có quyền gửi đề xuất Tạm ứng công trường cho dự án này.' };
  }
  if (!payload.description.trim()) {
    return { ok: false, error: 'Vui lòng nhập Nội dung chi / Lý do tạm ứng.' };
  }
  const requestedAmount = Math.max(0, Math.round(Number(payload.requestedAmount) || 0));
  if (requestedAmount <= 0) {
    return { ok: false, error: 'Số tiền đề nghị tạm ứng phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.neededDate.trim()) {
    return { ok: false, error: 'Vui lòng chọn Ngày cần chi.' };
  }

  const created: SiteAdvanceRequest = {
    id: `adv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    code: buildNextAdvanceCode(project),
    projectId: project.id,
    description: payload.description.trim(),
    requestedAmount,
    neededDate: payload.neededDate.trim(),
    note: payload.note?.trim() || '',
    requestAttachments: payload.requestAttachments ?? [],
    status: 'PENDING_PM_APPROVAL',
    createdById: actor.id,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: created,
    advances: [created, ...(project.siteAdvances ?? [])],
  };
}

export function reviewSiteAdvanceByPm(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  decision: 'APPROVE' | 'REJECT',
  rejectionReason = '',
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canApproveSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Chỉ huy trưởng / PM phụ trách hoặc cấp Giám đốc mới được duyệt đề xuất tạm ứng.' };
  }
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất tạm ứng.' };
  }
  if (existing.status !== 'PENDING_PM_APPROVAL') {
    return { ok: false, error: 'Đề xuất tạm ứng này không ở trạng thái chờ PM phê duyệt.' };
  }
  if (decision === 'REJECT' && !rejectionReason.trim()) {
    return { ok: false, error: 'Vui lòng nhập lý do từ chối đề xuất tạm ứng.' };
  }

  const updated: SiteAdvanceRequest = {
    ...existing,
    status: decision === 'APPROVE' ? 'APPROVED_WAITING_ACCOUNTANT' : 'REJECTED_BY_PM',
    pmReviewedById: actor.id,
    pmReviewedByName: actor.name,
    pmReviewedAt: nowIso,
    pmRejectionReason: decision === 'REJECT' ? rejectionReason.trim() : undefined,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function accountantDisburseSiteAdvance(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  payload: DisburseSiteAdvancePayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  if (!canDisburseOrReconcileSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới được xác nhận chi tiền tạm ứng.' };
  }
  const existing = (project.siteAdvances ?? []).find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy đề xuất tạm ứng.' };
  }
  if (existing.status !== 'APPROVED_WAITING_ACCOUNTANT') {
    return { ok: false, error: 'Đề xuất tạm ứng chưa được PM phê duyệt hoặc đã giải ngân trước đó.' };
  }
  const disbursedAmount = Math.max(0, Math.round(Number(payload.disbursedAmount) || 0));
  if (disbursedAmount <= 0) {
    return { ok: false, error: 'Số tiền thực tế tạm ứng phải lớn hơn 0 VNĐ.' };
  }
  if (!payload.disbursedDate.trim()) {
    return { ok: false, error: 'Vui lòng chọn Ngày chi tạm ứng.' };
  }

  const updated: SiteAdvanceRequest = {
    ...existing,
    status: 'DISBURSED_OPEN',
    disbursedAmount,
    disbursedDate: payload.disbursedDate.trim(),
    disbursedVoucherNumber: payload.voucherNumber?.trim() || '',
    disbursedVoucherUrl: payload.voucherUrl,
    disbursedVoucherName: payload.voucherName,
    disbursedById: actor.id,
    disbursedByName: actor.name,
    disbursedAt: nowIso,
    manualSpentAmount: existing.manualSpentAmount ?? 0,
    reconciliationAction: 'NONE',
    linkedExpenseId: existing.linkedExpenseId || `exp-adv-${existing.id}`,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: (project.siteAdvances ?? []).map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function submitSiteAdvanceSettlement(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  payload: SubmitSiteAdvanceSettlementPayload,
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const existing = allAdvances.find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản tạm ứng cần hoàn ứng.' };
  }
  const isOwner = existing.createdById === actor.id || existing.holderName === actor.name;
  const isManager =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'ACCOUNTANT' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    (actor.role === 'PM' && project.leadPmId === actor.id);
  const isSiteSupOnSynced =
    actor.role === 'SITE_SUPERVISOR' && Boolean(existing.isAutoSyncedFromExpense);
  if (!isOwner && !isManager && !isSiteSupOnSynced) {
    return { ok: false, error: 'Chỉ Giám sát lập tạm ứng hoặc cấp quản lý mới được gửi hồ sơ hoàn ứng.' };
  }
  if (
    existing.status !== 'DISBURSED_OPEN' &&
    existing.status !== 'SETTLEMENT_SUBMITTED'
  ) {
    return { ok: false, error: 'Khoản tạm ứng chưa giải ngân hoặc đã hoàn ứng tất toán.' };
  }

  const normalizedExpenseItems: SiteAdvanceExpenseLineItem[] | undefined = Array.isArray(
    payload.expenseItems
  )
    ? payload.expenseItems
        .filter(
          (row) =>
            (row.description && row.description.trim().length > 0) ||
            (Number(row.amount) || 0) > 0 ||
            Boolean(row.receiptUrl)
        )
        .map((row) => ({
          id: row.id || `adv-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: row.date || nowIso.slice(0, 10),
          description: (row.description || '').trim() || 'Khoản chi lẻ công trường',
          amount: Math.max(0, Math.round(Number(row.amount) || 0)),
          receiptUrl: row.receiptUrl,
          receiptName: row.receiptName,
          aiExtracted: row.aiExtracted,
        }))
    : existing.expenseItems;

  const computedItemsSum = (normalizedExpenseItems ?? []).reduce(
    (sum, item) => sum + item.amount,
    0
  );
  const hasExpenseItems = Array.isArray(normalizedExpenseItems) && normalizedExpenseItems.length > 0;
  const manualSpentAmount = hasExpenseItems
    ? computedItemsSum
    : Math.max(
        0,
        Math.round(Number(payload.manualSpentAmount) || Number(existing.manualSpentAmount) || 0)
      );
  const nextAttachments = payload.attachments ?? [];
  const hasAnyRowReceipt = (normalizedExpenseItems ?? []).some((row) => Boolean(row.receiptUrl));
  const nextCandidate: SiteAdvanceRequest = {
    ...existing,
    manualSpentAmount,
    expenseItems: normalizedExpenseItems,
    settlementNote: payload.note?.trim() || '',
    settlementAttachments: nextAttachments,
  };
  const summary = computeAdvanceReconciliation(nextCandidate, project);
  if (
    summary.totalActualSpent > 0 &&
    nextAttachments.length === 0 &&
    !hasAnyRowReceipt &&
    summary.linkedPoItems.length === 0
  ) {
    return {
      ok: false,
      error: 'Vui lòng tải lên ít nhất 1 ảnh hóa đơn / chứng từ chi tiêu thực tế để hoàn ứng.',
    };
  }

  const updated: SiteAdvanceRequest = {
    ...nextCandidate,
    status: 'SETTLEMENT_SUBMITTED',
    settlementSubmittedAt: nowIso,
    settlementSubmittedByName: actor.name,
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
  };
}

/**
 * Lưu tự động / lưu nháp Bảng kê chi lẻ hoàn ứng công trường vào Supabase mà không thay đổi trạng thái hồ sơ.
 * Lưu giữ toàn bộ dòng (kể cả dòng chưa có hóa đơn) và luôn đồng bộ manualSpentAmount = tổng chính xác của expenseItems (0 khi 0 dòng).
 */
export function saveSiteAdvanceExpenseDraft(
  project: Project,
  actor: UserAccount,
  advanceId: string,
  payload: SubmitSiteAdvanceSettlementPayload,
  nowIso = new Date().toISOString()
): { ok: boolean; error?: string; advance?: SiteAdvanceRequest; advances?: SiteAdvanceRequest[] } {
  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const existing = allAdvances.find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản tạm ứng công trường.' };
  }

  const isOwner = existing.createdById === actor.id || existing.holderName === actor.name;
  const isManager =
    actor.role === 'SUPER_ADMIN' ||
    actor.role === 'ACCOUNTANT' ||
    actor.role === 'PROJECT_DIRECTOR' ||
    (actor.role === 'PM' && project.leadPmId === actor.id);
  const isSiteSupOnSynced =
    actor.role === 'SITE_SUPERVISOR' && Boolean(existing.isAutoSyncedFromExpense);
  if (!isOwner && !isManager && !isSiteSupOnSynced) {
    return { ok: false, error: 'Bạn không có quyền lưu bảng kê chi lẻ của khoản tạm ứng này.' };
  }
  if (
    existing.status !== 'DISBURSED_OPEN' &&
    existing.status !== 'SETTLEMENT_SUBMITTED'
  ) {
    return { ok: false, error: 'Khoản tạm ứng chưa giải ngân hoặc đã tất toán.' };
  }

  const rawItems = Array.isArray(payload.expenseItems) ? payload.expenseItems : [];
  const normalizedExpenseItems: SiteAdvanceExpenseLineItem[] = rawItems.map((row) => ({
    id: row.id || `adv-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    date: row.date || nowIso.slice(0, 10),
    description: row.description ?? '',
    amount: Math.max(0, Math.round(Number(row.amount) || 0)),
    receiptUrl: row.receiptUrl,
    receiptName: row.receiptName,
    aiExtracted: row.aiExtracted,
  }));

  const computedItemsSum = normalizedExpenseItems.reduce((sum, item) => sum + item.amount, 0);

  const updated: SiteAdvanceRequest = {
    ...existing,
    expenseItems: normalizedExpenseItems,
    manualSpentAmount: computedItemsSum,
    settlementNote: payload.note ?? existing.settlementNote ?? '',
    settlementAttachments: payload.attachments ?? existing.settlementAttachments ?? [],
    updatedAt: nowIso,
  };

  return {
    ok: true,
    advance: updated,
    advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
  };
}

export function reconcileSiteAdvanceDifference(
  project: Project,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  advanceId: string,
  action:
    | 'CONFIRM_SURPLUS_RETURNED'
    | 'PM_APPROVE_OVERAGE'
    | 'CONFIRM_OVERAGE_PAID'
    | 'CONFIRM_EXACT_SETTLED',
  note = '',
  nowIso = new Date().toISOString()
): SiteAdvanceMutationResult {
  const allAdvances = syncConstructionAdvancesToSiteAdvances(project);
  const existing = allAdvances.find((a) => a.id === advanceId);
  if (!existing) {
    return { ok: false, error: 'Không tìm thấy khoản tạm ứng.' };
  }
  if (
    existing.status !== 'DISBURSED_OPEN' &&
    existing.status !== 'SETTLEMENT_SUBMITTED'
  ) {
    return { ok: false, error: 'Khoản tạm ứng này chưa giải ngân hoặc đã hoàn ứng xong.' };
  }

  const summary = computeAdvanceReconciliation(existing, project);

  if (action === 'PM_APPROVE_OVERAGE') {
    if (actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        error: 'Chỉ Giám đốc mới có quyền duyệt chi bổ sung phần chi vượt tạm ứng.',
      };
    }
    if (summary.overageAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng này không phát sinh chi vượt.' };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLEMENT_SUBMITTED',
      reconciliationAction: 'OVERAGE_PM_APPROVED',
      overageApprovedById: actor.id,
      overageApprovedByName: actor.name,
      overageApprovedByRole: actor.role,
      overageApprovedAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  if (!canDisburseOrReconcileSiteAdvance(actor as UserAccount, project)) {
    return { ok: false, error: 'Chỉ Kế toán hoặc Giám đốc mới được xác nhận thu hồi / thanh toán hoàn ứng.' };
  }

  if (action === 'CONFIRM_SURPLUS_RETURNED') {
    if (summary.surplusAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng không có tiền thừa cần thu hồi.' };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLED',
      reconciliationAction: 'SURPLUS_RETURNED',
      settledById: actor.id,
      settledByName: actor.name,
      settledAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  if (action === 'CONFIRM_OVERAGE_PAID') {
    if (summary.overageAmount <= 0) {
      return { ok: false, error: 'Khoản tạm ứng không có phần chi vượt cần thanh toán bổ sung.' };
    }
    if (existing.reconciliationAction !== 'OVERAGE_PM_APPROVED') {
      return {
        ok: false,
        error:
          'Cần Giám đốc bấm [Duyệt chi bổ sung] trước khi Kế toán xác nhận [Đã thanh toán bổ sung].',
      };
    }
    const updated: SiteAdvanceRequest = {
      ...existing,
      status: 'SETTLED',
      reconciliationAction: 'OVERAGE_PAID',
      settledById: actor.id,
      settledByName: actor.name,
      settledAt: nowIso,
      reconciliationNote: note.trim() || existing.reconciliationNote,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      advance: updated,
      advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
    };
  }

  // CONFIRM_EXACT_SETTLED
  if (summary.difference !== 0) {
    return { ok: false, error: 'Số tiền tạm ứng và tổng chi thực tế chưa khớp bằng 0.' };
  }
  const updated: SiteAdvanceRequest = {
    ...existing,
    status: 'SETTLED',
    reconciliationAction: 'NONE',
    settledById: actor.id,
    settledByName: actor.name,
    settledAt: nowIso,
    reconciliationNote: note.trim() || existing.reconciliationNote,
    updatedAt: nowIso,
  };
  return {
    ok: true,
    advance: updated,
    advances: allAdvances.map((a) => (a.id === advanceId ? updated : a)),
  };
}

// Verified runtime exports (23 functions):
// accountantDisburseSiteAdvance, buildNextAdvanceCode, computeAdvanceReconciliation,
// createFieldPoProposal, createSiteAdvanceRequest, getDisbursedOpenAdvancesForProject,
// getDisbursedOpenAdvancesForUser, getOpenAdvanceExpenseIds, getOpenAdvanceKt02Ids,
// isConstructionAdvanceExpense, isConstructionAdvanceKt02Entry,
// isFieldProposalReturnedToSupervisor, isFieldProposalWaitingPmApproval,
// markFieldPoProposalLinkedToPo, reconcileSiteAdvanceDifference, rejectFieldPoProposal,
// requestFieldPoProposalSupplement, resubmitFieldPoProposal,
// reviewFieldPoProposalAdvanceByPm, reviewFieldPoProposalByPm, reviewSiteAdvanceByPm,
// submitSiteAdvanceSettlement, syncConstructionAdvancesToSiteAdvances

