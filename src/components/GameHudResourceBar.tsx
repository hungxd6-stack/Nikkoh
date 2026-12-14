import React from 'react';
import {
  Activity,
  BellDot,
  Building2,
  ClipboardCheck,
  Coins,
  Warehouse,
} from 'lucide-react';
import { MaterialRequisition, Project, UserAccount, WarehouseItem } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import { calculateProjectFinancials } from '../utils/calculations';
import {
  canViewFinancialProjectTotals,
  canViewProject,
  canViewSensitiveFinancials,
  isSiteSupervisor,
} from '../utils/permissions';
import { shouldShowProjectInActiveTab } from '../utils/questBoard';

export interface GameHudResourceBarProps {
  currentUser: UserAccount;
  projects: Project[];
  warehouseItems: WarehouseItem[];
  materialRequisitions: MaterialRequisition[];
  totalProjectsBadge: number;
  pendingProjectsBadge: number;
  bonusFundsBadge: number;
  onNavigate: (
    section: 'overview' | 'projects' | 'quest' | 'bonusFunds' | 'warehouse'
  ) => void;
}

export const GameHudResourceBar: React.FC<GameHudResourceBarProps> = ({
  currentUser,
  projects,
  warehouseItems,
  materialRequisitions,
  totalProjectsBadge,
  pendingProjectsBadge,
  bonusFundsBadge,
  onNavigate,
}) => {
  const visibleProjects = projects.filter((p) => canViewProject(p, currentUser));
  const activeProjects = projects.filter((p) =>
    shouldShowProjectInActiveTab(p, currentUser)
  );

  const showFinancial =
    canViewFinancialProjectTotals(currentUser) &&
    (canViewSensitiveFinancials(currentUser) ||
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'QS');
  const supervisor = isSiteSupervisor(currentUser);

  const totalActiveContract = activeProjects.reduce(
    (sum, p) => sum + calculateProjectFinancials(p).effectiveContractValue,
    0
  );
  const totalActiveSpent = activeProjects.reduce(
    (sum, p) => sum + calculateProjectFinancials(p).totalActualSpent,
    0
  );

  const activeRatioPct =
    visibleProjects.length > 0
      ? Math.min(100, Math.max(8, Math.round((activeProjects.length / visibleProjects.length) * 100)))
      : 0;

  const spendRatioPct =
    totalActiveContract > 0
      ? Math.min(100, Math.round((totalActiveSpent / totalActiveContract) * 100))
      : 0;

  const openReqsCount = materialRequisitions.filter(
    (r) => r.status === 'Chờ duyệt xuất kho'
  ).length;
  const lowStockCount = warehouseItems.filter(
    (w) => w.stockQuantity <= w.minStockThreshold
  ).length;
  const warehouseHealthPct =
    warehouseItems.length > 0
      ? Math.max(
          15,
          Math.round(
            ((warehouseItems.length - lowStockCount) / warehouseItems.length) * 100
          )
        )
      : 100;

  const myOpenSiteAdvances = activeProjects.reduce(
    (sum, p) =>
      sum +
      (p.siteAdvances ?? []).filter(
        (a) =>
          a.createdById === currentUser.id &&
          (a.status === 'DISBURSED_OPEN' || a.status === 'SETTLEMENT_SUBMITTED')
      ).length,
    0
  );
  const myPendingProposals = activeProjects.reduce(
    (sum, p) =>
      sum +
      (p.fieldPoProposals ?? []).filter(
        (prop) => prop.createdById === currentUser.id && prop.status === 'PENDING_PURCHASING'
      ).length,
    0
  );
  const totalPendingPos = activeProjects.reduce(
    (sum, p) =>
      sum +
      (p.purchaseOrders ?? []).filter((po) => po.status === 'DRAFT').length,
    0
  );

  const totalAlerts = totalProjectsBadge + pendingProjectsBadge + bonusFundsBadge;
  const alertBarPct = totalAlerts === 0 ? 100 : Math.min(100, Math.max(18, totalAlerts * 15));

  return (
    <div
      data-testid="game-hud-resource-bar"
      className="no-print bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-3 sm:px-6 py-2.5 shadow-[0_6px_18px_-12px_rgba(15,23,42,0.16)]"
    >
      <div className="max-w-[1440px] mx-auto grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Resource 1: Active Construction Sites */}
        <button
          type="button"
          onClick={() => onNavigate('projects')}
          className="group text-left rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 hover:border-emerald-300 px-3 py-2 shadow-[0_2px_0_#e2e8f0] active:translate-y-[1px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
              <span className="w-5 h-5 rounded-md bg-gradient-to-b from-emerald-400 to-teal-600 text-white inline-flex items-center justify-center shadow-xs shrink-0">
                <Building2 className="w-3 h-3" />
              </span>
              <span className="truncate">Công trình Active</span>
            </span>
            <span className="font-mono-tabular text-xs sm:text-sm font-extrabold text-slate-900 shrink-0">
              {activeProjects.length}/{visibleProjects.length}
            </span>
          </div>
          <div className="hud-track h-1.5 mt-2">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-500 to-cyan-500 transition-all duration-300"
              style={{ width: `${activeRatioPct}%` }}
            />
          </div>
        </button>

        {/* Resource 2: Contract Treasury OR Role Operations */}
        {showFinancial ? (
          <button
            type="button"
            onClick={() => onNavigate('overview')}
            className="group text-left rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 hover:border-indigo-300 px-3 py-2 shadow-[0_2px_0_#e2e8f0] active:translate-y-[1px] transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                <span className="w-5 h-5 rounded-md bg-gradient-to-b from-indigo-400 to-indigo-600 text-white inline-flex items-center justify-center shadow-xs shrink-0">
                  <Coins className="w-3 h-3" />
                </span>
                <span className="truncate">Giá trị HĐ</span>
              </span>
              <span className="font-mono-tabular text-xs font-extrabold text-indigo-950 truncate">
                {formatVND(totalActiveContract)}
              </span>
            </div>
            <div className="hud-track h-1.5 mt-2">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-blue-500 to-sky-400 transition-all duration-300"
                style={{ width: `${Math.max(8, spendRatioPct)}%` }}
              />
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="group text-left rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 hover:border-sky-300 px-3 py-2 shadow-[0_2px_0_#e2e8f0] active:translate-y-[1px] transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                <span className="w-5 h-5 rounded-md bg-gradient-to-b from-sky-400 to-blue-600 text-white inline-flex items-center justify-center shadow-xs shrink-0">
                  <Activity className="w-3 h-3" />
                </span>
                <span className="truncate">
                  {supervisor ? 'Tạm ứng & Đề xuất' : 'Đơn PO đang xử lý'}
                </span>
              </span>
              <span className="font-mono-tabular text-xs sm:text-sm font-extrabold text-slate-900 shrink-0">
                {supervisor
                  ? `${myOpenSiteAdvances + myPendingProposals} mục`
                  : `${totalPendingPos} PO`}
              </span>
            </div>
            <div className="hud-track h-1.5 mt-2">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 via-blue-500 to-indigo-500 transition-all duration-300"
                style={{
                  width: `${
                    supervisor
                      ? Math.min(100, Math.max(15, (myOpenSiteAdvances + myPendingProposals) * 20))
                      : Math.min(100, Math.max(15, totalPendingPos * 12))
                  }%`,
                }}
              />
            </div>
          </button>
        )}

        {/* Resource 3: Warehouse KCT */}
        <button
          type="button"
          onClick={() => onNavigate('warehouse')}
          className="group text-left rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 hover:border-amber-300 px-3 py-2 shadow-[0_2px_0_#e2e8f0] active:translate-y-[1px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
              <span className="w-5 h-5 rounded-md bg-gradient-to-b from-amber-400 to-amber-600 text-white inline-flex items-center justify-center shadow-xs shrink-0">
                <Warehouse className="w-3 h-3" />
              </span>
              <span className="truncate">Kho KCT</span>
            </span>
            <span className="font-mono-tabular text-xs font-extrabold text-slate-900 shrink-0">
              {warehouseItems.length} SKU
              {openReqsCount > 0 ? ` · ${openReqsCount} xuất` : ''}
            </span>
          </div>
          <div className="hud-track h-1.5 mt-2">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-400 to-amber-500 transition-all duration-300"
              style={{ width: `${warehouseHealthPct}%` }}
            />
          </div>
        </button>

        {/* Resource 4: My Action Queue */}
        <button
          type="button"
          onClick={() =>
            onNavigate(
              pendingProjectsBadge > 0 && totalProjectsBadge === 0
                ? 'quest'
                : bonusFundsBadge > 0 && totalProjectsBadge === 0
                ? 'bonusFunds'
                : 'projects'
            )
          }
          className={`group text-left rounded-xl border px-3 py-2 shadow-[0_2px_0_#e2e8f0] active:translate-y-[1px] transition-all cursor-pointer ${
            totalAlerts > 0
              ? 'border-rose-200 bg-gradient-to-b from-rose-50/80 to-white hover:border-rose-300'
              : 'border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              <span
                className={`w-5 h-5 rounded-md text-white inline-flex items-center justify-center shadow-xs shrink-0 ${
                  totalAlerts > 0
                    ? 'bg-gradient-to-b from-rose-400 to-rose-600'
                    : 'bg-gradient-to-b from-emerald-400 to-emerald-600'
                }`}
              >
                {totalAlerts > 0 ? (
                  <BellDot className="w-3 h-3" />
                ) : (
                  <ClipboardCheck className="w-3 h-3" />
                )}
              </span>
              <span className="truncate">Việc cần xử lý</span>
            </span>
            <span
              className={`font-mono-tabular text-xs sm:text-sm font-extrabold shrink-0 ${
                totalAlerts > 0 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              {totalAlerts > 0 ? `${totalAlerts} việc` : 'Sạch việc'}
            </span>
          </div>
          <div className="hud-track h-1.5 mt-2">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                totalAlerts > 0
                  ? 'bg-gradient-to-r from-rose-500 via-orange-500 to-amber-400'
                  : 'bg-gradient-to-r from-emerald-400 to-teal-500'
              }`}
              style={{ width: `${alertBarPct}%` }}
            />
          </div>
        </button>
      </div>
    </div>
  );
};
