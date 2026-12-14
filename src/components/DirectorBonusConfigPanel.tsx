import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Percent,
  Save,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { ProjectBonusSummary } from '../utils/calculations';
import { formatVND } from '../utils/formatters';
import {
  computeProfitBasedBonusPool,
  DEFAULT_PROFIT_THRESHOLD_PERCENT,
} from '../utils/projectFinancials';

export interface ProjectBonusConfigPatch {
  bonusPoolRate?: number;
  profitThresholdPercent?: number;
  excessProfitTeamSharePercent?: number;
}

interface DirectorBonusConfigPanelProps {
  project: Project;
  currentUser: UserAccount;
  summary: ProjectBonusSummary;
  compact?: boolean;
  canEditBonusShares?: boolean;
  onOpenBonusShareEditor?: () => void;
  onUpdateProjectBonusConfig?: (
    projectId: string,
    patch: ProjectBonusConfigPatch
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const DirectorBonusConfigPanel: React.FC<DirectorBonusConfigPanelProps> = ({
  project,
  currentUser,
  summary,
  compact = false,
  canEditBonusShares = false,
  onOpenBonusShareEditor,
  onUpdateProjectBonusConfig,
}) => {
  if (currentUser.role !== 'SUPER_ADMIN') return null;

  const isPaid = project.bonusSettlement?.status === 'PAID';
  const [poolRateDraft, setPoolRateDraft] = useState<string>(String(project.bonusPoolRate));
  const [thresholdDraft, setThresholdDraft] = useState<string>(
    String(project.profitThresholdPercent ?? DEFAULT_PROFIT_THRESHOLD_PERCENT)
  );
  const [excessTeamDraft, setExcessTeamDraft] = useState<string>(
    String(project.excessProfitTeamSharePercent ?? 0)
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setPoolRateDraft(String(project.bonusPoolRate));
    setThresholdDraft(
      String(project.profitThresholdPercent ?? DEFAULT_PROFIT_THRESHOLD_PERCENT)
    );
    setExcessTeamDraft(String(project.excessProfitTeamSharePercent ?? 0));
  }, [
    project.id,
    project.bonusPoolRate,
    project.profitThresholdPercent,
    project.excessProfitTeamSharePercent,
  ]);

  const parsedPoolRate = Number(poolRateDraft.replace(',', '.'));
  const parsedThreshold = Number(thresholdDraft.replace(',', '.'));
  const parsedExcessTeam = Number(excessTeamDraft.replace(',', '.'));

  const safePoolRate =
    Number.isFinite(parsedPoolRate) && parsedPoolRate >= 0
      ? Math.min(100, Math.round(parsedPoolRate * 100) / 100)
      : project.bonusPoolRate;
  const safeThreshold =
    Number.isFinite(parsedThreshold) && parsedThreshold >= 0
      ? Math.min(100, Math.round(parsedThreshold * 100) / 100)
      : DEFAULT_PROFIT_THRESHOLD_PERCENT;
  const safeExcessTeam =
    Number.isFinite(parsedExcessTeam) && parsedExcessTeam >= 0
      ? Math.min(100, Math.round(parsedExcessTeam * 100) / 100)
      : 0;
  const safeExcessCompany = Math.round((100 - safeExcessTeam) * 100) / 100;

  const previewPool = useMemo(
    () =>
      computeProfitBasedBonusPool(
        {
          bonusPoolRate: safePoolRate,
          profitThresholdPercent: safeThreshold,
          excessProfitTeamSharePercent: safeExcessTeam,
        },
        summary.netRevenue,
        summary.rawNetProfit
      ),
    [safePoolRate, safeThreshold, safeExcessTeam, summary.netRevenue, summary.rawNetProfit]
  );

  const isDirty =
    safePoolRate !== project.bonusPoolRate ||
    safeThreshold !== (project.profitThresholdPercent ?? DEFAULT_PROFIT_THRESHOLD_PERCENT) ||
    safeExcessTeam !== (project.excessProfitTeamSharePercent ?? 0);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onUpdateProjectBonusConfig || isPaid || saving) return;

    if (!Number.isFinite(parsedPoolRate) || parsedPoolRate < 0 || parsedPoolRate > 100) {
      setFeedback({ type: 'err', text: 'Tỷ lệ trích quỹ thưởng phải nằm trong 0% – 100%.' });
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0 || parsedThreshold > 100) {
      setFeedback({
        type: 'err',
        text: 'Ngưỡng tỷ suất Lợi nhuận Ròng mục tiêu phải nằm trong 0% – 100%.',
      });
      return;
    }
    if (!Number.isFinite(parsedExcessTeam) || parsedExcessTeam < 0 || parsedExcessTeam > 100) {
      setFeedback({
        type: 'err',
        text: 'Tỷ lệ chia lợi nhuận vượt ngưỡng cho Team phải nằm trong 0% – 100%.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const res = await onUpdateProjectBonusConfig(project.id, {
      bonusPoolRate: safePoolRate,
      profitThresholdPercent: safeThreshold,
      excessProfitTeamSharePercent: safeExcessTeam,
    });
    setSaving(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu cấu hình quỹ thưởng.' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã lưu cấu hình Quỹ thưởng (${safePoolRate}% · Ngưỡng ${safeThreshold}% · Vượt ngưỡng Team ${safeExcessTeam}% / Công ty ${safeExcessCompany}%) lên Supabase.`,
    });
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      data-testid={`director-bonus-config-${project.id}`}
      className={`rounded-xl border border-amber-200 bg-amber-50/40 ${
        compact ? 'p-3.5 space-y-3' : 'p-4 space-y-3.5'
      } text-xs`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Percent className="w-4 h-4 text-amber-700 shrink-0" />
          <div>
            <h5 className="font-bold text-slate-900">
              Cấu hình Quỹ thưởng &amp; Ngưỡng Lợi nhuận (Riêng Giám đốc)
            </h5>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {summary.isRevenueBonusOverride
                ? 'Đang bật cơ chế thưởng theo % Doanh thu — thông số bên dưới sẽ áp dụng lại nếu tắt % Doanh thu.'
                : `Tỷ suất LN Ròng hiện tại: ${summary.netProfitMargin}% (${formatVND(
                    summary.rawNetProfit
                  )}) · Ngưỡng mục tiêu: ${safeThreshold}% (${formatVND(
                    previewPool.thresholdProfitAmount
                  )})`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {previewPool.isExceedingThreshold && !summary.isRevenueBonusOverride ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 border border-emerald-200 text-emerald-900 text-[11px] font-bold">
              <TrendingUp className="w-3 h-3" />
              <span>Vượt ngưỡng +{formatVND(previewPool.excessProfitAmount)}</span>
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold">
              Trong ngưỡng mục tiêu
            </span>
          )}
          {canEditBonusShares && onOpenBonusShareEditor && (
            <button
              type="button"
              data-testid={`director-config-share-btn-${project.id}`}
              onClick={onOpenBonusShareEditor}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-[11px] font-semibold cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Chỉnh % từng nhân sự</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-2.5 rounded-lg bg-white border border-slate-200">
          <label
            htmlFor={`bonus-pool-rate-${project.id}`}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Tỷ lệ trích Quỹ thưởng cơ bản (%)
          </label>
          <input
            id={`bonus-pool-rate-${project.id}`}
            data-testid={`director-input-pool-rate-${project.id}`}
            type="number"
            min={0}
            max={100}
            step={0.5}
            disabled={isPaid || !onUpdateProjectBonusConfig}
            value={poolRateDraft}
            onChange={(e) => {
              setPoolRateDraft(e.target.value);
              setFeedback(null);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 disabled:bg-slate-100"
          />
          <p className="text-[10px] text-slate-500 mt-1 font-mono-tabular">
            Quỹ cơ bản: +{formatVND(previewPool.baseTeamBonusPool)}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-white border border-slate-200">
          <label
            htmlFor={`profit-threshold-${project.id}`}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Ngưỡng tỷ suất LN Ròng mục tiêu (%)
          </label>
          <input
            id={`profit-threshold-${project.id}`}
            data-testid={`director-input-threshold-${project.id}`}
            type="number"
            min={0}
            max={100}
            step={0.5}
            disabled={isPaid || !onUpdateProjectBonusConfig}
            value={thresholdDraft}
            onChange={(e) => {
              setThresholdDraft(e.target.value);
              setFeedback(null);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 disabled:bg-slate-100"
          />
          <p className="text-[10px] text-slate-500 mt-1 font-mono-tabular">
            Mốc LN mục tiêu: {formatVND(previewPool.thresholdProfitAmount)}
          </p>
        </div>

        <div
          className={`p-2.5 rounded-lg border ${
            previewPool.isExceedingThreshold
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-white border-slate-200'
          }`}
        >
          <label
            htmlFor={`excess-team-share-${project.id}`}
            className="block text-[11px] font-semibold text-slate-800 mb-1"
          >
            {previewPool.isExceedingThreshold
              ? 'Chia phần LN vượt ngưỡng — Team (%)'
              : 'Chia vượt ngưỡng — Team (%) (Đặt trước)'}
          </label>
          <div className="flex items-center gap-2">
            <input
              id={`excess-team-share-${project.id}`}
              data-testid={`director-input-excess-team-${project.id}`}
              type="number"
              min={0}
              max={100}
              step={1}
              disabled={isPaid || !onUpdateProjectBonusConfig}
              value={excessTeamDraft}
              onChange={(e) => {
                setExcessTeamDraft(e.target.value);
                setFeedback(null);
              }}
              className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-100"
            />
            <span className="text-[11px] font-mono-tabular text-slate-700 font-semibold">
              Công ty: <strong>{safeExcessCompany}%</strong>
            </span>
          </div>
          <p className="text-[10px] mt-1 font-mono-tabular text-slate-600">
            {previewPool.isExceedingThreshold ? (
              <>
                Team <strong className="text-emerald-800">+{formatVND(previewPool.excessTeamBonusPool)}</strong> · Cty{' '}
                <span>{formatVND(previewPool.companyExcessShare)}</span>
              </>
            ) : (
              <span>Áp dụng khi LN thực tế &gt; {safeThreshold}%</span>
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="text-[11px] text-slate-700 font-mono-tabular">
          Tổng Quỹ thưởng Team theo cấu hình:{' '}
          <strong className="text-sm text-amber-900">
            {formatVND(
              summary.isRevenueBonusOverride
                ? summary.bonusPoolAmount
                : previewPool.bonusPoolAmount
            )}
          </strong>
        </div>
        {onUpdateProjectBonusConfig && !isPaid && (
          <button
            type="submit"
            disabled={saving || !isDirty}
            data-testid={`director-save-bonus-config-${project.id}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình lên Supabase'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`px-3 py-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}
    </form>
  );
};
