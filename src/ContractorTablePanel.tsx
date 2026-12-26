import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Phone,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Send,
  Trash2,
  User,
  UserCheck,
} from 'lucide-react';
import { DirectoryPartner, Project, ProjectContractor, RoleId } from '../types/nikkoh';
import { calculateTotalContractorQuotes } from '../utils/calculations';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  computeContractorAdvanceAmount,
  computeContractorMilestones,
  computeContractorPriceDelta,
  formatContractorPaymentRequirement,
  hasMissingLegacyContactOrPayment,
  isContractorSent,
  validateContractorForHandover,
} from '../utils/subcontractors';
import { CurrencyInput } from './CurrencyInput';
import { PartnerAutocompleteInput } from './PartnerAutocompleteInput';

interface ContractorTablePanelProps {
  mode: 'draft' | 'live';
  projectId?: string;
  project?: Pick<
    Project,
    'purchaseOrders' | 'paymentRequests' | 'kt02Entries' | 'contractorArchiveHistory'
  >;
  contractors: ProjectContractor[];
  canEdit: boolean;
  viewerRole?: RoleId;
  /** Used in draft mode (ProjectCreateModal / ProjectEditModal) for immediate state binding */
  onChangeDraft?: (next: ProjectContractor[]) => void;
  /** Used in live mode (Workspace) to save contractor edits */
  onSaveLive?: (
    next: ProjectContractor[]
  ) =>
    | Promise<{ ok?: boolean; error?: string } | void>
    | { ok?: boolean; error?: string }
    | void;
  /** Used in live mode to save & send pending contractors to Purchasing/Accountant */
  onSendToPurchasing?: (
    next: ProjectContractor[]
  ) =>
    | Promise<{ ok?: boolean; error?: string } | void>
    | { ok?: boolean; error?: string }
    | void;
  /** Used in live mode to approve & promote a single planned contractor row to Purchasing */
  onApproveSingleToPurchasing?: (
    contractorId: string,
    patch?: Partial<ProjectContractor>
  ) =>
    | Promise<{ ok?: boolean; error?: string } | void>
    | { ok?: boolean; error?: string }
    | void;
  /** Backward-compatible fallback callback */
  onSendToAccountant?: (next: ProjectContractor[]) => void;
  /** Used in live mode when Accountant confirms contract & advance prepared */
  onAccountantConfirm?: (contractorId: string) => void;
  /** Whether PM currently has subcontractor management permission */
  allowPmManageSubcontractors?: boolean;
  /** True only for SUPER_ADMIN or assigned/creator PROJECT_DIRECTOR */
  canDelegateToPm?: boolean;
  /** Callback to grant (true) or revoke (false) PM subcontractor management permission */
  onToggleAllowPmSubcontractors?: (allow: boolean) => void;
  /** Optional quick-launch from Overview contractor row to create/open PO */
  onCreatePoForContractor?: (contractor: ProjectContractor) => void;
  partnerDirectory?: DirectoryPartner[];
  title?: string;
}

interface StoredContractorDraft {
  rows: ProjectContractor[];
  savedAt: string;
}

function getContractorDraftKey(projectId?: string): string | null {
  return projectId ? `nikkoh_draft_contractors_${projectId}` : null;
}

function createEmptyContractor(): ProjectContractor {
  return {
    id: `ctr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: '',
    trade: '',
    contactPerson: '',
    contactPhone: '',
    initialQuotedAmount: undefined,
    quotedAmount: 0,
    paymentMethod: 'INSTALLMENT_ADVANCE',
    advancePercent: 30,
    note: '',
    status: 'Dự kiến',
  };
}

export const ContractorTablePanel: React.FC<ContractorTablePanelProps> = ({
  mode,
  projectId,
  project,
  contractors,
  canEdit,
  viewerRole,
  onChangeDraft,
  onSaveLive,
  onSendToPurchasing,
  onApproveSingleToPurchasing,
  onSendToAccountant,
  onAccountantConfirm,
  allowPmManageSubcontractors = true,
  canDelegateToPm = false,
  onToggleAllowPmSubcontractors,
  onCreatePoForContractor,
  partnerDirectory = [],
  title = 'Bảng Gán & Quản lý Nhà thầu Phụ Trực tiếp',
}) => {
  const draftKey = mode === 'live' ? getContractorDraftKey(projectId) : null;

  const [rows, setRows] = useState<ProjectContractor[]>(contractors);
  const [dirty, setDirty] = useState(false);
  const [restoredDraftAt, setRestoredDraftAt] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string>('');
  const [validationError, setValidationError] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openHistoryIds, setOpenHistoryIds] = useState<Record<string, boolean>>({});
  const [showArchiveHistory, setShowArchiveHistory] = useState(false);

  // Restore unsaved draft from localStorage in live mode (protect mobile/tablet tab reloads)
  useEffect(() => {
    if (mode !== 'live' || !draftKey) {
      setRows(contractors);
      setDirty(false);
      setRestoredDraftAt(null);
      return;
    }
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredContractorDraft;
        if (parsed && Array.isArray(parsed.rows)) {
          const sameAsServer =
            JSON.stringify(parsed.rows) === JSON.stringify(contractors);
          if (!sameAsServer) {
            setRows(parsed.rows);
            setDirty(true);
            setRestoredDraftAt(parsed.savedAt || new Date().toISOString());
            return;
          }
          localStorage.removeItem(draftKey);
        }
      }
    } catch {
      // Ignore corrupt draft storage
    }
    setRows(contractors);
    setDirty(false);
    setRestoredDraftAt(null);
  }, [contractors, mode, draftKey]);

  const clearStoredDraft = () => {
    if (draftKey) {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
    }
    setRestoredDraftAt(null);
  };

  const commitRows = (next: ProjectContractor[]) => {
    setRows(next);
    setSavedNotice('');
    setValidationError('');
    if (mode === 'draft') {
      onChangeDraft?.(next);
    } else {
      setDirty(true);
      if (draftKey) {
        try {
          const payload: StoredContractorDraft = {
            rows: next,
            savedAt: new Date().toISOString(),
          };
          localStorage.setItem(draftKey, JSON.stringify(payload));
        } catch {
          // ignore quota errors
        }
      }
    }
  };

  const handleDiscardDraft = () => {
    clearStoredDraft();
    setRows(contractors);
    setDirty(false);
    setValidationError('');
    setSavedNotice('');
    setConfirmDeleteId(null);
  };

  const handleAddRow = () => {
    commitRows([...rows, createEmptyContractor()]);
  };

  const handleFieldChange = <K extends keyof ProjectContractor>(
    id: string,
    field: K,
    value: ProjectContractor[K]
  ) => {
    commitRows(rows.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleBatchRowUpdate = (
    id: string,
    patch: Partial<ProjectContractor>
  ) => {
    commitRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleConfirmRemoveRow = (id: string) => {
    setConfirmDeleteId(null);
    commitRows(rows.filter((r) => r.id !== id));
  };

  const totalQuotes = useMemo(() => calculateTotalContractorQuotes(rows), [rows]);
  const unsentNonEmptyRows = useMemo(
    () => rows.filter((r) => r.name.trim() && r.status === 'Dự kiến'),
    [rows]
  );
  const isAccountant = viewerRole === 'ACCOUNTANT';
  const archiveLogs = project?.contractorArchiveHistory ?? [];

  const handleLiveSaveClick = async () => {
    setValidationError('');
    if (!onSaveLive) return;
    const nonEmpty = rows.filter((r) => r.name.trim());
    for (const r of nonEmpty) {
      if (isContractorSent(r) || r.contactPerson?.trim() || r.contactPhone?.trim()) {
        // Allow saving legacy rows even if partial, unless user explicitly filled invalid advance
        if (
          r.paymentMethod === 'INSTALLMENT_ADVANCE' &&
          (Number(r.advancePercent) <= 0 || Number(r.advancePercent) > 100)
        ) {
          setValidationError(
            `Nhà thầu "${r.name}": Tỷ lệ tạm ứng phải nằm trong khoảng 0.1% - 100%.`
          );
          return;
        }
      }
    }
    const res = await onSaveLive(rows);
    if (res && res.ok === false) {
      setValidationError(res.error || 'Không thể lưu danh sách nhà thầu.');
      return;
    }
    clearStoredDraft();
    setDirty(false);
    setSavedNotice('Đã lưu & đồng bộ bảng KT-02');
  };

  const handleSendToPurchasingClick = async () => {
    setValidationError('');
    const candidates = rows.filter((r) => r.name.trim() && r.status === 'Dự kiến');
    if (candidates.length === 0) {
      setValidationError('Không có nhà thầu mới (trạng thái Dự kiến) để gửi Purchasing.');
      return;
    }
    for (const c of candidates) {
      const check = validateContractorForHandover(c);
      if (!check.valid) {
        setValidationError(
          `Nhà thầu "${c.name || 'chưa đặt tên'}": ${check.errors.join(', ')}.`
        );
        return;
      }
    }

    if (onSendToPurchasing) {
      const res = await onSendToPurchasing(rows);
      if (res && res.ok === false) {
        setValidationError(res.error || 'Không thể chuyển nhà thầu sang Purchasing.');
        return;
      }
      clearStoredDraft();
      setDirty(false);
      setSavedNotice('Đã gửi Purchasing lập PO / HĐ & đồng bộ KT-02');
      return;
    }

    if (onSendToAccountant) {
      onSendToAccountant(rows);
      clearStoredDraft();
      setDirty(false);
      setSavedNotice('Đã gửi Kế toán & đồng bộ bảng KT-02');
    }
  };

  return (
    <div
      data-testid="contractor-table-panel"
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3.5">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <Building2 className="h-4 w-4 text-slate-700 shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-slate-900">{title}</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Tổng giá chốt giao thầu:{' '}
              <span className="font-mono-tabular font-bold text-slate-900">
                {formatVND(totalQuotes)}
              </span>{' '}
              · {rows.length} nhà thầu
              {isAccountant && canEdit && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  · Kế toán được quyền nhập &amp; đồng bộ trực tiếp sang bảng KT-02
                </span>
              )}
              {!canDelegateToPm && viewerRole === 'PM' && allowPmManageSubcontractors && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  · PM được quyền trực tiếp thêm/sửa/gửi nhà thầu cho Purchasing
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedNotice && (
            <span
              data-testid="contractor-saved-notice"
              className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md"
            >
              {savedNotice}
            </span>
          )}

          {canDelegateToPm &&
            onToggleAllowPmSubcontractors &&
            (allowPmManageSubcontractors ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs">
                <span
                  data-testid="pm-subcontractors-delegated-badge"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-800"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Đang mở quyền PM
                </span>
                <span className="text-emerald-300">|</span>
                <button
                  type="button"
                  data-testid="revoke-pm-subcontractors-btn"
                  onClick={() => onToggleAllowPmSubcontractors(false)}
                  className="font-semibold text-rose-700 hover:text-rose-900 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Thu hồi quyền
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="delegate-pm-subcontractors-btn"
                onClick={() => onToggleAllowPmSubcontractors(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserCheck className="h-3.5 w-3.5 text-amber-700" />
                Mở lại quyền quản lý nhà thầu cho PM
              </button>
            ))}

          {canEdit && (
            <button
              type="button"
              data-testid="contractor-add-row-btn"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm nhà thầu</span>
            </button>
          )}

          {mode === 'live' && canEdit && dirty && onSaveLive && (
            <button
              type="button"
              data-testid="contractor-save-live-btn"
              onClick={() => void handleLiveSaveClick()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0 ${
                isAccountant
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-slate-800 hover:bg-slate-900'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isAccountant ? 'Lưu & Đồng bộ bảng KT-02' : 'Lưu thay đổi'}</span>
            </button>
          )}

          {mode === 'live' &&
            canEdit &&
            (onSendToPurchasing || onSendToAccountant) &&
            rows.length > 0 && (
              <button
                type="button"
                data-testid="contractor-send-accountant-btn"
                onClick={() => void handleSendToPurchasingClick()}
                disabled={unsentNonEmptyRows.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Lưu &amp; Gửi Purchasing lập PO / HĐ</span>
              </button>
            )}
        </div>
      </div>

      {/* Auto-save Draft Restore Banner */}
      {mode === 'live' && restoredDraftAt && (
        <div
          data-testid="contractor-draft-restored-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950"
        >
          <div className="flex items-center gap-2 font-medium">
            <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>
              Đã khôi phục bản nháp chưa lưu trên thiết bị (lúc{' '}
              {new Date(restoredDraftAt).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              })}
              ). Bấm &ldquo;Lưu thay đổi&rdquo; hoặc &ldquo;Lưu &amp; Gửi Purchasing&rdquo; để chốt dữ liệu.
            </span>
          </div>
          <button
            type="button"
            data-testid="contractor-discard-draft-btn"
            onClick={handleDiscardDraft}
            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Xóa nháp</span>
          </button>
        </div>
      )}

      {/* Validation Error Banner */}
      {validationError && (
        <div
          data-testid="contractor-validation-error"
          className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800"
        >
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">
          Chưa có nhà thầu phụ nào được gán.{' '}
          {canEdit
            ? 'Bấm "+ Thêm nhà thầu" để nhập thông tin liên hệ, giá chốt giao thầu & phương thức thanh toán.'
            : viewerRole === 'PM'
            ? 'Quyền quản lý nhà thầu của PM hiện đang bị tạm khóa. Liên hệ Giám đốc hoặc GĐDA để mở lại.'
            : 'Ban Giám đốc, GĐDA, PM phụ trách hoặc Kế toán có thể bổ sung bất cứ lúc nào.'}
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {rows.map((row, idx) => {
            const delta = computeContractorPriceDelta(row);
            const advAmount = computeContractorAdvanceAmount(row);
            const paymentReqText = formatContractorPaymentRequirement(row);
            const missingLegacy = hasMissingLegacyContactOrPayment(row);
            const milestones =
              mode === 'live' && project
                ? computeContractorMilestones(row, project)
                : null;
            const statusColor =
              row.status === 'Đã lập HĐ & Tạm ứng'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : row.status === 'Chờ Purchasing xử lý'
                ? 'bg-amber-50 text-amber-900 border-amber-300'
                : row.status === 'Đã chuyển Kế toán'
                ? 'bg-sky-50 text-sky-900 border-sky-200'
                : 'bg-slate-100 text-slate-700 border-slate-200';
            const rowHistory = row.editHistory ?? [];
            const isHistoryOpen = Boolean(openHistoryIds[row.id]);

            return (
              <div
                key={row.id}
                id={`alert-target-contractor-${row.id}`}
                data-testid={`contractor-row-${row.id}`}
                className={`p-4 space-y-3 ${
                  row.status === 'Chờ Purchasing xử lý'
                    ? 'bg-amber-50/25'
                    : 'bg-white'
                }`}
              >
                {/* Row Top Header: Index, Status, Payment Summary Badge, Edit History & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono-tabular font-bold text-slate-500">
                      #{idx + 1}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold ${statusColor}`}
                    >
                      {row.status === 'Dự kiến'
                        ? '📋 Dự kiến (Chưa chuyển Purchasing)'
                        : row.status}
                    </span>
                    <span
                      data-testid={`contractor-payment-badge-${row.id}`}
                      className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-800"
                    >
                      {paymentReqText}
                    </span>
                    {missingLegacy && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-900">
                        <AlertTriangle className="h-3 w-3 text-amber-700 shrink-0" />
                        Cần bổ sung người liên hệ &amp; SĐT / hình thức TT
                      </span>
                    )}
                    {row.contractPreparedBy && (
                      <span className="text-[11px] text-slate-500">
                        Xác nhận: {row.contractPreparedBy}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {rowHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenHistoryIds((prev) => ({
                            ...prev,
                            [row.id]: !prev[row.id],
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <History className="h-3 w-3" />
                        <span>Lịch sử sửa ({rowHistory.length})</span>
                      </button>
                    )}

                    {/* Nút Duyệt & Chuyển Purchasing từng dòng — CHỈ hiện cho PM / GĐDA / Giám đốc */}
                    {(viewerRole === 'SUPER_ADMIN' ||
                      viewerRole === 'PROJECT_DIRECTOR' ||
                      viewerRole === 'PM') &&
                      row.status === 'Dự kiến' &&
                      row.name.trim() && (
                        <button
                          type="button"
                          data-testid={`contractor-approve-purchasing-${row.id}`}
                          onClick={async () => {
                            if (row.quotedAmount <= 0) {
                              setValidationError(
                                `Nhà thầu "${row.name}": Vui lòng nhập Giá chốt giao thầu (> 0 VNĐ) trước khi chuyển Purchasing.`
                              );
                              return;
                            }
                            setValidationError('');
                            if (mode === 'draft') {
                              handleBatchRowUpdate(row.id, {
                                status: 'Chờ Purchasing xử lý',
                                paymentMethod: row.paymentMethod ?? 'FULL_100',
                              });
                              setSavedNotice(
                                `Đã đánh dấu "${row.name}" sẵn sàng chuyển Purchasing khi lưu dự án.`
                              );
                              return;
                            }
                            if (onApproveSingleToPurchasing) {
                              const res = await onApproveSingleToPurchasing(row.id, {
                                ...row,
                                paymentMethod: row.paymentMethod ?? 'FULL_100',
                              });
                              if (res && typeof res === 'object' && res.ok === false) {
                                setValidationError(
                                  res.error || 'Không thể duyệt & chuyển Purchasing.'
                                );
                                return;
                              }
                              setSavedNotice(
                                `Đã duyệt "${row.name}" và gửi yêu cầu sang Purchasing lập PO.`
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                        >
                          <Rocket className="h-3.5 w-3.5" />
                          <span>🚀 Duyệt &amp; Chuyển Purchasing</span>
                        </button>
                      )}

                    {mode === 'draft' &&
                      (viewerRole === 'SUPER_ADMIN' ||
                        viewerRole === 'PROJECT_DIRECTOR' ||
                        viewerRole === 'PM') &&
                      row.status === 'Chờ Purchasing xử lý' &&
                      !row.sentToPurchasingAt && (
                        <button
                          type="button"
                          onClick={() =>
                            handleBatchRowUpdate(row.id, { status: 'Dự kiến' })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Giữ lại Dự kiến</span>
                        </button>
                      )}

                    {mode === 'live' &&
                      onCreatePoForContractor &&
                      row.status !== 'Dự kiến' &&
                      row.name.trim() && (
                        <button
                          type="button"
                          onClick={() => onCreatePoForContractor(row)}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5 text-amber-700" />
                          <span>Lập / Xem PO</span>
                        </button>
                      )}

                    {mode === 'live' &&
                      isAccountant &&
                      (row.status === 'Đã chuyển Kế toán' ||
                        row.status === 'Chờ Purchasing xử lý') &&
                      onAccountantConfirm && (
                        <button
                          type="button"
                          onClick={() => onAccountantConfirm(row.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Đã lập HĐ &amp; Tạm ứng</span>
                        </button>
                      )}

                    {canEdit &&
                      (confirmDeleteId === row.id ? (
                        <div className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2 py-1 text-[11px]">
                          <span className="font-semibold text-rose-800">
                            Xóa nhà thầu?
                          </span>
                          <button
                            type="button"
                            data-testid={`contractor-confirm-delete-${row.id}`}
                            onClick={() => handleConfirmRemoveRow(row.id)}
                            className="rounded bg-rose-700 px-2 py-0.5 font-semibold text-white hover:bg-rose-800 cursor-pointer whitespace-nowrap"
                          >
                            Xác nhận xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid={`contractor-delete-btn-${row.id}`}
                          onClick={() => setConfirmDeleteId(row.id)}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          title="Xóa nhà thầu"
                          aria-label={`Xóa nhà thầu ${row.name || 'mới'}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                </div>

                {/* Main Editable Fields Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs">
                  {/* Tên nhà thầu */}
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Tên nhà thầu *
                    </label>
                    {canEdit ? (
                      <PartnerAutocompleteInput
                        value={row.name}
                        partners={partnerDirectory}
                        filterGroup="ALL"
                        onChange={(val) => handleFieldChange(row.id, 'name', val)}
                        onSelectPartner={(partner) => {
                          handleFieldChange(row.id, 'name', partner.name);
                          if (partner.specialty && !row.trade) {
                            handleFieldChange(row.id, 'trade', partner.specialty);
                          }
                          if (partner.contactName || partner.repName) {
                            handleFieldChange(
                              row.id,
                              'contactPerson',
                              partner.contactName || partner.repName
                            );
                          }
                          if (partner.phone) {
                            handleFieldChange(row.id, 'contactPhone', partner.phone);
                          }
                        }}
                        placeholder="Gõ tên để chọn từ Danh bạ hoặc nhập mới..."
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 pr-7 py-1.5 text-xs font-semibold text-slate-900 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="font-semibold text-slate-900 py-1">
                        {row.name || '—'}
                      </p>
                    )}
                  </div>

                  {/* Hạng mục / Lĩnh vực */}
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Hạng mục / Lĩnh vực thi công *
                    </label>
                    {canEdit ? (
                      <input
                        type="text"
                        value={row.trade}
                        onChange={(e) =>
                          handleFieldChange(row.id, 'trade', e.target.value)
                        }
                        placeholder="VD: Đồ gỗ rời / MEP / Trần thạch cao"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="text-slate-800 py-1">{row.trade || '—'}</p>
                    )}
                  </div>

                  {/* Người liên hệ */}
                  <div className="lg:col-span-3">
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 mb-1">
                      <User className="h-3 w-3 text-slate-400" />
                      <span>Người liên hệ *</span>
                    </label>
                    {canEdit ? (
                      <input
                        type="text"
                        value={row.contactPerson ?? ''}
                        onChange={(e) =>
                          handleFieldChange(row.id, 'contactPerson', e.target.value)
                        }
                        placeholder="VD: Anh Minh - P. Kinh doanh"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="text-slate-800 py-1">
                        {row.contactPerson || '—'}
                      </p>
                    )}
                  </div>

                  {/* SĐT liên hệ */}
                  <div className="lg:col-span-3">
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 mb-1">
                      <Phone className="h-3 w-3 text-slate-400" />
                      <span>Số điện thoại liên hệ *</span>
                    </label>
                    {canEdit ? (
                      <input
                        type="tel"
                        inputMode="tel"
                        value={row.contactPhone ?? ''}
                        onChange={(e) =>
                          handleFieldChange(row.id, 'contactPhone', e.target.value)
                        }
                        placeholder="VD: 0909 123 456"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="font-mono-tabular text-slate-800 py-1">
                        {row.contactPhone || '—'}
                      </p>
                    )}
                  </div>

                  {/* Giá chào thầu ban đầu (Tham khảo) */}
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Giá chào thầu ban đầu (VNĐ · Tham khảo)
                    </label>
                    {canEdit ? (
                      <CurrencyInput
                        value={row.initialQuotedAmount ?? 0}
                        emptyWhenZero={true}
                        placeholder="Không bắt buộc (so sánh)"
                        onChangeValue={(val) =>
                          handleFieldChange(
                            row.id,
                            'initialQuotedAmount',
                            val > 0 ? val : undefined
                          )
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono-tabular text-xs text-slate-700 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="font-mono-tabular text-slate-600 py-1">
                        {row.initialQuotedAmount
                          ? formatVND(row.initialQuotedAmount)
                          : '—'}
                      </p>
                    )}
                  </div>

                  {/* Giá chốt giao thầu (Bắt buộc) */}
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Giá chốt giao thầu (VNĐ) *
                    </label>
                    {canEdit ? (
                      <CurrencyInput
                        value={row.quotedAmount}
                        onChangeValue={(val) =>
                          handleFieldChange(row.id, 'quotedAmount', val)
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono-tabular text-xs font-bold text-slate-900 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="font-mono-tabular font-bold text-slate-900 py-1">
                        {formatVND(row.quotedAmount)}
                      </p>
                    )}
                    {delta.kind === 'SAVED' && (
                      <p
                        data-testid={`contractor-delta-${row.id}`}
                        className="text-[11px] font-semibold text-emerald-700 font-mono-tabular mt-1"
                      >
                        Tiết kiệm được: {formatVND(delta.absDiffAmount)} (-
                        {delta.diffPercent}%)
                      </p>
                    )}
                    {delta.kind === 'OVER' && (
                      <p
                        data-testid={`contractor-delta-${row.id}`}
                        className="text-[11px] font-semibold text-amber-800 font-mono-tabular mt-1"
                      >
                        Vượt chào giá: +{formatVND(delta.absDiffAmount)} (+
                        {delta.diffPercent}%)
                      </p>
                    )}
                  </div>

                  {/* Hình thức thanh toán */}
                  <div className="lg:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Hình thức thanh toán đề nghị *
                    </label>
                    {canEdit ? (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleBatchRowUpdate(row.id, {
                                paymentMethod: 'FULL_100',
                                advancePercent: undefined,
                              })
                            }
                            className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                              row.paymentMethod === 'FULL_100'
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            Thanh toán 100%
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleBatchRowUpdate(row.id, {
                                paymentMethod: 'INSTALLMENT_ADVANCE',
                                advancePercent:
                                  row.advancePercent && row.advancePercent > 0
                                    ? row.advancePercent
                                    : 30,
                              })
                            }
                            className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                              row.paymentMethod === 'INSTALLMENT_ADVANCE'
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            Tạm ứng theo đợt
                          </button>
                        </div>

                        {row.paymentMethod === 'INSTALLMENT_ADVANCE' && (
                          <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                            <span className="text-[11px] font-semibold text-slate-600 shrink-0">
                              % Tạm ứng:
                            </span>
                            <input
                              type="number"
                              min={0.1}
                              max={100}
                              step={0.1}
                              value={row.advancePercent ?? 30}
                              onChange={(e) =>
                                handleFieldChange(
                                  row.id,
                                  'advancePercent',
                                  Math.max(
                                    0,
                                    Math.min(100, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono-tabular text-xs font-bold text-slate-900"
                            />
                            <span className="text-[11px] font-mono-tabular font-semibold text-emerald-800 truncate">
                              = {formatVND(advAmount)}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-slate-800 font-semibold py-1">
                        {paymentReqText}
                      </p>
                    )}
                  </div>

                  {/* Ghi chú */}
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Ghi chú
                    </label>
                    {canEdit ? (
                      <input
                        type="text"
                        value={row.note}
                        onChange={(e) =>
                          handleFieldChange(row.id, 'note', e.target.value)
                        }
                        placeholder="Tiến độ, điều khoản..."
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-800 focus:outline-none"
                      />
                    ) : (
                      <p className="text-slate-600 py-1">{row.note || '—'}</p>
                    )}
                  </div>
                </div>

                {/* 4-Milestone Progress Strip (in live mode) */}
                {milestones && (
                  <div
                    data-testid={`contractor-milestones-${row.id}`}
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-[11px]"
                  >
                    {[
                      {
                        step: '1',
                        done: milestones.poCompleted,
                        label: milestones.poLabel,
                      },
                      {
                        step: '2',
                        done: milestones.contractCompleted,
                        label: milestones.contractLabel,
                      },
                      {
                        step: '3',
                        done: milestones.dnttCompleted,
                        label: milestones.dnttLabel,
                      },
                      {
                        step: '4',
                        done: milestones.paidCompleted,
                        label: milestones.paidLabel,
                      },
                    ].map((m) => (
                      <div
                        key={m.step}
                        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 ${
                          m.done
                            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 font-semibold'
                            : 'border-slate-200 bg-slate-50 text-slate-500'
                        }`}
                      >
                        {m.done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <span className="h-3.5 w-3.5 rounded-full border border-slate-300 bg-white text-[9px] font-bold flex items-center justify-center shrink-0 text-slate-500">
                            {m.step}
                          </span>
                        )}
                        <span className="truncate">{m.label}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Per-Row Edit Audit History */}
                {isHistoryOpen && rowHistory.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-1.5 text-[11px]">
                    <p className="font-bold text-amber-900">
                      Lịch sử chỉnh sửa / thay thế sau khi chuyển Purchasing ({rowHistory.length})
                    </p>
                    {rowHistory.map((log) => (
                      <div key={log.id} className="text-slate-700">
                        <span className="font-mono-tabular text-slate-500">
                          {formatDateVN(log.editedAt.slice(0, 10))}
                        </span>{' '}
                        · <strong>{log.editedBy}</strong> ({log.action}):{' '}
                        {log.changesSummary}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Archive of Deleted Contractors (Audit Trail) */}
      {archiveLogs.length > 0 && (
        <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShowArchiveHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <History className="h-3.5 w-3.5" />
            <span>
              {showArchiveHistory ? 'Ẩn' : 'Xem'} lịch sử nhà thầu đã xóa khỏi danh sách ({archiveLogs.length})
            </span>
          </button>
          {showArchiveHistory && (
            <div className="mt-2 space-y-1 text-slate-600">
              {archiveLogs.map((log) => (
                <div key={log.id}>
                  <span className="font-mono-tabular text-slate-500">
                    {formatDateVN(log.editedAt.slice(0, 10))}
                  </span>{' '}
                  · <strong>{log.editedBy}</strong>: {log.changesSummary}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
