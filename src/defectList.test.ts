import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  buildDefectListPdfFileName,
  computeDefectStats,
  createDefectItem,
  getNextDefectCode,
  markDefectFixedByNikkoh,
  reviewDefectByClient,
} from './defectList';

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-1',
    code: 'NK-2026-09',
    name: 'Showroom Nội thất Quận 2',
    client: 'Alpha Group',
    location: 'TP. Thủ Đức',
    startDate: '2026-01-01',
    endDate: '2026-04-01',
    stage: 'IN_EXECUTION',
    createdById: 'u-admin',
    createdByRole: 'SUPER_ADMIN',
    directorId: 'u-gdda',
    rejectedDirectorIds: [],
    teamMemberIds: ['u-pm', 'u-gs'],
    leadPmId: 'u-pm',
    questSlots: [],
    isDirectPM: false,
    isAutoSmallProject: false,
    directPMNote: '',
    contractValue: 2_500_000_000,
    estimatedSubcontractorCost: 1_000_000_000,
    suppliers: [],
    estimatedMaterialCost: 500_000_000,
    managementCost: 150_000_000,
    diplomaticCost: 50_000_000,
    expectedProfitMargin: 20,
    bonusPoolRate: 10,
    handoverAccepted: false,
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-SAM-09',
      revision: 'R0',
      issueDate: '2026-01-01',
      designer: 'Nikkoh',
      drawingBasis: 'TKTC',
      contactPerson: 'PM',
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    defectItems: [],
    ...overrides,
  };
}

function makeUser(overrides: Partial<UserAccount>): UserAccount {
  return {
    id: 'u-base',
    name: 'Test User',
    email: 'test@nikkoh.vn',
    phone: '0900000000',
    passwordHash: 'hash',
    isFirstLogin: false,
    role: 'PM',
    position: 'PM',
    status: 'ACTIVE',
    createdBy: 'system',
    createdAt: '2026-01-01',
    salary: 0,
    onTimeRate: 100,
    qaScore: 100,
    completedCount: 0,
    specialty: '',
    ...overrides,
  };
}

describe('defectList — Snagging List Workflow, Mandatory After Photo, Client Review & PDF Naming', () => {
  const supervisor = makeUser({ id: 'u-gs', name: 'Giám sát Hùng', role: 'SITE_SUPERVISOR' });
  const clientOwner = makeUser({
    id: 'u-owner',
    name: 'Anh Dũng CĐT',
    role: 'CLIENT_OWNER',
    assignedProjectIds: ['p-1'],
    partnerAccessStage: 'ACTIVE_CONSTRUCTION',
  });
  const clientDesigner = makeUser({
    id: 'u-des',
    name: 'KTS Linh',
    role: 'CLIENT_DESIGNER',
    assignedProjectIds: ['p-1'],
    partnerAccessStage: 'ACTIVE_CONSTRUCTION',
  });

  it('auto-increments DEF-01, DEF-02 and formats yyyy.mm.dd.Defect_List.[MaDuAn].pdf', () => {
    assert.equal(getNextDefectCode([]), 'DEF-01');
    assert.equal(
      buildDefectListPdfFileName('NK-2026-09', '2026-04-20'),
      '2026.04.20.Defect_List.NK-2026-09.pdf'
    );
  });

  it('enforces full lifecycle: Create -> Mandatory After Photo -> Reject Rework -> Re-fix -> Client Approve', () => {
    let project = makeProject();

    // 1. Client Owner creates DEF-01
    const c1 = createDefectItem(
      project,
      clientOwner,
      {
        area: 'Phòng họp VIP - Tầng 3',
        priority: 'Khẩn cấp',
        category: 'Sơn bả',
        description: 'Vết rạn chân chim góc trần thạch cao gần cửa sổ',
        beforePhotoUrls: ['data:image/jpeg;base64,before1'],
        assignedSupervisorId: supervisor.id,
        assignedSupervisorName: supervisor.name,
        dueDate: '2026-04-25',
      },
      '2026-04-20T08:00:00Z'
    );
    assert.equal(c1.ok, true);
    assert.equal(c1.defect?.code, 'DEF-01');
    assert.equal(c1.defect?.status, 'OPEN');
    project = { ...project, defectItems: c1.defects! };

    // Create second defect DEF-02
    const c2 = createDefectItem(
      project,
      supervisor,
      {
        area: 'Khu Pantry',
        priority: 'Nhẹ',
        category: 'Đồ gỗ nội thất',
        description: 'Cánh tủ dưới bồn rửa hơi lệch bản lề 2mm',
        beforePhotoUrls: ['data:image/jpeg;base64,before2'],
      },
      '2026-04-20T08:30:00Z'
    );
    assert.equal(c2.ok, true);
    assert.equal(c2.defect?.code, 'DEF-02');
    project = { ...project, defectItems: c2.defects! };

    // 2. Nikkoh supervisor MUST upload After photo + fix note
    const missingPhoto = markDefectFixedByNikkoh(project, supervisor, c1.defect!.id, {
      afterPhotoUrls: [],
      fixNote: 'Đã bả và sơn lại 2 nước',
    });
    assert.equal(missingPhoto.ok, false);

    const fixed = markDefectFixedByNikkoh(
      project,
      supervisor,
      c1.defect!.id,
      {
        afterPhotoUrls: ['data:image/jpeg;base64,after1'],
        fixNote: 'Đã xử lý băng keo lưới chống nứt và sơn lại 2 lớp Dulux.',
      },
      '2026-04-21T10:00:00Z'
    );
    assert.equal(fixed.ok, true);
    assert.equal(fixed.defect?.status, 'FIXED_PENDING_REVIEW');
    project = { ...project, defectItems: fixed.defects! };

    // Designer cannot review/close handover defects
    const designerDenied = reviewDefectByClient(
      project,
      clientDesigner,
      c1.defect!.id,
      'APPROVE',
      'OK'
    );
    assert.equal(designerDenied.ok, false);

    // 3. Client Owner rejects & requests rework (note required)
    const rejectNoNote = reviewDefectByClient(
      project,
      clientOwner,
      c1.defect!.id,
      'REJECT_REWORK',
      ''
    );
    assert.equal(rejectNoNote.ok, false);

    const rejected = reviewDefectByClient(
      project,
      clientOwner,
      c1.defect!.id,
      'REJECT_REWORK',
      'Màu sơn góc tường vẫn hơi lệch tông khi bật đèn vàng',
      '2026-04-21T14:00:00Z'
    );
    assert.equal(rejected.ok, true);
    assert.equal(rejected.defect?.status, 'IN_PROGRESS');
    project = { ...project, defectItems: rejected.defects! };

    // 4. Nikkoh fixes again & Client approves
    const fixedAgain = markDefectFixedByNikkoh(
      project,
      supervisor,
      c1.defect!.id,
      {
        afterPhotoUrls: ['data:image/jpeg;base64,after2'],
        fixNote: 'Đã sơn phủ đồng bộ cả mảng tường.',
      },
      '2026-04-22T09:00:00Z'
    );
    assert.equal(fixedAgain.ok, true);
    project = { ...project, defectItems: fixedAgain.defects! };

    const approved = reviewDefectByClient(
      project,
      clientOwner,
      c1.defect!.id,
      'APPROVE',
      'Đạt thẩm mỹ, đồng ý đóng lỗi',
      '2026-04-22T11:00:00Z'
    );
    assert.equal(approved.ok, true);
    assert.equal(approved.defect?.status, 'CLOSED_APPROVED');
    project = { ...project, defectItems: approved.defects! };

    // 5. Verify KPI stats
    const stats = computeDefectStats(project.defectItems);
    assert.equal(stats.total, 2);
    assert.equal(stats.openOrInProgress, 1);
    assert.equal(stats.pendingReview, 0);
    assert.equal(stats.closedApproved, 1);
    assert.equal(stats.completionPercent, 50);
  });
});
