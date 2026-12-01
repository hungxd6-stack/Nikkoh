import React from 'react';
import { Award, X } from 'lucide-react';
import { UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND, getRoleLabel } from '../utils/formatters';
import { StaffKpiSummary } from '../utils/kpi';

interface StaffKpiHistoryModalProps {
  staff: UserAccount;
  kpi: StaffKpiSummary;
  showFinancialBudgetAmounts?: boolean;
  onClose: () => void;
}

export const StaffKpiHistoryModal: React.FC<StaffKpiHistoryModalProps> = ({
  staff,
  kpi,
  showFinancialBudgetAmounts = true,
  onClose,
}) => {
  const rankColor =
    kpi.rank === 'A'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : kpi.rank === 'B'
      ? 'bg-sky-50 text-sky-700 border-sky-200'
      : 'bg-amber-50 text-amber-700 border-amber-200';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="staff-kpi-history-title"
      className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
              Đối chiếu Lịch sử KPI từng dự án
            </p>
            <h3 id="staff-kpi-history-title" className="text-base font-bold mt-0.5">
              {staff.name} · {getRoleLabel(staff.role)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng lịch sử KPI"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className={`p-3.5 rounded-lg border ${rankColor}`}>
              <p className="text-[11px] font-semibold">Điểm Tín nhiệm</p>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-xl font-bold font-mono-tabular">{kpi.trustScore}</span>
                <span className="text-[11px] font-semibold">/100</span>
              </div>
              <p className="text-[11px] font-bold mt-0.5 inline-flex items-center gap-1">
                <Award className="w-3.5 h-3.5" />
                <span>{kpi.rankLabel}</span>
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <p className="text-[11px] text-slate-500">Tiến độ đúng hạn</p>
              <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                {kpi.onTimeRate}%
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <p className="text-[11px] text-slate-500">Chất lượng QA</p>
              <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                {kpi.qaScore}
                <span className="text-[11px] font-normal text-slate-500">/100</span>
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <p className="text-[11px] text-slate-500">Tải công việc</p>
              <p className="text-xs font-bold font-mono-tabular text-slate-900 mt-1">
                Đang chạy {kpi.runningProjectsCount}
              </p>
              <p className="text-[11px] font-mono-tabular text-slate-600 mt-0.5">
                Hoàn thành {kpi.completedProjectsCount} dự án
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <p className="text-[11px] text-slate-500">Kỷ luật ngân sách</p>
              <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                {kpi.budgetDisciplineRate}%
              </p>
              {!kpi.showsBudgetDiscipline && (
                <p className="text-[10px] text-slate-400 mt-0.5">Tham khảo theo dự án</p>
              )}
            </div>
          </div>

          {/* Per-Project Comparison Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-xs">
                Chi tiết hiệu suất qua các dự án ({kpi.projectHistory.length} dự án trên hệ thống)
              </h4>
              <span className="text-[11px] text-slate-500">
                Hồ sơ gốc: {staff.completedCount} dự án hoàn thành
              </span>
            </div>

            {kpi.projectHistory.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                Nhân sự chưa có dự án ghi nhận trực tiếp trên hệ thống. Chỉ số KPI đang lấy theo hồ sơ đánh giá nền ({kpi.onTimeRate}% đúng hạn · {kpi.qaScore}/100 QA).
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3.5">Dự án &amp; Vai trò</th>
                      <th className="py-2.5 px-3.5">Hạn HĐ / Thực tế</th>
                      <th className="py-2.5 px-3.5 text-right">Đúng hạn</th>
                      <th className="py-2.5 px-3.5 text-right">QA</th>
                      <th className="py-2.5 px-3.5 text-right">Kỷ luật NS</th>
                      {showFinancialBudgetAmounts && (
                        <th className="py-2.5 px-3.5 text-right">Dự toán / Thực chi</th>
                      )}
                      <th className="py-2.5 px-3.5">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kpi.projectHistory.map((row) => (
                      <tr key={row.projectId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3.5">
                          <p className="font-bold text-slate-900">{row.projectName}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            <span className="font-mono-tabular font-semibold">{row.projectCode}</span>
                            {' · '}
                            {row.roleInProject}
                          </p>
                        </td>
                        <td className="py-2.5 px-3.5 font-mono-tabular text-slate-700 whitespace-nowrap">
                          <div>HĐ: {formatDateVN(row.plannedEndDate)}</div>
                          {row.completedDate && (
                            <div className="text-[11px] text-slate-500">
                              TT: {formatDateVN(row.completedDate)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono-tabular font-semibold text-slate-900">
                          {row.onTimeRate}%
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono-tabular font-semibold text-slate-900">
                          {row.qaScore}/100
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono-tabular font-semibold text-slate-900">
                          {row.budgetDisciplineRate}%
                        </td>
                        {showFinancialBudgetAmounts && (
                          <td className="py-2.5 px-3.5 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                            <div>DT: {formatVND(row.initialBudget)}</div>
                            <div
                              className={`text-[11px] ${
                                row.actualCost > row.initialBudget && row.initialBudget > 0
                                  ? 'text-red-600 font-semibold'
                                  : 'text-slate-500'
                              }`}
                            >
                              Chi: {formatVND(row.actualCost)}
                            </div>
                          </td>
                        )}
                        <td className="py-2.5 px-3.5">
                          <span
                            className={`font-semibold ${
                              row.delayDays > 0
                                ? 'text-amber-700'
                                : row.isCompleted
                                ? 'text-emerald-700'
                                : 'text-sky-700'
                            }`}
                          >
                            {row.statusLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          >
            Đóng bảng KPI
          </button>
        </div>
      </div>
    </div>
  );
};
