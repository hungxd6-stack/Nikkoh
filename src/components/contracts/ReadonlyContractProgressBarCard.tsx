import React, { useMemo } from 'react';
import { Project, UserAccount } from '../../types/nikkoh';
import {
  canAccessClientContractHub,
  canViewContractAndPaymentWarnings,
  computeContractStageOverviewMetrics,
} from '../../utils/contractWorkflow';

interface ReadonlyContractProgressBarCardProps {
  project: Project;
  currentUser: UserAccount;
}

/**
 * Thẻ CHỈ-XEM (Review-only) hiển thị Tiến độ hoàn thành (%) + Dải màu Gradient cảnh báo
 * cho 3 giai đoạn Hợp đồng (01. Chuẩn bị · 02. Thực hiện · 03. Kết thúc) trên Tab Tổng quan.
 * Dành cho Giám đốc, Kế toán, GĐDA (PROJECT_DIRECTOR) và PM phối hợp kiểm tra — tuyệt đối ẩn chi tiết hồ sơ.
 */
export const ReadonlyContractProgressBarCard: React.FC<
  ReadonlyContractProgressBarCardProps
> = ({ project, currentUser }) => {
  const canView = canViewContractAndPaymentWarnings(currentUser);
  const todayIso = new Date().toISOString().slice(0, 10);

  const contractMetrics = useMemo(
    () => (canView ? computeContractStageOverviewMetrics(project, todayIso) : null),
    [canView, project, todayIso]
  );

  if (!canView || !contractMetrics) return null;

  const readonlyStages = [
    {
      id: 'stage1' as const,
      title: '01. Chuẩn bị · Hợp đồng CĐT',
      workPercent: contractMetrics.stage1.workPercent,
      workDetail: `${contractMetrics.stage1.completedSteps}/${contractMetrics.stage1.totalSteps} bước ký HĐ`,
      gradient: contractMetrics.stage1.gradient,
    },
    {
      id: 'stage2' as const,
      title: '02. Thực hiện · Hồ sơ Thanh toán',
      workPercent: contractMetrics.stage2.workPercent,
      workDetail: contractMetrics.stage2.isSettlement100Only
        ? 'Thanh toán 100% Quyết toán (Chuyển GĐ 3)'
        : `${contractMetrics.stage2.completedForms}/${contractMetrics.stage2.totalForms} biểu mẫu đạt chuẩn`,
      gradient: contractMetrics.stage2.gradient,
    },
    {
      id: 'stage3' as const,
      title: '03. Kết thúc · Hồ sơ Quyết toán',
      workPercent: contractMetrics.stage3.workPercent,
      workDetail: `${contractMetrics.stage3.completedForms}/${contractMetrics.stage3.totalForms} biểu mẫu QT đạt chuẩn`,
      gradient: contractMetrics.stage3.gradient,
    },
  ];

  return (
    <div
      data-testid="overview-readonly-contract-progress"
      className="bg-white border border-slate-200/90 rounded-2xl shadow-sm p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Theo dõi Tiến độ Hợp đồng &amp; Hồ sơ Thanh Quyết Toán (Chỉ xem)
          </h3>
          <p className="text-[11px] text-slate-500">
            Đồng bộ tự động từ Bảng Quản lý Hợp đồng · Hiển thị Tiến độ hoàn thành (%) và Dải màu cảnh báo thời hạn (Xanh → Vàng → Đỏ).
          </p>
        </div>
        {canAccessClientContractHub(currentUser) && (
          <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg">
            Mở nút “HĐ &amp; Thu CĐT” góc trên phải để xử lý hồ sơ
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        {readonlyStages.map((st) => {
          const isActiveStage = contractMetrics.activeStageId === st.id;
          return (
            <div
              key={st.id}
              className={`rounded-xl border p-3.5 space-y-2.5 select-none ${
                isActiveStage
                  ? 'border-indigo-400 bg-indigo-50/50 ring-1 ring-indigo-300'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-extrabold text-slate-900">{st.title}</span>
                {isActiveStage && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-extrabold uppercase shrink-0">
                    ● Đang triển khai
                  </span>
                )}
              </div>

              {/* Thanh 1: Tiến độ công việc (%) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-slate-600 truncate pr-2">
                    {st.workDetail}
                  </span>
                  <span className="font-extrabold text-indigo-700 font-mono-tabular shrink-0">
                    {st.workPercent}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200/90 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                    style={{ width: `${Math.max(4, st.workPercent)}%` }}
                  />
                </div>
              </div>

              {/* Thanh 2: Dải màu Gradient cảnh báo */}
              <div className="space-y-1">
                <div className="h-2.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.max(12, st.gradient.percent)}%`,
                      background: st.gradient.cssGradient,
                    }}
                  />
                </div>
                <p className="text-[11px] font-semibold text-slate-700 truncate">
                  {st.gradient.label}
                </p>
                <p className="text-[10px] text-slate-500 truncate">{st.gradient.subLabel}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
