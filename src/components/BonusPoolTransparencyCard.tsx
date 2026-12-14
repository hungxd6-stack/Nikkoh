import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
} from '../utils/calculations';
import { formatVND } from '../utils/formatters';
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

  const isSettled = isProjectBonusSettled(project);
  if (!isSettled && !allowPreview) return null;

  const financials = calculateProjectFinancials(project);
  const bonusSummary = calculateBonusDistribution(project, users);

  const isRevenueOverride = bonusSummary.isRevenueBonusOverride;
  const isPositiveProfit = financials.netProfitAfterTax > 0;
  const combinedCostAndTax =
    Math.max(0, financials.netEffectiveTotalCost) +
    Math.max(0, financials.corporateTaxAmount);

  const rowPad = compact ? 'px-4 py-2.5' : 'px-5 py-3';

  return (
    <div
      data-testid={testId || `bonus-pool-transparency-${project.id}`}
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      {/* Clean Header + 7-step Expand Toggle */}
      <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-800">
          Chiết tính Quỹ thưởng Dự án
        </span>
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
              2. Chi phí thuần &amp; Thuế TNDN
            </span>
            <span className="font-mono-tabular tabular-nums font-bold text-rose-700 shrink-0">
              {combinedCostAndTax > 0
                ? `-${formatVND(combinedCostAndTax)}`
                : formatVND(0)}
            </span>
          </div>

          <div
            className={`flex items-center justify-between gap-4 ${
              isPositiveProfit ? 'bg-emerald-50/60' : 'bg-rose-50/60'
            } ${rowPad}`}
          >
            <span className="font-bold text-slate-900">
              3. Lợi nhuận Ròng Sau Thuế
            </span>
            <span
              className={`font-mono-tabular tabular-nums font-extrabold shrink-0 ${
                isPositiveProfit ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.netProfitAfterTax)}
            </span>
          </div>

          <div
            className={`flex items-center justify-between gap-4 bg-amber-50/90 ${
              compact ? 'px-4 py-3' : 'px-5 py-3.5'
            }`}
          >
            <span className="font-extrabold text-amber-950">
              4. TỔNG QUỸ THƯỞNG TEAM
            </span>
            <span
              data-testid={`transparency-total-pool-${project.id}`}
              className="font-mono-tabular tabular-nums text-base font-black text-amber-900 shrink-0"
            >
              {formatVND(bonusSummary.bonusPoolAmount)}
            </span>
          </div>
        </div>
      ) : (
        /* Expanded: Full 7-Step Breakdown */
        <div className="divide-y divide-slate-100 text-xs">
          {/* (1) Doanh thu thuần */}
          <div className={`flex items-start justify-between gap-3 ${rowPad}`}>
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">
                (1) Doanh thu thuần (Đã trừ VAT đầu ra)
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                HĐ/QT {formatVND(financials.effectiveContractValue)} · VAT{' '}
                {financials.clientVatRatePercent}% (-{formatVND(financials.outputVatAmount)})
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

          {/* (3) Lợi nhuận thuần trước thuế */}
          <div
            className={`flex items-center justify-between gap-3 bg-slate-50/70 ${rowPad}`}
          >
            <p className="font-semibold text-slate-800">
              (3) Lợi nhuận thuần trước thuế = (1) - (2)
            </p>
            <span
              className={`font-mono-tabular tabular-nums font-bold shrink-0 ${
                financials.profitBeforeTax >= 0 ? 'text-slate-900' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.profitBeforeTax)}
            </span>
          </div>

          {/* (4) Thuế TNDN tạm tính */}
          <div className={`flex items-center justify-between gap-3 ${rowPad}`}>
            <p className="font-semibold text-slate-800">
              (4) Thuế TNDN tạm tính ({financials.corporateTaxRate}%)
            </p>
            <span className="font-mono-tabular tabular-nums font-bold text-amber-800 shrink-0">
              {financials.corporateTaxAmount > 0
                ? `-${formatVND(financials.corporateTaxAmount)}`
                : formatVND(0)}
            </span>
          </div>

          {/* (5) Lợi nhuận Ròng Sau Thuế */}
          <div
            className={`flex items-center justify-between gap-3 ${
              isPositiveProfit ? 'bg-emerald-50/70' : 'bg-rose-50/70'
            } ${rowPad}`}
          >
            <p className="font-bold text-slate-900">
              (5) Lợi nhuận Ròng Sau Thuế = (3) - (4)
            </p>
            <span
              className={`font-mono-tabular tabular-nums font-extrabold text-sm shrink-0 ${
                isPositiveProfit ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {formatVND(financials.netProfitAfterTax)}
            </span>
          </div>

          {/* (6) Tỷ lệ trích Quỹ thưởng Dự án */}
          <div className={`flex items-start justify-between gap-3 ${rowPad}`}>
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">
                (6) Tỷ lệ trích Quỹ thưởng Dự án
              </p>
              {isRevenueOverride ? (
                <p className="text-[11px] text-indigo-700 mt-0.5">
                  Theo % Doanh thu ({bonusSummary.revenueBonusBasis === 'PRE_VAT' ? 'Trước VAT' : 'Sau VAT'}:{' '}
                  {formatVND(bonusSummary.revenueBonusBaseAmount)})
                </p>
              ) : bonusSummary.isExceedingStandard ? (
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  Vượt ngưỡng {bonusSummary.profitThresholdPercent}% (+{formatVND(bonusSummary.excessProfitAmount)}) · Chia Team{' '}
                  <strong>{bonusSummary.excessTeamSharePercent}%</strong> (+{formatVND(bonusSummary.excessTeamBonusPool)})
                </p>
              ) : (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Ngưỡng LN mục tiêu {bonusSummary.profitThresholdPercent}%
                </p>
              )}
            </div>
            <span className="font-mono-tabular tabular-nums font-bold text-slate-900 shrink-0">
              {isRevenueOverride
                ? `${bonusSummary.revenueBonusPercent}% Doanh thu`
                : `${bonusSummary.bonusPoolRate}%`}
            </span>
          </div>

          {/* (7) TỔNG QUỸ THƯỞNG TEAM */}
          <div
            className={`flex items-center justify-between gap-3 bg-amber-50/90 ${
              compact ? 'px-4 py-3' : 'px-5 py-3.5'
            }`}
          >
            <p className="font-extrabold text-amber-950">
              {isRevenueOverride
                ? `(7) TỔNG QUỸ THƯỞNG TEAM (${bonusSummary.revenueBonusPercent}% DT)`
                : `(7) TỔNG QUỸ THƯỞNG TEAM = (5) × (6)${
                    bonusSummary.excessTeamBonusPool > 0
                      ? ` (+ ${bonusSummary.excessTeamSharePercent}% LN vượt ngưỡng)`
                      : ''
                  }`}
            </p>
            <span
              data-testid={`transparency-total-pool-${project.id}`}
              className="font-mono-tabular tabular-nums text-base font-black text-amber-900 shrink-0"
            >
              {formatVND(bonusSummary.bonusPoolAmount)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
