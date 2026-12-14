import React from 'react';
import { BarChart3, Lock, ShieldCheck } from 'lucide-react';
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
  const isSettled = isProjectBonusSettled(project);
  if (!isSettled && !allowPreview) return null;

  const financials = calculateProjectFinancials(project);
  const bonusSummary = calculateBonusDistribution(project, users);

  const isRevenueOverride = bonusSummary.isRevenueBonusOverride;
  const isPositiveProfit = financials.netProfitAfterTax > 0;

  return (
    <div
      data-testid={testId || `bonus-pool-transparency-${project.id}`}
      className="rounded-xl border border-emerald-200 bg-white overflow-hidden shadow-xs"
    >
      <div
        className={`bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 ${
          compact ? 'px-4 py-2.5' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h5 className="text-xs font-bold tracking-wide text-white">
              📊 Bảng Chiết Tính Minh Bạch Quỹ Thưởng Tổng Dự Án
            </h5>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {isSettled
                ? `Công bố chính thức sau khi Giám đốc đóng & chốt quyết toán dự án ${project.code}`
                : `Chế độ Giám đốc · Chiết tính Quỹ thưởng tạm tính trước khi đóng dự án ${project.code}`}
            </p>
          </div>
        </div>
        {isSettled ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            <span>Đã mở khóa minh bạch</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-semibold">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            <span>Tạm tính (Riêng Giám đốc)</span>
          </span>
        )}
      </div>

      <div className="divide-y divide-slate-100 text-xs">
        {/* (1) Doanh thu thuần */}
        <div className={`flex items-start justify-between gap-3 ${compact ? 'px-4 py-2' : 'px-4 py-2.5'}`}>
          <div className="min-w-0">
            <p className="font-semibold text-slate-800">
              (1) Doanh thu thuần (Đã trừ VAT đầu ra):
            </p>
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              Giá trị HĐ/QT {formatVND(financials.effectiveContractValue)} · VAT {financials.clientVatRatePercent}% (-{formatVND(financials.outputVatAmount)})
            </p>
          </div>
          <span className="font-mono-tabular font-bold text-slate-900 shrink-0">
            {formatVND(financials.netRevenue)}
          </span>
        </div>

        {/* (2) Tổng Chi phí thuần */}
        <div className={`flex items-start justify-between gap-3 ${compact ? 'px-4 py-2' : 'px-4 py-2.5'}`}>
          <div className="min-w-0">
            <p className="font-semibold text-slate-800">
              (2) Tổng Chi phí thuần (Đã trừ VAT đầu vào + Chi phí ngoài + Nội bộ):
            </p>
            {financials.inputVatDeducted > 0 && (
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                Đã khấu trừ VAT đầu vào: -{formatVND(financials.inputVatDeducted)}
              </p>
            )}
          </div>
          <span className="font-mono-tabular font-bold text-rose-700 shrink-0">
            {financials.netEffectiveTotalCost > 0
              ? `-${formatVND(financials.netEffectiveTotalCost)}`
              : formatVND(0)}
          </span>
        </div>

        {/* (3) Lợi nhuận thuần trước thuế */}
        <div className={`flex items-center justify-between gap-3 bg-slate-50/70 ${compact ? 'px-4 py-2' : 'px-4 py-2.5'}`}>
          <p className="font-semibold text-slate-800">
            (3) Lợi nhuận thuần trước thuế = (1) - (2):
          </p>
          <span
            className={`font-mono-tabular font-bold shrink-0 ${
              financials.profitBeforeTax >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {formatVND(financials.profitBeforeTax)}
          </span>
        </div>

        {/* (4) Thuế TNDN tạm tính */}
        <div className={`flex items-center justify-between gap-3 ${compact ? 'px-4 py-2' : 'px-4 py-2.5'}`}>
          <p className="font-semibold text-slate-800">
            (4) Thuế TNDN tạm tính ({financials.corporateTaxRate}%):
          </p>
          <span className="font-mono-tabular font-bold text-amber-800 shrink-0">
            {financials.corporateTaxAmount > 0
              ? `-${formatVND(financials.corporateTaxAmount)}`
              : formatVND(0)}
          </span>
        </div>

        {/* (5) Lợi nhuận Ròng Sau Thuế */}
        <div
          className={`flex items-center justify-between gap-3 ${
            isPositiveProfit ? 'bg-emerald-50/70' : 'bg-rose-50/70'
          } ${compact ? 'px-4 py-2.5' : 'px-4 py-3'}`}
        >
          <p className="font-bold text-slate-900">
            (5) Lợi nhuận Ròng Sau Thuế = (3) - (4):
          </p>
          <span
            className={`font-mono-tabular font-extrabold text-sm shrink-0 ${
              isPositiveProfit ? 'text-emerald-800' : 'text-rose-700'
            }`}
          >
            {formatVND(financials.netProfitAfterTax)}
          </span>
        </div>

        {/* (6) Tỷ lệ trích Quỹ thưởng Dự án */}
        <div className={`flex items-start justify-between gap-3 ${compact ? 'px-4 py-2' : 'px-4 py-2.5'}`}>
          <div className="min-w-0">
            <p className="font-semibold text-slate-800">
              (6) Tỷ lệ trích Quỹ thưởng Dự án:
            </p>
            {isRevenueOverride ? (
              <p className="text-[11px] text-indigo-700">
                Cơ chế khuyến khích theo % Doanh thu do Giám đốc phê duyệt ({bonusSummary.revenueBonusBasis === 'PRE_VAT' ? 'Doanh thu trước VAT' : 'Doanh thu quyết toán sau VAT'}: {formatVND(bonusSummary.revenueBonusBaseAmount)})
              </p>
            ) : bonusSummary.isExceedingStandard ? (
              <p className="text-[11px] text-emerald-700">
                Ngưỡng LN mục tiêu {bonusSummary.profitThresholdPercent}% · Vượt ngưỡng +{formatVND(bonusSummary.excessProfitAmount)} → Chia Team{' '}
                <strong>{bonusSummary.excessTeamSharePercent}%</strong> (+{formatVND(bonusSummary.excessTeamBonusPool)}) · Công ty{' '}
                {bonusSummary.excessCompanySharePercent}% ({formatVND(bonusSummary.companyExcessShare)})
              </p>
            ) : (
              <p className="text-[11px] text-slate-500">
                Áp dụng trên Lợi nhuận Ròng Sau Thuế trong ngưỡng mục tiêu {bonusSummary.profitThresholdPercent}%
              </p>
            )}
          </div>
          <span className="font-mono-tabular font-bold text-slate-900 shrink-0">
            {isRevenueOverride
              ? `${bonusSummary.revenueBonusPercent}% Doanh thu`
              : `${bonusSummary.bonusPoolRate}%`}
          </span>
        </div>

        {/* (7) TỔNG QUỸ THƯỞNG TEAM */}
        <div
          className={`flex items-center justify-between gap-3 bg-amber-50/90 border-t-2 border-amber-200 ${
            compact ? 'px-4 py-2.5' : 'px-4 py-3.5'
          }`}
        >
          <p className="font-extrabold text-amber-950 uppercase tracking-wide">
            {isRevenueOverride
              ? `(7) TỔNG QUỸ THƯỞNG TEAM (${bonusSummary.revenueBonusPercent}% DT):`
              : `(7) TỔNG QUỸ THƯỞNG TEAM = (5) × (6)${
                  bonusSummary.excessTeamBonusPool > 0
                    ? ` (+ ${bonusSummary.excessTeamSharePercent}% LN vượt ngưỡng)`
                    : ''
                }:`}
          </p>
          <span
            data-testid={`transparency-total-pool-${project.id}`}
            className="font-mono-tabular text-base font-black text-amber-900 shrink-0"
          >
            {formatVND(bonusSummary.bonusPoolAmount)}
          </span>
        </div>
      </div>

      <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center gap-2 text-[11px] text-slate-600">
        <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <span>
          Công thức Quỹ thưởng tổng được công khai minh bạch cho nhóm dự án và Kế toán. Số tiền thưởng chi tiết của từng cá nhân được bảo mật — mỗi thành viên chỉ xem phần của mình và Kế toán dùng để chi thưởng.
        </span>
      </div>
    </div>
  );
};
