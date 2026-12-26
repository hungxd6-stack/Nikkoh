import React, { useEffect, useState } from 'react';
import { CheckCircle2, Save, SlidersHorizontal } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { ProjectBonusSummary } from '../utils/calculations';
import { DEFAULT_PROFIT_THRESHOLD_PERCENT } from '../utils/projectFinancials';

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

  const isDirty =
    safePoolRate !== project.bonusPoolRate ||
    safeThreshold !== (project.profitThresholdPercent ?? DEFAULT_PROFIT_THRESHOLD_PERCENT) ||
    safeExcessTeam !== (project.excessProfitTeamSharePercent ?? 0);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onUpdateProjectBonusConfig || isPaid || saving) return;

    if (!Number.isFinite(parsedPoolRate) || parsedPoolRate < 0 || parsedPoolRate > 100) {
      setFeedback({ type: 'err', text: 'Thưởng cơ bản phải nằm trong 0% – 100%.' });
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0 || parsedThreshold > 100) {
      setFeedback({
        type: 'err',
        text: 'Ngưỡng LN mục tiêu phải nằm trong 0% – 100%.',
      });
      return;
    }
    if (!Number.isFinite(parsedExcessTeam) || parsedExcessTeam < 0 || parsedExcessTeam > 100) {
      setFeedback({
        type: 'err',
        text: 'Chia Team vượt ngưỡng phải nằm trong 0% – 100%.',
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
      text: `Đã lưu cấu hình (${safePoolRate}% · Ngưỡng ${safeThreshold}% · Vượt ngưỡng ${safeExcessTeam}%).`,
    });
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      data-testid={`director-bonus-config-${project.id}`}
      className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 space-y-2.5 text-xs"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] items-end gap-3">
        <div>
          <label
            htmlFor={`bonus-pool-rate-${project.id}`}
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Thưởng cơ bản (%)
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
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular tabular-nums font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor={`profit-threshold-${project.id}`}
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Ngưỡng LN mục tiêu (%)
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
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular tabular-nums font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor={`excess-team-share-${project.id}`}
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Chia Team vượt ngưỡng (%)
          </label>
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
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular tabular-nums font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 disabled:bg-slate-100"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canEditBonusShares && onOpenBonusShareEditor && (
            <button
              type="button"
              data-testid={`director-config-share-btn-${project.id}`}
              onClick={onOpenBonusShareEditor}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Chỉnh % nhân sự</span>
            </button>
          )}
          {onUpdateProjectBonusConfig && !isPaid && (
            <button
              type="submit"
              disabled={saving || !isDirty}
              data-testid={`director-save-bonus-config-${project.id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
            </button>
          )}
        </div>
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
