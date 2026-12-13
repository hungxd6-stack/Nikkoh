import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  TrendingUp,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatVND, getRoleLabel } from '../utils/formatters';
import {
  calculateProjectFinancials,
  evaluateBudgetAlerts,
  evaluateMaterialTiming,
  evaluatePayment70Milestone,
  evaluateScheduleVariance,
  evaluateTwoStageSettlementReminder,
} from '../utils/calculations';
import {
  canViewFinancialProjectTotals,
  canViewProject,
  canViewSensitiveFinancials,
  getProjectTabStatus,
  isSiteSupervisor,
} from '../utils/permissions';
import {
  shouldShowProjectInActiveTab,
  shouldShowProjectInQuestTab,
} from '../utils/questBoard';
import { evaluateProjectWarranty, ConfirmWarrantyRecoveryPayload } from '../utils/warranty';
import { calculateClientPaymentSchedule, formatIsoDateVn } from '../utils/clientPayments';
import { Payment70AlertCard } from './Payment70AlertCard';
import { WarrantyExpiryAlertBanner } from './WarrantyExpiryAlertBanner';

interface OverviewDashboardProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  onOpenProject: (projectId: string) => void;
  onOpenProjectExpenses?: (projectId: string) => void;
  onOpenProjectWarranty?: (projectId: string) => void;
  onOpenProjectPurchaseOrders?: (
    projectId: string,
    poId?: string,
    paymentRequestId?: string
  ) => void;
  onNavigateTab: (menu: 'projects' | 'accounts' | 'quest') => void;
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  currentUser,
  users,
  projects,
  onOpenProject,
  onOpenProjectExpenses,
  onOpenProjectWarranty,
  onOpenProjectPurchaseOrders,
  onNavigateTab,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
  onConfirmWarrantyRecovery,
}) => {
  const visibleProjects = projects.filter((p) => canViewProject(p, currentUser));
  const pendingProjects = projects.filter((p) =>
    shouldShowProjectInQuestTab(p, currentUser)
  );
  const activeProjects = projects.filter((p) =>
    shouldShowProjectInActiveTab(p, currentUser)
  );
  const completedProjects = visibleProjects.filter((p) => getProjectTabStatus(p) === 'COMPLETED');

  const totalActiveContract = activeProjects.reduce(
    (sum, p) => sum + calculateProjectFinancials(p).effectiveContractValue,
    0
  );
  const totalActiveExpenses = activeProjects.reduce(
    (sum, p) => sum + calculateProjectFinancials(p).totalActualSpent,
    0
  );
  const pendingUserApprovals = users.filter((u) => u.status === 'PENDING_APPROVAL').length;

  // Material & budget alerts across visible active projects
  const advanceAlertProjects = activeProjects.filter(
    (p) => evaluateBudgetAlerts(p).shouldTriggerAdvanceRequest
  );
  const lateMaterialsCount = activeProjects.reduce(
    (acc, p) => acc + p.materials.filter((m) => evaluateMaterialTiming(m).isLateOrAtRisk).length,
    0
  );
  const openPayment70Projects = visibleProjects.filter(
    (p) =>
      p.stage === 'IN_EXECUTION' &&
      !p.handoverAccepted &&
      evaluatePayment70Milestone(p).isUrgentOpen
  );
  const twoStageSettlementProjects = visibleProjects
    .map((p) => ({ project: p, reminder: evaluateTwoStageSettlementReminder(p) }))
    .filter((item) => item.reminder.shouldRemind);
  const expiringWarrantyProjects = visibleProjects.filter(
    (p) => evaluateProjectWarranty(p).shouldShowExpiryAlert
  );
  const expiringBankGuaranteeProjects = visibleProjects.filter(
    (p) => calculateClientPaymentSchedule(p).warrantyRow.shouldShowGuaranteeExpiryAlert
  );
  const pendingDnttItems = visibleProjects.flatMap((p) =>
    (p.paymentRequests ?? [])
      .filter(
        (pr) =>
          pr.status === 'APPROVED_WAITING_PAYMENT' || pr.status === 'COMPLETED'
      )
      .map((pr) => ({ project: p, request: pr }))
  );

  const chartData = visibleProjects
    .filter((p) => getProjectTabStatus(p) !== 'PENDING')
    .slice(0, 6)
    .map((p) => {
      const sched = evaluateScheduleVariance(p.scheduleTasks);
      const fin = calculateProjectFinancials(p);
      return {
        name: p.code,
        fullName: p.name,
        contract: Math.round(fin.effectiveContractValue / 1_000_000),
        expense: Math.round(fin.totalActualSpent / 1_000_000),
        plannedPct: sched.avgPlannedProgress,
        actualPct: sched.avgActualProgress,
      };
    });

  const isSupervisor = isSiteSupervisor(currentUser);
  const showFinancialAggregate =
    canViewFinancialProjectTotals(currentUser) &&
    (canViewSensitiveFinancials(currentUser) ||
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'QS');

  const myOpenAdvancesCount = activeProjects.reduce(
    (sum, p) =>
      sum +
      (p.siteAdvances ?? []).filter(
        (a) =>
          a.createdById === currentUser.id &&
          (a.status === 'DISBURSED_OPEN' || a.status === 'SETTLEMENT_SUBMITTED')
      ).length,
    0
  );
  const myPendingProposalsCount = activeProjects.reduce(
    (sum, p) =>
      sum +
      (p.fieldPoProposals ?? []).filter(
        (prop) => prop.createdById === currentUser.id && prop.status === 'PENDING_PURCHASING'
      ).length,
    0
  );

  return (
    <div className="space-y-6">
      {/* Executive Welcome */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-amber-700">
            {getRoleLabel(currentUser.role)} · Chế độ bảo mật Phương án A
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Tổng quan điều hành thi công Nikkoh
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Hiển thị {visibleProjects.length} dự án thuộc phạm vi quyền hạn của {currentUser.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {currentUser.role === 'SUPER_ADMIN' && pendingUserApprovals > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('accounts')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold hover:bg-amber-100 cursor-pointer"
            >
              <Clock className="w-4 h-4" />
              <span>{pendingUserApprovals} tài khoản chờ duyệt</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('projects')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          >
            <span>Danh sách dự án (3 Tab)</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Đang thực hiện</span>
            <Building2 className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-2">
            {activeProjects.length} công trình
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {pendingProjects.length} chờ nhận · {completedProjects.length} đã hoàn thành
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tổng giá trị HĐ đang thi công</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-2">
            {showFinancialAggregate ? formatVND(totalActiveContract) : 'Phạm vi quản lý'}
          </p>
          <p
            data-testid="dashboard-total-active-expenses"
            className="text-xs text-slate-500 mt-1"
          >
            {showFinancialAggregate
              ? `Thực chi (4 nhóm): ${formatVND(totalActiveExpenses)}`
              : 'Chi tiết tài chính hiển thị theo vai trò'}
          </p>
        </div>

        {isSupervisor ? (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Tạm ứng &amp; Đề xuất của tôi</span>
              <Clock className="w-4 h-4 text-amber-600" />
            </div>
            <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-2">
              {myOpenAdvancesCount} tạm ứng
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {myPendingProposalsCount} đề xuất Tổ thợ / VT chờ Purchasing
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Cảnh báo tạm ứng (67%–70%)</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-2">
              {advanceAlertProjects.length} dự án
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Cần lập hồ sơ đề nghị tạm ứng lần 2
            </p>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Vật tư cận/trễ hạn (≤ 3 ngày)</span>
            <CheckCircle2 className="w-4 h-4 text-red-600" />
          </div>
          <p className="text-2xl font-bold text-red-600 font-mono-tabular mt-2">
            {lateMaterialsCount} mã vật tư
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Theo dõi ngày đặt hàng + thời gian SX
          </p>
        </div>
      </div>

      {/* Urgent Pending ĐNTT Payment Requests Alert for Accountant & Super Admin */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        pendingDnttItems.length > 0 && (
          <div
            data-testid="dashboard-pending-dntt-section"
            className="bg-white border border-rose-300 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-bold text-rose-950">
                  Có Đề nghị thanh toán (ĐNTT) mới cần Kế toán xử lý &amp; xác nhận ({pendingDnttItems.length})
                </h3>
              </div>
              <span className="text-xs text-rose-700 font-medium">
                Bấm mở ĐNTT để rà soát, điều chỉnh số tiền thực chi theo dòng tiền (nếu cần) &amp; xác nhận thanh toán
              </span>
            </div>
            <div className="space-y-2.5">
              {pendingDnttItems.map(({ project: proj, request: req }) => (
                <div
                  key={req.id}
                  className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-bold text-slate-900">
                        {proj.code}
                      </span>
                      <span>·</span>
                      <span className="font-semibold text-slate-900">{req.partnerName}</span>
                      <span>·</span>
                      <span className="font-mono-tabular text-slate-600">
                        PO: {req.poNumberDisplay}
                      </span>
                      {req.postCompletionEditedFields.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-bold">
                          Đã sửa sau Hoàn thành ({req.postCompletionEditedFields.length})
                        </span>
                      )}
                    </div>
                    <p className="text-rose-950">
                      <strong>{req.installmentLabel}</strong> ({req.installmentPercent}%) — Số tiền đề nghị:{' '}
                      <strong className="font-mono-tabular text-rose-800">
                        {formatVND(req.actualPaymentAmount || req.requestedAmount)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenProjectPurchaseOrders
                        ? onOpenProjectPurchaseOrders(proj.id, req.poId, req.id)
                        : onOpenProject(proj.id)
                    }
                    className="px-3.5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Mở ĐNTT &amp; Xác nhận chi
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Urgent 70% Payment Alerts for Accountant & Super Admin */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        openPayment70Projects.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Nhắc việc &amp; Tác vụ Hồ sơ Thanh toán 70% ({openPayment70Projects.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                {currentUser.role === 'ACCOUNTANT'
                  ? 'Kế toán lập hồ sơ và bấm xác nhận hoàn thành để trình Giám đốc đóng cảnh báo'
                  : 'Giám đốc xác nhận đóng cảnh báo sau khi Kế toán hoàn tất hồ sơ 70%'}
              </span>
            </div>
            <div className="space-y-3">
              {openPayment70Projects.map((p) => (
                <Payment70AlertCard
                  key={p.id}
                  project={p}
                  currentUser={currentUser}
                  compactProjectHeader={true}
                  showClosedHistory={false}
                  onOpenProject={onOpenProject}
                  onAccountantConfirmPayment70={onAccountantConfirmPayment70}
                  onDirectorClosePayment70={onDirectorClosePayment70}
                />
              ))}
            </div>
          </div>
        )}

      {/* Settlement Reminders for 2-Stage Contracts (no intermediate stage 2) at 100% / Handover */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        twoStageSettlementProjects.length > 0 && (
          <div
            data-testid="dashboard-two-stage-settlement-section"
            className="bg-white border border-indigo-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Nhắc lập Hồ sơ Quyết toán (Hợp đồng 2 đợt) ({twoStageSettlementProjects.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Dự án không có đợt thanh toán trung gian lần 2 — nhắc quyết toán khi đạt 100% tiến độ hoặc đã nghiệm thu
              </span>
            </div>
            <div className="space-y-2.5">
              {twoStageSettlementProjects.map(({ project: p, reminder }) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-indigo-950">
                      {p.code} · {p.name}
                    </p>
                    <p className="text-indigo-900">
                      {reminder.reason} Còn lại cần thu CĐT:{' '}
                      <strong className="font-mono-tabular">
                        {formatVND(reminder.remainingAmount)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="px-3.5 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Mở dự án &amp; Quyết toán
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Urgent Warranty Expiry <= 15 Days Alerts for Accountant & Super Admin */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        expiringWarrantyProjects.length > 0 && (
          <div
            data-testid="dashboard-warranty-expiry-section"
            className="bg-white border border-rose-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Cảnh báo Hết hạn Bảo hành &amp; Thu hồi Tiền Bảo hành ({expiringWarrantyProjects.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Tự động nhắc trước 15 ngày hết hạn để Kế toán lập hồ sơ nghiệm thu &amp; thu hồi quỹ bảo hành
              </span>
            </div>
            <div className="space-y-3">
              {expiringWarrantyProjects.map((p) => (
                <WarrantyExpiryAlertBanner
                  key={p.id}
                  project={p}
                  currentUser={currentUser}
                  compactProjectHeader={true}
                  onOpenWarrantyTab={(pid) =>
                    onOpenProjectWarranty ? onOpenProjectWarranty(pid) : onOpenProject(pid)
                  }
                  onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
                />
              ))}
            </div>
          </div>
        )}

      {/* Bank Guarantee Expiring / Expired Alerts for Accountant & Super Admin */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        expiringBankGuaranteeProjects.length > 0 && (
          <div
            data-testid="dashboard-bank-guarantee-expiry-section"
            className="bg-white border border-amber-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Cảnh báo Chứng thư Bảo lãnh Bảo hành Ngân hàng ({expiringBankGuaranteeProjects.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Theo dõi thời hạn giải tỏa chứng thư bảo lãnh bảo hành với ngân hàng
              </span>
            </div>
            <div className="space-y-2.5">
              {expiringBankGuaranteeProjects.map((p) => {
                const sched = calculateClientPaymentSchedule(p);
                const isExpired = sched.warrantyRow.guaranteeStatus === 'EXPIRED';
                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
                      isExpired
                        ? 'border-rose-200 bg-rose-50/70 text-rose-950'
                        : 'border-amber-200 bg-amber-50/70 text-amber-950'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular font-bold text-slate-900">{p.code}</span>
                        <span>·</span>
                        <span className="font-semibold">
                          {isExpired
                            ? 'Đã hết hạn Bảo lãnh'
                            : `Còn ${Math.max(0, sched.warrantyRow.guaranteeDaysRemaining ?? 0)} ngày`}
                        </span>
                        <span>·</span>
                        <span className="font-mono-tabular">
                          Hết hạn: {formatIsoDateVn(sched.warrantyRow.guaranteeEndDate)}
                        </span>
                      </div>
                      <p className="leading-relaxed">{sched.warrantyRow.guaranteeAlertMessage}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenProjectExpenses ? onOpenProjectExpenses(p.id) : onOpenProject(p.id)
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Mở theo dõi CĐT
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      {/* Charts Row */}
      <div className={`grid grid-cols-1 ${isSupervisor ? '' : 'lg:grid-cols-2'} gap-6`}>
        {!isSupervisor && (
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="mb-4">
              <h3 className="text-sm font-bold text-slate-900">
                Giá trị Hợp đồng &amp; Chi phí thực tế (Triệu VNĐ)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                So sánh theo các dự án đang thi công và đã hoàn thành thuộc quyền xem
              </p>
            </div>
            {chartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                Chưa có dữ liệu dự án để hiển thị biểu đồ.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      formatter={(val: unknown) => `${new Intl.NumberFormat('vi-VN').format(Number(val))} Tr ₫`}
                      contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E2E8F0' }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="contract" name="Giá trị HĐ" fill="#0F172A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expense" name="Chi phí sau thuế" fill="#D97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">
              Đối soát Tiến độ Kế hoạch vs Thực tế (%)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tự động tổng hợp từ bảng đầu việc Gantt / MS Project
            </p>
          </div>
          {chartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">
              Chưa có dữ liệu tiến độ để đối soát.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    formatter={(val: unknown) => `${val}%`}
                    contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E2E8F0' }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="plannedPct" name="% Kế hoạch" fill="#64748B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="actualPct" name="% Thực tế" fill="#16A34A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Active Projects Quick Access */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Công trình đang thi công cần theo dõi ({activeProjects.length})
          </h3>
          <button
            type="button"
            onClick={() => onNavigateTab('quest')}
            className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
          >
            Xem Bảng nhận nhiệm vụ ({pendingProjects.length})
          </button>
        </div>

        {activeProjects.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Không có dự án đang thi công nào thuộc danh sách phụ trách của tài khoản này.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activeProjects.map((p) => {
              const budget = evaluateBudgetAlerts(p);
              const fin = calculateProjectFinancials(p);
              const sched = evaluateScheduleVariance(p.scheduleTasks);
              const lateMats = p.materials.filter((m) => evaluateMaterialTiming(m).isLateOrAtRisk).length;
              return (
                <div
                  key={p.id}
                  data-testid={`dashboard-project-row-${p.id}`}
                  className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-semibold text-slate-700">{p.code}</span>
                      <span>·</span>
                      <span>{p.client}</span>
                      {p.isDirectPM && (
                        <>
                          <span>·</span>
                          <span className="text-amber-700 font-semibold">Giao thẳng PM</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">{p.name}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 text-xs">
                    {!isSupervisor && (
                      <div>
                        <p className="text-slate-400">Thực chi (4 nhóm)</p>
                        <p
                          data-testid={`dashboard-project-spent-${p.id}`}
                          className={`font-mono-tabular font-bold ${
                            budget.shouldTriggerAdvanceRequest ? 'text-amber-700' : 'text-slate-900'
                          }`}
                        >
                          {formatVND(fin.totalActualSpent)} ({budget.utilizationPercent}%)
                        </p>
                      </div>
                    )}
                    <div>
                      <p className="text-slate-400">Tiến độ thực tế</p>
                      <p className="font-mono-tabular font-bold text-slate-900">
                        {sched.avgActualProgress}% / {sched.avgPlannedProgress}%
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Vật tư cảnh báo</p>
                      <p className={`font-mono-tabular font-bold ${lateMats > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                        {lateMats} mã
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenProject(p.id)}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-900 hover:text-white hover:border-slate-900 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                    >
                      Mở chi tiết
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
