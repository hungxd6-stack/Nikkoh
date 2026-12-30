import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  applyProjectInfoBudgetUpdate,
  calculateBonusDistribution,
  getEffectiveContractValue,
} from './calculations';
import {
  applyConfirmClientPaymentStage,
  applyRevokeClientPaymentStage,
  applyUpdateClientPaymentTerms,
  calculateClientPaymentSchedule,
  splitClientReceiptAmount,
  canConfirmClientPayment,
  canEditClientPaymentTerms,
  canRevokeClientPayment,
  evaluateClientPaymentTimelineBar,
  evaluateClientSettlementHandoverReminder,
  isClientSettlementLocked,
  validateClientPaymentTerms,
} from './clientPayments';

function makeUser(overrides: Partial<UserAccount>): UserAccount {
  return {
    id: 'u-1',
    name: 'Test User',
    email: 'test@nikkoh.vn',
    passwordHash: 'hash',
    role: 'ACCOUNTANT',
    status: 'ACTIVE',
    createdBy: 'SYSTEM',
    createdAt: '2026-01-01',
    phone: '0900000000',
    salary: 20_000_000,
    onTimeRate: 95,
    qaScore: 95,
    completedCount: 5,
    specialty: 'Kế toán',
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'prj-cp-1',
    code: 'NKH-2026-099',
    name: 'Hoàn thiện Nội thất Văn phòng Orion',
    client: 'Công ty TNHH Orion',
    location: 'Quận 1, TP.HCM',
    startDate: '2026-01-10',
    endDate: '2026-06-30',
    contractValue: 2_000_000_000,
    estimatedSubcontractorCost: 1_200_000_000,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 25,
    bonusPoolRate: 12,
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: 'u-admin',
    createdByRole: 'SUPER_ADMIN',
    stage: 'IN_EXECUTION',
    directorId: 'u-dir',
    rejectedDirectorIds: [],
    teamMemberIds: ['u-dir', 'u-pm'],
    leadPmId: 'u-pm',
    questSlots: [],
    expenses: [],
    kt02Entries: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'DOC-1',
      revision: 'Rev.01',
      issueDate: '2026-01-10',
      designer: 'Nikkoh',
      drawingBasis: 'TKCS',
      contactPerson: 'Admin',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    warrantyDurationMonths: 12,
    warrantyRetentionPercent: 5,
    ...overrides,
  };
}

describe('Client Payment Terms & Cashflow Tracking', () => {
  it('computes Cash Retention schedule (30% + 40% + 25% + 5% = 100%) with exact VNĐ sum including variations', () => {
    const project = makeProject({
      contractValue: 2_000_000_000,
      contractVariations: [
        {
          id: 'var-1',
          title: 'Phát sinh hệ đèn LED',
          amount: 200_000_000,
          createdAt: '2026-03-01',
          createdBy: 'Admin',
          note: '',
        },
      ],
      warrantyRetentionPercent: 5,
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'CASH_RETENTION',
      },
    });

    const summary = calculateClientPaymentSchedule(project, '2026-04-15');
    assert.equal(summary.effectiveContractValue, 2_200_000_000);
    assert.equal(summary.validation.isValid, true);
    assert.equal(summary.validation.totalPercent, 100);
    assert.equal(summary.stages[0].percent, 30);
    assert.equal(summary.stages[0].expectedAmount, 660_000_000);
    assert.equal(summary.stages[1].percent, 40);
    assert.equal(summary.stages[1].expectedAmount, 880_000_000);
    assert.equal(summary.stages[2].percent, 25);
    assert.equal(summary.stages[2].expectedAmount, 550_000_000);
    assert.equal(summary.warrantyRow.percent, 5);
    assert.equal(summary.warrantyRow.expectedRetentionAmount, 110_000_000);
    assert.equal(
      summary.stages[0].expectedAmount +
        summary.stages[1].expectedAmount +
        summary.stages[2].expectedAmount +
        summary.warrantyRow.expectedRetentionAmount,
      summary.effectiveContractValue
    );
    assert.equal(summary.totalReceivedFromClient, 0);
    assert.equal(summary.totalRemainingFromClient, 2_200_000_000);
  });

  it('merges 5% warranty into Settlement when Bank Guarantee mode is active and tracks guarantee expiry alerts', () => {
    const project = makeProject({
      contractValue: 1_000_000_000,
      warrantyRetentionPercent: 5,
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
        warrantyGuaranteeStartDate: '2025-05-01',
        warrantyGuaranteeEndDate: '2026-05-01',
      },
    });

    // Active (more than 15 days before expiry)
    const activeSummary = calculateClientPaymentSchedule(project, '2026-04-01');
    assert.equal(activeSummary.isBankGuarantee, true);
    assert.equal(activeSummary.validation.isValid, true);
    assert.equal(activeSummary.stages[2].percent, 30);
    assert.equal(activeSummary.stages[2].expectedAmount, 300_000_000);
    assert.match(activeSummary.stages[2].note ?? '', /Đã gộp 5% Bảo lãnh bảo hành/);
    assert.equal(activeSummary.warrantyRow.expectedRetentionAmount, 0);
    assert.equal(activeSummary.warrantyRow.guaranteeStatus, 'ACTIVE');
    assert.equal(activeSummary.warrantyRow.shouldShowGuaranteeExpiryAlert, false);

    // Expiring soon (10 days remaining)
    const soonSummary = calculateClientPaymentSchedule(project, '2026-04-21');
    assert.equal(soonSummary.warrantyRow.guaranteeStatus, 'EXPIRING_SOON');
    assert.equal(soonSummary.warrantyRow.guaranteeDaysRemaining, 10);
    assert.equal(soonSummary.warrantyRow.shouldShowGuaranteeExpiryAlert, true);
    assert.equal(soonSummary.warrantyRow.shouldDispatchGuaranteeExpiryNotification, true);

    // Pre-expiry alert sent -> EXPIRING_SOON deduplicated, but EXPIRED on 2026-05-01 MUST still dispatch!
    const preAlertedProject = makeProject({
      ...project,
      clientPaymentTracking: {
        stages: {
          ADVANCE_1: { stage: 'ADVANCE_1', received: false, actualAmount: 0 },
          PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
          SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
        },
        revocationHistory: [],
        warrantyGuaranteePreExpiryAlertSentAt: '2026-04-21T08:00:00.000Z',
      },
    });
    const soonDedupSummary = calculateClientPaymentSchedule(preAlertedProject, '2026-04-22');
    assert.equal(soonDedupSummary.warrantyRow.shouldShowGuaranteeExpiryAlert, true);
    assert.equal(soonDedupSummary.warrantyRow.shouldDispatchGuaranteeExpiryNotification, false);

    // Expired on exact date -> STILL dispatches exact expiry notification even after pre-expiry warning
    const expiredSummary = calculateClientPaymentSchedule(preAlertedProject, '2026-05-01');
    assert.equal(expiredSummary.warrantyRow.guaranteeStatus, 'EXPIRED');
    assert.equal(
      expiredSummary.warrantyRow.guaranteeAlertMessage,
      'Dự án Hoàn thiện Nội thất Văn phòng Orion đã hết thời hạn Bảo lãnh bảo hành (Ngày 01/05/2026). Đề nghị Kế toán và Giám đốc thực hiện thủ tục giải tỏa chứng thư bảo lãnh với ngân hàng.'
    );
    assert.equal(expiredSummary.warrantyRow.shouldDispatchGuaranteeExpiryNotification, true);

    // Deduplicated once exact-expiry alert sent
    const sentProject = makeProject({
      ...project,
      clientPaymentTracking: {
        stages: {
          ADVANCE_1: { stage: 'ADVANCE_1', received: false, actualAmount: 0 },
          PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
          SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
        },
        revocationHistory: [],
        warrantyGuaranteePreExpiryAlertSentAt: '2026-04-21T08:00:00.000Z',
        warrantyGuaranteeExpiryAlertSentAt: '2026-05-01T08:00:00.000Z',
      },
    });
    const dedupSummary = calculateClientPaymentSchedule(sentProject, '2026-05-02');
    assert.equal(dedupSummary.warrantyRow.shouldShowGuaranteeExpiryAlert, true);
    assert.equal(dedupSummary.warrantyRow.shouldDispatchGuaranteeExpiryNotification, false);
  });

  it('rejects payment terms exceeding 100% or invalid guarantee date range', () => {
    const overCash = validateClientPaymentTerms(
      { advance1Percent: 50, payment2Percent: 48, warrantyMode: 'CASH_RETENTION' },
      5
    );
    assert.equal(overCash.isValid, false);
    assert.match(overCash.error ?? '', /vượt quá 100%/);

    const badDates = validateClientPaymentTerms(
      {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
        warrantyGuaranteeStartDate: '2026-06-01',
        warrantyGuaranteeEndDate: '2026-05-01',
      },
      5
    );
    assert.equal(badDates.isValid, false);
    assert.match(badDates.error ?? '', /không được nhỏ hơn/);
  });

  it('confirms client payment receipt and reconciles actual Thu - Chi cashflow gap', () => {
    const accountant = makeUser({ id: 'u-acc', name: 'Lê Thu Hà', role: 'ACCOUNTANT' });
    const pm = makeUser({ id: 'u-pm', name: 'Phạm Hoàng Nam', role: 'PM' });

    assert.equal(canConfirmClientPayment(accountant), true);
    assert.equal(canConfirmClientPayment(pm), false);
    assert.equal(canRevokeClientPayment(pm), false);

    const project = makeProject({
      contractValue: 1_000_000_000,
      expenses: [
        {
          id: 'exp-1',
          category: 'Vật tư hoàn thiện',
          description: 'Gỗ An Cường đợt 1',
          preTaxAmount: 100_000_000,
          vatPercent: 10,
          tncnPercent: 0,
          approvalStatus: 'Đã duyệt',
          enteredBy: 'Lê Thu Hà',
          enteredByRole: 'ACCOUNTANT',
          attachmentName: 'hd1.pdf',
          date: '2026-02-01',
        },
      ],
    });

    const pmAttempt = applyConfirmClientPaymentStage(project, pm, {
      stage: 'ADVANCE_1',
      actualAmount: 300_000_000,
      receivedDate: '2026-01-20',
    });
    assert.equal(pmAttempt.ok, false);

    const okRes = applyConfirmClientPaymentStage(
      project,
      accountant,
      {
        stage: 'ADVANCE_1',
        actualAmount: 295_000_000,
        receivedDate: '2026-01-20',
        voucherNumber: 'UNC-2026-001',
      },
      '2026-01-20T09:30:00.000Z'
    );
    assert.equal(okRes.ok, true);
    if (!okRes.ok) return;

    const summary = calculateClientPaymentSchedule(okRes.project, '2026-02-15');
    assert.equal(summary.stages[0].received, true);
    assert.equal(summary.stages[0].actualAmount, 295_000_000);
    assert.equal(summary.stages[0].voucherNumber, 'UNC-2026-001');
    assert.equal(summary.totalReceivedFromClient, 295_000_000);
    assert.equal(summary.totalRemainingFromClient, 705_000_000);
    assert.equal(summary.actualCashOutflow, 110_000_000);
    assert.equal(summary.netCashflowGap, 185_000_000);
  });

  it('revokes a confirmed payment stage with mandatory reason and preserves full audit trail', () => {
    const admin = makeUser({ id: 'u-admin', name: 'Nguyễn Minh Quân', role: 'SUPER_ADMIN' });
    const accountant = makeUser({ id: 'u-acc', name: 'Lê Thu Hà', role: 'ACCOUNTANT' });
    const pm = makeUser({ id: 'u-pm', name: 'Phạm Hoàng Nam', role: 'PM' });

    const base = makeProject();
    const confirmed = applyConfirmClientPaymentStage(
      base,
      accountant,
      {
        stage: 'PAYMENT_2',
        actualAmount: 800_000_000,
        receivedDate: '2026-04-02',
        voucherNumber: 'UNC-8899',
      },
      '2026-04-02T10:00:00.000Z'
    );
    assert.equal(confirmed.ok, true);
    if (!confirmed.ok) return;

    const pmRevoke = applyRevokeClientPaymentStage(confirmed.project, pm, {
      stage: 'PAYMENT_2',
      reason: 'Thử thu hồi',
    });
    assert.equal(pmRevoke.ok, false);

    const noReason = applyRevokeClientPaymentStage(confirmed.project, admin, {
      stage: 'PAYMENT_2',
      reason: '   ',
    });
    assert.equal(noReason.ok, false);

    const revoked = applyRevokeClientPaymentStage(
      confirmed.project,
      admin,
      {
        stage: 'PAYMENT_2',
        reason: 'Bấm nhầm dự án trên sao kê ngân hàng',
      },
      '2026-04-02T10:15:00.000Z'
    );
    assert.equal(revoked.ok, true);
    if (!revoked.ok) return;

    const summary = calculateClientPaymentSchedule(revoked.project, '2026-04-03');
    assert.equal(summary.stages[1].received, false);
    assert.equal(summary.stages[1].actualAmount, 0);
    assert.equal(summary.totalReceivedFromClient, 0);
    assert.equal(summary.revocationHistory.length, 1);
    assert.equal(summary.revocationHistory[0].previousAmount, 800_000_000);
    assert.equal(summary.revocationHistory[0].previousVoucherNumber, 'UNC-8899');
    assert.equal(summary.revocationHistory[0].reason, 'Bấm nhầm dự án trên sao kê ngân hàng');
    assert.equal(summary.revocationHistory[0].revokedByName, 'Nguyễn Minh Quân');
  });

  it('updates payment terms on active projects and resets guarantee alert timestamp when switching mode/date', () => {
    const admin = makeUser({ id: 'u-admin', name: 'Nguyễn Minh Quân', role: 'SUPER_ADMIN' });
    const project = makeProject({
      clientPaymentTracking: {
        stages: {
          ADVANCE_1: { stage: 'ADVANCE_1', received: false, actualAmount: 0 },
          PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
          SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
        },
        revocationHistory: [],
        warrantyGuaranteeExpiryAlertSentAt: '2026-03-01T00:00:00.000Z',
      },
    });

    const updated = applyUpdateClientPaymentTerms(project, admin, {
      terms: {
        advance1Percent: 35,
        payment2Percent: 35,
        warrantyMode: 'BANK_GUARANTEE',
        warrantyGuaranteeStartDate: '2026-07-01',
        warrantyGuaranteeEndDate: '2027-07-01',
      },
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
    });

    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.project.clientPaymentTerms?.advance1Percent, 35);
    assert.equal(updated.project.clientPaymentTerms?.warrantyMode, 'BANK_GUARANTEE');
    assert.equal(
      updated.project.clientPaymentTracking?.warrantyGuaranteeExpiryAlertSentAt,
      undefined
    );
  });

  it('evaluates single horizontal payment timeline bar with expected dates, progressive overdue gradient, and instant green reset on payment confirmation', () => {
    const admin = makeUser({ id: 'u-admin', name: 'Nguyễn Minh Quân', role: 'SUPER_ADMIN' });
    const accountant = makeUser({ id: 'u-acc', name: 'Trần Thị Kế Toán', role: 'ACCOUNTANT' });

    const baseProj = makeProject({
      contractValue: 1_000_000_000,
      warrantyRetentionPercent: 5,
    });

    const withDates = applyUpdateClientPaymentTerms(baseProj, admin, {
      terms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'CASH_RETENTION',
        expectedAdvance1Date: '2026-02-01',
        expectedPayment2Date: '2026-04-01',
        expectedSettlementDate: '2026-06-15',
      },
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
    });
    assert.equal(withDates.ok, true);
    if (!withDates.ok) return;

    // Confirm Advance 1 is paid
    const afterAdv1 = applyConfirmClientPaymentStage(withDates.project, accountant, {
      stage: 'ADVANCE_1',
      actualAmount: 300_000_000,
      receivedDate: '2026-02-01',
      voucherNumber: 'UNC-101',
    });
    assert.equal(afterAdv1.ok, true);
    if (!afterAdv1.ok) return;

    // 1) Before Payment 2 expected date (2026-03-20): Adv1 green (#10B981), Pay2 & Settlement upcoming (#E2E8F0)
    const beforeDue = evaluateClientPaymentTimelineBar(afterAdv1.project, '2026-03-20');
    assert.equal(beforeDue.segments.length, 4);
    assert.equal(beforeDue.segments[0].status, 'PAID');
    assert.equal(beforeDue.segments[0].fillBackground, '#10B981');
    assert.equal(beforeDue.segments[1].status, 'UPCOMING');
    assert.equal(beforeDue.segments[1].fillBackground, '#E2E8F0');
    assert.equal(beforeDue.segments[1].expectedDate, '2026-04-01');
    assert.equal(beforeDue.hasAnyOverdue, false);

    // 2) 5 days overdue on Payment 2 (2026-04-06) -> starts transitioning toward yellow/orange
    const overdue5 = evaluateClientPaymentTimelineBar(afterAdv1.project, '2026-04-06');
    assert.equal(overdue5.segments[1].status, 'OVERDUE');
    assert.equal(overdue5.segments[1].daysOverdue, 5);
    assert.equal(overdue5.segments[1].overdueLabel, 'Trễ 5 ngày so với lịch dự kiến');
    assert.ok(overdue5.segments[1].fillBackground.startsWith('linear-gradient('));
    assert.equal(overdue5.hasAnyOverdue, true);

    // 3) 35 days overdue (2026-05-06) -> reaches deep red (#EF4444)
    const overdue35 = evaluateClientPaymentTimelineBar(afterAdv1.project, '2026-05-06');
    assert.equal(overdue35.segments[1].status, 'OVERDUE');
    assert.equal(overdue35.segments[1].daysOverdue, 35);
    assert.equal(overdue35.segments[1].colorHex, '#EF4444');
    assert.ok(overdue35.segments[1].fillBackground.includes('#EF4444'));
    assert.equal(overdue35.segments[1].overdueLabel, 'Trễ 35 ngày so với lịch dự kiến');

    // 4) Accountant confirms Payment 2 -> bar segment IMMEDIATELY turns back to solid #10B981 green
    const afterPay2 = applyConfirmClientPaymentStage(afterAdv1.project, accountant, {
      stage: 'PAYMENT_2',
      actualAmount: 400_000_000,
      receivedDate: '2026-05-06',
      voucherNumber: 'UNC-102',
    });
    assert.equal(afterPay2.ok, true);
    if (!afterPay2.ok) return;

    const resetGreen = evaluateClientPaymentTimelineBar(afterPay2.project, '2026-05-06');
    assert.equal(resetGreen.segments[1].status, 'PAID');
    assert.equal(resetGreen.segments[1].daysOverdue, 0);
    assert.equal(resetGreen.segments[1].fillBackground, '#10B981');
    assert.equal(resetGreen.segments[1].overdueLabel, undefined);
    assert.equal(resetGreen.hasAnyOverdue, false);
  });

  it('reconciles CĐT final settlement value (+/- variance + addendum), updates profit/bonus pool, and subtracts settlement deductions from Thanh toán Quyết toán', () => {
    const director = makeUser({ id: 'u-gd', name: 'Trần Bảo Long', role: 'PROJECT_DIRECTOR' });
    const accountant = makeUser({ id: 'u-acc', name: 'Lê Thu Hà', role: 'ACCOUNTANT' });

    const base = makeProject({
      contractValue: 1_800_000_000,
      stage: 'COMPLETED',
      handoverAccepted: true,
      bonusPoolRate: 10,
      warrantyRetentionPercent: 5,
      expenses: [
        {
          id: 'exp-cost-1',
          category: 'Vật tư hoàn thiện',
          description: 'Chi phí thực tế toàn dự án',
          preTaxAmount: 1_200_000_000,
          vatPercent: 0,
          tncnPercent: 0,
          approvalStatus: 'Đã duyệt',
          enteredBy: 'Lê Thu Hà',
          enteredByRole: 'ACCOUNTANT',
          attachmentName: 'cost.pdf',
          date: '2026-05-01',
        },
      ],
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
      },
    });

    // Confirm Advance 1 (540M) & Payment 2 (720M) based on original 1.8B contract
    const afterAdv1 = applyConfirmClientPaymentStage(base, accountant, {
      stage: 'ADVANCE_1',
      actualAmount: 540_000_000,
      receivedDate: '2026-01-20',
    });
    assert.equal(afterAdv1.ok, true);
    if (!afterAdv1.ok) return;

    const afterPay2 = applyConfirmClientPaymentStage(afterAdv1.project, accountant, {
      stage: 'PAYMENT_2',
      actualAmount: 720_000_000,
      receivedDate: '2026-03-15',
    });
    assert.equal(afterPay2.ok, true);
    if (!afterPay2.ok) return;

    // Director updates Final CĐT Settlement to 1,756,367,280 (-43,632,720) with PLHĐ số 01 & 117,700,000 deduction
    const updated = applyUpdateClientPaymentTerms(afterPay2.project, director, {
      terms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
        actualSettlementValue: 1_756_367_280,
        settlementAddendumNumber: 'PLHĐ số 01/2026',
      },
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
      settlementDeductions: [
        {
          id: 'csd-1',
          title: 'HĐ thu mua thanh lý máy điều hòa & FCU số 02/2026',
          amount: 117_700_000,
        },
      ],
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;

    // 1. Legacy deduction (117.7M) is auto-mapped as a negative addendum (-117.7M) with ZERO double-subtraction:
    // Effective contract value = 1,756,367,280 - 117,700,000 = 1,638,667,280
    assert.equal(getEffectiveContractValue(updated.project), 1_638_667_280);
    const bonusSummary = calculateBonusDistribution(updated.project, [director, accountant], '2026-06-01');
    assert.equal(bonusSummary.effectiveContractValue, 1_638_667_280);
    const expectedNetRev1 = Math.round(1_638_667_280 / 1.08);
    const expectedEbt1 = expectedNetRev1 - 1_200_000_000;
    const expectedCit1 = Math.round(expectedEbt1 * 0.17);
    assert.equal(bonusSummary.netProfit, expectedEbt1 - expectedCit1);
    assert.ok(bonusSummary.bonusPoolAmount > 0);

    // 2. Schedule reconciliation:
    // 1,638,667,280 - 540,000,000 - 720,000,000 - 0 (bank guarantee) = 378,667,280
    const sched = calculateClientPaymentSchedule(updated.project, '2026-06-01');
    assert.equal(sched.originalContractValue, 1_800_000_000);
    assert.equal(sched.actualOriginalContractValue, 1_756_367_280);
    assert.equal(sched.totalAddendaAmount, -117_700_000);
    assert.equal(sched.effectiveContractValue, 1_638_667_280);
    assert.equal(sched.hasActualSettlementOverride, true);
    assert.equal(sched.settlementVariance, 1_638_667_280 - 1_800_000_000);
    assert.equal(sched.settlementAddendumNumber, 'PLHĐ số 01/2026');
    assert.equal(sched.totalSettlementDeductions, 0);
    assert.equal(sched.stages[2].expectedAmount, 378_667_280);
    assert.equal(sched.totalReceivedFromClient, 1_260_000_000);
    assert.equal(sched.totalRemainingFromClient, 378_667_280);

    // 3. Preserved through applyProjectInfoBudgetUpdate without wiping confirmed stages or double-subtracting
    const edited = applyProjectInfoBudgetUpdate(updated.project, {
      name: updated.project.name,
      client: updated.project.client,
      location: updated.project.location,
      startDate: updated.project.startDate,
      endDate: updated.project.endDate,
      contractValue: updated.project.contractValue,
      estimatedSubcontractorCost: updated.project.estimatedSubcontractorCost,
      estimatedMaterialCost: updated.project.estimatedMaterialCost,
      managementCost: updated.project.managementCost,
      diplomaticCost: updated.project.diplomaticCost,
      expectedProfitMargin: updated.project.expectedProfitMargin,
      bonusPoolRate: updated.project.bonusPoolRate,
      suppliers: updated.project.suppliers,
      clientPaymentTerms: updated.project.clientPaymentTerms,
      settlementDeductions: updated.project.clientPaymentTracking?.settlementDeductions,
    });
    const afterEditSched = calculateClientPaymentSchedule(edited, '2026-06-01');
    assert.equal(afterEditSched.effectiveContractValue, 1_638_667_280);
    assert.equal(afterEditSched.totalAddendaAmount, -117_700_000);
    assert.equal(afterEditSched.totalSettlementDeductions, 0);
    assert.equal(afterEditSched.stages[0].received, true);
    assert.equal(afterEditSched.stages[1].received, true);
    assert.equal(afterEditSched.stages[2].expectedAmount, 378_667_280);
  });

  it('computes exact Dream Games 4-component settlement and residual Thanh toán Quyết toán = 425,775,872 đ', () => {
    const director = makeUser({ id: 'u-gd', name: 'Trần Bảo Long', role: 'PROJECT_DIRECTOR' });
    const accountant = makeUser({ id: 'u-acc', name: 'Lê Thu Hà', role: 'ACCOUNTANT' });

    const dreamGames = makeProject({
      name: 'Dream Games',
      contractValue: 2_021_485_680,
      stage: 'COMPLETED',
      handoverAccepted: true,
      bonusPoolRate: 10,
      warrantyRetentionPercent: 5,
      expenses: [
        {
          id: 'exp-dg-1',
          category: 'Vật tư hoàn thiện',
          description: 'Tổng chi phí thực tế Dream Games',
          preTaxAmount: 1_300_000_000,
          vatPercent: 0,
          tncnPercent: 0,
          approvalStatus: 'Đã duyệt',
          enteredBy: 'Lê Thu Hà',
          enteredByRole: 'ACCOUNTANT',
          attachmentName: 'dg.pdf',
          date: '2026-05-01',
        },
      ],
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 30,
        warrantyMode: 'BANK_GUARANTEE',
      },
    });

    // (1) HĐ gốc = 2,021,485,680
    // (2) Nghiệm thu thực tế HĐ gốc = 1,600,000,000 (giảm -421,485,680)
    // (3) Phụ lục Appendix 01/PLHĐ/NIKKOH-DREAM GAMES = +156,367,280
    // (4) Tổng Quyết toán = 1,600,000,000 + 156,367,280 = 1,756,367,280
    // Khấu trừ bù trừ = 117,700,000, BH = 0 (Bảo lãnh ngân hàng)
    const updated = applyUpdateClientPaymentTerms(dreamGames, director, {
      terms: {
        advance1Percent: 30,
        payment2Percent: 30,
        warrantyMode: 'BANK_GUARANTEE',
        actualOriginalContractValue: 1_600_000_000,
        settlementAddenda: [
          {
            id: 'csa-dg-1',
            addendumNumber: 'Appendix 01/PLHĐ/NIKKOH-DREAM GAMES',
            amount: 156_367_280,
          },
        ],
      },
      warrantyDurationMonths: 12,
      warrantyRetentionPercent: 5,
      settlementDeductions: [
        {
          id: 'csd-dg-1',
          title: 'HĐ thu mua thanh lý máy điều hòa & FCU số 02/2026',
          amount: 117_700_000,
        },
      ],
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;

    // Verify BEFORE Stage 1 & Stage 2 are marked received
    // Unified addenda = +156,367,280 (Appendix 01) + (-117,700,000 legacy deduction) = +38,667,280
    // Effective contract value = 1,600,000,000 + 38,667,280 = 1,638,667,280
    const schedBefore = calculateClientPaymentSchedule(updated.project, '2026-06-01');
    assert.equal(schedBefore.originalContractValue, 2_021_485_680);
    assert.equal(schedBefore.actualOriginalContractValue, 1_600_000_000);
    assert.equal(schedBefore.originalContractVariance, -421_485_680);
    assert.equal(schedBefore.totalAddendaAmount, 156_367_280 - 117_700_000);
    assert.equal(schedBefore.effectiveContractValue, 1_638_667_280);
    assert.equal(schedBefore.totalSettlementDeductions, 0);
    // Stage 1 & Stage 2 strictly 30% * 2,021,485,680 = 606,445,704 each
    assert.equal(schedBefore.stages[0].expectedAmount, 606_445_704);
    assert.equal(schedBefore.stages[1].expectedAmount, 606_445_704);
    // Settlement = 1,638,667,280 - 606,445,704 - 606,445,704 - 0 = 425,775,872
    assert.equal(schedBefore.stages[2].expectedAmount, 425_775_872);

    // Profit & Bonus pool follow effectiveContractValue (1,638,667,280) with Ex-VAT 8% + CIT 17%
    assert.equal(getEffectiveContractValue(updated.project), 1_638_667_280);
    const bonus = calculateBonusDistribution(updated.project, [director, accountant], '2026-06-01');
    const dgNetRev = Math.round(1_638_667_280 / 1.08);
    const dgEbt = dgNetRev - 1_300_000_000;
    const dgCit = Math.round(dgEbt * 0.17);
    assert.equal(bonus.effectiveContractValue, 1_638_667_280);
    assert.equal(bonus.netProfit, dgEbt - dgCit);

    // Confirm Stage 1 & Stage 2 at 606,445,704 each -> Settlement & remaining both = 425,775,872
    const after1 = applyConfirmClientPaymentStage(updated.project, accountant, {
      stage: 'ADVANCE_1',
      actualAmount: 606_445_704,
      receivedDate: '2026-01-20',
    });
    assert.equal(after1.ok, true);
    if (!after1.ok) return;

    const after2 = applyConfirmClientPaymentStage(after1.project, accountant, {
      stage: 'PAYMENT_2',
      actualAmount: 606_445_704,
      receivedDate: '2026-03-20',
    });
    assert.equal(after2.ok, true);
    if (!after2.ok) return;

    const schedAfter = calculateClientPaymentSchedule(after2.project, '2026-06-01');
    assert.equal(schedAfter.stages[2].expectedAmount, 425_775_872);
    assert.equal(schedAfter.totalReceivedFromClient, 1_212_891_408);
    assert.equal(schedAfter.totalRemainingFromClient, 425_775_872);
  });

  it('keeps Thanh toán Quyết toán expectedAmount strictly independent of wrong/partial actualAmount and supports editing confirmed stages', () => {
    const accountant = makeUser({ id: 'u-acc', name: 'Lê Thu Hà', role: 'ACCOUNTANT' });
    const admin = makeUser({ id: 'u-admin', name: 'Nguyễn Minh Quân', role: 'SUPER_ADMIN' });

    const project = makeProject({
      contractValue: 2_021_485_680,
      warrantyRetentionPercent: 5,
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 30,
        warrantyMode: 'BANK_GUARANTEE',
        actualOriginalContractValue: 1_600_000_000,
        settlementAddenda: [
          {
            id: 'csa-1',
            addendumNumber: 'PL-01',
            amount: 156_367_280,
          },
        ],
      },
      clientPaymentTracking: {
        stages: {
          ADVANCE_1: {
            stage: 'ADVANCE_1',
            received: true,
            actualAmount: 1_330_591_408, // nhập sai / cộng dồn trước đó
            receivedDate: '2026-02-01',
            voucherNumber: 'Import Form KT-02',
          },
          PAYMENT_2: { stage: 'PAYMENT_2', received: false, actualAmount: 0 },
          SETTLEMENT: { stage: 'SETTLEMENT', received: false, actualAmount: 0 },
        },
        revocationHistory: [],
        settlementDeductions: [
          {
            id: 'csd-1',
            title: 'Khấu trừ thanh lý FCU',
            amount: 117_700_000,
          },
        ],
      },
    });

    // Giá trị dự kiến Quyết toán KHÔNG BAO GIỜ bị lệch bởi Thực nhận sai 1,330,591,408
    const beforeFix = calculateClientPaymentSchedule(project, '2026-06-01');
    assert.equal(beforeFix.stages[0].expectedAmount, 606_445_704);
    assert.equal(beforeFix.stages[1].expectedAmount, 606_445_704);
    assert.equal(beforeFix.stages[2].expectedAmount, 425_775_872);
    assert.equal(beforeFix.totalReceivedFromClient, 1_330_591_408);
    assert.equal(
      beforeFix.totalRemainingFromClient,
      1_756_367_280 - 1_330_591_408 - 117_700_000
    );

    // Kế toán / Giám đốc sửa trực tiếp Tạm ứng lần 1 từ 1,330,591,408 về đúng 606,445,704 & ngày nhận mới
    const edited = applyConfirmClientPaymentStage(
      project,
      accountant,
      {
        stage: 'ADVANCE_1',
        actualAmount: 606_445_704,
        receivedDate: '2026-01-25',
        voucherNumber: 'UNC-001',
      },
      '2026-06-02T09:00:00.000Z'
    );
    assert.equal(edited.ok, true);
    if (!edited.ok) return;

    const afterFix = calculateClientPaymentSchedule(edited.project, '2026-06-02');
    assert.equal(afterFix.stages[0].actualAmount, 606_445_704);
    assert.equal(afterFix.stages[0].receivedDate, '2026-01-25');
    assert.equal(afterFix.stages[2].expectedAmount, 425_775_872);
    assert.equal(afterFix.totalReceivedFromClient, 606_445_704);
    assert.equal(
      afterFix.totalRemainingFromClient,
      1_756_367_280 - 606_445_704 - 117_700_000
    );

    // SUPER_ADMIN xác nhận thêm Thanh toán lần 2 -> tổng thu & còn lại cập nhật chính xác
    const afterStage2 = applyConfirmClientPaymentStage(
      edited.project,
      admin,
      {
        stage: 'PAYMENT_2',
        actualAmount: 606_445_704,
        receivedDate: '2026-03-20',
      },
      '2026-06-02T10:00:00.000Z'
    );
    assert.equal(afterStage2.ok, true);
    if (!afterStage2.ok) return;

    const finalSched = calculateClientPaymentSchedule(afterStage2.project, '2026-06-02');
    assert.equal(finalSched.stages[2].expectedAmount, 425_775_872);
    assert.equal(finalSched.totalReceivedFromClient, 1_212_891_408);
    assert.equal(finalSched.totalRemainingFromClient, 425_775_872);
  });

  it('supports unified Increase/Decrease contract addenda CRUD, RBAC auto-lock after settlement with SUPER_ADMIN override, and 100% handover reminder', () => {
    const admin = makeUser({ id: 'u-admin', name: 'Giám đốc', role: 'SUPER_ADMIN' });
    const accountant = makeUser({ id: 'u-acc', name: 'Kế toán', role: 'ACCOUNTANT' });
    const pm = makeUser({ id: 'u-pm', name: 'PM', role: 'PM' });
    const director = makeUser({ id: 'u-gdda', name: 'GĐDA', role: 'PROJECT_DIRECTOR' });
    const siteSup = makeUser({ id: 'u-gs', name: 'Giám sát', role: 'SITE_SUPERVISOR' });

    const proj = makeProject({
      contractValue: 1_000_000_000,
      stage: 'IN_EXECUTION',
      handoverAccepted: false,
      scheduleTasks: [
        {
          id: 't-1',
          wbs: '1.1',
          name: 'Thi công hoàn thiện',
          plannedStart: '2026-01-01',
          plannedEnd: '2026-03-01',
          plannedProgress: 100,
          actualProgress: 100,
          assigneeRole: 'PM',
        },
      ],
      clientPaymentTerms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
      },
    });

    // 1. RBAC before settlement: ACCOUNTANT, PM, PROJECT_DIRECTOR, SUPER_ADMIN allowed; SITE_SUPERVISOR denied
    assert.equal(isClientSettlementLocked(proj), false);
    assert.equal(canEditClientPaymentTerms(accountant, proj), true);
    assert.equal(canEditClientPaymentTerms(pm, proj), true);
    assert.equal(canEditClientPaymentTerms(director, proj), true);
    assert.equal(canEditClientPaymentTerms(admin, proj), true);
    assert.equal(canEditClientPaymentTerms(siteSup, proj), false);

    // 2. 100% handover/schedule progress with unpaid SETTLEMENT triggers auto-reminder
    const reminderBefore = evaluateClientSettlementHandoverReminder(proj);
    assert.equal(reminderBefore.isHandoverComplete, true);
    assert.equal(reminderBefore.shouldShowReminder, true);
    assert.equal(reminderBefore.shouldDispatchNotification, true);

    // 3. PM adds +120M Increase addendum & -50M Decrease addendum -> net +70M -> effective = 1,070,000,000
    const withAddenda = applyUpdateClientPaymentTerms(proj, pm, {
      terms: {
        advance1Percent: 30,
        payment2Percent: 40,
        warrantyMode: 'BANK_GUARANTEE',
        settlementAddenda: [
          {
            id: 'pl-1',
            addendumNumber: 'PLHĐ 01',
            description: 'Phát sinh hệ đèn trang trí',
            adjustmentType: 'INCREASE',
            amount: 120_000_000,
          },
          {
            id: 'pl-2',
            addendumNumber: 'PLHĐ 02',
            description: 'Giảm trừ hạng mục vách kính',
            adjustmentType: 'DECREASE',
            amount: -50_000_000,
          },
        ],
      },
    });
    assert.equal(withAddenda.ok, true);
    if (!withAddenda.ok) return;

    const sched1 = calculateClientPaymentSchedule(withAddenda.project, '2026-04-01');
    assert.equal(sched1.totalAddendaAmount, 70_000_000);
    assert.equal(sched1.effectiveContractValue, 1_070_000_000);
    // Stage 1 = 300M, Stage 2 = 400M, Settlement = 1,070M - 300M - 400M = 370M
    assert.equal(sched1.stages[2].expectedAmount, 370_000_000);

    // 4. Accountant confirms SETTLEMENT received -> project auto-locks for PM/ACCOUNTANT/GĐDA, clears reminder, but SUPER_ADMIN retains override!
    const settled = applyConfirmClientPaymentStage(withAddenda.project, accountant, {
      stage: 'SETTLEMENT',
      actualAmount: 370_000_000,
      receivedDate: '2026-04-10',
    });
    assert.equal(settled.ok, true);
    if (!settled.ok) return;

    assert.equal(isClientSettlementLocked(settled.project), true);
    assert.equal(canEditClientPaymentTerms(pm, settled.project), false);
    assert.equal(canEditClientPaymentTerms(accountant, settled.project), false);
    assert.equal(canEditClientPaymentTerms(director, settled.project), false);
    assert.equal(canEditClientPaymentTerms(admin, settled.project), true);

    const pmBlocked = applyUpdateClientPaymentTerms(settled.project, pm, {
      terms: { ...settled.project.clientPaymentTerms!, settlementAddenda: [] },
    });
    assert.equal(pmBlocked.ok, false);

    const adminOverride = applyUpdateClientPaymentTerms(settled.project, admin, {
      terms: {
        ...settled.project.clientPaymentTerms!,
        settlementAddenda: [
          {
            id: 'pl-1',
            addendumNumber: 'PLHĐ 01',
            description: 'Phát sinh hệ đèn trang trí',
            adjustmentType: 'INCREASE',
            amount: 120_000_000,
          },
        ],
      },
    });
    assert.equal(adminOverride.ok, true);
    if (adminOverride.ok) {
      assert.equal(getEffectiveContractValue(adminOverride.project), 1_120_000_000);
    }

    const reminderAfter = evaluateClientSettlementHandoverReminder(settled.project);
    assert.equal(reminderAfter.shouldShowReminder, false);
    assert.equal(reminderAfter.shouldDispatchNotification, false);
  });

  it('splits VAT-inclusive client UNC back to pre-VAT receipt', () => {
    const split = splitClientReceiptAmount(115_820_280, 107_241_000, 8);
    assert.equal(split.includesVat, true);
    assert.equal(split.preVat, 107_241_000);
    assert.equal(split.vat, 8_579_280);
    assert.equal(split.gross, 115_820_280);
  });

  it('keeps pre-VAT client UNC as pre-VAT and adds output VAT on top', () => {
    const split = splitClientReceiptAmount(178_735_000, 178_735_000, 8);
    assert.equal(split.includesVat, false);
    assert.equal(split.preVat, 178_735_000);
    assert.equal(split.vat, 14_298_800);
    assert.equal(split.gross, 178_735_000);
  });
});



