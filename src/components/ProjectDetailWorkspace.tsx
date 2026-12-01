import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  Lock,
  Pencil,
  Trash2,
  Users,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  AcceptanceRecord,
  ContractVariation,
  DailyProgressReport,
  ExpenseItem,
  MaterialItem,
  MaterialOrderStatus,
  MaterialRequisition,
  Project,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  SampleApprovalStatus,
  SampleItem,
  ScheduleTask,
  UserAccount,
  WarehouseItem,
  WarrantyIncident,
} from '../types/nikkoh';
import { formatDateVN, formatVND, getRoleLabel } from '../utils/formatters';
import {
  getEffectiveContractValue,
  getInitialBudgetTotal,
  shouldAutoShowBonusPopup,
} from '../utils/calculations';
import {
  canDeleteProject,
  canEditProjectInfoAndBudget,
  canManageProjectContractors,
  canManageProjectTeam,
  canViewSensitiveFinancials,
  getProjectTabStatus,
  isQuestSlot24hExpired,
} from '../utils/permissions';
import { evaluateOverviewTabAlerts } from '../utils/tabAlerts';
import { scrollToVisibleElement } from '../utils/scrollAlertTarget';
import { BonusCashflowModal } from './BonusCashflowModal';
import { ProjectEditModal } from './ProjectEditModal';
import { ProjectContractorsTable } from './ProjectContractorsTable';
import { ProjectDeleteConfirmModal } from './ProjectDeleteConfirmModal';
import { ProjectExpensesTab } from './tabs/ProjectExpensesTab';
import { ProjectMaterialsTab } from './tabs/ProjectMaterialsTab';
import { ProjectScheduleTab } from './tabs/ProjectScheduleTab';
import { ProjectHandoverTab } from './tabs/ProjectHandoverTab';

interface ProjectDetailWorkspaceProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  companyLogoUrl?: string;
  acceptanceRecords: AcceptanceRecord[];
  onBack: () => void;
  onOpenStaffProfile: (staff: UserAccount) => void;
  onReplaceTeamRole: (projectId: string, role: 'PM' | 'SITE_SUPERVISOR', newUserId: string) => void;
  onCompleteProjectHandover: (projectId: string) => void;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onApproveExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRejectExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateTaxRates: (
    projectId: string,
    expenseId: string,
    vat: number,
    tncn: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAddVariation: (
    projectId: string,
    variation: ContractVariation
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRefreshProjectExpenses?: (projectId: string) => Promise<void> | void;
  onAddMaterial: (projectId: string, item: MaterialItem) => void;
  onUpdateMaterialStatus: (projectId: string, materialId: string, status: MaterialOrderStatus) => void;
  onAddSample: (projectId: string, sample: SampleItem) => void;
  onUpdateSampleStatus: (
    projectId: string,
    sampleId: string,
    status: SampleApprovalStatus
  ) => void;
  onReplaceScheduleTasks: (projectId: string, tasks: ScheduleTask[]) => void;
  onUpdateTaskActualProgress: (projectId: string, taskId: string, actualProgress: number) => void;
  onUpdateTaskDates: (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => void;
  onAddDailyReport: (projectId: string, report: DailyProgressReport) => void;
  onUpdateSettlementDates: (
    projectId: string,
    settlementDueDays: number,
    settlementCompletedDate: string
  ) => void;
  onAddAcceptanceRecord: (record: AcceptanceRecord) => void;
  onUpdateAcceptanceRecord: (recordId: string, updates: Partial<AcceptanceRecord>) => void;
  onAddWarrantyIncident: (projectId: string, incident: WarrantyIncident) => void;
  onToggleWarrantyStatus: (projectId: string, incidentId: string) => void;
  warehouseItems: WarehouseItem[];
  projectRequisitions: MaterialRequisition[];
  onCreateRequisition: (req: MaterialRequisition) => void;
  onApproveRequisition: (reqId: string) => { ok: boolean; error?: string };
  onRejectRequisition: (reqId: string, reason: string) => void;
  onUpdateProjectInfo: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => { ok: boolean; error?: string } | void;
  onDeleteProject: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateContractors: (
    projectId: string,
    contractors: ProjectContractor[]
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSendContractorsToAccountant: (
    projectId: string,
    contractorIds?: string[]
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAccountantConfirmContractor: (
    projectId: string,
    contractorId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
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
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

type DetailTab = 'overview' | 'expenses' | 'materials' | 'schedule' | 'handover';

export const ProjectDetailWorkspace: React.FC<ProjectDetailWorkspaceProps> = ({
  project,
  currentUser,
  users,
  companyLogoUrl,
  acceptanceRecords,
  onBack,
  onOpenStaffProfile,
  onReplaceTeamRole,
  onCompleteProjectHandover,
  onAddExpense,
  onApproveExpense,
  onRejectExpense,
  onUpdateTaxRates,
  onAddVariation,
  onAddMaterial,
  onUpdateMaterialStatus,
  onAddSample,
  onUpdateSampleStatus,
  onReplaceScheduleTasks,
  onUpdateTaskActualProgress,
  onUpdateTaskDates,
  onAddDailyReport,
  onUpdateSettlementDates,
  onAddAcceptanceRecord,
  onUpdateAcceptanceRecord,
  onAddWarrantyIncident,
  onToggleWarrantyStatus,
  warehouseItems,
  projectRequisitions,
  onCreateRequisition,
  onApproveRequisition,
  onRejectRequisition,
  onUpdateProjectInfo,
  onDeleteProject,
  onUpdateContractors,
  onSendContractorsToAccountant,
  onAccountantConfirmContractor,
  onRefreshProjectExpenses,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
}) => {
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showBonusPopup, setShowBonusPopup] = useState<boolean>(() =>
    shouldAutoShowBonusPopup(project, currentUser)
  );
  const [highlightedOverviewSection, setHighlightedOverviewSection] = useState<
    'team' | 'contractors' | null
  >(null);
  const [expensesFocusTarget, setExpensesFocusTarget] = useState<string | null>(null);

  useEffect(() => {
    setShowBonusPopup(shouldAutoShowBonusPopup(project, currentUser));
  }, [project.id, currentUser.id]);

  useEffect(() => {
    if (activeTab === 'expenses') {
      void onRefreshProjectExpenses?.(project.id);
    }
  }, [activeTab, project.id]);

  useEffect(() => {
    if (!highlightedOverviewSection) return;
    const t = setTimeout(() => setHighlightedOverviewSection(null), 2800);
    return () => clearTimeout(t);
  }, [highlightedOverviewSection]);

  const focusOverviewSection = (section: 'team' | 'contractors') => {
    setHighlightedOverviewSection(section);
    requestAnimationFrame(() => {
      scrollToVisibleElement([
        section === 'team' ? 'overview-team-section' : 'overview-contractors-section',
      ]);
    });
  };

  const canSeeSensitive = canViewSensitiveFinancials(currentUser, project);
  const canManageTeam = canManageProjectTeam(currentUser, project);
  const canEditProjectInfo = canEditProjectInfoAndBudget(currentUser, project);
  const canDelete = canDeleteProject(currentUser, project);
  const canManageContractors = canManageProjectContractors(currentUser, project);
  const tabStatus = getProjectTabStatus(project);
  const effectiveContract = getEffectiveContractValue(project);
  const initialBudgetTotal = getInitialBudgetTotal(project);
  const overviewAlerts = evaluateOverviewTabAlerts(project);

  const directorUser = users.find((u) => u.id === project.directorId);
  const leadPmUser = users.find((u) => u.id === project.leadPmId);
  const teamUsers = users.filter((u) => project.teamMemberIds.includes(u.id));
  const pendingQuestMembers = project.questSlots.flatMap((slot) => {
    const isExpired = isQuestSlot24hExpired(slot);
    const invitedIds = (slot.invitedUserIds ?? []).filter(
      (uid) => !slot.claimedUserIds.includes(uid) && !project.teamMemberIds.includes(uid)
    );
    return invitedIds
      .map((uid) => {
        const user = users.find((u) => u.id === uid);
        return user ? { user, slotRole: slot.role, isExpired } : null;
      })
      .filter(
        (item): item is { user: UserAccount; slotRole: typeof slot.role; isExpired: boolean } =>
          item !== null
      );
  });

  const activePMs = users.filter((u) => u.role === 'PM' && u.status === 'ACTIVE');
  const activeSupervisors = users.filter(
    (u) => u.role === 'SITE_SUPERVISOR' && u.status === 'ACTIVE'
  );
  const currentSupervisor = teamUsers.find((u) => u.role === 'SITE_SUPERVISOR');

  return (
    <div className="space-y-6">
      {/* Top Project Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 mb-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Quay lại Danh sách dự án</span>
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono-tabular font-bold text-slate-800">{project.code}</span>
              <span>·</span>
              <span>{project.client}</span>
              <span>·</span>
              <span>{project.location}</span>
              {project.isAutoSmallProject && (
                <>
                  <span>·</span>
                  <span className="font-semibold text-amber-700">Dự án nhỏ (&lt; 1 tỷ)</span>
                </>
              )}
              {project.isDirectPM && (
                <>
                  <span>·</span>
                  <span className="font-semibold text-amber-700">
                    Giao thẳng PM (Không cần GĐDA)
                  </span>
                </>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{project.name}</h1>
          </div>

          <div className="text-right space-y-1.5">
            <div>
              <p className="text-xs text-slate-500">Giá trị hợp đồng hiện tại</p>
              <p className="text-xl font-bold text-slate-900 font-mono-tabular">
                {formatVND(effectiveContract)}
              </p>
              <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                Tiến độ HĐ: {formatDateVN(project.startDate)} – {formatDateVN(project.endDate)}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {(project.stage === 'IN_EXECUTION' || project.stage === 'COMPLETED') && (
                <button
                  type="button"
                  onClick={() => setShowBonusPopup(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-amber-700" />
                  <span>Dòng tiền thưởng dự kiến</span>
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa dự án</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Workspace Sub-Navigation Tabs */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
          {[
            { id: 'overview', label: 'Tổng quan & Đội ngũ' },
            { id: 'expenses', label: 'Chi phí & Thuế VAT/TNCN' },
            { id: 'materials', label: 'Vật tư & Trình duyệt Mẫu' },
            { id: 'schedule', label: 'Tiến độ thi công' },
            { id: 'handover', label: 'Nghiệm thu & Chia thưởng' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as DetailTab)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: OVERVIEW & TEAM */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {overviewAlerts.hasAnyAlert && (
            <div className="space-y-3">
              {overviewAlerts.overdueQuestSlots.length > 0 && (
                <div className="p-4 rounded-xl bg-red-50/85 border border-red-300 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-[240px]">
                    <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <div className="text-xs text-red-900">
                      <p className="font-bold text-sm">
                        Quá hạn 24h chưa nhận nhiệm vụ (
                        <span className="font-mono-tabular">
                          {overviewAlerts.overdueQuestSlots.length}
                        </span>{' '}
                        vị trí)
                      </p>
                      <p className="mt-0.5">
                        Các vị trí{' '}
                        <strong>
                          {overviewAlerts.overdueQuestSlots
                            .map((s) => `${getRoleLabel(s.role)} (thiếu ${s.missingCount})`)
                            .join(', ')}
                        </strong>{' '}
                        đã quá 24 giờ kể từ lúc phát nhiệm vụ. GĐDA / PM có thể chỉ định trực tiếp nhân sự thay thế.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => focusOverviewSection('team')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Đi tới xử lý</span>
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {overviewAlerts.payment70.isUrgentOpen && (
                <div className="p-4 rounded-xl bg-amber-50/85 border border-amber-300 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-[240px]">
                    <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950">
                      <p className="font-bold text-sm">
                        Hồ sơ thanh toán 70% đang chờ xử lý (
                        <span className="font-mono-tabular">
                          {formatVND(overviewAlerts.payment70.payment70ValueVnd)}
                        </span>
                        )
                      </p>
                      <p className="mt-0.5">
                        {overviewAlerts.payment70.triggerReasons.join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExpensesFocusTarget('payment70');
                      setActiveTab('expenses');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Đi tới xử lý</span>
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {overviewAlerts.contractorsAwaitingAccountant.length > 0 && (
                <div className="p-4 rounded-xl bg-amber-50/85 border border-amber-300 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-[240px]">
                    <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950">
                      <p className="font-bold text-sm">
                        Có{' '}
                        <span className="font-mono-tabular">
                          {overviewAlerts.contractorsAwaitingAccountant.length}
                        </span>{' '}
                        nhà thầu mới chờ Kế toán lập Hợp đồng &amp; Tạm ứng
                      </p>
                      <p className="mt-0.5">
                        {overviewAlerts.contractorsAwaitingAccountant
                          .map((c) => `${c.name} (${formatVND(c.quotedAmount)})`)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => focusOverviewSection('contractors')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Đi tới xử lý</span>
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left: Financial & Scope Overview */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Thông số hợp đồng &amp; Dự toán công trình
              </h3>
              {canEditProjectInfo && (
                <button
                  type="button"
                  onClick={() => setShowEditModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-amber-600" />
                  <span>Chỉnh sửa thông số &amp; Dự toán</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                <p className="text-slate-500">Giá trúng thầu theo HĐ (Đã gồm VAT)</p>
                <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                  {formatVND(project.contractValue)}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                <p className="text-slate-500">Giá thầu phụ dự kiến (Tổng chào thầu)</p>
                <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                  {formatVND(project.estimatedSubcontractorCost)}
                </p>
              </div>

              {project.budgetMode !== 'PROFIT_TARGET' && (
                <>
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                    <p className="text-slate-500">Dự toán vật tư</p>
                    <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                      {formatVND(project.estimatedMaterialCost)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                    <p className="text-slate-500">Chi phí quản lý dự án</p>
                    <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                      {formatVND(project.managementCost)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="flex items-center gap-1 text-slate-500">
                      <Lock className="w-3 h-3" />
                      <span>Chi phí ngoại giao (Bảo mật)</span>
                    </div>
                    <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                      {canSeeSensitive ? formatVND(project.diplomaticCost) : 'Chỉ Giám đốc & GĐDA'}
                    </p>
                  </div>
                </>
              )}

              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                <div className="flex items-center gap-1 text-slate-500">
                  <Lock className="w-3 h-3" />
                  <span>Tỷ lệ lợi nhuận dự kiến</span>
                </div>
                <p className="text-base font-bold text-amber-700 font-mono-tabular mt-1">
                  {canSeeSensitive ? `${project.expectedProfitMargin}%` : 'Chỉ Giám đốc & GĐDA'}
                </p>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                <p className="text-slate-500">Tỷ lệ quỹ thưởng team dự án</p>
                <p className="text-base font-bold text-slate-900 font-mono-tabular mt-1">
                  {project.bonusPoolRate}%
                </p>
              </div>

              <div className="sm:col-span-2 p-4 rounded-lg border border-amber-200 bg-amber-50/70 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-slate-800 font-bold">
                    {project.budgetMode === 'PROFIT_TARGET'
                      ? 'Tổng dự toán chi phí dự kiến phải chi (Mốc kiểm soát thu chi)'
                      : 'Tổng dự toán chi phí ban đầu'}
                  </p>
                  {project.budgetMode === 'PROFIT_TARGET' && canSeeSensitive && (
                    <p className="text-[11px] text-amber-800 font-mono-tabular mt-0.5">
                      = {formatVND(project.contractValue)} × (1 − {project.expectedProfitMargin}% / 100)
                    </p>
                  )}
                </div>
                <p className="text-lg font-bold text-slate-900 font-mono-tabular">
                  {formatVND(initialBudgetTotal)}
                </p>
              </div>
            </div>

            {project.directPMNote && (
              <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/50 text-xs text-amber-900">
                <strong>Ghi chú phân luồng Giao thẳng PM:</strong> {project.directPMNote}
              </div>
            )}
          </div>

          {/* Right: Team & Replacement */}
          <div
            id="overview-team-section"
            className={`bg-white border rounded-xl p-6 space-y-5 transition-all duration-300 ${
              highlightedOverviewSection === 'team'
                ? 'border-red-500 ring-2 ring-red-500'
                : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">Đội ngũ thực hiện</h3>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500">
                {teamUsers.length} nhân sự
              </span>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-slate-500">Giám đốc dự án (GĐDA)</p>
                {project.isDirectPM ? (
                  <p className="font-semibold text-amber-700 mt-0.5">
                    Không áp dụng (Giao thẳng PM)
                  </p>
                ) : directorUser ? (
                  <button
                    type="button"
                    onClick={() => onOpenStaffProfile(directorUser)}
                    className="font-bold text-slate-900 hover:text-amber-700 hover:underline mt-0.5 cursor-pointer"
                  >
                    {directorUser.name}
                  </button>
                ) : (
                  <p className="text-slate-400 mt-0.5">Chưa có GĐDA nhận</p>
                )}
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-slate-500">Quản lý dự án (PM chính)</p>
                {leadPmUser ? (
                  <button
                    type="button"
                    onClick={() => onOpenStaffProfile(leadPmUser)}
                    className="font-bold text-slate-900 hover:text-amber-700 hover:underline mt-0.5 cursor-pointer"
                  >
                    {leadPmUser.name}
                  </button>
                ) : (
                  <p className="text-slate-400 mt-0.5">Chưa phân công PM</p>
                )}
              </div>
            </div>

            {/* Replacement controls for GĐDA / Super Admin / Direct PM */}
            {canManageTeam && tabStatus !== 'COMPLETED' && (
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-amber-600" />
                  <span>Thay thế nhân sự điều hành</span>
                </p>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Thay đổi PM phụ trách
                  </label>
                  <select
                    aria-label="Thay đổi PM phụ trách"
                    value={project.leadPmId ?? ''}
                    onChange={(e) => {
                      if (e.target.value) onReplaceTeamRole(project.id, 'PM', e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Chọn PM --</option>
                    {activePMs.map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Thay đổi Giám sát công trình
                  </label>
                  <select
                    aria-label="Thay đổi Giám sát công trình"
                    value={currentSupervisor?.id ?? ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        onReplaceTeamRole(project.id, 'SITE_SUPERVISOR', e.target.value);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Chọn Giám sát --</option>
                    {activeSupervisors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-700 mb-2">
                Thành viên tham gia (bấm tên để xem hồ sơ)
              </p>
              {teamUsers.length === 0 && pendingQuestMembers.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  Chưa có nhân sự xác nhận tham gia dự án.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {teamUsers.map((member) => (
                    <div key={member.id} className="py-2 flex items-center justify-between text-xs gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenStaffProfile(member)}
                        className="font-semibold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
                      >
                        {member.name}
                      </button>
                      <span className="text-slate-500 text-right">{getRoleLabel(member.role)}</span>
                    </div>
                  ))}
                  {pendingQuestMembers.map(({ user, slotRole, isExpired }) => (
                    <div
                      key={`pending-${slotRole}-${user.id}`}
                      className={`py-2 flex items-center justify-between text-xs gap-2 ${
                        isExpired ? 'bg-red-50/70 px-2 rounded' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenStaffProfile(user)}
                        className="font-medium text-slate-700 hover:text-amber-700 hover:underline text-left cursor-pointer"
                      >
                        {user.name}
                      </button>
                      <span
                        className={`font-medium text-right whitespace-nowrap ${
                          isExpired ? 'text-red-700 font-semibold' : 'text-amber-700'
                        }`}
                      >
                        {getRoleLabel(slotRole)} · {isExpired ? 'Quá hạn 24h chưa nhận' : 'Chờ nhận (24h)'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          </div>

          <ProjectContractorsTable
            containerId="overview-contractors-section"
            highlighted={highlightedOverviewSection === 'contractors'}
            contractors={project.contractors ?? []}
            currentUser={currentUser}
            mode="live"
            canEdit={canManageContractors}
            onSaveContractorsLive={(next) => onUpdateContractors(project.id, next)}
            onSendToAccountant={(ids) => onSendContractorsToAccountant(project.id, ids)}
            onAccountantConfirm={(cid) => onAccountantConfirmContractor(project.id, cid)}
          />
        </div>
      )}

      {/* TAB 2: EXPENSES & TAX */}
      {activeTab === 'expenses' && (
        <ProjectExpensesTab
          project={project}
          currentUser={currentUser}
          focusTarget={expensesFocusTarget}
          onConsumeFocusTarget={() => setExpensesFocusTarget(null)}
          onAddExpense={onAddExpense}
          onApproveExpense={onApproveExpense}
          onRejectExpense={onRejectExpense}
          onUpdateTaxRates={onUpdateTaxRates}
          onAddVariation={onAddVariation}
          onAccountantConfirmPayment70={onAccountantConfirmPayment70}
          onDirectorClosePayment70={onDirectorClosePayment70}
          onUpdateContractors={onUpdateContractors}
          onSendContractorsToAccountant={onSendContractorsToAccountant}
          onAccountantConfirmContractor={onAccountantConfirmContractor}
        />
      )}

      {/* TAB 3: MATERIALS & SAMPLE APPROVAL */}
      {activeTab === 'materials' && (
        <ProjectMaterialsTab
          project={project}
          currentUser={currentUser}
          companyLogoUrl={companyLogoUrl}
          warehouseItems={warehouseItems}
          projectRequisitions={projectRequisitions}
          onAddMaterial={onAddMaterial}
          onUpdateMaterialStatus={onUpdateMaterialStatus}
          onAddSample={onAddSample}
          onUpdateSampleStatus={onUpdateSampleStatus}
          onCreateRequisition={onCreateRequisition}
          onApproveRequisition={onApproveRequisition}
          onRejectRequisition={onRejectRequisition}
        />
      )}

      {/* TAB 4: SCHEDULE */}
      {activeTab === 'schedule' && (
        <ProjectScheduleTab
          project={project}
          currentUser={currentUser}
          onReplaceScheduleTasks={onReplaceScheduleTasks}
          onUpdateTaskActualProgress={onUpdateTaskActualProgress}
          onUpdateTaskDates={onUpdateTaskDates}
          onAddDailyReport={onAddDailyReport}
        />
      )}

      {/* TAB 5: HANDOVER, ACCEPTANCE, WARRANTY & BONUS DISTRIBUTION */}
      {activeTab === 'handover' && (
        <ProjectHandoverTab
          project={project}
          currentUser={currentUser}
          users={users}
          acceptanceRecords={acceptanceRecords}
          canManageTeam={canManageTeam}
          tabStatus={tabStatus}
          onCompleteProjectHandover={onCompleteProjectHandover}
          onUpdateSettlementDates={onUpdateSettlementDates}
          onAddAcceptanceRecord={onAddAcceptanceRecord}
          onUpdateAcceptanceRecord={onUpdateAcceptanceRecord}
          onAddWarrantyIncident={onAddWarrantyIncident}
          onToggleWarrantyStatus={onToggleWarrantyStatus}
          onOpenBonusPopup={() => setShowBonusPopup(true)}
          onDirectAdjustPenalty={onDirectAdjustPenalty}
          onProposePenaltyAdjustment={onProposePenaltyAdjustment}
          onReviewPenaltyProposal={onReviewPenaltyProposal}
        />
      )}

      {showBonusPopup && (
        <BonusCashflowModal
          project={project}
          currentUser={currentUser}
          users={users}
          onClose={() => setShowBonusPopup(false)}
          onDirectAdjustPenalty={onDirectAdjustPenalty}
          onProposePenaltyAdjustment={onProposePenaltyAdjustment}
          onReviewPenaltyProposal={onReviewPenaltyProposal}
        />
      )}

      {showEditModal && canEditProjectInfo && (
        <ProjectEditModal
          project={project}
          currentUser={currentUser}
          onClose={() => setShowEditModal(false)}
          onSave={onUpdateProjectInfo}
        />
      )}

      {showDeleteModal && canDelete && (
        <ProjectDeleteConfirmModal
          project={project}
          onClose={() => setShowDeleteModal(false)}
          onConfirmDelete={onDeleteProject}
        />
      )}
    </div>
  );
};
