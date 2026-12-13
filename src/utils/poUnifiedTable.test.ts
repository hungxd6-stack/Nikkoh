import assert from 'node:assert/strict';
import test from 'node:test';
import { Project, UserAccount } from '../types/nikkoh';
import {
  buildUnifiedPoTableRows,
  computeUnifiedPoTabKpis,
  filterUnifiedPoRows,
  resolvePoTabRoleGroup,
} from './poUnifiedTable';
import { normalizeProjectPOAndContracts } from './projectPoNormalizer';

const mkUser = (id: string, role: UserAccount['role'], name: string): UserAccount => ({
  id,
  name,
  email: `${id}@nikkoh.vn`,
  passwordHash: 'nk1$test$test',
  role,
  status: 'ACTIVE',
  createdBy: 'u-sa',
  createdAt: '2026-01-01',
  phone: '0900',
  salary: 20_000_000,
  onTimeRate: 95,
  qaScore: 95,
  completedCount: 2,
  specialty: 'Fitout',
});

const uAdmin = mkUser('u-sa', 'SUPER_ADMIN', 'Giám đốc');
const uAcct = mkUser('u-acc', 'ACCOUNTANT', 'Kế toán Lan');
const uSup = mkUser('u-sup', 'SITE_SUPERVISOR', 'Giám sát Hùng');
const uPur = mkUser('u-pur', 'PURCHASING', 'Purchasing Minh');

const sampleProject: Project = normalizeProjectPOAndContracts({
  id: 'prj-uni-1',
  code: 'NK-UNI-01',
  name: 'Dự án Văn phòng Unified',
  client: 'Khách hàng Alpha',
  location: 'TP.HCM',
  startDate: '2026-11-01',
  endDate: '2026-12-30',
  contractValue: 2_500_000_000,
  estimatedSubcontractorCost: 1_200_000_000,
  estimatedMaterialCost: 400_000_000,
  managementCost: 100_000_000,
  diplomaticCost: 50_000_000,
  expectedProfitMargin: 20,
  bonusPoolRate: 10,
  suppliers: [],
  isDirectPM: false,
  isAutoSmallProject: false,
  directPMNote: '',
  createdById: uAdmin.id,
  createdByRole: 'SUPER_ADMIN',
  directorId: 'u-gd1',
  rejectedDirectorIds: [],
  leadPmId: 'u-pm1',
  teamMemberIds: ['u-pm1', uSup.id, uPur.id],
  stage: 'IN_EXECUTION',
  questSlots: [],
  handoverAccepted: false,
  contractVariations: [],
  materials: [],
  sampleHeader: {
    docCode: 'SM',
    revision: '01',
    issueDate: '2026-11-01',
    designer: '',
    drawingBasis: '',
    contactPerson: '',
  },
  samples: [],
  scheduleTasks: [],
  contractors: [
    {
      id: 'ctr-unlinked',
      name: 'Thầu Nhôm Kính Á Châu',
      trade: 'Vách kính cường lực',
      quotedAmount: 180_000_000,
      note: '',
      status: 'Chờ Purchasing xử lý',
      sentToPurchasingAt: '2026-12-01T08:00:00Z',
    },
  ],
  purchaseOrders: [
    {
      id: 'po-sub-1',
      poNumber: '2026.12.01.NK-SP-01',
      revision: 0,
      poDate: '2026-12-01',
      status: 'COMPLETED',
      partnerType: 'SUBCONTRACTOR',
      partnerCode: 'SP',
      partnerName: 'Công ty Nội thất Sông Phố',
      partnerAttention: 'Mr. Phong',
      partnerAddress: 'Q1, HCM',
      partnerEmail: 'sp@example.com',
      partnerMobile: '0909111222',
      partnerTaxCode: '0312345678',
      refText: 'BG-01',
      workScope: 'Thi công đồ gỗ rời khu vực lễ tân',
      preTaxAmount: 60_000_000,
      vatPercent: 8,
      clientQuotedAmount: 75_000_000,
      contractNumber: '0112/2026/HĐTC/NIKKOH - SP',
      installments: [
        {
          id: 'inst-1',
          label: 'Tạm ứng 30%',
          percent: 30,
          amount: 19_440_000,
          dueCondition: 'Ký HĐ',
          isPaid: false,
        },
        {
          id: 'inst-2',
          label: 'Quyết toán 70%',
          percent: 70,
          amount: 45_360_000,
          dueCondition: 'Nghiệm thu',
          isPaid: false,
        },
      ],
      bankAccountNumber: '123456',
      bankName: 'VCB',
      bankAccountHolder: 'CONG TY SONG PHO',
      startDate: '2026-12-02',
      endDate: '2026-12-20',
      warrantyMode: 'RETENTION',
      warrantyRetentionPercent: 5,
      warrantyMonths: 12,
      postCompletionEditedFields: [],
      contractStatus: 'COMPLETED',
      contractReviewStatus: 'APPROVED_FOR_PRINT',
      contractApprovedForPrint: true,
      contractPostCompletionEditedFields: [],
      editHistory: [],
      directorApproval: {
        userId: uAdmin.id,
        userName: uAdmin.name,
        roleLabel: 'Giám đốc',
        signedAt: '2026-12-01T09:30:00Z',
      },
      createdById: uPur.id,
      createdByName: uPur.name,
      createdByRole: 'PURCHASING',
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'po-lab-1',
      poNumber: '2026.12.02.NK-TH-01',
      revision: 0,
      poDate: '2026-12-02',
      status: 'COMPLETED',
      partnerType: 'LABOR',
      partnerCode: 'TH',
      partnerName: 'Tổ thợ Sơn Nước Anh Tuấn',
      partnerAttention: 'Anh Tuấn',
      partnerAddress: 'Bình Thạnh',
      partnerEmail: '',
      partnerMobile: '0909333444',
      partnerTaxCode: '',
      refText: 'Báo giá nhân công',
      workScope: 'Sơn hoàn thiện tường phòng họp',
      preTaxAmount: 4_500_000,
      vatPercent: 0,
      contractNumber: '',
      installments: [
        {
          id: 'inst-l1',
          label: 'Thanh toán 100%',
          percent: 100,
          amount: 4_500_000,
          dueCondition: 'Hoàn thành',
          isPaid: true,
          paidDate: '2026-12-03',
        },
      ],
      bankAccountNumber: '998877',
      bankName: 'TCB',
      bankAccountHolder: 'NGUYEN ANH TUAN',
      startDate: '2026-12-02',
      endDate: '2026-12-03',
      warrantyMode: 'NONE',
      warrantyRetentionPercent: 0,
      warrantyMonths: 0,
      postCompletionEditedFields: [],
      contractStatus: 'DRAFT',
      contractPostCompletionEditedFields: [],
      editHistory: [],
      createdById: uSup.id,
      createdByName: uSup.name,
      createdByRole: 'SITE_SUPERVISOR',
      createdAt: '2026-12-02T08:00:00Z',
      updatedAt: '2026-12-03T08:00:00Z',
    },
  ],
  expenses: [
    {
      id: 'exp-reimb-1',
      date: '2026-12-03',
      category: 'Chi phí khác',
      description: 'Mua phụ kiện gấp công trường (Hóa đơn đỏ)',
      preTaxAmount: 2_000_000,
      vatPercent: 8,
      tncnPercent: 0,
      enteredBy: uSup.name,
      enteredById: uSup.id,
      enteredByRole: 'SITE_SUPERVISOR',
      attachmentName: 'hoadon.jpg',
      recipientName: uSup.name,
      approvalStatus: 'Chờ duyệt',
      flowType: 'PERSONAL_REIMBURSEMENT',
      workflowStatus: 'PENDING_ACCOUNTANT_DOC_CHECK',
      receiptAttachments: [
        {
          id: 'att-1',
          name: 'hoadon.jpg',
          url: 'https://example.com/hoadon.jpg',
          fileType: 'image/jpeg',
          uploadedAt: '2026-12-03T08:00:00Z',
          uploadedByName: uSup.name,
        },
      ],
    },
  ],
});

// Mark ĐNTT #1 of po-sub-1 as COMPLETED (Chờ Kế toán đi tiền) and ĐNTT of po-lab-1 as PAID
const hydratedProject: Project = {
  ...sampleProject,
  paymentRequests: (sampleProject.paymentRequests ?? []).map((pr) => {
    if (pr.poId === 'po-sub-1' && pr.installmentId === 'inst-1') {
      return {
        ...pr,
        status: 'APPROVED_WAITING_PAYMENT',
        accountantSentAt: '2026-12-01T10:00:00Z',
        requesterSignature: {
          userId: uPur.id,
          userName: uPur.name,
          roleLabel: 'Purchasing',
          signedAt: '2026-12-01T10:00:00Z',
        },
        accountantApproval: {
          userId: uAcct.id,
          userName: uAcct.name,
          roleLabel: 'Kế toán',
          signedAt: '2026-12-01T10:15:00Z',
        },
        directorApproval: {
          userId: uAdmin.id,
          userName: uAdmin.name,
          roleLabel: 'Giám đốc',
          signedAt: '2026-12-01T10:30:00Z',
        },
      };
    }
    if (pr.poId === 'po-lab-1' && pr.installmentId === 'inst-l1') {
      return {
        ...pr,
        status: 'PAID',
        paidDate: '2026-12-03',
        voucherNumber: 'UNC #045',
      };
    }
    return pr;
  }),
};

test('Unified 5-column PO table merges POs, unlinked contractors, and other expenses with role-scoped KPIs & filters', () => {
  const nowRef = new Date('2026-12-03T12:00:00Z');

  // 1. Role group resolution
  assert.equal(resolvePoTabRoleGroup(uAdmin), 'MANAGEMENT');
  assert.equal(resolvePoTabRoleGroup(uPur), 'MANAGEMENT');
  assert.equal(resolvePoTabRoleGroup(uAcct), 'ACCOUNTANT');
  assert.equal(resolvePoTabRoleGroup(uSup), 'SUPERVISOR');

  // 2. Management sees all 4 unified rows (2 POs + 1 unlinked contractor + 1 other expense)
  const mgmtRows = buildUnifiedPoTableRows(hydratedProject, uAdmin, nowRef);
  assert.equal(mgmtRows.length, 4);
  assert.equal(
    filterUnifiedPoRows(mgmtRows, 'MANAGEMENT', 'SUBCONTRACTOR', '').length,
    2
  );
  assert.equal(
    filterUnifiedPoRows(mgmtRows, 'MANAGEMENT', 'OTHER_EXPENSE', '').length,
    1
  );
  // Diacritic-insensitive search by partner name or PO number
  assert.equal(
    filterUnifiedPoRows(mgmtRows, 'MANAGEMENT', 'ALL', 'song pho').length,
    1
  );
  assert.equal(
    filterUnifiedPoRows(mgmtRows, 'MANAGEMENT', 'ALL', 'NK-TH-01').length,
    1
  );

  // 3. Accountant filter tabs & 4 KPI cards
  const acctRows = buildUnifiedPoTableRows(hydratedProject, uAcct, nowRef);
  assert.equal(
    filterUnifiedPoRows(acctRows, 'ACCOUNTANT', 'ACCT_WAITING_PAY', '').length,
    1
  );
  assert.equal(
    filterUnifiedPoRows(acctRows, 'ACCOUNTANT', 'ACCT_DOC_CHECK', '').length,
    1
  );
  assert.equal(
    filterUnifiedPoRows(acctRows, 'ACCOUNTANT', 'ACCT_PAID', '').length,
    1
  );
  const acctKpis = computeUnifiedPoTabKpis(acctRows, 'ACCOUNTANT');
  assert.equal(acctKpis.length, 4);
  assert.equal(acctKpis[1].label, 'Chờ Kế toán đi tiền');
  assert.equal(acctKpis[1].valueTone, 'amber');
  assert.equal(acctKpis[2].valueTone, 'emerald');
  assert.equal(acctKpis[3].valueText, '1 hồ sơ');

  // 4. Site Supervisor is strictly isolated (no SUBCONTRACTOR PO or unlinked contractor)
  const supRows = buildUnifiedPoTableRows(hydratedProject, uSup, nowRef);
  assert.equal(supRows.length, 2); // own LABOR PO + own reimbursement expense
  assert.equal(
    supRows.some((r) => r.filterCategory === 'SUBCONTRACTOR'),
    false
  );
  const supKpis = computeUnifiedPoTabKpis(supRows, 'SUPERVISOR');
  assert.equal(supKpis.length, 4);

  // 5. Contact info & client-quote comparison delta (isolated from Purchasing & Supervisor)
  const adminSubRow = mgmtRows.find((r) => r.po?.id === 'po-sub-1');
  assert.equal(adminSubRow?.contactLine, 'Mr. Phong · 0909111222');
  assert.ok(adminSubRow?.quoteDelta);
  assert.equal(adminSubRow?.quoteDelta?.clientQuotedAmount, 75_000_000);
  assert.equal(adminSubRow?.quoteDelta?.isProfit, true);
  assert.equal(adminSubRow?.quoteDelta?.diffAmount, 75_000_000 - 64_800_000);

  const acctSubRow = acctRows.find((r) => r.po?.id === 'po-sub-1');
  assert.equal(acctSubRow?.quoteDelta?.clientQuotedAmount, 75_000_000);

  const purRows = buildUnifiedPoTableRows(hydratedProject, uPur, nowRef);
  const purSubRow = purRows.find((r) => r.po?.id === 'po-sub-1');
  assert.equal(purSubRow?.contactLine, 'Mr. Phong · 0909111222');
  assert.equal(purSubRow?.quoteDelta, undefined);

  assert.equal(
    supRows.every((r) => r.quoteDelta === undefined),
    true
  );
});
