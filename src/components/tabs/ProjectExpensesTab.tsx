import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Pencil,
  Plus,
  Send,
  ShoppingCart,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  ContractVariation,
  ExpenseCategory,
  ExpenseItem,
  Kt02Category,
  Kt02Entry,
  Project,
  ProjectContractor,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateExpenseAfterTax,
  evaluateBudgetAlerts,
  evaluatePayment70Milestone,
  getEffectiveContractValue,
  getInitialBudgetTotal,
} from '../../utils/calculations';
import {
  AccountantUpsertKt02Payload,
  canAccountantEditKt02,
  canLeaderApproveKt02,
  computeKt02ProjectTotals,
  computeKt02RowMetrics,
  FieldPaymentRequestPayload,
  getKt02ApproverRoleLabel,
  KT02_CATEGORIES,
  syncContractorsToKt02Entries,
} from '../../utils/kt02';
import {
  canCreateOtherExpense,
  canViewSensitiveFinancials,
} from '../../utils/permissions';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { evaluateExpensesTabAlerts } from '../../utils/projectAlerts';
import {
  ConfirmWarrantyRecoveryPayload,
  evaluateProjectWarranty,
} from '../../utils/warranty';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';
import { SiteAdvanceSettlementPanel } from '../SiteAdvanceSettlementPanel';
import { scrollToAndHighlightDomId, TabAlertBanner } from '../TabAlertBanner';
import { WarrantyExpiryAlertBanner } from '../WarrantyExpiryAlertBanner';
import {
  CreateSiteAdvancePayload,
  DisburseSiteAdvancePayload,
  SubmitSiteAdvanceSettlementPayload,
} from '../../utils/siteSupervisorWorkflow';

interface ProjectExpensesTabProps {
  project: Project;
  currentUser: UserAccount;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onApproveExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRejectExpense: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateTaxRates: (
    projectId: string,
    expenseId: string,
    vat: number,
    tncn: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAddVariation: (
    projectId: string,
    variation: ContractVariation
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onAccountantConfirmPayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorClosePayment70?: (
    projectId: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  // New Contractor & Form KT-02 Handlers
  onSaveContractors?: (projectId: string, contractors: ProjectContractor[]) => void;
  onSendContractorsToAccountant?: (
    projectId: string,
    contractors: ProjectContractor[]
  ) => void;
  onAccountantConfirmContractor?: (projectId: string, contractorId: string) => void;
  onToggleAllowPmSubcontractors?: (projectId: string, allow: boolean) => void;
  onKt02FieldRequest?: (
    projectId: string,
    payload: FieldPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: AccountantUpsertKt02Payload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantDelete?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02RemoveInstallment?: (
    projectId: string,
    entryId: string,
    installmentId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02SubmitForApproval?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02SettleEntry?: (
    projectId: string,
    entryId: string,
    settledAmount: number
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02LeaderApprove?: (
    projectId: string,
    entryId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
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
  onJumpToWarrantyTab?: () => void;
  onJumpToPurchaseOrdersTab?: (poId?: string) => void;
  onCreateSiteAdvance?: (
    projectId: string,
    payload: CreateSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewSiteAdvance?: (
    projectId: string,
    advanceId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDisburseSiteAdvance?: (
    projectId: string,
    advanceId: string,
    payload: DisburseSiteAdvancePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSubmitSiteAdvanceSettlement?: (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReconcileSiteAdvance?: (
    projectId: string,
    advanceId: string,
    action:
      | 'CONFIRM_SURPLUS_RETURNED'
      | 'PM_APPROVE_OVERAGE'
      | 'CONFIRM_OVERAGE_PAID'
      | 'CONFIRM_EXACT_SETTLED',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const ProjectExpensesTab: React.FC<ProjectExpensesTabProps> = ({
  project,
  currentUser,
  onAddExpense,
  onApproveExpense,
  onRejectExpense,
  onUpdateTaxRates,
  onAddVariation,
  onAccountantConfirmPayment70,
  onDirectorClosePayment70,
  onKt02FieldRequest,
  onKt02AccountantUpsert,
  onKt02AccountantDelete,
  onKt02AddInstallment,
  onKt02RemoveInstallment,
  onKt02SubmitForApproval,
  onKt02SettleEntry,
  onKt02LeaderApprove,
  onConfirmWarrantyRecovery,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onJumpToWarrantyTab,
  onJumpToPurchaseOrdersTab,
  onCreateSiteAdvance,
  onReviewSiteAdvance,
  onDisburseSiteAdvance,
  onSubmitSiteAdvanceSettlement,
  onReconcileSiteAdvance,
}) => {
  const isAccountant = canAccountantEditKt02(currentUser);
  const isLeaderApprover = canLeaderApproveKt02(currentUser, project);
  const isSupervisor = currentUser.role === 'SITE_SUPERVISOR';
  const isPurchasing = currentUser.role === 'PURCHASING';
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canAddOtherExp = canCreateOtherExpense(currentUser, project);
  const canSeeSensitive = canViewSensitiveFinancials(currentUser, project);

  const [categoryFilter, setCategoryFilter] = useState<Kt02Category | 'ALL'>('ALL');
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Accountant Add/Edit Modal State
  const [accountantModalOpen, setAccountantModalOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | undefined>(undefined);
  const [acctCategory, setAcctCategory] = useState<Kt02Category>('Nhà thầu phụ');
  const [acctVendor, setAcctVendor] = useState('');
  const [acctScope, setAcctScope] = useState('');
  const [acctPreTax, setAcctPreTax] = useState<number>(0);
  const [acctVat, setAcctVat] = useState<number>(8);
  const [acctTncn, setAcctTncn] = useState<number>(0);
  const [acctVariation, setAcctVariation] = useState<number>(0);
  const [acctHasWarranty, setAcctHasWarranty] = useState<boolean>(true);
  const [acctWarrantyPct, setAcctWarrantyPct] = useState<number>(5);
  const [acctNote, setAcctNote] = useState('');

  // Field Request Modal (Site Supervisor / Purchasing)
  const [fieldModalMode, setFieldModalMode] = useState<'SUPERVISOR' | 'PURCHASING' | null>(
    null
  );
  const [fieldCategory, setFieldCategory] = useState<Kt02Category>('Tổ thợ - Nhân công');
  const [fieldVendor, setFieldVendor] = useState('');
  const [fieldScope, setFieldScope] = useState('');
  const [fieldPreTax, setFieldPreTax] = useState<number>(0);
  const [fieldHasAdvance, setFieldHasAdvance] = useState<boolean>(true);
  const [fieldAdvancePct, setFieldAdvancePct] = useState<number>(30);
  const [fieldNote, setFieldNote] = useState('');

  // Add Installment inline draft per row
  const [instDraftMap, setInstDraftMap] = useState<
    Record<string, { label: string; amount: number; date: string; note: string }>
  >({});

  // Settlement Modal
  const [settlingEntry, setSettlingEntry] = useState<Kt02Entry | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<number>(0);

  // Edit History Modal (Yellow Warning Triangle ⚠️)
  const [historyModalEntry, setHistoryModalEntry] = useState<Kt02Entry | null>(null);

  // Client Contract Variation Form (Super Admin)
  const [showVariationForm, setShowVariationForm] = useState(false);
  const [varTitle, setVarTitle] = useState('');
  const [varAmount, setVarAmount] = useState<number>(0);
  const [varNote, setVarNote] = useState('');

  // Other Expenses ("Chi phí khác / Chi trực tiếp không qua PO") State
  const [showOtherExpenseForm, setShowOtherExpenseForm] = useState(false);
  const [otherExpCategory, setOtherExpCategory] =
    useState<ExpenseCategory>('Chi phí khác');
  const [otherExpDesc, setOtherExpDesc] = useState('');
  const [otherExpDate, setOtherExpDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [otherExpPreTax, setOtherExpPreTax] = useState<number>(0);
  const [otherExpVat, setOtherExpVat] = useState<number>(0);
  const [otherExpTncn, setOtherExpTncn] = useState<number>(0);
  const [otherExpAttachmentName, setOtherExpAttachmentName] = useState('');
  const [otherExpAttachmentUrl, setOtherExpAttachmentUrl] = useState('');
  const [uploadingOtherExpReceipt, setUploadingOtherExpReceipt] = useState(false);
  const [savingOtherExp, setSavingOtherExp] = useState(false);
  const [editingTaxExpId, setEditingTaxExpId] = useState<string | null>(null);
  const [editTaxVat, setEditTaxVat] = useState<number>(0);
  const [editTaxTncn, setEditTaxTncn] = useState<number>(0);

  const warrantyEval = useMemo(() => evaluateProjectWarranty(project), [project]);

  // Ensure expected contractors from project creation are always reflected in KT-02 view
  const kt02Entries = useMemo(() => {
    return syncContractorsToKt02Entries(
      project.contractors,
      project.kt02Entries,
      currentUser
    );
  }, [project.contractors, project.kt02Entries, currentUser]);

  const filteredEntries = useMemo(() => {
    if (categoryFilter === 'ALL') return kt02Entries;
    return kt02Entries.filter((e) => e.category === categoryFilter);
  }, [kt02Entries, categoryFilter]);

  const totals = useMemo(
    () => computeKt02ProjectTotals(kt02Entries, project),
    [kt02Entries, project]
  );

  const budgetAlerts = useMemo(() => evaluateBudgetAlerts(project), [project]);
  const payment70 = useMemo(() => evaluatePayment70Milestone(project), [project]);
  const tabAlerts = useMemo(
    () => evaluateExpensesTabAlerts(project, currentUser),
    [project, currentUser]
  );
  const visibleOtherExpenses = useMemo(() => {
    if (!isSupervisor) return project.expenses;
    return project.expenses.filter(
      (e) =>
        e.enteredBy === currentUser.name &&
        e.category !== 'Chi phí ngoại giao'
    );
  }, [isSupervisor, project.expenses, currentUser.name]);
  const initialBudget = getInitialBudgetTotal(project);
  const effectiveClientContract = getEffectiveContractValue(project);
  const approverLabel = getKt02ApproverRoleLabel(project);

  const toggleExpandRow = (id: string) => {
    setExpandedRowIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openAccountantCreate = () => {
    setEditingEntryId(undefined);
    setAcctCategory('Nhà thầu phụ');
    setAcctVendor('');
    setAcctScope('');
    setAcctPreTax(0);
    setAcctVat(8);
    setAcctTncn(0);
    setAcctVariation(0);
    setAcctHasWarranty(true);
    setAcctWarrantyPct(5);
    setAcctNote('');
    setAccountantModalOpen(true);
  };

  const openAccountantEdit = (entry: Kt02Entry) => {
    setEditingEntryId(entry.id);
    setAcctCategory(entry.category);
    setAcctVendor(entry.vendorName);
    setAcctScope(entry.workScope);
    setAcctPreTax(entry.preTaxAmount);
    setAcctVat(entry.vatPercent);
    setAcctTncn(entry.tncnPercent);
    setAcctVariation(entry.variationAmount);
    setAcctHasWarranty(entry.hasWarrantyRetention);
    setAcctWarrantyPct(entry.warrantyPercent ?? 5);
    setAcctNote(entry.note);
    setAccountantModalOpen(true);
  };

  const handleAccountantSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onKt02AccountantUpsert?.(project.id, {
      id: editingEntryId,
      category: acctCategory,
      vendorName: acctVendor,
      workScope: acctScope,
      preTaxAmount: acctPreTax,
      vatPercent: acctVat,
      tncnPercent: acctTncn,
      variationAmount: acctVariation,
      hasWarrantyRetention: acctHasWarranty,
      warrantyPercent: acctWarrantyPct,
      note: acctNote,
    });
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể lưu dòng KT-02.' });
      return;
    }
    setAccountantModalOpen(false);
    setFeedback({
      type: 'ok',
      text: editingEntryId
        ? 'Đã cập nhật số liệu KT-02 và gắn cảnh báo lịch sử chỉnh sửa (⚠️).'
        : 'Đã thêm dòng công nợ mới vào bảng Form KT-02.',
    });
  };

  const openFieldModal = (mode: 'SUPERVISOR' | 'PURCHASING') => {
    setFieldModalMode(mode);
    setFieldCategory(
      mode === 'SUPERVISOR' ? 'Tổ thợ - Nhân công' : 'Vật tư - Thiết bị đặt mua'
    );
    setFieldVendor('');
    setFieldScope('');
    setFieldPreTax(0);
    setFieldHasAdvance(true);
    setFieldAdvancePct(30);
    setFieldNote('');
  };

  const handleFieldRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onKt02FieldRequest?.(project.id, {
      category: fieldCategory,
      vendorName: fieldVendor,
      workScope: fieldScope,
      preTaxAmount: fieldPreTax,
      hasAdvance: fieldHasAdvance,
      advancePercent: fieldHasAdvance ? fieldAdvancePct : 0,
      note: fieldNote,
    });
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể gửi yêu cầu Kế toán.' });
      return;
    }
    setFieldModalMode(null);
    setFeedback({
      type: 'ok',
      text: 'Đã gửi yêu cầu tạm ứng / thanh toán sang Kế toán xử lý.',
    });
  };

  const handleAddInstallmentSubmit = async (entry: Kt02Entry) => {
    const draft = instDraftMap[entry.id] ?? {
      label: `Lần ${entry.installments.length + 1}`,
      amount: entry.requestedAdvanceAmount > 0 && entry.installments.length === 0
        ? entry.requestedAdvanceAmount
        : 0,
      date: new Date().toISOString().slice(0, 10),
      note: '',
    };
    const res = await onKt02AddInstallment?.(project.id, entry.id, draft);
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể thêm đợt thanh toán.' });
      return;
    }
    setInstDraftMap((prev) => ({
      ...prev,
      [entry.id]: {
        label: `Lần ${entry.installments.length + 2}`,
        amount: 0,
        date: new Date().toISOString().slice(0, 10),
        note: '',
      },
    }));
    setFeedback({ type: 'ok', text: `Đã ghi nhận đợt thanh toán cho ${entry.vendorName}.` });
  };

  const handleConfirmSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingEntry) return;
    const res = await onKt02SettleEntry?.(
      project.id,
      settlingEntry.id,
      settleAmountInput
    );
    if (res && res.ok === false) {
      setFeedback({ type: 'err', text: res.error || 'Không thể chốt quyết toán.' });
      return;
    }
    setSettlingEntry(null);
    setFeedback({
      type: 'ok',
      text: 'Đã chốt Giá trị Quyết toán chính thức và cộng vào tổng chi phí thực tế dự án.',
    });
  };

  const handleAddVariationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varTitle.trim() || varAmount === 0) return;
    await onAddVariation(project.id, {
      id: `var-${Date.now()}`,
      title: varTitle.trim(),
      amount: Math.round(varAmount),
      createdAt: new Date().toISOString().slice(0, 10),
      createdBy: currentUser.name,
      note: varNote.trim(),
    });
    setVarTitle('');
    setVarAmount(0);
    setVarNote('');
    setShowVariationForm(false);
    setFeedback({ type: 'ok', text: 'Đã bổ sung phụ lục phát sinh hợp đồng CĐT.' });
  };

  const handleOtherExpenseReceiptUpload = async (file?: File | null) => {
    if (!file) return;
    setUploadingOtherExpReceipt(true);
    const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
    setUploadingOtherExpReceipt(false);
    if (!res.ok || !res.publicUrl) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể tải lên chứng từ chi phí.',
      });
      return;
    }
    setOtherExpAttachmentUrl(res.publicUrl);
    setOtherExpAttachmentName(res.fileName || file.name);
  };

  const handleAddOtherExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otherExpDesc.trim() || otherExpPreTax <= 0) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng nhập nội dung chi phí và số tiền trước thuế > 0.',
      });
      return;
    }
    setSavingOtherExp(true);
    const newItem: ExpenseItem = {
      id: `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      category: otherExpCategory,
      description: otherExpDesc.trim(),
      preTaxAmount: Math.round(otherExpPreTax),
      vatPercent: Math.max(0, Number(otherExpVat) || 0),
      tncnPercent: Math.max(0, Number(otherExpTncn) || 0),
      approvalStatus: isSuperAdmin ? 'Đã duyệt' : 'Chờ duyệt',
      enteredBy: currentUser.name,
      enteredByRole: currentUser.role,
      attachmentName: otherExpAttachmentName || 'Không đính kèm chứng từ',
      attachmentUrl: otherExpAttachmentUrl || undefined,
      date: otherExpDate || new Date().toISOString().slice(0, 10),
    };
    const res = await onAddExpense(project.id, newItem);
    setSavingOtherExp(false);
    if (res && res.ok === false) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể lưu khoản chi phí khác.',
      });
      return;
    }
    setOtherExpDesc('');
    setOtherExpPreTax(0);
    setOtherExpVat(0);
    setOtherExpTncn(0);
    setOtherExpAttachmentName('');
    setOtherExpAttachmentUrl('');
    setShowOtherExpenseForm(false);
    setFeedback({
      type: 'ok',
      text: isSuperAdmin
        ? 'Đã ghi nhận & duyệt khoản chi phí khác.'
        : 'Đã ghi nhận khoản chi phí khác và gửi Lãnh đạo phê duyệt.',
    });
  };

  const handleSaveExpenseTax = async (expenseId: string) => {
    const res = await onUpdateTaxRates(
      project.id,
      expenseId,
      Math.max(0, Number(editTaxVat) || 0),
      Math.max(0, Number(editTaxTncn) || 0)
    );
    if (res && res.ok === false) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể cập nhật thuế suất.',
      });
      return;
    }
    setEditingTaxExpId(null);
    setFeedback({ type: 'ok', text: 'Đã cập nhật VAT / TNCN cho khoản chi.' });
  };

  const handleExportKt02Excel = () => {
    const headerRows = [
      ['CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH — FORM KT-02'],
      [`BẢNG THEO DÕI CÔNG NỢ & CHI PHÍ DỰ ÁN: ${project.code} - ${project.name}`],
      [
        `Chủ đầu tư: ${project.client}`,
        '',
        `Giá trị HĐ CĐT (gồm PS): ${effectiveClientContract}`,
        '',
        `Tổng dự toán CP dự kiến: ${initialBudget}`,
      ],
      [],
      [
        'STT',
        'Phân loại',
        'Nhà thầu / Đối tượng',
        'Nội dung công việc',
        'Giá trị trước thuế (VNĐ)',
        'Phát sinh (VNĐ)',
        'VAT (%)',
        'TNCN (%)',
        'Tổng Giá trị HĐ/BG/PO (VNĐ)',
        'Các đợt Tạm ứng / Thanh toán',
        'Đã thanh toán (VNĐ)',
        '% Đã TT',
        'Giá trị Quyết toán (VNĐ)',
        'Giữ bảo hành 5% (VNĐ)',
        'Còn lại phải trả (VNĐ)',
        'Trạng thái',
        'Ghi chú',
      ],
    ];

    const dataRows = kt02Entries.map((entry, index) => {
      const m = computeKt02RowMetrics(entry);
      const instText =
        entry.installments.length > 0
          ? entry.installments
              .map((i) => `${i.label}: ${i.amount.toLocaleString('vi-VN')}đ (${i.date})`)
              .join('; ')
          : entry.hasAdvance
          ? `Đề nghị tạm ứng ${entry.advancePercent}% (${entry.requestedAdvanceAmount.toLocaleString('vi-VN')}đ)`
          : 'Chưa chi';

      return [
        index + 1,
        entry.category,
        entry.vendorName,
        entry.workScope,
        entry.preTaxAmount,
        entry.variationAmount,
        entry.vatPercent,
        entry.tncnPercent,
        m.contractValueAfterTax,
        instText,
        m.paidTotal,
        `${m.paidPercent}%`,
        entry.isSettled ? entry.settledAmount : 'Chưa quyết toán',
        m.warrantyRetentionAmount,
        m.remainingTotal,
        entry.status,
        entry.note,
      ];
    });

    const summaryRows = [
      [],
      [
        '',
        'TỔNG CỘNG KT-02',
        '',
        `${totals.rowCount} hạng mục`,
        '',
        '',
        '',
        '',
        totals.totalContractValue,
        '',
        totals.totalPaid,
        totals.totalContractValue > 0
          ? `${Math.round((totals.totalPaid / totals.totalContractValue) * 1000) / 10}%`
          : '0%',
        totals.totalSettled,
        totals.totalWarrantyRetention,
        totals.totalRemaining,
        '',
        `Đối chiếu HĐ CĐT: ${effectiveClientContract.toLocaleString('vi-VN')}đ`,
      ],
    ];

    const ws = XLSX.utils.aoa_to_sheet([...headerRows, ...dataRows, ...summaryRows]);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 24 },
      { wch: 26 },
      { wch: 30 },
      { wch: 18 },
      { wch: 15 },
      { wch: 9 },
      { wch: 9 },
      { wch: 20 },
      { wch: 34 },
      { wch: 18 },
      { wch: 10 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 24 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form_KT02');
    XLSX.writeFile(wb, `Form_KT02_${project.code}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const renderStatusText = (entry: Kt02Entry) => {
    switch (entry.status) {
      case 'Đã quyết toán':
        return <span className="font-semibold text-emerald-700">Đã quyết toán</span>;
      case 'Đã duyệt chi':
        return <span className="font-semibold text-blue-700">Đã duyệt chi</span>;
      case 'Chờ duyệt chi':
        return <span className="font-semibold text-amber-700">Chờ duyệt chi</span>;
      case 'Chờ Kế toán xử lý':
        return <span className="font-semibold text-rose-700">Chờ Kế toán xử lý</span>;
      default:
        return <span className="font-medium text-slate-600">Nháp Kế toán</span>;
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Per-tab Direct Alerts Banner with smooth scroll */}
      <TabAlertBanner
        alerts={tabAlerts}
        onJumpToAlert={(alert) => scrollToAndHighlightDomId(alert.targetDomId)}
      />

      {/* 70% Payment Milestone Banner (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && payment70.isUrgentOpen && (
        <div
          id="alert-target-payment70"
          className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="text-xs text-rose-900">
            <p className="font-bold">
              Cảnh báo Hồ sơ Thanh toán 70% ({formatVND(payment70.payment70ValueVnd)})
            </p>
            <p className="mt-0.5 text-rose-800">
              {payment70.triggerReasons.join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isAccountant && payment70.status === 'ALERT_OPEN' && onAccountantConfirmPayment70 && (
              <button
                type="button"
                onClick={() => void onAccountantConfirmPayment70(project.id)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
              >
                Kế toán xác nhận đã xong hồ sơ 70%
              </button>
            )}
            {isSuperAdmin &&
              payment70.status === 'ACCOUNTANT_CONFIRMED' &&
              onDirectorClosePayment70 && (
                <button
                  type="button"
                  onClick={() => void onDirectorClosePayment70(project.id)}
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer"
                >
                  Giám đốc xác nhận &amp; Đóng cảnh báo 70%
                </button>
              )}
          </div>
        </div>
      )}

      {/* 1b. Urgent 15-Day Warranty Pre-Expiry Alert Banner (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && (
        <WarrantyExpiryAlertBanner
          project={project}
          currentUser={currentUser}
          domId="alert-target-warranty-expiry-kt02"
          onOpenWarrantyTab={onJumpToWarrantyTab ? () => onJumpToWarrantyTab() : undefined}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
        />
      )}

      {/* 1c. Bảng Thanh toán, Tạm ứng từ Chủ đầu tư (CĐT) — ẩn đối với Giám sát */}
      {!isSupervisor && (
        <ClientPaymentTrackingPanel
          project={project}
          currentUser={currentUser}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onConfirmClientPaymentStage={onConfirmClientPaymentStage}
          onRevokeClientPaymentStage={onRevokeClientPaymentStage}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
        />
      )}

      {/* 1d. Bảng Theo dõi Tạm ứng & Hoàn ứng Công trường (Flow 2) */}
      <SiteAdvanceSettlementPanel
        project={project}
        currentUser={currentUser}
        onCreateSiteAdvance={onCreateSiteAdvance}
        onReviewSiteAdvance={onReviewSiteAdvance}
        onDisburseSiteAdvance={onDisburseSiteAdvance}
        onSubmitSiteAdvanceSettlement={onSubmitSiteAdvanceSettlement}
        onReconcileSiteAdvance={onReconcileSiteAdvance}
        onJumpToPurchaseOrdersTab={onJumpToPurchaseOrdersTab}
      />

      {/* 2. Form KT-02 Summary & Budget Control Bar (hidden for SITE_SUPERVISOR) */}
      {!isSupervisor && (
      <>
      <div
        id="alert-target-kt02-summary"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Form KT-02 — Bảng Công nợ &amp; Chi phí Dự án
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tự động đồng bộ từ Nhà thầu dự kiến · Kiểm soát giải ngân theo Tổng dự toán chi phí dự kiến ({formatVND(initialBudget)}) · Người duyệt chi: <strong>{approverLabel}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAccountant && (
              <button
                type="button"
                onClick={openAccountantCreate}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm dòng KT-02</span>
              </button>
            )}

            {isSupervisor && (
              <button
                type="button"
                onClick={() => openFieldModal('SUPERVISOR')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Wrench className="w-4 h-4" />
                <span>+ Báo Tổ thợ / Vật tư ngoài</span>
              </button>
            )}

            {isPurchasing && (
              <button
                type="button"
                onClick={() => openFieldModal('PURCHASING')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>+ Báo Vật tư / Thiết bị đặt mua</span>
              </button>
            )}

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setShowVariationForm((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Phát sinh HĐ CĐT</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportKt02Excel}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất Form KT-02 (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* 5 Financial KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Giá trị HĐ CĐT (gồm PS)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(effectiveClientContract)}
            </span>
          </div>
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/60">
            <span className="text-amber-900 block">Tổng dự toán CP dự kiến</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(initialBudget)}
            </span>
            <span
              className={`font-mono-tabular text-[11px] font-semibold ${
                budgetAlerts.isOverTotalBudget
                  ? 'text-rose-700'
                  : budgetAlerts.shouldTriggerAdvanceRequest
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              Giải ngân: {budgetAlerts.utilizationPercent}% dự toán
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Tổng HĐ / BG / PO (KT-02)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(totals.totalContractValue)}
            </span>
            <span className="text-[11px] text-slate-500">
              {totals.rowCount} hạng mục
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Đã thanh toán / Quyết toán</span>
            <span className="font-mono-tabular font-bold text-sm text-emerald-700 mt-1 block">
              {formatVND(totals.totalPaid)}
            </span>
            <span className="text-[11px] font-mono-tabular text-slate-500">
              Đã QT: {formatVND(totals.totalSettled)} ({totals.settledRowCount}/{totals.rowCount})
            </span>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
            <span className="text-slate-500 block">Còn lại &amp; Giữ bảo hành (5%)</span>
            <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
              {formatVND(totals.totalRemaining)}
            </span>
            <span className="text-[11px] font-mono-tabular text-slate-500">
              BH giữ lại: {formatVND(totals.totalWarrantyRetention)}
            </span>
          </div>
        </div>

        {/* Client Contract Variation Quick Form */}
        {showVariationForm && isSuperAdmin && (
          <form
            onSubmit={handleAddVariationSubmit}
            className="p-4 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
          >
            <input
              type="text"
              required
              value={varTitle}
              onChange={(e) => setVarTitle(e.target.value)}
              placeholder="Nội dung phát sinh HĐ CĐT..."
              className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <input
              type="number"
              step={1}
              value={varAmount}
              onChange={(e) => setVarAmount(Math.round(Number(e.target.value) || 0))}
              placeholder="Số tiền (VNĐ)"
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 py-2 px-3 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
              >
                Lưu phát sinh
              </button>
              <button
                type="button"
                onClick={() => setShowVariationForm(false)}
                className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {/* Role permissions strip + Category Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                categoryFilter === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Tất cả ({kt02Entries.length})
            </button>
            {KT02_CATEGORIES.map((cat) => {
              const cnt = kt02Entries.filter((e) => e.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat} ({cnt})
                </button>
              );
            })}
          </div>

          {onJumpToPurchaseOrdersTab && (
            <button
              type="button"
              onClick={() => onJumpToPurchaseOrdersTab()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>
                Đơn đặt hàng (PO) &amp; Hợp đồng ({(project.purchaseOrders ?? []).length}) →
              </span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-xs font-semibold ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* 3. FORM KT-02 DATA VIEW (Responsive: Desktop 8-col Table + Mobile Card View) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có dòng công nợ / chi phí nào trong bộ lọc hiện tại.
            {isAccountant && ' Bấm "+ Thêm dòng KT-02" để tạo dòng đầu tiên.'}
            {isSupervisor && ' Bấm "+ Báo Tổ thợ / Vật tư ngoài" để gửi Kế toán.'}
            {isPurchasing && ' Bấm "+ Báo Vật tư / Thiết bị đặt mua" để gửi Kế toán.'}
          </div>
        ) : (
          <>
            {/* DESKTOP / TABLET: 8-Column Compact Form KT-02 Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[980px] table-fixed text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="py-2.5 px-2 w-[8%]">1. STT &amp; Loại</th>
                    <th className="py-2.5 px-2 w-[17%]">
                      2. Nhà thầu &amp; Nội dung
                    </th>
                    <th className="py-2.5 px-2 text-right w-[13%]">
                      3. Giá trị HĐ/BG/PO
                    </th>
                    <th className="py-2.5 px-2 w-[14%]">
                      4. Đợt Tạm ứng &amp; TT
                    </th>
                    <th className="py-2.5 px-2 text-right w-[11%]">
                      5. Đã thanh toán
                    </th>
                    <th className="py-2.5 px-2 text-right w-[10%]">
                      6. Quyết toán
                    </th>
                    <th
                      className={`py-2.5 px-2 text-right w-[12%] ${
                        warrantyEval.shouldShowExpiryAlert
                          ? 'bg-rose-100/80 text-rose-900'
                          : ''
                      }`}
                    >
                      7. Còn lại &amp; BH {warrantyEval.retentionPercent}%
                      {warrantyEval.shouldShowExpiryAlert && (
                        <span className="block text-[9px] font-bold text-rose-700 normal-case">
                          {warrantyEval.daysRemaining !== null && warrantyEval.daysRemaining < 0
                            ? `Quá hạn BH ${Math.abs(warrantyEval.daysRemaining)} ngày`
                            : `Sắp hết hạn BH (${Math.max(0, warrantyEval.daysRemaining ?? 0)} ngày)`}
                        </span>
                      )}
                    </th>
                    <th className="py-2.5 px-2 w-[15%]">
                      8. Trạng thái &amp; Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEntries.map((entry, idx) => {
                    const m = computeKt02RowMetrics(entry);
                    const isExpanded = Boolean(expandedRowIds[entry.id]);
                    const isAlertRow =
                      entry.status === 'Chờ duyệt chi' ||
                      entry.status === 'Chờ Kế toán xử lý' ||
                      entry.hasEditWarning;
                    const draft = instDraftMap[entry.id] ?? {
                      label: `Lần ${entry.installments.length + 1}`,
                      amount:
                        entry.requestedAdvanceAmount > 0 &&
                        entry.installments.length === 0
                          ? entry.requestedAdvanceAmount
                          : 0,
                      date: new Date().toISOString().slice(0, 10),
                      note: '',
                    };

                    return (
                      <React.Fragment key={entry.id}>
                        <tr
                          id={`alert-target-kt02-${entry.id}`}
                          className={`align-top transition-colors ${
                            entry.status === 'Chờ Kế toán xử lý'
                              ? 'bg-rose-50/40'
                              : isAlertRow
                              ? 'bg-amber-50/40'
                              : 'hover:bg-slate-50/70'
                          }`}
                        >
                          {/* Col 1: STT & Category */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="font-mono-tabular font-bold text-slate-800">
                              #{idx + 1}
                            </div>
                            <div className="text-[11px] text-slate-600 font-medium mt-0.5 leading-snug">
                              {entry.category}
                            </div>
                          </td>

                          {/* Col 2: Vendor & Work Scope */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="font-bold text-slate-900 leading-snug">
                              {entry.vendorName}
                            </div>
                            <div className="text-slate-600 mt-0.5 leading-snug">
                              {entry.workScope}
                            </div>
                            {entry.purchaseOrderId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToPurchaseOrdersTab?.(entry.purchaseOrderId)
                                }
                                className="mt-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                <FileText className="w-3 h-3 shrink-0" />
                                <span>
                                  PO: {entry.poNumberDisplay || entry.purchaseOrderId}
                                </span>
                              </button>
                            )}
                            {entry.hasAdvance && entry.installments.length === 0 && (
                              <div className="text-[11px] text-amber-800 font-medium mt-1 leading-snug">
                                Đề nghị tạm ứng {entry.advancePercent}%:{' '}
                                <span className="font-mono-tabular font-bold">
                                  {formatVND(entry.requestedAdvanceAmount)}
                                </span>
                              </div>
                            )}
                            {entry.note && (
                              <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                                {entry.note}
                              </div>
                            )}
                          </td>

                          {/* Col 3: Contract / BG / PO Value */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            <div className="font-bold text-slate-900">
                              {formatVND(m.contractValueAfterTax)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                              Gốc: {formatVND(entry.preTaxAmount)}
                              {entry.variationAmount !== 0 &&
                                ` · PS: ${entry.variationAmount > 0 ? '+' : ''}${formatVND(entry.variationAmount)}`}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              VAT {entry.vatPercent}% · TNCN {entry.tncnPercent}%
                            </div>
                          </td>

                          {/* Col 4: Installments summary + expand toggle */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="space-y-1">
                              {entry.installments.length === 0 ? (
                                <span className="text-slate-400">Chưa có đợt chi</span>
                              ) : (
                                entry.installments.slice(0, 2).map((inst) => (
                                  <div
                                    key={inst.id}
                                    className="flex flex-wrap items-center justify-between gap-1 text-[11px]"
                                  >
                                    <span className="text-slate-700 font-medium">
                                      {inst.label}
                                      {!inst.approved && (
                                        <span className="text-amber-700"> (Chờ duyệt)</span>
                                      )}
                                    </span>
                                    <span className="font-mono-tabular font-semibold text-slate-900">
                                      {formatVND(inst.amount)}
                                    </span>
                                  </div>
                                ))
                              )}
                              {entry.installments.length > 2 && (
                                <div className="text-[11px] text-slate-500">
                                  +{entry.installments.length - 2} đợt khác
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleExpandRow(entry.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline mt-1 cursor-pointer text-left"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                    Thu gọn đợt chi
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                    {isAccountant
                                      ? 'Mở rộng / Thêm đợt'
                                      : `Xem (${entry.installments.length} đợt)`}
                                  </>
                                )}
                              </button>
                            </div>
                          </td>

                          {/* Col 5: Paid total & % */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            <div className="font-bold text-emerald-700">
                              {formatVND(m.paidTotal)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {m.paidPercent}% giá trị
                            </div>
                          </td>

                          {/* Col 6: Settled Value */}
                          <td className="py-2.5 px-2 text-right font-mono-tabular break-words">
                            {entry.isSettled ? (
                              <>
                                <div className="font-bold text-slate-900">
                                  {formatVND(entry.settledAmount)}
                                </div>
                                <div className="text-[10px] text-emerald-700 mt-0.5">
                                  Đã chốt QT
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400 text-[11px]">Chưa QT</span>
                            )}
                          </td>

                          {/* Col 7: Remaining & Warranty */}
                          <td
                            className={`py-2.5 px-2 text-right font-mono-tabular break-words ${
                              warrantyEval.shouldShowExpiryAlert
                                ? 'bg-rose-50/60'
                                : ''
                            }`}
                          >
                            <div className="font-bold text-slate-900">
                              {formatVND(m.remainingTotal)}
                            </div>
                            {entry.hasWarrantyRetention ? (
                              <div
                                className={`text-[10px] mt-0.5 leading-snug ${
                                  warrantyEval.shouldShowExpiryAlert
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-500'
                                }`}
                              >
                                BH {entry.warrantyPercent}%:{' '}
                                {formatVND(m.warrantyRetentionAmount)}
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Không giữ BH
                              </div>
                            )}
                          </td>

                          {/* Col 8: Status, Yellow Warning Triangle & Actions */}
                          <td className="py-2.5 px-2 break-words">
                            <div className="flex items-center gap-1 flex-wrap">
                              {renderStatusText(entry)}
                              {entry.hasEditWarning && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryModalEntry(entry)}
                                  title="Số liệu đã có chỉnh sửa — Bấm để xem lịch sử (số cũ -> số mới)"
                                  aria-label={`Xem lịch sử chỉnh sửa của ${entry.vendorName}`}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200 cursor-pointer"
                                >
                                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  <span className="text-[10px] font-bold">Đã sửa</span>
                                </button>
                              )}
                              {!entry.hasEditWarning && entry.editHistory.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryModalEntry(entry)}
                                  title="Xem lịch sử thay đổi"
                                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {isAccountant && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openAccountantEdit(entry)}
                                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Sửa
                                  </button>
                                  {entry.status !== 'Chờ duyệt chi' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onKt02SubmitForApproval?.(project.id, entry.id)
                                      }
                                      className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Send className="w-3 h-3" />
                                      Gửi duyệt chi
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSettlingEntry(entry);
                                      setSettleAmountInput(
                                        entry.isSettled
                                          ? entry.settledAmount
                                          : m.contractValueAfterTax
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    <FileCheck2 className="w-3 h-3" />
                                    Quyết toán
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onKt02AccountantDelete?.(project.id, entry.id)
                                    }
                                    className="p-1 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                    title="Xóa dòng"
                                    aria-label={`Xóa dòng ${entry.vendorName}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}

                              {isLeaderApprover &&
                                (entry.status === 'Chờ duyệt chi' ||
                                  entry.hasEditWarning ||
                                  entry.installments.some((i) => !i.approved)) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onKt02LeaderApprove?.(project.id, entry.id)
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Duyệt chi / Điều chỉnh
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Payment Installments Row */}
                        {isExpanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={8} className="px-3 py-3 border-t border-slate-200">
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-800">
                                    Chi tiết các đợt Tạm ứng &amp; Thanh toán — {entry.vendorName}
                                  </span>
                                  <span className="text-xs font-mono-tabular text-slate-600">
                                    Tổng đã chi: <strong>{formatVND(m.paidTotal)}</strong> /{' '}
                                    {formatVND(m.effectiveBaseline)} ({m.paidPercent}%)
                                  </span>
                                </div>

                                {entry.installments.length > 0 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {entry.installments.map((inst) => (
                                      <div
                                        key={inst.id}
                                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-semibold text-slate-900">
                                            {inst.label} ·{' '}
                                            <span className="font-mono-tabular">
                                              {formatVND(inst.amount)}
                                            </span>
                                          </div>
                                          <div className="text-[11px] text-slate-500">
                                            {formatDateVN(inst.date)}
                                            {inst.note ? ` · ${inst.note}` : ''} ·{' '}
                                            <span
                                              className={
                                                inst.approved
                                                  ? 'text-emerald-700 font-semibold'
                                                  : 'text-amber-700 font-semibold'
                                              }
                                            >
                                              {inst.approved
                                                ? `Đã duyệt (${inst.approvedBy || 'Lãnh đạo'})`
                                                : 'Chờ duyệt'}
                                            </span>
                                          </div>
                                        </div>
                                        {isAccountant && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void onKt02RemoveInstallment?.(
                                                project.id,
                                                entry.id,
                                                inst.id
                                              )
                                            }
                                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                            title="Xóa đợt chi"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {isAccountant && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2 border-t border-slate-200">
                                    <input
                                      type="text"
                                      value={draft.label}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, label: e.target.value },
                                        }))
                                      }
                                      placeholder="Đợt (VD: Lần 1 - Tạm ứng)"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                    <input
                                      type="number"
                                      min={0}
                                      step={1}
                                      value={draft.amount}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: {
                                            ...draft,
                                            amount: Math.max(
                                              0,
                                              Math.round(Number(e.target.value) || 0)
                                            ),
                                          },
                                        }))
                                      }
                                      placeholder="Số tiền (VNĐ)"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular text-xs"
                                    />
                                    <input
                                      type="date"
                                      value={draft.date}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, date: e.target.value },
                                        }))
                                      }
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular text-xs"
                                    />
                                    <input
                                      type="text"
                                      value={draft.note}
                                      onChange={(e) =>
                                        setInstDraftMap((prev) => ({
                                          ...prev,
                                          [entry.id]: { ...draft, note: e.target.value },
                                        }))
                                      }
                                      placeholder="Ghi chú chứng từ / UNC"
                                      className="min-w-0 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleAddInstallmentSubmit(entry)}
                                      className="min-w-0 px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                                    >
                                      + Ghi nhận đợt chi
                                    </button>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>

                {/* Reconciliation Summary Footer Row */}
                <tfoot className="bg-slate-900 text-white text-xs font-mono-tabular">
                  <tr>
                    <td colSpan={2} className="py-3 px-2 font-sans break-words">
                      <div className="font-bold leading-snug">
                        TỔNG CỘNG KT-02 &amp; ĐỐI CHIẾU HĐ CĐT
                      </div>
                      <div className="text-[10px] text-slate-300 mt-0.5 leading-snug">
                        HĐ CĐT: {formatVND(totals.clientEffectiveContractValue)} · LN tạm tính:{' '}
                        <span
                          className={
                            totals.projectedGrossMarginValue >= 0
                              ? 'text-emerald-300 font-bold'
                              : 'text-rose-300 font-bold'
                          }
                        >
                          {formatVND(totals.projectedGrossMarginValue)} ({totals.projectedGrossMarginPercent}%)
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      {formatVND(totals.totalContractValue)}
                    </td>
                    <td className="py-3 px-2 text-slate-300 font-sans text-[11px] break-words">
                      {totals.pendingApprovalCount > 0 &&
                        `${totals.pendingApprovalCount} chờ duyệt`}
                      {totals.pendingAccountantCount > 0 &&
                        ` · ${totals.pendingAccountantCount} chờ KT`}
                    </td>
                    <td className="py-3 px-2 text-right font-bold text-emerald-300 break-words">
                      {formatVND(totals.totalPaid)}
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      {formatVND(totals.totalSettled)}
                    </td>
                    <td className="py-3 px-2 text-right font-bold break-words">
                      <div>{formatVND(totals.totalRemaining)}</div>
                      <div className="text-[10px] text-amber-300 font-normal">
                        BH: {formatVND(totals.totalWarrantyRetention)}
                      </div>
                    </td>
                    <td className="py-3 px-2 text-right font-sans text-[10px] text-slate-300 break-words">
                      {totals.editWarningCount > 0
                        ? `⚠️ ${totals.editWarningCount} dòng có sửa`
                        : 'Số liệu đồng bộ'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* MOBILE CARD VIEW (< md) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredEntries.map((entry, idx) => {
                const m = computeKt02RowMetrics(entry);
                const isExpanded = Boolean(expandedRowIds[entry.id]);
                const draft = instDraftMap[entry.id] ?? {
                  label: `Lần ${entry.installments.length + 1}`,
                  amount:
                    entry.requestedAdvanceAmount > 0 && entry.installments.length === 0
                      ? entry.requestedAdvanceAmount
                      : 0,
                  date: new Date().toISOString().slice(0, 10),
                  note: '',
                };

                return (
                  <div
                    key={entry.id}
                    id={`alert-target-kt02-mobile-${entry.id}`}
                    className={`p-4 space-y-3 text-xs ${
                      entry.status === 'Chờ Kế toán xử lý'
                        ? 'bg-rose-50/40'
                        : entry.hasEditWarning || entry.status === 'Chờ duyệt chi'
                        ? 'bg-amber-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-slate-500 font-medium">
                          #{idx + 1} · {entry.category}
                        </div>
                        <h4 className="text-sm font-bold text-slate-900 mt-0.5">
                          {entry.vendorName}
                        </h4>
                        <p className="text-slate-600 mt-0.5">{entry.workScope}</p>
                        {entry.purchaseOrderId && (
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToPurchaseOrdersTab?.(entry.purchaseOrderId)
                            }
                            className="mt-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-amber-900"
                          >
                            <FileText className="w-3 h-3" />
                            <span>PO: {entry.poNumberDisplay || entry.purchaseOrderId}</span>
                          </button>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        {renderStatusText(entry)}
                        {entry.hasEditWarning && (
                          <button
                            type="button"
                            onClick={() => setHistoryModalEntry(entry)}
                            className="mt-1 inline-flex items-center gap-1 rounded px-2 py-1 bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            Lịch sử sửa
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Progress bar for % paid */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Tiến độ thanh toán</span>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {m.paidPercent}% ({formatVND(m.paidTotal)} /{' '}
                          {formatVND(m.effectiveBaseline)})
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full"
                          style={{ width: `${Math.min(100, m.paidPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono-tabular">
                      <div>
                        <span className="text-[11px] text-slate-500 font-sans block">
                          Giá trị HĐ/BG/PO
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatVND(m.contractValueAfterTax)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-slate-500 font-sans block">
                          Còn lại &amp; BH ({entry.hasWarrantyRetention ? `${entry.warrantyPercent}%` : '0%'})
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatVND(m.remainingTotal)}
                        </span>
                      </div>
                    </div>

                    {/* Touch-friendly Action Buttons (min-h-[44px]) */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpandRow(entry.id)}
                        className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                      >
                        {isExpanded
                          ? 'Thu gọn đợt chi'
                          : `Đợt thanh toán (${entry.installments.length})`}
                      </button>

                      {isAccountant && (
                        <>
                          <button
                            type="button"
                            onClick={() => openAccountantEdit(entry)}
                            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void onKt02SubmitForApproval?.(project.id, entry.id)
                            }
                            className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-amber-600 text-white font-semibold"
                          >
                            Gửi duyệt chi
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSettlingEntry(entry);
                              setSettleAmountInput(
                                entry.isSettled
                                  ? entry.settledAmount
                                  : m.contractValueAfterTax
                              );
                            }}
                            className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold"
                          >
                            Quyết toán
                          </button>
                        </>
                      )}

                      {isLeaderApprover &&
                        (entry.status === 'Chờ duyệt chi' ||
                          entry.hasEditWarning ||
                          entry.installments.some((i) => !i.approved)) && (
                          <button
                            type="button"
                            onClick={() =>
                              void onKt02LeaderApprove?.(project.id, entry.id)
                            }
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold"
                          >
                            Phê duyệt chi / điều chỉnh
                          </button>
                        )}
                    </div>

                    {isExpanded && (
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        {entry.installments.map((inst) => (
                          <div
                            key={inst.id}
                            className="flex items-center justify-between rounded bg-slate-50 px-3 py-2 border border-slate-200"
                          >
                            <span>
                              {inst.label} ({formatDateVN(inst.date)})
                            </span>
                            <span className="font-mono-tabular font-bold">
                              {formatVND(inst.amount)}
                            </span>
                          </div>
                        ))}
                        {isAccountant && (
                          <div className="space-y-2 pt-1">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={draft.amount}
                              onChange={(e) =>
                                setInstDraftMap((prev) => ({
                                  ...prev,
                                  [entry.id]: {
                                    ...draft,
                                    amount: Math.max(
                                      0,
                                      Math.round(Number(e.target.value) || 0)
                                    ),
                                  },
                                }))
                              }
                              placeholder="Số tiền đợt chi (VNĐ)"
                              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() => void handleAddInstallmentSubmit(entry)}
                              className="w-full min-h-[44px] rounded-lg bg-slate-900 text-white font-semibold"
                            >
                              + Ghi nhận {draft.label}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      </>
      )}

      {/* Other Expenses / Direct Non-PO Expenses Section (scoped for SITE_SUPERVISOR) */}
      <div
        id="other-expenses-section"
        data-testid="other-expenses-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {isSupervisor
                ? `Phiếu chi phí trực tiếp của tôi (${visibleOtherExpenses.length})`
                : `Chi phí khác / Chi trực tiếp không qua PO & Xuất kho (${visibleOtherExpenses.length})`}
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              {isSupervisor ? (
                'Chỉ hiển thị các khoản chi trực tiếp do chính bạn đề xuất (ẩn tổng hợp chi phí & chi phí nhạy cảm của dự án).'
              ) : (
                <>
                  Dành cho các khoản chi lẻ, chi phí quản lý, chi ngoại giao hoặc xuất kho KCT · Tổng đã duyệt:{' '}
                  <span className="font-mono-tabular font-bold text-slate-900">
                    {formatVND(
                      project.expenses
                        .filter((e) => (e.approvalStatus ?? 'Đã duyệt') === 'Đã duyệt')
                        .reduce((s, e) => s + calculateExpenseAfterTax(e), 0)
                    )}
                  </span>
                </>
              )}
            </p>
          </div>

          {canAddOtherExp && (
            <button
              type="button"
              data-testid="toggle-add-other-expense-btn"
              onClick={() => setShowOtherExpenseForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showOtherExpenseForm ? 'Đóng biểu mẫu' : 'Thêm Chi phí khác'}</span>
            </button>
          )}
        </div>

        {showOtherExpenseForm && canAddOtherExp && (
          <form
            onSubmit={handleAddOtherExpenseSubmit}
            className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Phân loại chi phí *
                </label>
                <select
                  value={otherExpCategory}
                  onChange={(e) =>
                    setOtherExpCategory(e.target.value as ExpenseCategory)
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="Chi phí khác">Chi phí khác</option>
                  <option value="Chi phí quản lý">Chi phí quản lý</option>
                  {canSeeSensitive && (
                    <option value="Chi phí ngoại giao">
                      Chi phí ngoại giao (Bảo mật)
                    </option>
                  )}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Nội dung khoản chi *
                </label>
                <input
                  type="text"
                  required
                  value={otherExpDesc}
                  onChange={(e) => setOtherExpDesc(e.target.value)}
                  placeholder="VD: Bốc xếp vật tư công trường, gửi xe, điện nước tạm..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ngày chi
                </label>
                <input
                  type="date"
                  value={otherExpDate}
                  onChange={(e) => setOtherExpDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số tiền trước thuế (VNĐ) *
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={otherExpPreTax}
                  onChange={(e) =>
                    setOtherExpPreTax(
                      Math.max(0, Math.round(Number(e.target.value) || 0))
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  VAT (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={otherExpVat}
                  onChange={(e) =>
                    setOtherExpVat(Math.max(0, Number(e.target.value) || 0))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  TNCN (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={otherExpTncn}
                  onChange={(e) =>
                    setOtherExpTncn(Math.max(0, Number(e.target.value) || 0))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <span className="text-[11px] text-amber-900 block">
                  Tổng chi sau thuế
                </span>
                <span className="font-mono-tabular font-bold text-slate-900">
                  {formatVND(
                    calculateExpenseAfterTax({
                      preTaxAmount: otherExpPreTax,
                      vatPercent: otherExpVat,
                      tncnPercent: otherExpTncn,
                    })
                  )}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingOtherExpReceipt
                      ? 'Đang tải chứng từ...'
                      : otherExpAttachmentName || 'Đính kèm hóa đơn / phiếu chi'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) =>
                      void handleOtherExpenseReceiptUpload(e.target.files?.[0])
                    }
                    className="hidden"
                  />
                </label>
                {otherExpAttachmentUrl && (
                  <a
                    href={otherExpAttachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Xem tệp
                  </a>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOtherExpenseForm(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingOtherExp || uploadingOtherExpReceipt}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {savingOtherExp ? 'Đang lưu...' : 'Ghi nhận chi phí'}
                </button>
              </div>
            </div>
          </form>
        )}

        {visibleOtherExpenses.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            {isSupervisor
              ? 'Bạn chưa gửi khoản chi phí trực tiếp nào trong dự án này.'
              : 'Chưa có khoản chi trực tiếp / chi phí khác nào được ghi nhận ngoài các hợp đồng KT-02 và PO.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {visibleOtherExpenses.map((exp) => {
              const isDiplomatic = exp.category === 'Chi phí ngoại giao';
              const hideSensitiveAmount = isDiplomatic && !canSeeSensitive;
              const isEditingTax = editingTaxExpId === exp.id;
              return (
                <div
                  key={exp.id}
                  id={`alert-target-legacy-expense-${exp.id}`}
                  className={`py-3 flex flex-wrap items-center justify-between gap-3 ${
                    exp.approvalStatus === 'Chờ duyệt'
                      ? 'bg-amber-50/60 px-2.5 rounded-lg'
                      : ''
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        {hideSensitiveAmount
                          ? 'Chi phí ngoại giao (Bảo mật)'
                          : exp.description}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                        {exp.category}
                      </span>
                      {exp.attachmentUrl && !hideSensitiveAmount && (
                        <a
                          href={exp.attachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] text-blue-700 hover:underline font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Chứng từ
                        </a>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Người nhập: {exp.enteredBy} · {formatDateVN(exp.date)} · VAT{' '}
                      {exp.vatPercent}% · TNCN {exp.tncnPercent}%
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {isEditingTax && (isAccountant || isSuperAdmin) ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          value={editTaxVat}
                          onChange={(e) =>
                            setEditTaxVat(Math.max(0, Number(e.target.value) || 0))
                          }
                          aria-label="VAT (%)"
                          className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right"
                        />
                        <span>% VAT</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          value={editTaxTncn}
                          onChange={(e) =>
                            setEditTaxTncn(Math.max(0, Number(e.target.value) || 0))
                          }
                          aria-label="TNCN (%)"
                          className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right"
                        />
                        <span>% TNCN</span>
                        <button
                          type="button"
                          onClick={() => void handleSaveExpenseTax(exp.id)}
                          className="px-2 py-1 rounded bg-slate-900 text-white font-semibold cursor-pointer"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTaxExpId(null)}
                          className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {hideSensitiveAmount
                            ? 'Bảo mật'
                            : formatVND(calculateExpenseAfterTax(exp))}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            exp.approvalStatus === 'Chờ duyệt'
                              ? 'text-amber-700'
                              : exp.approvalStatus === 'Từ chối'
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {exp.approvalStatus ?? 'Đã duyệt'}
                        </span>
                        {(isAccountant || isSuperAdmin) && !hideSensitiveAmount && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTaxExpId(exp.id);
                              setEditTaxVat(exp.vatPercent);
                              setEditTaxTncn(exp.tncnPercent);
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Sửa thuế
                          </button>
                        )}
                      </>
                    )}

                    {exp.approvalStatus === 'Chờ duyệt' && isLeaderApprover && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onApproveExpense(project.id, exp.id)}
                          className="px-2.5 py-1 rounded bg-emerald-700 text-white font-semibold cursor-pointer"
                        >
                          Duyệt
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRejectExpense(project.id, exp.id)}
                          className="px-2.5 py-1 rounded border border-rose-300 text-rose-700 font-semibold cursor-pointer"
                        >
                          Từ chối
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* MODAL 1: Accountant Add / Edit KT-02 Entry */}
      {accountantModalOpen && isAccountant && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Nhập hoặc chỉnh sửa dòng công nợ KT-02"
        >
          <div className="w-full max-w-xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
              <h3 className="text-sm font-bold">
                {editingEntryId
                  ? 'Chỉnh sửa dòng công nợ KT-02 (Tự động lưu lịch sử ⚠️)'
                  : 'Thêm dòng công nợ / chi phí mới (Form KT-02)'}
              </h3>
              <button
                type="button"
                onClick={() => setAccountantModalOpen(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAccountantSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phân loại công nợ *
                  </label>
                  <select
                    value={acctCategory}
                    onChange={(e) => setAcctCategory(e.target.value as Kt02Category)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {KT02_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nhà thầu / Đối tượng *
                  </label>
                  <input
                    type="text"
                    required
                    value={acctVendor}
                    onChange={(e) => setAcctVendor(e.target.value)}
                    placeholder="VD: Công ty Nội thất An Cường"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nội dung công việc / Hàng hóa *
                  </label>
                  <input
                    type="text"
                    required
                    value={acctScope}
                    onChange={(e) => setAcctScope(e.target.value)}
                    placeholder="VD: Cung cấp & lắp đặt vách gỗ veneer khu sảnh"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá trị HĐ / BG / PO trước thuế (VNĐ) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={acctPreTax}
                    onChange={(e) =>
                      setAcctPreTax(Math.max(0, Math.round(Number(e.target.value) || 0)))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phát sinh tăng/giảm (VNĐ)
                  </label>
                  <input
                    type="number"
                    step={1}
                    value={acctVariation}
                    onChange={(e) =>
                      setAcctVariation(Math.round(Number(e.target.value) || 0))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thuế VAT (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={acctVat}
                    onChange={(e) => setAcctVat(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thuế TNCN (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={acctTncn}
                    onChange={(e) => setAcctTncn(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acctHasWarranty}
                      onChange={(e) => setAcctHasWarranty(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <span className="font-semibold text-slate-800">
                      Tách giữ lại Bảo hành
                    </span>
                  </label>
                  {acctHasWarranty && (
                    <div className="flex items-center gap-1.5">
                      <span>Tỷ lệ:</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={0.5}
                        value={acctWarrantyPct}
                        onChange={(e) =>
                          setAcctWarrantyPct(Number(e.target.value) || 5)
                        }
                        className="w-16 px-2 py-1 rounded border border-slate-300 bg-white font-mono-tabular text-right"
                      />
                      <span>%</span>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú chứng từ / điều khoản
                  </label>
                  <input
                    type="text"
                    value={acctNote}
                    onChange={(e) => setAcctNote(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAccountantModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                >
                  Lưu vào bảng KT-02
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Site Supervisor / Purchasing Field Payment Request */}
      {fieldModalMode && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Gửi đề nghị Kế toán làm Tạm ứng hoặc Thanh toán"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
              <h3 className="text-sm font-bold">
                {fieldModalMode === 'SUPERVISOR'
                  ? 'Báo Tổ thợ / Vật tư ngoài công trường'
                  : 'Báo Vật tư / Thiết bị đặt mua'}
              </h3>
              <button
                type="button"
                onClick={() => setFieldModalMode(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleFieldRequestSubmit} className="p-5 space-y-4 text-xs">
              {fieldModalMode === 'SUPERVISOR' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Loại chi phí công trường
                  </label>
                  <select
                    value={fieldCategory}
                    onChange={(e) => setFieldCategory(e.target.value as Kt02Category)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Tổ thợ - Nhân công">Tổ thợ - Nhân công</option>
                    <option value="Vật tư công trường">Vật tư công trường</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Tên Tổ thợ / Cửa hàng vật tư *'
                    : 'Tên Nhà cung cấp *'}
                </label>
                <input
                  type="text"
                  required
                  value={fieldVendor}
                  onChange={(e) => setFieldVendor(e.target.value)}
                  placeholder={
                    fieldModalMode === 'SUPERVISOR'
                      ? 'VD: Tổ thợ nề anh Hùng / Cửa hàng VLXD Thành Công'
                      : 'VD: Công ty TNHH Thiết bị Chiếu sáng Philips'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Nội dung công việc / Vật tư ngoài *'
                    : 'Tên Vật tư / Thiết bị đặt mua *'}
                </label>
                <input
                  type="text"
                  required
                  value={fieldScope}
                  onChange={(e) => setFieldScope(e.target.value)}
                  placeholder="Mô tả rõ khối lượng, quy cách..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số tiền trước thuế (VNĐ) *
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={fieldPreTax}
                  onChange={(e) =>
                    setFieldPreTax(Math.max(0, Math.round(Number(e.target.value) || 0)))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-semibold"
                />
                <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                  {formatVND(fieldPreTax)}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fieldHasAdvance}
                    onChange={(e) => setFieldHasAdvance(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="font-semibold text-slate-900">
                    Có tạm ứng trước khi hoàn thành?
                  </span>
                </label>

                {fieldHasAdvance ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600">% Tạm ứng:</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={fieldAdvancePct}
                        onChange={(e) =>
                          setFieldAdvancePct(
                            Math.min(100, Math.max(0, Number(e.target.value) || 0))
                          )
                        }
                        className="w-20 px-2.5 py-1 rounded border border-slate-300 bg-white font-mono-tabular text-right"
                      />
                      <span>%</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-slate-500 block">
                        Số tiền đề nghị tạm ứng
                      </span>
                      <span className="font-mono-tabular font-bold text-amber-800">
                        {formatVND(Math.round((fieldPreTax * fieldAdvancePct) / 100))}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    Thanh toán toàn bộ sau khi hoàn thành &amp; nghiệm thu.
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú thêm
                </label>
                <input
                  type="text"
                  value={fieldNote}
                  onChange={(e) => setFieldNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setFieldModalMode(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  {fieldModalMode === 'SUPERVISOR'
                    ? 'Gửi Kế toán làm Tạm ứng / Thanh toán'
                    : 'Gửi Kế toán tạm ứng / thanh toán'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Accountant Settle Entry (Chốt Quyết toán) */}
      {settlingEntry && isAccountant && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Chốt giá trị quyết toán"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Chốt Giá trị Quyết toán (Form KT-02)</h3>
              <button
                type="button"
                onClick={() => setSettlingEntry(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSettle} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600">
                Hạng mục: <strong className="text-slate-900">{settlingEntry.vendorName}</strong> —{' '}
                {settlingEntry.workScope}
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Giá trị Quyết toán chính thức (VNĐ) *
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={settleAmountInput}
                  onChange={(e) =>
                    setSettleAmountInput(
                      Math.max(0, Math.round(Number(e.target.value) || 0))
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold text-sm"
                />
                <p className="text-[11px] font-mono-tabular text-emerald-700 mt-1">
                  {formatVND(settleAmountInput)} · Sau khi chốt sẽ tự động cộng vào tổng chi phí thực tế dự án.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSettlingEntry(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                >
                  Xác nhận Quyết toán
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Yellow Warning Triangle (⚠️) Edit History Inspector */}
      {historyModalEntry && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lịch sử chỉnh sửa số liệu KT-02"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-amber-200 bg-amber-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-amber-950">
                  Lịch sử chỉnh sửa số liệu — {historyModalEntry.vendorName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalEntry(null)}
                className="text-amber-800 hover:text-amber-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[65vh] overflow-y-auto space-y-2.5 text-xs">
              {historyModalEntry.editHistory.length === 0 ? (
                <p className="text-slate-500">Chưa có lịch sử chỉnh sửa nào.</p>
              ) : (
                historyModalEntry.editHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{item.fieldLabel}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {new Date(item.editedAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    <div className="mt-1 font-mono-tabular">
                      <span className="line-through text-rose-600">{item.oldValue}</span>
                      <span className="mx-2 text-slate-400">→</span>
                      <span className="font-bold text-emerald-700">{item.newValue}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Người chỉnh sửa: {item.editedBy}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
              {isLeaderApprover && historyModalEntry.hasEditWarning ? (
                <button
                  type="button"
                  onClick={() => {
                    const id = historyModalEntry.id;
                    setHistoryModalEntry(null);
                    void onKt02LeaderApprove?.(project.id, id);
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Phê duyệt thay đổi này
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setHistoryModalEntry(null)}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
