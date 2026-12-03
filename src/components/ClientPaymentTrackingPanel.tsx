import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ClientPaymentStageKey,
  ClientPaymentTerms,
  Project,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateClientPaymentSchedule,
  canConfirmClientPayment,
  canEditClientPaymentTerms,
  canRevokeClientPayment,
  ConfirmClientPaymentStagePayload,
  formatIsoDateVn,
  getClientPaymentStageLabel,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { ConfirmWarrantyRecoveryPayload } from '../utils/warranty';
import { formatDateVN, formatVND } from '../utils/formatters';
import { ContractPaymentTermsFields } from './ContractPaymentTermsFields';

interface ClientPaymentTrackingPanelProps {
  project: Project;
  currentUser: UserAccount;
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmClientPaymentStage?: (
    projectId: string,
    payload: ConfirmClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRevokeClientPaymentStage?: (
    projectId: string,
    payload: RevokeClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

export const ClientPaymentTrackingPanel: React.FC<ClientPaymentTrackingPanelProps> = ({
  project,
  currentUser,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onConfirmWarrantyRecovery,
  collapsible = true,
  defaultCollapsed = false,
}) => {
  const schedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const canConfirm = canConfirmClientPayment(currentUser);
  const canRevoke = canRevokeClientPayment(currentUser);
  const canEditTerms = canEditClientPaymentTerms(currentUser, project);
  const isAccountant = currentUser.role === 'ACCOUNTANT';

  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showRevocationHistory, setShowRevocationHistory] = useState(false);

  // Confirm Payment Modal (Anti-Misclick)
  const [confirmStage, setConfirmStage] = useState<ClientPaymentStageKey | null>(null);
  const [confirmAmount, setConfirmAmount] = useState<string>('');
  const [confirmDate, setConfirmDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [confirmVoucher, setConfirmVoucher] = useState<string>('');
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // Revoke Confirmation Modal
  const [revokeStage, setRevokeStage] = useState<ClientPaymentStageKey | null>(null);
  const [revokeReason, setRevokeReason] = useState<string>('');
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Warranty Cash Retention Recovery Modal (Row 4)
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryAmount, setRecoveryAmount] = useState<string>('');
  const [recoveryDate, setRecoveryDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [recoveryNote, setRecoveryNote] = useState<string>('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  // Inline Payment Terms Edit Modal (for active projects)
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [draftTerms, setDraftTerms] = useState<ClientPaymentTerms>(schedule.terms);
  const [draftWarrantyMonths, setDraftWarrantyMonths] = useState<number>(
    schedule.warrantyDurationMonths
  );
  const [draftWarrantyRetentionPct, setDraftWarrantyRetentionPct] = useState<number>(
    schedule.warrantyRetentionPercent
  );
  const [termsError, setTermsError] = useState<string | null>(null);

  const openConfirmModal = (stage: ClientPaymentStageKey, expectedAmount: number) => {
    setConfirmStage(stage);
    setConfirmAmount(String(expectedAmount));
    setConfirmDate(new Date().toISOString().slice(0, 10));
    setConfirmVoucher('');
    setConfirmError(null);
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmStage || !onConfirmClientPaymentStage) return;
    const parsedAmount = Math.round(Number(confirmAmount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setConfirmError('Vui lòng nhập số tiền thực nhận hợp lệ (> 0 VNĐ).');
      return;
    }
    if (!confirmDate) {
      setConfirmError('Vui lòng chọn ngày tiền về tài khoản.');
      return;
    }

    const res = await onConfirmClientPaymentStage(project.id, {
      stage: confirmStage,
      actualAmount: parsedAmount,
      receivedDate: confirmDate,
      voucherNumber: confirmVoucher.trim() || undefined,
    });

    if (res && !res.ok) {
      setConfirmError(res.error || 'Không thể xác nhận giao dịch.');
      return;
    }

    setFeedback({
      type: 'ok',
      text: `Đã ghi nhận ${getClientPaymentStageLabel(confirmStage)} thực nhận ${formatVND(parsedAmount)} vào dòng tiền dự án.`,
    });
    setConfirmStage(null);
  };

  const openRevokeModal = (stage: ClientPaymentStageKey) => {
    setRevokeStage(stage);
    setRevokeReason('');
    setRevokeError(null);
  };

  const handleRevokeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeStage || !onRevokeClientPaymentStage) return;
    if (!revokeReason.trim()) {
      setRevokeError('Vui lòng nhập lý do thu hồi xác nhận thanh toán.');
      return;
    }

    const res = await onRevokeClientPaymentStage(project.id, {
      stage: revokeStage,
      reason: revokeReason.trim(),
    });

    if (res && !res.ok) {
      setRevokeError(res.error || 'Không thể thu hồi giao dịch.');
      return;
    }

    setFeedback({
      type: 'ok',
      text: `Đã thu hồi xác nhận ${getClientPaymentStageLabel(revokeStage)} về trạng thái Chưa nhận và lưu lịch sử kiểm toán.`,
    });
    setRevokeStage(null);
  };

  const openRecoveryModal = () => {
    setRecoveryAmount(String(schedule.warrantyRow.expectedRetentionAmount));
    setRecoveryDate(new Date().toISOString().slice(0, 10));
    setRecoveryNote('');
    setRecoveryError(null);
    setShowRecoveryModal(true);
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onConfirmWarrantyRecovery) return;
    const parsedAmount = Math.max(0, Math.round(Number(recoveryAmount) || 0));
    const res = await onConfirmWarrantyRecovery(project.id, {
      recoveredAmount: parsedAmount,
      recoveredDate: recoveryDate,
      note: recoveryNote.trim() || 'Kế toán xác nhận thu hồi tiền giữ lại bảo hành từ Chủ đầu tư.',
    });
    if (res && !res.ok) {
      setRecoveryError(res.error || 'Không thể xác nhận thu hồi tiền bảo hành.');
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Đã xác nhận thu hồi tiền bảo hành ${formatVND(parsedAmount)} từ Chủ đầu tư.`,
    });
    setShowRecoveryModal(false);
  };

  const openTermsModal = () => {
    setDraftTerms({ ...schedule.terms });
    setDraftWarrantyMonths(schedule.warrantyDurationMonths);
    setDraftWarrantyRetentionPct(schedule.warrantyRetentionPercent);
    setTermsError(null);
    setShowTermsModal(true);
  };

  const handleTermsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateClientPaymentTerms) return;
    const check = validateClientPaymentTerms(draftTerms, draftWarrantyRetentionPct);
    if (!check.isValid) {
      setTermsError(check.error || 'Tỷ lệ thanh toán không hợp lệ.');
      return;
    }
    const res = await onUpdateClientPaymentTerms(project.id, {
      terms: draftTerms,
      warrantyDurationMonths: draftWarrantyMonths,
      warrantyRetentionPercent: draftWarrantyRetentionPct,
    });
    if (res && !res.ok) {
      setTermsError(res.error || 'Không thể lưu điều khoản thanh toán.');
      return;
    }
    setFeedback({
      type: 'ok',
      text: 'Đã cập nhật điều khoản Tạm ứng, Thanh toán Hợp đồng & Bảo hành thành công.',
    });
    setShowTermsModal(false);
  };

  const confirmingRow = confirmStage
    ? schedule.stages.find((s) => s.stage === confirmStage) ?? null
    : null;
  const revokingRow = revokeStage
    ? schedule.stages.find((s) => s.stage === revokeStage) ?? null
    : null;

  const getStageReceivedStatusText = (stage: ClientPaymentStageKey) =>
    stage === 'ADVANCE_1' ? 'Đã nhận tạm ứng' : 'Đã nhận thanh toán';

  const getStageActionButtonLabel = (stage: ClientPaymentStageKey) =>
    stage === 'ADVANCE_1' ? 'Đã nhận tạm ứng' : 'Đã nhận thanh toán';

  const receivedPercent =
    schedule.effectiveContractValue > 0
      ? Math.min(
          100,
          Math.round(
            (schedule.totalReceivedFromClient / schedule.effectiveContractValue) * 100
          )
        )
      : 0;

  return (
    <section
      id="alert-target-client-payments"
      data-testid="client-payment-tracking-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              Dòng tiền Thanh toán &amp; Tạm ứng từ Chủ đầu tư (CĐT)
            </h3>
            <span className="text-xs font-mono-tabular font-semibold text-emerald-700">
              Đã thu {formatVND(schedule.totalReceivedFromClient)} ({receivedPercent}%)
            </span>
            <span className="text-xs text-slate-400">·</span>
            <span className="text-xs font-mono-tabular text-slate-600">
              Còn lại {formatVND(schedule.totalRemainingFromClient)}
            </span>
            <span className="text-xs text-slate-400">·</span>
            <span className="text-xs text-slate-500">
              {schedule.isBankGuarantee
                ? `Bảo lãnh BH ${schedule.warrantyRetentionPercent}%`
                : `Giữ BH ${schedule.warrantyRow.percent}% (${schedule.warrantyDurationMonths}T)`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isCollapsed && schedule.revocationHistory.length > 0 && (
            <button
              type="button"
              data-testid="toggle-client-payment-revocation-history"
              onClick={() => setShowRevocationHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span>Lịch sử thu hồi ({schedule.revocationHistory.length})</span>
            </button>
          )}

          {!isCollapsed && canEditTerms && onUpdateClientPaymentTerms && (
            <button
              type="button"
              data-testid="open-edit-client-payment-terms-btn"
              onClick={openTermsModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-600" />
              <span>Điều chỉnh điều khoản</span>
            </button>
          )}

          {collapsible && (
            <button
              type="button"
              data-testid="toggle-client-payment-collapse-btn"
              onClick={() => setIsCollapsed((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              {isCollapsed ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Mở rộng</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Thu gọn</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!isCollapsed && (
      <>
      {/* Feedback Notice */}
      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span className="font-medium">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bank Guarantee Expiry Alert Banner */}
      {schedule.isBankGuarantee && schedule.warrantyRow.shouldShowGuaranteeExpiryAlert && (
        <div
          data-testid="bank-guarantee-expiry-alert-banner"
          className={`rounded-xl border p-3.5 flex flex-wrap items-start justify-between gap-3 ${
            schedule.warrantyRow.guaranteeStatus === 'EXPIRED'
              ? 'border-rose-300 bg-rose-50 text-rose-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                schedule.warrantyRow.guaranteeStatus === 'EXPIRED'
                  ? 'text-rose-600'
                  : 'text-amber-600'
              }`}
            />
            <div>
              <p className="font-bold">
                {schedule.warrantyRow.guaranteeStatus === 'EXPIRED'
                  ? 'Cảnh báo Hết hạn Bảo lãnh bảo hành — Cần giải tỏa chứng thư ngân hàng'
                  : 'Cảnh báo Sắp hết hạn Bảo lãnh bảo hành'}
              </p>
              <p className="mt-0.5 leading-relaxed">{schedule.warrantyRow.guaranteeAlertMessage}</p>
            </div>
          </div>
        </div>
      )}

      {/* Desktop 4-Row Table */}
      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <th className="py-2.5 px-3 font-semibold">Đợt thanh toán</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Tỷ lệ</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                Giá trị dự kiến (VNĐ)
              </th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                Thực nhận (VNĐ)
              </th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Ngày nhận / Chứng từ</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {schedule.stages.map((row) => (
              <tr key={row.stage} data-testid={`client-payment-row-${row.stage}`} className="hover:bg-slate-50/70">
                <td className="py-3 px-3">
                  <p className="font-semibold text-slate-900">{row.label}</p>
                  {row.note && (
                    <p className="text-[11px] text-amber-700 font-medium mt-0.5">{row.note}</p>
                  )}
                </td>
                <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-700 whitespace-nowrap">
                  {row.percent}%
                </td>
                <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                  {formatVND(row.expectedAmount)}
                </td>
                <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                  {row.received ? (
                    <span className="font-bold text-emerald-700">
                      {formatVND(row.actualAmount)}
                    </span>
                  ) : (
                    <span className="text-slate-400">0 ₫</span>
                  )}
                </td>
                <td className="py-3 px-3 text-slate-700">
                  {row.received ? (
                    <div>
                      <p className="font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                        {row.receivedDate ? formatDateVN(row.receivedDate) : '—'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {row.voucherNumber ? `CT: ${row.voucherNumber}` : 'Không ghi số CT'}
                        {row.confirmedByName ? ` · ${row.confirmedByName}` : ''}
                      </p>
                    </div>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="py-3 px-3 whitespace-nowrap">
                  {row.received ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{getStageReceivedStatusText(row.stage)}</span>
                    </span>
                  ) : (
                    <span className="font-medium text-slate-500">Chưa nhận</span>
                  )}
                </td>
                <td className="py-3 px-3 text-right whitespace-nowrap">
                  {!row.received ? (
                    canConfirm && onConfirmClientPaymentStage ? (
                      <button
                        type="button"
                        data-testid={`confirm-payment-btn-${row.stage}`}
                        onClick={() => openConfirmModal(row.stage, row.expectedAmount)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {getStageActionButtonLabel(row.stage)}
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400">Chờ Kế toán xác nhận</span>
                    )
                  ) : canRevoke && onRevokeClientPaymentStage ? (
                    <button
                      type="button"
                      data-testid={`revoke-payment-btn-${row.stage}`}
                      onClick={() => openRevokeModal(row.stage)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Thu hồi</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-emerald-700 font-medium">Đã ghi nhận</span>
                  )}
                </td>
              </tr>
            ))}

            {/* Row 4: Warranty Retention OR Bank Guarantee Tracking */}
            <tr data-testid="client-payment-row-WARRANTY" className="bg-slate-50/40">
              <td className="py-3 px-3">
                <div className="flex items-center gap-1.5">
                  {schedule.isBankGuarantee ? (
                    <Building2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-700 shrink-0" />
                  )}
                  <p className="font-semibold text-slate-900">
                    {schedule.isBankGuarantee
                      ? 'Theo dõi Bảo lãnh bảo hành (Ngân hàng)'
                      : `Giá trị giữ lại Bảo hành (${schedule.warrantyRow.percent}%)`}
                  </p>
                </div>
                {schedule.isBankGuarantee ? (
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Chứng thư bảo lãnh {schedule.warrantyRetentionPercent}% (
                    {formatVND(
                      Math.round(
                        (schedule.effectiveContractValue * schedule.warrantyRetentionPercent) / 100
                      )
                    )}
                    ) · Không giữ tiền mặt
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {schedule.warrantyRow.expectedRecoveryDate
                      ? `Dự kiến thu hồi sau hạn BH: ${formatIsoDateVn(schedule.warrantyRow.expectedRecoveryDate)}`
                      : `Thời hạn bảo hành ${schedule.warrantyDurationMonths} tháng tính từ ngày nghiệm thu bàn giao`}
                  </p>
                )}
              </td>

              <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-700 whitespace-nowrap">
                {schedule.isBankGuarantee ? '0%' : `${schedule.warrantyRow.percent}%`}
              </td>

              <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                {formatVND(schedule.warrantyRow.expectedRetentionAmount)}
              </td>

              <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                {schedule.isBankGuarantee ? (
                  <span className="text-slate-500">Đã gộp Quyết toán</span>
                ) : schedule.warrantyRow.recovered ? (
                  <span className="font-bold text-emerald-700">
                    {formatVND(schedule.warrantyRow.recoveredAmount)}
                  </span>
                ) : (
                  <span className="text-slate-400">0 ₫</span>
                )}
              </td>

              <td className="py-3 px-3 text-slate-700">
                {schedule.isBankGuarantee ? (
                  <div>
                    <p className="font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                      {schedule.warrantyRow.guaranteeStartDate
                        ? `${formatIsoDateVn(schedule.warrantyRow.guaranteeStartDate)} → ${formatIsoDateVn(
                            schedule.warrantyRow.guaranteeEndDate
                          )}`
                        : 'Chưa thiết lập ngày hiệu lực'}
                    </p>
                    {schedule.warrantyRow.guaranteeDaysRemaining !== null && (
                      <p
                        className={`text-[11px] font-medium ${
                          schedule.warrantyRow.guaranteeDaysRemaining <= 0
                            ? 'text-rose-700'
                            : schedule.warrantyRow.guaranteeDaysRemaining <= 15
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {schedule.warrantyRow.guaranteeDaysRemaining <= 0
                          ? `Đã hết hạn ${Math.abs(schedule.warrantyRow.guaranteeDaysRemaining)} ngày`
                          : `Còn ${schedule.warrantyRow.guaranteeDaysRemaining} ngày hiệu lực`}
                      </p>
                    )}
                  </div>
                ) : schedule.warrantyRow.recovered ? (
                  <div>
                    <p className="font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                      {schedule.warrantyRow.recoveredDate
                        ? formatDateVN(schedule.warrantyRow.recoveredDate)
                        : '—'}
                    </p>
                    {schedule.warrantyRow.confirmedByName && (
                      <p className="text-[11px] text-slate-500">
                        {schedule.warrantyRow.confirmedByName}
                      </p>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500">
                    {schedule.warrantyRow.expectedRecoveryDate
                      ? `Hạn: ${formatIsoDateVn(schedule.warrantyRow.expectedRecoveryDate)}`
                      : 'Chờ bàn giao'}
                  </span>
                )}
              </td>

              <td className="py-3 px-3 whitespace-nowrap">
                {schedule.isBankGuarantee ? (
                  schedule.warrantyRow.guaranteeStatus === 'EXPIRED' ? (
                    <span className="font-semibold text-rose-700">Hết hạn — Cần giải tỏa</span>
                  ) : schedule.warrantyRow.guaranteeStatus === 'EXPIRING_SOON' ? (
                    <span className="font-semibold text-amber-700">Sắp hết hạn bảo lãnh</span>
                  ) : schedule.warrantyRow.guaranteeStatus === 'ACTIVE' ? (
                    <span className="font-semibold text-emerald-700">Đang hiệu lực</span>
                  ) : (
                    <span className="font-medium text-slate-500">Chưa có ngày hiệu lực</span>
                  )
                ) : schedule.warrantyRow.recovered ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Đã thu hồi tiền bảo hành</span>
                  </span>
                ) : (
                  <span className="font-medium text-amber-700">Đang giữ lại bảo hành</span>
                )}
              </td>

              <td className="py-3 px-3 text-right whitespace-nowrap">
                {schedule.isBankGuarantee ? (
                  <span className="text-[11px] text-slate-500">Theo dõi ngân hàng</span>
                ) : schedule.warrantyRow.recovered ? (
                  <span className="text-[11px] font-medium text-emerald-700">Đã thu hồi xong</span>
                ) : isAccountant && onConfirmWarrantyRecovery ? (
                  <button
                    type="button"
                    data-testid="confirm-warranty-recovery-inline-btn"
                    onClick={openRecoveryModal}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Đã thu hồi tiền bảo hành
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400">Chờ Kế toán thu hồi</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Mobile Stacked Cards */}
      <div className="md:hidden space-y-2.5">
        {schedule.stages.map((row) => (
          <div
            key={row.stage}
            className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs bg-white"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">
                  {row.label} ({row.percent}%)
                </p>
                {row.note && <p className="text-[11px] text-amber-700">{row.note}</p>}
              </div>
              <span
                className={`font-semibold whitespace-nowrap ${
                  row.received ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {row.received ? getStageReceivedStatusText(row.stage) : 'Chưa nhận'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
              <div>
                <span className="text-[11px] text-slate-500">Dự kiến</span>
                <p className="font-mono-tabular font-semibold text-slate-900">
                  {formatVND(row.expectedAmount)}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500">Thực nhận</span>
                <p
                  className={`font-mono-tabular font-bold ${
                    row.received ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                >
                  {formatVND(row.actualAmount)}
                </p>
              </div>
            </div>
            {row.received && (
              <p className="text-[11px] text-slate-500">
                Ngày nhận: {row.receivedDate ? formatDateVN(row.receivedDate) : '—'}
                {row.voucherNumber ? ` · CT: ${row.voucherNumber}` : ''}
              </p>
            )}
            <div className="flex justify-end pt-1">
              {!row.received && canConfirm && onConfirmClientPaymentStage && (
                <button
                  type="button"
                  onClick={() => openConfirmModal(row.stage, row.expectedAmount)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  {getStageActionButtonLabel(row.stage)}
                </button>
              )}
              {row.received && canRevoke && onRevokeClientPaymentStage && (
                <button
                  type="button"
                  onClick={() => openRevokeModal(row.stage)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Thu hồi</span>
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Mobile Row 4 */}
        <div className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs bg-slate-50/70">
          <div className="flex items-start justify-between gap-2">
            <p className="font-bold text-slate-900">
              {schedule.isBankGuarantee
                ? 'Theo dõi Bảo lãnh bảo hành'
                : `Giữ lại Bảo hành (${schedule.warrantyRow.percent}%)`}
            </p>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {formatVND(schedule.warrantyRow.expectedRetentionAmount)}
            </span>
          </div>
          {schedule.isBankGuarantee ? (
            <p className="text-[11px] text-slate-600">
              Hiệu lực:{' '}
              {schedule.warrantyRow.guaranteeStartDate
                ? `${formatIsoDateVn(schedule.warrantyRow.guaranteeStartDate)} → ${formatIsoDateVn(
                    schedule.warrantyRow.guaranteeEndDate
                  )}`
                : 'Chưa thiết lập'}
            </p>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-600">
                {schedule.warrantyRow.recovered
                  ? `Đã thu hồi: ${formatVND(schedule.warrantyRow.recoveredAmount)}`
                  : 'Đang giữ lại bảo hành'}
              </span>
              {!schedule.warrantyRow.recovered && isAccountant && onConfirmWarrantyRecovery && (
                <button
                  type="button"
                  onClick={openRecoveryModal}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Đã thu hồi tiền bảo hành
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Summary Footer Row — 4 Crisp Cashflow KPI Cells */}
      <div
        data-testid="client-payment-cashflow-summary"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1"
      >
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">Tổng giá trị HĐ hiệu lực</p>
          <p
            data-testid="summary-effective-contract"
            className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
          >
            {formatVND(schedule.effectiveContractValue)}
          </p>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-emerald-800">CĐT đã thanh toán thực tế</p>
          <p
            data-testid="summary-client-received"
            className="text-sm font-bold font-mono-tabular text-emerald-800 mt-0.5"
          >
            {formatVND(schedule.totalReceivedFromClient)}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">CĐT còn phải thanh toán</p>
          <p
            data-testid="summary-client-remaining"
            className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
          >
            {formatVND(schedule.totalRemainingFromClient)}
          </p>
        </div>

        <div
          className={`rounded-lg border px-3.5 py-2.5 ${
            schedule.netCashflowGap >= 0
              ? 'border-slate-200 bg-white'
              : 'border-rose-200 bg-rose-50/60'
          }`}
        >
          <p className="text-[11px] font-medium text-slate-600">Chênh lệch Thu – Chi thực tế</p>
          <p
            data-testid="summary-net-cashflow-gap"
            className={`text-sm font-bold font-mono-tabular mt-0.5 ${
              schedule.netCashflowGap >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {schedule.netCashflowGap > 0 ? '+' : ''}
            {formatVND(schedule.netCashflowGap)}
          </p>
          <p className="text-[11px] text-slate-500 font-mono-tabular">
            Thực chi dự án: {formatVND(schedule.actualCashOutflow)}
          </p>
        </div>
      </div>

      {/* Revocation Audit History Collapsible Drawer */}
      {showRevocationHistory && schedule.revocationHistory.length > 0 && (
        <div
          data-testid="client-payment-revocation-history-list"
          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
        >
          <p className="text-xs font-bold text-slate-800">
            Lịch sử Thu hồi xác nhận thanh toán CĐT ({schedule.revocationHistory.length})
          </p>
          <div className="divide-y divide-slate-200 text-xs">
            {schedule.revocationHistory.map((item) => (
              <div key={item.id} className="py-2 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">
                    {item.stageLabel} · Trước thu hồi:{' '}
                    <span className="font-mono-tabular">{formatVND(item.previousAmount)}</span>
                    {item.previousReceivedDate
                      ? ` (Ngày ${formatDateVN(item.previousReceivedDate)})`
                      : ''}
                    {item.previousVoucherNumber ? ` · CT: ${item.previousVoucherNumber}` : ''}
                  </p>
                  <p className="text-rose-700 mt-0.5">Lý do: {item.reason}</p>
                </div>
                <div className="text-[11px] text-slate-500 text-right">
                  <p className="font-medium text-slate-700">{item.revokedByName}</p>
                  <p className="font-mono-tabular">{item.revokedAt.slice(0, 16).replace('T', ' ')}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      </>
      )}

      {/* MODAL 1: Anti-Misclick Confirmation Modal */}
      {confirmStage && confirmingRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-client-payment-title"
            data-testid="confirm-client-payment-modal"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h4 id="confirm-client-payment-title" className="text-sm font-bold">
                  Xác thực Giao dịch Tiền về từ Chủ đầu tư
                </h4>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {confirmingRow.label} ({confirmingRow.percent}%) · Dự kiến:{' '}
                  {formatVND(confirmingRow.expectedAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmStage(null)}
                className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Đóng hộp thoại xác thực giao dịch"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSubmit} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5 text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  Vui lòng kiểm tra kỹ sao kê ngân hàng trước khi xác nhận. Số liệu này sẽ ghi nhận trực tiếp vào dòng tiền thực thu của dự án.
                </p>
              </div>

              <div>
                <label
                  htmlFor="cp-confirm-amount"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Số tiền thực nhận (VNĐ) *
                </label>
                <input
                  id="cp-confirm-amount"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={confirmAmount}
                  onChange={(e) => setConfirmAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <p className="text-[11px] font-mono-tabular text-emerald-700 mt-1">
                  Hiển thị: {formatVND(Math.max(0, Math.round(Number(confirmAmount) || 0)))}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="cp-confirm-date"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Ngày tiền về tài khoản *
                  </label>
                  <input
                    id="cp-confirm-date"
                    type="date"
                    required
                    value={confirmDate}
                    onChange={(e) => setConfirmDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cp-confirm-voucher"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Số chứng từ / Ủy nhiệm chi
                  </label>
                  <input
                    id="cp-confirm-voucher"
                    type="text"
                    value={confirmVoucher}
                    onChange={(e) => setConfirmVoucher(e.target.value)}
                    placeholder="VD: UNC-2026-0415"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              {confirmError && (
                <p className="text-rose-700 font-medium">{confirmError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setConfirmStage(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="confirm-client-payment-submit-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Xác nhận ghi nhận tiền về</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Revoke Confirmation Modal (ACCOUNTANT & SUPER_ADMIN only) */}
      {revokeStage && revokingRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="revoke-client-payment-title"
            data-testid="revoke-client-payment-modal"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-rose-900 text-white flex items-center justify-between">
              <div>
                <h4 id="revoke-client-payment-title" className="text-sm font-bold">
                  Thu hồi xác nhận Thanh toán CĐT
                </h4>
                <p className="text-[11px] text-rose-100 mt-0.5">
                  {revokingRow.label} · Đã ghi nhận: {formatVND(revokingRow.actualAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevokeStage(null)}
                className="p-1 rounded-lg text-rose-200 hover:bg-rose-800 hover:text-white cursor-pointer"
                aria-label="Đóng hộp thoại thu hồi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRevokeSubmit} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Thao tác này sẽ hoàn tác trạng thái đợt thanh toán về{' '}
                <strong className="text-slate-900">Chưa nhận</strong>, cập nhật lại dòng tiền thực thu của dự án và lưu vết vào lịch sử kiểm toán.
              </p>

              <div>
                <label
                  htmlFor="cp-revoke-reason"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Lý do thu hồi *
                </label>
                <textarea
                  id="cp-revoke-reason"
                  rows={3}
                  required
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="VD: Nhập nhầm dự án trên sao kê ngân hàng / sai số tiền cần xác nhận lại..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-700"
                />
              </div>

              {revokeError && <p className="text-rose-700 font-medium">{revokeError}</p>}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setRevokeStage(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="revoke-client-payment-submit-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Xác nhận thu hồi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Inline Edit Payment Terms on Active Project */}
      {showTermsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-client-payment-terms-title"
            data-testid="edit-client-payment-terms-modal"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div>
                <h4 id="edit-client-payment-terms-title" className="text-sm font-bold">
                  Điều chỉnh Điều khoản Thanh toán &amp; Bảo hành Hợp đồng
                </h4>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {project.code} — {project.name} · HĐ hiệu lực: {formatVND(schedule.effectiveContractValue)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Đóng hộp thoại điều chỉnh điều khoản"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleTermsSubmit} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                <ContractPaymentTermsFields
                  idPrefix="inline-terms"
                  contractValue={schedule.effectiveContractValue}
                  terms={draftTerms}
                  warrantyDurationMonths={draftWarrantyMonths}
                  warrantyRetentionPercent={draftWarrantyRetentionPct}
                  referenceHandoverDate={project.completedDate || project.endDate}
                  onChangeTerms={setDraftTerms}
                  onChangeWarrantyDurationMonths={setDraftWarrantyMonths}
                  onChangeWarrantyRetentionPercent={setDraftWarrantyRetentionPct}
                />
                {termsError && (
                  <p className="text-xs text-rose-700 font-medium">{termsError}</p>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0 text-xs">
                <button
                  type="button"
                  onClick={() => setShowTermsModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="save-inline-payment-terms-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 text-amber-400" />
                  <span>Lưu điều khoản thanh toán</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Accountant Confirm Cash Warranty Retention Recovery (Row 4) */}
      {showRecoveryModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="inline-warranty-recovery-title"
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-emerald-900 text-white flex items-center justify-between">
              <div>
                <h4 id="inline-warranty-recovery-title" className="text-sm font-bold">
                  Xác nhận Thu hồi Tiền Bảo hành từ CĐT
                </h4>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  Quỹ giữ lại: {formatVND(schedule.warrantyRow.expectedRetentionAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRecoveryModal(false)}
                className="p-1 rounded-lg text-emerald-200 hover:bg-emerald-800 hover:text-white cursor-pointer"
                aria-label="Đóng hộp thoại thu hồi bảo hành"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRecoverySubmit} className="p-5 space-y-4 text-xs">
              <div>
                <label
                  htmlFor="cp-recovery-amount"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Số tiền bảo hành thực nhận (VNĐ) *
                </label>
                <input
                  id="cp-recovery-amount"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={recoveryAmount}
                  onChange={(e) => setRecoveryAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-bold focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <div>
                <label
                  htmlFor="cp-recovery-date"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Ngày nhận tiền bảo hành *
                </label>
                <input
                  id="cp-recovery-date"
                  type="date"
                  required
                  value={recoveryDate}
                  onChange={(e) => setRecoveryDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <div>
                <label
                  htmlFor="cp-recovery-note"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Ghi chú / Số chứng từ
                </label>
                <input
                  id="cp-recovery-note"
                  type="text"
                  value={recoveryNote}
                  onChange={(e) => setRecoveryNote(e.target.value)}
                  placeholder="VD: Biên bản thanh lý bảo hành & UNC..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              {recoveryError && <p className="text-rose-700 font-medium">{recoveryError}</p>}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowRecoveryModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                >
                  Xác nhận đã thu hồi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
