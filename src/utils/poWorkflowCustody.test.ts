import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FieldPoProposal, PaymentRequest, Project, PurchaseOrder } from '../types/nikkoh';
import { resolvePoWorkflowCustody, resolveProposalCustody } from './poWorkflowCustody';

const proposal = {
  id: 'prop-1',
  createdByName: 'Nguyễn Văn Giám sát',
  createdByRole: 'SITE_SUPERVISOR',
  createdAt: '2026-12-01T00:00:00.000Z',
  status: 'PENDING_PURCHASING',
  linkedPoId: 'po-1',
} as FieldPoProposal;

const po = {
  id: 'po-1',
  status: 'COMPLETED',
  createdByName: 'Đặng thị Trang Nhung',
  createdByRole: 'PURCHASING',
  createdAt: '2026-12-02T00:00:00.000Z',
  linkedFieldProposalId: 'prop-1',
  directorApproval: { userId: 'dir', userName: 'Giám đốc', signedAt: '2026-12-03T00:00:00.000Z' },
} as PurchaseOrder;

describe('poWorkflowCustody', () => {
  it('shows who proposed a field purchase still waiting Purchasing', () => {
    const custody = resolveProposalCustody(proposal);
    assert.equal(custody.proposedByName, 'Nguyễn Văn Giám sát');
    assert.equal(custody.currentHolderRoleLabel, 'Purchasing');
    assert.match(custody.currentStageLabel, /Purchasing lập PO/);
  });

  it('shows accountant holding a submitted unpaid ĐNTT', () => {
    const project = {
      fieldPoProposals: [proposal],
      paymentRequests: [
        {
          id: 'pr-1',
          poId: 'po-1',
          status: 'COMPLETED',
          installmentLabel: 'Đợt 1',
          createdByName: 'Đặng thị Trang Nhung',
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
        } as PaymentRequest,
      ],
    } as Project;
    const custody = resolvePoWorkflowCustody(po, project);
    assert.equal(custody.proposedByName, 'Nguyễn Văn Giám sát');
    assert.equal(custody.poCreatedByName, 'Đặng thị Trang Nhung');
    assert.equal(custody.currentHolderRoleLabel, 'Kế toán');
    assert.match(custody.currentStageLabel, /Kế toán kiểm tra/);
  });
});
