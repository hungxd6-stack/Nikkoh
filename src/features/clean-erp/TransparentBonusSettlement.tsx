import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { PenaltyAdjustmentPanel } from '../../components/PenaltyAdjustmentPanel';
import { resolveBonusCompletionDate } from '../../utils/bonusCompletionDate';
import {
  Project,
  ProjectBonusShareItem,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateBonusDistribution,
  calculateProjectFinancials,
} from '../../utils/calculations';
import {
  canConfirmBonusSettlementPayout,
  isBonusMemberTncnConfirmed,
  isProjectBonusSettled,
  resolveBonusSettlementForDisplay,
} from '../../utils/bonusSettlement';
import { formatDateVN, formatVND } from '../../utils/formatters';

export interface TransparentBonusSettlementProps {
  project: Project;
  users: UserAccount[];
  currentUser: UserAccount;
  onUpdateBonusShares?: (
    projectId: string,
    shares: ProjectBonusShareItem[],
    reservePercent: number,
    reason: string
  ) => void;
  onOpenBonusShareEditor?: () => void;
  onCompleteProjectHandover?: (
    projectId: string,
    options?: { exceptionReason?: string; bypassedConditions?: string[] }
  ) => void;
  onRecalculateBonusSettlement?: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateBonusMemberTncn?: (
    projectId: string,
    slotKey: string,
    tncnPercent: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectAdjustPenalty?: (
    projectId: string,
    amount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onProposePenaltyAdjustment?: (
    projectId: string,
    proposedAmount: number,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewPenaltyProposal?: (
    projectId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNote?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateHandoverDate?: (projectId: string, handoverDate: string) => void;
}

interface ApprovedLockMeta {
  approvedByName: string;
  approvedAt: string;
  totalPool: number;
}

function getLockStorageKey(projectId: string): string {
  return `nikkoh_director_bonus_approved_${projectId}`;
}

function loadDirectorLockMeta(project: Project, fallbackPool = 0): ApprovedLockMeta | null {
  if (project.bonusSettlement?.status === 'PAID') {
    return {
      approvedByName: project.bonusSettlement.paidByName || 'Giám đốc',
      approvedAt:
        project.bonusSettlement.paidAt ||
        project.bonusSettlement.generatedAt ||
        new Date().toISOString(),
      totalPool: fallbackPool,
    };
  }
  try {
    const raw = window.localStorage.getItem(getLockStorageKey(project.id));
    if (raw) {
      const parsed = JSON.parse(raw) as ApprovedLockMeta;
      if (parsed && parsed.approvedAt) return parsed;
    }
  } catch {
    // ignore storage error
  }
  return null;
}

export const TransparentBonusSettlement: React.FC<TransparentBonusSettlementProps> = ({
  project,
  users,
  currentUser,
  onUpdateBonusShares,
  onOpenBonusShareEditor,
  onCompleteProjectHandover,
  onRecalculateBonusSettlement,
  onUpdateBonusMemberTncn,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
  onUpdateHandoverDate,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const isProjectCompleted = isProjectBonusSettled(project);

  const financials = useMemo(() => calculateProjectFinancials(project), [project]);
  const bonusSummary = useMemo(
    () => calculateBonusDistribution(project, users),
    [project, users]
  );
  const payoutSettlement = useMemo(
    () => resolveBonusSettlementForDisplay(project, users),
    [project, users]
  );
  const settlementBySlot = useMemo(() => {
    const map = new Map(payoutSettlement.rows.map((row) => [row.slotKey, row]));
    return map;
  }, [payoutSettlement.rows]);
  const canEditTncn =
    canConfirmBonusSettlementPayout(currentUser) &&
    payoutSettlement.status !== 'PAID' &&
    Boolean(onUpdateBonusMemberTncn);

  const [directorLock, setDirectorLock] = useState<ApprovedLockMeta | null>(() =>
    loadDirectorLockMeta(project, bonusSummary.activeDistributablePool)
  );
  const [editingShares, setEditingShares] = useState(false);
  const [draftShareMap, setDraftShareMap] = useState<Record<string, string>>({});
  const [approving, setApproving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tncnDrafts, setTncnDrafts] = useState<Record<string, string>>({});
  const completion = resolveBonusCompletionDate(project);
  const [completionDateDraft, setCompletionDateDraft] = useState(
    project.completedDate || completion.date || ''
  );
  const bonusPaid = project.bonusSettlement?.status === 'PAID';

  useEffect(() => {
    setCompletionDateDraft(project.completedDate || completion.date || '');
  }, [project.completedDate, completion.date]);

  useEffect(() => {
    setDirectorLock(loadDirectorLockMeta(project, bonusSummary.activeDistributablePool));
  }, [project, bonusSummary.activeDistributablePool]);

  const editableRows = useMemo(
    () => bonusSummary.rows.filter((r) => !r.isDeparted),
    [bonusSummary.rows]
  );

  const isLocked = Boolean(directorLock);

  const startInlineShareEdit = () => {
    const map: Record<string, string> = {};
    for (const row of editableRows) {
      map[row.slotKey] = String(Math.round(row.sharePercentOfPool * 100) / 100);
    }
    setDraftShareMap(map);
    setEditingShares(true);
    setFeedback(null);
  };

  const draftSumPercent = useMemo(() => {
    if (!editingShares) {
      return Math.round(
        editableRows.reduce((s, r) => s + r.sharePercentOfPool, 0) * 100
      ) / 100;
    }
    const sum = editableRows.reduce((s, r) => {
      const n = Number(draftShareMap[r.slotKey] ?? r.sharePercentOfPool);
      return s + (Number.isFinite(n) ? n : 0);
    }, 0);
    return Math.round(sum * 100) / 100;
  }, [editingShares, editableRows, draftShareMap]);

  const handleSaveInlineShares = () => {
    if (!isSuperAdmin || !onUpdateBonusShares) return;
    if (Math.abs(draftSumPercent - 100) > 0.05) {
      setFeedback({
        type: 'err',
        text: `Tổng tỷ lệ % phân bổ phải bằng đúng 100% (hiện tại: ${draftSumPercent}%).`,
      });
      return;
    }

    let reservePercent = 0;
    const shares: ProjectBonusShareItem[] = [];
    for (const row of editableRows) {
      const pct = Math.max(0, Number(draftShareMap[row.slotKey] ?? row.sharePercentOfPool) || 0);
      if (row.slotKey === 'RESERVE' || row.roleId === 'RESERVE') {
        reservePercent = pct;
      } else if (row.userId) {
        shares.push({
          userId: row.userId,
          role: row.roleId ?? 'PM',
          sharePercent: pct,
        });
      }
    }

    onUpdateBonusShares(
      project.id,
      shares,
      reservePercent,
      'Giám đốc điều chỉnh tỷ lệ % chia thưởng quyết toán dự án'
    );
    setEditingShares(false);
    setFeedback({
      type: 'ok',
      text: 'Đã cập nhật tỷ lệ % chia thưởng cho đội ngũ dự án.',
    });
  };

  const handleDirectorFinalApproveBonus = async () => {
    if (!isSuperAdmin) return;
    if (editingShares) {
      if (Math.abs(draftSumPercent - 100) > 0.05) {
        setFeedback({
          type: 'err',
          text: `Vui lòng chỉnh tổng tỷ lệ % bằng đúng 100% trước khi phê duyệt chốt thưởng (hiện tại: ${draftSumPercent}%).`,
        });
        return;
      }
      handleSaveInlineShares();
    }

    setApproving(true);
    setFeedback(null);
    try {
      if (!isProjectCompleted && onCompleteProjectHandover) {
        onCompleteProjectHandover(project.id, {
          exceptionReason: 'Giám đốc phê duyệt chốt quyết toán & khóa cứng bảng thưởng team dự án',
        });
      }
      if (onRecalculateBonusSettlement) {
        await onRecalculateBonusSettlement(project.id);
      }

      const meta: ApprovedLockMeta = {
        approvedByName: currentUser.name,
        approvedAt: new Date().toISOString(),
        totalPool: bonusSummary.activeDistributablePool,
      };
      try {
        window.localStorage.setItem(getLockStorageKey(project.id), JSON.stringify(meta));
      } catch {
        // ignore quota error
      }
      setDirectorLock(meta);
      setEditingShares(false);
      setFeedback({
        type: 'ok',
        text: `Giám đốc ${currentUser.name} đã Phê duyệt & Khóa cứng Bảng Quyết Toán Thưởng dự án ${project.code}. Toàn bộ đội ngũ dự án nay có thể xem minh bạch.`,
      });
    } finally {
      setApproving(false);
    }
  };

  return (
    <div
      data-testid="transparent-bonus-settlement"
      className="space-y-4"
    >
      {/* HEADER BANNER */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                Bảng Minh Bạch Quyết Toán & Chia Thưởng Team Dự Án — {project.code}
              </h2>
              <p className="text-xs text-slate-500">
                Doanh thu trước VAT · Thưởng team trừ trước TNDN {financials.corporateTaxRate}% · TNCN do kế toán điền tay khi chi thưởng
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isLocked ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>
                  Đã khóa cứng bởi {directorLock?.approvedByName} (
                  {formatDateVN(directorLock?.approvedAt.slice(0, 10) || '')})
                </span>
              </span>
            ) : isSuperAdmin ? (
              <>
                {!editingShares && onUpdateBonusShares && (
                  <button
                    type="button"
                    onClick={startInlineShareEdit}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold whitespace-nowrap cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Chỉnh tỷ lệ % chia</span>
                  </button>
                )}
                {!onUpdateBonusShares && onOpenBonusShareEditor && (
                  <button
                    type="button"
                    onClick={onOpenBonusShareEditor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold whitespace-nowrap cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Chỉnh tỷ lệ % chia</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="director-approve-lock-bonus-btn"
                  disabled={approving}
                  onClick={() => void handleDirectorFinalApproveBonus()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Giám đốc Phê Duyệt Chốt Thưởng</span>
                </button>
              </>
            ) : (
              <span className="text-xs font-bold text-slate-600">
                Chế độ xem minh bạch (Chỉ Giám đốc mới được chỉnh % và chốt thưởng)
              </span>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`px-5 py-2.5 border-b text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* PART 1: QUYẾT TOÁN TÀI CHÍNH MINH BẠCH (CHƯA VAT · 3 NHÓM CHI PHÍ · TNDN · LỢI NHUẬN RÒNG) */}
        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">
                1. Bảng Quyết Toán Doanh Thu, Chi Phí & Lợi Nhuận Ròng (Chưa VAT)
              </span>
              <span className="text-[11px] font-semibold text-slate-500">
                Đơn vị: VNĐ
              </span>
            </div>
            <table className="w-full table-fixed border-collapse text-xs">
              <tbody className="divide-y divide-slate-200">
                <tr className="bg-blue-50/40">
                  <td className="w-[68%] px-4 py-2.5 font-bold text-slate-900">
                    Doanh thu Quyết toán CĐT (Chưa VAT đầu ra {financials.clientVatRatePercent}%)
                  </td>
                  <td className="w-[32%] px-4 py-2.5 text-right font-extrabold text-blue-900 tabular-nums">
                    {formatVND(financials.netRevenue)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2 text-slate-700 pl-7">
                    (a) Giá vốn thi công trực tiếp — PO, Thầu phụ, Vật tư, Nhân công (Chưa VAT)
                  </td>
                  <td className="px-4 py-2 text-right font-semibold text-slate-900 tabular-nums">
                    -{formatVND(financials.netDirectConstructionCost)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2 text-slate-700 pl-7">
                    (b) Chi phí tài chính — Lãi vay & Phí ngân hàng (Chưa VAT)
                  </td>
                  <td className="px-4 py-2 text-right font-semibold text-slate-900 tabular-nums">
                    -{formatVND(financials.netFinancialCost)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2 text-slate-700 pl-7">
                    (c) Chi phí quản lý, Ngoại giao, Hóa đơn & Phân bổ (Chưa VAT)
                  </td>
                  <td className="px-4 py-2 text-right font-semibold text-slate-900 tabular-nums">
                    -{formatVND(financials.netManagementAndSalesCost)}
                  </td>
                </tr>
                <tr className="bg-slate-50/70">
                  <td className="px-4 py-2.5 font-bold text-slate-900">
                    Tổng Chi phí Dự án (Chưa VAT = a + b + c)
                  </td>
                  <td className="px-4 py-2.5 text-right font-extrabold text-slate-900 tabular-nums">
                    -{formatVND(financials.netEffectiveTotalCost)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">
                    Lợi nhuận trước thưởng team
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                    {formatVND(financials.profitBeforeBonus)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-700">
                    Chi phí thưởng team (quỹ thưởng − phạt)
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-amber-800 tabular-nums">
                    -{formatVND(financials.teamBonusCost)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">
                    Lợi nhuận trước thuế TNDN (EBT)
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                    {formatVND(financials.profitBeforeTax)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-700">
                    Thuế Thu nhập Doanh nghiệp (TNDN {financials.corporateTaxRate}%)
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-rose-700 tabular-nums">
                    -{formatVND(financials.corporateTaxAmount)}
                  </td>
                </tr>
                <tr className="bg-emerald-50/70">
                  <td className="px-4 py-3 font-extrabold text-emerald-950">
                    LỢI NHUẬN RÒNG SAU THUẾ ({financials.netProfitMargin.toFixed(1)}% / Doanh thu thuần)
                  </td>
                  <td
                    className={`px-4 py-3 text-right text-sm font-extrabold tabular-nums ${
                      financials.netProfitAfterTax >= 0 ? 'text-emerald-800' : 'text-rose-700'
                    }`}
                  >
                    {formatVND(financials.netProfitAfterTax)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* PART 2: CÔNG THỨC TÍNH QUỸ THƯỞNG TEAM DỰ ÁN */}
          <div className="lg:col-span-5 border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-blue-700" />
              <span className="text-xs font-bold text-slate-900">
                2. Công Thức Tính Quỹ Thưởng Team Dự Án
              </span>
            </div>
            <div className="p-4 space-y-3 text-xs flex-1">
              {bonusSummary.isRevenueBonusOverride ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-1">
                  <p className="font-bold text-blue-900">
                    Cơ chế thưởng theo % Doanh thu ({bonusSummary.revenueBonusPercent}%)
                  </p>
                  <p className="text-blue-800 tabular-nums">
                    Cơ sở doanh thu: {formatVND(bonusSummary.revenueBonusBaseAmount)} ×{' '}
                    {bonusSummary.revenueBonusPercent}% ={' '}
                    <strong>{formatVND(bonusSummary.bonusPoolAmount)}</strong>
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div>
                      <p className="font-bold text-slate-900">
                        Quỹ thưởng cơ bản ({bonusSummary.bonusPoolRate}% lợi nhuận trước thưởng)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Tính trên phần lợi nhuận đạt ngưỡng mục tiêu ({bonusSummary.profitThresholdPercent}%)
                      </p>
                    </div>
                    <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                      {formatVND(bonusSummary.baseTeamBonusPool)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div>
                      <p className="font-bold text-slate-900">
                        Thưởng vượt ngưỡng lợi nhuận ({bonusSummary.excessTeamSharePercent}% phần vượt)
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {bonusSummary.isExceedingStandard
                          ? `Vượt ngưỡng ${formatVND(bonusSummary.excessProfitAmount)} → Team hưởng ${bonusSummary.excessTeamSharePercent}%`
                          : `Chưa vượt ngưỡng ${bonusSummary.profitThresholdPercent}% (${formatVND(bonusSummary.thresholdProfitAmount)})`}
                      </p>
                    </div>
                    <span
                      className={`font-extrabold tabular-nums shrink-0 ${
                        bonusSummary.excessTeamBonusPool > 0
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                      }`}
                    >
                      +{formatVND(bonusSummary.excessTeamBonusPool)}
                    </span>
                  </div>
                </div>
              )}

              {bonusSummary.totalDepartedFixedBonus > 0 && (
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <span className="text-slate-600">Trừ phần chốt nhân sự đã bàn giao rời dự án</span>
                  <span className="font-bold text-slate-800 tabular-nums">
                    -{formatVND(bonusSummary.totalDepartedFixedBonus)}
                  </span>
                </div>
              )}

              <div className="rounded-xl bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-2 mt-auto">
                <div>
                  <p className="text-[11px] font-semibold text-slate-300">
                    TỔNG QUỸ THƯỞNG PHÂN BỔ TEAM
                  </p>
                  <p className="text-[11px] text-slate-400">{bonusSummary.modeLabel}</p>
                </div>
                <p className="text-lg font-extrabold text-emerald-300 tabular-nums">
                  {formatVND(bonusSummary.activeDistributablePool)}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section
        data-testid="transparent-bonus-penalty-explain"
        className="rounded-xl border border-rose-200 bg-white overflow-hidden"
      >
        <div className="px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Khấu trừ phạt vào thưởng team
            </h3>
          </div>
          <p className="text-sm font-extrabold text-rose-700 tabular-nums">
            {bonusSummary.effectiveTotalPenalty > 0
              ? `-${formatVND(bonusSummary.effectiveTotalPenalty)}`
              : '0 đ'}
          </p>
        </div>
        <div className="px-5 py-4 space-y-3 text-sm text-slate-700">
          <p>
            Ngày dùng để tính chậm tiến độ:{' '}
            <strong>
              {completion.date ? formatDateVN(completion.date) : 'Chưa có ngày hoàn thành thực tế'}
            </strong>
            {completion.source === 'completedDate'
              ? ' · lấy từ ngày chốt hoàn thành trên hệ thống'
              : completion.source === 'actualTaskEnd'
                ? ' · lấy từ ngày kết thúc thực tế của hạng mục'
                : ' · chưa tính phạt chậm vì chưa có ngày hoàn thành thật'}
            {project.endDate ? ` · Kế hoạch kết thúc ${formatDateVN(project.endDate)}` : ''}
          </p>
          {bonusSummary.scheduleDelayDays > 0 ? (
            <p>
              Phạt chậm tiến độ: <strong>{bonusSummary.scheduleDelayDays} ngày</strong> × 0,1% ×{' '}
              {formatVND(financials.effectiveContractValue)} ={' '}
              <strong className="text-rose-700">-{formatVND(bonusSummary.autoSchedulePenalty)}</strong>
              {bonusSummary.isPenaltyOverridden
                ? ` · đang áp dụng ${formatVND(bonusSummary.totalSchedulePenalty)}`
                : ''}
            </p>
          ) : (
            <p>Không phạt chậm tiến độ.</p>
          )}
          {bonusSummary.overBudgetAmount > 0 || bonusSummary.autoBudgetPenalty > 0 ? (
            <p>
              Phạt vượt ngân sách: chi thực tế {formatVND(financials.totalActualSpent)} vượt dự toán{' '}
              {formatVND(financials.initialBudget)} phần{' '}
              <strong className="text-rose-700">-{formatVND(bonusSummary.autoBudgetPenalty)}</strong>
              {bonusSummary.isPenaltyOverridden
                ? ` · đang áp dụng ${formatVND(bonusSummary.totalBudgetPenalty)}`
                : ''}
            </p>
          ) : (
            <p>Không phạt vượt ngân sách.</p>
          )}
          {bonusSummary.settlementDelayDays > 0 || bonusSummary.autoSettlementPenalty > 0 ? (
            <p>
              Phạt chậm hồ sơ quyết toán: hạn {formatDateVN(bonusSummary.settlementDueDate)}, đối chiếu{' '}
              {bonusSummary.settlementRefDate
                ? formatDateVN(bonusSummary.settlementRefDate)
                : 'chưa có ngày'}
              , chậm {bonusSummary.settlementDelayDays} ngày ={' '}
              <strong className="text-rose-700">
                -{formatVND(bonusSummary.autoSettlementPenalty)}
              </strong>
              {bonusSummary.isPenaltyOverridden
                ? ` · đang áp dụng ${formatVND(bonusSummary.totalSettlementPenalty)}`
                : ''}
            </p>
          ) : (
            <p>Không phạt chậm hồ sơ quyết toán.</p>
          )}
          {bonusSummary.isPenaltyOverridden && (
            <p className="font-semibold text-amber-800">
              Giám đốc đã điều chỉnh mức phạt đang áp dụng thành{' '}
              {formatVND(bonusSummary.effectiveTotalPenalty)}.
              {project.penaltyAdjustment?.history?.[0]?.reason
                ? ` Lý do: ${project.penaltyAdjustment.history[0].reason}`
                : ''}
            </p>
          )}
          <div className="space-y-1.5">
            <p className="font-bold text-slate-900">Ai bị trừ và trừ vì khoản nào</p>
            {bonusSummary.rows
              .filter(
                (row) =>
                  (row.schedulePenalty || 0) +
                    (row.budgetPenalty || 0) +
                    (row.settlementPenalty || 0) >
                  0
              )
              .map((row) => {
                const parts: string[] = [];
                if (row.schedulePenalty > 0) {
                  parts.push(`chậm tiến độ -${formatVND(row.schedulePenalty)}`);
                }
                if (row.budgetPenalty > 0) {
                  parts.push(`vượt ngân sách -${formatVND(row.budgetPenalty)}`);
                }
                if (row.settlementPenalty > 0) {
                  parts.push(`chậm quyết toán -${formatVND(row.settlementPenalty)}`);
                }
                return (
                  <p key={row.slotKey}>
                    <strong>{row.userName}</strong> ({row.roleLabel}): {parts.join(' · ')}
                  </p>
                );
              })}
            {bonusSummary.effectiveTotalPenalty <= 0 && (
              <p>Không thành viên nào bị trừ thưởng vì phạt.</p>
            )}
          </div>

          {isSuperAdmin && onUpdateHandoverDate && !bonusPaid && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 space-y-2">
              <p className="font-bold text-slate-900">Sửa ngày hoàn thành nếu hệ thống ghi sai</p>
              <p className="text-slate-600">
                Phạt chậm tiến độ đang tính theo ngày này. Sửa đúng ngày hoàn thành thật thì mức phạt được tính lại.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm font-semibold text-slate-700">
                  Ngày hoàn thành thực tế
                  <input
                    type="date"
                    data-testid="transparent-bonus-completion-date"
                    value={completionDateDraft}
                    onChange={(e) => setCompletionDateDraft(e.target.value)}
                    className="mt-1 block min-h-[40px] rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-900"
                  />
                </label>
                <button
                  type="button"
                  data-testid="transparent-bonus-save-completion-date"
                  disabled={!completionDateDraft || completionDateDraft === (project.completedDate || '')}
                  onClick={() => {
                    if (!completionDateDraft) return;
                    onUpdateHandoverDate(project.id, completionDateDraft);
                    setFeedback({
                      type: 'ok',
                      text: `Đã cập nhật ngày hoàn thành thành ${formatDateVN(completionDateDraft)} và tính lại phạt.`,
                    });
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-bold disabled:opacity-40 cursor-pointer"
                >
                  Lưu ngày hoàn thành
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <PenaltyAdjustmentPanel
        project={project}
        currentUser={currentUser}
        summary={bonusSummary}
        onDirectAdjustPenalty={onDirectAdjustPenalty}
        onProposePenaltyAdjustment={onProposePenaltyAdjustment}
        onReviewPenaltyProposal={onReviewPenaltyProposal}
      />

      {/* PART 3: BẢNG PHÂN BỔ THƯỞNG TỪNG CÁ NHÂN */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-800" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              3. Bảng Phân Bổ Thưởng Từng Thành Viên ({bonusSummary.rows.length} vị trí)
            </h3>
          </div>
          <p className="w-full text-sm text-slate-600">
            Thuế TNCN tính lũy kế và còn theo người phụ thuộc. Kế toán kiểm tra rồi điền % cho từng người trước khi chi thưởng.
          </p>

          {editingShares && isSuperAdmin && !isLocked && (
            <div className="flex items-center gap-2">
              <span
                className={`text-xs font-extrabold tabular-nums ${
                  Math.abs(draftSumPercent - 100) <= 0.05
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                Tổng tỷ lệ: {draftSumPercent}% / 100%
              </span>
              <button
                type="button"
                onClick={() => setEditingShares(false)}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveInlineShares}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Lưu tỷ lệ %</span>
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <th className="w-[24%] px-4 py-2.5 font-bold">Thành viên & Chức danh</th>
                <th className="w-[12%] px-3 py-2.5 font-bold text-right">Tỷ lệ % chia</th>
                <th className="w-[16%] px-3 py-2.5 font-bold text-right">Thưởng gộp</th>
                <th className="w-[14%] px-3 py-2.5 font-bold text-right">Phạt</th>
                <th className="w-[18%] px-3 py-2.5 font-bold text-right">% TNCN kế toán điền</th>
                <th className="w-[16%] px-4 py-2.5 font-bold text-right">Thực nhận (NET)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {bonusSummary.rows.map((row) => {
                const penaltyTotal =
                  (row.schedulePenalty || 0) +
                  (row.budgetPenalty || 0) +
                  (row.settlementPenalty || 0);
                const settlementRow = settlementBySlot.get(row.slotKey);
                const tncnConfirmed = settlementRow
                  ? isBonusMemberTncnConfirmed(settlementRow, payoutSettlement.status)
                  : false;
                const tncnPercent = tncnConfirmed ? settlementRow?.tncnPercent ?? 0 : 0;
                const isMe = row.userId === currentUser.id;
                const livePct = editingShares && !row.isDeparted
                  ? Number(draftShareMap[row.slotKey] ?? row.sharePercentOfPool) || 0
                  : row.sharePercentOfPool;
                const liveGross =
                  editingShares && !row.isDeparted
                    ? Math.round((bonusSummary.activeDistributablePool * livePct) / 100)
                    : row.grossBonus;
                const liveTncn = tncnConfirmed
                  ? Math.round(liveGross * (tncnPercent / 100))
                  : 0;
                const liveNet = Math.max(0, liveGross - penaltyTotal - liveTncn);

                return (
                  <tr
                    key={row.slotKey}
                    className={isMe ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}
                  >
                    <td className="px-4 py-3">
                      <p className="font-bold text-slate-900">
                        {row.userName}
                        {isMe && (
                          <span className="ml-1.5 text-sm font-bold text-emerald-700">
                            (Bạn)
                          </span>
                        )}
                      </p>
                      <p className="text-sm text-slate-500">
                        {row.roleLabel}
                        {row.isDeparted ? ' · Đã bàn giao rời dự án' : ''}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-bold text-slate-900 tabular-nums">
                      {editingShares && isSuperAdmin && !isLocked && !row.isDeparted ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          value={draftShareMap[row.slotKey] ?? String(row.sharePercentOfPool)}
                          onChange={(e) =>
                            setDraftShareMap((prev) => ({
                              ...prev,
                              [row.slotKey]: e.target.value,
                            }))
                          }
                          className="w-20 min-h-[40px] rounded-md border border-blue-400 bg-white px-2 py-1 text-right text-sm font-extrabold text-slate-900 tabular-nums"
                        />
                      ) : (
                        `${row.sharePercentOfPool.toFixed(1)}%`
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-800 tabular-nums">
                      {formatVND(liveGross)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-rose-700 tabular-nums">
                      <div>{penaltyTotal > 0 ? `-${formatVND(penaltyTotal)}` : '0 đ'}</div>
                      {penaltyTotal > 0 && (
                        <div className="mt-0.5 text-[11px] font-semibold text-rose-600">
                          {[
                            row.schedulePenalty > 0 ? 'Chậm tiến độ' : '',
                            row.budgetPenalty > 0 ? 'Vượt ngân sách' : '',
                            row.settlementPenalty > 0 ? 'Chậm quyết toán' : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {canEditTncn && row.slotKey !== 'RESERVE' ? (
                        <div className="inline-flex flex-col items-end gap-1">
                          <label className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              data-testid={`transparent-bonus-tncn-${row.slotKey}`}
                              value={
                                tncnDrafts[row.slotKey] !== undefined
                                  ? tncnDrafts[row.slotKey]
                                  : tncnConfirmed
                                  ? String(tncnPercent)
                                  : ''
                              }
                              placeholder="Điền %"
                              onChange={(e) =>
                                setTncnDrafts((prev) => ({
                                  ...prev,
                                  [row.slotKey]: e.target.value,
                                }))
                              }
                              onBlur={(e) => {
                                const raw = e.target.value.replace(',', '.').trim();
                                setTncnDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[row.slotKey];
                                  return next;
                                });
                                if (raw === '') return;
                                const parsed = Number(raw);
                                if (!Number.isFinite(parsed) || !onUpdateBonusMemberTncn) return;
                                void onUpdateBonusMemberTncn(project.id, row.slotKey, parsed).then(
                                  (res) => {
                                    if (res && !res.ok) {
                                      setFeedback({
                                        type: 'err',
                                        text: res.error || 'Không lưu được % thuế TNCN.',
                                      });
                                    }
                                  }
                                );
                              }}
                              className="w-20 min-h-[40px] rounded-md border border-amber-400 bg-white px-2 py-1 text-right text-sm font-extrabold text-slate-900 tabular-nums"
                            />
                            <span className="font-bold text-slate-700">%</span>
                          </label>
                          <span className={liveTncn > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}>
                            {tncnConfirmed
                              ? liveTncn > 0
                                ? `-${formatVND(liveTncn)}`
                                : '0 đ'
                              : 'Chờ kế toán điền'}
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="font-bold text-slate-900">
                            {tncnConfirmed ? `${tncnPercent}%` : 'Chờ kế toán'}
                          </p>
                          <p className={liveTncn > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}>
                            {tncnConfirmed
                              ? liveTncn > 0
                                ? `-${formatVND(liveTncn)}`
                                : '0 đ'
                              : 'Chưa khấu trừ'}
                          </p>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-extrabold text-emerald-800 tabular-nums">
                      {formatVND(liveNet)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
