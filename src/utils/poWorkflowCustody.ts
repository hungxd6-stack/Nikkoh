import type {
  FieldPoProposal,
  PaymentRequest,
  Project,
  PurchaseOrder,
  RoleId,
} from '../types/nikkoh';
import { getRoleShortLabel } from './formatters';

export interface PoWorkflowCustody {
  proposedByName: string;
  proposedByRoleLabel: string;
  proposedAt?: string;
  poCreatedByName: string;
  currentStageLabel: string;
  currentHolderRoleLabel: string;
  currentHolderName: string;
}

function roleLabel(role?: RoleId | string): string {
  if (!role) return '';
  return getRoleShortLabel(role as RoleId);
}

function findLinkedProposal(
  po: PurchaseOrder,
  project: Project
): FieldPoProposal | undefined {
  return (project.fieldPoProposals ?? []).find(
    (proposal) =>
      proposal.linkedPoId === po.id ||
      (po.linkedFieldProposalId && proposal.id === po.linkedFieldProposalId)
  );
}

function latestPaymentRequest(
  po: PurchaseOrder,
  project: Project
): PaymentRequest | undefined {
  return [...(project.paymentRequests ?? [])]
    .filter((req) => req.poId === po.id)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))[0];
}

export function resolveProposalCustody(proposal: FieldPoProposal): PoWorkflowCustody {
  const proposedByName = proposal.createdByName || 'Chưa rõ người đề xuất';
  const proposedByRoleLabel = roleLabel(proposal.createdByRole) || 'Hiện trường';

  if (proposal.status === 'PENDING_PM_APPROVAL' || proposal.status === 'PENDING_PM_ADVANCE_APPROVAL') {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt: proposal.createdAt,
      poCreatedByName: '',
      currentStageLabel: 'Chờ PM duyệt đề xuất mua hàng',
      currentHolderRoleLabel: 'PM',
      currentHolderName: proposal.pmReviewedByName || '',
    };
  }

  if (proposal.status === 'PM_REVISION_REQUESTED' || proposal.status === 'NEEDS_SUPPLEMENT') {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt: proposal.createdAt,
      poCreatedByName: '',
      currentStageLabel: 'Chờ người đề xuất bổ sung hồ sơ',
      currentHolderRoleLabel: proposedByRoleLabel,
      currentHolderName: proposedByName,
    };
  }

  return {
    proposedByName,
    proposedByRoleLabel,
    proposedAt: proposal.createdAt,
    poCreatedByName: '',
    currentStageLabel: 'Chờ Purchasing lập PO',
    currentHolderRoleLabel: 'Purchasing',
    currentHolderName: '',
  };
}

export function resolvePoWorkflowCustody(
  po: PurchaseOrder,
  project: Project
): PoWorkflowCustody {
  const proposal = findLinkedProposal(po, project);
  const proposedByName =
    proposal?.createdByName ||
    po.proposalSubmittedByName ||
    po.createdByName ||
    'Purchasing lập trực tiếp';
  const proposedByRoleLabel = proposal
    ? roleLabel(proposal.createdByRole) || 'Hiện trường'
    : po.proposalSubmittedByName
    ? 'Hiện trường'
    : roleLabel(po.createdByRole) || 'Purchasing';
  const proposedAt = proposal?.createdAt || po.proposalSubmittedAt || po.createdAt;
  const poCreatedByName = po.poIssuedByName || po.createdByName || '';

  if (po.status === 'CANCELLED') {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: 'PO đã hủy',
      currentHolderRoleLabel: '',
      currentHolderName: po.cancelledByName || '',
    };
  }

  if (po.poStage === 'PR' || po.proposalStatus === 'PENDING_PURCHASING') {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: 'Phiếu yêu cầu chờ Purchasing lập PO',
      currentHolderRoleLabel: 'Purchasing',
      currentHolderName: '',
    };
  }

  if (po.proposalStatus === 'NEEDS_SUPPLEMENT' || po.proposalStatus === 'NEEDS_INFO') {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: 'Purchasing trả lại, chờ bổ sung hồ sơ',
      currentHolderRoleLabel: proposedByRoleLabel,
      currentHolderName: proposedByName,
    };
  }

  if (po.status === 'DRAFT' && !po.directorApproval) {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: 'PO đang lập, chưa gửi duyệt',
      currentHolderRoleLabel: 'Purchasing',
      currentHolderName: poCreatedByName,
    };
  }

  const pendingAddendum = (po.inlineAddendums ?? []).find(
    (item) => item.status === 'PENDING_DIRECTOR'
  );
  if ((!po.directorApproval && po.status === 'COMPLETED') || pendingAddendum) {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: pendingAddendum
        ? 'Phụ lục chờ Giám đốc duyệt'
        : 'PO chờ Giám đốc duyệt',
      currentHolderRoleLabel: 'Giám đốc',
      currentHolderName: '',
    };
  }

  const dntt = latestPaymentRequest(po, project);
  if (dntt) {
    if (dntt.status === 'DRAFT') {
      return {
        proposedByName,
        proposedByRoleLabel,
        proposedAt,
        poCreatedByName,
        currentStageLabel: `ĐNTT ${dntt.installmentLabel || ''} đang lập`.trim(),
        currentHolderRoleLabel: 'Purchasing',
        currentHolderName: dntt.createdByName || poCreatedByName,
      };
    }
    if (dntt.status === 'PAID') {
      return {
        proposedByName,
        proposedByRoleLabel,
        proposedAt,
        poCreatedByName,
        currentStageLabel: `Đã thanh toán ${dntt.installmentLabel || 'ĐNTT'}`.trim(),
        currentHolderRoleLabel: 'Kế toán',
        currentHolderName: dntt.paidByName || dntt.accountantApprovedByName || '',
      };
    }
    if (!dntt.accountantApproval && !dntt.accountantApprovedForPrint) {
      return {
        proposedByName,
        proposedByRoleLabel,
        proposedAt,
        poCreatedByName,
        currentStageLabel: `ĐNTT ${dntt.installmentLabel || ''} chờ Kế toán kiểm tra`.trim(),
        currentHolderRoleLabel: 'Kế toán',
        currentHolderName: '',
      };
    }
    if (!dntt.directorApproval) {
      return {
        proposedByName,
        proposedByRoleLabel,
        proposedAt,
        poCreatedByName,
        currentStageLabel: `ĐNTT ${dntt.installmentLabel || ''} chờ Giám đốc duyệt`.trim(),
        currentHolderRoleLabel: 'Giám đốc',
        currentHolderName: '',
      };
    }
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: `ĐNTT ${dntt.installmentLabel || ''} chờ Kế toán chi tiền`.trim(),
      currentHolderRoleLabel: 'Kế toán',
      currentHolderName: '',
    };
  }

  if (po.directorApproval) {
    return {
      proposedByName,
      proposedByRoleLabel,
      proposedAt,
      poCreatedByName,
      currentStageLabel: 'PO đã duyệt, chờ lập ĐNTT hoặc nhận hồ sơ thầu phụ',
      currentHolderRoleLabel: 'Purchasing',
      currentHolderName: poCreatedByName,
    };
  }

  return {
    proposedByName,
    proposedByRoleLabel,
    proposedAt,
    poCreatedByName,
    currentStageLabel: 'Đang theo dõi hồ sơ PO',
    currentHolderRoleLabel: 'Purchasing',
    currentHolderName: poCreatedByName,
  };
}
