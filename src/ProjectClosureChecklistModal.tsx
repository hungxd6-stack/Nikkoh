import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Lock,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { Project } from '../types/nikkoh';
import {
  ClosureConditionResult,
  evaluateProjectClosureReadiness,
} from '../utils/projectClosureAudit';

interface ProjectClosureChecklistModalProps {
  isOpen: boolean;
  project: Project;
  onClose: () => void;
  onConfirmClose: (options?: {
    exceptionReason?: string;
    bypassedConditions?: string[];
  }) => void;
  onNavigateToTab?: (tab: 'purchaseOrders' | 'expenses' | 'clientPayments') => void;
}

export const ProjectClosureChecklistModal: React.FC<
  ProjectClosureChecklistModalProps
> = ({ isOpen, project, onClose, onConfirmClose, onNavigateToTab }) => {
  const audit = useMemo(
    () => evaluateProjectClosureReadiness(project),
    [project]
  );

  const [showExceptionForm, setShowExceptionForm] = useState(false);
  const [exceptionReason, setExceptionReason] = useState(
    audit.warrantyOnlyPending
      ? 'Chủ đầu tư đang giữ tiền bảo hành theo hợp đồng — Giám đốc phê duyệt đóng dự án sớm'
      : ''
  );

  if (!isOpen) return null;

  const handleCloseWithException = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = exceptionReason.trim();
    if (cleaned.length < 5) return;
    onConfirmClose({
      exceptionReason: cleaned,
      bypassedConditions: audit.failedConditionTitles,
    });
    onClose();
  };

  const handleStandardClose = () => {
    if (!audit.allPassed) return;
    onConfirmClose();
    onClose();
  };

  const tabButtonLabel = (cond: ClosureConditionResult) => {
    if (cond.targetTab === 'purchaseOrders') return 'Mở Đơn đặt hàng / KT-02';
    if (cond.targetTab === 'clientPayments') return 'Mở Thu tiền CĐT';
    return 'Mở Chi phí & Tạm ứng';
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Kiểm tra 4 điều kiện Đóng & Chốt Quyết Toán Dự Án"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden my-4">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              <h2 className="text-base font-bold">
                🔒 Đóng &amp; Chốt Quyết Toán Dự Án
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
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {/* Summary Banner */}
          <div
            className={`p-3.5 rounded-xl border flex items-start gap-2.5 ${
              audit.allPassed
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            {audit.allPassed ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <p className="font-bold">
                {audit.allPassed
                  ? 'Hồ sơ dự án đã đạt đủ 4/4 điều kiện — Sẵn sàng Đóng Dự Án & Công bố Quỹ thưởng!'
                  : `Đạt ${audit.passedCount}/${audit.totalCount} điều kiện bắt buộc — Còn mục dang dở cần xử lý trước khi đóng dự án`}
              </p>
              <p className="text-[11px] opacity-90 leading-relaxed">
                Khi Giám đốc bấm Đóng Dự Án, trạng thái chuyển sang Hoàn thành (COMPLETED), mở khóa công khai Bảng Chiết Tính Minh Bạch Quỹ Thưởng Tổng cho nhóm dự án và gửi bảng chi thưởng sang Kế toán.
              </p>
            </div>
          </div>

          {/* 4 Conditions Checklist */}
          <div className="space-y-2.5">
            {audit.conditions.map((cond) => (
              <div
                key={cond.id}
                data-testid={`closure-condition-${cond.id}`}
                className={`rounded-xl border p-3.5 space-y-2 ${
                  cond.passed
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-rose-200 bg-rose-50/40'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {cond.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">
                        {cond.order}. {cond.title}
                      </p>
                      <p
                        className={`text-[11px] mt-0.5 ${
                          cond.passed ? 'text-emerald-800' : 'text-rose-800 font-medium'
                        }`}
                      >
                        {cond.summary}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      cond.passed
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {cond.passed ? 'Đạt' : `Thiếu (${cond.unfinishedItems.length})`}
                  </span>
                </div>

                {!cond.passed && cond.unfinishedItems.length > 0 && (
                  <div className="pl-6 space-y-1.5">
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-rose-900">
                      {cond.unfinishedItems.slice(0, 8).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                      {cond.unfinishedItems.length > 8 && (
                        <li className="font-semibold italic">
                          ... và {cond.unfinishedItems.length - 8} mục khác chưa hoàn tất
                        </li>
                      )}
                    </ul>
                    {onNavigateToTab && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToTab(cond.targetTab);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-800 hover:text-amber-700 underline cursor-pointer mt-1"
                      >
                        <span>{tabButtonLabel(cond)}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Director Exception Confirmation when incomplete */}
          {!audit.allPassed && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-amber-950">
                      Quyền Ngoại lệ của Giám đốc (Đóng dự án sớm)
                    </p>
                    <p className="text-[11px] text-amber-900 mt-0.5">
                      Chỉ sử dụng khi Giám đốc chủ động quyết định đóng dự án (ví dụ: đã hoàn tất quyết toán thi công nhưng đang chờ hết hạn bảo hành mới thu tiền giữ lại).
                    </p>
                  </div>
                </div>
                {!showExceptionForm && (
                  <button
                    type="button"
                    data-testid="btn-open-director-exception"
                    onClick={() => setShowExceptionForm(true)}
                    className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-amber-950 font-bold cursor-pointer shrink-0"
                  >
                    Xác nhận ngoại lệ của Giám đốc
                  </button>
                )}
              </div>

              {showExceptionForm && (
                <form onSubmit={handleCloseWithException} className="space-y-2.5 pt-2 border-t border-amber-200">
                  <label
                    htmlFor="closure-exception-reason"
                    className="block font-semibold text-amber-950"
                  >
                    Lý do đóng dự án ngoại lệ (bắt buộc lưu vết kiểm toán)
                  </label>
                  <textarea
                    id="closure-exception-reason"
                    data-testid="closure-exception-reason-input"
                    rows={2}
                    required
                    minLength={5}
                    value={exceptionReason}
                    onChange={(e) => setExceptionReason(e.target.value)}
                    placeholder="VD: Đã quyết toán xong với CĐT, chỉ còn chờ thu hồi 5% bảo hành sau 12 tháng..."
                    className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExceptionForm(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      Hủy ngoại lệ
                    </button>
                    <button
                      type="submit"
                      data-testid="btn-confirm-director-exception-close"
                      disabled={exceptionReason.trim().length < 5}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-slate-300 text-white font-bold cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Xác nhận ngoại lệ của Giám đốc &amp; Đóng dự án</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            Quay lại xử lý
          </button>
          <button
            type="button"
            data-testid="btn-confirm-standard-project-close"
            disabled={!audit.allPassed}
            onClick={handleStandardClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>🔒 Đóng &amp; Chốt Quyết Toán Dự Án</span>
          </button>
        </div>
      </div>
    </div>
  );
};
