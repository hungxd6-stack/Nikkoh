import type {
  DocumentSignatureStamp,
  ExpenseItem,
  FieldPoProposal,
  OtherExpenseDnttData,
  PaymentRequest,
  Project,
  PurchaseOrder,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import {
  buildSignatureStamp,
  isPoSubmittedForApproval,
  isSuperAdminIdentity,
  resolveAutoPmApprovalStamp,
} from './documentApprovals';

function findBestUserByRole(
  users: UserAccount[],
  role: UserAccount['role']
): UserAccount | undefined {
  return (
    users.find((u) => u.role === role && u.status === 'ACTIVE' && Boolean(u.signatureUrl)) ||
    users.find((u) => u.role === role && u.status === 'ACTIVE') ||
    users.find((u) => u.role === role && Boolean(u.signatureUrl)) ||
    users.find((u) => u.role === role)
  );
}

function findProjectPmOrDirector(
  project: Project,
  users: UserAccount[]
): UserAccount | undefined {
  if (project.leadPmId) {
    const pm = users.find((u) => u.id === project.leadPmId && u.role !== 'SUPER_ADMIN');
    if (pm) return pm;
  }
  if (project.directorId) {
    const dir = users.find(
      (u) =>
        u.id === project.directorId &&
        (u.role === 'PROJECT_DIRECTOR' || u.role === 'PM')
    );
    if (dir) return dir;
  }
  for (const memberId of project.teamMemberIds ?? []) {
    const u = users.find(
      (x) => x.id === memberId && (x.role === 'PM' || x.role === 'PROJECT_DIRECTOR')
    );
    if (u) return u;
  }
  return undefined;
}

function sanitizePurchaseOrder(
  project: Project,
  po: PurchaseOrder,
  users: UserAccount[],
  activePurchasing: UserAccount | undefined,
  projectPm: UserAccount | undefined
): { po: PurchaseOrder; changed: boolean } {
  let changed = false;
  let next: PurchaseOrder = po;

  const hasAnyPaid =
    Array.isArray(po.installments) && po.installments.some((inst) => inst.isPaid);
  const isIssuedOrApproved =
    Boolean(po.poIssuedByPurchasing) ||
    po.poStage === 'PO' ||
    isPoSubmittedForApproval(po) ||
    Boolean(po.directorApproval) ||
    hasAnyPaid;

  // 1. Strip SUPER_ADMIN from requesterSignature (NGƯỜI LẬP PO)
  if (
    next.requesterSignature &&
    isSuperAdminIdentity(next.requesterSignature.userId, next.requesterSignature.userName, users)
  ) {
    const restoredStamp: DocumentSignatureStamp | undefined =
      isIssuedOrApproved && activePurchasing
        ? buildSignatureStamp(
            activePurchasing,
            next.requesterSignature.signedAt || next.completedAt || next.createdAt,
            users
          )
        : undefined;
    next = { ...next, requesterSignature: restoredStamp };
    changed = true;
  }

  // 2. Strip SUPER_ADMIN from poIssuedById / poIssuedByName (NGƯỜI LẬP PO)
  if (
    (next.poIssuedById || next.poIssuedByName) &&
    isSuperAdminIdentity(next.poIssuedById, next.poIssuedByName, users)
  ) {
    next = {
      ...next,
      poIssuedById: isIssuedOrApproved && activePurchasing ? activePurchasing.id : undefined,
      poIssuedByName: isIssuedOrApproved && activePurchasing ? activePurchasing.name : undefined,
      poIssuedBySignatureUrl:
        isIssuedOrApproved && activePurchasing ? activePurchasing.signatureUrl : undefined,
    };
    changed = true;
  }

  // 3. Strip SUPER_ADMIN from pmApproval (GIÁM ĐỐC DỰ ÁN / PM)
  if (
    next.pmApproval &&
    isSuperAdminIdentity(next.pmApproval.userId, next.pmApproval.userName, users)
  ) {
    const withoutBadPm: PurchaseOrder = { ...next, pmApproval: undefined };
    const restoredPm =
      resolveAutoPmApprovalStamp(project, withoutBadPm, users, next.pmApproval.signedAt) ||
      (projectPm
        ? buildSignatureStamp(projectPm, next.pmApproval.signedAt || next.createdAt, users)
        : undefined);
    next = { ...next, pmApproval: restoredPm };
    changed = true;
  }

  return { po: next, changed };
}

function sanitizePaymentRequest(
  req: PaymentRequest,
  users: UserAccount[],
  activePurchasing: UserAccount | undefined,
  activeAccountant: UserAccount | undefined,
  projectPm: UserAccount | undefined
): { req: PaymentRequest; changed: boolean } {
  let changed = false;
  let next: PaymentRequest = req;

  const isPaid = next.status === 'PAID';
  const isApprovedOrPaid =
    isPaid ||
    next.status === 'APPROVED_WAITING_PAYMENT' ||
    Boolean(next.directorApproval);
  const isSubmittedOrLater = next.status !== 'DRAFT';

  // 1. Strip SUPER_ADMIN from requesterSignature (NGƯỜI ĐỀ NGHỊ)
  if (
    next.requesterSignature &&
    isSuperAdminIdentity(next.requesterSignature.userId, next.requesterSignature.userName, users)
  ) {
    const restoredReq =
      isSubmittedOrLater && activePurchasing
        ? buildSignatureStamp(
            activePurchasing,
            next.requesterSignature.signedAt || next.completedAt || next.createdAt,
            users
          )
        : undefined;
    next = { ...next, requesterSignature: restoredReq };
    changed = true;
  }

  // 2. Strip SUPER_ADMIN from accountantApproval (PHÒNG KẾ TOÁN)
  if (
    next.accountantApproval &&
    isSuperAdminIdentity(next.accountantApproval.userId, next.accountantApproval.userName, users)
  ) {
    const restoredAcct =
      isApprovedOrPaid && activeAccountant
        ? buildSignatureStamp(
            activeAccountant,
            next.accountantApproval.signedAt || next.accountantApprovedAt || next.paidAt || next.updatedAt,
            users
          )
        : undefined;
    next = { ...next, accountantApproval: restoredAcct };
    changed = true;
  }

  // 3. Strip SUPER_ADMIN from accountantApprovedByName
  if (
    next.accountantApprovedByName &&
    isSuperAdminIdentity(undefined, next.accountantApprovedByName, users)
  ) {
    next = {
      ...next,
      accountantApprovedByName:
        isApprovedOrPaid && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  // 4. Strip SUPER_ADMIN from technicalApproval (PM / Kỹ thuật)
  if (
    next.technicalApproval &&
    isSuperAdminIdentity(next.technicalApproval.userId, next.technicalApproval.userName, users)
  ) {
    const restoredTech = projectPm
      ? buildSignatureStamp(projectPm, next.technicalApproval.signedAt || next.createdAt, users)
      : undefined;
    next = { ...next, technicalApproval: restoredTech };
    changed = true;
  }

  return { req: next, changed };
}

function isPmOrDirectorRole(
  userId: string | undefined,
  userName: string | undefined,
  users: UserAccount[]
): boolean {
  const byId = userId ? users.find((u) => u.id === userId) : undefined;
  if (byId) return byId.role === 'PM' || byId.role === 'PROJECT_DIRECTOR';
  const cleanName = (userName || '').trim().toLowerCase();
  if (!cleanName) return false;
  const byName = users.find((u) => u.name.trim().toLowerCase() === cleanName);
  return Boolean(byName && (byName.role === 'PM' || byName.role === 'PROJECT_DIRECTOR'));
}

function sanitizeOtherExpenseDntt(
  dntt: OtherExpenseDnttData,
  expense: ExpenseItem | undefined,
  users: UserAccount[],
  activeAccountant: UserAccount | undefined
): { dntt: OtherExpenseDnttData; changed: boolean } {
  let changed = false;
  let next: OtherExpenseDnttData = dntt;

  const hasPassedAccountant =
    expense?.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' ||
    expense?.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
    expense?.workflowStatus === 'COMPLETED';
  const isCompleted = expense?.workflowStatus === 'COMPLETED';

  // Strip SUPER_ADMIN from createdById / createdByName (KẾ TOÁN LẬP PHIẾU)
  if (
    (next.createdById || next.createdByName) &&
    isSuperAdminIdentity(next.createdById, next.createdByName, users)
  ) {
    next = {
      ...next,
      createdById: hasPassedAccountant && activeAccountant ? activeAccountant.id : undefined,
      createdByName: hasPassedAccountant && activeAccountant ? activeAccountant.name : '',
    };
    changed = true;
  }

  // Strip SUPER_ADMIN from paidByAccountantName
  if (
    next.paidByAccountantName &&
    isSuperAdminIdentity(undefined, next.paidByAccountantName, users)
  ) {
    next = {
      ...next,
      paidByAccountantName:
        isCompleted && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  // Strip any NON-SUPER_ADMIN (e.g. Trần Hà Trang / Accountant) from approvedByDirectorName (GIÁM ĐỐC DUYỆT)
  if (
    next.approvedByDirectorName &&
    !isSuperAdminIdentity(undefined, next.approvedByDirectorName, users)
  ) {
    next = {
      ...next,
      approvedByDirectorName: undefined,
      approvedByDirectorAt: undefined,
    };
    changed = true;
  }

  return { dntt: next, changed };
}

function sanitizeExpenseItem(
  expense: ExpenseItem,
  users: UserAccount[],
  activeAccountant: UserAccount | undefined,
  _projectPm: UserAccount | undefined
): { expense: ExpenseItem; changed: boolean } {
  let changed = false;
  let next: ExpenseItem = expense;

  const hasPassedAccountant =
    next.workflowStatus === 'PENDING_DIRECTOR_DNTT_APPROVAL' ||
    next.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
    next.workflowStatus === 'COMPLETED';

  const isCompleted = next.workflowStatus === 'COMPLETED';

  // 1. Strip SUPER_ADMIN or non-PM roles (e.g. ACCOUNTANT) from leaderReviewedBy* (GIÁM ĐỐC DỰ ÁN / PM)
  if (
    (next.leaderReviewedById || next.leaderReviewedByName) &&
    isSuperAdminIdentity(next.leaderReviewedById, next.leaderReviewedByName, users)
  ) {
    next = {
      ...next,
      directorDnttApprovedById: next.directorDnttApprovedById || next.leaderReviewedById,
      directorDnttApprovedByName: next.directorDnttApprovedByName || next.leaderReviewedByName,
      directorDnttApprovedAt: next.directorDnttApprovedAt || next.leaderReviewedAt,
      leaderReviewedById: undefined,
      leaderReviewedByName: undefined,
      leaderReviewedAt: undefined,
    };
    changed = true;
  } else if (
    (next.leaderReviewedById || next.leaderReviewedByName) &&
    !isPmOrDirectorRole(next.leaderReviewedById, next.leaderReviewedByName, users)
  ) {
    next = {
      ...next,
      leaderReviewedById: undefined,
      leaderReviewedByName: undefined,
      leaderReviewedAt: undefined,
    };
    changed = true;
  }

  // 2. Strip any NON-SUPER_ADMIN (e.g. Kế toán Trần Hà Trang) from directorDnttApprovedBy* (GIÁM ĐỐC DUYỆT)
  if (
    (next.directorDnttApprovedById || next.directorDnttApprovedByName) &&
    !isSuperAdminIdentity(next.directorDnttApprovedById, next.directorDnttApprovedByName, users)
  ) {
    next = {
      ...next,
      directorDnttApprovedById: undefined,
      directorDnttApprovedByName: undefined,
      directorDnttApprovedAt: undefined,
    };
    changed = true;
  }

  // 3. Strip SUPER_ADMIN from docCheckedByName (KẾ TOÁN)
  if (next.docCheckedByName && isSuperAdminIdentity(undefined, next.docCheckedByName, users)) {
    next = {
      ...next,
      docCheckedByName:
        hasPassedAccountant && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  // 4. Strip SUPER_ADMIN from accountantCompletedBy* (KẾ TOÁN)
  if (
    (next.accountantCompletedById || next.accountantCompletedByName) &&
    isSuperAdminIdentity(next.accountantCompletedById, next.accountantCompletedByName, users)
  ) {
    next = {
      ...next,
      accountantCompletedById:
        isCompleted && activeAccountant ? activeAccountant.id : undefined,
      accountantCompletedByName:
        isCompleted && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  // 5. Clean nested dntt
  if (next.dntt) {
    const cleanDntt = sanitizeOtherExpenseDntt(next.dntt, next, users, activeAccountant);
    if (cleanDntt.changed) {
      next = { ...next, dntt: cleanDntt.dntt };
      changed = true;
    }
  }

  // 6. Nếu đang ở trạng thái APPROVED_WAITING_* (hoặc có ĐNTT ở bước chờ chi) nhưng CHƯA có Giám đốc (SUPER_ADMIN) duyệt hợp lệ
  //    -> Tự động đưa về trạng thái PENDING_DIRECTOR_DNTT_APPROVAL để Giám đốc thấy nút duyệt ngay.
  const hasValidDir =
    (Boolean(next.directorDnttApprovedById || next.directorDnttApprovedByName) &&
      isSuperAdminIdentity(next.directorDnttApprovedById, next.directorDnttApprovedByName, users)) ||
    (Boolean(next.dntt?.approvedByDirectorName) &&
      isSuperAdminIdentity(undefined, next.dntt?.approvedByDirectorName, users));

  if (
    !hasValidDir &&
    (next.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY' ||
      (Boolean(next.dntt) &&
        (next.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
          next.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD')))
  ) {
    next = {
      ...next,
      approvalStatus: 'Chờ duyệt',
      workflowStatus: 'PENDING_DIRECTOR_DNTT_APPROVAL',
    };
    changed = true;
  }

  return { expense: next, changed };
}

function sanitizeFieldPoProposal(
  proposal: FieldPoProposal,
  users: UserAccount[],
  projectPm: UserAccount | undefined
): { proposal: FieldPoProposal; changed: boolean } {
  if (
    (proposal.pmReviewedById || proposal.pmReviewedByName) &&
    isSuperAdminIdentity(proposal.pmReviewedById, proposal.pmReviewedByName, users)
  ) {
    return {
      changed: true,
      proposal: {
        ...proposal,
        pmReviewedById: proposal.pmApproved && projectPm ? projectPm.id : undefined,
        pmReviewedByName: proposal.pmApproved && projectPm ? projectPm.name : undefined,
        pmSignatureUrl: proposal.pmApproved && projectPm ? projectPm.signatureUrl : undefined,
      },
    };
  }
  return { proposal, changed: false };
}

function sanitizeSiteAdvance(
  adv: SiteAdvanceRequest,
  users: UserAccount[],
  activeAccountant: UserAccount | undefined,
  projectPm: UserAccount | undefined
): { adv: SiteAdvanceRequest; changed: boolean } {
  let changed = false;
  let next: SiteAdvanceRequest = adv;

  const isPmApprovedOrLater =
    next.status !== 'PENDING_PM_APPROVAL' && next.status !== 'REJECTED_BY_PM';
  const isDisbursedOrLater =
    next.status === 'DISBURSED_OPEN' ||
    next.status === 'SETTLEMENT_SUBMITTED' ||
    next.status === 'SETTLED';
  const isSettled = next.status === 'SETTLED';

  // 1. Strip SUPER_ADMIN from pmReviewedBy*
  if (
    (next.pmReviewedById || next.pmReviewedByName) &&
    isSuperAdminIdentity(next.pmReviewedById, next.pmReviewedByName, users)
  ) {
    next = {
      ...next,
      pmReviewedById: isPmApprovedOrLater && projectPm ? projectPm.id : undefined,
      pmReviewedByName: isPmApprovedOrLater && projectPm ? projectPm.name : undefined,
    };
    changed = true;
  }

  // 2. Strip SUPER_ADMIN from disbursedBy* (KẾ TOÁN giải ngân tạm ứng)
  if (
    (next.disbursedById || next.disbursedByName) &&
    isSuperAdminIdentity(next.disbursedById, next.disbursedByName, users)
  ) {
    next = {
      ...next,
      disbursedById: isDisbursedOrLater && activeAccountant ? activeAccountant.id : undefined,
      disbursedByName: isDisbursedOrLater && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  // 3. Strip SUPER_ADMIN from settledBy* (KẾ TOÁN tất toán hoàn ứng)
  if (
    (next.settledById || next.settledByName) &&
    isSuperAdminIdentity(next.settledById, next.settledByName, users)
  ) {
    next = {
      ...next,
      settledById: isSettled && activeAccountant ? activeAccountant.id : undefined,
      settledByName: isSettled && activeAccountant ? activeAccountant.name : undefined,
    };
    changed = true;
  }

  return { adv: next, changed };
}

export interface ProjectSignatureSanitizeResult {
  project: Project;
  changed: boolean;
  changedExpenseIds: string[];
}

/**
 * Quét & làm sạch toàn bộ chữ ký chứng từ (PO, ĐNTT PO, ĐNTT Chi phí khác, Tạm ứng/Hoàn ứng, Đề xuất công trường)
 * của 1 dự án (bao gồm cả dự án đang thực hiện và đã hoàn thành COMPLETED):
 * - Gỡ sạch SUPER_ADMIN khỏi các cột không phải GIÁM ĐỐC DUYỆT.
 * - Khôi phục đúng nhân sự theo vai trò thực tế (Purchasing / Kế toán / PM-GĐDA).
 * - Bảo toàn 100% giá trị tiền, lịch sử thanh toán, chứng từ đính kèm và trạng thái nghiệp vụ.
 */
export function sanitizeProjectDocumentSignatures(
  project: Project,
  users: UserAccount[]
): ProjectSignatureSanitizeResult {
  if (!users || users.length === 0) {
    return { project, changed: false, changedExpenseIds: [] };
  }

  const activePurchasing = findBestUserByRole(users, 'PURCHASING');
  const activeAccountant = findBestUserByRole(users, 'ACCOUNTANT');
  const projectPm = findProjectPmOrDirector(project, users);

  let changed = false;
  const changedExpenseIds: string[] = [];

  // 1. Purchase Orders
  let nextPurchaseOrders = project.purchaseOrders;
  if (Array.isArray(project.purchaseOrders) && project.purchaseOrders.length > 0) {
    let poChanged = false;
    const mapped = project.purchaseOrders.map((po) => {
      const r = sanitizePurchaseOrder(project, po, users, activePurchasing, projectPm);
      if (r.changed) poChanged = true;
      return r.po;
    });
    if (poChanged) {
      nextPurchaseOrders = mapped;
      changed = true;
    }
  }

  // 2. Payment Requests (ĐNTT PO)
  let nextPaymentRequests = project.paymentRequests;
  if (Array.isArray(project.paymentRequests) && project.paymentRequests.length > 0) {
    let prChanged = false;
    const mapped = project.paymentRequests.map((req) => {
      const r = sanitizePaymentRequest(
        req,
        users,
        activePurchasing,
        activeAccountant,
        projectPm
      );
      if (r.changed) prChanged = true;
      return r.req;
    });
    if (prChanged) {
      nextPaymentRequests = mapped;
      changed = true;
    }
  }

  // 3. Expenses & nested Other Expense DNTTs
  let nextExpenses = project.expenses;
  if (Array.isArray(project.expenses) && project.expenses.length > 0) {
    let expChanged = false;
    const mapped = project.expenses.map((exp) => {
      const r = sanitizeExpenseItem(exp, users, activeAccountant, projectPm);
      if (r.changed) {
        expChanged = true;
        changedExpenseIds.push(exp.id);
      }
      return r.expense;
    });
    if (expChanged) {
      nextExpenses = mapped;
      changed = true;
    }
  }

  // 4. Project-level otherExpenseDntts map
  let nextOtherExpenseDntts = project.otherExpenseDntts;
  if (project.otherExpenseDntts && Object.keys(project.otherExpenseDntts).length > 0) {
    let dnttMapChanged = false;
    const mappedMap: Record<string, OtherExpenseDnttData> = {};
    for (const [expId, dntt] of Object.entries(project.otherExpenseDntts)) {
      if (!dntt) continue;
      const linkedExp = (nextExpenses ?? []).find((e) => e.id === expId);
      const r = sanitizeOtherExpenseDntt(dntt, linkedExp, users, activeAccountant);
      if (r.changed) dnttMapChanged = true;
      mappedMap[expId] = r.dntt;
    }
    if (dnttMapChanged) {
      nextOtherExpenseDntts = mappedMap;
      changed = true;
    }
  }

  // 5. Field PO Proposals
  let nextFieldProposals = project.fieldPoProposals;
  if (Array.isArray(project.fieldPoProposals) && project.fieldPoProposals.length > 0) {
    let fpChanged = false;
    const mapped = project.fieldPoProposals.map((fp) => {
      const r = sanitizeFieldPoProposal(fp, users, projectPm);
      if (r.changed) fpChanged = true;
      return r.proposal;
    });
    if (fpChanged) {
      nextFieldProposals = mapped;
      changed = true;
    }
  }

  // 6. Site Advances (Tạm ứng / Hoàn ứng công trường)
  let nextSiteAdvances = project.siteAdvances;
  if (Array.isArray(project.siteAdvances) && project.siteAdvances.length > 0) {
    let advChanged = false;
    const mapped = project.siteAdvances.map((adv) => {
      const r = sanitizeSiteAdvance(adv, users, activeAccountant, projectPm);
      if (r.changed) advChanged = true;
      return r.adv;
    });
    if (advChanged) {
      nextSiteAdvances = mapped;
      changed = true;
    }
  }

  if (!changed) {
    return { project, changed: false, changedExpenseIds: [] };
  }

  return {
    changed: true,
    changedExpenseIds,
    project: {
      ...project,
      purchaseOrders: nextPurchaseOrders,
      paymentRequests: nextPaymentRequests,
      expenses: nextExpenses,
      otherExpenseDntts: nextOtherExpenseDntts,
      fieldPoProposals: nextFieldProposals,
      siteAdvances: nextSiteAdvances,
    },
  };
}

export interface AllProjectsSignatureSanitizeResult {
  projects: Project[];
  changedProjects: Array<{ project: Project; changedExpenseIds: string[] }>;
  totalFixedProjects: number;
}

/**
 * Quét & chuẩn hóa toàn bộ chữ ký chứng từ lịch sử trên TẤT CẢ các dự án (bao gồm cả dự án đang làm & COMPLETED).
 */
export function sanitizeAllProjectDocuments(
  projects: Project[],
  users: UserAccount[]
): AllProjectsSignatureSanitizeResult {
  if (!Array.isArray(projects) || projects.length === 0 || !Array.isArray(users) || users.length === 0) {
    return { projects, changedProjects: [], totalFixedProjects: 0 };
  }

  const changedProjects: Array<{ project: Project; changedExpenseIds: string[] }> = [];
  const nextProjects = projects.map((proj) => {
    const res = sanitizeProjectDocumentSignatures(proj, users);
    if (res.changed) {
      changedProjects.push({
        project: res.project,
        changedExpenseIds: res.changedExpenseIds,
      });
    }
    return res.project;
  });

  return {
    projects: nextProjects,
    changedProjects,
    totalFixedProjects: changedProjects.length,
  };
}
