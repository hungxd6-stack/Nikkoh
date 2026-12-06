import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditOrDeletePoContract,
  canPmOrSupervisorSupplementPo,
  canUserOpenPoInWorkspace,
} from './permissions';
import { RoleId } from '../types/nikkoh';

test('canEditOrDeletePoContract allows ONLY PURCHASING and SUPER_ADMIN when unpaid', () => {
  const allRoles: RoleId[] = [
    'SUPER_ADMIN',
    'PURCHASING',
    'PROJECT_DIRECTOR',
    'PM',
    'SITE_SUPERVISOR',
    'ACCOUNTANT',
    'QS',
    'ADMIN',
    'CLIENT_OWNER',
    'CLIENT_DESIGNER',
    'CLIENT_CONSULTANT',
  ];

  for (const role of allRoles) {
    const expectedUnpaid = role === 'PURCHASING' || role === 'SUPER_ADMIN';
    assert.equal(
      canEditOrDeletePoContract({ role }, false),
      expectedUnpaid,
      `role=${role} unpaid`
    );
    assert.equal(
      canEditOrDeletePoContract({ role }, true),
      false,
      `role=${role} paid must be locked`
    );
  }
});

test('canUserOpenPoInWorkspace blocks SITE_SUPERVISOR from SUBCONTRACTOR and blocks external clients', () => {
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'SITE_SUPERVISOR' }, { partnerType: 'LABOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'SITE_SUPERVISOR' }, { partnerType: 'SUPPLIER' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace(
      { role: 'SITE_SUPERVISOR' },
      { partnerType: 'SUBCONTRACTOR' }
    ),
    false
  );

  assert.equal(
    canUserOpenPoInWorkspace({ role: 'PM' }, { partnerType: 'SUBCONTRACTOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'ACCOUNTANT' }, { partnerType: 'SUBCONTRACTOR' }),
    true
  );
  assert.equal(
    canUserOpenPoInWorkspace({ role: 'CLIENT_OWNER' }, { partnerType: 'LABOR' }),
    false
  );
});

test('canPmOrSupervisorSupplementPo unlocks ONLY when NEEDS_INFO has requested fields and PO is unpaid', () => {
  const needsInfoPo = {
    proposalStatus: 'NEEDS_INFO' as const,
    missingInfoRequest: {
      fields: ['BANK_INFO' as const],
      note: 'Bổ sung số tài khoản',
      requestedById: 'u-pur',
      requestedByName: 'Purchasing',
      requestedAt: '2026-12-06T00:00:00Z',
    },
  };
  const readyPo = {
    proposalStatus: 'READY' as const,
    missingInfoRequest: undefined,
  };

  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, needsInfoPo, false), true);
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'SITE_SUPERVISOR' }, needsInfoPo, false),
    true
  );
  // Paid -> locked even if NEEDS_INFO
  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, needsInfoPo, true), false);
  // Not NEEDS_INFO -> read-only
  assert.equal(canPmOrSupervisorSupplementPo({ role: 'PM' }, readyPo, false), false);
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'SITE_SUPERVISOR' }, readyPo, false),
    false
  );
  // Other roles do not use PM/Supervisor supplement bar
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'ACCOUNTANT' }, needsInfoPo, false),
    false
  );
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'PROJECT_DIRECTOR' }, needsInfoPo, false),
    false
  );
  assert.equal(
    canPmOrSupervisorSupplementPo({ role: 'PURCHASING' }, needsInfoPo, false),
    false
  );
});
