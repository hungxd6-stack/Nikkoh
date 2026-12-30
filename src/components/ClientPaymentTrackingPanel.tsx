import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ClientPaymentStageKey,
  ClientPaymentTerms,
  ClientSettlementAddendum,
  ClientSettlementDeduction,
  Project,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateClientPaymentSchedule,
  canConfirmClientPayment,
  canEditClientPaymentTerms,
  canEditClientSettlementValues,
  canRevokeClientPayment,
  ConfirmClientPaymentStagePayload,
  evaluateClientSettlementHandoverReminder,
  formatIsoDateVn,
  getClientPaymentStageLabel,
  isClientSettlementLocked,
  resolveClientPaymentExpectedDates,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { parseSettlementReport } from '../services/contractAiService';
import { ConfirmWarrantyRecoveryPayload } from '../utils/warranty';
import { formatDateVN, formatVND } from '../utils/formatters';
import { ContractPaymentTermsFields } from './ContractPaymentTermsFields';
import { CurrencyInput } from './CurrencyInput';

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
  const handoverReminder = useMemo(
    () => evaluateClientSettlementHandoverReminder(project),
    [project]
  );
  const canConfirm = canConfirmClientPayment(currentUser);
  const canRevoke = canRevokeClientPayment(currentUser);
  const isSettlementLocked = isClientSettlementLocked(project);
  const canEditTerms = canEditClientPaymentTerms(currentUser, project);
  const canEditSettlement = canEditClientSettlementValues(currentUser, project);
  const isAccountant = currentUser.role === 'ACCOUNTANT';
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';

  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showRevocationHistory, setShowRevocationHistory] = useState(false);
  const [uploadingSettlementFile, setUploadingSettlementFile] = useState(false);
  const [settlementUploadProgress, setSettlementUploadProgress] = useState('');

  // Confirm / Edit Payment Modal (Anti-Misclick & Backup SUPER_ADMIN Confirmation Guard)
  const [confirmStage, setConfirmStage] = useState<ClientPaymentStageKey | null>(null);
  const [isEditingConfirmedStage, setIsEditingConfirmedStage] = useState<boolean>(false);
  const [confirmAmount, setConfirmAmount] = useState<number>(0);
  const [confirmDate, setConfirmDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [confirmVoucher, setConfirmVoucher] = useState<string>('');
  const [superAdminBackupChecked, setSuperAdminBackupChecked] = useState<boolean>(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isSavingConfirm, setIsSavingConfirm] = useState<boolean>(false);

  // Revoke Confirmation Modal
  const [revokeStage, setRevokeStage] = useState<ClientPaymentStageKey | null>(null);
  const [revokeReason, setRevokeReason] = useState<string>('');
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Warranty Cash Retention Recovery Modal (Row 4)
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryAmount, setRecoveryAmount] = useState<number>(0);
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
  const [draftDeductions, setDraftDeductions] = useState<ClientSettlementDeduction[]>([]);
  const [termsError, setTermsError] = useState<string | null>(null);

  // Inline Contract Addendum Composer (Tăng / Giảm — replaces legacy Khấu trừ/Bù trừ form)
  const [showAddendumForm, setShowAddendumForm] = useState(false);
  const [editingAddendumId, setEditingAddendumId] = useState<string | null>(null);
  const [addendumNumberDraft, setAddendumNumberDraft] = useState('');
  const [addendumDescDraft, setAddendumDescDraft] = useState('');
  const [addendumTypeDraft, setAddendumTypeDraft] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [addendumAmountText, setAddendumAmountText] = useState('');
  const [addendumError, setAddendumError] = useState<string | null>(null);
  const [isSavingAddendum, setIsSavingAddendum] = useState(false);

  const openConfirmModal = (stage: ClientPaymentStageKey, expectedAmount: number) => {
    setConfirmStage(stage);
    setIsEditingConfirmedStage(false);
    setConfirmAmount(Math.max(0, Math.round(expectedAmount)));
    setConfirmDate(new Date().toISOString().slice(0, 10));
    setConfirmVoucher('');
    setSuperAdminBackupChecked(false);
    setConfirmError(null);
  };

  const openEditConfirmedModal = (row: {
    stage: ClientPaymentStageKey;
    actualAmount: number;
    receivedDate?: string;
    voucherNumber?: string;
  }) => {
    setConfirmStage(row.stage);
    setIsEditingConfirmedStage(true);
    setConfirmAmount(Math.max(0, Math.round(row.actualAmount)));
    setConfirmDate(row.receivedDate?.slice(0, 10) || new Date().toISOString().slice(0, 10));
    setConfirmVoucher(row.voucherNumber || '');
    setSuperAdminBackupChecked(false);
    setConfirmError(null);
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmStage || !onConfirmClientPaymentStage || isSavingConfirm) return;
    if (isSuperAdmin && !superAdminBackupChecked) {
      setConfirmError(
        `Vui lòng tích ô xác nhận dự phòng mang tên Giám đốc ${currentUser.name} trước khi lưu để tránh bấm nhầm.`
      );
      return;
    }
    const parsedAmount = Math.round(Number(confirmAmount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setConfirmError('Vui lòng nhập số tiền thực nhận hợp lệ (> 0 VNĐ).');
      return;
    }
    if (!confirmDate) {
      setConfirmError('Vui lòng chọn ngày tiền về tài khoản.');
      return;
    }

    setIsSavingConfirm(true);
    setConfirmError(null);
    try {
      const res = await onConfirmClientPaymentStage(project.id, {
        stage: confirmStage,
        actualAmount: parsedAmount,
        receivedDate: confirmDate,
        voucherNumber: confirmVoucher.trim() || undefined,
      });

      if (res && !res.ok) {
        setConfirmError(res.error || 'Không thể lưu giao dịch lên Supabase.');
        return;
      }

      setFeedback({
        type: 'ok',
        text: isEditingConfirmedStage
          ? `Đã cập nhật ${getClientPaymentStageLabel(confirmStage)} thực nhận ${formatVND(parsedAmount)} (ngày ${formatDateVN(confirmDate)}) và lưu lên Supabase.`
          : `Đã ghi nhận ${getClientPaymentStageLabel(confirmStage)} thực nhận ${formatVND(parsedAmount)} vào dòng tiền dự án.`,
      });
      setConfirmStage(null);
      setIsEditingConfirmedStage(false);
    } finally {
      setIsSavingConfirm(false);
    }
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
    setRecoveryAmount(Math.max(0, Math.round(schedule.warrantyRow.expectedRetentionAmount)));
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
    setDraftTerms({
      ...schedule.terms,
      settlementAddenda: schedule.settlementAddenda.map((a) => ({ ...a })),
    });
    setDraftWarrantyMonths(schedule.warrantyDurationMonths);
    setDraftWarrantyRetentionPct(schedule.warrantyRetentionPercent);
    setDraftDeductions([]);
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
      settlementDeductions: [],
    });
    if (res && !res.ok) {
      setTermsError(res.error || 'Không thể lưu điều khoản thanh toán.');
      return;
    }
    setFeedback({
      type: 'ok',
      text: 'Đã cập nhật giá trị Quyết toán CĐT, Phụ lục Hợp đồng và điều khoản thanh toán thành công.',
    });
    setShowTermsModal(false);
  };

  const handleUploadSettlementReportFile = async (file?: File | null) => {
    if (!file || !canEditSettlement || !onUpdateClientPaymentTerms || uploadingSettlementFile) {
      return;
    }
    setUploadingSettlementFile(true);
    setSettlementUploadProgress('Đang đọc File Quyết toán BOQ...');
    setFeedback(null);
    try {
      const parsedRes = await parseSettlementReport(file, project, (p) =>
        setSettlementUploadProgress(p.message)
      );
      if (!parsedRes.ok || !parsedRes.data) {
        setFeedback({
          type: 'err',
          text:
            parsedRes.error ||
            'Không thể đọc tự động File Quyết toán. Bạn có thể bấm "Nhập tay" để điền trực tiếp.',
        });
        return;
      }

      const data = parsedRes.data;
      const nowIso = new Date().toISOString();
      const todayDate = nowIso.slice(0, 10);

      const nextAddenda: ClientSettlementAddendum[] = data.variations.map((v, idx) => ({
        id: `csa-ai-${Date.now()}-${idx}`,
        addendumNumber: v.code || `PS-${String(idx + 1).padStart(2, '0')}`,
        description: v.description,
        adjustmentType: v.adjustmentType,
        amount: v.adjustmentType === 'DECREASE' ? -Math.abs(v.amount) : Math.abs(v.amount),
        date: todayDate,
        createdById: currentUser.id,
        createdByName: currentUser.name,
        createdAt: nowIso,
      }));

      const contractBaseSettled =
        data.contractBaseSettled > 0 ? data.contractBaseSettled : schedule.originalContractValue;
      const discountAmount = Math.max(0, Math.round(data.discountAmount || 0));
      const variationsNet = nextAddenda.reduce((s, a) => s + a.amount, 0);
      const formulaTotal = Math.max(0, contractBaseSettled + variationsNet - discountAmount);
      const grandTotal =
        data.grandTotalSettlement > 0 ? data.grandTotalSettlement : formulaTotal;
      const needsManualOverride = Math.abs(grandTotal - formulaTotal) > 1;

      const nextTerms: ClientPaymentTerms = {
        ...schedule.terms,
        actualOriginalContractValue: contractBaseSettled,
        settlementAddenda: nextAddenda,
        settlementDiscountAmount: discountAmount > 0 ? discountAmount : undefined,
        actualSettlementValue: grandTotal,
        manualSettlementOverride: needsManualOverride || undefined,
      };

      const saveRes = await onUpdateClientPaymentTerms(project.id, {
        terms: nextTerms,
        warrantyDurationMonths: schedule.warrantyDurationMonths,
        warrantyRetentionPercent: schedule.warrantyRetentionPercent,
        settlementDeductions: [],
      });
      if (saveRes && !saveRes.ok) {
        setFeedback({
          type: 'err',
          text: saveRes.error || 'Không thể lưu số liệu Quyết toán lên hệ thống.',
        });
        return;
      }

      setFeedback({
        type: 'ok',
        text: `AI đã đọc "${file.name}": HĐ gốc NT ${formatVND(contractBaseSettled)}${
          nextAddenda.length > 0
            ? ` · Phát sinh (${nextAddenda.length} mục) ${
                variationsNet >= 0 ? '+' : ''
              }${formatVND(variationsNet)}`
            : ''
        }${
          discountAmount > 0 ? ` · Giảm giá -${formatVND(discountAmount)}` : ''
        } → Tổng Quyết toán chốt: ${formatVND(grandTotal)} (đã đồng bộ Đợt Quyết toán).`,
      });
    } finally {
      setUploadingSettlementFile(false);
      setSettlementUploadProgress('');
    }
  };

  const resetAddendumComposer = () => {
    setEditingAddendumId(null);
    setAddendumNumberDraft('');
    setAddendumDescDraft('');
    setAddendumTypeDraft('INCREASE');
    setAddendumAmountText('');
    setAddendumError(null);
    setShowAddendumForm(false);
  };

  const openNewAddendumForm = () => {
    setEditingAddendumId(null);
    setAddendumNumberDraft(`PLHĐ số ${String(schedule.settlementAddenda.length + 1).padStart(2, '0')}`);
    setAddendumDescDraft('');
    setAddendumTypeDraft('INCREASE');
    setAddendumAmountText('');
    setAddendumError(null);
    setShowAddendumForm(true);
  };

  const openEditAddendumForm = (item: ClientSettlementAddendum) => {
    setEditingAddendumId(item.id);
    setAddendumNumberDraft(item.addendumNumber || '');
    setAddendumDescDraft(item.description || item.note || '');
    setAddendumTypeDraft(item.amount < 0 || item.adjustmentType === 'DECREASE' ? 'DECREASE' : 'INCREASE');
    const abs = Math.abs(Math.round(item.amount || 0));
    setAddendumAmountText(abs > 0 ? new Intl.NumberFormat('vi-VN').format(abs) : '');
    setAddendumError(null);
    setShowAddendumForm(true);
  };

  const handleAddendumAmountInputChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('-')) {
      setAddendumTypeDraft('DECREASE');
    } else if (trimmed.startsWith('+')) {
      setAddendumTypeDraft('INCREASE');
    }
    const digitsOnly = trimmed.replace(/[^\d]/g, '');
    if (!digitsOnly) {
      setAddendumAmountText('');
      return;
    }
    const num = Number(digitsOnly);
    if (!Number.isFinite(num)) return;
    setAddendumAmountText(new Intl.NumberFormat('vi-VN').format(Math.round(num)));
  };

  const handleSaveInlineAddendum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateClientPaymentTerms || isSavingAddendum) return;

    const addendumNumber = addendumNumberDraft.trim();
    const description = addendumDescDraft.trim();
    const digitsOnly = addendumAmountText.replace(/[^\d]/g, '');
    const amountAbs = digitsOnly ? Math.round(Number(digitsOnly)) : 0;

    if (!addendumNumber && !description) {
      setAddendumError('Vui lòng nhập Số Phụ lục Hợp đồng hoặc Nội dung Phụ lục.');
      return;
    }
    if (!Number.isFinite(amountAbs) || amountAbs <= 0) {
      setAddendumError('Vui lòng nhập giá trị Phụ lục hợp lệ (> 0 VNĐ).');
      return;
    }

    const signedAmount = addendumTypeDraft === 'DECREASE' ? -amountAbs : amountAbs;
    const nowIso = new Date().toISOString();

    const nextAddenda: ClientSettlementAddendum[] = editingAddendumId
      ? schedule.settlementAddenda.map((item) =>
          item.id === editingAddendumId
            ? {
                ...item,
                addendumNumber: addendumNumber || 'Phụ lục HĐ',
                description: description || undefined,
                adjustmentType: addendumTypeDraft,
                amount: signedAmount,
              }
            : item
        )
      : [
          ...schedule.settlementAddenda,
          {
            id: `csa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            addendumNumber: addendumNumber || `PLHĐ số ${String(schedule.settlementAddenda.length + 1).padStart(2, '0')}`,
            description: description || undefined,
            adjustmentType: addendumTypeDraft,
            amount: signedAmount,
            date: nowIso.slice(0, 10),
            createdById: currentUser.id,
            createdByName: currentUser.name,
            createdAt: nowIso,
          },
        ];

    setIsSavingAddendum(true);
    setAddendumError(null);
    try {
      const res = await onUpdateClientPaymentTerms(project.id, {
        terms: {
          ...schedule.terms,
          settlementAddenda: nextAddenda,
        },
        warrantyDurationMonths: schedule.warrantyDurationMonths,
        warrantyRetentionPercent: schedule.warrantyRetentionPercent,
        settlementDeductions: [],
      });
      if (res && !res.ok) {
        setAddendumError(res.error || 'Không thể lưu Phụ lục Hợp đồng.');
        return;
      }
      const label = addendumNumber || description;
      const signText = signedAmount > 0 ? `+${formatVND(amountAbs)}` : `-${formatVND(amountAbs)}`;
      setFeedback({
        type: 'ok',
        text: editingAddendumId
          ? `Đã cập nhật Phụ lục "${label}" (${signText}) và đồng bộ lại Tổng giá trị HĐ hiệu lực & Thanh toán Quyết toán.`
          : `Đã thêm Phụ lục Hợp đồng "${label}" (${signText}) vào giá trị HĐ hiệu lực & đợt Thanh toán Quyết toán.`,
      });
      resetAddendumComposer();
    } finally {
      setIsSavingAddendum(false);
    }
  };

  const handleRemoveInlineAddendum = async (addendumId: string) => {
    if (!onUpdateClientPaymentTerms || isSavingAddendum) return;
    const target = schedule.settlementAddenda.find((a) => a.id === addendumId);
    const nextAddenda = schedule.settlementAddenda.filter((a) => a.id !== addendumId);
    setIsSavingAddendum(true);
    try {
      const res = await onUpdateClientPaymentTerms(project.id, {
        terms: {
          ...schedule.terms,
          settlementAddenda: nextAddenda,
        },
        warrantyDurationMonths: schedule.warrantyDurationMonths,
        warrantyRetentionPercent: schedule.warrantyRetentionPercent,
        settlementDeductions: [],
      });
      if (res && !res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể xóa Phụ lục Hợp đồng.' });
        return;
      }
      if (editingAddendumId === addendumId) {
        resetAddendumComposer();
      }
      setFeedback({
        type: 'ok',
        text: `Đã xóa Phụ lục "${target?.addendumNumber || target?.description || 'Phụ lục HĐ'}" và tính lại Tổng giá trị HĐ hiệu lực & Thanh toán Quyết toán.`,
      });
    } finally {
      setIsSavingAddendum(false);
    }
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
              Đã thu trước VAT {formatVND(schedule.totalReceivedFromClient)} ({receivedPercent}%)
              {schedule.totalReceivedGrossFromClient !== schedule.totalReceivedFromClient
                ? ` · Tổng CK thực nhận ${formatVND(schedule.totalReceivedGrossFromClient)}`
                : ''}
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

          {!isCollapsed && isSettlementLocked && !isSuperAdmin && (
            <span
              data-testid="client-settlement-locked-badge"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-100 text-slate-600 text-[11px] font-semibold"
              title="Dự án đã tất toán quyết toán CĐT — khóa chỉnh sửa Phụ lục & Quyết toán"
            >
              <Lock className="w-3 h-3 text-slate-500" />
              <span>Đã khóa quyết toán</span>
            </span>
          )}

          {!isCollapsed && canEditTerms && onUpdateClientPaymentTerms && (
            <button
              type="button"
              data-testid="open-edit-client-payment-terms-btn"
              onClick={openTermsModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-600" />
              <span>
                {isSettlementLocked && isSuperAdmin
                  ? 'Điều chỉnh (Quyền Giám đốc)'
                  : 'Điều chỉnh điều khoản'}
              </span>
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

      {/* 100% Handover / Acceptance -> Unpaid Client Settlement Auto-Reminder Banner */}
      {handoverReminder.shouldShowReminder && (
        <div
          data-testid="client-settlement-handover-reminder-banner"
          className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <BellRing className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-bold text-amber-950">
                Nhắc chốt Quyết toán CĐT — Dự án đã đạt 100% bàn giao / nghiệm thu
              </p>
              <p className="mt-0.5 leading-relaxed text-amber-900">
                {handoverReminder.message}
              </p>
            </div>
          </div>
          {canEditSettlement && onUpdateClientPaymentTerms && (
            <button
              type="button"
              onClick={openTermsModal}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap cursor-pointer shrink-0"
            >
              Nhập / Upload Quyết toán
            </button>
          )}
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

      {/* Bảng Đối chiếu Giá trị Quyết toán CĐT cuối cùng (Mặc định bằng HĐ gốc cho đến khi Kế toán upload/nhập) */}
      <div
        data-testid="client-settlement-reconciliation-strip"
        className="rounded-xl border border-indigo-200 bg-indigo-50/45 p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-indigo-950">
            <FileSpreadsheet className="w-4 h-4 text-indigo-700 shrink-0" />
            <span>Bảng Đối chiếu Giá trị Quyết toán CĐT (Chưa VAT)</span>
            {schedule.settlementAddendumNumber && schedule.settlementAddenda.length === 0 && (
              <span className="font-mono-tabular font-semibold text-indigo-800 bg-white border border-indigo-200 px-2 py-0.5 rounded text-[11px]">
                {schedule.settlementAddendumNumber}
              </span>
            )}
          </div>
          {canEditSettlement && onUpdateClientPaymentTerms ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold cursor-pointer transition-colors">
                {uploadingSettlementFile ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{settlementUploadProgress || 'AI đang đọc BOQ...'}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    <span>📤 Upload File Quyết toán (AI tự đọc)</span>
                  </>
                )}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf,image/*"
                  disabled={uploadingSettlementFile}
                  onChange={(e) => {
                    void handleUploadSettlementReportFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={openTermsModal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-900 text-[11px] font-semibold cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span>Nhập tay / Sửa</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <Lock className="w-3 h-3" />
              <span>Chỉ Kế toán / Giám đốc cập nhật</span>
            </span>
          )}
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            schedule.discountAmount > 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
          } gap-2.5 text-xs`}
        >
          {/* (1) Giá trị Hợp đồng gốc đã ký */}
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500 font-medium">(1) HĐ gốc đã ký</p>
            <p className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5">
              {formatVND(schedule.originalContractValue)}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">Căn cứ tính Lần 1 &amp; Lần 2</p>
          </div>

          {/* (2) Giá trị Nghiệm thu thực tế HĐ gốc */}
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500 font-medium">(2) Nghiệm thu HĐ gốc</p>
            <p
              data-testid="reconciliation-actual-original"
              className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
            >
              {formatVND(schedule.actualOriginalContractValue)}
            </p>
            <p
              className={`text-[10px] font-mono-tabular mt-0.5 ${
                schedule.originalContractVariance > 0
                  ? 'text-emerald-700 font-semibold'
                  : schedule.originalContractVariance < 0
                  ? 'text-rose-700 font-semibold'
                  : 'text-slate-400'
              }`}
            >
              {schedule.originalContractVariance > 0
                ? `Tăng +${formatVND(schedule.originalContractVariance)}`
                : schedule.originalContractVariance < 0
                ? `Giảm -${formatVND(Math.abs(schedule.originalContractVariance))}`
                : 'Bằng HĐ gốc'}
            </p>
          </div>

          {/* (3) Các khoản phát sinh / Phụ lục HĐ */}
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500 font-medium">
              (3) Phát sinh / Phụ lục ({schedule.settlementAddenda.length})
            </p>
            <p
              data-testid="reconciliation-total-addenda"
              className={`text-sm font-bold font-mono-tabular mt-0.5 ${
                schedule.totalAddendaAmount > 0
                  ? 'text-emerald-700'
                  : schedule.totalAddendaAmount < 0
                  ? 'text-rose-700'
                  : 'text-slate-700'
              }`}
            >
              {schedule.totalAddendaAmount > 0 ? '+' : ''}
              {formatVND(schedule.totalAddendaAmount)}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5 truncate">
              {schedule.settlementAddenda.length > 0
                ? schedule.settlementAddenda
                    .map((a) => a.description || a.addendumNumber || 'Phát sinh')
                    .join(', ')
                : 'Chưa có phát sinh'}
            </p>
          </div>

          {/* Giảm giá / Chiết khấu quyết toán (khi > 0) */}
          {schedule.discountAmount > 0 && (
            <div className="rounded-lg border border-rose-200 bg-white px-3 py-2">
              <p className="text-[11px] text-rose-700 font-medium">Giảm giá QT (Discount)</p>
              <p
                data-testid="reconciliation-discount-amount"
                className="text-sm font-bold font-mono-tabular text-rose-700 mt-0.5"
              >
                -{formatVND(schedule.discountAmount)}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">Chiết khấu khi quyết toán</p>
            </div>
          )}

          {/* (4) Tổng Giá trị Quyết toán CĐT cuối cùng */}
          <div className="rounded-lg border border-indigo-300 bg-white px-3 py-2">
            <p className="text-[11px] text-indigo-800 font-semibold">
              (4) Tổng Quyết toán cuối cùng
            </p>
            <p
              data-testid="reconciliation-final-settlement"
              className="text-sm font-extrabold font-mono-tabular text-indigo-950 mt-0.5"
            >
              {formatVND(schedule.effectiveContractValue)}
            </p>
            <p
              className={`text-[10px] font-mono-tabular mt-0.5 ${
                schedule.settlementVariance > 0
                  ? 'text-emerald-700 font-semibold'
                  : schedule.settlementVariance < 0
                  ? 'text-rose-700 font-semibold'
                  : 'text-slate-500'
              }`}
            >
              {schedule.manualSettlementOverride
                ? 'Chốt theo file / Kế toán nhập'
                : `= (2) + (3)${schedule.discountAmount > 0 ? ' − GG' : ''}`}
              {schedule.settlementVariance !== 0
                ? ` (${schedule.settlementVariance > 0 ? '+' : '-'}${formatVND(
                    Math.abs(schedule.settlementVariance)
                  )})`
                : ''}
            </p>
          </div>
        </div>

        {/* Chi tiết từng khoản phát sinh / Phụ lục (nếu có) */}
        {schedule.settlementAddenda.length > 0 && (
          <div className="rounded-lg border border-indigo-200/70 bg-white divide-y divide-slate-100 text-xs">
            {schedule.settlementAddenda.map((addendum, idx) => (
              <div
                key={addendum.id}
                className="px-3 py-1.5 flex items-center justify-between gap-2"
              >
                <span className="font-medium text-slate-800 truncate">
                  #{idx + 1}:{' '}
                  <strong className="text-slate-900">
                    {addendum.description || addendum.addendumNumber || `Phát sinh ${idx + 1}`}
                  </strong>
                  {addendum.description && addendum.addendumNumber && (
                    <span className="text-slate-400 ml-1">({addendum.addendumNumber})</span>
                  )}
                </span>
                <span
                  className={`font-mono-tabular font-bold whitespace-nowrap ${
                    addendum.amount > 0
                      ? 'text-emerald-700'
                      : addendum.amount < 0
                      ? 'text-rose-700'
                      : 'text-slate-600'
                  }`}
                >
                  {addendum.amount > 0 ? '+' : ''}
                  {formatVND(addendum.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Desktop 4-Row Table */}
      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <th className="py-2.5 px-3 font-semibold">Đợt thanh toán</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Tỷ lệ</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                Dự kiến trước VAT
              </th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                Thực nhận trước VAT
              </th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Ngày nhận / Chứng từ</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {schedule.stages.map((row) => {
              const isNa = Boolean(row.isNotApplicable) || (row.percent <= 0 && !row.received);
              if (isNa) {
                return (
                  <tr
                    key={row.stage}
                    data-testid={`client-payment-row-${row.stage}`}
                    className="bg-slate-50/40 text-slate-400"
                  >
                    <td className="py-3 px-3">
                      <p className="font-semibold text-slate-500">{row.label}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold whitespace-nowrap">
                      N/A
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold whitespace-nowrap">
                      N/A
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">N/A</td>
                    <td className="py-3 px-3 whitespace-nowrap">N/A</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-slate-500 text-[11px] font-bold font-mono-tabular">
                        N/A
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap text-slate-400 font-mono-tabular">
                      N/A
                    </td>
                  </tr>
                );
              }
              return (
              <tr key={row.stage} data-testid={`client-payment-row-${row.stage}`} className="hover:bg-slate-50/70">
                <td className="py-3 px-3">
                  <p className="font-semibold text-slate-900">{row.label}</p>
                  {row.expectedDate && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span className="text-[11px] font-mono-tabular text-slate-600">
                        Dự kiến: <strong className="text-slate-800">{formatIsoDateVn(row.expectedDate)}</strong>
                      </span>
                      {row.expectedDateSourceLabel && (
                        <span
                          title={row.expectedDateHint}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${
                            row.expectedDateSource === 'CONTRACT_DATE' ||
                            row.expectedDateSource === 'CONTRACT_OFFSET'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : row.expectedDateSource === 'MANUAL'
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : 'bg-sky-50 text-sky-700 border-sky-200'
                          }`}
                        >
                          {row.expectedDateSourceLabel}
                        </span>
                      )}
                    </div>
                  )}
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
                    canConfirm && onConfirmClientPaymentStage ? (
                      <button
                        type="button"
                        data-testid={`inline-edit-actual-${row.stage}`}
                        onClick={() => openEditConfirmedModal(row)}
                        title="Bấm để chỉnh sửa số tiền thực nhận & ngày nhận"
                        className="group inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 underline decoration-dashed decoration-emerald-400 underline-offset-4 cursor-pointer"
                      >
                        <span>{formatVND(row.receivedPreVatAmount ?? row.actualAmount)}</span>
                        <Pencil className="w-3 h-3 text-emerald-600/70 group-hover:text-emerald-900 shrink-0" />
                      </button>
                    ) : (
                      <span className="font-bold text-emerald-700">
                        {formatVND(row.receivedPreVatAmount ?? row.actualAmount)}
                      </span>
                    )
                  ) : (
                    <span className="text-slate-400">0 ₫</span>
                  )}
                  {row.received && (
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      VAT đầu ra {formatVND(row.receivedVatAmount ?? 0)} · Tổng CK {formatVND(row.receivedGrossAmount ?? row.actualAmount)}
                      {row.receiptIncludesVat ? ' · UNC gồm VAT' : ' · UNC ghi trước VAT'}
                    </p>
                  )}
                </td>
                <td className="py-3 px-3 text-slate-700">
                  {row.received ? (
                    <div>
                      {canConfirm && onConfirmClientPaymentStage ? (
                        <button
                          type="button"
                          onClick={() => openEditConfirmedModal(row)}
                          title="Bấm để sửa ngày nhận / chứng từ"
                          className="font-mono-tabular font-medium text-slate-900 hover:text-indigo-700 hover:underline whitespace-nowrap cursor-pointer"
                        >
                          {row.receivedDate ? formatDateVN(row.receivedDate) : '—'}
                        </button>
                      ) : (
                        <p className="font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                          {row.receivedDate ? formatDateVN(row.receivedDate) : '—'}
                        </p>
                      )}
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
                  ) : (canConfirm && onConfirmClientPaymentStage) ||
                    (canRevoke && onRevokeClientPaymentStage) ? (
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {canConfirm && onConfirmClientPaymentStage && (
                        <button
                          type="button"
                          data-testid={`edit-payment-btn-${row.stage}`}
                          onClick={() => openEditConfirmedModal(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3 text-slate-600" />
                          <span>Sửa</span>
                        </button>
                      )}
                      {canRevoke && onRevokeClientPaymentStage && (
                        <button
                          type="button"
                          data-testid={`revoke-payment-btn-${row.stage}`}
                          onClick={() => openRevokeModal(row.stage)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Thu hồi</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px] text-emerald-700 font-medium">Đã ghi nhận</span>
                  )}
                </td>
              </tr>
              );
            })}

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
        {schedule.stages.map((row) => {
          const isNa = Boolean(row.isNotApplicable) || (row.percent <= 0 && !row.received);
          if (isNa) {
            return (
              <div
                key={row.stage}
                className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs bg-slate-50/70 flex items-center justify-between gap-2"
              >
                <p className="font-bold text-slate-500">{row.label}</p>
                <span className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-500 text-[11px] font-mono-tabular font-bold">
                  N/A
                </span>
              </div>
            );
          }
          return (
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
                <span className="text-[11px] text-slate-500">Dự kiến trước VAT</span>
                <p className="font-mono-tabular font-semibold text-slate-900">
                  {formatVND(row.expectedAmount)}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500">Thực nhận trước VAT</span>
                {row.received && canConfirm && onConfirmClientPaymentStage ? (
                  <button
                    type="button"
                    onClick={() => openEditConfirmedModal(row)}
                    className="flex items-center gap-1 font-mono-tabular font-bold text-emerald-700 underline decoration-dashed decoration-emerald-400 underline-offset-4 cursor-pointer"
                  >
                    <span>{formatVND(row.receivedPreVatAmount ?? row.actualAmount)}</span>
                    <Pencil className="w-3 h-3 shrink-0" />
                  </button>
                ) : (
                  <p
                    className={`font-mono-tabular font-bold ${
                      row.received ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  >
                    {formatVND(row.receivedPreVatAmount ?? row.actualAmount)}
                  </p>
                )}
                {row.received && (
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    VAT đầu ra {formatVND(row.receivedVatAmount ?? 0)} · Tổng CK {formatVND(row.receivedGrossAmount ?? row.actualAmount)}
                    {row.receiptIncludesVat ? ' · UNC gồm VAT' : ' · UNC ghi trước VAT'}
                  </p>
                )}
              </div>
            </div>
            {row.received && (
              <p className="text-[11px] text-slate-500">
                Ngày nhận: {row.receivedDate ? formatDateVN(row.receivedDate) : '—'}
                {row.voucherNumber ? ` · CT: ${row.voucherNumber}` : ''}
              </p>
            )}
            <div className="flex justify-end gap-1.5 pt-1">
              {!row.received && canConfirm && onConfirmClientPaymentStage && (
                <button
                  type="button"
                  onClick={() => openConfirmModal(row.stage, row.expectedAmount)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  {getStageActionButtonLabel(row.stage)}
                </button>
              )}
              {row.received && canConfirm && onConfirmClientPaymentStage && (
                <button
                  type="button"
                  onClick={() => openEditConfirmedModal(row)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3 h-3 text-slate-600" />
                  <span>Sửa</span>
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
          );
        })}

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

      {/* Danh sách Phụ lục / Phát sinh Hợp đồng (Chỉ Kế toán & Giám đốc cập nhật) */}
      {(schedule.settlementAddenda.length > 0 ||
        (canEditSettlement && onUpdateClientPaymentTerms) ||
        isSettlementLocked) && (
        <div
          data-testid="client-settlement-addenda-section"
          className="space-y-2.5"
        >
          {schedule.settlementAddenda.length > 0 && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-slate-900">
                    Danh sách Phụ lục / Hạng mục Phát sinh ({schedule.settlementAddenda.length})
                  </p>
                  {isSettlementLocked && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-semibold">
                      <Lock className="w-2.5 h-2.5" />
                      <span>
                        {isSuperAdmin
                          ? 'Đã tất toán · Quyền Giám đốc mở khóa'
                          : 'Đã khóa sau tất toán CĐT'}
                      </span>
                    </span>
                  )}
                </div>
                <span
                  data-testid="client-addenda-total-badge"
                  className={`font-mono-tabular font-bold ${
                    schedule.totalAddendaAmount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  Tổng phát sinh:{' '}
                  {schedule.totalAddendaAmount > 0 ? '+' : ''}
                  {formatVND(schedule.totalAddendaAmount)}
                </span>
              </div>

              <div className="divide-y divide-indigo-100 bg-white rounded-lg border border-indigo-200/70">
                {schedule.settlementAddenda.map((item) => {
                  const isDecrease = item.amount < 0 || item.adjustmentType === 'DECREASE';
                  const absVal = Math.abs(Math.round(item.amount || 0));
                  return (
                    <div
                      key={item.id}
                      data-testid={`client-addendum-row-${item.id}`}
                      className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {item.addendumNumber || 'Phát sinh'}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isDecrease
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isDecrease ? 'Phát sinh Giảm (-)' : 'Phát sinh Tăng (+)'}
                          </span>
                        </div>
                        {(item.description || item.note) && (
                          <p className="text-[11px] text-slate-600">
                            {item.description || item.note}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono-tabular font-bold whitespace-nowrap ${
                            isDecrease ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {isDecrease ? '-' : '+'}
                          {formatVND(absVal)}
                        </span>
                        {canEditSettlement && onUpdateClientPaymentTerms && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`edit-addendum-btn-${item.id}`}
                              onClick={() => openEditAddendumForm(item)}
                              className="p-1.5 rounded text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                              title="Sửa khoản phát sinh / Phụ lục"
                              aria-label={`Sửa ${item.addendumNumber || item.description || ''}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-addendum-btn-${item.id}`}
                              disabled={isSavingAddendum}
                              onClick={() => void handleRemoveInlineAddendum(item.id)}
                              className="p-1.5 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                              title="Xóa khoản phát sinh / Phụ lục"
                              aria-label={`Xóa ${item.addendumNumber || item.description || ''}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {canEditSettlement && onUpdateClientPaymentTerms ? (
            !showAddendumForm ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="toggle-addendum-form-btn"
                  onClick={openNewAddendumForm}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-indigo-300 bg-indigo-50/50 hover:bg-indigo-50 hover:border-indigo-400 text-indigo-900 text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-indigo-700" />
                  <span>Thêm khoản phát sinh / Phụ lục HĐ</span>
                </button>
                <span className="text-[11px] text-slate-500">
                  Quyền cập nhật: Kế toán &amp; Giám đốc (tự động khóa khi tất toán CĐT)
                </span>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSaveInlineAddendum(e)}
                data-testid="inline-addendum-form"
                className="rounded-lg border border-indigo-300 bg-slate-50 p-3.5 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    {editingAddendumId
                      ? 'Chỉnh sửa Phụ lục Hợp đồng (Tự động cập nhật Tổng HĐ hiệu lực & Quyết toán)'
                      : 'Thêm Phụ lục Hợp đồng Tăng / Giảm (Tự động cập nhật Tổng HĐ hiệu lực & Quyết toán)'}
                  </p>
                  <button
                    type="button"
                    onClick={resetAddendumComposer}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Đóng biểu mẫu Phụ lục Hợp đồng"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Toggle + Phát sinh Tăng / - Phát sinh Giảm */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Loại điều chỉnh:
                  </span>
                  <div
                    className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5"
                    role="group"
                    aria-label="Loại điều chỉnh Phụ lục Hợp đồng"
                  >
                    <button
                      type="button"
                      data-testid="addendum-type-increase-btn"
                      onClick={() => setAddendumTypeDraft('INCREASE')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        addendumTypeDraft === 'INCREASE'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      + Phát sinh Tăng
                    </button>
                    <button
                      type="button"
                      data-testid="addendum-type-decrease-btn"
                      onClick={() => setAddendumTypeDraft('DECREASE')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        addendumTypeDraft === 'DECREASE'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      - Phát sinh Giảm
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="inline-addendum-number"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Số Phụ lục HĐ *
                    </label>
                    <input
                      id="inline-addendum-number"
                      data-testid="inline-addendum-number-input"
                      type="text"
                      value={addendumNumberDraft}
                      onChange={(e) => setAddendumNumberDraft(e.target.value)}
                      placeholder="VD: PLHĐ số 01/2026"
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="inline-addendum-desc"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Nội dung Phụ lục *
                    </label>
                    <input
                      id="inline-addendum-desc"
                      data-testid="inline-addendum-desc-input"
                      type="text"
                      value={addendumDescDraft}
                      onChange={(e) => setAddendumDescDraft(e.target.value)}
                      placeholder="VD: Phát sinh tăng hạng mục... hoặc Giảm trừ khối lượng / Bù trừ thiết bị..."
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label
                      htmlFor="inline-addendum-amount"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Giá trị Phụ lục (VNĐ — chưa VAT) *
                    </label>
                    <div className="relative">
                      <span
                        className={`pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono-tabular font-black text-xs ${
                          addendumTypeDraft === 'DECREASE' ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {addendumTypeDraft === 'DECREASE' ? '-' : '+'}
                      </span>
                      <input
                        id="inline-addendum-amount"
                        data-testid="inline-addendum-amount-input"
                        type="text"
                        inputMode="numeric"
                        value={addendumAmountText}
                        onChange={(e) => handleAddendumAmountInputChange(e.target.value)}
                        placeholder="VD: 150.000.000"
                        className={`w-full pl-6 pr-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg font-mono-tabular font-bold focus:outline-none focus:ring-2 focus:ring-slate-900 ${
                          addendumTypeDraft === 'DECREASE' ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      />
                    </div>
                  </div>
                </div>

                {addendumError && (
                  <p className="text-rose-700 font-medium">{addendumError}</p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={resetAddendumComposer}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAddendum}
                    data-testid="submit-inline-addendum-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {isSavingAddendum
                        ? 'Đang lưu...'
                        : editingAddendumId
                        ? 'Cập nhật Phụ lục'
                        : 'Lưu Phụ lục Hợp đồng'}
                    </span>
                  </button>
                </div>
              </form>
            )
          ) : isSettlementLocked ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Dự án đã hoàn tất tất toán quyết toán với Chủ đầu tư — hệ thống tự động khóa thêm/sửa/xóa Phụ lục Hợp đồng (chỉ Giám đốc mới có quyền điều chỉnh ngoại lệ).
              </span>
            </div>
          ) : null}
        </div>
      )}

      {/* Summary Footer Row — 4 Crisp Cashflow KPI Cells */}
      <div
        data-testid="client-payment-cashflow-summary"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1"
      >
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">
            {schedule.hasActualSettlementOverride
              ? 'Giá trị Quyết toán CĐT cuối cùng'
              : 'Tổng giá trị HĐ hiệu lực'}
          </p>
          <p
            data-testid="summary-effective-contract"
            className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
          >
            {formatVND(schedule.effectiveContractValue)}
          </p>
          {schedule.hasActualSettlementOverride && (
            <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
              HĐ gốc: {formatVND(schedule.originalContractValue)} (
              <span
                className={
                  schedule.settlementVariance >= 0
                    ? 'text-emerald-700 font-semibold'
                    : 'text-rose-700 font-semibold'
                }
              >
                {schedule.settlementVariance > 0 ? '+' : ''}
                {formatVND(schedule.settlementVariance)}
              </span>
              )
            </p>
          )}
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-emerald-800">CĐT đã thanh toán trước VAT</p>
          <p
            data-testid="summary-client-received"
            className="text-sm font-bold font-mono-tabular text-emerald-800 mt-0.5"
          >
            {formatVND(schedule.totalReceivedFromClient)}
          </p>
          {schedule.totalReceivedGrossFromClient !== schedule.totalReceivedFromClient && (
            <p className="text-[11px] font-mono-tabular text-emerald-700 mt-0.5">
              Tổng chuyển khoản thực nhận: {formatVND(schedule.totalReceivedGrossFromClient)}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">CĐT còn phải thanh toán</p>
          <p
            data-testid="summary-client-remaining"
            className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
          >
            {formatVND(schedule.totalRemainingFromClient)}
          </p>
          {schedule.totalSettlementDeductions > 0 && (
            <p className="text-[11px] font-mono-tabular text-rose-700 mt-0.5">
              Đã trừ khấu trừ: -{formatVND(schedule.totalSettlementDeductions)}
            </p>
          )}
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
                  {isEditingConfirmedStage
                    ? 'Chỉnh sửa Thực nhận & Ngày nhận từ Chủ đầu tư'
                    : 'Xác thực Giao dịch Tiền về từ Chủ đầu tư'}
                </h4>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {confirmingRow.label} ({confirmingRow.percent}%) · Dự kiến:{' '}
                  {formatVND(confirmingRow.expectedAmount)}
                  {isEditingConfirmedStage
                    ? ` · Hiện ghi nhận: ${formatVND(confirmingRow.actualAmount)}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingConfirm}
                onClick={() => {
                  setConfirmStage(null);
                  setIsEditingConfirmedStage(false);
                }}
                className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer disabled:opacity-50"
                aria-label="Đóng hộp thoại xác thực giao dịch"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSubmit} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5 text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  {isEditingConfirmedStage
                    ? 'Số tiền thực nhận & ngày nhận mới sẽ được lưu trực tiếp lên Supabase và tự động tính lại "CĐT đã thanh toán thực tế" & "CĐT còn phải thanh toán" (không làm lệch cột Giá trị dự kiến).'
                    : 'Nhập đúng số trên UNC. Nếu số này gồm VAT, hệ thống tự tách về trước VAT để khớp giá trị HĐ / quyết toán.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="cp-confirm-amount"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Số tiền trên UNC / thực nhận (VNĐ) *
                </label>
                <CurrencyInput
                  id="cp-confirm-amount"
                  required
                  value={confirmAmount}
                  onChangeValue={setConfirmAmount}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <p className="text-[11px] font-mono-tabular text-emerald-700 mt-1">
                  Hiển thị: {formatVND(Math.max(0, Math.round(confirmAmount || 0)))}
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

              {isSuperAdmin && (
                <div
                  data-testid="super-admin-backup-confirm-box"
                  className="rounded-lg border-2 border-indigo-300 bg-indigo-50/70 p-3 space-y-2 text-indigo-950"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-indigo-900">
                    <ShieldCheck className="w-4 h-4 text-indigo-700 shrink-0" />
                    <span>Xác nhận dự phòng quyền Giám đốc (Chống bấm nhầm)</span>
                  </div>
                  <label className="flex items-start gap-2 cursor-pointer select-none leading-relaxed">
                    <input
                      type="checkbox"
                      data-testid="super-admin-confirm-guard-checkbox"
                      checked={superAdminBackupChecked}
                      onChange={(e) => {
                        setSuperAdminBackupChecked(e.target.checked);
                        if (e.target.checked) setConfirmError(null);
                      }}
                      className="mt-0.5 rounded border-indigo-400 text-indigo-700 focus:ring-indigo-600"
                    />
                    <span>
                      Tôi là <strong>{currentUser.name}</strong> (Giám đốc) — xác nhận đã kiểm tra chứng từ/sao kê ngân hàng thực tế cho{' '}
                      <strong>{confirmingRow.label}</strong> số tiền{' '}
                      <strong className="font-mono-tabular">
                        {formatVND(Math.max(0, Math.round(confirmAmount || 0)))}
                      </strong>{' '}
                      (hệ thống sẽ lưu vết rõ tên người xác nhận).
                    </span>
                  </label>
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                Người xác nhận lưu vết kiểm toán:{' '}
                <strong className="text-slate-800">{currentUser.name}</strong> (
                {isAccountant ? 'Kế toán — Quyền chính' : 'Giám đốc — Quyền dự phòng'})
              </p>

              {confirmError && (
                <p className="text-rose-700 font-medium">{confirmError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isSavingConfirm}
                  onClick={() => {
                    setConfirmStage(null);
                    setIsEditingConfirmedStage(false);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingConfirm || (isSuperAdmin && !superAdminBackupChecked)}
                  data-testid="confirm-client-payment-submit-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isEditingConfirmedStage ? (
                    <Save className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>
                    {isSavingConfirm
                      ? 'Đang lưu...'
                      : isEditingConfirmedStage
                      ? 'Lưu điều chỉnh tiền về'
                      : 'Xác nhận ghi nhận tiền về'}
                  </span>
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
                  contractValue={schedule.originalContractValue}
                  terms={draftTerms}
                  warrantyDurationMonths={draftWarrantyMonths}
                  warrantyRetentionPercent={draftWarrantyRetentionPct}
                  referenceHandoverDate={project.completedDate || project.endDate}
                  showSettlementReconciliation={true}
                  canEditSettlement={canEditSettlement}
                  settlementDeductions={draftDeductions}
                  onChangeSettlementDeductions={setDraftDeductions}
                  priorCollectedStages={{
                    advance1Received: Boolean(schedule.stages[0]?.received),
                    advance1Actual: schedule.stages[0]?.actualAmount ?? 0,
                    payment2Received: Boolean(schedule.stages[1]?.received),
                    payment2Actual: schedule.stages[1]?.actualAmount ?? 0,
                  }}
                  resolvedExpectedDates={resolveClientPaymentExpectedDates({
                    ...project,
                    clientPaymentTerms: draftTerms,
                  })}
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
                <CurrencyInput
                  id="cp-recovery-amount"
                  required
                  value={recoveryAmount}
                  onChangeValue={setRecoveryAmount}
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
