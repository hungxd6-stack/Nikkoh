import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  ShieldCheck,
} from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import { evaluatePayment70Milestone } from '../utils/calculations';

interface Payment70AlertCardProps {
  project: Project;
  currentUser: UserAccount;
  showClosedHistory?: boolean;
  compactProjectHeader?: boolean;
  onOpenProject?: (projectId: string) => void;
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const Payment70AlertCard: React.FC<Payment70AlertCardProps> = ({
  project,
  currentUser,
  showClosedHistory = false,
  compactProjectHeader = false,
  onOpenProject,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
}) => {
  const evalState = evaluatePayment70Milestone(project);
  const workflow = project.payment70Workflow;

  const [accountantNote, setAccountantNote] = useState('');
  const [directorNote, setDirectorNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!evalState.isMilestoneReached) {
    return null;
  }

  if (evalState.status === 'CLOSED' && !showClosedHistory) {
    return null;
  }

  if (!evalState.isUrgentOpen && !(evalState.status === 'CLOSED' && showClosedHistory)) {
    return null;
  }

  const isAccountant = currentUser.role === 'ACCOUNTANT';
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';

  const handleAccountantConfirm = async () => {
    if (!onAccountantConfirmPayment70) return;
    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const res = await onAccountantConfirmPayment70(project.id, accountantNote.trim());
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Không thể xác nhận hoàn thành hồ sơ 70%.');
      } else {
        setAccountantNote('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDirectorClose = async () => {
    if (!onDirectorClosePayment70) return;
    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const res = await onDirectorClosePayment70(project.id, directorNote.trim());
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Không thể đóng cảnh báo hồ sơ 70%.');
      } else {
        setDirectorNote('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Closed audit history banner (only inside Project Finance tab)
  if (evalState.status === 'CLOSED' && workflow) {
    return (
      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-start justify-between gap-3 text-xs text-emerald-900">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold">
              Đã hoàn tất hồ sơ thanh toán 70% giá trị hợp đồng (
              <span className="font-mono-tabular">{formatVND(evalState.payment70ValueVnd)}</span>)
            </p>
            <p className="text-emerald-800">
              • Kế toán xác nhận: <strong>{workflow.accountantConfirmedByName}</strong> (
              {formatDateVN(workflow.accountantConfirmedAt?.slice(0, 10))})
              {workflow.accountantNote ? ` — Ghi chú: ${workflow.accountantNote}` : ''}
            </p>
            <p className="text-emerald-800">
              • Giám đốc đóng cảnh báo: <strong>{workflow.directorClosedByName}</strong> (
              {formatDateVN(workflow.directorClosedAt?.slice(0, 10))})
              {workflow.directorCloseNote ? ` — ${workflow.directorCloseNote}` : ''}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Step 2: Accountant confirmed -> waiting Super Admin closure
  if (evalState.status === 'ACCOUNTANT_CONFIRMED' && workflow) {
    return (
      <div className="p-4 rounded-xl bg-sky-50 border border-sky-300 space-y-3 text-xs text-sky-950">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <FileCheck2 className="w-5 h-5 text-sky-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              {compactProjectHeader && (
                <p className="text-[11px] font-semibold text-sky-800">
                  {project.code} · {project.name}
                </p>
              )}
              <p className="font-bold text-sm text-sky-950">
                Kế toán đã hoàn thành hồ sơ 70% — Chờ Giám đốc xác nhận đóng cảnh báo
              </p>
              <p className="text-sky-900">
                Giá trị đợt thanh toán 70%:{' '}
                <strong className="font-mono-tabular">{formatVND(evalState.payment70ValueVnd)}</strong> ·
                Xác nhận bởi: <strong>{workflow.accountantConfirmedByName}</strong> (
                {formatDateVN(workflow.accountantConfirmedAt?.slice(0, 10))})
                {workflow.accountantNote ? ` · Chứng từ: ${workflow.accountantNote}` : ''}
              </p>
            </div>
          </div>

          {onOpenProject && (
            <button
              type="button"
              onClick={() => onOpenProject(project.id)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-sky-300 bg-white hover:bg-sky-100 text-sky-900 font-semibold shrink-0 cursor-pointer"
            >
              <span>Mở dự án</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {errorMsg && (
          <p className="text-red-700 font-semibold">{errorMsg}</p>
        )}

        {isSuperAdmin && onDirectorClosePayment70 && (
          <div className="pt-2 border-t border-sky-200 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={directorNote}
              onChange={(e) => setDirectorNote(e.target.value)}
              placeholder="Ghi chú xác nhận đóng cảnh báo (tùy chọn)..."
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-sky-300 bg-white text-slate-800"
            />
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleDirectorClose()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Xác nhận &amp; Đóng cảnh báo</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // Step 1: ALERT_OPEN
  return (
    <div className="p-4 rounded-xl bg-amber-50 border-2 border-amber-400 space-y-3 text-xs text-amber-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {compactProjectHeader && (
              <p className="text-[11px] font-semibold text-amber-800">
                {project.code} · {project.name}
              </p>
            )}
            <p className="font-bold text-sm text-amber-950">
              Cảnh báo: Cần lập hồ sơ thanh toán 70% giá trị hợp đồng
            </p>
            <p className="text-amber-900">
              Giá trị đợt thanh toán 70%:{' '}
              <strong className="font-mono-tabular">{formatVND(evalState.payment70ValueVnd)}</strong> ·
              Điều kiện kích hoạt: {evalState.triggerReasons.join(' · ')}
            </p>
            {!isAccountant && (
              <p className="text-[11px] font-semibold text-amber-800">
                Đang chờ Kế toán lập chứng từ &amp; xác nhận hoàn thành hồ sơ 70%.
              </p>
            )}
          </div>
        </div>

        {onOpenProject && (
          <button
            type="button"
            onClick={() => onOpenProject(project.id)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-amber-950 font-semibold shrink-0 cursor-pointer"
          >
            <span>Mở dự án</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {errorMsg && (
        <p className="text-red-700 font-semibold">{errorMsg}</p>
      )}

      {isAccountant && onAccountantConfirmPayment70 && (
        <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={accountantNote}
            onChange={(e) => setAccountantNote(e.target.value)}
            placeholder="Số chứng từ / ngày gửi Chủ đầu tư (VD: CT-70-01 ngày 30/11)..."
            className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-slate-800"
          />
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleAccountantConfirm()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-slate-400 text-white font-semibold cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Xác nhận đã hoàn thành hồ sơ 70%</span>
          </button>
        </div>
      )}
    </div>
  );
};
