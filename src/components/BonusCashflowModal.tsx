import React, { useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND, getRoleLabel } from '../utils/formatters';
import {
  calculateBonusDistribution,
  getPersonalBonusForUser,
} from '../utils/calculations';
import { isProjectBonusSettled } from '../utils/bonusSettlement';
import {
  DirectorBonusConfigPanel,
  ProjectBonusConfigPatch,
} from './DirectorBonusConfigPanel';
import { PenaltyAdjustmentPanel } from './PenaltyAdjustmentPanel';

interface BonusCashflowModalProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  onClose: () => void;
  canEditBonusShares?: boolean;
  onOpenBonusShareEditor?: () => void;
  onUpdateProjectBonusConfig?: (
    projectId: string,
    patch: ProjectBonusConfigPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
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
}

export const BonusCashflowModal: React.FC<BonusCashflowModalProps> = ({
  project,
  currentUser,
  users,
  onClose,
  canEditBonusShares = false,
  onOpenBonusShareEditor,
  onUpdateProjectBonusConfig,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
}) => {
  const [showFormula, setShowFormula] = useState(false);

  const summary = calculateBonusDistribution(project, users);
  const personal = getPersonalBonusForUser(summary, project, currentUser);
  const profitBeforeBonusMargin =
    summary.netRevenue > 0
      ? Math.round((summary.profitBeforeBonus / summary.netRevenue) * 1000) / 10
      : 0;
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const isBonusUnlocked = isProjectBonusSettled(project);
  const roleDisplay = getRoleLabel(currentUser.role);

  if (!isBonusUnlocked && !isSuperAdmin) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-2xl"
        >
          <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold">
                🔒 Quỹ thưởng đang khóa — Chỉ công bố sau khi hoàn tất quyết toán &amp; đóng dự án
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng thông báo"
              className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-6 text-xs text-slate-700 leading-relaxed space-y-2.5">
            <p className="font-semibold text-slate-900">
              Dự án {project.code} — {project.name} chưa được Giám đốc đóng &amp; chốt quyết toán.
            </p>
            <p>
              Toàn bộ giá trị tiền thưởng tạm tính được ẩn cho đến khi hoàn tất 100% thanh quyết toán PO, hoàn ứng công trường, hợp đồng CĐT và Giám đốc bấm{' '}
              <strong>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</strong>.
            </p>
            {isSuperAdmin && (
              <p className="text-amber-800 font-medium">
                Giám đốc có thể thiết lập trước tỷ lệ % phân bổ vai trò nội bộ mà không công bố giá trị tiền thưởng tạm tính.
              </p>
            )}
          </div>
          <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
            {isSuperAdmin && canEditBonusShares && onOpenBonusShareEditor && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBonusShareEditor();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Thiết lập tỷ lệ % vai trò</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    );
  }

  const scheduleDelayed = summary.scheduleDelayDays > 0;
  const budgetOverrun = summary.overBudgetAmount > 0;
  const settlementDelayed = summary.settlementDelayDays > 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bonus-cashflow-modal-title"
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              {!isBonusUnlocked && isSuperAdmin
                ? 'Chế độ Giám đốc · Quỹ thưởng tạm tính Real-time (Nhân viên đang khóa)'
                : 'Thông báo tài chính cá nhân · Real-time'}
            </p>
            <h3
              id="bonus-cashflow-modal-title"
              className="text-base sm:text-lg font-bold text-white mt-0.5 leading-snug"
            >
              {!isBonusUnlocked && isSuperAdmin
                ? `QUỸ THƯỞNG TẠM TÍNH (GIÁM ĐỐC): ${project.name}`
                : `DỰ KIẾN DÒNG TIỀN THƯỞNG DỰ ÁN: ${project.name} - Vai trò: ${roleDisplay}`}
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              Tài khoản: <strong className="text-white">{currentUser.name}</strong> · Mã dự án:{' '}
              <span className="font-mono-tabular">{project.code}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng pop-up dòng tiền thưởng"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Quick Status Evaluation Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div
              className={`px-3 py-2 rounded-lg border text-xs ${
                scheduleDelayed
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <p className="text-[11px] opacity-80">Tiến độ</p>
              <p className="font-bold mt-0.5 flex items-center gap-1">
                {scheduleDelayed ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Chậm {summary.scheduleDelayDays} ngày</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Đúng hạn</span>
                  </>
                )}
              </p>
            </div>

            <div
              className={`px-3 py-2 rounded-lg border text-xs ${
                budgetOverrun
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <p className="text-[11px] opacity-80">Chi phí</p>
              <p className="font-bold mt-0.5 font-mono-tabular truncate">
                {budgetOverrun
                  ? `Vượt ${formatVND(summary.overBudgetAmount)}`
                  : 'Trong ngân sách'}
              </p>
            </div>

            <div
              className={`px-3 py-2 rounded-lg border text-xs ${
                settlementDelayed
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <p className="text-[11px] opacity-80">Quyết toán</p>
              <p className="font-bold mt-0.5 font-mono-tabular">
                {settlementDelayed
                  ? `Chậm ${summary.settlementDelayMonths} tháng`
                  : 'Đúng hạn'}
              </p>
            </div>

            <div
              className={`px-3 py-2 rounded-lg border text-xs ${
                summary.isExceedingStandard
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : profitBeforeBonusMargin >= summary.profitThresholdPercent
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <p className="text-[11px] opacity-80">LN trước thưởng</p>
              <p className="font-bold mt-0.5 font-mono-tabular">
                {summary.isExceedingStandard
                  ? `Đạt ${profitBeforeBonusMargin}% - Vượt chuẩn ${summary.excessProfitPercent}%`
                  : `Đạt ${profitBeforeBonusMargin}% / ${summary.profitThresholdPercent}%`}
              </p>
            </div>
          </div>

          {/* Privacy Notice */}
          <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2 text-xs text-slate-600">
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>
              {isSuperAdmin
                ? 'Chế độ Giám đốc công ty: Đang hiển thị tổng quan quỹ thưởng team dự án (các thành viên khác chỉ xem được phần cá nhân của mình).'
                : `Bảo mật cá nhân: Bảng dưới đây chỉ tính riêng cho tài khoản ${currentUser.name} (${personal.sharePercentOfPool}% quỹ thưởng team), ẩn toàn bộ thưởng & lương của các thành viên khác.`}
            </span>
          </div>

          {/* Cashflow Table */}
          {isSuperAdmin ? (
            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between font-semibold text-slate-800">
                <span>Tổng hợp dòng tiền Quỹ thưởng Team ({summary.modeLabel})</span>
                <span className="font-mono-tabular text-amber-800">
                  Tổng quỹ: {formatVND(summary.bonusPoolAmount)}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">
                    {summary.isRevenueBonusOverride
                      ? `1. Quỹ thưởng theo % Doanh thu (${summary.revenueBonusPercent}% ${summary.revenueBonusBasis === 'PRE_VAT' ? 'DT trước VAT' : 'DT quyết toán sau VAT'}):`
                      : `1. Quỹ thưởng cơ bản (${project.bonusPoolRate}% trong ngưỡng ${summary.profitThresholdPercent}% LN):`}
                  </span>
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    + {formatVND(summary.isRevenueBonusOverride ? summary.bonusPoolAmount : summary.baseTeamBonusPool)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">
                    2. Quỹ thưởng thêm vượt ngưỡng (&gt;{summary.profitThresholdPercent}% LN · {summary.excessTeamSharePercent}% cho Team):
                  </span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      summary.excessTeamBonusPool > 0 ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    + {formatVND(summary.excessTeamBonusPool)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">3. Tổng phạt chậm tiến độ toàn dự án:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      summary.totalSchedulePenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(summary.totalSchedulePenalty)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">4. Tổng khấu trừ vượt chi phí dự toán:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      summary.totalBudgetPenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(summary.totalBudgetPenalty)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">5. Tổng phạt chậm quyết toán:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      summary.totalSettlementPenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(summary.totalSettlementPenalty)}
                  </span>
                </div>
                {summary.totalDepartedFixedBonus > 0 && (
                  <div className="px-4 py-2.5 flex items-center justify-between bg-slate-50/70">
                    <span className="text-slate-600">
                      • Chốt cố định nhân sự đã rời dự án (phần còn lại chia team hiện tại{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {formatVND(summary.activeDistributablePool)}
                      </strong>
                      ):
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {formatVND(summary.totalDepartedFixedBonus)}
                    </span>
                  </div>
                )}
                <div className="px-4 py-3.5 bg-amber-50/70 flex items-center justify-between">
                  <span className="font-bold text-slate-900">
                    TỔNG TIỀN THỰC NHẬN DỰ KIẾN TOÀN TEAM (NET):
                  </span>
                  <span className="text-xl font-bold font-mono-tabular text-amber-800">
                    {formatVND(summary.rows.reduce((s, r) => s + r.netBonus, 0))}
                  </span>
                </div>
              </div>

              {/* Per-member share breakdown for Super Admin */}
              <div className="border-t border-slate-200 bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">
                    Phân bổ theo nhân sự thực tế ({summary.rows.length} hạng mục)
                  </span>
                  {canEditBonusShares && onOpenBonusShareEditor && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBonusShareEditor();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>Điều chỉnh tỷ lệ chia thưởng</span>
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {summary.rows.map((r) => (
                    <div
                      key={r.slotKey}
                      className={`px-4 py-2 flex items-center justify-between gap-2 text-xs ${
                        r.isDeparted ? 'bg-slate-50/80' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">{r.userName}</span>
                        <span className="text-slate-500 ml-1.5">({r.roleLabel})</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                          {r.isDeparted
                            ? r.departedDecision === 'KEEP_BY_PROGRESS'
                              ? `Cố định`
                              : '0%'
                            : `${r.sharePercentOfPool}%`}
                        </span>
                        <span
                          className={`font-bold w-28 text-right ${
                            r.isDeparted && r.netBonus === 0
                              ? 'text-slate-500'
                              : 'text-amber-800'
                          }`}
                        >
                          {formatVND(r.netBonus)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between font-semibold text-slate-800">
                <span>Bảng bóc tách dòng tiền cá nhân ({personal.roleLabel})</span>
                <span className="font-mono-tabular text-slate-600">
                  Tỷ lệ hưởng quỹ: {personal.sharePercentOfPool}%
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">1. Thưởng cơ bản theo vai trò:</span>
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    + {formatVND(personal.baseBonus)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">
                    2. Thưởng thêm vượt ngưỡng lợi nhuận (&gt;{summary.profitThresholdPercent}%):
                  </span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      personal.excessBonus > 0 ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    + {formatVND(personal.excessBonus)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">3. Khấu trừ chậm tiến độ:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      personal.schedulePenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(personal.schedulePenalty)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">4. Khấu trừ vượt chi phí:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      personal.budgetPenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(personal.budgetPenalty)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">5. Khấu trừ chậm quyết toán:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      personal.settlementPenalty > 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    - {formatVND(personal.settlementPenalty)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">
                    6. Thuế TNCN tạm tính ({personal.tncnRate}%):
                  </span>
                  <span className="font-mono-tabular font-semibold text-slate-700">
                    - {formatVND(personal.tncnAmount)}
                  </span>
                </div>
                <div className="px-4 py-4 bg-amber-50/70 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 text-xs sm:text-sm">
                    TỔNG TIỀN THỰC NHẬN DỰ KIẾN (NET):
                  </span>
                  <span
                    data-testid="personal-net-bonus"
                    className="text-2xl font-bold font-mono-tabular text-amber-800"
                  >
                    {formatVND(personal.netBonus)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {isSuperAdmin && (
            <DirectorBonusConfigPanel
              project={project}
              currentUser={currentUser}
              summary={summary}
              compact
              canEditBonusShares={canEditBonusShares}
              onOpenBonusShareEditor={
                onOpenBonusShareEditor
                  ? () => {
                      onClose();
                      onOpenBonusShareEditor();
                    }
                  : undefined
              }
              onUpdateProjectBonusConfig={onUpdateProjectBonusConfig}
            />
          )}

          {(currentUser.role === 'SUPER_ADMIN' ||
            (currentUser.role === 'PROJECT_DIRECTOR' &&
              (project.directorId === currentUser.id ||
                project.createdById === currentUser.id)) ||
            Boolean(project.penaltyAdjustment?.pendingProposal) ||
            (project.penaltyAdjustment?.history?.length ?? 0) > 0) && (
            <PenaltyAdjustmentPanel
              project={project}
              currentUser={currentUser}
              summary={summary}
              onDirectAdjustPenalty={onDirectAdjustPenalty}
              onProposePenaltyAdjustment={onProposePenaltyAdjustment}
              onReviewPenaltyProposal={onReviewPenaltyProposal}
            />
          )}

          {/* Expandable Formula Breakdown */}
          {showFormula && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3 text-xs text-slate-700 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Calculator className="w-4 h-4 text-amber-600" />
                <span>Chi tiết công thức tính Real-time (3 Bước)</span>
              </div>

              <div className="space-y-1.5">
                <p className="font-semibold text-slate-900">
                  Bước 1: Quỹ thưởng cơ bản &amp; Vượt ngưỡng lợi nhuận (&gt;{summary.profitThresholdPercent}%)
                </p>
                <p>
                  • Giá trị HĐ hiệu lực:{' '}
                  <strong className="font-mono-tabular">
                    {formatVND(summary.effectiveContractValue)}
                  </strong>{' '}
                  · Chi phí dự kiến/thực tế:{' '}
                  <strong className="font-mono-tabular">
                    {formatVND(summary.projectedTotalCost)}
                  </strong>{' '}
                  ⇒ Lợi nhuận trước thưởng:{' '}
                  <strong
                    className={`font-mono-tabular ${
                      summary.profitBeforeBonus <= 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatVND(summary.profitBeforeBonus)}
                  </strong>
                  {' · '}Lợi nhuận ròng sau thưởng và TNDN:{' '}
                  <strong className="font-mono-tabular">
                    {formatVND(summary.rawNetProfit)} ({summary.netProfitMargin}%)
                  </strong>
                </p>
                {summary.isRevenueBonusOverride ? (
                  <p className="text-indigo-800">
                    • Giám đốc duyệt cơ chế đặc thù theo % Doanh thu:{' '}
                    <span className="font-mono-tabular">
                      {summary.revenueBonusPercent}% × {formatVND(summary.revenueBonusBaseAmount)}
                    </span>{' '}
                    → Quỹ thưởng team:{' '}
                    <strong className="font-mono-tabular">
                      {formatVND(summary.bonusPoolAmount)}
                    </strong>
                  </p>
                ) : (
                  <p>
                    • Mức lợi nhuận mục tiêu ({summary.profitThresholdPercent}% DT thuần):{' '}
                    <span className="font-mono-tabular">{formatVND(summary.thresholdProfitAmount)}</span>{' '}
                    → Quỹ thưởng cơ bản ({project.bonusPoolRate}%):{' '}
                    <strong className="font-mono-tabular">
                      {formatVND(summary.baseTeamBonusPool)}
                    </strong>
                  </p>
                )}
                {summary.isExceedingStandard && (
                  <p className="text-emerald-800">
                    • Phần lợi nhuận vượt ngưỡng:{' '}
                    <span className="font-mono-tabular">{formatVND(summary.excessProfitAmount)}</span>{' '}
                    ⇒ Công ty giữ {summary.excessCompanySharePercent}% (
                    <span className="font-mono-tabular">{formatVND(summary.companyExcessShare)}</span>
                    ), bổ sung Team {summary.excessTeamSharePercent}% (
                    <strong className="font-mono-tabular">
                      +{formatVND(summary.excessTeamBonusPool)}
                    </strong>
                    ).
                  </p>
                )}
              </div>

              <div className="space-y-1.5 pt-2 border-t border-slate-200">
                <p className="font-semibold text-slate-900">
                  Bước 2: Các khoản Phạt / Khấu trừ tự động
                </p>
                <p>
                  • Chậm tiến độ bàn giao ({formatDateVN(summary.currentExpectedEndDate)} so với HĐ{' '}
                  {formatDateVN(project.endDate)}):{' '}
                  <span className="font-mono-tabular">
                    {summary.scheduleDelayDays} ngày × 0,1% × Giá trị HĐ ={' '}
                    {formatVND(summary.totalSchedulePenalty)}
                  </span>{' '}
                  ({summary.isDirectPMMode ? 'PM 60% · GS 40%' : 'GĐDA 50% · PM 30% · GS 20%'}).
                </p>
                <p>
                  • Vượt chi phí dự toán (Thực tế{' '}
                  <span className="font-mono-tabular">{formatVND(summary.actualCost)}</span> vs Dự
                  toán <span className="font-mono-tabular">{formatVND(summary.initialBudget)}</span>
                  ):{' '}
                  <span className="font-mono-tabular">
                    {formatVND(summary.totalBudgetPenalty)}
                  </span>{' '}
                  ({summary.isDirectPMMode ? 'PM 100%' : 'GĐDA 70% · PM 30%'}).
                </p>
                <p>
                  • Chậm quyết toán (Hạn{' '}
                  <span className="font-mono-tabular">{formatDateVN(summary.settlementDueDate)}</span>
                  ):{' '}
                  <span className="font-mono-tabular">
                    {summary.settlementDelayMonths} tháng × 1% × Lợi nhuận ={' '}
                    {formatVND(summary.totalSettlementPenalty)}
                  </span>{' '}
                  ({summary.isDirectPMMode ? 'PM 70% · GS 30%' : 'GĐDA 60% · PM 25% · GS 15%'}).
                </p>
              </div>

              <div className="space-y-1 pt-2 border-t border-slate-200">
                <p className="font-semibold text-slate-900">
                  Bước 3: Thuế TNCN &amp; Tiền thực nhận (Net)
                </p>
                <p>
                  • Thưởng trước thuế = Max(0, Thưởng gốc − Tổng khấu trừ cá nhân) · Thuế TNCN tạm
                  tính = {personal.tncnRate}% × Thưởng trước thuế.
                </p>
              </div>
            </div>
          )}

          {/* Note */}
          <p className="text-[11px] italic text-slate-500 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              Số liệu tự động cập nhật theo tiến độ, chi phí và hồ sơ quyết toán thực tế tại thời điểm hiện tại.
            </span>
          </p>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setShowFormula((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Calculator className="w-3.5 h-3.5 text-amber-600" />
            <span>Xem chi tiết công thức tính</span>
            {showFormula ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
