import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Project, UserAccount } from '../types/nikkoh';
import {
  buildPartnerPortalUrl,
  buildZaloInviteMessage,
  canPermanentlyDeletePartnerForProject,
  canToggleClientDefectTab,
  createPartnerAccountForProject,
  decodePartnerMetaFromBoPhan,
  encodePartnerMetaToBoPhan,
  generatePartnerPin,
  isValidPartnerPin,
  lockPartnersForSettledProject,
  NIKKOH_HOTLINE_DISPLAY,
  parsePortalQueryFromUrl,
  permanentlyDeletePartnerAccount,
  resetPartnerPinInList,
  updatePartnerAccessStage,
} from './partnerPortal';
import {
  ALL_INTERNAL_WORKSPACE_TABS,
  canPartnerReviewSamples,
  canPartnerViewClientContractMoney,
  canViewProject,
  canViewSensitiveFinancials,
  getPartnerVisibleTabs,
  getVisibleWorkspaceTabsForUser,
  isExternalClientRole,
  isExternalPartner,
} from './permissions';

function makeBaseProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-1',
    code: 'NK-2026-01',
    name: 'Văn phòng TechCorp Tầng 12',
    client: 'TechCorp VN',
    location: 'Quận 1, TP.HCM',
    startDate: '2026-01-10',
    endDate: '2026-04-30',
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
    contractValue: 5_000_000_000,
    estimatedSubcontractorCost: 2_000_000_000,
    suppliers: [],
    estimatedMaterialCost: 1_000_000_000,
    managementCost: 300_000_000,
    diplomaticCost: 100_000_000,
    expectedProfitMargin: 20,
    bonusPoolRate: 10,
    handoverAccepted: false,
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: 'NK-SAM-01',
      revision: 'R0',
      issueDate: '2026-01-10',
      designer: 'Nikkoh',
      drawingBasis: 'TKTC',
      contactPerson: 'PM',
    },
    samples: [],
    scheduleTasks: [],
    dailyReports: [],
    warrantyIncidents: [],
    warrantyDurationMonths: 12,
    ...overrides,
  };
}

function makeUser(overrides: Partial<UserAccount>): UserAccount {
  return {
    id: 'u-base',
    name: 'User Base',
    email: 'base@nikkoh.vn',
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

describe('partnerPortal — PIN, Magic Link, Zalo Invite & Metadata Encoding', () => {
  it('generates and validates 6-digit numeric PINs', () => {
    const pin = generatePartnerPin();
    assert.equal(isValidPartnerPin(pin), true);
    assert.equal(isValidPartnerPin('12345'), false);
    assert.equal(isValidPartnerPin('12345a'), false);
    assert.equal(isValidPartnerPin('688239'), true);
  });

  it('builds and parses ?portal= magic link URLs', () => {
    const url = buildPartnerPortalUrl('https://portal.nikkoh.vn/', {
      id: 'u-partner-1',
      email: 'anh.minh@techcorp.vn',
    });
    assert.equal(url, 'https://portal.nikkoh.vn/?portal=anh.minh%40techcorp.vn');
    const queryPart = url.slice(url.indexOf('?'));
    assert.equal(parsePortalQueryFromUrl(queryPart), 'anh.minh@techcorp.vn');
    assert.equal(parsePortalQueryFromUrl(''), null);
  });

  it('encodes and decodes partner metadata via nhan_su.bo_phan_chuyen_mon without schema changes', () => {
    const partner = makeUser({
      id: 'u-client-1',
      role: 'CLIENT_OWNER',
      assignedProjectIds: ['p-1', 'p-2'],
      partnerAccessStage: 'WARRANTY_ONLY',
      partnerAccessPin: '688239',
      partnerWarrantyUnlockedAt: '2026-06-01T10:00:00.000Z',
      partnerWarrantyUnlockedByName: 'Nguyễn Minh Hoàng',
    });
    const encoded = encodePartnerMetaToBoPhan(partner);
    assert.ok(encoded && encoded.startsWith('__NIKKOH_PARTNER__:'));
    const decoded = decodePartnerMetaFromBoPhan(encoded);
    assert.deepEqual(decoded.partnerMeta?.assignedProjectIds, ['p-1', 'p-2']);
    assert.equal(decoded.partnerMeta?.partnerAccessStage, 'WARRANTY_ONLY');
    assert.equal(decoded.partnerMeta?.partnerAccessPin, '688239');
    assert.equal(decoded.partnerMeta?.partnerWarrantyUnlockedByName, 'Nguyễn Minh Hoàng');

    const internalDecoded = decodePartnerMetaFromBoPhan('Cơ điện MEP');
    assert.equal(internalDecoded.subRoleLabel, 'Cơ điện MEP');
    assert.equal(internalDecoded.partnerMeta, undefined);
  });

  it('builds exact Zalo invitation template with Hotline 0936 056 339', () => {
    const project = makeBaseProject();
    const pm = makeUser({ id: 'u-pm', name: 'Trần Văn Nam', phone: '0912345678', role: 'PM' });
    const partner = makeUser({
      id: 'u-c1',
      name: 'Lê Minh Tuấn',
      email: 'tuan.le@techcorp.vn',
      role: 'CLIENT_OWNER',
      partnerAccessPin: '688239',
      assignedProjectIds: ['p-1'],
    });
    const msg = buildZaloInviteMessage({
      partner,
      project,
      pmUser: pm,
      origin: 'https://nikkoh.vercel.app',
    });
    assert.ok(msg.includes('CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH'));
    assert.ok(msg.includes('Kính gửi Anh/Chị Lê Minh Tuấn,'));
    assert.ok(msg.includes('https://nikkoh.vercel.app/?portal=tuan.le%40techcorp.vn'));
    assert.ok(msg.includes('🔑 Mật khẩu truy cập: 688239'));
    assert.ok(msg.includes('PM Trần Văn Nam - 0912345678'));
    assert.ok(msg.includes(`Hotline Nikkoh: ${NIKKOH_HOTLINE_DISPLAY}`));
  });
});

describe('partnerPortal — Strict Isolation & 3-Stage Security Lifecycle', () => {
  const project = makeBaseProject();
  const otherProject = makeBaseProject({ id: 'p-2', code: 'NK-2026-02', name: 'Dự án khác' });
  const director = makeUser({ id: 'u-admin', name: 'Giám đốc', role: 'SUPER_ADMIN' });
  const pm = makeUser({ id: 'u-pm', name: 'PM Nam', role: 'PM' });

  it('returns false from isExternalClientRole for ALL 9 internal Nikkoh roles and exposes all 7 workspace tabs', () => {
    const internalRoles: UserAccount['role'][] = [
      'SUPER_ADMIN',
      'PROJECT_DIRECTOR',
      'PM',
      'ACCOUNTANT',
      'PURCHASING',
      'SITE_SUPERVISOR',
      'QS',
      'DESIGN_MARKETING',
      'ADMIN',
    ];
    for (const role of internalRoles) {
      assert.equal(isExternalClientRole(role), false, `Expected internal role ${role} to be false`);
      const staff = makeUser({ id: `u-${role}`, role });
      assert.equal(isExternalPartner(staff), false);
      assert.deepEqual(getVisibleWorkspaceTabsForUser(staff), ALL_INTERNAL_WORKSPACE_TABS);
    }
    assert.equal(isExternalClientRole('DESIGN'), false);
    assert.equal(isExternalClientRole('ADMIN_HR'), false);
    assert.equal(isExternalClientRole(undefined), false);
    assert.equal(isExternalClientRole(null), false);
    assert.equal(isExternalClientRole('CLIENT_OWNER'), true);
    assert.equal(isExternalClientRole('CLIENT_DESIGNER'), true);
    assert.equal(isExternalClientRole('CLIENT_CONSULTANT'), true);
  });

  it('enforces strict role & project isolation for CLIENT_OWNER, CLIENT_DESIGNER, CLIENT_CONSULTANT', () => {
    const owner = makeUser({
      id: 'u-owner',
      role: 'CLIENT_OWNER',
      assignedProjectIds: ['p-1'],
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
    });
    const designer = makeUser({
      id: 'u-des',
      role: 'CLIENT_DESIGNER',
      assignedProjectIds: ['p-1'],
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
    });
    const consultant = makeUser({
      id: 'u-cons',
      role: 'CLIENT_CONSULTANT',
      assignedProjectIds: ['p-1'],
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
    });

    assert.equal(isExternalPartner(owner), true);
    assert.equal(canViewProject(project, owner), true);
    assert.equal(canViewProject(otherProject, owner), false);
    assert.equal(canViewSensitiveFinancials(owner), false);
    assert.equal(canViewSensitiveFinancials(designer), false);
    assert.equal(canViewSensitiveFinancials(consultant), false);

    // Owner sees client payment tracking; Designer & Consultant do NOT
    assert.equal(canPartnerViewClientContractMoney(owner), true);
    assert.equal(canPartnerViewClientContractMoney(designer), false);
    assert.equal(canPartnerViewClientContractMoney(consultant), false);

    // Owner & Designer can review samples; Consultant cannot
    assert.equal(canPartnerReviewSamples(owner), true);
    assert.equal(canPartnerReviewSamples(designer), true);
    assert.equal(canPartnerReviewSamples(consultant), false);

    // Internal PO & Expenses tabs are NEVER visible to any external partner
    for (const u of [owner, designer, consultant]) {
      const tabs: string[] = getPartnerVisibleTabs(u);
      assert.equal(tabs.includes('purchaseOrders'), false);
      assert.equal(tabs.includes('expenses'), false);
    }

    // WARRANTY_ONLY mode reveals ONLY the warranty tab
    const warrantyOnlyOwner: UserAccount = { ...owner, partnerAccessStage: 'WARRANTY_ONLY' };
    assert.deepEqual(getPartnerVisibleTabs(warrantyOnlyOwner), ['warranty']);

    // LOCKED_SETTLED mode blocks all tabs and project view
    const lockedOwner: UserAccount = { ...owner, partnerAccessStage: 'LOCKED_SETTLED' };
    assert.deepEqual(getPartnerVisibleTabs(lockedOwner), []);
    assert.equal(canViewProject(project, lockedOwner), false);
  });

  it('executes full 3-stage lifecycle: Create -> Auto-Lock on Settlement -> Warranty-Only Unlock -> Permanent Delete Gate', () => {
    const initialUsers = [director, pm];

    // PM cannot create partner accounts
    const deniedCreate = createPartnerAccountForProject(initialUsers, pm, project, {
      name: 'Chị Lan CĐT',
      email: 'lan@client.vn',
      phone: '0909111222',
      partnerCompany: 'TechCorp',
      role: 'CLIENT_OWNER',
      pin: '123456',
    });
    assert.equal(deniedCreate.ok, false);

    // Director creates partner account (isFirstLogin must be false)
    const created = createPartnerAccountForProject(initialUsers, director, project, {
      name: 'Chị Lan CĐT',
      email: 'lan@client.vn',
      phone: '0909111222',
      partnerCompany: 'TechCorp',
      role: 'CLIENT_OWNER',
      pin: '123456',
    });
    assert.equal(created.ok, true);
    assert.ok(created.partner && created.users);
    assert.equal(created.partner.isFirstLogin, false);
    assert.equal(created.partner.partnerAccessStage, 'ACTIVE_CONSTRUCTION');

    // Reset PIN works for Director
    const resetRes = resetPartnerPinInList(
      created.users,
      director,
      project,
      created.partner.id,
      '654321'
    );
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.partner?.partnerAccessPin, '654321');

    // Stage 1 -> 2: Auto-lock on project settlement
    const locked = lockPartnersForSettledProject(resetRes.users!, project.id, '2026-05-01T00:00:00Z');
    assert.equal(locked.lockedUsers.length, 1);
    assert.equal(locked.lockedUsers[0].partnerAccessStage, 'LOCKED_SETTLED');

    // Stage 2 -> 3: Director unlocks Warranty-Only mode
    const unlockedWarranty = updatePartnerAccessStage(
      locked.users,
      director,
      project,
      created.partner.id,
      'WARRANTY_ONLY',
      '2026-06-15T00:00:00Z'
    );
    assert.equal(unlockedWarranty.ok, true);
    assert.equal(unlockedWarranty.partner?.partnerAccessStage, 'WARRANTY_ONLY');

    // Permanent delete blocked while project is within active warranty period
    const activeWarrantyProject = makeBaseProject({
      completedDate: '2026-05-01',
      handoverAccepted: true,
      warrantyDurationMonths: 12,
    });
    const nowDuringWarranty = new Date('2026-08-01T00:00:00Z').getTime();
    const blockedDelete = permanentlyDeletePartnerAccount(
      unlockedWarranty.users!,
      director,
      activeWarrantyProject,
      created.partner.id,
      nowDuringWarranty
    );
    assert.equal(blockedDelete.ok, false);
    assert.equal(
      canPermanentlyDeletePartnerForProject(activeWarrantyProject, nowDuringWarranty).allowed,
      false
    );

    // Permanent delete ALLOWED once warranty expires
    const nowAfterWarranty = new Date('2027-06-01T00:00:00Z').getTime();
    const allowedDelete = permanentlyDeletePartnerAccount(
      unlockedWarranty.users!,
      director,
      activeWarrantyProject,
      created.partner.id,
      nowAfterWarranty
    );
    assert.equal(allowedDelete.ok, true);
    assert.equal(
      allowedDelete.users!.some((u) => u.id === created.partner!.id),
      false
    );
  });

  it('hides Defect & Warranty tabs by default for clients, reveals them conditionally, and tracks createdById for Defect toggle', () => {
    const owner = makeUser({
      id: 'u-owner-cond',
      role: 'CLIENT_OWNER',
      assignedProjectIds: ['p-1'],
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
      createdById: 'u-creator-pm',
    });
    const designer = makeUser({
      id: 'u-des-cond',
      role: 'CLIENT_DESIGNER',
      assignedProjectIds: ['p-1'],
      partnerAccessStage: 'ACTIVE_CONSTRUCTION',
    });

    // 1) Default project during construction: ONLY overview, materials, schedule, dailyReports (NO handover, NO warranty)
    const activeProject = makeBaseProject({
      allowClientDefectTab: false,
      handoverAccepted: false,
      stage: 'IN_EXECUTION',
    });
    assert.deepEqual(getPartnerVisibleTabs(owner, activeProject), [
      'overview',
      'materials',
      'schedule',
      'dailyReports',
    ]);
    assert.deepEqual(getPartnerVisibleTabs(designer, activeProject), [
      'overview',
      'materials',
      'schedule',
      'dailyReports',
    ]);

    // 2) Toggling allowClientDefectTab: true reveals 'handover' (Defect tab) ONLY
    const defectOpenProject = makeBaseProject({
      allowClientDefectTab: true,
      handoverAccepted: false,
      stage: 'IN_EXECUTION',
    });
    assert.deepEqual(getPartnerVisibleTabs(owner, defectOpenProject), [
      'overview',
      'materials',
      'schedule',
      'dailyReports',
      'handover',
    ]);

    // 3) Handover accepted reveals 'warranty' automatically
    const handedOverProject = makeBaseProject({
      allowClientDefectTab: true,
      handoverAccepted: true,
      stage: 'COMPLETED',
    });
    assert.deepEqual(getPartnerVisibleTabs(owner, handedOverProject), [
      'overview',
      'materials',
      'schedule',
      'dailyReports',
      'handover',
      'warranty',
    ]);

    // 4) Internal roles still keep ALL 7 tabs regardless of allowClientDefectTab
    assert.deepEqual(getVisibleWorkspaceTabsForUser(pm, activeProject), ALL_INTERNAL_WORKSPACE_TABS);
    assert.deepEqual(getVisibleWorkspaceTabsForUser(director, defectOpenProject), ALL_INTERNAL_WORKSPACE_TABS);

    // 5) createdById encodes/decodes cleanly and authorizes Defect toggle
    const encoded = encodePartnerMetaToBoPhan(owner);
    const decoded = decodePartnerMetaFromBoPhan(encoded);
    assert.equal(decoded.partnerMeta?.createdById, 'u-creator-pm');

    const otherQs = makeUser({ id: 'u-qs-other', role: 'QS' });
    const creatorUser = makeUser({ id: 'u-creator-pm', role: 'QS' });
    assert.equal(canToggleClientDefectTab(director, activeProject, [owner]), true);
    assert.equal(canToggleClientDefectTab(creatorUser, activeProject, [owner]), true);
    assert.equal(canToggleClientDefectTab(otherQs, activeProject, [owner]), false);
  });
});

