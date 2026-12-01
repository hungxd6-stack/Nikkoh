import React from 'react';
import { History } from 'lucide-react';
import { UserAccount } from '../types/nikkoh';
import { StaffKpiSummary } from '../utils/kpi';

interface StaffKpiReviewCardProps {
  staff: UserAccount;
  kpi: StaffKpiSummary;
  selected: boolean;
  selectionType?: 'checkbox' | 'radio';
  nameAttr?: string;
  onToggle: () => void;
  onOpenHistory: (staff: UserAccount, kpi: StaffKpiSummary) => void;
}

export const StaffKpiReviewCard: React.FC<StaffKpiReviewCardProps> = ({
  staff,
  kpi,
  selected,
  selectionType = 'checkbox',
  nameAttr,
  onToggle,
  onOpenHistory,
}) => {
  const rankBadgeClass =
    kpi.rank === 'A'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : kpi.rank === 'B'
      ? 'bg-sky-50 text-sky-700 border-sky-200'
      : 'bg-amber-50 text-amber-800 border-amber-200';

  return (
    <div
      className={`rounded-lg border p-3 transition-colors ${
        selected
          ? 'border-slate-900 bg-slate-50/90 ring-1 ring-slate-900'
          : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
          <input
            type={selectionType}
            name={nameAttr}
            checked={selected}
            onChange={onToggle}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900 truncate">{staff.name}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {staff.position || staff.specialty || staff.email}
            </p>
          </div>
        </label>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`px-2 py-0.5 rounded border text-[11px] font-bold font-mono-tabular ${rankBadgeClass}`}
          >
            {kpi.rankLabel} · {kpi.trustScore}đ
          </span>
          <button
            type="button"
            onClick={() => onOpenHistory(staff, kpi)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
          >
            <History className="w-3 h-3 text-slate-500" />
            <span>Xem lịch sử KPI</span>
          </button>
        </div>
      </div>

      <div className="mt-2.5 pt-2 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div>
          <span className="text-slate-400 block">Tiến độ đúng hạn</span>
          <span className="font-mono-tabular font-bold text-slate-900">{kpi.onTimeRate}%</span>
        </div>
        <div>
          <span className="text-slate-400 block">Chất lượng QA</span>
          <span className="font-mono-tabular font-bold text-slate-900">{kpi.qaScore}/100</span>
        </div>
        <div>
          <span className="text-slate-400 block">Tải công việc</span>
          <span className="font-mono-tabular font-semibold text-slate-800">
            Chạy {kpi.runningProjectsCount} / Xong {kpi.completedProjectsCount}
          </span>
        </div>
        {kpi.showsBudgetDiscipline && (
          <div>
            <span className="text-slate-400 block">Kỷ luật ngân sách</span>
            <span className="font-mono-tabular font-bold text-slate-900">
              {kpi.budgetDisciplineRate}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
