import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DirectoryPartner, Project } from '../types/nikkoh';
import {
  canClearPartnerHighlight,
  canManagePartnerDirectory,
  clearDirectoryPartnerHighlights,
  countPartnerEditedFields,
  deleteDirectoryPartner,
  extractPartnersFromProjects,
  formatPartnerEditTooltip,
  normalizeVietnameseSearch,
  searchDirectoryPartners,
  syncPartnerFromFieldProposal,
  syncPartnerFromPurchaseOrder,
  upsertDirectoryPartner,
} from './partnerDirectory';
import {
  countExtractedCccdFields,
  normalizeCccdDateToIso,
  normalizeCccdDateToVN,
  sanitizeExtractedCccdData,
} from './cccdOcr';

const SUPER_ADMIN = { id: 'u-admin', name: 'Nguyễn Duy Hưng', role: 'SUPER_ADMIN' as const };
const PURCHASING = { id: 'u-pur', name: 'Trần Thị Mua Hàng', role: 'PURCHASING' as const };
const PM_USER = { id: 'u-pm', name: 'Lê Văn PM', role: 'PM' as const };
const SUPERVISOR = { id: 'u-sup', name: 'Phạm Giám Sát', role: 'SITE_SUPERVISOR' as const };

describe('Centralized Partner Directory — RBAC & #FEF08A Edit Tracking', () => {
  it('enforces strict RBAC: only SUPER_ADMIN and PURCHASING can manage, only SUPER_ADMIN clears yellow', () => {
    assert.equal(canManagePartnerDirectory(SUPER_ADMIN), true);
    assert.equal(canManagePartnerDirectory(PURCHASING), true);
    assert.equal(canManagePartnerDirectory(PM_USER), false);
    assert.equal(canManagePartnerDirectory(SUPERVISOR), false);

    assert.equal(canClearPartnerHighlight(SUPER_ADMIN), true);
    assert.equal(canClearPartnerHighlight(PURCHASING), false);
    assert.equal(canClearPartnerHighlight(PM_USER), false);
  });

  it('blocks non-privileged roles from creating/editing/deleting partners', () => {
    const res = upsertDirectoryPartner([], PM_USER, {
      group: 'LABOR',
      name: 'NGUYỄN VĂN A',
    });
    assert.equal(res.ok, false);

    const created = upsertDirectoryPartner([], PURCHASING, {
      group: 'LABOR',
      name: 'NGUYỄN VĂN A',
      idCardNumber: '001088001234',
      bankAccountNumber: '190011112222',
      bankName: 'Vietcombank',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const delBlocked = deleteDirectoryPartner(created.nextList, PM_USER, created.partner.id);
    assert.equal(delBlocked.ok, false);

    const delOk = deleteDirectoryPartner(created.nextList, PURCHASING, created.partner.id);
    assert.equal(delOk.ok, true);
    if (delOk.ok) assert.equal(delOk.nextList.length, 0);
  });

  it('tracks edited fields for #FEF08A yellow highlight with Vietnamese tooltip and lets SUPER_ADMIN clear them', () => {
    const created = upsertDirectoryPartner(
      [],
      PURCHASING,
      {
        group: 'LABOR',
        name: 'NGUYỄN VĂN THỢ',
        idCardNumber: '001090123456',
        bankAccountNumber: '111222333',
        bankName: 'Techcombank',
        phone: '0912345678',
      },
      '2026-06-01T08:00:00.000Z'
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(countPartnerEditedFields(created.partner), 0);
    // LABOR taxCode auto-syncs with CCCD
    assert.equal(created.partner.taxCode, '001090123456');
    assert.equal(created.partner.code, 'NC-001');

    const edited = upsertDirectoryPartner(
      created.nextList,
      PURCHASING,
      {
        ...created.partner,
        bankAccountNumber: '999888777',
        phone: '0987654321',
      },
      '2026-06-02T09:30:00.000Z'
    );
    assert.equal(edited.ok, true);
    if (!edited.ok) return;
    assert.equal(countPartnerEditedFields(edited.partner), 2);
    assert.equal(edited.partner.editedFields.bankAccountNumber.oldValue, '111222333');
    assert.equal(edited.partner.editedFields.bankAccountNumber.newValue, '999888777');
    const tip = formatPartnerEditTooltip(edited.partner.editedFields.bankAccountNumber);
    assert.ok(tip?.includes('Trần Thị Mua Hàng'));
    assert.ok(tip?.includes('Giá trị cũ: 111222333'));

    // Purchasing cannot clear yellow highlight
    const clearDenied = clearDirectoryPartnerHighlights(
      edited.nextList,
      PURCHASING,
      edited.partner.id
    );
    assert.equal(clearDenied.ok, false);

    // Super Admin clears yellow highlight
    const clearOk = clearDirectoryPartnerHighlights(
      edited.nextList,
      SUPER_ADMIN,
      edited.partner.id
    );
    assert.equal(clearOk.ok, true);
    if (clearOk.ok) {
      assert.equal(countPartnerEditedFields(clearOk.nextList[0]), 0);
    }
  });

  it('auto-migrates partners from legacy projects without overwriting existing edited fields', () => {
    const fakeProject = {
      id: 'p-1',
      code: 'NK-2026-01',
      name: 'Biệt thự Ciputra',
      purchaseOrders: [
        {
          partnerType: 'LABOR',
          partnerCode: 'NC-09',
          partnerName: 'TRẦN VĂN BÌNH',
          workScope: 'Sơn bả hoàn thiện',
          partnerTaxCode: '001085009988',
          partnerIdCard: '001085009988',
          partnerDob: '10/03/1985',
          partnerAddress: 'Hà Nội',
          partnerMobile: '0901112223',
          bankAccountNumber: '88886666',
          bankAccountHolder: 'TRẦN VĂN BÌNH',
          bankName: 'BIDV',
        },
      ],
      fieldPoProposals: [
        {
          targetType: 'SUPPLIER',
          partnerName: 'Cửa hàng VLXD Minh Phát',
          workScope: 'Xi măng, cát vàng',
          phone: '0933444555',
          idCardNumber: '',
          idCardFrontUrl: '',
          idCardBackUrl: '',
        },
      ],
      contractors: [
        {
          id: 'c-1',
          name: 'Công ty Nội thất An Cường',
          workScope: 'Cung cấp gỗ công nghiệp',
        },
      ],
      kt02Entries: [
        {
          id: 'k-1',
          contractorName: 'Công ty Cơ điện MEP Toàn Cầu',
          category: 'Nhà thầu phụ',
          workScope: 'Thi công điện nhẹ',
        },
      ],
    } as unknown as Project;

    const seeded: DirectoryPartner[] = [];
    const migrated = extractPartnersFromProjects([fakeProject], seeded);
    assert.equal(migrated.length, 4);

    // Accent-insensitive Vietnamese search works
    assert.equal(normalizeVietnameseSearch('TRẦN VĂN BÌNH'), 'tran van binh');
    const foundLabor = searchDirectoryPartners(migrated, 'binh', 'LABOR');
    assert.equal(foundLabor.length, 1);
    assert.equal(foundLabor[0].idCardNumber, '001085009988');
    assert.deepEqual(foundLabor[0].sourceProjectCodes, ['NK-2026-01']);

    // Re-running migration does not duplicate
    const migratedAgain = extractPartnersFromProjects([fakeProject], migrated);
    assert.equal(migratedAgain.length, 4);
  });

  it('auto-saves new partner from PO and Field Proposal without duplicating', () => {
    const afterPo = syncPartnerFromPurchaseOrder(
      [],
      PURCHASING,
      {
        partnerType: 'SUBCONTRACTOR',
        partnerCode: 'NTP-01',
        partnerName: 'Công ty Kính Hải Long',
        workScope: 'Vách kính cường lực',
        partnerTaxCode: '0101234567',
        partnerRepName: 'Nguyễn Minh',
        partnerRepTitle: 'Giám đốc',
        partnerAttention: 'Ms. Lan',
        partnerMobile: '0904000111',
        partnerEmail: 'lan@hailong.vn',
        partnerAddress: 'Hà Đông, Hà Nội',
        bankAccountNumber: '1234567890',
        bankAccountHolder: 'CONG TY KINH HAI LONG',
        bankName: 'VietinBank',
      },
      'NK-02'
    );
    assert.equal(afterPo.length, 1);

    const afterProp = syncPartnerFromFieldProposal(
      afterPo,
      SUPERVISOR,
      {
        targetType: 'LABOR',
        partnerName: 'LÊ VĂN CƯỜNG',
        partnerDob: '22/07/1992',
        partnerAddress: 'Nam Định',
        workScope: 'Ốp lát WC',
        phone: '0977888999',
        idCardNumber: '036092004567',
        idCardDate: '12/05/2021',
        idCardPlace: 'Cục Cảnh sát QLHC về TTXH',
        idCardFrontUrl: 'https://example.com/front.jpg',
        idCardBackUrl: 'https://example.com/back.jpg',
        bankAccountNumber: '555666777',
        bankAccountHolder: 'LE VAN CUONG',
        bankName: 'MB Bank',
      },
      'NK-02'
    );
    assert.equal(afterProp.length, 2);
  });
});

describe('CCCD OCR Normalization Helpers', () => {
  it('normalizes dates between dd/mm/yyyy and yyyy-mm-dd cleanly', () => {
    assert.equal(normalizeCccdDateToVN('1988-08-15'), '15/08/1988');
    assert.equal(normalizeCccdDateToVN('5/3/2021'), '05/03/2021');
    assert.equal(normalizeCccdDateToIso('20/11/2021'), '2021-11-20');
    assert.equal(normalizeCccdDateToIso('2021-11-20'), '2021-11-20');
  });

  it('sanitizes partial/blurry OCR responses safely without crashing', () => {
    const clean = sanitizeExtractedCccdData({
      fullName: '  nguyễn văn hùng ',
      idNumber: '0010 8800 1234',
      dateOfBirth: '1988-08-15',
      permanentAddress: '125 Hoàng Văn Thái, Thanh Xuân, Hà Nội',
      issueDate: '',
      issuePlace: null as unknown as string,
    });
    assert.equal(clean.fullName, 'NGUYỄN VĂN HÙNG');
    assert.equal(clean.idNumber, '001088001234');
    assert.equal(clean.dateOfBirth, '15/08/1988');
    assert.equal(clean.issueDate, '');
    assert.equal(countExtractedCccdFields(clean), 4);
  });
});
