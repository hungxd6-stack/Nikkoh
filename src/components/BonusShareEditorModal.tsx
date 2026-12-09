import React, { useMemo, useState } from 'react';
import { Award, History, Save, X } from 'lucide-react';
import {
  BonusShareHistoryAction,
  Project,
  ProjectBonusShareItem,
  UserAccount,
} from '../types/nikkoh';
import { BonusShareAllocationTable } from './BonusShareAllocationTable';
import {
  computeSuggestedBonusShares,
  resolveProjectBonusShares,
  roundToTenth,
  validateBonusSharesTotal,
} from '../utils/bonusShares';
import { formatDateVN, getRoleLabel } from '../utils/formatters';

interface BonusShareEditorModalProps {
  project: Project;
  users: UserAccount[];
  estimatedBonusPool: number;
  onClose: () => void;
  onSave: (shares: ProjectBonusShareItem[], reservePercent: number, reason: string) => void;
}

const ACTION_BADGE_MAP: Record<
  BonusShareHistoryAction,
  { label: string; className: string }
> = {
  INITIAL_CREATE: {
    label: 'Khởi tạo dự án',
    className: 'bg-slate-100 text-slate-700',
  },
  MANUAL_ADJUST: {
    label: 'Điều chỉnh thủ công',
    className: 'bg-amber-100 text-amber-800',
  },
  AUTO_MEMBER_ADDED: {
    label: 'Tự động · Thêm nhân sự',
    className: 'bg-emerald-100 text-emerald-800',
  },
  AUTO_MEMBER_REMOVED: {
    label: 'Tự động · Gỡ nhân sự',
    className: 'bg-red-100 text-red-700',
  },
  AUTO_MEMBER_REPLACED: {
    label: 'Tự động · Thay thế nhân sự',
    className: 'bg-blue-100 text-blue-800',
  },
  MEMBER_HANDOVER_REMOVED: {
    label: 'Loại bỏ & Bàn giao',
    className: 'bg-rose-100 text-rose-800',
  },
  DEPARTED_BONUS_UPDATED: {
    label: 'Chốt thưởng bàn giao',
    className: 'bg-amber-100 text-amber-900',
  },
};

export const BonusShareEditorModal: React.FC<BonusShareEditorModalProps> = ({
  project,
  users,
  estimatedBonusPool,
  onClose,
  onSave,
}) => {
  const initialResolved = useMemo(
    () => resolveProjectBonusShares(project, users),
    [project, users]
  );

  const [draftShares, setDraftShares] = useState<ProjectBonusShareItem[]>(
    initialResolved.shares
  );
  const [draftReserve, setDraftReserve] = useState<number>(initialResolved.reservePercent);
  const [suggestionNotes, setSuggestionNotes] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [showHistory, setShowHistory] = useState(
    Boolean(project.bonusShareHistory && project.bonusShareHistory.length > 0)
  );

  const validation = validateBonusSharesTotal(draftShares, draftReserve);
  const history = project.bonusShareHistory ?? [];

  const handleChangeShare = (userId: string, nextPercent: number) => {
    setDraftShares((prev) =>
      prev.map((item) =>
        item.userId === userId ? { ...item, sharePercent: roundToTenth(nextPercent) } : item
      )
    );
  };

  const handleResetSuggested = () => {
    const activeUserMap = new Map(
      users.filter((u) => u.status === 'ACTIVE').map((u) => [u.id, u])
    );
    const validDraftMembers = draftShares
      .filter((s) => activeUserMap.has(s.userId))
      .map((s) => ({
        userId: s.userId,
        role: activeUserMap.get(s.userId)!.role,
      }));
    const members =
      validDraftMembers.length > 0
        ? validDraftMembers
        : resolveProjectBonusShares(
            { ...project, customBonusShares: undefined },
            users
          ).shares.map((s) => ({ userId: s.userId, role: s.role }));
    const suggested = computeSuggestedBonusShares(members, {
      isDirectPM: project.isDirectPM || !project.directorId,
    });
    setDraftShares(suggested.shares);
    setDraftReserve(suggested.reservePercent);
    setSuggestionNotes(suggested.notes);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.isValid) return;
    onSave(draftShares, roundToTenth(draftReserve), reason.trim());
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Điều chỉnh tỷ lệ chia thưởng cá nhân"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-4">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="text-base font-bold truncate">
                Điều chỉnh Tỷ lệ Chia thưởng Cá nhân
              </h2>
            </div>
            <p className="text-xs text-slate-300 mt-0.5 truncate">
              {project.code} — {project.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
          <BonusShareAllocationTable
            shares={draftShares}
            reservePercent={draftReserve}
            users={users}
            estimatedBonusPool={estimatedBonusPool}
            suggestionNotes={suggestionNotes}
            onChangeShare={handleChangeShare}
            onChangeReserve={(val) => setDraftReserve(roundToTenth(val))}
            onResetSuggested={handleResetSuggested}
          />

          <div>
            <label
              htmlFor="bonus-share-adjust-reason"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Lý do / Ghi chú điều chỉnh (lưu vào lịch sử dự án)
            </label>
            <input
              id="bonus-share-adjust-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="VD: Thống nhất lại tỷ lệ theo khối lượng thực tế sau khi bổ sung nhân sự..."
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
            />
          </div>

          {history.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <History className="w-4 h-4 text-slate-500" />
                  <span>Lịch sử thay đổi tỷ lệ thưởng ({history.length})</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  {showHistory ? 'Thu gọn' : 'Xem chi tiết'}
                </span>
              </button>
              {showHistory && (
                <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto bg-white">
                  {[...history].reverse().map((entry) => {
                    const badge = ACTION_BADGE_MAP[entry.action] ?? {
                      label: entry.action,
                      className: 'bg-slate-100 text-slate-700',
                    };
                    return (
                      <div key={entry.id} className="px-4 py-2.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            <span className="font-semibold text-slate-800">
                              {entry.actorName} ({getRoleLabel(entry.actorRole)})
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono-tabular">
                            {formatDateVN(entry.timestamp.slice(0, 10))}{' '}
                            {entry.timestamp.slice(11, 16)}
                          </span>
                        </div>
                        <p className="text-slate-700">{entry.summary}</p>
                        {entry.reason && (
                          <p className="text-[11px] text-slate-500 italic">
                            Ghi chú: {entry.reason}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={!validation.isValid || draftShares.length === 0}
              data-testid="save-bonus-shares-btn"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>Lưu tỷ lệ chia thưởng (Đồng bộ hệ thống)</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
