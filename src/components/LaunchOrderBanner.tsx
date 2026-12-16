import React from 'react';
import { CheckCircle2, FolderOpen, Rocket } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { shouldUserSeeLaunchOrderBanner } from '../utils/contractWorkflow';
import { formatDateVN } from '../utils/formatters';

interface LaunchOrderBannerProps {
  projects: Project[];
  currentUser: UserAccount;
  onAcknowledgeLaunchOrder: (projectId: string) => void;
  onOpenProject?: (projectId: string) => void;
}

export const LaunchOrderBanner: React.FC<LaunchOrderBannerProps> = ({
  projects,
  currentUser,
  onAcknowledgeLaunchOrder,
  onOpenProject,
}) => {
  const activeProjects = projects.filter((p) =>
    shouldUserSeeLaunchOrderBanner(currentUser, p)
  );

  if (activeProjects.length === 0) return null;

  return (
    <div className="space-y-2.5 no-print" data-testid="launch-order-banner-stack">
      {activeProjects.map((project) => {
        const startDateDisplay = formatDateVN(project.startDate);
        const endDateDisplay = formatDateVN(project.endDate);

        return (
          <div
            key={project.id}
            data-testid={`launch-order-banner-${project.id}`}
            className="rounded-2xl border border-amber-300/90 bg-gradient-to-r from-amber-50/95 via-white to-orange-50/80 shadow-sm px-3.5 py-2.5 sm:px-4 sm:py-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-amber-400 to-orange-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Rocket className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-600 text-white shrink-0">
                      Lệnh khởi công
                    </span>
                    <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                      {project.name}
                    </h4>
                    <span className="text-[11px] font-mono-tabular font-bold text-slate-500 shrink-0">
                      ({project.code})
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-700 leading-snug space-y-0.5">
                    <div>
                      <span className="font-semibold text-slate-500">Ngày bắt đầu: </span>
                      <span className="font-mono-tabular font-extrabold text-slate-900">
                        {startDateDisplay}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">Ngày kết thúc: </span>
                      <span className="font-mono-tabular font-extrabold text-slate-900">
                        {endDateDisplay}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onOpenProject && (
                  <button
                    type="button"
                    data-testid={`launch-open-project-btn-${project.id}`}
                    onClick={() => onOpenProject(project.id)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Mở dự án</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid={`launch-ack-btn-${project.id}`}
                  onClick={() => onAcknowledgeLaunchOrder(project.id)}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer whitespace-nowrap transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Đã nắm thông tin</span>
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
