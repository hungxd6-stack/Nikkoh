import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDownRight,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  Plus,
  TrendingUp,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  ContractVariation,
  ExpenseCategory,
  ExpenseItem,
  Project,
  ProjectContractor,
  UserAccount,
} from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import {
  calculateExpenseAfterTax,
  getEffectiveContractValue,
} from '../../utils/calculations';
import {
  canEditContractVariations,
  canEditExpenseAmounts,
  canEditTaxRates,
  canManageProjectContractors,
  canViewSensitiveFinancials,
} from '../../utils/permissions';
import { evaluateExpensesTabAlerts } from '../../utils/tabAlerts';
import { scrollToVisibleElement } from '../../utils/scrollAlertTarget';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { Payment70AlertCard } from '../Payment70AlertCard';
import { ProjectContractorsTable } from '../ProjectContractorsTable';

interface ExpenseMutationResult {
  ok: boolean;
  error?: string;
}

interface ProjectExpensesTabProps {
  project: Project;
  currentUser: UserAccount;
  focusTarget?: string | null;
  onConsumeFocusTarget?: () => void;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onApproveExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onRejectExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onUpdateTaxRates: (
    projectId: string,
    expenseId: string,
    vat: number,
    tncn: number
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onAddVariation: (
    projectId: string,
    variation: ContractVariation
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult;
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult;
  onUpdateContractors?: (
    projectId: string,
    contractors: ProjectContractor[]
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onSendContractorsToAccountant?: (
    projectId: string,
    contractorIds?: string[]
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
  onAccountantConfirmContractor?: (
    projectId: string,
    contractorId: string
  ) => Promise<ExpenseMutationResult> | ExpenseMutationResult | void;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Thầu phụ thi công',
  'Vật tư hoàn thiện',
  'Nhân công công trường',
  'Chi phí quản lý',
  'Chi phí ngoại giao',
  'Phát sinh thầu phụ',
  'Chi phí khác',
];

export const ProjectExpensesTab: React.FC<ProjectExpensesTabProps> = ({
  project,
  currentUser,
  focusTarget,
  onConsumeFocusTarget,
  onAddExpense,
  onApproveExpense,
  onRejectExpense,
  onUpdateTaxRates,
  onAddVariation,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
  onUpdateContractors,
  onSendContractorsToAccountant,
  onAccountantConfirmContractor,
}) => {
  const canDirectApproveExpense = canEditExpenseAmounts(currentUser, project);
  const canProposeExpense =
    canDirectApproveExpense ||
    currentUser.role === 'PM' ||
    currentUser.role === 'SITE_SUPERVISOR' ||
    currentUser.role === 'QS' ||
    currentUser.role === 'PURCHASING' ||
    currentUser.role === 'ADMIN';
  const canEditTax = canEditTaxRates(currentUser);
  const canEditVariations = canEditContractVariations(currentUser);
  const canSeeSensitive = canViewSensitiveFinancials(currentUser, project);
  const canManageContractors = canManageProjectContractors(currentUser, project);

  const expensesTabAlerts = evaluateExpensesTabAlerts(project);
  const {
    budgetAlerts,
    pendingExpenses,
    overBudgetExpenses,
    firstPendingExpenseId,
    firstOverBudgetExpenseId,
  } = expensesTabAlerts;
  const overBudgetExpenseIdSet = new Set(overBudgetExpenses.map((e) => e.id));
  const effectiveContract = getEffectiveContractValue(project);

  const [highlightedExpenseId, setHighlightedExpenseId] = useState<string | null>(null);
  const [highlightPayment70, setHighlightPayment70] = useState(false);

  const focusExpenseRow = (expenseId: string | null) => {
    if (!expenseId) {
      scrollToVisibleElement(['expenses-table-section']);
      return;
    }
    setHighlightedExpenseId(expenseId);
    requestAnimationFrame(() => {
      scrollToVisibleElement([`exp-row-${expenseId}`, `exp-mobile-${expenseId}`]);
    });
  };

  useEffect(() => {
    if (!highlightedExpenseId) return;
    const t = setTimeout(() => setHighlightedExpenseId(null), 2800);
    return () => clearTimeout(t);
  }, [highlightedExpenseId]);

  useEffect(() => {
    if (!highlightPayment70) return;
    const t = setTimeout(() => setHighlightPayment70(false), 2800);
    return () => clearTimeout(t);
  }, [highlightPayment70]);

  useEffect(() => {
    if (focusTarget === 'payment70') {
      setHighlightPayment70(true);
      requestAnimationFrame(() => {
        scrollToVisibleElement(['payment70-alert-section']);
      });
      onConsumeFocusTarget?.();
    }
  }, [focusTarget, onConsumeFocusTarget]);

  // Add Expense form state
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>('Thầu phụ thi công');
  const [description, setDescription] = useState('');
  const [preTaxAmount, setPreTaxAmount] = useState<number>(50_000_000);
  const [vatPercent, setVatPercent] = useState<number>(8);
  const [tncnPercent, setTncnPercent] = useState<number>(0);
  const [attachmentName, setAttachmentName] = useState('ChungTu_ThanhToan.pdf');
  const [attachmentUrl, setAttachmentUrl] = useState<string>('');
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  const [syncError, setSyncError] = useState('');
  const [isSavingExpense, setIsSavingExpense] = useState(false);

  // Contract Variation form state (Super Admin only)
  const [showVariationForm, setShowVariationForm] = useState(false);
  const [varTitle, setVarTitle] = useState('');
  const [varAmount, setVarAmount] = useState<number>(100_000_000);
  const [varNote, setVarNote] = useState('');

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadErr('');
    setIsUploadingDoc(true);
    try {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadErr(res.error ?? 'Không thể tải chứng từ lên Supabase Storage.');
      } else {
        setAttachmentUrl(res.publicUrl);
        setAttachmentName(res.fileName || file.name);
      }
    } finally {
      setIsUploadingDoc(false);
      e.target.value = '';
    }
  };

  const handleAddExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || preTaxAmount <= 0 || isSavingExpense) return;
    setSyncError('');
    setIsSavingExpense(true);
    try {
      const res = await onAddExpense(project.id, {
        id: `exp-${Date.now()}`,
        category,
        description: description.trim(),
        preTaxAmount,
        vatPercent,
        tncnPercent,
        approvalStatus: canDirectApproveExpense ? 'Đã duyệt' : 'Chờ duyệt',
        enteredBy: currentUser.name,
        enteredByRole: currentUser.role,
        attachmentName: attachmentName.trim() || 'ChungTu.pdf',
        attachmentUrl: attachmentUrl || undefined,
        date: new Date().toISOString().slice(0, 10),
        isVariation: category === 'Phát sinh thầu phụ',
      });
      if (res && res.ok === false) {
        setSyncError(res.error || 'Không thể lưu khoản chi phí lên Supabase.');
        return;
      }
      setDescription('');
      setAttachmentUrl('');
      setShowExpenseForm(false);
    } finally {
      setIsSavingExpense(false);
    }
  };

  const handleApproveClick = async (expenseId: string) => {
    setSyncError('');
    const res = await onApproveExpense(project.id, expenseId);
    if (res && res.ok === false) {
      setSyncError(res.error || 'Không thể phê duyệt chi phí trên Supabase.');
    }
  };

  const handleRejectClick = async (expenseId: string) => {
    setSyncError('');
    const res = await onRejectExpense(project.id, expenseId);
    if (res && res.ok === false) {
      setSyncError(res.error || 'Không thể từ chối chi phí trên Supabase.');
    }
  };

  const handleTaxUpdate = async (expenseId: string, vat: number, tncn: number) => {
    setSyncError('');
    const res = await onUpdateTaxRates(project.id, expenseId, vat, tncn);
    if (res && res.ok === false) {
      setSyncError(res.error || 'Không thể cập nhật thuế VAT/TNCN lên Supabase.');
    }
  };

  const handleAddVariationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varTitle.trim() || varAmount === 0) return;
    setSyncError('');
    const res = await onAddVariation(project.id, {
      id: `var-${Date.now()}`,
      title: varTitle.trim(),
      amount: varAmount,
      createdAt: new Date().toISOString().slice(0, 10),
      createdBy: currentUser.name,
      note: varNote.trim(),
    });
    if (res && res.ok === false) {
      setSyncError(res.error || 'Không thể lưu phát sinh hợp đồng lên Supabase.');
      return;
    }
    setVarTitle('');
    setVarNote('');
    setShowVariationForm(false);
  };

  const handleExportExcel = () => {
    const rows = project.expenses.map((e, idx) => ({
      STT: idx + 1,
      'Hạng mục chi': e.category,
      'Diễn giải': e.description,
      'Giá trị trước thuế (VNĐ)': e.preTaxAmount,
      '% VAT': e.vatPercent,
      '% TNCN': e.tncnPercent,
      'Tổng tiền sau thuế (VNĐ)': calculateExpenseAfterTax(e),
      'Người nhập': e.enteredBy,
      'Chứng từ': e.attachmentName,
      Ngày: formatDateVN(e.date),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ChiPhi_Thue');
    XLSX.writeFile(wb, `${project.code}_ChiPhi_VAT_TNCN.xlsx`);
  };

  return (
    <div className="space-y-6">
      {syncError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 border border-red-300 flex items-start justify-between gap-3 text-xs text-red-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Lỗi đồng bộ dữ liệu chi phí với Supabase (bảng chi_phi)</p>
              <p className="mt-0.5">{syncError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSyncError('')}
            className="text-red-700 font-semibold underline shrink-0 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 70% Payment Milestone Alert & Two-Step Closure Workflow */}
      <div
        id="payment70-alert-section"
        className={`rounded-xl transition-all duration-300 ${
          highlightPayment70 ? 'ring-2 ring-amber-500' : ''
        }`}
      >
        <Payment70AlertCard
          project={project}
          currentUser={currentUser}
          showClosedHistory={true}
          onAccountantConfirmPayment70={onAccountantConfirmPayment70}
          onDirectorClosePayment70={onDirectorClosePayment70}
        />
      </div>

      {/* 67% - 70% Advance Warning Banner */}
      {budgetAlerts.shouldTriggerAdvanceRequest && (
        <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-300 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-[240px]">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-bold text-sm">
                Cảnh báo chạm mốc{' '}
                <span className="font-mono-tabular">{budgetAlerts.utilizationPercent}%</span> dự toán dự kiến (Ngưỡng ≥ 67%)
              </p>
              <p>
                Tổng chi phí thực tế sau thuế đã đạt{' '}
                <span className="font-mono-tabular font-bold">{formatVND(budgetAlerts.actualTotal)}</span>{' '}
                trên tổng dự toán{' '}
                <span className="font-mono-tabular font-bold">{formatVND(budgetAlerts.initialBudget)}</span>.
                Kế toán và {project.isDirectPM ? 'PM phụ trách' : 'GĐDA'} cần lập ngay{' '}
                <strong>Hồ sơ đề nghị tạm ứng lần 2 với Chủ đầu tư</strong>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => focusExpenseRow(firstOverBudgetExpenseId ?? project.expenses[0]?.id ?? null)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Đi tới xử lý</span>
            <ArrowDownRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Over Budget Alert (>= 100%) */}
      {(budgetAlerts.isOverTotalBudget || budgetAlerts.overBudgetCategories.length > 0) && (
        <div className="p-4 rounded-xl bg-red-50/85 border border-red-300 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-[240px]">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="text-xs text-red-900">
              <p className="font-bold text-sm">
                Báo động vượt 100% dự toán ({budgetAlerts.utilizationPercent}%)
              </p>
              <p className="mt-0.5">
                Các hạng mục đang vượt mức dự toán:{' '}
                <strong>
                  {budgetAlerts.overBudgetCategories.length > 0
                    ? budgetAlerts.overBudgetCategories.join(', ')
                    : 'Tổng chi phí vượt ngân sách'}
                </strong>
                . Các dòng liên quan đã được tô đỏ để kiểm soát.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => focusExpenseRow(firstOverBudgetExpenseId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Đi tới xử lý</span>
            <ArrowDownRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Expense Approval Alert */}
      {pendingExpenses.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50/75 border border-amber-300 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-[240px]">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950">
              <p className="font-bold text-sm">
                Có <span className="font-mono-tabular">{pendingExpenses.length}</span> khoản chi phí đang &quot;Chờ duyệt&quot;
              </p>
              <p className="mt-0.5">
                Tổng giá trị đề xuất:{' '}
                <strong className="font-mono-tabular">
                  {formatVND(pendingExpenses.reduce((s, e) => s + calculateExpenseAfterTax(e), 0))}
                </strong>
                . Các dòng chờ duyệt đã được tô vàng trong bảng kê bên dưới.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => focusExpenseRow(firstPendingExpenseId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Đi tới xử lý</span>
            <ArrowDownRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Giá trị hợp đồng hiệu lực</p>
          <p className="text-lg font-bold text-slate-900 font-mono-tabular mt-1">
            {formatVND(effectiveContract)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            HĐ gốc: {formatVND(project.contractValue)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">
            {project.budgetMode === 'PROFIT_TARGET'
              ? 'Dự toán chi phí dự kiến phải chi'
              : 'Tổng dự toán chi phí ban đầu'}
          </p>
          <p className="text-lg font-bold text-slate-900 font-mono-tabular mt-1">
            {formatVND(budgetAlerts.initialBudget)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {project.budgetMode === 'PROFIT_TARGET'
              ? canSeeSensitive
                ? `HĐ × (1 − ${project.expectedProfitMargin}% LN) · Thầu phụ: ${formatVND(project.estimatedSubcontractorCost)}`
                : `Mốc kiểm soát giải ngân · Thầu phụ: ${formatVND(project.estimatedSubcontractorCost)}`
              : canSeeSensitive
              ? `Gồm ngoại giao: ${formatVND(project.diplomaticCost)}`
              : 'Chi phí ngoại giao đã ẩn bảo mật'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tổng chi thực tế sau thuế</p>
          <p
            className={`text-lg font-bold font-mono-tabular mt-1 ${
              budgetAlerts.isOverTotalBudget
                ? 'text-red-600'
                : budgetAlerts.shouldTriggerAdvanceRequest
                ? 'text-amber-700'
                : 'text-slate-900'
            }`}
          >
            {formatVND(budgetAlerts.actualTotal)}
          </p>
          <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
            Tỷ lệ giải ngân dự toán: {budgetAlerts.utilizationPercent}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Phát sinh hợp đồng CĐT</p>
          <p className="text-lg font-bold text-emerald-700 font-mono-tabular mt-1">
            {formatVND(effectiveContract - project.contractValue)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {project.contractVariations.length} phụ lục phát sinh
          </p>
        </div>
      </div>

      {/* Expected Contractors Table & Accountant Handover */}
      <ProjectContractorsTable
        contractors={project.contractors ?? []}
        currentUser={currentUser}
        mode="live"
        canEdit={canManageContractors}
        onSaveContractorsLive={(next) => onUpdateContractors?.(project.id, next)}
        onSendToAccountant={(ids) => onSendContractorsToAccountant?.(project.id, ids)}
        onAccountantConfirm={(cid) => onAccountantConfirmContractor?.(project.id, cid)}
      />

      {/* Contract Variations Section (Super Admin creates, Accountant receives notice) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Phát sinh hợp đồng với Chủ đầu tư
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Giám đốc công ty cập nhật phát sinh; hệ thống tự động điều chỉnh Giá trị HĐ tổng và thông báo Kế toán lập Phụ lục hợp đồng.
            </p>
          </div>
          {canEditVariations && (
            <button
              type="button"
              onClick={() => setShowVariationForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Cập nhật phát sinh HĐ CĐT</span>
            </button>
          )}
        </div>

        {showVariationForm && canEditVariations && (
          <form onSubmit={handleAddVariationSubmit} className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nội dung phát sinh tăng/giảm *
              </label>
              <input
                type="text"
                required
                value={varTitle}
                onChange={(e) => setVarTitle(e.target.value)}
                placeholder="VD: Bổ sung hệ thống đèn rọi ray phòng họp"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Giá trị cộng/trừ (VNĐ)
              </label>
              <input
                type="number"
                step={1}
                value={varAmount}
                onChange={(e) => setVarAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="w-full py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                Lưu &amp; Báo Kế toán
              </button>
            </div>
          </form>
        )}

        {project.contractVariations.length === 0 ? (
          <div className="px-6 py-4 text-xs text-slate-500">
            Chưa phát sinh điều chỉnh giá trị hợp đồng với Chủ đầu tư.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {project.contractVariations.map((v) => (
              <div key={v.id} className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{v.title}</p>
                  <p className="text-slate-500 mt-0.5">
                    Cập nhật bởi {v.createdBy} · {formatDateVN(v.createdAt)} {v.note ? `· ${v.note}` : ''}
                  </p>
                </div>
                <span
                  className={`font-mono-tabular font-bold ${
                    v.amount >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {v.amount >= 0 ? `+${formatVND(v.amount)}` : formatVND(v.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Expenses & Tax Table */}
      <div id="expenses-table-section" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Bảng kê Chi phí Thực tế &amp; Thuế VAT / TNCN
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {currentUser.role === 'ACCOUNTANT'
                ? 'Quyền Kế toán: Xem, xuất Excel và chỉnh sửa trực tiếp cột % VAT & % TNCN (chỉ các khoản Đã duyệt mới tính vào Quỹ thưởng).'
                : canDirectApproveExpense
                ? 'Bạn có quyền nhập trực tiếp và phê duyệt đề xuất chi phí / nhân công / vật tư phụ của công trường.'
                : canProposeExpense
                ? 'Bạn có thể gửi đề xuất chi phí / nhân công / vật tư phụ (chờ GĐDA / PM chính / Giám đốc duyệt trước khi trừ vào dòng tiền thưởng).'
                : 'Chế độ chỉ xem chi phí công trình.'}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất file Excel</span>
            </button>
            {canProposeExpense && (
              <button
                type="button"
                onClick={() => setShowExpenseForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{canDirectApproveExpense ? 'Nhập chi phí mới' : 'Đề xuất khoản chi'}</span>
              </button>
            )}
          </div>
        </div>

        {showExpenseForm && canProposeExpense && (
          <form onSubmit={handleAddExpenseSubmit} className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Hạng mục chi</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {EXPENSE_CATEGORIES.filter((c) => c !== 'Chi phí ngoại giao' || canSeeSensitive).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Diễn giải chi tiết *</label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Thanh toán đợt 2 gói sơn nước"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Giá trị trước thuế</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={preTaxAmount}
                  onChange={(e) => setPreTaxAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">% VAT</label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    step={1}
                    value={vatPercent}
                    onChange={(e) => setVatPercent(Number(e.target.value))}
                    className="w-full px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">% TNCN</label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    step={1}
                    value={tncnPercent}
                    onChange={(e) => setTncnPercent(Number(e.target.value))}
                    className="w-full px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold text-slate-700">Chứng từ đính kèm:</label>
                <input
                  type="text"
                  value={attachmentName}
                  onChange={(e) => setAttachmentName(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-white border border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-slate-500">
                  <Upload className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {isUploadingDoc
                      ? 'Đang tải...'
                      : attachmentUrl
                      ? 'Đã tải lên Storage'
                      : 'Tải ảnh/PDF lên Storage'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={isUploadingDoc}
                    onChange={handleAttachmentUpload}
                    className="hidden"
                  />
                </label>
                {uploadErr && <span className="text-[11px] text-red-600">{uploadErr}</span>}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExpenseForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingExpense}
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {isSavingExpense
                    ? 'Đang lưu...'
                    : canDirectApproveExpense
                    ? 'Lưu khoản chi'
                    : 'Gửi đề xuất duyệt'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Mobile Card View (< md) */}
        <div className="md:hidden divide-y divide-slate-100 text-xs">
          {project.expenses.length === 0 ? (
            <div className="py-10 px-4 text-center text-slate-500">
              Chưa có khoản chi phí nào được ghi nhận cho công trình này.
            </div>
          ) : (
            project.expenses.map((item) => {
              const isDiplomaticMasked =
                item.category === 'Chi phí ngoại giao' && !canSeeSensitive;
              const isOverBudgetCat = overBudgetExpenseIdSet.has(item.id);
              const afterTax = calculateExpenseAfterTax(item);
              const statusLabel = item.approvalStatus ?? 'Đã duyệt';
              const isPending = statusLabel === 'Chờ duyệt';
              const isHighlighted = highlightedExpenseId === item.id;

              return (
                <div
                  key={item.id}
                  id={`exp-mobile-${item.id}`}
                  className={`p-4 space-y-2.5 transition-all duration-300 ${
                    isHighlighted
                      ? isOverBudgetCat
                        ? 'bg-red-100/80 ring-2 ring-inset ring-red-500'
                        : 'bg-amber-100/80 ring-2 ring-inset ring-amber-500'
                      : isOverBudgetCat
                      ? 'bg-red-50/80'
                      : isPending
                      ? 'bg-amber-50/75 ring-1 ring-inset ring-amber-300'
                      : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className={`font-bold ${isOverBudgetCat ? 'text-red-800' : 'text-slate-900'}`}>
                        {item.category}
                      </p>
                      <p className="text-slate-600 mt-0.5">
                        {isDiplomaticMasked ? 'Nội dung chi ngoại giao đã khóa bảo mật' : item.description}
                      </p>
                      <span
                        className={`inline-block text-[11px] font-semibold mt-1 ${
                          statusLabel === 'Đã duyệt'
                            ? 'text-emerald-700'
                            : statusLabel === 'Từ chối'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <span className="font-mono-tabular font-bold text-slate-900 shrink-0">
                      {isDiplomaticMasked ? '—' : formatVND(afterTax)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <div>
                      <span className="text-slate-400 block">Trước thuế</span>
                      <span className="font-mono-tabular font-semibold text-slate-800">
                        {isDiplomaticMasked ? 'Bảo mật' : formatVND(item.preTaxAmount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">% VAT</span>
                      {canEditTax && !isDiplomaticMasked ? (
                        <input
                          type="number"
                          min={0}
                          max={20}
                          step={1}
                          value={item.vatPercent}
                          onChange={(e) =>
                            void handleTaxUpdate(
                              item.id,
                              Number(e.target.value),
                              item.tncnPercent
                            )
                          }
                          className="w-16 min-h-[36px] px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                        />
                      ) : (
                        <span className="font-mono-tabular">{item.vatPercent}%</span>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-400 block">% TNCN</span>
                      {canEditTax && !isDiplomaticMasked ? (
                        <input
                          type="number"
                          min={0}
                          max={20}
                          step={1}
                          value={item.tncnPercent}
                          onChange={(e) =>
                            void handleTaxUpdate(
                              item.id,
                              item.vatPercent,
                              Number(e.target.value)
                            )
                          }
                          className="w-16 min-h-[36px] px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                        />
                      ) : (
                        <span className="font-mono-tabular">{item.tncnPercent}%</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {item.enteredBy} · {formatDateVN(item.date)}
                    </span>
                    <span className="truncate max-w-[140px]">
                      {isDiplomaticMasked ? (
                        'Hồ sơ mật'
                      ) : item.attachmentUrl ? (
                        <a
                          href={item.attachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-amber-700 underline"
                        >
                          {item.attachmentName}
                        </a>
                      ) : (
                        item.attachmentName
                      )}
                    </span>
                  </div>
                  {statusLabel === 'Chờ duyệt' && canDirectApproveExpense && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleApproveClick(item.id)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Duyệt chi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRejectClick(item.id)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Từ chối</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table View (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Hạng mục chi</th>
                <th className="py-3 px-4 text-right">Giá trị trước thuế</th>
                <th className="py-3 px-4 text-center">% VAT</th>
                <th className="py-3 px-4 text-center">% TNCN</th>
                <th className="py-3 px-4 text-right">Tổng sau thuế</th>
                <th className="py-3 px-4">Trạng thái &amp; Chứng từ</th>
                <th className="py-3 px-4 text-right">Phê duyệt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {project.expenses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Chưa có khoản chi phí nào được ghi nhận cho công trình này.
                  </td>
                </tr>
              ) : (
                project.expenses.map((item) => {
                  const isDiplomaticMasked =
                    item.category === 'Chi phí ngoại giao' && !canSeeSensitive;
                  const isOverBudgetCat = overBudgetExpenseIdSet.has(item.id);
                  const afterTax = calculateExpenseAfterTax(item);
                  const statusLabel = item.approvalStatus ?? 'Đã duyệt';
                  const isPending = statusLabel === 'Chờ duyệt';
                  const isHighlighted = highlightedExpenseId === item.id;

                  return (
                    <tr
                      key={item.id}
                      id={`exp-row-${item.id}`}
                      className={`transition-all duration-300 ${
                        isHighlighted
                          ? isOverBudgetCat
                            ? 'bg-red-100/85 ring-2 ring-inset ring-red-500'
                            : 'bg-amber-100/85 ring-2 ring-inset ring-amber-500'
                          : isOverBudgetCat
                          ? 'bg-red-50/80 hover:bg-red-100/70'
                          : isPending
                          ? 'bg-amber-50/75 hover:bg-amber-100/70'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <p className={`font-semibold ${isOverBudgetCat ? 'text-red-800' : 'text-slate-900'}`}>
                          {item.category}
                          {isOverBudgetCat && (
                            <span className="ml-2 text-[11px] font-bold text-red-600">
                              (Vượt dự toán)
                            </span>
                          )}
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          {isDiplomaticMasked ? 'Nội dung chi ngoại giao đã khóa bảo mật' : item.description}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {item.enteredBy} · {formatDateVN(item.date)}
                        </p>
                      </td>

                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-800">
                        {isDiplomaticMasked ? (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <Lock className="w-3 h-3" /> Bảo mật
                          </span>
                        ) : (
                          formatVND(item.preTaxAmount)
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        {canEditTax && !isDiplomaticMasked ? (
                          <input
                            type="number"
                            aria-label={`Phần trăm VAT cho ${item.description}`}
                            min={0}
                            max={20}
                            step={1}
                            value={item.vatPercent}
                            onChange={(e) =>
                              void handleTaxUpdate(
                                item.id,
                                Number(e.target.value),
                                item.tncnPercent
                              )
                            }
                            className="w-16 px-2 py-1 text-center border border-slate-300 rounded font-mono-tabular bg-white"
                          />
                        ) : (
                          <span className="font-mono-tabular">{item.vatPercent}%</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        {canEditTax && !isDiplomaticMasked ? (
                          <input
                            type="number"
                            aria-label={`Phần trăm TNCN cho ${item.description}`}
                            min={0}
                            max={20}
                            step={1}
                            value={item.tncnPercent}
                            onChange={(e) =>
                              void handleTaxUpdate(
                                item.id,
                                item.vatPercent,
                                Number(e.target.value)
                              )
                            }
                            className="w-16 px-2 py-1 text-center border border-slate-300 rounded font-mono-tabular bg-white"
                          />
                        ) : (
                          <span className="font-mono-tabular">{item.tncnPercent}%</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right font-mono-tabular font-bold text-slate-900">
                        {isDiplomaticMasked ? '—' : formatVND(afterTax)}
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`block font-semibold ${
                            statusLabel === 'Đã duyệt'
                              ? 'text-emerald-700'
                              : statusLabel === 'Từ chối'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {statusLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-700 font-medium mt-0.5">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          {isDiplomaticMasked ? (
                            'Hồ sơ mật'
                          ) : item.attachmentUrl ? (
                            <a
                              href={item.attachmentUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="truncate max-w-[140px] text-amber-700 underline"
                            >
                              {item.attachmentName}
                            </a>
                          ) : (
                            <span className="truncate max-w-[140px]">{item.attachmentName}</span>
                          )}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1">
                        {statusLabel === 'Chờ duyệt' && canDirectApproveExpense && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleApproveClick(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Duyệt</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRejectClick(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Từ chối</span>
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
