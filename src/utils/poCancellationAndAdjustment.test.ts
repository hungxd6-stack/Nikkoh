import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FieldPoProposal,
  Kt02Entry,
  PaymentRequest,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateLaborNetToGross,
  computeHdgktgLiquidation,
  getLaborTncnRateForNet,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  resolveLaborTncnRateForPo,
} from './purchaseOrders';
import {
  applyCancelContractor,
  applyCancelFieldProposal,
  applyCancelPurchaseOrder,
  applyHardDeleteCancelledItem,
  applyPoAdjustmentWithRevision,
  canAdjustExistingPo,
  canCancelProposalOrPo,
  canHardDeleteCancelledRecord,
  canHardDeleteUnlinkedOrProposedItem,
  isLaborPoEligibleForUnder5mTncnRelief,
  QUICK_TNCN_UNDER_5M_REASON,
} from './poCancellationAndAdjustment';
import {
  evaluatePurchaseOrdersTabAlerts,
  evaluateWorkspaceTabPendingCounts,
} from './projectAlerts';
import {
  buildUnifiedPoTableRows,
  computeUnifiedPoTabKpis,
} from './poUnifiedTable';
import {
  computeKt02RowMetrics,
  syncContractorsToKt02Entries,
} from './kt02';

function makeUser(
  id: string,
  name: string,
  email: string,
  role: UserAccount['role']
): UserAccount {
  return {
    id,
    name,
    email,
    role,
    status: 'ACTIVE',
    passwordHash: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'system',
    phone: '0900000000',
    salary: 0,
    onTimeRate: 100,
    projectsManaged: 0,
    avatarInitials: name.slice(0, 2).toUpperCase(),
    avatarColor: '#0f172a',
  } as unknown as UserAccount;
}

const DIRECTOR = makeUser('u-director', 'Giám đốc Nikkoh', 'admin@nikkoh.vn', 'SUPER_ADMIN');
const PURCHASING = makeUser('u-purchasing', 'Nhân viên Purchasing', 'purchasing@nikkoh.vn', 'PURCHASING');
const ACCOUNTANT = makeUser('u-accountant', 'Kế toán trưởng', 'ketoan@nikkoh.vn', 'ACCOUNTANT');
const LEAD_PM = makeUser('u-pm-lead', 'PM Phụ trách', 'pm@nikkoh.vn', 'PM');
const OTHER_PM = makeUser('u-pm-other', 'PM Dự án khác', 'pm2@nikkoh.vn', 'PM');
const SUPERVISOR = makeUser('u-sup', 'Giám sát công trường', 'sup@nikkoh.vn', 'SITE_SUPERVISOR');

function makeBaseProject(overrides?: Partial<Project>): Project {
  return {
    id: 'proj-1',
    code: 'NK-2026-001',
    name: 'Văn phòng Shimizu',
    client: 'Shimizu',
    location: 'Hà Nội',
    startDate: '2026-03-01',
    endDate: '2026-06-30',
    contractValue: 500_000_000,
    estimatedSubcontractorCost: 200_000_000,
    suppliers: [],
    estimatedMaterialCost: 100_000_000,
    managementCost: 30_000_000,
    diplomaticCost: 0,
    expectedProfitMargin: 20,
    bonusPoolRate: 10,
    stage: 'IN_EXECUTION',
    isAutoSmallProject: false,
    isDirectPM: false,
    directPMNote: '',
    createdById: DIRECTOR.id,
    createdByRole: DIRECTOR.role,
    directorId: null,
    rejectedDirectorIds: [],
    leadPmId: LEAD_PM.id,
    teamMemberIds: [LEAD_PM.id, SUPERVISOR.id],
    questSlots: [],
    materials: [],
    samples: [],
    sampleHeader: {
      docCode: 'M-01',
      revision: '0',
      issueDate: '2026-03-01',
      designer: 'Nikkoh',
      drawingBasis: 'TK',
      contactPerson: 'PM',
    },
    expenses: [],
    contractVariations: [],
    scheduleTasks: [],
    handoverAccepted: false,
    contractors: [],
    purchaseOrders: [],
    paymentRequests: [],
    fieldPoProposals: [],
    kt02Entries: [],
    ...overrides,
  };
}

function makeDraftPo(overrides?: Partial<PurchaseOrder>): PurchaseOrder {
  return {
    id: 'po-draft-1',
    poNumber: 'PO-NK-2026-001-01',
    revision: 0,
    poDate: '2026-04-01',
    refText: '',
    partnerType: 'SUPPLIER',
    partnerCode: 'SONHA',
    partnerName: 'NCC Vật tư Sơn Hà',
    partnerAttention: '',
    partnerAddress: 'Hà Nội',
    partnerEmail: '',
    partnerMobile: '0909111222',
    partnerTaxCode: '0101234567',
    workScope: 'Cung cấp sơn nước hoàn thiện',
    preTaxAmount: 10_000_000,
    vatPercent: 8,
    installments: [
      {
        id: 'inst-1',
        label: 'Thanh toán 100%',
        percent: 100,
        amount: 10_800_000,
        dueCondition: 'Sau giao hàng',
        paymentDays: 7,
        isPaid: false,
      },
    ],
    bankAccountNumber: '1900112233',
    bankName: 'Techcombank',
    bankAccountHolder: 'NCC Sơn Hà',
    startDate: '2026-04-01',
    endDate: '2026-04-15',
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    warrantyMonths: 0,
    status: 'DRAFT',
    contractNumber: '',
    contractStatus: 'DRAFT',
    contractPostCompletionEditedFields: [],
    postCompletionEditedFields: [],
    editHistory: [],
    createdById: PURCHASING.id,
    createdByName: PURCHASING.name,
    createdByRole: PURCHASING.role,
    createdAt: '2026-04-01T08:00:00.000Z',
    updatedAt: '2026-04-01T08:00:00.000Z',
    ...overrides,
  };
}

function makeLegacyUnder5mLaborPo(overrides?: Partial<PurchaseOrder>): PurchaseOrder {
  return {
    id: 'po-labor-4m',
    poNumber: 'PO-NK-2026-001-02',
    revision: 0,
    poDate: '2026-04-02',
    refText: '',
    partnerType: 'LABOR',
    partnerCode: 'THO-MQ',
    partnerName: 'Tổ thợ Điện Minh Quân',
    partnerAttention: '',
    partnerAddress: 'Hà Nội',
    partnerEmail: '',
    partnerMobile: '0909888777',
    partnerTaxCode: '001088001234',
    partnerIdCard: '001088001234',
    workScope: 'Nhân công lắp đặt đèn chiếu sáng khu lễ tân',
    preTaxAmount: 4_444_444,
    vatPercent: 0,
    laborWorkItems: [
      {
        id: 'lw-1',
        name: 'Nhân công lắp đặt đèn chiếu sáng',
        quantity: 1,
        unit: 'Gói',
        acceptanceCriteria: 'Hoạt động ổn định',
        netAmount: 4_000_000,
        grossAmount: 4_444_444,
        unitPriceGross: 4_444_444,
      },
    ],
    laborTotalNet: 4_000_000,
    laborTncnTax: 444_444,
    laborTotalGross: 4_444_444,
    contractNumber: '02/2026/HĐGKTG-NK',
    hdgktgData: {
      contractDate: '2026-04-02',
      partyBName: 'Tổ thợ Điện Minh Quân',
      partyBIdCard: '001088001234',
      partyBIdDate: '01/01/2021',
      partyBIdPlace: 'Cục CS',
      partyBAddress: 'Hà Nội',
      partyBPhone: '0909888777',
      workScope: 'Nhân công lắp đặt đèn chiếu sáng',
      workLocation: 'Hà Nội',
      startDate: '2026-04-02',
      endDate: '2026-04-05',
      boqItems: [
        {
          id: 'boq-1',
          name: 'Nhân công lắp đặt đèn chiếu sáng',
          unit: 'Gói',
          quantity: 1,
          unitPrice: 4_444_444,
          amount: 4_444_444,
        },
      ],
      liquidationTncnRate: 10,
      acceptanceProposedGross: 4_444_444,
      acceptanceApprovedGross: 4_444_444,
    } as unknown as PurchaseOrder['hdgktgData'],
    installments: [
      {
        id: 'inst-l1',
        label: 'Quyết toán 100%',
        percent: 100,
        amount: 4_444_444,
        dueCondition: 'Sau nghiệm thu',
        paymentDays: 7,
        isPaid: true,
        paidDate: '2026-04-05',
        voucherNumber: 'UNC-001',
      },
    ],
    bankAccountNumber: '1900223344',
    bankName: 'Techcombank',
    bankAccountHolder: 'Tổ thợ Điện Minh Quân',
    startDate: '2026-04-02',
    endDate: '2026-04-05',
    warrantyMode: 'NONE',
    warrantyRetentionPercent: 0,
    warrantyMonths: 0,
    status: 'COMPLETED',
    contractStatus: 'COMPLETED',
    contractPostCompletionEditedFields: [],
    postCompletionEditedFields: [],
    editHistory: [],
    directorApproval: {
      userId: DIRECTOR.id,
      userName: DIRECTOR.name,
      signedAt: '2026-04-03T10:00:00.000Z',
    },
    createdById: PURCHASING.id,
    createdByName: PURCHASING.name,
    createdByRole: PURCHASING.role,
    createdAt: '2026-04-02T08:00:00.000Z',
    updatedAt: '2026-04-02T08:00:00.000Z',
    ...overrides,
  };
}

function makeFieldProposal(overrides?: Partial<FieldPoProposal>): FieldPoProposal {
  return {
    id: 'prop-1',
    projectId: 'proj-1',
    targetType: 'LABOR',
    partnerName: 'Tổ thợ Sơn bả Anh Hùng',
    workScope: 'Sơn bả tường khu phòng họp',
    amount: 3_500_000,
    phone: '0909333444',
    idCardNumber: '001089001234',
    idCardFrontUrl: 'https://cdn.example/front.jpg',
    idCardBackUrl: 'https://cdn.example/back.jpg',
    hasInvoice: false,
    isPaidFromAdvance: false,
    status: 'PENDING_PURCHASING',
    createdById: SUPERVISOR.id,
    createdByName: SUPERVISOR.name,
    createdByRole: SUPERVISOR.role,
    createdAt: '2026-04-02T09:00:00.000Z',
    updatedAt: '2026-04-02T09:00:00.000Z',
    ...overrides,
  };
}

describe('Quy tắc miễn thuế TNCN 10% cho nhân công dưới 5.000.000 VNĐ', () => {
  it('Miễn thuế TNCN (0%) khi tổng tiền Net < 5.000.000 VNĐ và tính 10% khi >= 5.000.000 VNĐ', () => {
    assert.equal(LABOR_TNCN_EXEMPT_THRESHOLD_VND, 5_000_000);
    assert.equal(getLaborTncnRateForNet(2_400_000), 0);
    assert.equal(getLaborTncnRateForNet(4_000_000), 0);
    assert.equal(getLaborTncnRateForNet(4_999_999), 0);
    assert.equal(getLaborTncnRateForNet(5_000_000), 10);
    assert.equal(getLaborTncnRateForNet(10_000_000), 10);

    const calc24 = calculateLaborNetToGross([
      { id: '1', name: 'Đổ bê tông bệ máy', quantity: 1, unit: 'Gói', netAmount: 2_400_000 },
    ]);
    assert.equal(calc24.totalNet, 2_400_000);
    assert.equal(calc24.tncnTax, 0);
    assert.equal(calc24.totalGross, 2_400_000);

    const calc40 = calculateLaborNetToGross([
      { id: '1', name: 'Thợ lắp đèn', quantity: 1, unit: 'Gói', netAmount: 4_000_000 },
    ]);
    assert.equal(calc40.totalNet, 4_000_000);
    assert.equal(calc40.tncnTax, 0);
    assert.equal(calc40.totalGross, 4_000_000);

    const calc50 = calculateLaborNetToGross([
      { id: '1', name: 'Tổ thợ thạch cao', quantity: 1, unit: 'Gói', netAmount: 5_000_000 },
    ]);
    assert.equal(calc50.totalNet, 5_000_000);
    assert.equal(calc50.totalGross, Math.round(5_000_000 / 0.9));
    assert.equal(calc50.tncnTax, calc50.totalGross - 5_000_000);
  });

  it('Thanh lý HĐGKTG tự động áp dụng thuế TNCN 0% cho PO nhân công dưới 5 triệu', () => {
    const basePo = makeLegacyUnder5mLaborPo();
    const newUnder5mPo = makeLegacyUnder5mLaborPo({
      preTaxAmount: 4_000_000,
      laborTotalNet: 4_000_000,
      laborTncnTax: 0,
      laborTotalGross: 4_000_000,
      hdgktgData: {
        ...basePo.hdgktgData!,
        liquidationTncnRate: undefined,
        boqItems: [
          {
            id: 'boq-1',
            name: 'Lắp đèn',
            unit: 'Gói',
            quantity: 1,
            unitPrice: 4_000_000,
            amount: 4_000_000,
          },
        ],
        acceptanceApprovedGross: 4_000_000,
      },
    });
    assert.equal(resolveLaborTncnRateForPo(newUnder5mPo), 0);
    const liq = computeHdgktgLiquidation(newUnder5mPo);
    assert.equal(liq.tncnRate, 0);
    assert.equal(liq.tncnWithheld, 0);
    assert.equal(liq.netPayable, 4_000_000);
  });
});

describe('Chức năng Hủy bỏ Đề xuất / PO & Lưu vết minh bạch', () => {
  it('Phân quyền chính xác: chỉ Lead PM, Purchasing, Giám đốc được hủy và khóa tuyệt đối khi đã APPROVED hoặc đã chi tiền', () => {
    const draftPo = makeDraftPo();
    const approvedPo = makeDraftPo({
      id: 'po-approved',
      directorApproval: {
        userId: DIRECTOR.id,
        userName: DIRECTOR.name,
        signedAt: '2026-04-02T10:00:00.000Z',
      },
    });
    const paidPo = makeDraftPo({
      id: 'po-paid',
      installments: [
        {
          id: 'i1',
          label: 'Đợt 1',
          percent: 50,
          amount: 5_400_000,
          dueCondition: 'Tạm ứng',
          paymentDays: 7,
          isPaid: true,
          paidDate: '2026-04-03',
        },
      ],
    });
    const proj = makeBaseProject({ purchaseOrders: [draftPo, approvedPo, paidPo] });

    assert.equal(canCancelProposalOrPo(LEAD_PM, proj, { kind: 'PO', po: draftPo }), true);
    assert.equal(canCancelProposalOrPo(PURCHASING, proj, { kind: 'PO', po: draftPo }), true);
    assert.equal(canCancelProposalOrPo(DIRECTOR, proj, { kind: 'PO', po: draftPo }), true);

    assert.equal(canCancelProposalOrPo(OTHER_PM, proj, { kind: 'PO', po: draftPo }), false);
    assert.equal(canCancelProposalOrPo(ACCOUNTANT, proj, { kind: 'PO', po: draftPo }), false);
    assert.equal(canCancelProposalOrPo(SUPERVISOR, proj, { kind: 'PO', po: draftPo }), false);

    // Khóa tuyệt đối khi đã Giám đốc duyệt hoặc đã có thanh toán (kể cả Giám đốc)
    assert.equal(canCancelProposalOrPo(DIRECTOR, proj, { kind: 'PO', po: approvedPo }), false);
    assert.equal(canCancelProposalOrPo(PURCHASING, proj, { kind: 'PO', po: approvedPo }), false);
    assert.equal(canCancelProposalOrPo(DIRECTOR, proj, { kind: 'PO', po: paidPo }), false);
    assert.equal(
      canCancelProposalOrPo(DIRECTOR, proj, { kind: 'PO', po: draftPo, paidAmount: 1_000_000 }),
      false
    );
  });

  it('Hủy PO bản nháp: bắt buộc lý do, lưu vết, xóa cảnh báo, trừ ngân sách & ẩn KT-02 chưa chi', () => {
    const draftPo = makeDraftPo();
    const kt02: Kt02Entry = {
      id: 'kt02-draft-1',
      purchaseOrderId: draftPo.id,
      category: 'Vật tư - Thiết bị đặt mua',
      contractorName: draftPo.partnerName,
      workContent: draftPo.workScope,
      preTaxAmount: draftPo.preTaxAmount,
      vatPercent: draftPo.vatPercent,
      tncnPercent: 0,
      hasWarrantyRetention: false,
      isSettled: false,
      installments: [],
      status: 'Nháp Kế toán',
      recordState: 'ACTIVE',
      createdById: PURCHASING.id,
      createdByName: PURCHASING.name,
      createdAt: '2026-04-01T08:00:00.000Z',
      updatedAt: '2026-04-01T08:00:00.000Z',
    } as unknown as Kt02Entry;
    const proj = makeBaseProject({
      purchaseOrders: [draftPo],
      kt02Entries: [kt02],
    });

    // Chặn nếu lý do trống / quá ngắn
    const badRes = applyCancelPurchaseOrder(proj, draftPo.id, LEAD_PM, '  ');
    assert.equal(badRes.ok, false);

    // Hủy hợp lệ
    const res = applyCancelPurchaseOrder(
      proj,
      draftPo.id,
      LEAD_PM,
      'Đổi nhà cung cấp sơn khác giá tốt hơn'
    );
    assert.equal(res.ok, true);
    assert.ok(res.project);
    const cancelledPo = res.project.purchaseOrders?.find((p) => p.id === draftPo.id);
    assert.equal(cancelledPo?.status, 'CANCELLED');
    assert.equal(cancelledPo?.cancelledByName, LEAD_PM.name);
    assert.equal(cancelledPo?.cancelReason, 'Đổi nhà cung cấp sơn khác giá tốt hơn');
    assert.ok(res.notificationMessage?.includes(LEAD_PM.name));
    assert.ok(res.notificationMessage?.includes('Đổi nhà cung cấp sơn khác giá tốt hơn'));

    // Kiểm tra KT-02 chưa chi đã chuyển sang DELETED
    assert.equal(res.project.kt02Entries?.[0].recordState, 'DELETED');

    // Kiểm tra cảnh báo đỏ & tổng ngân sách KPI đã giảm về 0
    const alertsAfter = evaluatePurchaseOrdersTabAlerts(res.project, DIRECTOR);
    assert.equal(alertsAfter.length, 0);

    const rows = buildUnifiedPoTableRows(res.project, DIRECTOR);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].isCancelled, true);
    assert.equal(rows[0].cancelMeta?.byName, LEAD_PM.name);
    const kpis = computeUnifiedPoTabKpis(rows, 'ACCOUNTANT');
    assert.equal(kpis[0].valueText, '0 ₫');
    assert.match(kpis[0].subText || '', /^0 hồ sơ/);

    // Chỉ Giám đốc mới được Xóa hẳn dòng đã hủy
    assert.equal(canHardDeleteCancelledRecord(PURCHASING, 'CANCELLED'), false);
    assert.equal(canHardDeleteCancelledRecord(DIRECTOR, 'CANCELLED'), true);
    const nonDirDel = applyHardDeleteCancelledItem(res.project, 'PO', draftPo.id, PURCHASING);
    assert.equal(nonDirDel.ok, false);

    const dirDel = applyHardDeleteCancelledItem(res.project, 'PO', draftPo.id, DIRECTOR);
    assert.equal(dirDel.ok, true);
    assert.equal(dirDel.project?.purchaseOrders?.length, 0);
  });

  it('Hủy Đề xuất công trường chưa lập PO lưu vết và tắt cảnh báo chờ lập PO', () => {
    const prop = makeFieldProposal();
    const proj = makeBaseProject({ fieldPoProposals: [prop] });

    const beforeAlerts = evaluatePurchaseOrdersTabAlerts(proj, PURCHASING);
    assert.ok(beforeAlerts.length > 0);

    const res = applyCancelFieldProposal(proj, prop.id, PURCHASING, 'Đề xuất bị trùng lặp');
    assert.equal(res.ok, true);
    const cancelledProp = res.project?.fieldPoProposals?.find((p) => p.id === prop.id);
    assert.equal(cancelledProp?.status, 'CANCELLED');
    assert.equal(cancelledProp?.cancelReason, 'Đề xuất bị trùng lặp');

    const afterAlerts = evaluatePurchaseOrdersTabAlerts(res.project!, PURCHASING);
    assert.equal(afterAlerts.length, 0);
  });
});

describe('Chức năng Điều chỉnh PO (Rev.01/02) & gỡ thừa thuế TNCN 10% khỏi KT-02', () => {
  it('Cho phép Purchasing / Kế toán / Giám đốc điều chỉnh PO nhân công < 5 triệu đã duyệt & đã chi tiền và gỡ sạch 444.444đ TNCN khỏi KT-02', () => {
    const legacyPo = makeLegacyUnder5mLaborPo();
    const linkedDntt = {
      id: 'dntt-1',
      requestNumber: 'DNTT-NK-02-1',
      requestDate: '2026-04-04',
      projectId: 'proj-1',
      poId: legacyPo.id,
      poNumberDisplay: legacyPo.poNumber,
      installmentId: 'inst-l1',
      installmentLabel: 'Quyết toán 100%',
      installmentOrder: 1,
      partnerName: legacyPo.partnerName,
      basisType: 'CONTRACT',
      basisLabel: 'HĐGKTG 02/2026',
      basisNumber: '02/2026/HĐGKTG-NK',
      contractTotalAmount: 4_444_444,
      requestedAmount: 4_444_444,
      actualPaymentAmount: 4_000_000,
      paymentDueDate: '2026-04-12',
      bankAccountNumber: '1900223344',
      bankName: 'Techcombank',
      bankAccountHolder: legacyPo.partnerName,
      isLaborTncnContract: true,
      laborGrossAmount: 4_444_444,
      laborTncnTaxAmount: 444_444,
      laborNetAmount: 4_000_000,
      status: 'PAID',
      paidDate: '2026-04-05',
      createdById: PURCHASING.id,
      createdByName: PURCHASING.name,
      createdAt: '2026-04-04T08:00:00.000Z',
      updatedAt: '2026-04-05T08:00:00.000Z',
    } as unknown as PaymentRequest;

    const linkedKt02 = {
      id: 'kt02-l1',
      purchaseOrderId: legacyPo.id,
      category: 'Tổ thợ - Nhân công',
      contractorName: legacyPo.partnerName,
      workContent: legacyPo.workScope,
      preTaxAmount: 4_444_444,
      vatPercent: 0,
      tncnPercent: 0,
      hasWarrantyRetention: false,
      isSettled: true,
      settledAmount: 4_444_444,
      installments: [
        {
          id: `kt02-po-${legacyPo.id}-inst-l1`,
          label: 'Quyết toán 100%',
          amount: 4_444_444,
          date: '2026-04-05',
          note: 'UNC-001',
          approved: true,
        },
      ],
      status: 'Đã quyết toán',
      recordState: 'ACTIVE',
      createdById: PURCHASING.id,
      createdByName: PURCHASING.name,
      createdAt: '2026-04-02T08:00:00.000Z',
      updatedAt: '2026-04-05T08:00:00.000Z',
    } as unknown as Kt02Entry;

    const proj = makeBaseProject({
      purchaseOrders: [legacyPo],
      paymentRequests: [linkedDntt],
      kt02Entries: [linkedKt02],
    });

    assert.equal(isLaborPoEligibleForUnder5mTncnRelief(legacyPo), true);
    assert.equal(canAdjustExistingPo(PURCHASING, legacyPo), true);
    assert.equal(canAdjustExistingPo(ACCOUNTANT, legacyPo), true);
    assert.equal(canAdjustExistingPo(DIRECTOR, legacyPo), true);
    assert.equal(canAdjustExistingPo(LEAD_PM, legacyPo), false);

    // Thực hiện điều chỉnh PO với tài khoản Kế toán
    const res = applyPoAdjustmentWithRevision(proj, legacyPo.id, ACCOUNTANT, {
      reason: QUICK_TNCN_UNDER_5M_REASON,
      laborWorkItems: [
        {
          id: 'lw-1',
          name: 'Nhân công lắp đặt đèn chiếu sáng',
          quantity: 1,
          unit: 'Gói',
          netAmount: 4_000_000,
        },
      ],
    });

    assert.equal(res.ok, true);
    assert.ok(res.updatedPo);
    assert.ok(res.project);
    assert.ok(res.revisionRecord);

    // 1. PO cập nhật về 4.000.000đ, TNCN = 0, lên Rev.01, ghi nhận lịch sử & ô bôi vàng
    assert.equal(res.updatedPo.preTaxAmount, 4_000_000);
    assert.equal(res.updatedPo.laborTotalNet, 4_000_000);
    assert.equal(res.updatedPo.laborTncnTax, 0);
    assert.equal(res.updatedPo.laborTotalGross, 4_000_000);
    assert.equal(res.updatedPo.revision, 1);
    assert.equal(res.updatedPo.poRevisions?.length, 1);
    assert.equal(res.revisionRecord.deltaAmount, -444_444);
    assert.equal(res.revisionRecord.reason, QUICK_TNCN_UNDER_5M_REASON);
    assert.ok(res.updatedPo.lastAdjustedFields?.includes('laborTncnTax'));
    assert.ok(res.updatedPo.lastAdjustedFields?.includes('totalAmount'));
    assert.equal(isLaborPoEligibleForUnder5mTncnRelief(res.updatedPo), false);

    // 2. HĐGKTG tự động đồng bộ thuế TNCN = 0% và giá trị quyết toán = 4.000.000đ
    assert.equal(res.updatedPo.hdgktgData?.liquidationTncnRate, 0);
    assert.equal(res.updatedPo.hdgktgData?.acceptanceApprovedGross, 4_000_000);

    // 3. ĐNTT tự động đồng bộ về 0đ thuế TNCN, 4.000.000đ Gross & Net
    const updatedDntt = res.project.paymentRequests?.[0];
    assert.equal(updatedDntt?.contractTotalAmount, 4_000_000);
    assert.equal(updatedDntt?.requestedAmount, 4_000_000);
    assert.equal(updatedDntt?.laborGrossAmount, 4_000_000);
    assert.equal(updatedDntt?.laborTncnTaxAmount, 0);
    assert.equal(updatedDntt?.laborNetAmount, 4_000_000);

    // 4. Bảng KT-02 gỡ sạch 444.444đ thuế thừa khỏi cả giá trị HĐ và số đã thanh toán!
    const updatedKt02 = res.project.kt02Entries?.[0];
    assert.ok(updatedKt02);
    const metrics = computeKt02RowMetrics(updatedKt02);
    assert.equal(metrics.effectiveBaseline, 4_000_000);
    assert.equal(metrics.paidTotal, 4_000_000);
    assert.equal(updatedKt02.tncnPercent, 0);
  });
});

describe('Hủy bỏ & Xóa hẳn mục Nhà thầu dự kiến chưa lập PO (UNLINKED_CONTRACTOR) và Đề xuất chưa chi', () => {
  function makeExpectedContractor(overrides?: Partial<ProjectContractor>): ProjectContractor {
    return {
      id: 'ctr-tho-ne',
      name: 'Thợ nề',
      trade: 'Xây trát hoàn thiện',
      quotedAmount: 15_000_000,
      note: '',
      status: 'Dự kiến',
      ...overrides,
    };
  }

  it('Phân quyền Hủy bỏ & Xóa hẳn cho mục Chưa lập PO · Nhà thầu dự kiến', () => {
    const ctr = makeExpectedContractor();
    const proj = makeBaseProject({ contractors: [ctr] });

    // Hủy bỏ: Lead PM, Purchasing, Director được phép; PM khác, Kế toán, Giám sát bị chặn
    assert.equal(canCancelProposalOrPo(LEAD_PM, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canCancelProposalOrPo(PURCHASING, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canCancelProposalOrPo(DIRECTOR, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canCancelProposalOrPo(OTHER_PM, proj, { kind: 'CONTRACTOR', contractor: ctr }), false);
    assert.equal(canCancelProposalOrPo(ACCOUNTANT, proj, { kind: 'CONTRACTOR', contractor: ctr }), false);
    assert.equal(canCancelProposalOrPo(SUPERVISOR, proj, { kind: 'CONTRACTOR', contractor: ctr }), false);

    // Xóa hẳn: Giám đốc, PM, Purchasing được phép; Kế toán, Giám sát bị chặn
    assert.equal(canHardDeleteUnlinkedOrProposedItem(DIRECTOR, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(LEAD_PM, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(PURCHASING, proj, { kind: 'CONTRACTOR', contractor: ctr }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(ACCOUNTANT, proj, { kind: 'CONTRACTOR', contractor: ctr }), false);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(SUPERVISOR, proj, { kind: 'CONTRACTOR', contractor: ctr }), false);

    // Nếu đã gắn PO đang hoạt động thì khóa cả Hủy bỏ lẫn Xóa hẳn
    const linkedPo = makeDraftPo({ linkedContractorId: ctr.id });
    const projWithPo = makeBaseProject({ contractors: [ctr], purchaseOrders: [linkedPo] });
    assert.equal(canCancelProposalOrPo(DIRECTOR, projWithPo, { kind: 'CONTRACTOR', contractor: ctr }), false);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(DIRECTOR, projWithPo, { kind: 'CONTRACTOR', contractor: ctr }), false);
  });

  it('Hủy bỏ mục dự kiến -> gạch ngang ĐÃ HỦY BỎ, tắt huy hiệu đỏ PO, trừ KPI & loại khỏi KT-02', () => {
    const ctr1 = makeExpectedContractor({ id: 'ctr-1', name: 'Thợ nề', quotedAmount: 15_000_000 });
    const ctr2 = makeExpectedContractor({ id: 'ctr-2', name: 'Thợ điện', quotedAmount: 10_000_000 });
    const proj = makeBaseProject({ contractors: [ctr1, ctr2] });
    proj.kt02Entries = syncContractorsToKt02Entries(proj.contractors, proj.kt02Entries, DIRECTOR);

    // Trước khi hủy: 2 mục chưa lập PO -> huy hiệu đỏ tab PO của Purchasing = 2
    const beforeCounts = evaluateWorkspaceTabPendingCounts(proj, PURCHASING);
    assert.equal(beforeCounts.purchaseOrders, 2);

    const cancelRes = applyCancelContractor(proj, ctr1.id, LEAD_PM, 'Không thuê đội nề ngoài, tự thi công');
    assert.equal(cancelRes.ok, true);
    assert.ok(cancelRes.project);

    const updatedCtr1 = cancelRes.project.contractors?.find((c) => c.id === ctr1.id);
    assert.equal(updatedCtr1?.status, 'Đã hủy bỏ');
    assert.equal(updatedCtr1?.cancelledByName, LEAD_PM.name);
    assert.equal(updatedCtr1?.cancelReason, 'Không thuê đội nề ngoài, tự thi công');

    // Kiểm tra bảng Unified PO: dòng Thợ nề có isCancelled = true và bị trừ khỏi KPI
    const rows = buildUnifiedPoTableRows(cancelRes.project, DIRECTOR);
    const cancelledRow = rows.find((r) => r.contractor?.id === ctr1.id);
    assert.ok(cancelledRow);
    assert.equal(cancelledRow.isCancelled, true);
    assert.equal(cancelledRow.cancelMeta?.reason, 'Không thuê đội nề ngoài, tự thi công');

    const kpis = computeUnifiedPoTabKpis(rows, 'ACCOUNTANT');
    assert.equal(kpis[0].valueText, '10.000.000 ₫');

    // Kiểm tra KT-02: mục Thợ nề chuyển sang DELETED và syncContractorsToKt02Entries không tạo lại
    const kt02After = syncContractorsToKt02Entries(
      cancelRes.project.contractors,
      cancelRes.project.kt02Entries,
      DIRECTOR
    );
    const kt02Ctr1 = kt02After.find((e) => e.contractorId === ctr1.id);
    assert.equal(kt02Ctr1?.recordState, 'DELETED');

    // Huy hiệu đỏ giảm đi 1
    const afterCancelCounts = evaluateWorkspaceTabPendingCounts(cancelRes.project, PURCHASING);
    assert.equal(afterCancelCounts.purchaseOrders, 1);

    // Xóa hẳn mục dự kiến Thợ điện (đang chưa lập PO) bởi Purchasing
    const delRes = applyHardDeleteCancelledItem(cancelRes.project, 'CONTRACTOR', ctr2.id, PURCHASING);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.project?.contractors?.some((c) => c.id === ctr2.id), false);

    // Huy hiệu đỏ tab PO về 0!
    const afterDeleteCounts = evaluateWorkspaceTabPendingCounts(delRes.project!, PURCHASING);
    assert.equal(afterDeleteCounts.purchaseOrders, 0);
  });

  it('Cho phép PM / Purchasing / Giám đốc xóa hẳn Đề xuất công trường chưa lập PO', () => {
    const prop = makeFieldProposal({ id: 'prop-empty', partnerName: 'Huy - bảng hiệu' });
    const proj = makeBaseProject({ fieldPoProposals: [prop] });

    assert.equal(canHardDeleteUnlinkedOrProposedItem(LEAD_PM, proj, { kind: 'PROPOSAL', proposal: prop }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(PURCHASING, proj, { kind: 'PROPOSAL', proposal: prop }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(DIRECTOR, proj, { kind: 'PROPOSAL', proposal: prop }), true);
    assert.equal(canHardDeleteUnlinkedOrProposedItem(SUPERVISOR, proj, { kind: 'PROPOSAL', proposal: prop }), false);

    const res = applyHardDeleteCancelledItem(proj, 'PROPOSAL', prop.id, LEAD_PM);
    assert.equal(res.ok, true);
    assert.equal(res.project?.fieldPoProposals?.length, 0);
  });
});

