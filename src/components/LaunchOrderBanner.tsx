import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Rocket, Users } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import {
  formatLaunchCountdownHMS,
  hasUserAcknowledgedLaunchOrder,
  isLaunchOrderActive,
  shouldUserSeeLaunchOrderBanner,
} from '../utils/contractWorkflow';
import { formatDateVN, getRoleShortLabel } from '../utils/formatters';

interface LaunchOrderBannerProps {
  projects: Project[];
  currentUser: UserAccount;
  onAcknowledgeLaunchOrder: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenProject?: (projectId: string) => void;
}

export const LaunchOrderBanner: React.FC<LaunchOrderBannerProps> = ({
  projects,
  currentUser,
  onAcknowledgeLaunchOrder,
  onOpenProject,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);

  const activeProjects = projects.filter((p) =>
    shouldUserSeeLaunchOrderBanner(currentUser, p, nowMs)
  );

  useEffect(() => {
    if (activeProjects.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeProjects.length]);

  if (activeProjects.length === 0) return null;

  return (
    <div className="space-y-2.5 mb-4" data-testid="launch-order-banner-stack">
      {activeProjects.map((project) => {
        const order = project.launchOrder;
        if (!order || !isLaunchOrderActive(order, nowMs)) return null;
        const acked = hasUserAcknowledgedLaunchOrder(order, currentUser.id);
        const ackList = Object.values(order.acknowledgedBy ?? {});
        const countdown = formatLaunchCountdownHMS(order.expiresAt, nowMs);
        const startDate = project.preliminarySchedule?.constructionStart || project.startDate;
        const endDate = project.preliminarySchedule?.constructionEnd || project.endDate;

        return (
          <div
            key={project.id}
            data-testid={`launch-order-banner-${project.id}`}
            className="rounded-2xl border-2 border-amber-400 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 px-4 py-3.5 shadow-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-rose-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Rocket className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                      Lệnh Khởi Công (12h)
                    </span>
                    <span className="font-extrabold text-sm text-slate-900">
                      [{project.code}] {project.name}
                    </span>
                    <span className="text-xs font-medium text-slate-600">
                      · CĐT: {project.client}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Calendar className="w-3.5 h-3.5 text-orange-600" />
                      Thi công: {formatDateVN(startDate)} → {formatDateVN(endDate)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-600">
                      Giám đốc <strong>{order.issuedByName}</strong> đã cho phép triển khai song song hoàn thiện Hợp đồng
                    </span>
                  </div>
                  {order.note && (
                    <div className="text-xs text-amber-950 bg-white/70 border border-amber-200/80 rounded-lg px-2.5 py-1 inline-block">
                      Chỉ đạo: {order.note}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                      <Users className="w-3.5 h-3.5 text-slate-500" />
                      Đã nắm thông tin ({ackList.length}):
                    </span>
                    {ackList.slice(0, 6).map((a) => (
                      <span
                        key={a.userId}
                        className="px-1.5 py-0.5 rounded bg-white/90 border border-amber-200 text-slate-700 font-medium"
                      >
                        {a.userName} ({getRoleShortLabel(a.role)})
                      </span>
                    ))}
                    {ackList.length > 6 && (
                      <span className="text-slate-500">+{ackList.length - 6} người khác</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <div className="rounded-xl bg-slate-900 text-amber-300 px-3 py-1.5 text-center shadow-sm">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-300 flex items-center justify-center gap-1">
                    <Clock className="w-3 h-3" /> Đếm ngược 12h
                  </div>
                  <div className="font-mono text-base font-extrabold tracking-wider">
                    {countdown}
                  </div>
                </div>

                {onOpenProject && (
                  <button
                    type="button"
                    onClick={() => onOpenProject(project.id)}
                    className="px-3 py-2 rounded-xl border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-xs font-bold cursor-pointer"
                  >
                    Mở dự án
                  </button>
                )}

                {acked ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    Đã nắm thông tin
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyProjectId === project.id}
                    data-testid={`ack-launch-order-${project.id}`}
                    onClick={async () => {
                      setBusyProjectId(project.id);
                      await onAcknowledgeLaunchOrder(project.id);
                      setBusyProjectId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {busyProjectId === project.id ? 'Đang lưu...' : '✓ Tôi đã nắm thông tin'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
