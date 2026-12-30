import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Lock,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  AcceptanceChecklistItem,
  AcceptanceRecord,
  AcceptanceStatus,
  AcceptanceType,
  DepartedBonusDecision,
  Project,
  ProjectContractManagement,
  ProjectPaymentStageForm,
  ProjectRevenueBonusConfig,
  ProjectTabStatus,
  UserAccount,
  WarrantyIncident,
} from '../../types/nikkoh';
import {
  normalizeClientPaymentTerms,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
  getPersonalBonusForUser,
} from '../../utils/calculations';
import { canViewSensitiveFinancials, isExternalPartner } from '../../utils/permissions';
import { canManageProjectWarranty } from '../../utils/warranty';
import { CreateDefectPayload } from '../../utils/defectList';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { parseSettlementReport } from '../../services/contractAiService';
import {
  canViewFullTeamBonusTable,
  ConfirmBonusPayoutPayload,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from '../../utils/bonusSettlement';
import { BonusSettlementPayoutCard } from '../BonusSettlementPayoutCard';
import { BonusPoolTransparencyCard } from '../BonusPoolTransparencyCard';
import {
  DirectorBonusConfigPanel,
  ProjectBonusConfigPatch,
} from '../DirectorBonusConfigPanel';
import { PenaltyAdjustmentPanel } from '../PenaltyAdjustmentPanel';
import { ProjectProfitBreakdownCard } from '../ProjectProfitBreakdownCard';
import { RevenueBonusOverridePanel } from '../RevenueBonusOverridePanel';
import { CurrencyInput } from '../CurrencyInput';
import { DefectListSection } from '../DefectListSection';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';
import type { NotificationDeepLinkActionKind } from '../../utils/notificationNavigation';
import { getVerifiedProjectMemberIds } from '../../utils/projectTeamSanitizer';
import { PROJECT_BONUS_LOCKED_NOTICE } from '../../utils/projectClosureAudit';
import { isPoFullyPaid } from '../../utils/poAddendumWorkflow';

export const SEVEN_CONSTRUCTION_CATEGORIES = [
  'Phá dỡ & Che chắn',
  'Xây trát & Chống thấm',
  'Hệ thống MEP & PCCC',
  'Trần & Vách thạch cao',
  'Sơn bả hoàn thiện',
  'Lát gạch, Đá & Sàn gỗ',
  'Lắp đặt Đồ gỗ Nội thất & Phụ kiện',
] as const;

const MATERIAL_LOT_CATEGORIES = [
  'Vật tư Gỗ & Ván công nghiệp',
  'Vật tư Sơn & Hóa chất',
  'Vật tư Gạch, Đá & Sàn gỗ',
  'Vật tư MEP, PCCC & Điện chiếu sáng',
  'Phụ kiện Kim khí & Thiết bị nội thất',
] as const;

const DEFAULT_CHECKLISTS: Record<string, string[]> = {
  'Phá dỡ & Che chắn': [
    'Che chắn khu vực chung, thang máy, hành lang theo quy định tòa nhà',
    'Đấu nối điện nước thi công tạm an toàn, có aptomat chống giật',
    'Thu gom và vận chuyển xà bần đúng nơi quy định',
  ],
  'Xây trát & Chống thấm': [
    'Kiểm tra độ phẳng, độ thẳng đứng tường xây và mạch vữa',
    'Ngâm thử nước chống thấm khu vệ sinh / logia tối thiểu 24–48 giờ',
    'Xử lý bo góc chân tường và cổ ống xuyên sàn đạt yêu cầu',
  ],
  'Hệ thống MEP & PCCC': [
    'Đo thông mạch, cách điện dây dẫn và kiểm tra tiếp địa',
    'Thử áp lực đường ống cấp thoát nước và ống đồng điều hòa',
    'Kiểm tra cao độ đầu phun Sprinkler, đầu báo cháy đúng bản vẽ Shopdrawing',
  ],
  'Trần & Vách thạch cao': [
    'Kiểm tra khoảng cách ty treo, xương chính/xương phụ đúng tiêu chuẩn',
    'Kiểm tra xử lý mối nối, băng keo lưới và cao độ trần giật cấp',
    'Chừa lỗ thăm trần, hốc rèm và vị trí đèn/cửa gió điều hòa chính xác',
  ],
  'Sơn bả hoàn thiện': [
    'Bề mặt bả matit phẳng mịn, không gợn sóng dưới ánh sáng xiên',
    'Đúng mã màu sơn đã được Chủ đầu tư ký duyệt mẫu',
    'Che phủ sạch sẽ các thiết bị, không lem sơn sang gỗ/nhôm kính',
  ],
  'Lát gạch, Đá & Sàn gỗ': [
    'Kiểm tra cốt cao độ hoàn thiện, độ dốc thoát nước sàn khu ướt',
    'Mạch gạch/đá đều, thẳng hàng, không bộp rỗng khi gõ kiểm tra',
    'Bề mặt sàn gỗ phẳng, khe hở giãn nở chân tường đúng kỹ thuật',
  ],
  'Lắp đặt Đồ gỗ Nội thất & Phụ kiện': [
    'Đúng mã vật liệu, màu sắc Laminate/Melamine/Veneer theo mẫu trình duyệt',
    'Cánh tủ, ngăn kéo đóng mở êm, bản lề/ray trượt căn chỉnh khe hở đều',
    'Đường keo silicone hoàn thiện sắc nét, vệ sinh sạch sẽ sau lắp đặt',
  ],
};

function buildDefaultChecklist(type: AcceptanceType, category: string): AcceptanceChecklistItem[] {
  if (type === 'NGHIEM_THU_VAT_TU') {
    return [
      { id: `chk-${Date.now()}-1`, label: 'Đúng chủng loại, mã hiệu & xuất xứ theo hồ sơ trình mẫu', passed: false },
      { id: `chk-${Date.now()}-2`, label: 'Số lượng, quy cách đóng gói nguyên vẹn, không trầy xước/ẩm mốc', passed: false },
      { id: `chk-${Date.now()}-3`, label: 'Đầy đủ CO/CQ hoặc phiếu xuất kho hợp lệ', passed: false },
    ];
  }
  const templates = DEFAULT_CHECKLISTS[category] ?? [
    'Đúng kích thước, cao độ theo bản vẽ thi công được duyệt',
    'Đảm bảo chất lượng kỹ thuật, mỹ thuật và vệ sinh công trường',
  ];
  return templates.map((label, idx) => ({
    id: `chk-${Date.now()}-${idx + 1}`,
    label,
    passed: false,
  }));
}

interface ProjectHandoverTabProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  acceptanceRecords: AcceptanceRecord[];
  canManageTeam: boolean;
  tabStatus: ProjectTabStatus;
  onCompleteProjectHandover: (
    projectId: string,
    options?: { exceptionReason?: string; bypassedConditions?: string[] }
  ) => void;
  onOpenProjectClosureModal?: () => void;
  onUpdateSettlementDates: (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => void;
  onAddAcceptanceRecord: (record: AcceptanceRecord) => void;
  onUpdateAcceptanceRecord: (recordId: string, updates: Partial<AcceptanceRecord>) => void;
  onAddWarrantyIncident: (projectId: string, incident: WarrantyIncident) => void;
  onToggleWarrantyStatus: (projectId: string, incidentId: string) => void;
  onOpenBonusPopup: () => void;
  onDirectAdjustPenalty?: (
    projectId: string,
    amount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onProposePenaltyAdjustment?: (
    projectId: string,
    proposedAmount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewPenaltyProposal?: (
    projectId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNote?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  canEditBonusShares?: boolean;
  onOpenBonusShareEditor?: () => void;
  onOpenWarrantyTab?: () => void;
  canEditDepartedBonus?: boolean;
  onUpdateDepartedBonusDecision?: (
    projectId: string,
    handoverRecordId: string,
    decision: DepartedBonusDecision,
    note?: string
  ) => { ok: boolean; error?: string; summary?: string } | void;
  companyLogoUrl?: string;
  onCreateDefect?: (
    projectId: string,
    payload: CreateDefectPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkDefectFixed?: (
    projectId: string,
    defectId: string,
    payload: { afterPhotoUrls: string[]; fixNote: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewDefect?: (
    projectId: string,
    defectId: string,
    decision: 'APPROVE' | 'REJECT_REWORK',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmBonusPaid?: (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRecalculateBonusSettlement?: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberBank?: (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberTncn?: (
    projectId: string,
    slotKey: string,
    tncnPercent: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateRevenueBonusConfig?: (
    projectId: string,
    config: ProjectRevenueBonusConfig
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateProjectTaxConfig?: (
    projectId: string,
    patch: { clientVatRatePercent?: number; corporateTaxRate?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateProjectBonusConfig?: (
    projectId: string,
    patch: ProjectBonusConfigPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  deepLinkEntityId?: string | null;
  deepLinkActionKind?: NotificationDeepLinkActionKind;
  deepLinkNonce?: number;
  onConsumeDeepLink?: () => void;
  focusSection?: 'ALL' | 'ACCEPTANCE_DEFECT' | 'SETTLEMENT' | 'PROFIT_BONUS';
  onJumpToClientCashflow?: () => void;
  onJumpToExpensesTab?: () => void;
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
}

export const ProjectHandoverTab: React.FC<ProjectHandoverTabProps> = ({
  project,
  currentUser,
  users,
  acceptanceRecords,
  canManageTeam,
  tabStatus,
  onCompleteProjectHandover,
  onOpenProjectClosureModal,
  onUpdateSettlementDates,
  onAddAcceptanceRecord,
  onUpdateAcceptanceRecord,
  onAddWarrantyIncident,
  onToggleWarrantyStatus,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onNotifyFormAssigned,
  onOpenBonusPopup,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
  canEditBonusShares = false,
  onOpenBonusShareEditor,
  onOpenWarrantyTab,
  canEditDepartedBonus = false,
  onUpdateDepartedBonusDecision,
  companyLogoUrl,
  onCreateDefect,
  onMarkDefectFixed,
  onReviewDefect,
  onConfirmBonusPaid,
  onRecalculateBonusSettlement,
  onUpdateBonusMemberBank,
  onUpdateBonusMemberTncn,
  onUpdateRevenueBonusConfig,
  onUpdateProjectTaxConfig,
  onUpdateProjectBonusConfig,
  deepLinkEntityId,
  deepLinkActionKind,
  deepLinkNonce,
  onConsumeDeepLink,
  focusSection = 'ALL',
  onJumpToClientCashflow,
  onJumpToExpensesTab,
}) => {
  const showAcceptanceDefect =
    focusSection === 'ALL' || focusSection === 'ACCEPTANCE_DEFECT';
  const showQuickWarranty = focusSection === 'ALL';
  const showSettlementView = focusSection === 'SETTLEMENT';
  const showProfitBonusSection =
    focusSection === 'ALL' || focusSection === 'PROFIT_BONUS';
  const isPartner = isExternalPartner(currentUser);
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canSeeSensitive = canViewSensitiveFinancials(currentUser, project);
  const isBonusSettled = isProjectBonusSettled(project);
  const isProjectClosingOrSettled = project.stage === 'COMPLETED' || isBonusSettled;
  const canSeeFullTeamBonus = canViewFullTeamBonusTable(currentUser, project);
  const verifiedMemberIds = getVerifiedProjectMemberIds(project, users);
  const isProjectMemberOrDeparted =
    verifiedMemberIds.has(currentUser.id) ||
    (project.memberHandovers ?? []).some((h) => h.outgoingUserId === currentUser.id);
  const canSeeTransparencyPool =
    isSuperAdmin ||
    (isProjectClosingOrSettled &&
      (currentUser.role === 'ACCOUNTANT' ||
        currentUser.role === 'PROJECT_DIRECTOR' ||
        isProjectMemberOrDeparted));
  const isAccountantHiddenRunningBonus =
    currentUser.role === 'ACCOUNTANT' && !isBonusSettled;
  const resolvedBonusSettlement =
    isBonusSettled && canSeeFullTeamBonus
      ? resolveBonusSettlementForDisplay(project, users)
      : null;
  const projectFinancials = calculateProjectFinancials(project);
  const bonusSummary = calculateBonusDistribution(project, users);
  const personalBonus = getPersonalBonusForUser(bonusSummary, project, currentUser);

  const [directorFinalLockInfo, setDirectorFinalLockInfo] = useState<{
    approvedBy: string;
    approvedAt: string;
  } | null>(() => {
    try {
      const raw = window.localStorage.getItem(`nikkoh_bonus_director_lock_${project.id}`);
      return raw ? (JSON.parse(raw) as { approvedBy: string; approvedAt: string }) : null;
    } catch {
      return null;
    }
  });
  const [directorLockSaving, setDirectorLockSaving] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`nikkoh_bonus_director_lock_${project.id}`);
      setDirectorFinalLockInfo(
        raw ? (JSON.parse(raw) as { approvedBy: string; approvedAt: string }) : null
      );
    } catch {
      setDirectorFinalLockInfo(null);
    }
  }, [project.id]);

  const handleDirectorApproveFinalBonus = async () => {
    if (!isSuperAdmin) return;
    if (project.stage !== 'COMPLETED') {
      if (onOpenProjectClosureModal) {
        onOpenProjectClosureModal();
      } else {
        onCompleteProjectHandover(project.id);
      }
      return;
    }
    setDirectorLockSaving(true);
    try {
      if (onRecalculateBonusSettlement) {
        await onRecalculateBonusSettlement(project.id);
      }
      const lockPayload = {
        approvedBy: currentUser.name,
        approvedAt: new Date().toISOString(),
      };
      try {
        window.localStorage.setItem(
          `nikkoh_bonus_director_lock_${project.id}`,
          JSON.stringify(lockPayload)
        );
      } catch {
        // ignore storage error
      }
      setDirectorFinalLockInfo(lockPayload);
    } finally {
      setDirectorLockSaving(false);
    }
  };

  // Mở khóa chỉnh sửa trực tiếp cho Giám đốc (SUPER_ADMIN) ngay cả khi dự án đã đóng (COMPLETED / PAID)
  const unlockedProjectForDirector: Project =
    isSuperAdmin && project.bonusSettlement?.status === 'PAID'
      ? {
          ...project,
          bonusSettlement: {
            ...project.bonusSettlement,
            status: 'PENDING_PAYOUT',
          },
        }
      : project;

  const normalizedClientTerms = normalizeClientPaymentTerms(project);
  const existingSettlementDiscount = Math.max(
    0,
    Math.round(Number(normalizedClientTerms.settlementDiscountAmount ?? 0) || 0)
  );
  const existingActualSettlement = Math.max(
    0,
    Math.round(
      Number(
        normalizedClientTerms.actualSettlementValue ??
          projectFinancials.effectiveContractValue ??
          0
      ) || 0
    )
  );
  const preDiscountSettlementBase = existingActualSettlement + existingSettlementDiscount;

  const [directorSettlementDraft, setDirectorSettlementDraft] = useState<string>(
    String(existingActualSettlement)
  );
  const [directorDiscountDraft, setDirectorDiscountDraft] = useState<string>(
    String(existingSettlementDiscount)
  );
  const [directorSavingKey, setDirectorSavingKey] = useState<'SETTLEMENT' | 'EXTRACT' | null>(
    null
  );
  const [directorEditFeedback, setDirectorEditFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    setDirectorSettlementDraft(String(existingActualSettlement));
    setDirectorDiscountDraft(String(existingSettlementDiscount));
  }, [project.id, existingActualSettlement, existingSettlementDiscount]);

  const parsedDraftDiscount = Math.max(
    0,
    Math.round(Number(directorDiscountDraft.replace(/[^\d.-]/g, '')) || 0)
  );
  const parsedDraftFinal = Math.max(
    0,
    Math.round(Number(directorSettlementDraft.replace(/[^\d.-]/g, '')) || 0)
  );
  const liveTotalBeforeDiscount = parsedDraftFinal + parsedDraftDiscount;

  const handleDirectorDiscountChange = (rawVal: string) => {
    setDirectorDiscountDraft(rawVal);
    const parsedDisc = Math.max(0, Math.round(Number(rawVal.replace(/[^\d.-]/g, '')) || 0));
    const baseBeforeDisc =
      liveTotalBeforeDiscount > 0 ? liveTotalBeforeDiscount : preDiscountSettlementBase;
    if (baseBeforeDisc > 0) {
      const autoFinal = Math.max(0, baseBeforeDisc - parsedDisc);
      setDirectorSettlementDraft(String(autoFinal));
    }
  };

  const handleDirectorUploadSettlementFile = async (file?: File | null) => {
    if (!file || !isSuperAdmin) return;
    setDirectorSavingKey('EXTRACT');
    setDirectorEditFeedback(null);
    try {
      const res = await parseSettlementReport(file, project);
      if (!res.ok || !res.data) {
        setDirectorEditFeedback({
          type: 'err',
          text: res.error || 'Không thể đọc file Quyết toán. Vui lòng nhập số trực tiếp.',
        });
        return;
      }
      const extractedDiscount = Math.max(0, Math.round(res.data.discountAmount || 0));
      const extractedFinal = Math.max(
        0,
        Math.round(res.data.finalSettlementValue || res.data.grandTotalSettlement || 0)
      );
      if (extractedFinal <= 0) {
        setDirectorEditFeedback({
          type: 'err',
          text: `Đã đọc file "${file.name}" nhưng chưa tìm thấy dòng GRAND TOTAL / Tổng Quyết toán hợp lệ.`,
        });
        return;
      }
      setDirectorDiscountDraft(String(extractedDiscount));
      setDirectorSettlementDraft(String(extractedFinal));
      setDirectorEditFeedback({
        type: 'ok',
        text: `AI đã đọc file "${file.name}": Giá trị QT sau Giảm giá = ${formatVND(
          extractedFinal
        )}${
          extractedDiscount > 0 ? ` (Đã trừ Discount -${formatVND(extractedDiscount)})` : ''
        }. Bấm "Lưu giá trị Quyết toán" để chốt lên Supabase.`,
      });
    } finally {
      setDirectorSavingKey(null);
    }
  };

  const handleSaveDirectorSettlementOverride = async () => {
    if (!isSuperAdmin || !onUpdateClientPaymentTerms) return;
    const parsedFinal = Math.round(Number(directorSettlementDraft.replace(/[^\d.-]/g, '')));
    const parsedDiscount = Math.max(
      0,
      Math.round(Number(directorDiscountDraft.replace(/[^\d.-]/g, '')) || 0)
    );
    if (!Number.isFinite(parsedFinal) || parsedFinal <= 0) {
      setDirectorEditFeedback({
        type: 'err',
        text: 'Giá trị Quyết toán sau Giảm giá phải lớn hơn 0 đ.',
      });
      return;
    }
    setDirectorSavingKey('SETTLEMENT');
    setDirectorEditFeedback(null);
    try {
      const res = await onUpdateClientPaymentTerms(project.id, {
        terms: {
          ...normalizeClientPaymentTerms(project),
          settlementDiscountAmount: parsedDiscount,
          actualSettlementValue: parsedFinal,
          manualSettlementOverride: true,
        },
      } as UpdateClientPaymentTermsPayload);
      if (res && !res.ok) {
        setDirectorEditFeedback({
          type: 'err',
          text: res.error || 'Không thể lưu Giá trị Quyết toán.',
        });
        return;
      }
      if (isBonusSettled && onRecalculateBonusSettlement) {
        await onRecalculateBonusSettlement(project.id);
      }
      setDirectorEditFeedback({
        type: 'ok',
        text: `Đã cập nhật Giá trị Quyết toán sau Giảm giá thành ${formatVND(parsedFinal)}${
          parsedDiscount > 0 ? ` (Giảm giá -${formatVND(parsedDiscount)})` : ''
        } và đồng bộ lại Lợi nhuận & Quỹ thưởng lên Supabase.`,
      });
    } finally {
      setDirectorSavingKey(null);
    }
  };

  const handleDirectorBonusConfigWithRecalc = async (
    projectId: string,
    patch: ProjectBonusConfigPatch
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!onUpdateProjectBonusConfig) {
      return { ok: false, error: 'Chưa hỗ trợ cập nhật cấu hình quỹ thưởng.' };
    }
    const res = await onUpdateProjectBonusConfig(projectId, patch);
    if (res.ok && isBonusSettled && onRecalculateBonusSettlement) {
      await onRecalculateBonusSettlement(projectId);
    }
    return res;
  };

  const handleDirectorPenaltyWithRecalc = async (
    projectId: string,
    amount: number,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!onDirectAdjustPenalty) {
      return { ok: false, error: 'Chưa hỗ trợ điều chỉnh phạt trực tiếp.' };
    }
    const res = await onDirectAdjustPenalty(projectId, amount, reason);
    if (res.ok && isBonusSettled && onRecalculateBonusSettlement) {
      await onRecalculateBonusSettlement(projectId);
    }
    return res;
  };

  const canInspectOrApprove =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM' ||
    currentUser.role === 'SITE_SUPERVISOR' ||
    currentUser.role === 'QS';

  // Acceptance Form State
  const [showAcceptForm, setShowAcceptForm] = useState(false);
  const [acceptType, setAcceptType] = useState<AcceptanceType>('NGHIEM_THU_HANG_MUC');
  const [acceptCategory, setAcceptCategory] = useState<string>(SEVEN_CONSTRUCTION_CATEGORIES[0]);
  const [acceptTitle, setAcceptTitle] = useState('');
  const [acceptNote, setAcceptNote] = useState('');
  const [acceptStatus, setAcceptStatus] = useState<AcceptanceStatus>('Chờ nghiệm thu');
  const [acceptFixDeadline, setAcceptFixDeadline] = useState('');
  const [acceptChecklist, setAcceptChecklist] = useState<AcceptanceChecklistItem[]>(() =>
    buildDefaultChecklist('NGHIEM_THU_HANG_MUC', SEVEN_CONSTRUCTION_CATEGORIES[0])
  );
  const [customChecklistText, setCustomChecklistText] = useState('');
  const [acceptPhotos, setAcceptPhotos] = useState<string[]>([]);
  const [uploadingAcceptPhoto, setUploadingAcceptPhoto] = useState(false);
  const [acceptFilter, setAcceptFilter] = useState<'ALL' | AcceptanceType>('ALL');
  const [uploadError, setUploadError] = useState('');

  // Warranty Incident Form State
  const [showWarrantyForm, setShowWarrantyForm] = useState(false);
  const [warTitle, setWarTitle] = useState('');
  const [warSeverity, setWarSeverity] = useState<WarrantyIncident['severity']>('Trung bình');
  const [warDesc, setWarDesc] = useState('');
  const [warPhotos, setWarPhotos] = useState<string[]>([]);
  const [uploadingWarPhoto, setUploadingWarPhoto] = useState(false);

  const lastAcceptDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkEntityId || !deepLinkNonce) return;
    if (deepLinkActionKind === 'OPEN_DEFECT') return;
    if (lastAcceptDeepLinkNonceRef.current === deepLinkNonce) return;
    lastAcceptDeepLinkNonceRef.current = deepLinkNonce;
    setAcceptFilter('ALL');
    scrollToAndHighlightDomId(`alert-target-acceptance-${deepLinkEntityId}`);
    onConsumeDeepLink?.();
  }, [deepLinkEntityId, deepLinkActionKind, deepLinkNonce, onConsumeDeepLink]);

  const handleTypeChange = (nextType: AcceptanceType) => {
    setAcceptType(nextType);
    const nextCat =
      nextType === 'NGHIEM_THU_HANG_MUC'
        ? SEVEN_CONSTRUCTION_CATEGORIES[0]
        : MATERIAL_LOT_CATEGORIES[0];
    setAcceptCategory(nextCat);
    setAcceptChecklist(buildDefaultChecklist(nextType, nextCat));
  };

  const handleCategoryChange = (nextCat: string) => {
    setAcceptCategory(nextCat);
    setAcceptChecklist(buildDefaultChecklist(acceptType, nextCat));
  };

  const handleAcceptPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadingAcceptPhoto(true);
    try {
      const res = await uploadFileToNikkohStorage(file, 'acceptance', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadError(res.error ?? 'Tải ảnh nghiệm thu thất bại.');
        return;
      }
      setAcceptPhotos((prev) => [...prev, res.publicUrl!]);
    } finally {
      setUploadingAcceptPhoto(false);
      e.target.value = '';
    }
  };

  const handleWarPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadingWarPhoto(true);
    try {
      const res = await uploadFileToNikkohStorage(file, 'warranty', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadError(res.error ?? 'Tải ảnh sự cố thất bại.');
        return;
      }
      setWarPhotos((prev) => [...prev, res.publicUrl!]);
    } finally {
      setUploadingWarPhoto(false);
      e.target.value = '';
    }
  };

  const handleCreateAcceptance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptTitle.trim()) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const newRecord: AcceptanceRecord = {
      id: `nt-${Date.now()}`,
      projectId: project.id,
      type: acceptType,
      category: acceptCategory,
      title: acceptTitle.trim(),
      status: acceptStatus,
      checklist: acceptChecklist,
      fixDeadline: acceptStatus === 'Yêu cầu sửa chữa' && acceptFixDeadline ? acceptFixDeadline : undefined,
      photoUrls: acceptPhotos,
      createdById: currentUser.id,
      createdByName: currentUser.name,
      approvedByName: acceptStatus === 'Đạt' ? currentUser.name : undefined,
      date: todayStr,
      note: acceptNote.trim(),
    };
    onAddAcceptanceRecord(newRecord);
    setAcceptTitle('');
    setAcceptNote('');
    setAcceptFixDeadline('');
    setAcceptPhotos([]);
    setAcceptStatus('Chờ nghiệm thu');
    setAcceptChecklist(buildDefaultChecklist(acceptType, acceptCategory));
    setShowAcceptForm(false);
  };

  const handleCreateWarranty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!warTitle.trim()) return;
    const incident: WarrantyIncident = {
      id: `war-${Date.now()}`,
      title: warTitle.trim(),
      description: warDesc.trim(),
      severity: warSeverity,
      status: 'Đang xử lý',
      reportedByName: currentUser.name,
      reportedAt: new Date().toISOString().slice(0, 10),
      photoUrls: warPhotos,
    };
    onAddWarrantyIncident(project.id, incident);
    setWarTitle('');
    setWarDesc('');
    setWarPhotos([]);
    setShowWarrantyForm(false);
  };

  const filteredAcceptance = acceptanceRecords.filter((r) =>
    acceptFilter === 'ALL' ? true : r.type === acceptFilter
  );
  const passedCategoriesSet = new Set(
    acceptanceRecords
      .filter((r) => r.type === 'NGHIEM_THU_HANG_MUC' && r.status === 'Đạt')
      .map((r) => r.category)
  );
  const warrantyList = project.warrantyIncidents ?? [];

  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';

  const activePosForSettlement = (project.purchaseOrders ?? []).filter(
    (p) => p.status !== 'CANCELLED'
  );
  const settledPosCount = activePosForSettlement.filter(
    (p) => p.status === 'COMPLETED' || isPoFullyPaid(p, project.paymentRequests ?? [])
  ).length;

  return (
    <div className="space-y-6">
      {/* PHẦN 2: DANH SÁCH LỖI TỒN ĐỌNG NGHIỆM THU (DEFECT LIST / SNAGGING LIST) */}
      {showAcceptanceDefect && (
        <DefectListSection
          project={project}
          currentUser={currentUser}
          users={users}
          companyLogoUrl={companyLogoUrl}
          deepLinkDefectId={
            deepLinkActionKind === 'OPEN_DEFECT' ? deepLinkEntityId ?? null : null
          }
          deepLinkNonce={deepLinkActionKind === 'OPEN_DEFECT' ? deepLinkNonce : undefined}
          onConsumeDeepLink={onConsumeDeepLink}
          onCreateDefect={onCreateDefect}
          onMarkDefectFixed={onMarkDefectFixed}
          onReviewDefect={onReviewDefect}
        />
      )}

      {uploadError && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* SECTION 1: NGHIỆM THU VẬT TƯ ĐẦU VÀO & 7 HẠNG MỤC THI CÔNG */}
      {showAcceptanceDefect && (
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-amber-600" />
              <h3 className="text-base font-bold text-slate-900">
                Nghiệm thu Vật tư đầu vào &amp; 7 Hạng mục Công tác Thi công
              </h3>
            </div>
          </div>

          {canInspectOrApprove && (
            <button
              type="button"
              onClick={() => setShowAcceptForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showAcceptForm ? 'Đóng biểu mẫu' : 'Lập biên bản Nghiệm thu'}</span>
            </button>
          )}
        </div>

        {/* 7 Construction Categories Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {SEVEN_CONSTRUCTION_CATEGORIES.map((cat, idx) => {
            const catRecords = acceptanceRecords.filter(
              (r) => r.type === 'NGHIEM_THU_HANG_MUC' && r.category === cat
            );
            const hasPass = passedCategoriesSet.has(cat);
            const needsFix = catRecords.some((r) => r.status === 'Yêu cầu sửa chữa');
            return (
              <div
                key={cat}
                className={`p-3 rounded-lg border ${
                  hasPass
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : needsFix
                    ? 'border-red-200 bg-red-50/60'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[11px] font-bold text-slate-500">
                    HM 0{idx + 1}
                  </span>
                  <span
                    className={`text-[11px] font-semibold ${
                      hasPass
                        ? 'text-emerald-700'
                        : needsFix
                        ? 'text-red-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {hasPass
                      ? 'Đạt nghiệm thu'
                      : needsFix
                      ? 'Cần sửa chữa'
                      : `${catRecords.length} phiếu`}
                  </span>
                </div>
                <p className="font-semibold text-slate-900 mt-1">{cat}</p>
              </div>
            );
          })}
        </div>

        {/* Create Acceptance Record Form */}
        {showAcceptForm && (
          <form
            onSubmit={handleCreateAcceptance}
            className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 space-y-4 text-xs"
          >
            <h4 className="font-bold text-slate-900">Biên bản Nghiệm thu mới</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label htmlFor="nt-type" className="block font-semibold text-slate-700 mb-1">
                  Loại nghiệm thu
                </label>
                <select
                  id="nt-type"
                  value={acceptType}
                  onChange={(e) => handleTypeChange(e.target.value as AcceptanceType)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="NGHIEM_THU_HANG_MUC">Nghiệm thu 7 Hạng mục Công tác</option>
                  <option value="NGHIEM_THU_VAT_TU">Nghiệm thu Vật tư đầu vào công trường</option>
                </select>
              </div>

              <div>
                <label htmlFor="nt-cat" className="block font-semibold text-slate-700 mb-1">
                  {acceptType === 'NGHIEM_THU_HANG_MUC'
                    ? 'Hạng mục công tác (7 chuẩn Nikkoh)'
                    : 'Nhóm vật tư đầu vào'}
                </label>
                <select
                  id="nt-cat"
                  value={acceptCategory}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {(acceptType === 'NGHIEM_THU_HANG_MUC'
                    ? SEVEN_CONSTRUCTION_CATEGORIES
                    : MATERIAL_LOT_CATEGORIES
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="nt-status" className="block font-semibold text-slate-700 mb-1">
                  Kết luận nghiệm thu
                </label>
                <select
                  id="nt-status"
                  value={acceptStatus}
                  onChange={(e) => setAcceptStatus(e.target.value as AcceptanceStatus)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Chờ nghiệm thu">Chờ nghiệm thu</option>
                  <option value="Đạt">Đạt</option>
                  <option value="Yêu cầu sửa chữa">Yêu cầu sửa chữa</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="nt-title" className="block font-semibold text-slate-700 mb-1">
                  Tiêu đề / Khu vực nghiệm thu *
                </label>
                <input
                  id="nt-title"
                  type="text"
                  required
                  value={acceptTitle}
                  onChange={(e) => setAcceptTitle(e.target.value)}
                  placeholder="VD: Nghiệm thu trần thạch cao khu vực Sảnh lễ tân tầng 1"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              {acceptStatus === 'Yêu cầu sửa chữa' && (
                <div>
                  <label htmlFor="nt-fix-date" className="block font-semibold text-red-700 mb-1">
                    Hạn chỉnh sửa (Bắt buộc khắc phục)
                  </label>
                  <input
                    id="nt-fix-date"
                    type="date"
                    value={acceptFixDeadline}
                    onChange={(e) => setAcceptFixDeadline(e.target.value)}
                    className="w-full px-3 py-2 border border-red-300 rounded-lg bg-white font-mono-tabular"
                  />
                </div>
              )}
            </div>

            {/* Checklist editor */}
            <div className="space-y-2">
              <p className="font-semibold text-slate-800">Checklist kiểm tra kỹ thuật</p>
              <div className="space-y-1.5">
                {acceptChecklist.map((chk) => (
                  <label
                    key={chk.id}
                    className="flex items-start gap-2 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={chk.passed}
                      onChange={(e) =>
                        setAcceptChecklist((prev) =>
                          prev.map((item) =>
                            item.id === chk.id ? { ...item, passed: e.target.checked } : item
                          )
                        )
                      }
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span className="text-slate-700">{chk.label}</span>
                  </label>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customChecklistText}
                  onChange={(e) => setCustomChecklistText(e.target.value)}
                  placeholder="Thêm tiêu chí kiểm tra riêng..."
                  className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!customChecklistText.trim()) return;
                    setAcceptChecklist((prev) => [
                      ...prev,
                      { id: `chk-${Date.now()}`, label: customChecklistText.trim(), passed: false },
                    ]);
                    setCustomChecklistText('');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                >
                  + Thêm dòng
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <div>
                <label htmlFor="nt-note" className="block font-semibold text-slate-700 mb-1">
                  Ghi chú hiện trường
                </label>
                <input
                  id="nt-note"
                  type="text"
                  value={acceptNote}
                  onChange={(e) => setAcceptNote(e.target.value)}
                  placeholder="Nhận xét của Giám sát / PM / Chủ đầu tư..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <span className="block font-semibold text-slate-700 mb-1">
                  Ảnh nghiệm thu thực tế (nikkoh_files)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer">
                    <Camera className="w-3.5 h-3.5 text-amber-600" />
                    <span>{uploadingAcceptPhoto ? 'Đang tải ảnh...' : 'Tải ảnh hiện trường'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingAcceptPhoto}
                      onChange={handleAcceptPhotoUpload}
                      className="hidden"
                    />
                  </label>
                  {acceptPhotos.map((url, i) => (
                    <a
                      key={url + i}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="w-10 h-10 rounded-lg border border-slate-200 overflow-hidden block"
                    >
                      <img src={url} alt={`Ảnh nghiệm thu ${i + 1}`} className="w-full h-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAcceptForm(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                Lưu biên bản Nghiệm thu
              </button>
            </div>
          </form>
        )}

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[
            { id: 'ALL' as const, label: `Tất cả (${acceptanceRecords.length})` },
            {
              id: 'NGHIEM_THU_HANG_MUC' as const,
              label: `7 Hạng mục (${
                acceptanceRecords.filter((r) => r.type === 'NGHIEM_THU_HANG_MUC').length
              })`,
            },
            {
              id: 'NGHIEM_THU_VAT_TU' as const,
              label: `Vật tư đầu vào (${
                acceptanceRecords.filter((r) => r.type === 'NGHIEM_THU_VAT_TU').length
              })`,
            },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setAcceptFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                acceptFilter === f.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Records List */}
        {filteredAcceptance.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            Chưa có biên bản nghiệm thu vật tư hoặc hạng mục nào cho dự án này.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredAcceptance.map((rec) => {
              const passedCount = rec.checklist.filter((c) => c.passed).length;
              return (
                <div
                  key={rec.id}
                  id={`alert-target-acceptance-${rec.id}`}
                  className={`p-4 rounded-xl border space-y-3 text-xs ${
                    rec.status === 'Yêu cầu sửa chữa'
                      ? 'border-red-300 bg-red-50/40'
                      : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold text-[11px]">
                          {rec.type === 'NGHIEM_THU_VAT_TU' ? 'Vật tư đầu vào' : 'Hạng mục thi công'}
                        </span>
                        <span className="font-semibold text-amber-800">{rec.category}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono-tabular text-slate-500">{formatDateVN(rec.date)}</span>
                      </div>
                      <h4 className="font-bold text-slate-900 text-sm mt-1">{rec.title}</h4>
                      <p className="text-slate-500 mt-0.5">
                        Lập bởi: <strong>{rec.createdByName}</strong>
                        {rec.approvedByName && (
                          <>
                            {' '}· Duyệt bởi: <strong className="text-emerald-700">{rec.approvedByName}</strong>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canInspectOrApprove ? (
                        <select
                          aria-label={`Trạng thái nghiệm thu ${rec.title}`}
                          value={rec.status}
                          onChange={(e) => {
                            const nextStatus = e.target.value as AcceptanceStatus;
                            onUpdateAcceptanceRecord(rec.id, {
                              status: nextStatus,
                              approvedByName:
                                nextStatus === 'Đạt' ? currentUser.name : rec.approvedByName,
                            });
                          }}
                          className={`px-2.5 py-1.5 rounded-lg border font-semibold ${
                            rec.status === 'Đạt'
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : rec.status === 'Yêu cầu sửa chữa'
                              ? 'border-red-300 bg-red-50 text-red-800'
                              : 'border-amber-300 bg-amber-50 text-amber-800'
                          }`}
                        >
                          <option value="Chờ nghiệm thu">Chờ nghiệm thu</option>
                          <option value="Đạt">Đạt</option>
                          <option value="Yêu cầu sửa chữa">Yêu cầu sửa chữa</option>
                        </select>
                      ) : (
                        <span
                          className={`px-2.5 py-1 rounded-lg font-semibold ${
                            rec.status === 'Đạt'
                              ? 'bg-emerald-100 text-emerald-800'
                              : rec.status === 'Yêu cầu sửa chữa'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {rec.status}
                        </span>
                      )}
                    </div>
                  </div>

                  {rec.status === 'Yêu cầu sửa chữa' && (
                    <div className="flex flex-wrap items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Hạn chỉnh sửa khắc phục:</span>
                      {canInspectOrApprove ? (
                        <input
                          type="date"
                          value={rec.fixDeadline ?? ''}
                          onChange={(e) =>
                            onUpdateAcceptanceRecord(rec.id, { fixDeadline: e.target.value })
                          }
                          className="px-2 py-0.5 rounded border border-red-300 bg-white font-mono-tabular"
                        />
                      ) : (
                        <strong className="font-mono-tabular">
                          {rec.fixDeadline ? formatDateVN(rec.fixDeadline) : 'Chưa ấn định'}
                        </strong>
                      )}
                    </div>
                  )}

                  {rec.checklist.length > 0 && (
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-700">
                        Checklist đạt {passedCount}/{rec.checklist.length} tiêu chí
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                        {rec.checklist.map((chk) => (
                          <label
                            key={chk.id}
                            className="flex items-start gap-2 p-2 rounded bg-white border border-slate-200 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              disabled={!canInspectOrApprove}
                              checked={chk.passed}
                              onChange={(e) => {
                                const updatedList = rec.checklist.map((c) =>
                                  c.id === chk.id ? { ...c, passed: e.target.checked } : c
                                );
                                onUpdateAcceptanceRecord(rec.id, { checklist: updatedList });
                              }}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span className={chk.passed ? 'text-slate-900' : 'text-slate-600'}>
                              {chk.label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {rec.note && (
                    <p className="text-slate-600">
                      <strong>Ghi chú:</strong> {rec.note}
                    </p>
                  )}

                  {rec.photoUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {rec.photoUrls.map((url, i) => (
                        <a
                          key={url + i}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="w-16 h-16 rounded-lg border border-slate-200 overflow-hidden block hover:opacity-90"
                        >
                          <img
                            src={url}
                            alt={`Nghiệm thu ${rec.title} #${i + 1}`}
                            className="w-full h-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* SECTION 2: SỰ CỐ & BẢO HÀNH CÔNG TRÌNH (Nội bộ) */}
      {!isPartner && showQuickWarranty && (
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-red-600" />
              <h3 className="text-base font-bold text-slate-900">
                Theo dõi Sự cố &amp; Bảo hành Công trình
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Ghi nhận các lỗi phát sinh sau thi công/bàn giao kèm ảnh hiện trạng.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenWarrantyTab && (
              <button
                type="button"
                onClick={onOpenWarrantyTab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                <span>Mở Phân hệ Bảo hành chuyên biệt</span>
              </button>
            )}
            {canManageProjectWarranty(currentUser, project) && (
              <button
                type="button"
                onClick={() => setShowWarrantyForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5 text-red-600" />
                <span>{showWarrantyForm ? 'Đóng' : 'Ghi nhận nhanh'}</span>
              </button>
            )}
          </div>
        </div>

        {showWarrantyForm && canManageProjectWarranty(currentUser, project) && (
          <form
            onSubmit={handleCreateWarranty}
            className="p-4 rounded-xl border border-red-200 bg-red-50/40 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="war-title" className="block font-semibold text-slate-700 mb-1">
                  Tên sự cố / hạng mục cần bảo hành *
                </label>
                <input
                  id="war-title"
                  type="text"
                  required
                  value={warTitle}
                  onChange={(e) => setWarTitle(e.target.value)}
                  placeholder="VD: Thấm nhẹ góc trần hộp kỹ thuật WC tầng 2"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label htmlFor="war-sev" className="block font-semibold text-slate-700 mb-1">
                  Mức độ nghiêm trọng
                </label>
                <select
                  id="war-sev"
                  value={warSeverity}
                  onChange={(e) =>
                    setWarSeverity(e.target.value as WarrantyIncident['severity'])
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Nhẹ">Nhẹ</option>
                  <option value="Trung bình">Trung bình</option>
                  <option value="Nghiêm trọng">Nghiêm trọng</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <div>
                <label htmlFor="war-desc" className="block font-semibold text-slate-700 mb-1">
                  Mô tả chi tiết &amp; Phương án xử lý
                </label>
                <input
                  id="war-desc"
                  type="text"
                  value={warDesc}
                  onChange={(e) => setWarDesc(e.target.value)}
                  placeholder="Nguyên nhân sơ bộ và đội phụ trách bảo hành..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <span className="block font-semibold text-slate-700 mb-1">
                  Ảnh hiện trạng sự cố
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer">
                    <Camera className="w-3.5 h-3.5 text-red-600" />
                    <span>{uploadingWarPhoto ? 'Đang tải...' : 'Đính kèm ảnh sự cố'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingWarPhoto}
                      onChange={handleWarPhotoUpload}
                      className="hidden"
                    />
                  </label>
                  {warPhotos.map((url, idx) => (
                    <a
                      key={url + idx}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="w-10 h-10 rounded-lg border border-slate-200 overflow-hidden block"
                    >
                      <img src={url} alt={`Sự cố ${idx + 1}`} className="w-full h-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWarrantyForm(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                Lưu phiếu sự cố
              </button>
            </div>
          </form>
        )}

        {warrantyList.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có sự cố bảo hành nào được ghi nhận.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {warrantyList.map((inc) => (
              <div
                key={inc.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                          inc.severity === 'Nghiêm trọng'
                            ? 'bg-red-100 text-red-800'
                            : inc.severity === 'Trung bình'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {inc.severity}
                      </span>
                      <span className="font-mono-tabular text-slate-500">
                        {formatDateVN(inc.reportedAt)}
                      </span>
                    </div>
                    <h4 className="font-bold text-slate-900 mt-1">{inc.title}</h4>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleWarrantyStatus(project.id, inc.id)}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer shrink-0 ${
                      inc.status === 'Đã khắc phục'
                        ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                        : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                    }`}
                  >
                    {inc.status}
                  </button>
                </div>

                {inc.description && <p className="text-slate-600">{inc.description}</p>}

                <p className="text-slate-500">
                  Báo cáo: <strong>{inc.reportedByName}</strong>
                  {inc.resolvedAt && ` · Hoàn tất: ${formatDateVN(inc.resolvedAt)}`}
                </p>

                {inc.photoUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {inc.photoUrls.map((url, i) => (
                      <a
                        key={url + i}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="w-14 h-14 rounded-lg border border-slate-200 overflow-hidden block"
                      >
                        <img src={url} alt={`Bảo hành ${i + 1}`} className="w-full h-full object-cover" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* FOCUSED SETTLEMENT VIEW (STAGE 3 — QUYẾT TOÁN HĐ) */}
      {!isPartner && showSettlementView && (
        <div
          id="alert-target-settlement"
          data-testid="stage3-settlement-panel"
          className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                Quyết toán Hợp đồng Nhà thầu &amp; Chủ đầu tư
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Đối chiếu quyết toán PO nhà thầu, dòng tiền CĐT và mốc hoàn tất hồ sơ quyết toán.
              </p>
            </div>
            {project.stage !== 'COMPLETED' && currentUser.role === 'SUPER_ADMIN' ? (
              <button
                type="button"
                data-testid="handover-close-project-btn"
                onClick={() =>
                  onOpenProjectClosureModal
                    ? onOpenProjectClosureModal()
                    : onCompleteProjectHandover(project.id)
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-sm"
              >
                <Lock className="w-4 h-4" />
                <span>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</span>
              </button>
            ) : project.stage === 'COMPLETED' ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-extrabold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>Đã chốt quyết toán ({formatDateVN(project.completedDate)})</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600">
                <Lock className="w-3.5 h-3.5" />
                <span>Chờ Giám đốc kiểm tra 4 điều kiện &amp; Đóng dự án</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
              <p className="font-bold text-slate-500 uppercase text-[10px]">
                Quyết toán Hợp đồng CĐT
              </p>
              <p className="text-base font-extrabold text-slate-900 font-mono-tabular">
                {formatVND(projectFinancials.effectiveContractValue)}
              </p>
              <p className="text-[11px] text-slate-600 font-mono-tabular">
                {existingSettlementDiscount > 0
                  ? `Đã trừ Giảm giá (Discount): -${formatVND(existingSettlementDiscount)}`
                  : 'Hợp đồng hiệu lực sau phụ lục / quyết toán'}
              </p>
              {isSuperAdmin && onUpdateClientPaymentTerms && (
                <div className="pt-2 mt-1 border-t border-slate-200 space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        QT sau Giảm giá (đ)
                      </label>
                      <CurrencyInput
                        value={parsedDraftFinal}
                        onChangeValue={(val: number) =>
                          setDirectorSettlementDraft(String(Math.max(0, Math.round(val || 0))))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-mono-tabular font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        Giảm giá / Discount
                      </label>
                      <CurrencyInput
                        value={parsedDraftDiscount}
                        onChangeValue={(val: number) =>
                          handleDirectorDiscountChange(String(Math.max(0, Math.round(val || 0))))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-mono-tabular text-slate-900"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={directorSavingKey === 'SETTLEMENT'}
                    onClick={() => void handleSaveDirectorSettlementOverride()}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                  >
                    {directorSavingKey === 'SETTLEMENT' ? 'Đang lưu...' : 'Lưu giá trị Quyết toán'}
                  </button>
                </div>
              )}
              {onJumpToClientCashflow && (
                <button
                  type="button"
                  onClick={onJumpToClientCashflow}
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:underline cursor-pointer"
                >
                  <span>Mở Dòng tiền CĐT &amp; Phụ lục →</span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
              <p className="font-bold text-slate-500 uppercase text-[10px]">
                Quyết toán Nhà thầu / PO
              </p>
              <p className="text-base font-extrabold text-slate-900 font-mono-tabular">
                {settledPosCount}/{activePosForSettlement.length} PO hoàn tất
              </p>
              <p className="text-[11px] text-slate-600 font-mono-tabular">
                Thực chi: {formatVND(projectFinancials.totalActualSpent)} · Dự chi:{' '}
                {formatVND(projectFinancials.totalProjectedPayable)}
              </p>
              {onJumpToExpensesTab && (
                <button
                  type="button"
                  onClick={onJumpToExpensesTab}
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:underline cursor-pointer"
                >
                  <span>Mở Chi phí KT-02 để chốt QT →</span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
              <p className="font-bold text-slate-500 uppercase text-[10px]">
                Mốc hạn hồ sơ Quyết toán
              </p>
              <p className="text-base font-extrabold text-slate-900 font-mono-tabular">
                {formatDateVN(bonusSummary.settlementDueDate)}
              </p>
              <p className="text-[11px] text-slate-600 font-mono-tabular">
                {bonusSummary.settlementDelayDays > 0
                  ? `Đang chậm ${bonusSummary.settlementDelayMonths} tháng`
                  : 'Đúng tiến độ quyết toán'}
              </p>
            </div>
          </div>

          {(currentUser.role === 'SUPER_ADMIN' ||
            currentUser.role === 'ACCOUNTANT' ||
            canManageTeam) && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label
                  htmlFor="settlement-due-days-focused"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Thời hạn quyết toán sau bàn giao (ngày)
                </label>
                <input
                  id="settlement-due-days-focused"
                  type="number"
                  min={7}
                  max={180}
                  value={project.settlementDueDays ?? 30}
                  onChange={(e) =>
                    onUpdateSettlementDates(
                      project.id,
                      Math.max(1, Number(e.target.value)),
                      project.settlementCompletedDate ?? ''
                    )
                  }
                  className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label
                  htmlFor="settlement-completed-date-focused"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Ngày hoàn tất quyết toán thực tế
                </label>
                <input
                  id="settlement-completed-date-focused"
                  type="date"
                  value={project.settlementCompletedDate ?? ''}
                  onChange={(e) =>
                    onUpdateSettlementDates(
                      project.id,
                      project.settlementDueDays ?? 30,
                      e.target.value
                    )
                  }
                  className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div className="flex flex-col justify-center">
                <p className="text-slate-500">Ngày hoàn thành / đóng dự án</p>
                <p className="font-mono-tabular font-bold text-slate-900 mt-0.5">
                  {project.completedDate ? formatDateVN(project.completedDate) : 'Chưa chốt'}
                </p>
              </div>
            </div>
          )}

        </div>
      )}

      {/* SECTION 3: NGHIỆM THU BÀN GIAO & QUỸ THƯỞNG DỰ ÁN (Chỉ nội bộ Nikkoh) */}
      {!isPartner && showProfitBonusSection && (
      <div
        id="alert-target-settlement"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-600" />
              <h3 className="text-base font-bold text-slate-900">
                {isSupervisor
                  ? 'Trạng thái Nghiệm thu & Bàn giao Công trình'
                  : !isBonusSettled && !isSuperAdmin
                  ? 'Nghiệm thu Bàn giao & Quyết toán Dự án'
                  : bonusSummary.isRevenueBonusOverride
                  ? `Nghiệm thu Bàn giao & Quỹ thưởng Dự án (${bonusSummary.revenueBonusPercent}% Doanh thu)`
                  : !isBonusSettled && isSuperAdmin
                  ? `Nghiệm thu Bàn giao & Quỹ thưởng Tạm tính (${project.bonusPoolRate}%)`
                  : `Nghiệm thu Bàn giao & Quỹ thưởng Dự án (${project.bonusPoolRate}%)`}
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isSupervisor
                ? 'Theo dõi trạng thái nghiệm thu hoàn thành và bàn giao hồ sơ kỹ thuật công trường.'
                : !isBonusSettled && !isSuperAdmin
                ? PROJECT_BONUS_LOCKED_NOTICE
                : !isBonusSettled && isSuperAdmin
                ? 'Chế độ Giám đốc: Xem trước & điều chỉnh Quỹ thưởng ngay khi dự án đang chạy (nhân viên vẫn khóa đến khi đóng dự án).'
                : bonusSummary.modeLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUser.role === 'SUPER_ADMIN' && canEditBonusShares && onOpenBonusShareEditor && (
              <button
                type="button"
                onClick={onOpenBonusShareEditor}
                data-testid="open-bonus-share-editor-handover"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Thiết lập tỷ lệ % vai trò</span>
                {(project.bonusShareHistory?.length ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded bg-amber-200/80 text-amber-950 font-mono-tabular text-[10px]">
                    {project.bonusShareHistory?.length}
                  </span>
                )}
              </button>
            )}

            {project.stage !== 'COMPLETED' && currentUser.role === 'SUPER_ADMIN' ? (
              <button
                type="button"
                data-testid="handover-close-project-btn"
                onClick={() =>
                  onOpenProjectClosureModal
                    ? onOpenProjectClosureModal()
                    : onCompleteProjectHandover(project.id)
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</span>
              </button>
            ) : project.stage === 'COMPLETED' ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>Đã đóng &amp; chốt quyết toán ({formatDateVN(project.completedDate)})</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                <span>Chờ Giám đốc kiểm tra 4 điều kiện &amp; Đóng dự án</span>
              </span>
            )}
          </div>
        </div>

        {(currentUser.role === 'SUPER_ADMIN' ||
          currentUser.role === 'ACCOUNTANT' ||
          canManageTeam) && (
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label
                htmlFor="settlement-due-days"
                className="block font-semibold text-slate-700 mb-1"
              >
                Thời hạn quyết toán sau bàn giao (ngày)
              </label>
              <input
                id="settlement-due-days"
                type="number"
                min={7}
                max={180}
                value={project.settlementDueDays ?? 30}
                onChange={(e) =>
                  onUpdateSettlementDates(
                    project.id,
                    Math.max(1, Number(e.target.value)),
                    project.settlementCompletedDate ?? ''
                  )
                }
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label
                htmlFor="settlement-completed-date"
                className="block font-semibold text-slate-700 mb-1"
              >
                Ngày hoàn tất quyết toán thực tế
              </label>
              <input
                id="settlement-completed-date"
                type="date"
                value={project.settlementCompletedDate ?? ''}
                onChange={(e) =>
                  onUpdateSettlementDates(
                    project.id,
                    project.settlementDueDays ?? 30,
                    e.target.value
                  )
                }
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
            <div className="flex flex-col justify-center">
              <p className="text-slate-500">Mốc hạn quyết toán</p>
              <p className="font-mono-tabular font-bold text-slate-900 mt-0.5">
                {formatDateVN(bonusSummary.settlementDueDate)}
                {bonusSummary.settlementDelayDays > 0 && (
                  <span className="ml-2 text-red-600">
                    (Chậm {bonusSummary.settlementDelayMonths} tháng)
                  </span>
                )}
              </p>
            </div>
          </div>
        )}

        {/* BẢNG MINH BẠCH QUYẾT TOÁN & CÔNG THỨC TÍNH THƯỞNG (MỞ CHO TOÀN ĐỘI NGŨ KHI CHỐT QUYẾT TOÁN / ĐÓNG DỰ ÁN · GIÁM ĐỐC CHỈNH % & PHÊ DUYỆT CHỐT) */}
        {(isProjectClosingOrSettled || isSuperAdmin) && !isPartner && (
          <section
            data-testid="transparent-settlement-bonus-sheet"
            className="rounded-xl border border-slate-300 bg-white overflow-hidden"
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
                  Bảng Minh Bạch Quyết Toán &amp; Công Thức Tính Thưởng Team
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isProjectClosingOrSettled
                    ? 'Công khai minh bạch tới toàn bộ đội ngũ dự án (GĐDA, PM, Giám sát, Purchasing, Kế toán).'
                    : 'Chế độ xem trước Giám đốc · Nhân sự chỉ xem được sau khi Giám đốc phê duyệt chốt quyết toán.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isSuperAdmin && onOpenBonusShareEditor && (
                  <button
                    type="button"
                    data-testid="transparent-sheet-edit-shares-btn"
                    onClick={onOpenBonusShareEditor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Chỉnh tỷ lệ % cá nhân</span>
                  </button>
                )}
                {isSuperAdmin ? (
                  directorFinalLockInfo && isProjectClosingOrSettled ? (
                    <span
                      data-testid="director-final-bonus-locked-badge"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-extrabold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        Giám đốc đã phê duyệt chốt thưởng ({formatDateVN(directorFinalLockInfo.approvedAt.slice(0, 10))})
                      </span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="director-approve-final-bonus-btn"
                      disabled={directorLockSaving}
                      onClick={() => void handleDirectorApproveFinalBonus()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {directorLockSaving
                          ? 'Đang chốt...'
                          : '✅ Giám đốc Phê Duyệt Chốt Thưởng'}
                      </span>
                    </button>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {directorFinalLockInfo
                        ? `Đã khóa số bởi Giám đốc (${formatDateVN(directorFinalLockInfo.approvedAt.slice(0, 10))})`
                        : 'Bản quyết toán đã chốt'}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {/* 4 CHỈ SỐ QUYẾT TOÁN CỐT LÕI (CHƯA VAT & SAU THUẾ TNDN) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white">
              <div className="p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  1. Doanh thu Quyết toán CĐT (Chưa VAT)
                </p>
                <p className="text-base font-extrabold text-slate-900 tabular-nums mt-1">
                  {formatVND(projectFinancials.netRevenue)}
                </p>
                <p className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                  Trước VAT · VAT đầu ra {projectFinancials.clientVatRatePercent}%: {formatVND(projectFinancials.outputVatAmount)}
                </p>
              </div>
              <div className="p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  2. Tổng Chi phí Dự án (Chưa VAT)
                </p>
                <p className="text-base font-extrabold text-slate-900 tabular-nums mt-1">
                  {formatVND(projectFinancials.netEffectiveTotalCost + projectFinancials.teamBonusCost)}
                </p>
                <p className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                  Giá vốn: {formatVND(projectFinancials.netDirectConstructionCost)} · QL&amp;TC:{' '}
                  {formatVND(
                    projectFinancials.netFinancialCost + projectFinancials.netManagementAndSalesCost
                  )}
                  {' · '}Thưởng team: {formatVND(projectFinancials.teamBonusCost)}
                </p>
              </div>
              <div className="p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  3. Thuế TNDN ({projectFinancials.corporateTaxRate}%)
                </p>
                <p className="text-base font-extrabold text-slate-900 tabular-nums mt-1">
                  {formatVND(projectFinancials.corporateTaxAmount)}
                </p>
                <p className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                  LN trước thưởng {formatVND(projectFinancials.profitBeforeBonus)} · EBT sau thưởng:{' '}
                  {formatVND(projectFinancials.profitBeforeTax)}
                </p>
              </div>
              <div className="p-3.5 bg-emerald-50/40">
                <p className="text-[11px] font-semibold text-emerald-900">
                  4. Lợi nhuận Ròng Sau Thuế
                </p>
                <p
                  className={`text-base font-extrabold tabular-nums mt-1 ${
                    projectFinancials.netProfitAfterTax < 0 ? 'text-rose-700' : 'text-emerald-800'
                  }`}
                >
                  {formatVND(projectFinancials.netProfitAfterTax)}
                </p>
                <p className="text-[10px] font-bold text-emerald-800 tabular-nums mt-0.5">
                  Tỷ suất ròng: {projectFinancials.netProfitMargin.toFixed(1)}% (Ngưỡng chuẩn:{' '}
                  {bonusSummary.profitThresholdPercent}%)
                </p>
              </div>
            </div>

            {/* 5. CÔNG THỨC TÍNH QUỸ THƯỞNG TEAM MINH BẠCH */}
            <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <p className="font-extrabold text-slate-900">
                  5. Công thức tính Quỹ Thưởng Team:
                </p>
                {bonusSummary.isRevenueBonusOverride ? (
                  <p className="text-slate-700 tabular-nums">
                    Thưởng khuyến khích theo Doanh thu ({bonusSummary.revenueBonusPercent}% ×{' '}
                    {formatVND(bonusSummary.revenueBonusBaseAmount)}) ={' '}
                    <strong className="text-slate-950">{formatVND(bonusSummary.bonusPoolAmount)}</strong>
                  </p>
                ) : (
                  <p className="text-slate-700 tabular-nums">
                    Quỹ chuẩn ({bonusSummary.bonusPoolRate}% × LN trước thưởng ={' '}
                    <strong>{formatVND(bonusSummary.baseTeamBonusPool)}</strong>)
                    {bonusSummary.excessTeamBonusPool > 0 && (
                      <>
                        {' '}
                        + Vượt chuẩn ({bonusSummary.excessTeamSharePercent}% phần vượt ngưỡng{' '}
                        {bonusSummary.profitThresholdPercent}% ={' '}
                        <strong>{formatVND(bonusSummary.excessTeamBonusPool)}</strong>)
                      </>
                    )}{' '}
                    ={' '}
                    <strong className="text-slate-950">{formatVND(bonusSummary.bonusPoolAmount)}</strong>
                  </p>
                )}
              </div>
              <div className="text-left sm:text-right shrink-0 tabular-nums">
                <p className="text-[11px] font-semibold text-slate-500">Tổng Quỹ Thưởng Team</p>
                <p className="text-lg font-extrabold text-amber-800">
                  {formatVND(bonusSummary.bonusPoolAmount)}
                </p>
              </div>
            </div>

            {/* 6. BẢNG PHÂN BỔ THƯỞNG TỪNG CÁ NHÂN (PC: BẢNG PHẲNG EXCEL · MOBILE: THẺ DỌC) */}
            <div className="p-0">
              <div className="px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">
                  6. Bảng phân bổ thưởng từng cá nhân ({bonusSummary.rows.length} thành viên)
                </span>
                <span className="text-[11px] text-slate-500">
                  {isSuperAdmin ? 'Giám đốc có quyền chỉnh % & khóa chốt' : 'Chế độ xem minh bạch'}
                </span>
              </div>

              {/* MOBILE CARDS */}
              <div className="block md:hidden divide-y divide-slate-200 bg-white">
                {bonusSummary.rows.map((r) => {
                  const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                  const isMe = r.userId === currentUser.id;
                  return (
                    <div
                      key={`mob-bonus-${r.slotKey}`}
                      className={`p-3.5 space-y-1.5 text-xs ${isMe ? 'bg-amber-50/50' : 'bg-white'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-extrabold text-slate-900">
                            {r.userName} {isMe ? '(Bạn)' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500">{r.roleLabel}</p>
                        </div>
                        <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold text-slate-900 tabular-nums">
                          {r.isDeparted
                            ? r.departedDecision === 'KEEP_BY_PROGRESS'
                              ? `Chốt ${r.departedProgressPercent ?? 0}%`
                              : '0%'
                            : `${r.sharePercentOfPool}%`}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] tabular-nums">
                        <div>
                          <span className="text-slate-500 block">Thưởng gốc</span>
                          <span className="font-bold text-slate-800">{formatVND(r.grossBonus)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Phạt / TNCN</span>
                          <span className="font-semibold text-rose-700">
                            -{formatVND(pen + r.tncnAmount)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block">Thực nhận</span>
                          <span className="font-extrabold text-amber-800">{formatVND(r.netBonus)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* PC FLAT EXCEL TABLE */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs text-slate-900 bg-white">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wide text-slate-700">
                      <th className="py-2.5 px-3 border-r border-slate-200">Vai trò</th>
                      <th className="py-2.5 px-3 border-r border-slate-200">Thành viên</th>
                      <th className="py-2.5 px-3 border-r border-slate-200 text-right">Tỷ lệ (%)</th>
                      <th className="py-2.5 px-3 border-r border-slate-200 text-right">Thưởng gốc</th>
                      <th className="py-2.5 px-3 border-r border-slate-200 text-right">Khấu trừ phạt</th>
                      <th className="py-2.5 px-3 border-r border-slate-200 text-right">Thuế TNCN</th>
                      <th className="py-2.5 px-3 text-right">Thực nhận (Net)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bonusSummary.rows.map((r) => {
                      const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                      const isMe = r.userId === currentUser.id;
                      return (
                        <tr
                          key={`sheet-bonus-${r.slotKey}`}
                          className={isMe ? 'bg-amber-50/50 font-semibold' : 'hover:bg-slate-50'}
                        >
                          <td className="py-2.5 px-3 border-r border-slate-200 font-bold text-slate-900">
                            {r.roleLabel}
                          </td>
                          <td className="py-2.5 px-3 border-r border-slate-200 text-slate-800">
                            {r.userName}
                            {isMe && (
                              <span className="ml-1.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                Bạn
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums font-bold text-slate-900">
                            {r.isDeparted
                              ? r.departedDecision === 'KEEP_BY_PROGRESS'
                                ? `Chốt ${r.departedProgressPercent ?? 0}%`
                                : '0%'
                              : `${r.sharePercentOfPool}%`}
                          </td>
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums text-slate-800">
                            {formatVND(r.grossBonus)}
                          </td>
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums text-rose-700">
                            {pen > 0 ? `-${formatVND(pen)}` : '0 ₫'}
                          </td>
                          <td className="py-2.5 px-3 border-r border-slate-200 text-right tabular-nums text-slate-600">
                            -{formatVND(r.tncnAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-extrabold text-amber-800">
                            {formatVND(r.netBonus)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {isSupervisor && !isProjectClosingOrSettled ? (
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 flex items-center gap-2.5 text-xs text-slate-700">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Giám sát tiếp tục hoàn thiện các biên bản nghiệm thu vật tư / hạng mục và khắc phục tồn tại (nếu có) trước khi bàn giao. Bảng minh bạch quyết toán &amp; thưởng sẽ tự động mở khi dự án chốt quyết toán.
            </span>
          </div>
        ) : !isBonusSettled && !isSuperAdmin ? (
          <div className="space-y-4">
            <div
              data-testid="project-bonus-locked-notice"
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/60 flex items-start gap-3 text-xs text-amber-950"
            >
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">{PROJECT_BONUS_LOCKED_NOTICE}</p>
                <p className="text-amber-900/90 leading-relaxed">
                  Toàn bộ số tiền thưởng tạm tính được ẩn cho tới khi Giám đốc kiểm tra đủ 4 điều kiện (100% PO đã chi, 100% tạm ứng/hoàn ứng đã quyết toán, hợp đồng CĐT đã chốt thu tiền, Kế toán xác nhận đủ chi phí nội bộ/thuế) và bấm{' '}
                  <strong>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</strong>.
                </p>
              </div>
            </div>
          </div>
        ) : !isBonusSettled && isSuperAdmin ? (
          <div className="space-y-5" data-testid={`handover-director-preview-${project.id}`}>
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>Chế độ Giám đốc:</strong> Đang mở khóa xem trước &amp; điều chỉnh Quỹ thưởng tạm tính. Toàn bộ nhân viên &amp; Kế toán vẫn khóa cho đến khi bấm{' '}
                  <strong>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenBonusPopup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5 text-amber-400" />
                <span>💰 Quỹ thưởng tạm tính (Giám đốc)</span>
              </button>
            </div>

            <ProjectProfitBreakdownCard
              project={project}
              financials={projectFinancials}
              currentUser={currentUser}
              compact
              testIdPrefix={`handover-profit-breakdown-${project.id}`}
              onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
            />

            <DirectorBonusConfigPanel
              project={project}
              currentUser={currentUser}
              summary={bonusSummary}
              compact
              canEditBonusShares={canEditBonusShares}
              onOpenBonusShareEditor={onOpenBonusShareEditor}
              onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
            />

            {onUpdateRevenueBonusConfig && (
              <RevenueBonusOverridePanel
                project={project}
                currentUser={currentUser}
                effectiveContractValue={projectFinancials.effectiveContractValue}
                profitBeforeBonus={projectFinancials.profitBeforeBonus}
                compact
                onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
              />
            )}

            <BonusPoolTransparencyCard
              project={project}
              users={users}
              compact
              allowPreview
              testId={`handover-transparency-${project.id}`}
            />

            <PenaltyAdjustmentPanel
              project={project}
              currentUser={currentUser}
              summary={bonusSummary}
              onDirectAdjustPenalty={onDirectAdjustPenalty}
              onProposePenaltyAdjustment={onProposePenaltyAdjustment}
              onReviewPenaltyProposal={onReviewPenaltyProposal}
            />

            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">
                  Bảng phân bổ Quỹ thưởng tạm tính theo nhân sự ({bonusSummary.rows.length} hạng mục)
                </span>
                <span className="font-mono-tabular font-bold text-amber-900">
                  Tổng quỹ tạm tính: {formatVND(bonusSummary.bonusPoolAmount)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Vai trò trong dự án</th>
                      <th className="py-2.5 px-3">Nhân sự phụ trách</th>
                      <th className="py-2.5 px-3 text-right">Tỷ lệ (%)</th>
                      <th className="py-2.5 px-3 text-right">Thưởng gốc</th>
                      <th className="py-2.5 px-3 text-right">Phạt</th>
                      <th className="py-2.5 px-3 text-right">TNCN</th>
                      <th className="py-2.5 px-3 text-right">Dự kiến Net (VNĐ)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bonusSummary.rows.map((r) => {
                      const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                      return (
                        <tr key={r.slotKey} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-semibold text-slate-900">{r.roleLabel}</td>
                          <td className="py-2.5 px-3 text-slate-700">{r.userName}</td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">
                            {r.isDeparted
                              ? r.departedDecision === 'KEEP_BY_PROGRESS'
                                ? `Chốt ${r.departedProgressPercent ?? 0}%`
                                : '0%'
                              : `${r.sharePercentOfPool}%`}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800">
                            {formatVND(r.grossBonus)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-rose-700">
                            {pen > 0 ? `-${formatVND(pen)}` : '0 ₫'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-600">
                            -{formatVND(r.tncnAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-amber-800">
                            {formatVND(r.netBonus)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {isSuperAdmin && onUpdateClientPaymentTerms && (
              <div
                data-testid={`super-admin-closed-project-controls-${project.id}`}
                className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-amber-950">
                      Quyền Giám đốc (SUPER_ADMIN) — Giá trị Quyết toán &amp; Giảm giá (Discount)
                    </p>
                    <p className="text-[11px] text-amber-900/90 mt-0.5">
                      Tải file Quyết toán để AI tự đọc GRAND TOTAL &amp; Discount, hoặc nhập Giảm giá (tự động tính Giá trị QT sau Giảm giá = Tổng QT gốc - Discount) rồi bấm lưu. Tỷ lệ thưởng &amp; Điều chỉnh phạt chỉnh trực tiếp ở các bảng ngay bên dưới.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-50 text-amber-950 text-[11px] font-bold cursor-pointer shrink-0">
                    {directorSavingKey === 'EXTRACT' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700" />
                        <span>AI đang đọc file...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5 text-amber-700" />
                        <span>Tải file Quyết toán (AI tự đọc)</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,image/*"
                      disabled={directorSavingKey !== null}
                      onChange={(e) => {
                        void handleDirectorUploadSettlementFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                {directorEditFeedback && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-[11px] font-semibold ${
                      directorEditFeedback.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {directorEditFeedback.text}
                  </div>
                )}

                <div className="rounded-lg border border-amber-200 bg-white p-3.5 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label
                        htmlFor={`sa-sett-disc-${project.id}`}
                        className="block text-[11px] font-semibold text-slate-600 mb-1"
                      >
                        Giảm giá / Discount (VNĐ)
                      </label>
                      <CurrencyInput
                        id={`sa-sett-disc-${project.id}`}
                        data-testid="super-admin-settlement-discount-input"
                        value={parsedDraftDiscount}
                        onChangeValue={(val: number) =>
                          handleDirectorDiscountChange(String(Math.max(0, Math.round(val || 0))))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`sa-sett-val-${project.id}`}
                        className="block text-[11px] font-semibold text-slate-600 mb-1"
                      >
                        Giá trị QT sau Giảm giá (VNĐ)
                      </label>
                      <CurrencyInput
                        id={`sa-sett-val-${project.id}`}
                        data-testid="super-admin-settlement-value-input"
                        value={parsedDraftFinal}
                        onChangeValue={(val: number) =>
                          setDirectorSettlementDraft(String(Math.max(0, Math.round(val || 0))))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
                      />
                    </div>
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        data-testid="super-admin-save-settlement-btn"
                        disabled={directorSavingKey !== null}
                        onClick={() => void handleSaveDirectorSettlementOverride()}
                        className="w-full sm:w-auto px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                      >
                        {directorSavingKey === 'SETTLEMENT'
                          ? 'Đang lưu...'
                          : 'Lưu giá trị Quyết toán'}
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px] text-slate-500 font-mono-tabular">
                    <span>
                      Tổng QT trước giảm:{' '}
                      <strong className="text-slate-800">{formatVND(liveTotalBeforeDiscount)}</strong>
                    </span>
                    <span>
                      Hiệu lực hiện hành:{' '}
                      <strong className="text-slate-900">
                        {formatVND(projectFinancials.effectiveContractValue)}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {(isSuperAdmin || currentUser.role === 'ACCOUNTANT' || canSeeSensitive) && (
              <ProjectProfitBreakdownCard
                project={unlockedProjectForDirector}
                financials={projectFinancials}
                currentUser={currentUser}
                testIdPrefix={`handover-settled-profit-breakdown-${project.id}`}
                onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
              />
            )}

            {canSeeTransparencyPool && (
              <BonusPoolTransparencyCard
                project={project}
                users={users}
                testId={`handover-transparency-${project.id}`}
              />
            )}

            {isSuperAdmin && (
              <DirectorBonusConfigPanel
                project={unlockedProjectForDirector}
                currentUser={currentUser}
                summary={bonusSummary}
                compact
                canEditBonusShares={true}
                onOpenBonusShareEditor={onOpenBonusShareEditor}
                onUpdateProjectBonusConfig={handleDirectorBonusConfigWithRecalc}
              />
            )}

            {isSuperAdmin && (
              <PenaltyAdjustmentPanel
                project={unlockedProjectForDirector}
                currentUser={currentUser}
                summary={bonusSummary}
                onDirectAdjustPenalty={handleDirectorPenaltyWithRecalc}
                onProposePenaltyAdjustment={onProposePenaltyAdjustment}
                onReviewPenaltyProposal={onReviewPenaltyProposal}
              />
            )}

            {canSeeFullTeamBonus && resolvedBonusSettlement ? (
              <BonusSettlementPayoutCard
                project={project}
                settlement={resolvedBonusSettlement}
                currentUser={currentUser}
                companyLogoUrl={companyLogoUrl}
                onConfirmPaid={onConfirmBonusPaid}
                onRecalculateSettlement={onRecalculateBonusSettlement}
                onUpdateMemberBank={onUpdateBonusMemberBank}
                onUpdateMemberTncn={onUpdateBonusMemberTncn}
                onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
              />
            ) : (
              <div className="space-y-4">
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
                  <div className="flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>
                      Bảo mật cá nhân: Công thức Quỹ thưởng tổng được công khai minh bạch ở trên. Bên dưới chỉ hiển thị phần thưởng thực nhận của riêng{' '}
                      <strong>{currentUser.name}</strong>; số tiền của thành viên khác được bảo mật.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenBonusPopup}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                  >
                    <Wallet className="w-3.5 h-3.5 text-amber-400" />
                    <span>Xem chi tiết thưởng của tôi</span>
                  </button>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between font-semibold text-slate-800">
                    <span>Phần thưởng cá nhân của bạn: {personalBonus.roleLabel}</span>
                    <span className="font-mono-tabular">
                      Tỷ lệ hưởng quỹ: {personalBonus.sharePercentOfPool}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4">
                    <div>
                      <p className="text-slate-500">Thưởng gốc + Vượt chuẩn</p>
                      <p className="font-mono-tabular font-bold text-slate-900 mt-1">
                        {formatVND(personalBonus.baseBonus + personalBonus.excessBonus)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Tổng khấu trừ (Tiến độ/Chi phí/QT)</p>
                      <p
                        className={`font-mono-tabular font-bold mt-1 ${
                          personalBonus.schedulePenalty +
                            personalBonus.budgetPenalty +
                            personalBonus.settlementPenalty >
                          0
                            ? 'text-red-600'
                            : 'text-slate-700'
                        }`}
                      >
                        -{' '}
                        {formatVND(
                          personalBonus.schedulePenalty +
                            personalBonus.budgetPenalty +
                            personalBonus.settlementPenalty
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Thuế TNCN tạm tính ({personalBonus.tncnRate}%)</p>
                      <p className="font-mono-tabular font-bold text-slate-700 mt-1">
                        - {formatVND(personalBonus.tncnAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Thực nhận (Net)</p>
                      <p className="font-mono-tabular font-bold text-lg text-amber-800 mt-0.5">
                        {formatVND(personalBonus.netBonus)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
};
