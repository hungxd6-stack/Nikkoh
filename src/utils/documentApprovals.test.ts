import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PaymentRequest, Project, PurchaseOrder, RoleId, UserAccount } from '../types/nikkoh';
import {
  applyDnttTierApproval,
  applyPoTierApproval,
  canApproveAsDirector,
  canApproveDnttAsAccountant,
  canApproveDnttAsTechnical,
  canApprovePoAsPm,
  canEditUserSignature,
  resolveSignatureImageUrl,
} from './documentApprovals';

function makeUser(id: string, name: string, role: RoleId, signatureUrl?: string): UserAccount {
  return {
    id,
    name,
    email: `${id}@nikkoh.vn`,
    role,
    status: 'ACTIVE',
    signatureUrl,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as UserAccount;
}

const project = {
  id: 'p-1',
  code: 'NK-2026-01',
  directorId: 'u-gdda',
  leadPmId: 'u-pm',
  teamMemberIds: ['u-gdda', 'u-pm', 'u-sup'],
} as Project;

describe('documentApprovals multi-tier signing (PO & ĐNTT only)', () => {
  const director = makeUser('u-dir', 'Nguyễn Duy Hưng', 'SUPER_ADMIN', 'https://cdn/sig-dir.png');
  const accountant = makeUser('u-acc', 'Kế toán Lan', 'ACCOUNTANT', 'https://cdn/sig-acc.png');
  const pm = makeUser('u-pm', 'PM Minh', 'PM', 'https://cdn/sig-pm.png');
  const otherPm = makeUser('u-pm-2', 'PM Khác', 'PM');
  const gdda = makeUser('u-gdda', 'GĐDA Hùng', 'PROJECT_DIRECTOR', 'https://cdn/sig-gdda.png');
  const purchasing = makeUser('u-pur', 'Purchasing Hoa', 'PURCHASING', 'https://cdn/sig-pur.png');

  it('enforces exact role permissions for each approval tier and signature editing', () => {
    assert.equal(canApprovePoAsPm(pm, project), true);
    assert.equal(canApprovePoAsPm(gdda, project), true);
    assert.equal(canApprovePoAsPm(otherPm, project), false);
    assert.equal(canApprovePoAsPm(accountant, project), false);
    assert.equal(canApprovePoAsPm(purchasing, project), false);

    assert.equal(canApproveDnttAsAccountant(accountant), true);
    assert.equal(canApproveDnttAsAccountant(pm), false);
    assert.equal(canApproveDnttAsAccountant(director), false);

    assert.equal(canApproveDnttAsTechnical(pm, project), true);
    assert.equal(canApproveDnttAsTechnical(gdda, project), true);
    assert.equal(canApproveDnttAsTechnical(accountant, project), false);

    assert.equal(canApproveAsDirector(director), true);
    assert.equal(canApproveAsDirector(accountant), false);
    assert.equal(canApproveAsDirector(gdda), false);

    assert.equal(canEditUserSignature(director, pm.id), true);
    assert.equal(canEditUserSignature(pm, pm.id), true);
    assert.equal(canEditUserSignature(pm, accountant.id), false);
  });

  it('applies PO multi-tier approvals (Requester -> PM/GĐDA -> Director) without touching contract fields', () => {
    const basePo = {
      id: 'po-1',
      status: 'DRAFT',
      contractStatus: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
    } as PurchaseOrder;

    const step1 = applyPoTierApproval(basePo, 'REQUESTER', purchasing, '2026-06-01T08:00:00Z');
    assert.equal(step1.requesterSignature?.userId, purchasing.id);
    assert.equal(step1.requesterSignature?.signatureUrl, 'https://cdn/sig-pur.png');
    assert.equal(step1.contractStatus, 'DRAFT');

    const step2 = applyPoTierApproval(step1, 'PM', pm, '2026-06-01T09:00:00Z');
    assert.equal(step2.pmApproval?.userName, 'PM Minh');
    assert.equal(step2.pmApproval?.signatureUrl, 'https://cdn/sig-pm.png');
    assert.equal(step2.status, 'COMPLETED');

    const step3 = applyPoTierApproval(step2, 'DIRECTOR', director, '2026-06-01T10:00:00Z');
    assert.equal(step3.directorApproval?.userName, 'Nguyễn Duy Hưng');
    assert.equal(step3.directorApproval?.signatureUrl, 'https://cdn/sig-dir.png');
    assert.equal(step3.contractStatus, 'DRAFT');
  });

  it('applies ĐNTT 4-tier approvals and unlocks live signature fallback from updated user profile', () => {
    const baseReq = {
      id: 'pr-1',
      status: 'DRAFT',
      createdById: purchasing.id,
      createdByName: purchasing.name,
    } as PaymentRequest;

    const r1 = applyDnttTierApproval(baseReq, 'REQUESTER', purchasing, '2026-06-02T08:00:00Z');
    const r2 = applyDnttTierApproval(r1, 'ACCOUNTANT', accountant, '2026-06-02T08:30:00Z');
    const r3 = applyDnttTierApproval(r2, 'TECHNICAL', gdda, '2026-06-02T09:00:00Z');
    const r4 = applyDnttTierApproval(r3, 'DIRECTOR', director, '2026-06-02T10:00:00Z');

    assert.equal(r4.requesterSignature?.userId, purchasing.id);
    assert.equal(r4.accountantApproval?.userId, accountant.id);
    assert.equal(r4.accountantApprovedForPrint, true);
    assert.equal(r4.technicalApproval?.userId, gdda.id);
    assert.equal(r4.directorApproval?.userId, director.id);

    const updatedUsers = [
      { ...director, signatureUrl: 'https://cdn/sig-dir-v2.png' },
    ];
    assert.equal(
      resolveSignatureImageUrl(r4.directorApproval, updatedUsers),
      'https://cdn/sig-dir-v2.png'
    );
    assert.equal(
      resolveSignatureImageUrl(r4.accountantApproval, updatedUsers),
      'https://cdn/sig-acc.png'
    );
  });
});
