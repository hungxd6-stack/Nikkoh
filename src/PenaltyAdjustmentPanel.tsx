import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  History,
  Pencil,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  ProjectBonusSummary,
  canDirectAdjustPenalty,
  canProposePenaltyAdjustment,
} from '../utils/calculations';
import { CurrencyInput } from './CurrencyInput';

interface PenaltyAdjustmentPanelProps {
  project: Project;
  currentUser: UserAccount;
  summary: ProjectBonusSummary;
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
}

export const PenaltyAdjustmentPanel: React.FC<PenaltyAdjustmentPanelProps> = ({
  project,
  currentUser,
  summary,
  onDirectAdjustPenalty,
  onProposePenaltyAdjustment,
  onReviewPenaltyProposal,
}) => {
  const isSuperAdmin =
    currentUser.role === 'SUPER_ADMIN' || canDirectAdjustPenalty(currentUser);
  const isAssignedGdda = canProposePenaltyAdjustment(currentUser, project);

  const [showDirectForm, setShowDirectForm] = useState(false);
  const [directAmount, setDirectAmount] = useState<string>(
    String(summary.effectiveTotalPenalty)
  );
  const [directReason, setDirectReason] = useState('');

  const [showProposeForm, setShowProposeForm] = useState(false);
  const [proposedAmount, setProposedAmount] = useState<string>(
    String(summary.effectiveTotalPenalty)
  );
  const [proposeReason, setProposeReason] = useState('');

  const [reviewNote, setReviewNote] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setDirectAmount(String(summary.effectiveTotalPenalty));
    setProposedAmount(String(summary.effectiveTotalPenalty));
  }, [project.id, summary.effectiveTotalPenalty]);

  const penaltyState = project.penaltyAdjustment;
  const pendingProposal =
    penaltyState?.pendingProposal?.status === 'PENDING'
      ? penaltyState.pendingProposal
      : null;
  const history = penaltyState?.history ?? [];

  const handleOpenDirectForm = () => {
    setDirectAmount(String(summary.effectiveTotalPenalty));
    setDirectReason('');
    setFeedback(null);
    setShowDirectForm((v) => !v);
  };

  const handleOpenProposeForm = () => {
    setProposedAmount(String(summary.effectiveTotalPenalty));
    setProposeReason('');
    setFeedback(null);
    setShowProposeForm((v) => !v);
  };

  const handleQuickWaivePenalty = async () => {
    if (!isSuperAdmin || !onDirectAdjustPenalty) return;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const reasonText =
        directReason.trim() || 'Giám đốc miễn giảm khấu trừ phạt về 0 đ';
      const res = await onDirectAdjustPenalty(project.id, 0, reasonText);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error ?? 'Không thể miễn phạt dự án.' });
        return;
      }
      setDirectAmount('0');
      setShowDirectForm(false);
      setDirectReason('');
      setFeedback({
        type: 'success',
        text: 'Đã miễn toàn bộ khấu trừ phạt về 0 ₫, lưu lên Supabase và tính lại Quỹ thưởng ngay lập tức.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDirectAdjustPenalty) return;
    const numeric = Number(String(directAmount).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(numeric) || numeric < 0) {
      setFeedback({ type: 'error', text: 'Vui lòng nhập mức phạt hợp lệ (>= 0 VNĐ).' });
      return;
    }
    const reasonText =
      directReason.trim() ||
      (Math.round(numeric) === 0
        ? 'Giám đốc miễn giảm khấu trừ phạt về 0 đ'
        : 'Giám đốc điều chỉnh mức khấu trừ phạt');
    setIsSubmitting(true);
    try {
      const res = await onDirectAdjustPenalty(project.id, Math.round(numeric), reasonText);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error ?? 'Không thể lưu điều chỉnh mức phạt.' });
        return;
      }
      setShowDirectForm(false);
      setDirectReason('');
      setFeedback({
        type: 'success',
        text: `Đã cập nhật khấu trừ phạt dự án thành ${formatVND(Math.round(numeric))} và tính lại Quỹ thưởng.`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onProposePenaltyAdjustment) return;
    const numeric = Number(proposedAmount);
    if (!Number.isFinite(numeric) || numeric < 0) {
      setFeedback({ type: 'error', text: 'Mức phạt đề xuất phải lớn hơn hoặc bằng 0 VNĐ.' });
      return;
    }
    if (!proposeReason.trim()) {
      setFeedback({ type: 'error', text: 'Vui lòng nhập lý do giải trình gửi Giám đốc.' });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await onProposePenaltyAdjustment(
        project.id,
        Math.round(numeric),
        proposeReason.trim()
      );
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error ?? 'Không thể gửi đề xuất điều chỉnh mức phạt.' });
        return;
      }
      setShowProposeForm(false);
      setProposeReason('');
      setFeedback({
        type: 'success',
        text: 'Đã gửi đề xuất điều chỉnh mức phạt tới Giám đốc công ty (Chờ Giám đốc phê duyệt).',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReview = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!onReviewPenaltyProposal) return;
    setIsSubmitting(true);
    try {
      const res = await onReviewPenaltyProposal(project.id, decision, reviewNote.trim());
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error ?? 'Không thể xử lý đề xuất.' });
        return;
      }
      setReviewNote('');
      setFeedback({
        type: 'success',
        text:
          decision === 'APPROVED'
            ? 'Đã phê duyệt đề xuất và cập nhật lại Quỹ thưởng thực tế của dự án.'
            : 'Đã từ chối đề xuất và giữ nguyên mức phạt tính tự động ban đầu.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-4 space-y-3 text-xs">
      {/* Header & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-900">
              Kiểm soát &amp; Điều chỉnh Khấu trừ phạt (Tiến độ / Chất lượng)
            </span>
            {summary.isPenaltyOverridden && (
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px]">
                Đã điều chỉnh bởi Giám đốc
              </span>
            )}
          </div>
          <p className="text-slate-500 mt-0.5">
            Phạt tự động ban đầu:{' '}
            <strong className="font-mono-tabular text-slate-700">
              {formatVND(summary.autoTotalPenalty)}
            </strong>{' '}
            · Đang áp dụng vào quỹ thưởng:{' '}
            <strong
              className={`font-mono-tabular ${
                summary.effectiveTotalPenalty > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatVND(summary.effectiveTotalPenalty)}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && onDirectAdjustPenalty && summary.effectiveTotalPenalty > 0 && (
            <button
              type="button"
              disabled={isSubmitting}
              data-testid="penalty-panel-quick-waive-btn"
              onClick={() => void handleQuickWaivePenalty()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 font-semibold cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              <span>Miễn phạt về 0 đ</span>
            </button>
          )}
          {isSuperAdmin && onDirectAdjustPenalty && (
            <button
              type="button"
              data-testid="penalty-panel-direct-adjust-btn"
              onClick={handleOpenDirectForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-amber-400" />
              <span>Điều chỉnh khấu trừ phạt</span>
            </button>
          )}

          {isAssignedGdda && onProposePenaltyAdjustment && (
            <button
              type="button"
              onClick={handleOpenProposeForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 text-amber-700" />
              <span>Đề xuất điều chỉnh mức phạt</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-lg border flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="font-semibold">{feedback.text}</span>
        </div>
      )}

      {/* Pending Proposal Banner */}
      {pendingProposal && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-200 text-amber-950 font-bold text-[11px]">
                  <Clock className="w-3 h-3" />
                  <span>Chờ Giám đốc phê duyệt</span>
                </span>
                <span className="text-slate-700">
                  Đề xuất bởi <strong>{pendingProposal.proposedByName}</strong> (
                  {formatDateVN(pendingProposal.proposedAt.slice(0, 10))})
                </span>
              </div>
              <p className="mt-1.5 text-slate-900">
                Mức khấu trừ phạt đề xuất:{' '}
                <strong className="font-mono-tabular text-sm text-amber-900">
                  {formatVND(pendingProposal.proposedAmount)}
                </strong>
              </p>
              <p className="mt-0.5 text-slate-700">
                <strong>Lý do giải trình:</strong> {pendingProposal.reason}
              </p>
            </div>
          </div>

          {isSuperAdmin && onReviewPenaltyProposal && (
            <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Ghi chú phê duyệt / từ chối (tùy chọn)..."
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-slate-800"
              />
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleReview('APPROVED')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white font-semibold cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Phê duyệt đề xuất</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleReview('REJECTED')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-red-300 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 font-semibold cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Từ chối</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Super Admin Direct Adjust Form */}
      {showDirectForm && isSuperAdmin && (
        <form
          onSubmit={handleSubmitDirect}
          className="p-3.5 rounded-xl bg-white border border-slate-300 space-y-3"
        >
          <p className="font-bold text-slate-900">
            Giám đốc điều chỉnh trực tiếp giá trị khấu trừ phạt (VNĐ)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor={`direct-penalty-amount-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Số tiền phạt mới (VNĐ) *
              </label>
              <CurrencyInput
                id={`direct-penalty-amount-${project.id}`}
                value={Math.max(0, Math.round(Number(String(directAmount).replace(/[^\d.-]/g, '')) || 0))}
                onChangeValue={(val: number) =>
                  setDirectAmount(String(Math.max(0, Math.round(val || 0))))
                }
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono-tabular bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Nhập 0 để miễn giảm phạt hoàn toàn.
              </p>
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor={`direct-penalty-reason-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Lý do điều chỉnh
              </label>
              <input
                id={`direct-penalty-reason-${project.id}`}
                type="text"
                value={directReason}
                onChange={(e) => setDirectReason(e.target.value)}
                placeholder="VD: Miễn giảm phạt do chủ đầu tư thay đổi thiết kế & chậm bàn giao mặt bằng"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowDirectForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
            >
              Áp dụng vào Quỹ thưởng
            </button>
          </div>
        </form>
      )}

      {/* GĐDA Proposal Form */}
      {showProposeForm && isAssignedGdda && (
        <form
          onSubmit={handleSubmitProposal}
          className="p-3.5 rounded-xl bg-white border border-amber-300 space-y-3"
        >
          <p className="font-bold text-slate-900">
            GĐDA đề xuất điều chỉnh mức khấu trừ phạt lên Giám đốc công ty
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor={`propose-penalty-amount-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Mức phạt đề xuất (VNĐ) *
              </label>
              <input
                id={`propose-penalty-amount-${project.id}`}
                type="number"
                step={1}
                min={0}
                required
                value={proposedAmount}
                onChange={(e) => setProposedAmount(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono-tabular bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor={`propose-penalty-reason-${project.id}`}
                className="block font-semibold text-slate-700 mb-1"
              >
                Lý do giải trình *
              </label>
              <input
                id={`propose-penalty-reason-${project.id}`}
                type="text"
                required
                value={proposeReason}
                onChange={(e) => setProposeReason(e.target.value)}
                placeholder="VD: Trễ tiến độ do lỗi chủ đầu tư bàn giao mặt bằng muộn 10 ngày"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowProposeForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
            >
              Gửi đề xuất lên Giám đốc
            </button>
          </div>
        </form>
      )}

      {/* History Log */}
      {history.length > 0 && (
        <div className="pt-2 border-t border-slate-200 space-y-1.5">
          <p className="font-semibold text-slate-700 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Lịch sử điều chỉnh &amp; phê duyệt mức phạt ({history.length})</span>
          </p>
          <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
            {history.map((item) => {
              const badgeLabel =
                item.action === 'DIRECT_ADJUST'
                  ? 'Giám đốc điều chỉnh'
                  : item.action === 'PROPOSED'
                  ? 'GĐDA đề xuất'
                  : item.action === 'APPROVED'
                  ? 'Đã phê duyệt'
                  : 'Đã từ chối';
              const badgeColor =
                item.action === 'REJECTED'
                  ? 'bg-red-100 text-red-700'
                  : item.action === 'PROPOSED'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-800';
              return (
                <div
                  key={item.id}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`px-1.5 py-0.5 rounded font-semibold ${badgeColor}`}>
                      {badgeLabel}
                    </span>
                    <strong className="text-slate-900">{item.actorName}:</strong>
                    <span className="font-mono-tabular font-semibold text-slate-800">
                      {formatVND(item.amount)}
                    </span>
                    <span className="text-slate-600">({item.reason})</span>
                  </div>
                  <span className="font-mono-tabular text-slate-400">
                    {formatDateVN(item.timestamp.slice(0, 10))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
