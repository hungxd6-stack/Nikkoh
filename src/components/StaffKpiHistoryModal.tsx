import React from 'react';
import { Award, CheckCircle2, Clock, ShieldCheck, X } from 'lucide-react';
import { UserAccount } from '../types/nikkoh';
import { StaffKpiSummary } from '../utils/kpi';
import { formatDateVN, formatVND, getRoleLabel } from '../utils/formatters';

interface StaffKpiHistoryModalProps {
  staff: UserAccount;
  kpi: StaffKpiSummary;
  onClose: () => void;
}

export const StaffKpiHistoryModal: React.FC<StaffKpiHistoryModalProps> = ({
  staff,
  kpi,
  onClose,
}) => {
  const rankColor =
    kpi.rank === 'A'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : kpi.rank === 'B'
      ? 'text-blue-700 bg-blue-50 border-blue-200'
      : 'text-amber-800 bg-amber-50 border-amber-200';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Lịch sử KPI của ${staff.name}`}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Award className="h-5 w-5 text-slate-800" />
              <h3 className="text-base font-bold text-slate-900">
                Bảng Review Lịch sử KPI — {staff.name}
              </h3>
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold font-mono-tabular ${rankColor}`}
              >
                {kpi.rankLabel} · {kpi.trustScore}/100
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {getRoleLabel(staff.role)} · {staff.specialty || 'Chuyên môn tổng hợp'} · {staff.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            aria-label="Đóng lịch sử KPI"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {/* 4 Core KPI Summary Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Clock className="h-3.5 w-3.5 text-slate-600" />
                Tiến độ đúng hạn
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900 font-mono-tabular">
                {kpi.onTimeRate}%
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <CheckCircle2 className="h-3.5 w-3.5 text-slate-600" />
                Chất lượng QA
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900 font-mono-tabular">
                {kpi.qaScore}/100
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-xs text-slate-500">Tải công việc hiện tại</div>
              <div className="mt-1 text-sm font-bold text-slate-900 font-mono-tabular">
                Đang chạy {kpi.runningProjectsCount} · Xong {kpi.completedProjectsCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 text-slate-600" />
                Kỷ luật ngân sách
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900 font-mono-tabular">
                {kpi.showsBudgetDiscipline ? `${kpi.budgetDisciplineRate}%` : 'Theo hồ sơ QA'}
              </div>
            </div>
          </div>

          {/* Project-by-project comparison table */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
              So sánh chi tiết từng dự án đã & đang tham gia ({kpi.projectHistory.length})
            </h4>

            {kpi.projectHistory.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
                Nhân sự chưa có dự án ghi nhận trên hệ thống ERP — Điểm tín nhiệm hiện tính từ hồ sơ KPI cơ sở ({staff.onTimeRate}% tiến độ · {staff.qaScore}/100 QA · {staff.completedCount} dự án đã hoàn thành).
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5">Dự án & Vai trò</th>
                      <th className="px-3 py-2.5">Hạn / Hoàn thành</th>
                      <th className="px-3 py-2.5 text-right">Đúng hạn</th>
                      <th className="px-3 py-2.5 text-right">Điểm QA</th>
                      <th className="px-3 py-2.5 text-right">Thực chi / Dự toán</th>
                      <th className="px-3 py-2.5 text-right">Kỷ luật NS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kpi.projectHistory.map((row) => (
                      <tr key={row.projectId} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">
                            {row.projectCode} · {row.projectName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {row.roleInProject} · {row.client}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono-tabular text-slate-700">
                            {formatDateVN(row.plannedEndDate)}
                          </div>
                          <div
                            className={`text-[11px] font-medium ${
                              row.delayDays > 0
                                ? 'text-rose-600'
                                : row.isCompleted
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {row.statusLabel}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold text-slate-800">
                          {row.onTimeRate}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold text-slate-800">
                          {row.qaScore}/100
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular text-slate-700">
                          <div>{formatVND(row.actualCost)}</div>
                          <div className="text-[11px] text-slate-400">
                            / {formatVND(row.initialBudget)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold">
                          <span
                            className={
                              row.budgetDisciplineRate >= 90
                                ? 'text-emerald-700'
                                : row.budgetDisciplineRate >= 75
                                ? 'text-blue-700'
                                : 'text-rose-600'
                            }
                          >
                            {row.budgetDisciplineRate}%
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

        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Đóng bảng review
          </button>
        </div>
      </div>
    </div>
  );
};
