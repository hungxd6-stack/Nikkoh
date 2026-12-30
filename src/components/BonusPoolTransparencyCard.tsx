import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
} from '../utils/calculations';
import { formatDateVN, formatVND } from '../utils/formatters';
import { isProjectBonusSettled } from '../utils/bonusSettlement';

interface BonusPoolTransparencyCardProps {
  project: Project;
  users: UserAccount[];
  compact?: boolean;
  /** Chỉ bật true cho Giám đốc (SUPER_ADMIN) xem trước khi dự án đang chạy */
  allowPreview?: boolean;
  testId?: string;
}

export const BonusPoolTransparencyCard: React.FC<BonusPoolTransparencyCardProps> = ({
  project,
  users,
  compact = false,
  allowPreview = false,
  testId,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [showPenaltyDetails, setShowPenaltyDetails] = useState(true);

  const isSettled = isProjectBonusSettled(project);
  if (!isSettled && !allowPreview) return null;

  const financials = calculateProjectFinancials(project);
  const bonusSummary = calculateBonusDistribution(project, users);

  const isRevenueOverride = bonusSummary.isRevenueBonusOverride;
  const isPositiveProfit = financials.profitBeforeBonus > 0;
  const operatingCost = Math.max(0, financials.netEffectiveTotalCost);

  // Tách bạch 2 cấu phần Quỹ thưởng: Trong ngưỡng (cơ bản) & Vượt ngưỡng (chia Team)
  const excessProfit = Math.max(0, Math.round(bonusSummary.excessProfitAmount || 0));
  const excessPool = Math.max(0, Math.round(bonusSummary.excessTeamBonusPool || 0));
  const withinThresholdProfit = Math.max(
    0,
    Math.round(financials.profitBeforeBonus - excessProfit)
  );
  const baseBonusPool = Math.max(0, Math.round(bonusSummary.bonusPoolAmount - excessPool));

  // Tổng hợp chi tiết khấu trừ phạt theo từng loại & từng nhân sự (PM / Giám sát / Team)
  const totalSchedulePenalty = bonusSummary.rows.reduce(
    (sum, r) => sum + Math.max(0, r.schedulePenalty || 0),
    0
  );
  const totalBudgetPenalty = bonusSummary.rows.reduce(
    (sum, r) => sum + Math.max(0, r.budgetPenalty || 0),
    0
  );
  const totalSettlementPenalty = bonusSummary.rows.reduce(
    (sum, r) => sum + Math.max(0, r.settlementPenalty || 0),
    0
  );
  const totalPenalties =
    totalSchedulePenalty + totalBudgetPenalty + totalSettlementPenalty;

  const penalizedRows = bonusSummary.rows.filter(
    (r) =>
      (r.schedulePenalty || 0) + (r.budgetPenalty || 0) + (r.settlementPenalty || 0) > 0
  );

  // Tính số ngày chậm tiến độ để diễn giải rõ công thức: Số ngày chậm × 0.1% × Giá trị HĐ
  const plannedEndMs = project.endDate ? Date.parse(project.endDate) : NaN;
  const actualEndMs = project.completedDate ? Date.parse(project.completedDate) : Date.now();
  const calendarLateDays =
    Number.isFinite(plannedEndMs) && Number.isFinite(actualEndMs) && actualEndMs > plannedEndMs
      ? Math.ceil((actualEndMs - plannedEndMs) / 86_400_000)
      : 0;
  const unitDelayPenaltyPerDay = Math.round(financials.effectiveContractValue * 0.001);
  const impliedLateDays =
    totalSchedulePenalty > 0 && unitDelayPenaltyPerDay > 0
      ? Math.max(1, Math.round(totalSchedulePenalty / unitDelayPenaltyPerDay))
      : 0;
  const displayLateDays = calendarLateDays > 0 ? calendarLateDays : impliedLateDays;
  const formulaSchedulePenalty = displayLateDays * unitDelayPenaltyPerDay;
  const hasManualScheduleOverride =
    totalSchedulePenalty > 0 &&
    formulaSchedulePenalty > 0 &&
    Math.abs(formulaSchedulePenalty - totalSchedulePenalty) > 1000;

  const rowPad = compact ? 'px-4 py-2.5' : 'px-5 py-3';

  return (
    <div
      data-testid={testId || `bonus-pool-transparency-${project.id}`}
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      {/* Clean Header + 7-step Expand Toggle */}
      <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-800">
            Chiết tính Quỹ thưởng Dự án
          </span>
          {totalPenalties > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-800 text-[10px] font-bold font-mono-tabular">
              <AlertTriangle className="w-3 h-3" />
              <span>Khấu trừ phạt: -{formatVND(totalPenalties)}</span>
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid={`bonus-transparency-toggle-${project.id}`}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>{expanded ? 'Thu gọn 4 dòng' : 'Xem chi tiết 7 bước'}</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          )}
        </button>
      </div>

      {/* Default: 4 Clean Core Rows */}
      {!expanded ? (
        <div className="divide-y divide-slate-100 text-sm">
          <div className={`flex items-center justify-between gap-4 ${rowPad}`}>
            <span className="font-medium text-slate-700">1. Doanh thu thuần</span>
            <span className="font-mono-tabular tabular-nums font-bold text-slate-900 shrink-0">
              {formatVND(financials.netRevenue)}
            </span>
          </div>

          <div className={`flex items-center justify-between gap-4 ${rowPad}`}>
            <span className="font-medium text-slate-700">
              2. Chi phí thuần chưa gồm thưởng
            </span>
            <span className="font-mono-tabular tabular-nums font-bold text-rose-700 shrink-0">
              {operatingCost > 0
                ? `-${formatVND(operatingCost)}`
                : formatVND(0)}
            </span>
          </div>

          <div
            className={`flex items-center justify-between gap-4 ${
              isPositiveProfit ? 'bg-emerald-50/60' : 'bg-rose-50/60'
            } ${rowPad}`}
          >
            <span className="font-bold text-slate-900">
              3. Lợi nhuận trước thưởng team
            </span>
            <span
              className={`font-mono-tabular tabular-nums font-extrabold shrink-0 ${
                isPositiveProfit ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.profitBeforeBonus)}
            </span>
          </div>

          <div
            className={`flex items-center justify-between gap-4 bg-amber-50/90 ${
              compact ? 'px-4 py-3' : 'px-5 py-3.5'
            }`}
          >
            <div className="min-w-0">
              <span className="font-extrabold text-amber-950 block">
                4. TỔNG QUỸ THƯỞNG TEAM
              </span>
              {!isRevenueOverride && (
                <p className="text-[11px] text-amber-900/80 font-mono-tabular mt-0.5">
                  Cơ bản: {formatVND(withinThresholdProfit)} × {bonusSummary.bonusPoolRate}% ={' '}
                  {formatVND(baseBonusPool)}
                  {excessPool > 0
                    ? ` + Vượt ngưỡng: ${formatVND(excessProfit)} × ${bonusSummary.excessTeamSharePercent}% = ${formatVND(excessPool)}`
                    : ''}
                </p>
              )}
            </div>
            <span
              data-testid={`transparency-total-pool-${project.id}`}
              className="font-mono-tabular tabular-nums text-base font-black text-amber-900 shrink-0"
            >
              {formatVND(bonusSummary.bonusPoolAmount)}
            </span>
          </div>
        </div>
      ) : (
        /* Expanded: Full 7-Step Breakdown + Formula Proof & Penalty Deduction */
        <div className="divide-y divide-slate-100 text-xs">
          {/* (1) Doanh thu thuần */}
          <div className={`flex items-start justify-between gap-3 ${rowPad}`}>
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">
                (1) Doanh thu thuần (Giá trị HĐ / Quyết toán trước VAT)
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                HĐ/QT trước VAT {formatVND(financials.effectiveContractValue)} · VAT đầu ra{' '}
                {financials.clientVatRatePercent}% ({formatVND(financials.outputVatAmount)})
              </p>
            </div>
            <span className="font-mono-tabular tabular-nums font-bold text-slate-900 shrink-0">
              {formatVND(financials.netRevenue)}
            </span>
          </div>

          {/* (2) Tổng Chi phí thuần */}
          <div className={`flex items-start justify-between gap-3 ${rowPad}`}>
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">
                (2) Tổng Chi phí thuần (Đã trừ VAT đầu vào + Chi phí ngoài + Nội bộ)
              </p>
              {financials.inputVatDeducted > 0 && (
                <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                  Đã khấu trừ VAT đầu vào: -{formatVND(financials.inputVatDeducted)}
                </p>
              )}
            </div>
            <span className="font-mono-tabular tabular-nums font-bold text-rose-700 shrink-0">
              {financials.netEffectiveTotalCost > 0
                ? `-${formatVND(financials.netEffectiveTotalCost)}`
                : formatVND(0)}
            </span>
          </div>

          {/* (3) Lợi nhuận trước thưởng */}
          <div
            className={`flex items-center justify-between gap-3 bg-slate-50/70 ${rowPad}`}
          >
            <p className="font-semibold text-slate-800">
              (3) Lợi nhuận trước thưởng = (1) - (2)
            </p>
            <span
              className={`font-mono-tabular tabular-nums font-bold shrink-0 ${
                financials.profitBeforeBonus >= 0 ? 'text-slate-900' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.profitBeforeBonus)}
            </span>
          </div>

          {/* (4) Chi phí thưởng team */}
          <div className={`flex items-center justify-between gap-3 ${rowPad}`}>
            <p className="font-semibold text-slate-800">
              (4) Chi phí thưởng team = quỹ thưởng − phạt
            </p>
            <span className="font-mono-tabular tabular-nums font-bold text-amber-800 shrink-0">
              {financials.teamBonusCost > 0
                ? `-${formatVND(financials.teamBonusCost)}`
                : formatVND(0)}
            </span>
          </div>

          {/* (5) EBT, TNDN và lợi nhuận ròng */}
          <div
            className={`flex items-center justify-between gap-3 ${
              financials.netProfitAfterTax >= 0 ? 'bg-emerald-50/70' : 'bg-rose-50/70'
            } ${rowPad}`}
          >
            <div className="min-w-0">
              <p className="font-bold text-slate-900">
                (5) Lợi nhuận Ròng Sau Thuế
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                EBT {formatVND(financials.profitBeforeTax)} − TNDN {financials.corporateTaxRate}%{' '}
                {formatVND(financials.corporateTaxAmount)}
              </p>
            </div>
            <span
              className={`font-mono-tabular tabular-nums font-extrabold text-sm shrink-0 ${
                financials.netProfitAfterTax >= 0 ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.netProfitAfterTax)}
            </span>
          </div>

          {/* (6) Tỷ lệ trích & Diễn giải phép tính 2 phần Quỹ thưởng */}
          <div className={`space-y-2 ${rowPad}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-slate-800">
                  (6) Tỷ lệ trích &amp; Cơ cấu Quỹ thưởng Dự án
                </p>
                {isRevenueOverride ? (
                  <p className="text-[11px] text-indigo-700 font-mono-tabular mt-0.5">
                    Chế độ thưởng theo % Doanh thu (
                    {bonusSummary.revenueBonusBasis === 'PRE_VAT' ? 'Trước VAT' : 'Sau VAT'}):{' '}
                    {formatVND(bonusSummary.revenueBonusBaseAmount)} ×{' '}
                    {bonusSummary.revenueBonusPercent}% ={' '}
                    <strong>{formatVND(bonusSummary.bonusPoolAmount)}</strong>
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ngưỡng LN mục tiêu:{' '}
                    <strong className="text-slate-700">
                      {bonusSummary.profitThresholdPercent}%
                    </strong>{' '}
                    · Tỷ suất LN trước thưởng:{' '}
                    <strong className="text-slate-700">
                      {financials.netRevenue > 0
                        ? `${Math.round((financials.profitBeforeBonus / financials.netRevenue) * 1000) / 10}%`
                        : '0%'}
                    </strong>
                  </p>
                )}
              </div>
              <span className="font-mono-tabular tabular-nums font-bold text-slate-900 shrink-0">
                {isRevenueOverride
                  ? `${bonusSummary.revenueBonusPercent}% Doanh thu`
                  : `${bonusSummary.bonusPoolRate}%`}
              </span>
            </div>

            {/* Diễn giải phép tính cụ thể Quỹ thưởng cơ bản + Quỹ thưởng vượt ngưỡng */}
            {!isRevenueOverride && (
              <div
                data-testid={`transparency-formula-breakdown-${project.id}`}
                className="rounded-lg bg-slate-50 border border-slate-200/90 px-3 py-2 space-y-1.5 font-mono-tabular text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-700">
                    • <strong>Quỹ thưởng cơ bản trong ngưỡng:</strong>{' '}
                    {formatVND(withinThresholdProfit)} × {bonusSummary.bonusPoolRate}%
                  </span>
                  <span className="font-bold text-slate-900">
                    = {formatVND(baseBonusPool)}
                  </span>
                </div>
                {bonusSummary.isExceedingStandard && excessProfit > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-800">
                    <span>
                      • <strong>Quỹ thưởng vượt ngưỡng ({bonusSummary.profitThresholdPercent}%):</strong>{' '}
                      {formatVND(excessProfit)} × {bonusSummary.excessTeamSharePercent}% (Chia Team)
                    </span>
                    <span className="font-bold text-emerald-800">
                      = +{formatVND(excessPool)}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                    <span>
                      • Quỹ thưởng vượt ngưỡng ({bonusSummary.profitThresholdPercent}%): Chưa phát sinh
                    </span>
                    <span>= 0 ₫</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* (7) TỔNG QUỸ THƯỞNG TEAM */}
          <div
            className={`space-y-1.5 bg-amber-50/90 ${
              compact ? 'px-4 py-3' : 'px-5 py-3.5'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-extrabold text-amber-950">
                  {isRevenueOverride
                    ? `(7) TỔNG QUỸ THƯỞNG TEAM (${bonusSummary.revenueBonusPercent}% DT)`
                    : '(7) TỔNG QUỸ THƯỞNG TEAM'}
                </p>
                <p className="text-[11px] text-amber-900/90 font-mono-tabular mt-0.5">
                  {isRevenueOverride
                    ? `= ${formatVND(bonusSummary.revenueBonusBaseAmount)} × ${bonusSummary.revenueBonusPercent}%`
                    : excessPool > 0
                    ? `= Quỹ cơ bản (${formatVND(baseBonusPool)}) + Quỹ vượt ngưỡng (${formatVND(excessPool)})`
                    : `= Lợi nhuận trong ngưỡng (${formatVND(withinThresholdProfit)}) × ${bonusSummary.bonusPoolRate}%`}
                </p>
              </div>
              <span
                data-testid={`transparency-total-pool-${project.id}`}
                className="font-mono-tabular tabular-nums text-base font-black text-amber-900 shrink-0"
              >
                {formatVND(bonusSummary.bonusPoolAmount)}
              </span>
            </div>
          </div>

          {/* KHẤU TRỪ PHẠT (Hiển thị chi tiết công thức & tỷ lệ phân bổ phạt PM / Giám sát nếu dự án có phạt) */}
          {totalPenalties > 0 && (
            <div
              data-testid={`transparency-penalty-breakdown-${project.id}`}
              className={`bg-rose-50/75 space-y-2 ${rowPad}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-rose-900 font-bold">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>Khấu trừ phạt phát sinh vào thưởng cá nhân</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular font-extrabold text-rose-700">
                    -{formatVND(totalPenalties)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPenaltyDetails((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 text-[10px] font-bold cursor-pointer"
                  >
                    <span>{showPenaltyDetails ? 'Thu gọn' : 'Chi tiết phạt'}</span>
                    {showPenaltyDetails ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>

              {showPenaltyDetails && (
                <div className="rounded-lg border border-rose-200 bg-white px-3 py-2 space-y-2 text-[11px]">
                  {totalSchedulePenalty > 0 && (
                    <div className="space-y-0.5">
                      <p className="font-bold text-rose-900">
                        • Phạt chậm tiến độ:{' '}
                        <span className="font-mono-tabular">
                          -{formatVND(totalSchedulePenalty)}
                        </span>
                      </p>
                      <p className="text-[10px] text-slate-600 font-mono-tabular pl-2.5">
                        Công thức chuẩn: {displayLateDays} ngày chậm × 0,1% ×{' '}
                        {formatVND(financials.effectiveContractValue)} ={' '}
                        {formatVND(formulaSchedulePenalty)}
                        {project.endDate
                          ? ` (Kế hoạch kết thúc: ${formatDateVN(project.endDate)}${
                              project.completedDate
                                ? ` → Hoàn thành: ${formatDateVN(project.completedDate)}`
                                : ''
                            })`
                          : ''}
                        {hasManualScheduleOverride
                          ? ` · Đã áp dụng mức điều chỉnh phê duyệt: ${formatVND(totalSchedulePenalty)}`
                          : ''}
                      </p>
                    </div>
                  )}

                  {totalBudgetPenalty > 0 && (
                    <p className="font-semibold text-rose-900">
                      • Phạt vượt ngân sách thi công:{' '}
                      <span className="font-mono-tabular">
                        -{formatVND(totalBudgetPenalty)}
                      </span>
                    </p>
                  )}

                  {totalSettlementPenalty > 0 && (
                    <p className="font-semibold text-rose-900">
                      • Phạt chậm hồ sơ quyết toán:{' '}
                      <span className="font-mono-tabular">
                        -{formatVND(totalSettlementPenalty)}
                      </span>
                    </p>
                  )}

                  {penalizedRows.length > 0 && (
                    <div className="pt-1.5 border-t border-rose-100 space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Tỷ lệ phân bổ khấu trừ phạt theo nhân sự (PM / Giám sát):
                      </p>
                      <div className="space-y-1">
                        {penalizedRows.map((row) => {
                          const rowPen =
                            (row.schedulePenalty || 0) +
                            (row.budgetPenalty || 0) +
                            (row.settlementPenalty || 0);
                          const sharePct =
                            totalPenalties > 0
                              ? Math.round((rowPen / totalPenalties) * 1000) / 10
                              : 0;
                          const parts: string[] = [];
                          if (row.schedulePenalty > 0) {
                            parts.push(`Tiến độ: -${formatVND(row.schedulePenalty)}`);
                          }
                          if (row.budgetPenalty > 0) {
                            parts.push(`Ngân sách: -${formatVND(row.budgetPenalty)}`);
                          }
                          if (row.settlementPenalty > 0) {
                            parts.push(`Quyết toán: -${formatVND(row.settlementPenalty)}`);
                          }
                          return (
                            <div
                              key={row.slotKey}
                              className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-rose-50/50 rounded px-2 py-1"
                            >
                              <div className="min-w-0">
                                <span className="font-bold text-slate-900">
                                  {row.userName}
                                </span>{' '}
                                <span className="text-slate-600">({row.roleLabel})</span>
                                {parts.length > 0 && (
                                  <span className="text-[10px] text-slate-500 ml-1.5 font-mono-tabular">
                                    [{parts.join(' · ')}]
                                  </span>
                                )}
                              </div>
                              <span className="font-mono-tabular font-bold text-rose-700 shrink-0">
                                {sharePct}% (-{formatVND(rowPen)})
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
