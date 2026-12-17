import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  Package,
  Pencil,
  Save,
  Truck,
  X,
} from 'lucide-react';
import {
  ClientPaymentTerms,
  ClientSettlementDeduction,
  PaymentDateSource,
  Project,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateClientPaymentSchedule,
  canEditClientPaymentTerms,
  canEditClientSettlementValues,
  formatIsoDateVn,
  resolveClientPaymentExpectedDates,
  UpdateClientPaymentTermsPayload,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { formatVND } from '../utils/formatters';
import { ContractPaymentTermsFields } from './ContractPaymentTermsFields';

interface TacticalOverviewDrawerProps {
  project: Project;
  currentUser: UserAccount;
  avgProgress: number;
  onJumpToClientCashflow?: () => void;
  onJumpToSchedule?: () => void;
  onJumpToPurchaseOrders?: () => void;
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

function getDrawerSourceBadgeClass(source?: PaymentDateSource): string {
  if (source === 'CONTRACT_DATE' || source === 'CONTRACT_OFFSET') {
    return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40';
  }
  if (source === 'MANUAL') {
    return 'bg-slate-600/50 text-slate-200 border-slate-400/40';
  }
  return 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40';
}

function daysBetweenTodayAndIso(targetIso?: string): number | null {
  if (!targetIso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(targetIso.trim());
  if (!match) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

function getCountdownBarVisual(daysLeft: number | null, received: boolean): {
  pct: number;
  gradient: string;
  badgeText: string;
  badgeClass: string;
} {
  if (received) {
    return {
      pct: 100,
      gradient: 'linear-gradient(90deg, #10b981 0%, #34d399 100%)',
      badgeText: 'Đã thu tiền',
      badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    };
  }
  if (daysLeft === null) {
    return {
      pct: 20,
      gradient: 'linear-gradient(90deg, #64748b 0%, #94a3b8 100%)',
      badgeText: 'Chưa đặt mốc ngày',
      badgeClass: 'bg-slate-700/80 text-slate-300 border-slate-500/40',
    };
  }
  if (daysLeft < 0) {
    return {
      pct: 100,
      gradient: 'linear-gradient(90deg, #10b981 0%, #f59e0b 45%, #ef4444 100%)',
      badgeText: `Trễ hạn ${Math.abs(daysLeft)} ngày`,
      badgeClass: 'bg-rose-500/25 text-rose-200 border-rose-400/50',
    };
  }
  if (daysLeft <= 7) {
    return {
      pct: Math.min(96, Math.max(72, 100 - daysLeft * 3)),
      gradient: 'linear-gradient(90deg, #10b981 0%, #f59e0b 55%, #ef4444 100%)',
      badgeText: daysLeft === 0 ? 'Đến hạn hôm nay' : `Còn ${daysLeft} ngày`,
      badgeClass: 'bg-amber-500/25 text-amber-200 border-amber-400/50',
    };
  }
  const pct = Math.min(82, Math.max(22, Math.round(100 - Math.min(60, daysLeft) * 1.2)));
  return {
    pct,
    gradient: 'linear-gradient(90deg, #10b981 0%, #22c55e 60%, #f59e0b 100%)',
    badgeText: `Còn ${daysLeft} ngày`,
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
  };
}

export const TacticalOverviewDrawer: React.FC<TacticalOverviewDrawerProps> = ({
  project,
  currentUser,
  avgProgress,
  onJumpToClientCashflow,
  onJumpToSchedule,
  onJumpToPurchaseOrders,
  onUpdateClientPaymentTerms,
}) => {
  const [open, setOpen] = useState(false);
  const swipeStartXRef = useRef<number | null>(null);
  const swipeStartYRef = useRef<number | null>(null);

  const isFieldRole =
    currentUser.role === 'SITE_SUPERVISOR' || currentUser.role === 'PURCHASING';

  const paymentSchedule = useMemo(
    () => calculateClientPaymentSchedule(project),
    [project]
  );

  const canEditTerms =
    Boolean(onUpdateClientPaymentTerms) &&
    canEditClientPaymentTerms(currentUser, project);
  const canEditSettlement = canEditClientSettlementValues(currentUser, project);

  const [showTermsModal, setShowTermsModal] = useState(false);
  const [draftTerms, setDraftTerms] = useState<ClientPaymentTerms>(paymentSchedule.terms);
  const [draftWarrantyMonths, setDraftWarrantyMonths] = useState<number>(
    project.warrantyDurationMonths ?? 12
  );
  const [draftWarrantyRetentionPct, setDraftWarrantyRetentionPct] = useState<number>(
    project.warrantyRetentionPercent ?? 5
  );
  const [draftDeductions, setDraftDeductions] = useState<ClientSettlementDeduction[]>(
    paymentSchedule.settlementDeductions ?? []
  );
  const [termsError, setTermsError] = useState('');
  const [isSavingTerms, setIsSavingTerms] = useState(false);

  const openQuickTermsModal = () => {
    if (!canEditTerms) return;
    setDraftTerms({ ...paymentSchedule.terms });
    setDraftWarrantyMonths(project.warrantyDurationMonths ?? 12);
    setDraftWarrantyRetentionPct(project.warrantyRetentionPercent ?? 5);
    setDraftDeductions([...(paymentSchedule.settlementDeductions ?? [])]);
    setTermsError('');
    setShowTermsModal(true);
  };

  const handleQuickTermsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateClientPaymentTerms) return;
    const validation = validateClientPaymentTerms(draftTerms, draftWarrantyRetentionPct);
    if (!validation.isValid) {
      setTermsError(validation.error || 'Điều khoản thanh toán chưa hợp lệ.');
      return;
    }
    setTermsError('');
    setIsSavingTerms(true);
    try {
      const res = await onUpdateClientPaymentTerms(project.id, {
        terms: draftTerms,
        warrantyDurationMonths: draftWarrantyMonths,
        warrantyRetentionPercent: draftWarrantyRetentionPct,
        settlementDeductions: draftDeductions,
      });
      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        setTermsError(res.error || 'Chưa lưu được điều khoản thanh toán.');
        return;
      }
      setShowTermsModal(false);
    } finally {
      setIsSavingTerms(false);
    }
  };

  const draftResolvedExpectedDates = useMemo(
    () =>
      resolveClientPaymentExpectedDates({
        ...project,
        clientPaymentTerms: draftTerms,
      }),
    [project, draftTerms]
  );

  // Touch swipe from left screen edge (<= 28px) to open, or swipe left to close
  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (showTermsModal) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!open && t.clientX <= 28) {
        swipeStartXRef.current = t.clientX;
        swipeStartYRef.current = t.clientY;
      } else if (open) {
        swipeStartXRef.current = t.clientX;
        swipeStartYRef.current = t.clientY;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (showTermsModal) return;
      if (swipeStartXRef.current === null || swipeStartYRef.current === null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - swipeStartXRef.current;
      const dy = Math.abs(t.clientY - swipeStartYRef.current);
      swipeStartXRef.current = null;
      swipeStartYRef.current = null;
      if (dy > 60) return;
      if (!open && dx > 48) {
        setOpen(true);
      } else if (open && dx < -56) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showTermsModal) {
          setShowTermsModal(false);
        } else if (open) {
          setOpen(false);
        }
      }
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, showTermsModal]);

  const fieldMetrics = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const tasks = project.scheduleTasks ?? [];
    let inProgressCount = 0;
    let delayedCount = 0;

    tasks.forEach((t) => {
      const pct = Math.max(0, Math.min(100, Number(t.actualProgress ?? 0)));
      const endIso = (t.plannedEnd || '').slice(0, 10);
      const startIso = (t.plannedStart || '').slice(0, 10);
      if (pct < 100 && endIso && endIso < todayStr) {
        delayedCount += 1;
      } else if (pct < 100 && ((startIso && startIso <= todayStr) || pct > 0)) {
        inProgressCount += 1;
      }
    });

    const activePos = (project.purchaseOrders ?? []).filter(
      (po) => po.status !== 'CANCELLED'
    );
    const pendingDeliveryPos = activePos.filter((po) => {
      const hasApproved = Boolean(po.directorApproval) || po.status === 'COMPLETED';
      const allPaid =
        (po.installments ?? []).length > 0 &&
        (po.installments ?? []).every((i) => i.isPaid);
      return hasApproved && !allPaid;
    });
    const waitingApprovalPos = activePos.filter(
      (po) => !po.directorApproval && po.status !== 'COMPLETED'
    );
    const pendingMaterials = (project.materials ?? []).filter(
      (m) => m.status !== 'Đã tới công trường'
    ).length;

    return {
      totalTasks: tasks.length,
      inProgressCount,
      delayedCount,
      pendingDeliveryPos,
      waitingApprovalPosCount: waitingApprovalPos.length,
      pendingMaterials,
    };
  }, [project]);

  const safeProgress = Math.max(0, Math.min(100, Math.round(avgProgress || 0)));

  return (
    <>
      {/* Left-edge collapsed tactile pull handle */}
      <button
        type="button"
        data-testid="tactical-overview-drawer-handle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Thu gọn Overview' : 'Mở ngăn kéo Overview'}
        title="Overview"
        className={`no-print fixed left-0 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center justify-center gap-1 py-3 px-1.5 rounded-r-2xl border-y-2 border-r-2 shadow-xl backdrop-blur-md cursor-pointer transition-all ${
          open
            ? 'bg-amber-500/95 border-amber-200 text-white translate-x-0 opacity-0 pointer-events-none'
            : 'bg-slate-900/90 hover:bg-slate-800 border-blue-300/60 text-white'
        }`}
      >
        <ChevronRight className="w-4 h-4 text-cyan-300 shrink-0" />
        <span
          className="text-[10px] font-extrabold uppercase tracking-widest text-blue-100"
          style={{ writingMode: 'vertical-rl' }}
        >
          Overview
        </span>
      </button>

      {/* Backdrop when open */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          className="no-print fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[1px]"
          aria-hidden="true"
        />
      )}

      {/* Slide-out semi-transparent Game-HUD Overview Drawer */}
      <aside
        data-testid="tactical-overview-drawer"
        aria-label="Ngăn kéo tổng quan dự án"
        className={`no-print fixed top-0 left-0 bottom-0 z-50 w-[86vw] max-w-[360px] bg-slate-900/92 backdrop-blur-md text-white border-r-2 border-blue-300/35 shadow-2xl flex flex-col transition-transform duration-250 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Drawer Header */}
        <div className="px-4 py-3.5 border-b border-white/15 flex items-center justify-between gap-2 bg-slate-950/45">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-cyan-300">
              HUD Overview
            </p>
            <h3 className="text-sm font-extrabold text-white truncate">
              {project.name}
            </h3>
            <p className="text-[11px] font-mono-tabular text-slate-300 font-bold">
              {project.code}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Đóng ngăn kéo Overview"
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Overall / Construction Progress Card (Shown for all roles) */}
          <div className="rounded-2xl bg-white/8 border border-white/15 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-blue-200 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                <span>{isFieldRole ? 'Tiến độ thi công' : 'Tiến độ tổng thể dự án'}</span>
              </span>
              <span className="text-lg font-mono-tabular font-black text-cyan-300">
                {safeProgress}%
              </span>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-800 border border-white/15 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${safeProgress}%`,
                  background:
                    safeProgress >= 80
                      ? 'linear-gradient(90deg, #10b981 0%, #34d399 100%)'
                      : 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 60%, #22d3ee 100%)',
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-300 font-mono-tabular">
              <span>{formatIsoDateVn(project.startDate)}</span>
              <span>{formatIsoDateVn(project.endDate)}</span>
            </div>
          </div>

          {/* ROLE BRANCH 1: SITE_SUPERVISOR & PURCHASING -> 3 lightweight field metrics */}
          {isFieldRole ? (
            <div className="space-y-3">
              {/* Metric 2: In-progress / Delayed tasks today */}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onJumpToSchedule?.();
                }}
                className="w-full text-left rounded-2xl bg-white/8 hover:bg-white/12 border border-white/15 p-3.5 space-y-2 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-blue-100 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>Hạng mục hôm nay</span>
                  </span>
                  <span className="text-[11px] font-mono-tabular text-slate-300">
                    {fieldMetrics.totalTasks} đầu mục
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-sky-500/15 border border-sky-400/30 px-3 py-2">
                    <p className="text-[10px] font-bold text-sky-200 uppercase">Đang thi công</p>
                    <p className="text-lg font-mono-tabular font-black text-white mt-0.5">
                      {fieldMetrics.inProgressCount}
                    </p>
                  </div>
                  <div
                    className={`rounded-xl px-3 py-2 border ${
                      fieldMetrics.delayedCount > 0
                        ? 'bg-rose-500/20 border-rose-400/45'
                        : 'bg-emerald-500/15 border-emerald-400/30'
                    }`}
                  >
                    <p
                      className={`text-[10px] font-bold uppercase ${
                        fieldMetrics.delayedCount > 0 ? 'text-rose-200' : 'text-emerald-200'
                      }`}
                    >
                      Trễ hạn
                    </p>
                    <p className="text-lg font-mono-tabular font-black text-white mt-0.5 flex items-center gap-1">
                      {fieldMetrics.delayedCount > 0 && (
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <span>{fieldMetrics.delayedCount}</span>
                    </p>
                  </div>
                </div>
              </button>

              {/* Metric 3: Material / PO delivery status */}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onJumpToPurchaseOrders?.();
                }}
                className="w-full text-left rounded-2xl bg-white/8 hover:bg-white/12 border border-white/15 p-3.5 space-y-2.5 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-blue-100 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                    <span>Vật tư / PO sắp giao</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-mono-tabular font-bold">
                    {fieldMetrics.pendingDeliveryPos.length} PO đang giao
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>Vật tư / Mẫu chờ duyệt</span>
                    </span>
                    <span className="font-mono-tabular font-extrabold text-amber-300">
                      {fieldMetrics.pendingMaterials}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-200">
                    <span>PO đang chờ phê duyệt</span>
                    <span className="font-mono-tabular font-extrabold text-sky-300">
                      {fieldMetrics.waitingApprovalPosCount}
                    </span>
                  </div>
                </div>
                {fieldMetrics.pendingDeliveryPos.length > 0 && (
                  <div className="pt-1 border-t border-white/10 space-y-1">
                    {fieldMetrics.pendingDeliveryPos.slice(0, 3).map((po) => (
                      <div
                        key={po.id}
                        className="flex items-center justify-between gap-2 text-[11px] text-slate-200"
                      >
                        <span className="truncate font-semibold">{po.partnerName}</span>
                        <span className="font-mono-tabular text-cyan-300 shrink-0">
                          {po.poNumber}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </button>
            </div>
          ) : (
            /* ROLE BRANCH 2: DIRECTOR, PROJECT_DIRECTOR, PM, ACCOUNTANT -> Client Payment Milestones */
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 shrink-0" />
                  <span>Các đợt Thu tiền CĐT</span>
                </span>
                <div className="flex items-center gap-2">
                  {canEditTerms && (
                    <button
                      type="button"
                      data-testid="drawer-edit-payment-terms-btn"
                      onClick={openQuickTermsModal}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200 hover:text-amber-100 cursor-pointer"
                      title="Điều chỉnh Điều khoản & Mốc ngày thanh toán"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Sửa mốc</span>
                    </button>
                  )}
                  {onJumpToClientCashflow && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onJumpToClientCashflow();
                      }}
                      className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                    >
                      Chi tiết
                    </button>
                  )}
                </div>
              </div>

              {paymentSchedule.stages.map((stageRow) => {
                const isNa =
                  Boolean(stageRow.isNotApplicable) ||
                  (stageRow.percent <= 0 && !stageRow.received);

                if (isNa) {
                  return (
                    <div
                      key={stageRow.stage}
                      role={canEditTerms ? 'button' : undefined}
                      tabIndex={canEditTerms ? 0 : undefined}
                      onClick={canEditTerms ? openQuickTermsModal : undefined}
                      onKeyDown={
                        canEditTerms
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openQuickTermsModal();
                              }
                            }
                          : undefined
                      }
                      className={`rounded-2xl bg-white/5 border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                        canEditTerms
                          ? 'hover:bg-white/10 hover:border-cyan-300/35 cursor-pointer group'
                          : ''
                      }`}
                    >
                      <span className="text-xs font-bold text-slate-300 truncate flex items-center gap-1.5">
                        <span className="truncate">{stageRow.label}</span>
                        {canEditTerms && (
                          <Pencil className="w-3 h-3 text-slate-500 group-hover:text-cyan-300 shrink-0 transition-colors" />
                        )}
                      </span>
                      <span
                        data-testid={`drawer-stage-na-${stageRow.stage}`}
                        className="shrink-0 px-2.5 py-0.5 rounded-lg border border-slate-500/40 bg-slate-800/80 text-slate-300 text-[11px] font-mono-tabular font-extrabold"
                      >
                        N/A
                      </span>
                    </div>
                  );
                }

                const daysLeft = daysBetweenTodayAndIso(stageRow.expectedDate);
                const visual = getCountdownBarVisual(daysLeft, stageRow.received);

                return (
                  <div
                    key={stageRow.stage}
                    role={canEditTerms ? 'button' : undefined}
                    tabIndex={canEditTerms ? 0 : undefined}
                    onClick={canEditTerms ? openQuickTermsModal : undefined}
                    onKeyDown={
                      canEditTerms
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openQuickTermsModal();
                            }
                          }
                        : undefined
                    }
                    title={
                      canEditTerms
                        ? `${stageRow.expectedDateHint || 'Mốc dự kiến'} — Bấm để điều chỉnh điều khoản & ngày thanh toán`
                        : stageRow.expectedDateHint
                    }
                    className={`rounded-2xl bg-white/8 border border-white/15 p-3 space-y-2 transition-colors ${
                      canEditTerms
                        ? 'hover:bg-white/14 hover:border-cyan-300/45 cursor-pointer group'
                        : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-white truncate flex items-center gap-1.5">
                          <span className="truncate">
                            {stageRow.label}{' '}
                            <span className="text-cyan-300 font-mono-tabular">
                              ({stageRow.percent}%)
                            </span>
                          </span>
                          {canEditTerms && (
                            <Pencil className="w-3 h-3 text-slate-400 group-hover:text-cyan-300 shrink-0 transition-colors" />
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] font-mono-tabular text-slate-300">
                            Dự kiến:{' '}
                            <strong className="text-white">
                              {formatIsoDateVn(stageRow.expectedDate)}
                            </strong>
                          </span>
                          {stageRow.expectedDate && stageRow.expectedDateSourceLabel && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[9px] font-bold leading-none ${getDrawerSourceBadgeClass(
                                stageRow.expectedDateSource
                              )}`}
                            >
                              {stageRow.expectedDateSourceLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-lg border text-[10px] font-extrabold whitespace-nowrap inline-flex items-center gap-1 ${visual.badgeClass}`}
                      >
                        {stageRow.received && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                        <span>{visual.badgeText}</span>
                      </span>
                    </div>

                    {/* Smooth Countdown Gradient Bar */}
                    <div className="h-2.5 w-full rounded-full bg-slate-800 border border-white/15 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${visual.pct}%`,
                          background: visual.gradient,
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                      <span className="text-slate-300">
                        Dự kiến: <strong className="text-white">{formatVND(stageRow.expectedAmount)}</strong>
                      </span>
                      {stageRow.received && (
                        <span className="text-emerald-300 font-bold">
                          Đã thu: {formatVND(stageRow.actualAmount)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Collapse */}
        <div className="px-4 py-2.5 border-t border-white/15 bg-slate-950/45 flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Thu gọn</span>
          </button>
        </div>
      </aside>

      {/* Quick Modal: Điều chỉnh Điều khoản & Mốc ngày Thanh toán (opened directly from Overview Drawer) */}
      {showTermsModal && (
        <div className="no-print fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="drawer-edit-payment-terms-title"
            data-testid="drawer-edit-payment-terms-modal"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div>
                <h4 id="drawer-edit-payment-terms-title" className="text-sm font-bold">
                  Điều chỉnh Điều khoản Thanh toán &amp; Mốc ngày dự kiến
                </h4>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {project.code} — {project.name} · HĐ hiệu lực:{' '}
                  {formatVND(paymentSchedule.effectiveContractValue)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Đóng hộp thoại điều chỉnh điều khoản"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleQuickTermsSubmit} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                <ContractPaymentTermsFields
                  idPrefix="drawer-terms"
                  contractValue={paymentSchedule.originalContractValue}
                  terms={draftTerms}
                  warrantyDurationMonths={draftWarrantyMonths}
                  warrantyRetentionPercent={draftWarrantyRetentionPct}
                  referenceHandoverDate={project.completedDate || project.endDate}
                  showSettlementReconciliation={true}
                  canEditSettlement={canEditSettlement}
                  settlementDeductions={draftDeductions}
                  onChangeSettlementDeductions={setDraftDeductions}
                  priorCollectedStages={{
                    advance1Received: Boolean(paymentSchedule.stages[0]?.received),
                    advance1Actual: paymentSchedule.stages[0]?.actualAmount ?? 0,
                    payment2Received: Boolean(paymentSchedule.stages[1]?.received),
                    payment2Actual: paymentSchedule.stages[1]?.actualAmount ?? 0,
                  }}
                  resolvedExpectedDates={draftResolvedExpectedDates}
                  onChangeTerms={setDraftTerms}
                  onChangeWarrantyDurationMonths={setDraftWarrantyMonths}
                  onChangeWarrantyRetentionPercent={setDraftWarrantyRetentionPct}
                />
                {termsError && (
                  <p className="text-xs text-rose-700 font-medium">{termsError}</p>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0 text-xs">
                <button
                  type="button"
                  disabled={isSavingTerms}
                  onClick={() => setShowTermsModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingTerms}
                  data-testid="drawer-save-payment-terms-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isSavingTerms ? 'Đang lưu...' : 'Lưu điều khoản thanh toán'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
