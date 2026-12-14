import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  FileSpreadsheet,
  Pencil,
  Printer,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import {
  Project,
  ProjectBonusSettlement,
  ProjectRevenueBonusConfig,
  UserAccount,
} from '../types/nikkoh';
import {
  canConfirmBonusSettlementPayout,
  ConfirmBonusPayoutPayload,
  exportBonusSettlementToExcel,
} from '../utils/bonusSettlement';
import { formatDateVN, formatVND } from '../utils/formatters';
import { calculateProjectFinancials } from '../utils/projectFinancials';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { NikkohLogo } from './NikkohLogo';
import { PaidRedStamp } from './PaidRedStamp';
import { ProjectProfitBreakdownCard } from './ProjectProfitBreakdownCard';
import { RevenueBonusOverridePanel } from './RevenueBonusOverridePanel';

interface BonusSettlementPayoutCardProps {
  project: Project;
  settlement: ProjectBonusSettlement;
  currentUser: UserAccount;
  companyLogoUrl?: string;
  compact?: boolean;
  onConfirmPaid?: (
    projectId: string,
    payload: ConfirmBonusPayoutPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onRecalculateSettlement?: (
    projectId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateMemberBank?: (
    projectId: string,
    slotKey: string,
    userId: string | undefined,
    bankAccountNumber: string,
    bankName: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateMemberTncn?: (
    projectId: string,
    slotKey: string,
    tncnPercent: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateRevenueBonusConfig?: (
    projectId: string,
    config: ProjectRevenueBonusConfig
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateProjectTaxConfig?: (
    projectId: string,
    patch: { clientVatRatePercent?: number; corporateTaxRate?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenProject?: (projectId: string) => void;
}

export const BonusSettlementPayoutCard: React.FC<BonusSettlementPayoutCardProps> = ({
  project,
  settlement,
  currentUser,
  companyLogoUrl,
  compact = false,
  onConfirmPaid,
  onRecalculateSettlement,
  onUpdateMemberBank,
  onUpdateMemberTncn,
  onUpdateRevenueBonusConfig,
  onUpdateProjectTaxConfig,
  onOpenProject,
}) => {
  const isPaid = settlement.status === 'PAID';
  const liveFinancials = calculateProjectFinancials(project);
  const canConfirm = canConfirmBonusSettlementPayout(currentUser);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [paidDate, setPaidDate] = useState(todayIso);
  const [voucherNumber, setVoucherNumber] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [editingBankSlot, setEditingBankSlot] = useState<string | null>(null);
  const [bankAccDraft, setBankAccDraft] = useState('');
  const [bankNameDraft, setBankNameDraft] = useState('');
  const [tncnDrafts, setTncnDrafts] = useState<Record<string, string>>({});

  const [showPrintPreview, setShowPrintPreview] = useState(false);

  const totalSharePct = Math.round(
    settlement.rows.reduce((s, r) => s + r.sharePercent, 0) * 10
  ) / 10;
  const totalGross = settlement.rows.reduce((s, r) => s + r.grossBonus, 0);
  const totalPenalty = settlement.rows.reduce((s, r) => s + r.penaltyTotal, 0);
  const totalTncn = settlement.rows.reduce((s, r) => s + r.tncnAmount, 0);

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onConfirmPaid) return;
    setBusy(true);
    setFeedback(null);
    const res = await onConfirmPaid(project.id, {
      paidDate: paidDate || todayIso,
      voucherNumber: voucherNumber.trim(),
      payoutNote: payoutNote.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể xác nhận chi thưởng.' });
      return;
    }
    setShowConfirmModal(false);
    setFeedback({
      type: 'ok',
      text: `Đã xác nhận chi thưởng dự án ${settlement.projectCode} (${formatVND(
        settlement.totalNetPayable
      )}) và lưu vết lên hệ thống.`,
    });
  };

  const handleRecalculate = async () => {
    if (!onRecalculateSettlement || isPaid) return;
    setBusy(true);
    setFeedback(null);
    const res = await onRecalculateSettlement(project.id);
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể đồng bộ lại số liệu.' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: 'Đã cập nhật lại Bảng Quyết Toán Chi Thưởng theo lợi nhuận thực tế mới nhất.',
    });
  };

  const handleSaveBank = async (slotKey: string, userId?: string) => {
    if (!onUpdateMemberBank) return;
    setBusy(true);
    const res = await onUpdateMemberBank(
      project.id,
      slotKey,
      userId,
      bankAccDraft.trim(),
      bankNameDraft.trim()
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu số tài khoản.' });
      return;
    }
    setEditingBankSlot(null);
    setFeedback({ type: 'ok', text: 'Đã cập nhật thông tin tài khoản nhận thưởng.' });
  };

  const handleCommitTncn = (slotKey: string, rawValue: string) => {
    if (!onUpdateMemberTncn || isPaid) return;
    const normalized = rawValue.replace(',', '.').trim();
    const parsed = normalized === '' ? 0 : Number(normalized);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(100, Math.max(0, Math.round(parsed * 100) / 100));
    void onUpdateMemberTncn(project.id, slotKey, clamped);
  };

  const triggerPdfPrint = () => {
    setShowPrintPreview(true);
    const prevTitle = document.title;
    const safeCode = (settlement.projectCode || 'DuAn').replace(/[\\/:*?"<>|]/g, '_');
    document.title = `Phieu_Chi_Thuong_${safeCode}`;
    document.body.classList.add('nikkoh-print-modal-open');
    const cleanup = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
      });
    });
  };

  const closePrintPreview = () => {
    document.body.classList.remove('nikkoh-print-modal-open');
    setShowPrintPreview(false);
  };

  return (
    <div
      data-testid={`bonus-settlement-card-${project.id}`}
      className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden"
    >
      {/* Header */}
      <div
        className={`px-5 py-4 border-b flex flex-wrap items-start justify-between gap-3 ${
          isPaid
            ? 'bg-emerald-50/70 border-emerald-200'
            : 'bg-amber-50/70 border-amber-200'
        }`}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Award
              className={`w-4 h-4 shrink-0 ${
                isPaid ? 'text-emerald-700' : 'text-amber-700'
              }`}
            />
            <h3 className="text-sm font-bold text-slate-900">
              Bảng Quyết Toán Chi Thưởng Dự Án
            </h3>
            <span
              data-testid={`bonus-settlement-status-${project.id}`}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                isPaid
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-600 text-white'
              }`}
            >
              {isPaid ? 'Đã chi thưởng' : 'Chờ Kế toán giải ngân'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-700">
            <span className="font-mono-tabular font-semibold text-slate-900">
              {settlement.projectCode}
            </span>
            <span>·</span>
            {onOpenProject ? (
              <button
                type="button"
                onClick={() => onOpenProject(project.id)}
                className="font-semibold text-slate-900 hover:text-amber-700 hover:underline text-left cursor-pointer"
              >
                {settlement.projectName}
              </button>
            ) : (
              <span className="font-semibold text-slate-900">{settlement.projectName}</span>
            )}
            <span className="text-[11px] text-slate-500">
              (Chốt ngày {formatDateVN((settlement.generatedAt || '').slice(0, 10))})
            </span>
          </div>
          {isPaid && (
            <p className="text-[11px] text-emerald-900 font-medium">
              Đã giải ngân ngày <strong>{formatDateVN(settlement.paidDate)}</strong>
              {settlement.voucherNumber ? ` · UNC/CT: ${settlement.voucherNumber}` : ''}
              {settlement.paidByName ? ` · Xác nhận bởi: ${settlement.paidByName}` : ''}
              {settlement.payoutNote ? ` · ${settlement.payoutNote}` : ''}
            </p>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {canConfirm && onRecalculateSettlement && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRecalculate()}
              title="Tính lại và đồng bộ lên Supabase theo Lợi nhuận Ròng Sau Thuế mới nhất (giữ nguyên % TNCN & chứng từ đã chi)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isPaid ? 'Đồng bộ lại số liệu' : 'Cập nhật số liệu'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid={`bonus-export-excel-${project.id}`}
            onClick={() => exportBonusSettlementToExcel(settlement)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-semibold cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Xuất Excel</span>
          </button>
          <button
            type="button"
            data-testid={`bonus-export-pdf-${project.id}`}
            onClick={triggerPdfPrint}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-300 bg-white hover:bg-sky-50 text-sky-900 text-xs font-semibold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Xuất Phiếu Chi (PDF)</span>
          </button>
          {!isPaid && canConfirm && onConfirmPaid && (
            <button
              type="button"
              data-testid={`bonus-confirm-paid-btn-${project.id}`}
              disabled={busy}
              onClick={() => setShowConfirmModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>✓ Xác nhận Đã Chi Thưởng</span>
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className={compact ? 'p-4 space-y-3' : 'p-5 space-y-4'}>
        {feedback && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* KPI summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono-tabular">
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50">
            <p className="font-sans text-[11px] text-slate-500">Quyết toán CĐT / Tổng chi</p>
            <p className="font-bold text-slate-900 mt-0.5">
              {formatVND(settlement.effectiveContractValue)}
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Chi thực tế: {formatVND(settlement.actualTotalCost)}
            </p>
          </div>
          <div
            className={`p-3 rounded-lg border ${
              settlement.actualNetProfit > 0
                ? 'border-emerald-200 bg-emerald-50/50'
                : 'border-rose-200 bg-rose-50/60'
            }`}
          >
            <p
              className={`font-sans text-[11px] ${
                settlement.actualNetProfit > 0 ? 'text-emerald-800' : 'text-rose-800'
              }`}
            >
              Lợi nhuận Ròng Sau Thuế
            </p>
            <p
              className={`font-bold text-sm mt-0.5 ${
                settlement.actualNetProfit > 0 ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {formatVND(settlement.actualNetProfit)}
            </p>
            <p
              className={`text-[10px] mt-0.5 ${
                settlement.actualNetProfit > 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              Tỷ suất LN / DT thuần: {settlement.actualNetProfitMargin}% · TNDN {settlement.corporateTaxRate ?? liveFinancials.corporateTaxRate}%
            </p>
          </div>
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/60">
            <p className="font-sans text-[11px] text-amber-900">
              {settlement.bonusMode === 'REVENUE_OVERRIDE'
                ? `Quỹ thưởng (${settlement.revenueBonusPercent ?? 0}% Doanh thu)`
                : `Tổng quỹ thưởng Team (${settlement.bonusPoolRate}%)`}
            </p>
            <p
              data-testid={`bonus-settlement-pool-${project.id}`}
              className="font-bold text-amber-900 text-sm mt-0.5"
            >
              {formatVND(settlement.totalBonusPoolAmount)}
            </p>
            <p className="text-[10px] text-amber-800 mt-0.5 font-sans">
              {settlement.bonusMode === 'REVENUE_OVERRIDE'
                ? `Giám đốc duyệt theo DT ${
                    settlement.revenueBonusBasis === 'PRE_VAT' ? 'trước VAT' : 'sau VAT'
                  }`
                : settlement.excessTeamBonusPool && settlement.excessTeamBonusPool > 0
                ? `${settlement.rows.length} nhân sự · Gồm +${settlement.excessTeamSharePercent ?? 0}% LN vượt ngưỡng ${settlement.profitThresholdPercent ?? 25}%`
                : `${settlement.rows.length} nhân sự nhận thưởng`}
            </p>
          </div>
          <div className="p-3 rounded-lg border border-slate-300 bg-slate-900 text-white">
            <p className="font-sans text-[11px] text-slate-300">Tổng thực chi Net</p>
            <p className="font-bold text-amber-300 text-sm mt-0.5">
              {formatVND(settlement.totalNetPayable)}
            </p>
            <p className="text-[10px] text-slate-300 mt-0.5">
              Sau khấu trừ phạt &amp; TNCN
            </p>
          </div>
        </div>

        {/* Chiết tính 5 dòng Lợi nhuận Ròng (Chưa VAT & Sau Thuế TNDN — Kế toán & Giám đốc chỉnh được % TNDN kể cả dự án đã hoàn thành) */}
        <ProjectProfitBreakdownCard
          project={project}
          financials={liveFinancials}
          currentUser={currentUser}
          compact
          readOnly={false}
          testIdPrefix={`bonus-settlement-breakdown-${project.id}`}
          onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
        />

        {/* Khung tùy chọn Cơ chế Thưởng theo % Doanh thu — CHỈ hiển thị với Giám đốc (SUPER_ADMIN) */}
        {currentUser.role === 'SUPER_ADMIN' && onUpdateRevenueBonusConfig && (
          <RevenueBonusOverridePanel
            project={project}
            currentUser={currentUser}
            effectiveContractValue={settlement.effectiveContractValue}
            rawNetProfit={settlement.actualNetProfit}
            compact
            onUpdateRevenueBonusConfig={onUpdateRevenueBonusConfig}
          />
        )}

        {/* Member Payout Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3 text-center w-10">STT</th>
                <th className="py-2.5 px-3">Họ và tên</th>
                <th className="py-2.5 px-3">Vai trò</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Tỷ lệ (%)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Thưởng gốc</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Phạt / TNCN</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Thực nhận (VNĐ)</th>
                <th className="py-2.5 px-3 min-w-[200px]">Số tài khoản &amp; Ngân hàng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settlement.rows.map((row, idx) => {
                const isEditingBank = editingBankSlot === row.slotKey;
                return (
                  <tr
                    key={row.slotKey}
                    className={row.isDeparted ? 'bg-slate-50/80' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-2.5 px-3 text-center font-mono-tabular text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      <div>{row.userName}</div>
                      {row.isDeparted && (
                        <div className="text-[10px] font-normal text-slate-500">
                          Đã rời DA{row.departedNote ? ` · ${row.departedNote}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {row.roleLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold whitespace-nowrap">
                      {row.sharePercent}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800 whitespace-nowrap">
                      {formatVND(row.grossBonus)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular text-[11px] whitespace-nowrap">
                      {row.penaltyTotal > 0 && (
                        <div className="text-rose-600 mb-0.5">
                          Phạt: -{formatVND(row.penaltyTotal)}
                        </div>
                      )}
                      {!isPaid && canConfirm && onUpdateMemberTncn ? (
                        <div className="inline-flex flex-col items-end gap-0.5">
                          <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 font-sans">
                            <span>TNCN</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.5"
                              data-testid={`bonus-tncn-input-${row.slotKey}`}
                              value={
                                tncnDrafts[row.slotKey] !== undefined
                                  ? tncnDrafts[row.slotKey]
                                  : String(row.tncnPercent ?? 0)
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                setTncnDrafts((prev) => ({ ...prev, [row.slotKey]: val }));
                                if (val === '' || Number.isFinite(Number(val.replace(',', '.')))) {
                                  handleCommitTncn(row.slotKey, val);
                                }
                              }}
                              onBlur={(e) => {
                                handleCommitTncn(row.slotKey, e.target.value);
                                setTncnDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[row.slotKey];
                                  return next;
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  (e.currentTarget as HTMLInputElement).blur();
                                }
                              }}
                              aria-label={`Phần trăm thuế TNCN của ${row.userName}`}
                              className="w-14 px-1.5 py-0.5 text-right font-mono-tabular text-[11px] font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-400"
                            />
                            <span className="font-semibold text-slate-600">%</span>
                          </label>
                          <div className={row.tncnAmount > 0 ? 'text-rose-700 text-[10px]' : 'text-slate-400 text-[10px]'}>
                            {row.tncnAmount > 0 ? `-${formatVND(row.tncnAmount)}` : '0 ₫'}
                          </div>
                        </div>
                      ) : row.tncnAmount > 0 ? (
                        <div className="text-slate-600">
                          TNCN{typeof row.tncnPercent === 'number' ? ` (${row.tncnPercent}%)` : ''}: -
                          {formatVND(row.tncnAmount)}
                        </div>
                      ) : row.penaltyTotal === 0 ? (
                        <span className="text-slate-400">TNCN 0% · 0 ₫</span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-amber-800 whitespace-nowrap">
                      {formatVND(row.netBonus)}
                    </td>
                    <td className="py-2.5 px-3">
                      {isEditingBank ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={bankAccDraft}
                            onChange={(e) => setBankAccDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveBank(row.slotKey, row.userId);
                              } else if (e.key === 'Escape') {
                                setEditingBankSlot(null);
                              }
                            }}
                            placeholder="Số tài khoản..."
                            className="w-full px-2 py-1 rounded border border-slate-300 text-[11px] font-mono-tabular focus:outline-none focus:border-amber-500"
                          />
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={bankNameDraft}
                              onChange={(e) => setBankNameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSaveBank(row.slotKey, row.userId);
                                } else if (e.key === 'Escape') {
                                  setEditingBankSlot(null);
                                }
                              }}
                              placeholder="Ngân hàng (VD: Vietcombank)..."
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 text-[11px] focus:outline-none focus:border-amber-500"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveBank(row.slotKey, row.userId)}
                              className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                              title="Lưu STK"
                            >
                              <Save className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBankSlot(null)}
                              className="p-1 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                              title="Hủy"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ) : !isPaid && canConfirm && onUpdateMemberBank ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBankSlot(row.slotKey);
                            setBankAccDraft(row.bankAccountNumber || '');
                            setBankNameDraft(row.bankName || '');
                          }}
                          title="Nhấp để cập nhật số tài khoản & ngân hàng nhận thưởng"
                          className="w-full flex items-center justify-between gap-2 text-left rounded px-1.5 py-1 -mx-1.5 -my-1 hover:bg-amber-50/80 transition-colors cursor-pointer group"
                        >
                          <div className="min-w-0">
                            {row.bankAccountNumber ? (
                              <>
                                <div className="font-mono-tabular font-semibold text-slate-900 truncate group-hover:text-amber-900">
                                  {row.bankAccountNumber}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {row.bankName || 'Chưa ghi ngân hàng'}
                                </div>
                              </>
                            ) : (
                              <span className="text-[11px] italic text-slate-400 group-hover:text-amber-700">
                                + Nhập STK &amp; Ngân hàng
                              </span>
                            )}
                          </div>
                          <Pencil className="w-3 h-3 text-slate-400 group-hover:text-amber-700 shrink-0" />
                        </button>
                      ) : (
                        <div className="min-w-0">
                          {row.bankAccountNumber ? (
                            <>
                              <div className="font-mono-tabular font-semibold text-slate-900 truncate">
                                {row.bankAccountNumber}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">
                                {row.bankName || 'Chưa ghi ngân hàng'}
                              </div>
                            </>
                          ) : (
                            <span className="text-[11px] italic text-slate-400">
                              Chưa cập nhật STK
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-100 font-bold text-slate-900 border-t border-slate-300">
                <td className="py-2.5 px-3" colSpan={3}>
                  TỔNG CỘNG
                </td>
                <td className="py-2.5 px-3 text-right font-mono-tabular">
                  {totalSharePct}%
                </td>
                <td className="py-2.5 px-3 text-right font-mono-tabular">
                  {formatVND(totalGross)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono-tabular text-[11px]">
                  {totalPenalty + totalTncn > 0
                    ? `-${formatVND(totalPenalty + totalTncn)}`
                    : '0 ₫'}
                </td>
                <td className="py-2.5 px-3 text-right font-mono-tabular text-amber-900">
                  {formatVND(settlement.totalNetPayable)}
                </td>
                <td className="py-2.5 px-3 text-[10px] font-normal italic text-slate-600">
                  {numberToVietnameseWords(settlement.totalNetPayable)}./.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirmation Warning Modal for "✓ Xác nhận Đã Chi Thưởng" */}
      {showConfirmModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận Đã Chi Thưởng Dự Án"
            className="fixed inset-0 z-[95] bg-slate-900/65 flex items-center justify-center p-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !busy) setShowConfirmModal(false);
            }}
          >
            <form
              onSubmit={(e) => void handleConfirmSubmit(e)}
              onMouseDown={(e) => e.stopPropagation()}
              className="bg-white rounded-xl border border-slate-200 max-w-md w-full shadow-2xl overflow-hidden text-xs"
            >
              <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Xác nhận Đã Chi Thưởng Dự Án?
                  </h4>
                  <p className="text-[11px] text-amber-900 mt-0.5 leading-relaxed">
                    Thao tác này sẽ đóng dấu <strong>ĐÃ THANH TOÁN</strong>, khóa cứng bảng quyết toán chi thưởng của dự án{' '}
                    <strong>{settlement.projectCode}</strong> và gửi thông báo hoàn tất giải ngân tới Giám đốc.
                  </p>
                </div>
              </div>

              <div className="p-5 space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between">
                  <span className="text-slate-600">Tổng tiền thực chi (Net):</span>
                  <span className="font-mono-tabular text-sm font-extrabold text-emerald-700">
                    {formatVND(settlement.totalNetPayable)}
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày chi thưởng thực tế *
                  </label>
                  <input
                    type="date"
                    required
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số UNC / Phiếu chi (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={voucherNumber}
                    onChange={(e) => setVoucherNumber(e.target.value)}
                    placeholder="VD: UNC-THUONG-2026-01"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú giải ngân (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={payoutNote}
                    onChange={(e) => setPayoutNote(e.target.value)}
                    placeholder="VD: Đã chuyển khoản đủ cho tất cả thành viên"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowConfirmModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid={`bonus-confirm-paid-submit-${project.id}`}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{busy ? 'Đang lưu...' : 'Xác nhận Đã Chi'}</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Printable A4 PDF Sheet Modal */}
      {showPrintPreview &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[96] bg-slate-900/70 flex items-center justify-center p-3 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closePrintPreview();
            }}
          >
            <style media="print">{`@page { size: A4 landscape; margin: 12mm; }`}</style>
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="bg-white rounded-xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl print:max-w-none print:max-h-none print:shadow-none print:rounded-none print-only-sheet"
            >
              <div className="no-print px-5 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 text-xs">
                <span className="font-bold">
                  Phiếu Chi Thưởng Dự Án — {settlement.projectCode}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>In / Lưu PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={closePrintPreview}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-600 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Đóng</span>
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto p-6 sm:p-8 bg-white text-slate-950 nikkoh-contract-doc print:p-0 print:overflow-visible">
                <div className="flex items-center justify-between gap-4 border-b border-slate-400 pb-3 mb-5">
                  <div className="flex items-center gap-3">
                    <NikkohLogo variant="dark" size="xs" customLogoUrl={companyLogoUrl} />
                    <div className="text-[11px] leading-tight">
                      <p className="font-extrabold uppercase">
                        CÔNG TY CỔ PHẦN XÂY DỰNG &amp; THƯƠNG MẠI NIKKOH
                      </p>
                      <p className="text-slate-600">
                        1st Floor, 125 Hoang Van Thai Street, Phuong Liet Ward, Ha noi
                      </p>
                    </div>
                  </div>
                  <div className="text-right text-[11px] font-mono-tabular">
                    <p className="font-bold">Mã DA: {settlement.projectCode}</p>
                    <p>Ngày chốt: {formatDateVN((settlement.generatedAt || '').slice(0, 10))}</p>
                  </div>
                </div>

                <div className="relative text-center mb-5">
                  <h2 className="text-[18px] font-bold uppercase">
                    BẢNG QUYẾT TOÁN &amp; PHIẾU CHI THƯỞNG DỰ ÁN
                  </h2>
                  <p className="text-[13px] font-semibold mt-1">{settlement.projectName}</p>
                  {isPaid && (
                    <div className="mt-2 sm:mt-0 sm:absolute sm:right-0 sm:top-1/2 sm:-translate-y-1/2">
                      <PaidRedStamp
                        paidDate={settlement.paidDate}
                        voucherNumber={settlement.voucherNumber}
                        size="md"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-3 mb-4 text-[12px] border border-slate-800 p-3 bg-slate-50">
                  <div>
                    <div className="text-slate-600 text-[11px]">Giá trị Quyết toán CĐT</div>
                    <div className="font-bold font-mono-tabular">
                      {formatVND(settlement.effectiveContractValue)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-600 text-[11px]">Tổng chi phí thực tế</div>
                    <div className="font-bold font-mono-tabular">
                      {formatVND(settlement.actualTotalCost)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-600 text-[11px]">
                      Lợi nhuận thực tế ({settlement.actualNetProfitMargin}%)
                    </div>
                    <div className="font-bold font-mono-tabular">
                      {formatVND(settlement.actualNetProfit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-600 text-[11px]">
                      Tổng quỹ thưởng Team ({settlement.bonusPoolRate}%)
                    </div>
                    <div className="font-bold font-mono-tabular">
                      {formatVND(settlement.totalBonusPoolAmount)}
                    </div>
                  </div>
                </div>

                <table className="w-full border-collapse border border-slate-800 text-[11.5px] mb-3">
                  <thead>
                    <tr className="bg-slate-100 font-bold text-center">
                      <th className="border border-slate-800 px-2 py-2 w-10">STT</th>
                      <th className="border border-slate-800 px-2 py-2 text-left">Họ và tên</th>
                      <th className="border border-slate-800 px-2 py-2 text-left">Vai trò</th>
                      <th className="border border-slate-800 px-2 py-2 text-right">Tỷ lệ (%)</th>
                      <th className="border border-slate-800 px-2 py-2 text-right">Thưởng gốc</th>
                      <th className="border border-slate-800 px-2 py-2 text-right">Phạt</th>
                      <th className="border border-slate-800 px-2 py-2 text-right">Thuế TNCN</th>
                      <th className="border border-slate-800 px-2 py-2 text-right">Thực nhận (VNĐ)</th>
                      <th className="border border-slate-800 px-2 py-2 text-left">STK &amp; Ngân hàng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlement.rows.map((r, i) => (
                      <tr key={r.slotKey}>
                        <td className="border border-slate-800 px-2 py-1.5 text-center font-mono-tabular">
                          {i + 1}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 font-semibold">
                          {r.userName}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5">{r.roleLabel}</td>
                        <td className="border border-slate-800 px-2 py-1.5 text-right font-mono-tabular">
                          {r.sharePercent}%
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-right font-mono-tabular">
                          {new Intl.NumberFormat('vi-VN').format(r.grossBonus)}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-right font-mono-tabular">
                          {r.penaltyTotal > 0
                            ? `-${new Intl.NumberFormat('vi-VN').format(r.penaltyTotal)}`
                            : '0'}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-right font-mono-tabular">
                          {r.tncnAmount > 0 ? (
                            <>
                              <div>-{new Intl.NumberFormat('vi-VN').format(r.tncnAmount)}</div>
                              <div className="text-[9.5px] text-slate-600">
                                ({r.tncnPercent ?? 0}%)
                              </div>
                            </>
                          ) : (
                            <span>0 ({r.tncnPercent ?? 0}%)</span>
                          )}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-right font-mono-tabular font-bold">
                          {new Intl.NumberFormat('vi-VN').format(r.netBonus)}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-[11px]">
                          {r.bankAccountNumber
                            ? `${r.bankAccountNumber}${r.bankName ? ` — ${r.bankName}` : ''}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-200 font-bold">
                      <td className="border border-slate-800 px-2 py-2 text-center" colSpan={3}>
                        TỔNG CỘNG THỰC CHI
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-right font-mono-tabular">
                        {totalSharePct}%
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-right font-mono-tabular">
                        {new Intl.NumberFormat('vi-VN').format(totalGross)}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-right font-mono-tabular">
                        {totalPenalty > 0
                          ? `-${new Intl.NumberFormat('vi-VN').format(totalPenalty)}`
                          : '0'}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-right font-mono-tabular">
                        {totalTncn > 0
                          ? `-${new Intl.NumberFormat('vi-VN').format(totalTncn)}`
                          : '0'}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-right font-mono-tabular">
                        {new Intl.NumberFormat('vi-VN').format(settlement.totalNetPayable)}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    </tr>
                  </tbody>
                </table>

                <p className="text-[12.5px] mb-6">
                  <strong>Bằng chữ:</strong>{' '}
                  <em className="font-bold">
                    {numberToVietnameseWords(settlement.totalNetPayable)}./.
                  </em>
                </p>

                <div className="grid grid-cols-4 gap-4 text-center text-[11.5px] pt-2 print-avoid-break">
                  <div>
                    <p className="font-bold uppercase">NGƯỜI LẬP BẢNG</p>
                    <p className="italic text-slate-600">(Ký, ghi rõ họ tên)</p>
                    <div className="h-16" />
                    <p className="font-semibold">{settlement.generatedByName}</p>
                  </div>
                  <div>
                    <p className="font-bold uppercase">KẾ TOÁN TRƯỞNG</p>
                    <p className="italic text-slate-600">(Ký, ghi rõ họ tên)</p>
                    <div className="h-16" />
                    <p className="font-semibold">{settlement.paidByName || ''}</p>
                  </div>
                  <div>
                    <p className="font-bold uppercase">KIỂM SOÁT / HÀNH CHÍNH</p>
                    <p className="italic text-slate-600">(Ký, ghi rõ họ tên)</p>
                    <div className="h-16" />
                  </div>
                  <div>
                    <p className="font-bold uppercase">GIÁM ĐỐC PHÊ DUYỆT</p>
                    <p className="italic text-slate-600">(Ký, đóng dấu)</p>
                    <div className="h-16" />
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
