import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AppNotification, Project } from '../types/nikkoh';
import {
  enrichNotificationNavigationMetadata,
  resolveNotificationNavigationTarget,
} from './notificationNavigation';

function createMockProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'prj-001',
    code: 'NK-2026-01',
    name: 'Văn phòng Nikkoh Tower',
    client: 'Công ty ABC',
    location: 'Quận 1, TP.HCM',
    stage: 'IN_EXECUTION',
    contractValue: 2_000_000_000,
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    createdById: 'u-admin',
    leadPmId: 'u-pm',
    teamMemberIds: ['u-pm', 'u-sup', 'u-pur', 'u-acc'],
    initialBudgets: [],
    variations: [],
    expenses: [
      {
        id: 'exp-3f-101',
        date: '2026-05-10',
        category: 'Chi phí khác',
        description: 'Thuê xe cẩu vận chuyển thiết bị',
        recipientName: 'Vận tải Hoàng Gia',
        preTaxAmount: 5_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        approvalStatus: 'Chờ duyệt',
        enteredBy: 'Trần Tăng Cường',
        enteredByRole: 'PM',
        attachmentName: '',
      },
    ],
    siteAdvances: [
      {
        id: 'adv-202',
        code: 'TU-01',
        projectId: 'prj-001',
        description: 'Mua vật tư phụ thi công tầng 5',
        requestedAmount: 10_000_000,
        neededDate: '2026-05-12',
        status: 'DISBURSED',
        createdById: 'u-sup',
        createdByName: 'Nguyễn Giám Sát',
        createdByRole: 'SITE_SUPERVISOR',
        createdAt: '2026-05-11',
        updatedAt: '2026-05-11',
        disbursedAmount: 10_000_000,
        settlementReceipts: [],
      },
    ],
    kt02Entries: [
      {
        id: 'kt02-303',
        category: 'Nhà thầu phụ',
        vendorName: 'Công ty Điện lạnh Minh Phát',
        workScope: 'Thi công điều hòa',
        preTaxAmount: 100_000_000,
        vatPercent: 8,
        tncnPercent: 0,
        variationAmount: 0,
        hasAdvance: false,
        advancePercent: 0,
        requestedAdvanceAmount: 0,
        installments: [],
        isSettled: false,
        settledAmount: 0,
        hasWarrantyRetention: true,
        warrantyPercent: 5,
        status: 'DRAFT',
        hasEditWarning: false,
        editHistory: [],
        note: '',
        createdById: 'u-acc',
      } as any,
    ],
    materials: [
      {
        id: 'mat-501',
        category: 'Sơn',
        code: 'PT-01',
        colorCode: 'Dulux 01',
        nameAndSpec: 'Sơn nội thất',
        manufacturerAndDrawingCode: 'Dulux',
        areaAndLocation: 'Phòng họp',
        drawingRefAndNotes: 'ID-01',
        productionDays: 5,
        orderDate: '2026-04-01',
        requiredOnSiteDate: '2026-04-15',
        status: 'Đang sản xuất',
      },
    ],
    samples: [
      {
        id: 'smp-601',
        sampleCode: 'MQ-01',
        revision: 'Rev.01',
        materialAndSpec: 'Laminate An Cường',
        locationAndDrawingRef: 'Sảnh',
        submittedDate: '2026-04-02',
        responseDueDate: '2026-04-08',
        status: 'Đã trình - Chờ duyệt',
        clientFeedback: '',
        approverName: '',
        approvedDate: '',
      },
    ],
    scheduleTasks: [],
    dailyReports: [
      {
        id: 'dr-2026-05-12',
        date: '2026-05-12',
        reporterName: 'Nguyễn Giám Sát',
        reporterRole: 'SITE_SUPERVISOR',
        summary: 'Đóng trần thạch cao khu A',
        photoUrls: [],
      },
    ],
    purchaseOrders: [
      {
        id: 'po-thien-an',
        poNumber: 'PO-NK26-001',
        partnerName: 'Thiên An',
        partnerCategory: 'SUBCONTRACTOR',
        workScope: 'Thi công thạch cao',
        amountBeforeTax: 120_000_000,
        vatRate: 8,
        tncnRate: 0,
        hasWarrantyRetention: true,
        warrantyRetentionPercent: 5,
        status: 'NEEDS_SUPPLEMENT',
        installments: [],
        createdById: 'u-pm',
        createdByName: 'Trần Tăng Cường',
        createdAt: '2026-05-01',
      } as any,
    ],
    paymentRequests: [
      {
        id: 'pr-dntt-01',
        requestNumber: 'DNTT-NK26-001',
        poId: 'po-thien-an',
        installmentId: 'inst-1',
        partnerName: 'Thiên An',
        amount: 40_000_000,
        status: 'PENDING_ACCOUNTANT',
        createdAt: '2026-05-05',
      } as any,
    ],
    fieldPoProposals: [
      {
        id: 'fpo-nam-01',
        partnerName: 'NGUYỄN VĂN NAM',
        category: 'LABOR',
        workScope: 'Tổ thợ sơn bả khu vực sảnh',
        estimatedAmount: 18_500_000,
        fundingSource: 'NEW_FUND',
        status: 'PENDING_PURCHASING',
        createdById: 'u-sup',
        createdByName: 'Nguyễn Giám Sát',
        createdAt: '2026-05-12T08:00:00.000Z',
      } as any,
    ],
    defectItems: [
      {
        id: 'def-701',
        code: 'DEF-01',
        area: 'Phòng họp lớn tầng 14',
        category: 'Sơn bả',
        priority: 'Khẩn cấp',
        description: 'Nứt chân chim góc trần thạch cao',
        beforePhotoUrls: [],
        afterPhotoUrls: [],
        status: 'OPEN',
        createdById: 'u-client',
        createdByName: 'Chủ đầu tư',
        createdByRole: 'CLIENT_OWNER',
        createdAt: '2026-05-13',
      },
    ],
    warrantyIncidents: [
      {
        id: 'war-801',
        title: 'Thấm nước trần WC tầng 3',
        description: 'Rò rỉ khớp nối ống cấp nước',
        severity: 'Nghiêm trọng',
        status: 'Đang xử lý',
        reportedByName: 'Chủ đầu tư',
        reportedAt: '2026-05-14',
        photoUrls: [],
      },
    ],
    ...overrides,
  } as Project;
}

function makeNotif(
  partial: Partial<AppNotification> & Pick<AppNotification, 'id' | 'title' | 'message'>
): AppNotification {
  return {
    type: 'info',
    targetRoles: ['SUPER_ADMIN', 'PM'],
    createdAt: '2026-05-12T09:00:00Z',
    read: false,
    projectId: 'prj-001',
    ...partial,
  };
}

describe('notificationNavigation deep-linking', () => {
  it('resolves explicit targetTab, targetEntityId, and targetSubTab directly', () => {
    const project = createMockProject();
    const notif = makeNotif({
      id: 'n-dntt-explicit-1',
      title: 'ĐNTT chờ duyệt in PDF',
      message: 'ĐNTT đợt 1 Thiên An',
      targetTab: 'purchaseOrders',
      targetEntityId: 'pr-dntt-01',
      targetSubTab: 'DNTT',
    });

    const resolved = resolveNotificationNavigationTarget(notif, project);
    assert.deepEqual(resolved, {
      projectId: 'prj-001',
      targetTab: 'purchaseOrders',
      targetEntityId: 'pr-dntt-01',
      targetSubTab: 'DNTT',
      actionKind: 'OPEN_PO_WORKSPACE',
    });
  });

  it('resolves legacy Supabase FieldPoProposal notification for NGUYỄN VĂN NAM before and after PO conversion', () => {
    const project = createMockProject();
    const legacyNotif = makeNotif({
      id: 'n-field-po-legacy-999',
      title: 'Đề xuất Tổ thợ / Vật tư ngoài (Nguồn mới) gửi Purchasing',
      message: 'Dự án NK-2026-01: NGUYỄN VĂN NAM — Tổ thợ sơn bả (18.500.000 ₫)',
    });

    // Unconverted proposal -> opens PO creation workspace prefilled with proposal
    const unconverted = resolveNotificationNavigationTarget(legacyNotif, project);
    assert.equal(unconverted.targetTab, 'purchaseOrders');
    assert.equal(unconverted.targetEntityId, 'fpo-nam-01');
    assert.equal(unconverted.actionKind, 'OPEN_FIELD_PROPOSAL');

    // Once Purchasing creates a PO linked to that proposal -> opens 4-tier UnifiedPoWorkspaceModal for that PO
    const convertedProject = createMockProject({
      purchaseOrders: [
        ...(project.purchaseOrders ?? []),
        {
          id: 'po-nam-02',
          poNumber: 'PO-NK26-002',
          partnerName: 'NGUYỄN VĂN NAM',
          partnerCategory: 'LABOR',
          workScope: 'Tổ thợ sơn bả',
          amountBeforeTax: 18_500_000,
          vatRate: 0,
          tncnRate: 0,
          hasWarrantyRetention: false,
          warrantyRetentionPercent: 0,
          status: 'DRAFT',
          installments: [],
          linkedFieldProposalId: 'fpo-nam-01',
          createdById: 'u-pur',
          createdByName: 'Purchasing',
          createdAt: '2026-05-12',
        } as any,
      ],
    });
    const converted = resolveNotificationNavigationTarget(legacyNotif, convertedProject);
    assert.equal(converted.targetTab, 'purchaseOrders');
    assert.equal(converted.targetEntityId, 'po-nam-02');
    assert.equal(converted.actionKind, 'OPEN_PO_WORKSPACE');
  });

  it('resolves PO supplement and Contract notifications to the exact subTab', () => {
    const project = createMockProject();
    const supplementNotif = makeNotif({
      id: 'n-po-supp-1',
      title: 'Yêu cầu BỔ SUNG thông tin đối tác',
      message: 'Nhà thầu Thiên An thiếu CCCD và STK ngân hàng',
    });
    const supRes = resolveNotificationNavigationTarget(supplementNotif, project);
    assert.equal(supRes.targetTab, 'purchaseOrders');
    assert.equal(supRes.targetEntityId, 'po-thien-an');
    assert.equal(supRes.targetSubTab, 'PO');
    assert.equal(supRes.actionKind, 'OPEN_PO_WORKSPACE');

    const contractNotif = makeNotif({
      id: 'n-ctr-print-ok-po-thien-an',
      title: 'Kế toán đã duyệt in PDF Hợp đồng',
      message: 'Hợp đồng Thiên An đã đủ điều kiện in ấn',
    });
    const ctrRes = resolveNotificationNavigationTarget(contractNotif, project);
    assert.equal(ctrRes.targetTab, 'purchaseOrders');
    assert.equal(ctrRes.targetEntityId, 'po-thien-an');
    assert.equal(ctrRes.targetSubTab, 'CONTRACT');
    assert.equal(ctrRes.actionKind, 'OPEN_PO_WORKSPACE');
  });

  it('resolves Daily Report notification by dd/mm/yyyy date to OPEN_DAILY_REPORT_PDF', () => {
    const project = createMockProject();
    const dailyNotif = makeNotif({
      id: 'n-daily-report-12345',
      title: 'Báo cáo tiến độ ngày 12/05/2026',
      message: 'Giám sát vừa cập nhật Daily Report công trình NK-2026-01',
    });

    const res = resolveNotificationNavigationTarget(dailyNotif, project);
    assert.deepEqual(res, {
      projectId: 'prj-001',
      targetTab: 'schedule',
      targetEntityId: 'dr-2026-05-12',
      actionKind: 'OPEN_DAILY_REPORT_PDF',
    });
  });

  it('resolves Expenses, Site Advances, and KT-02 notifications to HIGHLIGHT_EXPENSE', () => {
    const project = createMockProject();
    const expRes = resolveNotificationNavigationTarget(
      makeNotif({
        id: 'n-3f-exp-3f-101',
        title: 'Chi phí ngoài cần duyệt',
        message: 'Thuê xe cẩu vận chuyển thiết bị',
      }),
      project
    );
    assert.equal(expRes.targetTab, 'expenses');
    assert.equal(expRes.targetEntityId, 'exp-3f-101');
    assert.equal(expRes.actionKind, 'HIGHLIGHT_EXPENSE');

    const advRes = resolveNotificationNavigationTarget(
      makeNotif({
        id: 'n-site-adv-adv-202',
        title: 'Yêu cầu tạm ứng hiện trường',
        message: 'Mua vật tư phụ thi công tầng 5',
      }),
      project
    );
    assert.equal(advRes.targetTab, 'expenses');
    assert.equal(advRes.targetEntityId, 'adv-202');
    assert.equal(advRes.actionKind, 'HIGHLIGHT_EXPENSE');
  });

  it('resolves Defect and Warranty notifications to OPEN_DEFECT and OPEN_WARRANTY', () => {
    const project = createMockProject();
    const defectRes = resolveNotificationNavigationTarget(
      makeNotif({
        id: 'n-defect-999',
        title: 'Defect mới DEF-01',
        message: 'Phòng họp lớn tầng 14 cần xử lý gấp',
      }),
      project
    );
    assert.equal(defectRes.targetTab, 'handover');
    assert.equal(defectRes.targetEntityId, 'def-701');
    assert.equal(defectRes.actionKind, 'OPEN_DEFECT');

    const warRes = resolveNotificationNavigationTarget(
      makeNotif({
        id: 'n-war-999',
        title: 'Phiếu bảo hành mới',
        message: 'Thấm nước trần WC tầng 3 — đề nghị xử lý trong 3 ngày',
      }),
      project
    );
    assert.equal(warRes.targetTab, 'warranty');
    assert.equal(warRes.targetEntityId, 'war-801');
    assert.equal(warRes.actionKind, 'OPEN_WARRANTY');
  });

  it('enriches emitted notifications automatically while keeping explicit fields intact', () => {
    const project = createMockProject();
    const enriched = enrichNotificationNavigationMetadata(
      makeNotif({
        id: 'n-field-po-auto-1',
        title: 'Đề xuất Tổ thợ / Vật tư ngoài gửi Purchasing',
        message: 'NGUYỄN VĂN NAM — Tổ thợ sơn bả',
      }),
      project
    );
    assert.equal(enriched.targetTab, 'purchaseOrders');
    assert.equal(enriched.targetEntityId, 'fpo-nam-01');
    assert.equal(enriched.targetSubTab, 'PO');
  });
});
