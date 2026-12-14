import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Info,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { ProjectBonusShareItem, UserAccount } from '../types/nikkoh';
import { formatVND, getRoleLabel } from '../utils/formatters';
import { roundToTenth, validateBonusSharesTotal } from '../utils/bonusShares';

interface BonusShareAllocationTableProps {
  shares: ProjectBonusShareItem[];
  reservePercent: number;
  users: UserAccount[];
  estimatedBonusPool: number;
  suggestionNotes?: string[];
  onChangeShare: (userId: string, nextPercent: number) => void;
  onChangeReserve: (nextPercent: number) => void;
  onResetSuggested: () => void;
  readOnly?: boolean;
  hideBonusAmounts?: boolean;
  emptyMessage?: string;
}

export const BonusShareAllocationTable: React.FC<BonusShareAllocationTableProps> = ({
  shares,
  reservePercent,
  users,
  estimatedBonusPool,
  suggestionNotes = [],
  onChangeShare,
  onChangeReserve,
  onResetSuggested,
  readOnly = false,
  hideBonusAmounts = false,
  emptyMessage = 'Chưa chọn nhân sự tham gia nào. Tích chọn nhân sự ở mục trên để hệ thống tự động đề xuất bảng tỷ lệ thưởng (tổng 100%).',
}) => {
  const [showZeroReserve, setShowZeroReserve] = useState(false);

  const activeUserMap = new Map(
    users.filter((u) => u.status === 'ACTIVE').map((u) => [u.id, u])
  );
  const validShares = shares.filter((item) => activeUserMap.has(item.userId));
  const validation = validateBonusSharesTotal(validShares, reservePercent);
  const showReserveRow = reservePercent > 0 || showZeroReserve;

  const handleNumberInput = (raw: string, cb: (val: number) => void) => {
    if (raw === '') {
      cb(0);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(100, Math.max(0, roundToTenth(parsed)));
    cb(clamped);
  };

  if (validShares.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/80 p-4 text-xs text-slate-600 flex items-center gap-2.5">
        <Info className="w-4 h-4 text-slate-400 shrink-0" />
        <span>{emptyMessage}</span>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="bonus-share-allocation-table">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Award className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Áp dụng cho <strong className="text-slate-900">{validShares.length} nhân sự</strong> thực tế
            được chọn
            {hideBonusAmounts ? (
              <span className="ml-1.5 text-amber-800 font-semibold">
                · 🔒 Quỹ thưởng đang khóa — Chỉ công bố sau khi hoàn tất quyết toán &amp; đóng dự án
              </span>
            ) : (
              estimatedBonusPool > 0 && (
                <>
                  {' · '}Quỹ thưởng ước tính:{' '}
                  <strong className="font-mono-tabular text-amber-800">
                    {formatVND(estimatedBonusPool)}
                  </strong>
                </>
              )
            )}
          </span>
        </div>

        {!readOnly && (
          <div className="flex items-center gap-2">
            {!showReserveRow && (
              <button
                type="button"
                onClick={() => {
                  setShowZeroReserve(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm Quỹ dự phòng</span>
              </button>
            )}
            <button
              type="button"
              onClick={onResetSuggested}
              data-testid="reset-suggested-bonus-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Tính lại tỷ lệ gợi ý</span>
            </button>
          </div>
        )}
      </div>

      {suggestionNotes.length > 0 && (
        <div className="px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-200 text-[11px] text-amber-900 space-y-0.5">
          {suggestionNotes.map((note, idx) => (
            <p key={idx} className="flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>{note}</span>
            </p>
          ))}
        </div>
      )}

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3.5">Nhân sự tham gia</th>
                <th className="py-2.5 px-3">Vai trò</th>
                <th className="py-2.5 px-3 text-right w-36">Tỷ lệ thưởng (%)</th>
                <th className="py-2.5 px-3.5 text-right">
                  {hideBonusAmounts ? 'Giá trị thưởng' : 'Thưởng dự kiến (VNĐ)'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {validShares.map((item) => {
                const user = activeUserMap.get(item.userId);
                if (!user) return null;
                const estimatedAmount = Math.round(
                  (Math.max(0, estimatedBonusPool) * (Number(item.sharePercent) || 0)) / 100
                );
                return (
                  <tr
                    key={item.userId}
                    data-testid={`bonus-share-row-${item.userId}`}
                    className="hover:bg-slate-50/70"
                  >
                    <td className="py-2.5 px-3.5">
                      <p className="font-semibold text-slate-900">
                        {user.name}
                      </p>
                      {item.note && (
                        <p className="text-[11px] text-slate-500 mt-0.5">{item.note}</p>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold sm:whitespace-nowrap">
                        {getRoleLabel(item.role)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {readOnly ? (
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {item.sharePercent}%
                        </span>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1">
                          <input
                            type="number"
                            step={0.1}
                            min={0}
                            max={100}
                            aria-label={`Tỷ lệ thưởng của ${user.name}`}
                            data-testid={`bonus-share-input-${item.userId}`}
                            value={item.sharePercent}
                            onChange={(e) =>
                              handleNumberInput(e.target.value, (val) =>
                                onChangeShare(item.userId, val)
                              )
                            }
                            className="w-20 px-2 py-1 text-right bg-white border border-slate-300 rounded-md text-xs font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                          />
                          <span className="text-slate-500 font-semibold">%</span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-tabular font-semibold text-amber-800">
                      {hideBonusAmounts ? (
                        <span className="text-[11px] font-sans text-slate-500">
                          🔒 Đang khóa
                        </span>
                      ) : (
                        formatVND(estimatedAmount)
                      )}
                    </td>
                  </tr>
                );
              })}

              {showReserveRow && (
                <tr className="bg-slate-50/50" data-testid="bonus-share-row-reserve">
                  <td className="py-2.5 px-3.5">
                    <p className="font-semibold text-slate-700">Quỹ dự phòng (Điều phối)</p>
                    <p className="text-[11px] text-slate-500">
                      Dùng linh hoạt khi phát sinh thêm vị trí hỗ trợ hoặc thưởng nóng
                    </p>
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="inline-block px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-semibold">
                      Dự phòng team
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {readOnly ? (
                      <span className="font-mono-tabular font-bold text-slate-700">
                        {reservePercent}%
                      </span>
                    ) : (
                      <div className="inline-flex items-center justify-end gap-1">
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          max={100}
                          aria-label="Tỷ lệ Quỹ dự phòng"
                          data-testid="bonus-share-input-reserve"
                          value={reservePercent}
                          onChange={(e) =>
                            handleNumberInput(e.target.value, (val) => onChangeReserve(val))
                          }
                          className="w-20 px-2 py-1 text-right bg-white border border-slate-300 rounded-md text-xs font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                        />
                        <span className="text-slate-500 font-semibold">%</span>
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono-tabular font-semibold text-slate-700">
                    {hideBonusAmounts ? (
                      <span className="text-[11px] font-sans text-slate-500">
                        🔒 Đang khóa
                      </span>
                    ) : (
                      formatVND(
                        Math.round((Math.max(0, estimatedBonusPool) * (reservePercent || 0)) / 100)
                      )
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Live Total Validation Bar */}
        <div
          data-testid="bonus-share-total-bar"
          className={`px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
            validation.isValid
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {validation.isValid ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span data-testid="bonus-share-total-label">
              Tổng tỷ lệ ={' '}
              <strong className="font-mono-tabular text-sm">{validation.total}%</strong>
            </span>
            {!validation.isValid && (
              <span className="text-[11px] font-medium text-red-700">
                ({validation.diff > 0 ? `Thừa +${validation.diff}%` : `Thiếu ${Math.abs(validation.diff)}%`} · Phải đúng 100% mới được lưu)
              </span>
            )}
          </div>
          <span className="font-mono-tabular font-bold">
            {hideBonusAmounts
              ? '🔒 Công bố VND sau khi đóng dự án'
              : `Tổng ước tính: ${formatVND(
                  Math.round((Math.max(0, estimatedBonusPool) * validation.total) / 100)
                )}`}
          </span>
        </div>
      </div>
    </div>
  );
};
