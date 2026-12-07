import assert from 'node:assert/strict';
import test from 'node:test';
import { ExpenseItem, Project, UserAccount } from '../types/nikkoh';
import {
  getTotalExpensesAfterTax,
  isExpenseApproved,
} from './calculations';
import {
  fromChiPhiRowToExpense,
  toChiPhiExpenseRow,
} from './expenseSync';
import { formatVND } from './formatters';
import {
  accountantCheckTh3Docs,
  accountantFinalizeOtherExpense,
  buildDefaultDnttForExpense,
  createThreeFlowExpenseItem,
  deserializeExpenseMetaFromGhiChu,
  directorReviewTh3Dntt,
  generateOtherExpenseDnttNumber,
  getOtherExpenseCompletionRecipients,
  leaderReviewOtherExpense,
  resubmitTh3DocsByProposer,
  saveOtherExpenseDnttDraft,
  serializeExpenseMetaToGhiChu,
} from './otherExpenses';
import { evaluateExpensesTabAlerts } from './projectAlerts';
import { normalizeLegacyProject } from './questBoard';

function mkUser(
  id: string,
  name: string,
  email: string,
  role: UserAccount['role'],
  position: string
): UserAccount {
  return {
    id,
    name,
    email,
    passwordHash: 'hash',
    role,
    position,
    status: 'ACTIVE',
    createdBy: 'u-sa',
    createdAt: '2026-01-01',
    phone: '0900000000',
    salary: 20_000_000,
    onTimeRate: 98,
    qaScore: 98,
    completedCount: 5,
    specialty: position,
  };
}

const superAdmin = mkUser('u-sa', 'Tổng Giám Đốc', 'gd@nikkoh.vn', 'SUPER_ADMIN', 'Giám đốc');
const directorUser = mkUser('u-dir', 'Trần GĐDA', 'gdda@nikkoh.vn', 'PROJECT_DIRECTOR', 'GĐDA');
const pmUser = mkUser('u-pm', 'Nguyễn PM', 'pm@nikkoh.vn', 'PM', 'PM');
const supUser = mkUser('u-sup', 'Lê Giám Sát', 'gs@nikkoh.vn', 'SITE_SUPERVISOR', 'Giám sát');
const accUser = mkUser('u-acc', 'Phạm Kế Toán', 'kt@nikkoh.vn', 'ACCOUNTANT', 'Kế toán');

const allUsers: UserAccount[] = [superAdmin, directorUser, pmUser, supUser, accUser];

function mkProject(expenses: ExpenseItem[] = []): Project {
  return {
    id: 'p-3f',
    code: 'NK2601',
    name: 'Văn phòng RMIT Tầng 8',
    client: 'RMIT',
    location: 'HCM',
    startDate: '2026-04-01',
    endDate: '2026-06-30',
    contractValue: 2_000_000_000,
    budgetMode: 'ITEMIZED',
    expectedProfitMargin: 25,
    bonusPoolRate: 10,
    estimatedMaterialCost: 400_000_000,
    estimatedSubcontractorCost: 800_000_000,
    managementCost: 100_000_000,
    diplomaticCost: 50_000_000,
    contractors: [],
    suppliers: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: superAdmin.id,
    createdByRole: 'SUPER_ADMIN',
    directorId: directorUser.id,
    leadPmId: pmUser.id,
    teamMemberIds: [directorUser.id, pmUser.id, supUser.id, accUser.id],
    stage: 'IN_EXECUTION',
    rejectedDirectorIds: [],
    questSlots: [],
    expenses,
    kt02Entries: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK2601-SMP-001',
      revision: 'Rev.01',
      issueDate: '2026-04-01',
      designer: 'Nikkoh',
      drawingBasis: 'TKCS',
      contactPerson: '',
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    handoverAccepted: false,
    warrantyDurationMonths: 12,
    warrantyRetentionPercent: 5,
  };
}

test('TH1 (NEW_ADVANCE): leader approves -> Accountant prepares ĐNTT & disburses -> only then counted in budget', () => {
  let project = mkProject();

  const created = createThreeFlowExpenseItem(project, pmUser, {
    category: 'Chi phí khác',
    description: 'Xin phép thi công ban đêm tòa nhà',
    date: '2026-05-10',
    preTaxAmount: 5_000_000,
    vatPercent: 8,
    tncnPercent: 0,
    flowType: 'NEW_ADVANCE',
    recipientName: 'Ban quản lý tòa nhà',
    bankAccountNumber: '1900123456',
    bankName: 'Techcombank',
    receiptAttachments: [],
  });
  assert.equal(created.ok, true);
  assert.ok(created.expense);
  assert.equal(created.expense.workflowStatus, 'PENDING_LEADER_APPROVAL');
  assert.equal(created.expense.approvalStatus, 'Chờ duyệt');
  assert.equal(isExpenseApproved(created.expense), false);

  project = mkProject([created.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 0);

  // PM cannot approve leader step
  const pmTry = leaderReviewOtherExpense(project, pmUser, created.expense, 'APPROVE');
  assert.equal(pmTry.ok, false);

  // Rejection requires reason
  const rejEmpty = leaderReviewOtherExpense(project, directorUser, created.expense, 'REJECT', '   ');
  assert.equal(rejEmpty.ok, false);

  // Director approves -> moves to Accountant disburse queue, NOT yet counted in actual expenses
  const leaderApproved = leaderReviewOtherExpense(project, directorUser, created.expense, 'APPROVE');
  assert.equal(leaderApproved.ok, true);
  assert.ok(leaderApproved.expense);
  assert.equal(leaderApproved.expense.workflowStatus, 'APPROVED_WAITING_ACCOUNTANT_DISBURSE');
  assert.equal(isExpenseApproved(leaderApproved.expense), false);

  project = mkProject([leaderApproved.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 0);

  // Accountant prepares/saves ĐNTT draft & finalizes disbursement
  const draftDntt = buildDefaultDnttForExpense(
    project,
    leaderApproved.expense,
    accUser,
    allUsers,
    undefined,
    '2026-05-11T09:00:00Z'
  );
  assert.match(draftDntt.requestNumber, /^2026\.05\.ĐNTT-NK2601-01$/);
  assert.equal(draftDntt.paymentStatusActual, 'UNPAID');
  assert.equal(draftDntt.totalAmount, 5_400_000);

  const finalized = accountantFinalizeOtherExpense(
    project,
    accUser,
    leaderApproved.expense,
    {
      dntt: draftDntt,
      uncAttachments: [
        {
          id: 'unc-1',
          name: 'UNC_20260511.png',
          url: 'https://example.com/nikkoh_files/unc1.png',
          uploadedAt: '2026-05-11T10:00:00Z',
          uploadedByName: accUser.name,
        },
      ],
    },
    allUsers,
    '2026-05-11T10:00:00Z'
  );
  assert.equal(finalized.ok, true);
  assert.ok(finalized.expense);
  assert.equal(finalized.expense.workflowStatus, 'COMPLETED');
  assert.equal(finalized.expense.approvalStatus, 'Đã duyệt');
  assert.equal(isExpenseApproved(finalized.expense), true);

  project = mkProject([finalized.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 5_400_000);

  // SUPER_ADMIN self-creation skips leader approval directly to Accountant
  const saCreated = createThreeFlowExpenseItem(project, superAdmin, {
    category: 'Chi phí ngoại giao',
    description: 'Tiếp khách CĐT',
    date: '2026-05-12',
    preTaxAmount: 3_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    flowType: 'NEW_ADVANCE',
    receiptAttachments: [],
  });
  assert.equal(saCreated.ok, true);
  assert.equal(saCreated.expense?.workflowStatus, 'APPROVED_WAITING_ACCOUNTANT_DISBURSE');
});

test('TH2 (COMPANY_PREPAID): requires prepaid date, marks ĐNTT PREPAID (no re-disburse), only counts after Accountant records', () => {
  let project = mkProject();

  const missingDate = createThreeFlowExpenseItem(project, pmUser, {
    category: 'Chi phí khác',
    description: 'Chi tiếp khách đã tạm xuất quỹ công ty',
    date: '2026-05-10',
    preTaxAmount: 4_000_000,
    vatPercent: 10,
    tncnPercent: 0,
    flowType: 'COMPANY_PREPAID',
    companyPrepaidDate: '',
    receiptAttachments: [],
  });
  assert.equal(missingDate.ok, false);

  const created = createThreeFlowExpenseItem(project, pmUser, {
    category: 'Chi phí khác',
    description: 'Lệ phí thẩm duyệt PCCC',
    date: '2026-05-10',
    preTaxAmount: 4_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    flowType: 'COMPANY_PREPAID',
    companyPrepaidDate: '2026-05-08',
    companyPrepaidVoucher: 'PC-2026-088',
    receiptAttachments: [],
  });
  assert.equal(created.ok, true);
  assert.ok(created.expense);
  assert.equal(created.expense.workflowStatus, 'PENDING_LEADER_APPROVAL');

  const leaderOk = leaderReviewOtherExpense(project, directorUser, created.expense, 'APPROVE');
  assert.equal(leaderOk.ok, true);
  assert.ok(leaderOk.expense);
  assert.equal(leaderOk.expense.workflowStatus, 'APPROVED_WAITING_ACCOUNTANT_RECORD');
  assert.equal(isExpenseApproved(leaderOk.expense), false);

  const dntt = buildDefaultDnttForExpense(
    project,
    leaderOk.expense,
    accUser,
    allUsers,
    undefined,
    '2026-05-11T08:00:00Z'
  );
  assert.equal(dntt.paymentStatusActual, 'PREPAID');
  assert.equal(dntt.prepaidDate, '2026-05-08');
  assert.equal(dntt.prepaidVoucherNumber, 'PC-2026-088');

  project = mkProject([leaderOk.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 0);

  const finalized = accountantFinalizeOtherExpense(
    project,
    accUser,
    leaderOk.expense,
    { dntt },
    allUsers,
    '2026-05-11T09:30:00Z'
  );
  assert.equal(finalized.ok, true);
  assert.ok(finalized.expense);
  assert.equal(finalized.expense.workflowStatus, 'COMPLETED');
  assert.equal(isExpenseApproved(finalized.expense), true);

  project = mkProject([finalized.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 4_000_000);
});

test('TH3 (PERSONAL_REIMBURSEMENT): requires receipt, supports doc return & resubmit, requires SUPER_ADMIN approval, emits exact completion message', () => {
  let project = mkProject();

  // Must have at least 1 receipt attachment
  const noReceipt = createThreeFlowExpenseItem(project, supUser, {
    category: 'Chi phí khác',
    description: 'Mua phụ kiện gấp ngoài công trường',
    date: '2026-05-12',
    preTaxAmount: 1_500_000,
    vatPercent: 10,
    tncnPercent: 0,
    flowType: 'PERSONAL_REIMBURSEMENT',
    receiptAttachments: [],
  });
  assert.equal(noReceipt.ok, false);

  const initialAtt = {
    id: 'att-1',
    name: 'Bien_lai_01.jpg',
    url: 'https://example.com/nikkoh_files/att1.jpg',
    uploadedAt: '2026-05-12T08:00:00Z',
    uploadedByName: supUser.name,
  };
  const created = createThreeFlowExpenseItem(project, supUser, {
    category: 'Chi phí khác',
    description: 'Mua phụ kiện gấp ngoài công trường',
    date: '2026-05-12',
    preTaxAmount: 1_500_000,
    vatPercent: 10,
    tncnPercent: 0,
    flowType: 'PERSONAL_REIMBURSEMENT',
    recipientName: supUser.name,
    bankAccountNumber: '9988776655',
    bankName: 'Vietcombank',
    receiptAttachments: [initialAtt],
  });
  assert.equal(created.ok, true);
  assert.ok(created.expense);
  assert.equal(created.expense.workflowStatus, 'PENDING_ACCOUNTANT_DOC_CHECK');
  assert.equal(isExpenseApproved(created.expense), false);

  project = mkProject([created.expense]);

  // Accountant returns for more docs
  const returned = accountantCheckTh3Docs(
    project,
    accUser,
    created.expense,
    'NEED_MORE_DOCS',
    { reason: 'Thiếu hóa đơn VAT bản rõ nét' },
    allUsers,
    '2026-05-12T10:00:00Z'
  );
  assert.equal(returned.ok, true);
  assert.ok(returned.expense);
  assert.equal(returned.expense.workflowStatus, 'NEED_MORE_DOCS');
  assert.equal(returned.expense.docReturnReason, 'Thiếu hóa đơn VAT bản rõ nét');

  // Proposer adds another receipt & resubmits
  const secondAtt = {
    id: 'att-2',
    name: 'Hoa_don_VAT.pdf',
    url: 'https://example.com/nikkoh_files/att2.pdf',
    uploadedAt: '2026-05-12T11:00:00Z',
    uploadedByName: supUser.name,
  };
  const resubmitted = resubmitTh3DocsByProposer(
    project,
    supUser,
    returned.expense,
    { attachments: [initialAtt, secondAtt], note: 'Đã bổ sung hóa đơn VAT' },
    '2026-05-12T11:05:00Z'
  );
  assert.equal(resubmitted.ok, true);
  assert.ok(resubmitted.expense);
  assert.equal(resubmitted.expense.workflowStatus, 'PENDING_ACCOUNTANT_DOC_CHECK');
  assert.equal(resubmitted.expense.receiptAttachments?.length, 2);

  // Accountant verifies docs and submits ĐNTT to SUPER_ADMIN
  const submittedToDir = accountantCheckTh3Docs(
    project,
    accUser,
    resubmitted.expense,
    'SUBMIT_DNTT_TO_DIRECTOR',
    {},
    allUsers,
    '2026-05-12T13:00:00Z'
  );
  assert.equal(submittedToDir.ok, true);
  assert.ok(submittedToDir.expense);
  assert.ok(submittedToDir.dntt);
  assert.equal(submittedToDir.expense.workflowStatus, 'PENDING_DIRECTOR_DNTT_APPROVAL');
  assert.match(submittedToDir.dntt.requestNumber, /^2026\.05\.ĐNTT-NK2601-01$/);

  // Non-SUPER_ADMIN (e.g. PROJECT_DIRECTOR) is blocked from approving TH3 ĐNTT
  const gddaTry = directorReviewTh3Dntt(directorUser, submittedToDir.expense, 'APPROVE');
  assert.equal(gddaTry.ok, false);

  // Accountant cannot finalize before SUPER_ADMIN approves
  const earlyFinalize = accountantFinalizeOtherExpense(
    project,
    accUser,
    submittedToDir.expense,
    {},
    allUsers
  );
  assert.equal(earlyFinalize.ok, false);

  // SUPER_ADMIN approves ĐNTT
  const dirApproved = directorReviewTh3Dntt(
    superAdmin,
    submittedToDir.expense,
    'APPROVE',
    '',
    '2026-05-12T14:00:00Z'
  );
  assert.equal(dirApproved.ok, true);
  assert.ok(dirApproved.expense);
  assert.equal(dirApproved.expense.workflowStatus, 'APPROVED_WAITING_REIMBURSEMENT_PAY');

  // Accountant edits ĐNTT draft & finalizes reimbursement
  const savedDraft = saveOtherExpenseDnttDraft(
    project,
    accUser,
    dirApproved.expense,
    {
      ...dirApproved.expense.dntt!,
      requestNumber: '2026.05.ĐNTT-NK2601-09',
    },
    undefined,
    '2026-05-12T15:00:00Z'
  );
  assert.equal(savedDraft.ok, true);
  assert.ok(savedDraft.expense);

  const finalized = accountantFinalizeOtherExpense(
    project,
    accUser,
    savedDraft.expense,
    {
      dntt: savedDraft.dntt,
      uncAttachments: [
        {
          id: 'unc-th3',
          name: 'UNC_HoanUng.png',
          url: 'https://example.com/nikkoh_files/unc_th3.png',
          uploadedAt: '2026-05-12T16:00:00Z',
          uploadedByName: accUser.name,
        },
      ],
    },
    allUsers,
    '2026-05-12T16:00:00Z'
  );
  assert.equal(finalized.ok, true);
  assert.ok(finalized.expense);
  assert.equal(isExpenseApproved(finalized.expense), true);
  assert.equal(finalized.expense.workflowStatus, 'COMPLETED');

  const expectedMsg = `Khoản chi Mua phụ kiện gấp ngoài công trường (${formatVND(
    1_650_000
  )} - 2026.05.ĐNTT-NK2601-09) tại dự án Văn phòng RMIT Tầng 8 đã được Kế toán Phạm Kế Toán hoàn tất xử lý và ghi nhận chính thức vào chi phí dự án.`;
  assert.equal(finalized.completionNotificationMessage, expectedMsg);

  project = mkProject([finalized.expense]);
  assert.equal(getTotalExpensesAfterTax(project), 1_650_000);
});

test('Completion recipients, SITE_SUPERVISOR alert scoping, chi_phi serialization, and legacy compatibility', () => {
  const th3NeedDocs: ExpenseItem = {
    id: 'exp-sup-1',
    category: 'Chi phí khác',
    description: 'Đề xuất hoàn ứng của Giám sát',
    preTaxAmount: 1_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    approvalStatus: 'Chờ duyệt',
    enteredBy: supUser.name,
    enteredById: supUser.id,
    enteredByRole: 'SITE_SUPERVISOR',
    attachmentName: 'Bill.jpg',
    attachmentUrl: 'https://example.com/bill.jpg',
    date: '2026-05-10',
    flowType: 'PERSONAL_REIMBURSEMENT',
    workflowStatus: 'NEED_MORE_DOCS',
    docReturnReason: 'Thiếu chữ ký xác nhận',
    receiptAttachments: [
      {
        id: 'att-s1',
        name: 'Bill.jpg',
        url: 'https://example.com/bill.jpg',
        uploadedAt: '2026-05-10T08:00:00Z',
        uploadedByName: supUser.name,
      },
    ],
  };

  const diplomaticOtherUser: ExpenseItem = {
    id: 'exp-pm-dip',
    category: 'Chi phí ngoại giao',
    description: 'Chi phí ngoại giao mật',
    preTaxAmount: 10_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    approvalStatus: 'Chờ duyệt',
    enteredBy: pmUser.name,
    enteredById: pmUser.id,
    enteredByRole: 'PM',
    attachmentName: '',
    date: '2026-05-10',
    flowType: 'NEW_ADVANCE',
    workflowStatus: 'PENDING_LEADER_APPROVAL',
  };

  const legacyApproved: ExpenseItem = {
    id: 'exp-legacy-ok',
    category: 'Chi phí khác',
    description: 'Khoản chi cũ trước nâng cấp',
    preTaxAmount: 2_000_000,
    vatPercent: 0,
    tncnPercent: 0,
    approvalStatus: 'Đã duyệt',
    enteredBy: pmUser.name,
    enteredByRole: 'PM',
    attachmentName: 'Old.pdf',
    date: '2026-04-15',
  };

  const project = mkProject([th3NeedDocs, diplomaticOtherUser, legacyApproved]);

  // Legacy approved item still counts, pending 3-flow items do not
  assert.equal(isExpenseApproved(legacyApproved), true);
  assert.equal(getTotalExpensesAfterTax(project), 2_000_000);

  // Completion recipients include SUPER_ADMIN, leadPmId, createdById, directorId, and proposer
  const recipients = getOtherExpenseCompletionRecipients(project, th3NeedDocs, allUsers);
  assert.ok(recipients.targetUserIds.includes(superAdmin.id));
  assert.ok(recipients.targetUserIds.includes(pmUser.id));
  assert.ok(recipients.targetUserIds.includes(directorUser.id));
  assert.ok(recipients.targetUserIds.includes(supUser.id));

  // SITE_SUPERVISOR only sees own NEED_MORE_DOCS alert, NOT PM's diplomatic expense
  const supAlerts = evaluateExpensesTabAlerts(project, supUser);
  assert.equal(supAlerts.some((a) => a.id === `exp-3f-more-docs-${th3NeedDocs.id}`), true);
  assert.equal(supAlerts.some((a) => a.id.includes(diplomaticOtherUser.id)), false);

  // PM/Accountant sees both 3-flow alerts
  const pmAlerts = evaluateExpensesTabAlerts(project, pmUser);
  assert.equal(pmAlerts.some((a) => a.id === `exp-3f-more-docs-${th3NeedDocs.id}`), true);
  assert.equal(pmAlerts.some((a) => a.id === `exp-3f-leader-${diplomaticOtherUser.id}`), true);

  // ĐNTT sequential numbering avoids collision with existing entries
  const dnttSample = buildDefaultDnttForExpense(
    project,
    th3NeedDocs,
    accUser,
    allUsers,
    undefined,
    '2026-05-15T10:00:00Z'
  );
  const expWithDntt: ExpenseItem = { ...th3NeedDocs, dntt: dnttSample };
  const nextNumber = generateOtherExpenseDnttNumber(project, [expWithDntt], '2026-05-15');
  assert.notEqual(nextNumber, dnttSample.requestNumber);
  assert.equal(nextNumber, '2026.05.ĐNTT-NK2601-02');

  // Supabase chi_phi.ghi_chu serialization round-trip
  const row = toChiPhiExpenseRow(project.id, expWithDntt);
  const restored = fromChiPhiRowToExpense(row);
  assert.equal(restored.flowType, 'PERSONAL_REIMBURSEMENT');
  assert.equal(restored.workflowStatus, 'NEED_MORE_DOCS');
  assert.equal(restored.docReturnReason, 'Thiếu chữ ký xác nhận');
  assert.equal(restored.dntt?.requestNumber, dnttSample.requestNumber);
  assert.equal(restored.receiptAttachments?.length, 1);

  // Legacy plain text ghi_chu remains compatible
  const legacyNoteDeserialized = deserializeExpenseMetaFromGhiChu('Ghi chú thường cũ', legacyApproved);
  assert.equal(legacyNoteDeserialized.note, 'Ghi chú thường cũ');
  assert.equal(serializeExpenseMetaToGhiChu({ ...legacyApproved, note: undefined }), '');

  // normalizeLegacyProject merges mirrored otherExpenseDntts cleanly
  const mirroredProject = normalizeLegacyProject(
    {
      ...project,
      otherExpenseDntts: {
        [th3NeedDocs.id]: dnttSample,
      },
    },
    allUsers
  );
  const matchedExp = mirroredProject.expenses.find((e) => e.id === th3NeedDocs.id);
  assert.equal(matchedExp?.dntt?.requestNumber, dnttSample.requestNumber);
});
