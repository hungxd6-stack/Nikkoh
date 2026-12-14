import React, { useMemo, useState } from 'react';
import { Award, CheckCircle2, Clock, Lock, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { Project, ProjectRevenueBonusConfig, UserAccount } from '../types/nikkoh';
import {
  ConfirmBonusPayoutPayload,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from '../utils/bonusSettlement';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
  getPersonalBonusForUser,
} from '../utils/calculations';
import { formatVND } from '../utils/formatters';
import { getVerifiedProjectMemberIds } from '../utils/projectTeamSanitizer';
import { PROJECT_BONUS_LOCKED_NOTICE } from '../utils/projectClosureAudit';
import { BonusPoolTransparencyCard } from './BonusPoolTransparencyCard';
import { BonusSettlementPayoutCard } from './BonusSettlementPayoutCard';
import {
  DirectorBonusConfigPanel,
  ProjectBonusConfigPatch,
} from './DirectorBonusConfigPanel';
import { ProjectProfitBreakdownCard } from './ProjectProfitBreakdownCard';
import { RevenueBonusOverridePanel } from './RevenueBonusOverridePanel';
import { InfoTooltip } from './RowActionMenu';

interface BonusFundsViewProps {
  projects: Project[];
  users: UserAccount[];
  currentUser: UserAccount;
  companyLogoUrl?: string;
  onOpenProject: (projectId: string) => void;
  onConfirmBonusPaid: (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRecalculateBonusSettlement: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberBank: (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberTncn: (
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
  onSyncAllBonusSettlements?: () =>
    | Promise<{ ok: boolean; syncedCount?: number; error?: string }>
    | { ok: boolean; syncedCount?: number; error?: string };
}

type AdminFilterTab = 'PENDING_PAYOUT' | 'PAID' | 'IN_PROGRESS';

export const BonusFundsView: React.FC<BonusFundsViewProps> = ({
  projects,
  users,
  currentUser,
  companyLogoUrl,
  onOpenProject,
  onConfirmBonusPaid,
  onRecalculateBonusSettlement,
  onUpdateBonusMemberBank,
  onUpdateBonusMemberTncn,
  onUpdateRevenueBonusConfig,
  onUpdateProjectTaxConfig,
  onUpdateProjectBonusConfig,
  onSyncAllBonusSettlements,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const isAccountant = currentUser.role === 'ACCOUNTANT';

  const [filterTab, setFilterTab] = useState<AdminFilterTab>('PENDING_PAYOUT');
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const handleSyncAll = async () => {
    if (!onSyncAllBonusSettlements || syncingAll) return;
    setSyncingAll(true);
    setSyncFeedback(null);
    try {
      const res = await onSyncAllBonusSettlements();
      if (res.ok) {
        const count = res.syncedCount ?? settledProjects.length;
        setSyncFeedback({
          type: 'ok',
          text:
            count > 0
              ? `Đã đồng bộ & cập nhật quyết toán theo Lợi nhuận Ròng Sau Thuế (Chưa VAT · TNDN) cho ${count} dự án đã hoàn thành lên Supabase (bảo toàn 100% % Thuế TNCN & lịch sử đã chi).`
              : 'Không có dự án đã hoàn thành nào cần đồng bộ quyết toán.',
        });
      } else {
        setSyncFeedback({
          type: 'err',
          text: res.error || 'Không thể đồng bộ dữ liệu quyết toán lên Supabase.',
        });
      }
    } catch {
      setSyncFeedback({
        type: 'err',
        text: 'Có lỗi xảy ra khi đồng bộ quyết toán lên Supabase.',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const settledProjects = useMemo(
    () => projects.filter((p) => isProjectBonusSettled(p)),
    [projects]
  );
  const runningProjects = useMemo(
    () => projects.filter((p) => !isProjectBonusSettled(p)),
    [projects]
  );

  const settledWithSheets = useMemo(
    () =>
      settledProjects.map((project) => ({
        project,
        settlement: resolveBonusSettlementForDisplay(project, users),
      })),
    [settledProjects, users]
  );

  const pendingPayoutItems = useMemo(
    () => settledWithSheets.filter((item) => item.settlement.status !== 'PAID'),
    [settledWithSheets]
  );
  const paidItems = useMemo(
    () => settledWithSheets.filter((item) => item.settlement.status === 'PAID'),
    [settledWithSheets]
  );

  // =========================================================================
  // 1. VAI TRÒ KHÁC (GĐDA, PM, Giám sát, Purchasing, QS):
  //    Tuyệt đối KHÔNG xem được bảng thưởng cả nhóm hay tỷ lệ % của người khác.
  //    Chỉ hiển thị phần thưởng dự kiến / thực nhận của RIÊNG cá nhân mình.
  // =========================================================================
  if (!isSuperAdmin && !isAccountant) {
    const myProjects = projects.filter((p) => {
      const verifiedIds = getVerifiedProjectMemberIds(p, users);
      const isDepartedMember = (p.memberHandovers ?? []).some(
        (h) => h.outgoingUserId === currentUser.id
      );
      return verifiedIds.has(currentUser.id) || isDepartedMember;
    });

    const personalRows = myProjects.map((project) => {
      const settled = isProjectBonusSettled(project);
      const summary = calculateBonusDistribution(project, users);
      const personal = getPersonalBonusForUser(summary, project, currentUser);
      const isPaid = project.bonusSettlement?.status === 'PAID';
      return { project, settled, personal, isPaid };
    });

    const settledPersonalRows = personalRows.filter((r) => r.settled);
    const totalMyEstimated = settledPersonalRows.reduce(
      (s, r) => s + Math.max(0, r.personal.netBonus),
      0
    );

    return (
      <div className="space-y-5" data-testid="bonus-funds-personal-view">
        <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-600" />
            <h1 className="text-lg font-bold text-slate-900">
              Quỹ thưởng cá nhân — {currentUser.name}
            </h1>
            <InfoTooltip content="Chỉ hiển thị tiền thưởng của các dự án đã hoàn thành quyết toán & đóng dự án. Tỷ lệ và tiền thưởng của các thành viên khác luôn được bảo mật." />
          </div>
          <div className="px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-right font-mono-tabular">
            <p className="font-sans text-[11px] text-amber-800">
              Tổng thưởng Net đã công bố ({settledPersonalRows.length} DA đã đóng)
            </p>
            <p className="text-base font-extrabold text-amber-900">
              {formatVND(totalMyEstimated)}
            </p>
          </div>
        </div>

        {personalRows.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
            Bạn chưa được phân bổ tỷ lệ thưởng trên dự án nào.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {personalRows.map(({ project, settled, personal, isPaid }) => (
                <div
                  key={project.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id)}
                        className="font-bold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
                      >
                        {project.code} — {project.name}
                      </button>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Vai trò: {personal.roleLabel}
                        {settled && (
                          <>
                            {' · '}Tỷ lệ của bạn:{' '}
                            <strong className="font-mono-tabular text-slate-800">
                              {personal.sharePercentOfPool}%
                            </strong>
                          </>
                        )}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        isPaid
                          ? 'bg-emerald-100 text-emerald-800'
                          : settled
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {isPaid
                        ? 'Đã chi thưởng'
                        : settled
                        ? 'Chờ giải ngân'
                        : 'Đang thi công'}
                    </span>
                  </div>

                  {!settled ? (
                    <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 flex items-center gap-2 text-[11px] font-semibold text-amber-950">
                      <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>{PROJECT_BONUS_LOCKED_NOTICE}</span>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 font-mono-tabular">
                        <div>
                          <p className="font-sans text-[10px] text-slate-500">Thưởng gốc</p>
                          <p className="font-semibold text-slate-800">
                            {formatVND(personal.baseBonus + personal.excessBonus)}
                          </p>
                        </div>
                        <div>
                          <p className="font-sans text-[10px] text-slate-500">Phạt + TNCN</p>
                          <p className="font-semibold text-slate-600">
                            -
                            {formatVND(
                              personal.schedulePenalty +
                                personal.budgetPenalty +
                                personal.settlementPenalty +
                                personal.tncnAmount
                            )}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-sans text-[10px] text-amber-800">
                            Thực nhận Net
                          </p>
                          <p className="font-extrabold text-amber-900 text-sm">
                            {formatVND(personal.netBonus)}
                          </p>
                        </div>
                      </div>
                      <BonusPoolTransparencyCard
                        project={project}
                        users={users}
                        compact
                        testId={`bonus-funds-personal-transparency-${project.id}`}
                      />
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 2. GIÁM ĐỐC (SUPER_ADMIN) & KẾ TOÁN (ACCOUNTANT)
  //    - Kế toán CHỈ nhìn thấy các dự án ĐÃ HOÀN THÀNH & BÀN GIAO / CHỐT QUYẾT TOÁN.
  //    - Giám đốc nhìn thấy cả dự án đang thi công + chờ chi + đã chi.
  // =========================================================================
  const totalPendingNet = pendingPayoutItems.reduce(
    (s, i) => s + i.settlement.totalNetPayable,
    0
  );
  const totalPaidNet = paidItems.reduce((s, i) => s + i.settlement.totalNetPayable, 0);

  const visibleTab: AdminFilterTab =
    !isSuperAdmin && filterTab === 'IN_PROGRESS' ? 'PENDING_PAYOUT' : filterTab;

  return (
    <div className="space-y-5" data-testid="bonus-funds-view">
      {/* Header + KPI strip */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-600" />
            <h1 className="text-lg font-bold text-slate-900">
              Quỹ thưởng &amp; Quyết toán Dự án
            </h1>
            <InfoTooltip
              content={
                isSuperAdmin
                  ? 'Theo dõi bảng chia thưởng dự án đang thi công và duyệt/giải ngân dự án đã hoàn thành theo Lợi nhuận Ròng Sau Thuế.'
                  : 'Tự động tiếp nhận Bảng Quyết Toán Chi Thưởng khi dự án bấm Hoàn thành & Bàn giao.'
              }
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(isSuperAdmin || isAccountant) && onSyncAllBonusSettlements && (
              <button
                type="button"
                data-testid="btn-sync-all-bonus-supabase"
                disabled={syncingAll}
                onClick={() => void handleSyncAll()}
                title="Tính lại và đồng bộ số liệu quyết toán (Lợi nhuận Ròng Sau Thuế chưa VAT · TNDN) lên Supabase"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingAll ? 'animate-spin' : ''}`} />
                <span>
                  {syncingAll ? 'Đang đồng bộ...' : 'Đồng bộ quyết toán'}
                </span>
              </button>
            )}
            {isAccountant && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>Ẩn {runningProjects.length} DA đang thi công</span>
              </div>
            )}
          </div>
        </div>

        {syncFeedback && (
          <div
            data-testid="sync-all-bonus-feedback"
            className={`rounded-lg border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              syncFeedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{syncFeedback.text}</span>
            <button
              type="button"
              onClick={() => setSyncFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              aria-label="Đóng thông báo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono-tabular">
          <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/70">
            <p className="font-sans text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>Chờ Kế toán giải ngân ({pendingPayoutItems.length} DA)</span>
            </p>
            <p className="text-lg font-extrabold text-amber-900 mt-1">
              {formatVND(totalPendingNet)}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70">
            <p className="font-sans text-[11px] font-semibold text-emerald-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Đã chi thưởng ({paidItems.length} DA)</span>
            </p>
            <p className="text-lg font-extrabold text-emerald-800 mt-1">
              {formatVND(totalPaidNet)}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <p className="font-sans text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Dự án chưa đóng ({runningProjects.length} DA)</span>
            </p>
            <p className="text-xs font-bold text-slate-700 mt-1.5 font-sans">
              {isSuperAdmin
                ? 'Đã mở khóa xem trước & điều chỉnh Quỹ thưởng riêng cho Giám đốc'
                : PROJECT_BONUS_LOCKED_NOTICE}
            </p>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
          <button
            type="button"
            data-testid="bonus-tab-pending"
            onClick={() => setFilterTab('PENDING_PAYOUT')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
              visibleTab === 'PENDING_PAYOUT'
                ? 'bg-amber-600 text-white border-amber-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span>Chờ chi thưởng</span>
            <span className="font-mono-tabular px-1.5 py-0.2 rounded bg-black/15 text-[10px]">
              {pendingPayoutItems.length}
            </span>
          </button>

          <button
            type="button"
            data-testid="bonus-tab-paid"
            onClick={() => setFilterTab('PAID')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
              visibleTab === 'PAID'
                ? 'bg-emerald-600 text-white border-emerald-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span>Đã chi thưởng</span>
            <span className="font-mono-tabular px-1.5 py-0.2 rounded bg-black/15 text-[10px]">
              {paidItems.length}
            </span>
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              data-testid="bonus-tab-in-progress"
              onClick={() => setFilterTab('IN_PROGRESS')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
                visibleTab === 'IN_PROGRESS'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>Đang thi công (Riêng Giám đốc)</span>
              <span className="font-mono-tabular px-1.5 py-0.2 rounded bg-black/15 text-[10px]">
                {runningProjects.length}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {visibleTab === 'PENDING_PAYOUT' && (
        <div className="space-y-4">
          {pendingPayoutItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500 space-y-1.5">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="font-semibold text-slate-700">
                Hiện không có dự án nào đang chờ chi thưởng.
              </p>
              <p>
                Khi một dự án được bấm <strong>Hoàn thành &amp; Bàn giao</strong> hoặc chốt ngày quyết toán, Bảng Quyết Toán Chi Thưởng sẽ tự động xuất hiện tại đây.
              </p>
            </div>
          ) : (
            pendingPayoutItems.map(({ project, settlement }) => (
              <div key={project.id} className="space-y-3">
                <BonusPoolTransparencyCard
                  project={project}
                  users={users}
                  compact
                  testId={`bonus-funds-pending-transparency-${project.id}`}
                />
                {isSuperAdmin && settlement.status !== 'PAID' && (
                  <DirectorBonusConfigPanel
                    project={project}
                    currentUser={currentUser}
                    summary={calculateBonusDistribution(project, users)}
                    compact
                    onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
                  />
                )}
                <BonusSettlementPayoutCard
                  project={project}
                  settlement={settlement}
                  currentUser={currentUser}
                  companyLogoUrl={companyLogoUrl}
                  onOpenProject={onOpenProject}
                  onConfirmPaid={onConfirmBonusPaid}
                  onRecalculateSettlement={onRecalculateBonusSettlement}
                  onUpdateMemberBank={onUpdateBonusMemberBank}
                  onUpdateMemberTncn={onUpdateBonusMemberTncn}
                  onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                  onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                />
              </div>
            ))
          )}
        </div>
      )}

      {visibleTab === 'PAID' && (
        <div className="space-y-4">
          {paidItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              Chưa có dự án nào được xác nhận đã chi thưởng.
            </div>
          ) : (
            paidItems.map(({ project, settlement }) => (
              <div key={project.id} className="space-y-3">
                <BonusPoolTransparencyCard
                  project={project}
                  users={users}
                  compact
                  testId={`bonus-funds-paid-transparency-${project.id}`}
                />
                <BonusSettlementPayoutCard
                  project={project}
                  settlement={settlement}
                  currentUser={currentUser}
                  companyLogoUrl={companyLogoUrl}
                  onOpenProject={onOpenProject}
                  onRecalculateSettlement={onRecalculateBonusSettlement}
                  onUpdateMemberBank={onUpdateBonusMemberBank}
                  onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                />
              </div>
            ))
          )}
        </div>
      )}

      {visibleTab === 'IN_PROGRESS' && isSuperAdmin && (
        <div className="space-y-5">
          {runningProjects.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              Không có dự án đang thi công.
            </div>
          ) : (
            runningProjects.map((project) => {
              const financials = calculateProjectFinancials(project);
              const summary = calculateBonusDistribution(project, users);
              return (
                <div
                  key={project.id}
                  data-testid={`bonus-funds-in-progress-${project.id}`}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs shadow-xs"
                >
                  <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id)}
                        className="font-bold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer text-sm"
                      >
                        {project.code} — {project.name}
                      </button>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Chế độ Giám đốc · Xem trước &amp; điều chỉnh Quỹ thưởng tạm tính (Nhân viên &amp; Kế toán đang khóa đến khi đóng dự án)
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                      <span
                        className={`px-2.5 py-1 rounded-lg border font-bold ${
                          financials.netProfitAfterTax >= 0
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-rose-50 border-rose-200 text-rose-700'
                        }`}
                      >
                        LN Ròng Sau Thuế: {formatVND(financials.netProfitAfterTax)} ({financials.netProfitMargin}%)
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                        Quỹ thưởng tạm tính: {formatVND(summary.bonusPoolAmount)}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 space-y-4">
                    <ProjectProfitBreakdownCard
                      project={project}
                      financials={financials}
                      currentUser={currentUser}
                      compact
                      testIdPrefix={`in-progress-breakdown-${project.id}`}
                      onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
                    />

                    <DirectorBonusConfigPanel
                      project={project}
                      currentUser={currentUser}
                      summary={summary}
                      compact
                      onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
                    />

                    {onUpdateRevenueBonusConfig && (
                      <RevenueBonusOverridePanel
                        project={project}
                        currentUser={currentUser}
                        effectiveContractValue={financials.effectiveContractValue}
                        rawNetProfit={financials.rawNetProfit}
                        compact
                        onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
                      />
                    )}

                    <BonusPoolTransparencyCard
                      project={project}
                      users={users}
                      compact
                      allowPreview
                      testId={`in-progress-transparency-${project.id}`}
                    />

                    <div className="border border-slate-200 rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 font-semibold">
                            <th className="py-2 px-4">Nhân sự</th>
                            <th className="py-2 px-4">Vai trò</th>
                            <th className="py-2 px-4 text-right">Tỷ lệ (%)</th>
                            <th className="py-2 px-4 text-right">Thưởng gốc</th>
                            <th className="py-2 px-4 text-right">Khấu trừ phạt</th>
                            <th className="py-2 px-4 text-right">Dự kiến Net (VNĐ)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {summary.rows.map((r) => {
                            const pen = r.schedulePenalty + r.budgetPenalty + r.settlementPenalty;
                            return (
                              <tr key={r.slotKey} className="hover:bg-slate-50/70">
                                <td className="py-2 px-4 font-semibold text-slate-900">
                                  {r.userName}
                                </td>
                                <td className="py-2 px-4 text-slate-600">{r.roleLabel}</td>
                                <td className="py-2 px-4 text-right font-mono-tabular font-semibold">
                                  {r.isDeparted
                                    ? r.departedDecision === 'KEEP_BY_PROGRESS'
                                      ? `Chốt ${r.departedProgressPercent ?? 0}%`
                                      : '0%'
                                    : `${r.sharePercentOfPool}%`}
                                </td>
                                <td className="py-2 px-4 text-right font-mono-tabular text-slate-800">
                                  {formatVND(r.grossBonus)}
                                </td>
                                <td className="py-2 px-4 text-right font-mono-tabular text-rose-700">
                                  {pen > 0 ? `-${formatVND(pen)}` : '0 ₫'}
                                </td>
                                <td className="py-2 px-4 text-right font-mono-tabular font-bold text-amber-800">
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
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
