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
    <div className="space-y-5">
      {/* Compact HUD Executive Bar */}
      <div className="hud-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-indigo-600">
            {getRoleLabel(currentUser.role)} · {currentUser.name}
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            Tổng quan điều hành
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {currentUser.role === 'SUPER_ADMIN' && pendingUserApprovals > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('accounts')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-amber text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Clock className="w-4 h-4" />
              <span>{pendingUserApprovals} chờ duyệt</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('projects')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-primary text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Dự án ({visibleProjects.length})</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 Floating HUD KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="hud-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Đang thực hiện</span>
            <Building2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div>
            <p className="text-2xl font-extrabold text-slate-900 font-mono-tabular">
              {activeProjects.length} công trình
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {pendingProjects.length} chờ nhận · {completedProjects.length} hoàn thành
            </p>
          </div>
          <div className="hud-track h-1.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500"
              style={{
                width: `${
                  visibleProjects.length > 0
                    ? Math.max(10, Math.round((activeProjects.length / visibleProjects.length) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>

        <div className="hud-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Tổng HĐ đang thi công</span>
            <TrendingUp className="w-4 h-4 text-indigo-600" />
          </div>
          <div>
            <p className="text-xl font-extrabold text-slate-900 font-mono-tabular">
              {showFinancialAggregate ? formatVND(totalActiveContract) : '—'}
            </p>
            <p
              data-testid="dashboard-total-active-expenses"
              className="text-xs text-slate-500 font-mono-tabular mt-0.5"
            >
              {showFinancialAggregate
                ? `Thực chi: ${formatVND(totalActiveExpenses)}`
                : 'Theo phân quyền'}
            </p>
          </div>
          <div className="hud-track h-1.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400"
              style={{
                width: `${
                  showFinancialAggregate && totalActiveContract > 0
                    ? Math.min(100, Math.max(10, Math.round((totalActiveExpenses / totalActiveContract) * 100)))
                    : 20
                }%`,
              }}
            />
          </div>
        </div>

        {isSupervisor ? (
          <div className="hud-card-interactive p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Tạm ứng &amp; Đề xuất</span>
              <Clock className="w-4 h-4 text-amber-600" />
            </div>
            <div>
              <p className="text-2xl font-extrabold text-amber-700 font-mono-tabular">
                {myOpenAdvancesCount} tạm ứng
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {myPendingProposalsCount} đề xuất chờ Purchasing
              </p>
            </div>
            <div className="hud-track h-1.5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500"
                style={{
                  width: `${Math.min(100, Math.max(15, (myOpenAdvancesCount + myPendingProposalsCount) * 20))}%`,
                }}
              />
            </div>
          </div>
        ) : (
          <div className="hud-card-interactive p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Cảnh báo tạm ứng (67%–70%)</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <div>
              <p className="text-2xl font-extrabold text-amber-700 font-mono-tabular">
                {advanceAlertProjects.length} dự án
              </p>
              <p className="text-xs text-slate-500 mt-0.5">Cần lập tạm ứng lần 2</p>
            </div>
            <div className="hud-track h-1.5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500"
                style={{
                  width: `${advanceAlertProjects.length > 0 ? Math.min(100, Math.max(25, advanceAlertProjects.length * 25)) : 12}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="hud-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Vật tư cận/trễ hạn</span>
            <CheckCircle2 className="w-4 h-4 text-rose-600" />
          </div>
          <div>
            <p className="text-2xl font-extrabold text-rose-600 font-mono-tabular">
              {lateMaterialsCount} mã vật tư
            </p>
            <p className="text-xs text-slate-500 mt-0.5">Cảnh báo ≤ 3 ngày</p>
          </div>
          <div className="hud-track h-1.5">
            <div
              className={`h-full rounded-full ${
                lateMaterialsCount > 0
                  ? 'bg-gradient-to-r from-rose-500 to-orange-500'
                  : 'bg-gradient-to-r from-emerald-400 to-teal-500'
              }`}
              style={{
                width: `${lateMaterialsCount > 0 ? Math.min(100, Math.max(20, lateMaterialsCount * 15)) : 100}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Urgent Pending ĐNTT Payment Requests Alert for Accountant & Super Admin */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        pendingDnttItems.length > 0 && (
          <div
            data-testid="dashboard-pending-dntt-section"
            className="hud-card border-rose-200 p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              <h3 className="text-sm font-extrabold text-rose-950">
                Đề nghị thanh toán (ĐNTT) chờ xử lý ({pendingDnttItems.length})
              </h3>
            </div>
            <div className="space-y-2.5">
              {pendingDnttItems.map(({ project: proj, request: req }) => (
                <div
                  key={req.id}
                  className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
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
                      <strong>{req.installmentLabel}</strong> ({req.installmentPercent}%) —{' '}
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
                    className="px-3.5 py-2 rounded-xl hud-btn-rose text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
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
          <div className="hud-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-extrabold text-slate-900">
                Hồ sơ Thanh toán 70% ({openPayment70Projects.length})
              </h3>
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

      {/* Settlement Reminders for 2-Stage Contracts */}
      {(currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'ACCOUNTANT') &&
        twoStageSettlementProjects.length > 0 && (
          <div
            data-testid="dashboard-two-stage-settlement-section"
            className="hud-card border-indigo-200 p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-extrabold text-slate-900">
                Nhắc lập Hồ sơ Quyết toán ({twoStageSettlementProjects.length})
              </h3>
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
                      {reminder.reason} Còn thu CĐT:{' '}
                      <strong className="font-mono-tabular">
                        {formatVND(reminder.remainingAmount)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="px-3.5 py-2 rounded-xl hud-btn-primary text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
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
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Hết hạn Bảo hành &amp; Thu hồi Quỹ ({expiringWarrantyProjects.length})
              </h3>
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
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Chứng thư Bảo lãnh Bảo hành ({expiringBankGuaranteeProjects.length})
              </h3>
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
      <div className={`grid grid-cols-1 ${isSupervisor ? '' : 'lg:grid-cols-2'} gap-5`}>
        {!isSupervisor && (
          <div className="hud-card p-5">
            <h3 className="text-sm font-extrabold text-slate-900 mb-4">
              Giá trị Hợp đồng &amp; Chi phí thực tế (Triệu VNĐ)
            </h3>
            {chartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                Chưa có dữ liệu dự án.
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
                      contentStyle={{ fontSize: 12, borderRadius: 10, borderColor: '#E2E8F0' }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="contract" name="Giá trị HĐ" fill="#4F46E5" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expense" name="Chi phí sau thuế" fill="#F59E0B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        <div className="hud-card p-5">
          <h3 className="text-sm font-extrabold text-slate-900 mb-4">
            Đối soát Tiến độ Kế hoạch vs Thực tế (%)
          </h3>
          {chartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">
              Chưa có dữ liệu tiến độ.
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
                    contentStyle={{ fontSize: 12, borderRadius: 10, borderColor: '#E2E8F0' }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="plannedPct" name="% Kế hoạch" fill="#64748B" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="actualPct" name="% Thực tế" fill="#10B981" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Active Projects Quick Access */}
      <div className="hud-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-slate-900">
            Công trình đang thi công ({activeProjects.length})
          </h3>
          <button
            type="button"
            onClick={() => onNavigateTab('quest')}
            className="px-3 py-1.5 rounded-xl hud-btn-neutral text-xs font-bold text-amber-700 cursor-pointer"
          >
            Nhận nhiệm vụ ({pendingProjects.length})
          </button>
        </div>

        {activeProjects.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có dự án đang thi công.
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
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-bold text-slate-800">{p.code}</span>
                      <span>·</span>
                      <span>{p.client}</span>
                      {p.isDirectPM && (
                        <>
                          <span>·</span>
                          <span className="text-amber-700 font-bold">Giao thẳng PM</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-extrabold text-slate-900 mt-0.5">{p.name}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-xs">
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
                      <p className="text-slate-400">Tiến độ</p>
                      <p className="font-mono-tabular font-bold text-slate-900">
                        {sched.avgActualProgress}% / {sched.avgPlannedProgress}%
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Vật tư</p>
                      <p className={`font-mono-tabular font-bold ${lateMats > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                        {lateMats} mã
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenProject(p.id)}
                      className="px-3.5 py-2 rounded-xl hud-btn-neutral text-xs font-bold cursor-pointer"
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
