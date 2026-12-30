import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, ChevronDown, ChevronUp, Lock, ShieldAlert, Target } from 'lucide-react';
import {
  Project,
  ProjectRevenueBonusConfig,
  RevenueBonusBasis,
  UserAccount,
} from '../types/nikkoh';
import { computeRevenueBonusPool } from '../utils/projectFinancials';
import { formatVND } from '../utils/formatters';

const QUICK_PERCENT_PRESETS = [0.5, 1, 1.5, 2];

export interface RevenueBonusOverridePanelProps {
  project: Project;
  currentUser: UserAccount;
  effectiveContractValue: number;
  profitBeforeBonus: number;
  compact?: boolean;
  onUpdateRevenueBonusConfig?: (
    projectId: string,
    config: ProjectRevenueBonusConfig
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

/**
 * Khung tùy chọn Cơ chế Thưởng Khuyến Khích Theo % Doanh Thu dành RIÊNG cho Giám đốc (SUPER_ADMIN).
 * - Tuyệt đối ẩn hoàn toàn với PM, GĐDA, Kế toán, Giám sát, Purchasing, QS và Đối tác.
 * - Tự động mở sẵn khi Lợi nhuận trước thưởng <= 0 hoặc khi đã bật cơ chế thưởng theo % Doanh thu.
 * - Khi dự án có lãi (LN > 0) và chưa bật, hiển thị gọn dạng thanh thu gọn để Giám đốc mở khi cần áp dụng đặc biệt.
 */
export const RevenueBonusOverridePanel: React.FC<RevenueBonusOverridePanelProps> = ({
  project,
  currentUser,
  effectiveContractValue,
  profitBeforeBonus,
  compact = false,
  onUpdateRevenueBonusConfig,
}) => {
  // STRICT RBAC: CHỈ DUY NHẤT tài khoản Giám đốc (SUPER_ADMIN) mới nhìn thấy & chỉnh sửa
  if (currentUser.role !== 'SUPER_ADMIN') {
    return null;
  }

  const isPaid = project.bonusSettlement?.status === 'PAID';
  const stored = project.revenueBonusConfig;
  const isLossOrBreakEven = profitBeforeBonus <= 0;

  const [enabled, setEnabled] = useState<boolean>(Boolean(stored?.enabled));
  const [percentText, setPercentText] = useState<string>(
    stored && typeof stored.percent === 'number' ? String(stored.percent) : '1'
  );
  const [basis, setBasis] = useState<RevenueBonusBasis>(
    stored?.basis === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT'
  );
  const [vatRateText, setVatRateText] = useState<string>(
    stored && typeof stored.vatRatePercent === 'number' ? String(stored.vatRatePercent) : '10'
  );
  const [expanded, setExpanded] = useState<boolean>(
    isLossOrBreakEven || Boolean(stored?.enabled)
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(Boolean(project.revenueBonusConfig?.enabled));
    setPercentText(
      project.revenueBonusConfig && typeof project.revenueBonusConfig.percent === 'number'
        ? String(project.revenueBonusConfig.percent)
        : '1'
    );
    setBasis(project.revenueBonusConfig?.basis === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT');
    setVatRateText(
      project.revenueBonusConfig && typeof project.revenueBonusConfig.vatRatePercent === 'number'
        ? String(project.revenueBonusConfig.vatRatePercent)
        : '10'
    );
  }, [
    project.id,
    project.revenueBonusConfig?.enabled,
    project.revenueBonusConfig?.percent,
    project.revenueBonusConfig?.basis,
    project.revenueBonusConfig?.vatRatePercent,
  ]);

  useEffect(() => {
    if (isLossOrBreakEven || Boolean(project.revenueBonusConfig?.enabled)) {
      setExpanded(true);
    }
  }, [isLossOrBreakEven, project.revenueBonusConfig?.enabled]);

  const parsedPercent = (() => {
    const n = Number(percentText.replace(',', '.').trim());
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(100, Math.round(n * 100) / 100);
  })();

  const parsedVat = (() => {
    const n = Number(vatRateText.replace(',', '.').trim());
    if (!Number.isFinite(n) || n < 0) return 10;
    return Math.min(100, Math.round(n * 10) / 10);
  })();

  const preview = computeRevenueBonusPool(
    {
      ...project,
      revenueBonusConfig: {
        enabled: true,
        percent: parsedPercent,
        basis,
        vatRatePercent: parsedVat,
      },
    },
    effectiveContractValue
  );

  const persistConfig = async (next: {
    enabled: boolean;
    percent: number;
    basis: RevenueBonusBasis;
    vatRatePercent: number;
  }) => {
    if (!onUpdateRevenueBonusConfig || isPaid) return;
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(null);
    const res = await onUpdateRevenueBonusConfig(project.id, {
      enabled: next.enabled,
      percent: Math.min(100, Math.max(0, Math.round(next.percent * 100) / 100)),
      basis: next.basis,
      vatRatePercent: Math.min(100, Math.max(0, Math.round(next.vatRatePercent * 10) / 10)),
      updatedById: currentUser.id,
      updatedByName: currentUser.name,
      updatedAt: new Date().toISOString(),
    });
    setSaving(false);
    if (res && res.ok === false) {
      setErrorMsg(res.error || 'Không thể lưu cấu hình thưởng theo % doanh thu.');
      return;
    }
    setSavedNotice(
      next.enabled
        ? `Đã áp dụng thưởng ${next.percent}% doanh thu (${
            next.basis === 'PRE_VAT' ? `Trước VAT ${next.vatRatePercent}%` : 'Quyết toán CĐT'
          }).`
        : 'Đã tắt thưởng theo % Doanh thu — quay về công thức theo Lợi nhuận.'
    );
  };

  const handleToggleEnabled = () => {
    if (isPaid) return;
    const nextEnabled = !enabled;
    const nextPct = nextEnabled && parsedPercent <= 0 ? 1 : parsedPercent;
    setEnabled(nextEnabled);
    if (nextEnabled && parsedPercent <= 0) {
      setPercentText('1');
    }
    void persistConfig({
      enabled: nextEnabled,
      percent: nextPct,
      basis,
      vatRatePercent: parsedVat,
    });
  };

  const handleSelectPreset = (rate: number) => {
    if (isPaid) return;
    setPercentText(String(rate));
    setEnabled(true);
    void persistConfig({
      enabled: true,
      percent: rate,
      basis,
      vatRatePercent: parsedVat,
    });
  };

  const handleSelectBasis = (nextBasis: RevenueBonusBasis) => {
    if (isPaid) return;
    setBasis(nextBasis);
    if (enabled) {
      void persistConfig({
        enabled: true,
        percent: parsedPercent,
        basis: nextBasis,
        vatRatePercent: parsedVat,
      });
    }
  };

  const handleCommitNumberInputs = () => {
    if (isPaid || !enabled) return;
    void persistConfig({
      enabled: true,
      percent: parsedPercent,
      basis,
      vatRatePercent: parsedVat,
    });
  };

  if (!expanded && !isLossOrBreakEven && !enabled) {
    return (
      <div
        data-testid={`revenue-bonus-panel-${project.id}`}
        className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
      >
        <div className="flex items-center gap-2 text-slate-700 font-semibold">
          <Target className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>Cơ chế Thưởng Khuyến Khích Theo % Doanh Thu (Quyền Giám đốc)</span>
        </div>
        <button
          type="button"
          data-testid={`revenue-bonus-expand-btn-${project.id}`}
          onClick={() => setExpanded(true)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
        >
          <span>Cấu hình</span>
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid={`revenue-bonus-panel-${project.id}`}
      className={`rounded-xl border ${
        enabled
          ? 'border-amber-300 bg-amber-50/70'
          : isLossOrBreakEven
          ? 'border-rose-200 bg-rose-50/60'
          : 'border-slate-200 bg-slate-50'
      } ${compact ? 'p-3.5' : 'p-4'} space-y-3 text-xs`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Target className="w-4 h-4 text-amber-700 shrink-0" />
            <h4 className="font-bold text-slate-900">
              Cơ chế Thưởng Khuyến Khích Theo % Doanh Thu (Quyền Giám đốc)
            </h4>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold">
              <Lock className="w-2.5 h-2.5" />
              <span>Chỉ SUPER_ADMIN</span>
            </span>
          </div>
          {isLossOrBreakEven ? (
            <p className="text-[11px] text-rose-800 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>
                Lợi nhuận trước thưởng ≤ 0 đ ({formatVND(profitBeforeBonus)}) — Quỹ thưởng mặc định ={' '}
                <strong>0 ₫</strong>. Giám đốc có thể bật thưởng theo % Doanh thu cho team bên dưới.
              </span>
            </p>
          ) : (
            <p className="text-[11px] text-slate-600">
              Cho phép Giám đốc áp dụng quỹ thưởng đặc biệt theo % Doanh thu thay cho công thức theo Lợi nhuận.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={isPaid || saving}
            data-testid={`revenue-bonus-toggle-${project.id}`}
            onClick={handleToggleEnabled}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              enabled
                ? 'bg-amber-600 text-white border-amber-700 hover:bg-amber-700'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <span
              className={`inline-block w-3 h-3 rounded-full border ${
                enabled ? 'bg-white border-white' : 'bg-slate-200 border-slate-400'
              }`}
            />
            <span>Áp dụng thưởng theo % Doanh thu</span>
          </button>

          {!isLossOrBreakEven && !enabled && (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
              title="Thu gọn"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {isPaid && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-900">
          Dự án đã xác nhận Đã chi thưởng — cấu hình thưởng đã được khóa lưu vết.
        </div>
      )}

      {enabled && (
        <div className="space-y-3 pt-2 border-t border-amber-200/80">
          <div className="flex flex-wrap items-end gap-3">
            {/* Nhập tỷ lệ % Doanh thu + mức gợi ý */}
            <div className="space-y-1.5 shrink-0">
              <label
                htmlFor={`rev-bonus-pct-${project.id}`}
                className="block font-semibold text-slate-800 text-[11px]"
              >
                Tỷ lệ % Doanh thu trích quỹ thưởng team
              </label>
              <div className="flex items-center gap-1.5 flex-nowrap">
                <div className="relative w-20 sm:w-24 shrink-0">
                  <input
                    id={`rev-bonus-pct-${project.id}`}
                    data-testid={`revenue-bonus-percent-input-${project.id}`}
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    disabled={isPaid || saving}
                    value={percentText}
                    onChange={(e) => setPercentText(e.target.value)}
                    onBlur={handleCommitNumberInputs}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCommitNumberInputs();
                      }
                    }}
                    className="w-full pl-2.5 pr-6 py-1.5 rounded-lg border border-amber-300 bg-white font-mono-tabular font-bold text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-500 pointer-events-none">
                    %
                  </span>
                </div>
                {QUICK_PERCENT_PRESETS.map((rate) => {
                  const active = Math.abs(parsedPercent - rate) < 0.001;
                  return (
                    <button
                      key={rate}
                      type="button"
                      disabled={isPaid || saving}
                      data-testid={`revenue-bonus-preset-${rate}-${project.id}`}
                      onClick={() => handleSelectPreset(rate)}
                      className={`px-2 py-1.5 rounded-md border font-mono-tabular font-bold text-[11px] shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-100'
                      }`}
                    >
                      {rate}%
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chọn căn cứ Doanh thu: Sau VAT vs Trước VAT */}
            <div className="flex-1 min-w-[240px] space-y-1.5">
              <label
                htmlFor={`rev-bonus-basis-${project.id}`}
                className="block font-semibold text-slate-800 text-[11px]"
              >
                Căn cứ Doanh thu tính thưởng
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  id={`rev-bonus-basis-${project.id}`}
                  data-testid={`revenue-bonus-basis-select-${project.id}`}
                  disabled={isPaid || saving}
                  value={basis}
                  onChange={(e) => handleSelectBasis(e.target.value as RevenueBonusBasis)}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="POST_VAT">Doanh thu Quyết toán CĐT (Sau VAT)</option>
                  <option value="PRE_VAT">Doanh thu trước VAT</option>
                </select>
                {basis === 'POST_VAT' && (
                  <div className="relative w-20 shrink-0" title="Thuế suất VAT để quy đổi doanh thu trước VAT sang sau VAT">
                    <input
                      data-testid={`revenue-bonus-vat-input-${project.id}`}
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      disabled={isPaid || saving}
                      value={vatRateText}
                      onChange={(e) => setVatRateText(e.target.value)}
                      onBlur={handleCommitNumberInputs}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCommitNumberInputs();
                        }
                      }}
                      className="w-full pl-2 pr-8 py-1.5 rounded-lg border border-amber-300 bg-white font-mono-tabular text-xs font-semibold text-slate-800"
                    />
                    <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-500 pointer-events-none">
                      %VAT
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Kết quả Tổng Quỹ Thưởng Team */}
            <div className="min-w-[170px] rounded-lg border border-amber-300 bg-white px-3 py-2 text-right font-mono-tabular shrink-0">
              <span className="font-sans text-[10px] font-semibold text-amber-900 flex items-center justify-end gap-1">
                <Award className="w-3 h-3 text-amber-600" />
                <span>Tổng Quỹ Thưởng Team</span>
              </span>
              <p
                data-testid={`revenue-bonus-pool-preview-${project.id}`}
                className="text-sm font-extrabold text-amber-900 mt-0.5"
              >
                {formatVND(preview.bonusPoolAmount)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950/90 bg-white/70 border border-amber-200/80 rounded-lg px-3 py-1.5 font-mono-tabular">
            <span>
              = {formatVND(preview.revenueBaseAmount)} (
              {basis === 'PRE_VAT'
                ? 'Doanh thu Quyết toán CĐT trước VAT'
                : `Doanh thu sau VAT ${parsedVat}%`}
              ) × <strong>{parsedPercent}%</strong> ={' '}
              <strong className="text-amber-900">{formatVND(preview.bonusPoolAmount)}</strong>
            </span>
            <span className="font-sans text-[10px] text-slate-600">
              Tự động chia theo % đóng góp nhóm &amp; đồng bộ Kế toán khi bàn giao
            </span>
          </div>
        </div>
      )}

      {savedNotice && (
        <p className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{savedNotice}</span>
        </p>
      )}
      {errorMsg && (
        <p className="text-[11px] font-semibold text-rose-700">{errorMsg}</p>
      )}
    </div>
  );
};
